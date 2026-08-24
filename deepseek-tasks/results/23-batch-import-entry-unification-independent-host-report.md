# 第23阶段｜批量导入入口统一与独立流程宿主（23B-01）实施报告

- 日期：2026-08-24
- 阶段编号：23B-01
- 语义化标题：第23阶段｜批量导入入口统一与独立流程宿主
- 前置：Round 23A 全部通过（含 ACCEPT-090），进入 Round 23B。
- 性质：入口一致性、宿主结构、可达性与重复打开幂等的对齐与验证。本阶段只做入口统一与独立流程宿主，未进入 23B-02（扫描冲突/分组）与 23B-03（元数据/Tag/结果摘要）。
- 结论状态：已实施，等待 Codex 独立验收；不自行宣称通过。验收通过前不得进入「第23阶段｜批量导入扫描冲突与资源分组流程」（23B-02）。

---

## 1. 实际修改文件（全部在白名单内）

| 文件 | 操作 | 说明 |
|---|---|---|
| green-resources-manager/src/components/app-shell/GlobalBatchImportHost.vue | 修改 | 目标分类选择覆盖层加入步骤上下文（步骤徽章 + 当前步骤说明条），并补 aria-describedby 语义；保持 buildBatchImportTargetPages / onTargetPageClick / onSharedBatchImportConfirm / phase watcher / 焦点治理 / ESC / openBatchImport / defineExpose 唯一所有权不变 |
| green-resources-manager/src/styles/components/batch-import-overlay.scss | 修改 | 仅新增与入口宿主 / 外层遮罩 / 尺寸 / 响应式直接相关的规则：步骤徽章、步骤上下文条、目标分类项的 hover / focus-visible / active / is-selected 状态；不重构全应用样式，不改 A/B/D 主题业务，不重画 23B-02/03 界面 |
| green-resources-manager/src/components/app-shell/AppNavMenu.vue | 修改 | 批量导入一级入口仅最小改动：补 role=button / tabindex / aria-label / Enter / Space 键盘可达（§6.13），不影响其他导航项 |
| green-resources-manager/src/pages/HomeView.vue | 修改 | 仅首页批量导入入口调用点：补 aria-label 与 Space 键；不复制任何导入状态 |
| green-resources-manager/src/tests/round23-batch-import-entry-unification.spec.ts | 新增 | 入口统一与独立流程宿主测试（24 例，覆盖任务要求 1～19） |
| deepseek-tasks/CURRENT-STATE.md | 修改 | 状态同步 |
| deepseek-tasks/results/23-batch-import-entry-unification-independent-host-report.md | 新增 | 本报告 |

改动范围核对（git diff --stat）：仅 4 个生产文件 + 1 个新测试文件 + 2 个文档；src/App.vue、src/components/GenericResourceView.vue、src/composables/useBatchImportCoordinator.ts、src/services/BatchImportService.ts、src/components/BatchImportDialog.vue、Electron main/preload/IPC、数据库/仓储、路由/主题/资源卡/详情栏/桌宠/fun-ui/tsconfig/package.json/lockfile 均零改动。green-resources-manager/src/fun-ui 为既有脏子模块（m），本次未触碰。

---

## 2. 完整生产入口复扫结果（rg 实测，非仅引用设计）

对 src 全量执行 rg（覆盖 useBatchImportCoordinator / GlobalBatchImportHost / openBatchImport / openFromGlobal / openForResourcePage / batchImportCoordinator / batch-import / home-open-batch-import / showBatchImportDialog），得到以下真实生产入口与调用链。

### 2.1 左侧全局导航入口

| 环节 | 文件:行 | 行为 |
|---|---|---|
| 导航项渲染 | src/components/app-shell/AppNavMenu.vue:34-39 | item.action === batch-import 渲染批量导入一级入口，点击/Enter/Space 触发 $emit(batch-import) |
| 侧栏转发 | src/components/app-shell/AppSidebar.vue:26 | @batch-import 转发 $emit(batch-import) |
| App 薄层转发 | src/App.vue:55（绑定 openSidebarBatchImport）、src/App.vue:741-745 | openSidebarBatchImport() → globalBatchImportHostRef()?.openBatchImport() |
| 宿主入口 | src/components/app-shell/GlobalBatchImportHost.vue:120-122 | openBatchImport() → coordinator.openFromGlobal(buildBatchImportTargetPages()) |

