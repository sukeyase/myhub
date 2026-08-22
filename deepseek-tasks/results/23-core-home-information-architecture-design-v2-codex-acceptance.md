# 第23阶段｜核心桌面 UI 实施顺序与首页职责边界设计 v2 Codex 独立验收

- 日期：2026-08-20
- 验收编号：ACCEPT-045
- 结论：**不通过。不得开始首页搜索或任何新的第23阶段 UI 实施。**
- 验收对象：`results/23-core-home-information-architecture-design-v2.md`、`results/23-core-home-information-architecture-design-v2-report.md`

## 1. 已通过部分

- 设计恢复了 MASTER-PLAN 的 23A→23B→23C→23D→23E→23F 顺序，并补齐独立 Round 23F 与真实 Electron 验收矩阵。
- 首页标题所有权、搜索路由、类型胶囊、右栏先选中后内容、真实数据来源、D 文本视觉基准映射与 App/GRV 不同批的大方向正确。
- 对 `DetailPanel`、`RecommendationSection`、`useDetailPanelState`、`useFavorites`、活动记录、媒体组、分类和可用性的代码盘点大体真实。
- 本轮只修改三份允许的 Markdown 文档；生产代码、测试、MASTER-PLAN、视觉基准、数据库、SaveData 和桌宠冻结区零修改。

## 2. 阻断问题

### A. 次要页面页头迁移会产生双页头，且修订通道互相矛盾

`23-core-home-information-architecture-design-v2.md:491` 允许六类页面新增 `AppPageHeader`，同时明确不修改 `App.vue`；这些页面当前仍因 `currentViewOwnsHeader=false` 获得 App 全局旧页头，因此同批完成后必然出现双页头。该行又要求“每页只有一个页头”，无法同时成立。

文档第 494 行虽允许同批更新 `currentViewOwnsHeader`，但这与第 491 行“不改 App.vue”、第 534 行禁止触碰 App.vue，以及第 768 行“只有 23A-15/16/17 与 23E-05 可改 App.vue”三处硬门禁冲突。

修订要求：把页头迁移拆为语义化小阶段；每个迁移阶段允许修改对应页面与 `App.vue` 中仅限 `currentViewOwnsHeader` 的名单项，保证同一 diff 内从全局所有者原子切换到页面所有者，且禁止触碰 GRV。最终旧 `content-header` 删除仍单独最后执行。

### B. 批量导入阶段的 App.vue 白名单与全局硬门禁冲突

第 456 行的 23B-01 明确允许修改 `src/App.vue`，但第 768 行 X-2 宣称授权修改 App.vue 的阶段只有 23A-15/16/17 与 23E-05，遗漏 23B-01；CURRENT-STATE 也重复了这个错误断言。

修订要求：二选一并全篇统一：若 23A-17 已完成宿主接线，23B-01 应移除 App.vue，只修改既有 `GlobalBatchImportHost` 和入口组件；若确需修改 App.vue，则 X-2/X-3、逐阶段禁止清单、CURRENT-STATE 和验收门禁必须显式加入 23B-01。不得保留互相矛盾的白名单。

### C. activityAdd 与 activityQuery 被写成同一返回结构

第 258～264 行要求同时为 `activityQuery`/`activityAdd` 补精确声明，但只给出查询返回结构 `data?: ResourceActivity[]`。真实代码中：

- `activityQuery` 成功返回 `{ok:true,data:ResourceActivity[]}`；
- `activityAdd` 成功返回 `{ok:true,data:{id:string,skipped?:boolean},message?:string}`；
- 两者失败均可能含 `code/message`。

若按现设计实施，`activityAdd` 会被错误声明成查询数组返回。

修订要求：直接复用 `src/types/resourceActivity.ts` 的 `ResourceActivityAction`、`ResourceActivity`、`ActivityAddInput`、`ActivityQueryFilter` 等类型，并为 Add/Query 分别定义准确 envelope；契约测试区分两个 channel 的参数透传。preload 测试只能证明通道和参数透传，主进程/仓储测试才负责返回数据结构。

### D. “继续播放”标题与实际能力不一致，继续阅读的数据加载入口也未确定

第 282～294 行的标题仍叫“首页继续阅读与继续播放入口”，但正文明确只能提供“最近播放”，没有续播位置或进度。该标题会继续误导实施和验收。

同时，设计只写 `useHomeContinueEntries` 筛选 novel 的 `readProgress/currentPage`，没有明确 novel 全量数据来自何处：活动记录水合只能覆盖最近活动项，不能保证覆盖所有具备阅读进度的小说。

修订要求：标题改为“第23阶段｜首页继续阅读与最近播放入口”；明确继续阅读通过一次 `sqliteGetPageData('novels')` 或已有等价真实集合入口加载全部 novel 后筛选有效进度，并定义加载失败、非法进度、排序、数量上限和卸载晚到门禁。不得把最近播放描述成续播。

### E. 首页资源包按“所有可见页面”查询会对不支持视频主成员的页面失败

第 116、319、734 行计划按“可见 pageId 集合”逐页调用 `mediaGroupList`。真实 `media-group-repository.js:147-194` 的 `resolveGroupPagePolicyTx` 要求页面的 `allowedResourceTypes` 包含 `video`，否则返回 `RESOURCE_TYPE_MISMATCH`；媒体组 main 固定为 video。十个系统页面中并非全部满足该策略。

修订要求：明确 group-capable pageId 的来源与算法：从 `categoryList()` 的 `allowedResourceTypes` 推导（包含 `video`；自定义分类空数组按仓储的 unlimited 语义处理），只对允许 video main 的页面调用 `mediaGroupList`。需要覆盖系统页、自定义受限页、自定义不限类型页、隐藏页和 `RESOURCE_TYPE_MISMATCH`，并明确分页/去重/失败隔离。不得盲调全部十个 pageId。

## 3. 验证与安全

- 文档任务未运行 tsc、全量测试或 Build，合理沿用 ACCEPT-044 最近工程证据。
- `git diff --check` exit 0，仅既有 LF/CRLF 警告。
- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db` SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`、446464 bytes、UTC `2026-08-12T14:35:13.0684147Z`，与基线一致。
- `Backups/` 670 files / 65863680 bytes；最新备份与基线一致。
- `pet-data.json` 不存在；本轮时窗内 `src/electron/public` 无文件修改；桌宠冻结区零改动。

## 4. 裁决

PLAN-041-v2 的总体结构方向可保留，但以上五项必须在同一 v2 文档和报告中修正并重新提交 Codex 验收。修订前不得进入“首页搜索入口与规范搜索路由接线”。
