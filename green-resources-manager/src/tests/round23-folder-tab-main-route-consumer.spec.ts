// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import type { WorkspaceAction, WorkspaceTabProjection, WorkspaceTabStateSnapshot } from '../types/workspace-tab'

vi.mock('../utils/PageConfigManager', () => ({
  default: {
    init: async () => undefined,
    getPage: async (pageId: string) => pageId === 'games' ? { id: 'games', resourceTypes: ['Game'] } : null,
  },
}))

vi.mock('../components/GenericResourceView.vue', () => ({
  default: {
    name: 'GenericResourceView',
    props: ['pageConfig', 'folderWindowScope', 'workspaceTabState'],
    emits: ['workspace-ready'],
    template: `<div class="workspace-grv-fixture">
      <button class="emit-workspace-ready" type="button" @click="$emit('workspace-ready', { ok: true, folderId: folderWindowScope.folderId, pageId: folderWindowScope.pageId })">ready</button>
    </div>`,
    methods: {
      captureWorkspaceTabState() {
        return {
          selectionId: null,
          selectedIds: [],
          searchQuery: 'captured-search',
          sortBy: 'name-asc',
          pageIndex: 0,
          expandedFolderIds: [],
          scrollTop: 12,
          detail: { open: false, resourceId: null, pageIndex: 0 },
        }
      },
    },
  },
}))

vi.mock('../components/FolderBreadcrumb.vue', () => ({
  default: {
    name: 'FolderBreadcrumb',
    props: ['ancestors', 'currentName', 'pageLabel', 'loading'],
    emits: ['navigate'],
    template: '<div class="folder-breadcrumb-fixture" />',
  },
}))

import FolderWindowPage from '../pages/FolderWindowPage.vue'
import App from '../App.vue'

const EMPTY_WORKSPACE_STATE: WorkspaceTabStateSnapshot = {
  selectionId: null,
  selectedIds: [],
  searchQuery: '',
  sortBy: 'name-asc',
  pageIndex: 0,
  expandedFolderIds: [],
  scrollTop: 0,
  detail: { open: false, resourceId: null, pageIndex: 0 },
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      common: {
        folders: {
          tree: {
            cannotOpenFolder: 'Cannot open folder',
            cannotReturnToPageRoot: 'Cannot return to page root',
            folderNotFound: 'Folder missing',
            pageIdMismatch: 'Page mismatch',
            pageConfigNotFound: 'Page config missing',
            pageConfigLoadFailed: 'Page config failed',
            loadFailed: 'Folder load failed',
            loading: 'Loading',
            returnToPageRoot: 'Return to page root',
          },
        },
      },
    },
  },
})

type FolderFixtureOptions = {
  folderData?: { id: string; pageId: string; name: string }
  snapshot?: WorkspaceTabProjection
  routeContext?: { tabId: string; opId: number; phase: 'activation' | 'navigation' }
}

function folderProjection(
  tabId: string,
  context: { opId: number; phase: 'activation' | 'navigation' },
  routeKey: WorkspaceTabProjection['tabs'][number]['currentRouteKey'] = 'games:root',
): WorkspaceTabProjection {
  const pendingActivation = context.phase === 'activation'
  const tab: WorkspaceTabProjection['tabs'][number] = {
    id: tabId,
    kind: 'folder-route',
    title: 'root',
    isHome: false,
    initialFolderKey: 'games:root',
    currentRouteKey: pendingActivation ? null : routeKey,
    pendingRouteKey: pendingActivation ? routeKey : null,
    route: { folderId: 'root', pageId: 'games' },
    url: null,
    state: EMPTY_WORKSPACE_STATE,
  }
  const home: WorkspaceTabProjection['tabs'][number] = {
    id: 'home-tab', kind: 'home', title: '主页', isHome: true, initialFolderKey: null, currentRouteKey: null, pendingRouteKey: null, route: null, url: null, state: EMPTY_WORKSPACE_STATE,
  }
  return {
    revision: 8,
    opId: context.opId,
    activeTabId: pendingActivation ? 'home-tab' : tabId,
    pendingTabId: pendingActivation ? tabId : null,
    activeSurfaceStatus: pendingActivation ? 'pending' : 'confirmed',
    tabs: [home, tab],
  }
}

