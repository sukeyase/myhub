/**
 * GRV workspace-panels public exit-owner connection.
 *
 * The real GenericResourceView and useWorkspacePanels run against synthetic page
 * APIs. Only SaveManager's two public workspace-layout persistence methods are
 * typed spies; display children are shallow-stubbed. No reader is opened and no
 * database or real user data is accessed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import GenericResourceView from '../../components/GenericResourceView.vue'
import type { PageConfig, PageConfigLoader } from '../../configs/pages/PageConfigLoader.ts'
import type { useWorkspacePanels } from '../../composables/useWorkspacePanels'
import saveManager from '../../utils/SaveManager'
import type { WorkspaceLayoutPatch } from '../../utils/SaveManager'

type WorkspacePanelsExitOwner = Pick<
  ReturnType<typeof useWorkspacePanels>,
  'prepareExit' | 'abortExit' | 'commitExit'
>

interface PublicResourcePage {
  workspaceLeftOpen: boolean
  setWorkspaceLeftOpen(open: boolean): void
  getWorkspacePanelsExitOwner(): unknown
  getTextReaderExitOwner(): unknown
}

interface MountedView {
  vm: unknown
  unmount(): void
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

interface WorkspaceLayoutRequest {
  surfaceKey: string
  patch: WorkspaceLayoutPatch
}

interface SaveCapture {
  request: Deferred<WorkspaceLayoutRequest>
  gate: Deferred<boolean>
}

type GrvPageConfigLoader = Pick<
  PageConfigLoader,
  'getPageConfig' | 'getToolbarConfig' | 'getAllPageConfigs'
>

const PANEL_SURFACE_KEY = 'resource-library:categories'

const { NOVEL_PAGE_CONFIG } = vi.hoisted(() => {
  const pageConfig: PageConfig & {
    type: 'Novel'
    toolbarConfig: PageConfig['toolbarConfig'] & { addButtonText: string }
  } = {
    id: 'novels',
    name: '小说',
    icon: '',
    settingsKey: 'novels',
    defaultPageSize: 20,
    resourceTypes: ['Novel'],
    type: 'Novel',
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' }],
    emptyStateConfig: {
      icon: '',
      title: '暂无小说',
      description: '',
      buttonText: '添加',
      buttonAction: '',
    },
    filterConfig: [],
    dialogConfig: {
      addTitle: '添加小说',
      editTitle: '编辑小说',
      addButtonText: '添加',
      editButtonText: '保存',
    },
    toolbarConfig: { items: [], addButtonText: '添加小说' },
  }

  return { NOVEL_PAGE_CONFIG: pageConfig }
})

vi.mock('../../configs/pages/PageConfigLoader.ts', () => {
  const pageConfigLoader: GrvPageConfigLoader = {
    getPageConfig: vi.fn((id: string) => (id === 'novels' ? NOVEL_PAGE_CONFIG : undefined)),
    getToolbarConfig: vi.fn((id: string) => {
      const config = id === 'novels' ? NOVEL_PAGE_CONFIG : undefined
      if (!config) return null
      return {
        ...config.toolbarConfig,
        sortOptions: config.sortOptions,
        pageType: config.id,
      }
    }),
    getAllPageConfigs: vi.fn(() => [
      { config: NOVEL_PAGE_CONFIG, order: 0, isHidden: false, isDefault: true },
    ]),
  }

  return { pageConfigLoader }
})

const pendingExternal = new Set<Promise<unknown>>()
const deferredReleases = new Set<() => void>()
const mountedViews: MountedView[] = []
const routers: Router[] = []
const localeRestorers: Array<() => void> = []

let activeSaveCapture: SaveCapture | null = null
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousMutationObserverDescriptor: PropertyDescriptor | undefined
let previousResizeObserverDescriptor: PropertyDescriptor | undefined
let previousActivePinia: ReturnType<typeof getActivePinia>
let storageSnapshot: Array<[string, string]> = []

function trackExternal<T>(promise: Promise<T>): Promise<T> {
  pendingExternal.add(promise)
  void promise.then(
    () => pendingExternal.delete(promise),
    () => pendingExternal.delete(promise)
  )
  return promise
}

function createOwnedDeferred<T>(cleanupValue: T): Deferred<T> {
  let settled = false
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)

  const resolve = (value: T): void => {
    if (settled) return
    settled = true
    deferredReleases.delete(release)
    resolvePromise(value)
  }
  const reject = (reason: unknown): void => {
    if (settled) return
    settled = true
    deferredReleases.delete(release)
    rejectPromise(reason)
  }
  const release = (): void => resolve(cleanupValue)
  deferredReleases.add(release)
  return { promise, resolve, reject }
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function isPublicResourcePage(value: unknown): value is PublicResourcePage {
  if (!isObject(value)) return false
  return 'getWorkspacePanelsExitOwner' in value &&
    typeof value.getWorkspacePanelsExitOwner === 'function' &&
    'getTextReaderExitOwner' in value &&
    typeof value.getTextReaderExitOwner === 'function' &&
    'setWorkspaceLeftOpen' in value &&
    typeof value.setWorkspaceLeftOpen === 'function' &&
    'workspaceLeftOpen' in value &&
    typeof value.workspaceLeftOpen === 'boolean'
}

function isWorkspacePanelsExitOwner(value: unknown): value is WorkspacePanelsExitOwner {
  if (!isObject(value)) return false
  return 'prepareExit' in value &&
    typeof value.prepareExit === 'function' &&
    'abortExit' in value &&
    typeof value.abortExit === 'function' &&
    'commitExit' in value &&
    typeof value.commitExit === 'function'
}

function requirePublicPage(view: MountedView): PublicResourcePage {
  if (!isPublicResourcePage(view.vm)) {
    throw new Error('GRV public workspace-panel getter or left-panel setter is unavailable')
  }
  return view.vm
}

function requireWorkspacePanelsOwner(page: PublicResourcePage): WorkspacePanelsExitOwner {
  const owner = page.getWorkspacePanelsExitOwner()
  if (!isWorkspacePanelsExitOwner(owner)) {
    throw new Error('Expected the mounted GRV workspace-panels exit owner')
  }
  return owner
}

function captureStorage(storage: Storage): Array<[string, string]> {
  const snapshot: Array<[string, string]> = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key !== null) snapshot.push([key, storage.getItem(key) ?? ''])
  }
  return snapshot
}

function restoreDescriptor(target: object, key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
}

async function withDeadline<T>(promise: Promise<T>, label: string, timeoutMs = 1000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(label + ' exceeded the ' + timeoutMs + 'ms deadline')),
      timeoutMs
    )
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function drainExternal(): Promise<void> {
  const deadline = Date.now() + 1000
  while (pendingExternal.size > 0) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new Error('Synthetic external/public promise drain exceeded 1000ms')
    await withDeadline(
      Promise.allSettled(Array.from(pendingExternal)),
      'Synthetic external/public promise drain',
      remaining
    )
    await flushPromises()
  }
}

function createSyntheticElectronApi() {
  const pageDataRequested = createOwnedDeferred<void>(undefined)
  const api = {
    sqliteGetSettings: vi.fn(() =>
      trackExternal(Promise.resolve({ ok: true, settings: {} }))
    ),
    sqliteGetPageData: vi.fn((_pageId: string) => {
      pageDataRequested.resolve(undefined)
      return trackExternal(Promise.resolve({ ok: true, data: [] }))
    }),
    sqliteSavePageResources: vi.fn(() =>
      trackExternal(Promise.resolve({ ok: true }))
    ),
    folderList: vi.fn(() =>
      trackExternal(Promise.resolve({ ok: true, data: [] }))
    ),
    folderChildren: vi.fn(() =>
      trackExternal(Promise.resolve({ ok: true, data: [] }))
    ),
    folderGet: vi.fn(() =>
      trackExternal(Promise.resolve({ ok: true, data: null }))
    ),
    checkFileExists: vi.fn(() =>
      trackExternal(Promise.resolve({ exists: true }))
    ),
    getFileStats: vi.fn(() =>
      trackExternal(Promise.resolve({ success: true, size: 24 }))
    ),
    resolveResourcePath: vi.fn(() =>
      trackExternal(Promise.resolve({
        success: true,
        status: 'AVAILABLE',
        resolvedPath: 'C:/grm-owned-fixtures/unused',
        binding: null,
      }))
    ),
    activityAdd: vi.fn(() =>
      trackExternal(Promise.resolve({ ok: true, data: { id: 'synthetic-activity' } }))
    ),
    openExternal: vi.fn(() =>
      trackExternal(Promise.resolve({ success: true }))
    ),
    openFolder: vi.fn(() =>
      trackExternal(Promise.resolve({ success: true }))
    ),
    listImageFiles: vi.fn(() =>
      trackExternal(Promise.resolve({ success: true, files: [] }))
    ),
    listImageFilesInArchive: vi.fn(() =>
      trackExternal(Promise.resolve({ success: true, files: [] }))
    ),
    readJsonFile: vi.fn(() =>
      trackExternal(Promise.resolve({ success: false }))
    ),
    writeJsonFile: vi.fn(() =>
      trackExternal(Promise.resolve({ success: true }))
    ),
  }

  return { api, pageDataRequested }
}

function createSaveCapture(): SaveCapture {
  return {
    request: createOwnedDeferred<WorkspaceLayoutRequest>({
      surfaceKey: 'cleanup-only',
      patch: {},
    }),
    gate: createOwnedDeferred<boolean>(false),
  }
}

function installPanelPersistenceSpies() {
  const getWorkspaceLayout = vi.spyOn(saveManager, 'getWorkspaceLayout')
    .mockImplementation(() => trackExternal(Promise.resolve(null)))
  const saveWorkspaceLayout = vi.spyOn(saveManager, 'saveWorkspaceLayout')
    .mockImplementation((surfaceKey, patch) => {
      const capture = activeSaveCapture
      if (capture) capture.request.resolve({ surfaceKey, patch: { ...patch } })
      return trackExternal(capture?.gate.promise ?? Promise.resolve(true))
    })
  return { getWorkspaceLayout, saveWorkspaceLayout }
}

async function mountResourcePage() {
  const { api, pageDataRequested } = createSyntheticElectronApi()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/novels', name: 'novels', component: { template: '<div />' } },
    ],
  })
  routers.push(router)
  await router.push({ name: 'novels' })
  await router.isReady()

  const pinia = createPinia()
  setActivePinia(pinia)
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': {} },
    fallbackWarn: false,
    missingWarn: false,
  })
  const priorLocale = i18n.global.locale.value
  localeRestorers.push(() => {
    i18n.global.locale.value = priorLocale
  })

  const view = shallowMount(GenericResourceView, {
    props: { resourceType: 'Novel', pageConfig: NOVEL_PAGE_CONFIG },
    global: { plugins: [pinia, router, i18n] },
  })
  const mounted: MountedView = view
  mountedViews.push(mounted)

  await withDeadline(trackExternal(pageDataRequested.promise), 'GRV synthetic page-data request')
  await nextTick()
  await flushPromises()
  await drainExternal()

  return { api, view: mounted, page: requirePublicPage(mounted) }
}

function unmountView(view: MountedView): void {
  const index = mountedViews.indexOf(view)
  if (index >= 0) mountedViews.splice(index, 1)
  view.unmount()
}

function settlementFlag(promise: Promise<unknown>): () => boolean {
  let settled = false
  void promise.then(
    () => { settled = true },
    () => { settled = true }
  )
  return () => settled
}

beforeEach(() => {
  activeSaveCapture = null
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousMutationObserverDescriptor = Object.getOwnPropertyDescriptor(window, 'MutationObserver')
  previousResizeObserverDescriptor = Object.getOwnPropertyDescriptor(window, 'ResizeObserver')
  previousActivePinia = getActivePinia()
  storageSnapshot = captureStorage(window.localStorage)
})

afterEach(async () => {
  for (const view of mountedViews.splice(0).reverse()) view.unmount()
  for (const release of Array.from(deferredReleases)) release()

  try {
    await nextTick()
    await flushPromises()
    await drainExternal()
  } finally {
    for (const restoreLocale of localeRestorers.splice(0)) restoreLocale()
    routers.length = 0
    restoreDescriptor(window, 'electronAPI', previousElectronApiDescriptor)
    restoreDescriptor(window, 'MutationObserver', previousMutationObserverDescriptor)
    restoreDescriptor(window, 'ResizeObserver', previousResizeObserverDescriptor)
    window.localStorage.clear()
    for (const [key, value] of storageSnapshot) window.localStorage.setItem(key, value)
    setActivePinia(previousActivePinia)
    activeSaveCapture = null
    vi.restoreAllMocks()
  }
})

describe('GRV public workspace-panels exit owner', () => {
  it('returns the mounted owner without discovery I/O and reports disposed after actual unmount', async () => {
    const persistence = installPanelPersistenceSpies()
    const { api, view, page } = await mountResourcePage()
    expect(api.sqliteGetPageData).toHaveBeenCalledWith('novels')
    expect(persistence.getWorkspaceLayout).toHaveBeenCalledTimes(1)
    expect(persistence.getWorkspaceLayout).toHaveBeenCalledWith(PANEL_SURFACE_KEY)
    expect(persistence.saveWorkspaceLayout).not.toHaveBeenCalled()

    const callsAtReady = {
      get: persistence.getWorkspaceLayout.mock.calls.length,
      save: persistence.saveWorkspaceLayout.mock.calls.length,
    }
    const owner = requireWorkspacePanelsOwner(page)
    expect(page.getWorkspacePanelsExitOwner()).toBe(owner)
    expect(page.getWorkspacePanelsExitOwner()).toBe(owner)
    expect(page.getTextReaderExitOwner()).toBeNull()
    expect({
      get: persistence.getWorkspaceLayout.mock.calls.length,
      save: persistence.saveWorkspaceLayout.mock.calls.length,
    }).toEqual(callsAtReady)

    unmountView(view)
    const preparation = trackExternal(owner.prepareExit('grv-panels-after-unmount'))
    await expect(withDeadline(preparation, 'disposed panel-owner preparation'))
      .resolves.toEqual({ ok: false, code: 'EXIT_OWNER_DISPOSED' })
    expect({
      get: persistence.getWorkspaceLayout.mock.calls.length,
      save: persistence.saveWorkspaceLayout.mock.calls.length,
    }).toEqual(callsAtReady)
  })

  it('waits for the accepted public left preference save before prepare and commit without saving twice', async () => {
    const capture = createSaveCapture()
    activeSaveCapture = capture
    const persistence = installPanelPersistenceSpies()
    const { view, page } = await mountResourcePage()
    const owner = requireWorkspacePanelsOwner(page)
    const currentOpen = page.workspaceLeftOpen
    const nextOpen = !currentOpen

    page.setWorkspaceLeftOpen(nextOpen)
    expect(page.workspaceLeftOpen).toBe(nextOpen)
    const request = await withDeadline(trackExternal(capture.request.promise), 'real GRV left-panel preference request')
    expect(request).toEqual({
      surfaceKey: PANEL_SURFACE_KEY,
      patch: { leftOpen: nextOpen },
    })
    expect(persistence.saveWorkspaceLayout).toHaveBeenCalledTimes(1)
    expect(persistence.saveWorkspaceLayout).toHaveBeenCalledWith(
      PANEL_SURFACE_KEY,
      { leftOpen: nextOpen }
    )

    const ownerFromGetter = requireWorkspacePanelsOwner(page)
    expect(ownerFromGetter).toBe(owner)
    const attemptId = 'grv-panels-held-save'
    const preparation = owner.prepareExit(attemptId)
    trackExternal(preparation)
    expect(owner.prepareExit(attemptId)).toBe(preparation)
    const competing = trackExternal(owner.prepareExit('grv-panels-competing-save'))
    await expect(withDeadline(competing, 'competing panel-owner preparation'))
      .resolves.toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })

    const isPrepared = settlementFlag(preparation)
    await flushPromises()
    expect(isPrepared()).toBe(false)
    capture.gate.resolve(true)
    await expect(withDeadline(preparation, 'held panel preference preparation'))
      .resolves.toEqual({ ok: true })

    await expect(withDeadline(trackExternal(owner.commitExit(attemptId)), 'panel preference commit'))
      .resolves.toEqual({ ok: true })
    expect(persistence.saveWorkspaceLayout).toHaveBeenCalledTimes(1)

    unmountView(view)
    await nextTick()
    await flushPromises()
    await drainExternal()
    expect(persistence.saveWorkspaceLayout).toHaveBeenCalledTimes(1)
  })

  it('returns save-failed for both a false result and a rejected public save after the real choice is saved', async () => {
    const persistence = installPanelPersistenceSpies()

    const falseCase = createSaveCapture()
    activeSaveCapture = falseCase
    await exerciseFailedSave(falseCase, persistence, 'false-result', 'false')

    const rejectCase = createSaveCapture()
    activeSaveCapture = rejectCase
    await exerciseFailedSave(rejectCase, persistence, 'rejected-result', 'reject')
  })
})

async function exerciseFailedSave(
  capture: SaveCapture,
  persistence: ReturnType<typeof installPanelPersistenceSpies>,
  attemptSuffix: string,
  model: 'false' | 'reject'
): Promise<void> {
  const getCallsBeforeMount = persistence.getWorkspaceLayout.mock.calls.length
  const saveCallsBeforeChoice = persistence.saveWorkspaceLayout.mock.calls.length
  const { view, page } = await mountResourcePage()
  expect(persistence.getWorkspaceLayout.mock.calls.length).toBe(getCallsBeforeMount + 1)
  expect(persistence.getWorkspaceLayout).toHaveBeenLastCalledWith(PANEL_SURFACE_KEY)

  const currentOpen = page.workspaceLeftOpen
  const nextOpen = !currentOpen
  page.setWorkspaceLeftOpen(nextOpen)
  expect(page.workspaceLeftOpen).toBe(nextOpen)

  const request = await withDeadline(trackExternal(capture.request.promise), model + ' panel preference request')
  expect(request).toEqual({
    surfaceKey: PANEL_SURFACE_KEY,
    patch: { leftOpen: nextOpen },
  })
  expect(persistence.saveWorkspaceLayout.mock.calls.length).toBe(saveCallsBeforeChoice + 1)
  expect(persistence.saveWorkspaceLayout).toHaveBeenLastCalledWith(
    PANEL_SURFACE_KEY,
    { leftOpen: nextOpen }
  )

  const owner = requireWorkspacePanelsOwner(page)
  const preparation = trackExternal(owner.prepareExit('grv-panels-' + attemptSuffix))
  const isPrepared = settlementFlag(preparation)
  await flushPromises()
  expect(isPrepared()).toBe(false)

  if (model === 'false') {
    capture.gate.resolve(false)
  } else {
    capture.gate.reject(new Error('synthetic workspace preference rejection'))
  }

  await expect(withDeadline(preparation, model + ' panel save preparation'))
    .resolves.toEqual({ ok: false, code: 'WORKSPACE_SAVE_FAILED' })
  expect(persistence.saveWorkspaceLayout.mock.calls.length).toBe(saveCallsBeforeChoice + 1)

  unmountView(view)
  await nextTick()
  await flushPromises()
  await drainExternal()
  expect(persistence.saveWorkspaceLayout.mock.calls.length).toBe(saveCallsBeforeChoice + 1)
}

