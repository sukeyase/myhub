'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { fileURLToPath } = require('node:url')

const windows = process.platform === 'win32'
const missing = new Set(['ENOENT', 'ENOTDIR'])
const offline = new Set(['ENOENT', 'ENODEV', 'ENXIO'])
let boundary = null
const { resolveAppDataPath } = require('../utils/data-root')

function localPath(value, allowBare) {
  if (value instanceof URL) value = value.href
  if (typeof value !== 'string') return null
  value = value.trim()
  if (/^file:/i.test(value)) {
    try { value = fileURLToPath(value) } catch { return false }
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !(windows && /^[a-z]:/i.test(value))) {
    return null
  }
  if (!value || (!allowBare && /[\r\n]/.test(value))) return null
  if (!allowBare && !path.isAbsolute(value) && !/^\.{1,2}(?:[\\/]|$)/.test(value) &&
      !(windows && /^[a-z]:/i.test(value))) return null
  if (allowBare && /^SaveData(?:[\\/]|$)/.test(value)) {
    try { value = resolveAppDataPath(value) } catch { return false }
  }
  if (value.includes('\0')) return false
  if (windows) {
    // Device namespaces can name storage outside the ordinary Win32 path rules.
    if (/^[\\/]{2}[?.][\\/]|^[\\/]\?\?[\\/]/.test(value)) return false
    if (/^[a-z]:(?![\\/])/i.test(value)) value = path.resolve(value)
    const { root } = path.parse(value)
    const parts = value.slice(root.length).split(/[\\/]/).map(part => {
      const base = part.split(':', 1)[0].replace(/ +$/, '')
      return base === '.' || base === '..' ? base : base.replace(/\.+$/, '')
    })
    value = root + parts.join(path.sep)
  }
  return path.isAbsolute(value) ? value : process.cwd() + path.sep + value
}

function contains(parent, child) {
  const relative = path.relative(parent, child)
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
}

function overlaps(parent, child, includeAncestors) {
  return contains(parent, child) || (includeAncestors && contains(child, parent))
}

// Preserve the candidate's original components for realpath. Resolve the nearest
// existing parent for new files, and reject dangling links and inaccessible aliases.
function* probePath(file) {
  const tail = []
  let component = file
  while (true) {
    const stat = yield ['lstat', component]
    if (!stat.error) {
      const resolved = yield ['realpath', component]
      if (resolved.error) return null
      const canonical = path.resolve(resolved.value, ...tail)
      if (tail.length || !stat.value.isSymbolicLink()) {
        return { canonical, stat: tail.length ? null : stat.value }
      }
      const target = yield ['lstat', canonical]
      return target.error ? null : { canonical, stat: target.value }
    }
    const parent = path.dirname(component)
    if (parent === component) {
      // An offline local drive has no reachable alias.
      if (windows && /^[a-z]:[\\/]$/i.test(component) && offline.has(stat.error.code)) {
        return { canonical: path.resolve(file), stat: null }
      }
      return null
    }
    if (!missing.has(stat.error.code) && !(windows && offline.has(stat.error.code))) return null
    tail.unshift(path.basename(component))
    component = parent
  }
}

function performSync([operation, file]) {
  try {
    const value = operation === 'realpath' ? fs.realpathSync.native(file) : fs.lstatSync(file)
    return { value }
  } catch (error) {
    return { error }
  }
}

function resolveSync(file) {
  const probe = probePath(file)
  let step = probe.next()
  while (!step.done) step = probe.next(performSync(step.value))
  return step.value
}

async function resolveAsync(file) {
  const probe = probePath(file)
  let step = probe.next()
  while (!step.done) {
    const [operation, component] = step.value
    let result
    try { result = { value: await fs.promises[operation](component) } } catch (error) { result = { error } }
    step = probe.next(result)
  }
  return step.value
}

function registrationPath(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('INVALID_PRIVATE_BOUNDARY')
  const candidate = localPath(value, true)
  const resolved = candidate && resolveSync(candidate)
  if (!resolved || (resolved.stat && !resolved.stat.isDirectory())) throw new Error('INVALID_PRIVATE_BOUNDARY')
  return { lexical: path.resolve(candidate), canonical: resolved.canonical }
}

function installPrivateBoundary({ root, ordinaryRoots } = {}) {
  if (!Array.isArray(ordinaryRoots) || ordinaryRoots.length === 0) throw new Error('INVALID_PRIVATE_BOUNDARY')
  const { lexical, canonical } = registrationPath(root)
  if (boundary && (path.relative(boundary.canonical, canonical) || path.relative(boundary.lexical, lexical))) {
    throw new Error('PRIVATE_BOUNDARY_ALREADY_INSTALLED')
  }
  for (const ordinary of ordinaryRoots.map(registrationPath)) {
    if ([lexical, canonical].some(privatePath =>
      [ordinary.lexical, ordinary.canonical].some(ordinaryPath => overlaps(privatePath, ordinaryPath, true)))) {
      throw new Error('PRIVATE_BOUNDARY_OVERLAP')
    }
  }
  boundary = { lexical, canonical }
}

