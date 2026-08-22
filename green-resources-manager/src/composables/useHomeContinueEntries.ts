/**
 * useHomeContinueEntries — 首页“继续阅读”与“最近播放”数据组合（第23阶段 23A-06，PLAN-041-v2 §5.1.6 / §10）。
 *
 * 产品能力严格分开：
 * - 继续阅读：只面向小说，数据来自一次 `sqliteGetPageData('novels')` 的完整小说集合；
 *   使用真实持久化阅读进度（readProgress / currentPage / visitedSessions / currentChapter），
 *   从不从最近活动结果筛选小说，也从不调用 reading-state 写接口。
 * - 最近播放：只表示最近发生过 play 活动的资源入口，数据来自 `activityQuery({ limit })`；
 *   当前没有权威媒体播放位置，因此不显示进度、百分比、时间点或任何续播语义；
 *   真正的媒体续播位置属于第25阶段，本组合不伪造。
 *
 * 两个分区拥有完全独立的状态（entries / loading / error / skipped·invalid 统计 / retry）
 * 与独立请求代次；一个分区失败不会清空另一个分区的成功结果。
 * 所有异步请求在每次 await 后校验本分区代次与 disposed 门禁；卸载后晚到结果零写入。
 *
 * 类型边界：新代码零类型逃逸（六类禁用模式均为零，由本阶段源码门禁测试持续验证）。
 */
import { ref, getCurrentScope, onScopeDispose, type Ref } from 'vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import {
  RESOURCE_ACTIVITY_ACTIONS,
} from '../types/resourceActivity'
import type { ResourceActivity, ResourceActivityAction } from '../types/resourceActivity'
import { normalizeResourceType } from '../utils/resourceReference'
import { HOME_TYPE_CHIPS } from '../config/homeTypeChips'
import type { IconKey } from '../utils/iconRegistry'

/** 继续阅读展示上限（命名常量，有测试断言；与最近浏览同一紧凑层级）。 */
export const HOME_CONTINUE_READING_DISPLAY_COUNT = 6

/** 最近播放展示上限（命名常量，与紧凑首页层级匹配）。 */
export const HOME_RECENT_PLAY_DISPLAY_COUNT = 6

/** 最近播放 activityQuery 请求条数（先取最近活动再筛选 play；独立命名常量）。 */
export const HOME_RECENT_PLAY_ACTIVITY_LIMIT = 24

/** 继续阅读唯一数据页：小说资源页 pageId（与 configs/pages/novelPage.json 的 id 一致）。 */
export const HOME_CONTINUE_READING_PAGE_ID = 'novels'

/** currentPage 上限（与 reading-state-repository.js FIELD_LIMITS 同口径）。 */
export const HOME_CURRENT_PAGE_MAX = 100000000

/** currentChapter 上限（同 FIELD_LIMITS）。 */
export const HOME_CURRENT_CHAPTER_MAX = 100000000

/** 继续阅读错误码：sqliteGetPageData 能力缺失（仅测试/异常环境）。 */
export const HOME_CONTINUE_UNAVAILABLE = 'CONTINUE_UNAVAILABLE'

/** 继续阅读错误码：IPC 抛错 / ok:false / 成功 envelope 的 data 非数组。 */
export const HOME_CONTINUE_LOAD_FAILED = 'CONTINUE_LOAD_FAILED'

/** 最近播放错误码：activityQuery 能力缺失（仅测试/异常环境）。 */
export const HOME_PLAY_QUERY_UNAVAILABLE = 'PLAY_QUERY_UNAVAILABLE'

/** 最近播放错误码：activityQuery ok:false 或抛错。 */
export const HOME_PLAY_QUERY_FAILED = 'PLAY_QUERY_FAILED'

/** 最近播放错误码：任一必需页面读取失败（IPC 抛错 / ok:false / data 非数组）。 */
export const HOME_PLAY_HYDRATION_FAILED = 'PLAY_HYDRATION_FAILED'

