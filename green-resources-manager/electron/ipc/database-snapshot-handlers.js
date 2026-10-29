'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { isAuthorizedSender, isRoleAllowed, secureHandle } = require('../utils/ipc-gate')
const backupService = require('../services/database-snapshot-backup')
const inspectionService = require('../services/database-snapshot-inspection')

const CHANNEL_CREATE = 'database-snapshot-create'
const CHANNEL_INSPECT = 'database-snapshot-inspect'
const CHANNEL_OPEN_LAST = 'database-snapshot-open-last'

const BACKUP_CODES = new Set([
  'BACKUP_FAILED',
  'CLEANUP_FAILED',
  'BACKUP_OUTPUT_INVALID',
  'BACKUP_VERIFY_FAILED',
  'INVALID_ARGUMENT',
  'MANIFEST_COMMIT_FAILED',
  'SCHEMA_VERSION_UNSUPPORTED',
  'SNAPSHOT_PUBLISH_FAILED',
  'SOURCE_UNAVAILABLE',
  'TARGET_CREATE_FAILED',
  'TARGET_EXISTS',
  'TARGET_INVALID',
])

const INSPECTION_CODES = new Set([
  'BACKUP_DIRECTORY_INVALID',
  'BACKUP_DIRECTORY_UNAVAILABLE',
  'DATABASE_CLOSE_FAILED',
  'DATABASE_FILE_INVALID',
  'DATABASE_HEADER_INVALID',
  'DATABASE_INTEGRITY_FAILED',
  'DATABASE_INVALID',
  'DATABASE_MISSING',
  'DATABASE_OPEN_FAILED',
  'DATABASE_SCHEMA_INVALID',
  'DATABASE_VERSION_MISMATCH',
  'FILE_READ_FAILED',
  'FORMAT_VERSION_UNSUPPORTED',
  'INVALID_BACKUP_DIRECTORY',
  'MANIFEST_INVALID',
  'MANIFEST_MISSING',
  'MANIFEST_TOO_LARGE',
  'SCHEMA_VERSION_UNSUPPORTED',
  'SNAPSHOT_DIRECTORY_INVALID',
  'SNAPSHOT_UNAVAILABLE',
])

const MANIFEST_KEYS = [
  'format',
  'formatVersion',
  'scope',
  'schemaVersion',
  'databaseFile',
  'createdAt',
]
const SORTED_MANIFEST_KEYS = [...MANIFEST_KEYS].sort()

function failure(code) {
  return { ok: false, code }
}

function samePath(left, right) {
  let normalizedLeft = path.normalize(left)
  let normalizedRight = path.normalize(right)
  if (process.platform === 'win32') {
    normalizedLeft = normalizedLeft
      .replace(/^\\\\\?\\UNC\\/i, '\\\\')
      .replace(/^\\\\\?\\/, '')
      .toLowerCase()
    normalizedRight = normalizedRight
      .replace(/^\\\\\?\\UNC\\/i, '\\\\')
      .replace(/^\\\\\?\\/, '')
      .toLowerCase()
  }
  return normalizedLeft === normalizedRight
}

function getRealPath(directoryPath) {
  return typeof fs.realpathSync.native === 'function'
    ? fs.realpathSync.native(directoryPath)
    : fs.realpathSync(directoryPath)
}

function directoryIdentity(stats) {
  return String(stats.dev) + ':' + String(stats.ino) + ':' + String(stats.mode & 0o170000)
}

function ordinaryDirectory(directoryPath) {
  if (typeof directoryPath !== 'string' || directoryPath.length === 0 || !path.isAbsolute(directoryPath)) {
    return null
  }

  const resolvedPath = path.resolve(directoryPath)
  let stats
  let realPath
  try {
    stats = fs.lstatSync(resolvedPath)
    if (!stats.isDirectory() || stats.isSymbolicLink()) return null
    realPath = getRealPath(resolvedPath)
  } catch (_) {
    return null
  }

  if (!samePath(realPath, resolvedPath)) return null
  return { path: realPath, identity: directoryIdentity(stats) }
}

function isLive(value) {
  if (!value || typeof value.isDestroyed !== 'function') return false
  try {
    return value.isDestroyed() === false
  } catch (_) {
    return false
  }
}

