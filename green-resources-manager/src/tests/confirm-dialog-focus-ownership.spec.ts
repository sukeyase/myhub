import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import FunConfirmDialog from '../fun-ui/feedback/ConfirmDialog/FunConfirmDialog.vue'

let host: VueWrapper<InstanceType<typeof FunConfirmDialog>> | null = null
const ownedNodes: HTMLElement[] = []

function button() {
  const el = document.createElement('button')
  document.body.append(el)
  ownedNodes.push(el)
  return el
}

function setup() {
  const opener = button()
  opener.focus()
  const root = document.createElement('div')
  document.body.append(root)
  ownedNodes.push(root)
  host = mount(FunConfirmDialog, { attachTo: root })
  return { opener, dialog: host }
}

function clickConfirmButton(kind: 'cancel' | 'confirm') {
  const el = document.querySelector<HTMLButtonElement>(`.fun-confirm__button--${kind}`)!
  el.focus()
  el.click()
}

afterEach(async () => {
  host?.unmount()
  host = null
  await flushPromises()
  ownedNodes.splice(0).forEach((node) => node.remove())
})

describe('confirmation focus ownership', () => {
  it.each(['cancel', 'confirm'] as const)('restores the connected opener on %s', async (kind) => {
    const { opener, dialog } = setup()
    const resolve = vi.fn()
    dialog.vm.showConfirm('Title', 'Message', resolve)
    await flushPromises()
    clickConfirmButton(kind)
    await flushPromises()
    expect(resolve).toHaveBeenCalledExactlyOnceWith(kind === 'confirm')
    expect(document.activeElement).toBe(opener)
  })

  it('replacement keeps the original opener and settles only the superseded request', async () => {
    const { opener, dialog } = setup()
    const first = vi.fn()
    const second = vi.fn()
    dialog.vm.showConfirm('First', 'First', first)
    await flushPromises()
    dialog.vm.showConfirm('Second', 'Second', second)
    await flushPromises()
    expect(first).toHaveBeenCalledExactlyOnceWith(false)
    expect(second).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.querySelector('.fun-confirm__button--cancel'))
    clickConfirmButton('cancel')
    await flushPromises()
    expect(second).toHaveBeenCalledExactlyOnceWith(false)
    expect(document.activeElement).toBe(opener)
  })

  it('queued restoration cannot steal focus from a newly opened confirmation', async () => {
    const { dialog } = setup()
    const newerOpener = button()
    dialog.vm.showConfirm('First', 'First')
    await flushPromises()
    clickConfirmButton('cancel')
    newerOpener.focus()
    dialog.vm.showConfirm('Second', 'Second')
    await flushPromises()
    expect(document.activeElement).toBe(document.querySelector('.fun-confirm__button--cancel'))
    clickConfirmButton('cancel')
    await flushPromises()
    expect(document.activeElement).toBe(newerOpener)
  })

  it('a confirmation opened synchronously by the result keeps the original opener', async () => {
    const { opener, dialog } = setup()
    dialog.vm.showConfirm('First', 'First', () => dialog.vm.showConfirm('Second', 'Second'))
    await flushPromises()
    clickConfirmButton('confirm')
    await flushPromises()
    expect(document.activeElement).toBe(document.querySelector('.fun-confirm__button--cancel'))
    clickConfirmButton('cancel')
    await flushPromises()
    expect(document.activeElement).toBe(opener)
  })

  it('does not override a newer editor focus after dismissal', async () => {
    const { dialog } = setup()
    const newerEditor = button()
    dialog.vm.showConfirm('First', 'First')
    await flushPromises()
    clickConfirmButton('cancel')
    newerEditor.focus()
    await flushPromises()
    expect(document.activeElement).toBe(newerEditor)
  })

  it('does not focus a disconnected opener', async () => {
    const { opener, dialog } = setup()
    dialog.vm.showConfirm('First', 'First')
    await flushPromises()
    opener.remove()
    const focus = vi.spyOn(opener, 'focus')
    clickConfirmButton('cancel')
    await flushPromises()
    expect(focus).not.toHaveBeenCalled()
  })

  it('unmount invalidates queued restoration', async () => {
    const { opener, dialog } = setup()
    dialog.vm.showConfirm('First', 'First')
    await flushPromises()
    const focus = vi.spyOn(opener, 'focus')
    clickConfirmButton('cancel')
    dialog.unmount()
    host = null
    await flushPromises()
    expect(focus).not.toHaveBeenCalled()
  })

  it('props-controlled dismissal also returns focus', async () => {
    const { opener, dialog } = setup()
    await dialog.setProps({ visible: true })
    await flushPromises()
    await dialog.setProps({ visible: false })
    await flushPromises()
    expect(document.activeElement).toBe(opener)
  })
})
