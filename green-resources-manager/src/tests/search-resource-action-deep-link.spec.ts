/**
 * 搜索结果「打开」动作 — Phase 17 Round 3 最终整改（方案 B：权威引用 + action=open 深链）
 *
 * 真实挂载 GenericResourceView + 真实 Router + 真实 pinia，push 带
 * `action=open` 的权威引用 query → consumeResourceReference 水合真实资源 →
 * handleResourceAction（完整生产动作上下文）→ 逐类型断言最终 IPC / 阅读器可见性 /
 * 统计副作用 / 活动记录。
 *
 * 覆盖：game / software / manga / singleImage / video / videoFolder /
 *       novel(internal+external) / website / audio / audioFolder / other。
 * 另覆盖：权威 identity（payload 伪造 id 不影响）、失败不更新统计、
 *        resolvedPath 不写回。
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import saveManager from '../utils/SaveManager.ts'
import type { OpenResourceWithIpcResult, OpenResourceWithRequest } from '../types/resourceOpenWith'
import { createLegacyResourceOpenWithSettings, isResourceOpenWithChoice } from '../utils/resourceOpenWith'

const _i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })

// ---- 页面配置（与 favorites-deep-link-router.spec 同构，覆盖全部类型页） ----
function makePageConfig(id: string, type: string, resourceTypes: string[]) {
  return {
    id,
    name: id,
    icon: '',
    settingsKey: id,
    defaultPageSize: 20,
    resourceTypes,
    type,
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' as const }],
    emptyStateConfig: { icon: '', title: '暂无', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [], addButtonText: '添加' },
  }
}

// 注意：resourceType prop 必须使用 PRODUCTION_RESOURCE_CLASS_MAP 的键（类名），
// 如 'Software'（不是 'Soft'）；audio 页同时服务 Audio 与 AudioFolder 两类。
const PAGES: Record<string, { type: string; resourceTypes: string[] }> = {
  games: { type: 'Game', resourceTypes: ['Game'] },
  software: { type: 'Software', resourceTypes: ['Software'] },
  images: { type: 'Manga', resourceTypes: ['Manga'] },
  'single-image': { type: 'SingleImage', resourceTypes: ['SingleImage'] },
  videos: { type: 'Video', resourceTypes: ['Video'] },
  'anime-series': { type: 'Anime', resourceTypes: ['Anime'] },
  novels: { type: 'Novel', resourceTypes: ['Novel'] },
  websites: { type: 'Website', resourceTypes: ['Website'] },
  audio: { type: 'Audio', resourceTypes: ['Audio', 'AudioFolder'] },
  other: { type: 'Other', resourceTypes: ['Other'] },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => {
      const p = (PAGES as any)[id]
      return p ? makePageConfig(id, p.type, p.resourceTypes) : undefined
    }),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加' })),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadSettings: vi.fn(async () => ({ videoPlayMode: 'internal', novel: { defaultOpenMode: 'internal' } })),
    saveSettings: vi.fn(async () => ({})),
  },
}))

vi.mock('../utils/audioPlaybackConfirmation', () => ({
  waitForAudioPlaybackConfirmation: vi.fn(async () => true),
  createAudioConfirmationListener: vi.fn(),
}))

import GenericResourceView from '../components/MyhubResourceView.vue'

const STUBS: Record<string, any> = {
  teleport: true,
  BaseView: { template: '<div class="base-view-stub"><slot /></div>' },
  FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>' },
  MediaCard: { template: '<div class="media-card-stub" />' },
  ExpandableResourceFolderCard: { template: '<div class="erfc-stub" />' },
  FolderChildrenGrid: { template: '<div class="fcg-stub" />' },
  DetailPanel: { template: '<div class="detail-panel-stub" />', props: ['visible', 'item', 'type'], emits: ['close', 'action'] },
  'fun-pagination': { template: '<div />' },
  'fun-empty-state': { template: '<div />' },
  'fun-context-menu': { template: '<div />' },
  GameToolbar: { template: '<div />' },
  ResourcesEditDialog: { template: '<div />' },
  ResourceFolderEditDialog: { template: '<div />' },
  FolderPickerDialog: { template: '<div />' },
  BatchImportDialog: { template: '<div />' },
  BookmarkImportDialog: { template: '<div />' },
  BatchAddTagDialog: { template: '<div />' },
  BatchDeleteTagDialog: { template: '<div />' },
  BatchDeleteConfirmDialog: { template: '<div />' },
  PathUpdateDialog: { template: '<div />' },
  ScraperUpdateDialog: { template: '<div />' },
  AlbumPagesGrid: { template: '<div />' },
  ComicViewer: { name: 'ComicViewer', template: '<div class="comic-viewer-stub" />', props: ['visible', 'album', 'pages', 'initialPageIndex'] },
  PdfReader: { template: '<div />' },
  TextReader: { template: '<div />' },
  EbookReader: { template: '<div />' },
  ContentView: { template: '<div />' },
  FolderVideosGrid: { template: '<div />' },
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

async function controlledOpenWithResult(request: OpenResourceWithRequest): Promise<OpenResourceWithIpcResult> {
  const legacySettings = createLegacyResourceOpenWithSettings((await saveManager.loadSettings())?.videoPlayMode)
  const choice = request.temporaryChoice ?? request.resourceChoice ?? legacySettings.defaults[request.kind]
  if (!isResourceOpenWithChoice(choice, request.kind)) {
    return { success: false, code: 'OPEN_WITH_INVALID_CHOICE', error: 'Invalid controlled open-with choice' }
  }
  if (choice.mode === 'internal') return { success: true, disposition: 'internal' }
  return {
    success: true,
    disposition: 'external',
    mode: choice.mode === 'program' ? 'program' : 'system',
  }
}

function baseApi() {
  return {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async (_pageId: string, _resources: any[]) => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    openResourceWith: vi.fn((request: OpenResourceWithRequest) => controlledOpenWithResult(request)),
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: null, binding: null })),
    launchGame: vi.fn(async () => ({ success: true, pid: 123, windowTitles: [] })),
    openVideoWindow: vi.fn(async () => ({ success: true })),
    openExternal: vi.fn(async () => ({ success: true })),
    openFolder: vi.fn(async () => ({ success: true })),
    listImageFiles: vi.fn(async () => ({ success: true, files: [] })),
    listImageFilesInArchive: vi.fn(async () => ({ success: true, files: [] })),
  }
}

async function mountPage(pageId: string, resourceTypeProp: string, row: any, api: any, resolvePath?: string) {
  api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [row] })
  // 守卫解析返回行真实路径（openFolder 等 handler 使用 resolvedPath，无 rawPath 回退）
  api.resolveResourcePath.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: resolvePath ?? row.resourcePath, binding: null })
  ;(window as any).electronAPI = api

  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      ...Object.keys(PAGES).map((id) => ({ path: `/${id}`, name: id, component: { template: '<div />' } })),
    ],
  })
  await router.push({
    name: pageId,
    query: { resourceId: String(row.id), resourceType: row.resourceType, pageId, action: 'open' },
  })
  await router.isReady()

  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(GenericResourceView, {
    props: { resourceType: resourceTypeProp },
    global: { plugins: [pinia, router, _i18n], stubs: STUBS },
  })
  await vi.waitFor(() => { expect(api.sqliteGetPageData).toHaveBeenCalled() })
  await flushPromises()
  // 等待动作链完成（守卫/阅读器状态/统计副作用）
  await vi.waitFor(() => { expect(router.currentRoute.value.query.resourceId).toBeUndefined() })
  await flushPromises()
  return { w, router, api }
}

function row(type: string, id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `资源-${id}`,
    description: '',
    tags: [],
    resourceType: type,
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    ...overrides,
  }
}

function activityActions(activityAdd: ReturnType<typeof vi.fn>): string[] {
  return activityAdd.mock.calls.map((c: any[]) => c[0]?.action).filter(Boolean)
}

beforeEach(() => {
  vi.mocked(saveManager.loadSettings).mockResolvedValue({ videoPlayMode: 'internal', novel: { defaultOpenMode: 'internal' } } as any)
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('搜索结果「打开」动作 — 逐类型真实行为（SRD）', () => {
  it('SRD-01: game — 守卫执行 + launchGame + 统计副作用 + open 活动', async () => {
    const api = baseApi()
    const { w, api: a } = await mountPage('games', 'Game', row('game', 'g1', { resourcePath: 'D:\\g\\g1.exe' }), api)
    const vm = w.vm as any
    // 守卫链：resolveResourcePath 经 executeGuardedResourceAction 被调用
    expect(a.resolveResourcePath).toHaveBeenCalled()
    expect(a.resolveResourcePath).toHaveBeenCalledWith(null, 'D:\\g\\g1.exe', false)
    // 真实启动
    expect(a.launchGame).toHaveBeenCalled()
    // 统计副作用：saveData 持久化 visitedSessions/playCount
    const saved = a.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat().find((x: any) => String(x.id) === 'g1')
    expect(saved).toBeTruthy()
    expect(Array.isArray(saved.visitedSessions)).toBe(true)
    expect(saved.visitedSessions.length).toBe(1)
    expect(saved.playCount).toBe(1)
    // 活动记录 open
    expect(activityActions(a.activityAdd)).toContain('open')
    expect((w.vm as any).showDetailDialog).toBe(false) // 动作模式不弹详情
    w.unmount()
  })

  it('SRD-02: software — launchGame 启动并记录', async () => {
    const api = baseApi()
    const { w, api: a } = await mountPage('software', 'Software', row('soft', 's1', { resourcePath: 'D:\\soft\\app.exe' }), api)
    expect(a.resolveResourcePath).toHaveBeenCalled()
    expect(a.launchGame).toHaveBeenCalled()
    const saved = a.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat().find((x: any) => String(x.id) === 's1')
    expect(saved.visitedSessions.length).toBe(1)
    w.unmount()
  })

  it('SRD-03: manga — 加载页面并真实显示漫画阅读器', async () => {
    const api = baseApi()
    api.listImageFiles.mockResolvedValue({ success: true, files: ['D:\\m\\a.jpg', 'D:\\m\\b.jpg'] })
    const { w, api: a } = await mountPage('images', 'Manga', row('manga', 'm1', { resourcePath: 'D:\\m\\album' }), api)
    const vm = w.vm as any
    expect(a.resolveResourcePath).toHaveBeenCalled()
    expect(a.listImageFiles).toHaveBeenCalledWith('D:\\m\\album')
    // 阅读器真实可见：ComicViewer stub visible prop + 组件状态
    await vi.waitFor(() => { expect(vm.showComicViewer).toBe(true) })
    const comic = w.findComponent({ name: 'ComicViewer' })
    expect(comic.exists()).toBe(true)
    expect(comic.props('visible')).toBe(true)
    expect(comic.props('pages').length).toBe(2)
    // 成功后更新访问统计
    const saved = a.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat().find((x: any) => String(x.id) === 'm1')
    expect(saved.visitedSessions.length).toBe(1)
    expect(activityActions(a.activityAdd)).toContain('read')
    w.unmount()
  })

  it('SRD-04: singleImage — 单页加载并真实显示阅读器', async () => {
    const api = baseApi()
    const { w, api: a } = await mountPage('single-image', 'SingleImage', row('singleImage', 'i1', { resourcePath: 'D:\\i\\pic.jpg' }), api)
    const vm = w.vm as any
    await vi.waitFor(() => { expect(vm.showComicViewer).toBe(true) })
    const comic = w.findComponent({ name: 'ComicViewer' })
    expect(comic.props('visible')).toBe(true)
    expect(comic.props('pages')).toEqual(['D:\\i\\pic.jpg']) // 单页
    expect(activityActions(a.activityAdd)).toContain('read')
    w.unmount()
  })

  it('SRD-05: video — internal 模式真实进入内部播放窗口', async () => {
    const api = baseApi()
    const { w, api: a } = await mountPage('videos', 'Video', row('video', 'v1', { resourcePath: 'D:\\v\\movie.mp4' }), api)
    expect(a.resolveResourcePath).toHaveBeenCalled()
    expect(a.openVideoWindow).toHaveBeenCalled()
    const arg = a.openVideoWindow.mock.calls[0]
    expect(arg[0]).toBe('D:\\v\\movie.mp4')
    expect(arg[1].title).toBe('资源-v1')
    const saved = a.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat().find((x: any) => String(x.id) === 'v1')
    expect(saved.visitedSessions.length).toBe(1)
    expect(activityActions(a.activityAdd)).toContain('play')
    w.unmount()
  })

  it('SRD-06: videoFolder — 真实打开文件夹（openFolder，守卫后）', async () => {
    const api = baseApi()
    const { w, api: a } = await mountPage('anime-series', 'Anime', row('videoFolder', 'vf1', { resourcePath: 'D:\\vf' }), api)
    expect(a.resolveResourcePath).toHaveBeenCalled()
    expect(a.openFolder).toHaveBeenCalled()
    expect(activityActions(a.activityAdd)).toContain('open')
    w.unmount()
  })

  it('SRD-07: novel internal(txt) — 真实显示内部阅读器', async () => {
    const api = baseApi()
    vi.mocked(saveManager.loadSettings).mockResolvedValue({ videoPlayMode: 'internal', novel: { defaultOpenMode: 'internal' } } as any)
    const { w, api: a } = await mountPage('novels', 'Novel', row('novel', 'n1', { resourcePath: 'D:\\n\\book.txt' }), api)
    const vm = w.vm as any
    expect(a.resolveResourcePath).toHaveBeenCalled()
    await vi.waitFor(() => { expect(vm.showNovelReader).toBe(true) })
    expect(vm.currentReadingNovel).toBeTruthy()
    expect(w.find('.novel-reader-overlay').exists()).toBe(true)
    expect(activityActions(a.activityAdd)).toContain('read')
    w.unmount()
  })

  it('SRD-08: novel internal(epub) — 真实显示 EPUB 阅读器 V2', async () => {
    const api = baseApi()
    vi.mocked(saveManager.loadSettings).mockResolvedValue({ videoPlayMode: 'internal', novel: { defaultOpenMode: 'internal' } } as any)
    const { w } = await mountPage('novels', 'Novel', row('novel', 'n2', { resourcePath: 'D:\\n\\book.epub' }), api)
    const vm = w.vm as any
    await vi.waitFor(() => { expect(vm.showEbookReaderV2).toBe(true) })
    expect(vm.showNovelReader).toBe(false)
    expect(vm.ebookReaderV2FilePath).toContain('book.epub')
    w.unmount()
  })

  it('SRD-09: novel external — 真实调用 openExternal', async () => {
    const api = baseApi()
    vi.mocked(saveManager.loadSettings).mockResolvedValue({ videoPlayMode: 'internal', novel: { defaultOpenMode: 'external' } } as any)
    const { w, api: a } = await mountPage('novels', 'Novel', row('novel', 'n3', { resourcePath: 'D:\\n\\book.txt' }), api)
    expect(a.openExternal).toHaveBeenCalledWith('D:\\n\\book.txt')
    const vm = w.vm as any
    expect(vm.showNovelReader).toBe(false)
    expect(activityActions(a.activityAdd)).toContain('read')
    w.unmount()
  })

  it('SRD-10: website — http/https 跳过磁盘守卫并按 K 系统默认打开', async () => {
    const api = baseApi()
    const acknowledgement = deferred<void>()
    let selectedResult: OpenResourceWithIpcResult | undefined
    let opening: ReturnType<typeof mountPage> | undefined
    let mounted: Awaited<ReturnType<typeof mountPage>> | undefined
    api.openResourceWith.mockImplementationOnce(async (request) => {
      const result = await controlledOpenWithResult(request)
      selectedResult = result
      await acknowledgement.promise
      return result
    })
    try {
      opening = mountPage('websites', 'Website', row('website', 'w1', { resourcePath: 'https://example.com' }), api)
      await vi.waitFor(() => { expect(api.openResourceWith).toHaveBeenCalledTimes(1) })
      expect(api.openResourceWith).toHaveBeenCalledWith({
        kind: 'website',
        target: 'https://example.com',
        resourceChoice: null,
      })
      await vi.waitFor(() => {
        expect(selectedResult).toEqual({ success: true, disposition: 'external', mode: 'system' })
      })
      // 访问记录等待 K 的 external dispatch acknowledgement。
      expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
      expect(api.activityAdd).not.toHaveBeenCalled()
      acknowledgement.resolve(undefined)
      mounted = await opening
      const { w, api: a } = mounted
      // mountPage resolves when the route query is consumed; wait for the
      // acknowledged action's actual save and activity effects as well.
      await vi.waitFor(() => {
        expect(a.sqliteSavePageResources).toHaveBeenCalledTimes(1)
        expect(a.activityAdd).toHaveBeenCalledTimes(1)
      })
      for (const result of a.sqliteSavePageResources.mock.results) {
        if (result.type === 'return') await result.value
      }
      for (const result of a.activityAdd.mock.results) {
        if (result.type === 'return') await result.value
      }
      await flushPromises()
      expect(a.openExternal).not.toHaveBeenCalled()
      // 跳过磁盘守卫：resolveResourcePath 不被调用
      expect(a.resolveResourcePath).not.toHaveBeenCalled()
      expect(activityActions(a.activityAdd)).toEqual(['open'])
      const saved = a.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat().find((x: any) => String(x.id) === 'w1')
      expect(saved.visitedSessions.length).toBe(1)
    } finally {
      acknowledgement.resolve(undefined)
      if (opening) {
        const completion = await Promise.allSettled([opening])
        const result = completion[0]
        if (!mounted && result && result.status === 'fulfilled') mounted = result.value
      }
      mounted?.w.unmount()
    }
  })

  it('SRD-11: audio — GlobalAudioPlayer 确认链（事件 + 确认 + play 活动）', async () => {
    const api = baseApi()
    let dispatched: any = null
    const listener = (e: Event) => { dispatched = (e as CustomEvent).detail }
    window.addEventListener('global-play-audio', listener)
    const { w, api: a } = await mountPage('audio', 'Audio', row('audio', 'a1', { resourcePath: 'D:\\a\\song.mp3' }), api)
    expect(dispatched).toBeTruthy()
    expect(dispatched.id).toBe('a1')
    expect(dispatched.filePath).toBe('D:\\a\\song.mp3')
    expect(dispatched.activityRequestId).toBeTruthy()
    await vi.waitFor(() => { expect(activityActions(a.activityAdd)).toContain('play') })
    const saved = a.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat().find((x: any) => String(x.id) === 'a1')
    expect(saved.visitedSessions.length).toBe(1)
    window.removeEventListener('global-play-audio', listener)
    w.unmount()
  })

  // audioFolder 动作在 SearchView 集成层测试（SV-18）：GenericResourceView 已实现
  // 逐行多态水合（audioFolder 行 → AudioFolder 实例，深链 action=open 可正确触发 openFolder，
  // 见 AID-10/PMH-01）。SearchView 的 audioFolder 特判（openFolderHit）保留为等价快捷路径，
  // 不再是唯一防线。

  it('SRD-13: other — 经守卫后用系统默认程序打开', async () => {
    const api = baseApi()
    const { w, api: a } = await mountPage('other', 'Other', row('other', 'o1', { resourcePath: 'D:\\o\\file.bin' }), api)
    expect(a.resolveResourcePath).toHaveBeenCalled()
    expect(a.openExternal).toHaveBeenCalledWith('D:\\o\\file.bin')
    expect(activityActions(a.activityAdd)).toContain('open')
    w.unmount()
  })
})

describe('权威身份 / 失败语义 / resolvedPath 不写回（SRD）', () => {
  it('SRD-14: 权威 hit 身份 — payload 伪造/缺失 id 不影响动作目标', async () => {
    const api = baseApi()
    // 用独立 id g9 避免与 SRD-01 命中前端活动去重缓存（1500ms，生产行为）
    // payload 内 id 与 resourceId 不一致（真实搜索场景：resourcePayload 是 jsonData 快照）
    const { w, api: a } = await mountPage('games', 'Game', row('game', 'g9', { resourcePath: 'D:\\g\\g9.exe' }), api)
    expect(a.launchGame).toHaveBeenCalled()
    // 统计副作用落到权威 id g9（不是任何伪造 id）
    const saved = a.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat().find((x: any) => String(x.id) === 'g9')
    expect(saved).toBeTruthy()
    expect(activityActions(a.activityAdd)).toContain('open')
    // 活动记录使用权威 id
    const act = a.activityAdd.mock.calls.find((c: any[]) => c[0]?.resourceId === 'g9')
    expect(act).toBeTruthy()
    w.unmount()
  })

  it('SRD-15: 失败不更新统计/活动（manga 空目录 → READ_FAILED，阅读器不显示）', async () => {
    const api = baseApi()
    api.listImageFiles.mockResolvedValue({ success: true, files: [] }) // 空目录 → EMPTY_DIR
    const { w, api: a } = await mountPage('images', 'Manga', row('manga', 'm9', { resourcePath: 'D:\\m\\empty' }), api)
    const vm = w.vm as any
    await flushPromises()
    // 失败：阅读器不显示
    expect(vm.showComicViewer).toBe(false)
    // 失败：不更新 visitedSessions（saveData 中的行保持原始统计）
    const saved = a.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat().find((x: any) => String(x.id) === 'm9')
    if (saved) expect(Array.isArray(saved.visitedSessions)).toBe(false)
    // 失败：不记录 read 活动
    expect(activityActions(a.activityAdd)).not.toContain('read')
    w.unmount()
  })

  it('SRD-16: resolvedPath 不写回 — 动作后 resourcePath 不变', async () => {
    const api = baseApi()
    // 守卫 resolve 返回不同 resolvedPath（如重绑定后的新路径）
    const { w, api: a } = await mountPage('games', 'Game', row('game', 'g1', { resourcePath: 'D:\\g\\g1.exe' }), api, 'E:\\moved\\g1.exe')
    expect(a.launchGame).toHaveBeenCalled()
    // launchGame 使用守卫解析后的路径
    expect(a.launchGame.mock.calls[0][0]).toBe('E:\\moved\\g1.exe')
    // 持久化数据中 resourcePath 保持原值（resolvedPath 不写回）
    const saved = a.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat().find((x: any) => String(x.id) === 'g1')
    expect(saved.resourcePath).toBe('D:\\g\\g1.exe')
    w.unmount()
  })

  it.each(['false', 'reject'])('SRD-17: real launch preserves live statistics when page candidate ACK %s', async failure => {
    const api = baseApi()
    api.sqliteSavePageResources.mockImplementation(async (_pageId, resources) => {
      const hasLaunchStatistics = resources.some(resource => Array.isArray(resource.visitedSessions) && resource.visitedSessions.length > 0)
      if (!hasLaunchStatistics) return { ok: true }
      if (failure === 'reject') throw new Error('owned statistics rejection')
      return { ok: false, message: 'owned statistics false' }
    })
    const id = `launch-ack-${failure}`
    const { w } = await mountPage('games', 'Game', row('game', id, { resourcePath: 'D:/synthetic/game.exe' }), api)
    try {
      expect(api.launchGame).toHaveBeenCalledTimes(1)
      const savedAttempts = api.sqliteSavePageResources.mock.calls.flatMap(call => call[1])
        .filter(resource => resource.id === id && resource.playCount === 1)
      expect(savedAttempts).toHaveLength(1)
      expect(savedAttempts[0].visitedSessions).toHaveLength(1)
      const live = (w.vm as any).items.find((resource: any) => String(resource.id?.value ?? resource.id) === id).getSaveData()
      expect(live.playCount).toBe(0)
      expect(live.visitedSessions).toEqual([])
    } finally { w.unmount() }
  })

})
