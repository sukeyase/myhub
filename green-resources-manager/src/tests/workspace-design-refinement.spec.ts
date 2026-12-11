import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'
import CategoryCenterWorkspace from '../components/category/center/CategoryCenterWorkspace.vue'

const shellPath = 'src/styles/components/adaptive-workspace-shell.scss'
const libraryPath = 'src/styles/components/library-shell.scss'
const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  document.body.innerHTML = ''
})
const cache = new Map<string, postcss.Root>()
function rules(path: string): postcss.Root {
  const cached = cache.get(path)
  if (cached) return cached
  const filename = resolve(process.cwd(), path)
  const source = readFileSync(filename, 'utf8')
  const style = path.endsWith('.vue') ? parse(source, { filename }).descriptor.styles[0]! : null
  const compiled = compileStyle({ filename, id: 'workspace-design', source: style?.content ?? source,
    preprocessLang: style?.lang === 'scss' || path.endsWith('.scss') ? 'scss' : undefined })
  expect(compiled.errors).toEqual([])
  const root = postcss.parse(compiled.code)
  cache.set(path, root)
  return root
}
function css(path: string, selector: string): Record<string, string> {
  const matches: Rule[] = []
  rules(path).walkRules(rule => {
    if (rule.parent?.type === 'root' && rule.selectors.includes(selector)) matches.push(rule)
  })
  expect(matches.length, selector).toBeGreaterThan(0)
  // Same-selector declarations follow normal source-order CSS cascading.
  return Object.fromEntries(matches.flatMap(rule => rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value])))
}

