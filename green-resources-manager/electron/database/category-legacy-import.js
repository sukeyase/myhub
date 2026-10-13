/**
 * Phase 13: 遗留分类数据导入（逻辑单元 + 持久化状态机 + pending 补齐）
 *
 * 七类旧来源（设计报告 §4.3）：
 *   S1 page-config          configs/pages/*.json（当前生效显示元数据，系统分类一次性应用）
 *   S2 page-order           configs/pages/pageOrder.json（系统 sortOrder/isHidden 一次性应用）
 *   S3 settings-pages-json  SaveData/Settings/pages.json（旧 CustomPageManager）
 *   S4 sqlite-pages-table   SQLite 遗留 pages 表
 *   S5 page-index-members   动态 <pageId>_page 表成员
 *   S6 page-data-json       SaveData/pages/<pageId>.json 成员
 *   S7 custom-pages-dir     SaveData/CustomPages/<pageId>/（只记录存在，不解析）
 *
 * 核心不变量：
 * - 同一旧 pageId（legacyPageKey）跨 S3/S4/S5/S6 只对应一个逻辑单元、至多一个 categoryId。
 * - tombstone 是单元级终态：删除分类后，任何来源（含此后才出现的新来源）只记
 *   skipped(TOMBSTONED)，绝不复活分类、绝不回写成员。
 * - skipped(NO_REAL_DATA) 是非终态：仅代表"当时没有真实数据"。同一来源
 *   （同一 S5 动态表 / 同一 S6 文件）后来出现有效数据时，下次启动重新评估并
 *   正常导入（恰好一个合法 custom-* 分类）；仅重扫 NO_REAL_DATA 来源，
 *   consumed 来源不重扫。tombstone 优先级高于本规则。
 * - 日志脱敏：console 输出只含固定模块标签、操作标签与受控错误码，
 *   不含 err.message / 路径 / SQL / 驱动信息 / 用户可控 pageId。
 * - 单元成功导入：categories + category_members + category_pending_members +
 *   单元行 + source 行在同一 IMMEDIATE 事务提交；业务错误整体回滚；
 *   回滚完成后用独立短事务 upsert failed 状态；该写入再失败仅记脱敏日志。
 * - 可恢复缺失成员（RESOURCE_NOT_FOUND / RESOURCE_TYPE_MISMATCH）进 pending，
 *   单元置 partial；reconcilePendingMembers 幂等补齐；仅"身份/resourceId 本身非法"
 *   计入 skippedUnrecoverable。
 * - 所有来源只读；绝不修改/删除任何旧文件或旧表。
 * - 危险遗留 id（连 validateLegacySourcePageId 都不过）不派生任何表名、不扫描其 S5/S6。
 *
 * 测试注入：importLegacySources({ saveDataDir, appConfigDir, nowMs })；
 * 数据库经 category-repository 的 __setDbFactory seam。
 */

'use strict'

const fs = require('fs')
const path = require('path')

const {
  SYSTEM_CATEGORY_IDS,
  SYSTEM_CATEGORY_SEED,
  CUSTOM_CATEGORY_ID_RE,
  validateLegacySourcePageId,
  legacyPageIdToPageTableName,
  generateCustomCategoryId,
} = require('./category-ids')
const {
  canonicalResourceIdentity,
  identityToTableName,
  TABLE_LEGACY_DEFAULT_TYPE,
} = require('./resource-identity')
const repo = require('./category-repository')

const SYSTEM_ID_SET = new Set(SYSTEM_CATEGORY_IDS)

/** 前端页面级 ResourceType（旧 pages.json 的 type 字段）→ 规范身份 */
const PAGE_TYPE_TO_IDENTITY = Object.freeze({
  Game: 'games',
  Software: 'software',
  Image: 'manga',
  Manga: 'manga',
  SingleImage: 'singleImage',
  Video: 'video',
  Anime: 'videoFolder',
  Novel: 'novel',
  Website: 'website',
  Audio: 'audio',
  AudioFolder: 'audioFolder',
  Other: 'other',
})

// ---------------------------------------------------------------------------
// 只读文件工具（全部容错，绝不写回）
// ---------------------------------------------------------------------------

/** 读 JSON 文件：{ ok, data } | { ok:false, reason: 'missing' | 'parse' } */
function readJsonSafe(filePath) {
  let raw
  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch (_) {
    return { ok: false, reason: 'missing' }
  }
  try {
    return { ok: true, data: JSON.parse(raw) }
  } catch (_) {
    return { ok: false, reason: 'parse' }
  }
}

function dirExists(p) {
  try { return fs.statSync(p).isDirectory() } catch (_) { return false }
}

function listDirSafe(p) {
  try { return fs.readdirSync(p) } catch (_) { return [] }
}

function tableExists(db, tableName) {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tableName)
  return !!row
}

/** 提取资源对象上的原始 resourceType（兼容 { value } 包装） */
function extractRawType(obj) {
  if (!obj || typeof obj !== 'object') return null
  const rt = obj.resourceType
  if (rt && typeof rt === 'object' && 'value' in rt) return rt.value
  return rt
}

/** 提取资源对象上的 id（兼容 { value } 包装） */
function extractRawId(obj) {
  if (!obj || typeof obj !== 'object') return null
  const id = obj.id
  if (id && typeof id === 'object' && 'value' in id) return id.value
  return id
}

// ---------------------------------------------------------------------------
// 来源扫描（全部只读）
// ---------------------------------------------------------------------------