function makeFolderApi(options: FolderFixtureOptions = {}) {
  const tabId = options.routeContext?.tabId ?? 'folder-tab-1'
  const routeContext = options.routeContext ?? { tabId, opId: 17, phase: 'activation' as const }
  const snapshot = { success: true, ...(options.snapshot ?? folderProjection(routeContext.tabId, routeContext)) }
  return {
    folderGet: vi.fn(async ({ folderId }: { folderId: string }) => ({
      ok: true,
      data: options.folderData ?? { id: folderId, pageId: 'games', name: folderId },
    })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [{ id: 'childa', name: 'Child A', defaultOpenMode: 'window' }] })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    tabGetAll: vi.fn(async () => snapshot),
    captureFolderTabState: vi.fn(async () => ({ success: true })),
    navigateFolderTab: vi.fn(async () => ({ success: true })),
    folderTabRouteReady: vi.fn(async () => ({ success: true })),
    folderTabRouteFailed: vi.fn(async () => ({ success: true, rolledBack: true })),
    tabActivate: vi.fn(async () => ({ success: true })),
    tabClose: vi.fn(async () => ({ success: true })),
    focusMainWindow: vi.fn(async () => ({ ok: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
  }
}

async function mountFolderPage(api: ReturnType<typeof makeFolderApi>, context = { tabId: 'folder-tab-1', opId: 17, phase: 'activation' as const }) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/folder/:folderId', name: 'folder', component: FolderWindowPage, meta: { isFolderWindow: true } },
    ],
  })
  await router.push({
    name: 'folder',
    params: { folderId: 'root' },
    query: { pageId: 'games', workspaceTabId: context.tabId, workspaceOpId: String(context.opId), workspacePhase: context.phase },
  })
  await router.isReady()
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
  const wrapper = mount(FolderWindowPage, { global: { plugins: [router, i18n] }, attachTo: document.body })
  await flushPromises()
  return { wrapper, router, api }
}

type AppActionContext = {
  isMainRenderer: boolean
  tabProjection: WorkspaceTabProjection
  isHomeTabProjection: (projection: WorkspaceTabProjection) => boolean
  $route: { path: string; query: Record<string, string | null | (string | null)[]>; hash: string; meta: Record<string, unknown> }
  $router: { replace: (location: unknown) => Promise<unknown> }
  lastHomeRoute: { path: string; query: Record<string, string | null | (string | null)[]>; hash: string } | null
}

type AppActionConsumer = {
  methods: {
    isHomeTabProjection: (this: AppActionContext, projection: WorkspaceTabProjection) => boolean
    handleWorkspaceTabAction: (this: AppActionContext, action: WorkspaceAction) => Promise<void>
  }
}

