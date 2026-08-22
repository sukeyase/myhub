# 第23阶段｜核心首页信息架构与视觉重构实施边界设计

- 日期：2026-08-19
- 设计编号：PLAN-041（审计编号；验收编号待 Codex 分配）
- 性质：**只读设计**。本轮未修改任何生产代码、测试代码、路由、IPC/preload、数据库、主题 CSS、视觉资产或桌宠冻结区；未新增任何 Vue/TS/JS 生产文件；未安装依赖；未实施任何组件拆分或 UI 重建。
- 结论状态：**本设计不自行宣称已验收；等待 Codex 独立验收后才允许开始第一实施小阶段。**
- 前置已验收事实：安全键 IPC 监听退订契约补齐（ACCEPT-039）与 App 壳层窗口监听稳定引用与对称清理（ACCEPT-040）均已通过；本设计只承接其后的首页结构落地，不再重复前置工作。
- 权威基准：`deepseek-tasks/assets/visual-baselines/d-home-target-v1-text-spec.md`（436 行）为不能识图模型的唯一可执行 D 首页视觉规格；`MASTER-PLAN.md` §4/§8 为阶段边界权威。

---

## 0. 本轮交付物与范围

1. 本设计报告：`deepseek-tasks/results/23-core-home-information-architecture-design.md`（新增）。
2. 同步：`deepseek-tasks/CURRENT-STATE.md`（修改；状态改为“首页信息架构设计已完成，等待 Codex 独立验收”）。
3. `MASTER-PLAN.md`：**不修改**。本设计的所有实施小阶段全部落在 §8 既有 Round 23A～23F 边界内；阶段顺序、Round 边界、完成标准均未变化（见 §13）。

**与既有 PLAN-035 / PLAN-035-v2 的关系**：PLAN-035（及 v2）负责「App 壳层 + 资源工作区」的整体边界与安全键契约排序；本设计是它的**首页专项细化**，聚焦首页信息架构、卡片层级、右栏结构与首页系列实施边界。两者共同约束同一第23阶段，冲突时以本文件对首页部分的描述为准、以 PLAN-035-v2 对壳层/GRV 部分为准；任何一处调整都必须同步两份文档与 CURRENT-STATE。

---

## 1. 真实代码盘点（本设计的地基，禁止凭旧记忆推断）

以下行数与引用关系为 2026-08-19 实测（LF-only UTF-8），是职责边界与实施白名单的唯一依据。

| 文件 | 行数 | 当前角色 | 首页重建中是否触碰 |
|---|---|---|---|
| `src/App.vue` | 1974 | 应用壳层：TabBar + 全局左导航 + 主内容 router-view + 全局对话框/通知/音频播放器 + 批量导入协调器宿主 | **首页系列绝不触碰** |
| `src/components/GenericResourceView.vue` | 5713 | 资源工作区（三栏：筛选轨 + 集合 + 右栏详情） | **首页系列绝不触碰** |
| `src/pages/HomeView.vue` | 600 | 当前首页（AppPageHeader + 推荐区 + 导入入口卡 + 最近浏览网格） | **主要改造对象** |
| `src/pages/ResourceView.vue` | 614 | “资源视图”仪表盘（硬盘概览/资源分布），**非**资源集合页 | 不触碰 |
| `src/components/ResourceView.vue` | — | 动态资源页包装，内部挂载 GenericResourceView | 不触碰（GRV 系列另批） |
| `src/pages/FolderWindowPage.vue` | — | 文件夹独立窗口（`isFolderWindow` 路由） | 不触碰 |
| `src/components/ui-shell/AdaptiveWorkspaceShell.vue` | 171 | 三栏工作区外壳（left/main/right 插槽 + 视口模式 + ESC/遮罩）；已被 GRV/FilterSidebar/SettingsView 使用 | 首页**复用**，不改其逻辑 |
| `src/components/library-shell/LibraryPageFrame.vue` | 47 | 页框（header/actions/search/categories/sections/detail 插槽）；已被 GRV 使用 | 复用 |
| `src/components/library-shell/ResourceContextPanel.vue` | 32 | 右上下文栏外壳（header/actions/content/footer 插槽）；**当前 0 引用（未接线）** | 首页接线启用 |
| `src/components/library-shell/ResourceCollectionGrid.vue` | 89 | 集合网格（loading/error/empty + toolbar/item 插槽）；**0 引用** | 可复用 |
| `src/components/library-shell/ResourcePackageCardShell.vue` | 63 | 资源包摘要卡壳（展开/折叠）；**0 引用** | 可复用 |
| `src/components/common/AppPageHeader.vue` | 101 | 页面标题区；12 文件引用 | 复用 |
| `src/components/common/AppStateBlock.vue` | 224 | 空/加载/错误状态块；10 文件引用 | 复用 |
| `src/components/common/AppChip.vue` | 187 | 胶囊；3 文件引用 | 复用（类型胶囊） |
| `src/components/home/ResourceCard.vue` | 379 | 现有首页/最近浏览通用卡 | 首页改造时决定复用或让位 |
| `src/components/DetailPanel.vue` | 1326 | 右栏当前资源详情内容（visible/item/type/onUpdateResource/onToggleFavorite/#extra） | 首页右栏**复用** |
| `src/components/MediaGroupDetailPanel.vue` | 78 | 媒体组详情（**模态对话框**，非右栏） | 不触碰 |
| `src/components/MediaCard.vue` | 2054 | GRV 资源卡（网格/列表） | 不触碰（GRV 系列） |
| `src/components/recommendation/RecommendationSection.vue` | — | 推荐区展示（hits/loading/error/feedback） | 复用 |

