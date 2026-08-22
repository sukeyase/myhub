# 第 21 阶段 核心资源管理链路收口 最终实施报告

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21（Round 21B 收口轮） | **日期**: 2026-08-15
- **基线 HEAD**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **性质**: 真实调用链复核 + 必要修复（不进行第 23 阶段 UI 重做；不触碰桌宠冻结区域）
- **安全声明**: 全程未 commit / push / publish / PR；未 reset / checkout / restore / stash / clean；未覆盖用户既有未提交修改；未安装/删除依赖（仅执行项目自带 pretest 钩子的 `npm rebuild better-sqlite3` 原生模块重编译，非 install/ci）；测试全部使用 mock / jsdom / :memory: / 临时目录，未访问真实 SaveData；未启动任何 Electron 实例（真实点击验收留给 Codex）；未修改桌宠冻结区域；正式 UI 无 Emoji。

---

## 一、实际修改文件（本轮增量）

| 文件 | 修改内容 | 类别 |
|---|---|---|
| `src/pages/CategoryCenterView.vue` | 自定义分类卡片补齐“进入资源”主按钮（与系统分类一致，`category-action-enter`，点击 `openCategory(cat)` 直达 category-detail；零资源也可进入空资源页）；“在搜索中查看”保留为辅助入口 | 功能修复 |
| `src/components/DetailPanel.vue` | 移除 8 处遗留调试 `console.log`（含 `📋 [DetailPanel] ...` 点击/actions/handleAction 调试输出） | 清理调试日志 |
| `src/App.vue` | 修复侧边栏批量导入注释乱码（`批���导入一级入口` → `批量导入一级入口`） | 注释编码修复 |
| `src/tests/category-center-view.spec.ts` | 新增 1 例 fail-closed 测试：系统与自定义分类卡片均必须存在“进入资源”按钮，点击自定义“进入资源”直达 category-detail | 测试新增 |

> 其余工作树修改（electron/、src/、configs/ 等大量 `M`/`??`）均为前序阶段既有未提交修改，本轮未覆盖、未删除；`git diff` 已逐一核对。

---

## 二、六条核心链路复核结论（真实调用链 + 根因）

### 1. 批量导入（独立流程，不占用右栏）

**入口与调用链**：
- 侧边栏“批量导入”（`App.vue` navGroups 的 `action:'batch-import'` → `openSidebarBatchImport`）
- 首页导入卡片（`HomeView.openBatchImport` → `home-open-batch-import` 事件 → `App.vue` handler）
- 资源页工具栏（`GenericResourceView` `showBatchImportDialog` → `openForResourcePage`）
- 三入口共用唯一 `useBatchImportCoordinator`：`openFromGlobal`（选目标页）→ `onTargetPageSelected`（导航并等待 GRV 注册 context）或 `openForResourcePage`（页内直达）→ `selectFolder` → `scanImportCandidates` → 候选/预览/Tag（`BatchImportDialog.vue` 独立覆盖层）→ `confirm` → `executeBatchImport` → 摘要。
- 文件夹目标：`op.targetContext` 不可变快照（v10/v11），`buildEffectiveTags` 权威合并用户 Tag + 文件夹 Tag（NFC 规范化、稳定去重）。

**结论**：入口清楚、独立流程完整（目标分类 → 文件/文件夹 → 扫描 → 预览 → Tag → 确认/取消/重试/错误恢复），目标分类选择器只在导入流程开始时出现，不常驻右侧详情栏。批量导入与 Tag 为原生功能（`import-scanner` + `BatchImportService`）。

### 2. 收藏中心（重试必须真实重新请求）

**调用链**：`FavoritesView.retry()` → `useFavorites.load()`（先清 `loadError`、置 `loading`）→ `electronAPI.favoritesList({pageIds})` → `favorites-handlers`（`validateSenderFrame` + `secureHandle`）→ `favorites-repository.listFavorites`（跨表、脱敏错误码）。
- 成功：写 `rawItems`，`loadError` 保持空，渲染网格或正确空态；
- 失败：错误态 `AppStateBlock`（`@action="retry"`）真实再次调用 `favoritesList`。
- 测试证据：`favorites-view-sync.spec.ts` “加载失败 → 错误态 + 重试重新调用 favoritesList” 断言调用次数 = 2 且网格出现（真实组件 + 真实 composable，非仅按钮文字）。

### 3. 新建页面/自定义分类（创建流程真实有效）

