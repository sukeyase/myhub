'use strict'

const fs = require('fs')
const path = require('path')
const Database = require('better-sqlite3')
const { getLatestVersion } = require('../database/migrations')

const MAX_MANIFEST_BYTES = 16 * 1024
const SQLITE_HEADER_BYTES = 100
const SQLITE_MAGIC = Buffer.from('SQLite format 3\u0000', 'ascii')
const EXPECTED_MANIFEST_KEYS = [
  'format',
  'formatVersion',
  'scope',
  'schemaVersion',
  'databaseFile',
  'createdAt',
]
const REQUIRED_TABLE_COLUMNS = {
  games: ['id', 'jsonData'],
  settings: ['id', 'jsonData'],
  user: ['id', 'jsonData'],
  pages: ['id', 'name'],
  categories: ['id'],
  resource_tags: ['resourceId', 'resourceType', 'tagCanonical'],
}
const PUBLIC_ERROR_CODES = new Set([
  'INVALID_BACKUP_DIRECTORY',
  'BACKUP_DIRECTORY_UNAVAILABLE',
  'BACKUP_DIRECTORY_INVALID',
  'SNAPSHOT_DIRECTORY_INVALID',
  'MANIFEST_MISSING',
  'MANIFEST_TOO_LARGE',
  'MANIFEST_INVALID',
  'FORMAT_VERSION_UNSUPPORTED',
  'SCHEMA_VERSION_UNSUPPORTED',
  'DATABASE_MISSING',
  'DATABASE_FILE_INVALID',
  'DATABASE_HEADER_INVALID',
  'DATABASE_OPEN_FAILED',
  'DATABASE_INTEGRITY_FAILED',
  'DATABASE_VERSION_MISMATCH',
  'DATABASE_SCHEMA_INVALID',
  'DATABASE_INVALID',
  'DATABASE_CLOSE_FAILED',
  'FILE_READ_FAILED',
  'SNAPSHOT_UNAVAILABLE',
])

class InspectionFailure extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

function fail(code) {
  throw new InspectionFailure(code)
}

function isUri(value) {
  return /^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)
}

function isPathInside(rootPath, candidatePath) {
  const relative = path.relative(rootPath, candidatePath)
  return relative !== '' &&
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative)
}

function sameFileIdentity(first, second) {
  if (first.dev !== second.dev) return false
  if (first.ino && second.ino && first.ino !== second.ino) return false
  return first.size === second.size
}

function getOrdinaryFile(rootRealPath, filePath, missingCode) {
  let stat
  try {
    stat = fs.lstatSync(filePath)
  } catch (error) {
    if (error && error.code === 'ENOENT') fail(missingCode)
    fail('SNAPSHOT_DIRECTORY_INVALID')
  }

  if (!stat.isFile() || stat.isSymbolicLink()) fail('SNAPSHOT_DIRECTORY_INVALID')

  let realPath
  try {
    realPath = fs.realpathSync(filePath)
  } catch (_) {
    fail('SNAPSHOT_DIRECTORY_INVALID')
  }
  if (!isPathInside(rootRealPath, realPath)) fail('SNAPSHOT_DIRECTORY_INVALID')

  return { stat, realPath }
}

function readManifestText(filePath, expectedStat) {
  let descriptor
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)
    descriptor = fs.openSync(filePath, flags)
    const openedStat = fs.fstatSync(descriptor)
    if (!openedStat.isFile() || !sameFileIdentity(expectedStat, openedStat)) {
      fail('MANIFEST_INVALID')
    }
    if (openedStat.size > MAX_MANIFEST_BYTES) fail('MANIFEST_TOO_LARGE')

    const bytes = Buffer.alloc(MAX_MANIFEST_BYTES + 1)
    const bytesRead = fs.readSync(descriptor, bytes, 0, bytes.length, 0)
    if (bytesRead > MAX_MANIFEST_BYTES) fail('MANIFEST_TOO_LARGE')
    if (bytesRead !== openedStat.size) fail('MANIFEST_INVALID')

    const content = bytes.subarray(0, bytesRead)
    const text = content.toString('utf8')
    if (!Buffer.from(text, 'utf8').equals(content)) fail('MANIFEST_INVALID')
    return text
  } catch (error) {
    if (error instanceof InspectionFailure) throw error
    fail('MANIFEST_INVALID')
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor)
      } catch (_) {
        fail('FILE_READ_FAILED')
      }
    }
  }
}

