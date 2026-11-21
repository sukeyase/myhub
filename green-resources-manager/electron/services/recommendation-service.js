/**
 * 本地 Tag 相似推荐引擎（Phase 18 Round 1：核心引擎，仅设计报告 v6 步骤 3—13）
 *
 * 本阶段不实现 IPC / sender 校验 / preload / settings 两次检查（#C1/#C3 留 Round 2 接线）。
 *
 * 流水线（与设计报告 §六一致）：
 *   步骤 3   单次显式只读事务（db.transaction）收集完整快照，事务内禁止 await
 *   （事务完成 → finally 关闭连接 → 之后才执行异步 Availability，#C2 在任何 await 前关闭）
 *   步骤 5   include/any/exclude Tag 硬过滤（原子候选：独立资源 + 独立文件夹）
 *   步骤 6   加权 Jaccard / 收藏 / 活动 / freshness → baseScore
 *   步骤 7   异步批量 Availability（无 AVAILABILITY_CAP，全量参与；单次 listVolumes）
 *   步骤 8   硬 Availability 过滤（missing/unknown 移除，drive-offline 保留尾排）
 *   步骤 9   媒体组聚合（allValidMembers 与 eligibleMembers 严格分离）
 *   步骤 10  文件夹折叠（最深优先，0.4/0.6 权重，Map<entityKey,candidate> 单条去重）
 *   步骤 11  pageId 内容类型多样性惩罚
 *   步骤 12  确定性排序：availabilityRank ASC → finalScore DESC → entityKey ASC
 *   步骤 13  截断到 limit
 *
 * 约束：零缓存、零写库、零网络、零遥测；stripInternal 不泄露内部路径/binding/表名。
 * 媒体组 context 的来源 Tag 集需要成员 availability，故 Availability 批量解析包含
 * context 组全体 allValidMembers（保证「媒体组读 eligibleMembers 并集」语义），
 * 该顺序调整对非组 context 无任何行为影响。
 */

const { canonicalResourceIdentity, identityToTableName } = require('../database/resource-identity')
const { selectTopRanked } = require('./recommendation-top-k')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { canonicalizeTag } = require('../utils/tag-normalization')
const { resolveTagEntriesBatch, entityKeyOf } = require('../utils/tag-batch-resolver')

// ===== 冻结常量 =====
const ALLOWED_PAGE_IDS = new Set(['games','software','images','single-image','videos','anime-series','novels','websites','audio','other'])
const IDENTITY_TO_DEFAULT_PAGE_ID = Object.freeze({ games:'games', software:'software', manga:'images', singleImage:'single-image', video:'videos', videoFolder:'anime-series', novel:'novels', website:'websites', audio:'audio', audioFolder:'audio', other:'other' })

const DEFAULT_WEIGHTS = Object.freeze({ tag: 0.55, favorite: 0.20, activity: 0.15, freshness: 0.10 })
const WEIGHT_KEYS = ['tag', 'favorite', 'activity', 'freshness']
const MIN_LIMIT = 1
const MAX_LIMIT = 50
const DEF_LIMIT = 10
const MAX_TAG_INPUT = 10
const MAX_ID_LENGTH = 256
const MAX_DEPTH = 64
const ACTIVITY_WINDOW_MS = 30 * 24 * 3600 * 1000
const HOME_ACTIVITY_COUNT = 10
const MAX_GROUP_MATCHED_MEMBERS = 10
const FOLDER_MIN_HIT_MEMBERS = 2
const FOLDER_HIT_RATIO_THRESHOLD = 0.5
const FOLDER_SCORE_THRESHOLD = 0.3
const FOLDER_SELF_WEIGHT = 0.4
const MEMBER_AVG_WEIGHT = 0.6
const TYPE_DIV_PENALTY_RATE = 0.05
const FRESHNESS_YEAR_MS = 365 * 24 * 3600 * 1000
const AVAILABILITY_RANK = Object.freeze({ available: 0, 'drive-offline': 1 })

// ===== 输入验证 =====
function validateTags(raw) {
  if (raw === undefined || raw === null) return { tags: [], ok: true }
  if (!Array.isArray(raw) || raw.length > MAX_TAG_INPUT) return { ok: false, code: 'INVALID_INPUT' }
  const tags = []
  for (const t of raw) {
    if (typeof t !== 'string') return { ok: false, code: 'INVALID_INPUT' }
    const c = canonicalizeTag(t)
    if (!c) return { ok: false, code: 'INVALID_INPUT' }
    if (!tags.includes(c.tagCanonical)) tags.push(c.tagCanonical)
  }
  return { tags, ok: true }
}

function normalizeWeights(raw) {
  if (raw === undefined || raw === null) return { weights: { ...DEFAULT_WEIGHTS }, warnings: [], ok: true }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, code: 'INVALID_INPUT' }
  const out = {}
  for (const key of WEIGHT_KEYS) {
    const v = raw[key]
    if (v === undefined) { out[key] = DEFAULT_WEIGHTS[key]; continue }
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) return { ok: false, code: 'INVALID_INPUT' }
    out[key] = v
  }
  if (out.tag + out.favorite + out.activity + out.freshness === 0) {
    return { weights: { ...DEFAULT_WEIGHTS }, warnings: ['weights_all_zero_fallback'], ok: true }
  }
  return { weights: out, warnings: [], ok: true }
}

function normalizeLimit(raw) {
  if (raw === undefined || raw === null) return { limit: DEF_LIMIT, ok: true }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < MIN_LIMIT || raw > MAX_LIMIT) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  return { limit: raw, ok: true }
}

function normalizeContext(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, code: 'INVALID_INPUT' }
  const kind = raw.kind
  if (kind === 'home') return { context: { kind: 'home' }, ok: true }
  if (kind === 'resource') {
    const identity = canonicalResourceIdentity(raw.resourceType)
    if (!identity) return { ok: false, code: 'INVALID_INPUT' }
    if (typeof raw.resourceId !== 'string' || raw.resourceId.length === 0 || raw.resourceId.length > MAX_ID_LENGTH) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    const pageId = IDENTITY_TO_DEFAULT_PAGE_ID[identity] || 'other'
    if (!ALLOWED_PAGE_IDS.has(pageId)) return { ok: false, code: 'INVALID_INPUT' }
    return { context: { kind: 'resource', identity, resourceType: identity, resourceId: raw.resourceId, pageId }, ok: true }
  }
  if (kind === 'folder') {
    if (typeof raw.folderId !== 'string' || raw.folderId.length === 0 || raw.folderId.length > MAX_ID_LENGTH) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    if (typeof raw.pageId !== 'string' || !ALLOWED_PAGE_IDS.has(raw.pageId)) return { ok: false, code: 'INVALID_INPUT' }
    return { context: { kind: 'folder', folderId: raw.folderId, pageId: raw.pageId }, ok: true }
  }
  if (kind === 'mediaGroup') {
    if (typeof raw.groupId !== 'string' || raw.groupId.length === 0 || raw.groupId.length > MAX_ID_LENGTH) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    if (typeof raw.pageId !== 'string' || !ALLOWED_PAGE_IDS.has(raw.pageId)) return { ok: false, code: 'INVALID_INPUT' }
    return { context: { kind: 'mediaGroup', groupId: raw.groupId, pageId: raw.pageId }, ok: true }
  }
  return { ok: false, code: 'INVALID_INPUT' }
}

