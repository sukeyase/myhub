# 第 21 阶段核心收口 Fix1 — Codex 独立验收

验收日期：2026-08-16  
结论：**Fix1 的两个原始功能阻断均已修复，但第 21 阶段仍未整体通过。** 批量导入目标选择器缺少焦点约束与背景隔离，不满足本轮明确的模态可访问性要求。

## 1. 已通过项目

### 1.1 批量导入布局与基本关闭行为

- 真实 Windows Electron、隔离临时数据根下，目标分类选择器已从右侧错误区域移到视口中央。
- 遮罩覆盖主界面，列表可滚动，关闭按钮可见。
- `Escape`、点击遮罩、关闭按钮均能关闭。
- 未出现横向滚动；关闭按钮和分类项满足 44×44 最小交互尺寸契约。

### 1.2 自定义分类生产链

- 真实 Electron 中成功创建 `CodexFix1验收分类`，未出现 `DATABASE_ERROR`。
- 分类保存后立即出现在分类中心与左侧导航。
- “进入资源”成功打开该分类的专属零资源空状态页。
- 关闭并使用同一隔离临时数据根重启后，分类仍存在，持久化通过。
- 代码根因修复成立：`allowedResourceTypes` 在 create/update 进入 Electron IPC 前展开为普通数组，避免 Vue reactive Proxy 无法结构化克隆。

## 2. 阻断问题

### P1：批量导入目标选择器不是完整模态框

真实键盘复验：选择器打开并聚焦 dialog 后，按一次 `Shift+Tab`，焦点从 dialog 逃到应用根文档。背景导航和主内容同时仍存在于辅助技术可访问树。

代码证据：

- `src/App.vue` 只在打开时记录并聚焦 dialog，关闭时恢复旧焦点。
- 没有 Tab/Shift+Tab 焦点循环。
- 没有对背景应用 `inert` 或等效可靠隔离。
- `fix1-batch-import-overlay.spec.ts` 只验证初始聚焦、ESC、遮罩和关闭按钮，没有验证连续 Tab/Shift+Tab 或背景不可访问。

影响：键盘或辅助技术用户可在模态选择器打开时操作/访问背景界面，违反本轮“背景不可访问”的明确验收要求。因此不能把第 21 阶段标记为完成。

## 3. 独立命令结果

| 项目 | Codex 实测结果 |
|---|---|
| Fix1 与相关回归 | 7 files / **96 passed** / 0 failed |
| 全量测试 | **249 files / 4787 passed / 4 skipped / 0 failed** |
| Build | 通过，Vite 约 6.02s |
| TypeScript | exit 1；仍为 35 条历史诊断，本轮文件 0 新增 |
| UI Emoji 门禁 | 通过 |
| 修改 JS `node --check` | 通过 |
| `git diff --check` | 通过；仅既有 CRLF warning |
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| origin.pushurl | `DISABLED` |
| push.default | `nothing` |

实施报告的相关回归写为 97 passed，Codex 实测为 96；实施报告全量写为 4786 passed 且记录一次性能抖动，Codex 本次全量干净通过 4787 passed。后续报告应按真实复验数字修正。

## 4. 数据与冻结区域

- 所有真实 Electron 操作均使用：`%TEMP%\GreenResourcesManager\codex-fix1-acceptance`。
- 未访问或修改真实 SaveData。
- 真实 `SaveData/database.db` 验收后：
  - SHA-256：`93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`
  - 大小：446464 bytes
  - UTC 修改时间：`2026-08-12T14:35:13.0684147Z`
- `SaveData/Settings/pet-data.json` 仍不存在。
- 桌宠冻结区域未作为本轮修改或验收门槛。

## 5. 下一步

只实施 Fix2：为 App 全局批量导入目标选择器增加可靠的焦点循环和背景隔离，补真实焦点遍历测试，并重新做一次短验收。不得提前进入第 22、23 阶段，不得顺手修改分类视觉或桌宠。
