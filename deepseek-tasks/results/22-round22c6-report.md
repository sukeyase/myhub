# 第 22 阶段 Round 22C6 实施报告 — GenericResourceView 资源集合加载状态域第一小片

报告日期：2026-08-17
任务编号：GRM-P22C6-20260817-01
范围：仅从 GenericResourceView.vue 提取普通页面/文件夹窗口的资源读取、水合、loading/loaded 状态、刷新入口与异步晚到保护。
状态：**已实施，等待 Codex 独立验收；不自行宣称通过，不得进入 Round 22C7。**

---

## 1. 执行摘要

1. 新增 `src/composables/useResourceCollection.ts`：泛型 `useResourceCollection<T>`，成为普通页面（normal）/文件夹窗口（scoped）资源集合加载状态域的唯一实现。承接 `isLoadingData`、`hasLoadedData`、normal 的 `sqliteGetPageData` 读取、scoped 的 `folderChildren` 读取、两种模式的水合与 items 提交、scoped 成功提交后的保存器快照初始化回调、normal 成功提交后的筛选重建回调、初始加载与刷新入口，以及请求代次（generation）+ disposed 的旧请求晚到/dispose 后晚到保护。
2. `GenericResourceView.vue` 保留 `items` ref 作为现有模块共享适配输入，但资源加载路径对 items 的写入唯一位于新 composable；删除原 `loadData` 方法体；删除 onMounted 中重复的 scoped folderChildren 读取/水合/snapshot 实现（并保留 scoped 分支原有“提前 return，不加载文件夹列表/不消费深链/不注册主窗口监听”语义）；`reloadCurrentView` 改为薄适配（scoped 仅刷新当前文件夹直接子资源；normal 刷新资源后仍由 GRV 既有代码调用 `loadFolders` 与 `refreshFolderChildCounts`）；onBeforeUnmount 顶部新增 `collection.dispose()`（幂等）。
3. 未迁移筛选状态、分页、详情、CRUD、文件夹树、资源动作或查看器；未修改 App.vue、IPC、preload、electron 主进程、数据库、SaveManager、StorageBinding、批量导入协调器、收藏/分类/资源组/推荐、UI/样式/主题/国际化、桌宠冻结区、MASTER-PLAN。
4. 新增 `src/tests/round22c6-resource-collection.spec.ts`（25 例），覆盖任务要求 1~20 全部清单；未修改任何既有测试（7 个定向文件 + 标准全量验证通过，无需源码断言调整）。
5. 类型边界说明（唯一偏差，见 §4）：建议边界 `normalHydrator(row: unknown, index: number): T` 无法表达“未知类型行跳过”语义（既有测试 `search-authoritative-identity.spec.ts` PMH-05 断言普通页未知类型行被跳过而非失败），因此 `normalHydrator` 与 `scopedHydrator` 统一为 `T | null`（null=跳过该行）；normal 的 fromJSON 失败仍抛错（fail-fast），scoped 的 fromJSON 失败返回 null（跳过并继续）。

## 2. 实施内容

### 2.1 新增 src/composables/useResourceCollection.ts

- 导出 `ResourceCollectionApi`（最小 API：仅 `sqliteGetPageData` 与 `folderChildren`，生产为 `window.electronAPI`，测试为 typed mock）、`ResourceCollectionHydrator<T>`、`ResourceCollectionDeps<T>`（items: `Ref<T[]>`（Writable）、api、isElectronEnvironment、normalHydrator、scopedHydrator、onNormalCommitted、onScopedCommitted）、`ResourceCollectionController<T>`（isLoadingData / hasLoadedData / loadData / loadScoped / dispose）。
- normal 语义：缺 pageId 失败；非 Electron 或 API 缺失失败；只调用 `sqliteGetPageData`；`result.ok=false` 时以脱敏 message（或固定文案）失败；按每行真实 resourceType 多态水合并保持顺序；单行水合失败 fail-fast 且不提交半成品（items 写入发生在水合全部成功之后）；只有最新请求成功提交后才触发 `onNormalCommitted`。
- scoped 语义：缺 folderId 失败且不读取任何数据；只调用 `folderChildren`，绝不调用 `sqliteGetPageData`；单行水合失败跳过该行并继续；成功提交后触发 `onScopedCommitted`（由 GRV 回调执行保存器快照初始化，恰好一次/次提交）；不加载分类文件夹列表，不刷新整个分类；不触发 normal 回调。
- 并发与生命周期：`generation` 每次发起新请求递增；结果恢复后与发起时代次不一致即整体丢弃（不写 items/flags/回调）；旧请求失败被吞并（不覆盖新状态、不产生未处理拒绝）；`dispose()` 幂等（置 disposed、推进代次、loading/loaded 归零）；dispose 后的 pending 成功/失败均不得修改 items/flags 或执行回调；dispose 后再次 loadData/loadScoped 为安全无副作用 no-op。
- 安全：不输出原始数据库记录、本地路径或敏感错误堆栈；无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 虚假 interface / 宽泛索引签名（类型收窄使用 `in` 运算符 + typeof 守卫，零断言逃逸）。

