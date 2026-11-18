import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, onMounted, onUnmounted } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import appearanceManager from '../../composables/useAppearance'
import { __resetWorkspacePanelSessionForTest } from '../../composables/useWorkspacePanels'
import saveManager from '../../utils/SaveManager'
import SettingsView from '../../pages/SettingsView.vue'

interface LocaleGolden {
  locale: string
  settingsTitle: string
  videoCategory: string
  collapse: string
  show: string
  close: string
}

const zhCnGolden: LocaleGolden = {
  locale: 'zh-CN',
  settingsTitle: '设置',
  videoCategory: '视频',
  collapse: '收起设置',
  show: '显示设置',
  close: '关闭设置',
}

const localeCases: LocaleGolden[] = [
  zhCnGolden,
  {
    locale: 'zh-TW',
    settingsTitle: '設定',
    videoCategory: '影片',
    collapse: '收合設定',
    show: '顯示設定',
    close: '關閉設定',
  },
  {
    locale: 'en',
    settingsTitle: 'Settings',
    videoCategory: 'Videos',
    collapse: 'Collapse Settings',
    show: 'Show Settings',
    close: 'Close Settings',
  },
  {
    locale: 'ja',
    settingsTitle: '設定',
    videoCategory: '動画',
    collapse: '設定を折りたたむ',
    show: '設定を表示',
    close: '設定を閉じる',
  },
]

interface LocaleViewportCase extends LocaleGolden {
  golden: LocaleGolden
  width: number
  mode: 'docked' | 'compact'
}

const localeViewportCases: LocaleViewportCase[] = localeCases.flatMap((golden) => [
  { ...golden, golden, width: 1440, mode: 'docked' as const },
  { ...golden, golden, width: 800, mode: 'compact' as const },
])

const categoryComponents = {
  general: 'GeneralSettings',
  videos: 'VideoSettings',
}

let videoPanelMountCount = 0
let videoPanelUnmountCount = 0

function createPanelStub(categoryId: string, componentName: string) {
  return defineComponent({
    name: componentName,
    setup() {
      if (categoryId === 'videos') {
        onMounted(() => {
          videoPanelMountCount += 1
        })
        onUnmounted(() => {
          videoPanelUnmountCount += 1
        })
      }
      return () => h('div', { 'data-testid': 'settings-panel-' + categoryId })
    },
  })
}

const settingsPanelStubs: Record<string, ReturnType<typeof createPanelStub>> = {}
for (const [categoryId, componentName] of Object.entries(categoryComponents)) {
  settingsPanelStubs[componentName] = createPanelStub(categoryId, componentName)
}

interface OwnedMount {
  host: HTMLDivElement
  wrapper?: VueWrapper
}

const ownedMounts: OwnedMount[] = []
const mediaQueryListenerSets: Array<Set<EventListenerOrEventListenerObject>> = []

let languageBeforeTest = 'zh-CN'
let rootAttributesBeforeTest = new Map<string, string>()
let bodyAttributesBeforeTest = new Map<string, string>()
let localStorageBeforeTest = new Map<string, string>()
let matchMediaDescriptorBeforeTest: PropertyDescriptor | undefined
let electronApiDescriptorBeforeTest: PropertyDescriptor | undefined

function captureAttributes(element: Element): Map<string, string> {
  const snapshot = new Map<string, string>()
  for (const attribute of Array.from(element.attributes)) {
    snapshot.set(attribute.name, attribute.value)
  }
  return snapshot
}

function restoreAttributes(element: Element, snapshot: Map<string, string>): void {
  for (const attribute of Array.from(element.attributes)) {
    if (!snapshot.has(attribute.name)) element.removeAttribute(attribute.name)
  }
  for (const [name, value] of snapshot) element.setAttribute(name, value)
}

function captureLocalStorage(): Map<string, string> {
  const snapshot = new Map<string, string>()
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key === null) continue
    const value = localStorage.getItem(key)
    if (value !== null) snapshot.set(key, value)
  }
  return snapshot
}

function restoreLocalStorage(snapshot: Map<string, string>): void {
  const currentKeys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
  for (const key of currentKeys) {
    if (key !== null && !snapshot.has(key)) localStorage.removeItem(key)
  }
  for (const [key, value] of snapshot) localStorage.setItem(key, value)
}

function restoreOwnDescriptor(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
}

