import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ResourceFilterSummary from '../../components/resource-library/ResourceFilterSummary.vue'
import {
  createResourceFilterPresentation,
  type ResourceFilterPresentation,
} from '../../components/resource-library/resourceFilterPresentation'
import i18n from '../../locales'

interface FilterItem {
  name: string
  count: number
}

interface FilterGroup {
  key: string
  title: string
  items: FilterItem[]
  selected: string[] | null
  excluded: string[] | null
}

interface SummaryOptions {
  scopeKey?: string
  showTagOptions?: boolean
  collapsibleTagOptions?: boolean
  isLoading?: boolean
}

const AppIconStub = defineComponent({
  name: 'AppIcon',
  props: {
    name: { type: String, default: '' },
    decorative: { type: Boolean, default: false },
    size: { type: Number, default: 16 },
  },
  setup(props) {
    return () => h('span', {
      'data-icon': props.name,
      'aria-hidden': props.decorative ? 'true' : undefined,
      'data-size': props.size,
    })
  },
})

const mountedWrappers: VueWrapper<any>[] = []
const presentations: ResourceFilterPresentation[] = []

function tagGroup(
  items: FilterItem[] = [],
  selected: string[] | null = [],
  excluded: string[] | null = [],
): FilterGroup {
  return { key: 'tags', title: '标签筛选', items, selected, excluded }
}

function makePresentation(scopeKey = 'games'): ResourceFilterPresentation {
  const presentation = createResourceFilterPresentation({
    initialScopeKey: scopeKey,
    isDisguiseModeEnabled: () => false,
  })
  presentations.push(presentation)
  return presentation
}

function track<T extends VueWrapper<any>>(wrapper: T): T {
  mountedWrappers.push(wrapper)
  return wrapper
}

function mountSummary(
  filters: FilterGroup[],
  options: SummaryOptions = {},
): { wrapper: VueWrapper<any>; presentation: ResourceFilterPresentation } {
  const presentation = makePresentation(options.scopeKey ?? 'games')
  const wrapper = track(mount(ResourceFilterSummary, {
    attachTo: document.body,
    props: {
      filters,
      scopeKey: options.scopeKey ?? 'games',
      presentation,
      ...(options.showTagOptions === undefined ? {} : { showTagOptions: options.showTagOptions }),
      ...(options.collapsibleTagOptions === undefined ? {} : { collapsibleTagOptions: options.collapsibleTagOptions }),
      ...(options.isLoading === undefined ? {} : { isLoading: options.isLoading }),
    },
    global: { stubs: { AppIcon: AppIconStub } },
  }))
  return { wrapper, presentation }
}

function isVisible(element: Element): boolean {
  let current: Element | null = element
  while (current) {
    if (current.hasAttribute('hidden')) return false
    if (current instanceof HTMLElement && current.style.display === 'none') return false
    current = current.parentElement
  }
  return true
}

function textFor(key: string): string {
  return String(i18n.global.t(key))
}

function unmountTracked(wrapper: VueWrapper<any>): void {
  wrapper.unmount()
  const index = mountedWrappers.indexOf(wrapper)
  if (index >= 0) mountedWrappers.splice(index, 1)
}