**路由契约（不得改变）**：固定路由 `home`→HomeView、`search`、`favorites`、`recent`、`category-center`、`category-detail`→CategoryResourceView、`resource-view`→pages/ResourceView、`folder-window`（`isFolderWindow`）；动态资源页由 `components/ResourceView.vue` 包装 `GenericResourceView.vue`。首页的所有跳转沿用 `useNavigation.navigateTo`、`category-detail` 带参路由、搜索 Tag 语义与 folder-window 契约，**不新增路由、不改 meta 契约**。

**状态所有者（不得迁移/复制）**：
- 全局左导航（可见性/宽度/窄态/拖拽）→ `useAppShell`（唯一实现）。
- 路由导航 + lastView → `useNavigation`（唯一实现）。
- 工作区左右栏开关 → `useWorkspacePanels`（页面级，持久化留给调用方）。
- 详情选中 → `useDetailPanelState`（isOpen/selectedItem + onOpened 单向桥接右栏）。
- 资源集合加载（hydrate/commit/generation）→ `useResourceCollection`。
- 富集任务门禁 → `useResourceEnrichment`。
- 媒体组 → `useMediaGroups`；推荐 → `useRecommendations` / `useFolderRecommendation`；批量导入 → `useBatchImportCoordinator`（模块单例）。

---

## 2. 页面区域树（三栏结构）

首页最终结构是「App 壳层左导航（全局）+ 首页工作区（中央主内容 + 右上下文栏）」。**App 壳层不存在全局右栏**；右栏永远是页面级工作区职责。

```text
App 根（App.vue）
├─ TabBar（标签栏，folder-window 不显示）
├─ 全局左导航栏（仅 activeTabIsHome；useAppShell.sidebarVisible/sidebarWidth）
│   ├─ 品牌标识 + 应用名/副标题 + 版本
│   ├─ 导航菜单（首页/搜索/收藏/分类/资源库/设置）
│   ├─ 批量导入一级入口（action==='batch-import' → coordinator）
│   └─ 左下用户主题卡（角色头像/名称/等级 + 容量条 + 设置入口）
├─ 主内容区 main（marginLeft 随 useAppShell）
│   └─ router-view（首页路由 → HomeView）
│       └─ 首页工作区（AdaptiveWorkspaceShell，无 #left）
│           ├─ header：AppPageHeader（“我的资源空间”）
│           ├─ main：LibraryPageFrame
│           │   ├─ search 插槽：全局搜索框
│           │   ├─ categories 插槽：类型筛选胶囊
│           │   └─ sections 插槽：
│           │       ├─ 最近浏览横向玻璃条（紧凑最近项）
│           │       └─ 我的收藏主面板
│           │           ├─ 普通资源卡（中）
│           │           └─ 资源包摘要卡 / 主资源卡（大）
│           └─ right：ResourceContextPanel（右上下文栏）
│               ├─ 当前资源封面/名称/类型/评分/Tag
│               ├─ 所在文件夹
│               ├─ 资源包成员概览
│               ├─ 相似推荐
│               └─ footer：导入资源入口（启动独立流程）
├─ 全局对话框宿主（通知/Alert/Confirm/插盘/版本模态）
├─ GlobalAudioPlayer
└─ GlobalBatchImportHost（selecting-target overlay + BatchImportDialog）
```

**关键点**：
1. 首页工作区**不提供 `#left` 插槽**（无筛选轨）。AdaptiveWorkspaceShell 对无 left 插槽不渲染左面板与左折叠按钮；类型胶囊承担首页的类型过滤角色。
2. 右栏是首页工作区的 `#right`，其开关由 `useWorkspacePanels.rightOpen` 拥有；选中态由 `useDetailPanelState` 拥有。
3. 全局左导航与首页右栏是**两个独立的所有者**：前者 `useAppShell`（App 级、全局），后者 `useWorkspacePanels`（页面级）。两者折叠互不耦合，窄窗时按不同规则降级（见 §8）。

---

## 3. 组件职责边界

### 3.1 边界总表

