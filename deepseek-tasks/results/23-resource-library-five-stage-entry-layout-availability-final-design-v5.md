# 第23阶段｜五阶段资源库实施计划入口接线、布局等价与可用性状态定稿（v5）

- 任务类型：设计返工（只读）
- 日期：2026-08-29
- 设计编号：PLAN-106 修订 v5（对应 ACCEPT-135 不通过后的返工；五阶段压缩结构已由 ACCEPT-135 认可并固定，本轮不得恢复十四阶段，也不得改变五个大阶段数量）
- 前序（保留为历史记录，本修订不再以其为实施依据）：PLAN-106 原始、ACCEPT-132、v2、ACCEPT-133、v3、ACCEPT-134、v4、ACCEPT-135。
- 结论状态：**不自行宣称修订已通过；等待 Codex 独立复验。通过前不得实施阶段一，也不得实施任何阶段。**
- 本轮性质：只修订设计报告、CURRENT-STATE、MASTER-PLAN 状态说明和错误账本；**未修改任何生产代码、测试、配置、路由、IPC、数据库、主题或视觉资产。**

---

## 0. 本轮先行报告与真实取证

### 0.1 git status --short --branch
```
## main...origin/main [ahead 49, behind 462]
 M deepseek-tasks/CURRENT-STATE.md
 M deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md
 M deepseek-tasks/MASTER-PLAN.md
 m green-resources-manager/src/fun-ui
?? deepseek-tasks/results/23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2-codex-acceptance.md
?? deepseek-tasks/results/23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2.md
?? deepseek-tasks/results/23-resource-library-grv-coordinator-progressive-presentation-cross-route-state-design-v3-codex-acceptance.md
?? deepseek-tasks/results/23-resource-library-grv-coordinator-progressive-presentation-cross-route-state-design-v3.md
?? deepseek-tasks/results/23-resource-library-real-grv-wiring-folder-grid-coexistence-design-v4-codex-acceptance.md
?? deepseek-tasks/results/23-resource-library-real-grv-wiring-folder-grid-coexistence-design-v4.md
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design-codex-acceptance.md
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md
```

### 0.2 GenericResourceView.vue 独立重新取证（完整命令与输出）
| 指标 | 结果 | 命令 |
|---|---|---|
| `Get-Content .Count` | **5412** | `$c = @(Get-Content 'green-resources-manager/src/components/GenericResourceView.vue'); $c.Count` → 5412 |
| `Measure-Object -Line` | **5058** | `(Get-Content '...' | Measure-Object -Line).Lines` → 5058 |
| LF 终止符计数 | **5713** | `[regex]::Matches([IO.File]::ReadAllText('...'), '\n').Count` → 5713 |
| 按 LF split | **5714** | `([IO.File]::ReadAllText('...') -split '\n').Count` → 5714 |
| bytes | **241621** | `(Get-Item '...').Length` → 241621 |
| SHA-256 | **A5F09E4E950615F35395E27A83E3007251558D9D11BE494A2B4E8091C57E91D6** | `(Get-FileHash -Algorithm SHA256 '...').Hash` |
| CRLF 计数 | 0 | `[regex]::Matches(..., '\r\n').Count` → 0（全 LF） |

**取证陈述（不回避差异）**：与任务给定基准一致的是 LF=5713、split=5714、bytes=241621、SHA-256=A5F09E…。**但是**当前环境 `Get-Content .Count` 返回 **5412**（且 `Measure-Object -Line` 返回 5058），与任务基准所述“Get-Content 行数：5713”不一致。本报告按“行终止符（LF）计数 = 5713”作为“5713 行”口径（与 Codex 一致），并原样记录 `Get-Content`=5412、`Measure-Object`=5058 的真实输出；**不将其解释为“计数差异”而掩盖**，交付 Codex 复核。若 Codex 在其环境测得 Get-Content=5713，则以 Codex 为准并回填本报告差异说明。

### 0.3 其余安全基线
HEAD=`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`；origin.pushurl=`DISABLED`；push.default=`nothing`；database.db SHA-256=`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`；主 Backups 670 / 65863680；pet-data.json 不存在；`src/fun-ui` 为用户既有脏子模块，未触碰。

---

## 1. 当前真实入口与所有权复扫

- **十类类型路由**（/games、/images、/novels 等）与 **FolderWindowPage** 由 `GenericResourceView.vue` 协调（GRV=5713 行 / 241621 bytes / SHA A5F09E…）。GRV 直接拥有 `useResourceCollection`、筛选/分页、`useResourceFolders`、`useMediaGroups`、运行状态、查看器、拖拽、资源动作、路径修复、书签/刮削/批量、资源组事务与大量对话框开关。
- **阶段二类型胶囊的真实入口**：十类类型页的 `LibraryPageFrame` 位于 GRV 模板（`#main` 内），其 `#categories` 槽当前**未被使用**（GRV 模板只有 `#header` 的 AppPageHeader、`#left` 的 FilterSidebar、`#main` 的 LibraryPageFrame→BaseView、`#right` 的 DetailPanel）。故类型胶囊必须经 GRV 的 `#categories` 槽接入，阶段二必须把 `GenericResourceView.vue` 列入允许文件。
- **左栏**：GRV `AdaptiveWorkspaceShell` 的 `#left` 槽当前只渲染 `FilterSidebar`；无专用文件夹树列。
- **中央集合**：GRV 网格 `FunGrid`（mode=auto-fill）同时承载资源 `MediaCard` + 文件夹 `ExpandableResourceFolderCard` + 递归 `FolderTreeChildren` + 顶层/递归 `RecommendationSection`；`.resource-content` 为拖拽容器（GRV 持有 drop/dragover/enter/leave + `isDragOver`）。
- **可用性**：GRV 仅有 `getFileExists`/`fileExists`；真实异步可用性探测状态（availability/probing/driveHint/generation/request id/alive/dispose）在 `HomeResourceContextContent.vue`（已读：`HomeAvailabilityProbeInput`=resourcePath/storageBinding/isWebsite；`availabilityState=reactive({status,probing,driveHint})`；`availabilityGeneration/availabilityProbeRequestId`；`alive`；`runAvailabilityProbe`；`resolveResourceAvailability`；`driveHintOf`；`mapResolveResult`；`hasProbeInput`）。
- **证据等级**：上述均来自真实源码区段阅读，非旧报告推测。


