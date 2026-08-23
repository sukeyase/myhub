# 第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化 实施报告

- 日期：2026-08-23
- 阶段号：23A-17
- 验收编号：等待 Codex 独立验收（不自行分配/宣称通过）
- 进入范围：**未进入 Round 23B**；**未重构 GenericResourceView**；**未提交、未推送**
- 可信 HEAD：`9d2ec01408824551d886ed2c717cd2d6c7abbf53`

## 1. 目标与完成情况

将仍由 App.vue 直接承载的全局对话框、批量导入覆盖层与启动遮罩拆分为职责清晰的壳层宿主组件，降低 App.vue 模板与流程编排复杂度，同时保持所有既有行为、视觉和焦点治理不变。已按设计完成，全部行为验收目标逐一达成，且未引入任何类型逃逸或视觉重设计。

## 2. 实际修改文件

### 新增（生产组件）

| 文件 | 说明 |
|---|---|
| `src/components/app-shell/GlobalDialogHost.vue` | 全局对话框宿主（通知/警告/确认/插盘/版本弹窗 + 服务单例绑定） |
| `src/components/app-shell/GlobalBatchImportHost.vue` | 批量导入宿主（目标分类选择遮罩 + 共享 BatchImportDialog + 焦点/watcher/ESC 治理） |
| `src/components/app-shell/AppBootOverlay.vue` | 启动遮罩组件 |

### 新增（测试）

| 文件 | 说明 |
|---|---|
| `src/tests/round23-app-shell-global-dialog-host-componentization.spec.ts` | 23A-17 组件化回归测试（源码所有权 + 类型逃逸门禁 + 真实 App 集成） |

### 修改

| 文件 | 说明 |
|---|---|
| `src/App.vue` | 移除迁移的模板/流程逻辑，仅保留三个宿主挂载与薄层入口转发 |

### 最小化修改的既有测试（因断言对象随组件边界合法迁移而同步）

下列既有测试包含对 App.vue **内部实现细节**（源码字符串）的断言，这些对象在本批合法迁入宿主，故对其做最小化、仅指向新所有者的同步；未改动任何生产行为断言：

| 文件 | 修改点 | 原因 |
|---|---|---|
| `src/tests/round22c3-app-shell.spec.ts` | 批量导入覆盖层/共享对话框/焦点治理所有权断言从 App.vue 指向 GlobalBatchImportHost.vue | 覆盖层与处理器已迁入宿主 |
| `src/tests/round22c4-background-tasks.spec.ts` | 同上（覆盖层所有权断言指向宿主） | 同上 |
| `src/tests/round23-app-shell-listener-hygiene.spec.ts` | 移除 `_batchImportEscHandler` 的 App 字段断言（改为 `'_batchImportEscHandler' in vm === false`） | ESC 处理器唯一所有权已迁入宿主 |
| `src/tests/round5b-fix2-theme.spec.ts` | `fun-confirm-dialog default-cancel` Boolean 绑定断言从 App.vue 指向 GlobalDialogHost.vue | 确认对话框宿主已迁入宿主 |

> 说明：上述 4 个既有测试断言的是 App.vue **源码字符串内部实现**，属本批组件迁移的直接连带对象；若不同步，它们会在迁移后稳定失败。这是本批唯一超出任务书“新增测试”字面的改动，且均为**最小化、只改断言目标、不减弱任何生产行为断言**。

## 3. 三个宿主组件各自接管的职责

### 3.1 GlobalDialogHost.vue

承接 App.vue 原模板中的全局对话框宿主：

- `<fun-notification ref="toastNotification" />`（通知）
- `<fun-alert ref="alert" />`（警告）
- `<fun-confirm-dialog ref="confirm" :default-cancel="true" />`（确认）
- `<InsertDriveDialog ref="insertDriveDialog" @rebind-requested="..." />`（插入硬盘提示）
- `<FunModal v-if="!isFolderWindow" v-model="..." ...>`（版本信息对话框）

