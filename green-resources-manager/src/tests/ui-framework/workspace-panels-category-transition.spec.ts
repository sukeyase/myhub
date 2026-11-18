import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { defineComponent, h, nextTick, type Component } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import type { WorkspaceLayoutPatch, WorkspaceLayoutPreference } from '../../utils/SaveManager'

const panelMemory = vi.hoisted(() => {
  const storage = new Map<string, WorkspaceLayoutPreference>()
  let nextLoad: Promise<WorkspaceLayoutPreference | null> | null = null
  const load = vi.fn(async (surfaceKey: string) => {
    const pending = nextLoad
    nextLoad = null
    if (pending !== null) return pending
    const saved = storage.get(surfaceKey)
    return saved === undefined ? null : { ...saved }
  })
  const save = vi.fn(async (surfaceKey: string, patch: WorkspaceLayoutPatch) => {
    storage.set(surfaceKey, { ...(storage.get(surfaceKey) ?? {}), ...patch })
    return true
  })
  const getSortSetting = vi.fn(async () => null)
  const saveSortSetting = vi.fn(async () => true)
  const loadSettings = vi.fn(async () => ({}))

  function reset(): void {
    storage.clear()
    nextLoad = null
    load.mockClear()
    save.mockClear()
    getSortSetting.mockClear()
    saveSortSetting.mockClear()
    loadSettings.mockClear()
  }

  return {
    storage,
    load,
    save,
    getSortSetting,
    saveSortSetting,
    loadSettings,
    setNextLoad(promise: Promise<WorkspaceLayoutPreference | null>): void {
      nextLoad = promise
    },
    reset,
  }
})

vi.mock('../../utils/SaveManager', () => ({
  default: {
    getWorkspaceLayout: panelMemory.load,
    saveWorkspaceLayout: panelMemory.save,
    getSortSetting: panelMemory.getSortSetting,
    saveSortSetting: panelMemory.saveSortSetting,
    loadSettings: panelMemory.loadSettings,
  },
}))

interface PageFixture {
  id: string
  fileName: string
  name: string
  icon: string
  resourceTypes: readonly string[]
}

const PAGE_FIXTURES: readonly PageFixture[] = [
  { id: 'games', fileName: 'GamePage.json', name: '游戏', icon: 'game', resourceTypes: ['Game'] },
  { id: 'images', fileName: 'ImagePage.json', name: '漫画', icon: 'manga', resourceTypes: ['Image', 'Manga'] },
  { id: 'novels', fileName: 'novelPage.json', name: '小说', icon: 'novel', resourceTypes: ['Novel'] },
]

function makePageConfig(fixture: PageFixture): Record<string, unknown> {
  return {
    id: fixture.id,
    name: fixture.name,
    icon: fixture.icon,
    description: '受控页面配置',
    settingsKey: fixture.id,
    defaultPageSize: 20,
    resourceTypes: [...fixture.resourceTypes],
    displayLayoutConfig: { minWidth: 80, maxWidth: 400 },
    sortOptions: [],
    emptyStateConfig: {
      icon: fixture.icon,
      title: '空',
      description: '空',
      buttonText: '添加',
      buttonAction: 'showAddDialog',
    },
    toolbarConfig: { items: [], sortOptions: [] },
    dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
    filterConfig: [],
  }
}

const PAGE_CONFIGS = new Map<string, Record<string, unknown>>(
  PAGE_FIXTURES.map((fixture): [string, Record<string, unknown>] => [
    fixture.id,
    makePageConfig(fixture),
  ]),
)

