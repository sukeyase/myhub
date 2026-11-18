import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, toRaw } from 'vue'
import BaseView from '../../components/BaseView.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'

const syntheticThemeLease = vi.hoisted(() => ({ acquired: 0, released: 0 }))

vi.mock('../../composables/themeAssets/useThemeAssets', () => ({
  acquireThemeAssets: () => {
    syntheticThemeLease.acquired += 1
    let released = false
    return () => {
      if (released) return
      released = true
      syntheticThemeLease.released += 1
    }
  },
  getThemePack: () => 'a',
}))

type MenuItem = {
  key: string
  icon: string
  label: string
  children?: MenuItem[]
}

type SyntheticResource = {
  id: string
  resourceType: string
  name: string
}

type BaseViewMenuApi = {
  showContextMenuHandler: (event: MouseEvent, item: unknown, menuItems?: MenuItem[]) => void
  handleContextMenuClick: (menuItem: MenuItem) => void
  closeContextMenu: () => void
}

type FixtureCleanupFacts = {
  cleanupErrors: string[]
  themeLeasesAcquired: number
  themeLeasesReleased: number
  ownedMenusRemainingAfterUnmount: number
  ownedMenusRemainingAfterFixtureCleanup: number
  pageHostConnectedAfterCleanup: boolean
  preexistingBodyNodesRemoved: number
}

type MenuFixture = {
  marker: string
  pageHost: HTMLDivElement
  wrapper: VueWrapper
  api: BaseViewMenuApi
  currentMenu: () => HTMLElement
  connectedMenus: () => HTMLElement[]
  addRestorer: (restore: () => void) => void
  dispose: () => Promise<FixtureCleanupFacts>
}

const rendererTimers = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] as const
let rendererTimerPrimed = false
let nextFixtureId = 0

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function primeVueRendererTimer(): Promise<void> {
  if (rendererTimerPrimed) return

  const previousBodyNodes = new Set(Array.from(document.body.childNodes))
  const primerRoot = document.createElement('div')
  let wrapper: VueWrapper | null = null
  let fakeTimersActive = false
  const cleanupErrors: string[] = []
  let preparationError: unknown = null

  try {
    document.body.appendChild(primerRoot)
    vi.useFakeTimers({ toFake: [...rendererTimers] })
    fakeTimersActive = true
    if (vi.getTimerCount() !== 0) {
      throw new Error('Expected no timers before the owned empty Vue initialization')
    }

    wrapper = mount(defineComponent({
      name: 'ResourceContextMenuVueRendererPrimer',
      render: () => h('div'),
    }), { attachTo: primerRoot })

    const initializationTimerCount = vi.getTimerCount()
    if (initializationTimerCount !== 1) {
      throw new Error(`Expected one Vue renderer initialization timer, found ${initializationTimerCount}`)
    }

    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    await nextTick()
    if (vi.getTimerCount() !== 0) {
      throw new Error('The owned empty Vue initialization left timers after its 3000ms task')
    }
    rendererTimerPrimed = true
  } catch (error) {
    preparationError = error
  } finally {
    if (wrapper) {
      try {
        wrapper.unmount()
      } catch (error) {
        cleanupErrors.push(`unmount owned empty Vue initialization: ${errorMessage(error)}`)
      }
    }

    if (fakeTimersActive) {
      try {
        if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(3000)
        const remainingTimers = vi.getTimerCount()
        if (remainingTimers !== 0) cleanupErrors.push(`owned Vue initialization timer residue: ${remainingTimers}`)
      } catch (error) {
        cleanupErrors.push(`drain owned empty Vue initialization: ${errorMessage(error)}`)
      }
      vi.useRealTimers()
    }

    if (primerRoot.parentNode === document.body) document.body.removeChild(primerRoot)
    else if (primerRoot.isConnected) cleanupErrors.push('owned empty Vue initialization root moved outside document.body')
    const removedBaselineNodes = Array.from(previousBodyNodes).filter((node) => !node.isConnected)
    if (removedBaselineNodes.length > 0) cleanupErrors.push(`preexisting body nodes removed: ${removedBaselineNodes.length}`)
  }

  const failures = [
    ...(preparationError === null ? [] : [`Vue renderer initialization: ${errorMessage(preparationError)}`]),
    ...cleanupErrors,
  ]
  if (failures.length > 0) throw new Error(failures.join('\n'))
}

