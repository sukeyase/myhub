/**
 * Recommendation IPC Handlers — Phase 18 Round 2（跨进程接线）
 *
 * 注册：
 *   - recommend-query  本地 Tag 相似推荐（调用已验收的 Round 1 核心 + settings 两次检查）
 *
 * 统一执行顺序（设计报告 v6 §六）：
 *   步骤 1  纯输入验证（senderFrame 首先执行；非法输入不触达数据库）
 *   步骤 2  第一次 settings 检查（连接 #C1）：SELECT jsonData FROM settings WHERE id='main'
 *           → settings.recommendations?.enabled；键缺失默认 true；
 *           enabled=false 立即返回 disabled（0 资源表/文件夹/媒体组/Tag/活动查询，
 *           0 listVolumes，0 availability 调用）
 *   步骤 3–13  调用 createRecommendationService（连接 #C2，Round 1 已验收核心）
 *   步骤 14 第二次 settings 检查（连接 #C3）：计算期间开关被关闭 → 丢弃结果返回 disabled
 *   步骤 15 返回已 strip/sanitize 的公开结果
 *
 * 连接所有权：#C1/#C2/#C3 为三个独立连接（同一数据库文件），各自 try/finally 真实 close。
 *
 * 安全约束：
 *   - 所有入口先 validateSenderFrame(event)
 *   - SQL 注入字符串只作为值处理或被 INVALID_INPUT 拒绝，绝不进入 SQL 标识符
 *   - 业务错误只公开允许的错误码；SQLITE_BUSY → DATABASE_BUSY；未知异常 → DATABASE_ERROR
 *   - message 固定脱敏，不含 SQL、磁盘路径、表名、堆栈或 binding
 *   - 测试环境无 db factory 注入 → fail-closed（TEST_DB_NOT_CONFIGURED 穿透），
 *     绝不打开真实 SaveData
 *
 * 复用（禁止复制实现）：
 *   - createRecommendationService       electron/services/recommendation-service.js
 *   - createAsyncAvailabilityResolver   electron/services/availability-resolver.js
 *   - listStorageVolumes                electron/services/storage-resolver.js
 *   - validateSenderFrame               electron/utils/validate-sender-frame.js
 */

const { validateSenderFrame } = require('../utils/validate-sender-frame')
const { secureHandle } = require('../utils/ipc-gate')
const { createRecommendationService, normalizeRecommendationInput } = require('../services/recommendation-service')
const { createAsyncAvailabilityResolver } = require('../services/availability-resolver')
const { listStorageVolumes } = require('../services/storage-resolver')

// ============================================================================
// 常量
// ============================================================================

const PUBLIC_ERROR_CODES = new Set([
  'INVALID_INPUT', 'UNAUTHORIZED', 'CONTEXT_NOT_FOUND', 'CONTEXT_TYPE_MISMATCH',
  'DATABASE_BUSY', 'DATABASE_ERROR',
])

const MSG = {
  INVALID_INPUT: '推荐参数不合法',
  UNAUTHORIZED: '未授权的调用来源',
  CONTEXT_NOT_FOUND: '推荐上下文实体不存在',
  CONTEXT_TYPE_MISMATCH: '推荐上下文类型不匹配',
  DATABASE_BUSY: '数据库忙，请稍后重试',
  DATABASE_ERROR: '推荐服务暂时不可用，请稍后重试',
}

const RECOMMENDATIONS_DISABLED_WARNING = 'RECOMMENDATIONS_DISABLED'

/** settings 表 SQL：固定字面量，用户输入绝不进入 SQL */
const SETTINGS_SELECT_SQL = `SELECT jsonData FROM settings WHERE id='main'`

// ============================================================================
// 模块级状态
// ============================================================================

/** 重复注册保护 */
let registered = false

// ============================================================================
// 错误折叠（脱敏）
// ============================================================================

function unauthorized() { return { ok: false, code: 'UNAUTHORIZED', message: MSG.UNAUTHORIZED } }

function fail(code) {
  const c = PUBLIC_ERROR_CODES.has(code) ? code : 'DATABASE_ERROR'
  return { ok: false, code: c, message: MSG[c] }
}

function disabledResponse() {
  return { ok: true, data: { hits: [], total: 0, disabled: true, warnings: [RECOMMENDATIONS_DISABLED_WARNING] } }
}

/**
 * 把捕获到的异常折叠为公开安全响应。
 * 优先级：SQLITE_BUSY → DATABASE_BUSY；公开错误码直通；其余一律 DATABASE_ERROR。
 * TEST_DB_NOT_CONFIGURED 穿透（fail-closed），绝不回退真实 SaveData。
 */
function mapPublicError(err) {
  if (err && err.message === 'TEST_DB_NOT_CONFIGURED') throw err
  if (err && err.code === 'SQLITE_BUSY') return fail('DATABASE_BUSY')
  if (err && err.code && PUBLIC_ERROR_CODES.has(err.code)) return fail(err.code)
  return fail('DATABASE_ERROR')
}

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }

