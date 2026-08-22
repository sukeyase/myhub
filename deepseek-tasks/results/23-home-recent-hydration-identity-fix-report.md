# 第23阶段｜首页最近浏览水合失败与活动身份保持修复 — 实施报告

- 目标：修复 ACCEPT-052 的两项 P1 阻断（P1-1 页面水合失败三态；P1-2 活动 resourceType 权威身份）。
- 依据：deepseek-tasks/results/23-home-recent-strip-codex-acceptance.md（ACCEPT-052）、results/23-core-home-information-architecture-design-v2.md（PLAN-041-v2 §5.1.5 / §10 / §11 / §15 / 附录 B）。
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 重新验收通过前不得开始「第23阶段｜首页继续阅读与最近播放入口」或任何后续首页小阶段。
- 实施日期：2026-08-21

---

## 1. 实际修改文件清单（严格白名单）

| 文件 | 操作 |
|---|---|
| green-resources-manager/src/composables/useHomeRecentEntries.ts | 修改（阻断一：页面水合三态 + 唯一错误提交出口；阻断二：活动行权威身份） |
| green-resources-manager/src/tests/round23-home-recent-strip.spec.ts | 修改（37 → 55 例：新增 18 例行为测试 + displayRow 真实缺类型水合行工厂 + deferred 支持 reject） |
| deepseek-tasks/results/23-home-recent-hydration-identity-fix-report.md | 新增（本文件） |
| deepseek-tasks/CURRENT-STATE.md | 修改（状态同步） |

本轮保持零修改：src/pages/HomeView.vue、src/components/home/HomeRecentStrip.vue、四语言 home.json
（阻断一/二的错误态与重试已由既有 AppStateBlock 接线覆盖，无需改动页面或文案）。

## 2. 阻断一 P1-1：根因与修复

### 根因

loadPageIndex 在 sqliteGetPageData API 缺失、IPC 抛错、返回 ok:false、成功 envelope 的 data 非数组
四种情况下全部返回空 Map。调用方（活动水合与 visitedSessions 兜底）无法区分“真实空页”与“读取失败”，于是：
- 活动水合把失败页全部活动计入“资源已删除” skipped，并以 loading=false / error='' 提交 → HomeView 显示“暂无最近浏览”且无重试按钮；
- visitedSessions 兜底静默跳过失败页，把部分或空结果冒充完整成功。

### 修复：精确三态 discriminated union

新增导出类型与稳定错误码（不引入异常值、空 Map 混淆或类型断言）：

- HomePageLoadOutcome = { status:'ok'; index: Map<string,row> } | { status:'failed'; code:string } | { status:'stale' }
- HOME_HYDRATION_UNAVAILABLE = 'HYDRATION_UNAVAILABLE'（sqliteGetPageData 能力缺失）
- HOME_HYDRATION_FAILED = 'HYDRATION_FAILED'（IPC 抛错 / ok:false / data 非数组）

三态语义：
1. **成功**：携带按真实 id 建好的页面索引；成功空数组 → 空索引（真实空页），与失败严格区分；
2. **失败**：携带稳定错误码，表示“无法判定资源是否存在”——绝不是“已删除”；
3. **stale**：请求代次已失效或组件已卸载（调用方零写入）。

### 错误语义与重试

- 新增唯一错误提交辅助 commitError(gen, code)：每个失败出口（activityQuery ok:false / 抛错、
  水合任一必需页面失败、兜底任一页失败）统一经它提交，内部执行 gen === generation && !disposed 门禁。
- 活动水合：任一必需 pageId 读取失败 → commitError 并结束 loading；该页活动不计入“资源已删除” skipped；
  不提交成功空态；HomeView 既有 AppStateBlock 错误态与重试按钮直接生效（HomeView 零修改）。
- visitedSessions 兜底：任一页失败 → commitError，不静默省略失败页、不把部分结果冒充完整结果。
- 重试 = 再次 load()：新代次真实重新调用 activityQuery 与相应页面 sqliteGetPageData（测试断言调用次数 +1）。
- 旧代次失败/成功晚到、卸载后成功/失败/异常晚到：均因代次与 disposed 门禁零写入。

## 3. 阻断二 P1-2：根因与修复

### 根因

hydrateActivities 调用 buildEntryFromRow 时未传入活动行 resourceType；buildEntryFromRow 内部执行
normalizeResourceType(readString(row, 'resourceType'))，错误依赖水合 JSON 内重复字段。真实事实：
sqliteGetPageData 只解析资源表 jsonData 并展开，不承诺为旧数据补写 resourceType（真实 video 表存在
缺少 resourceType 的既有行）；旧测试 helper 为所有 mock 行补了 resourceType，掩盖了该分支。

### 修复：活动行 resourceType 为水合路径权威身份

- buildEntryFromRow(row, pageId, occurredAt, action, activityId, canonicalType)：canonicalType 由调用方传入，
  水合行只提供 id / 名称 / 封面 / resourcePath（格式）等展示字段；函数内部不再读取 row.resourceType。
- 活动水合路径：先对活动行执行 normalizeResourceType(row.resourceType) 得到权威 canonicalType；
  规范化失败 → 该活动作为非法活动行计入 skipped，且不请求该行页面（不生成假身份）。
