/**
 * ============================================================================
 * BatchImportService — 批量导入核心服务（Phase 7 修正版）
 * ============================================================================
 *
 * 职责：
 * 1. 标签规范化：trim、去除空值、稳定去重。
 * 2. 路径规范化：Windows 不区分大小写比较，统一使用正斜杠比较。
 * 3. 重复检测：数据库已存在 + 批次内部重复。
 * 4. 从 ImportCandidate 创建资源（使用 absolutePath，不手工拼接）。
 * 5. 为移动硬盘资源创建 StorageBinding。
 * 6. 整批只调用一次持久化保存；保存失败时回滚内存。
 * 7. 返回结构化 BatchImportSummary。
 *
 * 修正 (Phase 7 review)：
 * - Issue 1: existingItems 从静态数组改为 getter，始终读取当前 items Ref。
 * - Issue 3: resolveResourceClass 不再使用 suggestedResourceType 越权选择类型，
 *   仅使用页面 fallbackType，保证 ResourceType 与页面归属一致。
 *
 * 禁止：
 * - 不操作 DOM。
 * - 不直接调用 Electron IPC（通过回调注入）。
 * - 不把临时 resolvedPath 写入模型或数据库。
 */

import type {
  ImportCandidate,
  BatchImportRequest,
  BatchImportSummary,
  BatchImportItemResult,
  SmartPackageCommitSuccessData,
} from '../types/batch-import'
import type { StorageBinding } from '../types/storageBinding'

// ============================================================================
// 资源类型 → ResourceClass 映射（与 GenericResourceView 保持一致）
// ============================================================================

export interface ResourceClassDescriptor {
  resourceClass: any // 构造函数（Game、Software 等），有 fromJSON / acceptedExtensions 静态成员
  resourceTypeValue: string // resourceType 字段值，如 'game'、'software'
}

/** 最小既有资源路径读取类型：resourcePath 直接为字符串，或带 value 的引用形态（如 ResourceField/引用对象）。 */
export interface ExistingResourcePathLike {
  resourcePath?: string | { value?: string } | null
}

export interface BatchImportDependencies {
  /** 资源类型 → ResourceClass 配置映射 */
  resourceClassMap: Record<string, ResourceClassDescriptor>
  /**
   * 获取当前已加载的资源项列表（动态 getter，始终读取最新 Ref）。
   * 修正 Issue 1: 不再捕获一次性 items.value。
   */
  getExistingItems: () => ExistingResourcePathLike[]
  /** 创建 StorageBinding 的函数（注入 Electron API 调用） */
  createStorageBinding: (filePath: string) => Promise<{
    success: boolean
    data?: { binding: StorageBinding }
    error?: { code: string; message: string }
  }>
  /** Batch equivalent. Results are aligned with the input paths. */
  createStorageBindingsBatch?: (filePaths: string[]) => Promise<{
    success: boolean
    data?: { results: Array<{
      success: boolean
      data?: { binding: StorageBinding }
      error?: { code: string; message: string }
    }> }
    error?: { code: string; message: string }
  }>
  /** 是否为 Electron 环境 */
  isElectron: boolean
}

export interface SmartBatchImportEntry {
  contentRating?: 'general'
  pageId: string
  resourceType: string
  resource: Record<string, unknown>
}

export interface SmartBatchImportRequest {
  candidates: ImportCandidate[]
  confirmedGeneralPaths?: ReadonlySet<string>
  commonTags: string[]
  existingItemsByPage: Map<string, ExistingResourcePathLike[]>
  /** In page mode the target page decides type. Auto mode uses the trusted scanner classification. */
  mode: 'page' | 'auto'
  pageId?: string
  pageResourceType?: string
  /** Frozen canonical identities from the target custom category; [] means unrestricted. */
  allowedResourceTypes?: string[]
  targetFolderId?: string
}

export interface SmartBatchImportDependencies extends BatchImportDependencies {
  persistBatchResources: (entries: SmartBatchImportEntry[]) => Promise<{
    ok: boolean
    count?: number
    code?: string
    message?: string
  }>
  chooseMangaCover?: (absolutePath: string) => Promise<string | undefined>
}

