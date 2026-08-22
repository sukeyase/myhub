# 第23阶段｜核心桌面 UI 实施设计最终 Codex 独立验收

- 验收编号：ACCEPT-047
- 日期：2026-08-21
- 对象：PLAN-041-v2，含 ACCEPT-045 与 ACCEPT-046 两轮修订
- 结论：**通过。PLAN-041-v2 成为第23阶段后续实施的权威执行设计，允许开始「第23阶段｜首页搜索入口与规范搜索路由接线」。**

## 1. ACCEPT-046 唯一阻断关闭

独立复核设计正文、实施报告与真实媒体组仓储后确认：

1. `categoryList()` 推导出的全部 group-capable pageId 都进入候选集合，不再按页面数量、分类位置、`sortOrder` 或系统/自定义身份提前截断。
2. 仅对通过能力筛选的候选页查询；隐藏分类、非法 ID 和不允许 `video` 的页面仍为 0 次调用，没有退回“全部可见页面”或系统十页盲调。
3. `HOME_PACKAGE_QUERY_CONCURRENCY=3` 明确限制在途请求；每个候选 pageId 恰调用一次 `mediaGroupList`，显式传递 `HOME_PACKAGE_PAGE_LIMIT=2` 与 `offset=0`，禁止无界 `Promise.all`。
4. 合并顺序固定为 `group.id` 去重 → 全局 `updatedAt DESC, group.id ASC` → 最后截取展示数量。正文给出的 `L >= N` 证明与真实仓储 `ORDER BY updatedAt DESC, id ASC` 一致，能够从所有页面首批候选求出真实全局前 N。
5. 部分失败进入 `partial` 并提示结果可能不完整，只重试失败页；全部失败才进入整体错误态。重试幂等、请求代次、旧结果作废与卸载后不回写均已定义。
6. 测试矩阵覆盖第 4 页唯一有组、第 4 页拥有全局最新组、并发峰值、每页恰一次、部分失败、失败页重试、并列排序、排序后截断、调用能力筛选及异步生命周期。

设计 §8.5.2 第 9 步“不得按每页结果先截断再排序”结合第 6 步、常量表与正确性证明，解释为禁止在仓储首批 `PAGE_LIMIT` 之外再次按页面顺序裁剪候选；不是否定显式的单页查询上限。该措辞不影响唯一可实施契约，不构成阻断。

## 2. 前序设计阻断状态

- ACCEPT-045 A：页头原子迁移与最后退役——关闭。
- ACCEPT-045 B：Round 23B 与 `App.vue` 白名单冲突——关闭。
- ACCEPT-045 C：`activityAdd`/`activityQuery` envelope 混用——关闭。
- ACCEPT-045 D：继续播放能力名失真与小说数据入口缺失——关闭。
- ACCEPT-045 E：媒体组页面能力筛选缺失——关闭。
- ACCEPT-046 P1：查询前截断前三个 group-capable 页面——关闭。

## 3. 独立工程验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- `npm run test:run -- --silent=passed-only`：267 files passed；5134 passed / 4 skipped / 0 failed；exit 0。
- `npm run build`：exit 0；908 modules transformed。
- `git diff --check`：exit 0；仅既有 LF/CRLF 警告。
- 本次待验修订只涉及 Markdown，无新增或修改 JavaScript，`node --check` 不适用。
- 应用目录在本轮文档修订时间窗内，排除 `node_modules`、`dist`、`Backups`、`SaveData` 与文档目录后，无生产或测试文件发生修改。

## 4. Git 与数据安全

- `git status --short`：695 条，与实施报告登记的修订前基线一致；保留全部既有未提交修改。
- `git diff --stat`：247 files changed / 13929 insertions / 22347 deletions，与本轮开始基线一致。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- `pet-data.json` 不存在；桌宠冻结状态不变；无 `*.tmp/*.bak/*.orig/*.rej`。
- 未 commit、push、publish、PR、reset、checkout、restore、clean、stash 或安装依赖。

## 5. 下一阶段

下一项唯一允许的代码任务是：**第23阶段｜首页搜索入口与规范搜索路由接线**（设计内部 ID 23A-02）。该批只能实现首页搜索输入与规范路由构造，不得提前实现类型胶囊、搜索执行链、资源陈列、右栏、App 壳层或资源页重构。
