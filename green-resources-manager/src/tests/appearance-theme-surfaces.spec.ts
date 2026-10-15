import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import appearanceManager from '../composables/useAppearance'
import { DEFAULT_APPEARANCE, DEFAULT_BACKGROUND, type BackgroundSource } from '../models/appearance'

const root = document.documentElement
let listeners: Set<(event: MediaQueryListEvent) => void>
let originalRoot: string

beforeEach(() => {
  originalRoot = root.outerHTML.slice(0, root.outerHTML.indexOf('>') + 1)
  appearanceManager.__resetForTest()
  listeners = new Set()
  vi.spyOn(window, 'matchMedia').mockReturnValue({
    matches: false,
    addEventListener: (_name: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeEventListener: (_name: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
  } as unknown as MediaQueryList)
})

afterEach(() => {
  appearanceManager.__resetForTest()
  vi.restoreAllMocks()
  for (const attribute of [...root.attributes]) root.removeAttribute(attribute.name)
  const previous = new DOMParser().parseFromString(`${originalRoot}<head></head><body></body></html>`, 'text/html').documentElement
  for (const attribute of [...previous.attributes]) root.setAttribute(attribute.name, attribute.value)
  localStorage.removeItem('butter-manager-theme')
})

function changeSystem(dark: boolean) {
  for (const listener of listeners) listener({ matches: dark } as MediaQueryListEvent)
}

function apply(themeId: string, source: BackgroundSource = 'theme', enabled = true, surfaceMaterial: 'ordinary' | 'frosted' = 'frosted') {
  return appearanceManager.applyAppearance({
    ...DEFAULT_APPEARANCE,
    themeId,
    surfaceMaterial,
    background: { ...DEFAULT_BACKGROUND, source, enabled, path: source === 'user' ? '/pictures/custom.png' : '' },
  })
}

describe('desktop theme artwork consumption', () => {
  it.each(['auto', 'a', 'b', 'd'])('%s retains pack identity and resolves day/night assets on system changes', themeId => {
    expect(apply(themeId)).toBe(true)
    const pack = themeId === 'auto' ? 'a' : themeId
    expect(root.getAttribute('data-theme')).toBe(pack)
    expect(root.getAttribute('data-background-source')).toBe('theme')
    expect(root.style.getPropertyValue('--theme-background-image')).toContain(`/themes/${pack}/raster/widescreen-${pack === 'd' ? 'integrated-day-v3' : 'character-day-v5'}.png`)
    changeSystem(true)
    expect(root.getAttribute('data-theme')).toBe(pack)
    expect(root.getAttribute('data-color-scheme')).toBe('dark')
    expect(root.style.getPropertyValue('--theme-background-image')).toContain(`/themes/${pack}/raster/widescreen-${pack === 'd' ? 'integrated-night-v3' : 'character-night-v5'}.png`)
    changeSystem(false)
    expect(root.style.getPropertyValue('--theme-background-image')).toContain(`/themes/${pack}/raster/widescreen-${pack === 'd' ? 'integrated-day-v3' : 'character-day-v5'}.png`)
    expect(listeners.size).toBe(1)
  })

  it.each(['user', 'none'] as const)('preserves %s background priority across theme and system changes', source => {
    apply('d', source)
    changeSystem(true)
    expect(root.getAttribute('data-background-source')).toBe(source)
    appearanceManager.applyThemeOnly('auto')
    expect(root.getAttribute('data-background-source')).toBe(source)
    expect(root.style.getPropertyValue('--theme-character-image')).toBe('')
    expect(appearanceManager.getAppearance()?.background?.source).toBe(source)
    expect(listeners.size).toBe(1)
  })

  it('disables theme artwork and user background events when background is disabled', () => {
    const onBackground = vi.fn()
    window.addEventListener('background-image-changed', onBackground)
    try {
      expect(appearanceManager.applyControlledSettings({ appearance: {
        ...DEFAULT_APPEARANCE, themeId: 'd',
        background: { ...DEFAULT_BACKGROUND, source: 'user', enabled: false, path: '/pictures/custom.png' },
      } }).ok).toBe(true)
      expect(root.getAttribute('data-background-source')).toBe('none')
      expect(onBackground).toHaveBeenCalledTimes(1)
      expect(onBackground.mock.calls[0][0].detail).toEqual({ path: '', source: 'none' })
      changeSystem(true)
      expect(root.getAttribute('data-background-source')).toBe('none')
    } finally {
      window.removeEventListener('background-image-changed', onBackground)
    }
  })

  it('removes obsolete listeners and preserves explicit legacy theme behavior', () => {
    apply('auto')
    apply('d')
    expect(listeners.size).toBe(1)
    apply('dark')
    expect(listeners.size).toBe(0)
    expect(root.style.getPropertyValue('--theme-background-image')).toBe('')
    expect(root.style.getPropertyValue('--theme-character-image')).toBe('')
    expect(root.getAttribute('data-theme')).toBe('dark')
  })

  it('opens only the home shell and main canvas when built-in artwork is enabled', () => {
    const css = readFileSync('src/styles/themes/abd.css', 'utf8')
    const selector = ':is([data-theme="a"], [data-theme="b"], [data-theme="d"])[data-background-source="theme"]'
    const homeRule = css.slice(css.indexOf(`${selector}\n.home-workspace-shell__workspace`))
    expect(homeRule).toContain(`${selector}\n.home-workspace-shell__workspace.adaptive-workspace-shell,`)
    expect(homeRule).toContain(`${selector}\n.home-workspace-shell__workspace > .adaptive-workspace-shell__main`)
    expect(homeRule).toContain('background: transparent;')
    expect(homeRule).not.toContain('__panel')
    expect(homeRule).not.toContain('__header')
    expect(homeRule).not.toContain('--workspace-glass-soft:')
    expect(homeRule).not.toContain('generic-resource-workspace')
  })

  it('connects rebuilt shell surfaces to the existing artwork without replacing assets', () => {
    const css = readFileSync('src/styles/themes/abd.css', 'utf8')
    const frame = readFileSync('src/components/desktop-rebuild/DesktopFrame.vue', 'utf8')
    expect(css).toContain('--theme-frame-background: transparent')
    expect(css).toContain('.grm-desktop-frame-host .grm-desktop-frame__content-body')
    expect(css).toContain('.grm-desktop-frame-host .grm-desktop-frame__page-content')
    expect(css).toContain(':not([data-background-source="theme"]) #app::before')
    expect(css).toContain(':not([data-background-source="theme"]) #app::after')
    expect(frame).toContain('background: var(--theme-frame-background, var(--bg-page))')
    expect(frame).toContain('background: var(--theme-frame-background, var(--bg-card))')
  })
})


describe('material and character background pairing', () => {
  it.each(['a', 'b', 'd'])('%s pairs artwork with material without changing source or manual wallpaper', pack => {
    for (const source of ['theme', 'user', 'none'] as const) {
      for (const enabled of [true, false]) {
        for (const material of ['frosted', 'ordinary', 'frosted'] as const) {
          expect(apply(pack, source, enabled, material)).toBe(true)
          const expected = { ...DEFAULT_BACKGROUND, source, enabled, path: source === 'user' ? '/pictures/custom.png' : '' }
          expect(appearanceManager.getAppearance()?.background).toEqual(expected)
          expect(root.getAttribute('data-background-source')).toBe(enabled ? source : 'none')
          expect(root.getAttribute('data-surface-material')).toBe(material)
          for (const dark of [false, true, false]) {
            changeSystem(dark)
            const scene = root.style.getPropertyValue('--theme-background-image')
            if (material === 'ordinary') expect(scene).toBe('')
            else expect(scene).toContain(`/themes/${pack}/raster/widescreen-`)
            expect(root.style.getPropertyValue('--theme-character-image')).toBe('')
            expect(appearanceManager.getAppearance()?.background).toEqual(expected)
            expect(root.getAttribute('data-background-source')).toBe(enabled ? source : 'none')
          }
        }
      }
    }
    expect(listeners.size).toBe(1)
  })
})