| 区域 | 归属组件/所有者 | 职责（只做这些） | 明确不负责 | 是否可被首页系列触碰 |
|---|---|---|---|---|
| App 壳层（TabBar/全局左导航/全局对话框/音频/导入宿主） | App.vue + useAppShell/useNavigation/useBackgroundTasks/useAppUsageTracking/useBatchImportCoordinator | 全局导航、标签、全局对话框、全局通知、应用级窗口/IPC 监听生命周期、批量导入协调器宿主 | 任何页面的资源上下文右栏、资源集合、筛选语义 | **否**（首页系列零触碰） |
| 首页 | pages/HomeView.vue + 首页专用子组件 | 首页工作区三栏骨架、标题、搜索入口、类型胶囊、最近浏览、收藏摘要、右栏选中联动、导入入口 dispatch | 资源页筛选/集合/文件夹树、媒体组编辑器、查看器、保存双轨 | **是（主要对象）** |
| 资源列表（集合/网格/文件夹树/组模式） | GenericResourceView.vue + useResourceCollection/useResourceEnrichment/useResourceFolders/useMediaGroups | 资源读取/水合、网格/列表/组模式、文件夹树、筛选、分页、拖放、保存双轨 | 首页内容、全局导航、批量导入状态机 | 否（GRV 系列另批） |
| 资源详情右栏（内容） | DetailPanel（内容）+ ResourceContextPanel（外壳）+ useDetailPanelState | 选中资源的只读上下文展示：封面/名称/类型/评分/Tag/文件夹/资源组成员/相似推荐 | 媒体组编辑、批量导入流程、磁盘管理 | 首页复用；GRV 系列另批迁移 |
| 资源组 | useMediaGroups + MediaGroupCard/MediaGroupDetailPanel/Group*Dialog | 组列表、成员、主资源、合并/拆分/解散、候选扫描 | 右栏常驻编辑器（右栏只放成员概览） | 否 |
| 相似推荐 | useRecommendations/useFolderRecommendation + RecommendationSection | 按 context（home/detail/folder）查询、折叠同包同夹、反馈 | 资源集合、详情保存 | 首页复用；不改造查询引擎 |
| 分类入口 | useNavigation.navigateToCustomCategory + CategoryCenterView/CategoryResourceView | category-detail 深链、分类中心卡片、进入资源 | 首页收藏面板本身 | 首页仅“调用入口”，不改分类页面 |
| 批量导入入口 | 全局导航项 + 首页右栏 footer 按钮 + 资源页入口 → useBatchImportCoordinator | 仅启动独立流程（目标页选择→扫描→候选→确认→摘要） | 常驻右栏、目标分类器 | 首页仅“dispatch 入口”，流程本体不触碰 |

### 3.2 组件职责（拟新增/接线，首页系列范围内）

| 组件 | 位置 | 职责 | 输入 | 输出/事件 | 状态所有者 |
|---|---|---|---|---|---|
| HomeWorkspaceShell（可内联于 HomeView 或独立） | components/home/ | 组装 AdaptiveWorkspaceShell（无 #left）+ header/main/right 三区 | 无 | 无（纯布局） | useWorkspacePanels + useDetailPanelState |
| HomeSearchBar | components/home/ | 全局搜索入口：输入后沿用既有搜索路由与 Tag 递进语义 | 初始 query | `submit(query)` → navigate 搜索路由 | 搜索路由（既有） |
| HomeTypeChips | components/home/ | 类型筛选胶囊（全部/游戏/视频/漫画/图书/图片/混合包/更多） | 资源类型清单（来自 pageConfig 权威 type） | `select(type)` 驱动收藏面板/最近浏览过滤（首页局部） | HomeView 局部（不复制资源页完整筛选） |
| HomeRecentStrip | components/home/ | 最近浏览横向玻璃条（紧凑最近项：小封面+名+类型·格式+相对时间） | 最近资源（沿用现有 lastAccessed 语义） | `select(resource)` 与选中态联动 | HomeView 局部 + useDetailPanelState |
| HomeCollectionsPanel | components/home/ | 我的收藏主面板（普通资源卡 + 资源包摘要卡） | 收藏/最近数据 | `select(resource)` | HomeView 局部 + useDetailPanelState |
| HomeResourceCard（普通卡） | components/home/ | 170×212 级普通卡：封面/名称/类型·格式/收藏/更多 | resource | `select`/`toggle-favorite`/`more` | 无（受控组件） |
| HomePackageCard（资源包摘要卡） | components/home/ | 255×378 级主卡：标题/混合包标签/主预览/2 成员/查看全部 | group | `select`/`expand` | 无（受控组件） |
| ResourceContextPanel（接线现有 scaffold） | library-shell/ | 右栏外壳：header/actions/content/footer | title/ariaLabel + 插槽 | 无 | 无 |
| 右栏内容区（组装 DetailPanel + 文件夹条 + 组成员概览 + RecommendationSection） | HomeView 或 home/ 子组件 | 选中资源上下文只读展示 | selectedItem | close | useDetailPanelState + useRecommendations(detail context) |

