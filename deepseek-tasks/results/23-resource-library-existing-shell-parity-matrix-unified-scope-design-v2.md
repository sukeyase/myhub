# 第23阶段｜资源库既有壳层复用、生产能力迁移矩阵与统一范围契约设计修订（v2）

- 任务类型：设计返工（只读）
- 日期：2026-08-28
- 设计编号：PLAN-106 修订（对应 ACCEPT-132 不通过后的返工）
- 前序：`results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md`（PLAN-106 原始设计，保留为历史记录，本修订不再以其为实施依据）；`results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design-codex-acceptance.md`（ACCEPT-132，本次必须全部关闭其 P1-1～P1-4 与 P2-1）。
- 结论状态：**不自行宣称修订已通过；等待 Codex 独立复验。通过前不得实施本设计任何阶段。**
- 本轮性质：只修订设计报告、CURRENT-STATE 与错误经验账本；**未修改任何生产代码、测试、配置、路由、IPC、数据库、主题或视觉资产。**
- 真实可信 HEAD：`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`

---

## 0. 本轮必须先行报告（实际执行输出）

### 0.1 git status --short --branch

```
## main...origin/main [ahead 49, behind 462]
 M deepseek-tasks/CURRENT-STATE.md
 M deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md
 m green-resources-manager/src/fun-ui
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design-codex-acceptance.md
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md
```

说明：`deepseek-tasks/CURRENT-STATE.md` 与 `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` 的既有改动为 ACCEPT-132 评审登记（非本轮）；`fun-ui` 为用户既有脏子模块（未触碰）；两个 `results/23-resource-page-folder-tree-*` 文件为本报告前序与验收记录（历史保留）。本轮将新增本 v2 报告并同步 CURRENT-STATE/账本。

### 0.2 git rev-parse HEAD
```08bd79981a0cc4573a27905d8f9bcf80e84fc4f1```

### 0.3 git diff --stat
``` deepseek-tasks/CURRENT-STATE.md         | 18 +
 deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md | 30 +
 green-resources-manager/src/fun-ui      |  0
 3 files changed, 48 insertions(+)```
（既有登记变化；本轮将在现有基础上追加。）

### 0.4 origin.pushurl / push.default
```DISABLED / nothing```

