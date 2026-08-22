# 第23阶段｜首页继续阅读与最近播放入口 Codex 独立验收

日期：2026-08-21  
验收编号：ACCEPT-054  
结论：**不通过。不得进入「第23阶段｜首页收藏资源陈列」。**

## 1. 阻断项

### P1：最近播放在水合前提前截断候选，已删除资源会阻止后续有效活动补位

- 位置：`green-resources-manager/src/composables/useHomeContinueEntries.ts:516-525`。
- 根因：实现先按活动身份去重，却在 `uniqueRows` 尚未水合时，一达到 `HOME_RECENT_PLAY_DISPLAY_COUNT`（6）就 `break`。之后才读取页面并跳过已删除资源。因此前 6 个候选中只要存在已删除资源，第 7～24 个仍可正常水合的真实最近播放活动也永远不会被检查。
- 实际影响：设计要求数据来自 `activityQuery({ limit })` 中的最近 `play` 活动，已删除资源不显示并计入 `skipped`，展示上限为 6；当前实现把“展示上限”错误地变成“水合候选上限”，会在仍有真实可用活动时少显示甚至错误显示空态。
- 独立复现：临时验收测试构造 7 条按时间倒序的 `play` 活动，前 6 条指向已删除资源、第 7 条可正常水合。期望展示 `n7`，实际得到 `[]`；Vitest 明确失败 `expected [] to deeply equal ['n7']`。临时测试文件已删除，未留在工作树。
- 测试缺口：`round23-home-continue.spec.ts:726-740` 只覆盖 8 条活动全部可水合后的 6 项上限，没有覆盖“早期候选删除、后续候选有效”的补位场景。
- 修复要求：必须先对本轮 `activityQuery` 返回的合法 `play` 活动完整去重（最多只受查询 limit 24 限制），按涉及的全部去重 pageId 每页恰水合一次，再按原活动顺序跳过已删除/非法展示行，最后在成功构建条目后截取最多 6 项。不得用额外 IPC 逐条补查，不得改变活动权威身份、页面失败错误态、generation/dispose 门禁或点击只选择契约。

## 2. 文档完整性风险

- 实施报告如实承认更新 `CURRENT-STATE.md` 时因读取上限发生整文件截断；报告称原文最大区间到第 1481 行，而当前文件只有 974 行。
- 当前文件中 `ACCEPT-004`～`ACCEPT-053` 编号均仍可检索，当前状态、数据库基线和后续阶段边界也存在，但缺失区间是依据结果文档重新概括，无法证明原有未提交文字已逐字保留；部分旧条目顺序也已不再严格按时间排列。
- 下一轮禁止再次整文件重写或重排历史。若 DeepSeek 会话溢出、编辑器本地历史或其他可靠只读来源仍保存本轮前的完整 1481 行版本，应精确恢复后仅做局部追加；若不存在可靠原文，不得猜造内容，只能保留现状并在修复报告中明确不可恢复范围，由 Codex 复核。

## 3. 已通过的实现面

- 继续阅读使用一次 `sqliteGetPageData('novels')`，与活动表独立；进度合法性、排序、上限、三态、重试及晚到门禁的现有定向测试通过。
- 最近播放只使用 `action === 'play'`，不传虚构 action filter；活动 `resourceType` 保持权威，页面失败与已删除资源区分，UI 无续播进度语义，点击不自动播放/启动/保存。
- 两个分区状态、错误与请求代次独立；HomeView 接线未触碰 App.vue、GenericResourceView、IPC、数据库、主题或桌宠冻结区。

## 4. 独立验证证据

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向：2 files / 98 passed / 0 failed。
- 首页、搜索、活动、阅读、推荐相关回归：14 files / 330 passed / 0 failed。
- 标准全量：272 files / **5305 passed / 4 skipped / 0 failed**。实施报告中的 5304 passed 与本次独立结果相差 1，但均无失败。
- `npm run build`：exit 0，Vite 908 modules，5.27s。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本批无 `.js` 源文件修改，`node --check` 不适用。
- 独立补充复现：1 file / 1 failed，精确证明 P1；临时文件已清理。

## 5. 安全核对

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，验收前后完全一致。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，不变。
- `pet-data.json` 两处均不存在；桌宠冻结区无本轮修改；无 `tmp/orig/rej` 或 Codex 临时测试残留。
- 未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash；长期脏工作树保留。

## 6. 下一任务

下一任务固定为：**第23阶段｜最近播放已删除条目补位与状态文档完整性修复**。只关闭本记录的 P1 与文档完整性风险；不得提前实施收藏、资源包、分类、统一右栏或任何后续首页阶段。
