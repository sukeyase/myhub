# 第23阶段｜核心桌面 UI 实施顺序与首页职责边界设计修订 实施报告

- 日期：2026-08-20
- 设计编号：PLAN-041-v2
- 性质：**只读分析与设计文档任务**。未实施任何生产代码、测试代码、UI、样式或配置修改。
- 状态：**已完成并停止，等待 Codex 独立验收。** 不自行宣称通过；v2 通过验收前不得开始任何第23阶段 UI 实施。

---

## 1. 本轮阅读与检查的文件

### 1.1 必读文档（全文阅读）

| 文件 | 行数 | 用途 |
|---|---:|---|
| `deepseek-tasks/MASTER-PLAN.md` | 427 | 阶段与 Round 边界权威（§4 固定 UI 方向、§8 Round 23A～23F、§15 验收模板） |
| `deepseek-tasks/CURRENT-STATE.md` | 1270（更新前） | 当前定位、阻断、最新工程证据 |
| `deepseek-tasks/results/23-core-interface-information-architecture-design-v2.md` | 372 | PLAN-035-v2 壳层与 preload 契约边界 |
| `deepseek-tasks/results/23-core-home-information-architecture-design.md` | 359 | PLAN-041 原设计（本轮修订对象；文件保留未改） |
| `deepseek-tasks/results/23-core-home-information-architecture-codex-acceptance.md` | 34 | ACCEPT-041 记录（保留未改） |
| `deepseek-tasks/assets/visual-baselines/d-home-target-v1-text-spec.md` | 626 | **第1～28 节全文阅读**（含第20～28 节逐区坐标、阅读顺序、玻璃层叠、逐段构图、封面裁切、动效、四档响应式、自检清单），作为 D 首页图片的完整文字替代基准 |
| `deepseek-tasks/results/22-late-and-23-luna-codex-reacceptance.md` | 35 | ACCEPT-043 不通过结论与唯一阻断 |

### 1.2 真实生产代码检查（只读）

| 文件 | 行数 | 本轮确认的关键事实 |
|---|---:|---|
| `src/pages/HomeView.vue` | 607 | 只用 `HomeWorkspaceShell` 的 `#main`；推荐区 `{kind:'home'}` limit 6；批量导入卡经 `window.dispatchEvent('home-open-batch-import')`；最近浏览来自 `loadAllResources`（第 182～207 行）硬编码 7 个 pageId 的 `sqliteGetPageData` 全表拉取 + 前端 `lastAccessed` 排序，且第 184 行存在生产侧 `(window as any).electronAPI`；无搜索、无类型胶囊；不再引用 `AppPageHeader` |
| `src/components/home/HomeWorkspaceShell.vue` | 108 | 第 24～30 行在 `#header` 渲染 `AppPageHeader`（**标题所有者**）；`left-open` 恒 false 无 `#left`；`#right` 接 `ResourceContextPanel` 并预留 `#right-content`；右栏开关单向透传 |
| `src/components/ui-shell/AdaptiveWorkspaceShell.vue` | 171 | 断点 `max-width:800px`→compact、`1100px`→tablet；`rightOverlay = mode !== 'desktop'`；ESC 与遮罩都走 `closeOverlays()` → `emit('update:rightOpen', false)`；无 `#left` 插槽时左 toggle 有 `$slots.left` 守卫 |
| `src/components/library-shell/ResourceContextPanel.vue` | 32 | title/ariaLabel + header/actions/默认/footer 插槽；已被首页真实使用 |
| `src/components/library-shell/ResourceCollectionGrid.vue` | 89 | items/viewMode/state/itemKey + toolbar/loading/error/empty/item 插槽 + `retry`；仅 `index.ts` 导出，零页面引用 |
| `src/components/library-shell/ResourcePackageCardShell.vue` | 63 | title/ariaLabel/expanded + cover/summary/actions/details 插槽 + `toggle`；零引用，契约未定 |
| `src/components/DetailPanel.vue` | 1326 | 根节点 `.detail-overlay` 固定全屏遮罩（第 2 行）+ `.detail-content` 800px / 90vh 内部滚动；10 个 props（含 `onUpdateResource`/`onToggleFavorite` 回调 prop、`type` validator 为 10 个展示型词表）；7 个 emits；唯一命名插槽 `#extra`；自身不调 IPC，但 `action` 事件在 GRV 中连到 launch/terminate/remove/folder 等危险 handler，`onUpdateResource` 连到整页 `saveData` |
| `src/components/recommendation/RecommendationSection.vue` | 216 | 纯展示（7 props / 5 emits），请求由 `useRecommendations` 发出；`.rec-grid` 6 列，窄栏需外层覆写 |
| `src/composables/useWorkspacePanels.ts` | 41 | 纯状态；持久化留调用方；无 ESC/遮罩职责 |
| `src/composables/useDetailPanelState.ts` | 97 | 先选后开 + `onOpened`；先关后清；`dispose` 幂等；**无 generation** |
| `src/composables/useFavorites.ts` | 285 | 只提供收藏**资源**（`favoritesList({pageIds})` + 水合 + 广播）；**无文件夹/资源组/资源包收藏** |
| `src/composables/useNavigation.ts` | 200 | `navigateTo(viewId)` 只 `router.push({name:viewId})`，无 query，失败回退 home |
| `src/utils/searchQueryRoute.ts` | 261 | `buildSearchLocation` 全空不产出 query；keyword trim + `0<len<=128`；`ALLOWED_RESOURCE_TYPES` 实测 11 项（注释写 10 项） |
| `src/utils/PageConfigManager.ts` | 195 | 页面配置来自 `configs/pages/*.json`（经 `PageConfigLoader` + `readJsonFile` IPC），`resourceTypes[0]` 推导主类型 |

### 1.3 与资源组、文件夹、最近访问、继续阅读/播放、分类导航有关的真实入口（本轮新查证）

| 能力 | 真实入口（实测） |
|---|---|
| 活动记录（最近浏览） | `electron/preload.js:128-129` `activityAdd`/`activityQuery` → `electron/main.js:452/463` → `electron/database/resource-activity.js:210/277`；`queryActivities({limit,resourceId,resourceType,pageId})` 返回 `{id,resourceId,resourceType,pageId,action,occurredAt}` 按 `occurredAt DESC`；合法 action `view|open|play|read`；写入方 `src/services/ResourceActivityService.recordActivityFromParts` |
| 最近访问派生字段 | 各资源类 `visitedSessions`（saveable）；`lastPlayed/lastViewed/lastWatched/lastVisited` 是其 getter（`configs/resources/game.ts:124-127` 等） |
| 继续阅读 | `configs/resources/novel.ts:81/87` `readProgress`/`currentPage`；权威写入 `electron/database/reading-state-repository.js`（仅 novel，8 键 CAS，经 `electron/ipc/text-handlers.js`） |
| 继续播放 | **无持久化位置**：`types/video.ts:22` `watchProgress` 只被 `utils/VideoManager.ts` 读写；漫画/音频/EPUB/PDF 无位置字段 |
| 资源组/资源包 | `mediaGroupList`/`mediaGroupGet`/`mediaGroupGetByResource`（`electron/preload.js:362-376`）；`MediaGroupData` 已建模；无 `groupType` 字段，“混合”靠成员身份异构 |
| 文件夹 | `folderGet`/`folderList`/`folderChildren`/`folderTreeChildren`/`folderAncestors` 等 24 个 API；资源侧归属字段是 `parentFolderId`（`ResourcesDataBase.ts:152`） |
| 分类导航 | `categoryList`/`categoryResourceCounts`（`electron/preload.js:341-354`）+ `src/utils/categoryRoute.ts:49` `buildCategoryLocation`；系统分类 ID = 10 个 pageId |
| 可用性/缺盘 | `resolveResourcePath`（`electron/preload.js:291`）→ `StorageResolutionStatus` 九态（`types/storageBinding.ts:36-45`）；前端 `services/ResourceAvailabilityService.resolveResourceAvailability`；**无批量查询** |
| 推荐 | `useRecommendations({context,limit})` → `recommendQuery`；context 合法值只有 `resource/folder/mediaGroup/home`（`types/recommendation.ts:56-60`）；内部 `operationId` 门禁 |
| 搜索执行 | `SearchView.vue:299/318/322` 监听 `$route.query` → `parseSearchQuery` → `applyConditions` → `useGlobalSearch` → `searchQuery` IPC |
| 页面配置与类型词表 | `configs/pages/{singleImagePage,websitePage,ImagePage,softwarePage,GamePage,videoPage,animePage,novelPage,audioPage,otherPage}.json` + `pageOrder.json`（10 页）；归一映射 `utils/mediaResourceIdentity.ts`、`utils/resourceReference.ts`、`utils/resourceTypeRegistry.ts`、`utils/favoriteStatus.ts` |
| 图标 | `src/utils/iconRegistry.ts` `IconKey` 联合类型无 `more`/`ellipsis`/`heart`；收藏用 `star-filled`/`star-outline` |
| 旧页头 | `src/App.vue:151` `content-header` + `currentViewOwnsHeader`（517～532 行）；仍服务 `debug`/`users*`/`messages`/`help`/`changelog`/`collections` |
| preload 分布 | `electron/utils/resolve-preload-path.js` 优先 `electron/preload.js`；`public/preload.js`（341 行）缺 `sqlite*` 与 `activity*` |

---

## 2. 发现的原设计问题与在 v2 中的关闭方式