// ============================================================================
// Round 3: excludeEntityKeys / tagPenalties 严格验证（DB 打开前，fail-closed）
// ============================================================================

const ALLOWED_IDENTITIES = new Set([
  'games','software','manga','singleImage','video','videoFolder','novel','website','audio','audioFolder','other',
])

function hasControlChar(s) { for (const ch of s) { const cp = ch.codePointAt(0); if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return true } return false }

/**
 * 前端 tagCanonical 的镜像（不得 import Electron CJS，与 canonicalizeTag 管线一致）
 */
function canonicalizeTagElectron(raw) {
  if (typeof raw !== 'string') return null
  const n = raw.normalize('NFC').trim()
  if (n.length === 0 || hasControlChar(n) || Array.from(n).length > 100) return null
  const lower = n.replace(/[A-Z]/g, c => c.toLowerCase()).replace(/[！-～]/g, c => { const cp = c.codePointAt(0); if (cp === 0x3000) return ' '; return String.fromCharCode(cp - 0xfee0) }).replace(/\s+/g, ' ')
  if (lower.length === 0) return null
  return { tagDisplay: n, tagCanonical: lower }
}

function validateExcludeEntityKeys(raw) {
  // null 契约：undefined=未提供（ok 空）；null=非法输入（拒绝）
  if (raw === null) return { ok: false }
  if (raw === undefined) return { ok: true, value: [] }
  if (!Array.isArray(raw)) return { ok: false }
  if (raw.length > 2000) return { ok: false } // 硬上限
  const result = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 256) return { ok: false }
    if (hasControlChar(item)) return { ok: false }
    // 按前缀截取解析
    let parsed = false
    if (item.startsWith('resource::')) {
      const rest = item.slice('resource::'.length)
      const sepIdx = rest.indexOf('::')
      if (sepIdx <= 0) return { ok: false }
      const identity = rest.slice(0, sepIdx)
      const resourceId = rest.slice(sepIdx + 2)
      if (!resourceId || !ALLOWED_IDENTITIES.has(identity)) return { ok: false }
      parsed = true
    } else if (item.startsWith('folder::')) {
      const id = item.slice('folder::'.length)
      if (!id) return { ok: false }
      parsed = true
    } else if (item.startsWith('group::')) {
      const id = item.slice('group::'.length)
      if (!id) return { ok: false }
      parsed = true
    }
    if (!parsed) return { ok: false }
    if (!seen.has(item)) { seen.add(item); result.push(item) }
  }
  if (result.length > 200) return { ok: false }
  return { ok: true, value: result }
}

const DANGEROUS_KEYS = new Set(['__proto__','prototype','constructor'])

function validateTagPenalties(raw) {
  // null 契约：undefined=未提供（ok {}）；null=非法输入（拒绝）
  if (raw === null) return { ok: false }
  if (raw === undefined) return { ok: true, value: {} }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false }
  const proto = Object.getPrototypeOf(raw)
  if (proto !== Object.prototype && proto !== null) return { ok: false }
  const ownKeys = Reflect.ownKeys(raw)
  if (ownKeys.length > 50) return { ok: false }
  for (const key of ownKeys) {
    if (typeof key !== 'string') return { ok: false }
    const desc = Object.getOwnPropertyDescriptor(raw, key)
    if (!desc || !desc.enumerable || !('value' in desc)) return { ok: false }
    if (DANGEROUS_KEYS.has(key)) return { ok: false }
    const c = canonicalizeTagElectron(key)
    if (!c || c.tagCanonical !== key) return { ok: false }
    if (DANGEROUS_KEYS.has(c.tagCanonical)) return { ok: false }
  }
  const result = Object.create(null)
  for (const key of ownKeys) {
    if (typeof key !== 'string') continue
    const val = raw[key]
    if (typeof val !== 'number' || !Number.isFinite(val)) return { ok: false }
    if (val < 0 || val > 0.99) return { ok: false }
    result[key] = val
  }
  return { ok: true, value: result }
}

// ============================================================================
// DB factory（测试注入 seam，fail-closed）
// ============================================================================

let __dbFactory = null
function __setDbFactory(f) { __dbFactory = f }
function __resetDbFactory() { __dbFactory = null }
function openDb() {
  if (__dbFactory) return __dbFactory()
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') {
    throw new Error('TEST_DB_NOT_CONFIGURED')
  }
  const Database = require('better-sqlite3')
  const { getDatabasePath } = require('../database/sqlite')
  return new Database(getDatabasePath())
}

// ============================================================================
// AvailabilityResolver（复用现有 async availability-resolver + storage-resolver）
// ============================================================================

let __availResolverOverride = null
function __setAvailabilityResolver(r) { __availResolverOverride = r }
function getAvailabilityResolver() {
  if (__availResolverOverride) return __availResolverOverride
  return createAsyncAvailabilityResolver({ listVolumes: listStorageVolumes })
}

// ============================================================================
// settings 读取（#C1 / #C3 共用；只访问 settings 表）
// ============================================================================