/** 继续阅读条目：只含真实数据（名称 / 真实进度 / 可选真实章节 / 末次阅读时间）。 */
export interface HomeContinueReadingEntry {
  /** 分区判别字段（选择事件可区分） */
  readonly kind: 'continueReading'
  /** 稳定选择身份键（pageId::canonicalType::resourceId） */
  readonly key: string
  /** 真实资源 id */
  readonly resourceId: string
  /** 资源所在页面 id（恒为 novels） */
  readonly pageId: string
  /** 规范资源身份（novel） */
  readonly canonicalType: string
  /** 真实小说名称 */
  readonly name: string
  /** 真实封面（可能为空 → 组件用类型占位；禁止伪造图片） */
  readonly cover: string
  /** 真实格式（从 resourcePath 扩展名派生；可能为空） */
  readonly format: string
  /** 真实进度种类：percent=有效 readProgress；page=仅有效 currentPage 兜底 */
  readonly progressKind: 'percent' | 'page'
  /** 有效 readProgress（0 < n < 100）；无则 null */
  readonly readProgress: number | null
  /** 有效 currentPage（有限正整数 ≤ 上限）；无则 null */
  readonly currentPage: number | null
  /** 真实 currentChapter（有限正整数 ≤ 上限）；缺失或非法为 null（不伪造） */
  readonly currentChapter: number | null
  /** visitedSessions 末项有效时间（ISO 8601）；缺失或全非法为空串（排序视为最旧） */
  readonly lastVisitedAt: string
}

/** 最近播放条目：真实名称/封面/格式/相对时间；身份来自活动行规范化 resourceType。 */
export interface HomeRecentPlayEntry {
  /** 分区判别字段（选择事件可区分） */
  readonly kind: 'recentPlay'
  /** 稳定选择身份键（pageId::canonicalType::resourceId，由活动权威身份构成） */
  readonly key: string
  /** 活动记录 id */
  readonly activityId: string
  /** 真实资源 id */
  readonly resourceId: string
  /** 规范资源身份（活动行 resourceType 经 normalizeResourceType 的结果） */
  readonly canonicalType: string
  /** 资源所在页面 id */
  readonly pageId: string
  /** 活动发生时间（ISO 8601，按 activityQuery 的 occurredAt DESC 顺序） */
  readonly occurredAt: string
  /** 真实资源名称 */
  readonly name: string
  /** 真实封面（可能为空 → 组件用类型占位） */
  readonly cover: string
  /** 真实格式（从 resourcePath 扩展名派生；可能为空） */
  readonly format: string
  /** 类型显示 i18n 键（经 homeTypeChips 唯一映射事实来源派生） */
  readonly typeLabelKey: string
  /** 类型占位图标（受信注册表键） */
  readonly iconKey: IconKey
}

/** 继续阅读分区状态接口（独立于最近播放分区）。 */
export interface HomeContinueReadingState {
  entries: Ref<HomeContinueReadingEntry[]>
  loading: Ref<boolean>
  error: Ref<string>
  /** 非法进度/不可用行计数（只统计，不向用户展示错误） */
  skippedInvalid: Ref<number>
  load: () => Promise<void>
  retry: () => Promise<void>
}

/** 最近播放分区状态接口（独立于继续阅读分区）。 */
export interface HomeRecentPlayState {
  entries: Ref<HomeRecentPlayEntry[]>
  loading: Ref<boolean>
  error: Ref<string>
  /** 无法水合的活动行计数（含已删除资源与非法行） */
  skipped: Ref<number>
  load: () => Promise<void>
  retry: () => Promise<void>
}

export interface HomeContinueEntriesApi {
  continueReading: HomeContinueReadingState
  recentPlay: HomeRecentPlayState
  /** 同时加载两个分区（各自独立代次，互不干扰） */
  load: () => Promise<void>
  dispose: () => void
}

/** 从资源行读取字符串字段（复用 BaseResources.extractPrimitiveValue，兼容裸值与 {value} 形状）。 */
function readString(row: Record<string, unknown>, key: string): string {
  const raw = BaseResources.extractPrimitiveValue(row[key])
  return typeof raw === 'string' ? raw : ''
}

/** visitedSessions 末项有效时间（兼容 {value:[...]} 与裸数组；只取可解析的 ISO 串）。 */
function lastVisitedOf(row: Record<string, unknown>): string {
  const raw = BaseResources.extractPrimitiveValue(row['visitedSessions'])
  if (Array.isArray(raw)) {
    for (let i = raw.length - 1; i >= 0; i--) {
      const value = raw[i]
      if (typeof value === 'string' && value.length > 0 && Number.isFinite(new Date(value).getTime())) {
        return value
      }
    }
  }
  return ''
}

/** 封面候选字段（按序取第一个非空真实值）。 */
const COVER_FIELDS: readonly string[] = [
  'coverPath', 'cover', 'thumbnail', 'coverImage', 'image', 'favicon', 'icon',
]

