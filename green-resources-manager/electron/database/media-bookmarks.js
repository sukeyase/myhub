'use strict'

const { randomUUID } = require('node:crypto')
const { canonicalResourceIdentity } = require('./resource-identity')

const TYPES = new Set(['video', 'audio', 'manga'])
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const { MAX_MEDIA_TIME_MS } = require('./media-playback')
const { readDisguiseMode } = require('../lan/lan-cover')
const fail = code => ({ ok: false, code })
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 255 && !/[\x00-\x1f\x7f]/.test(id)
const validPage = page => Number.isSafeInteger(page) && page >= 0 && page < 1_000_000

function ensureMediaBookmarks(db) {
  if (db.pragma('user_version', { simple: true }) < 8) return false
  db.exec(
    "CREATE TABLE IF NOT EXISTS media_bookmarks (" +
    "id TEXT PRIMARY KEY NOT NULL, resourceType TEXT NOT NULL CHECK (resourceType IN ('video', 'audio', 'manga')), " +
    "resourceId TEXT NOT NULL, positionMs INTEGER NOT NULL CHECK (positionMs >= 0), " +
    "label TEXT NOT NULL CHECK (length(label) <= 120), note TEXT CHECK (length(note) <= 1000), " +
    "createdAtMs INTEGER NOT NULL, updatedAtMs INTEGER NOT NULL)" +
    "; CREATE INDEX IF NOT EXISTS idx_media_bookmarks_resource ON media_bookmarks " +
    "(resourceType, resourceId, positionMs ASC)"
  )
  for (const type of TYPES) {
    db.exec("CREATE TRIGGER IF NOT EXISTS media_bookmarks_delete_" + type + " AFTER DELETE ON " + type +
      " BEGIN DELETE FROM media_bookmarks WHERE resourceType = '" + type + "' AND resourceId = OLD.id; END")
  }
  return true
}

const field = value => value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value
function defaultLabel(resourceType, position) {
  if (resourceType === 'manga') return String(position + 1)
  const seconds = Math.floor(position / 1000)
  const format = value => String(value).padStart(2, '0')
  const clock = [format(Math.floor(seconds / 60) % 60), format(seconds % 60)]
  if (seconds >= 3600) clock.unshift(String(Math.floor(seconds / 3600)))
  return clock.join(':')
}

const publicBookmark = row => ({ ...row, pageIndex: row.resourceType === 'manga' ? row.positionMs : null })

function createMediaBookmarks({ Database, resolveDatabasePath }) {
  function run(reference, action, input = {}, expectedPath) {
    const { resourceType, resourceId } = reference
    if (!TYPES.has(resourceType) || !validId(resourceId)) return fail('INVALID_INPUT')
    if (['update', 'delete', 'get'].includes(action) && (typeof input.id !== 'string' || !UUID.test(input.id))) {
      return fail('INVALID_INPUT')
    }
    if (['add', 'update'].includes(action)) {
      if (input.label !== undefined &&
          (typeof input.label !== 'string' || [...input.label.trim()].length > 120 || input.label.includes('\0'))) return fail('INVALID_INPUT')
      if (input.note !== undefined && input.note !== null &&
          (typeof input.note !== 'string' || [...input.note].length > 1000 || input.note.includes('\0'))) return fail('INVALID_INPUT')
      if (action === 'update' && input.label === undefined && input.note === undefined) return fail('INVALID_INPUT')
    }
    if (action === 'add' && (resourceType === 'manga' ? !validPage(input.pageIndex)
      : !Number.isSafeInteger(input.positionMs) || input.positionMs < 0 || input.positionMs > MAX_MEDIA_TIME_MS)) {
      return fail('INVALID_INPUT')
    }
    let db
    try {
      const source = resolveDatabasePath()
      if (!source || (expectedPath !== undefined && expectedPath !== source)) return fail('PROFILE_CHANGED')
      db = new Database(source, { fileMustExist: true, timeout: 200 })
      return db.transaction(() => {
        if (reference.libraryId !== undefined &&
            db.prepare('SELECT libraryId FROM media_playback_library WHERE singleton = 1').get()?.libraryId !== reference.libraryId) {
          return fail('PROFILE_CHANGED')
        }
        if (readDisguiseMode(db) !== false) return fail('MEDIA_SCOPE_CHANGED')
        const resource = db.prepare('SELECT jsonData FROM "' + resourceType + '" WHERE id = ?').get(resourceId)
        if (!resource) return fail('NOT_FOUND')
        const record = JSON.parse(resource.jsonData)
        if (canonicalResourceIdentity(field(record.resourceType) ?? resourceType) !== resourceType) return fail('NOT_FOUND')
        if (action === 'source') {
          return { ok: true, source, path: field(record.resourcePath), binding: field(record.storageBinding) ?? null,
            cover: record.coverPath ?? null, title: field(record.name) ?? field(record.title) }
        }
        if (action === 'cover') {
          if (JSON.stringify(record.coverPath ?? null) !== JSON.stringify(input.previous)) return fail('COVER_CHANGED')
          const cover = record.coverPath && typeof record.coverPath === 'object'
            ? { ...record.coverPath, value: input.coverPath } : input.coverPath
          db.prepare('UPDATE "' + resourceType + '" SET jsonData = json_set(jsonData, ?, json(?)) WHERE id = ?')
            .run('$.coverPath', JSON.stringify(cover), resourceId)
          return { ok: true, coverPath: input.coverPath }
        }
        if (!ensureMediaBookmarks(db)) return fail('BOOKMARKS_UNAVAILABLE')
        const key = [resourceType, resourceId]
        if (action === 'list') {
          return { ok: true, bookmarks: db.prepare('SELECT * FROM media_bookmarks WHERE resourceType = ? AND resourceId = ? ORDER BY positionMs, createdAtMs, id').all(...key).map(publicBookmark) }
        }
        const id = action === 'add' ? randomUUID() : input.id
        const selector = ' WHERE resourceType = ? AND resourceId = ? AND id = ?'
        const now = Date.now()
        if (action === 'add') {
          const position = resourceType === 'manga' ? input.pageIndex : input.positionMs
          db.prepare('INSERT INTO media_bookmarks VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
            id, ...key, position, input.label?.trim() || defaultLabel(resourceType, position),
            input.note ?? null, now, now)
        } else if (action === 'update') {
          db.prepare('UPDATE media_bookmarks SET label = coalesce(?, label), ' +
            'note = CASE WHEN ? THEN ? ELSE note END, updatedAtMs = max(updatedAtMs, ?)' + selector)
            .run(input.label?.trim() ?? null, input.note !== undefined ? 1 : 0, input.note ?? null, now, ...key, id)
        } else if (action === 'delete') {
          return db.prepare('DELETE FROM media_bookmarks' + selector).run(...key, id).changes ? { ok: true } : fail('NOT_FOUND')
        }
        const bookmark = db.prepare('SELECT * FROM media_bookmarks' + selector).get(...key, id)
        return bookmark ? { ok: true, bookmark: publicBookmark(bookmark) } : fail('NOT_FOUND')
      }).immediate()
    } catch {
      return fail('BOOKMARKS_UNAVAILABLE')
    } finally {
      db?.close()
    }
  }
  return { run }
}

module.exports = { createMediaBookmarks, ensureMediaBookmarks, validPage }