function readDatabaseHeader(filePath, expectedStat) {
  let descriptor
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)
    descriptor = fs.openSync(filePath, flags)
    const openedStat = fs.fstatSync(descriptor)
    if (!openedStat.isFile() || !sameFileIdentity(expectedStat, openedStat)) {
      fail('DATABASE_FILE_INVALID')
    }
    if (openedStat.size < SQLITE_HEADER_BYTES) fail('DATABASE_HEADER_INVALID')

    const header = Buffer.alloc(SQLITE_HEADER_BYTES)
    const bytesRead = fs.readSync(descriptor, header, 0, SQLITE_HEADER_BYTES, 0)
    if (bytesRead !== SQLITE_HEADER_BYTES) fail('DATABASE_HEADER_INVALID')
    if (!header.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC)) {
      fail('DATABASE_HEADER_INVALID')
    }
    const encodedPageSize = header.readUInt16BE(16)
    const pageSize = encodedPageSize === 1 ? 65536 : encodedPageSize
    if (
      encodedPageSize !== 1 &&
      (
        pageSize < 512 ||
        pageSize > 32768 ||
        (pageSize & (pageSize - 1)) !== 0
      )
    ) {
      fail('DATABASE_HEADER_INVALID')
    }
    if (
      !Number.isSafeInteger(openedStat.size) ||
      openedStat.size < pageSize ||
      openedStat.size % pageSize !== 0
    ) {
      fail('DATABASE_INTEGRITY_FAILED')
    }
    if (header[18] !== 1 || header[19] !== 1) {
      fail('DATABASE_HEADER_INVALID')
    }
  } catch (error) {
    if (error instanceof InspectionFailure) throw error
    fail('DATABASE_HEADER_INVALID')
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor)
      } catch (_) {
        fail('FILE_READ_FAILED')
      }
    }
  }
}

function skipJsonWhitespace(text, offset) {
  let index = offset
  while (index < text.length) {
    const characterCode = text.charCodeAt(index)
    if (
      characterCode === 0x20 ||
      characterCode === 0x09 ||
      characterCode === 0x0a ||
      characterCode === 0x0d
    ) {
      index += 1
    } else {
      break
    }
  }
  return index
}

function readJsonString(text, offset) {
  if (text[offset] !== '"') return null

  let index = offset + 1
  while (index < text.length) {
    if (text[index] === '\\') {
      index += 2
      continue
    }
    if (text[index] === '"') {
      try {
        return {
          value: JSON.parse(text.slice(offset, index + 1)),
          next: index + 1,
        }
      } catch (_) {
        return null
      }
    }
    index += 1
  }
  return null
}

function skipJsonValue(text, offset) {
  let depth = 0
  let inString = false

  for (let index = offset; index < text.length; index += 1) {
    const character = text[index]
    if (inString) {
      if (character === '\\') {
        index += 1
      } else if (character === '"') {
        inString = false
      }
      continue
    }

    if (character === '"') {
      inString = true
      continue
    }
    if (character === '{' || character === '[') {
      depth += 1
      continue
    }
    if (character === ']') {
      depth -= 1
      continue
    }
    if (character === '}') {
      if (depth === 0) return index
      depth -= 1
      continue
    }
    if (character === ',' && depth === 0) return index
  }

  return -1
}

function hasUniqueTopLevelKeys(text) {
  let cursor = skipJsonWhitespace(text, 0)
  if (text[cursor] !== '{') return false
  cursor += 1

  const seen = new Set()
  while (true) {
    cursor = skipJsonWhitespace(text, cursor)
    if (text[cursor] === '}') return true

    const key = readJsonString(text, cursor)
    if (!key || seen.has(key.value)) return false
    seen.add(key.value)

    cursor = skipJsonWhitespace(text, key.next)
    if (text[cursor] !== ':') return false
    cursor = skipJsonWhitespace(text, cursor + 1)
    cursor = skipJsonValue(text, cursor)
    if (cursor < 0) return false

    cursor = skipJsonWhitespace(text, cursor)
    if (text[cursor] === ',') {
      cursor += 1
      continue
    }
    if (text[cursor] === '}') return true
    return false
  }
}

function parseManifest(text, latestSchemaVersion) {
  let manifest
  try {
    manifest = JSON.parse(text)
  } catch (_) {
    fail('MANIFEST_INVALID')
  }

  if (!hasUniqueTopLevelKeys(text)) fail('MANIFEST_INVALID')

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    fail('MANIFEST_INVALID')
  }

  const keys = Object.keys(manifest)
  if (
    keys.length !== EXPECTED_MANIFEST_KEYS.length ||
    keys.some((key) => !EXPECTED_MANIFEST_KEYS.includes(key))
  ) {
    fail('MANIFEST_INVALID')
  }

  if (
    manifest.format !== 'grm-database-snapshot' ||
    manifest.scope !== 'database-only' ||
    manifest.databaseFile !== 'database.db'
  ) {
    fail('MANIFEST_INVALID')
  }

  if (!Number.isSafeInteger(manifest.formatVersion)) fail('MANIFEST_INVALID')
  if (manifest.formatVersion !== 1) fail('FORMAT_VERSION_UNSUPPORTED')

  if (!Number.isSafeInteger(manifest.schemaVersion) || manifest.schemaVersion < 0) {
    fail('MANIFEST_INVALID')
  }
  if (manifest.schemaVersion !== latestSchemaVersion) {
    fail('SCHEMA_VERSION_UNSUPPORTED')
  }

  if (
    typeof manifest.createdAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(manifest.createdAt)
  ) {
    fail('MANIFEST_INVALID')
  }
  const createdAtTime = Date.parse(manifest.createdAt)
  if (
    !Number.isFinite(createdAtTime) ||
    new Date(createdAtTime).toISOString() !== manifest.createdAt
  ) {
    fail('MANIFEST_INVALID')
  }

  return manifest
}

