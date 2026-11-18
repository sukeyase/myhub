import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import AppSearchField from '../../components/common/AppSearchField.vue'
import FilterSidebar from '../../components/FilterSidebar.vue'

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

function makeFilters() {
  return [{
    key: 'tags',
    title: '标签',
    items: [
      { name: '星海', count: 3 },
      { name: '云朵', count: 2 },
      { name: '常用', count: 1 },
    ],
    selected: ['星海'],
    excluded: ['云朵'],
  }]
}

function mountSidebar(): VueWrapper {
  wrapper = mount(FilterSidebar, {
    props: {
      filters: makeFilters(),
      scopeKey: 'games',
      scopeLabel: '游戏',
    },
  })
  return wrapper
}

function inputOf(subject: VueWrapper): HTMLInputElement {
  return subject.get<HTMLInputElement>('.tag-filter-search input').element
}

describe('FilterSidebar shared search', () => {
  it('renders the real themed loading state until the filters are ready', async () => {
    const subject = mountSidebar()
    await subject.setProps({ isLoading: true })

    expect(subject.get('.fun-loading__text').text()).toBe('正在加载筛选器...')
    expect(subject.get('.fun-loading__spinner').attributes('aria-hidden')).toBe('true')
    expect(subject.find('.tag-filter-search input').exists()).toBe(false)

    await subject.setProps({ isLoading: false })
    expect(subject.find('.fun-loading').exists()).toBe(false)
    expect(subject.find('.tag-filter-search input').exists()).toBe(true)
  })

  it('uses the real shared field and clears only the local tag query', async () => {
    const subject = mountSidebar()
    const searchField = subject.findComponent(AppSearchField)
    const input = inputOf(subject)

    expect(searchField.exists()).toBe(true)
    expect(subject.get('.tag-filter-search').classes()).toContain('tag-filter-search')
    expect(input.type).toBe('search')
    expect(input.getAttribute('autocomplete')).toBe('off')
    expect(input.getAttribute('aria-label')).toBeTruthy()
    expect(input.getAttribute('placeholder')).toBeTruthy()

    input.value = '星'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(subject.findAll('.filter-item-row')).toHaveLength(1)
    expect(subject.get('.filter-item-row').text()).toContain('星海')
    expect(subject.emitted('filter-select')).toBeUndefined()
    expect(subject.emitted('filter-exclude')).toBeUndefined()
    expect(subject.emitted('filter-clear')).toBeUndefined()

    const clear = subject.get<HTMLButtonElement>('.tag-filter-search__clear')
    expect(clear.attributes('aria-label')).toBeTruthy()
    await clear.trigger('click')

    expect(input.value).toBe('')
    expect(subject.findAll('.filter-item-row')).toHaveLength(3)
    expect(subject.get('[data-testid="tag-filter-candidate-0"]').classes()).toContain('filter-item-row--active')
    expect(subject.get('[data-testid="tag-filter-candidate-1"]').classes()).toContain('filter-item-row--excluded')
    expect(subject.emitted('filter-select')).toBeUndefined()
    expect(subject.emitted('filter-exclude')).toBeUndefined()
    expect(subject.emitted('filter-clear')).toBeUndefined()

    await subject.get('[data-testid="tag-filter-candidate-2"] .filter-item--include').trigger('click')
    await subject.get('[data-testid="tag-filter-candidate-0"] .filter-item-exclude').trigger('click')
    expect(subject.emitted('filter-select')).toEqual([[{ filterKey: 'tags', itemName: '常用' }]])
    expect(subject.emitted('filter-exclude')).toEqual([[{ filterKey: 'tags', itemName: '星海' }]])
  })

  it('commits Chinese composition to the local filter and resets it when scope changes', async () => {
    const subject = mountSidebar()
    const input = inputOf(subject)

    input.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    input.value = '星'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(subject.findAll('.filter-item-row')).toHaveLength(3)
    expect(subject.emitted('filter-select')).toBeUndefined()
    expect(subject.emitted('filter-exclude')).toBeUndefined()

    input.dispatchEvent(new Event('compositionend', { bubbles: true }))
    await nextTick()
    expect(subject.findAll('.filter-item-row')).toHaveLength(1)
    expect(subject.get('.filter-item-row').text()).toContain('星海')

    await subject.setProps({ scopeKey: 'folder-window' })
    expect(input.value).toBe('')
    expect(subject.findAll('.filter-item-row')).toHaveLength(3)
  })
})
