# 第23阶段｜App 壳层死筛选镜像与全局筛选事件桥清理 实施报告

实施日期：2026-08-23
交付物编号：23A-15
权威方案：`deepseek-tasks/MASTER-PLAN.md` §8 / §5.1.15
前置验收：ACCEPT-085（23A-14 首页资源可用性与缺盘状态呈现）通过

> 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
> 本轮是行为保持型死代码清理，无可见 UI 变化。不得同步修改 `src/components/GenericResourceView.vue`；未开始 23A-16（导航区域组件化）。

## 1. 结论

删除了 App 壳层已经没有真实消费者的筛选镜像状态，以及 `App.vue` 与 `ResourceView.vue` 之间已经被
`GenericResourceView` 页面内本地 `FilterSidebar` 取代的全局筛选事件桥。删除后逐项行为等价：
资源页筛选渲染、选择、排除、清除、数据刷新与页面切换行为全部由 `GenericResourceView` 页面内本地链继续真实工作，
不再依赖 `App.vue` 的镜像或 `window` CustomEvent 全局事件桥。

**明确声明**：本实施未通过任何独立验收；只等待 Codex 独立验收。验收通过前不进入任何下一小阶段。

## 2. 真实引用扫描（实施前）

用 `grep` 全量扫描 `src`，结果如下（用于区分“可删除”与“必须保留”）：

| 标识 | 位置（删除前） | 真实消费者 |
|---|---|---|
| `@filter-data-updated` | `App.vue:174`（router-view 监听）、`ResourceView.vue:8`（转发）、`GenericResourceView.vue:807/852`（emits/emit） | `App.vue` 与 `ResourceView.vue` 为桥两端；`GenericResourceView.vue` 是本地发布者（保留 emit，但桥两端删除后无消费者） |
| `filter-select / filter-exclude / filter-clear / filter-request-update`（window CustomEvent） | `App.vue`（派发 ×5）、`ResourceView.vue`（监听 ×4） | 只有 `App.vue`↔`ResourceView.vue` 这一对桥；`GenericResourceView.vue` 的 FilterSidebar 用**组件事件**（非 window 事件）经 `dispatchFilterX` 直接调用本地 `handleFilterEvent`，不依赖这 4 个 window 事件 |
| `showFilterSidebar / isFilterSidebarLoading / currentFilterData` | `App.vue` data | 仅 `App.vue` 内部（模板无消费）；无真实消费者 |
| `resetFilterData / updateFilterData / onFilterSelect / onFilterExclude / onFilterClear` | `App.vue` methods | 仅 `App.vue` 内部；`onFilterSelect/Exclude/Clear` 只派发 window 事件（无模板/外链触发） |
| `FilterSidebar` 导入与注册 | `App.vue:279/321` | 模板无 `<FilterSidebar>` 消费，仅有导入与注册（死引用） |
| `route.meta.requiresFilter` | `src/router/index.ts:219`（动态资源页 meta）等 | **只被 `App.vue` 的 route watch 死镜像分支读取**；`GenericResourceView` 页面内筛选不读它 |

**结论**：`requiresFilter` 在路由 meta 里仍有定义（任务禁止改路由定义与 meta），但唯一读取它的 `App.vue` 死镜像分支已删除，因此该 meta 字段在本阶段不再被消费。未发现任何新生产代码（其它页面 / 插件 / 组件）真实调用被删状态或事件桥；因此**没有因误删而需停止的部分**。`GenericResourceView.vue`、`FilterSidebar.vue`、`useResourceFilter`、路由定义与 meta 全部**未触碰**。

## 3. 删除项