/**
 * 读取推荐开关。连接由调用方打开/关闭，本函数只做一次 settings 查询。
 * 键缺失 / JSON 解析失败 → 默认开启（true）。
 * @returns {boolean}
 */
function readRecommendationsEnabled(db) {
  let row = null
  try {
    row = db.prepare(SETTINGS_SELECT_SQL).get()
  } catch (err) {
    // 表缺失或查询异常：不在这里吞掉 SQLITE_BUSY / 未知异常——
    // 交给调用方 mapPublicError 折叠（DATABASE_BUSY / DATABASE_ERROR）
    throw err
  }
  if (!row || typeof row.jsonData !== 'string') return true
  let parsed = null
  try {
    parsed = JSON.parse(row.jsonData)
  } catch (_) {
    return true // settings JSON 异常 → 与键缺失一致，默认开启
  }
  if (!parsed || typeof parsed !== 'object') return true
  const rec = parsed.recommendations
  if (!rec || typeof rec !== 'object') return true
  return rec.enabled !== false
}

/**
 * 打开独立连接 → 读开关 → finally 真实关闭。
 * 任何异常（SQLITE_BUSY / 未知）上抛，由 mapPublicError 折叠。
 * @returns {boolean}
 */
function checkRecommendationsEnabled() {
  const db = openDb()
  try {
    return readRecommendationsEnabled(db)
  } finally {
    try { if (db && db.open) db.close() } catch (_) {}
  }
}

// ============================================================================
// 注册
// ============================================================================

/**
 * @param {{ handle: Function }} ipcMain
 * @returns {{ channels: string[] }}
 */
function registerRecommendationIpcHandlers(ipcMain) {
  if (registered) throw new Error('ALREADY_REGISTERED')
  if (!ipcMain || typeof ipcMain.handle !== 'function') throw new Error('INVALID_IPC_MAIN')
  registered = true

  // ---- recommend-query：本地 Tag 相似推荐（只读） ----
  secureHandle(ipcMain, 'recommend-query', async (event, rawInput) => {
    // 步骤 1a：senderFrame 首先执行（0 数据库访问）
    if (!validateSenderFrame(event)) return unauthorized()
    // 步骤 1b：完整纯输入验证（单一事实来源 normalizeRecommendationInput）。
    // 只用它判断输入是否合法：非法输入在 C1 settings 读取前返回 INVALID_INPUT，
    // 0 数据库访问、0 listVolumes、0 availabilityResolver 调用。
    // 注意：此处不把规范化结果传给 service —— 校验成功后把原始 rawInput 交给
    // service.query，由其内部的同一函数做正式规范化。这样两次调用处理的是同一份
    // 原始输入（全零权重回退默认 + weights_all_zero_fallback 警告不会丢失），
    // 且 service.query 绝不信任调用方传入的"已规范化对象"或伪造的 warnings。
    const nres = normalizeRecommendationInput(rawInput)
    if (!nres.ok) return fail('INVALID_INPUT')

    // Round 3: excludeEntityKeys / tagPenalties 严格验证（DB 打开前，fail-closed）
    const eeRes = validateExcludeEntityKeys(rawInput.excludeEntityKeys)
    if (!eeRes.ok) return fail('INVALID_INPUT')
    const tpRes = validateTagPenalties(rawInput.tagPenalties)
    if (!tpRes.ok) return fail('INVALID_INPUT')

    try {
      // 步骤 2：第一次 settings 检查（连接 #C1，只访问 settings 表）
      const enabled1 = checkRecommendationsEnabled()
      if (!enabled1) return disabledResponse()

      // 步骤 3–13：Round 1 已验收核心（连接 #C2 由 service 内部打开/关闭；
      // 传入原始 rawInput，service.query 复用同一 normalizeRecommendationInput 做正式规范化）
      const service = createRecommendationService({
        acquireDb: openDb,
        availabilityResolver: getAvailabilityResolver(),
      })
      const r = await service.query(rawInput)

      // 业务错误只公开允许的错误码
      if (!r.ok) return fail(r.code)

      // 步骤 14：第二次 settings 检查（连接 #C3）——计算期间开关被关闭 → 丢弃结果
      const enabled2 = checkRecommendationsEnabled()
      if (!enabled2) return disabledResponse()

      // 步骤 15：返回已 strip/sanitize 的公开结果
      return {
        ok: true,
        data: {
          hits: r.data.hits,
          total: r.data.total,
          disabled: false,
          warnings: r.data.warnings || [],
        },
      }
    } catch (err) {
      return mapPublicError(err)
    }
  })

  return { channels: ['recommend-query'] }
}

/** 测试专用：复位模块级注册状态（不触碰 ipcMain 本身） */
function __unregisterForTests() {
  registered = false
}

module.exports = {
  registerRecommendationIpcHandlers,
  __unregisterForTests,
  __setDbFactory,
  __resetDbFactory,
  __setAvailabilityResolver,
  readRecommendationsEnabled,
  mapPublicError,
  PUBLIC_ERROR_CODES,
  // Round 3: 输入验证函数导出（测试用）
  validateExcludeEntityKeys,
  validateTagPenalties,
}
