import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

const pageConfigLoaderFixture = vi.hoisted(() => ({
  getFileNameByPageId: vi.fn((pageId: string): string | undefined => pageId + '.json'),
  loadConfigs: vi.fn(async () => undefined),
  readyPromise: Promise.resolve(undefined),
}))

const alertServiceFixture = vi.hoisted(() => ({
  error: vi.fn(async () => undefined),
  success: vi.fn(async () => undefined),
}))

vi.mock('../configs/pages/PageConfigLoader', () => ({
  pageConfigLoader: pageConfigLoaderFixture,
  default: pageConfigLoaderFixture,
}))

vi.mock('../utils/AlertService.ts', () => ({
  default: alertServiceFixture,
}))

import AppIcon from '../components/common/AppIcon.vue'
import CategoryIconPicker from '../components/category/CategoryIconPicker.vue'
import PageConfigEditor from '../components/PageConfigEditor.vue'
import FunInput from '../fun-ui/basic/Input/FunInput.vue'
import FunSelect from '../fun-ui/data-input/Select/FunSelect.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'

type PageConfigEditorWrapper = VueWrapper<InstanceType<typeof PageConfigEditor>>

type PageConfigFixture = {
  id: string
  name: string
  icon: string
  description: string
  defaultPageSize: number
  displayLayoutConfig: { minWidth: number; maxWidth: number }
  emptyStateConfig: {
    icon: string
    title: string
    description: string
    buttonText: string
    buttonAction: string
  }
  dialogConfig: Record<string, unknown>
  sortOptions: Array<{ id: string; label: string; field: string; order: string }>
  extensionMetadata: { owner: string; pageId: string; revision: number }
}

type WriteResult = { success: boolean; error?: string }

type OwnedDeferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
  settle(): void
}

const CONFIG_PATH = 'configs/pages/games.json'
const configsByPath = new Map<string, PageConfigFixture>()
const mountedWrappers: PageConfigEditorWrapper[] = []
const ownedDeferredSettlers: Array<() => void> = []

let originalElectronApiDescriptor: PropertyDescriptor | undefined
let previousLocale = 'zh-CN'
let previousDocumentLanguage = ''
let previousLocalStorage: Array<[string, string]> = []

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function createPageConfig(): PageConfigFixture {
  return {
    id: 'games',
    name: 'games page',
    icon: 'game',
    description: 'games description',
    defaultPageSize: 24,
    displayLayoutConfig: { minWidth: 180, maxWidth: 420 },
    emptyStateConfig: {
      icon: 'folder',
      title: 'games empty',
      description: 'games empty description',
      buttonText: 'Add item',
      buttonAction: 'showAddDialog',
    },
    dialogConfig: {
      addTitle: 'Add games',
      editTitle: 'Edit games',
      addButtonText: 'Add',
      editButtonText: 'Save',
      enableEngineAutoDetect: true,
      enableScreenshotCover: false,
      extensionDialogFlag: 'games-dialog-extension',
    },
    sortOptions: [{ id: 'games-sort-name', label: 'By name', field: 'name', order: 'asc' }],
    extensionMetadata: { owner: 'owned-memory-fixture', pageId: 'games', revision: 7 },
  }
}

const electronApiFixture = {
  readJsonFile: vi.fn(async (path: string) => {
    const config = configsByPath.get(path)
    return config
      ? { success: true, data: clone(config) }
      : { success: false, error: 'No owned fixture for ' + path }
  }),
  writeJsonFile: vi.fn(async (path: string, _config: unknown): Promise<WriteResult> => (
    path === CONFIG_PATH
      ? { success: true }
      : { success: false, error: 'No owned fixture for ' + path }
  )),
}

function createOwnedDeferred<T>(fallbackValue: T): OwnedDeferred<T> {
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let rejectPromise!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const deferred: OwnedDeferred<T> = {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
    reject(reason) {
      if (settled) return
      settled = true
      rejectPromise(reason)
    },
    settle() {
      if (settled) return
      settled = true
      resolvePromise(fallbackValue)
    },
  }

  ownedDeferredSettlers.push(() => deferred.settle())
  return deferred
}

function captureLocalStorage(): Array<[string, string]> {
  const entries: Array<[string, string]> = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key === null) continue
    const value = localStorage.getItem(key)
    if (value !== null) entries.push([key, value])
  }
  return entries
}