---

## 2. ACCEPT-135 阻断项关闭矩阵

| ACCEPT-135 阻断 | 关闭方式（对应章节） | 关联错误 |
|---|---|---|
| P1-1 阶段二漏掉类型页胶囊 GRV 接线 | §7：阶段二白名单加入 `GenericResourceView.vue`，仅在既有 `LibraryPageFrame #categories` 槽接入 `TypeCapsuleBar`；当前类型由 pageConfig/route 派生；点击只走 router；不新增筛选状态/全局 store/URL query；不替换 GRV、不切换宿主；FolderWindowPage 保留现有宿主。 | ERR-017 |
| P1-2 左栏无唯一布局 + 错误空态谓词 | §8：`#left` 定稿为“同一纵向滚动列，文件夹树在上、FilterSidebar 在下，两者同时挂载”；无 activeRange、无第二套折叠；整个左栏仅由既有 `workspaceLeftOpen` 控制。§9：集合挂载统一为 `paginatedItems.length > 0 || hasVisibleFolders`，`hasVisibleFolders = !favoritesFilterActive && folders.length > 0`。 | ERR-017 / ERR-018 |
| P1-3 FunGrid 等价迁移契约不完整 | §10：写死 `scaledWidth = round(baseWidth * scale / 100)`，clamp [minScaledWidth, maxScaledWidth]，`gridTemplateColumns = repeat(auto-fill, minmax(<scaledWidth>px, 1fr))`；保持 gap/padding/customLayoutStyle（含 justifyContent）；singleColumnOnMobile 等价（767px 断点单列）；不嵌套网格；资源与文件夹同 collection supplemental 槽共存；测试矩阵覆盖 3 种 pageConfig 宽度、scale 边界、clamp、justifyContent、800px 窄窗、文件夹+资源/仅文件夹/仅资源。 | ERR-015 |
| P1-4 正确硬盘提示缺异步状态所有者 | §11：定稿 `useResourceAvailabilityProbe` composable（无 IPC listener；每挂载详情内容实例一个 controller；首页/资源页共享同一契约不复制竞态逻辑）；定义输入（known/resourcePath/storageBinding/isWebsite/canonical identity）、输出（status/probing/driveHint/canRedetect/redetect/错误展示）、生命周期（selection identity change→generation++；每次请求→request id；gen+req+identity 全匹配才写；unmount/dispose 后禁写；仅当前选中详情探测；列表卡零探测；retry 仅当前 identity；网站不走本地磁盘探测；不回写 resolvedPath）。 | ERR-019 |
| P1-5 五阶段缺内部顺序门禁 | §4/§12：每阶段提供内部顺序清单、每步允许文件、定向测试、停止条件；上一步通过才进行下一步；任一步失败停止当前阶段；阶段三内部顺序固定：①右栏壳与选择链②推荐结果投影③资源组和媒体组表现④安全动作事件适配⑤可用性探测与正确硬盘提示；不得一次实现五项、不得把内部步骤重命名为新阶段。 | ERR-015 |
| P2-1 事实取证与报告细节 | §0.2：真实取证记录（LF=5713/split=5714/bytes=241621/SHA=A5F09E…），并如实记录 `Get-Content`=5412、`Measure-Object`=5058 差异；§13：示意代码全程无任何类型逃逸写法（类型断言与 TS 抑制注释）；事件直接调用真实 typed callback；§17 提供完整一致性扫描。 | ERR-020 |

> 五阶段结构（§3）已由 ACCEPT-135 认可，本轮**不恢复十四阶段**、**不改变五个大阶段数量**；仅细化为内部顺序检查点（§4）。


---

## 3. 五个大阶段固定结构（保持不变，不再恢复十四阶段）

| # | 阶段（完整语义标题） | 固定范围 |
|---|---|---|
| 1 | 资源集合、列表与文件夹导航统一接入 | 中央集合表现（资源与文件夹同网格共存）+ 网格/列表 + 专用文件夹树列 + 面包屑 + 树搜索；GRV 仅做表现层接线，状态与对话框保留 GRV/既有 composable |
| 2 | 全部资源聚合与类型范围路由 | /resource-library 聚合（十个受信 pageId 的 `sqliteGetPageData`，失败隔离/统一筛选排序分页）+ 类型胶囊范围（全部→/resource-library，类型→类型路由，跨路由按组件实例重建语义重置）；**不改 App 导航** |
| 3 | 资源详情、相似推荐、资源组与安全动作接入 | 右栏（ResourceContextPanel）所在文件夹路径 + 资源包成员 + 相似推荐 + 资源组（ResourcePackageCardShell 适配）+ 资源动作/右键菜单 + 可用性/正确硬盘提示；状态与服务仍由 GRV/既有 composable 持有，公共组件仅接收 props/events |
| 4 | App 资源库导航与 D 主题基础结构收口 | 单独改 App 导航（资源库入口）+ D 主题三栏/卡片层级/窄窗适配；验证十类路由与文件夹窗口仍经 GRV 工作；**不改 GRV 状态结构** |
| 5 | 资源页整体 Electron 真实验收 | 纯验收，不实现生产功能；执行 TS/Build/定向全量/真实 Electron/多窗口/键盘/响应式/数据库指纹/临时目录检查 |

---

## 4. 每阶段内部实施顺序门禁

> 阶段压缩 ≠ 允许一次性大改。每个大阶段必须给出内部顺序清单，每步“允许文件 + 定向测试 + 停止条件”，上一步通过才进入下一步；任一步失败即停止当前阶段。内部步骤不重新命名为新阶段。

