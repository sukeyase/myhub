/**
 * useHomePackagePreview — 首页“资源包预览”数据组合（第23阶段 23A-08，PLAN-041-v2 §5.1.8 / §8.5）。
 *
 * 唯一算法（§8.5.2）：
 * 1. categoryList() 失败或抛错 → 整个分区进入可重试错误态，mediaGroupList 调用 0 次。
 * 2. 排除 isHidden === true 的分类。
 * 3. 用 isKnownCategoryIdShape 校验分类 ID，非法 ID 排除。
 * 4. group-capable 判定：allowedResourceTypes 空数组按 unlimited 视为允许；
 *    非空时逐项经 normalizeMediaResourceIdentity 规范化，规范结果包含 'video' 才允许。
 * 5. 候选 = 第 2～4 步全部通过筛选的 pageId，一个都不丢；sortOrder ASC / id ASC 稳定排序
 *    只用于调度与日志顺序，不得用于截断。
 * 6. 对每个候选 pageId 恰一次 mediaGroupList({ pageId, limit: PAGE_LIMIT, offset: 0 })，
 *    使用固定大小 worker 池（HOME_PACKAGE_QUERY_CONCURRENCY 上限），禁止无界并发批量请求。
 * 7. 合并：按 group.id 去重（保留首次出现）→ 全局 updatedAt DESC / id ASC 排序 → 截取 DISPLAY_COUNT。
 * 8. 部分页面失败：仅记入 failedPageIds，成功页结果保留，状态为 partial；全部失败才整体错误态。
 * 9. 重试只重试 failedPageIds；已成功页不得重复查询；重复点击幂等；旧代次晚到结果丢弃。
 * 10. RESOURCE_TYPE_MISMATCH 视为调用方筛选算法错误（正常数据必须 0 次）。
 * 11. 异步治理：独立请求代次 + 卸载门禁；每个 await 后校验代次，旧代次/卸载后晚到零写入。
 *
 * 展示模型：标题来自显式 displayName 或主资源名称；成员数来自 members.length；
 * 主预览 + 2 个代表成员来自真实成员行的水合（sqliteGetPageData 按真实 id 反查）；
 * “混合包”标签只来自成员规范身份异构（至少两种不同身份），绝不写成 resourceType；
 * 本阶段**不主动探测列表成员可用性**（§10 列表级不批量探测；§5.1.14 统一可用性/缺盘
 * 属后续独立阶段），因此不产生“部分可用”结论；未探测数据不得解释成“全部可用”。
 *
 * 类型边界：新代码零类型逃逸（六类禁用模式均为零）。
 */
import { ref, getCurrentScope, onScopeDispose, type Ref } from 'vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { normalizeMediaResourceIdentity, resolveMediaPageId } from '../utils/mediaResourceIdentity'
import { isKnownCategoryIdShape } from '../utils/categoryRoute'
import { HOME_TYPE_CHIPS } from '../config/homeTypeChips'
import type { CategoryRecord } from '../types/category'
import type {
  MediaGroupData,
  MediaGroupGalleryReadMember,
  MediaGroupGallerySummary,
  MediaGroupMemberData,
} from '../types/MediaGroup'
import type { IconKey } from '../utils/iconRegistry'

// ---------------------------------------------------------------------------
// 常量（可被测试读取/断言）
// ---------------------------------------------------------------------------

/** 首页最终展示的资源包大卡数量（D 基准 §9.3 的一级尺寸层级）。 */
export const HOME_PACKAGE_DISPLAY_COUNT = 2

/** 每个 group-capable pageId 的首批 limit；必须 >= DISPLAY_COUNT 且落在 IPC 允许的 1～200 内。 */
export const HOME_PACKAGE_PAGE_LIMIT = 2

/** mediaGroupList 最大同时在途请求数（固定大小 worker 池；禁止无界并发批量请求）。 */
export const HOME_PACKAGE_QUERY_CONCURRENCY = 3