describe('continuous category/resource workspace composition', () => {
  it.each(['generic-resource-workspace', 'category-center-workspace__shell'])('%s removes duplicate content frames without changing default shell consumers', consumer => {
    const root = css(shellPath, `.adaptive-workspace-shell.${consumer}`)
    expect(root.border).toBe('0')
    expect(root['border-radius']).toBe('0')
    expect(root['box-shadow']).toBe('none')
    expect(root.background).toBe('transparent')
    expect(root['--workspace-gap']).toBe('0')
    expect(css(shellPath, '.adaptive-workspace-shell').border).toContain('1px solid')
    expect(css(shellPath, '.adaptive-workspace-shell')['box-shadow']).toBe('var(--shadow-md)')
  })

  it('sizes panel toggles and right close controls for fine and coarse pointers', () => {
    const rightClose = '.adaptive-workspace-shell--overlay-close-rail .adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close'
    const dockedClose = '.grv-right-context-close'
    const resourcePath = 'src/components/myhub-resource-view/MyhubResourceView.scss'
    for (const [path, selector] of [
      [shellPath, '.adaptive-workspace-shell__toggle'],
      [shellPath, rightClose],
      [resourcePath, dockedClose],
    ] as const) {
      expect(css(path, selector)).toMatchObject({
        width: '36px',
        height: '36px',
        'border-radius': '8px',
      })
      const coarseSizes: string[] = []
      rules(path).walkRules(selector, rule => {
        if (rule.parent?.type === 'atrule' && rule.parent.params === '(pointer: coarse)') {
          rule.walkDecls(/^(width|height)$/, declaration => {
            coarseSizes.push(declaration.value)
          })
        }
      })
      expect(coarseSizes).toEqual(['44px', '44px'])
    }
  })

  it('category header has no phantom left control track and shares its horizontal guide with the cards', () => {
    const header = css(shellPath, '.adaptive-workspace-shell.category-center-workspace__shell .adaptive-workspace-shell__header')
    expect(header['grid-template-columns']).toBeUndefined()
    const sharedHeader = css(shellPath, '.adaptive-workspace-shell__header')
    expect(sharedHeader['grid-template-columns']).toBe('minmax(0, 1fr) auto')
    expect(css(shellPath, '.adaptive-workspace-shell__toggle-group').gap).toBe('4px')
    const main = css(shellPath, '.adaptive-workspace-shell.category-center-workspace__shell .adaptive-workspace-shell__main')
    expect(main.padding).toBe('var(--spacing-lg) var(--workspace-gutter)')
  })

  it.each(['generic-resource-workspace', 'category-center-workspace__shell'])('%s gives docked inspector a separator and an opaque elevated overlay', consumer => {
    const docked = css(shellPath, `.adaptive-workspace-shell.${consumer} .adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay)`)
    expect(docked['border-inline-start']).toBe('1px solid var(--workspace-glass-border)')
    const overlay = css(shellPath, `.adaptive-workspace-shell.${consumer} .adaptive-workspace-shell__panel--overlay`)
    expect(overlay.background).toBe('var(--bg-card)')
    expect(overlay['box-shadow']).toBe('var(--shadow-lg)')
    expect(overlay['border-radius']).toBe('var(--radius-xl)')
  })

  it('keeps blur off content surfaces and provides solid control-chrome fallback', () => {
    for (const selector of ['.generic-resource-workspace .library-page-frame', '.generic-resource-workspace .resource-library-folder-tree', '.generic-resource-workspace .resource-context-panel']) {
      const rule = css(libraryPath, selector)
      expect(rule.border).toBe('0')
      expect(rule.background).toBe('transparent')
      expect(rule['box-shadow']).toBe('none')
      expect(rule['backdrop-filter']).toBe('none')
    }
    const fallback: string[] = []
    rules(shellPath).walkAtRules('supports', rule => {
      if (rule.params === 'not (backdrop-filter: blur(0.75rem))') fallback.push(rule.toString())
    })
    expect(fallback).toHaveLength(1)
    expect(fallback[0]).toContain('background: var(--bg-card)')
  })

  it('uses one resource grid inset rather than nested content padding and frames', () => {
    const content = css(libraryPath, '.generic-resource-workspace .resource-content')
    expect(content.padding).toBe('0')
    expect(content.border).toBe('0')
    expect(content.background).toBe('transparent')
    const controls = css('src/components/Toolbar.vue', '.grm-desktop-toolbar')
    expect(controls.padding).toBe('0 var(--page-gutter-x, 20px) var(--page-toolbar-gap, 8px)')
    rules(libraryPath).walkRules('.generic-resource-workspace .grm-desktop-toolbar', rule => {
      expect(rule.nodes.some(node => node.type === 'decl' && node.prop.startsWith('padding'))).toBe(false)
    })
    expect(css(libraryPath, '.generic-resource-workspace .fun-pagination').display).toBe('flex')
    expect(css(libraryPath, '.generic-resource-workspace .fun-pagination').border).toBe('0')
  })

  it('makes category inspector sections content and separators instead of stacked cards', () => {
    const path = 'src/components/category/center/CategoryContextContent.vue'
    expect(css(path, '.category-context-summary').border).toBe('0')
    const section = css(path, '.category-context-section')
    expect(section.border).toBe('0')
    expect(section['border-top']).toBe('1px solid var(--border-color)')
    expect(section.background).toBe('transparent')
    expect(css(path, '.category-context-section__title')['font-size']).toBe('var(--font-size-base)')
    expect(css(path, '.category-context-rep-card--selected')['border-color']).toBe('var(--color-primary)')
  })

  it('renders one inspector header close, no empty footer, and keeps the original close intent', async () => {
    const wrapper = mount(CategoryCenterWorkspace, { props: {
      rightOpen: true, rightLabel: '分类详情', rightTitle: '分类详情', rightGuide: '选择分类查看详情',
      rightCloseLabel: '关闭分类详情', toolbarLabel: '分类工具',
    }, slots: { header: '<h1>分类中心</h1>', main: '<div>真实分类列表</div>' }, attachTo: document.body })
    wrappers.push(wrapper)
    const close = wrapper.get('[data-testid="category-workspace-right-close"]')
    expect(close.element.closest('.resource-context-panel__header')).not.toBeNull()
    expect(wrapper.find('.resource-context-panel__footer').exists()).toBe(false)
    expect(wrapper.findAll('.adaptive-workspace-shell__toggle--left')).toHaveLength(0)
    await close.trigger('click')
    expect(wrapper.emitted('close')).toEqual([[]])
    expect(wrapper.emitted('update:rightOpen')).toBeUndefined()
    expect(wrapper.get('[data-testid="category-workspace-right-guide"]').text()).toBe('选择分类查看详情')
  })
})
