# 第23阶段｜核心界面信息架构与重构边界设计

- 日期：2026-08-18
- 设计编号：PLAN-035
- 性质：**只读实施前设计**。本轮未修改任何生产代码、测试代码、路由、IPC/preload、数据库、主题 CSS、视觉资产或桌宠冻结区；未新增任何 Vue/TS/JS 生产文件；未安装依赖；未执行第23阶段任何组件拆分实施。
- 前置依据：第22阶段已由 Codex ACCEPT-035 正式验收完成（TypeScript exit 0 / 0 diagnostics；标准全量 265 files / 5089 passed / 4 skipped / 0 failed；Build 通过；关键异步状态域具备 generation/dispose/identity 门禁）。
- 结论状态：**本设计不自行宣称已验收；等待 Codex 独立验收后才允许开始第一实施批次。**

---

## 0. 本轮交付物

1. 本设计报告：`deepseek-tasks/results/23-core-interface-information-architecture-design.md`
2. 同步：`deepseek-tasks/CURRENT-STATE.md`
3. MASTER-PLAN.md：本轮评估后**不修改**（第23阶段批次计划完全落在 MASTER-PLAN §8 既有 Round 23A～23F 边界内，阶段顺序、Round 边界与完成标准均未变化，仅为其提供小批次执行序列；详见 §10.3）。

---

## 1. 本轮实际完整阅读的文档与代码（不得以旧报告猜测，全部以当前代码为准）

### 1.1 任务文档（全文）

| 文档 | 状态 |
|---|---|
| `deepseek-tasks/MASTER-PLAN.md`（427 行） | 全文读取 |
| `deepseek-tasks/CURRENT-STATE.md`（1089 行） | 全文读取 |
| `deepseek-tasks/results/22-resource-enrichment-stale-save-guard-codex-acceptance.md`（ACCEPT-035） | 全文读取 |
| `deepseek-tasks/results/22-remaining-state-domains-stage23-gate-audit.md`（PLAN-033 审计） | 全文读取 |
| `deepseek-tasks/assets/visual-baselines/d-home-target-v1.png` | 本轮模型（qwen3.8-max）不声明图像输入，`read_image` 明确失败；按任务补充指令改用其配套文本基准 |
| `deepseek-tasks/assets/visual-baselines/d-home-target-v1-text-spec.md`（436 行） | **全文读取，作为 D 主题首页唯一可执行视觉基准**（§3 逐项对照） |

### 1.2 当前真实代码扫描清单（行数为本轮实测，非旧报告数字）

