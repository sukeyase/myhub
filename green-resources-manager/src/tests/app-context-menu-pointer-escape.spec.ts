import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { expect, it } from 'vitest'
import AppContextMenu from '../components/common/AppContextMenu.vue'

it('dismisses the current pointer menu on Escape and restores focus from a menu item', async () => {
  const opener = document.createElement('button')
  const other = document.createElement('button')
  document.body.append(opener, other)
  opener.focus()
  const menu = mount(AppContextMenu, {
    props: {
      visible: true,
      position: { x: 42, y: 64 },
      menuItems: [{ key: 'detail', icon: 'info', label: 'Details' }],
    },
  })
  const pressEscape = (target: Element) => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }

  try {
    await nextTick()
    const panel = document.querySelector<HTMLElement>('.fun-context-menu')!
    expect(panel.style.left).toBe('42px')
    expect(document.activeElement).toBe(opener)

    other.focus()
    expect(pressEscape(other)).toBe(false)
    expect(menu.emitted('dismiss')).toBeUndefined()

    opener.focus()
    expect(pressEscape(opener)).toBe(true)
    expect(menu.emitted('dismiss')).toEqual([[true]])
    await menu.setProps({ visible: false })
    expect(pressEscape(opener)).toBe(false)

    await menu.setProps({ visible: true })
    const item = document.querySelector<HTMLButtonElement>('.fun-context-menu .fun-context-item')!
    item.focus()
    expect(pressEscape(item)).toBe(true)
    expect(document.activeElement).toBe(opener)
    expect(menu.emitted('dismiss')).toEqual([[true], [true]])
  } finally {
    menu.unmount()
    opener.remove()
    other.remove()
  }
})
