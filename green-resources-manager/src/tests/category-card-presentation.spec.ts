import { describe, expect, it, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
vi.mock('../composables/useAppearance', async () => {
  const { ref } = await import('vue')
  const style = ref('minimal')
  return { useCategoryCardStyle: () => style }
})
import { useCategoryCardStyle } from '../composables/useAppearance'
import CategoryCard from '../components/category/center/CategoryCard.vue'
import CategoryRow from '../components/category/center/CategoryRow.vue'
const style = useCategoryCardStyle() as unknown as { value: string }
afterEach(() => { style.value = 'minimal' })
const props = {
  category: { id: 'games', kind: 'system', displayName: 'Games', icon: 'game', color: '', description: 'Games', allowedResourceTypes: ['game'], sortOrder: 1, isHidden: false, version: 1, parentId: null, createdAt: '', updatedAt: '' },
  count: 0, countLabel: '0', countTooltip: 'Count', kindBadge: 'System', hiddenBadgeLabel: 'Hidden', enterLabel: 'Enter', actions: [], menuMoreText: 'More', menuLabel: 'Actions', menuTriggerAria: 'More actions',
}
const global = { stubs: { CategoryArtwork: { template: '<img data-testid="illustrated-art" alt="" />' }, CategoryMoreMenu: true } }
describe('category cards keep their interaction across presentations', () => {
  it('defaults to glyph without mounting art, then switches reactively without replacing the card', async () => {
    const w = mount(CategoryCard, { props: props as any, global })
    const card = w.get('article').element
    expect(w.get('.category-card-visual .category-glyph').attributes('width')).toBe('52')
    expect(w.find('img').exists()).toBe(false)
    expect(w.get('[data-testid="category-select-action"]').attributes('aria-description')).toBe('Games')
    expect(w.find('.category-card-art-strip').exists()).toBe(false)
    style.value = 'illustrated'
    await nextTick()
    expect(w.get('article').element).toBe(card)
    expect(w.find('.category-card-art-strip [data-testid="illustrated-art"]').exists()).toBe(true)
    expect(w.find('.category-card-head img').exists()).toBe(false)
    await w.get('[data-testid="category-select-action"]').trigger('click', { detail: 0 })
    expect(w.emitted('select')).toHaveLength(1)
    await w.get('[data-testid="category-image-enter-action"]').trigger('click')
    expect(w.emitted('enter')).toHaveLength(1)
    expect(w.emitted('select')).toHaveLength(1)
    style.value = 'minimal'
    await nextTick()
    expect(w.find('img').exists()).toBe(false)
    w.unmount()
  })
  it('enters directly through the native image button and keeps selection/menu separate', async () => {
    style.value = 'illustrated'
    const w = mount(CategoryCard, { props: { ...props, actions: [{ id: 'edit', label: 'Edit', onClick: vi.fn() }] } as any,
      global: { stubs: { CategoryArtwork: global.stubs.CategoryArtwork } }, attachTo: document.body })
    try {
      const enter = w.get<HTMLButtonElement>('[data-testid="category-image-enter-action"]')
      expect(enter.element.tagName).toBe('BUTTON')
      expect(enter.attributes('type')).toBe('button')
      expect(enter.attributes('aria-label')).toBe('Enter Games')
      expect(enter.attributes('aria-description')).toBe('Games')
      expect(enter.find('button,[role="button"]').exists()).toBe(false)
      expect(enter.element.closest('[aria-hidden="true"]')).toBeNull()
      expect(w.find('[data-testid="category-enter-action"]').exists()).toBe(false)
      await enter.get('img').trigger('click')
      expect(w.emitted('enter')).toHaveLength(1)
      expect(w.emitted('select')).toBeUndefined()
      enter.element.focus()
      expect(document.activeElement).toBe(enter.element)
      // Native buttons synthesize one click for either activation key; no custom key handler.
      for (const key of ['Enter', ' ']) {
        await enter.trigger('keydown', { key })
        await enter.trigger('keyup', { key })
        enter.element.click()
      }
      expect(w.emitted('enter')).toHaveLength(3)
      await w.get('[data-testid="category-more-trigger"]').trigger('click')
      expect(w.emitted('enter')).toHaveLength(3)
      expect(w.emitted('select')).toBeUndefined()
      await w.get('[data-testid="category-select-action"]').trigger('click')
      expect(w.emitted('select')).toHaveLength(1)
    } finally { w.unmount() }
  })
  it('keeps unmatched artwork fallback inside the same direct-entry button', async () => {
    style.value = 'illustrated'
    const w = mount(CategoryCard, { props: { ...props, category: { ...props.category, id: 'websites', icon: 'website' } } as any })
    try {
      const enter = w.get('[data-testid="category-image-enter-action"]')
      expect(enter.find('img').exists()).toBe(false)
      expect(enter.get('svg').attributes('data-icon-key')).toBe('website')
      expect(enter.get('svg').attributes('width')).toBe('64')
      await enter.get('svg').trigger('click')
      expect(w.emitted('enter')).toHaveLength(1)
      expect(w.emitted('select')).toBeUndefined()
    } finally { w.unmount() }
  })
  it('respects explicit custom symbols in either setting and keeps custom row entry', async () => {
    style.value = 'illustrated'
    const w = mount(CategoryRow, { props: { ...props, category: { ...props.category, kind: 'custom', icon: 'star-outline' } } as any, global })
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('[data-icon-key="star-outline"]').exists()).toBe(true)
    await w.get('article').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('enter')).toHaveLength(1)
    w.unmount()
  })
  it('keeps illustrations large and uncropped while preserving minimal glyph geometry', () => {
    const card = readFileSync('src/components/category/center/CategoryCard.vue', 'utf8')
    const art = readFileSync('src/components/category/center/CategoryArtwork.vue', 'utf8')
    expect(card).toContain('block-size: 5rem')
    expect(card).toContain('grid-template-rows: minmax(0, 9fr) minmax(2.25rem, 1fr)')
    expect(card).not.toContain('margin: -1rem -1rem 0')
    expect(card.indexOf('class="category-card-visual"')).toBeLessThan(card.indexOf('class="category-card-head"'))
    expect(card).toContain('.category-artwork[src^="themes/d/category-art/"]')
    expect(card).toContain('transform: scale(1.12)')
    expect(card).not.toMatch(/src\^="themes\/[ab]\/category-art\//)
    expect(art).toContain('object-fit: contain')
    expect(art).toContain('loading="lazy"')
  })

})
