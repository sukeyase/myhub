'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { fileURLToPath } = require('node:url')
const { isDeepStrictEqual } = require('node:util')
const { listSourceRules } = require('../database/library-policy-repository')
const { createSourcePathEvaluator, evaluateSourcePath } = require('./library-source-policy')

const SOURCE_FIELDS = ['resourcePath', 'filePath', 'executablePath']
const MEDIA_FIELDS = ['coverPath', 'thumbnail', 'thumbnailPath', 'favicon', 'iconPath', 'backgroundPath']
const MAX_DIRECTORY_ENTRIES = 20_000
const MAX_DIRECTORIES = 512
const pathKey = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value)
const samePath = (left, right) => pathKey(left) === pathKey(right)
const isUnc = value => process.platform === 'win32' && !!value.match(/^[\\/]{2}/)

function isLibraryWritePolicyEnabled(db) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'library_policy'").get())
}

function sourceError(code) {
  const error = new Error(code)
  error.bizCode = code
  throw error
}

function readField(record, field) {
  const value = record?.[field]
  return value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value
}

function localPath(value) {
  if (typeof value !== 'string' || value.length === 0) return null
  if (/^file:/i.test(value)) {
    try { return fileURLToPath(value) } catch (_) { sourceError('SOURCE_REVIEW_REQUIRED') }
  }
  return path.isAbsolute(value) ? value : null
}

