/**
 * 全局搜索 URL 路由契约 — Phase 17 Round 3（唯一事实来源）
 *
 * tagQueryRoute.ts 委托本模块，保持旧契约（{ name:'search', query:{ tags, tagMode } }）
 * 完全向后兼容。规则单点维护，禁止两套不同规则。
 *
 * URL 参数：
 *   tags / tagMode(all|any) / excludeTags / keyword / categoryIds / resourceTypes /
 *   favorite(1) / availability / sort / createdAtFrom|To / updatedAtFrom|To
 *
 * 安全规则：
 *   - 所有数组参数接受 string 与 string[]（vue-router 重复参数天然成数组，可含 null）
 *   - Tag 先经 sanitizeTag（NFC/trim/控制字符/100cp/上限 10）
 *   - categoryIds 每项必须过 isKnownCategoryIdShape（主进程 validateCategoryId 镜像）
 *   - resourceTypes 每项必须是 10 个规范身份之一
 *   - 非法 URL 参数安全忽略或标记（invalidKeys），永不抛异常
 *   - 同一 Tag 禁止同时处于 include/any/exclude 冲突状态（build 时 include/any 优先剔除 exclude）
 */
import type { RouteLocationRaw, LocationQueryRaw } from 'vue-router'
import type { SearchConditions, SearchSort, SearchAvailability, TagMode } from '../types/search'
import { isKnownCategoryIdShape } from './categoryRoute'
import { canonicalizeTag, canonicalKey, MAX_TAG_CODE_POINTS } from './tagCanonical'

/** 单个 tag 上限（Unicode code point），与主进程 tag-normalization 同口径 */
export { MAX_TAG_CODE_POINTS as TAG_MAX_CODE_POINTS }

/** 每类 tag 数量上限 */
export const TAGS_MAX_COUNT = 10


const ALLOWED_SORTS: ReadonlySet<string> = new Set(['relevance', 'recentlyAdded', 'updatedAt', 'name', 'favorite'])
const ALLOWED_AVAIL: ReadonlySet<string> = new Set(['any', 'available', 'missing', 'drive-offline', 'unknown'])
const ALLOWED_RESOURCE_TYPES: ReadonlySet<string> = new Set([
  'games', 'software', 'manga', 'singleImage', 'video', 'videoFolder',
  'novel', 'website', 'audio', 'audioFolder', 'other',
])
const DATE_KEYS = ['createdAtFrom', 'createdAtTo', 'updatedAtFrom', 'updatedAtTo'] as const
const SCALAR_KEYS = ['keyword', 'tagMode', 'favorite', 'availability', 'sort'] as const

/**
 * 单个 tag 清洗：NFC + trim；非字符串/空/控制字符/超长 → null。
 * 与主进程 canonicalizeTag 同语义（展示值）。
 */
/**
 * 单个 tag 清洗：委托 tagCanonical.canonicalizeTag（与后端 tag-normalization 管线完全一致）。
 * 返回展示值（NFC + trim 后）；非字符串/空/控制字符/超长 → null。
 */
export function sanitizeTag(raw: unknown): string | null {
  const c = canonicalizeTag(raw)
  return c ? c.tagDisplay : null
}

/** 空条件集合（与 SearchView/useGlobalSearch 共用） */
export function emptyConditions(): SearchConditions {
  return {
    tags: [],
    tagMode: 'all',
    excludeTags: [],
    keyword: '',
    categoryIds: [],
    resourceTypes: [],
    favorite: false,
    availability: 'any',
    sort: 'relevance',
    createdAtFrom: '',
    createdAtTo: '',
    updatedAtFrom: '',
    updatedAtTo: '',
  }
}