function installMatchMedia(width: number): void {
  const matchMedia = (query: string) => {
    const maxWidth = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    const listeners = new Set<EventListenerOrEventListenerObject>()
    mediaQueryListenerSets.push(listeners)
    return {
      media: query,
      matches: width <= maxWidth,
      onchange: null,
      addEventListener: (_type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (listener !== null) listeners.add(listener)
      },
      removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (listener !== null) listeners.delete(listener)
      },
      addListener: (listener: EventListenerOrEventListenerObject | null) => {
        if (listener !== null) listeners.add(listener)
      },
      removeListener: (listener: EventListenerOrEventListenerObject | null) => {
        if (listener !== null) listeners.delete(listener)
      },
      dispatchEvent: () => true,
    } as unknown as MediaQueryList
  }
  vi.stubGlobal('matchMedia', matchMedia)
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: matchMedia })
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
    themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [], packages: [] }),
    getSaveDataDirectory: vi.fn().mockResolvedValue(''),
    getScreenshotsDirectory: vi.fn().mockResolvedValue(''),
    getAutoStart: vi.fn().mockResolvedValue({ success: true, enabled: false }),
    getMinimizeToTray: vi.fn().mockResolvedValue({ success: true, enabled: true }),
    getAppVersion: vi.fn().mockResolvedValue('0.4.0'),
    setScreenshotsDirectory: vi.fn().mockResolvedValue({ canceled: true }),
    setSaveDataDirectory: vi.fn().mockResolvedValue({ canceled: true }),
    ensureDirectory: vi.fn().mockResolvedValue({ ok: true }),
    openFolder: vi.fn().mockResolvedValue({ ok: false }),
    showNotification: vi.fn(),
  }
}

function requireElement<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
  description: string,
): T {
  const element = root.querySelector(selector)
  if (!element) throw new Error('Expected ' + description + ' at selector ' + selector)
  return element as T
}

async function mountSettings(width: number): Promise<{ host: HTMLDivElement; wrapper: VueWrapper }> {
  const host = document.createElement('div')
  const ownedMount: OwnedMount = { host }
  ownedMounts.push(ownedMount)
  document.body.appendChild(host)
  installMatchMedia(width)

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: defineComponent({ template: '<div />' }) }],
  })
  await router.push({ name: 'home' })
  await router.isReady()

  const wrapper = mount(SettingsView, {
    attachTo: host,
    global: {
      plugins: [router, i18n as any],
      stubs: settingsPanelStubs,
    },
  })
  ownedMount.wrapper = wrapper
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
  return { host, wrapper }
}

async function selectVideoCategory(host: ParentNode): Promise<void> {
  const button = requireElement<HTMLButtonElement>(
    host,
    'button[data-category="videos"]',
    'video category button',
  )
  button.click()
  await nextTick()
}

function releaseOwnedMounts(): string[] {
  const failures: string[] = []
  for (const ownedMount of ownedMounts.splice(0).reverse()) {
    try {
      ownedMount.wrapper?.unmount()
    } catch (error) {
      failures.push('Vue mount unmount failed: ' + String(error))
    } finally {
      try {
        if (ownedMount.host.parentNode) ownedMount.host.parentNode.removeChild(ownedMount.host)
      } catch (error) {
        failures.push('Owned mount host removal failed: ' + String(error))
      }
    }
  }
  return failures
}

function getVideoSelection(
  host: ParentNode,
  golden: LocaleGolden,
): { button: HTMLButtonElement; panel: HTMLElement } {
  const button = requireElement<HTMLButtonElement>(
    host,
    'button[data-category="videos"]',
    'video category button',
  )
  expect(button.getAttribute('aria-current')).toBe('page')
  expect.soft(button.textContent?.trim() ?? '').toBe(golden.videoCategory)
  expect.soft(
    requireElement(host, '#settings-category-title', 'selected category heading').textContent?.trim() ?? '',
  ).toBe(golden.videoCategory)

  const panels = Array.from(host.querySelectorAll<HTMLElement>('[data-testid^="settings-panel-"]'))
  expect(panels).toHaveLength(1)
  const panel = requireElement<HTMLElement>(
    host,
    '[data-testid="settings-panel-videos"]',
    'video settings panel',
  )
  expect(panel.getAttribute('data-testid')).toBe('settings-panel-videos')
  return { button, panel }
}

