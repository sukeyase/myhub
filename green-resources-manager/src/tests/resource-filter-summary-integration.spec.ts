import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, onBeforeUnmount, ref } from 'vue'
import FilterSidebar from '../components/FilterSidebar.vue'
import ResourceFilterSummary from '../components/resource-library/ResourceFilterSummary.vue'
import { createResourceFilterPresentation } from '../components/resource-library/resourceFilterPresentation'
import { pageConfigLoader, type PageConfig } from '../configs/pages/PageConfigLoader'
import { useResourceFilter } from '../composables/useResourceFilter'

interface TestResource {
  name: { value: string }
  tags: { value: string[] }
  fileExists: { value: boolean }
  resourceType: string
  isFavorite: { value: boolean }
}

const testPageConfig: PageConfig = {
  id: 'games',
  name: '游戏',
  icon: 'icon:game',
  settingsKey: 'games',
  defaultPageSize: 20,
  resourceTypes: ['Game'],
  displayLayoutConfig: { minWidth: 1, maxWidth: 2000 },
  sortOptions: [{ id: 'name-asc', label: '名称升序', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: 'search', title: '空', description: '空', buttonText: '', buttonAction: '' },
  toolbarConfig: { items: [], sortOptions: [], pageType: 'games' },
  dialogConfig: { addTitle: '', editTitle: '', addButtonText: '', editButtonText: '' },
  filterConfig: [{
    key: 'tags',
    title: '标签筛选',
    filterType: 'resourceField',
    params: { resource: 'Game', field: 'tags' },
    isArray: true,
  }],
}

const AppIconStub = defineComponent({ template: '<span aria-hidden="true" />' })
const FunLoadingStub = defineComponent({ template: '<span />' })
const wrappers: VueWrapper[] = []

type DynamicFilterMethod = (...args: string[]) => unknown

function isDynamicFilterMethod(value: unknown): value is DynamicFilterMethod {
  return typeof value === 'function'
}

const FilterSurfaceHarness = defineComponent({
  components: { FilterSidebar, ResourceFilterSummary },
  setup() {
    const items = ref<TestResource[]>([
      { name: { value: 'Asset Alpha' }, tags: { value: ['轻小说', '校园'] }, fileExists: { value: false }, resourceType: 'game', isFavorite: { value: false } },
      { name: { value: 'Asset Beta' }, tags: { value: ['轻小说'] }, fileExists: { value: false }, resourceType: 'game', isFavorite: { value: false } },
      { name: { value: 'Asset Gamma' }, tags: { value: ['校园', '悬疑'] }, fileExists: { value: false }, resourceType: 'game', isFavorite: { value: false } },
      { name: { value: 'Asset Delta' }, tags: { value: ['校园'] }, fileExists: { value: false }, resourceType: 'game', isFavorite: { value: false } },
    ])
    const searchQuery = ref('asset')
    const sortBy = ref('name-asc')
    const filterEngine = useResourceFilter(items, searchQuery, sortBy, 'games')
    filterEngine.extractAllFilters()
    const filters = computed(() => filterEngine.getFilterData().filters)
    const filteredNames = computed(() => filterEngine.filteredItems.value.map((item) => item.name.value).join('|'))
    const presentation = createResourceFilterPresentation({ isDisguiseModeEnabled: () => false, initialScopeKey: 'games' })

    function dispatch(event: 'filter-select' | 'filter-exclude' | 'filter-clear', value: { filterKey: string; itemName: string } | string): void {
      const filterKey = typeof value === 'string' ? value : value.filterKey
      const itemName = typeof value === 'string' ? '' : value.itemName
      const prefix = event === 'filter-select' ? 'filterBy' : event === 'filter-exclude' ? 'excludeBy' : 'clear'
      const methodName = `${prefix}${filterKey.charAt(0).toUpperCase()}${filterKey.slice(1)}${event === 'filter-clear' ? 'Filter' : ''}`
      const methodCandidate: unknown = Object.entries(filterEngine).find(([name]) => name === methodName)?.[1]
      if (!isDynamicFilterMethod(methodCandidate)) throw new Error(`Missing useResourceFilter method: ${methodName}`)
      if (event === 'filter-clear') methodCandidate()
      else methodCandidate(itemName)
    }

    dispatch('filter-select', { filterKey: 'tags', itemName: '轻小说' })
    dispatch('filter-select', { filterKey: 'tags', itemName: '校园' })
    dispatch('filter-exclude', { filterKey: 'tags', itemName: '悬疑' })
    dispatch('filter-select', { filterKey: 'missing-resources', itemName: '丢失的资源' })
    onBeforeUnmount(() => presentation.dispose())

    return { filters, filteredNames, searchQuery, sortBy, presentation, dispatch }
  },
  template: `
    <main
      :data-filtered-names="filteredNames"
      :data-search-query="searchQuery"
      :data-sort-by="sortBy"
    >
      <FilterSidebar
        :filters="filters"
        scope-key="games"
        scope-label="游戏"
        :presentation="presentation"
        @filter-select="dispatch('filter-select', $event)"
        @filter-exclude="dispatch('filter-exclude', $event)"
        @filter-clear="dispatch('filter-clear', $event)"
      />
      <ResourceFilterSummary
        :filters="filters"
        scope-key="games"
        :presentation="presentation"
        @filter-select="dispatch('filter-select', $event)"
        @filter-exclude="dispatch('filter-exclude', $event)"
        @filter-clear="dispatch('filter-clear', $event)"
      />
    </main>
  `,
})

beforeEach(() => {
  vi.spyOn(pageConfigLoader, 'getPageConfig').mockReturnValue(testPageConfig)
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

describe('resource filter summary integration', () => {
  it('keeps hidden selections removable and clears only tags through the real filter event methods', async () => {
    const wrapper = mount(FilterSurfaceHarness, {
      global: { stubs: { AppIcon: AppIconStub, FunLoading: FunLoadingStub } },
    })
    wrappers.push(wrapper)

    expect(wrapper.attributes('data-filtered-names')).toBe('Asset Alpha')
    expect(wrapper.attributes('data-search-query')).toBe('asset')
    expect(wrapper.attributes('data-sort-by')).toBe('name-asc')
    expect(wrapper.findAll('.more-filter-groups .filter-section')).toHaveLength(2)

    const tagSearch = wrapper.find<HTMLInputElement>('.tag-filter-search input')
    await tagSearch.setValue('no candidate')
    expect(wrapper.find('[data-testid="tag-filter-no-match"]').exists()).toBe(true)

    const summary = wrapper.findComponent(ResourceFilterSummary)
    expect(summary.findAll('.resource-filter-summary__condition')).toHaveLength(4)
    expect(summary.text()).toContain('轻小说')
    expect(summary.text()).toContain('校园')
    expect(summary.text()).toContain('悬疑')
    expect(summary.text()).toContain('丢失的资源')

    await summary.find('[data-testid="filter-summary-remove-tags-include-0"]').trigger('click')
    await flushPromises()
    expect(wrapper.attributes('data-filtered-names')).toBe('Asset Alpha|Asset Delta')
    expect(summary.text()).not.toContain('轻小说')
    expect(summary.text()).toContain('校园')
    expect(summary.text()).toContain('悬疑')
    expect(summary.text()).toContain('丢失的资源')

    await summary.find('[data-testid="filter-summary-remove-tags-exclude-0"]').trigger('click')
    await flushPromises()
    expect(wrapper.attributes('data-filtered-names')).toBe('Asset Alpha|Asset Delta|Asset Gamma')
    expect(summary.text()).not.toContain('悬疑')
    expect(summary.text()).toContain('校园')
    expect(summary.text()).toContain('丢失的资源')

    await summary.find('[data-testid="filter-summary-clear-tags"]').trigger('click')
    await flushPromises()
    expect(wrapper.attributes('data-filtered-names')).toBe('Asset Alpha|Asset Beta|Asset Delta|Asset Gamma')
    expect(summary.findAll('.resource-filter-summary__condition')).toHaveLength(1)
    expect(summary.text()).toContain('丢失的资源')
    expect(wrapper.attributes('data-search-query')).toBe('asset')
    expect(wrapper.attributes('data-sort-by')).toBe('name-asc')
  })
})
