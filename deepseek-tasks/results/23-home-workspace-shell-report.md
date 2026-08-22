# 第23阶段｜首页工作区外壳与三栏骨架接入（H1 实施报告）

- 日期：2026-08-18
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过，验收通过前不得开始 H2 或任何后续批次。**
- 前置条件：核心首页信息架构与视觉重构实施边界设计已由 ACCEPT-041 验收通过（PLAN-041 完成）。
- 本轮生产修改文件：
  - `green-resources-manager/src/pages/HomeView.vue`（接入工作区外壳）
  - 新增 `green-resources-manager/src/components/home/HomeWorkspaceShell.vue`（首页三栏骨架外壳）
  - `green-resources-manager/src/locales/zh-CN/home.json`、`zh-TW/home.json`、`en/home.json`、`ja/home.json`（各 +3 键：workspaceRightLabel / workspaceRightTitle / workspaceRightGuide）
- 本轮测试修改文件：新增 `green-resources-manager/src/tests/home-workspace-shell.spec.ts`（10 例）。
- 本轮文档修改：`deepseek-tasks/CURRENT-STATE.md` 同步 + 本报告。
- 禁止修改面（App.vue / GenericResourceView.vue / 其他页面与资源页组件 / styles/themes/* / 路由与 router meta / IPC/preload / 数据库 / SaveData / 真实删除逻辑 / 桌宠冻结区 / package.json / package-lock.json / tsconfig / vite 配置 / recommendation-performance.spec.ts 与性能预算 / 依赖安装）零改动。

## 1. 实施内容（对应 PLAN-041 §12.2 H1）

### 1.1 新增 HomeWorkspaceShell.vue（components/home/）

- 套用 `AdaptiveWorkspaceShell`（既有三栏工作区外壳，未改其逻辑）：`left-open` 恒 `false` 且不提供 #left 插槽 → 首页不渲染左筛选轨、不渲染左折叠按钮（AdaptiveWorkspaceShell 对无 left 插槽的 toggle 有 v-if 守卫）。
- #header：AppPageHeader 由外壳自渲染（标题沿用既有 views.home.name/description + icon home；首页标题自渲染，主题无关）。
- #main：透传 #main 插槽（HomeView 注入现有内容）。
- #right：ResourceContextPanel（接线既有 library-shell 外壳，本轮不改其实现）承载右上下文栏；右栏开关只由 useWorkspacePanels 管理（HomeView 注入），外壳只做单向 update:rightOpen 透传。
- 未选中资源（H1 尚无选中态）时右栏显示**稳定引导态**（home.workspaceRightGuide 文案 + AppIcon eye 装饰图标），无假数据、不伪造容量/磁盘数值、不显示批量导入分类器（PLAN-041 §5/§6）。
- 预留 #right-content 插槽（带引导态 fallback）：H4/H5 经此插槽替换为真实详情内容；H1 只完成结构接入。
- 样式仅引用语义令牌（var(--spacing-*)/var(--font-size-*)/var(--text-*)/var(--radius-*)），无硬编码色值；无 Emoji 正式图标。

### 1.2 HomeView.vue 改造

- 模板：顶层接入 HomeWorkspaceShell（:right-open + @update:right-open）；原 AppPageHeader 移入外壳 header 插槽（HomeView 不再引用 AppPageHeader）；推荐区 / 批量导入快捷入口卡 / 最近浏览区原样保留在 #main 的 .home-content 内。
- 状态：setup() 新增 useWorkspacePanels({ leftOpen: false, rightOpen: false }) —— 右栏开关唯一所有者，**rightOpen 初值 false（右栏收起）**；未复制 useAppShell sidebar 状态，未复制任何资源集合/保存状态。
- 样式：.home-content 去掉 flex:1/overflow-y:auto/background（滚动由 AdaptiveWorkspaceShell__main 承担），只保留内边距；.home-view 高度贯通不变。

### 1.3 i18n 三键四语言

| 键 | zh-CN | zh-TW | en | ja |
|---|---|---|---|---|
| workspaceRightLabel | 资源详情 | 資源詳情 | Resource details | リソース詳細 |
| workspaceRightTitle | 资源详情 | 資源詳情 | Resource details | リソース詳細 |
| workspaceRightGuide | 在首页选择资源后，这里将显示它的详细信息与相似推荐 | 在首頁選擇資源後，這裡將顯示它的詳細資訊與相似推薦 | Select a resource on the home page to see its details and related recommendations here | ホームでリソースを選択すると、ここに詳細情報と関連おすすめが表示されます |

### 1.4 不变量（零业务行为变化）

- 路由 home、router meta、TabBar、全局左导航（App.vue/useAppShell 唯一管理）、App 全局批量导入宿主与 coordinator 契约全部不变；首页批量导入卡仍 dispatch 既有 home-open-batch-import 事件。
- 推荐区（useRecommendations home context）、最近浏览加载（既有 sqliteGetPageData 语义）、收藏/保存/媒体组等业务数据行为零变化。
- 不新增假数据；不使用 Emoji 作为正式图标；批量导入流程不进入右栏常驻。
- **App.vue 与 GenericResourceView.vue 本轮均未修改**（H 系列白名单同时排除两者，符合 PLAN-041 §11 互斥红线）。

## 2. 新增定向测试（home-workspace-shell.spec.ts，10 例）

1. 外壳初始右栏收起：无左面板/右面板；header 渲染 AppPageHeader；右折叠按钮存在、左折叠按钮不存在；left-open 恒 false。
2. 右栏打开时渲染 ResourceContextPanel 与稳定引导态，且无左面板；引导态不出现批量导入分类器语义。
3. 右折叠按钮点击 → update:rightOpen 单向透传 true。
4. 右栏折叠按钮关闭 → update:rightOpen=false（H5 起再与详情关闭接线）。
5. HomeView 集成：套用外壳、无 #left、主内容（推荐区/批量导入卡/最近浏览）保留、右栏初始收起。
6. HomeView 集成：右折叠按钮打开右栏（引导态出现），再点收起。
7. HomeView 集成：批量导入卡仍 dispatch home-open-batch-import（coordinator/GlobalBatchImportHost 契约不变）。
8. 源码门禁：HomeView 不导入 useAppShell、无 sidebarVisible/sidebarWidth、不引用 AppPageHeader；导入 HomeWorkspaceShell 与 useWorkspacePanels。
9. 源码门禁：HomeWorkspaceShell 无 #left 插槽、left-open 恒 false、右栏仅引导态。
10. i18n 契约：home.json 键树四语言完全一致，workspaceRight* 三键齐备且非空。

测试只访问 mock electronAPI / 内存 i18n，不访问真实 SaveData；新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 宽泛索引签名逃逸。

## 3. 验证结果（真实命令输出）

| 验证项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | npx.cmd tsc --noEmit --pretty false | exit 0 / 0 diagnostics |
| 新增定向测试 | npx.cmd vitest run src/tests/home-workspace-shell.spec.ts | 1 file / **10 passed / 0 failed** |
| 标准全量 | npm.cmd run test:run | 267 files / **5131 passed / 4 skipped / 2 failed**（仅 recommendation-performance PERF-03 6171.96ms / PERF-12 6011.74ms vs 6000ms 预算计时抖动；本轮未触碰推荐引擎任何代码；低负载隔离复跑 **14/14 passed**：PERF-03 5825.4ms / PERF-12 5503.5ms，沿用 PERF-03 判例） |
| 构建 | npm.cmd run build | exit 0（7.79s；HomeView 独立 chunk 构建成功） |
| diff 检查 | git diff --check | exit 0（仅既有 LF/CRLF 提示） |

## 4. 安全指纹（全部不变）

- HEAD：4643cb00e9717c13cdae53de51c5aa62c31c86a2（无新提交）；origin.pushurl=DISABLED；push.default=nothing。
- 真实 database.db：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z（与 ACCEPT-040/041 逐字节一致）。
- 应用根 Backups：670 files / 65863680 bytes / 最新 backup-v4-to-v7-2026-08-17T20-23-15.db（不变）。
- pet-data.json：不存在。
- 桌宠冻结区：26 个 pet 文件 max mtime 2026-08-14T16:10:43.794Z，零改动。
- 无本轮新增 tmp/bak/orig/rej（过程中产生的临时日志已删除并复核为 0）。

## 5. 范围与下一任务

- 本轮仅修改首页（HomeView + 新增 HomeWorkspaceShell + home.json×4 + 定向测试 + 文档），零触碰 App.vue / GenericResourceView.vue / 路由 / IPC / 数据库 / 主题 / 桌宠冻结区。
- 下一任务：**等待 Codex 独立验收 H1**；通过后执行 H2「第23阶段｜首页中央内容区重建（标题/搜索/类型胶囊）」。任何时刻不得同批重构 App.vue 与 GenericResourceView.vue。