function makeControlledElectronApi(): Record<string, unknown> {
  const readJsonFile = vi.fn(async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return {
        success: true,
        data: PAGE_FIXTURES.map((fixture, order) => ({
          fileName: fixture.fileName,
          order: order + 1,
          isDefault: true,
          isHidden: false,
        })),
      }
    }
    const fixture = PAGE_FIXTURES.find(
      (candidate) => filePath === 'configs/pages/' + candidate.fileName,
    )
    if (fixture === undefined) return { success: false, error: 'controlled fixture path' }
    return { success: true, data: PAGE_CONFIGS.get(fixture.id) }
  })
  const sqliteGetPageData = vi.fn(async (pageId: string) => ({
    ok: true,
    data: pageId === 'games'
      ? [{
          id: 'panel-memory-game-1',
          resourceType: 'game',
          name: '受控游戏资源',
          description: '仅供组件回归使用',
          tags: [],
          resourcePath: '',
        }]
      : [],
  }))

  return {
    readJsonFile,
    writeJsonFile: vi.fn(async () => ({ success: true })),
    sqliteGetPageData,
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    folderMove: vi.fn(async () => ({ ok: true })),
    folderMoveResources: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: false })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: false, size: 0 })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    onFoldersChanged: vi.fn(() => () => undefined),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn(() => () => undefined),
    activityAdd: vi.fn(async () => ({ ok: true })),
  }
}

interface MountedWorkspace {
  wrapper: VueWrapper
  mountTarget: HTMLDivElement
}

interface TimerTraceEntry {
  kind: 'timeout' | 'interval'
  handle: unknown
  creationStack: string
  releaseStack: string | null
  fired: boolean
  released: boolean
}

const mountedWorkspaces: MountedWorkspace[] = []
const deferredCleanups: Array<() => void> = []
const matchMediaRestorers: Array<() => void> = []
const timerTraceEntries: TimerTraceEntry[] = []
let genericResourceView: Component | null = null
let resetWorkspacePanelSession: (() => void) | null = null
let previousElectronApi: PropertyDescriptor | undefined
let controlledElectronApi: Record<string, unknown> | null = null

function isTimerTraceEnabled(): boolean {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> }
  }
  return runtime.process?.env?.GRM_PANEL_MEMORY_TIMER_TRACE === '1'
}

function timerTraceStack(): string {
  return new Error('workspace panel timer trace').stack?.split('\n').slice(2, 9).join('\n') ?? 'stack unavailable'
}

function markTimerReleased(kind: TimerTraceEntry['kind'], handle: unknown): void {
  for (let index = timerTraceEntries.length - 1; index >= 0; index -= 1) {
    const entry = timerTraceEntries[index]
    if (entry.kind === kind && entry.handle === handle && !entry.released) {
      entry.released = true
      entry.releaseStack = timerTraceStack()
      return
    }
  }
}

function installTimerTrace(): void {
  if (!isTimerTraceEnabled()) return

  const originalSetTimeout = globalThis.setTimeout.bind(globalThis)
  const originalClearTimeout = globalThis.clearTimeout.bind(globalThis)
  const originalSetInterval = globalThis.setInterval.bind(globalThis)
  const originalClearInterval = globalThis.clearInterval.bind(globalThis)

  vi.spyOn(globalThis, 'setTimeout').mockImplementation((handler, timeout, ...args) => {
    const entry: TimerTraceEntry = {
      kind: 'timeout',
      handle: null,
      creationStack: timerTraceStack(),
      releaseStack: null,
      fired: false,
      released: false,
    }
    const observedHandler = function (
      this: ThisParameterType<typeof handler>,
      ...callbackArgs: Parameters<typeof handler>
    ): void {
      entry.fired = true
      handler.apply(this, callbackArgs)
    }
    const handle = originalSetTimeout(observedHandler, timeout, ...args)
    entry.handle = handle
    timerTraceEntries.push(entry)
    return handle
  })
  vi.spyOn(globalThis, 'clearTimeout').mockImplementation((handle) => {
    markTimerReleased('timeout', handle)
    return originalClearTimeout(handle)
  })
  vi.spyOn(globalThis, 'setInterval').mockImplementation((handler, timeout, ...args) => {
    const entry: TimerTraceEntry = {
      kind: 'interval',
      handle: null,
      creationStack: timerTraceStack(),
      releaseStack: null,
      fired: false,
      released: false,
    }
    const observedHandler = function (
      this: ThisParameterType<typeof handler>,
      ...callbackArgs: Parameters<typeof handler>
    ): void {
      entry.fired = true
      handler.apply(this, callbackArgs)
    }
    const handle = originalSetInterval(observedHandler, timeout, ...args)
    entry.handle = handle
    timerTraceEntries.push(entry)
    return handle
  })
  vi.spyOn(globalThis, 'clearInterval').mockImplementation((handle) => {
    markTimerReleased('interval', handle)
    return originalClearInterval(handle)
  })
}

