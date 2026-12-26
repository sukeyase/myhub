'use strict'

const { constants, promises: fs } = require('node:fs')
const { createHash } = require('node:crypto')
const path = require('node:path')
const { isPrivatePathLexical } = require('../private/ordinary-boundary')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { canonicalResourceIdentity, identityToTableName } = require('../database/resource-identity')
const { assertOrdinaryTransferClear } = require('../private/library-transfer')

const MAX_REFS = 200
const MAX_COMPARE_BYTES = 2 * 1024 * 1024 * 1024
const MAX_FILE_BYTES = 512 * 1024 * 1024
const CHUNK_BYTES = 256 * 1024
const ABSENT = new Set(['ENOENT', 'ENOTDIR'])
const OFFLINE = new Set(['ENODEV', 'ENXIO', 'ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT'])
const HEALTH_STATES = new Set(['available', 'missing', 'offline', 'unavailable'])
const NON_ORDINARY_CLASSIFICATIONS = new Set(['adult', 'private', 'protected', 'unknown'])
const tableExists = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)
const fault = code => Object.assign(new Error(code), { code })
const key = file => process.platform === 'win32' ? file.toLowerCase() : file
const value = field => field && typeof field === 'object' ? field.value : field
const refKey = ref => JSON.stringify([ref.resourceType, ref.resourceId])
const snapshot = stat => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink].join(':')
const quote = name => '"' + name + '"'

function contains(parent, file) {
  const relative = path.relative(parent, file)
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
}

function safePath(file, scope) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /[\0\r\n]/.test(file)) return null
  if (process.platform === 'win32' &&
      (!/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/.?]+[\\/][^\\/]+[\\/]?)/i.test(file) || file.slice(2).includes(':'))) return null
  const normalized = path.resolve(file)
  if (file.split(/[\\/]/).some(part => part === '..' || part === '.' || /[ .]$/.test(part))) return null
  if (/(?:^|[\\/])(?:SaveData|Backups)(?:[\\/]|$)/i.test(normalized)) return null
  if (scope === 'public' && (isPrivatePathLexical(file) || isPrivatePathLexical(normalized))) return null
  return normalized
}

async function inspectSource(file, { scope, libraryId, evaluateSource, purpose, expected, checkpoint }) {
  file = safePath(file, scope)
  if (!file) return { status: 'unavailable' }
  checkpoint()
  if (await evaluateSource(file, { scope, libraryId, purpose }) !== true) return { status: 'unavailable' }
  checkpoint()
  try {
    const stat = await fs.lstat(file)
    if ((!stat.isFile() && !stat.isDirectory()) || stat.isSymbolicLink() ||
        (stat.isFile() && stat.nlink !== 1) || (expected === 'directory' && !stat.isDirectory())) {
      return { status: 'unavailable' }
    }
    const canonical = await fs.realpath(file)
    checkpoint()
    if (key(canonical) !== key(file) || !safePath(canonical, scope)) return { status: 'unavailable' }
    return { status: 'available', file, stat }
  } catch (error) {
    if (OFFLINE.has(error.code)) return { status: 'offline' }
    if (!ABSENT.has(error.code)) return { status: 'unavailable' }
    if (expected === 'directory') return { status: 'offline' }
    const volume = path.parse(file).root
    try {
      await fs.lstat(volume)
      checkpoint()
      return { status: 'missing' }
    } catch (volumeError) {
      if (ABSENT.has(volumeError.code) || OFFLINE.has(volumeError.code)) return { status: 'offline' }
      return { status: 'unavailable' }
    }
  }
}