function currentMainWindow(event, deps, expectedWindow) {
  if (!deps || typeof deps.getMainWindow !== 'function') {
    return { ok: false, code: 'API_UNAVAILABLE' }
  }

  let mainWindow
  try {
    mainWindow = deps.getMainWindow()
  } catch (_) {
    return { ok: false, code: 'UNAUTHORIZED' }
  }

  if (
    !isLive(mainWindow) ||
    !mainWindow.webContents ||
    !isLive(mainWindow.webContents) ||
    !event ||
    event.sender !== mainWindow.webContents ||
    (expectedWindow && mainWindow !== expectedWindow)
  ) {
    return { ok: false, code: 'UNAUTHORIZED' }
  }

  return { ok: true, window: mainWindow }
}

function recheckMainAuthority(event, deps, expectedWindow) {
  try {
    if (!isAuthorizedSender(event) || !isRoleAllowed(event, ['main'])) {
      return { ok: false, code: 'UNAUTHORIZED' }
    }
  } catch (_) {
    return { ok: false, code: 'UNAUTHORIZED' }
  }
  return currentMainWindow(event, deps, expectedWindow)
}

function parseSelection(result) {
  if (
    !result ||
    typeof result !== 'object' ||
    typeof result.canceled !== 'boolean' ||
    !Array.isArray(result.filePaths)
  ) {
    return { kind: 'invalid' }
  }
  if (result.canceled || result.filePaths.length === 0) return { kind: 'canceled' }
  if (result.filePaths.length !== 1 || typeof result.filePaths[0] !== 'string' || !result.filePaths[0]) {
    return { kind: 'invalid' }
  }
  return { kind: 'selected', path: result.filePaths[0] }
}

function snapshotDate(deps) {
  if (deps.nowFn !== undefined && typeof deps.nowFn !== 'function') return null
  let value
  try {
    value = typeof deps.nowFn === 'function' ? deps.nowFn() : new Date()
    if (value === null || value === undefined) return null
    const date = value instanceof Date ? new Date(value.getTime()) : new Date(value)
    if (!Number.isFinite(date.getTime())) return null
    return date
  } catch (_) {
    return null
  }
}

function snapshotId(deps) {
  if (deps.idFn !== undefined && typeof deps.idFn !== 'function') return null
  let value
  try {
    value = typeof deps.idFn === 'function' ? deps.idFn() : randomUUID()
  } catch (_) {
    return null
  }
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null
}

function isSnapshotManifest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value).sort()
  if (keys.length !== SORTED_MANIFEST_KEYS.length || keys.some((key, index) => key !== SORTED_MANIFEST_KEYS[index])) {
    return false
  }
  if (
    value.format !== 'grm-database-snapshot' ||
    value.formatVersion !== 1 ||
    value.scope !== 'database-only' ||
    !Number.isSafeInteger(value.schemaVersion) ||
    value.schemaVersion < 0 ||
    value.databaseFile !== 'database.db' ||
    typeof value.createdAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.createdAt)
  ) {
    return false
  }
  const parsed = Date.parse(value.createdAt)
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value.createdAt
}

function serviceFailure(result, publicCodes, fallbackCode) {
  if (result && result.ok === false && publicCodes.has(result.code)) return failure(result.code)
  return failure(fallbackCode)
}

function validSourceDatabase(database) {
  return Boolean(
    database &&
    database.open === true &&
    typeof database.pragma === 'function' &&
    typeof database.backup === 'function' &&
    typeof database.close === 'function'
  )
}

function validCreatedDirectory(targetDirectory, parentDirectory, serviceDirectory) {
  if (typeof serviceDirectory !== 'string' || !path.isAbsolute(serviceDirectory)) return null
  if (!samePath(path.resolve(serviceDirectory), path.resolve(targetDirectory))) return null

  const created = ordinaryDirectory(targetDirectory)
  if (!created || !samePath(path.dirname(created.path), parentDirectory.path)) return null

  const currentParent = ordinaryDirectory(parentDirectory.path)
  if (!currentParent || currentParent.identity !== parentDirectory.identity) return null
  return created
}

function validLastSuccess(record) {
  if (!record) return false
  const parent = ordinaryDirectory(record.parentPath)
  const directory = ordinaryDirectory(record.path)
  return Boolean(
    parent &&
    directory &&
    parent.identity === record.parentIdentity &&
    directory.identity === record.directoryIdentity &&
    samePath(path.dirname(directory.path), parent.path)
  )
}

