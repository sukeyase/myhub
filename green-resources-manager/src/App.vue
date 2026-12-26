<template>
  <div id="app">
    <div v-if="appZoomHintVisible" class="app-zoom-hint" role="status" aria-live="polite">
      {{ $t('app.zoomTo') }} {{ appZoomHintPercent }}%
    </div>

    <AppBootOverlay :visible="isLoading" :app-title="appTitle" />

    <ApplicationExitGuard :get-owners="getApplicationExitOwners" :flush="flushApplicationExit" :flush-audio="flushAudioCheckpointForExit" @blocked="applicationExitBlocked = $event" />
    <DesktopFrame
      :inert="applicationExitBlocked ? true : undefined"
      class="grm-desktop-frame-host"
      :navigation-mode="navigationMode"
      context-mode="hidden"
      :style="[frameStyle, pageContentStyle]"
      :aria-label="appTitle"
    >
      <template #titlebar v-if="!isFolderWindow">
        <TabBar
          v-show="!isLoading"
          :tabs="tabProjection.tabs"
          :active-tab-id="tabProjection.activeTabId"
          :revision="tabProjection.revision"
          @create-new="createNewTab"
          @activate="activateTab"
          @close="closeTab"
        >
          <template #leading v-if="activeTabIsHome">
            <button
              ref="sidebarToggle"
              class="grm-desktop-navigation-toggle"
              type="button"
              :aria-expanded="shell.state.sidebarVisible"
              aria-controls="app-primary-navigation"
              :aria-label="shell.state.sidebarVisible ? $t('nav.collapseNavigation') : $t('nav.showNavigation')"
              :title="shell.state.sidebarVisible ? $t('nav.collapseNavigation') : $t('nav.showNavigation')"
              @click="toggleSidebar"
            >
              <svg
                viewBox="0 0 24 24" width="24" height="24" fill="none"
                stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
                aria-hidden="true"
                :data-icon-key="shell.state.sidebarVisible ? 'panel-left-close' : 'panel-left-open'"
              >
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <path d="M9 4v16" />
                <path :d="shell.state.sidebarVisible ? 'M16 9l-3 3 3 3' : 'M13 9l3 3-3 3'" />
              </svg>
            </button>
          </template>
        </TabBar>
      </template>

      <template #header v-if="!isFolderWindow && activeTabIsHome && !currentViewOwnsHeader">
        <div class="grm-desktop-frame__header-content">
          <header class="grm-desktop-frame__page-header">
            <h2>{{ getCurrentViewTitle() }}</h2>
            <p>{{ getCurrentViewDescription() }}</p>
          </header>
        </div>
      </template>

      <template #navigation v-if="!isFolderWindow && !isLoading && activeTabIsHome">
        <AppSidebar
          :visible="shell.state.sidebarVisible"
          :nav-groups="navGroups"
          :plugin-navigation-items="pluginNavigationItems"
          :footer-nav-items="footerNavItems"
          :home-menu-expanded="isHomeMenuExpanded"
          :theme-id="themePackId"
          :logo-icon="logoIcon"
          :app-title="appTitle"
          :app-subtitle="customAppSubtitle || $t('app.appSubtitle')"
          :version="version"
          :sidebar-style="sidebarStyle"
          :narrow="sidebarRenderWidth < 200"
          @navigate="navigateTo"
          @child-navigate="onSidebarChildNavigate"
          @toggle-home-menu="toggleHomeMenu"
          @plugin-navigate="handlePluginNavigation"
          @batch-import="openSidebarBatchImport"
          @logo-click="onLogoClick"
          @logo-error="onLogoError"
        />
      </template>

      <template #backdrop v-if="navigationMode === 'overlay' && shell.state.sidebarVisible">
        <div class="grm-desktop-navigation-backdrop" aria-hidden="true" @click="closeSidebar" />
      </template>

      <div class="grm-desktop-frame__main-surface" tabindex="-1" v-show="!isLoading">
        <template v-if="workspaceStartPageSurface && workspaceStartNavigationSurface && !workspaceStartNavigationSurface.routeReady">
          <div class="grm-desktop-frame__content-body">
            <div class="grm-desktop-frame__page-content" :class="{ 'grm-desktop-frame__page-content--has-background': backgroundImageUrl }" :style="pageContentStyle">
              <div
                v-if="workspaceStartNavigationSurface.showReturn || workspaceStartNavigationSurface.pending || workspaceStartNavigationSurface.failed"
                class="workspace-start-navigation__feedback"
              >
                <button
                  v-if="workspaceStartNavigationSurface.showReturn"
                  class="workspace-start-navigation__back"
                  type="button"
                  @click="workspaceStartNavigationSurface.onReturn"
                >
                  {{ $t('app.workspaceNavigation.backToStart') }}
                </button>
                <p v-if="workspaceStartNavigationSurface.pending" class="workspace-start-navigation__message" role="status" aria-live="polite">
                  {{ $t('app.workspaceNavigation.opening') }}
                </p>
                <p v-else-if="workspaceStartNavigationSurface.failed" class="workspace-start-navigation__message" role="alert">
                  {{ $t('app.workspaceNavigation.failed') }}
                </p>
              </div>
              <div class="workspace-start-navigation__start-content">
                <WorkspaceStartPage
                  :key="workspaceStartPageSurface.tabId"
                  :categories="workspaceStartPageSurface.categories"
                  :selected-category-id="workspaceStartPageSurface.selectedCategoryId"
                  :tag-context="workspaceStartPageSurface.tagContext"
                  :selected-tag-canonical="workspaceStartPageSurface.selectedTagCanonical"
                  :search-query="workspaceStartPageSurface.searchQuery"
                  :theme-id="workspaceStartPageSurface.themeId"
                  :labels="workspaceStartPageSurface.labels"
                  @select-category="workspaceStartPageSurface.onSelectCategory"
                  @select-tag="workspaceStartPageSurface.onSelectTag"
                  @update:search-query="workspaceStartPageSurface.onUpdateSearchQuery"
                  @retry-tags="workspaceStartPageSurface.onRetryTags"
                  @enter-category="workspaceStartPageSurface.onEnterCategory"
                  @search="workspaceStartPageSurface.onSearch"
                  @open-favorites="workspaceStartPageSurface.onOpenFavorites"
                  @open-library="workspaceStartPageSurface.onOpenLibrary"
                  @add-resources="workspaceStartPageSurface.onAddResources"
                />
              </div>
            </div>
          </div>
        </template>
        <template v-else-if="workspaceStartNavigationSurface && workspaceStartNavigationSurface.routeReady">
          <div class="grm-desktop-frame__content-body">
            <div class="grm-desktop-frame__page-content" :class="{ 'grm-desktop-frame__page-content--has-background': backgroundImageUrl }" :style="pageContentStyle">
              <div class="workspace-start-navigation__business-bar">
                <button
                  class="workspace-start-navigation__back"
                  type="button"
                  @click="workspaceStartNavigationSurface.onReturn"
                >
                  {{ $t('app.workspaceNavigation.backToStart') }}
                </button>
              </div>
              <div class="workspace-start-navigation__route">
                <WorkspaceStartRouteScope
                  :tab-id="workspaceStartNavigationSurface.tabId"
                  :navigation="workspaceStartNavigationSurface.navigation"
                >
                  <router-view v-slot="{ Component }">
                    <component :is="Component" ref="routerView" @navigate="navigateTo" @theme-changed="onThemeChanged" />
                  </router-view>
                </WorkspaceStartRouteScope>
              </div>
            </div>
          </div>
        </template>
        <template v-else-if="homeRouteReady || isMainFolderTabRoute || isFolderWindow">
          <div class="grm-desktop-frame__content-body">
            <div class="grm-desktop-frame__page-content" :class="{ 'grm-desktop-frame__page-content--has-background': backgroundImageUrl }" :style="pageContentStyle">
              <div v-if="pluginView.visible" class="plugin-view-container">
                <div class="plugin-view-header">
                  <h3>{{ pluginView.title }}</h3>
                  <button class="plugin-view-close" type="button" @click="closePluginView" aria-label="close"><AppIcon name="close" decorative size="14" /></button>
                </div>
                <div class="plugin-view-body" ref="pluginViewBody" v-html="pluginView.content"></div>
              </div>
              <router-view v-else v-slot="{ Component }">
                <component :is="Component" ref="routerView" @navigate="navigateTo" @theme-changed="onThemeChanged" />
              </router-view>
            </div>
          </div>
        </template>
        <GlobalAudioPlayer ref="globalAudioPlayer" mainbar-target="#leftbar-audio-player" fallback-target="#leftbar-audio-fallback" :mainbar-visible="!isFolderWindow && !isLoading && activeTabIsHome && shell.state.sidebarVisible" overlay-target="#mainbar-audio-overlay" @audio-started="onAudioStarted" @playlist-ended="onPlaylistEnded" />
      </div>

      <template #notifications>
        <p v-if="libraryReviewSkipped" class="grm-review-skipped" role="status">旧库预检已跳过，旧内容尚未隔离。</p>
        <div
          :ref="setNotificationTarget"
          class="grm-desktop-frame__notification-target"
        />
      </template>

      <template #overlays>
        <div id="mainbar-audio-overlay" />
        <div id="leftbar-audio-fallback" class="leftbar-audio-fallback" />
        <div
          v-if="!isFolderWindow && !isLoading && activeTabIsHome && navigationMode === 'docked' && shell.state.sidebarVisible && isHomeMenuExpanded"
          class="grm-desktop-navigation-resizer"
          :style="{ left: `${sidebarRenderWidth}px` }"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整导航宽度"
          @mousedown.prevent="shell.startSidebarResize"
        />
        <GlobalDialogHost
          ref="globalDialogHost"
          :notification-target="notificationTarget"
          :show-version-modal="showVersionModal"
          :is-folder-window="isFolderWindow"
          @close-version-modal="onVersionModalClose"
          @rebind-requested="onRebindRequested"
        />
        <GlobalBatchImportHost
          ref="globalBatchImportHost"
          :pages="pages"
          :registry-categories="registryCategories"
          :navigate-to="navigateToBatchImportTarget"
          :navigate-result="navigateToBatchImportResult"
          :restart-import="restartBatchImport"
          :streamlined="nativeBatchImportAvailable()"
        />
        <UnifiedCoverStudioHost v-if="!isLoading" />
        <DossierStudioHost v-if="!isLoading" :capture-navigation="captureDossierNavigation" />
        <GlobalShortcutHost
          :enabled="!isLoading && !isFolderWindow"
          :pages="pages"
          :registry-categories="registryCategories"
          :navigate-target="navigateShortcutTarget"
        />
      </template>
    </DesktopFrame>
  </div>
</template>

<script lang="ts">
import { computed, markRaw } from 'vue'
import { playInterfaceCue } from './utils/interfaceCues'
import ApplicationExitGuard from './components/app/ApplicationExitGuard.vue'
import { getPageExitOwners } from './composables/useApplicationExit'
import GlobalAudioPlayer from './components/GlobalAudioPlayer.vue'
import TabBar from './components/TabBar.vue'
import AppIcon from './components/common/AppIcon.vue'
import AppSidebar from './components/app-shell/AppSidebar.vue'
import GlobalDialogHost from './components/app-shell/GlobalDialogHost.vue'
import GlobalBatchImportHost from './components/app-shell/GlobalBatchImportHost.vue'
import UnifiedCoverStudioHost from './components/cover/UnifiedCoverStudioHost.vue'
import DossierStudioHost from './components/dossier/DossierStudioHost.vue'
import GlobalShortcutHost from './components/app-shell/GlobalShortcutHost.vue'
import AppBootOverlay from './components/app-shell/AppBootOverlay.vue'
import DesktopFrame from './components/desktop-rebuild/DesktopFrame.vue'
import WorkspaceStartPage from './components/workspace-tabs/WorkspaceStartPage.vue'
import WorkspaceStartRouteScope from './components/workspace-tabs/WorkspaceStartRouteScope.vue'
import type {
  SidebarNavChild,
} from './components/app-shell/types'
import { resolveIconKey } from './utils/iconRegistry'
import { themePackForAppearance, resolveThemeAppMark, themeAssetToUrl } from './utils/themeRuntime'
import { useBatchImportCoordinator } from './composables/useBatchImportCoordinator'
import { useNavigation } from './composables/useNavigation'
import { useAppShell, type AppShellApi } from './composables/useAppShell'
import { useBackgroundTasks } from './composables/useBackgroundTasks'
import { useAppUsageTracking } from './composables/useAppUsageTracking'
import { updateDynamicRoutes } from './router/index'
import { isKnownCategoryIdShape } from './utils/categoryRoute'
import {
  useWorkspaceStartPage,
  type WorkspaceStartPageCategory,
  type WorkspaceStartPageControllerApi,
  type WorkspaceStartPageProjection,
} from './composables/useWorkspaceStartPage'
import {
  useWorkspaceStartNavigation,
  type WorkspaceStartNavigationApi,
} from './composables/useWorkspaceStartNavigation'
import type { CategoriesChangedPayload } from './types/category'
import type { TabKind } from './types/workspace-tab'


import notificationService from './utils/NotificationService.ts'
import appearanceManager from './composables/useAppearance.ts'

