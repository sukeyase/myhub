# 第23阶段｜资源与文件夹同网格集合壳接入（实施报告）

- 任务类型：Round 23D 阶段一内部第一个步骤实施（阶段一：资源集合/列表/文件夹导航统一接入；本步骤：中央集合 + 资源/文件夹同网格共存）。
- 日期：2026-08-29
- 设计编号：PLAN-106 v7 / ACCEPT-138（五阶段设计门禁通过）；依据 `23-resource-library-real-grv-wiring-folder-grid-coexistence-design-v4.md`（supplemental 共存）、`23-resource-library-five-stage-entry-layout-availability-final-design-v5.md`（hasVisibleFolders/FunGrid 等价）与本轮任务契约。
- 结论状态：**不自行宣称通过；等待 Codex 独立验收。验收通过前不进入阶段一后续步骤（列表模式、左栏文件夹树），也不进入阶段二～五、23E、第24阶段或桌宠。**

## 0. 本轮先行报告与真实取证

### 0.1 git 基线（实施前后一致）
```
HEAD=39f096f4fd6c24a4180be853bf74bfe388ccc40a
origin.pushurl=DISABLED
push.default=nothing
```
未 commit、push、publish、PR；未 reset/checkout/restore/clean/stash；未 npm install/ci/升级依赖。

### 0.2 database / Backups / pet-data / fun-ui（实施前后一致）
```
database.db SHA-256=97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7
database.db size=450560
database.db mtime(UTC)=2026-08-25T20:28:11.5803442Z
Backups count=3, total=647168 bytes
pet-data.json=not created
src/fun-ui=m (用户既有脏子模块，未触碰)
```

## 1. 实际修改文件

| 文件 | 操作 | 说明 |
|---|---|---|
| `green-resources-manager/src/components/library-shell/ResourceCollectionGrid.vue` | 修改 | 扩展 supplemental ready-content 契约（新增 `hasSupplementalContent` prop + `hasReadyContent`）与布局 props（`gridTemplateColumns/gap/padding/customStyle/singleColumnOnMobile`）；模板五分支唯一化；唯一 `.resource-collection__items` 容器内 item 槽 + supplemental 槽 |
| `green-resources-manager/src/components/resource-library/ResourceLibraryCollection.vue` | 新增 | 无状态表现适配层：接收 GRV 既有 `paginatedItems/itemKey/hasVisibleFolders/scale/baseWidth/minScaledWidth/maxScaledWidth/customLayoutStyle`，计算与 FunGrid 等价的 scaledWidth/gridTemplateColumns，转发布局 props 与 item/supplemental 槽，不持有任何资源/文件夹/选择/筛选/分页/拖拽/推荐状态 |
| `green-resources-manager/src/components/GenericResourceView.vue` | 修改 | 中央 `viewMode==='grid'` 分支由 FunGrid 委托为 `ResourceLibraryCollection`；新增 `hasVisibleFolders/mountCollection/resourceItemKey` 派生；BaseView `has-visible-content` 改用 `mountCollection`；拖拽 `is-dragging` 样式扩展到 `.resource-collection.is-dragging`；根资源卡点击 `@click="showDetail(item)"`（直接调用真实 typed callback） |
| `green-resources-manager/src/styles/components/library-shell.scss` | 修改 | 新增 `.resource-collection__items--responsive`：`@media (max-width: 767px) { grid-template-columns: 1fr !important; }` |
| `green-resources-manager/src/tests/round23-resource-folder-single-grid.spec.ts` | 新增 | 定向测试（37 项）：ResourceCollectionGrid supplemental ready-content / 布局 / ResourceLibraryCollection 数据流 / GRV 生产接线 / 源码守卫 |

**未修改**：`src/App.vue`、`src/router/index.ts`、`src/components/library-shell/LibraryPageFrame.vue`、现有 `FilterSidebar`、`src/pages/ResourceView.vue`、`DetailPanel.vue`、Electron/preload/IPC/数据库/迁移、`ResourceAvailabilityService`/`StorageBinding`、主题系统/D 主题、`src/fun-ui`（FunGrid 零改动）、桌宠冻结区。未实现列表模式、左栏专用文件夹树、类型胶囊、聚合路由、右栏/推荐/资源组/可用性 controller、App 导航、真实文件删除、第二套资源/文件夹/选择/筛选/分页状态、新增 IPC listener。

## 2. ResourceCollectionGrid 分支变化

### 2.1 新增契约
```ts
hasSupplementalContent?: boolean        // 默认 false
const hasReadyContent = computed(() => props.items.length > 0 || props.hasSupplementalContent)
```
- 不使用 `$slots.supplemental` 推断 slot 是否有可见内容；可见内容由 `hasSupplementalContent` prop 明确驱动（防 ERR-015/018/021）。