### 2.2 GenericResourceView.vue 薄适配

- 新增 import `useResourceCollection`；在 `items` / `isElectronEnvironment` 定义之后实例化 `collection`（`useResourceCollection<BaseResources>`），注入：
  - `api: window.electronAPI ?? undefined`、`isElectronEnvironment: isElectronEnvironment.value`；
  - `normalHydrator`：`getResourceClassForItem(row)` 无匹配返回 null（跳过，保持 PMH-05）；fromJSON 失败 console.error（不输出原始记录）+ 抛错（fail-fast）；
  - `scopedHydrator`：无匹配返回 null；fromJSON 失败 console.error（不输出原始记录）+ 返回 null（跳过继续）；
  - `onNormalCommitted`：既有筛选重建逻辑（`filterComposable.extractAllFilters()` + setTimeout 推送 `publishFilterData`）；
  - `onScopedCommitted`：`scopedSaver.initSnapshots(committedItems)`；
  - `const isLoadingData = collection.isLoadingData`、`hasLoadedData` 别名（供既有统一深链 watcher 读取，行为不变）。
- 删除原 `loadData` 方法体（含 `ResourceClass && ResourceClass.fromJSON` 分支——真实页面配置恒有 fromJSON，该分支为死路径，水合唯一实现位于 composable 的 normalHydrator）。
- `reloadCurrentView` 薄适配：scoped 分支 `await collection.loadScoped(scope.folderId)`（缺 folderId 时静默 return，与既有一致）；normal 分支 `await collection.loadData(pageConfig.value?.id ?? '')` 后仍 `await loadFolders()`、`await refreshFolderChildCounts()`。
- onMounted：scoped 分支改薄调用 `await collection.loadScoped(scope.folderId)` 后 `return`（保留原有“不加载文件夹列表、不消费深链、不加载分页设置、不注册主窗口监听”语义）；normal 分支改薄调用 `await collection.loadData(pageId)`；错误 catch/log/rethrow 语义不变。
- onBeforeUnmount：顶部新增 `collection.dispose()`（幂等，作废旧请求防晚到写入）。

## 3. 新增测试映射（src/tests/round22c6-resource-collection.spec.ts，25 例）

| 任务要求 | 测试 | 断言要点 |
|---|---|---|
| 1 normal 成功读取/水合/顺序/一次提交 | “1:” | sqliteGetPageData 恰好一次且参数 games；顺序 g2,g1 保持；folderChildren 未调用；flags 结算；commit 一次 |
| 2 normal 缺 pageId | “2:” | rejects '没有 pageId'；不发起读取；items/flags 不变 |
| 3 normal API 不可用 | “3a:”“3b:” | api 缺失 / 非 Electron 均 rejects；不读取 |
| 4 normal result 失败 | “4:” | rejects 脱敏 message；不提交；flags 结算 |
| 5 normal 水合 fail-fast 不提交半成品 | “5:” | 第 2 行抛错；items 为空；commit 0 次 |
| 6 scoped 成功且只调用 folderChildren | “6:” | folderChildren({folderId}) 一次；sqliteGetPageData 未调用；顺序保持；commit 一次 |
| 7 scoped 单行水合失败跳过并继续 | “7:” | 中间行跳过；结果 a,c；commit 只含有效行 |
| 8 scoped result 失败 | “8:” | rejects 脱敏 message；不提交 |
| 9 scoped 缺 folderId 不读取 normal 数据 | “9:” | rejects '没有 folderId'；folderChildren/sqliteGetPageData 均未调用 |
| 10 normal commit 回调一次 | “10:” | 单次加载 1 次、连续两次各 1 次 |
| 11 scoped 不触发 normal 回调 | “11:” | normalCommitted 0 次、scopedCommitted 1 次 |
| 12 A 旧/B 新乱序只有 B 生效 | “12:” | deferred 门控：B 先完成提交；A 晚到不覆盖 items/flags/回调 |
| 13 旧请求失败不覆盖 B | “13:” | A 晚到失败被丢弃；pA resolve 无未处理拒绝；B 状态保留 |
| 14 pending 后 dispose 无晚到副作用 | “14a:”“14b:” | 成功/失败晚到均不写 items/flags/回调，且无未处理拒绝 |
| 15 重复 dispose 幂等 | “15:” | 重复 dispose；此后 loadData/loadScoped 无副作用 |
| 16 真实 GRV normal 挂载走新入口 | “16:” | 真实挂载：sqliteGetPageData 一次；顺序水合；filter-data-updated 提交回调触发；folderChildren 未调用 |
| 17 真实 folder-window 只读取直接子资源 | “17:” | folderChildren({folderId:'fw-1'}) 一次；sqliteGetPageData/folderList 未调用；scopedSaver 快照恰好一次（挂载无保存；改一条后保存只写一条新值） |
| 18 normal reload 仍刷新资源/文件夹/子计数 | “18:” | onImported → sqliteGetPageData +1、folderList +1、folderChildren（子计数）+1 |
| 19 scoped reload 不加载整个分类/文件夹列表 | “19:” | onImported → 仅 folderChildren +1（fw-1）；sqliteGetPageData/folderList 全程 0 |
| 20 源码所有权门禁 | “20a~20d” | GRV 无 loadData 方法体、无 window.electronAPI 直读、无 items.value = converted；薄适配断言；composable 无 ResourceClass/filterComposable/scopedSaver/defineComponent 复制 |

