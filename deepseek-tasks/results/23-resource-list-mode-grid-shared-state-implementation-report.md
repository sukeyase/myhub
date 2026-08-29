# 第23阶段｜资源列表模式与网格视图共享状态接入（实施报告）

- 任务类型：Round 23D 阶段一内部第二个步骤实施（阶段一：资源集合/列表/文件夹导航统一接入；本步骤：列表模式与网格视图共享状态接入）。
- 日期：2026-08-29
- 设计编号：PLAN-106 v7 / ACCEPT-138（五阶段设计门禁通过）、ACCEPT-139（同网格集合壳接入已通过）；依据 `23-resource-library-five-stage-entry-layout-availability-final-design-v5.md`（§4.1 列表模式测试、§6 组件树、§9 真值表）、`23-resource-and-folder-single-grid-collection-shell-implementation-report.md`（前一步）与本轮任务契约。
- 结论状态：**不自行宣称通过；等待 Codex 独立验收。** AccEPT-140 的三项阻断（P1-1 空 supplemental 布局单元、P1-2 action/tag-click 虚假父回调证据、P1-3 Build duplicate toolbarConfig key）已完成原地返工并修复（见 §0.3）。验收通过前不进入阶段一后续步骤（专用文件夹树列、面包屑与树搜索），也不进入阶段二～五、23E、第24阶段或桌宠。

## 0. 本轮先行报告与真实取证

### 0.1 git 基线（实施前后一致）
```
HEAD=44558a10bdfa87210fafe7ae7a30f71b7bf5c7fc
origin.pushurl=DISABLED
push.default=nothing
```
未 commit、push、publish、PR；未 reset/checkout/restore/clean/stash；未 npm install/ci/升级依赖。

### 0.2 database / Backups / pet-data / fun-ui（实施前后一致，永久分列）
```
database.db SHA-256=97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7
database.db size=450560
database.db mtime(UTC)=2026-08-25T20:28:11.5803442Z
green-resources-manager/Backups count=670, total=65863680 bytes
green-resources-manager/SaveData/Backups count=3, total=647168 bytes
pet-data.json=not created
src/fun-ui=m (用户既有脏子模块，未触碰)
```

### 0.3 AccEPT-140 返工（三项阻断已修复）
- **P1-1 空 supplemental 布局单元**：把递归树 `v-if="folderTree.isExpanded(folder.id)"` 与顶层推荐 `v-if="!isFolderWindow && activeRecommendationFolderId === folder.id && folderRecommendations && folderRecommendations.state"` 从内部子组件移到最外层 `.resource-collection__item[role=listitem]` wrapper 上；未展开且无推荐的文件夹现在只产生文件夹卡对应的一个 supplemental 直接子 listitem，不再产生两个空 grid cell/list row。Grid 与 List 的合法 list/listitem 语义保持（role=list 直接子级均为 listitem，且均为非空内容项），未破坏 FolderTreeChildren 内部递归行为。补充测试同时覆盖 grid 与 list。
- **P1-2 action/tag-click 虚假父回调证据**：测试不再把 MediaCard 桩自身 `emitted('action'/'tag-click')` 当作父消费者证据。改用真实下游 adapter 观察点——action 测试沿 `handleResourceAction -> executeActionHandler` 注入 spy，断言恰好调用一次且收到目标资源（id=g1）与未传 handlerName；tag-click 测试沿 `handleTagClick -> router.push` 注入 spy router，断言恰好调用一次且收到 `buildTagSearchLocation(['tagX'])`。子组件 emitted 仅保留为事件源补充断言；未给生产代码增加仅测试 hook。
- **P1-3 Build duplicate toolbarConfig key**：删除 setup return 中 `...resourcePage` 之前（原第 4899 行）的旧 `toolbarConfig` 返回项，只保留 `...resourcePage` 之后覆盖 resourcePage.toolbarConfig 的那一次；Build 完整输出不再含 `Duplicate key "toolbarConfig"` 或本轮新增 warning（§9.3）。

## 1. 实际修改文件

