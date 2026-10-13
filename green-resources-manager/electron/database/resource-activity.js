/**
 * 资源活动数据库服务（主进程）
 *
 * 职责：
 * - 活动记录 CRUD
 * - 去重（1500ms 窗口）
 * - 数量和时间清理
 * - 所有操作使用独立连接，open → finally close
 *
 * 渲染进程不直接访问此模块。所有操作通过 IPC handler（main.js）调用。
 */

const path = require('path')
const fs = require('fs')
const crypto = require('crypto')

// ============================================================
// 常量
// ============================================================

/** 去重窗口（毫秒） */
const DEDUP_WINDOW_MS = 1500

/** 最大活动记录数 */
const MAX_ACTIVITY_RECORDS = 10000

/** 最大保留天数 */
const MAX_ACTIVITY_AGE_DAYS = 180

/** 清理节流间隔（毫秒） */
const CLEANUP_THROTTLE_MS = 300000 // 5 分钟

/** 最后一次清理的时间戳 */
let lastCleanupTime = 0

/** 是否已调度清理任务 */
let cleanupScheduled = false

/** 清理是否正在执行 */
let cleanupInFlight = false

/** @type {(() => string) | null} 可注入的 now 函数，测试用 */
let _nowFn = null

/**
 * 获取当前 ISO 时间字符串。测试可通过 setNowFn 注入。
 * @returns {string}
 */
function nowISO() {
  if (_nowFn) return _nowFn()
  return new Date().toISOString()
}

/**
 * 注入自定义 now 函数（仅测试使用）
 * @param {(() => string) | null} fn
 */
function setNowFn(fn) {
  _nowFn = fn
}

/** 允许的 action 值 */
const VALID_ACTIONS = new Set(['view', 'open', 'play', 'read'])

// ============================================================
// 数据库路径
// ============================================================

/**
 * 获取 SaveData 目录路径
 * @returns {string}
 */
function getSaveDataDirectory() {
  const dataRoot = require('../utils/data-root')
  if (dataRoot.usesRedirectedStorage()) return dataRoot.getSelectedSaveDataDir()
  try {
    const defaultSaveDataPath = require('../utils/data-root').getSaveDataDir()
    const settingsPath = path.join(defaultSaveDataPath, 'Settings', 'settings.json')

    if (fs.existsSync(settingsPath)) {
      try {
        const settingsData = fs.readFileSync(settingsPath, 'utf8')
        const settings = JSON.parse(settingsData)

        if (settings.settings && settings.settings.saveDataLocation === 'custom' && settings.settings.saveDataPath) {
          const customPath = path.join(settings.settings.saveDataPath, 'SaveData')
          try {
            if (!fs.existsSync(settings.settings.saveDataPath)) {
              return defaultSaveDataPath
            }
            return customPath
          } catch (_) {
            return defaultSaveDataPath
          }
        }
      } catch (_) {
        // 读取设置失败，使用默认路径
      }
    }
    return defaultSaveDataPath
  } catch (_) {
    return require('../utils/data-root').getSaveDataDir()
  }
}

/**
 * 获取数据库文件路径。测试可设置环境变量 GRM_ACTIVITY_TEST_DB_PATH。
 * @returns {string}
 */
function getDatabasePath() {
  if (process.env.GRM_ACTIVITY_TEST_DB_PATH) {
    return process.env.GRM_ACTIVITY_TEST_DB_PATH
  }
  // Round 21A：临时数据根覆盖（开发/冒烟隔离），与 sqlite.getSaveDataDirectory 保持一致。
  const dataRoot = require('../utils/data-root')
  const tempRoot = dataRoot.getTempDataRoot()
  if (tempRoot) {
    return path.join(tempRoot, 'SaveData', 'database.db')
  }
  if (dataRoot.isSmokeTest()) {
    throw new Error('GRM_TEMP_DATA_ROOT must be set in smoke test mode; refusing real SaveData')
  }
  const saveDataDir = getSaveDataDirectory()
  if (!fs.existsSync(saveDataDir)) {
    fs.mkdirSync(saveDataDir, { recursive: true })
  }
  return path.join(saveDataDir, 'database.db')
}

// ============================================================
// 参数校验
// ============================================================

/**
 * 校验并返回安全的 resourceId / resourceType / pageId
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string}
 * @throws {Error} 无效时抛出
 */
function validateStringField(value, fieldName) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`字段 "${fieldName}" 必须是非空字符串`)
  }
  if (value.length > 255) {
    throw new Error(`字段 "${fieldName}" 长度不能超过 255 个字符`)
  }
  return value.trim()
}

/**
 * 校验 action 值
 * @param {unknown} action
 * @returns {string}
 * @throws {Error}
 */
function validateAction(action) {
  if (typeof action !== 'string' || !VALID_ACTIONS.has(action)) {
    throw new Error(
      `无效的 action 值: "${action}"。` +
      `允许的值: ${Array.from(VALID_ACTIONS).join(', ')}`
    )
  }
  return action
}

/**
 * 校验 limit
 * @param {unknown} limit
 * @returns {number}
 */
