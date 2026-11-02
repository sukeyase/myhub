/**
 * 主数据库模块：资源、页面、设置、用户等数据存储
 * 使用 better-sqlite3（原生模块，性能更好）
 */

const path = require('path')
const fs = require('fs')
const dataRoot = require('../utils/data-root')
const { TEXT_SESSION_FORMATS } = require('../utils/constants')
const { NUMERIC_FIELDS: TEXT_READING_NUMERIC_FIELDS } = require('./reading-state-repository')
const TEXT_READING_FIELDS = [...TEXT_READING_NUMERIC_FIELDS, 'encoding', 'textFileFingerprint', 'textResumeAnchor']
const TEXT_READING_EXTENSIONS = new Set(TEXT_SESSION_FORMATS)
const { resolveTableName, isAllowedTableName, RESOURCE_TABLES: RESOURCE_TABLE_SET } = require("./resource-table-map")
// Phase 13: 动态页面表入口加固 —— pageId 必须先过遗留白名单校验再派生表名
// （legacyPageIdToPageTableName 内部即 LEGACY_PAGE_ID_RE + 长度校验；非法返回 null）
const { legacyPageIdToPageTableName, SYSTEM_CATEGORY_IDS, validateCategoryId } = require('./category-ids')
// Phase 12: 集中式规范身份（身份 ≠ 表名，audio 与 audioFolder 共表但身份不同）
const {
  canonicalResourceIdentity,
  identityToTableName,
  CONTAINER_IDENTITIES,
  TABLE_LEGACY_DEFAULT_TYPE,
} = require('./resource-identity')
const { syncEntityTagsTx, deleteEntityTagsTx } = require('./tag-index-repository')

/** Phase 17: 仅当 resource_tags 表已存在时才同步 Tag 索引（兼容未迁移的测试数据库） */
function tagIndexTableExists(db) {
  return !!db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='resource_tags'"
  ).get()
}

// Phase 12: 普通保存的结构化业务错误文案（不透传驱动 err.message）
const SAVE_BIZ_MESSAGES = {
  INVALID_INPUT: '保存失败：资源数据无效或与目标类型不符',
  EXISTING_ROW_CORRUPTED: '保存失败：该资源现有数据已损坏，收藏状态无法安全保留，请先修复或删除该资源',
}

/**
 * Phase 16: Transaction helper error — throws to trigger rollback.
 * @param {string} code
 */
function bizError(code) { const e = new Error(code); e.bizCode = code; return e }

/**
 * Phase 12: 把普通保存路径的异常映射为脱敏的结构化返回。
 * @param {any} err
 * @returns {{ ok: false, code: string, message: string }}
 */
function mapSaveError(err) {
  if (err && err.bizCode) {
    return { ok: false, code: err.bizCode, message: SAVE_BIZ_MESSAGES[err.bizCode] || '保存失败，请稍后重试' }
  }
  if (err && err.code === 'SQLITE_BUSY') {
    return { ok: false, code: 'DATABASE_BUSY', message: '数据库忙，请稍后重试' }
  }
  return { ok: false, code: 'DATABASE_ERROR', message: '保存失败，请稍后重试' }
}

const EXECUTABLE_SESSION_TABLES = new Set(['games', 'software'])
const EXECUTABLE_SESSION_MARKER_FIELDS = Object.freeze([
  'version', 'sessionId', 'revision', 'phase', 'confirmedAt',
  'durationSeconds', 'accountedSeconds', 'lastCheckpointAt',
])

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isNonnegativeFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isExecutableSessionMarker(value) {
  if (!isPlainRecord(value)) return false
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== 'string' || !EXECUTABLE_SESSION_MARKER_FIELDS.includes(key))) return false
  if (value.version !== 1 || typeof value.sessionId !== 'string' || value.sessionId.length === 0 ||
      !Number.isSafeInteger(value.revision) || value.revision < 1 ||
      !['started', 'ended'].includes(value.phase) ||
      !Number.isSafeInteger(value.confirmedAt) || value.confirmedAt < 0 ||
      !Number.isSafeInteger(value.durationSeconds) || value.durationSeconds < 0 ||
      !Number.isSafeInteger(value.accountedSeconds) || value.accountedSeconds < 0) return false
  if (value.phase === 'ended' && value.durationSeconds !== value.accountedSeconds) return false
  if (value.phase === 'started' && value.durationSeconds !== value.accountedSeconds) return false
  return value.lastCheckpointAt === undefined ||
    (Number.isSafeInteger(value.lastCheckpointAt) && value.lastCheckpointAt >= 0)
}

function sameExecutableSessionMarker(left, right) {
  if (left === null || left === undefined) return right === null || right === undefined
  if (right === null || right === undefined || !isExecutableSessionMarker(left) || !isExecutableSessionMarker(right)) return false
  return EXECUTABLE_SESSION_MARKER_FIELDS.every(key => left[key] === right[key])
}

