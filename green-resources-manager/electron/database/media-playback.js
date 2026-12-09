'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomBytes, randomUUID } = require('node:crypto')
const {
  canonicalResourceIdentity,
  identityToTableName,
  TABLE_LEGACY_DEFAULT_TYPE,
} = require('./resource-identity')

const MAX_ACTIVE_LEASES = 512
const MAX_MEDIA_TIME_MS = 7 * 24 * 60 * 60 * 1000
const MEDIA_TYPES = new Set(['audio', 'video'])
const PLAYBACK_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/
const LEASE_PATTERN = /^[A-Za-z0-9_-]{43}$/

function ensurePlaybackSchema(db) {
  const existing = db.prepare(`
    SELECT name, type FROM sqlite_schema
    WHERE name IN (
      'media_playback_library', 'media_playback_state', 'idx_media_playback_recent',
      'media_playback_audio_cleanup', 'media_playback_video_cleanup'
    )
  `).all()
  if (existing.length === 5) return
  const version = db.pragma('user_version', { simple: true })
  if (!Number.isSafeInteger(version) || version < 8) throw new Error('BASE_SCHEMA_UNAVAILABLE')
  db.transaction(() => db.exec(`
      CREATE TABLE IF NOT EXISTS media_playback_library (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        libraryId TEXT NOT NULL UNIQUE CHECK (length(libraryId) = 36)
      );
      CREATE TABLE IF NOT EXISTS media_playback_state (
        resourceType TEXT NOT NULL CHECK (resourceType IN ('audio', 'video')),
        resourceId TEXT NOT NULL CHECK (length(resourceId) BETWEEN 1 AND 255),
        playbackId TEXT NOT NULL UNIQUE CHECK (
          length(playbackId) = 22 AND playbackId NOT GLOB '*[^A-Za-z0-9_-]*'
        ),
        positionMs INTEGER CHECK (positionMs IS NULL OR positionMs >= 0),
        durationMs INTEGER CHECK (durationMs IS NULL OR durationMs >= 0),
        completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
        updatedAtMs INTEGER CHECK (updatedAtMs IS NULL OR updatedAtMs >= 0),
        revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
        PRIMARY KEY (resourceType, resourceId),
        CHECK (
          (positionMs IS NULL AND durationMs IS NULL AND updatedAtMs IS NULL AND completed = 0 AND revision = 0) OR
          (positionMs IS NOT NULL AND durationMs IS NOT NULL AND updatedAtMs IS NOT NULL AND revision > 0)
        )
      );
      CREATE INDEX IF NOT EXISTS idx_media_playback_recent
        ON media_playback_state(updatedAtMs DESC, revision DESC)
        WHERE updatedAtMs IS NOT NULL;
      CREATE TRIGGER IF NOT EXISTS media_playback_audio_cleanup AFTER DELETE ON audio BEGIN
        DELETE FROM media_playback_state WHERE resourceType = 'audio' AND resourceId = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS media_playback_video_cleanup AFTER DELETE ON video BEGIN
        DELETE FROM media_playback_state WHERE resourceType = 'video' AND resourceId = OLD.id;
      END;
    `)).immediate()
}

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function ownKeysAre(value, keys) {
  if (!isPlainRecord(value)) return false
  const ownKeys = Reflect.ownKeys(value)
  return ownKeys.length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}

function identityOf(rawType) {
  const type = canonicalResourceIdentity(rawType)
  return MEDIA_TYPES.has(type) ? type : null
}

function validResourceId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 255 && !/[\u0000-\u001f\u007f]/.test(value)
}

function validOwner(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/.test(value)
}

function fieldValue(value) {
  return value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value
}

function publicProgress(row) {
  if (!row || row.positionMs === null || row.updatedAtMs === null) return null
  return {
    positionMs: row.positionMs,
    durationMs: row.durationMs,
    completed: row.completed === 1,
    updatedAtMs: row.updatedAtMs,
    revision: row.revision,
  }
}

