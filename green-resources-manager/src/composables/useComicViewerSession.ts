import { normalizeMediaResourceIdentity } from '../utils/mediaResourceIdentity'
import { createArchiveEntryUrl } from '../utils/archiveUrl'
/**
 * PLAN-030 — 漫画查看器会话状态唯一所有者（useComicViewerSession）。
 *
 * GenericResourceView 中漫画/图片查看器会话状态（currentAlbum / pages /
 * currentPageIndex / isOpen）的唯一收敛点。GRV 不再定义或分散写入这四份状态。
 *
 * 唯一所有权：
 *   - currentAlbum、pages、currentPageIndex、isOpen（showComicViewer 同一 ref）
 *   - 页面加载 generation
 *   - disposed 状态
 *   - 当前会话资源身份（权威身份键 `${type}:${id}`，与 executeGuardedResourceAction.getResourceKey 同一规则）
 *   - loadAlbumPages 的成功、空结果、失败与过期结果结算
 *   - close / dispose 生命周期
 *
 * 并发语义（generation / current identity / dispose）：
 *   1. 每次 loadAlbumPages 调用递增 generation；close/dispose 也递增以作废 pending。
 *   2. 任何异步结果写入 pages 前必须通过：未 dispose、generation 仍当前、
 *      当前 album 权威身份与请求资源一致（身份缺失时退化为 generation 门禁）。
 *   3. A 正在加载时打开 B：A 晚到返回 STALE，不写 pages、不改 currentPageIndex、
 *      不打开查看器、不触发 activity/save（handler 因 !ok 提前返回）。
 *   4. close 后晚到：不重新填充 pages、不重新打开查看器、不更新 activity。
 *   5. dispose（组件卸载）后晚到：不写任何会话状态。
 *   6. 同一资源关闭后重新打开：旧 generation 不覆盖新 generation。
 *   7. stale loadAlbumPages 返回 `{ ok:false, pageCount:0, code:'STALE' }`，
 *      使 ResourceActionHandlers 不会继续 updateViewInfo 或 showComicViewer。
 *   8. 不要求底层 Electron Promise 真正取消，只要求逻辑失效。
 *
 * 行为保持（与既有 GRV 实现一致）：
 *   - resolvedPath（StorageBinding 守卫传入）优先，仅用于本次 I/O；
 *     绝对禁止写回资源、数据库、模型或 canonicalPath。
 *   - 单图（jpg/jpeg/png/gif/bmp/webp/svg/ico/tiff/tif/heic/heif）作为单页专辑。
 *   - CBZ/ZIP 使用 listImageFilesInArchive，archive URL 格式
 *     `archive:///<normalized-path>#<encoded-entry>`；EMPTY_ARCHIVE/LOAD_FAILED 保持。
 *   - 普通目录使用 listImageFiles；EMPTY_DIR/LOAD_FAILED/API_NOT_AVAILABLE 保持。
 *   - close：始终关查看器、currentPageIndex=0、作废 pending；详情仍打开时保留
 *     album/pages，详情未打开时清空 album/pages；重复 close 幂等。
 *
 * 边界：不拥有详情预览（useResourceViewers）、详情选择（useDetailPanelState）、
 * 推荐、媒体组、其他阅读器/播放器、StorageBinding 解析或 workspace right。
 * 不复制任何路径解析或存储绑定职责。
 *
 * PLAN-031：会话事务边界（lease）。
 *   - loadAlbumPages 对每次请求签发 ComicViewerLease（绑定 generation 与权威身份）。
 *   - openViewer(true, lease) 与 isLeaseCurrent(lease) 覆盖“load 成功之后直至最终
 *     可见提交/activity 提交”的窗口：旧 A 在 B 接管、close 或 dispose 后不得打开/
 *     重开查看器，也不得产生错误 activity/save。
 *
 * PLAN-032：可见提交原子化与身份缺失拒绝。
 *   - resourceIdentityKey：id 或 resourceType 缺失、空字符串或纯空白一律返回 null
 *     （fail-closed；两个都缺类型但 id 相同的对象不得匹配，缺类型对象不得写入）。
 *   - ComicPagesResult 改为可辨识联合：ok:true 时 pageCount>0 且 lease 必填；
 *     ok:false 时携带明确 code，lease 按真实需要决定（NO_ALBUM/STALE 无）。
 *   - commitOpen(lease)：唯一可见提交点。在同一同步调用中验证未 disposed、
 *     generation 仍当前、完整权威身份（identity 非空且与当前 album 一致）、
 *     pages 非空且当前 album 存在，然后才把查看器置为可见并返回是否成功。
 *     任何不可撤销的 visitedSessions 修改 / saveData / 外层 activity 必须先经过
 *     成功的可见提交；提交失败返回 false，调用方不得继续持久化。
 *   - isLeaseCurrent：identity 缺失（null）一律失败，不再退化为 generation 门禁。
 */