### 4.1 阶段一内部顺序
| 内部步骤 | 允许修改文件 | 定向测试 | 停止条件 |
|---|---|---|---|
| ①中央集合 + 资源/文件夹同网格共存 | `src/components/library-shell/ResourceCollectionGrid.vue`（小范围扩展：gridTemplateColumns/gap/padding/customStyle/singleColumnOnMobile/supplemental 槽）、新增 `src/components/resource-library/ResourceLibraryCollection.vue`、修改 `src/components/GenericResourceView.vue`（仅模板 `#main` 网格分支 + 无状态 computed adapter） | §10 布局等价测试 + §9 真值表测试 | 网格内容由既有壳层承担；资源先于文件夹；顺序/缩放/拖拽/空态不回归；定向全绿 |
| ②列表模式 | 扩展 `ResourceLibraryCollection.vue`（viewMode grid|list + `ResourceListView.vue`）、小范围扩展 `ResourceCollectionGrid`、修改 `GenericResourceView.vue`（传真实 viewMode） | §4.1 列表测试（切列表保选择/分页/搜索/排序；多选可用） | 列表/网格切换共享结果与选择身份；仅当①通过 |
| ③专用文件夹树列/面包屑/树搜索 | 新增 `src/components/resource-library/ResourceLibraryFolderTree.vue`、`src/composables/useResourceLibraryFolderTree.ts`、修改 `GenericResourceView.vue`（`#left` 槽接入 + `useFolderTree` 状态经 props/events 注入） | §8 左栏布局 + 树展开/面包屑/搜索/缺盘/广播 seq/卸载 | 树列与 FilterSidebar 同列共存；无 activeRange/第二套折叠；仅①、②通过 |

**阶段一禁止**：改 App/router/Electron/IPC/数据库/主题/桌宠/fun-ui；嵌套第二层 `LibraryPageFrame`；新增集合/选择/文件夹状态；新增第二套 listener；实现 error/retry（见 §9）。

### 4.2 阶段二内部顺序
| 内部步骤 | 允许修改文件 | 定向测试 | 停止条件 |
|---|---|---|---|
| ①聚合协调器 + /resource-library 路由 | 新增 `src/composables/useResourceLibraryAggregate.ts`、`src/components/resource-library/ResourceLibraryAggregateScope.vue`、`ResourceLibraryRoute.vue`；修改 `src/router/index.ts`（新增 /resource-library，不接导航） | 聚合 generation/dispose/子 token/单页失败隔离/去重/全部失败 error/部分失败保留/排序分页顺序/身份键/无过宽 IPC | /resource-library 可独立访问且聚合正确；不新增宽 IPC；不改 App 导航 |
| ②类型胶囊（GRV categories 槽接线） | 新增 `src/components/resource-library/TypeCapsuleBar.vue`；修改 `GenericResourceView.vue`（仅在 `LibraryPageFrame #categories` 槽接入） | §7 组件树/props/events/route 映射 + 胶囊切换路由/当前胶囊高亮/无类型逃逸 | 十类类型页经 GRV `#categories` 槽显示胶囊，点击只走 router；不新增筛选状态；仅①通过 |

**阶段二禁止**：改 App 导航、改 GRV 状态结构、新增全局筛选 store、URL query 保存筛选、Electron/IPC/数据库（零模式变化）、主题/桌宠/fun-ui。

### 4.3 阶段三内部顺序（固定，见 §12 详述）
①右栏壳与选择链 → ②推荐结果投影 → ③资源组和媒体组表现 → ④安全动作事件适配 → ⑤可用性探测与正确硬盘提示。**不得调整该顺序，也不得一次同时实现五项。** 每一步完成定向测试后才进入下一步；任一步失败停止阶段三。

### 4.4 阶段四内部顺序
| 内部步骤 | 允许修改文件 | 定向测试 | 停止条件 |
|---|---|---|---|
| ①App 资源库导航入口 | 针对性修改 `src/App.vue`（navGroups 加“资源库”入口） | 导航渲染“资源库”/点击进入 `/resource-library`/十条类型路由可达/遗留 `/resource-view` 处置断言 | App 导航含资源库入口且不破坏十类路由/文件夹窗口 |
| ②D 主题基础结构 | 改各资源库表现组件（三栏/卡片层级/窄窗） | 卡片层级/唯一主动作/封面失败回退/文件夹与资源卡层级/四语言/无 Emoji/`node scripts/check-ui-emoji.js` | D 主题基础结构 + 800/1100/1440 无横向滚动；仅①通过 |

**阶段四禁止**：改 GRV 状态结构；重构主题包系统；Electron/IPC/数据库；桌宠/fun-ui。

### 4.5 阶段五内部顺序（纯验收，不实现生产功能）
| 内部步骤 | 允许修改文件 | 检查 | 停止条件 |
|---|---|---|---|
| ①验收脚本/证据 | 新增 `scripts/round23-resource-accept.cjs`（`finalize()` 失败传播、`REQUIRED_CHECKS_BY_PHASE`、self-test 独立临时目录、输出目录自建与 runId 注册、真实 CDP Tab 序号、程序化 focus 与真实 Tab 分开） | 文件树展开/同路由切换/文件夹新窗口/右栏开关/键盘/800·1100·1440 无横向滚动/临时根清理/数据库指纹/preload 键数 | 全部必需 check 通过且 non-zero 输出 |


---

## 5. 精确文件白名单（按阶段，只列可改文件；其余一律禁止）

**阶段一**：`src/components/library-shell/ResourceCollectionGrid.vue`（小范围扩展）、新增 `src/components/resource-library/ResourceLibraryCollection.vue`、`ResourceListView.vue`、`ResourceLibraryFolderTree.vue`、`src/composables/useResourceLibraryFolderTree.ts`；修改 `src/components/GenericResourceView.vue`（仅 `#main` 网格分支与 `#left` 槽 + 无状态 computed adapter + props/events/slots）。**禁止**：App/router/Electron·IPC·DB/主题/桌宠/fun-ui；嵌套 `LibraryPageFrame`；新增状态/第二套 listener；error/retry。

**阶段二**：新增 `src/composables/useResourceLibraryAggregate.ts`、`src/components/resource-library/ResourceLibraryAggregateScope.vue`、`ResourceLibraryRoute.vue`、`TypeCapsuleBar.vue`；修改 `src/router/index.ts`（新增 /resource-library，不接导航）；修改 `src/components/GenericResourceView.vue`（**仅**在既有 `LibraryPageFrame #categories` 槽接入 `TypeCapsuleBar`）。**禁止**：App 导航、GRV 状态结构、全局筛选 store、URL query 筛选、Electron/IPC/DB（零模式变化）、主题/桌宠/fun-ui。

