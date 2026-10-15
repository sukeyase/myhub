import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import appearanceManager, { useCharacterMotionEligible } from '../composables/useAppearance'
import GeneralSettings from '../components/settings/GeneralSettings.vue'
import { applyAppearancePath, buildResetAppearanceSettings, DEFAULT_BACKGROUND, isCharacterMotionAvailable, normalizeAppearance, resolveCharacterMotionEligible } from '../models/appearance'
const background = { ...DEFAULT_BACKGROUND, source: 'theme' as const, path: 'raster/widescreen-background.png', enabled: true }
beforeEach(() => {
  appearanceManager.__resetForTest()
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as any)
})
afterEach(() => { appearanceManager.__resetForTest(); vi.restoreAllMocks() })

describe('experimental D character motion appearance ownership', () => {
  it('defaults absent and invalid legacy values to off without adding a saved preference', () => {
    for (const value of [undefined, null, 'true', 1]) {
      const appearance = normalizeAppearance({ themeId: 'd', surfaceMaterial: 'frosted', background, characterMotionEnabled: value })
      expect(appearance).not.toHaveProperty('characterMotionEnabled')
      expect(resolveCharacterMotionEligible(appearance)).toBe(false)
    }
  })
  it('gates only explicit D/frosted/enabled built-in background and retains choices elsewhere', () => {
    for (const themeId of ['a', 'b', 'd', 'auto']) for (const surfaceMaterial of ['ordinary', 'frosted'] as const) for (const source of ['theme', 'user', 'none'] as const) for (const enabled of [true, false]) {
      const appearance = { themeId, surfaceMaterial, characterMotionEnabled: true, background: { ...background, source, enabled } }
      const eligible = themeId === 'd' && surfaceMaterial === 'frosted' && source === 'theme' && enabled
      expect(isCharacterMotionAvailable(appearance)).toBe(eligible)
      expect(resolveCharacterMotionEligible(appearance)).toBe(eligible)
      expect(appearance.characterMotionEnabled).toBe(true)
    }
  })
  it.each([true, false])('persists explicit %s through themes/material changes, reload and reset', async enabled => {
    let settings: Record<string, any> = { appearance: normalizeAppearance({ themeId: 'd', surfaceMaterial: 'frosted', categoryCardStyle: 'illustrated', background }), unrelated: 42 }
    const result = applyAppearancePath(settings, 'appearance.characterMotionEnabled', enabled)
    expect(result.ok).toBe(true); settings = result.settings
    for (const themeId of ['d', 'a', 'b', 'd']) {
      settings = applyAppearancePath(settings, 'appearance.themeId', themeId).settings
      appearanceManager.applyControlledSettings(settings)
      expect(useCharacterMotionEligible().value).toBe(enabled && themeId === 'd')
      appearanceManager.__resetForTest()
      const loaded = await appearanceManager.init({ loader: async () => JSON.parse(JSON.stringify(settings)), saver: async () => true })
      expect(loaded.appearance.characterMotionEnabled).toBe(enabled)
      expect(useCharacterMotionEligible().value).toBe(enabled && themeId === 'd')
      expect(settings.appearance.categoryCardStyle).toBe('illustrated')
      expect(settings.unrelated).toBe(42)
    }
    for (const surfaceMaterial of ['ordinary', 'frosted']) {
      settings = applyAppearancePath(settings, 'appearance.surfaceMaterial', surfaceMaterial).settings
      const loaded = await appearanceManager.init({ loader: async () => JSON.parse(JSON.stringify(settings)), saver: async () => true })
      expect(loaded.appearance.characterMotionEnabled).toBe(enabled)
      expect(useCharacterMotionEligible().value).toBe(enabled && surfaceMaterial === 'frosted')
    }
    expect(applyAppearancePath(settings, 'appearance.characterMotionEnabled', 'true').ok).toBe(false)
    const reset = buildResetAppearanceSettings(settings)
    expect(reset.appearance).not.toHaveProperty('characterMotionEnabled')
    appearanceManager.applyControlledSettings(reset)
    expect(useCharacterMotionEligible().value).toBe(false)
  })
  it('keeps one readonly reactive projection and deactivates on legacy user/None backgrounds', () => {
    const projected = useCharacterMotionEligible()
    expect(useCharacterMotionEligible()).toBe(projected)
    appearanceManager.applyControlledSettings({ appearance: normalizeAppearance({ themeId: 'd', surfaceMaterial: 'frosted', background, characterMotionEnabled: true }) })
    expect(projected.value).toBe(true)
    appearanceManager.applyBackground('user', '/custom.png')
    expect(projected.value).toBe(false)
  })
  it('guards unavailable/blocked setting intents and provides four-language disabled hints', () => {
    const updateSetting = vi.fn()
    const ctx = { canAdmitGeneralSettingsIntent: () => true, characterMotionAvailable: true, updateSetting }
    GeneralSettings.methods!.onCharacterMotionChange.call(ctx, true)
    GeneralSettings.methods!.onCharacterMotionChange.call(ctx, false)
    GeneralSettings.methods!.onCharacterMotionChange.call({ ...ctx, characterMotionAvailable: false }, true)
    GeneralSettings.methods!.onCharacterMotionChange.call({ ...ctx, canAdmitGeneralSettingsIntent: () => false }, true)
    expect(updateSetting.mock.calls).toEqual([['appearance.characterMotionEnabled', true], ['appearance.characterMotionEnabled', false]])
    const source = readFileSync('src/components/settings/GeneralSettings.vue', 'utf8')
    expect(source).toContain(':disabled="isGeneralExitActionsBlocked || !characterMotionAvailable"')
    expect(source).toContain(':model-value="settings.appearance?.characterMotionEnabled === true"')
    for (const locale of ['en', 'ja', 'zh-CN', 'zh-TW']) {
      const strings = JSON.parse(readFileSync(`src/locales/${locale}/settings.json`, 'utf8'))
      expect(strings.characterMotion.title).toContain('D')
      expect(strings.characterMotion.description).toBeTruthy()
      expect(strings.characterMotion.unavailable).toBeTruthy()
    }
  })
})