**红线（禁止复制）**：首页系列不得复制 `useResourceCollection` 的 hydrate/commit/generation、不得复制 `useResourceEnrichment` 门禁、不得复制保存双轨、不得复制收藏广播与媒体组 echo 抑制、不得复制 batchImportCoordinator 状态机；只“调用/注入”，不“重写”。

---

## 4. 状态与事件流

### 4.1 状态挂载点（首页系列）

| 状态 | 所有者 | 首页如何接入 | 禁止出现的第二所有者 |
|---|---|---|---|
| 全局左导航可见性/宽度 | useAppShell（App.vue） | 只读使用（不复制） | HomeView 内复制 sidebarVisible |
| 首页工作区左开/右开 | useWorkspacePanels（HomeView 注入） | `rightOpen` 初值 false；无 #left | App.vue 全局右栏状态 |
| 首页选中资源 | useDetailPanelState（HomeView 注入，onOpened 打开右栏） | show(resource)/close() | GRV 的 selectedItem 同域复制 |
| 最近浏览数据 | HomeView 局部（沿用现有 loadAllResources 的 lastAccessed 语义） | 只读 | 新造“最近浏览 IPC” |
| 收藏数据 | 现有 favoriteService/useFavorites 查询链 | 只读 | 新造收藏数据源 |
| 详情推荐 | useRecommendations({context:{kind:'detail',...}}) | 选中后 refresh | 手工拼推荐 |
| 文件夹推荐 | useFolderRecommendation | 选中文件夹/命中文件夹时 | 手工拼推荐 |
| 批量导入流程 | useBatchImportCoordinator（模块单例） | 入口 dispatch（沿用 `home-open-batch-import` 事件或协调器 openFromGlobal） | HomeView 内复制流程状态 |

### 4.2 事件流

1. **选中 → 右栏**：点击普通卡/资源包卡/最近项 → `useDetailPanelState.show(item)` → 状态提交后 `onOpened` 打开 `useWorkspacePanels.rightOpen=true` → 右栏渲染 DetailPanel + 文件夹 + 组成员 + `useRecommendations(detail context).refresh()`。旧异步推荐结果按 operationId/generation 丢弃，不得串到新选中（沿用 C8/C9 门禁语义）。
2. **关闭右栏**：右栏折叠按钮 / ESC / 遮罩（AdaptiveWorkspaceShell 已实现）→ `update:rightOpen=false` → 经单向契约 `closeDetail()`（先关后清 selectedItem，与 useDetailPanelState 契约一致）。
3. **类型胶囊**：`select(type)` 只做首页局部过滤（最近浏览/收藏面板），不写入资源页完整筛选状态；“更多”收纳溢出胶囊（窄窗）。
4. **搜索**：`submit(query)` → 沿用既有搜索路由与 Tag 递进语义，不做首页内嵌结果页。
5. **分类入口**：分类卡/导航 → `useNavigation.navigateToCustomCategory(categoryId)`（`category-detail` 带参路由，失败回落 category-center）。
6. **批量导入**：右栏 footer“导入资源”/全局导航项/资源页入口 → `useBatchImportCoordinator`（目标页选择→扫描→候选→元数据/Tag→确认→摘要），全程独立居中流程，**永不常驻右栏**。
7. **收藏**：收藏按钮即时反馈 + 跨窗口同步（沿用 favoriteService 广播幂等），不重写。

---

## 5. 资源详情 / 资源组 / 相似推荐右栏结构

右栏是**单一 ResourceContextPanel**，自上而下固定分区（D 首页 §10）：

| 分区 | 内容 | 现有实现复用 | 首页系列动作 |
|---|---|---|---|
| 头部 | 关闭按钮（语义=清除当前详情并收起右栏，唯一入口） | AdaptiveWorkspaceShell 右折叠按钮 + DetailPanel close | 明确单一关闭语义 |
| 封面与标题 | 268×182 封面 + 资源名 + “类型 · 平台” + 评分 | DetailPanel（item/type） | 复用 |
| Tag 与更多操作 | 胶囊 Tag + 更多菜单；Tag 点击进入递进搜索/过滤 | DetailPanel tag-click | 复用 |
| 所在文件夹 | 横向玻璃条（文件夹图标 + 路径语义 + 右箭头）→ 进入文件夹上下文 | 现有 folder 语义 | 组装（只读，不操作真实文件系统） |
| 资源包成员 | 标题 + 数量 `1/5` + 圆形成员缩略图 + 当前成员选中环 + 加号（进入成员管理） | useMediaGroups 只读 + 现有成员管理对话框入口 | 组装“成员概览”，编辑器仍走既有对话框 |
| 相似推荐 | 纵向列表（3 项：封面/名称/类型·平台/评分/收藏） | RecommendationSection + useRecommendations(detail) | 复用；同夹/同组多命中优先折叠 |
| footer | “导入资源”大按钮（启动独立流程，非右栏分类器） | useBatchImportCoordinator 入口 | dispatch |