function hasRequiredIdentitySchema(database) {
  for (const [tableName, requiredColumns] of Object.entries(REQUIRED_TABLE_COLUMNS)) {
    const table = database.prepare(
      "SELECT type FROM sqlite_master WHERE name = ?"
    ).get(tableName)
    if (!table || table.type !== 'table') return false

    const columns = database.prepare(
      'PRAGMA table_info("' + tableName + '")'
    ).all()
    const names = new Set(columns.map((column) => column.name))
    if (!requiredColumns.every((columnName) => names.has(columnName))) return false
  }
  return true
}

function inspectDatabaseSnapshotBackup(options) {
  let database = null
  let result

  try {
    const backupDirectory = options && options.backupDirectory
    if (
      typeof backupDirectory !== 'string' ||
      backupDirectory.length === 0 ||
      backupDirectory.trim() !== backupDirectory ||
      backupDirectory.includes('\u0000') ||
      isUri(backupDirectory) ||
      !path.isAbsolute(backupDirectory)
    ) {
      fail('INVALID_BACKUP_DIRECTORY')
    }

    let directoryStat
    let selectedDirectory
    try {
      selectedDirectory = path.resolve(backupDirectory)
      directoryStat = fs.lstatSync(selectedDirectory)
    } catch (_) {
      fail('BACKUP_DIRECTORY_UNAVAILABLE')
    }
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      fail('BACKUP_DIRECTORY_INVALID')
    }

    let realDirectory
    let entries
    try {
      realDirectory = fs.realpathSync(selectedDirectory)
      entries = fs.readdirSync(realDirectory, { withFileTypes: true })
    } catch (_) {
      fail('BACKUP_DIRECTORY_UNAVAILABLE')
    }

    const names = entries.map((entry) => entry.name)
    if (!names.includes('manifest.json')) fail('MANIFEST_MISSING')
    if (!names.includes('database.db')) fail('DATABASE_MISSING')
    if (
      names.length !== 2 ||
      names.some((name) => name !== 'manifest.json' && name !== 'database.db')
    ) {
      fail('SNAPSHOT_DIRECTORY_INVALID')
    }

    const manifestPath = path.join(realDirectory, 'manifest.json')
    const databasePath = path.join(realDirectory, 'database.db')
    const manifestFile = getOrdinaryFile(realDirectory, manifestPath, 'MANIFEST_MISSING')
    const databaseFile = getOrdinaryFile(realDirectory, databasePath, 'DATABASE_MISSING')
    if (manifestFile.stat.size > MAX_MANIFEST_BYTES) fail('MANIFEST_TOO_LARGE')

    const manifestText = readManifestText(manifestFile.realPath, manifestFile.stat)
    let latestSchemaVersion
    try {
      latestSchemaVersion = getLatestVersion()
    } catch (_) {
      fail('SNAPSHOT_UNAVAILABLE')
    }
    if (!Number.isSafeInteger(latestSchemaVersion) || latestSchemaVersion < 1) {
      fail('SNAPSHOT_UNAVAILABLE')
    }

    const manifest = parseManifest(manifestText, latestSchemaVersion)
    readDatabaseHeader(databaseFile.realPath, databaseFile.stat)

    try {
      database = new Database(databaseFile.realPath, {
        readonly: true,
        fileMustExist: true,
      })
    } catch (_) {
      fail('DATABASE_OPEN_FAILED')
    }

    let integrity
    let userVersion
    try {
      integrity = database.pragma('integrity_check', { simple: true })
      if (integrity !== 'ok') fail('DATABASE_INTEGRITY_FAILED')

      userVersion = database.pragma('user_version', { simple: true })
    } catch (error) {
      if (error instanceof InspectionFailure) throw error
      fail('DATABASE_INVALID')
    }

    if (
      !Number.isSafeInteger(userVersion) ||
      userVersion !== manifest.schemaVersion ||
      userVersion !== latestSchemaVersion
    ) {
      fail('DATABASE_VERSION_MISMATCH')
    }

    let hasIdentitySchema
    try {
      hasIdentitySchema = hasRequiredIdentitySchema(database)
    } catch (_) {
      fail('DATABASE_INVALID')
    }
    if (!hasIdentitySchema) fail('DATABASE_SCHEMA_INVALID')

    result = {
      ok: true,
      manifest,
      verification: 'database-only',
      restoreReady: false,
    }
  } catch (error) {
    const code = error instanceof InspectionFailure && PUBLIC_ERROR_CODES.has(error.code)
      ? error.code
      : 'SNAPSHOT_UNAVAILABLE'
    result = { ok: false, code }
  } finally {
    if (database && database.open) {
      try {
        database.close()
      } catch (_) {
        result = { ok: false, code: 'DATABASE_CLOSE_FAILED' }
      }
    }
  }

  return result || { ok: false, code: 'SNAPSHOT_UNAVAILABLE' }
}

module.exports = { inspectDatabaseSnapshotBackup }