**阶段三**：新增 `src/components/resource-library/ResourceLibraryContextContent.vue`、`ResourceLibraryGroupSection.vue`、`AvailabilityHint.vue`、`src/composables/useResourceLibraryActions.ts`、`useResourceLibraryRecommendations.ts`、`useResourceAvailabilityProbe.ts`；修改 `src/components/GenericResourceView.vue`（`#right` / groups / 动作与可用性接线）。**禁止**：App、router、Electron/IPC（复用）、`ResourceActionHandlers`/`executeGuardedResourceAction`/`useResourceCRUD`/`useResourceFolderActions`/`ResourceAvailabilityService`/`StorageBinding`（服务主体）、主题/桌宠/fun-ui。

**阶段四**：针对性修改 `src/App.vue`（navGroups 加“资源库”入口）；修改各资源库表现组件（D 主题基础结构）。**禁止**：GRV 状态结构、主题包系统（不重构）、Electron/IPC/DB、桌宠/fun-ui。

**阶段五**：新增 `scripts/round23-resource-accept.cjs` 与证据；本报告；CURRENT-STATE 同步。**禁止**：新增生产功能、改 DB 模式、桌宠/fun-ui。

---

## 6. 组件树与数据流

**十类类型路由 + 文件夹窗口（GRV 协调器）**：
```
AdaptiveWorkspaceShell
├─ #header → AppPageHeader
├─ #left → 纵向滚动列（仅由 workspaceLeftOpen 控制）
│   ├─ ResourceLibraryFolderTree（上方；props=folderTree.expandedIds/nodeStates/childrenCache + folders；events=toggle/navigate/search/open-window/contextmenu）
│   └─ FilterSidebar（下方；props=pageFilterData.filters/isLoading；events=filter-select/exclude/clear）
├─ #main → LibraryPageFrame
│   ├─ #categories → TypeCapsuleBar（阶段二；props=currentScope；events=navigate）
│   └─ BaseView → .resource-content（GRV 拖拽容器）→ ResourceLibraryCollection
│       ├─ #item → MediaCard（资源 paginatedItems；事件→showDetail/handleResourceAction/handleContextMenu/toggleSelectItem/handleTagClick）
│       └─ #supplemental → 文件夹组（ExpandableResourceFolderCard + FolderTreeChildren + RecommendationSection；事件→handleFolderClick/handleFolderRecToggle/handleResourceAction/handleRecDismiss/…）
└─ #right → ResourceContextPanel（阶段三）→ ResourceLibraryContextContent
   ├─ 所在文件夹路径 + 资源包成员 + 相似推荐 + 可用性 AvailabilityHint
   └─ DetailPanel 既有内容逐步由 ResourceLibraryContextContent 接管（状态仍 GRV/useDetailPanelState）
```
**/resource-library（独立聚合浏览协调器）**：ResourceLibraryRoute → ResourceLibraryAggregateScope（useResourceLibraryAggregate）→ 同一套 ResourceCollectionGrid/ResourceContextPanel/ResourcePackageCardShell/窄表现组件；只与 GRV 共享表现契约，不共享可变状态。

**数据流原则**：数据只向下经 props，事件向上经 events，插槽由调用方原样投影；表现组件不调用任何 composable、不注册 IPC listener、不持有集合/选择/文件夹/推荐/媒体组/对话框/广播状态。

---

## 7. TypeCapsuleBar 的 GRV 真实接线（阶段二）

### 7.1 挂载位置
十类类型页的 `LibraryPageFrame` 在 GRV 模板 `#main` 内（`<LibraryPageFrame>…`），其 `#categories` 槽当前未使用。阶段二在 GRV 模板的 `<LibraryPageFrame><template #categories>` 处插入 `<TypeCapsuleBar … /></template>`。**`/resource-library` 页面于其独立路由宿主中同样显示“全部”范围胶囊（由聚合范围派生）。**

### 7.2 当前胶囊派生
- 十类类型页：当前范围 = `route.name`（=pageConfig.id）或 `pageConfig.id`；GRV 已有 `pageConfig` prop 与 `route`。
- `/resource-library`：当前范围 = 聚合范围（“全部”）。

### 7.3 props（GRV → TypeCapsuleBar）
- `currentScope: string`（当前范围 id 或 `'__all__'` 表示全部）+ `scopes: Array<{ id: string; label: string; icon?: string }>`（由 GRV 从 pageConfig/受信 pageId 白名单派生）。
- （可选）`ariaLabel`。

### 7.4 events（TypeCapsuleBar → GRV/router）
- `navigate(scope: string): void`：若 `scope === '__all__'` → `router.push({ name: 'resource-library' })`；否则 → `router.push({ name: scope })`（scope 为 pageConfig.id）。**只走 router，不改变筛选状态。**
- 实现：GRV 在为 `TypeCapsuleBar` 绑定的 `@navigate` 中调用真实 `router`（GRV 已用 `useRouter`），或以 `emit` 交由路由宿主处理；**不创建全局筛选 store、不写 URL query。**

### 7.5 禁止（阶段二胶囊）
- 不新增第二套筛选状态；不创建全局筛选 store；不用 URL query 保存搜索/排序/类型专用筛选；不替换 GRV；不切换十类路由宿主；FolderWindowPage 继续保留现有宿主；不新增任何类型逃逸写法（类型断言与 TS 抑制注释）。

### 7.6 route 映射表
| 胶囊范围 | 目标路由 | 宿主 |
|---|---|---|
| 全部 | `resource-library`（name） | ResourceLibraryRoute |
| games | `games`（name=pageConfig.id） | GRV（components/ResourceView.vue） |
| images | `images` | GRV |
| …（其余类型） | 对应 pageConfig.id | GRV |

### 7.7 注入用真实类型
GRV 为 `TypeCapsuleBar` 派生 `scopes` 时，使用受信 pageOrder/pageConfig 白名单，`scope.id: string`、`scope.label: string`；事件回调签名 `(scope: string) => void`，内部调用 `router.push({ name: scope })`（`name` 为 string，需与路由名匹配，由受信白名单保证）。全部真实类型，无类型逃逸。


