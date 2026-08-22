# 第23阶段｜首页最近浏览横向陈列 — 实施报告

- 设计内部 ID：23A-05（仅文档定位；对外任务标题为「第23阶段｜首页最近浏览横向陈列」）
- 依据：MASTER-PLAN.md、CURRENT-STATE.md、results/23-core-home-information-architecture-design-v2.md（PLAN-041-v2 §5.1.5 / §10 / 附录 B B-1、B-2）、results/23-resource-activity-api-types-codex-acceptance.md（ACCEPT-051）。
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 验收通过前不得开始 23A-06 或任何后续首页小阶段。
- 实施日期：2026-08-21

---

## 1. 实际修改文件清单（严格白名单）

| 文件 | 操作 |
|---|---|
| green-resources-manager/src/composables/useHomeRecentEntries.ts | 新增（活动定序 + 真实水合 + visitedSessions 兜底 + 代次/卸载门禁） |
| green-resources-manager/src/components/home/HomeRecentStrip.vue | 新增（紧凑横向玻璃条，纯展示 + select） |
| green-resources-manager/src/pages/HomeView.vue | 修改（删除旧最近浏览链；接入新组合与横向陈列；局部类型过滤计算属性） |
| green-resources-manager/src/locales/zh-CN/home.json | 修改（+8 键） |
| green-resources-manager/src/locales/zh-TW/home.json | 修改（+8 键） |
| green-resources-manager/src/locales/en/home.json | 修改（+8 键） |
| green-resources-manager/src/locales/ja/home.json | 修改（+8 键） |
| green-resources-manager/src/tests/round23-home-recent-strip.spec.ts | 新增（37 例定向测试） |
| deepseek-tasks/results/23-home-recent-strip-report.md | 新增（本文件） |
| deepseek-tasks/CURRENT-STATE.md | 修改（状态同步） |

未修改：src/App.vue、src/components/GenericResourceView.vue、src/pages/RecentView.vue、
src/components/home/ResourceCard.vue、src/services/ResourceActivityService.ts、src/types/resourceActivity.ts、
src/global.d.ts、src/utils/ResourceActionHandlers.ts、src/services/favoriteService.ts、两份 preload、
electron 主进程/IPC/数据库/迁移、搜索路由与资源身份规范化契约、收藏/资源包/分类/推荐/右栏业务、
主题系统与第24阶段视觉精修、桌宠冻结区、依赖/package.json/锁文件/tsconfig/vite 配置。

## 2. 旧最近浏览链删除清单（HomeView.vue）

以下方法/数据/模板全部删除（删除前逐项确认只服务旧最近浏览，未误伤推荐区、搜索、类型胶囊、批量导入）：

- 模板：旧 resources-grid 网格 + ResourceCard 使用、旧 recent-section 内嵌空态；
- data：recentResources；
- 方法：loadAllResources、getLastAccessedFromItem、normalizeGame、normalizeImage、normalizeVideo、
  normalizeAnime、normalizeNovel、normalizeWebsite、normalizeAudio、getRecentResources、
  handleResourceClick、getAnimePageId、formatSize、formatDuration；
- 导入：ResourceCard、customPageManager、UnifiedResourceType 类型与 UnifiedResource 接口；
- 逃逸：(window as any).electronAPI（仅存在于旧 loadAllResources，已随删除清零——源码门禁断言 HomeView 全文件无 electronAPI 与 window as any）。

保留未动：推荐区（useRecommendations / RecommendationSection）、搜索（HomeSearchBar / useHomeSearchNavigation）、
类型胶囊（HomeTypeChips / homeTypeChips.ts）、批量导入卡（openBatchImport / home-open-batch-import）、
右栏开关（useWorkspacePanels）、推荐反馈（recommendationFeedbackOwner）。

## 3. 活动查询与水合流程（useHomeRecentEntries）

1. load() 递增请求代次 → window.electronAPI.activityQuery({ limit: HOME_RECENT_ACTIVITY_LIMIT })（默认 12）。
2. ok:false / 抛错 → error 状态（可重试，真实重新发起请求）；不冒充空状态、不触发兜底。
3. ok:true 且 data 为空数组 → visitedSessions 兜底（B-1 实测触发，见 §5）。
4. ok:true 且 data 非空 → 防御性校验每行（字段形状 + action 命中 RESOURCE_ACTIVITY_ACTIONS 成员校验，不通过类型断言跳过验证）；非法行计入 skipped。
5. 从合法活动行提取去重 pageId 集合，对每个 pageId 调用恰一次 sqliteGetPageData(pageId)。
6. 每页结果按真实资源 id 建索引（Map，row.id 经 BaseResources.extractPrimitiveValue 兼容两种形状）。
7. 按活动顺序还原显示顺序；活动 resourceId 在索引中缺失或名称/类型无法解析 → 该项不显示并计入 skipped，绝不伪造名称/封面/占位对象；同一资源多条活动只保留活动倒序中的首次出现（按资源去重）。
8. 每项保留稳定选择身份：key = pageId::canonicalType::resourceId、resourceId、canonicalType（normalizeResourceType 结果，与 homeTypeChips 词表一致）、pageId、occurredAt、真实名称/封面/格式、类型 labelKey 与占位 iconKey（经 homeTypeChips.ts 唯一映射事实来源派生）。