function registerDatabaseSnapshotHandlers(ipcMain, deps) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') {
    throw new TypeError('ipcMain.handle is required')
  }

  const dependencies = deps && typeof deps === 'object' ? deps : {}
  const lastSuccessBySender = new WeakMap()
  let pending = false
  let stopped = false
  let stopPromise = null
  let resolveStop = null

  function stopAndWait() {
    if (stopPromise) return stopPromise

    stopped = true
    if (!pending) {
      stopPromise = Promise.resolve({ ok: true, status: 'settled' })
      return stopPromise
    }

    stopPromise = new Promise((resolve) => {
      resolveStop = resolve
    })
    return stopPromise
  }

  function register(channel, operation, fallbackCode) {
    secureHandle(
      ipcMain,
      channel,
      async (event, ...args) => {
        if (args.length !== 0) return failure('INVALID_ARGUMENT')
        if (stopped) return failure('SNAPSHOT_STOPPED')
        if (pending) return failure('SNAPSHOT_BUSY')

        pending = true
        try {
          return await operation(event)
        } catch (_) {
          return failure(fallbackCode)
        } finally {
          finishPending()
        }
      },
      {
        allowedRoles: ['main'],
        deny: () => failure('UNAUTHORIZED'),
      },
    )
  }

  function finishPending() {
    pending = false
    if (stopped && resolveStop) {
      const resolve = resolveStop
      resolveStop = null
      resolve({ ok: true, status: 'settled' })
    }
  }

  register(CHANNEL_CREATE, async (event) => {
    const initialWindow = currentMainWindow(event, dependencies)
    if (!initialWindow.ok) return failure(initialWindow.code)
    if (!dependencies.dialog || typeof dependencies.dialog.showOpenDialog !== 'function') {
      return failure('API_UNAVAILABLE')
    }
    if (typeof dependencies.dbFactory !== 'function') return failure('SOURCE_UNAVAILABLE')

    let selectionResult
    try {
      selectionResult = await dependencies.dialog.showOpenDialog(initialWindow.window, {
        title: '选择备份保存位置',
        properties: ['openDirectory'],
      })
    } catch (_) {
      return failure('BACKUP_FAILED')
    }

    const selection = parseSelection(selectionResult)
    if (selection.kind === 'canceled') return failure('CANCELED')
    if (selection.kind !== 'selected') return failure('INVALID_ARGUMENT')

    const recheckedWindow = recheckMainAuthority(event, dependencies, initialWindow.window)
    if (!recheckedWindow.ok) return failure(recheckedWindow.code)

    const parentDirectory = ordinaryDirectory(selection.path)
    if (!parentDirectory) return failure('TARGET_INVALID')

    const date = snapshotDate(dependencies)
    const id = snapshotId(dependencies)
    if (!date || !id) return failure('BACKUP_FAILED')

    const createdAt = date.toISOString()
    const timestamp = createdAt.replace(/[-:.]/g, '')
    const targetDirectory = path.join(parentDirectory.path, `snapshot-${timestamp}-${id}`)

    let sourceDatabase = null
    let sourceFactoryFailed = false
    let sourceUsable = false
    let sourceAuthorizationFailed = false
    let sourceCloseFailed = false
    let backupResult = null

    try {
      try {
        sourceDatabase = await dependencies.dbFactory()
      } catch (_) {
        sourceFactoryFailed = true
      }

      if (!sourceFactoryFailed) {
        sourceUsable = validSourceDatabase(sourceDatabase)
        if (sourceUsable) {
          const beforeBackup = recheckMainAuthority(event, dependencies, initialWindow.window)
          if (!beforeBackup.ok) {
            sourceAuthorizationFailed = true
          } else {
            try {
              backupResult = await backupService.createDatabaseSnapshotBackup({
                database: sourceDatabase,
                targetDirectory,
                nowFn: () => createdAt,
              })
            } catch (_) {
              backupResult = failure('BACKUP_FAILED')
            }
          }
        }
      }
    } finally {
      if (sourceDatabase) {
        let alreadyClosed = false
        try {
          alreadyClosed = sourceDatabase.open === false
        } catch (_) {}

        if (alreadyClosed) {
          sourceCloseFailed = false
        } else if (typeof sourceDatabase.close !== 'function') {
          sourceCloseFailed = true
        } else {
          try {
            await sourceDatabase.close()
          } catch (_) {
            sourceCloseFailed = true
          }
        }
      }
    }

    if (sourceCloseFailed) return failure('SOURCE_CLOSE_FAILED')
    if (sourceFactoryFailed || !sourceUsable) return failure('SOURCE_UNAVAILABLE')
    if (sourceAuthorizationFailed) return failure('UNAUTHORIZED')
    if (!backupResult || backupResult.ok !== true) {
      return serviceFailure(backupResult, BACKUP_CODES, 'BACKUP_FAILED')
    }
    if (!isSnapshotManifest(backupResult.manifest)) return failure('BACKUP_FAILED')

    const createdDirectory = validCreatedDirectory(
      targetDirectory,
      parentDirectory,
      backupResult.backupDirectory,
    )
    if (!createdDirectory) return failure('BACKUP_FAILED')

    const stillCurrent = recheckMainAuthority(event, dependencies, initialWindow.window)
    if (stillCurrent.ok) {
      lastSuccessBySender.set(event.sender, {
        path: createdDirectory.path,
        directoryIdentity: createdDirectory.identity,
        parentPath: parentDirectory.path,
        parentIdentity: parentDirectory.identity,
      })
    }

    return { ok: true, manifest: backupResult.manifest }
  }, 'BACKUP_FAILED')

  register(CHANNEL_INSPECT, async (event) => {
    dependencies.restoreRequests?.invalidate(event.sender)
    const initialWindow = currentMainWindow(event, dependencies)
    if (!initialWindow.ok) return failure(initialWindow.code)
    if (!dependencies.dialog || typeof dependencies.dialog.showOpenDialog !== 'function') {
      return failure('API_UNAVAILABLE')
    }

    let selectionResult
    try {
      selectionResult = await dependencies.dialog.showOpenDialog(initialWindow.window, {
        title: '选择数据库快照',
        properties: ['openDirectory'],
      })
    } catch (_) {
      return failure('INSPECTION_FAILED')
    }

    const selection = parseSelection(selectionResult)
    if (selection.kind === 'canceled') return failure('CANCELED')
    if (selection.kind !== 'selected' || !path.isAbsolute(selection.path)) {
      return failure('INVALID_ARGUMENT')
    }

    const recheckedWindow = recheckMainAuthority(event, dependencies, initialWindow.window)
    if (!recheckedWindow.ok) return failure(recheckedWindow.code)

    let inspectionResult
    try {
      inspectionResult = inspectionService.inspectDatabaseSnapshotBackup({
        backupDirectory: selection.path,
      })
    } catch (_) {
      return failure('INSPECTION_FAILED')
    }

    if (!inspectionResult || inspectionResult.ok !== true) {
      return serviceFailure(inspectionResult, INSPECTION_CODES, 'INSPECTION_FAILED')
    }
    if (!isSnapshotManifest(inspectionResult.manifest)) return failure('INSPECTION_FAILED')

    return {
      ok: true,
      manifest: inspectionResult.manifest,
      verification: 'database-only',
      restoreReady: false,
      ...(dependencies.restoreRequests ? { restoreOffer: dependencies.restoreRequests.offer(event.sender, selection.path, inspectionResult.manifest) } : {}),
    }
  }, 'INSPECTION_FAILED')

  register(CHANNEL_OPEN_LAST, async (event) => {
    const currentWindow = currentMainWindow(event, dependencies)
    if (!currentWindow.ok) return failure(currentWindow.code)

    const record = lastSuccessBySender.get(event.sender)
    if (!record || !validLastSuccess(record)) return failure('NOT_AVAILABLE')
    if (!dependencies.shell || typeof dependencies.shell.openPath !== 'function') {
      return failure('API_UNAVAILABLE')
    }

    let openResult
    try {
      openResult = await dependencies.shell.openPath(record.path)
    } catch (_) {
      return failure('OPEN_FAILED')
    }
    if (typeof openResult !== 'string' || openResult.length > 0) return failure('OPEN_FAILED')
    return { ok: true }
  }, 'OPEN_FAILED')

  secureHandle(ipcMain, 'database-snapshot-restore', async (event, candidateId, ...extra) => {
    if (extra.length || typeof candidateId !== 'string') return failure('INVALID_ARGUMENT')
    const currentWindow = currentMainWindow(event, dependencies)
    if (!currentWindow.ok) return failure(currentWindow.code)
    if (stopped) return failure('SNAPSHOT_STOPPED')
    if (pending) return failure('SNAPSHOT_BUSY')
    if (!dependencies.restoreRequests || typeof dependencies.restoreRequests.request !== 'function') {
      return failure('RESTORE_NOT_READY')
    }
    pending = true
    try {
      return await dependencies.restoreRequests.request(event.sender, candidateId)
    } catch (_) {
      return failure('RESTORE_FAILED')
    } finally {
      finishPending()
    }
  }, { allowedRoles: ['main'], deny: () => failure('UNAUTHORIZED') })

  return { stopAndWait }
}

module.exports = { registerDatabaseSnapshotHandlers }