**资源组与右栏的边界**：右栏只放“成员概览 + 加号入口”；完整媒体组编辑器（换主/合并/拆分/解散/添加成员）仍由 `MediaGroupDetailPanel` + `Group*Dialog` 以模态承载，**不得把完整编辑器塞入右栏**（D 首页 §10.5 明确）。

**未选中资源时**（`useDetailPanelState.selectedItem === null`）：右栏显示稳定的引导态（最近查看 / 磁盘状态 / 或保持收起），**不显示批量导入分类器**；磁盘容量若不可得，显示稳定空状态，**不伪造容量数值**（D 首页 §5.4/§18）。

---

## 6. 批量导入独立流程边界

- **唯一所有者**：`useBatchImportCoordinator`（模块单例）+ `BatchImportService`。首页/全局导航/资源页三个入口只做“打开”动作，流程本体、阶段机、错误恢复、部分失败、重复导入说明全部由协调器承载。
- **宿主**：App.vue 的 GlobalBatchImportHost（`selecting-target` overlay + 共享 `BatchImportDialog`）。首页系列**不复制、不迁移**该宿主；首页只触发入口事件/调用协调器。
- **流程顺序（不可变）**：目标分类/页面选择 → 文件/文件夹 → 扫描 → 冲突与分组 → 元数据/Tag → 确认与结果。
- **边界红线**：批量导入**永不常驻右栏**；右栏 footer“导入资源”只是启动入口；右栏收起时，导入仍可从全局左导航项或首页工具栏到达（D 首页 §10.7）。
- **首页系列对导入的唯一改动**：把现有 `batch-import-card` 与右栏 footer 按钮统一为同一入口（dispatch 协调器），删除任何“常驻右栏分类器”式残留；不触碰 coordinator 状态机与 BatchImportService。

---

## 7. 卡片层级关系

对齐 D 首页 §9/§11 的四级尺寸层次，**禁止所有内容同尺寸卡片阵列**：

| 层级 | 卡片 | 目标尺寸（参考） | 主要场景 | 状态与说明 |
|---|---|---|---|---|
| 1 主卡 | 资源包摘要卡（主资源卡） | 约 255×378 | 首页“我的收藏”面板 / 资源列表组模式命中折叠 | 标题 + 混合包标签 + 主预览 + 2 成员缩略 + “查看全部”；单击展开或进详情，不自动播放/启动 |
| 2 普通卡 | 普通资源卡 | 约 170×212 | 首页收藏面板 / 资源页网格 | 封面 62%~68% + 名称 + 类型·格式 + 收藏/更多；选中描边同步右栏 |
| 2 普通卡 | 文件夹卡 | 中等（可展开） | 资源页 / 首页收藏面板（若展示文件夹） | 展开不自动播放/启动；多层嵌套保持上下文 |
| 2 普通卡 | 资源组卡（MediaGroupCard） | 中等 | 资源页 groups 模式 | 进入组详情为模态编辑器，不常驻右栏 |
| 3 紧凑项 | 最近浏览项 | 横向条内 55×60 封面 | 首页最近浏览横条 | 名 + 类型·格式 + 相对时间；不可用显示存储/缺盘状态而非隐藏 |
| 4 列表项 | 相似推荐项 | 50px 方形封面 + 三列 | 右栏相似推荐 | 名称/类型·平台/评分 + 收藏；不可用显示硬盘/离线状态 |
| — 状态块 | 空状态 / 加载状态 / 错误状态 | 全宽 | 各区域数据为空/加载中/加载失败 | AppStateBlock（loading/empty/error + 重试）；语义与资源页共享（MASTER-PLAN §4.2） |

**层级规则**：主卡 > 普通卡 > 紧凑项 > 推荐列表项；角色立绘与背景面积大但对比度受控，不得在交互层级上超过资源内容。

---

## 8. 左右栏折叠与响应式规则

### 8.1 两个左栏、一个右栏的区分

| 栏 | 所有者 | 折叠控件 | 折叠后行为 |
|---|---|---|---|
| 全局左导航 | useAppShell（App 级） | App 侧栏折叠按钮 | 主内容 marginLeft→0；角色装饰隐藏/缩放 |
| 工作区左筛选轨 | useWorkspacePanels.leftOpen（页面级） | AdaptiveWorkspaceShell 左折叠 | 首页不渲染（无 #left）；资源页按需 |
| 工作区右上下文栏 | useWorkspacePanels.rightOpen（页面级） | AdaptiveWorkspaceShell 右折叠 + 关闭 | 中央内容扩展；再次选中是否自动打开由统一工作区状态决定 |

### 8.2 视口阈值（沿用 AdaptiveWorkspaceShell 既有 matchMedia）

| 模式 | 阈值 | 全局左导航 | 首页右栏 | 角色立绘 |
|---|---|---|---|---|
| desktop | >1100px | 展开 | 展开（选中时） | 显示 |
| tablet | 800～1100px | 收窄（isSidebarNarrow） | overlay 弹出（rightOverlay） | 渐隐/缩小 |
| compact | ≤800px | overlay 弹出 | overlay 弹出 | 完全隐藏 |

