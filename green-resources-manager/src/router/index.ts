import { createRouter, createWebHashHistory, type RouterHistory, RouteRecordRaw } from 'vue-router'
import type { PageConfig } from '../types/page'
import pageConfigManager from '../utils/PageConfigManager'
import { emitRendererEvent } from '../services/rendererEventBus'

// 固定页面路由
const fixedRoutes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('../pages/HomeView.vue'),
    meta: {
      title: '主页',
      icon: 'home',
      description: '欢迎页面，快速访问各个功能模块',
      requiresFilter: false
    }
  },
  {
    path: '/search',
    name: 'search',
    component: () => import('../pages/SearchView.vue'),
    meta: {
      title: '搜索',
      icon: 'search',
      description: '在所有资源中搜索内容',
      requiresFilter: false
    }
  },
  {
    path: '/database',
    name: 'database',
    component: () => import('../pages/DatabaseView.vue'),
    meta: {
      title: '数据库',
      icon: 'database',
      description: '这里是存档的数据',
      requiresFilter: false
    }
  },
  {
    path: '/users',
    name: 'users',
    component: () => import('../pages/UserView.vue'),
    meta: {
      title: '用户',
      icon: 'user',
      description: '记录您的个人数据已经本软件的各种数据',
      requiresFilter: false
    },
    children: [
      {
        path: 'profile',
        name: 'users-profile',
        component: () => import('../pages/user/ProfileView.vue'),
        meta: { title: '用户资料' }
      },
      {
        path: 'achievements',
        name: 'users-achievements',
        component: () => import('../pages/user/AchievementView.vue'),
        meta: { title: '成就' }
      },
      {
        path: 'statistics',
        name: 'users-statistics',
        component: () => import('../pages/user/StatisticsView.vue'),
        meta: { title: '统计' }
      },
      {
        // Round 5B-Fix 2：空路径子路由必须命名（否则触发 Vue Router 警告
        // "route named users has a child without a name and an empty path"）；
        // redirect 用路由名避免 "No match found for location with path profile"。
        path: '',
        name: 'users-default',
        redirect: { name: 'users-profile' }
      }
    ]
  },
  {
    path: '/messages',
    name: 'messages',
    component: () => import('../pages/MessageCenterView.vue'),
    meta: {
      title: '信息中心',
      icon: 'messages',
      description: '查看系统通知和操作历史',
      requiresFilter: false
    }
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('../pages/SettingsView.vue'),
    meta: {
      title: '设置',
      icon: 'settings',
      description: '管理应用设置和偏好',
      requiresFilter: false
    }
  },
  {
    path: '/help',
    name: 'help',
    component: () => import('../pages/HelpView.vue'),
    meta: {
      title: '帮助',
      icon: 'help',
      description: '了解应用功能和使用方法',
      requiresFilter: false
    }
  },
  {
    path: '/changelog',
    name: 'changelog',
    component: () => import('../pages/ChangelogView.vue'),
    meta: {
      title: '更新记录',
      icon: 'changelog',
      description: '版本更新与功能变更记录',
      requiresFilter: false
    }
  },
  {
    path: '/collections',
    name: 'collections',
    component: () => import('../pages/CollectionsView.vue'),
    meta: {
      title: '合集',
      icon: 'folder',
      description: '管理你的合集',
      requiresFilter: false
    }
  },
  {
    path: '/recent',
    name: 'recent',
    component: () => import('../pages/RecentView.vue'),
    meta: {
      title: '最近浏览',
      icon: 'recent',
      description: '查看最近浏览的内容',
      requiresFilter: false
    }
  },
  {
    path: '/favorites',
    name: 'favorites',
    component: () => import('../pages/FavoritesView.vue'),
    meta: {
      title: '收藏中心',
      icon: 'favorites',
      description: '跨类型收藏中心',
      requiresFilter: false
    }
  },
  {
    path: '/category-center',
    name: 'category-center',
    component: () => import('../pages/CategoryCenterView.vue'),
    meta: {
      title: '分类中心',
      icon: 'category-center',
      description: '管理系统分类与自定义分类',
      requiresFilter: false
    }
  },
  {
    path: '/dossiers',
    name: 'dossiers',
    component: () => import('../pages/DossierCenterView.vue'),
    meta: { title: '档案馆', icon: 'archive', requiresFilter: false }
  },
  {
    path: '/dossiers/:dossierId',
    name: 'dossier-detail',
    component: () => import('../pages/DossierDetailView.vue'),
    props: true,
    meta: { title: '档案馆', skipLastView: true, requiresFilter: false }
  },
  {
    path: '/category/:categoryId',
    name: 'category-detail',
    component: () => import('../pages/CategoryResourceView.vue'),
    props: true,
    meta: {
      title: '分类资源',
      requiresFilter: false,
      // Phase 14: 带参数路由不作为 lastView 恢复目标（navigateTo(name) 不带 params 会失败回落主页）
      skipLastView: true
    }
  },
  {
    path: '/resource-view',
    name: 'resource-view',
    component: () => import('../pages/ResourceView.vue'),
    meta: {
      title: '资源视图',
      icon: 'chart',
      description: '资源视图页面',
      requiresFilter: false
    }
  },
  {
    path: '/resource-library',
    name: 'resource-library',
    component: () => import('../components/resource-library/ResourceLibraryRoute.vue'),
    meta: {
      title: '资源库',
      requiresFilter: false
    }
  }
]