function mountEditor(): PageConfigEditorWrapper {
  const wrapper = mount(PageConfigEditor, {
    props: { visible: false, pageId: 'games' },
    global: {
      plugins: [i18n],
      components: { FunInput, FunSelect },
    },
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

async function settleEditorWork(): Promise<void> {
  for (let pass = 0; pass < 3; pass += 1) {
    await flushPromises()
    await nextTick()
  }
}

async function openEditor(wrapper: PageConfigEditorWrapper): Promise<void> {
  await wrapper.setProps({ visible: true })
  await settleEditorWork()

  expect(wrapper.findComponent(CategoryIconPicker).exists()).toBe(true)
  expect(wrapper.findComponent(FunInput).exists()).toBe(true)
  expect(wrapper.findComponent(FunSelect).exists()).toBe(true)
  expect(wrapper.findComponent(AppIcon).exists()).toBe(true)
}

function requireSaveButton(wrapper: PageConfigEditorWrapper): HTMLButtonElement {
  const element = wrapper.get('button[data-action="page-config-save"]').element
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error('Expected the public Save control to be a native HTMLButtonElement')
  }
  return element
}

async function clickSaveButton(wrapper: PageConfigEditorWrapper): Promise<void> {
  requireSaveButton(wrapper).click()
  await nextTick()
}

function expectOwnedConfigWrite(callIndex: number): void {
  const call = electronApiFixture.writeJsonFile.mock.calls[callIndex]
  if (!call) throw new Error('Expected the owned memory API to record a config write')
  const [path, payload] = call

  expect(path).toBe(CONFIG_PATH)
  expect(payload).toMatchObject({
    extensionMetadata: { owner: 'owned-memory-fixture', pageId: 'games', revision: 7 },
    dialogConfig: {
      enableEngineAutoDetect: true,
      enableScreenshotCover: false,
      extensionDialogFlag: 'games-dialog-extension',
    },
  })
}

beforeEach(() => {
  configsByPath.clear()
  configsByPath.set(CONFIG_PATH, createPageConfig())

  pageConfigLoaderFixture.getFileNameByPageId.mockReset()
  pageConfigLoaderFixture.getFileNameByPageId.mockImplementation((pageId: string) => (
    pageId === 'games' ? 'games.json' : undefined
  ))
  pageConfigLoaderFixture.loadConfigs.mockReset()
  pageConfigLoaderFixture.loadConfigs.mockResolvedValue(undefined)
  pageConfigLoaderFixture.readyPromise = Promise.resolve(undefined)
  alertServiceFixture.error.mockReset()
  alertServiceFixture.error.mockResolvedValue(undefined)
  alertServiceFixture.success.mockReset()
  alertServiceFixture.success.mockResolvedValue(undefined)
  electronApiFixture.readJsonFile.mockReset()
  electronApiFixture.readJsonFile.mockImplementation(async (path: string) => {
    const config = configsByPath.get(path)
    return config
      ? { success: true, data: clone(config) }
      : { success: false, error: 'No owned fixture for ' + path }
  })
  electronApiFixture.writeJsonFile.mockReset()
  electronApiFixture.writeJsonFile.mockImplementation(async (path: string, _config: unknown) => (
    path === CONFIG_PATH
      ? { success: true }
      : { success: false, error: 'No owned fixture for ' + path }
  ))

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

  previousLocale = getCurrentLanguage()
  previousDocumentLanguage = document.documentElement.lang
  previousLocalStorage = captureLocalStorage()
  setLanguage('zh-CN')
})

afterEach(async () => {
  for (const settle of ownedDeferredSettlers.splice(0).reverse()) settle()
  await settleEditorWork()

  for (const wrapper of mountedWrappers.splice(0).reverse()) wrapper.unmount()
  await settleEditorWork()

  if (originalElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  originalElectronApiDescriptor = undefined

  setLanguage(previousLocale)
  localStorage.clear()
  for (const [key, value] of previousLocalStorage) localStorage.setItem(key, value)
  document.documentElement.lang = previousDocumentLanguage
  previousLocalStorage = []

  vi.restoreAllMocks()
  await settleEditorWork()
})

describe('PageConfigEditor pending save behavior', () => {
  it('does not launch a second write while the first save is pending', async () => {
    const wrapper = mountEditor()
    await openEditor(wrapper)

    const firstWrite = createOwnedDeferred<WriteResult>({ success: true })
    electronApiFixture.writeJsonFile.mockReturnValueOnce(firstWrite.promise)

    await clickSaveButton(wrapper)
    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)

    await clickSaveButton(wrapper)
    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(alertServiceFixture.success).not.toHaveBeenCalled()

    firstWrite.resolve({ success: true })
    await settleEditorWork()

    expectOwnedConfigWrite(0)
    expect(pageConfigLoaderFixture.loadConfigs).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(alertServiceFixture.success).toHaveBeenCalledWith('保存成功', '提示')
  })

  it('keeps the Save button disabled and withholds success until the reload completes', async () => {
    const wrapper = mountEditor()
    await openEditor(wrapper)

    const firstWrite = createOwnedDeferred<WriteResult>({ success: true })
    const reload = createOwnedDeferred<void>(undefined)
    electronApiFixture.writeJsonFile.mockReturnValueOnce(firstWrite.promise)
    pageConfigLoaderFixture.loadConfigs.mockReturnValueOnce(reload.promise)

    await clickSaveButton(wrapper)
    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)

    firstWrite.resolve({ success: true })
    await settleEditorWork()

    expect(pageConfigLoaderFixture.loadConfigs).toHaveBeenCalledTimes(1)
    expect(requireSaveButton(wrapper).disabled).toBe(true)
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(alertServiceFixture.success).not.toHaveBeenCalled()

    await clickSaveButton(wrapper)
    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('save')).toBeUndefined()

    reload.resolve(undefined)
    await settleEditorWork()

    expect(requireSaveButton(wrapper).disabled).toBe(false)
    expectOwnedConfigWrite(0)
    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(alertServiceFixture.success).toHaveBeenCalledWith('保存成功', '提示')
  })

  it('releases the Save button after a false result and allows an explicit successful retry', async () => {
    const wrapper = mountEditor()
    await openEditor(wrapper)
    electronApiFixture.writeJsonFile
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValueOnce({ success: true })

    await clickSaveButton(wrapper)
    await settleEditorWork()

    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)
    expect(requireSaveButton(wrapper).disabled).toBe(false)
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(alertServiceFixture.error).toHaveBeenCalledTimes(1)
    expect(alertServiceFixture.error).toHaveBeenCalledWith('保存配置失败', '错误')
    expect(alertServiceFixture.success).not.toHaveBeenCalled()

    await clickSaveButton(wrapper)
    await settleEditorWork()

    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(2)
    expectOwnedConfigWrite(0)
    expectOwnedConfigWrite(1)
    expect(pageConfigLoaderFixture.loadConfigs).toHaveBeenCalledTimes(1)
    expect(requireSaveButton(wrapper).disabled).toBe(false)
    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(alertServiceFixture.error).toHaveBeenCalledTimes(1)
    expect(alertServiceFixture.success).toHaveBeenCalledWith('保存成功', '提示')
  })

  it('releases the Save button after a rejected write and allows an explicit successful retry', async () => {
    const wrapper = mountEditor()
    await openEditor(wrapper)
    const firstWrite = createOwnedDeferred<WriteResult>({ success: true })
    electronApiFixture.writeJsonFile
      .mockReturnValueOnce(firstWrite.promise)
      .mockResolvedValueOnce({ success: true })

    await clickSaveButton(wrapper)
    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)
    firstWrite.reject(new Error('owned synthetic write rejection'))
    await settleEditorWork()

    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)
    expect(requireSaveButton(wrapper).disabled).toBe(false)
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(alertServiceFixture.error).toHaveBeenCalledTimes(1)
    expect(alertServiceFixture.error).toHaveBeenCalledWith('保存配置失败', '错误')
    expect(alertServiceFixture.success).not.toHaveBeenCalled()

    await clickSaveButton(wrapper)
    await settleEditorWork()

    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(2)
    expectOwnedConfigWrite(0)
    expectOwnedConfigWrite(1)
    expect(pageConfigLoaderFixture.loadConfigs).toHaveBeenCalledTimes(1)
    expect(requireSaveButton(wrapper).disabled).toBe(false)
    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(alertServiceFixture.error).toHaveBeenCalledTimes(1)
    expect(alertServiceFixture.success).toHaveBeenCalledWith('保存成功', '提示')
  })
})