function assertLocalizedPageLabels(
  host: ParentNode,
  golden: LocaleGolden,
): void {
  expect.soft(
    requireElement(host, '.adaptive-workspace-shell__panel--left', 'settings category panel')
      .getAttribute('aria-label'),
  ).toBe(golden.settingsTitle)
  expect.soft(
    requireElement(host, '[data-testid="settings-category-rail"]', 'settings category navigation')
      .getAttribute('aria-label'),
  ).toBe(golden.settingsTitle)
  expect.soft(
    requireElement(host, '.app-page-header__title', 'settings page header').textContent?.trim() ?? '',
  ).toBe(golden.settingsTitle)
}

beforeEach(() => {
  languageBeforeTest = getCurrentLanguage()
  rootAttributesBeforeTest = captureAttributes(document.documentElement)
  bodyAttributesBeforeTest = captureAttributes(document.body)
  localStorageBeforeTest = captureLocalStorage()
  matchMediaDescriptorBeforeTest = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  electronApiDescriptorBeforeTest = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  mediaQueryListenerSets.length = 0
  videoPanelMountCount = 0
  videoPanelUnmountCount = 0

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
  __resetWorkspacePanelSessionForTest()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: createSettingsElectronApi(),
  })
})

afterEach(() => {
  const cleanupFailures = releaseOwnedMounts()

  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  appearanceManager.__resetForTest()
  saveManager.__resetSettingsSaveStateForTest()
  __resetWorkspacePanelSessionForTest()
  const unreleasedMediaListenerCount = mediaQueryListenerSets.reduce(
    (count, listeners) => count + listeners.size,
    0,
  )
  setLanguage(languageBeforeTest)
  restoreLocalStorage(localStorageBeforeTest)
  restoreAttributes(document.documentElement, rootAttributesBeforeTest)
  restoreAttributes(document.body, bodyAttributesBeforeTest)
  restoreOwnDescriptor(window, 'matchMedia', matchMediaDescriptorBeforeTest)
  restoreOwnDescriptor(window, 'electronAPI', electronApiDescriptorBeforeTest)

  expect(cleanupFailures).toEqual([])
  expect(unreleasedMediaListenerCount).toBe(0)
})