### 3.1 `src/App.vue`
- 删除 router-view 上的 `@filter-data-updated="updateFilterData"` 监听。
- 删除 `import FilterSidebar from './components/FilterSidebar.vue'` 与 `components: { FilterSidebar }` 注册。
- 删除 `data` 中的 `showFilterSidebar`、`isFilterSidebarLoading`、`currentFilterData`。
- 删除方法 `resetFilterData()`、`updateFilterData()`、`onFilterSelect()`、`onFilterExclude()`、`onFilterClear()`。
- 删除 route watch 中只为死镜像服务的 `requiresFilter` 分支（`showFilterSidebar/resetFilterData/isFilterSidebarLoading` 赋值）。
- 删除两处 `filter-request-update` 派发（route watch 内与初始化块内）。
- 顺带把 route watch 顶部旧注释“监听路由变化，更新筛选器状态”改为准确描述（筛选器由 GenericResourceView 本地持有）。

### 3.2 `src/components/ResourceView.vue`
- 删除 `@filter-data-updated="$emit('filter-data-updated', $event)"` 模板监听。
- 删除 `emits: ['filter-data-updated']`。
- 删除 `setup` 中的 `updateFilterData`、`handleFilterEvent`、`watch`（innerView）、`handleGlobalFilterEvent`、`handleFilterUpdateRequest`、`onMounted`、`onUnmounted`、`exposeFn`。
- 删除四个 `window.addEventListener('filter-select' / 'filter-exclude' / 'filter-clear' / 'filter-request-update')` 及对应 `removeEventListener`。
- 保留 `<GenericResourceView :key="pageConfig.id" :page-config="pageConfig" />`（继续只透传 pageConfig，且以 `:key` 键控页面切换重挂载）。

## 4. 保留项（不得删除，本轮未动）

- `App.vue` route watch **本身**：插件视图关闭（`closePluginView`）、导航状态持久化（`navigation.persistCurrentView`）、资源页菜单展开（`isHomeMenuExpanded = true`）全部保留。
- `router/index.ts` 路由定义与 meta（含 `requiresFilter`）零修改。
- `currentViewOwnsHeader` 名单零修改。
- `GenericResourceView.vue` 页面内本地筛选链（`FilterSidebar` 模板 + `pageFilterData`/`pageFilterLoading` + `dispatchFilterSelect/Exclude/Clear` → `handleFilterEvent` + `mounted()` 调 `extractAllFilters`/`updateFilterData`）**零修改**。
- `FilterSidebar.vue`、`useResourceFilter` 及筛选业务实现零修改。
- App.vue 的导航、页头、批量导入、对话框、启动遮罩、安全键、主题、插件、窗口监听等无关区域零修改。
- 桌宠冻结区、Electron/preload/IPC、数据库/迁移/Repository、HomeView 与首页组件、主题资产、package.json/lock/tsconfig/vite、推荐引擎、`src/fun-ui` 全部零修改。

## 5. GenericResourceView.vue 零修改证明

`git diff --stat -- green-resources-manager/src/components/GenericResourceView.vue` 输出为空；`git status --short` 中只有 `App.vue`、`ResourceView.vue`、新增测试文件，以及既有脏子模块 `src/fun-ui`（预存在，未纳入）。

## 6. 新增测试

`green-resources-manager/src/tests/round23-app-filter-bridge-cleanup.spec.ts`（17 例）覆盖任务要求 1～14：
- App.vue 不再导入/注册 FilterSidebar、不再声明镜像状态与桥接方法、不再监听 `filter-data-updated`、不再派发 4 个窗体事件。
- ResourceView.vue 不再注册 4 个 window 事件、不再向上 emit、结束监听无泄漏（源码无 addEventListener/removeEventListener），且仍透传 `:key` 与 `:page-config`。
- GenericResourceView.vue 保留本地筛选链、不含被删除的窗口事件桥、mounted 仍重新 `extractAllFilters`+`updateFilterData`。
- 真实挂载 GRV：初始挂载后 `pageFilterLoading` true→false（筛选数据生成），左辅助区渲染 `.filter-sidebar`，`handleFilterEvent` 对 select/exclude/clear 仍可调用且不抛错，派发旧全局事件不抛错。
- 源码守卫禁止 `@ts-ignore`/`@ts-nocheck`/`as unknown as`/`unknown as`；本测试与改写后的 ResourceView.vue 均零类型逃逸。