function readExecutableSessionStats(payload, managed) {
  if (!isPlainRecord(payload)) return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
  const readNumber = (key, fallback, predicate) => {
    if (!Object.prototype.hasOwnProperty.call(payload, key) || payload[key] === null) {
      return managed ? { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' } : { ok: true, value: fallback }
    }
    return predicate(payload[key])
      ? { ok: true, value: payload[key] }
      : { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
  }
  const playTime = readNumber('playTime', 0, isNonnegativeFiniteNumber)
  const playCount = readNumber('playCount', 0, value => Number.isSafeInteger(value) && value >= 0)
  let visitedSessions
  if (!Object.prototype.hasOwnProperty.call(payload, 'visitedSessions') || payload.visitedSessions === null) {
    if (managed) return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
    visitedSessions = []
  } else if (Array.isArray(payload.visitedSessions) && payload.visitedSessions.every(value => typeof value === 'string')) {
    visitedSessions = [...payload.visitedSessions]
  } else {
    return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
  }
  if (!playTime.ok) return playTime
  if (!playCount.ok) return playCount
  return { ok: true, value: { playTime: playTime.value, playCount: playCount.value, visitedSessions } }
}

function executableSessionMarkerFromPayload(payload) {
  if (!Object.prototype.hasOwnProperty.call(payload, 'executableSessionV1') || payload.executableSessionV1 === null) {
    return { ok: true, value: null }
  }
  return isExecutableSessionMarker(payload.executableSessionV1)
    ? { ok: true, value: payload.executableSessionV1 }
    : { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
}

function validateExecutableSessionOperation(input) {
  if (!isPlainRecord(input) || !isPlainRecord(input.resourceRef)) return null
  const identity = canonicalResourceIdentity(input.resourceRef.resourceType)
  const resourceId = input.resourceRef.resourceId
  if (!EXECUTABLE_SESSION_TABLES.has(identity) || typeof resourceId !== 'string' || resourceId.length === 0 ||
      typeof input.sessionId !== 'string' || input.sessionId.length === 0 ||
      !['start', 'end', 'checkpoint'].includes(input.phase) ||
      !Number.isSafeInteger(input.confirmedAt) || input.confirmedAt < 0 ||
      !Number.isFinite(new Date(input.confirmedAt).getTime())) return null
  if (input.expectedMarker !== null && input.expectedMarker !== undefined && !isExecutableSessionMarker(input.expectedMarker)) return null
  if (input.phase === 'end' && (!Number.isSafeInteger(input.durationSeconds) || input.durationSeconds < 0)) return null
  if (input.phase === 'checkpoint' && (!Number.isSafeInteger(input.elapsedSeconds) || input.elapsedSeconds < 0)) return null
  if (input.checkpointAt !== undefined && (!Number.isSafeInteger(input.checkpointAt) || input.checkpointAt < 0)) return null
  return { identity, resourceId, expectedMarker: input.expectedMarker ?? null }
}

function applyExecutableSessionOperation(db, input) {
  const operation = validateExecutableSessionOperation(input)
  if (!operation) return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
  const tableName = identityToTableName(operation.identity)
  if (!EXECUTABLE_SESSION_TABLES.has(tableName)) return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
  const row = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(operation.resourceId)
  if (!row) return { ok: true, status: 'resource-missing', stats: null, marker: null }
  if (typeof row.jsonData !== 'string') return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }

  let payload
  try { payload = JSON.parse(row.jsonData) } catch (_) { return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' } }
  if (!isPlainRecord(payload)) return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
  if (payload.resourceType !== undefined && payload.resourceType !== null &&
      canonicalResourceIdentity(payload.resourceType) !== operation.identity) {
    return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
  }

  const markerResult = executableSessionMarkerFromPayload(payload)
  if (!markerResult.ok) return markerResult
  const currentMarker = markerResult.value
  const managed = currentMarker !== null
  const statsResult = readExecutableSessionStats(payload, managed)
  if (!statsResult.ok) return statsResult
  const stats = statsResult.value
  const marker = currentMarker
  const expectedMarker = operation.expectedMarker
  const sameCurrentSession = marker?.sessionId === input.sessionId && marker.confirmedAt === input.confirmedAt

  if (sameCurrentSession && marker.phase === 'ended') {
    return { ok: true, status: 'saved', marker: { ...marker }, stats }
  }
  if (input.phase === 'start' && sameCurrentSession && marker.phase === 'started') {
    return { ok: true, status: 'saved', marker: { ...marker }, stats }
  }
  if (input.phase === 'checkpoint' && sameCurrentSession && marker.phase === 'started') {
    const elapsedSeconds = input.elapsedSeconds
    const delta = Math.max(0, elapsedSeconds - marker.accountedSeconds)
    if (delta === 0) return { ok: true, status: 'saved', marker: { ...marker }, stats }
    const nextPlayTime = stats.playTime + delta
    const nextRevision = marker.revision + 1
    if (!Number.isFinite(nextPlayTime) || !Number.isSafeInteger(nextRevision)) {
      return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
    }
    const checkpointMarker = {
      version: 1,
      sessionId: input.sessionId,
      revision: nextRevision,
      phase: 'started',
      confirmedAt: input.confirmedAt,
      durationSeconds: elapsedSeconds,
      accountedSeconds: elapsedSeconds,
      ...(input.checkpointAt !== undefined ? { lastCheckpointAt: input.checkpointAt } : {}),
    }
    return persistExecutableSessionRow(db, tableName, operation.resourceId, payload, {
      ...stats,
      playTime: nextPlayTime,
    }, checkpointMarker)
  }

  if (!sameExecutableSessionMarker(marker, expectedMarker) && !sameCurrentSession) {
    return { ok: false, code: 'EXECUTABLE_SESSION_CONFLICT' }
  }

  const nextRevision = (marker?.revision ?? 0) + 1
  if (!Number.isSafeInteger(nextRevision)) return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
  const nextStats = { ...stats, visitedSessions: [...stats.visitedSessions] }
  let nextMarker

  if (input.phase === 'start') {
    if (!Number.isSafeInteger(nextStats.playCount + 1)) return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
    nextStats.playCount += 1
    nextStats.visitedSessions.push(new Date(input.confirmedAt).toISOString())
    nextMarker = {
      version: 1,
      sessionId: input.sessionId,
      revision: nextRevision,
      phase: 'started',
      confirmedAt: input.confirmedAt,
      durationSeconds: 0,
      accountedSeconds: 0,
    }
  } else if (input.phase === 'end') {
    const finalSeconds = input.durationSeconds
    const accountedSeconds = sameCurrentSession && marker.phase === 'started' ? marker.accountedSeconds : 0
    const delta = Math.max(0, finalSeconds - accountedSeconds)
    nextStats.playTime += delta
    if (!Number.isFinite(nextStats.playTime)) return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
    if (!sameCurrentSession) {
      if (!Number.isSafeInteger(nextStats.playCount + 1)) return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
      nextStats.playCount += 1
      nextStats.visitedSessions.push(new Date(input.confirmedAt).toISOString())
    }
    nextMarker = {
      version: 1,
      sessionId: input.sessionId,
      revision: nextRevision,
      phase: 'ended',
      confirmedAt: input.confirmedAt,
      durationSeconds: finalSeconds,
      accountedSeconds: finalSeconds,
    }
  } else {
    const elapsedSeconds = input.elapsedSeconds
    const delta = Math.max(0, elapsedSeconds)
    nextStats.playTime += delta
    if (!Number.isFinite(nextStats.playTime) || !Number.isSafeInteger(nextStats.playCount + 1)) {
      return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
    }
    nextStats.playCount += 1
    nextStats.visitedSessions.push(new Date(input.confirmedAt).toISOString())
    nextMarker = {
      version: 1,
      sessionId: input.sessionId,
      revision: nextRevision,
      phase: 'started',
      confirmedAt: input.confirmedAt,
      durationSeconds: elapsedSeconds,
      accountedSeconds: elapsedSeconds,
      ...(input.checkpointAt !== undefined ? { lastCheckpointAt: input.checkpointAt } : {}),
    }
  }

  return persistExecutableSessionRow(db, tableName, operation.resourceId, payload, nextStats, nextMarker)
}

function persistExecutableSessionRow(db, tableName, resourceId, payload, stats, marker) {
  const nextPayload = {
    ...payload,
    playTime: stats.playTime,
    playCount: stats.playCount,
    visitedSessions: [...stats.visitedSessions],
    executableSessionV1: marker,
  }
  const result = db.prepare(`UPDATE "${tableName}" SET jsonData = ? WHERE id = ?`)
    .run(JSON.stringify(nextPayload), resourceId)
  if (!result || result.changes !== 1) {
    return { ok: true, status: 'resource-missing', stats: null, marker: null }
  }
  return { ok: true, status: 'saved', marker: { ...marker }, stats: {
    playTime: stats.playTime,
    playCount: stats.playCount,
    visitedSessions: [...stats.visitedSessions],
  } }
}

/** B2 private transaction seam. A batch commits all present resource rows atomically. */
function recordExecutableSessionStatsTx(db, input) {
  if (!db || typeof db.prepare !== 'function' || typeof db.transaction !== 'function') {
    return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
  }
  const operations = isPlainRecord(input) && Array.isArray(input.operations) ? input.operations : [input]
  if (operations.length === 0) return { ok: true, results: [] }
  let results = []
  try {
    const run = db.transaction(() => {
      results = []
      for (const operation of operations) {
        const result = applyExecutableSessionOperation(db, operation)
        if (!result.ok) {
          const error = new Error(result.code)
          error.bizCode = result.code
          throw error
        }
        results.push(result)
      }
    })
    run.immediate()
    return { ok: true, result: results.length === 1 && !(isPlainRecord(input) && Array.isArray(input.operations)) ? results[0] : undefined, results }
  } catch (error) {
    return { ok: false, code: error && error.bizCode ? error.bizCode : 'DATABASE_ERROR' }
  }
}

function recordExecutableSessionStats(input) {
  let db = null
  let result = null
  try {
    const Database = require('better-sqlite3')
    db = new Database(getDatabasePath())
    result = recordExecutableSessionStatsTx(db, input)
    return result
  } catch (error) {
    return { ok: false, code: error && error.bizCode ? error.bizCode : (error && error.code === 'SQLITE_BUSY' ? 'DATABASE_BUSY' : 'DATABASE_ERROR') }
  } finally {
    if (db && db.open) {
      try { db.close() } catch (_) { /* a committed transaction remains committed */ }
    }
  }
}

/**
 * Phase 12: 在 IMMEDIATE 写事务内规范化资源保存载荷并继承数据库权威 isFavorite。
 *
 * favorite-set（favorites-repository）是修改既有资源 isFavorite 的唯一权威入口；
 * 普通保存（saveResourceToTable / savePageResources）写既有行前必须在同一写事务内
 * 读取并继承数据库当前 isFavorite。本函数必须在已持有 IMMEDIATE 写锁的事务内调用。
 *
 * 支持两种保存契约：
 *  - 普通资源对象（深拷贝后处理）
 *  - { id, jsonData: string, timestamp?, version? } 包装格式（解析 → 在真实对象上继承 → 重新序列化）
 *
 * @param {import('better-sqlite3').Database} db 调用方已打开的连接（不在此函数内开/关）
 * @param {string} tableName 已通过白名单解析的安全表名
 * @param {object} resource 调用方传入载荷（不会被修改）
 * @param {string} requestedIdentity 调用方经 canonicalResourceIdentity 规范化后的请求身份
 * @returns {{ ok: true, jsonToStore: string, timestamp: any, version: any }
 *          |{ ok: false, code: 'INVALID_INPUT' | 'EXISTING_ROW_CORRUPTED' }}
 */
function normalizeResourcePayloadForSave(db, tableName, resource, requestedIdentity) {
  // 1. 得到"真实资源对象" inner（两种契约统一；全程不修改传入对象与原字符串）
  let inner
  if (typeof resource.jsonData === 'string') {
    try {
      inner = JSON.parse(resource.jsonData)
    } catch (_) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner)) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
  } else {
    inner = JSON.parse(JSON.stringify(resource))
  }

  // 2. 载荷身份判定与目标表校验（audio/audioFolder 共表，必须以身份而非表名区分）
  let payloadIdentity
  if (inner.resourceType !== undefined && inner.resourceType !== null) {
    payloadIdentity = canonicalResourceIdentity(inner.resourceType)
    if (!payloadIdentity) {
      return { ok: false, code: 'INVALID_INPUT' }               // 未知内层身份，不得写库
    }
    if (identityToTableName(payloadIdentity) !== tableName) {
      return { ok: false, code: 'INVALID_INPUT' }               // 身份与目标表不匹配（如 videoFolder 表伪造 video）
    }
    if (requestedIdentity && payloadIdentity !== requestedIdentity) {
      return { ok: false, code: 'INVALID_INPUT' }               // 与请求身份不兼容（如 audio 请求伪造 audioFolder）
    }
  } else {
    // 内层缺失 resourceType：使用调用方已验证的请求身份。
    // 不得只用表默认值 —— audio 表默认 'audio' 会把 audioFolder 请求误判为叶子。
    if (!requestedIdentity) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    payloadIdentity = requestedIdentity
  }

  // 3. 在写锁内读取既有行，继承/规范化 isFavorite
  const existing = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(resource.id)
  if (!existing) {
    // 新行：仅接受严格 boolean true；缺失、"true"、1、其它一律 false
    let fav = inner.isFavorite === true
    // 容器新建规则：新建容器行强制 false（即使传入严格 true；含请求为 audioFolder 且内层缺类型的情况）
    if (CONTAINER_IDENTITIES.has(payloadIdentity)) fav = false
    inner.isFavorite = fav
    if (EXECUTABLE_SESSION_TABLES.has(tableName)) delete inner.executableSessionV1
  } else {
    let current
    try {
      current = JSON.parse(existing.jsonData)
    } catch (_) {
      // 既有行损坏：不得静默用陈旧 incoming isFavorite 覆盖
      return { ok: false, code: 'EXISTING_ROW_CORRUPTED' }
    }
    // 只从数据库继承当前收藏状态（true/1 → true，其余 → false）；容器行历史值被动保留
    inner.isFavorite = current.isFavorite === true || current.isFavorite === 1
    if (EXECUTABLE_SESSION_TABLES.has(tableName)) {
      const sessionMarker = executableSessionMarkerFromPayload(current)
      if (!sessionMarker.ok) return { ok: false, code: 'EXISTING_ROW_CORRUPTED' }
      if (sessionMarker.value) {
        const sessionStats = readExecutableSessionStats(current, true)
        if (!sessionStats.ok) return { ok: false, code: 'EXISTING_ROW_CORRUPTED' }
        inner.playTime = sessionStats.value.playTime
        inner.playCount = sessionStats.value.playCount
        inner.visitedSessions = [...sessionStats.value.visitedSessions]
        inner.executableSessionV1 = { ...sessionMarker.value }
      } else {
        // The renderer cannot create, remove, or replay the private marker.
        delete inner.executableSessionV1
      }
    }
    // TXT state has its own transactional/CAS owner. Ordinary card/page saves
    // carry stale copies (e.g. visitedSessions on reopen), so preserve all eight
    // authoritative fields under this same IMMEDIATE write lock. PDF page and
    // EPUB location metadata deliberately retain their ordinary-save behavior.
    const currentPath = current.resourcePath || current.filePath
    if (tableName === 'novel' && typeof currentPath === 'string' &&
        TEXT_READING_EXTENSIONS.has(path.extname(currentPath).toLowerCase())) {
      for (const key of TEXT_READING_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(current, key)) inner[key] = current[key]
        else delete inner[key]
      }
    }
  }

  // 4. 重新序列化；外层 timestamp/version 保持既有三元语义
  return {
    ok: true,
    jsonToStore: JSON.stringify(inner),
    timestamp: resource.timestamp != null ? resource.timestamp : new Date().toISOString(),
    version: resource.version != null ? resource.version : null,
  }
}

