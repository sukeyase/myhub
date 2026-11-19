import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { compileString } from 'sass'
import { parse as parseCss, type Rule } from 'postcss'
import { parse as parseSfc, compileStyle } from '@vue/compiler-sfc'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import RecentView from '../pages/RecentView.vue'
import i18n from '../locales'

const scope = 'data-v-recent-material'
const { descriptor } = parseSfc(readFileSync('src/pages/RecentView.vue', 'utf8'))
const local = parseCss(compileStyle({ source: descriptor.styles[0].content, filename: 'RecentView.vue', id: scope, scoped: true }).code)
const global = parseCss(compileString(readFileSync('src/styles/components/surface-material.scss', 'utf8')).css)
const rules: Rule[] = []
local.walkRules(rule => { rules.push(rule) })
global.walkRules(rule => { rules.push(rule) })
function matches(element: Element, property: string) {
  return rules.flatMap(rule => {
    if (rule.parent?.type === 'atrule') return []
    const selectors = rule.selectors.filter(selector => element.matches(selector))
    if (!selectors.length) return []
    return (rule.nodes ?? []).flatMap(node => node.type === 'decl' && node.prop === property
      ? [{ value: node.value, selectors }] : [])
  })
}
const attributes = ['data-theme', 'data-surface-material', 'data-background-source']
const originals = attributes.map(attribute => document.documentElement.getAttribute(attribute))
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
let wrapper: ReturnType<typeof mount> | undefined
let host: HTMLElement | undefined
afterEach(() => {
  wrapper?.unmount(); wrapper = undefined
  host?.remove(); host = undefined
  attributes.forEach((attribute, index) => {
    const original = originals[index]
    if (original === null) document.documentElement.removeAttribute(attribute)
    else document.documentElement.setAttribute(attribute, original)
  })
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})
async function render(theme: string, material: string, background: string) {
  const html = document.documentElement
  html.dataset.theme = theme; html.dataset.surfaceMaterial = material; html.dataset.backgroundSource = background
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {
    activityQuery: vi.fn(async () => ({ ok: true, data: [
      { id: 'a1', resourceId: 'r1', resourceType: 'novel', pageId: 'novels', action: 'view', occurredAt: '2026-10-16T12:00:00Z' },
    ] })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [{ id: 'r1', name: 'True recent item' }] })),
  } })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: RecentView }] })
  await router.push('/')
  host = document.createElement('div'); document.body.appendChild(host)
  wrapper = mount(RecentView, { attachTo: host, global: { plugins: [i18n, router] } })
  await flushPromises()
  wrapper.element.setAttribute(scope, '')
  wrapper.element.querySelectorAll('*').forEach(element => element.setAttribute(scope, ''))
  return wrapper
}