afterEach(() => {
  Reflect.deleteProperty(window, 'electronAPI')
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('Round 23 folder-tab real consumer lifecycle', () => {
  it('the actual App action method correlates op, phase, and tab before replacing the main route', async () => {
    const app = App as unknown as AppActionConsumer
    const isHomeTabProjection = app.methods.isHomeTabProjection
    const handleWorkspaceTabAction = app.methods.handleWorkspaceTabAction
    const replace = vi.fn().mockResolvedValue(undefined)
    const tabId = 'folder-tab-7'
    const projection = folderProjection(tabId, { opId: 42, phase: 'activation' })
    const vm: AppActionContext = {
      isMainRenderer: true,
      tabProjection: projection,
      isHomeTabProjection,
      $route: { path: '/games', query: { filter: 'recent' }, hash: '#top', meta: {} },
      $router: { replace },
      lastHomeRoute: null,
    }
    const action: WorkspaceAction = {
      type: 'navigate-folder-route',
      phase: 'activation',
      tabId,
      opId: 42,
      route: { folderId: 'root', pageId: 'games' },
    }

    await handleWorkspaceTabAction.call(vm, action)
    expect(vm.lastHomeRoute).toEqual({ path: '/games', query: { filter: 'recent' }, hash: '#top' })
    expect(replace).toHaveBeenCalledWith({
      path: '/folder/root',
      query: { pageId: 'games', workspaceTabId: tabId, workspaceOpId: '42', workspacePhase: 'activation' },
    })

    const callCount = replace.mock.calls.length
    await handleWorkspaceTabAction.call(vm, { ...action, opId: 41 })
    expect(replace).toHaveBeenCalledTimes(callCount)

    vm.tabProjection = folderProjection(tabId, { opId: 43, phase: 'navigation' })
    vm.$route = {
      path: '/folder/root',
      query: { pageId: 'games', workspaceTabId: tabId, workspaceOpId: '42', workspacePhase: 'activation' },
      hash: '',
      meta: { isFolderWindow: true },
    }
    const savedHomeRoute = vm.lastHomeRoute
    await handleWorkspaceTabAction.call(vm, {
      ...action,
      phase: 'navigation',
      opId: 43,
      route: { folderId: 'childa', pageId: 'games' },
    })
    expect(vm.lastHomeRoute).toBe(savedHomeRoute)
    expect(replace).toHaveBeenLastCalledWith({
      path: '/folder/childa',
      query: { pageId: 'games', workspaceTabId: tabId, workspaceOpId: '43', workspacePhase: 'navigation' },
    })
  })

  it('FolderWindowPage validates the fetched folder identity and reports a fixed route failure', async () => {
    const api = makeFolderApi({ folderData: { id: 'different', pageId: 'software', name: 'Mismatch' } })
    const mounted = await mountFolderPage(api)
    try {
      expect(api.folderGet).toHaveBeenCalledWith({ folderId: 'root' })
      expect(api.folderTabRouteFailed).toHaveBeenCalledWith({ tabId: 'folder-tab-1', opId: 17, phase: 'activation', code: 'ROUTE_MISMATCH' })
      expect(api.folderTabRouteReady).not.toHaveBeenCalled()
      expect(mounted.wrapper.find('.workspace-grv-fixture').exists()).toBe(false)
    } finally {
      mounted.wrapper.unmount()
    }
  })

  it('the real FolderWindowPage waits for scoped content readiness, then navigates nested folders in the same tab', async () => {
    const api = makeFolderApi()
    const mounted = await mountFolderPage(api)
    try {
      expect(api.folderTabRouteReady).not.toHaveBeenCalled()
      await mounted.wrapper.find('.emit-workspace-ready').trigger('click')
      await flushPromises()
      expect(api.folderTabRouteReady).toHaveBeenCalledWith({ tabId: 'folder-tab-1', opId: 17, phase: 'activation', routeKey: 'games:root' })

      await mounted.wrapper.find('button.sub-folder-card').trigger('click')
      await flushPromises()
      expect(api.captureFolderTabState).toHaveBeenCalledWith(expect.objectContaining({ tabId: 'folder-tab-1' }))
      expect(api.navigateFolderTab).toHaveBeenCalledWith({ tabId: 'folder-tab-1', folderId: 'childa', pageId: 'games' })
      expect(api.openFolderWindow).not.toHaveBeenCalled()
      expect(mounted.router.currentRoute.value.params.folderId).toBe('root')
    } finally {
      mounted.wrapper.unmount()
    }
  })

  it('a refreshed route whose original activation token is committed restores state without replaying stale ready', async () => {
    const routeContext = { tabId: 'folder-tab-4', opId: 22, phase: 'activation' as const }
    const committedSnapshot = folderProjection(routeContext.tabId, { opId: 51, phase: 'navigation' })
    const api = makeFolderApi({ routeContext, snapshot: committedSnapshot })
    const mounted = await mountFolderPage(api, routeContext)
    try {
      await mounted.wrapper.find('.emit-workspace-ready').trigger('click')
      await flushPromises()
      expect(api.folderTabRouteReady).not.toHaveBeenCalled()
      expect(api.folderTabRouteFailed).not.toHaveBeenCalled()
      expect(mounted.wrapper.find('.folder-window-error').exists()).toBe(false)
    } finally {
      mounted.wrapper.unmount()
    }
  })

  it('returning to the resource page activates home and closes only the main folder tab', async () => {
    const close = vi.fn()
    const originalClose = window.close
    Object.defineProperty(window, 'close', { configurable: true, value: close })
    const context = { tabId: 'folder-tab-root', opId: 19, phase: 'activation' as const }
    const api = makeFolderApi({ routeContext: context })
    const mounted = await mountFolderPage(api, context)
    try {
      await mounted.wrapper.find('.btn-root').trigger('click')
      await flushPromises()
      expect(api.tabActivate).toHaveBeenCalledWith('home-tab')
      expect(api.tabClose).toHaveBeenCalledWith(context.tabId)
      expect(api.focusMainWindow).not.toHaveBeenCalled()
      expect(close).not.toHaveBeenCalled()
    } finally {
      mounted.wrapper.unmount()
      Object.defineProperty(window, 'close', { configurable: true, value: originalClose })
    }
  })
})
