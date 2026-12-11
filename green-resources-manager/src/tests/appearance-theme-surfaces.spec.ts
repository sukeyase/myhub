import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import appearanceManager, { useCharacterSceneContext } from '../composables/useAppearance'
import { DEFAULT_APPEARANCE, DEFAULT_BACKGROUND, type BackgroundSource } from '../models/appearance'

const root = document.documentElement
let listeners: Map<string, Set<(event: MediaQueryListEvent) => void>>
let originalRoot: string
let originalThemeStorage: string | null
let systemDark = false

function bundledBackgroundPath(themeId: string): string {
  const pack = themeId === 'auto' ? 'a' : themeId
  if (pack === 'd') return 'raster/widescreen-integrated-day-v3.png'
  if (pack === 'a' || pack === 'b') return 'raster/widescreen-character-day-v5.png'
  return 'raster/widescreen-character-day-v5.png'
}

beforeEach(() => {
  originalRoot = root.outerHTML.slice(0, root.outerHTML.indexOf('>') + 1)
  originalThemeStorage = localStorage.getItem('butter-manager-theme')
  appearanceManager.__resetForTest()
  listeners = new Map()
  systemDark = false
  vi.spyOn(window, 'matchMedia').mockImplementation(query => {
    const queryListeners = listeners.get(query) ?? new Set<(event: MediaQueryListEvent) => void>()
    listeners.set(query, queryListeners)
    return {
      media: query,
      get matches() { return query.includes('prefers-color-scheme: dark') && systemDark },
      addEventListener: (_name: string, listener: (event: MediaQueryListEvent) => void) => queryListeners.add(listener),
      removeEventListener: (_name: string, listener: (event: MediaQueryListEvent) => void) => queryListeners.delete(listener),
    } as unknown as MediaQueryList
  })
})

afterEach(() => {
  appearanceManager.__resetForTest()
  vi.restoreAllMocks()
  for (const attribute of [...root.attributes]) root.removeAttribute(attribute.name)
  const previous = new DOMParser().parseFromString(`${originalRoot}<head></head><body></body></html>`, 'text/html').documentElement
  for (const attribute of [...previous.attributes]) root.setAttribute(attribute.name, attribute.value)
  if (originalThemeStorage === null) localStorage.removeItem('butter-manager-theme')
  else localStorage.setItem('butter-manager-theme', originalThemeStorage)
})

function changeSystem(dark: boolean) {
  systemDark = dark
  for (const [query, queryListeners] of listeners) {
    if (query.includes('prefers-color-scheme')) {
      for (const listener of queryListeners) listener({ matches: dark } as MediaQueryListEvent)
    }
  }
}

function listenerCount() {
  return [...listeners.values()].reduce((sum, queryListeners) => sum + queryListeners.size, 0)
}

function apply(themeId: string, source: BackgroundSource = 'theme', enabled = true, surfaceMaterial: 'ordinary' | 'frosted' = 'frosted', characterMotionEnabled = true) {
  return appearanceManager.applyAppearance({
    ...DEFAULT_APPEARANCE,
    themeId,
    surfaceMaterial,
    characterMotionEnabled,
    background: {
      ...DEFAULT_BACKGROUND,
      source,
      enabled,
      path: source === 'user' ? '/abd-test-fixture/custom.png' : source === 'theme' ? bundledBackgroundPath(themeId) : '',
    },
  })
}

function extractScssRule(source: string, selector: string): { selector: string; body: string } {
  const start = source.indexOf(selector)
  expect(start, `missing selector: ${selector}`).toBeGreaterThanOrEqual(0)
  const open = source.indexOf('{', start)
  expect(open).toBeGreaterThan(start)
  let depth = 0
  for (let index = open; index < source.length; index++) {
    if (source[index] === '{') depth++
    else if (source[index] === '}' && --depth === 0) {
      return { selector: source.slice(start, open).trim(), body: source.slice(open + 1, index) }
    }
  }
  throw new Error(`unclosed SCSS rule: ${selector}`)
}