function deriveCover(row: Record<string, unknown>, canonicalType: string): string {
  for (const field of COVER_FIELDS) {
    const value = readString(row, field)
    if (value) return value
  }
  if (canonicalType === 'singleImage') {
    return readString(row, 'resourcePath')
  }
  return ''
}

/** 格式：从真实 resourcePath 末段扩展名派生（无扩展名返回空串，不伪造）。 */
function deriveFormatLabel(row: Record<string, unknown>): string {
  const resourcePath = readString(row, 'resourcePath')
  if (!resourcePath) return ''
  const lastSegment = resourcePath.split(/[\\/]/).pop() ?? ''
  const match = /\.([A-Za-z0-9]+)$/.exec(lastSegment)
  return match ? match[1].toUpperCase() : ''
}

/** 规范身份 → 胶囊映射（唯一事实来源 homeTypeChips.ts）；防御回退用真实规范串与 other 图标。 */
function chipMetaFor(canonicalType: string): { labelKey: string; iconKey: IconKey } {
  for (const chip of HOME_TYPE_CHIPS) {
    if (chip.resourceTypes.includes(canonicalType)) {
      return { labelKey: chip.labelKey, iconKey: chip.iconKey }
    }
  }
  return { labelKey: '', iconKey: 'other' }
}

/**
 * 阅读进度资格判定（CR-3 / CR-4 / CR-6 / CR-10，与 reading-state-repository.js 的 FIELD_LIMITS 同口径）：
 * - readProgress 必须是有限 number；0 < n < 100 → percent；n === 100 → 已读完（finished，不进入继续阅读，
 *   且不计入非法计数）；n < 0 / NaN / Infinity / 超上限 / 字符串 / 其他非数字 → 非法（丢弃，不修正、不截断、不写库）。
 * - readProgress 缺失或 === 0 时，才允许以 currentPage 兜底：
 *   currentPage 必须为有限整数且 0 < n <= 100000000。
 * - readProgress 非法时，currentPage 一律不得绕过非法状态。
 */
type ReadingProgressQualification =
  | { kind: 'percent'; value: number }
  | { kind: 'page'; value: number }
  | { kind: 'finished' }
  | null

function qualifyProgress(row: Record<string, unknown>): ReadingProgressQualification {
  const rpRaw = BaseResources.extractPrimitiveValue(row['readProgress'])
  if (rpRaw === undefined || rpRaw === null || rpRaw === 0) {
    const cpRaw = BaseResources.extractPrimitiveValue(row['currentPage'])
    if (
      typeof cpRaw === 'number' && Number.isFinite(cpRaw) &&
      Number.isInteger(cpRaw) && cpRaw > 0 && cpRaw <= HOME_CURRENT_PAGE_MAX
    ) {
      return { kind: 'page', value: cpRaw }
    }
    return null
  }
  if (typeof rpRaw !== 'number' || !Number.isFinite(rpRaw)) return null
  if (rpRaw <= 0) return null
  if (rpRaw === 100) return { kind: 'finished' }
  if (rpRaw > 100) return null
  return { kind: 'percent', value: rpRaw }
}

/** 可选真实章节：有限正整数且 ≤ 上限；缺失/非法返回 null（不伪造）。 */
function readChapter(row: Record<string, unknown>): number | null {
  const raw = BaseResources.extractPrimitiveValue(row['currentChapter'])
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  if (!Number.isInteger(raw) || raw <= 0 || raw > HOME_CURRENT_CHAPTER_MAX) return null
  return raw
}

/** 从小说行构建继续阅读条目（缺 id / 缺名称返回 null，计入 skippedInvalid）。 */
function buildReadingEntry(
  row: Record<string, unknown>,
  progress: { kind: 'percent'; value: number } | { kind: 'page'; value: number },
): HomeContinueReadingEntry | null {
  const id = readString(row, 'id')
  if (!id) return null
  const name = readString(row, 'name')
  if (!name) return null
  const canonicalType = normalizeResourceType(readString(row, 'resourceType')) || 'novel'
  return {
    kind: 'continueReading',
    key: HOME_CONTINUE_READING_PAGE_ID + '::' + canonicalType + '::' + id,
    resourceId: id,
    pageId: HOME_CONTINUE_READING_PAGE_ID,
    canonicalType,
    name,
    cover: deriveCover(row, canonicalType),
    format: deriveFormatLabel(row),
    progressKind: progress.kind,
    readProgress: progress.kind === 'percent' ? progress.value : null,
    currentPage: progress.kind === 'page' ? progress.value : null,
    currentChapter: readChapter(row),
    lastVisitedAt: lastVisitedOf(row),
  }
}

