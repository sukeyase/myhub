/**
 * Search IPC Handlers — Phase 17 Round 3（跨进程接线）
 *
 * 注册：
 *   - search-query          全局搜索（调用现有 createGlobalSearchService）
 *   - search-tag-reconcile  Tag 索引重建（调用现有 tag-index-repository rebuildAll）
 *
 * 安全约束：
 *   - 所有入口先 validateSenderFrame(event)
 *   - reconcile 互斥：reconcile 运行时 search-query 快速返回 DATABASE_BUSY；
 *     第二次 reconcile 返回 RECONCILE_BUSY
 *   - search-tag-reconcile 必须携带 sourceOpId（UUID v4）
 *   - 未知异常统一脱敏（mapPublicError），绝不透传 SQLite 路径、SQL、堆栈或真实文件路径
 *   - 表名/身份白名单全部在 service/repository 内派生；用户输入不会成为 SQL 表名
 *   - 测试环境无 db factory 注入 → fail-closed（TEST_DB_NOT_CONFIGURED），绝不打开真实 SaveData
 *   - 注册可测试：重复注册抛错，__unregisterForTests 复位模块状态
 *
 * 复用（禁止复制实现）：
 *   - createGlobalSearchService          electron/services/global-search-service.js
 *   - createAvailabilityResolver         electron/services/availability-resolver.js
 *   - listStorageVolumes                 electron/services/storage-resolver.js
 *   - tag-index-repository rebuildAll    electron/database/tag-index-repository.js
 */

const crypto = require('crypto')

const { validateSenderFrame } = require('../utils/validate-sender-frame')
const { secureHandle } = require('../utils/ipc-gate')
const { createGlobalSearchService } = require('../services/global-search-service')
const { createAvailabilityResolver } = require('../services/availability-resolver')
const { listStorageVolumes } = require('../services/storage-resolver')
const tagIndexRepository = require('../database/tag-index-repository')
const { createCategoriesChangedBroadcaster } = require('./category-change-events')

// ============================================================================
// 常量
// ============================================================================

const SOURCE_OP_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const PUBLIC_ERROR_CODES = new Set([
  'INVALID_INPUT', 'UNAUTHORIZED', 'INVALID_CURSOR',
  'DATABASE_BUSY', 'RECONCILE_BUSY', 'DATABASE_ERROR',
])

const MSG = {
  INVALID_INPUT: '搜索参数不合法',
  UNAUTHORIZED: '未授权的调用来源',
  INVALID_CURSOR: '分页游标已失效，请从第一页重新搜索',
  DATABASE_BUSY: '数据库忙，请稍后重试',
  RECONCILE_BUSY: '索引维护正在进行，请稍后重试',
  DATABASE_ERROR: '搜索失败，请稍后重试',
}

// ============================================================================
// 模块级状态
// ============================================================================

/** reconcile 互斥标志：reconcile 运行时 search-query 快速失败 */
let reconcileRunning = false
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

/**
 * 把捕获到的异常折叠为公开安全响应。
 * 优先级：SQLITE_BUSY → DATABASE_BUSY；公开错误码直通；其余一律 DATABASE_ERROR。
 * 绝不泄漏 err.message、SQL、绝对路径或堆栈。
 */
function mapPublicError(err) {
  if (err && err.code === 'SQLITE_BUSY') return fail('DATABASE_BUSY')
  if (err && err.code && PUBLIC_ERROR_CODES.has(err.code)) return fail(err.code)
  return fail('DATABASE_ERROR')
}

function validateSourceOpId(opId) {
  return typeof opId === 'string' && opId.length === 36 && SOURCE_OP_ID_RE.test(opId)
}

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }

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
// AvailabilityResolver（复用现有 availability-resolver + storage-resolver）
// ============================================================================

let __availResolverOverride = null
function __setAvailabilityResolver(r) { __availResolverOverride = r }
function getAvailabilityResolver() {
  if (__availResolverOverride) return __availResolverOverride
  return createAvailabilityResolver({ listVolumes: listStorageVolumes })
}

// ============================================================================
// 注册
// ============================================================================

/**
 * @param {{ handle: Function }} ipcMain
 * @param {{ getAllWindows?: () => Electron.BrowserWindow[] }} [deps]
 * @returns {{ channels: string[] }}
 */
function registerSearchIpcHandlers(ipcMain, deps = {}) {
  if (registered) throw new Error('ALREADY_REGISTERED')
  if (!ipcMain || typeof ipcMain.handle !== 'function') throw new Error('INVALID_IPC_MAIN')
  registered = true
  const broadcast = createCategoriesChangedBroadcaster(deps.getAllWindows)

  // ---- search-query：全局搜索（只读） ----
  secureHandle(ipcMain, 'search-query', async (event, rawQuery) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (rawQuery !== undefined && rawQuery !== null && !isPlainObject(rawQuery)) return fail('INVALID_INPUT')
    // reconcile 互斥：索引维护期间快速失败
    if (reconcileRunning) return fail('DATABASE_BUSY')
    try {
      const service = createGlobalSearchService({
        acquireDb: openDb,
        availabilityResolver: getAvailabilityResolver(),
      })
      const r = await service.search(rawQuery || {})
      // service 层校验失败（INVALID_INPUT / INVALID_CURSOR）→ 折叠为公开错误码
      if (r.error) return fail(r.error)
      return {
        ok: true,
        data: {
          hits: r.hits,
          total: r.total,
          nextCursor: r.nextCursor,
          facets: r.facets,
          warnings: r.warnings || [],
        },
      }
    } catch (err) {
      return mapPublicError(err)
    }
  })

  // ---- search-tag-reconcile：Tag 索引重建（互斥写操作） ----
  secureHandle(ipcMain, 'search-tag-reconcile', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !validateSourceOpId(input.sourceOpId)) return fail('INVALID_INPUT')
    if (reconcileRunning) return fail('RECONCILE_BUSY')
    reconcileRunning = true
    try {
      const repo = tagIndexRepository.createTagIndexRepository({ acquireDb: openDb })
      // revision 一律由主进程生成：renderer 传入的任意值（含超长/控制字符）被忽略，
      // 不允许 renderer 指定持久化 revision
      const revision = `rebuild-${crypto.randomUUID()}`
      // await 保证互斥标志覆盖整个 rebuild 周期（better-sqlite3 同步实现，await 无阻塞影响）
      const stats = await repo.rebuildAll(revision)
      broadcast('tags')
      return {
        ok: true,
        data: {
          indexedRows: stats.indexedRows,
          skippedInvalidTags: stats.skippedInvalidTags,
          skippedInvalidEntities: stats.skippedInvalidEntities,
          revision: stats.revision,
        },
      }
    } catch (err) {
      return mapPublicError(err)
    } finally {
      reconcileRunning = false
    }
  })

  return { channels: ['search-query', 'search-tag-reconcile'] }
}

/** 测试专用：复位模块级注册状态与互斥标志（不触碰 ipcMain 本身） */
function __unregisterForTests() {
  registered = false
  reconcileRunning = false
}

module.exports = {
  registerSearchIpcHandlers,
  __unregisterForTests,
  __setDbFactory,
  __resetDbFactory,
  __setAvailabilityResolver,
  validateSourceOpId,
  mapPublicError,
  PUBLIC_ERROR_CODES,
}
