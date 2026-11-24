import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import UpdateSettings from '../../components/settings/UpdateSettings.vue'
import SettingsView from '../../pages/SettingsView.vue'
import FunUI from '../../fun-ui'
import saveManager from '../../utils/SaveManager'
import en from '../../locales/en/settings.json'
import ja from '../../locales/ja/settings.json'
import zhCN from '../../locales/zh-CN/settings.json'
import zhTW from '../../locales/zh-TW/settings.json'
import packageJson from '../../../package.json'

vi.mock('../../utils/SaveManager', () => ({
  default: {
    saveSettings: vi.fn(),
    saveSettingsDiff: vi.fn(),
    loadSettings: vi.fn(),
    loadSettingsResult: vi.fn(),
    setDataDirectory: vi.fn(),
  }
}))
vi.mock('../../utils/NotificationService', () => ({
  default: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), autoSaveSettings: vi.fn() }
}))

const messages = {
  en: { settings: en },
  ja: { settings: ja },
  'zh-CN': { settings: zhCN },
  'zh-TW': { settings: zhTW }
}
const locales = Object.keys(messages)
const wrappers: VueWrapper[] = []
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')

function createSettingsI18n(locale = 'en') {
  return createI18n({ legacy: false, locale, fallbackLocale: false, messages })
}

function makeApi(version = '7.4.2') {
  return {
    getAppVersion: vi.fn().mockResolvedValue(version),
    checkForUpdates: vi.fn(),
    openExternal: vi.fn(),
    onUpdateChecking: vi.fn(() => vi.fn()),
    onUpdateAvailable: vi.fn(() => vi.fn()),
    onUpdateNotAvailable: vi.fn(() => vi.fn()),
    onUpdateError: vi.fn(() => vi.fn())
  }
}

function exposeApi(api: ReturnType<typeof makeApi>) {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
}

afterEach(async () => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  await flushPromises()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})

