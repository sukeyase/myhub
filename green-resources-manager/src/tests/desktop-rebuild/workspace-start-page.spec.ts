import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { CategoryTagFacet } from '../../types/category'
import type { SidebarCategoryTagContext } from '../../components/app-shell/types'
import AppIcon from '../../components/common/AppIcon.vue'
import AdaptiveThemeIcon from '../../components/theme-icons/AdaptiveThemeIcon.vue'
import WorkspaceStartPage from '../../components/workspace-tabs/WorkspaceStartPage.vue'

interface CategoryOption {
  readonly id: string
  readonly label: string
  readonly icon: string
}

const categories: readonly CategoryOption[] = [
  { id: 'games', label: 'Games', icon: 'game' },
  { id: 'novels', label: 'Novels and long titles stay readable', icon: 'novel' },
]

const labels = {
  title: 'Start collecting',
  subtitle: 'Choose a category and find its tags.',
  shortcutsGroup: 'Quick actions',
  openFavorites: 'Favorites',
  openLibrary: 'Resource library',
  searchInput: 'Search resources',
  searchPlaceholder: 'Search resources, folders, or tags',
  searchButton: 'Search',
  categoriesGroup: 'Resource categories',
  categoriesHeading: 'Categories',
  tagsGroup: 'Tags for this category',
  tagsHeading: 'Tags in this category',
  chooseCategory: 'Choose a category to see its tags.',
  tagsNotReady: 'Category tag data is not ready.',
  tagsLoading: 'Loading tags for this category.',
  tagsError: 'Tags could not be loaded.',
  tagsEmpty: 'This category has no tags yet.',
  selectedTagUnavailable: 'The selected tag is not available for this category.',
  tagsScopeNote: 'Tags belong to the selected category.',
  retryTags: 'Retry',
  allTags: 'All tags',
  enterCategory: (categoryLabel: string | null) => categoryLabel ? `Open ${categoryLabel}` : 'Choose a category',
  addResources: 'Add resources',
} as const

interface StartPageProps {
  readonly categories: readonly CategoryOption[]
  readonly selectedCategoryId: string | null
  readonly tagContext: SidebarCategoryTagContext | null
  readonly selectedTagCanonical: string | null
  readonly searchQuery: string
  readonly themeId: string
  readonly labels: typeof labels
}

const defaultFacets: readonly CategoryTagFacet[] = [
  { tagCanonical: 'games-rpg', tagDisplay: 'Role playing', count: 4 },
]

function makeTagContext(
  categoryId: string,
  facets: readonly CategoryTagFacet[] = [],
  overrides: Partial<Pick<SidebarCategoryTagContext, 'loading' | 'error'>> = {},
): SidebarCategoryTagContext {
  return {
    navItemId: `category-${categoryId}`,
    categoryId,
    facets,
    loading: false,
    error: '',
    ...overrides,
  }
}

const defaultProps: StartPageProps = {
  categories,
  selectedCategoryId: 'games',
  tagContext: makeTagContext('games', defaultFacets),
  selectedTagCanonical: null,
  searchQuery: '',
  themeId: 'd',
  labels,
}

const ownedWrappers: Array<{ unmount: () => void }> = []

function mountPage(overrides: Partial<StartPageProps> = {}) {
  const wrapper = mount(WorkspaceStartPage, { props: { ...defaultProps, ...overrides } })
  ownedWrappers.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of ownedWrappers.splice(0)) wrapper.unmount()
})

