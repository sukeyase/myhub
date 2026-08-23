# 第23阶段｜版本弹窗关闭持久化语义修复 返工报告

- 日期：2026-08-24
- 阶段号：23A-17 返工（关闭 ACCEPT-089 P1）
- 验收编号：等待 Codex 独立重新验收（不自行宣称通过）
- 进入范围：**未进入 Round 23B**；**未修改批量导入宿主、启动遮罩、GenericResourceView、FunModal 通用组件**；**未提交、未推送**
- 可信 HEAD：`9d2ec01408824551d886ed2c717cd2d6c7abbf53`

## 1. ACCEPT-089 根因复述

迁移前，版本弹窗的 `update:model-value` 会调用 App.vue 的 `onVersionModalClose()`；该方法同时负责：1) `showVersionModal = false`；2) 读取 settings；3) 设置 `settings.hasShowUpdateDialog = true`；4) 保存 settings；5) 保存失败时收敛为既有 warning，不阻断关闭。

迁移后：

- `GlobalDialogHost.vue` 的 `versionModalModel.set(false)` 只发出 `update:showVersionModal`；
- App.vue 的 `@update:show-version-modal` 只执行 `showVersionModal = $event`；
- 只有底部“知道了”按钮显式发出 `close-version-modal` 才调用 `onVersionModalClose()`；
- `FunModal` 的右上角关闭按钮和点击遮罩都只发出 `update:modelValue=false`。

结果是右上角与遮罩两条入口关闭时不再调用 `onVersionModalClose()`，不持久化 `hasShowUpdateDialog=true`，下次启动可能重复显示版本弹窗。

## 2. 实际修改文件

| 操作 | 文件 | 改动 |
|---|---|---|
| 修改 | `src/components/app-shell/GlobalDialogHost.vue` | `versionModalModel.set(false)` 收敛为发出 `close-version-modal`；从 `defineEmits` 移除 `update:showVersionModal` 事件与相关注释 |
| 修改 | `src/App.vue` | 移除 `@update:show-version-modal="showVersionModal = $event"` 绑定（仅此一处最小修改） |
| 修改 | `src/tests/round23-app-shell-global-dialog-host-componentization.spec.ts` | 新增 Part D（真实 GlobalDialogHost + 真实 FunModal 组件行为测试，6 例） |
| 修改 | `deepseek-tasks/results/23-app-shell-global-dialog-host-componentization-report.md` | 追加附录 A 纠正原行为声明 |
| 修改 | `deepseek-tasks/CURRENT-STATE.md` | 状态改为“已实施，等待 Codex 独立重新验收” |
| 新增 | `deepseek-tasks/results/23-version-modal-close-persistence-rework-report.md` | 本报告 |

未修改：`GlobalBatchImportHost.vue`、`AppBootOverlay.vue`、`AppSidebar` 及导航组件、`BatchImportDialog`、`useBatchImportCoordinator`、`GenericResourceView.vue`、`HomeView.vue`、Electron main/preload/IPC、数据库/迁移/Repository、主题/资源卡片/详情栏/推荐、`FunModal.vue` 等 fun-ui 通用组件、tsconfig、package.json、lockfile、桌宠/`src/fun-ui`。

## 3. 修复前后三条关闭调用链

### 3.1 修复前（有缺陷）

| 入口 | 事件链 | 是否调用持久化 |
|---|---|---|
| 底部“知道了” | `.btn-confirm` @click → `emit('close-version-modal')` → App `onVersionModalClose()` | 是 |
| FunModal 右上角关闭 | FunModal `close()` → `update:modelValue=false` → 宿主 `versionModalModel.set(false)` → `update:showVersionModal` → App `showVersionModal = $event` | **否（只改显隐）** |
| 点击遮罩 | FunModal `@mousedown.self="close"` → 同上 | **否（只改显隐）** |

### 3.2 修复后（唯一关闭契约）

| 入口 | 事件链 | 是否调用持久化 |
|---|---|---|
| 底部“知道了” | `.btn-confirm` @click → `emit('close-version-modal')` → App `onVersionModalClose()` | 是 |
| FunModal 右上角关闭 | FunModal `close()` → `update:modelValue=false` → 宿主 `versionModalModel.set(false)` → **`emit('close-version-modal')`** → App `onVersionModalClose()` | 是 |
| 点击遮罩 | FunModal `@mousedown.self="close"` → 同上 | 是 |

三条入口全部汇入 `GlobalDialogHost` 的唯一关闭契约 `close-version-modal`，由 App.vue `@close-version-modal="onVersionModalClose"` 统一执行“关闭 + 持久化”。

## 4. 如何保证一次关闭只保存一次

- `close-version-modal` 是**唯一**关闭事件：宿主不再发出 `update:showVersionModal`，App.vue 移除该绑定，因此不存在“一次关闭同时触发 `update` 与 `close`”的双路径。
- 底部按钮直接 `emit('close-version-modal')`，不经过 v-model；右上角/遮罩经过 FunModal `update:modelValue=false` → `v-model="versionModalModel"` → `versionModalModel.set(false)` → 单次 `emit('close-version-modal')`。三者相互排斥，每次用户关闭动作**恰好一次** `close-version-modal`。
- `onVersionModalClose()` 内部：先同步置 `showVersionModal = false`（弹窗关闭），再 `await loadSettings()` → `hasShowUpdateDialog = true` → `await saveSettings()`。每次关闭动作 `loadSettings`/`saveSettings` 各恰好一次。测试以 `mockClear()` 清空启动期 init 产生的设置读写后逐项断言一次调用。

