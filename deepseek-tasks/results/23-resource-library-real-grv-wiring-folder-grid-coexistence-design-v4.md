# 第23阶段｜公共表现组件逐阶段真实接线白名单与中央网格文件夹共存契约修订（v4）

- 任务类型：设计返工（只读）
- 日期：2026-08-29
- 设计编号：PLAN-106 修订 v4（对应 ACCEPT-134 不通过后的返工）
- 前序（保留为历史记录，本修订不再以其为实施依据）：PLAN-106 原始、ACCEPT-132、v2、ACCEPT-133、v3、ACCEPT-134。
- 结论状态：**不自行宣称修订已通过；等待 Codex 独立复验。通过前不得实施本设计任何阶段。**
- 本轮性质：只修订设计报告、CURRENT-STATE、MASTER-PLAN 状态说明和错误账本；**未修改任何生产代码、测试、依赖、IPC、数据库、主题或视觉资产。**
- 真实可信 HEAD：`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`

**真实取证（本轮命令与结果）**：
- `GenericResourceView.vue`：**5713 行（按行分隔符计数）**、**241621 bytes**。取值命令 `([regex]::Matches([IO.File]::ReadAllText('green-resources-manager/src/components/GenericResourceView.vue'), "\n")).Count` = **5713**；`(Get-Item ...).Length` = **241621**；文件使用 LF（`\r\n` 计数为 0）。注意：`Get-Content ... .Count` 返回 5412（因行结束时是否含尾随换行的计数口径不同）；**以 5713 行 / 241621 bytes 为准**（与 Codex 一致）。
- database.db SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`；主 Backups 670 / 65863680；pet-data.json 不存在。

---

## 0. 本轮先行报告（实际执行输出）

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
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design-codex-acceptance.md
?? deepseek-tasks/results/23-resource-page-folder-tree-current-state-audit-batched-refactor-design.md
```

### 0.2 git rev-parse HEAD / origin.pushurl / push.default
```08bd79981a0cc4573a27905d8f9bcf80e84fc4f1 / DISABLED / nothing```

### 0.3 git diff --stat（本轮改动前既有基线）
```deepseek-tasks/CURRENT-STATE.md         | 58 +
 deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md | 90 +
 deepseek-tasks/MASTER-PLAN.md           |  2 +
 green-resources-manager/src/fun-ui      |  0
 4 files changed, 147 insertions(+), 3 deletions(-)```
（CURRENT-STATE / ERROR-LEDGER / MASTER-PLAN 的既有改动为 ACCEPT-132/133/134 评审登记与方向同步；本轮将新增本 v4 报告并同步上述文档及账本。）

### 0.4 实际修改文件（本轮，须与 git status/diff 一致）
| 文件 | 操作 |
|---|---|
| `deepseek-tasks/results/23-resource-library-real-grv-wiring-folder-grid-coexistence-design-v4.md` | 新增（本 v4 报告） |
| `deepseek-tasks/CURRENT-STATE.md` | 增量更新（登记 v4 修订完成、等待 Codex 复验） |
| `deepseek-tasks/MASTER-PLAN.md` | 增量更新（无新增阶段结构变化；仅在既有“实施方式说明”基础上补充“公共组件逐阶段由 GRV 真实接线”与“5 阶段压缩”记录） |
| `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` | 保留 ERR-001～016；本轮若未发现新错误则不追加入口（见 §8.4）；如发现则追加。 |
| （既有 `src/fun-ui`） | 用户既有脏子模块，未触碰。 |

---

## 1. 保留并确认的唯一决策（ACCEPT-134 已认可，本轮不回退）

1. **GRV 是十类类型路由与文件夹窗口（FolderWindowPage）的生产协调器**；Round 23D 不切换这十一类入口的路由宿主，不退役 GRV。
2. **跨路由搜索、排序、页码和类型专用筛选按组件实例重建语义重置**（`:key=pageConfig.id`），不新增全局筛选 store 或 URL query 状态。
3. **/resource-library 使用独立聚合浏览协调器**（十个受信 pageId 的 `sqliteGetPageData` 聚合），只与 GRV 共享表现契约，不冒充 GRV 全部生产能力。
4. 完整审计并复用既有 library-shell（不做平行 Workspace/Grid/List/Package 壳）；canonical resourceType + resourceId 身份；单行/单页失败隔离、generation/dispose/子 token；全部范围文件夹树用只读类型根投影；当前只有分页切片不声称虚拟化；正确硬盘提示复用 ResourceAvailabilityService/StorageBinding/真实 driveHint；第23阶段不新增删除真实文件入口；最终 Electron 阶段只验收；小阶段用完整中文行为标题。
5. 新增原则（本轮）：**公共表现组件必须由 GRV 真实逐阶段接线消费；每个需要 GRV 接线的阶段必须把 `GenericResourceView.vue` 列入允许文件，并精确限定“模板区 / props / events / slots / 无状态 computed adapter 接线”，同时列出禁止移动的状态与 composable 实例。** 禁止再用“GRV 结构不改 / 禁止 GRV”掩盖接线文件缺失（ERR-014）。
6. **不允许**：公共组件内重新实例化已有 composable（useResourceCollection / useMediaGroups / useRecommendations / useDetailPanelState / useWorkspacePanels / useFolderTree 等）、复制 listener、复制对话框状态、私存第二套错误状态（ERR-015/016）。

---

## 2. 第一阶段唯一资源/文件夹共存方案（定稿，不再保留候选）

### 2.1 真实现状（核对源码后的结论）
GRV 的网格模式用一个 FunGrid（mode=auto-fill）同时承载：① MediaCard（paginatedItems）；② ExpandableResourceFolderCard（folders）；③ 递归 FolderTreeChildren（在 folderTree.isExpanded(folder.id) 时）；④ 顶层与递归 RecommendationSection（activeRecommendationFolderId 命中时）。该 FunGrid 位于 .resource-content 拖拽容器内（GRV 持有 drop/dragover/dragenter/dragleave + isDragOver）。缩放/宽度用 scale / displayLayoutBaseWidth / displayLayoutMinWidth / displayLayoutMaxWidth，间距 gap=20px，内边距 padding=10px 20px，single-column-on-mobile=true，custom-style=customLayoutStyle，并且渲染时带 is-dragging 类。

### 2.2 采用方案（唯一）
**小范围扩展现有 ResourceCollectionGrid.vue，为它在唯一 .resource-collection__items 容器内新增一个明确命名的 supplemental 槽；GRV 通过 item 槽原样渲染资源 MediaCard，通过 supplemental 槽原样投影现有文件夹组（卡片 + 递归子 + 推荐）。资源先于文件夹，保持当前 DOM 顺序；不在 FunGrid 中再嵌套 ResourceCollectionGrid；不拆成两个彼此独立的资源网格和文件夹网格。**

### 2.3 允许的扩展点（ResourceCollectionGrid.vue）
1. 新增可选 prop gridTemplateColumns?: string（缺省保持现有 repeat(auto-fill, minmax(min(100%, 11.5rem), 1fr))）；用于让适配层传入与现有 FunGrid 等价的动态列（由 scale/baseWidth/min/max 计算）。
2. 新增可选 prop rowGap / columnGap / padding（映照现有 gap=20px / padding=10px 20px）。
3. 新增可选 prop hasSupplementalItems?: boolean（与资源是否为空一起，供空态判定；第一阶段 GRV 实际用其控制是否渲染集合并决定空态，见 §2.6）。
4. 新增 supplemental 槽，置于 .resource-collection__items 内 item v-for 之后；槽内容由调用方（GRV）原样传入，直接作为集合布局容器（CSS grid）的子项，不额外包裹 .resource-collection__item。