/**
 * 统一纯输入验证（单一事实来源，Phase 18 Round 2 修复）。
 *
 * IPC 层（recommendation-handlers）与 service.query 必须复用本函数，
 * 禁止复制两套可能漂移的校验逻辑。
 * 纯函数：不打开数据库、不访问文件系统、不调用 listVolumes / availabilityResolver。
 *
 * 覆盖：
 *  - null / undefined / 数组 / 原始值 / 缺少 context → INVALID_INPUT
 *  - 四种 context（home / resource / folder / mediaGroup）结构、必填字段、
 *    pageId 白名单、resourceType 规范身份
 *  - limit 必须为 1～50 的整数
 *  - weights 对象类型、字段类型、0～1 边界（全 0 → 回退默认 + warning）
 *  - includeTags / anyTags / excludeTags：数组、≤10 项、成员必须为字符串且可规范化
 *
 * @param {unknown} input
 * @returns {{ ok: true, context, limit, includeTags, anyTags, excludeTags, weights, warnings }
 *         | { ok: false, code: 'INVALID_INPUT', message: 'INVALID_INPUT' }}
 */
function normalizeRecommendationInput(input) {
  const raw = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const warnings = []

  const cctx = normalizeContext(raw.context)
  if (!cctx.ok) return { ok: false, code: 'INVALID_INPUT', message: 'INVALID_INPUT' }

  const clm = normalizeLimit(raw.limit)
  if (!clm.ok) return { ok: false, code: 'INVALID_INPUT', message: 'INVALID_INPUT' }

  const inc = validateTags(raw.includeTags)
  if (!inc.ok) return { ok: false, code: 'INVALID_INPUT', message: 'INVALID_INPUT' }

  const anyT = validateTags(raw.anyTags)
  if (!anyT.ok) return { ok: false, code: 'INVALID_INPUT', message: 'INVALID_INPUT' }

  const exc = validateTags(raw.excludeTags)
  if (!exc.ok) return { ok: false, code: 'INVALID_INPUT', message: 'INVALID_INPUT' }

  const wres = normalizeWeights(raw.weights)
  if (!wres.ok) return { ok: false, code: 'INVALID_INPUT', message: 'INVALID_INPUT' }
  warnings.push(...wres.warnings)

  return {
    ok: true,
    context: cctx.context,
    limit: clm.limit,
    includeTags: inc.tags,
    anyTags: anyT.tags,
    excludeTags: exc.tags,
    weights: wres.weights,
    warnings,
  }
}

// ===== 评分纯函数 =====
/** 普通 Jaccard（context 模式）：penalty 仅影响分子 adjustedIntersection；分母使用原始 union */
function computeTagSimContext(Tc, Ta, penalties) {
  if (Tc.size === 0) return 0
  let rawInter = 0
  let adjustedInter = 0
  for (const t of Ta) {
    if (Tc.has(t)) {
      rawInter++
      const p = (penalties && Object.prototype.hasOwnProperty.call(penalties, t) && penalties[t] !== undefined) ? penalties[t] : 0
      adjustedInter += Math.max(0.01, 1 - p)
    }
  }
  const rawUnion = Tc.size + Ta.size - rawInter
  return rawUnion > 0 ? adjustedInter / rawUnion : 0
}

/** 兴趣加权 Jaccard（home 模式）：每个匹配 tag weight × (1-penalty)，denominator 保持 UTotal */
function computeTagSimHome(W, UTotal, Ta, penalties) {
  if (UTotal === 0) return 0
  let s = 0
  for (const t of Ta) {
    const w = W.get(t) || 0
    if (w > 0) {
      const p = (penalties && Object.prototype.hasOwnProperty.call(penalties, t) && penalties[t] !== undefined) ? penalties[t] : 0
      s += w * Math.max(0.01, 1 - p)
    }
  }
  return s / UTotal
}

/** freshness：1−min(1, max(0, (now−createdAt)/365d))；缺 createdAt/非法 → 0.5 */
function computeFresh(createdAtMs, nowMs) {
  if (createdAtMs === null || !Number.isFinite(createdAtMs)) return 0.5
  const age = Math.max(0, nowMs - createdAtMs)
  return 1 - Math.min(1, age / FRESHNESS_YEAR_MS)
}

function weightedScore(tagSim, fav, act, fresh, weights) {
  const sum = weights.tag + weights.favorite + weights.activity + weights.freshness
  if (sum === 0) return 0
  return (weights.tag * tagSim + weights.favorite * fav + weights.activity * act + weights.freshness * fresh) / sum
}

function clamp01(v) { return Math.min(1, Math.max(0, v)) }

/** 计算候选 Tag 与来源集的实际交集，canonical 去重 + 确定性排序 */
function computeMatchedTagCanonicals(canonSet, contextKind, Tc, homeU) {
  if (contextKind === 'home') return [...canonSet].filter(t => (homeU.get(t) || 0) > 0).sort()
  if (Tc) return [...canonSet].filter(t => Tc.has(t)).sort()
  return []
}

/**
 * 构造普通候选的可解释原因。顺序固定：
 *   tag-overlap → favorite → recent-activity → recently-added
 * 媒体组 / 折叠文件夹各自使用自己的原因，不调用此函数。
 */
function buildAtomReasons({ tagSim, fav, act, fresh, weights, matchedTagCanonicals }) {
  const reasons = []
  if (tagSim > 0 && weights.tag > 0 && matchedTagCanonicals.length > 0) {
    reasons.push({ code: 'tag-overlap', matchedTagCanonicals, detail: `${matchedTagCanonicals.length} 个共同标签` })
  }
  if (fav > 0 && weights.favorite > 0) {
    reasons.push({ code: 'favorite', detail: '已收藏' })
  }
  if (act > 0 && weights.activity > 0) {
    reasons.push({ code: 'recent-activity', detail: '近期有活动' })
  }
  if (fresh > 0 && weights.freshness > 0) {
    reasons.push({ code: 'recently-added', detail: '近期添加' })
  }
  return reasons
}

function passTags(canonicalSet, inc, anyT, exc) {
  for (const t of exc) if (canonicalSet.has(t)) return false
  for (const t of inc) if (!canonicalSet.has(t)) return false
  if (anyT.length > 0) {
    let ok = false
    for (const t of anyT) if (canonicalSet.has(t)) { ok = true; break }
    if (!ok) return false
  }
  return true
}

