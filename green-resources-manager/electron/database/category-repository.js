/**
 * Phase 13: 统一分类注册表数据仓库
 *
 * - 系统分类（10 个稳定 ID）：可改显示元数据/排序/隐藏/恢复默认，不可删除、不可改 id/kind。
 * - 自定义分类（custom-*）：完整 CRUD；成员关系存 category_members（零动态表）。
 * - 全部写操作在 IMMEDIATE 写事务内完成（SELECT-校验-写入 原子）。
 * - 乐观并发：categories.version 计数器 + expectedVersion 比对（VERSION_CONFLICT）。
 * - listMembers 为稳定 keyset 分页（主键序 resourceType,resourceId；不透明 cursor）。
 * - 错误码全部脱敏（PUBLIC_ERROR_CODES），未知异常折叠为 DATABASE_ERROR，
 *   绝不向渲染进程透传驱动 err.message。
 * - 所有 categoryId 入参先过 validateCategoryId（category-ids.js）——
 *   'test-game' 等遗留 id 直接 INVALID_INPUT，不触库。
 * - 表名全部为代码字面量（CATEGORY_TABLES 白名单，见 category-ids.js）。
 *
 * 测试通过 __setDbFactory 注入临时数据库工厂；禁止访问真实 SaveData。
 *
 * Phase 14 追加（设计报告 v3）：
 * - listMembersHydrated：与 listMembers 共享同一 keyset 扫描内部实现（prepareMembersListInput
 *   + scanMembersPage，零第二套游标逻辑），服务端按白名单表分组批量水合 jsonData。
 * - getResourceCounts：单连接一次性返回全部分类计数（系统 = <pageId>_page 原始行数；
 *   自定义 = category_members GROUP BY）。
 * - applyMembers：跨分类原子成员操作（单 IMMEDIATE 事务；纯 remove 不触资源表；
 *   含 add 时每成员至多一次 assertMemberResolvable；任一失败全部回滚）。
 * - allowedResourceTypes 服务端硬约束（fail-closed）：parseAllowedResourceTypesStrict
 *   仅接受合法 JSON 数组（≤11、每项可归一身份）；损坏/非法 → DATABASE_ERROR 零写入；
 *   安全判定禁止复用 rowToRecord 的显示层容错。新增公开错误码
 *   RESOURCE_TYPE_NOT_ALLOWED / CATEGORY_MEMBERS_TYPE_CONFLICT（合计 15 个）。
 *
 * Round 23C 批 1（v4 设计 §6/§7/§8，ACCEPT-107 通过后实施）：
 * - 父子层级数据契约：categories.parentId（NULL=根）；仅 custom 可为父级；
 *   system 分类 parentId 恒为 NULL 且不可挂载；最大层级 3（根=第 1 层）。
 *   唯一公式 newParentDepth + subtreeHeight ≤ CATEGORY_MAX_DEPTH，
 *   目标父深度与子树高度一律在 IMMEDIATE 事务内按权威数据库状态计算。
 * - 遍历安全（§7-B）：祖先链沿单一 parentId 上行用 visitedIds，遇被移动节点自身
 *   → CATEGORY_PARENT_CYCLE，遇既有其他损坏环 → fail-closed DATABASE_ERROR；
 *   后代遍历队列项含 nodeId+relativeDepth、每唯一节点只处理一次、二次出现即损坏；
 *   两类遍历唯一节点数安全上界 = 事务内 SELECT COUNT(*) FROM categories
 *   （仅有限表终止保护，绝非产品数量上限——合法宽树不受任何固定步数限制）。
 * - 移动校验顺序与公开错误优先级为 §7-A 唯一定稿：
 *   INVALID_INPUT → CATEGORY_NOT_FOUND → VERSION_CONFLICT → CUSTOM_ONLY_OPERATION
 *   → CATEGORY_INVALID_PARENT → CATEGORY_PARENT_CYCLE → CATEGORY_PARENT_DEPTH_EXCEEDED
 *   → 其他字段业务错误 → DATABASE_BUSY / DATABASE_ERROR。
 * - 删除采用「直接子分类提升」（§7-C）：同事务内先提升（parentId=被删者的父 id、
 *   version+1、updatedAt=同一事务 now）再清理成员再删本尊；返回 promotedChildren。
 * - 新增公开错误码 CATEGORY_INVALID_PARENT / CATEGORY_PARENT_CYCLE /
 *   CATEGORY_PARENT_DEPTH_EXCEEDED（合计 18 个）。
 * - 兼容护栏：未含迁移 008 的历史库（仅存在于旧测试夹具）按升级前语义运行——
 *   无 parentId 列时不引用该列；显式请求层级操作会因 SQL 引用缺失列自然
 *   fail-closed（DATABASE_ERROR）。生产库经 runner 恒为 v8+。
 */

'use strict'

const {
  SYSTEM_CATEGORY_SEED,
  CATEGORY_TABLES,
  validateCategoryId,
  generateCustomCategoryId,
  legacyPageIdToPageTableName,
} = require('./category-ids')
const { assertOrdinaryLibraryIdentity, assertOrdinaryLibraryWrite } = require('./library-policy-repository')
const {
  canonicalResourceIdentity,
  identityToTableName,
  TABLE_LEGACY_DEFAULT_TYPE,
  IDENTITY_ALIAS_MAP,
} = require('./resource-identity')
const { RESOURCE_TAGS_TABLE, SEARCH_INDEX_STATE_TABLE, REVISION_KEY } = require('./tag-index-repository')
const { getDatabasePath } = require('./sqlite')

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 公开错误码全集（设计报告 §5.4） */
const PUBLIC_ERROR_CODES = new Set([
  'INVALID_INPUT',
  'UNAUTHORIZED',
  'CATEGORY_NOT_FOUND',
  'CATEGORY_NAME_TAKEN',
  'SYSTEM_CATEGORY_UNDELETABLE',
  'SYSTEM_ONLY_OPERATION',
  'CUSTOM_ONLY_OPERATION',
  'INVALID_RESOURCE_TYPE',
  'RESOURCE_NOT_FOUND',
  'RESOURCE_TYPE_MISMATCH',
  'VERSION_CONFLICT',
  'RESOURCE_TYPE_NOT_ALLOWED',
  'CATEGORY_MEMBERS_TYPE_CONFLICT',
  'CATEGORY_INVALID_PARENT',
  'CATEGORY_PARENT_CYCLE',
  'CATEGORY_PARENT_DEPTH_EXCEEDED',
  'DATABASE_BUSY',
  'DATABASE_ERROR',
  'LIBRARY_POLICY_DENIED',
])

const PUBLIC_MESSAGES = {
  INVALID_INPUT: '缺少必填参数或参数不合法',
  UNAUTHORIZED: '未授权的调用来源',
  CATEGORY_NOT_FOUND: '分类不存在',
  CATEGORY_NAME_TAKEN: '分类名称已被占用，请换一个名称',
  SYSTEM_CATEGORY_UNDELETABLE: '系统分类不可删除',
  SYSTEM_ONLY_OPERATION: '该操作仅适用于系统分类',
  CUSTOM_ONLY_OPERATION: '该操作仅适用于自定义分类',
  INVALID_RESOURCE_TYPE: '不支持的资源类型',
  RESOURCE_NOT_FOUND: '资源不存在',
  RESOURCE_TYPE_MISMATCH: '资源类型与目标数据不一致',
  VERSION_CONFLICT: '分类已被其他窗口修改，请刷新后重试',
  RESOURCE_TYPE_NOT_ALLOWED: '该分类不允许此资源类型',
  CATEGORY_MEMBERS_TYPE_CONFLICT: '分类中存在与新类型限制冲突的成员，请先移出后再修改',
  CATEGORY_INVALID_PARENT: '目标父分类不存在或不能作为父级',
  CATEGORY_PARENT_CYCLE: '不能将分类移动到自身或它的下级分类',
  CATEGORY_PARENT_DEPTH_EXCEEDED: '超出最大分类层级（最多三级）',
  DATABASE_BUSY: '数据库忙，请稍后重试',
  DATABASE_ERROR: '分类操作失败，请稍后重试',
  LIBRARY_POLICY_DENIED: '资源不属于当前普通库。',
}

/** listMembers 分页参数 */
const MEMBERS_PAGE_DEFAULT_LIMIT = 200
const MEMBERS_PAGE_MAX_LIMIT = 500

/** 层级最大深度（根=第 1 层）——路径深度限制，不是节点数量限制（v4 §7-B） */
const CATEGORY_MAX_DEPTH = 3

/** 批量成员操作上限 */
const MEMBERS_BATCH_MAX = 500

/** applyMembers 目标分类数上限（add+remove 去重后合计） */
const APPLY_CATEGORY_IDS_MAX = 32

/** 元数据校验上限（Unicode code point 计数） */
const DISPLAY_NAME_MAX = 50
const ICON_MAX = 16
// No renderer/source dependency at runtime: shared assets are included in packaged builds.
const CATEGORY_ICON_IDS = new Set(require('../../shared/category-icon-keys.json')
  .flatMap((key) => [key, `icon:${key}`]))
const DESCRIPTION_MAX = 500
const RESOURCE_ID_MAX = 256

/** custom-* ID 主键碰撞时的有限重试次数（禁止静默覆盖） */
const CUSTOM_ID_GENERATE_RETRIES = 5

/** C0/C1 控制字符（含换行） */
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F]/

const COLOR_RE = /^#[0-9a-fA-F]{6}$/

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

/**
 * 构造脱敏失败结果
 * @param {string} code
 * @returns {{ ok: false, code: string, message: string }}
 */

function fail(code) {
  const c = PUBLIC_ERROR_CODES.has(code) ? code : 'DATABASE_ERROR'
  return { ok: false, code: c, message: PUBLIC_MESSAGES[c] }
}

/** 抛出携带业务错误码的异常（在事务内使用，触发整体回滚） */
function bizError(code) {
  const e = new Error(code)
  e.bizCode = code
  return e
}

/**
 * 统一异常 → 脱敏结果。
 * 日志只输出固定模块标签、操作标签与受控错误码，
 * 绝不输出原始 err.message / SQL 文本 / 路径 / 驱动信息 / 用户输入。
 */