describe('desktop theme artwork consumption', () => {
  it.each(['auto', 'a', 'b', 'd'])('%s retains static pack identity and resolves day/night backgrounds on system changes', themeId => {
    expect(apply(themeId)).toBe(true)
    const pack = themeId === 'auto' ? 'a' : themeId
    expect(root.getAttribute('data-theme')).toBe(pack)
    expect(root.getAttribute('data-background-source')).toBe('theme')
    expect(useCharacterSceneContext().value).toMatchObject({ pack, available: false, enabled: false })
    expect(root.style.getPropertyValue('--theme-background-image')).toContain(`/themes/${pack}/raster/widescreen-${pack === 'd' ? 'integrated-day-v3' : 'character-day-v5'}.png`)
    changeSystem(true)
    expect(root.getAttribute('data-theme')).toBe(pack)
    expect(root.getAttribute('data-color-scheme')).toBe('dark')
    expect(root.style.getPropertyValue('--theme-background-image')).toContain(`/themes/${pack}/raster/widescreen-${pack === 'd' ? 'integrated-night-v3' : 'character-night-v5'}.png`)
    changeSystem(false)
    expect(root.style.getPropertyValue('--theme-background-image')).toContain(`/themes/${pack}/raster/widescreen-${pack === 'd' ? 'integrated-day-v3' : 'character-day-v5'}.png`)
    expect(listenerCount()).toBe(1)
  })

  it.each(['user', 'none'] as const)('preserves %s background priority across theme and system changes', source => {
    apply('d', source)
    const context = useCharacterSceneContext()
    expect(context.value.available).toBe(false)
    expect(context.value.enabled).toBe(false)
    expect(appearanceManager.getAppearance()?.characterMotionEnabled).toBe(true)
    changeSystem(true)
    expect(root.getAttribute('data-background-source')).toBe(source)
    appearanceManager.applyThemeOnly('auto')
    expect(root.getAttribute('data-background-source')).toBe(source)
    expect(appearanceManager.getAppearance()?.background?.source).toBe(source)
    expect(listenerCount()).toBe(1)
  })

  it('disables theme artwork and user background events when background is disabled', () => {
    const onBackground = vi.fn()
    window.addEventListener('background-image-changed', onBackground)
    try {
      expect(appearanceManager.applyControlledSettings({ appearance: {
        ...DEFAULT_APPEARANCE, themeId: 'd',
        characterMotionEnabled: true,
        background: { ...DEFAULT_BACKGROUND, source: 'user', enabled: false, path: '/pictures/custom.png' },
      } }).ok).toBe(true)
      expect(root.getAttribute('data-background-source')).toBe('none')
      expect(onBackground).toHaveBeenCalledTimes(1)
      expect(onBackground.mock.calls[0][0].detail).toEqual({ path: '', source: 'none' })
      expect(useCharacterSceneContext().value).toMatchObject({ available: false, enabled: false })
      expect(appearanceManager.getAppearance()?.characterMotionEnabled).toBe(true)
      changeSystem(true)
      expect(root.getAttribute('data-background-source')).toBe('none')
    } finally {
      window.removeEventListener('background-image-changed', onBackground)
    }
  })

  it('removes obsolete listeners and preserves explicit legacy theme behavior', () => {
    apply('auto')
    apply('d')
    expect(listenerCount()).toBe(1)
    apply('dark')
    expect(listenerCount()).toBe(0)
    expect(root.getAttribute('data-theme')).toBe('dark')
    expect(root.getAttribute('data-background-source')).toBe('theme')
    expect(appearanceManager.getAppearance()?.background?.source).toBe('theme')
    expect(useCharacterSceneContext().value.pack).toBeNull()
    expect(useCharacterSceneContext().value.available).toBe(false)
  })

  it('opens only the static theme canvas and keeps cards and category details opaque', () => {
    const css = readFileSync('src/styles/components/surface-material.scss', 'utf8')
    const categoryCss = readFileSync('src/styles/components/frosted-settings-category.scss', 'utf8')
    const selector = ':root[data-surface-material="ordinary"]:is([data-theme="a"], [data-theme="b"], [data-theme="d"])[data-background-source="theme"]'
    const canvas = extractScssRule(css, selector)
    expect(canvas.selector).toContain(selector)
    expect(canvas.body).toContain(':is(.generic-resource-workspace, .home-workspace-shell__workspace).adaptive-workspace-shell')
    expect(canvas.body).toContain('adaptive-workspace-shell > .adaptive-workspace-shell__main')
    expect(canvas.body).toContain('background: transparent;')
    expect(canvas.body).toContain('box-shadow: none;')
    expect(canvas.body).not.toContain('__panel')
    expect(canvas.body).not.toContain('__header')
    expect(canvas.body).not.toContain('.media-card')

    const card = extractScssRule(css, ':root[data-surface-material] .media-card[data-type],')
    expect(card.selector).toContain('.media-card[data-type]')
    expect(card.body).toContain('background: var(--surface-content-background);')
    expect(card.body).not.toContain('background: transparent;')
    const categoryDetail = extractScssRule(categoryCss, ':root[data-surface-material="ordinary"] .category-center')
    expect(categoryDetail.selector).toContain('.category-center-workspace__shell')
    expect(categoryDetail.body).toContain('background: var(--bg-card);')
    expect(categoryDetail.body).toContain('background-image: none;')
  })

  it('opens only the rebuilt frame canvas while navigation keeps its material', () => {
    const css = readFileSync('src/styles/components/frosted-chrome.scss', 'utf8')
    const frame = readFileSync('src/components/desktop-rebuild/DesktopFrame.vue', 'utf8')
    const selector = ':root[data-surface-material="ordinary"]:is([data-theme="a"], [data-theme="b"], [data-theme="d"])[data-background-source="theme"] .grm-desktop-frame-host'
    const canvas = extractScssRule(css, selector)
    expect(canvas.selector).toContain('.grm-desktop-frame__workspace')
    expect(canvas.selector).toContain('.grm-desktop-frame__content-body')
    expect(canvas.selector).toContain('.grm-desktop-frame__page-content')
    expect(canvas.body).toContain('background: transparent;')
    expect(canvas.body).toContain('background-image: none;')
    expect(canvas.selector).not.toContain('navigation')
    expect(canvas.selector).not.toContain('card')
    const navigation = extractScssRule(css, ':root[data-surface-material="frosted"] .grm-desktop-frame-host .grm-desktop-frame__navigation')
    expect(navigation.selector).toContain('.grm-desktop-frame__navigation')
    expect(navigation.body).toContain('background: var(--surface-rail-background, var(--bg-card));')
    expect(navigation.body).toContain('backdrop-filter: var(--surface-sheet-filter, none);')
    expect(navigation.body).not.toContain('background: transparent;')
    expect(frame).toContain('background: var(--theme-frame-background, var(--bg-page))')
    expect(frame).toContain('background: var(--theme-frame-background, var(--bg-card))')
  })
})