describe('Recent real cards join the existing material without material-owned sizing', () => {
  for (const theme of ['a', 'b', 'd']) {
    for (const material of ['ordinary', 'frosted']) {
      for (const background of ['theme', 'user', 'none']) {
        it(`${theme}/${material}/${background} keeps material local and leaves grid sizing unchanged`, async () => {
          const w = await render(theme, material, background)
          const card = w.get('.resource-card').element
          const cover = w.get('.resource-thumbnail').element
          const grid = w.get('.resources-grid').element
          const frosted = material === 'frosted'
          const cardBackgrounds = matches(card, 'background')
          if (frosted) {
            expect(cardBackgrounds.map(match => match.value)).toEqual(['var(--bg-card)', 'var(--surface-reading-background)'])
            // The global material selector has the root gate + recent/grid/card classes;
            // it outranks the scoped base (card class + one scope attribute), regardless of import order.
            expect(cardBackgrounds[1].selectors).toEqual([':root[data-surface-material=frosted] .recent-view .resources-grid > .resource-card'])
            expect(matches(card, 'backdrop-filter').map(match => match.value)).toEqual(['var(--surface-reading-filter)'])
            expect(matches(card, 'border')[0].value).toBe('1px solid var(--surface-border-color, var(--border-color))')
            expect(matches(cover, 'background').slice(-1)[0]?.value).toBe('transparent')
            expect(matches(cover, 'backdrop-filter').map(match => match.value)).toEqual(['none'])
          } else {
            expect(cardBackgrounds).toHaveLength(2)
            expect(cardBackgrounds[1].selectors[0]).toContain(`data-theme="${theme}"`)
            expect(cardBackgrounds[1].selectors[0]).toContain(':not([data-surface-material="frosted"])')
            expect(matches(card, 'backdrop-filter')).toEqual([])
            expect(matches(cover, 'background').map(match => match.value)).toEqual(['var(--bg-secondary)'])
          }
          const lane = matches(grid, 'max-inline-size')
          expect(lane).toEqual([])
          expect(matches(grid, 'backdrop-filter')).toEqual([])
          expect(matches(w.get('.recent-content').element, 'backdrop-filter')).toEqual([])
          expect(matches(w.get('.resource-info').element, 'backdrop-filter')).toEqual([])
          expect(w.get('button.resource-card').text()).toContain('True recent item')
        })
      }
    }
  }

  it('adapts preferred card widths to the actual grid without locking wide layouts to two columns', () => {
    const gridRules: Rule[] = []
    local.walkRules(rule => { if (rule.selector.includes('.resources-grid') && rule.nodes.some(n => n.type === 'decl' && n.prop === 'grid-template-columns')) gridRules.push(rule) })
    expect(gridRules).toHaveLength(1)
    const declaration = gridRules[0].nodes.find(n => n.type === 'decl' && n.prop === 'grid-template-columns')
    expect(declaration && 'value' in declaration ? declaration.value : '').toBe(
      'repeat(auto-fill, minmax(min(100%, var(--recent-card-min), max(11rem, calc((100% - var(--recent-grid-gap)) / 2))), 1fr))',
    )
    const columns = (width: number, preferred: number, gap: number) => {
      const minimum = Math.min(width, preferred, Math.max(176, (width - gap) / 2))
      return Math.floor((width + gap) / (minimum + gap))
    }
    // Exercise the column fitting formula across preferred widths and both tight and loose gaps.
    for (const preferred of [224, 240, 256]) {
      for (const gap of [8, 12, 16, 24]) {
        expect(columns(376, preferred, gap)).toBe(2)
        expect(columns(420, preferred, gap)).toBe(2)
        expect(columns(600, preferred, gap)).toBeGreaterThanOrEqual(2)
        expect(columns(900, preferred, gap)).toBeGreaterThanOrEqual(3)
        expect(columns(176 * 2 + gap - 1, preferred, gap)).toBe(1)
        expect(columns(176 * 2 + gap, preferred, gap)).toBe(2)
        expect(columns(175, preferred, gap)).toBe(1)
      }
    }
    // Below376, small gaps can still fit two readable cards rather than imposing
    // an arbitrary viewport breakpoint; 24px gaps correctly yield at375.
    expect(columns(375, 240, 16)).toBe(2)
    expect(columns(375, 240, 24)).toBe(1)
  })

  it('lays out a single entry as a bounded horizontal card with a square thumbnail', async () => {
    const w = await render('b', 'ordinary', 'none')
    const card = w.get('button.resource-card').element
    const thumbnail = w.get('.resource-thumbnail').element
    expect(matches(card, 'grid-template-columns').map(match => match.value)).toEqual(['auto minmax(0, 1fr)'])
    expect(matches(card, 'max-inline-size').map(match => match.value)).toEqual(['26rem'])
    expect(matches(thumbnail, 'inline-size').map(match => match.value)).toEqual(['3rem'])
    expect(matches(thumbnail, 'block-size').map(match => match.value)).toEqual(['3rem'])
  })

  it('leaves Recent grid sizing with its component and leaves real images untouched', () => {
    const materialSizingRules: Rule[] = []
    global.walkRules(rule => { if (rule.selector.includes('.recent-view .resources-grid') && rule.nodes.some(n => n.type === 'decl' && n.prop === 'max-inline-size')) materialSizingRules.push(rule) })
    expect(materialSizingRules).toEqual([])
    const paintedImageRules: Rule[] = []
    global.walkRules(rule => { if (rule.selector.includes('.recent-view') && /\bimg\b/.test(rule.selector)) paintedImageRules.push(rule) })
    expect(paintedImageRules).toEqual([])
  })
})