// ===== 工具 =====
function safeParse(s) {
  try { const p = JSON.parse(s); if (p && typeof p === 'object' && !Array.isArray(p)) return p } catch (_) {}
  return null
}
function tableExists(db, name) { return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name) }
function typedError(code) { return Object.assign(new Error(code), { code }) }
function createdAtMsOf(value) {
  if (!value || typeof value !== 'string') return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}
function eKeyResource(identity, resourceId) { return entityKeyOf('resource', identity, resourceId) }
function eKeyFolder(folderId) { return `folder::${folderId}` }
function eKeyGroup(groupId) { return `group::${groupId}` }

const RECOMMENDATION_STAGE_NAMES = new Set([
  'snapshot.decode',
  'snapshot.tagBatch',
  'query.preAvailability',
  'query.postAvailability',
  'query.scoreAndGroup',
  'query.folderCollapse',
  'query.finalRank',
])

/**
 * 测试注入的最小阶段观测器。观测器的时钟/记录异常只能丢弃诊断，不能
 * 进入推荐业务异常或改变原有控制流。记录只携带固定 stage、时长、次数。
 */
function createStageProbeRuntime(stageProbe) {
  let readClock
  let recordStage
  try {
    readClock = stageProbe && stageProbe.now
    recordStage = stageProbe && stageProbe.record
  } catch (_) {
    return null
  }
  if (typeof readClock !== 'function' || typeof recordStage !== 'function') return null

  const read = () => {
    try {
      const value = readClock()
      return Number.isFinite(value) ? value : null
    } catch (_) {
      return null
    }
  }
  const elapsed = (startedAt) => {
    if (!Number.isFinite(startedAt)) return null
    const endedAt = read()
    if (!Number.isFinite(endedAt) || endedAt < startedAt) return null
    return endedAt - startedAt
  }
  const record = (stage, elapsedMs, count, droppedCount = 0) => {
    if (!RECOMMENDATION_STAGE_NAMES.has(stage)) return
    const validElapsed = Number.isFinite(elapsedMs) && elapsedMs >= 0
    const validCount = Number.isInteger(count) && count >= 0
    const validDroppedCount = Number.isInteger(droppedCount) && droppedCount >= 0
    const normalizedDroppedCount = (validDroppedCount ? droppedCount : 0) + (validElapsed && validCount ? 0 : 1)
    try {
      recordStage({
        stage,
        elapsedMs: validElapsed ? elapsedMs : 0,
        count: validElapsed && validCount ? count : 0,
        droppedCount: normalizedDroppedCount,
      })
    } catch (_) {}
  }
  return { start: read, elapsed, record }
}

// ===== 数据库工厂（fail-closed）=====
let __testRecommendationDbFactory = null
function __setRecommendationDbFactory(f) { __testRecommendationDbFactory = f }
function __resetRecommendationDbFactory() { __testRecommendationDbFactory = null }
function acquireDb() {
  if (__testRecommendationDbFactory) return __testRecommendationDbFactory()
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') throw new Error('TEST_DB_NOT_CONFIGURED')
  const Database = require('better-sqlite3')
  const { getDatabasePath } = require('../database/sqlite')
  return new Database(getDatabasePath())
}

// ===== 步骤 3：单次显式只读事务收集完整快照 =====
/**
 * @returns {object} snapshot：
 *   resourceMap  Map<identity::resourceId, {identity, id, p, table}>
 *   folders      Array<{id, pageId, identity, p}>
 *   folderById   Map<folderId, folder>
 *   groups       Array<{id, pageId, displayName, createdAt, allValidMembers}>
 *   tagMap       Map<entityKey, entries>
 *   activity     { byResource: Map<key, count>, recent: Array<{identity, resourceId, occurredAt}> }
 *   childrenOf   Map<parentFolderId, [childFolder]>
 *   depthOf      Map<folderId, depth>
 *   homeInterest Map<tagCanonical, weight>（仅 home 模式）
 *   nowMs        number
 */
