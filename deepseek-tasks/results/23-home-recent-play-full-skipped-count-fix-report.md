# 第23阶段｜最近播放完整跳过计数修复 — 实施报告

- 日期：2026-08-21
- 性质：ACCEPT-055 剩余生产阻断修复（非新功能阶段）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 前置：ACCEPT-055 判定「第23阶段｜最近播放已删除条目补位与状态文档完整性修复」不通过（唯一剩余生产阻断 P1-1：成功构建第 6 项后仍提前 `break`，展示位之后的删除/非法活动未计入 `skipped`）；通过本修复前禁止进入首页收藏资源陈列（23A-07）。

## 1. 根因

`green-resources-manager/src/composables/useHomeContinueEntries.ts` 的 `loadRecentPlay` 在“按原活动顺序逐项水合”循环中，一旦成功构建的条目数达到 `HOME_RECENT_PLAY_DISPLAY_COUNT`（6）就立即 `break`（修复前第 574 行）。

- 该 `break` 位于水合循环内部，循环一旦在第 6 个成功条目处退出，查询窗口内排在展示位之后的活动就永远不会被检查：
  - 已删除资源（`resourceRow` 不在成功页面索引中）；
  - 缺 id 的水合行；
  - 缺 name 的水合行；
  - 其他无法构建 `HomeRecentPlayEntry` 的行。
- 这些行既不进入 `entries`，也不计入 `skipped`，因此 `skipped` 不是完整窗口计数。
- 接口契约（`HomeRecentPlayState.skipped`，第 135 行）明确为“无法水合的活动行计数（含已删除资源与非法行）”；ACCEPT-054 也要求完整处理去重候选，跳过删除/非法行，最后才截取最多 6 项。
- Codex 独立复现：7 条去重 play 活动，前 6 条可正常水合，第 7 条指向已删除资源；`entries.length` 正确为 6，但 `skipped` 实际为 0，契约期望为 1。

## 2. 修改文件

| 文件 | 操作 | 说明 |
|---|---|---|
| `src/composables/useHomeContinueEntries.ts` | 修改 | 移除水合循环对 `HOME_RECENT_PLAY_DISPLAY_COUNT` 的提前 `break`；改为完整扫描全部去重候选，成功条目统一收集后最终 `.slice(0, HOME_RECENT_PLAY_DISPLAY_COUNT)`；更新函数头注释 |
| `src/tests/round23-home-continue.spec.ts` | 修改 | 新增 ACCEPT-055 回归 A / B / C / E（47 → 51 例） |
| `deepseek-tasks/CURRENT-STATE.md` | 局部追加 | 仅小范围局部补丁（Section 1 当前状态与下一里程碑、Section 4 顶部新记录、Section 6、Section 7 阶段表第 23 行），未整文件重写、未重排行文、未压缩历史 |
| `deepseek-tasks/results/23-home-recent-play-full-skipped-count-fix-report.md` | 新增 | 本报告 |

未修改：HomeContinueSection.vue、HomeView.vue、useHomeRecentEntries.ts、HomeRecentStrip.vue、四语言 home.json、App.vue、GenericResourceView.vue、ResourceActivityService.ts、resourceActivity.ts、global.d.ts、preload、IPC/主进程/数据库/迁移、reading-state-repository.js、text-handlers.js、收藏/资源包/分类/右栏/推荐/主题、package.json/锁文件/tsconfig、桌宠冻结区、MASTER-PLAN 阶段结构。

## 3. 修改前后控制流

**修改前（loadRecentPlay 水合循环）**：

```text
activityQuery({limit:24}) → 校验/过滤合法 play 行 → 完整去重 → 收集去重 pageId → 每页每轮恰一次水合 →
按原活动顺序逐项水合：删除/非法行计入 skipped，成功条目 push；一达到 6 项立即 break → 提交 entries 与 skipped
```

**修改后（loadRecentPlay 水合循环）**：

