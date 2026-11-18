import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import PathUpdateDialog from '../components/PathUpdateDialog.vue'

const disposers: Array<() => void> = []

function mountDialog() {
  const opener = document.createElement('button')
  const attachment = document.createElement('div')
  document.body.append(opener, attachment)
  opener.focus()
  const oldPath = 'D:\\old\\' + 'long file-name #100% '.repeat(6) + '.exe'
  const newPath = '\\\\host\\share\\' + 'long revised name '.repeat(6) + '.exe'
  const wrapper = mount(PathUpdateDialog, {
    attachTo: attachment,
    props: {
      title: '更新游戏路径', description: '发现同名文件', itemNameLabel: '游戏',
      itemName: 'Test game', oldPath, newPath, missingLabel: '源文件丢失',
      foundLabel: '可访问', question: '是否更新？', cancelText: '保留旧路径', confirmText: '保存新路径',
    },
    global: { mocks: { $t: (key: string) => key === 'common.close' ? '关闭' : key } },
  })
  disposers.push(() => {
    wrapper.unmount()
    attachment.remove()
    opener.remove()
  })
  return { wrapper, opener, oldPath, newPath }
}

function getDialog(): HTMLElement {
  const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="更新游戏路径"]')
  if (!dialog) throw new Error('Missing path dialog')
  return dialog
}

function getButton(dialog: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(dialog.querySelectorAll('button'))
    .find(candidate => candidate.textContent?.trim() === label || candidate.getAttribute('aria-label') === label)
  if (!button) throw new Error('Missing action ' + label)
  return button
}

afterEach(() => {
  disposers.splice(0).reverse().forEach(dispose => dispose())
})

describe('path update dialog', () => {
  it('uses the shared modal and isolates keyboard focus until controlled dismissal', async () => {
    const { wrapper, opener, oldPath, newPath } = mountDialog()
    await wrapper.setProps({ visible: true })
    await flushPromises()

    const dialog = getDialog()
    const cancel = getButton(dialog, '保留旧路径')
    const confirm = getButton(dialog, '保存新路径')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.querySelector('.fun-modal__content')).not.toBeNull()
    const cards = Array.from(dialog.querySelectorAll('.path-update-dialog__card'))
    expect(cards.map(card => card.querySelector('code')?.textContent)).toEqual([oldPath, newPath])
    expect(cards.map(card => card.querySelector('dt')?.textContent?.trim())).toEqual([
      expect.stringMatching(/当前路径\s*源文件丢失/), expect.stringMatching(/新路径\s*可访问/),
    ])
    expect(document.activeElement).toBe(cancel)
    expect(opener.hasAttribute('inert')).toBe(true)

    expect(cancel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))).toBe(false)
    expect(document.activeElement).toBe(confirm)
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    expect(confirm.dispatchEvent(escape)).toBe(false)
    expect(wrapper.emitted('cancel')).toEqual([[]])
    expect(wrapper.emitted('confirm')).toBeUndefined()
    await wrapper.setProps({ visible: false })
    expect(opener.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(opener)
  })

  it('retains explicit confirm, close, and backdrop press behavior', async () => {
    const { wrapper } = mountDialog()
    await wrapper.setProps({ visible: true })
    const dialog = getDialog()
    const overlay = dialog.querySelector('.fun-modal__overlay')!
    const content = dialog.querySelector('.fun-modal__content')!
    content.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    overlay.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    expect(wrapper.emitted('cancel')).toBeUndefined()
    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    getButton(dialog, '关闭').click()
    getButton(dialog, '保留旧路径').click()
    getButton(dialog, '保存新路径').click()
    expect(wrapper.emitted('cancel')).toEqual([[], [], []])
    expect(wrapper.emitted('confirm')).toEqual([[]])
  })
})
