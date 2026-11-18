'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const EXPECTED_VERSION = '24.13.3'
const UPSTREAM_FIX = 'https://github.com/electron-userland/electron-builder/pull/9564'
const RELATED_ISSUES = [
  'https://github.com/electron-userland/electron-builder/issues/7921',
  'https://github.com/electron-userland/electron-builder/issues/8536',
]

function isWindowsBuilderInvocation() {
  if (process.platform !== 'win32' || !process.argv[1] || !process.argv.slice(2).includes('--win')) return false
  const expectedEntry = path.resolve(__dirname, '..', 'node_modules', 'electron-builder', 'cli.js')
  try {
    return fs.realpathSync(path.resolve(process.argv[1])).toLowerCase() ===
      fs.realpathSync(expectedEntry).toLowerCase()
  } catch (_) {
    return false
  }
}

if (isWindowsBuilderInvocation()) {
  const electronBuilderVersion = require('electron-builder/package.json').version
  const appBuilderLibVersion = require('app-builder-lib/package.json').version
  if (electronBuilderVersion !== EXPECTED_VERSION || appBuilderLibVersion !== EXPECTED_VERSION) {
    throw new Error(
      '[grm-nsis-compat] Expected electron-builder/app-builder-lib ' + EXPECTED_VERSION +
      '; found ' + electronBuilderVersion + '/' + appBuilderLibVersion + '.'
    )
  }

  const nsisUtil = require('app-builder-lib/out/targets/nsis/nsisUtil')
  const originalTemplateDir = path.resolve(nsisUtil.nsisTemplatesDir)
  const sourcePath = path.join(originalTemplateDir, 'multiUser.nsh')
  const originalTemplate = fs.readFileSync(sourcePath, 'utf8')
  const source = originalTemplate.replace(/\r\n/g, '\n')
  const quote = String.fromCharCode(34)
  const macro = name => '$' + '{' + name + '}'

  // Mirror upstream's bounded lstrcpynW copy and guarded CoTaskMemFree while
  // preserving the NSIS System plugin registers. See PR #9564 and issues #7921/#8536.
  const oldBlock = [
    '      StrCpy $0 ' + quote + '$LocalAppData\\Programs' + quote,
    '      System::Store S',
    '      # Win7 has a per-user programfiles known folder and this can be a non-default location',
    '      System::Call \'SHELL32::SHGetKnownFolderPath(g ' + quote + macro('FOLDERID_UserProgramFiles') + quote +
      ', i ' + macro('KF_FLAG_CREATE') + ', p 0, *p .r2)i.r1\'',
    '      ' + macro('If') + ' $1 == 0',
    '        System::Call \'*$2(&w' + macro('NSIS_MAX_STRLEN') + ' .s)\'',
    '        StrCpy $0 $1',
    '        System::Call \'OLE32::CoTaskMemFree(p r2)\'',
    '      ' + macro('endif'),
    '      System::Store L',
  ].join('\n')

  const newBlock = [
    '      StrCpy $0 ' + quote + '$LocalAppData\\Programs' + quote,
    '      Push $1',
    '      Push $2',
    '      # UserProgramFiles is the per-user install root and can be a non-default location',
    '      StrCpy $2 0',
    '      System::Call \'SHELL32::SHGetKnownFolderPath(g ' + quote + macro('FOLDERID_UserProgramFiles') + quote +
      ', i ' + macro('KF_FLAG_CREATE') + ', p 0, *p .r2)i.r1\'',
    '      ' + macro('If') + ' $1 == 0',
    '        System::Call \'KERNEL32::lstrcpynW(w .r0, p r2, i ' + macro('NSIS_MAX_STRLEN') + ')p\'',
    '      ' + macro('endif'),
    '      # SHGetKnownFolderPath may return allocated memory even on failure',
    '      ' + macro('If') + ' $2 != 0',
    '        System::Call \'OLE32::CoTaskMemFree(p r2)\'',
    '      ' + macro('endif'),
    '      Pop $2',
    '      Pop $1',
  ].join('\n')

  const occurrence = source.indexOf(oldBlock)
  if (occurrence < 0 || source.indexOf(oldBlock, occurrence + oldBlock.length) >= 0) {
    throw new Error('[grm-nsis-compat] The exact 24.13.3 multiUser.nsh source block was not found once; refusing to patch.')
  }

  const tempBase = fs.realpathSync(os.tmpdir())
  const ownedRoot = fs.mkdtempSync(path.join(tempBase, 'grm-nsis-compat-'))
  const resolvedRoot = fs.realpathSync(ownedRoot)
  const relativeRoot = path.relative(tempBase, resolvedRoot)
  if (!relativeRoot || relativeRoot.startsWith('..') || path.isAbsolute(relativeRoot)) {
    throw new Error('[grm-nsis-compat] Temporary template copy escaped the OS temp root.')
  }

  process.once('exit', () => {
    try {
      fs.rmSync(resolvedRoot, { recursive: true, force: true })
    } catch (error) {
      process.stderr.write('[grm-nsis-compat] Could not remove owned temp templates: ' + error.message + '\n')
      if (process.exitCode == null || process.exitCode === 0) process.exitCode = 1
    }
  })

  const copiedTemplateDir = path.join(resolvedRoot, 'nsis')
  fs.cpSync(originalTemplateDir, copiedTemplateDir, { recursive: true, force: false, errorOnExist: true })
  const copiedMultiUserPath = path.join(copiedTemplateDir, 'multiUser.nsh')
  const patchedSource = source.replace(oldBlock, newBlock)
  const lineEnding = originalTemplate.includes('\r\n') ? '\r\n' : '\n'
  fs.writeFileSync(copiedMultiUserPath, patchedSource.replace(/\n/g, lineEnding), 'utf8')

  nsisUtil.nsisTemplatesDir = copiedTemplateDir
  process.stderr.write(
    '[grm-nsis-compat] Applied upstream ' + UPSTREAM_FIX +
    ' compatibility block (related: ' + RELATED_ISSUES.join(', ') + ').\n'
  )
}
