# 第 22 阶段 Round 22C2 — App 导航状态域提取（实施报告）

实施日期：2026-08-16
任务编号：GRM-P22C2
结论：**Round 22C2 已实施，等待 Codex 验收**（不自行宣称通过，不得进入 Round 22C3）。

---

## 1. 目标与范围

仅从 `src/App.vue` 提取「路由导航 + lastView 持久化/恢复」单一状态域到新 composable `src/composables/useNavigation.ts`，保持所有现有行为、路由名称、动态资源页、隐藏页面与错误回退完全不变。

未触碰：GenericResourceView、useBatchImportCoordinator、App shell、侧栏尺寸、header、filter、详情面板、后台任务、自动备份、主题、应用生命周期、桌宠冻结区、electron/preload、IPC、数据库、资源模型、StorageBinding、SearchView、播放器。

---

## 2. 实施前只读清单（已写入）

### 2.1 App.vue 导航域现状

| 项 | 迁移前位置（App.vue） | 逻辑 | 归属判定 |
|---|---|---|---|
| `navigateTo(viewId)` | ~858 | `$router.push({name}).catch` → 非 `NavigationDuplicated` 则 `console.error` 后 `push({name:'home'})` | **导航 → 迁移** |
| `navigateToCustomCategory(categoryId)` | ~841 | `push({name:'category-detail', params})` 失败 `catch` → `push({name:'category-center'})` | **导航 → 迁移** |
| `saveCurrentView(viewId)` | ~1176 | `loadSettings()` → 存在则 `settings.lastView = viewId` → `saveSettings` | **导航持久化 → 迁移** |
| `loadLastView()` | ~1188 | `loadSettings()` → 命中隐藏 ID 回退 home → `Object.keys(viewConfig)` 合法校验 → 回退 home | **导航恢复 → 迁移** |
| 初始化恢复 lastView | ~1494-1505 | `await loadLastView()` → `push({name})` 失败 `catch` → `push({name:'home'})` | 启动顺序留在 App.vue；`loadLastView` 校验逻辑迁到 composable |
| route watcher | ~1508-1543 | folder-window 提前 return；`if(route.name)` 内：关插件视图 + filter + **`saveCurrentView(route.name)`** + 资源页展开菜单 + filter 触发 | 仅 `saveCurrentView(route.name)` 属导航 → 由 composable `persistCurrentView` 接管；其余留在 App.vue |

### 2.2 依赖方向（保持不变）

| 标识 | 定义 | 用途 | 处置 |
|---|---|---|---|
| `mainNavViewIds` | `['home','search','database','resource-view']` | `reloadCustomPages` 的 navItems 构建 + 隐藏/删除回退 | 留在 App.vue（页面配置重载域） |
| `hiddenNavViewIds` | `[]` | `loadLastView` 隐藏页拒绝（经 `getHiddenViewIds` 注入） | 数据源留在 App.vue；校验逻辑迁到 composable |
| `resourcePages` | `decorateResourcePages(pages.filter(!isHidden), registryCategories)` | `isResourcePageActive`/`navGroups`/批量导入目标页/watcher 菜单展开 | 留在 App.vue |
| `currentPageConfig` | route.meta.pageConfig 或 `pages.find` | `currentViewOwnsHeader`/`reloadCustomPages` | 留在 App.vue（header 域） |
| `updateDynamicRoutes` | `router/index.ts` 导出 | `reloadCustomPages` 调用 | 留在 router/index.ts，不修改 |

### 2.3 navigateTo 调用点

1. 模板 `@click="navigateTo(item.id)"`（一级导航项，~62/97/127）。
2. 模板 `@navigate="navigateTo"`（router-view，~175）。
3. `navGroups` 资源子菜单 `onClick: () => this.navigateTo(p.id)`（~597）。
4. `navGroups` 自定义分类 `onClick: () => this.navigateToCustomCategory(c.categoryId)`（~604）。
5. `onTargetPageClick` 中 `navigateTo: (id) => this.navigateTo(id)` 传给 BatchImportCoordinator（~957）。

