# 第23阶段｜批量导入扫描源选择与上下文安全重试契约修订设计

- 日期：2026-08-24
- 编号：23B-02 返工设计（只读设计，不实施代码）
- 性质：修订权威设计与冻结边界；ACCEPT-092 已证明“Round 23B 全程冻结 coordinator”与目标行为冲突，本设计以新契约取代该冻结边界，不得再假装现有契约能完成全部目标。
- 验收前 HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- 上游结论：ACCEPT-091 通过（23B-01）；ACCEPT-092 不通过（23B-02），阻断见 §1。
- 交付范围：仅新增本报告，并同步 `deepseek-tasks/MASTER-PLAN.md` 与 `deepseek-tasks/CURRENT-STATE.md`。**未修改任何生产代码、测试代码、样式、locales、Electron/IPC、数据库、package.json/lockfile/tsconfig。**

---

## 0. 结论摘要（先给唯一方案）

1. **上下文安全重试**：coordinator 的 `ActiveOp`（私有）在操作开始即持有**不可变 `ResourcePageImportContext` 引用**与**不可变目标快照 `targetContext`**。新增 `retryScan()` 只读 `currentOp.context` / `currentOp.targetContext` / `currentOp.source`，**绝不**再经 `getRegisteredContext(pid)` 或 `state.targetFolderContext` 替换。重试**直接重扫原 source**，不重新弹目录选择。重试不递增 operationId、不触发 cleanup、不提前释放锁。
2. **真实扫描 warnings**：`CoordinatorState` 新增 `scanWarnings: ImportWarning[]`。顶层 warnings（PERMISSION_DENIED / READ_DIR_ERROR / SYMLINK_SKIPPED）与成功 candidates 同屏展示；**绝不把顶层 warning 伪造成 candidate.warning**。
3. **文件与文件夹源选择**：新增 `selecting-source` phase 与 `chooseSource(kind)`。文件夹走既有 `selectFolder` + `scanImportCandidates`；单文件走既有 `selectFileWithExtensions` + **新增窄 IPC `build-single-file-import-candidate`** 生成权威 candidate。**禁止 renderer 凭文件名伪造可信 candidate**。
4. **返回上一步**：新增 `back()` 真实状态转换（不是关闭）。`importing` 阶段禁止返回/关闭/ESC/遮罩。Back 与 Close/ESC/遮罩的区分见 §10。
5. **重复冲突解释**：采用**扫描后只读 preflight 冲突分类**（唯一方案）。复用 `BatchImportService` 的路径规范化与 existingItems，不复制第二套重复判断、不提前写数据库、移动硬盘缺盘不被误判为重复。
6. **资源分组**：**不允许第二次选目录**。分组步骤消费本次 `source.rootPath`（经新增窄 IPC `media-group-authorize-scan-root` 铸 rootToken）+ 本次 operationId。分组确认属于**独立媒体组写入**（非 executeBatchImport 事务），必须显式声明。
7. **冻结边界修订**：coordinator 状态机、`types/batch-import.ts`、两条窄 IPC、`BatchImportService` 的**只读 preflight 函数**（不改写入/事务语义）、媒体组 root 授权窄 IPC，全部加入 23B-02 返工白名单。仍冻结：`App.vue`、GenericResourceView 架构、数据库/仓储/迁移、`executeBatchImport` 最终写入与事务语义、主题/首页/分类/详情/推荐、桌宠、fun-ui、package.json/lockfile/tsconfig。

---

## 1. 现状审计结论（逐文件、逐阻断对照真实代码）

### 1.1 上下文安全重试（阻断 1）

**真实事实（已逐行核对）：**

- `GenericResourceView.vue:1779-1797` 用 `registerPageContext(_pageIdForContext, {...})` 注册的是**页面长期通用 context**；其 `targetFolderContext` 仅在 `isFolderWindow` 时为 `{ targetFolderId: folderWindowScope.folderId, syncFolderTags:false, folderTags:[] }`，普通页面为 `null`。
- 一次性 `openForResourcePage` 参数携带具体 `targetFolderContext` 的调用点共三处：展开文件夹导入（`GRV:1115-1129`）、创建文件夹后自动导入（`GRV:1231-1243`）、工具栏当前文件夹导入（`GRV:4402-4418`，经 `resolveImportFolderTarget()`，`GRV:1142-1151`）。
- `useBatchImportCoordinator.ts:241-275` 的 `openForRP` 在操作开始即把 `ctx` 存入 `currentOp.context`，并把 `ctx.targetFolderContext` 深拷贝为 `currentOp.targetContext`（`snapshotTargetContext`，`folderTags` 数组复制）。**coordinator 其实已经持有正确的当前操作 context 快照。**
- 缺陷在消费侧：`BatchImportDialog.vue:385-397` 的 `handleRetryScan()` 用 `getRegisteredContext(pid)`（页面注册表通用 context）替换了当前操作 context，再 `close()` + `openForResourcePage(通用ctx)`。真实链中二者不是同一对象，导致 `targetFolderContext`/`syncFolderTags`/`folderTags` 丢失。

**设计结论：**

- 不新增第二份业务 context；**继续用 coordinator 已经持有的 `ActiveOp.context` + `ActiveOp.targetContext` 作为唯一当前操作上下文**。
- 新增 `retryScan()` 直接复用 `currentOp`，不碰 `reg`、不碰 `state.targetFolderContext`。
- 目标归属在 `confirm` 时仍只读 `op.targetContext`（现有 v10 语义），`state.targetFolderContext` 降级为仅供 UI 展示的只读镜像。

### 1.2 真实扫描 warnings（阻断 2）

**真实事实：**

- `electron/services/import-scanner.js:308-320` `buildCandidate` 恒 `warning: null`。
- 真实告警写入顶层 `warnings[]`：`safeReadDir`（`:252` PERMISSION_DENIED、`:261` READ_DIR_ERROR）、`scanDirectoryLevel`（`:357` SYMLINK_SKIPPED），每条含 `{ code, message, path: sanitizeWarningPath(rel) }`。
- `scanImportCandidates` 成功返回 `{ success:true, candidates, warnings }`（`:474-478`）。
- `useBatchImportCoordinator.ts:268`、`:345` 只保存 `sr.candidates`，**丢弃 `sr.warnings`**。
- 现有测试 `round23-batch-import-scan-conflict-grouping.spec.ts:221`、`:240` 直接向 candidate 注入 `warning`，是生产扫描器不会产生的不可达夹具。

**设计结论：**

- `CoordinatorState` 新增 `scanWarnings: ImportWarning[]`，每次扫描成功用 `sr.warnings`（真实结构）替换。
- 顶层 warning 在候选列表上方作为“扫描告警”区域展示，与成功 candidates 同时可见；部分失败时成功候选**必须继续可选**。
- `candidate.warning` 恒为 `null`，UI 不再把它当作顶层告警的替代（`BatchImportConflictBadge` 的 `warning` 分支改为只读顶层 `scanWarnings`，不再依赖 candidate.warning）。

### 1.3 文件与文件夹源选择（阻断 3）

**真实事实：**

- `useBatchImportCoordinator.ts:262` 与 `:339` 在 `openForRP` / `onTPS` 内**立即调用 `a.selectFolder()`**，没有独立“选择源”步骤。
- `preload.js` 可用 API：`selectFolder()`（返回 `{success,path|error}`）、`selectFileWithExtensions(filters, defaultPath, title)`（返回 `string|null`）、`selectExecutableFile()`/`selectVideoFile()`/`selectImageFile()`/`selectAudioFile()`/`selectNovelFile()`（均返回 `string|null`）。
- `electron/services/import-scanner.js:221-242` `normalizeAndValidateRoot` 要求 rootDir **必须是目录**（否则 `NOT_A_DIRECTORY`）。因此 `scanImportCandidates` **只接受 rootDir（目录）**，不接受单文件。