let __testDbPath = null
function __setTestDbPath(p) { __testDbPath = p }
function __resetTestDbPath() { __testDbPath = null }

// 资源表名列表（使用 id + jsonData + timestamp + version 存储）
const RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder'
]

/**
 * 获取 SaveData 目录路径（考虑自定义路径）
 * @returns {string} SaveData 目录路径
 */
function getSaveDataDirectory() {
  // Round 21A：临时数据根覆盖（开发/冒烟隔离），优先级最高，绝不读取真实设置文件。
  const tempRoot = dataRoot.getTempDataRoot()
  if (tempRoot) {
    console.log('[SQLite] 使用临时数据根（真实 SaveData 不受影响）:', tempRoot)
    return path.join(tempRoot, 'SaveData')
  }
  if (dataRoot.isSmokeTest()) {
    // fail-closed：冒烟测试必须显式提供临时数据根，禁止回退真实 SaveData
    throw new Error('GRM_TEMP_DATA_ROOT must be set in smoke test mode; refusing real SaveData')
  }
  if (dataRoot.isPackagedLinux()) return dataRoot.getSelectedSaveDataDir()
  try {
    // 先尝试从设置文件读取自定义路径
    const defaultSaveDataPath = require('../utils/data-root').getSaveDataDir()
    const settingsPath = path.join(defaultSaveDataPath, 'Settings', 'settings.json')

    if (fs.existsSync(settingsPath)) {
      try {
        const settingsData = fs.readFileSync(settingsPath, 'utf8')
        const settings = JSON.parse(settingsData)

        if (settings.settings && settings.settings.saveDataLocation === 'custom' && settings.settings.saveDataPath) {
          // 使用自定义路径
          const customPath = path.join(settings.settings.saveDataPath, 'SaveData')
          // 检查自定义路径是否存在或能否创建
          try {
            if (!fs.existsSync(settings.settings.saveDataPath)) {
              console.warn('[SQLite] 自定义存档目录不存在:', settings.settings.saveDataPath)
              console.warn('[SQLite] 回退到默认路径')
              return defaultSaveDataPath
            }
            console.log('[SQLite] 使用自定义 SaveData 路径:', customPath)
            return customPath
          } catch (pathError) {
            console.warn('[SQLite] 检查自定义路径失败，使用默认路径:', pathError)
          }
        }
      } catch (error) {
        console.warn('[SQLite] 读取设置文件失败，使用默认路径:', error)
      }
    }

    // 使用默认路径
    console.log('[SQLite] 使用默认 SaveData 路径:', defaultSaveDataPath)
    return defaultSaveDataPath
  } catch (error) {
    console.error('[SQLite] 获取 SaveData 路径失败:', error)
    // 降级到默认路径
    return require('../utils/data-root').getSaveDataDir()
  }
}

/**
 * 获取数据库文件路径
 * @returns {string} 数据库文件路径
 */
function getDatabasePath() {
  if (__testDbPath) return __testDbPath;
  // Phase 17: fail-closed —— 测试环境未注入测试数据库时立即抛错，绝不回退到真实 SaveData
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') {
    throw new Error('TEST_DB_NOT_CONFIGURED: sqlite 公开方法需要 __setTestDbPath 注入, 测试中禁止打开真实 SaveData 数据库')
  }
  let saveDataDir = getSaveDataDirectory()
  
  try {
    // 确保 SaveData 目录存在
    if (!fs.existsSync(saveDataDir)) {
      fs.mkdirSync(saveDataDir, { recursive: true })
      console.log('[SQLite] 已创建 SaveData 目录:', saveDataDir)
    }
  } catch (error) {
    console.error('[SQLite] 无法创建 SaveData 目录:', saveDataDir, error)
    // Never silently open another database after redirected storage fails.
    if (require('../utils/data-root').usesRedirectedStorage()) throw error
    // 回退到默认路径
    const defaultSaveDataPath = require('../utils/data-root').getSaveDataDir()
    console.warn('[SQLite] 回退到默认 SaveData 路径:', defaultSaveDataPath)
    saveDataDir = defaultSaveDataPath
    // 确保默认路径存在
    if (!fs.existsSync(saveDataDir)) {
      fs.mkdirSync(saveDataDir, { recursive: true })
    }
  }

  const dbPath = path.join(saveDataDir, 'database.db')
  return dbPath
}


/**
 * 将旧格式行对象转换为前端期望格式（用于迁移）
 * @param {object} row - 旧表的一行数据
 * @param {string} tableName - 表名
 * @returns {object} 转换后的对象
 */
function migrateOldRowToObject(row, tableName) {
  const obj = { ...row }
  const jsonColumns = ['developers', 'tags', 'visitedSessions', 'actors', 'voiceActors', 'productionTeam']
  for (const col of jsonColumns) {
    if (col in obj && typeof obj[col] === 'string') {
      try {
        obj[col] = JSON.parse(obj[col])
      } catch {
        obj[col] = []
      }
    }
  }
  if ('isFavorite' in obj && (obj.isFavorite === 1 || obj.isFavorite === 0)) {
    obj.isFavorite = obj.isFavorite === 1
  }
  return obj
}

/**
 * 检查表是否为旧格式（多列扁平结构，无 jsonData 列）
 * @param {object} db - Database 实例
 * @param {string} tableName - 表名
 * @returns {boolean}
 */
function isOldFormatTable(db, tableName) {
  const columns = db.prepare(`PRAGMA table_info("${tableName}")`).all()
  const colNames = columns.map(c => c.name)
  return !colNames.includes('jsonData')
}

/**
 * 确保资源表存在（新存档格式：id + jsonData + timestamp + version）
 * @param {object} db - Database 实例
 */
