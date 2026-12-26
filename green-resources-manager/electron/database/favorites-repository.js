/**
 * Phase 12: 收藏中心数据仓库
 *
 * - listFavorites: 跨表查询 isFavorite=true 的资源行（malformed JSON 安全：
 *   json_valid COUNT + CASE 保护式候选查询，绝不对损坏 JSON 调 json_extract）
 * - setFavorite: 修改既有资源 isFavorite 的唯一权威入口（IMMEDIATE 写事务内
 *   SELECT → 身份校验 → 参数化 UPDATE 单键；十步流程见设计报告 §6.3）
 *
 * 错误码全部脱敏（PUBLIC_ERROR_CODES），未知异常折叠为 DATABASE_ERROR，
 * 绝不向渲染进程透传驱动 err.message。
 *
 * 测试通过 __setDbFactory 注入临时数据库工厂；禁止访问真实 SaveData。
 */

const { RESOURCE_TABLES } = require('./resource-table-map')
const { assertOrdinaryLibraryWrite } = require('./library-policy-repository')
const {
  canonicalResourceIdentity,
  identityToTableName,
  LEAF_IDENTITIES,
  TABLE_LEGACY_DEFAULT_TYPE,
} = require('./resource-identity')
const { getDatabasePath } = require('./sqlite')

const FAVORITABLE_IDENTITIES = new Set([...LEAF_IDENTITIES, 'videoFolder'])
const FAVORITES_QUERY_TABLES = Object.freeze([...RESOURCE_TABLES])

/** 全局返回上限（截断前先全局排序） */
const FAVORITES_MAX_ITEMS = 2000

/** pageId 白名单正则（内置页与 custom-<epoch>-<hex8> 形自定义页） */
const PAGE_ID_RE = /^[a-z0-9][a-z0-9-]*$/
const PAGE_ID_MAX_LEN = 64
const PAGE_IDS_MAX_COUNT = 128

/** 公开错误码（favorite-set 与 favorites-list 合集） */
const PUBLIC_ERROR_CODES = new Set([
  'INVALID_INPUT',
  'INVALID_RESOURCE_TYPE',
  'UNSUPPORTED_RESOURCE_TYPE',
  'RESOURCE_TYPE_MISMATCH',
  'RESOURCE_NOT_FOUND',
  'UNAUTHORIZED',
  'LIBRARY_POLICY_DENIED',
  'DATABASE_BUSY',
  'DATABASE_ERROR',
])


const PUBLIC_MESSAGES = {
  LIBRARY_POLICY_DENIED: '资源不属于当前普通库。',
  INVALID_INPUT: '缺少必填参数或参数类型错误',
  INVALID_RESOURCE_TYPE: '不支持的资源类型',
  UNSUPPORTED_RESOURCE_TYPE: '该类型不支持收藏',
  RESOURCE_TYPE_MISMATCH: '资源类型与目标数据不一致',
  RESOURCE_NOT_FOUND: '资源不存在',
  UNAUTHORIZED: '未授权的调用来源',
  DATABASE_BUSY: '数据库忙，请稍后重试',
  DATABASE_ERROR: '收藏操作失败，请稍后重试',
}

/**
 * 构造脱敏失败结果
 * @param {string} code
 * @returns {{ ok: false, code: string, message: string }}
 */
function fail(code) {
  const c = PUBLIC_ERROR_CODES.has(code) ? code : 'DATABASE_ERROR'
  return { ok: false, code: c, message: PUBLIC_MESSAGES[c] }
}

// ---------------------------------------------------------------------------
// 连接工厂（测试注入 seam）
// ---------------------------------------------------------------------------

let dbFactory = null

function defaultDbFactory() {
  const Database = require('better-sqlite3')
  return new Database(getDatabasePath())
}

function __setDbFactory(factory) { dbFactory = factory }
function __resetDbFactory() { dbFactory = null }

function acquireDb() {
  return dbFactory ? dbFactory() : defaultDbFactory()
}

