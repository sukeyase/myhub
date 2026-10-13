import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import SearchFacetPanel from '../components/SearchFacetPanel.vue'
import SearchFilterControls from '../components/search/SearchFilterControls.vue'
import type { CategoryRecord } from '../types/category'
import type { SearchConditions, SearchFacet } from '../types/search'

const CLASS_OPTIONS = [
  { key: 'manga', resourceTypes: ['manga'] },
  { key: 'sound', resourceTypes: ['audio', 'audioFolder'] },
]

const CATEGORY: CategoryRecord = {
  id: 'custom-search-filter-test',
  kind: 'custom',
  displayName: '资料整理',
  icon: '',
  color: '',
  description: '',
  allowedResourceTypes: [],
  parentId: null,
  sortOrder: 0,
  isHidden: false,
  version: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const FACET: SearchFacet = {
  tagCanonical: 'story',
  tagDisplay: '故事',
  includeCount: 3,
  anyCount: 5,
  excludeCount: 1,
}

type MountedWrapper = { unmount: () => void }
type OwnedMount = { wrapper: MountedWrapper; host: HTMLElement }
const ownedMounts = new Set<OwnedMount>()
const originalLanguage = getCurrentLanguage()
let externalSentinel: HTMLElement | null = null

function mountWithOwnedHost<T extends MountedWrapper>(factory: (host: HTMLElement) => T): T {
  const host = document.createElement('div')
  document.body.appendChild(host)
  try {
    const wrapper = factory(host)
    ownedMounts.add({ wrapper, host })
    return wrapper
  } catch (error) {
    host.remove()
    throw error
  }
}

function dispose<T extends MountedWrapper>(wrapper: T): void {
  const owner = Array.from(ownedMounts).find((entry) => entry.wrapper === wrapper)
  if (!owner) throw new Error('Cannot dispose a wrapper without its owned host')
  try {
    wrapper.unmount()
  } finally {
    try {
      owner.host.remove()
    } finally {
      ownedMounts.delete(owner)
    }
  }
  if (owner.host.isConnected) throw new Error('Owned mount host remained connected after cleanup')
}

function conditions(overrides: Partial<SearchConditions> = {}): SearchConditions {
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

function mountControls(overrides: {
  conditions?: SearchConditions
  categories?: readonly CategoryRecord[]
  categoriesLoading?: boolean
  categoriesError?: string
} = {}) {
  return mountWithOwnedHost((host) => mount(SearchFilterControls, {
    props: {
      conditions: overrides.conditions ?? conditions(),
      categories: overrides.categories ?? [],
      categoriesLoading: overrides.categoriesLoading ?? false,
      categoriesError: overrides.categoriesError ?? '',
      resourceClassOptions: CLASS_OPTIONS,
    },
    global: { plugins: [i18n as any] },
    attachTo: host,
  }))
}

function mountFacets(props: {
  facets?: SearchFacet[]
  searched?: boolean
  loading?: boolean
  hasError?: boolean
  total?: number
} = {}) {
  return mountWithOwnedHost((host) => mount(SearchFacetPanel, {
    props,
    global: { plugins: [i18n as any] },
    attachTo: host,
  }))
}

beforeEach(() => {
  setLanguage('zh-CN')
  externalSentinel = document.createElement('span')
  externalSentinel.dataset.searchFilterControlsSentinel = 'preserve'
  document.body.appendChild(externalSentinel)
})

afterEach(() => {
  let cleanupFailed = false
  let cleanupError: unknown
  let sentinelPreserved = false
  try {
    for (const owner of Array.from(ownedMounts).reverse()) {
      try {
        dispose(owner.wrapper)
      } catch (error) {
        if (!cleanupFailed) cleanupError = error
        cleanupFailed = true
      }
    }
  } finally {
    sentinelPreserved = externalSentinel !== null
      && externalSentinel.isConnected
      && document.body.contains(externalSentinel)
    try {
      externalSentinel?.remove()
    } finally {
      externalSentinel = null
      setLanguage(originalLanguage)
    }
  }
  if (cleanupFailed) throw cleanupError
  expect(ownedMounts.size).toBe(0)
  expect(sentinelPreserved).toBe(true)
})

describe('Search filter presentation components', () => {
  it('exposes selected and partial resource classes and clears only the clicked class group', async () => {
    const wrapper = mountControls({
      conditions: conditions({ resourceTypes: ['manga', 'audio'] }),
    })
    try {
      const manga = wrapper.find('[data-resource-class="manga"]')
      const sound = wrapper.find('[data-resource-class="sound"]')

      expect(manga.element.tagName).toBe('BUTTON')
      expect(manga.attributes('type')).toBe('button')
      expect(manga.attributes('data-selection-state')).toBe('selected')
      expect(manga.attributes('aria-pressed')).toBe('true')
      expect(sound.attributes('data-selection-state')).toBe('partial')
      expect(sound.attributes('aria-pressed')).toBe('mixed')

      await sound.trigger('click')
      expect(wrapper.emitted('change')![0]).toEqual([{ resourceTypes: ['manga'] }])
    } finally {
      dispose(wrapper)
    }

    const emptySelection = mountControls()
    try {
      await emptySelection.find('[data-resource-class="sound"]').trigger('click')
      expect(emptySelection.emitted('change')![0]).toEqual([{ resourceTypes: ['audio', 'audioFolder'] }])
    } finally {
      dispose(emptySelection)
    }
  })

  it('keeps the more-filters disclosure, category selection and retry events on the real controls', async () => {
    const wrapper = mountControls({
      conditions: conditions({ categoryIds: [CATEGORY.id], favorite: true }),
      categories: [CATEGORY],
    })
    try {
      const toggle = wrapper.find('[data-more-filters-toggle]')
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(toggle.find('.filter-active-count').text()).toBe('2')

      await toggle.trigger('click')
      expect(toggle.attributes('aria-expanded')).toBe('true')
      expect(wrapper.find('#search-more-filters').exists()).toBe(true)
      expect(wrapper.find<HTMLInputElement>('[data-category-id]').element.checked).toBe(true)
      await wrapper.find('[data-category-id]').trigger('change')
      expect(wrapper.emitted('change')![0]).toEqual([{ categoryIds: [] }])
      await toggle.trigger('click')
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(wrapper.find('#search-more-filters').exists()).toBe(false)
    } finally {
      dispose(wrapper)
    }

    const loading = mountControls({ categoriesLoading: true })
    try {
      await loading.find('[data-more-filters-toggle]').trigger('click')
      expect(loading.find('[role="status"]').exists()).toBe(true)
      expect(loading.find('[data-category-id]').exists()).toBe(false)
    } finally {
      dispose(loading)
    }

    const failed = mountControls({ categoriesError: 'unavailable' })
    try {
      await failed.find('[data-more-filters-toggle]').trigger('click')
      expect(failed.find('[role="alert"]').exists()).toBe(true)
      await failed.find('.filter-retry').trigger('click')
      expect(failed.emitted('retry')).toEqual([[]])
    } finally {
      dispose(failed)
    }

    const empty = mountControls()
    try {
      await empty.find('[data-more-filters-toggle]').trigger('click')
      expect(empty.find('.filter-muted').exists()).toBe(true)
    } finally {
      dispose(empty)
    }
  })

  it('shows Tag facets only when the current result state can supply them', async () => {
    const idle = mountFacets()
    try {
      expect(idle.find('.search-facet-panel').exists()).toBe(false)
    } finally {
      dispose(idle)
    }

    const loading = mountFacets({ loading: true })
    try {
      expect(loading.find('[data-facet-state="loading"]').exists()).toBe(true)
    } finally {
      dispose(loading)
    }

    const failed = mountFacets({ searched: true, hasError: true })
    try {
      expect(failed.find('[data-facet-state="error"]').exists()).toBe(true)
      await failed.find('.sfp-retry').trigger('click')
      expect(failed.emitted('retry')).toEqual([[]])
    } finally {
      dispose(failed)
    }

    const noResults = mountFacets({ searched: true, total: 0 })
    try {
      expect(noResults.find('[data-facet-state="no-results"]').exists()).toBe(true)
    } finally {
      dispose(noResults)
    }

    const noTags = mountFacets({ searched: true, total: 4 })
    try {
      expect(noTags.find('[data-facet-state="no-tags"]').exists()).toBe(true)
    } finally {
      dispose(noTags)
    }

    const available = mountFacets({ facets: [FACET] })
    try {
      expect(available.find('[data-facet-tag="story"]').exists()).toBe(true)
      expect(available.find('.sfp-kind').text()).toBe('标签')
      expect(available.find('[data-facet-action="include"]').attributes('data-facet-count')).toBe('3')
      expect(available.find('[data-facet-action="any"]').attributes('data-facet-count')).toBe('5')
      expect(available.find('[data-facet-action="exclude"]').attributes('data-facet-count')).toBe('1')
      expect(available.findAll('.sfp-btn')).toHaveLength(3)
    } finally {
      dispose(available)
    }
  })
})
