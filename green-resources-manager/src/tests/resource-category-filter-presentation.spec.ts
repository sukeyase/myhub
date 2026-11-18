import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import FilterSidebar from '../components/FilterSidebar.vue'
import ResourceFilterSummary from '../components/resource-library/ResourceFilterSummary.vue'
import {
  createResourceFilterPresentation,
  RESOURCE_FILTER_HIDDEN_LABEL,
} from '../components/resource-library/resourceFilterPresentation'

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolvePromise: (value: T) => void = () => {}
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve })
  return { promise, resolve: (value) => resolvePromise(value) }
}

const AppIconStub = defineComponent({
  name: 'AppIcon',
  setup() {
    return () => h('span', { 'aria-hidden': 'true' })
  },
})
const FunLoadingStub = defineComponent({ template: '<span />' })

const wrappers: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

function track<T extends VueWrapper>(wrapper: T): T {
  wrappers.push(wrapper)
  return wrapper
}

describe('resource category filter presentation', () => {
  it('returns source names only when disguise mode is off and resolves names after enabling it', async () => {
    const getDisguiseTag = vi.fn(async (rawName: string) => `伪装-${rawName}`)
    const presentation = createResourceFilterPresentation({
      getDisguiseTag,
      isDisguiseModeEnabled: () => false,
      initialScopeKey: 'games',
    })

    expect(presentation.displayName('校園')).toBe('校園')
    expect(getDisguiseTag).not.toHaveBeenCalled()

    presentation.setDisguiseMode(true)
    expect(presentation.displayName('校園')).toBe(RESOURCE_FILTER_HIDDEN_LABEL)
    await flushPromises()
    expect(presentation.displayName('校園')).toBe('伪装-校園')
    presentation.dispose()
  })

  it('keeps a safe label after rejection or an identity disguise result', async () => {
    const rejected = vi.fn(() => Promise.reject(new Error('controlled failure')))
    const presentation = createResourceFilterPresentation({
      getDisguiseTag: rejected,
      isDisguiseModeEnabled: () => true,
    })

    expect(presentation.displayName('隐私标签')).toBe(RESOURCE_FILTER_HIDDEN_LABEL)
    await flushPromises()
    expect(presentation.displayName('隐私标签')).toBe(RESOURCE_FILTER_HIDDEN_LABEL)
    expect(rejected).toHaveBeenCalledTimes(1)

    const identity = createResourceFilterPresentation({
      getDisguiseTag: async (rawName) => rawName,
      isDisguiseModeEnabled: () => true,
    })
    expect(identity.displayName('另一隐私标签')).toBe(RESOURCE_FILTER_HIDDEN_LABEL)
    await flushPromises()
    expect(identity.displayName('另一隐私标签')).toBe(RESOURCE_FILTER_HIDDEN_LABEL)
    presentation.dispose()
    identity.dispose()
  })

  it('ignores an older scope result after the new scope resolves', async () => {
    const gamesResult = deferred<unknown>()
    const novelsResult = deferred<unknown>()
    const requests = [gamesResult, novelsResult]
    const presentation = createResourceFilterPresentation({
      getDisguiseTag: vi.fn(() => requests.shift()?.promise ?? Promise.resolve('unused')),
      isDisguiseModeEnabled: () => true,
      initialScopeKey: 'games',
    })

    expect(presentation.displayName('same raw label')).toBe(RESOURCE_FILTER_HIDDEN_LABEL)
    presentation.setScopeKey('novels')
    expect(presentation.displayName('same raw label')).toBe(RESOURCE_FILTER_HIDDEN_LABEL)
    novelsResult.resolve('小说伪装名')
    await flushPromises()
    gamesResult.resolve('游戏伪装名')
    await flushPromises()

    expect(presentation.displayName('same raw label')).toBe('小说伪装名')
    presentation.dispose()
  })

  it('shows the no-tag state separately from a nonempty list with no query matches', () => {
    const presentation = createResourceFilterPresentation({ isDisguiseModeEnabled: () => false })
    const wrapper = track(mount(FilterSidebar, {
      props: {
        filters: [{ key: 'tags', title: 'Tag 筛选', items: [], selected: [], excluded: [] }],
        scopeKey: 'games',
        scopeLabel: '游戏',
        presentation,
      },
      global: { stubs: { AppIcon: AppIconStub, FunLoading: FunLoadingStub } },
    }))

    expect(wrapper.find('[data-testid="tag-filter-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tag-filter-no-match"]').exists()).toBe(false)
    expect(wrapper.find('.tag-filter-search input').exists()).toBe(true)
    presentation.dispose()
  })

  it('keeps candidate information separate and both explicit actions preserve filter event identity', async () => {
    const presentation = createResourceFilterPresentation({ isDisguiseModeEnabled: () => false })
    const wrapper = track(mount(FilterSidebar, {
      props: {
        filters: [
          { key: 'tags', title: '标签', items: [{ name: 'Studio One', count: 3 }], selected: ['Studio One'], excluded: [] },
          { key: 'authors', title: '作者', items: [{ name: 'QA 合成作者', count: 2 }], selected: [], excluded: ['QA 合成作者'] },
        ],
        scopeKey: 'games',
        scopeLabel: '游戏',
        presentation,
      },
      global: { stubs: { AppIcon: AppIconStub, FunLoading: FunLoadingStub } },
    }))
    const rows = wrapper.findAll('.filter-item-row')

    expect(rows).toHaveLength(2)
    expect(rows[0]?.find('.filter-item-info .filter-name').text()).toBe('Studio One')
    expect(rows[1]?.find('.filter-item-info .filter-name').text()).toBe('QA 合成作者')
    expect(rows.every(row => row.find('.filter-item--include').exists() && row.find('.filter-item-exclude').exists())).toBe(true)
    const tagInclude = rows[0]!.find('.filter-item--include')
    const tagExclude = rows[0]!.find('.filter-item-exclude')
    const authorInclude = rows[1]!.find('.filter-item--include')
    const authorExclude = rows[1]!.find('.filter-item-exclude')
    expect(tagInclude.attributes('aria-pressed')).toBe('true')
    expect(tagInclude.classes()).toContain('active')
    expect(tagInclude.classes()).not.toContain('excluded')
    expect(tagExclude.attributes('aria-pressed')).toBe('false')
    expect(tagExclude.classes()).not.toContain('filter-item-exclude--active')
    expect(authorInclude.attributes('aria-pressed')).toBe('false')
    expect(authorInclude.classes()).not.toContain('active')
    expect(authorInclude.classes()).not.toContain('excluded')
    expect(authorInclude.find('.exclude-indicator').exists()).toBe(false)
    expect(authorExclude.attributes('aria-pressed')).toBe('true')
    expect(authorExclude.classes()).toContain('filter-item-exclude--active')

    await tagInclude.trigger('click')
    await tagExclude.trigger('click')
    await authorInclude.trigger('click')
    await authorExclude.trigger('click')

    expect(wrapper.emitted('filter-select')).toEqual([
      [{ filterKey: 'tags', itemName: 'Studio One' }],
      [{ filterKey: 'authors', itemName: 'QA 合成作者' }],
    ])
    expect(wrapper.emitted('filter-exclude')).toEqual([
      [{ filterKey: 'tags', itemName: 'Studio One' }],
      [{ filterKey: 'authors', itemName: 'QA 合成作者' }],
    ])
    presentation.dispose()
  })

  it('keeps long candidate and selected labels fully reachable in their controls and summary', () => {
    const longTag = '长标签内容'.repeat(32)
    const presentation = createResourceFilterPresentation({ isDisguiseModeEnabled: () => false })
    const filters = [{ key: 'tags', title: 'Tag 筛选', items: [{ name: longTag, count: 2 }], selected: [longTag], excluded: [] }]
    const sidebar = track(mount(FilterSidebar, {
      props: { filters, scopeKey: 'games', scopeLabel: '游戏', presentation },
      global: { stubs: { AppIcon: AppIconStub, FunLoading: FunLoadingStub } },
    }))
    const summary = track(mount(ResourceFilterSummary, {
      props: { filters, scopeKey: 'games', presentation },
      global: { stubs: { AppIcon: AppIconStub } },
    }))

    expect(sidebar.find('.filter-item-info .filter-name').text()).toBe(longTag)
    expect(sidebar.find('.filter-item--include').attributes('title')).toContain(longTag)
    expect(summary.find('.resource-filter-summary__name').text()).toBe(longTag)
    expect(summary.find('.resource-filter-summary__remove').attributes('aria-label')).toContain(longTag)
    presentation.dispose()
  })

  it('searches candidate labels by the resolved disguise and hides their source in accessible labels', async () => {
    const rawTag = 'raw-private-tag'
    const pending = deferred<unknown>()
    const getDisguiseTag = vi.fn(() => pending.promise)
    const previousSettings = window.localStorage.getItem('butter-manager-settings')
    window.localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
    const presentation = createResourceFilterPresentation({
      getDisguiseTag,
      isDisguiseModeEnabled: () => true,
      initialScopeKey: 'games',
    })
    const wrapper = track(mount(FilterSidebar, {
      props: {
        filters: [{ key: 'tags', title: 'Tag 筛选', items: [{ name: rawTag, count: 1 }], selected: [], excluded: [] }],
        scopeKey: 'games',
        scopeLabel: '游戏',
        presentation,
      },
      global: { stubs: { AppIcon: AppIconStub, FunLoading: FunLoadingStub } },
    }))

    try {
      const initialInfoElement = wrapper.find('.filter-item-info').element
      const candidate = wrapper.find('.filter-item--include')
      expect(initialInfoElement.textContent).toContain(RESOURCE_FILTER_HIDDEN_LABEL)
      expect(wrapper.html()).not.toContain(rawTag)
      expect(candidate.attributes('aria-label')).not.toContain(rawTag)
      expect(candidate.attributes('title')).not.toContain(rawTag)

      const search = wrapper.find<HTMLInputElement>('.tag-filter-search input')
      await search.setValue('化名')
      expect(wrapper.find('[data-testid="tag-filter-no-match"]').exists()).toBe(true)
      expect(wrapper.find('.filter-item-info').exists()).toBe(false)
      expect(wrapper.element.contains(initialInfoElement)).toBe(false)
      pending.resolve('化名-私密标签')
      await flushPromises()
      const resolvedInfo = wrapper.find('.filter-item-info')
      expect(resolvedInfo.exists()).toBe(true)
      expect(wrapper.element.contains(initialInfoElement)).toBe(false)
      expect(resolvedInfo.find('.filter-name').text()).toBe('化名-私密标签')
      expect(wrapper.find('[data-testid="tag-filter-no-match"]').exists()).toBe(false)
      expect(wrapper.html()).not.toContain(rawTag)
      const resolvedCandidate = wrapper.find('.filter-item--include')
      expect(resolvedCandidate.attributes('aria-label')).toContain('化名-私密标签')
      expect(resolvedCandidate.attributes('title')).toContain('化名-私密标签')
      expect(getDisguiseTag).toHaveBeenCalledTimes(1)
      expect(getDisguiseTag).toHaveBeenCalledWith(rawTag)
    } finally {
      if (previousSettings === null) window.localStorage.removeItem('butter-manager-settings')
      else window.localStorage.setItem('butter-manager-settings', previousSettings)
      presentation.dispose()
    }
  })

  it('keeps selected and excluded names hidden while pending, then removes them with raw event identity', async () => {
    const pending = deferred<unknown>()
    const rawIncluded = 'secret-tag-include'
    const rawExcluded = 'secret-tag-exclude'
    const presentation = createResourceFilterPresentation({
      getDisguiseTag: vi.fn(() => pending.promise),
      isDisguiseModeEnabled: () => true,
      initialScopeKey: 'games',
    })
    const wrapper = track(mount(ResourceFilterSummary, {
      props: {
        filters: [
          { key: 'tags', title: 'Tag 筛选', items: [], selected: [rawIncluded], excluded: [rawExcluded] },
        ],
        scopeKey: 'games',
        presentation,
      },
      global: { stubs: { AppIcon: AppIconStub } },
    }))

    expect(wrapper.text()).toContain(RESOURCE_FILTER_HIDDEN_LABEL)
    expect(wrapper.html()).not.toContain(rawIncluded)
    expect(wrapper.html()).not.toContain(rawExcluded)
    for (const button of wrapper.findAll('.resource-filter-summary__remove')) {
      expect(button.attributes('aria-label')).not.toContain(rawIncluded)
      expect(button.attributes('aria-label')).not.toContain(rawExcluded)
      expect(button.attributes('title')).not.toContain(rawIncluded)
      expect(button.attributes('title')).not.toContain(rawExcluded)
    }

    await wrapper.find('[data-testid="filter-summary-remove-tags-include-0"]').trigger('click')
    expect(wrapper.emitted('filter-select')).toEqual([[{ filterKey: 'tags', itemName: rawIncluded }]])
    await wrapper.find('[data-testid="filter-summary-remove-tags-exclude-0"]').trigger('click')
    expect(wrapper.emitted('filter-exclude')).toEqual([[{ filterKey: 'tags', itemName: rawExcluded }]])
    pending.resolve('已伪装显示名')
    await flushPromises()
    expect(wrapper.text()).toContain('已伪装显示名')
    expect(wrapper.html()).not.toContain(rawIncluded)
    expect(wrapper.html()).not.toContain(rawExcluded)
    for (const button of wrapper.findAll('.resource-filter-summary__remove')) {
      expect(button.attributes('aria-label')).toContain('已伪装显示名')
      expect(button.attributes('title')).toContain('已伪装显示名')
    }
    presentation.dispose()
  })

  it('does not restart disguise requests or accept late results after disposal', async () => {
    const pending = deferred<unknown>()
    const getDisguiseTag = vi.fn(() => pending.promise)
    const presentation = createResourceFilterPresentation({
      getDisguiseTag,
      isDisguiseModeEnabled: () => true,
    })

    expect(presentation.displayName('private label')).toBe(RESOURCE_FILTER_HIDDEN_LABEL)
    presentation.dispose()
    pending.resolve('too late')
    await flushPromises()
    expect(presentation.displayName('private label')).toBe(RESOURCE_FILTER_HIDDEN_LABEL)
    expect(getDisguiseTag).toHaveBeenCalledTimes(1)
  })
})
