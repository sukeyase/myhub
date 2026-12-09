import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ref, type Component } from 'vue'
import GlobalCommandPalette from '../components/GlobalCommandPalette.vue'
import type { CommandPaletteEntry } from '../types/command-palette'
import GlobalShortcutHost from '../components/app-shell/GlobalShortcutHost.vue'
import i18n from '../locales'
import { useQuickLookContext } from '../composables/useQuickLookContext'
import { hasBlockingShortcutOverlay, isNestedQuickLookInteractiveTarget } from '../utils/quickLookShortcutGuards'

const recentFixture = vi.hoisted(() => ({
  entries: null as any,
  load: vi.fn().mockResolvedValue(undefined),
  dispose: vi.fn(),
}))

vi.mock('../composables/useHomeRecentEntries', async () => {
  const vue = await import('vue')
  recentFixture.entries ??= vue.ref([])
  return {
    useHomeRecentEntries: () => ({
      entries: recentFixture.entries,
      loading: vue.ref(false),
      load: recentFixture.load,
      dispose: recentFixture.dispose,
    }),
  }
})

const wrappers: VueWrapper[] = []
const unregisterAdapters: Array<() => void> = []

function mountTracked(component: Component, options: Record<string, unknown> = {}): VueWrapper {
  const existingGlobal = options.global && typeof options.global === 'object'
    ? options.global as Record<string, unknown>
    : {}
  const wrapper = mount(component as never, {
    ...options,
    attachTo: document.body,
    global: { plugins: [i18n], ...existingGlobal },
  } as never)
  wrappers.push(wrapper)
  return wrapper
}

function quickLookRows<T extends { id: string; name: string }>(
  rows: readonly T[],
  selected: () => T | null | undefined,
  active: () => boolean = () => true,
  project?: (item: T) => void,
) {
  const context = useQuickLookContext()
  const unregister = context.register({
    scope: 'category',
    getOrderedItems: () => rows,
    getSelectedItem: selected,
    getKey: item => item.id,
    getResource: item => { project?.(item); return { id: item.id, resourceType: 'novel', resourcePath: `${item.id}.markdown` } },
    getResourceType: () => 'novel',
    getTitle: item => { project?.(item); return item.name },
    openItem: vi.fn().mockResolvedValue({ ok: true }),
    isActive: active,
  })
  unregisterAdapters.push(unregister)
  return context
}

function press(target: Element, key: string, options: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
  target.dispatchEvent(event)
  return event
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0).reverse()) wrapper.unmount()
  for (const unregister of unregisterAdapters.splice(0).reverse()) unregister()
  document.body.replaceChildren()
  if (recentFixture.entries) recentFixture.entries.value = []
  recentFixture.load.mockReset().mockResolvedValue(undefined)
  recentFixture.dispose.mockReset()
  vi.restoreAllMocks()
})

describe('Quick Look context ownership and ordered snapshots', () => {
  it('hands off an open session when active mounted scopes change, even when both scopes use the same item key', () => {
    const context = useQuickLookContext()
    const firstActive = ref(true)
    const secondActive = ref(false)
    const first = [{ id: 'same-id', name: 'First scope' }]
    const second = [{ id: 'same-id', name: 'Second scope' }]
    const unregisterFirst = context.register({
      scope: 'resource-library', getOrderedItems: () => first, getSelectedItem: () => first[0],
      getKey: item => item.id, getResource: item => item, getResourceType: () => 'novel', getTitle: item => item.name,
      openItem: vi.fn(), isActive: () => firstActive.value,
    })
    const unregisterSecond = context.register({
      scope: 'category', getOrderedItems: () => second, getSelectedItem: () => second[0],
      getKey: item => item.id, getResource: item => item, getResourceType: () => 'novel', getTitle: item => item.name,
      openItem: vi.fn(), isActive: () => secondActive.value,
    })
    unregisterAdapters.push(unregisterFirst, unregisterSecond)

    expect(context.openSelected()).toBe(true)
    expect(context.currentItem.value?.title).toBe('First scope')
    secondActive.value = true
    firstActive.value = false

    expect(context.isOpen.value).toBe(false)
    expect(context.openSelected()).toBe(true)
    expect(context.currentItem.value?.title).toBe('Second scope')
  })

  it('uses one ordered snapshot and projects metadata only for the current row in large libraries', () => {
    const rows = Array.from({ length: 30_000 }, (_, index) => ({ id: `resource-${index}`, name: `Item ${index}` }))
    const projected: string[] = []
    const context = quickLookRows(rows, () => rows[rows.length - 2], undefined, item => projected.push(item.id))

    expect(context.openSelected()).toBe(true)
    expect(context.currentItem.value?.key).toBe('resource-29998')
    expect(projected).toEqual(['resource-29998', 'resource-29998'])

    expect(context.move(1)).toBe(true)
    expect(context.currentItem.value?.key).toBe('resource-29999')
    expect(projected.slice(2)).toEqual(['resource-29999', 'resource-29999'])
  })
})

