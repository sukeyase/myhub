import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { compileString } from 'sass'
import postcss from 'postcss'

const source = readFileSync('src/styles/components/frosted-settings-category.scss', 'utf8')
const css = postcss.parse(compileString(source).css)
const normalizeSelector = (selector: string) => selector.replace(/["']/g, '').replace(/\s+/g, ' ').trim()
function ruleContaining(fragment: string) {
  const values: Record<string, string> = {}
  css.walkRules(rule => {
    if (rule.selector.includes(fragment)) rule.walkDecls(decl => { values[decl.prop] = decl.value })
  })
  return values
}

describe('Frosted settings and category composition', () => {
  it('loads after shared material and before the typography-last contract', () => {
    const main = readFileSync('src/main.scss', 'utf8')
    const shared = main.indexOf("@import './styles/components/surface-material'")
    const composition = main.indexOf("@import './styles/components/frosted-settings-category'")
    const typography = main.indexOf("@import './styles/base/art-typography.css'")
    expect(shared).toBeGreaterThanOrEqual(0)
    expect(composition).toBeGreaterThan(shared)
    expect(typography).toBeGreaterThan(composition)
  })

  it('separates builtin artwork canvases from material-only reading surfaces', () => {
    let count = 0
    css.walkRules(rule => {
      count++
      const selector = rule.selector.replace(/"/g, '')
      if (!selector.includes(':root[data-surface-material=frosted]') && !selector.includes(':root[data-surface-material=ordinary]')) {
        expect(selector).toContain(':root:is([data-theme=a], [data-theme=b], [data-theme=d])[data-background-source=theme]')
        expect(selector).not.toContain('.settings-')
        expect(selector).not.toContain('.category-card')
        expect(ruleContaining('.category-center-workspace__shell.adaptive-workspace-shell > .adaptive-workspace-shell__header::before')['backdrop-filter']).toBe('none')
      }
    })
    expect(count).toBeGreaterThan(12)
    expect(source).not.toContain('!important')
  })

  it('clears workspace coats and removes the header pseudo-element blur', () => {
    expect(ruleContaining('> .adaptive-workspace-shell__main').background).toBe('transparent')
    const pseudo = ruleContaining('.adaptive-workspace-shell__header::before')
    expect(pseudo.background).toBe('transparent')
    expect(pseudo['backdrop-filter']).toBe('none')
    expect(pseudo['-webkit-backdrop-filter']).toBe('none')
  })

  it('gives settings one readable main sheet and clears nested passwordbook coats', () => {
    let sheet: Record<string, string> = {}
    css.walkRules(rule => {
      if (rule.selector.replace(/"/g, '') === ':root[data-surface-material=frosted] .settings-view .settings-main') {
        rule.walkDecls(decl => { sheet[decl.prop] = decl.value })
      }
    })
    expect(sheet.background).toBe('var(--surface-sheet-background, var(--bg-card))')
    expect(sheet['backdrop-filter']).toBe('var(--surface-sheet-filter, none)')
    const nested = ruleContaining('.password-editor-container')
    expect(nested.background).toBe('transparent')
    expect(nested['backdrop-filter']).toBe('none')
    expect(nested['box-shadow']).toBe('none')
  })

  it('uses the shared sheet material for overlays without altering drawer layout or scrims', () => {
    const overlay = ruleContaining('.adaptive-workspace-shell__panel.adaptive-workspace-shell__panel--overlay')
    expect(overlay['background-color']).toBe('var(--surface-sheet-background, var(--bg-card))')
    expect(overlay['backdrop-filter']).toBe('var(--surface-sheet-filter, none)')
    expect(source).not.toContain('.adaptive-workspace-shell__backdrop')
  })

  it('keeps editing wells dense and retains danger and selected-state markers', () => {
    const fields = ruleContaining(':is(.setting-input, .setting-select, .password-input)')
    expect(fields.background).toBe('var(--bg-input, var(--bg-card))')
    expect(fields.color).toBe('var(--text-primary)')
    const row = ruleContaining(':is(.setting-item, .grm-desktop-general-settings__row)')
    expect(row['box-shadow']).toBe('inset 0 -1px 0 0 var(--surface-border-color, var(--border-color))')
    expect(ruleContaining('.grm-desktop-general-settings__row--danger')['box-shadow']).toBe('inset 3px 0 0 0 var(--status-error), inset 0 -1px 0 0 var(--surface-border-color, var(--border-color))')
    const selected = ruleContaining('.category-card.category-card--selected')
    expect(selected['background-color']).toBe('var(--surface-reading-background, var(--bg-card))')
    expect(selected['border-color']).toBe('var(--color-primary)')
    expect(selected['box-shadow']).toContain('inset 3px 0 var(--color-primary)')
  })

  it('keeps category content and inspector wrappers unblurred under their owners', () => {
    expect(ruleContaining(':is(.category-card-main').background).toBe('transparent')
    const inspector = ruleContaining('.category-center-workspace__context.resource-context-panel')
    expect(inspector.background).toBe('transparent')
    expect(inspector['backdrop-filter']).toBe('none')
  })

  it('limits category glass to dense cards and opened details, never the canvas', () => {
    const card: Record<string, string> = {}
    css.walkRules(rule => {
      if (rule.selector.endsWith('.category-center .category-card')) rule.walkDecls(decl => { card[decl.prop] = decl.value })
    })
    expect(card['backdrop-filter']).toBe('var(--surface-reading-filter, none)')
    expect(card.background).toBe('var(--surface-reading-background, var(--bg-card))')
    const docked: Record<string, string> = {}
    css.walkRules(rule => {
      if (rule.selector.endsWith('.adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay)')) rule.walkDecls(decl => { docked[decl.prop] = decl.value })
    })
    expect(docked.background).toBe('transparent')
    expect(docked['backdrop-filter']).toBe('none')
    css.walkRules(rule => {
      rule.walkDecls('backdrop-filter', decl => {
        if (decl.value !== 'none') {
          expect(rule.selector.includes('.settings-') || rule.selector.includes('.adaptive-workspace-shell__panel--overlay') || rule.selector.endsWith('.category-center .category-card') || rule.selector.includes(':not(:has(.category-center-workspace__guide))')).toBe(true)
        }
      })
    })
  })

  it('leaves category and empty-guide geometry with their ordinary layout owners', () => {
    const detail = ruleContaining(':not(:has(.category-center-workspace__guide))')
    expect(detail.background).toBe('var(--surface-sheet-background, var(--bg-card))')
    expect(detail['backdrop-filter']).toBe('var(--surface-sheet-filter, none)')
    for (const geometry of [
      'max-inline-size:', 'flex-direction:', 'align-items:', 'gap:', 'padding-block:',
      'inline-size: 24px', 'block-size: 24px', 'border-block-end:', 'border-inline-start:',
    ]) {
      expect(source).not.toContain(geometry)
    }
  })

  it('keeps ordinary opened details and selected cards opaque without changing frosted material', () => {
    const sceneRoot = ':root:is([data-surface-material=ordinary], [data-surface-material=frosted]):is([data-theme=a], [data-theme=b], [data-theme=d])[data-background-source=theme]'
    const sceneShell = `${sceneRoot} .category-center-workspace__shell.adaptive-workspace-shell`
    const sceneCanvasRules: Array<{ selectors: string[]; declarations: Record<string, string> }> = []
    css.walkRules(rule => {
      const selector = normalizeSelector(rule.selector)
      if (!selector.includes(':root:is([data-surface-material=ordinary], [data-surface-material=frosted])')) return
      if (!selector.includes('.category-center-workspace__shell.adaptive-workspace-shell')) return
      const declarations: Record<string, string> = {}
      rule.walkDecls(decl => { declarations[decl.prop] = decl.value })
      sceneCanvasRules.push({ selectors: rule.selectors.map(normalizeSelector), declarations })
    })
    expect(sceneCanvasRules).toHaveLength(1)
    expect(sceneCanvasRules[0]!.selectors).toEqual([
      `${sceneRoot} .category-center`,
      sceneShell,
      `${sceneShell} > :is(.adaptive-workspace-shell__header, .adaptive-workspace-shell__main)`,
      `${sceneShell} > .adaptive-workspace-shell__header::before`,
      ':root[data-surface-material=frosted]:is([data-theme=a], [data-theme=b], [data-theme=d])[data-background-source=theme] .category-center-workspace__shell.adaptive-workspace-shell > .adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay)',
    ])
    expect(sceneCanvasRules[0]!.declarations).toEqual({
      background: 'transparent',
      'backdrop-filter': 'none',
      '-webkit-backdrop-filter': 'none',
      'box-shadow': 'none',
    })

    const ordinary: Record<string, Record<string, string>> = {}
    css.walkRules(rule => {
      if (!normalizeSelector(rule.selector).includes(':root[data-surface-material=ordinary]')) return
      const values: Record<string, string> = {}
      rule.walkDecls(decl => { values[decl.prop] = decl.value })
      ordinary[rule.selector] = values
    })
    expect(Object.keys(ordinary)).toHaveLength(2)
    for (const values of Object.values(ordinary)) {
      expect(values.background).toBe('var(--bg-card)')
      expect(values['backdrop-filter']).toBe('none')
    }
    const card = Object.keys(ordinary).find(selector => selector.includes('.category-card--selected'))!
    expect(card).toContain('.category-card--selected:hover')
    expect(card).toContain('.category-card--selected:active')
    expect(ordinary[card]['border-color']).toBe('var(--color-primary)')
    const panel = Object.keys(ordinary).find(selector => selector.includes('__panel--right'))!
    expect(panel).toContain(':not(:has(.category-center-workspace__guide))')
    expect(ordinary[panel]['background-image']).toBe('none')
  })

  it('keeps illustrated strip clear within its single outer card glass', () => {
    expect(ruleContaining('.category-card .category-card-art-strip')).toEqual({ background: 'transparent', 'backdrop-filter': 'none', '-webkit-backdrop-filter': 'none' })
  })

  it('does not change outer geometry, media art, input state or interaction ownership', () => {
    css.walkDecls(decl => {
      expect([
        'display', 'position', 'overflow', 'pointer-events', 'opacity', 'filter',
        'width', 'height', 'grid-template-columns', 'font-family', 'padding',
        'margin', 'gap', 'flex-direction', 'font-size', 'border', 'border-block-end',
        'border-inline-start', 'border-width', 'box-sizing',
      ]).not.toContain(decl.prop)
    })
    expect(source).not.toMatch(/\.(?:btn-save|btn-remove|category-card-colorbar|category-card-cover)\b/)
    expect(source).not.toContain('outline: none')
  })
})