/** 三级稳定排序：① visitedSessions 末项有效时间降序（缺失/非法视为最旧）② readProgress 降序（缺失按 0）③ id 升序。 */
function sortReadingEntries(items: HomeContinueReadingEntry[]): HomeContinueReadingEntry[] {
  return [...items].sort((a, b) => {
    const timeA = timeOf(a.lastVisitedAt)
    const timeB = timeOf(b.lastVisitedAt)
    if (timeB !== timeA) return timeB - timeA
    const progressA = a.readProgress ?? 0
    const progressB = b.readProgress ?? 0
    if (progressB !== progressA) return progressB - progressA
    return a.resourceId < b.resourceId ? -1 : a.resourceId > b.resourceId ? 1 : 0
  })
}

function timeOf(iso: string): number {
  if (!iso) return Number.NEGATIVE_INFINITY
  const time = new Date(iso).getTime()
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY
}

/** 活动行防御性校验（合法 action 必须命中既有集合；不做类型断言）。 */
const KNOWN_ACTIONS: ReadonlySet<string> = new Set<string>(RESOURCE_ACTIVITY_ACTIONS)

function isValidActivityRow(row: ResourceActivity): boolean {
  if (row === null || typeof row !== 'object') return false
  return (
    typeof row.id === 'string' && row.id.length > 0 &&
    typeof row.resourceId === 'string' && row.resourceId.length > 0 &&
    typeof row.pageId === 'string' && row.pageId.length > 0 &&
    typeof row.resourceType === 'string' && row.resourceType.length > 0 &&
    typeof row.occurredAt === 'string' && row.occurredAt.length > 0 &&
    KNOWN_ACTIONS.has(row.action)
  )
}

/**
 * 从水合行构建最近播放条目。canonicalType 由活动行规范化结果传入并作为权威身份
 * （key / 类型标签 / 图标 / 封面派生的类型输入）；水合 JSON 只提供 id / 名称 / 封面 / 格式等展示字段，
 * 缺少或冲突的 resourceType 不得覆盖活动身份。无法解析（缺 id / 缺名称）返回 null。
 */
function buildPlayEntry(
  row: Record<string, unknown>,
  activityRow: ResourceActivity,
  canonicalType: string,
): HomeRecentPlayEntry | null {
  const id = readString(row, 'id')
  if (!id) return null
  const name = readString(row, 'name')
  if (!name) return null
  const meta = chipMetaFor(canonicalType)
  return {
    kind: 'recentPlay',
    key: activityRow.pageId + '::' + canonicalType + '::' + id,
    activityId: activityRow.id,
    resourceId: id,
    canonicalType,
    pageId: activityRow.pageId,
    occurredAt: activityRow.occurredAt,
    name,
    cover: deriveCover(row, canonicalType),
    format: deriveFormatLabel(row),
    typeLabelKey: meta.labelKey,
    iconKey: meta.iconKey,
  }
}

/** 单页水合三态结果：ok=页面索引（成功空数组即真实空页）；failed=读取失败；stale=代次失效/已卸载。 */
export type HomePlayPageOutcome =
  | { status: 'ok'; index: Map<string, Record<string, unknown>> }
  | { status: 'failed'; code: string }
  | { status: 'stale' }