| 文件 | 本轮实测行数 | 扫描方式 |
|---|---|---|
| `src/App.vue` | 1816 行（template 1–274 / script 276–1623 / style 1625–1816；data 330 / computed 475 / methods 650 / created 1178 / mounted 1197 / beforeUnmount 1555） | 全文分块读取 |
| `src/components/GenericResourceView.vue` | 5412 行（template 1–622 / script 624–5314 / style 5316+） | 模板全文 + script 关键区段逐段读取 + 锚点 grep |
| `src/components/TabBar.vue`（312）、`src/components/BaseView.vue`（475）、`src/components/common/AppPageHeader.vue`、`src/components/common/AppStateBlock.vue`、`src/components/common/AppChip.vue` | 全文读取 | 全文 |
| `src/components/library-shell/*`（LibraryPageFrame 47 / ResourceCollectionGrid 89 / ResourceContextPanel / ResourcePackageCardShell / index.ts）、`src/components/ui-shell/AdaptiveWorkspaceShell.vue` | 全文读取 | 全文 |
| `src/components/DetailPanel.vue`（1269）、`src/components/MediaCard.vue`（1946）、`src/components/BatchImportDialog.vue`（1046）、`src/components/Toolbar.vue`（300）、`src/components/GlobalAudioPlayer.vue`、`src/components/FilterSidebar.vue`（182）、`src/components/ResourceView.vue`（114） | props/emits/结构锚点扫描 | grep + 区段读取 |
| `src/pages/HomeView.vue`（600）全文；`src/pages/SearchView.vue`（715）、`src/pages/FavoritesView.vue`（384）、`src/pages/CategoryCenterView.vue`（384）、`src/pages/CategoryResourceView.vue`（381）、`src/pages/FolderWindowPage.vue`（181）、`src/pages/ResourceView.vue`（统计页） | 模板全文 + script 锚点 | 读取 |
| `src/router/index.ts`（309） | 全文读取 | 全文 |
| composables：useAppShell（211）、useNavigation（200）、useWorkspacePanels（41）、useDetailPanelState（97）、useResourceEnrichment（75）、useResourceCollection（180）、createResourcePage（214）全文；useResourceViewers/useMediaGroups/useRecommendations/useFolderTree/useInlineFolderExpansion/useBatchImportCoordinator 接口锚点 | 全文或接口扫描 | 读取/grep |
| `src/utils/PageConfigManager.ts`、`src/stores/game-running.ts`、fun-ui 全目录、styles 全目录（tokens.css / variables.css / library-shell.scss / adaptive-workspace-shell.scss / themes/*.css） | 结构扫描 | glob/grep |

**与旧报告的实测差异（以本轮为准）**：

1. App.vue 当前为 **1816 行**（PLAN-033 审计记为 1931 行口径），Options API；GRV 当前为 **5412 行**（审计口径 5600 行），`defineComponent + setup() + Options methods/mounted/beforeUnmount` 混合。
2. 任务书列出的 `src/components/AppPageHeader.vue` 在根目录**不存在**；真实位置为 `src/components/common/AppPageHeader.vue`，且被 HomeView/SearchView/FavoritesView/CategoryCenterView/GRV/SettingsView 消费。
3. 已存在第21阶段 Round 4C 落地的壳层组件族：`components/library-shell/`（4 个纯展示槽位组件）与 `components/ui-shell/AdaptiveWorkspaceShell.vue`（三栏工作区外壳，左右面板 + overlay/hidden 视口模式），GRV 与 SettingsView 已是其消费方；tests/ui-framework/library-shell.spec.ts、round4c-shell.spec.ts、round5b-fix2-theme.spec.ts 覆盖。第23阶段不是从零搭壳，而是**扩大这两个壳族的消费面并收敛 GRV/App 的内联模板**。

---

## 2. 当前 App / GRV 真实结构盘点

### 2.1 App.vue 区域盘点（1816 行，Options API）

模板（1–274）区域与归属：

| # | 模板区域 | 行号 | 现状 |
|---|---|---|---|
| T1 | `app-zoom-hint` 缩放提示 | 3–6 | App 本地状态 appZoomHintVisible/Percent + onAppZoomChanged 监听（1271–1283） |
| T2 | `loading-overlay` 启动遮罩 | 8–14 | isLoading（mounted 末尾 1516 置 false） |
| T3 | `TabBar` | 16–17 | 非 folder-window 显示；`@tabs-changed` → App 镜像 hasTabs/activeTabIsHome |
| T4 | `app-sidebar-toggle` 折叠按钮 | 19–37 | 仅 activeTabIsHome 时显示；绑定 shell.toggleSidebar |
| T5 | `nav#app-primary-navigation` 左导航 | 39–149 | sidebar-header（logo/标题/副标题/版本）+ navGroups 三组导航 + 插件自定义页项 + nav-footer（用户/主题切换/设置）+ 批量导入一级入口（86–91）与二级入口（141–146） |
| T6 | `sidebar-resizer` | 150–157 | shell.startSidebarResize，仅 home tab |
| T7 | `main.main-content` | 158–212 | content-header（仅 currentViewOwnsHeader=false 页面，160–166）+ page-content（背景变量 168–174）+ plugin-view（176–181）+ router-view（183–189，带 `@filter-data-updated` 死镜像绑定）+ 空态兜底（191–207） |
| T8 | `GlobalAudioPlayer` | 213–217 | App 唯一挂载，组件自持播放状态 |
| T9 | 全局对话框层 | 219–273 | fun-notification、fun-alert、InsertDriveDialog、fun-confirm-dialog、版本 FunModal（ChangelogEntryCard）、批量导入目标分类 overlay（237–250）+ 共享 BatchImportDialog（252–258） |

script 关键事实：

- `created()`（1178–1195）注入 4 个 composable：useAppShell（provide('appShell')）、useBackgroundTasks、useAppUsageTracking、useNavigation。
- `mounted()`（1197–1553）：folder-window 提前返回（1222–1224）；SaveManager 初始化、PageConfigManager 装载、restoreLastView、分类注册表 overlay、缩放监听、tabGetAll 初始化；随后注册监听。
- **匿名 window/IPC 监听（无移除句柄，共 7 处）**：plugin-show-custom-view、custom-app-title-changed、custom-app-subtitle-changed、background-image-changed、safety-key-changed、custom-pages-updated（均 window.addEventListener，注册于 1456–1482 区段与 1554–1556 区段）、`electronAPI.onSafetyKeyTriggered`（空回调占位）。
- **稳定引用监听（有句柄、beforeUnmount 对称清理）**：appearance-changed（_appearanceChangedHandler）、document keydown ESC（_escKeyHandler，含模态守卫）、plugin-navigation-updated、home-open-batch-import（→ batchImportCoordinator.openTargetSelection()）、onAppZoomChanged（removeAppZoomChanged 句柄）。
- **死筛选镜像（B 类卫生项）**：data 的 showFilterSidebar/isFilterSidebarLoading/currentFilterData + methods resetFilterData/updateFilterData/onFilterSelect/onFilterExclude/onFilterClear（向 window dispatch filter-select/exclude/clear/filter-request-update）+ FilterSidebar 组件注册/导入 + 路由 watcher 镜像写入（1346–1385）+ router-view `@filter-data-updated="updateFilterData"`。真实渲染的 FilterSidebar 在 GRV 左辅助区（GRV template 22–30），数据来自 GRV 内部 pageFilterData；App 镜像无任何模板消费者。
- **无消费字段**：navItems（data 472 附近赋值、reloadCustomPages 写入，模板零消费，navGroups 才是消费模型）。
- `currentViewOwnsHeader`（computed）：home/search/favorites/category-center/recent/database/resource-view/category-detail/settings 及全部 pageConfig 自定义页自渲染 AppPageHeader；App 全局 content-header 仅为 messages/help/changelog/users/collections/debug 等未迁移页兜底。
- 批量导入模态治理：`_batchImportPhaseWatcherStop` watcher（1247–1266）按 phase 进出统一 `_setupBatchImportModal/_teardownBatchImportModal`（焦点循环 + 背景隔离 + 焦点恢复）。

### 2.2 GenericResourceView.vue 区域盘点（5412 行）

模板（1–622）区域：

| # | 区域 | 行号 | 内容 |
|---|---|---|---|
| G1 | AdaptiveWorkspaceShell 外壳 | 4–278 | `#header`=AppPageHeader（13–19）；`#left`=FilterSidebar（22–30）；`#main`=LibraryPageFrame>BaseView>资源内容（33–225）；`#right`=详情面板区（含空态提示，至 277） |
| G2 | 资源内容区 | 63–120 | `.resource-content`（拖放宿主 65–72）+ FunGrid>MediaCard 循环（74–104） |
| G3 | 文件夹卡 + 内联展开 | 105–150 区段 | ResourceFolderCard/ExpandableResourceFolderCard + FolderTreeChildren + 文件夹推荐 RecommendationSection |
| G4 | 媒体组模式 | 约 150–200 | MediaGroupCard 网格 + 未分组区 |
| G5 | 查看器层 | 约 300–450 | ComicViewer、小说阅读器 overlay、EPUB v2 overlay（EbookReader+MenuBar+ContentView） |
| G6 | 详情面板右栏 | #right 槽 | DetailPanel + AlbumPagesGrid/FolderVideosGrid/RecommendationSection extra 槽 + 未选中提示 |
| G7 | 对话框群 | 约 450–615 | ResourcesEditDialog×2、ResourceFolderEditDialog、FolderDeleteConfirmDialog、FolderPickerDialog、PathUpdateDialog、ScraperUpdateDialog、BatchAddTagDialog、BatchDeleteTagDialog、BatchDeleteConfirmDialog、CategoryPickerDialog、BookmarkImportDialog、终止确认、GroupCreate/Merge/Split/Detail/AddMember 等 |
| G8 | 组右键菜单 | 619–621 | 内联样式 context menu |

script 关键事实（setup() 829 起，return 4812–5182 共 315 个导出项）：

- props：pageConfig / resourceType / items / **folderWindowScope**（folder-window scoped 模式开关，`isFolderWindow = computed(folderWindowScope !== null)`，831）。
- composable 实例化（setup 内唯一调用点）：useWorkspacePanels（839）、useResourceFolders（900）、useMediaGroups（903）、useDescendantScan（1012）、useFolderTree（1042）、useInlineFolderExpansion（1053）、useFolderRecommendation（1383）、**useResourceCollection（1413，items 写入唯一位置）**、useBatchImportCoordinator（1453，模块单例）、useVideoDuration/useAudioDuration（1468–1469）、**useResourceEnrichment（1482）**、useVideoFolder/Playback/Thumbnail（1488–1490）、useDragAndDrop（1730）、createScopedResourceSaver（1740）、useResourceFolderActions（1800）、useInlineFolderMutationRefresh（1817）、useImagePages（1887）、**useResourceViewers（1897，previewLoader）**、useComicViewerSession（1915）、useGameRunningStore（1961）、useResourceFilter（2228）、useImageCache（3156）、**createResourcePage（3167，注入 detailPanel 控制器）**、useRecommendations×2（4773/4785）、recommendationFeedbackOwner（4791–4810）。
- 保存双轨：普通页 `saveData` → `sqliteSavePageResources(pageId)`（1756–1775）；folder-window scoped → `scopedSaver.saveDirtyResources` 单资源串行保存，禁止整页写。
- 批量导入上下文：`batchImportCoordinator.registerPageContext(pageId, {...})`（1779–1797），folder-window 携带 `targetFolderContext.targetFolderId`。
- 生命周期（setup 内）：onMounted（3991）订阅收藏广播→scoped/normal 装载分支→深链消费（4019）→loadFolders→分页设置→游戏进程结束/截图/时长监听→usage flush；onBeforeUnmount（4079）对称清理全部句柄 + enrichment.dispose + collection.dispose 语义由门禁承接。Options `mounted()`（5291–5308）仅做筛选器首次 extractAllFilters/updateFilterData；Options `beforeUnmount()`（5309–5312）空（监听由 ResourceView.vue 包装层注册清理）。
- 深链：统一 watcher 消费 resource/folder/mediaGroup 深链，带 opId/fingerprint/disposed/busy 守卫（PLAN-033 §3.9 已验证）。
- scoped 模式边界：loadScoped 只取文件夹直接子资源；不加载文件夹列表、不消费深链、不注册主窗口监听、详情推荐 context 强制 null（4763/4779）。

### 2.3 页面与路由现状

- 固定路由：home/search/debug/database/users/messages/settings/help/changelog/collections/recent/category-center/favorites；动态路由由 PageConfigManager + registryCategories overlay 生成，组件为 `components/ResourceView.vue` 包装的 GRV（:key=pageConfig.id）。
- folder-window：`pages/FolderWindowPage.vue` → GRV(:folder-window-scope)，路由 meta.isFolderWindow，App.vue 对该路由整体提前返回（无壳层）。
- HomeView：AppPageHeader + RecommendationSection（useRecommendations，home context）+ 批量导入入口卡 + 最近浏览（ResourceCard + AppStateBlock）；**无三栏外壳、无右栏**。
- SearchView：AppPageHeader + 搜索框 + SearchConditionBar + SearchFacetPanel + AppStateBlock（状态来自 useGlobalSearch）；FavoritesView：AppPageHeader + useCategoryMembers('favorites')；CategoryCenterView：收藏馆卡片（registryCategories overlay）；CategoryResourceView：分类成员网格 + 排序分页。
- SettingsView 已用 AdaptiveWorkspaceShell（左辅助区=设置分类导航）。


---

## 3. D 主题首页文本基准（d-home-target-v1-text-spec.md）逐项责任对照

原 PNG 本轮模型无法读取；按任务补充指令，以 436 行文本规格为**唯一可执行视觉基准**。下表把规格每个结构条款落到三个责任层：**App 壳层 / HomeView 首页 / GRV 资源工作区（及其共享组件）**，并给出第23阶段处置批次（批次编号见 §9）。

| 规格条款 | 结构要求摘要 | 责任归属 | 现状 | 处置批次 |
|---|---|---|---|---|
| §2 三栏构图 | 标题栏 48px + 左导航 ~250px + 中央主区 + 右栏 ~338px | App 壳层（三栏骨架、折叠） | 左导航/折叠已具备（useAppShell）；**全局右栏不存在**——右栏是页面级工作区职责 | B3（导航区组件化）；右栏模型见 §4.2 |
| §4 标题栏 | 蝴蝶结标识 + 应用名 + 窗口按钮；拖拽/双击最大化真实可用 | Electron 主进程 + preload（既有），渲染层只画标识区 | 已存在（非 Web 渲染） | 不在 23 范围改动；B3 保持 |
| §5.1/5.2 左导航容器与项 | 毛玻璃整块、6 主项、选中淡蓝圆角背景、不过密 | App 壳层 AppSidebar | navGroups 已驱动；视觉密度待 24 阶段 | B3 结构；视觉 24 阶段 |
| §5.3 折叠控制 | 半悬浮折叠按钮；收起后角色隐藏/移位；状态唯一 | App 壳层 useAppShell | toggle/宽度/窄态已有；角色联动待 B5/B6 预留挂载点 | B3 + B6 |
| §5.4 左下用户主题卡 | 头像/名称/等级 + 容量条 + 设置按钮；无真实数据时空状态，禁止伪造 | App 壳层 AppSidebar footer（新增子组件） | 现 footer 仅用户/主题/设置三按钮 | B3 结构占位；容量数据接入在后续批次，缺失时必须 AppStateBlock 空态 |
| §6 角色立绘 | 跨栏装饰，不遮挡交互；宽屏完整/中宽收缩/窄窗隐藏；非桌宠 | HomeView 装饰层插槽（仅首页） | 无 | B5 预留 ThemeDecorationSlot；资产 24 阶段 |
| §7 中央标题区 | “我的资源空间” + 右侧铃铛 → 真实消息中心路由 | HomeView 标题区 | HomeView 已用 AppPageHeader（标题所有权在首页） | B5 |
| §8 搜索框 | 首页搜索是导航入口，Enter→/search 并传参，不做全量引擎 | HomeView（导航）+ SearchView（执行） | HomeView 当前无搜索框 | B5 |
| §9 类型筛选胶囊 | 胶囊=路由到对应资源页，不是首页本地过滤 | HomeView（AppChip 导航胶囊） | 无；AppChip 组件已存在 | B5 |
| §10 最近浏览横向玻璃条 | 真实最近记录紧凑横向卡（165×140~200×165），无记录时空状态 | HomeView | 已有最近浏览网格（纵向），需改横向紧凑条 | B5 |
| §11 我的收藏面板 | 标题+更多、普通卡网格（~218×248）、资源包摘要卡（455×120）、空态；无收藏时空态 | HomeView（数据：favorites 分类成员/useFavorites） | FavoritesView 有成员读取链（useCategoryMembers），首页未接入 | B5 |
| §12 右栏 | 封面/名称/类型/评分/Tag/所在文件夹/资源包成员/相似推荐/导入按钮；随选中更新；无选中时引导态 | 页面级工作区右栏（首页实例）；状态 useDetailPanelState/useWorkspacePanels；数据 GRV 同款 composable | HomeView 无右栏 | B6 |
| §13 导入入口 | 右栏底部与首页卡片均只 dispatch 打开事件，不渲染流程 | App 壳层（home-open-batch-import → coordinator） | 事件链已存在（App 1477–1482 → coordinator.openTargetSelection） | B5 接入首页入口；流程本体 B7 |
| §14 资源卡四级层次 | 普通卡/紧凑最近项/资源包摘要卡/推荐行四级尺寸 | 共享卡片族（MediaCard/ResourceCollectionGrid/ResourcePackageCardShell/RecommendationSection） | 组件存在；首页消费面未建立 | B5/B6 |
| §15 自适应 | 800~1100 右栏 overlay、角色收缩；<800 右栏隐藏、导航 hamburger | AdaptiveWorkspaceShell 视口模式（已有 overlay/hidden）+ useAppShell | GRV/Settings 已验证；首页接入时继承 | B6 |
| §16 功能映射表 | 左导航→useNavigation/useAppShell；TabBar→Electron tabs；搜索→SearchView/useGlobalSearch；胶囊→route；最近→activity；收藏→favorites；右栏→useDetailPanelState/useWorkspacePanels；推荐→useRecommendations；导入→useBatchImportCoordinator | 全部指向既有所有者 | 与 §5 状态映射表一致 | 全部批次 |
| §17 阶段边界 | 23 阶段：三栏比例/导航折叠/标题搜索胶囊/最近条/收藏面板/右栏统一/导入入口/卡片层次/空态语义/A/B/D 同骨架可达；24 阶段：角色资产/背景/材质精修/图标构图 | 设计约束 | — | 贯穿 |
| §18 禁止误读 | 非仪表盘/非落地页/非卡片墙/右栏非导入面板/角色非桌宠/背景不压文字/不伪造数据/不绕开守卫 | 设计红线 | — | 贯穿（验收检查项，见 §9 各批次） |

规格 §19 的 8 个必答问题在本报告的落点：Q1→§4.1；Q2→§9 B5；Q3→§4.2 + §9 B6/B10；Q4→§9 B5（四级尺寸表）；Q5→§9 B5/B6（ThemeDecorationSlot 三档视口规则）；Q6→§4.1 GlobalBatchImportHost + §9 B7；Q7→§7；Q8→§10。

---

## 4. 目标信息架构与 App 壳层组件树

### 4.1 核心架构决策（先于组件树）

1. **三栏的“第三栏”不在 App 层。** 右栏（资源详情/Tag/所在文件夹/资源组成员/存储状态/相似推荐）是**页面级工作区**职责：资源页由 GRV 的 AdaptiveWorkspaceShell `#right` 承载（现状已成立），首页/收藏等页面在接入工作区外壳时各自承载。App.vue 永不渲染资源上下文右栏——这与 MASTER-PLAN §4.1“右栏不常驻批量导入、只显示当前资源上下文”以及文本规格 §12/§16 一致，也避免跨页右栏与 GRV 右栏成为双所有者。
2. **App 壳层最终只保留 9 类职责**：启动视觉、窗口级 UI 提示、TabBar 宿主、左导航、主内容路由出口与页面背景、全局音频播放器、全局对话框宿主、批量导入流程宿主、插件视图宿主。页面标题与说明的唯一所有者是**页面组件自身**（经 AppPageHeader）；App 的全局 content-header 是过渡兜底，最终批次退役（§9 B13）。
3. **批量导入永不进入右栏。** 目标分类 overlay + BatchImportDialog 收敛为 App 层独立流程宿主；流程状态唯一所有者是 useBatchImportCoordinator 模块单例；各资源页只注册 import context（现状保持）。
4. **壳层拆分只移动模板与事件接线，不移动状态定义。** 第22阶段已把关键异步状态域收敛到 composable 单一所有者（§5 表），因此每个批次的回滚判据都是“渲染 DOM 结构变化、行为与测试不变”。
5. **folder-window 模式不受壳层重构影响。** FolderWindowPage 独立渲染 GRV(:folder-window-scope)，App.vue 对 isFolderWindow 路由提前返回；任何壳层新组件都必须声明“folder-window 不挂载”或“folder-window 兼容”两种模式之一。

### 4.2 目标 App 壳层组件树

```text
App.vue（编排层：启动链、provide、生命周期总清理；不再内联区域模板）
├─ AppBootOverlay            // T2 启动遮罩（纯展示）
├─ AppZoomHint               // T1 缩放提示（纯展示）
├─ TabBar（既有）             // T3，非 folder-window
├─ AppSidebar                // T4+T5+T6 合并：折叠按钮 + 导航 + resizer
│   ├─ AppBrandMark          // logo（主题 App mark 解析/回退）+ 标题 + 副标题 + 版本
│   ├─ AppNavMenu            // navGroups 渲染（分组/子菜单/批量导入入口/插件项）
│   ├─ AppUserSummaryCard    // 左下主题卡占位（头像/名称/容量或空态/设置按钮）
│   └─ AppSidebarResizer     // useAppShell.startSidebarResize
├─ AppMainArea               // T7：背景变量 + 路由出口 + 插件视图宿主
│   ├─ AppLegacyPageHeader   // 过渡：仅为未迁移页保留；B13 退役
│   ├─ PluginViewHost        // pluginView 渲染
│   └─ <router-view>         // 页面组件自渲染 AppPageHeader
├─ GlobalAudioPlayer（既有）  // T8
├─ GlobalDialogHost          // T9：notification/alert/confirm/InsertDrive/版本模态
└─ GlobalBatchImportHost     // 目标分类 overlay + 共享 BatchImportDialog + 模态治理
```

每个组件的契约：

| 组件 | 职责 | 输入（props/注入） | 输出事件 | 状态所有者 | 生命周期所有者 | 第一批可实施 | 与既有 composable/service 关系 |
|---|---|---|---|---|---|---|---|
| AppBootOverlay | 启动加载视觉 | isLoading, appName | — | App.isLoading | App | 否（B4） | SaveManager 初始化链不动 |
| AppZoomHint | 缩放百分比提示 | visible, percent | — | App 本地 | App（含 timer 清理） | 否（B4） | electronAPI.onAppZoomChanged 监听留 App（稳定引用） |
| TabBar | 标签页列表/激活/关闭/新建 | — | tabs-changed(hasTabs, activeTabId) | TabBar 自身（electronAPI.tabGetAll/onTab*） | TabBar | 否（保持现状） | 无 |
| AppSidebar | 左导航容器：可见性/宽度/窄态/折叠按钮 | navGroups, footerItems, pluginItems, version, themePackId, sidebarVisible, isNarrow, styles | navigate(id), toggle-sidebar, open-batch-import, open-plugin-page(id) | useAppShell（布局）+ App（数据投影，B3 内提取 useNavCatalog） | App（beforeUnmount dispose shell） | 否（B3） | useAppShell 唯一布局所有者；useNavigation 唯一导航动作 |
| AppBrandMark | 应用标识/主题标识/标题/副标题/版本 | themeAppMarkUrl, customAppTitle/Subtitle, version, fallback | logo-click, logo-error | App 本地（isLogoClicked/themeAppMarkFailed） | App | 否（B3） | themeRuntime.resolveThemeAppMark |
| AppNavMenu | 导航项渲染（含批量导入一级/二级入口） | groups, themePackId | navigate, open-batch-import, open-custom-page | 无自身状态（纯展示） | 随 AppSidebar | 否（B3） | 图标经 iconRegistry/AdaptiveThemeIcon |
| AppUserSummaryCard | 个人空间摘要（容量或空态） | capacityData 或 null, theme | open-settings | 后续批次接入真实容量服务；缺失时强制空态 | 随 AppSidebar | 否（B3 占位） | 禁止伪造数值（规格 §5.4） |
| AppMainArea | 主内容：背景、路由出口、插件视图、过渡页头 | backgroundImageUrl, pluginView, legacyHeaderModel | filter-data-updated（过渡保留→B2 移除） | App.backgroundImageUrl（appearance 广播） | App | 否（B4） | appearanceManager |
| PluginViewHost | 插件自定义视图渲染 | pluginView | close-plugin-view | App.pluginView | App | 否（B4） | PluginManager/PluginNavigationManager |
| GlobalDialogHost | 全局对话框聚合（通知/警告/确认/插盘/版本） | 各 coordinator/state | 各对话框回调 | NotificationService/AlertService/ConfirmService/InsertDriveDialogCoordinator/版本模态 App 本地 | App（模态守卫 _escKeyHandler 保持） | 否（B4） | dialogRegistry |
| GlobalBatchImportHost | 批量导入独立流程 UI（目标分类 overlay + 共享对话框 + 焦点治理） | coordinator.state | close/confirm/phase 变化 | useBatchImportCoordinator 单例 | App（phase watcher 迁入本组件，_setup/_teardown 模态治理随之迁移） | 否（B4） | BatchImportService、folderCreateImportFlow 不动 |

**窗口级监听器与快捷键的最终归属（B1 先行治理）**：全部留 App 编排层，但必须 100% 稳定引用 + beforeUnmount 对称清理；任何新壳层子组件若需窗口监听，必须在自身 onBeforeUnmount 清理并在报告登记。页面级标题与说明唯一所有者：页面组件（AppPageHeader）；过渡期 App content-header 仅服务未迁移页面清单（messages/help/changelog/users/collections/debug），B13 完成迁移后删除。


---

## 5. GenericResourceView 工作区信息架构（目标组件树）

拆分原则：**GRV 保留为工作区编排层（ResourceWorkspaceShell）**——持有 composable 实例化、props 契约、folder-window 分支、保存策略与生命周期接线；把 622 行模板按区域迁入子组件。所有异步门禁（collection/enrichment/preview/comic-session/favorite-broadcast/deep-link）保持在现所有者处，子组件只接收 props/emits。

```text
GenericResourceView.vue（编排层，保留 defineComponent+setup）
└─ AdaptiveWorkspaceShell（既有，#header/#left/#main/#right）
   ├─ #header: WorkspacePageHeader        // G1 头部（AppPageHeader 包装）
   ├─ #left:   WorkspaceFilterRail        // G1 左辅助区（FilterSidebar + 数据桥）
   ├─ #main:   LibraryPageFrame（既有）
   │   └─ ResourceWorkspaceContent
   │       ├─ WorkspaceToolbar            // BaseView 的工具栏+分页包装（GameToolbar+fun-pagination）
   │       ├─ ResourceCollectionArea      // 网格/列表：FunGrid + MediaCard + 拖放宿主
   │       ├─ FolderSection               // 文件夹卡 + 内联展开（FolderTreeChildren）+ 文件夹推荐位
   │       ├─ MediaGroupSection           // 媒体组模式网格 + 未分组区
   │       ├─ CollectionStateLayer        // 空/错/加载（AppStateBlock/fun-empty-state 语义统一）
   │       └─ WorkspacePagination         // 底部/列表模式分页
   ├─ #right:  WorkspaceContextPanel      // 右栏整体
   │   ├─ ContextEmptyHint                // 未选中引导
   │   ├─ DetailPanel（既有）+ extra 槽
   │   │   ├─ AlbumPagesGrid / FolderVideosGrid（类型化预览扩展）
   │   │   └─ RecommendationSection（详情推荐）
   │   └─ StorageStatusRow                // 可用性/移动硬盘状态（经 ResourceAvailabilityService 派生）
   ├─ ViewerHost                          // G5：ComicViewer + 小说/EPUB overlay（全屏层）
   ├─ ResourceDialogHost                  // G7 全部对话框 + 组右键菜单
   └─ （拖放：useDragAndDrop 宿主保留在 ResourceCollectionArea 根节点）
```

各拟拆组件契约（本轮设计冻结 props/emits 面；实施批次可按 §9 顺序微调命名，但不得扩大状态面）：

| 拟拆组件 | 迁入模板片段 | 必需 props | 必需 emits | 留在 GRV 编排层的状态 | 继续由既有 composable 拥有的状态 | 禁止复制的逻辑 | 卸载/异步门禁保持 | folder-window 兼容 |
|---|---|---|---|---|---|---|---|---|
| WorkspacePageHeader | GRV 13–19（#header 槽） | title/description/icon | — | pageHeaderTitle/Description/Icon computed | — | 图标受信解析（resolveIconKey 唯一） | 无异步 | 同主窗口（scoped 模式同样显示页头） |
| WorkspaceFilterRail | GRV 22–30（#left 槽） | filters, isLoading | filter-select/exclude/clear | pageFilterData/pageFilterLoading 镜像 | useResourceFilter（filterComposable） | handleFilterEvent 动态方法分派（唯一实现留 GRV Options methods） | 无异步 | scoped 模式保持现状：FilterSidebar 在 scoped 下无数据发布（collection.loadScoped 不触发 extractAllFilters） |
| WorkspaceToolbar | BaseView 6–38 的 GameToolbar+fun-pagination 包装 | toolbarConfig, searchQuery, sortBy, scale, isMultiSelectMode, paginationConfig | add-item/add-folder/import-bookmark/button-click/search/sort-*/update:scale/toggle-multi-select/page-change | searchQuery/sortBy/scale | usePagination/useDisplayLayout（经 createResourcePage） | createToolbarConfig/createEmptyStateConfig | 无异步 | scoped 模式工具栏按钮按 pageConfig.toolbar 现状渲染 |
| ResourceCollectionArea | GRV 63–120（.resource-content + FunGrid + MediaCard 循环） | paginatedItems, viewMode, scale, layout 参数, isMultiSelectMode, selectedItems, resourceType, isElectronEnvironment | item-click(showDetail)/contextmenu/action/toggle-select/tag-click + drop 事件族 | isDragOver 等拖放状态 | useDragAndDrop、useDisplayLayout | getFileExists/isResourceRunning 派生（唯一实现留 GRV，经 props 计算函数传入或注入） | 卡片不持有定时器；运行状态来自 gameRunningStore 订阅 | scoped 模式同渲染（items 来自 loadScoped） |
| FolderSection | GRV 105–150 区段（文件夹卡/展开树/文件夹推荐位） | folders, expandedFolderId, expandedChildren*, folderChildCounts, favoritesFilterActive, activeRecommendationFolderId | folder-click/folder-menu-action/expand-import/delete-collapse/unassign/picker-select/rec-toggle | expandedFolderId 等展开状态 | useFolderTree/useInlineFolderExpansion/useFolderRecommendation/useDescendantScan | 展开加载与 mutationRefresh 串行语义 | expansion 的代次守卫在 composable 内，组件卸载经 GRV onBeforeUnmount 链 | scoped 模式整体不渲染（folder-window 不加载文件夹列表——现状保持） |
| MediaGroupSection | GRV 组模式网格 + 未分组区 | mg.groups/ungrouped/loading, viewMode | group-click/group-context | selectedGroup/showGroupContextMenu/pos | useMediaGroups（数据与变更） | 版本冲突/乐观锁语义（mg.* 唯一） | mg 订阅清理经 GRV 卸载链 | scoped 模式按现状（组数据仍按 pageId 可用） |
| CollectionStateLayer | BaseView 空态 + GRV 加载/错误提示 | state(ready/loading/empty/error), emptyStateKind/Config, retry | empty-state-action/retry | isLoadingData/hasLoadedData | useResourceCollection（loading/loaded 唯一） | 空态插画解析（resolveThemeEmptyState 唯一） | 无异步 | 一致 |
| WorkspaceContextPanel | GRV #right 槽全部 | visible, item, type, isRunning, stats, actions, groupData, recommendations, preview 状态 | close/action/update-rating/update-comment/toggle-favorite/tag-click/open-group/rec-* | detailRecContext/folderRecContext computed | useDetailPanelState/useResourceViewers/useRecommendations×2/useImagePages/useVideoFolder 等 | 预览 generation/late-callback 门禁（previewLoader 唯一）；推荐 generation（useRecommendations 内部） | DetailPanel 关闭不反向关右栏（C8 单向契约保持）；onOpened 桥接 setWorkspaceRightOpen(true) 保持 | **scoped 模式右栏推荐 context 强制 null（4763/4779 语义迁入 props 判断，不得放松）** |
| ViewerHost | GRV G5 全部查看器层 | showComicViewer/currentAlbum/pages/currentPageIndex, novel/epub 状态, previewLoading/Error | comic-page-change/close/epub 事件族 | 阅读器本地 refs（showNovelReader 等） | useComicViewerSession（会话唯一）、useTextReading/textReadingService、useArchive | 漫画会话 visible commit/身份拒绝语义 | session.dispose 经 GRV 卸载链 | scoped 模式查看器可用（文件级查看，不涉及页面保存） |
| ResourceDialogHost | GRV G7 全部对话框 + 619–621 组菜单 | 各 dialog visible/载荷 props | 各 confirm/close | 各 show*Dialog 布尔（B11 前留 GRV；B11 可收敛到 dialogHost 本地） | useResourceCRUD（编辑/删除对话框状态经 createResourcePage）、folderActions | 删除守卫链（executeGuardedResourceAction/scopedResourceSaver） | 对话框关闭不得残留焦点循环（沿用 modalFocus） | scoped 模式：整页保存类对话框禁用路径保持（saveData 已分支） |

