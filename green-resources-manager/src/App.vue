<template>
  <div id="app">
    <!-- 应用缩放提示（菜单/快捷键改变整体缩放时显示） -->
    <div v-if="appZoomHintVisible" class="app-zoom-hint" role="status" aria-live="polite">
      {{ $t('app.zoomTo') }} {{ appZoomHintPercent }}%
    </div>

    <!-- 加载中提示（Round 23A-17：启动遮罩组件化到 AppBootOverlay，时序/视觉逐项保持） -->
    <AppBootOverlay :visible="isLoading" />

    <!-- 标签栏 - 始终显示，覆盖在侧边栏上方，文件夹窗口不显示 -->
    <TabBar v-if="!isFolderWindow" @tabs-changed="onTabsChanged" v-show="!isLoading" />

    <button
      v-if="!isFolderWindow && activeTabIsHome"
      v-show="!isLoading"
      class="app-sidebar-toggle"
      type="button"
      :class="{ 'app-sidebar-toggle--open': shell.state.sidebarVisible }"
      :style="sidebarToggleStyle"
      :aria-expanded="shell.state.sidebarVisible"
      aria-controls="app-primary-navigation"
      :aria-label="shell.state.sidebarVisible ? $t('nav.collapseNavigation') : $t('nav.showNavigation')"
      @click="shell.toggleSidebar()"
    >
      <AdaptiveThemeIcon
        :name="shell.state.sidebarVisible ? 'panel-left-close' : 'panel-left-open'"
        :theme-id="themePackId"
        size="20"
        decorative
      />
    </button>

    <!-- 左侧导航栏 - 只在活动标签页是主页时显示（Round 23A-16：导航子树组件化到 AppSidebar） -->
    <!-- App.vue 不再渲染整段导航项 v-for/v-if 模板；只提供真实数据与显示状态，并转发用户操作。
         AppSidebar 内部组合 AppBrandMark / AppNavMenu / AppUserSummaryCard，不上抛业务判断。 -->
    <AppSidebar
      v-if="!isFolderWindow"
      :visible="!isLoading && activeTabIsHome && shell.state.sidebarVisible"
      :nav-groups="navGroups"
      :plugin-navigation-items="pluginNavigationItems"
      :footer-nav-items="footerNavItems"
      :home-menu-expanded="isHomeMenuExpanded"
      :theme-id="themePackId"
      :logo-icon="logoIcon"
      :app-title="customAppTitle || $t('app.appTitle')"
      :app-subtitle="customAppSubtitle || $t('app.appSubtitle')"
      :version="version"
      :sidebar-style="sidebarStyle"
      :narrow="shell.isSidebarNarrow()"
      @navigate="navigateTo"
      @child-navigate="onSidebarChildNavigate"
      @toggle-home-menu="toggleHomeMenu"
      @plugin-navigate="handlePluginNavigation"
      @batch-import="openSidebarBatchImport"
      @logo-click="onLogoClick"
      @logo-error="onLogoError"
    />

    <!-- 侧边栏拖拽条 - 只在显示侧边栏时出现 -->
    <div
      v-if="!isFolderWindow"
      v-show="!isLoading && activeTabIsHome && shell.state.sidebarVisible"
      class="sidebar-resizer"
      :style="{ left: shell.state.sidebarWidth + 'px' }"
      @mousedown.prevent="shell.startSidebarResize"
    />

    <!-- 主内容区域（tabindex=-1：作为批量导入弹窗关闭后原入口失效时的安全焦点回退区） -->
    <main class="main-content" tabindex="-1" :class="{ 'with-tabs': hasTabs && !activeTabIsHome }" :style="mainContentStyle" v-show="!isLoading">

      <!-- 主页内容 - 只在活动标签页是主页时显示 -->
      <template v-if="activeTabIsHome">
        <!-- 标题和简介（Round 4A 视觉修复：home/search 由页面组件自渲染 AppPageHeader，此处不再重复） -->
        <header v-if="!currentViewOwnsHeader" class="content-header">
          <h2>{{ getCurrentViewTitle() }}</h2>
          <p>{{ getCurrentViewDescription() }}</p>
        </header>

        <div class="content-body">
          <!-- Round 4C：筛选器侧边栏已内迁至 GenericResourceView 的个人媒体库左辅助区，
               此处不再由 App.vue 渲染，避免双筛选栏。 -->

          <!-- 页面内容区域 -->
          <div class="page-content" :class="{ 'has-background': backgroundImageUrl }" :style="pageContentStyle">
          <!-- 插件视图 -->
          <div v-if="pluginView.visible" class="plugin-view-container">
            <div class="plugin-view-header">
              <h3>{{ pluginView.title }}</h3>
              <button class="plugin-view-close" @click="closePluginView" aria-label="close"><AppIcon name="close" decorative size="14" /></button>
            </div>
            <div class="plugin-view-body" ref="pluginViewBody" v-html="pluginView.content"></div>
          </div>
          <!-- 正常路由视图 -->
          <router-view 
            v-else
            ref="routerView"
            @navigate="navigateTo"
            @theme-changed="onThemeChanged"
          />
          </div>
        </div>
      </template>
      
      <!-- 全局音频播放器 -->
      <GlobalAudioPlayer @audio-started="onAudioStarted" @playlist-ended="onPlaylistEnded" />
    </main>

    <!-- Round 23A-17：全局对话框宿主组件化（通知/警告/确认/插盘/版本弹窗）。
         显示、关闭与事件转发由 GlobalDialogHost 承接；showVersionModal 状态源与服务单例语义不改变。 -->
    <GlobalDialogHost
      :show-version-modal="showVersionModal"
      :is-folder-window="isFolderWindow"
      @close-version-modal="onVersionModalClose"
      @rebind-requested="onRebindRequested"
      ref="globalDialogHost"
    />

    <!-- Round 23A-17：全局批量导入宿主组件化（目标分类选择遮罩 + 共享 BatchImportDialog）。
         buildBatchImportTargetPages / onTargetPageSelected / onSharedBatchImportConfirm /
         焦点治理 / phase watcher / ESC 治理全部迁入 GlobalBatchImportHost.vue。
         批量导入仍是独立、居中的覆盖层流程，不塞入右侧详情栏，也不变成普通页面。 -->
    <GlobalBatchImportHost
      :pages="pages"
      :registry-categories="registryCategories"
      :navigate-to="navigateTo"
      ref="globalBatchImportHost"
    />
  </div>