function mediaSource(value, databasePath) {
  if (typeof value !== 'string' || !value || webAddress(value) || /^data:/i.test(value)) return null
  if (/^archive:/i.test(value)) {
    let parsed
    try { parsed = require('../utils/archive-protocol').parseArchiveRequestUrl(value) } catch (_) {}
    if (!parsed) sourceError('SOURCE_REVIEW_REQUIRED')
    return { source: parsed.archivePath, managed: false }
  }
  const absolute = localPath(value)
  if (absolute) return { source: absolute, managed: false }
  if (!path.isAbsolute(databasePath)) sourceError('SOURCE_REVIEW_REQUIRED')
  const relative = value.replace(/\\/g, '/').replace(/^SaveData\//i, '')
  if (relative.includes(':') || relative.split('/').includes('..')) sourceError('SOURCE_REVIEW_REQUIRED')
  return {
    source: path.resolve(path.dirname(databasePath), relative),
    managed: /^[a-z0-9_-]+\/(?:covers|thumbnails)\//i.test(relative),
  }
}

function webAddress(value) {
  if (typeof value !== 'string') return false
  try { return ['http:', 'https:'].includes(new URL(value).protocol) } catch (_) { return false }
}

function offlineDrive(input) {
  if (process.platform !== 'win32') return null
  const root = path.parse(input).root
  if (!/^[a-z]:[\\/]$/i.test(root)) return null
  try {
    fs.lstatSync(root)
  } catch (error) {
    if (['ENOENT', 'ENODEV', 'ENXIO'].includes(error.code)) return root
  }
  return null
}

function sourceRulesForTransaction(db) {
  if (!isLibraryWritePolicyEnabled(db)) return null
  const rules = listSourceRules(db)
  const unresolved = []
  for (const rule of [...rules]) {
    if (rule.mode !== 'protected') continue
    if (isUnc(rule.path)) {
      unresolved.push(null)
      continue
    }
    try {
      const resolved = fs.realpathSync(rule.path)
      if (!samePath(resolved, rule.path)) rules.push({ path: resolved, mode: 'protected' })
    } catch (_) {
      unresolved.push(offlineDrive(rule.path))
    }
  }
  return { rules, unresolved, checkedAncestors: new Set() }
}

function verifySource(input, policy, confirmedGeneral, allowUnknownMedia = false) {
  const lexical = evaluateSourcePath(input, policy.rules)
  if (lexical.disposition === 'protected' || (lexical.traversable && !lexical.allowsAggregate)) {
    sourceError('SOURCE_PROTECTED')
  }

  if (!lexical.traversable) sourceError('SOURCE_REVIEW_REQUIRED')
  if (isUnc(input) && !confirmedGeneral && lexical.disposition !== 'general') sourceError('SOURCE_REVIEW_REQUIRED')
  let resolved
  let stat
  try {
    resolved = fs.realpathSync(input)
    stat = fs.lstatSync(input)
  } catch (_) {
    sourceError('SOURCE_REVIEW_REQUIRED')
  }
  const verdict = evaluateSourcePath(input, policy.rules, { resolvedPath: resolved })
  if (verdict.disposition === 'protected' || (verdict.traversable && !verdict.allowsAggregate)) {
    sourceError('SOURCE_PROTECTED')
  }
  if (!verdict.traversable || !samePath(input, resolved) || stat.isSymbolicLink() ||
      (!stat.isFile() && !stat.isDirectory()) || (stat.isFile() && stat.nlink > 1) ||
      policy.unresolved.some(root => !root || samePath(root, path.parse(resolved).root))) {
    sourceError('SOURCE_REVIEW_REQUIRED')
  }
  const checked = []
  for (let parent = path.dirname(input); !policy.checkedAncestors.has(parent); parent = path.dirname(parent)) {
    let ancestor
    try { ancestor = fs.lstatSync(parent) } catch (_) { sourceError('SOURCE_REVIEW_REQUIRED') }
    if (ancestor.isSymbolicLink() || !ancestor.isDirectory()) sourceError('SOURCE_REVIEW_REQUIRED')
    checked.push(parent)
    if (parent === path.dirname(parent)) break
  }
  for (const parent of checked) policy.checkedAncestors.add(parent)
  if (verdict.disposition !== 'general' && !confirmedGeneral && !allowUnknownMedia) sourceError('SOURCE_REVIEW_REQUIRED')
  return stat
}

function stamp(stat) {
  return [stat.dev, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs, stat.birthtimeMs]
}

function verifyTreeProof(source, stat, directoryProofs) {
  const proof = directoryProofs?.get(pathKey(source))
  if (!proof && !stat.isDirectory()) return
  if (!proof) sourceError('SOURCE_REVIEW_REQUIRED')
  if (!stat.isDirectory()) {
    if (proof.kind !== 'file' || !isDeepStrictEqual(stamp(stat), proof.identity)) sourceError('FILE_CHANGED')
    return
  }
  if (proof.kind !== 'directory') sourceError('FILE_CHANGED')
  for (const [directory, identity] of proof.directories) {
    let current
    try { current = fs.lstatSync(directory) } catch (_) { sourceError('FILE_CHANGED') }
    if (!current.isDirectory() || current.isSymbolicLink() || !isDeepStrictEqual(stamp(current), identity)) {
      sourceError('FILE_CHANGED')
    }
  }
}

function readCandidate(candidate) {
  if (typeof candidate?.jsonData !== 'string') return candidate
  try { return JSON.parse(candidate.jsonData) } catch (_) { return null }
}

async function prepareLibraryDirectoryProofs(db, requests) {
  const proofs = new Map()
  if (!isLibraryWritePolicyEnabled(db)) return proofs
  const rules = listSourceRules(db)
  // A protected UNC rule may be an alias; leave it unresolved at commit and
  // avoid contacting a remote host while preparing an unrelated write.
  const evaluate = createSourcePathEvaluator(rules.filter(rule => !isUnc(rule.path)))
  for (const { candidate: raw, current, confirmedGeneral = false } of requests) {
    const candidate = readCandidate(raw)
    for (const field of SOURCE_FIELDS) {
      const value = readField(candidate, field)
      if (current && isDeepStrictEqual(value, readField(current, field))) continue
      const source = localPath(value)
      if (!source || proofs.has(pathKey(source))) continue
      const lexical = evaluateSourcePath(source, rules)
      if (lexical.disposition === 'protected' || (lexical.traversable && !lexical.allowsAggregate)) sourceError('SOURCE_PROTECTED')
      if (!lexical.traversable) sourceError('SOURCE_REVIEW_REQUIRED')
      if (isUnc(source) && !confirmedGeneral && lexical.disposition !== 'general') sourceError('SOURCE_REVIEW_REQUIRED')
      let stat
      try {
        stat = await fs.promises.lstat(source)
      } catch (_) {
        proofs.set(pathKey(source), { kind: 'unavailable' })
        continue
      }
      if (!stat.isDirectory()) {
        proofs.set(pathKey(source), { kind: 'file', identity: stamp(stat) })
        continue
      }
      const verdict = await evaluate(source)
      if (verdict.disposition === 'protected') sourceError('SOURCE_PROTECTED')
      if (!verdict.traversable || !verdict.allowsAggregate ||
          (verdict.disposition !== 'general' && !confirmedGeneral)) sourceError('SOURCE_REVIEW_REQUIRED')
      let entries = 0
      let directories = 0
      const proof = []
      const pending = [source]
      try {
        while (pending.length) {
          const directory = pending.pop()
          if (++directories > MAX_DIRECTORIES) sourceError('SOURCE_DIRECTORY_LIMIT')
          const before = await fs.promises.lstat(directory)
          if (!before.isDirectory() || before.isSymbolicLink()) sourceError('SOURCE_REVIEW_REQUIRED')
          const children = await fs.promises.opendir(directory)
          for await (const child of children) {
            if (++entries > MAX_DIRECTORY_ENTRIES) sourceError('SOURCE_DIRECTORY_LIMIT')
            const childPath = path.join(directory, child.name)
            if (child.isDirectory()) {
              pending.push(childPath)
            } else {
              const childStat = await fs.promises.lstat(childPath)
              if (!childStat.isFile() || childStat.isSymbolicLink() || childStat.nlink > 1) sourceError('SOURCE_REVIEW_REQUIRED')
            }
          }
          const after = await fs.promises.lstat(directory)
          if (!isDeepStrictEqual(stamp(before), stamp(after))) sourceError('FILE_CHANGED')
          proof.push([directory, stamp(after)])
        }
      } catch (error) {
        if (error.bizCode) throw error
        sourceError('FILE_CHANGED')
      }
      proofs.set(pathKey(source), { kind: 'directory', directories: proof })
    }
  }
  return proofs
}

function validateBinding(candidate, current, primaryPaths) {
  const binding = readField(candidate, 'storageBinding')
  const previous = readField(current, 'storageBinding')
  if (!binding?.stableId) return
  if (current && !isDeepStrictEqual(binding, previous)) sourceError('SOURCE_REVIEW_REQUIRED')
  if (typeof binding.relativePath !== 'string' || path.isAbsolute(binding.relativePath) ||
      !primaryPaths.length || !samePath(path.resolve(path.parse(primaryPaths[0]).root, binding.relativePath), primaryPaths[0])) {
    sourceError('SOURCE_REVIEW_REQUIRED')
  }
}

function createLibraryWritePolicy(db) {
  const policy = sourceRulesForTransaction(db)
  if (!policy) return null

  return function assertResourceWrite(candidate, { current, identity, confirmedGeneral = false, directoryProofs } = {}) {
    const primaryPaths = new Set()
    const primaryChanged = !current || [...SOURCE_FIELDS, 'storageBinding'].some(field =>
      !isDeepStrictEqual(readField(candidate, field), readField(current, field)))

    if (primaryChanged) {
      for (const field of SOURCE_FIELDS) {
        const value = readField(candidate, field)
        if (value === undefined || value === null || value === '') continue
        if (identity === 'website' && webAddress(value)) continue
        const source = localPath(value)
        if (!source) sourceError('SOURCE_REVIEW_REQUIRED')
        primaryPaths.add(source)
      }
      validateBinding(candidate, current, [...primaryPaths])
      for (const source of primaryPaths) {
        const stat = verifySource(source, policy, confirmedGeneral)
        verifyTreeProof(source, stat, directoryProofs)
      }
    }

    for (const field of MEDIA_FIELDS) {
      const value = readField(candidate, field)
      if (current && isDeepStrictEqual(value, readField(current, field))) continue
      const media = mediaSource(value, db.name)
      if (media) {
        // The managed artwork store can be separate from the approved source.
        // It still cannot traverse a protected or unresolved alias.
        const stat = verifySource(media.source, policy, confirmedGeneral, media.managed)
        if (!stat.isFile()) sourceError('SOURCE_REVIEW_REQUIRED')
      }
    }

    return primaryChanged && (primaryPaths.size || SOURCE_FIELDS.some(field => webAddress(readField(candidate, field))))
      ? 'general' : undefined
  }
}

module.exports = { createLibraryWritePolicy, prepareLibraryDirectoryProofs, isLibraryWritePolicyEnabled }