## 4. pageId 去重与索引策略

- 去重：每轮先用 Set 收集活动行中的唯一 pageId，再顺序逐个请求；每页 sqliteGetPageData 调用次数恒为 1（测试断言每页恰一次）。
- 索引：每页返回行按 String(row.id) 建 Map；活动行按 resourceId 在该索引中 O(1) 查找。
- 兜底扫描：SYSTEM_CATEGORY_IDS_FE（10 个系统页面稳定 ID = pageId，覆盖 games/software/images/single-image/videos/anime-series/novels/websites/audio/other，不恢复旧 7 页名单），每页一次请求。

## 5. B-1 / B-2 数据能力检查证据（只读查询，指纹核对通过）

方法：真实 SaveData/database.db 经 better-sqlite3 readonly 打开，SQL 与 electron/database/resource-activity.js 的 queryActivities 逐字一致（SELECT id, resourceId, resourceType, pageId, action, occurredAt FROM resource_activity ORDER BY occurredAt DESC LIMIT ?）；B-2 复刻 sqlite.js:getPageData 的页面索引读取。运行前后核对数据库 SHA-256 / 大小 / UTC mtime 完全一致（见 §12）。自动化测试全程只 mock electronAPI，未访问真实 SaveData。

**B-1 实测结果**：resource_activity 总行数 = 0；activityQuery 等价查询返回 0 行（pageId/type/action 分布均为空）。
→ **B-1 不成立：真实活动记录不足，按批准设计触发 visitedSessions 兜底**（覆盖 10 页）。

**B-2 实测结果**（页面索引行数与耗时，单次读取）：

| 页面 | 索引行数 | 耗时(ms) |
|---|---|---|
| single-image / websites / images / software / games / videos / anime-series / novels / other | 0 | 0.00～0.10 |
| audio | 5 | 0.07 |

单页返回规模极小、耗时 <0.1ms —— 水合性能可接受，**不需要**另立最小只读聚合 IPC 小阶段（停止条件未触发）。
真实库当前仅有 5 条 audio 测试数据且全部无 visitedSessions，故真实环境下最近浏览显示稳定空态（如实登记）。

## 6. visitedSessions 兜底（B-1 触发）

- 触发条件（实测证据）：真实库活动记录为 0 条（§5）。
- 实现：activityQuery 返回 ok:true 且 data 为空（或 activityQuery 能力缺失——仅测试/异常环境，与既有 ResourceActivityService.queryActivities 的 !api?.activityQuery → [] 降级约定一致）时，对 SYSTEM_CATEGORY_IDS_FE 10 页逐页 sqliteGetPageData，读取每行 visitedSessions 末项（兼容 {value:[...]} 与裸数组，只取可解析 ISO 串），按末次访问时间倒序、并列按 id 升序稳定排序，截取 HOME_RECENT_ACTIVITY_LIMIT 条。
- 兜底条目：occurredAt = visitedSessions 末项时间，action 语义归类为 view（合法 action 值），activityId 为空串。
- 无 visitedSessions 的资源不进入结果（不伪造访问时间）。
- 未修改 RecentView.vue、未新增 IPC。

## 7. skipped 规则

- 活动行形状/action 非法 → 丢弃并计入 skipped（不静默吞掉）。
- 活动 resourceId 在对应页索引中缺失（资源已删除/不在该页）→ 计入 skipped，不显示。
- 行缺 id / 名称空 / normalizeResourceType 无法归一 → 计入 skipped。
- 单页查询失败/无数据 → 该页索引为空 → 指向该页的活动行计入 skipped（不因单条缺失破坏其他成功条目）。

## 8. 错误、空、重试、请求代次与卸载处理

- 空：活动为空且兜底无数据 → 稳定空态（AppStateBlock state="empty" + noRecentBrowsing + library 语义插画）。
- 错误：activityQuery 返回 ok:false（记录 code）或抛错 → AppStateBlock state="error" + recentLoadFailed + 重试按钮。
- 重试：handleRecentRetry → recentLoad() —— 真实重新发起 activityQuery + 水合（测试断言调用次数 +1、新代次生效）。
- 请求代次：每次 load() 递增 generation；每个 await 后校验 gen === generation && !disposed，旧代次晚到结果零写入。
- 卸载门禁：composable 在组件作用域内 onScopeDispose(dispose)（无作用域时暴露手动 dispose）；卸载后活动查询与水合晚到结果均零写入（专项测试）。

## 9. 类型胶囊局部过滤兼容

- visibleRecentEntries 计算属性以 homeTypeSelection + findHomeTypeChip（唯一事实来源 homeTypeChips.ts）过滤已加载条目：纯客户端、不发起新 IPC、不修改 URL、不写资源页筛选状态。
- “更多”(overflow) 不参与过滤；“混合包”(mediaGroup) 不伪造资源类型（resourceTypes 为空 → 命中 0 条走区域空态）。
- 命中 0 条 → 区域级空状态（typeEmptyFiltered）+ typeClearFilter 清除动作（clearHomeTypeFilter 回“全部”，不静默回退）。
- 点击胶囊不重新请求数据库（测试断言 activityQuery / sqliteGetPageData 调用次数不变）。

