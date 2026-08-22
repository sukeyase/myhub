# 第23阶段｜核心桌面 UI 实施顺序与首页职责边界设计（v2 修订版）

- 日期：2026-08-20
- 设计编号：PLAN-041-v2（修订 PLAN-041；本轮不自行分配验收编号，等待 Codex 独立验收）
- 性质：**只读分析与设计修订**。本轮未修改任何生产代码、测试代码、路由、IPC/preload、数据库、SaveData、主题 CSS、主题资产、桌宠冻结区、package.json、tsconfig 或 vite 配置；未新增任何 Vue/TS/JS 文件；未安装依赖；未运行全量测试与 Build（理由见 §15.4）。
- 结论状态：**本修订不自行宣称已验收。v2 通过 Codex 验收前，不得开始首页搜索、类型胶囊、收藏陈列、资源包预览、右栏或任何其他第23阶段 UI 实施。**
- 代码阻断的实测状态（重要，与本轮任务书的前提有出入，如实登记）：任务书写明“当前唯一允许的下一项代码任务仍是第23阶段｜首页工作区测试 electronAPI 类型逃逸修复”，这与 ACCEPT-043 时点一致；但本轮实测 `CURRENT-STATE.md`（2026-08-20 更新）第 49～54 行显示该修复**已由 ACCEPT-044 验收通过、ACCEPT-043 唯一阻断已关闭**，验收记录为 `results/23-home-workspace-electron-api-type-fix-codex-acceptance.md`；`src/tests/home-workspace-shell.spec.ts` 现况为第 43 行 `vi.unstubAllGlobals()`、第 56 行 `vi.stubGlobal('electronAPI', api)`，全文无 `as any`。因此**当前唯一阻断是“本 v2 设计尚未通过 Codex 验收”**；v2 通过前不得开始 23A-02 及其后任何 UI 实施。本轮未修改该测试文件，也未开始任何代码实施。
- 权威基准：
  1. `deepseek-tasks/MASTER-PLAN.md` §4/§8/§15（阶段顺序、Round 边界、验收模板）；
  2. `deepseek-tasks/assets/visual-baselines/d-home-target-v1-text-spec.md`（626 行，第1～28 节全文已阅读；D 主题首页图片的完整文字替代基准）；
  3. 真实代码（本轮实测，见 §2）。
- 历史文件保留：`23-core-home-information-architecture-design.md`（PLAN-041）与 `23-core-home-information-architecture-codex-acceptance.md`（ACCEPT-041）以及全部既有 Codex 验收记录均未被覆盖、未被删除。

---

## 0. 交付物、范围与权威关系

### 0.1 本轮交付物（三份文档，其他一律不改）

| 序号 | 文件 | 操作 |
|---|---|---|
| 1 | `deepseek-tasks/results/23-core-home-information-architecture-design-v2.md` | 新增（本文件） |
| 2 | `deepseek-tasks/CURRENT-STATE.md` | 更新（状态与阻断同步） |
| 3 | `deepseek-tasks/results/23-core-home-information-architecture-design-v2-report.md` | 新增（本轮实施报告） |

`MASTER-PLAN.md` **不修改**：其 §8 已定义正确的 Round 23A～23F 顺序，本设计的作用是让实施表恢复与它一致。本轮未发现 MASTER-PLAN 自身的新产品边界矛盾，因此不停止、不改写。

### 0.2 与既有设计文档的权威关系

| 文档 | v2 之后的地位 |
|---|---|
| `MASTER-PLAN.md` | 阶段与 Round 边界的唯一权威，v2 完全服从 |
| `d-home-target-v1-text-spec.md` | D 首页视觉与交互的唯一可执行基准（不能识图时以其产品约束、布局关系、交互解释和响应式规则为准），v2 只引用不修改 |
| **本文件（PLAN-041-v2）** | 第23阶段 Round 23A～23F 的**权威候选实施表**；等待 Codex 验收 |
| `23-core-home-information-architecture-design.md`（PLAN-041） | 历史证据保留；ACCEPT-041 的验收记录保留；**不再作为后续实施的唯一执行表**（其 H/S/G/T 顺序表被本文件 §4 取代） |
| `23-core-interface-information-architecture-design-v2.md`（PLAN-035-v2） | 壳层监听与 preload 契约部分（其 §4/§7/§8）仍然有效且已由 ACCEPT-039/040 落地；其 §6 批次表中与本文件冲突的顺序部分以本文件为准 |

---

## 1. 修订触发与原设计问题闭环

修订触发：ACCEPT-043 重新验收不通过（唯一阻断为 H1 新增测试的两处 `(window as any).electronAPI`），随后复核 PLAN-041 的后续实施表时发现下列 8 类顺序与职责边界问题。

| # | 原设计问题 | 事实证据 | v2 处置 | 章节 |
|---|---|---|---|---|
| 1 | 顶层顺序与 MASTER-PLAN 冲突：PLAN-041 §12/§13 声称“未改变顺序”，却把资源工作区改造（G1～G4，属 Round 23D）排在批量导入（T1，Round 23B）和分类中心（T2，Round 23C）之前 | PLAN-041 §12.5 顺序 “H→S→G→T”，§13 映射 G=23D、T1=23B、T2=23C | 顶层顺序强制恢复为 23A→23B→23C→23D→23E→23F；实施表顺序与 Round 顺序**逐行一致**，禁止“声称不变但表格倒序” | §3、§4 |
| 2 | 缺 Round 23F | PLAN-041 §13 把 Round 23F 只映射为“三主题视觉验收”，无独立验收小阶段 | 新增独立小阶段「第23阶段｜核心桌面 UI 真实 Electron 整体验收」，含 13 类必测面与完整验收矩阵；验收发现的问题必须拆成新的语义化修复小阶段 | §4、§5.6、§14 |
| 3 | 首页标题所有权错误 | 真实代码：`HomeWorkspaceShell.vue` 第 24～30 行已在 `#header` 插槽渲染 `AppPageHeader`；`HomeView.vue` 不再引用它。PLAN-041 §12.2 H2 却写“标题由首页自渲染（AppPageHeader）” | 明确保留 HomeWorkspaceShell 的标题所有权；搜索阶段只负责搜索入口与中央内容布局，禁止在 HomeView 再建第二个 AppPageHeader、禁止迁移或复制标题状态 | §6 |
| 4 | 首页搜索契约缺失 | `useNavigation.navigateTo(viewId)` 只接收页面名（`useNavigation.ts:100-120`：`router.push({ name: viewId })`，失败回退 home），无法携带关键词 | 首页搜索必须复用 `buildSearchLocation({ keyword })`（`searchQueryRoute.ts:208`）并由 Vue Router 导航到其返回的规范目标；trim、空白、128 上限、失败与重复导航、Tag 递进归属全部定义 | §7 |
| 5 | 类型胶囊模型缺失，“混合包”“更多”有被当成资源类型的风险 | 真实规范身份集合只有 11 项（`searchQueryRoute.ts:33-36`）；pageConfig 的 `resourceTypes` 是另一套 PascalCase 词表（`configs/pages/*.json`）；两者由 `mediaResourceIdentity.ts`/`resourceReference.ts` 归一 | 定义可验证的类型胶囊模型（id/四语言 labelKey/resourceTypes/溢出项/局部过滤/搜索路由四个布尔位），“更多”只做界面溢出、“混合包”只映射真实资源组，组合胶囊映射到真实规范身份数组，并给出往返校验门禁 | §8 |
| 6 | 右栏依赖顺序错误 | PLAN-041 §12.2 先 H4（右栏内容）后 H5（选中联动与异步收口） | 顺序改为：先建立选中状态唯一所有者与右栏开关契约，再分四批实施基础详情 / 文件夹与资源组成员 / 相似推荐与异步隔离；并给出 DetailPanel 与 RecommendationSection 的真实复用判定 | §9 |
| 7 | 首页需求被合并且数据来源未查清 | PLAN-041 H3 把最近浏览、收藏普通卡、资源包大卡合成一批；未区分继续阅读/播放的真实持久化能力；把详情推荐上下文写成不存在的 `{kind:'detail'}`（真实类型只有 resource/folder/mediaGroup/home，`types/recommendation.ts:56-60`） | 最近浏览、继续阅读/播放、收藏陈列、资源包预览、主要分类各自独立小阶段；逐项给出真实数据来源、缺口与延后归属；推荐上下文更正为 `{kind:'resource'}` | §5.1、§10 |
| 8 | 小阶段范围过大、标题使用流水编号 | PLAN-041 用 H1～H5/S1～S3/G1～G4/T1～T3 作为对外可见的批次名 | 全部对用户展示的任务标题一律语义化；文档内部另设非标题阶段 ID（`23A-01` 形式）仅用于表格定位；每批一个主要目标、独立白名单、独立回退、独立验收 | §4、§5 |

---

## 2. 真实代码与组件能力盘点

本节全部数据为 2026-08-20 实测（行数按 UTF-8 内容行计，与 `read` 工具一致；`Get-Content` 默认解码会少计，禁止再引用其结果）。

### 2.1 首页与壳层结构

| 文件 | 行数 | 当前真实角色 | 首页系列可否触碰 |
|---|---:|---|---|
| `src/App.vue` | 1974 | 应用壳层：TabBar、全局左导航、全局旧页头（`content-header`，第 151 行，仍服务未迁移页面）、router-view、全局对话框/通知/音频、批量导入宿主（目标分类遮罩 221～257、共享对话框 259～272、`buildBatchImportTargetPages` 897、`openSidebarBatchImport` 915、焦点治理 930/942、phase watcher 1255、`home-open-batch-import` 监听 1507/1596） | 首页与 GRV 系列绝不触碰；仅 23A-15/16/17（壳层组件化）、23E-04～23E-07（**仅 `currentViewOwnsHeader` 名单项**）、23E-08（页头退役）可动 |
| `src/components/GenericResourceView.vue` | 5713 | 资源工作区（筛选轨 + 集合 + 右栏 + 查看器 + 对话框） | 仅 Round 23D 可动；与 App.vue 永不同批 |
| `src/pages/HomeView.vue` | 607 | 首页：`HomeWorkspaceShell`（只用 `#main`）+ 推荐区 + 批量导入卡 + 最近浏览网格 | 主要改造对象 |
| `src/components/home/HomeWorkspaceShell.vue` | 108 | 首页工作区外壳：`AdaptiveWorkspaceShell`（`left-open` 恒 false、无 `#left`）；**`#header` 内自渲染 `AppPageHeader`（标题所有者）**；`#right` 接线 `ResourceContextPanel` 并预留 `#right-content` 插槽；右栏开关单向 `update:rightOpen` 透传 | 是 |
| `src/components/ui-shell/AdaptiveWorkspaceShell.vue` | 171 | 三栏外壳：`matchMedia('(max-width: 800px)')`→compact、`(max-width: 1100px)`→tablet；`rightOverlay = mode !== 'desktop'`；遮罩按钮与 ESC 都走 `closeOverlays()` → `emit('update:rightOpen', false)`；无 `#left` 插槽时不渲染左面板与左折叠按钮 | 复用，不改逻辑 |
| `src/components/library-shell/ResourceContextPanel.vue` | 32 | 右栏外壳（title/ariaLabel + header/actions/默认/footer 插槽），已被首页真实使用 | 复用 |
| `src/components/library-shell/ResourceCollectionGrid.vue` | 89 | 集合网格骨架（items/viewMode/state/itemKey + toolbar/loading/error/empty/item 插槽，`retry` 事件），当前仅 `index.ts` 导出，零页面引用 | 可复用 |
| `src/components/library-shell/ResourcePackageCardShell.vue` | 63 | 资源包卡骨架（title/ariaLabel/expanded + cover/summary/actions/details 插槽，`toggle` 事件），零引用 | 可复用（需在资源包阶段先定契约） |
| `src/components/library-shell/LibraryPageFrame.vue` | 47 | 页框（header/actions/search/categories/sections/detail 插槽），当前仅 GRV 使用 | 可复用 |
| `src/components/common/AppPageHeader.vue` | 101 | 页面标题区（title/description/icon） | 复用，不重复实例化 |
| `src/components/common/AppStateBlock.vue` | 224 | 空/加载/错误状态块（含 action 重试） | 复用 |
| `src/components/common/AppChip.vue` | 187 | 胶囊（现由 SearchView/FavoritesView 使用） | 复用 |
| `src/components/home/ResourceCard.vue` | 379 | 现首页与 `RecentView` 共用卡 | 首页新陈列不得就地改写它（`RecentView.vue` 仍消费） |
| `src/components/DetailPanel.vue` | 1326 | **自含全屏模态**：根节点 `.detail-overlay`（第 2 行，`v-if="visible"`，固定遮罩）+ `.detail-content`；props：visible/item/type（validator 只接受 `game|software|image|album|video|audio|novel|website|file|folder`）/isRunning/stats/actions/onUpdateResource/onToggleFavorite/groupData/groupMemberRole；emits：close/action/update-rating/update-comment/toggle-favorite/tag-click/open-group；含评分与评论编辑、`onUpdateResource` 写库回调、硬编码中文文案、主题资产租约 | **不得原样放入固定右栏**（§9.3） |
| `src/components/recommendation/RecommendationSection.vue` | 216 | 纯展示（hits/loading/disabled/error/errorCode/limit/feedbackEnabled；emits refresh/select/dismiss/reduce-tag/clear-feedback），请求由 `useRecommendations` 发出；现被 HomeView 与 GRV 同时使用 | 原样复用（列数由外层容器 CSS 控制），**文件本体零修改** |

### 2.2 状态与数据 composable（真实契约）

| 文件 | 行数 | 契约要点 |
|---|---:|---|
| `src/composables/useWorkspacePanels.ts` | 41 | 纯状态：leftOpen/rightOpen + set/toggle/closePanels；持久化留给调用方；无 ESC/遮罩职责 |
| `src/composables/useDetailPanelState.ts` | 97 | 唯一所有者：isOpen/selectedItem；`show`＝先写 selectedItem 再置 isOpen，提交完成后才触发 `onOpened`；`close`＝先关后清；`dispose` 后 show/close 无副作用；**无 generation/请求代次**（异步隔离必须由消费方自建） |
| `src/composables/useFavorites.ts` | 285 | 只提供**收藏资源**：`favoritesList({ pageIds })` + `resourceTypeRegistry` 水合；跨窗口广播（false 精确移除 / true 300ms 防抖整体重载）；类型/名称/Tag 组合筛选；**不提供文件夹、资源组或资源包收藏** |
| `src/composables/useNavigation.ts` | 200 | `navigateTo(viewId)` 只接页面名，失败回退 home；`navigateToCustomCategory(categoryId)` 走 `category-detail`，失败回退 category-center |
| `src/composables/useRecommendations.ts` | 300+ | 选项 `{ context: Ref|fn|value, limit }`；context 支持响应式；每次刷新生成 `operationId`，await 后校验 `state.operationId !== opId || disposed` 丢弃晚到结果；DATABASE_BUSY 单次重试；结果经 `electronAPI.recommendQuery` |
| `src/utils/searchQueryRoute.ts` | 261 | `buildSearchLocation(conditions)`：全空 → `{name:'search'}` 且**不产出空 query**；keyword 先 trim，仅 `0 < length <= 128` 才写入；resourceTypes 逐项必须命中 11 项规范身份白名单；`parseSearchQuery` 永不抛错 |
| `src/utils/categoryRoute.ts` | 57 | `SYSTEM_CATEGORY_IDS_FE`＝10 个系统分类稳定 ID（= pageId）；`buildCategoryLocation(id)`：系统 ID → `{name: pageId}`，合法 `custom-*` → `category-detail`，其他 → `category-center` |
| `src/utils/mediaResourceIdentity.ts` | 58 | `normalizeMediaResourceIdentity`（原始串 → 规范身份）与 `resolveMediaPageId`（规范身份 → pageId，含 `videoFolder → anime-series`、`audioFolder → audio`） |
| `src/utils/favoriteStatus.ts` | — | 容器身份 `audioFolder/videoFolder/animation` 一律不可收藏 |
| `src/utils/iconRegistry.ts` | 500+ | `IconKey` 联合类型不含 `more`/`ellipsis`/`heart`；收藏用 `star-filled`/`star-outline`；资源类型图标别名齐备（game/manga/single-image/software/video/anime/novel/website/audio/other） |

### 2.3 真实词表与枚举（设计必须以此为依据）

1. **规范资源身份（搜索路由白名单，`searchQueryRoute.ts:33-36`，实测 11 项）**：`games`、`software`、`manga`、`singleImage`、`video`、`videoFolder`、`novel`、`website`、`audio`、`audioFolder`、`other`。（该常量注释写“10 个规范身份”，与实际 11 项不一致；本设计按实际集合执行，不修改该文件，并在 §16 附录 B 登记为需实施前复核的注释偏差。）
2. **页面配置（`configs/pages/*.json` + `pageOrder.json`，10 页）**：`single-image`（单图喵/SingleImage）、`websites`（网站/Website）、`images`（漫画/Image+Manga）、`software`（软件/Software）、`games`（游戏/Game）、`videos`（电影/Video）、`anime-series`（番剧/Anime）、`novels`（小说/Novel）、`audio`（声音/Audio）、`other`（其它/Other）。pageConfig 的 `resourceTypes` 是 PascalCase 词表，**不能直接写入搜索路由**。
3. **系统分类 ID = pageId**（`categoryRoute.ts:13-16`），与页面配置 10 个 id 完全一致。
4. **活动记录**：`resource_activity` 表；`activity-add`/`activity-query` IPC（`electron/main.js:452/463`）；`queryActivities({limit, resourceId, resourceType, pageId})` 返回 `{id,resourceId,resourceType,pageId,action,occurredAt}` 按 `occurredAt DESC`；合法 action 为 `view|open|play|read`；去重窗口 1500ms，上限 10000 条 / 180 天。
5. **preload 分布**：主窗口与文件夹窗口经 `electron/utils/resolve-preload-path.js` 优先解析 `electron/preload.js`（含 `sqliteGetPageData`、`activityAdd`、`activityQuery`、`favoritesList`、`mediaGroupList`、`mediaGroupGetByResource`、`folderGet`、`folderAncestors`、`categoryList`、`categoryResourceCounts`、`recommendQuery`、`resolveResourcePath`）；`public/preload.js`（341 行）缺 `sqlite*` 与 `activity*`，仅作打包回退副本 —— **本设计不改动任何 preload**，该差异登记为风险（§15.1）。
6. **`src/global.d.ts`**：已声明 `sqliteGetPageData`、`favoritesList`、`mediaGroupList`、`mediaGroupGetByResource`、`recommendQuery`、`folderGet`、`folderAncestors`；**未声明 `activityQuery`/`activityAdd`**（落入第 565 行 `[key: string]: any` 索引签名）。
7. **可用性状态**：`resolve-resource-path` 返回 `StorageResolutionStatus`（`AVAILABLE`/`DRIVE_NOT_CONNECTED`/`RESOURCE_NOT_FOUND`/`BINDING_REQUIRED`/`BINDING_UNRELIABLE`/`INVALID_BINDING`/`UNSUPPORTED`/`INVALID_ARGUMENT`/`STORAGE_ENUMERATION_FAILED`），前端经 `services/ResourceAvailabilityService.resolveResourceAvailability` 逐资源查询；**没有批量缺盘查询**。
8. **进度字段**：`configs/resources/novel.ts` 有 `readProgress`/`currentPage`（saveable），主进程 `electron/database/reading-state-repository.js` 是其权威事务写入者（8 键 CAS，仅 novel 表）；`types/video.ts:22` 的 `watchProgress` 只被旧 `utils/VideoManager.ts` 读写，不在 SQLite 资源链路上；漫画/音频/EPUB/PDF 无持久化播放或阅读位置。
9. **最近访问派生字段**：`visitedSessions`（各资源类 saveable `ResourceField<string[]>`），`lastPlayed/lastViewed/lastWatched/lastVisited` 均为其 getter（例：`configs/resources/game.ts:124-127`），**不是独立持久化列**。
10. **旧页头仍在服务的页面**：`App.vue:151` 的 `content-header` 在 `currentViewOwnsHeader`（第 517～532 行）为 false 时渲染，即 `debug`、`users`（含 users-profile/achievements/statistics）、`messages`、`help`、`changelog`、`collections` 仍依赖它。这些页面**当前没有任何 `AppPageHeader` 实例**（`src/pages` 全量 grep 只有 CategoryCenterView / CategoryResourceView / DatabaseView / FavoritesView / RecentView / ResourceView / SearchView / SettingsView 引用它）。它们各自的现状：`DebugView.vue` 有本地 `.debug-header`（`<h2>Debug 页面</h2>` + 描述段）；`MessageCenterView.vue` 有 `.toolbar-left`（`<h3>信息中心</h3>` + 描述 + 右侧动作按钮）；`HelpView.vue` 是左右分栏（`HelpSidebar` + 动态 section），无标题；`ChangelogView.vue`（47 行）无标题；`CollectionsView.vue` 只有一条工具栏按钮，无标题；`UserView.vue`（170 行）是父级壳（子导航 + `<router-view />`），无标题。
11. **媒体组页面策略（决定资源包可查询页面）**：`electron/database/media-group-repository.js:147-195` 的 `resolveGroupPagePolicyTx` 先按 `SYSTEM_CATEGORY_SEED` 取系统分类的 `allowedResourceTypes`，自定义分类读 `categories` 行；空数组按 unlimited 处理并规范化为 `['video']`；最后强制 `allowedResourceTypes.includes('video')`，否则抛 `RESOURCE_TYPE_MISMATCH`（媒体组 main 恒为 video）。`electron/database/category-ids.js:49-60` 的系统种子中**只有 `videos` 的 `allowedResourceTypes` 含 `video`**（其余为 games/software/manga/singleImage/videoFolder/novel/website/audio+audioFolder/other）。
12. **系统分类的 `allowedResourceTypes` 不可修改**：`electron/database/category-repository.js:467` 对 `row.kind === 'system'` 的 `allowedResourceTypes` 更新直接抛 `CUSTOM_ONLY_OPERATION`，因此 `categoryList()` 返回的系统分类允许类型与主进程种子恒一致，可作为渲染层推导依据。
13. **活动记录两个通道的真实返回不同**：`electron/database/resource-activity.js:250-260` 的 `addActivity` 成功返回 `{ok:true, data:{id, skipped?}, message?}`（去重窗口内 `id: ''` 且 `skipped: true`，附中文说明），失败返回 `{ok:false, code:'ADD_FAILED', message}`；`queryActivities`（第 277～318 行）成功返回 `{ok:true, data: ResourceActivity[]}`，失败返回 `{ok:false, code:'QUERY_FAILED', message}`。渲染层已有 `src/types/resourceActivity.ts`（61 行）提供 `ResourceActivityAction`/`RESOURCE_ACTIVITY_ACTIONS`/`ResourceActivity`/`ActivityAddInput`/`ActivityQueryFilter`，且 `src/services/ResourceActivityService.ts`（143 行）已用局部结构化接口读取 `window.electronAPI`（第 23～39 行），导出 `recordActivity`/`recordActivityFromParts`/`queryActivities`/`deleteActivity`/`clearActivities`。
15. **媒体组单页查询已按全局同序返回且分页被严格校验**：`media-group-repository.js:314-321` 的 `listGroupsTx` 为 `ORDER BY updatedAt DESC, id ASC LIMIT ? OFFSET ?`（默认 `limit = 24`、`offset = 0`）；`electron/ipc/media-group-handlers.js:74-83` 的 `validatePagination` 要求 `limit` ∈ 1～200 整数、`offset` ≥ 0 整数，handler 第 127～129 行在缺省时回落 24/0。因此“每页取首批 L 条（L ≥ 展示数量）后全局合并”可以求出真实全局前 N（§8.5.2 证明），前提是**所有** group-capable 页面都被查询。
14. **`global.d.ts` 的既有风格**：文件顶部已 `import type` 引入 category / MediaGroup / search / recommendation 等类型并在 `declare global`（第 123 行）内声明 `Window.electronAPI`，因此新增声明必须复用 `./types/resourceActivity` 的既有类型，不得另造字段定义。

