/**
 * 主数据库模块：资源、页面、设置、用户等数据存储
 * 使用 better-sqlite3（原生模块，性能更好）
 */

const path = require('path')
const fs = require('fs')
const { isDeepStrictEqual } = require('node:util')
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
const { assertOrdinaryLibraryWrite, ensureLibraryPolicySchema } = require('./library-policy-repository')
const { createLibraryWritePolicy, prepareLibraryDirectoryProofs } = require('../services/library-write-policy')
const { syncEntityTagsTx, deleteEntityTagsTx } = require('./tag-index-repository')
const { preserveLockedFields } = require('./field-locks')
const { deleteOrdinaryCatalogRows } = require('./catalog-relations')

// System page indexes accept only the resource identities assigned to that
// page. Custom categories use categoryMembersApply after the resource write.
const PAGE_RESOURCE_IDENTITIES = Object.freeze({
  games: new Set(['games']),
  software: new Set(['software']),
  images: new Set(['manga']),
  'single-image': new Set(['singleImage']),
  videos: new Set(['video']),
  'anime-series': new Set(['videoFolder']),
  novels: new Set(['novel']),
  websites: new Set(['website']),
  audio: new Set(['audio', 'audioFolder']),
  other: new Set(['other']),
})

/** Phase 17: 仅当 resource_tags 表已存在时才同步 Tag 索引（兼容未迁移的测试数据库） */
function tagIndexTableExists(db) {
  return !!db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='resource_tags'"
  ).get()
}

// Phase 12: 普通保存的结构化业务错误文案（不透传驱动 err.message）
const SAVE_BIZ_MESSAGES = {
  SOURCE_DIRECTORY_LIMIT: '该目录包含的项目过多，请分批导入或选择子目录。',
  SOURCE_PROTECTED: '来源受保护，不能写入普通库。',
  SOURCE_REVIEW_REQUIRED: '来源需要审核，不能写入普通库。',
  LIBRARY_POLICY_DENIED: '资源不符合普通库写入规则。',
  RESOURCE_PATH_REBIND_REQUIRED: '资源已绑定到存储设备。请复制未保存的内容后关闭编辑，再使用「重新绑定」更改资源路径。',
  RESOURCE_FIELDS_CONFLICT: '资源信息已在其他窗口更改，请复制草稿内容后关闭并重新打开编辑。',
  RESOURCE_NAME_CONFLICT: '资源名称已在其他窗口更改，请保存草稿内容后关闭并重新打开编辑。',
  RESOURCE_NOT_FOUND: '资源管理记录已不存在，请复制草稿内容后关闭编辑。',
  INVALID_INPUT: '保存失败：资源数据无效或与目标类型不符',
  EXISTING_ROW_CORRUPTED: '保存失败：该资源现有数据已损坏，收藏状态无法安全保留，请先修复或删除该资源',
  RESOURCE_ID_CONFLICT: '该资源 ID 已存在，请刷新后重试',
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
const NON_EDIT_FIELDS = new Set([
  'id', 'resourceType', 'isFavorite', 'parentFolderId', 'storageBinding',
  'executableSessionV1', 'playTime', 'playCount', 'visitedSessions',
  '__proto__', 'constructor', 'prototype', 'jsonData', 'timestamp', 'version',
])

function validResourceEditGuard(guard) {
  return isPlainRecord(guard) && guard.kind === 'resource-fields' &&
    Object.keys(guard).length === 2 && isPlainRecord(guard.before) &&
    Object.keys(guard.before).length <= 128 &&
    Object.keys(guard.before).every(key => /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) && !NON_EDIT_FIELDS.has(key))
}

function sameEditValue(current, baseline) {
  if (isDeepStrictEqual(current, baseline)) return true
  // Hydration supplies edit defaults for missing and explicitly null legacy values.
  return (current === undefined || current === null) && (baseline === '' || baseline === false || baseline === 0 ||
    baseline === null || (Array.isArray(baseline) && baseline.length === 0))
}

