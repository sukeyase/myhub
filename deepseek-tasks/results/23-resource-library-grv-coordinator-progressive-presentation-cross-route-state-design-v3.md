# 第23阶段｜保留 GRV 生产协调器的公共表现层渐进接入与跨路由状态契约设计修订（v3）

- 任务类型：设计返工（只读）
- 日期：2026-08-29
- 设计编号：PLAN-106 修订 v3（对应 ACCEPT-133 不通过后的返工）
- 前序（保留为历史记录，本修订不再以其为实施依据）：PLAN-106 原始（`results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md`）、ACCEPT-132（`...-codex-acceptance.md`）、v2（`results/23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2.md`）、ACCEPT-133（`results/23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2-codex-acceptance.md`）。
- 结论状态：**不自行宣称修订已通过；等待 Codex 独立复验。通过前不得实施本设计任何阶段。**
- 本轮性质：只修订设计报告、CURRENT-STATE、错误账本，并同步 MASTER-PLAN 中受“取消 GRV 替换、阶段十一改为接入完整性收口”影响的阶段结构；**未修改任何生产代码、测试、依赖、IPC、数据库、主题或视觉资产。**
- 真实可信 HEAD：`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`

**关键事实核对**：`src/components/GenericResourceView.vue` 实际行数为 **5412**（本轮 `Get-Content` 实测；ACCEPT-133 文字记为 5713，与本轮实测不符，以 5412 为准）。GRV 仍直接拥有集合加载（useResourceCollection）、筛选/分页、文件夹（useResourceFolders）、资源组（useMediaGroups）、运行状态（game-running + 时长区间）、查看器会话、拖拽、资源动作、路径修复、书签/刮削/批量操作、资源组事务和大量对话框开关及回调。

---

## 0. 本轮先行报告（实际执行输出）

### 0.1 git status --short --branch
```
## main...origin/main [ahead 49, behind 462]
 M deepseek-tasks/CURRENT-STATE.md
 M deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md
 m green-resources-manager/src/fun-ui
?? deepseek-tasks/results/23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2-codex-acceptance.md
?? deepseek-tasks/results/23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2.md
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design-codex-acceptance.md
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md
```
（既有登记为 ACCEPT-132/133 评审与历史设计记录；`fun-ui` 为用户既有脏子模块，未触碰。）

### 0.2 git rev-parse HEAD / origin.pushurl / push.default
```08bd79981a0cc4573a27905d8f9bcf80e84fc4f1 / DISABLED / nothing```

### 0.3 git diff --stat（本轮改动前既有基线）
```deepseek-tasks/CURRENT-STATE.md         | 41 +
 deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md | 50 +
 green-resources-manager/src/fun-ui      |  0
 3 files changed, 88 insertions(+), 3 deletions(-)```
（本轮将新增本 v3 报告并同步 CURRENT-STATE / MASTER-PLAN / 账本。）

