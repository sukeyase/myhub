const fs = require('fs')
const path = require('path')
const { createHash, randomUUID } = require('crypto')
const { resolveTableName } = require('../database/resource-table-map')
const { captureLibrarySession, isLibrarySessionCurrent } = require('./import-source-token')
const { canonicalResourceIdentity } = require('../database/resource-identity')

const SCAN_PROOF_TTL = 60 * 60 * 1000
const MAX_RECENT = 5

function pathKey(value) {
  return process.platform === 'win32' ? path.normalize(value).toLowerCase() : path.normalize(value)
}

function isInside(candidate, root) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
}

function scopeKey(databasePath, librarySession) {
  const key = createHash('sha256').update(pathKey(databasePath))
  if (librarySession?.libraryId) key.update('\u0000').update(librarySession.libraryId)
  return key.digest('hex')
}

function readStoredResources(databasePath, resources) {
  const Database = require('better-sqlite3')
  const db = new Database(databasePath, { readonly: true, fileMustExist: true })
  try {
    const queries = new Map()
    const stored = []
    for (const { resourceType, resourceId } of resources) {
      const table = resolveTableName(resourceType)
      if (!table) continue
      if (!queries.has(table)) {
        const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
        queries.set(table, exists ? db.prepare('SELECT jsonData FROM "' + table + '" WHERE id = ?') : null)
      }
      const row = queries.get(table)?.get(resourceId)
      if (!row) continue
      try {
        const payload = JSON.parse(row.jsonData)
        const { resourcePath } = payload
        const identity = payload.resourceType?.value ?? payload.resourceType
        stored.push({
          path: typeof resourcePath === 'string' ? resourcePath : resourcePath?.value,
          isManga: table === 'manga' && (identity == null || canonicalResourceIdentity(identity) === 'manga'),
        })
      } catch (_) {}
    }
    return stored
  } finally {
    db.close()
  }
}

