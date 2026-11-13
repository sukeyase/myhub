import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import DataTable from '../../fun-ui/basic/DataTable/FunDataTable.vue'

describe('database table cell editing', () => {
  it('commits an index-keyed row once when Enter is followed by blur', async () => {
    const row = { value: 'old' }
    const host = document.createElement('div')
    document.body.append(host)
    const wrapper = mount(DataTable, { attachTo: host, props: { data: [row], editable: true } })
    try {
      await wrapper.get('td').trigger('dblclick')
      const input = wrapper.get<HTMLInputElement>('input')
      expect(document.activeElement).toBe(input.element)
      await input.setValue('new')
      await input.trigger('keydown', { key: 'Enter' })
      await input.trigger('blur')
      expect(wrapper.emitted('cell-edit')).toEqual([[row, 'value', 'new', 'old', 0]])
      expect(row.value).toBe('old')
    } finally {
      wrapper.unmount()
      host.remove()
    }
  })

  it('cancels multiline changes on Escape and does not edit a replacement row with the same key', async () => {
    const row = { id: 'one', value: 'first\nsecond' }
    const columns = [{ key: 'value', label: 'Details' }]
    const wrapper = mount(DataTable, { props: { data: [row], columns, editable: true } })
    try {
      await wrapper.get('td').trigger('dblclick')
      const editor = wrapper.get<HTMLTextAreaElement>('textarea')
      expect(editor.element.value).toBe(row.value)
      await editor.setValue('discarded')
      await editor.trigger('keydown', { key: 'Escape' })
      await editor.trigger('blur')
      expect(wrapper.emitted('cell-edit')).toBeUndefined()

      await wrapper.get('td').trigger('dblclick')
      const previous = wrapper.get<HTMLTextAreaElement>('textarea')
      await previous.setValue('stale')
      await wrapper.setProps({ data: [{ ...row, value: 'replacement' }] })
      await previous.trigger('blur')
      expect(wrapper.find('textarea').exists()).toBe(false)
      expect(wrapper.get('td').text()).toBe('replacement')
      expect(wrapper.emitted('cell-edit')).toBeUndefined()
    } finally {
      wrapper.unmount()
    }
  })
})
