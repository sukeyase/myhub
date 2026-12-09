/**
 * useHomeRecentEntries — 首页“最近浏览”数据组合（第23阶段 23A-05，PLAN-041-v2 §5.1.5 / §10 / 附录 B B-1）。
 *
 * 数据契约：
 * - 定序权威是 activityQuery({ limit })：按 occurredAt DESC 返回的跨页真实活动记录
 *   （含 software / single-image / other，不再沿用过时 7 页名单）。
 * - 水合复用既有 sqliteGetPageData(pageId)：每个唯一 pageId 每轮最多请求一次；
 *   每页结果按真实资源 id 建索引（Map<string, row>），按活动顺序还原显示顺序。
 * - 活动指向已删除或无法解析的资源时计入 skipped，绝不显示假名称/假封面/占位对象。
 * - 活动记录为空（B-1 实测触发）或 activityQuery 能力缺失（仅测试/异常环境）时，
 *   按批准设计回退为 visitedSessions 全页扫描：覆盖当前真实 10 个系统页面
 *   （SYSTEM_CATEGORY_IDS_FE，不恢复旧 7 页名单），以资源自身 visitedSessions
 *   末项时间倒序定序；不修改 RecentView、不新增 IPC。
 * - 活动查询 ok:false 或抛错 → 错误态（可重试，真实重新发起请求），不冒充空状态。
 * - 页面水合为三态结果：ok（携带页面索引，成功空数组即真实空页）/ failed（携带稳定错误码）/
 *   stale（请求代次已失效或组件已卸载）。任一必需页面读取失败 → 错误态并结束 loading，
 *   绝不把失败伪装成“资源已删除” skipped 或成功空态；visitedSessions 兜底任一页失败同样进入错误态。
 * - 活动水合路径以活动行的 resourceType 经 normalizeResourceType 后作为权威身份（canonicalType / key /
 *   过滤身份 / 类型标签 / 封面派生的类型输入）；水合 JSON 只提供 id / 名称 / 封面 / 格式等展示字段，
 *   缺失或冲突类型不得覆盖活动身份。
 * - 所有异步请求使用单调递增请求代次 + 卸载门禁：旧代次或卸载后晚到结果零写入。
 * - 空 / 加载 / 错误三态由 HomeView 经 AppStateBlock 呈现；本组合只持有数据状态。
 *
 * 类型边界：新代码零类型逃逸（六类禁用模式均为零，由本阶段的源码门禁测试持续验证）。
 */
import { ref, getCurrentScope, onScopeDispose, type Ref } from 'vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import {
  RESOURCE_ACTIVITY_ACTIONS,
} from '../types/resourceActivity'
import type { ResourceActivity, ResourceActivityAction } from '../types/resourceActivity'
import { normalizeResourceType } from '../utils/resourceReference'
import { SYSTEM_CATEGORY_IDS_FE } from '../utils/categoryRoute'
import { HOME_TYPE_CHIPS } from '../config/homeTypeChips'
import type { IconKey } from '../utils/iconRegistry'

/** activityQuery 请求条数（活动记录上限；水合后按去重身份收敛为展示条目） */
export const HOME_RECENT_ACTIVITY_LIMIT = 12

/** 最近浏览条目：保留稳定选择身份 + 真实水合展示数据（只读）。 */
export interface HomeRecentEntry {
  /** 稳定选择身份键（pageId::canonicalType::resourceId） */
  readonly key: string
  /** 活动记录 id；visitedSessions 兜底条目为空串（无对应活动行） */
  readonly activityId: string
  /** 真实资源 id */
  readonly resourceId: string
  /** 规范资源身份（normalizeResourceType 结果，与 homeTypeChips 词表一致） */
  readonly canonicalType: string
  /** 资源所在页面 id */
  readonly pageId: string
  /** 活动 action；兜底条目语义归类为 view */
  readonly action: ResourceActivityAction
  /** 活动发生时间（ISO 8601）或 visitedSessions 末项时间 */
  readonly occurredAt: string
  /** 真实资源名称（空名称条目在水合阶段已跳过） */
  readonly name: string
  /** 真实封面（可能为空 → 组件用类型占位；禁止伪造图片） */
  readonly cover: string
  /** 真实格式（从 resourcePath 扩展名派生；可能为空） */
  readonly format: string
  /** 类型显示 i18n 键（经 homeTypeChips 唯一映射事实来源派生） */
  readonly typeLabelKey: string
  /** 类型占位图标（受信注册表键） */
  readonly iconKey: IconKey
}

