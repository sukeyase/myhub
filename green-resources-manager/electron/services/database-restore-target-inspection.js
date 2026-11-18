'use strict'

const fs = require('node:fs')
const path = require('node:path')
const {
  createDatabaseSnapshotSourceFactory,
} = require('./database-snapshot-source')
const { inspectOpenDatabase } = require('./database-restore-semantic-inspection')

const SQLITE_HEADER_BYTES = 100
const SQLITE_MAGIC = Buffer.from('SQLite format 3\u0000', 'ascii')
const PUBLIC_ERROR_CODES = new Set([
  'UNSUPPORTED_PLATFORM',
  'TARGET_PREFLIGHT_UNAVAILABLE',
  'TARGET_PATH_INVALID',
  'TARGET_NOT_FOUND',
  'TARGET_SIDECARS_PRESENT',
  'TARGET_HEADER_INVALID',
  'TARGET_JOURNAL_MODE_UNSAFE',
  'TARGET_OPEN_FAILED',
  'TARGET_INTEGRITY_FAILED',
  'TARGET_VERSION_MISMATCH',
  'TARGET_SCHEMA_INVALID',
  'TARGET_CHANGED',
  'TARGET_READ_FAILED',
  'TARGET_CLOSE_FAILED',
])

function createPreflightError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function throwPreflight(code) {
  throw createPreflightError(code)
}

function failure(code) {
  return { ok: false, code }
}

function isMissing(error) {
  try {
    return Boolean(error && typeof error === 'object' && error.code === 'ENOENT')
  } catch (_) {
    return false
  }
}

function publicCode(error, fallback) {
  try {
    if (
      error &&
      typeof error === 'object' &&
      typeof error.code === 'string' &&
      PUBLIC_ERROR_CODES.has(error.code)
    ) {
      return error.code
    }
  } catch (_) {
    // Do not let an error accessor escape the fixed public result.
  }
  return fallback
}

function normalizePathForComparison(value) {
  let normalized = path.normalize(value)

  if (process.platform === 'win32') {
    normalized = normalized
      .replace(/^\\\\\?\\UNC\\/i, '\\\\')
      .replace(/^\\\\\?\\/, '')
      .toLowerCase()
  }

  const root = path.parse(normalized).root
  while (normalized.length > root.length && normalized.endsWith(path.sep)) {
    normalized = normalized.slice(0, -1)
  }
  return normalized
}

function samePath(left, right) {
  return normalizePathForComparison(left) === normalizePathForComparison(right)
}

function statIdentity(stat) {
  const identity = {
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
    nlink: stat.nlink,
  }

  if (
    typeof identity.dev !== 'bigint' ||
    typeof identity.ino !== 'bigint' ||
    typeof identity.size !== 'bigint' ||
    typeof identity.mtimeNs !== 'bigint' ||
    typeof identity.ctimeNs !== 'bigint' ||
    typeof identity.nlink !== 'bigint' ||
    identity.dev === 0n ||
    identity.ino === 0n
  ) {
    throwPreflight('TARGET_READ_FAILED')
  }

  return identity
}

function sameIdentity(left, right) {
  return left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs &&
    left.nlink === right.nlink
}

function sameDirectoryIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino
}

function observeDirectory(directoryPath, recheck) {
  const invalidCode = recheck ? 'TARGET_CHANGED' : 'TARGET_PATH_INVALID'
  const missingCode = recheck ? 'TARGET_CHANGED' : 'TARGET_NOT_FOUND'
  let stat

  try {
    stat = fs.lstatSync(directoryPath, { bigint: true })
  } catch (error) {
    if (isMissing(error)) throwPreflight(missingCode)
    throwPreflight('TARGET_READ_FAILED')
  }

  if (!stat.isDirectory() || stat.isSymbolicLink()) throwPreflight(invalidCode)
  const identity = statIdentity(stat)

  let canonicalPath
  try {
    canonicalPath = fs.realpathSync.native(directoryPath)
  } catch (error) {
    if (isMissing(error)) throwPreflight(missingCode)
    throwPreflight('TARGET_READ_FAILED')
  }

  if (!samePath(canonicalPath, directoryPath)) throwPreflight(invalidCode)
  return { path: directoryPath, canonicalPath, identity }
}