const SMART_IDENTITY_ALIASES: Record<string, string> = {
  Game: 'games', game: 'games', games: 'games',
  Software: 'software', software: 'software', soft: 'software',
  Image: 'manga', Manga: 'manga', manga: 'manga', image: 'manga', images: 'manga',
  SingleImage: 'singleImage', 'single-image': 'singleImage', singleImage: 'singleImage',
  Video: 'video', movie: 'video', video: 'video', videos: 'video',
  Anime: 'videoFolder', animation: 'videoFolder', videoFolder: 'videoFolder',
  Novel: 'novel', novel: 'novel', novels: 'novel',
  Website: 'website', website: 'website', websites: 'website',
  Audio: 'audio', audio: 'audio', AudioFolder: 'audioFolder', audioFolder: 'audioFolder',
  Other: 'other', other: 'other',
}

const SMART_IDENTITY_CLASS: Record<string, string> = {
  games: 'Game', software: 'Software', manga: 'Manga', singleImage: 'SingleImage',
  video: 'Video', videoFolder: 'Anime', novel: 'Novel', website: 'Website',
  audio: 'Audio', audioFolder: 'AudioFolder', other: 'Other',
}

const SMART_IDENTITY_PAGE: Record<string, string> = {
  games: 'games', software: 'software', manga: 'images', singleImage: 'single-image',
  video: 'videos', videoFolder: 'anime-series', novel: 'novels', website: 'websites',
  audio: 'audio', audioFolder: 'audio', other: 'other',
}

/** Normalize only identities explicitly supported by the production resource registry. */
export function canonicalSmartImportIdentity(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return Object.prototype.hasOwnProperty.call(SMART_IDENTITY_ALIASES, raw)
    ? SMART_IDENTITY_ALIASES[raw]
    : null
}

/** Resolve each candidate to the one trusted page whose rows can conflict with it. */
export function resolveSmartImportTargetPageId(
  candidate: ImportCandidate,
  mode: 'page' | 'auto',
  pageId?: string,
): string | null {
  if (mode === 'page') return typeof pageId === 'string' && pageId ? pageId : null
  const identity = canonicalSmartImportIdentity(
    (candidate as ImportCandidate & { classifiedResourceType?: string }).classifiedResourceType,
  )
  return identity && Object.prototype.hasOwnProperty.call(SMART_IDENTITY_PAGE, identity)
    ? SMART_IDENTITY_PAGE[identity]
    : null
}

function setModelField(resource: any, key: string, value: unknown): void {
  const field = resource?.[key]
  if (field && typeof field === 'object' && 'value' in field) field.value = value
  else if (resource && typeof resource === 'object') resource[key] = value
}

function descriptorForSmartIdentity(
  identity: string,
  resourceClassMap: Record<string, ResourceClassDescriptor>,
): ResourceClassDescriptor | undefined {
  const preferred = SMART_IDENTITY_CLASS[identity]
  const direct = preferred ? resourceClassMap[preferred] : undefined
  if (direct && canonicalSmartImportIdentity(direct.resourceTypeValue) === identity) return direct
  return Object.values(resourceClassMap).find((descriptor) =>
    canonicalSmartImportIdentity(descriptor?.resourceTypeValue) === identity,
  )
}

function candidateMatchesDescriptor(candidate: ImportCandidate, descriptor: ResourceClassDescriptor): boolean {
  const accepted = descriptor.resourceClass?.acceptedExtensions || []
  return candidate.kind === 'folder'
    ? accepted.includes('<folder>')
    : accepted.includes('*') || accepted.some((extension: string) => extension.toLowerCase() === candidate.extension.toLowerCase())
}

/**
 * Build and atomically persist a multi-type import. The scanner classification is
 * only a type hint inside a fixed production whitelist; extensions are rechecked
 * against the corresponding ResourceClass before any resource is constructed.
 */
