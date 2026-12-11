import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'
import CategoryCard from '../components/category/center/CategoryCard.vue'
import CategoryMoreMenu from '../components/category/center/CategoryMoreMenu.vue'
import { getIconDefinition, resolveIconKey } from '../utils/iconRegistry'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import type { CategoryRecord } from '../types/category'

const mounted: VueWrapper[] = []
afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount())
  __resetThemeAssetsForTest()
  document.body.innerHTML = ''
})

function css(path: string, selector: string) {
  const filename = resolve(process.cwd(), path)
  const { descriptor } = parse(readFileSync(filename, 'utf8'))
  const style = descriptor.styles[0]!
  const compiled = compileStyle({ filename, id: 'action-hierarchy', source: style.content })
  expect(compiled.errors).toEqual([])
  const rules: Rule[] = []
  postcss.parse(compiled.code).walkRules(rule => {
    if (rule.selectors.includes(selector)) rules.push(rule)
  })
  expect(rules.length).toBeGreaterThan(0)
  return Object.fromEntries(rules[0]!.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value]))
}

const category: CategoryRecord = {
  id: 'games', kind: 'system', displayName: '游戏', description: '收藏的游戏资源', icon: 'game',
  color: '', parentId: null, allowedResourceTypes: ['games'], sortOrder: 1, isHidden: false,
  version: 1, createdAt: 't', updatedAt: 't',
}

