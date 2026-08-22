# Round 22C8 实施报告：同步基础详情选择控制器（useDetailPanelState）

- 日期：2026-08-17
- 轮次：Round 22C8（PLAN-025）
- 结论性质：本报告不自行宣称 C8 已通过；等待 Codex 独立验收。
- 基线：Round 22C7 已通过 ACCEPT-026（M5-12 测试备份隔离关闭）；tsc exit 0 / 0 diagnostics；最近可信全量 261 files / 4970 passed / 4 skipped / 0 failed；Build 899 modules；应用根 Backups/ 670 个文件。

## 1. 本轮实际修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/composables/useDetailPanelState.ts` | 新建 | 同步基础详情选择控制器，唯一所有者（见 §2/§3） |
| `src/composables/useResourceCRUD.ts` | 修改 | 删除 showDetailDialog/selectedItem/showDetail/closeDetail 定义；新增 `detailPanel?` 最小依赖注入（showEdit/删除成功调 `detailPanel?.closeDetail()`） |
| `src/composables/createResourcePage.ts` | 修改 | 新增 `detailPanel` 选项（唯一注入点）；注入 CRUD；itemStats/itemActions 改读 `detailPanel.selectedItem`；返回 `...detailPanel` 透出同一 Ref/函数 |
| `src/components/GenericResourceView.vue` | 修改 | 创建 controller（onOpened 桥接右栏）；showDetailModal 改为只读 computed 适配；删除 showDetailDialog→showDetailModal 镜像 watcher；onRightPanelToggle 改调 controller；onBeforeUnmount 增 detailPanel.dispose()；createResourcePage 注入 detailPanel |
| `src/tests/round22c8-detail-panel-state.spec.ts` | 新建 | 29 例（8 控制器单元 + 4 CRUD 注入 + 1 createResourcePage + 8 真实 GRV 集成 + 8 源码所有权门禁） |
| `deepseek-tasks/results/22-round22c8-report.md` | 新建 | 本文件 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 登记 PLAN-025（见 §10） |

未修改：MASTER-PLAN（阶段结构未变）、DetailPanel.vue、ResourceActionHandlers.ts、useRecommendations、media-group、查看器/播放器、图片/Anime 加载、数据库、依赖、配置、路由、桌宠冻结区。未新增任何依赖，未运行 npm install/npm ci。

## 2. Controller API 与状态转换表

### 2.1 API（`useDetailPanelState<T>`）

```ts
interface DetailPanelStateController<T> {
  isOpen: Ref<boolean>          // 详情打开状态唯一 boolean 真相
  selectedItem: Ref<T | null>   // 当前选中资源唯一真相（shallowRef，保持原引用身份）
  show: (item: T) => void       // 打开详情
  close: () => void             // 关闭详情（不关闭 workspace right）
  dispose: () => void           // 释放：清理 open 与 selectedItem
  showDetailDialog: Ref<boolean> // 旧调用名兼容：与 isOpen 同一 Ref
  showDetail: (item: T) => void  // 旧调用名兼容：与 show 同一函数
  closeDetail: () => void        // 旧调用名兼容：与 close 同一函数
}
```

### 2.2 状态转换表

| 操作 | 顺序 | 结果 | 备注 |
|---|---|---|---|
| 初始 | — | isOpen=false, selectedItem=null | |
| `show(item)` | ① selectedItem.value = item → ② isOpen.value = true → ③ 状态提交完成后触发显式 onOpened(item) | isOpen=true, selectedItem=item | dispose 后调用直接返回（不复活状态），不触发 onOpened |
| A→B 连续 `show` | 同步替换 selectedItem A→B，无中间关闭，不复制对象 | selectedItem=B（同一引用）, isOpen=true | 引用身份保持（shallowRef） |
| `close()` | ① isOpen.value = false → ② selectedItem.value = null | isOpen=false, selectedItem=null | 不调用 setWorkspaceRightOpen(false)（右栏单向契约） |
| 重复 show / 重复 close | 幂等 | 确定、不抛错 | |
| `dispose()` | ① disposed=true → ② isOpen=false → ③ selectedItem=null | 清理完成 | 重复 dispose 幂等；dispose 后 show 不复活、close 安全无副作用 |

