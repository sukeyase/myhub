import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { compileString } from 'sass'
import { parse, type Rule } from 'postcss'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const source = read('../styles/components/frosted-chrome.scss')
const css = parse(compileString(source).css)
const rules: Rule[] = []
css.walkRules(rule => { rules.push(rule) })
const declarations = (rule: Rule) => {
  const values: Record<string, string> = {}
  rule.walkDecls(decl => { values[decl.prop] = decl.value })
  return values
}
const normalizeSelector = (selector: string) => selector.replace(/["']/g, '').replace(/\s+/g, ' ').trim()
const navigationSelector = ':root[data-surface-material=frosted] .grm-desktop-frame-host .grm-desktop-frame__navigation'
const overlayNavigationSelector = `${navigationSelector}.grm-desktop-frame__navigation--overlay`

describe('clear app chrome and single wallpaper ownership', () => {
  it('gates all composition changes to the explicit material mode', () => {
    expect(rules.length).toBeGreaterThan(8)
    const ordinarySceneRules = rules.filter(rule =>
      /:root\[data-surface-material=["']?ordinary["']?\]/.test(rule.selector),
    )
    expect(ordinarySceneRules).toHaveLength(1)
    const ordinarySceneRule = ordinarySceneRules[0]!
    const ordinarySceneRoot = ':root[data-surface-material=ordinary]:is([data-theme=a], [data-theme=b], [data-theme=d])[data-background-source=theme]'
    expect(ordinarySceneRule.selectors.map(normalizeSelector)).toEqual([
      `${ordinarySceneRoot} .grm-desktop-frame-host`,
      `${ordinarySceneRoot} .grm-desktop-frame-host :is(.grm-desktop-frame__workspace, .grm-desktop-frame__main, .grm-desktop-frame__main-surface, .grm-desktop-frame__content-body, .grm-desktop-frame__page-content)`,
    ])
    expect(declarations(ordinarySceneRule)).toEqual({ background: 'transparent', 'background-image': 'none' })

    for (const rule of rules) {
      if (rule === ordinarySceneRule) continue
      for (const selector of rule.selectors) {
        expect(normalizeSelector(selector)).toMatch(/^:root\[data-surface-material=frosted\]/)
      }
    }
  })

  it('limits sheet material to the opened navigation overlay', () => {
    const overlayNavigationRules = rules.filter(rule =>
      rule.selectors.some(selector => normalizeSelector(selector) === overlayNavigationSelector),
    )
    expect(overlayNavigationRules).toHaveLength(1)
    const overlayNavigationRule = overlayNavigationRules[0]!
    expect(overlayNavigationRule.selectors.map(normalizeSelector)).toEqual([overlayNavigationSelector])
    expect(declarations(overlayNavigationRule)).toEqual({
      'background-color': 'var(--surface-popover-background, var(--bg-popover))',
      'backdrop-filter': 'var(--surface-sheet-filter, none)',
      '-webkit-backdrop-filter': 'var(--surface-sheet-filter, none)',
    })

    const navigationRules = rules.filter(rule =>
      rule.selectors.some(selector => normalizeSelector(selector) === navigationSelector),
    )
    expect(navigationRules.length).toBeGreaterThan(0)
    const navigation = Object.assign({}, ...navigationRules.map(declarations))
    expect(navigation).toMatchObject({
      background: 'color-mix(in srgb, var(--bg-card) 38%, transparent)',
      'background-image': 'var(--surface-sheet-highlight, none)',
      'backdrop-filter': 'none',
      '-webkit-backdrop-filter': 'none',
    })
    const baseNavigationRule = navigationRules.find(rule => declarations(rule).background)
    expect(baseNavigationRule).toBeDefined()
    expect(rules.indexOf(overlayNavigationRule)).toBeGreaterThan(rules.indexOf(baseNavigationRule!))

    for (const rule of rules) {
      const values = declarations(rule)
      if (rule !== overlayNavigationRule) {
        if (Object.prototype.hasOwnProperty.call(values, 'backdrop-filter')) expect(values['backdrop-filter']).toBe('none')
        if (Object.prototype.hasOwnProperty.call(values, '-webkit-backdrop-filter')) expect(values['-webkit-backdrop-filter']).toBe('none')
      }
      if (values.opacity) expect(rule.selector).toContain('::before')
    }
    expect(source).not.toContain('#app::after')
  })

  it('keeps theme scenery in its existing owner and custom wallpaper in exactly one frame layer', () => {
    const imageRules = rules.filter(rule => declarations(rule)['background-image']?.includes('--bg-image-url'))
    expect(imageRules).toHaveLength(1)
    expect(imageRules[0].selector).toMatch(/\[data-background-source=["']?user["']?\]/)
    expect(imageRules[0].selector).toContain('.grm-desktop-frame-host::before')
    expect(source).not.toContain('url(')
    expect(source).not.toContain('--theme-character-image')
    expect(source).toContain('.grm-desktop-frame__page-content--has-background::before')
    const abd = read('../styles/themes/abd.css')
    expect(abd).toContain(':not([data-background-source="theme"]) #app::before')
  })

  it('shows integrated built-in art clearly without changing custom wallpaper opacity', () => {
    const theme = parse(read('../styles/themes/abd.css'))
    const visibleRules: Rule[] = []
    theme.walkRules(rule => {
      if (declarations(rule)['--theme-background-opacity'] === '1') visibleRules.push(rule)
    })
    expect(visibleRules).toHaveLength(1)
    expect(visibleRules[0].selector).toContain('[data-background-source="theme"]')
    for (const id of ['a', 'b', 'd']) expect(visibleRules[0].selector).toContain(`[data-theme="${id}"]`)
    expect(visibleRules[0].selector).not.toContain('surface-material')
    expect(source).not.toContain('--theme-background-opacity:')
    const custom = rules.find(rule => declarations(rule)['background-image']?.includes('--bg-image-url'))!
    expect(declarations(custom)).toMatchObject({ opacity: '0.3', 'mix-blend-mode': 'multiply' })
  })

  it('projects only the existing resolved wallpaper and preserves ordinary page ownership', () => {
    const app = read('../App.vue')
    expect(app).toContain(':style="[frameStyle, pageContentStyle]"')
    expect(app).toContain(':style="pageContentStyle"')
    expect(app).toContain("if (this.backgroundImageUrl)")
    expect(app).toContain("style['--bg-image-url'] = `url(${this.backgroundImageUrl})`")
    expect(app).toContain('.grm-desktop-frame__page-content--has-background::before')
  })

  it('preserves navigation and header border geometry while retaining the frosted edge paint', () => {
    const navRules = rules.filter(rule => rule.selector.endsWith(' .grm-desktop-frame__navigation'))
    const navigation = Object.assign({}, ...navRules.map(declarations))
    expect(navigation).toMatchObject({
      'border-color': 'transparent',
      outline: '1px solid var(--surface-border-color, var(--border-color))',
      'outline-offset': '-1px',
    })
    expect(navigation).not.toHaveProperty('border')

    const headerRules = rules.filter(rule => rule.selector.includes('.grm-desktop-frame__titlebar'))
    const header = Object.assign({}, ...headerRules.map(declarations))
    expect(header).toMatchObject({
      background: 'color-mix(in srgb, var(--bg-card) 38%, transparent)',
      'background-image': 'var(--surface-sheet-highlight, none)',
      'backdrop-filter': 'none',
      '-webkit-backdrop-filter': 'none',
      'border-color': 'transparent',
      outline: '1px solid var(--surface-border-color, var(--border-color))',
      'outline-offset': '-1px',
    })
    expect(header).not.toHaveProperty('border')

    const innerNavigationRule = rules.find(rule => rule.selector.includes('.grm-desktop-navigation__primary-rail'))
    expect(innerNavigationRule).toBeDefined()
    expect(declarations(innerNavigationRule!)).toMatchObject({
      background: 'transparent',
      'background-image': 'none',
      'backdrop-filter': 'none',
      '-webkit-backdrop-filter': 'none',
    })
    expect(source).not.toContain('--frosted-frame-inset')
    expect(source).not.toContain('translateX(')
    expect(source).not.toContain('z-index: 3')
  })

  it('loads composition after shared surfaces while retaining typography last', () => {
    const main = read('../main.scss')
    expect(main.indexOf("components/frosted-chrome")).toBeGreaterThan(main.indexOf('components/surface-material'))
    expect(main).toContain("components/frosted-settings-category")
    expect(main.trim().endsWith("@import './styles/base/art-typography.css';")).toBe(true)
  })
})