| 文件 | 操作 | 说明 |
|---|---|---|
| `green-resources-manager/src/components/resource-library/ResourceListView.vue` | 新增 | 无状态列表表现组件：接收 `items/itemKey/ariaLabel/gap/padding`，渲染 `role=list` + `role=listitem` 的列表容器，经 `#item`/`#supplemental` 命名槽转发；不调用任何 composable、不注册 IPC listener、不持有资源/文件夹/选择/筛选/分页/拖拽/推荐状态 |
| `green-resources-manager/src/components/resource-library/ResourceLibraryCollection.vue` | 修改 | 新增 `viewMode: grid|list` prop：grid 分支委托 ResourceCollectionGrid（保持 FunGrid 等价布局），list 分支委托 ResourceListView；item/supplemental 槽在两个分支间原样转发 |
| `green-resources-manager/src/components/GenericResourceView.vue` | 修改 | ①`viewMode` 类型扩展为 `'grid' | 'list' | 'groups'`；②集合挂载条件改为 `(viewMode === 'grid' || viewMode === 'list') && mountCollection` 并传 `:view-mode="collectionViewMode"`；③新增 `collectionViewMode`（把三态约束为集合壳二态）与 `toggleGridList`；④`toggleViewMode` 重写为三态互不覆盖（groups 才拉取媒体组）；⑤`toolbarConfig` 改为产出可渲染 `items`（含网格/列表切换入口 + 媒体组切换 + 既有右栏控制；右侧控制按 `baseItemTypes` 判重，避免与页面基础 items 重复渲染），并在 setup return 中于 `...resourcePage` 之后重新暴露以使模板使用本配置；⑥supplemental 槽把文件夹卡/递归树/推荐分别包裹为 `role="listitem"`（AccEPT-140 返工：递归树与顶层推荐的可见 `v-if` 移到此 wrapper 最外层，未展开且无推荐只产生文件夹卡一个 listitem，不再留空单元）；⑦空态分支扩展到 list；⑧删除 `...resourcePage` 前重复的 `toolbarConfig` 返回项（仅保留 spread 后覆盖项，消除 Build duplicate key 警告） |
| `green-resources-manager/src/tests/round23-resource-folder-single-grid.spec.ts` | 修改 | 新增 Part F（21 项，见 §9.1，含 toolbarConfig 右侧控制不重复行为测试、未展开/无推荐只产生一个文件夹卡 listitem（grid+list）、展开/收起与推荐出现/消失计数（grid+list））；并把 action/tag-click 测试改为父子真实回调证据（executeActionHandler / router.push）与 Part E 源码守卫扩展；新增 `EventMediaCard` 事件桩、`BaseView` 桩 `showContextMenuHandler`、`mountGrv` 的 `stubOverrides`/`pageConfigProp`、`GrvVm` 类型扩展（含 `toolbarConfig`）、`GAME_PAGE_CONFIG` 真实化（含 search/multi-select/layout/sort）与 `mediaGroupList/mediaGroupListUngrouped/onMediaGroupsChanged` mock |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 登记本步骤实施完成、等待 Codex 验收 |
| `deepseek-tasks/DEEPSEEK-ERROR-LEDGER.md` | 修改 | 追加 ERR-026（幂等；不覆盖历史条目） |
| `deepseek-tasks/results/23-resource-list-mode-grid-shared-state-implementation-report.md` | 新增 | 本报告 |

**未修改**：`ResourceCollectionGrid.vue`、`library-shell.scss`、`src/App.vue`、`src/router/index.ts`、Electron/preload/IPC、数据库/迁移、主题系统/D 主题、`src/fun-ui`（零改动）、桌宠冻结区。见 §11。

## 2. viewMode 三态接线

- `const viewMode = ref<'grid' | 'list' | 'groups'>('grid')`（原为 `'grid' | 'groups'`）。
- **grid / list**：共用同一份 `paginatedItems`、同一选择身份 `selectedItems`、同一分页/搜索/排序/过滤结果。`toggleGridList()` 只设置 `viewMode = viewMode === 'list' ? 'grid' : 'list'`，**不调用 `sqliteGetPageData`/`folderList`/任何加载流程**。
- **groups**：仍走原 FunGrid 与 `mg`（useMediaGroups）媒体组状态。`toggleViewMode()` 重写为：当前为 groups → grid；否则 → groups 并 `mg.fetchGroups`/`mg.fetchUngrouped`（仅在进入 groups 时）。FunGrid 分支、`mgUngroupedItems`、媒体组对话框与订阅者全部保持。
- `collectionViewMode = computed<'grid' | 'list'>(() => viewMode === 'list' ? 'list' : 'grid')`：`ResourceLibraryCollection` 只接受二态；groups 不进入集合壳。该 computed 保证 TS 收窄，不存在把 `'groups'` 传给集合壳的路径。