function collectSnapshot(db, context, nowFn, stageRuntime) {
  const decodeMeasure = stageRuntime ? { elapsedMs: 0, segmentCount: 0, droppedCount: 0 } : null
  const finishDecodeSegment = (startedAt) => {
    if (!decodeMeasure) return
    const elapsedMs = stageRuntime.elapsed(startedAt)
    if (elapsedMs === null) {
      decodeMeasure.droppedCount++
      return
    }
    decodeMeasure.elapsedMs += elapsedMs
    decodeMeasure.segmentCount++
  }

  // ---- 3a(1) 十张资源表各一次全表读取 ----
  const resourceMap = new Map()
  for (const table of RESOURCE_TABLES) {
    const rows = db.prepare(`SELECT id, jsonData FROM "${table}" WHERE json_valid(jsonData)=1`).all()
    const decodeStartedAt = stageRuntime ? stageRuntime.start() : null
    try {
      for (const row of rows) {
        const p = safeParse(row.jsonData)
        if (!p) continue
        const identity = canonicalResourceIdentity(typeof p.resourceType === 'string' ? p.resourceType : null)
        if (!identity || identityToTableName(identity) !== table) continue
        resourceMap.set(eKeyResource(identity, row.id), { identity, id: row.id, p, table })
      }
    } finally {
      finishDecodeSegment(decodeStartedAt)
    }
  }

  // ---- 3a(2) resource_folders 一次（pageId 白名单内）----
  const folders = []
  const folderById = new Map()
  const pageList = [...ALLOWED_PAGE_IDS]
  const fRows = db.prepare(
    `SELECT id, pageId, resourceType, jsonData FROM resource_folders WHERE json_valid(jsonData)=1 AND pageId IN (${pageList.map(() => '?').join(',')})`
  ).all(...pageList)
  const folderDecodeStartedAt = stageRuntime ? stageRuntime.start() : null
  try {
    for (const f of fRows) {
      const p = safeParse(f.jsonData)
      if (!p) continue
      const identity = canonicalResourceIdentity(typeof f.resourceType === 'string' ? f.resourceType : null)
      if (!identity) continue
      const folder = { id: f.id, pageId: f.pageId, identity, p }
      folders.push(folder)
      folderById.set(f.id, folder)
    }
  } finally {
    finishDecodeSegment(folderDecodeStartedAt)
  }

  if (decodeMeasure) {
    stageRuntime.record('snapshot.decode', decodeMeasure.elapsedMs, decodeMeasure.segmentCount, decodeMeasure.droppedCount)
  }

  // ---- 3a(3) media_groups + media_group_members 各一次 ----
  const groups = []
  const groupById = new Map()
  if (tableExists(db, 'media_groups')) {
    const mgRows = db.prepare(`SELECT id, pageId, displayName, createdAt, updatedAt FROM media_groups`).all()
    for (const mg of mgRows) {
      if (!ALLOWED_PAGE_IDS.has(mg.pageId)) continue
      const group = { id: mg.id, pageId: mg.pageId, displayName: mg.displayName || '', createdAt: mg.createdAt || null, members: [] }
      groups.push(group)
      groupById.set(mg.id, group)
    }
    const mRows = db.prepare(`SELECT resourceType, resourceId, role, groupId, sortOrder FROM media_group_members`).all()
    for (const m of mRows) {
      const g = groupById.get(m.groupId)
      if (g) g.members.push(m)
    }
    // 确定性排序：sortOrder ASC → resourceType → resourceId（不依赖未声明的行顺序）
    for (const g of groups) {
      g.members.sort((a, b) =>
        (a.sortOrder - b.sortOrder) ||
        a.resourceType.localeCompare(b.resourceType) ||
        a.resourceId.localeCompare(b.resourceId)
      )
    }
  }

  // ---- 3b 批量 Tag 解析（一次 SQL）----
  const tagDescriptors = []
  for (const r of resourceMap.values()) {
    tagDescriptors.push({ entityKind: 'resource', resourceType: r.identity, resourceId: r.id, rawTags: r.p.tags })
  }
  for (const f of folders) {
    tagDescriptors.push({ entityKind: 'folder', resourceType: f.identity, resourceId: f.id, rawTags: f.p.tags })
  }
  const tagBatchStartedAt = stageRuntime ? stageRuntime.start() : null
  const tagMap = resolveTagEntriesBatch(db, tagDescriptors)
  if (stageRuntime) stageRuntime.record('snapshot.tagBatch', stageRuntime.elapsed(tagBatchStartedAt), 1)

  // ---- 3c 批量活动读取（一次 SQL，30 天窗口）----
  const nowMs = nowFn()
  const byResource = new Map()
  const recent = []
  if (tableExists(db, 'resource_activity')) {
    const cutoff = new Date(nowMs - ACTIVITY_WINDOW_MS).toISOString()
    const rows = db.prepare(
      `SELECT resourceId, resourceType, action, occurredAt FROM resource_activity WHERE occurredAt >= ? ORDER BY occurredAt DESC`
    ).all(cutoff)
    for (const row of rows) {
      const identity = canonicalResourceIdentity(row.resourceType)
      if (!identity) continue
      const key = eKeyResource(identity, row.resourceId)
      byResource.set(key, (byResource.get(key) || 0) + 1)
      recent.push({ identity, resourceId: row.resourceId, occurredAt: row.occurredAt })
    }
  }
  const activity = { byResource, recent }

  // ---- 3d 文件夹子树索引（同 pageId 内链接；循环/孤儿/跨 pageId 隔离）----
  const childrenOf = new Map()
  for (const f of folders) {
    const parentId = f.p && f.p.parentFolderId ? f.p.parentFolderId : null
    if (!parentId) continue
    const parent = folderById.get(parentId)
    if (!parent || parent.pageId !== f.pageId) continue
    if (!childrenOf.has(parentId)) childrenOf.set(parentId, [])
    childrenOf.get(parentId).push(f)
  }
  const depthOf = new Map()
  for (const f of folders) {
    let depth = 0
    const seen = new Set([f.id])
    let cur = f
    while (depth < MAX_DEPTH) {
      const parentId = cur.p && cur.p.parentFolderId ? cur.p.parentFolderId : null
      if (!parentId) break
      const parent = folderById.get(parentId)
      if (!parent || parent.pageId !== cur.pageId) break
      if (seen.has(parent.id)) break // 循环保护
      seen.add(parent.id)
      depth++
      cur = parent
    }
    depthOf.set(f.id, depth)
  }

  // ---- 3e 媒体组成员身份验证（从内存 resourceMap，零额外 SQL）----
  //     declIdent 直接作为 Map key 查找：命中即 actualIdent===declIdent 且
  //     identityToTableName(actualIdent)===实际表（收集时已保证），audio/audioFolder
  //     共表伪造身份天然隔离。
  for (const g of groups) {
    const allValidMembers = []
    for (const m of g.members) {
      const declIdent = canonicalResourceIdentity(m.resourceType)
      if (!declIdent) continue
      const hit = resourceMap.get(eKeyResource(declIdent, m.resourceId))
      if (!hit) continue
      allValidMembers.push({ mem: m, ident: hit.identity, res: hit })
    }
    g.allValidMembers = allValidMembers
  }

  // ---- 3f context 实体存在性验证 ----
  if (context.kind === 'resource') {
    const hit = resourceMap.get(eKeyResource(context.identity, context.resourceId))
    if (!hit) {
      // 区分类型不匹配：同 resourceId 但真实身份不同
      let mismatch = false
      for (const r of resourceMap.values()) {
        if (r.id === context.resourceId) { mismatch = true; break }
      }
      throw typedError(mismatch ? 'CONTEXT_TYPE_MISMATCH' : 'CONTEXT_NOT_FOUND')
    }
  } else if (context.kind === 'folder') {
    const f = folderById.get(context.folderId)
    if (!f) throw typedError('CONTEXT_NOT_FOUND')
    if (f.pageId !== context.pageId) throw typedError('CONTEXT_TYPE_MISMATCH')
  } else if (context.kind === 'mediaGroup') {
    const g = groupById.get(context.groupId)
    if (!g) throw typedError('CONTEXT_NOT_FOUND')
    if (g.pageId !== context.pageId) throw typedError('CONTEXT_TYPE_MISMATCH')
  }

  // ---- 3g home 兴趣集（仅 home 模式）----
  let homeInterest = null
  if (context.kind === 'home') {
    const seen = new Set()
    const chosen = []
    for (const a of recent) { // 已按 occurredAt DESC
      const key = eKeyResource(a.identity, a.resourceId)
      if (seen.has(key)) continue
      seen.add(key)
      chosen.push(a)
      if (chosen.length >= HOME_ACTIVITY_COUNT) break
    }
    const W = new Map()
    for (let idx = 0; idx < chosen.length; idx++) {
      const a = chosen[idx]
      const res = resourceMap.get(eKeyResource(a.identity, a.resourceId))
      if (!res) continue
      let w = Math.pow(0.9, idx)
      if (res.p.isFavorite === true) w = Math.min(1.0, w + 0.2)
      const entries = tagMap.get(eKeyResource(res.identity, res.id)) || []
      for (const e of entries) W.set(e.tagCanonical, (W.get(e.tagCanonical) || 0) + w)
    }
    homeInterest = W
  }

  return { resourceMap, folders, folderById, groups, groupById, tagMap, activity, childrenOf, depthOf, homeInterest, nowMs }
}

// ===== 服务 =====
function readRecommendationsEnabled(db) {
  const row = db.prepare("SELECT jsonData FROM settings WHERE id='main'").get()
  if (typeof row?.jsonData !== 'string') return true
  return safeParse(row.jsonData)?.recommendations?.enabled !== false
}

