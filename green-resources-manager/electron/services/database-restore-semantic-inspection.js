'use strict'

const { getLatestVersion } = require('../database/migrations')

const REQUIRED_TABLE_COLUMNS = {
  games: ['id', 'jsonData'],
  settings: ['id', 'jsonData'],
  user: ['id', 'jsonData'],
  pages: ['id', 'name'],
  categories: ['id'],
  resource_tags: ['resourceId', 'resourceType', 'tagCanonical'],
}

function failure(code) {
  return { ok: false, code }
}

function hasRequiredIdentitySchema(database) {
  for (const [tableName, requiredColumns] of Object.entries(REQUIRED_TABLE_COLUMNS)) {
    const table = database.prepare(
      'SELECT type FROM sqlite_master WHERE name = ?',
    ).get(tableName)
    if (!table || table.type !== 'table') return false

    const columns = database.prepare(
      'PRAGMA table_info("' + tableName + '")',
    ).all()
    const names = new Set(columns.map((column) => column.name))
    if (!requiredColumns.every((columnName) => names.has(columnName))) return false
  }
  return true
}

// Internal semantic inspection only. The caller owns the already-open readonly
// connection, its path/sidecar checks and closing it. This never admits restore.
function inspectOpenDatabase(database) {
  let journalMode
  try {
    journalMode = database.pragma('journal_mode', { simple: true })
  } catch (_) {
    return failure('TARGET_READ_FAILED')
  }
  if (typeof journalMode !== 'string' || journalMode.toLowerCase() !== 'delete') {
    return failure('TARGET_JOURNAL_MODE_UNSAFE')
  }

  let integrity
  try {
    integrity = database.pragma('integrity_check', { simple: true })
  } catch (_) {
    return failure('TARGET_READ_FAILED')
  }
  if (integrity !== 'ok') return failure('TARGET_INTEGRITY_FAILED')

  let latestVersion
  let userVersion
  try {
    latestVersion = getLatestVersion()
    userVersion = database.pragma('user_version', { simple: true })
  } catch (_) {
    return failure('TARGET_READ_FAILED')
  }
  if (
    !Number.isSafeInteger(latestVersion) ||
    latestVersion < 1 ||
    !Number.isSafeInteger(userVersion) ||
    userVersion !== latestVersion
  ) {
    return failure('TARGET_VERSION_MISMATCH')
  }

  let schemaIsValid
  try {
    schemaIsValid = hasRequiredIdentitySchema(database)
  } catch (_) {
    return failure('TARGET_READ_FAILED')
  }
  if (!schemaIsValid) return failure('TARGET_SCHEMA_INVALID')

  return {
    ok: true,
    schemaVersion: latestVersion,
    verification: 'existing-database-readonly',
    restoreReady: false,
  }
}

module.exports = { inspectOpenDatabase }
