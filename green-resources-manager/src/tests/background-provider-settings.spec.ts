import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import GeneralSettings from '../components/settings/GeneralSettings.vue'
import i18n from '../locales'

type ProviderStatus = {
  ok: true
  provider: 'wallpaper-engine'
  phase: 'reserved'
  enabled: false
  fallback: 'static'
  capabilities: { launch: false; embed: false }
}

const reservedStatus: ProviderStatus = {
  ok: true,
  provider: 'wallpaper-engine',
  phase: 'reserved',
  enabled: false,
  fallback: 'static',
  capabilities: { launch: false, embed: false },
}

const expectedSurfaceMaterialCopy = {
  'zh-CN': {
    title: '局部毛玻璃',
    description: '切换内容区域的普通或毛玻璃材质。静态主题背景、自定义图片与背景关闭选项单独设置。',
  },
  'zh-TW': {
    title: '局部毛玻璃',
    description: '切換內容區域的一般或毛玻璃材質。靜態主題背景、自訂圖片與關閉背景選項另行設定。',
  },
  en: {
    title: 'Local glass surfaces',
    description: 'Switch content areas between ordinary and frosted surfaces. Static theme backgrounds, custom images and the no-background option are configured separately.',
  },
  ja: {
    title: 'コンテンツ領域のすりガラス',
    description: 'コンテンツ領域を通常・すりガラス表示に切り替えます。静的なテーマ背景、カスタム画像、背景なしの設定はそれぞれ独立しています。',
  },
} as const

const DatabaseSnapshotSettingsStub = defineComponent({
  name: 'DatabaseSnapshotSettings',
  setup(_, { expose }) {
    expose({
      prepareExit: async () => ({ ok: true }),
      commitExit: async () => ({ ok: true }),
      abortExit: () => ({ ok: true }),
    })
    return () => h('div', { 'data-testid': 'database-snapshot-exit-owner' })
  },
})

const generalSettingsStubs = {
  SettingToggle: true,
  SettingSelect: true,
  SettingInput: true,
  SettingSlider: true,
  SettingFilePicker: true,
  DatabaseSnapshotSettings: DatabaseSnapshotSettingsStub,
  FunShortcutInput: true,
  AppIcon: true,
}

const mountedCleanups: Array<() => void> = []
let originalLocale = 'zh-CN'
let originalElectronApiDescriptor: PropertyDescriptor | undefined

function makeSettings() {
  return {
    theme: 'a',
    autoStart: false,
    minimizeToTray: false,
    disguiseMode: false,
    safetyKeyEnabled: false,
    safetyKeyShortcut: 'Esc',
    safetyKeyUrl: '',
    recommendations: { enabled: true },
    showWindowShortcutEnabled: false,
    showWindowShortcut: 'F2',
    saveDataLocation: 'default',
    saveDataPath: '',
    autoBackupEnabled: false,
    autoBackupInterval: 15,
    maxBackupCount: 5,
    appearance: {
      themeId: 'a',
      surfaceMaterial: 'frosted',
      categoryCardStyle: 'minimal',
      characterMotionEnabled: true,
    },
  }
}

function installElectronApi(api: unknown): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function mountGeneralSettings(settings = makeSettings()) {
  const host = document.createElement('div')
  const mountPoint = document.createElement('div')
  host.appendChild(mountPoint)
  document.body.appendChild(host)

  const wrapper = mount(GeneralSettings, {
    attachTo: mountPoint,
    props: { settings },
    global: { plugins: [i18n], stubs: generalSettingsStubs },
  })

  let mounted = true
  const cleanup = () => {
    if (!mounted) return
    mounted = false
    wrapper.unmount()
    host.remove()
  }
  mountedCleanups.push(cleanup)
  return { wrapper, cleanup }
}

function rowFor(wrapper: any) {
  return wrapper.get('[data-testid="background-provider-row"]')
}

function statusFor(wrapper: any) {
  return wrapper.get('[data-testid="background-provider-status"]')
}

function readLocaleSettings(locale: string): Record<string, any> {
  return JSON.parse(readFileSync(resolve(process.cwd(), `src/locales/${locale}/settings.json`), 'utf8'))
}

beforeEach(() => {
  originalLocale = i18n.global.locale.value
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
})