/** 清洗 tag 数组：去空/去重（按 canonical 闪合，保留首个 display）/上限；返回 { items, truncated } */
function cleanTags(raw: unknown): { items: string[]; truncated: boolean } {
  const candidates: unknown[] = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]
  const items: string[] = []
  const seen = new Set<string>()
  let truncated = false
  for (const item of candidates) {
    const c = canonicalizeTag(item)
    if (c === null) {
      truncated = true // 非法项（非字符串/空/控制/超长）→ 标记
      continue
    }
    if (seen.has(c.tagCanonical)) continue // RPG 与 rpg 规范化相同只保留首个
    seen.add(c.tagCanonical)
    if (items.length < TAGS_MAX_COUNT) items.push(c.tagDisplay)
    else truncated = true
  }
  return { items, truncated }
}

/** 字符串数组（string 或 string[]，可含 null）清洗：去空项；anyInvalid=true 表示存在非法项 */
function asStringArray(raw: unknown): { items: string[]; anyInvalid: boolean } {
  const candidates: unknown[] = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]
  const items: string[] = []
  let anyInvalid = false
  for (const item of candidates) {
    if (typeof item !== 'string' || item.length === 0) { anyInvalid = true; continue }
    if (!items.includes(item)) items.push(item)
  }
  return { items, anyInvalid }
}

export interface ParsedSearchQuery {
  conditions: SearchConditions
  /** 出现但被忽略/标记的非法 URL 键（安全忽略，不抛异常） */
  invalidKeys: string[]
}

/**
 * 解析 route.query 为搜索条件。永不抛错。
 * 非法参数安全忽略并记录到 invalidKeys。
 */
export function parseSearchQuery(query: Record<string, unknown>): ParsedSearchQuery {
  const conditions = emptyConditions()
  const invalidKeys: string[] = []
  if (query === null || typeof query !== 'object') return { conditions, invalidKeys }

  const q = query as Record<string, unknown>

  // tags / tagMode（AND/OR 组合；'all' 与 'any' 都是合法值，非法值才回退 all 并报告）
  const tags = cleanTags(q.tags)
  if (tags.truncated) invalidKeys.push('tags')
  conditions.tags = tags.items
  if (q.tagMode === 'all' || q.tagMode === 'any') conditions.tagMode = q.tagMode
  else if (q.tagMode !== undefined) invalidKeys.push('tagMode')

  // excludeTags
  const exc = cleanTags(q.excludeTags)
  if (exc.truncated) invalidKeys.push('excludeTags')
  conditions.excludeTags = exc.items

  // keyword（1-128）
  if (q.keyword !== undefined && q.keyword !== null) {
    if (typeof q.keyword === 'string') {
      const kw = q.keyword.trim()
      if (kw.length > 0 && kw.length <= 128) conditions.keyword = kw
      else invalidKeys.push('keyword')
    } else invalidKeys.push('keyword')
  }

  // categoryIds（主进程 validateCategoryId 镜像）
  if (q.categoryIds !== undefined) {
    const cats = asStringArray(q.categoryIds)
    const valid: string[] = []
    for (const c of cats.items) {
      if (isKnownCategoryIdShape(c)) { if (!valid.includes(c)) valid.push(c) }
      else cats.anyInvalid = true
    }
    if (cats.anyInvalid) invalidKeys.push('categoryIds')
    conditions.categoryIds = valid
  }

  // resourceTypes（10 个规范身份）
  if (q.resourceTypes !== undefined) {
    const rts = asStringArray(q.resourceTypes)
    const valid: string[] = []
    for (const t of rts.items) {
      if (ALLOWED_RESOURCE_TYPES.has(t)) { if (!valid.includes(t)) valid.push(t) }
      else rts.anyInvalid = true
    }
    if (rts.anyInvalid) invalidKeys.push('resourceTypes')
    conditions.resourceTypes = valid
  }

  // favorite（1/true → true，0/false → false）
  if (q.favorite !== undefined) {
    const f = q.favorite
    if (f === '1' || f === 'true' || f === true) conditions.favorite = true
    else if (f === '0' || f === 'false' || f === false) conditions.favorite = false
    else invalidKeys.push('favorite')
  }

  // availability / sort（白名单枚举）
  if (q.availability !== undefined) {
    if (typeof q.availability === 'string' && ALLOWED_AVAIL.has(q.availability)) {
      conditions.availability = q.availability as SearchAvailability
    } else invalidKeys.push('availability')
  }
  if (q.sort !== undefined) {
    if (typeof q.sort === 'string' && ALLOWED_SORTS.has(q.sort)) {
      conditions.sort = q.sort as SearchSort
    } else invalidKeys.push('sort')
  }

  // 日期（ISO 可解析）
  for (const dk of DATE_KEYS) {
    if (q[dk] !== undefined) {
      if (typeof q[dk] === 'string' && !isNaN(Date.parse(q[dk]))) conditions[dk] = q[dk]
      else invalidKeys.push(dk)
    }
  }

  // 标量键出现数组（类型错误）→ 忽略并标记
  for (const sk of SCALAR_KEYS) {
    if (q[sk] !== undefined && Array.isArray(q[sk])) invalidKeys.push(sk)
  }

  return { conditions, invalidKeys: [...new Set(invalidKeys)] }
}

