'use strict'

const LOCKABLE_FIELDS = Object.freeze([
  'name', 'title', 'author', 'authors', 'artist', 'developer', 'developers',
  'series', 'seriesName', 'format', 'source', 'sourceName', 'description', 'summary', 'tags',
])

function hasFieldLocks(db) {
  return Boolean(db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'catalog_field_locks'"
  ).get())
}

function readFieldLocks(db, resourceType, resourceId) {
  if (!hasFieldLocks(db)) return []
  return db.prepare(`
    SELECT field FROM catalog_field_locks WHERE resource_type = ? AND resource_id = ? ORDER BY field
  `).pluck().all(resourceType, resourceId)
}

function setFieldLock(db, resourceType, resourceId, field, locked) {
  if (!LOCKABLE_FIELDS.includes(field)) throw new TypeError('INVALID_INPUT')
  if (!locked && !hasFieldLocks(db)) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS catalog_field_locks (
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      field TEXT NOT NULL,
      PRIMARY KEY (resource_type, resource_id, field)
    )
  `)
  if (locked) {
    db.prepare('INSERT OR IGNORE INTO catalog_field_locks VALUES (?, ?, ?)').run(resourceType, resourceId, field)
  } else {
    db.prepare('DELETE FROM catalog_field_locks WHERE resource_type = ? AND resource_id = ? AND field = ?')
      .run(resourceType, resourceId, field)
  }
}

function preserveLockedFields(db, resourceType, resourceId, current, incoming) {
  const fields = readFieldLocks(db, resourceType, resourceId).filter(field => LOCKABLE_FIELDS.includes(field))
  for (const field of fields) {
    if (Object.hasOwn(current, field)) incoming[field] = current[field]
    else delete incoming[field]
  }
  return fields.length > 0
}

function deleteFieldLocks(db, resourceType, resourceId) {
  if (hasFieldLocks(db)) {
    db.prepare('DELETE FROM catalog_field_locks WHERE resource_type = ? AND resource_id = ?').run(resourceType, resourceId)
  }
}

module.exports = { LOCKABLE_FIELDS, hasFieldLocks, readFieldLocks, setFieldLock, preserveLockedFields, deleteFieldLocks }