import { ref, shallowRef, type Ref } from 'vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'

/** 最小 Electron API（生产 window.electronAPI 的结构子集；测试为 typed mock）。 */
export interface ComicViewerElectronApi {
  listImageFiles: (dirPath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>
  listImageFilesInArchive?: (archivePath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>
}

export interface ComicViewerSessionDeps {
  /** Electron API（生产 window.electronAPI；测试为 typed mock）。 */
  electronApi?: ComicViewerElectronApi
  /** Electron 环境标志读取（生产 GRV isElectronEnvironment ref）。 */
  isElectronEnvironment: () => boolean
  /** 详情是否仍打开（close 语义：详情打开时保留 album/pages）。 */
  isDetailOpen: () => boolean
  /** openFromPreview handoff 后的浏览 activity/save 回调（非致命；失败不破坏会话）。 */
  onViewActivity?: (album: unknown) => Promise<void> | void
}

/**
 * 会话事务 lease：绑定请求 generation 与权威资源身份（`${type}:${id}`）。
 * loadAlbumPages 成功后由 handler 传递到可见提交（commitOpen）与 updateViewInfo，
 * 覆盖“load 成功之后直至最终可见提交/activity 提交”的窗口。
 */
export interface ComicViewerLease {
  generation: number
  identity: string | null
}

/**
 * loadAlbumPages 结构化结果（与 ResourceActionHandlers 契约一致）。
 * PLAN-032：可辨识联合——ok:true 时 pageCount>0 且 lease 必填（成功必须能完成
 * 可见提交，禁止 fail-open）；ok:false 时携带明确 code，lease 按真实需要决定
 * （NO_ALBUM/STALE 不携带）。
 */
export interface ComicPagesSuccess {
  ok: true
  pageCount: number
  /** 本次请求的会话事务 lease。成功结果必填，缺失即 fail-closed（INVALID_COMIC_LEASE）。 */
  lease: ComicViewerLease
}

export interface ComicPagesFailure {
  ok: false
  pageCount: 0
  code: string
  /** 成功之外的结果按真实需要携带 lease（NO_ALBUM/STALE 无）。 */
  lease?: ComicViewerLease
}

export type ComicPagesResult = ComicPagesSuccess | ComicPagesFailure

export interface ComicViewerSessionController {
  /** 当前会话资源（查看器/详情显示）。 */
  currentAlbum: Ref<unknown | null>
  /** 当前会话页面列表（ComicViewer pages 同一 ref）。 */
  pages: Ref<string[]>
  /** 当前页面索引。 */
  currentPageIndex: Ref<number>
  resumedPageIndex: Ref<number>
  boundAlbumId: Ref<string | null>
  /** 查看器是否打开（真实 boolean 真相）。 */
  isOpen: Ref<boolean>
  /** 兼容别名：与 isOpen 是同一个 Ref（模板/useImageCache 消费）。 */
  showComicViewer: Ref<boolean>
  /** ResourceActionHandlers 兼容：设置当前专辑。 */
  setCurrentAlbum: (album: unknown) => void
  /** ResourceActionHandlers 兼容：设置当前页面索引。 */
  setCurrentPageIndex: (index: number) => void
  /** ResourceActionHandlers 兼容：清空页面列表。 */
  clearPages: () => void
  /** ResourceActionHandlers 兼容：加载专辑页面（resolvedPath 只读优先，canonical 回退）。 */
  loadAlbumPages: (resolvedPath?: string) => Promise<ComicPagesResult>
  /** ResourceActionHandlers 兼容：显示/隐藏查看器。show=true 时要求 lease 仍当前。 */
  openViewer: (show: boolean, lease?: ComicViewerLease | null) => void
  /**
   * PLAN-032 唯一可见提交点：同步原子地把查看器置为可见并返回是否提交成功。
   * 必须在任何不可撤销的 visitedSessions 修改 / saveData / 外层 activity 之前调用。
   */
  commitOpen: (lease: ComicViewerLease) => boolean
  /** 会话事务 lease 校验：未 dispose、generation 仍当前、完整权威身份仍与当前 album 一致。 */
  isLeaseCurrent: (lease: ComicViewerLease) => boolean
  /** 关闭查看器（详情打开保留 album/pages；否则清空；幂等）。 */
  close: () => void
  /** 卸载清理：作废所有 pending；之后晚到结果无任何写入；幂等。 */
  dispose: () => void
  /** 详情预览到查看器的显式 handoff：原子提交 album/pages/index/open 快照并触发浏览回调。 */
  openFromPreview: (input: { album: unknown; pages: readonly string[]; initialPageIndex: number; canonicalPages?: boolean }) => void
  /** 页面变化委托：仅合法索引更新 currentPageIndex；dispose 后无副作用。 */
  changePage: (index: number) => boolean
}

/** 类型收窄：可索引记录（不使用类型逃逸断言）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

function registeredMangaId(album: unknown): string | null {
  if (!isRecord(album)) return null
  const type = BaseResources.extractPrimitiveValue(album.resourceType)
  if (typeof type !== 'string' || normalizeMediaResourceIdentity(type) !== 'manga') return null
  const id = BaseResources.extractPrimitiveValue(album.id)
  return typeof id === 'string' && id.trim() ? id : null
}

function initialPageIndex(album: unknown, pageCount: number): number {
  if (!isRecord(album) || pageCount <= 0) return 0
  const resourceType = BaseResources.extractPrimitiveValue(album['resourceType'])
  if (typeof resourceType !== 'string' || resourceType.trim().toLowerCase() !== 'manga') return 0
  const currentPage = BaseResources.extractPrimitiveValue(album['currentPage'])
  if (typeof currentPage !== 'number' || !Number.isInteger(currentPage) || currentPage < 1) return 0
  return Math.min(currentPage, pageCount) - 1
}

/**
 * 权威资源身份键（与 executeGuardedResourceAction.getResourceKey 同一规则）：
 * `${resourceType}:${id}`。id 或 resourceType 缺失、空字符串或纯空白时一律返回
 * null（fail-closed，PLAN-032）：
 *   - id 为 undefined/null/空字符串/纯空白 → null；
 *   - resourceType 为 undefined/null/空字符串/纯空白 → null；
 *   - 只有 id 与 resourceType 都有效才返回 `${resourceType}:${id}`；
 *   - 缺失类型不会被规范化为空字符串后继续参与匹配；
 *   - 两个都缺 resourceType、但 id 相同的对象不得匹配（key 均为 null 时上层
 *     不得执行写入；GRV updateViewInfo / onViewActivity 对 null key 直接跳过）；
 *   - 一个有类型、一个缺类型时不得匹配。
 * 覆盖 ResourceField.value（extractPrimitiveValue 递归）与普通字段结构；
 * 不依赖对象引用相等。
 * 作为共享辅助函数导出，GRV 的 preview handoff 回写与 updateViewInfo 复用同一规则。
 */
export function resourceIdentityKey(item: unknown): string | null {
  if (!isRecord(item)) return null
  const id = BaseResources.extractPrimitiveValue(item['id'])
  if (id === undefined || id === null) return null
  const idStr = String(id)
  if (idStr.trim() === '') return null
  const type = BaseResources.extractPrimitiveValue(item['resourceType'])
  if (type === undefined || type === null) return null
  const typeStr = String(type)
  if (typeStr.trim() === '') return null
  return typeStr + ':' + idStr
}

export function useComicViewerSession(deps: ComicViewerSessionDeps): ComicViewerSessionController {
  const { electronApi, isElectronEnvironment, isDetailOpen, onViewActivity } = deps

  // shallowRef：保持 album 原始引用身份（资源实例自身仍由 items 深层响应式追踪），
  // 避免 ref 深包装破坏身份判断与对象引用语义
  const currentAlbum = shallowRef<unknown | null>(null)
  const pages = ref<string[]>([])
  const currentPageIndex = ref(0)
  const resumedPageIndex = ref(0)
  const boundAlbumId = ref<string | null>(null)
  let loadedAlbumId: string | null = null
  const isOpen = ref(false)

  /** 会话请求代次：每次 loadAlbumPages 递增；close/dispose 递增以作废 pending。 */
  let generation = 0
  /** 当前请求发起时捕获的权威资源身份；close/dispose/handoff 后置 null。 */
  let currentRequestIdentity: string | null = null
  let disposed = false

  /**
   * 提交门禁：未 dispose、generation 仍当前、当前 album 权威身份与请求资源一致。
   * 身份缺失（无 id）时退化为 generation 门禁。
   */
  function isCurrentRequest(gen: number): boolean {
    if (disposed) return false
    if (gen !== generation) return false
    if (!currentAlbum.value) return false
    if (currentRequestIdentity === null) return true
    return resourceIdentityKey(currentAlbum.value) === currentRequestIdentity
  }

  function setCurrentAlbum(album: unknown): void {
    if (disposed) return
    currentAlbum.value = album
  }

  function setCurrentPageIndex(index: number): void {
    if (disposed) return
    currentPageIndex.value = index
  }

  function clearPages(): void {
    if (disposed) return
    pages.value = []
  }

  /**
   * 会话事务 lease 校验（PLAN-031/032）：未 dispose、generation 仍当前、
   * 完整权威身份仍与当前 album 一致。identity 缺失（null）一律失败
   * （fail-closed：缺身份不得退化为 generation 门禁参与匹配）。
   */
  function isLeaseCurrent(lease: ComicViewerLease): boolean {
    if (disposed) return false
    if (lease.generation !== generation) return false
    if (lease.identity === null) return false
    if (!currentAlbum.value) return false
    return resourceIdentityKey(currentAlbum.value) === lease.identity
  }

  /**
   * PLAN-032 唯一可见提交点：在同一同步调用中完成——
   *   1. 未 disposed；
   *   2. lease generation 仍当前；
   *   3. 完整权威身份（identity 非空，且与当前 album 的权威身份一致）；
   *   4. pages 非空且当前 album 存在；
   *   5. 将查看器置为可见；
   *   6. 返回是否提交成功。
   * 在任何不可撤销的 visitedSessions 修改 / saveData / 外层 activity 之前调用；
   * 提交失败（B 接管 / close / dispose / 身份缺失 / pages 为空）返回 false，
   * 调用方不得继续任何持久化，也不得重开或覆盖当前会话。
   */
  function commitOpen(lease: ComicViewerLease): boolean {
    if (disposed) return false
    if (lease.generation !== generation) return false
    if (lease.identity === null) return false
    if (!currentAlbum.value) return false
    if (pages.value.length === 0) return false
    if (resourceIdentityKey(currentAlbum.value) !== lease.identity) return false
    resumedPageIndex.value = initialPageIndex(currentAlbum.value, pages.value.length) === currentPageIndex.value ? currentPageIndex.value : 0
    boundAlbumId.value = loadedAlbumId
    isOpen.value = true
    return true
  }

  /**
   * 显示/隐藏查看器。show=true 时要求 lease 存在且仍当前（B 接管 / close / dispose
   * 后旧 handler 的晚到 open 一律拒绝），覆盖“load 成功之后直至最终可见提交”的窗口。
   */
  function openViewer(show: boolean, lease?: ComicViewerLease | null): void {
    if (disposed) return
    if (show) {
      if (!lease || !isLeaseCurrent(lease)) return
      commitOpen(lease)
      return
    }
    isOpen.value = false
  }

  async function loadAlbumPages(resolvedPath?: string): Promise<ComicPagesResult> {
    if (disposed) return { ok: false, pageCount: 0, code: 'STALE' }
    const album = currentAlbum.value
    if (!album) return { ok: false, pageCount: 0, code: 'NO_ALBUM' }
    const gen = ++generation
    loadedAlbumId = null
    currentRequestIdentity = resourceIdentityKey(album)
    // 会话事务 lease：绑定本次请求的 generation 与权威身份（PLAN-031）
    const lease: ComicViewerLease = { generation: gen, identity: currentRequestIdentity }

    // canonicalPath 仅作为 resolvedPath 缺失时的回退来源；绝不可回写
    const canonicalRaw = isRecord(album) ? album['resourcePath'] : undefined
    const canonicalPath = BaseResources.extractPrimitiveValue(canonicalRaw)
    const filePath = resolvedPath || (canonicalPath === undefined || canonicalPath === null ? '' : String(canonicalPath))
    if (!filePath) {
      return { ok: false, pageCount: 0, code: 'NO_PATH', lease }
    }

    const registeredAlbumId = registeredMangaId(album)

    // 单张图片：单页专辑
    const singleImageExt = /\.(jpg|jpeg|png|gif|bmp|webp|svg|ico|tiff|tif|heic|heif)$/i
    if (singleImageExt.test(filePath.trim())) {
      pages.value = [filePath]
      currentPageIndex.value = initialPageIndex(album, pages.value.length)
      return { ok: true, pageCount: 1, lease }
    }

    // CBZ/ZIP archive
    const cbzExt = /\.(cbz|zip)$/i
    if (cbzExt.test(filePath.trim()) && isElectronEnvironment() && electronApi?.listImageFilesInArchive) {
      try {
        const resp = await electronApi.listImageFilesInArchive(filePath)
        if (!isCurrentRequest(gen)) return { ok: false, pageCount: 0, code: 'STALE' }
        if (resp.success && Array.isArray(resp.files) && resp.files.length > 0) {
          pages.value = resp.files.map((entry: string) => createArchiveEntryUrl(filePath, entry))
          loadedAlbumId = registeredAlbumId
          currentPageIndex.value = initialPageIndex(album, pages.value.length)
          return { ok: true, pageCount: pages.value.length, lease }
        }
        if (resp.success) {
          pages.value = []
          return { ok: false, pageCount: 0, code: 'EMPTY_ARCHIVE', lease }
        }
        pages.value = []
        return { ok: false, pageCount: 0, code: 'LOAD_FAILED', lease }
      } catch (err) {
        if (!isCurrentRequest(gen)) return { ok: false, pageCount: 0, code: 'STALE' }
        console.error('[useComicViewerSession] 加载 CBZ 页面失败:', err)
        pages.value = []
        return { ok: false, pageCount: 0, code: 'LOAD_FAILED', lease }
      }
    }

    // 普通目录
    try {
      if (isElectronEnvironment() && electronApi?.listImageFiles) {
        const resp = await electronApi.listImageFiles(filePath)
        if (!isCurrentRequest(gen)) return { ok: false, pageCount: 0, code: 'STALE' }
        if (resp.success && Array.isArray(resp.files) && resp.files.length > 0) {
          pages.value = resp.files
          loadedAlbumId = registeredAlbumId
          currentPageIndex.value = initialPageIndex(album, pages.value.length)
          return { ok: true, pageCount: pages.value.length, lease }
        }
        if (resp.success) {
          pages.value = []
          return { ok: false, pageCount: 0, code: 'EMPTY_DIR', lease }
        }
        pages.value = []
        return { ok: false, pageCount: 0, code: 'LOAD_FAILED', lease }
      }
      return { ok: false, pageCount: 0, code: 'API_NOT_AVAILABLE', lease }
    } catch (error) {
      if (!isCurrentRequest(gen)) return { ok: false, pageCount: 0, code: 'STALE' }
      console.error('[useComicViewerSession] 加载专辑页面失败:', error)
      pages.value = []
      return { ok: false, pageCount: 0, code: 'LOAD_FAILED', lease }
    }
  }

  function close(): void {
    if (disposed) return
    generation += 1
    currentRequestIdentity = null
    isOpen.value = false
    resumedPageIndex.value = 0
    boundAlbumId.value = null
    currentPageIndex.value = 0
    if (!isDetailOpen()) {
      currentAlbum.value = null
      pages.value = []
    }
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    generation += 1
    currentRequestIdentity = null
    isOpen.value = false
    resumedPageIndex.value = 0
    boundAlbumId.value = null
    currentPageIndex.value = 0
    currentAlbum.value = null
    pages.value = []
  }

  function openFromPreview(input: { album: unknown; pages: readonly string[]; initialPageIndex: number; canonicalPages?: boolean }): void {
    if (disposed) return
    // 作废任何进行中的 handler 页面加载；本次 handoff 不依赖详情预览 generation
    generation += 1
    currentRequestIdentity = null
    // 使用详情预览页的稳定快照：后续 detailPages 清空或新请求提交不污染已打开查看器
    const snapshot = [...input.pages]
    resumedPageIndex.value = 0
    boundAlbumId.value = input.canonicalPages ? registeredMangaId(input.album) : null
    currentAlbum.value = input.album
    pages.value = snapshot
    const requestedIndex = Number.isInteger(input.initialPageIndex) ? input.initialPageIndex : 0
    currentPageIndex.value = snapshot.length === 0
      ? 0
      : Math.min(Math.max(requestedIndex, 0), snapshot.length - 1)
    isOpen.value = true
    // 浏览 activity/save 回调（非致命：失败不破坏已确认的查看器会话）
    if (onViewActivity) {
      try {
        void Promise.resolve(onViewActivity(input.album)).catch(() => { /* 非致命 */ })
      } catch {
        /* 非致命 */
      }
    }
  }

  function changePage(index: number): boolean {
    if (disposed || !Number.isInteger(index) || index < 0 || index >= pages.value.length) return false
    if (currentPageIndex.value === index) return false
    currentPageIndex.value = index
    return true
  }

  return {
    currentAlbum,
    pages,
    currentPageIndex,
    resumedPageIndex,
    boundAlbumId,
    isOpen,
    showComicViewer: isOpen,
    setCurrentAlbum,
    setCurrentPageIndex,
    clearPages,
    loadAlbumPages,
    openViewer,
    commitOpen,
    isLeaseCurrent,
    close,
    dispose,
    openFromPreview,
    changePage,
  }
}
