import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle } from '@vue/compiler-sfc'
import { parse as parseCss } from 'postcss'
import { nextTick } from 'vue'
import AppIcon from '../../components/common/AppIcon.vue'
import CategoryCard from '../../components/category/center/CategoryCard.vue'
import CategoryRow from '../../components/category/center/CategoryRow.vue'
import MyCategoryTreeRow from '../../components/category/center/MyCategoryTreeRow.vue'
import type { CategoryRecord } from '../../types/category'
import { countActiveMenus, findTeleportedMenu, requireTeleportedMenu } from '../helpers/category-more-menu-teleport'

const ROOT = process.cwd()
const CARD_PATH = 'src/components/category/center/CategoryCard.vue'
const ROW_PATH = 'src/components/category/center/CategoryRow.vue'
const TREE_PATH = 'src/components/category/center/MyCategoryTreeRow.vue'
const MORE_PATH = 'src/components/category/center/CategoryMoreMenu.vue'
const CENTER_PATH = 'src/pages/CategoryCenterView.vue'

function source(relativePath: string): string {
  return readFileSync(resolve(ROOT, relativePath), 'utf8')
}

function scopedCss(relativePath: string): string {
  const match = source(relativePath).match(/<style scoped>([\s\S]*?)<\/style>/)
  const css = match?.[1]
  if (css === undefined) throw new Error(`Missing scoped style block in ${relativePath}`)
  return css
}

function compileScopedCss(relativePath: string, scopeName: string) {
  const filename = resolve(ROOT, relativePath)
  const scopeId = `data-v-category-entry-${scopeName}`
  const css = scopedCss(relativePath)
  const compiled = compileStyle({ filename, id: scopeId, source: css, scoped: true })
  if (compiled.errors.length > 0) {
    throw new Error(`Scoped CSS compile failed for ${relativePath}: ${String(compiled.errors[0])}`)
  }
  return {
    css,
    compiledRoot: parseCss(compiled.code, { from: filename }),
    scopeSelector: `[${scopeId}]`,
  }
}

function cssDeclarations(css: string, selector: string, rootOnly = false): Record<string, string> {
  const declarations: Record<string, string> = {}
  parseCss(css).walkRules((rule) => {
    if (!rule.selectors.includes(selector) || (rootOnly && rule.parent?.type !== 'root')) return
    rule.walkDecls((declaration) => {
      declarations[declaration.prop] = declaration.value
    })
  })
  return declarations
}

function category(overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id: 'custom-1234567890-deadbeef',
    kind: 'custom',
    displayName: '保留的分类',
    icon: 'novel',
    color: '',
    description: '',
    allowedResourceTypes: [],
    parentId: null,
    sortOrder: 1,
    isHidden: false,
    version: 1,
    createdAt: 'fixture-created',
    updatedAt: 'fixture-updated',
    ...overrides,
  }
}

function cardProps(record: CategoryRecord, count: number | null, countLabel: string) {
  return {
    category: record,
    count,
    countLabel,
    countTooltip: '真实资源数量',
    kindBadge: record.kind === 'system' ? '系统' : '自定义',
    hiddenBadgeLabel: '隐藏',
    enterLabel: '进入资源',
    actions: [],
    menuMoreText: '更多',
    menuLabel: '分类操作',
    menuTriggerAria: `更多操作：${record.displayName}`,
  }
}

function treeProps(record: CategoryRecord) {
  return {
    record,
    depth: 0,
    hasChildren: false,
    expanded: false,
    count: null,
    capsules: [],
    hiddenCount: 0,
    countLabel: '数量未知',
    countTooltip: '真实资源数量',
    kindBadge: '自定义',
    hiddenBadgeLabel: '隐藏',
    enterLabel: '进入资源',
    childChipsLabel: '子分类',
    overflowTitle: '还有更多子分类',
    expandAria: '展开分类',
    collapseAria: '收起分类',
    viewAllLabel: '查看全部',
    menuMoreText: '更多',
    menuLabel: '分类操作',
    menuTriggerAria: `更多操作：${record.displayName}`,
    dragGripAria: `移动分类：${record.displayName}`,
    actions: [],
    dragging: false,
    activeDropZone: null,
    dropValid: false,
  }
}

