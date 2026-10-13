import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { h } from 'vue'
import { createMemoryHistory, createRouter, type LocationQueryRaw } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import SearchConditionBar from '../../components/SearchConditionBar.vue'
import SearchFacetPanel from '../../components/SearchFacetPanel.vue'
import SearchFilterControls from '../../components/search/SearchFilterControls.vue'
import SearchView from '../../pages/SearchView.vue'
import i18n from '../../locales'
import type { CategoryRecord } from '../../types/category'
import type { SearchConditions, SearchFacet, SearchQuery } from '../../types/search'

const SYSTEM_CATEGORY_ID = 'games'
const CUSTOM_CATEGORY_ID = 'custom-202610030001-01a2b3c4'
const HIDDEN_CATEGORY_ID = 'custom-202610030002-01a2b3c5'
const UNKNOWN_CATEGORY_ID = 'custom-202610030003-01a2b3c6'

const SYSTEM_CATEGORY = categoryRecord(
  SYSTEM_CATEGORY_ID,
  '系统范围 Mixed English 长名称用于检查完整显示',
  'system',
)
const CUSTOM_CATEGORY = categoryRecord(CUSTOM_CATEGORY_ID, '资料整理')
const HIDDEN_CATEGORY = categoryRecord(HIDDEN_CATEGORY_ID, '隐藏分类', 'custom', true)
const FACET: SearchFacet = {
  tagCanonical: 'story',
  tagDisplay: '故事',
  includeCount: 3,
  anyCount: 5,
  excludeCount: 1,
}

type ResourceClassOption = { key: string; resourceTypes: readonly string[] }

const RESOURCE_CLASS_OPTIONS: readonly ResourceClassOption[] = [
  { key: 'manga', resourceTypes: ['manga'] },
  { key: 'sound', resourceTypes: ['audio', 'audioFolder'] },
]

type OwnedMount = { unmount: () => void }
type TestApi = Record<
  'searchQuery' | 'categoryList' | 'categoryResourceCounts' | 'onCategoriesChanged',
  ReturnType<typeof vi.fn>
>
type SearchFilterControlsOptions = {
  conditions: SearchConditions
  categories: readonly CategoryRecord[]
  categoriesLoading: boolean
  categoriesError: string
  resourceClassOptions: readonly ResourceClassOption[]
  customCategoryScope?: boolean
}

const ownedMounts = new Map<OwnedMount, HTMLElement>()
let priorLocale: typeof i18n.global.locale.value = i18n.global.locale.value
let priorElectronApi: PropertyDescriptor | undefined
let priorFocus: Element | null = null
let externalSentinel: HTMLElement | null = null

function categoryRecord(
  id: string,
  displayName: string,
  kind: 'system' | 'custom' = 'custom',
  isHidden = false,
): CategoryRecord {
  return {
    id,
    kind,
    displayName,
    icon: '',
    color: '',
    description: '',
    allowedResourceTypes: [],
    parentId: null,
    sortOrder: 0,
    isHidden,
    version: 1,
    createdAt: '2026-10-03T00:00:00.000Z',
    updatedAt: '2026-10-03T00:00:00.000Z',
  }
}

function makeConditions(overrides: Partial<SearchConditions> = {}): SearchConditions {
  return {
    tags: [],
    tagMode: 'all',
    excludeTags: [],
    keyword: '',
    categoryIds: [],
    resourceTypes: [],
    favorite: false,
    availability: 'any',
    sort: 'relevance',
    createdAtFrom: '',
    createdAtTo: '',
    updatedAtFrom: '',
    updatedAtTo: '',
    ...overrides,
  }
}

function mountOwned<T extends OwnedMount>(factory: (host: HTMLElement) => T): T {
  const host = document.createElement('div')
  host.dataset.searchTaxonomyOwnedHost = 'true'
  document.body.appendChild(host)
  try {
    const wrapper = factory(host)
    ownedMounts.set(wrapper, host)
    return wrapper
  } catch (error) {
    host.remove()
    throw error
  }
}

function disposeOwned(wrapper: OwnedMount): void {
  const host = ownedMounts.get(wrapper)
  if (!host) throw new Error('Search taxonomy mount does not own this host')
  try {
    wrapper.unmount()
  } finally {
    host.remove()
    ownedMounts.delete(wrapper)
  }
  if (host.isConnected) throw new Error('Search taxonomy owned host remained connected')
}