/** 相对时间翻译器（key + 命名参数），由调用方注入语言实现。 */
export type HomeRecentT = (key: string, named?: Record<string, unknown>) => string

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/**
 * 四语言相对时间（刚刚 / N 分钟前 / N 小时前 / 昨天 / N 天前）。
 * - 未来时间戳与非法时间一律视为“刚刚”（防御）。
 * - 分钟/小时至少为 1；天至少为 2（24h~48h 区间已由“昨天”占用）。
 */
export function formatHomeRecentRelativeTime(occurredAt: string, now: Date, t: HomeRecentT): string {
  const occurred = new Date(occurredAt).getTime()
  const nowTime = now.getTime()
  if (!Number.isFinite(occurred) || !Number.isFinite(nowTime)) {
    return t('home.recentRelativeJustNow')
  }
  const diff = nowTime - occurred
  if (diff < MINUTE_MS) {
    return t('home.recentRelativeJustNow')
  }
  if (diff < HOUR_MS) {
    return t('home.recentRelativeMinutes', { n: Math.max(1, Math.floor(diff / MINUTE_MS)) })
  }
  if (diff < DAY_MS) {
    return t('home.recentRelativeHours', { n: Math.max(1, Math.floor(diff / HOUR_MS)) })
  }
  if (diff < 2 * DAY_MS) {
    return t('home.recentRelativeYesterday')
  }
  return t('home.recentRelativeDays', { n: Math.max(2, Math.floor(diff / DAY_MS)) })
}

/** 既有合法 action 集合的只读复制，用于防御性成员校验（不通过类型断言跳过验证）。 */
const KNOWN_ACTIONS: ReadonlySet<string> = new Set<string>(RESOURCE_ACTIVITY_ACTIONS)

function isKnownAction(value: ResourceActivityAction): boolean {
  return KNOWN_ACTIONS.has(value)
}

/** 活动行防御性校验：字段形状 + action 必须命中既有合法值集合。 */
function isValidActivityRow(row: ResourceActivity): boolean {
  if (row === null || typeof row !== 'object') return false
  return (
    typeof row.id === 'string' && row.id.length > 0 &&
    typeof row.resourceId === 'string' && row.resourceId.length > 0 &&
    typeof row.pageId === 'string' && row.pageId.length > 0 &&
    typeof row.resourceType === 'string' && row.resourceType.length > 0 &&
    typeof row.occurredAt === 'string' && row.occurredAt.length > 0 &&
    isKnownAction(row.action)
  )
}

/** 从资源行读取字符串字段（兼容 ResourceField {value} 与裸值两种形状）。 */
function readString(row: Record<string, unknown>, key: string): string {
  const raw = BaseResources.extractPrimitiveValue(row[key])
  return typeof raw === 'string' ? raw : ''
}

/** visitedSessions 末项时间（兼容 {value} 与裸数组；只取可解析的 ISO 串）。 */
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

/** 封面候选字段（按序取第一个非空真实值；单图资源文件本身即封面）。 */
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
 * 从资源行构建展示条目。canonicalType 由调用方传入并作为权威身份
 * （活动水合 = 活动行规范化身份；visitedSessions 兜底 = 水合行自身身份），
 * 水合行只提供 id / 名称 / 封面 / 格式等展示字段——绝不读取水合 JSON 内的
 * resourceType 覆盖身份。无法解析（缺 id / 缺名称 / 空身份）返回 null。
 */
function buildEntryFromRow(
  row: Record<string, unknown>,
  pageId: string,
  occurredAt: string,
  action: ResourceActivityAction,
  activityId: string,
  canonicalType: string,
): HomeRecentEntry | null {
  const id = readString(row, 'id')
  if (!id) return null
  const name = readString(row, 'name')
  if (!name) return null
  if (!canonicalType) return null
  const meta = chipMetaFor(canonicalType)
  return {
    key: pageId + '::' + canonicalType + '::' + id,
    activityId,
    resourceId: id,
    canonicalType,
    pageId,
    action,
    occurredAt,
    name,
    cover: deriveCover(row, canonicalType),
    format: deriveFormatLabel(row),
    typeLabelKey: meta.labelKey,
    iconKey: meta.iconKey,
  }
}