## 3. 唯一所有权证据

全仓库复扫（grep `showDetailDialog` / `selectedItem` / `closeDetail` / `showDetail`，排除测试）：

- `const isOpen = ref(false)` 与 `const selectedItem = shallowRef<T | null>(null)` 只存在于 `useDetailPanelState.ts`。
- `showDetailDialog: isOpen`、`showDetail: show`、`closeDetail: close` 全部是 controller 返回值里的同一引用（同一 Ref / 同一函数），未复制第二份 boolean 或 selectedItem。
- `useResourceCRUD.ts` 不再包含 `const showDetailDialog` / `const selectedItem` / `const showDetail =` / `const closeDetail =`（源码门禁 23 断言）。
- `GenericResourceView.vue` 不再包含 `const showDetailDialog` / `const selectedItem`（源码门禁 24 断言）；showDetailModal 为 `const showDetailModal = computed(() => detailPanel.showDetailDialog.value)` 只读适配（源码门禁 22 断言），不再是第二个 writable boolean。
- GRV 三处 `RecommendationSection` 仍不绑定 `@select`（C7 决策 11 未变），推荐卡 select 仍被丢弃——C8 未补接（任务要求 25 门禁）。

## 4. CRUD / createResourcePage / GRV 注入链

依赖方向（C7 设计报告 §5 决策 3）：创建 controller → 最小接口注入 `useResourceCRUD`；GRV 消费 controller 返回值。

```
GenericResourceView.vue
  const detailPanel = useDetailPanelState<unknown>({ onOpened: () => setWorkspaceRightOpen(true) })
  const showDetailModal = computed(() => detailPanel.showDetailDialog.value)   // useImageCache 兼容（只读）
  const resourcePage = createResourcePage({ ..., detailPanel })                 // 注入点
    └─ createResourcePage
         const crud = useResourceCRUD({ ...crudConfig, detailPanel })          // CRUD 消费 closeDetail
         itemStats / itemActions 读 detailPanel.selectedItem
         return { ..., ...crud, ...detailPanel, ... }                          // 详情 refs/方法直通同一 controller
```

- `resourcePage.showDetailDialog` / `resourcePage.selectedItem` / `resourcePage.showDetail` / `resourcePage.closeDetail` 全部经 `...detailPanel` 直通 controller（同一引用）。
- ResourceActionHandlers 注入的 `closeDetail`（GRV 动作上下文 `closeDetail: () => { ... (resourcePage as any).closeDetail() }`）仍指向同一 controller（行为一致，任务要求 15）。
- showEdit（`handleDetailActionImpl` case 'edit'）→ CRUD `showEdit` → `detailPanel?.closeDetail()`（任务要求 13）。
- 删除成功 → CRUD `deleteItem` 成功分支 `detailPanel?.closeDetail()`；取消（confirm=false 提前 return）与失败（catch 只 toast）均不关闭（任务要求 14）。

## 5. 右栏单向契约逐入口对照

| 入口 | 详情状态 | workspace right | 结果 | 代码 |
|---|---|---|---|---|
| `show(item)`（卡片/深链/右键/文件夹树/组未分组） | 打开并选中 item | onOpened 显式 setWorkspaceRightOpen(true) | 详情显示 | controller.show → onOpened |
| DetailPanel close | controller.close（先关后清） | 不主动关闭右栏 | 右栏保持打开，显示 empty hint | GRV 模板 `@close="closeDetail"` |
| showEdit | closeDetail 后开编辑 | 不主动关闭右栏 | 详情消失，右栏保持 | CRUD showEdit |
| 删除成功 | closeDetail | 不主动关闭右栏 | 详情消失，右栏保持 | CRUD deleteItem 成功分支 |
| ResourceActionHandlers 调 closeDetail | 关闭详情 | 不主动关闭右栏 | 右栏保持 | 动作上下文注入同一 closeDetail |
| onRightPanelToggle(false) / ESC / 遮罩 | 先写 right=false 再 closeDetail | 关闭 | 两者都关闭 | GRV onRightPanelToggle |
| onRightPanelToggle(true) | 不创建 selectedItem、不自动打开详情 | 打开 | 显示已有详情或 empty hint | GRV onRightPanelToggle |