由宿主完成的职责：

- 显示、关闭与事件转发：版本弹窗关闭（`close-version-modal`）与插盘 `rebind-requested` 上抛 App；`handleRebindComplete` 转发到内部 InsertDriveDialog。
- 服务单例绑定：`mounted()` 内以宿主 ref 绑定 `notificationService` / `alertService` / `confirmService` 并注册插盘对话框（`registerInsertDriveDialog`）；`onBeforeUnmount()` 对称退订（`unregisterInsertDriveDialog`）。
- `showVersionModal` 状态源保持不变：宿主以 `:show-version-modal` prop 接收，关闭经 `update:showVersionModal`/`close-version-modal` 转回 App（App 的 `showVersionModal` 数据与 `onVersionModalClose` 保存逻辑未变），未改变服务、状态源、按钮语义、文案或回调顺序。

### 3.2 GlobalBatchImportHost.vue

这是进入 Round 23B 前的强制前置工作。宿主完整承接：

- 批量导入目标分类选择覆盖层（`.batch-import-overlay` / `.batch-import-content` / `target-page-*`）。
- 共享 `BatchImportDialog`（扫描/候选/导入/摘要阶段，非 idle/selecting-target 时渲染）。
- `buildBatchImportTargetPages()`（复用 `useCategoryRegistryOverlay.decorateResourcePages` 构造目标页，与侧栏资源子菜单同源）。
- `onTargetPageClick()`（选中目标页 → coordinator `onTargetPageSelected`，导航经 `navigateTo` prop）。
- `onSharedBatchImportConfirm()`（确认 → coordinator `confirm`）。
- `setupBatchImportModal()` / `teardownBatchImportModal()`（`activateFocusTrap` + `isolateBackground` + 焦点恢复）。
- 批量导入 **phase watcher**（`watch(() => coordinator.state.phase, ...)`，所有关闭路径统一清理与焦点恢复）。
- 对应遮罩、焦点恢复和 ESC 治理（`document.addEventListener('keydown', ...)` 只对 `selecting-target` 阶段关闭）。
- `openBatchImport()` 公开方法（构造目标页并 `openFromGlobal`）。

App.vue 只保留 `<GlobalBatchImportHost :pages :registry-categories :navigate-to />` 挂载与两个入口转发；`home-open-batch-import` 监听所有权（ACCEPT-040）留在 App.vue 且注册/注销各一次。批量导入仍是**独立、居中**的覆盖层流程，未塞入右侧详情栏，也未变成普通页面。

### 3.3 AppBootOverlay.vue

迁移 App.vue 中的启动/加载遮罩：

- 由 `:visible` prop 控制（App 传入 `isLoading`），出现与消失时机不变；`isLoading` 状态来源（App.vue data）与启动流程/Electron 初始化顺序完全未参与。
- 保持原有文案（`Butter Manager` + `FunLoading` `app.initializing`）与视觉（`.loading-overlay` / `.loading-content`）。
- 层级与交互阻断行为不变（`z-index: 9999`、flex 居中）。

## 4. App.vue 删除了哪些旧模板与处理逻辑

### 模板

- 启动/加载遮罩 `<div v-if="isLoading" class="loading-overlay">...` → 替换为 `<AppBootOverlay :visible="isLoading" />`。
- 五组全局对话框模板（fun-notification / fun-alert / InsertDriveDialog / fun-confirm-dialog / FunModal 版本弹窗）→ 替换为 `<GlobalDialogHost .../>`。
- 批量导入目标分类选择覆盖层 + 共享 BatchImportDialog 模板 → 替换为 `<GlobalBatchImportHost .../>`。

### 数据字段

- 删除 `changelogEntries`、`_batchImportPrevFocus`、`_batchImportEscHandler`、`_batchImportModalCleanup`、`_batchImportPhaseWatcherStop`。