### 2.4 现有缺口（不得用假接口填补）

| 缺口 | 事实 | v2 处置 |
|---|---|---|
| 最近浏览缺统一水合入口 | `activityQuery` 只返回引用行（无名称/封面）；`HomeView.loadAllResources`（第 182～207 行）硬编码 7 个 pageId 全表拉取后前端排序，漏 `software`/`single-image`/`other` | 新增**渲染层最小只读组合层**（`useHomeRecentEntries`）：activityQuery 定序 + 按去重 pageId 调既有 `sqliteGetPageData` 水合；不新增 IPC；无法解析的行计入 skipped 而非伪造 |
| 无权威媒体续播位置 | 仅 novel 有权威进度（`reading-state-repository.js`）；视频 `watchProgress` 是旧链路死字段；音频/漫画/EPUB/PDF 无位置字段 | 第23阶段只做“继续阅读”（novel 真实进度）与“**最近播放**”（`activityQuery` 中 `action='play'` 的最近活动，**不显示进度条、百分比、时间点或“继续观看”字样**）；阶段标题与 UI 能力名一律不使用“继续播放”；真正的续播位置延后到第25阶段 Round 25C |
| 文件夹/资源组/资源包收藏 | 全库无文件夹或资源组收藏数据源；`useFavorites` 只有资源 | 首页“收藏集合”只呈现收藏资源；文件夹与资源组入口以“所属文件夹”“资源包预览”表达，不伪造收藏态 |
| 资源包只能按 group-capable 页面逐页查询 | `mediaGroupList({pageId})` 必须传单个 pageId，且经 `resolveGroupPagePolicyTx` 要求该页 `allowedResourceTypes` 含 `video`（系统种子中只有 `videos` 满足），否则 `RESOURCE_TYPE_MISMATCH`；无全库聚合；单页已按 `updatedAt DESC, id ASC` 返回，`limit` 受 1～200 校验 | 新增 `useHomePackagePreview`：先用 `categoryList()` 推导 **group-capable pageId 全集**（§8.5.2；排除隐藏、非法 ID 与不含 `video` 的页面，**但不按数量/位置截断**），对**全部**候选页面以 `HOME_PACKAGE_QUERY_CONCURRENCY`（默认 3）有限并发各查询一次（显式 `limit = HOME_PACKAGE_PAGE_LIMIT`、`offset = 0`），再去重 → 全局 `updatedAt DESC, id ASC` 排序 → 截取展示数量；单页失败隔离并保留 `partial` 状态与失败页重试；**禁止对十个系统页面盲调，也禁止查询前截断候选页面**；不新增 IPC |
| 批量缺盘状态 | 只有逐资源 `resolveResourcePath` | 首页默认不对全部卡片发起可用性探测；仅对选中资源与用户显式触发的项探测；列表级缺盘徽标沿用资源自身已保存的字段（若无则不显示徽标，不猜测） |
| 溢出菜单图标 | `IconKey` 无 `more`/`ellipsis` | “更多”控件使用现有 `chevron-down`（展开语义）；若确需三点图标，必须另立「第23阶段｜受信图标注册表溢出菜单图标补齐」小阶段，不得混入胶囊阶段 |

---

## 3. 顶层顺序（不可颠倒）

修订后的顶层顺序严格等于 MASTER-PLAN §8：

| 顺序 | Round | 名称 | 门槛 |
|---:|---|---|---|
| 1 | Round 23A | 应用外壳与首页 | 首页全部小阶段 + 壳层三批逐批通过 Codex 验收 |
| 2 | Round 23B | 独立批量导入工作流 | 23A 全部通过 |
| 3 | Round 23C | 分类中心 | 23B 全部通过 |
| 4 | Round 23D | 资源页与文件夹树 | 23C 全部通过；任一小阶段禁改 App.vue |
| 5 | Round 23E | 搜索与收藏 | 23D 全部通过；旧页头退役最后单独执行 |
| 6 | Round 23F | 核心桌面 UI 真实 Electron 整体验收 | 23A～23E 全部通过 |

**硬门禁 O-1**：任何实施小阶段的 Round 归属必须与本表顺序一致；实施表中出现“Round 23D 小阶段排在 Round 23B/23C 之前”即视为设计违规，必须先修订本文件再实施。

**硬门禁 O-2**：Round 内部小阶段严格顺序执行，前一小阶段未通过 Codex 验收不得开始下一小阶段（沿用 MASTER-PLAN §15 第 7 条）。

**硬门禁 O-3**：Round 23F 验收发现的问题一律拆成新的语义化修复小阶段（标题形如「第23阶段｜<具体缺陷>修复」），生产修复禁止混入验收阶段的 diff。

---

## 4. Round 23A～23F 到语义化小阶段的完整映射

标题为对外唯一名称；“阶段 ID”仅供本文件内部表格定位，禁止作为任务标题或提示词标题。

| 阶段 ID | 语义化标题（对外唯一名称） | Round | 用户指定方向 | 可见变化 | 需真实 Electron |
|---|---|---|---|---|---|
| 23A-01 | 第23阶段｜首页工作区测试 electronAPI 类型逃逸修复（已由 ACCEPT-044 通过） | 23A | 23A-1 | 无 | 否 |
| 23A-02 | 第23阶段｜首页搜索入口与规范搜索路由接线 | 23A | 23A-2 | 有 | 是（抽样） |
| 23A-03 | 第23阶段｜首页资源类型导航映射与溢出菜单 | 23A | 23A-3 | 有 | 是（抽样） |
| 23A-04 | 第23阶段｜活动记录添加与查询类型声明分别补齐 | 23A | 细分（23A-4 前置） | 无 | 否 |
| 23A-05 | 第23阶段｜首页最近浏览横向陈列 | 23A | 23A-4 | 有 | 是 |
| 23A-06 | 第23阶段｜首页继续阅读与最近播放入口 | 23A | 23A-5 | 有 | 是 |
| 23A-07 | 第23阶段｜首页收藏资源陈列 | 23A | 23A-6 | 有 | 是 |
| 23A-08 | 第23阶段｜首页资源包预览与真实数据接线 | 23A | 23A-7 | 有 | 是 |
| 23A-09 | 第23阶段｜首页主要分类入口 | 23A | 23A-8 | 有 | 是 |
| 23A-10 | 第23阶段｜首页资源选择状态与右栏开关接线 | 23A | 23A-9 | 有 | 是 |
| 23A-11 | 第23阶段｜首页右栏基础资源详情 | 23A | 23A-10 | 有 | 是 |
| 23A-12 | 第23阶段｜首页右栏文件夹与资源组成员 | 23A | 23A-11 | 有 | 是 |
| 23A-13 | 第23阶段｜首页右栏相似推荐与异步状态隔离 | 23A | 23A-12 | 有 | 是 |
| 23A-14 | 第23阶段｜首页资源可用性与缺盘状态呈现 | 23A | 细分（首页需求补齐） | 有 | 是（需拔盘/离线路径） |
| 23A-15 | 第23阶段｜App 壳层死筛选镜像与全局筛选事件桥清理 | 23A | 23A-13 | 无 | 否 |
| 23A-16 | 第23阶段｜App 壳层导航区域组件化与应用标识收敛 | 23A | 23A-13 | 无 | 是（抽样） |
| 23A-17 | 第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化 | 23A | 23A-13 | 无 | 是（抽样） |
| 23B-01 | 第23阶段｜批量导入入口统一与独立流程宿主 | 23B | 23B-1 | 有 | 是 |
| 23B-02 | 第23阶段｜批量导入扫描冲突与资源分组流程 | 23B | 23B-2 | 有 | 是 |
| 23B-03 | 第23阶段｜批量导入元数据 Tag 确认与结果摘要 | 23B | 23B-3 | 有 | 是 |
| 23C-01 | 第23阶段｜分类中心统一收藏馆卡片 | 23C | 23C-1 | 有 | 是 |
| 23C-02 | 第23阶段｜分类更多菜单与排序交互 | 23C | 23C-2 | 有 | 是 |
| 23C-03 | 第23阶段｜自定义分类创建保存与零资源入口 | 23C | 23C-3 | 有 | 是 |
| 23D-01 | 第23阶段｜资源页页头工具栏与筛选轨组件化 | 23D | 23D | 无（等价迁移） | 是（抽样） |
| 23D-02 | 第23阶段｜资源集合网格与列表组件化 | 23D | 23D | 无（等价迁移） | 是（抽样） |
| 23D-03 | 第23阶段｜资源页文件夹树多层嵌套与新窗口 | 23D | 23D | 有 | 是 |
| 23D-04 | 第23阶段｜资源页资源选择与共享右栏上下文 | 23D | 23D | 有 | 是 |
| 23D-05 | 第23阶段｜资源页对话框宿主与内置查看器宿主收敛 | 23D | 23D | 无（等价迁移） | 是 |
| 23E-01 | 第23阶段｜搜索页面共享结构与递进条件交互 | 23E | 23E-1 | 有 | 是 |
| 23E-02 | 第23阶段｜搜索结果文件夹与资源包折叠 | 23E | 23E-2 | 有 | 是 |
| 23E-03 | 第23阶段｜收藏页面共享卡片与右栏接线 | 23E | 23E-3 | 有 | 是 |
| 23E-04 | 第23阶段｜调试与消息页面页头所有权迁移 | 23E | 细分（退役前置，原子切换） | 有 | 是（抽样） |
| 23E-05 | 第23阶段｜用户中心页面页头所有权迁移 | 23E | 细分（退役前置，原子切换） | 有 | 是（抽样） |
| 23E-06 | 第23阶段｜帮助与更新记录页面页头所有权迁移 | 23E | 细分（退役前置，原子切换） | 有 | 是（抽样） |
| 23E-07 | 第23阶段｜集合页面页头所有权迁移 | 23E | 细分（退役前置，原子切换） | 有 | 是（抽样） |
| 23E-08 | 第23阶段｜全局旧页头安全退役 | 23E | 23E-4 | 有 | 是 |
| 23F-01 | 第23阶段｜核心桌面 UI 真实 Electron 整体验收 | 23F | 23F | 无（只验收） | 是（全量） |

已完成前置（不复做）：第23阶段｜安全键 IPC 监听退订契约补齐（ACCEPT-039 通过）、第23阶段｜安全键 IPC 契约测试类型收窄修复（ACCEPT-039 通过）、第23阶段｜App 壳层窗口监听稳定引用与对称清理（ACCEPT-040 通过）、第23阶段｜首页工作区外壳与三栏骨架接入（ACCEPT-042 通过）、第23阶段｜首页工作区测试 electronAPI 类型逃逸修复（ACCEPT-044 通过，ACCEPT-043 唯一阻断关闭）。

---

## 5. 小阶段完整规格

### 5.0 通用约束（每个小阶段都适用，不再逐条重复）

**通用禁止触碰基线（B 基线）**：

1. `src/App.vue` —— 仅 23A-15 / 23A-16 / 23A-17（壳层组件化）、23E-04 / 23E-05 / 23E-06 / 23E-07（**只允许改 `currentViewOwnsHeader` 名单项与对应页头所有权测试**）、23E-08（删除全局 `content-header` 与该 computed）明确授权，其余小阶段一律禁改；
2. `src/components/GenericResourceView.vue` —— 仅 Round 23D 小阶段授权；
3. `src/styles/themes/*`、主题资产目录、`assets/icons/icon-data.json`、`src/utils/iconRegistry.ts`（新增图标需独立小阶段）；
4. 路由定义与 meta（`src/router/**`）；
5. 两份 preload（`electron/preload.js`、`public/preload.js`）、`electron/**` 主进程、数据库与迁移、SaveData、真实 `database.db`；
6. 桌宠冻结区（`shared/pet-layout.json`、`electron/window/pet-window.js`、`electron/preload/pet-preload.js`、`src/components/pet/**`、`src/composables/pet/**`、`src/config/petActivity.ts`、`src/tests/**/pet*.spec.*`）；
7. `package.json`、`package-lock.json`、`tsconfig*`、`vite.config.js`、性能测试与性能预算文件；
8. 既有门禁 composable 与保存链（`useResourceCollection`、`useResourceEnrichment`、`useComicViewerSession`、`ResourceSizeService`、`saveData` 双轨、`favoriteService` 广播、`useBatchImportCoordinator` 状态机）—— 只允许调用，禁止复制或重写。

**通用门禁（G 基线）**：`npx tsc --noEmit` exit 0 / 0 diagnostics；本阶段定向测试全绿；标准全量 `npm run test:run` 无新增失败（仅推荐性能计时抖动可按 ACCEPT-034/035 判例隔离复跑）；`npm run build` exit 0；`git diff --check` exit 0；改动 `.js` 时对应 `node --check`；HEAD/pushurl/push.default 不变；真实 `database.db` 三项指纹不变；应用根 `Backups/` 不变；`pet-data.json` 不存在；桌宠冻结区零改动；无新增 tmp/bak/orig/rej；新代码零 `any`/`as any`/`unknown as X`/`@ts-ignore`/`@ts-nocheck`/宽泛索引签名逃逸，并附源码门禁测试；不自行宣称通过，等待 Codex 独立验收。

**通用独立性要求（I 基线）**：每个小阶段必须能**独立回退**（回退面只限该阶段白名单文件，回退后应用仍可编译、可启动、行为回到本阶段开始前）与**独立验收**（验收结论不依赖后续阶段的成果；本阶段验收标准必须能在本阶段结束时单独判定）。任何“需要下一阶段配合才能验收”的设计都必须先拆分或合并到同一阶段，再重新修订本设计。

**通用产品红线（P 基线）**：正式 UI 禁止 Emoji；禁止 KPI、折线图、企业仪表盘；禁止同尺寸卡片墙；禁止示例假数据（名称/封面/评分/容量/进度）；单击资源卡只选择并更新右栏，不得启动游戏、播放媒体或删除；批量导入永不常驻右栏；所有跳转复用既有深链与路由契约；不得把 `resolvedPath` 写回数据库或模型。

### 5.1 Round 23A：应用外壳与首页

#### 5.1.1 第23阶段｜首页工作区测试 electronAPI 类型逃逸修复（23A-01）

| 项 | 内容 |
|---|---|
| 目标 | 关闭 ACCEPT-043 唯一阻断：`src/tests/home-workspace-shell.spec.ts` 中的两处 `(window as any).electronAPI` |
| 主要所有者 | `src/tests/home-workspace-shell.spec.ts` |
| 允许修改 | 该测试文件 + `deepseek-tasks/CURRENT-STATE.md` + 本阶段实施报告 |
| 禁止触碰 | B 基线全部 + 任何生产文件（含 `HomeView.vue`、`HomeWorkspaceShell.vue`、i18n） |
| 前置依赖 | 无 |
| 行为验收 | 原 10 例零删除零弱化；类型逃逸以 `vi.stubGlobal` / `vi.unstubAllGlobals` 或等价类型安全方式消除；新增区段类型逃逸门禁测试（六类禁用模式自扫描零命中）；文件自述与事实一致 |
| 定向测试 | `home-workspace-shell.spec.ts` |
| 可见变化 | 无 |
| 真实 Electron | 不需要 |
| **当前实测状态** | **已完成并通过 ACCEPT-044**（`CURRENT-STATE.md` 第 49～54 行）：文件第 43 行为 `vi.unstubAllGlobals()`、第 56 行为 `vi.stubGlobal('electronAPI', api)`，全文无 `as any`；定向 11/11、tsc 0 diagnostics、Build exit 0、安全指纹不变。本阶段无剩余工作，本轮未再修改该文件 |

#### 5.1.2 第23阶段｜首页搜索入口与规范搜索路由接线（23A-02）

| 项 | 内容 |
|---|---|
| 目标 | 首页中央内容区新增全局搜索入口，提交后导航到 `buildSearchLocation` 返回的规范搜索路由；不复制任何搜索执行链 |
| 主要所有者 | `src/pages/HomeView.vue` + 新增 `src/components/home/HomeSearchBar.vue` |
| 允许修改 | `src/pages/HomeView.vue`；新增 `src/components/home/HomeSearchBar.vue`；新增 `src/composables/useHomeSearchNavigation.ts`（关键词清洗 + 路由构造 + 失败处理的唯一实现）；`src/locales/{zh-CN,zh-TW,en,ja}/home.json`（新增键，四语言键树一致）；新增 `src/tests/round23-home-search-route.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `src/pages/SearchView.vue`、`src/composables/useGlobalSearch.ts`、`src/utils/searchQueryRoute.ts`、`src/utils/tagQueryRoute.ts`、`src/composables/useNavigation.ts`、`src/components/home/HomeWorkspaceShell.vue` 的 header 插槽（标题所有权不动） |
| 前置依赖 | 23A-01 已由 ACCEPT-044 通过；且本 v2 设计通过 Codex 验收 |
| 行为验收 | 见 §7 全部 9 条契约；页面仍只有一个 `AppPageHeader`（门禁测试断言 `AppPageHeader` 实例数为 1）；首页不调用 `searchQuery` IPC（断言 0 次）；不使用 `navigateTo('search')` |
| 定向测试 | 新增 spec：trim、纯空白不导航且不产生空 query、128 上限与代理对边界、非法字符沿用 `buildSearchLocation` 过滤、重复提交同条件不重复执行、导航拒绝时停留首页且不回退 home、`router.push` 实参与 `buildSearchLocation` 返回值严格相等、页头唯一性、i18n 四语言键树一致 |
| 可见变化 | 有（首页出现搜索框） |
| 真实 Electron | 是（抽样：输入中文/日文/长关键词后回车，确认跳转搜索页并带 query） |

#### 5.1.3 第23阶段｜首页资源类型导航映射与溢出菜单（23A-03）

| 项 | 内容 |
|---|---|
| 目标 | 建立可验证的类型胶囊模型；实现一行胶囊 + 窄窗溢出控制；胶囊只做首页局部过滤或写入合法搜索路由 |
| 主要所有者 | 新增 `src/config/homeTypeChips.ts`（或 `src/utils/homeTypeChips.ts`，单一映射事实来源）+ 新增 `src/components/home/HomeTypeChips.vue` |
| 允许修改 | `src/pages/HomeView.vue`；新增上述两文件；`src/locales/*/home.json`（四语言 label 键）；新增 `src/tests/round23-home-type-chips.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `searchQueryRoute.ts`、`configs/pages/*.json`、`mediaResourceIdentity.ts`、`resourceReference.ts`、`iconRegistry.ts`、SearchView 执行链 |
| 前置依赖 | 23A-02 通过 |
| 行为验收 | 见 §8 全部规则：`更多` 的 `kind='overflow'`、`resourceTypes` 为空、`localFilterAllowed=false`、`searchRouteAllowed=false`；`混合包` 的 `kind='mediaGroup'`、`searchRouteAllowed=false`；每个 `resourceTypes` 项经 `buildSearchLocation` 往返校验成立；不新增虚构类型；无资源时显示区域级空状态并提供清除过滤 |
| 定向测试 | 往返校验（每个 chip 的每个 type 单独 `buildSearchLocation({resourceTypes:[t]})` 必须出现在 query 中）；`overflow`/`mediaGroup` 胶囊禁止进入过滤状态与搜索 query 的负例；四语言键树；溢出阈值行为（窄窗不换行、可横向滚动或进入溢出菜单）；源码门禁：除映射文件外任何首页文件不得硬编码规范身份字符串 |
| 可见变化 | 有 |
| 真实 Electron | 是（抽样：1672px 与 900px 窗口宽度下胶囊行为） |

#### 5.1.4 第23阶段｜活动记录添加与查询类型声明分别补齐（23A-04）

| 项 | 内容 |
|---|---|
| 目标 | 为 `activityAdd` 与 `activityQuery` **分别**补齐精确类型声明（两者返回结构不同），使后续首页阶段无需任何类型逃逸即可消费真实活动数据 |
| 主要所有者 | `src/global.d.ts`（复用 `src/types/resourceActivity.ts` 既有类型） |
| 允许修改 | `src/global.d.ts`（顶部新增 `import type { ResourceActivity, ActivityAddInput, ActivityQueryFilter } from './types/resourceActivity'`，并在既有 `declare global` 的 `Window.electronAPI` 内新增两条方法声明；不改任何既有声明）；`src/tests/preload-contract.spec.ts` 或新增 `src/tests/activity-preload-contract.spec.ts`；文档两份 |
| 禁止触碰 | B 基线（**两份 preload 一律不改**）+ 任何页面与组件 + `src/types/resourceActivity.ts`（只复用，不改）+ `src/services/ResourceActivityService.ts` |
| 前置依赖 | 23A-03 通过 |
| 行为验收 | 见 §5.1.4.1 的精确契约；两个通道**不得共用同一 envelope**；`ActivityAddInput`/`ActivityQueryFilter`/`ResourceActivity`/`ResourceActivityAction` 一律复用既有类型，不在 `global.d.ts` 重复定义字段；无 `any`/`as any`/`unknown as X`/`@ts-ignore`/`@ts-nocheck` |
| 定向测试 | 见 §5.1.4.2 的测试职责划分 |
| 可见变化 | 无 |
| 真实 Electron | 不需要 |

##### 5.1.4.1 精确契约（与真实实现逐字段对齐）

```ts
// global.d.ts 顶部（与既有 category / MediaGroup / search / recommendation 导入同风格）
import type { ResourceActivity, ActivityAddInput, ActivityQueryFilter } from './types/resourceActivity'

// declare global → interface Window → electronAPI 内新增：
activityAdd: (input: ActivityAddInput) => Promise<
  | { ok: true; data: { id: string; skipped?: boolean }; message?: string }
  | { ok: false; code: string; message: string }
>
activityQuery: (filter: ActivityQueryFilter) => Promise<
  | { ok: true; data: ResourceActivity[] }
  | { ok: false; code: string; message: string }
>
```

对应真实实现（`electron/database/resource-activity.js`）：

| 通道 | 输入 | 成功 | 失败 | 特例 |
|---|---|---|---|---|
| `activityAdd` | `ActivityAddInput`（`resourceId`/`resourceType`/`pageId`/`action: ResourceActivityAction`；`id` 与 `occurredAt` 由主进程生成） | `{ok:true, data:{id, skipped?}, message?}`（第 251/257 行） | `{ok:false, code:'ADD_FAILED', message}`（第 260 行） | 1500ms 去重窗口内返回 `data.id === ''` 且 `skipped === true`，并带中文 `message`；调用方**必须把空 `id` 视为“已存在、已跳过”而非失败** |
| `activityQuery` | `ActivityQueryFilter`（`limit`/`resourceId`/`resourceType`/`pageId` 全部可选） | `{ok:true, data: ResourceActivity[]}`（第 309 行，`occurredAt DESC`） | `{ok:false, code:'QUERY_FAILED', message}`（第 312 行） | `data` 可能为空数组；`action` 在写入时已由 `validateAction` 收敛到四值，消费方仍应用 `RESOURCE_ACTIVITY_ACTIONS` 做防御性收窄，**不得用 `as` 断言** |

补充约束：

1. 首页消费方**优先复用** `src/services/ResourceActivityService.queryActivities(filter)`（已返回 `ResourceActivity[]`、已内建 try/catch 与失败降级），只在需要区分“失败”与“空结果”时才直接调用 `window.electronAPI.activityQuery`；该服务本身在本阶段零修改。
2. 本阶段**不新增** `activityDelete`/`activityClear`/`activityCleanup` 声明（首页不消费；如未来需要另立小阶段）。
3. `public/preload.js` 缺少 `activity*` 与 `sqlite*` 的既有差异只记录、不修改（§15.1 风险项）。

##### 5.1.4.2 测试职责划分（不得混淆）

| 测试层 | 只负责证明 | 明确不负责 |
|---|---|---|
| preload 契约测试（`preload-contract.spec.ts` / 新增 `activity-preload-contract.spec.ts`） | `activityAdd` → `invoke('activity-add', input)`、`activityQuery` → `invoke('activity-query', filter)` 的 **channel 名与参数透传**（含 `filter` 原样传递、不额外包装） | 返回数据结构（preload 只做透传，mock invoke 的返回值不构成真实契约证据） |
| 主进程/仓储契约测试（既有 `resource-activity` 相关 spec 或新增仓储 spec，使用 `:memory:` 或临时目录数据库） | `addActivity` 的成功/去重跳过/失败三种 envelope 与字段；`queryActivities` 的成功数组、排序、`limit` 与失败 envelope | 渲染层类型声明 |
| TypeScript（`tsc --noEmit`） | 消费方读取这两个 API 时不再落入 `global.d.ts` 第 565 行的 `[key: string]: any` 索引签名（类型来自新增声明） | 运行时行为 |
| 源码门禁测试 | 新增代码零 `any`/`as any`/`unknown as X`/`@ts-ignore`/`@ts-nocheck`/宽泛索引签名逃逸 | — |

**禁止**：用 preload 测试冒充返回结构证明；用同一 envelope 类型同时描述 Add 与 Query；修改两份 preload。

#### 5.1.5 第23阶段｜首页最近浏览横向陈列（23A-05）

| 项 | 内容 |
|---|---|
| 目标 | 把首页最近浏览从“网格卡片 + 7 页硬编码全表拉取”改为 D 基准 §8/§23.4 的紧凑横向玻璃条，并以真实活动记录定序 |
| 主要所有者 | 新增 `src/composables/useHomeRecentEntries.ts` + 新增 `src/components/home/HomeRecentStrip.vue` |
| 允许修改 | `src/pages/HomeView.vue`（移除 `loadAllResources`/`normalize*`/`getRecentResources` 旧链与其 `(window as any).electronAPI` 逃逸）；新增上述两文件；`src/locales/*/home.json`；新增 `src/tests/round23-home-recent-strip.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `src/pages/RecentView.vue`、`src/components/home/ResourceCard.vue`（RecentView 仍消费）、活动记录主进程与表结构、`favoriteService` |
| 前置依赖 | 23A-04 通过 |
| 行为验收 | 定序来源为 `activityQuery({limit})`（跨页，含 software/single-image/other）；水合复用既有 `sqliteGetPageData`，按去重 pageId 批量取一次并按 id 建索引；解析不到的活动行计入 `skipped` 并不显示（不伪造名称）；每项显示“小封面 + 名称 + 类型·格式 + 相对时间”三行紧凑结构，不得做成第二组大卡；选中项有描边并驱动右栏（右栏接线在 23A-10 之后生效，本阶段只发出选择事件）；不可用资源仍显示并保留身份（缺盘徽标细则见 23A-14）；空/加载/错误经 `AppStateBlock` 且错误可重试（重试真实重发请求） |
| 定向测试 | 活动为空 / 活动有但资源已删除 / 长名称与 Unicode / 相对时间格式四语言 / 重试真实调用次数 / 卸载后晚到结果不写状态 / 源码门禁无 `as any` |
| 可见变化 | 有 |
| 真实 Electron | 是（真实活动记录与真实封面） |