function createRecentImportSources({ getDatabasePath, getHistoryDirectory, validateSelectedPath, getStoredResources = readStoredResources }) {
  const proofs = new WeakMap()

  function readScope(scope) {
    const file = path.join(getHistoryDirectory(), scope + '.json')
    try {
      const entries = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (Array.isArray(entries)) {
        return entries.filter(entry => typeof entry?.id === 'string' &&
          typeof entry.absolutePath === 'string' && path.isAbsolute(entry.absolutePath) &&
          typeof entry.identity === 'string').slice(0, MAX_RECENT)
      }
    } catch (_) {}
    return []
  }

  function list(librarySession = captureLibrarySession()) {
    if (!isLibrarySessionCurrent(librarySession)) return []
    return readScope(scopeKey(getDatabasePath(), librarySession)).map(({ id, absolutePath, lastScannedAt }) => ({
      id,
      label: path.basename(absolutePath) || absolutePath,
      lastScannedAt: Number.isFinite(lastScannedAt) ? lastScannedAt : 0,
    }))
  }

  async function resolve(id, databasePath, librarySession = captureLibrarySession()) {
    if (!isLibrarySessionCurrent(librarySession)) return null
    const entry = readScope(scopeKey(databasePath, librarySession)).find(item => item.id === id)
    if (!entry) return null
    const checked = await validateSelectedPath(entry.absolutePath)
    if (!isLibrarySessionCurrent(librarySession) || !checked.ok || checked.kind !== 'folder' || checked.identity !== entry.identity ||
        pathKey(checked.absolutePath) !== pathKey(entry.absolutePath)) return null
    return checked
  }

  function issue(sender, databasePath, selectedRoots, candidates, eligibleAlbumPaths = [], librarySession = captureLibrarySession()) {
    if (!isLibrarySessionCurrent(librarySession)) return undefined
    if (selectedRoots.length === 0 || candidates.length === 0) return undefined
    const now = Date.now()
    let owned = proofs.get(sender)
    if (!owned) {
      owned = new Map()
      proofs.set(sender, owned)
    }
    for (const [id, entry] of owned) {
      if (entry.expires <= now || owned.size >= 8) owned.delete(id)
    }
    const id = randomUUID()
    owned.set(id, {
      databasePath,
      librarySession,
      scannedAt: now,
      roots: selectedRoots,
      paths: new Set(candidates.map(candidate => pathKey(candidate.absolutePath))),
      albumPaths: new Set(eligibleAlbumPaths
        .filter(album => typeof album === 'string' && path.isAbsolute(album))
        .map(pathKey)
        .filter(album => selectedRoots.some(root => isInside(album, pathKey(root.absolutePath))))),
      expires: now + SCAN_PROOF_TTL,
    })
    return id
  }

  function record(sender, id, resources, verifiedPaths) {
    const owned = proofs.get(sender)
    const entry = owned?.get(id)
    if (!entry || entry.expires <= Date.now() || entry.databasePath !== getDatabasePath() ||
        !isLibrarySessionCurrent(entry.librarySession)) return false
    owned.delete(id)

    const successes = new Set()
    for (const { path: resourcePath, isManga } of getStoredResources(entry.databasePath, resources)) {
      if (typeof resourcePath !== 'string' || !path.isAbsolute(resourcePath)) continue
      const key = pathKey(resourcePath)
      if ((!verifiedPaths || verifiedPaths.has(key)) && (entry.paths.has(key) || (isManga && entry.albumPaths.has(key)))) successes.add(key)
    }
    if (entry.databasePath !== getDatabasePath() || !isLibrarySessionCurrent(entry.librarySession) || successes.size === 0) return false
    const roots = entry.roots.filter(root => [...successes].some(candidate => isInside(candidate, pathKey(root.absolutePath))))
    if (roots.length === 0) return false
    const scope = scopeKey(entry.databasePath, entry.librarySession)
    const current = readScope(scope)
    const next = roots.map(({ absolutePath, identity }) => ({
      id: current.find(item => pathKey(item.absolutePath) === pathKey(absolutePath) && item.identity === identity)?.id || randomUUID(),
      absolutePath,
      identity,
      lastScannedAt: entry.scannedAt,
    }))
    const added = new Set(next.map(item => pathKey(item.absolutePath)))
    const updated = [...next, ...current.filter(item => !added.has(pathKey(item.absolutePath)))].slice(0, MAX_RECENT)
    const directory = getHistoryDirectory()
    fs.mkdirSync(directory, { recursive: true })
    const file = path.join(directory, scope + '.json')
    const temporary = path.join(directory, randomUUID() + '.tmp')
    try {
      fs.writeFileSync(temporary, JSON.stringify(updated), { flag: 'wx' })
      fs.renameSync(temporary, file)
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary)
    }
    return true
  }

  async function recordVerified(sender, id, resources, approvePath, policyStillCurrent) {
    const owned = proofs.get(sender)
    const entry = owned?.get(id)
    if (!entry || entry.expires <= Date.now() || entry.databasePath !== getDatabasePath() ||
        !isLibrarySessionCurrent(entry.librarySession)) return false
    const approvedRoots = []
    for (const root of entry.roots) {
      if (await approvePath(root.absolutePath, true)) approvedRoots.push(root)
      if (!isLibrarySessionCurrent(entry.librarySession)) return false
    }
    if (approvedRoots.length !== entry.roots.length) {
      owned.delete(id)
      return false
    }
    const verifiedPaths = new Set()
    for (const { path: resourcePath, isManga } of getStoredResources(entry.databasePath, resources)) {
      if (typeof resourcePath !== 'string' || !path.isAbsolute(resourcePath)) continue
      const key = pathKey(resourcePath)
      if ((entry.paths.has(key) || (isManga && entry.albumPaths.has(key))) && await approvePath(resourcePath, isManga)) {
        verifiedPaths.add(key)
      }
    }
    if (policyStillCurrent && !await policyStillCurrent()) return false
    if (owned.get(id) !== entry || !isLibrarySessionCurrent(entry.librarySession)) return false
    return record(sender, id, resources, verifiedPaths)
  }

  function getPreferredMode() {
    const librarySession = captureLibrarySession()
    if (!librarySession) return null
    const file = path.join(getHistoryDirectory(), scopeKey(getDatabasePath()) + '.mode')
    try { return fs.readFileSync(file, 'utf8') || null } catch (_) { return null }
  }

  function setPreferredMode(mode) {
    const librarySession = captureLibrarySession()
    if (!librarySession) return false
    const directory = getHistoryDirectory()
    const file = path.join(directory, scopeKey(getDatabasePath()) + '.mode')
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(file, mode)
    return true
  }

  function discard(sender, id) {
    return typeof id === 'string' && proofs.get(sender)?.delete(id) === true
  }

  return { issue, list, record, recordVerified, discard, resolve, getPreferredMode, setPreferredMode }
}

module.exports = { createRecentImportSources }