**设计结论：**

- 新增 `selecting-source` phase 与 `chooseSource(kind: 'file'|'folder')`。
- 文件夹：`selectFolder()` → `scanImportCandidates({ rootDir: path, ... })`（现状语义，仅把“选择”从扫描中拆出）。
- 单文件：`selectFileWithExtensions(filters)` 取回路径字符串 → **新增窄 IPC `build-single-file-import-candidate`** 由主进程做 realpath/stat/isFile/扩展名校验并生成权威 `ImportCandidate`。renderer 不自行拼 candidate、不自行判扩展名/suggestedResourceType/规范路径。
- 单文件扩展名、suggestedResourceType、规范路径、安全校验**全部由主进程 import-scanner 负责**（复用 `getExtension`/`getSuggestedResourceType`/`matchesExtension`/`computeRelative`）。
- 取消选择（`selectFolder` 返回 `success:false` 或 `selectFileWithExtensions` 返回 `null`）→ 停留在 `selecting-source`，不写任何状态，可再次选择或关闭。

### 1.4 返回上一步（阻断 4）

**真实事实：**

- coordinator 公开 API 无 `back`；`BatchImportDialog` 的“返回”与“取消/关闭”同为 `handleCancel → emit close → coordinator.close()`（`BatchImportDialog.vue:368-373`）。
- `close()` 直接 `dispOp(currentOp)`（完整释放 + cleanup + 状态重置），因此“返回”被等同于“关闭”。

**设计结论：**

- 新增 `back()`：状态转换，不清 currentOp、不跑 cleanup。详见 §10。

### 1.5 重复冲突解释（阻断 5）

**真实事实：**

- `BatchImportService.executeBatchImport`（`:255-428`）在**确认写入后**才产生 `duplicateInDB`（`:276-283`，经 `buildExistingPathSet` + `normalizePathForComparison`）与 `duplicateInBatch`（`:286-293`，经 `batchPathSet`）。
- `BatchImportConflictBadge.vue:12-16` 只用 `candidate.warning`（不可达）与 `suggestedResourceType===null`（`kind==='file'`）当“不支持”，无法表达重复。

**设计结论（唯一方案）：扫描后只读 preflight。** 详见 §9。放弃“把重复解释留到摘要”的理由：该方案会把 23B-02 验收目标从“扫描冲突解释”降级为“只到摘要”，与 F-02 验收条目“返回、取消、重试、部分失败和重复导入说明齐备”冲突，且 ACCEPT-092 已明确把“扫描期无重复判定”列为 P1。

### 1.6 资源分组与本次扫描的关系（阻断 6）

**真实事实：**

