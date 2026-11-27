import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import BaseView from '../components/BaseView.vue'
import ResourceLibraryFolderTree from '../components/resource-library/ResourceLibraryFolderTree.vue'
import TabBar from '../components/TabBar.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import i18n from '../locales'
import {
  useResourceLibraryActions,
  type FolderContextMenuPayload,
  type ResourceContextMenuPayload,
} from '../composables/useResourceLibraryActions'
import type { ResourceFolderData } from '../types/ResourceFolder'
import type { FolderTabOpenInput, StateResult, WorkspaceTabProjection, ActivationAck, RouteReady } from '../types/workspace-tab'
import type { ResourceFolderTreeRow } from '../composables/useResourceLibraryFolderTree'

type MainFolderTabState = {
  snapshot: () => WorkspaceTabProjection
  openFolder: (input: FolderTabOpenInput) => StateResult
  activationAck: (input: ActivationAck) => StateResult
  routeReady: (input: RouteReady) => StateResult
}

const { createWorkspaceTabState } = require('../../electron/window/workspace-tab-state.js') as {
  createWorkspaceTabState: () => MainFolderTabState
}

type MainOpenResult = { success: boolean; tabId?: string; error?: string }
type BaseViewMenuApi = {
  showContextMenuHandler: (
    event: MouseEvent,
    item: unknown,
    menuItems?: FolderContextMenuPayload['menuItems'],
  ) => void
}

type BaseViewMenuOwnership = {
  preexistingRoots: Set<HTMLElement>
  ownedRoots: Set<HTMLElement>
}

const baseViewMenuOwnership = new WeakMap<VueWrapper, BaseViewMenuOwnership>()

function currentMenuRoots(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-menu'))
}

function snapshotMenuRoots(): Set<HTMLElement> {
  return new Set(currentMenuRoots())
}

function captureMenuOpenedBy(wrapper: VueWrapper, rootsBeforeOpen: Set<HTMLElement>): HTMLElement {
  const ownership = baseViewMenuOwnership.get(wrapper)
  if (!ownership) throw new Error('BaseView menu owner was not registered by this fixture')

  const addedRoots = currentMenuRoots().filter((root) => (
    !rootsBeforeOpen.has(root) && !ownership.preexistingRoots.has(root)
  ))
  for (const root of addedRoots) ownership.ownedRoots.add(root)
  if (addedRoots.length !== 1) {
    throw new Error(`Expected one menu opened by this BaseView, found ${addedRoots.length}`)
  }
  return addedRoots[0]
}

function connectedMenusOwnedBy(wrapper: VueWrapper): HTMLElement[] {
  const ownership = baseViewMenuOwnership.get(wrapper)
  if (!ownership) throw new Error('BaseView menu owner was not registered by this fixture')
  return Array.from(ownership.ownedRoots).filter((root) => root.isConnected)
}