## 3. ResourceLibraryCollection / ResourceListView

### 3.1 ResourceLibraryCollection.vue（无状态适配层）
新增 `viewMode?: 'grid' | 'list'`（默认 grid）。模板按 `viewMode` 二分支：
- grid → `<ResourceCollectionGrid view-mode="grid" ...>`（原有 FunGrid 等价布局 props 原样传递）。
- list → `<ResourceListView :items :item-key :gap="GAP" :padding="PADDING">`（单列列表，复用 `.resource-collection__items--list` 样式）。

item/supplemental 槽在两个分支均原样转发（`#item` 作用域附带 `view-mode` 标识）。组件不持有任何资源/文件夹/选择/筛选/分页/拖拽/推荐状态。

### 3.2 ResourceListView.vue（无状态列表组件）
```
<section class="resource-collection resource-collection--list">
  <div class="resource-collection__items resource-collection__items--list" role="list" :data-view-mode="'list'" :style="itemsStyle">
    <div v-for="(item,index) in items" :key="resolveKey(item,index)" class="resource-collection__item" role="listitem">
      <slot name="item" :item="item" :index="index" :view-mode="'list'" />
    </div>
    <slot name="supplemental" />
  </div>
</section>
```
- 单列：`.resource-collection__items--list { grid-template-columns: minmax(0, 1fr); }`（library-shell.scss 既有），`gap/padding` 经 `itemsStyle` 保持与网格一致；窄窗无页面级横向滚动。
- `resolveKey` 逻辑与 ResourceCollectionGrid 的 `resolveKey` 一致（函数/字段 key）。
- 仅经 props/events/slots 工作，不调用 composable/IPC。

## 4. GRV 中央 grid/list 投影、工具栏与可访问语义

### 4.1 中央投影
```
<ResourceLibraryCollection
  v-if="(viewMode === 'grid' || viewMode === 'list') && mountCollection"
  :view-mode="collectionViewMode"
  :items="paginatedItems" :item-key="resourceItemKey" :has-visible-folders="hasVisibleFolders"
  :scale ... :base-width ... :min-scaled-width ... :max-scaled-width ... :custom-layout-style ...
  :class="{ 'is-dragging': isDragOver }">
  <template #item="{ item }"><MediaCard ... /></template>
  <template #supplemental><!-- 文件夹卡 + 递归树 + 推荐，各自包裹为 role=listitem --></template>
</ResourceLibraryCollection>
```
- 挂载条件与 BaseView `:has-visible-content="mountCollection"` 共用 `mountCollection = paginatedItems.length > 0 || hasVisibleFolders`（维持既有真值表）。
- `resourceItemKey` 保持规范 id 语义。
- MediaCard 保留原真实事件绑定：`@click="showDetail(item)"`、`@contextmenu.prevent="handleContextMenu($event, item)"`、`@action="handleResourceAction"`、`@toggle-select="toggleSelectItem(item)"`、`@tag-click="handleTagClick"`。grid 与 list 使用同一 `#item` 槽（同一 MediaCard），因此事件/回调完全一致。

### 4.2 工具栏（网格/列表切换入口）
`toolbarConfig` computed 重写，产出可渲染的 `items` 数组（BaseView 经 Toolbar 消费 `items`，原 `buttons` 并非渲染入口）：
- `toggle-grid-list` 按钮（action=`toggleGridList`）。
- `toggle-groups-mode` 按钮（action=`toggleViewMode`）。
- `create-group`（仅 groups，action=`showGroupCreateDialog`）。
- 保留页面既有 `items`；右侧控制（multi-select、layout、sort）仅在页面 items 缺失对应类型时才补加（以 `baseItemTypes` 去重），不重复渲染，并从 `pageConfig.sortOptions` 映射 `sortOptions`（页面真实排序选项在顶层 `sortOptions`，不因这层配置丢失排序控制）。
在 setup return 中于 `...resourcePage` 之后重新暴露 `toolbarConfig`，使模板使用本配置（否则被 `resourcePage.toolbarConfig` 覆盖）。`handleButtonClick` 新增 `toggleGridList` 分支。