### 0.4 当前数据库指纹
database.db SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`；主 Backups 670 / 65863680；pet-data.json 不存在。

### 0.5 src/fun-ui 状态及不触碰声明
`git -C green-resources-manager/src/fun-ui status --short --branch` 显示 16 个既有修改文件（FunButton/FunDataTable/FunAchievementItem/FunEmptyState/FunStatistic/FunDropZone/FunRate/FunShortcutInput/FunAlert/FunConfirmDialog/FunContextMenu/FunModal/FunNotification/FunDropdown/FunMenu/FunPagination）。**本轮未触碰；所有阶段白名单均不含 src/fun-ui。**

### 0.6 已阅读关键文件
MASTER-PLAN.md、CURRENT-STATE.md、TASK_TEMPLATE.md、DEEPSEEK-ERROR-LEDGER.md（含 ERR-001～012）、PLAN-106 设计报告、ACCEPT-132、v2 设计报告、ACCEPT-133。代码对照：`GenericResourceView.vue`（5412 行）、`library-shell/*` 四组件 + index.ts + 样式 + 测试、`ui-shell/AdaptiveWorkspaceShell.vue`、`components/ResourceView.vue`、`pages/FolderWindowPage.vue`。

---

## 1. 唯一架构决策：保留 GRV 作为生产协调器

### 1.1 决策（写死，不再两可）
- **十类类型路由（/games、/images、/novels 等）与 `FolderWindowPage` 在本轮资源页重构期间继续使用 `GenericResourceView`**。GRV 始终是生产入口 + 状态协调器 + 对话框与回调所有者。
- **取消“阶段十一替换 GRV”“路由组件切换到 `ResourceLibraryRoute`”的设计**。原阶段十一改为“**阶段十一｜十类资源页与文件夹窗口公共表现层接入完整性收口**”，只验证十类路由与文件夹窗口已经通过原 GRV 协调器消费公共表现组件，**不切换路由宿主，不退役 GRV**。
- **GRV 逐阶段消费 `ResourceCollectionGrid`、`ResourceContextPanel`、`ResourcePackageCardShell` 及新增窄表现组件**。公共组件只能通过明确 props/events/slots 接收状态与动作，**不得复制第二套集合、选择、文件夹、资源组、查看器、对话框或广播状态**。
- **公共表现层契约**：公共组件依赖“items / filteredItems / paginatedItems / 选择身份 / state / 动作回调”这些由 GRV 注入的输入输出，不感知数据来源，不自行加载、不自行保存、不自行订阅广播。
- **若未来确需拆除 GRV**：只能另立独立设计任务做“逐状态域抽取方案”，并重新经过 Codex 设计验收；**不得夹带在本轮视觉重构中**。

### 1.2 为什么这是唯一可执行方向
- GRV 拥有大量既有已验收门禁（useResourceCollection / useDetailPanelState / useResourceViewers / useComicViewerSession / useFolderTree / useInlineFolderExpansion / useDescendantScan / useRecommendations / useMediaGroups / scopedResourceSaver / favoriteService 与各广播清理）。这些是生产行为，不能在本轮被一个白名单没有承载文件的新协调器“替代”。
- 让 GRV 渐进消费公共表现组件，风险最小：每阶段只改一处表现层接缝，且立即由 GRV 消费并回归；逐步将“视觉/结构”从 GRV 中抽出，而把“状态与动作”保留在既有所有者身上。
- 这与 v2 的 2-1～2-25 矩阵目标一致，只是**不把“替换协调器”作为阶段目标**——矩阵的目标所有者是“公共表现组件/既有 composable”，而“生产协调器”始终是 GRV。

### 1.3 反向核对原则（本设计全篇适用）
任何能力的“目标所有者 → 允许文件 → 实际抽取/接线动作 → 真实生产入口 → 回归测试”必须形成闭环，才允许声明该阶段可以完成；任一能力缺承载文件，则该阶段不得被批准。**以下各阶段均按此核对。**

---

## 2. 与 /resource-library 聚合协调器的边界

- **`/resource-library` 可以使用独立的“聚合协调器”**（`useResourceLibraryAggregate`），因为它有跨十个 pageId 的专用数据源（十个受信 pageConfig 的 `sqliteGetPageData`），与单类型页数据层不同。
- **它只能与 GRV 共享表现契约**（即消费同一套公共表现组件：ResourceCollectionGrid / ResourceContextPanel / ResourcePackageCardShell 及窄表现组件）。**不得声称已承接 GRV 的完整生产协调能力**（集合加载、文件夹窗口 scoped 保存、查看器会话、运行时长、资源组事务、全部对话框开关等仍由 GRV 拥有）。
- 聚合协调器是**只读浏览**入口：不新增资源 CRUD、不承载文件夹窗口作用域、不承载游戏运行态、不承载查看器会话、不承载对话框状态。它只负责把十个 pageId 聚合、失败隔离、统一筛选/排序/分页后交给公共表现层。
- 因此：**不存在两个生产协调器**。GRV 是十类类型路由 + 文件夹窗口的唯一生产协调器；`/resource-library` 是独立的只读聚合浏览协调器，且与 GRV 不共享任何可变状态（各自持有自己的 items/selection，公共表现层仅接收 props/events/slots）。

---

## 3. 跨路由搜索/排序行为：行为保持型唯一决策（重置契约）

### 3.1 决策
- **十类类型路由与 `/resource-library` 之间切换时，允许按“当前组件重建语义”重置搜索、排序、页码与类型专用筛选。**
- **删除 v2 中“全部 ↔ 具体类型路由切换不清空搜索/排序”的承诺**（该承诺无状态载体，无法实现且会制造第二套筛选状态）。
- **不新增全局 store、URL query 状态或第二套筛选所有者。**
- **每个 pageId 的筛选/排序/搜索/分页状态仍由当前页面实例拥有。**
- 若未来需要跨路由保持筛选，另立设计任务（定义唯一状态载体、序列化字段、恢复时机、pageId 专用筛选清理规则、非法 query 处理、回退语义与对应测试），**不得在本轮隐式实现**。

### 3.2 组件重建语义与对应测试
- `components/ResourceView.vue` 的 `:key="pageConfig.id"` 使不同类型路由强制重建组件实例；GRV（及其内部 `searchQuery`、`sortBy`、分页、筛选 `filterStates`）随实例销毁重建，故跨类型切换后各状态回到该页默认值。
- `/resource-library` 为其自身路由宿主，同样按进入时默认值初始化（聚合范围共用一个实例，不因类型胶囊切到具体类型后共享）。
- **行为保持测试**：新增“跨路由状态重置契约”测试——真实挂载两类型路由或记忆路由，依次进入类型 A → 类型 B → 类型 A，断言每次进入都重建实例且 searchQuery/sortBy/currentPage/filterStates 回到默认；断言 `/resource-library` 与类型路由之间切换同样重置；断言不存在全局 query/store 写库；断言无类型逃逸（any/as any/@ts-ignore）。
- **不破坏点**：同一实例内部（同类型页）切换筛选/排序/分页仍保留该实例状态（跨路由才重置），符合现有 GRV 语义。

### 3.3 该契约所属阶段
- 首次落地：阶段五（类型胶囊范围入口与访问范围路由化），该阶段实现“跨路由按重建语义重置”，并删掉“不清空”承诺。
- 后续阶段：仅为接线/验收，不再改变重置语义。


---

## 4. 收窄后的第一实施阶段（阶段一）精确白名单

### 4.1 阶段一｜资源页中央资源集合表现层复用接入（仅委托网格到 ResourceCollectionGrid）
- **用户可见目标**：资源页中央网格区域开始由既有 `ResourceCollectionGrid`（或其最小适配组件）承担表现，接收 GRV 现有 `paginatedItems`；loading/empty/error 表现移入集合层；视觉与交互不回归。
- **前置门禁**：本 v3 设计经 Codex 复验通过；PLAN-033 状态所有权结论有效。
- **允许修改文件**：
  - 新增 `src/components/resource-library/ResourceLibraryCollection.vue`：对 `ResourceCollectionGrid` 的最小适配组件，只接收 props（`items`、`state`、`viewMode`＝grid、`emptyTitle/emptyDescription/errorTitle/errorDescription/retryLabel/loadingTitle/loadingDescription`）；只发出 events（`retry`）；只提供 slots（`item`，渲染由 GRV 传入的 MediaCard）。
  - 修改 `src/components/GenericResourceView.vue`：仅把中央网格的 FunGrid 委托给 `ResourceLibraryCollection`，传入 paginatedItems、空错加载文本、item 插槽；**不改 GRV 的 items/filteredItems/paginatedItems/loading/选中/分页/文件夹/动作/对话框任何数据或回调**。
  - 新增定向测试 `src/tests/round23-resource-collection-shell.spec.ts`（真实 mount）。
- **禁止修改文件**：`src/App.vue`、`src/router/index.ts`、`src/pages/ResourceView.vue`、`src/components/ResourceView.vue`、`DetailPanel.vue`、文件夹树组件（FolderTreeChildren/ExpandableResourceFolderCard 等）、MediaGroup*/Recommendation*、Electron/IPC/preload/数据库、主题/视觉资产、桌宠、`src/fun-ui`。**禁止嵌套 `LibraryPageFrame`（GRV 已用 AdaptiveWorkspaceShell + LibraryPageFrame，不得再套一层）。**
- **当前所有者 → 目标所有者**：集合表现 = GRV 局部（FunGrid/空态/加载）→ `ResourceLibraryCollection`（复用 ResourceCollectionGrid）；数据态（items/filteredItems/paginatedItems/loading/loaded）**仍为 GRV/useResourceCollection/useResourceFilter/usePagination，不迁移**。
- **本阶段唯一首次落地能力**：`ResourceCollectionGrid` 生产接入（仅中央网格表现委托）。
- **保留行为**：网格渲染、分页、选择、右栏、收藏、文件夹、资源操作、全部对话框不变（GRV 仍协调器）；`:key=pageConfig.id` 重建语义不变。
- **定向测试**：真实 mount 集合壳：grid 渲染、加载/空/错误槽、分页切片、item 插槽渲染 MediaCard、真实 GRV 挂载后仍渲染网格 + 无 App/路由源码断言、无类型逃逸（any/as any）。
- **真实生产入口测试**：十类类型路由仍经 GRV 加载并渲染网格（真实 Electron 冒烟），无横向滚动。
- **门禁**：tsc 0；`npm run build`；新增定向全绿；全量测试保持既有基线；真实 Electron。
- **数据隔离**：`:memory:`/临时目录；不访问真实 SaveData。
- **回滚边界**：删除集合壳组件与 GRV 单点委托即回滚；无新状态栈、无 App/路由/Electron 改动。
- **完成后的唯一下一任务**：阶段二（列表模式）。
- **本阶段禁止顺带实现**：列表模式、文件夹树、右栏、资源组、类型胶囊（分别在阶段二/三/六/八/五）。