function ensureResourceTablesExist(db) {
  for (const tableName of RESOURCE_TABLES) {
    db.exec(`CREATE TABLE IF NOT EXISTS "${tableName}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  }
}

/**
 * 将旧格式 SQL 表（多列）迁移为 id + jsonData + timestamp + version 格式
 * 由用户主动触发，例如在 DatabaseView 中点击按钮
 * @returns {Promise<{ ok: boolean, migratedTables?: string[], message?: string }>}
 */
async function migrateOldSqlToJsonFormat() {
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)
    const migratedTables = []

    for (const tableName of RESOURCE_TABLES) {
      const exists = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(tableName)
      if (!exists) continue
      if (!isOldFormatTable(db, tableName)) continue

      const rows = db.prepare(`SELECT * FROM "${tableName}"`).all()
      db.exec(`CREATE TABLE "${tableName}_migrate" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      const insertStmt = db.prepare(`INSERT INTO "${tableName}_migrate" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
      for (const row of rows) {
        const obj = migrateOldRowToObject(row, tableName)
        insertStmt.run(row.id, JSON.stringify(obj), null, null)
      }
      db.exec(`DROP TABLE "${tableName}"`)
      db.exec(`ALTER TABLE "${tableName}_migrate" RENAME TO "${tableName}"`)
      migratedTables.push(`${tableName}(${rows.length})`)
    }

    db.close()
    return { ok: true, migratedTables }
  } catch (err) {
    console.error('[SQLite] 迁移到 JSON 格式失败:', err)
    return { ok: false, message: err.message }
  }
}

/**
 * 从资源表读取数据（返回 id + jsonData + timestamp + version，不做解析）
 * 供 DatabaseView 展示原始存储格式
 * @param {object} db - Database 实例
 * @param {string} tableName - 表名
 * @param {object} conditions - 查询条件
 * @returns {Array<{ id: string, jsonData: string, timestamp?: string|null, version?: string|null }>}
 */
function getResourcesFromJsonTable(db, tableName, conditions) {
  let stmt;
  if (tableName === 'games'){
    // 查询游戏时动态组装sql
    // 基础sql
    let sql = `SELECT games.id, games.jsonData, games.timestamp, games.version FROM games`
    let condition_sql = []
    
    // 检查 games_page 表是否存在
    const tableExists = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get('games_page')
    if (tableExists) {
      condition_sql.push(`EXISTS (SELECT 1 FROM games_page as page WHERE page.resourceId = games.id)`)
    }

    if (conditions) {
      // 条件包含开发商
      if (conditions.developer && typeof conditions.developer === 'string') {
        sql += `, json_each(json_extract(jsonData, '$.developers')) AS dev`;
        condition_sql.push(`dev.value like '%${conditions.developer}%'`);
      }

      // 条件包含发行商
      if (conditions.publisher && typeof conditions.publisher === 'string') {
        sql += `, json_each(json_extract(jsonData, '$.publisher')) AS pub`;
        condition_sql.push(`pub.value like '%${conditions.publisher}%'`)
      }

      // 条件包含游戏名称
      if (conditions.name && typeof conditions.name === 'string') {
        condition_sql.push(`(json_extract(jsonData, '$.name') like '%${conditions.name}%' or
        json_extract(jsonData, '$.nickname') like '%${conditions.name}%' or
        json_extract(jsonData, '$.nameZh') like '%${conditions.name}%' or
        json_extract(jsonData, '$.nameEn') like '%${conditions.name}%' or
        json_extract(jsonData, '$.nameJa') like '%${conditions.name}%')`)
      }
    }

    // 如果有查询条件 sql添加where + 查询条件
    if (condition_sql.length) {
      sql += ` WHERE `
      sql += condition_sql.join(' AND ')
    }

    // 排序
    sql += ` ORDER BY json_extract(jsonData, '$.addedDate') DESC`

    console.log('[SQLite] 查询游戏SQL:', sql)
    stmt = db.prepare(sql)

  } else {
    stmt = db.prepare(`SELECT id, jsonData, timestamp, version FROM "${tableName}" ORDER BY json_extract(jsonData, '$.addedDate') DESC`)
  }
  const rows = stmt.all()
  return rows.map(row => ({
    id: row.id,
    jsonData: row.jsonData,
    timestamp: row.timestamp ?? null,
    version: row.version ?? null
  }))
}

/**
 * 从资源表按 id 列表读取
 * @param {object} db - Database 实例
 * @param {string} tableName - 表名
 * @param {string[]} ids - id 列表
 * @returns {Array<any>}
 */
function getResourcesByIds(db, tableName, ids) {
  if (!ids.length) return []
  const placeholders = ids.map(() => '?').join(',')
  const rows = db.prepare(`SELECT id, jsonData, timestamp, version FROM "${tableName}" WHERE id IN (${placeholders})`).all(...ids)
  return rows.map(row => {
    try {
      const parsed = JSON.parse(row.jsonData)
      return {
        id: row.id,
        ...parsed,
        timestamp: row.timestamp ?? undefined,
        version: row.version ?? undefined
      }
    } catch {
      return {
        id: row.id,
        timestamp: row.timestamp ?? undefined,
        version: row.version ?? undefined
      }
    }
  })
}

/**
 * 获取指定资源表的所有记录（解析后的对象数组）
 * @param {string} tableName - 表名（如 'games', 'videoFolder'）
 * @param {object} conditions - 查询条件
 * @returns {Promise<Array<any>>} 资源数组
 */
async function getTableResources(inputType, conditions) {
  var safeName = resolveTableName(inputType); if (!safeName) return [];
  var tableName = safeName;
  let db = null
  let operationFailed = false
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    db = new Database(dbPath)
    ensureResourceTablesExist(db)
    const rows = getResourcesFromJsonTable(db, tableName, conditions)
    const result = rows.map(row => {
      try {
        const parsed = JSON.parse(row.jsonData)
        return {
          id: row.id,
          ...parsed,
          timestamp: row.timestamp ?? undefined,
          version: row.version ?? undefined
        }
      } catch {
        return {
          id: row.id,
          timestamp: row.timestamp ?? undefined,
          version: row.version ?? undefined
        }
      }
    })
    return result
  } catch (err) {
    operationFailed = true
    console.error(`[SQLite] 获取表 ${tableName} 资源失败:`, err.message)
    throw err
  } finally {
    if (db) {
      try {
        db.close()
      } catch (closeErr) {
        if (!operationFailed) throw closeErr
      }
    }
  }
}

/**
 * 根据 ID 获取单个资源
 * @param {string} tableName - 表名
 * @param {string} resourceId - 资源 ID
 * @returns {Promise<Object|null>} 资源对象，不存在则返回 null
 */
async function getResourceById(inputType, resourceId) {
  var safeName = resolveTableName(inputType); if (!safeName) return null;
  var tableName = safeName;
  let db = null
  let operationFailed = false
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    db = new Database(dbPath)
    ensureResourceTablesExist(db)
    const row = db.prepare(`SELECT id, jsonData, timestamp, version FROM "${tableName}" WHERE id = ?`).get(resourceId)
    if (!row) return null
    try {
      const parsed = JSON.parse(row.jsonData)
      return {
        id: row.id,
        ...parsed,
        timestamp: row.timestamp ?? undefined,
        version: row.version ?? undefined
      }
    } catch {
      return {
        id: row.id,
        timestamp: row.timestamp ?? undefined,
        version: row.version ?? undefined
      }
    }
  } catch (err) {
    operationFailed = true
    console.error(`[SQLite] 获取资源失败:`, err.message)
    throw err
  } finally {
    if (db) {
      try {
        db.close()
      } catch (closeErr) {
        if (!operationFailed) throw closeErr
      }
    }
  }
}

/**
 * 获取所有表数据，供前端「数据库」页面展示
 * @returns {Promise<{ ok: boolean, tables?: Array<{ tableName: string, rows: Array<any> }>, message?: string }>}
 */
async function getAllTablesData() {
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)
    const tables = []

    ensureResourceTablesExist(db)

    for (const tableName of RESOURCE_TABLES) {
      tables.push({
        tableName,
        rows: getResourcesFromJsonTable(db, tableName)
      })
    }

    // ========== 创建 achievements 表（如果不存在）==========
    db.exec(`
      CREATE TABLE IF NOT EXISTS achievements (
        achievementId TEXT PRIMARY KEY,
        unlocked INTEGER DEFAULT 0,
        unlockTime TEXT
      )
    `)

    // 读取成就数据
    const selectAllAchievementsStmt = db.prepare('SELECT * FROM achievements ORDER BY achievementId')
    const achievementsRows = selectAllAchievementsStmt.all()
    tables.push({
      tableName: 'achievements',
      rows: achievementsRows.map(row => ({
        achievementId: row.achievementId,
        unlocked: row.unlocked === 1,
        unlockTime: row.unlockTime || null
      }))
    })

    // ========== 创建 settings 表（如果不存在，与资源表统一：id + jsonData + timestamp + version）==========
    db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        id TEXT PRIMARY KEY DEFAULT 'main',
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `    )

    // 读取设置数据
    const selectSettingsStmt = db.prepare('SELECT id, jsonData, timestamp, version FROM settings WHERE id = ?')
    const settingsRow = selectSettingsStmt.get('main')

    if (settingsRow) {
      tables.push({
        tableName: 'settings',
        rows: [{
          id: settingsRow.id,
          jsonData: settingsRow.jsonData,
          timestamp: settingsRow.timestamp || null,
          version: settingsRow.version || null
        }]
      })
    } else {
      tables.push({ tableName: 'settings', rows: [] })
    }

    // ========== 创建 user 表（如果不存在，与资源表统一：id + jsonData + timestamp + version）==========
    db.exec(`
      CREATE TABLE IF NOT EXISTS user (
        id TEXT PRIMARY KEY DEFAULT 'main',
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `    )

    // 读取用户数据
    const selectUserStmt = db.prepare('SELECT id, jsonData, timestamp, version FROM user WHERE id = ?')
    const userRow = selectUserStmt.get('main')

    if (userRow) {
      tables.push({
        tableName: 'user',
        rows: [{
          id: userRow.id,
          jsonData: userRow.jsonData,
          timestamp: userRow.timestamp || null,
          version: userRow.version || null
        }]
      })
    } else {
      tables.push({ tableName: 'user', rows: [] })
    }

    // ========== 创建 pages 表（如果不存在）==========
    db.exec(`
      CREATE TABLE IF NOT EXISTS pages (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        icon TEXT,
        addedDate TEXT,
        updatedDate TEXT
      )
    `)
    const selectPagesStmt = db.prepare('SELECT * FROM pages ORDER BY addedDate DESC')
    const pagesRows = selectPagesStmt.all()
    tables.push({
      tableName: 'pages',
      rows: pagesRows
    })

    // ========== 为每个页面创建独立的表 ==========
    // 默认页面列表（从页面配置中获取）
    const defaultPageIds = [
      'games',
      'software',
      'images',
      'single-image',
      'videos',
      'anime-series',
      'novels',
      'websites',
      'audio',
      'other',
      'test-game'
    ]

    // 获取所有已存在的页面ID（从pages表中）
    const existingPageIds = pagesRows.map(row => row.id).filter(Boolean)

    // 合并默认页面和已存在的页面ID
    const allPageIds = [...new Set([...defaultPageIds, ...existingPageIds])]

    // 为每个页面创建独立的表
    for (const pageId of allPageIds) {
      // Phase 13: 非法 pageId（含引号/大写/超长等）直接跳过，绝不进入 SQL 标识符
      const tableName = legacyPageIdToPageTableName(pageId)
      if (!tableName) {
        console.warn('[SQLite] 跳过非法 pageId（动态页面表加固）')
        continue
      }
      // 使用双引号包裹表名以确保SQL安全
      const quotedTableName = `"${tableName}"`

      // 创建页面表
      db.exec(`
        CREATE TABLE IF NOT EXISTS ${quotedTableName} (
          id TEXT PRIMARY KEY,
          resourceType TEXT NOT NULL,
          resourceId TEXT NOT NULL
        )
      `)

      // 创建索引以提高查询性能
      db.exec(`
        CREATE INDEX IF NOT EXISTS "idx_${tableName}_resource" ON ${quotedTableName}(resourceType, resourceId)
      `)

      // 查询页面表数据
      const selectPageStmt = db.prepare(`SELECT * FROM ${quotedTableName}`)
      const pageRows = selectPageStmt.all()
      tables.push({
        tableName: tableName,
        rows: pageRows
      })
    }

    db.close()

    // 返回所有表的数据
    return {
      ok: true,
      tables: tables
    }
  } catch (err) {
    return { ok: false, message: err.message }
  }
}

/**
 * 获取页面数据（从数据库读取）
 * @param {string} pageId - 页面ID
 * @returns {Promise<{ ok: boolean, data?: Array<any>, message?: string }>}
 */
async function getPageData(pageId) {
  // Phase 13: 动态页面表入口加固 —— 非法 pageId 直接拒绝，不进入 SQL 标识符
  const safePageTable = legacyPageIdToPageTableName(pageId)
  if (!safePageTable) {
    return { ok: false, code: 'INVALID_INPUT', message: '页面 ID 不合法' }
  }
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)

    const tableName = safePageTable
    const quotedTableName = `"${tableName}"`

    // 检查页面表是否存在
    const tableExistsStmt = db.prepare(`
      SELECT name FROM sqlite_master 
      WHERE type='table' AND name=?
    `)
    const tableExists = tableExistsStmt.get(tableName)

    if (!tableExists) {
      db.close()
      console.log(`[SQLite] 页面表 ${tableName} 不存在，返回空数组`)
      return { ok: true, data: [] }
    }

    // 从页面表读取资源ID列表
    const selectPageStmt = db.prepare(`SELECT * FROM ${quotedTableName}`)
    const pageResources = selectPageStmt.all()

    console.log(`[SQLite] 页面 ${pageId} 的索引记录数: ${pageResources.length}`)

    if (pageResources.length === 0) {
      db.close()
      console.log(`[SQLite] 页面 ${pageId} 没有资源索引，返回空数组`)
      return { ok: true, data: [] }
    }

    // 按资源类型分组（兼容 SQLite 列名小写：resourcetype, resourceid）
    const resourcesByType = {}
    for (const resource of pageResources) {
      const resourceType = resource.resourceType ?? resource.resourcetype
      const resourceId = resource.resourceId ?? resource.resourceid
      if (!resourceType || !resourceId) continue
      const tableName = mapResourceTypeToTableName(resourceType); if (!tableName) continue; //
      if (!resourcesByType[tableName]) {
        resourcesByType[tableName] = []
      }
      resourcesByType[tableName].push(resourceId)
    }

    // 从各个资源表中查询数据（id + jsonData 格式）
    ensureResourceTablesExist(db)
    const allResources = []
    for (const [tableName, resourceIds] of Object.entries(resourcesByType)) {
      if (resourceIds.length === 0) continue
      const resources = getResourcesByIds(db, tableName, resourceIds)
      allResources.push(...resources)
    }

    // 按照页面表中的顺序排序（保持原始顺序）
    const resourceMap = new Map(allResources.map(r => [r.id, r]))
    const orderedResources = pageResources
      .map(pr => resourceMap.get(pr.resourceId))
      .filter(Boolean)

    console.log(`[SQLite] getPageData 完成: pageId=${pageId}, 返回 ${orderedResources.length} 条`)
    db.close()

    return {
      ok: true,
      data: orderedResources
    }
  } catch (err) {
    console.error(`[SQLite] 获取页面 ${pageId} 数据失败:`, err.message, err.stack)
    return { ok: false, message: err.message }
  }
}