| # | 原设计问题 | v2 关闭方式 | v2 章节 |
|---|---|---|---|
| 1 | 顺序与 MASTER-PLAN 冲突：PLAN-041 §12.5 顺序为 H→S→G→T，而 §13 又把 G（资源工作区）映射到 Round 23D、T1 到 23B、T2 到 23C，等于把 23D 排在 23B/23C 之前，同时声称“未改变顺序” | 顶层顺序强制为 23A→23B→23C→23D→23E→23F；映射总表逐行按 Round 排序；新增硬门禁 O-1（实施表顺序必须等于 Round 顺序）、O-2（Round 内顺序执行）、O-3（验收缺陷另立小阶段） | §3、§4 |
| 2 | 缺 Round 23F 独立小阶段 | 新增 23F-01「第23阶段｜核心桌面 UI 真实 Electron 整体验收」，覆盖首页、批量导入、分类中心、资源页、文件夹树、搜索、收藏、设置、空/错/加载/重试、无/少/大量数据、长名称与 Unicode、离线硬盘、窄窗口、左右栏开关与遮罩 ESC、核心操作真实可点击，共 28 条矩阵；明确禁止只看截图或静态 DOM；缺陷必须拆成新语义化小阶段且验收阶段 diff 只含文档 | §4、§5.6、§14 |
| 3 | 首页标题所有权写错（说“标题由首页自渲染”） | 以真实代码为准：所有者是 `HomeWorkspaceShell.vue` 的 `#header`；新增 T-1～T-6 规则（不建第二个 `AppPageHeader`、不迁移或复制标题状态、搜索阶段只负责搜索入口与中央布局、门禁测试断言页头实例数为 1、标题装饰归第24阶段） | §6 |
| 4 | 首页搜索契约缺失（PLAN-041 只写“沿用既有搜索路由”） | 明确禁止 `useNavigation.navigateTo('search')`（不能带 query 且失败回退 home），必须 `router.push(buildSearchLocation({keyword[,resourceTypes]}))`；给出 S-1～S-9 契约（trim、空白不导航不产生空 query、128 上限含代理对边界、不复制 SearchView/useGlobalSearch 执行链、首页不执行全局搜索、失败停留首页、重复导航忽略、Tag 递进仍由既有 Tag 路由契约负责）与 8 条边界用例 | §7 |
| 5 | 类型胶囊模型缺失，存在把“混合包”“更多”当资源类型的风险 | 定义 8 字段胶囊模型与 12 行映射表（依据实测 11 项规范身份与 10 个页面配置）；C-1～C-7 规则：“更多”只做溢出、不写过滤状态；“混合包”只映射真实资源组、`searchRouteAllowed=false`；组合语义映射到真实数组（视频=`video+videoFolder`、音频=`audio+audioFolder`、漫画=`manga`、图书=`novel`、图片=`singleImage`）；不新增虚构类型；映射集中单文件 + 源码门禁；以 `buildSearchLocation` 往返校验（不修改 `searchQueryRoute.ts`）；无资源时区域级空状态 + 清除过滤；并给出局部过滤与搜索路由过滤的六维职责对比 | §8 |
| 6 | 右栏依赖顺序错误（先内容后选中） | 顺序改为 23A-10 选中状态与开关契约 → 23A-11 基础详情 → 23A-12 文件夹与资源组成员 → 23A-13 推荐与异步隔离；R-1～R-7 规则覆盖唯一所有者、先选后开、先关后清、overlay/ESC/关闭按钮同一语义、代次与身份键门禁、卸载不回写、重复选择幂等 | §9.1、§9.2 |
| 7 | 未核实右栏可复用性；把 `DetailPanel` 当右栏内容 | 依据实测给出复用判定：可直接复用（`useDetailPanelState`/`useWorkspacePanels`/`AdaptiveWorkspaceShell`/`ResourceContextPanel`/`#right-content`/`RecommendationSection` 原样 + `useRecommendations`/`AppStateBlock`/`AppChip`/`favoriteService`/只读可用性/文件夹与组反查）；不可直接放入固定右栏（`DetailPanel` 根组件、其 `type` 词表、`onUpdateResource` 写库、`action` 危险动作、媒体组模态编辑器）；需要薄组装组件 `HomeResourceContextContent`；给出避免复制 GRV 业务处理器的 4 条方法与“右栏不启动、不自动播放、不真实删除、不写回 resolvedPath”的四项保证与验收方式 | §9.3 |
| 8 | 首页需求被合并、数据来源未查清、推荐上下文写成不存在的 `{kind:'detail'}` | 拆为最近浏览、继续阅读/播放、收藏资源、资源包预览、主要分类、可用性缺盘六个独立小阶段；新增首页数据来源表（10 行，逐项标注真实入口、是否水合、缺口与最小只读组合层、保持不变的生产服务、延后归属、归属小阶段）；推荐上下文更正为 `{kind:'resource', resourceType, resourceId, pageId}`；明确 `useFavorites` 只提供收藏资源 | §5.1、§10 |
| 9 | 阶段范围过大、标题用流水编号 | 全部对外标题语义化，另设非标题阶段 ID；每个小阶段给出目标、主要所有者、允许修改、禁止触碰、前置依赖、行为验收、定向测试、可见变化、是否需要真实 Electron；新增通用 B/G/P 三组基线约束；App 壳层与 GRV 分属不同批，搜索页/收藏页/旧页头退役分三批，最近浏览/收藏/资源包/继续阅读分四批，右栏详情/文件夹/资源组/推荐分三批 | §5、§12 |
| 10 | 未定义 App/GRV 同批门禁的复核方式 | 新增 X-1～X-6：授权改 `App.vue` 的只有 23A-15/16/17 与 23E-05，授权改 GRV 的只有 23D-01～05，两集合无交集；Round 23D 禁止触碰栏必须显式含 `App.vue`；以 `git diff` 复核，同批出现即判不通过 | §12 |

---

## 3. 新的完整语义化阶段顺序

### Round 23A：应用外壳与首页

1. 第23阶段｜首页工作区测试 electronAPI 类型逃逸修复（**已由 ACCEPT-044 通过**）
2. 第23阶段｜首页搜索入口与规范搜索路由接线
3. 第23阶段｜首页资源类型导航映射与溢出菜单
4. 第23阶段｜活动记录查询类型声明与契约测试补齐（新增零可见前置）
5. 第23阶段｜首页最近浏览横向陈列
6. 第23阶段｜首页继续阅读与继续播放入口
7. 第23阶段｜首页收藏资源陈列
8. 第23阶段｜首页资源包预览与真实数据接线
9. 第23阶段｜首页主要分类入口
10. 第23阶段｜首页资源选择状态与右栏开关接线
11. 第23阶段｜首页右栏基础资源详情
12. 第23阶段｜首页右栏文件夹与资源组成员
13. 第23阶段｜首页右栏相似推荐与异步状态隔离
14. 第23阶段｜首页资源可用性与缺盘状态呈现（新增）
15. 第23阶段｜App 壳层死筛选镜像与全局筛选事件桥清理
16. 第23阶段｜App 壳层导航区域组件化与应用标识收敛
17. 第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化

### Round 23B：独立批量导入工作流

18. 第23阶段｜批量导入入口统一与独立流程宿主
19. 第23阶段｜批量导入扫描冲突与资源分组流程
20. 第23阶段｜批量导入元数据 Tag 确认与结果摘要

### Round 23C：分类中心

21. 第23阶段｜分类中心统一收藏馆卡片
22. 第23阶段｜分类更多菜单与排序交互
23. 第23阶段｜自定义分类创建保存与零资源入口

### Round 23D：资源页与文件夹树（任一阶段禁改 App.vue）

24. 第23阶段｜资源页页头工具栏与筛选轨组件化
25. 第23阶段｜资源集合网格与列表组件化
26. 第23阶段｜资源页文件夹树多层嵌套与新窗口
27. 第23阶段｜资源页资源选择与共享右栏上下文
28. 第23阶段｜资源页对话框宿主与内置查看器宿主收敛

### Round 23E：搜索与收藏

29. 第23阶段｜搜索页面共享结构与递进条件交互
30. 第23阶段｜搜索结果文件夹与资源包折叠
31. 第23阶段｜收藏页面共享卡片与右栏接线
32. 第23阶段｜次要页面页头自渲染迁移（新增，退役前置）
33. 第23阶段｜全局旧页头安全退役（最后单独执行）

### Round 23F：整体验收

34. 第23阶段｜核心桌面 UI 真实 Electron 整体验收

---

## 4. 与 MASTER-PLAN Round 23A～23F 的映射

| MASTER-PLAN §8 Round | 要求 | v2 小阶段 |
|---|---|---|
| Round 23A 应用外壳与主页 | 三栏与遮罩/ESC、窄窗收起、首页最近浏览/继续阅读播放/收藏集合/主要分类/资源包预览、右栏选中上下文、先按 D 结构 | 23A-01～23A-17（首页 14 批 + 壳层 3 批） |
| Round 23B 独立批量导入工作流 | 多入口同一协调器、六步流程、返回/取消/重试/部分失败、不占右栏 | 23B-01～23B-03 |
| Round 23C 分类中心 | 系统与自定义统一卡片、进入分类主动作、零资源可进入、更多菜单与拖拽排序、新建对话框真实保存 | 23C-01～23C-03 |
| Round 23D 资源页与文件夹树 | 网格/列表、面包屑、多层文件夹树、Tag/排序/筛选、新窗口、卡片状态、右栏详情与资源组成员与推荐 | 23D-01～23D-05 |
| Round 23E 搜索与收藏 | 逐个追加/删除 Tag 并保留条件、分类标签深链一致、收藏页复用卡与右栏且重试真实、同包同夹折叠 | 23E-01～23E-05 |
| Round 23F 核心 UI 整体验收 | 真实 Electron 检查全部页面与状态，覆盖数据规模、长名称、Unicode、离线硬盘、窄窗口；禁止只看截图 | 23F-01 |

结论：v2 未改变 MASTER-PLAN 的阶段边界、Round 顺序或完成标准，因此 `MASTER-PLAN.md` 未修改。本轮也未发现 MASTER-PLAN 自身存在新的产品边界矛盾。

---

## 5. D 文本视觉基准的逐项回答（任务书补充要求 1～10）

