import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import ImageSettings from '../../components/settings/ImageSettings.vue'
import NovelSettings from '../../components/settings/NovelSettings.vue'
import FunUI from '../../fun-ui'
import en from '../../locales/en/settings.json'
import ja from '../../locales/ja/settings.json'
import zhCN from '../../locales/zh-CN/settings.json'
import zhTW from '../../locales/zh-TW/settings.json'
import saveManager from '../../utils/SaveManager'
import notify from '../../utils/NotificationService'
import alertService from '../../utils/AlertService'

vi.mock('../../utils/SaveManager', () => ({ default: { saveSettings: vi.fn(), loadSettings: vi.fn() } }))
vi.mock('../../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../utils/AlertService', () => ({ default: { error: vi.fn() } }))
const messages = { en: { settings: en }, ja: { settings: ja }, 'zh-CN': { settings: zhCN }, 'zh-TW': { settings: zhTW } }
const locales = ['en', 'ja', 'zh-CN', 'zh-TW'] as const
const wrappers: VueWrapper[] = []
function settingsFixture(readerColorMode?: 'legacy' | 'theme' | 'custom') {
  const settings = reactive({
    image: { jpegQuality: 80, thumbnailSize: 200, cacheSize: 50, enableThumbnails: true,
      preloadCount: 3, hardwareAcceleration: true, renderQuality: 'medium', detailPageSize: 20 },
    novelDefaultOpenMode: 'external', novelFontSize: 18, novelLineHeight: 1.7,
    novelFontFamily: 'KaiTi, serif', novelBackgroundColor: '#abcdef', novelTextColor: '#123456',
    novelWordsPerPage: 1200, novelShowProgress: false
  })
  if (readerColorMode === 'legacy') {
    settings.novelBackgroundColor = '#ffffff'
    settings.novelTextColor = '#333333'
  } else if (readerColorMode === 'theme' || readerColorMode === 'custom') {
    ;(settings as any).novelReaderColorMode = readerColorMode
  }
  return settings
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(saveManager.saveSettings).mockResolvedValue(true)
  vi.mocked(saveManager.loadSettings).mockResolvedValue(settingsFixture() as never)
  vi.mocked(alertService.error).mockResolvedValue(undefined as never)
  vi.stubGlobal('alert', vi.fn())
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const panels = [
  { namespace: 'images', component: ImageSettings, command: 'testImageSettings', unit: 'imageUnit' },
  { namespace: 'novels', component: NovelSettings, command: 'testNovelSettings', unit: 'characterUnit' }
] as const

describe.each(panels)('real $namespace panel localization', ({ namespace, component, command, unit }) => {
  function fixture(locale: typeof locales[number], readerColorMode?: 'legacy' | 'theme' | 'custom') {
    const i18n = createI18n({ legacy: false, locale, fallbackLocale: false, messages })
    const settings = settingsFixture(readerColorMode)
    const saveSettings = vi.fn().mockResolvedValue(true)
    const wrapper = mount(component, { attachTo: document.body, props: { settings, saveSettings,
      'onUpdate:settings': ({ key, value }: { key: string; value: any }) => {
        if (key.startsWith('image.')) (settings.image as any)[key.slice(6)] = value
        else (settings as any)[key] = value
      }
    }, global: { plugins: [FunUI, i18n] } })
    wrappers.push(wrapper)
    return { wrapper, i18n, settings, saveSettings, run: () => (wrapper.vm as any)[command]() }
  }

  it.each(locales)('renders every body string, option and unit in %s', locale => {
    const { wrapper, i18n } = fixture(locale, namespace === 'novels' ? 'legacy' : undefined)
    const copy = (messages[locale].settings as any)[namespace] as Record<string, string>
    const feedbackKeys = ['successTitle', 'successDescription', 'saveFailedTitle', 'saveFailed', 'errorTitle', 'testFailed']
    for (const key of Object.keys(copy).filter(key => !feedbackKeys.includes(key))) {
      expect(wrapper.text(), key).toContain(i18n.global.t(`settings.${namespace}.${key}`))
    }
    expect(wrapper.text()).not.toContain(`settings.${namespace}.`)
    if (locale === 'en') expect(wrapper.text()).not.toMatch(/[\u3400-\u9fff]/)
    for (const input of wrapper.findAll<HTMLInputElement | HTMLButtonElement>('input, button[role="combobox"]')) {
      const id = input.attributes('id')
      expect(id).toBeTruthy()
      expect(wrapper.get<HTMLLabelElement>(`label[for="${id}"]`).element.control).toBe(input.element)
    }
    expect(wrapper.text()).toContain(i18n.global.t(`settings.${namespace}.${unit}`))
    if (namespace === 'novels') {
      expect(wrapper.find('.novel-settings__legacy-notice').text())
        .toBe(i18n.global.t('settings.novels.legacyColorNotice'))
    }
  })

  if (namespace === 'novels') {
    it.each(locales.flatMap(locale => (['theme', 'custom'] as const).map(mode => ({ locale, mode }))))(
      'localizes explicit $mode appearance in $locale without showing the legacy notice',
      ({ locale, mode }) => {
        const { wrapper, i18n } = fixture(locale, mode)
        expect(wrapper.find('.novel-settings__legacy-notice').exists()).toBe(false)
        expect(wrapper.text()).toContain(i18n.global.t('settings.novels.colorMode'))
        expect(wrapper.text()).toContain(i18n.global.t(`settings.novels.colorMode${mode === 'theme' ? 'Theme' : 'Custom'}`))
        expect(wrapper.findAll('.color-input')).toHaveLength(mode === 'custom' ? 2 : 0)
      }
    )
  }

  it('switches live without remounting, losing dirty values or focus, or writing settings', async () => {
    const f = fixture('en')
    const instance = f.wrapper.vm
    const range = f.wrapper.get('input[type="range"]')
    await range.setValue(namespace === 'images' ? '90' : '22')
    const selector = namespace === 'images' ? 'section[aria-labelledby="image-settings-render-title"] select' : 'select'
    const select = f.wrapper.get<HTMLSelectElement>(selector)
    await select.setValue(namespace === 'images' ? 'low' : 'internal')
    const triggerSelector = selector.replace(/select$/, 'button[role="combobox"]')
    const trigger = f.wrapper.get<HTMLButtonElement>(triggerSelector)
    trigger.element.focus()
    const snapshot = JSON.stringify(f.settings)
    const emitCount = f.wrapper.emitted('update:settings')?.length
    const options = f.wrapper.findAll('option').map(option => option.attributes('value'))
    for (const locale of ['ja', 'zh-CN', 'zh-TW', 'en'] as const) {
      f.i18n.global.locale.value = locale
      await nextTick()
      expect(f.wrapper.vm).toBe(instance)
      expect(f.wrapper.get(selector).element).toBe(select.element)
      expect(f.wrapper.get(triggerSelector).element).toBe(trigger.element)
      expect(document.activeElement).toBe(trigger.element)
      expect(JSON.stringify(f.settings)).toBe(snapshot)
      expect(f.wrapper.emitted('update:settings')?.length).toBe(emitCount)
      expect(f.wrapper.findAll('option').map(option => option.attributes('value'))).toEqual(options)
      expect(select.element.value).toBe(namespace === 'images' ? 'low' : 'internal')
      expect(f.wrapper.text()).toContain(f.i18n.global.t(`settings.${namespace}.testTitle`))
    }
    expect(f.saveSettings).not.toHaveBeenCalled()
    expect(saveManager.saveSettings).not.toHaveBeenCalled()
    expect(saveManager.loadSettings).not.toHaveBeenCalled()
  })

  it.each(locales)('localizes confirmed save feedback in %s', async locale => {
    const f = fixture(locale)
    expect(await f.run()).toBe(true)
    expect(f.saveSettings).toHaveBeenCalledTimes(1)
    expect(saveManager.loadSettings).not.toHaveBeenCalled()
    expect(notify.success).toHaveBeenCalledWith(f.i18n.global.t(`settings.${namespace}.successTitle`), f.i18n.global.t(`settings.${namespace}.successDescription`))
  })

  it.each(locales)('localizes refused saves and save exceptions in %s', async locale => {
    const f = fixture(locale)
    const t = (key: string) => f.i18n.global.t(`settings.${namespace}.${key}`)
    f.saveSettings.mockResolvedValueOnce(false)
    expect(await f.run()).toBe(false)
    expect(saveManager.loadSettings).not.toHaveBeenCalled()
    if (namespace === 'images') expect(alertService.error).toHaveBeenCalledWith(t('saveFailed'), t('errorTitle'))
    else expect(notify.error).toHaveBeenCalledWith(t('saveFailedTitle'), t('saveFailed'))
    f.saveSettings.mockRejectedValueOnce(new Error('synthetic save error'))
    expect(await f.run()).toBe(false)
    const expected = f.i18n.global.t(`settings.${namespace}.testFailed`, { error: 'synthetic save error' })
    if (namespace === 'images') expect(alertService.error).toHaveBeenLastCalledWith(expected, t('errorTitle'))
    else expect(window.alert).toHaveBeenCalledWith(expected)
  })
})