### 8.3 强制规则

1. 左右栏折叠状态由各自唯一所有者管理，**不得在多个页面复制状态**（D 首页 §5.3/§15）。
2. 窄窗默认收起辅助栏，无横向滚动，标题栏与窗口按钮不冲突（MASTER-PLAN §8 Round 23A）。
3. 角色立绘是**第一个可隐藏的装饰元素**，不得为保留角色压缩资源内容。
4. 卡片宽度在合理范围自适应（auto-fill + minmax），不得无限拉宽或压到元数据不可读。
5. 右栏折叠与“关闭详情”语义必须单一：AdaptiveWorkspaceShell 的右折叠、ESC、遮罩、右栏内关闭按钮都收敛到同一“收起右栏 + 清除详情”契约（useDetailPanelState.close + rightOpen=false），不得出现两个含义相同的关闭入口（D 首页 §10.1）。

---

## 9. A/B/D 主题共用骨架与主题差异边界

### 9.1 共用骨架（第23阶段，主题无关）

- 三栏结构、左右栏折叠状态模型、卡片层级、空/加载/错误状态、右栏分区、批量导入边界、响应式阈值。
- 组件树、状态所有者、事件流、路由契约对 A/B/D 完全一致。
- 颜色/字体/间距/圆角全部经既有设计令牌（`var(--color-*)`/`var(--spacing-*)`/`var(--radius-*)` 等）引用，首页系列**不写死任何主题色值**。

### 9.2 主题差异（第24阶段，不进入首页骨架批次）

- 各主题独立背景（D 蓝白天空湖景 / A 绯雪简约 / B 日代千鹤温馨）、卡片材质与毛玻璃参数、图标构图、角色立绘与服装变体、花叶/蝴蝶结/星光装饰、空状态插画。
- 角色位置按页面功能决定，不固定右侧（D 首页 §6/§16；MASTER-PLAN §4.3）。
- 首页系列只预留**主题资产解析层**的挂载点（角色立绘占位、背景层、装饰槽），第23阶段以 D 结构可达为上限，不提前做三主题精修。

---

## 10. 第23阶段与第24阶段边界

**第23阶段完成（首页部分）**：三栏骨架；首页工作区三栏接入；标题/搜索/类型胶囊；最近浏览横条；我的收藏面板四级卡片层级；右栏资源上下文（详情/文件夹/组成员/推荐）；选中联动与空错加载状态；左右栏折叠与响应式；批量导入独立入口；D 主题结构可达。**不要求**三主题完整资产。

**第24阶段完成**：A/B/D 各自角色资产与服装变体、独立背景/花纹/装饰/封面/空状态插画、更精细玻璃参数/光影/图标构图/动效、三主题核心页面全量视觉验收。第23阶段不得把三主题简化成只换主色，也不得为主题精修阻塞结构落地（D 首页 §17）。

---

## 11. App.vue 与 GenericResourceView.vue 拆分边界

1. **任一实施小阶段，App.vue 与 GenericResourceView.vue 二者至多出现一个在“允许修改”白名单中；两者永不同批。** 这是硬性红线，写入每批“禁止触碰”栏并由验收复核。
2. App 系列批次只迁模板与事件接线，**不迁移状态定义**（第22阶段已收敛的状态所有者全部保留原位）。
3. GRV 系列批次只迁模板区域与子组件，**不迁移 composable 状态定义、不触碰保存双轨、不触碰门禁 composable**（useResourceCollection/useResourceEnrichment/previewLoader/comicViewerSession）。
4. 首页系列（本设计 §12）是**第三家族**：只改 pages/HomeView.vue + 首页专用子组件 + 共享 library-shell/common 组件，白名单同时排除 App.vue 与 GenericResourceView.vue。
5. 三个家族按“首页系列 → App 系列 → GRV 系列”交替推进；每次切换家族都以通过上一次 Codex 验收为前提，并回写本文件与 CURRENT-STATE。

---

## 12. 实施小阶段（语义化标题 · 白名单 · 禁止触碰 · 验收标准）

总约束：每批一个清晰主要所有者；每批可独立测试/Build/回滚；正文标题、实施报告标题、交付标题一律使用“第23阶段｜具体目标”，不使用 C1/C2 类编号作为标题（编号仅作表格定位）。

### 12.1 前置（已验收，不复做）

| 序号 | 标题 | 状态 |
|---|---|---|
| P1 | 第23阶段｜安全键 IPC 监听退订契约补齐 | ACCEPT-039 通过 |
| P2 | 第23阶段｜App 壳层窗口监听稳定引用与对称清理 | ACCEPT-040 通过 |

### 12.2 首页系列（本设计主体；首个用户可见 UI 变化）