调用链：左导航批量导入项 → AppNavMenu.batch-import → AppSidebar.batch-import → App.openSidebarBatchImport → GlobalBatchImportHost.openBatchImport → useBatchImportCoordinator.openFromGlobal（进入目标分类选择步骤）。

### 2.2 首页入口

| 环节 | 文件:行 | 行为 |
|---|---|---|
| 首页卡片 | src/pages/HomeView.vue:43-60（click / enter / space 绑 openBatchImport） | 批量导入卡 |
| 卡片发事件 | src/pages/HomeView.vue:1061-1062 | openBatchImport() → window.dispatchEvent(new CustomEvent(home-open-batch-import)) |
| App 监听（ACCEPT-040 锁定，不迁移） | src/App.vue:1192-1195 注册、1282-1284 清理 | _homeOpenBatchImportHandler → globalBatchImportHostRef()?.openBatchImport() |
| 宿主入口 | GlobalBatchImportHost.vue:120-122 | openBatchImport() → coordinator.openFromGlobal(...) |

调用链：HomeView 批量导入卡 → home-open-batch-import → App._homeOpenBatchImportHandler → GlobalBatchImportHost.openBatchImport → useBatchImportCoordinator.openFromGlobal。

### 2.3 普通资源页工具栏入口

| 环节 | 文件:行 | 行为 |
|---|---|---|
| 工具栏动作 | src/components/GenericResourceView.vue:4385 | item.action === showBatchImportDialog |
| 委托 coordinator | src/components/GenericResourceView.vue:4402 | batchImportCoordinator.openForResourcePage({ pageId, resourceType, existingItems, saveData, notify, targetFolderContext, mgPageId, onCleanup, onImported }) |
| 单一 coordinator 来源 | src/components/GenericResourceView.vue:1453 | const batchImportCoordinator = useBatchImportCoordinator() |

调用链：GRV 工具栏批量导入按钮 → batchImportCoordinator.openForResourcePage(...) → useBatchImportCoordinator（保留当前页面/资源类型/文件夹上下文，进入 scanning→selecting-candidates，不退回全局目标分类选择）。

### 2.4 文件夹上下文入口

| 环节 | 文件:行 | 行为 |
|---|---|---|
| 展开文件夹导入 | src/components/GenericResourceView.vue:1104-1131 | handleExpandedFolderImport → batchImportCoordinator.openForResourcePage({ ... targetFolderContext:{ targetFolderId, syncFolderTags, folderTags }, mgPageId, onCleanup, onImported }) |
| 创建文件夹后自动导入 | src/components/GenericResourceView.vue:1231-1244 | createFolder 成功后 → batchImportCoordinator.openForResourcePage({ ... targetFolderContext:{ targetFolderId: capturedFolderId, syncFolderTags, folderTags: capturedFolderTags }, mgPageId, onCleanup, onImported }) |
| 注册页面导入上下文 | src/components/GenericResourceView.vue:1779-1797 | registerPageContext 携带 folder window 作用域 targetFolderContext.targetFolderId |
| 工具栏（含文件夹窗口作用域） | src/components/GenericResourceView.vue:4396-4410 | resolveImportFolderTarget() → targetFolderContext |

调用链：展开文件夹导入 / 创建文件夹自动导入 / 文件夹窗口工具栏导入 → batchImportCoordinator.openForResourcePage(...)（携带 pageId / resourceType / targetFolderContext / mgPageId，folder context 不被覆盖）。

---

## 3. 四类入口如何消费同一 coordinator

- 四类入口（左导航、首页、资源页工具栏、文件夹）全部经由同一个 useBatchImportCoordinator 单例：
  - 左导航与首页 → App 薄层转发 → GlobalBatchImportHost.openBatchImport → coordinator.openFromGlobal；
  - 资源页与文件夹 → GenericResourceView.batchImportCoordinator.openForResourcePage（useBatchImportCoordinator() 返回同一单例）。