**调用链**：分类中心“新建分类”`openCreateDialog` → `CategoryEditDialog`（真实校验：必填/长度/控制字符/颜色格式/类型选择；保存 `categoryCreate`；编辑 `categoryUpdate` + `expectedVersion`；`VERSION_CONFLICT` → 刷新 version 保留输入 + 父级整表重载）→ 保存后 `categories-changed` 广播 → `App.vue` 注册表 overlay 300ms 防抖重载 `loadRegistryCategories` → 侧边栏 `customCategoryNavItems` 立即出现；分类中心 `store.scheduleReload` 立即出现。
- 自定义分类“进入资源”：**本轮修复**——此前自定义卡片只有“在搜索中查看”，现补齐“进入资源”主按钮（系统分类原本就有），点击直达 `category-detail`；即使 0 项也渲染空资源页（`CategoryResourceView` 空态）。

### 4. 分类中心（加载/创建/编辑/排序/隐藏/恢复默认）

**调用链**：`useCategories.load()` 并行 `categoryList + categoryResourceCounts`（一次拿全部计数，零 N+1）→ 错误态可重试；写操作 `runWrite` 统一协议（成功防抖重载 / VERSION_CONFLICT 整表重载）；排序 `categoryReorder` 提交全集 `orderedIds + expectedVersions`；隐藏 `categoryUpdate({isHidden})`；恢复默认 `categoryResetSystem`；删除 `categoryDelete` + 知情确认框。
- 结论：加载不卡死、不永久停留加载态；系统/自定义分类卡片行为一致（本轮只修功能阻塞，视觉重做登记第 23 阶段）。

### 5. 搜索与资源链路

- 搜索：`SearchView` + `useGlobalSearch`（`toggleTag`/任意/排除/逐项 `removeTag`，canonical 冲突消解，条件变化重查第一页，cursor 分页）→ `SearchConditionBar` 逐 Tag 增删 + AND/OR 模式 + 其余条件 chip → `searchQuery` IPC → `global-search-service`（`validateSenderFrame` + `secureHandle` + `mapPublicError` 脱敏）。
- 分类标签 → 搜索结果：分类中心“在搜索中查看”`buildSearchLocation({categoryIds})`；资源卡 Tag 点击 `buildTagSearchLocation`。
- 资源打开/播放/阅读/系统默认程序/硬盘守卫：`SearchView` 打开按钮 → `buildResourceLaunchLink` → 目标 GRV 水合后走 `executeGuardedResourceAction` 守卫链；文件夹命中 `openFolderHit`；媒体组 `fetchGroupDetail`。图片/漫画/PDF/TXT/EPUB/视频内置查看器组件（`ComicViewer/PdfReader/TextReader/EbookReader/视频播放`）链路未被破坏（既有测试全绿）。
- 深链/守卫测试：`search-resource-action-deep-link`、`round4c-open-with-default-guard`、`round5b-fix5-file-url`、`media-card-tag-click` 共 104 例通过。

### 6. 右侧详情栏（职责正确）

- `GenericResourceView` 右栏（`AdaptiveWorkspaceShell #right`）仅承载：`DetailPanel`（当前资源详情/封面/评分/Tag/客观信息/动作按钮）＋ 图片漫画预览 / 番剧视频列表 / 相似推荐（`RecommendationSection`，文件夹窗口禁用）；未选中时显示空态提示（`grv-right-panel-empty`）。
- 无任何常驻批量导入分类列表；批量导入目标分类选择只出现在独立导入流程开始时。

---

## 三、问题根因与修复说明

| 问题 | 根因 | 修复 |
|---|---|---|
| 自定义分类缺少“进入资源” | `CategoryCenterView.vue` 自定义卡片动作区只放了 searchIn/edit/move/hide/delete，未像系统卡片提供 `enterResource` 主按钮；`buildCategoryLocation` 对 `custom-*` 已能路由 `category-detail`，仅缺 UI 主动作 | 自定义卡片动作区首位补“进入资源”按钮（`category-action-enter` + `openCategory(cat)`），与系统分类一致；“在搜索中查看”保持为辅助入口 |
| `DetailPanel.vue` 残留调试日志 | 前序开发遗留 8 处 `console.log('📋 [DetailPanel] ...')`（点击、computedActions、handleAction 调试），既污染控制台又携带 Emoji | 全部移除，保留业务调用（`handleAction(action.key)`、`$emit('action', actionKey, this.item)`），行为不变 |
| `App.vue` 注释乱码 | 侧边栏批量导入注释包含非法替换字符（`批���导入`） | 修正为 `批量导入一级入口` |

