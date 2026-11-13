'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

function fail(message) {
  process.stderr.write(`[grm-uninstall-manifest] ${message}\n`)
  process.exitCode = 1
}

function parseArchiveListing(output) {
  const entries = []
  let readingEntries = false
  let current = null

  for (const line of output.split(/\r?\n/)) {
    if (line.trim() === '----------') {
      if (current?.Path) entries.push(current)
      current = null
      readingEntries = true
      continue
    }
    if (!readingEntries) continue
    if (!line) {
      if (current?.Path) entries.push(current)
      current = null
      continue
    }

    const separator = line.indexOf(' = ')
    if (separator < 1) continue
    if (!current) current = Object.create(null)
    current[line.slice(0, separator).trim()] = line.slice(separator + 3)
  }

  if (current?.Path) entries.push(current)
  return entries
}

function normalizeEntry(entry) {
  let value = String(entry.Path || '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (!value || value === '.') return null
  if (value.startsWith('/') || /^[a-z]:/i.test(value) || value.includes('\0')) {
    throw new Error(`Archive path is not relative: ${value}`)
  }

  const parts = value.split('/')
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
    throw new Error(`Archive path is not a plain relative path: ${value}`)
  }
  if (parts.some(part => ['savedata', 'backups'].includes(part.toLowerCase()))) return null

  const attributes = String(entry.Attributes || '')
  const isDirectory = entry.Folder === '+' || /(^|\s)D($|\s)/i.test(attributes)
  return { path: parts.join('\\'), isDirectory }
}

function nsisString(value) {
  return value.replace(/\$/g, '$$$$').replace(/"/g, '$"')
}

function emitPathMacro(name, entries, body) {
  const lines = [`!macro ${name}`]
  for (const entry of entries) lines.push(...body(nsisString(entry)))
  lines.push('!macroend')
  return lines
}

function createInclude(archivePath) {
  if (process.platform !== 'win32') {
    throw new Error('The NSIS package manifest is supported only by the Windows build.')
  }
  const stat = fs.statSync(archivePath)
  if (!stat.isFile()) throw new Error('APP_64 is not a regular package file.')

  const sevenZip = require('7zip-bin').path7za
  const listed = spawnSync(sevenZip, ['l', '-slt', '-sccUTF-8', archivePath], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  })
  if (listed.error) throw listed.error
  if (listed.status !== 0) throw new Error(`7za listing exited ${listed.status}: ${listed.stderr || ''}`)

  const files = []
  const directories = []
  const seenFiles = new Set()
  const seenDirectories = new Map()
  for (const raw of parseArchiveListing(listed.stdout)) {
    const entry = normalizeEntry(raw)
    if (!entry) continue
    const folded = entry.path.toLowerCase()
    if (entry.isDirectory) {
      if (!seenDirectories.has(folded)) {
        seenDirectories.set(folded, entry.path)
        directories.push(entry.path)
      }
    } else {
      if (seenFiles.has(folded)) throw new Error(`Duplicate package file path: ${entry.path}`)
      seenFiles.add(folded)
      files.push(entry.path)
    }
  }

  if (files.length === 0) throw new Error('APP_64 contains no file entries.')

  // Include every package directory ancestor so cleanup can remove empty dirs
  // with non-recursive RMDir only. User-created children therefore remain.
  for (const item of [...files, ...directories]) {
    const parts = item.split('\\')
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join('\\')
      const folded = parent.toLowerCase()
      if (!seenDirectories.has(folded)) {
        seenDirectories.set(folded, parent)
        directories.push(parent)
      }
    }
  }

  directories.sort((left, right) => {
    const depth = right.split('\\').length - left.split('\\').length
    return depth || right.localeCompare(left, 'en')
  })

  const lines = [
    '; Generated from the actual APP_64 archive by grm-uninstall-manifest.cjs.',
    `; ${files.length} package files; ${directories.length} package directories.`,
    ...emitPathMacro('GRM_PREFLIGHT_PACKAGE_DIRECTORIES', directories, item => [
      `  Push "${item}"`,
      '  Call un.grmCheckPackageDirectory',
      '  Pop $R0',
      '  StrCmp $R0 "1" +2',
      '  Goto grmUninstallUnsafe',
    ]),
    ...emitPathMacro('GRM_PREFLIGHT_PACKAGE_FILES', files, item => [
      `  Push "${item}"`,
      '  Call un.grmCheckPackagePath',
      '  Pop $R0',
      '  StrCmp $R0 "1" +2',
      '  Goto grmUninstallUnsafe',
    ]),
    ...emitPathMacro('GRM_STAGE_PACKAGE_FILES', files, item => [
      `  Push "${item}"`,
      '  Call un.grmStagePackageFile',
      '  Pop $R0',
      '  StrCmp $R0 "1" +2',
      '  Goto grmUninstallStageFailure',
    ]),
    ...emitPathMacro('GRM_ROLLBACK_PACKAGE_FILES', [...files].reverse(), item => [
      `  Push "${item}"`,
      '  Call un.grmRollbackPackageFile',
      '  Pop $R0',
      '  StrCmp $R0 "1" +2',
      '  StrCpy $GRMRollbackFailed "1"',
    ]),
    ...emitPathMacro('GRM_DELETE_STAGED_PACKAGE_FILES', files, item => [
      `  Push "${item}"`,
      '  Call un.grmDeleteStagedPackageFile',
      '  Pop $R0',
      '  StrCmp $R0 "1" +2',
      '  Goto grmUninstallStageCleanupFailure',
    ]),
    '!macro GRM_PRUNE_PACKAGE_DIRECTORIES',
    ...directories.map(item => [
      '  Push "' + nsisString(item) + '"',
      '  Call un.grmCheckPackageDirectory',
      '  Pop $R0',
      '  StrCmp $R0 "1" +2',
      '  Goto grmUninstallUnsafe',
      '  RMDir "$INSTDIR\\' + nsisString(item) + '"',
      '  ClearErrors',
    ].join('\n')),
    '!macroend',
    '!macro GRM_PRUNE_STAGE_DIRECTORIES',
    ...directories.map(item => [
      '  Push "$GRMStageRelative\\' + nsisString(item) + '"',
      '  Call un.grmCheckPackageDirectory',
      '  Pop $R0',
      '  StrCmp $R0 "1" +2',
      '  Goto grmUninstallUnsafe',
      '  RMDir "$GRMStageRoot\\' + nsisString(item) + '"',
      '  ClearErrors',
    ].join('\n')),
    '!macroend',
    '',
  ]
  return lines.join('\n')
}

try {
  const [, , archiveArg, includeArg] = process.argv
  if (!archiveArg || !includeArg) throw new Error('Expected APP_64 archive and NSIS include output paths.')
  const archivePath = path.resolve(archiveArg)
  const includePath = path.resolve(includeArg)
  fs.writeFileSync(includePath, createInclude(archivePath), 'utf8')
} catch (error) {
  fail(error && error.message ? error.message : String(error))
}