/**
 * 根据页面配置创建资源路由
 * 所有页面都使用 ResourceView 组件，由配置驱动生成页面内容
 */
function createResourceRoute(pageConfig: PageConfig): RouteRecordRaw {
  return {
    path: `/${pageConfig.id}`,
    name: pageConfig.id,
    component: () => import('../components/ResourceView.vue'),
    props: {
      pageConfig: pageConfig
    },
    meta: {
      title: pageConfig.name,
      icon: pageConfig.icon,
      description: pageConfig.description || `${pageConfig.name}管理页面`,
      requiresFilter: true,
      pageConfig: pageConfig
    }
  }
}

/**
 * 从 pageConfigManager 加载动态路由
 */
export async function loadDynamicRoutes(): Promise<RouteRecordRaw[]> {
  const pages = await pageConfigManager.getPages()
  
  return pages
    .filter(page => !page.isHidden)
    .map(page => createResourceRoute(page))
}

/**
 * 创建路由实例
 * @param routerHistory 可选 history 注入（测试传 createMemoryHistory() 以避免
 *        hash history 的全局 location/popstate 监听在测试环境残留；生产不传，行为不变）
 */
export async function createAppRouter(routerHistory?: RouterHistory) {
  // 加载动态路由
  const dynamicRoutes = await loadDynamicRoutes()
  
  // 合并所有路由
  const routes: RouteRecordRaw[] = [
    ...fixedRoutes,
    {
      path: '/folder/:folderId',
      name: 'folder-window',
      component: () => import('../pages/FolderWindowPage.vue'),
      meta: {
        title: '文件夹视图',
        requiresFilter: false,
        isFolderWindow: true,
      },
    },
    ...dynamicRoutes,
    {
      path: '/:pathMatch(.*)*',
      redirect: '/'
    }
  ]

  const router = createRouter({
    history: routerHistory ?? createWebHashHistory(),
    routes
  })

  // 路由守卫：保存最后访问的页面
  router.afterEach((to) => {
    // Phase 11: folder-window 路由不写入主窗口 lastView
    if (to.meta?.isFolderWindow) return
    // Phase 14: 带参数路由（category-detail）不写入 lastView
    if (to.meta?.skipLastView) return
    // 保存到 localStorage 或通过事件通知 App.vue
    if (to.name && to.name !== 'home') {
    emitRendererEvent('route-changed', { routeName: to.name })
    }
  })

  return router
}

/**
 * 更新动态路由（当页面配置变化时调用）
 */
export async function updateDynamicRoutes(router: ReturnType<typeof createRouter>) {
  // 移除旧的动态路由（除了固定路由）
  const routesToRemove = router.getRoutes().filter(route => {
    const meta = route.meta
    const pageConfig = 'pageConfig' in meta ? meta.pageConfig : undefined
    return Boolean(pageConfig) && !fixedRoutes.some(r => r.name === route.name)
  })

  routesToRemove.forEach(route => {
    if (route.name) {
      router.removeRoute(route.name)
    }
  })

  // 添加新的动态路由
  const newRoutes = await loadDynamicRoutes()
  newRoutes.forEach(route => {
    router.addRoute(route)
  })
}