### 2.2 模板分支固定顺序（唯一化）
1. `state === 'loading'` → loading。
2. `state === 'error'` → error（retry 保持）。
3. `state === 'empty'` → 显式 empty（即使 hasReadyContent=true 也以显式状态为准）。
4. `state === 'ready' && !hasReadyContent` → empty。
5. 其余（`state === 'ready' && hasReadyContent`）→ 渲染唯一 `.resource-collection__items`。

### 2.3 唯一 `.resource-collection__items` 容器内部顺序
1. 资源 items（`v-for` 渲染 `.resource-collection__item` 包裹）。
2. `<slot name="supplemental" />`（文件夹组：卡片 + 递归子 + 推荐）。

**不创建第二个网格容器；不嵌套另一个 ResourceCollectionGrid；不让 supplemental 在 loading/error/empty 泄漏；不因 items 为空截断仅文件夹内容。**

### 2.4 布局扩展
新增类型化 props：`gridTemplateColumns?: string`、`gap?: number | string`、`padding?: number | string`、`customStyle?: Record<string, string>`、`singleColumnOnMobile?: boolean`。样式合并到唯一 `.resource-collection__items` 容器：先写 `gridTemplateColumns/gap/padding`，最后 `Object.assign(styles, customStyle)`（`justifyContent` 不被覆盖丢失）。`singleColumnOnMobile=true` 时加 `resource-collection__items--responsive` 类，CSS 在 `@media (max-width: 767px)` 强制 `grid-template-columns: 1fr !important`（与 FunGrid 同断点；768px/800px 不触发）。

## 3. ResourceLibraryCollection 数据流

### 3.1 props（全部来自 GRV 既有状态，无状态归属）
`items`(=GRV `paginatedItems`)、`itemKey`(=GRV `resourceItemKey`)、`hasVisibleFolders`、`scale`、`baseWidth`、`minScaledWidth`、`maxScaledWidth`、`customLayoutStyle`。

### 3.2 缩放算法（FunGrid 等价）
```ts
scaledWidth = Math.round(baseWidth * (scale / 100))
scaledWidth = Math.max(scaledWidth, minScaledWidth)
if (maxScaledWidth !== undefined) scaledWidth = Math.min(scaledWidth, maxScaledWidth)
gridTemplateColumns = `repeat(auto-fill, minmax(${scaledWidth}px, 1fr))`
gap = '20px'   // 保持 GRV 当前值
padding = '10px 20px'   // 保持 GRV 当前值
singleColumnOnMobile = true
customLayoutStyle.justifyContent 透传（合并到容器 style）
```
**不从 `src/fun-ui` 导入内部实现；不复制 FunGrid 整个组件。**

### 3.3 槽转发
`#item` 转发给 ResourceCollectionGrid 的 item 槽；`#supplemental` 转发给 supplemental 槽。组件不调用任何 composable、不注册 IPC listener、不持有集合/选择/文件夹/推荐/对话框/广播状态。

## 4. GRV 真实接线位置

### 4.1 新增唯一派生事实
```ts
const hasVisibleFolders = computed(() => !favoritesFilterActive.value && (folderComposable.folders.value?.length ?? 0) > 0)
const mountCollection = computed(() => (resourcePage.paginatedItems.value?.length ?? 0) > 0 || hasVisibleFolders.value)
const resourceItemKey = (item: BaseResources): string => String(item.id?.value ?? item.id)
```
- `has-visible-content`（BaseView prop）改为 `mountCollection`，与集合挂载共用同一权威事实（不再直接用未过滤的 `folders.length > 0`，防 ERR-018）。

### 4.2 中央 grid 分支（`#main` → BaseView 默认槽 → `.resource-content`）
`viewMode === 'grid' && mountCollection` 时挂载 `<ResourceLibraryCollection>`；item 槽渲染现有 `MediaCard`（`paginatedItems`）；supplemental 槽原样投影现有文件夹组（`ExpandableResourceFolderCard` + `FolderTreeChildren` 递归 + 顶层/递归 `RecommendationSection`），全部事件仍由 GRV 处理。资源项位于文件夹内容之前；所有内容处于同一个 `.resource-collection__items` 网格容器。

### 4.3 保持不变的行为
- `.resource-content` 拖拽容器及 `drop/dragover/dragenter/dragleave` 事件仍在 GRV；`is-dragging`/`drag-over` 行为保持（样式扩展到 `.resource-collection.is-dragging`）。
- 文件夹展开、递归子级、推荐、上下文菜单、新窗口等回调保持原所有者；不迁移任何 composable 实例。
- `viewMode === 'groups'` 的第二个 FunGrid 保持不变；FunGrid import 未删除。
- 详情面板、列表模式行为不变。

## 5. 资源与文件夹唯一 DOM 容器证据

