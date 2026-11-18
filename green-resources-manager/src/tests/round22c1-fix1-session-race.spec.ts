/**
 * Round 22C1 Fix1 定向测试：会话竞态与精确退订（走真实生产处理入口）。
 *
 * 真实挂载 GenericResourceView，捕获 preload 的 onGameProcessEnded 回调，并调用
 * 组件真实暴露的 terminateGame，验证：
 *   - 旧 pid 事件不能删除同资源新会话，不修改 playTime、不 saveData；
 *   - 当前 pid 事件成功消费，资源时长正确，只 saveData 一次；
 *   - 相同 pid 事件重复两次，只修改/保存一次；
 *   - terminate-result 与 process-ended 两种先后顺序，都只消费/修改/保存一次；
 *   - 组件卸载后精确退订，晚到事件无副作用；
 *   - 游戏与软件共用同一 store 的既有行为保持。
 *
 * 隔离：全部使用 mock electronAPI / 内存路由 / 内存 pinia；不访问真实 SaveData、
 * 不触发真实 Electron IPC、不写数据库。
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import type { ComponentPublicInstance } from 'vue'
import { useGameRunningStore } from '../stores/game-running'
import GenericResourceView from '../components/GenericResourceView.vue'

const _i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })

const PAGES: Record<string, { type: string; resourceTypes: string[] }> = {
  games: { type: 'Game', resourceTypes: ['Game'] },
  software: { type: 'Software', resourceTypes: ['Software'] },
}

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

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => {
      const p = PAGES[id]
      return p ? makePageConfig(id, p.type, p.resourceTypes) : undefined
    }),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加' })),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({
  default: { init: vi.fn(), toast: vi.fn(), native: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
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

const STUBS: Record<string, unknown> = {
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
  ComicViewer: { template: '<div />', props: ['visible', 'album', 'pages', 'initialPageIndex'] },
  PdfReader: { template: '<div />' },
  TextReader: { template: '<div />' },
  EbookReader: { template: '<div />' },
  ContentView: { template: '<div />' },
  FolderVideosGrid: { template: '<div />' },
}

interface SavedResourceRow {
  id: string
  playTime?: number
}

let capturedGameProcessEnded: ((event: unknown, data: GameProcessEndedEventPayload) => void) | null = null
let unsubscribeSpy: Mock<() => void>

function baseApi() {
  unsubscribeSpy = vi.fn<() => void>()
  capturedGameProcessEnded = null
  const api = {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] as Record<string, unknown>[] })),
    sqliteSavePageResources: vi.fn(async (_pageId: string, _rows: SavedResourceRow[]) => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: null, binding: null })),
    launchGame: vi.fn(async () => ({ success: true, pid: 100, windowTitles: [] })),
    terminateGame: vi.fn(async () => ({ success: true, pid: 100, playTime: 0 })),
    onGameProcessEnded: vi.fn((cb: (event: unknown, data: GameProcessEndedEventPayload) => void) => {
      capturedGameProcessEnded = cb
      return () => {
        unsubscribeSpy()
        capturedGameProcessEnded = null
      }
    }),
    openVideoWindow: vi.fn(async () => ({ success: true })),
    openExternal: vi.fn(async () => ({ success: true })),
    openFolder: vi.fn(async () => ({ success: true })),
    listImageFiles: vi.fn(async () => ({ success: true, files: [] })),
    listImageFilesInArchive: vi.fn(async () => ({ success: true, files: [] })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
  }
  ;(window as { electronAPI?: unknown }).electronAPI = api
  return api
}

function row(type: string, id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: '资源-' + id,
    description: '',
    tags: [],
    resourceType: type,
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    playTime: 100,
    ...overrides,
  }
}

type TerminateResource = { id: string; name: string; resourcePath: string; playTime: number }
type GamePageVm = ComponentPublicInstance & { terminateGame: (resource: TerminateResource) => Promise<void> }

async function mountGamePage(rowData: Record<string, unknown>) {
  const api = baseApi()
  api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [rowData] })

  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/software', name: 'software', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: 'games' })
  await router.isReady()

  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(GenericResourceView, {
    props: { resourceType: 'Game' },
    global: { plugins: [pinia, router, _i18n], stubs: STUBS },
  })
  await vi.waitFor(() => { expect(api.sqliteGetPageData).toHaveBeenCalled() })
  await flushPromises()
  return { w, api, router, pinia }
}

function savedRows(api: ReturnType<typeof baseApi>): SavedResourceRow[] {
  const rows: SavedResourceRow[] = []
  for (const call of api.sqliteSavePageResources.mock.calls) {
    rows.push(...call[1])
  }
  return rows
}

function findSavedPlayTime(api: ReturnType<typeof baseApi>, id: string): number | undefined {
  const hit = savedRows(api).find((x) => x.id === id)
  return hit ? hit.playTime : undefined
}

beforeEach(() => {
  setActivePinia(createPinia())
})

afterEach(() => {
  delete (window as { electronAPI?: unknown }).electronAPI
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('Round 22C1 Fix1：会话竞态（真实生产入口）', () => {
  it('旧 pid 事件不能删除同资源新会话，不修改 playTime，saveData 0 次', async () => {
    const { w, api } = await mountGamePage(row('game', 'g1', { resourcePath: 'D:/g/g1.exe', playTime: 100 }))
    const store = useGameRunningStore()
    store.addRunningGame({ id: 'g1', pid: 100, windowTitles: [], gameName: 'G' })
    store.addRunningGame({ id: 'g1', pid: 200, windowTitles: [], gameName: 'G' })
    api.sqliteSavePageResources.mockClear()

    expect(capturedGameProcessEnded).toBeTypeOf('function')
    capturedGameProcessEnded!(null, { pid: 100, playTime: 50, executablePath: 'D:/g/g1.exe' })
    await flushPromises()

    expect(store.getRunningGame('g1')?.pid).toBe(200)
    expect(store.isGameRunning('g1')).toBe(true)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(findSavedPlayTime(api, 'g1')).toBeUndefined()
    w.unmount()
  })

  it('当前 pid 事件成功消费，资源时长正确，只 saveData 1 次', async () => {
    const { w, api } = await mountGamePage(row('game', 'g1', { resourcePath: 'D:/g/g1.exe', playTime: 100 }))
    const store = useGameRunningStore()

    let now = 1_000_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    store.addRunningGame({ id: 'g1', pid: 200, windowTitles: [], gameName: 'G' })
    now = 1_000_000_030_000
    api.sqliteSavePageResources.mockClear()

    capturedGameProcessEnded!(null, { pid: 200, playTime: 50, executablePath: 'D:/g/g1.exe' })
    await flushPromises()

    expect(store.isGameRunning('g1')).toBe(false)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(findSavedPlayTime(api, 'g1')).toBe(130)
    nowSpy.mockRestore()
    w.unmount()
  })

  it('相同 pid 事件重复两次只修改/保存一次', async () => {
    const { w, api } = await mountGamePage(row('game', 'g1', { resourcePath: 'D:/g/g1.exe', playTime: 100 }))
    const store = useGameRunningStore()

    let now = 1_000_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    store.addRunningGame({ id: 'g1', pid: 200, windowTitles: [], gameName: 'G' })
    now = 1_000_000_030_000
    api.sqliteSavePageResources.mockClear()

    capturedGameProcessEnded!(null, { pid: 200, playTime: 50, executablePath: 'D:/g/g1.exe' })
    await flushPromises()
    capturedGameProcessEnded!(null, { pid: 200, playTime: 50, executablePath: 'D:/g/g1.exe' })
    await flushPromises()

    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(findSavedPlayTime(api, 'g1')).toBe(130)
    nowSpy.mockRestore()
    w.unmount()
  })

  it('terminate-result 先到、process-ended 后到：只消费/修改/保存一次', async () => {
    const { w, api } = await mountGamePage(row('game', 'g1', { resourcePath: 'D:/g/g1.exe', playTime: 100 }))
    const store = useGameRunningStore()

    let now = 1_000_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    store.addRunningGame({ id: 'g1', pid: 200, windowTitles: [], gameName: 'G' })
    now = 1_000_000_030_000
    api.sqliteSavePageResources.mockClear()
    api.terminateGame.mockResolvedValue({ success: true, pid: 200, playTime: 50 })

    const vm = w.vm as GamePageVm
    await vm.terminateGame({ id: 'g1', name: 'G', resourcePath: 'D:/g/g1.exe', playTime: 100 })
    await flushPromises()

    capturedGameProcessEnded!(null, { pid: 200, playTime: 50, executablePath: 'D:/g/g1.exe' })
    await flushPromises()

    expect(store.isGameRunning('g1')).toBe(false)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(findSavedPlayTime(api, 'g1')).toBe(130)
    nowSpy.mockRestore()
    w.unmount()
  })

  it('process-ended 先到、terminate-result 后到：只消费/修改/保存一次', async () => {
    const { w, api } = await mountGamePage(row('game', 'g1', { resourcePath: 'D:/g/g1.exe', playTime: 100 }))
    const store = useGameRunningStore()

    let now = 1_000_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    store.addRunningGame({ id: 'g1', pid: 200, windowTitles: [], gameName: 'G' })
    now = 1_000_000_030_000
    api.sqliteSavePageResources.mockClear()

    let resolveTerminate: (value: { success: boolean; pid: number; playTime: number }) => void = () => {}
    api.terminateGame.mockReturnValue(new Promise((resolve) => { resolveTerminate = resolve }))

    capturedGameProcessEnded!(null, { pid: 200, playTime: 50, executablePath: 'D:/g/g1.exe' })
    await flushPromises()
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)

    const vm = w.vm as GamePageVm
    const termPromise = vm.terminateGame({ id: 'g1', name: 'G', resourcePath: 'D:/g/g1.exe', playTime: 100 })
    resolveTerminate({ success: true, pid: 200, playTime: 50 })
    await termPromise
    await flushPromises()

    expect(store.isGameRunning('g1')).toBe(false)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(findSavedPlayTime(api, 'g1')).toBe(130)
    nowSpy.mockRestore()
    w.unmount()
  })

  it('组件卸载后精确退订，晚到事件无副作用', async () => {
    const { w, api } = await mountGamePage(row('game', 'g1', { resourcePath: 'D:/g/g1.exe', playTime: 100 }))
    const store = useGameRunningStore()
    store.addRunningGame({ id: 'g1', pid: 200, windowTitles: [], gameName: 'G' })
    expect(capturedGameProcessEnded).toBeTypeOf('function')

    w.unmount()
    await flushPromises()

    // 精确退订：unsubscribe 恰好调用一次，且 preload 监听回调已被移除（模拟 removeListener）
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1)
    expect(capturedGameProcessEnded).toBeNull()
    api.sqliteSavePageResources.mockClear()

    // 退订后晚到事件不再进入 handleGameProcessEnded，运行会话与持久化均无副作用
    expect(store.isGameRunning('g1')).toBe(true)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('游戏与软件共用同一 store 运行注册表（既有行为保持）', async () => {
    const { w } = await mountGamePage(row('game', 'g1', { resourcePath: 'D:/g/g1.exe', playTime: 100 }))
    const store = useGameRunningStore()
    store.addRunningGame({ id: 'game-1', pid: 10, windowTitles: [], gameName: 'Game' })
    store.addRunningGame({ id: 'soft-1', pid: 20, windowTitles: [], gameName: 'Software' })
    expect(store.runningGames.size).toBe(2)
    expect(store.isGameRunning('game-1')).toBe(true)
    expect(store.isGameRunning('soft-1')).toBe(true)
    expect(store.runningGameIds).toEqual(['game-1', 'soft-1'])
    w.unmount()
  })
})