- 以活动权威类型作为：canonicalType、entry key 身份部分、类型胶囊过滤身份、类型标签与占位图标映射输入、
  封面派生的类型输入（singleImage 封面回退）。
- 水合 JSON 缺少 resourceType → 合法活动仍正常显示（新增 displayRow 真实缺类型用例）；
  水合 JSON resourceType 与活动行不一致 → 活动身份胜出，JSON 不得覆盖（一致性差异被忽略，不改身份）。
- visitedSessions 兜底没有活动行：继续使用真实水合行自身资源身份（normalizeResourceType(readString(row,'resourceType'))，
  无合法身份的行不进入结果），不扩大为新的页面身份系统、不修改 IPC。

## 4. 新增测试矩阵（round23-home-recent-strip.spec.ts，37 → 55 例）

活动水合失败（阻断一）：
1. activityQuery 成功、页面返回 ok:false → error 非空、loading false、不显示成功空态、skipped 不增加为删除；
2. 页面读取抛错 → 错误态；
3. sqliteGetPageData API 缺失 → 错误态（HYDRATION_UNAVAILABLE）；
4. ok:true 但 data 非数组 → 错误态（HYDRATION_FAILED）；
5. 多 pageId 一个成功、一个失败 → 整体错误态，成功页结果不冒充完整成功，失败页活动不计入删除 skipped；
6. 重试：activityQuery 与页面读取调用次数均 +1，第二轮成功后错误清除并显示真实条目；
7. 第一轮水合失败晚到、第二轮成功先完成 → 第一轮不得覆盖第二轮（deferred + flushPromises 时序控制）；
8. dispose 后水合失败晚到 → entries/loading/error/skipped 全部不再写入。

visitedSessions 兜底失败（阻断一）：
9. 活动数组为空、十页扫描中某页 ok:false → 错误态，不冒充空态；
10. 十页扫描中某页抛错 → 错误态；
11. 兜底路径缺少 sqliteGetPageData → 错误态（HYDRATION_UNAVAILABLE）；
12. 兜底失败后重试成功 → 真实重发 activityQuery 与页面请求并正确提交结果；
13. 兜底旧代次晚到与卸载晚到均零写入（deferred + flushPromises）。

活动身份（阻断二）：
14. 活动 resourceType 合法、水合 JSON 缺少 resourceType → 条目仍显示，canonicalType/key/标签/图标全部来自活动；
15. 活动 resourceType 与水合 JSON 不一致 → 活动身份胜出，JSON 不得覆盖 canonicalType/key/过滤；
16. 活动 resourceType 无法规范化 → 计入 skipped、不生成假条目、不请求该行页面；
17. 既有契约不回退：活动顺序、同资源去重、pageId 每轮一次读取。

HomeView 集成新增：页面水合失败 → AppStateBlock 错误态（非空态）+ 重试真实重发后恢复真实条目。

## 5. 验证结果（真实命令输出）

| 项 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| 定向测试 round23-home-recent-strip.spec.ts | 55 passed / 0 failed，exit 0 |
| 相关回归（13 files：home-workspace-shell / round23-home-search-route / round23-home-type-chips / round4a-home-search / round4a-header-ownership / round4b-header-ownership / round5b-component-behavior / round5b-page-semantics / home-recommendations / recommendation-ui/home-recommendations-ui / activity-preload-contract / search-query-route / app-state-block） | 13 files / 189 passed / 0 failed，exit 0 |
| 标准全量 npm run test:run | 271 files / **5261 passed / 4 skipped / 1 failed**，exit 1（唯一失败为 recommendation-performance PERF-12 并行计时抖动 6091.86ms vs 6000ms 预算；本轮零触碰推荐引擎代码，低负载隔离复跑 **14/14 passed**，沿用 ACCEPT-034/035/048/051 判例） |
| npm run build | exit 0（5.86s） |
| git diff --check | exit 0（仅既有 LF/CRLF 警告） |
| node --check | 不适用（本批仅 .ts/.spec.ts/.md 文件，无 .js 修改） |

## 6. Git、数据库与安全核对

- git rev-parse HEAD = 4643cb00e9717c13cdae53de51c5aa62c31c86a2（未变）。
- git config --get remote.origin.pushurl = DISABLED；git config --get push.default = nothing。
- 真实 SaveData/database.db：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z。
- 应用根 Backups/：670 files / 65863680 bytes / 最新 backup-v4-to-v7-2026-08-17T20-23-15.db（UTC 2026-08-17T12:23:15.1894422Z）。
- pet-data.json 两处均不存在；桌宠冻结区零改动；无新增 tmp/bak/orig/rej；未 commit / push / install。
- 本轮未访问真实 SaveData（测试全部 mock electronAPI；未运行真实 Electron 抽样——本批仅改数据组合层与测试，未改页面/组件/文案，真实 Electron 视觉面与 23A-05 首轮验收一致）。

## 7. 未提前实施声明

本轮未提前实施：继续阅读与最近播放、收藏、资源包、分类、右栏或缺盘探测；未修改 HomeView / HomeRecentStrip /
四语言文案 / preload / 主进程 / IPC / 数据库与迁移 / ResourceActivityService / App.vue / GenericResourceView / RecentView / 桌宠冻结区。