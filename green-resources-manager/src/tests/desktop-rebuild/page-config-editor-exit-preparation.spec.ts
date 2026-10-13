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
  emptyStateConfig: {
    icon: string
    title: string
    description: string
    buttonText: string
    buttonAction: string
  }
  toolbarConfig: { items: Array<{ type: string; label?: string; action?: string; icon?: string }>; sortOptions?: Array<{ id: string; label: string; field: string; order: 'asc' | 'desc' }>; pageType?: string }
  filterConfig: Array<{ key: string; title: string; filterType: string; params: Record<string, unknown>; isArray?: boolean }>
  dialogConfig: {
    addTitle: string
    editTitle: string
    addButtonText: string
    editButtonText: string
    enableEngineAutoDetect: boolean
    enableScreenshotCover: boolean
    extensionDialogFlag: string
  }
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
  emptyStateConfig: {
    icon: 'folder',
    title: '还没有游戏',
    description: '添加一个游戏开始整理',
    buttonText: '添加游戏',
    buttonAction: 'showAddDialog',
  },
  toolbarConfig: {
    items: [{ type: 'search', label: '搜索', action: 'search', icon: 'search' }],
    sortOptions: [
      { id: 'games-sort-name', label: '名称', field: 'name', order: 'asc' },
      { id: 'games-sort-updated', label: '最近更新', field: 'updatedAt', order: 'desc' },
    ],
    pageType: 'games',
  },
  filterConfig: [{ key: 'genre', title: '类型', filterType: 'multi', params: { options: ['RPG', 'Puzzle'], extensionFilterFlag: 'keep-filter-metadata' }, isArray: true }],
  dialogConfig: {
    addTitle: '添加游戏',
    editTitle: '编辑游戏',
    addButtonText: '添加',
    editButtonText: '保存',
    enableEngineAutoDetect: true,
    enableScreenshotCover: false,
    extensionDialogFlag: 'keep-dialog-metadata',
  },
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
let PageConfigEditor: Component | undefined
let CategoryIconPicker: Component | undefined
let FunInput: Component | undefined
let FunSelect: Component | undefined
let i18nPlugin: Plugin | undefined
let alertService: { success(message: string, title?: string): Promise<void>; error(message: string, title?: string): Promise<void> } | undefined
let successSink: ReturnType<typeof vi.spyOn> | undefined
let errorSink: ReturnType<typeof vi.spyOn> | undefined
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
  if (path === GAMES_PATH || path === NOVELS_PATH || path === 'configs/pages/websites.json') {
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
  const settleWith = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const rejectWith = (reason?: unknown) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  const deferred: OwnedDeferred<T> = {
    promise,
    resolve: settleWith,
    reject: rejectWith,
    settle: () => settleWith(fallback),
    isSettled: () => settled,
  }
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
  if (originalElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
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

function requireEditorComponent(): Component {
  if (!PageConfigEditor) throw new Error('The real PageConfigEditor module was not loaded')
  return PageConfigEditor
}

function requirePickerComponent(): Component {
  if (!CategoryIconPicker) throw new Error('The real CategoryIconPicker module was not loaded')
  return CategoryIconPicker
}

function requireI18nPlugin(): Plugin {
  if (!i18nPlugin) throw new Error('The locale plugin was not loaded')
  return i18nPlugin
}

function requireUiComponent(value: Component | undefined, name: string): Component {
  if (!value) throw new Error(`The real ${name} module was not loaded`)
  return value
}

function mountEditor(pageId = 'games', attachTo?: HTMLElement): VueWrapper {
  const wrapper = mount(requireEditorComponent(), {
    props: { visible: false, pageId },
    global: {
      plugins: [requireI18nPlugin()],
      components: {
        FunInput: requireUiComponent(FunInput, 'FunInput'),
        FunSelect: requireUiComponent(FunSelect, 'FunSelect'),
      },
    },
    ...(attachTo ? { attachTo } : {}),
  })
  wrappers.push(wrapper)
  return wrapper
}

async function openEditor(wrapper: VueWrapper): Promise<void> {
  await wrapper.setProps({ visible: true })
  await settleVueWork()
}

function isExitApi(value: unknown): value is ExitApi {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.prepareExit === 'function'
    && typeof record.commitExit === 'function'
    && typeof record.abortExit === 'function'
}

function requireEditorExitApi(wrapper: VueWrapper): ExitApi {
  const instance: unknown = wrapper.vm
  if (!isExitApi(instance)) throw new Error('The real mounted PageConfigEditor does not expose the complete exit API')
  return instance
}

function requirePageNameInput(wrapper: VueWrapper): HTMLInputElement {
  const element = wrapper.find('input[placeholder="例如：我的收藏"]').element
  if (!(element instanceof HTMLInputElement)) throw new Error('Expected the real page name input')
  return element
}

function requireAction(wrapper: VueWrapper, action: string) {
  const button = wrapper.find(`button[data-action="${action}"]`)
  if (!button.exists()) throw new Error(`Expected the existing ${action} button`)
  return button
}

function requireFirstSortLabelInput(wrapper: VueWrapper): HTMLInputElement {
  const root = wrapper.element
  if (!(root instanceof HTMLElement)) throw new Error('Expected the real page editor root element')
  const label = Array.from(root.querySelectorAll('label')).find((candidate): candidate is HTMLLabelElement => (
    candidate instanceof HTMLLabelElement && candidate.textContent?.includes('显示标签') === true
  ))
  if (!label?.htmlFor) throw new Error('Expected the existing visible sort-label control')
  const control = Array.from(root.querySelectorAll('input')).find((candidate): candidate is HTMLInputElement => (
    candidate instanceof HTMLInputElement && candidate.id === label.htmlFor
  ))
  if (!control) throw new Error('Expected the native sort-label input')
  return control
}

async function selectPageIcon(wrapper: VueWrapper, key: string): Promise<void> {
  const picker = wrapper.findAllComponents(requirePickerComponent())[0]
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

function requirePageConfigLoader(): PageConfigLoader {
  if (!pageConfigLoader) throw new Error('The real pageConfigLoader singleton was not loaded')
  return pageConfigLoader
}

function requirePageConfigManager(): PageConfigManager {
  if (!pageConfigManager) throw new Error('The real pageConfigManager singleton was not loaded')
  return pageConfigManager
}

beforeEach(async () => {
  vi.resetModules()
  operations.splice(0)
  queuedWrites.splice(0)
  ownedSettlers.splice(0)
  configsByPath.clear()
  configsByPath.set(GAMES_PATH, clone(BASE_GAMES_CONFIG))
  configsByPath.set(NOVELS_PATH, clone(BASE_NOVELS_CONFIG))
  configsByPath.set('configs/pages/websites.json', clone(BASE_WEBSITES_CONFIG))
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
  await pageConfigManager.getPages()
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
  phase = 'business'
})

afterEach(async () => {
  for (const wrapper of wrappers.splice(0).reverse()) wrapper.unmount()
  for (const container of ownedContainers.splice(0).reverse()) container.remove()
  for (const settle of ownedSettlers.splice(0).reverse()) settle()
  await settleVueWork()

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
  PageConfigEditor = undefined
  CategoryIconPicker = undefined
  FunInput = undefined
  FunSelect = undefined
  i18nPlugin = undefined
  alertService = undefined
})

describe('PageConfigEditor exit preparation with the real loader', () => {
  it('validates attempt ids, freezes an unsaved form draft, and preserves that draft for a later real Save', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)
    const editor = requireEditorExitApi(wrapper)
    const nameInput = requirePageNameInput(wrapper)
    await wrapper.find('input[placeholder="例如：我的收藏"]').setValue('未确认的新名称')
    await selectPageIcon(wrapper, 'manga')
    const sortLabelInput = requireFirstSortLabelInput(wrapper)
    sortLabelInput.value = '未确认的排序名称'
    sortLabelInput.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    const writesBeforePrepare = businessOperations('write').length

    expect(await editor.prepareExit('')).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
    expect(await editor.prepareExit(' attempt ')).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
    expect(await editor.prepareExit('x'.repeat(129))).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
    expect(businessOperations('write')).toHaveLength(writesBeforePrepare)

    const id = 'x'.repeat(128)
    const firstPrepare = editor.prepareExit(id)
    const samePrepare = editor.prepareExit(id)
    const busyPrepare = editor.prepareExit('another-live-attempt')
    const commitWhilePreparing = editor.commitExit(id)
    expect(samePrepare).toBe(firstPrepare)
    expect(await busyPrepare).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    expect(await commitWhilePreparing).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
    expect(await firstPrepare).toEqual({ ok: true })

    expect(editor.abortExit('wrong-attempt').ok).toBe(false)
    expect(nameInput.disabled).toBe(true)
    expect(requireAction(wrapper, 'page-config-save').attributes('disabled')).toBeDefined()
    expect(requireAction(wrapper, 'page-config-cancel').attributes('disabled')).toBeDefined()
    expect(requireAction(wrapper, 'page-config-close').attributes('disabled')).toBeDefined()
    expect(requireAction(wrapper, 'page-config-sort-add').attributes('disabled')).toBeDefined()
    expect(wrapper.findAll('button[data-action="page-config-sort-remove"]').every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    expect(wrapper.findAll('input, select').every((control) => (control.element as HTMLInputElement | HTMLSelectElement).disabled)).toBe(true)
    expect(wrapper.findAll('.category-icon-picker__choice').every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    expect(businessOperations('write')).toHaveLength(writesBeforePrepare)

    expect(editor.abortExit(id)).toEqual({ ok: true })
    await nextTick()
    expect(nameInput.disabled).toBe(false)
    expect(nameInput.value).toBe('未确认的新名称')
    await requireAction(wrapper, 'page-config-save').trigger('click')
    await settleVueWork()

    const expectedConfig: PageConfigFixture = {
      ...clone(BASE_GAMES_CONFIG),
      name: '未确认的新名称',
      icon: 'manga',
      sortOptions: [
        { id: 'games-sort-name', label: '未确认的排序名称', field: 'name', order: 'asc', extensionSortFlag: 'keep-sort-metadata' },
        { id: 'games-sort-updated', label: '最近更新', field: 'updatedAt', order: 'desc' },
      ],
    }
    const configWrites = businessOperations('write').filter((operation) => operation.path === GAMES_PATH)
    expect(configWrites).toHaveLength(1)
    expect(configWrites[0]?.value).toEqual(expectedConfig)
    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(requirePageConfigManager()).toBeDefined()
    expect(requirePageConfigLoader().hasPage('games')).toBe(true)
  })

  it('waits for the real config write and reload read, but not for the user to dismiss success', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)
    await wrapper.find('input[placeholder="例如：我的收藏"]').setValue('写入确认后的名称')
    const editor = requireEditorExitApi(wrapper)
    const write = createOwnedDeferred<WriteResult>({ success: true })
    const reloadRead = holdNextBusinessRead()
    const successPrompt = createOwnedDeferred<void>(undefined)
    successSink?.mockImplementation(() => successPrompt.promise)
    queueWriteDeferred(GAMES_PATH, write)

    await requireAction(wrapper, 'page-config-save').trigger('click')
    await nextTick()
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(1)
    let prepareSettled = false
    const preparation = editor.prepareExit('confirmed-save').then((result) => {
      prepareSettled = true
      return result
    })
    await settleVueWork()
    expect(prepareSettled).toBe(false)

    write.resolve({ success: true })
    await settleVueWork()
    expect(reloadRead.path).toBeDefined()
    expect(prepareSettled).toBe(false)
    expect(successSink).toHaveBeenCalledTimes(0)

    reloadRead.release()
    await settleVueWork()
    expect(await preparation).toEqual({ ok: true })
    expect(successSink).toHaveBeenCalledTimes(1)
    expect(successPrompt.isSettled()).toBe(false)
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(1)
    expect(editor.abortExit('confirmed-save')).toEqual({ ok: true })
    successPrompt.resolve(undefined)
    await settleVueWork()
  })

  it('keeps settled false and rejected saves failed across readonly reads until a successful retry', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)
    const editor = requireEditorExitApi(wrapper)

    queueWriteResult(GAMES_PATH, { success: false, error: 'owned false result' })
    await requireAction(wrapper, 'page-config-save').trigger('click')
    await settleVueWork()
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(1)
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(errorSink).toHaveBeenCalledTimes(1)
    expect(successSink).not.toHaveBeenCalled()

    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ visible: true })
    await settleVueWork()
    expect((await editor.prepareExit('false-still-failed'))).toEqual({ ok: false, code: 'SAVE_FAILED' })

    queueWriteError(GAMES_PATH, new Error('owned rejected result'))
    await requireAction(wrapper, 'page-config-save').trigger('click')
    await settleVueWork()
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(2)
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(errorSink).toHaveBeenCalledTimes(2)
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ visible: true })
    await settleVueWork()
    expect(await editor.prepareExit('reject-still-failed')).toEqual({ ok: false, code: 'SAVE_FAILED' })

    queueWriteResult(GAMES_PATH, { success: true })
    await requireAction(wrapper, 'page-config-save').trigger('click')
    await settleVueWork()
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(3)
    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(await editor.prepareExit('retry-recovers')).toEqual({ ok: true })
    expect(editor.abortExit('retry-recovers')).toEqual({ ok: true })
    expect(successSink).toHaveBeenCalledTimes(1)

    const missing = mountEditor('missing-page')
    await openEditor(missing)
    const missingEditor = requireEditorExitApi(missing)
    const beforeMissingSave = businessOperations('write').length
    await requireAction(missing, 'page-config-save').trigger('click')
    await settleVueWork()
    expect(businessOperations('write')).toHaveLength(beforeMissingSave)
    expect(missing.emitted('save')).toBeUndefined()
    expect(await missingEditor.prepareExit('missing-config-save-failed')).toEqual({ ok: false, code: 'SAVE_FAILED' })
  })

  it('cancels an aborted attempt without losing the same pending write captured by the next owner', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)
    await wrapper.find('input[placeholder="例如：我的收藏"]').setValue('A 到 B 期间的草稿')
    const editor = requireEditorExitApi(wrapper)
    const write = createOwnedDeferred<WriteResult>({ success: true })
    queueWriteDeferred(GAMES_PATH, write)
    await requireAction(wrapper, 'page-config-save').trigger('click')
    await nextTick()

    let aSettled = false
    const attemptA = editor.prepareExit('attempt-A').then((result) => {
      aSettled = true
      return result
    })
    expect(editor.abortExit('attempt-A')).toEqual({ ok: true })
    const attemptB = editor.prepareExit('attempt-B')
    expect(await editor.abortExit('attempt-A')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    await settleVueWork()
    expect(aSettled).toBe(false)
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(1)

    write.resolve({ success: true })
    await settleVueWork()
    expect(await attemptA).toEqual({ ok: false, code: 'CANCELLED' })
    expect(await attemptB).toEqual({ ok: true })
    expect(editor.abortExit('attempt-B')).toEqual({ ok: true })
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(1)
    expect(wrapper.emitted('save')).toHaveLength(1)
  })

  it('commits only a ready attempt, shares commit, and leaves the mounted editor and unsaved draft intact', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)
    const nameInput = requirePageNameInput(wrapper)
    await wrapper.find('input[placeholder="例如：我的收藏"]').setValue('不应随退出写盘')
    const editor = requireEditorExitApi(wrapper)
    expect(await editor.prepareExit('commit-ready')).toEqual({ ok: true })
    expect(businessOperations('write')).toHaveLength(0)

    const firstCommit = editor.commitExit('commit-ready')
    const sameCommit = editor.commitExit('commit-ready')
    const wrongCommit = editor.commitExit('wrong-live-id')
    const abortDuringCommit = editor.abortExit('commit-ready')
    expect(sameCommit).toBe(firstCommit)
    expect(abortDuringCommit).toEqual({ ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' })
    expect(await wrongCommit).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    expect(await firstCommit).toEqual({ ok: true })

    expect(wrapper.exists()).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(nameInput.value).toBe('不应随退出写盘')
    expect(businessOperations('write')).toHaveLength(0)
    expect(await editor.prepareExit('after-ended')).toEqual({ ok: false, code: 'EXIT_PAGE_CONFIG_EDITOR_ENDED' })
    expect(await editor.commitExit('after-ended')).toEqual({ ok: false, code: 'EXIT_PAGE_CONFIG_EDITOR_ENDED' })

    const retiredPreparePromise = editor.prepareExit('commit-ready')
    const retiredCommitPromise = editor.commitExit('commit-ready')
    const retiredAbortResult = editor.abortExit('commit-ready')
    const retiredApiResults = {
      prepare: await retiredPreparePromise,
      commit: await retiredCommitPromise,
      abort: retiredAbortResult
    }
    expect(retiredApiResults).toEqual({
      prepare: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
      commit: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
      abort: { ok: false, code: 'STALE_EXIT_ATTEMPT' }
    })
  })

  it('stops late effects after unmount or page replacement while preserving other instances and readonly readiness', async () => {
    const sentinel = document.createElement('button')
    sentinel.textContent = 'owned focus sentinel'
    document.body.append(sentinel)
    ownedContainers.push(sentinel)
    sentinel.focus()

    const saving = mountEditor('games')
    await openEditor(saving)
    const savingEditor = requireEditorExitApi(saving)
    const pendingWrite = createOwnedDeferred<WriteResult>({ success: true })
    queueWriteDeferred(GAMES_PATH, pendingWrite)
    await requireAction(saving, 'page-config-save').trigger('click')
    await nextTick()
    const oldPreparation = savingEditor.prepareExit('unmounted-owner')
    const businessReadCountBeforeUnmount = businessOperations('read').length
    const alertCountBeforeUnmount = (successSink?.mock.calls.length ?? 0) + (errorSink?.mock.calls.length ?? 0)
    saving.unmount()
    const savingIndex = wrappers.indexOf(saving)
    if (savingIndex >= 0) wrappers.splice(savingIndex, 1)
    pendingWrite.resolve({ success: true })
    await settleVueWork()
    expect(await oldPreparation).toEqual({ ok: false, code: 'CANCELLED' })
    expect(businessOperations('read')).toHaveLength(businessReadCountBeforeUnmount)
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(1)
    expect(saving.emitted('save')).toBeUndefined()
    expect((successSink?.mock.calls.length ?? 0) + (errorSink?.mock.calls.length ?? 0)).toBe(alertCountBeforeUnmount)
    expect(document.activeElement).toBe(sentinel)

    const readonly = mountEditor('novels')
    const readonlyLoad = holdNextBusinessRead()
    await readonly.setProps({ visible: true })
    await nextTick()
    const readonlyEditor = requireEditorExitApi(readonly)
    expect(await readonlyEditor.prepareExit('readonly-load-in-flight')).toEqual({ ok: true })
    expect(businessOperations('write')).toHaveLength(1)
    expect(readonlyLoad.path).toBe(NOVELS_PATH)
    expect(readonlyEditor.abortExit('readonly-load-in-flight')).toEqual({ ok: true })
    readonly.unmount()
    const readonlyIndex = wrappers.indexOf(readonly)
    if (readonlyIndex >= 0) wrappers.splice(readonlyIndex, 1)
    readonlyLoad.release()
    await settleVueWork()
    expect(businessOperations('write')).toHaveLength(1)
    expect(document.activeElement).toBe(sentinel)

    const changing = mountEditor('games')
    await openEditor(changing)
    const changingEditor = requireEditorExitApi(changing)
    const replacementWrite = createOwnedDeferred<WriteResult>({ success: true })
    queueWriteDeferred(GAMES_PATH, replacementWrite)
    await requireAction(changing, 'page-config-save').trigger('click')
    await nextTick()
    const oldPageAttempt = changingEditor.prepareExit('old-page-owner')
    await changing.setProps({ pageId: 'novels' })
    await settleVueWork()
    const newPageAttempt = changingEditor.prepareExit('new-page-owner')
    let newPageAttemptSettled = false
    const observedNewPageAttempt = newPageAttempt.then((result) => {
      newPageAttemptSettled = true
      return result
    })
    expect(changingEditor.abortExit('old-page-owner')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    await settleVueWork()
    expect(newPageAttemptSettled).toBe(false)
    replacementWrite.resolve({ success: true })
    await settleVueWork()
    expect(await observedNewPageAttempt).toEqual({ ok: true })
    expect(await oldPageAttempt).toEqual({ ok: false, code: 'CANCELLED' })
    expect(changingEditor.abortExit('new-page-owner')).toEqual({ ok: true })
    expect(businessOperations('write').filter((operation) => operation.path === GAMES_PATH)).toHaveLength(2)
    expect(document.activeElement).toBe(sentinel)
  })
})