describe('SettingsView public shell labels across locales', () => {
  it.each(localeViewportCases)(
    'localizes $locale labels and preserves the video selection at $width px ($mode)',
    async ({ golden, locale, width, mode }) => {
      setLanguage(locale)
      const { host } = await mountSettings(width)
      const shell = requireElement<HTMLElement>(host, '.adaptive-workspace-shell', 'workspace shell')
      const panel = requireElement<HTMLElement>(
        host,
        '.adaptive-workspace-shell__panel--left',
        'open settings category panel',
      )

      expect(shell.getAttribute('data-viewport-mode')).toBe(mode === 'docked' ? 'desktop' : 'compact')
      assertLocalizedPageLabels(host, golden)
      await selectVideoCategory(host)
      const video = getVideoSelection(host, golden)
      expect(host.querySelector('.adaptive-workspace-shell__panel--right')).toBeNull()

      if (mode === 'docked') {
        expect(panel.classList.contains('adaptive-workspace-shell__panel--overlay')).toBe(false)
        const toggle = requireElement<HTMLButtonElement>(
          host,
          '.adaptive-workspace-shell__toggle--left',
          'docked settings toggle',
        )
        expect.soft(toggle.getAttribute('aria-label')).toBe(golden.collapse)
        expect(toggle.getAttribute('aria-expanded')).toBe('true')

        toggle.click()
        await nextTick()
        expect(host.querySelector('.adaptive-workspace-shell__panel--left')).toBeNull()
        expect(host.querySelector('[data-testid="settings-content"]')).not.toBeNull()
        expect(host.querySelector('[data-testid="settings-panel-videos"]')).toBe(video.panel)
        expect.soft(toggle.getAttribute('aria-label')).toBe(golden.show)
        expect(toggle.getAttribute('aria-expanded')).toBe('false')

        toggle.click()
        await nextTick()
        expect(host.querySelector('.adaptive-workspace-shell__panel--left')).not.toBeNull()
        expect(host.querySelector('button[data-category="videos"]')?.getAttribute('aria-current')).toBe('page')
        expect(host.querySelector('[data-testid="settings-panel-videos"]')).toBe(video.panel)
        expect(host.querySelector('.adaptive-workspace-shell__panel--right')).toBeNull()
        return
      }

      expect(panel.classList.contains('adaptive-workspace-shell__panel--overlay')).toBe(true)
      const close = requireElement<HTMLButtonElement>(
        host,
        '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close',
        'compact settings close control',
      )
      expect.soft(
        requireElement(
          host,
          '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close-title',
          'compact settings panel heading',
        ).textContent?.trim() ?? '',
      ).toBe(golden.settingsTitle)
      expect.soft(close.getAttribute('aria-label')).toBe(golden.close)
      expect.soft(close.getAttribute('title')).toBe(golden.close)

      close.focus()
      close.click()
      await nextTick()
      await nextTick()
      expect(host.querySelector('.adaptive-workspace-shell__panel--left')).toBeNull()
      expect(host.querySelector('[data-testid="settings-category-rail"]')).toBeNull()
      expect(host.querySelector('[data-testid="settings-content"]')).not.toBeNull()
      expect(host.querySelector('[data-testid="settings-panel-videos"]')).toBe(video.panel)

      const toggle = requireElement<HTMLButtonElement>(
        host,
        '.adaptive-workspace-shell__toggle--left',
        'compact settings show control',
      )
      expect.soft(toggle.getAttribute('aria-label')).toBe(golden.show)
      expect(toggle.getAttribute('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(toggle)
      toggle.click()
      await nextTick()

      expect(host.querySelector('.adaptive-workspace-shell__panel--left')).not.toBeNull()
      expect(host.querySelector('button[data-category="videos"]')?.getAttribute('aria-current')).toBe('page')
      expect(host.querySelector('[data-testid="settings-panel-videos"]')).toBe(video.panel)
      expect(host.querySelector('.adaptive-workspace-shell__panel--right')).toBeNull()
    },
  )

  it('updates the same mounted settings view in all four locales without remounting video settings or saving', async () => {
    setLanguage(zhCnGolden.locale)
    const { host } = await mountSettings(800)
    const pageRoot = requireElement<HTMLElement>(host, '.settings-view', 'settings view root')
    const pageHeader = requireElement<HTMLElement>(host, '.app-page-header__title', 'settings page header')
    const aside = requireElement<HTMLElement>(
      host,
      '.adaptive-workspace-shell__panel--left',
      'compact settings category panel',
    )
    const close = requireElement<HTMLButtonElement>(
      host,
      '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close',
      'compact settings close control',
    )
    const overlayHeading = requireElement<HTMLElement>(
      host,
      '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close-title',
      'compact settings panel heading',
    )
    await selectVideoCategory(host)
    const video = getVideoSelection(host, zhCnGolden)
    const savesBeforeLocaleSwitch = vi.mocked(saveManager.saveSettings).mock.calls.length

    expect(videoPanelMountCount).toBe(1)
    expect(videoPanelUnmountCount).toBe(0)
    assertLocalizedPageLabels(host, zhCnGolden)
    expect.soft(overlayHeading.textContent?.trim() ?? '').toBe(zhCnGolden.settingsTitle)
    expect.soft(close.getAttribute('aria-label')).toBe(zhCnGolden.close)
    expect.soft(close.getAttribute('title')).toBe(zhCnGolden.close)

    for (const golden of localeCases.slice(1)) {
      setLanguage(golden.locale)
      await nextTick()
      await flushPromises()
      await nextTick()

      expect(requireElement(host, '.settings-view', 'same settings view root')).toBe(pageRoot)
      expect(requireElement(host, '.app-page-header__title', 'same page header')).toBe(pageHeader)
      expect(
        requireElement(host, '.adaptive-workspace-shell__panel--left', 'same settings panel'),
      ).toBe(aside)
      expect(
        requireElement(
          host,
          '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close',
          'same overlay close control',
        ),
      ).toBe(close)
      expect(
        requireElement(
          host,
          '.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close-title',
          'same overlay heading',
        ),
      ).toBe(overlayHeading)
      expect(requireElement(host, 'button[data-category="videos"]', 'same video category button'))
        .toBe(video.button)
      expect(requireElement(host, '[data-testid="settings-panel-videos"]', 'same video panel'))
        .toBe(video.panel)

      assertLocalizedPageLabels(host, golden)
      expect.soft(overlayHeading.textContent?.trim() ?? '').toBe(golden.settingsTitle)
      expect.soft(close.getAttribute('aria-label')).toBe(golden.close)
      expect.soft(close.getAttribute('title')).toBe(golden.close)
      getVideoSelection(host, golden)
      expect(videoPanelMountCount).toBe(1)
      expect(videoPanelUnmountCount).toBe(0)
      expect(vi.mocked(saveManager.saveSettings).mock.calls).toHaveLength(savesBeforeLocaleSwitch)
    }
  })
})