## 7. 验证（本轮真实命令输出）

- `npx tsc --noEmit --pretty false`：exit 0 / 0 diagnostics。
- 新增 `round23-app-filter-bridge-cleanup.spec.ts`：**17 passed / 0 failed**。
- `round4c-shell.spec.ts`：**11 passed**。
- `round22c2-navigation.spec.ts`：**28 passed**。
- `resource-filter-accessor.spec.ts`：**2 passed**。
- 筛选/资源集合/GRV 定向（round22c6-resource-collection、round22-resource-enrichment-lifecycle、favorites-filter、round5b-component-behavior、round22c8-detail-panel-state、round22c9-preview-request-boundary、grv-category-menu、round5b-fix5-folder-window-rec）：**8 files / 138 passed / 0 failed**。
- App 壳层/App.vue 回归（round22c3-app-shell、round22c4-background-tasks、round22c5-app-usage-tracking、round23-app-shell-listener-hygiene、round4b-header-ownership、nav-icon-integration、appearance-startup、fix1-batch-import-overlay、fix2-modal-focus、fix3-esc-handler-regression）：**10 files / 151 passed / 0 failed**。
- `node scripts/check-ui-emoji.js`：exit 0（“正式 UI 无 Emoji/符号图标”）。
- `round2c-emoji-gate.spec.ts`：**58 passed / 0 failed**。
- `recommendation-performance.spec.ts`：**14 passed / 0 failed**（PERF-01/02/03/12/13 等全绿；本轮未触碰推荐引擎）。
- 标准全量 `npm run test:run -- --silent=passed-only`：**282 files / 5665 passed / 4 skipped / 0 failed**（exit 0）。
- `npm run build`：exit 0（✓ built in 7.02s）。
- `git diff --check`：exit 0。
- 本批无新增或修改纯 `.js` 文件（仅 `.vue` + `.ts` spec），`node --check` 明确不适用。

## 8. 安全基线（实施前后一致）

- HEAD：`378b0a8cd0de1188aa7dd6496fd6fda395fe56dc`（与任务给定一致；未回退）。
- `origin.pushurl`=DISABLED；`push.default`=nothing。
- 真实 `SaveData/database.db`：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`（与当前权威基线一致，前后未变）。
- 主 Backups：670 files / 65863680 bytes。
- `pet-data.json` 不存在。
- 系统 Temp：`grm-abi-probe-*-ud` 12 个（与基线一致）、`grm-smoke-*` 0、`grm-cdp-*` 0。
- `src/fun-ui` 既有脏子模块原样保留（未纳入本轮修改）。
- 未使用 reset/checkout/restore/clean/stash；未 commit、未 push、未修改 remote；未安装依赖。
- 测试仅使用 mock / `:memory:` / 内存路由，零访问真实 SaveData。

## 9. 未完成事项与边界

- 暂无必须未完成项；验收门槛中的“无可见 UI 变化”达成（行为保持型清理）。
- App.vue 中既有历史 `as any`（第 458/485/761/1358 行，属于历史遗留代码，不在本阶段删除范围；本次删除仅移除死代码，未新增任何类型逃逸）。新增/编写代码（ResourceView.vue、新 spec）零 `any`/`as any`/`unknown as X`/`@ts-ignore`/`@ts-nocheck`。
- 未进入 23A-16（App 壳层导航区域组件化）、23A-17（全局对话框宿主组件化）或任何后续小阶段；未组件化导航、未改全局对话框。
- 本轮未修改 `MASTER-PLAN.md`（未发现真实阶段结构变化）。
- 下一阶段：等待 Codex 独立验收本阶段后，按 `CURRENT-STATE.md` §6 进入「第23阶段｜App 壳层导航区域组件化与应用标识收敛」（23A-16）。

## 10. 声明

**本实施仅完成代码与文档修改；未经任何独立验收。只等待 Codex 独立验收；不自行宣称通过。**
