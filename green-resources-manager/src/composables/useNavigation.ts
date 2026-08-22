/**
 * Round 22C2：App 导航状态域 —— 路由导航 + lastView 持久化/恢复的单一实现。
 *
 * 本文件是以下导航业务判断的唯一实现：
 * - navigateTo：成功导航，未知路由/推送拒绝时回退主页（忽略重复导航，吞掉回退自身拒绝）；
 * - navigateToCustomCategory：category-detail 导航，失败回退 category-center；
 * - saveCurrentView：lastView 写入（settings 存在时写入并保存）；
 * - loadLastView：合法路由校验（固定页面 + 动态资源页）、隐藏页面拒绝、home 回退；
 * - restoreLastView：启动恢复的唯一生产入口（loadLastView + 统一 navigateTo）；
 * - persistCurrentView：由 App.vue 唯一路由 watcher 调用的 lastView 持久化 handler
 *   （folder window / 无名路由不写，其余写 lastView）。
 *
 * 依赖注入（不复制整个 App 实例，不含 any/as any/@ts-ignore/unknown as X/索引签名逃逸）：
 * - router：满足生产 Router 的最小结构接口（只声明实际使用的 push）；生产传 createAppRouter
 *   实例（Router.push 满足该接口），测试传 typed mock，无需 as unknown as Router；
 * - getRoute：当前 Route getter（App.vue 传 () => this.$route）；
 * - saveManager：SaveManager 所需最小接口（仅 loadSettings/saveSettings，运行时对象仍是完整设置，
 *   lastView 之外字段原样保留）；
 * - getHiddenViewIds：隐藏导航 ID getter（lastView 命中即拒绝恢复）；
 * - getValidViewIds：合法可恢复视图 ID getter（等价 Object.keys(viewConfig)，含动态资源页）。
 *
 * 本 composable 不拥有路由 watcher：App.vue 的单一 watcher 负责插件视图/筛选器/菜单等
 * shell 行为，并在其中调用 persistCurrentView() 完成 lastView 持久化。
 */
import type { RouteLocationNormalizedLoaded, RouteLocationRaw } from 'vue-router'

/** 导航域所需的最小设置视图（仅声明 lastView；运行时对象仍是完整设置）。 */
export interface NavigationSettings {
  lastView?: string
}

/** SaveManager 所需最小接口（导航域只依赖这两个方法）。 */
export interface NavigationSaveManager {
  loadSettings(): Promise<NavigationSettings | null>
  saveSettings(settings: NavigationSettings): Promise<boolean>
}

/**
 * 满足生产 Router 的最小结构接口：只声明导航域实际使用的 push。
 * 生产 Router（vue-router 的 Router.push 返回 Promise<NavigationFailure | void | undefined>）
 * 结构上满足本接口；测试直接提供 typed mock，避免 any/as unknown as Router。
 */
export interface NavigationRouter {
  push(to: RouteLocationRaw): Promise<unknown>
}

export interface NavigationDeps {
  router: NavigationRouter
  getRoute: () => RouteLocationNormalizedLoaded
  saveManager: NavigationSaveManager
  getHiddenViewIds: () => readonly string[]
  getValidViewIds: () => readonly string[]
}

export interface NavigationApi {
  navigateTo(viewId: string): Promise<void>
  navigateToCustomCategory(categoryId: string): Promise<void>
  saveCurrentView(viewId: string): Promise<void>
  loadLastView(): Promise<string>
  restoreLastView(): Promise<string>
  persistCurrentView(): Promise<void>
}

/** 通过类型谓词安全读取拒绝值的 name，不依赖 any/unknown 断言或索引签名。 */
interface ErrorWithName {
  name: unknown
}

function hasNameProperty(err: unknown): err is ErrorWithName {
  return typeof err === 'object' && err !== null && 'name' in err
}

