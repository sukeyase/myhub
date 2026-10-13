'use strict'

const fs = require('node:fs')
const path = require('node:path')

const SOURCE_UNAVAILABLE_MESSAGE = 'DATABASE_SNAPSHOT_SOURCE_UNAVAILABLE'

function sourceUnavailable() {
  const error = new Error(SOURCE_UNAVAILABLE_MESSAGE)
  error.code = 'SOURCE_UNAVAILABLE'
  return error
}

function rejectSource() {
  throw sourceUnavailable()
}

function normalizedPathForComparison(value) {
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
  return normalizedPathForComparison(left) === normalizedPathForComparison(right)
}

function requireAbsolutePath(value) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.trim() !== value
    || value.includes('\u0000')
    || !path.isAbsolute(value)
  ) {
    rejectSource()
  }

  return path.resolve(value)
}

function lstatOrReject(filePath) {
  try {
    return fs.lstatSync(filePath)
  } catch (_) {
    rejectSource()
  }
}

function lstatIfPresent(filePath) {
  try {
    return fs.lstatSync(filePath)
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    rejectSource()
  }
}

function assertDirectoryAt(directoryPath) {
  const stat = lstatOrReject(directoryPath)
  if (!stat.isDirectory() || stat.isSymbolicLink()) rejectSource()

  let realPath
  try {
    realPath = fs.realpathSync.native(directoryPath)
  } catch (_) {
    rejectSource()
  }
  if (!samePath(realPath, directoryPath)) rejectSource()
}

function assertOrdinaryDirectory(directoryPath) {
  const absolutePath = requireAbsolutePath(directoryPath)
  const root = path.parse(absolutePath).root
  if (!root) rejectSource()

  assertDirectoryAt(root)

  const remainder = absolutePath.slice(root.length)
  const segments = remainder.split(path.sep).filter(Boolean)
  let currentPath = root

  for (const segment of segments) {
    currentPath = path.join(currentPath, segment)
    assertDirectoryAt(currentPath)
  }

  return absolutePath
}

function assertOrdinaryFile(filePath) {
  const absolutePath = requireAbsolutePath(filePath)
  assertOrdinaryDirectory(path.dirname(absolutePath))

  const stat = lstatOrReject(absolutePath)
  if (!stat.isFile() || stat.isSymbolicLink()) rejectSource()

  let realPath
  try {
    realPath = fs.realpathSync.native(absolutePath)
  } catch (_) {
    rejectSource()
  }
  if (!samePath(realPath, absolutePath)) rejectSource()

  const realStat = lstatOrReject(realPath)
  if (!realStat.isFile() || realStat.isSymbolicLink()) rejectSource()

  return absolutePath
}

function defaultDatabasePath(saveDataDirectory) {
  return assertOrdinaryFile(path.join(saveDataDirectory, 'database.db'))
}

function readLegacyDatabasePath(cwdValue) {
  const cwd = assertOrdinaryDirectory(cwdValue)
  const defaultSaveDataDirectory = assertOrdinaryDirectory(path.join(cwd, 'SaveData'))
  const settingsDirectory = path.join(defaultSaveDataDirectory, 'Settings')
  const settingsDirectoryStat = lstatIfPresent(settingsDirectory)

  if (settingsDirectoryStat === null) {
    return defaultDatabasePath(defaultSaveDataDirectory)
  }

  assertOrdinaryDirectory(settingsDirectory)

  const settingsPath = path.join(settingsDirectory, 'settings.json')
  const settingsStat = lstatIfPresent(settingsPath)
  if (settingsStat === null) {
    return defaultDatabasePath(defaultSaveDataDirectory)
  }

  assertOrdinaryFile(settingsPath)

  let configuration
  try {
    configuration = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
  } catch (_) {
    rejectSource()
  }

  if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) {
    rejectSource()
  }

  if (!Object.prototype.hasOwnProperty.call(configuration, 'settings')) {
    return defaultDatabasePath(defaultSaveDataDirectory)
  }

  const settings = configuration.settings
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    rejectSource()
  }

  const location = settings.saveDataLocation
  if (location === undefined || location === 'default') {
    return defaultDatabasePath(defaultSaveDataDirectory)
  }
  if (location !== 'custom') rejectSource()

  const customRoot = assertOrdinaryDirectory(settings.saveDataPath)
  const customSaveDataDirectory = path.join(customRoot, 'SaveData')
  return assertOrdinaryFile(path.join(customSaveDataDirectory, 'database.db'))
}

function resolvePathFromContext(context) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    rejectSource()
  }

  const requiredKeys = [
    'testDatabasePath',
    'testMode',
    'tempDataRoot',
    'smokeMode',
    'cwd',
  ]
  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(context, key)) rejectSource()
  }

  if (
    typeof context.testMode !== 'boolean'
    || typeof context.smokeMode !== 'boolean'
    || typeof context.cwd !== 'string'
    || context.cwd.length === 0
  ) {
    rejectSource()
  }

  if (context.testDatabasePath !== null && context.testDatabasePath !== undefined) {
    return assertOrdinaryFile(context.testDatabasePath)
  }

  if (context.testMode) rejectSource()

  if (context.tempDataRoot !== null && context.tempDataRoot !== undefined) {
    const tempDataRoot = assertOrdinaryDirectory(context.tempDataRoot)
    return assertOrdinaryFile(path.join(tempDataRoot, 'SaveData', 'database.db'))
  }

  if (context.smokeMode) rejectSource()

  return readLegacyDatabasePath(context.cwd)
}

function resolveExistingDatabaseSnapshotPath(context) {
  try {
    return resolvePathFromContext(context)
  } catch (_) {
    throw sourceUnavailable()
  }
}

function createDatabaseSnapshotSourceFactory(dependencies) {
  try {
    if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) {
      rejectSource()
    }

    const Database = dependencies.Database
    const resolveDatabasePath = dependencies.resolveDatabasePath

    if (typeof Database !== 'function' || typeof resolveDatabasePath !== 'function') {
      rejectSource()
    }

    return function openDatabaseSnapshotSource() {
      try {
        const databasePath = resolveDatabasePath()
        if (
          typeof databasePath !== 'string'
          || databasePath.length === 0
          || databasePath.trim() !== databasePath
          || databasePath.includes('\u0000')
          || !path.isAbsolute(databasePath)
        ) {
          rejectSource()
        }

        return new Database(databasePath, {
          readonly: true,
          fileMustExist: true,
        })
      } catch (_) {
        throw sourceUnavailable()
      }
    }
  } catch (_) {
    throw sourceUnavailable()
  }
}

module.exports = {
  resolveExistingDatabaseSnapshotPath,
  createDatabaseSnapshotSourceFactory,
}
