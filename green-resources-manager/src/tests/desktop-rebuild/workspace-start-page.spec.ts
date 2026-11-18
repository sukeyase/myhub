import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss, { type AtRule, type Root, type Rule } from 'postcss'
import type { CategoryTagFacet } from '../../types/category'
import type { SidebarCategoryTagContext } from '../../components/app-shell/types'
import AppIcon from '../../components/common/AppIcon.vue'
import AppSearchField from '../../components/common/AppSearchField.vue'
import AdaptiveThemeIcon from '../../components/theme-icons/AdaptiveThemeIcon.vue'
import WorkspaceStartPage from '../../components/workspace-tabs/WorkspaceStartPage.vue'
import i18n from '../../locales'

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

function compileWorkspaceStartPageCss(): Root {
  const filename = resolve(process.cwd(), 'src/components/workspace-tabs/WorkspaceStartPage.vue')
  const { descriptor, errors: parseErrors } = parse(readFileSync(filename, 'utf8'), { filename })
  expect(parseErrors).toEqual([])

  const style = descriptor.styles[0]
  if (!style) throw new Error('WorkspaceStartPage must keep its scoped style block')

  const preprocessLang = workspaceStartPagePreprocessLang(style.lang)

  const compiled = compileStyle({
    filename,
    id: 'workspace-start-page-search',
    scoped: style.scoped,
    source: style.content,
    preprocessLang,
  })
  expect(compiled.errors).toEqual([])
  return postcss.parse(compiled.code)
}

function workspaceStartPagePreprocessLang(lang: string | undefined): 'scss' | undefined {
  if (lang === undefined || lang === 'css') return undefined
  if (lang === 'scss') return 'scss'
  throw new Error(`Unsupported WorkspaceStartPage style language: ${lang}`)
}

function rulesForClass(root: Root, className: string): Rule[] {
  const marker = `.${className}`
  const rules: Rule[] = []
  root.walkRules((rule) => {
    if (rule.selectors.some((selector) => {
      const index = selector.lastIndexOf(marker)
      if (index < 0) return false
      const suffix = selector.slice(index + marker.length)
      return suffix === '' || suffix.startsWith('[') || suffix.startsWith(':')
    })) {
      rules.push(rule)
    }
  })
  return rules
}