function isOwnedMenuRoot(element: HTMLElement, marker: string): boolean {
  return element.classList.contains('fun-context-menu')
    && Array.from(element.querySelectorAll('.fun-context-label'))
      .some((label) => label.textContent?.includes(marker))
}

async function mountMenuFixture(
  onContextMenuClick?: (payload: { item: MenuItem; selectedItem: unknown }, baseView: BaseViewMenuApi) => void,
): Promise<MenuFixture> {
  await primeVueRendererTimer()

  const marker = `resource-context-contract-${++nextFixtureId}`
  const bodyNodesBeforeMount = Array.from(document.body.childNodes)
  const themeAcquireStart = syntheticThemeLease.acquired
  const themeReleaseStart = syntheticThemeLease.released
  const ownedMenuRoots = new Set<HTMLElement>()
  const restorers: Array<() => void> = []
  const pageHost = document.createElement('div')
  pageHost.className = 'resource-context-contract-page-host'
  pageHost.dataset.testid = marker
  pageHost.style.transform = 'translate(32px, 24px)'
  pageHost.style.overflow = 'hidden'
  document.body.appendChild(pageHost)

  let wrapper: VueWrapper
  try {
    const harness = defineComponent({
      name: 'ResourceContextMenuRuntimeHarness',
      emits: ['context-menu-click'],
      setup(_props, { emit }) {
        const baseView = ref<any>(null)
        const handleContextMenuClick = (payload: { item: MenuItem; selectedItem: unknown }) => {
          emit('context-menu-click', payload)
          if (baseView.value && onContextMenuClick) onContextMenuClick(payload, baseView.value)
        }
        return () => h(BaseView, {
          ref: baseView,
          items: [],
          filteredItems: [],
          folders: [],
          contextMenuItems: [],
          hasVisibleContent: true,
          toolbarConfig: {
            items: [],
            addButtonText: 'Add',
            addFolderButtonText: 'Add folder',
            importBookmarkButtonText: 'Import',
            searchPlaceholder: 'Search',
            sortOptions: [],
            pageType: 'games',
          },
          paginationConfig: {
            currentPage: 1,
            totalPages: 1,
            pageSize: 20,
            totalItems: 0,
            itemType: 'resources',
          },
          onContextMenuClick: handleContextMenuClick,
        })
      },
    })
    wrapper = mount(harness, {
      attachTo: pageHost,
      global: {
        components: { 'fun-context-menu': FunContextMenu },
        stubs: {
          GameToolbar: true,
          'fun-empty-state': true,
          'fun-pagination': true,
        },
      },
    })
  } catch (error) {
    if (pageHost.parentNode === document.body) document.body.removeChild(pageHost)
    throw error
  }

  const baseViewWrapper = wrapper.findComponent(BaseView)
  if (!baseViewWrapper.exists()) throw new Error('The runtime harness did not mount the real BaseView')
  const api = baseViewWrapper.vm as unknown as BaseViewMenuApi
  let cleanupFacts: FixtureCleanupFacts | null = null

  const collectOwnedMenuRoots = (): HTMLElement[] => {
    const roots = Array.from(document.querySelectorAll<HTMLElement>('.fun-context-menu'))
      .filter((element) => isOwnedMenuRoot(element, marker))
    for (const root of roots) ownedMenuRoots.add(root)
    return roots
  }

  return {
    marker,
    pageHost,
    wrapper,
    api,
    currentMenu() {
      const connected = collectOwnedMenuRoots().filter((element) => element.isConnected)
      expect(connected, 'the fixture should own exactly one visible real FunContextMenu').toHaveLength(1)
      return connected[0]
    },
    connectedMenus: () => collectOwnedMenuRoots().filter((element) => element.isConnected),
    addRestorer(restore) {
      restorers.push(restore)
    },
    async dispose() {
      if (cleanupFacts) return cleanupFacts
      const cleanupErrors: string[] = []
      collectOwnedMenuRoots()

      try {
        wrapper.unmount()
      } catch (error) {
        cleanupErrors.push(`unmount BaseView fixture: ${errorMessage(error)}`)
      }
      try {
        await nextTick()
      } catch (error) {
        cleanupErrors.push(`settle BaseView unmount: ${errorMessage(error)}`)
      }

      collectOwnedMenuRoots()
      const menusAfterUnmount = Array.from(ownedMenuRoots).filter((element) => element.isConnected).length

      for (const restore of restorers.splice(0).reverse()) {
        try {
          restore()
        } catch (error) {
          cleanupErrors.push(`restore owned DOM observation: ${errorMessage(error)}`)
        }
      }

      for (const menu of ownedMenuRoots) {
        if (menu.isConnected && menu.parentNode) menu.parentNode.removeChild(menu)
      }
      if (pageHost.isConnected) pageHost.remove()

      cleanupFacts = {
        cleanupErrors,
        themeLeasesAcquired: syntheticThemeLease.acquired - themeAcquireStart,
        themeLeasesReleased: syntheticThemeLease.released - themeReleaseStart,
        ownedMenusRemainingAfterUnmount: menusAfterUnmount,
        ownedMenusRemainingAfterFixtureCleanup: Array.from(ownedMenuRoots)
          .filter((element) => element.isConnected).length,
        pageHostConnectedAfterCleanup: pageHost.isConnected,
        preexistingBodyNodesRemoved: bodyNodesBeforeMount.filter((node) => !node.isConnected).length,
      }
      return cleanupFacts
    },
  }
}