function mountControls(overrides: {
  conditions?: SearchConditions
  categories?: readonly CategoryRecord[]
  categoriesLoading?: boolean
  categoriesError?: string
  customCategoryScope?: boolean
  withTagsSlot?: boolean
} = {}) {
  const props: SearchFilterControlsOptions = {
    conditions: overrides.conditions ?? makeConditions(),
    categories: overrides.categories ?? [],
    categoriesLoading: overrides.categoriesLoading ?? false,
    categoriesError: overrides.categoriesError ?? '',
    resourceClassOptions: RESOURCE_CLASS_OPTIONS,
  }
  if ('customCategoryScope' in overrides) {
    props.customCategoryScope = overrides.customCategoryScope
  }
  const slots = overrides.withTagsSlot
    ? {
        tags: () => h('aside', { 'data-search-taxonomy-tags-slot': '' }, [
          h('section', { class: 'search-facet-panel' }, '合成 Tag 插槽'),
        ]),
      }
    : undefined
  return mountOwned((host) => mount(SearchFilterControls, {
    props,
    slots,
    global: { plugins: [i18n] },
    attachTo: host,
  }))
}

function mountFacetPanel(props: {
  facets?: SearchFacet[]
  searched?: boolean
  loading?: boolean
  hasError?: boolean
  total?: number
} = {}) {
  return mountOwned((host) => mount(SearchFacetPanel, {
    props,
    global: { plugins: [i18n] },
    attachTo: host,
  }))
}

function mountConditionBar(conditions: SearchConditions, categories: readonly CategoryRecord[] = []) {
  return mountOwned((host) => mount(SearchConditionBar, {
    props: { conditions, categories, resourceClassOptions: [] },
    global: { plugins: [i18n] },
    attachTo: host,
  }))
}

function installSyntheticSearchApi(categories: readonly CategoryRecord[]) {
  let disposerCalls = 0
  const api: TestApi = {
    searchQuery: vi.fn(async (_query: SearchQuery) => ({
      ok: true,
      data: { hits: [], total: 1, nextCursor: null, facets: [FACET], warnings: [] },
    })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories } })),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
    onCategoriesChanged: vi.fn((_listener: unknown) => () => { disposerCalls += 1 }),
  }
  ;(window as any).electronAPI = api
  return { api, getDisposerCalls: () => disposerCalls }
}

async function mountSearchView(
  categories: readonly CategoryRecord[],
  query: LocationQueryRaw = {},
) {
  const { api, getDisposerCalls } = installSyntheticSearchApi(categories)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: { template: '<div />' } }],
  })
  await router.push({ name: 'search', query })
  await router.isReady()
  const wrapper = mountOwned((host) => mount(SearchView, {
    global: { plugins: [router, i18n] },
    attachTo: host,
  }))
  await flushPromises()
  await flushPromises()
  return { wrapper, api, getDisposerCalls }
}

