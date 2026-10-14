import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import TagSelectionPanel from '../components/TagSelectionPanel.vue'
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