import saveManager from './utils/SaveManager.ts'
import { handleRebindRequested } from './utils/rebindStorageHandler'
import { activateFocusTrap, isolateBackground, isEffectivelyHidden } from './utils/modalFocus'
// ✨ 使用新的配置管理器（基于配置文件，无需存档）
import pageConfigManager from './utils/PageConfigManager.ts'
import { decorateResourcePages, visibleCustomCategories, loadRegistryCategories, subscribeCategoriesChanged } from './composables/useCategoryRegistryOverlay'
import pluginManager from './utils/PluginManager.ts'
import pluginNavigationManager from './utils/PluginNavigationManager.ts'
import { unlockAchievement } from './utils/achievementUtils'
import { useGameRunningStore } from './stores/game-running'
import { onRendererEvent } from './services/rendererEventBus'
import type { RouteLocationRaw } from 'vue-router'
import { isDisguiseModeEnabled } from './utils/disguiseMode'
import { buildResourceDeepLink } from './utils/searchResultActions'
import { buildSearchLocation } from './utils/searchQueryRoute'

type PluginViewConfig = {
  title: string
  content: string
  onMount?: (container: HTMLElement) => void
}

interface PluginViewMountOwner {
  generation: number
  config: PluginViewConfig
  onMount: PluginViewConfig['onMount'] | null
  mounted: boolean
}

// Round 23A-17：宿主组件公开方法的明确本地契约（供 App.vue 静态调用，无需 any/unknown 逃逸）。
interface GlobalBatchImportHostApi {
  openBatchImport(entry?: 'targets' | 'smart-folder'): void
}
interface WorkspaceStartImportOwner {
  readonly tabId: string
  readonly operationId: number
}
interface GlobalDialogHostApi {
  handleRebindComplete(opId: string, binding: unknown): void
}
interface GlobalAudioPlayerExitApi {
  flushPlaybackProgressForExit(waitMs?: number): Promise<boolean | 'failed'>
}

function isWorkspaceStartPageTabKind(value: unknown): value is TabKind {
  return value === 'home' || value === 'browser-view' || value === 'folder-route' || value === 'start-page'
}

function isWorkspaceStartPageSurfaceStatus(value: unknown): value is WorkspaceStartPageProjection['activeSurfaceStatus'] {
  return value === 'confirmed' || value === 'pending' || value === 'unknown'
}

