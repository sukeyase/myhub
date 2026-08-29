# 第23阶段｜资源页与文件夹树现状审计及分批重构设计

- 任务类型：实施前设计门禁（只读）
- 日期：2026-08-28
- 审计编号：PLAN-106（本阶段资源页审计编号）
- 性质：**只读审计 + 设计**。本轮未实施任何生产代码、测试、配置、路由、IPC、数据库、主题、布局或视觉资产修改；未修改 App.vue、GenericResourceView.vue、MASTER-PLAN；未进入搜索收藏（23E）、第24阶段或桌宠。
- 结论状态：**不自行宣称设计已通过；等待 Codex 独立验收本设计后，才允许进入第一实施批次。**
- 真实可信 Git 基线：`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`

---

## 0. 本轮必须先行报告（实际执行输出）

### 0.1 git status --short --branch

```
## main...origin/main [ahead 49, behind 462]
 m green-resources-manager/src/fun-ui
```

说明：除用户既有脏子模块 `green-resources-manager/src/fun-ui` 外，工作树无任何本轮修改。该子模块为**既有脏状态（16 个修改文件），本轮未触碰**。其内部状态：

```
## HEAD (no branch)
 M basic/Button/FunButton.vue
 M basic/DataTable/FunDataTable.vue
 M data-display/Achievement/FunAchievementItem.vue
 M data-display/EmptyState/FunEmptyState.vue
 M data-display/Statistic/FunStatistic.vue
 M data-input/DropZone/FunDropZone.vue
 M data-input/Rate/FunRate.vue
 M data-input/ShortcutInput/FunShortcutInput.vue
 M feedback/Alert/FunAlert.vue
 M feedback/ConfirmDialog/FunConfirmDialog.vue
 M feedback/ContextMenu/FunContextMenu.vue
 M feedback/Modal/FunModal.vue
 M feedback/Notification/FunNotification.vue
 M navigation/Dropdown/FunDropdown.vue
 M navigation/Menu/FunMenu.vue
 M navigation/Pagination/FunPagination.vue
```

### 0.2 git rev-parse HEAD

```
08bd79981a0cc4573a27905d8f9bcf80e84fc4f1
```

与任务给定基线一致，未回退。

### 0.3 git diff --stat

```
 green-resources-manager/src/fun-ui | 0
 1 file changed, 0 insertions(+), 0 deletions(-)
```

（仅子模块状态变化，仓库内业务文件零 diff。`git diff --stat --staged` 为空。）

### 0.4 origin.pushurl

```
DISABLED
```

### 0.5 push.default

```
nothing
```

> 依据 MASTER-PLAN §2，DeepSeek 不处理 GitHub；后续由 Codex 验收通过后再经核验的私人仓库备份。本轮 origin 推送防护保持原样。

### 0.6 真实数据库安全基线（本轮复核）

| 项 | 值 | 结论 |
|---|---|---|
| database.db SHA-256 | `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` | 与授权基线一致 |
| 大小 | 450560 bytes | 一致 |
| UTC mtime | 2026-08-25T20:28:11.5803442Z | 一致 |
| 主 Backups | 670 files / 65863680 bytes | 与 CURRENT-STATE 既有登记值一致（本轮未触碰） |
| pet-data.json | 不存在（`Test-Path` 为 False） | 一致 |

### 0.7 git diff --check

```
(clean，无输出)
```

### 0.8 已阅读的关键文件

**治理文档（强制门禁五件套）**
1. `deepseek-tasks/MASTER-PLAN.md`（全文，446 行）
2. `deepseek-tasks/CURRENT-STATE.md`（头部+尾部，及历史状态段）
3. `deepseek-tasks/TASK_TEMPLATE.md`（全文）
4. `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md`（全文，ERR-001～ERR-007）
5. `deepseek-tasks/assets/visual-baselines/d-resource-library-target-v1-text-spec.md`（全文 244 行）

**现有设计/验收报告（与首页、分类中心、文件夹树、GenericResourceView 拆分相关）**
6. `results/22-remaining-state-domains-stage23-gate-audit.md`（PLAN-033，GenericResourceView 状态域清单，444 行，全文阅读）——本设计最重要的既有状态所有权依据。
7. `results/22-remaining-state-domains-stage23-gate-codex-acceptance.md`（ACCEPT-034/035 相关的第22阶段准入结论引用）
8. `results/23-category-center-collection-gallery-architecture-design-v4-codex-acceptance.md`（ACCEPT-107，分类中心 v4 设计通过；语义批次 + 白名单 + 冻结区模式）
9. `results/23-category-center-electron-responsive-hierarchy-finalization-codex-acceptance.md`（ACCEPT-129，真实 Electron 层级收口验收）
10. `results/23-category-center-electron-output-evidence-required-check-manifest-rework-codex-acceptance.md`（ACCEPT-131，Round 23C 整体收口验收证据）
11. `results/23-home-workspace-shell-report.md` 与 `results/23-home-workspace-shell-codex-acceptance.md`（Round 23A 首页三栏壳层）
12. `results/23-home-context-detail-report.md`（23A-11 首页右栏基础详情）
13. `results/23-home-context-folder-group-report.md`（23A-12 右栏所在文件夹 + 资源包成员；被本设计复用为右栏补全模式）
14. `results/23-home-context-recommendation-report.md`（23A-13 右栏相似推荐）

**真实代码（逐文件阅读或关键区段阅读）**
- `src/router/index.ts`（全文）；`src/App.vue`（模板 + 导航/navGroups + reloadCustomPages + 生命周期关键区段）
- `src/pages/ResourceView.vue`（全文 614 行，确认为旧“资源视图/仪表盘”页）；`src/components/ResourceView.vue`（全文 35 行，配置驱动薄壳）
- `src/components/GenericResourceView.vue`（模板全文 + 脚本关键区段；5412 行）
- composables：`createResourcePage.ts`、`useResourcePage.ts`、`usePagination.ts`、`useResourceCRUD.ts`、`useDetailPanelState.ts`、`useWorkspacePanels.ts`、`useResourceCollection.ts`、`useResourceFilter.ts`、`useFolderTree.ts`、`useResourceFolders.ts`、`useResourceFolderActions.ts`、`useInlineFolderExpansion.ts`、`useInlineFolderMutationRefresh.ts`、`useRecommendations.ts`（头部）、`useMediaGroups.ts`
- 组件：`ResourceFolderCard.vue`、`ExpandableResourceFolderCard.vue`、`FolderTreeChildren.vue`、`FolderBreadcrumb.vue`、`FolderChildrenGrid.vue`、`ResourceFolderEditDialog.vue`、`DetailPanel.vue`（模板头部）、`MediaGroupDetailPanel.vue`、`library-shell/ResourceContextPanel.vue`、`game/GameDetailPanel.vue`、`software/SoftwareDetailPanel.vue`
- `src/pages/FolderWindowPage.vue`（全文）、`src/pages/FavoritesView.vue`、`src/pages/CategoryResourceView.vue`、`src/pages/SearchView.vue`
- `src/types/ResourceFolder.ts`（全文）、`src/configs/pages/PageConfigLoader.ts`、`src/utils/PageConfigManager.ts`、`configs/pages/pageOrder.json`、`configs/pages/gamePage.json` 等 10 配置（ID 提取）
- electron：`window/folder-window.js`（全文）、`ipc/resource-folder-handlers.js`（全文）、`database/resource-folder-repository.js`（公开 API 扫描）、`preload.js`（folder 与收藏相关暴露）

### 0.9 src/fun-ui 现有状态 + 不触碰声明

本轮**没有**对 `src/fun-ui` 做任何写入；其内部 16 个文件为既有未提交修改（见 §0.1），本轮保持原样。设计中的任何批次白名单均不包含 `src/fun-ui`。

### 0.10 本轮实际修改文件

| 文件 | 操作 |
|---|---|
| `deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md` | 新增（本报告） |
| `deepseek-tasks/CURRENT-STATE.md` | 增量更新（标记本设计完成待 Codex 验收） |
| `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` | 本轮无新增错误（见 §10），未写入新条目 |

**MASTER-PLAN.md 未修改**：本轮未改变阶段结构、Round 边界、完成标准或产品范围（Round 23D 已在 §8 存在，内容不变），因此不制造无意义改动。

