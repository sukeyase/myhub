# 第23阶段｜最近播放已删除条目补位与状态文档完整性修复 — 实施报告

- 日期：2026-08-21
- 性质：ACCEPT-054 阻断修复（非新功能阶段）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 前置：ACCEPT-054 判定「第23阶段｜首页继续阅读与最近播放入口」不通过（唯一生产行为阻断 P1 + 文档完整性风险）；通过本修复前禁止进入首页收藏资源陈列。

## 1. 根因

`green-resources-manager/src/composables/useHomeContinueEntries.ts` 的 `loadRecentPlay` 在构造去重候选 `uniqueRows` 时，只要数量达到 `HOME_RECENT_PLAY_DISPLAY_COUNT`（6）就 `break`（修复前第 524 行）。页面水合与“已删除资源过滤”发生在该阶段之后，因此当最新的前 6 条 play 活动全部指向已删除资源、而第 7 条仍能正常水合时，第 7 条永远不会被检查，最终返回空数组。展示上限被错误地当作水合候选上限。

## 2. 修改文件

| 文件 | 操作 | 说明 |
|---|---|---|
| `src/composables/useHomeContinueEntries.ts` | 修改 | 去掉去重阶段对 `HOME_RECENT_PLAY_DISPLAY_COUNT` 的提前 break；更新函数头注释 |
| `src/tests/round23-home-continue.spec.ts` | 修改 | 新增补位回归测试 A～D（43 → 47 例） |
| `deepseek-tasks/CURRENT-STATE.md` | 局部追加 | 仅小范围 edit（头部状态、下一里程碑、Section 4 顶部新记录、Section 6、Section 7 阶段表第 23 行），未整文件重写 |
| `deepseek-tasks/results/23-home-recent-play-deleted-backfill-fix-report.md` | 新增 | 本报告 |

未修改：HomeContinueSection.vue、HomeView.vue、useHomeRecentEntries.ts、HomeRecentStrip.vue、四语言 home.json、App.vue、GenericResourceView.vue、ResourceActivityService.ts、resourceActivity.ts、global.d.ts、preload、IPC/主进程/数据库/迁移、reading-state-repository.js、text-handlers.js、收藏/资源包/分类/右栏/推荐/主题、package.json/锁文件/tsconfig、桌宠冻结区、MASTER-PLAN 阶段结构。

## 3. 修改前后控制流

**修改前（loadRecentPlay）**：

```text
activityQuery({limit:24}) → 校验/过滤合法 play 行 → 去重（一达到 6 条即 break）→ 收集 pageId → 每页一次水合 → 逐项水合（跳过删除项）→ 截取 6 项
```

**修改后**：

```text
activityQuery({limit:24}) → 校验/过滤合法 play 行 → 对全部合法 play 完整去重（候选只受查询 limit 24 限制，不再受展示上限影响）→ 收集全部去重 pageId → 每页每轮恰一次水合 → 按原活动顺序逐项水合（已删除/无法构造展示项跳过并计入 skipped）→ 成功构建条目后才截取最多 HOME_RECENT_PLAY_DISPLAY_COUNT=6 项
```

展示截取（修改前第 571 行 `if (entries.length >= HOME_RECENT_PLAY_DISPLAY_COUNT) break`）保留在成功构建条目之后，语义不变。

## 4. 为什么现在能够跳过删除项并由后续有效项补位

去重阶段不再截断候选，因此第 7～24 条合法 play 活动始终进入水合循环；水合循环按原活动顺序逐项处理，`resourceRow` 不在成功页面索引中的活动（已删除/不在该页）只计入 `skipped` 并继续下一项，直到成功构建 6 个 `HomeRecentPlayEntry`。因此“前 6 条删除、第 7 条有效”时第 7 条会正常补位，展示顺序仍保持 activityQuery 的 occurredAt DESC 顺序。

## 5. 为什么仍保持每页每轮一次水合

去重候选收集完成后，先对全部去重 pageId 建立唯一集合，再对每个 pageId 调用恰好一次 `loadPageIndex`（每轮），复用 ACCEPT-053 确立的三态结果（ok/failed/stale）与页面索引；水合阶段只从已加载的索引中查找，不做逐条补查、不重复读取页面、不新增 IPC。

## 6. 新增测试逐项说明（round23-home-continue.spec.ts 43 → 47）

