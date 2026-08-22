# 第23阶段｜最近播放已删除条目补位与状态文档完整性修复 Codex 独立复验

日期：2026-08-21  
验收编号：ACCEPT-055  
结论：**不通过。不得进入「第23阶段｜首页收藏资源陈列」。**

## 1. 已关闭的 ACCEPT-054 问题

- 水合前的 6 条候选提前截断已移除。`activityQuery({limit:24})` 返回的合法 play 活动会完整去重，全部相关 pageId 每页每轮读取一次。
- “前 6 条已删除、第 7 条有效”现在能够显示第 7 条；混合删除项能够由后续有效项补足到最多 6 项。
- 页面读取失败、活动身份权威、generation/dispose、点击只选择、无续播语义等既有契约未倒退。
- CURRENT-STATE 完整前像查找过程与“未找到可靠完整前像，因此不猜造、只局部追加”的处理可以接受；ACCEPT-004～ACCEPT-054 与 1～8 章均可检索。

## 2. 剩余阻断与验收时已同步的文档修正

### P1-1：达到 6 个成功条目后仍提前结束，`skipped` 不是完整窗口计数

- 位置：`green-resources-manager/src/composables/useHomeContinueEntries.ts:559-575`，尤其第 574 行。
- 接口契约：`HomeRecentPlayState.skipped` 定义为“无法水合的活动行计数（含已删除资源与非法行）”；ACCEPT-054 也要求完整处理去重候选，跳过删除/非法行，最后才截取最多 6 项。
- 当前行为：循环成功构建第 6 个条目后立即 `break`。展示位之后的已删除资源、缺名称/缺 id 等非法展示行不会被检查，也不会计入 `skipped`。
- 独立复现：构造 7 条 play 活动，前 6 条可正常水合，第 7 条已删除。`entries.length` 正确为 6，但 `skipped` 实际为 0，契约期望为 1。临时验收测试已删除，无工作树残留。
- 修复要求：遍历完整 `uniqueRows` 并统计全部删除/非法展示行；成功条目可先完整收集后统一 `.slice(0, HOME_RECENT_PLAY_DISPLAY_COUNT)`，或仅保存前 6 个但继续扫描余项。不得增加 IPC、改变顺序、上限、错误态或异步门禁。

### 文档问题：CURRENT-STATE 的“下一轮唯一任务”仍指向已经完成的 23A-04

- 位置：`deepseek-tasks/CURRENT-STATE.md:394-399`。
- 第 396 行末尾还有一个没有对应开头的多余 `**`。
- 第 398 行声称复验通过后唯一任务为 23A-04“活动记录添加与查询类型声明分别补齐”，但该任务已由 ACCEPT-051 完成；当前真正后续阶段应是 23A-07“首页收藏资源陈列”。这与文件顶部、阶段表及 ACCEPT-053/054 事实冲突。
- 处置：Codex 在本次验收同步 CURRENT-STATE 时已用局部补丁删除多余 `**`、移除过期 23A-04 指令，并明确 P1-1 修复通过后下一任务才是“第23阶段｜首页收藏资源陈列”。DeepSeek 下一轮必须保留该修正，禁止整文件重写或重排历史。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向：2 files / 102 passed / 0 failed（47 + 55）。
- 首页/搜索/活动/阅读/推荐相关回归：14 files / 334 passed / 0 failed。
- 标准全量：272 files / 5309 passed / 4 skipped / 0 failed。
- `npm run build`：exit 0，908 modules，5.41s。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本批无 `.js` 源文件修改，`node --check` 不适用。
- 独立补充复现：1 file / 1 failed，证明展示位之后的删除项未计入 skipped；临时文件已清理。

## 4. 安全核对

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，前后不变。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，不变。
- `pet-data.json` 两处均不存在；桌宠冻结区无本轮修改；无 Codex 临时测试、tmp/orig/rej/调试产物残留。
- 未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash。

## 5. 下一任务

下一任务固定为：**第23阶段｜最近播放完整跳过计数修复**。只关闭 P1-1，并保留 Codex 已完成的 CURRENT-STATE 局部事实修正；不得提前实施首页收藏资源陈列。