function validateLimit(limit) {
  if (limit === undefined || limit === null) return 100
  const n = Number(limit)
  if (!Number.isFinite(n) || n < 1) return 1
  if (n > 1000) return 1000
  return Math.floor(n)
}

// ============================================================
// 数据库操作
// ============================================================

/**
 * 打开数据库连接
 * @returns {import('better-sqlite3').Database}
 */
function openDb() {
  const Database = require('better-sqlite3')
  const dbPath = getDatabasePath()
  const fs = require('fs')
  const path = require('path')
  // 检查目录存在性（避免测试环境目录被删除后报错）
  const dir = path.dirname(dbPath)
  if (!fs.existsSync(dir)) {
    throw new Error(`数据库目录不存在: ${dir}`)
  }
  return new Database(dbPath)
}

/**
 * 添加活动记录。
 * 写入前在事务中检查去重。
 *
 * @param {object} input
 * @param {string} input.resourceId
 * @param {string} input.resourceType
 * @param {string} input.pageId
 * @param {string} input.action
 * @returns {{ ok: boolean, data?: { id: string }, code?: string, message?: string }}
 */
function addActivity(input) {
  /** @type {import('better-sqlite3').Database | null} */
  let db = null
  try {
    // 校验
    const resourceId = validateStringField(input.resourceId, 'resourceId')
    const resourceType = validateStringField(input.resourceType, 'resourceType')
    const pageId = validateStringField(input.pageId, 'pageId')
    const action = validateAction(input.action)

    db = openDb()

    const result = db.transaction(() => {
      // 去重：查询最近一条匹配活动
      const recent = db.prepare(
        `SELECT occurredAt FROM resource_activity
         WHERE resourceId = ? AND resourceType = ? AND pageId = ? AND action = ?
         ORDER BY occurredAt DESC LIMIT 1`
      ).get(resourceId, resourceType, pageId, action)

      if (recent) {
        const recentTime = new Date(recent.occurredAt).getTime()
        const nowTime = new Date(nowISO()).getTime()
        if (Math.abs(nowTime - recentTime) <= DEDUP_WINDOW_MS) {
          // 在去重窗口内，返回现有记录（不插入）
          return { skipped: true }
        }
      }

      // 插入新记录
      const id = crypto.randomUUID()
      const occurredAt = nowISO()
      db.prepare(
        `INSERT INTO resource_activity (id, resourceId, resourceType, pageId, action, occurredAt)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, resourceId, resourceType, pageId, action, occurredAt)

      return { id, occurredAt, skipped: false }
    })()

    if (result.skipped) {
      return { ok: true, data: { id: '', skipped: true }, message: '在去重窗口内，已跳过' }
    }

    // 节流清理
    maybeCleanup()

    return { ok: true, data: { id: result.id } }
  } catch (err) {
    console.error('[resource-activity] addActivity 失败:', err.message)
    return { ok: false, code: 'ADD_FAILED', message: err.message }
  } finally {
    if (db) {
      try { db.close() } catch (_) { /* ignore */ }
    }
  }
}

/**
 * 查询活动记录
 * @param {object} filter
 * @param {number} [filter.limit]
 * @param {string} [filter.resourceId]
 * @param {string} [filter.resourceType]
 * @param {string} [filter.pageId]
 * @returns {{ ok: boolean, data?: object[], code?: string, message?: string }}
 */
function queryActivities(filter = {}) {
  /** @type {import('better-sqlite3').Database | null} */
  let db = null
  try {
    const limit = validateLimit(filter.limit)
    db = openDb()

    const conditions = []
    const params = []

    if (filter.resourceId !== undefined && filter.resourceId !== null && typeof filter.resourceId === 'string' && filter.resourceId.trim()) {
      conditions.push('resourceId = ?')
      params.push(filter.resourceId.trim())
    }
    if (filter.resourceType !== undefined && filter.resourceType !== null && typeof filter.resourceType === 'string' && filter.resourceType.trim()) {
      conditions.push('resourceType = ?')
      params.push(filter.resourceType.trim())
    }
    if (filter.pageId !== undefined && filter.pageId !== null && typeof filter.pageId === 'string' && filter.pageId.trim()) {
      conditions.push('pageId = ?')
      params.push(filter.pageId.trim())
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    params.push(limit)

    const rows = db.prepare(
      `SELECT id, resourceId, resourceType, pageId, action, occurredAt
       FROM resource_activity ${where}
       ORDER BY occurredAt DESC LIMIT ?`
    ).all(...params)

    return { ok: true, data: rows }
  } catch (err) {
    console.error('[resource-activity] queryActivities 失败:', err.message)
    return { ok: false, code: 'QUERY_FAILED', message: err.message }
  } finally {
    if (db) {
      try { db.close() } catch (_) { /* ignore */ }
    }
  }
}

/**
 * 删除单条活动
 * @param {string} id
 * @returns {{ ok: boolean, code?: string, message?: string }}
 */
function deleteActivity(id) {
  /** @type {import('better-sqlite3').Database | null} */
  let db = null
  try {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return { ok: false, code: 'INVALID_ID', message: 'id 必须是非空字符串' }
    }
    db = openDb()
    const result = db.prepare('DELETE FROM resource_activity WHERE id = ?').run(id.trim())
    return { ok: true, data: { deleted: result.changes > 0 } }
  } catch (err) {
    console.error('[resource-activity] deleteActivity 失败:', err.message)
    return { ok: false, code: 'DELETE_FAILED', message: err.message }
  } finally {
    if (db) {
      try { db.close() } catch (_) { /* ignore */ }
    }
  }
}

/**
 * 清空所有活动记录
 * @returns {{ ok: boolean, code?: string, message?: string }}
 */
function clearActivities() {
  /** @type {import('better-sqlite3').Database | null} */
  let db = null
  try {
    db = openDb()
    const result = db.prepare('DELETE FROM resource_activity').run()
    return { ok: true, data: { deletedCount: result.changes } }
  } catch (err) {
    console.error('[resource-activity] clearActivities 失败:', err.message)
    return { ok: false, code: 'CLEAR_FAILED', message: err.message }
  } finally {
    if (db) {
      try { db.close() } catch (_) { /* ignore */ }
    }
  }
}

/**
 * 清理过期和超量活动记录
 * @param {object} [options]
 * @param {number} [options.maxAgeDays] - 最大保留天数，默认 180
 * @param {number} [options.maxRecords] - 最大保留条数，默认 10000
 * @returns {{ ok: boolean, data?: { deletedCount: number }, code?: string, message?: string }}
 */
function cleanupActivities(options = {}) {
  /** @type {import('better-sqlite3').Database | null} */
  let db = null
  cleanupInFlight = true
  try {
    const maxAgeDays = Number(options.maxAgeDays) || MAX_ACTIVITY_AGE_DAYS
    const maxRecords = Number(options.maxRecords) || MAX_ACTIVITY_RECORDS

    db = openDb()

    const result = db.transaction(() => {
      let deletedCount = 0

      // 1. 按时间清理
      const cutoffDate = new Date(nowISO())
      cutoffDate.setDate(cutoffDate.getDate() - maxAgeDays)
      const cutoff = cutoffDate.toISOString()

      const ageResult = db.prepare(
        'DELETE FROM resource_activity WHERE occurredAt < ?'
      ).run(cutoff)
      deletedCount += ageResult.changes

      // 2. 按数量清理：保留最新 maxRecords 条
      const countRow = db.prepare('SELECT COUNT(*) as cnt FROM resource_activity').get()
      if (countRow && countRow.cnt > maxRecords) {
        const excessResult = db.prepare(
          `DELETE FROM resource_activity WHERE id NOT IN (
            SELECT id FROM resource_activity ORDER BY occurredAt DESC, id DESC LIMIT ?
          )`
        ).run(maxRecords)
        deletedCount += excessResult.changes
      }

      return { deletedCount }
    })()

    lastCleanupTime = Date.now()
    if (result.deletedCount > 0) {
      console.log(`[resource-activity] 清理了 ${result.deletedCount} 条过期活动记录`)
    }

    return { ok: true, data: { deletedCount: result.deletedCount } }
  } catch (err) {
    // 目录不存在（测试环境已清理）是预期行为，不打印错误
    if (!err.message.includes('数据库目录不存在')) {
      console.error('[resource-activity] cleanupActivities 失败:', err.message)
    }
    cleanupScheduled = false
    return { ok: false, code: 'CLEANUP_FAILED', message: err.message }
  } finally {
    cleanupInFlight = false
    cleanupScheduled = false
    if (db) {
      try { db.close() } catch (_) { /* ignore */ }
    }
  }
}

/**
 * 节流清理：只在距离上次清理超过 CLEANUP_THROTTLE_MS 且没有正在执行/已调度的清理时安排新的。
 */
function maybeCleanup() {
  if (cleanupInFlight || cleanupScheduled) return
  const now = Date.now()
  if (now - lastCleanupTime < CLEANUP_THROTTLE_MS) return
  cleanupScheduled = true
  setImmediate(() => {
    if (cleanupInFlight) {
      cleanupScheduled = false
      return
    }
    cleanupActivities()
  })
}

/**
 * 在数据库初始化时直接执行一次清理。
 * @returns {{ ok: boolean, data?: { deletedCount: number }, code?: string, message?: string }}
 */
function initialCleanup() {
  lastCleanupTime = 0
  cleanupScheduled = false
  cleanupInFlight = false
  return cleanupActivities()
}

module.exports = {
  addActivity,
  queryActivities,
  deleteActivity,
  clearActivities,
  cleanupActivities,
  initialCleanup,
  maybeCleanup,
  getDatabasePath,
  setNowFn,
  getCleanupState: () => ({ cleanupScheduled, cleanupInFlight, lastCleanupTime }),
  resetCleanupState: () => { cleanupScheduled = false; cleanupInFlight = false; lastCleanupTime = 0 },
  DEDUP_WINDOW_MS,
  MAX_ACTIVITY_RECORDS,
  MAX_ACTIVITY_AGE_DAYS,
  CLEANUP_THROTTLE_MS,
}
