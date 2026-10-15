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

describe('clear app chrome and single wallpaper ownership', () => {
  it('gates all composition changes to the explicit material mode', () => {
    expect(rules.length).toBeGreaterThan(8)
    for (const rule of rules) expect(rule.selector).toMatch(/:root\[data-surface-material=["']?frosted["']?\]/)
  })

  it('never blurs persistent navigation or titlebars and never fades their text', () => {
    for (const rule of rules) {
      const values = declarations(rule)
      if (values['backdrop-filter']) expect(values['backdrop-filter']).toBe('none')
      if (values['-webkit-backdrop-filter']) expect(values['-webkit-backdrop-filter']).toBe('none')
      if (values.opacity) expect(rule.selector).toContain('::before')
    }
    expect(source).not.toContain('--surface-sheet-filter')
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

  it('preserves the fixed navigation track and aligns the resize hit area with its inset', () => {
    const navRules = rules.filter(rule => rule.selector.endsWith(' .grm-desktop-frame__navigation'))
    expect(Object.assign({}, ...navRules.map(declarations))).toMatchObject({ border: '0', 'outline-offset': '-1px' })
    expect(source).toContain('translateX(calc(var(--frosted-frame-inset) - 4px))')
    expect(source).not.toContain('z-index: 3')
  })

  it('loads composition after shared surfaces while retaining typography last', () => {
    const main = read('../main.scss')
    expect(main.indexOf("components/frosted-chrome")).toBeGreaterThan(main.indexOf('components/surface-material'))
    expect(main).toContain("components/frosted-settings-category")
    expect(main.trim().endsWith("@import './styles/base/art-typography.css';")).toBe(true)
  })
})