describe('分类入口表现批次', () => {
  it('system card 保留长文本、隐藏徽标与真实零值，并隔离 select 和 enter', async () => {
    const name = '小说收藏'.repeat(18)
    const description = '保留完整说明文字与自然换行。'.repeat(10)
    const record = category({
      id: 'novels',
      kind: 'system',
      displayName: name,
      description,
      isHidden: true,
      parentId: null,
    })
    const onSelect = vi.fn()
    const onEnter = vi.fn()
    const wrapper = mount(CategoryCard, {
      props: {
        ...cardProps(record, 0, '0 项资源'),
        onSelect,
        onEnter,
      },
    })

    try {
      const root = wrapper.find('.category-card--system')
      expect(wrapper.find('.category-card-name').text()).toBe(name)
      expect(wrapper.find('.category-card-desc').text()).toBe(description)
      expect(wrapper.get('[data-testid="category-select-action"]').attributes('aria-description')).toBe(description)
      expect(wrapper.find('.category-card-badge--hidden').text()).toBe('隐藏')
      expect(wrapper.find('.category-card-count').text()).toBe('0 项资源')
      expect(wrapper.find('.category-card-count').attributes('data-count-unknown')).toBe('false')

      await root.trigger('click')
      await wrapper.find('[data-testid="category-enter-action"]').trigger('click')
      expect(onSelect).toHaveBeenCalledTimes(1)
      expect(onEnter).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('自定义命中行保留完整说明与 parentPath，未知数值不投影成零', async () => {
    const name = '无空格长标题'.repeat(16)
    const description = '这段说明完整展示，并允许在窄栏自然换行。'.repeat(8)
    const parentPath = `根分类 / ${'父分类路径'.repeat(14)}`
    const record = category({ displayName: name, description, isHidden: true })
    const onEnter = vi.fn()
    const wrapper = mount(CategoryRow, {
      props: {
        ...cardProps(record, null, '数量未知'),
        parentPath,
        onEnter,
      },
    })

    try {
      expect(wrapper.find('.category-card-name').text()).toBe(name)
      expect(wrapper.find('.category-card-desc').text()).toBe(description)
      expect(wrapper.find('[data-testid="category-parent-path"]').text()).toBe(parentPath)
      expect(wrapper.find('.category-card-count').text()).toBe('数量未知')
      expect(wrapper.find('.category-card-count').attributes('data-count-unknown')).toBe('true')
      expect(wrapper.find('.category-card-badge--hidden').text()).toBe('隐藏')

      await wrapper.find('.category-card--custom').trigger('click')
      expect(onEnter).toHaveBeenCalledTimes(1)
      await wrapper.find('[data-testid="category-enter-action"]').trigger('click')
      expect(onEnter).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  })

  it('tree body、子分类入口与叶节点继续使用既有公开事件边界', async () => {
    const parent = category({ displayName: '树根分类', isHidden: true })
    const child = category({
      id: 'custom-1234567891-beef1234',
      displayName: '真实子分类',
      parentId: parent.id,
    })
    const onSelect = vi.fn()
    const onToggle = vi.fn()
    const onEnter = vi.fn()
    const onEnterChild = vi.fn<(record: CategoryRecord) => void>()
    const parentRow = mount(MyCategoryTreeRow, {
      props: {
        ...treeProps(parent),
        hasChildren: true,
        capsules: [child],
        onSelect,
        onToggle,
        onEnter,
        onEnterChild,
      },
    })

    try {
      expect(parentRow.find('.category-card-count').attributes('data-count-unknown')).toBe('true')
      expect(parentRow.find('.category-card-badge--hidden').text()).toBe('隐藏')
      await parentRow.find('.category-tree-row').trigger('click')
      expect(onSelect).toHaveBeenCalledTimes(1)
      expect(onToggle).toHaveBeenCalledTimes(1)

      await parentRow.find('[data-testid="category-tree-chip"]').trigger('click')
      expect(onEnterChild).toHaveBeenCalledTimes(1)
      expect(onEnterChild).toHaveBeenCalledWith(child)
      expect(onSelect).toHaveBeenCalledTimes(1)
      expect(onToggle).toHaveBeenCalledTimes(1)

      await parentRow.find('[data-testid="category-enter-action"]').trigger('click')
      expect(onEnter).toHaveBeenCalledTimes(1)
      expect(onSelect).toHaveBeenCalledTimes(1)
    } finally {
      parentRow.unmount()
    }

    const onLeafSelect = vi.fn()
    const onLeafToggle = vi.fn()
    const leafRow = mount(MyCategoryTreeRow, {
      props: {
        ...treeProps(category({ displayName: '叶分类' })),
        onSelect: onLeafSelect,
        onToggle: onLeafToggle,
      },
    })

    try {
      await leafRow.find('.category-tree-row').trigger('click')
      expect(onLeafSelect).toHaveBeenCalledTimes(1)
      expect(onLeafToggle).not.toHaveBeenCalled()
    } finally {
      leafRow.unmount()
    }
  })

  it('分类卡片使用独立52/24简约图标，树保留共享图标，自定义符号保持语义', async () => {
    const mounted: Array<{ unmount: () => void }> = []
    try {
      const system = mount(CategoryCard, {
        props: cardProps(category({ id: 'games', icon: 'game', kind: 'system', parentId: null }), 3, '3 项资源'),
      })
      mounted.push(system)
      const custom = mount(CategoryRow, {
        props: cardProps(category(), null, '数量未知'),
      })
      mounted.push(custom)
      const tree = mount(MyCategoryTreeRow, {
        props: treeProps(category({ id: 'custom-1234567891-beef1234' })),
      })
      mounted.push(tree)
      for (const [wrapper, size] of [[system, 52], [custom, 24]] as const) {
        const icon = wrapper.get('svg.category-glyph')
        expect(icon.attributes('width')).toBe(String(size))
        expect(icon.attributes('stroke')).toBe('currentColor')
        expect(icon.attributes('aria-hidden')).toBe('true')
        expect(wrapper.find('img').exists()).toBe(false)
      }
      // The unchanged tree retains the shared themed geometry owner.
      const treeIcon = tree.get('.adaptive-theme-icon')
      expect(treeIcon.attributes('data-logical-size')).toBe('24')
      expect(treeIcon.get('svg').attributes('data-category-variant')).toBe('standard')
      expect(treeIcon.findComponent(AppIcon).props('decorative')).toBe(true)
      await custom.setProps({ category: category({ icon: 'folder' }) })
      expect(custom.get('svg.category-glyph').attributes('data-icon-key')).toBe('folder')
      await custom.setProps({ category: category({ icon: 'star-outline' }) })
      expect(custom.find('img').exists()).toBe(false)
      expect(custom.get('svg.app-icon').attributes('data-icon-key')).toBe('star-outline')
      expect(custom.get('svg.app-icon').attributes('aria-hidden')).toBe('true')

    } finally {
      for (const wrapper of mounted.reverse()) wrapper.unmount()
    }
  })

  it('真实 Teleport 菜单支持 Escape、隔离卡片事件，并在所属组件卸载时清理节点和监听', async () => {
    const baselineMenus = countActiveMenus()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const menuAction = vi.fn()
    const onSelect = vi.fn()
    const onEnter = vi.fn()
    let cleanupWrapper: (() => void) | null = null
    let unmounted = false

    try {
      const wrapper = mount(CategoryCard, {
        props: {
          ...cardProps(category({ id: 'games', kind: 'system', parentId: null }), 1, '1 项资源'),
          actions: [{ id: 'inspect', label: '查看', iconKey: null, onClick: menuAction }],
          onSelect,
          onEnter,
        },
        attachTo: host,
      })
      cleanupWrapper = () => wrapper.unmount()
      const documentAdds = vi.spyOn(document, 'addEventListener')
      const documentRemoves = vi.spyOn(document, 'removeEventListener')
      const windowAdds = vi.spyOn(window, 'addEventListener')
      const windowRemoves = vi.spyOn(window, 'removeEventListener')
      const trigger = wrapper.find('[data-testid="category-more-trigger"]')
      await trigger.trigger('click')
      await flushPromises()
      expect(countActiveMenus()).toBe(baselineMenus + 1)
      expect(requireTeleportedMenu().element.parentElement).toBe(document.body)

      await requireTeleportedMenu().find('[data-action-id="inspect"]').trigger('click')
      await flushPromises()
      expect(menuAction).toHaveBeenCalledTimes(1)
      expect(onSelect).not.toHaveBeenCalled()
      expect(onEnter).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(trigger.element)
      expect(findTeleportedMenu()).toBeNull()

      await trigger.trigger('click')
      await flushPromises()
      await requireTeleportedMenu().trigger('keydown', { key: 'Escape' })
      await nextTick()
      expect(document.activeElement).toBe(trigger.element)
      expect(findTeleportedMenu()).toBeNull()

      await trigger.trigger('click')
      await flushPromises()
      expect(countActiveMenus()).toBe(baselineMenus + 1)
      wrapper.unmount()
      unmounted = true
      await nextTick()
      expect(countActiveMenus()).toBe(baselineMenus)

      const ownedPointerAdds = documentAdds.mock.calls.filter(([type]) => type === 'pointerdown')
      expect(ownedPointerAdds).toHaveLength(3)
      for (const [type, listener] of ownedPointerAdds) {
        expect(documentRemoves.mock.calls.some(([removedType, removedListener]) => (
          removedType === type && removedListener === listener
        ))).toBe(true)
      }

      const ownedViewportAdds = windowAdds.mock.calls.filter(([type]) => type === 'resize' || type === 'scroll')
      expect(ownedViewportAdds).toHaveLength(6)
      expect(windowAdds.mock.calls.filter(([type]) => type === 'scroll').every(([, , capture]) => capture === true)).toBe(true)
      for (const [type, listener] of ownedViewportAdds) {
        expect(windowRemoves.mock.calls.some(([removedType, removedListener]) => (
          removedType === type && removedListener === listener
        ))).toBe(true)
      }
    } finally {
      try {
        if (!unmounted) cleanupWrapper?.()
      } finally {
        try {
          host.remove()
        } finally {
          vi.restoreAllMocks()
        }
      }
    }
  })

  it('scoped CSS 编译且保持分级字号、紧凑卡片、长文与操作命中区合同', () => {
    const card = compileScopedCss(CARD_PATH, 'card')
    const row = compileScopedCss(ROW_PATH, 'row')
    const tree = compileScopedCss(TREE_PATH, 'tree')
    const more = compileScopedCss(MORE_PATH, 'more')
    const center = compileScopedCss(CENTER_PATH, 'center')
    const styles = [card, row, tree, more, center]

    for (const style of styles) {
      let selectorCount = 0
      style.compiledRoot.walkRules((rule) => {
        selectorCount += rule.selectors.length
        for (const selector of rule.selectors) {
          expect(selector).toContain(style.scopeSelector)
        }
      })
      style.compiledRoot.walkDecls((declaration) => {
        expect([undefined, false]).toContain(declaration.important)
      })
      expect(selectorCount).toBeGreaterThan(0)
    }

    const cardName = cssDeclarations(card.css, '.category-card-name')
    const cardDesc = cssDeclarations(card.css, '.category-card-desc')
    expect(cardName).toMatchObject({
      'font-size': 'var(--font-size-card-title)',
      'overflow-wrap': 'anywhere',
      '-webkit-line-clamp': '2',
    })
    expect(cssDeclarations(card.css, '.category-card--illustrated .category-card-name')['font-size'])
      .toBe('var(--font-size-card-title)')
    expect(cardDesc).toMatchObject({
      'font-size': 'var(--font-size-sm)',
      position: 'absolute',
      'inline-size': '1px',
      'block-size': '1px',
      overflow: 'hidden',
      'clip-path': 'inset(50%)',
    })
    // Preserve the complete accessible description without a competing text block.
    expect(cardDesc).not.toHaveProperty('display', 'none')
    expect(cardDesc).not.toHaveProperty('visibility', 'hidden')
    expect(source(CARD_PATH)).toContain(':aria-description="category.description || undefined"')
    expect(cardName).not.toHaveProperty('text-overflow')
    expect(cardDesc).not.toHaveProperty('text-overflow')
    expect(source(CARD_PATH)).toMatch(/class="category-card-name"[^>]*:title="category\.displayName"/)
    expect(source(CARD_PATH)).toMatch(/class="category-card-desc"[^>]*:title="category\.description"/)

    for (const css of [row.css, tree.css]) {
      expect(cssDeclarations(css, '.category-card-name')).toMatchObject({
        'font-size': 'var(--font-size-md)',
        'overflow-wrap': 'anywhere',
      })
      expect(cssDeclarations(css, '.category-card-desc')).toMatchObject({
        'font-size': 'var(--font-size-base)',
        'overflow-wrap': 'anywhere',
      })
      for (const selector of ['.category-card-name', '.category-card-desc']) {
        const rule = cssDeclarations(css, selector)
        expect(rule).not.toHaveProperty('-webkit-line-clamp')
        expect(rule).not.toHaveProperty('text-overflow')
        expect(rule).not.toHaveProperty('white-space', 'nowrap')
      }
      expect(cssDeclarations(css, '.category-action-enter')).toMatchObject({
        background: 'transparent',
        color: 'var(--color-primary)',
      })
      expect(cssDeclarations(css, '.category-action-btn').border).toBe('1px solid transparent')
      expect(cssDeclarations(css, '.category-action-enter:hover:not(:disabled)')).toMatchObject({
        background: 'var(--color-primary-soft)',
        color: 'var(--color-primary)',
      })
    }

    const tokens = source('src/styles/base/tokens.css')
    expect(tokens).toMatch(/--font-size-md:\s*1rem;[^\n]*16px/)
    for (const css of [card.css, row.css, tree.css]) {
      expect(cssDeclarations(css, '.category-card-count')['font-size']).toBe('var(--font-size-sm)')
      expect(cssDeclarations(css, '.category-card-hidden')).not.toHaveProperty('opacity')
      expect(cssDeclarations(css, '.category-card-actions')['flex-wrap']).toBe('wrap')
      expect(cssDeclarations(css, '.category-action-btn')['min-height']).toBe('2.75rem')
      expect(cssDeclarations(css, '.category-action-btn:focus-visible')).toMatchObject({
        outline: '2px solid var(--color-primary)',
        'outline-offset': '2px',
      })
    }
    expect(cssDeclarations(card.css, '.category-card-parent-path')['overflow-wrap']).toBe('anywhere')
    expect(cssDeclarations(row.css, '.category-card-parent-path')['overflow-wrap']).toBe('anywhere')

    const systemCard = cssDeclarations(card.css, '.category-card--system')
    expect(systemCard).toMatchObject({
      'inline-size': '100%',
      'max-inline-size': 'none',
      'box-sizing': 'border-box',
      'justify-self': 'stretch',
      'min-block-size': '12rem',
      'align-self': 'stretch',
    })
    expect(systemCard).not.toHaveProperty('height')
    expect(systemCard).not.toHaveProperty('max-height')
    expect(systemCard).not.toHaveProperty('block-size')
    expect(systemCard).not.toHaveProperty('max-block-size')

    expect(cssDeclarations(card.css, '.category-card-main')).toMatchObject({
      display: 'flex',
      'flex-direction': 'column',
    })
    expect(cssDeclarations(card.css, '.category-card-count')).toMatchObject({
      margin: '0',
    })
    expect(cssDeclarations(card.css, '.category-card-count')).not.toHaveProperty('padding-top')
    expect(cssDeclarations(card.css, '.category-card-count')).not.toHaveProperty('border-top')
    expect(cssDeclarations(card.css, '.category-card-footer')).toMatchObject({
      'margin-top': 'auto',
      'flex-wrap': 'wrap',
    })
    expect(cssDeclarations(card.css, '.category-action-enter')).toMatchObject({
      background: 'transparent',
      color: 'var(--text-secondary)',
    })
    expect(cssDeclarations(card.css, '.category-action-btn').border).toBe('1px solid transparent')
    expect(cssDeclarations(card.css, '.category-action-enter:hover:not(:disabled)')).toMatchObject({
      background: 'var(--color-primary-soft)',
      color: 'var(--color-primary)',
    })

    const moreTrigger = cssDeclarations(more.css, '.category-more-trigger')
    expect(moreTrigger).toMatchObject({
      'min-width': '2.75rem',
      'min-height': '2.75rem',
      background: 'transparent',
      'font-size': 'var(--font-size-sm)',
      color: 'var(--text-secondary)',
    })
    expect(cssDeclarations(more.css, '.category-more-trigger:focus-visible')).toMatchObject({
      outline: '2px solid var(--color-primary)',
      'outline-offset': '1px',
    })
    expect(cssDeclarations(more.css, '.category-more-trigger-label')).toMatchObject({
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    })

    expect(cssDeclarations(center.css, '.category-system-gallery', true)).toMatchObject({
      'grid-template-columns': 'repeat(auto-fill, minmax(min(16rem, calc((100% - var(--spacing-md)) / 2)), 1fr))',
      gap: 'var(--spacing-md)',
      'grid-auto-rows': 'max-content',
      'align-items': 'stretch',
      'justify-items': 'stretch',
    })
  })
})