function notifyResourceTagsCommitted(onTagsCommitted) {
  if (typeof onTagsCommitted !== 'function') return
  try { onTagsCommitted() } catch (_) { /* the database commit already succeeded */ }
}

/**
 * 保存资源到对应的资源表（id + jsonData 格式）
 * @param {string} resourceType - 资源类型（表名）
 * @param {any} resource - 资源数据
 * @param {() => void} [onTagsCommitted] - 在资源与 Tag 索引事务提交后调用
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function saveResourceToTable(resourceType, resource, onTagsCommitted) {
  let db = null
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    db = new Database(dbPath)

    if (!resource || !resource.id) {
      return { ok: false, code: 'INVALID_INPUT', message: '资源缺少 id 字段' }
    }

    // settings / user 与资源表统一结构 (id, jsonData, timestamp, version)
    // Phase 12: 该分支保持原有语义，完全不经过收藏继承 helper
    if (resourceType === 'settings' || resourceType === 'user') {
      db.exec(`
        CREATE TABLE IF NOT EXISTS "${resourceType}" (
          id TEXT PRIMARY KEY DEFAULT 'main',
          jsonData TEXT NOT NULL,
          timestamp TEXT,
          version TEXT
        )
      `)
      const jsonToStore = (typeof resource.jsonData === 'string')
        ? resource.jsonData
        : JSON.stringify(resource)
      const timestamp = resource.timestamp != null ? resource.timestamp : new Date().toISOString()
      const version = resource.version != null ? resource.version : null
      const insertStmt = db.prepare(`INSERT OR REPLACE INTO "${resourceType}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
      insertStmt.run(resource.id, jsonToStore, timestamp, version)
      return { ok: true }
    }

    const safeTableName = resolveTableName(resourceType)
    if (!safeTableName) {
      return { ok: false, code: 'INVALID_INPUT', message: 'invalid resourceType' }
    }
    ensureResourceTablesExist(db)

    const requestedIdentity = canonicalResourceIdentity(resourceType)
    if (!requestedIdentity) {
      return { ok: false, code: 'INVALID_INPUT', message: 'invalid resourceType' }
    }

    // Phase 12: "读取既有 isFavorite + 载荷规范化 + 写入"必须原子完成。
    // IMMEDIATE 写事务在 SELECT 前取得写保留锁，其他连接（含 favorite-set）
    // 在提交/回滚前无法写库 —— 禁止以"同一连接"或广播替代该原子性。
    const run = db.transaction(() => {
      const norm = normalizeResourcePayloadForSave(db, safeTableName, resource, requestedIdentity)
      if (!norm.ok) {
        const e = new Error(norm.code)
        e.bizCode = norm.code
        throw e
      }
      db.prepare(`INSERT OR REPLACE INTO "${safeTableName}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
        .run(resource.id, norm.jsonToStore, norm.timestamp, norm.version)

      // Phase 17: Tag 索引使用真实持久化载荷中的 identity 和 tags
      if (tagIndexTableExists(db)) {
        let persistedTags = []
        try {
          const p = JSON.parse(norm.jsonToStore)
          if (p && typeof p === 'object' && !Array.isArray(p)) {
            persistedTags = Array.isArray(p.tags) ? p.tags : []
          }
        } catch (_) { /* malformed — skip tag sync */ }
        syncEntityTagsTx(db, {
          entityKind: 'resource',
          resourceType: requestedIdentity,
          resourceId: resource.id,
          tags: persistedTags,
        })
      }
    })
    run.immediate()
    notifyResourceTagsCommitted(onTagsCommitted)

    return { ok: true }
  } catch (err) {
    console.error(`[SQLite] 保存资源到 ${resourceType} 表失败:`, err && err.message)
    return mapSaveError(err)
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* 关闭失败不掩盖主结果 */ }
  }
}

/**
 * 在页面表中添加资源索引
 * @param {string} pageId - 页面ID
 * @param {string} resourceType - 资源类型
 * @param {string} resourceId - 资源ID
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function addResourceToPage(pageId, resourceType, resourceId) {
  // Phase 13: 动态页面表入口加固 —— 非法 pageId 直接拒绝，不进入 SQL 标识符
  const safePageTable = legacyPageIdToPageTableName(pageId)
  if (!safePageTable) {
    return { ok: false, code: 'INVALID_INPUT', message: '页面 ID 不合法' }
  }
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)

    const tableName = safePageTable
    const quotedTableName = `"${tableName}"`

    // 确保页面表存在
    db.exec(`
      CREATE TABLE IF NOT EXISTS ${quotedTableName} (
        id TEXT PRIMARY KEY,
        resourceType TEXT NOT NULL,
        resourceId TEXT NOT NULL
      )
    `)

    // 检查是否已存在
    const checkStmt = db.prepare(`
      SELECT id FROM ${quotedTableName} 
      WHERE resourceType = ? AND resourceId = ?
    `)
    const existing = checkStmt.get(resourceType, resourceId)

    if (!existing) {
      // 生成唯一ID
      const id = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`

      // 插入新记录
      const insertStmt = db.prepare(`
        INSERT INTO ${quotedTableName} (id, resourceType, resourceId) 
        VALUES (?, ?, ?)
      `)
      insertStmt.run(id, resourceType, resourceId)
    }

    db.close()
    return { ok: true }
  } catch (err) {
    console.error(`[SQLite] 添加资源到页面 ${pageId} 失败:`, err.message)
    return { ok: false, message: err.message }
  }
}

/**
 * 将 resourceType 映射到数据库表名
 * @param {string} resourceType - 资源类型（如 'game', 'audio'）
 * @returns {string} 数据库表名（如 'games', 'audio'）
 */
function mapResourceTypeToTableName(resourceType) {
  return resolveTableName(resourceType);
}


