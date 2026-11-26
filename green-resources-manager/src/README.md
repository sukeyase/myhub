# 渲染端源码索引

本页说明渲染端的入口、状态和组件职责。修改行为时优先从页面入口找到负责该行为的组件或组合函数。

## 应用入口与界面

- `main.ts` 创建 Vue 应用、注册路由和 Pinia、挂载项目控件与 i18n。`App.vue` 汇总应用级导航、全局弹窗、导入宿主和页面协调逻辑。 [启动入口](./main.ts) · [应用外壳](./App.vue)
- [`components/app-shell/`](./components/app-shell/AppSidebar.vue) 放应用外层导航及全局宿主。`App.vue` 使用 `AppSidebar.vue`，它再组合 `AppNavMenu.vue`。
- [`components/ui-shell/`](./components/ui-shell/AdaptiveWorkspaceShell.vue) 放工作区布局壳。`AdaptiveWorkspaceShell.vue` 被首页、资料设置和分类中心的工作区组件复用。
- [`pages/`](./pages/HomeView.vue) 放页面级视图，例如首页、收藏页和资料设置页；页面会组合 `components/` 中的界面组件。
- [`router/`](./router/index.ts) 放路由创建和更新入口；应用启动从 `main.ts` 创建路由，`App.vue` 也调用动态路由更新。

## myhub 资源页

- [MyhubResourceView](./components/MyhubResourceView.vue) 是资源库页面和独立文件夹窗口的共同入口。[页面组装](./components/MyhubResourceViewSetup.ts) 负责连接路由、工作区插槽和各领域。文件夹、筛选、资源列表和右侧面板共用工作区。
- 文件夹树与子项缓存由[文件夹状态](./components/myhub-resource-view/useMyhubFolderState.ts)管理。创建、移动和编辑经[文件夹操作](./components/myhub-resource-view/useMyhubFolderCoordinator.ts)协调。
- [筛选桥接](./components/myhub-resource-view/useMyhubFilterBridge.ts)负责当前页的筛选输入和数据发布。[批量操作](./components/myhub-resource-view/useMyhubBulkActions.ts)复用同一页的[资源写入范围](./components/myhub-resource-view/useMyhubResourceWriteScope.ts)。
- 资源组的[读取和显示](./components/myhub-resource-view/useMyhubMediaGroupReadProjection.ts)与[编辑操作](./components/myhub-resource-view/useMyhubMediaGroupActions.ts)各有入口。[阅读进度](./components/myhub-resource-view/useMyhubReaderSessions.ts)、[刮削](./components/myhub-resource-view/useMyhubScraper.ts)和[资源补全任务](./components/myhub-resource-view/useMyhubEnrichmentJobs.ts)负责各自的页面内状态。
- [资源动作分发](./components/myhub-resource-view/useMyhubResourceActionDispatch.ts)连接菜单、阅读器、打开方式和游戏启动。它通过页面提供的当前作用域判断操作的有效性。
- [MediaCard](./components/MediaCard.vue) 提供既有卡片入口，主库交互卡和聚合只读卡分别由各自的展示组件负责。两种样式共用一套[卡片封面与徽章](./components/media-card/)。

## 状态、业务与类型

- [`composables/`](./composables/useFavorites.ts) 放供 Vue 视图使用的响应式组合逻辑。比如 `FavoritesView.vue` 调用 `useFavorites()`，并使用 `favoriteService.ts` 提供的收藏事件/操作。
- [启动入口](./main.ts) 安装 Pinia。[运行中游戏](./stores/game-running.ts) 是跨页面共享的会话状态。页面私有状态由页面的组合函数管理。
- [应用服务](./services/favoriteService.ts) 负责资源业务和跨组件协作。[渲染端事件总线](./services/rendererEventBus.ts) 定义应用内通知及载荷，订阅者随所属组件释放订阅。跨 Electron 窗口的状态通过既有 IPC 传递。
- [辅助工具与兼容管理器](./utils/SaveManager.ts) 保留解析、转换和历史入口。新增跨组件协作优先放在应用服务，组件自身的响应式状态放在组合函数。
- [`types/`](./types/workspace-tab.ts) 与 [`models/`](./models/appearance.ts) 放当前的类型声明和模型定义。相关文件可能被页面、组合逻辑和服务直接共同引用。

## 配置、文案与静态资源

- [`config/`](./config/homeTypeChips.ts) 放渲染端局部配置/映射，例如首页类型映射和从共享布局读取的桌宠活动开关。
- [`configs/`](./configs/resources/game.ts) 放资源类型定义，以及 `pages/`、`filters/` 下的页面和筛选配置。Vite 配置中的 `@resources` 别名指向 `src/configs/resources/`；它与 `config/` 不是同一目录，也不可互换。
- [`locales/`](./locales/index.ts) 放 i18n 初始化及多语言文案；应用启动时由 `main.ts` 注册。
- [全局样式入口](./main.scss) 固定层叠顺序。[基础令牌](./styles/base/tokens.css) 定义颜色、排版、间距和控件角色，[兼容变量](./styles/base/variables.css) 提供旧名称。[主题](./styles/themes) 负责各主题和明暗模式的配色覆盖，页面及组件样式使用这些角色。
- [`assets/`](./assets/icons) 放渲染端打包使用的图标和其他界面/阅读器资源。

## 测试与维护边界

- [`tests/`](./tests/achievement-utils.spec.ts) 放 Vitest 用例及测试辅助代码；目录存在不代表本批或整个项目的测试已运行或通过。
- `fun-ui/` 为旧导入路径提供兼容入口，当前控件集中在 `components/common/`。[控件注册](./fun-ui/index.ts) · [控件实现](./components/common)
- [`third-party/`](./third-party/ruffle-nightly-2025_12_20-windows-x86_64/LICENSE.md) 放随应用分发的第三方代码及其许可证/声明。维护或分发时保留对应授权文本和来源信息。