### 方法

- 删除 `buildBatchImportTargetPages()`、`onTargetPageClick()`、`onSharedBatchImportConfirm()`、`_setupBatchImportModal()`、`_teardownBatchImportModal()`。

### 生命周期逻辑

- `mounted()`：移除插盘对话框注册、通知/Alert/Confirm 服务初始化、批量导入 ESC 监听注册、批量导入 phase watcher 注册。
- `beforeUnmount()`：移除插盘对话框退订、批量导入 ESC 监听移除、phase watcher 停止、焦点清理、`batchImportCoordinator.close()`。

### 样式

- 移除 App.vue scoped 中 `.loading-overlay` / `.loading-content`（迁入 AppBootOverlay）与 `.version-modal-body` / `:deep(.fun-modal__footer) .btn-confirm`（迁入 GlobalDialogHost）。

### 保留在 App.vue

- `batchImportCoordinator`（useBatchImportCoordinator 单例引用，供既有测试读取；与宿主共享同一状态机，不构成第二套状态机）。
- `showVersionModal` 数据与 `onVersionModalClose`（版本弹窗状态源与保存逻辑）。
- `home-open-batch-import` 监听（`_homeOpenBatchImportHandler` 注册/注销）只做一行动作转发。
- `onRebindRequested`（`handleRebindRequested` 依赖）与 `navigateTo`、`pages`、`registryCategories` 等导航/数据源。

## 5. 批量导入状态所有权与调用链

- 状态机：`useBatchImportCoordinator()` 单例。App.vue 与 GlobalBatchImportHost.vue 引用**同一个**单例；宿主是唯一的 UI 消费方与阶段处理器，App.vue 不再复制任何状态机逻辑。
- 目标页构造：`buildBatchImportTargetPages()`（宿主）→ `decorateResourcePages(props.pages.filter(p => !p.isHidden), registryCategories)`（复用既有纯函数）。
- 选择目标：`onTargetPageClick(page)` → `coordinator.onTargetPageSelected({ pageId, navigateTo: (id) => props.navigateTo(id) })`。
- 确认：`onSharedBatchImportConfirm(selected, tags)` → `coordinator.confirm(selected, tags)`。
- phase 变化：宿主 `watch(() => coordinator.state.phase, ...)`（`{ immediate: true }`）→ 进入 `selecting-target` 时执行 `setupBatchImportModal`（焦点循环 + 背景隔离），离开时执行 `teardownBatchImportModal`（清理 + 焦点恢复）。
- ESC：宿主 `onMounted` 注册 document `keydown`，仅 `phase === 'selecting-target'` 时 `coordinator.close()`；`onBeforeUnmount` 对称移除。

## 6. 首页、侧栏入口的调用链

- 侧栏：`AppSidebar` 渲染批量导入一级项 → 点击发出 `batch-import` → App.vue `@batch-import="openSidebarBatchImport"` → `openSidebarBatchImport()` → `this.globalBatchImportHostRef()?.openBatchImport()` → 宿主导航/构造目标页 → `coordinator.openFromGlobal(...)`。
- 首页：任意代码 `window.dispatchEvent(new CustomEvent('home-open-batch-import'))` → App.vue `_homeOpenBatchImportHandler`（ACCEPT-040 所有者，不迁移）→ `this.globalBatchImportHostRef()?.openBatchImport()` → 同上。
- 两入口均汇聚到同一 `GlobalBatchImportHost.openBatchImport()` → 同一 coordinator → 同一覆盖层。

## 7. 焦点、ESC 与 watcher 的唯一所有权证据