真实 GRV 挂载定向测试（`mountGrv` 用 typed mock electronAPI + 真实 PageConfigLoader 水合）断言：
- 资源+文件夹：`.resource-content` 内**恰好 1 个** `.resource-collection__items`；其中 `.stub-card`(资源 MediaCard 桩)=2、`.stub-erfc`(文件夹卡桩)=1；资源节点先于文件夹节点（DOM 顺序断言）。
- 仅文件夹：同一 `.resource-collection__items` 内无 `.stub-card`，有 `.stub-erfc`，无 `.app-state-block--empty`。
- 仅资源：`.resource-collection__items` 内有 `.stub-card`，无 `.stub-erfc`，无空态。
- 两者皆空：无 `.resource-collection__items`，GRV `.empty-grid` 出现。
- 收藏过滤隐藏文件夹且无资源：集合不挂载（无 `.resource-collection__items`），`.empty-grid` 出现（挂载条件用 `hasVisibleFolders`）。
- 收藏过滤隐藏文件夹且有收藏资源：`.resource-collection__items` 内仅 `.stub-card`，无 `.stub-erfc`。
- 资源卡点击：`vm.showDetailDialog` 变为 `true`（根资源卡 `@click="showDetail(item)"` 调用真实回调）。
- 文件夹递归展开：`vm.handleFolderClick(vm.folders[0])` 后 `.stub-tree`(FolderTreeChildren 桩) 出现在 `.resource-collection__items` 内。

## 6. hasVisibleFolders / mountCollection / hasSupplementalContent 数据流

- `hasVisibleFolders = !favoritesFilterActive && folders.length > 0`（唯一可见文件夹谓词）。
- `mountCollection = paginatedItems.length > 0 || hasVisibleFolders`（集合挂载条件）。
- `hasSupplementalContent`（传给 ResourceCollectionGrid）= GRV 传入的 `hasVisibleFolders`。
- `hasReadyContent = items.length > 0 || hasSupplementalContent`（ResourceCollectionGrid 内建 ready-content 判定）。
- BaseView `has-visible-content = mountCollection`。

五种内容组合真值表（`paginatedItems/folders/favoritesFilterActive` → 行为）均已在设计中固定并逐项被定向测试覆盖。

## 7. FunGrid 等价算法证据

- 原 FunGrid 的 `computedMinWidth`：`round(baseWidth*scale/100)` → `max(..., minScaledWidth)` → `min(..., maxScaledWidth)`；`gridTemplateColumns = repeat(auto-fill, minmax(<scaledWidth>px, 1fr))`。
- `ResourceLibraryCollection.scaledWidth` 复现同一算法，并经 `ResourceCollectionGrid.itemsStyle` 以 inline style 落到 `.resource-collection__items`。
- `gap=20px`、`padding=10px 20px`、`singleColumnOnMobile=true`、`customLayoutStyle.justifyContent` 均与 GRV 原 FunGrid 参数一致。
- 定向测试覆盖 scale=80/100/200、min clamp（scale=10、minScaledWidth=150 → 150px）、max clamp（scale=200、baseWidth=400、maxScaledWidth=600 → 600px）、`justifyContent: stretch` 透传、`gap: 20px`、`padding: 10px 20px`。
- 断点源守卫：`.resource-collection__items--responsive` 绑定 `@media (max-width: 767px)` 且 `grid-template-columns: 1fr !important`；断言不写 `800px`/`768px` 断点（防 ERR-023）。

## 8. 类型安全扫描结果

- `npx tsc --noEmit --pretty false` → **exit 0，0 diagnostics**。
- 新增/修改文件扫描 `any`、`as any`、`unknown as`、`@ts-ignore`、`@ts-nocheck`：
  - `ResourceLibraryCollection.vue`：0。
  - `round23-resource-folder-single-grid.spec.ts`：0（文档/负断言已改写，避免字面 `any`）。
  - `ResourceCollectionGrid.vue`：0。
  - `GenericResourceView.vue` 新加行：0（旧 `(this as any).showDetail(item)` 及文件夹递归 `(item: any)`/`(r: any)` 均为被**删除**的旧行；新补充行使用槽作用域 `resource`/`event` 直接传入真实 typed callback）。
  - `library-shell.scss`：0（纯样式）。
- `generic-resource-folder-guard`/`groups` 模式等未触碰区域的历史 `any` 未清理（按任务要求不顺带清理）。

## 9. 验证命令与输出摘要

### 9.1 定向测试
```
npx vitest run src/tests/ui-framework/library-shell.spec.ts
  => Test Files 1 passed (1) / Tests 15 passed (15)
npx vitest run src/tests/round22c6-resource-collection.spec.ts
  => Test Files 1 passed (1) / Tests 25 passed (25)
npx vitest run src/tests/generic-resource-folder-guard.spec.ts
  => Test Files 1 passed (1) / Tests 10 passed (10)
npx vitest run src/tests/round23-resource-folder-single-grid.spec.ts
  => Test Files 1 passed (1) / Tests 37 passed (37)
四文件联合：Test Files 4 passed (4) / Tests 87 passed (87) / 0 failed
```