function formatTimerTrace(): string {
  const pending = timerTraceEntries.filter((entry) => (
    !entry.released && (entry.kind === 'interval' || !entry.fired)
  ))
  const recentlyFinished = timerTraceEntries
    .filter((entry) => entry.released || (entry.kind === 'timeout' && entry.fired))
    .slice(-6)
  const describe = (entry: TimerTraceEntry, index: number): string => [
    `#${index + 1} ${entry.kind} handle=${String(entry.handle)} fired=${entry.fired} released=${entry.released}`,
    `created:\n${entry.creationStack}`,
    entry.releaseStack === null ? 'released: no clear call observed' : `released:\n${entry.releaseStack}`,
  ].join('\n')
  return [
    'timer trace pending entries:',
    pending.length === 0 ? 'no pending global timer was observed' : pending.map(describe).join('\n'),
    'recent completed timer lifecycles:',
    recentlyFinished.length === 0 ? 'none' : recentlyFinished.map(describe).join('\n'),
  ].join('\n')
}

function installDesktopMatchMedia(): void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  const matchMedia = (query: string): MediaQueryList => {
    const queryList = new EventTarget()
    Object.defineProperties(queryList, {
      matches: { configurable: true, enumerable: true, value: false },
      media: { configurable: true, enumerable: true, value: query },
      onchange: { configurable: true, enumerable: true, writable: true, value: null },
      addListener: { configurable: true, value: () => undefined },
      removeListener: { configurable: true, value: () => undefined },
    })
    return queryList as MediaQueryList
  }
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: matchMedia,
  })
  matchMediaRestorers.push(() => {
    if (previousDescriptor !== undefined) Object.defineProperty(window, 'matchMedia', previousDescriptor)
    else Reflect.deleteProperty(window, 'matchMedia')
  })
}

function deferred<T>(cleanupValue: T) {
  let resolvePromise: (value: T) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: T): void => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  deferredCleanups.push(() => resolve(cleanupValue))
  return { promise, resolve }
}

async function drainAsyncWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await vi.advanceTimersByTimeAsync(100)
  await flushPromises()
  await nextTick()
  await flushPromises()
}

const PassthroughBaseView = defineComponent({
  name: 'BaseView',
  setup(_props, { slots }) {
    return () => h('div', { class: 'panel-memory-base-view' }, slots.default?.())
  },
})

const MediaCardTrigger = defineComponent({
  name: 'MediaCard',
  emits: ['click'],
  setup(_props, { emit }) {
    return () => h(
      'button',
      {
        type: 'button',
        'data-testid': 'panel-memory-open-detail',
        onClick: () => emit('click'),
      },
      '打开资源详情',
    )
  },
})

const AppIconStub = defineComponent({
  name: 'AppIcon',
  setup(_props, { attrs }) {
    return () => h('span', { class: 'panel-memory-icon', ...attrs })
  },
})

const ResourceContextPanelStub = defineComponent({
  name: 'ResourceContextPanel',
  setup(_props, { slots }) {
    return () => h('section', { class: 'panel-memory-context-panel' }, [
      slots.actions?.(),
      slots.default?.(),
    ])
  },
})

const ResourceLibraryContextContentStub = defineComponent({
  name: 'ResourceLibraryContextContent',
  emits: ['close'],
  setup(_props, { emit }) {
    return () => h(
      'button',
      {
        type: 'button',
        'data-testid': 'panel-memory-release-detail',
        onClick: () => emit('close'),
      },
      '关闭详情请求',
    )
  },
})

const COMPONENT_STUBS = {
  default: true,
  RouterView: false,
  ResourcePanelMemoryRoute: false,
  GenericResourceView: false,
  AdaptiveWorkspaceShell: false,
  LibraryPageFrame: false,
  TypeCapsuleBar: false,
  ResourceLibraryCollection: false,
  ResourceCollectionGrid: false,
  ResourceListView: false,
  BaseView: PassthroughBaseView,
  MediaCard: MediaCardTrigger,
  AppIcon: AppIconStub,
  ResourceContextPanel: ResourceContextPanelStub,
  ResourceLibraryContextContent: ResourceLibraryContextContentStub,
}

