import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, type Component, type Plugin } from 'vue'
import type { PageConfigLoader } from '../../configs/pages/PageConfigLoader'
import type { PageConfigManager } from '../../utils/PageConfigManager'

type ReadResult = { success: true; data: unknown } | { success: false; error?: string }
type WriteResult = { success: boolean; error?: string }
type PageOrderItem = { fileName: string; order: number; isDefault: boolean; isHidden: boolean }
type PageConfigFixture = {
  id: string
  name: string
  icon: string
  description: string
  settingsKey: string
  defaultPageSize: number
  resourceTypes: string[]
  displayLayoutConfig: { minWidth: number; maxWidth: number }
  sortOptions: Array<{ id: string; label: string; field: string; order: 'asc' | 'desc'; extensionSortFlag?: string }>
  emptyStateConfig: { icon: string; title: string; description: string; buttonText: string; buttonAction: string }
  toolbarConfig: { items: Array<{ type: string; label?: string; action?: string; icon?: string }>; sortOptions?: Array<{ id: string; label: string; field: string; order: 'asc' | 'desc' }>; pageType?: string }
  filterConfig: Array<{ key: string; title: string; filterType: string; params: Record<string, unknown>; isArray?: boolean }>
  dialogConfig: { addTitle: string; editTitle: string; addButtonText: string; editButtonText: string; enableEngineAutoDetect: boolean; enableScreenshotCover: boolean; extensionDialogFlag: string }
  showFolderVideosInDetail: boolean
  extensionMetadata: { owner: string; revision: number; pageId: string }
}
type ExitResult = { ok: true } | { ok: false; code: string }
type ExitApi = {
  prepareExit(id: string): Promise<ExitResult>
  commitExit(id: string): Promise<ExitResult>
  abortExit(id: string): ExitResult
}
type Phase = 'bootstrap' | 'business' | 'cleanup'
type Operation = { phase: Phase; kind: 'read' | 'write' | 'openFolder'; path: string; value?: unknown }
type OwnedDeferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
  settle(): void
  isSettled(): boolean
}
type QueuedWrite =
  | { path: string; result: WriteResult }
  | { path: string; error: Error }
  | { path: string; deferred: OwnedDeferred<WriteResult> }
type ReadGate = { deferred: OwnedDeferred<ReadResult>; path?: string; release(): void }

const PAGE_ORDER_PATH = 'configs/pages/pageOrder.json'
const GAMES_PATH = 'configs/pages/games.json'
const NOVELS_PATH = 'configs/pages/novels.json'
const WEBSITES_PATH = 'configs/pages/websites.json'
const BASE_PAGE_ORDER: PageOrderItem[] = [
  { fileName: 'games.json', order: 1, isDefault: true, isHidden: false },
  { fileName: 'novels.json', order: 2, isDefault: true, isHidden: true },
  { fileName: 'websites.json', order: 3, isDefault: false, isHidden: false },
]

const BASE_GAMES_CONFIG: PageConfigFixture = {
  id: 'games',
  name: '我的游戏库',
  icon: 'game',
  description: '游戏页面说明',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  displayLayoutConfig: { minWidth: 180, maxWidth: 420 },
  sortOptions: [
    { id: 'games-sort-name', label: '名称', field: 'name', order: 'asc', extensionSortFlag: 'keep-sort-metadata' },
    { id: 'games-sort-updated', label: '最近更新', field: 'updatedAt', order: 'desc' },
  ],
  emptyStateConfig: { icon: 'folder', title: '还没有游戏', description: '添加一个游戏开始整理', buttonText: '添加游戏', buttonAction: 'showAddDialog' },
  toolbarConfig: {
    items: [{ type: 'search', label: '搜索', action: 'search', icon: 'search' }],
    sortOptions: [
      { id: 'games-sort-name', label: '名称', field: 'name', order: 'asc' },
      { id: 'games-sort-updated', label: '最近更新', field: 'updatedAt', order: 'desc' },
    ],
    pageType: 'games',
  },
  filterConfig: [{ key: 'genre', title: '类型', filterType: 'multi', params: { options: ['RPG', 'Puzzle'], extensionFilterFlag: 'keep-filter-metadata' }, isArray: true }],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存', enableEngineAutoDetect: true, enableScreenshotCover: false, extensionDialogFlag: 'keep-dialog-metadata' },
  showFolderVideosInDetail: false,
  extensionMetadata: { owner: 'owned-memory-fixture', revision: 17, pageId: 'games' },
}

const BASE_NOVELS_CONFIG: PageConfigFixture = {
  ...BASE_GAMES_CONFIG,
  id: 'novels',
  name: '小说收藏',
  icon: 'novel',
  description: '小说页面说明',
  settingsKey: 'novels',
  resourceTypes: ['Novel'],
  emptyStateConfig: { ...BASE_GAMES_CONFIG.emptyStateConfig, title: '还没有小说' },
  toolbarConfig: { ...BASE_GAMES_CONFIG.toolbarConfig, pageType: 'novels' },
  dialogConfig: { ...BASE_GAMES_CONFIG.dialogConfig, extensionDialogFlag: 'novels-dialog-metadata' },
  extensionMetadata: { owner: 'owned-memory-fixture', revision: 23, pageId: 'novels' },
}

