# Round 22C7 Codex 独立验收

- 日期：2026-08-17
- 验收编号：ACCEPT-024
- 结论：**不通过；设计审计含阻断性事实错误，且 Codex 标准全量门禁本次为非零。不得进入 Round 22C8。**

## 1. 阻断项

### 1.1 推荐卡选择入口被错误描述为已接通

报告 §3.1 称“相似推荐”的 hit action 会经 GRV 最终重新进入资源详情或资源动作。实际代码为：

- `RecommendationCard.vue` 点击会 emit `select`。
- `RecommendationSection.vue:45-53` 将 `select` 继续向父级 emit。
- `GenericResourceView.vue` 的三处 `RecommendationSection`（文件夹内联、文件夹区、详情区）均未绑定 `@select`；只绑定 refresh/dismiss/reduce-tag/clear-feedback。

因此推荐卡选择事件当前在 GRV 边界被丢弃，不会打开详情或执行资源动作。C7 的任务明确要求列出所有真实详情入口，不能把一个未接通入口写成已接通。Fix1 必须忠实记录该现状，将“是否及何时补接推荐选择”列为单独后续产品/实现决策；C7 文档轮不得顺手修生产代码。

### 1.2 详情打开与活动记录顺序写反

报告 §3.1 写“先记录资源查看活动，再开详情”。实际 `GenericResourceView.vue:2921-2930` 先同步调用 `resourcePage.showDetail(item)`，然后才构造身份并以 fire-and-forget `recordActivityFromParts(...).catch(() => {})` 记录活动。Fix1 必须按真实顺序记录，并明确活动记录失败不回滚已打开的详情。

### 1.3 右栏同步契约没有精确冻结，C8 建议可能改变现有行为

当前契约是单向的：

- 详情打开时 watcher 调 `setWorkspaceRightOpen(true)`。
- 右栏被 toggle/Escape/遮罩关闭时，`onRightPanelToggle(false)` 调 `closeDetail()`。
- 但 DetailPanel 自身 close、编辑、删除成功或 ResourceActionHandlers 调 `closeDetail()` 时，不会把 workspace right 设为 false；右栏保持打开并显示 empty hint。

报告只写“controller 通过 onOpen/onClose 或注入 setter 同步”，没有说明 `onClose` 绝不能默认关闭右栏，否则 C8 会产生行为回归。Fix1 必须用方向表冻结上述行为，明确哪些关闭入口只关详情、哪些入口同时关右栏。

### 1.4 异步晚到对资源字段的影响对象描述不准确

异步 watcher 参数捕获的是发起请求时的 `selectedItem`。A 请求晚到会覆盖全局 `detailPages`，从而让 B 的面板看到 A 的预览；但 `pagesCount`、`folderVideos`、`videoCount` 的直接写入目标通常仍是闭包捕获的 A 对象及 items 中对应的 A 实例，不是 B 实例。报告多处写成“写入 B 的 pagesCount”或“写错 B/错误实例”，会误导后续身份门禁和测试设计。

Fix1 必须分别描述：全局 UI ref 串页、旧 A 资源实例的过期回写、关闭/卸载后回写，以及同一资源重新打开时的覆盖；不得混成“写 B 字段”。

### 1.5 C8 竞态测试边界自相矛盾

报告一方面规定 C8 不迁移任何异步 preview/viewer loader，另一方面要求同步详情选择 controller 覆盖“late callback 被拒绝”的 generation/disposed 契约，却没有定义 callback/token 的实际 API 或生产消费者。这会诱导 C8 为尚不存在的异步责任提前设计接口。

Fix1 必须二选一并写清：

- C8 仅做同步 open/replace/close/dispose 与真实右栏行为，不虚构异步 callback；所有 preview 晚到测试留 C9；或
- 如果 C8 必须导出 revision/token，则给出最小 API、唯一实际消费者及不承担 preview 加载的理由。

不得只写抽象“generation contract”。

## 2. 独立工程验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 首次相关定向组合：7 files / 62 passed / 5 failed；失败为重型 GRV 测试 5 秒超时及共享 mock 计数污染。隔离复跑 `round4c-open-with-default-guard` 仍 3/3 failed，`round22c6-resource-collection` 为 23 passed / 2 timeout；当前机器另有从 13:27 起运行的 Node 进程，Codex 未擅自终止。
- 标准全量 `npm run test:run -- --silent=passed-only`：**261 files / 4960 passed / 4 skipped / 10 failed，exit 1**。失败包括 7 条 5 秒超时及 3 条 recommendation-performance 严格预算；这与实施报告的 4970/0 不一致，必须如实保留。本轮仅改文档，未发现这些失败由 C7 生产改动引入，但零失败门禁未满足。
- `npm run build`：exit 0，899 modules transformed，15.34s；仅既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；仅既有 LF/CRLF 提示。
- C7 仅有 Markdown 变更，无 JavaScript，`node --check` 不适用。

## 3. Git、数据库与隔离门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，三项与基线完全一致。
- 验收窗口无真实 SaveData 写入；`pet-data.json` 不存在；源码、electron、public、scripts、deepseek-tasks 范围无本轮 `.tmp/.bak/.orig/.rej` 产物。
- 未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash；没有终止或修改用户既有后台进程。

## 4. 下一步

下一轮只能执行 **Round 22C7 Fix1 文档修正与门禁复核**：修正上述五项事实/边界，更新 CURRENT-STATE，并在不修改生产代码或测试的前提下重新运行规定门禁。Fix1 经 Codex 通过前不得实施 C8。

