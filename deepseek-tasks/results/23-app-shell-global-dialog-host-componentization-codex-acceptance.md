# 第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化 Codex 独立验收

- 日期：2026-08-24
- 验收编号：ACCEPT-089
- 对象：23A-17
- 结论：**不通过**
- 验收前 HEAD：`9d2ec01408824551d886ed2c717cd2d6c7abbf53`

## 1. 阻断项

### P1｜版本弹窗的普通关闭路径丢失 `hasShowUpdateDialog` 持久化

迁移前，`FunModal` 的 `update:model-value` 会调用 App.vue 的 `onVersionModalClose()`；该方法不仅关闭弹窗，还会读取设置、写入 `settings.hasShowUpdateDialog = true` 并保存。

迁移后：

- `GlobalDialogHost.vue` 的 `versionModalModel.set` 只发出 `update:showVersionModal`；
- App.vue 对该事件只执行 `showVersionModal = $event`；
- 只有底部“知道了”按钮显式发出 `close-version-modal`，才会调用 `onVersionModalClose()`；
- `FunModal` 的右上角关闭按钮和点击遮罩均只发出 `update:modelValue=false`。

因此用户通过右上角或遮罩关闭版本弹窗时，弹窗虽消失，但 `hasShowUpdateDialog` 不会保存，下次启动可能重复显示。这违反本批“所有关闭方式、回调顺序与状态保存语义保持不变”的行为保持要求。

新增回归测试只检查组件存在、源码所有权、批量导入和类型门禁，没有挂载真实 `GlobalDialogHost -> FunModal` 并证明三种关闭入口都恰好触发一次 App 持久化回调，因此未发现该回归。

## 2. 独立代码与范围检查

- 实际新增三个宿主组件及一个新 spec；App.vue 移除了对应内联模板、批量导入 watcher、ESC 和焦点治理。
- `home-open-batch-import` 注册与注销仍由 App.vue 各持有一次；侧栏和首页入口均转调同一宿主公开方法。
- 批量导入目标选择、共享 `BatchImportDialog`、确认、phase watcher、ESC、焦点陷阱和背景隔离均迁入 `GlobalBatchImportHost.vue`，未发现 App.vue 第二份实现。
- 启动遮罩样式迁入 `AppBootOverlay.vue` scoped style；版本弹窗样式迁入 `GlobalDialogHost.vue` scoped style；批量导入继续消费既有共享样式。
- 既有四个源码所有权测试的改动均与迁移范围直接相关，未发现 GenericResourceView、IPC、数据库、主题或桌宠改动。
- 新增/修改文件未发现 `as unknown as`、`@ts-ignore`、`@ts-nocheck`；无新增或修改纯 `.js` 文件，`node --check` 不适用。

## 3. 独立验证结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 关键定向：13 files / 212 passed / 0 failed。
- Electron ABI 恢复后抽样：3 files / 42 passed / 0 failed。
- 标准全量 `npm run test:run`：284 files / 5708 passed / 4 skipped / 0 failed。
- `node scripts/check-ui-emoji.js`：通过。
- `npm run build`：通过；Electron ABI 恢复后再次 Build 通过。
- `git diff --check`：通过，仅换行转换提示。
- `npm run electron:smoke`：PASS；捕获 app-ready、db-ready、window-created、page-loaded，preload 235 keys，退出码 0，使用独立临时数据根且已清理。
- smoke 后执行 `npm run rebuild:node`，恢复 Node ABI。

绿灯不覆盖 P1：现有测试没有覆盖版本弹窗普通关闭后的设置保存语义。

## 4. 数据与 Git 安全

- 真实 `SaveData/database.db`：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`，验收前后一致。
- 主 `Backups/`：670 files / 65863680 bytes，不变。
- `pet-data.json` 不存在；测试与 Electron smoke 均未写入真实 SaveData。
- `src/fun-ui` 既有脏嵌套工作区保留；桌宠冻结区无本批改动。
- HEAD 保持 `9d2ec01408824551d886ed2c717cd2d6c7abbf53`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 因验收失败，本轮不 commit、不 push、不进入 Round 23B。

## 5. 返工门禁

下一唯一任务为：**第23阶段｜版本弹窗关闭持久化语义修复**。

返工必须让底部确认、右上角关闭和点击遮罩三条真实入口都保持迁移前语义：关闭弹窗，并且每次用户关闭动作只调用一次 App.vue 的 `onVersionModalClose()`；不得出现一次关闭同时触发 `update` 与 `close` 导致双保存。必须新增真实组件行为测试覆盖三条入口、保存成功与保存失败收敛，不得只用源码字符串断言。返工不得修改批量导入、启动遮罩、GenericResourceView 或进入 Round 23B。
