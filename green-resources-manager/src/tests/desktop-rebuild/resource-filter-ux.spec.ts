import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import ResourceFilterSummary from '../../components/resource-library/ResourceFilterSummary.vue'
import FilterSidebar from '../../components/FilterSidebar.vue'
import { createResourceFilterPresentation } from '../../components/resource-library/resourceFilterPresentation'
import i18n from '../../locales'

interface FilterGroup {
  key: string
  title: string
  items: Array<{ name: string; count: number }>
  selected: string[] | null
  excluded: string[] | null
}

const wrappers: VueWrapper[] = []
const presentations: ReturnType<typeof createResourceFilterPresentation>[] = []
const AppIconStub = defineComponent({
  props: ['name'],
  setup: (props) => () => h('span', { 'data-icon': props.name }),
})

afterEach(() => {
  wrappers.splice(0).reverse().forEach(wrapper => wrapper.unmount())
  presentations.splice(0).forEach(presentation => presentation.dispose())
})

function group(key: string, selected: string[] = [], excluded: string[] = []): FilterGroup {
  return { key, title: key, items: [{ name: 'first', count: 2 }, { name: 'second', count: 1 }], selected, excluded }
}

function mountControlled(initial: FilterGroup[], options: {
  sidebar?: boolean
  showTagOptions?: boolean
  scopeChangesOnClear?: boolean
  focusElsewhereOnAction?: boolean
  disguised?: boolean
} = {}) {
  const filters = ref(initial)
  const scopeKey = ref('games')
  const search = ref('kept search')
  const sort = ref('name-desc')
  const calls: Array<{ event: string; payload: unknown }> = []
  const presentation = createResourceFilterPresentation({
    isDisguiseModeEnabled: () => options.disguised ?? false,
    getDisguiseTag: () => Promise.resolve('公开标签'),
  })
  presentations.push(presentation)
  function moveFocus() {
    if (options.focusElsewhereOnAction) document.querySelector<HTMLInputElement>('[data-testid="independent-search"]')?.focus()
  }
  const Host = defineComponent({
    setup() {
      const toggle = (event: 'filter-select' | 'filter-exclude', payload: { filterKey: string; itemName: string }) => {
        calls.push({ event, payload })
        const filter = filters.value.find(filter => filter.key === payload.filterKey)
        if (!filter) return
        const key = event === 'filter-select' ? 'selected' : 'excluded'
        const current = filter[key] ?? []
        filter[key] = current.includes(payload.itemName)
          ? current.filter(name => name !== payload.itemName)
          : [...current, payload.itemName]
        moveFocus()
      }
      const clear = (key: string) => {
        calls.push({ event: 'filter-clear', payload: key })
        filters.value = filters.value.map(filter => filter.key === key ? { ...filter, selected: [], excluded: [] } : filter)
        if (options.scopeChangesOnClear) scopeKey.value = 'novels'
        moveFocus()
      }
      return () => {
        const sharedProps = {
          filters: filters.value,
          scopeKey: scopeKey.value,
          presentation,
          onFilterSelect: (payload: { filterKey: string; itemName: string }) => toggle('filter-select', payload),
          onFilterExclude: (payload: { filterKey: string; itemName: string }) => toggle('filter-exclude', payload),
          onFilterClear: clear,
        }
        const filterView = options.sidebar
          ? h(FilterSidebar, { ...sharedProps, showTagFilter: true })
          : h(ResourceFilterSummary, {
            ...sharedProps,
            showTagOptions: options.showTagOptions ?? true,
            collapsibleTagOptions: true,
          })
        return h('div', [
          h('input', { 'data-testid': 'independent-search', value: search.value }),
          h('select', { 'data-testid': 'independent-sort', value: sort.value }, [h('option', { value: 'name-desc' }, 'Descending')]),
          filterView,
        ])
      }
    },
  })
  const wrapper = mount(Host, { attachTo: document.body, global: { stubs: { AppIcon: AppIconStub } } })
  wrappers.push(wrapper)
  return { wrapper, filters, scopeKey, search, sort, calls }
}