interface WorkspaceHarness {
  wrapper: VueWrapper
  router: ReturnType<typeof createRouter>
}

function makeResourceRoute(
  pageId: string,
  resourceType: string,
  folderWindowScope?: Record<string, unknown>,
): Component {
  if (genericResourceView === null) throw new Error('GenericResourceView runtime was not loaded')
  const pageConfig = PAGE_CONFIGS.get(pageId)
  if (pageConfig === undefined) throw new Error('Missing controlled page config for ' + pageId)
  const viewProps: Record<string, unknown> = { pageConfig, resourceType }
  if (folderWindowScope !== undefined) viewProps.folderWindowScope = folderWindowScope
  const resourceView = genericResourceView
  // Each call creates a distinct component type so RouterView really unmounts
  // the prior GenericResourceView before mounting the next category.
  return defineComponent({
    name: 'ResourcePanelMemoryRoute',
    setup() {
      return () => h(resourceView, viewProps)
    },
    inheritAttrs: false,
  })
}

async function mountResourceWorkspace(startRoute = 'games'): Promise<WorkspaceHarness> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/games', name: 'games', component: makeResourceRoute('games', 'Game') },
      { path: '/images', name: 'images', component: makeResourceRoute('images', 'Manga') },
      { path: '/novels', name: 'novels', component: makeResourceRoute('novels', 'Novel') },
      {
        path: '/games/folder-window',
        name: 'folder-window',
        component: makeResourceRoute('games', 'Game', {
          folderId: 'controlled-folder-1',
          pageId: 'games',
        }),
      },
    ],
  })
  await router.push({ name: startRoute })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const mountTarget = document.createElement('div')
  mountTarget.dataset.testid = 'panel-memory-owned-root'
  document.body.append(mountTarget)
  let wrapper: VueWrapper
  try {
    wrapper = mount(RouterView, {
      attachTo: mountTarget,
      global: {
        plugins: [router, pinia, i18n],
        stubs: COMPONENT_STUBS,
      },
    })
  } catch (error) {
    mountTarget.remove()
    throw error
  }
  mountedWorkspaces.push({ wrapper, mountTarget })
  await drainAsyncWork()
  return { wrapper, router }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function shellFor(wrapper: VueWrapper): VueWrapper {
  const shell = wrapper.findComponent({ name: 'AdaptiveWorkspaceShell' })
  if (!shell.exists()) throw new Error('Expected the real AdaptiveWorkspaceShell in GenericResourceView')
  return shell
}

function shellBooleanProp(wrapper: VueWrapper, name: 'leftOpen' | 'rightOpen'): boolean {
  const props: unknown = shellFor(wrapper).props()
  if (!isRecord(props) || typeof props[name] !== 'boolean') {
    throw new Error('AdaptiveWorkspaceShell did not receive boolean ' + name)
  }
  return props[name]
}

function expectShellState(
  wrapper: VueWrapper,
  state: { leftOpen: boolean; rightOpen: boolean },
): void {
  expect(shellBooleanProp(wrapper, 'leftOpen')).toBe(state.leftOpen)
  expect(shellBooleanProp(wrapper, 'rightOpen')).toBe(state.rightOpen)
}

async function clickPanelToggle(
  wrapper: VueWrapper,
  side: 'left' | 'right',
): Promise<void> {
  const selector = '.adaptive-workspace-shell__toggle--' + side
  const toggle = wrapper.find(selector)
  if (!toggle.exists()) throw new Error('Missing real ' + side + ' panel toggle')
  const shell = shellFor(wrapper)
  const wasOpen = shellBooleanProp(wrapper, side === 'left' ? 'leftOpen' : 'rightOpen')
  await toggle.trigger('click')
  await drainAsyncWork()
  const eventName = side === 'left' ? 'update:leftOpen' : 'update:rightOpen'
  const events = shell.emitted(eventName) ?? []
  expect(events[events.length - 1]).toEqual([!wasOpen])
  expect(shellBooleanProp(wrapper, side === 'left' ? 'leftOpen' : 'rightOpen')).toBe(!wasOpen)
}

