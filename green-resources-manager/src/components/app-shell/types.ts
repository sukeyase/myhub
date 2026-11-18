/**
 * Round 23A-16：App 壳层左侧导航渲染数据的类型契约。
 *
 * 这些类型只描述「展示层导航数据」的形状，不复制任何业务状态。
 * 真实 navGroups / footerNavItems / pluginNavigationItems 继续由 App.vue 现有
 * computed / data 生成（资源页过滤、隐藏页面过滤、分类注册表 overlay 投影、
 * route active 计算均不迁移），作为 props 下发给 AppSidebar 及其子树。
 *
 * - 子项 child 保留 onClick 闭包（App.vue 生成），由 AppNavMenu 通过 child-navigate
 *   事件向上转发，App.vue 决定是否调用；子组件不直接调用任何 App 实例方法。
 * - 新增代码一律使用明确类型，禁止类型断言回退或抑制指令。
 */
import type { CategoryTagFacet } from '../../types/category'

/** 当前资源分类行下方只读展示的 Tag 状态。 */
export interface SidebarCategoryTagContext {
  readonly navItemId: string
  readonly categoryId: string
  readonly facets: readonly CategoryTagFacet[]
  readonly loading: boolean
  readonly error: string
}

/** 用户选择本类 Tag 时向父级发出的有范围动作。 */
export interface SidebarCategoryTagAction {
  readonly categoryId: string
  readonly tagCanonical: string
}

/** 主页资源子菜单中的一项（动态资源页 / 自定义分类）。 */
export interface SidebarNavChild {
  /** 稳定 id（资源页为 route name；自定义分类为 custom-cat-<categoryId>）。 */
  id: string
  label: string
  icon: string
  isActive: boolean
  /** App.vue 生成的导航闭包；由 App.vue 在 child-navigate 时调用。 */
  onClick?: () => void
}

/** 左导航中的一级导航项。 */
export interface SidebarNavItem {
  id: string
  label: string
  icon: string
  isActive: boolean
  /** 特殊动作标记：仅 batch-import 用于识别批量导入一级入口。 */
  action?: 'batch-import'
  /** 带子菜单的项（主页资源菜单）。 */
  children?: SidebarNavChild[]
}

/** 左导航分组。 */
export interface SidebarNavGroup {
  key: string
  title: string
  items: SidebarNavItem[]
}

/** 左下角（用户 / 设置 / 版本）导航项。 */
export interface SidebarFooterItem {
  id: string
  label: string
  icon: string
  isActive: boolean
}

/** 插件注册的导航项。 */
export interface SidebarPluginNavigationItem {
  id: string
  name: string
  icon: string
  onClick?: () => void
}
