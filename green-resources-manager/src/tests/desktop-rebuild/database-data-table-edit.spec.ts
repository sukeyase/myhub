import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import DataTable from '../../fun-ui/basic/DataTable/FunDataTable.vue'
import DatabaseView from '../../pages/DatabaseView.vue'
import alertService from '../../utils/AlertService'
import confirmService from '../../utils/ConfirmService'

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

vi.mock('../../utils/AlertService.ts', () => ({
  default: { error: vi.fn(), success: vi.fn() },
}))

vi.mock('../../utils/ConfirmService.ts', () => ({
  default: { confirm: vi.fn() },
}))

function mountDatabase(tables: Array<{ tableName: string; rows: Array<Record<string, unknown>> }>, attachTo?: HTMLElement) {
  const api = {
    sqliteGetAllTablesData: vi.fn(async () => ({ ok: true, tables })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
  }
  vi.stubGlobal('electronAPI', api)
  vi.clearAllMocks()
  const wrapper = mount(DatabaseView, {
    attachTo,
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { AppPageHeader: { template: '<header><slot name="actions" /></header>' }, AppStateBlock: true, VueJsonPretty: true },
    },
  })
  return { wrapper, api }
}

async function setEditing(wrapper: VueWrapper) {
  await wrapper.get<HTMLInputElement>('input[type="checkbox"]').setValue(true)
}

describe('database page write ownership', () => {
  it('requires edit mode when requesting and confirming a resource deletion', async () => {
    const { wrapper, api } = mountDatabase([{ tableName: 'website', rows: [{ id: 'site' }] }])
    const deleteButton = 'button[aria-label="删除此记录"]'
    try {
      await flushPromises()
      const table = wrapper.getComponent(DataTable)
      const row = table.props('data')[0]
      const editMode = wrapper.get<HTMLInputElement>('input#database-edit-mode')
      expect(wrapper.get('label.edit-mode-label').attributes('for')).toBe(editMode.element.id)
      expect(table.find(deleteButton).exists()).toBe(false)
      table.vm.$emit('delete', row, 0)
      expect(confirmService.confirm).not.toHaveBeenCalled()

      let completeConfirmation: (confirmed: boolean) => void = () => {}
      vi.mocked(confirmService.confirm).mockReturnValueOnce(new Promise(resolve => {
        completeConfirmation = resolve
      }))
      await editMode.setValue(true)
      await table.get(deleteButton).trigger('click')
      expect(confirmService.confirm).toHaveBeenCalledTimes(1)
      await editMode.setValue(false)
      expect(table.find(deleteButton).exists()).toBe(false)
      completeConfirmation(true)
      await flushPromises()
      expect(api.sqliteDeleteResource).not.toHaveBeenCalled()

      vi.mocked(confirmService.confirm).mockResolvedValueOnce(true)
      await editMode.setValue(true)
      await table.get(deleteButton).trigger('click')
      await flushPromises()
      expect(api.sqliteDeleteResource).toHaveBeenCalledExactlyOnceWith('website', 'site')
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  })

  it('keeps native scrolling focus and table selection available while protected rows remain read only', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const { wrapper, api } = mountDatabase([
      { tableName: 'achievements', rows: [{ id: 'protected', value: 'saved' }] },
      { tableName: 'games', rows: [{ id: 'game', value: 'local' }] },
    ], host)
    try {
      await flushPromises()
      const navigation = wrapper.get('[role="radiogroup"][aria-label="数据库表"]')
      expect(navigation.get('[role="radio"]:first-child').attributes('aria-checked')).toBe('true')
      const region = wrapper.get<HTMLElement>('.table-wrap[role="region"]')
      expect(region.attributes('aria-label')).toBe('achievements 数据表')
      expect(region.attributes('tabindex')).toBe('0')
      region.element.focus()
      expect(document.activeElement).toBe(region.element)
      await setEditing(wrapper)
      const table = wrapper.getComponent(DataTable)
      expect(table.props('editable')).toBe(false)
      expect(table.props('showDelete')).toBe(false)
      await table.get('td').trigger('dblclick')
      expect(table.find('input, textarea').exists()).toBe(false)

      const [first, second] = navigation.findAll<HTMLButtonElement>('[role="radio"]')
      expect(first.attributes('tabindex')).toBe('0')
      expect(second.attributes('tabindex')).toBe('-1')
      first.element.focus()
      await first.trigger('keydown', { key: 'ArrowRight' })
      expect(document.activeElement).toBe(second.element)
      expect(second.attributes('tabindex')).toBe('0')
      expect(navigation.get('[role="radio"]:last-child').attributes('aria-checked')).toBe('true')
      expect(wrapper.get('.table-wrap').attributes('aria-label')).toBe('games 数据表')
      expect(wrapper.getComponent(DataTable).props('editable')).toBe(true)
      expect(api.sqliteSaveResource).not.toHaveBeenCalled()
      expect(api.sqliteDeleteResource).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
      host.remove()
      vi.unstubAllGlobals()
    }
  })

  it.each(['edit', 'delete'] as const)('discards a pending %s when the active table changes', async kind => {
    const row = { id: 'same', jsonData: '{"name":"game"}' }
    const { wrapper, api } = mountDatabase([
      { tableName: 'games', rows: [row] },
      { tableName: 'software', rows: [{ id: 'same', jsonData: '{"name":"software"}' }] },
    ])
    try {
      let completeConfirmation: (confirmed: boolean) => void = () => {}
      vi.mocked(confirmService.confirm).mockReturnValueOnce(new Promise(resolve => {
        completeConfirmation = resolve
      }))
      await flushPromises()
      await setEditing(wrapper)
      const table = wrapper.getComponent(DataTable)
      const renderedRow = table.props('data')[0]
      if (kind === 'edit') {
        table.vm.$emit('cell-edit', renderedRow, 'jsonData', '{"name":"edited"}', row.jsonData, 0)
      } else {
        await table.get('button[aria-label="删除此记录"]').trigger('click')
      }
      expect(confirmService.confirm).toHaveBeenCalledTimes(1)
      await wrapper.get('[role="radio"]:last-child').trigger('click')
      completeConfirmation(true)
      await flushPromises()
      expect(api.sqliteSaveResource).not.toHaveBeenCalled()
      expect(api.sqliteDeleteResource).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  })

  it('keeps raw JSON as text and saves an audio folder through its row identity', async () => {
    const row = { id: 'series', jsonData: '{"resourceType":"audioFolder","name":"old"}', version: null }
    const { wrapper, api } = mountDatabase([{ tableName: 'audio', rows: [row] }])
    try {
      vi.mocked(confirmService.confirm).mockResolvedValueOnce(true)
      await flushPromises()
      await setEditing(wrapper)
      const table = wrapper.getComponent(DataTable)
      const renderedRow = table.props('data')[0]
      table.vm.$emit('cell-edit', renderedRow, 'jsonData', '{bad', row.jsonData, 0)
      await flushPromises()
      expect(alertService.error).toHaveBeenCalledWith('请输入有效的 JSON 对象', '格式错误')
      expect(confirmService.confirm).not.toHaveBeenCalled()
      expect(api.sqliteSaveResource).not.toHaveBeenCalled()

      const text = '{"resourceType":"audioFolder","name":"updated"}'
      table.vm.$emit('cell-edit', renderedRow, 'jsonData', text, row.jsonData, 0)
      await flushPromises()
      expect(api.sqliteSaveResource).toHaveBeenCalledExactlyOnceWith('audioFolder', { ...row, jsonData: text })
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  })
})