function menuItemElement(menu: HTMLElement, label: string): HTMLElement {
  const item = Array.from(menu.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find((element) => element.querySelector('.fun-context-label')?.textContent === label)
  if (!item) throw new Error(`BaseView menu item was not rendered: ${label}`)
  return item
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

function makeFolder(id = 'foldera', pageId = 'games'): ResourceFolderData {
  return {
    id,
    pageId,
    resourceType: 'game',
    name: 'Folder A',
    description: '',
    tags: [],
    metadata: {},
    defaultOpenMode: 'expand',
    parentFolderId: null,
    createdAt: '',
    updatedAt: '',
  }
}

function mountTree(folder: ResourceFolderData): VueWrapper {
  const row: ResourceFolderTreeRow = {
    kind: 'folder',
    id: folder.id,
    name: folder.name,
    depth: 0,
    parentFolderId: null,
    expanded: false,
    folder,
  }
  return mount(ResourceLibraryFolderTree, {
    props: {
      rows: [row],
      breadcrumb: [],
      searchActive: false,
      searchRows: [],
      searchLoading: false,
      searchTruncated: false,
      searchSkippedInvalid: 0,
      pageLabel: 'Games',
      ariaLabel: 'Folder tree',
      treeLabel: 'Folder tree',
    },
    global: { stubs: { AppIcon: true } },
    attachTo: document.body,
  })
}

function mountBaseView(): VueWrapper {
  const preexistingRoots = snapshotMenuRoots()
  const wrapper = mount(BaseView, {
    props: {
      items: [],
      filteredItems: [],
      folders: [],
      toolbarConfig: {
        items: [],
        addButtonText: 'Add',
        addFolderButtonText: 'Add folder',
        importBookmarkButtonText: 'Import',
        searchPlaceholder: 'Search',
        sortOptions: [],
        pageType: 'games',
      },
      contextMenuItems: [],
      paginationConfig: { currentPage: 1, totalPages: 1, pageSize: 20, totalItems: 0, itemType: 'items' },
      hasVisibleContent: true,
    },
    global: {
      components: { 'fun-context-menu': FunContextMenu },
      stubs: {
        GameToolbar: true,
        AppIcon: true,
        'fun-pagination': true,
        'fun-empty-state': true,
      },
    },
    attachTo: document.body,
  })
  baseViewMenuOwnership.set(wrapper, { preexistingRoots, ownedRoots: new Set() })
  return wrapper
}

function dispatchFolderContextMenu(tree: VueWrapper, button = 2): void {
  const row = tree.find('[role="treeitem"]')
  row.element.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    button,
    clientX: 12,
    clientY: 18,
  }))
}

function folderMenuPayload(tree: VueWrapper): FolderContextMenuPayload {
  const emitted = tree.emitted('contextmenu')?.[0]?.[0]
  if (!emitted || typeof emitted !== 'object') throw new Error('文件树没有发出 folder contextmenu payload')
  return emitted as FolderContextMenuPayload
}

function createCurrentConsumer() {
  const state = createWorkspaceTabState()
  const readiness = createDeferred<void>()
  const initial = state.snapshot()
  const tabBar = mount(TabBar, {
    props: {
      tabs: [...initial.tabs],
      activeTabId: initial.activeTabId,
      revision: initial.revision,
    },
    global: { stubs: { AppIcon: true } },
    attachTo: document.body,
  })

  const openFolderInTab = vi.fn(async (input: FolderTabOpenInput): Promise<MainOpenResult> => {
    const opened = state.openFolder(input)
    if (!opened.ok || !opened.tabId || !opened.opId || !opened.routeKey) {
      return { success: false, error: opened.code || 'OPEN_FAILED' }
    }
    await tabBar.setProps({
      tabs: [...opened.snapshot.tabs],
      activeTabId: opened.snapshot.activeTabId,
      revision: opened.snapshot.revision,
    })
    await readiness.promise
    const ack = state.activationAck({ tabId: opened.tabId, opId: opened.opId, phase: 'native-surface-cleared' })
    if (!ack.ok) return { success: false, error: ack.code || 'ACK_FAILED' }
    const ready = state.routeReady({
      tabId: opened.tabId,
      opId: opened.opId,
      phase: 'activation',
      routeKey: opened.routeKey,
    })
    if (!ready.ok) return { success: false, error: ready.code || 'ROUTE_NOT_READY' }
    await tabBar.setProps({
      tabs: [...ready.snapshot.tabs],
      activeTabId: ready.snapshot.activeTabId,
      revision: ready.snapshot.revision,
    })
    return { success: true, tabId: opened.tabId }
  })

  return {
    state,
    tabBar,
    openFolderInTab,
    completeReady: () => readiness.resolve(),
  }
}