---

## 1. 事实（Facts）

### 1.1 真实页面入口与组件映射

**路由事实（ `src/router/index.ts` ）**
- 固定路由 `/resource-view`（name: resource-view）→ `src/pages/ResourceView.vue`（第 191～198 行）。
- 动态资源路由由 `createResourceRoute(pageConfig)`（第 204～226 行）生成：`path: '/'+pageConfig.id`、`name: pageConfig.id`、`component: () => import('../components/ResourceView.vue')`、`props: { pageConfig }`。即**十条资源类型页全部经由 `src/components/ResourceView.vue`**。
- 文件夹窗口路由 `/folder/:folderId`（name: folder-window）→ `src/pages/FolderWindowPage.vue`（第 246～254 行），meta.isFolderWindow=true。

**组件映射事实**
- `src/components/ResourceView.vue`（35 行）：配置驱动薄壳，模板只有一个 `<GenericResourceView :key=pageConfig.id :page-config=pageConfig />`。**是十类资源页的真实生产入口。**
- `src/components/GenericResourceView.vue`（5412 行）：真正的资源页主体，承载网格/分组（实为 grid/groups）、文件夹卡、内联展开树、筛选左栏、详情右栏、预览、媒体组、推荐、各对话框。**是资源页状态与行为的真实所有者。**
- `src/pages/ResourceView.vue`（614 行）：**历史遗留`“资源视图（硬盘总览 + 资源分布）”`仪表盘页**，固定路由 `/resource-view`，未接入 GenericResourceView。其内容是磁盘容量条 + 按硬盘/类型分布统计 + KPI 式卡片——**正是 MASTER-PLAN §4.1 禁止的`“商务仪表盘”`形态**。该页目前仍在管理组导航（App.vue navGroups）中，属遗留项。
- `src/pages/FolderWindowPage.vue`（181 行）：嵌入 `<GenericResourceView :key=scope.folderId :page-config :folder-window-scope=scope />`（第 27～31 行），是文件夹独立窗口。它旁挂简化子文件夹导航与 `FolderBreadcrumb`。

**十条资源类型页（ `configs/pages/pageOrder.json` ）**

| # | pageConfig.id | 名称 | defaultPageSize | resourceTypes |
|---|---|---|---|---|
| 1 | single-image | 单图喵 | 20 | SingleImage |
| 2 | websites | 网站 | 20 | Website |
| 3 | images | 漫画 | 8 | Image, Manga |
| 4 | software | 软件 | 2 | Software |
| 5 | games | 游戏 | 8 | Game |
| 6 | videos | 电影 | 20 | Video |
| 7 | anime-series | 番剧 | 20 | Anime |
| 8 | novels | 小说 | 8 | Novel |
| 9 | audio | 声音 | 20 | Audio |
| 10 | other | 其它 | 20 | Other |

它们全部经 `createResourceRoute` 挂到 `/games`、`/images` 等路径，且是同一组件 `components/ResourceView.vue` 的十个 `pageConfig` 实例（每个都 `:key=pageConfig.id`，故切页会重建组件实例）。

**导航事实（ `src/App.vue` ）**
- `mainNavViewIds`（第 391～394 行）：`['home','search','database','resource-view']`。
- `navGroups`（第 429～471 行）：分组 A`“资源”`是 `home`（children = 十条资源页 + 自定义分类导航项）+ `batch-import`；分组 B`“管理”`含 `search/favorites/category-center/resource-view/recent/database`。
- **左侧全局导航没有单一`“资源库”`入口**；资源类型页以 home 子菜单形式出现。这与目标图（见 §1.5）中`“资源库”`作为一级导航语义不一致，属结构差异。


### 1.2 当前资源页状态所有权（对照 PLAN-033 逐项复核）

PLAN-033（第22阶段剩余状态域审计）已给出 GRV 状态域 A/B/C/D 分类。本轮在真实代码上复核，结论与其一致且**无 C 类硬阻断**。现状如下：

**已由既有 composable 唯一管理（A 类，禁止回退）：**

| 状态域 | 所有者 | 关键位置 |
|---|---|---|
| 资源集合加载/水合/loading/loaded | `useResourceCollection` | GRV 1411～1446；generation+disposed 门禁（useResourceCollection.ts 76/119/129/152/158/170） |
| 详情打开/选中（isOpen/selectedItem/show/close/dispose） | `useDetailPanelState` | GRV 1875；onOpened 单向桥接（1877~1883）；close 不关右栏（4311~4321） |
| 详情预览请求边界 | `useResourceViewers` | GRV 1897（previewLoader）；generation+currentRequestIdentity；dispose 3972 |
| 漫画查看器会话 | `useComicViewerSession` | GRV 1915；generation+身份+lease+commitOpen |
| 文件夹树（展开/id 缓存/节点状态/广播 seq/搜索） | `useFolderTree` | GRV 1042；节点 token/reqId/seq/disposed |
| 内联展开 | `useInlineFolderExpansion` | GRV 1053；token+dispose |
| 后代扫描 | `useDescendantScan` | GRV 1012 |
| 文件夹列表/CRUD/动作 | `useResourceFolders` / `useResourceFolderActions` / `useInlineFolderMutationRefresh` | GRV 900 / 1800 / 1817 |
| 筛选/排序/搜索（filteredItems） | `useResourceFilter` | GRV 2228；stopLocaleWatch 于 4109 |
| 分页 | `usePagination` | createResourcePage 内；paginatedItems/paginationConfig/handlePageChange |
| 工作区左右栏 | `useWorkspacePanels` | GRV 839（leftOpen:true,rightOpen:false）；右栏关→详情关单向桥（4311） |
| 媒体组数据/订阅 | `useMediaGroups` | GRV 903；ungrouped opId 门禁 + 回声抑制 + 自动退订 |
| 推荐 | `useRecommendations` ×2（detail/folder）+ `useFolderRecommendation` | GRV 4773/4785/1383；operationId/retryTimer/disposed |
| 收藏广播 | `favoriteService.onFavoriteChanged` | GRV 3994 订阅 / 4105 退订；handleFavoriteBroadcast（2344~2367）按 canonical 身份双匹配 |
| 统一深链 | GRV 统一深链 watcher | 2377~2452/2473~2489（opId+指纹+disposed+busy） |
| scoped 保存 | `scopedResourceSaver` | GRV 1726~1761 |
| 游戏运行 store | `stores/game-running` | consumeRunningGame pid 一次性消费 |

**仍堆积在 GenericResourceView 的组件局部 UI 状态（B 类，随 23D UI 重构迁移/重组）：**
- `searchQuery` / `sortBy` / `scale`（GRV 881～883）→ 由 createResourcePage 与 useResourceFilter 消费（A 包装，refs 本体在 GRV）。
- `viewMode: 'grid'|'groups'`（GRV 902）——**只有网格与分组，没有`“列表”`**（§1.4 GAP-1）。
- `isMultiSelectMode` / `selectedItems: Set<string>`（1408~1409）→ 多选与批量。
- `expandedFolderId`（1058）→ 单展开内联。
- `selectedGroup` / `showGroupDetailPanel` / 各 `show*Dialog` / `merge* / addMember* / groupMutating / showGroupContextMenu / groupContextMenuPos`（902~914/933~934/976~977）→ 媒体组对话框与选择。
- `showAddDialog/showEditDialog/showComicViewer/showNovelReader/showEbookReaderV2/showPathUpdateDialog/showScraperDialog/showBatchAddTagDialog/showBatchDeleteTagDialog/showBatchDeleteConfirmDialog/showBookmarkImportDialog/showFolderDialog/showFolderPicker/showDeleteConfirm/showTerminateConfirmDialog` → 各对话框开关。
- `folderChildCounts`（1170）、`pageFilterData/pageFilterLoading/publishFilterData`（845~851）。
- `showDetailDialog` 不再作为第二布尔（经 `showDetailModal` 只读 computed = detailPanel.showDetailDialog，GRV 1884）。

