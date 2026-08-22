# 第23阶段｜活动记录添加与查询类型声明分别补齐 Codex 独立验收

- 验收编号：ACCEPT-051
- 日期：2026-08-21
- 对象：设计内部 ID 23A-04
- 结论：**通过。允许进入「第23阶段｜首页最近浏览横向陈列」，不得提前实施继续阅读、收藏、资源包或右栏。**

## 1. 独立代码审查

1. `src/global.d.ts` 顶部复用 `ResourceActivity`、`ActivityAddInput`、`ActivityQueryFilter`，没有重复定义既有字段模型。
2. `activityAdd` 与 `activityQuery` 分别声明为两个精确 discriminated union：Add 成功 data 为 `{id:string; skipped?:boolean}` 并允许可选 message；Query 成功 data 为 `ResourceActivity[]`；失败分支均有 `ok:false/code/message`。
3. 两个方法没有共用 `ActivityIpcResult`、`ActivityQueryResult` 或其他宽泛 envelope，没有新增宽泛索引签名或类型逃逸。
4. 聚焦 spec 同时包含编译期形状断言、成功/失败收窄消费、两条 preload channel 与同一对象引用透传，并明确不把 mock invoke 返回值冒充运行时 envelope 证据。
5. 两份 preload、主进程、数据库、`resourceActivity.ts`、`ResourceActivityService.ts`、页面和组件均未被本批修改。

## 2. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 活动契约定向测试：3 files / 111 passed / 0 failed。
- 标准全量：270 files / 5207 passed / 4 skipped / 0 failed。实施报告记录的单次 PERF-03 并行计时抖动在 Codex 本轮全量复跑中未复现。
- `npm run build`：exit 0。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本批无新增或修改 `.js` 文件，`node --check` 不适用。

## 3. 范围与安全

- `git status --short`：701 条；相对 ACCEPT-050 增加一个聚焦 spec 条目，符合交付结构；长期脏工作树完整保留。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- 两处 `pet-data.json` 均不存在；桌宠冻结区未被本批修改。
- 仓库根既有 `results/02-result.md.bak` 保持 2026-07-13 时间戳，本轮未修改或删除；未发现本批新增临时产物。

## 4. 下一步

允许实施「第23阶段｜首页最近浏览横向陈列」。该批应以活动记录定序、水合真实资源、请求代次/卸载隔离和横向紧凑陈列为唯一目标；不得混入继续阅读、收藏、资源包、分类或右栏。