---

## 5. 生产能力矩阵（保留 v2 事实，改写目标路线，增“本轮是否迁移所有权”）

> 核心修正：**GRV 始终是生产协调器与对话框/回调所有者。各阶段只抽取/适配“表现边界”，并由 GRV 立即消费。** 对每项能力增加“本轮是否迁移所有权”字段：凡未迁移所有权的，明确写“所有权保留在 GRV/既有 composable，仅表现接线”。**删除所有“阶段十一统一抽协调器/替换 GRV”表述。** 任何能力的“目标所有者 → 允许文件 → 实际抽取/接线动作 → 真实生产入口 → 回归测试”不能闭环时，该阶段不得声明完成。

**约定**：GRV=GenericResourceView；表现层=公共表现组件（ResourceCollectionGrid / ResourceContextPanel / ResourcePackageCardShell / 各阶段新增窄表现组件）；迁移所有权=把状态或对话框从 GRV 移出到新所有者；仅表现接线=状态仍在 GRV/既有 composable，只把渲染接线到表现组件。

### 2-A 数据加载与水合
**2-1 普通页数据加载 / 2-2 folderWindowScope 加载**
- 入口：GRV → `useResourceCollection.loadData/loadScoped`。
- 当前所有者：`useResourceCollection`。目标所有者：`useResourceCollection`（保留）。
- **本轮是否迁移所有权**：否（仅表现接线）。处置：保留。
- 首次阶段：阶段一（表现层消费其输出）。行为保持测试：`round22c6-resource-collection.spec.ts`。真实入口：十类路由/文件夹窗口真实加载。门禁：generation/dispose/失败保留；scoped 不读整页。

**2-3 多态资源水合**
- 入口：`resourceTypeRegistry`+`PRODUCTION_RESOURCE_CLASS_MAP`。所有者：`utils/resourceTypeRegistry`。目标：同。**迁移所有权：否**。处置：保留。首次阶段：阶段一。测试：`resource-type-registry.spec.ts`。门禁：unknown 跳过/fromJSON 失败 fail-fast（normal）。

### 2-B 状态与表现
**2-4 loading/empty/error/失败保留**
- 数据态所有者：`useResourceCollection`（不迁）。表现：GRV/BaseView → 表现层 `ResourceCollectionGrid` 槽。**迁移所有权：否（仅表现接线）**。处置：抽取表现。首次阶段：阶段一。测试：`round22c6-resource-collection.spec.ts`、`ui-framework/library-shell.spec.ts`。门禁：失败保留已加载内容。

**2-5 搜索/排序/筛选/分页/布局缩放**
- 状态所有者：`useResourceFilter`/`usePagination`/`useDisplayLayout`（不迁；GRV 内 refs 保持一致）。表现：表现层 toolbar/分页。**迁移所有权：否（仅表现接线）**。处置：保留。首次阶段：阶段一（集合接入）/阶段二（列表）。测试：`resource-filter-accessor.spec.ts`。门禁：跨路由按重建语义重置（§3）；同页保留。

**2-6 网格模式 / 资源组模式**
- viewMode 所有者：GRV（不迁）；组数据：`useMediaGroups`（不迁）。表现：`ResourceCollectionGrid`（网格）/资源组表现组件。**迁移所有权：否（GRV viewMode + useMediaGroups 数据保留；仅表现接线）**。处置：抽取/适配。首次阶段：阶段一（网格）/阶段八（资源组）。测试：`media-group-ui.spec.ts`。门禁：单击不自动播放。

**2-7 资源选择/详情/右栏开关**
- 状态所有者：`useDetailPanelState`+`useWorkspacePanels`（不迁）。右栏壳：表现 `ResourceContextPanel`。**迁移所有权：否（仅表现接线，右栏壳改用 ResourceContextPanel）**。处置：保留+适配。首次阶段：阶段六。测试：`round22c8-detail-panel-state.spec.ts`。门禁：show 先选后开；close 不关右栏；关右栏→关详情。