| 测试 | 输入结构 | 期望结果 | 真实结果 |
|---|---|---|---|
| 补位 A：前 6 条候选指向已删除资源，第 7 条可水合 | 7 条去重 play（occurredAt DESC，n1～n7）；novels 页索引只含 n7 | entries=[n7]；skipped=6；novels 页每轮只读一次 | 通过 |
| 补位 B：混合场景删除项由后续有效项补足 | 9 条 play（n1、n3 删除，其余有效） | 按原顺序补足 6 项：n2,n4,n5,n6,n7,n8；长度 ≤ 6；skipped=2 | 通过 |
| 补位 C：24 条查询窗口边界 | 恰好 24 条 play（limit 窗口内），前 6 条删除，n7～n24 有效 | entries 恰 6 项且第一项 n7、末项 n12；skipped=6；novels 页每轮一次；activityQuery 恰一次且只传 {limit:24}，无虚构 action，窗口外无虚构获取 | 通过 |
| 补位 D：必需页面读取失败保持错误态 | 2 条 play：videos 页（v1 已删除、v2 在索引）、novels 页读取 ok:false | PLAY_HYDRATION_FAILED；entries=[]；skipped=0（失败页活动不计入删除 skipped） | 通过 |
| E 既有契约保留 | 现有 43 例零删除零弱化 | 活动身份权威、去重、每页一次水合、6 项展示上限、重试、旧代次与卸载晚到零写入、点击零播放/零启动/零保存、最近播放无续播或进度语义全部通过 | 通过 |

## 7. 真实输出（本轮命令）

| 门禁 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向 `npx vitest run src/tests/round23-home-continue.spec.ts src/tests/round23-home-recent-strip.spec.ts --silent=passed-only` | 2 files / **102 passed / 0 failed**（47 + 55） |
| 相关回归（首页/搜索/类型胶囊/工作区/活动契约/小说模型/阅读状态/推荐等 15 files） | **289 passed / 0 failed** |
| 标准全量 `npm run test:run -- --silent=passed-only` | **272 files / 5309 passed / 4 skipped / 0 failed**（较 Codex 基线 5305 +4 新增补位测试，0 failed） |
| `npm run build` | exit 0（5.79s） |
| `git diff --check` | exit 0（仅既有 LF/CRLF 警告） |
| node --check | 不适用（本轮无 .js 修改，仅 .ts/.md） |

## 8. Git、数据库、Backups、pet-data、桌宠与临时产物

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（不变；本轮测试全部 mock/内存，零访问真实 SaveData）。
- 应用根 `Backups/`：670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（不变）。
- `pet-data.json` 两处均不存在；桌宠冻结区零改动（本轮未触碰任何 pet 文件）。
- 无新增 tmp/bak/orig/rej、调试脚本或日志；无 electron 进程残留。
- 未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未安装依赖；长期脏工作树既有未提交修改全部保留。

## 9. CURRENT-STATE 完整前像的查找结果与处理方式

**查找结果：未发现可靠完整前像。** 搜索过的来源：

1. 当前 DeepSeek 会话原始溢出内容（`dsh-spill-gDKmMm/session-1789171d6d34/`）：仅保留 CURRENT-STATE 的 1-223 / 700-1050 / 1200-1481 三个区间的溢出文件；中间区间（原 224-699、1051-1199）从未被任何工具完整读取过，无法逐字恢复。
2. VS Code 本地历史（`%APPDATA%\Code\User\History`）：未找到任何包含“当前状态与交接/阶段状态表/调整日志”的候选文件。
3. 项目内只读副本：`deepseek-tasks` 下仅有 CURRENT-STATE.md 本体，无副本。
4. 系统临时目录：无任何 CURRENT-STATE 副本。

**处理方式**：不存在可靠完整原文，因此不根据记忆猜造或再次生成历史；保留当前文件现状（上一轮已从溢出区间精确恢复 1-223/700-1050/1200-1481，中间区间按结果文档概括重建）。本轮对 CURRENT-STATE 只做小范围、可核对的局部补丁（5 处 edit：头部状态、下一里程碑、Section 4 顶部新记录、Section 6、Section 7 阶段表第 23 行），未整文件重写、未整体格式化、未重排行文、未压缩历史。

**可检索性**：ACCEPT-004～ACCEPT-054 编号全部可检索（grep 全文件验证，无缺失）；1～8 章节标题齐备；当前状态、数据库基线与后续阶段边界均存在。后续只允许局部追加。

## 10. 明确声明

本轮未进入首页收藏资源陈列（23A-07），未提前实施收藏、资源包、分类、统一右栏、相似推荐或缺盘徽标；未实现媒体续播位置（第25阶段）；未修改任何 reading-state 写路径。

## 11. 下一轮边界

等待 Codex 独立验收；验收通过前不得开始 23A-07 或任何后续首页小阶段。