function observeTargetFile(targetPath, recheck) {
  const invalidCode = recheck ? 'TARGET_CHANGED' : 'TARGET_PATH_INVALID'
  const missingCode = recheck ? 'TARGET_CHANGED' : 'TARGET_NOT_FOUND'
  let stat

  try {
    stat = fs.lstatSync(targetPath, { bigint: true })
  } catch (error) {
    if (isMissing(error)) throwPreflight(missingCode)
    throwPreflight('TARGET_READ_FAILED')
  }

  if (!stat.isFile() || stat.isSymbolicLink()) throwPreflight(invalidCode)
  const identity = statIdentity(stat)
  if (identity.nlink !== 1n) throwPreflight(invalidCode)

  let canonicalPath
  try {
    canonicalPath = fs.realpathSync.native(targetPath)
  } catch (error) {
    if (isMissing(error)) throwPreflight(missingCode)
    throwPreflight('TARGET_READ_FAILED')
  }

  if (!samePath(canonicalPath, targetPath)) throwPreflight(invalidCode)
  return { path: targetPath, canonicalPath, identity }
}

function observeTargetLocation(targetPath, recheck) {
  const root = path.parse(targetPath).root
  if (!root) throwPreflight(recheck ? 'TARGET_CHANGED' : 'TARGET_PATH_INVALID')

  const segments = targetPath.slice(root.length).split(path.sep).filter(Boolean)
  if (segments.length === 0) throwPreflight(recheck ? 'TARGET_CHANGED' : 'TARGET_PATH_INVALID')

  const directories = [observeDirectory(root, recheck)]
  let currentPath = root

  for (const segment of segments.slice(0, -1)) {
    currentPath = path.join(currentPath, segment)
    directories.push(observeDirectory(currentPath, recheck))
  }

  const filePath = path.join(currentPath, segments[segments.length - 1])
  const target = observeTargetFile(filePath, recheck)
  return { directories, target }
}

function sameLocation(left, right) {
  if (left.directories.length !== right.directories.length) return false

  for (let index = 0; index < left.directories.length; index += 1) {
    const before = left.directories[index]
    const after = right.directories[index]
    if (
      !samePath(before.path, after.path) ||
      !samePath(before.canonicalPath, after.canonicalPath) ||
      !sameDirectoryIdentity(before.identity, after.identity)
    ) {
      return false
    }
  }

  return samePath(left.target.path, right.target.path) &&
    samePath(left.target.canonicalPath, right.target.canonicalPath) &&
    sameIdentity(left.target.identity, right.target.identity)
}

function checkSidecars(targetPath) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try {
      fs.lstatSync(targetPath + suffix, { bigint: true })
      return 'TARGET_SIDECARS_PRESENT'
    } catch (error) {
      if (!isMissing(error)) return 'TARGET_READ_FAILED'
    }
  }
  return null
}

function inspectHeader(targetPath, expectedIdentity) {
  let descriptor
  let code = null

  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)
    descriptor = fs.openSync(targetPath, flags)

    const openedStat = fs.fstatSync(descriptor, { bigint: true })
    if (!openedStat.isFile()) {
      code = 'TARGET_CHANGED'
    } else {
      const openedIdentity = statIdentity(openedStat)
      if (!sameIdentity(expectedIdentity, openedIdentity)) {
        code = 'TARGET_CHANGED'
      } else if (openedIdentity.size < BigInt(SQLITE_HEADER_BYTES)) {
        code = 'TARGET_HEADER_INVALID'
      } else {
        const header = Buffer.alloc(SQLITE_HEADER_BYTES)
        const bytesRead = fs.readSync(descriptor, header, 0, SQLITE_HEADER_BYTES, 0)
        if (bytesRead !== SQLITE_HEADER_BYTES) {
          code = 'TARGET_HEADER_INVALID'
        } else if (!header.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC)) {
          code = 'TARGET_HEADER_INVALID'
        } else {
          const encodedPageSize = header.readUInt16BE(16)
          const pageSize = encodedPageSize === 1 ? 65536 : encodedPageSize
          const invalidPageSize = encodedPageSize !== 1 && (
            pageSize < 512 ||
            pageSize > 32768 ||
            (pageSize & (pageSize - 1)) !== 0
          )

          if (
            invalidPageSize ||
            openedIdentity.size < BigInt(pageSize) ||
            openedIdentity.size % BigInt(pageSize) !== 0n
          ) {
            code = 'TARGET_HEADER_INVALID'
          } else if (header[18] !== 1 || header[19] !== 1) {
            code = 'TARGET_JOURNAL_MODE_UNSAFE'
          }
        }
      }
    }
  } catch (error) {
    code = isMissing(error) ? 'TARGET_CHANGED' : publicCode(error, 'TARGET_READ_FAILED')
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor)
      } catch (_) {
        code = 'TARGET_READ_FAILED'
      }
    }
  }

  return code
}

