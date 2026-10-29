import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import appearanceManager, { useCharacterMotionEligible, useCharacterSceneContext } from '../composables/useAppearance'
import {
  applyAppearancePath,
  buildResetAppearanceSettings,
  DEFAULT_APPEARANCE,
  DEFAULT_BACKGROUND,
  isCharacterMotionAvailable,
  normalizeAppearance,
  resolveCharacterMotionEligible,
  resolveCharacterScenePack,
} from '../models/appearance'

const background = { ...DEFAULT_BACKGROUND, source: 'theme' as const, path: 'raster/widescreen-background.png', enabled: true }

beforeEach(() => {
  appearanceManager.__resetForTest()
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as any)
})

afterEach(() => { appearanceManager.__resetForTest(); vi.restoreAllMocks() })

describe('retired scene data compatibility', () => {
  it('keeps absent and invalid legacy choices off without adding a saved preference', () => {
    for (const value of [undefined, null, 'true', 1]) {
      const appearance = normalizeAppearance({ themeId: 'a', surfaceMaterial: 'ordinary', background, characterMotionEnabled: value })
      expect(appearance).not.toHaveProperty('characterMotionEnabled')
      expect(resolveCharacterMotionEligible(appearance)).toBe(false)
    }
  })

  it.each([
    ['a', 'a'], ['b', 'b'], ['d', 'd'], ['auto', 'a'],
  ] as const)('maps appearance theme %s to scene pack %s', (themeId, pack) => {
    expect(resolveCharacterScenePack(themeId)).toBe(pack)
  })

  it.each(['light', 'dark', 'custom-ocean', ''] as const)('does not assign a scene pack to legacy or unknown theme %s', themeId => {
    expect(resolveCharacterScenePack(themeId)).toBeNull()
  })

  it('keeps legacy eligibility helpers as data-only compatibility rules', () => {
    for (const themeId of ['a', 'b', 'd', 'auto']) {
      for (const surfaceMaterial of ['ordinary', 'frosted'] as const) {
        for (const source of ['theme', 'user', 'none'] as const) {
          for (const backgroundEnabled of [true, false]) {
            const appearance = {
              ...DEFAULT_APPEARANCE,
              themeId,
              surfaceMaterial,
              characterMotionEnabled: true,
              background: { ...background, source, enabled: backgroundEnabled },
            }
            const eligible = source === 'theme' && backgroundEnabled
            expect(isCharacterMotionAvailable(appearance), `${themeId}/${surfaceMaterial}/${source}/${backgroundEnabled}`).toBe(eligible)
            expect(resolveCharacterMotionEligible(appearance), `${themeId}/${surfaceMaterial}/${source}/${backgroundEnabled}`).toBe(eligible)
            expect(appearance.characterMotionEnabled).toBe(true)
          }
        }
      }
    }
  })

  it.each([true, false])('preserves explicit legacy choice %s across A/B/D/auto, both materials, reload, and reset', async enabled => {
    let settings: Record<string, any> = {
      appearance: normalizeAppearance({
        ...DEFAULT_APPEARANCE,
        themeId: 'a',
        surfaceMaterial: 'ordinary',
        categoryCardStyle: 'illustrated',
        background,
      }),
      unrelated: 42,
    }
    const result = applyAppearancePath(settings, 'appearance.characterMotionEnabled', enabled)
    expect(result.ok).toBe(true)
    settings = result.settings

    for (const themeId of ['a', 'b', 'd', 'auto']) {
      settings = applyAppearancePath(settings, 'appearance.themeId', themeId).settings
      for (const surfaceMaterial of ['ordinary', 'frosted'] as const) {
        settings = applyAppearancePath(settings, 'appearance.surfaceMaterial', surfaceMaterial).settings
        expect(appearanceManager.applyControlledSettings(settings).ok).toBe(true)
        expect(appearanceManager.getAppearance()?.characterMotionEnabled).toBe(enabled)
        expect(useCharacterMotionEligible().value).toBe(false)
        expect(useCharacterSceneContext().value).toMatchObject({ available: false, enabled: false })

        const loaded = await appearanceManager.init({
          loader: async () => JSON.parse(JSON.stringify(settings)),
          saver: async () => true,
        })
        expect(loaded.appearance.characterMotionEnabled).toBe(enabled)
        expect(useCharacterMotionEligible().value).toBe(false)
        expect(useCharacterSceneContext().value).toMatchObject({ available: false, enabled: false })
        expect(settings.appearance.categoryCardStyle).toBe('illustrated')
        expect(settings.unrelated).toBe(42)
      }
    }

    expect(applyAppearancePath(settings, 'appearance.characterMotionEnabled', 'true').ok).toBe(false)
    const reset = buildResetAppearanceSettings(settings)
    expect(reset.appearance).not.toHaveProperty('characterMotionEnabled')
    appearanceManager.applyControlledSettings(reset)
    expect(useCharacterMotionEligible().value).toBe(false)
    expect(useCharacterSceneContext().value).toMatchObject({ available: false, enabled: false })
  })

  it('keeps runtime projection off while the saved legacy choice survives background changes', () => {
    const context = useCharacterSceneContext()
    const eligible = useCharacterMotionEligible()
    expect(useCharacterMotionEligible()).toBe(eligible)
    appearanceManager.applyControlledSettings({
      appearance: normalizeAppearance({
        ...DEFAULT_APPEARANCE,
        themeId: 'b',
        surfaceMaterial: 'ordinary',
        background,
        characterMotionEnabled: true,
      }),
    })
    expect(resolveCharacterMotionEligible(appearanceManager.getAppearance()!)).toBe(true)
    expect(context.value).toMatchObject({ pack: 'b', available: false, enabled: false })

    appearanceManager.applyBackground('user', '/custom.png')
    expect(context.value.available).toBe(false)
    expect(context.value.enabled).toBe(false)
    expect(useCharacterMotionEligible().value).toBe(false)
    expect(appearanceManager.getAppearance()?.characterMotionEnabled).toBe(true)

    appearanceManager.applyControlledSettings({
      appearance: normalizeAppearance({
        ...DEFAULT_APPEARANCE,
        themeId: 'b',
        surfaceMaterial: 'ordinary',
        background: { ...background, enabled: false },
        characterMotionEnabled: true,
      }),
    })
    expect(context.value.available).toBe(false)
    expect(context.value.enabled).toBe(false)
    expect(appearanceManager.getAppearance()?.characterMotionEnabled).toBe(true)
  })

})