### 2.4 留在原位（非导航域）

侧栏拖拽/宽度、`currentViewOwnsHeader`（页头所有权）、`showFilterSidebar`/筛选器、详情面板、`batchImportCoordinator`、`_batchImportEscHandler`/`_setupBatchImportModal`/`_teardownBatchImportModal`（焦点与 ESC）、后台任务（磁盘/自动备份/使用时长）、主题 appearance、`reloadCustomPages`、插件导航/视图、`navGroups`/`footerNavItems` 构建、`isFolderWindow` shell 分支。

---

## 3. 迁移前后所有权

### 迁移前

- `navigateTo` / `navigateToCustomCategory` / `saveCurrentView` / `loadLastView` 全部作为 App.vue 的 methods，导航业务判断在 App.vue。
- lastView 写入由 App.vue 单一 route watcher 直接调用 `this.saveCurrentView(route.name)`；校验在 `this.loadLastView` 内读取 `this.hiddenNavViewIds` 与 `Object.keys(this.viewConfig)`。

### 迁移后

- **唯一实现**：`src/composables/useNavigation.ts` 的 `useNavigation(deps)`，暴露 `navigateTo` / `navigateToCustomCategory` / `saveCurrentView` / `loadLastView` / `persistCurrentView`。
- **依赖注入**：`router: Router`、`getRoute: () => RouteLocationNormalizedLoaded`、`saveManager: NavigationSaveManager`（最小接口 loadSettings/saveSettings）、`getHiddenViewIds`、`getValidViewIds`。不复制 App 实例。
- **App.vue 薄适配**：`navigateTo`/`navigateToCustomCategory` 仅转发到 `this.navigation.*`；`created()` 中注入 DI；`mounted()` 的 `loadLastView` 改调 `this.navigation.loadLastView()`；route watcher 的 `saveCurrentView(route.name)` 改调 `this.navigation.persistCurrentView()`。
- **lastView owner 唯一**：App.vue 不再定义 `saveCurrentView`/`loadLastView`；无第二套 watcher。App.vue 仅保留一个 route watcher（另有一个 `_batchImportPhaseWatcherStop` 属批量导入 phase watcher，非导航域）。

---

## 4. 实际修改文件

1. `src/composables/useNavigation.ts`（新增）：导航 + lastView 单一实现（无 any/as any/@ts-ignore/@ts-nocheck/unknown as X/索引签名；`catch` 变量类型由项目 `strict:false` 决定，无显式逃逸）。
2. `src/App.vue`（修改）：新增 `import { useNavigation }`、新增 `created()` DI 注入、`navigateTo`/`navigateToCustomCategory` 改为薄适配、删除 `saveCurrentView`/`loadLastView` 方法体、`mounted()` 改调 `this.navigation.loadLastView()`、route watcher 改调 `this.navigation.persistCurrentView()`。
3. `src/tests/round22c2-navigation.spec.ts`（新增）：19 例真实行为测试。
4. `deepseek-tasks/CURRENT-STATE.md`（修改，见 §8）。
5. `deepseek-tasks/results/22-round22c2-report.md`（本报告）。

未修改：GenericResourceView.vue、useBatchImportCoordinator.ts、electron/preload.js、IPC、数据库、资源模型、StorageBinding、主题/UI、SearchView、详情面板、播放器、桌宠、router/index.ts、package.json/tsconfig/vite.config.js。

---

## 5. 测试映射

`src/tests/round22c2-navigation.spec.ts`（19 例，真实 memory router + 注入最小接口 + 真实 App.vue 挂载）：