### 2.4 ResourceLibraryCollection 契约（新增适配组件，GRV 立即消费）
- props：items（=GRV paginatedItems）、itemKey（=资源规范 id）、viewMode（本阶段固定 'grid'）、hasSupplementalItems（=文件夹区是否可见）、scale/baseWidth/minWidth/maxWidth/gap/padding（=现有 FunGrid 布局参数）。
- 由这些布局参数计算 gridTemplateColumns（复现 FunGrid auto-fill 的等效列宽），并把 gridTemplateColumns/gap/padding 传给 ResourceCollectionGrid。
- slots：item（GRV 传入，渲染现有 MediaCard 且 key=item.id?.value||item.id）、supplemental（GRV 传入，原样渲染文件夹组）。
- events：retry（本阶段不接线，见 §3）。
- 组件自身不保存任何集合/选择/文件夹/推荐/对话框状态；不调用任何 composable；只做“接收 props → 计算布局 → 转发 slots/events”的无状态适配。


### 2.5 GRV 模板接线（本阶段唯一改动点）
把网格分支的 FunGrid（v-if=viewMode==='grid' 且 paginatedItems.length>0 或 folders.length>0）替换为 ResourceLibraryCollection，item 槽原样传 MediaCard，supplemental 槽原样传现有文件夹组；groups 分支 FunGrid 保持不变（属阶段三之后能力）。

**替换后示意**（首段：声明；第二段：item 槽 = 现有 MediaCard 原样；第三段：supplemental 槽 = 现有文件夹组原样投影；第四段 = 现 groups FunGrid 与空态 div 保持）：

```
<ResourceLibraryCollection
  v-if="viewMode === 'grid' && (paginatedItems.length > 0 || folders.length > 0)"
  :items="paginatedItems" :item-key="resourceItemKey" :view-mode="'grid'"
  :has-supplemental-items="hasVisibleFolders"
  :scale="scale" :base-width="displayLayoutBaseWidth" :min-width="displayLayoutMinWidth"
  :max-width="displayLayoutMaxWidth" :gap="20" :padding="'10px 20px'">
  <template #item="{ item }">
    <MediaCard
      :key="item.id?.value || item.id" :item="item"
      :type="(resourceType || 'game').toLowerCase()"
      :is-electron-environment="isElectronEnvironment" :file-exists="getFileExists(item)"
      :scale="scale" :is-running="isResourceRunning(item)"
      :is-multi-select-mode="isMultiSelectMode" :is-selected="isItemSelected(item)"
      :tags-clickable="true"
      @click="() => (this as any).showDetail(item)"
      @contextmenu.prevent="handleContextMenu($event, item)"
      @action="handleResourceAction"
      @toggle-select="() => toggleSelectItem(item)"
      @tag-click="handleTagClick" />
  </template>
  <template #supplemental>
    <!-- 原样投影现有文件夹组：卡片 + 递归子 + 推荐，全部事件仍由 GRV 处理 -->
    <template v-if="!favoritesFilterActive">
      <template v-for="folder in folders" :key="'folder-group-' + folder.id">
        <ExpandableResourceFolderCard :folder="folder" :child-count="folderChildCounts[folder.id] || 0"
          :scale="scale" :is-expanded="expandedFolderId === folder.id"
          @click="handleFolderClick(folder)" @contextmenu="handleFolderCardContextMenu" />
        <FolderTreeChildren v-if="folderTree.isExpanded(folder.id)" :page-id="currentPageId"
          :parent-folder-id="folder.id" :expanded-ids="folderTree.expandedIds.value"
          :node-states="folderTree.nodeStates" :children-cache="folderTree.childrenCache.value"
          @toggle="(fid) => handleFolderRecToggle(fid)" @resource-click="(r) => handleResourceAction(r)">
          <template #resource-card="{ resource }"><MediaCard :item="resource" ... /></template>
          <template #recommendation="{ folderId: nestedFid }">
            <RecommendationSection v-if="!isFolderWindow && activeRecommendationFolderId === nestedFid
              && folderRecommendations && folderRecommendations.state" :hits="folderRecommendations.state.hits"
              :loading="folderRecommendations.state.loading" :disabled="folderRecommendations.state.disabled"
              :error="folderRecommendations.state.error" :error-code="folderRecommendations.state.errorCode" :limit="4"
              :feedback-enabled="true" @refresh="folderRecommendations.refresh()"
              @dismiss="setFeedbackSource('folder'); handleRecDismiss($event)"
              @reduce-tag="setFeedbackSource('folder'); handleRecReduceTag($event)"
              @clear-feedback="setFeedbackSource('folder'); handleRecClearFeedback()" />
          </template>
        </FolderTreeChildren>
        <RecommendationSection v-if="!isFolderWindow && activeRecommendationFolderId === folder.id
          && folderRecommendations && folderRecommendations.state" :hits="folderRecommendations.state.hits" ... />
      </template>
    </template>
  </template>
</ResourceLibraryCollection>
<!-- 现 groups FunGrid 与空态 div 保持原样 -->
```

- 不在 FunGrid 中嵌套 ResourceCollectionGrid：本阶段以 ResourceLibraryCollection 替换该网格 FunGrid；groups 分支 FunGrid 保持不变（属阶段三之后能力）。
- .resource-content 拖拽容器仍由 GRV 持有：替换仅发生在容器内部的网格；drop/dragover/enter/leave 与 is-dragging 类名不变。
- 空态判定留在 GRV：v-else-if=viewMode==='grid' 的 empty-grid 与 groups 空态保留；当 paginatedItems.length===0 且 folders.length===0 且未过滤隐藏文件夹时由 GRV 显示空态；仅看收藏隐藏文件夹后，空态按当前可见 paginatedItems 重新判定（§2.6）。

### 2.6 空态与过滤判定契约
- 有资源或无资源但有文件夹：渲染 ResourceLibraryCollection；不显示集合内建空态（v-if 条件为真，集合始终有内容）。
- 有资源且仅看收藏隐藏文件夹：只渲染资源 item 槽，supplemental 槽内容为空（hasSupplementalItems 为 false）。
- 两者皆空：v-if 为假，呈现 GRV 的 empty-grid（空态文本），不渲染集合。
- 因此第一阶段不把 ResourceCollectionGrid 的内建空态/loading/error 槽用于生产（见 §3），避免与 BaseView/GRV 现空态重复。
- 新增计算属性（无状态，仅只读派生）：resourceItemKey（(item)=>item.id?.value||item.id）与 hasVisibleFolders（!favoritesFilterActive && folders.length>0）；不新增其余状态。

