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
    expect(w.find('.category-glyph').exists()).toBe(true)
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('.category-card-art-strip').exists()).toBe(false)
    style.value = 'illustrated'
    await nextTick()
    expect(w.get('article').element).toBe(card)
    expect(w.find('.category-card-art-strip [data-testid="illustrated-art"]').exists()).toBe(true)
    expect(w.find('.category-card-head img').exists()).toBe(false)
    await w.get('[data-testid="category-select-action"]').trigger('click', { detail: 0 })
    expect(w.emitted('select')).toHaveLength(1)
    await w.get('[data-testid="category-enter-action"]').trigger('click')
    expect(w.emitted('enter')).toHaveLength(1)
    expect(w.emitted('select')).toHaveLength(1)
    style.value = 'minimal'
    await nextTick()
    expect(w.find('img').exists()).toBe(false)
    w.unmount()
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
  it('keeps illustration readable in a bounded full-width strip without cropping faces', () => {
    const card = readFileSync('src/components/category/center/CategoryCard.vue', 'utf8')
    const art = readFileSync('src/components/category/center/CategoryArtwork.vue', 'utf8')
    expect(card).toContain('height: 104px')
    expect(card).toContain('margin: -1rem -1rem 0')
    expect(art).toContain('object-fit: contain')
    expect(art).toContain('loading="lazy"')
  })

})