/**
 * 从搜索条件构造路由目标。
 * 全部条件为空 → { name: 'search' }（不产出空 query）。
 * 冲突去重：include/any 的 tag 同时出现在 excludeTags 时，excludeTags 中被覆盖项移除
 * （include/any 优先）。
 */
export function buildSearchLocation(conditions: Partial<SearchConditions>): RouteLocationRaw {
  const c = { ...emptyConditions(), ...conditions }
  const query: LocationQueryRaw = {}

  // tags（按 mode 归属 include/any）
  const tags = cleanTags(c.tags)
  const exclude = cleanTags(c.excludeTags)
  if (tags.items.length > 0) {
    query.tags = tags.items.length === 1 ? tags.items[0] : tags.items
    if (c.tagMode === 'any') query.tagMode = 'any'
  }
  if (exclude.items.length > 0) {
    // include/any 优先：同一 tag（按 canonical 比较，RPG/rpg/ＲＰＧ 视为同一）不得同时处于冲突状态
    const includeCanon = new Set(tags.items.map((t) => canonicalKey(t)).filter(Boolean))
    const keep = exclude.items.filter((t) => {
      const ck = canonicalKey(t)
      return ck === null || !includeCanon.has(ck)
    })
    if (keep.length > 0) query.excludeTags = keep.length === 1 ? keep[0] : keep
  }

  const kw = typeof c.keyword === 'string' ? c.keyword.trim() : ''
  if (kw.length > 0 && kw.length <= 128) query.keyword = kw

  const cats = [...new Set((c.categoryIds || []).filter((x) => isKnownCategoryIdShape(x)))]
  if (cats.length > 0) query.categoryIds = cats.length === 1 ? cats[0] : cats

  const rts = [...new Set((c.resourceTypes || []).filter((x) => ALLOWED_RESOURCE_TYPES.has(x)))]
  if (rts.length > 0) query.resourceTypes = rts.length === 1 ? rts[0] : rts

  if (c.favorite === true) query.favorite = '1'

  const avail = c.availability || 'any'
  if (avail !== 'any') query.availability = avail

  const sort = c.sort || 'relevance'
  if (sort !== 'relevance') query.sort = sort

  for (const dk of DATE_KEYS) {
    const v = c[dk]
    if (typeof v === 'string' && v.length > 0 && !isNaN(Date.parse(v))) query[dk] = v
  }

  return Object.keys(query).length === 0 ? { name: 'search' } : { name: 'search', query }
}

/** 从 query 移除全部搜索契约字段（返回新对象） */
export function removeSearchFields(query: Record<string, unknown>): Record<string, unknown> {
  const result = { ...query }
  for (const key of ['tags', 'tagMode', 'excludeTags', 'keyword', 'categoryIds', 'resourceTypes', 'favorite', 'availability', 'sort', ...DATE_KEYS]) {
    delete result[key]
  }
  return result
}