function createMediaPlaybackService({
  Database,
  resolveDatabasePath,
  resolveMediaPath = require('../services/local-resource-path').resolveLocalResourcePath,
  now = Date.now,
  randomId = () => randomBytes(16).toString('base64url'),
  randomLease = () => randomBytes(32).toString('base64url'),
  uuid = randomUUID,
  maxActiveLeases = MAX_ACTIVE_LEASES,
}) {
  if (typeof Database !== 'function' || typeof resolveDatabasePath !== 'function') {
    throw new TypeError('Database and resolveDatabasePath are required')
  }

  const leases = new Map()
  const activeByMedia = new Map()

  function openActiveDatabase(expectedLibraryId) {
    let databasePath
    try { databasePath = resolveDatabasePath() } catch { return { error: 'PLAYBACK_UNAVAILABLE' } }
    if (typeof databasePath !== 'string' || !databasePath || !fs.existsSync(databasePath)) {
      return { error: 'PLAYBACK_UNAVAILABLE' }
    }
    let db
    try { db = new Database(databasePath, { timeout: 200, fileMustExist: true }) } catch { return { error: 'DATABASE_BUSY' } }
    try {
      ensurePlaybackSchema(db)
      const libraryId = readLibraryIdTx(db)
      if (!libraryId) {
        db.close()
        return { error: 'PLAYBACK_UNAVAILABLE' }
      }
      if (expectedLibraryId !== undefined && libraryId !== expectedLibraryId) {
        db.close()
        return { error: 'PROFILE_CHANGED' }
      }
      return { db, databasePath, libraryId }
    } catch {
      try { if (db.open) db.close() } catch { /* ignore */ }
      return { error: 'PLAYBACK_UNAVAILABLE' }
    }
  }

  function closeDatabase(opened) {
    try { if (opened?.db?.open) opened.db.close() } catch { /* ignore */ }
  }

  function readLibraryIdTx(db) {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='media_playback_library'").get()) return null
    const existing = db.prepare('SELECT libraryId FROM media_playback_library WHERE singleton = 1').get()
    if (existing && typeof existing.libraryId === 'string') return existing.libraryId
    const libraryId = uuid()
    db.prepare('INSERT OR IGNORE INTO media_playback_library (singleton, libraryId) VALUES (1, ?)').run(libraryId)
    const committed = db.prepare('SELECT libraryId FROM media_playback_library WHERE singleton = 1').get()
    return committed && typeof committed.libraryId === 'string' ? committed.libraryId : null
  }

  function readResourceTx(db, resourceType, resourceId) {
    const table = identityToTableName(resourceType)
    if (!table) return { ok: false, code: 'INVALID_INPUT' }
    const row = db.prepare('SELECT jsonData FROM "' + table + '" WHERE id = ?').get(resourceId)
    if (!row || typeof row.jsonData !== 'string') return { ok: false, code: 'NOT_FOUND' }
    let record
    try { record = JSON.parse(row.jsonData) } catch { return { ok: false, code: 'RESOURCE_INVALID' } }
    if (!isPlainRecord(record)) return { ok: false, code: 'RESOURCE_INVALID' }
    const rawType = fieldValue(record.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[resourceType])
    if (canonicalResourceIdentity(rawType) !== resourceType) return { ok: false, code: 'RESOURCE_INVALID' }
    return { ok: true, record }
  }

  function ensureIdentityTx(db, resourceType, resourceId, playbackId = randomId()) {
    const existing = db.prepare(`
      SELECT resourceType, resourceId, playbackId, positionMs, durationMs, completed, updatedAtMs, revision
      FROM media_playback_state WHERE resourceType = ? AND resourceId = ?
    `).get(resourceType, resourceId)
    if (existing) return { ok: true, row: existing }

    if (!PLAYBACK_ID_PATTERN.test(playbackId)) return { ok: false, code: 'PLAYBACK_UNAVAILABLE' }
    try {
      db.prepare(`
        INSERT INTO media_playback_state
          (resourceType, resourceId, playbackId, positionMs, durationMs, completed, updatedAtMs, revision)
        VALUES (?, ?, ?, NULL, NULL, 0, NULL, 0)
      `).run(resourceType, resourceId, playbackId)
    } catch {
      // A racing request for the same media may have inserted the row first.
      const raced = db.prepare(`
        SELECT resourceType, resourceId, playbackId, positionMs, durationMs, completed, updatedAtMs, revision
        FROM media_playback_state WHERE resourceType = ? AND resourceId = ?
      `).get(resourceType, resourceId)
      if (raced) return { ok: true, row: raced }
      return { ok: false, code: 'PLAYBACK_UNAVAILABLE' }
    }
    const row = db.prepare(`
      SELECT resourceType, resourceId, playbackId, positionMs, durationMs, completed, updatedAtMs, revision
      FROM media_playback_state WHERE resourceType = ? AND resourceId = ?
    `).get(resourceType, resourceId)
    return row ? { ok: true, row } : { ok: false, code: 'PLAYBACK_UNAVAILABLE' }
  }

  function referenceFromInput(input) {
    if (!isPlainRecord(input)) return null
    const resourceType = identityOf(input.resourceType ?? input.type)
    const resourceId = input.resourceId ?? input.id
    if (!resourceType || !validResourceId(resourceId)) return null
    return { resourceType, resourceId }
  }

  function keyFor(libraryId, resourceType, resourceId) {
    return `${libraryId}\u0000${resourceType}\u0000${resourceId}`
  }

  function getLibraryId() {
    const opened = openActiveDatabase()
    if (!opened.db) return { ok: false, code: opened.error }
    try { return { ok: true, libraryId: opened.libraryId } } finally { closeDatabase(opened) }
  }

  function ensureIdentity(input) {
    const reference = referenceFromInput(input)
    if (!reference || (input.databasePath !== undefined && input.databasePath !== resolveDatabasePath())) {
      return { ok: false, code: reference ? 'PROFILE_CHANGED' : 'INVALID_INPUT' }
    }
    const opened = openActiveDatabase(input.libraryId)
    if (!opened.db) return { ok: false, code: opened.error }
    try {
      const result = opened.db.transaction(() => {
        const resource = readResourceTx(opened.db, reference.resourceType, reference.resourceId)
        if (!resource.ok) return resource
        const ensured = ensureIdentityTx(opened.db, reference.resourceType, reference.resourceId)
        return ensured.ok
          ? { ok: true, libraryId: opened.libraryId, playbackId: ensured.row.playbackId }
          : ensured
      }).immediate()
      return result
    } catch {
      return { ok: false, code: 'DATABASE_BUSY' }
    } finally { closeDatabase(opened) }
  }

  function resolvePlaybackId(input) {
    if (!isPlainRecord(input) || typeof input.playbackId !== 'string' ||
        !PLAYBACK_ID_PATTERN.test(input.playbackId) || typeof input.libraryId !== 'string') {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    const opened = openActiveDatabase(input.libraryId)
    if (!opened.db) return { ok: false, code: opened.error }
    try {
      const row = opened.db.prepare(`
        SELECT resourceType, resourceId FROM media_playback_state WHERE playbackId = ?
      `).get(input.playbackId)
      if (!row || !MEDIA_TYPES.has(row.resourceType) || !validResourceId(row.resourceId)) return { ok: false, code: 'NOT_FOUND' }
      const resource = readResourceTx(opened.db, row.resourceType, row.resourceId)
      if (!resource.ok) return { ok: false, code: 'NOT_FOUND' }
      return {
        ok: true,
        libraryId: opened.libraryId,
        reference: { type: row.resourceType, id: row.resourceId, databasePath: opened.databasePath },
      }
    } catch {
      return { ok: false, code: 'DATABASE_BUSY' }
    } finally { closeDatabase(opened) }
  }

  function listRecent(input = {}) {
    if (!isPlainRecord(input) || typeof input.libraryId !== 'string') return { ok: false, code: 'INVALID_INPUT' }
    const limit = input.limit === undefined ? 50 : input.limit
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) return { ok: false, code: 'INVALID_INPUT' }
    const opened = openActiveDatabase(input.libraryId)
    if (!opened.db) return { ok: false, code: opened.error }
    try {
      const rows = opened.db.prepare(`
        SELECT resourceType, resourceId, playbackId, positionMs, durationMs, completed, updatedAtMs, revision
        FROM media_playback_state
        WHERE updatedAtMs IS NOT NULL
        ORDER BY updatedAtMs DESC, revision DESC, resourceType, resourceId
        LIMIT ?
      `).all(limit)
      const items = []
      for (const row of rows) {
        if (!MEDIA_TYPES.has(row.resourceType) || !validResourceId(row.resourceId) || !PLAYBACK_ID_PATTERN.test(row.playbackId)) continue
        if (!readResourceTx(opened.db, row.resourceType, row.resourceId).ok) continue
        items.push({
          reference: { type: row.resourceType, id: row.resourceId, databasePath: opened.databasePath },
          playbackId: row.playbackId,
          progress: publicProgress(row),
        })
      }
      return { ok: true, libraryId: opened.libraryId, items }
    } catch {
      return { ok: false, code: 'DATABASE_BUSY' }
    } finally { closeDatabase(opened) }
  }

  function readProgress(input) {
    const reference = referenceFromInput(input)
    if (!reference || (input.libraryId !== undefined && typeof input.libraryId !== 'string')) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    const opened = openActiveDatabase(input.libraryId)
    if (!opened.db) return { ok: false, code: opened.error }
    try {
      const resource = readResourceTx(opened.db, reference.resourceType, reference.resourceId)
      if (!resource.ok) return resource
      const row = opened.db.prepare(`
        SELECT resourceType, resourceId, playbackId, positionMs, durationMs, completed, updatedAtMs, revision
        FROM media_playback_state WHERE resourceType = ? AND resourceId = ?
      `).get(reference.resourceType, reference.resourceId)
      return { ok: true, progress: publicProgress(row ?? null), revision: row?.revision ?? 0 }
    } catch {
      return { ok: false, code: 'DATABASE_BUSY' }
    } finally { closeDatabase(opened) }
  }

  function begin(input) {
    const reference = referenceFromInput(input)
    if (!reference || !validOwner(input.owner)) return { ok: false, code: 'INVALID_INPUT' }
    const opened = openActiveDatabase(input.libraryId)
    if (!opened.db) return { ok: false, code: opened.error }
    const key = keyFor(opened.libraryId, reference.resourceType, reference.resourceId)
    const previousLease = activeByMedia.get(key)
    if (leases.size >= maxActiveLeases && !previousLease) {
      closeDatabase(opened)
      return { ok: false, code: 'PLAYBACK_BUSY' }
    }
    let result
    try {
      result = opened.db.transaction(() => {
        const resource = readResourceTx(opened.db, reference.resourceType, reference.resourceId)
        if (!resource.ok) return resource
        const identity = ensureIdentityTx(opened.db, reference.resourceType, reference.resourceId)
        if (!identity.ok) return identity
        return {
          ok: true,
          progress: publicProgress(identity.row),
          playbackId: identity.row.playbackId,
          source: fieldValue(resource.record.resourcePath),
          binding: fieldValue(resource.record.storageBinding) ?? null,
        }
      }).immediate()
    } catch {
      return { ok: false, code: 'DATABASE_BUSY' }
    } finally { closeDatabase(opened) }
    if (!result.ok) return result

    if (previousLease) leases.delete(previousLease)
    const lease = randomLease()
    if (typeof lease !== 'string' || !LEASE_PATTERN.test(lease)) return { ok: false, code: 'PLAYBACK_UNAVAILABLE' }
    leases.set(lease, {
      lease,
      owner: input.owner,
      key,
      libraryId: opened.libraryId,
      databasePath: opened.databasePath,
      reference,
      playbackId: result.playbackId,
      audioSourcePath: input.audioSourcePath,
      source: result.source,
      bindingJson: JSON.stringify(result.binding),
      lastSequence: 0,
      lastSample: null,
      started: false,
      recordActivity: input.recordActivity === true,
    })
    activeByMedia.set(key, lease)
    return { ok: true, lease, progress: result.progress }
  }

  function validateSample(input) {
    const keys = ['lease', 'sequence', 'positionMs', 'durationMs', 'completed']
    if (!ownKeysAre(input, keys) || typeof input.lease !== 'string' || !LEASE_PATTERN.test(input.lease) ||
        !Number.isSafeInteger(input.sequence) || input.sequence < 1 ||
        !Number.isSafeInteger(input.positionMs) || input.positionMs < 0 || input.positionMs > MAX_MEDIA_TIME_MS ||
        !Number.isSafeInteger(input.durationMs) || input.durationMs < 0 || input.durationMs > MAX_MEDIA_TIME_MS ||
        typeof input.completed !== 'boolean') return null
    return {
      lease: input.lease,
      sequence: input.sequence,
      positionMs: input.positionMs,
      durationMs: input.durationMs,
      completed: input.completed,
    }
  }

  function insertPlayActivityTx(db, reference, updatedAtMs) {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='resource_activity'").get()) return
    const pageId = reference.resourceType === 'video' ? 'videos' : 'audio'
    const occurredAt = new Date(updatedAtMs).toISOString()
    const recent = db.prepare(`
      SELECT occurredAt FROM resource_activity
      WHERE resourceId = ? AND resourceType = ? AND pageId = ? AND action = 'play'
      ORDER BY occurredAt DESC LIMIT 1
    `).get(reference.resourceId, reference.resourceType, pageId)
    if (recent) {
      const recentTime = new Date(recent.occurredAt).getTime()
      if (Number.isFinite(recentTime) && Math.abs(updatedAtMs - recentTime) <= 1500) return
    }
    db.prepare(`
      INSERT INTO resource_activity (id, resourceId, resourceType, pageId, action, occurredAt)
      VALUES (?, ?, ?, ?, 'play', ?)
    `).run(uuid(), reference.resourceId, reference.resourceType, pageId, occurredAt)
  }

  function update(input, owner) {
    const sample = validateSample(input)
    if (!sample || !validOwner(owner)) return { ok: false, code: 'INVALID_INPUT' }
    const lease = leases.get(sample.lease)
    if (!lease || lease.owner !== owner || activeByMedia.get(lease.key) !== lease.lease) {
      return { ok: false, code: 'STALE_LEASE' }
    }
    const normalizedSample = {
      positionMs: sample.positionMs,
      durationMs: sample.durationMs,
      completed: sample.completed,
    }
    if (sample.sequence < lease.lastSequence) return { ok: false, code: 'STALE_SEQUENCE' }
    if (sample.sequence === lease.lastSequence) {
      return lease.lastSample && lease.lastSample.positionMs === normalizedSample.positionMs &&
        lease.lastSample.durationMs === normalizedSample.durationMs &&
        lease.lastSample.completed === normalizedSample.completed
        ? { ok: true, duplicate: true }
        : { ok: false, code: 'SEQUENCE_CONFLICT' }
    }

    const opened = openActiveDatabase(lease.libraryId)
    if (!opened.db) return { ok: false, code: opened.error }
    let persisted
    try {
      persisted = opened.db.transaction(() => {
        const resource = readResourceTx(opened.db, lease.reference.resourceType, lease.reference.resourceId)
        if (!resource.ok) return resource
        const current = opened.db.prepare(`
          SELECT positionMs, durationMs, completed, updatedAtMs, revision
          FROM media_playback_state WHERE resourceType = ? AND resourceId = ?
        `).get(lease.reference.resourceType, lease.reference.resourceId)
        if (!current) return { ok: false, code: 'NOT_FOUND' }
        const currentTime = now()
        const updatedAtMs = Math.max(Number.isSafeInteger(currentTime) && currentTime >= 0 ? currentTime : Date.now(), current.updatedAtMs ?? 0)
        const revision = current.revision + 1
        if (!Number.isSafeInteger(revision)) return { ok: false, code: 'PLAYBACK_UNAVAILABLE' }
        const changed = opened.db.prepare(`
          UPDATE media_playback_state SET
            positionMs = ?, durationMs = ?, completed = ?, updatedAtMs = ?, revision = ?
          WHERE resourceType = ? AND resourceId = ? AND revision = ?
        `).run(
          normalizedSample.positionMs, normalizedSample.durationMs, normalizedSample.completed ? 1 : 0,
          updatedAtMs, revision, lease.reference.resourceType, lease.reference.resourceId, current.revision,
        )
        if (changed.changes !== 1) return { ok: false, code: 'STALE_UPDATE' }
        if (!lease.started && lease.recordActivity) {
          try { insertPlayActivityTx(opened.db, lease.reference, updatedAtMs) } catch { /* Progress remains authoritative if optional history logging fails. */ }
        }
        return { ok: true, revision, updatedAtMs }
      }).immediate()
    } catch {
      return { ok: false, code: 'DATABASE_BUSY' }
    } finally { closeDatabase(opened) }
    if (!persisted.ok) return persisted
    lease.started = true
    lease.lastSequence = sample.sequence
    lease.lastSample = normalizedSample
    return { ok: true, revision: persisted.revision, updatedAtMs: persisted.updatedAtMs }
  }

  function close(input, owner) {
    if (!ownKeysAre(input, ['lease']) || typeof input.lease !== 'string' || !LEASE_PATTERN.test(input.lease) || !validOwner(owner)) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    const lease = leases.get(input.lease)
    if (!lease || lease.owner !== owner || activeByMedia.get(lease.key) !== lease.lease) {
      return { ok: false, code: 'STALE_LEASE' }
    }
    leases.delete(lease.lease)
    activeByMedia.delete(lease.key)
    return { ok: true }
  }

  function hasActiveLeaseForOwner(owner) {
    for (const [leaseId, lease] of leases) {
      if (lease.owner === owner && activeByMedia.get(lease.key) === leaseId) return true
    }
    return false
  }

  function closeOwner(owner) {
    if (!validOwner(owner)) return 0
    let closed = 0
    for (const [leaseId, lease] of leases) {
      if (lease.owner !== owner) continue
      leases.delete(leaseId)
      if (activeByMedia.get(lease.key) === leaseId) activeByMedia.delete(lease.key)
      closed += 1
    }
    return closed
  }

  async function verifyResourcePath(input) {
    const reference = referenceFromInput(input)
    if (!reference || typeof input.filePath !== 'string' || input.filePath.length === 0 || input.filePath.length > 4096 || input.filePath.includes('\0')) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    const opened = openActiveDatabase(input.libraryId)
    if (!opened.db) return { ok: false, code: opened.error }
    let binding
    let sourcePath
    try {
      const resource = readResourceTx(opened.db, reference.resourceType, reference.resourceId)
      if (!resource.ok) return resource
      sourcePath = fieldValue(resource.record.resourcePath)
      binding = fieldValue(resource.record.storageBinding) ?? null
    } catch {
      return { ok: false, code: 'DATABASE_BUSY' }
    } finally { closeDatabase(opened) }
    if (typeof sourcePath !== 'string' || sourcePath.length === 0 || sourcePath.length > 4096 || sourcePath.includes('\0')) {
      return { ok: false, code: 'NOT_FOUND' }
    }
    let resolved
    try { resolved = await resolveMediaPath(binding, sourcePath) } catch { return { ok: false, code: 'NOT_FOUND' } }
    if (!resolved?.success || resolved.status !== 'AVAILABLE' || typeof resolved.resolvedPath !== 'string') {
      return { ok: false, code: 'NOT_FOUND' }
    }
    let expectedPath
    let actualPath
    try {
      expectedPath = process.platform === 'win32'
        ? path.win32.normalize(resolved.resolvedPath).toLowerCase()
        : path.normalize(resolved.resolvedPath)
      actualPath = process.platform === 'win32'
        ? path.win32.normalize(input.filePath).toLowerCase()
        : path.normalize(input.filePath)
    } catch { return { ok: false, code: 'NOT_FOUND' } }
    if (!path.isAbsolute(input.filePath) || !path.isAbsolute(resolved.resolvedPath) || actualPath !== expectedPath) {
      return { ok: false, code: 'NOT_FOUND' }
    }
    let activePath
    try { activePath = resolveDatabasePath() } catch { return { ok: false, code: 'PROFILE_CHANGED' } }
    if (activePath !== opened.databasePath) return { ok: false, code: 'PROFILE_CHANGED' }
    const currentLibrary = getLibraryId()
    if (!currentLibrary.ok) return currentLibrary
    if (currentLibrary.libraryId !== opened.libraryId) return { ok: false, code: 'PROFILE_CHANGED' }
    return {
      ok: true,
      libraryId: opened.libraryId,
      reference: { ...reference, databasePath: opened.databasePath },
    }
  }

  async function resolveActiveAudioSource(token, owner) {
    const lease = leases.get(token)
    const isActive = () => leases.get(token) === lease && activeByMedia.get(lease.key) === token
    if (!lease || lease.owner !== owner || lease.reference.resourceType !== 'audio' ||
        typeof lease.audioSourcePath !== 'string' || !lease.started || !isActive()) return null

    function readMatchingRecord() {
      const opened = openActiveDatabase(lease.libraryId)
      if (!opened.db) return null
      try {
        if (opened.databasePath !== lease.databasePath) return null
        const resource = readResourceTx(opened.db, 'audio', lease.reference.resourceId)
        if (!resource.ok || fieldValue(resource.record.resourcePath) !== lease.source ||
            JSON.stringify(fieldValue(resource.record.storageBinding) ?? null) !== lease.bindingJson) return null
        const identity = opened.db.prepare(
          "SELECT playbackId FROM media_playback_state WHERE resourceType = 'audio' AND resourceId = ?",
        ).get(lease.reference.resourceId)
        return identity?.playbackId === lease.playbackId ? resource.record : null
      } catch { return null } finally { closeDatabase(opened) }
    }

    if (!readMatchingRecord()) return null
    const verified = await verifyResourcePath({ ...lease.reference, libraryId: lease.libraryId, filePath: lease.audioSourcePath })
    return verified.ok && isActive() && readMatchingRecord() ? lease.audioSourcePath : null
  }

  function inspect() {
    return { activeLeaseCount: leases.size }
  }

  return {
    getLibraryId,
    ensureIdentity,
    resolvePlaybackId,
    listRecent,
    readProgress,
    verifyResourcePath,
    resolveActiveAudioSource,
    begin,
    update,
    close,
    closeOwner,
    hasActiveLeaseForOwner,
    inspect,
  }
}

module.exports = {
  MAX_ACTIVE_LEASES,
  MAX_MEDIA_TIME_MS,
  PLAYBACK_ID_PATTERN,
  LEASE_PATTERN,
  ensurePlaybackSchema,
  createMediaPlaybackService,
}