/**
 * S1/S2：读取当前生效的页面配置与顺序。
 * @returns {{ byPageId: Map<string, {name, icon, description, identities: string[]}>,
 *            orderByPageId: Map<string, {order:number, isHidden:boolean}>,
 *            unreadableConfigFiles: number, pageOrderState: 'ok'|'missing'|'parse' }}
 */
function scanActiveConfigs(appConfigDir) {
  const pagesDir = path.join(appConfigDir, 'pages')
  const byPageId = new Map()
  const fileToPageId = new Map() // 小写文件名 → pageId
  let unreadableConfigFiles = 0

  for (const name of listDirSafe(pagesDir)) {
    if (!name.toLowerCase().endsWith('.json')) continue
    const lower = name.toLowerCase()
    if (lower === 'pageorder.json') continue
    if (lower.includes('.backup.')) continue
    const parsed = readJsonSafe(path.join(pagesDir, name))
    if (!parsed.ok) { unreadableConfigFiles++; continue }
    const cfg = parsed.data
    if (!cfg || typeof cfg !== 'object' || typeof cfg.id !== 'string') { unreadableConfigFiles++; continue }
    const identities = []
    if (Array.isArray(cfg.resourceTypes)) {
      for (const t of cfg.resourceTypes) {
        const identity = PAGE_TYPE_TO_IDENTITY[t] || canonicalResourceIdentity(t)
        if (identity && identityToTableName(identity) && !identities.includes(identity)) {
          identities.push(identity)
        }
      }
    }
    byPageId.set(cfg.id, {
      name: typeof cfg.name === 'string' ? cfg.name : '',
      icon: typeof cfg.icon === 'string' ? cfg.icon : '',
      description: typeof cfg.description === 'string' ? cfg.description : '',
      identities,
    })
    fileToPageId.set(lower, cfg.id)
  }

  const orderByPageId = new Map()
  let pageOrderState = 'ok'
  const orderParsed = readJsonSafe(path.join(pagesDir, 'pageOrder.json'))
  if (!orderParsed.ok) {
    pageOrderState = orderParsed.reason
  } else if (Array.isArray(orderParsed.data)) {
    for (const entry of orderParsed.data) {
      if (!entry || typeof entry !== 'object' || typeof entry.fileName !== 'string') continue
      const pageId = fileToPageId.get(entry.fileName.toLowerCase()) // 大小写不敏感匹配（规避 P6）
      if (!pageId) continue
      orderByPageId.set(pageId, {
        order: Number.isFinite(entry.order) ? entry.order : null,
        isHidden: entry.isHidden === true,
      })
    }
  } else {
    pageOrderState = 'parse'
  }

  return { byPageId, orderByPageId, unreadableConfigFiles, pageOrderState }
}

/**
 * S3：SaveData/Settings/pages.json。
 * @returns {{ state:'ok'|'missing'|'parse', entries: Array<{id,name,icon,description,type,order,index}> }}
 */
function scanSettingsPagesJson(saveDataDir) {
  const filePath = path.join(saveDataDir, 'Settings', 'pages.json')
  const parsed = readJsonSafe(filePath)
  if (!parsed.ok) return { state: parsed.reason, entries: [] }
  if (!Array.isArray(parsed.data)) return { state: 'parse', entries: [] }
  const entries = []
  parsed.data.forEach((p, index) => {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string') return
    entries.push({
      id: p.id.trim(),
      name: typeof p.name === 'string' ? p.name : '',
      icon: typeof p.icon === 'string' ? p.icon : '',
      description: typeof p.description === 'string' ? p.description : '',
      type: typeof p.type === 'string' ? p.type : '',
      order: Number.isFinite(p.order) ? p.order : null,
      index,
    })
  })
  return { state: 'ok', entries }
}

/** S4：SQLite 遗留 pages 表 */
function scanSqlitePagesTable(db) {
  if (!tableExists(db, 'pages')) return []
  try {
    const rows = db.prepare('SELECT id, name, description, icon, addedDate FROM pages').all()
    return rows
      .filter((r) => typeof r.id === 'string' && r.id.trim().length > 0)
      .map((r) => ({
        id: r.id.trim(),
        name: typeof r.name === 'string' ? r.name : '',
        description: typeof r.description === 'string' ? r.description : '',
        icon: typeof r.icon === 'string' ? r.icon : '',
        addedDate: typeof r.addedDate === 'string' ? r.addedDate : '',
      }))
  } catch (_) {
    return []
  }
}

/** S5：动态 <pageId>_page 表成员（pageId 必须先通过遗留校验，再派生表名） */
function scanPageIndexMembers(db, legacyPageKey) {
  const tableName = legacyPageIdToPageTableName(legacyPageKey)
  if (!tableName) return { available: false, members: [] }
  if (!tableExists(db, tableName)) return { available: false, members: [] }
  try {
    const rows = db.prepare(`SELECT resourceType, resourceId FROM "${tableName}"`).all()
    const members = []
    for (const r of rows) {
      const rt = r.resourceType !== undefined ? r.resourceType : r.resourcetype
      const rid = r.resourceId !== undefined ? r.resourceId : r.resourceid
      members.push({ rawType: rt, resourceId: rid })
    }
    return { available: true, members }
  } catch (_) {
    return { available: false, members: [] }
  }
}