### 9.2 全量测试
```
npm run test:run
  => Test Files 1 failed | 299 passed (300)
  => Tests 1 failed | 6251 passed | 4 skipped (6256)
```
- 唯一失败：`src/tests/recommendation-performance.spec.ts > PERF-03: 10 万实体真实核心流程（< 6000ms）`，实测 6132.8ms > 6000ms。**该失败为既有严格墙钟预算在并发负载下的已知例外**（与推荐引擎/DB 无关；本步骤只改网格表现组件与测试，不触碰推荐引擎）。
- 隔离复验：`npx vitest run src/tests/recommendation-performance.spec.ts` → **Test Files 1 passed / Tests 14 passed（14）**，PERF-03 实测 query=5201.5ms < 6000ms 通过。**未放宽阈值，未伪报全绿**；按既有负载例外如实登记。
- 总数变化：新增 `round23-resource-folder-single-grid.spec.ts` 增加 1 个测试文件 / 37 项测试（全部通过），故总文件 299→300、总测试相应增加；`4 skipped` 为既有主题/背景测试跳过，与本次无关。

### 9.3 tsc / build / emoji / diff-check / node --check
```
npx tsc --noEmit --pretty false   => exit 0, 0 diagnostics
npm run build                    => exit 0, 1022 modules transformed, built in 6.66s
node scripts/check-ui-emoji.js   => [ui-emoji-gate] 通过：正式 UI 无 Emoji/符号图标。 (exit 0)
git diff --check                 => exit 0 (clean)
node --check                     => 不适用（本轮无新增/修改的 JavaScript 文件；新增为 .vue/.ts/.scss/.md）
```

### 9.4 临时产物与真实 SaveData

- 测试使用 typed mock、`:memory:` 或临时目录：定向测试与全量测试均不打开真实 `SaveData`。
- `database.db` hash/size/mtime 前后完全一致（见 §0.2）；`SaveData/Backups` 数量/大小不变。
- 新增/修改文件扫描 `tmp`、`bak`、`orig`、`rej`、`coverage`、`debugger` 产物：**0**。无 `grm-*` 临时目录残留；`pet-data.json` 未创建。
- `src/fun-ui` 既有脏子模块未触碰；桌宠冻结区零改动。

## 10. 是否产生新的 DeepSeek 错误及账本更新

- 本轮**无新增 DeepSeek 错误**：ERR-014（需要接线却漏掉 GRV）→ 已修改 `GenericResourceView.vue` 真实接线；ERR-015（抽取中央网格遗漏文件夹/递归）→ supplemental 槽投影完整文件夹组；ERR-016（为表现层虚构不存在状态）→ 未接入 error/retry，仅真实 ready/内容；ERR-018（空态用原始文件夹数）→ 统一 `hasVisibleFolders`；ERR-021（只修父谓词漏子 empty 分支）→ `hasReadyContent` 纳入 supplemental；ERR-023（断点宽度错）→ 767/768/800 断点测试正确。
- 因此**不修改** `DEEPSEEK-ERROR-LEDGER.md`（按任务要求仅记录本轮错误或关闭证据时修改）。

## 11. 明确未进入范围

本步骤明确未实现 / 未修改：列表模式、左栏专用文件夹树、面包屑/树搜索、类型胶囊（`TypeCapsuleBar`）、`/resource-library` 聚合路由、右栏 `ResourceContextPanel`、相似推荐/资源组/资源动作/可用性 controller（`useResourceAvailabilityProbe`）、App 资源库导航、D 主题基础结构、真实文件删除、`ResourceAvailabilityService`/`StorageBinding` 改动、`src/App.vue`/`src/router` 改动、主题系统/D 主题、`src/fun-ui`、桌宠冻结区。

## 12. 声明

1. 本轮修改了生产代码 `ResourceCollectionGrid.vue`、`GenericResourceView.vue`、`library-shell.scss`，新增 `ResourceLibraryCollection.vue` 与定向测试 `round23-resource-folder-single-grid.spec.ts`；未修改 App/router/Electron/IPC/数据库/主题/桌宠/fun-ui。
2. 未 commit、push、publish、PR；未 reset/checkout/restore/clean/stash；未 npm install/ci/升级依赖。
3. 真实数据库、Backups、pet-data、origin 推送防护与 `src/fun-ui` 既有脏子模块均保持原样、未触碰。
4. 本轮**不自行宣称通过**；等待 Codex 独立验收。通过前不得实施阶段一后续步骤，也不得进入阶段二～五、23E、第24阶段或桌宠。

（实施报告结束。等待 Codex 独立验收。）