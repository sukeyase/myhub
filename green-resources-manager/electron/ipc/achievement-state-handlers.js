'use strict'

const path = require('path')
const { secureHandle } = require('../utils/ipc-gate')
const sqlite = require('../database/sqlite')

const updateTails = new Map()
const ACHIEVEMENT_IPC_ALLOWED_ROLES = Object.freeze(['main', 'folder'])

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isPlainRecord(value) {
  if (!isRecord(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function validateUpdates(updates) {
  if (!isPlainRecord(updates) || Reflect.ownKeys(updates).length > 128) return null
  const entries = []
  for (const key of Reflect.ownKeys(updates)) {
    if (typeof key !== 'string' || !key.trim() || key.length > 160 || typeof updates[key] !== 'boolean') return null
    if (updates[key] === true) entries.push([key, true])
  }
  return entries
}

function validAchievementDocument(value) {
  if (!isPlainRecord(value) || !isPlainRecord(value.achievements)) return false
  const states = value.achievements
  if (!isPlainRecord(states.unlockedAchievements) || typeof states.lastCheckTime !== 'string') return false
  return Object.values(states.unlockedAchievements).every(unlocked => typeof unlocked === 'boolean')
}

function enqueueForPath(filePath, operation) {
  const previous = updateTails.get(filePath) || Promise.resolve()
  const task = previous.then(operation, operation)
  const tail = task.then(() => undefined, () => undefined)
  updateTails.set(filePath, tail)
  void tail.then(() => {
    if (updateTails.get(filePath) === tail) updateTails.delete(filePath)
  })
  return task
}

function emptyAchievementDocument() {
  const now = new Date().toISOString()
  return {
    achievements: { unlockedAchievements: {}, lastCheckTime: now },
    timestamp: now,
    version: require('../../package.json').version,
  }
}

async function readAchievementDocument(fileUtils, filePath) {
  try {
    const read = await fileUtils.readJsonFile(filePath)
    if (read?.success === true) {
      return validAchievementDocument(read.data)
        ? { ok: true, document: read.data, missing: false }
        : { ok: false, code: 'ACHIEVEMENT_DATA_INVALID' }
    }
    if (read?.error === '文件不存在') return { ok: true, document: emptyAchievementDocument(), missing: true }
    return { ok: false, code: 'ACHIEVEMENT_READ_FAILED' }
  } catch {
    return { ok: false, code: 'ACHIEVEMENT_READ_FAILED' }
  }
}

async function writeAchievementDocument(fileUtils, filePath, document) {
  try {
    const directory = await fileUtils.ensureDirectory(path.dirname(filePath))
    if (directory?.success !== true) return false
    return (await fileUtils.writeJsonFile(filePath, document))?.success === true
  } catch {
    return false
  }
}

function resolveAchievementPath(getFilePath) {
  try {
    const filePath = getFilePath()
    return typeof filePath === 'string' && filePath.trim() ? filePath : null
  } catch {
    return null
  }
}

function createAchievementStateUpdater(fileUtils, getFilePath) {
  const updateAchievementStates = async function updateAchievementStates(updates) {
    const entries = validateUpdates(updates)
    if (!entries) return { ok: false, code: 'INVALID_ACHIEVEMENT_UPDATES' }
    if (!entries.length) return { ok: true, changed: false }

    const filePath = resolveAchievementPath(getFilePath)
    if (!filePath) return { ok: false, code: 'ACHIEVEMENT_PATH_UNAVAILABLE' }

    return enqueueForPath(filePath, async () => {
      const loaded = await readAchievementDocument(fileUtils, filePath)
      if (!loaded.ok) return { ok: false, code: loaded.code }
      const document = loaded.document

      const unlockedAchievements = { ...document.achievements.unlockedAchievements }
      let changed = loaded.missing
      for (const [id] of entries) {
        if (unlockedAchievements[id] !== true) {
          unlockedAchievements[id] = true
          changed = true
        }
      }
      if (!changed) return { ok: true, changed: false }

      const timestamp = new Date().toISOString()
      const next = {
        ...document,
        achievements: {
          ...document.achievements,
          unlockedAchievements,
          lastCheckTime: timestamp,
        },
        timestamp,
        version: require('../../package.json').version,
      }
      if (!await writeAchievementDocument(fileUtils, filePath, next)) return { ok: false, code: 'ACHIEVEMENT_SAVE_FAILED' }
      return { ok: true, changed: true }
    })
  }

  updateAchievementStates.ensureInitialized = async function ensureInitialized() {
    const filePath = resolveAchievementPath(getFilePath)
    if (!filePath) return { ok: false, code: 'ACHIEVEMENT_PATH_UNAVAILABLE' }
    return enqueueForPath(filePath, async () => {
      const loaded = await readAchievementDocument(fileUtils, filePath)
      if (!loaded.ok) return { ok: false, code: loaded.code }
      if (!loaded.missing) return { ok: true, changed: false }
      if (!await writeAchievementDocument(fileUtils, filePath, loaded.document)) {
        return { ok: false, code: 'ACHIEVEMENT_SAVE_FAILED' }
      }
      return { ok: true, changed: true }
    })
  }

  return updateAchievementStates
}

function registerAchievementStateIpcHandlers(ipcMain, fileUtils) {
  const update = createAchievementStateUpdater(
    fileUtils,
    () => path.join(sqlite.getSaveDataDirectory(), 'Settings', 'achievements.json'),
  )
  const access = { allowedRoles: [...ACHIEVEMENT_IPC_ALLOWED_ROLES] }
  secureHandle(ipcMain, 'achievement-update-states', (_event, updates) => update(updates), access)
  secureHandle(ipcMain, 'achievement-ensure-initialized', () => update.ensureInitialized(), access)
}

module.exports = { ACHIEVEMENT_IPC_ALLOWED_ROLES, createAchievementStateUpdater, registerAchievementStateIpcHandlers }