function expectFixtureClean(facts: FixtureCleanupFacts): void {
  expect(facts.cleanupErrors).toEqual([])
  expect(facts.themeLeasesAcquired).toBe(1)
  expect(facts.themeLeasesReleased).toBe(1)
  expect(facts.ownedMenusRemainingAfterUnmount).toBe(0)
  expect(facts.ownedMenusRemainingAfterFixtureCleanup).toBe(0)
  expect(facts.pageHostConnectedAfterCleanup).toBe(false)
  expect(facts.preexistingBodyNodesRemoved).toBe(0)
}

function makeResource(fixture: MenuFixture, suffix: string): SyntheticResource {
  return {
    id: `${fixture.marker}-${suffix}`,
    resourceType: 'game',
    name: `${fixture.marker} ${suffix}`,
  }
}

function makeMenuItem(fixture: MenuFixture, suffix: string, children?: MenuItem[]): MenuItem {
  return {
    key: `${fixture.marker}-${suffix}`,
    icon: 'icon:eye',
    label: `${fixture.marker} ${suffix}`,
    ...(children ? { children } : {}),
  }
}

function showMenu(
  fixture: MenuFixture,
  resource: SyntheticResource,
  items: MenuItem[],
  clientX = 120,
  clientY = 220,
): MouseEvent {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX,
    clientY,
  })
  fixture.api.showContextMenuHandler(event, resource, items)
  return event
}

function menuItemElement(menu: HTMLElement, label: string): HTMLElement {
  const item = Array.from(menu.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find((element) => element.querySelector('.fun-context-label')?.textContent === label)
  if (!item) throw new Error(`Visible menu item not found: ${label}`)
  return item
}

function dispatchMouseEvent(element: Element, type: string): void {
  element.dispatchEvent(new MouseEvent(type, { bubbles: false, cancelable: true }))
}

function makeRect(top: number, left: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    top,
    left,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({ top, left, width, height }),
  } as DOMRect
}

function sameDescriptor(
  actual: PropertyDescriptor | undefined,
  expected: PropertyDescriptor | undefined,
): boolean {
  if (!actual || !expected) return actual === expected
  return actual.configurable === expected.configurable
    && actual.enumerable === expected.enumerable
    && actual.writable === expected.writable
    && actual.value === expected.value
    && actual.get === expected.get
    && actual.set === expected.set
}

function spyOwnedRect(
  fixture: MenuFixture,
  element: HTMLElement,
  rect: DOMRect,
  onMeasure?: () => void,
): void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(element, 'getBoundingClientRect')
  const spy = vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => {
    onMeasure?.()
    return rect
  })
  fixture.addRestorer(() => {
    spy.mockRestore()
    if (!sameDescriptor(Object.getOwnPropertyDescriptor(element, 'getBoundingClientRect'), originalDescriptor)) {
      throw new Error('Owned getBoundingClientRect descriptor was not restored')
    }
  })
}