/** 每张资源包卡展示的代表成员数（D 基准 §9.3：2 个代表成员）。 */
export const HOME_PACKAGE_REPRESENTATIVE_COUNT = 2

// ---------------------------------------------------------------------------
// 展示模型
// ---------------------------------------------------------------------------

/** 首页资源包展示状态。 */
export type HomePackageStatus = 'idle' | 'loading' | 'ready' | 'partial' | 'error'

/** 资源包单个成员展示项。resourceType 为真实规范身份（video/singleImage/manga/audio/other）。 */
export interface HomePackageMember {
  readonly resourceType: string
  readonly resourceId: string
  readonly role: string
  readonly name: string
  readonly cover: string
  readonly resourcePath?: string
  readonly storageBinding?: unknown
  readonly format: string
  readonly typeLabelKey: string
  readonly iconKey: IconKey
}

/** 首页资源包摘要大卡展示模型（由 useHomePackagePreview 从真实媒体组推导）。 */
export interface HomePackagePreview {
  /** 稳定选择身份键 = group.id */
  readonly key: string
  readonly groupId: string
  readonly pageId: string
  readonly title: string
  readonly memberCount: number
  /** 成员规范身份至少两种不同时才为 true（混合包标签来源，不是 resourceType）。 */
  readonly isMixed: boolean
  readonly mainPreview: HomePackageMember | null
  readonly representativeMembers: HomePackageMember[]
}

/** useHomePackagePreview 返回的公开 API。 */
export interface HomePackagePreviewApi {
  packages: Ref<HomePackagePreview[]>
  loading: Ref<boolean>
  status: Ref<HomePackageStatus>
  errorCode: Ref<string>
  failedPageIds: Ref<string[]>
  resourceTypeMismatchCount: Ref<number>
  load: () => Promise<void>
  retry: () => Promise<void>
  dispose: () => void
}

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

/** 资源字段形状：裸值或 { value } 包装。 */
type MaybeField<T> = T | { value: T }

function readPrimitive(value: MaybeField<unknown> | undefined): unknown {
  return BaseResources.extractPrimitiveValue(value)
}

function readString(row: Record<string, unknown>, key: string): string {
  const raw: unknown = BaseResources.extractPrimitiveValue(row[key])
  return typeof raw === 'string' ? raw : ''
}

/** 封面候选字段（按序取第一个非空真实值；singleImage 资源文件本身即封面）。 */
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

/** 格式：从真实 resourcePath 末段扩展名派生（Windows/Unix 双分隔符取末段，点号转义；无扩展名返回空串，不伪造）。 */
function deriveFormatLabel(row: Record<string, unknown>): string {
  const resourcePath = readString(row, 'resourcePath')
  if (!resourcePath) return ''
  const lastSegment = resourcePath.split(/[\\/]/).pop() ?? ''
  const match = /\.([A-Za-z0-9]+)$/.exec(lastSegment)
  return match ? match[1].toUpperCase() : ''
}

/** 规范身份 → 首页类型胶囊映射（唯一事实来源 homeTypeChips.ts）。 */
function chipMetaFor(canonicalType: string): { labelKey: string; iconKey: IconKey } {
  for (const chip of HOME_TYPE_CHIPS) {
    if (chip.resourceTypes.includes(canonicalType)) {
      return { labelKey: chip.labelKey, iconKey: chip.iconKey }
    }
  }
  return { labelKey: '', iconKey: 'other' }
}

// ---------------------------------------------------------------------------
// 算法核心
// ---------------------------------------------------------------------------

/** group-capable 判定：空 allowedResourceTypes 视为 unlimited；否则规范化后包含 video。 */
function isGroupCapable(record: CategoryRecord): boolean {
  const types = record.allowedResourceTypes ?? []
  if (types.length === 0) return true
  for (const raw of types) {
    const normalized = normalizeMediaResourceIdentity(raw)
    if (normalized === 'video') return true
  }
  return false
}

interface CandidatePage {
  readonly id: string
  readonly sortOrder: number
}