**特别检查的右栏/详情组件：**
- `DetailPanel.vue`（1269 行）：资源详情右栏主体（`type` validator 允许 game/software/image/album/video/audio/novel/website/file/folder）。已含收藏、评分（fun-rate）、标题、客观信息、描述、可点 Tag、stats、actions、所属媒体组（groupData）与 #extra slot（图片分页/FolderVideosGrid/RecommendationSection）。**缺少`“所在文件夹路径”区`与`“资源包成员缩略图/当前成员序号”区`**（§1.4 GAP-5）。它渲染为 `.detail-overlay`（overlay 风格内容块），放入 AdaptiveWorkspaceShell 的 #right slot。
- `MediaGroupDetailPanel.vue`（78 行）：媒体组详情（供 groups 视图与 SearchView）。
- `library-shell/ResourceContextPanel.vue`（32 行）：通用右栏壳（HomeWorkspaceShell/CategoryCenterWorkspace 用；提供带关闭钮的右栏插槽）。**未被 GenericResourceView 使用**（GRV 直接放 DetailPanel）。
- `game/GameDetailPanel.vue`、`software/SoftwareDetailPanel.vue`（各 61 行）：对 `DetailPanel` 的薄封装；**无任何生产 import 引用**（仅 fun-ui/plan.txt 提及），属历史遗留组件（§1.4 GAP-6）。


### 1.3 文件夹树完整生产链（真实链路）

沿真实链路说明（main/repository → IPC → preload → renderer composable → 页面 → 用户操作 → 广播刷新）：

1. **数据层**：`electron/database/resource-folder-repository.js` 公开 API：`createFolder/getFolderById/getFoldersByPage/updateFolder/assignResourceToFolder/unassignResourceFromFolder/getChildResources/stageFolderCover/finalizeFolderCover/discardFolderCoverStage/clearFolderCover/syncFolderTags/assignManyResources/getStagingPreviewDataUrl/moveFolder/moveResourcesToFolder/listFolderChildren/getFolderAncestors/getFolderChildCounts/getFolderDeletePreview/deleteFolder/searchFolderTree`（module.exports 第 3211 行起）。
2. **IPC 层**：`electron/ipc/resource-folder-handlers.js` 注册 22 个通道（`secureHandle` 统一授权 + `validateSenderFrame` 身份校验 + `validateSourceOpId`），写成功后基于 `broadcastSeq` 向所有 BrowserWindow 发 `folders-changed`。通道：folder-create/update/get/list/delete/move/move-resources/tree-children/ancestors/child-counts/delete-preview/tree-search/children/assign/unassign/assign-many/cover-stage/cover-finalize/cover-discard/cover-clear/cover-staging-preview/sync-tags。
3. **preload 暴露**（`electron/preload.js` 302～331）：`folderCreate/folderUpdate/folderGet/folderList/folderDelete/folderAssign/folderUnassign/folderChildren/folderCoverStage/folderCoverFinalize/folderCoverDiscard/folderCoverClear/folderCoverStagingPreview/folderSyncTags/folderAssignMany/folderMove/folderMoveResources/folderTreeChildren/folderAncestors/folderChildCounts/folderDeletePreview/folderTreeSearch/onFoldersChanged`。
4. **独立文件夹窗口**：`electron/window/folder-window.js` `openOrFocusFolderWindow(folderId)` → `doOpen` 单次 Repository 查询 `getFolderById` → 创建 BrowserWindow（webSecurity:true、contextIsolation:true、preload）→ 登记 `registerTrustedWebContents(..., 'folder', {type:'folder'})` → 加载 `#/folder/<id>?pageId=<pageId>`。`open-folder-window` IPC 由 `validateSender(event)` 校验顶层 frame + dev/prod 端口/路径。
5. **renderer composable**：
   - `useResourceFolders`：`loadFolders(pageId, resourceTypes)`（folderList）、`getChildResources(folderId)`（folderChildren）、CREATE/UPDATE/DELETE/ASSIGN/UNASSIGN/assignMany/syncTags/clearCover/move 写操作全部携带 `sourceOpId`（genOpId）。
   - `useFolderTree`：展开（expandedIds）、懒加载（`loadChildren` 调 `folderTreeChildren` + `folderChildren`，每节点 token）、缓存（childrenCache）、祖先/定位（`getAncestors/folderAncestors` + `locateFolder`）、搜索（`doSearch/folderTreeSearch`，reqId 门禁）、广播（`setPageId` 过滤 + `pendingOpIds` 回声抑制 + `lastSeq` seq 门禁，`invalidateScope==='page'` 时清空缓存与展开）。
   - `useResourceFolderActions`：`beginOp()` 生成 opId 并 trackPendingOp/clearPendingOp；`handleDeleteFolder/handleMoveResource/handleUnassignResource` 均先 IPC 再更新 parentFolderId + 刷新计数 + saveData。
   - `useInlineFolderMutationRefresh`：删除前折叠（invalidate token）、成功后重载展开子项、导入后刷新计数。
   - `useInlineFolderExpansion`：内联展开子资源（token+dispose）。
6. **页面内渲染**：`GenericResourceView` 模板中，顶层文件夹卡是 `ExpandableResourceFolderCard`（`v-for="folder in folders"`，第 107～117 行）；展开后渲染 `FolderTreeChildren`（递归，118～159 行）。**注意：这里的`“文件夹树”`是内联在资源网格卡流中，不是独立左列**（§1.4 GAP-2）。
7. **用户操作 → 广播刷新**：文件夹卡右键菜单（`ExpandableResourceFolderCard.handleContextMenu`）→ `handleFolderCardContextMenu`（GRV 5224）→ 操作 → 经 `useResourceFolderActions`/… 发 IPC → 主进程 `folders-changed` 广播 → `useFolderTree.setupFoldersChangedListener`（seq 门禁 + pageId 过滤 + 回声抑制 + invalidate）与 `useResourceFolders`/其他消费者刷新。

**结论**：文件夹树生产链完整且各层功能齐全；缺口在**展示结构**（无独立树列、无主页面包屑、无树搜索接线）与 **DetailPanel 无所在文件夹/成员区**，而非后端能力（详见 §1.4 与 §4）。


### 1.4 产品能力差距（对照 `d-resource-library-target-v1-text-spec.md`）