#### 5.1.6 第23阶段｜首页继续阅读与最近播放入口（23A-06）

| 项 | 内容 |
|---|---|
| 目标 | 在首页提供“继续阅读”（真实小说阅读进度）与“最近播放”（真实最近播放活动入口）；**第23阶段没有权威媒体续播位置，因此不出现“继续播放”这一能力名** |
| 主要所有者 | 新增 `src/components/home/HomeContinueSection.vue` + 新增 `src/composables/useHomeContinueEntries.ts` |
| 允许修改 | `src/pages/HomeView.vue`；新增上述两文件；`src/locales/*/home.json`；新增 `src/tests/round23-home-continue.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `electron/database/reading-state-repository.js`、`electron/ipc/text-handlers.js`、任何查看器/播放器 composable、`utils/VideoManager.ts`、`src/services/ResourceActivityService.ts` |
| 前置依赖 | 23A-05 通过 |
| 行为验收 | 见 §5.1.6.1（继续阅读数据入口与筛选）与 §5.1.6.2（最近播放边界）全部条目 |
| 定向测试 | 见 §5.1.6.3 |
| 可见变化 | 有 |
| 真实 Electron | 是（真实小说阅读进度 + 真实播放活动） |

##### 5.1.6.1 继续阅读的完整数据入口（不得只从最近活动筛选）

| 编号 | 规则 |
|---|---|
| CR-1 | novel 全量数据通过**一次** `window.electronAPI.sqliteGetPageData('novels')` 获取（或经已有等价真实集合入口，例如未来统一的只读集合层）；**不得**只从 23A-05 的最近活动水合结果里筛选，否则会漏掉“有阅读进度但近期没有活动记录”的小说 |
| CR-2 | 每行按既有 `BaseResources.extractPrimitiveValue` 语义兼容 `{value: n}` 与裸值两种形状读取 `readProgress` 与 `currentPage`，不新造解包逻辑 |
| CR-3 | 有效进度定义：`readProgress` 为有限数且 `0 < readProgress < 100` → 视为“在读”；`readProgress >= 100` 视为已读完，**默认不进入继续阅读**；`readProgress` 缺失或为 0 时，仅当 `currentPage` 为有限整数且 `currentPage > 0` 才视为“在读”（与 `reading-state-repository.js` 的 `FIELD_LIMITS` 同口径：`readProgress <= 100`、`currentPage <= 100000000`） |
| CR-4 | 非法值处理：`NaN`/`Infinity`/负数/超上限/非数字/字符串一律**丢弃该项**（不修正、不截断、不写库），计入内部 `skippedInvalid` 计数用于日志，不向用户显示错误 |
| CR-5 | 排序依据（稳定三级）：① `visitedSessions` 末项（该小说最近一次阅读时间，来自资源自身持久化字段）降序，缺失视为最旧；② `readProgress` 降序；③ `id` 升序。**不依赖活动表**，保证与 CR-1 的数据源一致 |
| CR-6 | 展示数量上限：默认 6 项（与最近浏览同一紧凑层级），上限写为组件常量并有测试断言；超出部分通过“查看全部”入口跳转到小说资源页（沿用既有路由，不新增页面） |
| CR-7 | 状态：加载中显示骨架/加载态；`ok !== true` 或抛错显示错误态且“重试”**真实重新调用** `sqliteGetPageData('novels')`（断言调用次数 +1）；有效项为 0 显示稳定空状态（不显示假进度、不隐藏整个分区标题） |
| CR-8 | 异步治理：本分区维护自己的请求代次（与 `useHomeSelection` 的选中代次相互独立）；`await` 后校验代次；`onBeforeUnmount` 置 disposed，卸载后晚到结果**零写入**（断言状态不变、无控制台报错） |
| CR-9 | 禁止访问真实 SaveData：测试只用 mock `electronAPI` 或 `:memory:`／临时目录数据库；不得在测试或实现中读取真实 `SaveData/database.db` |
| CR-10 | 显示内容：小说名 + 真实进度（`readProgress` 百分比或 `currentPage` 页码，二者只显示已验证的那个）；不显示预计剩余时间、不显示章节名（除已有 `currentChapter` 真实值时可选显示） |

##### 5.1.6.2 最近播放的能力边界（不得写成续播）

| 编号 | 规则 |
|---|---|
| RP-1 | 数据只来自 `activityQuery({ limit })` 中 `action === 'play'` 的最近活动（跨页），水合方式与 23A-05 相同（去重 pageId + 既有 `sqliteGetPageData`） |
| RP-2 | **禁止**显示进度条、百分比、已播时间点、剩余时间或“继续观看/继续播放”字样；分区标题与 i18n 键一律使用“最近播放”语义 |
| RP-3 | 点击最近播放项**只选择资源并打开右栏**，不自动播放、不启动、不打开播放器窗口（断言相关 IPC 与 handler 调用 0 次） |
| RP-4 | 真正的续播位置留到第25阶段 Round 25C（统一内置查看）；第23阶段的设计文本、i18n 文案与验收标准都不得暗示已支持视频、音频、漫画、PDF 或 EPUB 续播 |
| RP-5 | 无 `play` 活动时显示稳定空状态；活动指向的资源已删除时该项不显示并计入 `skipped`（不伪造名称） |

##### 5.1.6.3 定向测试

继续阅读：全量 novel 中有/无有效进度；`readProgress` 为 0 / 100 / 100.1 / -1 / `NaN` / 字符串 / 缺失；仅 `currentPage > 0`；`currentPage` 超上限；排序三级稳定性（含 `visitedSessions` 缺失）；上限 6 项截断；`sqliteGetPageData` 返回 `ok:false` → 错误态 + 重试真实重发；卸载后晚到结果零写入；**断言实现只调用一次 `sqliteGetPageData('novels')`，且不从活动结果筛选 novel**（源码门禁 + 行为断言）。

最近播放：`play` 活动为空；`play` 活动指向已删除资源；点击不触发任何播放/启动 handler（0 次）；源码门禁断言组件与 i18n 键中不含“继续播放”“继续观看”“resume”“progress”类文案键；四语言文案齐备且键树一致。

#### 5.1.7 第23阶段｜首页收藏资源陈列（23A-07）

| 项 | 内容 |
|---|---|
| 目标 | 实现 D 基准 §9 的“我的收藏”主面板普通卡网格（中等层级），数据来自真实收藏链 |
| 主要所有者 | 新增 `src/components/home/HomeFavoriteGrid.vue` + 新增 `src/components/home/HomeResourceCard.vue` |
| 允许修改 | `src/pages/HomeView.vue`；新增上述两文件（可复用 `library-shell/ResourceCollectionGrid.vue` 作为状态与网格骨架）；`src/locales/*/home.json`；新增 `src/tests/round23-home-favorite-grid.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `src/composables/useFavorites.ts`（只调用不改）、`src/services/favoriteService.ts`、`src/pages/FavoritesView.vue`、`MediaCard.vue`、`ResourceCard.vue` |
| 前置依赖 | 23A-06 通过 |
| 行为验收 | 复用 `useFavorites`（`load`/`subscribe`/`dispose` 三件套齐备，卸载必须 `dispose`）；只呈现收藏资源，不假设其提供文件夹/资源组/资源包；卡片内容严格限定为封面 + 名称 + 一行类型·格式 + 右下收藏与更多（D 基准 §23.5）；收藏切换走 `favoriteService` 并即时反馈、跨窗口同步；容器身份不可收藏（沿用 `favoriteStatus`）；空/加载/错误/重试语义与资源页共享；单击只选择 |
| 定向测试 | 收藏为空；广播 false 精确移除同 id 异类型不误删；广播 true 防抖重载；重载失败保持列表并提示；长名称省略；卸载 dispose 调用一次 |
| 可见变化 | 有 |
| 真实 Electron | 是（真实收藏数据 + 跨窗口同步） |

#### 5.1.8 第23阶段｜首页资源包预览与真实数据接线（23A-08）

| 项 | 内容 |
|---|---|
| 目标 | 实现 D 基准 §9.3 的资源包摘要大卡（一级尺寸），数据来自真实媒体组 |
| 主要所有者 | 新增 `src/components/home/HomePackageCard.vue` + 新增 `src/composables/useHomePackagePreview.ts` |
| 允许修改 | `src/pages/HomeView.vue`；新增上述两文件（可复用 `library-shell/ResourcePackageCardShell.vue` 并在本阶段确定其契约）；`src/locales/*/home.json`；新增 `src/tests/round23-home-package-preview.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `src/composables/useMediaGroups.ts`、`MediaGroupDetailPanel.vue`、`Group*Dialog`、媒体组主进程与仓储 |
| 前置依赖 | 23A-07 通过 |
| 行为验收 | 数据来源必须先经 §8.5.2 的 **group-capable pageId 唯一算法**（由 `categoryList()` 推导，排除隐藏/非法 ID/不含 `video` 的页面）；随后对**全部**候选页面以 `HOME_PACKAGE_QUERY_CONCURRENCY`（默认 3）有限并发各调用**恰一次** `mediaGroupList({ pageId, limit: HOME_PACKAGE_PAGE_LIMIT, offset: 0 })`，**禁止查询前按数量或位置截断候选页面**，**禁止无界 `Promise.all`**，**禁止对十个系统页面或“全部可见页面”盲调**；合并顺序固定为“按 `group.id` 去重 → 全局 `updatedAt DESC, id ASC` 排序 → 截取 `HOME_PACKAGE_DISPLAY_COUNT`”；部分页面失败保留成功结果并进入 `partial` 状态（含失败页重试），全部失败才整体错误态；选中资源侧用 `mediaGroupGetByResource` 反查；“混合包”标签只在成员规范身份异构时出现，且来自真实成员数据，**不得写成 `resourceType`**；成员身份只可能是 `video`/`singleImage`/`manga`/`audio`/`other`（见 §18.1），因此首页文案与设计不得承诺“游戏+视频”“图书+附件”一类当前数据层不支持的组合；卡片显示标题、成员数、主预览、2 个代表成员、整行“查看全部 N 项资源”；单击默认展开或进入资源包详情，**不自动播放或启动**；本阶段只展示真实成员摘要，**不主动探测列表成员可用性**（§10 列表级不批量探测；§5.1.14 统一可用性/缺盘属后续独立阶段），不得根据未探测或仅探测展示成员的数据显示“部分可用”；成员离线/缺盘/部分可用表达由后续「第23阶段｜首页资源可用性与缺盘状态呈现」（23A-14）统一完成；无资源包时该区域整体不渲染或显示稳定空状态，不占位假卡 |
| 定向测试 | 见 §8.5.3 的 A 组（页面筛选 7 项）与 B 组（全局候选查询与稳定排序 14 项，含第 4 页唯一有组、第 4 页最新组、并发上限、每页恰一次、部分失败与重试幂等、并列稳定排序、截断时机）+ 无资源包 / 单成员组 / 异构成员触发混合标签 / 同构成员不触发 / 点击不启动成员（断言 0 次）；本阶段定向测试**不构造成员离线/“部分可用”标签**（只验证“不显示部分可用标签”与 resolveResourcePath 调用 0 次） |
| 可见变化 | 有 |
| 真实 Electron | 是（真实媒体组） |

#### 5.1.9 第23阶段｜首页主要分类入口（23A-09）

| 项 | 内容 |
|---|---|
| 目标 | 首页提供“主要分类”入口，使用真实分类数据与既有路由契约 |
| 主要所有者 | 新增 `src/components/home/HomeCategoryEntries.vue` |
| 允许修改 | `src/pages/HomeView.vue`；新增该组件（可新增 `src/composables/useHomeCategoryEntries.ts`）；`src/locales/*/home.json`；新增 `src/tests/round23-home-category-entries.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `src/utils/categoryRoute.ts`、`src/pages/CategoryCenterView.vue`、`CategoryResourceView.vue`、分类主进程与仓储 |
| 前置依赖 | 23A-08 通过 |
| 行为验收 | 分类列表来自 `categoryList()`（系统 + 自定义，隐藏项过滤），数量来自 `categoryResourceCounts()`；跳转一律经 `buildCategoryLocation(id)`（系统 → `{name: pageId}`，`custom-*` → `category-detail`，非法 → `category-center`），不手写路由字符串；图标经受信注册表；零资源分类仍可进入（空页面）；加载失败区域可重试 |
| 定向测试 | 系统/自定义/非法 ID 三分支路由目标断言；计数缺失显示稳定占位而非 0 猜测；四语言显示名；`categoryList` 失败重试 |
| 可见变化 | 有 |
| 真实 Electron | 是（真实分类与真实跳转） |

#### 5.1.10 第23阶段｜首页资源选择状态与右栏开关接线（23A-10）

| 项 | 内容 |
|---|---|
| 目标 | 建立首页“当前选中实体”的唯一所有者与右栏开关的单一关闭语义（右栏内容仍为引导态） |
| 主要所有者 | `src/pages/HomeView.vue` 的 setup（`useDetailPanelState` + `useWorkspacePanels`） |
| 允许修改 | `src/pages/HomeView.vue`；`src/components/home/HomeWorkspaceShell.vue`（仅新增右栏关闭按钮插槽接线，不动 header 插槽）；新增 `src/composables/useHomeSelection.ts`（选中身份键 + 请求代次的唯一实现）；`src/locales/*/home.json`；新增 `src/tests/round23-home-selection.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `useDetailPanelState.ts`、`useWorkspacePanels.ts`、`AdaptiveWorkspaceShell.vue` 三个契约本体 |
| 前置依赖 | 23A-09 通过 |
| 行为验收 | 见 §9.1 全部 7 条：唯一所有者、先选后开、先关后清、overlay/ESC/关闭按钮同一语义、切换实体旧异步作废、卸载后不回写、重复选择幂等 |
| 定向测试 | `show → onOpened → rightOpen=true` 顺序断言；`update:rightOpen(false)` → 先关后清；ESC 与遮罩在 tablet/compact 下都触发同一关闭路径；A→B 连续选择时 A 的在途请求被丢弃；卸载后 `dispose` 且晚到回调零写入 |
| 可见变化 | 有（选择卡片会打开右栏引导态） |
| 真实 Electron | 是（ESC 与遮罩真实交互） |

#### 5.1.11 第23阶段｜首页右栏基础资源详情（23A-11）

| 项 | 内容 |
|---|---|
| 目标 | 右栏呈现选中资源的封面、名称、类型·平台、评分、Tag（只读）与安全的更多入口 |
| 主要所有者 | 新增 `src/components/home/HomeResourceContextContent.vue`（薄组装组件） |
| 允许修改 | `src/pages/HomeView.vue`、`src/components/home/HomeWorkspaceShell.vue`（`#right-content` 插槽填充）；新增该组件；`src/locales/*/home.json`；新增 `src/tests/round23-home-context-detail.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `src/components/DetailPanel.vue`（零修改）、`MediaGroupDetailPanel.vue`、`ResourceActionHandlers.ts`、GRV 的 `handleDetailActionImpl` 及任何写库/启动 handler |
| 前置依赖 | 23A-10 通过 |
| 行为验收 | 见 §9.3：不复用 `DetailPanel` 根组件（它是 fixed 遮罩模态 + 800px + 写库回调 + 硬编码文案）；只读展示，不接线 launch/terminate/remove/screenshot-folder；评分与评论在本阶段只读显示（不提供编辑入口，编辑归资源页与后续阶段）；收藏切换允许（`favoriteService`，幂等 + 广播）；Tag 点击走既有 Tag 搜索路由契约；未选中时右栏保持收起或低干扰引导态，无任何示例封面/评分/Tag |
| 定向测试 | 危险动作零接线（源码门禁 + 行为断言）；未选中零假数据；封面加载失败显示占位不出现破图；长名称与 Unicode；四语言 |
| 可见变化 | 有 |
| 真实 Electron | 是 |

#### 5.1.12 第23阶段｜首页右栏文件夹与资源组成员（23A-12）

