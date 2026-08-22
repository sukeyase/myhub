# 第22阶段 Round 22C1 Fix1 Codex 独立验收

- 日期：2026-08-16
- 验收编号：ACCEPT-013
- 结论：**通过。Round 22C1 完成；下一轮进入 Round 22C2，仅提取 App 导航状态域。**

## 1. 阻断关闭情况

已阅读 `22-round22c1-fix1-report.md`，并独立检查实际代码、生产 IPC 返回结构、组件入口和测试。ACCEPT-012 的阻断已关闭：

- `useGameRunningStore` 新增按 PID 匹配的一次性 `consumeRunningGame`；不匹配、已消费或无会话均返回 null，且不删除当前会话。
- `GenericResourceView` 的强制终止结果和 `game-process-ended` 事件都走同一个消费入口，并以非 null 成功消费作为修改 playTime、删除初始时长缓存和 `saveData()` 的唯一门槛。
- 主进程 `terminateGame` 的真实成功返回和事件载荷均包含同一个 `targetPid`；两条信号无论先后，只有第一条能消费，第二条无副作用。
- `electron/preload.js` 的 `onGameProcessEnded` 返回基于同一 callback 的 `removeListener` 退订函数；组件保存该句柄并在 `onBeforeUnmount` 精确、幂等调用，没有使用 `removeAllListeners` 清理该通道。
- 新测试真实挂载 `GenericResourceView`，捕获 preload 回调并调用组件真实 `terminateGame`，覆盖旧 PID、新会话、重复事件、两种竞争顺序、一次保存、卸载退订及游戏/软件共享 store。

未发现新的阻断问题。`src` 下唯一真实 `runningGames` Map 仍位于 Pinia store，App.vue 的旧双所有权没有恢复。

## 2. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：2 files / 17 passed / 0 failed。
- 标准 `npm run test:run`：256 files / 4835 passed / 4 skipped / 0 failed，exit 0。
- `npm run build`：通过（Vite 5.4.21，5.19s；仅既有弃用警告）。
- `git diff --check`：exit 0。
- `node --check electron/preload.js`：exit 0。
- preload 解析复扫确认主窗口使用 `electron/preload.js`。

## 3. 安全与数据

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- `SaveData/Settings/pet-data.json` 不存在；未发现 `.tmp`、`.bak`、`.orig` 产物。
- 测试使用 mock/内存/临时目录并通过真实 SaveData 隔离门禁。
- 未 commit、push、publish、PR、安装依赖或执行破坏性 Git 操作；桌宠冻结区无本轮新增改动。

## 4. 下一批边界

Round 22C2 只从 `App.vue` 提取导航与 lastView 持久化状态域到 `useNavigation`。不得同时拆 `GenericResourceView`、App shell、后台任务、侧栏布局或批量导入 coordinator；不得做 UI 重构。

## 5. 可复制给 DeepSeek 新对话的完整提示词