### 0.5 当前数据库指纹
database.db SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`；主 Backups 670 / 65863680；pet-data.json 不存在。

### 0.6 src/fun-ui 状态及不触碰声明
`git -C green-resources-manager/src/fun-ui status --short --branch` 显示 16 个既有修改文件（FunButton/FunDataTable/FunAchievementItem/FunEmptyState/FunStatistic/FunDropZone/FunRate/FunShortcutInput/FunAlert/FunConfirmDialog/FunContextMenu/FunModal/FunNotification/FunDropdown/FunMenu/FunPagination）。**本轮未触碰；后续所有阶段白名单均不含 src/fun-ui。**

### 0.7 已阅读关键文件
治理文档：MASTER-PLAN.md、CURRENT-STATE.md、TASK_TEMPLATE.md、DEEPSEEK-ERROR-LEDGER.md（含 ERR-008～010）、visual-baselines/d-resource-library-target-v1-text-spec.md、PLAN-106 设计报告、ACCEPT-132 验收报告。
既有 library-shell 生产引用与测试：`library-shell/LibraryPageFrame.vue`、`ResourceCollectionGrid.vue`、`ResourceContextPanel.vue`、`ResourcePackageCardShell.vue`、`library-shell/index.ts`、`styles/components/library-shell.scss`、`tests/ui-framework/library-shell.spec.ts`、`ui-shell/AdaptiveWorkspaceShell.vue`，以及 GenericResourceView.vue 中 AdaptiveWorkspaceShell + LibraryPageFrame 的实际使用段。

---

## 1. 既有 library-shell 完整审计与唯一裁定

### 1.1 组件事实

| 组件 | 行数 | 契约 | 生产引用（非测试） | 结论 |
|---|---|---|---|---|
| `AdaptiveWorkspaceShell.vue`（ui-shell 目录） | 171 | 三栏工作区壳：#header/#left/#main/#right；800/1100/1440 断点 desktop/tablet/compact（compact=overlay 面板）；左/右开合 + ESC/遮罩 | GRV（generic-resource-workspace）+ Home/Category 工作区 | **直接复用** |
| `LibraryPageFrame.vue` | 47 | 个人收藏馆页框：#header/#actions/#search/#categories/#sections/#detail(aside)/default；container query 响应式；有 detail slot 时才保留右列 | **GRV（第 34～217 行）** | **直接复用** |
| `ResourceContextPanel.vue` | 32 | 右上下文栏壳：#header/#actions/content/footer；ARIA；带 title | HomeWorkspaceShell + CategoryCenterWorkspace | **直接复用**（作为资源页右栏壳） |
| `ResourceCollectionGrid.vue` | 89 | 收藏集合：`viewMode: 'grid'|'list'`、`state: ready|loading|empty|error`、`itemKey`、#{toolbar/item/loading/error/empty} 槽、`role=list/listitem`、`data-view-mode` | **仅导出于 index.ts，无生产引用** | **小范围扩展 + 接入** |
| `ResourcePackageCardShell.vue` | 63 | 资源包展开壳：#toggle(role=button/aria-expanded)/#cover/#summary/#actions/#details；单击只发 `toggle`，不隐式播放；键盘 Enter/Space | **仅导出于 index.ts，无生产引用**（HomePackageCard 明确不使用：其是横向折叠行，home 用竖版大卡） | **适配**（作为资源包/媒体组展开表现层） |
| `library-shell/index.ts` | 4 | 统一导出四组件 | — | **直接复用**（保留导出） |
| `styles/components/library-shell.scss` | — | 上述组件共享样式；container query 46rem/32rem 断点 + `prefers-reduced-motion` | 被四组件引用 | **直接复用** |

### 1.2 事实更正（回应 ACCEPT-132）

- `ResourceCollectionGrid` 已有 `grid|list` 表现契约与 loading/empty/error 状态槽，**只是尚未接入十类生产资源页**。因此**“列表模式”不是仓库完全没有列表壳**，而是**缺少列表表现真实接线与列表专用行渲染**。原设计“列表视图真正缺失”的表述不准确。
- 当前只确认`usePagination`的分页切片，**没有资源列表虚拟化实现**。修订版把虚拟化列为**待按性能证据裁定**，不得写成“复用既有虚拟化”。
- `FolderTreeChildren.vue` 是**网格内联展开组件**，会同时渲染子文件夹卡和子资源网格，**不是可直接放入窄树列的纯树节点组件**。修订版定义适配边界（见阶段三）。

### 1.3 唯一裁定（禁止再提平行 Workspace/Grid/List/Package 壳）

1. **外壳**：直接复用 `AdaptiveWorkspaceShell` + `LibraryPageFrame`（GRV 已使用），不再新建 Workspace。
2. **集合表现**：扩展并接入 `ResourceCollectionGrid` 作为唯一集合表现层（覆盖 grid/list/状态），不再新建 Grid/List 卡体系；仅在需要时扩展其槽与道具。
3. **右栏**：直接复用 `ResourceContextPanel` 作为资源页右栏壳，内容由右栏内容组件/既有 DetailPanel 适配填充。
4. **资源包展开**：适配 `ResourcePackageCardShell` 作为资源包（媒体组）展开表现层（可访问、不隐式播放），不再新建 Package 壳。
5. **退役/不新增**：不新建任何并行 Workspace/Grid/List/Package 组件；`pages/ResourceView.vue`（遗留硬盘统计页）保持历史记录，后续按阶段明确其处置（见阶段十一/十二），不当资源库主体。



---

## 2. 完整生产能力迁移矩阵

> 作用：证明任何生产路由切换前，GenericResourceView 的每一项真实能力都有唯一去向。矩阵按“能力 → 当前入口 → 当前所有者 → 当前文件 → 目标所有者 → 处置 → 首次阶段 → 允许文件 → 行为保持测试 → 真实入口测试 → 切换门禁”11 项逐行给出。**任何能力无闭环，就不得安排十类路由切换（阶段十一）。**

**说明：**“目标所有者”=抽取后该能力唯一归属的组件/composable/服务；“处置”=保留（不迁移，原样为 GRV 生产能力）/ 抽取（从 GRV 抽出到可复用边界）/ 适配（复用既有 service/组件并做小范围改造）/ 迁移（移入公共表现层或聚合层）/ 退役（历史遗留，不进入生产）。

### 2.A 数据加载与水合

**2-1 普通页数据加载（sqliteGetPageData）**
- 用户可见能力：进入十类资源页能加载该类型数据。
- 当前真实入口：`GenericResourceView.onMounted` → `collection.loadData(pageId)`（GRV 3977）。
- 当前唯一状态所有者：`useResourceCollection`（generation+disposed；isLoadingData/hasLoadedData）。
- 当前生产文件：`src/composables/useResourceCollection.ts`。
- 修订后目标所有者：`useResourceCollection`（保留，作为唯一加载器；上层仅提供 pageId/scope）。
- 处置：**保留**（已收口，不改）。
- 首次阶段：阶段一（作为抽取集合表现层时其数据源不变，仅表现层复用）。
- 允许修改文件：阶段一新增集合表现组件，不改 useResourceCollection。
- 行为保持测试：`round22c6-resource-collection.spec.ts`（generation/dispose/失败保留）。
- 真实生产入口测试：十类路由真实加载（阶段十一总回归）。
- 生产切换前完成条件：useResourceCollection 仍为唯一加载器，集合表现层只读其输出。

**2-2 folderWindowScope 作用域加载（folderChildren）**
- 当前真实入口：`FolderWindowPage.vue` → GRV `collection.loadScoped(folderId)`（GRV scoped 分支 3979 前）。
- 当前所有者：`useResourceCollection`。
- 生产文件：`src/composables/useResourceCollection.ts`。
- 目标所有者：`useResourceCollection`（保留）。
- 处置：**保留**。
- 首次阶段：阶段三（文件夹窗口作用域随树适配一并接线）。
- 允许文件：阶段三新增树适配组件；不改 useResourceCollection。
- 行为保持测试：`folder-window-scoped-view.spec.ts`、`round22c6-resource-collection.spec.ts`。
- 真实入口测试：文件夹窗口真实打开（阶段十一）。
- 门禁：scoped 模式不读整页、不触发 normal 回调。

**2-3 多态资源水合（按真实 resourceType 实例化）**
- 当前真实入口：`useResourceCollection` 的 normalHydrator/scopedHydrator（GRV 传 `PRODUCTION_RESOURCE_CLASS_MAP` + `createResourceClassByTypeMap`）。
- 当前所有者：`useResourceCollection` + `utils/resourceTypeRegistry.ts`。
- 生产文件：`src/utils/resourceTypeRegistry.ts`、`configs/batchImportResourceMap.ts`。
- 目标所有者：`utils/resourceTypeRegistry`（保留）。
- 处置：**保留**。
- 首次阶段：阶段一（集合表现层消费已水合 items，不重复水合）。
- 允许文件：阶段一仅表现层。
- 行为保持测试：`resource-type-registry.spec.ts`、`round22c6-resource-collection.spec.ts`。
- 真实入口测试：十类路由加载（阶段十一）。
- 门禁：unknown 类型行跳过（normal）/跳过继续（scoped）；fromJSON 失败 fail-fast（normal）。

**2-4 loading / empty / error / 失败保留**
- 用户可见：加载中、空态、错误态、失败保留已加载内容。
- 当前入口：`BaseView`（fun-empty-state）+ `useResourceCollection`（loading/loaded）+ GRV emptyStateKind。
- 当前所有者：`useResourceCollection`（数据态）+ `BaseView`（空态 UI）。
- 生产文件：`components/BaseView.vue`、`composables/useResourceCollection.ts`。
- 目标所有者：`ResourceCollectionGrid`（state/loading/empty/error 槽）+ 数据态保留在 useResourceCollection。
- 处置：**抽取**（空/错/加载表现放进 ResourceCollectionGrid，数据态不动）。
- 首次阶段：阶段一。
- 允许文件：阶段一新增集合表现组件（复用 ResourceCollectionGrid），不改 useResourceCollection。
- 行为保持测试：`ui-framework/library-shell.spec.ts`、`round22c6-resource-collection.spec.ts`。
- 真实入口测试：十类路由加载 + 空/错态（阶段十一）。
- 门禁：失败保留已加载内容；空态不显示假数据。

**2-5 搜索 / 排序 / 筛选 / 分页 / 布局缩放**
- 用户可见：名称/字段搜索、pageConfig sortOptions 排序、FilterSidebar 筛选、分页、卡片缩放。
- 当前入口：`BaseView`（GameToolbar search/sort + fun-pagination）+ `useResourceFilter`（filteredItems）+ `usePagination`。
- 当前所有者：`useResourceFilter`（筛选/排序/搜索）+ `usePagination`（分页）+ `useDisplayLayout`（scale）。
- 生产文件：`composables/useResourceFilter.ts`、`composables/usePagination.ts`、`composables/useDisplayLayout.ts`。
- 目标所有者：同上（保留）；表现层复用 ResourceCollectionGrid toolbar/分页。
- 处置：**保留**（状态不动，仅表现层接线）。
- 首次阶段：阶段一（集合表现层接入 filteredItems/paginatedItems + 分页）、阶段二（列表模式）。
- 允许文件：阶段一/二表现层 + 集合组件；不改 useResourceFilter/usePagination。
- 行为保持测试：`resource-filter-accessor.spec.ts`、`round22c6-resource-collection.spec.ts`。
- 真实入口测试：十类路由搜索/排序/筛选/分页（阶段十一）。
- 门禁：切换视图保留选择/分页/排序/搜索；筛选与排序不清空范围。

**2-6 网格模式 / 资源组模式（viewMode grid|groups）**
- 用户可见：网格视图与资源组（混合包）分组视图切换。
- 当前入口：GRV 模板 FunGrid（`viewMode==='grid'`）与 groups 分支；工具栏 `toggleViewMode`。
- 当前所有者：GRV（viewMode 为局部 ref）+ `useMediaGroups`（组数据）。
- 生产文件：`components/GenericResourceView.vue`。
- 目标所有者：集合表现层 `ResourceCollectionGrid`（viewMode）+ `useMediaGroups`（组数据）。
- 处置：**抽取**（viewMode/网格表现移到集合层；组数据仍为 useMediaGroups）。
- 首次阶段：阶段一（网格）、阶段八（资源组模式接线）。
- 允许文件：阶段一集合组件；阶段八资源组表现组件；不改 useMediaGroups。
- 行为保持测试：`media-group-ui.spec.ts`、`media-group-grv-integration.spec.ts`。
- 真实入口测试：十类路由网格加载（阶段十一）、资源组展开（阶段八）。
- 门禁：单击不自动播放；展开仅出成员。

**2-7 资源选择 / 详情 / 右栏开关**
- 用户可见：单击选中 → 右栏显示详情；右栏开关。
- 当前入口：GRV `showDetail(item)` → `detailPanel.show`（onOpened → setWorkspaceRightOpen）；右栏 `onRightPanelToggle`。
- 当前所有者：`useDetailPanelState`（selectedItem/isOpen）+ `useWorkspacePanels`（左右开合）。
- 生产文件：`composables/useDetailPanelState.ts`、`composables/useWorkspacePanels.ts`。
- 目标所有者：同上（保留）；右栏壳复用 `ResourceContextPanel`，内容为右栏详情内容组件/既有 DetailPanel 适配。
- 处置：**保留**（状态）+ **适配**（右栏壳用 ResourceContextPanel）。
- 首次阶段：阶段六（右栏内容补全接线时切到 ResourceContextPanel）。
- 允许文件：阶段六右栏内容组件 + 工作区壳层小改；不改 useDetailPanelState/useWorkspacePanels。
- 行为保持测试：`round22c8-detail-panel-state.spec.ts`、`round23-home-context-detail.spec.ts`。
- 真实入口测试：真实点击资源 → 右栏打开（阶段十一）；右栏开关/ESC（阶段十四）。
- 门禁：show 先选中后开；close 不关右栏；关右栏→关详情（单向）。

**2-8 新增 / 编辑 / 删除资源**
- 用户可见：添加、编辑、删除资源（管理者记录）。
- 当前入口：`ResourcesEditDialog`（add/edit）+ `useResourceCRUD` + 删除确认。
- 当前所有者：`useResourceCRUD`（经 createResourcePage 注入）+ GRV（删除确认/批量）。
- 生产文件：`composables/useResourceCRUD.ts`、`components/ResourcesEditDialog.vue`。
- 目标所有者：`useResourceCRUD`（保留）+ 对话框保留。
- 处置：**保留**（CRUD 与对话框保持；阶段九仅做资源动作/右键菜单适配接线）。
- 首次阶段：阶段九。
- 允许文件：阶段九资源动作适配 + 右键菜单；不改 useResourceCRUD/ResourcesEditDialog。
- 行为保持测试：`round22c8-detail-panel-state.spec.ts`、`resource-detail-entry.spec.ts`。
- 真实入口测试：真实添加/编辑/删除资源（阶段十一）。
- 门禁：删除仅解除管理器记录，不删真实文件（第23阶段语义）。

**2-9 拖拽导入**
- 用户可见：文件/文件夹拖拽到资源页导入。
- 当前入口：GRV `useDragAndDrop`（handleDrop）+ `services/folderCreateImportFlow.ts`。
- 当前所有者：`useDragAndDrop` + `services/folderCreateImportFlow.ts`。
- 生产文件：`composables/useDragAndDrop.ts`、`services/folderCreateImportFlow.ts`。
- 目标所有者：同上（保留）。
- 处置：**保留**。
- 首次阶段：阶段九。
- 允许文件：阶段九；不改 useDragAndDrop/导入流。
- 行为保持测试：`folder-create-import.spec.ts`、`round2b-grv-folder-menu.spec.ts`。
- 真实入口测试：真实拖拽导入（阶段十一）。
- 门禁：拖拽仍走授权导入流，不绕过 StorageBinding。

**2-10 批量选择 / 批量 Tag / 批量删除**
- 用户可见：多选模式、批量加/删 Tag、批量删除。
- 当前入口：GRV `isMultiSelectMode`/`selectedItems` + 三个批量对话框。
- 当前所有者：GRV（选择集/多选为局部）+ `useResourceCRUD`（批量删除写回）。
- 生产文件：`components/GenericResourceView.vue`、BatchAddTagDialog/BatchDeleteTagDialog/BatchDeleteConfirmDialog。
- 目标所有者：GRV（保留为协调器局部直到阶段九）+ 批量对话框保留。
- 处置：**保留**（阶段九做动作适配接线，不改批量语义）。
- 首次阶段：阶段九。
- 允许文件：阶段九动作适配；不改批量对话框/useResourceCRUD。
- 行为保持测试：`round2b-ui.spec.ts`、`round5b-component-behavior.spec.ts`。
- 真实入口测试：真实多选 + 批量 Tag/删除（阶段十一）。
- 门禁：批量操作只作用当前选择集身份；删除仅管理器记录。


**2-11 文件夹创建 / 编辑 / 删除 / 移动 / 分配 / 取消分配**
- 用户可见：新增、编辑、删除、移动文件夹；资源分配到/移出文件夹。
- 当前入口：`useResourceFolders`（createFolder/updateFolder/deleteFolder/assignResource/unassignResource/folderMove）+ `useResourceFolderActions` + `useInlineFolderMutationRefresh` + 各文件夹对话框。
- 当前所有者：`useResourceFolders` + `useResourceFolderActions` + `useInlineFolderMutationRefresh`。
- 生产文件：`composables/useResourceFolders.ts`、`composables/useResourceFolderActions.ts`、`composables/useInlineFolderMutationRefresh.ts`、ResourceFolderEditDialog/FolderDeleteConfirmDialog/FolderPickerDialog。
- 目标所有者：同上（保留）；表现层为专用文件夹树+对话框。
- 处置：**保留**（状态与服务）+ **适配**（对话框/树表现接入公共表现层）。
- 首次阶段：阶段三（树适配）、阶段十一（对话框接入公共表现层）。
- 允许文件：阶段三树适配组件；阶段十一路由/表现接线；不改 useResourceFolders/Actions/MutationRefresh。
- 行为保持测试：`resource-folder-model.spec.ts`、`resource-folder-ipc.spec.ts`、`resource-folder-tree-delete.spec.ts`、`folder-tree-sync.spec.ts`。
- 真实入口测试：真实创建/编辑/删除/移动/分配文件夹（阶段十一）。
- 门禁：写操作携带 `sourceOpId`；广播 seq/回声抑制；删除仅管理人员记录（第23阶段）。

**2-12 文件夹封面 / Tag 同步 / 行内展开 / 树广播**
- 用户可见：文件夹封面（自定义/内部资源封面）、Tag 同步、行内展开、树广播刷新。
- 当前入口：`coverManager.getFolderCoverUrl` + `useResourceFolders.clearCover/finalizeFolderCover` + `useInlineFolderExpansion` + `useFolderTree`（广播）。
- 当前所有者：`coverManager` + `useResourceFolders` + `useInlineFolderExpansion` + `useFolderTree`。
- 生产文件：`utils/CoverManager.ts`、`composables/useInlineFolderExpansion.ts`、`composables/useFolderTree.ts`。
- 目标所有者：同上（保留）。
- 处置：**保留**。
- 首次阶段：阶段三（树适配接线）。
- 允许文件：阶段三树适配组件；不改 CoverManager/useInlineFolderExpansion/useFolderTree。
- 行为保持测试：`folder-cover-model.spec.ts`、`folder-cover-cache.spec.ts`、`folder-cover-ui.spec.ts`、`folder-tag-sync.spec.ts`、`folder-inline-expand.spec.ts`、`folder-tree-sync.spec.ts`。
- 真实入口测试：真实封面/Tag 同步/行内展开（阶段十一）。
- 门禁：封面走独立事务；展开 token/dispose；广播 seq 门禁。

**2-13 右键菜单**
- 用户可见：资源/文件夹右键菜单（打开/编辑/删除/新窗口/移动到/封面/等等）。
- 当前入口：`useResourceContextMenu` + GRV `handleContextMenu`/`handleFolderCardContextMenu` + `ContextMenu.vue`。
- 当前所有者：`useResourceContextMenu` + GRV（菜单项组装）。
- 生产文件：`composables/useResourceContextMenu.ts`、`components/ContextMenu.vue`。
- 目标所有者：`useResourceContextMenu`（保留）+ 资源动作适配（阶段九）。
- 处置：**保留** + **适配**（阶段九把菜单项组装从 GRV 移到可复用表现层）。
- 首次阶段：阶段九。
- 允许文件：阶段九资源动作/右键菜单适配；不改 useResourceContextMenu。
- 行为保持测试：`round2b-grv-folder-menu.spec.ts`、`grv-category-menu.spec.ts`、`resource-context-menu 相关测试。
- 真实入口测试：真实右键菜单（阶段十一）。
- 门禁：危险动作（删除/终止）需确认；打开动作走统一守卫。