/** S6：SaveData/pages/<pageId>.json 成员 */
function scanPageDataJson(saveDataDir, legacyPageKey) {
  const filePath = path.join(saveDataDir, 'pages', `${legacyPageKey}.json`)
  const parsed = readJsonSafe(filePath)
  if (!parsed.ok) return { state: parsed.reason, members: [] }
  if (!Array.isArray(parsed.data)) return { state: 'parse', members: [] }
  const members = []
  for (const obj of parsed.data) {
    members.push({ rawType: extractRawType(obj), resourceId: extractRawId(obj) })
  }
  return { state: 'ok', members }
}

/** 动态 _page 表反推 pageId（表名 _ → - 双射；仅接受能通过遗留校验的结果） */
function discoverPageIdsFromDynamicTables(db) {
  const out = []
  try {
    const rows = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%\\_page' ESCAPE '\\'"
    ).all()
    for (const r of rows) {
      const base = r.name.slice(0, -'_page'.length)
      const pageId = base.replace(/_/g, '-')
      if (validateLegacySourcePageId(pageId)) out.push(pageId)
    }
  } catch (_) { /* ignore */ }
  return out
}

/** SaveData/pages 目录里的 <pageId>.json 文件名 */
function discoverPageIdsFromPageDataDir(saveDataDir) {
  const out = []
  for (const name of listDirSafe(path.join(saveDataDir, 'pages'))) {
    if (!name.toLowerCase().endsWith('.json')) continue
    out.push(name.slice(0, -'.json'.length))
  }
  return out
}

// ---------------------------------------------------------------------------
// 成员校验（与 category-repository.assertMemberResolvable 同规则，返回分类结果）
// ---------------------------------------------------------------------------

/**
 * @returns {{ kind: 'ok', identity: string }
 *          |{ kind: 'pending', identity: string, reason: 'RESOURCE_NOT_FOUND'|'RESOURCE_TYPE_MISMATCH' }
 *          |{ kind: 'unrecoverable' }}
 */
function classifyLegacyMember(db, rawType, resourceId) {
  const identity = canonicalResourceIdentity(rawType)
  if (!identity) return { kind: 'unrecoverable' }
  const table = identityToTableName(identity)
  if (!table) return { kind: 'unrecoverable' }
  if (typeof resourceId !== 'string' || resourceId.trim().length === 0 || resourceId.length > 256) {
    return { kind: 'unrecoverable' }
  }

  const row = db.prepare(`SELECT jsonData FROM "${table}" WHERE id = ?`).get(resourceId)
  if (!row) return { kind: 'pending', identity, reason: 'RESOURCE_NOT_FOUND' }

  let obj
  try {
    obj = JSON.parse(row.jsonData)
  } catch (_) {
    return { kind: 'pending', identity, reason: 'RESOURCE_TYPE_MISMATCH' }
  }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    return { kind: 'pending', identity, reason: 'RESOURCE_TYPE_MISMATCH' }
  }
  const realTypeRaw = obj.resourceType !== undefined && obj.resourceType !== null
    ? obj.resourceType
    : TABLE_LEGACY_DEFAULT_TYPE[table]
  const realIdentity = canonicalResourceIdentity(realTypeRaw)
  if (!realIdentity || realIdentity !== identity) {
    return { kind: 'pending', identity, reason: 'RESOURCE_TYPE_MISMATCH' }
  }
  return { kind: 'ok', identity }
}

// ---------------------------------------------------------------------------
// 状态表操作（全部走同一连接；调用方控制事务）
// ---------------------------------------------------------------------------

function upsertUnit(db, unit) {
  db.prepare(`
    INSERT INTO category_legacy_units (legacyPageKey, unitKind, categoryId, status, detail, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(legacyPageKey) DO UPDATE SET
      unitKind = excluded.unitKind,
      categoryId = COALESCE(excluded.categoryId, category_legacy_units.categoryId),
      status = excluded.status,
      detail = excluded.detail,
      updatedAt = excluded.updatedAt
  `).run(unit.legacyPageKey, unit.unitKind, unit.categoryId || null, unit.status,
    JSON.stringify(unit.detail || {}), unit.now, unit.now)
}

function upsertSource(db, legacyPageKey, sourceKind, status, detail, now) {
  db.prepare(`
    INSERT INTO category_legacy_sources (legacyPageKey, sourceKind, status, detail, updatedAt)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(legacyPageKey, sourceKind) DO UPDATE SET
      status = excluded.status,
      detail = excluded.detail,
      updatedAt = excluded.updatedAt
  `).run(legacyPageKey, sourceKind, status, JSON.stringify(detail || {}), now)
}

function getUnitRow(db, legacyPageKey) {
  return db.prepare('SELECT * FROM category_legacy_units WHERE legacyPageKey = ?').get(legacyPageKey)
}

function getSourceRow(db, legacyPageKey, sourceKind) {
  return db.prepare(
    'SELECT * FROM category_legacy_sources WHERE legacyPageKey = ? AND sourceKind = ?'
  ).get(legacyPageKey, sourceKind)
}

/**
 * 该来源是否需要处理：
 * - 无记录或 failed → 需要（可恢复失败重试）；
 * - skipped(NO_REAL_DATA) → 需要（非终态：同一来源后来出现真实数据必须在下次启动重新评估）；
 * - consumed / 其余 skipped（TOMBSTONED、SYSTEM_HANDLED_BY_ACTIVE_CONFIG、
 *   SUPERSEDED_BY_SETTINGS_PAGES、NOT_PARSED 等）→ 跳过。
 * 注意：tombstone 是单元级绝对终态，在进入本判定前已被单元级检查拦截。
 */
