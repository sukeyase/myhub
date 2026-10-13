import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import Toolbar from '../../components/Toolbar.vue'
import { setLanguage } from '../../locales'

const searchItem = { type: 'search', action: 'search', placeholder: 'Search resources' }
const wrappers: VueWrapper[] = []
function toolbar(query = 'atlas') {
  const wrapper = mount(Toolbar, {
    props: { searchQuery: query, items: [searchItem], sortOptions: [] },
    attachTo: document.body,
    global: { stubs: { 'fun-button': true, LayoutControl: true } },
  })
  wrappers.push(wrapper)
  return wrapper
}
beforeEach(() => setLanguage('en'))
afterEach(() => { wrappers.splice(0).forEach(w => w.unmount()); document.body.innerHTML = '' })
const inputOf = (wrapper: VueWrapper) => wrapper.find<HTMLInputElement>('.grm-desktop-toolbar__search-input')

describe('toolbar clear search', () => {
  it('shows a named non-submit clear button only for a nonempty query', async () => {
    const wrapper = toolbar('')
    expect(wrapper.find('.grm-desktop-toolbar__search-clear').exists()).toBe(false)
    await wrapper.setProps({ searchQuery: 'atlas' })
    const button = wrapper.find('.grm-desktop-toolbar__search-clear')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-label')).toBe('Clear search')
    await wrapper.setProps({ searchQuery: '' })
    expect(wrapper.find('.grm-desktop-toolbar__search-clear').exists()).toBe(false)
  })
  it('clears once by pointer, restores input focus, and leaves unrelated settings alone', async () => {
    const wrapper = toolbar()
    const button = wrapper.find('.grm-desktop-toolbar__search-clear')
    await button.trigger('click')
    expect(inputOf(wrapper).element.value).toBe('')
    expect(document.activeElement).toBe(inputOf(wrapper).element)
    expect(wrapper.emitted('update:searchQuery')).toEqual([['']])
    expect(wrapper.emitted('search')).toEqual([[{ value: '', item: searchItem }]])
    // Parent prop forwarding can be delayed until nextTick; repeated clear is still a no-op.
    await button.trigger('click')
    expect(wrapper.emitted('search')).toHaveLength(1)
    for (const event of ['update:sortBy', 'sort-changed', 'toggle-multi-select', 'button-click', 'update:scale']) {
      expect(wrapper.emitted(event)).toBeUndefined()
    }
  })
  it('handles nonempty Escape once without closing a parent, while empty Escape bubbles', async () => {
    const wrapper = toolbar()
    const input = inputOf(wrapper)
    input.element.focus()
    const parentEscape = vi.fn()
    wrapper.element.addEventListener('keydown', parentEscape)
    const first = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.element.dispatchEvent(first)
    expect(first.defaultPrevented).toBe(true)
    expect(parentEscape).not.toHaveBeenCalled()
    expect(wrapper.emitted('search')).toHaveLength(1)
    const held = new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true, cancelable: true })
    input.element.dispatchEvent(held)
    expect(held.defaultPrevented).toBe(true)
    expect(parentEscape).not.toHaveBeenCalled()
    await input.trigger('keyup', { key: 'Escape' })
    const second = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.element.dispatchEvent(second)
    expect(second.defaultPrevented).toBe(false)
    expect(parentEscape).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('search')).toHaveLength(1)
    expect(document.activeElement).toBe(input.element)
  })
  it('does not clear an IME composition, including engines without isComposing on Escape', async () => {
    const wrapper = toolbar()
    const input = inputOf(wrapper)
    await input.trigger('keydown', { key: 'Escape', isComposing: true })
    await input.trigger('keydown', { key: 'Escape', keyCode: 229 })
    await input.trigger('compositionstart')
    await input.trigger('keydown', { key: 'Escape' })
    expect(input.element.value).toBe('atlas')
    expect(wrapper.emitted('search')).toBeUndefined()
    await input.trigger('compositionend')
    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('search')).toHaveLength(1)
    expect(input.element.value).toBe('')
  })
  it('preserves ordinary input/Enter behavior and supports a new query after clearing', async () => {
    const wrapper = toolbar()
    const input = inputOf(wrapper)
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('search')).toBeUndefined()
    await input.trigger('keydown', { key: 'Escape' })
    await wrapper.setProps({ searchQuery: '' })
    await input.setValue('new query')
    expect(wrapper.emitted('update:searchQuery')).toEqual([[''], ['new query']])
    await wrapper.setProps({ searchQuery: 'new query' })
    await wrapper.find('.grm-desktop-toolbar__search-clear').trigger('click')
    expect(wrapper.emitted('update:searchQuery')).toEqual([[''], ['new query'], ['']])
    expect(wrapper.emitted('search')).toHaveLength(3)
  })
  it('never submits or resets a containing form when clearing', async () => {
    const wrapper = toolbar()
    const form = document.createElement('form')
    document.body.appendChild(form)
    form.appendChild(wrapper.element)
    const submit = vi.fn(event => event.preventDefault())
    const reset = vi.fn(event => event.preventDefault())
    form.addEventListener('submit', submit)
    form.addEventListener('reset', reset)
    wrapper.find<HTMLButtonElement>('.grm-desktop-toolbar__search-clear').element.click()
    await nextTick()
    expect(submit).not.toHaveBeenCalled()
    expect(reset).not.toHaveBeenCalled()
    expect(wrapper.emitted('search')).toHaveLength(1)
  })
  it('uses existing localized labels in all four supported languages', async () => {
    const wrapper = toolbar()
    for (const [language, expected] of [['en', 'Clear search'], ['zh-CN', '清空搜索'], ['zh-TW', '清空搜尋'], ['ja', '検索をクリア']] as const) {
      setLanguage(language)
      await nextTick()
      expect(wrapper.find('.grm-desktop-toolbar__search-clear').attributes('aria-label')).toBe(expected)
    }
  })
})