- useBatchImportCoordinator 采用模块级 let singleton + export function useBatchImportCoordinator() { if (!singleton) singleton = create(); return singleton } —— 单例唯一；GlobalBatchImportHost 与 GenericResourceView 都直接复用该单例，未复制 coordinator、未伪造第二套状态。
- 表现统一：左导航/首页打开目标分类选择步骤（openFromGlobal → selecting-target）；资源页/文件夹保留当前页、资源类型与文件夹上下文（openForResourcePage），不退回无上下文的全局选择流程。
- 后续阶段（scanning → selecting-candidates → importing → summary）全部由唯一的 GlobalBatchImportHost 渲染（其内部挂载唯一的 BatchImportDialog）。

---

## 4. GlobalBatchImportHost 的唯一 UI 所有权证据

1. 唯一宿主组件：rg 生产 .vue 仅 GlobalBatchImportHost.vue 出现 import BatchImportDialog；页面中没有第二个 BatchImportDialog。
2. 覆盖层节点归属：.batch-import-overlay 只出现在 GlobalBatchImportHost.vue（selecting-target 阶段，宿主自身节点）与 BatchImportDialog.vue（该共享对话框自身覆盖层，且仅由宿主在非 selecting-target 阶段挂载）。二者通过宿主 v-if 互斥，任一时刻至多一个覆盖层节点。
3. App.vue 无内联覆盖层：rg 确认 App.vue 不含 batch-import-overlay、不含 batchImportCoordinator.state.visible 且 phase === selecting-target、不含 _setupBatchImportModal / _teardownBatchImportModal / document.addEventListener(keydown)；宿主挂载与薄层转发是 App.vue 仅剩的职责。
4. 运行期单一节点：CDP 与 Vitest 均确认打开后 document.querySelectorAll(batch-import-overlay) 数量恒为 1。

---

## 5. 重复打开幂等证据

- coordinator.openFromGlobal 首行 if (active) return false；openForResourcePage 同样 if (active) { notify; return false } —— 流程已打开时再次触发不创建第二套状态、不覆盖正在进行的上下文。
- 测试（round23-batch-import-entry-unification.spec.ts）：
  - 已打开时再次触发首页与侧栏入口 → 覆盖层仍为 1 个，state.operationId 不变，phase 仍为 selecting-target；
  - 首页与左导航快速连续触发 → 仍 1 个覆盖层，ESC 单次关闭；
  - 关闭后再次打开 → 覆盖层重新出现，阶段回到 selecting-target。
- 宿主 ESC 监听在 onMounted 只注册一次；焦点陷阱/背景隔离在 phase watcher 的 selecting-target 进入/退出时成对 setup/teardown（含快速 打开→关闭→再打开 先停用残留旧循环的防护），不会重复安装焦点陷阱或 ESC 监听。

---

## 6. 资源页与 folder context 保留证据

- GenericResourceView.vue 使用 openForResourcePage，未使用 openFromGlobal / onTargetPageSelected（测试断言 not.toContain(openFromGlobal)。
- 三处 openForResourcePage 调用点（工具栏 / 展开文件夹导入 / 创建文件夹自动导入）均携带 pageId、resourceType、targetFolderContext（targetFolderId / syncFolderTags / folderTags）与 mgPageId。
- 行为测试：openForResourcePage 后 state.targetPageId、state.mgPageId、state.targetFolderContext 均正确保留；openFromGlobal 后 state.targetFolderContext === null（全局入口从零开始，不误带 folder context）。

---

## 7. 冻结文件零修改证据

| 文件 | 证据（git status --short 与源码不变式） |
|---|---|
| src/App.vue | 零改动；源码不变式：仍挂载 GlobalBatchImportHost、绑定 openSidebarBatchImport、home-open-batch-import 注册/注销各一次、无内联覆盖层/重复处理器 |
| src/components/GenericResourceView.vue | 零改动；仍 const batchImportCoordinator = useBatchImportCoordinator()（单一来源），无 openFromGlobal |
| src/composables/useBatchImportCoordinator.ts | 零改动；单例 / 锁定语义 / 上下文保留契约不变 |
| src/services/BatchImportService.ts | 零改动；仍由 coordinator 唯一消费（from ../services/BatchImportService、executeBatchImport），coordinator 未复制第二套服务实现 |
| src/components/BatchImportDialog.vue | 零改动（本轮原则上只读，23B-02 再处理扫描/冲突） |

---

## 8. 右栏无导入分类器证据