function createRecommendationService({
  acquireDb: acquireDbOpt, availabilityResolver = null, nowFn = Date.now, stageProbe = null,
  resourceTagMatchesOnly = false,
} = {}) {
  const open = acquireDbOpt || acquireDb
  const stageRuntime = createStageProbeRuntime(stageProbe)

  /**
   * @param {object} input { context, limit?, includeTags?, anyTags?, excludeTags?, weights? }
   * @returns {Promise<{ok:true, data:{hits, total, warnings}} | {ok:false, code, message}>}
   */
  async function query(input) {
    // ---- 步骤 1 输入验证（单一事实来源 normalizeRecommendationInput，纯函数）----
    const nres = normalizeRecommendationInput(input)
    if (!nres.ok) return { ok: false, code: 'INVALID_INPUT', message: 'INVALID_INPUT' }
    const { context, limit, includeTags, anyTags, excludeTags, weights, warnings } = nres
    // 三个规范化 Tag 约束数组均为空时不存在硬过滤：passTags 恒 true 且不读取 canonicalSet。
    // 此时不为硬过滤构造 tagMap 查找结果/映射数组/Set；有任一约束时保持原有 passTags 逻辑。
    const hasTagFilter = includeTags.length > 0 || anyTags.length > 0 || excludeTags.length > 0

    // ---- 步骤 3：单次显式只读事务收集快照；finally 关闭连接 ----
    let snapshot
    const db = open()
    try {
      snapshot = db.transaction(() => collectSnapshot(db, context, nowFn, stageRuntime))()
    } catch (err) {
      if (err && err.message === 'TEST_DB_NOT_CONFIGURED') throw err
      const code = (err && (err.code === 'CONTEXT_NOT_FOUND' || err.code === 'CONTEXT_TYPE_MISMATCH'))
        ? err.code : 'DATABASE_ERROR'
      return { ok: false, code, message: code }
    } finally {
      try { if (db && db.open) db.close() } catch (_) {}
    }

    const {
      resourceMap, folders, folderById, groups, groupById, tagMap,
      activity, childrenOf, depthOf, homeInterest, nowMs,
    } = snapshot

    const preAvailabilityStartedAt = stageRuntime ? stageRuntime.start() : null

    // ---- context 模式来源 Tag 集 T_c（home 模式为兴趣权重）----
    const excludedKeys = new Set()
    // Round 3: excludeEntityKeys（handler 已验证；添加到硬排除集合）
    if (Array.isArray(input.excludeEntityKeys)) {
      for (const ek of input.excludeEntityKeys) excludedKeys.add(ek)
    }
    let Tc = null
    let homeU = null
    let homeUTotal = 0
    if (context.kind === 'home') {
      homeU = homeInterest
      for (const w of homeU.values()) homeUTotal += w
    } else if (context.kind === 'resource') {
      Tc = new Set((tagMap.get(eKeyResource(context.identity, context.resourceId)) || []).map(e => e.tagCanonical))
      excludedKeys.add(eKeyResource(context.identity, context.resourceId))
    } else if (context.kind === 'folder') {
      const f = folderById.get(context.folderId)
      Tc = new Set((tagMap.get(entityKeyOf('folder', f.identity, context.folderId)) || []).map(e => e.tagCanonical))
      excludedKeys.add(eKeyFolder(context.folderId))
    } else { // mediaGroup — T_c 依赖成员 availability，在批量解析后计算
      const g = groupById.get(context.groupId)
      excludedKeys.add(eKeyGroup(context.groupId))
      for (const vm of g.allValidMembers) excludedKeys.add(eKeyResource(vm.ident, vm.mem.resourceId))
    }
    // Round 3: penalties（handler 已验证，此处直接使用）
    const tagPenalties = input.tagPenalties && typeof input.tagPenalties === 'object' && !Array.isArray(input.tagPenalties)
      ? input.tagPenalties : null
    const computeTagSim = (Ta) =>
      context.kind === 'home' ? computeTagSimHome(homeU, homeUTotal, Ta, tagPenalties) : computeTagSimContext(Tc, Ta, tagPenalties)

    // ---- 步骤 5：Tag 硬过滤（原子候选：独立资源 + 独立文件夹）----
    const atomicResources = []
    const atomicFolders = []
    for (const r of resourceMap.values()) {
      const key = eKeyResource(r.identity, r.id)
      if (excludedKeys.has(key)) continue
      const entries = tagMap.get(key) || []
      if (resourceTagMatchesOnly && !entries.some(entry => Tc?.has(entry.tagCanonical))) continue
      if (hasTagFilter) {
        if (!passTags(new Set(entries.map(e => e.tagCanonical)), includeTags, anyTags, excludeTags)) continue
      }
      atomicResources.push(r)
    }
    for (const f of resourceTagMatchesOnly ? [] : folders) {
      const key = eKeyFolder(f.id)
      if (excludedKeys.has(key)) continue
      if (hasTagFilter) {
        const entries = tagMap.get(entityKeyOf('folder', f.identity, f.id)) || []
        if (!passTags(new Set(entries.map(e => e.tagCanonical)), includeTags, anyTags, excludeTags)) continue
      }
      atomicFolders.push(f)
    }

    // ---- 步骤 7：异步 Availability（#C2 已关闭，零 DB 连接；无 AVAILABILITY_CAP）----
    // 批量 = 步骤 5 存活原子候选（资源全量 + 物理文件夹）+ 组 context 的全体 allValidMembers
    const availBatch = [] // { key, resourcePath, storageBinding }
    const availKeys = new Set()
    function pushAvail(key, resourcePath, storageBinding) {
      if (availKeys.has(key)) return
      availKeys.add(key)
      availBatch.push({ key, resourcePath, storageBinding })
    }
    for (const r of atomicResources) {
      pushAvail(eKeyResource(r.identity, r.id), r.p.resourcePath || null, r.p.storageBinding ?? null)
    }
    const physicalFolders = []
    for (const f of atomicFolders) {
      const pp = typeof f.p.physicalFolderPath === 'string' && f.p.physicalFolderPath.length > 0 ? f.p.physicalFolderPath : null
      if (pp) { physicalFolders.push(f); pushAvail(eKeyFolder(f.id), pp, f.p.storageBinding ?? null) }
    }
    let contextGroup = null
    if (context.kind === 'mediaGroup') {
      contextGroup = groupById.get(context.groupId)
      for (const vm of contextGroup.allValidMembers) {
        pushAvail(eKeyResource(vm.ident, vm.mem.resourceId), vm.res.p.resourcePath || null, vm.res.p.storageBinding ?? null)
      }
    }
    const statusByKey = new Map()
    let postAvailabilityStartedAt = null
    if (availBatch.length > 0 && availabilityResolver && typeof availabilityResolver.resolveAvailabilityBatchAsync === 'function') {
      try {
        let availabilityPayload
        try {
          // storageBinding 深拷贝后传给 resolver：resolver 的任何篡改
          // （stableId/relativePath/嵌套字段/新增属性）不得反向影响事务快照 r.p.storageBinding
          availabilityPayload = availBatch.map(e => ({ resourcePath: e.resourcePath, storageBinding: cloneJsonValue(e.storageBinding) }))
        } finally {
          if (stageRuntime) stageRuntime.record('query.preAvailability', stageRuntime.elapsed(preAvailabilityStartedAt), 1)
        }
        const map = await availabilityResolver.resolveAvailabilityBatchAsync(availabilityPayload)
        postAvailabilityStartedAt = stageRuntime ? stageRuntime.start() : null
        for (const [idx, status] of map) {
          const e = availBatch[idx]
          if (e) statusByKey.set(e.key, status)
        }
      } catch (_) {
        postAvailabilityStartedAt = stageRuntime ? stageRuntime.start() : null
        /* 整批失败 → 全部 unknown（fail-safe） */
      }
    } else {
      if (stageRuntime) stageRuntime.record('query.preAvailability', stageRuntime.elapsed(preAvailabilityStartedAt), 1)
      postAvailabilityStartedAt = stageRuntime ? stageRuntime.start() : null
      for (const e of availBatch) statusByKey.set(e.key, 'unknown')
    }

    // 组 context：现在可以计算 T_c = eligibleMembers Tag 并集
    if (context.kind === 'mediaGroup') {
      const g = contextGroup
      const eligible = []
      for (const vm of g.allValidMembers) {
        const key = eKeyResource(vm.ident, vm.mem.resourceId)
        const status = statusByKey.get(key) || 'unknown'
        if (status !== 'available' && status !== 'drive-offline') continue
        if (hasTagFilter) {
          const entries = tagMap.get(key) || []
          if (!passTags(new Set(entries.map(e => e.tagCanonical)), includeTags, anyTags, excludeTags)) continue
        }
        eligible.push(vm)
      }
      const union = new Set()
      for (const vm of eligible) {
        for (const e of (tagMap.get(eKeyResource(vm.ident, vm.mem.resourceId)) || [])) union.add(e.tagCanonical)
      }
      Tc = union
    }
    if (stageRuntime) stageRuntime.record('query.postAvailability', stageRuntime.elapsed(postAvailabilityStartedAt), 1)

    // ---- 步骤 6 + 8：原子候选评分 + 硬 Availability 过滤 → Map<entityKey, candidate> ----
    const candidates = new Map()
    const groupedResIds = new Set()
    const availabilityExcludedFolders = new Set()
    const scoreAndGroupStartedAt = stageRuntime ? stageRuntime.start() : null

    for (const r of atomicResources) {
      const key = eKeyResource(r.identity, r.id)
      const status = statusByKey.get(key) || 'unknown'
      if (status === 'missing' || status === 'unknown') continue // 步骤 8
      const entries = tagMap.get(key) || []
      const canon = new Set(entries.map(e => e.tagCanonical))
      const tagSim = computeTagSim(canon)
      const fav = r.p.isFavorite === true ? 1 : 0
      const act = Math.min(activity.byResource.get(key) || 0, 3) / 3
      const fresh = computeFresh(createdAtMsOf(r.p.addedDate || r.p.createdAt), nowMs)
      const baseScore = weightedScore(tagSim, fav, act, fresh, weights)
      const matchedCanon = computeMatchedTagCanonicals(canon, context.kind, Tc, homeU)
      const atomReasons = buildAtomReasons({ tagSim, fav, act, fresh, weights, matchedTagCanonicals: matchedCanon })
      candidates.set(key, {
        kind: 'resource', entityKey: key, pageId: IDENTITY_TO_DEFAULT_PAGE_ID[r.identity] || 'other',
        name: r.p.name || '', tags: entries.map(e => e.tagDisplay),
        isFavorite: r.p.isFavorite === true, activityCount: Math.min(activity.byResource.get(key) || 0, 3),
        createdAt: r.p.addedDate || r.p.createdAt || null, parentFolderId: r.p.parentFolderId || null,
        availability: status, baseScore, finalScore: 0, reasons: atomReasons,
        resourceType: r.identity, resourceId: r.id, folderId: null, groupId: null,
        _tagEntries: entries, _tagSim: tagSim, _res: r,
      })
    }

    for (const f of atomicFolders) {
      const key = eKeyFolder(f.id)
      const pp = typeof f.p.physicalFolderPath === 'string' && f.p.physicalFolderPath.length > 0 ? f.p.physicalFolderPath : null
      const status = pp ? (statusByKey.get(key) || 'unknown') : 'available' // 逻辑文件夹固定 available
      if (status === 'missing' || status === 'unknown') {
        if (pp) availabilityExcludedFolders.add(f.id) // 物理文件夹被 availability 排除 → 不可折叠
        continue
      }
      const entries = tagMap.get(entityKeyOf('folder', f.identity, f.id)) || []
      const canon = new Set(entries.map(e => e.tagCanonical))
      const tagSim = computeTagSim(canon)
      const fresh = computeFresh(createdAtMsOf(f.p.createdAt), nowMs)
      const baseScore = weightedScore(tagSim, 0, 0, fresh, weights)
      const matchedCanon = computeMatchedTagCanonicals(canon, context.kind, Tc, homeU)
      const folderReasons = buildAtomReasons({ tagSim, fav: 0, act: 0, fresh, weights, matchedTagCanonicals: matchedCanon })
      candidates.set(key, {
        kind: 'folder', entityKey: key, pageId: f.pageId,
        name: f.p.name || '', tags: entries.map(e => e.tagDisplay),
        isFavorite: false, activityCount: 0,
        createdAt: f.p.createdAt || null, parentFolderId: f.p.parentFolderId || null,
        availability: status, baseScore, finalScore: 0, reasons: folderReasons,
        resourceType: null, resourceId: null, folderId: f.id, groupId: null,
        ancestors: buildAncestors(folderById, f.p.parentFolderId || null, f.pageId),
        _tagEntries: entries, _tagSim: tagSim, _folder: f,
      })
    }

    // ---- 步骤 9：媒体组聚合 ----
    for (const g of resourceTagMatchesOnly ? [] : groups) {
      // context 模式排除自身（媒体组 context 自身不产生候选）
      if (excludedKeys.has(eKeyGroup(g.id))) continue
      // eligibleMembers = allValidMembers ∩ {availability ∈ {available, drive-offline}} ∩ 通过 Tag 硬过滤
      const eligible = []
      for (const vm of g.allValidMembers) {
        const key = eKeyResource(vm.ident, vm.mem.resourceId)
        const status = statusByKey.get(key) || 'unknown'
        if (status !== 'available' && status !== 'drive-offline') continue
        const entries = tagMap.get(key) || []
        const canon = new Set(entries.map(e => e.tagCanonical))
        if (!passTags(canon, includeTags, anyTags, excludeTags)) continue
        eligible.push({ vm, key, status, entries, canon })
      }
      if (eligible.length === 0) continue // 至少一个 eligibleMember 才产生

      // 组 Tag 并集 = eligibleMembers tagEntries canonical 去重
      const unionEntries = []
      const seenCanon = new Set()
      for (const e of eligible) {
        for (const ent of e.entries) {
          if (!seenCanon.has(ent.tagCanonical)) { seenCanon.add(ent.tagCanonical); unionEntries.push(ent) }
        }
      }
      const unionCanon = new Set(unionEntries.map(e => e.tagCanonical))
      const tagSim = computeTagSim(unionCanon)
      const fav = eligible.some(e => e.vm.res.p.isFavorite === true) ? 1 : 0
      let actSum = 0
      for (const e of eligible) actSum += Math.min(activity.byResource.get(e.key) || 0, 3)
      const act = Math.min(actSum, 3) / 3
      const fresh = computeFresh(createdAtMsOf(g.createdAt), nowMs)
      const baseScore = weightedScore(tagSim, fav, act, fresh, weights)
      const avail = eligible.some(e => e.status === 'available') ? 'available' : 'drive-offline'

      // matchedMembers = eligible 中成员自身 tagSim>0，≤10，sortOrder 排序（members 已确定性排序）
      const matchedMembers = []
      for (const e of eligible) {
        const memberSim = computeTagSim(e.canon)
        if (memberSim > 0) matchedMembers.push({ resourceType: e.vm.ident, resourceId: e.vm.mem.resourceId, name: e.vm.res.p.name || '', role: e.vm.mem.role })
        if (matchedMembers.length >= MAX_GROUP_MATCHED_MEMBERS) break
      }
      // 无命中成员（tagSim=0）的组不得推荐：
      // unknown/missing 成员的 Tag 不促成命中；available 无关成员 + unknown 相关成员 → 组不产生
      if (matchedMembers.length === 0) continue

      const matchedCanon = context.kind === 'home'
        ? [...unionCanon].filter(t => (homeU.get(t) || 0) > 0).sort()
        : [...unionCanon].filter(t => Tc.has(t)).sort()

      const gKey = eKeyGroup(g.id)
      candidates.set(gKey, {
        kind: 'mediaGroup', entityKey: gKey, pageId: g.pageId,
        name: g.displayName, tags: unionEntries.map(e => e.tagDisplay),
        isFavorite: fav === 1, activityCount: Math.min(actSum, 3),
        createdAt: g.createdAt, parentFolderId: null,
        availability: avail, baseScore, finalScore: 0,
        reasons: [{ code: 'group-members', matchedTagCanonicals: matchedCanon, detail: `媒体组命中 ${matchedCanon.length} 个共同标签` }],
        resourceType: null, resourceId: null, folderId: null, groupId: g.id,
        matchedMembers, matchedTagCanonicals: matchedCanon, matchedMemberSummary: null,
        ancestors: null, _tagEntries: unionEntries, _tagSim: tagSim,
      })

      // 组产生后：allValidMembers 全部从独立候选移除（同组资源不重复推荐）
      for (const vm of g.allValidMembers) {
        const key = eKeyResource(vm.ident, vm.mem.resourceId)
        groupedResIds.add(key)
        candidates.delete(key)
      }
    }
    if (stageRuntime) stageRuntime.record('query.scoreAndGroup', stageRuntime.elapsed(scoreAndGroupStartedAt), 1)

    // ---- 步骤 10：文件夹折叠（最深优先）----
    const folderCollapseStartedAt = stageRuntime ? stageRuntime.start() : null
    const folderOrder = (resourceTagMatchesOnly ? [] : folders.slice()).sort((a, b) =>
      ((depthOf.get(b.id) || 0) - (depthOf.get(a.id) || 0)) || a.id.localeCompare(b.id)
    )
    for (const f of folderOrder) {
      if (availabilityExcludedFolders.has(f.id)) continue
      // S(F) = 步骤 8 存活 + 不在 groupedResIds 中的独立资源（其 parentFolderId === F.id）
      const children = []
      for (const c of candidates.values()) {
        if (c.kind === 'resource' && c.parentFolderId === f.id && !groupedResIds.has(c.entityKey)) children.push(c)
      }
      if (children.length === 0) continue
      const hits = children.filter(c => c._tagSim > 0)
      if (hits.length < FOLDER_MIN_HIT_MEMBERS) continue
      if (hits.length / children.length < FOLDER_HIT_RATIO_THRESHOLD) continue
      const avgScore = hits.reduce((s, c) => s + c.baseScore, 0) / hits.length
      if (avgScore < FOLDER_SCORE_THRESHOLD) continue

      const fKey = eKeyFolder(f.id)
      const ownEntries = tagMap.get(entityKeyOf('folder', f.identity, f.id)) || []
      const ownCanon = new Set(ownEntries.map(e => e.tagCanonical))
      const ownFresh = computeFresh(createdAtMsOf(f.p.createdAt), nowMs)
      const scoreFromOwnTag = weightedScore(computeTagSim(ownCanon), 0, 0, ownFresh, weights)
      const baseScore = FOLDER_SELF_WEIGHT * scoreFromOwnTag + MEMBER_AVG_WEIGHT * avgScore
      const avail = hits.some(h => h.availability === 'available') ? 'available' : 'drive-offline'
      const matchedCanon = context.kind === 'home'
        ? [...ownCanon].filter(t => (homeU.get(t) || 0) > 0).sort()
        : [...ownCanon].filter(t => Tc.has(t)).sort()
      const summary = hits.slice(0, 3).map(h => h.name).join('、') + ' 等' + hits.length + '个'

      // 独立候选 + 折叠候选 → 同一条目（Map<entityKey,candidate> 单条保证）
      const existing = candidates.get(fKey)
      const merged = existing ? { ...existing } : {
        kind: 'folder', entityKey: fKey, pageId: f.pageId,
        name: f.p.name || '', tags: ownEntries.map(e => e.tagDisplay),
        isFavorite: false, activityCount: 0,
        createdAt: f.p.createdAt || null, parentFolderId: f.p.parentFolderId || null,
        resourceType: null, resourceId: null, folderId: f.id, groupId: null,
        ancestors: buildAncestors(folderById, f.p.parentFolderId || null, f.pageId),
        _tagEntries: ownEntries, _folder: f,
      }
      merged.baseScore = baseScore
      merged.availability = avail
      merged.finalScore = 0
      merged.matchedMemberSummary = summary
      merged.matchedTagCanonicals = matchedCanon
      merged.matchedMembers = hits.slice(0, MAX_GROUP_MATCHED_MEMBERS).map(h => ({
        resourceType: h.resourceType, resourceId: h.resourceId, name: h.name, role: 'member',
      }))
      merged.reasons = [{ code: 'folder-collapse', matchedTagCanonicals: matchedCanon, detail: `折叠 ${hits.length} 个成员` }]
      candidates.set(fKey, merged)

      // 命中资源从 Map 移除（被抑制）；未命中成员保持独立候选
      for (const h of hits) candidates.delete(h.entityKey)
    }
    if (stageRuntime) stageRuntime.record('query.folderCollapse', stageRuntime.elapsed(folderCollapseStartedAt), 1)

    // ---- 步骤 11：pageId 内容类型多样性惩罚 ----
    const finalRankStartedAt = stageRuntime ? stageRuntime.start() : null
    const size = Math.max(candidates.size, 1)
    const pageCounts = new Map()
    for (const c of candidates.values()) pageCounts.set(c.pageId, (pageCounts.get(c.pageId) || 0) + 1)
    for (const c of candidates.values()) {
      const share = (pageCounts.get(c.pageId) || 0) / size
      c.finalScore = clamp01(c.baseScore - TYPE_DIV_PENALTY_RATE * share)
    }

    // ---- 步骤 12：确定性排序 ----
    const ranked = selectTopRanked(candidates.values(), limit, (a, b) => {
      const ra = AVAILABILITY_RANK[a.availability] !== undefined ? AVAILABILITY_RANK[a.availability] : 2
      const rb = AVAILABILITY_RANK[b.availability] !== undefined ? AVAILABILITY_RANK[b.availability] : 2
      if (ra !== rb) return ra - rb
      if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore
      return a.entityKey.localeCompare(b.entityKey)
    })

    // ---- 步骤 13：截断到 limit ----
    const hits = ranked.map(toPublicHit)
    if (stageRuntime) stageRuntime.record('query.finalRank', stageRuntime.elapsed(finalRankStartedAt), 1)

    return { ok: true, data: { hits, total: hits.length, warnings } }
  }

  return { query }
}