function cssDeclarations(rule: Rule): Record<string, string> {
  return Object.fromEntries(
    rule.nodes
      .filter((node) => node.type === 'decl')
      .map((node) => [node.prop, node.value]),
  )
}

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
    const field = wrapper.getComponent(AppSearchField)

    expect(wrapper.get('.workspace-start-page__search-field').element).toBe(field.element)
    expect((input.element as HTMLInputElement).value).toBe('  first query  ')
    expect((input.element as HTMLInputElement).type).toBe('search')
    expect(input.attributes('placeholder')).toBe(labels.searchPlaceholder)
    expect(input.attributes('aria-label')).toBe(labels.searchInput)
    expect(field.props('modelValue')).toBe('  first query  ')
    expect(field.props('clearLabel')).toBe(i18n.global.t('search.clearSearch'))
    expect(field.props('showClear')).toBe(false)
    expect(field.find('.app-search-field__leading-icon').exists()).toBe(true)
    expect(field.find('.app-search-field__clear').exists()).toBe(false)
    expect(wrapper.find('.workspace-start-page__search-icon').exists()).toBe(false)
    expect(wrapper.get('.workspace-start-page__search-submit').text()).toBe(labels.searchButton)

    await input.setValue('  next query  ')
    expect(wrapper.emitted('update:searchQuery')).toEqual([['  next query  ']])
    const controlledProps = wrapper.props() as StartPageProps
    expect(controlledProps.searchQuery).toBe('  first query  ')
    expect(field.props('modelValue')).toBe('  first query  ')
    expect(wrapper.emitted('search')).toBeUndefined()

    await wrapper.setProps({ searchQuery: '  Enter this  ' })
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    input.element.dispatchEvent(enterEvent)
    expect(enterEvent.defaultPrevented).toBe(true)
    await wrapper.setProps({ searchQuery: '  Click this  ' })
    await wrapper.get('.workspace-start-page__search-submit').trigger('click')
    expect(wrapper.emitted('search')).toEqual([['Enter this'], ['Click this']])

    await wrapper.setProps({ searchQuery: ' \n\t ' })
    const blankEnterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    input.element.dispatchEvent(blankEnterEvent)
    expect(blankEnterEvent.defaultPrevented).toBe(true)
    await wrapper.get('.workspace-start-page__search-submit').trigger('click')
    expect(wrapper.emitted('search')).toEqual([['Enter this'], ['Click this']])
  })

  it('does not submit during shared-field IME input and submits the final controlled query on Enter', async () => {
    const wrapper = mountPage()
    const input = wrapper.get('.workspace-start-page__search-input').element as HTMLInputElement

    input.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    input.value = '  日本語  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('compositionend', { bubbles: true }))

    expect(wrapper.emitted('search')).toBeUndefined()
    expect(wrapper.emitted('update:searchQuery')).toContainEqual(['  日本語  '])

    await wrapper.setProps({ searchQuery: '  日本語  ' })
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    input.dispatchEvent(enterEvent)

    expect(enterEvent.defaultPrevented).toBe(true)
    expect(wrapper.emitted('search')).toEqual([['日本語']])
  })

  it('uses the shared field surface and gives it the full narrow row without page-level control skin', () => {
    const css = compileWorkspaceStartPageCss()
    const searchRules = rulesForClass(css, 'workspace-start-page__search')
    const fieldRules = rulesForClass(css, 'workspace-start-page__search-field')
    const baseSearchRule = searchRules.find((rule) => rule.parent?.type === 'root')
    const baseFieldRule = fieldRules.find((rule) => rule.parent?.type === 'root')
    const narrowSearchRule = searchRules.find((rule) =>
      rule.parent?.type === 'atrule' && (rule.parent as AtRule).params === '(max-width: 460px)',
    )
    const narrowFieldRule = fieldRules.find((rule) =>
      rule.parent?.type === 'atrule' && (rule.parent as AtRule).params === '(max-width: 460px)',
    )
    const narrowSubmitRule = rulesForClass(css, 'workspace-start-page__search-submit').find((rule) =>
      rule.parent?.type === 'atrule' && (rule.parent as AtRule).params === '(max-width: 460px)',
    )

    expect(baseSearchRule).toBeDefined()
    expect(baseFieldRule).toBeDefined()
    expect(narrowSearchRule).toBeDefined()
    expect(narrowFieldRule).toBeDefined()
    expect(narrowSubmitRule).toBeDefined()
    if (!baseSearchRule || !baseFieldRule || !narrowSearchRule || !narrowFieldRule || !narrowSubmitRule) return

    expect(cssDeclarations(baseSearchRule)).toMatchObject({
      display: 'flex',
      'align-items': 'center',
      'min-width': '0',
      gap: 'var(--spacing-md)',
      'margin-block-end': 'var(--spacing-2xl)',
    })
    expect(cssDeclarations(baseFieldRule)).toMatchObject({ flex: '1 1 0%', 'min-width': '0' })
    expect(cssDeclarations(narrowSearchRule)['flex-wrap']).toBe('wrap')
    expect(cssDeclarations(narrowFieldRule)).toMatchObject({ 'flex-basis': '100%', width: '100%' })
    expect(cssDeclarations(narrowSubmitRule).width).toBe('100%')
    expect(rulesForClass(css, 'workspace-start-page__search-input')).toHaveLength(0)

    const duplicatedControlSkin = [
      'border', 'border-color', 'border-radius', 'background', 'box-shadow', 'padding',
      'height', 'min-height', 'font', 'font-size', 'color', 'outline', 'backdrop-filter',
    ]
    for (const rule of [...searchRules, ...fieldRules]) {
      const declarations = cssDeclarations(rule)
      for (const property of duplicatedControlSkin) {
        expect(declarations).not.toHaveProperty(property)
      }
    }
    expect(searchRules.some((rule) => rule.selectors.some((selector) => selector.includes(':focus-within')))).toBe(false)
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