- rg 扫描 src/components/library-shell/ResourceContextPanel.vue、src/components/DetailPanel.vue、src/components/recommendation/RecommendationSection.vue、src/components/library-shell/ResourcePackageCardShell.vue、src/components/library-shell/LibraryPageFrame.vue：批量导入语义（batch-import / batchImport / BatchImport）命中 0。
- 测试断言：右栏引导态文本不含目标分类；右栏（ResourceContextPanel 引导态）无 .batch-import-overlay。
- 右栏折叠（rightOpen=false 默认）时，左导航与首页入口仍可打开导入流程（CDP：right=collapsed 且 overlay=1；覆盖层为独立宿主节点，不嵌套在右栏面板内）。

---

## 9. 视觉、焦点、ESC、窄窗与响应式证据

- 独立工作流视觉：目标分类选择覆盖层现为 步骤徽章（第 1 步）+ 标题（批量导入）+ 当前步骤上下文条（选择目标分类）+ 关闭按钮；标题/步骤上下文/关闭入口齐备；覆盖层 position: fixed 铺满并覆盖主内容与右栏，内容居中，不嵌入右栏。
- 主题 token：全部使用既有变量（--bg-secondary、--border-color、--radius-xl、--shadow-medium、--text-secondary、--accent-color、--bg-tertiary 等）与毛玻璃/边框/阴影；不改变 A/B/D 主题业务。
- 目标分类列表状态：hover（--bg-sidebar-hover + 边框强调）、:focus-visible（3px outline + box-shadow）、:active、以及 .is-selected（键盘当前项）四态明确。
- 焦点 / ESC：宿主持有唯一 ESC 治理（onMounted 注册 document keydown）；phase watcher 在 selecting-target 进入/退出时 setup/teardown 焦点陷阱与背景隔离并恢复焦点；关闭/ESC/遮罩/焦点恢复行为延续。
- 窄窗与响应式：.batch-import-content 宽度 min(92vw, 680px)、max-height min(85vh, 720px)，body 为唯一纵向滚动区，窄窗不产生横向滚动；CDP 在 500px 视口下确认 documentElement.scrollWidth (489) <= innerWidth (500)、覆盖层 scrollWidth (489) <= clientWidth (489)。

---

## 10. 验证结果

### 10.1 TypeScript
npx tsc --noEmit --pretty false：exit 0 / 0 diagnostics。

### 10.2 定向测试（全部通过）
| 测试 | 结果 |
|---|---|
| round23-batch-import-entry-unification.spec.ts（新增） | 24 passed |
| round23-app-shell-global-dialog-host-componentization.spec.ts | 通过 |
| fix1-batch-import-overlay.spec.ts | 通过 |
| fix2-modal-focus.spec.ts | 通过 |
| fix3-esc-handler-regression.spec.ts | 通过 |
| useBatchImport-concurrency.spec.ts | 通过 |
| batch-import-dialog.spec.ts | 通过 |
| batch-import-service.spec.ts | 通过 |
| folder-create-import.spec.ts | 通过 |
| round23-app-shell-navigation-componentization.spec.ts / nav-icon-integration.spec.ts / home-workspace-shell.spec.ts | 通过 |

（第一组定向 12 files / 177 passed；入口相关回归 8 files / 224 passed；后 ABI 恢复后抽样 9 files / 131 passed。）

### 10.3 全量测试
npm run test:run -- --silent=passed-only：284 passed / 1 failed（recommendation-performance.spec.ts，PERF-02/03/12 计时预算）/ 4 skipped（285 files）；5735 passed / 3 failed / 4 skipped（5742 tests）。唯一失败为既有推荐引擎性能计时抖动（本机机器负载噪声），与本轮零相关；按 ACCEPT-034/035 判例隔离复跑该文件 14/14 passed。推荐引擎未触碰。

### 10.4 Build
npm run build：exit 0（968 modules，约 7.47s；后 ABI 恢复后再次构建 exit 0）。

### 10.5 Emoji 门禁
node scripts/check-ui-emoji.js：exit 0（正式 UI 无 Emoji/符号图标）。

### 10.6 git diff --check
git diff --check：exit 0（仅 LF→CRLF 换行提示，与历次一致；本轮无 JS 修改，node --check 不适用）。

---

## 11. Electron smoke / CDP 结果