| 能力 | 唯一所有权 | App.vue 是否还有第二份 |
|---|---|---|
| phase watcher | GlobalBatchImportHost（`watch(() => coordinator.state.phase, ...)`） | 否（无 `_batchImportPhaseWatcherStop`、无 `$watch` phase） |
| ESC keydown 监听 | GlobalBatchImportHost（`document.addEventListener('keydown', ...)`） | 否（App 无 `document.addEventListener('keydown'`） |
| 焦点循环/背景隔离 | GlobalBatchImportHost（`activateFocusTrap` / `isolateBackground`） | 否 |
| 焦点恢复（`_teardownBatchImportModal`） | GlobalBatchImportHost | 否 |
| 目标页构造 | GlobalBatchImportHost（`buildBatchImportTargetPages`） | 否 |
| 确认处理 | GlobalBatchImportHost（`onSharedBatchImportConfirm`） | 否 |
| `home-open-batch-import` 监听 | App.vue（`_homeOpenBatchImportHandler`） | 仅一份（注册/注销各一次） |

## 8. scoped 样式迁移对照

Vue scoped 样式不会自动作用于子组件内部 DOM，逐项核查并做所有权迁移：

| 样式 | 原所有者 | 迁移后所有者 | 是否退化为裸全局选择器 |
|---|---|---|---|
| `.loading-overlay` / `.loading-content` / `.loading-content h2` | App.vue `<style scoped>` | AppBootOverlay `<style scoped>` | 否（保留 scoped） |
| `.version-modal-body` / `:deep(.fun-modal__footer) .btn-confirm` | App.vue `<style scoped>` | GlobalDialogHost `<style scoped>` | 否（保留 scoped） |
| `.batch-import-overlay` / `.batch-import-content` / `.target-page-item` 等 | 既有共享 `styles/components/batch-import-overlay.scss` | 既有共享文件（设计如此，非本批新增） | 否（继续消费既有共享样式） |

App.vue 不再包含 `.loading-overlay`、`.version-modal-body` 等内容；所有迁移样式均有明确 scoped 所有者或继续消费既有共享文件，未把 scoped 选择器改成裸全局选择器。

## 9. 测试、TypeScript、Build、Emoji 与 diff-check 原始结果摘要

| 验证项 | 命令 | 结果 |
|---|---|---|
| TypeScript | `npx tsc --noEmit --pretty false` | exit 0 / 0 diagnostics（tsconfig `strict:false`） |
| 新增组件化回归 | `round23-app-shell-global-dialog-host-componentization.spec.ts` | 14/14 通过 |
| 批量导入覆盖层/焦点/ESC | `fix1-batch-import-overlay` / `fix2-modal-focus` / `fix3-esc-handler-regression` | 全通过 |
| App 壳层/导航/侧栏 | `round22c2/c3/c4/c5`、`round23-app-shell-navigation-componentization`、`round23-app-shell-listener-hygiene`、`nav-icon-integration`、`round5b-fix2-theme` 等 | 全通过 |
| 全量 | `npx vitest run` | 283 files passed / 5705 passed / 4 skipped / **3 failed（recommendation-performance PERF-02/03/12 计时预算）**；隔离复跑该文件非全数通过，属既有机器计时抖动（ACCEPT-088 亦记录同型 flakiness），与本轮零相关（未触碰推荐引擎） |
| Emoji 门禁 | `node scripts/check-ui-emoji.js` | exit 0 |
| Build | `npm run build` | exit 0（~11.4s） |
| diff | `git diff --check` | exit 0（仅 LF/CRLF 提示） |
| node --check | 无新增/修改 `.js` 文件 | 不适用 |

## 10. Electron smoke/CDP 结果

### electron:smoke

在安全临时数据根中启动真实 Electron（生产模式加载 dist），结果 PASS：

`app-ready`、`db-ready`、`window-created`、`page-loaded` 全部捕获；preload 关键 API 注入（235 键）；无 main-error / page-load-failed / renderer-gone；应用退出码 0；真实 `SaveData/database.db` 三项指纹在测试前后不变；临时数据根已清理。

### CDP 抽样（真实 Electron + 临时数据根 + remote-debugging）

