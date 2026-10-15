import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { watch } from 'vue'
import appearanceManager, { useCategoryCardStyle } from '../composables/useAppearance'
import GeneralSettings from '../components/settings/GeneralSettings.vue'
import SettingsView from '../pages/SettingsView.vue'
import { applyAppearancePath, buildResetAppearanceSettings, normalizeAppearance, resolveCategoryCardStyle } from '../models/appearance'

beforeEach(() => {
  appearanceManager.__resetForTest()
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as any)
})
afterEach(() => {
  appearanceManager.__resetForTest()
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('data-category-card-style')
})

describe('independent category card presentation', () => {
  it('defaults legacy and invalid settings to minimal without inventing an explicit preference', () => {
    for (const value of [undefined, null, 'list', true]) {
      const appearance = normalizeAppearance({ themeId: 'b', categoryCardStyle: value })
      expect(appearance).not.toHaveProperty('categoryCardStyle')
      expect(resolveCategoryCardStyle(appearance)).toBe('minimal')
    }
  })

  it.each(['minimal', 'illustrated'] as const)('persists %s across themes, material choices and reload', async style => {
    let settings: Record<string, any> = { appearance: normalizeAppearance({ themeId: 'a' }), untouched: 42 }
    const selected = applyAppearancePath(settings, 'appearance.categoryCardStyle', style)
    expect(selected.ok).toBe(true)
    settings = selected.settings
    for (const theme of ['a', 'b', 'd', 'auto']) {
      for (const material of ['ordinary', 'frosted']) {
        settings = applyAppearancePath(settings, 'appearance.themeId', theme).settings
        settings = applyAppearancePath(settings, 'appearance.surfaceMaterial', material).settings
        appearanceManager.applyControlledSettings(settings)
        expect(useCategoryCardStyle().value).toBe(style)
        expect(document.documentElement.dataset.categoryCardStyle).toBe(style)
        expect(settings.appearance.surfaceMaterial).toBe(material)
        appearanceManager.__resetForTest()
        await appearanceManager.init({ loader: async () => JSON.parse(JSON.stringify(settings)), saver: async () => true })
        expect(useCategoryCardStyle().value).toBe(style)
        expect(settings.untouched).toBe(42)
      }
    }
  })

  it('projects changes reactively through one owner and resets with existing reset pipeline', () => {
    const first = useCategoryCardStyle()
    expect(useCategoryCardStyle()).toBe(first)
    const changed = vi.fn()
    const stop = watch(first, changed, { flush: 'sync' })
    const settings = { appearance: normalizeAppearance({ themeId: 'd', categoryCardStyle: 'illustrated', surfaceMaterial: 'ordinary' }) }
    appearanceManager.applyControlledSettings(settings)
    expect(first.value).toBe('illustrated')
    expect(changed).toHaveBeenCalledTimes(1)
    expect(applyAppearancePath(settings, 'appearance.categoryCardStyle', 'list').ok).toBe(false)
    const reset = buildResetAppearanceSettings(settings)
    expect(reset.appearance).not.toHaveProperty('categoryCardStyle')
    appearanceManager.applyControlledSettings(reset)
    expect(first.value).toBe('minimal')
    stop()
  })

  it('routes accessible selection through the controlled settings writer and preserves exit guards', () => {
    const updateSetting = vi.fn()
    const ctx = { canAdmitGeneralSettingsIntent: () => true, updateSetting }
    GeneralSettings.methods!.onCategoryCardStyleChange.call(ctx, 'minimal')
    GeneralSettings.methods!.onCategoryCardStyleChange.call(ctx, 'illustrated')
    GeneralSettings.methods!.onCategoryCardStyleChange.call(ctx, 'list')
    GeneralSettings.methods!.onCategoryCardStyleChange.call({ ...ctx, canAdmitGeneralSettingsIntent: () => false }, 'minimal')
    expect(updateSetting.mock.calls).toEqual([['appearance.categoryCardStyle', 'minimal'], ['appearance.categoryCardStyle', 'illustrated']])
    const updateAppearancePath = vi.fn()
    SettingsView.methods!.handleSettingUpdate.call({ settingsViewAlive: true, settings: {}, updateAppearancePath }, { key: 'appearance.categoryCardStyle', value: 'illustrated' })
    expect(updateAppearancePath).toHaveBeenCalledWith('appearance.categoryCardStyle', 'illustrated')
    expect(readFileSync('src/components/settings/GeneralSettings.vue', 'utf8')).toContain('data-testid="category-card-style-select"')
    for (const locale of ['en', 'ja', 'zh-CN', 'zh-TW']) {
      const messages = JSON.parse(readFileSync(`src/locales/${locale}/settings.json`, 'utf8'))
      expect(messages.categoryCardStyle.title).toBeTruthy()
      expect(messages.categoryCardStyle.minimal).toBeTruthy()
      expect(messages.categoryCardStyle.illustrated).toBeTruthy()
      expect(messages.surfaceMaterial.title).toBeTruthy()
    }
  })
})