| 要求 | 测试 |
|---|---|
| 普通静态页面 navigateTo 成功 | `navigateTo success` |
| push 拒绝/未知路由回退 home 且不产生未处理拒绝 | `navigateTo unknown route falls back home` / `navigateTo push rejects and home fallback also rejects` |
| 忽略重复导航 | `navigateTo ignores NavigationDuplicated` |
| 自定义分类成功 category-detail / 失败回退 category-center | `navigateToCustomCategory success` / `...failure falls back` |
| 合法 lastView 恢复 / 隐藏页回退 / 不存在回退 / 动态资源页恢复 / 无设置回退 | `loadLastView restores valid` / `hidden page` / `nonexistent` / `dynamic resource page` / `without settings` |
| 路由切换只写允许保存的页面（folder window 排除） | `persistCurrentView writes` / `...does not write for folder window` |
| settings 为 null 不写 | `saveCurrentView with null settings does not write` |
| composable 不拥有 watcher（App 单一 watcher 调用 handler） | `composable does not own watcher...` |
| App.vue 模板点击走新 composable | `template click on nav item goes through navigation.navigateTo` |
| BatchImportCoordinator navigateTo 回调走新 composable | `BatchImportCoordinator navigateTo callback...` |
| 单一 watcher 只写一次 / 卸载后不写 | `App single watcher...` / `after unmount...` |

既有 fix2/fix3 批量导入导航、焦点、ESC 不回归：由既有 `fix2-modal-focus.spec.ts`、`fix3-esc-handler-regression.spec.ts`、`round3-navigation.spec.ts`、`nav-icon-integration.spec.ts`、`search-query-route.spec.ts` 定向运行确认。

---

## 6. 验收命令汇总

1. **npx tsc --noEmit --pretty false**：exit 0，0 diagnostics。
2. **定向测试**（round22c2-navigation + nav-icon-integration + round3-navigation + fix2-modal-focus + fix3-esc-handler-regression + search-query-route）：**6 files / 123 passed / 0 failed**。
3. **npm run test:run**（标准 maxWorkers=4）：两次运行仅 `recommendation-performance.spec.ts` 的既有计时抖动失败（第一次 PERF-03 6469ms / PERF-12 6130ms vs 6000ms；第二次 PERF-12 6167ms vs 6000ms），**本轮新增 19 例全过、无新增失败**；该文件单独复跑 **14/14 passed**。
4. **npm run test:run -- --maxWorkers=2**：**257 files / 4854 passed / 4 skipped / 0 failed**，exit 0（沿用既往轮次降并行度稳定手段）。
5. **npm run build**：exit 0（895 modules，6.60s）。
6. **git diff --check**：exit 0。
7. **node --check**：本轮无 JS 文件修改（仅 .ts/.vue/.md），**不适用**。
8. **复扫**：App.vue 仅剩 `navigateTo`/`navigateToCustomCategory` 薄适配与 `this.navigation.loadLastView()`/`this.navigation.persistCurrentView()` 调用；`saveCurrentView`/`loadLastView`/`persistCurrentView` 唯一实现在 useNavigation.ts；useNavigation.ts 无 `$watch`/`watch(`；App.vue 仅一个 route watcher（另一个为批量导入 phase watcher）。
9. **HEAD / origin.pushurl / push.default**：`4643cb00e9717c13cdae53de51c5aa62c31c86a2` / DISABLED / nothing。
10. **真实 database.db**：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（前后一致）。
11. **测试隔离**：全 mock electronAPI + 内存路由 + 内存 SaveManager；`SaveData/Settings/pet-data.json` 不存在；未访问真实 SaveData；桌宠冻结区无改动。

---

## 7. 安全指纹（验收后复核）

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- origin.pushurl：DISABLED；push.default：nothing。
- database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`。
- pet-data.json：不存在。
- 未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未安装依赖；未创建 worktree；工作树既有未提交修改全部保留。
- 本轮新增文件无 Emoji；App.vue 既有 console.log Emoji 未新增（仅保留原样）。

---

## 8. 结论与下一步边界

- 导航 + lastView 状态域已从 App.vue 提取到 useNavigation，唯一实现与单一 watcher 到位，依赖注入无类型逃逸。
- **Round 22C2 已实施，等待 Codex 验收；不得自行宣称通过，不得进入 Round 22C3。**

（报告结束。）