/** 祖先链（从 parentFolderId 向上，同 pageId 边界 + 循环保护） */
function buildAncestors(folderById, startFolderId, pageId) {
  const chain = []
  const seen = new Set()
  let fid = startFolderId
  let depth = 0
  while (fid && depth < MAX_DEPTH) {
    if (seen.has(fid)) break
    seen.add(fid)
    const f = folderById.get(fid)
    if (!f) break
    if (f.pageId !== pageId) break
    chain.push({ folderId: f.id, name: f.p.name || '' })
    fid = f.p && f.p.parentFolderId ? f.p.parentFolderId : null
    depth++
  }
  return chain.length > 0 ? chain : null
}

/** stripInternal：只构造公开字段，绝不泄露内部路径/binding/SQL 表名/辅助字段 */
function toPublicHit(c) {
  const h = {
    kind: c.kind,
    entityKey: c.entityKey,
    pageId: c.pageId,
    name: c.name,
    tags: c.tags,
    score: c.finalScore,
    reasons: c.reasons,
    availability: c.availability,
  }
  if (c.kind === 'resource') {
    h.resourceType = c.resourceType
    h.resourceId = c.resourceId
    h.reference = { resourceId: c.resourceId, resourceType: c.resourceType, pageId: c.pageId }
    if (c._res) {
      h.resourcePayload = sanitizeResourcePayload(c._res.p)
    }
  }
  if (c.kind === 'folder') h.folderId = c.folderId
  if (c.kind === 'mediaGroup') h.groupId = c.groupId
  if (c.matchedMembers && c.matchedMembers.length > 0) h.matchedMembers = c.matchedMembers
  if (c.matchedTagCanonicals && c.matchedTagCanonicals.length > 0) h.matchedTagCanonicals = c.matchedTagCanonicals
  if (c.matchedMemberSummary) h.matchedMemberSummary = c.matchedMemberSummary
  if (c.parentFolderId !== null && c.parentFolderId !== undefined) h.parentFolderId = c.parentFolderId
  if (c.ancestors) h.ancestors = c.ancestors
  return h
}