**绝不能复制的逻辑（红线清单）**：useResourceCollection 的 hydrate/commit/generation；useResourceEnrichment 的 beginBatch/isCurrent/commit/dispose 与 runEnrichmentBatch 唯一执行器；previewLoader 的 generation 与 late-callback 守卫；comicViewerSession 的 visible commit 身份拒绝；深链 opId/fingerprint/busy 守卫；saveData 双轨（整页 vs scoped 串行）；batchImportCoordinator.registerPageContext 的 targetFolderContext 语义；收藏广播 handleFavoriteBroadcast 的幂等。

---

## 6. 状态挂载点映射表

“迁移”列含义：**状态定义不迁移**（第22阶段已收敛）=“否，仅模板挂载位置变化”；确需移动定义时给出批次与接收方。

| # | 状态域 | 当前所有者 | 目标所有者 | 是否迁移 | 迁移批次 | 禁止出现的第二所有者 | 所需回归测试 |
|---|---|---|---|---|---|---|---|
| 1 | 导航（路由动作/lastView） | useNavigation（App created 注入） | 同左 | 否 | — | 任何页面自写 navigateTo/lastView 写入 | round22c2-navigation、round3_navigation |
| 2 | App 壳层展开状态（sidebar 可见/宽度/拖拽） | useAppShell | 同左 | 否 | — | 页面或新组件复制 sidebarVisible/width | round22c3-app-shell |
| 3 | Tab 状态 | TabBar（electronAPI tabs）；App 仅派生镜像 hasTabs/activeTabIsHome | 同左 | 否 | — | 第二个 tabGetAll 轮询者 | TabBar 相关既有测试 + B3 新增壳层冒烟 |
| 4 | 页面资源集合（items/加载标志） | useResourceCollection | 同左 | 否 | — | GRV 之外直写 items.value | round22c6-resource-collection、round22-resource-enrichment-lifecycle |
| 5 | 文件夹树 | useFolderTree | 同左 | 否 | — | FolderSection 自持树状态 | folder-tree 相关既有测试 |
| 6 | 内联展开 | useInlineFolderExpansion | 同左 | 否 | — | FolderSection 自持展开加载 | folder-window-album-activity、inline expansion 既有测试 |
| 7 | 详情选择（isOpen/selectedItem） | useDetailPanelState | 同左 | 否 | — | WorkspaceContextPanel 自持 open/item | round22c8-detail-panel-state |
| 8 | 详情预览（generation/late-callback） | useResourceViewers（previewLoader） | 同左 | 否 | — | DetailPanel/预览子组件自持 generation | round22c9-preview-request-boundary |
| 9 | 媒体组数据 | useMediaGroups | 同左 | 否 | — | MediaGroupSection 自持组列表 | media-group-ui-integration 等 |
| 10 | 推荐 | useRecommendations×2 + useFolderRecommendation + recommendationFeedbackOwner | 同左 | 否 | — | 首页/右栏各自 new 第二套推荐状态（首页 B5 必须注入 context 复用同一 composable） | recommendation-* 系列、round5b-fix5-folder-window-rec |
| 11 | 漫画查看器会话 | useComicViewerSession | 同左 | 否 | — | ViewerHost 自持 pages/currentPageIndex | comic-viewer-session |
| 12 | 小说/PDF/TXT/EPUB 查看器状态 | GRV 本地 refs（showNovelReader 等） | 仍留 GRV 编排层（ViewerHost 只收 props） | 否（第25阶段统一查看器会话时才迁移） | — | ViewerHost 子组件内部复制阅读器状态 | text/epub 相关既有测试 |
| 13 | 视频与音频 | useVideoFolder/Playback/Thumbnail（GRV 实例）+ GlobalAudioPlayer 自持播放 | 同左 | 否 | — | 右栏复制播放状态 | video folder/playback 既有测试 |
| 14 | 游戏运行状态 | useGameRunningStore（窗口级 Pinia）+ GRV 本地计时（gameInitialPlayTimes/playtimeUpdateTimer） | store 不动；本地计时留 GRV 编排层 | 否 | — | 卡片组件自持运行态 | round22c1-game-running-ownership |
| 15 | 批量导入 | useBatchImportCoordinator 单例 + 各页 registerPageContext | 同左；UI 宿主迁 GlobalBatchImportHost（B4） | UI 迁移，状态否 | B4 | 页面级第二个 coordinator 实例 | fix1-batch-import-overlay、batch-import 系列 |
| 16 | 收藏广播 | favoriteService + GRV onFavoriteChanged 订阅 | 同左 | 否 | — | 首页/右栏各自订阅后重复写 items | favorites 相关测试 + B5/B6 新增首页收藏测试 |
| 17 | 深链 | GRV 统一深链 watcher（opId/fingerprint/disposed/busy） | 留 GRV 编排层 | 否 | — | 子组件解析 route.query | deep-link 相关既有测试 |
| 18 | 页面富集任务 | useResourceEnrichment 门禁 + GRV runEnrichmentBatch 唯一执行器 | 同左 | 否 | — | 任何子组件调度六类作业 | round22-resource-enrichment-lifecycle |
| 19 | 筛选数据 | useResourceFilter（filterComposable）+ GRV pageFilterData 渲染镜像 | 同左；**App 死镜像在 B2 删除** | App 镜像删除 | B2 | App 恢复第二份筛选镜像；ResourceView 包装层恢复全局 filter 事件桥 | round4c-shell、GRV 筛选相关测试 |
| 20 | 右侧工作区开关 | useWorkspacePanels（GRV/SettingsView 各自实例） | 同左；首页 B6 新增首页实例 | 新实例（非迁移） | B6 | 全局单例右栏开关；DetailPanel 反向关闭右栏 | round4c-shell、round5b-fix2-theme + B6 新增 |