describe('Quick Look and command palette keyboard ownership', () => {
  const hostProps = {
    enabled: true,
    pages: [],
    registryCategories: [],
    navigateTarget: vi.fn().mockResolvedValue(undefined),
  }

  it('opens the selected resource with Space from ordinary body focus', async () => {
    const rows = [{ id: 'body-focus', name: 'Body focus resource' }]
    const context = quickLookRows(rows, () => rows[0])
    const wrapper = mountTracked(GlobalShortcutHost, { props: { ...hostProps, navigateTarget: vi.fn() } })

    const event = press(document.body, ' ', { code: 'Space' })
    await flushPromises()
    expect(event.defaultPrevented).toBe(true)
    expect(context.isOpen.value).toBe(true)
    expect(context.currentItem.value?.title).toBe('Body focus resource')
  })

  it('uses the initial close-button focus for Arrow navigation and native Space activation', async () => {
    const rows = [{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }]
    const context = quickLookRows(rows, () => rows[0])
    mountTracked(GlobalShortcutHost, { props: hostProps })

    press(document.body, ' ', { code: 'Space' })
    await vi.waitFor(() => {
      expect(document.activeElement?.matches('.quicklook-modal__content .fun-modal__close')).toBe(true)
    })
    const close = document.activeElement as HTMLButtonElement
    expect(press(close, 'ArrowRight').defaultPrevented).toBe(true)
    expect(context.currentItem.value?.key).toBe('second')
    expect(press(close, 'ArrowLeft').defaultPrevented).toBe(true)
    expect(context.currentItem.value?.key).toBe('first')

    expect(press(close, ' ', { code: 'Space' }).defaultPrevented).toBe(false)
    // Synthetic KeyboardEvent dispatch in Happy DOM does not activate buttons.
    close.click()
    expect(context.isOpen.value).toBe(false)
  })

  it('restores the active card after a body-opened session followed by a card-opened session', async () => {
    const rows = [{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }]
    const selected = ref(rows[0])
    const context = quickLookRows(rows, () => selected.value)
    mountTracked(GlobalShortcutHost, { props: hostProps })

    const first = document.createElement('div')
    const second = document.createElement('div')
    for (const card of [first, second]) {
      card.tabIndex = 0
      card.dataset.quicklookSelectable = 'true'
      document.body.append(card)
    }
    first.setAttribute('aria-current', 'true')
    second.addEventListener('keydown', event => {
      if (event.code !== 'Space') return
      event.preventDefault()
      selected.value = rows[1]
      context.openSelected()
    })

    press(document.body, ' ', { code: 'Space' })
    await vi.waitFor(() => {
      expect(document.activeElement?.matches('.quicklook-modal__content .fun-modal__close')).toBe(true)
    })
    press(document.activeElement!, 'Escape')
    await flushPromises()
    expect(document.activeElement).toBe(first)

    first.removeAttribute('aria-current')
    second.focus()
    const restoreSecond = vi.spyOn(second, 'focus')
    press(second, ' ', { code: 'Space' })
    await vi.waitFor(() => {
      expect(document.activeElement?.matches('.quicklook-modal__content .fun-modal__close')).toBe(true)
    })
    expect(context.currentItem.value?.key).toBe('second')
    press(document.activeElement!, 'Escape')
    await flushPromises()
    expect(document.activeElement).toBe(second)
    expect(restoreSecond).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('opens Ctrl+K from a focused button while leaving editors and IME composition alone', async () => {
    const wrapper = mountTracked(GlobalShortcutHost, { props: { ...hostProps, navigateTarget: vi.fn() } })
    const button = document.createElement('button')
    button.textContent = 'Navigation'
    document.body.append(button)
    button.focus()
    const openEvent = press(button, 'k', { code: 'KeyK', ctrlKey: true })
    await flushPromises()
    expect(openEvent.defaultPrevented).toBe(true)
    expect(wrapper.findComponent(GlobalCommandPalette).props('visible')).toBe(true)

    wrapper.findComponent(GlobalCommandPalette).vm.$emit('close')
    await flushPromises()
    const input = document.createElement('input')
    document.body.append(input)
    const editorEvent = press(input, 'k', { code: 'KeyK', ctrlKey: true })
    expect(editorEvent.defaultPrevented).toBe(false)
    expect(wrapper.findComponent(GlobalCommandPalette).props('visible')).toBe(false)

    const composing = new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true, cancelable: true })
    Object.defineProperty(composing, 'isComposing', { value: true })
    button.dispatchEvent(composing)
    expect(composing.defaultPrevented).toBe(false)
    expect(wrapper.findComponent(GlobalCommandPalette).props('visible')).toBe(false)
  })

  it('does not navigate when a pending recent query resolves after the palette is dismissed', async () => {
    let resolveRecentLoad!: () => void
    recentFixture.load.mockReturnValue(new Promise<void>(resolve => { resolveRecentLoad = resolve }))
    const navigateTarget = vi.fn()
    const wrapper = mountTracked(GlobalShortcutHost, { props: { ...hostProps, navigateTarget } })
    const button = document.createElement('button')
    document.body.append(button)

    press(button, 'k', { code: 'KeyK', ctrlKey: true })
    await flushPromises()
    expect(recentFixture.load).toHaveBeenCalledTimes(1)
    const palette = wrapper.findComponent(GlobalCommandPalette)
    expect(palette.props('visible')).toBe(true)
    const search = palette.get('#global-command-palette-search')
    press(search.element, 'Escape')
    await flushPromises()
    expect(palette.props('visible')).toBe(false)

    recentFixture.entries.value = [{
      key: 'novels::novel::late-recent', activityId: 'activity-late', resourceId: 'late-recent',
      canonicalType: 'novel', pageId: 'novels', action: 'view', occurredAt: '2026-01-01T00:00:00.000Z',
      name: 'Late recent', cover: '', format: 'TXT', typeLabelKey: 'home.typeNovel', iconKey: 'novel',
    }]
    resolveRecentLoad()
    await flushPromises()

    expect(palette.props('visible')).toBe(false)
    expect(navigateTarget).not.toHaveBeenCalled()
  })

  it.each(['.modal-overlay', '.dialog-overlay', '[role="alertdialog"]'])(
    'blocks Ctrl+K while an existing %s overlay is open', async selector => {
      const wrapper = mountTracked(GlobalShortcutHost, { props: { ...hostProps, navigateTarget: vi.fn() } })
      const overlay = document.createElement('div')
      if (selector.startsWith('[')) overlay.setAttribute('role', 'alertdialog')
      else overlay.className = selector.slice(1)
      const button = document.createElement('button')
      overlay.append(button)
      document.body.append(overlay)

      const event = press(button, 'k', { code: 'KeyK', ctrlKey: true })
      await flushPromises()
      expect(event.defaultPrevented).toBe(false)
      expect(wrapper.findComponent(GlobalCommandPalette).props('visible')).toBe(false)
    },
  )

  it('keeps palette selection by identity when recent entries arrive asynchronously and ignores IME Enter', async () => {
    const first: CommandPaletteEntry = { kind: 'page', key: 'first', title: 'First', icon: 'home', payload: {} }
    const second: CommandPaletteEntry = { kind: 'page', key: 'second', title: 'Second', icon: 'home', payload: {} }
    const recent: CommandPaletteEntry = { kind: 'recent', key: 'recent-one', title: 'Recent', icon: 'novel', payload: {} }
    const wrapper = mountTracked(GlobalCommandPalette, {
      props: { visible: true, query: '', pages: [first, second], categories: [], recent: [], resources: [], loadingRecent: true, searchFailed: false },
    })
    await flushPromises()
    const search = wrapper.get('#global-command-palette-search')
    await search.trigger('keydown', { key: 'ArrowDown' })
    const selectedId = search.attributes('aria-activedescendant')
    await wrapper.setProps({ recent: [recent], loadingRecent: false })
    expect(search.attributes('aria-activedescendant')).toBe(selectedId)

    const composingEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    Object.defineProperty(composingEnter, 'isComposing', { value: true })
    search.element.dispatchEvent(composingEnter)
    expect(wrapper.emitted('select')).toBeUndefined()
  })
})

describe('shared shortcut modal guard', () => {
  it('leaves a nested ARIA button under its own keyboard handler', () => {
    const card = document.createElement('span')
    card.setAttribute('role', 'button')
    const nestedAction = document.createElement('span')
    nestedAction.setAttribute('role', 'button')
    nestedAction.tabIndex = 0
    card.append(nestedAction)
    document.body.append(card)

    expect(isNestedQuickLookInteractiveTarget(card, card)).toBe(false)
    expect(isNestedQuickLookInteractiveTarget(nestedAction, card)).toBe(true)
  })

  it.each(['.modal-overlay', '.dialog-overlay', '[role="alertdialog"]', '[role="dialog"][aria-modal="true"]'])(
    'recognizes %s as an active blocking overlay', selector => {
      const overlay = document.createElement('div')
      if (selector.startsWith('[')) {
        const role = selector.match(/role="([^"]+)/)?.[1]
        if (role) overlay.setAttribute('role', role)
        if (selector.includes('aria-modal')) overlay.setAttribute('aria-modal', 'true')
      } else overlay.className = selector.slice(1)
      document.body.append(overlay)
      expect(hasBlockingShortcutOverlay()).toBe(true)
      overlay.remove()
    },
  )
})