---

## 8. 左栏唯一布局（定稿，不再保留候选）

- **结构**：GRV `#left` 槽使用**一个纵向滚动列**；上方为 `ResourceLibraryFolderTree`，下方为既有 `FilterSidebar`；**两者在十类资源路由中同时挂载**。
- **不用 activeRange 切换两者**；**不增加第二套折叠状态**；不再写“并列或折叠或按范围切换”等候选表达。
- **显示/折叠**：整个左栏仅由既有 `workspaceLeftOpen` 控制（`AdaptiveWorkspaceShell` 的左栏开合；窄窗按既有 compact/overlay 契约）。
- **高度与滚动边界**：
  - 左栏容器是纵向弹性列，高度受 `AdaptiveWorkspaceShell` 约束（主内容区 flex:1；min-height:0）。
  - 文件夹树与 FilterSidebar 各自内部可滚动：文件夹树为自身超长时滚动（`overflow-y:auto`）；FilterSidebar 同样可滚动；两者在列内上下堆叠，互不覆盖。
  - 窄窗：左栏作为 overlay（既有 AdaptiveWorkspaceShell compact 行为）；滚动仍在各自区域内，无页面级横向滚动。
  - 高度所有权：左栏列与树/筛选的滚动边界由 GRV 现有 `.generic-resource-workspace`/主区 flex 布局决定；本设计不新增一套独立滚动容器状态。
- **数据流**：`ResourceLibraryFolderTree` 经 props 接收 `folderTree.expandedIds/nodeStates/childrenCache` 与 `folders`，经 events 回传 `toggle/navigate/search/open-window/contextmenu`（见 §6）；`FilterSidebar` 维持 GRV 现有 props/events。

---

## 9. 空态与可见内容真值表

### 9.1 权威谓词（唯一）
```
hasVisibleFolders = !favoritesFilterActive && folders.length > 0
mountCollection = paginatedItems.length > 0 || hasVisibleFolders
collectionHasContent = paginatedItems.length > 0 || hasVisibleFolders   // 与 mountCollection 同一谓词
```

### 9.2 真值表
| paginatedItems.length | folders.length | favoritesFilterActive | hasVisibleFolders | mountCollection | 行为 |
|---|---|---|---|---|---|
| >0 | 0 | false | false | true | 只渲染资源 item 槽；无文件夹；不显示集合空态 |
| 0 | >0 | false | true | true | 只渲染 supplemental 文件夹槽；无资源卡；不显示集合空态 |
| 0 | >0 | true | false | false | 不挂载集合；显示 GRV 空态（仅看收藏隐藏文件夹后，按可见资源判定为空） |
| 0 | 0 | false | false | false | 不挂载集合；显示 GRV 空态 |
| >0 | >0 | false | true | true | 同时渲染资源 item 槽与 supplemental 文件夹槽；资源先于文件夹 |

### 9.3 ResourceCollectionGrid 内建 empty 何时允许出现
- **第一阶段不接 collection 的 error/empty/loading 槽**（§9.4）；`ResourceCollectionGrid` 内建 empty（`state==='empty'` 或 `items.length===0`）在本阶段**不允许在生产挂载中触发**，因为集合只在 `mountCollection` 为真时挂载（此时必有一个可见 items 或 supplemental）。
- 若未来需要内建空态，必须另立“集合加载错误状态与重试契约”设计任务。
- **GRV 原有空态由谁持有**：继续由 GRV/BaseView 持有（`.empty-grid` 与 BaseView fun-empty-state），仅当 `mountCollection` 为假时出现；不因集合内建 empty 而改变。

### 9.4 第一阶段不虚构 error/retry（回忆）
`useResourceCollection` 当前只公开 `isLoadingData/hasLoadedData/loadData/loadScoped/dispose`，**没有 error ref**；第一阶段只接入 ready/内容表现，不新增 error 状态所有者、不传无来源 error props、不实现 retry；loading/empty 保持 BaseView/GRV 所有权。






---

## 10. FunGrid 等价布局算法（依据真实源码定稿，非报告复述）

### 10.1 真实 FunGrid（`src/fun-ui/layout/Grid/FunGrid.vue`）算法
- `computedMinWidth`：若 `scale` 且 `baseWidth` 均提供 → `scaledWidth = Math.round(baseWidth * (scale / 100))`；若 `minScaledWidth` 提供 → `scaledWidth = Math.max(scaledWidth, minScaledWidth)`；若 `maxScaledWidth` 提供 → `scaledWidth = Math.min(scaledWidth, maxScaledWidth)`；否则用静态 `minWidth`（默认 200）。
- `gridStyles.gridTemplateColumns`（auto-fill/auto-fit）：`repeat(auto-fill, minmax(minWidthValue px, maxWidth))`；`maxWidth` 默认 `1fr`。GRV 未传 `maxWidth`，故为 `1fr`。
- `gap`（rowGap/columnGap 优先）、`padding`、`justifyItems`（默认 stretch）、`alignItems`（默认 stretch）。
- `customStyle`：`Object.assign(styles, props.customStyle)`（customStyle 可覆盖，如 `justifyContent`）。
- `singleColumnOnMobile`：加 `fun-grid--responsive` 类 → CSS `@media (max-width: 767px) { grid-template-columns: 1fr !important; }`。

### 10.2 GRV 当前传给 FunGrid 的参数
`:scale="scale"`、`:baseWidth="displayLayoutBaseWidth"`、`:minScaledWidth="displayLayoutMinWidth"`、`:maxScaledWidth="displayLayoutMaxWidth"`、`gap="20px"`、`padding="10px 20px"`、`:singleColumnOnMobile="true"`、`:customStyle="customLayoutStyle"`、`:mode="auto-fill"`。

### 10.3 GRV 派生（真实源码）
`displayLayoutBaseWidth = computed(() => displayLayoutConfig.maxWidth || 400)`；`displayLayoutMinWidth = computed(() => displayLayoutConfig.minWidth || 100)`；`displayLayoutMaxWidth = computed(() => displayLayoutConfig.maxWidth || undefined)`；`customLayoutStyle = computed(() => { 从 resourcePage.layoutStyles 提取 justifyContent })`。`useDisplayLayout` 的 `layoutStyles` 恒含 `justifyContent: 'stretch'`，故 GRV `customLayoutStyle` = `{ justifyContent: 'stretch' }`。