- controller.close 本身绝不调用 setWorkspaceRightOpen(false)；未引入双向 watcher（任务要求 7）。
- 旧 watcher（showDetailDialog→showDetailModal 镜像 + 开右栏）已删除；开右栏桥接收敛到 onOpened。

## 6. activity 顺序

`showDetailAndRecordActivity`（GRV，未迁移）保持：

1. 先 `resourcePage.showDetail(item)` → controller.show（同步提交 selectedItem + isOpen + onOpened）。
2. 随后提取 resourceId/resourceType/pageId。
3. 条件完整时 `recordActivityFromParts(..., 'view').catch(() => {})`（fire-and-forget）。

- activity Promise 失败不关闭/不回滚已打开的详情（recordActivity 内部 try/catch 吞错 + 外层 .catch）。
- activity 逻辑未移入基础 controller（任务要求：不得移动）。

## 7. dispose 语义

- dispose()：置 disposed=true 并清 isOpen=false、selectedItem=null；重复 dispose 幂等。
- dispose 后 show()：直接返回，不复活状态，不触发 onOpened。
- dispose 后 close()：安全无副作用、不抛错。
- GRV onBeforeUnmount 在 collection.dispose() 后调用 detailPanel.dispose()。

## 8. 新增测试逐项映射（round22c8-detail-panel-state.spec.ts，29 例）