afterEach(() => {
  const errors: unknown[] = []
  for (const wrapper of mountedWrappers.splice(0).reverse()) {
    try {
      wrapper.unmount()
    } catch (error) {
      errors.push(error)
    }
  }
  for (const presentation of presentations.splice(0)) {
    try {
      presentation.dispose()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length > 0) throw new Error(`ResourceFilterSummary cleanup recorded ${errors.length} error(s)`)
})

describe('desktop rebuild: ResourceFilterSummary tag disclosure', () => {
  it('keeps default and existing showTagOptions callers in their original presentation', () => {
    const defaultSummary = mountSummary([tagGroup([{ name: 'available', count: 2 }])]).wrapper

    expect(defaultSummary.find('.resource-filter-summary__empty').exists()).toBe(true)
    expect(defaultSummary.find('.resource-filter-summary__tag-options').exists()).toBe(false)
    expect(defaultSummary.find('[data-testid="resource-filter-summary-tags-toggle"]').exists()).toBe(false)

    const legacyExpanded = mountSummary(
      [tagGroup([{ name: 'available', count: 2 }])],
      { showTagOptions: true },
    ).wrapper
    const candidates = legacyExpanded.find('[data-testid="resource-filter-summary-tag-candidates"]')

    expect(legacyExpanded.find('[data-testid="resource-filter-summary-tags-toggle"]').exists()).toBe(false)
    expect(candidates.exists()).toBe(true)
    expect(isVisible(candidates.element)).toBe(true)
    expect(candidates.findAll('[role="listitem"]')).toHaveLength(1)
  })

  it('starts collapsed with the real count and expands all candidates with complete include and exclude actions', async () => {
    const longLastName = '最後の完全なTag名'.repeat(12)
    const items = Array.from({ length: 15 }, (_, index) => ({
      name: `tag-${index + 1}`,
      count: index + 1,
    }))
    items.push({ name: longLastName, count: 16 })
    const { wrapper } = mountSummary([tagGroup(items)], {
      showTagOptions: true,
      collapsibleTagOptions: true,
    })
    const toggle = wrapper.find('[data-testid="resource-filter-summary-tags-toggle"]')
    const region = wrapper.find('[data-testid="resource-filter-summary-tag-region"]')
    const candidates = wrapper.find('[data-testid="resource-filter-summary-tag-candidates"]')

    expect(toggle.element.tagName).toBe('BUTTON')
    expect(toggle.attributes('type')).toBe('button')
    expect(toggle.classes()).toEqual(expect.arrayContaining(['fun-button--sm', 'fun-button--soft', 'fun-button--block']))
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-controls')).toBe(region.attributes('id'))
    expect(region.attributes('id')).not.toBe('')
    expect(region.attributes('role')).toBe('group')
    expect(toggle.find('.resource-filter-summary__tag-toggle-label').text())
      .toBe(textFor('views.resourceLibraryAggregate.tagsTitle'))
    expect(toggle.find('.resource-filter-summary__tag-toggle-count').text()).toBe('16')
    expect(toggle.find('[data-icon]').attributes('data-icon')).toBe('chevron-right')
    expect(candidates.exists()).toBe(true)
    expect(isVisible(candidates.element)).toBe(false)

    await toggle.trigger('click')

    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.find('[data-icon]').attributes('data-icon')).toBe('chevron-down')
    expect(isVisible(candidates.element)).toBe(true)
    expect(candidates.findAll('[role="listitem"]')).toHaveLength(16)
    const includes = candidates.findAll('.resource-filter-summary__tag-include')
    const excludes = candidates.findAll('.resource-filter-summary__tag-exclude')
    const lastInclude = includes[includes.length - 1]
    const lastExclude = excludes[excludes.length - 1]
    if (!lastInclude || !lastExclude) throw new Error('Expected include and exclude actions for the last real candidate')
    expect(lastInclude.text()).toContain(longLastName)
    expect(lastInclude.attributes('title')).toContain(longLastName)

    await lastInclude.trigger('click')
    await lastExclude.trigger('click')

    expect(wrapper.emitted('filter-select')).toEqual([[
      { filterKey: 'tags', itemName: longLastName },
    ]])
    expect(wrapper.emitted('filter-exclude')).toEqual([[
      { filterKey: 'tags', itemName: longLastName },
    ]])

    const summarySource = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceFilterSummary.vue'), 'utf8')
    const toggleRule = summarySource.match(/\.resource-filter-summary__tag-toggle\s*\{([^}]*)\}/s)?.[1] ?? ''
    expect(toggleRule).toMatch(/min-height:\s*var\(--tag-toggle-height, var\(--button-height\)\);/)
    expect(toggleRule).toMatch(/white-space:\s*normal;/)
    const contentRule = summarySource.match(/\.resource-filter-summary__tag-toggle :deep\(\.fun-button__content\)\s*\{([^}]*)\}/s)?.[1] ?? ''
    expect(contentRule).toMatch(/flex-wrap:\s*wrap;/)
    const coarseToggleRule = summarySource.match(/@media\s*\(pointer:\s*coarse\)\s*\{\s*\.resource-filter-summary__tag-toggle\s*\{([^}]*)\}/s)?.[1] ?? ''
    expect(coarseToggleRule).toMatch(/--tag-toggle-height:\s*44px;/)
  })

  it('preserves the loading disclosure and switches to one compact message when loading finishes', async () => {
    const loading = mountSummary([], {
      showTagOptions: true,
      collapsibleTagOptions: true,
      isLoading: true,
    }).wrapper
    const loadingToggle = loading.find('[data-testid="resource-filter-summary-tags-toggle"]')

    expect(loading.find('.resource-filter-summary__tag-options').attributes('aria-busy')).toBe('true')
    expect(loadingToggle.find('.resource-filter-summary__tag-toggle-status').text())
      .toBe(textFor('search.facet.loading'))
    expect(loading.find('[data-testid="resource-filter-summary-tags-loading"]').exists()).toBe(true)
    expect(isVisible(loading.find('[data-testid="resource-filter-summary-tags-loading"]').element)).toBe(false)
    await loadingToggle.trigger('click')
    expect(loading.find('[data-testid="resource-filter-summary-tags-loading"]').text())
      .toBe(textFor('search.facet.loading'))

    await loading.setProps({ filters: [tagGroup()], isLoading: false })

    expect(loading.classes()).toContain('resource-filter-summary--compact')
    expect(loading.find('[data-testid="resource-filter-summary-tags-toggle"]').exists()).toBe(false)
    expect(loading.find('[data-testid="resource-filter-summary-tag-region"]').exists()).toBe(false)
    const empty = loading.findAll('[data-testid="resource-filter-summary-tags-empty"]')
    expect(empty).toHaveLength(1)
    const emptyMessageKey = 'views.resourceLibraryAggregate.emptyTagFacets'
    expect(i18n.global.te(emptyMessageKey)).toBe(true)
    expect(empty[0]!.text()).toBe(textFor(emptyMessageKey))
    expect(empty[0]!.text()).not.toBe(emptyMessageKey)
    expect(isVisible(empty[0]!.element)).toBe(true)

    await loading.setProps({ filters: [tagGroup([{ name: 'ready', count: 1 }])] })
    expect(loading.classes()).not.toContain('resource-filter-summary--compact')
    expect(loading.find('[data-testid="resource-filter-summary-tags-toggle"]').exists()).toBe(true)
    expect(loading.find('[data-testid="resource-filter-summary-tags-empty"]').exists()).toBe(false)
  })

  it('keeps selected include and exclude conditions removable and clearable while collapsed', async () => {
    const { wrapper } = mountSummary([
      tagGroup(
        [{ name: 'available-tag', count: 3 }],
        ['selected-tag'],
        ['excluded-tag'],
      ),
    ], { showTagOptions: true, collapsibleTagOptions: true })

    expect(isVisible(wrapper.find('.resource-filter-summary__condition').element)).toBe(true)
    expect(wrapper.text()).toContain('selected-tag')
    expect(wrapper.text()).toContain('excluded-tag')
    expect(wrapper.find('[data-testid="resource-filter-summary-tag-candidates"]').exists()).toBe(true)
    expect(isVisible(wrapper.find('[data-testid="resource-filter-summary-tag-candidates"]').element)).toBe(false)

    await wrapper.find('[data-testid="filter-summary-remove-tags-include-0"]').trigger('click')
    await wrapper.find('[data-testid="filter-summary-remove-tags-exclude-0"]').trigger('click')
    await wrapper.find('[data-testid="filter-summary-clear-tags"]').trigger('click')

    expect(wrapper.emitted('filter-select')).toEqual([[
      { filterKey: 'tags', itemName: 'selected-tag' },
    ]])
    expect(wrapper.emitted('filter-exclude')).toEqual([[
      { filterKey: 'tags', itemName: 'excluded-tag' },
    ]])
    expect(wrapper.emitted('filter-clear')).toEqual([['tags']])
  })

  it('folds and reopens without filter events and follows a new scope without clearing selected conditions', async () => {
    const { wrapper, presentation } = mountSummary([
      tagGroup(
        [{ name: 'game-only', count: 1 }],
        ['kept-include'],
        ['kept-exclude'],
      ),
    ], { showTagOptions: true, collapsibleTagOptions: true, scopeKey: 'games' })
    const toggle = wrapper.find('[data-testid="resource-filter-summary-tags-toggle"]')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.emitted('filter-select')).toBeUndefined()
    expect(wrapper.emitted('filter-exclude')).toBeUndefined()
    expect(wrapper.emitted('filter-clear')).toBeUndefined()

    presentation.setScopeKey('novels')
    await wrapper.setProps({
      scopeKey: 'novels',
      filters: [tagGroup(
        [{ name: 'novel-only', count: 5 }],
        ['kept-include'],
        ['kept-exclude'],
      )],
    })

    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.text()).toContain('novel-only')
    expect(wrapper.text()).toContain('kept-include')
    expect(wrapper.text()).toContain('kept-exclude')
    expect(wrapper.text()).not.toContain('game-only')
    expect(wrapper.emitted('filter-select')).toBeUndefined()
    expect(wrapper.emitted('filter-exclude')).toBeUndefined()
    expect(wrapper.emitted('filter-clear')).toBeUndefined()
  })

  it('keeps disclosure state and aria-controls ids independent for two instances and unmounts both cleanly', async () => {
    const firstPresentation = makePresentation('games')
    const secondPresentation = makePresentation('novels')
    const Host = defineComponent({
      setup() {
        return () => h('div', [
          h(ResourceFilterSummary, {
            filters: [tagGroup([{ name: 'first-instance-tag', count: 1 }])],
            scopeKey: 'games',
            presentation: firstPresentation,
            showTagOptions: true,
            collapsibleTagOptions: true,
          }),
          h(ResourceFilterSummary, {
            filters: [tagGroup([{ name: 'second-instance-tag', count: 1 }])],
            scopeKey: 'novels',
            presentation: secondPresentation,
            showTagOptions: true,
            collapsibleTagOptions: true,
          }),
        ])
      },
    })
    const host = track(mount(Host, {
      attachTo: document.body,
      global: { stubs: { AppIcon: AppIconStub } },
    }))
    const summaries = host.findAllComponents(ResourceFilterSummary)
    const first = summaries[0]
    const second = summaries[1]
    if (!first || !second) throw new Error('Expected two real ResourceFilterSummary instances')
    const firstToggle = first.find('[data-testid="resource-filter-summary-tags-toggle"]')
    const secondToggle = second.find('[data-testid="resource-filter-summary-tags-toggle"]')
    const firstRegionId = firstToggle.attributes('aria-controls')
    const secondRegionId = secondToggle.attributes('aria-controls')
    if (!firstRegionId || !secondRegionId) throw new Error('Expected each disclosure button to control an identified region')

    expect(firstRegionId).not.toBe(secondRegionId)
    expect(firstRegionId).toBe(first.find('[data-testid="resource-filter-summary-tag-region"]').attributes('id'))
    expect(secondRegionId).toBe(second.find('[data-testid="resource-filter-summary-tag-region"]').attributes('id'))
    expect(document.getElementById(firstRegionId)).toBe(first.find('[data-testid="resource-filter-summary-tag-region"]').element)
    expect(document.getElementById(secondRegionId)).toBe(second.find('[data-testid="resource-filter-summary-tag-region"]').element)

    await firstToggle.trigger('click')
    expect(firstToggle.attributes('aria-expanded')).toBe('true')
    expect(secondToggle.attributes('aria-expanded')).toBe('false')
    expect(isVisible(first.find('[data-testid="resource-filter-summary-tag-candidates"]').element)).toBe(true)
    expect(isVisible(second.find('[data-testid="resource-filter-summary-tag-candidates"]').element)).toBe(false)

    unmountTracked(host)
    expect(host.element.isConnected).toBe(false)
    expect(document.getElementById(firstRegionId)).toBeNull()
    expect(document.getElementById(secondRegionId)).toBeNull()
  })
})