const BASE_WEBSITES_CONFIG: PageConfigFixture = {
  ...BASE_GAMES_CONFIG,
  id: 'websites',
  name: '课程站点',
  icon: 'website',
  description: '站点页面说明',
  settingsKey: 'websites',
  resourceTypes: ['Website'],
  emptyStateConfig: { ...BASE_GAMES_CONFIG.emptyStateConfig, title: '还没有站点' },
  toolbarConfig: { ...BASE_GAMES_CONFIG.toolbarConfig, pageType: 'websites' },
  dialogConfig: { ...BASE_GAMES_CONFIG.dialogConfig, extensionDialogFlag: 'websites-dialog-metadata' },
  extensionMetadata: { owner: 'owned-memory-fixture', revision: 31, pageId: 'websites' },
}

const configsByPath = new Map<string, PageConfigFixture>()
const operations: Operation[] = []
const queuedWrites: QueuedWrite[] = []
const ownedSettlers: Array<() => void> = []
let pageOrderData: PageOrderItem[] = []
let phase: Phase = 'bootstrap'
let nextReadGate: ReadGate | undefined
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let previousLocale = 'zh-CN'
let previousDocumentLanguage = ''
let previousSavedLanguage: string | null = null
let pageConfigLoader: PageConfigLoader | undefined
let pageConfigManager: PageConfigManager | undefined
let PageManagementSettings: Component | undefined
let PageConfigEditor: Component | undefined
let CategoryIconPicker: Component | undefined
let FunInput: Component | undefined
let FunSelect: Component | undefined
let i18nPlugin: Plugin | undefined
let successSink: ReturnType<typeof vi.spyOn> | undefined
let errorSink: ReturnType<typeof vi.spyOn> | undefined
let alertService: { success(message: string, title?: string): Promise<void>; error(message: string, title?: string): Promise<void> } | undefined
const wrappers: VueWrapper[] = []
const ownedContainers: HTMLElement[] = []

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readFixture(path: string): ReadResult {
  if (path === PAGE_ORDER_PATH) return { success: true, data: clone(pageOrderData) }
  const config = configsByPath.get(path)
  return config
    ? { success: true, data: clone(config) }
    : { success: false, error: `No owned memory fixture for ${path}` }
}

function persistFixtureWrite(path: string, value: unknown): void {
  if (path === PAGE_ORDER_PATH) {
    if (!Array.isArray(value)) throw new Error('Expected the owned pageOrder write to contain an array')
    pageOrderData = clone(value as PageOrderItem[])
    return
  }
  if (path === GAMES_PATH || path === NOVELS_PATH || path === WEBSITES_PATH) {
    if (typeof value !== 'object' || value === null) throw new Error('Expected the owned page config write to contain an object')
    configsByPath.set(path, clone(value as PageConfigFixture))
  }
}

function createOwnedDeferred<T>(fallback: T): OwnedDeferred<T> {
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let rejectPromise!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason?: unknown) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  const deferred: OwnedDeferred<T> = { promise, resolve, reject, settle: () => resolve(fallback), isSettled: () => settled }
  ownedSettlers.push(deferred.settle)
  return deferred
}

const electronApiFixture = {
  readJsonFile: vi.fn(async (path: string): Promise<ReadResult> => {
    operations.push({ phase, kind: 'read', path })
    if (nextReadGate && (!nextReadGate.path || nextReadGate.path === path)) {
      const gate = nextReadGate
      nextReadGate = undefined
      gate.path = path
      return gate.deferred.promise
    }
    return readFixture(path)
  }),
  writeJsonFile: vi.fn(async (path: string, value: unknown): Promise<WriteResult> => {
    operations.push({ phase, kind: 'write', path, value: clone(value) })
    const matchIndex = queuedWrites.findIndex((entry) => entry.path === path)
    const queued = matchIndex >= 0 ? queuedWrites.splice(matchIndex, 1)[0] : undefined
    if (queued && 'error' in queued) throw queued.error
    const result = queued && 'deferred' in queued
      ? await queued.deferred.promise
      : queued && 'result' in queued
        ? queued.result
        : { success: true }
    if (result.success) persistFixtureWrite(path, value)
    return result
  }),
  openFolder: vi.fn(async (path: string): Promise<void> => {
    operations.push({ phase, kind: 'openFolder', path })
  }),
}

function installElectronApiBeforeLoaderImport(): void {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (originalElectronApiDescriptor && !originalElectronApiDescriptor.configurable) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: electronApiFixture,
  })
}

function restoreElectronApi(): void {
  if (originalElectronApiDescriptor) Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
  else Reflect.deleteProperty(window, 'electronAPI')
  originalElectronApiDescriptor = undefined
}

function queueWriteResult(path: string, result: WriteResult): void {
  queuedWrites.push({ path, result })
}