/**
 * 保存页面资源（批量操作：保存所有资源到资源表，并更新页面索引）
 * @param {string} pageId - 页面ID
 * @param {Array<any>} resources - 资源数组
 * @param {() => void} [onTagsCommitted] - 在资源、Tag 索引与页面索引事务提交后调用
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function savePageResources(pageId, resources, onTagsCommitted) {
  // Phase 13: 动态页面表入口加固 —— 非法 pageId 直接拒绝，不进入 SQL 标识符
  const safePageTable = legacyPageIdToPageTableName(pageId)
  if (!safePageTable) {
    return { ok: false, code: 'INVALID_INPUT', message: '页面 ID 不合法' }
  }
  let db = null
  try {
    if (!resources || !Array.isArray(resources)) {
      return { ok: false, message: '未收到任何资源数据' }
    }
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    db = new Database(dbPath)
    ensureResourceTablesExist(db)

    // 页面ID到资源类型的映射（用于推断资源类型）
    const pageIdToResourceType = {
      'games': 'game',
      'software': 'software',
      'images': 'manga',
      'single-image': 'singleImage',
      'videos': 'video',
      'anime-series': 'videoFolder',
      'novels': 'novel',
      'websites': 'website',
      'audio': 'audio',
      'other': 'other'
    }

    // 实际写入的资源数量（用于检测“全部被跳过”的情况）
    let insertedCount = 0
    // 开始事务
    const transaction = db.transaction(() => {
      // 存储每个资源对应的数据库表名（用于后续插入页面索引）
      const resourceTableMap = new Map()

      // 1. 保存所有资源到对应的资源表（如果有资源的话）
      if (resources.length > 0) {
        for (const resource of resources) {
          console.log(`[SQLite] 处理资源，resource:`, resource)
          
          if (!resource.id) {
            console.warn(`[SQLite] 资源缺少 id 字段，跳过保存:`, resource)
            continue
          }

          // 从资源数据中获取资源类型
          let resourceType = resource.resourceType || resource.resource_type

          console.log(`[SQLite] 资源原始类型 - resourceType: ${resourceType}, resource.resourceType: ${resource.resourceType}, resource.resource_type: ${resource.resource_type}`)

          // 如果资源类型不存在，尝试从页面ID推断
          if (!resourceType) {
            resourceType = pageIdToResourceType[pageId] || pageId
            console.log(`[SQLite] 从页面ID推断资源类型: ${pageId} -> ${resourceType}`)
          }

          // 映射到数据库表名
          const tableName = mapResourceTypeToTableName(resourceType); if (!tableName) { console.warn("skip invalid"); continue; }
          console.log(`[SQLite] 保存资源到表 ${tableName}, resourceType: ${resourceType}, id: ${resource.id}`)

          // Phase 12: 请求身份使用整页保存的真实推断结果（不得只依赖 audio 表默认）
          const requestedIdentity = canonicalResourceIdentity(resourceType)
          if (!requestedIdentity) { console.warn("skip unknown identity"); continue; }

          // 保存映射关系
          resourceTableMap.set(resource.id, tableName)

          // Phase 12: 在同一 IMMEDIATE 写事务内继承数据库权威 isFavorite；
          // helper 失败抛错 → 整个事务回滚（页面索引与其他资源不被部分修改）
          const norm = normalizeResourcePayloadForSave(db, tableName, resource, requestedIdentity)
          if (!norm.ok) {
            const e = new Error(norm.code)
            e.bizCode = norm.code
            throw e
          }
          const insertStmt = db.prepare(`INSERT OR REPLACE INTO "${tableName}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
          insertStmt.run(resource.id, norm.jsonToStore, norm.timestamp, norm.version)
          insertedCount++
          // Phase 17: Tag 索引同步（从真实持久化载荷解析）
          if (tagIndexTableExists(db)) {
            let persistedTags = []
            try {
              const p = JSON.parse(norm.jsonToStore)
              if (p && typeof p === 'object' && !Array.isArray(p)) {
                persistedTags = Array.isArray(p.tags) ? p.tags : []
              }
            } catch (_) { /* malformed */ }
            syncEntityTagsTx(db, { entityKind: 'resource', resourceType: requestedIdentity, resourceId: resource.id, tags: persistedTags })
          }
          console.log(`[SQLite] 资源保存成功，insertedCount 现在为: ${insertedCount}`)
        }
      }

      // 2. 清空页面表（表名已在函数入口经 legacyPageIdToPageTableName 白名单校验）
      const tableName = safePageTable
      const quotedTableName = `"${tableName}"`

      // 确保页面表存在
      db.exec(`
        CREATE TABLE IF NOT EXISTS ${quotedTableName} (
          id TEXT PRIMARY KEY,
          resourceType TEXT NOT NULL,
          resourceId TEXT NOT NULL
        )
      `)

      // 清空页面表
      db.exec(`DELETE FROM ${quotedTableName}`)

      // 3. 重新插入页面索引（使用之前保存的映射关系，如果有资源的话）
      if (resources.length > 0) {
        for (let i = 0; i < resources.length; i++) {
          const resource = resources[i]
          if (!resource.id) {
            console.warn(`[SQLite] 资源缺少 id 字段，跳过页面索引:`, resource)
            continue
          }

          // 从映射中获取数据库表名
          const dbTableName = resourceTableMap.get(resource.id)
          if (!dbTableName) {
            console.warn(`[SQLite] 资源 ${resource.id} 没有对应的表名映射，跳过页面索引`)
            continue
          }

          const resourceId = resource.id

          // 生成唯一ID
          const id = `${Date.now()}_${i}_${Math.random().toString(36).substr(2, 9)}`

          console.log(`[SQLite] 添加页面索引: ${quotedTableName}, resourceType: ${dbTableName}, resourceId: ${resourceId}`)

          // 插入页面索引
          const insertPageStmt = db.prepare(`
            INSERT INTO ${quotedTableName} (id, resourceType, resourceId) 
            VALUES (?, ?, ?)
          `)
          insertPageStmt.run(id, dbTableName, resourceId)
        }
      }

      console.log(`[SQLite] 页面 ${pageId} 资源保存完成，共 ${resources.length} 条记录`)
    })

    // Phase 12: IMMEDIATE 模式 —— 收藏继承 SELECT、资源写入、页面索引重建
    // 全部处于同一写事务、同一连接内，事务开始即持写保留锁
    transaction.immediate()
    notifyResourceTagsCommitted(onTagsCommitted)

    // 允许空数组的情况（清空页面）
    if (resources.length === 0) {
      return { ok: true }
    }
    if (insertedCount === 0) {
      return { ok: false, message: '所有资源均被跳过，未写入任何数据（请检查资源 id、resourceType 及表结构）' }
    }
    return { ok: true }
  } catch (err) {
    console.error(`[SQLite] 保存页面 ${pageId} 资源失败:`, err && err.message)
    return mapSaveError(err)
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* 关闭失败不掩盖主结果 */ }
  }
}

/**
 * Phase 16: 可信页面表枚举。
 * 来源：系统分类 + validateCategoryId 通过的 custom-* 分类 + sqlite_master 复核。
 * 不使用 LIKE '%_page' 通配扫描。
 */
function enumerateTrustedPageTableNames(db) {
  const tables = new Set()
  for (const sysId of SYSTEM_CATEGORY_IDS) {
    const pt = legacyPageIdToPageTableName(sysId)
    if (pt) tables.add(pt)
  }
  try {
    // categories table may not exist before migration 004
    const catExists = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='categories'"
    ).get()
    if (catExists) {
      const rows = db.prepare('SELECT id FROM categories').all()
      for (const r of rows) {
        if (!validateCategoryId(r.id)) continue
        const pt = legacyPageIdToPageTableName(r.id)
        if (pt) tables.add(pt)
      }
    }
  } catch (_) { /* categories table may not exist before migration */ }
  const existing = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name)
  )
  return [...tables].filter(t => existing.has(t))
}

/**
 * Phase 16: 在已有 db 事务内创建资源行。
 * 复用 normalizeResourcePayloadForSave，使用 getSaveData() 兼容的完整默认结构。
 * storageBinding 必须是 { version:1, stableId, identitySource, identityReliable,
 *   relativePath, entryKind, originalDriveLetter, volumeLabelHint, createdAt, updatedAt }。
 */
function createResourceRowTx(db, payload) {
  const { tableName, resourceType, resourceId, name, resourcePath, storageBinding, tags } = payload
  if (!tableName || !RESOURCE_TABLE_SET.has(tableName)) throw bizError('INVALID_INPUT')

  const requestedIdentity = canonicalResourceIdentity(resourceType)
  if (!requestedIdentity) throw bizError('INVALID_RESOURCE_TYPE')
  if (identityToTableName(requestedIdentity) !== tableName) throw bizError('INVALID_RESOURCE_TYPE')

  const now = new Date().toISOString()

  // Build complete resource object matching getSaveData() shape
  let resource
  if (resourceType === 'video' || requestedIdentity === 'video') {
    resource = {
      id: resourceId, resourceType: 'video', name: name || '',
      description: '', series: '',
      tags: Array.isArray(tags) ? [...tags] : [],
      actors: [],
      resourcePath: resourcePath || '',  // plain string — not { value: ... }
      thumbnail: '', duration: 0, visitedSessions: [],
      addedDate: now, rating: 0, comment: '',
      isFavorite: false, storageBinding: storageBinding || null, parentFolderId: null,
    }
  } else if (resourceType === 'singleImage' || requestedIdentity === 'singleImage') {
    resource = {
      id: resourceId, resourceType: 'singleImage', name: name || '',
      description: '', author: '',
      tags: Array.isArray(tags) ? [...tags] : [],
      resourcePath: resourcePath || '',
      visitedSessions: [],
      addedDate: now, rating: 0, comment: '',
      isFavorite: false, storageBinding: storageBinding || null, parentFolderId: null,
    }
  } else if (resourceType === 'audio' || requestedIdentity === 'audio') {
    resource = {
      id: resourceId, resourceType: 'audio', name: name || '',
      description: '', artist: '',
      tags: Array.isArray(tags) ? [...tags] : [],
      actors: [],
      resourcePath: resourcePath || '',
      coverPath: '', duration: 0, visitedSessions: [],
      addedDate: now, rating: 0, comment: '',
      isFavorite: false, storageBinding: storageBinding || null, parentFolderId: null,
    }
  } else {
    // other
    resource = {
      id: resourceId, resourceType: 'other', name: name || '',
      description: '', category: '',
      tags: Array.isArray(tags) ? [...tags] : [],
      resourcePath: resourcePath || '',
      coverPath: '', folderSize: 0, visitedSessions: [],
      addedDate: now, rating: 0, comment: '',
      isFavorite: false, storageBinding: storageBinding || null, parentFolderId: null,
    }
  }

  const norm = normalizeResourcePayloadForSave(db, tableName, resource, requestedIdentity)
  if (!norm.ok) throw bizError(norm.code)

  db.prepare(
    `INSERT INTO "${tableName}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`
  ).run(resourceId, norm.jsonToStore, norm.timestamp, norm.version)

  // Phase 17: Tag 索引同步（从真实持久化载荷解析）
  if (tagIndexTableExists(db)) {
    let persistedTags = []
    try {
      const p = JSON.parse(norm.jsonToStore)
      if (p && typeof p === 'object' && !Array.isArray(p)) {
        persistedTags = Array.isArray(p.tags) ? p.tags : []
      }
    } catch (_) { /* malformed */ }
    syncEntityTagsTx(db, {
      entityKind: 'resource',
      resourceType: requestedIdentity,
      resourceId,
      tags: persistedTags,
    })
  }
}

const PUBLIC_DELETE_ERROR_CODES = new Set([
  'INVALID_RESOURCE_TYPE', 'RESOURCE_NOT_FOUND', 'RESOURCE_TYPE_MISMATCH', 'DATABASE_ERROR', 'DATABASE_BUSY',
])

function mapDeleteError(err) {
  if (err && err.bizCode && PUBLIC_DELETE_ERROR_CODES.has(err.bizCode)) {
    return { ok: false, code: err.bizCode, message: '删除失败，请稍后重试' }
  }
  return { ok: false, code: 'DATABASE_ERROR', message: '删除失败，请稍后重试' }
}

/**
 * Phase 16: 原子删除——在同一 IMMEDIATE 事务中：
 *   (a) 读取真实 canonicalIdentity
 *   (b) 删除资源行
 *   (c) 删除页面索引（按 resourceType + resourceId）
 *   (d) 调用 repairGroupAfterResourceDeletionTx
 * 任一步失败全部回滚。
 *
 * @param {string} inputType
 * @param {string} resourceId
 * @param {() => void} [onTagsCommitted] - 在资源、Tag 索引与页面索引事务提交后调用
 * @returns {Promise<{ ok: boolean, code?: string, message?: string }>}
 */