describe('WorkspaceStartPage public props and events', () => {
  it('renders supplied categories with the real theme icon and changes selection only through the parent prop', async () => {
    const wrapper = mountPage()

    const categoryButtons = wrapper.findAll('.workspace-start-page__category')
    expect(categoryButtons.map((button) => button.text())).toEqual([
      'Games',
      'Novels and long titles stay readable',
    ])
    expect(wrapper.findAllComponents(AdaptiveThemeIcon)).toHaveLength(2)
    expect(wrapper.findAllComponents(AdaptiveThemeIcon).map((icon) => icon.props('themeId'))).toEqual(['d', 'd'])
    expect(wrapper.findAllComponents(AppIcon).length).toBeGreaterThan(0)
    expect(categoryButtons[0]?.attributes('aria-pressed')).toBe('true')

    const nextCategory = categoryButtons[1]
    if (!nextCategory) throw new Error('Expected the supplied second category button')
    await nextCategory.trigger('click')

    expect(wrapper.emitted('select-category')).toEqual([['novels']])
    expect(wrapper.findAll('.workspace-start-page__category')[0]?.attributes('aria-pressed')).toBe('true')

    await wrapper.setProps({
      selectedCategoryId: 'novels',
      tagContext: makeTagContext('novels'),
    })
    expect(wrapper.findAll('.workspace-start-page__category')[1]?.attributes('aria-pressed')).toBe('true')
  })

  it('hides a stale other-category Tag and fails closed until the selected canonical exists in current facets', async () => {
    const oldCategoryTag: CategoryTagFacet = {
      tagCanonical: 'games-private-canonical',
      tagDisplay: 'Games only tag',
      count: 2,
    }
    const currentCategoryTag: CategoryTagFacet = {
      tagCanonical: 'novels-current-canonical',
      tagDisplay: 'Novel tag',
      count: 3,
    }
    const wrapper = mountPage({
      selectedCategoryId: 'novels',
      selectedTagCanonical: oldCategoryTag.tagCanonical,
      tagContext: makeTagContext('games', [oldCategoryTag]),
    })

    expect(wrapper.text()).not.toContain(oldCategoryTag.tagDisplay)
    expect(wrapper.get('.workspace-start-page__enter').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain(labels.selectedTagUnavailable)

    await wrapper.setProps({ tagContext: makeTagContext('novels', [currentCategoryTag]) })
    expect(wrapper.text()).not.toContain(oldCategoryTag.tagDisplay)
    expect(wrapper.get('.workspace-start-page__enter').attributes('disabled')).toBeDefined()

    await wrapper.setProps({ selectedTagCanonical: currentCategoryTag.tagCanonical })
    expect(wrapper.text()).toContain(currentCategoryTag.tagDisplay)
    expect(wrapper.get('.workspace-start-page__enter').attributes('disabled')).toBeUndefined()
    await wrapper.get('.workspace-start-page__enter').trigger('click')
    expect(wrapper.emitted('enter-category')).toEqual([[
      { categoryId: 'novels', tagCanonical: currentCategoryTag.tagCanonical },
    ]])
  })

  it('shows only safe Tag display/count values and emits canonical identity separately with all-tags as null', async () => {
    const safeFacet: CategoryTagFacet = {
      tagCanonical: 'private-canonical-token',
      tagDisplay: '  Fresh start  ',
      count: 5,
    }
    const facets: readonly CategoryTagFacet[] = [
      safeFacet,
      { tagCanonical: 'bad-display-token', tagDisplay: 'bad\u0000label', count: 2 },
      { tagCanonical: 'zero-count-token', tagDisplay: 'Zero count', count: 0 },
      { tagCanonical: 'unsafe-count-token', tagDisplay: 'Unsafe count', count: Number.MAX_SAFE_INTEGER + 1 },
    ]
    const wrapper = mountPage({
      tagContext: makeTagContext('games', facets),
      selectedTagCanonical: safeFacet.tagCanonical,
    })

    const tagButtons = wrapper.findAll('.workspace-start-page__tag')
    expect(tagButtons).toHaveLength(2)
    expect(tagButtons[0]?.text()).toBe(labels.allTags)
    expect(tagButtons[1]?.text()).toContain('Fresh start')
    expect(tagButtons[1]?.text()).toContain('5')
    for (const privateValue of [
      safeFacet.tagCanonical,
      'bad-display-token',
      'zero-count-token',
      'unsafe-count-token',
      'Zero count',
      'Unsafe count',
    ]) {
      expect(wrapper.text()).not.toContain(privateValue)
    }

    await tagButtons[1]?.trigger('click')
    await tagButtons[0]?.trigger('click')
    expect(wrapper.emitted('select-tag')).toEqual([
      [{ categoryId: 'games', tagCanonical: safeFacet.tagCanonical }],
      [{ categoryId: 'games', tagCanonical: null }],
    ])
  })

  it('keeps search input controlled, emits raw updates, trims Enter and button searches, and skips blank searches', async () => {
    const wrapper = mountPage({ searchQuery: '  first query  ' })
    const input = wrapper.get('.workspace-start-page__search-input')

    expect((input.element as HTMLInputElement).value).toBe('  first query  ')
    await input.setValue('  next query  ')
    expect(wrapper.emitted('update:searchQuery')).toEqual([['  next query  ']])

    await wrapper.setProps({ searchQuery: '  Enter this  ' })
    await input.trigger('keydown', { key: 'Enter' })
    await wrapper.setProps({ searchQuery: '  Click this  ' })
    await wrapper.get('.workspace-start-page__search-submit').trigger('click')
    expect(wrapper.emitted('search')).toEqual([['Enter this'], ['Click this']])

    await wrapper.setProps({ searchQuery: ' \n\t ' })
    await input.trigger('keydown', { key: 'Enter' })
    await wrapper.get('.workspace-start-page__search-submit').trigger('click')
    expect(wrapper.emitted('search')).toEqual([['Enter this'], ['Click this']])
  })

  it('allows plain category browsing without Tag data, but blocks missing categories and stale/loading Tag selection', async () => {
    const wrapper = mountPage({
      selectedTagCanonical: 'games-rpg',
      tagContext: makeTagContext('games', defaultFacets, { loading: true }),
    })

    expect(wrapper.get('.workspace-start-page__enter').attributes('disabled')).toBeDefined()
    await wrapper.get('.workspace-start-page__enter').trigger('click')
    expect(wrapper.emitted('enter-category')).toBeUndefined()

    await wrapper.setProps({ selectedTagCanonical: null })
    expect(wrapper.get('.workspace-start-page__enter').attributes('disabled')).toBeUndefined()
    await wrapper.get('.workspace-start-page__enter').trigger('click')
    expect(wrapper.emitted('enter-category')).toEqual([[
      { categoryId: 'games', tagCanonical: null },
    ]])

    await wrapper.setProps({ selectedCategoryId: 'missing-category' })
    expect(wrapper.get('.workspace-start-page__enter').attributes('disabled')).toBeDefined()
    await wrapper.get('.workspace-start-page__enter').trigger('click')
    expect(wrapper.emitted('enter-category')).toHaveLength(1)
  })

  it('separates loading, error and empty Tag states, retries only the current category, and emits shortcut intents', async () => {
    const privateError = 'C:\\private\\library.db stack trace'
    const wrapper = mountPage({
      tagContext: makeTagContext('games', defaultFacets, { loading: true }),
    })

    expect(wrapper.text()).toContain(labels.tagsLoading)
    expect(wrapper.text()).not.toContain('Role playing')
    expect(wrapper.find('.workspace-start-page__retry').exists()).toBe(false)

    await wrapper.setProps({
      tagContext: makeTagContext('games', defaultFacets, { error: privateError }),
    })
    expect(wrapper.get('[role="alert"]').text()).toBe(labels.tagsError)
    expect(wrapper.text()).not.toContain(privateError)
    expect(wrapper.text()).not.toContain('Role playing')
    await wrapper.get('.workspace-start-page__retry').trigger('click')
    expect(wrapper.emitted('retry-tags')).toEqual([['games']])

    await wrapper.setProps({ tagContext: makeTagContext('games') })
    expect(wrapper.text()).toContain(labels.tagsEmpty)

    const shortcuts = wrapper.findAll('.workspace-start-page__shortcut')
    await shortcuts[0]?.trigger('click')
    await shortcuts[1]?.trigger('click')
    await wrapper.get('.workspace-start-page__add').trigger('click')
    expect(wrapper.emitted('open-favorites')).toEqual([[]])
    expect(wrapper.emitted('open-library')).toEqual([[]])
    expect(wrapper.emitted('add-resources')).toEqual([[]])
  })
})