## 4. 类型边界说明（需 Codex 知悉的唯一定义调整）

- 任务建议边界为 `normalHydrator(row: unknown, index: number): T`。真实迁移中发现既有测试 `search-authoritative-identity.spec.ts` PMH-05（“未知类型行跳过（不静默降级成页面主类）”）断言普通页数据中存在未知 resourceType 行时该行被跳过且已知行正常水合；`T` 返回值无法表达“跳过”，因此 `normalHydrator` 与 `scopedHydrator` 统一采用 `(row: unknown, index: number) => T | null`（null=跳过）。
- 行为保持验证：normal 的未知类型行返回 null 由 composable 跳过（等价原 `if (!rowClass) continue`）；normal 的 fromJSON 失败抛错（等价原 catch→log→throw，fail-fast）；scoped 的 fromJSON 失败返回 null（等价原 catch→log→skip）。PMH-05 在本轮标准全量中继续通过。
- 未修改任何既有测试源码断言；未清理本轮范围外的 GRV 历史 any。

## 5. 验证结果（本轮真实命令输出）

- TypeScript：`npx tsc --noEmit --pretty false` → exit 0，0 diagnostics。
- 新测试：`round22c6-resource-collection.spec.ts` → 25/25 passed。
- 定向测试（7 files / 152 passed / 0 failed）：round22c6-resource-collection 25 + round3-navigation 42 + generic-resource-folder-guard 10 + folder-window-scoped-view 8 + round22c5-app-usage-tracking 18 + round22c4-background-tasks 43 + data-root-isolation 6。
- 标准全量 `npm run test:run -- --silent=passed-only`：261 files / 4968 passed / 4 skipped / **2 failed**——仅既有 `recommendation-performance` PERF-03（6287ms）与 PERF-12（6593ms vs 6000ms 预算）计时抖动，与既往各轮记录一致；单独复跑该文件 **14/14 passed**（非本轮引入）。
- Build：`npm run build` → exit 0，built in 6.73s；仅既有 Vite/Sass deprecation 与 chunk 警告。
- `git diff --check` → exit 0；只有既有 LF/CRLF 提示，无 whitespace error。
- 本轮无新增/修改 JavaScript 文件（仅 .ts/.vue/.md），`node --check` 不适用。
- 新文件类型逃逸复扫：`useResourceCollection.ts` 与 `round22c6-resource-collection.spec.ts` 的 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 宽泛索引签名扫描仅命中说明禁令的注释，代码零逃逸。
- GRV 加载所有权复扫：无 `async function loadData()`、无 `window.electronAPI.sqliteGetPageData`、无 `window.electronAPI.folderChildren`、无 `items.value = converted`；`scopedSaver.initSnapshots` 仅存在于 onScopedCommitted 回调；加载路径 items 写入唯一位于新 composable。

## 6. Git / 数据库 / 隔离门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，完全符合基线。
- 测试全程 typed mock / 内存状态，未访问真实 SaveData；`pet-data.json` 不存在；应用目录无 .tmp/.bak/.orig 产物。
- 未执行依赖安装（无 npm install/npm ci；test:run 的 pretest rebuild:node 为既有标准命令一部分）、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash。
- 未触碰桌宠冻结区；未修改 MASTER-PLAN。

## 7. 修改文件清单

- 新增：`src/composables/useResourceCollection.ts`、`src/tests/round22c6-resource-collection.spec.ts`、`deepseek-tasks/results/22-round22c6-report.md`（本报告）。
- 修改：`src/components/GenericResourceView.vue`（薄适配）、`deepseek-tasks/CURRENT-STATE.md`（新增 PLAN-021 记录）。
- 未修改任何既有测试、App.vue、IPC/preload/electron 主进程、数据库、SaveManager、StorageBinding、批量导入协调器、收藏/分类/资源组/推荐、UI/样式/主题/国际化、桌宠冻结区、MASTER-PLAN。

## 8. 未完成项与下一轮边界

- Round 22C6 尚未经 Codex 验收；本报告不自行宣称通过。
- 下一轮仅执行 Round 22C6 验收；若验收提出阻断，只修 C6 范围内问题（新 composable / GRV 薄适配 / 测试 / 文档）。
- 不得进入 Round 22C7；不得迁移筛选状态、分页、详情面板、CRUD、文件夹树、资源动作、媒体查看器或 App 状态域。