### 2.7 等价 DOM / 行为测试（第一阶段）
1. 资源加文件夹同时存在：断言 DOM 中 MediaCard 与文件夹卡并存，资源节点先于文件夹节点（同级顺序）。
2. 只有文件夹：断言文件夹卡渲染、无资源卡、无空态文本。
3. 只有资源：断言资源卡渲染、无文件夹卡。
4. 二者均为空：断言集合不渲染，GRV 空态文本出现。
5. 文件夹递归展开：父文件夹展开后其子 FolderTreeChildren 与子资源/子文件夹出现，层级缩进保留，推荐区命中时出现。
6. 文件夹推荐：activeRecommendationFolderId 命中时，顶层与递归 RecommendationSection 渲染且用户反馈事件（dismiss/reduceTag/clear）仍由 GRV 处理。
7. 收藏过滤隐藏文件夹：favoritesFilterActive 为真时，supplemental 槽内容为空，资源卡仍在，空态按可见资源判定。
8. scale 与窄窗布局：改 scale 后 gridTemplateColumns 与现有 FunGrid 等价；800/1100 无横向滚动。
9. 拖拽容器和事件保持：is-dragging 类与 drop/dragover/enter/leave 事件映射不变。
10. key 与现有身份一致：资源卡 key 仍为规范 id；文件夹组 key 为 folder-group + folder.id。
11. 无类型逃逸（any/as any）、无复制第二套 listener/composable。


---

## 3. 第一阶段当前真实状态来源表（不虚构 error/retry）

### 3.1 useResourceCollection 当前真实公开接口（核对源码）
仅公开：`isLoadingData`、`hasLoadedData`、`loadData`、`loadScoped`、`dispose`。**没有 error ref**；GRV 加载失败会经 this.$nextTick / 受控记录后重新抛出，也不存在可直接传给集合层的持久集合加载 error 状态。BaseView 的空态（fun-empty-state）与 GRV 的 empty-grid 是现有的空态表现。

### 3.2 第一阶段唯一决策
- **不新增集合 error 状态所有者。**
- **不向 ResourceLibraryCollection 传递没有生产来源的 error / errorDescription。**
- **不实现 retry 按钮。**
- **只接入当前真实存在的 ready / 内容表现**（资源 card + 文件夹组）。
- **loading / empty 行为先保持现有 BaseView / GRV 所有权**：只有能从当前真实状态无歧义派生且不会重复渲染时才允许作为只读 props 接入（本阶段仅接入内容表现，不接入 loading/empty/error）。
- **error / retry 若未来需要，必须另立“资源集合加载错误状态与重试契约”设计任务**，定义唯一所有者、normal/scoped 差异、失败保留、generation/dispose 与真实测试；表现组件不得私存第二套错误状态。
- ResourceLibraryCollection 声明 `retry` event 仅为“预留”，本阶段 GRV 不监听、不传 error props（该 event 在集合错误状态契约设计前不接线）。

### 3.3 第一阶段接线的真实状态来源表
| 传给 ResourceLibraryCollection / ResourceCollectionGrid | 真实来源（GRV/既有 owner） | 是否允许本阶段接入 |
|---|---|---|
| `items` | `paginatedItems`（GRV 经 useResourceCollection/useResourceFilter/usePagination） | 允许（内容表现） |
| `itemKey` | 资源规范 id（GRV 派生 resourceItemKey computed） | 允许（只读派生） |
| `hasSupplementalItems` | `hasVisibleFolders`（GRV 派生，!favoritesFilterActive && folders.length>0） | 允许（只读派生） |
| `scale/baseWidth/minWidth/maxWidth/gap/padding` | GRV 现有 displayLayout*/scale + 固定 gap/padding | 允许（布局 props） |
| `state`（loading/empty/error） | useResourceCollection 无 error；loading/empty 现有 BaseView/GRV 表现 | **本阶段不接入**（避免与现空态重复；留待错误状态契约） |
| `retry` event | 无生产来源 | 本阶段不接线（预留） |
| `isLoadingData`/`hasLoadedData` | useResourceCollection（真实存在） | 本阶段可不接入（如需，仅作只读且不重复渲染的派生；第一步不接入） |

### 3.4 阶段一标题收窄
> **阶段一（第一实施段）＝ 资源页中央资源集合与文件夹同网格共存表现接入（仅复用/扩展既有壳层，不迁移状态，不接入 error/retry）**。用户可见目标仅限：网格内容由既有壳层承担表现，资源仍先于文件夹、顺序与缩放/拖拽/空态与外层行为不回归；**不得声称已迁移完整 loading/empty/error/retry**（留在 BaseView/GRV，见 §3）。


---

## 4. 各能力逐阶段 GRV 精确接线表（“允许 GRV 接线”而非“禁止 GRV”）

> 每条接线都只允许“模板区 / props / events / slots / 无状态 computed adapter”接线；**禁止**迁移状态所有权、在新组件内重新实例化既有 composable、复制 listener、复制对话框状态、私存第二套错误/筛选/选择状态。若某阶段确实需要 GRV 接线，就把 `GenericResourceView.vue` 列入允许文件；若确实不改 GRV，则证明新组件如何从当前生产入口经 props/events/slots 取得全部输入。

**通用允许改动（各接线阶段共同确认）**：允许在 `GenericResourceView.vue` 的模板槽（AdaptiveWorkspaceShell 的 `#left/#main/#right`）内插入公共表现组件，并把现有状态通过 `:prop` 传入、把现有回调通过 `@event` 接回，以及新增“无状态 computed adapter”（只读派生，如 `resourceItemKey/hasVisibleFolders`）。**通用禁止**：移动 `items/filteredItems/paginatedItems/selection/viewMode/expandedFolderId/folderTree.expandedIds/activeRecommendationFolderId/selectedGroup/show*Dialog` 等，禁止在新组件内调用 `useResourceCollection/useMediaGroups/useRecommendations/useDetailPanelState/useWorkspacePanels/useFolderTree/useResourceFolders`。

### 4.1 列表模式（压缩后阶段一内完成）
1. **当前真实生产入口**：GRV 工具栏 `toggleViewMode`；GRV 模板 `viewMode==='grid'` 与 `viewMode==='groups'` 分支；`viewMode` 为 GRV 局部 ref。
2. **当前状态/composable 唯一所有者**：`viewMode`（GRV）；选择/分页/搜索/排序（useDetailPanelState / usePagination / useResourceFilter，GRV 内 refs）。
3. **允许修改 GRV 的精确区域**：模板 `#main` 内网格分支旁；“视图控制”由工具栏现有 `layout` 控件保留；GRV 把真实 `viewMode` 作为 `:view-mode` 传给 `ResourceLibraryCollection`（替换固定 grid），并在模板内同时保留 grid/list 两套 item 渲染分支（list 用 `ResourceListView`）。
4. **传给表现组件的 props**：`viewMode`（真实 GRV ref）、`items/`itemKey/`hasSupplementalItems`、`布局props`（同 §2.4）。
5. **表现组件发出的 events**：`select`（list 行选中 → GRV `showDetail`）、`toggle-select`（→ `toggleSelectItem`）、`action`（→ `handleResourceAction`）、`contextmenu`（→ `handleContextMenu`）、`tag-click`（→ `handleTagClick`）。
6. **GRV 复用的现有回调**：`showDetail/toggleSelectItem/handleResourceAction/handleContextMenu/handleTagClick/toggleMultiSelectMode`。
7. **明确禁止移动或重新实例化**：`viewMode`、分页、搜索、排序、选择、文件夹、对话框状态；禁止在 `ResourceListView` 或 `ResourceLibraryCollection` 内调用任何 composable。
8. **是否允许新增 computed adapter**：允许（如 `resourceItemKey`）；不允许新增状态。
9. **是否新增 listener/订阅/disposer**：不新增；列表/网格切换只复用 GRV 现有事件与状态。
10. **真实入口测试**：真实网格→列表切换保留所选/分页/搜索/排序（同页）；关键身份一致。
11. **回滚边界**：删列表渲染分支与 viewMode 传入；保留网格（阶段一）。

