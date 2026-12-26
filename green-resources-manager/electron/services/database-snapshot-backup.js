'use strict'

const fs = require('node:fs')
const path = require('node:path')
const Database = require('better-sqlite3')
const { getLatestVersion } = require('../database/migrations')

const FORMAT = 'grm-database-snapshot'
const FORMAT_VERSION = 1
const SCOPE = 'database-only'
const DATABASE_FILENAME = 'database.db'
const MANIFEST_FILENAME = 'manifest.json'
// Keep the SQLite staging path no longer than the published database path on Windows.
const TEMP_DATABASE_FILENAME = '.staging.db'
const TEMP_MANIFEST_FILENAME = '.manifest.json.tmp'
const SQLITE_SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal']
const MANIFEST_MAX_BYTES = 16 * 1024

function snapshotFailure(code) {
  const error = new Error()
  error.snapshotFailureCode = code
  return error
}

function raise(code) {
  throw snapshotFailure(code)
}

function samePath(left, right) {
  let a = path.normalize(left)
  let b = path.normalize(right)

  if (process.platform === 'win32') {
    a = a.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').toLowerCase()
    b = b.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').toLowerCase()
  }

  return a === b
}

function fileIdentity(stats) {
  return String(stats.dev) + ':' + String(stats.ino) + ':' + String(stats.mode & 0o170000)
}

function resolveNewTarget(targetDirectory) {
  if (typeof targetDirectory !== 'string' || !path.isAbsolute(targetDirectory)) {
    raise('TARGET_INVALID')
  }

  const resolvedTarget = path.resolve(targetDirectory)
  const root = path.parse(resolvedTarget).root
  const directoryName = path.basename(resolvedTarget)
  if (!directoryName || samePath(resolvedTarget, root)) raise('TARGET_INVALID')

  const requestedParent = path.dirname(resolvedTarget)
  let parentStats
  try {
    parentStats = fs.lstatSync(requestedParent)
  } catch (_) {
    raise('TARGET_INVALID')
  }
  if (!parentStats.isDirectory() || parentStats.isSymbolicLink()) raise('TARGET_INVALID')

  let realParent
  try {
    realParent = fs.realpathSync.native(requestedParent)
  } catch (_) {
    raise('TARGET_INVALID')
  }
  if (!samePath(realParent, requestedParent)) raise('TARGET_INVALID')

  let realParentStats
  try {
    realParentStats = fs.lstatSync(realParent)
  } catch (_) {
    raise('TARGET_INVALID')
  }
  if (!realParentStats.isDirectory() || realParentStats.isSymbolicLink()) raise('TARGET_INVALID')

  const targetPath = path.join(realParent, directoryName)
  try {
    fs.lstatSync(targetPath)
    raise('TARGET_EXISTS')
  } catch (error) {
    if (error && error.snapshotFailureCode) throw error
    if (!error || error.code !== 'ENOENT') raise('TARGET_INVALID')
  }

  return {
    parentPath: realParent,
    parentIdentity: fileIdentity(realParentStats),
    targetPath,
  }
}

function latestSchemaVersion() {
  const latest = getLatestVersion()
  if (!Number.isSafeInteger(latest) || latest < 0) raise('SCHEMA_VERSION_UNSUPPORTED')
  return latest
}

function readCreatedAt(nowFn) {
  if (nowFn !== undefined && typeof nowFn !== 'function') raise('INVALID_ARGUMENT')
  let value
  try {
    value = nowFn ? nowFn() : new Date()
    const date = value instanceof Date ? new Date(value.getTime()) : new Date(value)
    if (!Number.isFinite(date.getTime())) raise('INVALID_ARGUMENT')
    return date.toISOString()
  } catch (error) {
    if (error && error.snapshotFailureCode) throw error
    raise('INVALID_ARGUMENT')
  }
}

function assertOwnedFile(filePath, ownedFiles) {
  const expected = ownedFiles.get(filePath)
  if (!expected) raise('BACKUP_OUTPUT_INVALID')

  let stats
  try {
    stats = fs.lstatSync(filePath)
  } catch (_) {
    raise('BACKUP_OUTPUT_INVALID')
  }
  if (!stats.isFile() || stats.isSymbolicLink() || fileIdentity(stats) !== expected) {
    raise('BACKUP_OUTPUT_INVALID')
  }
}