function normalizeResourcePayloadForSave(db, tableName, resource, requestedIdentity, expectedName, { entry, checkWrite, confirmedGeneral, directoryProofs } = {}) {
  const fieldGuard = validResourceEditGuard(expectedName) ? expectedName : null
  if (expectedName !== undefined && typeof expectedName !== 'string' && !fieldGuard) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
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

  const declaredPolicy = assertOrdinaryLibraryWrite(db, entry, resource, inner)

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

  let committedPatch
  let existingVersion
  let current
  // 3. 在写锁内读取既有行，继承/规范化 isFavorite
  const existing = db.prepare(`SELECT jsonData, version FROM "${tableName}" WHERE id = ?`).get(resource.id)
  if (!existing) {
    if (expectedName !== undefined) return { ok: false, code: 'RESOURCE_NOT_FOUND' }
    // 新行：仅接受严格 boolean true；缺失、"true"、1、其它一律 false
    let fav = inner.isFavorite === true
    // 容器新建规则：新建容器行强制 false（即使传入严格 true；含请求为 audioFolder 且内层缺类型的情况）
    if (CONTAINER_IDENTITIES.has(payloadIdentity)) fav = false
    inner.isFavorite = fav
    if (EXECUTABLE_SESSION_TABLES.has(tableName)) delete inner.executableSessionV1
  } else {
    try {
      current = JSON.parse(existing.jsonData)
    } catch (_) {
      // 既有行损坏：不得静默用陈旧 incoming isFavorite 覆盖
      return { ok: false, code: 'EXISTING_ROW_CORRUPTED' }
    }
    // 只从数据库继承当前收藏状态（true/1 → true，其余 → false）；容器行历史值被动保留
    const previousPolicy = assertOrdinaryLibraryWrite(db, current)
    declaredPolicy.contentRating ??= previousPolicy.contentRating
    declaredPolicy.libraryId ??= previousPolicy.libraryId
    existingVersion = existing.version
    if (expectedName !== undefined) {
      const currentIdentity = canonicalResourceIdentity(current.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[tableName])
      if (currentIdentity !== payloadIdentity) return { ok: false, code: 'RESOURCE_NAME_CONFLICT' }
      if (!fieldGuard && (typeof current.name === 'string' ? current.name : '') !== expectedName) {
        return { ok: false, code: 'RESOURCE_NAME_CONFLICT' }
      }
      if (fieldGuard) {
        const merged = { ...current }
        for (const [key, before] of Object.entries(fieldGuard.before)) {
          const oldValue = Object.hasOwn(current, key) ? current[key] : undefined
          const newValue = Object.hasOwn(inner, key) ? inner[key] : undefined
          if (isDeepStrictEqual(oldValue, newValue)) continue
          if (!sameEditValue(oldValue, before)) return { ok: false, code: 'RESOURCE_FIELDS_CONFLICT' }
          // The resolver uses the binding's relative path on a matching volume.
          if (key === 'resourcePath' && payloadIdentity !== 'website' && current.storageBinding?.stableId) {
            return { ok: false, code: 'RESOURCE_PATH_REBIND_REQUIRED' }
          }
          if (newValue === undefined) delete merged[key]
          else merged[key] = newValue
        }
        if (isDeepStrictEqual(merged, current)) {
          return { ok: true, persisted: current, unchanged: true }
        }
        inner = merged
      }
    }
    const storedType = isPlainRecord(current.resourceType) ? current.resourceType.value : current.resourceType
    const lockIdentity = canonicalResourceIdentity(
      storedType === '' ? TABLE_LEGACY_DEFAULT_TYPE[tableName] : storedType ?? TABLE_LEGACY_DEFAULT_TYPE[tableName]
    )
    if (lockIdentity && preserveLockedFields(db, lockIdentity, resource.id, current, inner) &&
        lockIdentity !== payloadIdentity) return { ok: false, code: 'RESOURCE_FIELDS_CONFLICT' }
    if (fieldGuard && isDeepStrictEqual(inner, current)) return { ok: true, persisted: current, unchanged: true }
    inner.isFavorite = current.isFavorite === true || current.isFavorite === 1
    const nameChanged = typeof inner.name === 'string' && inner.name !== current.name
    const authorChanged = payloadIdentity === 'novel' &&
      canonicalResourceIdentity(current.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[tableName]) === 'novel' &&
      typeof inner.author === 'string' && inner.author !== (current.author ?? '')
    if (nameChanged || authorChanged) {
      committedPatch = { resourceType: payloadIdentity, resourceId: resource.id }
      if (nameChanged) committedPatch.name = inner.name
      if (authorChanged) committedPatch.author = inner.author
    }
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

  const verifiedRating = checkWrite?.(inner, { current, identity: payloadIdentity, confirmedGeneral, directoryProofs })
  if (declaredPolicy.contentRating || verifiedRating) inner.contentRating = verifiedRating ?? declaredPolicy.contentRating
  if (declaredPolicy.libraryId) inner.libraryId = declaredPolicy.libraryId

  // 4. 重新序列化；外层 timestamp/version 保持既有三元语义
  return {
    ok: true,
    jsonToStore: JSON.stringify(inner),
    persisted: fieldGuard ? inner : undefined,
    committedPatch,
    timestamp: resource.timestamp != null ? resource.timestamp : new Date().toISOString(),
    version: fieldGuard ? existingVersion : (resource.version != null ? resource.version : null),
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

function getSaveDataDirectory() {
  if (dataRoot.usesRedirectedStorage()) {
    return dataRoot.getSelectedSaveDataDir()
  }

  const defaultDirectory = dataRoot.getSaveDataDir()
  const settingsFile = path.join(defaultDirectory, 'Settings', 'settings.json')
  try {
    const selection = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))?.settings
    const parent = selection?.saveDataPath
    if (selection?.saveDataLocation === 'custom' && typeof parent === 'string' && parent
        && fs.statSync(parent).isDirectory()) {
      return path.join(parent, 'SaveData')
    }
  } catch {
    // An unavailable Windows or development location uses the default library.
  }
  return defaultDirectory
}

function getDatabasePath() {
  if (__testDbPath) return __testDbPath
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') {
    throw new Error('TEST_DB_NOT_CONFIGURED: sqlite 公开方法需要 __setTestDbPath 注入, 测试中禁止打开真实 SaveData 数据库')
  }

  const directory = getSaveDataDirectory()
  try {
    fs.mkdirSync(directory, { recursive: true })
    return path.join(directory, 'database.db')
  } catch (error) {
    if (dataRoot.usesRedirectedStorage()) throw error
    const defaultDirectory = dataRoot.getSaveDataDir()
    if (directory === defaultDirectory) throw error
    fs.mkdirSync(defaultDirectory, { recursive: true })
    return path.join(defaultDirectory, 'database.db')
  }
}


