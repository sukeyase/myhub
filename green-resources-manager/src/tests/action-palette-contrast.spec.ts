import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import postcss from 'postcss'
const read = (path: string) => readFileSync(`src/${path}`, 'utf8')
function declarations(sheet: string, selector: string) {
  const values: Record<string, string> = {}
  postcss.parse(read(sheet)).walkRules(rule => {
    if (rule.selector.replace(/\r\n?/g, '\n') === selector) rule.walkDecls(decl => { values[decl.prop] = decl.value })
  })
  return values
}
function luminance(hex: string) {
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
    return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  }, 0)
}
function contrast(a: string, b: string) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((a, b) => a - b)
  return (hi + 0.05) / (lo + 0.05)
}
const nightSelector = ':is([data-theme="a"], [data-theme="b"], [data-theme="d"])[data-color-scheme="dark"]'
describe('Shared action palette', () => {
  it.each(['a', 'b', 'd', 'dark'])('%s primary labels pass 4.5:1 in each supported appearance', theme => {
    const base = declarations('styles/base/tokens.css', ':root')
    const day = theme === 'dark' ? declarations('styles/themes/dark.css', '[data-theme="dark"]') : declarations('styles/themes/abd.css', `[data-theme="${theme}"]`)
    const night = theme === 'dark' ? day : {
      ...day,
      ...declarations('styles/themes/abd.css', nightSelector),
      ...declarations('styles/themes/abd.css', `[data-theme="${theme}"][data-color-scheme="dark"]`),
    }
    for (const colors of [{ ...base, ...day }, { ...base, ...night }]) {
      for (const state of ['--color-primary', '--color-primary-hover', '--color-primary-active']) {
        expect(contrast(colors[state], colors['--action-primary-fg'])).toBeGreaterThanOrEqual(4.5)
      }
      expect(contrast(colors['--text-primary'], colors['--bg-card'])).toBeGreaterThanOrEqual(4.5)
    }
  })
  it.each(['a', 'b', 'd'])('%s functional normal and hover colors share primary in day/night; decorative accents remain independent', theme => {
    const day = declarations('styles/themes/abd.css', `[data-theme="${theme}"]`)
    const base = declarations('styles/base/tokens.css', ':root')
    const shared = declarations('styles/themes/abd.css', '[data-theme="a"],\n[data-theme="b"],\n[data-theme="d"]')
    const night = {
      ...day,
      ...declarations('styles/themes/abd.css', nightSelector),
      ...declarations('styles/themes/abd.css', `[data-theme="${theme}"][data-color-scheme="dark"]`),
    }
    const light = {
      ...day,
      ...(theme === 'b' ? declarations('styles/themes/abd.css', ':root[data-theme="b"][data-color-scheme="light"]') : {}),
    }
    for (const palette of [light, night]) {
      const colors = { ...base, ...shared, ...palette }
      const resolve = (value: string): string => value.replace(/var\((--[\w-]+)\)/g, (_, key) => resolve(colors[key]))
      expect(resolve(colors['--accent-color'])).toBe(resolve(colors['--color-primary']))
      expect(resolve(colors['--accent-hover'])).toBe(resolve(colors['--color-primary-hover']))
      for (const state of ['--accent-color', '--accent-hover']) {
        expect(contrast(resolve(colors[state]), resolve(colors['--action-accent-fg']))).toBeGreaterThanOrEqual(4.5)
      }
      // Selected rows use the shared tonal secondary surface, not another filled hue.
      const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
      const hex = (channels: number[]) => '#' + channels.map(c => Math.round(c).toString(16).padStart(2, '0')).join('')
      for (const token of ['--action-secondary-bg', '--action-secondary-hover']) {
        const mix = resolve(colors[token]).match(/^color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, (#[0-9a-f]{6})\)$/i)
        expect(mix).not.toBeNull()
        const amount = Number(mix![2]) / 100
        const foreground = rgb(mix![1]), background = rgb(mix![3])
        const surface = hex(background.map((c, i) => c * (1 - amount) + foreground[i] * amount))
        expect(contrast(surface, colors['--text-primary'])).toBeGreaterThanOrEqual(4.5)
        expect(contrast(surface, colors['--color-primary'])).toBeGreaterThanOrEqual(3)
      }
    }
    const decorativeAccents = { a: '#78a9eb', b: '#c48d73', d: '#efa9c6' }
    expect(day['--color-accent']).toBe(decorativeAccents[theme])
    expect(day['--color-accent']).not.toBe(day['--color-primary'])
    expect(base['--action-accent-fg']).toBe('#ffffff')
    expect(base['--accent-color']).toBe('var(--color-accent)')
    expect(read('styles/themes/custom.css')).not.toContain('--action-accent-fg:')
  })
  it.each(['a', 'b', 'd'])('%s uses light daytime and dark nighttime surfaces in its own hue family', theme => {
    const day = declarations('styles/themes/abd.css', `[data-theme="${theme}"]`)
    const night = declarations('styles/themes/abd.css', `[data-theme="${theme}"][data-color-scheme="dark"]`)
    const channel = (hex: string, index: number) => parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16)
    for (const token of ['--bg-page', '--bg-card', '--bg-popover']) {
      expect(luminance(day[token])).toBeGreaterThan(0.75)
      expect(luminance(night[token])).toBeLessThan(0.08)
      // Night surfaces retain blue for A/D and sage green for B.
      const dominant = theme === 'b' ? 1 : 2
      for (const index of [0, 1, 2].filter(index => index !== dominant)) {
        expect(channel(night[token], dominant)).toBeGreaterThan(channel(night[token], index))
      }
      for (const text of ['--text-primary', '--text-secondary', '--text-tertiary']) {
        expect(contrast(night[token], night[text])).toBeGreaterThanOrEqual(4.5)
      }
    }
    expect(night['--color-primary']).not.toBe('#c6af92')
    expect(night['--color-accent']).not.toBe(night['--color-primary'])
    const otherThemes = ['a', 'b', 'd'].filter(other => other !== theme)
    for (const other of otherThemes) {
      const otherNight = declarations('styles/themes/abd.css', `[data-theme="${other}"][data-color-scheme="dark"]`)
      expect(night['--bg-page']).not.toBe(otherNight['--bg-page'])
      expect(night['--color-primary']).not.toBe(otherNight['--color-primary'])
    }
  })
  it('keeps multi-selection dashed border on the same functional primary as the selection outline', () => {
    const card = read('styles/components/media-card.scss')
    const selected = card.match(/\.media-card\[data-type\]\.media-card--resource-library-multi-selected\s*\{([^}]+)\}/)?.[1]
    expect(selected).toBeDefined()
    expect(selected).toContain('border: 2px dashed var(--media-card-accent)')
    expect(selected).not.toContain('--color-accent')
    expect(card).toContain('--media-card-accent: var(--color-primary, var(--accent-color, #3976cf))')
    expect(card).toContain('outline: 2px solid var(--media-card-accent)')
  })
  it('keeps secondary colors theme-derived and tertiary transparent', () => {
    const tokens = declarations('styles/base/tokens.css', ':root')
    expect(tokens['--action-secondary-bg']).toContain('var(--color-primary) 9%')
    expect(tokens['--action-secondary-border']).toContain('var(--color-primary) 28%')
    const buttons = read('components/common/AppButton.vue')
    expect(buttons).toContain('--button-solid-ink: var(--action-primary-fg)')
    expect(buttons).toContain('background: color-mix(in srgb, var(--button-tint) 6%, transparent)')
    expect(buttons).toContain("props.type === 'tertiary') return 'ghost'")
    expect(buttons).toContain('background: transparent')
    expect(read('styles/themes/custom.css')).not.toContain('--action-primary-fg:')
  })
  it('preserves glass surfaces and artwork while limiting night overrides to built-ins', () => {
    const sheet = read('styles/themes/abd.css')
    expect(sheet).toContain('--bg-secondary: color-mix(in srgb, var(--bg-card) 88%, transparent)')
    expect(sheet).toContain('background-image: var(--theme-background-image)')
    expect(sheet).toContain(nightSelector)
    expect(sheet).not.toContain('[data-theme="custom"]')
  })
})