function sourceNeedsProcessing(db, legacyPageKey, sourceKind) {
  const row = getSourceRow(db, legacyPageKey, sourceKind)
  if (!row) return true
  if (row.status === 'failed') return true
  if (row.status === 'skipped') {
    try {
      const detail = JSON.parse(row.detail || '{}')
      if (detail && detail.reason === 'NO_REAL_DATA') return true
    } catch (_) { /* detail 不可解析：维持跳过，不重扫 */ }
  }
  return false
}

/**
 * 业务事务失败后的独立短事务：upsert failed 状态。
 * 该写入自身失败时仅记脱敏日志（下次启动重新发现，整体幂等）。
 */
function recordUnitFailure(db, legacyPageKey, unitKind, failedSourceKinds, reasonCode, now) {
  try {
    const run = db.transaction(() => {
      const existing = getUnitRow(db, legacyPageKey)
      upsertUnit(db, {
        legacyPageKey,
        unitKind,
        categoryId: existing ? existing.categoryId : null,
        status: 'failed',
        detail: { reason: reasonCode },
        now,
      })
      for (const kind of failedSourceKinds) {
        upsertSource(db, legacyPageKey, kind, 'failed', { reason: reasonCode }, now)
      }
    })
    run.immediate()
  } catch (err) {
    console.error('[CategoryLegacyImport] recordUnitFailure 失败: STATE_WRITE_FAILED（将于下次启动重试）')
  }
}

// ---------------------------------------------------------------------------
// 名称分配（nameKey 冲突后缀规则）
// ---------------------------------------------------------------------------

/**
 * 为导入的分类挑选可用显示名：
 * 先用首选名；nameKey 冲突则追加 `·<id 末 4 位>` 重试一次；再冲突返回 null（NAME_CONFLICT）。
 */
function pickAvailableName(db, preferredName, categoryId, excludeCategoryId) {
  const candidates = []
  const primary = repo.normalizeDisplayName(preferredName)
  if (primary.ok) candidates.push(primary)
  const suffixed = repo.normalizeDisplayName(`${primary.ok ? primary.value : 'legacy'}·${categoryId.slice(-4)}`)
  if (suffixed.ok) candidates.push(suffixed)
  for (const cand of candidates) {
    const clash = db.prepare(
      'SELECT id FROM categories WHERE nameKey = ? AND id <> ?'
    ).get(cand.nameKey, excludeCategoryId || '')
    if (!clash) return cand
  }
  return null
}

// ---------------------------------------------------------------------------
// 主入口：importLegacySources
// ---------------------------------------------------------------------------

/**
 * 扫描全部旧来源并按逻辑单元幂等导入。
 * @param {object} [options]
 * @param {string} [options.saveDataDir]   SaveData 目录（测试注入临时目录）
 * @param {string} [options.appConfigDir]  应用配置根目录（含 pages/；测试注入临时目录）
 * @param {number} [options.nowMs]         时间基准（毫秒；测试注入固定值）
 * @returns {{ ok: boolean, report?: object, code?: string, message?: string }}
 */