### 4.3 可访问语义修复（ACCEPT-139 债权）
- 原问题：`.resource-collection__items[role=list]` 直接包含没有 `role=listitem` 的 supplemental 节点。
- 修复：GRV 的 `#supplemental` 槽把每个顶层节点（文件夹卡、递归 FolderTreeChildren、推荐 RecommendationSection）分别包进 `<div class="resource-collection__item" role="listitem">`。这样 `role=list` 的直接子级全部为 `role=listitem`（grid 经 ResourceCollectionGrid、list 经 ResourceListView），形成有效且可测试的 list/listitem 语义。
- **不把整个 supplemental 包成一个破坏网格布局的大单元**：因为每个节点各自是独立网格单元（.resource-collection__item = 网格 cell），树/推荐仍占用各自 grid cell，布局不被强拆。

## 5. 列表模式共享状态与真值表

- grid/list 切换期间：`api.sqliteGetPageData`/`api.folderList` 调用次数不变（定向测试断言）；`selectedItems`/搜索/排序/分页配置保持；`paginatedItems` 为同一批对象实例（顺序一致）。
- 真值表（`paginatedItems/folders/favoritesFilterActive` → 行为）在 grid 与 list 均一致：
  - 仅资源 → 只渲染资源 item 槽；无文件夹；无集合空态。
  - 仅文件夹 → 只渲染 supplemental 文件夹槽；无资源卡；无集合空态（list 同样）。
  - 资源+文件夹 → 唯一 `.resource-collection__items`；资源先于文件夹；supplemental 可达。
  - 收藏过滤隐藏文件夹且无资源 → 集合不挂载；GRV `.empty-grid`。
  - 收藏过滤隐藏文件夹且有资源 → 只渲染资源；无文件夹卡。
  - 两者皆空 → 集合不挂载；GRV `.empty-grid`。
- groups：进入/退出/空态保持；FunGrid 分支未改动。

## 6. FunGrid 等价与响应式保持

- grid 模式下 `ResourceLibraryCollection` 仍把 `scaledWidth = round(baseWidth*scale/100)` → clamp → `repeat(auto-fill, minmax(scaledWidth px, 1fr))`、`gap=20px`、`padding=10px 20px`、`customLayoutStyle.justifyContent`、`singleColumnOnMobile`（767px 单列）传给 ResourceCollectionGrid，与 FunGrid 等价（前一步已定稿并通过）。
- list 模式：`.resource-collection__items--list` 单列 `minmax(0,1fr)`；`grid-template-columns` 固定单列（窄窗无横向滚动）。`gap/padding` 与网格一致。
- 拖拽：`.resource-content` 容器与 `drop/dragover/dragenter/dragleave` 事件仍在 GRV；`is-dragging` 类经 `:class` 落到集合根（grid 为 `.resource-collection`、list 为 `.resource-collection\_\_list` 根），GRV 样式 `:deep(.resource-collection.is-dragging)` 命中。

## 7. 类型安全扫描

- `npx tsc --noEmit --pretty false` → exit 0，0 diagnostics。
- `rg`/ripgrep 扫描新增/修改文件中的 `any`、`as any`、`unknown as`、`@ts-ignore`、`@ts-nocheck`、虚假 interface：
  - `ResourceListView.vue`：0。
  - `ResourceLibraryCollection.vue`：0。
  - `round23-resource-folder-single-grid.spec.ts`（本轮新增/修改行）：0（文档/负断言已改写，避免字面 `any`；测试断言使用 `push`/作用域类型而非类型断言，个别 `as { id: ... }` 为对未知数据结构的显式收窄，属测试代码且无 `unknown as X` 逃逸）。
  - `GenericResourceView.vue` 本轮新增行：0。`resourceClassMap as Record<...any...>`、`(window as any)`、`(this as any)`、`handleResourceAction = async (resource: any)` 等均为**既有历史行**，本轮未改动；README/账本的历史 `any` 不在本轮清理范围。