function queueWriteError(path: string, error: Error): void {
  queuedWrites.push({ path, error })
}

function queueWriteDeferred(path: string, deferred: OwnedDeferred<WriteResult>): void {
  queuedWrites.push({ path, deferred })
}

function holdNextBusinessRead(): ReadGate {
  const deferred = createOwnedDeferred<ReadResult>({ success: false, error: 'Owned read gate was released during cleanup' })
  const gate: ReadGate = {
    deferred,
    release() {
      if (!gate.path) throw new Error('The owned read gate has not intercepted a real API read')
      deferred.resolve(readFixture(gate.path))
    },
  }
  nextReadGate = gate
  return gate
}

async function settleVueWork(): Promise<void> {
  for (let pass = 0; pass < 4; pass += 1) {
    await flushPromises()
    await nextTick()
  }
}

function requireComponent(value: Component | undefined, name: string): Component {
  if (!value) throw new Error(`The real ${name} module was not loaded`)
  return value
}

function requirePlugin(): Plugin {
  if (!i18nPlugin) throw new Error('The locale plugin was not loaded')
  return i18nPlugin
}

function mountPageManagement(attachTo?: HTMLElement): VueWrapper {
  const wrapper = mount(requireComponent(PageManagementSettings, 'PageManagementSettings'), {
    global: {
      plugins: [requirePlugin()],
      components: {
        FunInput: requireComponent(FunInput, 'FunInput'),
        FunSelect: requireComponent(FunSelect, 'FunSelect'),
      },
    },
    ...(attachTo ? { attachTo } : {}),
  })
  wrappers.push(wrapper)
  return wrapper
}

function isExitApi(value: unknown): value is ExitApi {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.prepareExit === 'function'
    && typeof record.commitExit === 'function'
    && typeof record.abortExit === 'function'
}

function requireParentExitApi(wrapper: VueWrapper): ExitApi {
  const instance: unknown = wrapper.vm
  if (!isExitApi(instance)) throw new Error('The real PageManagementSettings instance does not expose the complete exit API')
  return instance
}

function requireParentChildExitApi(wrapper: VueWrapper): ExitApi {
  const editorComponent = requireComponent(PageConfigEditor, 'PageConfigEditor')
  const childWrapper = wrapper.findComponent(editorComponent)
  if (!childWrapper.exists()) throw new Error('Expected the real mounted PageConfigEditor child')
  const actualChildProxy = childWrapper.getCurrentComponent().proxy
  if (!actualChildProxy) throw new Error('Expected the real child Vue public proxy')
  const refs = wrapper.vm.$refs
  if (typeof refs !== 'object' || refs === null) throw new Error('Expected the real parent Vue refs object')
  const parentRef = refs.editorRef
  if (parentRef !== actualChildProxy || !isExitApi(parentRef)) {
    throw new Error('The parent editorRef is not the actual child instance with all three public exit methods')
  }
  return parentRef
}

function requirePageNameInput(wrapper: VueWrapper): HTMLInputElement {
  const input = wrapper.find('input[placeholder="例如：我的收藏"]').element
  if (!(input instanceof HTMLInputElement)) throw new Error('Expected the real editor page-name input')
  return input
}

function requireAction(wrapper: VueWrapper, action: string) {
  const button = wrapper.find(`button[data-action="${action}"]`)
  if (!button.exists()) throw new Error(`Expected the existing ${action} button`)
  return button
}

function requireFirstSortLabelInput(wrapper: VueWrapper): HTMLInputElement {
  const root = wrapper.element
  if (!(root instanceof HTMLElement)) throw new Error('Expected the real page-management root element')
  const label = Array.from(root.querySelectorAll('label')).find((candidate): candidate is HTMLLabelElement => (
    candidate instanceof HTMLLabelElement && candidate.textContent?.includes('显示标签') === true
  ))
  if (!label?.htmlFor) throw new Error('Expected the existing sort-label control')
  const control = Array.from(root.querySelectorAll('input')).find((candidate): candidate is HTMLInputElement => (
    candidate instanceof HTMLInputElement && candidate.id === label.htmlFor
  ))
  if (!control) throw new Error('Expected the native sort-label input')
  return control
}

async function selectPageIcon(wrapper: VueWrapper, key: string): Promise<void> {
  const pickerComponent = requireComponent(CategoryIconPicker, 'CategoryIconPicker')
  const picker = wrapper.findAllComponents(pickerComponent)[0]
  if (!picker) throw new Error('Expected the real page icon picker')
  const button = picker.findAll('button.category-icon-picker__choice').find((candidate) => (
    candidate.find(`svg.app-icon[data-icon-key="${key}"]`).exists()
  ))
  if (!button) throw new Error(`Expected the public icon choice ${key}`)
  await button.trigger('click')
}

function businessOperations(kind?: Operation['kind']): Operation[] {
  return operations.filter((operation) => operation.phase === 'business' && (!kind || operation.kind === kind))
}

function requirePageConfigManager(): PageConfigManager {
  if (!pageConfigManager) throw new Error('The real pageConfigManager singleton was not loaded')
  return pageConfigManager
}

