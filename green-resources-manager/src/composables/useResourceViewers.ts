import { readImageResourceEntries, resolveImageResourceEntry } from '../utils/imageResourceEntries'
/**
 * Round 22C9 — 详情预览请求边界（useResourceViewers）。
 *
 * GenericResourceView 中详情预览异步加载的唯一请求边界。本 composable 收敛：
 *   - 全部真实加载分支：Image/Manga 自身图片目录、CBZ/ZIP archive 图片列表、
 *     游戏截图目录、Anime folderVideos、图片预览设置加载。
 *   - detailPages 的提交（唯一写入方；ref 本体由 GRV 创建并注入，与 C6 items 同一模式）。
 *   - pending/loading/error 收敛。
 *   - pagesCount / folderVideos / videoCount 资源字段回写（统一身份门禁）。
 *
 * 并发语义（generation / current identity / dispose）：
 *   1. 每次开始新的详情预览请求都产生新的 generation。
 *   2. 任何异步结果提交前必须同时通过：未 dispose；详情仍打开（isOpen）；
 *      generation 仍是当前 generation；当前 selectedItem 的权威身份与请求资源一致。
 *   3. A pending 时选择 B：A 晚到结果不得覆盖 detailPages，不得回写 A/B 资源字段。
 *   4. close 后晚到：不重新填充 detailPages，不改资源字段。
 *   5. dispose（组件卸载）后晚到：无任何 UI 或资源字段写入。
 *   6. 同一资源关闭后重新打开：旧 generation 不得覆盖新 generation。
 *   7. 仅当前有效请求成功时，才把 pagesCount/folderVideos/videoCount 写入当前资源
 *      及 items 中同一权威身份的实例。
 *   8. 当前有效请求失败按既有行为收敛（图片：detailPages 保持清空 + 日志；
 *      Anime：folderVideos=[]）；过期请求失败不写旧 A、不清当前 B 的数据。
 *
 * 身份规则：使用项目现有权威资源身份（与 executeGuardedResourceAction.getResourceKey
 * 同一规则）：BaseResources.extractPrimitiveValue 提取 id 与 resourceType，键为
 * `${type}:${id}`；id 缺失时不参与 items 身份匹配（避免错误命中）。
 *
 * 边界：不迁移阅读器会话与播放器状态、推荐、媒体组对话框或存储绑定/动作守卫；
 * 不关闭 workspace right；不复制任何 Electron 路径解析或存储绑定职责。
 */
import { ref, watch, type Ref } from 'vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import type { FolderVideo, VideoFolder } from '../types/video'