function mapError(err, logTag) {
  if (err && err.bizCode) return fail(err.bizCode)
  const code = err && err.code === 'SQLITE_BUSY' ? 'DATABASE_BUSY' : 'DATABASE_ERROR'
  console.error(`[CategoryRepo] ${logTag} 失败: ${code}`)
  return fail(code)
}

/** displayName → nameKey（与迁移 004 内联实现同规则） */
function toNameKey(displayName) {
  return displayName.normalize('NFC').trim().toLowerCase()
}

/** Unicode code point 计数 */
function codePointLength(s) {
  return Array.from(s).length
}

/**
 * 规范化并校验 displayName。
 * @returns {{ ok: true, value: string, nameKey: string } | { ok: false }}
 */
function normalizeDisplayName(input) {
  if (typeof input !== 'string') return { ok: false }
  const value = input.normalize('NFC').trim()
  const len = codePointLength(value)
  if (len < 1 || len > DISPLAY_NAME_MAX) return { ok: false }
  if (CONTROL_CHAR_RE.test(value)) return { ok: false }
  return { ok: true, value, nameKey: toNameKey(value) }
}

/** 规范化并校验 icon（允许空串） */
function normalizeIcon(input) {
  if (input === undefined || input === null) return { ok: true, value: '' }
  if (typeof input !== 'string') return { ok: false }
  const value = input.normalize('NFC').trim()
  if (codePointLength(value) > ICON_MAX && !CATEGORY_ICON_IDS.has(value)) return { ok: false }
  if (CONTROL_CHAR_RE.test(value)) return { ok: false }
  return { ok: true, value }
}

/** 校验 color（'' 或 #RRGGBB） */
function normalizeColor(input) {
  if (input === undefined || input === null) return { ok: true, value: '' }
  if (typeof input !== 'string') return { ok: false }
  const value = input.trim()
  if (value === '') return { ok: true, value: '' }
  if (!COLOR_RE.test(value)) return { ok: false }
  return { ok: true, value }
}

/** 规范化并校验 description（允许空串） */
function normalizeDescription(input) {
  if (input === undefined || input === null) return { ok: true, value: '' }
  if (typeof input !== 'string') return { ok: false }
  const value = input.normalize('NFC').trim()
  if (codePointLength(value) > DESCRIPTION_MAX) return { ok: false }
  if (CONTROL_CHAR_RE.test(value)) return { ok: false }
  return { ok: true, value }
}

/**
 * 规范化 allowedResourceTypes：原始输入数组长度上限 11（超限即 INVALID_INPUT，
 * 即使全部可归一化/去重后 ≤11 也拒绝）；每个元素经 canonicalResourceIdentity 归一，
 * 必须落在 11 个身份白名单内；去重。空数组含义为"不限类型"。
 * @returns {{ ok: true, value: string[] } | { ok: false, code: string }}
 */
function normalizeAllowedResourceTypes(input) {
  if (input === undefined || input === null) return { ok: true, value: [] }
  if (!Array.isArray(input) || input.length > 11) return { ok: false, code: 'INVALID_INPUT' }
  const out = []
  const seen = new Set()
  for (const t of input) {
    const identity = canonicalResourceIdentity(t)
    if (!identity || !identityToTableName(identity)) {
      return { ok: false, code: 'INVALID_RESOURCE_TYPE' }
    }
    if (!seen.has(identity)) { seen.add(identity); out.push(identity) }
  }
  return { ok: true, value: out }
}

/**
 * Phase 14（v3 fail-closed）：allowedResourceTypes 存储值的严格内部解析器。
 * 安全判定唯一入口（addMembers / applyMembers 使用）；
 * 禁止复用 rowToRecord 的显示层容错（那是"损坏→空数组"的展示降级）。
 * 仅接受合法 JSON 数组、长度 ≤11、每项为 string 且可归一到身份白名单；
 * 仅合法 [] 表示不限类型。任何损坏/非数组/非法元素/未知身份/超限
 * → 抛固定文案内部异常（无 bizCode），经 mapError 折叠为 DATABASE_ERROR，
 * 事务整体回滚（零写入）。异常 message 为固定字面量，不含原始 JSON。
 * @param {unknown} raw categories.allowedResourceTypes 列原始文本
 * @returns {string[]} 规范身份数组（去重保序）
 */
function parseAllowedResourceTypesStrict(raw) {
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (_) {
    throw new Error('ALLOWED_RESOURCE_TYPES_CORRUPT')
  }
  if (!Array.isArray(parsed) || parsed.length > 11) {
    throw new Error('ALLOWED_RESOURCE_TYPES_CORRUPT')
  }
  const out = []
  const seen = new Set()
  for (const t of parsed) {
    if (typeof t !== 'string') throw new Error('ALLOWED_RESOURCE_TYPES_CORRUPT')
    const identity = canonicalResourceIdentity(t)
    if (!identity || !identityToTableName(identity)) {
      throw new Error('ALLOWED_RESOURCE_TYPES_CORRUPT')
    }
    if (!seen.has(identity)) { seen.add(identity); out.push(identity) }
  }
  return out
}

/** 校验 resourceId 形状（不触库） */
function isValidResourceId(id) {
  return typeof id === 'string' && id.trim().length > 0 && id.length <= RESOURCE_ID_MAX
}

/** UNIQUE 约束错误分类：nameKey 冲突 / id 冲突 / 其他 */
function classifyConstraintError(err) {
  const msg = String((err && err.message) || '')
  if (msg.includes('categories.nameKey')) return 'nameKey'
  if (msg.includes('categories.id')) return 'id'
  return 'other'
}

// ---------------------------------------------------------------------------
// 父子层级（Round 23C 批 1，v4 设计 §7-A/§7-B/§7-C）
// ---------------------------------------------------------------------------

/**
 * categories 表是否已含 parentId 列（迁移 008 之后恒为 true）。
 * 仅用于兼容未升级的历史库（现仅存于旧测试夹具）：无列时按「全部为根」的
 * 升级前语义运行；显式请求层级操作的调用因 SQL 引用缺失列自然 fail-closed。
 * @param {import('better-sqlite3').Database} db 调用方已打开的连接
 */
function hasParentColumnTx(db) {
  return db.prepare("PRAGMA table_info('categories')").all().some((c) => c.name === 'parentId')
}

/**
 * 权威祖先链遍历（v4 §7-B，向上、单一父指针）。必须在事务内调用。
 * - visitedIds 防环：再次遇到 opts.selfCycleId（被移动节点自身）→ CATEGORY_PARENT_CYCLE；
 *   再次遇到其他任何节点 → 数据库既有损坏环 → fail-closed DATABASE_ERROR；
 * - 唯一节点访问数超过 totalCategoryCount（事务内权威计数）→ DATABASE_ERROR；
 *   该计数仅为有限表终止保护，绝非产品数量上限，合法宽树不受影响；
 * - strict=true（写路径门禁）下父行缺失（断链）→ DATABASE_ERROR；
 *   strict=false（getCategory 读路径容错，§7 行 12）断链终止并返回可得前缀。
 * @returns {{ ancestors: object[], depth: number }}
 *   ancestors 为根 → 直接父顺序的完整 CategoryRecord 数组（不含 startId 自身）；
 *   depth 为 startId 的深度（根=1）。
 */
function walkAncestorsTx(db, startId, opts) {
  const stmt = db.prepare('SELECT * FROM categories WHERE id = ?')
  const visitedIds = new Set()
  const chain = []
  let currentId = startId
  while (currentId !== null) {
    if (opts.selfCycleId !== undefined && currentId === opts.selfCycleId) {
      throw bizError('CATEGORY_PARENT_CYCLE')
    }
    if (visitedIds.has(currentId)) throw bizError('DATABASE_ERROR')
    visitedIds.add(currentId)
    if (visitedIds.size > opts.limit) throw bizError('DATABASE_ERROR')
    const row = stmt.get(currentId)
    if (!row) {
      if (opts.strict) throw bizError('DATABASE_ERROR')
      break
    }
    chain.push(row)
    currentId = row.parentId === undefined || row.parentId === null ? null : String(row.parentId)
  }
  const ancestors = chain.reverse().map(rowToRecord)
  return { ancestors, depth: chain.length }
}

/**
 * 权威后代遍历并计算 subtreeHeight（v4 §7-B）。必须在事务内调用。
 * BFS；队列项包含 nodeId 与 relativeDepth（当前节点 relativeDepth=1）；
 * 使用 visitedIds，每个唯一节点只处理一次——任一节点第二次出现说明数据库存在环
 * 或不可能的重复路径 → fail-closed DATABASE_ERROR；唯一节点访问安全上界 =
 * totalCategoryCount。subtreeHeight = 最大 relativeDepth：
 * 叶节点=1；拥有 33 或 100 个直接叶子的父分类=2（不是 33/101）。
 * 不使用任何固定步数或固定节点数上限，合法宽树一律放行。
 * @returns {number} subtreeHeight
 */
function computeSubtreeHeightTx(db, rootId, totalCategoryCount) {
  const childStmt = db.prepare('SELECT id FROM categories WHERE parentId = ?')
  const queue = [{ nodeId: rootId, relativeDepth: 1 }]
  const visitedIds = new Set([rootId])
  let maxRelativeDepth = 1
  while (queue.length > 0) {
    const item = queue.shift()
    if (item.relativeDepth > maxRelativeDepth) maxRelativeDepth = item.relativeDepth
    for (const child of childStmt.all(item.nodeId)) {
      if (visitedIds.has(child.id)) throw bizError('DATABASE_ERROR')
      visitedIds.add(child.id)
      if (visitedIds.size > totalCategoryCount) throw bizError('DATABASE_ERROR')
      queue.push({ nodeId: child.id, relativeDepth: item.relativeDepth + 1 })
    }
  }
  return maxRelativeDepth
}