export default {
  name: 'App',
  props: {
    libraryReviewSkipped: { type: Boolean, default: false },
  },
  components: {
    ApplicationExitGuard,
    GlobalAudioPlayer,
    TabBar,
    AppIcon,
    AppSidebar,
    GlobalDialogHost,
    GlobalBatchImportHost,
    GlobalShortcutHost,
    DossierStudioHost,
    UnifiedCoverStudioHost,
    AppBootOverlay,
    DesktopFrame,
    WorkspaceStartPage,
    WorkspaceStartRouteScope,
  },
  data() {
    return {
      // Declare the shell before the first computed evaluation; mounted watchers can
      // run before created() assigns the real composable instance.
      shell: null as AppShellApi | null,
      theme: 'light',
      version: '0.0.0',
      isLoading: true, // 应用加载状态
      rendererMounted: false,
      backgroundRequest: 0,
      showVersionModal: false, // 启动时版本更新弹窗（状态源保留在 App，宿主只负责显示/关闭转发）
      isInitialized: false, // 存档系统是否已初始化
      themeAppMarkFailed: false, // 主题 App mark 加载失败（回退既有产品标识）
      // 文件丢失检测控制
      hasCheckedFileLoss: false, // 是否已经检测过文件丢失（应用启动时检测一次）
      // 安全键相关
      safetyKeyEnabled: false,
      safetyKeyUrl: '',
      // 应用缩放提示（菜单放大/缩小/实际大小时顶部中央短暂显示）
      appZoomHintVisible: false,
      applicationExitBlocked: false,
      _exitNavigationGuard: null as (() => void) | null,
      _gameRunningStore: null as ReturnType<typeof useGameRunningStore> | null,
      appZoomHintPercent: 100,
      appZoomHintTimer: null,
      removeAppZoomChanged: null,
      notificationTarget: null as HTMLElement | null,
      // 个性化设置
      customAppTitle: '', // 自定义软件标题
      customAppSubtitle: '', // 自定义软件副标题
      // 背景图片相关
      backgroundImagePath: '', // 背景图片路径
      backgroundImageUrl: '', // 背景图片URL（用于显示）
      // 统一的页面配置
      pages: [], // 动态页面配置
      isHomeMenuExpanded: true, // 主页菜单是否展开（默认展开）
      // 插件导航项
      pluginNavigationItems: [], // 插件注册的导航项
      handlePluginNavigationUpdate: null as (() => void) | null, // 插件导航项更新事件处理器
      rendererEventUnsubscribers: [] as Array<() => void>,
      // 插件视图
      pluginView: {
        visible: false,
        title: '',
        content: '',
        onMount: null as ((container: HTMLElement) => void) | null
      },
      pluginViewMountGeneration: 0,
      pluginViewMountOwner: null as PluginViewMountOwner | null,
      pluginViewMountDisposed: false,
      viewConfig: {
        // 固定页面（icon 为规范图标键，渲染前一律经 resolveIconKey）
        home: {
          name: '主页',
          icon: 'home',
          description: '欢迎页面，快速访问各个功能模块'
        },
        search: {
          name: '搜索',
          icon: 'search',
          description: '在所有资源中搜索内容'
        },
        debug: {
          name: 'Debug',
          icon: '',
          description: '用于各种调试和测试'
        },
        database: {
          name: '本地存档',
          icon: 'database',
          description: '展示存档的数据'
        },
        users: {
          name: '用户',
          icon: 'user',
          description: '记录您的个人数据已经本软件的各种数据'
        },
        messages: {
          name: '信息中心',
          icon: 'messages',
          description: '查看系统通知和操作历史'
        },
        help: {
          name: '帮助',
          icon: 'help',
          description: '了解应用功能和使用方法'
        },
        changelog: {
          name: '更新记录',
          icon: 'changelog',
          description: '版本更新与功能变更记录'
        },
        settings: {
          name: '设置',
          icon: 'settings',
          description: '管理应用设置和偏好'
        },
        // 合集页面
        collections: {
          name: '合集',
          icon: 'archive',
          description: '管理你的合集'
        },
        recent: {
          name: '最近浏览',
          icon: 'recent',
          description: '查看最近浏览的内容'
        },
        'resource-view': {
          name: '资源视图',
          icon: 'resource-view',
          description: '资源视图页面'
        },
        'resource-library': {
          name: '资源库',
          icon: 'archive',
          description: '浏览全部资源'
        },
        favorites: {
          name: '收藏中心',
          icon: 'favorites',
          description: '跨类型收藏中心'
        },
        'category-center': {
          name: '分类中心',
          icon: 'category-center',
          description: '管理系统分类与自定义分类'
        }
      },
      navItems: [],
      // 标签页相关
      hasTabs: false,
      activeTabIsHome: true,
      isMainRenderer: false,
      tabCreatePending: false,
      tabProjection: { revision: -1, opId: 0, activeTabId: 'home-tab', pendingTabId: null, activeSurfaceStatus: 'confirmed', tabs: [{ id: 'home-tab', kind: 'home', title: '主页', isHome: true }] },
      _tabStateUnsubscribe: null as (() => void) | null,
      _tabActionUnsubscribe: null as (() => void) | null,
      _tabStateMounted: false,
      lastHomeRoute: null as { path: string; query: Record<string, string | null | (string | null)[]>; hash: string } | null,
      // Phase 14: 分类注册表 overlay（null = 未加载/失败，回退 pageConfig 原样）
      registryCategories: null as any,
      unsubCategoriesChanged: null as (() => void) | null,
      registryReloadTimer: null as ReturnType<typeof setTimeout> | null,
      workspaceStartPageOwner: null as WorkspaceStartPageControllerApi | null,
      workspaceStartNavigationOwner: null as WorkspaceStartNavigationApi | null,
      workspaceStartImportOwner: null as WorkspaceStartImportOwner | null,
      _categoryRegistryOverlayAlive: false,
      _categoryRegistryOverlayInitialized: false,
      _categoryRegistryOverlayGeneration: 0,
      _categoryRegistryReloadGeneration: 0,
      // 第21阶段 Round 3：唯一批量导入协调器（侧边栏/首页/资源页三入口复用）
      batchImportCoordinator: useBatchImportCoordinator(),
      // 第23阶段 B2：窗口级 IPC/事件监听稳定引用（用于卸载时精确对称清理）
      _pluginShowCustomViewHandler: null as ((event: CustomEvent) => void) | null,
      _safetyKeyTriggeredUnsubscribe: null as (() => void) | null,
      _sidebarEscapeHandler: null as ((event: KeyboardEvent) => void) | null,
      _navigationOverlayFocusCleanup: null as (() => void) | null,
      _navigationOverlaySyncToken: 0
    }
  },
  computed: {
    isFolderWindow(): boolean {
      return (this.$route.meta as any)?.isFolderWindow === true && !this.isMainRenderer
    },
    isMainFolderTabRoute(): boolean {
      if ((this.$route.meta as any)?.isFolderWindow !== true) return false
      const tabId = this.$route.query.workspaceTabId
      if (typeof tabId !== 'string') return false
      const projection = this.tabProjection
      const target = projection.tabs.find(tab => tab.id === tabId)
      if (!target || target.kind !== 'folder-route') return false
      if (projection.activeSurfaceStatus === 'pending') return projection.pendingTabId === tabId
      return projection.activeSurfaceStatus === 'confirmed' && projection.activeTabId === tabId
    },
    confirmedHomeTab(): boolean {
      const projection = this.tabProjection
      if (
        !this.isMainRenderer
        || !this._tabStateMounted
        || projection.revision < 0
        || projection.activeSurfaceStatus !== 'confirmed'
      ) return false
      const active = projection.tabs.find(tab => tab.id === projection.activeTabId)
      return active
        ? active.kind === 'home' || active.isHome === true
        : projection.activeTabId === 'home-tab'
    },
    homeRouteReady(): boolean {
      const fallbackHome = this.tabProjection.revision < 0
        && this.activeTabIsHome
        && typeof window.electronAPI?.tabGetAll !== 'function'
      if (
        (!this.confirmedHomeTab && !fallbackHome)
        || (this.$route.meta as any)?.isFolderWindow === true
      ) return false
      if (fallbackHome) return true
      const destination = this.lastHomeRoute || { path: '/', query: {}, hash: '' }
      return this.$route.fullPath === this.$router.resolve(destination).fullPath
    },
    sidebarRenderWidth(): number {
      const rememberedWidth = this.shell?.state.sidebarWidth ?? 280
      return this.isHomeMenuExpanded ? Math.max(184, rememberedWidth) : 56
    },
    // Round 22C3：useAppShell仍持有原始宽度/拖动状态；这里只投影展示层宽度。
    sidebarStyle(): Record<string, string> {
      if (!this.shell) return {}
      const style = this.shell.sidebarStyle({ isLoading: this.isLoading, activeTabIsHome: this.activeTabIsHome })
      if (Object.keys(style).length === 0) return style
      const width = `${this.sidebarRenderWidth}px`
      return { ...style, width, minWidth: width }
    },
    appTitle(): string {
      return this.customAppTitle || this.$t('app.appTitle')
    },
    navigationMode(): 'hidden' | 'docked' | 'overlay' {
      if (!this.shell) return 'hidden'
      return this.shell.navigationMode({ isLoading: this.isLoading, activeTabIsHome: this.activeTabIsHome })
    },
    frameStyle(): Record<string, string> {
      return { '--grm-desktop-frame-navigation-width': `${this.sidebarRenderWidth}px` }
    },
    themePackId() {
      return themePackForAppearance(this.theme)
    },
    currentPageConfig() {
      // 从路由 meta 中获取页面配置
      const route = this.$route
      if (route.meta?.pageConfig) {
        return route.meta.pageConfig
      }
      // 兼容旧逻辑：从 pages 中查找
      return this.pages.find(p => p.id === route.name && !p.isHidden)
    },
    // 第21阶段 Round 4A/4B：页头所有权
    // 已迁移到页面组件自渲染 AppPageHeader 的固定页面（Round 4A：home/search；
    // Round 4B：favorites/category-center/recent/database/resource-view/category-detail；
    // Round 4C：settings 与动态资源页（GenericResourceView 自渲染 AppPageHeader）），
    // App.vue 不再渲染重复的全局页面标题，避免双页头。
    // 其余尚未迁移页面（help/changelog/...）继续由 App.vue 的页面标题区域提供标题。
    // 只对精确命中的已迁移页面返回 true，不做模糊字符串匹配；动态资源页经 currentPageConfig 命中。
    currentViewOwnsHeader(): boolean {
      const name = this.$route.name
      return (
        name === 'home' ||
        name === 'search' ||
        name === 'favorites' ||
        name === 'collections' ||
        name === 'category-center' ||
        name === 'dossiers' ||
        name === 'dossier-detail' ||
        name === 'recent' ||
        name === 'database' ||
        name === 'resource-view' ||
        name === 'resource-library' ||
        name === 'category-detail' ||
        name === 'messages' ||
        name === 'users' ||
        name === 'users-default' ||
        name === 'users-profile' ||
        name === 'users-achievements' ||
        name === 'users-statistics' ||
        // Round 4C：设置页 + 动态资源页（route meta 带 pageConfig）
        name === 'settings' ||
        !!this.currentPageConfig
      )
    },
    // 主导航页面ID列表（一级菜单）
    mainNavViewIds() {
      // Round 5B-Fix 3：移除已删除的独立刮削库入口
      return ['home', 'search', 'database', 'resource-view', 'resource-library']
    },
    // 资源页面列表（主页的子菜单）
    // Phase 14: 注册表 overlay 只读投影——displayName/icon/isHidden/sortOrder 以注册表为准，
    // 路由跳转仍用稳定 pageId；registryCategories 为 null（加载失败）时回退 pageConfig 原样
    resourcePages() {
      const base = this.pages.filter(p => !p.isHidden)
      return decorateResourcePages(base, this.registryCategories)
    },
    // Phase 14（裁决 D1）：可见自定义分类导航项
    customCategoryNavItems() {
      return visibleCustomCategories(this.registryCategories)
    },
    workspaceStartPageCategories(): readonly WorkspaceStartPageCategory[] {
      const categories: WorkspaceStartPageCategory[] = []
      const seen = new Set<string>()
      const appendCategory = (id: unknown, label: unknown, icon: unknown): void => {
        if (
          typeof id !== 'string'
          || !isKnownCategoryIdShape(id)
          || typeof label !== 'string'
          || label.trim().length === 0
          || typeof icon !== 'string'
          || seen.has(id)
        ) return
        seen.add(id)
        categories.push({ id, label, icon })
      }

      for (const page of this.resourcePages) appendCategory(page?.id, page?.name, page?.icon)
      for (const item of this.customCategoryNavItems) appendCategory(item?.categoryId, item?.name, item?.icon)
      return categories
    },
    workspaceStartPageProjection(): WorkspaceStartPageProjection {
      const source = this.tabProjection
      const tabs: WorkspaceStartPageProjection['tabs'][number][] = []
      for (const tab of Array.isArray(source.tabs) ? source.tabs : []) {
        if (
          !tab
          || typeof tab.id !== 'string'
          || tab.id.length === 0
          || !isWorkspaceStartPageTabKind(tab.kind)
        ) continue
        tabs.push({ id: tab.id, kind: tab.kind })
      }

      return {
        activeTabId: typeof source.activeTabId === 'string' ? source.activeTabId : '',
        activeSurfaceStatus: isWorkspaceStartPageSurfaceStatus(source.activeSurfaceStatus)
          ? source.activeSurfaceStatus
          : 'unknown',
        tabs,
      }
    },
    workspaceStartPageLabels() {
      return {
        title: this.$t('app.workspaceStart.title'),
        subtitle: this.$t('app.workspaceStart.subtitle'),
        shortcutsGroup: this.$t('app.workspaceStart.shortcutsGroup'),
        openFavorites: this.$t('app.workspaceStart.openFavorites'),
        openLibrary: this.$t('app.workspaceStart.openLibrary'),
        searchInput: this.$t('app.workspaceStart.searchInput'),
        searchPlaceholder: this.$t('app.workspaceStart.searchPlaceholder'),
        searchButton: this.$t('app.workspaceStart.searchButton'),
        categoriesGroup: this.$t('app.workspaceStart.categoriesGroup'),
        categoriesHeading: this.$t('app.workspaceStart.categoriesHeading'),
        tagsGroup: this.$t('app.workspaceStart.tagsGroup'),
        tagsHeading: this.$t('app.workspaceStart.tagsHeading'),
        chooseCategory: this.$t('app.workspaceStart.chooseCategory'),
        tagsNotReady: this.$t('app.workspaceStart.tagsNotReady'),
        tagsLoading: this.$t('app.workspaceStart.tagsLoading'),
        tagsError: this.$t('app.workspaceStart.tagsError'),
        tagsEmpty: this.$t('app.workspaceStart.tagsEmpty'),
        selectedTagUnavailable: this.$t('app.workspaceStart.selectedTagUnavailable'),
        tagsScopeNote: this.$t('app.workspaceStart.tagsScopeNote'),
        retryTags: this.$t('app.workspaceStart.retryTags'),
        allTags: this.$t('app.workspaceStart.allTags'),
        enterCategory: (categoryLabel: string | null) => categoryLabel === null
          ? this.$t('app.workspaceStart.chooseCategoryAction')
          : this.$t('app.workspaceStart.enterCategory', { category: categoryLabel }),
        addResources: this.$t('app.workspaceStart.addResources'),
      }
    },
    workspaceStartPageSurface() {
      const owner = this.workspaceStartPageOwner
      if (
        !owner
        || !this.isMainRenderer
        || !this._tabStateMounted
        || !this.isInitialized
        || this.isLoading
        || this.isFolderWindow
      ) return null

      const tabId = owner.activeStartTabId.value
      if (tabId === null) return null

      return {
        tabId,
        categories: owner.categories.value,
        selectedCategoryId: owner.selectedCategoryId.value,
        tagContext: owner.tagContext.value,
        selectedTagCanonical: owner.selectedTagCanonical.value,
        searchQuery: owner.searchQuery.value,
        themeId: this.themePackId,
        labels: this.workspaceStartPageLabels,
        onSelectCategory: (categoryId: unknown) => {
          if (typeof categoryId === 'string') owner.selectCategory(tabId, categoryId)
        },
        onSelectTag: (payload: unknown) => {
          if (typeof payload !== 'object' || payload === null) return
          const selection = payload as { categoryId?: unknown; tagCanonical?: unknown }
          if (
            typeof selection.categoryId !== 'string'
            || !(typeof selection.tagCanonical === 'string' || selection.tagCanonical === null)
          ) return
          owner.selectTag(tabId, selection.categoryId, selection.tagCanonical)
        },
        onUpdateSearchQuery: (query: unknown) => {
          if (typeof query === 'string') owner.setSearchQuery(tabId, query)
        },
        onRetryTags: (categoryId: unknown) => {
          if (typeof categoryId === 'string') void owner.retryTags(tabId, categoryId)
        },
        onEnterCategory: (payload: unknown) => {
          const navigation = this.workspaceStartNavigationOwner
          if (!navigation || navigation.activeStartTabId.value !== tabId) return
          if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return
          const selection = payload as { categoryId?: unknown; tagCanonical?: unknown }
          const categoryId = selection.categoryId
          const tagCanonical = selection.tagCanonical
          if (
            typeof categoryId !== 'string'
            || !isKnownCategoryIdShape(categoryId)
            || !(tagCanonical === null || typeof tagCanonical === 'string')
            || (typeof tagCanonical === 'string' && tagCanonical.length === 0)
          ) return
          void navigation.enterCategory(tabId, categoryId, tagCanonical)
        },
        onSearch: (query: unknown) => {
          const navigation = this.workspaceStartNavigationOwner
          if (!navigation || navigation.activeStartTabId.value !== tabId || typeof query !== 'string') return
          void navigation.search(tabId, query)
        },
        onOpenFavorites: () => {
          const navigation = this.workspaceStartNavigationOwner
          if (!navigation || navigation.activeStartTabId.value !== tabId) return
          void navigation.openFavorites(tabId)
        },
        onOpenLibrary: () => {
          const navigation = this.workspaceStartNavigationOwner
          if (!navigation || navigation.activeStartTabId.value !== tabId) return
          void navigation.openLibrary(tabId)
        },
        onAddResources: () => this.openWorkspaceStartBatchImport(tabId),
      }
    },
    workspaceStartNavigationSurface() {
      const owner = this.workspaceStartNavigationOwner
      if (
        !owner
        || !this.isMainRenderer
        || !this._tabStateMounted
        || !this.isInitialized
        || this.isLoading
        || this.isFolderWindow
      ) return null

      const tabId = owner.activeStartTabId.value
      if (tabId === null) return null
      const pending = owner.pending.value
      const errorCode = owner.errorCode.value
      return {
        tabId,
        navigation: owner,
        routeReady: owner.routeReady.value,
        pending,
        failed: !pending && errorCode !== null,
        showReturn: pending || errorCode !== null || owner.committedTarget.value !== null,
        onReturn: () => owner.showStartPage(tabId),
      }
    },
    // 检查当前是否在资源页面（用于高亮主页）
    isResourcePageActive() {
      return this.resourcePages.some(page => this.$route.name === page.id)
    },
    // 底部导航页面ID列表（第21阶段 Round 3：精简为用户 + 设置两项；Round 2A：图标经受信注册表解析）
    footerNavItems() {
      return [
        {
          id: 'users',
          label: this.$t('views.users.name'),
          icon: resolveIconKey(this.viewConfig.users?.icon || ''),
          isActive: this.$route.name === 'users'
        },
        {
          id: 'settings',
          label: this.$t('views.settings.name'),
          icon: resolveIconKey(this.viewConfig.settings?.icon || ''),
          isActive: this.$route.name === 'settings'
        }
      ]
    },
    // 第21阶段 Round 5B-Fix 3：赞助 / 创意工坊 / 独立刮削库已整体移除（路由与页面一并删除）
    hiddenNavViewIds() {
      return []
    },
    // 第21阶段 Round 3：navGroups 结构化导航（单一事实来源）
    // Round 2A：所有配置图标先经 resolveIconKey 解析为受信图标键（未知值回退 placeholder）
    navGroups() {
      const t = (key: string) => this.$t(key)
      const vc = this.viewConfig
      const route = this.$route
      const groups: any[] = []

      // 分组 A：资源
      const resourceItems: any[] = [
        {
          id: 'home',
          label: t('views.home.name'),
          icon: resolveIconKey(vc.home?.icon || ''),
          isActive: route.name === 'home' || this.isResourcePageActive,
          children: [
            ...this.resourcePages.map((p: any) => ({
              id: p.id,
              label: p.name,
              icon: resolveIconKey(p.icon),
              isActive: route.name === p.id,
              onClick: () => this.navigateTo(p.id)
            })),
            ...this.customCategoryNavItems.map((c: any) => ({
              id: 'custom-cat-' + c.categoryId,
              label: c.name,
              icon: resolveIconKey(c.icon),
              isActive: route.name === 'category-detail' && route.params.categoryId === c.categoryId,
              onClick: () => this.navigateToCustomCategory(c.categoryId)
            }))
          ]
        },
        {
          id: 'resource-library',
          label: t('views.resource-library.name'),
          icon: resolveIconKey(vc['resource-library']?.icon || 'archive'),
          isActive: route.name === 'resource-library'
        },
        {
          id: 'batch-import',
          label: t('nav.batchImport'),
          icon: 'import',
          action: 'batch-import',
          isActive: false
        }
      ]
      groups.push({ key: 'resources', title: t('nav.sections.resources'), items: resourceItems })

      // 分组 B：管理
      const managementItems: any[] = [
        { id: 'search', label: t('views.search.name'), icon: resolveIconKey(vc.search?.icon || ''), isActive: route.name === 'search' },
        { id: 'favorites', label: t('views.favorites.name'), icon: resolveIconKey(vc.favorites?.icon || ''), isActive: route.name === 'favorites' },
        { id: 'collections', label: t('views.collections.name'), icon: resolveIconKey(vc.collections?.icon || 'archive'), isActive: route.name === 'collections' },
        { id: 'category-center', label: t('views.category-center.name'), icon: resolveIconKey(vc['category-center']?.icon || ''), isActive: route.name === 'category-center' },
        { id: 'dossiers', label: t('common.dossiers.title'), icon: 'archive', isActive: route.name === 'dossiers' || route.name === 'dossier-detail' },
        { id: 'resource-view', label: t('views.resource-view.name'), icon: resolveIconKey(vc['resource-view']?.icon || ''), isActive: route.name === 'resource-view' },
        { id: 'recent', label: t('views.recent.name'), icon: resolveIconKey(vc.recent?.icon || ''), isActive: route.name === 'recent' },
        { id: 'database', label: t('views.database.name'), icon: resolveIconKey(vc.database?.icon || ''), isActive: route.name === 'database' }
      ]
      groups.push({ key: 'management', title: t('nav.sections.management'), items: managementItems })

      // 分组 C：系统
      const systemItems: any[] = [
        { id: 'messages', label: t('views.messages.name'), icon: resolveIconKey(vc.messages?.icon || ''), isActive: route.name === 'messages' },
        { id: 'help', label: t('views.help.name'), icon: resolveIconKey(vc.help?.icon || ''), isActive: route.name === 'help' }
      ]
      groups.push({ key: 'system', title: t('nav.sections.system'), items: systemItems })

      return groups
    },
    // A/B/D 使用主题标志；auto 解析为 A，legacy/custom 使用中性通用标志。
    themeAppMarkUrl(): string {
      if (this.themeAppMarkFailed) return ''
      const path = resolveThemeAppMark(this.theme)
      if (!path) return ''
      return themeAssetToUrl(path) || ''
    },
    // 品牌标志始终跟随当前主题；主题路径或图像加载失败时使用通用标志。
    logoIcon() {
      return this.themeAppMarkUrl || './app-mark-generic.svg'
    },
    // 页面内容区域的样式（包含背景图片）
    pageContentStyle() {
      const style: any = {}
      if (this.backgroundImageUrl) {
        style['--bg-image-url'] = `url(${this.backgroundImageUrl})`
      }
      return style
    },
  },
  watch: {
    '$route'(route) {
      if (!this.confirmedHomeTab || (route.meta as any)?.isFolderWindow === true) return
      this.lastHomeRoute = { path: route.path, query: { ...route.query }, hash: route.hash }
    },
    workspaceStartPageProjection: {
      handler() {
        this.reconcileWorkspaceStartImportOwner()
      },
      deep: true,
      flush: 'sync' as const,
    },
    navigationMode() {
      this.syncNavigationOverlayFocus()
    },
    'batchImportCoordinator.state.phase': {
      handler() {
        this.reconcileWorkspaceStartImportOwner()
        this.syncNavigationOverlayFocus()
      },
      flush: 'sync' as const,
    },
    'batchImportCoordinator.state.operationId': {
      handler() {
        this.reconcileWorkspaceStartImportOwner()
      },
      flush: 'sync' as const,
    },
    showVersionModal() {
      this.syncNavigationOverlayFocus()
    },
  },
  methods: {
    getApplicationExitOwners() {
      if (this.isLoading) throw new Error('APP_STILL_LOADING')
      if (!['idle', 'summary'].includes(this.batchImportCoordinator.state.phase)) throw new Error('IMPORT_IN_PROGRESS')
      const pageOwners = getPageExitOwners(this.$refs.routerView)
      const settingsWrites = {
        prepareExit: async () => ({ ok: await saveManager.flushPendingSettings() }),
        abortExit: () => ({ ok: true }),
      }
      return this.isFolderWindow ? [...pageOwners, settingsWrites] : [this.navigation, this.backgroundTasks, ...pageOwners, settingsWrites]
    },
    async flushApplicationExit(): Promise<boolean> {
      return this.isFolderWindow || await this.usageTracking.checkpoint()
    },
    async flushAudioCheckpointForExit(): Promise<boolean | 'failed'> {
      return (await this.globalAudioPlayerRef()?.flushPlaybackProgressForExit(400)) ?? true
    },

    setNotificationTarget(element: Element | null) {
      this.notificationTarget = element instanceof HTMLElement ? element : null
    },

    // Round 23A-17：宿主组件 ref 的明确本地契约（静态可检查，不使用类型逃逸）。
    // GlobalBatchImportHost / GlobalDialogHost 通过 defineExpose 公开方法。
    nativeBatchImportAvailable(): boolean {
      return typeof window.electronAPI?.importListRecentSources === 'function'
    },
    globalBatchImportHostRef(): GlobalBatchImportHostApi | undefined {
      return this.$refs.globalBatchImportHost as GlobalBatchImportHostApi | undefined
    },
    globalDialogHostRef(): GlobalDialogHostApi | undefined {
      return this.$refs.globalDialogHost as GlobalDialogHostApi | undefined
    },
    globalAudioPlayerRef(): GlobalAudioPlayerExitApi | undefined {
      return this.$refs.globalAudioPlayer as GlobalAudioPlayerExitApi | undefined
    },
    toggleSidebar() {
      if (this.shell.state.sidebarVisible) {
        this.closeSidebar()
        return
      }
      this.shell.toggleSidebar()
    },
    closeSidebar() {
      this.teardownNavigationOverlayFocus()
      this.shell.setSidebarVisible(false)
      this.$nextTick(() => {
        const toggle = this.$refs.sidebarToggle as HTMLButtonElement | undefined
        if (toggle && toggle.isConnected) toggle.focus()
      })
    },
    hasActiveHigherModal(): boolean {
      const navigation = document.querySelector<HTMLElement>('#app-primary-navigation')
      return Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]'))
        .some((modal) => {
          if (navigation?.contains(modal)) return false
          let current: HTMLElement | null = modal
          while (current) {
            if (isEffectivelyHidden(current)) return false
            current = current.parentElement
          }
          return true
        })
    },
    teardownNavigationOverlayFocus(): void {
      this._navigationOverlaySyncToken += 1
      const cleanup = this._navigationOverlayFocusCleanup
      this._navigationOverlayFocusCleanup = null
      if (cleanup) cleanup()
    },
    syncNavigationOverlayFocus(): void {
      const syncToken = this._navigationOverlaySyncToken + 1
      this._navigationOverlaySyncToken = syncToken
      void this.$nextTick(() => {
        if (syncToken !== this._navigationOverlaySyncToken) return
        const overlayOpen = this.navigationMode === 'overlay' && this.shell.state.sidebarVisible
        if (!overlayOpen || this.hasActiveHigherModal()) {
          const hadFocusTrap = this._navigationOverlayFocusCleanup !== null
          this.teardownNavigationOverlayFocus()
          if (!overlayOpen && hadFocusTrap && !this.hasActiveHigherModal()) {
            const toggle = this.$refs.sidebarToggle as HTMLButtonElement | undefined
            if (toggle && toggle.isConnected) {
              toggle.focus()
            } else {
              const main = document.querySelector<HTMLElement>('main.grm-desktop-frame__main')
              if (main && main.isConnected) main.focus()
            }
          }
          return
        }
        if (this._navigationOverlayFocusCleanup) return

        const navigation = document.querySelector<HTMLElement>('#app-primary-navigation')
        const frame = navigation?.closest<HTMLElement>('.grm-desktop-frame')
        const main = frame?.querySelector<HTMLElement>('main.grm-desktop-frame__main')
        if (!navigation || !frame || !main) return

        const restoreFrame = isolateBackground({ modalElement: navigation, root: frame })
        const restoreMain = isolateBackground({ modalElement: navigation, root: main })
        const restoreFocusTrap = activateFocusTrap({
          container: navigation,
          // The left-rail player is visually adjacent but teleported for unclipped layering.
          additionalContainers: () => {
            const card = frame.querySelector<HTMLElement>('#mainbar-audio-overlay > #compact-audio-panel')
            return card && !isEffectivelyHidden(card) ? [card] : []
          },
          initialFocus: () => {
            const current = document.activeElement
            if (current instanceof HTMLElement && navigation.contains(current) && !isEffectivelyHidden(current)) {
              return current
            }
            return navigation.querySelector<HTMLElement>('button:not([disabled])') || navigation
          },
        })
        this._navigationOverlayFocusCleanup = () => {
          restoreFocusTrap()
          restoreMain()
          restoreFrame()
        }
      })
    },
    onSidebarEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || this.navigationMode !== 'overlay') return
      // Global modal hosts own the higher overlay layer. Their aria-modal node is the
      // fail-closed guard that keeps navigation open while import/confirmation is active.
      if (this.hasActiveHigherModal()) return
      event.preventDefault()
      this.closeSidebar()
    },
    closeSidebarAfterNavigation() {
      if (this.shell.isCompact() && this.shell.state.sidebarVisible) this.closeSidebar()
    },
    // 主题 App mark 资源加载失败 → 由 logoIcon 回退通用标志（标题和导航保持可见）。
    onLogoError() {
      if (this.themeAppMarkUrl) {
        this.themeAppMarkFailed = true
      }
    },
    // 点击 logo 的处理方法
    onLogoClick() {
      this.playUnlockSound()
      unlockAchievement('serect_click')
    },
    // 播放解锁音效
    playUnlockSound() {
      playInterfaceCue('unlock')
    },
    // 检查是否应该进行文件丢失检测
    shouldCheckFileLoss() {
      return !this.hasCheckedFileLoss
    },
    
    // 标记文件丢失检测已完成
    markFileLossChecked() {
      this.hasCheckedFileLoss = true
    },
    
    async checkFirstLoginAchievement() {
         await unlockAchievement('first_login')

    },
    
    // 预热资源页面
    prefetchResourceViews() {
      const run = () => {
        if (!this.rendererMounted) return
        const loaders: Array<() => Promise<any>> = [
          () => import('./components/ResourceView.vue')
        ]

        for (const loader of loaders) {
          try {
            loader().catch(() => {})
          } catch (_) {
            // ignore
          }
        }
      }

      const w = window as any
      if (typeof w.requestIdleCallback === 'function') {
        w.requestIdleCallback(run, { timeout: 2000 })
      } else {
        setTimeout(run, 0)
      }
    },

    // 重新加载自定义页面配置并刷新导航（用于"页面管理"修改后即时生效）
    // ✨ 新版：使用 PageConfigManager（异步操作，需要 async/await）
    async reloadCustomPages() {
      try {
        // 从配置文件读取页面列表（需要 await）
        const pages = await pageConfigManager.getPages()
        if (!this.rendererMounted) return
        this.pages = pages

        // 更新 viewConfig
        this.pages.forEach(page => {
          this.viewConfig[page.id] = {
            name: page.name,
            icon: page.icon,
            description: page.description || `${page.name}管理页面`
          }
        })

        // 导航项现在通过模板直接渲染，不需要在这里设置
        // 但保留这个逻辑以防其他地方使用
        this.navItems = this.mainNavViewIds.map(viewId => ({
          id: viewId,
          name: this.viewConfig[viewId]?.name || viewId,
          icon: this.viewConfig[viewId]?.icon || '',
          description: this.viewConfig[viewId]?.description || ''
        }))

        // 更新动态路由
        if (this.$router) {
          await updateDynamicRoutes(this.$router)
        }
        if (!this.rendererMounted) return

        // 当前页面如果变为隐藏/已删除（仅资源视图会有 pageConfig）则回退
        const currentRouteName = this.$route.name as string
        if (
          this.mainNavViewIds.includes(currentRouteName) &&
          currentRouteName !== 'home' &&
          currentRouteName !== 'resource-library' &&
          !this.currentPageConfig
        ) {
          const firstVisible = this.pages.find(p => !p.isHidden)?.id
          if (firstVisible) {
            this.$router.push({ name: firstVisible })
          } else {
            this.$router.push({ name: 'home' })
          }
        }
      } catch (e) {
        console.error('重新加载自定义页面失败:', e)
      }
    },
    
    // Phase 14: 自定义分类导航（带参数路由，不经 navigateTo）；唯一实现位于 useNavigation
    navigateToCustomCategory(categoryId: string) {
      this.closeSidebarAfterNavigation()
      return this.navigation.navigateToCustomCategory(categoryId)
    },
    initWorkspaceStartPage() {
      if (!this.isMainRenderer || this.isFolderWindow || !this._tabStateMounted || this.workspaceStartPageOwner !== null) return
      this.workspaceStartPageOwner = markRaw(useWorkspaceStartPage({
        projection: computed(() => this.workspaceStartPageProjection),
        categories: computed(() => this.workspaceStartPageCategories),
      }))
    },
    initWorkspaceStartNavigation() {
      if (
        !this.isMainRenderer
        || this.isFolderWindow
        || !this._tabStateMounted
        || !this.workspaceStartPageOwner
        || this.workspaceStartNavigationOwner !== null
      ) return
      this.workspaceStartNavigationOwner = markRaw(useWorkspaceStartNavigation({
        router: this.$router,
        projection: computed(() => this.workspaceStartPageProjection),
        controller: this.workspaceStartPageOwner,
      }))
    },
    // Phase 14: 加载注册表 overlay 并订阅广播（300ms 防抖）
    async initCategoryRegistryOverlay() {
      if (!this._categoryRegistryOverlayAlive || !this.isMainRenderer || this.isFolderWindow || this._categoryRegistryOverlayInitialized) return
      this._categoryRegistryOverlayInitialized = true
      const lifecycleGeneration = ++this._categoryRegistryOverlayGeneration
      const categories = await loadRegistryCategories()
      if (!this._categoryRegistryOverlayAlive || lifecycleGeneration !== this._categoryRegistryOverlayGeneration) return
      this.registryCategories = categories
      this.unsubCategoriesChanged = subscribeCategoriesChanged((payload: CategoriesChangedPayload) => {
        if (!this._categoryRegistryOverlayAlive || lifecycleGeneration !== this._categoryRegistryOverlayGeneration) return
        this.workspaceStartPageOwner?.handleBroadcast(payload)
        const reloadGeneration = ++this._categoryRegistryReloadGeneration
        if (this.registryReloadTimer !== null) clearTimeout(this.registryReloadTimer)
        this.registryReloadTimer = setTimeout(() => {
          if (
            !this._categoryRegistryOverlayAlive
            || lifecycleGeneration !== this._categoryRegistryOverlayGeneration
            || reloadGeneration !== this._categoryRegistryReloadGeneration
          ) return
          this.registryReloadTimer = null
          void (async () => {
            const reloadedCategories = await loadRegistryCategories()
            if (
              !this._categoryRegistryOverlayAlive
              || lifecycleGeneration !== this._categoryRegistryOverlayGeneration
              || reloadGeneration !== this._categoryRegistryReloadGeneration
            ) return
            this.registryCategories = reloadedCategories
          })()
        }, 300)
      })
    },
    // 导航唯一实现位于 useNavigation；此处仅保留薄适配供模板/coordinator 调用
    navigateTo(viewId: string) {
      this.closeSidebarAfterNavigation()
      return this.navigation.navigateTo(viewId)
    },
    isConfirmedWorkspaceStartTab(tabId: string): boolean {
      const projection = this.workspaceStartPageProjection
      const active = projection.tabs.find((tab) => tab.id === tabId)
      return projection.activeSurfaceStatus === 'confirmed'
        && projection.activeTabId === tabId
        && active?.kind === 'start-page'
        && this.workspaceStartPageOwner?.activeStartTabId.value === tabId
        && this.workspaceStartNavigationOwner?.activeStartTabId.value === tabId
    },
    isCurrentWorkspaceStartImport(owner: WorkspaceStartImportOwner): boolean {
      const currentOwner = this.workspaceStartImportOwner
      const state = this.batchImportCoordinator.state
      return currentOwner?.tabId === owner.tabId
        && currentOwner.operationId === owner.operationId
        && state.operationId === owner.operationId
        && state.phase !== 'idle'
    },
    cancelWorkspaceStartImport(owner: WorkspaceStartImportOwner) {
      if (!this.isCurrentWorkspaceStartImport(owner)) return
      this.workspaceStartImportOwner = null
      this.batchImportCoordinator.close()
    },
    reconcileWorkspaceStartImportOwner() {
      const owner = this.workspaceStartImportOwner
      if (!owner) return
      const state = this.batchImportCoordinator.state
      if (state.phase === 'idle' || state.operationId !== owner.operationId) {
        this.workspaceStartImportOwner = null
        return
      }
      if (!this.isConfirmedWorkspaceStartTab(owner.tabId)) {
        this.cancelWorkspaceStartImport(owner)
      }
    },
    openWorkspaceStartBatchImport(tabId: string) {
      this.reconcileWorkspaceStartImportOwner()
      if (!this.isConfirmedWorkspaceStartTab(tabId)) return

      const state = this.batchImportCoordinator.state
      const previousOperationId = state.operationId
      const host = this.globalBatchImportHostRef()
      if (!host) return
      host.openBatchImport()

      if (
        state.operationId === previousOperationId
        || state.phase !== 'selecting-target'
        || state.visible !== true
      ) return
      if (!this.isConfirmedWorkspaceStartTab(tabId)) {
        if (state.operationId !== previousOperationId && state.phase !== 'idle') {
          this.batchImportCoordinator.close()
        }
        return
      }
      this.workspaceStartImportOwner = { tabId, operationId: state.operationId }
    },
    restartBatchImport(): void {
      const owner = this.workspaceStartImportOwner
      const state = this.batchImportCoordinator.state
      const owned = owner && this.isCurrentWorkspaceStartImport(owner)
      this.batchImportCoordinator.close()
      if (state.phase !== 'idle') return
      if (owned) {
        if (this.isConfirmedWorkspaceStartTab(owner.tabId)) this.openWorkspaceStartBatchImport(owner.tabId)
      } else {
        this.globalBatchImportHostRef()?.openBatchImport()
      }
    },
    async navigateToBatchImportTarget(viewId: string): Promise<void> {
      const owner = this.workspaceStartImportOwner
      if (!owner) {
        await Promise.resolve(this.navigateTo(viewId))
        return
      }

      const state = this.batchImportCoordinator.state
      if (state.operationId !== owner.operationId) {
        this.workspaceStartImportOwner = null
        if (state.phase !== 'idle') await Promise.resolve(this.navigateTo(viewId))
        return
      }
      if (state.phase === 'idle') {
        this.workspaceStartImportOwner = null
        return
      }
      if (!this.isConfirmedWorkspaceStartTab(owner.tabId)) {
        this.cancelWorkspaceStartImport(owner)
        return
      }

      const controller = this.workspaceStartPageOwner
      const navigation = this.workspaceStartNavigationOwner
      if (
        !controller
        || !navigation
        || !controller.selectCategory(owner.tabId, viewId)
        || !controller.selectTag(owner.tabId, viewId, null)
      ) throw new Error('NAVIGATION_FAILED')

      const entered = await navigation.enterCategory(owner.tabId, viewId, null)
      if (!this.isCurrentWorkspaceStartImport(owner)) return
      if (!this.isConfirmedWorkspaceStartTab(owner.tabId)) {
        this.cancelWorkspaceStartImport(owner)
        return
      }
      if (
        !entered
        || navigation.activeStartTabId.value !== owner.tabId
        || !navigation.routeReady.value
      ) throw new Error('NAVIGATION_FAILED')
    },
    async navigateToBatchImportResult(location: RouteLocationRaw): Promise<void> {
      if (isDisguiseModeEnabled()) return
      const navigation = this.workspaceStartNavigationOwner
      const tabId = navigation?.activeStartTabId.value
      if (tabId && navigation) {
        if (!this.isConfirmedWorkspaceStartTab(tabId)) return
        let capture = navigation.captureChildRoute(tabId)
        if (!capture && await navigation.openLibrary(tabId)) capture = navigation.captureChildRoute(tabId)
        if (capture && this.isConfirmedWorkspaceStartTab(tabId) && !isDisguiseModeEnabled()) {
          await navigation.navigateChildRoute(tabId, capture, location, 'push')
        }
        return
      }
      if (this.workspaceStartPageProjection.activeSurfaceStatus !== 'pending') await this.$router.push(location)
    },
    captureDossierNavigation(): (dossierId: string) => Promise<void> {
      const navigation = this.workspaceStartNavigationOwner
      const tabId = navigation?.activeStartTabId.value
      const child = tabId && this.isConfirmedWorkspaceStartTab(tabId)
        ? navigation?.captureChildRoute(tabId)
        : null
      const desktopProjection = this.workspaceStartPageProjection
      const desktopTabId = desktopProjection.activeTabId
      const desktopRoute = this.$route.fullPath
      const tabOperation = this.tabProjection.opId
      return async dossierId => {
        const location = { name: 'dossier-detail', params: { dossierId } }
        if (tabId) {
          if (child && this.isConfirmedWorkspaceStartTab(tabId)) {
            await navigation?.navigateChildRoute(tabId, child, location, 'push')
          }
          return
        }
        if (desktopProjection.activeSurfaceStatus === 'pending'
          || this.workspaceStartNavigationOwner?.activeStartTabId.value
          || this.workspaceStartPageProjection.activeSurfaceStatus === 'pending'
          || this.workspaceStartPageProjection.activeTabId !== desktopTabId
          || this.tabProjection.opId !== tabOperation
          || this.$route.fullPath !== desktopRoute) return
        await this.$router.push(location)
      }
    },
    async navigateShortcutTarget(target: {
      kind: 'page' | 'category' | 'search' | 'recent' | 'dossier'
      dossierId?: string
      pageId?: string
      categoryId?: string
      keyword?: string
      resourceId?: string
      resourceType?: string
    }): Promise<void> {
      const navigation = this.workspaceStartNavigationOwner
      const tabId = navigation?.activeStartTabId.value ?? null
      const routeForTarget = () => {
        if (target.kind === 'dossier') {
          return target.dossierId
            ? { name: 'dossier-detail', params: { dossierId: target.dossierId } }
            : { name: 'dossiers' }
        }
        if (target.kind === 'page' && target.pageId) return { name: target.pageId }
        if (target.kind === 'category' && target.categoryId) {
          return { name: 'category-detail', params: { categoryId: target.categoryId } }
        }
        if (target.kind === 'search' && target.keyword) return buildSearchLocation({ keyword: target.keyword })
        if (target.kind === 'recent' && target.resourceId && target.resourceType && target.pageId) {
          return buildResourceDeepLink({
            resourceId: target.resourceId,
            resourceType: target.resourceType,
            pageId: target.pageId,
          })
        }
        return null
      }

      if (tabId && navigation && this.isConfirmedWorkspaceStartTab(tabId)) {
        if (target.kind === 'search' && target.keyword) {
          await navigation.search(tabId, target.keyword)
          return
        }

        const location = routeForTarget()
        if (!location) return

        if (target.kind === 'dossier') {
          let capture = navigation.captureChildRoute(tabId)
          if (!capture && await navigation.openLibrary(tabId)) {
            capture = navigation.captureChildRoute(tabId)
          }
          if (capture) await navigation.navigateChildRoute(tabId, capture, location, 'push')
          return
        }

        if (target.kind === 'page' || target.kind === 'category') {
          const categoryId = target.kind === 'page' ? target.pageId : target.categoryId
          const controller = this.workspaceStartPageOwner
          if (!categoryId || !controller) return
          const selected = controller.selectCategory(tabId, categoryId)
            && controller.selectTag(tabId, categoryId, null)
          if (selected) {
            await navigation.enterCategory(tabId, categoryId, null)
            return
          }
          // Nested custom categories are not in the start page's root-category
          // selector. Commit a route, then use its child route owner for details.
          await navigation.openLibrary(tabId)
          const capture = navigation.captureChildRoute(tabId)
          if (capture) await navigation.navigateChildRoute(tabId, capture, location, 'push')
          return
        }

        if (target.kind === 'recent') {
          const controller = this.workspaceStartPageOwner
          const pageId = target.pageId
          if (!controller || !pageId) return
          const selected = controller.selectCategory(tabId, pageId)
            && controller.selectTag(tabId, pageId, null)
          if (selected) await navigation.enterCategory(tabId, pageId, null)
          else await navigation.openLibrary(tabId)
          const capture = navigation.captureChildRoute(tabId)
          if (capture) await navigation.navigateChildRoute(tabId, capture, location, 'push')
          return
        }
      }

      const projection = this.workspaceStartPageProjection
      const pendingStartTab = projection.tabs.find(tab => tab.id === this.tabProjection.pendingTabId && tab.kind === 'start-page')
      if (projection.activeSurfaceStatus === 'pending' && (pendingStartTab || target.kind === 'dossier')) return

      if (target.kind === 'page' && target.pageId) {
        await Promise.resolve(this.navigateTo(target.pageId))
      } else if (target.kind === 'category' && target.categoryId) {
        await Promise.resolve(this.navigateToCustomCategory(target.categoryId))
      } else {
        const location = routeForTarget()
        if (location) {
          try { await this.$router.push(location as never) } catch { /* duplicate/cancelled navigation is harmless */ }
        }
      }
    },
    // 处理插件导航项点击
    handlePluginNavigation(navItem: any) {
      if (typeof navItem?.onClick === 'function') {
        try {
          void Promise.resolve(navItem.onClick()).catch((error) => {
            console.error(`执行插件导航项 ${navItem.id} 的 onClick 失败:`, error)
          })
        } catch (error) {
          console.error(`执行插件导航项 ${navItem?.id} 的 onClick 失败:`, error)
        }
      }
      try {
        this.closeSidebarAfterNavigation()
      } catch (error) {
        console.error('关闭插件导航栏失败:', error)
      }
    },
    // 更新插件导航项列表
    updatePluginNavigationItems() {
      this.pluginNavigationItems = pluginNavigationManager.getNavigationItems()
    },
    // 显示插件视图
    showPluginView(config: PluginViewConfig) {
      if (this.pluginViewMountDisposed) return

      const owner = markRaw<PluginViewMountOwner>({
        generation: this.pluginViewMountGeneration + 1,
        config,
        onMount: config.onMount || null,
        mounted: false,
      })
      this.pluginViewMountGeneration = owner.generation
      this.pluginViewMountOwner = owner
      this.pluginView.visible = true
      this.pluginView.title = config.title
      this.pluginView.content = config.content
      this.pluginView.onMount = owner.onMount

      if (typeof owner.onMount !== 'function') return
      const capturedGeneration = owner.generation
      this.$nextTick(() => {
        if (this.pluginViewMountDisposed
          || this.pluginViewMountOwner !== owner
          || this.pluginViewMountGeneration !== capturedGeneration
          || owner.config !== config
          || owner.mounted
          || !this.pluginView.visible) return

        const bodyElement = this.$refs.pluginViewBody as HTMLElement | undefined
        if (!bodyElement) return

        owner.mounted = true
        try {
          void Promise.resolve(owner.onMount?.(bodyElement)).catch((error) => {
            console.error('执行插件视图 onMount 回调失败:', error)
          })
        } catch (error) {
          console.error('执行插件视图 onMount 回调失败:', error)
        }
      })
    },
    // 关闭插件视图
    closePluginView() {
      this.pluginViewMountGeneration += 1
      this.pluginViewMountOwner = null
      this.pluginView.visible = false
      this.pluginView.title = ''
      this.pluginView.content = ''
      this.pluginView.onMount = null
    },
    // 关闭更新说明弹窗并写入 hasShowUpdateDialog
    async onVersionModalClose(): Promise<boolean> {
      this.showVersionModal = false
      try {
        const loaded = await saveManager.loadSettingsResult()
        if (!loaded.ok) return false
        return (await saveManager.saveSettingsPatch({ hasShowUpdateDialog: true })) === true
      } catch (error) {
        console.warn('保存 hasShowUpdateDialog 失败:', error)
        return false
      }
    },
    // 切换主页菜单展开/折叠
    toggleHomeMenu() {
      this.isHomeMenuExpanded = !this.isHomeMenuExpanded
    },
    // Round 2A：图标统一经受信注册表解析（兼容旧调用方 / 外部插件）
    filterNavIcon(icon: string): string { return resolveIconKey(icon) },
    // 第21阶段 Round 3 v4：侧边栏入口 → 转调 GlobalBatchImportHost.openBatchImport()（薄层入口转发）。
    // 目标页构造/buildBatchImportTargetPages 已迁入宿主，App.vue 不再复制第二套分发逻辑。
    openSidebarBatchImport() {
      this.teardownNavigationOverlayFocus()
      this.globalBatchImportHostRef()?.openBatchImport()
    },
    openCollectionsSmartPackageImport() {
      this.teardownNavigationOverlayFocus()
      this.globalBatchImportHostRef()?.openBatchImport('smart-folder')
    },
    // Round 23A-16：导航资源子菜单项点击（经 AppSidebar child-navigate 事件上抛）。
    // App.vue 是导航唯一实现者：调用生成子项时已在 navGroups 内构造的导航闭包
    //（资源页 navigateTo / 自定义分类 navigateToCustomCategory），不复制第二套分发逻辑。
    onSidebarChildNavigate(child: SidebarNavChild) {
      this.closeSidebarAfterNavigation()
      if (child.onClick && typeof child.onClick === 'function') {
        child.onClick()
      }
    },
    // switchView(viewId: string) {
    //   // 兼容旧代码，重定向到 navigateTo
    //   this.navigateTo(viewId)
    // },
    getCurrentViewTitle() {
      const route = this.$route
      if (route.meta?.title) {
        return route.meta.title as string
      }
      const viewId = route.name as string
      if (this.$te('views.' + viewId + '.name')) {
        return this.$t('views.' + viewId + '.name')
      }
      const config = this.viewConfig[viewId]
      return config?.name || '未知页面'
    },
    getCurrentViewDescription() {
      const route = this.$route
      if (route.meta?.description) {
        return route.meta.description as string
      }
      const viewId = route.name as string
      if (this.$te('views.' + viewId + '.description')) {
        return this.$t('views.' + viewId + '.description')
      }
      const config = this.viewConfig[viewId]
      return config?.description || '无描述'
    },
    async applyBackgroundImage(imagePath: string) {
      const request = ++this.backgroundRequest
      this.backgroundImagePath = imagePath
      if (!imagePath) {
        this.backgroundImageUrl = ''
        return
      }

      let url = imagePath
      try {
        const dataUrl = await window.electronAPI?.readFileAsDataUrl?.(imagePath)
        if (!this.rendererMounted || request !== this.backgroundRequest) return
        if (dataUrl) {
          url = dataUrl
        } else {
          const result = await window.electronAPI?.getFileUrl?.(imagePath)
          if (result?.success && result.url) url = result.url
        }
      } catch (error) {
        console.error('应用背景图片失败:', error)
        url = ''
      }
      if (this.rendererMounted && request === this.backgroundRequest) {
        this.backgroundImageUrl = url
      }
    },
    
    applyTheme(theme) {
      this.theme = theme

      // 第 21 阶段 Round 1：委托 useAppearance 单一入口（DOM 写入收敛到单例）
      appearanceManager.applyThemeOnly(theme)
      const actualTheme = appearanceManager.getResolvedTheme()

      console.log('应用主题:', theme, '实际主题:', actualTheme)
    },
    onThemeChanged(theme) {
      // 页面事件可能携带系统解析出的 light/dark；根壳资产跟随已应用的主题包身份。
      const appearanceThemeId = appearanceManager.getAppearance()?.themeId
      this.theme = typeof appearanceThemeId === 'string' && appearanceThemeId.trim()
        ? appearanceThemeId
        : theme
    },
    onAudioStarted(audio) {
      console.log('🎵 全局音频播放器开始播放:', audio.name)
      // 可以在这里添加额外的逻辑，比如显示通知等
    },
    onPlaylistEnded() {
      console.log('🏁 播放列表播放完毕')
    },
    async onRebindRequested(payload) {
      // Phase 19 Round 3 v5: 与测试共用 handleRebindRequested 生产实现
      const selectPath = async (entryKind?: string) => {
        if (entryKind === 'directory') {
          const result = await window.electronAPI.selectFolder()
          if (typeof result === 'string') return result
          return result?.success && typeof result.path === 'string' ? { path: result.path } : null
        }
        return window.electronAPI.selectFileWithExtensions()
      }
      await handleRebindRequested(payload, {
        selectPath,
        rebindStorage: (ident, newPath, expectedOldBinding) =>
          window.electronAPI.rebindStorage(ident, newPath, expectedOldBinding),
        onRebindComplete: (opId, binding) => {
          this.globalDialogHostRef()?.handleRebindComplete(opId, binding)
        },
      })
    },
    applyTabProjection(projection) {
      if (!this._tabStateMounted || !projection || !Number.isInteger(projection.revision) || projection.revision <= this.tabProjection.revision) return
      const previousProjection = this.tabProjection
      const tabs = Array.isArray(projection.tabs) ? projection.tabs : []
      const activeTabId = projection.activeTabId || 'home-tab'
      const active = tabs.find(tab => tab.id === activeTabId)
      const returnedFromConfirmedNonHome = previousProjection.revision >= 0
        && previousProjection.activeSurfaceStatus === 'confirmed'
        && !this.isHomeTabProjection(previousProjection)
      const confirmedPendingHomeActivation = previousProjection.activeSurfaceStatus === 'pending'
        && previousProjection.pendingTabId === activeTabId
        && previousProjection.activeTabId !== activeTabId
        && !this.isHomeTabProjection(previousProjection)
      this.tabProjection = { revision: projection.revision, opId: Number.isInteger(projection.opId) ? projection.opId : this.tabProjection.opId, activeTabId, pendingTabId: projection.pendingTabId || null, activeSurfaceStatus: projection.activeSurfaceStatus || 'confirmed', tabs }
      this.activeTabIsHome = this.tabProjection.activeSurfaceStatus === 'confirmed' && (active ? active.kind === 'home' || active.isHome === true : activeTabId === 'home-tab')
      this.hasTabs = tabs.some(tab => !tab.isHome && tab.kind !== 'home')
      if (this.activeTabIsHome) {
        if (
          (this.$route.meta as any)?.isFolderWindow === true
          || returnedFromConfirmedNonHome
          || confirmedPendingHomeActivation
        ) {
          this.restoreHomeRoute()
        } else if (this.confirmedHomeTab && (this.$route.meta as any)?.isFolderWindow !== true) {
          this.lastHomeRoute = { path: this.$route.path, query: { ...this.$route.query }, hash: this.$route.hash }
        }
      }
    },
    subscribeTabProjection() {
      if (this._tabStateMounted) return
      this._tabStateMounted = true
      if (window.electronAPI?.onTabStateChanged) {
        this._tabStateUnsubscribe = window.electronAPI.onTabStateChanged((projection) => {
          if (!this._tabStateMounted) return
          this.isMainRenderer = true
          this.applyTabProjection(projection)
        })
      }
    },
    unsubscribeTabProjection() {
      this._tabStateMounted = false
      if (this._tabStateUnsubscribe) {
        this._tabStateUnsubscribe()
        this._tabStateUnsubscribe = null
      }
    },
    async hydrateTabProjection() {
      if (!window.electronAPI || !window.electronAPI.tabGetAll) return false
      try {
        const result = await window.electronAPI.tabGetAll()
        if (!this._tabStateMounted || !result.success) return false
        this.isMainRenderer = true
        const responseRevision = Number.isInteger(result.revision) ? result.revision : null
        if (responseRevision !== null ? responseRevision > this.tabProjection.revision : this.tabProjection.revision < 0) {
          this.applyTabProjection({ revision: responseRevision === null ? 0 : responseRevision, opId: Number.isInteger(result.opId) ? result.opId : 0, activeTabId: result.activeTabId || 'home-tab', pendingTabId: result.pendingTabId || null, activeSurfaceStatus: result.activeSurfaceStatus || 'confirmed', tabs: result.tabs || [] })
        }
        return true
      } catch (error) {
        if (!this._tabStateMounted) return false
        if (this.tabProjection.revision < 0) this.applyTabProjection({ revision: 0, opId: 0, activeTabId: 'home-tab', tabs: [{ id: 'home-tab', title: '主页', isHome: true }] })
        if ((this.$route.meta as any)?.isFolderWindow !== true) console.warn('初始化标签页状态失败:', error)
        return false
      }
    },
    async createNewTab() {
      if (!window.electronAPI?.tabCreate || !this._tabStateMounted || this.tabCreatePending) return
      this.tabCreatePending = true
      try {
        if (!await this.captureActiveFolderTabState()) return
        if (!this._tabStateMounted) return
        const result = await window.electronAPI.tabCreate({ title: '新标签页' })
        if (!this._tabStateMounted) return
        if (!result.success) {
          console.error('创建标签页失败:', result.error)
          notificationService.toast('error', this.$t('app.tabCreateFailed'), this.$t('app.tabOperationRetry'))
        }
      } catch (error) {
        if (!this._tabStateMounted) return
        console.error('创建标签页失败:', error)
        notificationService.toast('error', this.$t('app.tabCreateFailed'), this.$t('app.tabOperationRetry'))
      } finally {
        if (this._tabStateMounted) this.tabCreatePending = false
      }
    },
    async closeTab(tabId) {
      if (!window.electronAPI?.tabClose || !this._tabStateMounted) return
      try {
        if (tabId === this.tabProjection.activeTabId && !await this.captureActiveFolderTabState()) return
        if (!this._tabStateMounted) return
        const result = await window.electronAPI.tabClose(tabId)
        if (!this._tabStateMounted) return
        if (!result.success) {
          console.error('关闭标签页失败:', result.error)
          notificationService.toast('error', this.$t('app.tabCloseFailed'), this.$t('app.tabOperationRetry'))
        }
      } catch (error) {
        if (!this._tabStateMounted) return
        console.error('关闭标签页失败:', error)
        notificationService.toast('error', this.$t('app.tabCloseFailed'), this.$t('app.tabOperationRetry'))
      }
    },
    async activateTab(tabId) {
      if (!this._tabStateMounted || !window.electronAPI?.tabActivate) return
      const projection = this.tabProjection
      const activeTabId = projection.activeTabId
      if (tabId !== activeTabId) {
        const revision = projection.revision
        const opId = projection.opId
        const activeSurfaceStatus = projection.activeSurfaceStatus
        const active = projection.tabs.find(tab => tab.id === activeTabId)
        const activeRowExists = active !== undefined
        const activeKind = active?.kind
        const page = activeKind === 'folder-route'
          ? this.$refs.routerView as { captureWorkspaceTabState?: () => Promise<{ success: boolean }> } | undefined
          : undefined
        const capture = page?.captureWorkspaceTabState
        if (!await this.captureActiveFolderTabState()) return
        const currentProjection = this.tabProjection
        const currentActive = currentProjection.tabs.find(tab => tab.id === currentProjection.activeTabId)
        if (
          !this._tabStateMounted
          || currentProjection.revision !== revision
          || currentProjection.opId !== opId
          || currentProjection.activeTabId !== activeTabId
          || currentProjection.activeSurfaceStatus !== activeSurfaceStatus
          || (currentActive !== undefined) !== activeRowExists
          || currentActive?.kind !== activeKind
          || (activeKind === 'folder-route'
            && (this.$refs.routerView !== page || page?.captureWorkspaceTabState !== capture))
        ) return
      }
      try {
        if (!this._tabStateMounted) return
        const result = await window.electronAPI.tabActivate(tabId)
        if (!result.success) console.error('激活标签页失败:', result.error)
      } catch (error) { console.error('激活标签页失败:', error) }
    },
    async captureActiveFolderTabState() {
      if (!this._tabStateMounted) return false
      const projection = this.tabProjection
      if (projection.activeSurfaceStatus !== 'confirmed') return false
      const activeTabId = projection.activeTabId
      const active = projection.tabs.find(tab => tab.id === activeTabId)
      if (!active || active.kind !== 'folder-route') return true
      const revision = projection.revision
      const opId = projection.opId
      const activeSurfaceStatus = projection.activeSurfaceStatus
      const activeKind = active.kind
      const page = this.$refs.routerView as { captureWorkspaceTabState?: () => Promise<{ success: boolean }> } | undefined
      if (!page || typeof page.captureWorkspaceTabState !== 'function') return false
      const capture = page.captureWorkspaceTabState
      try {
        const result = await page.captureWorkspaceTabState()
        if (!this._tabStateMounted || result?.success !== true) return false
        const currentProjection = this.tabProjection
        const currentActive = currentProjection.tabs.find(tab => tab.id === currentProjection.activeTabId)
        if (
          currentProjection.revision !== revision
          || currentProjection.opId !== opId
          || currentProjection.activeTabId !== activeTabId
          || currentProjection.activeSurfaceStatus !== activeSurfaceStatus
          || !currentActive
          || currentActive.kind !== activeKind
          || this.$refs.routerView !== page
          || page.captureWorkspaceTabState !== capture
        ) return false
        return true
      } catch { return false }
    },
    restoreHomeRoute() {
      const destination = this.lastHomeRoute || { path: '/', query: {}, hash: '' }
      if (this.$route.fullPath === this.$router.resolve(destination).fullPath) return
      void this.$router.replace(destination).catch((error: unknown) => console.error('恢复主页标签路由失败:', error))
    },
    isHomeTabProjection(projection) {
      const active = projection.tabs.find(tab => tab.id === projection.activeTabId)
      return active
        ? active.kind === 'home' || active.isHome === true
        : projection.activeTabId === 'home-tab'
    },
    async handleWorkspaceTabAction(action) {
      if (!this.isMainRenderer || !action || action.type !== 'navigate-folder-route' || !Number.isInteger(action.opId)) return
      const projection = this.tabProjection
      if (action.opId !== projection.opId || !action.route) return
      const target = projection.tabs.find(tab => tab.id === action.tabId)
      if (!target || target.kind !== 'folder-route') return
      if (action.phase === 'activation' && (projection.activeSurfaceStatus !== 'pending' || projection.pendingTabId !== action.tabId)) return
      if (action.phase === 'navigation' && (projection.activeSurfaceStatus !== 'confirmed' || projection.activeTabId !== action.tabId)) return
      const { folderId, pageId } = action.route
      if (typeof folderId !== 'string' || !/^[a-z0-9]{1,128}$/.test(folderId) || typeof pageId !== 'string' || !pageId) return
      if (action.phase === 'activation' && target.pendingRouteKey && target.pendingRouteKey !== `${pageId}:${folderId}` && target.currentRouteKey !== `${pageId}:${folderId}`) return
      if (
        !(this.$route.meta as any)?.isFolderWindow
        && this.isHomeTabProjection(projection)
      ) {
        this.lastHomeRoute = { path: this.$route.path, query: { ...this.$route.query }, hash: this.$route.hash }
      }
      const location = {
        path: `/folder/${folderId}`,
        query: { pageId, workspaceTabId: action.tabId, workspaceOpId: String(action.opId), workspacePhase: action.phase },
      }
      void this.$router.replace(location).catch(async () => {
        try { await window.electronAPI?.folderTabRouteFailed?.({ tabId: action.tabId, opId: action.opId, phase: action.phase, code: 'ROUTE_LOAD_FAILED' }) } catch { /* page route remains uncommitted */ }
      })
    },
    
    // 加载安全键设置
    async loadSafetyKeySettings() {
      try {
        const settings = await saveManager.loadSettings()
        if (this.rendererMounted && settings) {
          this.safetyKeyEnabled = settings.safetyKeyEnabled || false
          this.safetyKeyUrl = settings.safetyKeyUrl || ''
          await this.setupSafetyKeyListener(settings.safetyKeyShortcut)
        }
      } catch (error) {
        console.warn('加载安全键设置失败:', error)
      }
    },
    
    // 设置安全键监听
    async setupSafetyKeyListener(shortcut?: string) {
      try {
        if (window.electronAPI && window.electronAPI.setSafetyKey) {
          const result = await window.electronAPI.setSafetyKey(this.safetyKeyEnabled, this.safetyKeyUrl, shortcut)
          if (result.success) {
            console.log('✅ 安全键全局快捷键已', this.safetyKeyEnabled ? '启用' : '禁用')
          } else {
            console.warn('设置安全键失败:', result.error)
          }
        }
      } catch (error) {
        console.error('设置安全键监听失败:', error)
      }
    },
    subscribeBackgroundChanges() {
      this.rendererEventUnsubscribers.push(onRendererEvent('background-image-changed', async (detail) => {
        await this.applyBackgroundImage(detail?.path || '')
      }))
    },
  },
  created() {
    // Subscribe before child resource views mount so no session-change event can
    // fall into the child-before-parent mounted lifecycle gap.
    const routeMeta = this.$route.meta as any
    const isMainRendererRoute = routeMeta?.isFolderWindow === undefined || routeMeta?.isFolderWindow === false
    const isFolderRendererRoute = routeMeta?.isFolderWindow === true
    const sessionBridge = window.electronAPI
    if ((isMainRendererRoute || isFolderRendererRoute) &&
        typeof sessionBridge?.onGameSessionChanged === 'function' &&
        typeof sessionBridge?.syncGameSessions === 'function') {
      this._gameRunningStore = useGameRunningStore()
      void this._gameRunningStore.connect(this)
    }
    // Round 22C3：左侧导航栏布局状态域依赖注入（不复制 App 实例；唯一实现位于 useAppShell）。
    this.shell = useAppShell({ viewportHost: window })
    // Round 22C4：自动备份后台任务域依赖注入（不复制 App 实例；唯一实现位于 useBackgroundTasks）。
    // 不在此处注册主窗口事件：register() 由主窗口 mounted 流程调用，folder-window 不注册。
    this.backgroundTasks = useBackgroundTasks({ saveManager, notifier: notificationService })
    // Round 22C5：应用使用时长跟踪生命周期域依赖注入（不复制 App 实例；唯一实现位于 useAppUsageTracking）。
    // 不在此处启动：start() 由主窗口 mounted 流程调用，folder-window 不启动。
    this.usageTracking = useAppUsageTracking({ saveManager })
    // Round 22C2：导航状态域依赖注入（不复制 App 实例；唯一实现位于 useNavigation）。
    // getRoute/getValidViewIds/getHiddenViewIds 均为惰性 getter，读取时已具备响应式数据。
    this.navigation = useNavigation({
      router: this.$router,
      getRoute: () => this.$route,
      saveManager,
      getHiddenViewIds: () => this.hiddenNavViewIds,
      getValidViewIds: () => Object.keys(this.viewConfig),
    })
  },
  async mounted() {
    this.rendererMounted = true
    this._exitNavigationGuard = this.$router.beforeEach(() => !this.applicationExitBlocked)
    // Keep themed navigation assets in sync with the appearance singleton.
    // Register before init(), because init() broadcasts the resolved theme immediately.
    this.rendererEventUnsubscribers.push(onRendererEvent('appearance-changed', (detail) => {
      const themeId = detail?.themeId
      if (typeof themeId === 'string') {
        // 主题切换后重置失败标志，允许新的主题 App mark 生效
        this.themeAppMarkFailed = false
        this.theme = themeId
      }
    }))

    if ((this.$route.meta as any)?.isFolderWindow !== true) this.isMainRenderer = true

    // A main renderer can be restored directly onto a managed folder route. Probe
    // the main-only tab snapshot before classifying this route as a standalone
    // BrowserWindow, then keep the same subscription for the normal main shell.
    let tabProjectionHydrated = false
    if ((this.$route.meta as any)?.isFolderWindow === true && this.$route.query.workspaceTabId !== undefined) {
      this.subscribeTabProjection()
      tabProjectionHydrated = await this.hydrateTabProjection()
      if (!this.rendererMounted) return
    }

    // Phase 11: folder-window shell — skip main window initialization
    if (this.isFolderWindow) {
      // Round 23A-17：服务单例绑定与插盘对话框注册已迁入 GlobalDialogHost（宿主挂载时执行）；
      // folder window 仅保留 coordinator 全局通知（宿主不接管该通知通道）。
      this.batchImportCoordinator.setGlobalNotify({ toast: (type: string, title: string, msg: string) => { try { notificationService.toast(type, title, msg) } catch {} } })
      try {
        await saveManager.initialize()
        if (!this.rendererMounted) return
        // 第21阶段 Round 1：folder window 初始化 appearance（每个 renderer 仅一套监听）
        await appearanceManager.init()
        if (!this.rendererMounted) return
        const settings = await saveManager.loadSettings()
        if (!this.rendererMounted) return
        this.safetyKeyEnabled = settings?.safetyKeyEnabled || false
        this.safetyKeyUrl = settings?.safetyKeyUrl || ''
      } catch {}
      if (this.rendererMounted) this.isLoading = false
      return
    }

    this._categoryRegistryOverlayAlive = true
    this._sidebarEscapeHandler = (event: KeyboardEvent) => this.onSidebarEscape(event)
    document.addEventListener('keydown', this._sidebarEscapeHandler)

    // Round 23A-17：插盘对话框注册、批量导入 ESC 治理、phase watcher 与模态焦点约束
    // 全部迁入 GlobalBatchImportHost / GlobalDialogHost。App.vue 不再持有第二份
    // keydown 监听、watcher 或焦点清理函数（避免新旧两套并存）。

    // 标签投影先订阅再 hydration，revision 负责丢弃竞态中的旧响应。
    this.subscribeTabProjection()
    if (!tabProjectionHydrated) void this.hydrateTabProjection()
    this.initWorkspaceStartPage()
    this.initWorkspaceStartNavigation()
    if (this.confirmedHomeTab && (this.$route.meta as any)?.isFolderWindow !== true) {
      this.lastHomeRoute = { path: this.$route.path, query: { ...this.$route.query }, hash: this.$route.hash }
    }
    if (window.electronAPI?.onTabAction) {
      this._tabActionUnsubscribe = window.electronAPI.onTabAction((action) => this.handleWorkspaceTabAction(action))
    }

    // Phase 14: 分类注册表 overlay（失败自动回退 pageConfig，不阻断启动）
    try { this.initCategoryRegistryOverlay() } catch (_) { /* 回退 pageConfig */ }
    // 监听应用整体缩放变化（菜单/快捷键），显示”缩放至 XX%”提示
    if (window.electronAPI && typeof window.electronAPI.onAppZoomChanged === 'function') {
      this.removeAppZoomChanged = window.electronAPI.onAppZoomChanged((data) => {
        const zoomLevel = data && typeof data.zoomLevel === 'number' ? data.zoomLevel : 0
        const percent = Math.round(Math.pow(1.2, zoomLevel) * 100)
        this.appZoomHintPercent = percent
        this.appZoomHintVisible = true
        if (this.appZoomHintTimer) clearTimeout(this.appZoomHintTimer)
        this.appZoomHintTimer = window.setTimeout(() => {
          this.appZoomHintVisible = false
          this.appZoomHintTimer = null
        }, 1500)
      })
    }

    // 读取版本号
    try {
      const packageJson = await import('../package.json')
      if (!this.rendererMounted) return
      this.version = packageJson.version || '0.0.0'
    } catch (error) {
      if (!this.rendererMounted) return
      console.warn('无法读取版本号:', error)
      this.version = '0.0.0'
    }

    // 首先初始化存档系统
    try {
      console.log('正在初始化存档系统...')
      const initSuccess = await saveManager.initialize()
      if (!this.rendererMounted) return
      if (initSuccess) {
        console.log('✅ 存档系统初始化成功')
      } else {
        console.warn('⚠️ 存档系统初始化失败，但应用将继续运行')
      }
    } catch (error) {
      console.error('存档系统初始化出错:', error)
    }
    if (!this.rendererMounted) return
    this.isInitialized = true

    // 初始化自定义页面管理器
    // ✨ 新版：使用 PageConfigManager（异步操作，需要 await）
    try {
      await this.reloadCustomPages()
      if (!this.rendererMounted) return
      console.log('✅ 页面配置加载成功:', this.pages.length, '个页面')
      console.log('📄 页面列表:', this.pages.map(p => `${p.name}(${p.id})`).join(', '))
    } catch (error) {
      console.error('❌ 页面配置加载失败:', error)
    }
    if (!this.rendererMounted) return

    // 加载并恢复最后访问页面（读取/校验/导航/失败回退的唯一实现位于 useNavigation.restoreLastView）
    const lastView = await this.navigation.restoreLastView()
    if (!this.rendererMounted) return
    console.log('🎯 已设置当前页面为:', lastView)

    // 监听路由变化（插件视图关闭、导航状态持久化；筛选器由 GenericResourceView 本地持有）
    this.$watch(
      () => this.$route,
      (route) => {
        // Phase 11: folder-window 路由不触发主窗口路由行为
        if ((route.meta as any)?.isFolderWindow) return
        if (route.name) {
          // 路由变化时关闭插件视图
          if (this.pluginView.visible) {
            this.closePluginView()
          }
          
          // 保存当前页面（folder window / 无名路由排除的唯一实现位于 useNavigation.persistCurrentView）
          if (this.confirmedHomeTab) this.navigation.persistCurrentView()
        }
      },
      { immediate: true }
    )

    // Round 23A-17：通知/Alert/Confirm 服务单例绑定已迁入 GlobalDialogHost（宿主挂载时执行）。
    // App.vue 不再通过 $refs 初始化这些服务单例；notificationService 仅保留 folder-window 通知转发。

    // 外观初始化会广播背景状态，先注册主窗口的接收端。
    this.subscribeBackgroundChanges()
    // 第21阶段 Round 1：唯一 appearance 初始化入口（App 不再独立读取旧 theme/background）
    // loadSettings → migrate → normalize(known) → 投影 → 应用 → 必要时保存一次
    try {
      const appearanceResult = await appearanceManager.init()
      if (!this.rendererMounted) return
      const settings = appearanceResult.settings || {}

      // 加载个性化设置（非 appearance 字段，仅文案）
      if (settings.customAppTitle) {
        this.customAppTitle = settings.customAppTitle
      }
      if (settings.customAppSubtitle) {
        this.customAppSubtitle = settings.customAppSubtitle
      }
      // 背景显示由 init 广播的 background-image-changed 兼容事件驱动
      // （user 路径 / none、theme 空路径清理），不再由本组件直接读取旧 backgroundImagePath。
    } catch (error) {
      console.warn('初始化外观失败，使用默认主题:', error)
      // appearanceManager.init 内部已回退 auto（不丢失原设置）
    }

    if (!this.rendererMounted) return
    await this.checkFirstLoginAchievement()
    if (!this.rendererMounted) return

    // 在应用空闲时预热各资源页面
    this.prefetchResourceViews()
    
    // 开始应用使用时长跟踪（唯一实现位于 useAppUsageTracking）
    await this.usageTracking.start()
    if (!this.rendererMounted) return
    
    // 加载安全键设置
    await this.loadSafetyKeySettings()
    if (!this.rendererMounted) return
    
    // 加载自动备份设置（唯一实现位于 useBackgroundTasks；register 只注册一次设置变更监听）
    this.backgroundTasks.register()
    await this.backgroundTasks.loadAutoBackupSettings()
    if (!this.rendererMounted) return
    
    // 初始化插件系统
    try {
      console.log('正在初始化插件系统...')
      await pluginManager.scanPlugins()
      if (!this.rendererMounted) return
      await pluginManager.loadEnabledPlugins()
      if (!this.rendererMounted) return
      console.log('✅ 插件系统初始化完成')
      
      // 更新插件导航项
      this.updatePluginNavigationItems()
    } catch (error) {
      console.error('插件系统初始化失败:', error)
    }
    if (!this.rendererMounted) return
    
    // 监听插件导航项更新事件
    this.handlePluginNavigationUpdate = () => {
      this.updatePluginNavigationItems()
    }
    window.addEventListener('plugin-navigation-updated', this.handlePluginNavigationUpdate)
    
    // 监听插件自定义视图显示事件（稳定实例字段引用，卸载时对称移除）
    this._pluginShowCustomViewHandler = (event: CustomEvent) => {
      const { title, content, onMount } = event.detail
      this.showPluginView({ title, content, onMount })
    }
    window.addEventListener('plugin-show-custom-view', this._pluginShowCustomViewHandler as EventListener)
    
    this.rendererEventUnsubscribers.push(onRendererEvent('custom-app-title-changed', ({ title }) => {
      this.customAppTitle = title || ''
    }))
    
    this.rendererEventUnsubscribers.push(onRendererEvent('custom-app-subtitle-changed', ({ subtitle }) => {
      this.customAppSubtitle = subtitle || ''
    }))
    
    // 第21阶段 Round 3：首页批量导入快捷入口 → 转调 GlobalBatchImportHost.openBatchImport()。
    // home-open-batch-import 监听所有权（ACCEPT-040 锁定）仍保留在 App.vue，只做一行动作转发；
    // 目标页构造/buildBatchImportTargetPages 已迁入宿主。
    this.rendererEventUnsubscribers.push(onRendererEvent('home-open-batch-import', () => {
      this.openSidebarBatchImport()
    }))
    this.rendererEventUnsubscribers.push(onRendererEvent('collections-open-smart-package-import', () => {
      this.openCollectionsSmartPackageImport()
    }))

    this.rendererEventUnsubscribers.push(onRendererEvent('safety-key-changed', ({ enabled, url }) => {
      this.safetyKeyEnabled = enabled
      this.safetyKeyUrl = url || ''
    }))
    
    // 监听页面管理变更，刷新导航。
    this.rendererEventUnsubscribers.push(onRendererEvent('custom-pages-updated', () => {
      this.reloadCustomPages()
    }))
    
    // 监听安全键触发事件（来自主进程；保存真实 preload 返回的退订函数，卸载时精确退订）
    if (window.electronAPI && window.electronAPI.onSafetyKeyTriggered) {
      this._safetyKeyTriggeredUnsubscribe = window.electronAPI.onSafetyKeyTriggered(() => {
        console.log('收到安全键触发事件（来自主进程）')
        // 主进程已经处理了最小化和打开网页，这里可以添加额外的UI反馈
      })
    }
    
    // 所有初始化完成，隐藏加载提示
    this.isLoading = false
    console.log('✅ 应用初始化完成')
    // 根据存档 hasShowUpdateDialog 决定是否显示版本更新弹窗
    try {
      const settings = await saveManager.loadSettings()
      if (this.rendererMounted && settings && settings.hasShowUpdateDialog !== true) {
        this.$nextTick(() => {
          if (this.rendererMounted) this.showVersionModal = true
        })
      }
    } catch (e) {
      // 读取失败时默认显示一次
      this.$nextTick(() => {
        if (this.rendererMounted) this.showVersionModal = true
      })
    }
    // this.showVersionModal = true
  },
  beforeUnmount() {
    this.pluginViewMountDisposed = true
    this.pluginViewMountGeneration += 1
    this.pluginViewMountOwner = null
    this.rendererMounted = false
    this.rendererEventUnsubscribers.splice(0).forEach((unsubscribe) => {
      try { unsubscribe() } catch (_) {}
    })
    this._gameRunningStore?.disconnect(this)
    this._gameRunningStore = null
    this._exitNavigationGuard?.()
    // GlobalBatchImportHost owns coordinator.close() on unmount; App only drops its source marker.
    this.workspaceStartImportOwner = null
    this.unsubscribeTabProjection()
    this.tabCreatePending = false
    if (this._tabActionUnsubscribe) {
      this._tabActionUnsubscribe()
      this._tabActionUnsubscribe = null
    }
    if (this._sidebarEscapeHandler) {
      document.removeEventListener('keydown', this._sidebarEscapeHandler)
      this._sidebarEscapeHandler = null
    }
    this.teardownNavigationOverlayFocus()
    // Round 22C3：卸载时清理左侧导航栏拖拽监听器与 body 样式（幂等；拖拽未结束也清理）
    this.shell.dispose()
    this.navigation.dispose()
    // Round 22C4：卸载时清理自动备份定时器与设置变更监听（幂等）
    this.backgroundTasks.dispose()
    // 第21阶段 Round 1：释放 appearance 监听（matchMedia 移除，防泄漏）
    try { appearanceManager.dispose() } catch (_) {}
    this._categoryRegistryOverlayAlive = false
    this._categoryRegistryOverlayGeneration += 1
    this._categoryRegistryReloadGeneration += 1
    if (this.registryReloadTimer !== null) {
      clearTimeout(this.registryReloadTimer)
      this.registryReloadTimer = null
    }
    if (this.unsubCategoriesChanged) {
      try { this.unsubCategoriesChanged() } catch (_) {}
      this.unsubCategoriesChanged = null
    }
    if (this.workspaceStartNavigationOwner) {
      this.workspaceStartNavigationOwner.dispose()
      this.workspaceStartNavigationOwner = null
    }
    if (this.workspaceStartPageOwner) {
      this.workspaceStartPageOwner.dispose()
      this.workspaceStartPageOwner = null
    }
    // Phase 11: folder-window shell — only cleanup renderer-side services
    if (this.isFolderWindow) {
      // Round 23A-17：插盘对话框退订已迁入 GlobalDialogHost 卸载生命周期（宿主挂载时对称清理）
      return
    }
    // Round 23A-17：插盘对话框退订已迁入 GlobalDialogHost 卸载生命周期
    // Phase 14: 注册表 overlay 清理
    // 停止应用使用时长跟踪（唯一实现位于 useAppUsageTracking；pending start 成功后自动串联 end）
    this.usageTracking.dispose()
    
    // 移除插件导航项更新事件监听
    if (this.handlePluginNavigationUpdate) {
      window.removeEventListener('plugin-navigation-updated', this.handlePluginNavigationUpdate)
    }
    // 第23阶段 B2：公开插件 DOM 监听与 IPC 退订保持稳定引用。
    if (this._pluginShowCustomViewHandler) {
      window.removeEventListener('plugin-show-custom-view', this._pluginShowCustomViewHandler as EventListener)
      this._pluginShowCustomViewHandler = null
    }
    // 安全键触发事件：调用真实 preload 返回的退订函数（精确 removeListener，恰一次）
    if (this._safetyKeyTriggeredUnsubscribe) {
      this._safetyKeyTriggeredUnsubscribe()
      this._safetyKeyTriggeredUnsubscribe = null
    }
    // Round 23A-17：批量导入 ESC 监听移除、phase watcher 停止、焦点清理与 coordinator.close()
    // 全部迁入 GlobalBatchImportHost 卸载生命周期。App.vue 不再持有第二份清理逻辑。

    // 关闭插件视图
    this.closePluginView()
    
    // 禁用安全键（清理全局快捷键）
    if (window.electronAPI && window.electronAPI.setSafetyKey) {
      // 使用 Promise 而不是 await，因为 beforeUnmount 不能是 async
      window.electronAPI.setSafetyKey(false, '').catch((error) => {
        console.error('禁用安全键失败:', error)
      })
    }

    // 移除应用缩放变化监听
    if (this.removeAppZoomChanged && typeof this.removeAppZoomChanged === 'function') {
      this.removeAppZoomChanged()
      this.removeAppZoomChanged = null
    }
    if (this.appZoomHintTimer) {
      clearTimeout(this.appZoomHintTimer)
      this.appZoomHintTimer = null
    }
  }
}
</script>

