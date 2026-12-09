/**
 * 权威身份专项测试 — Phase 17 最终整改
 *
 * 覆盖：
 *   - openFolderHit：payload 缺失/伪造 id/resourceType 时，动作实例必须使用
 *     服务端命中权威身份（hit.resourceId / hit.resourceType），禁止生成随机 ID
 *   - 移动硬盘离线 → InsertDriveDialogCoordinator / dialog 收到权威 resourceId/resourceType
 *   - 重绑定成功后 pendingAction 只执行一次并调用 openFolder
 *   - CANCELLED 与 ACTION_FAILED 分开处理，均不产生活动记录
 *   - showInFolderForHit：缺失/伪造身份仍使用权威 hit 身份
 *   - resolvedPath 不写回 hit.resourcePayload
 *   - GenericResourceView 深链双重校验：同 ID 错误 resourceType 不执行守卫/动作并清理 query
 *   - audio 与 audioFolder 共页身份不混淆
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import saveManager from '../utils/SaveManager.ts'

const _i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })

// ---- coordinator / dialog mock（executeGuardedResourceAction 静态 import，vi.mock 生效） ----
let coordRequest: { key: string; binding: any; action: (b?: any) => Promise<void>; resolve: (r: any) => void } | null = null
let dialogShown: any = null
let coordDisposition: 'NEW' | 'SHARED' | 'BUSY' = 'NEW'

const coordinatorMock = {
  requestDialog: vi.fn((_opId: string, resourceKey: string, binding: any, action: (b?: any) => Promise<void>) => {
    let resolve!: (r: any) => void
    const promise = new Promise((res) => { resolve = res })
    coordRequest = { key: resourceKey, binding, action, resolve }
    return { disposition: coordDisposition, promise }
  }),
  cancel: vi.fn(),
}
const dialogMock = {
  show: vi.fn((opts: any) => { dialogShown = opts }),
}

vi.mock('../services/InsertDriveDialogCoordinator', () => ({
  getInsertDriveDialogCoordinator: () => coordinatorMock,
}))
vi.mock('../services/dialogRegistry', () => ({
  getInsertDriveDialog: () => dialogMock,
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
vi.mock('../utils/SaveManager.ts', () => ({
  default: { loadSettings: vi.fn(async () => ({})), saveSettings: vi.fn(async () => ({})) },
}))
vi.mock('../utils/audioPlaybackConfirmation', () => ({
  waitForAudioPlaybackConfirmation: vi.fn(async () => true),
  createAudioConfirmationListener: vi.fn(),
}))

// ---- 音频时长探测 mock（默认返回 0 = 无时长可补，不触发保存，不影响既有断言） ----
let audioDurationImpl: { getAudioDuration: ReturnType<typeof vi.fn>; buildFileUrl: ReturnType<typeof vi.fn> } | null = null
vi.mock('../composables/audio/useAudioDuration', () => ({
  useAudioDuration: () => audioDurationImpl || { getAudioDuration: vi.fn(async () => 0), buildFileUrl: vi.fn() },
}))

import { openFolderHit, showInFolderForHit } from '../utils/searchResultActions'
import type { ResourceSearchHit } from '../types/search'

function audioFolderHit(overrides: Partial<ResourceSearchHit> = {}): ResourceSearchHit {
  return {
    kind: 'resource', id: 'af1', name: '音频夹', tags: [], resourceType: 'audioFolder',
    resourceId: 'af1', pageId: 'audio',
    reference: { resourceId: 'af1', resourceType: 'audioFolder', pageId: 'audio' },
    resourcePayload: {
      resourceType: 'audioFolder', name: '音频夹', resourcePath: 'D:\\af',
      storageBinding: { stableId: 'vol-1', version: 1, relativePath: 'af', identitySource: 'volume-guid', identityReliable: true, entryKind: 'folder' },
    },
    availability: 'drive-offline',
    ...overrides,
  }
}

const notifyMock = { toast: vi.fn(), native: vi.fn() }

function offlineResolve() {
  return { success: true, status: 'DRIVE_NOT_CONNECTED' as const, binding: { stableId: 'vol-1' }, error: { code: 'DRIVE_NOT_CONNECTED', message: 'offline' } }
}

let api: Record<string, ReturnType<typeof vi.fn>>

function stubApi() {
  api = {
    resolveResourcePath: vi.fn(async () => offlineResolve()),
    openFolder: vi.fn(async () => ({ success: true })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    openFileFolder: vi.fn(async () => ({ success: true })),
  }
  ;(window as any).electronAPI = api
}

beforeEach(() => {
  coordRequest = null
  dialogShown = null
  coordDisposition = 'NEW'
  coordinatorMock.requestDialog.mockClear()
  coordinatorMock.cancel.mockClear()
  dialogMock.show.mockClear()
  notifyMock.toast.mockClear()
  stubApi()
  audioDurationImpl = { getAudioDuration: vi.fn(async () => 0), buildFileUrl: vi.fn() }
  vi.mocked(saveManager.loadSettings).mockResolvedValue({ videoPlayMode: 'internal', novel: { defaultOpenMode: 'internal' } } as any)
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('openFolderHit 权威身份与重绑定（AID）', () => {
  it('AID-01: payload 缺失 id → 离线弹窗收到权威 hit.resourceId + audioFolder（不生成随机 ID）', async () => {
    const hit = audioFolderHit()
    delete (hit.resourcePayload as any).id // payload 无 id（真实搜索场景快照可能缺失）
    const pending = openFolderHit(hit, notifyMock)
    await vi.waitFor(() => { expect(coordRequest).toBeTruthy() })
    expect(coordRequest!.key).toBe('audioFolder:af1')
    // dialog 收到权威 resourceId/resourceType
    await vi.waitFor(() => { expect(dialogShown).toBeTruthy() })
    expect(dialogShown.resourceId).toBe('af1')
    expect(dialogShown.resourceType).toBe('audioFolder')
    // 未执行下游动作
    expect(api.openFolder).not.toHaveBeenCalled()
    expect(api.activityAdd).not.toHaveBeenCalled()
    coordRequest!.resolve({ status: 'CANCELLED' })
    await pending
  })

  it('AID-02: payload 伪造 id/resourceType → 重绑定仍使用 hit.resourceId + audioFolder', async () => {
    const hit = audioFolderHit({ resourcePayload: { id: 'fake-id', resourceType: 'audio', name: 'x', resourcePath: 'D:\\af' } })
    const pending = openFolderHit(hit, notifyMock)
    await vi.waitFor(() => { expect(coordRequest).toBeTruthy() })
    expect(coordRequest!.key).toBe('audioFolder:af1')
    await vi.waitFor(() => { expect(dialogShown).toBeTruthy() })
    expect(dialogShown.resourceId).toBe('af1')
    expect(dialogShown.resourceType).toBe('audioFolder')
    coordRequest!.resolve({ status: 'CANCELLED' })
    await pending
  })

  it('AID-03: 重绑定成功后 pendingAction 只执行一次并调用 openFolder + 活动记录一次', async () => {
    const hit = audioFolderHit()
    const pending = openFolderHit(hit, notifyMock)
    await flushPromises()
    expect(coordRequest).toBeTruthy()
    // 重绑定成功：resolve REBIND_OK 前先执行 pendingAction（模拟 dialog 重绑定后回调）
    api.resolveResourcePath.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'E:\\moved\\af', binding: null })
    await coordRequest!.action({ stableId: 'vol-1', version: 1, relativePath: 'af' })
    coordRequest!.resolve({ status: 'REBIND_OK' })
    await pending
    await flushPromises()
    // pendingAction 恰好执行一次 → openFolder 恰好一次
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(2) // 首次 DRIVE_NOT_CONNECTED + 重绑定后一次
    expect(api.openFolder).toHaveBeenCalledTimes(1)
    expect(api.openFolder).toHaveBeenCalledWith('E:\\moved\\af')
    // 活动记录一次（权威 id）
    expect(api.activityAdd).toHaveBeenCalledTimes(1)
    expect(api.activityAdd.mock.calls[0][0]).toMatchObject({ resourceId: 'af1', resourceType: 'audioFolder', pageId: 'audio', action: 'open' })
  })

  it('AID-04: CANCELLED → 无下游动作、无活动记录、错误提示', async () => {
    const hit = audioFolderHit()
    const pending = openFolderHit(hit, notifyMock)
    await flushPromises()
    coordRequest!.resolve({ status: 'CANCELLED' })
    await pending
    await flushPromises()
    expect(api.openFolder).not.toHaveBeenCalled()
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(notifyMock.toast).toHaveBeenCalled()
  })

  it('AID-05: ACTION_FAILED → 与 CANCELLED 分开处理，无活动记录', async () => {
    const hit = audioFolderHit()
    const pending = openFolderHit(hit, notifyMock)
    await flushPromises()
    coordRequest!.resolve({ status: 'ACTION_FAILED' })
    await pending
    await flushPromises()
    expect(api.openFolder).not.toHaveBeenCalled()
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(notifyMock.toast).toHaveBeenCalled()
  })

  it('AID-06: resolvedPath 不写回 hit.resourcePayload', async () => {
    const hit = audioFolderHit()
    const originalPath = hit.resourcePayload!.resourcePath
    const originalBinding = hit.resourcePayload!.storageBinding
    const pending = openFolderHit(hit, notifyMock)
    await flushPromises()
    api.resolveResourcePath.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'E:\\moved\\af', binding: null })
    await coordRequest!.action({ stableId: 'vol-1', version: 1, relativePath: 'af' })
    coordRequest!.resolve({ status: 'REBIND_OK' })
    await pending
    await flushPromises()
    expect(api.openFolder).toHaveBeenCalledWith('E:\\moved\\af')
    // 原始 payload 未被修改
    expect(hit.resourcePayload!.resourcePath).toBe(originalPath)
    expect(hit.resourcePayload!.storageBinding).toBe(originalBinding)
    expect(hit.resourcePayload!.id).toBeUndefined() // 权威 id 只进入动作实例，不写回 payload
  })
})

describe('showInFolderForHit 权威身份（AID）', () => {
  it('AID-07: payload 缺失/伪造身份 → 守卫与 coordinator 使用权威 hit 身份', async () => {
    const hit = audioFolderHit({ resourcePayload: { resourceType: 'audio', resourcePath: 'D:\\af' } })
    const pending = showInFolderForHit(hit, notifyMock, api)
    await vi.waitFor(() => { expect(coordRequest).toBeTruthy() })
    // getResourceKey 从权威动作对象提取 → audioFolder:af1
    expect(coordRequest!.key).toBe('audioFolder:af1')
    await vi.waitFor(() => { expect(dialogShown).toBeTruthy() })
    expect(dialogShown.resourceId).toBe('af1')
    expect(dialogShown.resourceType).toBe('audioFolder')
    expect(api.openFileFolder).not.toHaveBeenCalled() // 未完成前不执行
    coordRequest!.resolve({ status: 'CANCELLED' })
    await pending
  })

  it('AID-08: showInFolder 成功后 openFileFolder 用 resolvedPath，且不写回 payload', async () => {
    const hit = audioFolderHit()
    api.resolveResourcePath.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'E:\\moved\\af', binding: null })
    await showInFolderForHit(hit, notifyMock, api)
    expect(api.openFileFolder).toHaveBeenCalledWith('E:\\moved\\af')
    expect(hit.resourcePayload!.resourcePath).toBe('D:\\af')
  })
})

// ---- GenericResourceView 深链双重校验（挂载真实组件） ----
const PAGES: Record<string, { type: string; resourceTypes: string[] }> = {
  audio: { type: 'Audio', resourceTypes: ['Audio', 'AudioFolder'] },
  videos: { type: 'Video', resourceTypes: ['Video'] },
  'anime-series': { type: 'Anime', resourceTypes: ['Anime'] },
  games: { type: 'Game', resourceTypes: ['Game'] },
}
vi.mock('../configs/pages/PageConfigLoader', () => {
  const CFG = (id: string, type: string, resourceTypes: string[]) => ({
    id, name: id, icon: '', settingsKey: id, defaultPageSize: 20, resourceTypes, type,
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' as const }],
    emptyStateConfig: { icon: '', title: '暂无', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [], dialogConfig: { addTitle: 'a', editTitle: 'e', addButtonText: 'a', editButtonText: 's' },
    toolbarConfig: { items: [], addButtonText: '添加' },
  })
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => {
      const p = (PAGES as any)[id]
      return p ? CFG(id, p.type, p.resourceTypes) : undefined
    }),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加' })),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

import GenericResourceView from '../components/MyhubResourceView.vue'

const STUBS: Record<string, any> = {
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

function BaseResourcesIdOf(it: any): string {
  const v = it?.id?.value ?? it?.id
  return String(v ?? '')
}

async function mountPage(pageId: string, resourceTypeProp: string, rows: any[], query: Record<string, string>) {
  const gapi: any = {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: rows })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd: vi.fn(async () => ({ ok: true })),
    // 守卫解析按原始路径回显（真实语义：解析后路径与 binding 一致）
    resolveResourcePath: vi.fn(async (_binding: any, originalPath: string) => ({ success: true, status: 'AVAILABLE', resolvedPath: originalPath, binding: null })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFileFolder: vi.fn(async () => ({ success: true })),
  }
  ;(window as any).electronAPI = gapi
  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: Object.keys(PAGES).map((id) => ({ path: `/${id}`, name: id, component: { template: '<div />' } })),
  })
  await router.push({ name: pageId, query })
  await router.isReady()
  setActivePinia(createPinia())
  const w = mount(GenericResourceView, { props: { resourceType: resourceTypeProp }, global: { plugins: [router, _i18n], stubs: STUBS } })
  await vi.waitFor(() => { expect(gapi.sqliteGetPageData).toHaveBeenCalled() })
  await flushPromises()
  await vi.waitFor(() => { expect(router.currentRoute.value.query.resourceId).toBeUndefined() })
  await flushPromises()
  return { w, router, gapi }
}

describe('GenericResourceView 深链双重校验（AID）', () => {
  it('AID-09: 同 ID 错误 resourceType 的 action=open → 不执行守卫、不执行下游动作、清理 query', async () => {
    const { router, gapi } = await mountPage('audio', 'Audio', 
      [{ id: 'af1', name: '音频夹', resourceType: 'audioFolder', resourcePath: 'D:\\af' }],
      { resourceId: 'af1', resourceType: 'audio', pageId: 'audio', action: 'open' }, // 类型错误：行是 audioFolder
    )
    expect(gapi.resolveResourcePath).not.toHaveBeenCalled() // 不守卫
    expect(gapi.openFolder).not.toHaveBeenCalled() // 不启动
    expect(gapi.activityAdd).not.toHaveBeenCalled() // 不产生活动
    expect(router.currentRoute.value.query.resourceId).toBeUndefined() // query 已清理
    expect(router.currentRoute.value.query.action).toBeUndefined() // action 标记已清理
  })

  it('AID-10: audioFolder action=open 正确分派 openFolder（水合 AudioFolder，不触发播放链）', async () => {
    // audio 与 audioFolder 同页同时存在（断言 1）
    let dispatched: any = null
    const listener = (e: Event) => { dispatched = (e as CustomEvent).detail ?? null }
    window.addEventListener('global-play-audio', listener)
    const { w, gapi } = await mountPage('audio', 'Audio', 
      [
        { id: 'a1', name: '音频', resourceType: 'audio', resourcePath: 'D:\\a\\s.mp3' },
        { id: 'af1', name: '音频夹', resourceType: 'audioFolder', resourcePath: 'D:\\af' },
      ],
      { resourceId: 'af1', resourceType: 'audioFolder', pageId: 'audio', action: 'open' },
    )
    window.removeEventListener('global-play-audio', listener)
    // 断言 2：audioFolder 引用只命中 af1 → 守卫 + openFolder
    expect(gapi.resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(gapi.openFolder).toHaveBeenCalledTimes(1)
    // 断言 3：openFolder 使用 af1 的 resolvedPath（原始路径回显）
    expect(gapi.openFolder).toHaveBeenCalledWith('D:\\af')
    // 断言 4：global-play-audio 完全不触发（不发送目录路径给播放器）
    expect(dispatched).toBeNull()
    // 断言 5：activityAdd 权威身份 + action='open'
    expect(gapi.activityAdd).toHaveBeenCalledTimes(1)
    expect(gapi.activityAdd.mock.calls[0][0]).toMatchObject({
      resourceId: 'af1', resourceType: 'audioFolder', pageId: 'audio', action: 'open',
    })
    // 断言 6：不产生音频播放统计——openFolder 无统计副作用，全程无任何保存调用
    expect(gapi.sqliteSavePageResources).not.toHaveBeenCalled()
    // 断言 7：不用 Audio 模型覆盖 audioFolder——水合后 af1 行实例构造器是 AudioFolder
    const items = (w.vm as any).items as any[]
    const af1Item = items.find((it: any) => String(BaseResourcesIdOf(it)) === 'af1')
    expect(af1Item).toBeTruthy()
    expect(af1Item.constructor.name).toBe('AudioFolder')
    const a1Item = items.find((it: any) => String(BaseResourcesIdOf(it)) === 'a1')
    expect(a1Item.constructor.name).toBe('Audio')
  })

  it('AID-11: 普通 audio 引用对照——触发 global-play-audio，不调用 openFolder', async () => {
    let dispatched: any = null
    const listener = (e: Event) => { dispatched = (e as CustomEvent).detail ?? null }
    window.addEventListener('global-play-audio', listener)
    const { gapi } = await mountPage('audio', 'Audio', 
      [
        { id: 'a1', name: '音频', resourceType: 'audio', resourcePath: 'D:\\a\\s.mp3' },
        { id: 'af1', name: '音频夹', resourceType: 'audioFolder', resourcePath: 'D:\\af' },
      ],
      { resourceId: 'a1', resourceType: 'audio', pageId: 'audio', action: 'open' },
    )
    window.removeEventListener('global-play-audio', listener)
    // 命中 a1 行（Audio 实例）→ 播放链
    expect(dispatched).toBeTruthy()
    expect(dispatched.id).toBe('a1')
    expect(dispatched.filePath).toBe('D:\\a\\s.mp3')
    // 不调用 openFolder（audio 行不打开文件夹）
    expect(gapi.openFolder).not.toHaveBeenCalled()
    // 播放活动 action='play'
    expect(gapi.activityAdd.mock.calls.some((c: any[]) => c[0]?.action === 'play')).toBe(true)
  })

describe('普通页面多态水合（PMH）', () => {
  it('PMH-01: audio 页逐行水合——audio→Audio、audioFolder→AudioFolder（实例构造器正确）', async () => {
    const { w } = await mountPage('audio', 'Audio',
      [
        { id: 'a1', name: '音频', resourceType: 'audio', resourcePath: 'D:\a\s.mp3' },
        { id: 'af1', name: '音频夹', resourceType: 'audioFolder', resourcePath: 'D:\af' },
      ],
      {},
    )
    const items = (w.vm as any).items as any[]
    const a1 = items.find((it: any) => String(BaseResourcesIdOf(it)) === 'a1')
    const af1 = items.find((it: any) => String(BaseResourcesIdOf(it)) === 'af1')
    expect(a1.constructor.name).toBe('Audio')
    expect(af1.constructor.name).toBe('AudioFolder')
    // action handler 分派正确（AudioFolder → openFolder；Audio → playAudio）
    expect(a1.constructor.getActionHandlerName()).toBe('playAudio')
    expect(af1.constructor.getActionHandlerName()).toBe('openFolder')
    w.unmount()
  })

  it('PMH-02: videos 页 movie 别名行 → Video 实例', async () => {
    const { w } = await mountPage('videos', 'Video',
      [{ id: 'v1', name: '电影', resourceType: 'movie', resourcePath: 'D:\v\m.mp4' }],
      {},
    )
    const items = (w.vm as any).items as any[]
    expect(items[0].constructor.name).toBe('Video')
    w.unmount()
  })

  it('PMH-03: anime-series 页 animation 别名行 → VideoFolder 实例', async () => {
    const { w } = await mountPage('anime-series', 'Anime',
      [{ id: 'vf1', name: '番组', resourceType: 'animation', resourcePath: 'D:\vf' }],
      {},
    )
    const items = (w.vm as any).items as any[]
    expect(items[0].constructor.name).toBe('VideoFolder')
    expect(items[0].constructor.getActionHandlerName()).toBe('openFolder')
    w.unmount()
  })

  it('PMH-04: games 单类型页行为不变——game 行 → Game 实例', async () => {
    const { w } = await mountPage('games', 'Game',
      [{ id: 'g1', name: '游戏', resourceType: 'game', resourcePath: 'D:\g\g1.exe' }],
      {},
    )
    const items = (w.vm as any).items as any[]
    expect(items[0].constructor.name).toBe('Game')
    expect(items.length).toBe(1)
    w.unmount()
  })

  it('PMH-05: 未知类型行跳过（不静默降级成页面主类）', async () => {
    const { w } = await mountPage('audio', 'Audio',
      [
        { id: 'a1', name: '音频', resourceType: 'audio', resourcePath: 'D:\a\s.mp3' },
        { id: 'evil', name: '未知', resourceType: 'totally-unknown-type', resourcePath: 'D:\\x' },
      ],
      {},
    )
    const items = (w.vm as any).items as any[]
    // 未知行被跳过，已知行正常水合
    expect(items.length).toBe(1)
    expect(String(BaseResourcesIdOf(items[0]))).toBe('a1')
    expect(items.some((it: any) => String(BaseResourcesIdOf(it)) === 'evil')).toBe(false)
    w.unmount()
  })

  it('PMH-06: audio/audioFolder 共表保存不互相覆盖——audio 行播放后保存，af1 行保持 audioFolder 身份', async () => {
    let dispatched: any = null
    const listener = (e: Event) => { dispatched = (e as CustomEvent).detail ?? null }
    window.addEventListener('global-play-audio', listener)
    const { w, gapi } = await mountPage('audio', 'Audio',
      [
        { id: 'a1', name: '音频', resourceType: 'audio', resourcePath: 'D:\a\s.mp3' },
        { id: 'af1', name: '音频夹', resourceType: 'audioFolder', resourcePath: 'D:\af' },
      ],
      { resourceId: 'a1', resourceType: 'audio', pageId: 'audio', action: 'open' },
    )
    window.removeEventListener('global-play-audio', listener)
    // audio 行播放链触发（确认 a1 播放）→ updateResource → saveData
    expect(dispatched).toBeTruthy()
    expect(gapi.sqliteSavePageResources).toHaveBeenCalled()
    // 保存参数中：a1 行有播放统计；af1 行保持 audioFolder 身份且无播放统计覆盖
    const saved = gapi.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat()
    const savedA1 = saved.find((x: any) => String(x.id) === 'a1')
    const savedAf1 = saved.find((x: any) => String(x.id) === 'af1')
    expect(savedA1).toBeTruthy()
    expect(Array.isArray(savedA1.visitedSessions)).toBe(true)
    expect(savedA1.visitedSessions.length).toBe(1)
    expect(savedAf1).toBeTruthy()
    expect(savedAf1.resourceType).toBe('audioFolder') // 身份未被 Audio 模型覆盖
    // 无播放统计：visitedSessions 为空（模型默认空数组），区别于 a1 行的 1 次播放
    expect(Array.isArray(savedAf1.visitedSessions)).toBe(true)
    expect(savedAf1.visitedSessions.length).toBe(0)
    w.unmount()
  })
})

describe('音频时长隔离与 single-flight（ADD）', () => {
  it('ADD-01: audioFolder 目录路径绝不传入 getAudioDuration；普通 audio 探测一次（无并发重复）；保存保持身份', async () => {
    const mockGet = audioDurationImpl!.getAudioDuration
    mockGet.mockResolvedValue(180)
    const { w, gapi } = await mountPage('audio', 'Audio',
      [
        { id: 'a1', name: '音频', resourceType: 'audio', resourcePath: String.raw`D:\audio\song.mp3` },
        { id: 'af1', name: '音频夹', resourceType: 'audioFolder', resourcePath: String.raw`D:\audio\folder` },
      ],
      {},
    )
    // 等待 mounted 与 items.length watcher 都有机会执行（探测完成）
    await vi.waitFor(() => { expect(mockGet).toHaveBeenCalled() })
    await flushPromises()
    await flushPromises()
    const probes = mockGet.mock.calls.map((c: any[]) => String(c[0]))
    // audioFolder 目录路径从未传给 getAudioDuration
    expect(probes).not.toContain(String.raw`D:\audio\folder`)
    // 普通 audio 仍被探测（正确转义的 Windows 路径）
    expect(probes).toContain(String.raw`D:\audio\song.mp3`)
    // 同一普通 audio 一次加载期间只探测一次（mounted 与 watcher 不并发重复）
    expect(probes.filter((p2: string) => p2 === String.raw`D:\audio\song.mp3`).length).toBe(1)
    // 保存后：a1 行补全 duration=180；af1 行保持 audioFolder 身份且没有 duration 字段
    const saved = gapi.sqliteSavePageResources.mock.calls.map((c: any[]) => c[1]).flat()
    const savedA1 = saved.find((x: any) => String(x.id) === 'a1')
    const savedAf1 = saved.find((x: any) => String(x.id) === 'af1')
    expect(savedA1).toBeTruthy()
    expect(savedA1.duration).toBe(180)
    expect(savedAf1).toBeTruthy()
    expect(savedAf1.resourceType).toBe('audioFolder')
    expect(savedAf1.duration).toBeUndefined() // 不得被动态添加 duration
    w.unmount()
  })
})
})
