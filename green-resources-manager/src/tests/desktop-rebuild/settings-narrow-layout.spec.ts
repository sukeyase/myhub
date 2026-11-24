import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import appearanceManager from '../../composables/useAppearance'
import AdaptiveWorkspaceShell from '../../components/ui-shell/AdaptiveWorkspaceShell.vue'
import FunUI from '../../fun-ui'

type SaveManagerInstance = typeof import('../../utils/SaveManager').default

const PROJECT_PAGE_CONFIGS_DIRECTORY = resolve(process.cwd(), 'configs/pages')
const PAGE_CONFIGS_REQUEST_PREFIX = 'configs/pages/'
const PAGE_CONFIG_FILENAME_PATTERN = /^[A-Za-z0-9._-]+\.json$/

const categoryStubs: Record<string, unknown> = {
  AppIcon: true,
  AppPageHeader: true,
  GeneralSettings: defineComponent({ name: 'SettingsPanelGeneral', template: '<div />' }),
  PersonalizationSettings: defineComponent({ name: 'SettingsPanelPersonalization', template: '<div />' }),
  PageManagementSettings: defineComponent({ name: 'SettingsPanelPageManagement', template: '<div />' }),
  ImageSettings: defineComponent({ name: 'SettingsPanelImages', template: '<div />' }),
  VideoSettings: defineComponent({ name: 'SettingsPanelVideos', template: '<div />' }),
  AudioSettings: defineComponent({ name: 'SettingsPanelAudios', template: '<div />' }),
  NovelSettings: defineComponent({ name: 'SettingsPanelNovels', template: '<div />' }),
  WebsiteSettings: defineComponent({ name: 'SettingsPanelWebsites', template: '<div />' }),
  UpdateSettings: defineComponent({ name: 'SettingsPanelUpdates', template: '<div />' }),
  ArchiveSettings: defineComponent({ name: 'SettingsPanelArchive', template: '<div />' }),
  PetSettings: defineComponent({ name: 'SettingsPanelPet', template: '<div />' }),
}

const originalLanguage = getCurrentLanguage()
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')
const originalElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect
const wrappers: VueWrapper[] = []
let shellHostWidthPx = 1188
let saveManager: SaveManagerInstance
let GameSettingsComponent: typeof import('../../components/settings/GameSettings.vue').default | null = null
let SettingsViewComponent: typeof import('../../pages/SettingsView.vue').default | null = null

