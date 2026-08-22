# 第22阶段 Round 22C4 Codex 独立验收

- 日期：2026-08-17
- 验收编号：ACCEPT-017
- 结论：**不通过；不得进入 Round 22C5。下一轮只做 Round 22C4 Fix1。**

## 1. 已确认正确的部分

- `src/composables/useBackgroundTasks.ts` 已承接自动备份 interval 状态、定时器启停、设置读取、备份执行、设置变更监听和常规卸载清理；`src/App.vue` 只保留构造、注册、加载和 dispose 薄调用。
- 主窗口与 folder-window 边界正确；稳定 listener 引用、重复 register/stop/dispose、成功/失败通知和默认 interval/maxBackupCount 均有测试。
- 新增 composable 与测试未发现代码级 `any`、`as any`、`unknown as X`、`@ts-ignore` 或 `@ts-nocheck`；本批没有 JS 修改，`node --check` 不适用。

## 2. 阻断问题

`useBackgroundTasks.loadAutoBackupSettings()` 在 `await saveManager.loadSettings()` 返回后无卸载/代次检查，并直接在第 167 行调用 `startAutoBackupTimer()`。如果 App 在设置读取未完成时卸载，`beforeUnmount()` 会先执行 `dispose()`；随后旧 Promise 返回，又会创建一个新的定时器。此时 listener 已移除且组件已销毁，后创建的 timer 永远不会再被清理。

Codex 独立最小复现：先调用 `loadAutoBackupSettings()`，在 deferred settings Promise 完成前调用 `dispose()`，再返回 `{ autoBackupEnabled: true, autoBackupInterval: 5 }`。结果 `timerHost.setInterval` 被调用一次，句柄写入 `state.autoBackupTimer`；期望为 0 次且 timer 保持 null。该探针 1/1 failed，确认不是理论风险；探针文件验收后已删除。

现有 29 例只覆盖“timer 已创建后卸载”，没有覆盖“设置加载中卸载”。这不满足 Round 22C 对异步取消与卸载清理的门槛。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：5 files / 95 passed / 0 failed。
- 标准 `npm run test:run`：259 files / 4913 passed / 4 skipped / 0 failed，exit 0。
- `npm run build`：通过，Vite 5.4.21，897 modules，5.85s；仅既有 Sass/Vite 警告。
- `git diff --check`：exit 0。
- 本批新增/修改文件为 TS/Vue/Markdown，无 JS，`node --check` 不适用。
- 自动化全绿不能消除上述未覆盖的确定性生命周期竞态。

## 4. 安全与隔离

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- 2026-08-17 当天真实 SaveData 无文件写入；全仓库 `pet-data.json` 不存在；Codex 临时竞态探针已删除；应用目录无 `.tmp` / `.bak` / `.orig` 产物。
- 未 commit、push、publish、创建 PR、安装依赖、reset、checkout、restore、clean、stash 或创建 worktree。
- 工作树中桌宠文件存在此前阶段遗留修改；Round 22C4 实施清单及本次验收均未新增桌宠修改，冻结边界保持不变。

## 5. Round 22C4 Fix1 唯一范围

只修复 `useBackgroundTasks` 的异步卸载竞态并补测试：

1. `dispose()` 后，任何先前发起但尚未完成的 `loadAutoBackupSettings()` 都不得修改 interval、创建或替换 timer。
2. 修复必须支持未来可能再次使用同一实例的 `register()` / load 生命周期，不能用一个永远不可恢复的 disposed 布尔值误伤合法重注册；可使用生命周期 generation/token，并让旧代异步结果失效。
3. 必须覆盖：pending load → dispose → resolve；旧 load A → dispose → 新 register/load B → B 生效 → A 晚到不得覆盖 B 或替换 B timer。
4. 复核 in-flight `performAutoBackup()`：若 dispose 后旧备份成功/失败仍会更新状态或通知，必须按后台任务卸载语义一并用同一 generation 门槛阻止卸载后的 UI 副作用；不得取消已交给 SaveManager 的真实备份写入，但不得在已卸载实例上更新 `lastBackupTime` 或发通知。补成功与失败晚到测试。
5. 不修改 App 其他状态域、GenericResourceView、IPC、数据库、UI、主题或桌宠；不得进入 Round 22C5。

## 6. 下一条 DeepSeek 新对话提示词

见 Codex 本次验收回复中的完整可复制提示词；Fix1 完成报告命名为 `deepseek-tasks/results/22-round22c4-fix1-report.md`。