### 10.4 ResourceLibraryCollection 等价契约（保持 FunGrid 等价）
1. `scaledWidth = Math.round(baseWidth * (scale / 100))`；`scaledWidth = Math.max(scaledWidth, minScaledWidth)`（默认 100）；`scaledWidth = Math.min(scaledWidth, maxScaledWidth)`（若提供）。
2. `gridTemplateColumns = repeat(auto-fill, minmax(scaledWidth px, 1fr))`。
3. `gap` = `20px`；`padding` = `10px 20px`（真实值，经 prop 传入或默认；GRV 现有值保留）。
4. 合并 `customLayoutStyle`（`Object.assign(styles, customLayoutStyle)`），**`justifyContent` 不得丢失**（其为 `stretch`）。
5. `singleColumnOnMobile`：加类，CSS `@media (max-width: 767px) { grid-template-columns: 1fr !important; }`（与 FunGrid 断点一致）。
6. **不嵌套两个网格**：资源与文件夹经同一个 `ResourceCollectionGrid`（其唯一 `.resource-collection__items` 容器）的 item 槽 + supplemental 槽共存；不出现第二个网格容器。
7. `.resource-content` 拖拽容器仍由 GRV 持有；`is-dragging` 类与 drop/dragover/enter/leave 事件不变。

### 10.5 测试矩阵
| # | 覆盖 | 断言 |
|---|---|---|
| 1 | 三种真实 pageConfig 卡片宽度（games/novels/single-image 等） | scaledWidth 正确；gridTemplateColumns 用对应 scaledWidth |
| 2 | scale 最小值（80）、默认（100）、最大值（200） | scaledWidth = round(baseWidth*scale/100) |
| 3 | clamp 下边界 | scaledWidth >= minScaledWidth |
| 4 | clamp 上边界 | scaledWidth <= maxScaledWidth（若提供） |
| 5 | justifyContent 透传 | customLayoutStyle.justifyContent 合并到容器 style |
| 6 | 800px 窄窗 | 无横向滚动；767 断点单列生效 |
| 7 | 文件夹 + 资源同时出现 | 同一容器内资源卡与文件夹组并存，资源先于文件夹 |
| 8 | 只有文件夹 | supplemental 槽有内容；无资源卡；无集合空态 |
| 9 | 只有资源 | item 槽有内容；无文件夹；无集合空态 |
| 10 | key 与现有身份一致 | 资源卡 key=规范 id；文件夹组 key=folder-group + folder.id |


---

## 11. 唯一 availability 异步状态 controller（useResourceAvailabilityProbe）

### 11.1 唯一方案（不再保留候选）
- **抽取 `useResourceAvailabilityProbe` composable**，作为可用性探测的唯一状态 controller；**不注册任何 IPC listener**（仅调用既有 `resolveResourceAvailability` 服务，该服务内部使用 StorageBinding/resolvedPath 权威链）。
- **每个挂载的详情内容实例拥有自己的 controller 实例**；首页与资源页右栏**逐步共享同一契约**，不复制两套异步竞态逻辑。
- 不使用“复用首页语义”而不给状态所有者；也不一面要求 generation/request id 一面禁止全部探测状态。

### 11.2 从 HomeResourceContextContent.vue 抽取的实际状态/逻辑
| 抽取项 | 现有符号（真实源码） |
|---|---|
| 探测输入类型 | `HomeAvailabilityProbeInput`：resourcePath、storageBinding、isWebsite |
| 探测输入判定 | `hasProbeInput(input)`（storageBinding 非 null、resourcePath 非空白、isWebsite 为 true 之一即真） |
| 状态 | `availabilityState`：reactive 对象，含 status、probing、driveHint |
| 代次/请求 id | `availabilityGeneration` 与 `probeRequestId` |
| 存活门禁 | `alive`（卸载置 false，阻止晚到写） |
| 探测执行 | `runAvailabilityProbe()`（含 generation、request id、alive 三条件门禁） |
| 服务 | `resolveResourceAvailability(storageBinding, resourcePath, isWebsite)` |
| driveHint | `driveHintOf(storageBinding)` 与 `mapResolveResult(result)`（产出 status+driveHint） |
| 派生 | `currentAvailabilityStatus/currentAvailabilityProbing/currentDriveHint` |

### 11.3 输入（传给 controller）
`known`（是否已知存在）、`resourcePath`（真实字段，可为 null）、`storageBinding`（真实绑定，可为 null）、`isWebsite`（boolean）、`identity`（规范身份，至少含 resourceType 与 resourceId）。类型采用真实 `StorageBinding` 与首页现有 `HomeAvailabilityProbeInput` 契约，不新建虚假接口。

### 11.4 输出（controller 返回）
`status`（available / unavailable / unknown）、`probing`（loading，boolean）、`driveHint`（string 或 null）、`canRedetect`（boolean）、`redetect()`（void）、以及错误/不可用展示信息（如 `displayMessage`）。全部来自真实 resolve 结果，不伪造。

### 11.5 生命周期与竞态规则
1. selection identity 改变 → `availabilityGeneration += 1`，重置状态并仅对当前选中详情重新探测。
2. 每次请求生成 request id：`const req = ++probeRequestId`。
3. 晚到结果仅当 generation、request id、当前 identity 全部匹配且 alive 才写入 status/driveHint/probing。
4. dispose 置 alive=false 并递增 generation；之后晚到结果零写入、零异常。
5. 仅当前选中详情执行探测；列表卡片零探测（不创建 controller 或只传身份、不触发 redetect）。
6. redetect 只能重试当前 identity；非当前身份不探测。
7. isWebsite 为 true 时走网站契约，不进行本地磁盘探测。
8. 绝不把 resolvedPath 回写到 canonicalPath/resourcePath 或数据库。
9. driveHint 必须来自真实 resolve/storageBinding，禁止从路径盘符猜测。
10. 删除管理器记录与删除真实文件**继续严格分离**：本阶段只保留管理器记录行为与提示，不新增可点击删除真实文件入口、不用 disabled 假按钮、真实文件删除/回收站/双删除事务归第26阶段（仅登记接口预留）。