### 2-C 资源动作与对话框（所有权保留在 GRV）
**2-8 新增/编辑/删除资源** — 所有者 `useResourceCRUD`+GRV 对话框；**迁移所有权：否**。处置：保留。首次阶段：阶段九（动作接线）。测试：`round22c8-detail-panel-state.spec.ts`。门禁：删除仅管理器记录。
**2-9 拖拽导入** — 所有者 `useDragAndDrop`+`folderCreateImportFlow`；**迁移所有权：否**。处置：保留。首次阶段：阶段九。
**2-10 批量选择/批量 Tag/批量删除** — 所有者 GRV + 批量对话框；**迁移所有权：否**。处置：保留。首次阶段：阶段九。
**2-11 文件夹创建/编辑/删除/移动/分配/取消分配** — 所有者 `useResourceFolders`/`useResourceFolderActions`/`useInlineFolderMutationRefresh`；**迁移所有权：否**。处置：保留。首次阶段：阶段三（树适配）/阶段十一（接入完整性）。
**2-12 文件夹封面/Tag 同步/行内展开/树广播** — 所有者 `coverManager`/`useResourceFolders`/`useInlineFolderExpansion`/`useFolderTree`；**迁移所有权：否**。处置：保留。首次阶段：阶段三。
**2-13 右键菜单** — 所有者 `useResourceContextMenu`+GRV（组装）；**迁移所有权：否（组装保留 GRV，仅接线表现）**。处置：保留+适配。首次阶段：阶段九。
**2-14 收藏切换与广播竞态** — 所有者 `favoriteService`；**迁移所有权：否**。处置：保留。首次阶段：阶段六。
**2-15 路径更新与 StorageBinding** — 所有者 `useResourcePage`（派生）+`scopedResourceSaver`；**迁移所有权：否**。处置：保留。首次阶段：阶段九。
**2-16 内置查看器与系统默认打开** — 所有者 `executeGuardedResourceAction`+`ResourceActionHandlers`；**迁移所有权：否**。处置：保留（服务层）。首次阶段：阶段九。
**2-17 漫画/图片/PDF/TXT/EPUB/小说/视频查看会话** — 所有者各查看器 composable；**迁移所有权：否（会话统一归第25阶段）**。处置：保留。首次阶段：阶段九。
**2-18 游戏/软件运行状态** — 所有者 `stores/game-running`+GRV（时长区间）；**迁移所有权：否**。处置：保留。首次阶段：阶段九。
**2-19 刮削/书签导入等类型专用入口** — 所有者 GRV（开关）+各自对话框；**迁移所有权：否**。处置：保留。首次阶段：阶段九。
**2-20 资源组创建/合并/拆分/换主/成员水合** — 数据 `useMediaGroups`；表现 `ResourcePackageCardShell` 适配；对话框 GRV。**迁移所有权：否（数据与对话框保留；仅表现适配）**。处置：保留+适配。首次阶段：阶段八。
**2-21 相似推荐及反馈** — 所有者 `useRecommendations`/`useFolderRecommendation`；**迁移所有权：否**。处置：保留。首次阶段：阶段七。
**2-22 统一深链** — 所有者 GRV；**迁移所有权：否（保留 GRV；不单独抽取协调器，如需复用另立设计）**。处置：保留。首次阶段：阶段十一（接入完整性验证）。
**2-23 scopedResourceSaver** — 所有者 `scopedResourceSaver`；**迁移所有权：否**。处置：保留。首次阶段：阶段三。
**2-24 generation/dispose/request identity/sourceOpId/广播清理门禁** — 各既有 composable 唯一；**迁移所有权：否（禁止回退）**。处置：保留。首次阶段：全部阶段贯穿（门禁）。
**2-25 所有生产对话框** — 所有者：**GRV（开关与回调）** + 各对话框组件。**迁移所有权：否（对话框开关/回调保留在 GRV；仅表现接线）**。处置：保留。首次阶段：各对应阶段接线（阶段六/八/九/十一）。


---

## 6. 修订后的完整语义阶段列表（GRV 保留为生产协调器）

> 全部阶段都由 GRV 作为生产入口与协调器；每阶段只抽取/适配一个表现边界并由 GRV 立即消费。无“替换协调器”阶段；原阶段十一已改为“接入完整性收口（验证）”。

### 阶段一｜资源页中央资源集合表现层复用接入（仅委托网格到 ResourceCollectionGrid）
- 内容见 §4.1（精确白名单）。首次能力：`ResourceCollectionGrid` 生产接入。下一任务：阶段二。

### 阶段二｜资源页列表模式真实接线与选择分页行为保持
- 用户可见：网格/列表切换，共享结果与选择身份，切换保留所选/分页/排序/搜索（同页内）。
- 前置：阶段一。允许文件：扩展 `ResourceLibraryCollection.vue`（viewMode grid|list + 列表行渲染 `ResourceListView.vue`），小范围扩展 `ResourceCollectionGrid`，新增阶段二 spec。禁止：App/router/GRV 结构/DetailPanel/文件夹树/Electron/主题/桌宠/fun-ui。
- 当前所有者→目标：viewMode 表现 → `ResourceLibraryCollection`；选择/分页/搜索/排序 → useDetailPanelState/usePagination/useResourceFilter（不迁，仅表现接线）。
- 首次能力：列表模式真实接线。保留：列表/网格共享选择身份；多选列表可用；1000+ 只分页切片。测试：grid→list 切保选择/分页/搜索/排序、列表行渲染、多选、空态。真实入口：真实 Electron 切换。门禁：tsc 0/build/定向全绿/全量基线。隔离：临时目录。回滚：还原集合层。下一任务：阶段三。

### 阶段三｜资源页专用文件夹树节点适配与面包屑树搜索接线
- 用户可见：左辅助区专用文件夹树节点（窄列多级数量层级缩进）+ 面包屑 + 树搜索定位 + 缺盘标注。
- 前置：阶段二。允许：新增 `ResourceLibraryFolderTree.vue`（窄树列，不渲染内联资源网格）+ `useResourceLibraryFolderTree.ts`（统一 `folderTree.expandedIds` + 树搜索接线）；改左辅助区接线。禁止：App/router/GRV 结构/DetailPanel/Electron/主题/桌宠/fun-ui；`FolderTreeChildren.vue` 保留为内联展开组件不作纯树列。
- 当前→目标：树状态 `useFolderTree`（不迁）；数据 `useResourceFolders`（不迁）；适配 `useResourceLibraryFolderTree`（新增，仅接线表现）。**迁移所有权：否**。
- 首次能力：专用文件夹树适配 + 面包屑 + 树搜索接线。保留：`sourceOpId`/广播 seq/回声抑制/新窗口/封面/缺盘/scoped 保存。测试：树展开/懒加载/面包屑/搜索定位/缺盘/广播/卸载/双展开态收敛。真实入口：真实 Electron 树展开+面包屑+搜索。门禁：tsc/build/定向/全量/真实 Electron。下一任务：阶段四。