export function useNavigation(deps: NavigationDeps): NavigationApi {
  const { router, getRoute, saveManager, getHiddenViewIds, getValidViewIds } = deps

  /** 回退主页并吞掉回退自身可能产生的拒绝或同步抛错（不产生未处理拒绝）。 */
  function pushHome(): Promise<void> {
    try {
      return router.push({ name: 'home' }).then(
        () => undefined,
        () => undefined,
      )
    } catch {
      return Promise.resolve()
    }
  }

  /** 回退分类中心并吞掉回退自身可能产生的拒绝或同步抛错。 */
  function pushCategoryCenter(): Promise<void> {
    try {
      return router.push({ name: 'category-center' }).then(
        () => undefined,
        () => undefined,
      )
    } catch {
      return Promise.resolve()
    }
  }

  function navigateTo(viewId: string): Promise<void> {
    const fallbackToHome = (err: unknown): Promise<void> => {
      // 忽略重复导航错误；其余错误回退主页
      if (hasNameProperty(err) && err.name === 'NavigationDuplicated') {
        return Promise.resolve()
      }
      console.error('导航失败:', err)
      return pushHome()
    }

    try {
      // vue-router 对不存在的命名路由会同步抛错，对守卫错误返回 rejected promise，
      // 两种情况统一回退主页（保持"失败回退 home"语义，不产生未处理拒绝）。
      return router.push({ name: viewId }).then(
        () => undefined,
        (err: unknown): Promise<void> => fallbackToHome(err),
      )
    } catch (err) {
      return fallbackToHome(err)
    }
  }

  function navigateToCustomCategory(categoryId: string): Promise<void> {
    try {
      return router.push({ name: 'category-detail', params: { categoryId } }).then(
        () => undefined,
        (): Promise<void> => pushCategoryCenter(),
      )
    } catch {
      // 同步抛错同样回落分类中心
      return pushCategoryCenter()
    }
  }

  async function saveCurrentView(viewId: string): Promise<void> {
    try {
      const settings = await saveManager.loadSettings()
      if (settings) {
        settings.lastView = viewId
        await saveManager.saveSettings(settings)
        console.log('已保存最后访问页面:', viewId)
      }
    } catch (error) {
      console.warn('保存最后访问页面失败:', error)
    }
  }

  async function loadLastView(): Promise<string> {
    try {
      const settings = await saveManager.loadSettings()
      if (settings && settings.lastView) {
        const lastView = settings.lastView
        // 隐藏页面拒绝：命中隐藏导航 ID 则回退主页
        if (getHiddenViewIds().includes(lastView)) {
          console.log('lastView 指向已隐藏页面，回退主页:', lastView)
          return 'home'
        }
        // 合法路由校验：固定页面 + 动态资源页（viewConfig keys）才可恢复
        if (getValidViewIds().includes(lastView)) {
          console.log('加载最后访问页面:', lastView)
          return lastView
        }
      }
    } catch (error) {
      console.warn('加载最后访问页面失败:', error)
    }
    return 'home' // 默认返回主页
  }

  /**
   * 启动恢复的唯一生产入口：读取并校验 lastView，再通过统一 navigateTo 完成目标 push、
   * 失败回退 home、吞掉回退自身拒绝；返回恢复页面 ID 供 App.vue 日志使用。
   */
  async function restoreLastView(): Promise<string> {
    const lastView = await loadLastView()
    await navigateTo(lastView)
    return lastView
  }

  /**
   * 由 App.vue 唯一路由 watcher 调用：folder window 路由与无名路由不写 lastView，
   * 其余路由写入 lastView（这是 lastView 写入条件的唯一实现）。
   */
  async function persistCurrentView(): Promise<void> {
    const route = getRoute()
    // folder window 路由不写入主窗口 lastView
    if (route.meta.isFolderWindow === true) return
    const name = route.name
    if (typeof name !== 'string' || name.length === 0) return
    await saveCurrentView(name)
  }

  return {
    navigateTo,
    navigateToCustomCategory,
    saveCurrentView,
    loadLastView,
    restoreLastView,
    persistCurrentView,
  }
}