function setViewport(width: number, height: number): { restore: () => void; wasRestored: () => boolean } {
  const previousWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
  const previousHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
  let restored = false

  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    enumerable: previousWidth?.enumerable ?? true,
    writable: true,
    value: width,
  })
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    enumerable: previousHeight?.enumerable ?? true,
    writable: true,
    value: height,
  })

  return {
    restore() {
      if (restored) return
      restored = true
      if (previousWidth) Object.defineProperty(window, 'innerWidth', previousWidth)
      else Reflect.deleteProperty(window, 'innerWidth')
      if (previousHeight) Object.defineProperty(window, 'innerHeight', previousHeight)
      else Reflect.deleteProperty(window, 'innerHeight')
    },
    wasRestored() {
      return restored
        && sameDescriptor(Object.getOwnPropertyDescriptor(window, 'innerWidth'), previousWidth)
        && sameDescriptor(Object.getOwnPropertyDescriptor(window, 'innerHeight'), previousHeight)
    },
  }
}

function observeDocumentClickListeners() {
  const addDescriptor = Object.getOwnPropertyDescriptor(document, 'addEventListener')
  const removeDescriptor = Object.getOwnPropertyDescriptor(document, 'removeEventListener')
  const addSpy = vi.spyOn(document, 'addEventListener')
  const removeSpy = vi.spyOn(document, 'removeEventListener')

  const clickCalls = (spy: typeof addSpy) => spy.mock.calls
    .filter(([type, listener]) => type === 'click' && listener !== null)
    .map(([type, listener, options]) => ({
      type,
      listener: listener as EventListenerOrEventListenerObject,
      capture: typeof options === 'boolean' ? options : Boolean(options?.capture),
    }))

  return {
    addedClicks: () => clickCalls(addSpy),
    removedClicks: () => clickCalls(removeSpy),
    restore(): boolean {
      addSpy.mockRestore()
      removeSpy.mockRestore()
      return sameDescriptor(Object.getOwnPropertyDescriptor(document, 'addEventListener'), addDescriptor)
        && sameDescriptor(Object.getOwnPropertyDescriptor(document, 'removeEventListener'), removeDescriptor)
    },
  }
}

async function withOwnedFakeClock(run: () => Promise<void>): Promise<void> {
  await primeVueRendererTimer()
  vi.useFakeTimers({ toFake: [...rendererTimers] })
  let remainingTimers = 0
  try {
    expect(vi.getTimerCount(), 'the isolated menu clock should start empty').toBe(0)
    await run()
  } finally {
    if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(150)
    remainingTimers = vi.getTimerCount()
    vi.useRealTimers()
  }
  if (remainingTimers !== 0) throw new Error(`Owned context-menu timers remained after cleanup: ${remainingTimers}`)
}