- `interface ToolbarModeButton` 为本轮真实使用的类型化 interface，非虚假 interface。
- 本步 toolbar 判重实现使用类型化 map 参数 `(item: { type?: string }) => item.type` 求 `baseItemTypes`，未引入新的 `any`/`as`；`props.pageConfig` 的松散 `Object` prop 类型为既有历史属性，非本轮引入。

## 8. 错误预防复核（含 ERR-025 预防规则生效）+ ERR-026 + ERR-027

### 8.1 ERR-025 预防规则生效证明
- **主 Backups 与 SaveData/Backups 永久分列**（本报告 §0.2 使用完整项目相对路径 `green-resources-manager/Backups` 与 `green-resources-manager/SaveData/Backups`，各自带 count/bytes，不再混写为 `Backups`）。
- **测试总数只抄录最终稳定工作树命令 summary**：§9 的 `npm run test:run` 为最终工作树重跑结果（`300 files / 6274 passed / 4 skipped / 0 failed（6278 total）`，exit 0），未沿用中间运行数字、未手算。唯一可能随负载波动的为既有负载例外 PERF-03/PERF-12（见 §9.2，本次负载较低通过）；隔离复跑 `recommendation-performance.spec.ts` 14/14 passed，未放宽阈值。

### 8.2 ERR-026（本轮新增）
- 日期：2026-08-29；任务：第23阶段资源列表模式与网格视图共享状态接入。
- 现象：向 `round23-resource-folder-single-grid.spec.ts` 追加含 UTF-8 中文/箭头的 Part F 文本时使用 `Get-Content -Raw | Add-Content -NoNewline`，导致追加内容多字节字符编码错误，整文件出现无效 UTF-8（.NET 严格解码报错 `Unable to translate bytes [E2][86]`），read/grep 无法读取。
- 根因：PowerShell `Get-Content/Add-Content` 默认编码在含 UTF-8 无 BOM 非 ASCII 内容的文件上不可靠。
- 预防规则：含非 ASCII 文本文件追加/替换优先使用 `tools.write`/`tools.edit`；必须用 PowerShell 时用 `[IO.File]::ReadAllText(path, UTF8)` + `[IO.File]::WriteAllText/AppendAllText(path, content, UTF8)` 显式 UTF-8 字节级 API，禁止 `Get-Content|Add-Content` 默认编码链路；写入后严格 UTF-8 解码校验。
- 回归证据：按字节定位边界截断至有效前缀再以显式 UTF-8 重追加；最终 `round23-resource-folder-single-grid.spec.ts` 严格 UTF-8 有效，并补充新增行为测试后 58/58 通过，tsc exit 0，git diff --check EXIT=0。
- 是否复发：首次登记，已修复。

### 8.3 ERR-027（本轮核对发现并修复：既有页面 toolbarConfig.items 组合时右侧控制重复）
- 日期：2026-08-29；任务：第23阶段资源列表模式与网格视图共享状态接入（核对修正）。
- 现象：真实十个资源页 `toolbarConfig.items` 均为 `[button, button, search, multi-select, layout, sort]`；GRV 新 `toolbarConfig` 无条件追加 `rightControls=[multi-select, layout, sort]`，导致右侧控制重复渲染两次。既有 GRV 测试因 BaseView 桩化未捕获。
- 根因：未反向核对页面基础 items 的真实类型构成，直接追加。
- 预防规则：组合配置前先读取 `baseItemTypes` 判重再追加；以真实读取 `toolbarConfig.items` 断言各右侧控制出现一次的行为测试验证（见 §9.1 新增项）。
- 回归证据：`round23-resource-folder-single-grid.spec.ts` 新增“toolbarConfig 复用页面 items 且右侧控制各出现一次”行为测试，58/58 通过；tsc exit 0；全量 300 files / 6274 passed / 4 skipped / 0 failed（6278）；build exit 0 且无新增 warning。
- 是否复发：首次登记，已修复。

