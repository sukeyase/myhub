/** Real GRV -> BaseView -> Toolbar -> LayoutControl, with an in-memory IPC boundary only. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import GenericResourceView from '../../components/GenericResourceView.vue'
import Toolbar from '../../components/Toolbar.vue'
import saveManager from '../../utils/SaveManager'
import imageConfig from '../../../configs/pages/singleImagePage.json'

vi.mock('../../configs/pages/PageConfigLoader.ts', async () => {
  const { default: config } = await import('../../../configs/pages/singleImagePage.json')
  return { pageConfigLoader: {
    getPageConfig: () => config,
    getToolbarConfig: () => ({ ...config.toolbarConfig, sortOptions: config.sortOptions, pageType: config.id }),
    getAllPageConfigs: () => [{ config, order: 0 }],
  } }
})

let persisted: Record<string, unknown>
let acceptSave = true
let wrappers: VueWrapper[] = []
let previousApi: PropertyDescriptor | undefined
let previousPinia: ReturnType<typeof getActivePinia>
let storageSnapshot: Array<[string, string]>
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
const sqliteSaveSettings = vi.fn(async (settings: Record<string, unknown>) => {
  if (!acceptSave) return { ok: false }
  persisted = clone(settings)
  return { ok: true }
})
const sqlitePatchSettings = vi.fn(async (
  operations: Array<{ op: string; path: string[]; value?: unknown }>,
  initialSettings?: Record<string, unknown>,
) => {
  if (!acceptSave) return { ok: false }
  const next: any = clone(Object.keys(persisted).length ? persisted : initialSettings ?? {})
  for (const operation of operations) {
    let target = next
    for (const segment of operation.path.slice(0, -1)) {
      if (!target[segment] || typeof target[segment] !== 'object' || Array.isArray(target[segment])) target[segment] = {}
      target = target[segment]
    }
    const leaf = operation.path[operation.path.length - 1]
    if (operation.op === 'delete') delete target[leaf]
    else target[leaf] = clone(operation.value)
  }
  persisted = next
  return { ok: true, settings: clone(persisted) }
})

beforeEach(() => {
  persisted = {}
  acceptSave = true
  previousApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousPinia = getActivePinia()
  storageSnapshot = Object.entries(localStorage)
  saveManager.__resetSettingsSaveStateForTest()
  sqliteSaveSettings.mockClear()
  sqlitePatchSettings.mockClear()
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {
    sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: clone(persisted) })),
    sqliteSaveSettings,
    sqlitePatchSettings,
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    readJsonFile: vi.fn(async () => ({ success: false })),
  } })
})
afterEach(async () => {
  wrappers.splice(0).forEach(w => w.unmount())
  await flushPromises()
  saveManager.__resetSettingsSaveStateForTest()
  if (previousApi) Object.defineProperty(window, 'electronAPI', previousApi)
  else Reflect.deleteProperty(window, 'electronAPI')
  setActivePinia(previousPinia)
  localStorage.clear()
  storageSnapshot.forEach(([key, value]) => localStorage.setItem(key, value))
  vi.restoreAllMocks()
})

async function openPage() {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', component: { template: '<div />' } },
  ] })
  await router.push('/')
  await router.isReady()
  const pinia = createPinia()
  const wrapper = shallowMount(GenericResourceView, {
    props: { resourceType: 'SingleImage', pageConfig: imageConfig },
    global: {
      plugins: [pinia, router, createI18n({ legacy: false, locale: 'zh-CN', messages: {} })],
      stubs: {
        AdaptiveWorkspaceShell: { template: '<div><slot name="main" /></div>' },
        LibraryPageFrame: { template: '<div><slot /></div>' },
        BaseView: false, GameToolbar: false, Toolbar: false, LayoutControl: false,
        'fun-empty-state': true, 'fun-pagination': true, 'fun-context-menu': true,
        'fun-button': true,
      },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}
const slider = (wrapper: VueWrapper) => wrapper.find<HTMLInputElement>('input.scale-slider')

describe('resource card scale persistence through the real render chain', () => {
  it('starts at 100 percent independently of the 150px minimum before async hydration', async () => {
    let release!: (value: number) => void
    const pending = new Promise<number>(resolve => { release = resolve })
    vi.spyOn(saveManager, 'getLayoutSetting').mockReturnValue(pending)
    const wrapper = await openPage()
    try {
      expect(wrapper.find('.scale-label').text()).toBe('100%')
    } finally {
      release(100)
      await flushPromises()
    }
  })

  it('loads default, saves input on change, and restores after unmount and cache reset', async () => {
    const wrapper = await openPage()
    await flushPromises()
    expect(wrapper.findComponent(Toolbar).props('pageType')).toBe('single-image')
    expect(wrapper.find('.scale-label').text()).toBe('100%')
    slider(wrapper).element.value = '15'
    await slider(wrapper).trigger('input')
    expect(wrapper.find('.scale-label').text()).toBe('15%')
    expect(sqlitePatchSettings).not.toHaveBeenCalled()
    await slider(wrapper).trigger('change')
    await flushPromises()
    expect(persisted.layoutSettings).toMatchObject({ 'single-image': 15 })
    wrapper.unmount()
    wrappers = wrappers.filter(w => w !== wrapper)
    saveManager.__resetSettingsSaveStateForTest()
    const reopened = await openPage()
    await flushPromises()
    expect(reopened.find('.scale-label').text()).toBe('15%')
    expect(slider(reopened).element.value).toBe('15')
  })

  it('preserves legitimate saved 150 percent instead of replacing it with the default', async () => {
    persisted = { layoutSettings: { 'single-image': 150 } }
    const wrapper = await openPage()
    await flushPromises()
    expect(wrapper.findComponent(Toolbar).props('pageType')).toBe('single-image')
    expect(wrapper.find('.scale-label').text()).toBe('150%')
    expect(sqliteSaveSettings).not.toHaveBeenCalled()
    expect(sqlitePatchSettings).not.toHaveBeenCalled()
  })

  it('does not emit or log save success when persistence returns false', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const wrapper = await openPage()
    await flushPromises()
    acceptSave = false
    await slider(wrapper).setValue('35')
    await flushPromises()
    expect(sqlitePatchSettings).toHaveBeenCalledTimes(1)
    expect(wrapper.findComponent(Toolbar).emitted('layout-changed')).toBeUndefined()
    expect(log.mock.calls.some(args => String(args[0]).includes('已保存single-image页面布局缩放'))).toBe(false)
    expect(warn).toHaveBeenCalled()
    expect(persisted).toEqual({})
  })
})
