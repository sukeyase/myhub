import { readFileSync } from 'node:fs'
import { parse } from 'vue/compiler-sfc'
import { parse as parseCss, type Rule } from 'postcss'
import { mount } from '@vue/test-utils'
import { h } from 'vue'
import { describe, expect, it } from 'vitest'
import Toolbar from '../components/Toolbar.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import ResourceViewOptions from '../components/resource-library/ResourceViewOptions.vue'

const source = (file: string) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const component = (file: string) => parse(source(file), { filename: file }).descriptor
const stylesheet = (file: string) => parseCss(component(file).styles.map(style => style.content).join('\n'))

function rule(css: ReturnType<typeof parseCss>, selector: string, media?: string) {
  let result: Rule | undefined
  css.walkRules(selector, candidate => {
    const parent = candidate.parent
    if (media ? parent?.type === 'atrule' && parent.name === 'media' && parent.params === media
      : parent?.type === 'root') {
      result = candidate
    }
  })
  expect(result, selector).toBeDefined()
  return result!
}

function declarations(cssRule: Rule) {
  return Object.fromEntries(cssRule.nodes.flatMap(node => node.type === 'decl' ? [[node.prop, node.value]] : []))
}

const items = [
  { type: 'button', action: 'add-item', label: 'Add resource', buttonType: 'primary' },
  { type: 'button', action: 'showBatchImportDialog', label: 'Batch import', buttonType: 'primary' },
  { type: 'search', placeholder: 'Search resources' },
  { type: 'multi-select' },
  { type: 'layout' },
  { type: 'sort' },
]