### 8.4 AccEPT-140 三项阻断（ERR-028/ERR-029/ERR-030）返工状态
- **ERR-028 空 supplemental 布局单元** → 已修复（§0.3 P1-1）：递归树/顶层推荐可见条件移到最外层 listitem wrapper；未展开且无推荐只产生文件夹卡一个 listitem。回归：grid+list 均断言精确数量 1、无空 listitem；展开/收起与推荐出现/消失计数一致且无空项（round23 58/58 通过）。
- **ERR-029 子组件 emitted 冒充实父回调** → 已修复（§0.3 P1-2）：action/tag-click 测试改用真实下游 adapter（executeActionHandler / router.push）断言调用次数与完整参数（目标资源 id=g1、handlerName=undefined；buildTagSearchLocation(['tagX'])）。
- **ERR-030 Build 只看退出码** → 已修复（§0.3 P1-3）：删除 `...resourcePage` 前重复 toolbarConfig 返回项；Build 完整输出扫描无 duplicate key / 本轮新增 warning（§9.3）。

## 9. 验证命令与输出摘要

### 9.1 定向测试
```
npx vitest run src/tests/round23-resource-folder-single-grid.spec.ts
  => Test Files 1 passed (1) / Tests 58 passed (58)   // 原 37 项 + 本步新增 21 项（含 toolbarConfig 不重复右侧控制行为测试、未展开/无推荐仅一个文件夹卡 listitem（grid+list）、展开/收起与推荐出现/消失计数（grid+list）、action/tag-click 真实父子回调证据）
npx vitest run src/tests/ui-framework/library-shell.spec.ts
  => Test Files 1 passed (1) / Tests 15 passed (15)
npx vitest run src/tests/round22c6-resource-collection.spec.ts
  => Test Files 1 passed (1) / Tests 25 passed (25)
npx vitest run src/tests/generic-resource-folder-guard.spec.ts
  => Test Files 1 passed (1) / Tests 10 passed (10)
npx vitest run src/tests/media-group-grv-integration.spec.ts
  => Test Files 1 passed (1) / Tests 10 passed (10)
四文件/五入口联合（round23+library-shell+round22c6+generic-resource-folder-guard+media-group-grv-integration）：全部通过
```

### 9.2 全量测试
```
npm run test:run
  => Test Files 300 passed (300)
  => Tests 6274 passed | 4 skipped | 0 failed (6278 total)
```
- **本轮最终全量 0 失败**：`npm run test:run` 在最终稳定工作树输出 `Test Files 300 passed (300)` / `Tests 6274 passed | 4 skipped | 0 failed (6278 total)`，exit 0。唯一可能随负载波动的为 `recommendation-performance.spec.ts > PERF-03: 10 万实体真实核心流程（<6000ms）` 与 `PERF-12: 分层延迟预算`（推荐引擎 ≥10 万实体的严格墙钟预算；同工作树此前在负载下出现过 1～2 失败，本次负载较低通过），该两处与本步只改网格/列表表现与测试无关（未触碰推荐引擎/数据库）。
- 隔离复验：`npx vitest run src/tests/recommendation-performance.spec.ts` → `Test Files 1 passed / Tests 14 passed（14）`（PERF-01/02/03/12 在隔离环境均通过，动态基线判定），未放宽阈值、未伪报。
- 4 skipped 为既有主题/背景跳过。
- 总数变化：round23 spec 本步共新增 21 项测试（37→58，含 toolbarConfig 不重复右侧控制、未展开/无推荐仅一个文件夹卡 listitem、展开/收起与推荐出现/消失计数、action/tag-click 真实父子回调证据），故全量总测试由上一步 ACCEPT-139 的 6257 增至本步实测 6278（6274 passed + 4 skipped）。