export async function executeSmartBatchImport(
  request: SmartBatchImportRequest,
  deps: SmartBatchImportDependencies,
): Promise<BatchImportSummary> {
  const normalizedTags = normalizeTags(request.commonTags)
  const existingPathSetsByPage = new Map<string, Set<string>>()
  for (const [pageId, items] of request.existingItemsByPage) {
    existingPathSetsByPage.set(pageId, buildExistingPathSet(() => items))
  }
  const seenPaths = new Set<string>()
  const items: BatchImportItemResult[] = []
  const entries: SmartBatchImportEntry[] = []
  const resources: any[] = []
  const resourceIdentities: string[] = []
  const resourceCandidates: ImportCandidate[] = []
  const allowed = new Set((request.allowedResourceTypes || []).map(canonicalSmartImportIdentity).filter((value): value is string => Boolean(value)))
  const unrestricted = !request.allowedResourceTypes || request.allowedResourceTypes.length === 0

  for (const candidate of request.candidates) {
    const normPath = normalizePathForComparison(candidate.absolutePath)
    const explicitlyReviewed = candidate.contentRating === 'unknown' && request.confirmedGeneralPaths?.has(normPath)
    if (candidate.contentRating !== undefined && candidate.contentRating !== 'general' && !explicitlyReviewed) {
      items.push({ absolutePath: candidate.absolutePath, status: 'skipped', reason: 'sourceReviewRequired' })
      continue
    }
    const targetPageId = resolveSmartImportTargetPageId(candidate, request.mode, request.pageId)
    if (targetPageId && existingPathSetsByPage.get(targetPageId)?.has(normPath)) {
      items.push({ absolutePath: candidate.absolutePath, status: 'duplicate', reason: 'duplicateInDB' })
      continue
    }
    if (seenPaths.has(normPath)) {
      items.push({ absolutePath: candidate.absolutePath, status: 'skipped', reason: 'duplicateInBatch' })
      continue
    }

    const candidateType = request.mode === 'page'
      ? request.pageResourceType
      : (candidate as ImportCandidate & { classifiedResourceType?: string }).classifiedResourceType
    const identity = canonicalSmartImportIdentity(candidateType)
    const descriptor = request.mode === 'page'
      ? (request.pageResourceType
          ? deps.resourceClassMap[request.pageResourceType] || (identity ? descriptorForSmartIdentity(identity, deps.resourceClassMap) : undefined)
          : undefined)
      : identity ? descriptorForSmartIdentity(identity, deps.resourceClassMap) : undefined
    const resolvedIdentity = descriptor ? canonicalSmartImportIdentity(descriptor.resourceTypeValue) : null

    if (!descriptor || !identity || !resolvedIdentity || resolvedIdentity !== identity ||
        (!unrestricted && !allowed.has(identity)) || !candidateMatchesDescriptor(candidate, descriptor)) {
      items.push({ absolutePath: candidate.absolutePath, status: 'skipped', reason: 'typeMismatch' })
      continue
    }

    if (!targetPageId) {
      items.push({ absolutePath: candidate.absolutePath, status: 'skipped', reason: 'typeMismatch' })
      continue
    }

    let resource: any
    try {
      resource = createResourceFromCandidate(candidate, descriptor, normalizedTags)
      if (request.targetFolderId) setModelField(resource, 'parentFolderId', request.targetFolderId)
    } catch (error: any) {
      items.push({ absolutePath: candidate.absolutePath, status: 'failed', reason: `createResourceFailed: ${error?.message || 'unknown'}` })
      continue
    }

    seenPaths.add(normPath)
    resources.push(resource)
    resourceIdentities.push(identity)
    resourceCandidates.push(candidate)
    const resourceId = resource.id?.value ?? resource.id
    items.push({
      absolutePath: candidate.absolutePath,
      status: 'success',
      resourceName: extractResourceName(candidate),
      pageId: targetPageId,
      resourceType: descriptor.resourceTypeValue,
      ...(resourceId == null ? {} : { resourceId: String(resourceId) }),
    })
    entries.push({
      pageId: targetPageId,
      resourceType: descriptor.resourceTypeValue,
      resource: {},
      ...(explicitlyReviewed ? { contentRating: 'general' as const } : {}),
    })
  }

  if (deps.chooseMangaCover && resources.length > 0) {
    const mangaJobs = resourceIdentities
      .map((identity, index) => identity === 'manga' ? index : -1)
      .filter(index => index >= 0)
    let next = 0
    const workers = Array.from({ length: Math.min(3, mangaJobs.length) }, async () => {
      while (next < mangaJobs.length) {
        const index = mangaJobs[next++]
        const resource = resources[index]
        const candidate = resourceCandidates[index]
        if (candidate.contentRating === 'unknown') continue
        try {
          const cover = await deps.chooseMangaCover(candidate.absolutePath)
          if (cover) setModelField(resource, 'coverPath', cover)
        } catch { /* cover discovery remains optional */ }
      }
    })
    await Promise.all(workers)
  }

  if (deps.isElectron && resources.length > 0 && deps.createStorageBindingsBatch) {
    try {
      const result = await deps.createStorageBindingsBatch(resources.map((resource) => {
        const path = resource.resourcePath?.value ?? resource.resourcePath
        return typeof path === 'string' ? path : ''
      }))
      const bindings = result?.success ? result.data?.results : undefined
      if (Array.isArray(bindings)) {
        resources.forEach((resource, index) => applyBinding(resource, bindings[index]))
      }
    } catch (error) {
      console.warn('[BatchImportService] StorageBinding 批量创建失败:', error)
    }
  } else if (deps.isElectron && deps.createStorageBinding && resources.length > 0) {
    // Old bridges remain supported, but this path is still one-time per import.
    for (const resource of resources) {
      try {
        const path = resource.resourcePath?.value ?? resource.resourcePath
        if (typeof path === 'string') applyBinding(resource, await deps.createStorageBinding(path))
      } catch { /* a binding failure does not discard a successfully imported resource */ }
    }
  }

  // Rebuild payloads after optional cover and binding fields have been applied.
  for (let index = 0; index < entries.length; index += 1) {
    entries[index].resource = resources[index].getSaveData?.() || resources[index]
  }

  if (entries.length > 0) {
    try {
      const saved = await deps.persistBatchResources(entries)
      if (!saved?.ok || saved.count !== entries.length) {
        const reason = saved?.code || 'DATABASE_ERROR'
        for (const item of items) {
          if (item.status === 'success') {
            item.status = 'failed'
            item.reason = `saveFailed: ${reason}`
            delete item.resourceId
          }
        }
      }
    } catch {
      for (const item of items) {
        if (item.status === 'success') {
          item.status = 'failed'
          item.reason = 'saveFailed: DATABASE_ERROR'
          delete item.resourceId
        }
      }
    }
  }

  return {
    total: request.candidates.length,
    succeeded: items.filter(item => item.status === 'success').length,
    duplicate: items.filter(item => item.status === 'duplicate').length,
    skipped: items.filter(item => item.status === 'skipped').length,
    failed: items.filter(item => item.status === 'failed').length,
    items,
  }
}