async function deleteResourceFromTable(inputType, resourceId, onTagsCommitted) {
  const tableName = resolveTableName(inputType)
  if (!tableName) return { ok: false, code: 'INVALID_RESOURCE_TYPE', message: '无效的资源类型' }

  const Database = require('better-sqlite3')
  let db
  try { db = new Database(getDatabasePath()) }
  catch (err) { return { ok: false, code: 'DATABASE_ERROR', message: '删除失败，请稍后重试' } }

  try {
    const apply = db.transaction(() => {
      // (a) Read real canonicalIdentity from the row
      const row = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(resourceId)
      if (!row) throw bizError('RESOURCE_NOT_FOUND')

      let jsonData
      try { jsonData = JSON.parse(row.jsonData) }
      catch (_) { throw bizError('DATABASE_ERROR') }

      // Resolve canonical identity:
      // - If resourceType is truly missing (undefined/null/empty string): use table legacy default
      // - If resourceType exists but is unknown/invalid: reject
      const rawResourceType = jsonData.resourceType
      let canonicalIdentity
      if (rawResourceType === undefined || rawResourceType === null || rawResourceType === '') {
        // Old data truly missing resourceType → fallback
        canonicalIdentity = canonicalResourceIdentity(TABLE_LEGACY_DEFAULT_TYPE[tableName])
      } else {
        // resourceType field is present — must be valid
        canonicalIdentity = canonicalResourceIdentity(rawResourceType)
        if (!canonicalIdentity) throw bizError('INVALID_RESOURCE_TYPE')
      }
      if (!canonicalIdentity) throw bizError('INVALID_RESOURCE_TYPE')
      if (identityToTableName(canonicalIdentity) !== tableName) throw bizError('RESOURCE_TYPE_MISMATCH')

      // (b) Delete the resource row
      db.prepare(`DELETE FROM "${tableName}" WHERE id = ?`).run(resourceId)

      // (c) Delete page indices — trusted enumeration
      const ptNames = enumerateTrustedPageTableNames(db)
      for (const pt of ptNames) {
        db.prepare(`DELETE FROM "${pt}" WHERE resourceType = ? AND resourceId = ?`)
          .run(canonicalIdentity, resourceId)
      }

      // (d) Phase 17: 清除 Tag 索引
      if (tagIndexTableExists(db)) {
        deleteEntityTagsTx(db, { entityKind: 'resource', resourceType: canonicalIdentity, resourceId })
      }

      // (e) Repair media groups in same transaction
      const mgRepo = require('./media-group-repository')
      mgRepo.repairGroupAfterResourceDeletionTx(db, canonicalIdentity, resourceId)
    })
    apply.immediate()
    notifyResourceTagsCommitted(onTagsCommitted)

    return { ok: true }
  } catch (err) {
    return mapDeleteError(err)
  } finally {
    try { if (db && db.open) db.close() } catch (_) {}
  }
}

/**
 * Phase 16: Transaction helper variant of deleteResourceFromTable.
 * Receives caller's db connection. Caller wraps in transaction.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {string} inputType
 * @param {string} resourceId
 */
function deleteResourceFromTableTx(db, inputType, resourceId) {
  const tableName = resolveTableName(inputType)
  if (!tableName) throw bizError('INVALID_RESOURCE_TYPE')

  const row = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(resourceId)
  if (!row) throw bizError('RESOURCE_NOT_FOUND')

  let jsonData
  try { jsonData = JSON.parse(row.jsonData) }
  catch (_) { throw bizError('DATABASE_ERROR') }

  // Resolve canonical identity: only use legacy default when resourceType is truly missing
  const rawResourceType = jsonData.resourceType
  let canonicalIdentity
  if (rawResourceType === undefined || rawResourceType === null || rawResourceType === '') {
    canonicalIdentity = canonicalResourceIdentity(TABLE_LEGACY_DEFAULT_TYPE[tableName])
  } else {
    canonicalIdentity = canonicalResourceIdentity(rawResourceType)
    if (!canonicalIdentity) throw bizError('INVALID_RESOURCE_TYPE')
  }
  if (!canonicalIdentity) throw bizError('INVALID_RESOURCE_TYPE')
  if (identityToTableName(canonicalIdentity) !== tableName) throw bizError('RESOURCE_TYPE_MISMATCH')

  db.prepare(`DELETE FROM "${tableName}" WHERE id = ?`).run(resourceId)

  const ptNames = enumerateTrustedPageTableNames(db)
  for (const pt of ptNames) {
    db.prepare(`DELETE FROM "${pt}" WHERE resourceType = ? AND resourceId = ?`)
      .run(canonicalIdentity, resourceId)
  }

  // Phase 17: 清除 Tag 索引
  if (tagIndexTableExists(db)) {
    deleteEntityTagsTx(db, { entityKind: 'resource', resourceType: canonicalIdentity, resourceId })
  }

  const mgRepo = require('./media-group-repository')
  mgRepo.repairGroupAfterResourceDeletionTx(db, canonicalIdentity, resourceId)
}

/**
 * 从 JSON 文件迁移成就数据到 SQLite
 * @param {string} [customSaveDataPath] - 自定义存档文件夹路径（可选，用于从指定文件夹迁移）
 * @returns {Promise<{ ok: boolean, message?: string, migratedCount?: number }>}
 */
async function migrateAchievementsFromJson(customSaveDataPath) {
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)

    // 确保 achievements 表存在
    db.exec(`
      CREATE TABLE IF NOT EXISTS achievements (
        achievementId TEXT PRIMARY KEY,
        unlocked INTEGER DEFAULT 0,
        unlockTime TEXT
      )
    `)

    // 清空现有数据（覆盖模式）
    db.exec('DELETE FROM achievements')

    // 读取 JSON 文件（优先使用自定义路径）
    const saveDataDir = customSaveDataPath || getSaveDataDirectory()
    const achievementsJsonPath = path.join(saveDataDir, 'Settings', 'achievements.json')

    if (!fs.existsSync(achievementsJsonPath)) {
      db.close()
      return { ok: false, message: '未找到成就 JSON 文件' }
    }

    console.log('[SQLite] 开始从 JSON 迁移成就数据...')
    const achievementsData = JSON.parse(fs.readFileSync(achievementsJsonPath, 'utf8'))

    if (!achievementsData || !achievementsData.achievements) {
      db.close()
      return { ok: false, message: 'JSON 文件格式不正确' }
    }

    const unlockedAchievements = achievementsData.achievements.unlockedAchievements || {}
    // 使用 lastCheckTime 作为已解锁成就的解锁时间参考（如果没有更精确的时间）
    const lastCheckTime = achievementsData.achievements.lastCheckTime || achievementsData.timestamp || new Date().toISOString()

    // 插入成就数据
    const insertAchievementStmt = db.prepare(`
      INSERT OR REPLACE INTO achievements (achievementId, unlocked, unlockTime)
      VALUES (?, ?, ?)
    `)

    let migratedCount = 0
    for (const [achievementId, unlocked] of Object.entries(unlockedAchievements)) {
      // 跳过无效的键（如 "[object Object]"）
      if (achievementId && achievementId !== '[object Object]') {
        // 如果成就已解锁，使用 lastCheckTime 作为解锁时间；如果未解锁，unlockTime 为 null
        const unlockTime = unlocked ? lastCheckTime : null
        insertAchievementStmt.run(achievementId, unlocked ? 1 : 0, unlockTime)
        migratedCount++
      }
    }

    db.close()
    console.log(`[SQLite] 成就数据迁移完成，共迁移 ${migratedCount} 个成就`)
    return { ok: true, migratedCount }
  } catch (error) {
    console.error('[SQLite] 迁移成就数据失败:', error)
    return { ok: false, message: error.message }
  }
}

/**
 * 从 JSON 文件迁移设置数据到 SQLite
 * @param {string} [customSaveDataPath] - 自定义存档文件夹路径（可选，用于从指定文件夹迁移）
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function migrateSettingsFromJson(customSaveDataPath) {
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)

    // 确保 settings 表存在（与资源表统一：id + jsonData + timestamp + version）
    db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        id TEXT PRIMARY KEY DEFAULT 'main',
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `    )

    // 读取 JSON 文件（优先使用自定义路径）
    const saveDataDir = customSaveDataPath || getSaveDataDirectory()
    const settingsJsonPath = path.join(saveDataDir, 'Settings', 'settings.json')

    if (!fs.existsSync(settingsJsonPath)) {
      db.close()
      return { ok: false, message: '未找到设置 JSON 文件' }
    }

    console.log('[SQLite] 开始从 JSON 迁移设置数据...')
    const settingsData = JSON.parse(fs.readFileSync(settingsJsonPath, 'utf8'))

    if (!settingsData || !settingsData.settings) {
      db.close()
      return { ok: false, message: 'JSON 文件格式不正确' }
    }

    const insertSettingsStmt = db.prepare(`
      INSERT OR REPLACE INTO settings (id, jsonData, timestamp, version)
      VALUES (?, ?, ?, ?)
    `)
    insertSettingsStmt.run(
      'main',
      JSON.stringify(settingsData.settings),
      settingsData.timestamp || new Date().toISOString(),
      settingsData.version || '0.0.0'
    )

    db.close()
    console.log('[SQLite] 设置数据迁移完成')
    return { ok: true }
  } catch (error) {
    console.error('[SQLite] 迁移设置数据失败:', error)
    return { ok: false, message: error.message }
  }
}

/**
 * 从 SQLite 读取设置数据
 * @returns {Promise<{ ok: boolean, code?: 'SETTINGS_NOT_FOUND', settings?: any, timestamp?: string, version?: string, message?: string }>}
 */