/** 最小 Electron API（生产 window.electronAPI 的结构子集；测试为 typed mock）。 */
export interface PreviewElectronApi {
  listImageFiles: (dirPath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>
  listImageFilesInArchive?: (archivePath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>
  listFiles?: (dirPath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>
}

export interface ResourceViewerDeps {
  /** C8 controller 的当前选中资源（loader 只读消费，不拥有选择状态）。 */
  selectedItem: Ref<unknown | null>
  /** C8 controller 的详情开关（loader 只读消费）。 */
  isOpen: Ref<boolean>
  /** 页面资源类型读取器（Anime 判定；生产为 GRV resourceType computed）。 */
  resourceType: () => string
  /** 当前页面 items（按权威身份查找同身份实例回写；不写入 items 结构）。 */
  items: Ref<unknown[]>
  /** 详情预览图片列表（唯一提交目标；本 composable 是唯一写入方）。 */
  detailPages: Ref<string[]>
  /** Electron API（生产 window.electronAPI；测试为 typed mock）。 */
  electronApi?: PreviewElectronApi
  /** Electron 环境标志读取（生产 GRV isElectronEnvironment ref）。 */
  isElectronEnvironment: () => boolean
  /** 图片预览设置加载（生产 useImagePages.loadImageSettings）。 */
  loadImageSettings: () => Promise<void>
  /** 分页重置（生产 useImagePages.resetPagination）。 */
  resetPagination: () => void
  /** 分页更新（生产 useImagePages.updateTotalPages）。 */
  updateTotalPages: () => void
  /** 游戏截图目录解析（生产 getGameScreenshotFolderPath）。 */
  getGameScreenshotFolderPath: (gameId: string, gameName: string, isElectronEnvironment: boolean) => Promise<string>
  /** Anime folderVideos 扫描（生产 useVideoFolder.getFolderVideos）。 */
  getFolderVideos: (folder: VideoFolder, refresh?: boolean) => Promise<FolderVideo[]>
}

export interface ResourceViewerController {
  ownsCanonicalImagePreview: (item: unknown) => boolean
  /** 详情预览图片列表（唯一提交目标；模板与 useImageCache 只读消费）。 */
  detailPages: Ref<string[]>
  /** 是否有进行中的详情预览请求。 */
  isLoading: Ref<boolean>
  /** 当前有效请求的错误收敛信息（新请求/关闭时清空；过期请求不触碰）。 */
  error: Ref<string | null>
  /** 卸载清理：作废所有 pending 请求并停止 watcher；之后晚到结果无任何写入。 */
  dispose: () => void
}

/** 类型收窄：可索引记录（不使用类型逃逸断言或虚假 interface）。
 *  含 function：资源实例的 constructor（类）通过静态 detailPanelConfig 提供
 *  previewArea，与既有 watcher 的 selectedItem.constructor.detailPanelConfig 同一规则。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
}

/** 使用项目权威提取规则（BaseResources.extractPrimitiveValue）读取字段原始值。 */
function extractPrimitive(item: unknown, key: string): unknown {
  if (!isRecord(item)) return undefined
  return BaseResources.extractPrimitiveValue(item[key])
}

function toOptionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return typeof value === 'string' ? value : String(value)
}

/**
 * 权威资源身份键（与 executeGuardedResourceAction.getResourceKey 同一规则）：
 * `${resourceType}:${id}`。id 缺失返回 null（不参与 items 身份匹配）。
 */
function identityKey(item: unknown): string | null {
  if (!isRecord(item)) return null
  const id = BaseResources.extractPrimitiveValue(item['id'])
  if (id === undefined || id === null || id === '') return null
  const type = BaseResources.extractPrimitiveValue(item['resourceType'])
  const typeStr = type === undefined || type === null ? '' : String(type)
  return typeStr + ':' + String(id)
}

/** 与既有 watcher 同一规则：selectedItem.constructor.detailPanelConfig.previewArea。 */
function previewAreaOf(item: unknown): string | undefined {
  if (!isRecord(item)) return undefined
  const ctor = item['constructor']
  if (!isRecord(ctor)) return undefined
  const config = ctor['detailPanelConfig']
  if (!isRecord(config)) return undefined
  const area = config['previewArea']
  return typeof area === 'string' ? area : undefined
}

/** 目录扫描会按单集路径复用已保存的封面。 */
function buildVideoFolder(item: unknown, folderPath: string): VideoFolder {
  return {
    id: toOptionalString(extractPrimitive(item, 'id')) ?? '',
    name: toOptionalString(extractPrimitive(item, 'name')) ?? '',
    folderPath,
    resourceType: toOptionalString(extractPrimitive(item, 'resourceType')),
    folderVideos: extractPrimitive(item, 'folderVideos') as FolderVideo[] | undefined,
  }
}

export function useResourceViewers(deps: ResourceViewerDeps): ResourceViewerController {
  const { selectedItem, isOpen, resourceType, items, detailPages, electronApi, isElectronEnvironment } = deps

  /** 详情预览请求代次：每次开始新请求递增；close 分支递增以作废 pending。 */
  let generation = 0
  /** 当前请求发起时捕获的权威资源身份；close/dispose 后置 null。 */
  let currentRequestIdentity: string | null = null
  let disposed = false

  const isLoading = ref(false)
  const error = ref<string | null>(null)

  /**
   * 提交门禁（需求 2）：未 dispose、详情仍打开、generation 仍当前、
   * 当前 selectedItem 的权威身份与请求资源一致。
   */
  function isCurrentRequest(gen: number): boolean {
    if (disposed) return false
    if (gen !== generation) return false
    if (!isOpen.value) return false
    if (currentRequestIdentity === null) return false
    if (!selectedItem.value) return false
    return identityKey(selectedItem.value) === currentRequestIdentity
  }

  /** 在 items 中查找与 item 同一权威身份的实例（不含 item 本身）。 */
  function findSameIdentity(item: unknown): unknown {
    const key = identityKey(item)
    if (key === null) return undefined
    for (const candidate of items.value) {
      if (candidate === item) continue
      if (identityKey(candidate) === key) return candidate
    }
    return undefined
  }

  /** folderVideos/videoCount 写入当前资源（保持既有 plain 赋值形态）。 */
  function writeFolderVideos(item: unknown, videos: FolderVideo[]): void {
    if (!isRecord(item)) return
    item['folderVideos'] = videos
    item['videoCount'] = videos.length
  }

  /** pagesCount 回写（保持既有条件：ResourceField 对象写 .value；否则已定义时写普通值）。 */
  function writePagesCount(item: unknown, count: number): void {
    if (!isRecord(item)) return
    const pagesCount = item['pagesCount']
    if (pagesCount !== null && typeof pagesCount === 'object' && 'value' in pagesCount) {
      pagesCount['value'] = count
    } else if (pagesCount !== undefined) {
      item['pagesCount'] = count
    }
  }

  /**
   * 分支 4：Anime folderVideos（页面资源类型 Anime；与既有 watcher 相同判定）。
   * 成功：folderVideos/videoCount 写当前资源及 items 中同身份实例；
   * 失败：仅当前有效请求执行既有收敛（folderVideos=[]）。
   */
  async function loadAnimeFolderVideos(item: unknown, gen: number): Promise<void> {
    if (!isRecord(item)) return
    const folderPathValue = extractPrimitive(item, 'resourcePath') ?? extractPrimitive(item, 'folderPath')
    if (!folderPathValue) return
    const folder = buildVideoFolder(item, typeof folderPathValue === 'string' ? folderPathValue : String(folderPathValue))
    try {
      const videos = await deps.getFolderVideos(folder, true)
      if (!isCurrentRequest(gen) || (extractPrimitive(item, 'resourcePath') ?? extractPrimitive(item, 'folderPath')) !== folderPathValue) return
      writeFolderVideos(item, videos)
      const same = findSameIdentity(item)
      if (same !== undefined) writeFolderVideos(same, videos)
    } catch (loadError) {
      if (!isCurrentRequest(gen)) return
      console.error('[useResourceViewers] 加载番剧视频列表失败:', loadError)
      error.value = '加载番剧视频列表失败'
      item['folderVideos'] = []
    }
  }

  /**
   * 分支 1/2/3 + 5：Image/Manga 自身图片目录、CBZ/ZIP archive、
   * 游戏截图目录、图片预览设置加载。每个 await 恢复后校验门禁；
   * 当前有效请求成功才提交 detailPages/更新分页/回写 pagesCount。
   */
  let canonicalImagePreviewOwner: unknown = null

  function ownsCanonicalImagePreview(item: unknown): boolean {
    return item != null && item === canonicalImagePreviewOwner && item === selectedItem.value &&
      isOpen.value && !isLoading.value && detailPages.value.length > 0
  }

  async function loadImagePreview(item: unknown, previewArea: string, gen: number): Promise<void> {
    // 与既有行为一致：请求开始时先清空预览并重置分页
    detailPages.value = []
    deps.resetPagination()
    try {
      try {
        await deps.loadImageSettings()
      } catch (settingsError) {
        console.warn('[useResourceViewers] 加载图片设置失败:', settingsError)
      }
      if (!isCurrentRequest(gen)) return

      let files: string[] = []
      if (isElectronEnvironment() && electronApi) {
        if (previewArea === 'useSelfFolder') {
          const resourcePathValue = extractPrimitive(item, 'resourcePath')
          if (resourcePathValue) {
            const resourcePath = String(resourcePathValue)
            const listing = await readImageResourceEntries(electronApi, resourcePath)
            if (!isCurrentRequest(gen)) return
            if (listing) {
              files = listing.entries.map(entry => resolveImageResourceEntry(resourcePath, entry, listing.archive))
            }
          }
        } else if (previewArea === 'useScreenshotFolder' && electronApi.listImageFiles) {
          const gameId = extractPrimitive(item, 'id')
          const gameName = extractPrimitive(item, 'name')
          if (gameId !== undefined && gameId !== null && gameId !== '') {
            const screenshotFolderPath = await deps.getGameScreenshotFolderPath(
              String(gameId),
              gameName === undefined || gameName === null ? '' : String(gameName),
              isElectronEnvironment(),
            )
            if (!isCurrentRequest(gen)) return
            const resp = await electronApi.listImageFiles(screenshotFolderPath)
            if (!isCurrentRequest(gen)) return
            if (resp.success) files = resp.files || []
          }
        }
      }
      if (!isCurrentRequest(gen)) return
      canonicalImagePreviewOwner = previewArea === 'useSelfFolder' && files.length ? item : null
      detailPages.value = files
      deps.updateTotalPages()
      writePagesCount(item, files.length)
      const same = findSameIdentity(item)
      if (same !== undefined) writePagesCount(same, files.length)
    } catch (loadError) {
      if (!isCurrentRequest(gen)) return
      console.error('[useResourceViewers] 加载图片列表失败:', loadError)
      error.value = '加载图片列表失败'
    }
  }

  async function loadPreview(item: unknown, gen: number): Promise<void> {
    if (resourceType() === 'Anime') {
      await loadAnimeFolderVideos(item, gen)
    }
    const previewArea = previewAreaOf(item)
    if (previewArea === 'useSelfFolder' || previewArea === 'useScreenshotFolder') {
      await loadImagePreview(item, previewArea, gen)
    }
  }

  const stopWatch = watch(
    () => [isOpen.value, selectedItem.value],
    async (state) => {
      if (disposed) return
      canonicalImagePreviewOwner = null
      const open = state[0]
      const item = state[1]
      if (open && item !== null && item !== undefined) {
        const gen = ++generation
        currentRequestIdentity = identityKey(item)
        isLoading.value = true
        error.value = null
        try {
          await loadPreview(item, gen)
        } finally {
          // 只有最新有效请求才能结算 loading；旧请求/dispose 后不触碰 flags
          if (isCurrentRequest(gen)) isLoading.value = false
        }
      } else {
        // 关闭详情：作废所有 pending 请求并清空预览（保持既有 close 清空行为）
        generation += 1
        currentRequestIdentity = null
        isLoading.value = false
        error.value = null
        detailPages.value = []
      }
    },
    { immediate: false },
  )

  function dispose(): void {
    if (disposed) return
    disposed = true
    generation += 1
    currentRequestIdentity = null
    stopWatch()
    isLoading.value = false
    error.value = null
    detailPages.value = []
  }

  return { detailPages, isLoading, error, ownsCanonicalImagePreview, dispose }
}