**2-14 收藏切换与广播竞态**
- 用户可见：收藏切换、跨窗口广播同步、竞态门禁。
- 当前入口：`favoriteService.toggleFavorite` + `onFavoriteChanged`（GRV handleFavoriteBroadcast）。
- 当前所有者：`services/favoriteService.ts`（toggle/广播）+ GRV（广播消费）/ HomeResourceContextContent（首页版）。
- 生产文件：`services/favoriteService.ts`、`utils/favoriteStatus.ts`。
- 目标所有者：`favoriteService`（保留）。
- 处置：**保留**。
- 首次阶段：阶段六（右栏内容补全时复用既有广播/竞态门禁）。
- 允许文件：阶段六右栏内容组件；不改 favoriteService。
- 行为保持测试：`round23-home-context-detail.spec.ts`、`favorites-detail-panel.spec.ts`、`favorites-deep-link-router.spec.ts`。
- 真实入口测试：真实跨窗口收藏广播（阶段十一）。
- 门禁：`typeof isFavorite==='boolean'`；canonical 身份双匹配；broadcastRevision/requestToken/identityGeneration 竞态门禁。

**2-15 路径更新与 StorageBinding**
- 用户可见：路径变更检测与更新（PathUpdateDialog）、StorageBinding/resolvedPath 权威保存。
- 当前入口：`cacheResourcePage`（`resourcePage.pathUpdateInfo`）+ `PathUpdateDialog` + `scopedResourceSaver`（patch）。
- 当前所有者：GRV（`resourcePage` 派生的 pathUpdate*）+ `utils/scopedResourceSaver.ts`。
- 生产文件：`composables/useResourcePage.ts`（派生）、`utils/scopedResourceSaver.ts`、`components/PathUpdateDialog.vue`。
- 目标所有者：同上（保留）。
- 处置：**保留**。
- 首次阶段：阶段九（动作适配接线时保持路径修复入口）。
- 允许文件：阶段九；不改 useResourcePage/scopedResourceSaver/PathUpdateDialog。
- 行为保持测试：`round22c6-resource-collection.spec.ts`（scoped save）、路径修复相关测试。
- 真实入口测试：真实路径修复（阶段十一）。
- 门禁：resolvedPath 不写回数据库/模型；StorageBinding 权威。

**2-16 内置查看器与系统默认打开**
- 用户可见：图片/漫画/PDF/TXT/EPUB/视频内置查看 + 系统默认程序打开。
- 当前入口：`executeGuardedResourceAction` + `ResourceActionHandlers`（openNovelReader/openVideo/... + openWithDefault）。
- 当前所有者：`services/executeGuardedResourceAction.ts` + `utils/ResourceActionHandlers.ts`。
- 生产文件：`services/executeGuardedResourceAction.ts`、`utils/ResourceActionHandlers.ts`。
- 目标所有者：同上（保留）。
- 处置：**保留**（已在服务层）。
- 首次阶段：阶段九（动作适配接线）。
- 允许文件：阶段九；不改 executeGuardedResourceAction/ResourceActionHandlers。
- 行为保持测试：`round4c-open-with-default-guard.spec.ts`、`comic-viewer-session.spec.ts`。
- 真实入口测试：真实内置查看 + 系统默认打开（阶段十一）。
- 门禁：所有打开动作经 resolvedPath + StorageBinding + 媒体入口守卫。

**2-17 漫画/图片/PDF/TXT/EPUB/小说/视频真实查看会话**
- 用户可见：各查看器会话与进度保存。
- 当前入口：`useComicViewerSession`、`PdfReader`、`TextReader`/useTextReading、`EbookReader`、`useVideoPlayback`。
- 当前所有者：各查看器 composable/组件（GRV 消费）。
- 生产文件：`composables/useComicViewerSession.ts`、`useTextReading.ts`、`useVideoPlayback.ts` 等。
- 目标所有者：同上（保留）。
- 处置：**保留**（会话统一归第25阶段；本阶段只保持接线）。
- 首次阶段：阶段九（动作适配接线时保持查看入口）。
- 允许文件：阶段九；不改查看器 composable。
- 行为保持测试：`comic-viewer-session.spec.ts`、`round22c1-fix1-session-race.spec.ts`。
- 真实入口测试：真实查看（阶段十一）。
- 门禁：generation/身份/lease/commitOpen；卸载晚到零写入。


**2-18 游戏/软件运行状态**
- 用户可见：游戏/软件运行中状态、时长、结束处理。
- 当前入口：`stores/game-running.ts` + GRV（isResourceRunning/时长区间/terminateGame/onGameProcessEnded）。
- 当前所有者：`stores/game-running`（runningGames 唯一 owner）+ GRV（时长基线/区间）。
- 生产文件：`stores/game-running.ts`、`components/GenericResourceView.vue`。
- 目标所有者：`stores/game-running`（保留）+ 资源动作适配（阶段九）。
- 处置：**保留**。
- 首次阶段：阶段九。
- 允许文件：阶段九动作适配；不改 game-running store。
- 行为保持测试：`round22c1-game-running-ownership.spec.ts`、`round22c1-fix1-session-race.spec.ts`。
- 真实入口测试：真实启动/终止游戏（阶段十一）。
- 门禁：consumeRunningGame pid 一次性消费；隔离多实例缓存。

**2-19 刮削 / 书签导入等类型专用入口**
- 用户可见：刮削更新、书签导入等类型专用能力。
- 当前入口：`ScraperUpdateDialog` + `BookmarkImportDialog`。
- 当前所有者：GRV（对话框开关）+ 各自服务。
- 生产文件：`components/ScraperUpdateDialog.vue`、`components/BookmarkImportDialog.vue`。
- 目标所有者：同上（保留）。
- 处置：**保留**。
- 首次阶段：阶段九（类型专用动作适配接线）。
- 允许文件：阶段九；不改对话框。
- 行为保持测试：相关刮削/书签测试（现有 suite）。
- 真实入口测试：真实刮削/书签导入（阶段十一）。
- 门禁：类型专用入口仅在其类型页可用。