### 4.2 专用文件夹树 / 面包屑 / 树搜索（压缩后阶段一内完成）
1. **当前真实生产入口**：GRV `AdaptiveWorkspaceShell` 的 `#left` 槽当前渲染 `FilterSidebar`；当前无专用文件夹树列；面包屑仅 `FolderWindowPage` 使用；树搜索 `useFolderTree.doSearch` 未接线。
2. **当前状态/composable 唯一所有者**：`useFolderTree`（expandedIds/childrenCache/nodeStates/搜索/广播）；`useResourceFolders`（folders）；GRV（`filterStates`/FilterSidebar）。
3. **允许修改 GRV 的精确区域**：`#left` 槽——“文件夹树与 FilterSidebar 的共存/切换结构”：在 `#left` 内并列（或可折叠）渲染 `FilterSidebar` 与 `ResourceLibraryFolderTree`（新增窄树列组件），或按范围用 `activeRange` 切换；GRV 把 `folderTree.expandedIds/value`、`folderTree.nodeStates`、`folderTree.childrenCache/value` 与 `doSearch/exitSearch/onSearchHitClick/locateFolder` 作为 props/events 传给树组件。
4. **传给表现组件的 props**：`expandedIds/nodeStates/childrenCache`（来自 `folderTree`）；`folders`（来自 `useResourceFolders`）；`searchQuery/searchResults/searchLoading`（来自 `folderTree`）；`currentPageId`。
5. **表现组件发出的 events**：`toggle`（→ `handleFolderRecToggle`）、`navigate`（面包屑 → GRV 路由/展开）、`search`（→ `folderTree.doSearch`）、`open-window`（→ 既有 openFolderWindow 动作）、`contextmenu`（→ 文件夹菜单）。
6. **GRV 复用的现有回调**：`handleFolderRecToggle/folderTree.doSearch/folderTree.exitSearch/folderTree.onSearchHitClick/folderTree.locateFolder`；`FolderTreeChildren` 保持为内联展开组件（在网格 supplemental 槽使用），不在窄树列中直接当纯树节点。
7. **明确禁止移动或重新实例化**：`useFolderTree/useResourceFolders` 实例、`expandedFolderId` 与 `folderTree.expandedIds` 两套展开态的既有语义（窄树列与网格内联可并存但收敛到 `folderTree.expandedIds`）。
8. **是否允许新增 computed adapter**：允许（如 `folders` 只读投影与 `tree` 引用）；不允许新增第二套 tree/展开/搜索状态。
9. **是否新增 listener/订阅/disposer**：不新增；树搜索与广播复用 `useFolderTree` 既有订阅与 `setupFoldersChangedListener`。
10. **真实入口测试**：真实 Electron 窄树列展开/折叠、面包屑导航、树搜索命中定位、缺盘标注、广播 seq、卸载 dispose。
11. **回滚边界**：移除窄树列与 `#left` 共存接线；FilterSidebar 恢复原状。


### 4.3 ResourceContextPanel 生产接入与右栏内容（压缩后阶段三内完成）
1. **当前真实生产入口**：GRV `AdaptiveWorkspaceShell` 的 `#right` 槽当前直接渲染 `DetailPanel`（含 `selectedItem`、`detailPanelType`、`onUpdateResource/handleToggleFavorite`、`close/showDetailDialog` 等）与 `grv-right-panel-empty`。
2. **当前状态/composable 唯一所有者**：`useDetailPanelState`（`selectedItem/showDetailDialog`）+ `useWorkspacePanels`（`workspaceRightOpen`）。
3. **允许修改 GRV 的精确区域**：`#right` 槽——把 `DetailPanel` 改为由 `ResourceContextPanel`（右栏壳）承载的右栏内容组件 `ResourceLibraryContextContent`，并将 `selectedItem`、`detailPanelType`、`onUpdateResource/handleToggleFavorite/close` 与收藏广播/文件夹/成员资源经 props/events 注入。
4. **传给表现组件的 props**：`selectedItem`（useDetailPanelState）、`detailPanelType`（GRV 派生）、`isRunning`（GRV `isResourceRunning`）、`visible`/`rightOpen`（useWorkspacePanels）。
5. **表现组件发出的 events**：`close`（→ GRV `onRightPanelToggle`/closeDetail）、`action`（→ GRV `handleDetailAction`）、`tag-click`（→ `handleTagClick`）、`group-member-select` / `folder-open`（→ GRV 统一选链/文件夹入口）。
6. **GRV 复用的现有回调**：`closeDetail/handleDetailAction/handleTagClick/onRightPanelToggle/handleToggleFavorite/updateResource`。
7. **明确禁止移动或重新实例化**：`useDetailPanelState/useWorkspacePanels` 实例、`selectedItem/showDetailDialog/workspaceRightOpen`；禁止在 `ResourceLibraryContextContent` 内重新实例化使用这些 composable。
8. **是否允许新增 computed adapter**：允许（如 `detailPanelType` 只读派生）；不允许新增第二套选择/右栏开关。
9. **是否新增 listener/订阅/disposer**：不新增；收藏广播仍由与 GRV 共用的 `favoriteService.onFavoriteChanged`（GRV 已订阅）；若右栏内容需要文件夹/成员，复用 GRV 既有（或首页同款）useHomeContextFolder/useHomeContextGroup 语义，不新增未清理 listener。
10. **真实入口测试**：真实点击资源 → 右栏打开（`ResourceContextPanel`）+ 路径/成员点击；右栏开关/ESC。
11. **回滚边界**：还原 `#right` 为 `DetailPanel`；右栏壳与内容组件可删。

### 4.4 相似推荐与反馈（压缩后阶段三内完成）
1. **当前真实生产入口**：GRV 中 `detailRecommendations = useRecommendations(...)` 与 `folderRecommendations = useRecommendations(...)` 已在 GRV 实例化，并拥有反馈归属（`setFeedbackSource('detail'|'folder')` + `handleRecDismiss/handleRecReduceTag/handleRecClearFeedback`）；模板 `RecommendationSection` 位于 `DetailPanel` #extra` 与文件夹 supplemental 区。
2. **当前状态/composable 唯一所有者**：`useRecommendations`（`detailRecommendations`/`folderRecommendations`）+ `recommendationFeedbackOwner`（单例）。
3. **允许修改 GRV 的精确区域**：`#right`（右栏内容）与 supplemental 文件夹推荐区——把现有 `RecommendationSection` 作为 `ResourceLibraryContextContent` 与文件夹组的子内容，props 仍来自 `detailRecommendations.state`/`folderRecommendations.state`，事件仍接 GRV 的反馈回调。
4. **传给表现组件的 props**：`detailRecommendations.state.hits/loading/disabled/error/errorCode`、`folderRecommendations.state.*`、`limit`、`feedbackEnabled`。
5. **表现组件发出的 events**：`refresh`（→ `detailRecommendations.refresh()`/`folderRecommendations.refresh()`）、`dismiss`（→ `setFeedbackSource(...); handleRecDismiss`）、`reduce-tag`、`clear-feedback`。
6. **GRV 复用的现有回调**：`detailRecommendations.refresh/folderRecommendations.refresh`、`setFeedbackSource/handleRecDismiss/handleRecReduceTag/handleRecClearFeedback`。
7. **明确禁止移动或重新实例化**：`useRecommendations` 实例与 `detailRecommendations/folderRecommendations`；禁止在 `ResourceLibraryContextContent` 或任何新组件内再次调用 `useRecommendations` 或复制其 state。
8. **是否允许新增 computed adapter**：允许（只读引用 `detailRecommendations.state`）；不允许新增 hits/loading。
9. **是否新增 listener/订阅/disposer**：不新增；推荐监听（`recommendations-toggled`）与 retryTimer/disposed 仍由 GRV 的两个 useRecommendations 实例持有。
10. **真实入口测试**：真实右栏推荐渲染与折叠；DATABASE_BUSY/晚到/重试；feedback dismiss/reduceTag/clear。
11. **回滚边界**：移除右栏/文件夹推荐接入；推荐状态仍可用。