function mountCard() {
  const edit = vi.fn()
  const wrapper = mount(CategoryCard, {
    props: {
      category, count: 2, countLabel: '2 项资源', countTooltip: '真实资源数量', kindBadge: '系统',
      hiddenBadgeLabel: '已隐藏', enterLabel: '进入资源', menuMoreText: '更多', menuLabel: '分类操作',
      menuTriggerAria: '更多操作：游戏', actions: [{ id: 'edit', label: '编辑', iconKey: 'edit', onClick: edit }],
    },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, edit }
}

describe('category action hierarchy', () => {
  it.each(['Enter', ' '])('uses one native selection activation for %j without nested interactive roles', async key => {
    const { wrapper } = mountCard()
    const card = wrapper.get('article')
    const select = wrapper.get<HTMLButtonElement>('[data-testid="category-select-action"]')
    expect(card.attributes('role')).toBeUndefined()
    expect(card.attributes('tabindex')).toBeUndefined()
    expect(select.element.tagName).toBe('BUTTON')
    expect(select.attributes('type')).toBe('button')
    expect(select.attributes('aria-label')).toBe(category.displayName)
    expect(select.attributes('aria-pressed')).toBe('false')
    expect(select.find('button, [role="button"]').exists()).toBe(false)
    select.element.focus()
    expect(document.activeElement).toBe(select.element)
    await select.trigger('keydown', { key })
    await select.trigger('keyup', { key })
    // happy-dom does not synthesize trusted native keyboard clicks. Model the browser's
    // single activation separately; this also catches duplicate custom key handlers.
    expect(wrapper.emitted('select')).toBeUndefined()
    select.element.click()
    await flushPromises()
    expect(wrapper.emitted('select')).toHaveLength(1)
    expect(wrapper.emitted('enter')).toBeUndefined()
    await wrapper.setProps({ selected: true })
    expect(select.attributes('aria-pressed')).toBe('true')
    await wrapper.get('[data-testid="category-enter-action"]').trigger('click')
    expect(wrapper.emitted('enter')).toHaveLength(1)
    expect(wrapper.emitted('select')).toHaveLength(1)
    await wrapper.get('[data-testid="category-more-trigger"]').trigger('keydown', { key })
    await flushPromises()
    expect(wrapper.emitted('select')).toHaveLength(1)
    expect(wrapper.emitted('enter')).toHaveLength(1)
  })

  it('keeps compact category scopes in a shrinkable, scrollable row', () => {
    const path = 'src/pages/CategoryCenterView.vue'
    const source = readFileSync(resolve(process.cwd(), path), 'utf8')
    expect(source).toMatch(/<AppSegmentedControl\s+class="category-scope"[\s\S]*?size="sm"/)
    const group = css(path, '.category-scope')
    expect(group.flex).toBe('0 1 auto')
    expect(group['flex-wrap']).toBeUndefined()
    const segmented = 'src/components/common/AppSegmentedControl.vue'
    const sharedGroup = css(segmented, '.app-segmented')
    expect(sharedGroup['max-inline-size']).toBe('100%')
    expect(sharedGroup['min-inline-size']).toBe('0')
    expect(sharedGroup['overflow-x']).toBe('auto')
    expect(css(segmented, '.app-segmented__option')['white-space']).toBe('nowrap')
    expect(css(segmented, '.app-segmented--sm .app-segmented__option')['font-size'])
      .toBe('var(--font-size-compact, 13px)')
    expect(source).toMatch(/<AppButton type="primary" size="sm" variant="solid" icon="plus" @click="openCreateDialog">/)
  })

  it.each(['CategoryCard', 'CategoryRow', 'MyCategoryTreeRow'])('%s shares quiet explicit entry / menu hierarchy and 44px minimum action targets', name => {
    const path = `src/components/category/center/${name}.vue`
    const action = css(path, '.category-action-btn')
    expect(action['min-height']).toBe('2.75rem')
    expect(action['white-space']).toBe('nowrap')
    expect(action.border).toBe('1px solid transparent')
    expect(action['border-radius']).toBe('var(--radius-lg)')
    expect(css(path, '.category-action-enter').background).toBe('transparent')
    expect(css(path, '.category-action-btn:focus-visible').outline).toContain('var(--color-primary)')
    const source = readFileSync(resolve(process.cwd(), path), 'utf8')
    expect(source).toMatch(/<CategoryMoreMenu\s+icon-only/)
  })

  it('provides a trusted ellipsis icon and preserves the full accessible menu name', () => {
    const { wrapper } = mountCard()
    const menu = wrapper.get('[data-testid="category-more-trigger"]')
    expect(menu.attributes('aria-label')).toBe('更多操作：游戏')
    expect(menu.attributes('title')).toBe('更多操作：游戏')
    expect(menu.attributes('aria-haspopup')).toBe('menu')
    expect(menu.find('.category-more-trigger-label').exists()).toBe(false)
    expect(menu.get('svg').attributes('data-icon-key')).toBe('more')
    expect(menu.get('svg').attributes('aria-hidden')).toBe('true')
    expect(menu.findAll('circle')).toHaveLength(3)
    expect(resolveIconKey('icon:more')).toBe('more')
    expect(getIconDefinition('more').mode).toBe('fill')
    const action = wrapper.get('[data-testid="category-enter-action"]')
    expect(action.attributes('aria-label')).toBe('进入资源 游戏')
    expect(action.element.firstElementChild?.textContent).toBe('进入资源')
    expect(action.element.lastElementChild?.getAttribute('data-icon-key')).toBe('chevron-right')
  })

  it('keeps select, enter and repeated menu activation separate; Escape restores focus', async () => {
    const { wrapper, edit } = mountCard()
    await wrapper.get('.category-card').trigger('click')
    expect(wrapper.emitted('select')).toHaveLength(1)
    await wrapper.get('[data-testid="category-enter-action"]').trigger('click')
    expect(wrapper.emitted('enter')).toHaveLength(1)
    expect(wrapper.emitted('select')).toHaveLength(1)
    const trigger = wrapper.get('[data-testid="category-more-trigger"]')
    await trigger.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(trigger.attributes('aria-expanded')).toBe('true')
    document.querySelector('[role="menu"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger.element)
    await trigger.trigger('keydown', { key: ' ' })
    await flushPromises()
    ;(document.querySelector('[data-action-id="edit"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(edit).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(wrapper.emitted('select')).toHaveLength(1)
    expect(wrapper.emitted('enter')).toHaveLength(1)
  })

  it('retains labeled menu presentation for callers that do not request icon-only', () => {
    const wrapper = mount(CategoryMoreMenu, { props: {
      actions: [{ id: 'edit', label: '编辑', iconKey: null, onClick: vi.fn() }], moreText: '更多', menuLabel: '分类操作', triggerAriaLabel: '更多操作：自定义分类',
    } })
    mounted.push(wrapper)
    expect(wrapper.get('.category-more-trigger-label').text()).toBe('更多')
    expect(wrapper.get('svg').attributes('data-icon-key')).toBe('chevron-down')
  })
})