| 项 | 内容 |
|---|---|
| 目标 | 右栏增加“所在文件夹”路径条与“资源包成员”概览 |
| 主要所有者 | `HomeResourceContextContent.vue` + 新增 `src/composables/useHomeContextFolder.ts`、`src/composables/useHomeContextGroup.ts` |
| 允许修改 | 上述组件与两个新 composable；`src/pages/HomeView.vue`；`src/locales/*/home.json`；新增 `src/tests/round23-home-context-folder-group.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `useFolderTree.ts`、`useMediaGroups.ts`、`DetailPanel.vue`、成员管理对话框本体、文件夹主进程 |
| 前置依赖 | 23A-11 通过 |
| 行为验收 | 文件夹来自选中资源的真实 `parentFolderId`（`ResourcesDataBase` 字段）+ `folderGet`/`folderAncestors` 组成路径语义文本；点击进入文件夹上下文或打开文件夹详情，**不操作真实文件系统**；资源组成员来自 `mediaGroupGetByResource`，显示 `当前/总数` 与成员缩略图，当前成员有选中态；加号只跳转到既有成员管理入口，**完整编辑器不进右栏**；无文件夹或无资源组时该分区不渲染或显示稳定空状态；多层嵌套、离线卷、长路径均有明确显示规则 |
| 定向测试 | `parentFolderId` 为 null；`folderGet` 失败；`folderAncestors` 返回空；资源不属于任何组；组成员含离线成员；切换选中时旧文件夹/旧组请求作废 |
| 可见变化 | 有 |
| 真实 Electron | 是 |

#### 5.1.13 第23阶段｜首页右栏相似推荐与异步状态隔离（23A-13）

| 项 | 内容 |
|---|---|
| 目标 | 右栏增加相似推荐（四级最小尺寸层级），并完成右栏整体的加载/空/错误/重试与旧请求隔离收口 |
| 主要所有者 | `HomeResourceContextContent.vue`（推荐分区） |
| 允许修改 | 该组件；`src/pages/HomeView.vue`；新增 `src/tests/round23-home-context-recommendation.spec.ts`；`src/locales/*/home.json`；文档两份 |
| 禁止触碰 | B 基线 + `src/components/recommendation/RecommendationSection.vue`（零修改，列数由外层容器 CSS 控制）、`useRecommendations.ts`、`recommendationFeedbackOwner.ts`、推荐主进程引擎 |
| 前置依赖 | 23A-12 通过 |
| 行为验收 | 右栏推荐使用 `useRecommendations({ context: computed(...), limit: 3 })`，context 为 `{ kind: 'resource', resourceType, resourceId, pageId }`（**不存在 `kind:'detail'`**），未选中时 context 为 `null` 且不发请求；`operationId` 门禁保证旧结果不串台；同文件夹或同资源包多命中优先折叠（沿用引擎既有折叠）；推荐项为小方封面 + 名称 + 类型·平台 + 评分 + 收藏，层级低于当前资源详情；不可用推荐显示离线状态；错误可重试且重试真实重发；首页主区推荐（`{kind:'home'}`）与右栏推荐是两个独立实例，互不影响 |
| 定向测试 | 未选中零请求；A→B 切换时 A 晚到结果零写入；DATABASE_BUSY 单次重试；推荐禁用设置下显示 disabled 态；折叠命中；两个推荐实例互不干扰 |
| 可见变化 | 有 |
| 真实 Electron | 是 |

#### 5.1.14 第23阶段｜首页资源可用性与缺盘状态呈现（23A-14）

| 项 | 内容 |
|---|---|
| 目标 | 统一首页各陈列区与右栏的资源可用性/缺盘表达，保证离线硬盘资源保留身份而不是隐藏 |
| 主要所有者 | 新增 `src/components/home/HomeAvailabilityBadge.vue` + 首页各陈列组件接线 |
| 允许修改 | 该组件；`src/components/home/Home*.vue` 已存在的陈列与右栏组件；`src/pages/HomeView.vue`；`src/locales/*/home.json`；新增 `src/tests/round23-home-availability.spec.ts`；文档两份 |
| 禁止触碰 | B 基线 + `services/ResourceAvailabilityService.ts`、`executeGuardedResourceAction.ts`、StorageBinding 主进程与守卫链 |
| 前置依赖 | 23A-13 通过 |
| 行为验收 | 只对选中资源与用户显式触发项调用 `resolveResourceAvailability`（禁止对全部卡片批量探测）；推荐项与搜索结果项直接使用引擎已返回的 `availability`（见 §18.2），**不得为它们额外探测**；状态映射为“可用 / 硬盘未连接 / 文件缺失 / 绑定需确认 / 未知”，不可用项保留名称与身份并叠加不可用覆盖层（D 基准 §25）；不得把 `resolvedPath` 写回模型或数据库；不得因不可用而隐藏资源 |
| 定向测试 | 五类状态渲染；探测失败；探测次数上限（选中切换只探测当前项）；不可用项仍可被选择并在右栏显示状态 |
| 可见变化 | 有 |
| 真实 Electron | 是（需要真实拔出移动硬盘或使用离线卷路径） |

#### 5.1.15 第23阶段｜App 壳层死筛选镜像与全局筛选事件桥清理（23A-15）

| 项 | 内容 |
|---|---|
| 目标 | 删除 App 壳层无消费的筛选镜像状态与全局 filter 事件桥 |
| 主要所有者 | `src/App.vue` |
| 允许修改 | `src/App.vue`、`src/components/ResourceView.vue`；新增/扩展定向 spec；文档两份 |
| 禁止触碰 | B 基线中除 App.vue 外全部；**`GenericResourceView.vue` 绝不同批**（其向上 emit 的删除留到 23D-01） |
| 前置依赖 | 23A-14 通过（首页系列全部完成） |
| 行为验收 | 死镜像与死字段删除后行为逐项等价；GRV 左辅助区筛选行为零变化；`round4c-shell` 与筛选相关回归全绿 |
| 定向测试 | `round4c-shell`、`round22c2-navigation`、筛选与集合相关既有 spec |
| 可见变化 | 无 |
| 真实 Electron | 不需要（可抽样确认资源页筛选仍可用） |

#### 5.1.16 第23阶段｜App 壳层导航区域组件化与应用标识收敛（23A-16）

| 项 | 内容 |
|---|---|
| 目标 | 把左导航、品牌标识、导航菜单、左下用户主题卡拆为壳层子组件，渲染与交互逐项等价 |
| 主要所有者 | `src/App.vue` + 新增壳层子组件 |
| 允许修改 | `src/App.vue`；新增 `src/components/app-shell/AppSidebar.vue`、`AppBrandMark.vue`、`AppNavMenu.vue`、`AppUserSummaryCard.vue`；`src/styles/layout/sidebar.scss`（仅结构等价迁移）；新增 spec；文档两份 |
| 必须完成的抽取范围（Round 23B 前置） | 导航项渲染（含 `action === 'batch-import'` 项，App.vue 第 86～87 行）迁入 `AppSidebar.vue`，点击以事件/回调上抛；App.vue 只保留一行转发，不再包含批量导入业务判断（§5.2.1） |
| 禁止触碰 | B 基线中除 App.vue 与上述文件外全部；主题 CSS 语义；`currentViewOwnsHeader` 名单（本阶段冻结） |
| 前置依赖 | 23A-15 通过 |
| 行为验收 | 导航项、选中态、折叠、宽度拖拽、隐藏页面过滤、注册表 overlay 投影逐项等价；容量/等级信息若无真实数据显示稳定空状态，不伪造数值（D 基准 §5.4） |
| 定向测试 | `round22c3-app-shell`、`nav-icon-integration`、`round3-navigation`、新壳层冒烟 |
| 可见变化 | 无 |
| 真实 Electron | 是（抽样：折叠、拖拽、多页切换） |

#### 5.1.17 第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化（23A-17）

| 项 | 内容 |
|---|---|
| 目标 | 把通知、警告、确认、插盘、版本模态、批量导入目标选择遮罩、启动遮罩收敛为独立宿主组件 |
| 主要所有者 | `src/App.vue` + 新增宿主组件 |
| 允许修改 | `src/App.vue`；新增 `src/components/app-shell/GlobalDialogHost.vue`、`GlobalBatchImportHost.vue`、`AppBootOverlay.vue`；新增 spec；文档两份 |
| 必须完成的抽取范围（Round 23B 前置） | 目标分类选择遮罩（221～257）、共享 `BatchImportDialog`（259～272）、`buildBatchImportTargetPages`（897）、`onTargetPageSelected`（920）、`onSharedBatchImportConfirm`（926）、模态焦点治理（930/942）与 phase watcher（1255）**全部迁入** `GlobalBatchImportHost.vue`；App.vue 只保留 `<GlobalBatchImportHost />` 挂载与 `home-open-batch-import` 监听（ACCEPT-040 所有者不迁移）。未完成该抽取即视为 23A-17 未通过，Round 23B 不得开始（§5.2.1） |
| 禁止触碰 | B 基线中除上述外全部；`useBatchImportCoordinator` 状态机；`BatchImportService` |
| 前置依赖 | 23A-16 通过 |
| 行为验收 | 各对话框显示/关闭/焦点/ESC 守卫逐项等价；批量导入目标遮罩仍是独立居中流程；启动遮罩时序不变 |
| 定向测试 | `fix1-batch-import-overlay`、`fix2-modal-focus`、`fix3-esc-handler-regression`、批量导入系列 |
| 可见变化 | 无 |
| 真实 Electron | 是（抽样：ESC 与焦点） |

### 5.2 Round 23B：独立批量导入工作流

前置：Round 23A 全部小阶段通过 Codex 验收。三个小阶段共同禁止触碰 B 基线、**`src/App.vue`（本 Round 全程冻结，见 §5.2.1）**、`GenericResourceView.vue`、首页已完成组件（除首页导入入口调用点）、`useBatchImportCoordinator` 的状态机契约与 `BatchImportService` 的业务语义。

| 阶段 ID | 语义化标题 | 目标 | 主要所有者 | 允许修改 | 前置 | 行为验收 | 定向测试 | 可见 | 真实 Electron |
|---|---|---|---|---|---|---|---|---|---|
| 23B-01 | 第23阶段｜批量导入入口统一与独立流程宿主 | 全局导航项、首页入口与既有资源页入口全部指向同一协调器；流程宿主为独立居中大型对话框/抽屉，永不进右栏 | `src/components/app-shell/GlobalBatchImportHost.vue`（23A-17 产物） | `src/components/app-shell/GlobalBatchImportHost.vue`、`src/components/app-shell/AppSidebar.vue`（23A-16 产物，仅导入入口项）、`src/pages/HomeView.vue`（仅首页导入入口调用点）、`src/styles/components/batch-import-overlay.scss`、spec、文档。**不含 `src/App.vue`**（见 §5.2.1） | 23A 全部通过 | 四个入口均打开同一协调器实例；重复打开幂等；右栏不出现任何导入分类器；右栏收起时导入仍可从左导航与首页到达 | 批量导入系列 spec + 入口一致性新 spec | 有 | 是 |
| 23B-02 | 第23阶段｜批量导入扫描冲突与资源分组流程 | 目标分类 → 文件/文件夹 → 扫描 → 冲突与分组 步骤的结构与状态呈现 | `BatchImportDialog.vue` | `src/components/BatchImportDialog.vue`（或其拆分子组件）、相关 scss、spec、文档 | 23B-01 通过 | 返回/取消/重试/部分失败/重复导入说明齐备；扫描进度与冲突项可读；分组建议来自真实扫描结果，不伪造候选 | 扫描与冲突相关 spec | 有 | 是（真实目录扫描） |
| 23B-03 | 第23阶段｜批量导入元数据 Tag 确认与结果摘要 | 元数据/Tag 编辑 → 确认 → 结果摘要 步骤 | `BatchImportDialog.vue` 后半流程 | 同上 + `src/locales/*/` 相关键、spec、文档 | 23B-02 通过 | Tag 经既有规范化管线；确认后写入走既有服务；结果摘要区分成功/跳过/失败并可复查；取消不产生半写入 | Tag 规范化与导入结果 spec | 有 | 是（真实导入到临时数据根） |

#### 5.2.1 为什么 Round 23B 不需要修改 App.vue（采用方案一，唯一方案）

真实现状（`src/App.vue` 实测，84 处批量导入相关命中）：目标分类选择遮罩（第 221～257 行）、共享 `BatchImportDialog`（第 259～272 行）、`buildBatchImportTargetPages()`（第 897 行）、`openSidebarBatchImport()`（第 915 行）、`onTargetPageSelected`（第 920 行）、`onSharedBatchImportConfirm`（第 926 行）、模态焦点治理 `_setupBatchImportModal`/`_teardownBatchImportModal`（第 930/942 行）、phase watcher（第 1255 行）、导航项 `action === 'batch-import'`（第 86～87 行）与 `home-open-batch-import` 窗口监听（第 1507 行注册 / 第 1596 行清理）目前全部在 App.vue 内。

因此本设计**把宿主抽取全部前置到 Round 23A**，使 23B 无需再碰 App.vue：

| 前置阶段 | 必须完成的抽取范围 |
|---|---|
| 23A-16（导航组件化） | 导航项渲染（含 `action === 'batch-import'` 项）迁入 `AppSidebar.vue`，点击以事件/回调形式上抛；App.vue 只保留一行转发，不含批量导入业务判断 |
| 23A-17（全局宿主组件化） | 目标分类选择遮罩、共享 `BatchImportDialog`、`buildBatchImportTargetPages`、`onTargetPageSelected`、`onSharedBatchImportConfirm`、模态焦点治理与 phase watcher **全部迁入** `GlobalBatchImportHost.vue`；App.vue 只保留 `<GlobalBatchImportHost />` 挂载 |

保留在 App.vue 且**不迁移**的部分：`home-open-batch-import` 窗口监听（`_homeOpenBatchImportHandler` 的注册与对称清理由 ACCEPT-040 锁定，迁移会削弱既有生命周期门禁），它在 23A-17 之后只做“转调宿主/协调器”的一行动作。

由此得到 Round 23B 的硬约束：

1. 23B-01/02/03 的允许修改面**均不含 `src/App.vue`**；若实施时发现某项改动无法在 `GlobalBatchImportHost.vue`/`AppSidebar.vue`/`HomeView.vue` 内完成，必须**停止并先修订本设计**（§15.2 停止条件第 2 条），不得临时把 App.vue 加入白名单。
2. 资源页（`GenericResourceView.vue`）内的导入入口属 Round 23D 所有者：23B-01 只做**只读核对**（确认它已调用同一 `useBatchImportCoordinator`），**不修改 GRV**；如需改动，登记为 23D-01 的附带项或另立小阶段。
3. `useBatchImportCoordinator` 状态机与 `BatchImportService` 语义在整个 Round 23B 保持不变，只做 UI 与宿主结构对齐。

### 5.3 Round 23C：分类中心

前置：Round 23B 全部通过。三个小阶段共同禁止触碰 B 基线、`GenericResourceView.vue`、`App.vue`、分类主进程与仓储、`categoryRoute.ts`。

| 阶段 ID | 语义化标题 | 目标 | 主要所有者 | 允许修改 | 前置 | 行为验收 | 定向测试 | 可见 | 真实 Electron |
|---|---|---|---|---|---|---|---|---|---|
| 23C-01 | 第23阶段｜分类中心统一收藏馆卡片 | 系统分类与自定义分类使用同一张收藏馆式卡片：封面或主题图标、名称、简介、资源数量、“进入分类”主动作 | `src/pages/CategoryCenterView.vue` + 新增分类卡子组件 | `src/pages/CategoryCenterView.vue`、新增 `src/components/category/*`、`src/locales/*`、spec、文档 | 23B 全部通过 | 主表面只有主要动作；数量来自 `categoryResourceCounts`；跳转经 `buildCategoryLocation`；不是按钮堆叠后台页 | 分类中心既有 spec + 新卡片 spec | 有 | 是 |
| 23C-02 | 第23阶段｜分类更多菜单与排序交互 | 编辑、排序、隐藏、恢复默认、删除收进更多菜单；排序优先拖拽并保留键盘替代 | 分类卡更多菜单 + 排序控制 | `src/pages/CategoryCenterView.vue`、分类子组件、spec、文档 | 23C-01 通过 | 更多菜单可键盘操作；拖拽排序落盘走 `categoryReorder`；恢复默认走 `categoryResetSystem`；删除有二次确认 | 排序/隐藏/恢复默认 spec | 有 | 是 |
| 23C-03 | 第23阶段｜自定义分类创建保存与零资源入口 | 新建分类对话框具备真实保存、错误、关闭行为；零资源分类可进入空页面并添加资源 | 新建分类对话框 + 分类详情空态 | 分类对话框组件、`src/pages/CategoryResourceView.vue`（仅空态与入口）、spec、文档 | 23C-02 通过 | 名称校验与冲突错误来自真实 IPC 返回；保存成功后立即出现在导航与分类中心；零资源可进入并有“添加资源”入口 | 分类创建与空态 spec | 有 | 是 |

### 5.4 Round 23D：资源页与文件夹树

前置：Round 23C 全部通过。**本 Round 任何小阶段一律不修改 `src/App.vue`**（硬门禁，见 §12）。共同禁止触碰：`useResourceCollection`、`useResourceEnrichment`、`useComicViewerSession`、保存双轨、删除守卫链、`useDetailPanelState`/`useWorkspacePanels` 契约本体、首页组件。

| 阶段 ID | 语义化标题 | 目标 | 主要所有者 | 允许修改 | 前置 | 行为验收 | 定向测试 | 可见 | 真实 Electron |
|---|---|---|---|---|---|---|---|---|---|
| 23D-01 | 第23阶段｜资源页页头工具栏与筛选轨组件化 | 把页头、工具栏、筛选轨模板迁出为子组件，并删除 GRV 向上的 filter emit | `GenericResourceView.vue` | `src/components/GenericResourceView.vue`、新增 `src/components/resource-workspace/*`、spec、文档 | 23C 全部通过 | 三区域行为逐项等价；分页、排序、筛选、Tag 一致；无 App.vue 改动 | `round4c-shell`、`round22c6`、筛选与集合 spec | 无 | 是（抽样） |
| 23D-02 | 第23阶段｜资源集合网格与列表组件化 | 网格/列表/文件夹内联展开/组模式/空错加载迁出（可接线 `ResourceCollectionGrid`） | 集合区子组件 | `GenericResourceView.vue`、新增子组件、spec、文档 | 23D-01 通过 | 拖放、内联展开、分页、状态层逐项等价 | `round22c6`、`media-group-ui-integration`、`enrichment-lifecycle` | 无 | 是（抽样） |
| 23D-03 | 第23阶段｜资源页文件夹树多层嵌套与新窗口 | 文件夹树、面包屑、多层嵌套上下文、新窗口打开 | `useFolderTree` 消费层 + 树组件 | `GenericResourceView.vue`、文件夹树组件、`src/pages/FolderWindowPage.vue`（仅结构对齐）、spec、文档 | 23D-02 通过 | 多层嵌套保持上下文；新窗口打开沿用 folder-window 契约；离线卷显示状态 | 文件夹树与 folder-window spec | 有 | 是（真实新窗口） |
| 23D-04 | 第23阶段｜资源页资源选择与共享右栏上下文 | 资源页右栏复用共享上下文结构（详情/Tag/文件夹/资源组成员/相似推荐） | GRV 右栏区域 | `GenericResourceView.vue`、新增右栏组装子组件、spec、文档 | 23D-03 通过 | C8 单向契约保持；scoped 推荐 null 保持；右栏内容逐项等价；不引入第二份选中状态 | `round22c8`、`round22c9`、`recommendation-ui` | 有 | 是 |
| 23D-05 | 第23阶段｜资源页对话框宿主与内置查看器宿主收敛 | 对话框与查看器宿主收敛为子组件 | GRV 宿主区域 | `GenericResourceView.vue`、新增宿主子组件、spec、文档 | 23D-04 通过 | 焦点、ESC、漫画会话可见提交、删除守卫语义零变化 | `comic-viewer-session`、text/epub、CRUD spec | 无 | 是 |

### 5.5 Round 23E：搜索与收藏

前置：Round 23D 全部通过。共同禁止触碰：B 基线、`GenericResourceView.vue`、`useGlobalSearch` 执行链语义、`searchQueryRoute.ts`、`favoriteService`。

| 阶段 ID | 语义化标题 | 目标 | 主要所有者 | 允许修改 | 前置 | 行为验收 | 定向测试 | 可见 | 真实 Electron |
|---|---|---|---|---|---|---|---|---|---|
| 23E-01 | 第23阶段｜搜索页面共享结构与递进条件交互 | 搜索页采用共享页框与状态语义；条件可逐个追加/移除并清楚展示 | `src/pages/SearchView.vue` | `src/pages/SearchView.vue`、新增搜索子组件、`src/locales/*`、spec、文档 | 23D 全部通过 | 追加/移除 Tag 保留上一次条件；URL 与条件双向一致（`parseSearchQuery`/`buildSearchLocation`）；空/加载/错误/重试与资源页共享 | 搜索路由与条件 spec | 有 | 是 |
| 23E-02 | 第23阶段｜搜索结果文件夹与资源包折叠 | 命中同一文件夹或资源包的多个成员折叠展示并指出真实命中成员 | 搜索结果区 | `src/pages/SearchView.vue`、结果子组件、spec、文档 | 23E-01 通过 | 折叠不丢失命中信息；展开显示真实成员；不伪造聚合 | 折叠 spec | 有 | 是 |
| 23E-03 | 第23阶段｜收藏页面共享卡片与右栏接线 | 收藏页复用共享资源卡与共享右栏；错误重试执行真实请求 | `src/pages/FavoritesView.vue` | `src/pages/FavoritesView.vue`、共享卡/右栏消费、spec、文档 | 23E-02 通过 | 与首页收藏陈列共享卡片结构与状态语义；右栏行为与资源页一致；重试真实重发 | 收藏页 spec | 有 | 是 |
| 23E-04 | 第23阶段｜调试与消息页面页头所有权迁移 | 让 `debug` 与 `messages` 两页在**同一 diff 内**从 App 全局页头原子切换到页面自有 `AppPageHeader` | `src/pages/DebugView.vue` + `src/pages/MessageCenterView.vue` | `src/pages/DebugView.vue`（本地 `.debug-header` 的 `<h2>`+描述替换为 `AppPageHeader`）、`src/pages/MessageCenterView.vue`（`.toolbar-left` 的 `<h3>`+描述替换为 `AppPageHeader`，右侧按钮进入其 `actions` 插槽）、`src/App.vue`（**仅** `currentViewOwnsHeader` 增加 `'debug'`、`'messages'` 两项）、`src/locales/*`（如需标题键）、页头所有权 spec、文档 | 23E-03 通过 | 见 §5.5.1 原子切换规则 H-1～H-8 | `round4a/4b-header-ownership` + 新增两页页头唯一性 spec | 有 | 是（抽样两页） |
| 23E-05 | 第23阶段｜用户中心页面页头所有权迁移 | 让 `users` 家族（父页 + 三个子路由）在同一 diff 内原子切换到父级页面自有页头 | `src/pages/UserView.vue`（父级壳） | `src/pages/UserView.vue`（在子导航之上新增 `AppPageHeader`）、`src/App.vue`（**仅** `currentViewOwnsHeader` 增加 `'users'`、`'users-profile'`、`'users-achievements'`、`'users-statistics'` 四项）、`src/locales/*`、页头所有权 spec、文档 | 23E-04 通过 | 见 §5.5.1；另需断言三个子路由激活时页头仍恰好 1 个（父级渲染，子页不再各自加标题） | 头所有权 spec + users 子路由页头唯一性 spec | 有 | 是（抽样三个子页） |
| 23E-06 | 第23阶段｜帮助与更新记录页面页头所有权迁移 | 让 `help` 与 `changelog` 两页在同一 diff 内原子切换 | `src/pages/HelpView.vue` + `src/pages/ChangelogView.vue` | `src/pages/HelpView.vue`（在左右分栏之上新增 `AppPageHeader`，不改 `HelpSidebar` 与 section 组件）、`src/pages/ChangelogView.vue`（新增 `AppPageHeader`）、`src/App.vue`（**仅** `currentViewOwnsHeader` 增加 `'help'`、`'changelog'`）、`src/locales/*`、页头所有权 spec、文档 | 23E-05 通过 | 见 §5.5.1；`help` 页新增页头不得破坏左右分栏高度与内部滚动 | 页头所有权 spec + 两页唯一性 spec | 有 | 是（抽样两页） |
| 23E-07 | 第23阶段｜集合页面页头所有权迁移 | 让 `collections` 页在同一 diff 内原子切换 | `src/pages/CollectionsView.vue` | `src/pages/CollectionsView.vue`（新增 `AppPageHeader`，“新增合集”按钮进入 `actions` 插槽）、`src/App.vue`（**仅** `currentViewOwnsHeader` 增加 `'collections'`）、`src/locales/*`、页头所有权 spec、文档 | 23E-06 通过 | 见 §5.5.1 | 页头所有权 spec + 该页唯一性 spec | 有 | 是（抽样） |
| 23E-08 | 第23阶段｜全局旧页头安全退役 | 删除 `App.vue:151` 的全局 `content-header` 与 `currentViewOwnsHeader` computed 及其引用 | `src/App.vue` | `src/App.vue`（**仅**页头相关：删除 `content-header` 模板块与 `currentViewOwnsHeader`）、页头 spec、文档 | 23E-04～23E-07 全部通过 | 退役前必须逐条列出全部路由并证明各自已自渲染页头：`home`/`search`/`favorites`/`category-center`/`recent`/`database`/`resource-view`/`category-detail`/`settings`/动态资源页（既有）+ `debug`/`messages`/`users`(含三子路由)/`help`/`changelog`/`collections`（23E-04～07 新增）；退役后无页面失标题、无双页头；`folder-window` 路径不受影响（其提前返回逻辑不变） | `round4a/4b-header-ownership`、`round4c-shell` + 全路由页头存在性 spec | 有 | 是（逐页真实检查） |

#### 5.5.1 页头所有权原子切换规则（H-1～H-8，23E-04～23E-07 共同适用）

| 编号 | 规则 |
|---|---|
| H-1 | **原子切换**：页面新增 `AppPageHeader` 与 `App.vue` 中 `currentViewOwnsHeader` 对应名单项的更新必须在**同一小阶段、同一 diff** 内完成；提交后该页面立即只有一个页头 |
| H-2 | **禁止中间状态**：不得出现“本阶段先加页面页头、下一阶段再改名单”的过渡方案；也不得出现“先改名单、页面还没有页头”导致页面无标题的顺序 |
| H-3 | **App.vue 白名单极窄**：每个迁移阶段对 `App.vue` 的允许改动只有两类 —— ① `currentViewOwnsHeader` 中本阶段对应的路由名条目；② 与页头所有权直接相关的既有测试所需的最小调整。**不得顺手改 App 壳层其他区域**（导航、对话框宿主、监听、样式、批量导入等一律不动） |
| H-4 | **禁止触碰 GenericResourceView.vue**：所有页头迁移阶段与 GRV 互斥（§12 X-1） |
| H-5 | **页头内容来自路由 meta 或 i18n**：`title`/`description`/`icon` 优先复用既有 `route.meta.title/description/icon` 语义或 i18n 键，不新造第二套文案来源；`AppPageHeader` 的 `icon` 必须是受信 `IconKey` |
| H-6 | **替换而非叠加**：页面已有本地标题元素时（`DebugView` 的 `.debug-header`、`MessageCenterView` 的 `.toolbar-left` 标题）必须**替换**为 `AppPageHeader`，动作按钮移入 `actions` 插槽，避免出现“本地标题 + AppPageHeader”双标题 |
| H-7 | **验收断言**：每个迁移阶段的定向测试必须断言：该阶段涉及的每个路由名激活时，页面内 `AppPageHeader` 实例数恰为 1，且 `App.vue` 的 `content-header` 对该路由**不渲染**（`currentViewOwnsHeader` 为 true）；未迁移路由的旧页头行为保持不变（回归断言） |
| H-8 | **顺序**：23E-04 → 23E-05 → 23E-06 → 23E-07 → 23E-08；`content-header` 与 `currentViewOwnsHeader` 的删除（23E-08）永远单独成批且排在最后，其前置是四个迁移阶段全部通过 Codex 验收 |

各阶段负责的路由名（必须与 `src/router/index.ts` 实测一致）：

| 阶段 | 路由名 | 页面所有者 |
|---|---|---|
| 23E-04 | `debug`、`messages` | `DebugView.vue`、`MessageCenterView.vue` |
| 23E-05 | `users`、`users-profile`、`users-achievements`、`users-statistics`（`users-default` 只是 redirect，永不作为最终 `route.name` 出现，因此不入名单） | `UserView.vue`（父级壳渲染唯一页头，三个子页不各自加标题） |
| 23E-06 | `help`、`changelog` | `HelpView.vue`、`ChangelogView.vue` |
| 23E-07 | `collections` | `CollectionsView.vue` |
| 23E-08 | 全部（删除全局兜底） | `App.vue` |

### 5.6 Round 23F：核心桌面 UI 真实 Electron 整体验收

| 项 | 内容 |
|---|---|
| 阶段 ID | 23F-01 |
| 语义化标题 | **第23阶段｜核心桌面 UI 真实 Electron 整体验收** |
| 目标 | 在真实 Windows Electron 中逐项验证第23阶段全部结构与真实业务链，产出可审计的验收矩阵 |
| 主要所有者 | 验收执行方（Codex 独立验收；DeepSeek 只能提交自检记录） |
| 允许修改 | 仅新增验收报告文档 + `CURRENT-STATE.md` 同步。**禁止修改任何生产代码或测试代码** |
| 禁止触碰 | 全部生产与测试文件；发现问题一律另立语义化修复小阶段 |
| 前置依赖 | Round 23A～23E 全部小阶段通过 |
| 行为验收 | §14 矩阵全部条目有明确“通过 / 不通过 / 未验证”结论；禁止只看截图或静态 DOM；每条通过项必须记录真实点击路径与真实结果 |
| 定向测试 | 不以自动化测试替代真实点击；但需附最近一次 tsc / 全量 / Build 证据 |
| 可见变化 | 无（只验收） |
| 真实 Electron | 是（全量，使用临时数据根，禁止访问真实 SaveData） |

**发现问题的处理规则（硬门禁）**：验收发现的每个问题都必须登记为新的语义化小阶段（例：「第23阶段｜首页最近浏览缺盘徽标显示修复」），标注归属 Round、白名单、禁止触碰面与定向测试；`23F-01` 的 diff 中**只能出现文档**。

### 5.7 Round 23B～23E 逐阶段禁止触碰清单（B 基线之外的附加项）

§5.2～§5.5 的表格已给出每阶段的允许修改面与该 Round 的共同禁止面；下表把“禁止触碰”逐阶段展开，供实施与验收逐项核对。所有阶段都同时受 §5.0 的 B/G/I/P 四组基线约束。

| 阶段 ID | 禁止触碰（B 基线之外的附加项） |
|---|---|
| 23B-01 | **`src/App.vue`（Round 23B 全程冻结，§5.2.1）**；`GenericResourceView.vue`（资源页入口只做只读核对）；`useBatchImportCoordinator` 状态机与 `BatchImportService` 语义；首页已完成组件（除首页导入入口调用点一行）；`src/pages/*` 其余页面 |
| 23B-02 | 同 23B-01，另加：`BatchImportService` 的扫描与冲突判定逻辑、`App.vue`（宿主结构已在 23B-01 定型）、Tag 规范化管线 |
| 23B-03 | 同 23B-02，另加：`App.vue`、导入落库服务与事务、`favoriteService` |
| 23C-01 | `App.vue`、`GenericResourceView.vue`、`src/utils/categoryRoute.ts`、分类主进程与 `category-repository.js`、`CategoryResourceView.vue`（本阶段只做中心页卡片） |
| 23C-02 | 同 23C-01，另加：`categoryReorder`/`categoryResetSystem` 的主进程实现、注册表 overlay 数据契约 |
| 23C-03 | 同 23C-01，另加：`categoryCreate`/`categoryUpdate` 主进程校验、`CategoryCenterView.vue` 的卡片与更多菜单（已在前两阶段定型，本阶段只加新建对话框与零资源入口） |
| 23D-01 | **`src/App.vue`（本 Round 硬禁）**、`useResourceCollection`/`useResourceEnrichment` 状态定义、`saveData` 双轨、首页组件、`DetailPanel.vue` |
| 23D-02 | 同 23D-01，另加：`useComicViewerSession`、`ResourceSizeService`、拖放与文件夹分配服务、`MediaCard.vue` 的业务 handler 语义 |
| 23D-03 | 同 23D-01，另加：`useFolderTree` 契约本体、文件夹主进程与仓储、folder-window 路由与 meta |
| 23D-04 | 同 23D-01，另加：`useDetailPanelState`/`useWorkspacePanels` 契约本体、`useResourceViewers` 的 generation 语义、首页右栏组件 |
| 23D-05 | 同 23D-01，另加：删除守卫链、漫画会话可见提交语义、查看器组件内部实现（只做宿主收敛） |
| 23E-01 | `GenericResourceView.vue`、`App.vue`、`src/utils/searchQueryRoute.ts`、`useGlobalSearch` 执行链语义、搜索主进程 handler |
| 23E-02 | 同 23E-01，另加：推荐与搜索的折叠判定后端逻辑、`useMediaGroups`、文件夹仓储 |
| 23E-03 | 同 23E-01，另加：`useFavorites`/`favoriteService` 本体、首页收藏组件（共享结构只做消费方对齐） |
| 23E-04 | `GenericResourceView.vue`；**`src/App.vue` 中除 `currentViewOwnsHeader` 的 `'debug'`/`'messages'` 两项与页头所有权测试之外的一切**（导航、对话框宿主、监听、样式、批量导入等）；路由定义与 meta；其他四类待迁移页面 |
| 23E-05 | `GenericResourceView.vue`；**`src/App.vue` 中除 `currentViewOwnsHeader` 的 `users` 家族四项与页头所有权测试之外的一切**；路由定义与 meta；`src/pages/user/*` 子页内容（本阶段只在父级 `UserView.vue` 加页头）；其他待迁移页面 |
| 23E-06 | `GenericResourceView.vue`；**`src/App.vue` 中除 `currentViewOwnsHeader` 的 `'help'`/`'changelog'` 两项与页头所有权测试之外的一切**；路由定义与 meta；`HelpSidebar.vue` 与 `components/help/sections/*`；`ChangelogEntryCard.vue` 与 `data/changelog` |
| 23E-07 | `GenericResourceView.vue`；**`src/App.vue` 中除 `currentViewOwnsHeader` 的 `'collections'` 一项与页头所有权测试之外的一切**；路由定义与 meta；合集数据服务与 `utils/VideoManager.ts` |
| 23E-08 | `GenericResourceView.vue`；`src/App.vue` 中**除页头相关（`content-header` 模板块与 `currentViewOwnsHeader`）之外**的全部区域；路由定义；23E-04～07 已迁移页面的页头实现 |

---

## 6. 首页标题所有权（纠正 PLAN-041）

### 6.1 真实现状

`src/components/home/HomeWorkspaceShell.vue` 第 24～30 行：

- `#header` 插槽内渲染 `AppPageHeader`，`title="$t('views.home.name')"`、`description="$t('views.home.description')"`、`icon="home"`；
- `src/pages/HomeView.vue` 已不再 import 或渲染 `AppPageHeader`（ACCEPT-042 记载的 H1 迁移结果）；
- `App.vue` 的全局 `content-header` 对 `home` 路由不渲染（`currentViewOwnsHeader` 第 520 行命中 `name === 'home'`）。

### 6.2 强制规则

| 编号 | 规则 |
|---|---|
| T-1 | 首页标题的唯一渲染所有者是 `HomeWorkspaceShell.vue` 的 `#header` 插槽；后续任何小阶段不得转移该所有权 |
| T-2 | `HomeView.vue` **禁止**创建第二个 `AppPageHeader`，禁止渲染任何 h1/h2 级页面主标题（区域小标题如“最近浏览”“我的收藏”属于面板标题，允许且必须使用面板级层级） |
| T-3 | 禁止迁移或复制标题状态：标题文案只来自 i18n `views.home.*`，不得在 HomeView 建立 title/description 的 data 或 computed 镜像 |
| T-4 | 搜索阶段（23A-02）的职责范围仅限：搜索入口组件、中央内容布局与左对齐轴，**不含标题** |
| T-5 | 门禁测试：挂载首页后断言 `AppPageHeader` 实例数恰为 1，且其宿主为 `HomeWorkspaceShell`；源码门禁断言 `HomeView.vue` 不 import `AppPageHeader` |
| T-6 | D 基准 §7.1 的标题装饰（细装饰线、蝴蝶结、星光）属于第24阶段主题精修；第23阶段只保证标题层级与左对齐轴，不引入文本 Emoji、不引入装饰性图片资产 |

---

## 7. 首页搜索路由契约

### 7.1 为什么不能用 `useNavigation.navigateTo('search')`

`useNavigation.ts:100-120` 的 `navigateTo(viewId)` 只执行 `router.push({ name: viewId })`：

1. 无法携带 `query`，关键词必然丢失；
2. 失败时统一 `pushHome()` 回退首页，不符合“搜索失败应停留在首页并提示”的语义；
3. 它是 lastView 与导航域的唯一实现，扩展它会污染全局导航语义。

### 7.2 必须采用的契约

| 编号 | 契约 |
|---|---|
| S-1 | 首页搜索提交时构造条件对象并调用 `buildSearchLocation({ keyword })`（必要时附 `resourceTypes`），再由 Vue Router `router.push()` 导航到其返回的规范目标；`router.push` 的实参必须与 `buildSearchLocation` 返回值严格相等（测试断言） |
| S-2 | 关键词先做前后空白 `trim()`（与 `buildSearchLocation` 内部第 229 行同口径） |
| S-3 | trim 后为空且未选择任何类型胶囊 → **不导航**（no-op，输入框保持焦点，不产生空 query，不产生错误提示）。trim 后为空但已选择合法类型 → 允许导航 `buildSearchLocation({ resourceTypes })` |
| S-4 | 关键词长度上限 128，与 `buildSearchLocation`（`kw.length > 128` 即丢弃）同口径按 UTF-16 长度计算；首页在提交前截断到 128，且若第 128 位落在代理对中间则截到 127，避免产生半个代理对；截断必须有可见提示或输入框 `maxlength` 约束，禁止静默丢弃整个关键词 |
| S-5 | 首页**不执行**全局搜索：不得调用 `electronAPI.searchQuery`，不得 import `useGlobalSearch`，不得复制 `SearchView` 的条件应用链（测试断言 `searchQuery` 调用 0 次、源码门禁断言无相关 import） |
| S-6 | 执行由 `SearchView` 的 `$route.query` 监听（`SearchView.vue:299/318/322`）负责：`parseSearchQuery` → `applyConditions`。首页只构造规范路由 |
| S-7 | 导航失败处理：`router.push` 拒绝时，若为重复导航（`NavigationDuplicated`）静默忽略；其他失败记录警告并**停留首页**，不回退 home、不清空输入框；不得产生未处理 Promise 拒绝 |
| S-8 | 重复导航：相同条件重复提交时 vue-router 视为重复导航，`SearchView` 因 query 未变不重跑执行链；首页不得为了“强制刷新”附加随机参数或时间戳 |
| S-9 | Tag 递进搜索仍由既有搜索路由契约负责：右栏或卡片上的 Tag 点击使用 `buildTagSearchLocation`（`tagQueryRoute.ts:17`，其内部委托 `buildSearchLocation`）或 `SearchView` 既有条件追加逻辑；首页不得自造 tags 合并、`tagMode` 切换或排除逻辑 |

### 7.3 边界用例表

| 输入 | 期望行为 |
|---|---|
| `"  "`（纯空白） | 不导航，无 query，无提示 |
| `"  塞尔达  "` | 导航 `{name:'search', query:{keyword:'塞尔达'}}` |
| 129 个字符 | 截断到 128（避免半代理对）后导航；提示已截断 |
| 含控制字符的关键词 | 交由 `buildSearchLocation` 处理（keyword 不做 Tag 级清洗，仅长度与 trim 约束）；首页不自造清洗规则 |
| 已选“游戏”胶囊 + 空关键词 | 导航 `{name:'search', query:{resourceTypes:'games'}}` |
| 已选“混合包”胶囊 + 关键词 | 只写 keyword，不写任何 `resourceTypes`（混合包不是资源类型，见 §8） |
| 已选“更多”控件 | 不参与导航（纯界面溢出控制） |
| 连续两次提交同一关键词 | 第二次为重复导航，静默忽略，不重复执行搜索 |

---

## 8. 类型导航映射与溢出菜单模型

### 8.1 类型胶囊模型（唯一映射事实来源）

新增单一映射文件（建议 `src/config/homeTypeChips.ts`），导出只读数组，元素结构：

| 字段 | 类型 | 含义 |
|---|---|---|
| `id` | `string` | 稳定内部 ID（如 `all`/`games`/`video`/`manga`/`novel`/`singleImage`/`mixedPackage`/`overflow`），不作为展示文案，不写入任何 query |
| `labelKey` | `string` | i18n 键，四语言（zh-CN/zh-TW/en/ja）齐备且键树一致 |
| `iconKey` | `IconKey` | 受信图标注册表键（禁止 Emoji，禁止未注册键） |
| `resourceTypes` | `readonly string[]` | 真实规范身份数组，每项必须属于 `searchQueryRoute` 的 11 项白名单 |
| `kind` | `'all' \| 'resourceTypes' \| 'mediaGroup' \| 'overflow'` | 语义类别 |
| `overflowOnly` | `boolean` | 是否只出现在窄窗溢出菜单中 |
| `localFilterAllowed` | `boolean` | 是否允许参与首页局部过滤 |
| `searchRouteAllowed` | `boolean` | 是否允许写入搜索路由的 `resourceTypes` |

### 8.2 映射表（依据 `searchQueryRoute.ts:33-36` 与 `configs/pages/*.json` 实测）

| id | 展示语义 | resourceTypes | kind | overflowOnly | localFilterAllowed | searchRouteAllowed | 依据 |
|---|---|---|---|---|---|---|---|
| `all` | 全部 | `[]` | all | 否 | 是 | 是（不写 resourceTypes） | 选中起点，D 基准 §7.3 |
| `games` | 游戏 | `['games']` | resourceTypes | 否 | 是 | 是 | `games` 页（Game） |
| `video` | 视频 | `['video','videoFolder']` | resourceTypes | 否 | 是 | 是 | `videos`（Video）+ `anime-series`（Anime → `videoFolder`，`mediaResourceIdentity.ts:12/27`） |
| `manga` | 漫画 | `['manga']` | resourceTypes | 否 | 是 | 是 | `images` 页 `resourceTypes:["Image","Manga"]`，两者归一为 `manga` |
| `novel` | 图书 | `['novel']` | resourceTypes | 否 | 是 | 是 | `novels` 页（Novel）；“图书+小说”合并为唯一真实身份 `novel` |
| `singleImage` | 图片 | `['singleImage']` | resourceTypes | 否 | 是 | 是 | `single-image` 页（SingleImage） |
| `software` | 软件 | `['software']` | resourceTypes | 是 | 是 | 是 | `software` 页 |
| `audio` | 音频 | `['audio','audioFolder']` | resourceTypes | 是 | 是 | 是 | `audio` 页（`audioFolder` 为容器身份） |
| `website` | 网站 | `['website']` | resourceTypes | 是 | 是 | 是 | `websites` 页 |
| `other` | 其它 | `['other']` | resourceTypes | 是 | 是 | 是 | `other` 页 |
| `mixedPackage` | 混合包 | `[]` | mediaGroup | 否 | 是（只过滤资源包区域） | **否** | 资源组/资源包呈现，非 `resourceType` |
| `overflow` | 更多 | `[]` | overflow | 否 | **否** | **否** | 纯界面溢出控制 |

### 8.3 强制规则

| 编号 | 规则 |
|---|---|
| C-1 | “更多”只能是窄窗溢出菜单或展开控制，**不得写入过滤状态**，不得出现在 `resourceTypes`，不得作为 chip 的过滤值参与任何比较 |
| C-2 | “混合包”属于资源组/资源包呈现，`searchRouteAllowed=false`；点击它只在首页局部聚焦资源包区域（或滚动定位），**不伪造 `resourceType`**、不写 query |
| C-3 | 组合语义（“漫画+图片”“图书+小说”“视频+番剧”）必须落到真实规范身份数组，不新增虚构类型；本设计给出的组合是：视频 = `['video','videoFolder']`、音频 = `['audio','audioFolder']`；漫画与图片各自独立（`manga` / `singleImage`），图书即 `novel` |
| C-4 | 容器身份（`videoFolder`/`audioFolder`）参与搜索路由合法，但**不参与收藏过滤**（容器不可收藏，`favoriteStatus` 已定）；局部过滤时容器只影响最近浏览与资源包区域 |
| C-5 | 所有映射集中在唯一文件；其他首页文件禁止硬编码规范身份字符串（源码门禁） |
| C-6 | 校验方式不修改 `searchQueryRoute.ts`：门禁测试对每个 chip 的每个 `resourceTypes` 项执行 `buildSearchLocation({ resourceTypes:[t] })` 往返校验，要求 `query.resourceTypes` 中出现该项；对 `mediaGroup`/`overflow` 断言其 `resourceTypes` 为空且不产生 query |
| C-7 | 无对应资源时的空状态：局部过滤命中 0 条时，对应区域显示区域级空状态（文案为“该类型暂无资源”语义）并提供“清除类型过滤”动作；**不得隐藏整个区域、不得回退到“全部”而不告知用户** |

### 8.4 首页局部过滤与搜索路由过滤的职责区别

| 维度 | 首页局部过滤 | 搜索路由过滤 |
|---|---|---|
| 作用对象 | 首页已加载的陈列数据（最近浏览、收藏陈列、资源包预览） | 全库搜索结果 |
| 是否发起查询 | 不发起（纯客户端筛选已加载集合） | 发起（由 SearchView 执行 `searchQuery`） |
| 是否改 URL | 否 | 是（`buildSearchLocation` 写入 query） |
| 是否持久化 | 否（刷新回到“全部”） | 由 URL 承载 |
| 空结果 | 区域级空状态 + 清除过滤 | 搜索页空状态 + 条件展示 |
| 与资源页筛选关系 | 完全独立，不写入资源页筛选状态，不复制资源页筛选模型 | 与资源页深链契约共享 `searchQueryRoute` |

---

### 8.5 首页资源包全局候选查询与稳定排序（group-capable pageId 唯一算法）

#### 8.5.1 真实约束（必须先理解，再实施）

1. `mediaGroupList({ pageId, limit, offset })` 只接受**单个** pageId，没有全库聚合通道；本轮**不新增聚合 IPC、不修改仓储**。
2. 主进程 `media-group-repository.js:147-195` 的 `resolveGroupPagePolicyTx` 是所有媒体组页面操作的统一策略入口：
   - 系统分类：从 `SYSTEM_CATEGORY_SEED`（`electron/database/category-ids.js:49-60`）取 `allowedResourceTypes`；
   - 自定义分类：读 `categories` 行并逐项经 `canonicalResourceIdentity` 规范化；**空数组 `[]` 按 unlimited 处理并被规范化为 `['video']`**；
   - 最后强制 `allowedResourceTypes.includes('video')`（媒体组 main 恒为 video），否则抛 `RESOURCE_TYPE_MISMATCH`。
3. 因此**系统分类中只有 `videos` 是 group-capable**（其余系统页允许类型为 games / software / manga / singleImage / videoFolder / novel / website / audio+audioFolder / other，都不含 `video`）；自定义分类可以有任意多个 group-capable 页面。
4. 系统分类的 `allowedResourceTypes` 不可被修改（`category-repository.js:467` 对 system kind 抛 `CUSTOM_ONLY_OPERATION`），因此 `categoryList()` 返回的系统分类允许类型与主进程种子恒一致，可作为渲染层推导依据。
5. **单页已按全局同一排序键返回**：`media-group-repository.js:314-321` 的 `listGroupsTx` 语句为
   `SELECT ... FROM media_groups WHERE pageId = ? ORDER BY updatedAt DESC, id ASC LIMIT ? OFFSET ?`（默认 `limit = 24`、`offset = 0`）。即每页返回的就是该页按 `updatedAt DESC, id ASC` 的前若干条。
6. **分页参数在 IPC 边界被严格校验**：`electron/ipc/media-group-handlers.js:74-83` 的 `validatePagination` 要求 `limit` 为 1～200 的整数、`offset` 为 ≥ 0 的整数，违规返回 `INVALID_INPUT`；handler 第 127～129 行在缺省时用 `limit = 24`、`offset = 0`。本设计一律**显式传参**，不依赖默认值。

#### 8.5.2 唯一算法（`useHomePackagePreview` 必须严格实现）

**常量（组件级常量，必须可被测试读取或断言）**

| 常量 | 默认值 | 含义与约束 |
|---|---:|---|
| `HOME_PACKAGE_DISPLAY_COUNT` | 2 | 首页最终展示的资源包大卡数量（1～2 张，D 基准 §9.3 的一级尺寸层级） |
| `HOME_PACKAGE_PAGE_LIMIT` | 2 | 每个 group-capable pageId 的首批 `limit`；必须 `>= HOME_PACKAGE_DISPLAY_COUNT` 且落在 IPC 允许的 1～200 内。首页预览**只取首批**，不为预览做无界翻页 |
| `HOME_PACKAGE_QUERY_CONCURRENCY` | 3 | `mediaGroupList` 的最大同时在途请求数；**禁止无界 `Promise.all`**，必须用固定大小的 worker 池或信号量实现，并可被测试观测同时在途数 |

**算法步骤**

| 步骤 | 规则 |
|---:|---|
| 1 | 调用 `window.electronAPI.categoryList()`，得到 `CategoryEnvelope<{ categories: CategoryRecord[] }>`；`ok !== true` → 整个资源包分区进入错误态（可重试），**`mediaGroupList` 调用次数必须为 0** |
| 2 | 过滤掉 `isHidden === true` 的分类：**隐藏分类默认不参与首页资源包预览**（与首页“主要分类入口”过滤隐藏项一致）。若将来需要包含隐藏分类，必须先修订本设计 |
| 3 | 过滤掉 ID 形状非法的记录：`isKnownCategoryIdShape(record.id)` 为 false 时跳过（防御主进程之外的脏数据），不调用 `mediaGroupList` |
| 4 | 判定 group-capable：`record.allowedResourceTypes.length === 0` → **视为 unlimited，允许**（与仓储 `[] = unlimited` 语义一致）；否则逐项经 `normalizeMediaResourceIdentity` 规范化后判断是否包含 `'video'`，包含则允许，不包含则**排除** |
| 5 | **候选页面集合 = 第 2～4 步全部通过筛选的 pageId，一个都不丢**。按 `sortOrder` 升序、`id` 升序做稳定排序，该顺序**只用于确定调度与日志顺序**，**不得用于截断候选集合**：禁止“只取前 K 个页面”、禁止按分类位置/`sortOrder`/系统或自定义身份提前丢弃任何已通过筛选的页面 |
| 6 | 对候选集合中的**每一个** pageId 各发起**恰好一次** `mediaGroupList({ pageId, limit: HOME_PACKAGE_PAGE_LIMIT, offset: 0 })`（`limit` 与 `offset` 均显式传递，不依赖 handler 默认值）。调度使用 `HOME_PACKAGE_QUERY_CONCURRENCY` 上限的有限并发：任一时刻在途请求数 ≤ 该常量；页面数超过上限时按第 5 步顺序排队补位，**不得对同一 pageId 重复请求，也不得漏查任何候选 pageId** |
| 7 | 收集全部**成功页面**的候选组，先按 `group.id` 去重（保留首次出现的对象，确定性去重；同一组理论上只属于一个 pageId，去重是防御性要求） |
| 8 | **全局稳定排序**：对去重后的全部候选按 `updatedAt` **降序**排序，`updatedAt` 完全相同时按 `group.id` **升序**作为并列稳定规则（与仓储 `ORDER BY updatedAt DESC, id ASC` 同一总序） |
| 9 | **排序完成后**再截取前 `HOME_PACKAGE_DISPLAY_COUNT` 条用于渲染。**禁止在查询前或全局排序前做任何数量截断**（既不按 pageId 数量截断，也不按每页结果先截断再排序） |
| 10 | 失败隔离：任一 pageId 的 `mediaGroupList` 返回 `ok:false` 或抛错时，**只把该 pageId 记入 `failedPageIds` 并继续其他页**；已成功页的结果不得被清空 |
| 11 | 部分失败语义：`failedPageIds.length > 0` 且存在成功页时，分区状态为 **`partial`**（部分加载失败）：展示已成功页的全局排序结果，同时保留可见或可访问的“部分加载失败，结果可能不完整”提示与重试入口；**禁止把部分成功结果表述为“全部/最新资源包”的完整全局结果**（文案与 aria 描述都必须体现不完整性） |
| 12 | 全部候选页面均失败（成功页为 0 且候选集合非空）→ 分区整体错误态并提供重试 |
| 13 | 重试语义（二选一，本设计选定**只重试失败页**）：重试只对 `failedPageIds` 重新发起 `mediaGroupList`，成功页结果沿用；重试同样受 `HOME_PACKAGE_QUERY_CONCURRENCY` 限制；重试期间递增请求代次，旧代次的晚到结果一律丢弃（幂等：同一 `failedPageIds` 重复点击重试不产生重复渲染或重复请求叠加）；重试全部成功后状态从 `partial` 回到 `ready` 并按第 7～9 步重算全局结果。若未来改为“全量重试”，必须在本设计中改写本行，并同样定义幂等与旧代次作废，不得两种语义并存 |
| 14 | `RESOURCE_TYPE_MISMATCH` 被视为**调用方筛选错误**（说明第 4 步判定与仓储策略不一致），不得作为普通首页错误提示；定向测试必须断言在正常数据下该错误码出现 0 次，若出现则测试失败 |
| 15 | 无真实资源包（全部候选页面成功但都返回空数组）时：该分区整体不渲染或显示稳定空状态，**不渲染任何假卡、不使用目标图示例资源包**（D 基准 §18/§28） |
| 16 | 异步治理：本分区维护自己的请求代次；每个 `await` 后校验代次；卸载后晚到结果零写入（与 §9.1 R-5/R-6 同口径，但分区代次与选中代次相互独立） |

**为什么“每页只取首批 `HOME_PACKAGE_PAGE_LIMIT` 条”仍能得到全局前 N**

设全局总序为 `updatedAt DESC, id ASC`（与 `listGroupsTx` 的 `ORDER BY` 完全一致），`N = HOME_PACKAGE_DISPLAY_COUNT`，`L = HOME_PACKAGE_PAGE_LIMIT >= N`。若某组 g 属于全局前 N，则在总序中排在 g 之前的组不超过 N-1 个；其中位于 g 所在页面内、且排在 g 之前的组同样不超过 N-1 个；由于该页面返回的是本页按同一总序的前 L（L ≥ N）条，g 必然落在该页首批结果中。因此“各页首批 L 条的并集”一定包含全局前 N，先并集去重再全局排序取前 N 即为真实全局前 N。**该结论成立的前提是三点**：① 每页排序键与全局排序键完全相同（含 `id ASC` 并列规则）；② 每页 `L >= N`；③ **所有** group-capable 页面都被查询（这正是必须删除“查询前截断页面”的原因）。若未来 `HOME_PACKAGE_DISPLAY_COUNT` 增大，必须同步保证 `HOME_PACKAGE_PAGE_LIMIT >= HOME_PACKAGE_DISPLAY_COUNT`，并由测试断言该不变式。

#### 8.5.3 必须覆盖的测试场景

**A. 页面筛选（保持 ACCEPT-045 已关闭的行为，不得弱化）**

| # | 场景 | 期望 |
|---:|---|---|
| 1 | 支持 video 的系统分类（`videos`，`allowedResourceTypes: ['video']`） | 进入候选集合，被调用恰一次 `mediaGroupList` |
| 2 | 不支持 video 的系统分类（`games`/`images`/`anime-series`/`novels`/`audio`/`other` 等） | **0 次调用**（逐 pageId 断言） |
| 3 | 自定义受限分类且 `allowedResourceTypes` 含 `video` | 进入候选集合并被调用恰一次 |
| 4 | 自定义受限分类且不含 `video`（例如 `['manga','singleImage']`） | 0 次调用 |
| 5 | 自定义分类 `allowedResourceTypes: []`（unlimited） | 视为允许并被调用（与仓储 `[] → ['video']` 语义一致） |
| 6 | 隐藏分类（`isHidden: true`，无论是否含 video） | 默认不参与，0 次调用 |
| 7 | ID 形状非法记录 | 0 次调用 |

**B. 全局候选查询与稳定排序（本轮新增，对应 ACCEPT-046 P1）**

| # | 场景 | 期望 |
|---:|---|---|
| 8 | group-capable 页面数为 4，前三页返回空数组、**第 4 页有资源包** | 首页**必须展示第 4 页的资源包**（不得显示空状态）；断言四个 pageId 各被调用一次 |
| 9 | 前三页有较旧资源包、**第 4 页有全局最新资源包** | 全局排序后第 4 页的资源包**必须排第一**；截取展示数量后仍在结果中 |
| 10 | 候选页面数 > `HOME_PACKAGE_QUERY_CONCURRENCY`（例如 7 页，上限 3） | 任一时刻在途 `mediaGroupList` 数 ≤ 3（用可控 deferred mock 观测峰值并断言 `maxInFlight <= 3`）；禁止无界 `Promise.all`（源码门禁 + 行为断言） |
| 11 | 同上 7 页场景的完整性 | 每个 group-capable pageId **最终恰查询一次**（调用次数按 pageId 分组断言全部为 1，总调用数 = 候选页面数） |
| 12 | 部分页面失败（例如 5 页中 2 页 `ok:false` 或抛错） | 成功页结果保留并展示；`failedPageIds` 记录这 2 页；分区状态为 `partial` 并暴露“部分加载失败”信息；不进入整体错误态；不把结果表述为完整全局结果 |
| 13 | 重试失败页 | 重试只对 `failedPageIds` 重新发起请求（断言成功页不被重复请求）；重复点击重试幂等（不叠加请求、不重复渲染）；旧代次晚到结果被丢弃；全部成功后状态回到 `ready` 且结果按全局排序重算 |
| 14 | `updatedAt` 完全相同的多个组（跨页与同页各一组） | 按 `group.id` **升序**稳定排序，结果顺序确定且可重复 |
| 15 | 截断时机 | 断言渲染结果 = “去重 → 全局排序 → 截取 `HOME_PACKAGE_DISPLAY_COUNT`”；构造“某页首条较旧、另一页第二条较新”的数据以证明**不是**按页顺序截断 |
| 16 | 全部候选页面失败 | 分区整体错误态 + 重试可用；重试真实重发全部候选页面请求 |
| 17 | `categoryList()` 失败 | `mediaGroupList` 调用 **0 次**；分区错误态可重试 |
| 18 | 全部候选页面成功但都为空 | 稳定空状态，零假卡 |
| 19 | 正常数据全流程 | 捕获到的 `RESOURCE_TYPE_MISMATCH` 次数为 **0**（出现即测试失败） |
| 20 | 不变式 | 断言 `HOME_PACKAGE_PAGE_LIMIT >= HOME_PACKAGE_DISPLAY_COUNT` 且 `HOME_PACKAGE_PAGE_LIMIT` 落在 IPC 校验允许的 1～200 内；断言每次调用都显式携带 `limit` 与 `offset` |
| 21 | 卸载与代次 | 请求在途时卸载 → 晚到结果零写入、无控制台报错；连续两次刷新 → 旧代次结果被丢弃 |

**附加断言**：候选集合的构造过程不得出现任何“取前 N 个页面”“slice(0, K)”式截断（源码门禁）；任何一次 `mediaGroupList` 的 `offset` 为 0（首页预览只取首批）；不新增聚合 IPC（源码门禁：不出现新的 `invoke('...')` 通道名）。

---

## 9. 首页右栏依赖顺序与安全边界

### 9.1 先建立选中状态（23A-10），再实施内容（23A-11～13）

| 编号 | 规则 |
|---|---|
| R-1 | 当前选中实体的唯一所有者是 `HomeView` 通过 `useDetailPanelState` 注入的控制器；禁止在陈列组件内建立第二份 `selectedItem`（子组件只 `emit('select', item)`） |
| R-2 | 先选中、后打开：`show(item)` 内部先写 `selectedItem` 再置 `isOpen`，提交完成后触发 `onOpened` → 在 `onOpened` 中执行 `setRightOpen(true)`；禁止在点击处理器里先开右栏再设置选中 |
| R-3 | 先关闭、后清理：右栏关闭一律走同一函数（`closeHomeContext()`）：先 `setRightOpen(false)`，再 `useDetailPanelState.close()`（其内部同样先关 `isOpen` 再清 `selectedItem`） |
| R-4 | 单一关闭语义：`AdaptiveWorkspaceShell` 的右折叠按钮、ESC、遮罩点击都会 `emit('update:rightOpen', false)`（第 69～78、137～143 行），首页在该事件上调用 `closeHomeContext()`；右栏内新增的关闭按钮也调用同一函数。不得出现两个语义相同但行为不同的关闭入口 |
| R-5 | 切换实体旧异步不串台：`useHomeSelection` 维护选中身份键（`${canonicalType}:${id}`）与单调递增请求代次；右栏所有异步（文件夹、资源组、可用性）在 await 后必须校验代次与身份键，失配即丢弃；推荐由 `useRecommendations` 自带 `operationId` 门禁负责 |
| R-6 | 页面卸载后不得回写：`onBeforeUnmount` 调用 `useDetailPanelState.dispose()` 与各 composable 的 `dispose()`；dispose 后所有晚到回调零写入、零保存、零通知 |
| R-7 | 重复选择同一实体幂等：不重复发请求（除显式重试），不重置右栏滚动位置到不合理位置，不重复触发活动记录 |

### 9.2 右栏内容分批（严格顺序）

| 批次 | 内容 | 不允许提前做 |
|---|---|---|
| 23A-11 | 基础资源详情（封面/名称/类型·平台/评分只读/Tag/更多入口） | 文件夹、资源组、推荐、批量异步治理 |
| 23A-12 | 所在文件夹 + 资源组成员概览 | 推荐 |
| 23A-13 | 相似推荐 + 加载/空/错误/重试与旧请求隔离收口 | — |

禁止在一个阶段内同时完成详情、文件夹、资源组、推荐和全部异步治理。

### 9.3 `DetailPanel.vue` 与 `RecommendationSection.vue` 真实复用判定

**可以直接复用**

1. `useDetailPanelState`、`useWorkspacePanels`、`AdaptiveWorkspaceShell`、`ResourceContextPanel`、`HomeWorkspaceShell` 的 `#right-content` 插槽（H1 已预留）；
2. `AppStateBlock`（加载/空/错误 + 重试）、`AppChip`（Tag 胶囊）、`AppIcon`（受信图标）；
3. `RecommendationSection` **原样**（props/emits 不变）+ `useRecommendations`（自带 `operationId` 门禁与 context 响应式）；右栏列数与尺寸只通过外层容器的 scoped 样式控制，不修改该组件文件；
4. `favoriteService` 收藏切换与广播、`favoriteStatus` 可收藏判定、`resolveResourceAvailability` 只读可用性、`folderGet`/`folderAncestors`、`mediaGroupGetByResource`。

**不能直接放入固定右栏**

| 对象 | 原因（实测） | 处置 |
|---|---|---|
| `DetailPanel.vue` 根组件 | 根节点是 `.detail-overlay` 固定遮罩模态（第 2 行 `v-if="visible"`），内容宽 800px、`z-index` 级别为全屏对话框，自带 90vh 内部滚动 | 首页右栏不使用它；`DetailPanel.vue` 在整个 Round 23A **零修改**，GRV 行为不变 |
| `DetailPanel` 的 `type` prop | validator 只接受 `game/software/image/album/video/audio/novel/website/file/folder` 展示型词表，与 11 项规范身份不同口径 | 首页右栏直接消费规范身份，不引入第三套词表 |
| `DetailPanel` 的 `onUpdateResource` / 评分评论编辑 | 会经调用方 `updateResource` → `saveData()` → `sqliteSavePageResources` 整页保存 | 首页右栏第23阶段只读展示评分，不提供编辑入口 |
| `DetailPanel` 的 `action` 事件与 GRV `handleDetailActionImpl` | 包含 launch / launchWithLocale / terminate / folder / screenshot-folder / edit / remove 等危险动作 | 首页右栏**不接线任何危险 handler**（源码门禁 + 行为断言 0 次调用） |
| `MediaGroupDetailPanel` 与 `Group*Dialog` | 是模态编辑器 | 右栏只放成员概览与跳转入口 |

**需要薄组装组件**

新增 `src/components/home/HomeResourceContextContent.vue`：只负责按 D 基准 §24 的纵向节奏组装分区（封面 → 标题/类型/评分 → Tag → 所在文件夹 → 资源包成员 → 相似推荐），全部数据来自 props 与只读 composable，全部动作限定为“选择、跳转、收藏切换、重试、关闭”。

**避免复制 GenericResourceView 业务处理器的方式**

1. 首页不 import `ResourceActionHandlers` 中的启动/终止/删除/文件夹操作 handler；
2. 首页不 import `useResourceCollection`/`useResourceEnrichment`/`saveData` 相关模块（源码门禁）；
3. 需要跳转时只用路由契约（`buildSearchLocation`/`buildCategoryLocation`/`buildTagSearchLocation`/folder-window 既有契约）；
4. 需要写入时只允许 `favoriteService`（幂等 + 广播）与活动记录（由既有 handler 在真实打开动作时写入，首页不额外补写）。

**右栏不启动、不自动播放、不真实删除的保证**

| 保证 | 实现 | 验收 |
|---|---|---|
| 不启动游戏/程序 | 右栏无 launch 入口，不接 `action` 事件 | 断言启动相关 IPC/handler 调用 0 次 |
| 不自动播放 | 右栏封面为静态图，不挂载播放器；资源包成员点击只切换选中 | 断言播放器组件未挂载、`GlobalAudioPlayer` 未收到播放指令 |
| 不真实删除 | 右栏无删除入口；“更多”只含跳转与收藏语义 | 断言删除预览/删除 IPC 调用 0 次 |
| 不写回 resolvedPath | 可用性探测结果只用于显示 | 源码门禁：右栏不调用任何保存函数 |

---

## 10. 首页数据来源表（全部为实测入口，缺口如实标注）

| 首页需求 | 真实数据来源（现存入口） | 是否水合 | 缺口与最小只读组合层 | 保持不变的生产服务 | 延后归属 | 归属小阶段 |
|---|---|---|---|---|---|---|
| 最近浏览 | `electronAPI.activityQuery({limit})` → `resource_activity` 表（`main.js:463` → `resource-activity.js:277`），返回 `{id,resourceId,resourceType,pageId,action,occurredAt}` 按时间倒序；写入方为 `ResourceActivityService.recordActivityFromParts`（真实打开/播放/阅读时由既有 handler 调用）。备用来源：各资源 `visitedSessions` 与其 getter（`lastPlayed/lastViewed/lastWatched/lastVisited`） | 否（只有引用） | 新增渲染层 `useHomeRecentEntries`：activityQuery 定序 + 按去重 pageId 调既有 `sqliteGetPageData` 水合并按 id 建索引；无法解析计入 skipped。**不新增 IPC** | `resource-activity.js`、`ResourceActivityService`、`sqliteGetPageData` 全部不改 | 若整表拉取成为性能问题，最小只读聚合 IPC 另立小阶段并先经 Codex 验收 | 23A-04（类型声明）+ 23A-05 |
| 继续阅读 | novel 资源的 `readProgress`/`currentPage`（`configs/resources/novel.ts:81/87`，saveable），权威写入方为主进程 `reading-state-repository.js`（仅 novel 表，8 键 CAS） | 是（随资源行） | 新增 `useHomeContinueEntries`：通过**一次** `sqliteGetPageData('novels')` 加载全部小说后筛选有效进度（§5.1.6.1 CR-1～CR-10），**不得只从最近活动水合结果筛选** | `reading-state-repository.js`、`text-handlers.js` 不改 | — | 23A-06 |
| 最近播放（非续播） | **无权威播放位置**：`types/video.ts:22` 的 `watchProgress` 只被旧 `utils/VideoManager.ts` 读写，不在 SQLite 资源链路；漫画/音频/EPUB/PDF 均无持久化位置 | 否（活动行需水合） | 第23阶段只用 `activityQuery` 中 `action='play'` 的最近活动做“**最近播放**”入口，**不显示进度条、百分比、时间点或“继续观看”**（§5.1.6.2 RP-1～RP-5） | 不新增任何进度写入 | 真正的续播位置延后到第25阶段 Round 25C；能力名不得写作“继续播放” | 23A-06 |
| 收藏资源 | `electronAPI.favoritesList({pageIds})` + `useFavorites`（水合真实资源类实例 + 广播同步） | 是 | 无（直接复用 `useFavorites`，卸载必须 `dispose`） | `favoriteService`、`favorites-repository` 不改 | — | 23A-07 |
| 收藏文件夹 | **不存在**：全库无文件夹收藏数据源；`useFavorites` 只返回叶子资源；容器身份明确不可收藏（`favoriteStatus`） | — | 不新增假接口；首页不展示“收藏文件夹”分区 | 不改 | 若产品确需文件夹收藏，属数据层新能力，需在第25/26阶段单独立项 | 不实现（本设计明确排除） |
| 资源组/资源包 | `electronAPI.mediaGroupList({pageId,limit,offset})`（必须单页；该页 `allowedResourceTypes` 必须含 `video`，否则 `RESOURCE_TYPE_MISMATCH`；单页已按 `updatedAt DESC, id ASC` 返回，`limit` ∈ 1～200）、`mediaGroupGetByResource({resourceType,resourceId})`（按资源反查）、`categoryList()`（推导 group-capable 页面全集） | 组数据结构已建模（`MediaGroupData`） | 新增 `useHomePackagePreview`：按 §8.5.2 推导 group-capable pageId **全集**（`[]`=unlimited、隐藏分类默认排除、非法 ID 排除，**不按数量或位置截断**），对全部候选页面以有限并发（`HOME_PACKAGE_QUERY_CONCURRENCY` 默认 3）各查询恰一次（显式 `limit`/`offset`），去重后全局 `updatedAt DESC, id ASC` 排序再截取展示数量；单页失败隔离 + `partial` 状态 + 失败页重试；成员“混合”判定来自成员规范身份异构，不是字段 | `useMediaGroups`、媒体组仓储与分类仓储不改（本轮不新增聚合 IPC） | 若展示数量显著增大导致每页 `limit` 过大，再评估最小只读聚合 IPC，另立小阶段 | 23A-08 |
| 主要分类 | `electronAPI.categoryList()` + `categoryResourceCounts()`；路由经 `buildCategoryLocation(id)`；系统分类 ID = pageId（`categoryRoute.ts:13-16`） | 是 | 无 | 分类仓储与 `categoryRoute.ts` 不改 | — | 23A-09 |
| 相似推荐 | `useRecommendations({context, limit})` → `electronAPI.recommendQuery`；context 合法取值只有 `resource`/`folder`/`mediaGroup`/`home`（`types/recommendation.ts:56-60`） | 引擎返回 hit 结构 | 无（右栏用 `{kind:'resource',...}`，主区沿用 `{kind:'home'}`） | 推荐引擎与反馈服务不改 | — | 23A-13 |
| 离线硬盘状态 | `electronAPI.resolveResourcePath` → `StorageResolutionStatus` 九态；前端经 `services/ResourceAvailabilityService.resolveResourceAvailability` 逐资源查询 | — | **无批量查询**：只对选中资源与显式触发项探测；列表级不批量探测、不猜测 | StorageBinding 与守卫链不改；禁止把 `resolvedPath` 写回 | 批量可用性能力若需要，属第25/26阶段 | 23A-14 |
| 所在文件夹 | 选中资源的 `parentFolderId`（`ResourcesDataBase` saveable 字段）+ `folderGet` / `folderAncestors` | 是 | 新增 `useHomeContextFolder` 只读组合（含代次门禁） | 文件夹仓储与 `useFolderTree` 不改 | — | 23A-12 |

### 10.1 关于活动记录写入的产品决策（需 Codex 确认）

- GRV 现状：打开详情即 `showDetailAndRecordActivity` 写入一条 `view` 活动。
- 首页决策：**首页“选择卡片以更新右栏”不写活动记录**。理由：首页最近浏览以活动表为定序来源，若选择即写入，浏览首页会自我污染最近浏览顺序。真实打开、播放、阅读仍由既有 handler 写入。
- 该决策写入 23A-10 的验收标准（断言选择资源时 `activityAdd` 调用 0 次），并在 23F 真实验收中复核最近浏览顺序是否符合直觉。

---

## 11. 首页事件流

| 事件 | 触发点 | 流程（严格顺序） | 禁止 |
|---|---|---|---|
| 搜索提交 | `HomeSearchBar` 回车或点击搜索 | trim → 长度约束 → 空判定 → `buildSearchLocation({keyword[,resourceTypes]})` → `router.push(location)` → 失败按 §7 S-7 处理 | 调用 `navigateTo('search')`；执行 `searchQuery`；附加随机参数；失败回退 home |
| 类型局部过滤 | 类型胶囊点击（`kind='all'|'resourceTypes'|'mediaGroup'`） | 更新首页局部过滤状态（单选，`all` 为清除）→ 各陈列区按 `resourceTypes` 或资源包语义筛选已加载数据 → 命中 0 条显示区域空状态 + 清除过滤 | 写入 URL；写入资源页筛选状态；`overflow` 参与过滤；把 `混合包` 当 `resourceType` |
| 分类导航 | 主要分类入口点击 | `buildCategoryLocation(categoryId)` → `router.push` → 失败由该函数的防御回退（`category-center`）覆盖 | 手写 `{name:'category-detail'}` 字符串；绕过 ID 形状校验 |
| 资源包预览加载 | 首页挂载或类型胶囊切到“混合包” | `categoryList()` → §8.5.2 推导 group-capable pageId **全集**（排除隐藏与非法 ID，不做数量/位置截断）→ 以 `HOME_PACKAGE_QUERY_CONCURRENCY`（默认 3）有限并发对**每个**候选页面调用恰一次 `mediaGroupList({pageId, limit: HOME_PACKAGE_PAGE_LIMIT, offset: 0})` → 按 `group.id` 去重 → 全局 `updatedAt DESC, id ASC` 排序 → 截取 `HOME_PACKAGE_DISPLAY_COUNT` → 渲染大卡；单页失败记入 `failedPageIds` 并进入 `partial` 状态（保留成功结果 + 可重试失败页），全部失败才整体错误态 | 对十个系统页面或“全部可见页面”盲调；查询前按数量/位置截断候选页面；无界 `Promise.all`；先按页顺序截断再排序；把部分成功当完整全局结果；把 `RESOURCE_TYPE_MISMATCH` 当普通错误展示；省略 `limit`/`offset`；无数据时渲染假卡 |
| 资源选择 | 最近浏览项 / 收藏卡 / 资源包成员 / 推荐项点击 | 子组件 `emit('select', item)` → `HomeView` 记录选中身份键并递增代次 → `useDetailPanelState.show(item)`（先选后开） | 在子组件内保存第二份选中；选择时写活动记录；选择时启动/播放 |
| 右栏打开 | `useDetailPanelState.onOpened` 回调 | `onOpened(item)` → `useWorkspacePanels.setRightOpen(true)` → 右栏按代次拉取文件夹/资源组/推荐 | 在点击处理器里先开右栏；在子组件里直接操作 rightOpen |
| 右栏关闭 | 右折叠按钮 / ESC / 遮罩 / 右栏内关闭按钮 | 统一进入 `closeHomeContext()`：`setRightOpen(false)` → `useDetailPanelState.close()`（先关后清）→ 作废在途请求 | 两个含义相同的关闭入口；只关右栏不清选中；只清选中不关右栏 |
| 推荐请求切换 | 选中实体变化 | 右栏推荐 context 为 `computed`：选中为空 → `null`（不发请求）；选中变化 → `useRecommendations` 自动刷新并用新 `operationId` 作废旧结果 | 手工拼推荐；跨实体复用旧 hits；与首页主区 `{kind:'home'}` 实例共用状态 |
| 批量导入入口 | 首页导入入口（现为批量导入卡，Round 23B 统一入口后仍为首页入口） | 现状 `window.dispatchEvent(new CustomEvent('home-open-batch-import'))` → `App.vue` 监听（`_homeOpenBatchImportHandler`，ACCEPT-040 锁定的所有者，**不迁移**）→ 23A-17 之后转调 `GlobalBatchImportHost`/`useBatchImportCoordinator` 独立居中流程 | 在右栏常驻导入分类器；在首页复制流程状态机；直接调用 `BatchImportService`；Round 23B 期间修改 `App.vue` |

---

## 12. App.vue 与 GenericResourceView.vue 永不同批硬门禁

| 编号 | 门禁 |
|---|---|
| X-1 | 任一实施小阶段的“允许修改文件”中，`src/App.vue` 与 `src/components/GenericResourceView.vue` **至多出现一个**；两者永不同批 |
| X-2 | 本设计中授权改 `App.vue` 的小阶段**只有八个**：23A-15、23A-16、23A-17（壳层组件化，含批量导入宿主抽取）、23E-04、23E-05、23E-06、23E-07（**只允许改 `currentViewOwnsHeader` 对应名单项 + 页头所有权测试**）、以及 23E-08（删除 `content-header` 与该 computed）——合计 3 + 4 + 1 = 8 个阶段号，其中 23E-04～07 为极窄授权。授权改 `GenericResourceView.vue` 的小阶段只有：23D-01～23D-05。两组集合无交集 |
| X-2a | **Round 23B 全程不授权 `App.vue`**（23B-01/02/03 白名单均不含它，§5.2.1 给出原因与前置抽取要求）；Round 23C 同样不授权 |
| X-3 | Round 23D 全部小阶段的“禁止触碰”栏必须显式包含 `src/App.vue`；23A-15/16/17 与 23E-04～23E-08 的“禁止触碰”栏必须显式包含 `src/components/GenericResourceView.vue` |
| X-4 | 验收时以 `git status --short` / `git diff --stat` 复核：若同一小阶段的 diff 同时出现这两个文件，直接判定不通过，无论测试是否通过 |
| X-5 | 任何“顺手清理”不得跨越该边界；GRV 向上 emit 的删除与 App 侧监听删除必须分属不同小阶段（23A-15 删 App 侧，23D-01 删 GRV 侧） |
| X-6 | 文件面需要扩大时，必须先修订本设计并重新通过 Codex 验收，再实施 |

---

## 13. 第23阶段与第24阶段视觉边界（对照 D 文本基准第1～28节）

### 13.1 属于第23阶段的共享结构

1. 三栏信息架构与左右栏折叠（基准 §2、§10.1、§15）；
2. 中央“偏右内容轴”（基准 §20 末段）：标题、搜索框、类型胶囊、最近浏览、收藏面板共享同一左对齐轴；
3. 首屏视觉阅读顺序的**层级关系**（基准 §11、§21）：标题 → 搜索 → 收藏（普通卡 + 资源包大卡）→ 右栏详情 → 最近浏览 → 辅助信息 → 装饰；
4. 四级尺寸层级（基准 §9.2/§9.3/§8/§10.6、§28）：资源包大卡 > 普通资源卡 > 紧凑最近项 > 右栏推荐项；
5. 右栏纵向节奏与分区顺序（基准 §24）：关闭控件留白 → 大封面 → 标题/类型/评分 → Tag → 所在文件夹 → 资源包成员 → 相似推荐 → 底部导入入口；
6. 玻璃层叠的**层级区分**（基准 §22）：壳层 / 内容面板 / 卡片与控件三档不同透明度与圆角，通过既有设计令牌表达；
7. 封面比例与失败回退策略（基准 §25）：容器裁切、无封面用类型占位、离线覆盖层、禁止破图；
8. 交互状态齐备（基准 §14）：默认/悬停/焦点/按下/选中/禁用/加载/错误/空/不可用；
9. 四档响应式转译（基准 §27）与 800/1100 既有断点契约；
10. 装饰槽位与角色装饰的零交互约束（基准 §6、§22.5）；
11. 动效强度上限（基准 §26）：位移不超过 2～3 px、时长 100～240 ms、`prefers-reduced-motion` 取消位移。

### 13.2 留到第24阶段的主题精修

1. A/B/D 各自角色立绘、服装变体与位置编排（基准 §6；MASTER-PLAN §4.3/§9）；
2. 各主题独立背景（D 的蓝白天空、湖面、远山、白花、绣球花）、花瓣与蝴蝶结装饰、星光；
3. 标题装饰线与图标构图精修（基准 §23.1、§13）、大型分类与空状态插画；
4. 精细玻璃参数（18～30 px / 10～18 px 模糊、1 px 白边、阴影偏移）与色值微调（基准 §3.2/§3.3）；
5. 三主题在全部核心业务页的完整视觉验收与截图矩阵（第24阶段 Round 24E）；
6. 收藏图标由星形改为心形之类的图标语言调整（当前受信注册表只有 `star-filled`/`star-outline`，无 `heart`；第23阶段沿用星形，改动属第24阶段图标构图）。

### 13.3 各小阶段实现基准的哪些区域

| 小阶段 | 覆盖基准区域 |
|---|---|
| 23A-02 首页搜索入口 | §7.2、§20（搜索框位置与呼吸区）、§23.2（图标间距、焦点环）、§21 第 1～2 步 |
| 23A-03 类型胶囊与溢出 | §7.3、§23.3、§27.3（横向滚动或进入更多）、§28（“更多”不是资源类型；“混合包”来自真实资源组） |
| 23A-05 最近浏览 | §8、§20（最近浏览区范围）、§23.4、§25（近方形缩略图中心裁切）、§27.4（窄窗横向滚动带） |
| 23A-06 继续阅读与最近播放 | §7（中央内容分段）、§14（加载/空/不可用状态）、§18（示例进度不是固定假数据；“最近播放”不得伪装成续播） |
| 23A-07 收藏资源陈列 | §9.1、§9.2、§23.5、§25（横向封面比例）、§27.1～27.4（三列→两列→单列） |
| 23A-08 资源包预览 | §9.3、§25（宽主图 + 小方成员图）、§14（单击展开不自动播放）、§28（混合包来源） |
| 23A-09 主要分类入口 | §7（中央内容）、§16（分类入口映射）、§13（分类图标层级） |
| 23A-10 选择与右栏开关 | §10.1（折叠与关闭语义唯一）、§15（折叠所有者）、§27.4（窄窗覆盖式右栏 + 遮罩 + ESC） |
| 23A-11 右栏基础详情 | §10.2、§10.3、§24 第 1～4 段、§25（右栏 3:2 主封面） |
| 23A-12 右栏文件夹与成员 | §10.4、§10.5、§24 第 5～6 段 |
| 23A-13 右栏推荐与异步隔离 | §10.6、§24 第 7 段、§14（右栏随权威身份更新，旧结果不串台） |
| 23A-14 可用性与缺盘 | §8 末段、§10.6 末段、§25 末段、§18（不得绕开 StorageBinding） |
| 23A-16 壳层导航组件化 | §5.1～§5.4（左栏容器、导航项、折叠控制、左下主题卡与真实容量或空状态） |
| 23A-17 全局对话框宿主 | §10.7（导入入口只启动独立流程）、§18（右栏不是批量导入面板） |
| 23B 系列 | §10.7、§18 |
| 23D 系列 | §9.2（卡片层级在资源页的一致性）、§14（单击不启动）、§15（工作区响应式契约） |
| 23E 系列 | §14（搜索/Tag/分类/文件夹跳转复用既有深链）、§9.3 末段（同包多命中折叠） |
| 23F | §28 全部 15 条自检项逐条真实核对 |

### 13.4 不得进入生产实现的示例数据（基准 §18/§23/§28）

`我的资源空间` 之外的示例文本一律不得硬编码：`星之彼端`、`夏日物语 · 资源包`、`混合包 · 12 个资源`、`查看全部 12 项资源`、`RPG`/`单人` 示例 Tag、`游戏 / RPG / 已通关` 示例路径、`1/5` 示例成员计数、`4.8` 示例评分、`马剃天爱星` + `LV.18` + `642 GB / 1 TB` 示例容量、`2小时前/昨天/3天前` 以外由真实时间计算的相对时间文案、`视频 · 1080P`/`漫画 · 第128话` 等示例元数据。全部必须来自真实数据或稳定空状态。

### 13.5 四档窗口宽度的转译规则（基准 §27，落到既有断点）

| 档位 | 宽度 | 左导航 | 首页右栏 | 收藏网格 | 资源包卡 | 最近浏览 | 类型胶囊 | 角色装饰 |
|---|---|---|---|---|---|---|---|---|
| 宽屏桌面 | ≥1440px（`desktop`） | 展开 | 固定栏，选中时展开 | ≥3 列 | 跨行大卡，明显大于普通卡 | 单行紧凑条 | 单行完整 | 完整或接近完整显示 |
| 中等桌面 | 1101～1439px（`desktop`） | 展开 | 固定栏，内距略减 | 2～3 列 | 仍明显大于普通卡 | 单行紧凑条 | 单行，必要时进入溢出 | 缩小或淡出，先让位于卡片 |
| 平板式窗口 | 801～1100px（`tablet`） | 可收起或仅图标 | `rightOverlay`：覆盖层，遮罩 + ESC | 1～2 列 | 不得退化为与普通卡同尺寸 | 横向滚动 | 横向滚动或进入溢出 | 隐藏 |
| 窄窗口 | ≤800px（`compact`） | 覆盖式，默认收起 | 覆盖式详情，遮罩 + ESC + 明确关闭 | 单列 | 宽卡 + 成员摘要，不强制跨两行 | 横向滚动带 | 横向滚动或进入溢出 | 隐藏 |

全部档位都必须满足：无页面级横向滚动、窗口控制与键盘焦点可达、搜索与主要动作可用（基准 §15/§27.4）。

### 13.6 角色装饰的零交互保证（基准 §6/§22.5/§28）

| 编号 | 规则 | 验收 |
|---|---|---|
| D-1 | 角色与花叶只存在于装饰层容器，`pointer-events: none`，`aria-hidden="true"`，无任何点击/键盘监听 | 门禁测试断言装饰容器无事件监听且带上述属性 |
| D-2 | 装饰层 `z-index` 低于卡片、按钮、焦点环与滚动条，不遮挡文字 | 视觉与 DOM 层级检查 |
| D-3 | 装饰不承担任何业务交互（不作为入口、不触发选择、不参与 Tab 顺序） | Tab 序列断言不含装饰节点 |
| D-4 | 空间不足时装饰是第一个被隐藏的元素，不得为保留装饰压缩资源内容 | 四档响应式测试 |
| D-5 | 装饰与桌宠完全无关：不接入桌宠窗口、生命周期、拖动或活动逻辑（第29阶段冻结） | 源码门禁：首页不 import 任何 `pet` 模块 |
| D-6 | 第23阶段只预留装饰槽位与零交互约束，真实立绘与背景资产由第24阶段提供 | 23 阶段不引入新主题图片资产 |

---

## 14. Round 23F 真实 Electron 验收矩阵

执行要求：使用临时数据根（`GRM_TEMP_DATA_ROOT`）与临时资源目录，**禁止访问真实 SaveData 与真实 `database.db`**；每条必须记录真实点击路径与真实结果；**禁止只看截图或静态 DOM**；无法验证的条目必须写“未验证”，不得默认通过。

### 14.1 页面覆盖

| # | 页面/流程 | 必测动作 | 通过判据 |
|---|---|---|---|
| F-01 | 首页 | 搜索提交、类型胶囊切换、最近浏览点击、继续阅读点击、收藏卡点击与收藏切换、资源包卡展开、分类入口进入、右栏打开/关闭、导入入口 | 每个动作产生正确结果；无控制台错误；页面只有一个标题 |
| F-02 | 批量导入 | 四个入口打开同一流程；目标分类 → 选择文件夹 → 扫描 → 冲突分组 → Tag → 确认 → 摘要；中途返回、取消、重试 | 流程可完整走通；取消无半写入；摘要与实际结果一致 |
| F-03 | 分类中心 | 进入分类、创建自定义分类、编辑、排序（拖拽 + 键盘）、隐藏、恢复默认、删除 | 每项真实落盘并在导航与列表同步 |
| F-04 | 资源页 | 网格/列表切换、筛选、排序、Tag、分页、选择资源、右栏、打开/播放/阅读/外部打开 | 动作命中真实守卫链；右栏内容正确 |
| F-05 | 文件夹树 | 多层展开、面包屑、新窗口打开、返回上下文 | 上下文不丢失；新窗口独立可用 |
| F-06 | 搜索 | 关键词、逐个追加/移除 Tag、类型与可用性条件、深链回填、结果折叠 | 条件与 URL 双向一致；折叠指出真实命中成员 |
| F-07 | 收藏 | 加载、取消收藏、跨窗口同步、错误重试 | 重试真实重发；跨窗口一致 |
| F-08 | 设置 | 主题切换、缩放、外观、推荐开关等既有项 | 设置生效且持久化 |

### 14.2 状态与数据规模

| # | 维度 | 必测 | 通过判据 |
|---|---|---|---|
| F-09 | 空状态 | 首页各区、资源页、搜索、收藏、分类在无数据时 | 显示稳定空状态，无假数据、无破图 |
| F-10 | 错误状态与重试 | 断开 IPC/构造失败返回 | 显示错误态；重试真实重发请求 |
| F-11 | 加载状态 | 慢查询/大数据量 | 骨架或加载态可见，不闪烁、不卡死 |
| F-12 | 无数据 | 全新临时库 | 全部页面可用，不抛错 |
| F-13 | 少量数据 | 1～5 条 | 布局不塌陷；层级仍成立 |
| F-14 | 大量数据 | 数千条 + 大量活动记录 | 首页与资源页可滚动、可操作，无明显卡顿 |
| F-15 | 长名称 | 超长中/英文名称 | 省略与悬停完整显示；不撑破卡片 |
| F-16 | Unicode | 日文、繁中、emoji 数据（数据可含，UI 图标不得用 emoji）、组合字符、代理对 | 正常显示与截断；搜索 128 上限不产生半代理对 |
| F-17 | 离线或缺失移动硬盘 | 拔出移动硬盘或指向离线卷 | 资源保留身份并显示缺盘状态；打开动作走守卫提示；不写回 resolvedPath |

### 14.3 窗口、栏位与交互

| # | 维度 | 必测 | 通过判据 |
|---|---|---|---|
| F-18 | 窄窗口 | 800px 及以下 | 辅助栏默认收起；无横向滚动；主要动作可达 |
| F-19 | 平板式窗口 | 801～1100px | 右栏为覆盖层；角色装饰隐藏 |
| F-20 | 左右栏开关 | 左导航折叠/展开、右栏折叠/展开 | 中央内容真正获得空间；状态所有者唯一 |
| F-21 | 遮罩与 ESC | 覆盖态下点击遮罩、按 ESC | 与关闭按钮同一语义；先关后清 |
| F-22 | 键盘与焦点 | Tab 序列、焦点环、44px 目标 | 焦点可见；装饰不入 Tab 序列 |
| F-23 | 核心操作真实可点击 | 启动游戏、播放视频、阅读小说、打开图片、外部打开、收藏、导入 | 每项产生正确真实结果，不是仅 UI 反馈 |
| F-24 | 缩放 | 100%/125%/150% | 无截断、无重叠、无横向滚动 |

### 14.3.1 页头唯一性检查矩阵（逐路由，23E-08 之后必查）

对每个路由分别激活并检查：页面内 `AppPageHeader` 实例数、是否存在残留的 App 全局 `content-header`、标题与描述是否来自真实 meta/i18n。

| # | 路由名 | 页头所有者 | 通过判据 |
|---|---|---|---|
| H-01 | `home` | `HomeWorkspaceShell` 的 `#header` | 恰 1 个页头；`HomeView` 内无第二个 |
| H-02 | `search` | `SearchView.vue` | 恰 1 个 |
| H-03 | `favorites` | `FavoritesView.vue` | 恰 1 个 |
| H-04 | `category-center` | `CategoryCenterView.vue` | 恰 1 个 |
| H-05 | `category-detail` | `CategoryResourceView.vue` | 恰 1 个 |
| H-06 | `recent` | `RecentView.vue` | 恰 1 个 |
| H-07 | `database` | `DatabaseView.vue` | 恰 1 个 |
| H-08 | `resource-view` | `pages/ResourceView.vue` | 恰 1 个 |
| H-09 | `settings` | `SettingsView.vue` | 恰 1 个 |
| H-10 | 动态资源页（各 pageId） | `GenericResourceView.vue` | 每个 pageId 恰 1 个 |
| H-11 | `debug` | `DebugView.vue`（23E-04） | 恰 1 个；本地 `.debug-header` 已替换而非叠加 |
| H-12 | `messages` | `MessageCenterView.vue`（23E-04） | 恰 1 个；工具栏按钮在 `actions` 插槽内 |
| H-13 | `users` / `users-profile` / `users-achievements` / `users-statistics` | `UserView.vue`（23E-05，父级唯一） | 四个路由各自激活时都恰 1 个；子页不各自加标题 |
| H-14 | `help` | `HelpView.vue`（23E-06） | 恰 1 个；左右分栏与内部滚动不被破坏 |
| H-15 | `changelog` | `ChangelogView.vue`（23E-06） | 恰 1 个 |
| H-16 | `collections` | `CollectionsView.vue`（23E-07） | 恰 1 个；新增合集按钮在 `actions` 插槽内 |
| H-17 | `folder-window`（独立窗口） | 不适用（App 壳层提前返回路径） | 无页头相关回归，窗口正常工作 |
| H-18 | 全局 `content-header` | 已删除（23E-08） | 全应用搜索无 `content-header` 残留；无路由失去标题 |

### 14.4 安全与数据完整性

| # | 项 | 判据 |
|---|---|---|
| F-25 | 真实 SaveData 与 `database.db` | 全程未被访问或修改（指纹前后一致） |
| F-26 | `resolvedPath` | 未写回数据库、模型或播放列表 |
| F-27 | 桌宠 | 冻结区零改动；主应用在桌宠关闭或失败时正常 |
| F-28 | Git 安全 | 无 commit/push/reset/checkout/restore/clean/stash；HEAD 与 push 保护不变 |

---

## 15. 风险、停止条件与回退

### 15.1 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| `public/preload.js`（341 行）缺 `sqlite*` 与 `activity*`，与 `electron/preload.js` 不同步 | 若打包回退到该文件，首页数据链全失效 | 本设计不改 preload；`resolve-preload-path` 优先 `electron/preload.js`；把该差异登记为 Round 23F 必查项，如需对齐必须另立小阶段 |
| 最近浏览水合需整表拉取 | 大数据量下首页加载偏慢 | 23A-05 按去重 pageId 只取必要页并缓存；若实测不可接受，另立最小只读聚合 IPC 小阶段 |
| 无权威媒体续播位置 | 与用户期望有差距 | 阶段标题与 UI 能力名一律使用“最近播放”；文案与设计明确说明尚不支持续播；真正续播延后第25阶段 Round 25C，不伪造进度 |
| 首页与资源页出现两套卡片语义 | 视觉与行为不一致 | 收藏卡与状态语义在 23E-03 与 23D-02 复用同一结构；差异必须写入设计再实施 |
| 右栏薄组装与 `DetailPanel` 长期并存 | 维护两套详情呈现 | 明确边界：模态详情属资源页历史实现，右栏共享结构在 23D-04 统一；第23阶段不合并两者实现 |
| 装饰层遮挡或拦截交互 | 违反基准 §22.5 | D-1～D-6 门禁 + Tab 序列断言 |
| 推荐性能测试计时抖动 | 验收噪声 | 沿用 ACCEPT-034/035 判例：低负载隔离复跑并在报告注明 |
| 页头迁移出现双页头或无页头 | 用户可见回归 | §5.5.1 H-1～H-8 原子切换（页面页头与 `currentViewOwnsHeader` 同 diff）+ 每阶段页头唯一性断言 + 23E-08 前的全路由存在性证明 |
| Round 23B 需要临时修改 App.vue | 违反 X-2a 硬门禁 | 宿主抽取全部前置到 23A-16/23A-17（§5.2.1）；若仍不足必须停止并先修订设计，不得临时扩大白名单 |
| 活动记录两个通道被写成同一 envelope | 类型声明失真、实施误用 | §5.1.4.1 分别定义 Add/Query envelope + §5.1.4.2 测试职责划分（preload 只证通道与参数，仓储证返回结构） |
| 对不支持 video 的页面盲调 `mediaGroupList` | 首页出现 `RESOURCE_TYPE_MISMATCH` 噪声错误 | §8.5.2 唯一算法 + §8.5.3 A 组测试 + “正常数据下该错误码 0 次”断言 |
| 查询前截断候选分类导致漏掉真实资源包 | 首页显示空状态或非最新资源包（ACCEPT-046 P1） | 删除“取前 K 个页面”规则；对全部候选页面有限并发各查一次；每页 `L >= N` 且与仓储同序，附 §8.5.2 全局前 N 正确性证明；§8.5.3 B 组第 8/9/15 项专测第 4 页唯一有组、第 4 页最新组与截断时机 |
| 有限并发实现退化为无界并发或漏查页面 | 首屏 IPC 洪峰或结果不完整 | `HOME_PACKAGE_QUERY_CONCURRENCY` 常量 + 峰值在途数断言（≤ 3）+ 每 pageId 恰一次断言 + 源码门禁禁止无界 `Promise.all` |
| 部分页面失败被当作完整全局结果 | 用户误认为已看到最新全部资源包 | `partial` 状态 + `failedPageIds` + 可见不完整提示 + 失败页重试（幂等 + 旧代次作废） |
| 顺序被再次打乱 | 与 MASTER-PLAN 冲突 | O-1～O-3 与 X-1～X-6 硬门禁 + 验收以 `git diff` 复核 |

### 15.2 停止条件（必须停止并报告，不得自行扩大范围）

1. 发现 MASTER-PLAN 自身存在新的产品边界矛盾（本轮未发现）；
2. 某小阶段实施中发现必须修改白名单外文件（含 IPC、数据库、主题、桌宠冻结区）；
3. 发现首页需求需要不存在的数据能力（例如文件夹收藏、批量可用性、媒体续播位置）；
4. 发现 `App.vue` 与 `GenericResourceView.vue` 必须同批修改；
5. 真实 `database.db`、`Backups/`、`pet-data.json` 或桌宠冻结区出现意外变化；
6. Round 23F 发现的问题需要跨 Round 修复。

### 15.3 回退方式

每个小阶段独立可回退：把该小阶段白名单内文件恢复到本阶段开始前的内容（通过重新编辑完成）。禁止 commit、push、reset、checkout、restore、stash、clean。回退不得触碰白名单外文件。任一小阶段验收不通过时，先修订本设计与 `CURRENT-STATE.md`，再重新实施。

### 15.4 本轮为何不运行全量测试与 Build

本轮是只读文档设计：生产代码与测试代码零修改（`git diff` 中无 `green-resources-manager/**` 变更），既无编译面变化也无行为面变化，运行全量测试与 Build 无法提供关于本轮交付物（三份 Markdown）的任何信息，且推荐性能套件在负载下已知存在计时抖动噪声。本轮改为执行 §17 的 Git 与安全门禁，并如实登记最近一次全量与 Build 证据（沿用 CURRENT-STATE 记载：tsc 0 diagnostics、标准全量 267 files / 5133 passed / 4 skipped / 1 failed（唯一失败为推荐性能计时抖动，隔离复跑通过）、Build exit 0）。同时本轮明确不运行任何会访问真实 SaveData 或真实 `database.db` 的测试。

---

## 16. CURRENT-STATE 下一任务

- 本轮完成后 `CURRENT-STATE.md` 状态为：**第23阶段设计修订（PLAN-041-v2）已产出，等待 Codex 独立验收**。
- PLAN-041 的 ACCEPT-041 验收记录保留；但其后续实施顺序与若干职责边界经本轮复核需要修订，**PLAN-041 不再作为后续实施的唯一执行表**。
- 新的权威候选设计为 `results/23-core-home-information-architecture-design-v2.md`（本文件），**必须等待 Codex 验收**。
- 代码阻断状态：第23阶段｜首页工作区测试 electronAPI 类型逃逸修复**已由 ACCEPT-044 通过**（记录保留于 `results/23-home-workspace-electron-api-type-fix-codex-acceptance.md`），ACCEPT-043 唯一阻断关闭；**当前唯一阻断变为“本 v2 设计尚未通过 Codex 验收”**。
- v2 未通过 Codex 验收前，不得开始首页搜索（23A-02）或任何其他第23阶段 UI 实施；任何时刻不得同批重构 `App.vue` 与 `GenericResourceView.vue`。
- v2 通过验收后的第一项代码任务是：**第23阶段｜首页搜索入口与规范搜索路由接线**（23A-02，规格见 §5.1.2 与 §7）。

---

## 17. 本轮验证清单（结果见本轮实施报告）

1. `git status --short`；2. `git diff --stat`；3. `git diff --check`；4. 本轮改动面只含三份允许文档；5. `git rev-parse HEAD`；6. `git config --get remote.origin.pushurl`；7. `git config --get push.default`；8. 应用生产代码与测试代码零修改；9. 真实 `database.db` 三项指纹不变；10. `pet-data.json` 未创建；11. 桌宠冻结区零改动；12. 无新增 tmp/bak/orig/rej 或调试文件。

---

## 18. 补充实测事实（本轮末尾复核，直接约束实施）

### 18.1 资源包成员身份白名单

`electron/database/media-group-repository.js:352` 的 `MEMBER_IDENTITIES` 为 `{'video','singleImage','manga','audio','other'}`；`src/utils/mediaResourceIdentity.ts:38-47` 的 `getCompatibleRolesForAddMember` 对 `games`/`software`/`novel`/`website` 与两个容器身份都返回空角色数组。

设计后果：

1. 当前数据层支持的资源包只能由 `video`/`singleImage`/`manga`/`audio`/`other` 组成（角色 `main`/`cover`/`gallery`/`alternateVideo`/`audioTrack`/`subtitle`/`attachment`）。
2. MASTER-PLAN §10 Round 25A 才扩展“视频＋图片、游戏＋视频、书籍＋插图/音频”等组合。**第23阶段首页资源包预览不得承诺游戏或图书类组合**，也不得为了贴合目标图的“夏日物语 · 资源包”示例而虚构组合。
3. “混合包”标签的判定必须基于真实成员身份异构（例如 `video` + `manga`），不是任何字段、不是虚构 `resourceType`。

### 18.2 推荐命中已自带可用性

`src/types/recommendation.ts:37` 的 `RecommendationHit.availability` 是 `AvailStatus`（`src/types/search.ts:13`：`available`/`missing`/`drive-offline`/`unknown`）。

设计后果：23A-13 与 23A-14 对推荐项和搜索结果项直接消费该字段显示离线/缺失状态，**不额外调用 `resolveResourcePath`**；逐资源探测只保留给“当前选中资源”与用户显式触发的动作，避免首页批量 IPC。

### 18.3 规范身份数量的交叉印证

`electron/database/resource-identity.js:42-48`：`LEAF_IDENTITIES` 9 个可收藏叶子身份 + `CONTAINER_IDENTITIES` 2 个容器身份（`audioFolder`/`videoFolder`）= 11 项，与 `src/utils/searchQueryRoute.ts:33-36` 的 `ALLOWED_RESOURCE_TYPES` 实测 11 项一致；该常量注释写“10 个规范身份”属注释偏差（附录 B B-7），本设计按 11 项执行且不修改该文件。

### 18.4 最近浏览的第二来源与兜底

`src/pages/RecentView.vue`（363 行）与首页旧链一样只读 7 个硬编码 pageId，且其 normalize 未做 `visitedSessions` 兜底；活动写入方是 `src/utils/ResourceActionHandlers.ts` 各 handler 的 `visitedSessions` 追加与 `GenericResourceView.vue` 的两处 `recordActivity*` 调用（`activityQuery` 目前零生产消费者）。

设计后果：23A-05 以 `activityQuery` 为定序权威、`visitedSessions` 为兜底（附录 B B-1）；`RecentView.vue` 的对齐不属于 Round 23A 白名单，若需要统一必须另立小阶段（候选归属 Round 23E 或独立卫生批次），不得顺手改写。

---

## 19. ACCEPT-045 五项阻断的修订对照

| 阻断 | 原始根因（ACCEPT-045） | v2 修订后的处置 | 涉及章节 |
|---|---|---|---|
| A 页头迁移会产生双页头 | 原 23E-04 允许六类页面新增 `AppPageHeader` 却禁止改 `App.vue`，而这些路由 `currentViewOwnsHeader=false` 仍会渲染全局旧页头；同时 §5.7 与 X-2 三处门禁互相冲突 | 拆成四个原子迁移小阶段（23E-04 调试与消息 / 23E-05 用户中心 / 23E-06 帮助与更新记录 / 23E-07 集合）+ 独立最后的 23E-08 退役；每个迁移阶段在**同一 diff** 内改页面页头与 `App.vue` 的 `currentViewOwnsHeader` 对应名单项，并新增 H-1～H-8 规则、逐路由所有者表、页头唯一性断言与 §14.3.1 逐路由检查矩阵；X-2/X-2a/X-3 与 §5.7 同步授权与收窄 | §4、§5.0、§5.5、§5.5.1、§5.7、§12、§14.3.1 |
| B 23B-01 与 App.vue 硬门禁冲突 | 原 23B-01 白名单含 `src/App.vue`，X-2 却宣称只有 23A-15/16/17 与旧 23E-05 可改 App.vue | 采用**方案一（唯一方案）**：把宿主抽取前置到 23A-16/23A-17（含目标分类遮罩、共享对话框、`buildBatchImportTargetPages`、焦点治理与 phase watcher），Round 23B 全程冻结 App.vue；新增 §5.2.1 说明真实现状与前置要求，新增 X-2a 门禁，§5.7 与 CURRENT-STATE 同步 | §5.2、§5.2.1、§5.7、§12、§15.1 |
| C Add/Query 共用同一 envelope | 原 23A-04 只给出查询数组结构，会把 `activityAdd` 错误声明成数组返回 | 重写 23A-04 为「活动记录添加与查询类型声明分别补齐」：§5.1.4.1 按真实实现分别定义两个 envelope（Add 的 `data:{id, skipped?}` 与去重空 `id` 特例、Query 的 `data: ResourceActivity[]`），复用 `src/types/resourceActivity.ts` 既有类型且不在 `global.d.ts` 重复造字段；§5.1.4.2 划分 preload / 仓储 / TypeScript / 源码门禁四层测试职责 | §2.3（事实 13/14）、§4、§5.1.4 |
| D “继续播放”与实际能力不符、继续阅读数据入口未定 | 标题仍写“继续播放”，且只说筛选 novel 进度，未定义 novel 全量来源 | 标题改为「第23阶段｜首页继续阅读与最近播放入口」；新增 §5.1.6.1（CR-1～CR-10：一次 `sqliteGetPageData('novels')` 全量加载、字段形状兼容、有效/非法值定义、三级稳定排序、默认 6 项上限、加载/空/错误与真实重试、请求代次与卸载不回写、禁止访问真实 SaveData）与 §5.1.6.2（RP-1～RP-5：只用 `action='play'` 活动、禁止进度条/百分比/时间点/“继续观看”、点击只选择、续播延后第25阶段）、§5.1.6.3 定向测试 | §2.4、§4、§5.1.6、§10、§13.3、§15.1 |
| E 资源包按“所有可见页面”查询 | `resolveGroupPagePolicyTx` 要求页面允许类型含 `video`（系统种子中只有 `videos` 满足），盲调会得到 `RESOURCE_TYPE_MISMATCH` | 新增 §8.5：group-capable pageId 唯一算法（`categoryList()` → 排除隐藏与非法 ID → `[]`=unlimited 视为允许 → 规范化后判断含 `video`）。**该项的“查询前取前 K 个页面”遗留问题已由 ACCEPT-046 修订轮删除，见 §20** | §2.3（事实 11/12/15）、§2.4、§5.1.8、§8.5、§10、§11、§15.1、附录 B |

---

## 20. ACCEPT-046 唯一阻断的修订对照

| 项 | 内容 |
|---|---|
| 阻断编号 | ACCEPT-046 P1 |
| 原始根因 | 旧 §8.5.2 第 5 步在发起 `mediaGroupList` 之前按 `sortOrder`/`id` 排序并**只取前 K 个页面（默认 K=3）**，第 7 步才对这个局部结果按 `updatedAt` 排序取卡片。限制的是**分类位置**而非 IPC 并发，因此会确定性漏数：前三个候选页面为空而第 4 个候选页面有资源包时首页仍显示空状态；第 4 个页面持有全局最新资源包时也无法进入结果 |
| 修订一（删除截断） | 新 §8.5.2 第 5 步明确：候选集合 = 第 2～4 步全部通过筛选的 pageId，**一个都不丢**；`sortOrder`/`id` 排序只用于确定调度与日志顺序，**不得用于截断**；禁止按分类位置、`sortOrder` 或系统/自定义身份提前丢弃候选页面；K 规则整体删除且**不替换为另一个固定数字** |
| 修订二（有限并发全量查询） | 新增常量 `HOME_PACKAGE_QUERY_CONCURRENCY`（默认 3，worker 池/信号量实现，**禁止无界 `Promise.all`**）、`HOME_PACKAGE_PAGE_LIMIT`（默认 2，且必须 ≥ `HOME_PACKAGE_DISPLAY_COUNT`、落在 IPC 校验 1～200 内）、`HOME_PACKAGE_DISPLAY_COUNT`（默认 2）；对每个候选 pageId 恰查询一次并显式传 `limit`/`offset: 0`；首页预览只取首批，不做无界翻页 |
| 修订三（全局稳定合并） | 顺序固定为“按 `group.id` 去重 → 全局 `updatedAt DESC`、并列时 `group.id ASC` → 截取 `HOME_PACKAGE_DISPLAY_COUNT`”；查询前与全局排序前一律不得截断；并给出“每页首批 L ≥ N 条即可求全局前 N”的正确性证明及其三个前提（同序、L ≥ N、全部候选页面都查询） |
| 修订四（失败与重试） | 单页失败只记入 `failedPageIds` 且不清空成功结果；存在成功页时进入 `partial` 状态并保留“部分加载失败、结果可能不完整”的可见/可访问信息，禁止冒充完整全局结果；全部失败进入整体错误态可重试；重试语义**选定只重试失败页**并定义幂等与旧代次作废（若改为全量重试必须改写该行，不得两种语义并存）；`categoryList` 失败时 `mediaGroupList` 0 次；`RESOURCE_TYPE_MISMATCH` 仍视为调用方筛选错误与测试失败；请求代次与卸载不回写规则保留 |
| 修订五（测试矩阵） | §8.5.3 拆为 A 组（页面筛选 7 项，保持 ACCEPT-045 已关闭行为）与 B 组（全局候选查询与稳定排序 14 项）：第 4 页唯一有组必须展示、第 4 页最新组必须排第一、并发峰值 ≤ 常量、每 pageId 恰一次、部分失败保留成功结果、失败页重试幂等与旧代次作废、`updatedAt` 并列按 `group.id ASC`、截断时机在全局排序之后、非 group-capable/隐藏/非法页面 0 次调用、正常数据 `RESOURCE_TYPE_MISMATCH` 0 次，另加不变式与卸载代次断言 |
| 同步章节 | §2.3（新增事实 15）、§2.4（缺口行）、§5.1.8（行为验收与定向测试）、§8.5／§8.5.1／§8.5.2／§8.5.3（整节重写）、§10（数据来源行）、§11（事件流行）、§15.1（新增三条风险、原盲调风险行保留）、§19（阻断 E 行加指向）、附录 B-10（验证方式）、实施报告与 `CURRENT-STATE.md` |
| 未被推翻的既有结论 | ACCEPT-045 的 A～D 四项（页头原子迁移四阶段 + 独立退役、Round 23B 冻结 App.vue 与 X-2/X-2a、`activityAdd`/`activityQuery` 分别定义 envelope、继续阅读与最近播放）以及 E 的页面能力筛选部分全部保持不变，本轮只删除“查询前截断候选页面”这一处 |

---

## 附录 A：与 PLAN-041 的差异对照

| PLAN-041 内容 | v2 处置 |
|---|---|
| §12.2 首页系列 H1～H5（5 批） | 拆为 23A-01～23A-14（14 批，含类型声明与可用性两个细分批） |
| §12.2 H2 “标题由首页自渲染” | 更正：标题所有者是 `HomeWorkspaceShell`；搜索阶段不碰标题（§6） |
| §12.2 H4 先右栏内容、H5 后选中收口 | 顺序反转：先 23A-10 选中与开关契约，再 23A-11～13 内容分批（§9） |
| §4.1/§4.2 `useRecommendations({context:{kind:'detail'}})` | 更正为 `{kind:'resource', resourceType, resourceId, pageId}`（真实类型定义只有 resource/folder/mediaGroup/home） |
| §3.2 “右栏内容区组装 DetailPanel” | 更正：`DetailPanel` 是 fixed 全屏模态 + 800px + 写库回调，首页右栏改用薄组装组件，`DetailPanel` 零修改（§9.3） |
| §12.5 T1/T2/T3 收尾系列排在 GRV 之后 | 顺序恢复：批量导入（23B）与分类中心（23C）在资源页（23D）之前；搜索收藏（23E）在其后 |
| §13 映射表未含 Round 23F 独立小阶段 | 新增 23F-01 与完整验收矩阵（§14） |
| §12 未定义类型胶囊模型 | 新增可验证胶囊模型与往返校验门禁（§8） |
| §4.2 第 4 条“搜索沿用既有搜索路由”（无契约细节） | 新增 9 条搜索路由契约与边界用例表（§7） |
| §4.1 “最近浏览沿用现有 loadAllResources 的 lastAccessed 语义” | 更正为以 `activityQuery` 定序 + 既有页数据水合的最小只读组合层（§10） |
| 未区分继续阅读与继续播放的真实能力 | 明确 novel 有权威进度、媒体无持久化位置，续播延后第25阶段（§10） |
| 未定义 App/GRV 门禁的复核方式 | 新增 X-1～X-6，含 `git diff` 复核判定（§12） |

## 附录 B：实施前必须验证的数据能力（各阶段第一步）

| # | 待验证事项 | 验证方式 | 若不成立的处置 |
|---|---|---|---|
| B-1 | `activityQuery` 在真实库中返回足够的跨页最近记录（含 software/single-image/other） | 真实 Electron 调用并记录返回条数与 pageId 分布 | 回退为 `visitedSessions` 全页扫描（覆盖 10 页），并在报告说明 |
| B-2 | `sqliteGetPageData` 单页返回规模与耗时 | 真实测量 | 若不可接受，另立最小只读聚合 IPC 小阶段 |
| B-3 | novel `readProgress`/`currentPage` 在真实库中确有非零值 | 真实读取 | 无数据时“继续阅读”显示空状态，不隐藏分区 |
| B-4 | `mediaGroupList` 在各页的真实分布与成员异构比例 | 真实调用 | 无资源包时该区域整体不渲染 |
| B-5 | `categoryResourceCounts` 覆盖系统与自定义分类 | 真实调用 | 计数缺失显示稳定占位 |
| B-6 | 选中资源的 `parentFolderId` 与 `folderAncestors` 能组成可读路径 | 真实调用 | 只显示直接父文件夹名 |
| B-7 | `searchQueryRoute.ts` 的规范身份集合仍为实测 11 项（其注释写 10 项） | 读取源码并跑往返校验 | 以实际集合为准；注释更正属独立卫生小阶段 |
| B-8 | `public/preload.js` 是否可能在打包环境被真实加载 | 检查打包产物与 `resolve-preload-path` 结果 | 若可能被加载，另立 preload 对齐小阶段 |
| B-9 | 受信图标注册表是否需要新增溢出菜单图标 | 检查 `IconKey` 与设计需求 | 沿用 `chevron-down`；如需三点图标另立小阶段 |
| B-10 | `categoryList()` 在真实库中返回的 `allowedResourceTypes`（系统十项与自定义项）与 §8.5.2 推导结果一致；**group-capable 候选页面的真实数量**（可能多于 3 个自定义分类）与每页首批 `limit` 是否足以覆盖展示数量 | 真实 Electron 调用并打印每个分类的 id/kind/isHidden/sortOrder/allowedResourceTypes 与推导结论，再打印候选页面总数、实际 `mediaGroupList` 调用次数（应等于候选总数）与并发峰值 | 若候选页面数量很大导致首屏 IPC 过多，**不得**恢复查询前截断；应先评估提高并发上限或新增最小只读聚合 IPC，并另立小阶段经 Codex 验收；若真实库中无任何 group-capable 分类，则分区显示稳定空状态 |
| B-11 | 六类待迁移页面的路由名与父子结构与 `src/router/index.ts` 实测一致（`users` 三子路由；`users-default` 仅 redirect） | 实施前重新读取路由文件并核对 §5.5.1 名单 | 名单不一致时先修订本设计再实施，不得在实施中临时加名单项 |
| B-12 | `sqliteGetPageData('novels')` 在真实库中返回的 `readProgress`/`currentPage` 形状（`{value:n}` 或裸值）与 CR-2 假设一致 | 真实调用并打印前若干行字段形状 | 形状不同时沿用 `BaseResources.extractPrimitiveValue` 既有解包，不新造逻辑 |

---

（v2 设计结束。等待 Codex 独立验收；验收通过前不得开始任何第23阶段 UI 实施。）