### 11.6 GRV / 右栏如何消费
- 右栏内容组件 `ResourceLibraryContextContent` 为当前选中详情挂载实例调用 `useResourceAvailabilityProbe`，传入 known/resourcePath/storageBinding/isWebsite/identity；模板用 status/probing/driveHint/canRedetect/redetect 渲染 `AvailabilityHint`（仅当有选中资源）。
- 探测输入来自当前选中资源的真实字段与规范身份；不来自路径盘符猜测。
- 该 controller 与首页 `HomeResourceContextContent` 共用同一契约；首页未来逐步切换（本阶段仅在资源页首次接入并保持契约），不复制两套竞态逻辑。


---

## 12. 阶段三固定内部顺序（不得调整，不得一次实现五项）

| 内部步骤 | 允许修改文件 | 定向测试 | 停止条件 |
|---|---|---|---|
| ①右栏壳与选择链 | 新增 `ResourceLibraryContextContent.vue`；修改 `GenericResourceView.vue`（`#right` 槽用 `ResourceContextPanel` 承载，经 props 传 `selectedItem/detailPanelType/isRunning/visible`，经 events 回 `close/action/tag-click/group-member-select/folder-open`） | 右栏开合/关闭、路径卡、成员点击走统一选链、收藏广播竞态门禁、卸载 dispose | 右栏由 ResourceContextPanel 承载且不复制 selectedItem/showDetailDialog/workspaceRightOpen |
| ②推荐结果投影 | 修改 `ResourceLibraryContextContent.vue`（经 props 消费 `detailRecommendations.state`，events 回 `refresh/dismiss/reduce-tag/clear-feedback`） | 推荐渲染、折叠投影、DATABASE_BUSY/晚到、feedback | 推荐由 GRV 的 useRecommendations 实例注入，不新调用 |
| ③资源组和媒体组表现 | 新增 `ResourceLibraryGroupSection.vue`（复用 `ResourcePackageCardShell`，props 传 `mg.groups/ungrouped/loadMore`，events 回 `select-group/group-contextmenu/load-more`）；修改 `GenericResourceView.vue`（groups 分支） | 资源组展开、成员水合失败占位、合并拆分换主 expectedVersion、VERSION_CONFLICT | 组数据与对话框仍 GRV/useMediaGroups，不复制订阅 |
| ④安全动作事件适配 | 新增 `useResourceLibraryActions.ts`（薄层）；修改 `GenericResourceView.vue`（item/树右键与动作事件接回） | 打开/播放/阅读/启动/新增/编辑/删除/拖拽/右键菜单/危险动作确认、无绕过守卫、无类型逃逸 | 动作与守卫仍走既有服务；对话框与回调保留 GRV |
| ⑤可用性探测与正确硬盘提示 | 新增 `src/composables/useResourceAvailabilityProbe.ts`、`AvailabilityHint.vue`；修改 `ResourceLibraryContextContent.vue` | driveHint 来自真实 resolve、晚到/卸载不写入、仅右栏选中探测、列表零探测、网站不走磁盘、无 resolvedPath 回写 | 与首页共用同一 controller 契约 |

---

## 13. 类型安全门禁（示意代码与生产门禁一致）

- 本报告及后续实施**不使用**任何类型逃逸写法（类型断言与 TS 抑制注释）、虚假 interface、以及多余/不闭合的反引号或 Emoji。
- **事件接线直接调用真实 typed callback，写出真实函数名与参数类型**：
  - 资源卡点击：`@click="showDetail(item)"`（`showDetail` 为 GRV 返回的真实函数；`item` 为当前资源实例）。
  - 资源动作：`@action="handleResourceAction(item, $event)"`（`handleResourceAction`：GRV 真实回调）。
  - 右键：`@contextmenu="handleContextMenu($event, item)"`（`handleContextMenu(event: MouseEvent, item: Resource)`）。
  - 多选：`@toggle-select="toggleSelectItem(item)"`（`toggleSelectItem(item)`）。
  - 文件夹点击：`@click="handleFolderClick(folder)"`（`handleFolderClick(folder)`）；树展开：`@toggle="handleFolderRecToggle(folderId)"`（`handleFolderRecToggle(folderId: string)`）。
  - 胶囊导航：`@navigate="onTypeCapsuleNavigate"`，`onTypeCapsuleNavigate(scope: string): void` 内部 `router.push({ name: scope })`。
  - 可用性：`@redetect="probe.redetect"`（`redetect(): void`）。
- 类型逃逸扫描：交付前对报告与改动文档执行扫描（见 §17），命中即作为 ERR-020 相关复发登记并修正，不自行跳过。





---

## 14. 数据库、真实文件删除、IPC、桌宠与 fun-ui 的禁止边界

- **不修改数据库 schema**；/resource-library 聚合只复用十个受信 pageId 的 `sqliteGetPageData`，**不新增宽 IPC**（不出现 `sqliteGetAllTablesData` 之类过宽接口作为普通数据源）。
- **不实现真实文件删除**：第23阶段只保持“删除管理器记录”行为与提示；不新增可点击“删除真实文件”按钮/菜单/确认框；不用 disabled 假按钮冒充；真实文件删除/回收站/双删除事务归第26阶段（仅登记接口预留）。
- **不扩张 IPC**（不新增 `ipcMain` 通道）；**不修改 preload** 暴露面。
- **不进入**远程管理、媒体串流、电脑游戏串流、远程真实删除（第27/28阶段）；**不进入**第24阶段主题精修（本阶段只做 D 主题结构/基础映射）；**不进入**第29阶段桌宠（桌宠冻结区零改动）。
- **不触碰 `src/fun-ui`**（用户既有脏子模块）；**不访问/修改真实 SaveData**；不创建临时/迁移数据库或真实资源文件。
- **不替换 App.vue 或 GRV 架构**；公共组件只经 props/events/slots 接收数据与动作；不复制第二套资源状态。

---

## 15. ERR-017～ERR-020 防复发说明