function appearsBefore(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

beforeEach(() => {
  priorLocale = i18n.global.locale.value
  priorElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  priorFocus = document.activeElement
  i18n.global.locale.value = 'zh-CN'

  externalSentinel = document.createElement('span')
  externalSentinel.dataset.searchTaxonomyExternalSentinel = 'preserve'
  document.body.appendChild(externalSentinel)
})

afterEach(() => {
  let cleanupError: unknown
  let cleanupFailed = false
  for (const wrapper of Array.from(ownedMounts.keys()).reverse()) {
    try {
      disposeOwned(wrapper)
    } catch (error) {
      if (!cleanupFailed) cleanupError = error
      cleanupFailed = true
    }
  }

  const sentinelWasPreserved = externalSentinel !== null
    && externalSentinel.isConnected
    && document.body.contains(externalSentinel)
  if (priorElectronApi) {
    Object.defineProperty(window, 'electronAPI', priorElectronApi)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  if (priorFocus instanceof HTMLElement && priorFocus.isConnected) priorFocus.focus()
  externalSentinel?.remove()
  externalSentinel = null
  i18n.global.locale.value = priorLocale
  vi.restoreAllMocks()

  if (cleanupFailed) throw cleanupError
  expect(ownedMounts.size).toBe(0)
  expect(sentinelWasPreserved).toBe(true)
})

describe('Search taxonomy hierarchy public contract', () => {
  it('keeps system and custom category candidates visible by default', async () => {
    const wrapper = mountControls({ categories: [SYSTEM_CATEGORY, CUSTOM_CATEGORY] })

    await wrapper.get('[data-more-filters-toggle]').trigger('click')

    expect(wrapper.findAll('input[data-category-id]').map((input) => input.attributes('data-category-id')))
      .toEqual([SYSTEM_CATEGORY_ID, CUSTOM_CATEGORY_ID])
    expect(wrapper.get('[data-more-filters-toggle]').attributes('aria-expanded')).toBe('true')
  })

  it('limits opted-in category candidates to visible custom categories', async () => {
    const wrapper = mountControls({
      categories: [SYSTEM_CATEGORY, CUSTOM_CATEGORY, HIDDEN_CATEGORY],
      customCategoryScope: true,
    })

    await wrapper.get('[data-more-filters-toggle]').trigger('click')

    const categoryFieldset = wrapper.get('.filter-more-content fieldset:first-child')
    expect(categoryFieldset.get('legend').text()).toBe('自定义分类范围')
    expect(wrapper.findAll('input[data-category-id]').map((input) => input.attributes('data-category-id')))
      .toEqual([CUSTOM_CATEGORY_ID])
    expect(wrapper.text()).toContain(CUSTOM_CATEGORY.displayName)
    expect(wrapper.text()).not.toContain(SYSTEM_CATEGORY.displayName)
    expect(wrapper.text()).not.toContain(HIDDEN_CATEGORY.displayName)
  })

  it('keeps category conditions unchanged when a resource class is toggled', async () => {
    const initialConditions = makeConditions({
      categoryIds: [SYSTEM_CATEGORY_ID, HIDDEN_CATEGORY_ID, UNKNOWN_CATEGORY_ID],
    })
    const originalCategoryIds = [...initialConditions.categoryIds]
    const wrapper = mountControls({ conditions: initialConditions })
    const mangaButton = wrapper.get('[data-resource-class=\"manga\"]')

    expect(mangaButton.element.tagName).toBe('BUTTON')
    expect(mangaButton.attributes('type')).toBe('button')
    expect(mangaButton.attributes('aria-pressed')).toBe('false')
    await mangaButton.trigger('click')

    expect(wrapper.emitted('change')).toEqual([[{ resourceTypes: ['manga'] }]])
    expect(initialConditions.categoryIds).toEqual(originalCategoryIds)
    await wrapper.setProps({
      conditions: makeConditions({
        categoryIds: originalCategoryIds,
        resourceTypes: ['manga'],
      }),
    })
    expect(wrapper.get('[data-resource-class=\"manga\"]').attributes('aria-pressed')).toBe('true')
  })

  it('appends an opted-in custom category without dropping existing category IDs', async () => {
    const initialConditions = makeConditions({
      categoryIds: [SYSTEM_CATEGORY_ID, HIDDEN_CATEGORY_ID, UNKNOWN_CATEGORY_ID],
    })
    const originalCategoryIds = [...initialConditions.categoryIds]
    const wrapper = mountControls({
      conditions: initialConditions,
      categories: [SYSTEM_CATEGORY, CUSTOM_CATEGORY],
      customCategoryScope: true,
    })

    await wrapper.get('[data-more-filters-toggle]').trigger('click')
    await wrapper.get('[data-category-id=\"' + CUSTOM_CATEGORY_ID + '\"]').trigger('change')

    expect(wrapper.emitted('change')).toEqual([[
      { categoryIds: [SYSTEM_CATEGORY_ID, HIDDEN_CATEGORY_ID, UNKNOWN_CATEGORY_ID, CUSTOM_CATEGORY_ID] },
    ]])
    expect(initialConditions.categoryIds).toEqual(originalCategoryIds)
  })

  it('keeps selected categories and the active count after advanced filters collapse and reopen', async () => {
    const wrapper = mountControls({
      conditions: makeConditions({ categoryIds: [SYSTEM_CATEGORY_ID] }),
      categories: [SYSTEM_CATEGORY, CUSTOM_CATEGORY],
      customCategoryScope: true,
    })

    await wrapper.get('[data-more-filters-toggle]').trigger('click')
    await wrapper.get('[data-category-id=\"' + CUSTOM_CATEGORY_ID + '\"]').trigger('change')
    await wrapper.setProps({
      conditions: makeConditions({ categoryIds: [SYSTEM_CATEGORY_ID, CUSTOM_CATEGORY_ID] }),
    })

    const toggle = wrapper.get('[data-more-filters-toggle]')
    expect(toggle.get('.filter-active-count').text()).toBe('1')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.get('.filter-active-count').text()).toBe('1')
    expect(wrapper.find('[data-more-filters-content]').exists()).toBe(false)

    await toggle.trigger('click')

    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get<HTMLInputElement>('[data-category-id=\"' + CUSTOM_CATEGORY_ID + '\"]').element.checked).toBe(true)
    expect(toggle.get('.filter-active-count').text()).toBe('1')
    expect(wrapper.emitted('change')).toEqual([[
      { categoryIds: [SYSTEM_CATEGORY_ID, CUSTOM_CATEGORY_ID] },
    ]])
  })

  it('places the named Tag slot between resource classes and advanced filters', async () => {
    const wrapper = mountControls({ withTagsSlot: true })

    const resourceClasses = wrapper.get('.filter-group')
    const tagsSlot = wrapper.get('[data-search-taxonomy-tags-slot]')
    const advancedFilters = wrapper.get('.filter-more')

    expect(appearsBefore(resourceClasses.element, tagsSlot.element)).toBe(true)
    expect(appearsBefore(tagsSlot.element, advancedFilters.element)).toBe(true)
    expect(wrapper.findAll('.search-facet-panel')).toHaveLength(1)
  })

  it('shows the custom-category loading state without an empty-state message', async () => {
    const wrapper = mountControls({
      categoriesLoading: true,
      customCategoryScope: true,
    })
    await wrapper.get('[data-more-filters-toggle]').trigger('click')
    const fieldset = wrapper.get('.filter-more-content fieldset:first-child')

    expect(fieldset.get('[role=\"status\"]').text()).toBe('正在加载分类…')
    expect(fieldset.find('[data-category-id]').exists()).toBe(false)
    expect(fieldset.text()).not.toContain('暂无可用自定义分类')
  })

  it('shows the custom-category error and retries through the public event', async () => {
    const wrapper = mountControls({
      categoriesError: 'DATABASE_ERROR',
      customCategoryScope: true,
    })
    await wrapper.get('[data-more-filters-toggle]').trigger('click')
    const fieldset = wrapper.get('.filter-more-content fieldset:first-child')

    expect(fieldset.get('[role=\"alert\"]').text()).toContain('分类暂时无法加载')
    expect(fieldset.find('[data-category-id]').exists()).toBe(false)
    await fieldset.get('.filter-retry').trigger('click')
    expect(wrapper.emitted('retry')).toEqual([[]])
  })

  it('labels an empty custom scope as having no custom categories', async () => {
    const wrapper = mountControls({
      categories: [SYSTEM_CATEGORY, HIDDEN_CATEGORY],
      customCategoryScope: true,
    })
    await wrapper.get('[data-more-filters-toggle]').trigger('click')
    const fieldset = wrapper.get('.filter-more-content fieldset:first-child')

    expect(fieldset.text()).toContain('暂无可用自定义分类')
    expect(fieldset.find('[data-category-id]').exists()).toBe(false)
  })

  it('gives Tag loading state precedence over available facet actions', async () => {
    const wrapper = mountFacetPanel({
      facets: [FACET],
      searched: true,
      loading: true,
      total: 1,
    })

    expect(wrapper.get('[data-facet-state=\"loading\"]').text()).toContain('正在加载当前结果的标签')
    expect(wrapper.findAll('[data-facet-action]').length).toBe(0)
  })

  it('exposes one retry action for a Tag facet error', async () => {
    const wrapper = mountFacetPanel({
      facets: [FACET],
      searched: true,
      hasError: true,
      total: 1,
    })

    expect(wrapper.get('[data-facet-state=\"error\"]').text()).toContain('标签筛选项暂时无法加载')
    await wrapper.get('.sfp-retry').trigger('click')
    expect(wrapper.emitted('retry')).toEqual([[]])
    expect(wrapper.findAll('[data-facet-action]').length).toBe(0)
  })

  it('distinguishes a search with no results from results without available Tags', async () => {
    const noResults = mountFacetPanel({ searched: true, total: 0 })
    expect(noResults.get('[data-facet-state=\"no-results\"]').text()).toBe('当前没有搜索结果')
    disposeOwned(noResults)

    const noTags = mountFacetPanel({ searched: true, total: 4 })
    expect(noTags.get('[data-facet-state=\"no-tags\"]').text()).toBe('当前结果中没有可用标签')
  })

  it('forwards each Tag action once with the original facet and its matching count', async () => {
    const wrapper = mountFacetPanel({ facets: [FACET] })

    expect(wrapper.get('[data-facet-action=\"include\"]').attributes('data-facet-count')).toBe('3')
    expect(wrapper.get('[data-facet-action=\"any\"]').attributes('data-facet-count')).toBe('5')
    expect(wrapper.get('[data-facet-action=\"exclude\"]').attributes('data-facet-count')).toBe('1')

    await wrapper.get('[data-facet-action=\"include\"]').trigger('click')
    await wrapper.get('[data-facet-action=\"any\"]').trigger('click')
    await wrapper.get('[data-facet-action=\"exclude\"]').trigger('click')

    expect(wrapper.emitted('facet-include')).toEqual([[FACET]])
    expect(wrapper.emitted('facet-any')).toEqual([[FACET]])
    expect(wrapper.emitted('facet-exclude')).toEqual([[FACET]])
    expect(wrapper.emitted('retry')).toBeUndefined()
  })

  it('keeps the legacy Tag facet title when no current-scope title is supplied', () => {
    const wrapper = mountFacetPanel({ facets: [FACET] })

    expect(wrapper.attributes('aria-label')).toBe('继续筛选')
    expect(wrapper.get('.sfp-title').text()).toContain('继续筛选')
  })

  it('keeps selected system, hidden and unknown category conditions removable in the condition bar', async () => {
    const conditions = makeConditions({
      categoryIds: [SYSTEM_CATEGORY_ID, HIDDEN_CATEGORY_ID, UNKNOWN_CATEGORY_ID],
    })
    const originalConditions = structuredClone(conditions)
    const wrapper = mountConditionBar(conditions, [SYSTEM_CATEGORY, HIDDEN_CATEGORY])

    expect(wrapper.get('[data-condition-key=\"category:' + SYSTEM_CATEGORY_ID + '\"]')
      .get('.scb-chip-label').text()).toBe(SYSTEM_CATEGORY.displayName)
    expect(wrapper.get('[data-condition-key=\"category:' + UNKNOWN_CATEGORY_ID + '\"]')
      .get('.scb-chip-label').text()).toBe('未命名分类')
    expect(wrapper.get('[data-condition-key=\"category:' + HIDDEN_CATEGORY_ID + '\"]')
      .get('.scb-chip-label').text()).toBe(HIDDEN_CATEGORY.displayName)
    expect(wrapper.get('[data-condition-remove=\"category:' + SYSTEM_CATEGORY_ID + '\"]')
      .attributes('aria-label')).toBe('移除分类 ' + SYSTEM_CATEGORY.displayName)

    await wrapper.get('[data-condition-remove=\"category:' + SYSTEM_CATEGORY_ID + '\"]').trigger('click')

    expect(wrapper.emitted('remove-category')).toEqual([[SYSTEM_CATEGORY_ID]])
    expect(wrapper.find('[data-condition-key=\"category:' + HIDDEN_CATEGORY_ID + '\"]').exists()).toBe(true)
    expect(wrapper.find('[data-condition-key=\"category:' + UNKNOWN_CATEGORY_ID + '\"]').exists()).toBe(true)
    expect(conditions).toEqual(originalConditions)
  })

  it('wires custom scope and one current-scope Tag panel through the real SearchView', async () => {
    const { wrapper, api, getDisposerCalls } = await mountSearchView(
      [SYSTEM_CATEGORY, CUSTOM_CATEGORY, HIDDEN_CATEGORY],
      { categoryIds: [SYSTEM_CATEGORY_ID, HIDDEN_CATEGORY_ID, UNKNOWN_CATEGORY_ID] },
    )

    expect(api.searchQuery).toHaveBeenCalledTimes(1)
    expect(api.searchQuery.mock.calls[0]?.[0]).toMatchObject({
      categoryIds: [SYSTEM_CATEGORY_ID, HIDDEN_CATEGORY_ID, UNKNOWN_CATEGORY_ID],
    })

    const controls = wrapper.get('.search-filter-controls')
    const facetPanels = wrapper.findAll('.search-facet-panel')
    expect(facetPanels).toHaveLength(1)
    const facetPanel = facetPanels[0]
    expect(controls.element.contains(facetPanel.element)).toBe(true)
    expect(appearsBefore(controls.get('.filter-class-grid').element, facetPanel.element)).toBe(true)
    expect(appearsBefore(facetPanel.element, controls.get('.filter-more').element)).toBe(true)
    expect(facetPanel.attributes('aria-label')).toBe('当前范围的 Tag')
    expect(facetPanel.get('.sfp-title').text()).toContain('当前范围的 Tag')

    await controls.get('[data-more-filters-toggle]').trigger('click')
    expect(controls.findAll('input[data-category-id]').map((input) => input.attributes('data-category-id')))
      .toEqual([CUSTOM_CATEGORY_ID])

    const systemChip = wrapper.get('[data-condition-key=\"category:' + SYSTEM_CATEGORY_ID + '\"]')
    expect(systemChip.get('.scb-chip-label').text()).toBe(SYSTEM_CATEGORY.displayName)
    expect(wrapper.get('[data-condition-key=\"category:' + HIDDEN_CATEGORY_ID + '\"]')
      .get('.scb-chip-label').text()).toBe(HIDDEN_CATEGORY.displayName)
    expect(wrapper.get('[data-condition-key=\"category:' + UNKNOWN_CATEGORY_ID + '\"]')
      .get('.scb-chip-label').text()).toBe('未命名分类')

    await wrapper.get('[data-condition-remove=\"category:' + SYSTEM_CATEGORY_ID + '\"]').trigger('click')
    await flushPromises()
    await flushPromises()

    expect(api.searchQuery).toHaveBeenCalledTimes(2)
    expect(api.searchQuery.mock.calls[1]?.[0]).toMatchObject({
      categoryIds: [HIDDEN_CATEGORY_ID, UNKNOWN_CATEGORY_ID],
    })
    expect(wrapper.find('[data-condition-key=\"category:' + SYSTEM_CATEGORY_ID + '\"]').exists()).toBe(false)
    expect(wrapper.find('[data-condition-key=\"category:' + HIDDEN_CATEGORY_ID + '\"]').exists()).toBe(true)
    expect(wrapper.find('[data-condition-key=\"category:' + UNKNOWN_CATEGORY_ID + '\"]').exists()).toBe(true)

    disposeOwned(wrapper)
    expect(getDisposerCalls()).toBe(1)
  })

  it('provides the new hierarchy labels in all four search locales', () => {
    const locales = ['zh-CN', 'zh-TW', 'en', 'ja'] as const
    const translations = new Map<string, Record<string, any>>()
    for (const locale of locales) {
      const filePath = resolve(process.cwd(), 'src/locales', locale, 'search.json')
      translations.set(locale, JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, any>)
    }

    for (const locale of locales) {
      const search = translations.get(locale)!
      expect(typeof search.filters?.customCategories).toBe('string')
      expect(search.filters.customCategories.trim().length).toBeGreaterThan(0)
      expect(typeof search.filters?.customNoCategories).toBe('string')
      expect(search.filters.customNoCategories.trim().length).toBeGreaterThan(0)
      expect(typeof search.facet?.currentScopeTitle).toBe('string')
      expect(search.facet.currentScopeTitle.trim().length).toBeGreaterThan(0)
    }

    expect(translations.get('zh-CN')?.filters.customCategories).toBe('自定义分类范围')
    expect(translations.get('zh-CN')?.filters.customNoCategories).toBe('暂无可用自定义分类')
    expect(translations.get('zh-CN')?.facet.currentScopeTitle).toBe('当前范围的 Tag')
    expect(translations.get('zh-TW')?.filters.customCategories).toBe('自訂分類範圍')
    expect(translations.get('zh-TW')?.filters.customNoCategories).toBe('暫無可用自訂分類')
    expect(translations.get('zh-TW')?.facet.currentScopeTitle).toBe('目前範圍的 Tag')
  })
})
