# 第 21 阶段核心资源管理收口轮 — Codex 独立验收

日期：2026-08-15

## 结论

不通过。代码级定向测试、全量测试和构建均通过，但真实 Electron 验收发现两个阻断问题，因此第 21 阶段仍为进行中，不能进入第 22 阶段。

## 已确认通过

- 自定义分类卡片已在组件代码中增加“进入资源”，并保留“在搜索中查看”。
- `DetailPanel.vue` 本轮目标的 8 处调试输出已移除。
- 桌宠冻结区域没有本轮修改证据，继续留到第 29 阶段。
- 定向测试：4 files / 67 passed / 0 failed。
- 全量测试：247 files / 4782 passed / 4 skipped / 0 failed。
- Build：通过（Vite 6.11s）。
- TypeScript：35 条既有诊断；本轮 4 个文件 0 条新增。
- `git diff --check`：通过，仅有既有换行符提示。

## 阻断问题 1：批量导入仍显示在错误位置

真实 Electron 中点击侧栏“批量导入”后，目标分类选择器仍挤在窗口最右侧，未成为可操作的居中覆盖层，和用户此前截图中的问题一致。

根因已经定位：`App.vue` 直接渲染 `.batch-import-overlay` 与 `.batch-import-content`，但对应定位与居中样式只存在于 `BatchImportDialog.vue` 的 scoped style 中。`App.vue` 生成的节点没有该 scoped 属性，因此这些样式不会命中。现有自动化测试只验证 DOM、文字和事件，没有验证真实布局、边界或样式归属。

## 阻断问题 2：真实新建分类失败

使用隔离的临时数据根启动生产 Electron，打开分类中心并新建 `Codex验收分类`，保存后界面显示“分类操作失败，请稍后重试”。公开错误已正确脱敏为 `DATABASE_ERROR`，但分类没有创建，因此无法继续真实验证自定义分类“进入资源”和零资源空页。

组件 mock 测试通过不能替代这条生产链路。下一轮必须在临时数据根中复现并检查 migration、preload、IPC、Repository、连接与事务链，找到真实内部原因，同时保持公开错误脱敏。

## 运行环境与安全

- 真实 Electron 使用隔离目录：`green-resources-manager/.codex-temp/core-final-acceptance`。
- 为匹配 Electron ABI，实际执行了强制重建本地 `better-sqlite3`；未安装新依赖。
- 真实 `SaveData/database.db` 验收前后完全一致：
  - SHA-256：`93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`
  - 大小：446464 bytes
  - UTC 修改时间：`2026-08-12T14:35:13.0684147Z`
- `SaveData/Settings/pet-data.json` 不存在，未被创建。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`，`push.default=nothing`。
- 验收窗口已关闭。

## 非阻断警告

测试输出仍出现若干缺失 i18n key、未解析 `fun-tag` / `fun-card` 以及收藏测试中的 `formatReadProgress` 警告。它们没有导致本轮失败，但应在后续工程清理中消除。

## 下一步

只修复上述两个真实阻断问题，不实施第 22 阶段，不开展第 23 阶段全面 UI 重做，也不修改被冻结的桌宠区域。修复后必须再次由 Codex 使用临时数据根进行真实 Electron 验收。