// ---------------------------------------------------------------------------
// listFavorites
// ---------------------------------------------------------------------------

/**
 * pageId → 派生页面索引表名；非法返回 null。
 * pageId 原始形式在任何情况下不进 SQL：进 SQL 的只有正则校验 + 固定替换后的派生名。
 * @param {string} pageId
 * @returns {string|null}
 */
function pageIdToPageTableName(pageId) {
  if (typeof pageId !== 'string') return null
  if (pageId.length < 1 || pageId.length > PAGE_ID_MAX_LEN) return null
  if (!PAGE_ID_RE.test(pageId)) return null
  return `${pageId.replace(/-/g, '_')}_page`
}

/**
 * 参数化确认表是否存在
 */
function tableExists(db, tableName) {
  const row = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
    .get(tableName)
  return !!row
}

/**
 * 校验 listFavorites 输入。
 * @returns {{ ok: true, pageIds: string[], types: string[]|null }
 *          |{ ok: false, code: string }}
 */
function validateListInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  const { pageIds, types } = input
  if (!Array.isArray(pageIds) || pageIds.length === 0 || pageIds.length > PAGE_IDS_MAX_COUNT) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  for (const p of pageIds) {
    if (typeof p !== 'string') return { ok: false, code: 'INVALID_INPUT' }
  }
  let normalizedTypes = null
  if (types !== undefined && types !== null) {
    if (!Array.isArray(types) || types.length === 0) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    normalizedTypes = []
    for (const t of types) {
      const identity = canonicalResourceIdentity(t)
      if (!identity || !FAVORITABLE_IDENTITIES.has(identity)) {
        return { ok: false, code: 'INVALID_RESOURCE_TYPE' }
      }
      normalizedTypes.push(identity)
    }
  }
  // 去重保序
  const seen = new Set()
  const dedupedPageIds = []
  for (const p of pageIds) {
    if (!seen.has(p)) { seen.add(p); dedupedPageIds.push(p) }
  }
  return { ok: true, pageIds: dedupedPageIds, types: normalizedTypes }
}

/**
 * 跨表查询全部有效收藏行。
 *
 * @param {{ pageIds: string[], types?: string[] }} input
 * @returns {{ ok: true, data: { items: Array<{id:string,resourceType:string,pageId:string,jsonData:object}>,
 *             total: number, truncated: boolean, skippedOrphans: number,
 *             skippedPageIds: string[], skippedInvalidRows: number } }
 *          |{ ok: false, code: string, message: string }}
 */