```text
activityQuery({limit:24}) → 校验/过滤合法 play 行 → 完整去重 → 收集去重 pageId → 每页每轮恰一次水合 →
完整扫描全部去重候选 uniqueRows：删除/非法行计入 skipped，成功条目 push 到临时数组（不 break）→
最终 entries = collected.slice(0, HOME_RECENT_PLAY_DISPLAY_COUNT) → 提交 entries 与完整 skipped
```

关键变化：展示截取从“循环内提前 break”改为“循环结束后统一 `.slice(0, 6)`”。

## 4. 为什么展示上限不再终止 skipped 统计

循环条件不再依赖 `entries.length` 与 `HOME_RECENT_PLAY_DISPLAY_COUNT` 的比较，而是遍历完整的 `uniqueRows`。对每个候选（无论其位置是否在展示位之后）都继续执行既有的页面索引查找与 `buildPlayEntry`：`resourceRow` 缺失（已删除/不在该页）或 `buildPlayEntry` 返回 null（缺 id / 缺 name）都 `skipCount += 1` 并 `continue`。因此展示位之后的所有删除/非法行都被检查并计入 `skipped`，满足“无法水合的活动行计数”契约。

## 5. 为什么 entries 仍最多 6 项

成功条目被完整收集到临时数组 `collected`，循环结束后执行 `collected.slice(0, HOME_RECENT_PLAY_DISPLAY_COUNT)`。展示截取只作用于最终结果，`entries` 始终不超过 6 项；条目顺序仍严格保持 `activityQuery` 返回（即 `uniqueRows`）顺序，后续有效条目不会挤掉更早的前 6 项（它们被截取掉）。

## 6. 为什么不增加页面读取

页面读取（`loadPageIndex`）仍然只对“去重后收集的全部 pageId”每页每轮恰调用一次（第 539～556 行）。水合阶段只从已加载的页面索引中查找，不新增 IPC、不逐条补查、不重复读取页面。本修复只改变了“扫描候选并统计”的循环结构，未改变任何页面读取次数。

## 7. 新增测试逐项说明（round23-home-continue.spec.ts 47 → 51 例）

| 测试 | 输入结构 | 期望结果 | 真实结果 |
|---|---|---|---|
| ACCEPT-055 A：展示位之后的已删除资源仍计入 skipped | 7 条去重 play（occurredAt DESC，n1～n7）；novels 页索引只含 n1～n6（n7 已删除） | entries 恰 6 项且为 [n1..n6]；skipped=1；novels 每轮恰一次读取 | 通过 |
| ACCEPT-055 B：展示位之后的非法展示行仍计入 skipped | 7 条去重 play（n1～n7）；novels 页索引含全部 7 条，但 n7 行缺 name | entries 恰 6 项且为 [n1..n6]；skipped=1 | 通过 |
| ACCEPT-055 C：完整 24 条窗口统计 | 恰好 24 条去重 play；n1～n6 有效、n7/n8 已删除、n9 缺 name、n10～n24 有效 | entries 仍是最早 6 项 [n1..n6]；skipped=3（n7、n8 删除 + n9 非法）；novels 每轮一次；activityQuery 恰一次且只传 {limit:24} | 通过 |
| ACCEPT-055 E：页面失败 | 2 条 play（videos 页 v1 有效、novels 页读取失败） | PLAY_HYDRATION_FAILED；entries=[]；skipped=0；novels 与 videos 每轮各最多一次读取 | 通过 |
| D 保留既有补位行为 | 既有 4 个 ACCEPT-054 补位回归（补位 A/B/C/D）零删除零弱化 | 全部继续通过 | 通过 |

## 8. 真实输出（本轮命令）