| 能力 | 现状 | 判定 |
|---|---|---|
| 网格/列表统一 | 只有 `viewMode: 'grid'|'groups'`；无`“列表”`视图；工具栏 `“layout”` 按钮只改 `scale`（密度） | **缺失（GAP-1）** |
| 面包屑 | `FolderBreadcrumb` 已在 `components/FolderBreadcrumb.vue` 实现并被 `FolderWindowPage` 使用；**主资源页未使用**（GRV 只 import 未在模板渲染） | **已存在但未接（GAP-2a）** |
| 多层文件夹树（独立左列） | 无独立树列；文件夹以卡形式内联在网格中；递归靠 `FolderTreeChildren` | **缺失结构（GAP-2b）** |
| 文件夹行内展开 | 有（`ExpandableResourceFolderCard` + `FolderTreeChildren` + `useInlineFolderExpansion`/...） | **已存在且可复用** |
| 文件夹新窗口 | 有（右键`“在新窗口打开”`→ `open-folder-window`；`defaultOpenMode==='window'` 也会在新窗口打开） | **已存在且可复用** |
| 文件夹搜索 | `useFolderTree.doSearch`（folderTreeSearch）实现齐全，**但 GRV 未接线**（GRV 内无 doSearch/searchMode/onSearchHitClick 调用） | **行为存在但未接线（GAP-3a）** |
| 资源搜索 | GRV 工具栏 search 框绑定 `searchQuery`，经 `useResourceFilter` **仅按名称/字段做文本过滤**；不搜索文件夹、不体现`“当前条件逐项可移除”` | **部分达到（GAP-3b）** |
| Tag | 详情面板 Tag 可点进 Tag 路由（`buildTagSearchLocation`）；筛选栏含 tags 过滤器 | **已存在** |
| 排序 | `sortOptions`（pageConfig）驱动 `useResourceFilter`（sortByUtil） | **已存在** |
| 筛选 | `FilterSidebar` + `useResourceFilter`（含 favorites 与 missing-resources 注入） | **已存在** |
| 文件夹作者/封面/自定义封面/内部资源封面 | `ResourceFolderData` 含 coverMode/coverResourceId/cachedCoverPath、metadata（author/developers 等白名单）、`getFolderCoverUrl`、`staged/finalize/clear cover` 链 | **已存在** |
| 收藏 | `favoriteService` + `onFavoriteChanged` 广播 + DetailPanel 收藏钮 + favoritesFilterActive | **已存在** |
| 移动硬盘可用性 / 正确硬盘提示 | `pages/ResourceView.vue`（遗留）有 diskInfo；GRV 详情面板无明确的`“缺盘 → 正确硬盘提示”`区，缺盘资源卡由 `fileExists` 反映 | **部分（GAP-4，第26阶段可用性/删除语义统筹）** |
| 资源详情右栏 | `DetailPanel`（cover/rating/actions/tags/groupData/extra）；但**无所在文件夹路径、无资源包成员缩略图/序号** | **部分缺失（GAP-5）** |
| 资源组成员 | `DetailPanel` 有 groupData（所属媒体组链接）；**无成员缩略图列表/当前成员序号**；`MediaGroupDetailPanel` 有成员但只在 groups 视图 | **部分缺失（GAP-5b）** |
| 相似推荐 | `RecommendationSection`（detailRecommendations/folderRecommendations）在 #extra slot | **已存在** |
| 图片+视频 / 游戏+视频等资源组 | `useMediaGroups` + `MediaGroupCard` + `MediaGroupDetailPanel`（groups 模式） | **已存在（结构为 GRV 内 groups 模式）** |
| 内置查看 / 系统默认程序打开 | `ResourceActionHandlers` `executeGuardedResourceAction`：内置查看（ComicViewer/PdfReader/TextReader/EbookReader）+ `“用系统默认程序打开”`次级动作 | **已存在** |
| `“删除管理器记录”`与`“删除真实文件”`严格分离 | `FolderDeleteConfirmDialog`（strategy/purge-records 与 promote）；资源删除批量确认；总体属第26阶段双删除语义 | **部分（GAP-6：语义已分，但提示文案/入口一致性待第26阶段收口）** |
| 资源包单击默认展开不自动播放 | 资源包卡单击进详情/展开，不自动播放 | **已存在** |
| 未选择资源右栏引导态 | GRV 右栏 `grv-right-panel-empty` 显示 `common.detail.rightEmptyHint` | **已存在** |
| 类型胶囊（短期过滤，不新建 resourceType） | **无**类型胶囊；十条资源页为十条路由 | **结构差异（GAP-7，见 §3 设计决策 K1）** |

### 1.5 视觉与响应式（对照目标图）

已读取目标图 `d-resource-library-target-v1.png`（1672×941）与文字规格。目标结构为：

- **全局左导航**（资源库选中）｜**页面内专用`“文件夹”`树列**（约 182px）｜**中央资源网格**｜**右侧详情档**。
- 中央区顶部：标题`“资源库”` + 长搜索框（搜索资源/文件夹/标签）+ 类型胶囊（全部/游戏/视频/漫画/图书/图片/混合包）+ 排序 + 视图（网格/列表）。
- 资源卡：封面 / 名称 / 类型·平台 / 评分 / 收藏 / 一个主动作（打开）。
- 右栏：大封面 / 名称与类型·平台 / 评分 / 收藏 + 更多 / 所在文件夹路径卡 / 资源包成员（当前序号/总数 + 缩略图）/ 相似推荐（≤3）/ 主按钮`“打开资源”` + 次按钮`“使用系统默认程序打开”`。
- 底部：真实总数 / 页码 / 每页数量。

目标图是**单一`“资源库”`页**（类型胶囊在其内部过滤），而真实实现是**十条独立资源类型页**（各自路由 + 各自文件夹集合），且无专用树列、无列表视图、无主页面包屑、右栏缺`“所在文件夹/成员”`区。响应式：`AdaptiveWorkspaceShell` 已在 800/1100/1440 断点实现 desktop/tablet/compact（compact=overlay 面板），可直接复用。


---

## 2. 风险（Risks）

### R1 统一`“资源库”`页与`“十条独立类型页”`的架构冲突（最高风险）
目标图与 Round 23D 都指向`“资源库”`统一浏览，但现有十条路由是独立 `pageConfig` 实例，各自拥有独立文件夹集、独立筛选、独立 `:key` 重建。若强行合并为单一`“全部资源”`页，会改变导航、深链目标、文件夹窗口作用域（`FolderWindowScope.pageId` 绑定单类型）、分类计数器与收藏投影口径——这些都是既有已验收契约。**风险：一次性合并将大面积破坏已验收行为，且难以独立验收。**

### R2 GenericResourceView 体积与状态面过大（5412 行）
任何在 GRV 内直接叠加`“列表视图/树列/右栏补全”`的改动都会放大单组件复杂度，并触碰大量 B 类局部状态与既有 watcher/计时器，回归面不可控。**风险：在 GRV 内`“顺手重做”`会违反`“不一次同时重做资源卡/文件夹树/详情/资源组/推荐”`与`“不把 App+GRV 同批大改”`两条硬约束。**

### R3 右栏补全会与已验收的首页右栏（23A-11/12/13）发生模式重合
首页右栏已经过 `useDetailPanelState` + `useWorkspacePanels` + `HomeResourceContextContent`（基础详情/所在文件夹/资源组成员/推荐）并逐项通过 ACCEPT-072～077/089 等。若资源页右栏另写一套，会产生第二套选择/文件夹/成员/推荐状态所有者，违反 MASTER-PLAN §4.2`“收藏/搜索/分类/资源页共享选择与右栏语义”`。**风险：状态所有者分裂、行为不一致。**

### R4 异步 generation/dispose/失败保留/广播清理回退
PLAN-033 证实 GRV 的 A 类门禁（collection/detailPanel/previewLoader/comicViewerSession/folderTree/inlineExpand/descendantScan/recommendation/mediaGroups/deepLink/scopedSaver/gameRunningStore）均已由 Codex 逐项验收。任何重构若把 selectedItem/isOpen/paginatedItems/filteredItems/folderChildren 等重新本地化，或移除 `onOpened` 单向桥接、`seq`/`sourceOpId` 回声抑制、`stopLocaleWatch`、`disposeFavoriteChanged`，都会回退已验收契约。**风险：这是最高频返工来源（对应 ERR-002/ERR-007）。**

### R5 旧遗留页 `/resource-view` 与资源库目标混淆
`pages/ResourceView.vue` 是`“硬盘总览 + 分布统计”`仪表盘，若继续留在管理组导航，会造成与目标`“资源库个人收藏馆”`相反的视觉；但它又不属于`“资源库”`本体。**风险：误把它当资源库页重构，或忽视它导致导航出现两款`“资源”`页。**

### R6 文件夹树`“独立左列”`与现有`“内联文件夹卡”`双轨
现有内联文件夹卡（ExpandableResourceFolderCard + FolderTreeChildren）已在网格中承载树形浏览；若新增独立树列并保留内联卡，会出现两套树入口，触发双重点击/展开状态不同步（see `folderTree.expandedIds` 与 `expandedFolderId` 两套展开态）。**风险：树展开态分裂。**

### R7 周期/数据量风险
分页与 1000+ 资源虚拟化（视觉 §9）现状为 `usePagination` 切片渲染；若不做虚拟化并在生成式详情/推荐中对大列表做全量筛选，会恶化性能（既有 recommendation-performance 已多次墙钟超时）。**风险：性能回归 + 既有 PERF 墙钟预算再受冲击。**

---

## 3. 建议（Recommendations）与设计决策

### 3.1 设计决策 K1：统一`“资源库”`范围如何落地（核心决策，需 Codex/用户确认方向）
- **建议**：保留十条类型路由的**身份与可达性**（它们是深链/文件夹窗口/分类计数的稳定目标），同时新增一个可承载`“全部资源”`或`“单类型”`的统一资源库壳层；类型胶囊在壳层内过滤`当前已选类型 + `“全部”``，不新建 `resourceType`，不删除既有路由。
- **不采用**：一次性把十条路由合并为一个物理页面裸路由（会破坏 `FolderWindowScope.pageId`、深链、分类投影与 `:key` 重建语义）。这属于`“分步统一”`：先建可复用壳层与状态边界（批次 A1），把十条路由迁移到同一壳层（批次 A7），再在壳层内加`“类型胶囊 + 全部资源”`范围（批次 A9）。
- 若 Codex/用户裁定`“必须单一资源库页”`，则把 A7 的`“迁移十条路由”`改为`“新建 /library 统一页 + 十条类型路由改为深链目标”`，其余批次不受影响。