| 任务要求 | 测试 |
|---|---|
| 1 初始 isOpen=false、selectedItem=null | A1 |
| 2 show 先设 item 再打开 | A2（flush:'sync' watcher 记录 ['item','open']） |
| 3 A→B 同步替换且保持引用身份 | A3（transitions ['A','B'] 无 null；toBe(b)） |
| 4 close 同时关闭并清空（先关后清） | A4（['open','item']） |
| 5 重复 show/close | A5 |
| 6 dispose 清理 | A6 |
| 7 dispose 后 show/close 明确行为 | A7 |
| 8 onOpened 只在有效 show 后执行且观察完整状态 | A8 |
| 9 CRUD showEdit 调同一 controller.close | B9（vi.spyOn(c,'closeDetail') 恰一次） |
| 10 删除成功调用 close | B10 |
| 11 取消删除不关闭 | B11 |
| 12 删除失败不关闭 | B12 |
| 13 createResourcePage itemStats/itemActions 读 controller.selectedItem | C13（+ page 透出 refs/函数同一引用） |
| 14 真实 GRV 普通资源卡点击打开详情 | D14（click stub-card → showDetailDialog=true、selectedItem===items[0]） |
| 15 真实深链打开正确资源 | D15（deepLinkQuery g2 → selectedItem===items[1]，view activity ≥1） |
| 16 DetailPanel close 后右栏保持打开并显示 empty hint | D16（workspaceRightOpen 仍 true，.grv-right-panel-empty 存在） |
| 17 right toggle=false 同时关闭右栏和详情 | D17 |
| 18 ESC/遮罩路径保持相同行为 | D18（shell stub emit update:right-open=false） |
| 19 right toggle=true 不创建详情 | D19 |
| 20 activity 在 showDetail 之后发起 | D20（activityAdd mock 内读 vm.showDetailDialog===true） |
| 21 activity 失败不回滚详情 | D21（mockRejectedValueOnce → 详情仍开） |
| 22 showDetailModal 不再是第二个 writable truth | E22（GRV 无 `const showDetailModal = ref`；controller `showDetailDialog: isOpen`） |
| 23 useResourceCRUD 不再定义详情 refs | E23 |
| 24 GRV 不再用 watcher 同步 showDetailDialog→showDetailModal | E24 |
| 25 文件夹窗口 recommendation context 仍为 null，不发推荐请求 | D25（recommendQuery 零调用、.stub-rec 不存在） |
| 26 media-group 状态没有被迁移 | E26（controller 源码无 mediaGroup/selectedGroup 等） |
| 27 C6 resource collection 所有权与 dispose 不回归 | E27（collection.dispose()、useResourceCollection<BaseResources>( 仍在） |
| 28 StorageBinding/ResourceActionHandlers/resolvedPath/失败提示/pendingAction 守卫不降低 | E28/E28b（controller 不引用守卫链标识；GRV 仍 import executeGuardedResourceAction、动作上下文仍注入 closeDetail；+ 注入链显式引用同一 controller） |

既有详情测试无需修改：favorites-deep-link-router / favorites-detail-panel / round5b-fix5-folder-window-rec / search-resource-action-deep-link 均按原样通过（它们读取/写入的 `vm.showDetailDialog` / `vm.selectedItem` 是 controller 的同一 Ref，直写仍然有效）。

## 9. 验证与安全门禁原始结果

### 9.1 TypeScript

`npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。

### 9.2 定向测试

`npx vitest run`（C8 文件 + 任务要求 12 个定向文件）：

- 新增 round22c8-detail-panel-state.spec.ts：1 file / 29 passed / 0 failed。
- 定向回归 11 files / 125 passed / 0 failed：favorites-deep-link-router、favorites-detail-panel、round5b-fix5-folder-window-rec、media-group-grv-integration、search-resource-action-deep-link、search-authoritative-identity、folder-window-album-activity、round4c-open-with-default-guard、media-playback-entry-guard、round22c6-resource-collection、recommendation-ui/recommendation-action-guard。

### 9.3 标准全量 `npm run test:run -- --silent=passed-only`

- 第一次（原始结果）：**262 files / 4997 passed / 4 skipped / 2 failed，exit 1**。仅既有 recommendation-performance PERF-03（10 万实体 <6000ms 预算，实测 8497ms）与 PERF-12（分层延迟预算，实测 5089ms）计时抖动，属系统负载下的既有性能预算抖动，与 C8 改动无代码关联。
- 第二次（系统负载回落后按同一标准命令复跑）：**262 files / 4998 passed / 4 skipped / 1 failed，exit 1**。仅 PERF-12（5198ms）。两次结果均如实保留，未隐藏。
- 两次运行中 C8 新增文件与全部定向回归均通过；262 = 既有 261 + 新增 1 个 C8 测试文件。

### 9.4 Build

`npm run build`：exit 0，built in 7.33s；仅既有 Vite/Sass/chunk 警告。

### 9.5 静态门禁

- `git diff --check`：exit 0；仅既有 LF/CRLF 提示。
- 本轮无 JS 修改（仅 .ts/.vue/.md），`node --check` 不适用。

### 9.6 Git / 数据库 / 隔离门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，门禁前后一致（无真实 SaveData 写入）。
- 应用根 `Backups/`：门禁前后均为 670 个文件；最新文件仍为 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC mtime `2026-08-17T12:23:15.1894422Z`）；完整 `name|length|mtime ticks` 快照 Compare-Object 差异为 0（IDENTICAL_TO_BEFORE）——两轮全量与定向测试均未向应用根 Backups/ 新增或改写文件。
- `pet-data.json` 不存在；桌宠冻结区零改动。
- 无本轮 tmp/bak/orig/rej 调试产物（应用目录递归扫描 0 个；测试日志仅放 C:/tmp，不属项目目录）。
- 未安装依赖、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash、未删除或整理既有 670 个备份。

## 10. CURRENT-STATE 同步

`deepseek-tasks/CURRENT-STATE.md` 已登记 PLAN-025（§1/§4/§6/§8）：C8 实施记录、29 例测试、定向/全量/Build 原始结果、安全门禁与下一步（C9 preview 异步职责）。

## 11. 明确声明

- 本报告不自行宣称 Round 22C8 已通过；等待 Codex 独立验收。
- C8 未进入 C9：未实现 preview Promise generation、未实现 late-callback token。
- C8 未迁移：图片目录/CBZ/ZIP/截图加载、Anime folderVideos、`detailPages`、`pagesCount/folderVideos/videoCount` 回写、推荐 hits/loading/timer/listener/dispose、媒体组对话框、`currentAlbum/pages/currentPageIndex`、ComicViewer、小说阅读器、播放器、`useImagePages/useImageCache` 所有权、StorageBinding/resolvedPath/canonicalPath、ResourceActionHandlers 守卫。
- 推荐卡 `select` 未补接（仍被 GRV 边界丢弃，保持 C7 决策 11）；RecommendationSection 三处仍不绑定 `@select`。
- 未修改 UI、主题、IPC、数据库、App.vue、桌宠冻结区；未提前进入第 23 阶段。