/**
 * 清理持久化 JSON 中的内部字段。
 * 保留 resourcePath / storageBinding 和正常模型字段；
 * 删除 resolvedPath / 下划线前缀内部字段 / SQL 表名 / 辅助对象。
 * 全部嵌套值经 cloneJsonValue 深拷贝，与原始持久化对象完全解除引用。
 * 不修改原始对象（只返回新对象）。
 *
 * @param {object} raw — c._res.p（持久化 jsonData）
 * @returns {object} 脱敏后的新对象
 */
const PAYLOAD_STRIP_EXACT = new Set([
  'resolvedPath',
  'sourceTable', 'tableName', 'sqlTable',
])

/**
 * JSON 可序列化值的深拷贝（纯函数）。
 * null/string/number/boolean 为不可变原始值，原样返回；
 * 数组与普通对象递归深拷贝，绝不返回原引用；
 * 异常值（function/symbol/bigint/Date/Map/Set/RegExp 等非普通对象）fail-safe 返回 null。
 *
 * @param {unknown} value
 * @returns {unknown}
 */
function cloneJsonValue(value) {
  if (value === null || value === undefined) return value
  const t = typeof value
  if (t === 'string' || t === 'number' || t === 'boolean') return value
  if (Array.isArray(value)) return value.map(cloneJsonValue)
  if (t === 'object') {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return null // Date/Map/Set 等 fail-safe
    const out = {}
    for (const key of Object.keys(value)) out[key] = cloneJsonValue(value[key])
    return out
  }
  return null // function/symbol/bigint → fail-safe
}

