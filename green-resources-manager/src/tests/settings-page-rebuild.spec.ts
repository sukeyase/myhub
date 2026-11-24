import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import appearanceManager from '../composables/useAppearance'
import saveManager from '../utils/SaveManager'
import SettingsView from '../pages/SettingsView.vue'
import GlobalAudioPlayer from '../components/GlobalAudioPlayer.vue'
import AudioSettings from '../components/settings/AudioSettings.vue'
import confirmService from '../utils/ConfirmService'

const categoryIds = [
  'general',
  'personalization',
  'pageManagement',
  'games',
  'images',
  'videos',
  'audios',
  'novels',
  'websites',
  'archive',
  'pet',
  'lanMobile',
  'updates',
] as const

const categoryComponents: Record<string, string> = {
  general: 'GeneralSettings',
  personalization: 'PersonalizationSettings',
  pageManagement: 'PageManagementSettings',
  games: 'GameSettings',
  images: 'ImageSettings',
  videos: 'VideoSettings',
  audios: 'AudioSettings',
  novels: 'NovelSettings',
  websites: 'WebsiteSettings',
  updates: 'UpdateSettings',
  archive: 'ArchiveSettings',
  pet: 'PetSettings',
  lanMobile: 'LanMobileSettings',
}

const componentStubs: Record<string, any> = {
  AppIcon: true,
  AppPageHeader: true,
}

for (const [categoryId, componentName] of Object.entries(categoryComponents)) {
  componentStubs[componentName] = defineComponent({
    name: `SettingsPanel${categoryId}`,
    template: `<div data-testid="settings-panel-${categoryId}"></div>`,
  })
}

const originalLanguage = getCurrentLanguage()
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')
const originalElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
const wrappers: VueWrapper[] = []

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
      },
    }),
    themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
    getAppVersion: vi.fn().mockResolvedValue('0.4.0'),
  }
}