</template>

<script lang="ts">
import GlobalAudioPlayer from './components/GlobalAudioPlayer.vue'
import TabBar from './components/TabBar.vue'
import AppIcon from './components/common/AppIcon.vue'
import AdaptiveThemeIcon from './components/theme-icons/AdaptiveThemeIcon.vue'
import AppSidebar from './components/app-shell/AppSidebar.vue'
import GlobalDialogHost from './components/app-shell/GlobalDialogHost.vue'
import GlobalBatchImportHost from './components/app-shell/GlobalBatchImportHost.vue'
import AppBootOverlay from './components/app-shell/AppBootOverlay.vue'
import type { SidebarNavChild } from './components/app-shell/types'
import { resolveIconKey } from './utils/iconRegistry'
import { themePackForAppearance, resolveThemeAppMark, themeAssetToUrl } from './utils/themeRuntime'
import { useBatchImportCoordinator } from './composables/useBatchImportCoordinator'
import { useNavigation } from './composables/useNavigation'
import { useAppShell } from './composables/useAppShell'
import { useBackgroundTasks } from './composables/useBackgroundTasks'
import { useAppUsageTracking } from './composables/useAppUsageTracking'
import { updateDynamicRoutes } from './router/index'


import notificationService from './utils/NotificationService.ts'
import appearanceManager from './composables/useAppearance.ts'

import saveManager from './utils/SaveManager.ts'
import { handleRebindRequested } from './utils/rebindStorageHandler'
// ✨ 使用新的配置管理器（基于配置文件，无需存档）
import pageConfigManager from './utils/PageConfigManager.ts'
import { decorateResourcePages, visibleCustomCategories, loadRegistryCategories, subscribeCategoriesChanged } from './composables/useCategoryRegistryOverlay'
import pluginManager from './utils/PluginManager.ts'
import pluginNavigationManager from './utils/PluginNavigationManager.ts'
import { unlockAchievement } from './utils/achievementUtils'


// Round 23A-17：宿主组件公开方法的明确本地契约（供 App.vue 静态调用，无需 any/unknown 逃逸）。
interface GlobalBatchImportHostApi {
  openBatchImport(): void
}
interface GlobalDialogHostApi {
  handleRebindComplete(opId: string, binding: unknown): void
}