afterEach(() => {
  for (const cleanup of mountedCleanups.splice(0).reverse()) cleanup()
  i18n.global.locale.value = originalLocale as any
  if (originalElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
  } else {
    delete (window as any).electronAPI
  }
  vi.restoreAllMocks()
})

describe('GeneralSettings Wallpaper Engine reserved status', () => {
  it('reads once with no arguments and renders a read-only reserved row without changing settings', async () => {
    i18n.global.locale.value = 'en'
    const getBackgroundProviderStatus = vi.fn(() => Promise.resolve(reservedStatus))
    installElectronApi({ getBackgroundProviderStatus })
    const settings = makeSettings()
    const originalSettings = JSON.parse(JSON.stringify(settings))
    const providerCopy = readLocaleSettings('en').backgroundProvider
    const { wrapper, cleanup } = mountGeneralSettings(settings)

    await flushPromises()

    const row = rowFor(wrapper)
    const status = statusFor(wrapper)
    expect(getBackgroundProviderStatus).toHaveBeenCalledTimes(1)
    expect(getBackgroundProviderStatus).toHaveBeenCalledWith()
    expect(status.text()).toBe('Interface reserved')
    expect(row.find('.grm-desktop-general-settings__title').text()).toBe(providerCopy.title)
    expect(row.find('.grm-desktop-general-settings__description').text()).toBe(providerCopy.description)
    expect(status.attributes()).toMatchObject({
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    })
    expect(status.attributes('aria-labelledby')).toBeTruthy()
    expect(status.attributes('aria-describedby')).toBeTruthy()
    expect(row.findAll('button, input, a')).toHaveLength(0)
    expect(row.attributes('tabindex')).toBeUndefined()
    expect(row.attributes('aria-disabled')).toBeUndefined()
    expect(settings).toEqual(originalSettings)
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    expect(row.text()).not.toMatch(/\bUNAUTHORIZED\b|private failure detail|Error:\s|stack trace/i)

    await wrapper.setProps({
      settings: {
        ...settings,
        theme: 'b',
        appearance: {
          ...settings.appearance,
          themeId: 'b',
          surfaceMaterial: 'ordinary',
          background: { source: 'user', enabled: true, path: 'synthetic-background.png' },
        },
      },
    })
    expect(getBackgroundProviderStatus).toHaveBeenCalledTimes(1)
    cleanup()
  })

  it('shows the checking state while pending and does not make the provider read part of exit work', async () => {
    i18n.global.locale.value = 'en'
    let resolveStatus!: (value: ProviderStatus) => void
    const request = new Promise<ProviderStatus>((resolveRequest) => { resolveStatus = resolveRequest })
    const getBackgroundProviderStatus = vi.fn(() => request)
    installElectronApi({ getBackgroundProviderStatus })
    const { wrapper, cleanup } = mountGeneralSettings()

    expect(statusFor(wrapper).text()).toBe('Reading status…')
    expect(getBackgroundProviderStatus).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="category-card-style-select"]').exists()).toBe(true)

    const exitResult = await (wrapper.vm as any).prepareExit('provider-status-pending')
    expect(exitResult).toEqual({ ok: true })
    expect((wrapper.vm as any).abortExit('provider-status-pending')).toEqual({ ok: true })
    expect(statusFor(wrapper).text()).toBe('Reading status…')
    expect(wrapper.emitted('update:settings')).toBeUndefined()

    resolveStatus(reservedStatus)
    await flushPromises()
    expect(statusFor(wrapper).text()).toBe('Interface reserved')
    cleanup()
  })

  it('uses the unavailable state when the read method is absent', async () => {
    i18n.global.locale.value = 'en'
    installElectronApi({})
    const { wrapper, cleanup } = mountGeneralSettings()

    await flushPromises()

    expect(statusFor(wrapper).text()).toBe('Status unavailable')
    expect(rowFor(wrapper).find('.grm-desktop-general-settings__description').text())
      .toBe(readLocaleSettings('en').backgroundProvider.unavailableDescription)
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    cleanup()
  })

  const unavailableReaderCases: Array<[string, () => unknown]> = [
    ['throws synchronously', () => { throw new Error('private failure detail') }],
    ['rejects asynchronously', () => Promise.reject(new Error('private failure detail'))],
    ['returns an unauthorized result', () => ({ ok: false, code: 'UNAUTHORIZED', message: 'private failure detail' })],
    ['returns an unexpected phase', () => ({ ...reservedStatus, phase: 'playing' })],
    ['returns an enabled capability', () => ({ ...reservedStatus, capabilities: { launch: true, embed: false } })],
    ['returns an enabled embed capability', () => ({ ...reservedStatus, capabilities: { launch: false, embed: true } })],
    ['returns an invalid result shape', () => null],
  ]

  it.each(unavailableReaderCases)('shows neutral unavailable copy when the provider reader %s', async (_, readStatus) => {
    i18n.global.locale.value = 'en'
    const getBackgroundProviderStatus = vi.fn(() => readStatus())
    installElectronApi({ getBackgroundProviderStatus })
    const { wrapper, cleanup } = mountGeneralSettings()

    await flushPromises()

    expect(getBackgroundProviderStatus).toHaveBeenCalledTimes(1)
    expect(statusFor(wrapper).text()).toBe('Status unavailable')
    expect(rowFor(wrapper).find('.grm-desktop-general-settings__description').text())
      .toBe(readLocaleSettings('en').backgroundProvider.unavailableDescription)
    expect(rowFor(wrapper).text()).not.toMatch(/\bUNAUTHORIZED\b|private failure detail|Error:\s|stack trace/i)
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    cleanup()
  })

  it('ignores a late result after the component unmounts', async () => {
    i18n.global.locale.value = 'en'
    let resolveStatus!: (value: ProviderStatus) => void
    const request = new Promise<ProviderStatus>((resolveRequest) => { resolveStatus = resolveRequest })
    installElectronApi({ getBackgroundProviderStatus: vi.fn(() => request) })
    const { wrapper, cleanup } = mountGeneralSettings()
    const status = statusFor(wrapper)

    expect(status.text()).toBe('Reading status…')
    cleanup()
    resolveStatus(reservedStatus)
    await flushPromises()

    expect(status.text()).toBe('Reading status…')
    expect(wrapper.emitted('update:settings')).toBeUndefined()
  })

  it('ignores a late result after the current exit owner ends', async () => {
    i18n.global.locale.value = 'en'
    let resolveStatus!: (value: ProviderStatus) => void
    const request = new Promise<ProviderStatus>((resolveRequest) => { resolveStatus = resolveRequest })
    installElectronApi({ getBackgroundProviderStatus: vi.fn(() => request) })
    const { wrapper, cleanup } = mountGeneralSettings()
    const vm = wrapper.vm as any

    expect(await vm.prepareExit('provider-status-after-exit')).toEqual({ ok: true })
    expect(await vm.commitExit('provider-status-after-exit')).toEqual({ ok: true })
    resolveStatus(reservedStatus)
    await flushPromises()

    expect(statusFor(wrapper).text()).toBe('Reading status…')
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    cleanup()
  })

  it.each(['zh-CN', 'zh-TW', 'en', 'ja'] as const)('keeps provider status and material copy independent in %s', async (locale) => {
    i18n.global.locale.value = locale
    installElectronApi({ getBackgroundProviderStatus: vi.fn(() => Promise.resolve(reservedStatus)) })
    const messages = readLocaleSettings(locale)
    const { wrapper, cleanup } = mountGeneralSettings()

    await flushPromises()

    const row = rowFor(wrapper)
    expect(row.text()).toContain(messages.backgroundProvider.title)
    expect(row.text()).toContain(messages.backgroundProvider.reserved)
    expect(row.text()).toContain(messages.backgroundProvider.description)
    expect(messages.backgroundProvider.checking).toBeTruthy()
    expect(messages.backgroundProvider.unavailable).toBeTruthy()
    expect(messages.backgroundProvider.unavailableDescription).toBeTruthy()
    expect(messages).not.toHaveProperty('characterMotion')
    expect(messages.surfaceMaterial).toMatchObject(expectedSurfaceMaterialCopy[locale])
    expect(messages.surfaceMaterial.description).not.toMatch(/character|角色|キャラクター/i)
    cleanup()
  })
})