export interface HomeRecentEntriesApi {
  entries: Ref<HomeRecentEntry[]>
  loading: Ref<boolean>
  error: Ref<string>
  skipped: Ref<number>
  load: () => Promise<void>
  retry: () => Promise<void>
  dispose: () => void
}

/** 单页水合结果三态：ok=页面索引（成功空数组即真实空页）；failed=读取失败（稳定错误码）；stale=代次失效/已卸载。 */
export type HomePageLoadOutcome =
  | { status: 'ok'; index: Map<string, Record<string, unknown>> }
  | { status: 'failed'; code: string }
  | { status: 'stale' }

/** sqliteGetPageData 能力缺失（仅测试/异常环境）的稳定错误码 */
export const HOME_HYDRATION_UNAVAILABLE = 'HYDRATION_UNAVAILABLE'

/** 页面读取失败（IPC 抛错 / ok:false / data 非数组）的稳定错误码 */
export const HOME_HYDRATION_FAILED = 'HYDRATION_FAILED'

export function useHomeRecentEntries(options?: { limit?: number; fallbackToVisitedSessions?: boolean }): HomeRecentEntriesApi {
  const limit = options?.limit ?? HOME_RECENT_ACTIVITY_LIMIT
  const fallbackToVisitedSessions = options?.fallbackToVisitedSessions !== false
  const entries = ref<HomeRecentEntry[]>([])
  const loading = ref(false)
  const error = ref('')
  const skipped = ref(0)

  let generation = 0
  let disposed = false

  function dispose(): void {
    disposed = true
  }
  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  /** 唯一错误提交出口：遵循请求代次与卸载门禁（旧代次/已卸载晚到零写入）。 */
  function commitError(gen: number, code: string): void {
    if (gen !== generation || disposed) return
    loading.value = false
    error.value = code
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
  ): Promise<HomePageLoadOutcome> {
    const api = window.electronAPI
    if (!api || typeof api.sqliteGetPageData !== 'function') {
      if (gen !== generation || disposed) return { status: 'stale' }
      return { status: 'failed', code: HOME_HYDRATION_UNAVAILABLE }
    }
    let result: { ok: boolean; data?: Array<Record<string, unknown>>; message?: string } | null = null
    try {
      result = await api.sqliteGetPageData(pageId)
    } catch {
      result = null
    }
    if (gen !== generation || disposed) return { status: 'stale' }
    if (result === null || result.ok !== true || !Array.isArray(result.data)) {
      return { status: 'failed', code: HOME_HYDRATION_FAILED }
    }
    const index = new Map<string, Record<string, unknown>>()
    for (const row of result.data) {
      const id = readString(row, 'id')
      if (id) index.set(id, row)
    }
    return { status: 'ok', index }
  }

  /** visitedSessions 兜底：覆盖真实 10 个系统页面，按末次访问倒序定序；任一页失败进入错误态。 */
  async function loadFromVisitedSessions(gen: number): Promise<void> {
    const collected: Array<{ row: Record<string, unknown>; pageId: string; visited: string }> = []
    for (const pageId of SYSTEM_CATEGORY_IDS_FE) {
      const outcome = await loadPageIndex(pageId, gen)
      if (outcome.status === 'stale') return
      if (outcome.status === 'failed') {
        // 任一页读取失败：不得静默省略失败页、不得把部分结果冒充完整结果
        commitError(gen, outcome.code)
        return
      }
      for (const row of outcome.index.values()) {
        const visited = lastVisitedOf(row)
        if (visited) {
          collected.push({ row, pageId, visited })
        }
      }
    }
    if (gen !== generation || disposed) return
    collected.sort((a, b) => {
      const timeA = new Date(a.visited).getTime()
      const timeB = new Date(b.visited).getTime()
      if (timeB !== timeA) return timeB - timeA
      const idA = readString(a.row, 'id')
      const idB = readString(b.row, 'id')
      return idA < idB ? -1 : idA > idB ? 1 : 0
    })
    const resultEntries: HomeRecentEntry[] = []
    for (const item of collected) {
      if (resultEntries.length >= limit) break
      // 兜底无活动行：继续使用真实水合行中的资源身份
      const canonicalType = normalizeResourceType(readString(item.row, 'resourceType'))
      if (!canonicalType) continue
      const entry = buildEntryFromRow(item.row, item.pageId, item.visited, 'view', '', canonicalType)
      if (entry) resultEntries.push(entry)
    }
    if (gen !== generation || disposed) return
    entries.value = resultEntries
    skipped.value = 0
    loading.value = false
  }

  /**
   * 活动记录水合：先规范化活动行权威身份 → 去重 pageId 每页一次 → 按 id 建索引 →
   * 按活动顺序还原。任一必需页面读取失败进入错误态（不得伪装成删除 skipped 或空状态）。
   */
  async function hydrateActivities(activities: ResourceActivity[], gen: number): Promise<void> {
    let skipCount = 0
    const valid: Array<{ activity: ResourceActivity; canonicalType: string }> = []
    for (const row of activities) {
      if (!isValidActivityRow(row)) {
        // 形状/action 非法行：防御性丢弃并计入 skipped（不静默吞掉）
        skipCount += 1
        continue
      }
      const canonicalType = normalizeResourceType(row.resourceType)
      if (!canonicalType) {
        // 活动行权威身份无法规范化：非法活动行，计入 skipped 且不请求该行
        skipCount += 1
        continue
      }
      valid.push({ activity: row, canonicalType })
    }
    if (valid.length === 0) {
      if (gen === generation && !disposed) {
        entries.value = []
        skipped.value = skipCount
        loading.value = false
      }
      return
    }
    const pageIds: string[] = []
    const seenPages = new Set<string>()
    for (const item of valid) {
      if (!seenPages.has(item.activity.pageId)) {
        seenPages.add(item.activity.pageId)
        pageIds.push(item.activity.pageId)
      }
    }
    const pageIndexes = new Map<string, Map<string, Record<string, unknown>>>()
    for (const pageId of pageIds) {
      const outcome = await loadPageIndex(pageId, gen)
      if (outcome.status === 'stale') return
      if (outcome.status === 'failed') {
        // 任一必需页面读取失败：进入错误态并结束 loading，
        // 不得把该页活动计入“资源已删除” skipped，不得提交成功空态
        commitError(gen, outcome.code)
        return
      }
      pageIndexes.set(pageId, outcome.index)
    }
    if (gen !== generation || disposed) return

    const resultEntries: HomeRecentEntry[] = []
    const seenKeys = new Set<string>()
    for (const item of valid) {
      const { activity: row, canonicalType } = item
      const index = pageIndexes.get(row.pageId)
      const resourceRow = index ? index.get(row.resourceId) : undefined
      if (!resourceRow) {
        // 活动指向的资源确实不在成功页面索引中（已删除/不在该页）才计入 skipped
        skipCount += 1
        continue
      }
      const entry = buildEntryFromRow(resourceRow, row.pageId, row.occurredAt, row.action, row.id, canonicalType)
      if (!entry) {
        skipCount += 1
        continue
      }
      // 同一资源多条活动：只保留活动倒序中的首次出现（按资源去重）
      if (seenKeys.has(entry.key)) {
        continue
      }
      seenKeys.add(entry.key)
      resultEntries.push(entry)
    }
    if (gen !== generation || disposed) return
    entries.value = resultEntries
    skipped.value = skipCount
    loading.value = false
  }

  async function load(): Promise<void> {
    const gen = ++generation
    loading.value = true
    error.value = ''

    const api = window.electronAPI
    if (!api || typeof api.activityQuery !== 'function') {
      // activityQuery 能力缺失（仅测试/异常环境）：与既有 ResourceActivityService 的
      // 降级约定一致，进入 visitedSessions 兜底；不把查询失败冒充空状态。
      if (fallbackToVisitedSessions) await loadFromVisitedSessions(gen)
      else if (gen === generation && !disposed) loading.value = false
      return
    }

    try {
      const result = await api.activityQuery({ limit })
      if (gen !== generation || disposed) return
      if (result.ok !== true) {
        commitError(gen, typeof result.code === 'string' && result.code ? result.code : 'QUERY_FAILED')
        return
      }
      const activities = result.data
      if (!Array.isArray(activities) || activities.length === 0) {
        // B-1 实测：真实活动记录为空 → visitedSessions 兜底（覆盖 10 页）
        if (fallbackToVisitedSessions) await loadFromVisitedSessions(gen)
        else if (gen === generation && !disposed) {
          entries.value = []
          skipped.value = 0
          loading.value = false
        }
        return
      }
      await hydrateActivities(activities, gen)
    } catch {
      commitError(gen, 'QUERY_FAILED')
    }
  }

  return { entries, loading, error, skipped, load, retry: load, dispose }
}