function findPageRow(wrapper: VueWrapper, name: string) {
  const row = wrapper.findAll('.page-item').find((candidate) => candidate.text().includes(name))
  if (!row) throw new Error(`Expected the rendered page row ${name}`)
  return row
}

async function openEditorForPage(wrapper: VueWrapper, name: string): Promise<VueWrapper> {
  await findPageRow(wrapper, name).get('button[aria-label="编辑页面"]').trigger('click')
  await settleVueWork()
  const child = wrapper.findComponent(requireComponent(PageConfigEditor, 'PageConfigEditor'))
  if (!child.exists()) throw new Error('Expected the actual editor after selecting a page')
  const childProps: unknown = child.props()
  if (typeof childProps !== 'object' || childProps === null || !('visible' in childProps)) {
    throw new Error('The actual editor props do not expose visible')
  }
  expect(childProps.visible).toBe(true)
  return child
}

function requireDirectoryButton(wrapper: VueWrapper) {
  const button = wrapper.findAll('button').find((candidate) => candidate.text().includes('打开配置目录'))
  if (!button) throw new Error('Expected the public open-config-folder control')
  return button
}

async function runSuccessfulOrderAttempt(
  wrapper: VueWrapper,
  id: string,
  expectedOrder: PageOrderItem[],
  action: () => Promise<void>,
): Promise<void> {
  const write = createOwnedDeferred<WriteResult>({ success: true })
  const reloadRead = holdNextBusinessRead()
  const writeCountBefore = businessOperations('write').filter((operation) => operation.path === PAGE_ORDER_PATH).length
  queueWriteDeferred(PAGE_ORDER_PATH, write)
  const updatedCountBefore = wrapper.emitted('pages-updated')?.length ?? 0
  await action()
  await nextTick()
  const pageOrderWrites = businessOperations('write').filter((operation) => operation.path === PAGE_ORDER_PATH)
  expect(pageOrderWrites).toHaveLength(writeCountBefore + 1)
  expect(pageOrderWrites[pageOrderWrites.length - 1]?.value).toEqual(expectedOrder)

  let prepareSettled = false
  const preparation = requireParentExitApi(wrapper).prepareExit(id).then((result) => {
    prepareSettled = true
    return result
  })
  await settleVueWork()
  expect(prepareSettled).toBe(false)
  write.resolve({ success: true })
  await settleVueWork()
  expect(reloadRead.path).toBe(PAGE_ORDER_PATH)
  expect(prepareSettled).toBe(false)
  reloadRead.release()
  await settleVueWork()
  expect(await preparation).toEqual({ ok: true })
  expect((wrapper.emitted('pages-updated')?.length ?? 0)).toBe(updatedCountBefore + 1)
  expect(requireParentExitApi(wrapper).abortExit(id)).toEqual({ ok: true })
}

function detachWrapper(wrapper: VueWrapper): void {
  wrapper.unmount()
  const index = wrappers.indexOf(wrapper)
  if (index >= 0) wrappers.splice(index, 1)
}

beforeEach(async () => {
  vi.resetModules()
  operations.splice(0)
  queuedWrites.splice(0)
  ownedSettlers.splice(0)
  configsByPath.clear()
  configsByPath.set(GAMES_PATH, clone(BASE_GAMES_CONFIG))
  configsByPath.set(NOVELS_PATH, clone(BASE_NOVELS_CONFIG))
  configsByPath.set(WEBSITES_PATH, clone(BASE_WEBSITES_CONFIG))
  pageOrderData = clone(BASE_PAGE_ORDER)
  phase = 'bootstrap'
  nextReadGate = undefined
  previousDocumentLanguage = document.documentElement.lang
  previousSavedLanguage = localStorage.getItem('app-language')
  installElectronApiBeforeLoaderImport()
  electronApiFixture.readJsonFile.mockClear()
  electronApiFixture.writeJsonFile.mockClear()
  electronApiFixture.openFolder.mockClear()

  const loaderModule = await import('../../configs/pages/PageConfigLoader')
  pageConfigLoader = loaderModule.pageConfigLoader
  await pageConfigLoader.ready()
  const managerModule = await import('../../utils/PageConfigManager')
  pageConfigManager = managerModule.pageConfigManager
  const localeModule = await import('../../locales')
  i18nPlugin = localeModule.default
  previousLocale = localeModule.getCurrentLanguage()
  localeModule.setLanguage('zh-CN')
  const alertModule = await import('../../utils/AlertService.ts')
  const alerts = alertModule.default
  alertService = alerts
  successSink = vi.spyOn(alerts, 'success').mockResolvedValue(undefined)
  errorSink = vi.spyOn(alerts, 'error').mockResolvedValue(undefined)
  PageConfigEditor = (await import('../../components/PageConfigEditor.vue')).default
  CategoryIconPicker = (await import('../../components/category/CategoryIconPicker.vue')).default
  FunInput = (await import('../../fun-ui/basic/Input/FunInput.vue')).default
  FunSelect = (await import('../../fun-ui/data-input/Select/FunSelect.vue')).default
  PageManagementSettings = (await import('../../components/settings/PageManagementSettings.vue')).default
  phase = 'business'
})

