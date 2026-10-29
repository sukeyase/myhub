import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import TagSelectionPanel from '../components/TagSelectionPanel.vue'
import AppSearchField from '../components/common/AppSearchField.vue'
const wrappers: ReturnType<typeof mount>[] = []
function panel(props: Record<string, any> = {}) {
  const wrapper = mount(TagSelectionPanel, { props: { visible: true, ...props } })
  wrappers.push(wrapper); return wrapper
}
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()) })

describe('TagSelectionPanel empty and selected presentation', () => {
  it('renders truthful empty guidance and a named search field without debugging text', () => {
    const wrapper = panel()
    expect(wrapper.text()).toContain('暂无可用标签')
    expect(wrapper.text()).toContain('表单中输入新标签')
    expect(wrapper.text()).not.toContain('调试')
    expect(wrapper.get('input').attributes('aria-label')).toBe('搜索标签...')
    expect(wrapper.findAll('button')).toHaveLength(0)
  })
  it('preserves explicit empty per-field sources and emits the exact selected field/custom tag', async () => {
    const fields = [
      { key: 'developers', label: 'Developers', currentTags: [], availableTags: [] },
      { key: 'tags', label: 'Custom category', currentTags: ['Legacy custom label'], availableTags: [{ name: 'Legacy custom label', count: 3 }] },
    ]
    const wrapper = panel({ availableTags: ['Do not leak'], tagFields: fields })
    expect(wrapper.findAll('.tag-list-section')).toHaveLength(2)
    expect(wrapper.findAll('.tag-list-section')[0].findAll('button')).toHaveLength(0)
    expect(wrapper.text()).not.toContain('Do not leak')
    const button = wrapper.get('button')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.get('.tag-count').text()).toBe('3')
    await button.trigger('click')
    expect(wrapper.emitted('select-tag')).toEqual([[{ fieldKey: 'tags', tag: 'Legacy custom label' }]])
    expect(fields[1].currentTags).toEqual(['Legacy custom label'])
  })
  it('distinguishes no matches and returns to exact custom empty copy when cleared', async () => {
    const wrapper = panel({ availableTags: ['Unity'], emptyMessage: 'Custom empty copy' })
    await wrapper.get('input').setValue('missing')
    expect(wrapper.text()).toContain('没有匹配的标签')
    expect(wrapper.findAll('button')).toHaveLength(0)
    await wrapper.get('input').setValue('')
    expect(wrapper.get('button').text()).toBe('Unity')
    await wrapper.setProps({ availableTags: [] })
    expect(wrapper.text()).toContain('Custom empty copy')
  })
  it('retains legacy string payload and currentTags-driven selection', async () => {
    const wrapper = panel({ availableTags: ['Custom name'], currentTags: [] })
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('select-tag')).toEqual([['Custom name']])
    await wrapper.setProps({ currentTags: ['Custom name'] })
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
  })
})

describe('TagSelectionPanel shared search field', () => {
  it('uses the real shared field and keeps the search input accessible without a clear button', () => {
    const wrapper = panel({ searchPlaceholder: 'Find tags' })
    const searchField = wrapper.findComponent(AppSearchField)

    expect(searchField.exists()).toBe(true)
    expect(searchField.props('type')).toBe('text')
    expect(searchField.props('showClear')).toBe(false)
    expect(searchField.get('input').classes()).toContain('tag-search-input')
    expect(searchField.get('input').attributes('placeholder')).toBe('Find tags')
    expect(searchField.get('input').attributes('aria-label')).toBe('Find tags')
    expect(searchField.findAll('button')).toHaveLength(0)
  })

  it('waits for Chinese IME composition to finish before filtering tags', async () => {
    const wrapper = panel({ availableTags: ['中文课程', 'English'] })
    const input = wrapper.get('input')

    await input.trigger('compositionstart')
    ;(input.element as HTMLInputElement).value = '中文'
    await input.trigger('input')
    await nextTick()
    expect(wrapper.findAll('.tag-item-btn')).toHaveLength(2)

    await input.trigger('compositionend')
    await nextTick()
    expect(wrapper.findAll('.tag-item-btn').map(button => button.text())).toEqual(['中文课程'])
  })

  it('preserves the query when search visibility and panel visibility toggle', async () => {
    const wrapper = panel({ availableTags: ['Alpha', 'Beta'] })
    await wrapper.get('input').setValue('alpha')

    await wrapper.setProps({ showSearch: false })
    expect(wrapper.find('.tag-search').exists()).toBe(false)
    expect(wrapper.findAll('.tag-item-btn').map(button => button.text())).toEqual(['Alpha'])

    await wrapper.setProps({ showSearch: true })
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('alpha')
    await wrapper.setProps({ visible: false })
    expect(wrapper.find('.tag-selection-panel').exists()).toBe(false)
    await wrapper.setProps({ visible: true })
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('alpha')
  })

  it('filters the single source and preserves its string selection payload', async () => {
    const wrapper = panel({ availableTags: ['Garden Rose', 'Office'] })
    await wrapper.get('input').setValue('garden')

    expect(wrapper.findAll('.tag-item-btn').map(button => button.text())).toEqual(['Garden Rose'])
    await wrapper.get('.tag-item-btn').trigger('click')
    expect(wrapper.emitted('select-tag')).toEqual([['Garden Rose']])
  })

  it('filters each field source and preserves the selected field payload', async () => {
    const wrapper = panel({
      availableTags: ['Fallback source'],
      tagFields: [
        { key: 'home', label: 'Home', currentTags: [], availableTags: ['Garden Rose', 'Lavender'] },
        { key: 'work', label: 'Work', currentTags: [], availableTags: ['Garden Tools'] },
      ],
    })
    await wrapper.get('input').setValue('rose')

    expect(wrapper.findAll('.tag-item-btn').map(button => button.text())).toEqual(['Garden Rose'])
    await wrapper.get('.tag-item-btn').trigger('click')
    expect(wrapper.emitted('select-tag')).toEqual([[{ fieldKey: 'home', tag: 'Garden Rose' }]])
  })
})