```text
你接手 GreenResourcesManager 私人项目的持续开发。当前只实施第22阶段 Round 22C2：App 导航状态域的小批次提取。不得同时拆 GenericResourceView、批量导入 coordinator、App shell 或其他状态域。

工作区：C:\Users\34036\Desktop\codex\GreenResourcesManager
应用：C:\Users\34036\Desktop\codex\GreenResourcesManager\green-resources-manager

先完整阅读：
1. deepseek-tasks/MASTER-PLAN.md
2. deepseek-tasks/CURRENT-STATE.md
3. deepseek-tasks/results/22-design-report.md
4. deepseek-tasks/results/22-round22c1-fix1-report.md
5. deepseek-tasks/results/22-round22c1-fix1-codex-acceptance.md

已通过事实：
- Round 22B 已完成，TypeScript 为 exit 0 / 0 diagnostics。
- Round 22C1 已完成，验收编号 ACCEPT-013；Pinia useGameRunningStore 是唯一 runningGames 所有者，PID 一次消费和精确退订已接入真实生产入口。
- 不得恢复 App.vue 的旧游戏运行 Map、轮询或保存链。

Round 22C2 唯一目标：
从 src/App.vue 中提取“路由导航 + lastView 持久化/恢复”这一单一状态域到新的明确 composable（建议 src/composables/useNavigation.ts），保持所有现有行为、路由名称、动态资源页、隐藏页面与错误回退完全不变。App.vue 可保留薄适配方法供模板和既有调用方使用，但不得继续复制业务判断，唯一实现应位于 composable。

实施前必须先做只读清单并写入报告：
- App.vue 当前 navigateTo、navigateToCustomCategory、saveCurrentView、loadLastView、初始化恢复 lastView、route watcher 中与导航/持久化直接相关的分支；
- mainNavViewIds、hiddenNavViewIds、resourcePages、currentPageConfig、动态路由 updateDynamicRoutes 的依赖方向；
- 每个模板、BatchImportCoordinator 回调和其他方法对 navigateTo 的调用点；
- 哪些逻辑属于导航，哪些属于侧栏尺寸、header、filter、详情面板、后台任务或批量导入，后者必须留在原位。

实现约束：
1. 新 composable 使用明确 TypeScript 类型和依赖注入接收 Router、当前 Route/route getter、SaveManager 所需最小接口、可见资源页/隐藏 ID getter；不要直接复制整个 App 实例，不要使用 any、as any、@ts-ignore、@ts-nocheck、unknown as X 或宽泛索引签名逃逸。
2. 只迁移导航域：
   - navigateTo 的成功导航与失败回退 home；
   - navigateToCustomCategory 的 category-detail 导航与 category-center 回退；
   - saveCurrentView 的 lastView 写入条件；
   - loadLastView 的合法路由校验、隐藏页面拒绝、动态资源页支持与 home 回退；
   - 如 route watcher 中只负责 lastView 持久化的部分适合迁移，可由 composable 提供明确 handler/dispose；其他 filter/header/detail 行为必须留在 App.vue。
3. App.vue 模板与 BatchImportCoordinator 等既有调用方继续通过同一 navigateTo 行为工作。不得改变路由表、路由 meta、页面配置、导航文案、图标、焦点、侧栏展开、批量导入流程或启动顺序。
4. 不要在本轮提取 useAppShell、useBackgroundTasks、sidebar resize、currentViewOwnsHeader、navSections 构建、主题、自动备份或应用生命周期；这些是后续独立批次。
5. 不修改 GenericResourceView.vue、useBatchImportCoordinator.ts、electron/preload.js、IPC、数据库、资源模型、StorageBinding、主题/UI、SearchView、详情面板、播放器或桌宠。
6. 如果调查发现导航逻辑与非导航逻辑无法在不改变行为的前提下安全分开，停止实施并在报告中精确说明阻断，不要扩大范围。

必须新增真实行为测试，不能只做源码字符串断言。至少覆盖：
- 普通静态页面 navigateTo 成功；push 拒绝或未知路由时回退 home，且不产生未处理拒绝；
- 自定义分类成功进入 category-detail，失败回退 category-center；
- 合法 lastView 恢复；隐藏页面 lastView 回退 home；不存在页面回退 home；动态资源页 lastView 正确恢复；
- 路由切换只对允许保存的页面写 lastView，folder window/隐藏页等既有排除语义不变；
- App.vue 模板点击与 BatchImportCoordinator 的 navigateTo 回调仍走新 composable；
- 重复挂载/卸载不形成重复 watcher 或卸载后写入；若 composable不拥有 watcher，测试应明确证明由 App 单一 watcher 调用 handler；
- 既有 fix2/fix3 批量导入导航、焦点和 ESC 行为不回归。

允许修改文件仅限：
- src/App.vue
- 新增 src/composables/useNavigation.ts（如名称不同需在报告说明）
- 新增/调整与 Round 22C2 导航直接相关的测试
- deepseek-tasks/CURRENT-STATE.md
- deepseek-tasks/results/22-round22c2-report.md

强制验证：
- npx tsc --noEmit --pretty false，必须 exit 0 / 0 diagnostics。
- 运行新导航测试以及 nav-icon-integration、round3-navigation、fix2-modal-focus、fix3-esc-handler-regression、search-query-route 等相关定向测试，必须 0 failed。
- npm run test:run，必须 0 failed；记录 files/passed/skipped。
- npm run build。
- git diff --check。
- 对本轮新增/修改 JS 执行 node --check；无 JS 时明确不适用。
- 独立复扫 App.vue 与 useNavigation，确认导航业务判断只有一份，没有第二套 watcher/lastView owner。
- 核对 HEAD 仍为 4643cb00e9717c13cdae53de51c5aa62c31c86a2，origin.pushurl=DISABLED，push.default=nothing。
- 测试只能使用 mock、:memory: 或独立临时目录，禁止访问/修改真实 SaveData。
- 真实 SaveData/database.db 必须保持 SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D、446464 bytes、UTC mtime 2026-08-12T14:35:13.0684147Z；pet-data.json 不得创建。
- 不安装依赖，不 commit/push/publish/PR，不执行 reset/checkout/restore/clean/stash，不创建 worktree，不使用 Emoji，不触碰桌宠冻结区。

完成后写 deepseek-tasks/results/22-round22c2-report.md，并同步 deepseek-tasks/CURRENT-STATE.md。报告必须列出迁移前后所有权、实际文件、适配层、测试映射、全部命令汇总和安全指纹。完成后停止，等待 Codex 验收；不得自行开始 Round 22C3。
```