---

## 7. 第22阶段遗留卫生项归属（伴随壳层拆分清理，不单独扩大为重写）

| 卫生项（PLAN-033/ACCEPT-035 登记） | 现状定位 | 归属批次 | 清理方式与边界 |
|---|---|---|---|
| App.vue 匿名 window/IPC 监听（7 处） | B 类：根组件每渲染进程挂载一次，无累积泄漏，但阻碍壳层拆分 | **B1（第一实施批次）** | 全部转稳定引用字段 + beforeUnmount 对称清理；不改回调行为与注册时机 |
| App.vue 死筛选镜像（showFilterSidebar/isFilterSidebarLoading/currentFilterData + reset/updateFilterData + onFilterSelect/Exclude/Clear + FilterSidebar 注册 + 路由 watcher 镜像写入 + router-view @filter-data-updated + filter-request-update dispatch） | B 类：无模板消费者 | **B2** | 删除 App 侧镜像与事件分派；同步删除 components/ResourceView.vue 包装层的全局 filter-select/exclude/clear/filter-request-update 监听桥（其唯一分派方即 App 死镜像）；GRV 内 publishFilterData 的向上 emit 保留（GRV 本轮不动），在 B8 触碰 GRV 时一并移除 |
| navItems 等无消费字段 | data 赋值 + reloadCustomPages 写入，模板零消费 | **B2** | 删除字段与写入；navGroups 为唯一导航模型 |
| 旧页面标题/说明重复（App content-header vs 页面 AppPageHeader） | 双份标题来源，currentViewOwnsHeader 名单划分 | **B3 冻结名单 + B13 退役** | B3 把 content-header 限定为过渡组件 AppLegacyPageHeader 并锁定未迁移页清单；B13 完成 messages/help/changelog/users/collections/debug 迁移后删除 |
| 已废弃模板适配层 | ① components/ResourceView.vue 全局筛选事件桥（随 B2 删除）；② GRV showDetailModal computed 空态兼容适配（useImageCache 入参）——属第25阶段查看器会话统一前置，不在 23 阶段动 | B2（①）；②保留至第25阶段 | 每项单独回归 |
| 只读派生状态是否应改 computed | 评估结论：hasTabs/activeTabIsHome 由异步 tabGetAll 写入（非纯派生），theme 镜像由广播写入，pageFilterData 由 publish 写入——均**不适合**改 computed；navGroups/themeAppMarkUrl/logoIcon 等已是 computed | B2 记录结论 | 不改动，防止引入行为差异 |

