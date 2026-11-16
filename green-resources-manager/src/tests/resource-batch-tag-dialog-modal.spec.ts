import { afterEach, describe, expect, it } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import BatchAddTagDialog from '../components/BatchAddTagDialog.vue'
import BatchDeleteTagDialog from '../components/BatchDeleteTagDialog.vue'

const cleanup: Array<() => void> = []

afterEach(() => {
  cleanup.splice(0).reverse().forEach(dispose => dispose())
})

describe('batch tag dialogs', () => {
  it.each([
    [BatchAddTagDialog, '批量增加标签', '标签'],
    [BatchDeleteTagDialog, '批量删除标签', '要删除的标签'],
  ] as const)('%s keeps the real tag input and parent-owned confirmation', async (Component, title, label) => {
    const opener = document.createElement('button')
    const mountPoint = document.createElement('div')
    document.body.append(opener, mountPoint)
    opener.focus()

    const wrapper = mount(Component, {
      attachTo: mountPoint,
      props: { visible: false },
      global: { mocks: { $t: (key: string) => key } },
    })
    cleanup.push(() => {
      wrapper.unmount()
      opener.remove()
      mountPoint.remove()
    })

    await wrapper.setProps({ visible: true })
    await flushPromises()
    const host = document.querySelector<HTMLElement>('[role="dialog"][aria-label="' + title + '"]')!
    const dialog = new DOMWrapper(host)
    expect(dialog.attributes('aria-modal')).toBe('true')
    expect(dialog.get('.fun-modal__title').text()).toBe(title)
    expect(dialog.get('.batch-tag-dialog__label').text()).toBe(label)

    const input = dialog.get('input')
    const save = dialog.get('.fun-button--primary')
    expect(document.activeElement).toBe(input.element)
    expect(opener.hasAttribute('inert')).toBe(true)
    await save.trigger('click')
    expect(wrapper.emitted('confirm')).toBeUndefined()

    for (const tag of [' Tag A ', 'Tag A', 'タグ B']) {
      await input.setValue(tag)
      await input.trigger('keydown', { key: 'Enter' })
    }
    await save.trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[['Tag A', 'タグ B']]])
    expect(document.body.contains(host)).toBe(true)

    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('close')).toEqual([[]])
    await wrapper.setProps({ visible: false })
    expect(opener.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(opener)

    await wrapper.setProps({ visible: true })
    await flushPromises()
    const reopened = new DOMWrapper(document.querySelector<HTMLElement>('[role="dialog"][aria-label="' + title + '"]')!)
    expect(reopened.find('.fun-tag-input__display').exists()).toBe(false)
    const overlay = reopened.get('.fun-modal__overlay')
    await reopened.get('.fun-modal__content').trigger('mousedown')
    await overlay.trigger('mouseup')
    expect(wrapper.emitted('close')).toHaveLength(1)
    await overlay.trigger('mousedown')
    expect(wrapper.emitted('close')).toHaveLength(2)
  })
})