- `BatchImportGroupingStep.vue:96` 再调 `mediaGroupSelectScanRoot()`，让用户**重新选目录**；`startMgScan` 后走 `mediaGroupStartScan({ pageId, rootToken })`。
- `media-group-handlers.js:198-223` `media-group-start-scan` **拒绝 renderer 传 `rootPath`/absolutePath`**，只接受 `rootToken`（由 `media-group-select-scan-root` 铸成，绑定 sender + realpath）。
- `media-group-confirm-candidates`（`:227-374`）是**独立 DB 事务**（自建 session、TOCTOU、fingerprint、StorageBinding、独立 broadcast），与 `executeBatchImport` 无关；其 `sourceOpId` 由 UI 每次 `crypto.randomUUID()`（`BatchImportGroupingStep.vue:139`），无 generation 绑定。

**设计结论：**

- **不允许第二次选目录。** 新增窄 IPC `media-group-authorize-scan-root`（对本次 `source.rootPath` 铸 rootToken，镜像 `normalizeAndValidateRoot` 校验），分组步骤用它替换 `mediaGroupSelectScanRoot`。
- 分组建议必须与本次候选属于**同一扫描根**（同一 `source.rootPath` realpath）和**同一 operationId**。
- 分组确认属于**独立媒体组写入**（非批量导入事务）；见 §15。

---

## 2. 修订后的权威冻结边界

> 本设计**修订** `23-core-home-information-architecture-design-v2.md`（PLAN-041-v2）§5.2.1 与 §5.7 中“`useBatchImportCoordinator` 状态机与 `BatchImportService` 语义在整个 Round 23B 保持不变”及 23B-02“另加 `BatchImportService` 的扫描与冲突判定逻辑”的陈旧约束。依据 MASTER-PLAN §3“若内容冲突，以本文件与 CURRENT-STATE.md 为准”，本修订写入 MASTER-PLAN 与 CURRENT-STATE 生效；PLAN-041-v2 相关文字作为历史证据保留原样，不再作为 23B-02 返工的约束。

**放开（加入 23B-02 返工白名单）：**

| 文件 | 修改目的 |
|---|---|
| `src/composables/useBatchImportCoordinator.ts` | 新增 `selecting-source` phase、`chooseSource`、`retryScan`、`back`、`source`/`scanWarnings`/`conflicts`/`operationUuid` 状态、`ActiveOp.entry/source` 私有字段与 `scanLock` 并发锁 |
| `src/types/batch-import.ts` | 新增 `ImportSourceDescriptor`、`ImportSourceKind`、`CandidateConflict`/`CandidateConflictKind`、`ImportFileCandidateOptions`/`ImportFileCandidateResult`（`ImportWarning`/`ImportScanResult` 已存在，不动） |
| `src/services/BatchImportService.ts` | 仅新增纯只读 `preflightImportConflicts`；**不改 `executeBatchImport` 及其写入/事务/回滚语义** |
| `electron/services/import-scanner.js` | 新增 `buildSingleFileCandidate(options)`（纯函数，复用 `getExtension`/`getSuggestedResourceType`/`matchesExtension`/`computeRelative`） |
| `electron/ipc/import-scanner-handlers.js` | 新增 `build-single-file-import-candidate` 窄 IPC（`secureHandle` + 脱敏） |
| `electron/ipc/media-group-handlers.js` | 新增 `media-group-authorize-scan-root` 窄 IPC（复用 `rootToken.createRootToken`） |
| `electron/preload.js` | 新增 `buildSingleFileImportCandidate`、`mediaGroupAuthorizeScanRoot` 两个 preload 方法 |
| `src/global.d.ts` | 为上述两个 API 增补类型声明 |
| `src/components/BatchImportDialog.vue` | 重排为：源选择 → 扫描 → 候选/冲突/分组；新增 `source`/`scanWarnings`/`conflicts` 消费；重试/返回改调 `coordinator.retryScan()/back()` |
| 新增 `src/components/batch-import/BatchImportSourceStep.vue` | 文件/文件夹源选择步骤 UI |
| 修改 `src/components/batch-import/BatchImportScanStep.vue` | 扫描中显示真实 `source.displayPath`（不再空串） |
| 修改 `src/components/batch-import/BatchImportConflictBadge.vue`、`BatchImportConflictList.vue` | 改读 `coordinator.state.conflicts` + 顶层 `scanWarnings`，不再依赖 candidate.warning |
| 修改 `src/components/batch-import/BatchImportGroupingStep.vue` | 取消第二次选目录；改用 `mediaGroupAuthorizeScanRoot(source.rootPath)` + `operationUuid` 作 sourceOpId + operationId generation 守卫 |
| `src/styles/components/batch-import-overlay.scss` | 源选择步骤、扫描告警区、重复冲突标签的流程级类 |

**仍冻结（不得修改）：**

- `src/App.vue`（全程）
- `GenericResourceView.vue` 架构（其四处 `openForResourcePage` 调用点与 `registerPageContext` 均**不改**；coordinator 修复后这些调用点天然受益，无需动 GRV）
- 数据库、仓储与迁移（`electron/database/**`、`migration-*.js`）
- `executeBatchImport` 的最终写入与事务语义（`BatchImportService.ts` 中 `executeBatchImport`/`createResourceFromCandidate`/`buildExistingPathSet`/`normalizePathForComparison` 等既有函数不改）
- 主题、首页、分类中心、详情栏、推荐
- 桌宠（`shared/pet-layout.json`、`electron/window/pet-window.js`、`electron/preload/pet-preload.js`、`src/components/pet/**`、`src/composables/pet/**`、`src/config/petActivity.ts`）
- `src/fun-ui`（既有脏嵌套工作区）
- `package.json`、lockfile、`tsconfig`

---

## 3. 修订后的 CoordinatorPhase 联合类型

```ts
export type CoordinatorPhase =
  | 'idle'
  | 'selecting-target'       // 全局入口：目标分类选择（宿主覆盖层）
  | 'navigating-to-target'   // 全局入口内部过渡：导航 + 等待页面 context（不渲染源选择）
  | 'selecting-source'       // 选择“文件或文件夹”源（新增）
  | 'scanning'               // 文件夹扫描中（不确定进度）
  | 'selecting-candidates'   // 候选/冲突/分组选择
  | 'importing'              // 导入中（锁定）
  | 'summary'                // 结果摘要
```

说明：`navigating-to-target` 保留为全局入口专用内部过渡态，仅 `onTargetPageSelected` 经过，UI 不渲染独立步骤；单文件选择**不经过 `scanning`**（`buildSingleFileImportCandidate` 是 stat 级校验，直接进入 `selecting-candidates`）。

---

## 4. 修订后的 CoordinatorState 字段表

| 字段 | 类型 | 语义 | 何时清空/替换 |
|---|---|---|---|
| `visible` | `boolean` | 覆盖层可见 | close/reset |
| `phase` | `CoordinatorPhase` | 当前阶段 | 每次转换 |
| `operationId` | `number` | 单调操作代次（generation） | 新操作 `nop()` 递增；close/__reset 归零 |
| `operationUuid` | `string` | 每操作稳定 UUID（媒体组 `sourceOpId` 与晚到失效用） | 新操作 mint；close 清空 |
| `targetPageId` | `string` | 目标分类 pageId | close；back→selecting-target 清空 |
| `availablePages` | `Array<{id;name;icon;resourceTypes}>` | 全局入口目标页 | openFromGlobal 设置；close 清空 |
| `source` | `ImportSourceDescriptor | null`（新增） | 已选源（kind/displayPath/rootPath/filePath/fileCandidate） | chooseSource 设置；close 清空；back→selecting-target 清空；back→selecting-source 保留 |
| `candidates` | `ImportCandidate[]` | 扫描候选 | open/scan/retry 替换；close 清空；back→selecting-source 清空 |
| `scanWarnings` | `ImportWarning[]`（新增） | 顶层扫描告警 | scan/retry 成功用 `sr.warnings` 替换；close 清空；back→selecting-source 清空 |
| `conflicts` | `CandidateConflict[]`（新增） | 扫描后只读 preflight 冲突分类（与 candidates 一一对应） | scan/retry 成功重算；close 清空；back→selecting-source 清空 |
| `rootPath` | `string` | 扫描根（`source.rootPath` 的展示镜像，confirm 仍从 `op.source` 取权威值） | scan/retry 设置；close 清空；back→selecting-source 清空 |
| `loading` | `boolean` | 扫描/导入进行中 | 阶段转换 |
| `showSummary` | `boolean` | 摘要可见 | open 重置；confirm 置 true；close 清空 |
| `summary` | `BatchImportSummary | null` | 导入摘要 | open 重置；confirm 写入；close 清空 |
| `targetFolderContext` | `{...} | null` | **仅供 UI 展示的只读镜像**（权威归属在 `op.targetContext`） | open 设置镜像；close 清空 |
| `mgPageId` | `string` | 媒体组 pageId | open 设置；close 清空 |
| `scanError` | `string` | 扫描错误 | scan/retry 前清空，失败写入；close 清空 |
| `importError` | `string` | 导入错误 | open 重置；confirm 失败写入；close 清空 |

---

## 5. 当前操作内部结构（公开 / 私有）

```ts
// 私有（不暴露给组件）
interface TargetContextSnapshot {
  targetFolderId?: string
  syncFolderTags?: boolean
  folderTags?: string[]   // 深拷贝，见 snapshotTargetContext
}

interface ActiveOp {
  opId: number
  opUuid: string                    // 每操作稳定 UUID（nop() 内 mint）
  entry: 'global' | 'resource'      // 决定 back() 在 selecting-source 的落点
  pageId: string
  resourceType: string
  context: ResourcePageImportContext | null   // 当前操作不可变 context 快照（openForRP 入参 / onTPS waitForPC 解析结果）
  targetContext: TargetContextSnapshot | null // 不可变目标快照（confirm/分组只读它）
  source: ImportSourceDescriptor | null       // 本次已选源（chooseSource 写入；retry 复用）
  cleanupOnce: { count: number; run(): void } // 异常安全一次性 cleanup（makeCO）
}
```

- **公开**：`state`（`CoordinatorState`）与下述方法。
- **私有**：`currentOp`、`active`、`cfLocked`、`importing`、`scanLock`（新增）、`opIdC`、`reg`、`waiters`、`gN`。
- **关键不变式**：对任一活动操作，`currentOp.context` 在操作生命周期内**只被赋值一次**（openForRP 入口或 onTPS 解析 context 时），其后 `retryScan/confirm/back` 只读它，**绝不再读 `reg`**。`reg` 仍保留，仅供 `onTargetPageSelected` 的 `waitForPC` 在新操作启动时解析 context，不参与既有操作的上下文替换。

---

## 6. 公开方法签名与规则

```ts
// —— 新增 ——
function chooseSource(kind: ImportSourceKind): Promise<boolean>
function retryScan(): Promise<boolean>
function back(): boolean

// —— 已有（语义微调） ——
function openForResourcePage(ctx: ResourcePageImportContext): Promise<boolean>
function openFromGlobal(pages: Array<{ id: string; name: string; icon: string; resourceTypes: string[] }>): Promise<boolean>
function onTargetPageSelected(opts: { pageId: string; navigateTo: (id: string) => void | Promise<void> }): Promise<boolean>
function confirm(sc: ImportCandidate[], ct: string[]): Promise<BatchImportSummary | null>
function close(): void
function registerPageContext(pageId: string, ctx: ResourcePageImportContext): () => void
function getRegisteredContext(id: string): ResourcePageImportContext | undefined
```

### 6.1 chooseSource(kind)

- **前置**：`phase === 'selecting-source'`，`currentOp !== null`，`currentOp.context !== null`，`!importing`，`!scanLock`，`currentOp.opId === state.operationId`。
- `kind === 'folder'` 成功路径：`selectFolder()` → `{success,path}`；`path` 写入 `currentOp.source = { kind:'folder', displayPath: path, rootPath: path, filePath: null, fileCandidate: null }`；置 `phase='scanning'、loading=true、scanError=''、candidates=[]、scanWarnings=[]、conflicts=[]`；`scanImportCandidates({ rootDir: path, strategy, extensions, recursive:true })` → 成功写 `candidates`、`scanWarnings=sr.warnings`、`rootPath=path`、重算 `conflicts`（preflight），`phase='selecting-candidates'`；失败写 `scanError`，`phase='selecting-candidates'`（可重试态）。
- `kind === 'file'` 成功路径：`selectFileWithExtensions(filters, null, title)` → `string|null`；`null` 即取消（失败态：停留 selecting-source，返回 false）；`string` → `buildSingleFileImportCandidate({ filePath, strategy, extensions })` → `{success:true,candidate}` 则 `currentOp.source = { kind:'file', displayPath: filePath, rootPath: dirname(filePath), filePath, fileCandidate: candidate }`，`candidates=[candidate]`、`scanWarnings=[]`、`conflicts`（preflight，单元素）、`phase='selecting-candidates'`；`{success:false}` 则写 `scanError=code/message`，停留 selecting-source（可换文件或返回/关闭）。
- **幂等/并发**：`scanLock` 在进入扫描前置 true、settle 后置 false；期间再次 `chooseSource` 直接返回 false。异步结果落地前校验 `state.operationId === capturedOpId`，否则丢弃。
- **失败态**：选择取消/不支持扩展/IPC 异常都**不释放操作、不跑 cleanup**，仅停留在 selecting-source 或写入 `scanError`。

### 6.2 retryScan()

- **前置**：`phase === 'selecting-candidates'` 且 `scanError !== ''`（可重试态），`currentOp !== null`，`currentOp.context !== null`，`currentOp.source !== null`，`!importing`，`!scanLock`，`!cfLocked`。
- **行为**：**不重新选择原扫描源**，直接重扫 `currentOp.source`。`folder` → `scanImportCandidates({ rootDir: source.rootPath, ... })`；`file` → 重新 `buildSingleFileImportCandidate({ filePath: source.filePath, ... })`（文件可能已变，重新校验是正确行为）。
- **上下文保持**：只读 `currentOp.context`（pageId/resourceType/existingItems/saveData/notify/onCleanup/onImported）与 `currentOp.targetContext`（targetFolderId/syncFolderTags/folderTags），不经 `getRegisteredContext`。`mgPageId` 只读 `currentOp.context.mgPageId || currentOp.pageId`。
- **operationId / 锁 / cleanup**：不递增 operationId（同一操作）；`scanLock` 置 true 期间重复 `retryScan` 直接返回 false；**不调用 cleanup**；成功/失败后 `phase='selecting-candidates'`，`candidates/scanWarnings/conflicts` 按结果替换。
- **幂等/并发**：连续两次 `retryScan` 只形成**一个扫描操作**（`scanLock` 守卫 + generation 校验）。晚到的旧 operationId 结果不覆盖新状态。

### 6.3 back()

- **前置**：`phase ∈ { 'selecting-source', 'selecting-candidates' }`，`!importing`。
- **selecting-candidates → selecting-source**：保留 `currentOp`（context/targetContext/source/opId/opUuid/cleanupOnce 均不动）；清空 `candidates`、`scanWarnings`、`conflicts`、`scanError`、`rootPath`（source 保留，供源选择步骤显示“当前已选”）；`phase='selecting-source'`。
- **selecting-source**：
  - `currentOp.entry === 'global'` → `phase='selecting-target'`；保留 `availablePages`；清空 `source`、`targetPageId`、`mgPageId`、`candidates/scanWarnings/conflicts/rootPath/scanError`；释放已解析 context（`currentOp.context = null`、`currentOp.cleanupOnce = makeCO(null)`），使 `onTargetPageSelected` 可再次 `waitForPC`。
  - `currentOp.entry === 'resource'` → 等价 `close()`（返回资源页；cleanup 恰一次）。
- **禁止**：`idle/selecting-target/navigating-to-target/scanning/importing/summary` 下 `back()` 返回 false（no-op）。

### 6.4 已有方法语义微调

- `openForResourcePage`：`active` 检查后 `nop()`（mint opId + opUuid），`currentOp = { entry:'resource', context: ctx, targetContext: snapshot, source: null, cleanupOnce: makeCO(ctx.onCleanup) }`，**`phase='selecting-source'`（不再立即 selectFolder/scan）**，其余状态初始化不变。
- `onTargetPageSelected`：导航 + `waitForPC` 解析 context 后，`currentOp.entry='global'`、`op.context=ctx`、`op.cleanupOnce=makeCO(ctx.onCleanup)`、`op.targetContext=snapshot(ctx.targetFolderContext)`，**`phase='selecting-source'`（不再立即 selectFolder/scan）**。
- `confirm`：不变（继续只读 `op.targetContext` 与 `op.context`，v10/v11 语义保留）；唯一微调：`req.rootPath` 改从 `op.source?.rootPath ?? state.rootPath` 取（二者等价，显式化）。
- `close`：`importing` 时拒绝；否则 `dispOp(currentOp)`（cleanup 恰一次 + waiter 取消 + 锁释放 + 状态重置）。
- `registerPageContext/getRegisteredContext`：保留原样（仅供 onTPS 的 waitForPC）；**不再被重试路径使用**。

---

## 7. source descriptor 可信结构（§五.6）

```ts
export type ImportSourceKind = 'file' | 'folder'

export interface ImportSourceDescriptor {
  /** 源类型 */
  kind: ImportSourceKind
  /** 用户在系统对话框选择的原始路径（仅展示与重新选择用，不参与权威判断） */
  displayPath: string
  /** 权威扫描根：
   *  - folder：所选文件夹绝对路径
   *  - file：所选文件的父目录绝对路径（scanImportCandidates 的 rootDir 语义）
   */
  rootPath: string
  /** 仅 file：所选文件绝对路径；folder 为 null */
  filePath: string | null
  /** 仅 file：主进程 buildSingleFileImportCandidate 生成的权威候选；folder 为 null */
  fileCandidate: ImportCandidate | null
}
```

信任边界：`displayPath`/`filePath` 只是 renderer 从受信对话框拿到的字符串；**权威 candidate、扩展名、suggestedResourceType、relativePath、kind 一律由主进程生成**。renderer 绝不把 `filePath` 自己包装成 `ImportCandidate`。

---

## 8. scanWarnings 真实结构（§五.7）

```ts
// 已存在于 src/types/batch-import.ts，无需改动
export interface ImportWarning {
  code: string     // 'PERMISSION_DENIED' | 'READ_DIR_ERROR' | 'SYMLINK_SKIPPED'
  message: string  // 脱敏文案
  path?: string    // sanitizeWarningPath 产物：深层路径显示为 '...\parent\last'
}
```

- `CoordinatorState.scanWarnings: ImportWarning[]` 直接来自 `ImportScanResult.warnings`（真实结构）。
- 每次打开/扫描/重试：`openForResourcePage`/`onTargetPageSelected` 重置为 `[]`；扫描成功用 `sr.warnings` 替换；扫描失败保持 `[]`；`close()` 清空；`back()→selecting-source` 清空。
- 顶层 warning 与成功 candidates **同屏**：候选列表上方渲染“扫描告警（N）”，每条展示 `message` + `path`（`title` 悬浮完整 path 的脱敏值，正文省略号截断）。部分失败时成功候选仍可选。
- **不得把顶层 warning 伪造成 candidate**：`candidates[]` 不注入 warning 条目；`scanWarnings` 独立渲染；`BatchImportConflictBadge` 不再把 `candidate.warning` 当告警来源（生产恒 null）。

---

## 9. 重复冲突分类结构（唯一方案：扫描后只读 preflight）

### 9.1 唯一方案论证

采用**扫描后只读 preflight**，理由：

1. 23B-02 的目标本就是“扫描冲突解释”，F-02 要求“部分失败和重复导入说明齐备”；把重复解释留到摘要会把验收目标降级，与 ACCEPT-092 的 P1 判定相悖。
2. preflight 可**完全复用** `BatchImportService` 的 `buildExistingPathSet` / `normalizePathForComparison` / `isPathInSet` 与 `deps.resourceClassMap`/acceptedExtensions，不复制第二套重复判断、不提前写库、不产生副作用。

### 9.2 结构

```ts
export type CandidateConflictKind = 'duplicateInDB' | 'duplicateInBatch' | 'unsupported' | 'none'