## 5. 保存成功与失败路径

### 保存成功

`onVersionModalClose()`：`showVersionModal = false` → `loadSettings()` 返回 settings → `settings.hasShowUpdateDialog = true` → `saveSettings(settings)`。弹窗关闭，`hasShowUpdateDialog` 持久化为 true，下次启动不再显示。

### 保存失败

`saveSettings` 抛错/拒绝 → 被 `onVersionModalClose()` 的 `try/catch` 捕获 → `console.warn('保存 hasShowUpdateDialog 失败:', error)`（既有收敛行为）。弹窗仍然关闭（`showVersionModal = false` 已在 await 前同步执行），`saveSettings` 只被调用一次，无 unhandled rejection，不重复保存。测试用 `vi.mocked(saveSettings).mockRejectedValueOnce(...)` 验证。

## 6. 真实组件行为测试证据

`round23-app-shell-global-dialog-host-componentization.spec.ts` 新增 Part D，以**真实 GlobalDialogHost + 真实 FunModal**（`VERSION_STUBS` 不 stub FunModal）挂载 App（内存路由 + mock electronAPI + SaveManager 钩子），覆盖：

1. `showVersionModal=true` 时版本弹窗真实出现（`.fun-modal__overlay` / `.btn-confirm`）。
2. 点击 `.btn-confirm`：App 持久化关闭回调（`loadSettings`）恰好一次，`saveSettings` 恰好一次，保存内容 `hasShowUpdateDialog === true`。
3. 点击 `.fun-modal__close`：同样恰好一次关闭回调与一次保存。
4. 对 `.fun-modal__overlay` 做真实 self mousedown：同样恰好一次关闭回调与一次保存。
5. 点击 `.fun-modal__content`（内容区）不得触发遮罩关闭（`.self` 守卫），弹窗保持打开、不保存。
6. 保存失败：弹窗仍关闭，`saveSettings` 恰好一次，`console.warn` 被调用（收敛），`process.on('unhandledRejection')` 捕获数 0。
7. `isFolderWindow=true` 时不渲染 FunModal（`.fun-modal__overlay` / `.btn-confirm` / `.fun-modal__close` 均不存在）。
8. 类型逃逸 AST 门禁继续扫描三个宿主生产文件、App.vue 与测试自身，并含自探针（拒绝 `as any` / `as unknown as` / `@ts-ignore` / `@ts-nocheck`，放过明确非 any/unknown 断言与字符串/注释中的术语）。

定向运行：`npx vitest run src/tests/round23-app-shell-global-dialog-host-componentization.spec.ts` → **20/20 通过**（含原 14 例 + 新增 6 例）。

## 7. TypeScript、定向、全量、Build、Emoji、diff check 结果

| 项 | 命令 | 结果 |
|---|---|---|
| TypeScript | `npx tsc --noEmit --pretty false` | exit 0 / 0 diagnostics |
| 增强组件化回归 | `round23-app-shell-global-dialog-host-componentization.spec.ts` | 20/20 |
| 版本弹窗/设置保存/App 壳层定向 | `round5b-fix2-theme`、`round22c3-app-shell`、`appearance-startup` + 组件化 spec | 全通过 |
| 批量导入覆盖层/焦点/ESC | `fix1-batch-import-overlay` / `fix2-modal-focus` / `fix3-esc-handler-regression` | 全通过 |
| 全量 | `npm run test:run`（`npx vitest run`，ABI 已为 Node） | **283 files / 5713 passed / 4 skipped / 1 failed**（`recommendation-performance` PERF-03 计时预算；隔离复跑该文件 14/14 通过，属既有机器计时抖动；推荐引擎零改动） |
| Emoji | `node scripts/check-ui-emoji.js` | exit 0 |
| Build | `npm run build` | exit 0（~6.9s） |
| diff | `git diff --check` | exit 0（仅换行提示） |
| node --check | 无新增/修改 `.js` 文件 | 不适用 |

## 8. 数据库、Backups、pet-data 与 Git 安全核对

- 真实 `SaveData/database.db`：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`（前后一致）。
- 主 `Backups/`：670 files / 65863680 bytes。
- `pet-data.json`：不存在。
- 测试仅使用内存路由 + mock electronAPI + SaveManager 测试钩子，未访问/修改真实 SaveData。
- `src/fun-ui`：既有脏嵌套工作区保留原样；桌宠冻结区零改动。
- 无临时/截图/日志/`*.bak`/`*.orig`/`*.rej` 产物遗留（临时 `full-run2.log` 已删除）。
- HEAD `9d2ec01408824551d886ed2c717cd2d6c7abbf53`；`origin.pushurl=DISABLED`；`push.default=nothing`；未修改远程配置；未执行 reset/checkout/restore/clean/stash。

## 9. 边界声明

- **未修改批量导入宿主与启动遮罩**（`GlobalBatchImportHost.vue`、`AppBootOverlay.vue` 零改动）。
- **未进入 Round 23B**。
- **未修改 FunModal 的通用关闭语义**（`FunModal.vue` 零改动；关闭语义在宿主 `GlobalDialogHost` 收敛）。
- **未修改** GenericResourceView、AppSidebar/导航、BatchImportDialog、useBatchImportCoordinator、Electron main/preload/IPC、数据库/迁移/Repository、主题/资源卡片/详情栏/推荐、tsconfig、package.json、lockfile、桌宠/`src/fun-ui`。
- **未提交、未推送**：本阶段仅实施与本地验证，提交与推送由 Codex 在重新验收通过后统一执行。