**2-20 资源组创建 / 合并 / 拆分 / 换主 / 成员水合**
- 用户可见：资源组创建、合并、拆分、换主资源、成员水合。
- 当前入口：`useMediaGroups` + `GroupCreateDialog/GroupMergeConfirmDialog/GroupSplitDialog` + `MediaGroupDetailPanel`。
- 当前所有者：`useMediaGroups`（数据/订阅）+ GRV（{selectedGroup}/对话框/选择态）。
- 生产文件：`composables/useMediaGroups.ts`、MediaGroupDetailPanel/GroupCreate/GroupMerge/GroupSplit、GRV。
- 目标所有者：`useMediaGroups`（保留）+ 资源组表现层（阶段八适配 ResourcePackageCardShell）。
- 处置：**保留**（数据）+ **适配**（表现）。
- 首次阶段：阶段八。
- 允许文件：阶段八资源组表现组件；不改 useMediaGroups。
- 行为保持测试：`media-group-ui.spec.ts`、`media-group-ui-integration.spec.ts`、`media-group-grv-integration.spec.ts`。
- 真实入口测试：真实资源组展开/合并/拆分（阶段八/十一）。
- 门禁：成员水合失败不可点/不构造假实例；单击不自动播放；合并/拆分用 expectedVersion + VERSION_CONFLICT。

**2-21 相似推荐及反馈**
- 用户可见：右栏相似推荐 + 反馈（dismiss/reduceTag/clear）。
- 当前入口：`useRecommendations` + `useFolderRecommendation` + `RecommendationSection`。
- 当前所有者：`useRecommendations`/useFolderRecommendation`/recommendationFeedbackOwner`。
- 生产文件：`composables/useRecommendations.ts`、`composables/useFolderRecommendation.ts`、`components/recommendation/RecommendationSection.vue`。
- 目标所有者：同上（保留）。
- 处置：**保留**。
- 首次阶段：阶段七（右栏推荐接线）。
- 允许文件：阶段七右栏内容组件；不改 useRecommendations/RecommendationSection。
- 行为保持测试：`recommendation-folder-collapse.spec.ts`、`recommendation-ui/folder-recommendations-integration.spec.ts`。
- 真实入口测试：真实右栏推荐（阶段十一）。
- 门禁：operationId/retryTimer/disposed；DATABASE_BUSY/晚到/空/错误/重试。

**2-22 统一深链**
- 用户可见：resource/folder/mediaGroup 深链消费。
- 当前入口：GRV 统一深链 watcher（opId+指纹+disposed+busy）。
- 当前所有者：GRV。
- 生产文件：`components/GenericResourceView.vue`。
- 目标所有者：可复用深链 composable（阶段十一抽取）/ GRV（保留到阶段）。
- 处置：**抽取**（阶段十一把深链消费抽到可复用 composable）。
- 首次阶段：阶段十一。
- 允许文件：阶段十一新增深链 composable + 路由/表现接线。
- 行为保持测试：`resource-route-reference.spec.ts`、`search-resource-action-deep-link.spec.ts`、`favorites-deep-link-router.spec.ts`。
- 真实入口测试：真实深链（阶段十一）。
- 门禁：opId+指纹+disposed+busy；pageId 切换作废旧身份。

**2-23 scopedResourceSaver**
- 用户可见：文件夹窗口作用域逐资源串行保存 + 快照差分。
- 当前入口：`utils/scopedResourceSaver.ts`。
- 当前所有者：`scopedResourceSaver`。
- 生产文件：`utils/scopedResourceSaver.ts`。
- 目标所有者：同上（保留）。
- 处置：**保留**。
- 首次阶段：阶段三（树适配接线时保持）。
- 允许文件：阶段三；不改 scopedResourceSaver。
- 行为保持测试：`round22c6-resource-collection.spec.ts`。
- 真实入口测试：文件夹窗口真实编辑保存（阶段十一）。
- 门禁：逐资源串行；isFavorite 白名单 patch；es 快照差分。

**2-24 generation / dispose / request identity / sourceOpId / 广播清理门禁**
- 用户可见：异步晚到不写当前、卸载清理、广播不回环。
- 当前入口：各 composable（见 §1 事实一）；GRV onBeforeUnmount 逐一 dispose。
- 当前所有者：useResourceCollection / useDetailPanelState / useResourceViewers / useComicViewerSession / useFolderTree / useInlineFolderExpansion / useDescendantScan / useRecommendations / useMediaGroups / scopedResourceSaver / favoriteService。
- 生产文件：上述各 composable。
- 目标所有者：同上（保留，禁止回退）。
- 处置：**保留**（禁止回退）。
- 首次阶段：全部阶段贯穿（作为行为保持门禁）。
- 允许文件：各阶段不得移除任何 disposer/门禁（仅新增消费方）。
- 行为保持测试：PLAN-033 §6/§7 门禁核对总表所列测试逐批回归。
- 真实入口测试：各阶段 + 阶段十四 Electron。
- 门禁：任何抽取/迁移后，晚到/卸载/广播语义与迁移前一致（ERR-002/ERR-004）。

