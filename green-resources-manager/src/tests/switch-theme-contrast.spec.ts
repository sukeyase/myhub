import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parse, compileStyleAsync } from '@vue/compiler-sfc'
import postcss from 'postcss'
const read = (file: string) => readFileSync(`src/${file}`, 'utf8')
function luminance(hex: string) {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/i)
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
    return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  }, 0)
}
describe('checked switch thumb contrast', () => {
  it('changes only checked thumb color, preserving white off state and rem-scaled geometry', async () => {
    const source = read('fun-ui/basic/Switch/FunSwitch.vue')
    const style = parse(source).descriptor.styles[0]
    const result = await compileStyleAsync({ source: style.content, filename: 'FunSwitch.vue', id: 'switch-contrast', scoped: true, preprocessLang: 'scss' })
    expect(result.errors).toEqual([])
    const rules: postcss.Rule[] = []
    postcss.parse(result.code).walkRules(rule => { rules.push(rule) })
    const root = rules.find(rule => rule.selector.startsWith('.fun-switch[data-v-switch-contrast]'))!
    const checked = rules.find(rule => rule.selector.includes('input') && rule.selector.includes(':checked') && rule.selector.endsWith(':before'))!
    const off = rules.find(rule => rule.selector.startsWith('.fun-switch__slider') && rule.selector.endsWith(':before'))!
    const property = (rule: postcss.Rule, name: string) => (rule.nodes.find(n => n.type === 'decl' && n.prop === name) as postcss.Declaration)?.value
    expect(property(root, 'width')).toBe('3.125rem')
    expect(property(root, 'min-height')).toBe('var(--control-min-block-size, 2.75rem)')
    expect(property(checked, 'background-color')).toBe('var(--action-accent-fg, white)')
    expect(property(checked, 'transform')).toBe('translate(1.625rem, -50%)')
    expect(property(off, 'background-color')).toBe('white')
    expect(property(off, 'width')).toBe('1.125rem')
    expect(property(off, 'height')).toBe('1.125rem')
    expect(read('components/settings/SettingToggle.vue')).toContain('<fun-switch')
  })
  it.each([['a', 'light'], ['b', 'light'], ['d', 'light'], ['a', 'dark'], ['b', 'dark'], ['d', 'dark'], ['dark', 'dark']])('%s/%s checked thumb exceeds 3:1 against functional track', (theme, scheme) => {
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
    const thumb = resolve(values['--action-accent-fg'])
    for (const track of ['--accent-color', '--color-primary']) {
      const [lo, hi] = [luminance(thumb), luminance(resolve(values[track]))].sort((a, b) => a - b)
      expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(3)
    }
  })
  it('preserves the existing custom/legacy white thumb fallback', () => {
    const root: Record<string, string> = {}
    postcss.parse(read('styles/base/tokens.css')).walkRules(rule => {
      if (rule.selector === ':root') rule.walkDecls(decl => { root[decl.prop] = decl.value })
    })
    expect(root['--action-accent-fg']).toBe('#ffffff')
    expect(read('styles/themes/custom.css')).not.toContain('--action-accent-fg:')
  })
})