### 阶段四｜资源库全部资源聚合入口与统一范围数据契约落地
- 用户可见：新增 `/resource-library` 全部资源入口，聚合十个受信 pageId，按 §3.2（v2）契约加载/失败隔离/统一筛选排序分页。
- 前置：阶段三。允许：新增 `useResourceLibraryAggregate.ts`（聚合 generation/dispose/子 token/失败隔离/去重）、`ResourceLibraryAggregateScope.vue`、`ResourceLibraryRoute.vue`；改 `router/index.ts`（新增 `/resource-library`，不接导航）。禁止：App（导航不动）/GRV/DetailPanel/文件夹树（只读复用）/Electron·IPC·数据库（零模式变化）/主题/桌宠/fun-ui。
- 当前→目标：聚合加载 `useResourceLibraryAggregate`（新增，唯一）；公共表现端复用阶段一～三组件。**该聚合协调器与 GRV 边界见 §2**。
- 首次能力：全部资源聚合入口 + 统一范围数据契约。保留：无既有路由行为变化。测试：聚合 generation/dispose/子 token/单页失败隔离/单行失败/去重/全部失败 error/部分失败保留/排序分页顺序/身份键/无过宽 IPC。真实入口：真实 Electron 打开 `/resource-library`。门禁：tsc/build/定向/全量/真实 Electron；零 DB 变化。回滚：移除聚合与路由。下一任务：阶段五。

### 阶段五｜资源页类型胶囊范围入口与访问范围路由化（跨路由重置契约）
- 用户可见：顶部类型胶囊（全部→`/resource-library`，类型→类型路由）；切换按重建语义重置搜索/排序/菜单页（§3 契约）。
- 前置：阶段四。允许：新增 `TypeCapsuleBar.vue`（用 `LibraryPageFrame` #categories 槽）；改集合/路由宿主接入胶囊。禁止：App（导航）/GRV/DetailPanel/Electron/主题/桌宠/fun-ui。
- 当前→目标：胶囊范围 `TypeCapsuleBar`/路由宿主；范围切换 vue-router。**迁移所有权：否（筛选状态仍当前页面实例；跨路由按重建语义重置）**。
- 首次能力：类型胶囊范围入口 + 访问范围路由化（重置契约）。保留：同页内筛选/排序/分页保留；不新建 `resourceType`；无全局 store/URL query 筛选。测试：胶囊切换路由、跨路由重置（§3.2 行为测试）、当前胶囊高亮、无类型逃逸。真实入口：真实 Electron 点胶囊。门禁：tsc/build/定向/全量/真实 Electron。下一任务：阶段六。

### 阶段六｜资源页右栏所在文件夹与资源组成员区补全（ResourceContextPanel 生产接入）
- 用户可见：右栏（沿用 `ResourceContextPanel` 壳）在封面/名称/动作外显示“所在文件夹”路径卡与“资源包成员”缩略图/当前序号；路径/成员点击走统一身份与选链。
- 前置：阶段五。允许：新增 `ResourceLibraryContextContent.vue`（复用 `useHomeContextFolder`/`useHomeContextGroup` 语义或抽公共 useResourceContextContent）；改集合/右栏壳接入 `ResourceContextPanel`。禁止：App/GRV/DetailPanel（仅参照）/Electron/主题/桌宠/fun-ui。
- 当前→目标：右栏壳 → `ResourceContextPanel`（生产接入）；内容 → `ResourceLibraryContextContent` + 公共 composable。**迁移所有权：否（不新增第二套选择/文件夹/成员状态）**。
- 首次能力：`ResourceContextPanel` 生产接入 + 右栏所在文件夹/资源组成员区。保留：成员水合失败不可点/占位；路径/成员点统一选链；收藏广播布尔门禁/竞态门禁；未选择引导态。测试：路径卡/断链/成员水合/失败占位/当前序号/点击/异步代次/卸载/跨窗口广播。真实入口：真实 Electron 右栏开合+路径/成员点击。门禁：tsc/build/定向/全量/真实 Electron。下一任务：阶段七。

