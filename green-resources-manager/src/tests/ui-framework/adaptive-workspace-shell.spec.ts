import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import AdaptiveWorkspaceShell from '../../components/ui-shell/AdaptiveWorkspaceShell.vue'
import { useWorkspacePanels } from '../../composables/useWorkspacePanels'

type QueryListener = (event: MediaQueryListEvent) => void
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

function installMatchMedia(width: number) {
  const listeners = new Map<string, Set<QueryListener>>()
  const removeEventListener = vi.fn((query: string, listener: QueryListener) => listeners.get(query)?.delete(listener))
  const matchMedia = vi.fn((query: string) => {
    const set = listeners.get(query) ?? new Set<QueryListener>()
    listeners.set(query, set)
    const limit = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    return {
      media: query,
      matches: width <= limit,
      onchange: null,
      addEventListener: (_type: string, listener: QueryListener) => set.add(listener),
      removeEventListener: (_type: string, listener: QueryListener) => removeEventListener(query, listener),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
  })
  vi.stubGlobal('matchMedia', matchMedia)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
  return { matchMedia, removeEventListener }
}

function mountShell(width = 1280, props: { leftOpen?: boolean; rightOpen?: boolean } = {}) {
  installMatchMedia(width)
  return mount(AdaptiveWorkspaceShell, {
    props: { leftOpen: props.leftOpen ?? true, rightOpen: props.rightOpen ?? true },
    slots: {
      header: '<h1>Library</h1>',
      left: '<nav>Collections</nav>',
      main: '<article>Resources</article>',
      right: '<section>Details</section>',
    },
  })
}

afterEach(() => {
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
  else Reflect.deleteProperty(window, 'matchMedia')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('AdaptiveWorkspaceShell', () => {
  it('renders header, left, main and right slots', () => {
    const wrapper = mountShell()
    expect(wrapper.text()).toContain('Library')
    expect(wrapper.text()).toContain('Collections')
    expect(wrapper.text()).toContain('Resources')
    expect(wrapper.text()).toContain('Details')
    wrapper.unmount()
  })

  it('emits controlled left and right updates independently', async () => {
    const wrapper = mountShell()
    await wrapper.get('.adaptive-workspace-shell__toggle--left').trigger('click')
    expect(wrapper.emitted('update:leftOpen')).toEqual([[false]])
    expect(wrapper.emitted('update:rightOpen')).toBeUndefined()

    await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    expect(wrapper.emitted('update:rightOpen')).toEqual([[false]])
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
    wrapper.unmount()
  })

  it('reflects controlled prop changes without owning a second state copy', async () => {
    const wrapper = mountShell(1280, { leftOpen: false, rightOpen: true })
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    await wrapper.setProps({ leftOpen: true })
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
    wrapper.unmount()
  })

  it('uses a right overlay at tablet width and closes it from the backdrop', async () => {
    const wrapper = mountShell(1000, { leftOpen: true, rightOpen: true })
    await nextTick()
    expect(wrapper.attributes('data-viewport-mode')).toBe('tablet')
    expect(wrapper.get('.adaptive-workspace-shell__panel--right').classes()).toContain('adaptive-workspace-shell__panel--overlay')
    expect(wrapper.get('.adaptive-workspace-shell__panel--left').classes()).not.toContain('adaptive-workspace-shell__panel--overlay')
    await wrapper.get('.adaptive-workspace-shell__backdrop').trigger('click')
    expect(wrapper.emitted('update:rightOpen')).toEqual([[false]])
    expect(wrapper.emitted('update:leftOpen')).toBeUndefined()
    wrapper.unmount()
  })

  it('uses overlays for both panels at compact width and Escape closes both', async () => {
    const wrapper = mountShell(700)
    await nextTick()
    expect(wrapper.attributes('data-viewport-mode')).toBe('compact')
    expect(wrapper.findAll('.adaptive-workspace-shell__panel--overlay')).toHaveLength(2)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await nextTick()
    expect(wrapper.emitted('update:leftOpen')).toEqual([[false]])
    expect(wrapper.emitted('update:rightOpen')).toEqual([[false]])
    wrapper.unmount()
  })

  it('does not close docked desktop panels on Escape', async () => {
    const wrapper = mountShell(1280)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.emitted('update:leftOpen')).toBeUndefined()
    expect(wrapper.emitted('update:rightOpen')).toBeUndefined()
    wrapper.unmount()
  })

  it('removes media-query and keyboard listeners when unmounted', () => {
    const removeWindowListener = vi.spyOn(window, 'removeEventListener')
    const media = installMatchMedia(700)
    const wrapper = mount(AdaptiveWorkspaceShell, { props: { leftOpen: true, rightOpen: true } })
    wrapper.unmount()
    expect(media.removeEventListener).toHaveBeenCalledTimes(2)
    expect(removeWindowListener).toHaveBeenCalledWith('keydown', expect.any(Function))
  })

  it('keeps panel ids unique across multiple shell instances', () => {
    const first = mountShell()
    const second = mountShell()
    const firstControl = first.get('.adaptive-workspace-shell__toggle--left').attributes('aria-controls')
    const secondControl = second.get('.adaptive-workspace-shell__toggle--left').attributes('aria-controls')
    expect(firstControl).not.toBe(secondControl)
    expect(first.find(`#${firstControl}`).exists()).toBe(true)
    expect(second.find(`#${secondControl}`).exists()).toBe(true)
    first.unmount()
    second.unmount()
  })
})

describe('useWorkspacePanels', () => {
  it('manages independent transient state and does not access persistence APIs', () => {
    const storageGet = vi.spyOn(Storage.prototype, 'getItem')
    const storageSet = vi.spyOn(Storage.prototype, 'setItem')
    const panels = useWorkspacePanels({ leftOpen: false, rightOpen: true })
    panels.toggleLeft()
    panels.toggleRight()
    expect(panels.leftOpen.value).toBe(true)
    expect(panels.rightOpen.value).toBe(false)
    panels.closePanels()
    expect(panels.leftOpen.value).toBe(false)
    expect(panels.rightOpen.value).toBe(false)
    expect(storageGet).not.toHaveBeenCalled()
    expect(storageSet).not.toHaveBeenCalled()
  })
})