describe('read-only version information', () => {
  it.each(locales)('renders the local package version and localized explanation in %s', locale => {
    const api = makeApi()
    exposeApi(api)
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const settings = { autoCheckUpdates: true, retainedValue: 'unchanged' }
    const currentVersion = '7.4.2-beta.3+commit.0123456789abcdef'
    const i18n = createSettingsI18n(locale)
    const wrapper = mount(UpdateSettings, {
      props: { settings, currentVersion },
      global: { plugins: [i18n, FunUI] }
    })
    wrappers.push(wrapper)

    expect(wrapper.get('h3').text()).toBe(i18n.global.t('settings.updates.title'))
    expect(wrapper.text()).toContain(i18n.global.t('settings.updates.description'))
    expect(wrapper.get('.setting-title').text()).toBe(i18n.global.t('settings.updates.versionTitle'))
    expect(wrapper.text()).toContain(i18n.global.t('settings.updates.versionDescription'))
    expect(wrapper.get('.version-value').text()).toBe(currentVersion)
    expect(wrapper.find('button, a, input').exists()).toBe(false)
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    expect(settings).toEqual({ autoCheckUpdates: true, retainedValue: 'unchanged' })
    expect(api.checkForUpdates).not.toHaveBeenCalled()
    expect(api.openExternal).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    for (const subscribe of [api.onUpdateChecking, api.onUpdateAvailable, api.onUpdateNotAvailable, api.onUpdateError]) {
      expect(subscribe).not.toHaveBeenCalled()
    }
  })

  it('does not add updater operations or subscriptions on close and reopen, and retains its child exit owner', async () => {
    const api = makeApi('8.0.1')
    exposeApi(api)
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const settings = { autoCheckUpdates: false }
    const first = mount(UpdateSettings, {
      props: { settings, currentVersion: '8.0.1' },
      global: { plugins: [createSettingsI18n(), FunUI] }
    })
    expect(await (first.vm as any).prepareExit('first')).toEqual({ ok: true })
    expect((first.vm as any).abortExit('first')).toEqual({ ok: true })
    first.unmount()

    const reopened = mount(UpdateSettings, {
      props: { settings, currentVersion: '8.0.1' },
      global: { plugins: [createSettingsI18n(), FunUI] }
    })
    wrappers.push(reopened)
    expect(reopened.get('.version-value').text()).toBe('8.0.1')
    expect(await (reopened.vm as any).prepareExit('retry')).toEqual({ ok: true })
    expect(await (reopened.vm as any).commitExit('retry')).toEqual({ ok: true })
    expect(settings.autoCheckUpdates).toBe(false)
    expect(reopened.emitted('update:settings')).toBeUndefined()
    expect(api.checkForUpdates).not.toHaveBeenCalled()
    expect(api.openExternal).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    for (const subscribe of [api.onUpdateChecking, api.onUpdateAvailable, api.onUpdateNotAvailable, api.onUpdateError]) {
      expect(subscribe).not.toHaveBeenCalled()
    }
  })

  it('uses the imported local package version when the component prop is omitted', () => {
    const wrapper = mount(UpdateSettings, {
      props: { settings: {} },
      global: { plugins: [createSettingsI18n(), FunUI] }
    })
    wrappers.push(wrapper)

    expect(wrapper.get('.version-value').text()).toBe(packageJson.version)
  })

  it.each(['missing', 'rejected'] as const)('keeps the local package version when getAppVersion is %s', async mode => {
    const api = makeApi('runtime-version-should-not-be-used')
    if (mode === 'missing') Reflect.deleteProperty(api, 'getAppVersion')
    else {
      api.getAppVersion.mockRejectedValue(new Error('IPC unavailable'))
      vi.spyOn(console, 'error').mockImplementation(() => {})
    }
    exposeApi(api)
    vi.mocked(saveManager.loadSettings).mockReset().mockResolvedValue({ autoCheckUpdates: false } as never)
    vi.mocked(saveManager.loadSettingsResult).mockReset().mockResolvedValue({
      ok: true, source: 'stored', settings: { autoCheckUpdates: false },
    } as never)
    vi.mocked(saveManager.saveSettings).mockReset().mockResolvedValue(true)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }]
    })
    await router.push('/')
    const wrapper = mount(SettingsView, {
      global: { plugins: [router, FunUI, createSettingsI18n()] }
    })
    wrappers.push(wrapper)
    await flushPromises()
    const parent = wrapper.vm as any
    parent.selectCategory('updates')
    await nextTick()
    await flushPromises()

    expect(wrapper.findComponent(UpdateSettings).get('.version-value').text()).toBe(packageJson.version)
  })

  it('keeps the SettingsView parent save failure, abort and retry contract', async () => {
    const api = makeApi('6.3.0')
    exposeApi(api)
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    vi.mocked(saveManager.loadSettings).mockReset().mockResolvedValue({ autoCheckUpdates: false } as never)
    vi.mocked(saveManager.loadSettingsResult).mockReset().mockResolvedValue({
      ok: true, source: 'stored', settings: { autoCheckUpdates: false },
    } as never)
    vi.mocked(saveManager.saveSettings).mockReset().mockResolvedValue(true)
    vi.mocked(saveManager.saveSettingsDiff).mockReset().mockResolvedValue(true)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }]
    })
    await router.push('/')
    const i18n = createSettingsI18n()
    const wrapper = mount(SettingsView, { global: { plugins: [router, FunUI, i18n] } })
    wrappers.push(wrapper)
    await flushPromises()

    const parent = wrapper.vm as any
    parent.selectCategory('updates')
    await nextTick()
    await flushPromises()
    const childWrapper = wrapper.findComponent(UpdateSettings)
    const child = childWrapper.vm as any
    expect(wrapper.get('h2').text()).toBe(i18n.global.t('settings.categories.updates'))
    expect(wrapper.get('.settings-main__heading p').text()).toBe(i18n.global.t('settings.descriptions.updates'))
    expect(parent.settingsCategories.find((category: any) => category.id === 'updates')).toMatchObject({
      name: '版本信息',
      icon: 'settings',
      description: '当前版本由本地安装包管理，尚未配置在线更新渠道'
    })
    expect(childWrapper.get('.version-value').text()).toBe('6.3.0')
    expect(parent.settings.autoCheckUpdates).toBe(false)
    parent.handleSettingUpdate({ key: 'customAppTitle', value: 'Edited title for retry test' })
    await nextTick()
    vi.mocked(saveManager.saveSettingsDiff).mockClear().mockResolvedValueOnce(false).mockResolvedValueOnce(true)

    expect((await parent.prepareExit('failed-save')).ok).toBe(false)
    expect(child.exitLocked).toBe(true)
    expect((await parent.commitExit('failed-save')).ok).toBe(false)
    expect(await parent.abortExit('failed-save')).toEqual({ ok: true })
    expect(child.exitLocked).toBe(false)
    expect(parent.settings.autoCheckUpdates).toBe(false)

    expect(await parent.prepareExit('retry-save')).toEqual({ ok: true })
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(2)
    expect((vi.mocked(saveManager.saveSettingsDiff).mock.calls[1][0] as any).autoCheckUpdates).toBe(false)
    expect(await parent.commitExit('retry-save')).toEqual({ ok: true })
    expect(childWrapper.emitted('update:settings')).toBeUndefined()
    expect(api.checkForUpdates).not.toHaveBeenCalled()
    expect(api.openExternal).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    for (const subscribe of [api.onUpdateChecking, api.onUpdateAvailable, api.onUpdateNotAvailable, api.onUpdateError]) {
      expect(subscribe).not.toHaveBeenCalled()
    }
  })

  it('keeps the settings component free of retired update services and renders long versions safely', () => {
    const source = readFileSync('src/components/settings/UpdateSettings.vue', 'utf8')
    expect(source).not.toMatch(/GITHUB_REPO|latestReleaseUrl|checkForUpdates|openExternal|window\.open|electronAPI|autoCheckUpdates|onUpdate(?:Checking|Available|NotAvailable|Error)/)
    expect(source).toContain('overflow-wrap: anywhere')
    expect(source).toContain('@container (max-width: 480px)')
    for (const locale of [en, ja, zhCN, zhTW]) {
      expect(Object.keys(locale.updates)).toEqual(['title', 'description', 'versionTitle', 'versionDescription'])
    }
  })

  it('keeps ordinary theme treatments inside the version card and delegates frosted material to SettingsView', () => {
    const source = readFileSync('src/components/settings/UpdateSettings.vue', 'utf8')
    const ruleFor = (selector: string) => source.split(`${selector} {`)[1]?.split('}')[0] || ''
    const aRule = ruleFor(':global([data-theme="a"] .version-information .service-group)')
    const bRule = ruleFor(':global([data-theme="b"] .version-information .service-group)')
    const dRule = ruleFor(':global([data-theme="d"] .version-information .service-group)')
    const glassRule = ruleFor(':global(:root[data-surface-material="frosted"] .settings-view .settings-main .version-information .service-group)')

    expect(aRule).toContain('background: var(--bg-card)')
    expect(aRule).not.toMatch(/blur\(/)
    expect(bRule).toContain('repeating-linear-gradient')
    expect(dRule).toContain('linear-gradient')
    for (const declaration of [
      'background: transparent',
      'background-image: none',
      'box-shadow: none',
      'backdrop-filter: none',
      '-webkit-backdrop-filter: none',
      'border-color: transparent'
    ]) expect(glassRule).toContain(declaration)
    expect(glassRule).not.toMatch(/!important|border\s*:/)
  })
})
