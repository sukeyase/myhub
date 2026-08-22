# 第22阶段 Round 22C3 Codex 独立验收

- 日期：2026-08-17
- 验收编号：ACCEPT-016
- 结论：**通过；Round 22C3 完成。下一轮进入 Round 22C4，且只收敛 App 自动备份后台任务域。**

## 1. 独立代码审查

- `src/composables/useAppShell.ts` 成为左侧导航栏可见性、宽度、拖拽状态、100～480 px 边界、narrow 阈值、三组派生样式和 mousemove/mouseup 生命周期的唯一实现。
- App.vue 已删除原 5 个侧栏状态字段和 3 个拖拽方法；模板直接绑定 shell 状态/动作，computed 仅作样式薄适配，beforeUnmount 调用 `shell.dispose()`。
- document 监听器使用注册时的同一函数引用精确移除；重复 start/end/dispose 幂等，拖拽中卸载也恢复 body cursor/userSelect。
- 新增测试真实挂载 App，验证开关、aria-expanded、图标语义、margin、拖拽、100 px 下限、sidebar-narrow 和卸载清理；不仅是源码字符串断言。
- 新增 composable 和测试无代码级 `any`、`as any`、`unknown as X`、`@ts-ignore`、`@ts-nocheck` 或宽泛索引签名。
- `ui-framework/app-shell-integration.spec.ts` 的最小断言更新与状态所有权迁移一致；未发现范围越界。

## 2. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试（7 文件）：103 passed / 0 failed。
- 第一次标准 `npm run test:run`：258 files / 4883 passed / 4 skipped / 1 failed；唯一失败是既有 PERF-03，6274.753ms 超过 6000ms。
- 原样第二次标准 `npm run test:run`：258 files / 4884 passed / 4 skipped / 0 failed，exit 0；未降低并发、未调整阈值或超时。
- `npm run build`：通过，Vite 5.4.21，896 modules，5.78s；仅既有 Sass/Vite 警告。
- `git diff --check`：exit 0。
- 本轮范围没有 JS 修改，`node --check` 不适用。

## 3. 安全与隔离

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- `SaveData/Settings/pet-data.json` 不存在；应用目录未发现 `.tmp` / `.bak` / `.orig` 产物。
- 测试使用 mock、内存或临时目录；真实 SaveData 未被修改。
- 未 commit、push、publish、创建 PR、安装依赖、reset、checkout、restore、clean、stash 或创建额外 worktree。

## 4. 下一轮边界

Round 22C4 只把 App.vue 的自动备份设置读取、interval 状态、定时器启停、备份执行、设置变更事件监听及卸载清理收敛到 `useBackgroundTasks.ts`。应用使用时长跟踪、文件丢失检测、缩放提示、安全键、批量导入、导航、App shell、GenericResourceView、主题/UI 和桌宠均不在本批。