async function getSettingsFromSqlite() {
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)

    // 确保 settings 表存在（与资源表统一：id + jsonData + timestamp + version）
    db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        id TEXT PRIMARY KEY DEFAULT 'main',
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `    )

    const selectStmt = db.prepare('SELECT id, jsonData, timestamp, version FROM settings WHERE id = ?')
    const row = selectStmt.get('main')

    db.close()

    if (!row) {
      return { ok: false, code: 'SETTINGS_NOT_FOUND', message: 'SQLite 中未找到设置数据' }
    }

    let settings = null
    try {
      settings = row.jsonData ? JSON.parse(row.jsonData) : null
    } catch (e) {
      console.warn('[SQLite] 解析 settings jsonData 失败:', e)
      return { ok: false, message: '解析设置数据失败' }
    }

    return {
      ok: true,
      settings: settings,
      timestamp: row.timestamp || null,
      version: row.version || null
    }
  } catch (error) {
    console.error('[SQLite] 读取设置数据失败:', error)
    return { ok: false, message: error.message }
  }
}

/**
 * 保存设置数据到 SQLite
 * @param {any} settings - 设置对象
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function saveSettingsToSqlite(settings) {
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)

    // 确保 settings 表存在（与资源表统一：id + jsonData + timestamp + version）
    db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        id TEXT PRIMARY KEY DEFAULT 'main',
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `    )

    let version = '0.6.8'
    try {
      const packageJson = require('../../package.json')
      version = packageJson.version || version
    } catch (e) {
      console.warn('[SQLite] 无法读取版本号，使用默认值')
    }

    const insertStmt = db.prepare(`
      INSERT OR REPLACE INTO settings (id, jsonData, timestamp, version)
      VALUES (?, ?, ?, ?)
    `)
    insertStmt.run(
      'main',
      JSON.stringify(settings),
      new Date().toISOString(),
      version
    )

    db.close()
    console.log('[SQLite] 设置数据保存成功')
    return { ok: true }
  } catch (error) {
    console.error('[SQLite] 保存设置数据失败:', error)
    return { ok: false, message: error.message }
  }
}

/**
 * 从 JSON 文件迁移用户数据到 SQLite
 * @param {string} [customSaveDataPath] - 自定义存档文件夹路径（可选，用于从指定文件夹迁移）
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function migrateUserFromJson(customSaveDataPath) {
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)

    // 确保 user 表存在（与资源表统一：id + jsonData + timestamp + version）
    db.exec(`
      CREATE TABLE IF NOT EXISTS user (
        id TEXT PRIMARY KEY DEFAULT 'main',
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `    )

    const saveDataDir = customSaveDataPath || getSaveDataDirectory()
    const userJsonPath = path.join(saveDataDir, 'Settings', 'user.json')

    if (!fs.existsSync(userJsonPath)) {
      db.close()
      return { ok: false, message: '未找到用户 JSON 文件' }
    }

    console.log('[SQLite] 开始从 JSON 迁移用户数据...')
    const userData = JSON.parse(fs.readFileSync(userJsonPath, 'utf8'))

    if (!userData || !userData.user) {
      db.close()
      return { ok: false, message: 'JSON 文件格式不正确' }
    }

    const insertUserStmt = db.prepare(`
      INSERT OR REPLACE INTO user (id, jsonData, timestamp, version)
      VALUES (?, ?, ?, ?)
    `)
    insertUserStmt.run(
      'main',
      JSON.stringify(userData.user),
      userData.timestamp || new Date().toISOString(),
      userData.version || '0.0.0'
    )

    db.close()
    console.log('[SQLite] 用户数据迁移完成')
    return { ok: true }
  } catch (error) {
    console.error('[SQLite] 迁移用户数据失败:', error)
    return { ok: false, message: error.message }
  }
}

/**
 * 从 SQLite 读取用户数据
 * @returns {Promise<{ ok: true, user: any, timestamp: string | null, version: string | null } | { ok: false, code: 'USER_NOT_FOUND' | 'USER_DATA_INVALID' | 'DATABASE_ERROR', message: string }>}
 */
async function getUserFromSqlite() {
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)

    // 确保 user 表存在（与资源表统一：id + jsonData + timestamp + version）
    db.exec(`
      CREATE TABLE IF NOT EXISTS user (
        id TEXT PRIMARY KEY DEFAULT 'main',
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `    )

    const selectStmt = db.prepare('SELECT id, jsonData, timestamp, version FROM user WHERE id = ?')
    const row = selectStmt.get('main')

    db.close()

    if (!row) {
      return { ok: false, code: 'USER_NOT_FOUND', message: 'SQLite 中未找到用户数据' }
    }

    let user = null
    try {
      user = row.jsonData ? JSON.parse(row.jsonData) : null
    } catch (e) {
      console.warn('[SQLite] 解析 user jsonData 失败:', e)
      return { ok: false, code: 'USER_DATA_INVALID', message: '解析用户数据失败' }
    }

    if (typeof user !== 'object' || user === null || Array.isArray(user)) {
      return { ok: false, code: 'USER_DATA_INVALID', message: '用户数据格式无效' }
    }

    return {
      ok: true,
      user: user,
      timestamp: row.timestamp || null,
      version: row.version || null
    }
  } catch (error) {
    console.error('[SQLite] 读取用户数据失败:', error)
    return { ok: false, code: 'DATABASE_ERROR', message: '读取用户资料失败' }
  }
}

/**
 * 保存用户数据到 SQLite
 * @param {any} user - 用户对象
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function saveUserToSqlite(user) {
  try {
    const Database = require('better-sqlite3')
    const dbPath = getDatabasePath()
    const db = new Database(dbPath)

    // 确保 user 表存在（与资源表统一：id + jsonData + timestamp + version）
    db.exec(`
      CREATE TABLE IF NOT EXISTS user (
        id TEXT PRIMARY KEY DEFAULT 'main',
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `    )

    let version = '0.6.8'
    try {
      const packageJson = require('../../package.json')
      version = packageJson.version || version
    } catch (e) {
      console.warn('[SQLite] 无法读取版本号，使用默认值')
    }

    const insertStmt = db.prepare(`
      INSERT OR REPLACE INTO user (id, jsonData, timestamp, version)
      VALUES (?, ?, ?, ?)
    `)
    insertStmt.run(
      'main',
      JSON.stringify(user),
      new Date().toISOString(),
      version
    )

    db.close()
    console.log('[SQLite] 用户数据保存成功')
    return { ok: true }
  } catch (error) {
    console.error('[SQLite] 保存用户数据失败:', error)
    return { ok: false, message: error.message }
  }
}

/**
 * Phase 12 前置修复：应用启动第 0 步 —— 打开数据库并执行待办迁移。
 *
 * 永不 reject：所有失败路径折叠为结构化 { ok: false }。
 * runMigrations 的四种结构化结果（ok:true / CONFIG_ERROR / BACKUP_FAILED / MIGRATION_FAILED）
 * 原样透传；wrapper 仅补两类自有错误码：
 *  - DB_OPEN_FAILED：数据库文件打开失败
 *  - DATABASE_INITIALIZATION_FAILED：runMigrations 之外的意外异常（如读取 PRAGMA 抛错）
 * 两者 message 为固定文案，不含路径、堆栈或驱动内部信息。
 *
 * @param {object} [options] 仅供测试：{ dbFactory?: () => Database, migrations?, backupDir? }
 * @returns {Promise<object>} main.js 消费的结构化结果
 */
async function initializeDatabase(options = {}) {
  let db = null
  try {
    const Database = require('better-sqlite3')
    db = options.dbFactory ? options.dbFactory() : new Database(getDatabasePath())
  } catch (err) {
    console.error('[SQLite] 打开数据库失败:', err && err.message)
    return {
      ok: false,
      code: 'DB_OPEN_FAILED',
      message: '无法打开数据库文件，请检查磁盘空间与文件权限后重试',
      fromVersion: null,
      failedVersion: null,
      appliedMigrations: [],
      backupPath: null,
    }
  }
  try {
    const { runMigrations } = require('./migrations/migration-runner')
    // 原样透传：ok:true / CONFIG_ERROR / BACKUP_FAILED / MIGRATION_FAILED
    return await runMigrations(db, {
      migrations: options.migrations,   // undefined → 正式 MIGRATIONS 注册表
      backupDir: options.backupDir,     // undefined → SaveData/Backups
    })
  } catch (err) {
    // 仅兜 runMigrations 之外的意外异常（如 runMigrations 读取 user_version PRAGMA 抛错）。
    // 配置类校验失败不会走到这里（runMigrations 内部已折叠为 CONFIG_ERROR）。
    console.error('[SQLite] 数据库初始化意外异常:', err && err.message)
    return {
      ok: false,
      code: 'DATABASE_INITIALIZATION_FAILED',
      message: '数据库初始化失败，请检查数据库文件完整性后重试',
      fromVersion: null,
      failedVersion: null,
      appliedMigrations: [],
      backupPath: null,
    }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* 关闭失败不掩盖主结果 */ }
  }
}

function getExistingDatabasePathForSnapshot() {
  const { resolveExistingDatabaseSnapshotPath } = require('../services/database-snapshot-source')
  let snapshotRoot = process.cwd()
  if (dataRoot.isPackagedLinux() && !__testDbPath
      && process.env.VITEST !== 'true' && process.env.NODE_ENV !== 'test'
      && !process.env.GRM_TEMP_DATA_ROOT && process.env.GRM_SMOKE_TEST !== '1') {
    try { snapshotRoot = dataRoot.resolveDataRoot() } catch (_) {
      // Let the strict resolver produce its existing redacted failure envelope.
      snapshotRoot = ''
    }
  }
  return resolveExistingDatabaseSnapshotPath({
    testDatabasePath: __testDbPath,
    testMode: process.env.VITEST === 'true' || process.env.NODE_ENV === 'test',
    tempDataRoot: process.env.GRM_TEMP_DATA_ROOT,
    smokeMode: process.env.GRM_SMOKE_TEST === '1',
    cwd: snapshotRoot,
  })
}

module.exports = { getAllTablesData, getPageData, getTableResources, getResourceById, getSaveDataDirectory, getDatabasePath, getExistingDatabasePathForSnapshot, saveResourceToTable, addResourceToPage, savePageResources, deleteResourceFromTable, deleteResourceFromTableTx, createResourceRowTx, enumerateTrustedPageTableNames, migrateOldSqlToJsonFormat, migrateAchievementsFromJson, migrateSettingsFromJson, getSettingsFromSqlite, saveSettingsToSqlite, migrateUserFromJson, getUserFromSqlite, saveUserToSqlite, initializeDatabase, normalizeResourcePayloadForSave, recordExecutableSessionStatsTx, recordExecutableSessionStats, __setTestDbPath, __resetTestDbPath }