async function chooseCategory(
  harness: WorkspaceHarness,
  pageId: 'games' | 'images' | 'novels',
): Promise<void> {
  const select = harness.wrapper.find('[data-testid="type-capsule-compact"]')
  if (!select.exists()) throw new Error('Expected the real category selector on a resource page')
  await select.setValue(pageId)
  await drainAsyncWork()
  expect(harness.router.currentRoute.value.name).toBe(pageId)
}

async function openResourceDetail(wrapper: VueWrapper): Promise<void> {
  const card = wrapper.find('[data-testid="panel-memory-open-detail"]')
  if (!card.exists()) throw new Error('Expected the controlled game resource card')
  await card.trigger('click')
  await drainAsyncWork()
}

function savedSurfaceKeyFor(
  matches: (patch: WorkspaceLayoutPatch) => boolean,
): string {
  const call = panelMemory.save.mock.calls.find(([, patch]) => matches(patch))
  if (call === undefined) throw new Error('Expected an explicit panel choice to reach memory persistence')
  return call[0]
}

function expectResourceCategorySurface(key: string): void {
  expect(key.trim().length).toBeGreaterThan(0)
  expect(key).not.toBe('resource-library:aggregate')
}

async function initializeVueRendererWithOwnedFakeClock(): Promise<void> {
  const cleanupFailures: string[] = []
  const describeFailure = (error: unknown): string => (
    error instanceof Error ? error.message : String(error)
  )
  const cleanup = (label: string, action: () => void): void => {
    try {
      action()
    } catch (error) {
      cleanupFailures.push(label + ': ' + describeFailure(error))
    }
  }

  const mountTarget = document.createElement('div')
  mountTarget.dataset.testid = 'panel-memory-vue-initialization-root'
  let wrapper: VueWrapper | null = null
  let fakeTimersMayBeActive = false
  let preparationFailure: unknown = null

  try {
    if (document.body.childElementCount !== 0) {
      throw new Error('Unexpected DOM nodes remained before Vue renderer initialization')
    }

    fakeTimersMayBeActive = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    if (vi.getTimerCount() !== 0) {
      throw new Error('Expected no timers before the isolated Vue renderer initialization')
    }

    document.body.append(mountTarget)
    wrapper = mount(defineComponent({
      name: 'PanelMemoryVueRendererInitializationHost',
      render: () => h('div'),
    }), { attachTo: mountTarget })

    const rendererInitializationTimers = vi.getTimerCount()
    if (rendererInitializationTimers !== 1) {
      throw new Error(
        'Expected exactly one Vue renderer initialization timer, found ' + rendererInitializationTimers,
      )
    }

    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    await nextTick()
    if (vi.getTimerCount() !== 0) {
      throw new Error('Vue renderer initialization left timers after its verified 3000ms task')
    }
  } catch (error) {
    preparationFailure = error
  } finally {
    if (wrapper !== null) cleanup('unmount Vue initialization wrapper', () => wrapper?.unmount())
    cleanup('remove owned Vue initialization target', () => {
      if (mountTarget.parentElement === document.body) {
        document.body.removeChild(mountTarget)
      } else if (mountTarget.isConnected) {
        throw new Error('Owned Vue initialization target was moved outside document.body')
      }
    })
    if (fakeTimersMayBeActive) {
      cleanup('verify Vue initialization timers after unmount', () => {
        const remainingTimers = vi.getTimerCount()
        if (remainingTimers !== 0) {
          throw new Error('unreleased Vue initialization timers: ' + remainingTimers)
        }
      })
      cleanup('restore real timers after Vue initialization', () => vi.useRealTimers())
    }
    cleanup('verify Vue initialization DOM is empty', () => {
      if (document.body.childElementCount !== 0) {
        const remaining = Array.from(document.body.children)
          .map((element) => element.tagName + (element.className ? '.' + String(element.className) : ''))
          .join(', ')
        throw new Error('Unexpected DOM nodes remain after Vue initialization: ' + remaining)
      }
    })
  }

  const failures = [
    ...(preparationFailure === null
      ? []
      : ['Vue renderer initialization: ' + describeFailure(preparationFailure)]),
    ...cleanupFailures,
  ]
  if (failures.length > 0) throw new Error(failures.join('\n'))
}