async function activateFocused(wrapper: VueWrapper, selector: string) {
  const button = wrapper.get<HTMLButtonElement>(selector)
  button.element.focus()
  // Native keyboard activation is delivered as a click with detail zero.
  button.element.click()
  await nextTick()
  return button.element
}

describe('Resource filter controls: current conditions and keyboard continuity', () => {
  it('resets only active filter groups through their existing clear events and leaves search and sort intact', async () => {
    const { wrapper, filters, calls, search, sort } = mountControlled([
      group('tags', ['first'], ['missing candidate']),
      group('favorite', [], ['only favorite']),
      group('platform'),
    ])

    await activateFocused(wrapper, '[data-testid="filter-summary-reset-active"]')

    expect(calls).toEqual([
      { event: 'filter-clear', payload: 'tags' },
      { event: 'filter-clear', payload: 'favorite' },
    ])
    expect(filters.value.every(filter => !filter.selected?.length && !filter.excluded?.length)).toBe(true)
    expect(search.value).toBe('kept search')
    expect(sort.value).toBe('name-desc')
    expect(wrapper.get<HTMLInputElement>('[data-testid="independent-search"]').element.value).toBe('kept search')
    expect(wrapper.find('[data-testid="filter-summary-reset-active"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[data-testid="resource-filter-summary-tags-toggle"]').element)
  })

  it('retains the existing tag-only clear action and gives it no duplicate reset action', async () => {
    const { wrapper, calls } = mountControlled([group('tags', ['first'], ['second']), group('favorite')])

    expect(wrapper.find('[data-testid="filter-summary-reset-active"]').exists()).toBe(false)
    await activateFocused(wrapper, '[data-testid="filter-summary-clear-tags"]')

    expect(calls).toEqual([{ event: 'filter-clear', payload: 'tags' }])
    expect(document.activeElement).toBe(wrapper.get('[data-testid="resource-filter-summary-tags-toggle"]').element)
  })

  it('moves focus to the next condition, then to the previous condition, then to the tag disclosure', async () => {
    const { wrapper, calls } = mountControlled([group('tags', ['first', 'second'], ['last'])])

    await activateFocused(wrapper, '[data-testid="filter-summary-remove-tags-include-0"]')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="filter-summary-remove-tags-include-0"]').element)
    expect(document.activeElement?.getAttribute('aria-label')).toContain('second')

    await activateFocused(wrapper, '[data-testid="filter-summary-remove-tags-exclude-0"]')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="filter-summary-remove-tags-include-0"]').element)

    await activateFocused(wrapper, '[data-testid="filter-summary-remove-tags-include-0"]')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="resource-filter-summary-tags-toggle"]').element)
    expect(calls).toEqual([
      { event: 'filter-select', payload: { filterKey: 'tags', itemName: 'first' } },
      { event: 'filter-exclude', payload: { filterKey: 'tags', itemName: 'last' } },
      { event: 'filter-select', payload: { filterKey: 'tags', itemName: 'second' } },
    ])
  })

  it('does not steal focus moved by the event owner when a condition is removed or all filters are reset', async () => {
    const { wrapper } = mountControlled([group('tags', ['first']), group('favorite', ['favorite'])], { focusElsewhereOnAction: true })
    await activateFocused(wrapper, '[data-testid="filter-summary-remove-tags-include-0"]')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="independent-search"]').element)

    await activateFocused(wrapper, '[data-testid="filter-summary-reset-active"]')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="independent-search"]').element)
  })

  it('does not move focus into a new scope after the event owner navigates', async () => {
    const { wrapper, scopeKey } = mountControlled([group('tags', ['first'])], { scopeChangesOnClear: true })
    await activateFocused(wrapper, '[data-testid="filter-summary-clear-tags"]')
    expect(scopeKey.value).toBe('novels')
    expect(document.activeElement).not.toBe(wrapper.get('[data-testid="resource-filter-summary-tags-toggle"]').element)
  })

  it('returns the summary-only consumer to its accessible heading after its last condition is removed', async () => {
    const { wrapper } = mountControlled([group('tags', ['first'])], { showTagOptions: false })
    await activateFocused(wrapper, '[data-testid="filter-summary-remove-tags-include-0"]')
    expect(document.activeElement).toBe(wrapper.get('h2').element)
  })

  it('keeps exclude state distinguishable by its check icon and pressed state as well as its label', async () => {
    const { wrapper } = mountControlled([group('tags', [], ['first'])])
    const excluded = wrapper.get('[data-testid="tag-option-exclude-0"]')
    const neutral = wrapper.get('[data-testid="tag-option-exclude-1"]')
    expect(excluded.attributes('aria-pressed')).toBe('true')
    expect(excluded.get('[data-icon]').attributes('data-icon')).toBe('check-circle')
    expect(neutral.attributes('aria-pressed')).toBe('false')
    expect(neutral.get('[data-icon]').attributes('data-icon')).toBe('x-circle')
    expect(excluded.text()).toBeTruthy()
    expect(wrapper.get('.resource-filter-summary__tag-include-label').text()).toBeTruthy()
  })

  it('does not expose raw tag identities through new actions while disguise names are pending', async () => {
    const rawName = 'private-raw-tag-identity'
    const { wrapper } = mountControlled([group('tags', [rawName]), group('favorite', ['first'])], { disguised: true })
    expect(wrapper.html()).not.toContain(rawName)
    await nextTick()
    expect(wrapper.html()).not.toContain(rawName)
  })
})