**2-25 所有生产对话框**
- 用户可见：添加/编辑/删除/文件夹/封面/删除确认/刮削/书签/批 Tag/批删除/分类选择/终止确认/资源组/路径修复等。
- 当前入口：GRV 模板各 v-if 对话框 + $T 对话框组件。
- 当前所有者：GRV（开关）+ 各对话框组件（自身状态）。
- 生产文件：各对话框组件（components/*.vue）。
- 目标所有者：各对话框组件（保留）+ GRV 保留开关直到阶段十一抽协调器。
- 处置：**保留**（对话框不迁移所有权；仅入口接线随阶段）。
- 首次阶段：各对应阶段（阶段六/八/九/十一接线，不新增对话框）。
- 允许文件：各阶段；不改对话框组件主体。
- 行为保持测试：各对话框既有 suite。
- 真实入口测试：各对应真实入口（阶段十一/十四）。
- 门禁：对话框只作用当前身份；危险动作确认。

### 2.26 迁移矩阵结论
**十类生产路由切换（阶段十一）的前置门禁 = 下列能力均已有唯一去向且阶段白名单能完成接线**：2-1～2-25。其中，**资源动作（打开/播放/阅读/启动/新增/编辑/删除/批量）、右键菜单、拖拽导入、查看器、路径修复、运行状态、scoped 保存、对话框**均已在服务层/既有组件保留，且阶段九将其做成可复用表现层接线；**不存在“切到新组件就丢功能”的情形**。若任一能力在阶段十一前未被阶段白名单覆盖，则禁止切换生产路由。

---

## 3. 统一资源库范围与 /resource-library 数据契约（唯一 K1 决策）

### 3.1 唯一方向（不再保留两套候选）
- **保留十条类型路由**：`/games`、`/images`、`/novels` 等十条路由的身份、深链与 `folderWindowScope.pageId` 语义不变。
- **新增 `/resource-library` 作为“全部资源”入口**。
- **类型胶囊使用路由范围**：“全部” → `/resource-library`；具体类型 → 对应既有类型路由。
- **十类路由与全部入口最终共享同一套逐步抽取后的资源库表现层**；但**不能先平行重写完整状态栈再一次性切换**。
- **GenericResourceView 在各项真实能力被逐步抽取/适配完成前始终是生产协调器**，不得一次性把十类路由切到功能不完整的新组件。

### 3.2 /resource-library 数据契约（七项）

**3.2.1 数据来源**
- **决策：复用十个受信 pageConfig 的** `sqliteGetPageData(pageId)` **，在 renderer 聚合，不新增 IPC。**
- 理由：既有 `sqliteGetPageData` 已走既有授权（validateSenderFrame/secureHandle）与错误脱敏，且零数据库模式变化；每页只返回该受信 pageId 的行，不是过宽接口。
- **禁止**使用 `sqliteGetAllTablesData` 之类过宽接口作为 `/resource-library` 的普通数据源。
- 聚合实现：聚合 loader 并行发起十个受信 pageId 的 `sqliteGetPageData`，逐页按真实 resourceType 水合后合并；合并结果交给与单类型页一致的 `useResourceFilter`/`usePagination` 做统一筛选/排序/分页。
- 十个受信 pageId 列表集中声明为常量白名单；任一 pageId 非法/缺失 → 该页按失败隔离处理（见 3.2.3）。

**3.2.2 聚合身份**
- 唯一身份 = 规范 `resourceType + resourceId`（经 `normalizeResourceType` + 规范 id）。
- 不同 pageId 出现同一规范身份时去重优先级：先取“其 pageId 的 resourceTypes 包含该 canonical resourceType”的一条（更权威）；若仍冲突则保留 first-seen，并记 warning；**禁止仅使用裸 id**。
- 身份键用 `resourceType::resourceId`，与 `useHomeSelection`/`favoriteStatus`/deepLink 的规范身份一致。

**3.2.3 水合与失败隔离**
- 按每行真实 `resourceType` 多态水合（复用 `PRODUCTION_RESOURCE_CLASS_MAP` + `createResourceClassByTypeMap` + `fromJSON`）。
- **单行水合失败**：normal 语义下该 page 视为失败（fail-fast）；与单类型页一致，不提交半成品。
- **单 pageId 读取失败**：该 page 记入 failedPages；已成功页仍进入结果，但整体状态为“部分失败”，显示“N 个类型加载失败”并允许对该 failedPages 重试，绝不伪装全成功。若全部 pageId 失败 → 整体 error 态。
- **初次加载**：loading → ready（全成功）/ partial（部分失败，保留成功项）；**已有快照刷新失败**：保留既有合并快照，显示“刷新失败”，不替换为半成品。

**3.2.4 分页、搜索与排序**
- 聚合完成后统一执行 筛选/排序/分页：顺序 = ①合并全部受信 pageId 的行并水合 → ②按规范身份去重 → ③应用搜索（名称/规范化字段）+ 筛选器 → ④应用排序 → ⑤分页切片。
- **跨类型可比较的公共排序字段**：`name`、`addedDate`、`lastPlayed`、`lastRead`、`lastViewed`、`playTime` 等已在 `sortBy` 中按字段可比较；**类型专用字段（如 engine/volume/author）不能在“全部”范围伪装成统一字段**——在全部范围中这些字段不参与排序/筛选，仅类型页可用。
- **总数/页码/pageSize 权威来源**：总数 = 去重后合并 items 长度；页码/pageSize 与单类型页一致（`usePagination` + pageConfig.defaultPageSize），全部范围默认 pageSize 待实现时按确定性常量定（设计只声明需确定性，不静态编死）。

**3.2.5 文件夹范围**
- 文件夹仍属于各自 `pageId`（`resource_folders` 行按 pageId）。
- **“全部资源”左树 = 只读的类型根分组投影**（按受信 pageId/类型分组，展示“游戏/视频/漫画/…”为只读根），**禁止伪造数据库文件夹父节点**；选择具体类型后再进入该 pageId 的真实文件夹树（走真实 folderList/folderTreeChildren）。
- 树搜索、面包屑、文件夹窗口如何保持 pageId：`/resource-library` 的树搜索只作用于“当前选中的类型根”的 pageId；进入某类型根即携带该 pageId；文件夹窗口 `openFolderWindow(folderId)` 由后端按 folder.pageId 正确打开，不因“全部”范围丢失 pageId。

**3.2.6 生命周期**
- 全部范围加载用一个聚合 generation + disposed：重新发起（切胶囊/刷新）递增 generation，旧结果晚到不覆盖；卸载 disposed。聚合内部每个 pageId 子请求也带子 token（避免某页晚到覆盖同代新结果）。
- 重复请求：同一 generation 内重复触发只保留最新；正在加载时再次请求作废旧（busy 门禁）。
- 广播：收藏/文件夹/媒体组广播只刷新【当前规范身份命中项】或【相关 pageId】，不整页无条件重载；**不形成第二套未清理 listener**——聚合仍复用 `onFavoriteChanged`（单例订阅）与既有 folderTree/mediaGroups 订阅，不新增 window/IPC listener。
- `pageId` 过滤：聚合环境的 folderTree 广播按当前“类型根 pageId”过滤（与单类型页一致）。

**3.2.7 性能**
- **当前没有既有虚拟化，只能声明分页切片**；**是否需要虚拟化按实际聚合数量与性能证据另行裁定**，不得在设计中凭空声称已有或必需。
- 聚合默认只加载当前可见范围（分页切片），不一次渲染全部封面；1000+ 资源时建议仅在证据支撑下引入虚拟化（列入待定，不承诺）。

### 3.3 /resource-library 与十类路由的数据契约边界
- `/resource-library` 与十类路由共享同一套公共表现层（阶段一～十抽取），但数据层不同：十类路由用单 pageId 加载；`/resource-library` 用聚合加载（3.2）。两者都输出“合并 items + filteredItems + paginatedItems”给同一表现层。
- 因此公共表现层只依赖“items/filteredItems/paginatedItems/selection/state”这一契约，不感知数据来源，保证十类路由与全部入口可复用同一表现层。

---

## 4. 修订实施路线（渐进式抽取，用完整中文行为标题，不以 A1～A9 为主标识）

> 路线更正：不再采用“先平行新建六批资源库壳，最后一次性切生产路由”。改为：GenericResourceView 一直作为生产入口与协调器；每次只抽取一个视觉或状态边界为可复用组件/composable，抽取后**立即由原生产入口（GRV）消费并做真实回归**；所有真实能力按第 2 节矩阵完成迁移后才允许替换协调器。App 导航改动与 GRV 结构改动不得同批；文件夹窗口迁移必须在普通类型页稳定后单独进行；最后验收阶段不修改生产功能。

### 阶段一｜资源页既有公共壳层复用与中央资源集合表现边界抽取
- **用户可见目标**：资源页中央区域开始复用既有 `ResourceCollectionGrid` 作为唯一集合表现层，接收 GRV 现有 `paginatedItems`（网格），loading/empty/error 表现移入集合层；视觉与交互不回归。
- **前置门禁**：本修订设计经 Codex 复验通过；PLAN-033 状态所有权结论有效。
- **允许修改文件**：新增 `src/components/resource-library/ResourceLibraryCollection.vue`（包装/扩展 `ResourceCollectionGrid`，接收 grid/list 视图、items、state、item 槽，复用 LibraryPageFrame 页框）；修改 `src/components/GenericResourceView.vue`（仅把主区 FunGrid 的网格渲染委托给新建集合组件，数据/状态不动）；新增定向测试 `src/tests/round23-resource-collection-shell.spec.ts`。
- **禁止修改文件**：`src/App.vue`、`src/router/index.ts`、`src/pages/ResourceView.vue`、`src/components/ResourceView.vue`、`DetailPanel.vue`、文件夹树组件、MediaGroup*/Recommendation*、Electron/IPC/数据库、主题、桌宠、`src/fun-ui`。
- **当前所有者→目标所有者**：集合表现＝GRV 局部（FunGrid/空态/加载）→ `ResourceLibraryCollection`（复用 ResourceCollectionGrid）；数据态（items/filteredItems/paginatedItems/loading/loaded）仍在 useResourceCollection/useResourceFilter/usePagination（不变）。
- **本阶段唯一首次落地能力**：既有公共壳层（AdaptiveWorkspaceShell/LibraryPageFrame/ResourceCollectionGrid）复用 + 中央资源集合表现边界抽取。
- **保留行为**：网格渲染、分页、选择、右栏、收藏、文件夹、资源操作、对话框全部不变（GRV 仍为协调器）。
- **定向测试**：新增集合壳 spec（真实 mount：grid 渲染、空态/加载/错误槽、分页切片、真实 GRV 挂载委托、无 App/路由源码断言）。
- **真实生产入口测试**：十类类型路由仍经 GRV 加载，网格正常渲染（真实 Electron 冒烟）。
- **门禁**：tsc 0；`npm run build` 通过；新增定向全绿；全量测试保持既有基线；真实 Electron 加载任一类型页无横向滚动。
- **数据隔离**：`:memory:`/临时目录；不访问真实 SaveData。
- **回滚边界**：删除集合壳组件与 GRV 委托改动即回滚；无新状态栈、无 App/路由改动。
- **完成后的唯一下一任务**：阶段二。

### 阶段二｜资源页列表模式真实接线与选择分页行为保持
- **用户可见目标**：集合层上线 `list` 视图（`ResourceCollectionGrid` viewMode=list + 列表行渲染），网格/列表切换共享结果与选择身份，切换后保留当前页/排序/搜索/选择。
- **前置门禁**：阶段一通过。
- **允许修改文件**：扩展 `ResourceLibraryCollection.vue`（viewMode grid|list + 列表行渲染，新增 `src/components/resource-library/ResourceListView.vue`），小范围扩展 `ResourceCollectionGrid`（如需工具栏/列表行槽），新增阶段二 spec。
- **禁止修改文件**：`App.vue`、`router/index.ts`、`GenericResourceView.vue`（本阶段仅在阶段一已委托基础上接列表，仍不改 GRV 结构）、DetailPanel、文件夹树、Electron/IPC、主题、桌宠、`src/fun-ui`。
- **所有者**：视图模式 → `ResourceLibraryCollection`；选择/分页/搜索/排序 → useDetailPanelState/usePagination/useResourceFilter（保留）。
- **本阶段唯一首次落地能力**：列表模式真实接线 + 选择/分页身份保持。
- **保留行为**：列表与网格共享选择身份；多选在列表可用；搜索/排序/分页在切视图后保持；1000+ 只分页切片（不承诺虚拟化）。
- **定向测试**：grid→list 切换保选择/分页/搜索/排序、列表行渲染、多选、空态。
- **真实入口测试**：真实 Electron 切换列表/网格 + 窄窗无横向滚动。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录。
- **回滚边界**：还原集合层为阶段一；GRV 不新增状态。
- **完成后的下一任务**：阶段三。

### 阶段三｜资源页专用文件夹树节点适配与面包屑树搜索接线
- **用户可见目标**：在资源页左辅助区加入专用文件夹树节点（窄列、多级、数量、层级缩进），并接线面包屑与树搜索（命中定位、缺盘标注）。
- **前置门禁**：阶段二通过；确认 `FolderTreeChildren.vue` 是网格内联展开组件（同时渲染子文件夹卡和子资源网格），不能直接当作纯树列节点——本阶段为其做**适配边界**。
- **允许修改文件**：新增 `src/components/resource-library/ResourceLibraryFolderTree.vue`（窄树列：仅渲染子文件夹节点 + 展开箭头 + 数量 + 缺盘标注；不渲染内联资源网格，资源呈现交给中央集合层）、`src/composables/useResourceLibraryFolderTree.ts`（统一 `folderTree.expandedIds` + 树搜索接线 + refreshNode/invalidate）；修改 `ResourceLibraryCollection.vue` 或 GRV 左辅助区（挂载树列，与 FilterSidebar 并存或切换）；新增阶段三 spec。
- **禁止修改文件**：`App.vue`、`router/index.ts`、`GenericResourceView.vue`（结构，仅接线）、`DetailPanel.vue`、FolderTreeChildren.vue（作为内联展开组件保留，不做纯树列）、Electron/IPC、主题、桌宠、`src/fun-ui`。
- **所有者**：树状态 → `useFolderTree`（保留唯一）；适配 → `useResourceLibraryFolderTree`；文件夹数据 → `useResourceFolders`。
- **本阶段唯一首次落地能力**：专用文件夹树节点适配（窄树列）+ 面包屑 + 树搜索接线。
- **保留行为**：`sourceOpId`、广播 seq/回声抑制、新窗口打开、文件夹封面、缺盘标注、scoped 保存；内联展开（`useInlineFolderExpansion`/`ExpandableResourceFolderCard`）仍可用于网格内联。
- **定向测试**：树展开/折叠、懒加载 token、面包屑导航、树搜索命中定位、缺盘标注、广播 seq、卸载 dispose、两套展开态收敛。
- **真实入口测试**：真实 Electron 文件夹树展开 + 面包屑点击 + 树搜索定位。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录。
- **回滚边界**：移除树列组件与左辅助区接线；GRV 数据不动。
- **完成后的下一任务**：阶段四。

