# 第22阶段｜详情预览异步隔离与过期结果防护 Codex 独立验收（ACCEPT-029）

- 日期：2026-08-18
- 结论：**不通过；不得进入查看器会话收口或第23阶段。**

## 1. 已通过的生产实现与行为

- `useResourceViewers.ts` 已真实承接 generation、当前资源身份、dispose、detailPages 提交、loading/error 结算和资源字段回写门禁。
- GenericResourceView 已删除旧详情预览 watcher，只保留 loader 注入、状态暴露和卸载清理；C8 详情控制器、右栏单向契约和 activity 顺序未降低。
- 图片目录、CBZ/ZIP、游戏截图、Anime folderVideos、图片设置、A/B 乱序、close/unmount 晚到、同资源重开和字段身份回写均有真实 deferred-Promise 或 GRV 挂载测试。
- TypeScript：exit 0，0 diagnostics。
- 新增边界测试：23/23；C8：31/31；定向：15 files / 249 passed。
- 标准全量：263 files / 5024 passed / 4 skipped / 0 failed，exit 0，70.50s。
- Build：901 modules，exit 0，built in 5.17s。

## 2. 阻断问题

### 阻断一：新增测试违反类型逃逸禁令

`src/tests/round22c9-preview-request-boundary.spec.ts` 实际包含 13 处 `as unknown as Record<string, unknown>`：285、290、426、427、428、446、478、556、591、844、853、887、895 行。任务明确禁止 `unknown as X`，文件头和实施报告却声称没有该写法；源码门禁 14d 只扫描 loader，没有扫描测试文件自身，因此形成假通过。

修复必须使用真实类型、公开测试辅助读取函数或安全的 `unknown` 收窄，不能换成 `as any`、`any`、`@ts-ignore`、`@ts-nocheck` 或另一种双重断言。并新增自扫描门禁，确保本轮生产文件和测试文件均不含禁止模式。

### 阻断二：`git diff --check` 失败

`src/components/GenericResourceView.vue:2187` 是只含空格的新增行，独立执行全树和本轮三文件 scoped `git diff --check` 均 exit 2。实施报告声称 scoped exit 0，与实际结果不符。

### 阻断三：任务编号与语义标题文档不一致

- `PLAN-027` 已被 CURRENT-STATE 用于“后续小阶段标题语义化”；本轮实施在 CURRENT 中是 PLAN-028，但 `22-round22c9-report.md` 的标题、元数据、文件表、§9 仍登记 PLAN-027。
- 用户已要求后续任务主标题说明具体工作，不再以 C9/C10 作为标题；实施报告 H1 仍以 `Round 22C9` 开头。
- CURRENT 的 PLAN-028 记录声称“23 例 deferred 竞态 + 3 真实集成 + 7 源码门禁”，与实际 23 个总测试（15 loader 单元 + 3 GRV 集成 + 5 源码门禁）不一致。

这些文档必须按实际结果修正；历史追踪编号可以作为正文备注，但不能作为新任务主标题。

## 3. 安全与隔离

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库 SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，完全匹配基线。
- 应用根 Backups 仍为 670 files / 65863680 bytes；最新文件及 mtime 保持基线。
- 所有已知位置的 `pet-data.json` 均不存在；未发现 `.tmp/.bak/.orig/.rej` 产物；桌宠冻结范围未被本轮实施触碰。
- 本轮无 JavaScript 修改，`node --check` 不适用。

## 4. 下一任务

下一任务固定为“第22阶段｜详情预览验收门禁修复与文档一致性”：只清除新增测试的 13 处双重类型断言、修复 GRV 空白行、增加覆盖生产和测试源码的类型逃逸自扫描，并统一 PLAN-028、语义标题和测试数量记录。不得修改已通过审查的 loader 行为，不得进入查看器会话、推荐、媒体组、UI、主题、IPC、数据库、App.vue 或桌宠。