---

## 8. 页面间共享结构与非共享边界

### 8.1 必须共享（单一实现，禁止各页复制）

| 共享结构 | 唯一实现 | 消费页 |
|---|---|---|
| 页面标题/说明/图标 | components/common/AppPageHeader.vue | 全部页面（唯一标题所有者） |
| 空/错/加载状态块 | components/common/AppStateBlock.vue（+ fun-empty-state 插画解析 resolveThemeEmptyState） | Home/Search/Favorites/Category/GRV |
| 工具栏基座 | components/Toolbar.vue（GameToolbar）+ createToolbarConfig | GRV 各资源页（经 BaseView/WorkspaceToolbar） |
| 卡片基座 | MediaCard（资源卡）、ResourceFolderCard/ExpandableResourceFolderCard（文件夹）、ResourcePackageCardShell（资源包摘要壳）、home/ResourceCard（首页紧凑卡） | GRV、首页、收藏 |
| 右栏详情 | DetailPanel + useDetailPanelState + useResourceViewers | GRV（B10）、首页右栏（B6，只读上下文子集） |
| Tag 展示与点击语义 | DetailPanel/MediaCard 的 tag-click → handleTagClick → 搜索递进（tagQueryRoute） | GRV、搜索 |
| 文件夹入口 | ResourceFolderCard/FolderBreadcrumb/FolderTreeChildren + useFolderTree | GRV、folder-window |
| 资源动作 | ResourceActionHandlers + executeGuardedResourceAction | 全消费方（动作语义唯一） |
| 可用性/移动硬盘状态 | ResourceAvailabilityService + StorageBinding 守卫（缺盘/错盘提示正确硬盘） | GRV 卡片/详情、首页右栏（B6 经同一服务派生） |
| 网格/列表密度 | useDisplayLayout（scale 持久化于页面设置） | GRV 全部资源页 |
| 收藏切换 | favoriteService.toggleFavorite + 广播 | GRV、首页、收藏页 |