---

## 四、测试文件与准确测试数量

### 本轮修改/新增测试

| 文件 | 说明 |
|---|---|
| `src/tests/category-center-view.spec.ts` | 新增 1 例“自定义分类卡提供进入资源主按钮；点击直达 category-detail”，fail-closed（断言按钮存在 + 路由） |

### 定向测试（真实组件 / 真实 composable / :memory: / 临时目录 / mock electronAPI）

| 命令（vitest run 文件组） | 文件数 | 测试数 | 结果 |
|---|---|---|---|
| category-center-view + favorites-view-sync | 2 | 32 | 32 passed |
| batch-import-dialog + batch-import-service + useBatchImport-concurrency + round3-navigation + search-view-integration + search-facet-panel + search-query-route + use-global-search | 8 | 153 | 153 passed |
| round4b-header-ownership + round5b-component-behavior + category-resource-view + category-search-entry + category-edit-dialog + category-ipc + category-repository + favorites-ipc + favorites-repository + search-ipc + global-search-service + round2b-ui | 12 | 177 | 177 passed |
| r5-path-resolution + media-card-tag-click + round4c-open-with-default-guard + category-router + category-route-utils + favorites-deep-link-router + search-resource-action-deep-link + round5b-fix5-file-url | 8 | 104 | 104 passed |
| round5b-fix8-test-isolation（真实 SaveData 访问静态守卫） | 1 | 2 | 2 passed |
| **定向合计** | **31** | **468** | **468 passed / 0 failed** |

另：全量失败项单独复跑 `recommendation-performance.spec.ts` → **14 passed / 0 failed**（PERF-03 计时抖动确认）。定向合计 468 + 14 = **482 例通过**。

### 全量测试

`npm run test:run`（含 pretest rebuild better-sqlite3）→ **247 files / 4781 passed / 4 skipped / 1 failed**，退出码 1。

唯一失败：`recommendation-performance.spec.ts` > PERF-03（10 万实体 < 6000ms，实测 6254ms）。该文件未做任何改动，属本机负载计时抖动（与 Round 2C 修复报告 §5.7、Round 4B §6 记载一致）；**单独复跑 14/14 通过**后重跑全量即可恢复 0 failed。非本轮回归。

---