beforeAll(async () => {
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  controlledElectronApi = makeControlledElectronApi()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: controlledElectronApi,
  })
  try {
    const { PageConfigLoader } = await import('../../configs/pages/PageConfigLoader')
    await PageConfigLoader.getInstance().ready()
    const { default: view } = await import('../../components/GenericResourceView.vue')
    genericResourceView = view
    const workspacePanels = await import('../../composables/useWorkspacePanels')
    resetWorkspacePanelSession = workspacePanels.__resetWorkspacePanelSessionForTest
    await initializeVueRendererWithOwnedFakeClock()
  } finally {
    if (previousElectronApi !== undefined) Object.defineProperty(window, 'electronAPI', previousElectronApi)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
})

beforeEach(() => {
  if (document.body.childElementCount !== 0) {
    throw new Error('Unexpected DOM nodes remained before the category panel test')
  }
  panelMemory.reset()
  timerTraceEntries.splice(0)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  installTimerTrace()
  installDesktopMatchMedia()
  if (controlledElectronApi === null) throw new Error('Controlled Electron API was not initialized')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: controlledElectronApi,
  })
  resetWorkspacePanelSession?.()
})

afterEach(async () => {
  const cleanupFailures: string[] = []
  const describeFailure = (error: unknown): string => (
    error instanceof Error ? error.message : String(error)
  )
  const cleanup = (label: string, action: () => void): void => {
    try {
      action()
    } catch (error) {
      cleanupFailures.push(label + ': ' + describeFailure(error))
    }
  }

  for (const workspace of mountedWorkspaces.splice(0).reverse()) {
    cleanup('unmount wrapper', () => workspace.wrapper.unmount())
    cleanup('remove owned mount target', () => {
      if (workspace.mountTarget.parentElement === document.body) {
        document.body.removeChild(workspace.mountTarget)
      } else if (workspace.mountTarget.isConnected) {
        throw new Error('Owned mount target was moved outside document.body')
      }
    })
  }
  for (const release of deferredCleanups.splice(0)) cleanup('release deferred load', release)
  try {
    await drainAsyncWork()
  } catch (error) {
    cleanupFailures.push('drain async work: ' + describeFailure(error))
  }
  for (const restore of matchMediaRestorers.splice(0).reverse()) {
    cleanup('restore matchMedia', restore)
  }
  if (resetWorkspacePanelSession !== null) {
    cleanup('reset panel session', resetWorkspacePanelSession)
  }
  cleanup('verify test DOM is empty', () => {
    if (document.body.childElementCount !== 0) {
      const remaining = Array.from(document.body.children)
        .map((element) => element.tagName + (element.className ? '.' + String(element.className) : ''))
        .join(', ')
      throw new Error('Unexpected DOM nodes remain: ' + remaining)
    }
  })
  const remainingTimers = vi.getTimerCount()
  if (remainingTimers !== 0) {
    cleanupFailures.push('unreleased timers: ' + remainingTimers)
    if (isTimerTraceEnabled()) cleanupFailures.push(formatTimerTrace())
  }
  cleanup('restore mocks', () => vi.restoreAllMocks())
  cleanup('restore real timers', () => vi.useRealTimers())
  cleanup('restore electronAPI', () => {
    if (previousElectronApi !== undefined) Object.defineProperty(window, 'electronAPI', previousElectronApi)
    else Reflect.deleteProperty(window, 'electronAPI')
  })
  if (cleanupFailures.length > 0) {
    throw new Error(cleanupFailures.join('\n'))
  }
})