### 8.2 不得强行共享（避免页面退化为同一仪表盘）

1. **首页中央内容**是“收藏馆叙事”（最近浏览横向条 + 我的收藏面板 + 类型胶囊导航），不得套用 GRV 的 BaseView 工具栏/分页/筛选布局；首页没有工具栏按钮阵列、没有分页器。
2. **分类中心**是展柜式卡片（进入资源为主动作，编辑/排序/隐藏/删除在更多菜单），不得与资源页网格共用卡片尺寸。
3. **搜索页**是条件递进工作流（SearchConditionBar + Facet），结果是异构命中列表（资源/文件夹/Tag），不得渲染成 MediaCard 网格。
4. **收藏页**可复用成员网格，但保留独立标题语义与空态文案，不得成为“另一个资源页”。
5. 右栏在首页是**只读上下文 + 跳转属主页**，在资源页是**可编辑详情 + 页内动作**；两者共用 DetailPanel 渲染核，但动作面不同，禁止把 GRV 的编辑对话框搬到首页。
6. 空状态插画按语义键（illustrationSemantic）每页独立选择，禁止全站同一张图。

---

## 9. A/B/D 主题挂载边界（本轮只设计挂载点，视觉精修属第24阶段）

### 9.1 第23阶段必须统一（结构、尺寸层级、组件状态，A/B/D 共享）

- 三栏骨架与折叠语义（useAppShell + AdaptiveWorkspaceShell 视口模式）。
- 四级卡片尺寸层级：主对象（详情/大卡）> 普通集合卡（~218×248 量级）> 资源包摘要卡（455×120 量级）> 紧凑最近项/推荐行（165×140 量级）；由共享组件的 CSS 类层级实现，主题不得改变层级关系。
- 组件状态视觉语义：选中/悬停/禁用/空/错/加载的统一状态类（tokens.css 变量驱动）。
- AppPageHeader/AppStateBlock/AppChip/DetailPanel 的结构与插槽面。
- 图标语义键体系（iconRegistry + AdaptiveThemeIcon :theme-id）：23 阶段统一键名，24 阶段换图。

### 9.2 第24阶段才处理（角色资产、插图、背景、装饰、视觉精修）

- A/B/D 角色立绘资产、服装变体、表情；主题背景图；卡片材质参数（模糊/圆角/阴影精调）；主题图标构图；空状态插画绘制；左下主题卡头像资产。
- 23 阶段义务：为上述资产**预留挂载点与降级规则**，资产缺失时必须走稳定空态/回退图（themeAppMarkFailed 模式），不得报错或伪造。

### 9.3 共享与独立的具体位置

| 位置 | A/B/D 共享 | 各主题独立 |
|---|---|---|
| 窗口标题栏标识 | 结构 | 主题 App mark（themeAssetContract/themeAssetIndex 冻结索引） |
| 左导航 | 布局/交互 | 图标资产、选中底色 token |
| 中央背景 | 背景变量机制（--bg-image-url，appearance 广播） | 背景图资产（background-image-changed） |
| 首页角色位 | ThemeDecorationSlot 插槽 + 三档视口规则（宽屏完整/中宽收缩/窄窗隐藏） | 角色立绘资产（24 阶段） |
| 空状态 | AppStateBlock 结构与 illustrationSemantic 键 | 插画资产（resolveThemeEmptyState） |
| 卡片 | 尺寸层级类/状态类 | 材质/圆角/强调色 token |
| 右栏 | 结构/字段序 | 材质与点缀色 token |
| CSS 挂载 | styles/base/tokens.css + variables.css | styles/themes/abd.css 等主题文件（24 阶段精修；23 阶段禁止为结构批次改主题 CSS） |


---

## 10. 小批次迁移顺序（语义化标题；禁止同批重构 App.vue 与 GenericResourceView）

总约束：每批只有一个清晰主要所有者；每批可单独测试/Build/回滚判断；每批开始前读取 CURRENT-STATE 与本设计；任何批次发现需要扩大文件面，先更新本设计再实施。