- **ERR-017（压缩后遗漏真实入口 + 保留布局候选）**：本轮对每项能力执行“所有用户可达入口 → 允许文件 → 唯一布局/接线”反向检查：①类型胶囊的真实入口＝十类类型页的 GRV `#categories` 槽（§7），阶段二白名单加 `GenericResourceView.vue`；②左栏定稿为唯一“文件夹树上 + FilterSidebar 下、同列、无 activeRange/无第二套折叠、仅 workspaceLeftOpen”布局（§8）。报告中不再出现“或/并列或折叠或按范围切换”的候选表达。
- **ERR-018（空态用原始文件夹数而非可见文件夹数）**：§9 统一权威谓词 `hasVisibleFolders = !favoritesFilterActive && folders.length > 0`，集合挂载与可见内容一律用 `paginatedItems.length > 0 || hasVisibleFolders`，并给五种内容组合真值表（有资源无文件夹/无资源有可见文件夹/无资源有文件夹但收藏过滤/两者皆空/资源+可见文件夹）。
- **ERR-019（异步可用性无唯一 controller）**：§11 定稿唯一 `useResourceAvailabilityProbe`，给出输入/输出/生命周期/竞态规则，并列出从 `HomeResourceContextContent.vue` 抽取的实际状态与逻辑；每挂载详情实例一个 controller；无 IPC listener；首页/资源页共享契约。
- **ERR-020（事实命令误报 + 示意代码类型逃逸）**：§0.2 真实取证（LF=5713/split=5714/bytes=241621/SHA=A5F09E…，并如实记录 `Get-Content`=5412、`Measure-Object`=5058 差异并附命令）；§13 全篇示意代码无任何类型逃逸写法（类型断言与 TS 抑制注释），事件直接调用真实 typed callback；§17 提供完整一致性扫描（含类型逃逸、拆分词、反引号、Emoji、行数、错误编号）。

---

## 16. 下一步

**只允许 Codex 独立验收本 v5 修订**；通过前不得实施阶段一（或阶段二～五）。若 Codex 复验发现新错误，循账本追加式规则追加，不覆盖既有 ERR-001～020。



---

## 17. 完成前检查（本轮真实执行；未运行 tsc/测试/Build/Electron 已如实标注）

### 17.1 git status --short / git diff --stat / git diff --check
- `git status --short`：新增 `deepseek-tasks/results/23-resource-library-five-stage-entry-layout-availability-final-design-v5.md`（??）；`M deepseek-tasks/CURRENT-STATE.md`、`M deepseek-tasks/MASTER-PLAN.md`（本 v5 修订同步）；`M deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md`（ACCEPT-132/133/134/135 既有评审登记；本轮无追加入口）；`m green-resources-manager/src/fun-ui`（用户既有脏子模块，未触碰）；其余 v1～v4 设计与验收文件为未跟踪历史记录（未改动）。
- `git diff --check`：**clean**。
- **生产代码零 diff**：`git diff --name-only -- src electron scripts configs '*.ts' '*.vue' '*.js' '*.json'` 为空。

### 17.2 类型逃逸 / 拆分词 / 反引号 / Emoji 扫描（本 v5 报告）
- 类型逃逸写法（类型断言与 TS 抑制注释，含 `this` 类型断言）：**0**。
- GRV 拆分词（带空格的 GRV）：**0**。
- Emoji：**0**。
- 非代码行的奇数反引号：**0**。

### 17.3 事实基线核对
- HEAD：`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`（未变化）。
- origin.pushurl=`DISABLED`；push.default=`nothing`。
- database.db SHA-256=`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`（未变化）。
- 主 Backups 670 / 65863680（未变化）；pet-data.json 不存在（未创建）。
- `src/fun-ui` 为 16 文件既有脏子模块（未触碰）；桌宠冻结区零改动。

### 17.4 未运行项（真实说明）
本任务为**设计返工（只读门禁）**，未新增/修改任何生产或测试代码，因此**未运行** `tsc`、`vitest`、`npm run build`、`node --check`、`npm run electron:smoke` 或 Electron 验收。引用的既有数字均来自既往报告，**非本轮执行**；后续实施阶段必须在本轮实际执行并如实记录。

### 17.5 实际修改文件（本轮，与最终 git status 一致）
| 文件 | 操作 |
|---|---|
| `deepseek-tasks/results/23-resource-library-five-stage-entry-layout-availability-final-design-v5.md` | 新增（本 v5 报告） |
| `deepseek-tasks/CURRENT-STATE.md` | 增量更新（登记 v5 修订完成、等待 Codex 复验） |
| `deepseek-tasks/MASTER-PLAN.md` | 增量更新（在 Round 23D 实施方式说明上补充“五阶段内部顺序门禁与唯一接线/布局/可用性 controller”记录；无新增阶段结构变化） |
| `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` | 保留 ERR-001～020；本轮无新增错误，无追加入口（若 Codex 复验发现新错误由 Codex 追加） |
| `green-resources-manager/src/fun-ui` | 用户既有脏子模块，未触碰 |

> 说明：`CURRENT-STATE.md`、`MASTER-PLAN.md`、`ERROR-LEDGER.md` 中本轮之前的改动（ACCEPT-132/133/134/135 评审登记与方向同步）为既存内容，**不是本轮首次创建**；本轮仅追加增量记录。

### 17.6 声明
1. 本轮**没有修改**任何生产代码、测试、配置、路由、IPC、数据库、主题、视觉资产、`src/fun-ui` 或桌宠冻结区。
2. 本轮**没有** commit、push、publish、PR；没有 reset/checkout/restore/clean/stash；没有 npm install/ci/升级依赖。
3. 真实数据库、Backups、pet-data、origin 推送防护（pushurl=DISABLED、push.default=nothing）与 `src/fun-ui` 既有脏子模块均保持原样、未触碰。
4. 本修订**不自行宣称通过**；等待 Codex 独立复验。通过前不得实施阶段一，更不得进入阶段二～五、23E、第24阶段或桌宠。
5. 本修订**未立即开始任何生产实施**；GRV 保留为生产协调器，十类路由与文件夹窗口不切换路由宿主、不退役 GRV。

（v5 修订报告结束。等待 Codex 独立复验。）