/**
 * 层级移动门禁（create/update 共用的唯一实现）：
 * 目标父存在且 kind=custom → 祖先链环检测 → 计算 newParentDepth →
 * 后代遍历计算 subtreeHeight → 整棵子树公式 newParentDepth + subtreeHeight ≤ 3。
 * requestedParent=null 表示移到根（newParentDepth=0，仍执行子树高度校验）。
 * @param {import('better-sqlite3').Database} db
 * @param {string|null} requestedParent 规范化后的目标父 id（null=根）
 * @param {string|null} selfCycleId 环检测中被视为「自身」的节点 id（创建新分类时传 null）
 * @param {string} movedNodeId 被移动/新建节点 id（后代遍历起点）
 * @param {number} totalCategoryCount 事务内 SELECT COUNT(*) FROM categories
 * @param {{ newSubtreeHeight?: number }} [overrides] 新建节点无后代时以 1 覆盖遍历
 */
function enforceHierarchyGateTx(db, requestedParent, selfCycleId, movedNodeId, totalCategoryCount, overrides) {
  let newParentDepth = 0
  if (requestedParent !== null) {
    // 步骤 6：目标必须存在且 kind=custom（system 分类不可作为父级）
    const target = db.prepare('SELECT id, kind FROM categories WHERE id = ?').get(requestedParent)
    if (!target || target.kind !== 'custom') throw bizError('CATEGORY_INVALID_PARENT')
    // 步骤 7：权威祖先链环检测（自引用与后代环统一在此判定）
    const walk = walkAncestorsTx(db, requestedParent, {
      selfCycleId: selfCycleId === null ? undefined : selfCycleId,
      limit: totalCategoryCount,
      strict: true,
    })
    // 步骤 8：newParentDepth（目标父的深度，根=1）
    newParentDepth = walk.depth
  }
  // 步骤 9：权威后代遍历计算 subtreeHeight（当前节点 relativeDepth=1）
  const subtreeHeight = overrides && overrides.newSubtreeHeight !== undefined
    ? overrides.newSubtreeHeight
    : computeSubtreeHeightTx(db, movedNodeId, totalCategoryCount)
  // 步骤 10：整棵子树深度公式（不只检查被移动节点自身）
  if (newParentDepth + subtreeHeight > CATEGORY_MAX_DEPTH) {
    throw bizError('CATEGORY_PARENT_DEPTH_EXCEEDED')
  }
  return { newParentDepth, subtreeHeight }
}