<style scoped>
/* Reserve the edge dock only when the entire navigation is absent and compact audio exists. */
.grm-desktop-frame__main-surface:has(> .audio-player-engine[data-edge-dock="true"]) { padding-inline-start: 56px; }
.leftbar-audio-fallback { position: fixed; left: 8px; bottom: 12px; z-index: 19; }

.workspace-start-navigation__feedback,
.workspace-start-navigation__business-bar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 12px;
  min-height: 40px;
  padding: 4px 14px;
  color: var(--text-secondary);
}

.workspace-start-navigation__start-content,
.workspace-start-navigation__route {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.workspace-start-navigation__message {
  margin: 0;
  line-height: 1.4;
}

.workspace-start-navigation__back {
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
}

.workspace-start-navigation__back:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* Zoom feedback uses the same surface and ink roles as the desktop chrome. */
.app-zoom-hint {
  position: fixed;
  inset-block-start: var(--spacing-lg);
  inset-inline-end: var(--spacing-lg);
  z-index: 10000;
  box-sizing: border-box;
  max-inline-size: calc(100vw - 2 * var(--spacing-lg));
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-inline-start: var(--spacing-xs) solid var(--color-primary);
  border-radius: var(--radius-lg);
  background: var(--bg-popover);
  color: var(--text-primary);
  box-shadow: var(--shadow-md);
  font-family: var(--font-family-base);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
  pointer-events: none;
}

/* DesktopFrame 是 App 的真实工作区根：grid 负责导航轨道，主内容不再依赖 margin-left。 */
.grm-desktop-frame-host {
  flex: 1 1 auto;
  height: 100vh;
  min-height: 100vh;
}

.grm-desktop-frame-host :deep(.grm-desktop-frame__main) {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.grm-desktop-frame__header-content {
  position: relative;
  display: flex;
  align-items: center;
  min-height: 48px;
  padding: 4px 16px;
  background: var(--bg-secondary);
}

.grm-desktop-frame__page-header {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  background: transparent;
}

.grm-desktop-frame__page-header h2 {
  margin: 0 0 4px;
  color: var(--text-primary);
  font-size: var(--font-size-2xl);
  font-weight: var(--font-weight-bold);
  line-height: var(--line-height-tight);
  letter-spacing: var(--letter-spacing-title);
}

.grm-desktop-frame__page-header p {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.grm-desktop-navigation-toggle {
  position: relative;
  z-index: 2;
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: 0 0 44px;
  padding: 0;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  background: color-mix(in srgb, var(--bg-card) 86%, transparent);
  color: var(--text-primary);
  box-shadow: var(--shadow-sm, 0 6px 18px rgba(15, 23, 42, 0.12));
  cursor: pointer;
  transition: background-color 0.16s ease, transform 0.16s ease;
}

.grm-desktop-navigation-toggle:hover {
  background: var(--bg-card);
}

.grm-desktop-navigation-toggle:active {
  transform: scale(0.96);
}

.grm-desktop-navigation-toggle:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 3px;
}

.grm-desktop-navigation-resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 3;
  width: 8px;
  transform: translateX(-4px);
  cursor: col-resize;
  background: transparent;
}

.grm-desktop-navigation-resizer:hover {
  background: color-mix(in srgb, var(--color-primary, #0ea5e9) 32%, transparent);
}

.grm-desktop-navigation-backdrop {
  position: absolute;
  inset: 0;
  cursor: default;
}

.grm-desktop-frame__main-surface {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.grm-desktop-frame__content-body {
  display: flex;
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
  padding: 0 2px 0 0;
  background: var(--bg-primary);
  overflow: hidden;
}

.grm-desktop-frame__content-body.with-filter {
  display: flex;
}

.grm-desktop-frame__page-content {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  position: relative;
  background: var(--bg-page);
}

.grm-desktop-frame__page-content--has-background::before {
  content: '';
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-image: var(--bg-image-url);
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  background-attachment: fixed;
  z-index: 0;
  opacity: 0.3;
  mix-blend-mode: multiply;/* 混合模式：乘法，使背景图片更暗 */
  pointer-events: none;
}

.grm-desktop-frame__page-content--has-background > * {
  position: relative;
  z-index: 1;
}
/* The title stays visible while plugin HTML owns the bounded content row. */
.plugin-view-container {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  flex: 1 1 auto;
  min-inline-size: 0;
  min-block-size: 0;
  overflow: hidden;
  background: var(--bg-page);
  color: var(--text-primary);
}

.plugin-view-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--spacing-lg);
  padding: var(--spacing-md) var(--spacing-lg);
  border-block-end: 1px solid var(--border-color);
  background: var(--bg-card);
}

.plugin-view-header > h3 {
  min-inline-size: 0;
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-2xl);
  font-weight: var(--font-weight-bold);
  line-height: var(--line-height-tight);
  letter-spacing: var(--letter-spacing-title);
  overflow-wrap: anywhere;
}

.plugin-view-close {
  display: inline-grid;
  place-items: center;
  min-inline-size: var(--control-min-block-size);
  min-block-size: var(--control-min-block-size);
  padding: var(--spacing-xs);
  border: 1px solid var(--action-secondary-border);
  border-radius: var(--radius-md);
  background: var(--action-secondary-bg);
  color: var(--action-secondary-fg);
  font: inherit;
  cursor: pointer;
}

.plugin-view-close:hover {
  border-color: var(--color-primary);
  background: var(--action-secondary-hover);
}

.plugin-view-close:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.plugin-view-body {
  min-inline-size: 0;
  min-block-size: 0;
  padding: var(--spacing-lg);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  container-type: inline-size;
}

</style>