function ensureResourceTablesExist(db) {
  for (const tableName of RESOURCE_TABLES) {
    db.exec(`CREATE TABLE IF NOT EXISTS "${tableName}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  }
}

function runSqliteWrite(operation) {
  let db
  try {
    const Database = require('better-sqlite3')
    db = new Database(getDatabasePath())
    return db.transaction(() => operation(db)).immediate()
  } catch (error) {
    return { ok: false, message: error.message }
  } finally {
    try {
      if (db?.open) db.close()
    } catch {
      // Closing the connection cannot undo a committed write.
    }
  }
}

function getResourcesFromJsonTable(db, table, conditions) {
  const columns = 'row.id, row.jsonData, row.timestamp, row.version'
  const source = '"' + table + '" AS row'
  const addedDate = "json_extract(row.jsonData, '$.addedDate')"
  const filters = []
  const parameters = []

  if (table === 'games') {
    const pageIndex = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?"
    ).get('games_page')
    if (pageIndex) filters.push('EXISTS (SELECT 1 FROM games_page AS page WHERE page.resourceId = row.id)')

    for (const [condition, field] of [['developer', 'developers'], ['publisher', 'publisher']]) {
      const value = conditions?.[condition]
      if (typeof value !== 'string' || !value) continue
      filters.push("EXISTS (SELECT 1 FROM json_each(row.jsonData, '$." + field + "') AS entry WHERE entry.value LIKE ?)")
      parameters.push('%' + value + '%')
    }
    if (typeof conditions?.name === 'string' && conditions.name) {
      const names = ['name', 'nickname', 'nameZh', 'nameEn', 'nameJa']
      filters.push('(' + names.map(name => "json_extract(row.jsonData, '$." + name + "') LIKE ?").join(' OR ') + ')')
      parameters.push(...names.map(() => '%' + conditions.name + '%'))
    }
  }

  const where = filters.length ? ' WHERE ' + filters.join(' AND ') : ''
  const rows = db.prepare('SELECT ' + columns + ' FROM ' + source + where + ' ORDER BY ' + addedDate + ' DESC')
    .all(...parameters)

  return rows.map(({ id, jsonData, timestamp, version }) => ({
    id,
    jsonData,
    timestamp: timestamp ?? null,
    version: version ?? null,
  }))
}

function decodeResourceRow(row) {
  let value = {}
  try {
    value = JSON.parse(row.jsonData)
  } catch {
    // The table entry remains visible even if its payload needs recovery.
  }
  return {
    ...value,
    id: row.id,
    timestamp: row.timestamp ?? undefined,
    version: row.version ?? undefined,
  }
}

function readResourceTable(table, query) {
  const Database = require('better-sqlite3')
  const db = new Database(getDatabasePath())
  let failed = false
  try {
    ensureResourceTablesExist(db)
    return query(db)
  } catch (error) {
    failed = true
    console.error('[SQLite] 读取资源表失败:', table, error.message)
    throw error
  } finally {
    try {
      db.close()
    } catch (error) {
      if (!failed) throw error
    }
  }
}

async function getTableResources(inputType, conditions) {
  const table = resolveTableName(inputType)
  if (!table) return []
  return readResourceTable(table, db => getResourcesFromJsonTable(db, table, conditions).map(decodeResourceRow))
}

async function getResourceById(inputType, resourceId) {
  const table = resolveTableName(inputType)
  if (!table) return null
  return readResourceTable(table, db => {
    const row = db.prepare('SELECT id, jsonData, timestamp, version FROM "' + table + '" WHERE id = ?').get(resourceId)
    return row ? decodeResourceRow(row) : null
  })
}

const databaseViewPages = [
  'games', 'software', 'images', 'single-image', 'videos', 'anime-series',
  'novels', 'websites', 'audio', 'other', 'test-game',
]

function readDatabaseOverview(db) {
  ensureResourceTablesExist(db)
  const tables = RESOURCE_TABLES.map(tableName => ({
    tableName,
    rows: getResourcesFromJsonTable(db, tableName),
  }))
  db.exec(`CREATE TABLE IF NOT EXISTS achievements (
    achievementId TEXT PRIMARY KEY, unlocked INTEGER DEFAULT 0, unlockTime TEXT
  )`)
  const achievements = db.prepare('SELECT achievementId, unlocked, unlockTime FROM achievements ORDER BY achievementId').all()
  tables.push({
    tableName: 'achievements',
    rows: achievements.map(row => ({
      achievementId: row.achievementId,
      unlocked: row.unlocked === 1,
      unlockTime: row.unlockTime || null,
    })),
  })

  for (const tableName of profileTables) {
    ensureProfileTable(db, tableName)
    const row = db.prepare('SELECT id, jsonData, timestamp, version FROM "' + tableName + '" WHERE id = ?').get(profileRow)
    tables.push({
      tableName,
      rows: row ? [{ ...row, timestamp: row.timestamp || null, version: row.version || null }] : [],
    })
  }

  db.exec(`CREATE TABLE IF NOT EXISTS pages (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, icon TEXT, addedDate TEXT, updatedDate TEXT
  )`)
  const pages = db.prepare('SELECT * FROM pages ORDER BY addedDate DESC').all()
  tables.push({ tableName: 'pages', rows: pages })

  const pageIds = new Set([...databaseViewPages, ...pages.map(row => row.id)])
  for (const id of pageIds) {
    const tableName = legacyPageIdToPageTableName(id)
    if (!tableName) continue
    const table = '"' + tableName + '"'
    db.exec('CREATE TABLE IF NOT EXISTS ' + table +
      ' (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
    db.exec('CREATE INDEX IF NOT EXISTS "idx_' + tableName + '_resource" ON ' + table + '(resourceType, resourceId)')
    tables.push({ tableName, rows: db.prepare('SELECT * FROM ' + table).all() })
  }
  return tables
}

async function getAllTablesData() {
  let db
  try {
    const Database = require('better-sqlite3')
    db = new Database(getDatabasePath())
    return { ok: true, tables: db.transaction(() => readDatabaseOverview(db))() }
  } catch (error) {
    return { ok: false, message: error.message }
  } finally {
    if (db?.open) db.close()
  }
}

async function getPageData(pageId) {
  const pageTable = legacyPageIdToPageTableName(pageId)
  if (!pageTable) return { ok: false, code: 'INVALID_INPUT', message: '页面 ID 不合法' }

  let db
  try {
    const Database = require('better-sqlite3')
    const { readPageResources } = require('./resource-page-query')
    db = new Database(getDatabasePath())
    const data = db.transaction(() => readPageResources(db, pageTable, decodeResourceRow))()
    return { ok: true, data }
  } catch (error) {
    return { ok: false, message: error.message }
  } finally {
    if (db?.open) db.close()
  }
}


function notifyResourceTagsCommitted(onTagsCommitted) {
  if (typeof onTagsCommitted !== 'function') return
  try { onTagsCommitted() } catch (_) { /* the database commit already succeeded */ }
}

function prepareJsonRowUpsert(db, table) {
  return db.prepare(`
    INSERT INTO "${table}" (id, jsonData, timestamp, version)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      jsonData = excluded.jsonData,
      timestamp = excluded.timestamp,
      version = excluded.version
  `)
}

// Use one writer per IMMEDIATE transaction so row data and its tag index commit together.
function createResourceWriter(db, expectedName, { checkWrite = createLibraryWritePolicy(db), directoryProofs } = {}) {
  const statements = new Map()
  const maintainTags = tagIndexTableExists(db)

  return (table, identity, resource, { entry, confirmedGeneral } = {}) => {
    const payload = normalizeResourcePayloadForSave(db, table, resource, identity, expectedName, {
      entry, checkWrite, confirmedGeneral, directoryProofs,
    })
    if (!payload.ok) throw bizError(payload.code)
    if (payload.unchanged) return payload

    let upsert = statements.get(table)
    if (!upsert) {
      upsert = prepareJsonRowUpsert(db, table)
      statements.set(table, upsert)
    }
    upsert.run(resource.id, payload.jsonToStore, payload.timestamp, payload.version)

    if (maintainTags) {
      const stored = JSON.parse(payload.jsonToStore)
      const tags = Array.isArray(stored?.tags) ? stored.tags : stored?.tags?.value
      syncEntityTagsTx(db, {
        entityKind: 'resource',
        resourceType: identity,
        resourceId: resource.id,
        tags: Array.isArray(tags) ? tags : [],
      })
    }
    return payload
  }
}

function readExistingForProofs(db, table, id) {
  const row = db.prepare(`SELECT jsonData FROM "${table}" WHERE id = ?`).get(id)
  if (!row) return undefined
  try { return JSON.parse(row.jsonData) } catch (_) { return undefined }
}

async function saveResourceToTable(
  resourceType, resource, onTagsCommitted, onResourceNameCommitted, expectedName, { confirmedGeneral = false } = {},
) {
  if (expectedName !== undefined && typeof expectedName !== 'string' && !validResourceEditGuard(expectedName)) {
    return { ok: false, code: 'INVALID_INPUT', message: SAVE_BIZ_MESSAGES.INVALID_INPUT }
  }
  if (!resource?.id) return { ok: false, code: 'INVALID_INPUT', message: '资源缺少 id 字段' }

  let db
  try {
    const isProfile = profileTables.has(resourceType)
    const identity = canonicalResourceIdentity(resourceType)
    const table = isProfile ? resourceType : identityToTableName(identity)
    if (!table) return { ok: false, code: 'INVALID_INPUT', message: 'invalid resourceType' }

    const Database = require('better-sqlite3')
    db = new Database(getDatabasePath())

    if (isProfile) {
      if (expectedName !== undefined) return { ok: false, code: 'INVALID_INPUT', message: SAVE_BIZ_MESSAGES.INVALID_INPUT }
      // The archive editor supports raw JSON wrappers and arbitrary row IDs.
      ensureProfileTable(db, table)
      const json = typeof resource.jsonData === 'string' ? resource.jsonData : JSON.stringify(resource)
      prepareJsonRowUpsert(db, table).run(
        resource.id,
        json,
        resource.timestamp ?? new Date().toISOString(),
        resource.version ?? null,
      )
      return { ok: true }
    }

    ensureResourceTablesExist(db)
    const directoryProofs = await prepareLibraryDirectoryProofs(db, [{
      candidate: resource, current: readExistingForProofs(db, table, resource.id), confirmedGeneral,
    }])
    const { committedPatch, persisted, unchanged } = db.transaction(() =>
      createResourceWriter(db, expectedName, { directoryProofs })(table, identity, resource, {
        confirmedGeneral: confirmedGeneral && !db.prepare(`SELECT 1 FROM "${table}" WHERE id = ?`).get(resource.id),
      })).immediate()
    if (!unchanged) notifyResourceTagsCommitted(onTagsCommitted)
    if (committedPatch) {
      try { onResourceNameCommitted?.(committedPatch) } catch (_) { /* Commit has already succeeded. */ }
    }
    return persisted ? { ok: true, persisted } : { ok: true }
  } catch (error) {
    return mapSaveError(error)
  } finally {
    try {
      if (db?.open) db.close()
    } catch {
      // Closing cannot change the transaction result.
    }
  }
}


async function addResourceToPage(pageId, resourceType, resourceIdOrCandidate, onTagsCommitted) {
  const pageTable = legacyPageIdToPageTableName(pageId)
  if (!pageTable) return { ok: false, code: 'INVALID_INPUT', message: '页面 ID 不合法' }

  const identity = canonicalResourceIdentity(resourceType)
  const resourceTable = identityToTableName(identity)
  const isCandidate = isPlainRecord(resourceIdOrCandidate)
  const resourceId = isCandidate ? resourceIdOrCandidate.id : resourceIdOrCandidate
  if (!resourceTable || typeof resourceId !== 'string' || !resourceId.trim()) {
    return { ok: false, code: 'INVALID_INPUT', message: '资源类型或 ID 不合法' }
  }

  if (isCandidate) {
    const candidateIdentity = canonicalResourceIdentity(resourceIdOrCandidate.resourceType)
    const prototype = Object.getPrototypeOf(resourceIdOrCandidate)
    if ((prototype !== Object.prototype && prototype !== null) ||
        candidateIdentity !== identity || identityToTableName(candidateIdentity) !== resourceTable) {
      return { ok: false, code: 'INVALID_INPUT', message: '资源类型或 ID 不合法' }
    }

    let db
    try {
      const Database = require('better-sqlite3')
      db = new Database(getDatabasePath())
      const directoryProofs = await prepareLibraryDirectoryProofs(db, [{
        candidate: resourceIdOrCandidate, confirmedGeneral: true,
      }])
      db.transaction(() => {
        ensureResourceTablesExist(db)
        const existing = db.prepare(`SELECT 1 FROM "${resourceTable}" WHERE id = ?`).get(resourceId)
        if (existing) throw bizError('RESOURCE_ID_CONFLICT')

        const writeResource = createResourceWriter(db, undefined, { directoryProofs })
        writeResource(resourceTable, identity, resourceIdOrCandidate, { confirmedGeneral: true })

        const page = `"${pageTable}"`
        db.exec(`CREATE TABLE IF NOT EXISTS ${page} (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
        const links = db.prepare(`SELECT resourceType FROM ${page} WHERE resourceId = ?`).all(resourceId)
        const present = links.some(link => identityToTableName(canonicalResourceIdentity(link.resourceType)) === resourceTable)
        if (!present) {
          db.prepare(`INSERT INTO ${page} (id, resourceType, resourceId) VALUES (lower(hex(randomblob(16))), ?, ?)`)
            .run(identity, resourceId)
        }
      }).immediate()
      notifyResourceTagsCommitted(onTagsCommitted)
      return { ok: true }
    } catch (error) {
      return mapSaveError(error)
    } finally {
      try {
        if (db?.open) db.close()
      } catch (_) {
        // Closing cannot change the transaction result.
      }
    }
  }

  return runSqliteWrite(db => {
    const existingTable = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(resourceTable)
    const row = existingTable && db.prepare(`SELECT jsonData FROM "${resourceTable}" WHERE id = ?`).get(resourceId)
    if (row) {
      let payload
      try { payload = JSON.parse(row.jsonData) }
      catch (_) { return mapSaveError(bizError('EXISTING_ROW_CORRUPTED')) }
      try {
        assertOrdinaryLibraryWrite(db, payload)
        createLibraryWritePolicy(db)?.(payload, { identity })
      }
      catch (error) { return mapSaveError(error) }
    }
    const page = `"${pageTable}"`
    db.exec(`CREATE TABLE IF NOT EXISTS ${page} (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
    const links = db.prepare(`SELECT resourceType FROM ${page} WHERE resourceId = ?`).all(resourceId)
    const present = links.some(link => identityToTableName(canonicalResourceIdentity(link.resourceType)) === resourceTable)
    if (!present) {
      db.prepare(`INSERT INTO ${page} (id, resourceType, resourceId) VALUES (lower(hex(randomblob(16))), ?, ?)`)
        .run(identity, resourceId)
    }
    return { ok: true }
  })
}

const pageResourceTypes = {
  games: 'game',
  software: 'software',
  images: 'manga',
  'single-image': 'singleImage',
  videos: 'video',
  'anime-series': 'videoFolder',
  novels: 'novel',
  websites: 'website',
  audio: 'audio',
  other: 'other',
}

async function savePageResources(pageId, resources, onTagsCommitted) {
  const pageTable = legacyPageIdToPageTableName(pageId)
  if (!pageTable) return { ok: false, code: 'INVALID_INPUT', message: '页面 ID 不合法' }
  if (!Array.isArray(resources)) return { ok: false, message: '未收到任何资源数据' }

  let db
  try {
    const Database = require('better-sqlite3')
    db = new Database(getDatabasePath())
    ensureResourceTablesExist(db)

    const directoryProofs = await prepareLibraryDirectoryProofs(db, resources.flatMap(resource => {
      if (!resource?.id) return []
      const sourceType = resource.resourceType || resource.resource_type || pageResourceTypes[pageId] || pageId
      const table = identityToTableName(canonicalResourceIdentity(sourceType))
      return table ? [{ candidate: resource, current: readExistingForProofs(db, table, resource.id) }] : []
    }))
    const count = db.transaction(() => {
      const writeResource = createResourceWriter(db, undefined, { directoryProofs })
      const pageEntries = []

      for (const resource of resources) {
        if (!resource?.id) continue
        const sourceType = resource.resourceType || resource.resource_type || pageResourceTypes[pageId] || pageId
        const identity = canonicalResourceIdentity(sourceType)
        const table = identityToTableName(identity)
        if (!table) continue

        writeResource(table, identity, resource)
        pageEntries.push({ id: resource.id, table })
      }


      const quotedPage = '"' + pageTable + '"'
      db.exec('CREATE TABLE IF NOT EXISTS ' + quotedPage +
        ' (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
      db.exec('DELETE FROM ' + quotedPage)
      const append = db.prepare('INSERT INTO ' + quotedPage + ' (id, resourceType, resourceId) VALUES (?, ?, ?)')
      const prefix = Date.now().toString(36) + '_'
      pageEntries.forEach(({ id, table }, position) => append.run(prefix + position, table, id))
      return pageEntries.length
    }).immediate()

    notifyResourceTagsCommitted(onTagsCommitted)
    if (resources.length && count === 0) {
      return { ok: false, message: '所有资源均被跳过，未写入任何数据（请检查资源 id、resourceType 及表结构）' }
    }
    return { ok: true }
  } catch (error) {
    return mapSaveError(error)
  } finally {
    try {
      if (db?.open) db.close()
    } catch {
      // Commit or transaction error is already established.
    }
  }
}

/**
 * Atomically append newly-created resources to their trusted system page indexes.
 * Unlike savePageResources, this never deletes or rewrites existing page links.
 * Custom category membership is intentionally committed by categoryMembersApply
 * after this transaction succeeds.
 */
async function batchAddResourcesToPages(entries, onTagsCommitted) {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 5000) {
    return { ok: false, code: 'INVALID_INPUT', message: '资源列表无效' }
  }

  const { captureLibrarySession, matchesLibraryDatabase } = require('../services/import-source-token')
  const librarySession = captureLibrarySession()
  if (!librarySession) return { ok: false, code: 'LIBRARY_SESSION_EXPIRED', message: '资料库已切换，请重新扫描后导入。' }
  const prepared = []
  const seen = new Set()
  for (const entry of entries) {
    if (!isPlainRecord(entry) || !SYSTEM_CATEGORY_IDS.includes(entry.pageId) ||
        typeof entry.resourceType !== 'string' || !isPlainRecord(entry.resource) ||
        (Object.getPrototypeOf(entry.resource) !== Object.prototype && Object.getPrototypeOf(entry.resource) !== null) ||
        typeof entry.resource.jsonData === 'string') {
      return { ok: false, code: 'INVALID_INPUT', message: '资源列表无效' }
    }
    const pageTable = legacyPageIdToPageTableName(entry.pageId)
    const identity = canonicalResourceIdentity(entry.resourceType)
    const resourceTable = identityToTableName(identity)
    const pageIdentities = PAGE_RESOURCE_IDENTITIES[entry.pageId]
    const id = entry.resource.id
    if (!pageTable || !identity || !resourceTable || !pageIdentities?.has(identity) ||
        typeof id !== 'string' || !id.trim()) {
      return { ok: false, code: 'INVALID_INPUT', message: '资源类型与目标页面不匹配' }
    }
    const key = `${resourceTable}\u0000${id}`
    if (seen.has(key)) return { ok: false, code: 'INVALID_INPUT', message: '资源列表包含重复 ID' }
    seen.add(key)
    prepared.push({ pageTable, identity, resourceTable, resource: entry.resource, id, entry })
  }

  let db
  try {
    const Database = require('better-sqlite3')
    const databasePath = getDatabasePath()
    if (!matchesLibraryDatabase(librarySession, databasePath)) throw bizError('LIBRARY_SESSION_EXPIRED')
    db = new Database(databasePath)
    ensureResourceTablesExist(db)

    const directoryProofs = await prepareLibraryDirectoryProofs(db, prepared.map(item => ({
      candidate: item.resource, confirmedGeneral: item.entry.contentRating === 'general',
    })))
    const count = db.transaction(() => {
      if (!matchesLibraryDatabase(librarySession, db.name)) throw bizError('LIBRARY_SESSION_EXPIRED')
      if (librarySession.libraryId &&
          require('./library-policy-repository').getLibraryPolicy(db).libraryId !== librarySession.libraryId) {
        throw bizError('LIBRARY_SESSION_EXPIRED')
      }
      const writeResource = createResourceWriter(db, undefined, { directoryProofs })
      const pageStatements = new Map()
      const resourceExistsStatements = new Map()
      const pageLinksStatements = new Map()
      for (const item of prepared) {
        if (pageStatements.has(item.pageTable)) continue
        const page = `"${item.pageTable}"`
        db.exec(`CREATE TABLE IF NOT EXISTS ${page} (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
        pageStatements.set(item.pageTable, db.prepare(
          `INSERT INTO ${page} (id, resourceType, resourceId) VALUES (lower(hex(randomblob(16))), ?, ?)`,
        ))
        pageLinksStatements.set(item.pageTable, db.prepare(`SELECT resourceType FROM ${page} WHERE resourceId = ?`))
      }
      for (const item of prepared) {
        if (!resourceExistsStatements.has(item.resourceTable)) {
          resourceExistsStatements.set(item.resourceTable, db.prepare(`SELECT 1 FROM "${item.resourceTable}" WHERE id = ?`))
        }
      }

      for (const item of prepared) {
        const payloadIdentity = canonicalResourceIdentity(item.resource.resourceType)
        if (payloadIdentity !== item.identity || identityToTableName(payloadIdentity) !== item.resourceTable) {
          throw bizError('INVALID_INPUT')
        }

        const existingResource = resourceExistsStatements.get(item.resourceTable).get(item.id)
        if (existingResource) throw bizError('RESOURCE_ID_CONFLICT')

        const existingLinks = pageLinksStatements.get(item.pageTable).all(item.id)
        if (existingLinks.some(link => canonicalResourceIdentity(link.resourceType) === item.identity)) {
          throw bizError('RESOURCE_ID_CONFLICT')
        }

        writeResource(item.resourceTable, item.identity, item.resource, {
          entry: item.entry, confirmedGeneral: item.entry.contentRating === 'general',
        })
        pageStatements.get(item.pageTable).run(item.identity, item.id)
      }
      return prepared.length
    }).immediate()

    notifyResourceTagsCommitted(onTagsCommitted)
    return { ok: true, count }
  } catch (error) {
    if (error?.bizCode === 'LIBRARY_SESSION_EXPIRED') {
      return { ok: false, code: error.bizCode, message: '资料库已切换，请重新扫描后导入。' }
    }
    return mapSaveError(error)
  } finally {
    try { if (db?.open) db.close() } catch { /* committed writes remain committed */ }
  }
}