describe('Resource context menu public runtime contract', () => {
  it('opens the real menu outside its transformed page subtree and emits the original resource/item references', async () => {
    const fixture = await mountMenuFixture()
    let cleanup: FixtureCleanupFacts
    try {
      const resource = makeResource(fixture, 'resource-a')
      const action = makeMenuItem(fixture, 'open')
      const event = showMenu(fixture, resource, [action])
      await nextTick()
      await flushPromises()

      const menu = fixture.currentMenu()
      expect(event.defaultPrevented).toBe(true)
      expect(fixture.wrapper.findComponent(FunContextMenu).exists()).toBe(true)
      expect(fixture.pageHost.contains(menu)).toBe(false)
      expect(document.body.contains(menu)).toBe(true)
      expect(menuItemElement(menu, action.label).classList.contains('fun-context-item')).toBe(true)

      menuItemElement(menu, action.label).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await nextTick()
      const emissions = fixture.wrapper.emitted('context-menu-click') ?? []
      expect(emissions).toHaveLength(1)
      const payload = emissions[0][0] as { item: MenuItem; selectedItem: unknown }
      expect(toRaw(payload.item)).toBe(action)
      expect(toRaw(payload.selectedItem)).toBe(resource)
    } finally {
      cleanup = await fixture.dispose()
    }
    expectFixtureClean(cleanup)
  })

  it('keeps middle coordinates unchanged and reclamps a reopened menu to the controlled 800x900 viewport', async () => {
    const fixture = await mountMenuFixture()
    const viewport = setViewport(800, 900)
    let cleanup: FixtureCleanupFacts
    let viewportRestored = false
    try {
      const resource = makeResource(fixture, 'positioned-resource')
      const action = makeMenuItem(fixture, 'positioned-action')
      showMenu(fixture, resource, [action], 120, 220)
      await nextTick()
      const firstMenu = fixture.currentMenu()
      let firstRectCalls = 0
      spyOwnedRect(fixture, firstMenu, makeRect(0, 0, 160, 180), () => { firstRectCalls += 1 })
      await flushPromises()
      await nextTick()

      expect(firstRectCalls).toBeGreaterThan(0)
      expect(firstMenu.style.left).toBe('120px')
      expect(firstMenu.style.top).toBe('220px')

      fixture.api.closeContextMenu()
      await nextTick()
      await flushPromises()
      expect(fixture.connectedMenus()).toHaveLength(0)

      showMenu(fixture, resource, [action], 780, 880)
      await nextTick()
      const reopenedMenu = fixture.currentMenu()
      let reopenedRectCalls = 0
      spyOwnedRect(fixture, reopenedMenu, makeRect(0, 0, 160, 180), () => { reopenedRectCalls += 1 })
      await flushPromises()
      await nextTick()

      expect(reopenedRectCalls).toBeGreaterThan(0)
      expect(reopenedMenu.style.left).toBe('620px')
      expect(reopenedMenu.style.top).toBe('720px')
    } finally {
      cleanup = await fixture.dispose()
      viewport.restore()
      viewportRestored = viewport.wasRestored()
    }
    expectFixtureClean(cleanup)
    expect(viewportRestored).toBe(true)
  })

  it('opens a measured submenu within the viewport and emits only the clicked leaf with the original resource', async () => {
    const fixture = await mountMenuFixture()
    const viewport = setViewport(800, 900)
    let cleanup: FixtureCleanupFacts
    let viewportRestored = false
    try {
      const resource = makeResource(fixture, 'submenu-resource')
      const leaf = makeMenuItem(fixture, 'leaf')
      const parent = makeMenuItem(fixture, 'parent', [leaf])
      showMenu(fixture, resource, [parent])
      await nextTick()
      await flushPromises()

      const menu = fixture.currentMenu()
      const parentItem = menuItemElement(menu, parent.label)
      const parentRow = parentItem.closest<HTMLElement>('.fun-context-item-wrapper')
      if (!parentRow) throw new Error('The real submenu parent row was not rendered')
      spyOwnedRect(fixture, parentRow, makeRect(100, 648, 32, 80))
      dispatchMouseEvent(parentRow, 'mouseenter')
      await nextTick()

      const submenu = menu.querySelector<HTMLElement>('.fun-context-submenu')
      if (!submenu) throw new Error('The real FunContextMenu submenu was not rendered after hover')
      spyOwnedRect(fixture, submenu, makeRect(0, 0, 160, 180))
      await flushPromises()
      await nextTick()

      expect(submenu.style.left).toBe('524px')
      expect(submenu.style.top).toBe('100px')
      parentItem.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      expect(fixture.wrapper.emitted('context-menu-click') ?? []).toHaveLength(0)

      menuItemElement(submenu, leaf.label).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await nextTick()
      const emissions = fixture.wrapper.emitted('context-menu-click') ?? []
      expect(emissions).toHaveLength(1)
      const payload = emissions[0][0] as { item: MenuItem; selectedItem: unknown }
      expect(toRaw(payload.item)).toBe(leaf)
      expect(toRaw(payload.selectedItem)).toBe(resource)
      expect(fixture.connectedMenus()).toHaveLength(0)
    } finally {
      cleanup = await fixture.dispose()
      viewport.restore()
      viewportRestored = viewport.wasRestored()
    }
    expectFixtureClean(cleanup)
    expect(viewportRestored).toBe(true)
  })

  it('closes on an outside document click and uses only the next resource custom menu after reopening', async () => {
    const fixture = await mountMenuFixture()
    const outsideTarget = document.createElement('button')
    outsideTarget.dataset.testid = 'resource-context-contract-outside-target'
    document.body.appendChild(outsideTarget)
    let cleanup: FixtureCleanupFacts
    try {
      const resourceA = makeResource(fixture, 'resource-a')
      const firstAction = makeMenuItem(fixture, 'first-custom-action')
      showMenu(fixture, resourceA, [firstAction])
      await nextTick()
      await flushPromises()
      expect(menuItemElement(fixture.currentMenu(), firstAction.label)).toBeTruthy()

      outsideTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await nextTick()
      await flushPromises()
      expect(fixture.connectedMenus()).toHaveLength(0)

      const resourceB = makeResource(fixture, 'resource-b')
      const secondAction = makeMenuItem(fixture, 'second-custom-action')
      showMenu(fixture, resourceB, [secondAction])
      await nextTick()
      await flushPromises()
      const reopenedMenu = fixture.currentMenu()
      const visibleLabels = Array.from(reopenedMenu.querySelectorAll('.fun-context-label'))
        .map((element) => element.textContent)
      expect(visibleLabels).toEqual([secondAction.label])
      expect(visibleLabels).not.toContain(firstAction.label)

      menuItemElement(reopenedMenu, secondAction.label)
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await nextTick()
      const emissions = fixture.wrapper.emitted('context-menu-click') ?? []
      expect(emissions).toHaveLength(1)
      const payload = emissions[0][0] as { item: MenuItem; selectedItem: unknown }
      expect(toRaw(payload.item)).toBe(secondAction)
      expect(toRaw(payload.selectedItem)).toBe(resourceB)

      showMenu(fixture, makeResource(fixture, 'close-resource'), [makeMenuItem(fixture, 'close-action')])
      await nextTick()
      fixture.api.closeContextMenu()
      await nextTick()
      await flushPromises()
      expect(fixture.connectedMenus()).toHaveLength(0)
      expect(outsideTarget.isConnected).toBe(true)
    } finally {
      cleanup = await fixture.dispose()
      if (outsideTarget.parentNode === document.body) document.body.removeChild(outsideTarget)
    }
    expectFixtureClean(cleanup)
  })

  it('consumes each clicked leaf before emit so a synchronous new menu survives and stale leaves stay inert', async () => {
    let itemAToReopen: MenuItem | null = null
    let openBMenu: ((baseView: BaseViewMenuApi) => void) | null = null
    let cleanup: FixtureCleanupFacts | null = null
    const fixture = await mountMenuFixture((payload, baseView) => {
      if (itemAToReopen && toRaw(payload.item) === itemAToReopen) openBMenu?.(baseView)
    })
    const resourceA = makeResource(fixture, 'resource-a')
    const resourceB = makeResource(fixture, 'resource-b')
    const itemA = makeMenuItem(fixture, 'open-a')
    const itemB = makeMenuItem(fixture, 'play-b')
    itemAToReopen = itemA
    openBMenu = (baseView) => baseView.showContextMenuHandler(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 140, clientY: 240 }),
      resourceB,
      [itemB],
    )

    try {
      showMenu(fixture, resourceA, [itemA])
      await nextTick()
      await flushPromises()
      menuItemElement(fixture.currentMenu(), itemA.label)
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await nextTick()
      await flushPromises()

      const emissionsAfterA = fixture.wrapper.emitted('context-menu-click') ?? []
      expect(emissionsAfterA).toHaveLength(1)
      expect(menuItemElement(fixture.currentMenu(), itemB.label)).toBeTruthy()
      let payload = emissionsAfterA[0][0] as { item: MenuItem; selectedItem: unknown }
      expect(toRaw(payload.item)).toBe(itemA)
      expect(toRaw(payload.selectedItem)).toBe(resourceA)

      fixture.api.handleContextMenuClick(itemA)
      await nextTick()
      expect(fixture.wrapper.emitted('context-menu-click')).toHaveLength(1)
      expect(menuItemElement(fixture.currentMenu(), itemB.label)).toBeTruthy()

      menuItemElement(fixture.currentMenu(), itemB.label)
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await nextTick()
      expect(fixture.wrapper.emitted('context-menu-click')).toHaveLength(2)
      payload = (fixture.wrapper.emitted('context-menu-click') ?? [])[1][0] as { item: MenuItem; selectedItem: unknown }
      expect(toRaw(payload.item)).toBe(itemB)
      expect(toRaw(payload.selectedItem)).toBe(resourceB)

      fixture.api.handleContextMenuClick(itemB)
      await nextTick()
      expect(fixture.wrapper.emitted('context-menu-click')).toHaveLength(2)

      const itemC = makeMenuItem(fixture, 'close-c')
      showMenu(fixture, makeResource(fixture, 'resource-c'), [itemC])
      await nextTick()
      fixture.api.closeContextMenu()
      await nextTick()
      fixture.api.handleContextMenuClick(itemC)
      await nextTick()
      expect(fixture.wrapper.emitted('context-menu-click')).toHaveLength(2)
    } finally {
      cleanup = await fixture.dispose()
    }
    expectFixtureClean(cleanup)
  })

  it('cancels every overlapping 150ms leave task when the public close method hides the menu', async () => {
    await withOwnedFakeClock(async () => {
      const fixture = await mountMenuFixture()
      let cleanup: FixtureCleanupFacts
      try {
        const resource = makeResource(fixture, 'close-timer-resource')
        const parent = makeMenuItem(fixture, 'timer-parent', [makeMenuItem(fixture, 'timer-leaf')])
        showMenu(fixture, resource, [parent])
        await nextTick()
        await flushPromises()
        const menu = fixture.currentMenu()
        const parentRow = menuItemElement(menu, parent.label).closest<HTMLElement>('.fun-context-item-wrapper')
        if (!parentRow) throw new Error('The real submenu parent row was not rendered')
        dispatchMouseEvent(parentRow, 'mouseenter')
        await nextTick()
        const submenu = menu.querySelector<HTMLElement>('.fun-context-submenu')
        if (!submenu) throw new Error('The real submenu was not rendered after hover')

        dispatchMouseEvent(parentRow, 'mouseleave')
        dispatchMouseEvent(submenu, 'mouseleave')
        expect(vi.getTimerCount()).toBe(1)

        fixture.api.closeContextMenu()
        await nextTick()
        await flushPromises()
        expect(fixture.connectedMenus()).toHaveLength(0)
        expect(vi.getTimerCount()).toBe(0)
        await vi.advanceTimersByTimeAsync(150)
        expect(fixture.wrapper.emitted('context-menu-click') ?? []).toHaveLength(0)
      } finally {
        cleanup = await fixture.dispose()
      }
      expectFixtureClean(cleanup)
    })
  })

  it('clears overlapping leave tasks and pairs its owned document listener on unmount without disturbing a sentinel', async () => {
    await withOwnedFakeClock(async () => {
      const externalNode = document.createElement('aside')
      externalNode.dataset.testid = 'resource-context-contract-external-sentinel'
      document.body.appendChild(externalNode)
      const sentinelListener = vi.fn()
      document.addEventListener('click', sentinelListener)
      const listenerObserver = observeDocumentClickListeners()
      let fixture: MenuFixture | null = null
      let cleanup: FixtureCleanupFacts | null = null
      let listenerDescriptorsRestored = false
      try {
        const mountedFixture = await mountMenuFixture()
        fixture = mountedFixture
        const resource = makeResource(mountedFixture, 'unmount-resource')
        const parent = makeMenuItem(mountedFixture, 'unmount-parent', [makeMenuItem(mountedFixture, 'unmount-leaf')])
        showMenu(mountedFixture, resource, [parent])
        await nextTick()
        await flushPromises()
        const menu = mountedFixture.currentMenu()
        const parentRow = menuItemElement(menu, parent.label).closest<HTMLElement>('.fun-context-item-wrapper')
        if (!parentRow) throw new Error('The real submenu parent row was not rendered')
        dispatchMouseEvent(parentRow, 'mouseenter')
        await nextTick()
        const submenu = menu.querySelector<HTMLElement>('.fun-context-submenu')
        if (!submenu) throw new Error('The real submenu was not rendered after hover')
        dispatchMouseEvent(parentRow, 'mouseleave')
        dispatchMouseEvent(submenu, 'mouseleave')
        expect(vi.getTimerCount()).toBe(1)

        cleanup = await mountedFixture.dispose()
        expectFixtureClean(cleanup)
        expect(mountedFixture.wrapper.emitted('context-menu-click') ?? []).toHaveLength(0)
        expect(vi.getTimerCount()).toBe(0)

        const registrations = listenerObserver.addedClicks()
        expect(registrations).toHaveLength(1)
        const registeredListener = registrations[0]
        const removals = listenerObserver.removedClicks()
          .filter((call) => call.listener === registeredListener.listener)
        expect(removals).toHaveLength(1)
        expect(removals[0].capture).toBe(registeredListener.capture)

        document.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
        expect(sentinelListener).toHaveBeenCalledTimes(1)
        expect(externalNode.isConnected).toBe(true)
        await vi.advanceTimersByTimeAsync(150)
        expect(mountedFixture.wrapper.emitted('context-menu-click') ?? []).toHaveLength(0)
      } finally {
        if (fixture) cleanup = await fixture.dispose()
        listenerDescriptorsRestored = listenerObserver.restore()
        document.removeEventListener('click', sentinelListener)
        if (externalNode.parentNode === document.body) document.body.removeChild(externalNode)
      }
      if (!cleanup) throw new Error('The owned menu fixture did not return its cleanup record')
      expectFixtureClean(cleanup)
      expect(listenerDescriptorsRestored).toBe(true)
    })
  })
})