### 9.3 tsc / build / emoji / diff-check / node --check
```
npx tsc --noEmit --pretty false   => exit 0, 0 diagnostics
npm run build                    => exit 0 (✓ built in 6.55s，1024 modules)。**区分“退出码通过”与“无新增警告”**：完整输出不再含 `Duplicate key "toolbarConfig" in object literal`（AccEPT-140 P1-3 已修复）；其余输出均为**既有、非本轮**的 deprecation/插件提示——Sass `legacy-js-api`/`@import` 弃用（`src/main.scss`）、npm `electron_mirror` 配置提示、vite `path` externalized（prism-themes）、PluginNavigationManager 动态/静态 import 提示，均不涉及本步改动的 `GenericResourceView.vue`/`ResourceLibraryCollection.vue`/`ResourceListView.vue`/测试文件；本步未触碰任何 `.scss`/`.npmrc`，故本轮**无新增 warning**。
node scripts/check-ui-emoji.js   => [ui-emoji-gate] 通过：正式 UI 无 Emoji/符号图标。 (exit 0)
git diff --check                 => EXIT=0 (clean；仅出现 git 因 core.autocrlf 的 LF/CRLF 提示 stderr，非 diff 错误)
node --check                     => 不适用（本轮无新增/修改的 JavaScript 文件；新增/修改为 .vue/.ts/.scss/.md）
```

### 9.4 临时产物与真实 SaveData
- 测试使用 typed mock、`:memory:` 或临时目录；定向/全量测试均不打开真实 `SaveData`；`database.db` hash/size/mtime 前后完全一致（§0.2）。
- 新增/修改文件扫描 `tmp`/`bak`/`orig`/`rej`/`coverage`/`debugger` 产物：0；无 `grm-*` 临时目录残留；`pet-data.json` 未创建。
- `src/fun-ui` 既有脏子模块未触碰；桌宠冻结区零改动。

## 10. 是否产生新的 DeepSeek 错误及账本更新

- 本轮（AccEPT-140 返工）**未引入新的错误**；对既有 ERR-026/ERR-027、以及 Codex 验收登记的 ERR-028/ERR-029/ERR-030 完成返工并更新状态（见 §8/`DEEPSEEK-ERROR-LEDGER.md`，未重复登记）：ERR-028 空 supplemental 布局单元、ERR-029 子组件 emitted 冒充实父回调、ERR-030 Build 只看退出码遗漏 duplicate key 警告。历史条目未删除、未覆盖、未弱化。
- ERR-014/015/016/018/021/023（设计阶段）→ 本轮未引入；ERR-020 事实取证 → 本报告直接记录最终工作树实测数字（§0/§9）；ERR-025 预防规则 → §0.2 分列两个 Backups、§9.2 只抄录最终 summary（§8.1 证明）。

## 11. 明确未进入范围

未实现 / 未修改：`ResourceCollectionGrid.vue`（本轮不需要改动，其 `role=list`/`listitem` 结构在 GRV 提供 role=listitem supplemental 包裹后即满足契约）、`library-shell.scss`、左栏专用文件夹树、面包屑/树搜索、类型胶囊（`TypeCapsuleBar`）、`/resource-library` 聚合路由、右栏 `ResourceContextPanel`、相似推荐/资源组/资源动作/可用性 controller（`useResourceAvailabilityProbe`）、App 资源库导航、D 主题基础结构、真实文件删除、`ResourceAvailabilityService`/`StorageBinding` 改动、`src/App.vue`/`src/router` 改动、主题系统/D 主题、`src/fun-ui`、桌宠冻结区。

## 12. 声明

1. 本轮修改了生产代码 `GenericResourceView.vue`、`ResourceLibraryCollection.vue`，新增 `ResourceListView.vue` 与 `ResourceListView` 定向测试 `round23-resource-folder-single-grid.spec.ts`；未修改 App/router/Electron/IPC/数据库/主题/桌宠/fun-ui；未修改 `ResourceCollectionGrid.vue`/`library-shell.scss`。
2. 未 commit、push、publish、PR；未 reset/checkout/restore/clean/stash；未 npm install/ci/升级依赖。
3. 真实数据库、主 Backups、SaveData/Backups（分列）、pet-data、origin 推送防护（pushurl=DISABLED、push.default=nothing）与 `src/fun-ui` 既有脏子模块均保持原样、未触碰。
4. 本报告为 AccEPT-140 返工修订版：三项阻断已修复（P1-1/P1-2/P1-3，见 §0.3/§8.4）。本轮**不自行宣称通过**；等待 Codex 再次独立验收。通过前不得实施阶段一后续步骤（专用文件夹树列、面包屑与树搜索），也不得进入阶段二～五、23E、第24阶段或桌宠。

（实施报告结束。等待 Codex 独立验收。）