1. **属于第23阶段的共享结构**：三栏架构与左右栏折叠（§2/§10.1/§15）、偏右内容轴（§20）、首屏阅读顺序的层级关系（§11/§21）、四级尺寸层级（§8/§9.2/§9.3/§10.6）、右栏纵向节奏八段（§24）、三档玻璃层级区分（§22）、封面裁切与失败回退（§25）、十类交互状态（§14）、四档响应式（§27）、装饰零交互（§6/§22.5）、动效强度上限（§26）。详见 v2 §13.1。
2. **留到第24阶段的细节**：A/B/D 角色立绘与服装变体、独立背景与花瓣蝴蝶结星光、标题装饰线与图标构图精修、精细玻璃参数与色值、三主题全页视觉验收与截图矩阵、收藏图标由星形改为心形一类的图标语言调整（受信注册表当前无 `heart`）。详见 v2 §13.2。
3. **各小阶段实现哪些区域**：v2 §13.3 给出 17 行对照（例：23A-05 覆盖 §8/§20/§23.4/§25/§27.4；23A-11 覆盖 §10.2/§10.3/§24 第 1～4 段/§25；23F-01 覆盖 §28 全部 15 条自检项）。
4. **不能进入生产实现的示例数据**：`星之彼端`、`夏日物语 · 资源包`、`混合包 · 12 个资源`、`查看全部 12 项资源`、示例 Tag `RPG`/`单人`、示例路径 `游戏 / RPG / 已通关`、示例成员计数 `1/5`、示例评分 `4.8`、`马剃天爱星` + `LV.18` + `642 GB / 1 TB`、示例元数据 `视频 · 1080P`/`漫画 · 第128话`；相对时间必须由真实时间计算。详见 v2 §13.4。
5. **四档窗口转译**：宽屏（≥1440px）三栏 + ≥3 列 + 跨行大卡 + 角色完整；中等（1101～1439px）先缩间距、角色缩小或淡出、2～3 列、右栏保持固定栏；平板式（801～1100px，`tablet`）右栏成覆盖层 + 左导航收起或仅图标 + 角色隐藏 + 胶囊横向滚动 + 1～2 列且资源包不与普通卡同尺寸；窄窗（≤800px，`compact`）辅助栏默认收起、单列、最近浏览横向滚动带、右栏覆盖式含遮罩 ESC 与明确关闭、无页面级横向滚动。详见 v2 §13.5。
6. **如何保证只有一个标题**：标题所有者固定为 `HomeWorkspaceShell` 的 `#header`；`HomeView` 禁止创建第二个 `AppPageHeader` 或页面级主标题；禁止镜像标题状态；门禁测试断言 `AppPageHeader` 实例数为 1 且源码不 import 它。详见 v2 §6。
7. **如何保证“更多”不成为资源类型**：胶囊模型中 `kind='overflow'`、`resourceTypes=[]`、`localFilterAllowed=false`、`searchRouteAllowed=false`；不参与过滤状态比较；门禁测试断言它不产生任何 query。详见 v2 §8.1/§8.3 C-1。
8. **如何保证“混合包”来自真实资源组**：`kind='mediaGroup'`、`resourceTypes=[]`、`searchRouteAllowed=false`；资源包数据只来自 `mediaGroupList`/`mediaGroupGetByResource`；“混合”判定来自成员规范身份异构而非任何字段或虚构 `resourceType`。详见 v2 §8.3 C-2 与 §10。
9. **四级尺寸层级如何形成**：资源包摘要大卡（跨行、宽主图 + 2 成员 + 整行“查看全部”）> 普通资源卡（封面约占 62%～68% + 名称 + 一行类型·格式 + 右下收藏与更多）> 紧凑最近项（小封面 + 三行文字，共享一条玻璃带）> 右栏推荐项（小方封面 + 名称 + 类型·平台 + 评分）；四者分属 23A-08 / 23A-07 / 23A-05 / 23A-13 四个不同小阶段，且每阶段验收标准都要求与相邻层级尺寸可区分。详见 v2 §13.1/§13.3。
10. **如何保证角色装饰不遮挡、不拦截、不承担业务交互**：D-1～D-6 规则（装饰层 `pointer-events:none` + `aria-hidden` + 无监听、`z-index` 低于内容与焦点环、不入 Tab 序列、空间不足第一个隐藏、与桌宠完全隔离且首页不 import 任何 `pet` 模块、第23阶段只预留槽位）。详见 v2 §13.6。

---

## 6. 依据真实代码确认的内容

1. 首页标题已由 `HomeWorkspaceShell` 渲染（`HomeWorkspaceShell.vue:24-30`），`HomeView` 不再引用 `AppPageHeader`。
2. `useNavigation.navigateTo` 只接页面名且失败回退 home（`useNavigation.ts:100-120`），无法承载关键词。
3. `buildSearchLocation` 的 trim、128 上限、空条件不产出 query、`resourceTypes` 白名单过滤（`searchQueryRoute.ts:208-252`）。
4. 规范身份集合实测 11 项（`searchQueryRoute.ts:33-36`），与 pageConfig 的 PascalCase `resourceTypes` 是两套词表，经 `mediaResourceIdentity.ts`/`resourceReference.ts` 归一；`videoFolder → anime-series`、`audioFolder → audio`。
5. `SearchView` 由 `$route.query` 监听驱动执行（`SearchView.vue:299/318/322`），首页只需构造路由。
6. `AdaptiveWorkspaceShell` 的 800/1100 断点、`rightOverlay`、ESC 与遮罩统一 emit（第 47～78、137～143 行）。
7. `useDetailPanelState` 的先选后开/先关后清/`onOpened`/`dispose`，且**不含 generation**，异步隔离必须由消费方自建。
8. `DetailPanel` 是自含全屏模态且带写库回调与危险 `action`，不适合原样放入固定右栏；`RecommendationSection` 是纯展示可原样复用。
9. `useRecommendations` 的 context 合法值与 `operationId` 门禁（`types/recommendation.ts:56-60`、`useRecommendations.ts:90-160`）。
10. `useFavorites` 只提供收藏资源，容器不可收藏；无文件夹/资源组收藏数据源。
11. `activityQuery` 是真实跨页最近记录查询，但只返回引用行；`global.d.ts` 未声明它（落入索引签名）。
12. novel 有权威阅读进度；视频 `watchProgress` 是旧链路死字段；漫画/音频/EPUB/PDF 无位置字段。
13. 资源归属文件夹字段是 `parentFolderId`，配合 `folderGet`/`folderAncestors` 可组路径。
14. 分类真实入口 `categoryList`/`categoryResourceCounts` + `buildCategoryLocation`，系统分类 ID = pageId。
15. 可用性只有逐资源 `resolveResourcePath`，九态定义在 `types/storageBinding.ts`。
16. 受信图标注册表无 `more`/`ellipsis`/`heart`；收藏用星形图标。
17. `App.vue:151` 旧页头仍服务 `debug`/`users*`/`messages`/`help`/`changelog`/`collections` 六类页面（`currentViewOwnsHeader` 517～532 行）。
18. `resolve-preload-path.js` 优先 `electron/preload.js`；`public/preload.js` 缺 `sqlite*` 与 `activity*`。
19. `src/tests/home-workspace-shell.spec.ts` 现况：第 43 行 `vi.unstubAllGlobals()`、第 56 行 `vi.stubGlobal('electronAPI', api)`，全文唯一 `as any` 字样出现在第 17 行的说明性注释里（非代码逃逸）。
20. 关键文件精确行数（按内容行）：`App.vue` 1974、`GenericResourceView.vue` 5713、`HomeView.vue` 607、`HomeWorkspaceShell.vue` 108、`DetailPanel.vue` 1326、`RecommendationSection.vue` 216、`SearchView.vue` 715、`FavoritesView.vue` 387、`CategoryCenterView.vue` 384、`RecentView.vue` 363。

---

## 6.1 末尾复核新增的四条实测事实（已写入 v2 §18）

1. **资源包成员身份白名单**：`electron/database/media-group-repository.js:352` `MEMBER_IDENTITIES = {video, singleImage, manga, audio, other}`，且 `mediaResourceIdentity.getCompatibleRolesForAddMember` 对 `games`/`software`/`novel`/`website` 与容器返回空角色 → 当前数据层不支持“游戏+视频”“图书+附件”类资源包（属 MASTER-PLAN Round 25A），故 23A-08 不得承诺该类组合，“混合包”只按真实成员身份异构判定。
2. **推荐命中自带可用性**：`types/recommendation.ts:37` `RecommendationHit.availability: AvailStatus`（`available/missing/drive-offline/unknown`）→ 23A-13/23A-14 直接消费该字段，不为推荐项额外探测 `resolveResourcePath`。
3. **规范身份 11 项交叉印证**：`electron/database/resource-identity.js:42-48` 9 个叶子 + 2 个容器 = 11，与 `searchQueryRoute.ts` 实测集合一致（其注释“10 个”为偏差，登记为 B-7，本轮不改）。
4. **最近浏览兜底与 RecentView 边界**：`activityQuery` 目前零生产消费者，写入方为 `ResourceActionHandlers` 的 `visitedSessions` 追加与 GRV 两处 `recordActivity*`；`RecentView.vue` 同样硬编码 7 页且无 `visitedSessions` 兜底 → 23A-05 以活动表定序、`visitedSessions` 兜底，`RecentView.vue` 不在 Round 23A 白名单内，需另立小阶段。

---

## 7. 仍需在实施前验证的数据能力

见 v2 附录 B（B-1～B-9）。摘要：`activityQuery` 在真实库中的跨页覆盖与条数；`sqliteGetPageData` 单页规模与耗时；novel 真实进度是否存在非零值；`mediaGroupList` 在各页的分布与成员异构比例；`categoryResourceCounts` 是否覆盖自定义分类；`parentFolderId` + `folderAncestors` 能否组成可读路径；`searchQueryRoute` 注释与实际集合的 10/11 项偏差；`public/preload.js` 是否可能在打包环境被真实加载；是否需要为溢出菜单新增受信图标。以上任何一项不成立时的回退处置都已在附录 B 写明，均不允许创造假接口。

---

## 7.1 任务书要求逐条对照（自审表，供 Codex 逐项核对）