afterEach(async () => {
  for (const wrapper of wrappers.splice(0).reverse()) wrapper.unmount()
  for (const settle of ownedSettlers.splice(0).reverse()) settle()
  await settleVueWork()
  for (const container of ownedContainers.splice(0).reverse()) container.remove()

  successSink?.mockRestore()
  errorSink?.mockRestore()
  successSink = undefined
  errorSink = undefined
  if (alertService) {
    const localeModule = await import('../../locales')
    localeModule.setLanguage(previousLocale)
  }
  if (previousSavedLanguage === null) localStorage.removeItem('app-language')
  else localStorage.setItem('app-language', previousSavedLanguage)
  document.documentElement.lang = previousDocumentLanguage
  restoreElectronApi()
  pageConfigLoader = undefined
  pageConfigManager = undefined
  PageManagementSettings = undefined
  PageConfigEditor = undefined
  CategoryIconPicker = undefined
  FunInput = undefined
  FunSelect = undefined
  i18nPlugin = undefined
  alertService = undefined
})

describe('PageManagementSettings exit preparation with the real child, manager, and loader', () => {
  it('waits for real move, hide, and drag writes through the pageOrder reload before becoming ready', async () => {
    const wrapper = mountPageManagement()
    await settleVueWork()
    expect((await requirePageConfigManager().getPages()).map((page) => page.id)).toEqual(['games', 'novels', 'websites'])

    await runSuccessfulOrderAttempt(wrapper, 'move-up', [
      { fileName: 'novels.json', order: 1, isDefault: true, isHidden: true },
      { fileName: 'games.json', order: 2, isDefault: true, isHidden: false },
      { fileName: 'websites.json', order: 3, isDefault: false, isHidden: false },
    ], async () => findPageRow(wrapper, '小说收藏').get('button[aria-label="上移页面"]').trigger('click'))

    await runSuccessfulOrderAttempt(wrapper, 'move-down', [
      { fileName: 'games.json', order: 1, isDefault: true, isHidden: false },
      { fileName: 'novels.json', order: 2, isDefault: true, isHidden: true },
      { fileName: 'websites.json', order: 3, isDefault: false, isHidden: false },
    ], async () => findPageRow(wrapper, '小说收藏').get('button[aria-label="下移页面"]').trigger('click'))

    await runSuccessfulOrderAttempt(wrapper, 'hide-page', [
      { fileName: 'games.json', order: 1, isDefault: true, isHidden: false },
      { fileName: 'novels.json', order: 2, isDefault: true, isHidden: true },
      { fileName: 'websites.json', order: 3, isDefault: false, isHidden: true },
    ], async () => findPageRow(wrapper, '课程站点').get('button[aria-label="隐藏页面"]').trigger('click'))

    await runSuccessfulOrderAttempt(wrapper, 'drag-drop', [
      { fileName: 'novels.json', order: 1, isDefault: true, isHidden: true },
      { fileName: 'websites.json', order: 2, isDefault: false, isHidden: true },
      { fileName: 'games.json', order: 3, isDefault: true, isHidden: false },
    ], async () => {
      const dragHandle = findPageRow(wrapper, '我的游戏库').get('.page-drag-handle').element
      const dropTarget = findPageRow(wrapper, '课程站点').element
      dragHandle.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }))
      dropTarget.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
    })

    expect(businessOperations('write').filter((operation) => operation.path === PAGE_ORDER_PATH)).toHaveLength(4)
    expect(wrapper.emitted('pages-updated')).toHaveLength(4)

    const updatesBeforeFailures = wrapper.emitted('pages-updated')?.length ?? 0
    const parentApi = requireParentExitApi(wrapper)
    queueWriteResult(PAGE_ORDER_PATH, { success: false, error: 'owned false pageOrder result' })
    await findPageRow(wrapper, '小说收藏').get('button[aria-label="显示页面"]').trigger('click')
    await settleVueWork()
    expect(businessOperations('write').filter((operation) => operation.path === PAGE_ORDER_PATH)).toHaveLength(5)
    expect(wrapper.emitted('pages-updated')?.length ?? 0).toBe(updatesBeforeFailures)
    expect(findPageRow(wrapper, '小说收藏').text()).toContain('已隐藏')
    expect(await parentApi.prepareExit('false-page-order')).toEqual({ ok: false, code: 'SAVE_FAILED' })

    queueWriteError(PAGE_ORDER_PATH, new Error('owned rejected pageOrder result'))
    await findPageRow(wrapper, '小说收藏').get('button[aria-label="显示页面"]').trigger('click')
    await settleVueWork()
    expect(businessOperations('write').filter((operation) => operation.path === PAGE_ORDER_PATH)).toHaveLength(6)
    expect(wrapper.emitted('pages-updated')?.length ?? 0).toBe(updatesBeforeFailures)
    expect(await parentApi.prepareExit('rejected-page-order')).toEqual({ ok: false, code: 'SAVE_FAILED' })
  })

  it('waits for the actual child config save and its parent reload event without fabricating a write result', async () => {
    const wrapper = mountPageManagement()
    await settleVueWork()
    const child = await openEditorForPage(wrapper, '我的游戏库')
    const childApi = requireParentChildExitApi(wrapper)
    await child.find('input[placeholder="例如：我的收藏"]').setValue('真实保存后的游戏库')
    await selectPageIcon(child, 'manga')
    const write = createOwnedDeferred<WriteResult>({ success: true })
    const reloadRead = holdNextBusinessRead()
    const prompt = createOwnedDeferred<void>(undefined)
    successSink?.mockImplementation(() => prompt.promise)
    queueWriteDeferred(GAMES_PATH, write)

    await requireAction(child, 'page-config-save').trigger('click')
    await nextTick()
    const parentPreparation = requireParentExitApi(wrapper).prepareExit('child-save')
    await settleVueWork()
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(1)
    expect(wrapper.emitted('pages-updated')).toBeUndefined()

    write.resolve({ success: true })
    await settleVueWork()
    expect(reloadRead.path).toBeDefined()
    expect(reloadRead.path === GAMES_PATH || reloadRead.path === PAGE_ORDER_PATH).toBe(true)
    expect(successSink).not.toHaveBeenCalled()
    reloadRead.release()
    await settleVueWork()

    expect(await parentPreparation).toEqual({ ok: true })
    expect(requireParentChildExitApi(wrapper)).toBe(childApi)
    const expectedConfig: PageConfigFixture = {
      ...clone(BASE_GAMES_CONFIG),
      name: '真实保存后的游戏库',
      icon: 'manga',
    }
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH).map((operation) => operation.value))
      .toEqual([expectedConfig])
    expect(findPageRow(wrapper, '真实保存后的游戏库').exists()).toBe(true)
    expect(wrapper.emitted('pages-updated')).toHaveLength(1)
    expect(successSink).toHaveBeenCalledTimes(1)
    expect(prompt.isSettled()).toBe(false)
    expect(requireParentExitApi(wrapper).abortExit('child-save')).toEqual({ ok: true })
    prompt.resolve(undefined)
    await settleVueWork()
  })

  it('freezes parent commands and a real child draft while readonly prepare performs no automatic save', async () => {
    const wrapper = mountPageManagement()
    await settleVueWork()
    const child = await openEditorForPage(wrapper, '我的游戏库')
    const parentApi = requireParentExitApi(wrapper)
    const childApi = requireParentChildExitApi(wrapper)
    await child.find('input[placeholder="例如：我的收藏"]').setValue('父级退出期间的未确认草稿')
    const rowsBeforePrepare = wrapper.findAll('.page-item').map((row) => row.text())
    expect(await parentApi.prepareExit('readonly-parent')).toEqual({ ok: true })
    expect(businessOperations('write')).toHaveLength(0)

    expect(wrapper.findAll('.page-item button').every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    expect(wrapper.findAll('.page-drag-handle').every((handle) => handle.attributes('draggable') === 'false')).toBe(true)
    expect(requireDirectoryButton(wrapper).attributes('disabled')).toBeDefined()
    expect(requirePageNameInput(child).disabled).toBe(true)
    expect(requireAction(child, 'page-config-save').attributes('disabled')).toBeDefined()
    expect(requireAction(child, 'page-config-cancel').attributes('disabled')).toBeDefined()
    expect(requireAction(child, 'page-config-close').attributes('disabled')).toBeDefined()
    expect(child.findAll('.category-icon-picker__choice').every((button) => button.attributes('disabled') !== undefined)).toBe(true)

    const dragHandle = findPageRow(wrapper, '我的游戏库').get('.page-drag-handle').element
    const dropTarget = findPageRow(wrapper, '课程站点').element
    dragHandle.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }))
    dropTarget.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
    await settleVueWork()
    expect(wrapper.findAll('.page-item').map((row) => row.text())).toEqual(rowsBeforePrepare)
    expect(businessOperations('write')).toHaveLength(0)
    expect(electronApiFixture.openFolder).not.toHaveBeenCalled()

    expect(parentApi.abortExit('readonly-parent')).toEqual({ ok: true })
    await nextTick()
    expect(requireParentChildExitApi(wrapper)).toBe(childApi)
    expect(requirePageNameInput(child).disabled).toBe(false)
    expect(requirePageNameInput(child).value).toBe('父级退出期间的未确认草稿')
    expect(businessOperations('write')).toHaveLength(0)
  })

  it('cancels A without releasing B across real order and child writes, and keeps a settled failure until retry', async () => {
    const wrapper = mountPageManagement()
    await settleVueWork()
    const parentApi = requireParentExitApi(wrapper)
    const orderWrite = createOwnedDeferred<WriteResult>({ success: true })
    const orderReload = holdNextBusinessRead()
    queueWriteDeferred(PAGE_ORDER_PATH, orderWrite)
    await findPageRow(wrapper, '小说收藏').get('button[aria-label="上移页面"]').trigger('click')
    await nextTick()
    const orderAttemptA = parentApi.prepareExit('order-A')
    expect(parentApi.abortExit('order-A')).toEqual({ ok: true })
    let orderAttemptBSettled = false
    const orderAttemptB = parentApi.prepareExit('order-B').then((result) => {
      orderAttemptBSettled = true
      return result
    })
    expect(parentApi.abortExit('order-A')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    orderWrite.resolve({ success: true })
    await settleVueWork()
    expect(orderReload.path).toBe(PAGE_ORDER_PATH)
    expect(orderAttemptBSettled).toBe(false)
    orderReload.release()
    await settleVueWork()
    expect(await orderAttemptA).toEqual({ ok: false, code: 'CANCELLED' })
    expect(await orderAttemptB).toEqual({ ok: true })
    expect(parentApi.abortExit('order-B')).toEqual({ ok: true })
    await nextTick()
    expect(findPageRow(wrapper, '我的游戏库').get('button[aria-label="编辑页面"]').attributes('disabled')).toBeUndefined()
    expect(businessOperations('write').filter((operation) => operation.path === PAGE_ORDER_PATH)).toHaveLength(1)

    const child = await openEditorForPage(wrapper, '我的游戏库')
    const childApi = requireParentChildExitApi(wrapper)
    await child.find('input[placeholder="例如：我的收藏"]').setValue('孩子写入 A 到 B')
    const childWrite = createOwnedDeferred<WriteResult>({ success: true })
    const childReload = holdNextBusinessRead()
    queueWriteDeferred(GAMES_PATH, childWrite)
    await requireAction(child, 'page-config-save').trigger('click')
    await nextTick()
    const childAttemptA = parentApi.prepareExit('child-A')
    expect(parentApi.abortExit('child-A')).toEqual({ ok: true })
    let childAttemptBSettled = false
    const childAttemptB = parentApi.prepareExit('child-B').then((result) => {
      childAttemptBSettled = true
      return result
    })
    expect(parentApi.abortExit('child-A')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    childWrite.resolve({ success: true })
    await settleVueWork()
    expect(childReload.path).toBeDefined()
    expect(childAttemptBSettled).toBe(false)
    childReload.release()
    await settleVueWork()
    expect(await childAttemptA).toEqual({ ok: false, code: 'CANCELLED' })
    expect(await childAttemptB).toEqual({ ok: true })
    expect(parentApi.abortExit('child-B')).toEqual({ ok: true })
    await nextTick()
    expect(requireParentChildExitApi(wrapper)).toBe(childApi)
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(1)

    queueWriteResult(GAMES_PATH, { success: false, error: 'owned failed retry' })
    await requireAction(child, 'page-config-save').trigger('click')
    await settleVueWork()
    expect(await parentApi.prepareExit('failed-child-save')).toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(await parentApi.prepareExit('failure-remains-after-read')).toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(2)

    queueWriteError(GAMES_PATH, new Error('owned rejected retry'))
    await requireAction(child, 'page-config-save').trigger('click')
    await settleVueWork()
    expect(await parentApi.prepareExit('rejected-child-save')).toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(await parentApi.prepareExit('failure-remains-after-reject')).toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(3)

    queueWriteResult(GAMES_PATH, { success: true })
    await requireAction(child, 'page-config-save').trigger('click')
    await settleVueWork()
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(4)
    expect(await parentApi.prepareExit('successful-explicit-retry')).toEqual({ ok: true })
    expect(parentApi.abortExit('successful-explicit-retry')).toEqual({ ok: true })
    expect(errorSink).toHaveBeenCalledTimes(2)
    expect(successSink).toHaveBeenCalledTimes(2)
  })

  it('commits a ready parent only after the actual child and preserves the mounted DOM and focus', async () => {
    const container = document.createElement('div')
    const sentinel = document.createElement('button')
    sentinel.textContent = 'owned focus sentinel'
    document.body.append(container, sentinel)
    ownedContainers.push(container, sentinel)
    sentinel.focus()
    const wrapper = mountPageManagement(container)
    await settleVueWork()
    const child = await openEditorForPage(wrapper, '我的游戏库')
    await child.find('input[placeholder="例如：我的收藏"]').setValue('commit 不应保存的草稿')
    const parentApi = requireParentExitApi(wrapper)
    const childApi = requireParentChildExitApi(wrapper)
    expect(await parentApi.prepareExit('parent-ready')).toEqual({ ok: true })
    expect(businessOperations('write')).toHaveLength(0)

    const firstCommit = parentApi.commitExit('parent-ready')
    const sameCommit = parentApi.commitExit('parent-ready')
    expect(sameCommit).toBe(firstCommit)
    expect(parentApi.abortExit('parent-ready')).toEqual({ ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' })
    expect(await firstCommit).toEqual({ ok: true })

    expect(wrapper.exists()).toBe(true)
    expect(child.exists()).toBe(true)
    expect(childApi).toBe(requireParentChildExitApi(wrapper))
    expect(wrapper.emitted('pages-updated')).toBeUndefined()
    expect(child.emitted('close')).toBeUndefined()
    expect(child.emitted('save')).toBeUndefined()
    expect(requirePageNameInput(child).value).toBe('commit 不应保存的草稿')
    expect(businessOperations('write')).toHaveLength(0)
    expect(await parentApi.prepareExit('after-ended')).toEqual({ ok: false, code: 'EXIT_PAGE_MANAGEMENT_ENDED' })
    expect(await childApi.prepareExit('after-parent-ended')).toEqual({ ok: false, code: 'EXIT_PAGE_CONFIG_EDITOR_ENDED' })
    expect(document.activeElement).toBe(sentinel)
  })

  it('cancels late order and editor work on unmount without affecting another real parent owner', async () => {
    const sentinel = document.createElement('button')
    sentinel.textContent = 'owned external sentinel'
    document.body.append(sentinel)
    ownedContainers.push(sentinel)
    sentinel.focus()

    const ownerAContainer = document.createElement('div')
    const ownerBContainer = document.createElement('div')
    document.body.append(ownerAContainer, ownerBContainer)
    ownedContainers.push(ownerAContainer, ownerBContainer)
    const ownerA = mountPageManagement(ownerAContainer)
    const ownerB = mountPageManagement(ownerBContainer)
    await settleVueWork()
    const ownerAApi = requireParentExitApi(ownerA)
    const ownerBApi = requireParentExitApi(ownerB)
    expect(await ownerBApi.prepareExit('other-order-owner')).toEqual({ ok: true })

    const orderWrite = createOwnedDeferred<WriteResult>({ success: true })
    queueWriteDeferred(PAGE_ORDER_PATH, orderWrite)
    await findPageRow(ownerA, '小说收藏').get('button[aria-label="上移页面"]').trigger('click')
    await nextTick()
    const orderPreparation = ownerAApi.prepareExit('unmounted-order-owner')
    const pageUpdatesBeforeUnmount = ownerA.emitted('pages-updated')?.length ?? 0
    const alertsBeforeUnmount = (successSink?.mock.calls.length ?? 0) + (errorSink?.mock.calls.length ?? 0)
    detachWrapper(ownerA)
    orderWrite.resolve({ success: true })
    await settleVueWork()
    expect(await orderPreparation).toEqual({ ok: false, code: 'CANCELLED' })
    expect(ownerA.emitted('pages-updated')?.length ?? 0).toBe(pageUpdatesBeforeUnmount)
    expect((successSink?.mock.calls.length ?? 0) + (errorSink?.mock.calls.length ?? 0)).toBe(alertsBeforeUnmount)
    expect(findPageRow(ownerB, '我的游戏库').exists()).toBe(true)
    expect(await ownerBApi.abortExit('other-order-owner')).toEqual({ ok: true })

    const ownerCContainer = document.createElement('div')
    document.body.append(ownerCContainer)
    ownedContainers.push(ownerCContainer)
    const ownerC = mountPageManagement(ownerCContainer)
    await settleVueWork()
    const ownerCApi = requireParentExitApi(ownerC)
    const ownerBChildAttempt = ownerBApi.prepareExit('other-editor-owner')
    expect(await ownerBChildAttempt).toEqual({ ok: true })
    expect(ownerBApi.abortExit('other-editor-owner')).toEqual({ ok: true })
    const child = await openEditorForPage(ownerC, '我的游戏库')
    const ownerCChild = requireParentChildExitApi(ownerC)
    const childWrite = createOwnedDeferred<WriteResult>({ success: true })
    queueWriteDeferred(GAMES_PATH, childWrite)
    await requireAction(child, 'page-config-save').trigger('click')
    await nextTick()
    const childPreparation = ownerCApi.prepareExit('unmounted-editor-owner')
    const childUpdatesBeforeUnmount = ownerC.emitted('pages-updated')?.length ?? 0
    const childAlertsBeforeUnmount = (successSink?.mock.calls.length ?? 0) + (errorSink?.mock.calls.length ?? 0)
    detachWrapper(ownerC)
    childWrite.resolve({ success: true })
    await settleVueWork()
    expect(await childPreparation).toEqual({ ok: false, code: 'CANCELLED' })
    expect(ownerC.emitted('pages-updated')?.length ?? 0).toBe(childUpdatesBeforeUnmount)
    expect(child.emitted('save')).toBeUndefined()
    expect((successSink?.mock.calls.length ?? 0) + (errorSink?.mock.calls.length ?? 0)).toBe(childAlertsBeforeUnmount)
    expect(businessOperations('write').filter((operation) => operation.path === PAGE_ORDER_PATH)).toHaveLength(1)
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(1)
    expect(ownerCChild).toBeDefined()

    expect(await ownerBApi.prepareExit('still-independent-owner')).toEqual({ ok: true })
    expect(ownerB.findAll('.page-item')).toHaveLength(3)
    expect(document.activeElement).toBe(sentinel)
    expect(ownerBApi.abortExit('still-independent-owner')).toEqual({ ok: true })
  })
})
