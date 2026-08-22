# 第 21 阶段核心收口 Fix3 — Codex 独立验收

验收日期：2026-08-16  
结论：**通过。第 21 阶段核心资源管理与桌面安全收口完成，可以进入第 22 阶段 Round 22A 设计。**

## 1. Fix3 阻断修复

- `src/App.vue` 的 `_batchImportEscHandler` 现在接收 `KeyboardEvent`，只在 `event.key === 'Escape'` 且 phase 为 `selecting-target` 时关闭目标选择器。
- 覆盖层原有第二条 ESC 路径已移除，document 监听成为唯一关闭入口；监听器添加、移除使用同一函数引用。
- 新测试在每个按键后等待 Vue 更新，再断言 overlay、phase 和焦点，已消除 Fix2 的旧 DOM 假阳性。

## 2. Codex 独立自动化验证

- 定向回归：7 files / 95 passed / 0 failed。
- 全量测试：251 files / 4815 passed / 4 skipped / 0 failed，无 Unhandled Errors。
- Build：通过，约 5.71s。
- TypeScript：35 条既有诊断；Fix3 修改文件 0 新增。历史诊断进入第 22 阶段处理。
- UI Emoji 门禁：通过。
- `git diff --check`：通过，仅既有 CRLF warning。

## 3. 真实 Windows Electron 验收

使用生产构建和隔离数据根 `%TEMP%\GreenResourcesManager\codex-fix3-acceptance` 启动真实 Electron：

- 全局批量导入目标选择器可正常打开并保持居中遮罩。
- `Tab`：弹窗保持打开，焦点进入弹窗关闭按钮。
- `Shift+Tab`：弹窗保持打开，焦点循环未逃到背景。
- 方向键、字母键：弹窗保持打开。
- 弹窗开启期间辅助功能 `document_text` 只暴露对话框标题、提示和分类项，背景被隔离。
- `Escape`：弹窗关闭，未出现重复关闭、残留遮罩或卡死。
- 关闭后重新打开仍可正常工作。

## 4. 数据和 Git 安全

- 真实 `SaveData/database.db` 验收前后完全一致：
  - SHA-256：`93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`
  - 大小：446464 bytes
  - UTC 修改时间：`2026-08-12T14:35:13.0684147Z`
- `SaveData/Settings/pet-data.json` 不存在。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- origin.pushurl=`DISABLED`；push.default=`nothing`。
- 未 commit、push、publish、创建 PR、安装依赖或修改冻结桌宠区域。

## 5. 阶段结论

第 21 阶段的当前完成门槛已经满足。桌宠仍冻结到第 29 阶段，不影响本阶段通过。下一步是第 22 阶段 Round 22A：重新冻结 TypeScript 诊断，并形成状态所有权和超大组件拆分地图；Round 22A 只提交设计报告，不修改产品代码。