/** Convert the native atomic package result to the dialog's ordinary summary shape. */
export function summarizeSmartPackageCommit(
  data: SmartPackageCommitSuccessData,
  sourceCandidatesById: ReadonlyMap<string, ImportCandidate>,
  duplicateCandidates: ImportCandidate[] = [],
  restrictedCandidates: ImportCandidate[] = [],
): BatchImportSummary {
  const resourceItems: BatchImportItemResult[] = data.resourceResults.map(item => {
    const source = item.candidateIds
      .map(candidateId => sourceCandidatesById.get(candidateId))
      .find((candidate): candidate is ImportCandidate => Boolean(candidate))
    return {
      absolutePath: source?.absolutePath || source?.relativePath || item.resourceName,
      status: item.reused ? 'duplicate' : 'success',
      resourceName: item.resourceName,
      resourceId: item.resourceId,
      resourceType: item.resourceType,
      pageId: SMART_IDENTITY_PAGE[canonicalSmartImportIdentity(item.resourceType) ?? ''],
      ...(item.reused ? { reason: 'duplicateInDB' } : {}),
    }
  })
  const duplicateItems: BatchImportItemResult[] = duplicateCandidates.map(candidate => ({
    absolutePath: candidate.absolutePath, status: 'duplicate', reason: 'duplicateInDB',
  }))
  const restrictedItems: BatchImportItemResult[] = restrictedCandidates.map(candidate => ({
    absolutePath: candidate.absolutePath, status: 'skipped', reason: 'typeMismatch',
  }))
  const nativeSkippedItems: BatchImportItemResult[] = (data.skippedCandidateResults || []).flatMap(result => {
    const candidate = result.candidateIds.map(candidateId => sourceCandidatesById.get(candidateId))
      .find((item): item is ImportCandidate => Boolean(item))
    if (!candidate) return []
    return [{ absolutePath: candidate.absolutePath, status: 'skipped', reason: 'typeMismatch' }]
  })
  return {
    total: data.resourceCount + duplicateCandidates.length + restrictedCandidates.length + nativeSkippedItems.length,
    succeeded: data.createdResourceCount,
    duplicate: data.reusedResourceCount + duplicateCandidates.length,
    skipped: restrictedCandidates.length + nativeSkippedItems.length,
    failed: 0,
    items: [
      ...resourceItems,
      ...duplicateItems,
      ...restrictedItems,
      ...nativeSkippedItems,
    ],
    categoryLinkResult: data.categoryLinkResult,
    groupIds: [...data.groupIds],
  }
}