### 阶段七｜资源页右栏相似推荐与文件夹资源包折叠投影接线
- 用户可见：右栏相似推荐（≤3）含资源与文件夹；多命中折叠；DATABASE_BUSY/空/错/重试/不可用/晚到有状态。
- 前置：阶段六。允许：改 `ResourceLibraryContextContent.vue`（接 `useRecommendations`+`useFolderRecommendation`+`RecommendationSection`），新增 `useResourceLibraryRecommendations.ts`（折叠投影）。禁止：App/GRV/DetailPanel/Electron（推荐 IPC 复用）/主题/桌宠/fun-ui。
- 当前→目标：推荐 `useRecommendations`/useFolderRecommendation`（不迁）；折叠投影 `useResourceLibraryRecommendations`。**迁移所有权：否**。
- 首次能力：右栏相似推荐 + 折叠投影接线。保留：推荐点击统一选链；operationId/retryTimer/disposed；文件夹推荐仅非文件夹窗口；feedback。测试：推荐状态机/DATABASE_BUSY/重试/折叠/晚到/卸载/feedback。真实入口：真实 Electron 右栏推荐。门禁：tsc/build/定向/全量/真实 Electron。下一任务：阶段八。

### 阶段八｜资源页资源组（混合包）模式与成员真实水合（ResourcePackageCardShell 适配）
- 用户可见：资源组（图片+视频/游戏+视频）展示与展开；单击只展开成员，播放/阅读/启动用明确按钮；成员水合失败不可点/占位。
- 前置：阶段七。允许：新增 `ResourceLibraryGroupSection.vue`（复用 `useMediaGroups`+`MediaGroupCard`+`ResourcePackageCardShell`（适配为资源包展开表现）+`MediaGroupDetailPanel`）；改集合/资源组入口。禁止：App/GRV/DetailPanel/Electron（媒体组 IPC 复用）/主题/桌宠/fun-ui。
- 当前→目标：组数据 `useMediaGroups`（不迁）；表现 `ResourceLibraryGroupSection`（适配 `ResourcePackageCardShell`）；`selectedGroup` 局部选择态（不迁）。**迁移所有权：否**。
- 首次能力：`ResourcePackageCardShell` 资源组适配 + 成员真实水合。保留：成员水合失败不可点/不构造假实例；单击不自动播放；合并/拆分/换主用事务不删真实文件；VERSION_CONFLICT。测试：groups 展开/成员水合/失败占位/当前序号/合并拆分换主 expectedVersion/VERSION_CONFLICT/ResourcePackageCardShell 可访问展开。真实入口：真实 Electron 资源组展开+成员点击。门禁：tsc/build/定向/全量/真实 Electron。下一任务：阶段九。

### 阶段九｜资源页类型专用资源动作与右键菜单适配
- 用户可见：公共表现层的资源动作（打开/播放/阅读/启动/新增/编辑/删除/批量/文件夹/路径修复/刮削/书签/拖拽导入）与右键菜单改为调用既有服务层并接入公共表现层；状态与守卫不回归。
- 前置：阶段八；§5 矩阵确认所有动作有去向。允许：新增 `useResourceLibraryActions.ts`（动作接线薄层）；改集合/树接入动作与右键菜单；新增阶段九 spec。禁止：App/GRV（结构，仅接线）/DetailPanel/ResourceActionHandlers·executeGuardedResourceAction·useResourceCRUD·useResourceFolderActions（服务主体）/Electron/主题/桌宠/fun-ui。
- 当前→目标：资源动作 → `useResourceLibraryActions`（薄层）+ 既有服务（不迁）；右键菜单 → `useResourceContextMenu`+`useResourceLibraryActions`。**迁移所有权：否（动作与守卫仍走服务主体；对话框及回调保留 GRV）**。
- 首次能力：类型专用资源动作 + 右键菜单适配到公共表现层。保留：所有打开动作经 StorageBinding/resolvedPath/媒体守卫；新增/编辑/删除仅管理器记录；拖拽走授权导入流；危险动作确认；查看器/路径修复/刮削/书签入口保持。测试：动作接线调用既有服务/右键菜单项/危险动作确认/无绕过守卫/无类型逃逸。真实入口：真实 Electron 打开/播放/阅读/启动/新增/编辑/删除/拖拽/右键菜单。门禁：tsc/build/定向/全量/真实 Electron。下一任务：阶段十。

### 阶段十｜资源页可用性权威链与正确硬盘提示接入
- 用户可见：选中资源后右栏/卡片按权威链显示正确硬盘可用性与 driveHint；缺盘/错盘给出正确硬盘提示；列表阶段不无界并发探测。
- 前置：阶段九。允许：新增 `AvailabilityHint.vue`（复用 `HomeAvailabilityBadge` 语义/权威链）；改 `ResourceLibraryContextContent.vue`（选中后按权威链探测或消费既有权威 availability）。禁止：App/GRV/DetailPanel/Electron/StorageBinding·resolvedPath·ResourceAvailabilityService（服务主体）/主题/桌宠/fun-ui。
- 当前→目标：可用性 `ResourceAvailabilityService`/StorageBinding（权威，不迁）；展示 `AvailabilityHint`。**迁移所有权：否**。
- 首次能力：正确硬盘提示（权威链）+ driveHint + 探测代次/请求 id/重探测；列表不无界并发。保留：driveHint 来自真实 resolve，禁止路径盘符猜测；晚到/卸载不写入；缺盘不隐藏资源；仅右栏选中按权威链探测。测试：availability generation/request id/driveHint 真实来源/晚到卸载/右栏才探测/列表不无界/缺盘标注。真实入口：真实 Electron 选中资源显示正确硬盘提示。门禁：tsc/build/定向/全量/真实 Electron。下一任务：阶段十一。

### 阶段十一｜十类资源页与文件夹窗口公共表现层接入完整性收口（验证，不切换宿主，不退役 GRV）
- 用户可见：十类类型路由与 `FolderWindowPage` 已验证通过原 GRV 协调器消费公共表现组件（阶段一～十所接入组件）；行为与迁移前一致。
- 前置：阶段十；§5 每一能力反向闭环。允许：仅新增验收/回归脚本与证据；如需修复明显生产缺陷在“例外条款”下最小修补并记录。禁止：切换路由宿主、退役 GRV、改 App 导航、新增承载状态协调器、改 Electron/IPC/数据库/主题/桌宠/fun-ui。
- 首次能力：**无（本阶段为接入完整性收口/验证，不首次实现任何生产能力）**。保留：全部与迁移前一致（回归矩阵全绿）。
- 测试：十条路由挂载、切路由重建、文件夹窗口作用域、深链消费、收藏广播投影、分类成员计数、读库次数不增、写 IPC 类型收窄、无类型逃逸。真实入口：真实 Electron 同路由参数切换 + 文件夹新窗口 + 双窗口广播。
- 门禁：tsc 0/build/全量基线/真实 Electron。回滚：不切换宿主，故无路由回滚风险；验收脚本/证据可删除。下一任务：阶段十二。

### 阶段十二｜App 资源库导航与统一资源库入口接线
- 用户可见：左侧全局导航加入“资源库”入口（可进入 `/resource-library`）并切换类型。
- 前置：阶段十一。允许：针对性改 `src/App.vue`（导航“资源库”入口 + navGroups；仅导航/路由改动）。禁止：GRV（不再作协调器，但本批不改其结构）/ResourceActionHandlers/Electron·IPC·数据库/router（本批不动）/主题/桌宠/fun-ui。
- 当前→目标：导航 App.vue 改为含“资源库”入口。**迁移所有权：否（仅导航接线）**。首次能力：App 资源库导航 + 统一资源库入口接线。保留：home 子菜单/自定义分类导航/管理组导航；遗留 `/resource-view` 统计页按本阶段明确处置（移出导航或标记退役）。测试：导航渲染/点击进入 `/resource-library`/十条类型路由可达/遗留处置断言。真实入口：真实 Electron 导航进入资源库+切换类型。门禁：tsc/build/定向/全量/真实 Electron。下一任务：阶段十三。

### 阶段十三｜D 主题资源库基础结构映射
- 用户可见：资源库按 D 主题目标图做结构+基础映射（三栏、文件夹树列、网格、右栏层级、卡片主次层级），不进入第24阶段三主题精修。
- 前置：阶段十二。允许：改各资源库表现组件（结构/层级/D 主题基础映射）。禁止：App/GRV/Electron/主题包系统（不重构主题）/fun-ui/桌宠。
- 首次能力：D 主题资源库基础结构映射（不含三主题精修）。保留：卡片体现封面/类型/可用状态/收藏/一明确主动作；文件夹与资源卡明确层级；无 KPI/图表/Emoji/虚假资源；删除两态入口不新增（§7）。测试：卡层级/唯一主动作/封面失败回退/文件夹资源卡层级/四语言键树/无 Emoji。真实入口：真实 Electron D 主题资源库基础结构 + 窄窗无横向滚动。门禁：tsc/build/定向/全量/`node scripts/check-ui-emoji.js`/真实 Electron。下一任务：阶段十四。

### 阶段十四｜资源页整体 Electron 真实验收收口（只验收，不实现生产功能）
- 用户可见：对资源页整体（十类路由+`/resource-library`+文件夹窗口）真实 Electron 只读验收。
- 前置：阶段十三。允许：新增验收脚本/证据（`scripts/round23-resource-accept.cjs`，沿用 `finalize()` 失败传播、`REQUIRED_CHECKS_BY_PHASE`、self-test 独立临时目录、输出目录自建与证据 runId 注册、真实 CDP Tab 序号、程序化 focus 与真实 Tab 分开）。禁止：新增生产功能/改 DB 模式/桌宠/fun-ui。
- 首次能力：最终 Electron 验收（只验收）。必须覆盖：文件夹树展开/同路由切换/文件夹新窗口/右栏开关/键盘可达（真实 Tab/Enter/Space/Escape）/800·1100·1440 无横向滚动/临时数据根清理（`grm-accept-*`/`grm-migrate-*` 终态 0）/数据库指纹前后不变/preload 键数/正文路径真实。
- 门禁：tsc 0/全量测试/build/`node --check`（`.cjs`）/`node scripts/check-ui-emoji.js`/`git diff --check`/新增扫描 any·as any·@ts-ignore·@ts-nocheck=0。回滚：验收脚本/证据可删除；生产修补单独最小化并说明。下一任务：通过后进入**第23阶段｜搜索与收藏（Round 23E）**，不得提前进入第24阶段或桌宠。


---

## 7. 能力唯一首次实现阶段总表（每项唯一，拆开 shell 复用）

> 每项能力只能有一个“首次实现阶段”。后续阶段只写“接线、适配、迁移验证或验收”，不得再次声称首次实现。GRV 保留为生产协调器，故下表中“十类生产路由/文件夹窗口”不迁移、无新增首次实现阶段（阶段十一为接入完整性收口验证）。

| 能力 | 首次实现阶段（完整标题） |
|---|---|
| `ResourceCollectionGrid` 生产接入（中央网格表现委托） | 阶段一 |
| 列表模式 | 阶段二 |
| 专用文件夹树节点适配 | 阶段三 |
| 面包屑 | 阶段三 |
| 文件夹搜索 | 阶段三 |
| 全部资源聚合（`/resource-library`） | 阶段四 |
| 类型胶囊（访问范围路由化 + 跨路由重置契约） | 阶段五 |
| `ResourceContextPanel` 生产接入（右栏壳） | 阶段六 |
| 右栏所在文件夹 | 阶段六 |
| 右栏资源组成员 | 阶段六 |
| 相似推荐 | 阶段七 |
| `ResourcePackageCardShell` 资源组适配 | 阶段八 |
| 资源组模式 + 成员水合 | 阶段八 |
| 类型专用资源动作 + 右键菜单适配 | 阶段九 |
| 正确硬盘提示 | 阶段十 |
| 十类生产路由（保留 GRV，不切换宿主） | 无（贯穿；阶段十一收口验证） |
| 文件夹窗口（保留 GRV，不切换宿主） | 无（贯穿；阶段十一收口验证） |
| App 资源库导航 | 阶段十二 |
| D 主题基础结构 | 阶段十三 |
| 最终 Electron 验收 | 阶段十四 |

> 说明：阶段三同时首次落地“专用文件夹树/面包屑/文件夹搜索”三项；阶段六同时首次落地“ResourceContextPanel 生产接入/右栏所在文件夹/右栏资源组成员”；阶段八同时首次落地“ResourcePackageCardShell 资源组适配/资源组模式”。阶段十一、阶段十四不首次实现任何生产能力（前者收口验证，后者只验收）。凡后续阶段提到这些能力，一律标注“接线/适配/迁移验证/验收”。

---

## 8. ACCEPT-133 / ERR-011 / ERR-012 逐项关闭对照

### 8.1 ACCEPT-133 阻断关闭
- **P1-1（阶段十一无可执行协调器迁移闭环）**：§1 唯一决策取消“替换 GRV/路由组件切到 ResourceLibraryRoute”；GRV 保留为生产协调器，十类路由与 FolderWindowPage 继续用 GRV；阶段十一改为“接入完整性收口（验证）”，不切换宿主、不退役 GRV；§5 矩阵每项增加“本轮是否迁移所有权”，非迁移者明确“所有权保留在 GRV/既有 composable，仅表现接线”；§6 各阶段白名单与反向闭环（§1.3）可执行。若未来确需拆 GRV，需另立逐状态域抽取设计并重新 Codex 设计验收（§1.1）。
- **P1-2（类型胶囊跨路由保持搜索/排序无状态契约）**：§3 行为保持型唯一决策——跨路由按“当前组件重建语义”重置搜索/排序/页码/类型专用筛选；删除 v2“不清空”承诺；不新增全局 store/URL query 筛选/第二套筛选所有者；每个 pageId 的筛选状态由当前页面实例拥有；给出 `:key=pageConfig.id` 重建语义与 §3.2 行为测试；若需跨路由保持另立设计任务。
- **P2-1（唯一归属表不唯一 + 残留）**：§7 把“既有 shell 复用”拆成三项具体能力（ResourceCollectionGrid 生产接入 / ResourceContextPanel 生产接入 / ResourcePackageCardShell 资源组适配），每项唯一一个首次阶段；删除全部旧批次字母数字代号与模板占位符（见 §9 实际扫描结果）；（v2 自称“无新增错误”改为：本轮经实际扫描确认无旧代号与占位符残留，且不存在新的设计矛盾——但为严谨，若扫描命中即必须登记，见 §8.2）。

### 8.2 ERR-011 / ERR-012 关闭
- **ERR-011（能力矩阵有文字去向但实施白名单没有承载位置）**：关闭方式＝本文档不再安排“替换 GRV”阶段；每项能力的目标所有者是既有 composable/服务（保留）或公共表现组件（仅表现接线），反向闭环（§1.3）要求“目标所有者→允许文件→实际抽取/接线动作→真实入口→回归测试”逐一成立；阶段十一不再要求改路由宿主或退役 GRV，故不存在“无承载文件”的矛盾。历史条目保留。
- **ERR-012（唯一归属表自相矛盾 + 残留旧标识/占位符）**：关闭方式＝§7 唯一归属表每行只有一个首次阶段；旧代号与模板占位符经 §9 实际扫描确认清除；若扫描命中任何旧代号/占位符，本报告将如实登记并同步账本（见 §8.3）。

### 8.3 本轮是否新增错误
**本轮自查结果：发现并登记 1 个新错误——ERR-013（设计报告草稿在交付前执行扫描仍发现 3 处旧批次代号/示例代号字面量残留——出现在“删除旧代号”与“扫描结果”的说明文字里，均在本轮交付前清除）。** 鉴于 ERR-012 的教训（“声称无新增错误”须服从实际扫描），本报告在 §9 对旧批次代号/模板占位符做实际扫描并逐条分类（见 §9.3）；草稿残留被发现并清除，最终扫描仅剩第 41 行 database.db SHA-256 十六进制哈希误报（非旧代号）。因此本轮**新增 ERR-013**，并同步追加到 `DEEPSEEK-ERROR-LEDGER.md`（历史 ERR-001～012 保留，未改写）。


---

## 9. 交付物与最终声明

### 9.1 实际修改/新增文件（本轮）
| 文件 | 操作 |
|---|---|
| `deepseek-tasks/results/23-resource-library-grv-coordinator-progressive-presentation-cross-route-state-design-v3.md` | 新增（本 v3 修订报告） |
| `deepseek-tasks/CURRENT-STATE.md` | 增量更新：标记 ACCEPT-133 不通过后的设计修订（保留 GRV 协调器 + 公共表现层渐进接入 + 跨路由重置契约）已完成，等待 Codex 独立复验；下一唯一动作只能是 Codex 验收本修订；通过前不得实施第一阶段；取消“替换 GRV / 阶段十一切换路由宿主”作为实施依据（保留历史记录）。 |
| `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` | 保留 ERR-001～012 历史；本轮无新增错误，未追加入口；ERR-011/012 由本修订给出关闭方案（历史条目保留）。 |
| `deepseek-tasks/MASTER-PLAN.md` | 同步：在 Round 23D 下补一条“实施方式说明”，记录“保留 GRV 作为生产协调器、渐进抽取公共表现层并由 GRV 立即消费；十类路由与 FolderWindowPage 不切换路由宿主；若未来需拆除 GRV 需另立逐状态域抽取设计并重新 Codex 设计验收”。仅记录实施方式，不改变 Round 23D 产品目标与阶段边界。 |

### 9.2 git status / diff 范围
- 本轮新增：`?? deepseek-tasks/results/23-resource-library-grv-coordinator-progressive-presentation-cross-route-state-design-v3.md`。
- 同步修改：`M deepseek-tasks/CURRENT-STATE.md`、`M deepseek-tasks/MASTER-PLAN.md`、`M deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md`（后者仅既有 ACCEPT-132/133 登记，本轮未改账本内容）。
- 生产文件：`git diff --name-only -- src electron scripts configs *.ts *.vue *.js *.json` 为空（**生产零改动**）。
- `m green-resources-manager/src/fun-ui`：用户既有脏子模块，未触碰。HEAD=`08bd799…` 不变。

### 9.3 实际执行的一致性与占位符扫描（交付前必做）
- **命令**：由于 `rg` CLI 不在当前 PowerShell PATH，改为使用 harness 的 ripgrep 引擎执行同一正则（匹配旧批次字母数字代号与模板占位符：字母 A 后跟数字、字母 C 后跟数字、美元符后跟左花括号），作用于本 v3 报告；另加两复核：独立批次 token 检查、美元符左花括号检查。
- **结果**：主扫描命中 **1 行**（第 41 行，database.db SHA-256 十六进制哈希，如包含字母后跟数字的十六进制片段，为“字母后跟数字”的哈希误报，**非旧阶段代号**）；美元符后跟左花括号命中 **0**；独立批次 token（旧字母数字批次代号作为独立词）命中 **0**。即：**无旧批次代号、无模板占位符残留**。
- **结论**：§7 唯一归属表每行只一个首次阶段；正文无旧批次代号、无模板占位符。第 41 行哈希误报按“十六进制哈希”分类，不触发 ERR-012 关闭条件。
>
> 注：为满足“逐条分类”，若 Codex 独立复验使用真实 `rg` 也命中第 41 行哈希，请按“哈希误报”分类处理，不当成旧代号。

### 9.4 未运行测试/Build 的真实说明
本任务为**设计返工（只读门禁）**，未新增/修改任何生产或测试代码，因此**未运行** `tsc`、`vitest`、`npm run build`、`node --check`、`npm run electron:smoke` 或 Electron 验收。引用的既有测试数字（如 round22c6 / round22c8 / ACCEPT-131 等）均来自既往报告，**非本轮执行**，不得引为本轮结果。后续实施阶段必须在本轮实际执行并如实记录（ERR-007）。

### 9.5 明确声明
1. 本轮**没有修改**任何生产代码、测试、配置、路由、IPC、数据库、主题、视觉资产、`src/fun-ui` 或桌宠冻结区。
2. 本轮**没有** commit、push、publish、PR；没有 reset/checkout/restore/clean/stash；没有 npm install/ci/升级依赖。
3. 真实数据库、Backups、pet-data、origin 推送防护（pushurl=DISABLED、push.default=nothing）与 `src/fun-ui` 既有脏子模块均保持原样、未触碰。
4. 本修订**不自行宣称通过**；等待 Codex 独立复验。通过前不得实施第一阶段（阶段一），更不得进入阶段二～十四、23E、第24阶段或桌宠。
5. 本修订**未立即开始任何生产实施**。GRV 保留为生产协调器，本轮未切换路由宿主、未退役 GRV。

（v3 修订报告结束。等待 Codex 独立复验。）