### 3.2 推荐实施路经
1. **先建可复用壳层与状态边界**（新增组件/composable，不改 GRV 结构），在独立路由上先可跑、可验（批次 A1）。
2. **在壳层内加入专用文件夹树列 + 面包屑 + 树搜索接线**（批次 A2，全部复用既有 `useFolderTree`/`useResourceFolders`/`FolderTreeChildren`/`FolderBreadcrumb`）。
3. **统一网格/列表 + 类型胶囊**（批次 A3，壳层内新增 List 卡与切卡逻辑，类型胶囊为范围过滤）。
4. **补全右栏详情（所在文件夹 + 资源包成员）**（批次 A4），**复用首页已验证模式**（`useHomeContextFolder`/`useHomeContextGroup` 的路径/成员水合语义，或抽公共 useResourceContextContent），不新写第二套选择/文件夹/成员状态。
5. **接入相似推荐 + 文件夹/资源包折叠投影**（批次 A5）。
6. **资源组（混合包）模式**（批次 A6）。
7. **把十条资源路由 + 文件夹窗口迁移到新壳层，并接导航`“资源库”`入口**（批次 A7；App.vue 仅做目标导航/路由改动，**与任何 GRV 结构性改动分离**）。
8. **视觉与 D 主题基础映射 + 可用性/正确硬盘提示 + 删除语义分离**（批次 A8；只做结构与 D 主题基础映射，不进入第24阶段三主题精修）。
9. **资源页整体 Electron 真实验收收口**（批次 A9）。

### 3.3 行为保持（每批都必须保持，落地为回归断言）
- 资源打开/播放/阅读/启动仍走 `ResourceActionHandlers` + `executeGuardedResourceAction` + StorageBinding/resolvedPath 守卫。
- 收藏经 `favoriteService.toggleFavorite`（commit-after-success + 幂等 + 广播 + 失败回滚 + pending）与 `onFavoriteChanged` 广播（`typeof isFavorite==='boolean'` 门禁、canonical 身份双匹配、`broadcastRevision/requestToken/identityGeneration` 竞态门禁）。
- 文件夹写操作携带 `sourceOpId`，广播按 `lastSeq` 与 `pendingOpIds` 回声抑制；树节点按 token/dispose 防晚到。
- 未选择资源右栏显示引导态；选择后右栏打开；右栏关闭只关面板不关详情状态（单向契约），详情关闭后右栏保持并可显示 empty hint。
- 深链（resource/folder/mediaGroup）消费经 opId+指纹+disposed+busy 门禁；`pageId` 切换作废旧身份。
- 失败保留已加载内容；错误/重试语义（DATABASE_BUSY、DATABASE_ERROR、空、不可用、晚到）不退化。


---

## 4. 详细产品能力分级（面向设计）

结合 §1.4 与 MASTER-PLAN §4/§8，按`“已存在可复用 / 已存在但入口或视觉不合格 / 行为存在但状态所有权混乱 / 真正缺失 / 后续阶段能力”`五级归类：

**A. 已存在且可复用**：文件夹行内展开、文件夹新窗口、文件夹作者/封面/自定义封面/内部资源封面、Tag、排序、筛选、收藏、资源详情右栏（现有 DetailPanel 基础）、内置查看 + 系统默认打开、资源组（groups 模式）、相似推荐、资源包单击不自动播放、未选择右栏引导态、`AdaptiveWorkspaceShell` 三栏响应式壳。

**B. 已存在但入口或视觉不合格**：面包屑（有组件，仅文件夹窗口用）、文件夹树搜索（有 composable，GRV 未接）、网格/列表（缺列表）、类型胶囊（无）、左栏`“筛选”`为 FilterSidebar 而非专用文件夹树列。

**C. 行为存在但状态所有权混乱**：右栏在`“主资源页”`（DetailPanel）与`“首页右栏”`（HomeResourceContextContent）与`“分类右栏”`（CategoryContextContent）三处各有实现——**需要统一到一个可复用右栏内容组件**（复用 `useResourceContextFolder/Group/Recommendation` 语义），否则出现多套文件夹/成员/推荐状态。另 `expandedFolderId`（内联展开）与 `folderTree.expandedIds`（树）是**两套展开态**，需在设计上统一。

**D. 真正缺失**：列表视图、专用文件夹树列、主页面包屑接线、类型胶囊范围、右栏`“所在文件夹路径”`与`“资源包成员缩略图/序号”`、`/resource-view` 遗留仪表盘的处置（改作资源库壳层落地路由或移出导航）、单类型 vs 全部资源的统一入口。

**E. 后续阶段能力（本轮资源页重构不实施）**：完整三主题精修（第24阶段）、通用资源包完整成员编辑器与跨卷离线（第25阶段）、真实文件删除 + 回收站 + 双删除强确认（第26阶段）、硬盘守卫完整探测与缺盘修复引导（第26阶段，本轮仅做基础映射）、搜索中心逐个 Tag 追加/移除与折叠显示（第23E 阶段）、远程/串流（第27/28阶段）、桌宠（第29阶段，冻结）。

---

## 5. 分批实施计划（语义化标题，无 C1/C2/D1/D2）

> 共 **9 个批次**。每批标注：标题 / 用户可见目标 / 前置依赖 / 允许修改文件白名单 / 禁止修改文件 / 状态所有权变化 / 行为保持要求 / 定向测试矩阵 / TypeScript、Build、全量测试、真实 Electron 验收 / 测试与数据隔离 / 回滚边界 / 完成后下一任务。
> 统一约束：任何批次不得同时重做资源卡 + 文件夹树 + 详情右栏 + 资源组 + 推荐；不得同批大改 App.vue 与 GenericResourceView；不得触碰 `src/fun-ui/`、桌宠冻结区、真实 SaveData、依赖与 Git 保护；每批结束更新 CURRENT-STATE。


### 批次 A1｜建立资源库工作区三栏壳层与网格/列表/分页/选择/右栏开关状态边界
- **用户可见目标**：在新增的`“资源库”`预览路由上，能对一个资源类型渲染三栏工作区（左辅助区、中央网格、右详情）并可由工具栏切换视图；切换/分页/选中/右栏开关状态彼此隔离且可独立验收。
- **前置依赖**：PLAN-033 状态所有权结论（无 C 类阻断）在本设计通过后。
- **允许修改文件**：新增 `src/composables/useResourceLibraryWorkspace.ts`（视图模式 grid|list、分页、选择身份、右栏开关，组合 useDetailPanelState+useWorkspacePanels+usePagination+useResourceCollection+useResourceFilter，不复制第二套 items/flags）、新增 `src/components/library-shell/ResourceLibraryWorkspace.vue`（三栏壳，提供 #left/#main/#right 插槽，复用 AdaptiveWorkspaceShell）、新增 `src/components/resource-cards/GridResourceCard.vue` 与 `ListResourceCard.vue`（表现层，复用 MediaCard 语义与收藏/选中/封面失败回退）、修改 `src/router/index.ts`（新增一条 `/resource-library` 路由渲染新壳层，暂不接导航）、新增定向测试。
- **禁止修改文件**：`src/App.vue`、`src/components/GenericResourceView.vue`、`DetailPanel.vue`、所有文件夹树组件、`MediaGroup*`、`Recommendation*`、`src/pages/ResourceView.vue`、Electron/preload/IPC/数据库、主题、桌宠、`src/fun-ui`。
- **状态所有权变化**：新增 `useResourceLibraryWorkspace` 为壳层唯一的视图模式/分页/选择/右栏 owner；不改变 GRV 任何现有状态（GRV 不动）。
- **行为保持**：新壳层不改变任何既有路由/页面行为；仅新增一条可独立访问的路由。
- **定向测试矩阵**：新增 A1 spec（真实 mount 新壳层）：grid/list 切换状态、分页边界、选择→右栏开、右栏关→屏幕不产生横向滚动、`useResourceLibraryWorkspace` 代次/dispose、无任何 GRV/App 源码断言。
- **门禁**：`npx tsc --noEmit --pretty false` 0；`npm run build` 通过；A1 定向全绿；全量 `npm run test:run -- --silent=passed-only` 保持既有基线（仅记录既有 PERF 墙钟抖动，不新增失败）；真实 Electron（临时数据根）加载 `/resource-library` 成功且无横向滚动、右栏开合。测试用 `:memory:`/临时目录；不访问真实 SaveData。
- **回滚边界**：删除新增组件/composable/路由与测试即回滚；GRV/App/既有路由零改动。
- **完成后的下一任务**：批次 A2。