| 批次 | 标题 | 主要所有者 | 允许修改文件 | 禁止触碰 | 验收标准 | 回归测试 | 用户可见变化 |
|---|---|---|---|---|---|---|---|
| **B1** | 第23阶段｜App 壳层窗口监听稳定引用与对称清理 | App.vue 监听生命周期 | src/App.vue + 新增 1 个 spec | GRV、路由、IPC、DB、主题、桌宠、依赖 | 7 处匿名监听全部稳定引用 + beforeUnmount 对称清理；行为零变化；tsc/全量/Build 通过 | 新 spec + 全部 App 相关既有 spec（round22c3/c2/c4/c5、fix3-esc、appearance-*） | 无 |
| B2 | 第23阶段｜App 壳层死筛选镜像与无消费字段清理 | App 筛选镜像域 | src/App.vue、src/components/ResourceView.vue + spec | GRV（其向上 emit 保留至 B8）、其余同上 | 死镜像/死字段/全局 filter 事件桥删除；GRV 左辅助区 FilterSidebar 行为不变 | round4c-shell + GRV 筛选/集合相关 spec | 无 |
| B3 | 第23阶段｜App 壳层导航区域组件化与应用标识收敛 | AppSidebar 组件族 | src/App.vue、新组件（AppSidebar/AppBrandMark/AppNavMenu/AppUserSummaryCard）+ styles/layout/sidebar.scss 仅结构等价迁移 + spec | GRV、页面、主题 CSS 语义 | 导航渲染与交互逐项等价（点击/折叠/宽度拖拽/插件项/批量导入入口）；currentViewOwnsHeader 名单冻结 | round22c3-app-shell、nav-icon-integration、round3_navigation + 新壳层冒烟 spec | 无（DOM 重构） |
| B4 | 第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化 | GlobalDialogHost/GlobalBatchImportHost/AppBootOverlay | src/App.vue、新组件 + spec | GRV、coordinator 状态机 | 通知/警告/确认/插盘/版本模态/批量导入目标 overlay 行为逐项等价；ESC 模态守卫不变；焦点治理不变 | fix1-batch-import-overlay、fix2-modal-focus、fix3-esc-handler-regression + 新 spec | 无 |
| **B5** | 第23阶段｜首页中央内容区按收藏馆结构重建 | HomeView | src/pages/HomeView.vue、（可新增首页专用展示子组件）、i18n 键 + spec | App.vue、GRV、SearchView 执行逻辑 | 标题/搜索入口（Enter→/search 传参）/类型胶囊（路由导航）/最近浏览横向条（真实 activity 数据，空态语义）/我的收藏面板（真实收藏数据，空态语义）/导入入口 dispatch；禁止 KPI/卡片墙/假数据 | home 新 spec + recommendation/activity/favorites 既有回归 | **首个用户可见 UI 变化（本批）** |
| B6 | 第23阶段｜首页右栏上下文栏与选中联动 | HomeView 右栏（useWorkspacePanels/useDetailPanelState 首页实例） | src/pages/HomeView.vue + 共享 ResourceContextPanel 消费 + spec | GRV 右栏、coordinator | 选中最近/收藏项→右栏只读上下文（封面/名称/类型/Tag/所在文件夹/推荐）；无选中→引导态；动作跳转属主页；folder/存储状态经既有服务派生；窄窗 overlay/隐藏规则 | 新 spec + round5b-fix2-theme 视口回归 | 可见 |
| B7 | 第23阶段｜批量导入独立流程步骤对齐 | GlobalBatchImportHost + coordinator UI | src/App.vue（宿主内）、BatchImportDialog.vue、batch-import-overlay.scss + spec | coordinator 状态机契约、BatchImportService | 目标分类→扫描→候选→元数据→确认→摘要链路完整；返回/部分失败语义；永不进右栏 | batch-import 全系列 spec | 可见（流程 UX） |
| B8 | 第23阶段｜资源工作区页头、工具栏与筛选轨组件化 | GRV 编排层（WorkspacePageHeader/WorkspaceToolbar/WorkspaceFilterRail） | src/components/GenericResourceView.vue、新子组件 + spec | App.vue、composable 状态定义、保存双轨 | 三区域模板迁出；工具栏/分页/筛选行为逐项等价；GRV 向上 filter emit 一并删除（B2 尾项） | round4c-shell、round22c6、集合/筛选相关 spec | 无 |
| B9 | 第23阶段｜资源工作区集合展示与空错加载状态组件化 | ResourceCollectionArea/FolderSection/MediaGroupSection/CollectionStateLayer | GRV + 新子组件 + spec | 门禁 composable、保存双轨 | 网格/列表/文件夹内联展开/组模式/空错加载逐项等价；拖放语义不变 | round22c6、folder-window-album-activity、media-group-ui-integration、enrichment-lifecycle | 无 |
| B10 | 第23阶段｜资源工作区右栏详情面板区域组件化 | WorkspaceContextPanel | GRV + 新子组件 + spec | useDetailPanelState/useResourceViewers 契约 | 右栏内容（详情/Tag/文件夹/组成员/存储状态/推荐）逐项等价；C8 单向契约保持；scoped 推荐 null 保持 | round22c8、round22c9、recommendation-ui 系列 | 无 |
| B11 | 第23阶段｜资源工作区对话框宿主与查看器宿主收敛 | ResourceDialogHost/ViewerHost | GRV + 新子组件 + spec | 删除守卫链、漫画会话语义 | 全部对话框与查看器行为逐项等价；焦点/ESC 语义不变 | comic-viewer-session、text/epub、CRUD 相关 spec | 无 |
| B12 | 第23阶段｜分类中心收藏馆卡片与更多菜单收敛 | CategoryCenterView | pages/CategoryCenterView.vue + category 子组件 + spec | registryCategories overlay 数据契约 | 系统/自定义分类同卡片结构；进入资源主动作；编辑/排序/隐藏/删除入更多菜单 | category 相关 spec | 可见 |
| B13 | 第23阶段｜搜索收藏共享结构对齐与全局页头退役 | SearchView/FavoritesView + AppLegacyPageHeader 退役 | pages/* + App.vue（仅删除 content-header）+ spec | 搜索执行链（useGlobalSearch） | 剩余页面全部自渲染 AppPageHeader；App content-header 删除；搜索/收藏共享空错加载与动作语义 | round4a-header-ownership、search/favorites spec | 可见（收尾） |

说明：

1. B1～B4 全部零可见变化，把 App.vue 从 1816 行压到“编排层 + 组件宿主”；B5 起才产生用户可见 UI 变化（**首个可见批次 = B5**）。
2. GRV 系列（B8～B11）与 App 系列（B1～B4）严格交替隔离：任一 GRV 批次的允许文件面不含 App.vue，反之亦然（B13 仅删除 App content-header 单点，且不与 GRV 批次同批）。
3. 批次可依验收反馈调整顺序，但调整必须回写本文件与 CURRENT-STATE；B1 永远是第一实施批次（最小、零可见、为后续全部批次建立监听纪律）。
4. 与 MASTER-PLAN §8 的映射：B1～B4+B5+B6+B7 = Round 23A（壳层/首页/导入入口）；B7 深度 = Round 23B；B12 = Round 23C；B8～B11 = Round 23D；B13 = Round 23E；三主题视觉验收 = Round 23F/第24阶段。阶段边界未变化。

---

## 11. 第一实施批次完整规格（可直接复制到新 DeepSeek 对话）

> 以下为 B1 的完整实施提示词正文。

### 11.1 任务标题

**第23阶段｜App 壳层窗口监听稳定引用与对称清理**

### 11.2 根因与目标

根因：App.vue（1816 行，Options API）mounted 中仍有 7 处匿名 window/IPC 监听无移除句柄：
`plugin-show-custom-view`、`custom-app-title-changed`、`custom-app-subtitle-changed`、`background-image-changed`、`safety-key-changed`、`custom-pages-updated`（window.addEventListener）与 `window.electronAPI.onSafetyKeyTriggered`（空回调占位）。第22阶段 PLAN-033 审计将其定性为 B 类卫生项（根组件每渲染进程挂载一次，无累积泄漏，但阻碍第23阶段壳层拆分的生命周期审计）。

目标：把 App.vue 全部窗口级监听（含上述 7 处与既有稳定引用监听）统一为“data/实例字段保存稳定函数引用 → mounted 注册 → beforeUnmount 精确移除”的对称模式；注册时机、回调行为、注册顺序、folder-window 提前返回路径零变化；模板零变化；不新建任何生产组件。

### 11.3 修改文件白名单

1. `green-resources-manager/src/App.vue`（唯一生产文件）
2. 新增测试：`green-resources-manager/src/tests/round23-app-shell-listener-hygiene.spec.ts`
3. 文档：`deepseek-tasks/CURRENT-STATE.md` 同步 + 本轮结果报告

### 11.4 禁止修改范围

GenericResourceView.vue、components/* 其余全部、pages/*、router、IPC/preload/electron、数据库与 SaveData、主题 CSS 与视觉资产、桌宠冻结区（pet-main.ts/pet-styles.scss/components/pet/*）、依赖（禁止 npm install/ci）、任何 commit/push/reset/checkout/restore/stash/clean。保留工作树全部既有未提交修改；HEAD 保持 4643cb00e9717c13cdae53de51c5aa62c31c86a2；remote.origin.pushurl=DISABLED、push.default=nothing。

### 11.5 实施要点（组件 API：无新组件；仅 App.vue 内部契约）

1. 为 7 处匿名监听各建稳定引用字段（命名前缀 `_`，与既有 `_appearanceChangedHandler`/`_escKeyHandler` 风格一致）：
   - `_pluginShowCustomViewHandler`（回调体保持原样：pluginView 显示 + 主内容互斥语义）
   - `_customAppTitleChangedHandler` / `_customAppSubtitleChangedHandler`（customAppTitle/Subtitle 赋值语义不变，含空值回退）
   - `_backgroundImageChangedHandler`（backgroundImageUrl 赋值语义不变）
   - `_safetyKeyChangedHandler`（hasSafetyKey 等赋值语义不变）
   - `_customPagesUpdatedHandler`（reloadCustomPages 调用语义不变）
2. `window.electronAPI.onSafetyKeyTriggered`：先检查 preload 返回类型——若返回取消订阅函数，则保存句柄并在 beforeUnmount 调用；若返回 void/undefined，则保留注册（空回调占位语义不变）并在代码注释与结果报告写明“preload 未提供退订句柄，注册一次且根组件生命周期内幂等”。禁止为了让它“可清理”而改 preload。
3. beforeUnmount：在既有清理序列中按注册顺序逆序精确 removeEventListener；每个句柄移除后置 null；与既有 appearance dispose、batch-import watcher stop、backgroundTasks/usageTracking dispose 共存，顺序保持“先 IPC/窗口监听、后 composable dispose”的现状语义。
4. 源码门禁：实施后 App.vue 不得再出现对这 7 个事件名的内联箭头注册（新测试以源码静态检查断言）。
5. folder-window 分支（mounted 1222–1224 提前返回）不得注册上述任何监听——现状即如此，测试断言保持。

### 11.6 行为保持要求（验收红线）

- 事件名、回调体逻辑、注册时机（mounted 内相对顺序）零变化。
- ESC 关闭插件视图、appearance 广播、home-open-batch-import、onAppZoomChanged、tabGetAll 等既有稳定引用监听零改动。
- 批量导入 phase watcher、模态焦点治理零改动。
- 启动链（SaveManager/PageConfigManager/restoreLastView/categoryRegistryOverlay）零改动。

### 11.7 必须补充的测试（round23-app-shell-listener-hygiene.spec.ts）

1. 主窗口挂载后 7 个事件全部以稳定引用注册（源码静态断言：无内联箭头注册这 7 个事件名）。
2. beforeUnmount 对每个 window 监听精确 removeEventListener 一次（mock document/window 或真实 jsdom dispatch 验证卸载后回调不再触发、不抛错）。
3. 卸载后再 dispatch 上述事件：App 状态（customAppTitle/backgroundImageUrl/pluginView/hasSafetyKey/pages）不变。
4. folder-window 路由（meta.isFolderWindow）挂载路径不注册这些监听。
5. 挂载/卸载循环两次：无重复注册（dispatch 一次事件，状态只变化一次）。
6. 既有稳定引用监听回归：appearance-changed/ESC/plugin-navigation-updated/home-open-batch-import 行为抽样断言（防止误伤）。
7. onSafetyKeyTriggered 分支：按 preload 实际返回类型断言（有句柄→卸载调用；无句柄→注册一次不重复）。

### 11.8 门禁

- `npx tsc --noEmit --pretty false` exit 0、0 diagnostics。
- 新测试全部通过；定向回归：round22c3-app-shell、round22c2-navigation、round22c4-background-tasks、round22c5-app-usage-tracking、fix3-esc-handler-regression、appearance-startup、appearance-persistence 逐文件通过。
- 标准全量 `npm run test:run`：基线 265 files（新增 1 file 则 266）/0 failed；若仅 recommendation-performance 计时抖动类失败，必须低负载隔离复跑该文件通过并在报告注明（沿用 ACCEPT-034/035 判例）。
- `npm run build` exit 0；`git diff --check` exit 0；本轮无 .js 修改则 node --check 不适用并注明。
- 安全门禁：HEAD/pushurl/push.default 不变；真实 database.db SHA-256=93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D、446464 bytes、UTC mtime 2026-08-12T14:35:13.0684147Z 不变；应用根 Backups 670 files/65863680 bytes/最新 backup-v4-to-v7-2026-08-17T20-23-15.db（UTC 2026-08-17T12:23:15.1894422Z）不变；pet-data.json 不存在；桌宠冻结区 mtime 不变；无 tmp/bak/orig/rej/调试产物。

### 11.9 Git、数据库与桌宠安全约束（原文约束，实施对话必须照抄执行）

私人项目，禁止 commit、push、publish、PR、上传 GitHub、reset、checkout、restore、clean、stash、npm install、npm ci；必须保留工作树全部既有未提交修改；HEAD 必须保持 4643cb00e9717c13cdae53de51c5aa62c31c86a2；remote.origin.pushurl=DISABLED、push.default=nothing；测试只能使用 :memory: 或临时目录数据库，禁止通过应用、SQLite 或测试代码打开真实 SaveData；不得把 resolvedPath 写回数据库；桌宠区域冻结到第29阶段。

### 11.10 完成判据

实施报告必须包含：真实修改文件清单、新测试用例数、定向与全量结果、Build 与 tsc 输出、全部安全门禁证据、零生产代码扩散证明（除 App.vue 与 1 个新 spec 外无生产文件 diff）；**不自行宣称批次通过，等待 Codex 独立验收。**


---

## 12. 风险、兼容性与测试矩阵

### 12.1 主要风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| 壳层拆分改变 DOM 结构导致既有测试选择器失效 | 测试红 | 每批先跑相关既有 spec 建立基线；优先结构等价迁移；选择器断言放在同一批内修正并记录 |
| GRV 模板迁出时破坏 setup return 315 项导出契约 | 行为回归 | B8～B11 坚持“编排层保留全部状态、子组件纯展示”；return 面只减不增，减少必须同步测试 |
| 批量导入模态治理（焦点循环/背景隔离）迁移遗漏 | 焦点丢失 | B4 将 _setup/_teardownBatchImportModal 与 phase watcher 整体迁入 GlobalBatchImportHost，用 fix1/fix2 既有 spec 验证 |
| 首页接入收藏/推荐数据引入第二所有者 | 状态分裂 | B5/B6 强制注入既有 composable（useRecommendations/useFavorites/categoryMembers），禁止新建并行状态；§6 表为验收依据 |
| folder-window scoped 模式被壳层重构误伤 | 独立窗口回归 | 每个 GRV 批次验收包含 folder-window 相关 spec（folder-window-album-activity、round5b-fix5-*）；scoped 语义清单见 §5 表 |
| PERF 计时抖动在全量中偶发失败 | 验收噪声 | 沿用 ACCEPT-034/035 判例：隔离低负载复跑该文件，通过即判定抖动，报告注明 |
| 主题 CSS 被结构批次误改 | 三主题回归 | B1～B13 允许面明确排除 styles/themes/*；tokens 只允许新增变量不允许改语义（如需，单独批次） |

### 12.2 测试矩阵（按批次的最小回归集）

| 批次 | 新增测试 | 必跑既有回归 |
|---|---|---|
| B1 | round23-app-shell-listener-hygiene | round22c3-app-shell、round22c2-navigation、round22c4/c5、fix3-esc-handler-regression、appearance-startup/persistence |
| B2 | round23-app-dead-state-cleanup | round4c-shell、round22c6-resource-collection、GRV 筛选相关 |
| B3 | round23-app-sidebar-components | round22c3-app-shell、nav-icon-integration、round3_navigation、round2a-emoji-gate |
| B4 | round23-global-dialog-hosts | fix1-batch-import-overlay、fix2-modal-focus、fix3-esc、batch-import 系列 |
| B5 | round23-home-core-structure | home/recommendation/activity/favorites 相关 + recommendation-ui 系列 |
| B6 | round23-home-context-panel | round5b-fix2-theme（视口）、round22c8（控制器契约抽样）、favorites 广播 |
| B7 | round23-batch-import-flow-steps | batch-import 全系列、folder-create-import |
| B8 | round23-grv-header-toolbar-rail | round4c-shell、round22c6、round22-resource-enrichment-lifecycle |
| B9 | round23-grv-collection-area | round22c6、folder-window-album-activity、media-group-ui-integration、enrichment-lifecycle |
| B10 | round23-grv-context-panel | round22c8、round22c9、recommendation-ui、round5b-fix5-folder-window-rec |
| B11 | round23-grv-dialog-viewer-hosts | comic-viewer-session、round22c1-*、text/epub/pdf 相关 |
| B12 | round23-category-center-cards | category 系列、registryCategories overlay 测试 |
| B13 | round23-header-ownership-final | round4a-header-ownership、search/favorites spec |

每批另加：tsc、标准全量、Build、git diff --check、§11.8 安全门禁全套。

---

## 13. 零生产代码修改证明

1. 本轮唯一新增文件：`deepseek-tasks/results/23-core-interface-information-architecture-design.md`（本设计报告）；唯一修改的既有文件：`deepseek-tasks/CURRENT-STATE.md`（本任务明确允许的文档同步）。
2. 关键生产文件 mtime 证明本轮零触碰（本轮工作时段为 2026-08-18 约 17:00Z 之后）：
   - `src/App.vue`：2026-08-16T19:31:21Z（早于本轮，且早于 PLAN-033 审计，与审计记录一致）
   - `src/components/GenericResourceView.vue`：2026-08-18T08:27:41Z（PLAN-034 实施的最后修改，早于本轮）
   - `deepseek-tasks/MASTER-PLAN.md`：2026-08-17T17:54:52Z（未修改——本轮批次计划落在既有 Round 23A～23F 边界内，阶段顺序/Round 边界/完成标准均未变化）
3. `git status --porcelain` 共 692 条目：全部为既往阶段未提交修改与 deepseek-tasks 未跟踪目录（含本轮新增报告）；工作树既有未提交修改完整保留。
4. 本轮未新增/修改任何 .vue/.ts/.js/.scss/.css/路由/IPC/数据库文件；未安装依赖；Build 仅按标准流程再生 dist/（git 状态零条目，属构建产物非源码修改）；pretest 的 better-sqlite3 rebuild 为既有脚本行为（rebuild 非 install）。

---

## 14. 完整工程与安全验证结果（本轮真实执行）

| # | 项目 | 命令 | 结果 |
|---|---|---|---|
| 1 | 生产代码零修改 | 本轮写入清单 + mtime 证据（§13） | 通过 |
| 2 | 测试代码零修改 | 本轮写入清单 | 通过（未写 src/tests 任何文件） |
| 3 | App.vue/GRV/MASTER-PLAN 修改状态 | Get-Item mtime + 本轮写入清单 | 三者本轮均未修改 |
| 4 | TypeScript | `npx tsc --noEmit --pretty false` | **exit 0，0 diagnostics** |
| 5 | 标准全量 | `npm run test:run` | 265 files：**5088 passed / 4 skipped / 1 failed**——唯一失败为 `recommendation-performance.spec.ts` PERF-12（6284.54ms vs 6000ms 预算），属已知计时抖动类（与 CURRENT-STATE 记载 PERF-03 6535.64ms 同类）；**低负载隔离复跑该文件：14 passed / 14（含 PERF-12）**，判定为并行全量负载下的计时抖动 |
| 6 | Build | `npm run build` | **exit 0，✓ built in 8.22s**；仅既有 Vite/Sass/chunk 警告 |
| 7 | git diff --check | `git diff --check` | **exit 0**（仅既有 LF/CRLF 提示） |
| 8 | node --check | 本轮无 .js 新增/修改 | 不适用（明确声明） |
| 9 | Git 安全 | `git rev-parse HEAD` / `git config` | HEAD=`4643cb00e9717c13cdae53de51c5aa62c31c86a2`；remote.origin.pushurl=`DISABLED`；push.default=`nothing` |
| 10 | 真实数据库 | `Get-FileHash`/`Get-Item` | SHA-256=`93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime=`2026-08-12T14:35:13.0684147Z`——与基线完全一致 |
| 11 | 应用根 Backups | `Get-ChildItem` 统计 | 670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`——与基线完全一致 |
| 12 | 桌宠 | `Test-Path` + mtime | `pet-data.json` 不存在；冻结区 mtime 不变（pet-main.ts 2026-07-13、pet-styles.scss 2026-08-14、components/pet 2026-08-14） |
| 13 | 临时产物 | 全仓 `*.tmp/*.bak/*.orig/*.rej` 扫描 | 仅 `results/02-result.md.bak`（2026-07-13 历史产物，PLAN-033 §9.5 已登记）；本轮零新增临时/调试产物 |

---

## 15. 交接与声明

1. 本轮为**只读设计**：除本设计报告与 CURRENT-STATE.md 同步外零文件改动；未实施第23阶段任何组件拆分。
2. 下一任务（Codex 验收本设计后）：**按 §11 完整规格执行第一实施批次 B1「第23阶段｜App 壳层窗口监听稳定引用与对称清理」**；设计验收通过前不得开始任何实施批次。
3. 批次序列 B1～B13 见 §10；首个用户可见 UI 变化批次为 B5（首页中央内容区）；App.vue 与 GenericResourceView.vue 永不同批重构。
4. 若 Codex 对本设计任一组件契约、状态映射或批次边界提出反证，先修订本文件与 CURRENT-STATE.md，再进入实施。
5. 长期锚点保持：原生批量文件夹导入与 Tag、文件夹作者/封面/Tag/自定义封面、文件夹新窗口/树形展开/多层嵌套/收藏、Tag 递进搜索与分类中心、相似推荐（资源与文件夹，多命中优先折叠文件夹）、资源组去重与展开、内置查看器+系统默认打开、移动硬盘稳定卷身份与缺盘/错盘提示、删除管理器记录与真实删除分离、桌宠冻结至第29阶段；远程管理/串流/真实删除不属于第23阶段。

（报告结束。等待 Codex 独立验收。）