function sanitizeResourcePayload(raw) {
  if (!raw || typeof raw !== 'object') return {}
  const out = {}
  for (const key of Object.keys(raw)) {
    // 精确黑名单
    if (PAYLOAD_STRIP_EXACT.has(key)) continue
    // 内部辅助字段：下划线前缀（_availRp / _availBinding / _tagEntries / _tagSim / _res / _folder 等）
    if (key.startsWith('_')) continue
    out[key] = cloneJsonValue(raw[key])
  }
  return out
}

module.exports = {
  createRecommendationService,
  readRecommendationsEnabled,
  __setRecommendationDbFactory, __resetRecommendationDbFactory,
  // 纯函数导出（测试）
  validateTags, normalizeWeights, normalizeLimit, normalizeContext, normalizeRecommendationInput,
  computeTagSimContext, computeTagSimHome, computeFresh, weightedScore, passTags, clamp01,
  buildAtomReasons, computeMatchedTagCanonicals,
  buildAncestors, toPublicHit, sanitizeResourcePayload, cloneJsonValue,
  // 常量
  DEFAULT_WEIGHTS, ALLOWED_PAGE_IDS, IDENTITY_TO_DEFAULT_PAGE_ID,
  FOLDER_MIN_HIT_MEMBERS, FOLDER_HIT_RATIO_THRESHOLD, FOLDER_SCORE_THRESHOLD,
  FOLDER_SELF_WEIGHT, MEMBER_AVG_WEIGHT, TYPE_DIV_PENALTY_RATE, MAX_GROUP_MATCHED_MEMBERS,
}