/**
 * Caller-transaction variant used by atomic smart-package imports.
 * It shares the same write, tag-index, page-index and conflict checks as the
 * standalone batch endpoint without opening a second connection or transaction.
 */
function batchAddResourcesToPagesTx(db, entries, {
  confirmedGeneralResourceIds = new Set(), directoryProofs, checkWrite,
} = {}) {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 5000) {
    throw bizError('INVALID_INPUT')
  }

  const prepared = []
  const seen = new Set()
  for (const entry of entries) {
    if (!isPlainRecord(entry) || !SYSTEM_CATEGORY_IDS.includes(entry.pageId) ||
        typeof entry.resourceType !== 'string' || !isPlainRecord(entry.resource) ||
        (Object.getPrototypeOf(entry.resource) !== Object.prototype && Object.getPrototypeOf(entry.resource) !== null) ||
        typeof entry.resource.jsonData === 'string') throw bizError('INVALID_INPUT')

    const pageTable = legacyPageIdToPageTableName(entry.pageId)
    const identity = canonicalResourceIdentity(entry.resourceType)
    const resourceTable = identityToTableName(identity)
    const pageIdentities = PAGE_RESOURCE_IDENTITIES[entry.pageId]
    const id = entry.resource.id
    if (!pageTable || !identity || !resourceTable || !pageIdentities?.has(identity) ||
        typeof id !== 'string' || !id.trim()) throw bizError('INVALID_INPUT')
    const key = resourceTable + '\u0000' + id
    if (seen.has(key)) throw bizError('INVALID_INPUT')
    seen.add(key)
    prepared.push({ pageTable, identity, resourceTable, resource: entry.resource, id, entry })
  }

  ensureResourceTablesExist(db)
  const writeResource = createResourceWriter(db, undefined, { checkWrite, directoryProofs })
  const pageStatements = new Map()
  const resourceExistsStatements = new Map()
  const pageLinksStatements = new Map()
  for (const item of prepared) {
    if (pageStatements.has(item.pageTable)) continue
    const page = '"' + item.pageTable + '"'
    db.exec('CREATE TABLE IF NOT EXISTS ' + page + ' (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
    pageStatements.set(item.pageTable, db.prepare(
      'INSERT INTO ' + page + ' (id, resourceType, resourceId) VALUES (lower(hex(randomblob(16))), ?, ?)',
    ))
    pageLinksStatements.set(item.pageTable, db.prepare('SELECT resourceType FROM ' + page + ' WHERE resourceId = ?'))
  }
  for (const item of prepared) {
    if (!resourceExistsStatements.has(item.resourceTable)) {
      resourceExistsStatements.set(item.resourceTable, db.prepare('SELECT 1 FROM "' + item.resourceTable + '" WHERE id = ?'))
    }
  }

  for (const item of prepared) {
    const payloadIdentity = canonicalResourceIdentity(item.resource.resourceType)
    if (payloadIdentity !== item.identity || identityToTableName(payloadIdentity) !== item.resourceTable) {
      throw bizError('INVALID_INPUT')
    }
    if (resourceExistsStatements.get(item.resourceTable).get(item.id)) throw bizError('RESOURCE_ID_CONFLICT')
    const existingLinks = pageLinksStatements.get(item.pageTable).all(item.id)
    if (existingLinks.some(link => canonicalResourceIdentity(link.resourceType) === item.identity)) {
      throw bizError('RESOURCE_ID_CONFLICT')
    }
    writeResource(item.resourceTable, item.identity, item.resource, {
      entry: item.entry, confirmedGeneral: confirmedGeneralResourceIds.has(item.id),
    })
    pageStatements.get(item.pageTable).run(item.identity, item.id)
  }
  return prepared.length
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
function createResourceRowTx(db, payload, { checkWrite = createLibraryWritePolicy(db), confirmedGeneral = false } = {}) {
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

  const norm = normalizeResourcePayloadForSave(db, tableName, resource, requestedIdentity, undefined, {
    entry: payload, checkWrite, confirmedGeneral,
  })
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
    db.transaction(() => deleteResourceFromTableTx(db, inputType, resourceId)).immediate()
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

  const deletion = db.prepare(`DELETE FROM "${tableName}" WHERE id = ?`).run(resourceId)
  if (deletion.changes) deleteOrdinaryCatalogRows(db, canonicalIdentity, resourceId)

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

const profileRow = 'main'
const profileTables = new Set(['settings', 'user'])

function ensureProfileTable(db, table) {
  if (!profileTables.has(table)) throw new Error('Unknown profile table')
  db.exec('CREATE TABLE IF NOT EXISTS "' + table + '" (' +
    "id TEXT PRIMARY KEY DEFAULT 'main', jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)")
}

function withProfileTable(table, action) {
  const Database = require('better-sqlite3')
  const db = new Database(getDatabasePath())
  try {
    ensureProfileTable(db, table)
    return action(db)
  } finally {
    db.close()
  }
}

function readProfileRow(table) {
  return withProfileTable(table, db => db.prepare(
    'SELECT jsonData, timestamp, version FROM "' + table + '" WHERE id = ?'
  ).get(profileRow))
}

function writeProfileRow(table, value, metadata = {}) {
  const json = JSON.stringify(value)
  if (json === undefined) throw new Error('资料不是有效的 JSON')
  const timestamp = metadata.timestamp ?? new Date().toISOString()
  const version = metadata.version ?? require('../../package.json').version
  return withProfileTable(table, db => {
    prepareJsonRowUpsert(db, table).run(profileRow, json, timestamp, version)
    return { ok: true }
  })
}

async function getSettingsFromSqlite() {
  try {
    const row = readProfileRow('settings')
    if (!row) return { ok: false, code: 'SETTINGS_NOT_FOUND', message: 'SQLite 中未找到设置数据' }
    let settings
    try {
      settings = row.jsonData ? JSON.parse(row.jsonData) : null
    } catch {
      return { ok: false, message: '解析设置数据失败' }
    }
    return { ok: true, settings, timestamp: row.timestamp || null, version: row.version || null }
  } catch (error) {
    return { ok: false, message: error.message }
  }
}

async function saveSettingsToSqlite(settings) {
  try {
    const result = writeProfileRow('settings', settings)
    console.log('[SQLite] 设置数据保存成功')
    return result
  } catch (error) {
    return { ok: false, message: error.message }
  }
}

function validateSettingsPatchOperations(operations) {
  if (!Array.isArray(operations) || operations.length > 512) return false
  return operations.every(operation => {
    if (!isPlainRecord(operation) || !Array.isArray(operation.path) || operation.path.length < 1 || operation.path.length > 32) return false
    if (!operation.path.every(segment => typeof segment === 'string' && segment.length > 0 &&
        segment !== '__proto__' && segment !== 'prototype' && segment !== 'constructor')) return false
    if (operation.op === 'delete') return Reflect.ownKeys(operation).every(key => ['op', 'path'].includes(key))
    if (operation.op !== 'set' || !Object.prototype.hasOwnProperty.call(operation, 'value')) return false
    return Reflect.ownKeys(operation).every(key => ['op', 'path', 'value'].includes(key))
  })
}

function applySettingsPatchOperations(settings, operations) {
  const updated = JSON.parse(JSON.stringify(settings))
  for (const operation of operations) {
    let cursor = updated
    for (const segment of operation.path.slice(0, -1)) {
      if (!isPlainRecord(cursor[segment])) cursor[segment] = {}
      cursor = cursor[segment]
    }
    const leaf = operation.path[operation.path.length - 1]
    if (operation.op === 'delete') delete cursor[leaf]
    else cursor[leaf] = JSON.parse(JSON.stringify(operation.value))
  }
  return updated
}

async function patchSettingsToSqlite(operations, initialSettings) {
  if (!validateSettingsPatchOperations(operations)) return { ok: false, code: 'INVALID_SETTINGS_PATCH' }
  if (initialSettings !== undefined && !isPlainRecord(initialSettings)) return { ok: false, code: 'INVALID_SETTINGS_DEFAULTS' }
  try {
    const timestamp = new Date().toISOString()
    const version = require('../../package.json').version
    return withProfileTable('settings', db => {
      const commit = db.transaction(() => {
        const row = db.prepare('SELECT jsonData FROM "settings" WHERE id = ?').get(profileRow)
        let current
        if (!row) {
          if (initialSettings === undefined) return { ok: false, code: 'SETTINGS_NOT_FOUND' }
          current = JSON.parse(JSON.stringify(initialSettings))
        } else {
          try { current = JSON.parse(row.jsonData) } catch { return { ok: false, code: 'SETTINGS_INVALID' } }
          if (!isPlainRecord(current)) return { ok: false, code: 'SETTINGS_INVALID' }
        }
        const priorAppearance = JSON.stringify(current.appearance)
        const settings = applySettingsPatchOperations(current, operations)
        const json = JSON.stringify(settings)
        prepareJsonRowUpsert(db, 'settings').run(profileRow, json, timestamp, version)
        return { ok: true, settings, timestamp, version, appearanceChanged: priorAppearance !== JSON.stringify(settings.appearance) }
      })
      return commit.immediate()
    })
  } catch (error) {
    return { ok: false, code: error?.code === 'SQLITE_BUSY' ? 'DATABASE_BUSY' : 'DATABASE_ERROR' }
  }
}

async function getUserFromSqlite() {
  try {
    const row = readProfileRow('user')
    if (!row) return { ok: false, code: 'USER_NOT_FOUND', message: 'SQLite 中未找到用户数据' }
    let user
    try {
      user = row.jsonData ? JSON.parse(row.jsonData) : null
    } catch {
      return { ok: false, code: 'USER_DATA_INVALID', message: '解析用户数据失败' }
    }
    if (typeof user !== 'object' || user === null || Array.isArray(user)) {
      return { ok: false, code: 'USER_DATA_INVALID', message: '用户数据格式无效' }
    }
    return { ok: true, user, timestamp: row.timestamp || null, version: row.version || null }
  } catch {
    return { ok: false, code: 'DATABASE_ERROR', message: '读取用户资料失败' }
  }
}

async function saveUserToSqlite(user) {
  try {
    const result = writeProfileRow('user', user)
    console.log('[SQLite] 用户数据保存成功')
    return result
  } catch (error) {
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
    const result = await runMigrations(db, {
      migrations: options.migrations,   // undefined → 正式 MIGRATIONS 注册表
      backupDir: options.backupDir,     // undefined → SaveData/Backups
    })
    if (result.ok && db.pragma('user_version', { simple: true }) >= 8) {
      require('./facet-index-repository').upgradeExistingFacetSchema(db)
      ensureLibraryPolicySchema(db)
    }
    return result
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

module.exports = { getAllTablesData, getPageData, getTableResources, getResourceById, getSaveDataDirectory, getDatabasePath, getExistingDatabasePathForSnapshot, saveResourceToTable, addResourceToPage, savePageResources, batchAddResourcesToPages, batchAddResourcesToPagesTx, deleteResourceFromTable, deleteResourceFromTableTx, createResourceRowTx, enumerateTrustedPageTableNames, getSettingsFromSqlite, saveSettingsToSqlite, patchSettingsToSqlite, getUserFromSqlite, saveUserToSqlite, initializeDatabase, normalizeResourcePayloadForSave, recordExecutableSessionStatsTx, recordExecutableSessionStats, __setTestDbPath, __resetTestDbPath }
