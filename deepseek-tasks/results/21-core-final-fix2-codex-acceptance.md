# 第 21 阶段核心收口 Fix2 — Codex 独立验收

验收日期：2026-08-16  
结论：**不通过。** Fix2 的焦点工具本身有充分单元测试，但真实 App 集成存在更早注册的全局键盘监听冲突：批量导入目标选择器打开后，任意按键都会关闭弹窗，真实 Tab/Shift+Tab 焦点循环无法工作。

## 1. 阻断问题

### P1：全局“ESC”处理器实际关闭所有按键

位置：`src/App.vue` 约 1716～1721 行。

当前实现把 `_batchImportEscHandler` 注册为 `document` 的 `keydown` 监听器，但处理函数不接收事件，也不判断 `event.key === 'Escape'`。只要 phase 为 `selecting-target`，任何 keydown 都会执行 `batchImportCoordinator.close()`。

真实 Windows Electron、隔离临时数据根实测：

- 打开目标选择器后按 `Tab`：弹窗立即关闭，焦点回到背景“批量导入本地资源”。
- 再次打开后按 `Shift+Tab`：弹窗立即关闭，焦点进入背景页面。
- 再次打开后按方向键：弹窗同样立即关闭。
- 因此首尾焦点回绕、背景不可聚焦以及连续 Tab 遍历都无法在真实产品中成立。

### 测试为何未发现

`fix2-modal-focus.spec.ts` 的 App 集成测试发送 Tab 后立即断言焦点，没有等待 Vue 因 coordinator.close() 触发的下一轮 DOM 更新，也没有在每次按键后断言 `.batch-import-overlay` 仍存在。因此测试能在旧 DOM 尚未卸载时通过，掩盖了全局 keydown 监听器随后关闭弹窗的真实行为。

工具层 `activateFocusTrap` 的测试不挂载 App.vue，自然也不会遇到 `_batchImportEscHandler` 冲突。

## 2. 已通过项目

- Fix2 定向与相关回归：6 files / 89 passed / 0 failed。
- Codex 全量复跑：250 files / **4809 passed** / 4 skipped / 0 failed；实施报告中的两项性能抖动本次均未复现。
- Build：通过，约 5.87s。
- TypeScript：仍为 35 条历史诊断；Fix2 文件 0 新增。
- UI Emoji 门禁：通过。
- `git diff --check`：通过，仅既有 CRLF warning。
- 目标选择器仍保持居中、遮罩、滚动和 44×44 交互尺寸。
- `modalFocus.ts` 的监听器原引用移除、背景属性保存/恢复和工具级循环测试通过；但真实 App 键盘集成被上述全局监听器阻断。

## 3. 安全与数据隔离

- Electron 使用 `%TEMP%\GreenResourcesManager\codex-fix2-acceptance`。
- 真实 `SaveData/database.db` 验收后仍为：
  - SHA-256：`93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`
  - 大小：446464 bytes
  - UTC 修改时间：`2026-08-12T14:35:13.0684147Z`
- `SaveData/Settings/pet-data.json` 不存在。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- origin.pushurl=`DISABLED`；push.default=`nothing`。
- 未修改桌宠冻结区域，未 commit/push/publish。

## 4. 下一步

只做 Fix3：让 document keydown 处理器只响应真正的 Escape；补一个挂载真实 App.vue、每次发送按键后都等待 Vue 更新并断言弹窗仍存在的回归测试。修复后重新使用真实 Electron 验证 Tab、Shift+Tab、方向键、ESC、背景隔离和焦点恢复。不得进入第 22/23/29 阶段。
