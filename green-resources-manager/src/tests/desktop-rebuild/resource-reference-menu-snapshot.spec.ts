import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, ref, shallowRef, watch } from 'vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import {
  useResourceReferenceMenu,
  type ResourceReferenceMenuAction,
  type ResourceReferenceMenuItem,
} from '../../composables/useResourceReferenceMenu'

interface Target {
  id: string
}

const wrappers = new Set<VueWrapper>()

const MenuHarness = defineComponent({
  components: { FunContextMenu },
  setup() {
    const activeTarget = shallowRef<Target>({ id: 'initial' })
    const scopeCurrent = ref(true)
    const scopeVersion = ref(0)
    const consumed = ref<string[]>([])
    const menu = useResourceReferenceMenu<Target>()

    watch(scopeVersion, () => menu.invalidate(), { flush: 'sync' })

    function openFor(event: MouseEvent, id: string): void {
      const target = { id }
      activeTarget.value = target
      scopeCurrent.value = true
      const actions: ResourceReferenceMenuAction[] = [
        { key: 'openDetail', icon: 'eye', label: `Open detail ${id}` },
      ]
      menu.open(event, target, actions, () => scopeCurrent.value && activeTarget.value === target)
    }

    function invalidateScope(): void {
      scopeCurrent.value = false
      scopeVersion.value++
    }

    function handleItemClick(item: ResourceReferenceMenuItem): void {
      const action = menu.consume(item)
      if (action) consumed.value.push(`${action.key}:${action.target.id}`)
    }

    return {
      visible: menu.visible,
      position: menu.position,
      menuItems: menu.menuItems,
      consumed,
      openFor,
      invalidateScope,
      handleItemClick,
    }
  },
  template: `
    <div>
      <button type="button" data-open-a @click="openFor($event, 'A')">Open A</button>
      <button type="button" data-open-b @click="openFor($event, 'B')">Open B</button>
      <button type="button" data-invalidate @click="invalidateScope">Invalidate scope</button>
      <div data-outside>Outside</div>
      <FunContextMenu
        :visible="visible"
        :position="position"
        :menu-items="menuItems"
        @item-click="handleItemClick"
      />
    </div>
  `,
})

function visibleMenuRow(label: string): HTMLElement {
  const menu = document.body.querySelector<HTMLElement>('.fun-context-menu')
  const row = menu && Array.from(menu.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find(element => element.querySelector('.fun-context-label')?.textContent === label)
  if (!row) throw new Error(`Missing visible FunContextMenu leaf: ${label}`)
  return row
}

function visible(wrapper: VueWrapper): boolean {
  return Boolean(wrapper.findComponent(FunContextMenu).props('visible'))
}

afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers.clear()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('useResourceReferenceMenu with the real FunContextMenu', () => {
  it('consumes only the current rendered leaf after A-to-B reopen and rejects repeats', async () => {
    const wrapper = mount(MenuHarness, { attachTo: document.body })
    wrappers.add(wrapper)

    await wrapper.find('[data-open-a]').trigger('click')
    const menu = wrapper.findComponent(FunContextMenu)
    expect(visible(wrapper)).toBe(true)
    const staleALeaf = (menu.props('menuItems') as ResourceReferenceMenuItem[])[0]

    await wrapper.find('[data-open-b]').trigger('click')
    const currentBLeaf = (menu.props('menuItems') as ResourceReferenceMenuItem[])[0]
    expect(currentBLeaf).not.toBe(staleALeaf)
    expect(visible(wrapper)).toBe(true)

    menu.vm.$emit('item-click', staleALeaf)
    await nextTick()
    expect(wrapper.vm.consumed).toEqual([])
    expect(visible(wrapper)).toBe(true)

    visibleMenuRow('Open detail B').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(wrapper.vm.consumed).toEqual(['openDetail:B'])
    expect(visible(wrapper)).toBe(false)

    menu.vm.$emit('item-click', currentBLeaf)
    menu.vm.$emit('item-click', { ...currentBLeaf })
    await nextTick()
    expect(wrapper.vm.consumed).toEqual(['openDetail:B'])
  })

  it('keeps internal menu scroll open, closes on outside interaction and Escape, invalidates scope, and unbinds listeners', async () => {
    const addListener = vi.spyOn(document, 'addEventListener')
    const removeListener = vi.spyOn(document, 'removeEventListener')
    const addWindowListener = vi.spyOn(window, 'addEventListener')
    const removeWindowListener = vi.spyOn(window, 'removeEventListener')
    const wrapper = mount(MenuHarness, { attachTo: document.body })
    wrappers.add(wrapper)

    const trigger = wrapper.find('[data-open-a]').element as HTMLButtonElement
    vi.spyOn(trigger, 'getClientRects').mockReturnValue([{ } as DOMRect] as unknown as DOMRectList)
    const focus = vi.spyOn(trigger, 'focus')

    await wrapper.find('[data-open-a]').trigger('click')
    const leaf = visibleMenuRow('Open detail A')
    leaf.dispatchEvent(new Event('scroll', { bubbles: true }))
    await nextTick()
    expect(visible(wrapper)).toBe(true)

    wrapper.find('[data-outside]').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(visible(wrapper)).toBe(false)

    await wrapper.find('[data-open-a]').trigger('click')
    wrapper.vm.invalidateScope()
    await nextTick()
    expect(visible(wrapper)).toBe(false)

    await wrapper.find('[data-open-a]').trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    expect(visible(wrapper)).toBe(false)
    expect(focus).toHaveBeenCalled()

    await wrapper.find('[data-open-b]').trigger('click')
    const installed = new Map<string, EventListenerOrEventListenerObject>()
    for (const [type, listener, options] of addListener.mock.calls) {
      if (options === true && (type === 'pointerdown' || type === 'click' || type === 'keydown' || type === 'scroll')) {
        installed.set(type, listener as EventListenerOrEventListenerObject)
      }
    }
    expect(installed.size).toBe(4)
    const windowScroll = addWindowListener.mock.calls.find(([type, _listener, options]) => type === 'scroll' && options === true)
    expect(windowScroll).toBeTruthy()
    wrapper.unmount()
    for (const [type, listener] of installed) {
      expect(removeListener).toHaveBeenCalledWith(type, listener, true)
    }
    expect(removeWindowListener).toHaveBeenCalledWith('scroll', windowScroll?.[1], true)
    wrappers.delete(wrapper)
    expect(document.body.querySelector('.fun-context-menu')).toBeNull()
  })
})