function containsProtected(file, includeAncestors) {
  return [boundary.lexical, boundary.canonical].some(root => overlaps(root, file, includeAncestors))
}

function protectedResult(resolved, includeAncestors) {
  if (!resolved) return true
  // Hard links have no distinguished original path. An ordinary alias cannot
  // establish that a multiply linked file resides outside the protected root.
  return containsProtected(resolved.canonical, includeAncestors) ||
    Boolean(resolved.stat?.isFile() && resolved.stat.nlink > 1)
}

function isPrivatePathLexical(value, { includeAncestors = false } = {}) {
  if (!boundary) return false
  const file = localPath(value, true)
  return file === false || (file !== null && containsProtected(path.resolve(file), includeAncestors))
}

function isPrivatePath(value, { includeAncestors = false } = {}) {
  if (!boundary) return false
  const file = localPath(value, true)
  if (file === null) return false
  return !file || containsProtected(path.resolve(file), includeAncestors) ||
    protectedResult(resolveSync(file), includeAncestors)
}

async function isPrivatePathAsync(value, { includeAncestors = false } = {}) {
  if (!boundary) return false
  const file = localPath(value, true)
  if (file === null) return false
  return !file || containsProtected(path.resolve(file), includeAncestors) ||
    protectedResult(await resolveAsync(file), includeAncestors)
}

const pathField = /(?:path|directory|dir|folder|source|target|destination|file|url)(?:s)?$/i
const contentField = /^(?:body|content|data|description|html|note|password|query|search|text|title)$/i

async function archiveHasUnverifiedEntries(file) {
  const root = await fs.promises.lstat(file).catch(error => {
    if (!missing.has(error.code)) throw error
    return null
  })
  if (!root?.isDirectory()) return false
  const pending = [file]
  while (pending.length) {
    const directory = pending.pop()
    const entries = await fs.promises.readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const child = path.join(directory, entry.name)
      if (containsProtected(child, false) || entry.isSymbolicLink()) return true
      if (entry.isDirectory()) pending.push(child)
      else if (!entry.isFile() || (await fs.promises.lstat(child)).nlink > 1) return true
    }
  }
  return false
}

function ordinaryIpcPathCheck(args, options) {
  if (!boundary) return null
  const pending = options.pathArguments
    ? options.pathArguments.map(index => [args[index], true])
    : args.map((value, index) => [value, index === 0 && options.firstBarePath])
  const archive = options.archiveTree && typeof args[0] === 'string' ? localPath(args[0], true) : null
  const visited = new Set()
  const candidates = new Set()
  while (pending.length) {
    const [value, isPathValue] = pending.pop()
    if (typeof value === 'string' || value instanceof URL) {
      const candidate = localPath(value, isPathValue)
      if (candidate === false) return true
      if (candidate !== null) {
        if (containsProtected(path.resolve(candidate), options.includeAncestors)) return true
        candidates.add(candidate)
        if (options.revealParent) candidates.add(path.dirname(candidate))
      }
      continue
    }
    if (!value || typeof value !== 'object' || visited.has(value) || ArrayBuffer.isView(value) ||
        value instanceof ArrayBuffer) continue
    visited.add(value)
    if (value instanceof Map) {
      for (const [key, entry] of value) {
        if (typeof key !== 'string' || !contentField.test(key)) {
          pending.push([entry, typeof key === 'string' && pathField.test(key)])
        }
        pending.push([key, false])
      }
    } else if (value instanceof Set || Array.isArray(value)) {
      for (const entry of value) pending.push([entry, isPathValue])
    } else {
      for (const [key, entry] of Object.entries(value)) {
        if (!contentField.test(key)) pending.push([entry, pathField.test(key)])
        pending.push([key, false])
      }
    }
  }
  if (!candidates.size) return null
  return (async () => {
    const batch = []
    for (const candidate of candidates) {
      batch.push(resolveAsync(candidate))
      if (batch.length === 16) {
        const resolved = await Promise.all(batch.splice(0))
        if (resolved.some(entry => protectedResult(entry, options.includeAncestors))) return true
      }
    }
    if ((await Promise.all(batch)).some(entry => protectedResult(entry, options.includeAncestors))) return true
    return archive ? archiveHasUnverifiedEntries(archive) : false
  })()
}

function hasPrivateBoundary() {
  return boundary !== null
}

function clearPrivateBoundaryForTest() {
  if (process.env.NODE_ENV !== 'test') throw new Error('PRIVATE_BOUNDARY_TEST_ONLY')
  boundary = null
}

module.exports = {
  installPrivateBoundary,
  hasPrivateBoundary,
  isPrivatePath,
  isPrivatePathAsync,
  isPrivatePathLexical,
  ordinaryIpcPathCheck,
  clearPrivateBoundaryForTest,
}