function installMatchMedia(width: number) {
  const matchMedia = (query: string) => {
    const maxWidth = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    return {
      media: query,
      matches: width <= maxWidth,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
  }
  vi.stubGlobal('matchMedia', matchMedia)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
}

function createSettingsElectronApi() {
  return {
    readJsonFile: async (filePath: string) => {
      if (!filePath.startsWith(PAGE_CONFIGS_REQUEST_PREFIX)) {
        return { success: false, error: 'The settings fixture only reads project configs/pages JSON.' }
      }
      const fileName = filePath.slice(PAGE_CONFIGS_REQUEST_PREFIX.length)
      if (!PAGE_CONFIG_FILENAME_PATTERN.test(fileName)) {
        return { success: false, error: 'The settings fixture only reads a single project page JSON file.' }
      }
      const configPath = resolve(PROJECT_PAGE_CONFIGS_DIRECTORY, fileName)
      if (dirname(configPath) !== PROJECT_PAGE_CONFIGS_DIRECTORY) {
        return { success: false, error: 'The settings fixture page JSON path escaped configs/pages.' }
      }
      try {
        return {
          success: true,
          data: JSON.parse(await readFile(configPath, 'utf8')) as unknown,
        }
      } catch (error) {
        return { success: false, error: String(error) }
      }
    },
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({
      ok: true,
      settings: {
        theme: 'auto',
        saveDataLocation: 'default',
        autoStart: false,
        minimizeToTray: true,
        autoBackupEnabled: false,
        screenshotLocation: 'default',
        recommendations: { enabled: true },
        appearance: { fontScale: 1.25 },
      },
    }),
    sqlitePatchSettings: vi.fn().mockResolvedValue({
      ok: true,
      settings: {
        theme: 'auto',
        saveDataLocation: 'default',
        autoStart: false,
        minimizeToTray: true,
        autoBackupEnabled: false,
        screenshotLocation: 'default',
        recommendations: { enabled: true },
        appearance: { fontScale: 1.25 },
      },
    }),
    themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
    getAppVersion: vi.fn().mockResolvedValue('0.4.0'),
  }
}

async function mountSettings(viewportWidth = 1188): Promise<VueWrapper> {
  if (!SettingsViewComponent) throw new Error('The real SettingsView was not imported after electronAPI setup.')
  installMatchMedia(viewportWidth)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: defineComponent({ template: '<div />' }) }],
  })
  await router.push({ name: 'home' })
  await router.isReady()

  const wrapper = mount(SettingsViewComponent, {
    attachTo: document.body,
    global: {
      plugins: [router, i18n as any, FunUI],
      stubs: categoryStubs,
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  await nextTick()
  return wrapper
}

async function resizeWorkspaceHost(widthPx: number) {
  shellHostWidthPx = widthPx
  window.dispatchEvent(new Event('resize'))
  await flushPromises()
  await nextTick()
}

function findDraftNameInput(): HTMLInputElement {
  const input = document.body.querySelector<HTMLInputElement>('[data-testid="launch-tool-name"]')
  if (!input) throw new Error('Expected the launch-tool name draft input')
  return input
}

beforeEach(async () => {
  shellHostWidthPx = 1188
  document.documentElement.style.removeProperty('font-size')
  vi.stubGlobal('matchMedia', undefined)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('adaptive-workspace-shell')) {
      const width = shellHostWidthPx
      return {
        x: 0,
        y: 0,
        width,
        height: 600,
        top: 0,
        right: width,
        bottom: 600,
        left: 0,
        toJSON: () => ({}),
      } as DOMRect
    }
    return originalGetBoundingClientRect.call(this)
  })
  setLanguage('zh-CN')
  appearanceManager.__resetForTest()
  ;(window as any).electronAPI = createSettingsElectronApi()
  saveManager = (await import('../../utils/SaveManager.ts')).default
  GameSettingsComponent = (await import('../../components/settings/GameSettings.vue')).default
  SettingsViewComponent = (await import('../../pages/SettingsView.vue')).default
  saveManager.__resetSettingsSaveStateForTest()
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
    theme: 'auto',
    saveDataLocation: 'default',
    autoStart: false,
    minimizeToTray: true,
    autoBackupEnabled: false,
    screenshotLocation: 'default',
    recommendations: { enabled: true },
    appearance: { fontScale: 1.25 },
  } as any)
  vi.spyOn(saveManager, 'saveSettingsDiff').mockResolvedValue(true)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  await appearanceManager.init()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
  else delete (window as any).matchMedia
  if (originalElectronApi) Object.defineProperty(window, 'electronAPI', originalElectronApi)
  else delete (window as any).electronAPI
  appearanceManager.__resetForTest()
  saveManager.__resetSettingsSaveStateForTest()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-density')
  document.documentElement.removeAttribute('data-radius')
  document.documentElement.removeAttribute('data-shadow')
  document.documentElement.style.fontSize = ''
  document.documentElement.style.removeProperty('--color-accent')
  setLanguage(originalLanguage)
})