### 阶段四｜资源库全部资源聚合入口与统一范围数据契约落地
- **用户可见目标**：新增 `/resource-library` 路由作为“全部资源”入口，聚合十个受信 pageId 数据，按 3.2 契约加载、失败隔离、统一筛选/排序/分页。
- **前置门禁**：阶段三通过；3.2 数据契约定稿。
- **允许修改文件**：新增 `src/composables/useResourceLibraryAggregate.ts`（聚合 generation/dispose/子 token/失败隔离/去重；复用 useResourceCollection 模式）、新增 `src/components/resource-library/ResourceLibraryAggregateScope.vue`（范围壳）、新增 `src/components/resource-library/ResourceLibraryRoute.vue`（路由宿主）、修改 `src/router/index.ts`（新增 `/resource-library` 路由，不接导航）、新增阶段四 spec。
- **禁止修改文件**：`App.vue`（导航不动）、`GenericResourceView.vue`、`DetailPanel.vue`、文件夹树组件（只读复用）、Electron/IPC/数据库（零模式变化）、主题、桌宠、`src/fun-ui`。
- **所有者**：聚合加载 → `useResourceLibraryAggregate`（新增，唯一）；公共表现端 → 复用阶段一～三组件。
- **本阶段唯一首次落地能力**：全部资源聚合入口 + 统一范围数据契约（`/resource-library`，聚合、失败隔离、去重、分页计数）。
- **保留行为**：无既有路由行为变化（新增路由为独立入口）；不破坏十类类型路由。
- **定向测试**：聚合 generation/dispose/子 token、单页失败隔离、单行水合失败、去重优先级、全部失败→error、部分失败→保留成功项、搜索/排序/分页顺序、身份键、无 `sqliteGetAllTablesData` 引用。
- **真实入口测试**：真实 Electron 打开 `/resource-library` 显示聚合结果 + 部分失败提示。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录；零数据库模式变化。
- **回滚边界**：移除 `/resource-library` 路由与聚合 composable；十类路由不受影响。
- **完成后的下一任务**：阶段五。

### 阶段五｜资源页类型胶囊范围入口与访问范围路由化
- **用户可见目标**：资源页顶部加入类型胶囊：“全部”→`/resource-library`，具体类型→对应类型路由；切换不清空搜索/排序；当前范围保持。
- **前置门禁**：阶段四通过（`/resource-library` 已可访问）。
- **允许修改文件**：新增 `src/components/resource-library/TypeCapsuleBar.vue`（用 `LibraryPageFrame` #categories 槽）；修改 `ResourceLibraryCollection.vue` 或路由宿主（接入胶囊与范围路由）；新增阶段五 spec。
- **禁止修改文件**：`App.vue`（导航不动）、`GenericResourceView.vue`（结构）、`DetailPanel.vue`、Electron/IPC、主题、桌宠、`src/fun-ui`。
- **所有者**：类型胶囊范围 → `TypeCapsuleBar`/路由宿主；范围切换 → vue-router（路由范围）。
- **本阶段唯一首次落地能力**：类型胶囊范围入口与访问范围路由化。
- **保留行为**：切换不清空排序/搜索；选择身份一致；不新建 `resourceType`。
- **定向测试**：胶囊切换路由、范围保持搜索/排序、当前胶囊高亮、无 `resourceType` 新建。
- **真实入口测试**：真实 Electron 点胶囊在类型路由与 `/resource-library` 间切换。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **回滚边界**：移除胶囊组件与接线；路由不变。
- **完成后的下一任务**：阶段六。

### 阶段六｜资源页右栏所在文件夹与资源组成员区补全
- **用户可见目标**：右栏在封面/名称/动作外显示“所在文件夹”路径卡与“资源包成员”缩略图/当前序号；路径卡点击进入真实文件夹上下文或展开树；成员点击走统一资源水合与选链。
- **前置门禁**：阶段五通过。
- **允许修改文件**：新增 `src/components/resource-library/ResourceLibraryContextContent.vue`（右栏内容组件，复用 `useHomeContextFolder`/`useHomeContextGroup` 语义或抽取公共 useResourceContextContent），修改 `ResourceLibraryCollection.vue`（右栏壳由 `ResourceContextPanel` 承载该内容组件的 #detail/#right），新增阶段六 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`（仅参照不改）、Electron/IPC、主题、桌宠、`src/fun-ui`。
- **所有者**：右栏文件夹路径/成员 → `ResourceLibraryContextContent` + 公共 composable；不新增第二套选择/文件夹/成员状态。
- **本阶段唯一首次落地能力**：右栏所在文件夹 + 资源包成员区（复用首页右栏模式）。
- **保留行为**：成员水合失败不可点/占位、不构造假实例；路径/成员点击走统一身份与选链；收藏广播布尔门禁/竞态门禁不退化；未选择右栏引导态。
- **定向测试**：路径卡 folderGet/folderAncestors、断链降级、成员水合 id/类型一致、失败占位、当前成员序号、点击进统一选链、异步代次、卸载零写入、跨窗口广播。
- **真实入口测试**：真实 Electron 右栏开合 + 路径/成员点击。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录。
- **回滚边界**：还原右栏为占位/既有 DetailPanel。
- **完成后的下一任务**：阶段七。


### 阶段七｜资源页右栏相似推荐与文件夹资源包折叠投影接线
- **用户可见目标**：右栏展示相似推荐（≤3），包含资源与文件夹；多个命中折叠为文件夹/资源包；DATABASE_BUSY/空/错误/重试/不可用/晚到有明确状态。
- **前置门禁**：阶段六通过。
- **允许修改文件**：修改 `ResourceLibraryContextContent.vue`（接入 `useRecommendations` + `useFolderRecommendation` + `RecommendationSection`），新增 `src/composables/useResourceLibraryRecommendations.ts`（统一 detail/folder 推荐上下文 + 折叠投影），新增阶段七 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、Electron/IPC（推荐 IPC 复用）、主题、桌宠、`src/fun-ui`。
- **所有者**：推荐 → `useRecommendations`/`useFolderRecommendation`（保留唯一）；折叠投影 → `useResourceLibraryRecommendations`。
- **本阶段唯一首次落地能力**：右栏相似推荐 + 文件夹/资源包折叠投影接线。
- **保留行为**：推荐点击走统一身份与选链；operationId/retryTimer/disposed；文件夹推荐仅非文件夹窗口启用；feedback dismiss/reduceTag/clear。
- **定向测试**：推荐状态机、DATABASE_BUSY/错误/重试、折叠投影、晚到结果、卸载清空、feedback。
- **真实入口测试**：真实 Electron 右栏推荐渲染与折叠。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录。
- **回滚边界**：移除推荐接线；左栏/中央不受影响。
- **完成后的下一任务**：阶段八。

### 阶段八｜资源页资源组模式与成员真实水合接线
- **用户可见目标**：资源页支持图片+视频、游戏+视频等资源组（混合包）展示与展开；单击只展开成员，播放/阅读/启动用明确按钮；成员水合失败不可点/占位。
- **前置门禁**：阶段七通过。
- **允许修改文件**：新增 `src/components/resource-library/ResourceLibraryGroupSection.vue`（复用 `useMediaGroups` + `MediaGroupCard` + `ResourcePackageCardShell`（适配为资源包展开表现）+ `MediaGroupDetailPanel`），修改 `ResourceLibraryCollection.vue`（groups 模式入口），新增阶段八 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、Electron/IPC（媒体组 IPC 复用）、主题、桌宠、`src/fun-ui`。
- **所有者**：资源组数据 → `useMediaGroups`（保留唯一）；表现 → `ResourceLibraryGroupSection`（适配 ResourcePackageCardShell）；`selectedGroup` 为局部选择态（变更前 fetchGroup 刷新 + expectedVersion）。
- **本阶段唯一首次落地能力**：资源组（混合包）模式 + 成员真实水合 + 可展开壳适配（ResourcePackageCardShell）。
- **保留行为**：成员水合失败不可点、不构造假实例；单击不自动播放；合并/拆分/换主用事务不删真实文件；VERSION_CONFLICT。
- **定向测试**：groups 展开、成员水合 id/类型一致、失败占位、当前成员序号、合并/拆分/换主 expectedVersion、VERSION_CONFLICT、ResourcePackageCardShell 可访问展开。
- **真实入口测试**：真实 Electron 资源组展开 + 成员点击。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录。
- **回滚边界**：隐藏 groups 模式；中央网格不受影响。
- **完成后的下一任务**：阶段九。