function listFavorites(input) {
  const validated = validateListInput(input)
  if (!validated.ok) return fail(validated.code)

  let db = null
  try {
    db = acquireDb()

    // ---- 1. 页面索引映射：(canonicalTable::resourceId) → pageId，按调用方顺序先到先得 ----
    const skippedPageIds = []
    const pageOwner = new Map()
    for (const pageId of validated.pageIds) {
      const pageTable = pageIdToPageTableName(pageId)
      if (!pageTable || !tableExists(db, pageTable)) {
        skippedPageIds.push(pageId)
        continue
      }
      const rows = db.prepare(`SELECT resourceType, resourceId FROM "${pageTable}"`).all()
      for (const r of rows) {
        const rt = r.resourceType ?? r.resourcetype
        const rid = r.resourceId ?? r.resourceid
        if (!rt || !rid) continue
        // 页面索引的 resourceType 历史上可能是表名（savePageResources 写 dbTableName）
        // 或类型别名（addResourceToPage 透传）—— 统一归一到规范表名作为键
        const indexIdentity = canonicalResourceIdentity(rt)
        const indexTable = indexIdentity ? identityToTableName(indexIdentity) : null
        if (!indexTable) continue
        const key = `${indexTable}::${rid}`
        if (!pageOwner.has(key)) pageOwner.set(key, pageId)
      }
    }

    // ---- 2. 逐表收集候选（json_valid 保护式，无逐表 LIMIT）+ 损坏行计数 ----
    let skippedInvalidRows = 0
    const validRows = []
    const queryTables = validated.types
      ? FAVORITES_QUERY_TABLES.filter((t) =>
          validated.types.some((identity) => identityToTableName(identity) === t))
      : FAVORITES_QUERY_TABLES

    for (const table of queryTables) {
      if (!tableExists(db, table)) continue

      // (a) 损坏行统计（json_valid=0 的行无从判断收藏状态，一律计入并外显）
      const badCount = db
        .prepare(`SELECT COUNT(*) AS count FROM "${table}" WHERE json_valid(jsonData) = 0`)
        .get()
      skippedInvalidRows += (badCount && badCount.count) || 0

      // (b) 合法 JSON 且可能收藏的候选（CASE 短路：绝不对损坏 JSON 调 json_extract）
      const candidates = db
        .prepare(
          `SELECT id, jsonData, timestamp, version FROM "${table}"
           WHERE CASE
             WHEN json_valid(jsonData) = 1
             THEN json_extract(jsonData, '$.isFavorite')
             ELSE 0
           END = 1`
        )
        .all()

      // ---- 3. JS 行级验证（audioFolder 排除仅在此完成） ----
      for (const row of candidates) {
        let obj
        try {
          obj = JSON.parse(row.jsonData)
        } catch (_) {
          skippedInvalidRows++
          continue
        }
        if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
          skippedInvalidRows++
          continue
        }
        const rawType = obj.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[table]
        const identity = canonicalResourceIdentity(rawType)
        if (!identity) { skippedInvalidRows++; continue }
        if (!FAVORITABLE_IDENTITIES.has(identity)) { skippedInvalidRows++; continue }
        if (identityToTableName(identity) !== table) { skippedInvalidRows++; continue }
        if (!(obj.isFavorite === true || obj.isFavorite === 1)) { skippedInvalidRows++; continue }
        if (validated.types && !validated.types.includes(identity)) continue
        validRows.push({ table, id: String(row.id), identity, obj })
      }
    }

    // ---- 4. 页面归属，排除孤儿 ----
    let skippedOrphans = 0
    const owned = []
    for (const row of validRows) {
      const pageId = pageOwner.get(`${row.table}::${row.id}`)
      if (!pageId) { skippedOrphans++; continue }
      owned.push({ ...row, pageId })
    }

    // ---- 5. 全局排序：addedDate DESC（缺失视为最旧），次级稳定键 (表, id) 升序 ----
    owned.sort((a, b) => {
      const da = typeof a.obj.addedDate === 'string' ? a.obj.addedDate : ''
      const dbv = typeof b.obj.addedDate === 'string' ? b.obj.addedDate : ''
      if (da !== dbv) return da < dbv ? 1 : -1
      const ka = `${a.table}::${a.id}`
      const kb = `${b.table}::${b.id}`
      return ka < kb ? -1 : ka > kb ? 1 : 0
    })

    // ---- 6/7. total = 截断前全部有效、可导航收藏数；全局 slice ----
    const total = owned.length
    const truncated = total > FAVORITES_MAX_ITEMS
    const items = owned.slice(0, FAVORITES_MAX_ITEMS).map((r) => ({
      id: r.id,
      resourceType: r.identity,
      pageId: r.pageId,
      jsonData: r.obj,
    }))

    return {
      ok: true,
      data: { items, total, truncated, skippedOrphans, skippedPageIds, skippedInvalidRows },
    }
  } catch (err) {
    console.error('[Favorites] listFavorites 失败:', err && err.message)
    if (err && err.code === 'SQLITE_BUSY') return fail('DATABASE_BUSY')
    return fail('DATABASE_ERROR')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// setFavorite（十步流程，IMMEDIATE 写事务）
// ---------------------------------------------------------------------------

/**
 * 修改既有资源 isFavorite 的唯一权威入口。
 *
 * @param {{ resourceType: string, resourceId: string, isFavorite: boolean }} input
 * @returns {{ ok: true, data: { resourceType: string, resourceId: string, isFavorite: boolean } }
 *          |{ ok: false, code: string, message: string }}
 */
function setFavorite(input, { openDatabase = acquireDb } = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const { resourceType, resourceId, isFavorite } = input
  if (typeof resourceType !== 'string' || resourceType.trim() === '') {
    return fail('INVALID_INPUT')
  }
  if (typeof resourceId !== 'string' || resourceId.trim() === '' || resourceId.length > 256) {
    return fail('INVALID_INPUT')
  }
  if (typeof isFavorite !== 'boolean') {
    return fail('INVALID_INPUT')
  }

  // 步骤 1-2: 规范化请求身份
  const requestedIdentity = canonicalResourceIdentity(resourceType)
  if (!requestedIdentity) return fail('INVALID_RESOURCE_TYPE')

  // 步骤 3: 请求身份不支持收藏 → 查库前拒绝
  if (!FAVORITABLE_IDENTITIES.has(requestedIdentity)) return fail('UNSUPPORTED_RESOURCE_TYPE')

  // 步骤 4: 安全表名
  const table = identityToTableName(requestedIdentity)
  if (!table) return fail('INVALID_RESOURCE_TYPE')

  let db = null
  try {
    db = openDatabase()

    let outcome = null
    const run = db.transaction(() => {
      assertOrdinaryLibraryWrite(db, input)
      // 步骤 5: SELECT 既有行（写锁内）
      const row = db
        .prepare(`SELECT id, jsonData, timestamp, version FROM "${table}" WHERE id = ?`)
        .get(resourceId)
      if (!row) { outcome = fail('RESOURCE_NOT_FOUND'); return }

      // 步骤 6: 库内真实身份
      let obj
      try {
        obj = JSON.parse(row.jsonData)
      } catch (_) {
        outcome = fail('RESOURCE_TYPE_MISMATCH')
        return
      }
      if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
        outcome = fail('RESOURCE_TYPE_MISMATCH')
        return
      }
      const realTypeRaw = obj.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[table]
      const realIdentity = canonicalResourceIdentity(realTypeRaw)

      // 步骤 7: 真实身份未知或与当前表不兼容
      if (!realIdentity || identityToTableName(realIdentity) !== table) {
        outcome = fail('RESOURCE_TYPE_MISMATCH')
        return
      }
      // 步骤 8: 库内真实身份不支持收藏（伪造 audio 请求无效）
      if (!FAVORITABLE_IDENTITIES.has(realIdentity)) {
        outcome = fail('UNSUPPORTED_RESOURCE_TYPE')
        return
      }
      // 步骤 9: 请求身份必须与真实身份完全一致
      if (requestedIdentity !== realIdentity) {
        outcome = fail('RESOURCE_TYPE_MISMATCH')
        return
      }

      assertOrdinaryLibraryWrite(db, obj)

      // 步骤 10: 只改 isFavorite，参数化 UPDATE；version 不在 SET 中逐字保持
      obj.isFavorite = isFavorite
      db.prepare(`UPDATE "${table}" SET jsonData = ?, timestamp = ? WHERE id = ?`)
        .run(JSON.stringify(obj), new Date().toISOString(), resourceId)

      outcome = {
        ok: true,
        data: { resourceType: realIdentity, resourceId, isFavorite },
      }
    })
    run.immediate()

    return outcome || fail('DATABASE_ERROR')
  } catch (err) {
    if (err?.bizCode === 'LIBRARY_POLICY_DENIED') return fail(err.bizCode)
    console.error('[Favorites] setFavorite 失败:', err && err.message)
    if (err && err.code === 'SQLITE_BUSY') return fail('DATABASE_BUSY')
    return fail('DATABASE_ERROR')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

module.exports = {
  FAVORITES_QUERY_TABLES,
  FAVORITES_MAX_ITEMS,
  PUBLIC_ERROR_CODES,
  pageIdToPageTableName,
  listFavorites,
  setFavorite,
  __setDbFactory,
  __resetDbFactory,
}