### 11.1 Electron smoke（真实 Electron，独立临时数据根）
npm run electron:smoke：PASS。
- app-ready（electron 29.4.6 / node 20.9.0）、db-ready（0→7）、window-created、page-loaded（dist/index.html，preloadPresent=true，235 个 preload 键）。
- 真实 SaveData/database.db 前后 SHA-256、大小、mtime 完全一致（a332b1769f392c0c1e7d83454efc627053e3592fc4da7bcb05131df94ae90d2f / 446464 / 同一 mtime）。
- 临时数据根已清理；渲染进程 console error 计数 0；应用正常退出（exit 0）。

### 11.2 CDP 交互抽样（真实 Electron + 临时数据根，驱动真实渲染进程）
临时脚本（已删除）经 CDP 驱动真实应用，全部通过：
| 检查 | 结果 |
|---|---|
| 启动遮罩（.loading-overlay）消失 | PASS |
| 侧栏批量导入入口打开独立居中覆盖层（CLICKED） | PASS |
| 覆盖层相对窗口居中（content 中心 dx=0, dy=-20） | PASS |
| 首页入口（home-open-batch-import）打开同一流程 | PASS（overlay=1） |
| 重复触发不出现第二个覆盖层 | PASS（overlay 恒 1） |
| 窄窗（500px 视口）无横向溢出 | PASS（docScroll 489 ≤ inner 500；overlayScroll 489 ≤ client 489） |
| ESC 正常关闭 | PASS |
| 关闭后再次打开正常 | PASS（overlay=1） |
| 右栏折叠（right=collapsed）时入口仍可用 | PASS（overlay=1） |
| 控制台无新增错误 | PASS（errors=[]） |

CDP 临时脚本与临时数据根已清理；未访问真实 SaveData。

### 11.3 ABI 恢复
Electron 验证后执行 npm run rebuild:node（exit 0）恢复 Node ABI；随后重跑 Vitest 抽样（9 files / 131 passed）与 Build（exit 0，968 modules）。

---

## 12. 数据与安全核对

| 项 | 结果 |
|---|---|
| 真实 SaveData/database.db SHA-256 | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F（前后一致） |
| 大小 | 446464 bytes（前后一致） |
| UTC mtime | 2026-08-23T08:43:58.4133014Z（前后一致） |
| Backups | 670 files / 65863680 bytes（前后一致） |
| pet-data.json | 不存在 |
| 临时目录 | 本轮产生的 grm-smoke-* / grm-cdp-* 临时根均已清理；无新增 smoke/CDP/tmp/截图/日志/bak/orig/rej 产物 |
| 历史临时目录 | grm-abi-probe-*（12 个）、grm-pet-visual-*、grm-round23-accept-* 等为此前验收阶段所留，未改动 |
| src/fun-ui | 既有脏嵌套工作区保持（m），未触碰 |
| 桌宠冻结区 | 零改动 |
| Git HEAD | cad293effbe165940ef49351d68a8e0fd2279abd（实施前后不变） |
| origin.pushurl | DISABLED |
| push.default | nothing |

禁止项核对：未执行 reset / checkout / restore / clean / stash；未覆盖用户修改；未安装依赖（未 npm install / npm ci）；未 commit / push / publish / 创建 PR / 修改 remote 配置。

---

## 13. 明确未进入事项

- 未进入 23B-02（批量导入扫描冲突与资源分组流程）：未重画扫描冲突/分组界面，未改 BatchImportDialog 的扫描/冲突业务。
- 未进入 23B-03（批量导入元数据 Tag 确认与结果摘要）：未改元数据/Tag/结果摘要界面。
- 未修改 src/App.vue、GenericResourceView、useBatchImportCoordinator 状态机/公开语义、BatchImportService、Electron main/preload/IPC、数据库/仓储/迁移、路由、主题资产、资源卡/详情栏/推荐、分类中心、桌宠、fun-ui、tsconfig/package.json/lockfile。
- 未 commit、未 push、未 publish、未创建 PR、未修改远程配置。
- 未自行标记验收通过。

---

## 14. 下一任务（待 Codex 验收）

验收通过后下一唯一任务：第23阶段｜批量导入扫描冲突与资源分组流程（23B-02）。Round 23B 全程冻结 App.vue。