function createTreeActionConsumer(
  folder: ResourceFolderData,
  currentTab: ReturnType<typeof createCurrentConsumer>,
  presentMenu?: (payload: FolderContextMenuPayload) => void,
  folderIsCurrent: () => boolean = () => true,
) {
  const openFolderWindow = vi.fn(async (_folderId: string) => ({ success: true }))
  const expandFolderInline = vi.fn()
  let actions: ReturnType<typeof useResourceLibraryActions> | null = null
  const menuReceived = vi.fn()

  actions = useResourceLibraryActions({
    handleResourceAction: async () => ({ ok: true }),
    handleContextMenu: vi.fn(),
    handleContextMenuClick: async (payload) => {
      if (typeof payload.selectedItem.id !== 'string' || payload.selectedItem.id !== folder.id) return
      if (payload.item.key === 'openFolderInTab') {
        await actions?.onFolderTreeOpenTab(folder.id)
        return
      }
      if (payload.item.key === 'openFolderInWindow') {
        await openFolderWindow(folder.id)
        return
      }
      if (payload.item.key === 'expandFolderInline') expandFolderInline()
    },
    handleFolderCardContextMenu: (payload) => {
      menuReceived(payload)
      presentMenu?.(payload)
    },
    handleFolderClick: vi.fn(),
    handleFolderTreeOpenWindow: vi.fn(),
    handleFolderTreeOpenTab: async (folderId) => {
      await currentTab.openFolderInTab({
        folderId,
        pageId: folder.pageId,
        mode: 'explicit-new-tab',
      })
    },
    showAddDialogHandler: vi.fn(),
    openAddFolderDialog: vi.fn(),
    isFolderCurrent: (candidate) => folderIsCurrent() && candidate.id === folder.id && candidate.pageId === folder.pageId,
    isFolderIdCurrent: (folderId) => folderIsCurrent() && folderId === folder.id,
  })

  return { actions, menuReceived, openFolderWindow, expandFolderInline }
}

let previousLocale: typeof i18n.global.locale.value = i18n.global.locale.value
const mountedWrappers: VueWrapper[] = []