### 4.5 资源组（混合包）模式与 ResourcePackageCardShell 适配（压缩后阶段三内完成）
1. **当前真实生产入口**：GRV 模板 `viewMode==='groups'` 分支的 `FunGrid` 渲染 `MediaGroupCard`（`mg.groups.value`）+ ungrouped `MediaCard`；`mg = useMediaGroups()` 在 GRV；`selectedGroup`/`showGroupDetailPanel` 与 `GroupCreate/GroupMerge/GroupSplit` 对话框、`MediaGroupDetailPanel` 均在 GRV。
2. **当前状态/composable 唯一所有者**：`useMediaGroups`（`mg.groups/ungrouped`、订阅、opId 门禁、回声抑制）；GRV（`selectedGroup/showGroupDetailPanel/对话框`）。
3. **允许修改 GRV 的精确区域**：`#main` groups 分支——用 `ResourceLibraryGroupSection` 承载，`mg` 的 groups/ungrouped/`loadMoreUngrouped` 作为 props/events 注入；`MediaGroupDetailPanel` 与对话框仍由 GRV 持有。
4. **传给表现组件的 props**：`groups`（`mg.groups.value`）、`ungrouped`（`mg.ungrouped.value`）、`ungroupedHasMore/ungroupedLoading/loadError`（`mg`）、`selectedGroup`；`ResourcePackageCardShell` 作为每组展开壳（cover/summary/actions/details 槽）。
5. **表现组件发出的 events**：`select-group`（→ GRV `selectedGroup=...; showGroupDetailPanel=true`）、`group-contextmenu`（→ `handleGroupContextMenu`）、`load-more`（→ `mg.loadMoreUngrouped(currentPageId)`）、`expand-toggle`（→ GRV 资源组展开态，不隐式播放）。
6. **GRV 复用的现有回调**：`handleGroupContextMenu/showGroupDetailPanel/handleGroupAddMember/handleGroupRemoveMember/handleGroupChangeMain/handleGroupMerge/handleGroupSplit/handleGroupDissolve`；`mg` 各方法。
7. **明确禁止移动或重新实例化**：`useMediaGroups` 实例、`mg`、`selectedGroup`、资源组对话框；禁止在 `ResourceLibraryGroupSection` 内再次调用 `useMediaGroups`。
8. **是否允许新增 computed adapter**：允许（如 `mgUngroupedItems` 只读派生）；不允许新增资源组选择/事务状态。
9. **是否新增 listener/订阅/disposer**：不新增；`useMediaGroups` 既有订阅与自动退订保持。
10. **真实入口测试**：真实资源组展开 + 成员点击；合并/拆分/换主 expectedVersion + VERSION_CONFLICT。
11. **回滚边界**：隐藏 groups 模式；中央网格与对话框不受影响。

### 4.6 资源动作与右键菜单适配（压缩后阶段三内完成）
1. **当前真实生产入口**：GRV 资源/文件夹右键菜单（`handleContextMenu/handleFolderCardContextMenu`）、`executeGuardedResourceAction`/`ResourceActionHandlers`（打开/播放/阅读/启动/默认程序）、`useResourceCRUD`（新增/编辑/删除）、`useResourceFolderActions`、`PathUpdateDialog/ScraperUpdateDialog/BookmarkImportDialog`、拖拽导入（`useDragAndDrop`）。
2. **当前状态/composable 唯一所有者**：上述服务与对话框全部在 GRV/既有 composable；对话框开关与回调在 GRV。
3. **允许修改 GRV 的精确区域**：`ResourceLibraryCollection`/`ResourceLibraryFolderTree` 的 item/树右键与动作事件——用 `useResourceLibraryActions`（接线薄层，接收 GRV 回调引用）把这些事件接回既有服务；对话框开关/回调仍留在 GRV。
4. **传给表现组件的 props**：菜单项（来自 GRV `contextMenuItems`（派生））；动作上下文（item/资源身份）。
5. **表现组件发出的 events**：`contextmenu`（→ `handleContextMenu/handleFolderCardContextMenu`）、`action`（→ `executeGuardedResourceAction`）、`open`/`play`/`read`/`launch`、`edit-delete`→`useResourceCRUD`、`folder-move/assign`→`useResourceFolderActions`。
6. **GRV 复用的现有回调**：G RV 的 `handleResourceAction/handleContextMenu/handleFolderAlertAction/handleDetailAction/handleDeleteConfirm/handleFolderConfirm/handleMoveResource/handleUnassignResource`。
7. **明确禁止移动或重新实例化**：`useResourceCRUD/useResourceFolderActions/useDragAndDrop` 实例、各对话框开关；`useResourceLibraryActions` 必须是薄层，不得成为第二套动作所有者。
8. **是否允许新增 computed adapter**：允许（如 `contextMenuItems/`菜单派生）；不允许新增动作状态。
9. **是否新增 listener/订阅/disposer**：不新增；资源动作仍走既有守卫与 StorageBinding/resolvedPath。
10. **真实入口测试**：真实打开/播放/阅读/启动 + 新增/编辑/删除 + 拖拽导入 + 右键菜单 + 危险动作确认。
11. **回滚边界**：移除动作接线薄层；GRV 原动作仍可用。