| 门禁 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向 `npx vitest run src/tests/round23-home-continue.spec.ts src/tests/round23-home-recent-strip.spec.ts --silent=passed-only` | 2 files / **106 passed / 0 failed**（51 + 55） |
| 相关回归（首页/搜索/类型胶囊/活动契约/小说模型/阅读状态/推荐等 13 files） | **353 passed / 0 failed** |
| 标准全量 `npm run test:run -- --silent=passed-only`（权威复跑） | **272 files / 5311 passed / 4 skipped / 2 failed**（唯一失败为 recommendation-performance PERF-03 / PERF-12 计时抖动，按既有判例视为环境计时抖动、非本轮引入；其余 271 文件全部通过） |
| `npm run build` | exit 0（11.55s） |
| `git diff --check` | exit 0（仅既有 LF/CRLF 警告） |
| node --check | 不适用（本轮无 .js 修改，仅 .ts/.md） |

**全量失败说明**：完整套件在同一进程内多次运行结果随系统负载波动（首跑 6 failed、权威复跑 2 failed、第三次 8 failed）。所有非 PERF 失败（round23-app-shell-listener-hygiene、media-group-repository、round2c-emoji-gate）均为批量进程内负载/超时抖动，逐文件隔离复跑全部通过（app-shell 15/15、media-group 69/69、emoji-gate 39/39）。唯一跨运行稳定出现的失败是 recommendation-performance PERF-03/PERF-12 严格计时预算，属于既有环境计时抖动（ACCEPT-034/035/044/048 等多轮已记录判例）。本轮生产修改仅触及 `useHomeContinueEntries.ts`（最近播放水合循环）与 `round23-home-continue.spec.ts`，与上述任何失败文件无依赖关系。

## 9. Git、数据库、Backups、pet-data、桌宠与临时产物

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（不变；本轮测试全部 mock/内存，零访问真实 SaveData）。
- 应用根 `Backups/`：670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（不变）。
- `pet-data.json` 两处均不存在；桌宠冻结区零改动（max mtime 仍为 2026-08-14，未触碰任何 pet 文件）。
- 无新增 tmp/bak/orig/rej、调试脚本或日志；无 electron 进程残留。
- 未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未安装依赖；长期脏工作树既有未提交修改全部保留。

## 10. CURRENT-STATE 只做了哪些局部追加

本轮对 `CURRENT-STATE.md` 只做 5 处小范围局部 edit，未整文件重写、未整体格式化、未重排行文、未压缩历史：

1. Section 1 当前状态：把“由 ACCEPT-055 不通过”更新为“第23阶段｜最近播放完整跳过计数修复已实施，等待 Codex 独立验收”，并说明阻断已修复。
2. Section 1 下一里程碑：更新为“等待 Codex 独立验收本修复”，保留“通过前不得开始 23A-07 / 不得混入收藏/资源包/分类/右栏 / 不得同时重构 App.vue 与 GenericResourceView”。
3. Section 4 顶部：新增“第23阶段｜最近播放完整跳过计数修复 实施”记录（状态、生产修复、新增回归、验证、安全、明确声明、详细证据）。
4. Section 6：把下一轮唯一任务更新为“等待 Codex 独立验收本修复”，保留 Codex 已修正的“23A-04 已由 ACCEPT-051 完成、下一项才是 23A-07”事实。
5. Section 7 阶段表第 23 行：把“仍在 ACCEPT-055 修复中”更新为“最近播放完整跳过计数修复已实施，等待 Codex 独立验收，不得进入 23A-07”。

Codex 在 ACCEPT-055 验收时已删除的 §6 多余 `**`、已移除的过期 23A-04 指令、已明确的“本修复通过后才进入 23A-07”全部保留，未回退、未改回 23A-04。

## 11. 明确声明

本轮未进入首页收藏资源陈列（23A-07），未提前实施收藏、资源包、分类、统一右栏、相似推荐或缺盘徽标；未实现媒体续播位置（第25阶段）；未修改任何 reading-state 写路径；未触碰桌宠冻结区。

## 12. 下一轮边界

等待 Codex 独立验收；验收通过前不得开始 23A-07 或任何后续首页小阶段。