describe('设置页宿主宽度响应', () => {
  it.each([1188, 800])('切换分类时回到内容顶部，重复选择当前分类时保持滚动和焦点（%i）', async width => {
    const wrapper = await mountSettings(width)
    const general = wrapper.get<HTMLButtonElement>('button[data-category="general"]')
    const personalization = wrapper.get<HTMLButtonElement>('button[data-category="personalization"]')
    const content = wrapper.get<HTMLElement>('#settings-category-content').element

    general.element.focus()
    content.scrollTop = 90
    await general.trigger('click')
    expect(content.scrollTop).toBe(90)
    expect(document.activeElement).toBe(general.element)

    personalization.element.focus()
    await personalization.trigger('click')
    expect(personalization.attributes('aria-current')).toBe('page')
    expect(wrapper.get('#settings-category-content').element).toBe(content)
    expect(content.scrollTop).toBe(0)
    expect(document.activeElement).toBe(personalization.element)
  })

  it('按根rem把分类栏转为可关闭浮层，并在宽度恢复后还原停靠', async () => {
    const wrapper = await mountSettings()
    try {
      const saveCallsAtMount = vi.mocked(saveManager.saveSettingsDiff).mock.calls.length
      const shell = wrapper.findComponent(AdaptiveWorkspaceShell)
      const category = wrapper.get('button[data-category="games"]')
      expect(document.documentElement.style.fontSize).toBe('20px')
      expect(shell.element.getBoundingClientRect().width).toBe(1188)
      expect(shell.attributes('data-layout-pressure')).toBeUndefined()

      ;(category.element as HTMLButtonElement).focus()
      expect(document.activeElement).toBe(category.element)

      await resizeWorkspaceHost(900)

      expect(document.documentElement.style.fontSize).toBe('20px')
      expect(shell.element.getBoundingClientRect().width).toBe(900)
      expect(shell.attributes('data-layout-pressure')).toBe('true')
      expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(saveCallsAtMount)
      const panel = wrapper.get('.adaptive-workspace-shell__panel--left')
      expect(panel.classes()).toContain('adaptive-workspace-shell__panel--overlay')
      const restoredCategory = wrapper.get('button[data-category="games"]')
      expect(document.activeElement).toBe(restoredCategory.element)

      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      window.dispatchEvent(escape)
      await nextTick()
      await nextTick()

      expect(escape.defaultPrevented).toBe(true)
      expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
      const toggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
      expect(document.activeElement).toBe(toggle.element)
      expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(saveCallsAtMount)

      await toggle.trigger('click')
      await nextTick()
      const close = wrapper.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close')
      ;(close.element as HTMLButtonElement).focus()
      await close.trigger('click')
      await nextTick()
      await nextTick()
      expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
      expect(document.activeElement).toBe(toggle.element)
      expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(saveCallsAtMount)

      await toggle.trigger('click')
      await nextTick()
      await resizeWorkspaceHost(1000)

      expect(shell.attributes('data-layout-pressure')).toBeUndefined()
      const restoredPanel = wrapper.get('.adaptive-workspace-shell__panel--left')
      expect(restoredPanel.classes()).not.toContain('adaptive-workspace-shell__panel--overlay')
      expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(saveCallsAtMount)
    } finally {
      wrapper.unmount()
      const index = wrappers.indexOf(wrapper)
      if (index >= 0) wrappers.splice(index, 1)
    }
  })

  it('窄布局中键盘反复打开分类浮层时聚焦当前分类并由Escape回到切换按钮', async () => {
    const wrapper = await mountSettings()
    try {
      const saveCallsAtMount = vi.mocked(saveManager.saveSettingsDiff).mock.calls.length
      const shell = wrapper.findComponent(AdaptiveWorkspaceShell)
      const wideToggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
      ;(wideToggle.element as HTMLButtonElement).focus()
      await wideToggle.trigger('click')
      await nextTick()
      await wideToggle.trigger('click')
      await nextTick()
      expect(document.activeElement).toBe(wideToggle.element)

      await resizeWorkspaceHost(900)

      expect(shell.attributes('data-layout-pressure')).toBe('true')
      expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
      const toggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
      ;(toggle.element as HTMLButtonElement).focus()
      expect(document.activeElement).toBe(toggle.element)

      for (let cycle = 0; cycle < 2; cycle += 1) {
        // A focused native button's Enter activation dispatches click; assert real DOM focus afterward.
        await toggle.trigger('click')
        await nextTick()
        await nextTick()

        const activeCategory = wrapper.get('button.settings-category[aria-current="page"]')
        expect(activeCategory.attributes('data-category')).toBe('general')
        expect(document.activeElement).toBe(activeCategory.element)

        const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        window.dispatchEvent(escape)
        await nextTick()
        await nextTick()

        expect(escape.defaultPrevented).toBe(true)
        expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
        expect(document.activeElement).toBe(toggle.element)
      }

      expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(saveCallsAtMount)
    } finally {
      wrapper.unmount()
      const index = wrappers.indexOf(wrapper)
      if (index >= 0) wrappers.splice(index, 1)
    }
  })

  it('compact视口的分类浮层打开后也把焦点送入当前分类', async () => {
    const wrapper = await mountSettings(800)
    try {
      const saveCallsAtMount = vi.mocked(saveManager.saveSettingsDiff).mock.calls.length
      const shell = wrapper.findComponent(AdaptiveWorkspaceShell)
      expect(shell.attributes('data-layout-pressure')).toBeUndefined()
      expect(wrapper.get('.adaptive-workspace-shell__panel--left').classes())
        .toContain('adaptive-workspace-shell__panel--overlay')

      const closeInitialOverlay = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      window.dispatchEvent(closeInitialOverlay)
      await nextTick()
      await nextTick()
      expect(closeInitialOverlay.defaultPrevented).toBe(true)

      const toggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
      ;(toggle.element as HTMLButtonElement).focus()
      expect(document.activeElement).toBe(toggle.element)
      await toggle.trigger('click')
      await nextTick()
      await nextTick()

      const activeCategory = wrapper.get('button.settings-category[aria-current="page"]')
      expect(activeCategory.attributes('data-category')).toBe('general')
      expect(document.activeElement).toBe(activeCategory.element)

      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      window.dispatchEvent(escape)
      await nextTick()
      await nextTick()
      expect(escape.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(toggle.element)
      expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(saveCallsAtMount)
    } finally {
      wrapper.unmount()
      const index = wrappers.indexOf(wrapper)
      if (index >= 0) wrappers.splice(index, 1)
    }
  })

  it('窄布局切换时焦点已移到设置页外不会被分类栏恢复抢走', async () => {
    const wrapper = await mountSettings()
    const externalButton = document.createElement('button')
    externalButton.type = 'button'
    document.body.append(externalButton)
    try {
      const saveCallsAtMount = vi.mocked(saveManager.saveSettingsDiff).mock.calls.length
      const shell = wrapper.findComponent(AdaptiveWorkspaceShell)
      const category = wrapper.get('button[data-category="games"]')
      ;(category.element as HTMLButtonElement).focus()

      shellHostWidthPx = 900
      window.dispatchEvent(new Event('resize'))
      externalButton.focus()
      await flushPromises()
      await nextTick()

      expect(shell.attributes('data-layout-pressure')).toBe('true')
      expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
      expect(document.activeElement).toBe(externalButton)
      expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(saveCallsAtMount)
    } finally {
      wrapper.unmount()
      externalButton.remove()
      const index = wrappers.indexOf(wrapper)
      if (index >= 0) wrappers.splice(index, 1)
    }
  })

  it('宿主宽度变化不保存或丢失GameSettings内的启动工具草稿', async () => {
    const wrapper = await mountSettings()
    try {
      const saveCallsAtMount = vi.mocked(saveManager.saveSettingsDiff).mock.calls.length
      if (!GameSettingsComponent) throw new Error('The real GameSettings was not imported after electronAPI setup.')
      const gameSettingsType = GameSettingsComponent
      await wrapper.get('button[data-category="games"]').trigger('click')
      await flushPromises()
      const gameSettings = wrapper.findComponent(gameSettingsType)
      expect(gameSettings.exists()).toBe(true)
      const gameSettingsInstance = gameSettings.vm

      await wrapper.get('[data-testid="launch-tools-add"]').trigger('click')
      await flushPromises()
      const name = findDraftNameInput()
      name.value = 'Resize draft'
      name.dispatchEvent(new Event('input', { bubbles: true }))
      await flushPromises()

      await resizeWorkspaceHost(900)

      expect(wrapper.findComponent(gameSettingsType).vm).toBe(gameSettingsInstance)
      expect(findDraftNameInput().value).toBe('Resize draft')
      expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(saveCallsAtMount)

      await resizeWorkspaceHost(1000)

      expect(wrapper.findComponent(gameSettingsType).vm).toBe(gameSettingsInstance)
      expect(findDraftNameInput().value).toBe('Resize draft')
      expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(saveCallsAtMount)
    } finally {
      wrapper.unmount()
      const index = wrappers.indexOf(wrapper)
      if (index >= 0) wrappers.splice(index, 1)
    }
  })
})