### 4.7 可用性与正确硬盘提示（压缩后阶段三内完成）
1. **当前真实生产入口**：右栏选中资源后的可用性；`ResourceAvailabilityService` + `StorageBinding/resolvedPath` + `HomeAvailabilityBadge/HomeResourceContextContent`（首页已有 availability generation/request id/driveHint/重探测）。
2. **当前状态/composable 唯一所有者**：`ResourceAvailabilityService`/StorageBinding（权威）；`useDetailPanelState`（当前选择身份）。GRV 现有仅 `getFileExists`（卡片）与 `fileExists`。
3. **允许修改 GRV 的精确区域**：右栏内容 `ResourceLibraryContextContent` 内 — 仅当右栏有选中资源时，把规范身份（`resourceType + resourceId`）作为输入，按权威链探测或消费既有权威 availability；不逐卡探测。
4. **传给表现组件的 props**：`resourceType/resourceId`（当前选择规范身份）；可选：权威 resolve/availability 查询结果（服务返回）；`driveHint` 来自真实 resolve 结果。
5. **表现组件发出的 events**：`retry-availability`（→ 权威链重探测）；`fix-path`（→ 既有路径修复入口）。
6. **GRV 复用的现有回调**：`PathUpdateDialog` 入口、StorageBinding/resolvedPath 守卫、可用性重探测（复用首页/`ResourceAvailabilityService` 逻辑）。
7. **明确禁止移动或重新实例化**：`ResourceAvailabilityService`/StorageBinding` 实例；禁止从路径盘符猜测 driveHint；禁止把晚到/卸载结果写入当前选择。
8. **是否允许新增 computed adapter**：允许（规范化身份 + 权威 availability 只读投影）；不允许新增探测状态。
9. **是否新增 listener/订阅/disposer**：不新增；若复用首页 availability 逻辑，必须与既有一致（generation/request id/disposed）；不新增未清理 IPC 订阅。
10. **真实入口测试**：真实 Electron 选中资源显示正确硬盘提示 + driveHint 来自真实 resolve；缺盘不隐藏资源；晚到/卸载不写入。
11. **回滚边界**：移除 AvailabilityHint 接线；卡片保持既有 fileExists 提示。


---

## 5. 修订后的完整语义阶段列表（14 阶段压缩为 5 个语义完整阶段）

> 方向已由 ACCEPT-134 认可并保留：GRV 为十类类型路由与文件夹窗口的生产协调器；Round 23D 不切换这十一类入口的路由宿主、不退役 GRV；跨路由按组件实例重建语义重置；/resource-library 用独立聚合浏览协调器，只与 GRV 共享表现契约。每阶段内部按顺序多次小步完成（每次一个能力接线并回归），避免一次性大改。

### 阶段一｜资源集合、列表与文件夹导航统一接入（GRV 继续持有全部状态，仅表现层接线）
- **用户可见目标**：资源页中央网格与列表经既有壳层承担表现；资源与文件夹在同一集合布局共存；新增专用文件夹树列/面包屑/树搜索；排序/选择/缩放/拖拽/空态与顺序不回归。
- **本阶段内部顺序（每小步一能力并回归）**：① 中央集合 + 资源/文件夹同网格共存（§2，第一实施段）→ ② 列表模式（§4.1）→ ③ 专用文件夹树/面包屑/树搜索（§4.2）。
- **前置**：本设计经 Codex 复验通过；PLAN-033 状态所有权结论有效。
- **允许文件**：`src/components/library-shell/ResourceCollectionGrid.vue`（小范围扩展：gridTemplateColumns/gap/padding/hasSupplementalItems/supplemental 槽）、新增 `src/components/resource-library/ResourceLibraryCollection.vue`、`ResourceListView.vue`、`ResourceLibraryFolderTree.vue`、`src/composables/useResourceLibraryFolderTree.ts`；修改 `src/components/GenericResourceView.vue`（仅模板 #left/#main 接线 + 无状态 computed adapter + props/events/slots）；新增定向测试。
- **禁止文件**：`src/App.vue`、`src/router/index.ts`、`src/pages/ResourceView.vue`、`DetailPanel.vue`、Electron/IPC/数据库、主题、桌宠、`src/fun-ui`。禁止嵌套第二层 `LibraryPageFrame`；禁止新增集合/选择/文件夹状态或第二套 listener。
- **当前所有者→目标所有者**：状态一律保留在 GRV/既有 composable（useResourceCollection/useResourceFilter/usePagination/useResourceFolders/useFolderTree/useDetailPanelState/useWorkspacePanels）；表现层仅接线。
- **首次接线能力**：`ResourceCollectionGrid` 生产接入（§2）、列表模式（§4.1）、专用文件夹树+面包屑+树搜索（§4.2）。
- **保留行为**：资源先于文件夹；缩放/拖拽/空态与顺序；关键身份一致；跨路由按重建语义重置（§1.2）。
- **定向测试**：§2.7 全部（共 11 项）+ 列表（§4.1）+ 文件夹树/面包屑/搜索（§4.2）。
- **真实入口测试**：十类路由（GRV）真实加载、网格/列表切换、树展开/面包屑/搜索定位、窄窗无横向滚动。
- **门禁**：tsc 0；build；定向全绿；全量基线；真实 Electron。
- **数据隔离**：临时目录；不访问真实 SaveData。
- **回滚边界**：删除新增组件/composable 与 GRV 接线；GRV 无状态迁移。
- **完成后的下一任务**：阶段二。

### 阶段二｜全部资源聚合与类型范围路由接入
- **用户可见目标**：新增 /resource-library 全部资源入口，聚合十个受信 pageId，失败隔离、统一筛选/排序/分页；类型胶囊范围入口（跨路由按重建语义重置）。
- **本阶段内部顺序**：① 聚合协调器 + /resource-library 路由（§3 数据契约）→ ② 类型胶囊与访问范围路由化（跨路由重置契约，§3 的 v3 契约）。
- **前置**：阶段一通过。**允许文件**：新增 `src/composables/useResourceLibraryAggregate.ts`、`src/components/resource-library/ResourceLibraryAggregateScope.vue`、`ResourceLibraryRoute.vue`、`TypeCapsuleBar.vue`；修改 `src/router/index.ts`（新增 /resource-library，不接导航）；定向测试。**禁止**：App（导航不动）、GRV 结构、DetailPanel、Electron/IPC/数据库（零模式变化）、主题/桌宠/fun-ui。
- **首次接线能力**：全部资源聚合 + 类型胶囊范围路由（含跨路由重置契约）。
- **保留行为**：无既有路由行为变化（新增入口）；跨路由重置；不新建 resourceType；不用过宽 IPC。
- **门禁**：tsc/build/定向/全量基线/真实 Electron；零 DB 变化。**回滚**：删聚合与 /resource-library。**下一任务**：阶段三。

### 阶段三｜资源详情、推荐、资源组与安全动作接入
- **用户可见目标**：右栏（ResourceContextPanel）所在文件夹路径 + 资源包成员；相似推荐 + 折叠投影；资源组（混合包）展开 + 成员水合（ResourcePackageCardShell 适配）；可用性/正确硬盘提示；资源动作 + 右键菜单（走既有服务与守卫）。
- **本阶段内部顺序**：① 右栏内容（§4.3）→ ② 相似推荐（§4.4）→ ③ 资源组（§4.5）→ ④ 可用性/硬盘提示（§4.7）→ ⑤ 资源动作 + 右键菜单（§4.6）。
- **前置**：阶段二通过。**允许文件**：新增 `src/components/resource-library/ResourceLibraryContextContent.vue`、`ResourceLibraryGroupSection.vue`、`AvailabilityHint.vue`、`src/composables/useResourceLibraryActions.ts`、`useResourceLibraryRecommendations.ts`；修改 `GenericResourceView.vue`（#right / groups / 动作事件接线）；定向测试。**禁止**：App、router /resource-library 之外、Electron/IPC（复用）、ResourceActionHandlers/executeGuardedResourceAction/useResourceCRUD/useResourceFolderActions/ResourceAvailabilityService/StorageBinding（服务主体）、主题/桌宠/fun-ui。
- **首次接线能力**：ResourceContextPanel 生产接入 + 右栏所在文件夹/资源组成员、相似推荐 + 折叠、ResourcePackageCardShell 资源组适配 + 成员水合、正确硬盘提示、资源动作 + 右键菜单适配。
- **保留行为**：成员水合失败不可点/不构造假实例；单击不自动播放；推荐 operationId/retryTimer/disposed；动作经守卫；driveHint 来自真实 resolve；删除仅管理器记录；对话框与回调保留 GRV。
- **门禁**：tsc/build/定向/全量基线/真实 Electron。**回滚**：按小步还原。**下一任务**：阶段四。

### 阶段四｜App 资源库导航与 D 主题基础结构收口
- **用户可见目标**：在前三阶段生产接线稳定后单独修改 App 导航（资源库入口）；完成 D 主题三栏/卡片层级/窄窗适配；验证十类路由与文件夹窗口仍通过 GRV 工作。
- **本阶段内部顺序**：① App 导航“资源库”入口 → ② D 主题基础结构映射（不进入三主题精修）。
- **前置**：阶段三通过。**允许文件**：针对性修改 `src/App.vue`（导航“资源库”入口 + navGroups）；修改各资源库表现组件（D 主题基础结构）。**禁止**：GRV 状态结构（本阶段不改）+ GRV 结构、ResourceActionHandlers、Electron/IPC/数据库、主题包系统（不重构）、router（/resource-library 之外）、桌宠/fun-ui。
- **首次接线能力**：App 资源库导航 + D 主题基础结构（不含三主题精修）。
- **保留行为**：GRV 仍为十类路由与文件夹窗口协调器；卡片体现封面/类型/可用状态/收藏/一明确主动作；文件夹与资源卡层级；无 KPI/图表/Emoji/虚假资源；删除两态入口不新增（§7）。
- **门禁**：tsc/build/定向/全量基线/`node scripts/check-ui-emoji.js`/真实 Electron。**回滚**：还原 App 导航与视觉改动。**下一任务**：阶段五。

### 阶段五｜资源页整体 Electron 真实验收（纯验收，不实现生产功能）
- **用户可见目标**：对资源页整体（十类路由 + /resource-library + 文件夹窗口）真实 Electron 只读验收。
- **前置**：阶段四通过。**允许文件**：新增验收脚本/证据（`scripts/round23-resource-accept.cjs`，沿用 `finalize()` 失败传播、`REQUIRED_CHECKS_BY_PHASE`、self-test 独立临时目录、输出目录自建与证据 runId 注册、真实 CDP Tab 序号、程序化 focus 与真实 Tab 分开）。**禁止**：新增生产功能、改 DB 模式、桌宠/fun-ui。
- **必须覆盖**：文件夹树展开/同路由切换/文件夹新窗口/右栏开关/键盘（Tab/Enter/Space/Escape）/800·1100·1440 无横向滚动/临时根清理（`grm-accept-*`/`grm-migrate-*` 终态 0）/数据库指纹前后不变/preload 键数/正文路径真实。
- **门禁**：tsc 0/全量测试/build/`node --check`（.cjs）/`node scripts/check-ui-emoji.js`/`git diff --check`/新增扫描 any·as any·@ts-ignore·@ts-nocheck=0。**回滚**：验收脚本/证据可删；生产修补单独最小化并说明。
- **完成后的下一任务**：通过后进入 **第23阶段｜搜索与收藏（Round 23E）**；不得提前进入第24阶段或桌宠。


---

## 6. 能力唯一“首次公共表现接线”阶段总表

> 每项能力只有一个“首次公共表现接线”阶段；后续阶段只写“接线、适配、迁移验证或验收”，不再声称首次。列区分【既有所有者】【首次公共表现接线阶段】【后续适配/验证】。generation/dispose 等贯穿门禁不写“全部阶段首次实现”；其首次接线列入对应能力行，贯穿门禁只作为该能力的“既有所有者”约束。对话框等既有能力不写“各对应阶段首次实现”，只写“既有能力保留，在具体阶段第一次接入公共表现层”。

| 能力 | 既有所有者 | 首次公共表现接线阶段 | 后续适配/验证 |
|---|---|---|---|
| `ResourceCollectionGrid` 生产接入（资源/文件夹同网格共存） | GRV（items/folders 等）+ useResourceCollection/useResourceFolders | 阶段一（§2） | 后续仅接线/适配 |
| 列表模式 | GRV（`viewMode`）+ usePagination 等 | 阶段一（§4.1） | 后续适配 |
| 专用文件夹树 | `useFolderTree`/useResourceFolders | 阶段一（§4.2） | 后续适配 |
| 面包屑 | `useFolderTree` | 阶段一（§4.2） | 后续适配 |
| 文件夹搜索 | `useFolderTree.doSearch` | 阶段一（§4.2） | 后续适配 |
| 全部资源聚合（/resource-library） | 聚合协调器（新） | 阶段二 | 后续验收 |
| 类型胶囊（范围路由 + 跨路由重置） | vue-router + GRV 筛选实例 | 阶段二 | 后续验收 |
| `ResourceContextPanel` 生产接入（右栏壳） | `useDetailPanelState`/useWorkspacePanels | 阶段三（§4.3） | 后续适配 |
| 右栏所在文件夹 | GRV/选择 + 既有 folder 链 | 阶段三（§4.3） | 后续适配 |
| 右栏资源组成员 | `useMediaGroups`（成员水合链） | 阶段三（§4.3） | 后续适配 |
| 相似推荐 | `useRecommendations`（GRV 两实例） | 阶段三（§4.4） | 后续适配 |
| `ResourcePackageCardShell` 资源组适配 | `useMediaGroups` | 阶段三（§4.5） | 后续适配 |
| 资源组（混合包）模式 + 成员水合 | `useMediaGroups` | 阶段三（§4.5） | 后续适配 |
| 类型专用资源动作 + 右键菜单 | `ResourceActionHandlers`/executeGuardedResourceAction/useResourceCRUD/useResourceFolderActions | 阶段三（§4.6） | 后续适配 |
| 正确硬盘提示 | `ResourceAvailabilityService`/StorageBinding | 阶段三（§4.7） | 后续适配 |
| App 资源库导航 | App.vue（navGroups） | 阶段四 | 后续适配 |
| D 主题基础结构 | 各资源库表现组件 | 阶段四 | 后续适配 |
| 十类生产路由（保留 GRV） | GRV（协调器） | **不迁移**（贯穿） | 阶段四验证、阶段五验收 |
| 文件夹窗口（保留 GRV） | GRV（协调器） | **不迁移**（贯穿） | 阶段四验证、阶段五验收 |
| 最终 Electron 验收 | — | **阶段五**（只验收） | — |

> 说明：阶段一、阶段二、阶段四、阶段五均只首次接线/验收各自列表项；阶段三同时首次接线多项（右栏/推荐/资源组/动作/可用性），但每项仅出现一次。generation/dispose/request identity/sourceOpId/广播清理门禁为【既有所有者】约束（贯穿），不作为“首次实现”项。

---

## 7. ACCEPT-134 与 ERR-014～016 关闭对照，及 ERR-013 一致交付声明

### 7.1 ACCEPT-134 阻断关闭
- **P1-1（GRV 立即消费与阶段白名单不可同时成立）**：§4 为列表/文件夹树/右栏/推荐/资源组/动作/可用性七项逐一列出“GRV 精确接线位置 + props + events + 复用回调 + 禁止迁移状态 + 是否允许 computed adapter + 是否新增 listener + 真实入口 + 回滚”。凡需要 GRV 接线的阶段，`GenericResourceView.vue` 均列入允许文件；禁止用“GRV 结构不改”掩盖接线文件缺失。ERR-011/014 关闭。
- **P1-2（第一阶段未覆盖文件夹共存）**：§2 定稿唯一共存方案——扩展 `ResourceCollectionGrid` 的 supplemental 槽，GRV 经 item/supplemental 槽原样投影资源与文件夹组于同一集合布局；资源先于文件夹；不嵌套网格；不拆两个网格；给出 DOM 顺序、key、scale、拖拽容器、空态判定、递归展开与收藏过滤的等价测试（§2.7）。ERR-015 关闭。
- **P1-3（第一阶段设计不存在的 error 状态）**：§3 定稿第一阶段只接入当前真实 ready/内容表现；不新增集合 error 状态所有者；不传无来源的 error/errorDescription；不实现 retry；loading/empty 保持 BaseView/GRV；error/retry 留待单独的“集合加载错误状态与重试契约”设计任务；表现组件不私存第二套错误状态。ERR-016 关闭。
- **P2-1（事实与交付声明矛盾）**：§0/§2 统一 GRV=5713 行/241621 bytes（并记录命令）；§5 删除“GRV 不再作协调器”（无此阶段，全部阶段均 GRV 协调）；§8.3/§9 与账本一致承认 ERR-013 已登记；§8.2 修复 `git diff --check` EOF 空行（确保账本/文档无尾随空行）；§9.4 实际修改文件与 git status/diff 一致；§8.3 判断“无新增错误”仅在扫描确实无新错误时成立（本轮执行 §8.1 扫描，仅剩 SHA 哈希误报，报“本轮无新增错误”并附证据，见 §8.4）。ERR-012/013 一致性门禁闭环。

### 7.2 ERR-014～016 关闭
- **ERR-014（保留 GRV 但白名单排除真实接线文件）**：§4 七项接线表把 `GenericResourceView.vue` 列入允许文件并精确到模板区/函数与 props/events/slots；禁止迁移状态、禁止重新实例化 composable。
- **ERR-015（中央网格抽取遗漏同层文件夹与递归展开）**：§2 定稿共存方案 + §2.7 等价 DOM/交互测试覆盖资源+文件夹并存、只有文件夹、只有资源、均空、递归展开、推荐、收藏过滤、scale/窄窗、拖拽、key。
- **ERR-016（为表现层设计不存在状态）**：§3 第一阶段只接真实状态；error/retry 另立契约设计；表现组件不私存第二套错误状态。
- 上述三项历史条目保留（未改写）。

### 7.3 ERR-013 一致交付声明
账本已登记 ERR-013（v3 草稿交付前扫描残留旧代号示例，已清除）。本轮 v4 报告、CURRENT-STATE、MASTER-PLAN、账本均一致承认 ERR-013 已新增；Δ 不再出现“无新增错误”与“已新增 ERR-013”并存的矛盾（本报告 §9 声明与 §8.3 判断一致）。ERR-001～016 保留，未覆盖/删除。


---

## 8. 实际执行的一致性 / 一致性 / 安全核对（本轮真实命令与结果）

### 8.1 旧阶段代号 / 模板占位符扫描（交付前必做）
- 命令：由于 `rg` CLI 不在当前 PowerShell PATH，改为使用 harness 的 ripgrep 引擎执行同一正则（匹配旧批次字母数字代号与模板占位符：字母 A 后跟数字、字母 C 后跟数字、美元符后跟左花括号），作用于本 v4 报告；另加两复核：独立批次 token 检查、美元符左花括号检查。
- 结果：主扫描命中 **2 行**，均为 database.db SHA-256 十六进制哈希（第 13 行 §0.4、第 426 行 §8.4），为“字母后跟数字”的**哈希误报，非旧阶段代号**；美元符后跟左花括号命中 **0**；独立批次 token（字母数字旧批次代号作为独立词）命中 **0**。即：**无旧批次代号、无模板占位符残留**（唯一命中为 SHA 哈希误报）。

### 8.2 git diff --check
- 结果：**clean（无输出）**。对 `DEEPSEEK-ERROR-LEDGER.md` / `MASTER-PLAN.md` / `CURRENT-STATE.md` 做尾随换行检查，各文件末尾仅 1 个 LF（无尾随空行），故无 EOF 空行问题（此前 ACCEPT-134 提到的 v3 遗留已不存在）。

### 8.3 生产代码 diff 范围检查
- `git diff --name-only -- src electron scripts configs '*.ts' '*.vue' '*.js' '*.json'` = **空**。生产代码零改动。

### 8.4 HEAD / origin.pushurl / push.default / 数据库
- HEAD：`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`；origin.pushurl=`DISABLED`；push.default=`nothing`。
- database.db SHA-256=`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`；主 Backups 670 / 65863680；pet-data.json 不存在；`src/fun-ui` 为用户既有脏子模块（16 文件），未触碰。

### 8.5 本轮是否新增错误
本轮完成前述扫描与一致性核对：**仅剩第 13 行 SHA-256 哈希误报**（非旧代号），无独立批次代号、无模板占位符；git diff --check clean；生产零 diff；不存在新的设计/证据/命令/报告矛盾。据此**本轮无新增错误**，账本保留 ERR-001～016（无追加入口）；若 Codex 复验发现新错误，将由 Codex 追加（循账本追加式规则）。

---

## 9. 交付物与最终声明

### 9.1 实际修改/新增文件（本轮，与 git status/diff 一致）
| 文件 | 操作 |
|---|---|
| `deepseek-tasks/results/23-resource-library-real-grv-wiring-folder-grid-coexistence-design-v4.md` | 新增（本 v4 报告） |
| `deepseek-tasks/CURRENT-STATE.md` | 增量更新（登记 v4 修订完成、等待 Codex 复验） |
| `deepseek-tasks/MASTER-PLAN.md` | 增量更新（无新增阶段结构变化；仅在既有“实施方式说明”基础上补“公共组件逐阶段由 GRV 真实接线”与“压缩为 5 阶段”的记录） |
| `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` | 保留 ERR-001～016；本轮无新增错误，无追加入口（见 §8.5） |
| `green-resources-manager/src/fun-ui` | 用户既有脏子模块，未触碰 |

> 注意：`CURRENT-STATE.md`、`MASTER-PLAN.md`、`ERROR-LEDGER.md` 中已在本轮之前的改动（ACCEPT-132/133/134 评审登记与方向同步）为既存内容，**不是本轮首次创建**；本轮仅在其基础上追加/更新增量记录。

### 9.2 未运行测试/Build 的真实原因
本任务为**设计返工（只读门禁）**，未新增/修改任何生产或测试代码，因此**未运行** `tsc`、`vitest`、`npm run build`、`node --check`、`npm run electron:smoke` 或 Electron 验收。引用的既有测试数字均来自既往报告，**非本轮执行**；后续实施阶段必须在本轮实际执行并如实记录（ERR-007）。

### 9.3 明确声明
1. 本轮**没有修改**任何生产代码、测试、配置、路由、IPC、数据库、主题、视觉资产、`src/fun-ui` 或桌宠冻结区。
2. 本轮**没有** commit、push、publish、PR；没有 reset/checkout/restore/clean/stash；没有 npm install/ci/升级依赖。
3. 真实数据库、Backups、pet-data、origin 推送防护（pushurl=DISABLED、push.default=nothing）与 `src/fun-ui` 既有脏子模块均保持原样、未触碰。
4. 本修订**不自行宣称通过**；等待 Codex 独立复验。通过前不得实施阶段一，更不得进入阶段二～五、23E、第24阶段或桌宠。
5. 本修订**未立即开始任何生产实施**；GRV 保留为生产协调器，十类路由与文件夹窗口不切换路由宿主、不退役 GRV。

（v4 修订报告结束。等待 Codex 独立复验。）