| 任务书要求 | 交付位置 | 状态 |
|---|---|---|
| 二·必须完整阅读 7 份文档 | 报告 §1.1（含 D 文本基准第1～28 节全文） | 已完成 |
| 二·必须检查 14 个真实代码文件 + 资源组/文件夹/最近访问/继续阅读播放/分类真实入口 | 报告 §1.2、§1.3；设计 §2 | 已完成 |
| 四（一）恢复 MASTER-PLAN 阶段顺序，且实施表不得倒序 | 设计 §3（门禁 O-1～O-3）、§4 映射总表 | 已闭环 |
| 四（二）补齐 Round 23F 独立小阶段 + 13 类覆盖面 + 修复另立阶段 | 设计 §4（23F-01）、§5.6、§14（28 条矩阵，含设置、空错加载重试、数据规模、长名称 Unicode、离线硬盘、窄窗口、左右栏遮罩 ESC、核心操作真实可点击、禁止只看截图） | 已闭环 |
| 四（三）纠正首页标题所有权 | 设计 §6（T-1～T-6） | 已闭环 |
| 四（四）明确首页搜索路由契约（9 项要求） | 设计 §7（S-1～S-9 + 边界用例表） | 已闭环 |
| 四（五）明确类型导航映射（8 项要求） | 设计 §8（模型 + 12 行映射 + C-1～C-7 + 职责对比） | 已闭环 |
| 四（六）调整右栏依赖顺序（选中优先 + 分四批 + 复用判定 + 三不保证） | 设计 §9.1～§9.3 | 已闭环 |
| 四（七）补齐首页需求（五项独立阶段 + 八类数据来源查清 + 禁止假数据） | 设计 §5.1.5～§5.1.9、§5.1.14、§10（10 行来源表 + §10.1 活动写入决策） | 已闭环 |
| 四（八）缩小每个阶段（语义化标题、唯一目标、白名单、禁止触碰、依赖、定向测试、独立回退与验收、三条“不得合批”） | 设计 §4、§5.0（B/G/I/P 四基线）、§5.1～§5.6 各阶段表、§5.7 逐阶段禁止触碰清单、§12 | 已闭环 |
| 五·必须包含的语义化阶段方向（23A 十三项、23B 三项、23C 三项、23D 五类、23E 四项、23F 一项） | 设计 §4（34 个小阶段，含依据真实代码新增的 23A-04、23A-14、23E-04 三个细分阶段） | 已覆盖并细化 |
| 六·九张必需表格 | ①设计 §2 ②设计 §4 ③设计 §5.1～§5.7 ④设计 §10 ⑤设计 §11 ⑥设计 §12 ⑦设计 §13 ⑧设计 §14 ⑨设计 §15 | 全部具备 |
| 七·文件修改范围（只允许三份文档，禁止覆盖历史文件） | 报告 §8（含历史文件 mtime 证据） | 遵守 |
| 八·CURRENT-STATE 七项更新要求 | `CURRENT-STATE.md` §1（定位、状态、下一里程碑）、§3（视觉基准注记）、§4 本轮证据段 | 全部写入 |
| 九·绝对安全约束 | 报告 §9（14 项）与 §10 | 全部通过 |
| 十·十二项验证要求 | 报告 §9 逐行；设计 §17 清单 | 全部执行并记录 |
| 十一·最终报告十二项内容 | 报告 §1～§13 | 全部具备 |
| 补充·D 文本基准十项逐条说明 | 报告 §5（1～10 项）；设计 §13.1～§13.6 | 全部回答 |
| 补充·禁止修改视觉基准文档 | 报告 §8（`d-home-target-v1-text-spec.md` mtime 2026-08-20T11:19:57Z，早于本轮写入） | 遵守 |
| **ACCEPT-045 阻断 A**（页头迁移原子切换 + 拆分小阶段 + 同步五处文档） | 设计 §4、§5.0、§5.5、§5.5.1、§5.7、§12、§14.3.1；本报告 §A2.1 | 已修订（等待复验） |
| **ACCEPT-045 阻断 B**（23B-01 与 App.vue 门禁冲突二选一） | 设计 §5.2、§5.2.1、§5.7、§12（X-2/X-2a）、§15.1；本报告 §A2.2 | 已修订（采用方案一） |
| **ACCEPT-045 阻断 C**（Add/Query 分别定义 + 测试职责） | 设计 §2.3（事实 13/14）、§4、§5.1.4／5.1.4.1／5.1.4.2；本报告 §A2.3 | 已修订 |
| **ACCEPT-045 阻断 D**（继续播放 → 最近播放 + 继续阅读数据入口） | 设计 §2.4、§4、§5.1.6／5.1.6.1／5.1.6.2／5.1.6.3、§10、§13.3、§15.1；本报告 §A2.4 | 已修订 |
| **ACCEPT-045 阻断 E**（group-capable pageId 算法 + 十场景） | 设计 §2.3（事实 11/12）、§2.4、§5.1.8、§8.5、§10、§11、§15.1、附录 B-10；本报告 §A2.5 | 已修订 |
| **ACCEPT-045 全篇一致性十项复核** | 本报告 §A4 | 全部执行并记录 |

---

## 8. 实际修改文件（仅三份文档）

| 文件 | 操作（行数为准） | 说明 |
|---|---|---|
| `deepseek-tasks/results/23-core-home-information-architecture-design-v2.md` | 新增（1020 行） | 本轮唯一新增设计文档；字节数随本轮末尾自审修订变动，最终实测值由验收方以文件系统为准 |
| `deepseek-tasks/CURRENT-STATE.md` | 更新（1292 行） | 仅改 §1 定位与状态、§3 视觉基准注记、§4 新增本轮证据段；未删除任何历史条目 |
| `deepseek-tasks/results/23-core-home-information-architecture-design-v2-report.md` | 新增（294 行） | 本轮实施报告（含 §7.1 任务书逐条对照自审表） |

未覆盖、未删除的历史文件（mtime 保持本轮之前）：`23-core-home-information-architecture-design.md`（2026-08-18T17:56:12Z）、`23-core-home-information-architecture-codex-acceptance.md`（2026-08-18T18:47:31Z）、`22-late-and-23-luna-codex-reacceptance.md`（2026-08-20T11:06:38Z）、`MASTER-PLAN.md`（2026-08-17T17:54:52Z）、`d-home-target-v1-text-spec.md`（2026-08-20T11:19:57Z）。

---

## 9. 安全检查结果（真实命令输出）