function importLegacySources(options = {}) {
  const saveDataDir = typeof options.saveDataDir === 'string'
    ? options.saveDataDir
    : require('./sqlite').getSaveDataDirectory()
  const appConfigDir = typeof options.appConfigDir === 'string'
    ? options.appConfigDir
    : (require('../utils/data-root').isPackagedLinux()
      ? require('../utils/linux-config-overlay').getConfigOverlayRoot()
      : path.join(process.cwd(), 'configs'))
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const now = new Date(nowMs).toISOString()

  const report = {
    units: { imported: 0, partial: 0, skipped: 0, failed: 0, tombstoned: 0 },
    members: { added: 0, pending: 0, skippedUnrecoverable: 0 },
    sources: { consumed: 0, skipped: 0, failed: 0 },
    warnings: [],
  }

  let db = null
  try {
    db = repo.acquireDb()

    // ---------- 只读扫描 ----------
    const active = scanActiveConfigs(appConfigDir)
    if (active.unreadableConfigFiles > 0) {
      report.warnings.push({ code: 'CONFIG_FILES_UNREADABLE', count: active.unreadableConfigFiles })
    }
    const s3 = scanSettingsPagesJson(saveDataDir)
    if (s3.state === 'parse') report.warnings.push({ code: 'LEGACY_PAGES_UNREADABLE' })
    const s4rows = scanSqlitePagesTable(db)

    // ---------- 单元发现 ----------
    /** legacyPageKey → { unitKind, s3Entry?, s4Row? } */
    const unitMap = new Map()
    const ensureUnit = (key) => {
      if (unitMap.has(key)) return unitMap.get(key)
      let unitKind
      if (SYSTEM_ID_SET.has(key)) unitKind = 'system'
      else if (CUSTOM_CATEGORY_ID_RE.test(key)) unitKind = 'custom'
      else unitKind = 'legacy-alias'
      const u = { legacyPageKey: key, unitKind, s3Entry: null, s4Row: null }
      unitMap.set(key, u)
      return u
    }

    for (const id of SYSTEM_CATEGORY_IDS) ensureUnit(id)
    for (const entry of s3.entries) {
      const key = entry.id
      if (key.length === 0 || key.length > 64) continue
      const u = ensureUnit(key)
      if (!u.s3Entry) u.s3Entry = entry
    }
    for (const row of s4rows) {
      const key = row.id
      if (key.length === 0 || key.length > 64) continue
      const u = ensureUnit(key)
      if (!u.s4Row) u.s4Row = row
    }
    for (const key of discoverPageIdsFromDynamicTables(db)) ensureUnit(key)
    for (const key of discoverPageIdsFromPageDataDir(saveDataDir)) {
      if (key.length === 0 || key.length > 64) continue
      ensureUnit(key)
    }

    // ---------- 处理顺序：系统 10 个 → S3 顺序 → 其余按 key 升序 ----------
    const orderedKeys = []
    for (const id of SYSTEM_CATEGORY_IDS) orderedKeys.push(id)
    const s3Order = s3.entries.map((e) => e.id)
    for (const key of s3Order) {
      if (!SYSTEM_ID_SET.has(key) && unitMap.has(key) && !orderedKeys.includes(key)) orderedKeys.push(key)
    }
    const rest = [...unitMap.keys()].filter((k) => !orderedKeys.includes(k)).sort()
    orderedKeys.push(...rest)

    let customSeq = 0

    for (const key of orderedKeys) {
      const unit = unitMap.get(key)
      const existingUnit = getUnitRow(db, key)

      // tombstone：单元级终态——新出现的来源只记 skipped(TOMBSTONED)
      if (existingUnit && existingUnit.status === 'tombstone') {
        report.units.tombstoned++
        const kinds = unit.unitKind === 'system'
          ? ['page-config', 'page-order']
          : ['settings-pages-json', 'sqlite-pages-table', 'page-index-members', 'page-data-json', 'custom-pages-dir']
        const run = db.transaction(() => {
          for (const kind of kinds) {
            if (!getSourceRow(db, key, kind)) {
              upsertSource(db, key, kind, 'skipped', { reason: 'TOMBSTONED' }, now)
              report.sources.skipped++
            }
          }
        })
        run.immediate()
        continue
      }

      if (unit.unitKind === 'system') {
        processSystemUnit(db, key, active, s3, report, now)
      } else {
        customSeq++
        processCustomOrAliasUnit(db, unit, saveDataDir, report, now, nowMs, customSeq)
      }
    }

    return { ok: true, report }
  } catch (err) {
    const reason = err && err.bizCode && repo.PUBLIC_ERROR_CODES.has(err.bizCode) ? err.bizCode : 'IMPORT_ERROR'
    console.error('[CategoryLegacyImport] importLegacySources 失败:', reason)
    return { ok: false, code: 'DATABASE_ERROR', message: '旧分类数据导入失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * 系统单元：S1/S2 一次性应用显示元数据；S3/S4 副本记 skipped；不扫 S5/S6。
 */
function processSystemUnit(db, pageId, active, s3, report, now) {
  const needConfig = sourceNeedsProcessing(db, pageId, 'page-config')
  const needOrder = sourceNeedsProcessing(db, pageId, 'page-order')
  const s3HasEntry = s3.entries.some((e) => e.id === pageId)
  const needS3Mark = s3HasEntry && sourceNeedsProcessing(db, pageId, 'settings-pages-json')
  const s4Has = !!getUnitRowSafeS4(db, pageId)
  const needS4Mark = s4Has && sourceNeedsProcessing(db, pageId, 'sqlite-pages-table')

  if (!needConfig && !needOrder && !needS3Mark && !needS4Mark) return

  try {
    const run = db.transaction(() => {
      const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(pageId)
      if (!row) throw repo.bizError('CATEGORY_NOT_FOUND') // 种子缺失属异常，标 failed 待重试
      const detail = {}

      if (needConfig) {
        const cfg = active.byPageId.get(pageId)
        if (cfg) {
          const seed = SYSTEM_CATEGORY_SEED.find((s) => s.id === pageId)
          const preferred = cfg.name && cfg.name.trim().length > 0 ? cfg.name : (seed ? seed.displayName : pageId)
          const cand = pickAvailableName(db, preferred, pageId, pageId)
          if (cand) {
            db.prepare(`
              UPDATE categories SET displayName = ?, nameKey = ?, icon = ?, description = ?,
                version = version + 1, updatedAt = ?
              WHERE id = ?
            `).run(
              cand.value, cand.nameKey,
              typeof cfg.icon === 'string' && cfg.icon.length > 0 ? cfg.icon : row.icon,
              typeof cfg.description === 'string' ? cfg.description : row.description,
              now, pageId
            )
          } else {
            detail.nameConflictKeptExisting = true
          }
          upsertSource(db, pageId, 'page-config', 'consumed', detail, now)
          report.sources.consumed++
        }
        // 配置缺失：不写 source 行（下次出现时自然处理）
      }

      if (needOrder) {
        const ord = active.orderByPageId.get(pageId)
        if (ord) {
          db.prepare(`
            UPDATE categories SET sortOrder = COALESCE(?, sortOrder), isHidden = ?,
              version = version + 1, updatedAt = ?
            WHERE id = ?
          `).run(ord.order, ord.isHidden ? 1 : 0, now, pageId)
          upsertSource(db, pageId, 'page-order', 'consumed', {}, now)
          report.sources.consumed++
        }
      }

      if (needS3Mark) {
        upsertSource(db, pageId, 'settings-pages-json', 'skipped', { reason: 'SYSTEM_HANDLED_BY_ACTIVE_CONFIG' }, now)
        report.sources.skipped++
      }
      if (needS4Mark) {
        upsertSource(db, pageId, 'sqlite-pages-table', 'skipped', { reason: 'SYSTEM_HANDLED_BY_ACTIVE_CONFIG' }, now)
        report.sources.skipped++
      }

      upsertUnit(db, {
        legacyPageKey: pageId,
        unitKind: 'system',
        categoryId: pageId,
        status: 'imported',
        detail: {},
        now,
      })
    })
    run.immediate()
    report.units.imported++
  } catch (err) {
    const reason = err && err.bizCode && repo.PUBLIC_ERROR_CODES.has(err.bizCode) ? err.bizCode : 'IMPORT_ERROR'
    console.error('[CategoryLegacyImport] 系统单元处理失败:', reason)
    recordUnitFailure(db, pageId, 'system', ['page-config', 'page-order'], reason, now)
    report.units.failed++
    report.sources.failed++
  }
}

/** S4 行查询（供系统单元判断是否需要标记 skipped） */
function getUnitRowSafeS4(db, pageId) {
  if (!tableExists(db, 'pages')) return null
  try {
    return db.prepare('SELECT id FROM pages WHERE id = ?').get(pageId)
  } catch (_) {
    return null
  }
}

/**
 * custom-* / legacy-alias 单元：
 * 元数据（S3 > S4）+ 成员（S5 ∪ S6，去重、校验、pending）+ S7 记录，
 * 与单元/来源状态在同一 IMMEDIATE 事务提交。
 */
function processCustomOrAliasUnit(db, unit, saveDataDir, report, now, nowMs, customSeq) {
  const key = unit.legacyPageKey

  // 危险遗留 id：不派生表名、不扫 S5/S6，直接单元 skipped(INVALID_LEGACY_ID)
  if (!validateLegacySourcePageId(key)) {
    try {
      const run = db.transaction(() => {
        upsertUnit(db, {
          legacyPageKey: key, unitKind: unit.unitKind, categoryId: null,
          status: 'skipped', detail: { reason: 'INVALID_LEGACY_ID' }, now,
        })
      })
      run.immediate()
    } catch (err) {
      console.error('[CategoryLegacyImport] INVALID_LEGACY_ID 记录失败: STATE_WRITE_FAILED')
    }
    report.units.skipped++
    return
  }

  const needS3 = unit.s3Entry && sourceNeedsProcessing(db, key, 'settings-pages-json')
  const needS4 = unit.s4Row && sourceNeedsProcessing(db, key, 'sqlite-pages-table')
  const needS5 = sourceNeedsProcessing(db, key, 'page-index-members')
  const needS6 = sourceNeedsProcessing(db, key, 'page-data-json')
  const needS7 = sourceNeedsProcessing(db, key, 'custom-pages-dir')

  // 读阶段（只读扫描）
  const s5 = needS5 ? scanPageIndexMembers(db, key) : { available: false, members: [] }
  const s6 = needS6 ? scanPageDataJson(saveDataDir, key) : { state: 'missing', members: [] }

  if (needS6 && s6.state === 'parse') {
    // S6 损坏：该单元本轮标 failed（可重试），不动其他单元；源文件不动
    recordUnitFailure(db, key, unit.unitKind, ['page-data-json'], 'PAGE_DATA_UNREADABLE', now)
    report.units.failed++
    report.sources.failed++
    return
  }

  const anySourcePresent =
    (needS3 && unit.s3Entry) || (needS4 && unit.s4Row) ||
    (needS5 && s5.available) || (needS6 && s6.state === 'ok') ||
    needS7 && dirExists(path.join(saveDataDir, 'CustomPages', key))

  if (!anySourcePresent) return // 本轮无新来源需要处理

  const existingUnit = getUnitRow(db, key)
  const existingCategoryId = existingUnit && existingUnit.categoryId ? existingUnit.categoryId : null

  // 成员并集去重（key = 身份::resourceId）+ 校验分类
  const dedup = new Map()
  const rawMembers = []
  if (needS5 && s5.available) rawMembers.push(...s5.members)
  if (needS6 && s6.state === 'ok') rawMembers.push(...s6.members)

  const okMembers = []
  const pendingMembers = []
  let skippedUnrecoverable = 0
  for (const m of rawMembers) {
    const cls = classifyLegacyMember(db, m.rawType, m.resourceId)
    if (cls.kind === 'unrecoverable') { skippedUnrecoverable++; continue }
    const dk = `${cls.identity}::${m.resourceId}`
    if (dedup.has(dk)) continue
    dedup.set(dk, true)
    if (cls.kind === 'ok') okMembers.push({ identity: cls.identity, resourceId: m.resourceId })
    else pendingMembers.push({ identity: cls.identity, resourceId: m.resourceId, reason: cls.reason })
  }

  // legacy-alias（test-game 类）：零有效成员且零 pending 候选 → 单元 skipped(NO_REAL_DATA)，不建分类
  if (unit.unitKind === 'legacy-alias' && !existingCategoryId && okMembers.length === 0 && pendingMembers.length === 0) {
    try {
      const run = db.transaction(() => {
        upsertUnit(db, {
          legacyPageKey: key, unitKind: 'legacy-alias', categoryId: null,
          status: 'skipped', detail: { reason: 'NO_REAL_DATA', skippedUnrecoverable }, now,
        })
        // 已见来源记 skipped，避免每次启动重扫
        if (needS3 && unit.s3Entry) { upsertSource(db, key, 'settings-pages-json', 'skipped', { reason: 'NO_REAL_DATA' }, now); report.sources.skipped++ }
        if (needS4 && unit.s4Row) { upsertSource(db, key, 'sqlite-pages-table', 'skipped', { reason: 'NO_REAL_DATA' }, now); report.sources.skipped++ }
        if (needS5 && s5.available) { upsertSource(db, key, 'page-index-members', 'skipped', { reason: 'NO_REAL_DATA' }, now); report.sources.skipped++ }
        if (needS6 && s6.state === 'ok') { upsertSource(db, key, 'page-data-json', 'skipped', { reason: 'NO_REAL_DATA' }, now); report.sources.skipped++ }
      })
      run.immediate()
    } catch (err) {
      console.error('[CategoryLegacyImport] NO_REAL_DATA 记录失败: STATE_WRITE_FAILED')
    }
    report.units.skipped++
    report.members.skippedUnrecoverable += skippedUnrecoverable
    return
  }

  // ---------- 写事务 ①：分类 + 成员 + pending + 单元 + 来源 ----------
  let addedThisUnit = 0
  let pendingThisUnit = 0
  try {
    const run = db.transaction(() => {
      // 1. 分类行（单元首轮才创建；后续轮沿用既有 categoryId）
      let categoryId = existingCategoryId
      if (!categoryId) {
        // legacy-alias 永不以原 id 入库：一律生成合法 custom-* 新 id
        categoryId = generateCustomCategoryId(nowMs + customSeq)
        // 主键随机碰撞：有限重试（禁止静默覆盖）
        for (let attempt = 0; attempt < 5; attempt++) {
          const clash = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId)
          if (!clash) break
          categoryId = generateCustomCategoryId(nowMs + customSeq + attempt + 1)
        }

        const meta = unit.s3Entry || unit.s4Row || {}
        const preferredName = (meta.name && String(meta.name).trim().length > 0) ? meta.name : key
        const cand = pickAvailableName(db, preferredName, categoryId, null)
        if (!cand) throw repo.bizError('CATEGORY_NAME_TAKEN')

        const allowed = []
        if (unit.s3Entry && unit.s3Entry.type) {
          const identity = PAGE_TYPE_TO_IDENTITY[unit.s3Entry.type] || canonicalResourceIdentity(unit.s3Entry.type)
          if (identity && identityToTableName(identity)) allowed.push(identity)
        }

        const sortOrder = 100 + (unit.s3Entry && Number.isFinite(unit.s3Entry.order) ? unit.s3Entry.order : customSeq)
        const iconVal = (unit.s3Entry && unit.s3Entry.icon) || (unit.s4Row && unit.s4Row.icon) || ''
        const descVal = (unit.s3Entry && unit.s3Entry.description) || (unit.s4Row && unit.s4Row.description) || ''

        db.prepare(`
          INSERT INTO categories
            (id, kind, displayName, nameKey, icon, color, description,
             allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt)
          VALUES (?, 'custom', ?, ?, ?, '', ?, ?, ?, 0, 1, ?, ?)
        `).run(
          categoryId, cand.value, cand.nameKey,
          typeof iconVal === 'string' ? iconVal.slice(0, 16) : '',
          typeof descVal === 'string' ? descVal.slice(0, 500) : '',
          JSON.stringify(allowed), sortOrder, now, now
        )
      }

      // 2. 成员 + pending（INSERT OR IGNORE：与既有行天然幂等，不重复）
      const insertMember = db.prepare(`
        INSERT OR IGNORE INTO category_members (categoryId, resourceType, resourceId, addedAt)
        VALUES (?, ?, ?, ?)
      `)
      for (const m of okMembers) {
        const res = insertMember.run(categoryId, m.identity, m.resourceId, now)
        if (res.changes === 1) addedThisUnit++
      }
      const insertPending = db.prepare(`
        INSERT OR IGNORE INTO category_pending_members
          (categoryId, resourceType, resourceId, reason, legacyPageKey, firstSeenAt, lastTriedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      for (const m of pendingMembers) {
        const res = insertPending.run(categoryId, m.identity, m.resourceId, m.reason, key, now, now)
        if (res.changes === 1) pendingThisUnit++
      }

      // 3. 来源行
      if (needS3 && unit.s3Entry) { upsertSource(db, key, 'settings-pages-json', 'consumed', {}, now); report.sources.consumed++ }
      if (needS4 && unit.s4Row) {
        const status = unit.s3Entry ? 'skipped' : 'consumed'
        upsertSource(db, key, 'sqlite-pages-table', status,
          unit.s3Entry ? { reason: 'SUPERSEDED_BY_SETTINGS_PAGES' } : {}, now)
        if (status === 'consumed') report.sources.consumed++
        else report.sources.skipped++
      }
      if (needS5 && s5.available) { upsertSource(db, key, 'page-index-members', 'consumed', { members: s5.members.length }, now); report.sources.consumed++ }
      if (needS6 && s6.state === 'ok') { upsertSource(db, key, 'page-data-json', 'consumed', { members: s6.members.length }, now); report.sources.consumed++ }
      if (needS7 && dirExists(path.join(saveDataDir, 'CustomPages', key))) {
        upsertSource(db, key, 'custom-pages-dir', 'skipped', { reason: 'NOT_PARSED', exists: true }, now)
        report.sources.skipped++
      }

      // 4. 单元行（pending 存在 → partial；否则 imported。不得把有 pending 的单元标成最终 imported）
      const remainingPending = db.prepare(
        'SELECT COUNT(*) AS c FROM category_pending_members WHERE categoryId = ?'
      ).get(categoryId).c
      upsertUnit(db, {
        legacyPageKey: key,
        unitKind: unit.unitKind,
        categoryId,
        status: remainingPending > 0 ? 'partial' : 'imported',
        detail: { added: addedThisUnit, pending: remainingPending, skippedUnrecoverable },
        now,
      })
    })
    run.immediate()

    report.members.added += addedThisUnit
    report.members.pending += pendingThisUnit
    report.members.skippedUnrecoverable += skippedUnrecoverable
    const finalUnit = getUnitRow(db, key)
    if (finalUnit && finalUnit.status === 'partial') report.units.partial++
    else report.units.imported++
  } catch (err) {
    // 业务事务已整体回滚 → 独立短事务保存 failed 状态
    const reason = err && err.bizCode && repo.PUBLIC_ERROR_CODES.has(err.bizCode) ? err.bizCode : 'IMPORT_ERROR'
    console.error('[CategoryLegacyImport] 单元导入失败:', reason)
    const failedKinds = []
    if (needS3 && unit.s3Entry) failedKinds.push('settings-pages-json')
    if (needS4 && unit.s4Row) failedKinds.push('sqlite-pages-table')
    if (needS5 && s5.available) failedKinds.push('page-index-members')
    if (needS6 && s6.state === 'ok') failedKinds.push('page-data-json')
    recordUnitFailure(db, key, unit.unitKind, failedKinds, reason, now)
    report.units.failed++
    report.sources.failed += failedKinds.length
  }
}

// ---------------------------------------------------------------------------
// pending 幂等补齐
// ---------------------------------------------------------------------------

/**
 * 重试所有待处理成员：
 * - 资源已入库且身份一致 → INSERT OR IGNORE 进 category_members + 删除 pending（不重复）。
 * - 分类已删除 / 单元 tombstone → 只删 pending，绝不补写（防复活二道闸）。
 * - 仍缺失 → 仅刷新 lastTriedAt。
 * - 每个 categoryId 一批一个 IMMEDIATE 事务；批内异常整体回滚、下次重试。
 * - 补齐后 pending 清零的 partial 单元 → imported。
 * @param {object} [options] { nowMs }
 */
function reconcilePendingMembers(options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const now = new Date(nowMs).toISOString()
  const report = { completed: 0, stillPending: 0, purged: 0, unitsCompleted: 0 }

  let db = null
  try {
    db = repo.acquireDb()
    const categoryIds = db.prepare(
      'SELECT DISTINCT categoryId FROM category_pending_members ORDER BY categoryId ASC'
    ).all().map((r) => r.categoryId)

    for (const categoryId of categoryIds) {
      try {
        const run = db.transaction(() => {
          const category = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId)
          const unitRow = db.prepare(
            'SELECT status FROM category_legacy_units WHERE categoryId = ?'
          ).get(categoryId)
          const tombstoned = unitRow && unitRow.status === 'tombstone'

          const rows = db.prepare(
            'SELECT * FROM category_pending_members WHERE categoryId = ? ORDER BY resourceType ASC, resourceId ASC'
          ).all(categoryId)

          const insertMember = db.prepare(`
            INSERT OR IGNORE INTO category_members (categoryId, resourceType, resourceId, addedAt)
            VALUES (?, ?, ?, ?)
          `)
          const deletePending = db.prepare(
            'DELETE FROM category_pending_members WHERE categoryId = ? AND resourceType = ? AND resourceId = ?'
          )
          const touchPending = db.prepare(
            'UPDATE category_pending_members SET lastTriedAt = ? WHERE categoryId = ? AND resourceType = ? AND resourceId = ?'
          )

          for (const p of rows) {
            if (!category || tombstoned) {
              // 防御性二道闸：分类不存在或单元已 tombstone → 只删不补
              deletePending.run(categoryId, p.resourceType, p.resourceId)
              report.purged++
              continue
            }
            const cls = classifyLegacyMember(db, p.resourceType, p.resourceId)
            if (cls.kind === 'ok') {
              insertMember.run(categoryId, cls.identity, p.resourceId, now)
              deletePending.run(categoryId, p.resourceType, p.resourceId)
              report.completed++
            } else if (cls.kind === 'unrecoverable') {
              deletePending.run(categoryId, p.resourceType, p.resourceId)
              report.purged++
            } else {
              touchPending.run(now, categoryId, p.resourceType, p.resourceId)
              report.stillPending++
            }
          }

          // partial → imported（pending 清零时）
          if (category && !tombstoned) {
            const remaining = db.prepare(
              'SELECT COUNT(*) AS c FROM category_pending_members WHERE categoryId = ?'
            ).get(categoryId).c
            if (remaining === 0) {
              const res = db.prepare(`
                UPDATE category_legacy_units SET status = 'imported', updatedAt = ?
                WHERE categoryId = ? AND status = 'partial'
              `).run(now, categoryId)
              if (res.changes > 0) report.unitsCompleted++
            }
          }
        })
        run.immediate()
      } catch (err) {
        console.error('[CategoryLegacyImport] pending 批处理失败: BATCH_ERROR（下次启动重试）')
      }
    }

    return { ok: true, report }
  } catch (err) {
    const reason = err && err.bizCode && repo.PUBLIC_ERROR_CODES.has(err.bizCode) ? err.bizCode : 'IMPORT_ERROR'
    console.error('[CategoryLegacyImport] reconcilePendingMembers 失败:', reason)
    return { ok: false, code: 'DATABASE_ERROR', message: '待处理成员补齐失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

module.exports = {
  importLegacySources,
  reconcilePendingMembers,
  // 供测试直接复用的内部工具
  classifyLegacyMember,
  scanActiveConfigs,
  scanSettingsPagesJson,
  PAGE_TYPE_TO_IDENTITY,
}