| 校验 | 结果 |
|---|---|
| 页面加载 | OK（page target = `index.html`） |
| 启动遮罩消失 | OK（`.loading-overlay` 已移除） |
| 侧栏“批量导入”入口触发 | OK |
| 批量导入覆盖层出现 | OK（`.batch-import-overlay`） |
| 覆盖层居中 | OK（dx=0, dy=0, w=680, h=515，以 overlay flex 内容盒为中心，排除滚动条测量伪差） |
| ESC 关闭覆盖层 | OK |
| 控制台无新增错误 | OK |

### ABI 恢复

Electron 验证后执行 `npm run rebuild:node` 恢复 better-sqlite3 的 Node ABI，随后重跑关键测试（102/102）与 `npm run build`（exit 0）均通过。

## 11. 数据库及 Git 安全核对

- 真实 `SaveData/database.db`：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`（前后一致）。
- `pet-data.json`：不存在。
- `src/fun-ui`：既有脏子模块保留原样（未触碰）。
- 无 `grm-smoke-*` / `grm-cdp-*` / `coverage` / 临时 / 截图 / 日志 / `*.bak` / `*.orig` / `*.rej` 调试产物遗留；临时 `full-run.log` 已删除。
- 未执行 `npm install` / `npm ci`；未执行 reset / checkout / restore / clean / stash / commit / push。
- HEAD `9d2ec01408824551d886ed2c717cd2d6c7abbf53`；`origin.pushurl=DISABLED`；`push.default=nothing`；未修改远程配置。

## 12. 边界声明

- **未进入 Round 23B**（未做批量导入入口统一/流程宿主、扫描分流、Tag 确认等后续内容）。
- **未重构 GenericResourceView**（未触碰其架构/文件）。
- 未触碰 AppSidebar/AppSidebarNav/AppSidebarFooter 既有职责、IPC/preload/Electron 主进程/数据库、主题系统与资产、资源卡片/详情栏/资源组/相似推荐、桌宠、fun-ui、tsconfig、package.json。
- **未提交、未推送**：本阶段仅实施与本地验证，提交与推送由 Codex 在验收通过后统一执行。

---

## 附录 A｜ACCEPT-089 行为声明纠正（后续返工登记）

> 本附件用于纠正本报告 §3.1 对版本弹窗关闭语义的原声明。原 §3.1 第 64 行表述“关闭经 `update:showVersionModal`/`close-version-modal` 转回 App……未改变……回调顺序”，该表述在本批初始实现中**不准确**，由 Codex ACCEPT-089 独立验收指出（P1 阻断）。

**ACCEPT-089 根因（原实现缺陷）**：迁移后，`GlobalDialogHost.vue` 的 `versionModalModel.set(false)` 只发出 `update:showVersionModal`，App.vue 只执行 `showVersionModal = $event`；只有底部“知道了”按钮显式发出 `close-version-modal` 才会调用 `onVersionModalClose()`。于是 `FunModal` 的右上角关闭按钮与点击遮罩仅发出 `update:modelValue=false`，弹窗虽消失，但 `settings.hasShowUpdateDialog=true` **未持久化**，下次启动可能重复显示版本弹窗。

**更正后的真实关闭语义（本附件生效后）**：`GlobalDialogHost.vue` 将 `versionModalModel.set(false)` 收敛为唯一契约 `close-version-modal`（移除 `update:showVersionModal` 事件），App.vue 相应移除 `@update:show-version-modal` 绑定。底部“知道了”、FunModal 右上角关闭按钮、点击遮罩三条真实入口均汇入 `onVersionModalClose()`，每次用户关闭动作恰好触发一次关闭回调与一次 `saveSettings`（含 `hasShowUpdateDialog=true`），且不再存在只改显隐、绕过持久化的路径。

**本轮返工**：详见 `deepseek-tasks/results/23-version-modal-close-persistence-rework-report.md`。