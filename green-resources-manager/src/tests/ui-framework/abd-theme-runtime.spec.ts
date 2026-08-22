import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import appearanceManager from '../../composables/useAppearance'
import { DEFAULT_APPEARANCE } from '../../models/appearance'
import { ICON_KEYS } from '../../utils/iconRegistry'
import { FUTURE_THEME_ICON_KEYS } from '../../utils/themeAssetContract'

const themeRoot = resolve(process.cwd(), 'public/themes')
const allIconKeys = [...ICON_KEYS, ...FUTURE_THEME_ICON_KEYS]

function filesBelow(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const full = resolve(path, entry.name)
    return entry.isDirectory() ? filesBelow(full) : [full]
  })
}

afterEach(() => {
  appearanceManager.dispose()
  appearanceManager.__resetForTest()
  const root = document.documentElement
  root.style.removeProperty('--theme-background-image')
  root.style.removeProperty('--theme-character-image')
  vi.restoreAllMocks()
})

describe('A/B/D runtime theme assets', () => {
  it('contains every registered icon in each runtime directory', () => {
    for (const key of allIconKeys) {
      const aGroup = (FUTURE_THEME_ICON_KEYS as readonly string[]).includes(key) ? 'future' : 'core'
      expect(existsSync(resolve(themeRoot, 'a/icons', aGroup, `${key}.svg`)), `A ${key}`).toBe(true)
      expect(existsSync(resolve(themeRoot, 'b/icons', `${key}.svg`)), `B ${key}`).toBe(true)
      expect(existsSync(resolve(themeRoot, 'd/icons/compact', `${key}.svg`)), `D compact ${key}`).toBe(true)
      expect(existsSync(resolve(themeRoot, 'd/icons/decorated', `${key}.svg`)), `D decorated ${key}`).toBe(true)
    }
  })

  it('ships only runtime assets and uses canonical manifest ids', () => {
    for (const theme of ['a', 'b', 'd']) {
      const manifest = JSON.parse(readFileSync(resolve(themeRoot, theme, 'manifest.json'), 'utf8'))
      expect(manifest.id ?? manifest.theme).toBe(theme)
    }
    const forbidden = filesBelow(themeRoot).filter(path =>
      /(?:generate-assets|validate-assets|validation-report|README|(?:scale-)?preview)/i.test(path),
    )
    expect(forbidden).toEqual([])
  })

  it('contains every light/dark runtime background and D character panel', () => {
    for (const theme of ['a', 'b']) {
      expect(existsSync(resolve(themeRoot, `${theme}/raster/widescreen-light.png`))).toBe(true)
      expect(existsSync(resolve(themeRoot, `${theme}/raster/widescreen-dark.png`))).toBe(true)
    }
    for (const file of [
      'widescreen-background.png',
      'widescreen-dark.png',
      'right-character-panel-v2.png',
      'character-panel-night.png',
    ]) {
      expect(existsSync(resolve(themeRoot, 'd/raster', file)), file).toBe(true)
    }
  })

  it('switches D runtime art with system dark mode and clears character art for A', () => {
    let changeHandler: ((event: MediaQueryListEvent) => void) | undefined
    vi.spyOn(window, 'matchMedia').mockImplementation(() => ({
      matches: false,
      media: '(prefers-color-scheme: dark)',
      onchange: null,
      addEventListener: (_type: string, handler: EventListenerOrEventListenerObject) => {
        changeHandler = handler as (event: MediaQueryListEvent) => void
      },
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    }) as MediaQueryList)

    appearanceManager.__resetForTest()
    expect(appearanceManager.applyAppearance({ ...DEFAULT_APPEARANCE, themeId: 'd' })).toBe(true)
    expect(document.documentElement.style.getPropertyValue('--theme-background-image'))
      .toContain('/themes/d/raster/widescreen-background.png')
    expect(document.documentElement.style.getPropertyValue('--theme-character-image'))
      .toContain('/themes/d/raster/right-character-panel-v2.png')

    expect(changeHandler).toBeTypeOf('function')
    changeHandler!({ matches: true } as MediaQueryListEvent)
    expect(document.documentElement.style.getPropertyValue('--theme-background-image'))
      .toContain('/themes/d/raster/widescreen-dark.png')
    expect(document.documentElement.style.getPropertyValue('--theme-character-image'))
      .toContain('/themes/d/raster/character-panel-night.png')

    expect(appearanceManager.applyThemeOnly('a')).toBe(true)
    expect(document.documentElement.style.getPropertyValue('--theme-character-image')).toBe('')

    expect(appearanceManager.applyThemeOnly('light')).toBe(true)
    expect(document.documentElement.style.getPropertyValue('--theme-background-image')).toBe('')
    expect(document.documentElement.style.getPropertyValue('--theme-character-image')).toBe('')
  })

  it('keeps A/B/D and batch-import labels aligned across all four locales', () => {
    for (const locale of ['en', 'ja', 'zh-CN', 'zh-TW']) {
      const settings = JSON.parse(readFileSync(resolve(process.cwd(), `src/locales/${locale}/settings.json`), 'utf8'))
      const nav = JSON.parse(readFileSync(resolve(process.cwd(), `src/locales/${locale}/nav.json`), 'utf8'))
      for (const theme of ['a', 'b', 'd']) expect(settings.theme[theme]).toBeTypeOf('string')
      expect(nav.batchImport).toBeTypeOf('string')
      expect(nav.batchImport.trim()).not.toBe('')
    }
  })
})