## 10. 真实 Electron 检查结果

方法：npm run build 后以 --prod --temp-data <系统临时目录> 启动真实 Electron（better-sqlite3 经 scripts/ensure-electron-native.cjs 切 Electron ABI），经 --remote-debugging-port=9223 CDP 驱动；抽样结束后清理临时数据根并 npm rebuild better-sqlite3 恢复 Node ABI；全程不访问真实 SaveData。

真实 IPC 链路实测（临时数据根）：
1. 经 window.electronAPI.sqliteSaveResource + sqliteAddResourceToPage 在 games/software/single-image/other 四页各写入 1 条真实资源（均 ok:true）；
2. 经 window.electronAPI.activityAdd 写入 4 条 view 活动（均 ok:true，返回真实 id）；
3. activityQuery({limit:12}) 返回 4 条，按 occurredAt DESC 排序（other → single-image → software → games）；
4. 首页重载后采样：.recent-section 存在、标题“最近浏览”、横向条存在、4 个条目（名称：测试其它丁/测试图片丙/测试软件乙/测试游戏甲；类型·格式：其它 · PDF / 图片 · JPG / 软件 · EXE / 游戏 · EXE；相对时间：刚刚；条目按钮 168×77.33px —— 紧凑层级，非第二组大卡）；
5. 真实点击首项 → --selected 描边出现、可访问名正确、URL 不变、无启动/播放/写活动/保存调用；
6. 页面错误收集器 window.__grmErrors = []（零控制台错误）。

真实库只读检查（B-1/B-2）前后 SHA-256/大小/mtime 一致（§5、§12）。

## 11. 验证结果（真实命令输出）

| 项 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| 定向测试 round23-home-recent-strip.spec.ts | 37 passed / 0 failed，exit 0 |
| 相关回归（13 files：home-workspace-shell / round23-home-search-route / round23-home-type-chips / round4a-home-search / round4a-header-ownership / round4b-header-ownership / round5b-component-behavior / round5b-page-semantics / home-recommendations / recommendation-ui/home-recommendations-ui / activity-preload-contract / search-query-route / app-state-block） | 13 files / 189 passed / 0 failed，exit 0 |
| 标准全量 npm run test:run | 271 files / 5244 passed / 4 skipped / 0 failed，exit 0（较 ACCEPT-051 基线 +1 file / +37） |
| npm run build | exit 0（6.67s；HomeView 独立 chunk 22.15 kB） |
| git diff --check | exit 0（仅既有 LF/CRLF 警告） |
| node --check | 不适用（本批仅 .ts/.vue/.json/.md 文件，无 .js 修改；已实测 2h 内无任何 .js 文件被触碰） |
| 真实 Electron 抽样 | 见 §10（临时数据根 + CDP，真实 IPC 链） |

## 12. Git 与数据库安全核对

- git rev-parse HEAD = 4643cb00e9717c13cdae53de51c5aa62c31c86a2（未变）。
- git config --get remote.origin.pushurl = DISABLED；git config --get push.default = nothing。
- git status --short：704 条（较 ACCEPT-051 基线 701 增 3 个本批新增文件：useHomeRecentEntries.ts / HomeRecentStrip.vue / round23-home-recent-strip.spec.ts；HomeView.vue 与 4 个 home.json 为既有脏树条目）；长期脏工作树完整保留。
- 未 commit / push / publish / PR / reset / checkout / restore / clean / stash / npm install / npm ci。
- 真实 SaveData/database.db：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z —— 三项指纹全程不变（含 B-1/B-2 只读检查与 Electron 抽样前后核对）。
- 应用根 Backups/：670 files / 65863680 bytes / 最新 backup-v4-to-v7-2026-08-17T20-23-15.db（UTC 2026-08-17T12:23:15.1894422Z）不变。
- pet-data.json：两处均不存在。
- 桌宠冻结区：max mtime 2026-08-14T16:13:35.7844705Z，未超基线，零改动。
- 仓库根旧 results/02-result.md.bak（2026-07-13）未动；无新增 tmp/bak/orig/rej；抽样临时脚本/数据根已清理确认无残留；better-sqlite3 已恢复 Node ABI（:memory: 探针通过）。

## 13. 未提前实施声明

本轮**未提前实施**：继续阅读与最近播放（23A-06）、收藏资源陈列（23A-07）、资源包预览（23A-08）、
主要分类入口（23A-09）、右栏选择/详情/文件夹/推荐（23A-10～23A-13）、缺盘探测与可用性徽标（23A-14）、
主题系统与第24阶段视觉精修。单击最近项只发出 select 契约并保留选中描边，不启动/播放/打开/写活动/保存数据库；
缺盘徽标的具体探测与表现留待后续独立阶段，本轮未批量调用路径解析。