export function useHomeContinueEntries(): HomeContinueEntriesApi {
  // ---- 继续阅读分区状态 ----
  const readingEntries = ref<HomeContinueReadingEntry[]>([])
  const readingLoading = ref(false)
  const readingError = ref('')
  const readingSkippedInvalid = ref(0)

  // ---- 最近播放分区状态（与继续阅读完全独立） ----
  const playEntries = ref<HomeRecentPlayEntry[]>([])
  const playLoading = ref(false)
  const playError = ref('')
  const playSkipped = ref(0)

  let readingGeneration = 0
  let playGeneration = 0
  let disposed = false

  function dispose(): void {
    disposed = true
  }
  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  /** 继续阅读唯一错误提交出口（代次与卸载门禁）。 */
  function commitReadingError(gen: number, code: string): void {
    if (gen !== readingGeneration || disposed) return
    readingLoading.value = false
    readingError.value = code
  }

  /** 最近播放唯一错误提交出口（代次与卸载门禁）。 */
  function commitPlayError(gen: number, code: string): void {
    if (gen !== playGeneration || disposed) return
    playLoading.value = false
    playError.value = code
  }

  /**
   * 单页拉取 + 按真实 id 建索引（三态结果）。
   * - ok：页面索引（成功空数组 = 真实空页，与失败严格区分）；
   * - failed：读取失败（API 缺失 / IPC 抛错 / ok:false / data 非数组），携带稳定错误码；
   * - stale：请求代次已失效或组件已卸载（调用方零写入）。
   */
  async function loadPageIndex(
    pageId: string,
    gen: number,
  ): Promise<HomePlayPageOutcome> {
    const api = window.electronAPI
    if (!api || typeof api.sqliteGetPageData !== 'function') {
      if (gen !== playGeneration || disposed) return { status: 'stale' }
      return { status: 'failed', code: HOME_PLAY_HYDRATION_FAILED }
    }
    let result: { ok: boolean; data?: Array<Record<string, unknown>>; message?: string } | null = null
    try {
      result = await api.sqliteGetPageData(pageId)
    } catch {
      result = null
    }
    if (gen !== playGeneration || disposed) return { status: 'stale' }
    if (result === null || result.ok !== true || !Array.isArray(result.data)) {
      return { status: 'failed', code: HOME_PLAY_HYDRATION_FAILED }
    }
    const index = new Map<string, Record<string, unknown>>()
    for (const row of result.data) {
      const id = readString(row, 'id')
      if (id) index.set(id, row)
    }
    return { status: 'ok', index }
  }

  /**
   * 继续阅读加载：每轮恰好调用一次 sqliteGetPageData('novels')，加载完整小说集合后筛选有效进度。
   * 不依赖活动表；不调用任何 reading-state 写接口；不修改任何阅读状态。
   */
  async function loadContinueReading(): Promise<void> {
    const gen = ++readingGeneration
    readingLoading.value = true
    readingError.value = ''

    const api = window.electronAPI
    if (!api || typeof api.sqliteGetPageData !== 'function') {
      commitReadingError(gen, HOME_CONTINUE_UNAVAILABLE)
      return
    }

    let result: { ok: boolean; data?: Array<Record<string, unknown>>; message?: string } | null = null
    try {
      result = await api.sqliteGetPageData(HOME_CONTINUE_READING_PAGE_ID)
    } catch {
      result = null
    }
    if (gen !== readingGeneration || disposed) return
    if (result === null || result.ok !== true || !Array.isArray(result.data)) {
      commitReadingError(gen, HOME_CONTINUE_LOAD_FAILED)
      return
    }

    let invalidCount = 0
    const qualified: HomeContinueReadingEntry[] = []
    for (const row of result.data) {
      if (row === null || typeof row !== 'object') {
        invalidCount += 1
        continue
      }
      const progress = qualifyProgress(row)
      if (progress === null) {
        invalidCount += 1
        continue
      }
      if (progress.kind === 'finished') {
        // 已读完：不进入继续阅读，也不计入非法计数
        continue
      }
      const entry = buildReadingEntry(row, progress)
      if (!entry) {
        invalidCount += 1
        continue
      }
      qualified.push(entry)
    }
    const sorted = sortReadingEntries(qualified).slice(0, HOME_CONTINUE_READING_DISPLAY_COUNT)
    if (gen !== readingGeneration || disposed) return
    readingEntries.value = sorted
    readingSkippedInvalid.value = invalidCount
    readingLoading.value = false
  }

  /**
   * 最近播放加载：activityQuery({ limit }) 取最近活动 → 防御性校验 → 只保留 action === 'play' →
   * 对全部合法 play 活动完整去重（候选只受查询 limit 限制，不受展示上限限制）→ 收集全部去重 pageId，
   * 每页每轮恰一次水合 → 完整扫描全部去重候选，按原活动顺序逐项水合，已删除/无法构造展示项跳过并计入 skipped，
   * 不因展示上限提前终止扫描（确保展示位之后的删除/非法活动仍计入 skipped）→ 最终截取最多 HOME_RECENT_PLAY_DISPLAY_COUNT 项。
   * 任一必需页面读取失败进入错误态（不得伪装成资源已删除 skipped 或空状态）；重试真实重发全部请求。
   */
  async function loadRecentPlay(): Promise<void> {
    const gen = ++playGeneration
    playLoading.value = true
    playError.value = ''

    const api = window.electronAPI
    if (!api || typeof api.activityQuery !== 'function') {
      commitPlayError(gen, HOME_PLAY_QUERY_UNAVAILABLE)
      return
    }

    let result: { ok: boolean; data?: ResourceActivity[]; code?: string; message?: string } | null = null
    try {
      // 只传合法 ActivityQueryFilter（limit）；activityQuery 不支持 action 参数，绝不传虚构 filter
      result = await api.activityQuery({ limit: HOME_RECENT_PLAY_ACTIVITY_LIMIT })
    } catch {
      result = null
    }
    if (gen !== playGeneration || disposed) return
    if (result === null || result.ok !== true || !Array.isArray(result.data)) {
      commitPlayError(gen, HOME_PLAY_QUERY_FAILED)
      return
    }

    let skipCount = 0
    const playRows: Array<{ row: ResourceActivity; canonicalType: string }> = []
    for (const row of result.data) {
      if (!isValidActivityRow(row)) {
        skipCount += 1
        continue
      }
      if (row.action !== 'play') continue
      const canonicalType = normalizeResourceType(row.resourceType)
      if (!canonicalType) {
        skipCount += 1
        continue
      }
      playRows.push({ row, canonicalType })
    }

    // 同一资源重复 play 只保留最新一项（activityQuery 已按 occurredAt DESC，首个即最新）。
    // 候选在此阶段只受查询 limit 限制，不得受展示上限限制：
    // 已删除/无法水合的活动会在水合阶段跳过并计入 skipped，后续有效活动必须有机会补位。
    const uniqueRows: Array<{ row: ResourceActivity; canonicalType: string }> = []
    const seenKeys = new Set<string>()
    for (const item of playRows) {
      const dedupeKey = item.row.pageId + '::' + item.canonicalType + '::' + item.row.resourceId
      if (seenKeys.has(dedupeKey)) continue
      seenKeys.add(dedupeKey)
      uniqueRows.push(item)
    }

    if (uniqueRows.length === 0) {
      if (gen === playGeneration && !disposed) {
        playEntries.value = []
        playSkipped.value = skipCount
        playLoading.value = false
      }
      return
    }

    const pageIds: string[] = []
    const seenPages = new Set<string>()
    for (const item of uniqueRows) {
      if (!seenPages.has(item.row.pageId)) {
        seenPages.add(item.row.pageId)
        pageIds.push(item.row.pageId)
      }
    }
    const pageIndexes = new Map<string, Map<string, Record<string, unknown>>>()
    for (const pageId of pageIds) {
      const outcome = await loadPageIndex(pageId, gen)
      if (outcome.status === 'stale') return
      if (outcome.status === 'failed') {
        commitPlayError(gen, outcome.code)
        return
      }
      pageIndexes.set(pageId, outcome.index)
    }
    if (gen !== playGeneration || disposed) return

    const collected: HomeRecentPlayEntry[] = []
    for (const item of uniqueRows) {
      const index = pageIndexes.get(item.row.pageId)
      const resourceRow = index ? index.get(item.row.resourceId) : undefined
      if (!resourceRow) {
        // 活动指向的资源确实不在成功页面索引中（已删除/不在该页）才计入 skipped，不伪造名称或对象
        skipCount += 1
        continue
      }
      const entry = buildPlayEntry(resourceRow, item.row, item.canonicalType)
      if (!entry) {
        // 缺 id / 缺名称等无法构建展示项的活动行同样计入 skipped，不伪造名称或对象
        skipCount += 1
        continue
      }
      collected.push(entry)
    }
    // 展示上限只在最终截取时生效：完整扫描 uniqueRows 后才能把展示位之后的删除/非法活动全部计入 skipped。
    const entries = collected.slice(0, HOME_RECENT_PLAY_DISPLAY_COUNT)
    if (gen !== playGeneration || disposed) return
    playEntries.value = entries
    playSkipped.value = skipCount
    playLoading.value = false
  }

  return {
    continueReading: {
      entries: readingEntries,
      loading: readingLoading,
      error: readingError,
      skippedInvalid: readingSkippedInvalid,
      load: loadContinueReading,
      retry: loadContinueReading,
    },
    recentPlay: {
      entries: playEntries,
      loading: playLoading,
      error: playError,
      skipped: playSkipped,
      load: loadRecentPlay,
      retry: loadRecentPlay,
    },
    load: async () => {
      // 两个分区完全独立：并行发起各自请求（各自代次），互不干扰、互不清空
      await Promise.all([loadContinueReading(), loadRecentPlay()])
    },
    dispose,
  }
}