export interface CandidateConflict {
  /** 与 candidates[] 一一对应（权威 absolutePath） */
  absolutePath: string
  kind: CandidateConflictKind
  /** 稳定码：duplicateInDB | duplicateInBatch | typeMismatch | null */
  reason: 'duplicateInDB' | 'duplicateInBatch' | 'typeMismatch' | null
  /** 脱敏展示路径（relativePath 或 basename） */
  displayPath: string
}
```

### 9.3 稳定身份键

- `duplicateInDB` 身份键：`normalizePathForComparison(candidate.absolutePath)` ∈ `buildExistingPathSet(getExistingItems)`（只比较存储的 `resourcePath` 字符串，**不解析 StorageBinding**）。
- `duplicateInBatch` 身份键：`normalizePathForComparison(candidate.absolutePath)` 已出现在本次候选遍历中“非 duplicateInDB 且非 unsupported”的累计集合里（与 `executeBatchImport` 的 `batchPathSet` 加入时机一致）。
- `unsupported`（typeMismatch）判定：文件 `candidate.extension` 不在 `getScanStrategy(resourceClass, resourceType).extensions`；文件夹 `kind==='folder'` 且 `extensions` 不含 `'<folder>'`。**不再用 `suggestedResourceType===null` 冒充不支持**（`suggestedResourceType` 仅是识别提示，不参与可导入性判定）。

### 9.4 复用与副作用

- 新增纯函数 `preflightImportConflicts(candidates, deps): { conflicts: CandidateConflict[]; existingPathSet: Set<string> }`：
  - 复用 `buildExistingPathSet(deps.getExistingItems)`、`normalizePathForComparison`、`isPathInSet`、`deps.resourceClassMap[pageResourceType]` 与 `acceptedExtensions`。
  - **不调用 `saveData`、不调用 `createStorageBinding`、不 push 到 existingItems、不写数据库**。
  - 遍历顺序与 `executeBatchImport` 分类顺序一致（duplicateInDB → duplicateInBatch → typeMismatch）。
- `StorageBinding`/`resolvedPath`/`canonicalPath` 边界：preflight 只接触 `resourcePath`（原始路径字符串）与候选 `absolutePath`；**不 resolve 真实路径、不接触 StorageBinding**。
- **移动硬盘缺盘**：缺盘资源的 `resourcePath` 是其原绝对路径（不匹配候选路径时不会命中），preflight 不做任何 resolve，故**不会被误判为 duplicateInDB**。
- 一致性保障：新增**契约测试**断言 `preflightImportConflicts` 的 duplicateInDB/duplicateInBatch 分类与 `executeBatchImport`（saveData/createStorageBinding mock 成功）产生的 `items[].status/reason` 完全一致，证明未复制出第二套漂移逻辑。

---

## 10. 状态转换图与 Back / 关闭 / ESC / 遮罩

### 10.1 允许的下一状态

| 当前 | 允许进入 | 由谁触发 |
|---|---|---|
| `idle` | `selecting-target`（openFromGlobal）；`selecting-source`（openForResourcePage） | 宿主/GRV |
| `selecting-target` | `navigating-to-target` | onTargetPageSelected |
| `navigating-to-target` | `selecting-source`（context 就绪） | onTPS 内部 |
| `selecting-source` | `scanning`（chooseSource('folder')）；`selecting-candidates`（chooseSource('file') 成功）；`selecting-target`（back，global）；`idle`（close/back，resource） | chooseSource/back/close |
| `scanning` | `selecting-candidates`（成功/失败均进入；失败带 scanError） | 扫描 settle |
| `selecting-candidates` | `importing`（confirm）；`selecting-source`（back）；`idle`（close/ESC/遮罩） | confirm/back/close |
| `importing` | `summary`（成功）；`selecting-candidates`（失败，importError，可重试） | confirm settle |
| `summary` | `idle`（close/ESC/遮罩） | close |

### 10.2 Back 可用性

- 可用：`selecting-candidates`（→ selecting-source）、`selecting-source`（global→selecting-target；resource→close）。
- 不可用：`idle`、`selecting-target`、`navigating-to-target`、`scanning`（loading 中）、`importing`（锁定）、`summary`。

### 10.3 Back vs 关闭/ESC/遮罩

| 动作 | 语义 | cleanup/onImported | operationId |
|---|---|---|---|
| Back | 步骤回退（操作存活） | 不跑 cleanup | 不变 |
| 关闭按钮 / ESC / 遮罩 | 拆除流程 | cleanup 恰一次；onImported 不跑 | 操作结束 |
| importing | 三者均被拒绝 | 不跑（锁至 settle） | 不变 |

- **importing 阶段不得返回或关闭**：`back()`、`close()`、ESC、遮罩、关闭按钮在 `phase==='importing'` 全部 no-op；对话框 `blocking` 继续禁用关闭/取消/确认按钮。
- **焦点与唯一 overlay**：Back 只做 phase 转换，宿主 phase watcher 据此拆/建焦点陷阱；target 覆盖层（`selecting-target`）与共享 `BatchImportDialog`（其余阶段）仍由 `phase` 互斥，任一时刻恰好一个 `.batch-import-overlay`。

---

## 11. 状态清理矩阵（§五.9）

| 字段 | openForResourcePage | openFromGlobal | onTPS（context 就绪） | chooseSource | scan 成功 | scan 失败 | retry | back(候选→源) | back(源→目标/关闭) | close/__reset |
|---|---|---|---|---|---|---|---|---|---|---|
| visible | true | true | true | — | — | — | — | — | true | false |
| phase | selecting-source | selecting-target | selecting-source | scanning/selecting-candidates | selecting-candidates | selecting-candidates | selecting-candidates | selecting-source | selecting-target/idle | idle |
| operationId | 递增 | 递增 | — | — | — | — | 不变 | 不变 | 不变 | 归零 |
| operationUuid | mint | mint | — | — | — | — | 不变 | 不变 | 不变 | 清空 |
| targetPageId | =pageId | '' | =pid | — | — | — | 不变 | 不变 | 清空(global)/—(close) | '' |
| availablePages | 保留 | 过滤写入 | — | — | — | — | — | — | 保留(global) | [] |
| source | null | null | null | 写入 | 保留 | 保留 | 保留 | 保留 | 清空 | null |
| candidates | [] | [] | [] | [] | =sr.candidates | 保持[] | 替换 | [] | [] | [] |
| scanWarnings | [] | [] | [] | [] | =sr.warnings | 保持[] | 替换 | [] | [] | [] |
| conflicts | [] | [] | [] | [] | 重算 | 保持[] | 重算 | [] | [] | [] |
| rootPath | '' | '' | '' | =path | =path | 保持 | 替换 | '' | '' | '' |
| scanError | '' | '' | '' | '' | '' | 写入 | 替换/清空 | '' | '' | '' |
| importError | '' | '' | '' | — | — | — | — | — | — | '' |
| mgPageId | =ctx.mgPageId||pageId | '' | =pid | — | — | — | 不变 | 不变 | 清空(global) | '' |
| summary/showSummary | null/false | null/false | — | — | — | — | — | — | — | null/false |

（“—”：不改变该字段；“保持”：保留上一值。）

---

## 12. cleanup / onImported 调用次数矩阵（§五.10）

| 场景 | cleanupOnce.run() 次数 | onImported 次数 | onCleanup 提前触发 |
|---|---|---|---|
| 打开后正常 close（未导入） | 1 | 0 | 否 |
| 扫描失败 → retry → 成功 → 关闭 | 1（最终关闭时） | 0 | 否（retry 不触发） |
| 扫描成功 → confirm 成功 | 1（confirm finally） | 1（succeeded>0 时） | 否 |
| confirm 失败（executeBatchImport 抛错） | 1（finally） | 0 | 否 |
| onImported 抛错 | 1（finally） | 1（已调用一次） | 否 |
| 扫描失败 → back → 关闭 | 1（关闭时） | 0 | 否（back 不触发） |
| back（候选→源）后再 chooseSource | 0（操作仍存活） | 0 | 否 |
| 快速重复 retry | 0（仅一次扫描 settle 后） | 0 | 否 |
| importing 中 close/ESC/遮罩 | 0（被拒绝） | 0 | 否 |

规则：**cleanup 恰在操作结束（close 或 confirm 的 finally）执行一次**；retry/back/chooseSource 均不执行 cleanup、不执行 onImported。

---

## 13. 四条真实调用链（§五.12）

所有资源页/文件夹入口都走同一 `openForResourcePage`，差异只在 `targetFolderContext` 与 `onCleanup/onImported` 闭包：

1. **普通资源页工具栏导入**（`GRV:4385-4418`）：`clearPendingFolderContext()` → `resolveImportFolderTarget()`（非 folder-window 且无 pending 时 `null`）→ `openForResourcePage({...targetFolderContext: null...})` → selecting-source → chooseSource → scanning/selecting-candidates → confirm。
2. **文件夹窗口导入**（`GRV:4385-4418`，`isFolderWindow`）：`resolveImportFolderTarget()` 返回 `{ targetFolderId: folderWindowScope.folderId, syncFolderTags:false, folderTags:[] }` → 同上。注册 context 的 targetFolderContext 与本次入参一致。
3. **展开文件夹导入**（`GRV:1104-1131`）：`pendingFolderContext={folderId, folderTags, syncTags:true}` → `openForResourcePage({...targetFolderContext:{capturedFolderId, syncTags, folderTags}, onCleanup:()=>pendingFolderContext=null, onImported:...})` → 同上。
4. **创建文件夹后自动导入**（`GRV:1231-1243`）：folderCreate 返回 `result.id/tags` → `openForResourcePage({...targetFolderContext:{capturedFolderId, syncTags, capturedFolderTags}...})` → 同上。

全局入口：`openFromGlobal(pages)` → selecting-target → `onTargetPageSelected` → navigating-to-target（navigateTo + waitForPC）→ selecting-source → chooseSource → ...

**重试一致性**：以上任一链扫描失败后点重试，`retryScan()` 从 `currentOp.context`（原 openForResourcePage 入参）与 `currentOp.targetContext`（深拷贝）恢复，因此展开/创建/文件夹窗口/普通/全局的 targetFolderContext、syncFolderTags、folderTags、pageId、resourceType、mgPageId 全部保持原值，**不会**被 `registerPageContext` 的长期通用 context 替换。

---

## 14. GlobalBatchImportHost 与 BatchImportDialog 如何消费（无第二状态机）

- **单一事实来源**：二者只读 `useBatchImportCoordinator` 单例 `state`。Host 渲染 `selecting-target` 覆盖层；Dialog 在 `phase ∉ { idle, selecting-target }` 时渲染其余步骤（含新 `selecting-source`）。
- **意图上抛**：Dialog 只发意图（`@choose-source="kind => void coordinator.chooseSource(kind)"`、`@retry="() => void coordinator.retryScan()"`、`@back="() => void coordinator.back()"`、`@confirm="(sc,ct) => void coordinator.confirm(sc,ct)"`、`@close="coordinator.close()"`），不维护第二套状态机、不缓存 coordinator 状态副本（现有 props 回退仅保留给直接挂载测试，生产路径不依赖）。
- **焦点/ESC**：Host 的 phase watcher 继续唯一拥有 `selecting-target` 的焦点陷阱与 ESC；Dialog 拥有其余阶段的 ESC。Back 通过 phase 转换自动触发 watcher 拆/建，保证唯一 overlay 与焦点恢复。
- **分组步骤**：`BatchImportGroupingStep` 作为 Dialog 子组件只消费 `coordinator.state.source`/`operationUuid`/`operationId`/`mgPageId`（见 §15），不再自行 `mediaGroupSelectScanRoot`。

---

## 15. 资源分组与本扫描的关系（唯一方案 + 最小接口扩展）

### 15.1 唯一方案

- **不允许第二次选目录**。分组步骤消费本次 `coordinator.state.source.rootPath`（folder 源）。
- 单文件源（`source.kind === 'file'`）无分组意义：分组开关隐藏/禁用并提示“分组仅适用于文件夹导入”。
- **同一扫描根 + 同一 operationId**：
  - 根一致性：`mediaGroupAuthorizeScanRoot({ rootPath: source.rootPath })` 在主进程 realpath 校验后铸 rootToken，`mediaGroupStartScan` 消费它，故分组扫描根 ≡ 批量导入扫描根。
  - 代次一致性：`mediaGroupConfirmCandidates.sourceOpId = coordinator.state.operationUuid`（每操作稳定 UUID，取代 `crypto.randomUUID()`）；分组异步结果落地前校验 `coordinator.state.operationId === capturedOpId`。
- **晚到分组结果丢弃**：`BatchImportGroupingStep` 记录 `const opId = coordinator.state.operationId`，`startMgScan`/confirm 的 resolve 回来时若 `coordinator.state.operationId !== opId`（或 phase 已离开 selecting-candidates）则丢弃，不写本地 state。
- **分组关闭不损坏普通候选选择**：分组开关关闭只清分组子组件的本地 `mgCandidateGroups/mgSelectedMap/mgOverriddenRoles`，不触碰 `coordinator.state.candidates/conflicts` 或 Dialog 的 `selectedSet`。
- **分组确认属于独立媒体组写入**：`mediaGroupConfirmCandidates` 是既有独立事务（TOCTOU/fingerprint/StorageBinding/broadcast），**不属于 `executeBatchImport` 事务**。确认分组 = 一个独立提交点；之后取消批量导入**不回滚已确认的分组**。UI 将“确认分组”与“导入资源”作为两个独立确认动作呈现，避免用户误以为原子。

### 15.2 最小接口扩展（不复制扫描器）

新增窄 IPC `media-group-authorize-scan-root`（主进程内复用 `rootToken.createRootToken` + 目录校验），不复制 `group-candidate-scanner`，不复制 `import-scanner`。渲染层 `BatchImportGroupingStep` 仅把 `mediaGroupSelectScanRoot()` 替换为 `mediaGroupAuthorizeScanRoot({ rootPath })`，其余 `mediaGroupStartScan/ConfirmCandidates` 流程不变。

---

## 16. IPC 扩展完整契约（main → preload → renderer）

### 16.1 build-single-file-import-candidate（单文件权威候选）

- **main**（`electron/ipc/import-scanner-handlers.js`）：`secureHandle(ipcMain, 'build-single-file-import-candidate', async (_e, options) => { try { return await importScanner.buildSingleFileCandidate(options) } catch { return { success:false, code:'IPC_ERROR', message:'文件校验失败' } } })`
- **service**（`electron/services/import-scanner.js`）：新增 `buildSingleFileCandidate({ filePath, strategy, extensions })`：
  1. 校验 options（filePath 非空字符串、strategy ∈ 三策略、extensions 非空数组、逐项 `validateExtensionElement`）。
  2. `path.resolve(filePath)` + `fs.promises.lstat`：不存在 → `FILE_NOT_FOUND`；符号链接 → `SYMLINK_SKIPPED`；非文件 → `NOT_A_FILE`。
  3. `realpath` 后 `ext = getExtension(name, false)`，`matchesExtension(ext, false, extensions)` 失败 → `EXTENSION_NOT_ACCEPTED`。
  4. `rootDir = path.dirname(realpath)`，`relativePath = computeRelative(realpath, rootDir)`，`suggestedResourceType = getSuggestedResourceType(ext, false)`。
  5. 返回 `{ success:true, candidate: { absolutePath: realpath, relativePath, kind:'file', name: basename, extension: ext, suggestedResourceType, warning: null } }`。
- **preload**（`electron/preload.js`）：`buildSingleFileImportCandidate: (options) => ipcRenderer.invoke('build-single-file-import-candidate', options)`
- **type**（`src/types/batch-import.ts` + `src/global.d.ts`）：
  ```ts
  export interface ImportFileCandidateOptions { filePath: string; strategy: ImportScanStrategy; extensions: string[] }
  export type ImportFileCandidateResult =
    | { success: true; candidate: ImportCandidate }
    | { success: false; code: 'FILE_NOT_FOUND'|'NOT_A_FILE'|'SYMLINK_SKIPPED'|'EXTENSION_NOT_ACCEPTED'|'INVALID_OPTIONS'|'IPC_ERROR'; message: string }
  ```

### 16.2 media-group-authorize-scan-root（对既有根铸 rootToken）

- **main**（`electron/ipc/media-group-handlers.js`）：`secureHandle(ipcMain, 'media-group-authorize-scan-root', async (event, input) => { if(!validateSenderFrame(event)) return unauthorized(); if(!isPlainObject(input) || !str(input.rootPath)) return fail('INVALID_INPUT'); 校验目录存在/realpath/是目录（镜像 normalizeAndValidateRoot）；失败返回脱敏码；成功 rootToken.createRootToken(senderId, realpath) → { success:true, rootToken, displayName: basename } }, { deny: () => ({ success:false, code:'UNAUTHORIZED', error:'未授权' }) })`
- **preload**：`mediaGroupAuthorizeScanRoot: (input) => ipcRenderer.invoke('media-group-authorize-scan-root', input)`
- **type**（`src/global.d.ts`）：`mediaGroupAuthorizeScanRoot: (input: { rootPath: string }) => Promise<{ success:true; rootToken:string; displayName:string } | { success:false; error?:string }>`（与 `mediaGroupSelectScanRoot` 同 envelope，最小化消费方改动）。

> 两条 IPC 均经 `secureHandle`（sender 身份 + 顶层帧 + 角色 + 脱敏），与既有扫描/媒体组通道一致；无新增数据库 schema、无新增写路径。

---

## 17. 数据库与 BatchImportService 写入语义保持不变的证明

1. `executeBatchImport`、`createResourceFromCandidate`、`buildExistingPathSet`、`normalizePathForComparison`、`normalizeTags`、`getScanStrategy` 均**不修改**；最终写入仍是“push 到 `getExistingItems()` 当前数组 → 整批 `saveData()` 一次 → 失败按同引用回滚”。
2. 新增 `preflightImportConflicts` 是纯只读函数：不 push items、不调 saveData、不调 createStorageBinding、不开 DB。
3. 新增 `buildSingleFileCandidate` 是主进程纯校验函数：不写 DB、不写模型。
4. 新增 `media-group-authorize-scan-root` 只铸 rootToken（内存、单次、TTL 300s），后续 `mediaGroupConfirmCandidates` 的写入语义与事务不变。
5. 综上，真实 `SaveData/database.db` 与 `Backups/` 在任何新路径上都不会被触碰；测试全部使用 mock / `:memory:` / 独立临时目录。

---

## 18. 从当前未通过代码迁移到修复实现的文件级步骤

> 以下为 23B-02 返工**实施**时的顺序（本设计不执行）。每步都需通过 `tsc --noEmit` 与定向测试后再进入下一步。

1. **types**：在 `src/types/batch-import.ts` 增加 `ImportSourceKind`/`ImportSourceDescriptor`/`CandidateConflict`/`CandidateConflictKind`/`ImportFileCandidateOptions`/`ImportFileCandidateResult`。
2. **service**：在 `src/services/BatchImportService.ts` 新增纯函数 `preflightImportConflicts`（复用既有原语，不动 `executeBatchImport`）。
3. **主进程扫描器**：在 `electron/services/import-scanner.js` 新增 `buildSingleFileCandidate`，并导出。
4. **IPC**：在 `electron/ipc/import-scanner-handlers.js` 新增 `build-single-file-import-candidate`；在 `electron/ipc/media-group-handlers.js` 新增 `media-group-authorize-scan-root`。
5. **preload + 类型**：`electron/preload.js` 增加两个方法；`src/global.d.ts` 增加类型声明。
6. **coordinator**：改 `CoordinatorPhase`/`CoordinatorState`/`ActiveOp`；新增 `scanLock`/`opUuid`/`entry`；实现 `chooseSource`/`retryScan`/`back`；把 `openForRP`/`onTPS` 的“立即 selectFolder+scan”拆为 `phase='selecting-source'`；扫描成功处落 `scanWarnings` + 调 `preflightImportConflicts` 落 `conflicts`；`confirm` 的 rootPath 改取 `op.source.rootPath`。
7. **Dialog/组件**：`BatchImportDialog.vue` 增 `selecting-source` 分支（新 `BatchImportSourceStep.vue`）、重试改 `retryScan`、Back 按钮接 `back`；`BatchImportScanStep` 扫描中显示 `source.displayPath`；`BatchImportConflictList/Badge` 改读 `state.conflicts` + 顶层 `scanWarnings`；`BatchImportGroupingStep` 改用 `mediaGroupAuthorizeScanRoot` + `operationUuid` + generation 守卫。
8. **样式**：`batch-import-overlay.scss` 增源选择/告警/冲突流程类。
9. **测试**：按 §19 新增/修订 spec；删除 candidate.warning 不可达夹具；删除 registerPageContext 同对象伪装；新增真实 `warnings[]` 结构夹具。
10. **文档**：同步 CURRENT-STATE；本轮设计报告落地。

---

## 19. 测试设计（覆盖 §六 全部 21 项）

测试文件建议：修订 `src/tests/round23-batch-import-scan-conflict-grouping.spec.ts`（或新增 `round23-batch-import-source-selection-retry.spec.ts`）、`src/tests/import-scanner.spec.ts`（补单文件候选）、`src/tests/batch-import-service.spec.ts`（补 preflight 契约）、`src/tests/media-group-grv-integration.spec.ts`（补 root 授权）。全部只使用 mock / `:memory:` / 独立临时目录，**不访问真实 SaveData**，无 `any`/类型逃逸。

| # | 要求 | 测试设计 |
|---|---|---|
| 1 | 页面注册 context 与当前文件夹操作 context 不同，重试后仍保持当前文件夹 context | 构造 `longCtx`（targetFolderContext=null）注册到 `games`；构造 `opCtx`（targetFolderContext={folder-99,sync:true,tags:['a']}）仅作 openForResourcePage 入参（不注册）；扫描失败→retry；断言 `targetFolderId==='folder-99'`、`folderTags==['a']`、`syncFolderTags===true`，且 `state.targetFolderContext` 未变成长 ctx 的 null |
| 2 | 展开文件夹导入重试 | mock GRV `handleExpandedFolderImport` 语义：openForResourcePage 入参 targetFolderContext={folder-1,sync:true,tags:['x']}；失败→retry 后 context 保持；onCleanup 未被提前调用 |
| 3 | 创建文件夹后自动导入重试 | 同 2，入参来自“创建返回”的 {capturedFolderId,syncTags,capturedFolderTags}；retry 保持 |
| 4 | 文件夹窗口导入重试 | 入参 {folderWindowScope.folderId, sync:false, tags:[]}；retry 保持，且与注册 ctx（folder-window）一致但仍走 op.context |
| 5 | 普通资源页导入重试 | 入参 targetFolderContext=null；retry 后仍 null，不误取注册 ctx |
| 6 | 全局入口导入重试 | openFromGlobal→onTPS（mock navigateTo+registerPageContext）→scan 失败→retry；断言 retry 不经 getRegisteredContext、context 保持 |
| 7 | retry 不提前调用 onCleanup | opCtx.onCleanup=vi.fn()；scan 失败→retry 两次；断言 onCleanup 0 次；close 后 1 次 |
| 8 | 连续两次 retry 只启动一次扫描 | scan 挂起 Promise；触发两次 retry（或两次 chooseSource）；断言 `scanImportCandidates` 仅新增 1 次 |
| 9 | 旧 operationId 晚到扫描不覆盖新状态 | 第一次 scan 挂起；期间 close 并新 open（新 operationId）；resolve 旧 scan；断言新 state 未被旧结果覆盖（generation 校验） |
| 10 | 顶层 warnings[] 与成功 candidates 同时显示 | scan 返回 `{success:true, candidates:[okc], warnings:[{code:'PERMISSION_DENIED',message:'无法访问目录（权限不足）',path:'...\sub\file'}]}`；断言告警区 + 候选同屏，候选可选 |
| 11 | candidate.warning 不作为顶层 warning 替代 | scan 返回 candidate.warning=null + 顶层 warnings 非空；断言 UI 显示顶层告警、不显示 per-candidate 警告徽标；并断言旧 candidate.warning 注入夹具被删除 |
| 12 | 单文件选择成功/取消/不支持扩展/API 异常 | `selectFileWithExtensions` 分别返回路径 / null / 路径但 `buildSingleFileImportCandidate` 返回 EXTENSION_NOT_ACCEPTED / 抛异常；断言进入 selecting-candidates（成功）、停留 selecting-source（取消/不支持/异常） |
| 13 | 文件夹选择成功/取消/部分读取失败 | selectFolder 返回 {success:true,path} / {success:false}；scan 返回 warnings 非空 + candidates 部分成功；断言候选保留、告警展示 |
| 14 | Back 全部合法与非法转换 | 逐一断言 selecting-candidates→selecting-source（保留 source、清 candidates）、selecting-source(global)→selecting-target、selecting-source(resource)→close、scanning/importing/summary/idle 下 back 为 no-op |
| 15 | duplicateInBatch 与 duplicateInDB 真实数据来源 | preflight 用真实 `buildExistingPathSet(existingItems)`；夹具 existingItems 含一条相同路径→duplicateInDB；批内两条同路径→duplicateInBatch；并契约断言与 executeBatchImport 结果一致 |
| 16 | 分组结果与当前 operationId/source 一致 | 分组用 `mediaGroupAuthorizeScanRoot(source.rootPath)`（断言未调 `mediaGroupSelectScanRoot`），sourceOpId=operationUuid，扫描根同 source.rootPath |
| 17 | 旧分组结果晚到失效 | 分组 startMgScan 挂起期间 close 并重开（新 operationId）；resolve 旧分组；断言不写入本地 state |
| 18 | 关闭/ESC/遮罩/Back 不触发导入写入 | 各路径断言 `saveData` 未被调用、无 executeBatchImport 写库 |
| 19 | importing 状态不可返回或关闭 | confirm 挂起 saveData 期间，back/close/ESC/遮罩 均 no-op；resolve 后才可关闭 |
| 20 | 只使用 mock / :memory: / 独立临时目录 | 测试门禁：无真实 SaveData 打开（import-scanner.spec.ts 已用临时目录；新增同理） |
| 21 | 禁止以生产不可达夹具证明行为 | 移除 candidate.warning 注入与 registerPageContext 同对象伪装；改由 §19-1/10/11 的真实结构夹具证明 |

---

## 20. 实施文件白名单（精确到文件与目的）

见 §2 表。核心新增/修改文件清单（实施时 diff 只能出现在以下文件 + 两份文档 + 本报告）：

- `src/composables/useBatchImportCoordinator.ts`（改）
- `src/types/batch-import.ts`（改，仅增类型）
- `src/services/BatchImportService.ts`（改，仅增只读 preflight）
- `electron/services/import-scanner.js`（改，增 buildSingleFileCandidate）
- `electron/ipc/import-scanner-handlers.js`（改）
- `electron/ipc/media-group-handlers.js`（改，增 authorize-scan-root）
- `electron/preload.js`（改）
- `src/global.d.ts`（改）
- `src/components/BatchImportDialog.vue`（改）
- `src/components/batch-import/BatchImportSourceStep.vue`（新增）
- `src/components/batch-import/BatchImportScanStep.vue`（改）
- `src/components/batch-import/BatchImportConflictList.vue`、`BatchImportConflictBadge.vue`、`BatchImportGroupingStep.vue`（改）
- `src/styles/components/batch-import-overlay.scss`（改）
- 测试：`round23-batch-import-scan-conflict-grouping.spec.ts`（改）+ 新增/修订 `import-scanner.spec.ts`、`batch-import-service.spec.ts`、`media-group-grv-integration.spec.ts`（或等价新 spec）

**仍冻结**：§2 冻结清单（App.vue、GRV 架构、数据库/仓储/迁移、executeBatchImport 写入事务、主题/首页/分类/详情/推荐、桌宠、fun-ui、package.json/lockfile/tsconfig）。

---

## 21. 文档同步

- 新增本报告 `deepseek-tasks/results/23-batch-import-source-selection-context-retry-contract-design.md`。
- `deepseek-tasks/MASTER-PLAN.md`：在 §8 Round 23B 增补“23B-02 契约返工修订”小节，声明 coordinator 状态机 + 两条窄 IPC + BatchImportService 只读 preflight 加入 23B-02 返工白名单，取代 PLAN-041-v2 §5.2.1/§5.7“全程冻结 coordinator”陈旧约束；其余冻结不变。
- `deepseek-tasks/CURRENT-STATE.md`：状态更新为“第23阶段｜批量导入扫描源选择与上下文安全重试契约修订设计已完成，等待 Codex 独立验收；23B-02 实现仍未通过，禁止进入批量导入元数据 Tag 确认与结果摘要。”

---

## 22. 安全与 Git 基线（本设计未改变任何工程产物）

- 未运行测试、Build、Electron、npm；未访问真实 SaveData；未安装依赖；未 commit/push/publish/创建 PR/修改 remote；未 reset/checkout/restore/clean/stash。
- HEAD 保持 `013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库基线 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`；主 Backups 670 files / 65863680 bytes —— 本设计不触碰。
- `src/fun-ui` 既有脏嵌套工作区与桌宠冻结区未触碰。
