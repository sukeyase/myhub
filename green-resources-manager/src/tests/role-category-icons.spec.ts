import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import CategoryCard from '../components/category/center/CategoryCard.vue'
import CategoryRow from '../components/category/center/CategoryRow.vue'

vi.mock('../composables/useAppearance', () => ({ useCategoryCardStyle: () => cardStyle }))
vi.mock('../composables/themeAssets/useThemeAssets', () => ({ useThemePack: () => theme }))

const cardStyle = ref('illustrated')
const theme = ref('a')
const props = {
  category: {
    id: 'games', kind: 'system' as const, displayName: 'Games', icon: 'icon:game',
    color: '', description: '', allowedResourceTypes: [], parentId: null, sortOrder: 1,
    isHidden: false, version: 1, createdAt: '', updatedAt: '',
  },
  count: 0, countLabel: '0', countTooltip: 'Count', kindBadge: 'System', hiddenBadgeLabel: 'Hidden',
  enterLabel: 'Enter', actions: [], menuMoreText: 'More', menuLabel: 'Actions', menuTriggerAria: 'More actions',
}
const global = { stubs: { CategoryMoreMenu: true } }

afterEach(() => {
  cardStyle.value = 'illustrated'
  theme.value = 'a'
})

describe('role category icons', () => {
  it.each([
    ['games', 'game'], ['novels', 'novel'], ['videos', 'video'], ['single-image', 'single-image'],
  ])('renders the %s role artwork for all three theme packs', async (id, icon) => {
    const w = mount(CategoryCard, { props: { ...props, category: { ...props.category, id, icon: 'icon:' + icon } }, global })
    try {
      for (const pack of ['a', 'b', 'd']) {
        theme.value = pack
        await nextTick()
        expect(w.get('img.category-artwork').attributes('src'))
          .toBe(`themes/${pack}/category-art/${icon}-v${pack === 'd' ? 3 : 5}.png`)
      }
      await w.get('[data-testid="category-image-enter-action"]').trigger('click')
      expect(w.emitted('enter')).toHaveLength(1)
    } finally { w.unmount() }
  })

  it('resets the glyph fallback after theme and presentation changes', async () => {
    const w = mount(CategoryCard, { props, global })
    try {
      const failedImage = w.get('img').element
      await w.get('img').trigger('error')
      expect(w.find('img').exists()).toBe(false)
      expect(w.find('[data-icon-key="game"]').exists(), w.html()).toBe(true)
      theme.value = 'b'
      await nextTick()
      failedImage.dispatchEvent(new Event('error'))
      await nextTick()
      expect(w.get('img').attributes('src')).toContain('/b/')
      await w.get('img').trigger('error')
      cardStyle.value = 'minimal'
      await nextTick()
      expect(w.find('.category-art-strip').exists()).toBe(false)
      cardStyle.value = 'illustrated'
      await nextTick()
      expect(w.get('img').attributes('src')).toContain('/b/')
    } finally { w.unmount() }
  })

  it('keeps explicit icons for system overrides, manga and user categories', async () => {
    const w = mount(CategoryRow, { props, global })
    try {
      expect(w.find('img.category-artwork').exists()).toBe(true)
      for (const category of [
        { ...props.category, icon: 'icon:star-outline' },
        { ...props.category, id: 'images', icon: 'icon:manga' },
        { ...props.category, id: 'custom-1-aabbccdd', kind: 'custom' as const },
      ]) {
        await w.setProps({ category })
        expect(w.find('img.category-artwork').exists()).toBe(false)
        expect(w.find(`[data-icon-key="${category.icon.slice(5)}"]`).exists()).toBe(true)
      }
    } finally { w.unmount() }
  })
})