describe('toolbar and first-level page geometry', () => {
  it.each(['videos', 'images'])('renders a single solid action and compact controls for %s', page => {
    const wrapper = mount(Toolbar, {
      props: { items },
      slots: {
        secondary: () => h(ResourceViewOptions, {
          modelValue: 'masonry',
          coverFit: page === 'images' ? 'cover' : undefined,
        }),
      },
    })
    try {
      const primary = wrapper.get('.grm-desktop-toolbar__group--primary')
      expect(primary.findAll('.fun-button').map(button => button.text())).toEqual(['Add resource', 'Batch import'])
      expect(primary.get('.fun-button--solid').text()).toBe('Add resource')
      expect(primary.get('.fun-button--soft').text()).toBe('Batch import')
      expect(wrapper.findAll('.fun-button--solid')).toHaveLength(1)
      const controls = [
        ['.fun-button', 'fun-button--sm', 3],
        ['.app-search-field', 'app-search-field--sm', 1],
        ['.fun-select', 'fun-select--sm', 1],
        ['.app-segmented', 'app-segmented--sm', page === 'images' ? 2 : 1],
      ] as const
      for (const [selector, sizeClass, count] of controls) {
        const matches = wrapper.findAll(selector)
        expect(matches).toHaveLength(count)
        matches.forEach(control => expect(control.classes()).toContain(sizeClass))
      }
      expect(wrapper.find('.fun-button--pill, .app-segmented--pill').exists()).toBe(false)
      const right = wrapper.get('.grm-desktop-toolbar__group--secondary')
      const groups = ['fun-button', 'layout-control', 'fun-select', 'resource-view-options']
      const order = Array.from(right.element.children).flatMap(element =>
        groups.filter(group => element.classList.contains(group)))
      expect(order).toEqual(groups)
      expect(right.find('[data-testid="resource-view-masonry"]').exists()).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps toolbar regions and view options unwrapped at desktop widths', () => {
    const css = stylesheet('components/Toolbar.vue')
    const grid = '.grm-desktop-toolbar__grid'
    expect(declarations(rule(css, grid))).toMatchObject({
      display: 'flex',
      'align-items': 'center',
      'flex-wrap': 'nowrap',
    })
    expect(declarations(rule(css, '.grm-desktop-toolbar__group'))['flex-wrap']).toBe('nowrap')
    const wrapConditions: string[][] = []
    css.walkRules(grid, candidate => {
      if (declarations(candidate)['flex-wrap'] !== 'wrap') return
      const media: string[] = []
      for (let ancestor: Rule['parent'] | NonNullable<Rule['parent']>['parent'] = candidate.parent; ancestor; ancestor = ancestor.parent) {
        if (ancestor.type === 'atrule' && ancestor.name === 'media') media.push(ancestor.params)
      }
      wrapConditions.push(media)
    })
    expect(wrapConditions).toEqual([['(width < 960px)']])
    const options = stylesheet('components/resource-library/ResourceViewOptions.vue')
    expect(declarations(rule(options, '.resource-view-options'))['flex-wrap']).toBe('nowrap')
  })

  it('declares the compact select geometry and its coarse-pointer height', () => {
    const css = stylesheet('components/common/AppSelect.vue')
    expect(declarations(rule(css, '.fun-select--sm'))).toMatchObject({
      height: '32px',
      'min-height': '32px',
      'padding-inline': '10px',
      'font-size': 'var(--font-size-compact, 13px)',
      'border-radius': '8px',
    })
    expect(declarations(rule(css, '.fun-select--sm', '(pointer: coarse)')).height).toBe('44px')
  })

  it('declares the shared small geometry on buttons, segments, search and scope', () => {
    const compactFont = 'var(--font-size-compact, 13px)'
    const button = stylesheet('components/common/AppButton.vue')
    const buttonRules: Rule[] = []
    button.walkRules('&--sm', candidate => { buttonRules.push(candidate) })
    const buttonSmall = buttonRules.find(candidate => candidate.parent?.type === 'rule' &&
      candidate.parent.selector === '.fun-button')
    expect(buttonSmall).toBeDefined()
    expect(declarations(buttonSmall!)).toMatchObject({
      '--button-height': '32px',
      '--button-radius': '8px',
      '--button-font-size': compactFont,
    })
    const segment = stylesheet('components/common/AppSegmentedControl.vue')
    expect(declarations(rule(segment, '.app-segmented--sm'))).toMatchObject({
      height: '32px',
      'border-radius': '8px',
      '--segment-height': '26px',
    })
    expect(declarations(rule(segment, '.app-segmented--sm .app-segmented__option'))).toMatchObject({
      'font-size': compactFont,
      'border-radius': '6px',
    })
    const search = stylesheet('components/common/AppSearchField.vue')
    expect(declarations(rule(search, '.app-search-field--sm'))).toMatchObject({
      '--app-search-field-control-size': '32px',
      'border-radius': '8px',
    })
    expect(declarations(rule(search, '.app-search-field--sm .app-search-field__input'))['font-size']).toBe(compactFont)
    expect(component('components/resource-library/TypeCapsuleBar.vue').template?.content)
      .toMatch(/<AppSelect\b[^>]*\bsize="sm"/)
  })

  it('shares the page heading geometry and gutters between resource and management pages', () => {
    const tokens = parseCss(source('styles/base/tokens.css'))
    expect(declarations(rule(tokens, ':root'))).toMatchObject({
      '--page-gutter-x': '20px',
      '--page-header-padding-top': '16px',
      '--page-header-padding-bottom': '12px',
      '--page-toolbar-gap': '8px',
    })
    const pages = ['CollectionsView', 'DossierCenterView', 'CategoryCenterView',
      'CategoryResourceView', 'FavoritesView', 'SearchView', 'RecentView']
    for (const page of pages) {
      const file = 'pages/' + page + '.vue'
      expect(component(file).template?.content, page).toMatch(/<AppPageHeader\s+layout="page"/)
      let gutter = false
      stylesheet(file).walkDecls('padding-inline', declaration => {
        gutter ||= declaration.value.includes('var(--page-gutter-x')
      })
      expect(gutter, page).toBe(true)
    }
    expect(component('components/MyhubResourceView.vue').template?.content).toMatch(/<AppPageHeader\s+layout="page"/)
    const resourceCss = source('components/myhub-resource-view/MyhubResourceView.scss')
    expect(resourceCss).toMatch(/\.generic-resource-workspace\s+:deep\(\.adaptive-workspace-shell__header\)\s*\{[^}]*padding:\s*0 var\(--page-gutter-x(?:,\s*20px)?\)/)
    const header = mount(AppPageHeader, { props: { title: 'Library', layout: 'page' } })
    try {
      expect(header.get('header.app-page-header--page h1').text()).toBe('Library')
    } finally {
      header.unmount()
    }
  })
})