beforeEach(() => {
  previousLocale = i18n.global.locale.value
})

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  i18n.global.locale.value = previousLocale
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('Round 23 folder-tree context open in main tab', () => {
  it('offers the translated new-tab item from the mounted folder tree in all four locales', async () => {
    const labels = [
      ['zh-CN', '在新标签页打开'],
      ['zh-TW', '在新標籤頁開啟'],
      ['en', 'Open in new tab'],
      ['ja', '新しいタブで開く'],
    ] as const

    for (const [locale, label] of labels) {
      i18n.global.locale.value = locale
      const tree = mountTree(makeFolder())
      mountedWrappers.push(tree)
      dispatchFolderContextMenu(tree)
      await nextTick()
      const payload = folderMenuPayload(tree)
      const item = payload.menuItems.find((menuItem) => menuItem.key === 'openFolderInTab')

      expect(tree.find('[role="treeitem"]').attributes('tabindex')).toBe('0')
      expect(item?.label).toBe(label)
      expect(item?.icon).toBeTruthy()
    }
  })

  it('keeps the new-tab action reachable from a focused tree row context menu', async () => {
    const tree = mountTree(makeFolder())
    mountedWrappers.push(tree)
    const row = tree.find('[role="treeitem"]')
    const rowElement = row.element as HTMLElement
    rowElement.focus()

    dispatchFolderContextMenu(tree, 0)
    await nextTick()

    const payload = folderMenuPayload(tree)
    expect(document.activeElement).toBe(rowElement)
    expect(row.attributes('tabindex')).toBe('0')
    expect(payload.menuItems.some((item) => item.key === 'openFolderInTab' && item.label.length > 0)).toBe(true)
  })

  it('dispatches one current-folder request and projects it into the top TabBar only after ready', async () => {
    const folder = makeFolder()
    const currentTab = createCurrentConsumer()
    const tree = mountTree(folder)
    const baseView = mountBaseView()
    const baseViewApi = baseView.vm as unknown as BaseViewMenuApi
    const consumer = createTreeActionConsumer(folder, currentTab, (payload) => {
      baseViewApi.showContextMenuHandler(payload.event, payload.folder, payload.menuItems)
    })
    mountedWrappers.push(tree, baseView, currentTab.tabBar)
    const treeItem = tree.find('[role="treeitem"]')
    const treeItemElement = treeItem.element as HTMLElement
    const focus = vi.spyOn(treeItemElement, 'focus')
    treeItemElement.focus()
    dispatchFolderContextMenu(tree)
    await nextTick()
    const menuPayload = folderMenuPayload(tree)
    const rootsBeforeOpen = snapshotMenuRoots()
    consumer.actions.onFolderCardContextMenu(menuPayload)
    expect(consumer.menuReceived).toHaveBeenCalledWith(menuPayload)
    await nextTick()

    const visibleItem = menuPayload.menuItems.find((item) => item.key === 'openFolderInTab')
    if (!visibleItem) throw new Error('树右键菜单缺少在新标签页打开项')
    const menu = captureMenuOpenedBy(baseView, rootsBeforeOpen)
    const renderedItem = menuItemElement(menu, visibleItem.label)
    renderedItem.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(connectedMenusOwnedBy(baseView)).toHaveLength(0)
    const dispatch = baseView.emitted('context-menu-click')?.[0]?.[0] as ResourceContextMenuPayload
    const first = consumer.actions.onContextMenuClick(dispatch)
    const duplicate = consumer.actions.onContextMenuClick(dispatch)
    await flushPromises()

    expect(currentTab.openFolderInTab).toHaveBeenCalledTimes(1)
    expect(currentTab.openFolderInTab).toHaveBeenCalledWith({
      folderId: folder.id,
      pageId: 'games',
      mode: 'explicit-new-tab',
    })
    expect(currentTab.state.snapshot().tabs).toHaveLength(2)
    expect(currentTab.tabBar.findAll('[role="tab"]')).toHaveLength(2)
    expect(currentTab.tabBar.find('[role="tab"][aria-selected="true"]').text()).toContain('主页')
    expect(consumer.openFolderWindow).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(treeItemElement)
    expect(focus).toHaveBeenCalledTimes(1)

    currentTab.completeReady()
    await flushPromises()
    await Promise.all([first, duplicate])

    const activeTab = currentTab.tabBar.find('[role="tab"][aria-selected="true"]')
    expect(activeTab.text()).toContain(folder.id)
    expect(currentTab.state.snapshot().activeTabId).not.toBe('home-tab')
    expect(consumer.expandFolderInline).not.toHaveBeenCalled()
    expect(connectedMenusOwnedBy(baseView)).toHaveLength(0)
    expect(document.activeElement).toBe(treeItemElement)
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('fails closed when a context-selected folder is no longer current', async () => {
    const folder = makeFolder()
    const currentTab = createCurrentConsumer()
    const tree = mountTree(folder)
    const baseView = mountBaseView()
    const baseViewApi = baseView.vm as unknown as BaseViewMenuApi
    let folderIsCurrent = true
    const consumer = createTreeActionConsumer(folder, currentTab, (payload) => {
      baseViewApi.showContextMenuHandler(payload.event, payload.folder, payload.menuItems)
    }, () => folderIsCurrent)
    mountedWrappers.push(tree, baseView, currentTab.tabBar)
    dispatchFolderContextMenu(tree)
    await nextTick()
    const menuPayload = folderMenuPayload(tree)
    const rootsBeforeOpen = snapshotMenuRoots()
    consumer.actions.onFolderCardContextMenu(menuPayload)
    await nextTick()
    const visibleItem = menuPayload.menuItems.find((item) => item.key === 'openFolderInTab')
    if (!visibleItem) throw new Error('树右键菜单缺少在新标签页打开项')
    const menu = captureMenuOpenedBy(baseView, rootsBeforeOpen)
    const renderedItem = menuItemElement(menu, visibleItem.label)

    folderIsCurrent = false
    renderedItem.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await nextTick()
    const dispatch = baseView.emitted('context-menu-click')?.[0]?.[0] as ResourceContextMenuPayload
    await consumer.actions.onContextMenuClick(dispatch)

    expect(currentTab.openFolderInTab).not.toHaveBeenCalled()
    expect(currentTab.state.snapshot().tabs).toHaveLength(1)
    expect(currentTab.tabBar.findAll('[role="tab"]')).toHaveLength(1)
    expect(consumer.openFolderWindow).not.toHaveBeenCalled()
    expect(connectedMenusOwnedBy(baseView)).toHaveLength(0)
  })

  it('does not project a folder tab when the main consumer rejects a missing page id', async () => {
    const folder = makeFolder('folderb', '')
    const currentTab = createCurrentConsumer()
    const tree = mountTree(folder)
    const baseView = mountBaseView()
    const baseViewApi = baseView.vm as unknown as BaseViewMenuApi
    const consumer = createTreeActionConsumer(folder, currentTab, (payload) => {
      baseViewApi.showContextMenuHandler(payload.event, payload.folder, payload.menuItems)
    })
    mountedWrappers.push(tree, baseView, currentTab.tabBar)
    dispatchFolderContextMenu(tree)
    await nextTick()
    const menuPayload = folderMenuPayload(tree)
    const rootsBeforeOpen = snapshotMenuRoots()
    consumer.actions.onFolderCardContextMenu(menuPayload)
    await nextTick()
    const visibleItem = menuPayload.menuItems.find((item) => item.key === 'openFolderInTab')
    if (!visibleItem) throw new Error('树右键菜单缺少在新标签页打开项')
    const menu = captureMenuOpenedBy(baseView, rootsBeforeOpen)
    const renderedItem = menuItemElement(menu, visibleItem.label)
    renderedItem.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await nextTick()
    const dispatch = baseView.emitted('context-menu-click')?.[0]?.[0] as ResourceContextMenuPayload
    await consumer.actions.onContextMenuClick(dispatch)

    expect(currentTab.openFolderInTab).toHaveBeenCalledWith({
      folderId: folder.id,
      pageId: '',
      mode: 'explicit-new-tab',
    })
    expect(currentTab.state.snapshot().tabs).toHaveLength(1)
    expect(currentTab.tabBar.find('[role="tab"][aria-selected="true"]').text()).toContain('主页')
    expect(consumer.openFolderWindow).not.toHaveBeenCalled()
    expect(connectedMenusOwnedBy(baseView)).toHaveLength(0)
  })

  it('does not project a folder tab when the main consumer rejects an invalid folder id', async () => {
    const folder = makeFolder('invalid-folder-id')
    const currentTab = createCurrentConsumer()
    const tree = mountTree(folder)
    const baseView = mountBaseView()
    const baseViewApi = baseView.vm as unknown as BaseViewMenuApi
    const consumer = createTreeActionConsumer(folder, currentTab, (payload) => {
      baseViewApi.showContextMenuHandler(payload.event, payload.folder, payload.menuItems)
    })
    mountedWrappers.push(tree, baseView, currentTab.tabBar)
    dispatchFolderContextMenu(tree)
    await nextTick()
    const menuPayload = folderMenuPayload(tree)
    const rootsBeforeOpen = snapshotMenuRoots()
    consumer.actions.onFolderCardContextMenu(menuPayload)
    await nextTick()
    const visibleItem = menuPayload.menuItems.find((item) => item.key === 'openFolderInTab')
    if (!visibleItem) throw new Error('树右键菜单缺少在新标签页打开项')
    const menu = captureMenuOpenedBy(baseView, rootsBeforeOpen)
    const renderedItem = menuItemElement(menu, visibleItem.label)
    renderedItem.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await nextTick()
    const dispatch = baseView.emitted('context-menu-click')?.[0]?.[0] as ResourceContextMenuPayload
    await consumer.actions.onContextMenuClick(dispatch)

    expect(currentTab.openFolderInTab).toHaveBeenCalledWith({
      folderId: folder.id,
      pageId: 'games',
      mode: 'explicit-new-tab',
    })
    expect(currentTab.state.snapshot().tabs).toHaveLength(1)
    expect(currentTab.tabBar.find('[role="tab"][aria-selected="true"]').text()).toContain('主页')
    expect(consumer.openFolderWindow).not.toHaveBeenCalled()
    expect(connectedMenusOwnedBy(baseView)).toHaveLength(0)
  })
})