| # | 检查 | 结果 |
|---|---|---|
| 1 | `git status --short` | 695 条，与本轮开始时一致；`deepseek-tasks/` 为整目录 untracked（`?? deepseek-tasks/`） |
| 2 | `git diff --stat` | `247 files changed, 13929 insertions(+), 22347 deletions(-)`，与本轮开始前逐字一致（既有未提交修改全部保留，本轮零新增 tracked 变更） |
| 3 | `git diff --check` | exit 0（仅既有 LF/CRLF 警告） |
| 4 | 本轮改动面只含允许的三份文档 | 成立。说明：`deepseek-tasks/` 整目录为 untracked，因此三份文档**不会出现在 `git diff` 中**；改动面以文件清单 + mtime 核对（§8）与 `git diff --stat` 前后完全一致来证明，而不是靠 diff 列出这三份文件 |
| 5 | `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（无新提交） |
| 6 | `git config --get remote.origin.pushurl` | `DISABLED` |
| 7 | `git config --get push.default` | `nothing` |
| 8 | 应用生产代码与测试代码零修改 | 成立：`git diff --stat` 总计与开始前一致；`green-resources-manager/src` 下 183 个已改文件全部是既往阶段的未提交修改，本轮未编辑任何一个；本轮未使用 write/edit 触碰 `green-resources-manager/**` |
| 9 | 真实 `database.db` 未修改 | SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`，与开始前一致；本轮未打开真实 SaveData |
| 10 | `pet-data.json` 未创建 | `Test-Path` = False |
| 11 | 桌宠冻结区零修改 | 37 个文件，max mtime `2026-08-14T16:16:11.1765795Z`（早于本轮） |
| 12 | 无 tmp/bak/orig/rej 或调试文件 | 应用目录（排除 node_modules）`*.tmp/*.bak/*.orig/*.rej` 计数 0 |
| 13 | 应用根 `Backups/` | 670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，与开始前一致 |
| 14 | Git 写操作 | 未 commit / push / publish / PR / reset / checkout / restore / clean / stash；未安装依赖（无 `npm install`/`npm ci`） |

---

## 10. 未修改生产代码声明

本轮未修改：`green-resources-manager/src` 下任何文件（含 `App.vue`、`GenericResourceView.vue`、`HomeView.vue`、`HomeWorkspaceShell.vue`、`DetailPanel.vue`、`RecommendationSection.vue`、全部 composable 与 utils）、任何测试代码（含 `src/tests/home-workspace-shell.spec.ts`）、`package.json`、`package-lock.json`、tsconfig、vite 配置、IPC/preload（两份）、数据库与迁移、SaveData、主题代码与主题资产、桌宠相关代码、Git 配置、`MASTER-PLAN.md`、`d-home-target-v1-text-spec.md` 以及任何既有 Codex 验收记录。

---

## 11. 未运行测试与 Build 的原因

本轮是只读文档任务：生产代码与测试代码零修改（`git diff --stat` 前后逐字一致），既无编译面变化也无行为面变化，运行 `npm run test:run` 与 `npm run build` 无法对本轮交付物（三份 Markdown）提供任何验证价值；同时任务书要求“不要为了文档任务运行会访问真实数据的测试”，而全量套件包含会加载真实资源链路与推荐性能计时的用例（该套件已知在负载下有计时抖动噪声）。因此本轮改为执行 §9 的 Git 与安全门禁，并如实沿用 ACCEPT-044 的最近一次证据：tsc exit 0 / 0 diagnostics；定向 11/11；标准全量 267 files / 5133 passed / 4 skipped / 1 failed（唯一 PERF-12 计时抖动，低负载隔离复跑 14/14）；Build exit 0（908 modules / 5.82s）。本轮未运行任何访问真实 SaveData 或真实 `database.db` 的命令。

---

## 12. 与任务书前提的一处出入（如实登记）

任务书“当前事实”第 3～4 条写明 `src/tests/home-workspace-shell.spec.ts` 仍有两处 `(window as any).electronAPI`，且“唯一允许的下一项代码任务仍是首页工作区测试 electronAPI 类型逃逸修复”。本轮实测：

1. 该文件已无类型逃逸（第 43 行 `vi.unstubAllGlobals()`、第 56 行 `vi.stubGlobal('electronAPI', api)`，唯一 `as any` 字样在第 17 行注释中）；
2. `CURRENT-STATE.md`（2026-08-20 更新）第 49～54 行记载该修复**已由 ACCEPT-044 验收通过**，ACCEPT-043 唯一阻断关闭，验收记录 `results/23-home-workspace-electron-api-type-fix-codex-acceptance.md`；
3. 因此本轮未修改该文件（任务书也明确禁止本轮修复），并据实把“当前唯一阻断”记为 **v2 设计尚未通过 Codex 验收**；v2 通过后的第一项代码任务是 23A-02「第23阶段｜首页搜索入口与规范搜索路由接线」。

若 Codex 认为 ACCEPT-044 记录需要复核，请在验收结论中指明，本轮不自行改动任何验收记录。

---

## 13. 下一步

**只能等待 Codex 独立验收本 v2 设计。** 在验收通过前：不修复 `home-workspace-shell.spec.ts`（无需修复且已通过验收）、不开始首页搜索（23A-02）、不开始类型胶囊、最近浏览、继续阅读、收藏陈列、资源包预览、分类入口、选中状态、右栏任何批次，也不开始 App 壳层、批量导入、分类中心、资源页、搜索收藏或旧页头退役。任何时刻不得同批重构 `App.vue` 与 `GenericResourceView.vue`。

（以上为 PLAN-041-v2 首轮提交内容，保留原样以便审计。以下为 ACCEPT-045 修订轮追加章节。）

---

# ACCEPT-045 修订（2026-08-20，第二轮文档修复）

- 本轮任务：第23阶段｜核心桌面 UI 页头迁移、活动类型与资源包数据边界修订
- 触发：`results/23-core-home-information-architecture-design-v2-codex-acceptance.md`（ACCEPT-045）判定 PLAN-041-v2 **不通过**，列出五项设计阻断
- 性质：**只读文档修复**。未修改任何生产代码、测试、UI、配置、preload、IPC、数据库、SaveData、主题、桌宠冻结区；只改设计文档、本报告与 `CURRENT-STATE.md`
- 状态：**五项阻断已在文档层修订，不自行宣称关闭，等待 Codex 重新验收**；重新验收通过前不得实施首页搜索或其他任何第23阶段 UI

## A1. 本轮重新阅读与复核的对象

必读文档：`MASTER-PLAN.md`（427 行）、`CURRENT-STATE.md`、`23-core-home-information-architecture-design-v2.md`、本报告、`23-core-home-information-architecture-design-v2-codex-acceptance.md`（68 行，ACCEPT-045）、`d-home-target-v1-text-spec.md`（626 行，第1～28 节）。

重新检查的真实代码（只读）：

| 对象 | 本轮确认的关键事实 |
|---|---|
| `src/App.vue` | `content-header` 在第 151 行（`v-if="!currentViewOwnsHeader"`）；`currentViewOwnsHeader` 在第 517～532 行，命中 `home/search/favorites/category-center/recent/database/resource-view/category-detail/settings` 与 `currentPageConfig`（动态资源页）；批量导入相关命中 84 处（遮罩 221～257、共享对话框 259～272、`buildBatchImportTargetPages` 897、`openSidebarBatchImport` 915、`onTargetPageSelected` 920、`onSharedBatchImportConfirm` 926、焦点治理 930/942、phase watcher 1255、导航项 86～87、`home-open-batch-import` 1507/1596） |
| 六类待迁移页面 | `src/pages` 全量 grep 显示它们**都没有 `AppPageHeader`**；`DebugView.vue`(715) 有本地 `.debug-header` `<h2>`；`MessageCenterView.vue`(735) 有 `.toolbar-left` `<h3>`+动作按钮；`HelpView.vue`(919) 左右分栏无标题；`ChangelogView.vue`(47) 无标题；`CollectionsView.vue`(359) 只有工具栏按钮；`UserView.vue`(170) 是父级壳（子导航 + `<router-view />`），无标题 |
| `src/router/index.ts` | `users` 有三个命名子路由 `users-profile`/`users-achievements`/`users-statistics` 与仅 redirect 的 `users-default`；`debug`/`messages`/`help`/`changelog`/`collections` 均为独立顶层路由，meta 带 title/icon/description |
| `src/types/resourceActivity.ts`(61) | 已提供 `ResourceActivityAction`、`RESOURCE_ACTIVITY_ACTIONS`、`ResourceActivity`、`ActivityAddInput`、`ActivityQueryFilter`（以及 `ActivityQueryResult`/`ActivityIpcResult`） |
| `src/services/ResourceActivityService.ts`(143) | 已用局部结构化接口读取 `window.electronAPI`（23～39 行），导出 `recordActivity`/`recordActivityFromParts`/`queryActivities`/`deleteActivity`/`clearActivities` |
| `src/global.d.ts`(577) | 顶部已 `import type` 引入 category/MediaGroup/search/recommendation 类型，`declare global`（123 行）内声明 `Window.electronAPI`，末尾第 565 行为 `[key: string]: any`；**未声明 activity 两通道** |
| `electron/preload.js` | `activityAdd`(128) → `invoke('activity-add')`、`activityQuery`(129) → `invoke('activity-query')`，纯透传 |
| `electron/main.js` | `activity-add`(452)、`activity-query`(463)、`activity-delete`(471)、`activity-clear`(479)、`activity-cleanup`(487)，均经 `secureHandle` 并调用仓储 |
| `electron/database/resource-activity.js` | `addActivity`(210)：成功 `{ok:true,data:{id}}`(257)、去重跳过 `{ok:true,data:{id:'',skipped:true},message}`(251)、失败 `{ok:false,code:'ADD_FAILED',message}`(260)；`queryActivities`(277)：成功 `{ok:true,data:rows}`(309)、失败 `{ok:false,code:'QUERY_FAILED',message}`(312)；`VALID_ACTIONS`(63) 四值；去重窗口 1500ms |
| `electron/database/media-group-repository.js` | `resolveGroupPagePolicyTx`(147～195)：系统分类取 `SYSTEM_CATEGORY_SEED`，自定义读 `categories` 行；`[]` = unlimited → 规范化为 `['video']`；最后强制含 `video`，否则 `RESOURCE_TYPE_MISMATCH`；`MEMBER_IDENTITIES`(352) = video/singleImage/manga/audio/other |
| `electron/database/category-ids.js` | `SYSTEM_CATEGORY_SEED`(49～60)：**只有 `videos` 的 `allowedResourceTypes` 含 `video`**；其余为 games/software/manga/singleImage/videoFolder/novel/website/audio+audioFolder/other |
| `electron/database/category-repository.js` | `updateCategory` 第 467 行对 system kind 的 `allowedResourceTypes` 更新抛 `CUSTOM_ONLY_OPERATION`（系统分类允许类型不可改，故 `categoryList()` 行可作为渲染层推导依据） |
| `src/types/category.ts` | `CategoryRecord`(31～47) 含 `kind`/`allowedResourceTypes`（空数组 = 不限）/`isHidden`/`sortOrder`/`version`；`CategoryEnvelope<T>`(50) |
| 前端声明 | `global.d.ts`：`categoryList`(459) → `CategoryEnvelope<{categories: CategoryRecord[]}>`、`categoryResourceCounts`(474)、`mediaGroupList`(518) → `{ok:true,data:MediaGroupData[]}|{ok:false,code,message}` |
| `src/components/common/AppPageHeader.vue`(101) | props `title`(必填)/`description`/`icon` + `actions` 命名插槽 |

## A2. 五项阻断的原始根因与修订后的准确契约

### A2.1 阻断 A：页头迁移会产生双页头

**原始根因**：原 23E-04 允许 `debug`/`users*`/`messages`/`help`/`changelog`/`collections` 六页新增 `AppPageHeader`，同时（在同一行、§5.7 与 X-2 三处）禁止修改 `App.vue`；而这些路由的 `currentViewOwnsHeader` 仍为 false，App 全局 `content-header` 会继续渲染，必然出现双页头；文档又同时要求“每页只有一个页头”，三处门禁互相矛盾。

**修订后的准确契约**（设计 §4、§5.0、§5.5、§5.5.1、§5.7、§12、§14.3.1）：

1. 拆成四个原子迁移小阶段 + 一个独立退役小阶段：
   - 23E-04 第23阶段｜调试与消息页面页头所有权迁移（`debug`、`messages`）
   - 23E-05 第23阶段｜用户中心页面页头所有权迁移（`users` + `users-profile`/`users-achievements`/`users-statistics`，父级 `UserView.vue` 唯一页头）
   - 23E-06 第23阶段｜帮助与更新记录页面页头所有权迁移（`help`、`changelog`）
   - 23E-07 第23阶段｜集合页面页头所有权迁移（`collections`）
   - 23E-08 第23阶段｜全局旧页头安全退役（删除 `content-header` 与 `currentViewOwnsHeader`，独立且最后）
2. 每个迁移阶段的 `App.vue` 白名单**只有两类**：`currentViewOwnsHeader` 中本阶段对应的路由名条目；与页头所有权直接相关的既有测试的最小调整（H-3）。
3. H-1 原子切换（同一小阶段、同一 diff）、H-2 禁止“暂时双页头/暂时无页头”中间状态、H-4 禁止触碰 GRV、H-6 本地标题必须替换而非叠加（Debug 的 `.debug-header`、MessageCenter 的 `.toolbar-left` 标题，动作按钮移入 `actions` 插槽）、H-7 每阶段断言页头实例数恰为 1 且该路由 `content-header` 不渲染、H-8 顺序 23E-04→05→06→07→08。
4. Round 23F 新增 §14.3.1 逐路由页头唯一性矩阵（H-01～H-18，含 `users` 四路由、`folder-window` 不适用、退役后无 `content-header` 残留）。
5. §5.7 逐阶段禁止清单与 §12 的 X-2/X-2a/X-3 同步（X-2 授权集合扩为八个阶段号，其中 23E-04～07 为极窄授权）。

### A2.2 阻断 B：23B-01 与 App.vue 硬门禁冲突

**原始根因**：23B-01 白名单含 `src/App.vue`（宿主内），X-2 却宣称只有 23A-15/16/17 与旧 23E-05 可改 App.vue；CURRENT-STATE 复述了同一错误断言。

**修订后的准确契约**（设计 §5.2、§5.2.1、§5.7、§12、§15.1；采用**方案一，唯一方案**）：

1. 宿主抽取全部前置到 Round 23A：23A-16 必须把导航项（含 `action === 'batch-import'`）迁入 `AppSidebar.vue`；23A-17 必须把目标分类遮罩、共享 `BatchImportDialog`、`buildBatchImportTargetPages`、`onTargetPageSelected`、`onSharedBatchImportConfirm`、模态焦点治理与 phase watcher 全部迁入 `GlobalBatchImportHost.vue`。两个阶段的规格表新增“必须完成的抽取范围（Round 23B 前置）”行，未完成即视为该阶段未通过。
2. `home-open-batch-import` 窗口监听**保留在 App.vue**（`_homeOpenBatchImportHandler` 的注册与对称清理由 ACCEPT-040 锁定，迁移会削弱既有生命周期门禁）。
3. 23B-01/02/03 白名单**均不含 `src/App.vue`**；23B-01 只改 `GlobalBatchImportHost.vue`、`AppSidebar.vue`、`HomeView.vue`（首页入口调用点）与批量导入 scss。
4. 资源页导入入口属 Round 23D 所有者：23B-01 只做只读核对，不改 GRV。
5. 新增门禁 X-2a：Round 23B 与 Round 23C 全程不授权 App.vue；若实施时发现无法在授权文件内完成，触发 §15.2 停止条件第 2 条，先修订设计再实施。

### A2.3 阻断 C：Add/Query 共用同一 envelope

**原始根因**：原 23A-04 要求同时声明两个通道，却只给出查询用的 `data?: ResourceActivity[]`，会把 `activityAdd` 错误声明成数组返回。

**修订后的准确契约**（设计 §2.3 事实 13/14、§4、§5.1.4／§5.1.4.1／§5.1.4.2）：

```ts
import type { ResourceActivity, ActivityAddInput, ActivityQueryFilter } from './types/resourceActivity'

activityAdd: (input: ActivityAddInput) => Promise<
  | { ok: true; data: { id: string; skipped?: boolean }; message?: string }
  | { ok: false; code: string; message: string }
>
activityQuery: (filter: ActivityQueryFilter) => Promise<
  | { ok: true; data: ResourceActivity[] }
  | { ok: false; code: string; message: string }
>
```

- 去重窗口内 `activityAdd` 返回 `data.id === ''` 且 `skipped === true`，调用方必须视为“已存在、已跳过”，不得当失败。
- 一律复用 `src/types/resourceActivity.ts` 既有类型，不在 `global.d.ts` 重复造字段；本阶段不声明 `activityDelete/activityClear/activityCleanup`。
- 测试职责划分：preload 契约测试只证 channel 名与参数透传；主进程/仓储契约测试（`:memory:` 或临时目录库）证 Add/Query 的真实返回结构；`tsc` 证消费方不再落入 `[key: string]: any`；源码门禁证零 `any`/`as any`/`unknown as X`/`@ts-ignore`/`@ts-nocheck`。两份 preload 本阶段仍不得修改。
- 阶段标题相应更名为「第23阶段｜活动记录添加与查询类型声明分别补齐」。

### A2.4 阻断 D：“继续播放”与实际能力不符、继续阅读入口未定

**原始根因**：阶段标题仍叫“首页继续阅读与继续播放入口”，正文却只能提供“最近播放”；且只写筛选 novel 的 `readProgress/currentPage`，未定义 novel 全量数据来源（若从最近活动水合结果里筛选，会漏掉有进度但近期无活动的小说）。

**修订后的准确契约**（设计 §2.4、§4、§5.1.6／§5.1.6.1／§5.1.6.2／§5.1.6.3、§10、§13.3、§15.1）：

1. 标题改为 **第23阶段｜首页继续阅读与最近播放入口**。
2. 继续阅读（CR-1～CR-10）：通过**一次** `sqliteGetPageData('novels')`（或已有等价真实集合入口）加载全部小说后筛选；字段按 `BaseResources.extractPrimitiveValue` 语义兼容 `{value:n}` 与裸值；有效进度 = `0 < readProgress < 100`，或 `readProgress` 缺失/为 0 时 `currentPage > 0`（上限沿用仓储 `FIELD_LIMITS`）；非法值（NaN/Infinity/负/超限/非数字）丢弃该项并计入 `skippedInvalid`；排序三级稳定（`visitedSessions` 末项降序 → `readProgress` 降序 → `id` 升序）；默认上限 6 项且有常量断言；加载/空/错误三态，重试真实重发；独立请求代次 + 卸载后零写入；禁止访问真实 SaveData。
3. 最近播放（RP-1～RP-5）：只用 `activityQuery` 中 `action='play'` 的最近活动；**禁止**进度条、百分比、时间点、剩余时间与“继续观看/继续播放”字样；点击只选择资源并打开右栏（断言播放/启动 handler 0 次）；续播位置留到第25阶段 Round 25C；源码门禁断言组件与 i18n 键不含续播类文案键。
4. 全文中“继续播放”只保留在“说明不支持真实续播”的语境（含风险表标签已改为“无权威媒体续播位置”）。

### A2.5 阻断 E：资源包按“所有可见页面”查询

**原始根因**：设计计划对“可见 pageId 集合”逐页调 `mediaGroupList`，但 `resolveGroupPagePolicyTx` 要求该页允许类型含 `video`（系统种子中只有 `videos` 满足），盲调会产生 `RESOURCE_TYPE_MISMATCH`。

**修订后的准确契约**（设计 §2.3 事实 11/12、§2.4、§5.1.8、§8.5／§8.5.1／§8.5.2／§8.5.3、§10、§11、§15.1、附录 B-10）：

1. group-capable pageId 唯一算法（11 步）：`categoryList()` → `ok!==true` 则分区错误态且 0 次 `mediaGroupList` → 排除 `isHidden`（隐藏分类**默认不参与**）→ 排除 `isKnownCategoryIdShape` 不通过的记录 → `allowedResourceTypes.length === 0` 视为 unlimited 允许，否则规范化后必须含 `video` → 稳定排序取前 K（默认 3）→ 显式 `limit`(默认 6)/`offset` → 按 `group.id` 去重 → 单页失败隔离（不清空已成功结果，全部失败才整体错误态）→ `RESOURCE_TYPE_MISMATCH` 视为调用方筛选错误、由测试阻止而非普通首页错误 → 无资源包不渲染假卡 → 独立请求代次与卸载不回写。
2. 必须覆盖的十个测试场景：支持 video 的系统分类；不支持 video 的系统分类（断言 0 次调用）；自定义受限含 video；自定义受限不含 video；自定义空数组 unlimited；隐藏分类；重复 group id；单页失败；分页显式参数；无资源包。附加断言：`categoryList` 失败时 0 次调用、正常数据下 `RESOURCE_TYPE_MISMATCH` 0 次、非法 ID 不产生调用。

## A3. 修改了哪些设计章节

| 设计章节 | 修改内容 |
|---|---|
| §2.1 | `App.vue` 盘点行补真实批量导入锚点行号；可动阶段改为 23A-15/16/17 + 23E-04～07（仅名单项）+ 23E-08 |
| §2.3 | 新增事实 10 补六页现状、事实 11（媒体组页面策略）、12（系统分类允许类型不可改）、13（Add/Query 真实 envelope 与既有类型/服务）、14（`global.d.ts` 既有风格） |
| §2.4 | “继续播放”缺口行改为“无权威媒体续播位置”；资源包行改为 group-capable 约束与 §8.5 引用 |
| §4 | 23A-04 与 23A-06 标题更名；23E 页头迁移由 2 行拆为 5 行（23E-04～23E-08） |
| §5.0 | B 基线第 1 条重写 App.vue 授权集合（含极窄页头授权） |
| §5.1.4 | 整节重写为 Add/Query 分别声明，新增 §5.1.4.1 精确契约与 §5.1.4.2 测试职责划分 |
| §5.1.6 | 整节重写为“继续阅读与最近播放”，新增 §5.1.6.1／§5.1.6.2／§5.1.6.3 |
| §5.1.8 | 行为验收改为必须先经 §8.5 算法，定向测试指向 §8.5.3 |
| §5.1.16／§5.1.17 | 各新增“必须完成的抽取范围（Round 23B 前置）”行 |
| §5.2 + 新增 §5.2.1 | Round 23B 全程冻结 App.vue，23B-01 白名单改为宿主/侧栏/首页入口；新增方案一说明与三条硬约束 |
| §5.5 + 新增 §5.5.1 | Round 23E 表替换为 23E-04～23E-08 五行；新增 H-1～H-8 原子切换规则与逐阶段路由名表 |
| §5.7 | 23B-01 明确禁 App.vue；23E-04～08 五行逐阶段极窄禁止清单 |
| 新增 §8.5 | group-capable pageId 唯一算法（8.5.1 约束 / 8.5.2 十一步算法 / 8.5.3 十场景） |
| §10 | 继续阅读、最近播放、资源组/资源包三行重写 |
| §11 | 新增“资源包预览加载”事件流行；批量导入入口行补 23A-17 之后的宿主转调与 Round 23B 冻结约束 |
| §12 | X-2 授权集合扩为八个阶段号并标注极窄授权；新增 X-2a；X-3 覆盖 23E-04～08 |
| §13.3 | 23A-06 区域映射行更名并补“最近播放不得伪装续播” |
| §14 | 新增 §14.3.1 逐路由页头唯一性检查矩阵（H-01～H-18） |
| §15.1 | 新增四条风险（页头双头/无头、Round 23B 需要改 App.vue、Add/Query 同 envelope、盲调 mediaGroupList）；原“继续播放缺持久化位置”行改名 |
| 新增 §19 | ACCEPT-045 五项阻断修订对照表 |
| 附录 B | 新增 B-10（group-capable 真实验证）、B-11（路由名与父子结构复核）、B-12（novel 字段形状复核） |

## A4. 全篇一致性搜索结果（设计文档）

| 检查项 | 搜索式 | 结果 |
|---|---|---|
| 双页头过渡方案 | `次要页面页头` | 0 命中（旧阶段名已消失） |
| 旧 App.vue 授权集合 | `23E-05 明确授权` / `23A-15/23A-16/23A-17/23E-05` | 0 命中 |
| 23B-01 旧白名单 | `src/App.vue`（宿主内） | 0 命中；23B-01 行内唯一的 `src/App.vue` 出现在“**不含 `src/App.vue`**（见 §5.2.1）”句中 |
| 旧 23A-04 标题 | `活动记录查询类型声明与契约测试补齐` | 0 命中 |
| 旧 23A-06 标题 | `首页继续阅读与继续播放入口` | 0 命中 |
| 盲调可见页 | `按可见页 id 逐页` | 0 命中；余下 2 处“全部可见页面”均为**禁止**语境（§5.1.8 行为验收、§11 事件流禁止列） |
| “继续播放” | `继续播放` | 7 处，全部为“不支持续播/禁止用语/历史对照”解释语境（§2.4、§5.1.6 目标与 RP-2、§5.1.6.3 门禁、§10、§19、附录 A），无任何能力标题 |
| App.vue 授权一致性 | `App\.vue` 全量 57 处逐条核对 | 允许修改面出现 App.vue 的阶段只有 23A-15/16/17 与 23E-04～23E-08，与 X-2 完全一致；23B/23C/23D 全部在禁止面 |
| App/GRV 不同批 | X-1/X-2/X-2a/X-3 | 授权集合无交集；Round 23D 五阶段禁止面均含 App.vue；23A-15/16/17 与 23E-04～08 禁止面均含 GRV |
| Round 顺序 | `23A→23B→23C→23D→23E→23F` | §3 顺序表与 §4 映射表逐行一致，未出现倒序 |
| 阶段标题语义化 | 全表扫描 | 37 个小阶段全部为“第23阶段｜具体目标”，阶段 ID 仅作表格定位 |
| D 文本规格映射 | §13.1～§13.6、§14 | 第1～28 节映射未被破坏；23A-06 行更名后仍指向 §7/§14/§18 |

## A5. 实际修改文件（本轮仅三份文档）

| 文件 | 操作 | 说明 |
|---|---|---|
| `deepseek-tasks/results/23-core-home-information-architecture-design-v2.md` | 更新 | 五项阻断修订 + 新增 §5.2.1／§5.5.1／§8.5／§14.3.1／§19 + 附录 B 三行；文件由 1020 行增至 1240 行（新增约 220 行，均为五项阻断的修订内容） |
| `deepseek-tasks/results/23-core-home-information-architecture-design-v2-report.md` | 更新 | 追加本「ACCEPT-045 修订」章节（首轮内容原样保留） |
| `deepseek-tasks/CURRENT-STATE.md` | 更新 | §1 状态与下一里程碑、§4 新增本轮修订证据段 |

未修改：ACCEPT-045 及任何既有验收记录、`MASTER-PLAN.md`、`d-home-target-v1-text-spec.md`、任何生产代码与测试、`App.vue`、`GenericResourceView.vue`、`global.d.ts`、两份 preload、IPC、数据库、SaveData、主题、桌宠冻结区、`package*.json`、tsconfig、vite 配置。

## A6. 安全检查（本轮真实命令输出）

| # | 检查 | 结果 |
|---|---|---|
| 1 | `git status --short` | 695 条，与本轮开始时一致（`deepseek-tasks/` 为整目录 untracked） |
| 2 | `git diff --stat` | `247 files changed, 13929 insertions(+), 22347 deletions(-)`，与本轮开始前逐字一致 |
| 3 | `git diff --check` | exit 0（仅既有 LF/CRLF 警告） |
| 4 | 只改允许的三份文档 | 成立；三份文档位于 untracked 目录，故不出现在 diff，改动面由文件清单与 mtime 核对 |
| 5 | `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| 6 | `git config --get remote.origin.pushurl` | `DISABLED` |
| 7 | `git config --get push.default` | `nothing` |
| 8 | 生产代码与测试零修改 | 成立（本轮 write/edit 只作用于三份 Markdown；`green-resources-manager/**` 无本轮改动） |
| 9 | 真实 `database.db` | SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z` 不变 |
| 10 | `Backups/` | 670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db` 不变 |
| 11 | `pet-data.json` | 不存在 |
| 12 | 桌宠冻结区 | 37 文件 max mtime `2026-08-14T16:16:11.1765795Z`，零改动 |
| 13 | 临时产物 | 应用目录 `*.tmp/*.bak/*.orig/*.rej` 计数 0；`deepseek-tasks` 下同为 0 |
| 14 | Git 写操作 | 未 commit/push/publish/PR/reset/checkout/restore/clean/stash；未安装依赖 |

## A7. 未修改生产代码声明

本轮未修改 `green-resources-manager/src`、`electron`、`public` 下任何文件，未修改任何测试文件，未修改配置与依赖清单，未触碰桌宠冻结区，未访问或修改真实 SaveData 与真实 `database.db`（仅对 `database.db` 计算 SHA-256 做只读指纹核对）。

## A8. 未运行测试与 Build 的原因

本轮是文档修复：三份 Markdown 之外零改动，无编译面与行为面变化，运行 `npm run test:run`／`npm run build` 无法验证本轮交付物；任务书亦要求文档任务不运行全量测试或 Build，且不得运行会访问真实数据的测试。沿用 ACCEPT-044 的最近工程证据：tsc exit 0 / 0 diagnostics；标准全量 267 files / 5133 passed / 4 skipped / 1 failed（唯一 PERF-12 计时抖动，低负载隔离 14/14）；Build exit 0（908 modules）。

## A9. 当前状态与下一步

**ACCEPT-045 的五项阻断已在文档层修订，但本轮不自行宣称关闭；当前只能等待 Codex 重新验收。** 重新验收通过前，不得开始首页搜索（23A-02）、类型胶囊（23A-03）或任何其他第23阶段 UI 实施；任何时刻不得同批重构 `App.vue` 与 `GenericResourceView.vue`。

（ACCEPT-045 修订章节结束。）

---

# ACCEPT-046 修订（2026-08-20，第三轮文档修复）

- 本轮任务：第23阶段｜首页资源包全局候选查询与稳定排序设计修订
- 触发：`results/23-core-home-information-architecture-design-v2-reacceptance.md`（ACCEPT-046）判定 PLAN-041-v2 仍**不通过**，唯一剩余阻断 P1 = 旧 §8.5.2 在发起 `mediaGroupList` 前固定截取前 K=3 个 group-capable 分类
- 性质：**只读文档修订**。未修改任何生产代码、测试、UI、配置、preload、IPC、数据库、SaveData、主题、桌宠冻结区；只改设计文档、本报告与 `CURRENT-STATE.md`
- 状态：**ACCEPT-046 唯一阻断已完成文档修订，不自行宣称关闭，等待 Codex 重新验收**；重新验收通过前不得开始 23A-02 首页搜索或任何第23阶段 UI 实施
- 明确保留：ACCEPT-045 的 A～D 四项结论与 E 的页面能力筛选部分**未被推翻、未被弱化**

## B1. 本轮重新核对的真实仓储事实

| 事实 | 证据 |
|---|---|
| 单页查询已按全局同一排序键返回 | `electron/database/media-group-repository.js:314-321`：`listGroupsTx(db, pageId, { limit = 24, offset = 0 })` 执行 `SELECT id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt FROM media_groups WHERE pageId = ? ORDER BY updatedAt DESC, id ASC LIMIT ? OFFSET ?` |
| 分页参数在 IPC 边界严格校验 | `electron/ipc/media-group-handlers.js:74-83` `validatePagination`：`limit` 必须是 1～200 的整数，`offset` 必须是 ≥ 0 的整数，否则 `INVALID_INPUT`；第 122～129 行的 `media-group-list` handler 在缺省时用 `limit = 24`、`offset = 0` |
| 页面能力策略未变 | `media-group-repository.js:147-195` `resolveGroupPagePolicyTx`：系统分类取 `SYSTEM_CATEGORY_SEED`、自定义分类读 `categories` 行、`[]` = unlimited → `['video']`、最终强制含 `video` 否则 `RESOURCE_TYPE_MISMATCH` |
| 系统种子只有 `videos` 含 video | `electron/database/category-ids.js:49-60` |
| 系统分类允许类型不可改 | `electron/database/category-repository.js:467`（system kind → `CUSTOM_ONLY_OPERATION`） |

由上述事实得到本轮修订的正确性基础：**每页首批 L 条（L ≥ 展示数量 N）的并集必然包含全局前 N**，前提是每页排序键与全局排序键完全一致、L ≥ N、且**所有** group-capable 页面都被查询。

## B2. ACCEPT-046 唯一阻断的关闭对照

| 要求（ACCEPT-046 §2 修复要求 / 本轮任务书一～五） | 修订后的设计内容 | 位置 |
|---|---|---|
| 仍只查询 group-capable 页面，绝不回退为全部可见页面或十个系统页面盲调 | §8.5.2 第 2～4 步筛选规则完整保留（隐藏、非法 ID、不含 `video` 全部排除）；§8.5.3 A 组 7 项测试保持不变；§11 事件流禁止列保留“对十个系统页面或全部可见页面盲调” | §8.5.2、§8.5.3 A、§11 |
| 移除“查询前固定取前 K 个 pageId” | 第 5 步改为“候选集合 = 全部通过筛选的 pageId，一个都不丢”；`sortOrder`/`id` 排序**只用于调度与日志顺序**；显式禁止按分类位置、`sortOrder`、系统/自定义身份提前丢弃；**K 规则整体删除且未替换为另一个固定数字** | §8.5.2 第 5 步 |
| 明确、可测试的有限并发；禁止无界 `Promise.all`；显式 `limit`/`offset` | 新增常量 `HOME_PACKAGE_QUERY_CONCURRENCY`（默认 3，worker 池/信号量，可观测在途峰值）、`HOME_PACKAGE_PAGE_LIMIT`（默认 2，须 ≥ 展示数量且在 1～200 内）、`HOME_PACKAGE_DISPLAY_COUNT`（默认 2）；第 6 步要求每个候选 pageId 恰查询一次且显式传 `limit`、`offset: 0`；首页预览只取首批，不做无界翻页 | §8.5.2 常量表 + 第 6 步 |
| 说明仓储单页已按 `updatedAt DESC, id ASC` 返回 | §8.5.1 新增第 5、6 条真实约束（含 SQL 原文与分页校验区间）；§2.3 新增事实 15 | §8.5.1、§2.3 |
| 全局稳定合并：去重 → `updatedAt DESC` → `group.id ASC` → 再截取 | 第 7～9 步固定该顺序，并显式禁止“查询前/全局排序前截断” | §8.5.2 第 7～9 步 |
| 说明每页只取前 N 仍足以求全局前 N | §8.5.2 末尾给出证明与三个前提（同序、L ≥ N、全部候选页面都查询），并要求 `HOME_PACKAGE_PAGE_LIMIT >= HOME_PACKAGE_DISPLAY_COUNT` 不变式由测试断言 | §8.5.2 证明段、§8.5.3 B-20 |
| 单页失败不清空成功结果；部分失败保留状态并可重试；不冒充完整全局结果 | 第 10～12 步：`failedPageIds`、`partial` 状态、可见/可访问的“结果可能不完整”提示、失败页重试；全部失败才整体错误态 | §8.5.2 第 10～12 步 |
| 重试语义与幂等、旧请求作废 | 第 13 步选定“只重试失败页”，定义幂等（重复点击不叠加请求、不重复渲染）、代次递增与旧代次晚到丢弃、全部成功后回到 `ready` 并重算全局结果；若改为全量重试必须改写该行，不得两种语义并存 | §8.5.2 第 13 步 |
| `categoryList` 失败时 `mediaGroupList` 0 次；`RESOURCE_TYPE_MISMATCH` 仍为调用方错误与测试失败；代次/卸载规则保留 | 第 1、14、16 步保留并强化；§8.5.3 B-17、B-19、B-21 对应断言 | §8.5.2、§8.5.3 B |
| 新增测试矩阵（任务书五的 10 项） | §8.5.3 拆为 A 组（页面筛选 7 项）与 B 组（14 项）：B-8 第 4 页唯一有组必须展示；B-9 第 4 页最新组必须排第一；B-10 并发峰值 ≤ 常量；B-11 每 pageId 恰一次；B-12 部分失败保留成功结果与 `partial`；B-13 重试只重失败页 + 幂等 + 旧代次作废；B-14 `updatedAt` 并列按 `group.id ASC`；B-15 截断时机在全局排序之后（构造“某页首条较旧、另一页第二条较新”数据）；B-16 全部失败整体错误态；B-17 `categoryList` 失败 0 次调用；B-18 全部为空稳定空状态；B-19 `RESOURCE_TYPE_MISMATCH` 0 次；B-20 常量不变式；B-21 卸载与代次 | §8.5.3 |
| 全文一致性同步 | §2.3、§2.4、§5.1.8、§8.5／8.5.1／8.5.2／8.5.3、§10、§11、§15.1、§19、新增 §20、附录 B-10 全部同步；所有“前 K / 默认 3 个页面 / 取前三个分类”表述仅保留在**禁止或历史根因**语境 | 见 B3 清单 |

## B3. 逐章节修改清单（本轮）

| 章节 | 修改内容 |
|---|---|
| §2.3 | 新增事实 15：`listGroupsTx` 的 `ORDER BY updatedAt DESC, id ASC LIMIT ? OFFSET ?` 与默认 24/0；`validatePagination` 的 1～200 / ≥0 校验；并指出“每页首批 L ≥ N 可求全局前 N”的前提 |
| §2.4 | 缺口行改名为“资源包只能按 group-capable 页面逐页查询”，处置改为“推导候选**全集**、有限并发全量查询、去重 + 全局稳定排序 + 排序后截取、失败隔离与 `partial` 重试”，并显式写入“禁止查询前截断候选页面” |
| §5.1.8 | 行为验收改为引用 §8.5.2 全量候选 + 有限并发 + 恰一次 + 固定合并顺序 + 部分失败语义；定向测试改为引用 §8.5.3 A 组 7 项与 B 组 14 项 |
| §8.5 标题 | 改为“首页资源包全局候选查询与稳定排序（group-capable pageId 唯一算法）” |
| §8.5.1 | 新增第 5、6 条真实约束（单页同序返回、分页边界校验）；第 1 条补“本轮不新增聚合 IPC、不修改仓储”；第 3 条补“自定义分类可以有任意多个 group-capable 页面” |
| §8.5.2 | 整节重写：新增三常量表；步骤扩为 16 条（删除旧第 5 步的 K 截断、新增有限并发与恰一次、全局稳定排序与排序后截断、`failedPageIds` 与 `partial`、重试幂等与旧代次作废）；新增“每页首批 L ≥ N 求全局前 N”的正确性证明与三个前提 |
| §8.5.3 | 由“十项”改为 A 组（7 项页面筛选）+ B 组（14 项全局候选查询与稳定排序），并补附加断言（禁止 `slice(0, K)` 式截断、`offset` 恒 0、不新增聚合 IPC 通道） |
| §10 | 资源组/资源包数据来源行同步（单页同序、`limit` 1～200、候选全集、有限并发、去重 + 全局排序 + 截取、`partial` 重试、不新增 IPC） |
| §11 | “资源包预览加载”事件流行重写（全量候选 + 并发上限 + 固定合并顺序 + 部分失败），禁止列新增“查询前按数量/位置截断”“无界 `Promise.all`”“先按页顺序截断再排序”“把部分成功当完整全局结果” |
| §15.1 | 新增三条风险：查询前截断候选分类导致漏数（ACCEPT-046 P1）、有限并发退化为无界或漏查、部分失败被当作完整全局结果；原“盲调不支持 video 页面”风险行保留 |
| §19 | 阻断 E 行补注“查询前取前 K 的遗留问题已由 ACCEPT-046 修订轮删除，见 §20” |
| 新增 §20 | ACCEPT-046 唯一阻断修订对照（根因、五项修订、同步章节、未被推翻的既有结论） |
| 附录 B-10 | 验证方式扩展为同时核对候选页面真实数量、`mediaGroupList` 调用次数是否等于候选总数、并发峰值；并明确“候选过多时不得恢复查询前截断，只能提高并发或另立聚合 IPC 小阶段” |

## B4. 修订后的准确契约（供实施直接引用）

```text
常量：HOME_PACKAGE_DISPLAY_COUNT = 2
      HOME_PACKAGE_PAGE_LIMIT    = 2   （必须 >= DISPLAY_COUNT，且 1 <= LIMIT <= 200）
      HOME_PACKAGE_QUERY_CONCURRENCY = 3（worker 池/信号量；禁止无界 Promise.all）

1. categoryList()               → ok !== true ⇒ 分区错误态，mediaGroupList 调用 0 次
2. 排除 isHidden === true
3. 排除 isKnownCategoryIdShape(id) === false
4. group-capable：allowedResourceTypes.length === 0（unlimited）或规范化后含 'video'
5. 候选集合 = 上述全部通过者（不截断）；按 sortOrder ASC, id ASC 仅确定调度顺序
6. 对每个候选 pageId 恰一次：mediaGroupList({ pageId, limit: PAGE_LIMIT, offset: 0 })
   并发在途数 <= QUERY_CONCURRENCY
7. 成功页结果按 group.id 去重（保留首次出现）
8. 全局排序：updatedAt DESC，并列时 group.id ASC
9. 排序后截取 DISPLAY_COUNT 渲染
10. 失败页记入 failedPageIds，不清空成功结果
11. 有成功页且有失败页 ⇒ status = 'partial' + 不完整提示 + 可重试失败页
12. 全部失败 ⇒ status = 'error' + 可重试
13. 重试只重 failedPageIds；幂等；代次递增；旧代次晚到丢弃；全部成功回到 'ready' 并重算 7～9
14. RESOURCE_TYPE_MISMATCH = 调用方筛选错误 ⇒ 测试失败，不作为首页提示
15. 全部成功且都为空 ⇒ 稳定空状态，零假卡
16. 分区独立请求代次；卸载后晚到零写入
```

## B5. 全篇一致性搜索结果

| 检查 | 结果 |
|---|---|
| “前 K / 取前 K / K=3 / 前三个分类 / slice(0, K)” | 5 处，全部位于**禁止规则、附加断言、风险缓解、§20 根因描述**语境；无任何仍在生效的截断规则 |
| “默认 3” | 仅出现在 `HOME_PACKAGE_QUERY_CONCURRENCY` 默认并发值语境（并发上限，不是页面数量截断） |
| `Promise.all` | 6 处，全部为“禁止无界 `Promise.all`”语境 |
| 三个新常量 | 18 处覆盖 §2.4、§5.1.8、§8.5.2、§8.5.3、§10、§11、§15.1、§20 |
| `failedPageIds` / `partial` | 8 处，覆盖算法、测试、数据来源、事件流、风险与 §20 |
| 全局排序键 `updatedAt DESC, id ASC` | 8 处一致表述（含仓储 SQL 原文引用） |
| ACCEPT-045 结论 | 页头四阶段 + 独立退役、X-2/X-2a、Add/Query envelope、继续阅读与最近播放全部保持原样，未被本轮改动 |
| Round 顺序与语义化标题 | Round 顺序仍 23A→23B→23C→23D→23E→23F；37 个小阶段标题全部语义化，未新增或删除阶段 |
| D 文本视觉基准映射 | §13.1～§13.6 与 §14 未改；资源包卡仍对应 §9.3 一级尺寸层级 |

## B6. 实际修改文件（本轮仅三份文档）

| 文件 | 操作 | 说明 |
|---|---|---|
| `deepseek-tasks/results/23-core-home-information-architecture-design-v2.md` | 更新 | §8.5 整节重写 + §2.3／§2.4／§5.1.8／§10／§11／§15.1／§19／附录 B-10 同步 + 新增 §20；1240 → 1300 行 |
| `deepseek-tasks/results/23-core-home-information-architecture-design-v2-report.md` | 更新 | 追加本「ACCEPT-046 修订」章节（前两轮审计历史原样保留） |
| `deepseek-tasks/CURRENT-STATE.md` | 更新 | 顶部状态改为“ACCEPT-046 唯一阻断已完成文档修订、等待 Codex 重新验收、重新验收前不得开始任何第23阶段 UI 实施”，并在 §4 追加本轮证据段 |

未修改：ACCEPT-045／ACCEPT-046 及任何既有验收记录、`MASTER-PLAN.md`、D 首页目标图与其文字规格、任何生产代码与测试、`App.vue`、`GenericResourceView.vue`、`global.d.ts`、两份 preload、IPC、数据库、SaveData、主题、桌宠冻结区、`package.json`／`package-lock.json`／tsconfig／vite 配置。

## B7. 安全检查（本轮真实命令输出）

| # | 检查 | 结果 |
|---|---|---|
| 1 | `git status --short` | 695 条，与本轮开始一致（`deepseek-tasks/` 整目录 untracked） |
| 2 | `git diff --stat` | `247 files changed, 13929 insertions(+), 22347 deletions(-)`，与本轮开始前逐字一致 |
| 3 | `git diff --check` | exit 0（仅既有 LF/CRLF 警告） |
| 4 | 只改允许的三份文档 | 成立；三份文档位于 untracked 目录，故不出现在 diff，改动面以文件清单与 mtime 核对 |
| 5 | `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| 6 | `git config --get remote.origin.pushurl` | `DISABLED` |
| 7 | `git config --get push.default` | `nothing` |
| 8 | 生产代码与测试零修改 | 成立（本轮 write/edit 只作用于三份 Markdown） |
| 9 | 真实 `database.db` | SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z` 不变 |
| 10 | `Backups/` | 670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db` 不变 |
| 11 | `pet-data.json` | 不存在 |
| 12 | 桌宠冻结区 | 37 文件 max mtime `2026-08-14T16:16:11.1765795Z`，零改动 |
| 13 | 临时产物 | 应用目录与 `deepseek-tasks` 下 `*.tmp/*.bak/*.orig/*.rej` 均为 0 |
| 14 | Git 写操作与依赖 | 未 commit/push/publish/PR/reset/checkout/restore/clean/stash；未安装依赖 |

## B8. 未运行测试与 Build 的原因

本轮只改三份 Markdown，生产与测试代码零修改，无编译面与行为面变化，运行 `npm run test:run`／`npm run build` 无法验证本轮交付物；沿用 ACCEPT-046 记录的最近工程证据：tsc exit 0 / 0 diagnostics；标准全量 267 files / 5134 passed / 4 skipped / 0 failed；Build exit 0（908 modules）。本轮未运行任何访问真实 SaveData 或真实 `database.db` 的测试（仅对 `database.db` 做只读 SHA-256 指纹核对）。

## B9. 当前状态与下一步

**ACCEPT-046 的唯一阻断（查询前截断候选分类）已在文档层修订，本轮不自行宣称关闭。** 只能等待 Codex 重新验收；重新验收通过前，不得开始 23A-02「第23阶段｜首页搜索入口与规范搜索路由接线」或任何其他第23阶段 UI 实施；任何时刻不得同批重构 `App.vue` 与 `GenericResourceView.vue`。

（ACCEPT-046 修订章节结束。本轮工作到此停止。）
