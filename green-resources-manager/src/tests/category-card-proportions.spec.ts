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
  it('uses actual gallery width for adaptive columns with a narrow single-column fallback', () => {
    expect(declarations(rule(page, '.category-section--system')[0]).container).toBe('category-gallery / inline-size')
    const galleries = rule(page, '.category-system-gallery')
    expect(declarations(galleries[0])['grid-template-columns']).toBe('repeat(auto-fill, minmax(min(16rem, calc((100% - var(--spacing-md)) / 2)), 1fr))')
    expect(declarations(galleries[0])['grid-auto-rows']).toBe('max-content')
    expect(declarations(galleries[1])['grid-template-columns']).toBe('minmax(0, 1fr)')
    const parent = galleries[1].parent
    expect(parent?.type).toBe('atrule')
    if (parent?.type === 'atrule') {
      expect(parent.name).toBe('container')
      expect(parent.params).toBe('category-gallery (max-width: 23.5rem)')
    }
  })

  it.each([
    // Available gallery width, root font pixels, density gap, expected tracks.
    [360, 16, 12, 1], [380, 16, 12, 2], [512, 16, 12, 2],
    [780, 16, 12, 2], [792, 16, 12, 3], [1060, 16, 12, 4],
    [1340, 16, 12, 5], [1600, 16, 12, 6],
    [380, 16, 16, 2], [800, 16, 16, 3],
    [460, 20, 12, 1], [480, 20, 12, 2], [984, 20, 12, 3],
  ])('auto-fill sizing at %ipx / %ipx root / %ipx gap yields %i columns', (width, rootFont, gap, expected) => {
    // Derive the size inputs from production CSS so stale fixed-two-column
    // rules cannot pass this arithmetic contract. Native QA checks rendering.
    const gallery = rule(page, '.category-system-gallery')
    const template = declarations(gallery[0])['grid-template-columns']
    const target = /^repeat\(auto-fill, minmax\(min\((\d+)rem, calc\(\(100% - var\(--spacing-md\)\) \/ 2\)\), 1fr\)\)$/.exec(template)
    expect(target).not.toBeNull()
    const fallback = gallery[1].parent
    expect(fallback?.type).toBe('atrule')
    const breakpoint = fallback?.type === 'atrule' ? /max-width: ([\d.]+)rem/.exec(fallback.params) : null
    expect(breakpoint).not.toBeNull()
    const minTrack = Math.min(Number(target![1]) * rootFont, (width - gap) / 2)
    const tracks = width <= Number(breakpoint![1]) * rootFont ? 1 : Math.floor((width + gap) / (minTrack + gap))
    expect(tracks).toBe(expected)
    expect((width - (tracks - 1) * gap) / tracks).toBeGreaterThan(0)
  })

  it('keeps drag handles separate and usable without changing image/card proportions', () => {
    const tile = declarations(rule(page, '.system-category-tile')[0])
    expect(tile.position).toBe('relative')
    expect(tile.display).toBe('flex')
    expect(tile['min-inline-size']).toBe('0')
    const handle = declarations(rule(page, '.system-category-drag-handle')[0])
    expect(handle.position).toBe('absolute')
    expect(handle['min-inline-size']).toBe('2.75rem')
    expect(handle['min-block-size']).toBe('2.75rem')
    expect(handle['inset-inline-start']).toBe('0.25rem')
    expect(handle.cursor).toBe('grab')
    expect(handle.background).toBe('transparent')
    expect(declarations(rule(page, '.system-category-drag-handle:hover:not(:disabled)')[0]).background).toBe('var(--color-primary-soft)')
    expect(declarations(rule(page, '.system-category-drag-handle:focus-visible')[0]).outline).toContain('var(--color-primary)')
    const markers: Rule[] = []
    styles(page).walkRules(current => {
      if (current.selector.includes('.system-category-tile.is-drop-before::before') && current.selector.includes('.system-category-tile.is-drop-after::after')) markers.push(current)
    })
    expect(markers).toHaveLength(1)
    expect(declarations(markers[0])['pointer-events']).toBe('none')
  })

  it('keeps cards content-sized, with readable body type and label-fitting actions', () => {
    const geometry = declarations(rule(card, '.category-card--system')[0])
    expect(geometry['min-block-size']).toBe('12rem')
    expect(geometry.height).toBeUndefined()
    expect(geometry['aspect-ratio']).toBeUndefined()
    expect(declarations(rule(card, '.category-card-desc')[0])['font-size']).toBe('var(--font-size-sm)')
    expect(declarations(rule(card, '.category-card-name')[0])['font-size']).toBe('var(--font-size-card-title)')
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