async function createDatabaseSnapshotBackup(input) {
  let outputDatabase = null
  let temporaryDatabasePath = null
  let targetPath = null
  let targetDirectoryCreated = false
  let targetDirectoryIdentity = null
  let failureCode = null
  let phaseCode = 'INVALID_ARGUMENT'
  const ownedFiles = new Map()

  function rememberTemporaryDatabaseSidecars() {
    if (!temporaryDatabasePath) return
    for (const suffix of SQLITE_SIDECAR_SUFFIXES) {
      const sidecarPath = temporaryDatabasePath + suffix
      let stats
      try {
        stats = fs.lstatSync(sidecarPath)
      } catch (error) {
        if (error && error.code === 'ENOENT') continue
        raise('BACKUP_OUTPUT_INVALID')
      }

      if (!stats.isFile() || stats.isSymbolicLink()) raise('BACKUP_OUTPUT_INVALID')
      const identity = fileIdentity(stats)
      const previousIdentity = ownedFiles.get(sidecarPath)
      if (!previousIdentity || previousIdentity !== identity) raise('BACKUP_OUTPUT_INVALID')
    }
  }

  function unlinkOwnedFile(filePath) {
    const expected = ownedFiles.get(filePath)
    if (!expected) return false

    let stats
    try {
      stats = fs.lstatSync(filePath)
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        ownedFiles.delete(filePath)
        return true
      }
      return false
    }

    if (!stats.isFile() || stats.isSymbolicLink() || fileIdentity(stats) !== expected) return false
    try {
      fs.unlinkSync(filePath)
      ownedFiles.delete(filePath)
      return true
    } catch (_) {
      return false
    }
  }

  function cleanupOwnedResources() {
    let cleaned = true

    if (outputDatabase && outputDatabase.open) {
      try {
        outputDatabase.close()
        outputDatabase = null
      } catch (_) {
        cleaned = false
      }
    }

    try {
      rememberTemporaryDatabaseSidecars()
    } catch (_) {
      cleaned = false
    }

    for (const filePath of Array.from(ownedFiles.keys()).reverse()) {
      if (!unlinkOwnedFile(filePath)) cleaned = false
    }

    if (targetDirectoryCreated) {
      if (!targetDirectoryIdentity || !targetPath) {
        cleaned = false
      } else {
        try {
          const stats = fs.lstatSync(targetPath)
          if (
            !stats.isDirectory()
            || stats.isSymbolicLink()
            || fileIdentity(stats) !== targetDirectoryIdentity
          ) {
            cleaned = false
          } else {
            fs.rmdirSync(targetPath)
          }
        } catch (error) {
          if (!error || error.code !== 'ENOENT') cleaned = false
        }
      }
    }

    return cleaned
  }

  try {
    if (!input || typeof input !== 'object') raise('INVALID_ARGUMENT')

    let database
    let targetDirectory
    let nowFn
    try {
      database = input.database
      targetDirectory = input.targetDirectory
      nowFn = input.nowFn
    } catch (_) {
      raise('INVALID_ARGUMENT')
    }

    phaseCode = 'TARGET_INVALID'
    const target = resolveNewTarget(targetDirectory)
    targetPath = target.targetPath

    phaseCode = 'INVALID_ARGUMENT'
    const createdAt = readCreatedAt(nowFn)

    phaseCode = 'SOURCE_UNAVAILABLE'
    if (
      !database
      || database.open !== true
      || typeof database.pragma !== 'function'
      || typeof database.backup !== 'function'
    ) {
      raise('SOURCE_UNAVAILABLE')
    }

    let schemaVersion
    let currentSchemaVersion
    try {
      currentSchemaVersion = latestSchemaVersion()
      schemaVersion = database.pragma('user_version', { simple: true })
    } catch (error) {
      if (error && error.snapshotFailureCode) throw error
      raise('SOURCE_UNAVAILABLE')
    }
    if (!Number.isSafeInteger(schemaVersion) || schemaVersion !== currentSchemaVersion) {
      raise('SCHEMA_VERSION_UNSUPPORTED')
    }

    phaseCode = 'TARGET_CREATE_FAILED'
    try {
      const currentParentStats = fs.lstatSync(target.parentPath)
      const currentParentRealPath = fs.realpathSync.native(target.parentPath)
      if (
        !currentParentStats.isDirectory()
        || currentParentStats.isSymbolicLink()
        || fileIdentity(currentParentStats) !== target.parentIdentity
        || !samePath(currentParentRealPath, target.parentPath)
      ) {
        raise('TARGET_INVALID')
      }
      fs.mkdirSync(targetPath, { mode: 0o700 })
      targetDirectoryCreated = true
    } catch (error) {
      if (error && error.snapshotFailureCode) throw error
      if (error && error.code === 'EEXIST') raise('TARGET_EXISTS')
      raise('TARGET_CREATE_FAILED')
    }

    try {
      const createdDirectoryStats = fs.lstatSync(targetPath)
      if (!createdDirectoryStats.isDirectory() || createdDirectoryStats.isSymbolicLink()) {
        raise('TARGET_INVALID')
      }
      targetDirectoryIdentity = fileIdentity(createdDirectoryStats)
      if (!samePath(fs.realpathSync.native(targetPath), targetPath)) raise('TARGET_INVALID')
    } catch (error) {
      if (error && error.snapshotFailureCode) throw error
      raise('TARGET_CREATE_FAILED')
    }

    temporaryDatabasePath = path.join(targetPath, TEMP_DATABASE_FILENAME)
    phaseCode = 'BACKUP_FAILED'
    let databaseDescriptor
    try {
      databaseDescriptor = fs.openSync(temporaryDatabasePath, 'wx', 0o600)
      ownedFiles.set(temporaryDatabasePath, fileIdentity(fs.fstatSync(databaseDescriptor)))
    } catch (error) {
      if (error && error.code === 'EEXIST') raise('BACKUP_OUTPUT_INVALID')
      raise('BACKUP_FAILED')
    } finally {
      if (databaseDescriptor !== undefined) {
        try {
          fs.closeSync(databaseDescriptor)
        } catch (_) {
          raise('BACKUP_FAILED')
        }
      }
    }

    for (const suffix of SQLITE_SIDECAR_SUFFIXES) {
      try {
        fs.lstatSync(temporaryDatabasePath + suffix)
        raise('BACKUP_OUTPUT_INVALID')
      } catch (error) {
        if (error && error.snapshotFailureCode) throw error
        if (!error || error.code !== 'ENOENT') raise('BACKUP_OUTPUT_INVALID')
      }
    }

    try {
      await database.backup(temporaryDatabasePath)
    } catch (_) {
      rememberTemporaryDatabaseSidecars()
      raise('BACKUP_FAILED')
    }
    assertOwnedFile(temporaryDatabasePath, ownedFiles)
    rememberTemporaryDatabaseSidecars()

    phaseCode = 'BACKUP_VERIFY_FAILED'
    try {
      outputDatabase = new Database(temporaryDatabasePath)
    } catch (_) {
      rememberTemporaryDatabaseSidecars()
      raise('BACKUP_VERIFY_FAILED')
    }
    rememberTemporaryDatabaseSidecars()

    let outputJournalMode
    let integrityResult
    let outputSchemaVersion
    try {
      outputJournalMode = outputDatabase.pragma('journal_mode = DELETE', { simple: true })
      integrityResult = outputDatabase.pragma('integrity_check', { simple: true })
      outputSchemaVersion = outputDatabase.pragma('user_version', { simple: true })
    } catch (_) {
      raise('BACKUP_VERIFY_FAILED')
    }

    try {
      outputDatabase.close()
      outputDatabase = null
    } catch (_) {
      raise('BACKUP_VERIFY_FAILED')
    }
    rememberTemporaryDatabaseSidecars()

    if (
      String(outputJournalMode).toLowerCase() !== 'delete'
      || integrityResult !== 'ok'
      || outputSchemaVersion !== schemaVersion
      || outputSchemaVersion !== currentSchemaVersion
    ) {
      raise('BACKUP_VERIFY_FAILED')
    }

    phaseCode = 'SNAPSHOT_PUBLISH_FAILED'
    const finalDatabasePath = path.join(targetPath, DATABASE_FILENAME)
    try {
      if (fs.readdirSync(targetPath).sort().join('\n') !== [TEMP_DATABASE_FILENAME].sort().join('\n')) {
        raise('BACKUP_OUTPUT_INVALID')
      }
      fs.linkSync(temporaryDatabasePath, finalDatabasePath)
      ownedFiles.set(finalDatabasePath, ownedFiles.get(temporaryDatabasePath))
      const finalDatabaseStats = fs.lstatSync(finalDatabasePath)
      const temporaryDatabaseStats = fs.lstatSync(temporaryDatabasePath)
      if (
        !finalDatabaseStats.isFile()
        || finalDatabaseStats.isSymbolicLink()
        || fileIdentity(finalDatabaseStats) !== fileIdentity(temporaryDatabaseStats)
      ) {
        raise('SNAPSHOT_PUBLISH_FAILED')
      }
      if (!unlinkOwnedFile(temporaryDatabasePath)) raise('SNAPSHOT_PUBLISH_FAILED')
    } catch (error) {
      if (error && error.snapshotFailureCode) throw error
      raise('SNAPSHOT_PUBLISH_FAILED')
    }

    if (fs.readdirSync(targetPath).sort().join('\n') !== [DATABASE_FILENAME].sort().join('\n')) {
      raise('SNAPSHOT_PUBLISH_FAILED')
    }

    phaseCode = 'MANIFEST_COMMIT_FAILED'
    const manifest = {
      format: FORMAT,
      formatVersion: FORMAT_VERSION,
      scope: SCOPE,
      schemaVersion: currentSchemaVersion,
      databaseFile: DATABASE_FILENAME,
      createdAt,
    }
    const manifestContents = Buffer.from(JSON.stringify(manifest), 'utf8')
    if (manifestContents.byteLength > MANIFEST_MAX_BYTES) raise('MANIFEST_COMMIT_FAILED')

    const temporaryManifestPath = path.join(targetPath, TEMP_MANIFEST_FILENAME)
    const finalManifestPath = path.join(targetPath, MANIFEST_FILENAME)
    let manifestDescriptor
    try {
      manifestDescriptor = fs.openSync(temporaryManifestPath, 'wx', 0o600)
      ownedFiles.set(temporaryManifestPath, fileIdentity(fs.fstatSync(manifestDescriptor)))
      fs.writeFileSync(manifestDescriptor, manifestContents)
      fs.fsyncSync(manifestDescriptor)
    } catch (_) {
      raise('MANIFEST_COMMIT_FAILED')
    } finally {
      if (manifestDescriptor !== undefined) {
        try {
          fs.closeSync(manifestDescriptor)
        } catch (_) {
          raise('MANIFEST_COMMIT_FAILED')
        }
      }
    }

    try {
      fs.linkSync(temporaryManifestPath, finalManifestPath)
      ownedFiles.set(finalManifestPath, ownedFiles.get(temporaryManifestPath))
      const finalManifestStats = fs.lstatSync(finalManifestPath)
      const temporaryManifestStats = fs.lstatSync(temporaryManifestPath)
      if (
        !finalManifestStats.isFile()
        || finalManifestStats.isSymbolicLink()
        || fileIdentity(finalManifestStats) !== fileIdentity(temporaryManifestStats)
      ) {
        raise('MANIFEST_COMMIT_FAILED')
      }
      if (!unlinkOwnedFile(temporaryManifestPath)) raise('MANIFEST_COMMIT_FAILED')
    } catch (error) {
      if (error && error.snapshotFailureCode) throw error
      raise('MANIFEST_COMMIT_FAILED')
    }

    const expectedEntries = [DATABASE_FILENAME, MANIFEST_FILENAME].sort().join('\n')
    if (fs.readdirSync(targetPath).sort().join('\n') !== expectedEntries) {
      raise('MANIFEST_COMMIT_FAILED')
    }

    return {
      ok: true,
      backupDirectory: targetPath,
      manifest,
    }
  } catch (error) {
    failureCode = error && error.snapshotFailureCode ? error.snapshotFailureCode : phaseCode
  }

  const cleaned = cleanupOwnedResources()
  return {
    ok: false,
    code: cleaned ? failureCode : 'CLEANUP_FAILED',
  }
}

module.exports = { createDatabaseSnapshotBackup }