describe('surface material and static theme backgrounds stay independent', () => {
  it.each(['a', 'b', 'd'])('%s keeps static artwork, saved legacy data, and material independent', pack => {
    for (const source of ['theme', 'user', 'none'] as const) {
      for (const enabled of [true, false]) {
        for (const material of ['frosted', 'ordinary', 'frosted'] as const) {
          expect(apply(pack, source, enabled, material, true)).toBe(true)
          const expected = { ...DEFAULT_BACKGROUND, source, enabled, path: source === 'user' ? '/abd-test-fixture/custom.png' : source === 'theme' ? bundledBackgroundPath(pack) : '' }
          expect(appearanceManager.getAppearance()?.background).toEqual(expected)
          expect(appearanceManager.getAppearance()?.characterMotionEnabled).toBe(true)
          expect(root.getAttribute('data-background-source')).toBe(enabled ? source : 'none')
          expect(root.getAttribute('data-surface-material')).toBe(material)
          const context = useCharacterSceneContext()
          expect(context.value).toMatchObject({ pack, available: false, enabled: false })
          for (const dark of [false, true, false]) {
            changeSystem(dark)
            const cachedBackgroundUrl = root.style.getPropertyValue('--theme-background-image')
            const dayPhase = dark ? 'night' : 'day'
            const asset = pack === 'd' ? `integrated-${dayPhase}-v3` : `character-${dayPhase}-v5`
            expect(cachedBackgroundUrl).toContain(`/themes/${pack}/raster/widescreen-${asset}.png`)
            expect(appearanceManager.getAppearance()?.background).toEqual(expected)
            expect(appearanceManager.getAppearance()?.characterMotionEnabled).toBe(true)
            expect(root.getAttribute('data-background-source')).toBe(enabled ? source : 'none')
            expect(root.getAttribute('data-surface-material')).toBe(material)
            expect(context.value).toMatchObject({ pack, available: false, enabled: false })
          }
        }
      }
    }
    expect(listenerCount()).toBe(1)
  })
})
