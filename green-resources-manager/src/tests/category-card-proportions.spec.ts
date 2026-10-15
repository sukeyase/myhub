import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileStyle } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

function styles(path: string) {
  const filename = resolve(process.cwd(), path)
  const { descriptor } = parse(readFileSync(filename, 'utf8'))
  const compiled = compileStyle({ filename, id: 'category-proportions', source: descriptor.styles[0].content })
  expect(compiled.errors).toEqual([])
  return postcss.parse(compiled.code)
}
function declarations(rule: Rule) {
  return Object.fromEntries(rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value]))
}
function rule(path: string, selector: string) {
  const rules: Rule[] = []
  styles(path).walkRules(selector, current => { rules.push(current) })
  expect(rules.length).toBeGreaterThan(0)
  return rules
}
const page = 'src/pages/CategoryCenterView.vue'
const card = 'src/components/category/center/CategoryCard.vue'

describe('category card proportion contract (compiled SFC CSS)', () => {
  it('uses actual available gallery width for two roomy columns or one narrow column', () => {
    expect(declarations(rule(page, '.category-section--system')[0]).container).toBe('category-gallery / inline-size')
    const galleries = rule(page, '.category-system-gallery')
    expect(declarations(galleries[0])['grid-template-columns']).toBe('repeat(2, minmax(0, 1fr))')
    expect(declarations(galleries[0])['grid-auto-rows']).toBe('max-content')
    expect(declarations(galleries[1])['grid-template-columns']).toBe('minmax(0, 1fr)')
    const parent = galleries[1].parent
    expect(parent?.type).toBe('atrule')
    if (parent?.type === 'atrule') {
      expect(parent.name).toBe('container')
      expect(parent.params).toBe('category-gallery (max-width: 23.5rem)')
    }
  })

  it('keeps cards content-sized, with readable body type and label-fitting actions', () => {
    const geometry = declarations(rule(card, '.category-card--system')[0])
    expect(geometry['min-block-size']).toBe('12rem')
    expect(geometry.height).toBeUndefined()
    expect(geometry['aspect-ratio']).toBeUndefined()
    expect(declarations(rule(card, '.category-card-desc')[0])['font-size']).toBe('var(--font-size-sm)')
    expect(declarations(rule(card, '.category-card-name')[0])['font-size']).toBe('var(--font-size-md)')
    const action = declarations(rule(card, '.category-action-btn')[0])
    expect(action['min-height']).toBe('2.75rem')
    expect(action['white-space']).toBe('nowrap')
    expect(declarations(rule(card, '.category-card-footer')[0])['flex-wrap']).toBe('wrap')
  })

  it('keeps minimal visuals centered and makes illustrated art a full-area native target', () => {
    const visual = declarations(rule(card, '.category-card-visual')[0])
    expect(visual['block-size']).toBe('5rem')
    expect(visual['justify-content']).toBe('center')
    expect(visual['pointer-events']).toBe('none')
    const art = declarations(rule(card, '.category-card-art-strip')[0])
    expect(art['block-size']).toBe('100%')
    expect(art['inline-size']).toBe('100%')
    expect(art['pointer-events']).toBe('auto')
    const illustrated = declarations(rule(card, '.category-card--illustrated .category-card-main')[0])
    expect(illustrated['aspect-ratio']).toBe('1')
    expect(illustrated['grid-template-rows']).toBe('minmax(0, 9fr) minmax(2.25rem, 1fr)')
    expect(illustrated.padding).toBe('0')
    const imageFocus = declarations(rule(card, '.category-card-art-strip:focus-visible')[0])
    expect(imageFocus.outline).toContain('var(--color-primary)')
    expect(art.background).toBe('transparent')
    const name = declarations(rule(card, '.category-card-name')[0])
    expect(name['text-align']).toBe('center')
    expect(declarations(rule(card, '.category-card-desc')[0])['clip-path']).toBe('inset(50%)')
    expect(declarations(rule(card, '.category-card-count')[0])['font-size']).toBe('var(--font-size-sm)')
    expect(declarations(rule(card, '.category-action-enter')[0]).color).toBe('var(--text-secondary)')
  })

  it('keeps two columns at 380px available width and stacks compact footers without shrinking targets', () => {
    expect(declarations(rule(card, '.category-card')[0]).container).toBe('category-tile / inline-size')
    const footer = rule(card, '.category-card-footer')[1]
    expect(declarations(footer)['flex-direction']).toBe('column')
    expect(declarations(footer).gap).toBe('0')
    expect(footer.parent?.type).toBe('atrule')
    if (footer.parent?.type === 'atrule') expect(footer.parent.params).toBe('category-tile (max-width: 15rem)')
    expect(declarations(rule(card, '.category-card-visual')[1])['block-size']).toBe('3.5rem')
    expect(declarations(rule(card, '.category-action-btn')[0])['min-height']).toBe('2.75rem')
  })

  it('removes the nested context frame without touching context ownership', () => {
    const frame = declarations(rule('src/components/category/center/CategoryCenterWorkspace.vue', '.category-center-workspace__context.resource-context-panel')[0])
    expect(frame.border).toBe('0')
    expect(frame['box-shadow']).toBe('none')
    expect(frame.background).toBe('transparent')
    const overlayRules: Rule[] = []
    styles('src/components/category/center/CategoryCenterWorkspace.vue').walkRules(current => {
      if (current.selector.includes('.adaptive-workspace-shell__panel--overlay .resource-context-panel__header')) overlayRules.push(current)
    })
    expect(overlayRules).toHaveLength(1)
    const overlayHeader = declarations(overlayRules[0])
    expect(overlayHeader.display).toBe('none')
  })
})