export default {
  name: 'App',
  components: {
    GlobalAudioPlayer,
    TabBar,
    AppIcon,
    AdaptiveThemeIcon,
    AppSidebar,
    GlobalDialogHost,
    GlobalBatchImportHost,
    AppBootOverlay
  },
  data() {
    return {
      theme: 'light',
      version: '0.0.0',
      isLoading: true, // 应用加载状态
      showVersionModal: false, // 启动时版本更新弹窗（状态源保留在 App，宿主只负责显示/关闭转发）
      isInitialized: false, // 存档系统是否已初始化
      isLogoClicked: false, // logo 是否被点击过
      themeAppMarkFailed: false, // 主题 App mark 加载失败（回退既有产品标识）
      // 文件丢失检测控制
      hasCheckedFileLoss: false, // 是否已经检测过文件丢失（应用启动时检测一次）
      // WinRAR 检测相关
      winRARInstalled: false,
      winRARPath: null as string | null,
      winRARExecutable: null as string | null,
      // 安全键相关
      safetyKeyEnabled: false,
      safetyKeyUrl: '',
      // 应用缩放提示（菜单放大/缩小/实际大小时顶部中央短暂显示）
      appZoomHintVisible: false,
      appZoomHintPercent: 100,
      appZoomHintTimer: null,
      removeAppZoomChanged: null,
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
      // 插件视图
      pluginView: {
        visible: false,
        title: '',
        content: '',
        onMount: null as ((container: HTMLElement) => void) | null
      },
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
        // 合集页面（暂时注释）
        collections: {
          name: '合集',
          icon: '',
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
      hasTabs: false, // 是否有标签页（不包括主页标签）
      activeTabIsHome: true, // 当前活动标签页是否是主页
      // Phase 14: 分类注册表 overlay（null = 未加载/失败，回退 pageConfig 原样）
      registryCategories: null as any,
      unsubCategoriesChanged: null as (() => void) | null,
      registryReloadTimer: null as ReturnType<typeof setTimeout> | null,
      // 第21阶段 Round 3：唯一批量导入协调器（侧边栏/首页/资源页三入口复用）
      batchImportCoordinator: useBatchImportCoordinator(),
      // 稳定引用的事件处理器（用于 removeEventListener）
      _homeOpenBatchImportHandler: null as ((() => void) | null),
      _appearanceChangedHandler: null as (((event: CustomEvent) => void) | null),
      // 第23阶段 B2：窗口级 IPC/事件监听稳定引用（用于卸载时精确对称清理）
      _pluginShowCustomViewHandler: null as ((event: CustomEvent) => void) | null,
      _customAppTitleChangedHandler: null as ((event: CustomEvent) => void) | null,
      _customAppSubtitleChangedHandler: null as ((event: CustomEvent) => void) | null,
      _backgroundImageChangedHandler: null as ((event: CustomEvent) => void) | null,
      _safetyKeyChangedHandler: null as ((event: CustomEvent) => void) | null,
      _customPagesUpdatedHandler: null as (() => void) | null,
      _safetyKeyTriggeredUnsubscribe: null as (() => void) | null
    }
  },
  computed: {
    isFolderWindow(): boolean {
      return (this.$route.meta as any)?.isFolderWindow === true
    },
    // Round 22C3：派生样式唯一实现位于 useAppShell；此处仅薄适配（不复制状态/规则）
    sidebarStyle(): Record<string, string> {
      return this.shell.sidebarStyle({ isLoading: this.isLoading, activeTabIsHome: this.activeTabIsHome })
    },
    sidebarToggleStyle(): Record<string, string> {
      return this.shell.sidebarToggleStyle()
    },
    themePackId() {
      return themePackForAppearance(this.theme)
    },
    // Round 22C3：mainContentStyle 唯一实现位于 useAppShell；此处仅薄适配
    mainContentStyle(): Record<string, string> {
      return this.shell.mainContentStyle(this.activeTabIsHome)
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
    // App.vue 不再渲染全局 content-header，避免双页头。
    // 其余尚未迁移页面（messages/help/changelog/users/...）继续由 App.vue 的全局 content-header 提供标题。
    // 只对精确命中的已迁移页面返回 true，不做模糊字符串匹配；动态资源页经 currentPageConfig 命中。
    currentViewOwnsHeader(): boolean {
      const name = this.$route.name
      return (
        name === 'home' ||
        name === 'search' ||
        name === 'favorites' ||
        name === 'category-center' ||
        name === 'recent' ||
        name === 'database' ||
        name === 'resource-view' ||
        name === 'category-detail' ||
        // Round 4C：设置页 + 动态资源页（route meta 带 pageConfig）
        name === 'settings' ||
        !!this.currentPageConfig
      )
    },
    // 主导航页面ID列表（一级菜单）
    mainNavViewIds() {
      // Round 5B-Fix 3：移除已删除的独立刮削库入口
      return ['home', 'search', 'database', 'resource-view']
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
        { id: 'category-center', label: t('views.category-center.name'), icon: resolveIconKey(vc['category-center']?.icon || ''), isActive: route.name === 'category-center' },
        { id: 'resource-view', label: t('views.resource-view.name'), icon: resolveIconKey(vc['resource-view']?.icon || ''), isActive: route.name === 'resource-view' },
        { id: 'recent', label: t('views.recent.name'), icon: resolveIconKey(vc.recent?.icon || ''), isActive: route.name === 'recent' },
        { id: 'database', label: t('views.database.name'), icon: resolveIconKey(vc.database?.icon || ''), isActive: route.name === 'database' }
      ]
      groups.push({ key: 'management', title: t('nav.sections.management'), items: managementItems })

      // 分组 C：系统
      const systemItems: any[] = [
        { id: 'messages', label: t('views.messages.name'), icon: resolveIconKey(vc.messages?.icon || ''), isActive: route.name === 'messages' },
        { id: 'help', label: t('views.help.name'), icon: resolveIconKey(vc.help?.icon || ''), isActive: route.name === 'help' },
        { id: 'changelog', label: t('views.changelog.name'), icon: resolveIconKey(vc.changelog?.icon || ''), isActive: route.name === 'changelog' }
      ]
      groups.push({ key: 'system', title: t('nav.sections.system'), items: systemItems })

      return groups
    },
    // Round 5B：当前主题包可信 App mark URL（经冻结索引 + 白名单解析，失败 → ''）
    themeAppMarkUrl(): string {
      if (this.themeAppMarkFailed) return ''
      const path = resolveThemeAppMark(this.theme)
      if (!path) return ''
      return themeAssetToUrl(path) || ''
    },
    // 产品标识：优先当前主题 App mark；解析失败/加载失败回退既有品牌标识
    logoIcon() {
      if (this.isLogoClicked) return './hide-icon.png'
      return this.themeAppMarkUrl || './butter-icon.png'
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
  methods: {
    // Round 23A-17：宿主组件 ref 的明确本地契约（静态可检查，不使用类型逃逸）。
    // GlobalBatchImportHost / GlobalDialogHost 通过 defineExpose 公开方法。
    globalBatchImportHostRef(): GlobalBatchImportHostApi | undefined {
      return this.$refs.globalBatchImportHost as GlobalBatchImportHostApi | undefined
    },
    globalDialogHostRef(): GlobalDialogHostApi | undefined {
      return this.$refs.globalDialogHost as GlobalDialogHostApi | undefined
    },
    // Round 5B：主题 App mark 资源加载失败 → 标记回退既有产品标识（不隐藏应用名称/导航）
    onLogoError() {
      if (this.themeAppMarkUrl) {
        this.themeAppMarkFailed = true
      }
    },
    // 点击 logo 的处理方法
    onLogoClick() {
      // 播放解锁音效
      this.playUnlockSound()
      // 切换图标
      this.isLogoClicked = true



      unlockAchievement('serect_click')
    },
    // 播放解锁音效
    playUnlockSound() {
      try {
        const audio = new Audio('./unlock.mp3')
        audio.play().catch(error => {
          console.warn('播放解锁音效失败:', error)
        })
      } catch (error) {
        console.warn('创建音频对象失败:', error)
      }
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
    
    // 打印磁盘信息（后台异步执行，不阻塞）
    async printDiskInfo() {
      try {
        // 延迟执行，确保应用已经启动完成
        await new Promise(resolve => setTimeout(resolve, 1000))
        
        const drives = ['C:', 'D:', 'E:', 'F:', 'G:']
        
        console.log('=== 开始获取磁盘信息（后台执行） ===')
        
        // 并行获取所有磁盘信息，提高速度
        const diskInfoPromises = drives.map(async (drive) => {
          try {
            if (window.electronAPI && window.electronAPI.getDiskTypeByPath) {
              // 确保路径格式正确（盘符后面加反斜杠）
              const drivePath = drive.endsWith(':') ? drive + '\\' : drive + ':\\'
              const result = await window.electronAPI.getDiskTypeByPath(drivePath)
              
              if (result.success) {
                console.log(`\n📀 ${drive} 盘信息:`)
                console.log(`  磁盘名称: ${result.friendlyName}`)
                console.log(`  磁盘类型: ${result.mediaType}`) // SSD 或 HDD
                console.log(`  设备ID: ${result.deviceId}`)
                console.log(`  磁盘大小: ${result.sizeGB} GB`)
                console.log(`  总线类型: ${result.busType}`)
              } else {
                console.log(`\n❌ ${drive} 盘: 无法获取信息 - ${result.error}`)
              }
            }
          } catch (error) {
            console.error(`获取 ${drive} 盘信息时出错:`, error)
          }
        })
        
        // 等待所有磁盘信息获取完成（但不阻塞主流程）
        await Promise.allSettled(diskInfoPromises)
        
        console.log('\n=== 磁盘信息获取完成 ===\n')
      } catch (error) {
        console.error('获取磁盘信息时出错:', error)
      }
    },

    // 预热资源页面
    prefetchResourceViews() {
      const run = () => {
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
        this.pages = await pageConfigManager.getPages()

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

        // 当前页面如果变为隐藏/已删除（仅资源视图会有 pageConfig）则回退
        const currentRouteName = this.$route.name as string
        if (this.mainNavViewIds.includes(currentRouteName) && currentRouteName !== 'home' && !this.currentPageConfig) {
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
      return this.navigation.navigateToCustomCategory(categoryId)
    },
    // Phase 14: 加载注册表 overlay 并订阅广播（300ms 防抖）
    async initCategoryRegistryOverlay() {
      this.registryCategories = await loadRegistryCategories()
      this.unsubCategoriesChanged = subscribeCategoriesChanged(() => {
        if (this.registryReloadTimer) clearTimeout(this.registryReloadTimer)
        this.registryReloadTimer = setTimeout(async () => {
          this.registryReloadTimer = null
          this.registryCategories = await loadRegistryCategories()
        }, 300)
      })
    },
    // 导航唯一实现位于 useNavigation；此处仅保留薄适配供模板/coordinator 调用
    navigateTo(viewId: string) {
      return this.navigation.navigateTo(viewId)
    },
    // 处理插件导航项点击
    handlePluginNavigation(navItem: any) {
      try {
        if (navItem.onClick && typeof navItem.onClick === 'function') {
          navItem.onClick()
        }
      } catch (error) {
        console.error(`执行插件导航项 ${navItem.id} 的 onClick 失败:`, error)
      }
    },
    // 更新插件导航项列表
    updatePluginNavigationItems() {
      this.pluginNavigationItems = pluginNavigationManager.getNavigationItems()
    },
    // 显示插件视图
    showPluginView(config: { title: string; content: string; onMount?: (container: HTMLElement) => void }) {
      this.pluginView.visible = true
      this.pluginView.title = config.title
      this.pluginView.content = config.content
      this.pluginView.onMount = config.onMount || null
      
      // 在下一个tick执行onMount回调
      this.$nextTick(() => {
        const bodyElement = this.$refs.pluginViewBody as HTMLElement
        if (bodyElement && this.pluginView.onMount) {
          try {
            this.pluginView.onMount(bodyElement)
          } catch (error) {
            console.error('执行插件视图 onMount 回调失败:', error)
          }
        }
      })
    },
    // 关闭插件视图
    closePluginView() {
      this.pluginView.visible = false
      this.pluginView.title = ''
      this.pluginView.content = ''
      this.pluginView.onMount = null
    },
    // 关闭更新说明弹窗并写入 hasShowUpdateDialog
    async onVersionModalClose() {
      this.showVersionModal = false
      try {
        const settings = await saveManager.loadSettings()
        if (settings) {
          settings.hasShowUpdateDialog = true
          await saveManager.saveSettings(settings)
        }
      } catch (error) {
        console.warn('保存 hasShowUpdateDialog 失败:', error)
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
      this.globalBatchImportHostRef()?.openBatchImport()
    },
    // Round 23A-16：导航资源子菜单项点击（经 AppSidebar child-navigate 事件上抛）。
    // App.vue 是导航唯一实现者：调用生成子项时已在 navGroups 内构造的导航闭包
    //（资源页 navigateTo / 自定义分类 navigateToCustomCategory），不复制第二套分发逻辑。
    onSidebarChildNavigate(child: SidebarNavChild) {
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
      try {
        this.backgroundImagePath = imagePath
        // 使用 readFileAsDataUrl 或 getFileUrl 获取图片URL
        if (window.electronAPI && window.electronAPI.readFileAsDataUrl) {
          const dataUrl = await window.electronAPI.readFileAsDataUrl(imagePath)
          if (dataUrl) {
            this.backgroundImageUrl = dataUrl
            console.log('背景图片已应用:', imagePath)
            return
          }
        }
        // 降级到 getFileUrl
        if (window.electronAPI && window.electronAPI.getFileUrl) {
          const result = await window.electronAPI.getFileUrl(imagePath)
          if (result && result.success && result.url) {
            this.backgroundImageUrl = result.url
            console.log('背景图片已应用（通过getFileUrl）:', imagePath)
            return
          }
        }
        // 如果都失败了，尝试直接使用路径（可能不工作，但至少不会报错）
        console.warn('无法获取背景图片URL，尝试使用原始路径:', imagePath)
        this.backgroundImageUrl = imagePath
      } catch (error) {
        console.error('应用背景图片失败:', error)
        this.backgroundImageUrl = ''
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
      this.theme = theme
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
        if (entryKind === 'directory') return window.electronAPI.selectFolder()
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
    onTabsChanged(hasTabs, activeTabId) {
      // hasTabs 表示是否有非主页标签页
      // 如果只有主页标签页，hasTabs 应该是 false
      this.hasTabs = hasTabs
      // 检查活动标签页是否是主页
      this.checkActiveTabIsHome(activeTabId)
    },
    async checkActiveTabIsHome(activeTabId) {
      if (!window.electronAPI || !window.electronAPI.tabGetAll) {
        // 没有 Electron API 时，默认显示主页
        this.activeTabIsHome = true
        this.hasTabs = false
        return
      }
      
      try {
        const result = await window.electronAPI.tabGetAll()
        if (result.success) {
          const targetTabId = activeTabId || result.activeTabId
          const activeTab = result.tabs.find(t => t.id === targetTabId)
          const isHome = activeTab ? (activeTab.isHome || false) : (targetTabId === 'home-tab')
          console.log('检查活动标签页:', { targetTabId, activeTab, isHome, allTabs: result.tabs })
          this.activeTabIsHome = isHome
          // 更新 hasTabs：如果有非主页标签页，则为 true
          const nonHomeTabs = result.tabs.filter(t => !t.isHome)
          this.hasTabs = nonHomeTabs.length > 0
        } else {
          this.activeTabIsHome = true
          this.hasTabs = false
        }
      } catch (error) {
        console.error('检查活动标签页失败:', error)
        this.activeTabIsHome = true
        this.hasTabs = false
      }
    },
    
    // 加载安全键设置
    async loadSafetyKeySettings() {
      try {
        const settings = await saveManager.loadSettings()
        if (settings) {
          this.safetyKeyEnabled = settings.safetyKeyEnabled || false
          this.safetyKeyUrl = settings.safetyKeyUrl || ''
          this.setupSafetyKeyListener()
        }
      } catch (error) {
        console.warn('加载安全键设置失败:', error)
      }
    },
    
    // 检测 WinRAR 是否已安装
    async checkWinRARInstallation() {
      try {
        if (window.electronAPI && window.electronAPI.checkWinRARInstalled) {
          const result = await window.electronAPI.checkWinRARInstalled()
          
          if (result.success) {
            this.winRARInstalled = result.installed
            this.winRARPath = result.path || null
            this.winRARExecutable = result.executable || null
            
            if (result.installed) {
              console.log('✅ WinRAR 已安装:', result.path)
              console.log('   可执行文件:', result.executable)
            } else {
              console.log('❌ WinRAR 未安装')
            }
          } else {
            console.warn('检测 WinRAR 安装状态失败:', result.error)
            this.winRARInstalled = false
            this.winRARPath = null
            this.winRARExecutable = null
          }
        } else {
          console.warn('WinRAR 检测 API 不可用')
        }
      } catch (error) {
        console.error('检测 WinRAR 安装状态异常:', error)
        this.winRARInstalled = false
        this.winRARPath = null
        this.winRARExecutable = null
      }
    },
    
    // 设置安全键监听
    async setupSafetyKeyListener() {
      try {
        if (window.electronAPI && window.electronAPI.setSafetyKey) {
          const result = await window.electronAPI.setSafetyKey(this.safetyKeyEnabled, this.safetyKeyUrl)
          if (result.success) {
            console.log('✅ 安全键全局快捷键已', this.safetyKeyEnabled ? '启用' : '禁用', '(ESC)')
          } else {
            console.warn('设置安全键失败:', result.error)
          }
        }
      } catch (error) {
        console.error('设置安全键监听失败:', error)
      }
    }
  },
  created() {
    // Round 22C3：左侧导航栏布局状态域依赖注入（不复制 App 实例；唯一实现位于 useAppShell）。
    this.shell = useAppShell()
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
    // Keep themed navigation assets in sync with the appearance singleton.
    // Register before init(), because init() broadcasts the resolved theme immediately.
    this._appearanceChangedHandler = (event: CustomEvent) => {
      const themeId = event?.detail?.themeId
      if (typeof themeId === 'string') {
        // 主题切换后重置失败标志，允许新的主题 App mark 生效
        this.themeAppMarkFailed = false
        this.theme = themeId
      }
    }
    window.addEventListener('appearance-changed', this._appearanceChangedHandler as EventListener)

    // Phase 11: folder-window shell — skip main window initialization
    if (this.isFolderWindow) {
      // Round 23A-17：服务单例绑定与插盘对话框注册已迁入 GlobalDialogHost（宿主挂载时执行）；
      // folder window 仅保留 coordinator 全局通知（宿主不接管该通知通道）。
      this.batchImportCoordinator.setGlobalNotify({ toast: (type: string, title: string, msg: string) => { try { notificationService.toast(type, title, msg) } catch {} } })
      try {
        await saveManager.initialize()
        // 第21阶段 Round 1：folder window 初始化 appearance（每个 renderer 仅一套监听）
        await appearanceManager.init()
        const settings = await saveManager.loadSettings()
        this.safetyKeyEnabled = settings?.safetyKeyEnabled || false
        this.safetyKeyUrl = settings?.safetyKeyUrl || ''
        this.setupSafetyKeyListener()
      } catch {}
      this.isLoading = false
      return
    }

    // Round 23A-17：插盘对话框注册、批量导入 ESC 治理、phase watcher 与模态焦点约束
    // 全部迁入 GlobalBatchImportHost / GlobalDialogHost。App.vue 不再持有第二份
    // keydown 监听、watcher 或焦点清理函数（避免新旧两套并存）。

    // Phase 14: 分类注册表 overlay（失败自动回退 pageConfig，不阻断启动）
    try { this.initCategoryRegistryOverlay() } catch (_) { /* 回退 pageConfig */ }
    // 监听应用整体缩放变化（菜单/快捷键），显示”缩放至 XX%”提示
    if (window.electronAPI && typeof window.electronAPI.onAppZoomChanged === 'function') {
      this.removeAppZoomChanged = window.electronAPI.onAppZoomChanged((data) => {
        const zoomLevel = data && typeof data.zoomLevel === 'number' ? data.zoomLevel : 0
        const percent = Math.round(Math.pow(2, zoomLevel) * 100)
        this.appZoomHintPercent = percent
        this.appZoomHintVisible = true
        if (this.appZoomHintTimer) clearTimeout(this.appZoomHintTimer)
        this.appZoomHintTimer = window.setTimeout(() => {
          this.appZoomHintVisible = false
          this.appZoomHintTimer = null
        }, 1500)
      })
    }

    // 初始化标签页状态（确保默认显示主页）
    if (window.electronAPI && window.electronAPI.tabGetAll) {
      try {
        const result = await window.electronAPI.tabGetAll()
        if (result.success) {
          const activeTab = result.tabs.find(t => t.id === (result.activeTabId || 'home-tab'))
          this.activeTabIsHome = activeTab ? (activeTab.isHome || false) : true
          const nonHomeTabs = result.tabs.filter(t => !t.isHome)
          this.hasTabs = nonHomeTabs.length > 0
        }
      } catch (error) {
        console.warn('初始化标签页状态失败:', error)
        this.activeTabIsHome = true
        this.hasTabs = false
      }
    } else {
      // 没有 Electron API 时，默认显示主页
      this.activeTabIsHome = true
      this.hasTabs = false
    }

    // 读取版本号
    try {
      const packageJson = await import('../package.json')
      this.version = packageJson.version || '0.0.0'
    } catch (error) {
      console.warn('无法读取版本号:', error)
      this.version = '0.0.0'
    }

    // 首先初始化存档系统
    try {
      console.log('正在初始化存档系统...')
      const initSuccess = await saveManager.initialize()
      if (initSuccess) {
        console.log('✅ 存档系统初始化成功')
        this.isInitialized = true // 标记初始化完成
      } else {
        console.warn('⚠️ 存档系统初始化失败，但应用将继续运行')
        this.isInitialized = true // 即使失败也标记为完成，避免阻塞
      }
    } catch (error) {
      console.error('存档系统初始化出错:', error)
      this.isInitialized = true // 即使出错也标记为完成，避免阻塞
    }

    // 初始化自定义页面管理器
    // ✨ 新版：使用 PageConfigManager（异步操作，需要 await）
    try {
      await this.reloadCustomPages()
      console.log('✅ 页面配置加载成功:', this.pages.length, '个页面')
      console.log('📄 页面列表:', this.pages.map(p => `${p.name}(${p.id})`).join(', '))
    } catch (error) {
      console.error('❌ 页面配置加载失败:', error)
    }

    // 加载并恢复最后访问页面（读取/校验/导航/失败回退的唯一实现位于 useNavigation.restoreLastView）
    const lastView = await this.navigation.restoreLastView()
    console.log('🎯 已设置当前页面为:', lastView)

    // 监听路由变化（插件视图关闭、导航状态持久化、资源页菜单展开；筛选器由 GenericResourceView 本地持有）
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
          this.navigation.persistCurrentView()
          
          // 如果当前在资源页面，自动展开主页菜单
          const isResourcePage = this.resourcePages.some(page => route.name === page.id)
          if (isResourcePage) {
            this.isHomeMenuExpanded = true
          }
        }
      },
      { immediate: true }
    )

    // Round 23A-17：通知/Alert/Confirm 服务单例绑定已迁入 GlobalDialogHost（宿主挂载时执行）。
    // App.vue 不再通过 $refs 初始化这些服务单例；notificationService 仅保留 folder-window 通知转发。

    // 第21阶段 Round 1：唯一 appearance 初始化入口（App 不再独立读取旧 theme/background）
    // loadSettings → migrate → normalize(known) → 投影 → 应用 → 必要时保存一次
    try {
      const appearanceResult = await appearanceManager.init()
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

    await this.checkFirstLoginAchievement()

    // 在后台异步打印磁盘信息，不阻塞启动流程
    this.printDiskInfo().catch(error => {
      console.error('后台获取磁盘信息失败:', error)
    })

    // 在应用空闲时预热各资源页面
    this.prefetchResourceViews()
    
    // 开始应用使用时长跟踪（唯一实现位于 useAppUsageTracking）
    await this.usageTracking.start()
    
    // 加载安全键设置
    await this.loadSafetyKeySettings()
    
    // 加载自动备份设置（唯一实现位于 useBackgroundTasks；register 只注册一次设置变更监听）
    this.backgroundTasks.register()
    await this.backgroundTasks.loadAutoBackupSettings()
    
    // 检测 WinRAR 安装状态
    await this.checkWinRARInstallation()
    
    // 初始化插件系统
    try {
      console.log('正在初始化插件系统...')
      await pluginManager.scanPlugins()
      await pluginManager.loadEnabledPlugins()
      console.log('✅ 插件系统初始化完成')
      
      // 更新插件导航项
      this.updatePluginNavigationItems()
    } catch (error) {
      console.error('插件系统初始化失败:', error)
    }
    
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
    
    // 监听自定义标题变化事件（稳定实例字段引用，卸载时对称移除）
    this._customAppTitleChangedHandler = (event: CustomEvent) => {
      const { title } = event.detail
      this.customAppTitle = title || ''
    }
    window.addEventListener('custom-app-title-changed', this._customAppTitleChangedHandler as EventListener)
    
    // 监听自定义副标题变化事件（稳定实例字段引用，卸载时对称移除）
    this._customAppSubtitleChangedHandler = (event: CustomEvent) => {
      const { subtitle } = event.detail
      this.customAppSubtitle = subtitle || ''
    }
    window.addEventListener('custom-app-subtitle-changed', this._customAppSubtitleChangedHandler as EventListener)
    
    // 第21阶段 Round 3：首页批量导入快捷入口 → 转调 GlobalBatchImportHost.openBatchImport()。
    // home-open-batch-import 监听所有权（ACCEPT-040 锁定）仍保留在 App.vue，只做一行动作转发；
    // 目标页构造/buildBatchImportTargetPages 已迁入宿主。
    this._homeOpenBatchImportHandler = () => {
      this.globalBatchImportHostRef()?.openBatchImport()
    }
    window.addEventListener('home-open-batch-import', this._homeOpenBatchImportHandler)

    // 监听背景图片变化事件（稳定实例字段引用，卸载时对称移除）
    this._backgroundImageChangedHandler = async (event: CustomEvent) => {
      const { path } = event.detail
      this.backgroundImagePath = path || ''
      if (path) {
        await this.applyBackgroundImage(path)
      } else {
        this.backgroundImageUrl = ''
      }
    }
    window.addEventListener('background-image-changed', this._backgroundImageChangedHandler as EventListener)
    
    // 监听安全键设置变化事件（稳定实例字段引用，卸载时对称移除）
    this._safetyKeyChangedHandler = async (event: CustomEvent) => {
      const { enabled, url } = event.detail
      this.safetyKeyEnabled = enabled
      if (url) {
        this.safetyKeyUrl = url
      }
      await this.setupSafetyKeyListener()
    }
    window.addEventListener('safety-key-changed', this._safetyKeyChangedHandler as EventListener)
    
    // 监听页面管理变更（设置页新增/隐藏/排序后刷新导航；稳定实例字段引用，卸载时对称移除）
    this._customPagesUpdatedHandler = () => {
      this.reloadCustomPages()
    }
    window.addEventListener('custom-pages-updated', this._customPagesUpdatedHandler)
    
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
      if (settings && settings.hasShowUpdateDialog !== true) {
        this.$nextTick(() => {
          this.showVersionModal = true
        })
      }
    } catch (e) {
      // 读取失败时默认显示一次
      this.$nextTick(() => {
        this.showVersionModal = true
      })
    }
    // this.showVersionModal = true
  },
  beforeUnmount() {
    // Round 22C3：卸载时清理左侧导航栏拖拽监听器与 body 样式（幂等；拖拽未结束也清理）
    this.shell.dispose()
    // Round 22C4：卸载时清理自动备份定时器与设置变更监听（幂等）
    this.backgroundTasks.dispose()
    // 第21阶段 Round 1：释放 appearance 监听（matchMedia 移除，防泄漏）
    try { appearanceManager.dispose() } catch (_) {}
    if (this._appearanceChangedHandler) {
      window.removeEventListener('appearance-changed', this._appearanceChangedHandler as EventListener)
      this._appearanceChangedHandler = null
    }
    // Phase 11: folder-window shell — only cleanup renderer-side services
    if (this.isFolderWindow) {
      // Round 23A-17：插盘对话框退订已迁入 GlobalDialogHost 卸载生命周期（宿主挂载时对称清理）
      return
    }
    // Round 23A-17：插盘对话框退订已迁入 GlobalDialogHost 卸载生命周期
    // Phase 14: 注册表 overlay 清理
    if (this.registryReloadTimer) { clearTimeout(this.registryReloadTimer); this.registryReloadTimer = null }
    if (this.unsubCategoriesChanged) { try { this.unsubCategoriesChanged() } catch (_) {} this.unsubCategoriesChanged = null }
    // 停止应用使用时长跟踪（唯一实现位于 useAppUsageTracking；pending start 成功后自动串联 end）
    this.usageTracking.dispose()
    
    // 移除插件导航项更新事件监听
    if (this.handlePluginNavigationUpdate) {
      window.removeEventListener('plugin-navigation-updated', this.handlePluginNavigationUpdate)
    }
    // 第21阶段 Round 3：移除首页批量导入事件监听
    if (this._homeOpenBatchImportHandler) {
      window.removeEventListener('home-open-batch-import', this._homeOpenBatchImportHandler)
      this._homeOpenBatchImportHandler = null
    }
    // 第23阶段 B2：窗口级监听对称清理（6 个 window 事件 + 1 个 IPC 退订；均用挂载时同一稳定引用）
    if (this._pluginShowCustomViewHandler) {
      window.removeEventListener('plugin-show-custom-view', this._pluginShowCustomViewHandler as EventListener)
      this._pluginShowCustomViewHandler = null
    }
    if (this._customAppTitleChangedHandler) {
      window.removeEventListener('custom-app-title-changed', this._customAppTitleChangedHandler as EventListener)
      this._customAppTitleChangedHandler = null
    }
    if (this._customAppSubtitleChangedHandler) {
      window.removeEventListener('custom-app-subtitle-changed', this._customAppSubtitleChangedHandler as EventListener)
      this._customAppSubtitleChangedHandler = null
    }
    if (this._backgroundImageChangedHandler) {
      window.removeEventListener('background-image-changed', this._backgroundImageChangedHandler as EventListener)
      this._backgroundImageChangedHandler = null
    }
    if (this._safetyKeyChangedHandler) {
      window.removeEventListener('safety-key-changed', this._safetyKeyChangedHandler as EventListener)
      this._safetyKeyChangedHandler = null
    }
    if (this._customPagesUpdatedHandler) {
      window.removeEventListener('custom-pages-updated', this._customPagesUpdatedHandler)
      this._customPagesUpdatedHandler = null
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
/* 应用缩放提示：屏幕上方中央，菜单/快捷键改变整体缩放时短暂显示 */
.app-zoom-hint {
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 10000;
  padding: 8px 16px;
  background: rgba(0, 0, 0, 0.75);
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  border-radius: 8px;
  pointer-events: none;
  animation: app-zoom-hint-fade 0.2s ease-out;
}
@keyframes app-zoom-hint-fade {
  from { opacity: 0; transform: translateX(-50%) translateY(-8px); }
  to { opacity: 1; transform: translateX(-50%) translateY(0); }
}

/* 内容区域布局 */
.content-body {
  display: flex;
  flex: 1;
  overflow: hidden;
}

.content-body.with-filter {
  display: flex;
}

.page-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
}

.page-content.has-background::before {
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

.page-content.has-background > * {
  position: relative;
  z-index: 1;
}




/* 侧边栏宽度拖拽条 */
.sidebar-resizer {
  position: fixed;
  top: 40px;
  bottom: 0;
  width: 6px;
  z-index: 100;
  cursor: col-resize;
  background: transparent;
  transition: background 0.15s ease;
}
.sidebar-resizer:hover {
  background: rgba(255, 255, 255, 0.15);
}

.app-sidebar-toggle {
  position: fixed;
  top: 48px;
  z-index: 1035;
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--border-color);
  border-radius: 14px;
  color: var(--text-primary);
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
  box-shadow: var(--shadow-sm, 0 6px 20px rgba(15, 23, 42, 0.14));
  backdrop-filter: blur(14px) saturate(130%);
  -webkit-backdrop-filter: blur(14px) saturate(130%);
  cursor: pointer;
  transition: left 0.2s ease, transform 0.15s ease, background-color 0.15s ease;
}

.app-sidebar-toggle:hover {
  background: var(--bg-card);
}

.app-sidebar-toggle:active {
  transform: scale(0.96);
}

.app-sidebar-toggle:focus-visible {
  outline: 3px solid var(--color-primary);
  outline-offset: 2px;
}

@media (max-width: 800px) {
  .sidebar-resizer {
    display: none;
  }

  .main-content {
    margin-left: 0 !important;
  }

  .app-sidebar-toggle--open {
    left: min(calc(82vw - 52px), 19rem) !important;
  }
}

/* 筛选器侧边栏样式 */
.filter-sidebar-container {
  display: flex;
  flex-direction: column;
  width: 250px;
  background: var(--bg-secondary);
  border-right: 1px solid var(--border-color);
  overflow-y: auto;
  transition: background-color 0.3s ease;
  flex-shrink: 0;
}

/* 插件视图样式 */
.plugin-view-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--bg-primary);
}

.plugin-view-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 20px;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
  background: var(--bg-secondary);
}

.plugin-view-header h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 20px;
  font-weight: 600;
}

.plugin-view-close {
  background: transparent;
  border: none;
  font-size: 24px;
  color: var(--text-secondary);
  cursor: pointer;
  padding: 0;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  transition: background-color 0.2s;
}

.plugin-view-close:hover {
  background: var(--bg-tertiary);
  color: var(--text-primary);
}

.plugin-view-body {
  padding: 20px;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
}

</style>
