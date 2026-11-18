import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import appearanceManager, { useCharacterMotionEligible, useCharacterSceneContext } from '../composables/useAppearance'
import { DEFAULT_APPEARANCE, DEFAULT_BACKGROUND } from '../models/appearance'

const root = document.documentElement
let originalAttributes: Array<[string, string]>
let originalThemeStorage: string | null

beforeEach(() => {
  originalAttributes = [...root.attributes].map(({ name, value }) => [name, value])
  originalThemeStorage = localStorage.getItem('butter-manager-theme')
  appearanceManager.__resetForTest()
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as any)
})

afterEach(() => {
  appearanceManager.__resetForTest()
  vi.restoreAllMocks()
  for (const attribute of [...root.attributes]) root.removeAttribute(attribute.name)
  for (const [name, value] of originalAttributes) root.setAttribute(name, value)
  if (originalThemeStorage === null) localStorage.removeItem('butter-manager-theme')
  else localStorage.setItem('butter-manager-theme', originalThemeStorage)
})

function applyAppearance(themeId: 'a' | 'b' | 'd', surfaceMaterial: 'ordinary' | 'frosted') {
  return appearanceManager.applyControlledSettings({
    appearance: {
      ...DEFAULT_APPEARANCE,
      themeId,
      surfaceMaterial,
      characterMotionEnabled: true,
      background: {
        ...DEFAULT_BACKGROUND,
        source: 'theme',
        enabled: true,
        path: 'raster/widescreen-' + (themeId === 'd' ? 'integrated-day-v3' : 'character-day-v5') + '.png',
      },
    },
  })
}

describe('retired layered scene runtime integration', () => {
  it('removes the retired scene import, registration, and mount from the main App entry', () => {
    const appSource = readFileSync('src/App.vue', 'utf8')
    expect(appSource).not.toContain('ThemeCharacterScene')
  })

  it.each(['a', 'b', 'd'] as const)('%s keeps a saved legacy true value without enabling the retired runtime', themeId => {
    expect(applyAppearance(themeId, 'ordinary').ok).toBe(true)
    const saved = appearanceManager.getAppearance()
    const pack = themeId

    expect(saved?.characterMotionEnabled).toBe(true)
    expect(useCharacterMotionEligible().value).toBe(false)
    expect(useCharacterSceneContext().value).toMatchObject({ pack, available: false, enabled: false })
    expect(root.getAttribute('data-theme')).toBe(pack)
    expect(root.getAttribute('data-background-source')).toBe('theme')
  })

  it.each(['a', 'b', 'd'] as const)('%s preserves static theme artwork while material changes independently', themeId => {
    const pack = themeId
    const expectedBackground = {
      ...DEFAULT_BACKGROUND,
      source: 'theme',
      enabled: true,
      path: 'raster/widescreen-' + (themeId === 'd' ? 'integrated-day-v3' : 'character-day-v5') + '.png',
    }

    for (const surfaceMaterial of ['ordinary', 'frosted'] as const) {
      expect(applyAppearance(themeId, surfaceMaterial).ok).toBe(true)
      expect(appearanceManager.getAppearance()?.background).toEqual(expectedBackground)
      expect(appearanceManager.getAppearance()?.characterMotionEnabled).toBe(true)
      expect(root.getAttribute('data-theme')).toBe(pack)
      expect(root.getAttribute('data-background-source')).toBe('theme')
      expect(root.getAttribute('data-surface-material')).toBe(surfaceMaterial)
      expect(root.style.getPropertyValue('--theme-background-image')).toContain('/themes/' + pack + '/raster/widescreen-')
      expect(useCharacterSceneContext().value).toMatchObject({ pack, available: false, enabled: false })
    }
  })
})