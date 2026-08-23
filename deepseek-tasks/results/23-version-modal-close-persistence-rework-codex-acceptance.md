# 第23阶段｜版本弹窗关闭持久化语义修复 Codex 独立重新验收

- 日期：2026-08-24
- 验收编号：ACCEPT-090
- 对象：23A-17 返工，关闭 ACCEPT-089 P1
- 结论：**通过**
- 验收前 HEAD：`9d2ec01408824551d886ed2c717cd2d6c7abbf53`

## 1. 验收结论

ACCEPT-089 的唯一阻断已关闭。`GlobalDialogHost.vue` 不再保留只更新 `showVersionModal` 的旁路：底部“知道了”直接发出 `close-version-modal`；FunModal 右上角和遮罩关闭经 `update:modelValue=false` 写入 `versionModalModel`，setter 同样只发出 `close-version-modal`。App.vue 已移除 `update:show-version-modal` 赋值绑定，只由 `onVersionModalClose()` 统一完成关闭、`hasShowUpdateDialog=true` 与设置保存。

每次用户关闭动作只有一条父级关闭路径，不会同时触发 update 与 close 而双保存。保存失败仍先同步关闭弹窗，再由既有 try/catch 收敛 warning。

23A-17「App 壳层全局对话框宿主与启动遮罩组件化」整体通过；Round 23A 已完成，可以进入设计中的 Round 23B 第一小阶段。

## 2. 独立代码与测试证据

- 真实生产链：`FunModal -> versionModalModel.set(false) -> close-version-modal -> App.onVersionModalClose()`。
- App.vue 中 `@close-version-modal="onVersionModalClose"` 是唯一版本关闭绑定；不存在 `@update:show-version-modal`。
- 新测试未 stub FunModal，真实挂载 App、GlobalDialogHost 和 FunModal，覆盖底部按钮、右上角、遮罩 self mousedown、内容区不误关、保存失败与 folder window 隐藏。
- 三条成功关闭路径均断言 `loadSettings` 一次、`saveSettings` 一次、保存参数 `hasShowUpdateDialog === true`。
- 保存失败断言弹窗关闭、一次保存、warning 收敛且无 unhandled rejection。
- `GlobalBatchImportHost.vue`、`AppBootOverlay.vue`、FunModal 通用组件、GenericResourceView 及 Round 23B 生产范围未被返工修改。
- 新增/修改代码未发现新的 `as unknown as`、`@ts-ignore` 或 `@ts-nocheck`；无纯 `.js` 修改，`node --check` 不适用。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 版本弹窗、设置、壳层与批量导入定向：7 files / 93 passed / 0 failed。
- 标准全量 `npm run test:run -- --silent=passed-only`：284 files / 5714 passed / 4 skipped / 0 failed。
- `node scripts/check-ui-emoji.js`：通过。
- `npm run build`：968 modules，exit 0。
- `git diff --check`：通过，仅换行转换提示。
- 本次是两处 Vue 事件契约与测试的窄返工，不重复 Electron/CDP；ACCEPT-089 已完成的真实 Electron smoke（临时数据根、235 preload keys、正常退出、真实数据库不变）继续有效，本次未修改 Electron、启动遮罩或批量导入生产代码。

## 4. 数据与 Git 安全

- 真实 `SaveData/database.db`：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`，前后一致。
- 主 `Backups/`：670 files / 65863680 bytes。
- `pet-data.json` 不存在；`grm-smoke-*` / `grm-cdp-*` 为 0；12 个历史 ABI probe 目录不变。
- 测试使用 mock、内存路由或独立临时目录，未修改真实 SaveData。
- `src/fun-ui` 既有脏嵌套工作区保持；桌宠冻结区无本批改动。
- 验收前 HEAD `9d2ec01408824551d886ed2c717cd2d6c7abbf53`；`origin.pushurl=DISABLED`；`push.default=nothing`。

## 5. 下一阶段

下一唯一任务：**第23阶段｜批量导入入口统一与独立流程宿主**（设计表 23B-01）。

Round 23B 全程冻结 App.vue；只允许在既有 23A-17 `GlobalBatchImportHost.vue` 基础上统一全局导航、首页和既有资源页入口，保持同一协调器实例、重复打开幂等和独立居中流程。不得修改 `useBatchImportCoordinator` 状态机、`BatchImportService` 语义或 GenericResourceView 架构。