function createCatalogHealth({
  scope, libraryId, withDatabase, evaluateSource, confirmContent, checkManagedSource, resolveBoundSource, isOffline
}) {
  const publicDb = scope === 'public'
  const toRef = (resourceType, resourceId) => ({ libraryId, resourceType, resourceId })

  function normalizeRefs(input, required) {
    if (input === undefined && !required) return null
    if (!Array.isArray(input) || input.length > MAX_REFS) throw fault('CATALOG_MONITOR_INPUT')
    const refs = new Map()
    for (const ref of input) {
      if (!ref || ref.libraryId !== libraryId || typeof ref.resourceType !== 'string' ||
          typeof ref.resourceId !== 'string' || !ref.resourceId.length || ref.resourceId.length > 512 ||
          !ref.resourceType.length || ref.resourceType.length > 64 ||
          !identityToTableName(ref.resourceType)) throw fault('CATALOG_MONITOR_INPUT')
      refs.set(refKey(ref), toRef(ref.resourceType, ref.resourceId))
    }
    return [...refs.values()]
  }

  function verifyDatabase(db) {
    const version = db.pragma('user_version', { simple: true })
    if (version !== (publicDb ? 8 : 1)) throw fault('CATALOG_MONITOR_DATABASE')
    if (publicDb) {
      if (!tableExists(db, 'media_playback_library') || !tableExists(db, 'library_policy') ||
          db.prepare('SELECT libraryId FROM media_playback_library WHERE singleton=1').get()?.libraryId !== libraryId ||
          !['completed', 'skipped'].includes(
            db.prepare('SELECT reviewState FROM library_policy WHERE singleton=1').get()?.reviewState
          )) throw fault('CATALOG_MONITOR_DATABASE')
      try {
        assertOrdinaryTransferClear(db)
      } catch {
        throw fault('CATALOG_MONITOR_DATABASE')
      }
    } else if (!tableExists(db, 'private_library') ||
        db.prepare('SELECT library_id FROM private_library WHERE singleton=1').get()?.library_id !== libraryId ||
        (tableExists(db, 'private_transfer_journal') &&
        db.prepare("SELECT 1 FROM private_transfer_journal WHERE phase <> 'done' LIMIT 1").get())) {
      throw fault('CATALOG_MONITOR_DATABASE')
    }
  }

  function database(checkpoint, run) {
    checkpoint()
    return withDatabase(db => {
      checkpoint()
      verifyDatabase(db)
      return run(db)
    })
  }

  function publicRow(table, row) {
    if (!row) return null
    try {
      const data = JSON.parse(row.jsonData)
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null
      const classifications = ['classification', 'contentClassification', 'contentRating', 'privacy', 'sensitivity', 'scope', 'rating']
        .map(name => value(data[name]))
      if (value(data.adult) === true || value(data.isAdult) === true || classifications.some(
        entry => typeof entry === 'string' && NON_ORDINARY_CLASSIFICATIONS.has(entry.trim().toLowerCase())
      )) return null
      const type = canonicalResourceIdentity(value(data.resourceType) ?? table)
      if (identityToTableName(type) !== table) return null
      const paths = [value(data.resourcePath), value(data.filePath)].filter(Boolean)
      const source = paths[0] || ''
      const pathKnown = paths.every(candidate => typeof candidate === 'string' && candidate === source)
      return {
        ref: toRef(type, row.id), source: typeof source === 'string' ? source : '',
        readable: pathKnown && type !== 'website', binding: value(data.storageBinding), identity: row.jsonData,
      }
    } catch {
      return null
    }
  }

  function privateRow(row) {
    return row && {
      ref: toRef(row.resource_type, row.id), source: row.source_path, objectId: row.object_id,
      readable: row.storage_mode === 'reference', identity: JSON.stringify(row),
    }
  }

  function getRow(db, ref) {
    if (!publicDb) return tableExists(db, 'private_resources') && privateRow(db.prepare(
      "SELECT * FROM private_resources WHERE library_id=? AND resource_type=? AND id=? AND classification IN ('general','adult')"
    ).get(libraryId, ref.resourceType, ref.resourceId))
    const table = identityToTableName(ref.resourceType)
    const row = tableExists(db, table) && publicRow(table, db.prepare(
      'SELECT id, jsonData FROM ' + quote(table) + ' WHERE id=?'
    ).get(ref.resourceId))
    return row && row.ref.resourceType === ref.resourceType ? row : null
  }

  function listRows(db, refs) {
    if (refs) return { rows: refs.map(ref => getRow(db, ref)).filter(Boolean), truncated: false }
    if (!publicDb) {
      const rows = tableExists(db, 'private_resources') ? db.prepare(
        "SELECT * FROM private_resources WHERE library_id=? AND classification IN ('general','adult') ORDER BY id LIMIT ?"
      ).all(libraryId, MAX_REFS + 1).map(privateRow) : []
      return { rows: rows.slice(0, MAX_REFS), truncated: rows.length > MAX_REFS }
    }
    const rows = []
    let remaining = MAX_REFS + 1
    for (const table of RESOURCE_TABLES) {
      if (!tableExists(db, table)) continue
      const selected = db.prepare('SELECT id, jsonData FROM ' + quote(table) + ' ORDER BY id LIMIT ?').all(remaining)
      rows.push(...selected.map(row => publicRow(table, row)).filter(Boolean))
      remaining -= selected.length
      if (!remaining) break
    }
    return { rows: rows.slice(0, MAX_REFS), truncated: !remaining }
  }

  async function inspectRow(row, purpose, checkpoint) {
    checkpoint()
    if (purpose === 'health' && !publicDb && row.objectId) {
      const status = await checkManagedSource?.({ ...row.ref, objectId: row.objectId }, checkpoint)
      checkpoint()
      return { status: HEALTH_STATES.has(status) ? status : 'unavailable' }
    }
    if (!row.readable || row.objectId) return { status: 'unavailable' }
    let source = row.source
    if (row.binding != null) {
      const resolved = await resolveBoundSource?.({ ...row.ref, source, binding: row.binding })
      checkpoint()
      if (resolved?.status !== 'available') {
        return { status: resolved?.status === 'offline' ? 'offline' : 'unavailable' }
      }
      source = resolved.path
    }
    const result = await inspectSource(source, { scope, libraryId, evaluateSource, purpose, checkpoint })
    checkpoint()
    if (purpose === 'health' && result.status === 'missing' && isOffline(source)) return { status: 'offline' }
    return result
  }

  async function health(input, checkpoint) {
    const refs = normalizeRefs(input.refs, false)
    const { rows, truncated } = database(checkpoint, db => listRows(db, refs))
    const checked = []
    for (const row of rows) {
      const { status } = await inspectRow(row, 'health', checkpoint)
      checked.push([row, status])
    }
    const items = database(checkpoint, db => db.transaction(() => {
      checkpoint()
      verifyDatabase(db)
      const items = []
      if (!checked.length) return items
      db.exec('CREATE TABLE IF NOT EXISTS catalog_resource_health (' +
        'library_id TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT NOT NULL, ' +
        'source_path TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY (library_id, resource_type, resource_id))')
      const upsert = db.prepare('INSERT INTO catalog_resource_health VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT (library_id, resource_type, resource_id) DO UPDATE SET source_path=excluded.source_path, status=excluded.status')
      for (const [row, status] of checked) {
        checkpoint()
        if (getRow(db, row.ref)?.identity !== row.identity) continue
        upsert.run(libraryId, row.ref.resourceType, row.ref.resourceId, row.source, status)
        items.push({ ...row.ref, status })
      }
      return items
    }).immediate())
    return { status: 'complete', items, ...(truncated && { truncated }) }
  }

  async function readStable(candidate, checkpoint) {
    let handle
    let buffer
    try {
      const before = await inspectRow(candidate.row, 'duplicates', checkpoint)
      if (before.status !== 'available' || snapshot(before.stat) !== snapshot(candidate.stat)) return null
      handle = await fs.open(before.file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
      checkpoint()
      if (snapshot(await handle.stat()) !== snapshot(candidate.stat)) return null
      const hash = createHash('sha256')
      buffer = Buffer.alloc(Math.min(candidate.stat.size, CHUNK_BYTES))
      let offset = 0
      while (offset < candidate.stat.size) {
        checkpoint()
        const result = await handle.read(buffer, 0, Math.min(buffer.length, candidate.stat.size - offset), offset)
        checkpoint()
        if (!result.bytesRead) return null
        hash.update(buffer.subarray(0, result.bytesRead))
        offset += result.bytesRead
      }
      if (snapshot(await handle.stat()) !== snapshot(candidate.stat)) return null
      const after = await inspectRow(candidate.row, 'duplicates', checkpoint)
      if (after.status !== 'available' || snapshot(after.stat) !== snapshot(candidate.stat)) return null
      return hash.digest('hex')
    } catch (error) {
      checkpoint()
      if (error?.code === 'CATALOG_MONITOR_CANCELLED') throw error
      return null
    } finally {
      buffer?.fill(0)
      await handle?.close()
    }
  }

  async function duplicates(input, checkpoint) {
    const refs = normalizeRefs(input.refs, true)
    if (input.confirmContent !== undefined && typeof input.confirmContent !== 'boolean') throw fault('CATALOG_MONITOR_INPUT')
    const rows = database(checkpoint, db => listRows(db, refs)).rows
    const buckets = new Map()
    let skipped = refs.length - rows.length
    for (const row of rows) {
      const probe = await inspectRow(row, 'duplicates', checkpoint)
      if (probe.status !== 'available' || !probe.stat.isFile()) {
        skipped++
        continue
      }
      const size = probe.stat.size
      const bucket = buckets.get(size) || []
      bucket.push({ row, stat: probe.stat })
      buckets.set(size, bucket)
    }
    const candidates = [...buckets.values()].filter(bucket => bucket.length > 1)
    const groups = []
    if (!input.confirmContent) {
      database(checkpoint, db => {
        for (const bucket of candidates) {
          const items = bucket.filter(entry => getRow(db, entry.row.ref)?.identity === entry.row.identity)
            .map(entry => entry.row.ref)
          if (items.length > 1) groups.push({ status: 'candidate', items })
        }
      })
      return { status: 'complete', groups, skipped }
    }
    const count = candidates.reduce((sum, bucket) => sum + bucket.length, 0)
    if (count && await confirmContent?.({ scope, libraryId, count }) !== true) {
      checkpoint()
      return { status: 'declined', groups, skipped }
    }
    checkpoint()
    let remaining = MAX_COMPARE_BYTES
    for (const bucket of candidates) {
      const contents = new Map()
      for (const entry of bucket) {
        checkpoint()
        const { size } = entry.stat
        if (size > MAX_FILE_BYTES || size > remaining ||
            database(checkpoint, db => getRow(db, entry.row.ref)?.identity) !== entry.row.identity) {
          skipped++
          continue
        }
        remaining -= size
        const digest = await readStable(entry, checkpoint)
        if (!digest) {
          skipped++
          continue
        }
        const rows = contents.get(digest) || []
        rows.push(entry.row)
        contents.set(digest, rows)
      }
      const matches = database(checkpoint, db => [...contents.values()].map(rows => rows.filter(
        row => getRow(db, row.ref)?.identity === row.identity
      )))
      for (const rows of matches) {
        if (rows.length > 1) groups.push({ status: 'matching-content', items: rows.map(row => row.ref) })
      }
    }
    return { status: 'complete', groups, skipped }
  }

  return { health, duplicates, assertDatabase: checkpoint => database(checkpoint, () => undefined) }
}

module.exports = { createCatalogHealth, inspectSource, safePath, contains, snapshot, fault }
