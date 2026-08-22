# 第23阶段｜首页工作区外壳与三栏骨架接入 Codex 独立验收

- 验收编号：ACCEPT-042
- 对应实施：PLAN-H1
- 日期：2026-08-19
- 结论：**通过**

## 范围核对

本轮仅接入首页工作区骨架：`HomeView.vue`、新增 `HomeWorkspaceShell.vue`、四语言首页 i18n、定向测试和文档。App.vue、GenericResourceView.vue、其他页面、路由、IPC/preload、数据库、主题资产和桌宠冻结区均未纳入本轮修改。

实现符合 H1 边界：

- 复用既有 `AdaptiveWorkspaceShell`，不提供 `#left`，`left-open` 恒为 false，因此首页不渲染资源筛选左轨。
- 页面级右栏由 `useWorkspacePanels` 唯一管理，初始收起；右栏通过 `ResourceContextPanel` 显示稳定引导态，不伪造资源、容量或磁盘数据。
- HomeView 保留推荐区、批量导入入口和最近浏览区；批量导入仍 dispatch `home-open-batch-import`，没有把流程搬入右栏。
- HomeView 不复制 `useAppShell` 侧栏状态、资源集合状态或保存状态。

## 独立门禁

| 门禁 | 结果 |
|---|---|
| TypeScript | 0 diagnostics |
| H1 定向测试 | 1 file / 10 passed / 0 failed |
| 全量测试 | 267 files / 5133 passed / 4 skipped / 0 failed |
| Build | 903 modules，5.59s，通过；HomeView 独立 chunk 成功 |
| preload `node --check` | electron 与 public 两份均通过 |
| `git diff --check` | 通过 |

实施报告记录的两项 recommendation-performance 计时抖动，在本次独立全量复跑中未重现，不构成阻断。

## 安全基线

- HEAD 仍为 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`，`push.default=nothing`。
- database.db SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`。
- 应用根 `Backups/` 670 files / 65863680 bytes；最新文件和时间与基线一致。
- `pet-data.json` 不存在；桌宠冻结区零改动；无本轮 tmp/bak/orig/rej；未 commit/push/install。

## 结论

H1 已通过，允许进入 H2：

`第23阶段｜首页中央内容区重建（标题/搜索/类型胶囊）`

H2 仍不得修改 App.vue、GenericResourceView.vue、主题 CSS、路由、IPC、数据库或桌宠冻结区，也不得提前实现 H3/H4/H5 内容重构。