// ============================================================================
// 路径工具（不在渲染进程拼路径，仅用于比较）
// ============================================================================

const WIN_PATH_SEP = /[\\/]/g

/**
 * 规范化路径用于比较：
 * - 转为小写
 * - 统一使用正斜杠
 * - 去除末尾分隔符
 */
export function normalizePathForComparison(p: string): string {
  return p.replace(WIN_PATH_SEP, '/').toLowerCase().replace(/\/$/, '')
}

/**
 * 从规范化绝对路径集中检测指定路径是否存在。
 * 空字符串和 null/undefined 一律返回 false。
 */
export function isPathInSet(normalizedPath: string, set: Set<string>): boolean {
  if (!normalizedPath) return false
  return set.has(normalizedPath)
}

// ============================================================================
// 标签规范化
// ============================================================================

/**
 * 规范化标签数组：trim、去除空值、稳定去重（保持首次出现顺序）。
 */
export function normalizeTags(rawTags: string[]): string[] {
  if (!Array.isArray(rawTags)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const tag of rawTags) {
    if (typeof tag !== 'string') continue
    const trimmed = tag.trim()
    if (trimmed === '') continue
    if (seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

// ============================================================================
// 重复检测
// ============================================================================

/**
 * 从已有资源列表中提取规范化路径集合。
 * 通过 getter 动态读取，始终获取当前最新的 items。
 */
export function buildExistingPathSet(getExistingItems: () => ExistingResourcePathLike[]): Set<string> {
  const set = new Set<string>()
  const existingItems = getExistingItems()
  for (const item of existingItems) {
    try {
      const rp = item?.resourcePath
      if (typeof rp === 'string') {
        if (rp.trim() !== '') set.add(normalizePathForComparison(rp))
      } else if (rp && typeof rp === 'object' && 'value' in rp) {
        const v = rp.value
        if (typeof v === 'string' && v.trim() !== '') set.add(normalizePathForComparison(v))
      }
    } catch {
      // 跳过无法读取路径的资源
    }
  }
  return set
}

// ============================================================================
// 资源创建
// ============================================================================

/**
 * 从候选名称提取资源名称。
 * 文件：去除扩展名，替换分隔符为空格。
 * 文件夹：直接使用文件夹名。
 */
export function extractResourceName(candidate: ImportCandidate): string {
  const raw = candidate.name
  if (!raw) return '未命名资源'
  if (candidate.kind === 'folder') return raw
  const lastDot = raw.lastIndexOf('.')
  const base = lastDot > 0 ? raw.substring(0, lastDot) : raw
  const cleaned = base.replace(/[-_\s]+/g, ' ').trim()
  if (!cleaned) return base
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}

/**
 * 从 ImportCandidate 创建资源实例（不持久化）。
 * candidate.absolutePath 原样进入 resourcePath，不做手工拼接。
 * resourceType 始终来自 descriptor.resourceTypeValue（页面类型），
 * candidate.suggestedResourceType 仅用于展示/排序，不进入资源模型。
 */
export function createResourceFromCandidate(
  candidate: ImportCandidate,
  descriptor: ResourceClassDescriptor,
  tags: string[],
): any {
  const ResourceClass = descriptor.resourceClass
  const now = new Date().toISOString()
  const id = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`

  const resourceData: Record<string, unknown> = {
    id,
    resourceType: descriptor.resourceTypeValue,
    name: extractResourceName(candidate),
    description: '',
    tags: [...tags],
    resourcePath: candidate.absolutePath,
    coverPath: '',
    folderSize: 0,
    addedDate: now,
    rating: 0,
    comment: '',
    isFavorite: false,
    storageBinding: null,
  }

  if (ResourceClass.name === 'Game') {
    resourceData.nickname = ''
    resourceData.nameZh = ''
    resourceData.nameEn = ''
    resourceData.nameJa = ''
    resourceData.developers = [] as string[]
    resourceData.publisher = ''
    resourceData.engine = ''
    resourceData.playTime = 0
    resourceData.playCount = 0
    resourceData.visitedSessions = [] as string[]
  } else if (ResourceClass.name === 'Software') {
    resourceData.nickname = ''
    resourceData.developer = ''
    resourceData.playTime = 0
    resourceData.playCount = 0
    resourceData.visitedSessions = [] as string[]
  } else if (ResourceClass.name === 'Manga' || ResourceClass.name === 'SingleImage') {
    resourceData.author = ''
    resourceData.pagesCount = 0
    resourceData.visitedSessions = [] as string[]
  } else if (ResourceClass.name === 'Video') {
    resourceData.series = ''
    resourceData.actors = [] as string[]
    resourceData.thumbnail = ''
    resourceData.duration = 0
    resourceData.visitedSessions = [] as string[]
  } else if (ResourceClass.name === 'Novel') {
    resourceData.author = ''
    resourceData.genre = ''
    resourceData.publishYear = ''
    resourceData.visitedSessions = [] as string[]
  } else if (ResourceClass.name === 'Audio') {
    resourceData.artist = ''
    resourceData.actors = [] as string[]
    resourceData.duration = 0
    resourceData.visitedSessions = [] as string[]
  } else if (ResourceClass.name === 'Website') {
    resourceData.visitedSessions = [] as string[]
  } else if (ResourceClass.name === 'VideoFolder') {
    resourceData.series = ''
    resourceData.actors = [] as string[]
    resourceData.voiceActors = [] as string[]
    resourceData.productionTeam = ''
    resourceData.thumbnail = ''
    resourceData.visitedSessions = [] as string[]
  } else {
    resourceData.category = ''
    resourceData.visitedSessions = [] as string[]
  }

  try {
    return ResourceClass.fromJSON(resourceData)
  } catch (err) {
    console.error('[BatchImportService] fromJSON 失败:', err, resourceData)
    throw err
  }
}

function applyBinding(resource: any, bindingResult: {
  success: boolean
  data?: { binding: StorageBinding }
} | null | undefined): void {
  if (!bindingResult?.success || !bindingResult.data?.binding) return
  if (
    resource.storageBinding &&
    typeof resource.storageBinding === 'object' &&
    'value' in resource.storageBinding
  ) {
    resource.storageBinding.value = bindingResult.data.binding
  } else {
    resource.storageBinding = bindingResult.data.binding
  }
}

// ============================================================================
// 主入口
// ============================================================================

/**
 * 执行批量导入。
 *
 * 修正 Issue 1: 使用 deps.getExistingItems() 动态读取当前 Ref 值，
 * 确保插入/回滚操作的是同一个数组实例。
 *
 * @returns BatchImportSummary
 */
export async function executeBatchImport(
  request: BatchImportRequest,
  deps: BatchImportDependencies,
  saveData: () => Promise<void>,
): Promise<BatchImportSummary> {
  // ---- 第一步：规范化标签 ----
  const normalizedTags = normalizeTags(request.commonTags)

  // ---- 第二步：构建已有路径集合（通过 getter 动态读取） ----
  const existingPathSet = buildExistingPathSet(deps.getExistingItems)

  // ---- 第三步：逐候选处理 ----
  const batchPathSet = new Set<string>()
  const items: BatchImportItemResult[] = []
  const resourcesToAdd: any[] = []
  const resourcesNeedingBindings: Array<{ absolutePath: string; resource: any }> = []

  for (const requestCandidate of request.candidates) {
    const candidate: ImportCandidate = requestCandidate
    if (candidate.contentRating !== undefined && candidate.contentRating !== 'general') {
      items.push({ absolutePath: candidate.absolutePath, status: 'skipped', reason: 'sourceReviewRequired' })
      continue
    }
    const normPath = normalizePathForComparison(candidate.absolutePath)

    // 3a. 数据库重复检测
    if (isPathInSet(normPath, existingPathSet)) {
      items.push({
        absolutePath: candidate.absolutePath,
        status: 'duplicate',
        reason: 'duplicateInDB',
      })
      continue
    }

    // 3b. 批次内部重复检测
    if (isPathInSet(normPath, batchPathSet)) {
      items.push({
        absolutePath: candidate.absolutePath,
        status: 'skipped',
        reason: 'duplicateInBatch',
      })
      continue
    }

    // 3c. 匹配 ResourceClass（仅使用 pageResourceType，不使用 suggestedResourceType）
    const descriptor = deps.resourceClassMap[request.pageResourceType]
    if (!descriptor) {
      items.push({
        absolutePath: candidate.absolutePath,
        status: 'skipped',
        reason: 'typeMismatch',
      })
      continue
    }

    // 验证扩展名（文件夹+<folder> 或 文件扩展名匹配 或 通配符*）
    const accepted = descriptor.resourceClass?.acceptedExtensions || []
    const extOk =
      candidate.kind === 'folder'
        ? accepted.includes('<folder>')
        : accepted.includes('*') ||
          accepted.some((e: string) => e.toLowerCase() === candidate.extension.toLowerCase())
    if (!extOk) {
      items.push({
        absolutePath: candidate.absolutePath,
        status: 'skipped',
        reason: 'typeMismatch',
      })
      continue
    }

    // 3d. 创建资源
    let resource: any
    try {
      resource = createResourceFromCandidate(candidate, descriptor, normalizedTags)
    } catch (err: any) {
      items.push({
        absolutePath: candidate.absolutePath,
        status: 'failed',
        reason: `createResourceFailed: ${err?.message || 'unknown'}`,
      })
      continue
    }

    // 记录到批次集合
    batchPathSet.add(normPath)
    // 3f. 设置 parentFolderId（第21阶段 Round 3 v3：恢复文件夹归属）
    if (request.targetFolderId) {
      try {
        if (resource.parentFolderId && typeof resource.parentFolderId === 'object' && 'value' in resource.parentFolderId) {
          resource.parentFolderId.value = request.targetFolderId
        } else {
          resource.parentFolderId = request.targetFolderId
        }
      } catch {
        // parentFolderId 写入失败不中断导入
      }
    }

    resourcesToAdd.push(resource)

    // 从创建的资源中提取 resourceId
    const resourceId = resource.id?.value ?? resource.id
    const itemResult: BatchImportItemResult = {
      absolutePath: candidate.absolutePath,
      status: 'success',
      resourceName: extractResourceName(candidate),
    }
    if (resourceId != null) {
      itemResult.resourceId = String(resourceId)
    }
    items.push(itemResult)
    resourcesNeedingBindings.push({ absolutePath: candidate.absolutePath, resource })
  }

  // Create bindings only for entities that survived duplicate/type checks and
  // were successfully constructed. The batch API returns one aligned result
  // per path; a binding failure remains nonfatal as it was for the old API.
  if (deps.isElectron && resourcesNeedingBindings.length > 0) {
    if (deps.createStorageBindingsBatch) {
      try {
        const batchResult = await deps.createStorageBindingsBatch(
          resourcesNeedingBindings.map(entry => entry.absolutePath),
        )
        const bindingResults = batchResult?.success ? batchResult.data?.results : undefined
        if (Array.isArray(bindingResults)) {
          for (let index = 0; index < resourcesNeedingBindings.length; index += 1) {
            const bindingResult = bindingResults[index]
            applyBinding(resourcesNeedingBindings[index].resource, bindingResult)
          }
        }
      } catch (err) {
        console.warn('[BatchImportService] StorageBinding 批量创建失败:', err)
      }
    } else if (deps.createStorageBinding) {
      // Compatibility with older preload/callers that expose only the single API.
      for (const entry of resourcesNeedingBindings) {
        try {
          const bindingResult = await deps.createStorageBinding(entry.absolutePath)
          applyBinding(entry.resource, bindingResult)
        } catch (err) {
          console.warn('[BatchImportService] StorageBinding 创建失败:', entry.absolutePath, err)
        }
      }
    }
  }

  // ---- 第四步：整批保存 ----
  if (resourcesToAdd.length > 0) {
    // 通过 getter 获取当前数组引用，向其添加资源
    const currentItems = deps.getExistingItems()
    for (const resource of resourcesToAdd) {
      currentItems.push(resource)
    }

    // 整批持久化（只调用一次）
    try {
      await saveData()
    } catch (err: any) {
      // ---- 第五步：保存失败回滚 ----
      // 从同一数组引用中精确移除本次插入的资源
      const rollbackItems = deps.getExistingItems()
      for (const resource of resourcesToAdd) {
        const idx = rollbackItems.indexOf(resource)
        if (idx > -1) {
          rollbackItems.splice(idx, 1)
        }
      }
      // 将所有 success 改为 failed，并清除 resourceId
      for (const item of items) {
        if (item.status === 'success') {
          item.status = 'failed'
          item.reason = `saveFailed: ${err?.message || 'unknown'}`
          delete item.resourceId
        }
      }
    }
  }

  // ---- 构建摘要 ----
  const summary: BatchImportSummary = {
    total: request.candidates.length,
    succeeded: items.filter((i) => i.status === 'success').length,
    duplicate: items.filter((i) => i.status === 'duplicate').length,
    skipped: items.filter((i) => i.status === 'skipped').length,
    failed: items.filter((i) => i.status === 'failed').length,
    items,
  }

  return summary
}

// ============================================================================
// 扫描策略映射（从 ResourceClass 读取 acceptedExtensions）
// ============================================================================

export function getScanStrategy(
  resourceClass: any,
  resourceTypeName: string,
): { strategy: 'all-files' | 'folders-as-resources' | 'launcher-candidates'; extensions: string[] } {
  const extensions: string[] = (resourceClass?.acceptedExtensions || []).slice()

  if (extensions.includes('<folder>') && extensions.every((e: string) => e === '<folder>')) {
    return { strategy: 'folders-as-resources', extensions }
  }

  if (resourceTypeName === 'Game' || resourceTypeName === 'Software') {
    return { strategy: 'launcher-candidates', extensions }
  }

  return { strategy: 'all-files', extensions }
}

// ============================================================================
// 23B-02 — 候选分类与冲突预检测（只读；不改变 executeBatchImport 写入/回滚语义）
// ============================================================================

/** 单候选分类结果码。 */
export type ImportCandidateClassificationCode =
  | 'importable'
  | 'type_mismatch'
  | 'unresolved'

export interface ImportCandidateClassification {
  code: ImportCandidateClassificationCode
  message: string
}

/**
 * 基于真实 ResourceClass 的 acceptedExtensions 分类单个导入候选。
 * - 扩展名不匹配 → type_mismatch；
 * - 扫描器的类型建议不参与准入：目标页 acceptedExtensions 是权威契约；
 * - 其余 → importable。
 */
export function classifyImportCandidate(
  candidate: ImportCandidate,
  descriptor: ResourceClassDescriptor | undefined,
): ImportCandidateClassification {
  const accepted: string[] = (descriptor?.resourceClass?.acceptedExtensions as string[]) || []
  const extOk =
    candidate.kind === 'folder'
      ? accepted.includes('<folder>')
      : accepted.includes('*') ||
        accepted.some((e: string) => e.toLowerCase() === candidate.extension.toLowerCase())
  if (!extOk) {
    return { code: 'type_mismatch', message: '文件类型与当前页面类型不匹配' }
  }
  return { code: 'importable', message: '可导入' }
}

/** 冲突信息码（含重复）。 */
export type ImportConflictCode =
  | 'importable'
  | 'type_mismatch'
  | 'unresolved'
  | 'duplicateInDB'
  | 'duplicateInBatch'

export interface ImportConflictInfo {
  absolutePath: string
  code: ImportConflictCode
  message: string
}

/**
 * 只读预检测：对整批候选做分类 + 数据库重复 + 批次内重复判定。
 * 不访问真实 SaveData（existingItems 由调用方注入；缺省则只做分类与批次内重复）。
 */
export function preflightImportConflicts(
  candidates: ImportCandidate[],
  descriptor: ResourceClassDescriptor | undefined,
  getExistingItems?: () => ExistingResourcePathLike[],
): ImportConflictInfo[] {
  const existing = getExistingItems ? buildExistingPathSet(getExistingItems) : new Set<string>()
  const seen = new Set<string>()
  const out: ImportConflictInfo[] = []
  for (const c of candidates || []) {
    const cls = classifyImportCandidate(c, descriptor)
    if (cls.code !== 'importable') {
      out.push({ absolutePath: c.absolutePath, code: cls.code, message: cls.message })
      continue
    }
    const np = normalizePathForComparison(c.absolutePath)
    if (existing.has(np)) {
      out.push({ absolutePath: c.absolutePath, code: 'duplicateInDB', message: '已存在于数据库中' })
      continue
    }
    if (seen.has(np)) {
      out.push({ absolutePath: c.absolutePath, code: 'duplicateInBatch', message: '批次内重复' })
      continue
    }
    seen.add(np)
    out.push({ absolutePath: c.absolutePath, code: 'importable', message: '可导入' })
  }
  return out
}
