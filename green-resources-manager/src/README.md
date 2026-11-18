# 渲染端源码索引

本页按当前 `src/` 文件位置帮助定位代码。目录名是导航线索，不代表职责已经完全拆分或互不重叠；这里不承诺架构重构已经完成。

## 应用入口与界面

- `main.ts` 创建 Vue 应用、注册路由和 Pinia、挂载项目控件与 i18n。`App.vue` 汇总应用级导航、全局弹窗、导入宿主和页面协调逻辑。 [启动入口](./main.ts) · [应用外壳](./App.vue)
- [`components/app-shell/`](./components/app-shell/AppSidebar.vue) 放应用外层导航及全局宿主。`App.vue` 使用 `AppSidebar.vue`，它再组合 `AppNavMenu.vue`。
- [`components/ui-shell/`](./components/ui-shell/AdaptiveWorkspaceShell.vue) 放工作区布局壳。`AdaptiveWorkspaceShell.vue` 被首页、资料设置和分类中心的工作区组件复用。
- [`pages/`](./pages/HomeView.vue) 放页面级视图，例如首页、收藏页和资料设置页；页面会组合 `components/` 中的界面组件。
- [`router/`](./router/index.ts) 放路由创建和更新入口；应用启动从 `main.ts` 创建路由，`App.vue` 也调用动态路由更新。

## 状态、业务与类型

- [`composables/`](./composables/useFavorites.ts) 放供 Vue 视图使用的响应式组合逻辑。比如 `FavoritesView.vue` 调用 `useFavorites()`，并使用 `favoriteService.ts` 提供的收藏事件/操作。
- [`stores/`](./stores/index.ts) 放 Pinia 初始化与状态模块；`main.ts` 将此处创建的 Pinia 实例安装到应用。
- [`services/`](./services/favoriteService.ts) 放应用服务；[`utils/`](./utils/SaveManager.ts) 放辅助函数、解析器和管理器。两处存在业务职责交叠，例如管理器也位于 `utils/`，不应据此推断已经形成严格分层。
- [`types/`](./types/workspace-tab.ts) 与 [`models/`](./models/appearance.ts) 放当前的类型声明和模型定义。相关文件可能被页面、组合逻辑和服务直接共同引用。

## 配置、文案与静态资源

- [`config/`](./config/homeTypeChips.ts) 放渲染端局部配置/映射，例如首页类型映射和从共享布局读取的桌宠活动开关。
- [`configs/`](./configs/resources/game.ts) 放资源类型定义，以及 `pages/`、`filters/` 下的页面和筛选配置。Vite 配置中的 `@resources` 别名指向 `src/configs/resources/`；它与 `config/` 不是同一目录，也不可互换。
- [`locales/`](./locales/index.ts) 放 i18n 初始化及多语言文案；应用启动时由 `main.ts` 注册。
- `main.scss` 是渲染端全局样式入口；[`styles/`](./styles/themes) 按基础、组件、布局、主题和工具样式组织 SCSS。
- [`assets/`](./assets/icons) 放渲染端打包使用的图标和其他界面/阅读器资源。

## 测试与维护边界

- [`tests/`](./tests/achievement-utils.spec.ts) 放 Vitest 用例及测试辅助代码；目录存在不代表本批或整个项目的测试已运行或通过。
- `fun-ui/` 为旧导入路径提供兼容入口，当前控件集中在 `components/common/`。[控件注册](./fun-ui/index.ts) · [控件实现](./components/common)
- [`third-party/`](./third-party/ruffle-nightly-2025_12_20-windows-x86_64/LICENSE.md) 放随应用分发的第三方代码及其许可证/声明。维护或分发时保留对应授权文本和来源信息。