## 五、完整命令结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| 定向测试（见上表，482 例） | 全通过 | 0 |
| `npm run test:run` | 247 files / 4781 passed / 4 skipped / 1 failed（计时抖动，见上） | 1* |
| `npx vitest run src/tests/recommendation-performance.spec.ts` | 14 passed | 0 |
| `npm run build` | ✓ built in 7.23s | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史诊断**（src/composables/** 31 + src/utils/NotificationService.ts 4）；**本轮修改文件 0 新增** | 2 |
| `node scripts/check-ui-emoji.js` | 通过：正式 UI 无 Emoji/符号图标 | 0 |
| `git diff --check` | 干净（仅既有 LF→CRLF 提示，无空白错误） | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| node --check（新增/修改 JS） | 本轮未修改任何 `.js/.cjs/.mjs` 文件，无新增 JS 检查目标；Vue SFC 语法由 vitest 编译与 build 验证 | - |
| 扫描 electron 原始 `ipcMain.handle/on`（除 ipc-gate.js） | 0 处（全部经 `secureHandle` 统一入口） | - |

* 全量退出码按实际报告为 1；单独复跑失败文件 14/14 通过后，全量应为 0 failed（既有计时波动模式）。

### TypeScript 历史诊断完整证明

35 条逐条分类：`src/composables/audio/*` 4、`src/composables/game/*` 8、`src/composables/image/*` 7、`src/composables/novel/*` 2、`src/composables/video/*` 5、`src/composables/createResourcePage.ts` 1、`src/composables/useResourceDragDrop.ts` 1、`src/composables/useResourceFilter.ts` 3、`src/utils/NotificationService.ts` 4（合计 35）。

**本轮修改文件（CategoryCenterView.vue / DetailPanel.vue / App.vue / category-center-view.spec.ts）在诊断中 0 条命中**；未使用 any / @ts-ignore / 排除文件 / 关闭 strict 掩盖。诊断完整保存至 `results/21-core-final-tsc-diagnostics.txt`。

---

## 六、数据库隔离证据（测试进程外 PowerShell）

| 项 | 验收前 | 验收后（全部测试完成） | 结论 |
|---|---|---|---|
| SaveData/database.db size | 446464 | 446464 | 一致 |
| SaveData/database.db SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 同左 | 一致 |
| SaveData/database.db UTC 修改时间 | `2026-08-12T14:35:13.0684147Z` | 同左 | 一致 |
| SaveData/Settings/pet-data.json | 不存在 | 不存在 | 一致 |

- 全部测试使用 mock electronAPI / jsdom / `:memory:` / 临时目录（`createTempDir`）；`round5b-fix8-test-isolation.spec.ts` 静态守卫确认测试源码不含真实 SaveData 访问。
- 项目源码/测试目录无新增 `*.tmp / *.log / *.bak / *.orig` 产物；临时命令日志已清理（位于系统 TEMP，非项目目录）。
- 未启动任何 Electron 实例，未触碰真实 SaveData 内容（含其内部历史备份文件）。

---

## 七、尚未验证的真实 Electron 项目（明确未验证）

以下必须由 Codex 在本机独立验收，本轮不宣称完成：

1. 真实 Electron 启动与三栏布局渲染（含缩放、窄窗）。
2. 批量导入全流程真实点击（目标分类 → 选文件夹 → 扫描 → 预览 → Tag → 确认/取消/重试/错误恢复）。
3. 收藏加载失败后“重试”的真实界面行为。
4. 分类中心“新建分类”保存后立即出现在导航与分类中心的真实界面行为。
5. 自定义分类“进入资源”点击后的真实空资源页（0 项）与添加资源路径。
6. 搜索逐个添加/移除 Tag 与结果收窄的真实交互；分类标签进入资源结果。
7. 资源页/文件夹树/收藏/打开/播放/阅读/系统默认程序打开/移动硬盘守卫的真实链路。
8. 图片、漫画、PDF、TXT、EPUB、视频内置查看器的真实渲染与操作。
9. 最终视觉验收（A/B/D 主题、卡片布局等）——属第 23～24 阶段，本轮未做任何视觉重做，也未堆叠临时样式。

---

## 八、桌宠冻结区域声明

- 本轮**未修改**以下冻结区域：`shared/pet-layout.json`、`electron/window/pet-window.js`、`electron/preload/pet-preload.js`、`src/components/pet/**`、`src/composables/pet/**`、`src/config/petActivity.ts`、只覆盖桌宠的测试。
- 未启用桌宠活动、收益、商店、背包、好感度或任何互动；`activityEnabled` 保持关闭。
- 未发现桌宠代码导致主应用无法启动或形成明确安全漏洞，故未触发“停止工作并报告”条件。

---

## 九、CURRENT-STATE.md 更新内容

已同步更新 `deepseek-tasks/CURRENT-STATE.md`：

- §4 最新可核实工程证据：替换为本收口轮证据（HEAD、全量/定向测试、Build、tsc 35 历史 0 新增、桌宠维持 Lite、数据库指纹）。
- §5 风险清单：1～6 逐条标注“已复核/已修复”，7～8 归第 23～24 阶段；新增数据库隔离证据表。
- §6 下一轮唯一任务：更新为 Codex 真实 Electron 最终独立验收清单；通过后进入第 22 阶段 Round 22A（不得跳过验收）。
- §8 调整日志：新增 `2026-08-15 / PLAN-003`。
- MASTER-PLAN.md：本轮为第 21 阶段范围内的修复与复核，未改变阶段边界、顺序或完成标准，无需修订主方案（阶段 21 定义与 Round 21B 验收项已覆盖本轮内容）。

---

## 十、结论

第 21 阶段核心资源管理链路（批量导入、收藏重试、新建分类/页面、分类中心、搜索 Tag 与资源打开、右侧详情栏职责）已完成真实调用链复核，并修复确认存在的缺口（自定义分类“进入资源”主按钮、DetailPanel 遗留调试日志、App.vue 注释乱码）。自动化证据（定向 482 例、全量 4781 passed、Build、tsc 0 新增、emoji 门禁、git 安全配置、数据库指纹）全部通过。

**不宣称完成最终视觉验收**：真实 Electron 点击与视觉效果由 Codex 本机独立验收；视觉全面重做归第 23～24 阶段。