describe('GenericResourceView category panel memory', () => {
  it('keeps a user-closed left panel closed across games, images, novels, and back to games', async () => {
    const harness = await mountResourceWorkspace()
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })

    await clickPanelToggle(harness.wrapper, 'left')
    expectShellState(harness.wrapper, { leftOpen: false, rightOpen: false })

    await chooseCategory(harness, 'images')
    expectShellState(harness.wrapper, { leftOpen: false, rightOpen: false })
    await chooseCategory(harness, 'novels')
    expectShellState(harness.wrapper, { leftOpen: false, rightOpen: false })
    await chooseCategory(harness, 'games')
    expectShellState(harness.wrapper, { leftOpen: false, rightOpen: false })

    const categoryKey = savedSurfaceKeyFor((patch) => patch.leftOpen === false)
    expectResourceCategorySurface(categoryKey)
    const loadedKeys = panelMemory.load.mock.calls.map(([key]) => key)
    expect(loadedKeys.length).toBeGreaterThanOrEqual(4)
    expect(loadedKeys.every((key) => key === categoryKey)).toBe(true)
  })

  it('remembers explicit right open and close choices, and a closed choice blocks detail requests', async () => {
    const harness = await mountResourceWorkspace()
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })

    await clickPanelToggle(harness.wrapper, 'right')
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: true })

    await chooseCategory(harness, 'images')
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: true })
    const categoryKey = savedSurfaceKeyFor((patch) => patch.rightOpen === true)
    expectResourceCategorySurface(categoryKey)
    await clickPanelToggle(harness.wrapper, 'right')
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })
    expect(savedSurfaceKeyFor((patch) => patch.rightOpen === false)).toBe(categoryKey)

    await chooseCategory(harness, 'novels')
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })
    await chooseCategory(harness, 'games')
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })
    await openResourceDetail(harness.wrapper)
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })

    const loadedKeys = panelMemory.load.mock.calls.map(([key]) => key)
    expect(loadedKeys.every((key) => key === categoryKey)).toBe(true)
  })

  it('keeps the untouched right default closed and releases an unchosen detail request', async () => {
    const harness = await mountResourceWorkspace()
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })

    await openResourceDetail(harness.wrapper)
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: true })
    const releaseDetail = harness.wrapper.find('[data-testid="panel-memory-release-detail"]')
    if (!releaseDetail.exists()) throw new Error('Expected the controlled detail close event')
    await releaseDetail.trigger('click')
    await drainAsyncWork()

    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })
    expect(panelMemory.save.mock.calls.some(([, patch]) => patch.rightOpen !== undefined)).toBe(false)
  })

  it('lets a manual close win over a late preference hydration', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    panelMemory.setNextLoad(load.promise)
    const harness = await mountResourceWorkspace()
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })

    await clickPanelToggle(harness.wrapper, 'left')
    expectShellState(harness.wrapper, { leftOpen: false, rightOpen: false })
    expect(panelMemory.load).toHaveBeenCalledTimes(1)
    load.resolve({ leftOpen: true })
    await drainAsyncWork()

    expectShellState(harness.wrapper, { leftOpen: false, rightOpen: false })
  })

  it('keeps aggregate and folder-window panel preferences separate from resource categories', async () => {
    panelMemory.storage.set('resource-library:aggregate', { leftOpen: false, rightOpen: true })
    const harness = await mountResourceWorkspace()
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })
    expect(panelMemory.load.mock.calls.some(([key]) => key === 'resource-library:aggregate')).toBe(false)

    await clickPanelToggle(harness.wrapper, 'left')
    expectShellState(harness.wrapper, { leftOpen: false, rightOpen: false })

    await harness.router.push({ name: 'folder-window' })
    await drainAsyncWork()
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })
    expect(harness.wrapper.find('[data-testid="type-capsule-compact"]').exists()).toBe(false)
    await clickPanelToggle(harness.wrapper, 'left')
    await clickPanelToggle(harness.wrapper, 'left')
    expectShellState(harness.wrapper, { leftOpen: true, rightOpen: false })

    await harness.router.push({ name: 'games' })
    await drainAsyncWork()
    expectShellState(harness.wrapper, { leftOpen: false, rightOpen: false })
    const leftCloseKeys = panelMemory.save.mock.calls
      .filter(([, patch]) => patch.leftOpen === false)
      .map(([key]) => key)
    expect(leftCloseKeys.length).toBeGreaterThanOrEqual(2)
    const categoryKey = leftCloseKeys[0]
    const folderWindowKey = leftCloseKeys[leftCloseKeys.length - 1]
    expectResourceCategorySurface(categoryKey)
    expect(folderWindowKey).not.toBe(categoryKey)
    expect(folderWindowKey).not.toBe('resource-library:aggregate')
    expect(panelMemory.storage.get(categoryKey)?.leftOpen).toBe(false)
    expect(panelMemory.storage.get('resource-library:aggregate')?.rightOpen).toBe(true)
  })
})
