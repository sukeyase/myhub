# 第23阶段｜首页最近浏览水合失败与活动身份保持修复 Codex 独立验收

- 验收编号：ACCEPT-053
- 日期：2026-08-21
- 结论：**通过。ACCEPT-052 的两个 P1 阻断均已关闭，“第23阶段｜首页最近浏览横向陈列”完成；允许进入「第23阶段｜首页继续阅读与最近播放入口」。**

## 1. 阻断关闭情况

### P1-1 已关闭：页面水合成功、失败与 stale/disposed 精确分离

1. `loadPageIndex` 返回 `HomePageLoadOutcome` discriminated union：`ok` 携带索引、`failed` 携带稳定错误码、`stale` 表示旧代次或已卸载。
2. API 缺失、IPC 抛错、`ok:false` 和非数组 data 均不再生成空 Map；成功空数组才生成真实空索引。
3. 活动水合任一必需页面失败会经唯一 `commitError` 进入错误态，不增加“资源已删除” skipped，也不提交部分成功或空态。
4. visitedSessions 十页兜底任一页失败同样进入错误态，不静默省略失败页。
5. 重试真实重新调用 activityQuery 与页面读取；旧代次和卸载后成功、失败、异常晚到均零写入。

### P1-2 已关闭：活动 resourceType 成为活动水合的权威身份

1. 活动行先经 `normalizeResourceType` 得到 canonicalType；非法身份计入 skipped 且不请求页面。
2. `buildEntryFromRow` 由调用方传入 canonicalType，不再读取水合 JSON 的 resourceType 决定身份。
3. 水合 JSON 缺少 resourceType 时合法活动仍可显示；与活动类型冲突时活动身份仍决定 key、过滤、标签、图标和封面派生。
4. visitedSessions 兜底没有活动行，继续使用水合行自身身份，未扩大 IPC 或页面身份体系。

## 2. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 修复定向与核心相关测试：5 files / 139 passed / 0 failed，其中最近浏览 spec 为 55 passed。
- 首页相关回归：13 files / 189 passed / 0 failed。
- 标准全量：271 files / 5262 passed / 4 skipped / 0 failed；实施报告中的 PERF-12 单次计时抖动未在 Codex 本轮复跑中复现。
- `npm run build`：exit 0。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本修复无新增或修改 `.js` 文件，`node --check` 不适用。

## 3. 范围与安全

- 修复代码范围限于 `src/composables/useHomeRecentEntries.ts` 与 `src/tests/round23-home-recent-strip.spec.ts`；HomeView、HomeRecentStrip、四语言文案、App.vue、GenericResourceView、preload、主进程和数据库均未被本修复修改。
- `git status --short`：704 条；长期脏工作树完整保留。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- 两处 `pet-data.json` 均不存在；桌宠冻结区未修改；未发现本批新增 `.js`、tmp、bak、orig 或 rej。

## 4. 下一步

允许实施「第23阶段｜首页继续阅读与最近播放入口」。必须严格区分真实小说阅读进度与仅有活动记录的“最近播放”；第23阶段没有权威媒体续播位置，不得使用“继续播放/继续观看”能力名，不得显示媒体进度条、百分比或时间点。
