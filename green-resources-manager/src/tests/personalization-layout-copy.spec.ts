import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import PersonalizationSettings from '../components/settings/PersonalizationSettings.vue'
import { onRendererEvent } from '../services/rendererEventBus'
import en from '../locales/en/settings.json'
import zhCN from '../locales/zh-CN/settings.json'
import zhTW from '../locales/zh-TW/settings.json'
import ja from '../locales/ja/settings.json'

vi.mock('../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
const locales = { en, 'zh-CN': zhCN, 'zh-TW': zhTW, ja }
const wrappers: VueWrapper[] = []
const rendererEventCleanups: Array<() => void> = []
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  rendererEventCleanups.splice(0).forEach(unsubscribe => unsubscribe())
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
  vi.restoreAllMocks()
})
function setup(locale = 'en', overrides = {}) {
  const settings = {
    customAppTitle: 'My unchanged title', customAppSubtitle: 'My unchanged subtitle',
    backgroundImagePath: '', appearance: { background: { source: 'none', enabled: false } },
    ...overrides,
  }
  const updateBackground = vi.fn().mockReturnValue({ ok: true })
  const i18n = createI18n({ legacy: false, locale,
    messages: Object.fromEntries(Object.entries(locales).map(([key, settings]) => [key, { settings }])) })
  const wrapper = mount(PersonalizationSettings, { attachTo: document.body, props: { settings, updateBackground }, global: { plugins: [i18n] } })
  wrappers.push(wrapper)
  return { wrapper, settings, updateBackground, i18n }
}

describe('Personalization-only layout and copy', () => {
  it('compiles width-responsive wrapping overrides with a local scope, without viewport gates', () => {
    const source = readFileSync(resolve('src/components/settings/PersonalizationSettings.vue'), 'utf8')
    const { descriptor } = parse(source)
    const style = descriptor.styles[0]
    expect(style.scoped).toBe(true)
    const css = compileStyle({ source: style.content, filename: 'PersonalizationSettings.vue', id: 'data-v-personalization', scoped: true })
    expect(css.errors).toEqual([])
    const rules = css.code.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{[^{}]*\}/g) || []
    const overrides = rules.filter(rule => rule.includes('.personalization-settings'))
    expect(overrides.length).toBeGreaterThanOrEqual(7)
    overrides.forEach(rule => expect(rule.trim()).toMatch(/^\.personalization-settings\[data-v-personalization\]/))
    expect(css.code).toMatch(/\.personalization-settings\[data-v-personalization\] \.setting-item\s*\{[^}]*flex-wrap: wrap;[^}]*gap: 12px 24px;/)
    for (const selector of ['setting-label', 'setting-control', 'setting-input', 'setting-select', 'file-input-group']) {
      expect(overrides.some(rule => rule.includes(`.${selector}`) && rule.includes('min-width: 0;') && rule.includes('max-width: 100%;'))).toBe(true)
    }
    expect(style.content).not.toContain('@media')
    expect(readFileSync(resolve('src/components/settings/GeneralSettings.vue'), 'utf8')).not.toContain('personalization-settings')
    for (const name of ['SettingInput', 'SettingSelect', 'SettingFilePicker']) {
      expect(readFileSync(resolve(`src/components/settings/${name}.vue`), 'utf8')).not.toContain('personalization-settings')
    }
  })

  it.each(Object.entries(locales))('renders localized neutral examples and labeled controls in %s', (locale, copy) => {
    const { wrapper } = setup(locale)
    const inputs = wrapper.findAll('input')
    expect(inputs[0].attributes('placeholder')).toBe(copy.personalization.customAppTitlePlaceholder)
    expect(inputs[1].attributes('placeholder')).toBe(copy.personalization.customAppSubtitlePlaceholder)
    expect([inputs[0].attributes('placeholder'), inputs[1].attributes('placeholder')].join(' ')).not.toMatch(/Green|绿色|綠色|グリーン/i)
    const controls = wrapper.findAll<HTMLInputElement | HTMLButtonElement>('input, button[role="combobox"]')
    expect(controls).toHaveLength(4)
    expect(new Set(controls.map(control => control.attributes('id'))).size).toBe(4)
    controls.forEach(control => {
      const label = wrapper.get<HTMLLabelElement>(`label[for="${control.element.id}"]`)
      expect(label.text()).not.toBe('')
      expect(label.element.control).toBe(control.element)
    })
    expect(inputs[2].element.readOnly).toBe(true)
    expect(inputs[0].element.readOnly).toBe(false)
    expect(inputs[1].element.readOnly).toBe(false)
    expect(wrapper.get('select').findAll('option').map(option => option.element.value)).toEqual(['none', 'theme', 'user'])
  })

  it('keeps existing values on locale changes and emits persistence updates only on blur', async () => {
    const { wrapper, settings, i18n } = setup()
    await flushPromises()
    const [title, subtitle] = wrapper.findAll('input')
    const events: Array<{ type: string; detail: unknown }> = []
    rendererEventCleanups.push(
      onRendererEvent('custom-app-title-changed', detail => events.push({ type: 'custom-app-title-changed', detail })),
      onRendererEvent('custom-app-subtitle-changed', detail => events.push({ type: 'custom-app-subtitle-changed', detail })),
    )
    expect(title.element.value).toBe(settings.customAppTitle)
    expect(subtitle.element.value).toBe(settings.customAppSubtitle)
    for (const locale of Object.keys(locales)) {
      i18n.global.locale.value = locale
      await flushPromises()
      expect(title.element.value).toBe(settings.customAppTitle)
      expect(subtitle.element.value).toBe(settings.customAppSubtitle)
    }
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    await title.setValue('New personal title')
    await subtitle.setValue('New personal subtitle')
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    for (const locale of Object.keys(locales)) {
      i18n.global.locale.value = locale
      await flushPromises()
      expect(title.element.value).toBe('New personal title')
      expect(subtitle.element.value).toBe('New personal subtitle')
    }
    expect(events).toEqual([])
    await title.trigger('blur')
    await subtitle.trigger('blur')
    expect(wrapper.emitted('update:settings')).toEqual([
      [{ key: 'customAppTitle', value: 'New personal title' }],
      [{ key: 'customAppSubtitle', value: 'New personal subtitle' }],
    ])
    expect(events).toEqual([
      { type: 'custom-app-title-changed', detail: { title: 'New personal title' } },
      { type: 'custom-app-subtitle-changed', detail: { subtitle: 'New personal subtitle' } },
    ])
    expect(settings.customAppTitle).toBe('My unchanged title')
    await wrapper.setProps({ settings: { ...settings, customAppTitle: 'New personal title', customAppSubtitle: 'New personal subtitle' } })
    expect(title.element.value).toBe('New personal title')
    expect(subtitle.element.value).toBe('New personal subtitle')
  })

  it.each(['none', 'theme', 'user'])('canceling the image picker preserves %s and does not persist', async source => {
    const selectImageFile = vi.fn().mockResolvedValue(null)
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: { selectImageFile } })
    const { wrapper, settings, updateBackground } = setup('en', {
      backgroundImagePath: source === 'user' ? '/existing/image.png' : '',
      appearance: { background: { source, enabled: source !== 'none' } },
    })
    const before = JSON.stringify(settings)
    await wrapper.get('select').setValue('user')
    await flushPromises()
    expect(wrapper.get('select').element.value).toBe(source)
    await wrapper.get('.btn-browse').trigger('click')
    await flushPromises()
    expect(selectImageFile).toHaveBeenCalledTimes(2)
    expect(updateBackground).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    expect(JSON.stringify(settings)).toBe(before)
  })
})