/** §8.5.2 步骤 2～5：过滤 + 稳定排序（排序只用于调度/日志，不用于截断）。 */
function deriveCandidates(categories: CategoryRecord[]): string[] {
  const candidates: CandidatePage[] = []
  for (const record of categories) {
    if (record === null || typeof record !== 'object') continue
    if (record.isHidden === true) continue
    if (!isKnownCategoryIdShape(record.id)) continue
    if (!isGroupCapable(record)) continue
    candidates.push({ id: record.id, sortOrder: typeof record.sortOrder === 'number' ? record.sortOrder : 0 })
  }
  candidates.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  return candidates.map((c) => c.id)
}

/** 全局排序键：updatedAt DESC，并列时 group.id ASC（与仓储 listGroupsTx 同一总序）。 */
function globalGroupCompare(a: MediaGroupData, b: MediaGroupData): number {
  const timeA = new Date(a.updatedAt).getTime()
  const timeB = new Date(b.updatedAt).getTime()
  if (timeB !== timeA) return timeB - timeA
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** 混合包标签依据：成员规范身份至少两种不同（合法身份只能是 video/singleImage/manga/audio/other）。 */
function computeMixed(group: MediaGroupData): boolean {
  const identities = new Set<string>()
  for (const m of group.members) {
    const norm = normalizeMediaResourceIdentity(m.resourceType)
    if (norm) identities.add(norm)
  }
  return identities.size >= 2
}

/** 主预览成员：优先 cover 角色，其次 main，最后 sortOrder 首个。 */
function pickMainPreviewMember(group: MediaGroupData): MediaGroupMemberData | null {
  const sorted = [...group.members].sort((a, b) => a.sortOrder - b.sortOrder)
  const cover = sorted.find((m) => m.role === 'cover')
  if (cover) return cover
  const main = sorted.find((m) => m.role === 'main')
  if (main) return main
  return sorted[0] ?? null
}

/** 代表成员：按 sortOrder 升序取前 HOME_PACKAGE_REPRESENTATIVE_COUNT 个。 */
function pickRepresentativeMembers(group: MediaGroupData): MediaGroupMemberData[] {
  const sorted = [...group.members].sort((a, b) => a.sortOrder - b.sortOrder)
  return sorted.slice(0, HOME_PACKAGE_REPRESENTATIVE_COUNT)
}

/** 从真实资源行派生成员展示项。 */
function buildMemberFromRow(
  member: { resourceType: string; resourceId: string; role: string },
  row: Record<string, unknown> | undefined,
): HomePackageMember {
  const name = row ? readString(row, 'name') : ''
  const cover = row ? deriveCover(row, member.resourceType) : ''
  const format = row ? deriveFormatLabel(row) : ''
  const meta = chipMetaFor(member.resourceType)
  return {
    resourceType: member.resourceType,
    resourceId: member.resourceId,
    role: member.role,
    name,
    cover,
    resourcePath: row ? readString(row, 'resourcePath') : '',
    storageBinding: row?.storageBinding,
    format,
    typeLabelKey: meta.labelKey,
    iconKey: meta.iconKey,
  }
}

function compareGallerySummaries(a: MediaGroupGallerySummary, b: MediaGroupGallerySummary): number {
  const timeA = new Date(a.updatedAt).getTime()
  const timeB = new Date(b.updatedAt).getTime()
  if (timeB !== timeA) return timeB - timeA
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function galleryMemberPreview(member: MediaGroupGalleryReadMember): HomePackageMember | null {
  const resource = member.resource
  if (!resource) return null
  return buildMemberFromRow({
    resourceType: resource.resourceType,
    resourceId: resource.id,
    role: member.role,
  }, resource)
}

function buildGalleryPackagePreview(
  summary: MediaGroupGallerySummary,
  members: MediaGroupGalleryReadMember[],
): HomePackagePreview {
  const hydrated = members
    .filter(member => member.resource !== null)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder)
  const cover = summary.cover
  const coverMember = cover
    ? hydrated.find(member => member.resource?.id === cover.resourceId && member.resource.resourceType === cover.resourceType)
    : undefined
  const main = coverMember
    ?? hydrated.find(member => member.role === 'cover')
    ?? hydrated.find(member => member.role === 'main')
    ?? hydrated[0]
  const titleMember = hydrated.find(member => member.role === 'main') ?? main
  const mainPreview = main ? galleryMemberPreview(main) : null
  const titleFromMember = titleMember?.resource?.name.trim() || cover?.name || ''
  const representativeMembers = hydrated
    .slice(0, HOME_PACKAGE_REPRESENTATIVE_COUNT)
    .map(galleryMemberPreview)
    .filter((member): member is HomePackageMember => member !== null)
  const identities = new Set(hydrated.map(member => normalizeMediaResourceIdentity(member.resource?.resourceType)).filter(Boolean))
  const summaryMediaTypes = Number(summary.counts.image + summary.counts.gif > 0)
    + Number(summary.counts.video > 0)

  return {
    key: summary.id,
    groupId: summary.id,
    pageId: summary.pageId,
    title: summary.displayName.trim() || titleFromMember,
    memberCount: summary.memberCount,
    isMixed: identities.size >= 2 || summaryMediaTypes >= 2,
    mainPreview,
    representativeMembers,
  }
}

// ---------------------------------------------------------------------------
// 组合式工厂
// ---------------------------------------------------------------------------

export function useHomePackagePreview(): HomePackagePreviewApi {
  const packages = ref<HomePackagePreview[]>([])
  const loading = ref(false)
  const status = ref<HomePackageStatus>('idle')
  const errorCode = ref('')
  const failedPageIds = ref<string[]>([])
  const resourceTypeMismatchCount = ref(0)

  let generation = 0
  let disposed = false

  /** 当前代次内已成功返回的页面（pageId → 组列表；成功空数组记录真实空页）。 */
  let successByPage = new Map<string, MediaGroupData[]>()
  /** 当前代次内失败的 pageId。 */
  let knownFailed = new Set<string>()
  /** 当前代次内全部候选 pageId（用于“全部失败”判定与重试边界）。 */
  let candidatePages: string[] = []

  function dispose(): void {
    disposed = true
  }
  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  function isCurrent(gen: number): boolean {
    return gen === generation && !disposed
  }

  /** 唯一错误提交出口：遵循代次与卸载门禁。 */
  function commitError(gen: number, code: string): void {
    if (!isCurrent(gen)) return
    loading.value = false
    status.value = 'error'
    errorCode.value = code
    packages.value = []
  }

  /** 单页查询：恰一次 mediaGroupList；用代次门禁保证旧代次/卸载后晚到零写入。 */
  async function queryOne(pageId: string, gen: number): Promise<void> {
    const api = window.electronAPI
    if (!api || typeof api.mediaGroupList !== 'function') {
      if (isCurrent(gen)) knownFailed.add(pageId)
      return
    }
    let result: { ok: true; data: MediaGroupData[] } | { ok: false; code: string; message: string } | null = null
    try {
      result = await api.mediaGroupList({
        pageId,
        limit: HOME_PACKAGE_PAGE_LIMIT,
        offset: 0,
      })
    } catch {
      result = null
    }
    if (!isCurrent(gen)) return
    if (result !== null && result.ok === true && Array.isArray(result.data)) {
      successByPage.set(pageId, result.data)
    } else {
      knownFailed.add(pageId)
      if (result !== null && result.ok === false && result.code === 'RESOURCE_TYPE_MISMATCH') {
        resourceTypeMismatchCount.value += 1
      }
    }
  }

  /**
   * 固定大小 worker 池：任一时刻在途 mediaGroupList 数不超过 HOME_PACKAGE_QUERY_CONCURRENCY。
   * 禁止无界并发批量请求；对每个目标 pageId 只发起一次。
   */
  async function queryPages(pageIds: string[], gen: number): Promise<void> {
    return new Promise<void>((resolveAll) => {
      let cursor = 0
      let active = 0
      let settled = false

      function finish(): void {
        if (settled) return
        settled = true
        resolveAll()
      }

      function pump(): void {
        while (active < HOME_PACKAGE_QUERY_CONCURRENCY && cursor < pageIds.length) {
          const pageId = pageIds[cursor]
          cursor += 1
          active += 1
          queryOne(pageId, gen).finally(() => {
            active -= 1
            pump()
            if (active === 0 && cursor >= pageIds.length) finish()
          })
        }
        if (active === 0 && cursor >= pageIds.length) finish()
      }

      pump()
    })
  }

  /** 收集全部成功页面组 → 按 group.id 去重 → 全局排序 → 截取展示数。 */
  function collectTopGroups(): MediaGroupData[] {
    const all: MediaGroupData[] = []
    const seen = new Set<string>()
    for (const groups of successByPage.values()) {
      for (const group of groups) {
        if (seen.has(group.id)) continue
        seen.add(group.id)
        all.push(group)
      }
    }
    all.sort(globalGroupCompare)
    return all.slice(0, HOME_PACKAGE_DISPLAY_COUNT)
  }

  /** 水合展示成员：按成员身份反查页面并以真实 id 建索引（缓存每页一次）。 */
  async function hydratePageIndexes(
    groups: MediaGroupData[],
    gen: number,
  ): Promise<Map<string, Map<string, Record<string, unknown>>>> {
    const neededPages = new Set<string>()
    for (const group of groups) {
      const members = group.members
      if (members.length === 0) continue
      const main = pickMainPreviewMember(group)
      if (main) {
        const page = resolveMediaPageId(main.resourceType)
        if (page) neededPages.add(page)
      }
      const titleMain = members.find(member => member.role === 'main')
      if (titleMain) {
        const page = resolveMediaPageId(titleMain.resourceType)
        if (page) neededPages.add(page)
      }
      for (const rep of pickRepresentativeMembers(group)) {
        const page = resolveMediaPageId(rep.resourceType)
        if (page) neededPages.add(page)
      }
    }
    const pageIndexes = new Map<string, Map<string, Record<string, unknown>>>()
    const api = window.electronAPI
    for (const pageId of neededPages) {
      if (!isCurrent(gen)) return pageIndexes
      const index = new Map<string, Record<string, unknown>>()
      if (api && typeof api.sqliteGetPageData === 'function') {
        try {
          const result = await api.sqliteGetPageData(pageId)
          if (result !== null && result.ok === true && Array.isArray(result.data)) {
            for (const row of result.data) {
              if (row !== null && typeof row === 'object') {
                const id = readString(row as Record<string, unknown>, 'id')
                if (id) index.set(id, row as Record<string, unknown>)
              }
            }
          }
        } catch {
          // 页面读取失败：索引保持空，成员以占位身份呈现（不伪造、不崩溃）
        }
      }
      pageIndexes.set(pageId, index)
    }
    return pageIndexes
  }

    /** 构建单个组的展示模型（含成员水合；本阶段不探测可用性）。 */
  async function buildGroupPreview(
    group: MediaGroupData,
    pageIndexes: Map<string, Map<string, Record<string, unknown>>>,
    gen: number,
  ): Promise<HomePackagePreview | null> {
    if (!isCurrent(gen)) return null
    const members = group.members
    if (members.length === 0) return null

    const titleMainMember = members.find(member => member.role === 'main')
    const mainMember = pickMainPreviewMember(group)
    const repMembers = pickRepresentativeMembers(group)

    async function resolveMember(member: MediaGroupMemberData): Promise<HomePackageMember> {
      const page = resolveMediaPageId(member.resourceType)
      const row = page ? pageIndexes.get(page)?.get(member.resourceId) : undefined
      return buildMemberFromRow(member, row)
    }

    const mainPreview = mainMember ? await resolveMember(mainMember) : null
    const titleMainPage = titleMainMember ? resolveMediaPageId(titleMainMember.resourceType) : null
    const titleMainRow = titleMainMember && titleMainPage
      ? pageIndexes.get(titleMainPage)?.get(titleMainMember.resourceId)
      : undefined
    const titleMainName = titleMainMember && titleMainRow
      && normalizeMediaResourceIdentity(readString(titleMainRow, 'resourceType')) === normalizeMediaResourceIdentity(titleMainMember.resourceType)
      ? readString(titleMainRow, 'name').trim()
      : ''
    const representativeMembers: HomePackageMember[] = []
    for (const rep of repMembers) {
      if (!isCurrent(gen)) return null
      representativeMembers.push(await resolveMember(rep))
    }

    const isMixed = computeMixed(group)

    return {
      key: group.id,
      groupId: group.id,
      pageId: group.pageId,
      title: (typeof group.displayName === 'string' ? group.displayName.trim() : '')
        || titleMainName
        || '',
      memberCount: members.length,
      isMixed,
      mainPreview,
      representativeMembers,
    }
  }

  /** 完成一次查询批次后重算：成功页保留、部分/全部失败判定、去重/排序/截断、水合。 */
  async function recompute(gen: number): Promise<void> {
    if (!isCurrent(gen)) return
    // 全部候选页均失败（成功页为 0 且候选集合非空）→ 整体错误态
    if (successByPage.size === 0 && candidatePages.length > 0) {
      commitError(gen, 'ALL_PAGES_FAILED')
      return
    }
    const top = collectTopGroups()
    const pageIndexes = await hydratePageIndexes(top, gen)
    if (!isCurrent(gen)) return
    const result: HomePackagePreview[] = []
    for (const group of top) {
      const preview = await buildGroupPreview(group, pageIndexes, gen)
      if (preview) result.push(preview)
    }
    if (!isCurrent(gen)) return
    packages.value = result
    failedPageIds.value = [...knownFailed].slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    status.value = knownFailed.size > 0 ? 'partial' : 'ready'
    loading.value = false
  }

  /** Preferred all-media source; the category/video projection remains a compatibility fallback. */
  async function loadGalleryCatalog(gen: number): Promise<void> {
    const api = window.electronAPI
    const catalogLimit = 200
    const summaries: MediaGroupGallerySummary[] = []
    let offset = 0
    let total = 0
    try {
      do {
        const result = await api.mediaGroupListGallery({ limit: catalogLimit, offset })
        if (!isCurrent(gen)) return
        if (!result || result.ok !== true || !Array.isArray(result.data?.groups)
          || !Number.isSafeInteger(result.data.total) || result.data.total < 0) {
          commitError(gen, result && result.ok === false ? result.code : 'GALLERY_LOAD_FAILED')
          return
        }
        total = result.data.total
        summaries.push(...result.data.groups)
        if (result.data.groups.length === 0) {
          if (offset < total) {
            commitError(gen, 'GALLERY_PAGING_INCOMPLETE')
            return
          }
          break
        }
        offset += result.data.groups.length
      } while (offset < total)
    } catch {
      if (isCurrent(gen)) commitError(gen, 'GALLERY_LOAD_FAILED')
      return
    }
    if (!isCurrent(gen)) return

    const top = [...new Map(summaries.map(summary => [summary.id, summary])).values()]
      .sort(compareGallerySummaries)
      .slice(0, HOME_PACKAGE_DISPLAY_COUNT)
    const previews: HomePackagePreview[] = []
    let readFailed = false
    let cursor = 0
    const workers = Array.from({ length: Math.min(HOME_PACKAGE_QUERY_CONCURRENCY, top.length) }, async () => {
      while (cursor < top.length && isCurrent(gen)) {
        const summary = top[cursor++]
        if (!summary) continue
        try {
          const result = await api.mediaGroupReadGallery({
            groupId: summary.id,
            expectedVersion: summary.version,
            limit: 500,
            offset: 0,
          })
          if (!isCurrent(gen)) return
          if (result?.ok && result.data.groupId === summary.id && result.data.version === summary.version) {
            previews.push(buildGalleryPackagePreview(summary, result.data.members))
          } else {
            readFailed = true
          }
        } catch {
          if (!isCurrent(gen)) return
          readFailed = true
        }
      }
    })
    await Promise.allSettled(workers)
    if (!isCurrent(gen)) return

    previews.sort((a, b) => {
      const summaryA = top.find(summary => summary.id === a.groupId)
      const summaryB = top.find(summary => summary.id === b.groupId)
      if (!summaryA || !summaryB) return 0
      return compareGallerySummaries(summaryA, summaryB)
    })
    packages.value = previews
    failedPageIds.value = []
    errorCode.value = readFailed ? 'GROUP_PREVIEW_READ_FAILED' : ''
    status.value = readFailed
      ? previews.length > 0 ? 'partial' : 'error'
      : 'ready'
    loading.value = false
  }

  /** 全量加载：categoryList → 推导候选 → 有限并发查询全部候选页。 */
  async function load(): Promise<void> {
    const gen = ++generation
    loading.value = true
    status.value = 'loading'
    errorCode.value = ''
    packages.value = []
    failedPageIds.value = []
    resourceTypeMismatchCount.value = 0
    successByPage = new Map()
    knownFailed = new Set()
    candidatePages = []

    const api = window.electronAPI
    if (api && typeof api.mediaGroupListGallery === 'function'
      && typeof api.mediaGroupReadGallery === 'function') {
      await loadGalleryCatalog(gen)
      return
    }
    if (!api || typeof api.categoryList !== 'function') {
      // categoryList 能力缺失（仅测试/异常环境）：与收藏区 API_NOT_AVAILABLE 同口径，
      // 视为非用户数据失败，回落稳定空状态（不渲染假卡、不误报错误块）；
      // 真实 categoryList 失败（ok:false）仍走错误态（commitError）。
      if (isCurrent(gen)) {
        status.value = 'ready'
        packages.value = []
        loading.value = false
      }
      return
    }
    let envelope: { ok: boolean; data?: { categories: CategoryRecord[] }; code?: string; message?: string } | null = null
    try {
      envelope = await api.categoryList()
    } catch {
      envelope = null
    }
    if (!isCurrent(gen)) return
    if (envelope === null || envelope.ok !== true || !Array.isArray(envelope.data?.categories)) {
      commitError(gen, envelope !== null && envelope.code ? envelope.code : 'CATEGORY_LOAD_FAILED')
      return
    }
    candidatePages = deriveCandidates(envelope.data.categories)
    if (candidatePages.length === 0) {
      // 无候选页面：稳定空状态（不渲染假卡）
      status.value = 'ready'
      loading.value = false
      return
    }
    await queryPages(candidatePages, gen)
    if (!isCurrent(gen)) return
    await recompute(gen)
  }

  /**
   * 重试：
   * - 整体错误态（categoryList 失败 / 全部候选失败）→ 重新全量 load()。
   * - partial（存在 failedPageIds）→ 只重试失败页，成功页结果沿用；代次递增，旧代次晚到丢弃；
   *   加载中重复点击幂等（不叠加请求、不重复渲染）。
   */
  async function retry(): Promise<void> {
    if (loading.value) return
    if (window.electronAPI?.mediaGroupListGallery && window.electronAPI?.mediaGroupReadGallery
      && (status.value === 'error' || status.value === 'partial')) {
      await load()
      return
    }
    if (status.value === 'error') {
      await load()
      return
    }
    if (status.value !== 'partial' || failedPageIds.value.length === 0) return
    const gen = ++generation
    loading.value = true
    const retryPages = [...failedPageIds.value]
    for (const id of retryPages) knownFailed.delete(id)
    await queryPages(retryPages, gen)
    if (!isCurrent(gen)) return
    await recompute(gen)
  }

  return {
    packages,
    loading,
    status,
    errorCode,
    failedPageIds,
    resourceTypeMismatchCount,
    load,
    retry,
    dispose,
  }
}