/** 行 → CategoryRecord */
function rowToRecord(row) {
  let allowed = []
  try {
    const parsed = JSON.parse(row.allowedResourceTypes)
    if (Array.isArray(parsed)) allowed = parsed.filter((x) => typeof x === 'string')
  } catch (_) { /* 损坏时降级为空数组 */ }
  return {
    id: row.id,
    kind: row.kind,
    displayName: row.displayName,
    icon: row.icon,
    color: row.color,
    description: row.description,
    allowedResourceTypes: allowed,
    parentId: row.parentId === undefined || row.parentId === null ? null : String(row.parentId),
    sortOrder: row.sortOrder,
    isHidden: row.isHidden === 1,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

// ---------------------------------------------------------------------------
// 连接工厂（测试注入 seam；category-legacy-import 复用）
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
// 读取
// ---------------------------------------------------------------------------

/** 全部分类（按 sortOrder，含隐藏项） */
function listCategories() {
  let db = null
  try {
    db = acquireDb()
    const rows = db.prepare(
      'SELECT * FROM categories ORDER BY sortOrder ASC, id ASC'
    ).all()
    return { ok: true, data: { categories: rows.map(rowToRecord) } }
  } catch (err) {
    return mapError(err, 'listCategories')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * 按 id 读取单个分类。
 * Round 23C 批 1：data 扩展为 { category, ancestors }——ancestors 为
 * 「根 → 直接父」顺序的完整 CategoryRecord 数组，根分类为空数组；
 * 单次往返，不引入第二个模型。断链（损坏防御）按可得前缀返回（§7 行 12）；
 * 环形损坏 fail-closed DATABASE_ERROR（§7-B）。
 */
function getCategory(categoryId) {
  if (!validateCategoryId(categoryId)) return fail('INVALID_INPUT')
  let db = null
  try {
    db = acquireDb()
    const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId)
    if (!row) return fail('CATEGORY_NOT_FOUND')
    let ancestors = []
    if (hasParentColumnTx(db) && row.parentId !== null && row.parentId !== undefined) {
      const total = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c
      ancestors = walkAncestorsTx(db, String(row.parentId), { limit: total, strict: false }).ancestors
    }
    return { ok: true, data: { category: rowToRecord(row), ancestors } }
  } catch (err) {
    return mapError(err, 'getCategory')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// 写：分类 CRUD
// ---------------------------------------------------------------------------

/**
 * 创建自定义分类。id 由主进程生成（安全随机 hex），
 * 主键碰撞时有限重试，禁止静默覆盖。
 * Round 23C 批 1：可选 parentId——省略或 null = 创建为根；
 * 指向不存在分类或 system 分类 → CATEGORY_INVALID_PARENT；
 * 超过最大深度 → CATEGORY_PARENT_DEPTH_EXCEEDED（新节点 subtreeHeight=1）。
 */
function createCategory(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const name = normalizeDisplayName(input.displayName)
  if (!name.ok) return fail('INVALID_INPUT')
  const icon = normalizeIcon(input.icon)
  if (!icon.ok) return fail('INVALID_INPUT')
  const color = normalizeColor(input.color)
  if (!color.ok) return fail('INVALID_INPUT')
  const description = normalizeDescription(input.description)
  if (!description.ok) return fail('INVALID_INPUT')
  const allowed = normalizeAllowedResourceTypes(input.allowedResourceTypes)
  if (!allowed.ok) return fail(allowed.code)
  // 层级：parentId 形状校验（事务外；省略或 null = 创建为根）
  const rawParentId = input.parentId
  if (rawParentId !== undefined && rawParentId !== null) {
    if (typeof rawParentId !== 'string' || !validateCategoryId(rawParentId)) {
      return fail('INVALID_INPUT')
    }
  }
  const requestedParentId = rawParentId === undefined || rawParentId === null ? null : rawParentId

  let db = null
  try {
    db = acquireDb()
    let created = null
    const run = db.transaction(() => {
      assertOrdinaryLibraryIdentity(db, input)
      const now = new Date().toISOString()
      const maxOrderRow = db.prepare('SELECT COALESCE(MAX(sortOrder), 0) AS m FROM categories').get()
      const sortOrder = (maxOrderRow ? maxOrderRow.m : 0) + 1
      const insertWithParent = requestedParentId !== null
      const insert = db.prepare(insertWithParent ? `
        INSERT INTO categories
          (id, kind, displayName, nameKey, icon, color, description,
           allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt, parentId)
        VALUES (?, 'custom', ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)
      ` : `
        INSERT INTO categories
          (id, kind, displayName, nameKey, icon, color, description,
           allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt)
        VALUES (?, 'custom', ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
      `)
      // 层级门禁（§7-A 同一实现）：在任何写入之前完成校验。probeId 为尚未插入的
      // 新节点占位 id——computeSubtreeHeightTx 对其自然返回 subtreeHeight=1；
      // 新节点不可能出现在目标父的祖先链上，环检测数学上恒通过，
      // 但仍复用同一校验函数保持单一实现（v4 §7 行 4）。
      if (requestedParentId !== null) {
        const total = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c
        enforceHierarchyGateTx(db, requestedParentId, null, generateCustomCategoryId(), total)
      }
      let lastErr = null
      let insertedId = null
      for (let attempt = 0; attempt <= CUSTOM_ID_GENERATE_RETRIES; attempt++) {
        const id = generateCustomCategoryId()
        try {
          if (insertWithParent) {
            insert.run(
              id, name.value, name.nameKey, icon.value, color.value,
              description.value, JSON.stringify(allowed.value), sortOrder, now, now,
              requestedParentId
            )
          } else {
            insert.run(
              id, name.value, name.nameKey, icon.value, color.value,
              description.value, JSON.stringify(allowed.value), sortOrder, now, now
            )
          }
          insertedId = id
          break
        } catch (err) {
          const kind = classifyConstraintError(err)
          if (kind === 'nameKey') throw bizError('CATEGORY_NAME_TAKEN')
          if (kind === 'id') { lastErr = err; continue }   // 随机碰撞：有限重试
          throw err
        }
      }
      if (insertedId === null) throw lastErr || new Error('custom id generation exhausted')
      created = rowToRecord(db.prepare('SELECT * FROM categories WHERE id = ?').get(insertedId))
    })
    run.immediate()
    return { ok: true, data: { category: created } }
  } catch (err) {
    return mapError(err, 'createCategory')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * 更新分类显示元数据与父子归属（乐观并发）。
 *
 * Round 23C 批 1：updates 允许集新增 parentId——字段省略表示不改变现有 parentId；
 * 显式 null 表示移动到根；两者严格区分。移动校验顺序与公开错误优先级为
 * v4 设计 §7-A 唯一定稿，实施期不得调整：
 *   事务外形状校验失败即 INVALID_INPUT 且零触库；
 *   事务内 SELECT → CATEGORY_NOT_FOUND → VERSION_CONFLICT → CUSTOM_ONLY_OPERATION
 *   → CATEGORY_INVALID_PARENT → CATEGORY_PARENT_CYCLE → 计算 newParentDepth
 *   → 后代遍历 subtreeHeight → CATEGORY_PARENT_DEPTH_EXCEEDED
 *   → 其他依赖数据库状态的字段业务校验 → 原子 UPDATE version+1 → 提交后恰一次广播。
 */
function updateCategory(input) {
  // ---- 事务外纯输入校验（任一失败返回 INVALID_INPUT，不访问数据库）----
  // 步骤 1：input 必须是普通对象
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const { categoryId, expectedVersion, updates } = input
  // 步骤 2：categoryId 形状；parentId 形状（显式提供且非 undefined 时必须为合法分类 id 或 null）
  if (!validateCategoryId(categoryId)) return fail('INVALID_INPUT')
  if (updates !== null && typeof updates === 'object' && !Array.isArray(updates)) {
    const p = updates.parentId
    if (p !== undefined && p !== null && (typeof p !== 'string' || !validateCategoryId(p))) {
      return fail('INVALID_INPUT')
    }
  }
  // 步骤 3：expectedVersion 正整数
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) return fail('INVALID_INPUT')
  // 步骤 4：updates 白名单过滤与普通字段规范化
  if (updates === null || typeof updates !== 'object' || Array.isArray(updates)) {
    return fail('INVALID_INPUT')
  }
  // 受保护字段不可经 update 修改
  for (const forbidden of ['id', 'kind', 'sortOrder', 'version', 'nameKey', 'createdAt', 'updatedAt']) {
    if (forbidden in updates) return fail('INVALID_INPUT')
  }
  const allowedKeys = ['displayName', 'icon', 'color', 'description', 'isHidden', 'allowedResourceTypes', 'parentId']
  const presentKeys = Object.keys(updates).filter((k) => updates[k] !== undefined)
  if (presentKeys.length === 0) return fail('INVALID_INPUT')
  for (const k of presentKeys) {
    if (!allowedKeys.includes(k)) return fail('INVALID_INPUT')
  }

  // 字段级校验（库外完成）
  let name = null
  if ('displayName' in updates) {
    name = normalizeDisplayName(updates.displayName)
    if (!name.ok) return fail('INVALID_INPUT')
  }
  let icon = null
  if ('icon' in updates) {
    icon = normalizeIcon(updates.icon)
    if (!icon.ok) return fail('INVALID_INPUT')
  }
  let color = null
  if ('color' in updates) {
    color = normalizeColor(updates.color)
    if (!color.ok) return fail('INVALID_INPUT')
  }
  let description = null
  if ('description' in updates) {
    description = normalizeDescription(updates.description)
    if (!description.ok) return fail('INVALID_INPUT')
  }
  if ('isHidden' in updates && typeof updates.isHidden !== 'boolean') {
    return fail('INVALID_INPUT')
  }
  let allowed = null
  if ('allowedResourceTypes' in updates) {
    allowed = normalizeAllowedResourceTypes(updates.allowedResourceTypes)
    if (!allowed.ok) return fail(allowed.code)
  }

  let db = null
  try {
    db = acquireDb()
    let updated = null
    const run = db.transaction(() => {
      assertOrdinaryLibraryIdentity(db, input)
      // ---- 同一 IMMEDIATE 写事务、同一权威快照 ----
      // 步骤 1：SELECT 当前分类行
      const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId)
      // 步骤 2：不存在 → CATEGORY_NOT_FOUND
      if (!row) throw bizError('CATEGORY_NOT_FOUND')
      // 步骤 3：version 不符 → VERSION_CONFLICT（先于全部新增层级语义错误）
      if (row.version !== expectedVersion) throw bizError('VERSION_CONFLICT')

      // 步骤 4：kind 门禁——system 分类尝试设置 parentId 或改 allowedResourceTypes
      //         → CUSTOM_ONLY_OPERATION（system 分类 parentId 恒为 NULL）
      const parentRequested = 'parentId' in updates && updates.parentId !== undefined
      if ((parentRequested || allowed !== null) && row.kind === 'system') {
        throw bizError('CUSTOM_ONLY_OPERATION')
      }

      // 步骤 5-10：层级门禁（enforceHierarchyGateTx 单一实现，顺序同 §7-A）
      let nextParentId = row.parentId === undefined || row.parentId === null ? null : String(row.parentId)
      if (parentRequested) {
        // 显式 null = 移动到根（newParentDepth=0）；非空字符串已在事务外过形状校验
        const requestedParent = updates.parentId === null ? null : String(updates.parentId)
        const total = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c
        enforceHierarchyGateTx(db, requestedParent, categoryId, categoryId, total)
        nextParentId = requestedParent
      }

      // 步骤 11：其他依赖数据库状态的字段业务校验——自定义分类收窄
      // allowedResourceTypes 时，同一事务内检查现有成员身份是否全部落在
      // "本次已校验的新集合"内。冲突 → CATEGORY_MEMBERS_TYPE_CONFLICT，
      // 整体回滚；禁止静默删除成员关系。空数组=不限恒通过；放宽恒通过。
      if (allowed !== null && row.kind === 'custom' && allowed.value.length > 0) {
        const allowedSet = new Set(allowed.value)
        const memberTypes = db.prepare(
          'SELECT DISTINCT resourceType FROM category_members WHERE categoryId = ?'
        ).all(categoryId)
        for (const mt of memberTypes) {
          if (!allowedSet.has(mt.resourceType)) throw bizError('CATEGORY_MEMBERS_TYPE_CONFLICT')
        }
      }

      // 步骤 12：原子 UPDATE（parentId 及其他提交字段、version+1、updatedAt）。
      // parentId 未被请求时保持既有 SQL 形态，不引用该列（兼容未升级历史库）。
      const next = {
        displayName: name ? name.value : row.displayName,
        nameKey: name ? name.nameKey : row.nameKey,
        icon: icon ? icon.value : row.icon,
        color: color ? color.value : row.color,
        description: description ? description.value : row.description,
        isHidden: 'isHidden' in updates ? (updates.isHidden ? 1 : 0) : row.isHidden,
        allowedResourceTypes: allowed ? JSON.stringify(allowed.value) : row.allowedResourceTypes,
      }
      try {
        if (parentRequested) {
          db.prepare(`
            UPDATE categories SET
              displayName = ?, nameKey = ?, icon = ?, color = ?, description = ?,
              isHidden = ?, allowedResourceTypes = ?, parentId = ?,
              version = version + 1, updatedAt = ?
            WHERE id = ?
          `).run(
            next.displayName, next.nameKey, next.icon, next.color, next.description,
            next.isHidden, next.allowedResourceTypes, nextParentId,
            new Date().toISOString(), categoryId
          )
        } else {
          db.prepare(`
            UPDATE categories SET
              displayName = ?, nameKey = ?, icon = ?, color = ?, description = ?,
              isHidden = ?, allowedResourceTypes = ?,
              version = version + 1, updatedAt = ?
            WHERE id = ?
          `).run(
            next.displayName, next.nameKey, next.icon, next.color, next.description,
            next.isHidden, next.allowedResourceTypes, new Date().toISOString(), categoryId
          )
        }
      } catch (err) {
        if (classifyConstraintError(err) === 'nameKey') throw bizError('CATEGORY_NAME_TAKEN')
        throw err
      }
      updated = rowToRecord(db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId))
    })
    run.immediate()
    // 步骤 13：成功提交后由 handler 广播恰好一次 update
    return { ok: true, data: { category: updated } }
  } catch (err) {
    return mapError(err, 'updateCategory')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * 全量重排序（必须提供全集 orderedIds + 每行 expectedVersions）。
 * 公开载荷不变（v4 §7 行 7）：渲染端在树形模式下提交树的 DFS 先序全集；
 * reorder 永不修改 parentId——移动父级只能经 update，读写职责单一；
 * 只写 sortOrder/version/updatedAt 三列。
 */
function reorderCategories(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const { orderedIds, expectedVersions } = input
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) return fail('INVALID_INPUT')
  if (expectedVersions === null || typeof expectedVersions !== 'object' || Array.isArray(expectedVersions)) {
    return fail('INVALID_INPUT')
  }
  const seen = new Set()
  for (const id of orderedIds) {
    if (!validateCategoryId(id)) return fail('INVALID_INPUT')
    if (seen.has(id)) return fail('INVALID_INPUT')
    seen.add(id)
    if (!Number.isInteger(expectedVersions[id]) || expectedVersions[id] < 1) {
      return fail('INVALID_INPUT')
    }
  }

  let db = null
  try {
    db = acquireDb()
    let result = null
    const run = db.transaction(() => {
      assertOrdinaryLibraryIdentity(db, input)
      const existing = db.prepare('SELECT id, version FROM categories').all()
      // 全集校验：orderedIds 与现有 id 集合必须完全一致
      if (existing.length !== orderedIds.length) throw bizError('INVALID_INPUT')
      const existingMap = new Map(existing.map((r) => [r.id, r.version]))
      for (const id of orderedIds) {
        if (!existingMap.has(id)) throw bizError('INVALID_INPUT')
        if (existingMap.get(id) !== expectedVersions[id]) throw bizError('VERSION_CONFLICT')
      }
      const now = new Date().toISOString()
      const update = db.prepare(
        'UPDATE categories SET sortOrder = ?, version = version + 1, updatedAt = ? WHERE id = ?'
      )
      orderedIds.forEach((id, index) => {
        update.run(index + 1, now, id)
      })
      const rows = db.prepare('SELECT * FROM categories ORDER BY sortOrder ASC, id ASC').all()
      result = rows.map(rowToRecord)
    })
    run.immediate()
    return { ok: true, data: { categories: result } }
  } catch (err) {
    return mapError(err, 'reorderCategories')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/** 系统分类恢复默认显示元数据（保留 sortOrder/isHidden） */
function resetSystemCategory(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const { categoryId, expectedVersion } = input
  if (!validateCategoryId(categoryId)) return fail('INVALID_INPUT')
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) return fail('INVALID_INPUT')
  const seed = SYSTEM_CATEGORY_SEED.find((s) => s.id === categoryId)

  let db = null
  try {
    db = acquireDb()
    let updated = null
    const run = db.transaction(() => {
      assertOrdinaryLibraryIdentity(db, input)
      const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId)
      if (!row) throw bizError('CATEGORY_NOT_FOUND')
      if (row.kind !== 'system' || !seed) throw bizError('SYSTEM_ONLY_OPERATION')
      if (row.version !== expectedVersion) throw bizError('VERSION_CONFLICT')
      try {
        db.prepare(`
          UPDATE categories SET
            displayName = ?, nameKey = ?, icon = ?, color = '', description = ?,
            version = version + 1, updatedAt = ?
          WHERE id = ?
        `).run(
          seed.displayName, toNameKey(seed.displayName), seed.icon,
          seed.description, new Date().toISOString(), categoryId
        )
      } catch (err) {
        if (classifyConstraintError(err) === 'nameKey') throw bizError('CATEGORY_NAME_TAKEN')
        throw err
      }
      updated = rowToRecord(db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId))
    })
    run.immediate()
    return { ok: true, data: { category: updated } }
  } catch (err) {
    return mapError(err, 'resetSystemCategory')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * 删除自定义分类（Round 23C 批 1：含子分类时采用唯一确定性策略「直接子分类提升」，
 * v4 设计 §7-C）。
 * 同一 IMMEDIATE 事务按序执行：
 *   SELECT 被删行 → NOT_FOUND / SYSTEM_CATEGORY_UNDELETABLE / VERSION_CONFLICT
 *   （维持既有顺序）→ 提升直接子分类（parentId=被删者的父 id、version+1、
 *   updatedAt=同一次事务生成的 now；每个直接子分类恰好递增一次，孙级及更深后代
 *   不递增）→ 清理 category_members → category_pending_members → legacy units
 *   置 tombstone → 最后删除被删分类行（先提升后删除，兼容外键顺序）。
 * 除 parentId/version/updatedAt 三列外不改变子分类任何字段；
 * 绝不触碰资源表、resource_folders、`_page` 表或磁盘文件；
 * 返回 promotedChildren 数量；任一步失败整体回滚。
 */
function deleteCategory(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const { categoryId, expectedVersion } = input
  if (!validateCategoryId(categoryId)) return fail('INVALID_INPUT')
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) return fail('INVALID_INPUT')

  let db = null
  try {
    db = acquireDb()
    let removedMembers = 0
    let removedPending = 0
    let promotedChildren = 0
    const run = db.transaction(() => {
      assertOrdinaryLibraryIdentity(db, input)
      const hasParentColumn = hasParentColumnTx(db)
      const row = hasParentColumn
        ? db.prepare('SELECT id, kind, version, parentId FROM categories WHERE id = ?').get(categoryId)
        : db.prepare('SELECT id, kind, version FROM categories WHERE id = ?').get(categoryId)
      if (!row) throw bizError('CATEGORY_NOT_FOUND')
      if (row.kind === 'system') throw bizError('SYSTEM_CATEGORY_UNDELETABLE')
      if (row.version !== expectedVersion) throw bizError('VERSION_CONFLICT')

      // 子分类提升（先提升后删除）：单条 UPDATE 使每个直接子分类恰好递增一次，
      // 孙级及更深后代的 parentId 未被修改故不得额外递增。
      if (hasParentColumn) {
        const childRows = db.prepare(
          'SELECT id FROM categories WHERE parentId = ?'
        ).all(categoryId)
        if (childRows.length > 0) {
          const now = new Date().toISOString() // 本次事务内生成的一次性时间戳
          promotedChildren = db.prepare(
            'UPDATE categories SET parentId = ?, version = version + 1, updatedAt = ? WHERE parentId = ?'
          ).run(row.parentId === undefined || row.parentId === null ? null : String(row.parentId), now, categoryId).changes
        }
      }

      removedMembers = db.prepare('DELETE FROM category_members WHERE categoryId = ?').run(categoryId).changes
      removedPending = db.prepare('DELETE FROM category_pending_members WHERE categoryId = ?').run(categoryId).changes
      // 逻辑单元级 tombstone：该 legacyPageKey 永不再导入（防复活边界）
      db.prepare(
        "UPDATE category_legacy_units SET status = 'tombstone', updatedAt = ? WHERE categoryId = ?"
      ).run(new Date().toISOString(), categoryId)
      db.prepare('DELETE FROM categories WHERE id = ?').run(categoryId)
    })
    run.immediate()
    return { ok: true, data: { removedMembers, removedPending, promotedChildren } }
  } catch (err) {
    return mapError(err, 'deleteCategory')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// 写：成员关系
// ---------------------------------------------------------------------------

/**
 * 校验单个成员并返回归一身份与表名。
 * 在写锁内调用；抛 bizError 触发整批回滚。
 */
function assertMemberResolvable(db, rawType, resourceId) {
  const identity = canonicalResourceIdentity(rawType)
  if (!identity) throw bizError('INVALID_RESOURCE_TYPE')
  const table = identityToTableName(identity)
  if (!table) throw bizError('INVALID_RESOURCE_TYPE')
  if (!isValidResourceId(resourceId)) throw bizError('INVALID_INPUT')

  const row = db.prepare(`SELECT jsonData FROM "${table}" WHERE id = ?`).get(resourceId)
  if (!row) throw bizError('RESOURCE_NOT_FOUND')

  // 身份一致性（audio/audioFolder 共表、videoFolder 同理）：
  // 库内真实身份必须与请求身份一致，与 favorites setFavorite 步骤 6–9 同构。
  const { TABLE_LEGACY_DEFAULT_TYPE } = require('./resource-identity')
  let obj
  try {
    obj = JSON.parse(row.jsonData)
  } catch (_) {
    throw bizError('RESOURCE_TYPE_MISMATCH')
  }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw bizError('RESOURCE_TYPE_MISMATCH')
  }
  const realTypeRaw = obj.resourceType !== undefined && obj.resourceType !== null
    ? obj.resourceType
    : TABLE_LEGACY_DEFAULT_TYPE[table]
  const realIdentity = canonicalResourceIdentity(realTypeRaw)
  if (!realIdentity || realIdentity !== identity) throw bizError('RESOURCE_TYPE_MISMATCH')

  assertOrdinaryLibraryWrite(db, obj)
  return { identity }
}

/** 校验成员数组形状（不触库） */
function validateMembersShape(members) {
  if (!Array.isArray(members) || members.length === 0 || members.length > MEMBERS_BATCH_MAX) {
    return false
  }
  for (const m of members) {
    if (m === null || typeof m !== 'object' || Array.isArray(m)) return false
    if (typeof m.resourceType !== 'string') return false
    if (!isValidResourceId(m.resourceId)) return false
  }
  return true
}

/** 事务内读取分类并要求 kind='custom' */
function requireCustomCategory(db, categoryId) {
  const row = db.prepare('SELECT id, kind FROM categories WHERE id = ?').get(categoryId)
  if (!row) throw bizError('CATEGORY_NOT_FOUND')
  if (row.kind !== 'custom') throw bizError('CUSTOM_ONLY_OPERATION')
}

/**
 * Upsert a root custom category for a smart-import creator. All SQL uses the
 * caller's active transaction; name normalization and category policy remain
 * shared with the public category repository.
 */
function upsertCreatorRootCategoryTx(db, rawDisplayName) {
  const name = normalizeDisplayName(rawDisplayName)
  if (!name.ok) throw bizError('INVALID_INPUT')

  const existing = db.prepare('SELECT * FROM categories WHERE nameKey = ?').get(name.nameKey)
  if (existing) {
    if (existing.kind !== 'custom') throw bizError('CATEGORY_NAME_TAKEN')
    return { categoryId: existing.id, created: false }
  }

  const now = new Date().toISOString()
  const maxOrderRow = db.prepare('SELECT COALESCE(MAX(sortOrder), 0) AS m FROM categories').get()
  const sortOrder = (maxOrderRow ? maxOrderRow.m : 0) + 1
  const insert = db.prepare(
    'INSERT INTO categories ' +
    '(id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt) ' +
    "VALUES (?, 'custom', ?, ?, '', '', '', '[]', ?, 0, 1, ?, ?)"
  )

  let lastError = null
  for (let attempt = 0; attempt <= CUSTOM_ID_GENERATE_RETRIES; attempt++) {
    const id = generateCustomCategoryId()
    try {
      insert.run(id, name.value, name.nameKey, sortOrder, now, now)
      return { categoryId: id, created: true }
    } catch (error) {
      const kind = classifyConstraintError(error)
      if (kind === 'nameKey') {
        const raced = db.prepare('SELECT * FROM categories WHERE nameKey = ?').get(name.nameKey)
        if (raced && raced.kind === 'custom') {
          return { categoryId: raced.id, created: false }
        }
        throw bizError('CATEGORY_NAME_TAKEN')
      }
      if (kind === 'id') { lastError = error; continue }
      throw error
    }
  }
  throw lastError || new Error('creator category id generation exhausted')
}

/** Link trusted, newly-created smart-import resources to custom categories. */
function linkSmartImportMembersTx(db, input) {
  const { categoryIds, creatorCategoryName, members } = input || {}
  if (!Array.isArray(categoryIds) || categoryIds.length > APPLY_CATEGORY_IDS_MAX ||
      !Array.isArray(members) || members.length === 0 || members.length > 5000) {
    throw bizError('INVALID_INPUT')
  }
  assertOrdinaryLibraryIdentity(db, input, ...members)
  const targets = []
  const seen = new Set()
  const explicitTargets = new Set()
  for (const id of categoryIds) {
    if (!validateCategoryId(id) || seen.has(id)) throw bizError('INVALID_INPUT')
    seen.add(id)
    explicitTargets.add(id)
    targets.push(id)
  }

  let createdCategoryId = null
  let creatorTargetId = null
  if (creatorCategoryName !== undefined && creatorCategoryName !== null && creatorCategoryName !== '') {
    const upsert = upsertCreatorRootCategoryTx(db, creatorCategoryName)
    createdCategoryId = upsert.created ? upsert.categoryId : null
    creatorTargetId = upsert.categoryId
    if (!seen.has(upsert.categoryId)) {
      if (targets.length >= APPLY_CATEGORY_IDS_MAX) throw bizError('INVALID_INPUT')
      seen.add(upsert.categoryId)
      targets.push(upsert.categoryId)
    }
  }
  if (targets.length === 0) return { categoryIds: [], changedCategoryIds: [], createdCategoryId: null, addedCount: 0, skippedCount: 0 }

  const allowedByCategory = new Map()
  for (const categoryId of targets) {
    const row = db.prepare(
      'SELECT id, kind, allowedResourceTypes FROM categories WHERE id = ?'
    ).get(categoryId)
    if (!row) throw bizError('CATEGORY_NOT_FOUND')
    if (row.kind !== 'custom') throw bizError('CUSTOM_ONLY_OPERATION')
    allowedByCategory.set(categoryId, parseAllowedResourceTypesStrict(row.allowedResourceTypes))
  }

  const normalizedMembers = []
  const memberSeen = new Set()
  for (const member of members) {
    if (!member || typeof member !== 'object' || Array.isArray(member)) throw bizError('INVALID_INPUT')
    const identity = canonicalResourceIdentity(member.resourceType)
    if (!identity || !identityToTableName(identity)) throw bizError('INVALID_RESOURCE_TYPE')
    if (!isValidResourceId(member.resourceId)) throw bizError('INVALID_INPUT')
    const key = identity + '\u0000' + member.resourceId
    if (memberSeen.has(key)) throw bizError('INVALID_INPUT')
    memberSeen.add(key)
    const resolved = assertMemberResolvable(db, identity, member.resourceId)
    if (resolved.identity !== identity) throw bizError('RESOURCE_TYPE_MISMATCH')
    normalizedMembers.push({ identity, resourceId: member.resourceId })
  }

  const insert = db.prepare(
    'INSERT OR IGNORE INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?, ?, ?, ?)'
  )
  const now = new Date().toISOString()
  let addedCount = 0
  let skippedCount = 0
  const changedCategoryIds = []
  for (const categoryId of targets) {
    const allowed = allowedByCategory.get(categoryId)
    let categoryAddedCount = 0
    for (const member of normalizedMembers) {
      if (allowed.length > 0 && !allowed.includes(member.identity)) {
        if (categoryId === creatorTargetId) throw bizError('RESOURCE_TYPE_NOT_ALLOWED')
        if (!explicitTargets.has(categoryId)) throw bizError('RESOURCE_TYPE_NOT_ALLOWED')
        skippedCount++
        continue
      }
      const changes = insert.run(categoryId, member.identity, member.resourceId, now).changes
      addedCount += changes
      categoryAddedCount += changes
    }
    if (categoryAddedCount > 0) changedCategoryIds.push(categoryId)
  }
  return { categoryIds: targets, changedCategoryIds, createdCategoryId, addedCount, skippedCount }
}

/** 批量加入成员（单事务原子；严格语义，不写 pending） */
function addMembers(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const { categoryId, members } = input
  if (!validateCategoryId(categoryId)) return fail('INVALID_INPUT')
  if (!validateMembersShape(members)) return fail('INVALID_INPUT')

  let db = null
  try {
    db = acquireDb()
    let addedCount = 0
    let duplicateCount = 0
    const run = db.transaction(() => {
      assertOrdinaryLibraryIdentity(db, input, ...members)
      const catRow = db.prepare(
        'SELECT id, kind, allowedResourceTypes FROM categories WHERE id = ?'
      ).get(categoryId)
      if (!catRow) throw bizError('CATEGORY_NOT_FOUND')
      if (catRow.kind !== 'custom') throw bizError('CUSTOM_ONLY_OPERATION')
      // Phase 14（v3）：硬约束允许集——严格解析（fail-closed），损坏 → DATABASE_ERROR 零写入
      const allowed = parseAllowedResourceTypesStrict(catRow.allowedResourceTypes)
      const allowedSet = new Set(allowed)
      const now = new Date().toISOString()
      const insert = db.prepare(`
        INSERT OR IGNORE INTO category_members (categoryId, resourceType, resourceId, addedAt)
        VALUES (?, ?, ?, ?)
      `)
      for (const m of members) {
        const { identity } = assertMemberResolvable(db, m.resourceType, m.resourceId)
        // 允许集比对发生在身份终验之后（先证明真实身份=请求身份，再比对，杜绝伪造绕过）
        if (allowed.length > 0 && !allowedSet.has(identity)) {
          throw bizError('RESOURCE_TYPE_NOT_ALLOWED')
        }
        const res = insert.run(categoryId, identity, m.resourceId, now)
        if (res.changes === 1) addedCount++
        else duplicateCount++
      }
    })
    run.immediate()
    return { ok: true, data: { addedCount, duplicateCount } }
  } catch (err) {
    return mapError(err, 'addMembers')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/** 批量移除成员（单事务原子；缺失关系计入 missingCount 不报错） */
function removeMembers(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const { categoryId, members } = input
  if (!validateCategoryId(categoryId)) return fail('INVALID_INPUT')
  if (!validateMembersShape(members)) return fail('INVALID_INPUT')

  let db = null
  try {
    db = acquireDb()
    let removedCount = 0
    let missingCount = 0
    const run = db.transaction(() => {
      assertOrdinaryLibraryIdentity(db, input, ...members)
      requireCustomCategory(db, categoryId)
      const del = db.prepare(
        'DELETE FROM category_members WHERE categoryId = ? AND resourceType = ? AND resourceId = ?'
      )
      for (const m of members) {
        const identity = canonicalResourceIdentity(m.resourceType)
        if (!identity || !identityToTableName(identity)) throw bizError('INVALID_RESOURCE_TYPE')
        const res = del.run(categoryId, identity, m.resourceId)
        if (res.changes === 1) removedCount++
        else missingCount++
      }
    })
    run.immediate()
    return { ok: true, data: { removedCount, missingCount } }
  } catch (err) {
    return mapError(err, 'removeMembers')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// 读：成员列表（稳定 keyset 分页）
// ---------------------------------------------------------------------------

/** 编码分页游标：base64(JSON {t,i})（指向上一页最后一条被扫描的原始行） */
function encodeMembersCursor(resourceType, resourceId) {
  return Buffer.from(JSON.stringify({ t: resourceType, i: resourceId }), 'utf8').toString('base64')
}

/** 解码分页游标；非法 → null */
function decodeMembersCursor(cursor) {
  try {
    const obj = JSON.parse(Buffer.from(String(cursor), 'base64').toString('utf8'))
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return null
    if (typeof obj.t !== 'string' || typeof obj.i !== 'string') return null
    if (obj.t.length === 0 || obj.i.length === 0 || obj.i.length > RESOURCE_ID_MAX) return null
    return { t: obj.t, i: obj.i }
  } catch (_) {
    return null
  }
}

/**
 * listMembers / listMembersHydrated 共享的入参校验（Phase 14 抽取，行为与 Phase 13 逐字一致）。
 * @returns {{ ok: true, categoryId, normalizedTypes, effectiveLimit, decodedCursor } | { ok: false, code }}
 */
function prepareMembersListInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  const { categoryId, types, limit, cursor } = input
  if (!validateCategoryId(categoryId)) return { ok: false, code: 'INVALID_INPUT' }

  let effectiveLimit = MEMBERS_PAGE_DEFAULT_LIMIT
  if (limit !== undefined && limit !== null) {
    if (!Number.isInteger(limit) || limit < 1 || limit > MEMBERS_PAGE_MAX_LIMIT) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    effectiveLimit = limit
  }

  let normalizedTypes = null
  if (types !== undefined && types !== null) {
    if (!Array.isArray(types) || types.length === 0 || types.length > 32) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    normalizedTypes = []
    const seen = new Set()
    for (const t of types) {
      const identity = canonicalResourceIdentity(t)
      if (!identity || !identityToTableName(identity)) return { ok: false, code: 'INVALID_RESOURCE_TYPE' }
      if (!seen.has(identity)) { seen.add(identity); normalizedTypes.push(identity) }
    }
  }

  let decodedCursor = null
  if (cursor !== undefined && cursor !== null) {
    if (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > 2048) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    decodedCursor = decodeMembersCursor(cursor)
    if (!decodedCursor) return { ok: false, code: 'INVALID_INPUT' }
  }

  return { ok: true, categoryId, normalizedTypes, effectiveLimit, decodedCursor }
}

/**
 * 共享 keyset 页扫描（listMembers 与 listMembersHydrated 唯一游标实现，禁止第二套）。
 * 排序键 = 主键序 (resourceType ASC, resourceId ASC)；多取 1 行判定 nextCursor；
 * nextCursor 指向本页最后一条被扫描的原始行（孤儿行同样推进游标）。
 */
function scanMembersPage(db, { categoryId, normalizedTypes, effectiveLimit, decodedCursor }) {
  // total：types 过滤后的原始成员行数（孤儿过滤前）
  let totalSql = 'SELECT COUNT(*) AS c FROM category_members WHERE categoryId = ?'
  const totalParams = [categoryId]
  if (normalizedTypes) {
    totalSql += ` AND resourceType IN (${normalizedTypes.map(() => '?').join(',')})`
    totalParams.push(...normalizedTypes)
  }
  const total = db.prepare(totalSql).get(...totalParams).c

  let pageSql = 'SELECT resourceType, resourceId, addedAt FROM category_members WHERE categoryId = ?'
  const pageParams = [categoryId]
  if (normalizedTypes) {
    pageSql += ` AND resourceType IN (${normalizedTypes.map(() => '?').join(',')})`
    pageParams.push(...normalizedTypes)
  }
  if (decodedCursor) {
    pageSql += ' AND (resourceType > ? OR (resourceType = ? AND resourceId > ?))'
    pageParams.push(decodedCursor.t, decodedCursor.t, decodedCursor.i)
  }
  pageSql += ' ORDER BY resourceType ASC, resourceId ASC LIMIT ?'
  pageParams.push(effectiveLimit + 1)

  const rows = db.prepare(pageSql).all(...pageParams)
  const hasMore = rows.length > effectiveLimit
  const pageRows = hasMore ? rows.slice(0, effectiveLimit) : rows
  const last = pageRows.length > 0 ? pageRows[pageRows.length - 1] : null
  const nextCursor = hasMore && last ? encodeMembersCursor(last.resourceType, last.resourceId) : null
  return { total, pageRows, nextCursor }
}

/**
 * 成员列表（keyset 分页，排序键 = 主键序 (resourceType ASC, resourceId ASC)）。
 * - items 为孤儿过滤后的行；被过滤行计入 skippedOrphans 且仍推进游标（无死循环）。
 * - total 为 types 过滤后的原始成员行数（即时值）。
 * - 并发增删下永不产生重复；>2000 条可逐页完整访问。
 */
function listMembers(input) {
  const prepared = prepareMembersListInput(input)
  if (!prepared.ok) return fail(prepared.code)

  let db = null
  try {
    db = acquireDb()
    const category = db.prepare('SELECT id FROM categories WHERE id = ?').get(prepared.categoryId)
    if (!category) return fail('CATEGORY_NOT_FOUND')

    const { total, pageRows, nextCursor } = scanMembersPage(db, prepared)

    // 孤儿过滤（读时过滤，Codex 裁决 D3）：资源表中不存在的成员跳过但仍推进游标
    let skippedOrphans = 0
    const items = []
    const existsStmts = new Map()
    for (const row of pageRows) {
      const table = identityToTableName(row.resourceType)
      if (!table) { skippedOrphans++; continue }
      let stmt = existsStmts.get(table)
      if (!stmt) {
        stmt = db.prepare(`SELECT 1 AS x FROM "${table}" WHERE id = ?`)
        existsStmts.set(table, stmt)
      }
      if (!stmt.get(row.resourceId)) { skippedOrphans++; continue }
      items.push({ resourceType: row.resourceType, resourceId: row.resourceId, addedAt: row.addedAt })
    }

    return {
      ok: true,
      data: { items, total, nextCursor, skippedOrphans, limit: prepared.effectiveLimit },
    }
  } catch (err) {
    return mapError(err, 'listMembers')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * Phase 14：成员列表水合版（同一 keyset 扫描 + 服务端批量 jsonData 水合）。
 * - 分页/游标/total 语义与 listMembers 逐字一致（共享 prepareMembersListInput/scanMembersPage）。
 * - 每页按白名单表分组，每表恰一条参数化 IN 批查（≤ limit+1 ≤ 501 个占位符，禁止 N+1）。
 * - 孤儿（资源缺失 / jsonData 损坏 / 真实身份与成员身份不符——audio/audioFolder、
 *   videoFolder/animation 共表边界）计入 skippedOrphans 并跳过，游标仍按原始行推进。
 */
function listMembersHydrated(input) {
  const prepared = prepareMembersListInput(input)
  if (!prepared.ok) return fail(prepared.code)

  let db = null
  try {
    db = acquireDb()
    const category = db.prepare('SELECT id FROM categories WHERE id = ?').get(prepared.categoryId)
    if (!category) return fail('CATEGORY_NOT_FOUND')

    const { total, pageRows, nextCursor } = scanMembersPage(db, prepared)

    // 按表分组（不计数；统一在水合循环中计 skippedOrphans）
    const idsByTable = new Map()
    for (const row of pageRows) {
      const table = identityToTableName(row.resourceType)
      if (!table) continue
      if (!idsByTable.has(table)) idsByTable.set(table, [])
      idsByTable.get(table).push(row.resourceId)
    }

    // 每表恰一次参数化 IN 批查
    const jsonByTableId = new Map()
    for (const [table, ids] of idsByTable) {
      const placeholders = ids.map(() => '?').join(',')
      const found = db.prepare(
        `SELECT id, jsonData FROM "${table}" WHERE id IN (${placeholders})`
      ).all(...ids)
      for (const f of found) jsonByTableId.set(`${table}::${f.id}`, f.jsonData)
    }

    let skippedOrphans = 0
    const items = []
    for (const row of pageRows) {
      const table = identityToTableName(row.resourceType)
      if (!table) { skippedOrphans++; continue }
      const jsonText = jsonByTableId.get(`${table}::${row.resourceId}`)
      if (jsonText === undefined) { skippedOrphans++; continue }
      let obj
      try {
        obj = JSON.parse(jsonText)
      } catch (_) {
        skippedOrphans++; continue
      }
      if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) { skippedOrphans++; continue }
      // 身份终验（与 assertMemberResolvable / favorites setFavorite 步骤 6–9 同构）
      const realTypeRaw = obj.resourceType !== undefined && obj.resourceType !== null
        ? obj.resourceType
        : TABLE_LEGACY_DEFAULT_TYPE[table]
      const realIdentity = canonicalResourceIdentity(realTypeRaw)
      if (!realIdentity || realIdentity !== row.resourceType) { skippedOrphans++; continue }
      items.push({
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        addedAt: row.addedAt,
        jsonData: obj,
      })
    }

    return {
      ok: true,
      data: { items, total, nextCursor, skippedOrphans, limit: prepared.effectiveLimit },
    }
  } catch (err) {
    return mapError(err, 'listMembersHydrated')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * Phase 14（v3 §6.2）：跨分类原子成员操作。
 * - 单连接、单 IMMEDIATE 事务；任一分类/资源/允许集失败 → 所有分类全部增删回滚。
 * - 纯 remove（addCategoryIds 为空）：不访问任何资源表、不要求资源存在、不解析 jsonData，
 *   仅以基础校验 + 归一身份删除关系（可清理孤儿/损坏资源的残留关系，资源表查询 0 次/成员）。
 * - 含 add：每成员至多一次 assertMemberResolvable（结果复用于全部分类，不随分类数放大）。
 * - 允许集（§3.5 硬约束）经 parseAllowedResourceTypesStrict（fail-closed）。
 * - 重复关系 → duplicateCount，缺失关系 → missingCount，均不是失败。
 * - 成功后由 handler 恰好广播一次 categories-changed（{ changeType: 'members' }）。
 */
function applyMembers(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const { members, addCategoryIds, removeCategoryIds } = input
  if (!validateMembersShape(members)) return fail('INVALID_INPUT')
  if (!Array.isArray(addCategoryIds) || !Array.isArray(removeCategoryIds)) {
    return fail('INVALID_INPUT')
  }

  // 分类 ID 校验：逐个 validateCategoryId；含重复 → INVALID_INPUT（重复即歧义）
  const addIds = []
  const addSeen = new Set()
  for (const id of addCategoryIds) {
    if (!validateCategoryId(id)) return fail('INVALID_INPUT')
    if (addSeen.has(id)) return fail('INVALID_INPUT')
    addSeen.add(id)
    addIds.push(id)
  }
  const removeIds = []
  const removeSeen = new Set()
  for (const id of removeCategoryIds) {
    if (!validateCategoryId(id)) return fail('INVALID_INPUT')
    if (removeSeen.has(id)) return fail('INVALID_INPUT')
    removeSeen.add(id)
    removeIds.push(id)
  }
  // add/remove 交集必须为空
  for (const id of removeIds) {
    if (addSeen.has(id)) return fail('INVALID_INPUT')
  }
  // 合计 1–32：空操作与超限拒绝
  const totalCategories = addIds.length + removeIds.length
  if (totalCategories < 1 || totalCategories > APPLY_CATEGORY_IDS_MAX) {
    return fail('INVALID_INPUT')
  }

  // (b) 成员基础校验（所有操作一律执行，不触资源表）：归一身份 + 白名单表名
  const normalizedMembers = []
  for (const m of members) {
    const identity = canonicalResourceIdentity(m.resourceType)
    if (!identity || !identityToTableName(identity)) return fail('INVALID_RESOURCE_TYPE')
    normalizedMembers.push({ identity, resourceId: m.resourceId, rawType: m.resourceType })
  }

  let db = null
  try {
    db = acquireDb()
    const totals = { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0 }
    const byCategory = {}
    const run = db.transaction(() => {
      assertOrdinaryLibraryIdentity(db, input, ...members)
      // (a) 全部目标分类：存在 + kind='custom'；add 目标额外严格解析允许集（fail-closed）
      const allowedByCategory = new Map()
      for (const catId of addIds) {
        const row = db.prepare(
          'SELECT id, kind, allowedResourceTypes FROM categories WHERE id = ?'
        ).get(catId)
        if (!row) throw bizError('CATEGORY_NOT_FOUND')
        if (row.kind !== 'custom') throw bizError('CUSTOM_ONLY_OPERATION')
        allowedByCategory.set(catId, parseAllowedResourceTypesStrict(row.allowedResourceTypes))
      }
      for (const catId of removeIds) {
        const row = db.prepare('SELECT id, kind FROM categories WHERE id = ?').get(catId)
        if (!row) throw bizError('CATEGORY_NOT_FOUND')
        if (row.kind !== 'custom') throw bizError('CUSTOM_ONLY_OPERATION')
      }

      // (c) 资源终验：仅当含 add；每成员恰一次，结果复用于全部分类。
      //     纯 remove 完全跳过（0 次资源表访问）。
      if (addIds.length > 0) {
        for (const m of normalizedMembers) {
          assertMemberResolvable(db, m.rawType, m.resourceId)
        }
      }

      const now = new Date().toISOString()
      const insert = db.prepare(`
        INSERT OR IGNORE INTO category_members (categoryId, resourceType, resourceId, addedAt)
        VALUES (?, ?, ?, ?)
      `)
      const del = db.prepare(
        'DELETE FROM category_members WHERE categoryId = ? AND resourceType = ? AND resourceId = ?'
      )

      // (d) add：先比对允许集（不允许 → 整体回滚），再写入
      for (const catId of addIds) {
        const allowed = allowedByCategory.get(catId)
        const allowedSet = new Set(allowed)
        const stats = { op: 'add', added: 0, duplicates: 0 }
        for (const m of normalizedMembers) {
          if (allowed.length > 0 && !allowedSet.has(m.identity)) {
            throw bizError('RESOURCE_TYPE_NOT_ALLOWED')
          }
          const res = insert.run(catId, m.identity, m.resourceId, now)
          if (res.changes === 1) { stats.added++; totals.addedCount++ } else { stats.duplicates++; totals.duplicateCount++ }
        }
        byCategory[catId] = stats
      }

      // (e) remove：直接以已归一身份删除
      for (const catId of removeIds) {
        const stats = { op: 'remove', removed: 0, missing: 0 }
        for (const m of normalizedMembers) {
          const res = del.run(catId, m.identity, m.resourceId)
          if (res.changes === 1) { stats.removed++; totals.removedCount++ } else { stats.missing++; totals.missingCount++ }
        }
        byCategory[catId] = stats
      }
    })
    run.immediate()
    return {
      ok: true,
      data: {
        addedCount: totals.addedCount,
        duplicateCount: totals.duplicateCount,
        removedCount: totals.removedCount,
        missingCount: totals.missingCount,
        byCategory,
      },
    }
  } catch (err) {
    return mapError(err, 'applyMembers')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * Phase 14：全部分类计数（单连接一次调用，O(表数) 而非 O(行数×回查)）。
 * - 自定义分类 = category_members 原始行数（GROUP BY，孤儿过滤前，与 total 同语义）。
 * - 系统分类 = <pageId>_page 页面索引表原始行数（可能含失效索引，UI tooltip 注明）；
 *   表名仅经 legacyPageIdToPageTableName 白名单派生（10 个字面系统 id 全通过），
 *   sqlite_master 参数化确认存在性；表缺失 = 0。
 */
function getResourceCounts() {
  let db = null
  try {
    db = acquireDb()
    const counts = {}
    const categories = db.prepare('SELECT id, kind FROM categories').all()
    const customRows = db.prepare(
      'SELECT categoryId, COUNT(*) AS c FROM category_members GROUP BY categoryId'
    ).all()
    const customMap = new Map(customRows.map((r) => [r.categoryId, r.c]))
    const tableExistsStmt = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name = ?"
    )
    for (const cat of categories) {
      if (cat.kind === 'system') {
        const pageTable = legacyPageIdToPageTableName(cat.id)
        if (!pageTable || !tableExistsStmt.get(pageTable)) {
          counts[cat.id] = 0
          continue
        }
        counts[cat.id] = db.prepare(`SELECT COUNT(*) AS c FROM "${pageTable}"`).get().c
      } else {
        counts[cat.id] = customMap.get(cat.id) || 0
      }
    }
    return { ok: true, data: { counts } }
  } catch (err) {
    return mapError(err, 'getResourceCounts')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * Category-scoped, read-only aggregation over the existing Tag index.
 * System membership is joined through the trusted legacy page index (resources)
 * and resource_folders.pageId (folders); custom membership is direct
 * category_members membership. No resource JSON is read or hydrated.
 */
function categoryTagFacets(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input) ||
      !validateCategoryId(input.categoryId)) {
    return fail('INVALID_INPUT')
  }

  let db = null
  try {
    db = acquireDb()
    const tableExists = db.prepare(
      "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?"
    )
    const hasTable = (name) => !!tableExists.get(name)

    const category = db.prepare(
      'SELECT id, kind, allowedResourceTypes FROM categories WHERE id = ?'
    ).get(input.categoryId)
    if (!category) return fail('CATEGORY_NOT_FOUND')
    if (category.kind !== 'system' && category.kind !== 'custom') return fail('DATABASE_ERROR')
    const knownSystemSeed = SYSTEM_CATEGORY_SEED.find((item) => item.id === category.id)
    if ((category.kind === 'system') !== !!knownSystemSeed) return fail('DATABASE_ERROR')

    // Missing or uninitialized index is an error, never a successful empty facet list.
    if (!hasTable(RESOURCE_TAGS_TABLE) || !hasTable(SEARCH_INDEX_STATE_TABLE)) {
      return fail('DATABASE_ERROR')
    }
    const revision = db.prepare(
      `SELECT value FROM ${SEARCH_INDEX_STATE_TABLE} WHERE key = ?`
    ).get(REVISION_KEY)
    if (!revision || typeof revision.value !== 'string' || revision.value.trim() === '') {
      return fail('DATABASE_ERROR')
    }

    const systemSeed = category.kind === 'system' ? knownSystemSeed : null

    const customAllowedTypes = category.kind === 'custom'
      ? parseAllowedResourceTypesStrict(category.allowedResourceTypes)
      : null
    const systemAllowedTypes = systemSeed
      ? systemSeed.allowedResourceTypes.map((rawType) => canonicalResourceIdentity(rawType))
      : null
    if (systemAllowedTypes && systemAllowedTypes.some((identity) => !identity || !identityToTableName(identity))) {
      return fail('DATABASE_ERROR')
    }
    const allKnownIdentities = [...new Set(Object.values(IDENTITY_ALIAS_MAP))]
      .filter((identity) => identityToTableName(identity))
    const allowedIdentities = category.kind === 'system'
      ? [...new Set(systemAllowedTypes)]
      : (customAllowedTypes.length > 0 ? customAllowedTypes : allKnownIdentities)

    if (allowedIdentities.length === 0) return fail('DATABASE_ERROR')

    const aliasTypesFor = (identity) => Object.entries(IDENTITY_ALIAS_MAP)
      .filter(([, canonical]) => canonical === identity)
      .map(([rawType]) => rawType)
    const placeholders = (values) => values.map(() => '?').join(', ')
    const scopedSelects = []
    const params = []

    if (category.kind === 'system') {
      const pageTable = legacyPageIdToPageTableName(systemSeed.id)
      if (!pageTable || !/^[a-z0-9_]+_page$/.test(pageTable) ||
          !hasTable(pageTable) || !hasTable('resource_folders')) {
        return fail('DATABASE_ERROR')
      }

      for (const identity of allowedIdentities) {
        const tableName = identityToTableName(identity)
        const aliases = aliasTypesFor(identity)
        if (!tableName || !/^[A-Za-z][A-Za-z0-9_]*$/.test(tableName) || aliases.length === 0) {
          return fail('DATABASE_ERROR')
        }

        scopedSelects.push(`
          SELECT tags.tagCanonical, tags.tagDisplay
          FROM ${RESOURCE_TAGS_TABLE} AS tags
          INNER JOIN "${tableName}" AS resource ON resource.id = tags.resourceId
          WHERE tags.entityKind = 'resource'
            AND tags.resourceType = ?
            AND EXISTS (
              SELECT 1 FROM "${pageTable}" AS page
              WHERE page.resourceId = tags.resourceId
                AND page.resourceType IN (${placeholders(aliases)})
            )
        `)
        params.push(identity, ...aliases)
      }

      // resource_folders is the authoritative page membership source for folder entities.
      for (const identity of allowedIdentities) {
        const aliases = aliasTypesFor(identity)
        if (aliases.length === 0) return fail('DATABASE_ERROR')
        scopedSelects.push(`
          SELECT tags.tagCanonical, tags.tagDisplay
          FROM ${RESOURCE_TAGS_TABLE} AS tags
          INNER JOIN resource_folders AS folder ON folder.id = tags.resourceId
          WHERE tags.entityKind = 'folder'
            AND tags.resourceType = ?
            AND folder.pageId = ?
            AND folder.resourceType IN (${placeholders(aliases)})
        `)
        params.push(identity, systemSeed.id, ...aliases)
      }
    } else {
      for (const identity of allowedIdentities) {
        const tableName = identityToTableName(identity)
        if (!tableName || !/^[A-Za-z][A-Za-z0-9_]*$/.test(tableName)) return fail('DATABASE_ERROR')
        scopedSelects.push(`
          SELECT tags.tagCanonical, tags.tagDisplay
          FROM ${RESOURCE_TAGS_TABLE} AS tags
          INNER JOIN "${tableName}" AS resource ON resource.id = tags.resourceId
          WHERE tags.entityKind = 'resource'
            AND tags.resourceType = ?
            AND EXISTS (
              SELECT 1 FROM category_members AS member
              WHERE member.categoryId = ?
                AND member.resourceType = tags.resourceType
                AND member.resourceId = tags.resourceId
            )
        `)
        params.push(identity, input.categoryId)
      }
    }

    const rows = db.prepare(`
      SELECT tagCanonical, MIN(tagDisplay) AS tagDisplay, COUNT(*) AS count
      FROM (${scopedSelects.join('\nUNION ALL\n')}) AS scoped_tags
      GROUP BY tagCanonical
      ORDER BY tagCanonical COLLATE NOCASE ASC, tagCanonical ASC
    `).all(...params)

    return {
      ok: true,
      data: {
        categoryId: input.categoryId,
        facets: rows.map((row) => ({
          tagCanonical: row.tagCanonical,
          tagDisplay: row.tagDisplay,
          count: Number(row.count),
        })),
      },
    }
  } catch (err) {
    return mapError(err, 'categoryTagFacets')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/** 某资源所属的全部自定义分类 id */
function listCategoriesForResource(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT')
  }
  const { resourceType, resourceId } = input
  const identity = canonicalResourceIdentity(resourceType)
  if (!identity || !identityToTableName(identity)) return fail('INVALID_RESOURCE_TYPE')
  if (!isValidResourceId(resourceId)) return fail('INVALID_INPUT')

  let db = null
  try {
    db = acquireDb()
    const rows = db.prepare(
      'SELECT categoryId FROM category_members WHERE resourceType = ? AND resourceId = ? ORDER BY categoryId ASC'
    ).all(identity, resourceId)
    return { ok: true, data: { categoryIds: rows.map((r) => r.categoryId) } }
  } catch (err) {
    return mapError(err, 'listCategoriesForResource')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// 只读：遗留导入状态（测试/完成报告用；不暴露为 IPC）
// ---------------------------------------------------------------------------

function getLegacyUnits() {
  let db = null
  try {
    db = acquireDb()
    const rows = db.prepare(
      'SELECT * FROM category_legacy_units ORDER BY legacyPageKey ASC'
    ).all()
    return { ok: true, data: { units: rows } }
  } catch (err) {
    return mapError(err, 'getLegacyUnits')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

function getLegacySourceEntries() {
  let db = null
  try {
    db = acquireDb()
    const rows = db.prepare(
      'SELECT * FROM category_legacy_sources ORDER BY legacyPageKey ASC, sourceKind ASC'
    ).all()
    return { ok: true, data: { sources: rows } }
  } catch (err) {
    return mapError(err, 'getLegacySourceEntries')
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

module.exports = {
  // 常量（供测试与 handler 复用）
  PUBLIC_ERROR_CODES,
  PUBLIC_MESSAGES,
  CATEGORY_TABLES,
  MEMBERS_PAGE_DEFAULT_LIMIT,
  MEMBERS_PAGE_MAX_LIMIT,
  MEMBERS_BATCH_MAX,
  APPLY_CATEGORY_IDS_MAX,
  CATEGORY_MAX_DEPTH,
  // 内部工具（legacy-import 复用；测试可见）
  fail,
  bizError,
  toNameKey,
  normalizeDisplayName,
  encodeMembersCursor,
  assertMemberResolvable,
  acquireDb,
  // 公开 API
  listCategories,
  getCategory,
  createCategory,
  updateCategory,
  reorderCategories,
  resetSystemCategory,
  deleteCategory,
  addMembers,
  upsertCreatorRootCategoryTx,
  linkSmartImportMembersTx,
  removeMembers,
  applyMembers,
  listMembers,
  listMembersHydrated,
  getResourceCounts,
  categoryTagFacets,
  listCategoriesForResource,
  getLegacyUnits,
  getLegacySourceEntries,
  // 测试 seam
  __setDbFactory,
  __resetDbFactory,
}