### 批次 A2｜在资源库壳层内加入专用多层文件夹树列与面包屑并接线树搜索
- **用户可见目标**：壳层左列显示专用文件夹树（约 182px，含展开箭头、文件夹图标、名称、数量、层级缩进），支持多级展开/折叠、面包屑、树搜索（命中定位），缺盘节点标注不可用。
- **前置依赖**：A1。
- **允许修改文件**：新增 `src/components/library-shell/ResourceLibraryFolderTree.vue`（复用 `useFolderTree` + `useResourceFolders` + `FolderTreeChildren` + `FolderBreadcrumb`）、新增 `src/composables/useResourceLibraryFolderTree.ts`（统一 `folderTree.expandedIds` 与树搜索接线、`refreshNode/invalidate` 广播）、修改 `ResourceLibraryWorkspace.vue`（把左辅助区由 FilterSidebar 切换/并列文件夹树列）、新增 A2 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`（本批不迁 GRV）、`DetailPanel.vue`、Electron/IPC/数据库、`src/fun-ui`、桌宠。
- **状态所有权变化**：文件夹树列成为该壳层的树 owner（复用 `useFolderTree`，不再新增第二套 expandedIds）；内联文件夹卡在壳层内按设计取舍（可与树列并存，但两套展开态须收敛到 `folderTree.expandedIds`）。
- **行为保持**：文件夹写操作仍是 `sourceOpId` + 广播回声抑制；新窗口打开、文件夹封面、缺盘标注语义保持。
- **定向测试矩阵**：A2 spec（树展开/折叠、懒加载 token、面包屑导航、树搜索命中定位、缺盘标注、广播 seq/回声抑制、卸载 dispose、两套展开态收敛）。
- **门禁**：tsc 0；build；A2 定向全绿；全量基线；真实 Electron 文件夹树展开 + 同路由参数切换 + 面包屑点击。
- **回滚边界**：仅新增树列组件/composable 与壳层左列改动；可整体还原壳层为 A1 状态。
- **完成后的下一任务**：批次 A3。


### 批次 A3｜统一资源网格与列表视图切换并引入类型胶囊范围筛选
- **用户可见目标**：壳层中央支持网格/列表切换（共享结果与选择身份），顶部引入类型胶囊（当前类型范围 + `“全部资源”`），改变范围不清空排序/搜索。
- **前置依赖**：A2。
- **允许修改文件**：修改 `useResourceLibraryWorkspace.ts`（viewMode grid|list + 类型范围）、`ResourceLibraryWorkspace.vue`（中央区 List 渲染与类型胶囊 UI）、新增 `src/components/resource-cards/ResourceListView.vue`（列表行渲染）、新增 `src/components/library-shell/TypeCapsuleBar.vue`、新增 A3 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、文件夹树组件（只读复用）、Electron/IPC、`src/fun-ui`、桌宠。
- **状态所有权变化**：viewMode/类型范围为 `useResourceLibraryWorkspace` 唯一 owner；类型胶囊不新建 `resourceType`（视觉 §6）。
- **行为保持**：切换视图保留选择与当前分页/排序/搜索；选择身份（resourceType+resourceId）与详情/收藏/文件夹/推荐一致；1000+ 资源不一次全渲染（复用分页/既有虚拟化）。
- **定向测试矩阵**：A3 spec（grid→list 切换保选择、类型胶囊过滤、搜索/排序在范围切换后保持、身份一致性、多选在列表视图可用）。
- **门禁**：tsc 0；build；A3 定向全绿；全量基线；真实 Electron 网格/列表切换 + 类型胶囊 + 窄窗口无横向滚动。
- **回滚边界**：还原为 A2 中央区；类型胶囊移除不影响既有路由。
- **完成后的下一任务**：批次 A4。

### 批次 A4｜补全资源右栏详情的所在文件夹路径与资源包成员区
- **用户可见目标**：选中资源后，右栏在封面/名称/评分/动作之外，显示`“所在文件夹”`路径卡与`“资源包成员”`缩略图/当前序号；路径卡点击进入真实文件夹上下文或展开树；成员点击走统一资源水合与选择链。
- **前置依赖**：A3。
- **允许修改文件**：新增 `src/components/library-shell/ResourceLibraryContextContent.vue`（右栏内容组件，复用 `useHomeContextFolder`/`useHomeContextGroup` 语义或抽取公共 `useResourceContextContent` 状态），修改 `ResourceLibraryWorkspace.vue`（右栏 #right 接入该内容组件，替代占位）、新增 A4 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`（仅作参照，不改）、Electron/IPC/数据库、`src/fun-ui`、桌宠。
- **状态所有权变化**：右栏文件夹路径/资源组成员为 `ResourceLibraryContextContent` + 公共 composable 唯一 owner；不新增第二套选择/文件夹/成员状态（复用首页同款）。
- **行为保持**：成员水合失败不可点击且显示稳定类型占位、不构造假实例；路径/成员点击走统一身份与选链；收藏广播布尔门禁/竞态门禁不退化。
- **定向测试矩阵**：A4 spec（路径卡真实 folderGet/folderAncestors、断链降级、成员水合 id 命中/类型一致、失败占位、当前成员序号、点击进统一选链、异步代次、卸载零写入、跨窗口广播）。
- **门禁**：tsc 0；build；A4 定向全绿；全量基线；真实 Electron 右栏开合 + 路径/成员点击。
- **回滚边界**：还原右栏为占位；新文档/状态/组件可整体删除。
- **完成后的下一任务**：批次 A5。

### 批次 A5｜接入相似推荐与文件夹/资源包折叠投影
- **用户可见目标**：右栏展示相似推荐（≤3），包含资源与文件夹；多个命中折叠为文件夹/资源包；DATABASE_BUSY/空/错误/重试/不可用/晚到有明确状态。
- **前置依赖**：A4。
- **允许修改文件**：修改 `ResourceLibraryContextContent.vue`（接入 `useRecommendations` + `useFolderRecommendation` + `RecommendationSection`）、新增 `src/composables/useResourceLibraryRecommendations.ts`（统一 detail/folder 推荐上下文与折叠投影）、新增 A5 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、Electron/IPC（推荐 IPC 复用）、`src/fun-ui`、桌宠。
- **状态所有权变化**：推荐为 `useRecommendations`/`useFolderRecommendation` 唯一 owner；折叠投影在 `useResourceLibraryRecommendations` 内，不复制 hits/loading。
- **行为保持**：推荐点击走统一身份与选链；operationId/retryTimer/disposed 门禁不退化；文件夹推荐仅在非文件夹窗口启用。
- **定向测试矩阵**：A5 spec（推荐状态机、DATABASE_BUSY/错误/重试、折叠投影、晚到结果、卸载清空、feedback dismiss/reduceTag/clear）。
- **门禁**：tsc 0；build；A5 定向全绿；全量基线；真实 Electron 右栏推荐渲染与折叠。
- **回滚边界**：移除推荐接入即回滚左栏/中央不受影响。
- **完成后的下一任务**：批次 A6。