| 序号 | 语义化标题 | 主要所有者 | 允许修改（白名单） | 禁止触碰 | 验收标准 | 可见变化 |
|---|---|---|---|---|---|---|
| H1 | 第23阶段｜首页工作区外壳与三栏骨架接入 | pages/HomeView.vue | src/pages/HomeView.vue + 新增 src/components/home/HomeWorkspaceShell.vue（或内联）+ 必要 i18n 键 + 新增 spec + CURRENT-STATE/实施报告 | App.vue、GenericResourceView.vue、styles/themes/*、路由、IPC/DB/SaveData、桌宠冻结区、依赖 | 首页套用 AdaptiveWorkspaceShell（无 #left，含 header/main/right）；右栏初值收起+引导态；全局左导航/路由/meta 零变化；tsc/定向/全量/Build/门禁通过 | 首个可见（仅结构） |
| H2 | 第23阶段｜首页中央内容区重建（标题/搜索/类型胶囊） | HomeView 中央区 | pages/HomeView.vue + 新增 home/HomeSearchBar.vue、home/HomeTypeChips.vue + i18n + spec | App.vue、GRV、styles/themes/*、SearchView 执行链 | 标题由首页自渲染（AppPageHeader）；搜索沿用既有搜索路由与 Tag 语义；胶囊沿用 pageConfig 权威 type、不复制资源页筛选；“更多”收纳溢出；禁止 KPI/卡片墙/假数据 | 可见 |
| H3 | 第23阶段｜首页最近浏览横条与我的收藏四级卡片层级 | HomeView 集合区 | pages/HomeView.vue + 新增 home/HomeRecentStrip.vue、home/HomeCollectionsPanel.vue、home/HomeResourceCard.vue、home/HomePackageCard.vue（复用 ResourcePackageCardShell） + spec | App.vue、GRV、MediaCard、favoriteService 查询链本体 | 最近浏览改横向玻璃条（紧凑项）；收藏面板含普通卡+资源包摘要卡；四级层级成立；不可用显示缺盘/离线而非隐藏；收藏即时反馈+跨窗口同步 | 可见 |
| H4 | 第23阶段｜首页右栏资源上下文栏（详情/文件夹/资源组成员/相似推荐） | HomeView 右栏 | pages/HomeView.vue + 接线 library-shell/ResourceContextPanel.vue + 复用 DetailPanel/RecommendationSection + 新增右栏组装子组件 + spec | App.vue、GRV 的 #right、MediaGroupDetailPanel、useMediaGroups 契约 | 右栏单一 ResourceContextPanel 自上而下承载封面/标题/评分/Tag/文件夹/组成员概览/相似推荐/footer 导入入口；未选中显示引导态或保持收起；同夹同组多命中折叠 | 可见 |
| H5 | 第23阶段｜首页选中联动与空错加载状态收口 | HomeView 状态层 | pages/HomeView.vue + 相关 home 子组件 + 复用 AppStateBlock + spec | App.vue、GRV、useDetailPanelState 契约本体、useResourceCollection 门禁 | 选中→onOpened 打开右栏（先选后开）；关闭→先关后清；旧推荐结果按 opId/generation 丢弃不串台；空/加载/错误/重试语义与资源页共享；不复制任何门禁 composable | 可见（收口） |

### 12.3 App 壳层系列（零可见，紧随首页之后）

| 序号 | 语义化标题 | 允许修改 | 禁止触碰 | 验收标准 | 可见变化 |
|---|---|---|---|---|---|
| S1 | 第23阶段｜App 壳层死筛选镜像与全局 filter 事件桥清理 | src/App.vue、src/components/ResourceView.vue + spec | GRV（其向上 emit 保留至 G1）、其余同 H 系列 | 死镜像/死字段/全局 filter 事件桥删除；GRV 左辅助区 FilterSidebar 行为不变；round4c-shell + 筛选相关回归通过 | 无 |
| S2 | 第23阶段｜App 壳层导航区域组件化与应用标识收敛 | src/App.vue + 新组件 AppSidebar/AppBrandMark/AppNavMenu/AppUserSummaryCard + styles/layout/sidebar.scss 结构等价迁移 + spec | GRV、页面、主题 CSS 语义 | 导航渲染与交互逐项等价；currentViewOwnsHeader 名单冻结；round22c3-app-shell/nav-icon/round3-navigation + 新壳层冒烟通过 | 无 |
| S3 | 第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化 | src/App.vue + 新组件 GlobalDialogHost/GlobalBatchImportHost/AppBootOverlay + spec | GRV、coordinator 状态机 | 通知/警告/确认/插盘/版本模态/批量导入目标 overlay 逐项等价；ESC 模态守卫与焦点治理不变 | 无 |

### 12.4 资源工作区（GRV）系列（与 App 系列严格交替，不同批）

| 序号 | 语义化标题 | 允许修改 | 禁止触碰 | 验收标准 | 可见变化 |
|---|---|---|---|---|---|
| G1 | 第23阶段｜资源工作区页头/工具栏/筛选轨组件化 | src/components/GenericResourceView.vue + 新子组件 + spec | App.vue、composable 状态定义、保存双轨 | 三区域模板迁出；工具栏/分页/筛选逐项等价；GRV 向上 filter emit 一并删除 | 无 |
| G2 | 第23阶段｜资源工作区集合展示与空错加载状态组件化 | GRV + 新子组件（接线 ResourceCollectionGrid 等）+ spec | 门禁 composable、保存双轨 | 网格/列表/文件夹内联展开/组模式/空错加载逐项等价；拖放语义不变 | 无 |
| G3 | 第23阶段｜资源工作区右栏复用共享资源上下文面板 | GRV + 新子组件 + spec | useDetailPanelState/useResourceViewers 契约 | 右栏内容逐项等价；C8 单向契约保持；scoped 推荐 null 保持 | 无 |
| G4 | 第23阶段｜资源工作区对话框宿主与查看器宿主收敛 | GRV + 新子组件 + spec | 删除守卫链、漫画会话语义 | 对话框与查看器行为逐项等价；焦点/ESC 语义不变 | 无 |

### 12.5 收尾系列

| 序号 | 语义化标题 | 允许修改 | 禁止触碰 | 验收标准 | 可见变化 |
|---|---|---|---|---|---|
| T1 | 第23阶段｜批量导入独立流程与右栏入口深度对齐 | src/App.vue（宿主内）、BatchImportDialog.vue、batch-import-overlay.scss + spec | coordinator 状态机契约、BatchImportService | 目标分类→扫描→候选→元数据→确认→摘要完整；永不进右栏 | 可见 |
| T2 | 第23阶段｜分类中心收藏馆卡片与更多菜单收敛 | pages/CategoryCenterView.vue + category 子组件 + spec | registryCategories overlay 数据契约 | 系统/自定义分类同卡片结构；进入资源主动作；编辑/排序/隐藏/删除入更多菜单 | 可见 |
| T3 | 第23阶段｜搜索收藏共享结构对齐与全局页头退役 | pages/SearchView.vue、pages/FavoritesView.vue + App.vue（仅删 content-header）+ spec | 搜索执行链（useGlobalSearch） | 剩余页面全部自渲染 AppPageHeader；App content-header 删除；搜索/收藏共享空错加载与动作语义 | 可见（收尾） |

**顺序约束**：P1→P2（已完成）→ H1→H5（首页主体，首个可见）→ S1→S3 → G1→G4 → T1→T3。H 系列内部按 H1→H5 顺序；S 与 G 严格分属不同家族、永不同批；任何批次扩大文件面须先修订本文件再实施。

---

## 13. 与 MASTER-PLAN Round 23A～23F 的映射

| 本设计批次 | 归属 Round |
|---|---|
| P1/P2 | Round 23A（应用外壳卫生前置，已完成） |
| H1～H5 | Round 23A（首页结构） |
| S1～S3 | Round 23A（壳层） |
| G1～G4 | Round 23D（资源页与文件夹树） |
| T1 | Round 23B（批量导入） |
| T2 | Round 23C（分类中心） |
| T3 | Round 23E（搜索收藏） |

结论：本设计未改变第23～29阶段的边界、顺序或完成标准，MASTER-PLAN 无需修改。

---

## 14. 风险与回滚

| 风险 | 影响 | 缓解 |
|---|---|---|
| 首页套用 AdaptiveWorkspaceShell 改变既有页面布局 | 首页回归 | H1 零业务逻辑、仅结构接入；定向 + 全量回归 + 可见性人工核对 |
| 右栏选中联动破坏 useDetailPanelState 单向契约 | 串台/残留 | H5 严格沿用 show/close/dispose 契约，不复制状态；C8 回归 |
| 卡片层级误退化为同尺寸卡片墙 | 视觉失败 | H3 验收标准明确四级层级 + 禁止卡片墙 |
| 批量导入入口污染右栏 | 违反产品决策 | H4/T1 双门禁：右栏只放入口、流程本体归 GlobalBatchImportHost |
| 主题 CSS 被结构批次误改 | 三主题回归 | 白名单明确排除 styles/themes/* |
| PERF 计时抖动 | 验收噪声 | 沿用 ACCEPT-034/035 判例：隔离低负载复跑，通过即判定抖动并在报告注明 |

回滚：每批独立可回滚（git diff 仅限该批白名单文件）；禁止 commit/push/reset/checkout/restore/stash/clean；回滚通过重新编辑被改文件完成。

---

## 15. CURRENT-STATE 下一任务

本轮完成后，CURRENT-STATE 状态写为：**首页信息架构设计已完成，等待 Codex 独立验收**。

- 下一任务：等待 Codex 独立验收 PLAN-041；通过后执行 H1「第23阶段｜首页工作区外壳与三栏骨架接入」。
- H 系列五批通过前，不得开始 S/G/T 系列；任何时刻不得同批重构 App.vue 与 GenericResourceView.vue。
