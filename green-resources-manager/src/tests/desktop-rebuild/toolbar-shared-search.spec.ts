import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import AppSearchField from '../../components/common/AppSearchField.vue'
import Toolbar from '../../components/Toolbar.vue'
import i18n from '../../locales'

const searchItem = { type: 'search', action: 'search', placeholder: 'Search resources' }
type ToolbarSearchFixtureProps = {
  items: Array<typeof searchItem>
  searchQuery: string
}

let wrapper: VueWrapper | undefined
let mountHost: HTMLDivElement | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  mountHost?.remove()
  mountHost = undefined
})

function mountToolbar(query = 'initial query') {
  mountHost = document.createElement('div')
  document.body.appendChild(mountHost)
  const mounted = mount(Toolbar, {
    props: { searchQuery: query, items: [searchItem], sortOptions: [] },
    attachTo: mountHost,
    global: {
      stubs: {
        AppIcon: true,
        'fun-button': true,
        FunButton: true,
        LayoutControl: true,
      },
    },
  })
  wrapper = mounted
  return mounted
}

function toolbarSearchProps(subject: VueWrapper): ToolbarSearchFixtureProps {
  return subject.props() as ToolbarSearchFixtureProps
}

describe('Toolbar shared search field', () => {
  it('shows the compact sort value while retaining the full option labels', async () => {
    const subject = mountToolbar()
    await subject.setProps({
      items: [searchItem, { type: 'sort' }],
      sortBy: 'name-asc',
      sortOptions: [
        { id: 'name-asc', label: '按名称排序' },
        { id: 'name-desc', label: '按名称排序（降序）' },
      ],
    })
    const trigger = subject.get('[role="combobox"]')
    expect(trigger.text()).toBe('名称升')
    expect(trigger.attributes('aria-label')).toContain('按名称排序')
    await trigger.trigger('click')
    expect(document.body.querySelector('[role="listbox"]')?.textContent).toContain('按名称排序（降序）')
    await trigger.trigger('keydown', { key: 'ArrowDown' })
    await trigger.trigger('keydown', { key: 'Enter' })
    expect(subject.emitted('update:sortBy')).toEqual([['name-desc']])
    await subject.setProps({ sortBy: 'name-desc' })
    expect(trigger.text()).toBe('名称降')
  })

  it('lets both resource searches use the shared field and clear-button focus styles', () => {
    const toolbar = readFileSync('src/components/Toolbar.vue', 'utf8')
    const folderTree = readFileSync('src/components/resource-library/ResourceLibraryFolderTree.vue', 'utf8')
    const libraryShell = readFileSync('src/styles/components/library-shell.scss', 'utf8')
    const field = readFileSync('src/components/common/AppSearchField.vue', 'utf8')

    expect(toolbar).toMatch(/<AppSearchField\b[^>]*class="grm-desktop-toolbar__search"[^>]*clear-button-class="grm-desktop-toolbar__search-clear"/)
    expect(folderTree).toMatch(/<AppSearchField\b[^>]*class="resource-library-folder-tree__search"[^>]*clear-button-class="resource-library-folder-tree__search-clear"/)
    expect(field).toMatch(/\.app-search-field:focus-within:not\(\.app-search-field--disabled\)\s*\{[^}]*box-shadow:/)
    expect(field).toMatch(/\.app-search-field__clear:focus-visible\s*\{[^}]*outline-offset:\s*-0\.125rem/)
    expect(libraryShell).not.toMatch(/\.grm-desktop-toolbar__search\s*\{[^}]*box-shadow:/)
    expect(toolbar).not.toContain(':deep(button):focus-visible')
  })

  it('keeps search and clear ownership in Toolbar while the shared field stays controlled', async () => {
    const subject = mountToolbar()
    const field = subject.getComponent(AppSearchField)
    const input = subject.get<HTMLInputElement>('.grm-desktop-toolbar__search-input')
    const consumerSearchItem = toolbarSearchProps(subject).items[0]

    expect(subject.find('.grm-desktop-toolbar__search').exists()).toBe(true)
    expect(subject.find('.grm-desktop-toolbar__search-icon').classes()).toContain('app-search-field__leading-icon')
    expect(input.classes()).toContain('app-search-field__input')
    expect(input.element.value).toBe('initial query')
    expect(input.attributes('type')).toBe('text')
    expect(input.attributes('placeholder')).toBe(searchItem.placeholder)
    expect(input.attributes('aria-label')).toBe(searchItem.placeholder)
    expect(field.props('modelValue')).toBe('initial query')
    expect(field.props('inputClass')).toBe('grm-desktop-toolbar__search-input')
    expect(field.props('clearButtonClass')).toBe('grm-desktop-toolbar__search-clear')
    expect(field.props('leadingIconClass')).toBe('grm-desktop-toolbar__search-icon')

    await subject.setProps({ searchQuery: 'external query' })
    expect(input.element.value).toBe('external query')
    expect(subject.emitted('search')).toBeUndefined()

    input.element.value = 'next query'
    const inputEvent = new Event('input', { bubbles: true })
    input.element.dispatchEvent(inputEvent)
    expect(field.emitted('input')?.[0]?.[0]).toBe(inputEvent)
    expect(field.emitted('update:modelValue')).toEqual([['next query']])
    expect(subject.emitted('update:searchQuery')).toEqual([['next query']])
    const searchEvents = subject.emitted('search')
    expect(searchEvents).toHaveLength(1)
    const inputSearch = searchEvents?.[0]?.[0] as { value: string; item: unknown }
    expect(inputSearch.value).toBe('next query')
    expect(inputSearch.item).toBe(consumerSearchItem)
    expect(field.emitted('search')).toBeUndefined()
    expect(field.emitted('clear')).toBeUndefined()

    await subject.setProps({ searchQuery: 'next query' })
    expect(input.element.value).toBe('next query')
    expect(field.props('modelValue')).toBe('next query')

    const clearButton = subject.get<HTMLButtonElement>('.grm-desktop-toolbar__search-clear')
    expect(clearButton.attributes('type')).toBe('button')
    expect(clearButton.attributes('aria-label')).toBe(i18n.global.t('search.clearSearch'))
    expect(clearButton.classes()).toContain('app-search-field__clear')

    const clearEvent = new MouseEvent('click', { bubbles: true })
    clearButton.element.dispatchEvent(clearEvent)
    await nextTick()
    expect(field.emitted('clear')?.[0]?.[0]).toBe(clearEvent)
    expect(field.emitted('update:modelValue')).toEqual([['next query']])
    expect(subject.emitted('update:searchQuery')).toEqual([['next query'], ['']])
    const allSearchEvents = subject.emitted('search')
    expect(allSearchEvents).toHaveLength(2)
    const clearSearch = allSearchEvents?.[1]?.[0] as { value: string; item: unknown }
    expect(clearSearch.value).toBe('')
    expect(clearSearch.item).toBe(consumerSearchItem)
    expect(input.element.value).toBe('')
    expect(document.activeElement).toBe(input.element)
    expect(field.emitted('search')).toBeUndefined()

    clearButton.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(subject.emitted('update:searchQuery')).toEqual([['next query'], ['']])
    expect(subject.emitted('search')).toHaveLength(2)
  })

  it('does not query when native v-model emits an unchanged composition-end input', () => {
    const subject = mountToolbar()
    const input = subject.get<HTMLInputElement>('.grm-desktop-toolbar__search-input')

    input.element.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    input.element.dispatchEvent(new Event('compositionend', { bubbles: true }))

    expect(subject.emitted('update:searchQuery')).toBeUndefined()
    expect(subject.emitted('search')).toBeUndefined()
  })

  it('keeps a changed Chinese composition commit when no interim input event arrives', () => {
    const subject = mountToolbar()
    const input = subject.get<HTMLInputElement>('.grm-desktop-toolbar__search-input')
    const consumerSearchItem = toolbarSearchProps(subject).items[0]

    input.element.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    input.element.value = '中文查询'
    input.element.dispatchEvent(new Event('compositionend', { bubbles: true }))

    expect(subject.emitted('update:searchQuery')).toEqual([['中文查询']])
    const events = subject.emitted('search')
    expect(events).toHaveLength(1)
    const payload = events?.[0]?.[0] as { value: string; item: unknown }
    expect(payload.value).toBe('中文查询')
    expect(payload.item).toBe(consumerSearchItem)
  })

  it('deduplicates an interim composition input and native commit while the parent prop is delayed', async () => {
    const subject = mountToolbar()
    const input = subject.get<HTMLInputElement>('.grm-desktop-toolbar__search-input')
    const consumerSearchItem = toolbarSearchProps(subject).items[0]

    input.element.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    input.element.value = '中文查询'
    input.element.dispatchEvent(new Event('input', { bubbles: true }))
    expect(toolbarSearchProps(subject).searchQuery).toBe('initial query')
    expect(subject.emitted('update:searchQuery')).toEqual([['中文查询']])
    const beforeCommit = subject.emitted('search')
    expect(beforeCommit).toHaveLength(1)
    expect((beforeCommit?.[0]?.[0] as { value: string }).value).toBe('中文查询')
    expect((beforeCommit?.[0]?.[0] as { item: unknown }).item).toBe(consumerSearchItem)

    input.element.dispatchEvent(new Event('compositionend', { bubbles: true }))
    expect(subject.emitted('update:searchQuery')).toEqual([['中文查询']])
    expect(subject.emitted('search')).toHaveLength(1)

    await subject.setProps({ searchQuery: '中文查询' })
    expect(input.element.value).toBe('中文查询')
  })

  it('allows the original query again after clear', async () => {
    const subject = mountToolbar('atlas')
    const input = subject.get<HTMLInputElement>('.grm-desktop-toolbar__search-input')

    subject.get<HTMLButtonElement>('.grm-desktop-toolbar__search-clear').element.click()
    expect(subject.emitted('update:searchQuery')).toEqual([['']])
    await subject.setProps({ searchQuery: '' })

    input.element.value = 'atlas'
    input.element.dispatchEvent(new Event('input', { bubbles: true }))
    expect(subject.emitted('update:searchQuery')).toEqual([[''], ['atlas']])
    const events = subject.emitted('search')
    expect(events).toHaveLength(2)
    expect((events?.[0]?.[0] as { value: string }).value).toBe('')
    expect((events?.[1]?.[0] as { value: string }).value).toBe('atlas')
  })

  it('does not let a prior composition suppress input after an external prop update', async () => {
    const subject = mountToolbar()
    const input = subject.get<HTMLInputElement>('.grm-desktop-toolbar__search-input')

    input.element.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    input.element.value = '中文查询'
    input.element.dispatchEvent(new Event('input', { bubbles: true }))
    input.element.dispatchEvent(new Event('compositionend', { bubbles: true }))
    expect(subject.emitted('search')).toHaveLength(1)

    await subject.setProps({ searchQuery: 'external query' })
    expect(input.element.value).toBe('external query')
    input.element.value = '中文查询'
    input.element.dispatchEvent(new Event('input', { bubbles: true }))

    const events = subject.emitted('search')
    expect(events).toHaveLength(2)
    expect((events?.[0]?.[0] as { value: string }).value).toBe('中文查询')
    expect((events?.[1]?.[0] as { value: string }).value).toBe('中文查询')
  })
})