async function mountSettings(width: number) {
  installMatchMedia(width)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: defineComponent({ template: '<div />' }) }],
  })
  await router.push({ name: 'home' })
  await router.isReady()

  const wrapper = mount(SettingsView, {
    attachTo: document.body,
    global: {
      plugins: [router, i18n as any],
      stubs: componentStubs,
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  await nextTick()
  return wrapper
}

function unmountTracked(wrapper: VueWrapper) {
  wrapper.unmount()
  const index = wrappers.indexOf(wrapper)
  if (index >= 0) wrappers.splice(index, 1)
}

beforeEach(() => {
  setLanguage('zh-CN')
  saveManager.__resetSettingsSaveStateForTest()
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
    theme: 'auto',
    saveDataLocation: 'default',
    autoStart: false,
    minimizeToTray: true,
    autoBackupEnabled: false,
    screenshotLocation: 'default',
    recommendations: { enabled: true },
  } as any)
  vi.spyOn(saveManager, 'saveSettings').mockResolvedValue(true)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  appearanceManager.__resetForTest()
  ;(window as any).electronAPI = createSettingsElectronApi()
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

describe('设置页外壳结构', () => {
  it('保留全部 13 个分类并切换到各自的现有设置内容', async () => {
    const wrapper = await mountSettings(1440)
    try {
      const buttons = wrapper.findAll('button[data-category]')
      expect(buttons.map((button) => button.attributes('data-category'))).toEqual(categoryIds)
      expect(buttons).toHaveLength(13)

      for (const categoryId of categoryIds) {
        const button = wrapper.get(`button[data-category="${categoryId}"]`)
        await button.trigger('click')
        expect(button.attributes('aria-current')).toBe('page')
        expect(wrapper.find(`[data-testid="settings-panel-${categoryId}"]`).exists()).toBe(true)
        expect(wrapper.findAll('[data-testid^="settings-panel-"]')).toHaveLength(1)
      }

      expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
      expect(wrapper.find('[data-testid="settings-content"]').exists()).toBe(true)
    } finally {
      unmountTracked(wrapper)
    }
  })

  it('uses the shell docking and compact overlay modes at 1440, 1100, and 800 widths', async () => {
    for (const [width, isOverlay] of [[1440, false], [1100, false], [800, true]] as const) {
      const wrapper = await mountSettings(width)
      try {
        const panel = wrapper.get('.adaptive-workspace-shell__panel--left')
        expect(panel.classes().includes('adaptive-workspace-shell__panel--overlay')).toBe(isOverlay)
        expect(wrapper.find('[data-testid="settings-content"]').exists()).toBe(true)
      } finally {
        unmountTracked(wrapper)
      }
    }
  })
})

describe('设置页窄屏分类浮层', () => {
  it('关闭并重新打开分类浮层后保留所选分类和内容，并把焦点交回 shell toggle', async () => {
    const wrapper = await mountSettings(800)
    try {
      const selected = wrapper.get('button[data-category="videos"]')
      await selected.trigger('click')
      expect(selected.attributes('aria-current')).toBe('page')
      expect(wrapper.find('[data-testid="settings-panel-videos"]').exists()).toBe(true)

      const close = wrapper.get(
        '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close',
      )
      ;(close.element as HTMLButtonElement).focus()
      expect(document.activeElement).toBe(close.element)
      await close.trigger('click')
      await nextTick()
      await nextTick()

      expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
      expect(wrapper.find('[data-testid="settings-content"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="settings-panel-videos"]').exists()).toBe(true)
      const toggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
      expect(document.activeElement).toBe(toggle.element)

      await toggle.trigger('click')
      await nextTick()

      expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
      expect(wrapper.get('button[data-category="videos"]').attributes('aria-current')).toBe('page')
      expect(wrapper.find('[data-testid="settings-panel-videos"]').exists()).toBe(true)
    } finally {
      unmountTracked(wrapper)
    }
  })

  it('closes from an unconsumed Escape and returns focus while preserving the selection', async () => {
    const wrapper = await mountSettings(800)
    try {
      const selected = wrapper.get('button[data-category="pet"]')
      await selected.trigger('click')
      const close = wrapper.get(
        '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close',
      )
      ;(close.element as HTMLButtonElement).focus()

      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      window.dispatchEvent(event)
      await nextTick()
      await nextTick()

      expect(event.defaultPrevented).toBe(true)
      expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
      expect(wrapper.find('[data-testid="settings-content"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="settings-panel-pet"]').exists()).toBe(true)
      const toggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
      expect(document.activeElement).toBe(toggle.element)

      await toggle.trigger('click')
      await nextTick()

      expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
      expect(wrapper.get('button[data-category="pet"]').attributes('aria-current')).toBe('page')
      expect(wrapper.find('[data-testid="settings-panel-pet"]').exists()).toBe(true)
    } finally {
      unmountTracked(wrapper)
    }
  })
})


describe('audio layout reset integration', () => {
  it.each([true, false])('only broadcasts the default player layout after an accepted successful reset (saved=%s)', async saved => {
    const settings = await mountSettings(1178)
    const player = mount(GlobalAudioPlayer, { props: { mainbarTarget: '' } })
    const panel = mount(AudioSettings, { props: { settings: (settings.vm as any).settings, 'onUpdate:settings': (change: any) => (settings.vm as any).handleSettingUpdate(change) } })
    try {
      await flushPromises()
      await panel.get('select').setValue('bottom')
      expect((player.vm as any).playerLayout).toBe('bottom')
      vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
      vi.mocked(saveManager.saveSettings).mockResolvedValue(saved)
      await (settings.vm as any).resetSettings(); await flushPromises()
      expect((player.vm as any).playerLayout).toBe(saved ? 'mainbar' : 'bottom')
      expect(saveManager.saveSettings).toHaveBeenCalled()
    } finally { panel.unmount(); player.unmount(); unmountTracked(settings) }
  })

  it('does not broadcast a late reset result after the settings owner unmounts', async () => {
    const settings = await mountSettings(1178)
    const events: string[] = []
    const listener = (event: Event) => events.push((event as CustomEvent).detail)
    window.addEventListener('audio-player-layout-changed', listener)
    try {
      vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
      let finish!: (result: boolean) => void
      vi.mocked(saveManager.saveSettings).mockImplementation(() => new Promise(resolve => { finish = resolve }))
      const resetting = (settings.vm as any).resetSettings()
      await flushPromises()
      expect(finish).toBeTypeOf('function')
      unmountTracked(settings)
      finish(true); await resetting; await flushPromises()
      expect(events).toEqual([])
    } finally { window.removeEventListener('audio-player-layout-changed', listener) }
  })
})
