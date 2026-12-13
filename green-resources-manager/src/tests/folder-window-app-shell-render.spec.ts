// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
vi.mock('../utils/PageConfigManager', () => ({
  default: { init: async () => undefined, getPages: () => [] },
}))
import { createI18n } from 'vue-i18n'
import i18n from '../locales'
import App from '../App.vue'

const mounts: VueWrapper[] = []
afterEach(() => { for (const wrapper of mounts.splice(0)) wrapper.unmount() })

// Mount the production App render function and route-admission computeds. Only
// unrelated startup services and presentation inputs are replaced: this catches
// a missing router-view branch that isolated FolderWindowPage tests cannot see.
async function mountShell(mode: 'standalone' | 'managed' | 'home') {
  const folder = mode !== 'home'
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div data-route="home">Home content</div>' } },
      { path: '/folder/:folderId', meta: { isFolderWindow: true }, component: { template: '<div data-route="folder">Folder content</div>' } },
    ],
  })
  await router.push(folder
    ? '/folder/mvarjbgsx6peh66vs?pageId=single-image' + (mode === 'managed' ? '&workspaceTabId=folder-tab' : '')
    : '/')
  await router.isReady()
  const shell = {
    ...App,
    created() {}, mounted() {}, beforeUnmount() {}, watch: {},
    data: () => ({
      isLoading: false, isMainRenderer: mode !== 'standalone', _tabStateMounted: true,
      tabProjection: {
        revision: 1, activeSurfaceStatus: 'confirmed', pendingTabId: null,
        activeTabId: mode === 'managed' ? 'folder-tab' : 'home-tab',
        tabs: [{ id: 'home-tab', kind: 'home' }, { id: 'folder-tab', kind: 'folder-route' }],
      },
      lastHomeRoute: { path: '/', query: {}, hash: '' },
      activeTabIsHome: mode !== 'managed',
      workspaceStartPageSurface: null, workspaceStartNavigationSurface: null,
      appZoomHintVisible: false, applicationExitBlocked: false, appTitle: 'Test app',
      navigationMode: 'docked', frameStyle: {}, pageContentStyle: {}, currentViewOwnsHeader: true,
      shell: { state: { sidebarVisible: false } }, navGroups: [], pluginNavigationItems: [], footerNavItems: [],
      isHomeMenuExpanded: false, themePackId: 'd', logoIcon: '', customAppSubtitle: '', version: 'test',
      sidebarRenderWidth: 240, sidebarStyle: {}, backgroundImageUrl: '', pluginView: { visible: false },
      notificationTarget: null, showVersionModal: false, pages: [], registryCategories: [],
    }),
    computed: {
      isFolderWindow: App.computed.isFolderWindow,
      isMainFolderTabRoute: App.computed.isMainFolderTabRoute,
      confirmedHomeTab: App.computed.confirmedHomeTab,
      homeRouteReady: App.computed.homeRouteReady,
    },
    methods: Object.fromEntries(Object.keys(App.methods).map(name => [name, () => undefined])),
  }
  const wrapper = mount(shell, {
    global: {
      plugins: [router, createI18n({ legacy: false, locale: 'zh-CN', messages: {
        'zh-CN': i18n.global.getLocaleMessage('zh-CN'),
      } })],
      stubs: {
        ThemeCharacterScene: true, ApplicationExitGuard: true, AppBootOverlay: true,
        TabBar: true, AppSidebar: true, GlobalAudioPlayer: true, GlobalDialogHost: true,
        GlobalBatchImportHost: true, WorkspaceStartPage: true,
      },
    },
  })
  mounts.push(wrapper)
  return wrapper
}

describe('App route admission for native standalone folder windows', () => {
  it('renders the observed native folder URL without a workspace tab or main-window chrome', async () => {
    const wrapper = await mountShell('standalone')
    expect(wrapper.find('[data-route="folder"]').exists()).toBe(true)
    expect(wrapper.find('tab-bar-stub').exists()).toBe(false)
    expect(wrapper.find('app-sidebar-stub').exists()).toBe(false)
  })

  it('keeps managed folder-tab content and the main titlebar', async () => {
    const wrapper = await mountShell('managed')
    expect(wrapper.find('[data-route="folder"]').exists()).toBe(true)
    expect(wrapper.find('tab-bar-stub').exists()).toBe(true)
    expect(wrapper.find('app-sidebar-stub').exists()).toBe(false)
  })

  it('keeps confirmed home content and main-window chrome', async () => {
    const wrapper = await mountShell('home')
    expect(wrapper.find('[data-route="home"]').exists()).toBe(true)
    expect(wrapper.find('tab-bar-stub').exists()).toBe(true)
    expect(wrapper.find('app-sidebar-stub').exists()).toBe(true)
  })
})