### 阶段九｜资源页类型专用资源动作与右键菜单适配
- **用户可见目标**：公共表现层的资源动作（打开/播放/阅读/启动/新增/编辑/删除/批量/文件夹/路径修复/刮削/书签/拖拽导入）与右键菜单改为调用既有服务层（`ResourceActionHandlers`/`executeGuardedResourceAction`/`useResourceCRUD`/useResourceFolderActions）并接入公共表现层；状态与守卫不回归。
- **前置门禁**：阶段八通过；第 2 节矩阵确认所有动作已有去向。
- **允许修改文件**：新增 `src/composables/useResourceLibraryActions.ts`（动作接线薄层，调用既有服务/CRUD/文件夹动作），修改 `ResourceLibraryCollection.vue`/`ResourceLibraryFolderTree.vue`（接入动作与右键菜单），新增阶段九 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`（结构，仅接线）、`DetailPanel.vue`、`ResourceActionHandlers.ts`/`executeGuardedResourceAction.ts`/`useResourceCRUD.ts`/useResourceFolderActions（不改成服务主体）、Electron/IPC、主题、桌宠、`src/fun-ui`。
- **所有者**：资源动作 → `useResourceLibraryActions`（薄层）+ 既有服务（保留）；右键菜单 → `useResourceContextMenu`（保留）+ `useResourceLibraryActions`（组装）。
- **本阶段唯一首次落地能力**：类型专用资源动作 + 右键菜单适配到公共表现层。
- **保留行为**：所有打开动作经 StorageBinding/resolvedPath/媒体守卫；新增/编辑/删除仅管理器记录；拖拽走授权导入流；危险动作确认；查看器/路径修复/刮削/书签入口保持。
- **定向测试**：动作接线调用既有服务、右键菜单项、危险动作确认、无绕过守卫、无 `as any`。
- **真实入口测试**：真实 Electron 打开/播放/阅读/启动 + 新增/编辑/删除 + 拖拽导入 + 右键菜单。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录；不访问真实 SaveData。
- **回滚边界**：移除动作接线薄层；GRV 原动作仍可用。
- **完成后的下一任务**：阶段十。

### 阶段十｜资源页可用性权威链与正确硬盘提示接入
- **用户可见目标**：选中资源后，右栏/卡片按权威链显示正确硬盘可用性与 driveHint；缺盘/错盘给出正确硬盘提示；列表阶段不无界并发探测。
- **前置门禁**：阶段九通过；确认复用 `ResourceAvailabilityService`/StorageBinding/`HomeAvailabilityBadge`/`HomeResourceContextContent` 的 availability generation、request id、driveHint 与重新探测逻辑。
- **允许修改文件**：新增 `src/components/resource-library/AvailabilityHint.vue`（复用 `HomeAvailabilityBadge` 语义/权威链），修改 `ResourceLibraryContextContent.vue`（选中后按权威链探测或消费既有权威 availability），新增阶段十 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、Electron/IPC、StorageBinding/resolvedPath 守卫、`ResourceAvailabilityService`（服务主体）、主题、桌宠、`src/fun-ui`。
- **所有者**：可用性 → `ResourceAvailabilityService`/StorageBinding（保留唯一权威）；展示 → `AvailabilityHint`。
- **本阶段唯一首次落地能力**：正确硬盘提示（权威链）+ driveHint + 探测代次/请求 id/重探测，列表阶段不无界并发。
- **保留行为**：driveHint 来自真实 resolve 结果，禁止从路径盘符猜测；晚到/卸载结果不写入当前选择；缺盘不隐藏资源、不误报任意移动硬盘；仅在右栏选中项按权威链探测。
- **定向测试**：availability generation/request id、driveHint 真实来源、晚到/卸载不写入、右栏选中才探测、列表卡不无界并发、缺盘标注。
- **真实入口测试**：真实 Electron 选中资源显示正确硬盘提示。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录。
- **回滚边界**：移除 AvailabilityHint 接线；卡片保持既有 fileExists 提示。
- **完成后的下一任务**：阶段十一。

### 阶段十一｜十类生产资源路由与文件夹窗口适配到公共表现层
- **用户可见目标**：`/games`、`/images` 等十条类型路由与 `/folder/:folderId` 文件夹窗口改用公共表现层（阶段一～十抽取结果）渲染；GRV 生产协调器被替换为公共表现层组合；行为逐一与迁移前一致。
- **前置门禁**：阶段十通过；第 2 节矩阵全部能力已有唯一去向（2-1～2-25）；无未闭环能力。
- **允许修改文件**：修改 `src/router/index.ts`（`createResourceRoute` 组件指向公共表现层宿主 `ResourceLibraryRoute.vue`，保留 pageConfig 与 folderWindowScope）、修改 `src/components/ResourceView.vue`（改为渲染公共表现层、保留 `:key=pageConfig.id`）、修改 `src/pages/FolderWindowPage.vue`（改用公共表现层并传 folderWindowScope）、新增深链 composable `useResourceLibraryDeepLink.ts`（抽取统一深链消费）、新增迁移回归 spec。**本批不修改 App.vue（导航）**。
- **禁止修改文件**：`src/App.vue`（导航本批不动）、`GenericResourceView.vue`（结构，保留为历史，不再作生产入口）、`DetailPanel.vue`、`ResourceActionHandlers.ts`/executeGuardedResourceAction（服务主体）、Electron/IPC/数据库、主题、桌宠、`src/fun-ui`。
- **所有者**：切到公共表现层组合（阶段一～十组件/composable）；深链 → `useResourceLibraryDeepLink`。
- **本阶段唯一首次落地能力**：十类生产路由适配 + 文件夹窗口适配 + 统一深链抽取。
- **保留行为**：十条路由身份、深链目标、`folderWindowScope.pageId`、分类计数器、文件夹新窗口、收藏/打开/文件夹/StorageBinding/广播/失败提示、`:key=pageConfig.id` 重建语义——逐项与迁移前一致（回归矩阵全绿）。
- **定向测试**：A7 等价迁移回归（十条路由挂载、切路由重建、文件夹窗口作用域、深链消费、收藏广播投影、分类成员计数、读库次数不增、写 IPC 类型收窄、无 `as any`）。
- **真实入口测试**：真实 Electron 同路由参数切换（不重载身份）+ 文件夹新窗口 + 双窗口广播。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录。
- **回滚边界**：还原 router/components/ResourceView/FolderWindowPage 到迁移前；公共表现层组件保留但不接线。
- **完成后的下一任务**：阶段十二。

### 阶段十二｜App 资源库导航与统一资源库入口接线
- **用户可见目标**：左侧全局导航加入“资源库”入口（可进入 `/resource-library` 并切换类型）；原十条类型路由仍可从资源库/分类/深链到达。
- **前置门禁**：阶段十一通过。
- **允许修改文件**：**针对性**修改 `src/App.vue`（导航“资源库”入口 + navGroups；仅导航/路由改动）；新增阶段十二 spec。**本批不与任何 GRV 结构性改动同批（GRV 已不再作协调器）**。
- **禁止修改文件**：`GenericResourceView.vue`、`ResourceActionHandlers`、Electron/IPC/数据库、`router/index.ts`（本批不动，上批已接）、主题、桌宠、`src/fun-ui`。
- **所有者**：导航 → App.vue（navGroups）；资源库入口 → `/resource-library` 路由。
- **本阶段唯一首次落地能力**：App 资源库导航 + 统一资源库入口接线。
- **保留行为**：home 子菜单/自定义分类导航/管理组导航保留；资源库入口与十条类型路由并存；旧 `/resource-view` 遗留统计页按本阶段明确处置（移出导航或标记退役，见 §1.3 第 5 点）。
- **定向测试**：导航渲染“资源库”入口、点击进入 `/resource-library`、十条类型路由可达、遗留 `/resource-view` 处置断言。
- **真实入口测试**：真实 Electron 导航进入资源库 + 切换类型。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录。
- **回滚边界**：还原 App 导航；路由不变。
- **完成后的下一任务**：阶段十三。


### 阶段十三｜D 主题资源库基础结构映射
- **用户可见目标**：资源库按 D 主题目标图做结构 + 基础映射（三栏、文件夹树列、网格、右栏层级、卡片主次层级），不进入第24阶段三主题精修；保留 A/B/D 主题能力但不做精修。
- **前置门禁**：阶段十二通过。
- **允许修改文件**：修改 `ResourceLibraryCollection.vue`/`ResourceLibraryFolderTree.vue`/`ResourceLibraryContextContent.vue`（按目标图做结构/层级/D 主题基础映射），新增阶段十三 spec（视觉语义 + 卡片层级 + 唯一主动作 + 主次尺寸）。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、Electron/IPC/数据库、主题包系统（不在本阶段重构主题）、`src/fun-ui`、桌宠。
- **所有者**：表现层级 → 各资源库表现组件。
- **本阶段唯一首次落地能力**：D 主题资源库基础结构映射（不含三主题精修）。
- **保留行为**：卡片体现封面/类型/可用状态/收藏/一个明确主动作；文件夹与资源卡有明确层级；无 KPI/图表/Emoji/虚假资源；删除两态入口不新增（见 §6）。
- **定向测试**：卡片层级、唯一主动作、封面失败回退占位图、文件夹/资源卡层级差异、四语言键树一致、无 Emoji。
- **真实入口测试**：真实 Electron D 主题资源库基础结构 + 窄窗无横向滚动。
- **门禁**：tsc 0；build；定向全绿；全量基线；`node scripts/check-ui-emoji.js`；真实 Electron。
- **数据隔离**：临时目录。
- **回滚边界**：还原视觉改动；结构为阶段十二。
- **完成后的下一任务**：阶段十四。

### 阶段十四｜资源页整体 Electron 真实验收收口
- **用户可见目标**：对资源页整体（十类路由 + `/resource-library` + 文件夹窗口）在真实 Electron 做只读验收；**本阶段只验收，禁止暗含新增生产功能**。
- **前置门禁**：阶段十三通过。
- **允许修改文件**：新增验收脚本/证据（如 `scripts/round23-resource-accept.cjs`，沿用 ACCEPT-130/131 的 `finalize()` 失败传播、`REQUIRED_CHECKS_BY_PHASE`、self-test 独立临时目录、输出目录自建与证据 runId 注册、真实 CDP Tab 序号、程序化 focus 与真实 Tab 分开）；本报告；CURRENT-STATE 同步。**不得新增生产功能、不得改数据库模式、不得触碰桌宠与 src/fun-ui。**
- **禁止修改文件**：`src/fun-ui`、桌宠冻结区、真实 SaveData、依赖、Git 保护。
- **必须覆盖的真实 Electron 检查**：文件夹树展开、同路由切换、文件夹新窗口、右栏开关、键盘可达（真实 Tab/Enter/Space/Escape）、800/1100/1440 无横向滚动、临时数据根清理（`grm-accept-*`/`grm-migrate-*` 终态 0）、真实数据库指纹前后不变、preload 键数、正文/路径均真实。
- **本阶段唯一首次落地能力**：最终 Electron 验收（只验收，不实现新功能）。
- **门禁**：tsc 0；全量测试；`npm run build`；`node --check`（`.cjs`）；`node scripts/check-ui-emoji.js`；`git diff --check`；新增代码扫描 any/as any/@ts-ignore/@ts-nocheck = 0。
- **回滚边界**：验收脚本/证据可删除；生产修补需单独最小化并在报告中说明。
- **完成后的下一任务**：等待 Codex 整体验收；通过后进入 **第23阶段｜搜索与收藏（Round 23E）**，不得提前进入第24阶段或桌宠。


---

## 5. 批次能力唯一首次实现阶段总表

> 每项能力只能有一个“首次实现阶段”；后续阶段只接线、迁移或验收，不得再次声称首次实现。

| 能力 | 首次实现阶段（完整标题） |
|---|---|
| 既有 shell 复用（AdaptiveWorkspaceShell/LibraryPageFrame/ResourceCollectionGrid/ResourceContextPanel/ResourcePackageCardShell） | 阶段一（集合）+ 阶段六（右栏壳）+ 阶段八（资源包壳）/ 阶段一 |
| 列表模式 | 阶段二 |
| 专用文件夹树 | 阶段三 |
| 面包屑 | 阶段三 |
| 文件夹搜索 | 阶段三 |
| 类型胶囊 | 阶段五 |
| 全部资源聚合（`/resource-library`） | 阶段四 |
| 右栏所在文件夹 | 阶段六 |
| 右栏资源组成员 | 阶段六 |
| 相似推荐 | 阶段七 |
| 资源组模式 | 阶段八 |
| 十类生产路由适配 | 阶段十一 |
| 文件夹窗口适配 | 阶段十一 |
| App 资源库导航 | 阶段十二 |
| D 主题基础结构 | 阶段十三 |
| 正确硬盘提示 | 阶段十 |
| 最终 Electron 验收 | 阶段十四 |

> 汇总：17 项，各唯一。阶段三同时首次落地“专用文件夹树/面包屑/文件夹搜索”三项（同属文件夹树适配边界）；阶段六同时首次落地“右栏所在文件夹/资源组成员”；阶段十一同时首次落地“十类路由适配 + 文件夹窗口适配 + 统一深链抽取”。后续阶段不得再声称这些为首次实现。

---

## 6. 可用性与删除边界

### 6.1 正确硬盘提示（复用权威链，避免越界）
- **复用${T}ResourceAvailabilityService${T} + StorageBinding/resolvedPath 守卫 + ${T}HomeAvailabilityBadge${T}/${T}HomeResourceContextContent${T} 的 availability generation、request id、driveHint 与重新探测逻辑**。
- **资源卡列表阶段不为每张卡无界并发探测**；仅右栏选中资源后才按权威链探测，或消费已有权威 availability。
- **driveHint 必须来自真实 resolve 结果**，禁止从路径盘符猜测。
- **晚到请求与卸载后结果不写入当前选择**（沿用权威链 generation/request id/disposed）。
- 本阶段只做“展示正确硬盘提示”，不做新探测告警体系。

### 6.2 删除边界（第23阶段不越界）
- 第23阶段**保持现有“删除管理器记录”行为与提示**（文件夹删除、资源删除管理器记录）。
- **不新增**可点击的“删除真实文件”按钮、菜单或确认框；**不用 disabled 假按钮冒充已实现功能**。
- 真实文件删除、回收站、双删除事务仍归**第26阶段**。
- 设计中仅**登记接口预留边界**（不实现、不展示虚假入口）：即明确“未来第26阶段在此处接入删除真实文件 + 回收站 + 强确认”，但本阶段不创建任何可触达的删除真实文件入口。

---

## 7. ACCEPT-132 各阻断关闭对照

| ACCEPT-132 阻断 | 本修订关闭方式 |
|---|---|
| P1-1 十类路由切换没有功能迁移闭环 | 新增第 2 节完整生产能力迁移矩阵（2-1～2-25，每行含 11 项），并加 2.26 结论：任何能力无闭环则禁止阶段十一切换生产路由；阶段九把资源动作/右键菜单做成接线薄层；阶段十一白名单可完成全部接线。 |
| P1-2 漏审既有 library-shell 导致重复造壳 | 第 1 节完整审计四组件 + 样式 + 测试 + index.ts + 生产引用，逐项唯一裁定（直接复用/扩展/适配/退役），禁止平行 Workspace/Grid/List/Package 壳。 |
| P1-3 统一资源库核心数据契约未定稿 + 批次归属冲突 | 第 3 节唯一 K1 决策 + 七项数据契约（数据来源/身份/水合失败/分页排序/文件夹范围/生命周期/性能）；第 5 节能力唯一首次实现总表，消除多批重复归属。 |
| P1-4 可用性与删除越过能力边界 | 第 6 节：硬盘提示复用权威链、不无界探测、不用路径盘符猜测、晚到/卸载不写入；删除只保留管理器记录语义，不新增“删除真实文件”入口，不用 disabled 假按钮，真实删除归第26阶段，只登记接口预留。 |
| P2-1 批次 A1～A9 命名 | 第 4 节全部改为“阶段 N｜完整语义标题”，正文/CURRENT-STATE/今后提示词只引用完整标题；不再用 A1～A9 作为主标识。 |

---

## 8. 错误账本 ERR-008～ERR-010 处理结果

- **ERR-008（新壳层切换缺少生产功能对账与迁移闭环）**：由第 2 节生产能力迁移矩阵（2-1～2-25 + 2.26 切换门禁）与阶段九/阶段十一白名单关闭；任何入口切换前必须有唯一所有者与真实入口测试。
- **ERR-009（遗漏既有公共壳层后重复设计组件）**：由第 1 节既有 library-shell 完整审计 + 唯一裁定关闭；并区分“能力已存在但未接入”与“能力真正缺失”（列表＝ResourceCollectionGrid 已存在未接入；虚拟化＝真正缺失）。
- **ERR-010（同一能力多批重复归属且核心产品契约未定稿）**：由第 3 节唯一 K1 + 数据契约 + 第 5 节能力唯一首次实现总表关闭；每项能力只首次落地一次。
- 三项均已登记为“待返工”，本修订给出关闭方案；历史条目保留未改写。

### 8.1 本轮是否新增错误
**本轮无新增错误。** 本轮为设计返工（只读）；自查未发现新的设计、证据、命令或报告错误；未发现需要追加到 `DEEPSEEK-ERROR-LEDGER.md` 的新条目。

---

## 9. 交付物与最终声明

### 9.1 实际修改文件（本轮）
| 文件 | 操作 |
|---|---|
| `deepseek-tasks/results/23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2.md` | 新增（本修订报告） |
| `deepseek-tasks/CURRENT-STATE.md` | 增量更新：标记 ACCEPT-132 不通过后的设计修订已完成，等待 Codex 独立复验；下一唯一动作只能是 Codex 验收本修订；通过前不得实施第一阶段；删除/废弃旧 A1～A9 作为实施依据（保留历史记录）。 |
| `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` | 本轮无新增错误，未追加入口；ERR-008～010 通过本报告 v2 给出关闭方案（账本条目保留）。 |
| `deepseek-tasks/MASTER-PLAN.md` | 未修改（未改变 Round 23D 阶段边界；仅设计实施顺序调整，不触发阶段结构变化）。 |

### 9.2 git diff --stat / git status --short
见 §0.1～0.3（本轮在此基础上仅新增本报告与 CURRENT-STATE/账本同步；生产代码零改动）。真实数据库、Backups、pet-data、origin 推送防护与 `src/fun-ui` 保持基线。

### 9.3 未运行的测试与原因
本任务为**设计返工（只读门禁）**，未新增/修改任何生产或测试代码，因此**未运行** `tsc`、`vitest`、`npm run build`、`node --check`、Electron smoke/验收。引用的既有测试数字均来自既往报告（如 round22c6/22c8/ACCEPT-131 等），**非本轮执行**，不得引为本轮结果；后续实施阶段必须在本轮实际执行并如实记录（ERR-007）。

### 9.4 明确声明
1. 本轮**没有修改**任何生产代码、测试代码、配置、路由、IPC、数据库、主题、视觉资产、`src/fun-ui` 或桌宠冻结区。
2. 本轮**没有** commit、push、publish、PR；没有 reset/checkout/restore/clean/stash；没有 npm install/ci/升级依赖。
3. 真实数据库、Backups、pet-data、origin 推送防护（pushurl=DISABLED、push.default=nothing）与 `src/fun-ui` 既有脏子模块均保持原样、未触碰。
4. 本修订**不自行宣称通过**；等待 Codex 独立复验。通过前不得实施第一阶段（阶段一），更不得进入阶段二～十四、23E、第24阶段或桌宠。
5. 本修订**未立即开始任何生产实施**。

（修订报告结束。等待 Codex 独立复验。）

<!--APPEND-->










