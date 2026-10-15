import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parse, compileStyle } from '@vue/compiler-sfc'
import postcss from 'postcss'
const read = (path: string) => readFileSync(`src/${path}`, 'utf8')
function luminance(hex: string) {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/i)
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
    return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  }, 0)
}
function contrast(a: string, b: string) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((a, b) => a - b)
  return (hi + 0.05) / (lo + 0.05)
}
describe('sidebar footer active surface', () => {
  it('compiles hover/focus/active selectors with theme input-surface fallback while retaining custom bg-hover', () => {
    const style = parse(read('components/app-shell/AppUserSummaryCard.vue')).descriptor.styles[0]
    const result = compileStyle({ source: style.content, filename: 'AppUserSummaryCard.vue', id: 'footer-surface', scoped: true })
    expect(result.errors).toEqual([])
    const rules: postcss.Rule[] = []
    postcss.parse(result.code).walkRules(rule => { rules.push(rule) })
    for (const suffix of [':hover', ':focus-visible', '--active']) {
      const state = rules.find(rule => rule.selector.includes(`.grm-desktop-user-summary__item${suffix === '--active' ? suffix : ''}`) && rule.selector.includes(suffix) && rule.nodes.some(node => node.type === 'decl' && node.prop === 'background'))!
      expect(state).toBeDefined()
      const background = state.nodes.find(node => node.type === 'decl' && node.prop === 'background') as postcss.Declaration
      expect(background.value).toBe('var(--bg-hover, var(--bg-input-hover, #eef3f8))')
      expect(state.selector).not.toMatch(/^\[data-theme=/)
    }
  })
  it.each([['a', 'light'], ['b', 'light'], ['d', 'light'], ['a', 'dark'], ['b', 'dark'], ['d', 'dark'], ['dark', 'dark']])('%s/%s resolved surface preserves text and semantic icon contrast', (theme, scheme) => {
    const root = document.createElement('html')
    root.dataset.theme = theme
    root.dataset.colorScheme = scheme
    const values: Record<string, string> = {}
    for (const file of ['base/tokens.css', 'themes/dark.css', 'themes/abd.css']) {
      postcss.parse(read(`styles/${file}`)).walkRules(rule => {
        if (rule.parent?.type !== 'root') return
        if (rule.selector !== ':root' && !rule.selectors.some(selector => root.matches(selector))) return
        rule.walkDecls(decl => { if (decl.prop.startsWith('--')) values[decl.prop] = decl.value })
      })
    }
    const resolve = (value: string): string => value.replace(/var\((--[\w-]+)\)/g, (_, key) => resolve(values[key]))
    const surface = resolve(values['--bg-input-hover'])
    expect(contrast(surface, values['--text-primary'])).toBeGreaterThanOrEqual(4.5)
    expect(contrast(surface, values['--color-primary'])).toBeGreaterThanOrEqual(3)
    if (scheme === 'dark') expect(surface).not.toBe('#eef3f8')
  })
})