### 批次 A6｜资源库资源组（混合包）模式：展开与真实成员水合
- **用户可见目标**：壳层支持图片+视频、游戏+视频等资源组展示与展开；单击只展开成员，播放/阅读/启动用明确按钮；显示成员可用性与跨卷部分离线。
- **前置依赖**：A5。
- **允许修改文件**：新增 `src/components/library-shell/ResourceLibraryGroupSection.vue`（复用 `useMediaGroups` + `MediaGroupCard` + `MediaGroupDetailPanel`）、修改 `ResourceLibraryWorkspace.vue`（groups 模式入口）、新增 A6 spec。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、Electron/IPC（媒体组 IPC 复用）、`src/fun-ui`、桌宠。
- **状态所有权变化**：资源组为 `useMediaGroups` 唯一 owner；`selectedGroup` 为壳层局部选择态（变更前 fetchGroup 刷新 + expectedVersion 提交）。
- **行为保持**：成员水合失败不可点、不构造假实例；单击不自动播放；合并/拆分/换主用事务不删真实文件。
- **定向测试矩阵**：A6 spec（groups 展开、成员水合 id/类型一致、失败占位、当前成员序号、最大成员缺省、合并/拆分/换主 expectedVersion、VERSION_CONFLICT）。
- **门禁**：tsc 0；build；A6 定向全绿；全量基线；真实 Electron 资源组展开 + 成员点击。
- **回滚边界**：隐藏 groups 模式即回滚；中央网格不受影响。
- **完成后的下一任务**：批次 A7。

### 批次 A7｜将十条资源类型路由与文件夹窗口迁移到新壳层并接入`“资源库”`入口
- **用户可见目标**：既有 `/games`、`/images` 等十条类型路由与 `/folder/:folderId` 文件夹窗口改用新壳层渲染；左侧全局导航出现`“资源库”`入口（可切换到各类型 + 全部资源）。
- **前置依赖**：A6。
- **允许修改文件**：修改 `src/router/index.ts`（`createResourceRoute` 的组件指向新壳层包装、保留 pageConfig 与 folder-window-scope）、修改 `src/components/ResourceView.vue`（改为渲染新壳层、保留 `:key=pageConfig.id`）、**针对性**修改 `src/App.vue`（导航`“资源库”`入口 + navGroups，仅导航/路由改动，**不与任何 GRV 结构性改动同批**）、修改 `src/pages/FolderWindowPage.vue`（改用新壳层并传 folderWindowScope）、新增 A7 迁移回归 spec。
- **禁止修改文件**：`GenericResourceView.vue`（本批不改其结构）、`DetailPanel.vue`、Electron/IPC/数据库模式、`src/fun-ui`、桌宠。
- **状态所有权变化**：十条类型页与文件夹窗口的渲染状态移交 `ResourceLibraryWorkspace` + 注入的 `pageConfig`/`folderWindowScope`；GRV 在新壳层稳定前保留但不再是生产入口。
- **行为保持**：十条路由身份、深链目标、`FolderWindowScope.pageId` 作用域、分类计数器、文件夹新窗口、收藏/打开/文件夹/StorageBinding/广播/失败提示、`:key=pageConfig.id` 重建语义，逐项与迁移前一致（A7 回归矩阵全绿）。
- **定向测试矩阵**：A7 spec（十条路由挂载、切路由重建、文件夹窗口作用域、深链消费、收藏广播投影、分类成员计数、读库次数不增、写 IPC 类型收窄、无 `as any`）。
- **门禁**：tsc 0；build；A7 定向全绿；全量基线；真实 Electron 同路由参数切换（不重载身份）+ 文件夹新窗口 + 双窗口广播。
- **回滚边界**：还原 `router/index.ts`、`components/ResourceView.vue`、`FolderWindowPage.vue`、App 导航到迁移前；新壳层组件保留但不接线。
- **完成后的下一任务**：批次 A8。


### 批次 A8｜资源库卡片与文件夹层级视觉基础映射、正确硬盘提示与`“管理器记录/真实文件”`删除分离
- **用户可见目标**：资源卡体现封面/类型/可用状态/收藏/一个明确主动作（不堆叠同级按钮）；文件夹与资源卡有明确层级差异；缺盘/错盘给出正确硬盘提示；删除入口明确区分`“删除管理器记录”`与`“删除真实文件”`两个独立确认流程；按 D 主题做结构 + 基础映射（不进入第24阶段三主题精修）。
- **前置依赖**：A7。
- **允许修改文件**：修改 `GridResourceCard.vue`/`ListResourceCard.vue`/`ResourceLibraryFolderTree.vue`/`ResourceLibraryContextContent.vue`（视觉基础映射 + 硬盘提示 + 删除语义文案/入口）；新增 `src/components/library-shell/AvailabilityHint.vue`、`DeleteModeConfirm.vue`（或复用既有 FolderDeleteConfirmDialog 语义）；新增 A8 spec（视觉语义断言 + 删除类型分离 + 硬盘提示文案）。
- **禁止修改文件**：`App.vue`、`GenericResourceView.vue`、Electron/IPC/数据库/主题包（本批只做 D 主题结构基础映射，不重构主题系统）、`src/fun-ui`、桌宠。
- **状态所有权变化**：可用性提示与删除模式为壳层局部/既有确认组件；真实删除仍走既有守卫链（本批不实现第26阶段双删除事务，只做入口与文案分离）。
- **行为保持**：打开/播放/阅读/启动、收藏、文件夹、StorageBinding、广播、失败提示不退化；内置查看 + 系统默认打开并存；缺盘不隐藏资源、不误报任意移动硬盘。
- **定向测试矩阵**：A8 spec（卡层级、唯一主动作、封面失败回退占位图、缺盘提示、删除两态分离、D 主题基础映射、四语言键树一致不写死）。
- **门禁**：tsc 0；build；A8 定向全绿；全量基线；真实 Electron 窄窗口无横向滚动 + 删除入口两态。
- **回滚边界**：还原视觉/文案改动；结构为 A7。
- **完成后的下一任务**：批次 A9。

### 批次 A9｜资源页整体 Electron 真实验收收口
- **用户可见目标**：在真实 Electron（临时数据根 + 临时资源目录）对资源页整体验收。
- **前置依赖**：A8，全部通过后。
- **允许修改文件**：新增验收脚本/证据（如 `scripts/round23-resource-accept.cjs`，沿用 ACCEPT-130/131 的 `finalize()` 失败传播、`REQUIRED_CHECKS_BY_PHASE`、self-test 独立临时目录、输出目录自建与证据 runId 注册、真实 CDP Tab 序号、程序化 focus 与真实 Tab 分开）；本报告；CURRENT-STATE 同步；如需修复的生产缺陷在`“例外条款”`下最小修补并记录。**不得新增生产功能、不得改数据库模式、不得触碰桌宠与 `src/fun-ui`。**
- **禁止修改文件**：`src/fun-ui`、桌宠冻结区、真实 SaveData、依赖、Git 保护。
- **必须覆盖的真实 Electron 检查**：文件夹树展开、同路由切换、文件夹新窗口、右栏开关、键盘可达（真实 Tab/Enter/Space/Escape）、800/1100/1440 无横向滚动、临时数据根清理（`grm-accept-*`/`grm-migrate-*` 终态 0）、真实数据库指纹前后不变、preload 键数核对、正文/路径均真实。
- **状态所有权变化**：无新状态；仅验收门禁文档化。
- **门禁**：tsc 0；全量测试；`npm run build`；`node --check`（`.cjs`）；`node scripts/check-ui-emoji.js`（ASCII/Unicode 转义避免触发门禁）；`git diff --check`；新增代码扫描 any/as any/@ts-ignore/@ts-nocheck = 0。
- **回滚边界**：验收脚本/证据可删除；生产修补需单独最小化并在报告中说明。
- **完成后的下一任务**：等待 Codex 整体验收；通过后进入 **第23阶段｜搜索与收藏（Round 23E）**，不得提前进入第24阶段或桌宠。

> **第一实施批次唯一推荐**：**批次 A1**。理由：它是纯新增、不改 GRV/App/路由既有行为、状态边界可独立验收、风险最低，且为后续所有批次提供`“可复用壳层 + 状态边界”`（MASTER-PLAN §4.2 的`“先建立可复用壳层与状态边界”`）。验收通过前不得开始 A2，更不得并行进入 A7/A8/A9。


---

## 6. 测试与验收设计

### 6.1 当前相关测试文件与覆盖