describe('Filter sidebar: current group actions', () => {
  it('shows distinct empty messages for tag and non-tag filter groups', () => {
    const { wrapper } = mountControlled([
      { ...group('tags'), items: [] },
      { ...group('actors'), title: '演员筛选', items: [] },
      { ...group('series'), title: '系列筛选', items: [] },
    ], { sidebar: true })
    wrapper.get<HTMLDetailsElement>('details').element.open = true

    const tagMessage = 'views.resourceLibraryAggregate.emptyTagFacets'
    const groupMessage = 'views.resourceLibraryAggregate.emptyFilterFacets'
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      expect(i18n.global.te(groupMessage, locale)).toBe(true)
    }
    expect(wrapper.get('[data-testid="tag-filter-empty"]').text()).toBe(i18n.global.t(tagMessage))
    expect(wrapper.findAll('.more-filter-groups .no-filters').map(message => message.text()))
      .toEqual([i18n.global.t(groupMessage), i18n.global.t(groupMessage)])
    expect(i18n.global.t(groupMessage)).not.toBe(i18n.global.t(tagMessage))
  })

  it('restores group-clear focus to its first option and preserves other active groups', async () => {
    const { wrapper, filters, calls } = mountControlled([group('tags', ['first']), group('favorite', [], ['second'])], { sidebar: true })
    const details = wrapper.get<HTMLDetailsElement>('details')
    details.element.open = true
    await activateFocused(wrapper, '.more-filter-groups .btn-clear-filter')

    expect(calls).toEqual([{ event: 'filter-clear', payload: 'favorite' }])
    expect(filters.value[0]?.selected).toEqual(['first'])
    expect(document.activeElement).toBe(wrapper.get('.more-filter-groups .filter-item--include').element)
    expect(details.element.open).toBe(true)
  })

  it('shows checked exclude icons in both tag and other groups without changing normal include/exclude dispatch', async () => {
    const { wrapper, calls } = mountControlled([group('tags', [], ['first']), group('favorite', [], ['second'])], { sidebar: true })
    const tagExclude = wrapper.get('[data-testid="tag-filter-candidate-0"] .filter-item-exclude')
    const otherExclude = wrapper.findAll('.more-filter-groups .filter-item-exclude')[1]!
    expect(tagExclude.attributes('aria-pressed')).toBe('true')
    expect(tagExclude.get('[data-icon]').attributes('data-icon')).toBe('check-circle')
    expect(otherExclude.attributes('aria-pressed')).toBe('true')
    expect(otherExclude.get('[data-icon]').attributes('data-icon')).toBe('check-circle')

    await otherExclude.trigger('click')
    expect(calls).toEqual([{ event: 'filter-exclude', payload: { filterKey: 'favorite', itemName: 'second' } }])
    expect(otherExclude.attributes('aria-pressed')).toBe('false')
    expect(otherExclude.get('[data-icon]').attributes('data-icon')).toBe('x-circle')
  })
})