function createDatabaseRestoreTargetInspector(dependencies) {
  let Database
  let resolveDatabasePath

  try {
    if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) {
      throw new Error('invalid dependencies')
    }

    Database = dependencies.Database
    resolveDatabasePath = dependencies.resolveDatabasePath

    if (typeof Database !== 'function' || typeof resolveDatabasePath !== 'function') {
      throw new Error('invalid dependencies')
    }
  } catch (_) {
    throw createPreflightError('TARGET_PREFLIGHT_UNAVAILABLE')
  }

  return {
    inspect() {
      if (process.platform !== 'win32') return failure('UNSUPPORTED_PLATFORM')

      let resolvedPath
      try {
        resolvedPath = resolveDatabasePath()
      } catch (_) {
        return failure('TARGET_PATH_INVALID')
      }

      if (
        typeof resolvedPath !== 'string' ||
        resolvedPath.length === 0 ||
        resolvedPath.trim() !== resolvedPath ||
        resolvedPath.includes('\u0000') ||
        !path.isAbsolute(resolvedPath)
      ) {
        return failure('TARGET_PATH_INVALID')
      }

      let targetPath
      try {
        targetPath = path.resolve(resolvedPath)
        const root = path.parse(targetPath).root
        if (process.platform === 'win32' && root === path.sep) {
          return failure('TARGET_PATH_INVALID')
        }
      } catch (_) {
        return failure('TARGET_PATH_INVALID')
      }

      let initialLocation
      try {
        initialLocation = observeTargetLocation(targetPath, false)
      } catch (error) {
        return failure(publicCode(error, 'TARGET_READ_FAILED'))
      }

      const initialSidecarCode = checkSidecars(targetPath)
      if (initialSidecarCode) return failure(initialSidecarCode)

      const headerCode = inspectHeader(targetPath, initialLocation.target.identity)
      if (headerCode) return failure(headerCode)

      const headerSidecarCode = checkSidecars(targetPath)
      if (headerSidecarCode) return failure(headerSidecarCode)

      let beforeOpenLocation
      try {
        beforeOpenLocation = observeTargetLocation(targetPath, true)
      } catch (error) {
        return failure(publicCode(error, 'TARGET_READ_FAILED'))
      }
      if (!sameLocation(initialLocation, beforeOpenLocation)) {
        return failure('TARGET_CHANGED')
      }

      let openDatabaseSnapshotSource
      try {
        openDatabaseSnapshotSource = createDatabaseSnapshotSourceFactory({
          Database,
          resolveDatabasePath: () => targetPath,
        })
      } catch (_) {
        return failure('TARGET_OPEN_FAILED')
      }

      let database
      try {
        database = openDatabaseSnapshotSource()
      } catch (_) {
        return failure('TARGET_OPEN_FAILED')
      }

      let result
      try {
        result = inspectOpenDatabase(database)
      } catch (_) {
        result = failure('TARGET_READ_FAILED')
      }

      let closeFailed = false
      try {
        database.close()
      } catch (_) {
        closeFailed = true
      }
      if (closeFailed) return failure('TARGET_CLOSE_FAILED')
      if (!result.ok) return result

      const finalSidecarCode = checkSidecars(targetPath)
      if (finalSidecarCode) return failure(finalSidecarCode)

      let finalLocation
      try {
        finalLocation = observeTargetLocation(targetPath, true)
      } catch (error) {
        return failure(publicCode(error, 'TARGET_READ_FAILED'))
      }
      if (!sameLocation(initialLocation, finalLocation)) {
        return failure('TARGET_CHANGED')
      }

      return {
        ok: true,
        schemaVersion: result.schemaVersion,
        verification: 'existing-database-readonly',
        restoreReady: false,
      }
    },
  }
}

module.exports = { createDatabaseRestoreTargetInspector }