**文件夹树/文件夹链**
- `resource-folder-repository.spec.ts`、`resource-folder-tree-repository.spec.ts`、`resource-folder-tree-delete.spec.ts`、`folder-repository-phase9.spec.ts` → repository 层（CRUD/树/删除/封面）。
- `resource-folder-ipc.spec.ts`、`resource-folder-tree-ipc.spec.ts`、`folder-tag-sync.spec.ts` → IPC 通道 + tag 同步。
- `resource-folder-model.spec.ts`、`folder-metadata-whitelist.spec.ts`、`folder-cover-model.spec.ts`、`folder-cover-cache.spec.ts` → 类型/序列化/元数据白名单/封面。
- `folder-window-manager.spec.ts`、`folder-window-phase11.spec.ts`、`folder-window-tree-navigation.spec.ts`、`folder-window-scoped-view.spec.ts`、`folder-window-album-activity.spec.ts`、`round5b-fix5-folder-window-rec.spec.ts` → 文件夹窗口/作用域/活动/推荐。
- `folder-tree-ui.spec.ts`、`folder-tree-sync.spec.ts`、`folder-tree-i18n.spec.ts`、`folder-inline-expand.spec.ts`、`folder-sourceopid-precise.spec.ts`、`folder-create-import.spec.ts`、`round2b-grv-folder-menu.spec.ts`、`generic-resource-folder-guard.spec.ts`、`resource-folder-ui.spec.ts` → 树 UI/同步/i18n/内联展开/sourceOpId/导入/GRV 菜单/守卫。

**GRV / 状态域**
- `round22c6-resource-collection.spec.ts`（useResourceCollection）、`round22c8-detail-panel-state.spec.ts`（useDetailPanelState/右栏）、`round22c9-preview-request-boundary.spec.ts`（useResourceViewers）、`round22-resource-enrichment-lifecycle.spec.ts`（富集）、`resource-detail-entry.spec.ts`（详情入口）、`media-group-grv-integration.spec.ts` / `media-group-ui.spec.ts` / `media-group-ui-integration.spec.ts`（媒体组）、`recommendation-folder-collapse.spec.ts` / `recommendation-ui/folder-recommendations-integration.spec.ts`（推荐/折叠）、`round23-home-context-folder-group.spec.ts`（右栏文件夹/成员模式）。

### 6.2 证据等级说明
- **静态源码断言**（测试直接读源文件字符串，如 round22c8 断言 `grvSource` 含某个 import）：能防`“重新本地化”`回退，但**不能证明真实行为**——是本项目既有做法，保留但**不作为最终验收的充分证据**。
- **浅挂载（stub DetailPanel/MediaGroupDetailPanel/RecommendationSection）**：可测组件交互时序与状态门禁，但 stub 会掩盖真实右栏/推荐/成员的真实行为。
- **真实组件挂载 + 真实 composable**（如 `round22c8`、`round23-home-context-folder-group` 用真实 `useDetailPanelState`、真实 `useHomeContextFolder`、真实 preload 形状 mock）：证据等级更高。
- **真实 Electron（CDP 驱动真实渲染进程 + 真实 IPC → 真实 repository → 真实 SQLite）**：最高证据等级；是批次 A9 与各批次`“真实入口测试”`的最终标准。

### 6.3 每批至少一个真实生产入口测试
- A1：`/resource-library` 路由真实加载 + 网格/列表/分页/右栏。
- A2：真实文件夹树展开 + 面包屑 + 树搜索定位。
- A3：网格/列表切换 + 类型胶囊 + 窄窗无横向滚动。
- A4：右栏打开 + 所在文件夹/成员水合/点击。
- A5：右栏推荐折叠 + DATABASE_BUSY/晚到。
- A6：资源组展开 + 成员水合。
- A7：同路由参数切换 + 文件夹窗口 + 双窗口广播。
- A8：卡片层级/唯一主动作/删除两态/D 主题基础映射。
- A9：整体收口（见批次 A9 检查清单）。

### 6.4 本轮未执行项声明
本任务为**设计门禁**，未新增/修改任何生产或测试代码，因此**本轮未执行** `tsc`、`vitest`、`npm run build`、`node --check`、Electron smoke/验收。报告中所引用的既有测试数字（如分类定向 683、Round 23C 79/79 等）均来自既往报告，**非本轮执行**，不得引为本轮结果。本轮只执行了 §0 的 Git/数据库/子模块检查与代码阅读。后续每个实施批次必须在本轮实际执行并如实记录命令与结果，不得复制旧数字（ERR-007）。

---

## 7. 错误账本适用条目与本轮更新情况

### 7.1 本任务适用的历史错误（强制门禁）

- **ERR-001（验收脚本 fail-open）**：相关（批次 A9 必须用 `finalize()` 非零退出）。本轮为设计，无脚本，不适用但已在 A9 明确规避。
- **ERR-002（用解释或弱选择器替代真实交互证据）**：**适用。** 本设计把`“真实生产入口测试”`与`“真实 Electron 收口”`作为每个批次 + A9 的硬要求；明确禁止用 DOM 文本/原生语义推定/截图外观代替真实 CDP 点击/Tab/Enter/Space/Escape；选择器失败即验收失败。
- **ERR-003（self-test 覆盖正式证据）**：适用（A9 self-test 必须独立临时目录并核对正式证据哈希不变）。
- **ERR-004（输出目录和陈旧证据边界）**：适用（A9 自建输出目录 + runId 注册表 + 只接受本轮成功写入非空注册项）。
- **ERR-005（只有总数没有必需检查清单）**：适用（A9 维护 `REQUIRED_CHECKS_BY_PHASE` + 故障注入）。
- **ERR-006（程序化 focus 冒充 Tab 可达性）**：适用（真实 Tab 序列命中 + 程序化 focus 独立命名）。
- **ERR-007（报告复制旧测试数字或省略精确命令）**：**适用。** 本设计把`“本轮实际执行命令与最终摘要、不得复制旧数字、不得用 `<files>` 占位符”`列为每个批次报告红线；本设计本身也明确区分哪些数字是既往（非本轮）与哪些是本轮实际执行（§0 仅 Git/DB/子模块）。

### 7.2 本轮是否新增错误
**本轮无新增错误。** 本轮为只读审计 + 设计；自查未发现新的设计、证据、命令或报告错误；未发现需要追加到 `DEEPSEEK-ERROR-LEDGER.md` 的新条目。不制造虚假条目。

---

## 8. 事实、风险、建议 separation（三段式）

- **事实**：见 §1（页面/组件映射、状态所有权、文件夹链、能力差距、视觉响应式）与 §0（基线）。核心事实：十条类型页全部经 `components/ResourceView.vue` → `GenericResourceView.vue`；`/resource-view` 是遗留仪表盘；文件夹链自 repository→IPC→preload→composable→页面→广播完整；无 C 类硬阻断；网格无列表、无独立树列、主页面包屑未接、右栏缺`“所在文件夹/成员”`区、类型胶囊缺失；目标图是`“单一资源库 + 类型胶囊”`。
- **风险**：见 §2（R1 统一页架构冲突、R2 GRV 过大、R3 右栏模式重合、R4 异步门禁回退、R5 遗留仪表盘混淆、R6 树双轨、R7 性能/虚拟化）。
- **建议**：见 §3（K1 决策 + 9 批次路经 + 行为保持清单）。

---

## 9. 交付物与同步

- 新增设计报告：本文件（`deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md`）。
- 同步 `deepseek-tasks/CURRENT-STATE.md`：标记本设计已完成、等待 Codex 独立验收；下一唯一动作只能是 Codex 验收本设计；设计通过前不得实施第一批。
- `deepseek-tasks/MASTER-PLAN.md`：未修改（本轮未调整阶段结构）。
- `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md`：未追加（本轮无新增错误）。

---

## 10. 明确声明

1. 本轮**没有修改**任何生产代码、测试代码、数据库、`src/fun-ui`、桌宠冻结区、依赖或 Git 配置。
2. 本轮**没有** commit、push、publish、PR；没有 reset/checkout/restore/clean/stash；没有 npm install/ci/升级依赖。
3. 真实数据库、Backups、pet-data、origin 推送防护（pushurl=DISABLED、push.default=nothing）与 `src/fun-ui` 既有脏子模块均保持原样，本轮未触碰。
4. 本设计**不自行宣称通过**；Report 等待 Codex 独立验收，通过前仅允许进入批次 A1，且 A1 通过前不得进入 A2。
5. 本设计**未立即开始任何实施**。

（报告结束。等待 Codex 独立验收。）


