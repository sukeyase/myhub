# 第23阶段｜批量导入受信扫描源、上下文租约与分组提交契约修订设计

- 日期：2026-08-24
- 编号：23B-02 返工设计（第二轮，只读设计，不实施代码）
- 性质：修订上一版 `23-batch-import-source-selection-context-retry-contract-design.md` 未通过项；本设计取代它，作为待 Codex 验收的**候选契约**（非已批准权威设计）。
- 验收前 HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- 上游结论：ACCEPT-091 通过（23B-01）；ACCEPT-092 不通过（23B-02 实现）；ACCEPT-093 不通过（上一版契约设计），阻断 P1-1~P1-6。
- 交付范围：仅新增本报告，并同步 `deepseek-tasks/MASTER-PLAN.md` 与 `deepseek-tasks/CURRENT-STATE.md`。**未修改任何生产代码、测试代码、样式、locales、Electron/IPC、数据库、package.json/lockfile/tsconfig。**

---

## 0. 唯一产品方案摘要

批量导入在 coordinator 单例内运行唯一状态机，所有对磁盘的“扫描/候选构建”都只能消费**主进程在系统对话框选择时铸造的不透明 `importSourceToken`**（capability），renderer 全程不持有、不回传、不重铸任何被当作授权凭据的绝对路径。分组改为“扫描期只产生**草案**，普通批量导入成功后再用权威 resourceId 提交媒体组”。confirm 的任何结果都必定离开 `importing`，不会锁死。

六个阻断的唯一解法：

1. **P1-1/P1-2（受信源）**：删除上一版 `media-group-authorize-scan-root` 与 `build-single-file-import-candidate({filePath})`。改为主进程选择器铸造 `importSourceToken`；单文件候选构建、文件夹重扫、媒体组扫描都只能消费/派生该 token。
2. **P1-3（preflight）**：唯一签名 `preflightImportConflicts({ candidates, pageResourceType }, deps)`；与 `executeBatchImport` 复用同一纯分类原语 `classifyImportCandidate`；冲突权威口径唯一为 `descriptor.resourceClass.acceptedExtensions`。
3. **P1-4（租约）**：区分“操作生命周期”与“目标页 context 租约”。离开已解析目标时**恰一次**运行该租约的 `onCleanup`，绝不覆盖尚未执行的 once callback。
4. **P1-5（分组）**：采用推荐方案——扫描期只存草案（零写库），`executeBatchImport` 成功后再以权威 resourceId 提交媒体组（新窄 IPC 只引用已存在资源，不建资源、不建 StorageBinding）。
5. **P1-6（confirm 失败）**：confirm 的 catch/finally 明确切换 phase 并释放锁；`executeBatchImport` 抛错回到 `selecting-candidates`（可重试），其余结果进入 `summary`，`importing` 永不残留。

---

## 1. 真实代码审计与 ACCEPT-093 六项阻断逐条对应

### 1.1 P1-1：上一版 `media-group-authorize-scan-root` 破坏 rootToken 授权边界

**真实代码**：`electron/ipc/media-group-handlers.js` —— `media-group-start-scan`（:198-223）明确拒绝 renderer 传 `rootPath`/`absolutePath`；`media-group-select-scan-root`（:185-195）由主进程 `dialog.showOpenDialog` 选择目录后 `rootToken.createRootToken(senderId, rootRealPath)`；`electron/services/root-token.js` 的 token 绑定 sender、单次消费、TTL 300s。

**上一版错误**：让 renderer 直接提交 `{ rootPath }` 铸 token。realpath/目录校验只证明“路径存在”，不证明“用户在本操作中授权过该路径”。

**本设计**：见 §2/§3/§4 —— 只有主进程文件/文件夹选择器能铸造 `importSourceToken`；媒体组扫描通过“由 importSourceToken 派生的一次性 rootToken”消费同一权威根，绝不接收 renderer 回传的路径。

### 1.2 P1-2：单文件“权威候选”没有可验证的选择授权

**真实代码**：`electron/ipc/dialog-handlers.js` 的 `select-file-with-extensions`（:311-371）返回裸字符串 `string|null`；`select-folder`（:223-239）返回 `{success,path}`。上一版把该字符串回传给 `build-single-file-import-candidate({filePath})`，主进程 stat/realpath/扩展名校验仍不能证明该文件就是对话框选中的文件。

**本设计**：单文件选择与候选构建合并在主进程 `import-select-file-source` 内完成；renderer 只拿到 opaque token + 展示字符串 + 主进程已生成的候选。retry 用 `import-build-file-candidate({sourceToken})` 重新校验，绝不回传 `filePath`。

### 1.3 P1-3：`preflightImportConflicts` 缺少 `pageResourceType` 且口径矛盾

**真实代码**：`BatchImportService.executeBatchImport`（:255-428）经 `deps.resourceClassMap[request.pageResourceType]` 取 `descriptor.resourceClass.acceptedExtensions` 做 typeMismatch（:307-320）；`getScanStrategy`（:434-448）的 `extensions` 只是 `acceptedExtensions.slice()`，二者同一数组。上一版 §9.4 签名缺 `pageResourceType`，§9.3 又写成用 `getScanStrategy(...).extensions`，且 §10.1/§6.4 自相矛盾。

**本设计**：见 §10/§11 —— 唯一签名补齐 `pageResourceType`；口径唯一为 `acceptedExtensions`；抽 `classifyImportCandidate` 共用原语。

### 1.4 P1-4：全局 Back 丢弃未执行 cleanup callback

**真实代码**：`useBatchImportCoordinator.ts` 的 `makeCO`（:93-113）是异常安全 once；上一版 §6.3 让 global Back 执行 `currentOp.context = null; currentOp.cleanupOnce = makeCO(null)` 而不运行旧 cleanup，违反“cleanup 恰一次”。

**本设计**：见 §6/§9 —— 引入 `ContextLease`，离开目标时 `releaseLease()` 恰一次运行旧 `onCleanup`。

### 1.5 P1-5：分组步骤是“导入+分组”写入，不是无副作用建议

**真实代码**：`electron/ipc/media-group-handlers.js` 的 `media-group-confirm-candidates`（:227-374）为未导入候选创建 StorageBinding、构造 payload，事务内 `repo.applyPreparedImportTx`（`electron/database/media-group-repository.js:814-1002`）调用 `sqlite.createResourceRowTx`（`electron/database/sqlite.js:1136`）创建资源行、页索引与媒体组。`BatchImportGroupingStep.vue` 成功后 `emit('close')`。

**本设计**：见 §12/§13 —— 采用“草案 + 导入后提交”唯一方案。

### 1.6 P1-6：confirm 失败状态契约矛盾，会留下不可关闭 importing

**真实代码**：`useBatchImportCoordinator.ts:433-437` catch 只写 `importError/loading=false`，不改 phase；`close()/back()` 在 `importing` 被拒。上一版 §10.1 说失败回 selecting-candidates，§6.4 又说 confirm 不变。

**本设计**：见 §7.4/§8 —— 唯一转换，永不残留 importing。

---

## 2. 主进程 `importSourceToken` 数据结构（capability）

新增 `electron/services/import-source-token.js`（镜像 `root-token.js` 的 sender 绑定与清理模式）：

```js
// importSourceToken：主进程在系统文件/文件夹选择器成功后铸造的 opaque capability。
// renderer 只能持有 tokenId 与展示字符串，绝不持有/回传 realPath 作为授权凭据。
const TTL_MS = 600_000   // 10 分钟；操作生命周期内由显式 revoke 提前失效
const MAX_TOKENS = 50

// 内存存储（非数据库、非持久化）
token = {
  tokenId,          // crypto.randomUUID
  webContentsId,    // sender 绑定（event.sender.id）
  kind,             // 'file' | 'folder'
  realPath,         // fs.realpathSync 规范化结果（主进程唯一权威根）
  name,             // path.basename
  extension,        // file: 小写含 '.' 扩展名；folder: ''
  createdAt,
  expiresAt,        // createdAt + TTL_MS
  revoked,          // boolean
}

createImportSourceToken(webContentsId, { kind, realPath, name, extension }) -> tokenId
getImportSourceToken(tokenId, webContentsId) -> { ok:true, token } | { ok:false, code }
revokeImportSourceToken(tokenId, webContentsId) -> void
deleteTokensByWebContentsId(webContentsId) -> void
__reset() // test only
```

**信任边界**：`realPath` 只存在于主进程 token 存储内，永不出现在 renderer 的 state/IPC 响应中（renderer 只拿 `displayPath` 用于展示）。

**错误码**（token 校验失败统一脱敏，不泄露 realPath）：
`SOURCE_TOKEN_NOT_FOUND` / `SOURCE_TOKEN_WRONG_SENDER` / `SOURCE_TOKEN_REVOKED` / `SOURCE_TOKEN_EXPIRED` / `SOURCE_TOKEN_KIND_MISMATCH`。

---

## 3. token 创建、使用、重试、派生、失效与清理矩阵

| 事件 | token 动作 | 说明 |
|---|---|---|
| 用户选择文件夹（主进程对话框） | create（kind=folder） | `import-select-folder-source` 内铸造 |
| 用户选择文件（主进程对话框） | create（kind=file） | `import-select-file-source` 内铸造 + 生成候选 |
| 初次扫描 | use（不消费） | `import-scan-folder-source` 校验后扫描 |
| retry 扫描/重建候选 | reuse（不消费） | 同 token 重扫原 realPath；**不重新弹选择器** |
| 媒体组扫描 | derive（一次性 rootToken） | `media-group-scan-root-from-import-source` 校验 folder token 后派生 `rootToken.createRootToken` |
| Back 到源选择（资源入口） | 保留 | 可继续/retry 原源，或重新选择 |
| Back 后重新 chooseSource | revoke 旧 + create 新 | 旧 token 失效 |
| Back 到目标选择（全局入口） | revoke | 换目标则旧源失效 |
| Confirm 完成（进入 summary） | revoke | 操作完成 |
| Close / ESC / 遮罩 | revoke | 操作结束 |
| sender destroyed | delete | 主进程生命周期清理 |
| TTL 超时 | expire | 主进程 evict |
| 晚到异步结果 | generation 丢弃 | renderer 侧 `operationId` + 主进程侧 token 校验双保险 |

**retry 为什么可以复用**：token 在操作生命周期内是**多用途**（不被 scan/build 消费），因为重试语义就是“重扫用户已经选过的同一个源”。它只在该源被**重新选择**或操作**结束**时失效。

**派生与主 token 的关系**：媒体组 rootToken 是**一次性、独立 TTL（300s）**的派生能力；派生不消费主 token，但主 token 失效后派生入口（`media-group-scan-root-from-import-source`）也会拒绝，从而阻断“旧源晚到后再扫媒体组”。

---

## 4. main → preload → renderer 完整 IPC 契约

### 4.1 源选择（主进程铸 token）

**`import-select-folder-source`**（新，`dialog-handlers.js` 或新 `import-source-handlers.js`）
- main：`dialog.showOpenDialog(openDirectory)`；成功 → `realpathSync` + `statSync.isDirectory()` → 铸 folder token；返回 `{ success:true, sourceToken, displayPath }`；取消/异常 → `{ success:false, code?, message? }`（脱敏）。
- preload：`importSelectFolderSource: () => ipcRenderer.invoke('import-select-folder-source')`

**`import-select-file-source`**（新）
- 入参：`{ pageResourceType: string }`（用于派生过滤器与扩展名权威）。
- main：从 `SCAN_POLICY[pageResourceType]` 取 `extensions` → 构造对话框 filters → 选择后 `lstatSync`（拒符号链接）+ `statSync.isFile()` + `realpathSync` + `getExtension` + 扩展名 ∈ extensions 校验 + `getSuggestedResourceType` → 铸 file token + 生成权威候选；返回 `{ success:true, sourceToken, displayPath, name, extension, candidate }`；取消/不支持/异常 → `{ success:false, code, message }`。
- preload：`importSelectFileSource: (input) => ipcRenderer.invoke('import-select-file-source', input)`

### 4.2 扫描与候选构建（消费 token）

**`import-scan-folder-source`**（新，`import-scanner-handlers.js`）
- 入参：`{ sourceToken: string, pageResourceType: string }`。
- main：校验 token（folder、sender、未撤销/未过期）→ 从 `SCAN_POLICY[pageResourceType]` 取 `{ strategy, extensions }` → `importScanner.scanImportCandidates({ rootDir: token.realPath, strategy, extensions, recursive: true })` → 返回 `{ success, candidates, warnings }` 或 `{ success:false, code, message }`。
- preload：`importScanFolderSource: (input) => ipcRenderer.invoke('import-scan-folder-source', input)`

**`import-build-file-candidate`**（新）
- 入参：`{ sourceToken: string, pageResourceType: string }`。
- main：校验 token（file、sender、未撤销/未过期）→ 重新 `realpathSync` + `lstatSync`（拒符号链接）+ `statSync.isFile()` + 扩展名再校验 → 重建候选；返回 `{ success:true, candidate }` 或 `{ success:false, code, message }`（文件可能已变）。
- preload：`importBuildFileCandidate: (input) => ipcRenderer.invoke('import-build-file-candidate', input)`

**`import-source-release`**（新）
- 入参：`{ sourceToken: string }`。
- main：`revokeImportSourceToken(tokenId, sender.id)`。
- preload：`importSourceRelease: (input) => ipcRenderer.invoke('import-source-release', input)`

### 4.3 媒体组派生与分组草案提交

**`media-group-scan-root-from-import-source`**（新，`media-group-handlers.js`）
- 入参：`{ sourceToken: string }`。
- main：校验 import source token（folder、sender、未撤销/未过期）→ `rootToken.createRootToken(sender.id, token.realPath)` → 返回 `{ success:true, rootToken, displayName }`；失败脱敏。
- preload：`mediaGroupScanRootFromImportSource: (input) => ipcRenderer.invoke('media-group-scan-root-from-import-source', input)`

**`media-group-commit-draft`**（新）
- 入参：`{ pageId, scanSessionId, groups: [{ groupCandidateId, displayName, members: [{ candidateId, role }] }], sourceOpId }`（`sourceOpId` 为操作级 UUID）。
- main：校验 sender 与 session 归属 → 重新 `detectExistingResources`（拾取普通导入刚写入的资源）→ 逐成员解析权威 `{resourceType, resourceId}`（`existingReference` 或重检测命中；未命中则该成员记 skipped，不建资源）→ 复用 `createGroupTx` 的角色/归属/已分组校验，在**单一事务**内只插入 `media_groups` + `media_group_members`（**不调 `createResourceRowTx`、不建 StorageBinding、不改页索引**）→ 返回 `{ ok:true, data:{ createdGroupIds, skippedMembers } }` 或 `{ ok:false, code, message }`。
- preload：`mediaGroupCommitDraft: (input) => ipcRenderer.invoke('media-group-commit-draft', input)`

### 4.4 保留不动的既有 IPC

`select-folder` / `select-file-with-extensions` / `scan-import-candidates` / `media-group-select-scan-root` / `media-group-start-scan` / `media-group-confirm-candidates` **均保留原样**，供独立媒体组特性与遗留 `useBatchImport` 继续使用；**批量导入 coordinator 不再使用裸路径入口**（`scan-import-candidates` 不再被 coordinator 调用）。

### 4.5 扫描策略权威来源

新增主进程 `SCAN_POLICY`（放 `import-scanner.js` 或独立模块），键为 coordinator 的 `pageResourceType`（`PRODUCTION_RESOURCE_CLASS_MAP` 的键：Game/Software/Image/Manga/SingleImage/Video/Anime/Novel/Audio/AudioFolder/Website/Other），值 `{ strategy, extensions }`。规则：`extensions` ≡ 对应 ResourceClass `acceptedExtensions`（契约测试断言相等）；`strategy` 派生规则与 `getScanStrategy` 相同（全 `<folder>` → folders-as-resources；Game/Software → launcher-candidates；否则 all-files）。renderer 只传 `pageResourceType` 字符串，主进程查表，未知键直接拒绝 —— 从而 renderer **不能**通过 strategy/extensions/rootPath 扩大范围。

---

## 5. CoordinatorPhase 与 CoordinatorState 完整定义

```ts
export type CoordinatorPhase =
  | 'idle'
  | 'selecting-target'        // 全局入口：目标分类选择
  | 'navigating-to-target'    // 全局入口内部过渡（导航+等待 context）
  | 'selecting-source'        // 选择文件/文件夹源（能力铸造前）
  | 'scanning'                // 文件夹扫描中
  | 'selecting-candidates'    // 候选/冲突/分组草案
  | 'importing'               // 普通导入 + 分组提交（T1+T2，锁定）
  | 'summary'                 // 结果摘要
```

```ts
export interface SourceCapability {
  sourceToken: string          // 主进程铸造的 opaque capability
  kind: 'file' | 'folder'
  displayPath: string          // 展示路径（唯一 renderer 可见路径，不含 realPath）
  name?: string                // file: 文件名
  extension?: string           // file: 扩展名
}

export interface CoordinatorState {
  visible: boolean
  phase: CoordinatorPhase
  operationId: number
  operationUuid: string          // 每操作稳定 UUID（media-group sourceOpId + 晚到失效）
  targetPageId: string
  availablePages: Array<{ id: string; name: string; icon: string; resourceTypes: string[] }>
  source: SourceCapability | null
  candidates: ImportCandidate[]
  scanWarnings: ImportWarning[]   // 顶层真实 warnings，独立展示
  conflicts: CandidateConflict[]  // preflight 分类（与 candidates 一一对应）
  rootPath: string                // = source?.displayPath 的展示镜像（不再作为授权凭据）
  groupDraft: GroupDraft | null   // 分组草案（零写库）
  groupCommit: GroupCommitResult | null
  loading: boolean
  showSummary: boolean
  summary: BatchImportSummary | null
  targetFolderContext: { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null
  mgPageId: string
  scanError: string
  importError: string
}
```

（`CandidateConflict` / `GroupDraft` / `GroupCommitResult` 定义见 §10/§12。）

---

## 6. ActiveOp、context lease、targetContext、source capability 的公开/私有所有权

```ts
// 私有
interface TargetContextSnapshot {
  targetFolderId?: string
  syncFolderTags?: boolean
  folderTags?: string[]          // 深拷贝（snapshotTargetContext）
}

interface ContextLease {
  context: ResourcePageImportContext      // 当前目标页 context（不可变引用）
  targetContext: TargetContextSnapshot | null
  cleanupOnce: { count: number; run(): void }  // 来自 context.onCleanup（makeCO 异常安全 once）
}

interface ActiveOp {
  opId: number
  opUuid: string
  entry: 'global' | 'resource'
  pageId: string
  resourceType: string
  lease: ContextLease | null     // 当前目标页 context 租约；global 入口在 waitForPC 前为 null
  source: SourceCapability | null
}
```

**所有权边界：**

| 对象 | 公开/私有 | 生命周期 | 释放时机 |
|---|---|---|---|
| `ActiveOp` | 私有 | 整个导入操作（open→close/confirm 完成） | `dispOp` |
| `ContextLease` | 私有 | 当前目标页 context 租约 | `releaseLease`（离开目标/close/confirm finally） |
| `targetContext` 快照 | 私有（lease 内） | 同 lease | lease 释放时随弃 |
| 页面注册表 `reg` | 私有 | 长期（页面注册） | 页面注销 / __reset |
| 一次性资源页/文件夹入口 context | 私有（lease.context 引用） | 同 lease | releaseLease 运行其 onCleanup |
| `source` capability | 私有（ActiveOp）+ 公开只读（state.source 的 token/kind/displayPath） | 同操作 | revoke（重新选择/Back 换目标/close/confirm 完成） |

**关键不变式**：`reg` 仍仅供 `onTargetPageSelected` 的 `waitForPC` 解析**新**目标；已解析目标的一切（context/targetContext/onCleanup）只读 `lease`，**绝不再读 `reg`**。

---

## 7. 方法签名与前后置条件

```ts
function chooseSource(kind: 'file' | 'folder'): Promise<boolean>
function retryScan(): Promise<boolean>
function back(): boolean
function setGroupDraft(draft: GroupDraft | null): void
function confirm(sc: ImportCandidate[], ct: string[]): Promise<BatchImportSummary | null>
function close(): void
// 已有不变：openForResourcePage / openFromGlobal / onTargetPageSelected /
//            registerPageContext / getRegisteredContext
```

### 7.1 chooseSource(kind)

- **前置**：`phase==='selecting-source'`，`lease!==null`，`!importing`，`!scanLock`，opId 匹配。
- **folder**：`importSelectFolderSource()` → 成功写 `source={sourceToken,kind:'folder',displayPath}` → `phase='scanning'` → `importScanFolderSource({sourceToken, pageResourceType})` → 成功写 candidates/scanWarnings/conflicts（preflight）→ `phase='selecting-candidates'`；失败写 scanError → `phase='selecting-candidates'`。
- **file**：`importSelectFileSource({pageResourceType})` → 成功写 `source={sourceToken,kind:'file',displayPath,name,extension}`、`candidates=[candidate]`、conflicts（preflight）→ `phase='selecting-candidates'`（不经过 scanning）；取消/不支持 → 停留 selecting-source。
- **幂等/并发**：`scanLock` 前置；异步落地前校验 `operationId===capturedOpId` 与 token 未撤销，否则丢弃。

### 7.2 retryScan()

- **前置**：`phase==='selecting-candidates'` 且 `scanError!==''` 或 file 候选需重建，`lease!==null`，`source!==null`，`!importing`，`!scanLock`。
- **行为**：**不重新选择**，直接消费 `source.sourceToken`：folder → `importScanFolderSource`；file → `importBuildFileCandidate`（文件可能已变，重新校验）。上下文只读 `lease`，不经 `getRegisteredContext`。
- **operationId/锁/cleanup**：不递增 operationId；`scanLock` 防重入；**不运行 cleanup**；结果替换 candidates/scanWarnings/conflicts。
- **快速重复**：连续两次 retry 只形成一个扫描（scanLock + generation）。

### 7.3 back()

- **前置**：`phase∈{'selecting-source','selecting-candidates'}`，`!importing`。
- **selecting-candidates → selecting-source**：保留 lease/source/opId/opUuid；清 candidates/scanWarnings/conflicts/scanError/rootPath（source 保留）。
- **selecting-source**：
  - `entry==='global'` → `releaseLease()`（旧目标 onCleanup 恰一次）→ `revokeSource()` → `phase='selecting-target'`；清 targetPageId/mgPageId/source；保留 availablePages；使 onTargetPageSelected 可再次 waitForPC。
  - `entry==='resource'` → 等价 `close()`。
- **禁止**：idle/selecting-target/navigating-to-target/scanning/importing/summary 下 no-op。

### 7.4 confirm(sc, ct)

- **前置**：`phase==='selecting-candidates'`，`lease!==null`，`!importing`，`!cfLocked`，opId 匹配，scanError 空，source/rootPath 非空，candidates/sc 非空。
- **进入**：`phase='importing'`、`loading=true`、`cfLocked=true`、`importing=true`、`importError=''`；捕获局部 op/lease/o。
- **T1**：`executeBatchImport(req, deps, ctx.saveData)`（req 内 `pageResourceType=lease.context.resourceType`，`targetFolderId/syncFolderTags` 只读 `lease.targetContext`，tags 由 `buildEffectiveTags` 生成）。
- **T2（仅当 `state.groupDraft` 非空且 T1 有成功/已存在成员）**：`mediaGroupCommitDraft({...draft, sourceOpId: opUuid})`；结果写 `state.groupCommit`。
- **结果**（见 §8 状态表）：成功/摘要类结果 → `phase='summary'`；T1 意外抛错 → `importError` 置 + `phase='selecting-candidates'`（可重试）。
- **finally（必然执行）**：`cfLocked=false`、`importing=false`、`releaseLease()`（cleanup 恰一次）。**确保 importing 永不残留**。source token 在进入 summary 时 revoke；T1 抛错回 selecting-candidates 时 source 保留（可 retry）。

### 7.5 close()

- `importing` 时拒绝；否则 `dispOp(currentOp)`（releaseLease + revoke source + cancelW + 状态重置）。

---

## 8. 全部状态转换图

| 当前 | 允许进入 | 触发 |
|---|---|---|
| idle | selecting-target（global）/ selecting-source（resource） | openFromGlobal / openForResourcePage |
| selecting-target | navigating-to-target | onTargetPageSelected |
| navigating-to-target | selecting-source（lease 建立） | onTPS 内部 |
| selecting-source | scanning（chooseSource folder）/ selecting-candidates（chooseSource file）/ selecting-target（back global）/ idle（back/close resource） | chooseSource/back/close |
| scanning | selecting-candidates（成功/失败） | 扫描 settle |
| selecting-candidates | importing（confirm）/ selecting-source（back）/ idle（close/ESC/遮罩） | confirm/back/close |
| importing | summary（T1 成功，含 T2 结果）/ selecting-candidates（T1 意外抛错，可重试） | confirm settle |
| summary | idle（close/ESC/遮罩） | close |

**confirm 结果唯一矩阵（P1-6）：**

| confirm 结果 | 离开 importing 后 phase | 可重试 | 可返回 | 可关闭 | cleanup | candidates/source |
|---|---|---|---|---|---|---|
| T1 成功（含 T2 成功或部分失败） | summary | 否 | 否 | 是 | finally 一次 | 关闭时清（source 已 revoke） |
| T1 意外抛错（如 getExistingItems 抛错） | selecting-candidates | 是 | 是 | 是 | finally 一次 | 保留 |
| saveData 抛错且内部回滚（summary.failed>0） | summary | 否 | 否 | 是 | finally 一次 | 关闭时清 |
| 全部 duplicate/skipped（succeeded=0） | summary | 否 | 否 | 是 | finally 一次 | 关闭时清 |
| StorageBinding 单项失败（executeBatchImport 内 warn 继续） | summary（成功） | 否 | 否 | 是 | finally 一次 | 关闭时清 |
| onImported 抛错（数据已保存） | summary（+importError/toast） | 否 | 否 | 是 | finally 一次 | 关闭时清 |
| T2 分组提交部分失败（成员未命中记 skipped） | summary（+groupCommit） | 否 | 否 | 是 | finally 一次 | 关闭时清 |

**防锁死**：`finally` 无条件复位 `cfLocked/importing` 并运行 `releaseLease`；phase 必被设为 summary 或 selecting-candidates，故不存在残留 `importing`。

---

## 9. cleanup / onImported / context lease 次数矩阵

| 链路 | A.onCleanup | B.onCleanup | onImported | 说明 |
|---|---|---|---|---|
| 目标 A → Back → 目标 B → Close | 1（Back 时） | 1（Close 时） | 0 | 每目标恰一次 |
| 目标 A → Back → 目标 B → Confirm 成功 | 1（Back 时） | 1（confirm finally） | B 的 1 次（succeeded>0） | — |
| 目标 A → Back → 目标 B → Confirm 失败 | 1 | 1（finally） | 0 | — |
| 连续切换 A→B→C→Close | A1、B1（各自 Back 时）、C1（Close） | — | 0 | 逐目标释放 |
| 等待页面 context 超时 | 0（未建立 lease） | — | 0 | waitForPC 超时，无 lease |
| 导航失败 | 0（未建立 lease） | — | 0 | navigateTo 抛错，failOperation |
| cleanup 自身抛错 | 1（makeCO 捕获） | — | — | makeCO 先标记 called 再 try/catch，lease 仍清 |
| retry 成功/失败 | 0 | 0 | 0 | retry 不释放 |
| Back 到源选择但不更换目标 | 0 | — | 0 | lease 保留 |
| Close/ESC/遮罩 | 1（当前 lease） | — | 0 | dispOp |
| importing 关闭尝试 | 0（被拒） | — | 0 | importing 锁定 |

规则：**releaseLease 恰一次运行当前租约的 onCleanup，绝不覆盖尚未执行的 once callback**（makeCO 已保证 once；releaseLease 只在离开目标或操作结束时调用）。

---

## 10. 可编译的 preflightImportConflicts 签名

```ts
export interface PreflightImportConflictResult {
  conflicts: CandidateConflict[]   // 与 candidates 一一对应、同序
  existingPathSet: Set<string>     // normalizePathForComparison 后的已存在路径集合
}

export function preflightImportConflicts(
  request: { candidates: ImportCandidate[]; pageResourceType: string },
  deps: BatchImportDependencies,
): PreflightImportConflictResult
```

`CandidateConflict` 结构沿用上一版（`{ absolutePath, kind: 'duplicateInDB'|'duplicateInBatch'|'unsupported'|'none', reason, displayPath }`），仅来源改为下述共用原语。

---

## 11. preflight 与 executeBatchImport 共用分类原语

抽取**唯一**纯分类函数（放 `BatchImportService.ts`，导出供 executeBatchImport 与 preflight 共用）：

```ts
export type ClassifyOutcome =
  | { kind: 'duplicateInDB' }
  | { kind: 'duplicateInBatch' }
  | { kind: 'unsupported'; reason: 'typeMismatch' }
  | { kind: 'importable' }

export function classifyImportCandidate(
  candidate: ImportCandidate,
  pageResourceType: string,
  deps: BatchImportDependencies,
  existingPathSet: Set<string>,
  batchSeen: Set<string>,   // 已“可导入”候选的规范化路径累计集合
): ClassifyOutcome {
  const normPath = normalizePathForComparison(candidate.absolutePath)
  if (isPathInSet(normPath, existingPathSet)) return { kind: 'duplicateInDB' }
  if (batchSeen.has(normPath)) return { kind: 'duplicateInBatch' }
  const descriptor = deps.resourceClassMap[pageResourceType]
  if (!descriptor) return { kind: 'unsupported', reason: 'typeMismatch' }
  const accepted = descriptor.resourceClass?.acceptedExtensions || []
  const extOk = candidate.kind === 'folder'
    ? accepted.includes('<folder>')
    : accepted.includes('*') || accepted.some(e => e.toLowerCase() === candidate.extension.toLowerCase())
  if (!extOk) return { kind: 'unsupported', reason: 'typeMismatch' }
  return { kind: 'importable' }
}
```

- `preflightImportConflicts`：先 `buildExistingPathSet(deps.getExistingItems)` 一次；遍历 candidates 调 `classifyImportCandidate`；`importable` 时把 normPath 加入 `batchSeen`；产出 `conflicts[]`。**不调 saveData、不建 StorageBinding、不改 existingItems、不写库。**
- `executeBatchImport`：重构为对步骤 1~5 调用同一 `classifyImportCandidate`；步骤 6（createResource/StorageBinding/写入/回滚）**保持原样**。`batchPathSet` 仍在 createResource 成功后加入（原有语义）。
- **已知唯一差异**：preflight 在“可导入”即加入 `batchSeen`，executeBatchImport 在 createResource 成功后才加入 `batchPathSet`。createResource/StorageBinding 失败属于写入期副作用，preflight **不预判**（不把它们标为冲突），故不违反“createResource 或 StorageBinding 失败不能被错误预报成扫描冲突”。
- **口径唯一**：最终冲突权威 = `descriptor.resourceClass.acceptedExtensions`（executeBatchImport typeMismatch 的唯一来源）。`getScanStrategy(...).extensions` 只是其 `.slice()`，本设计**不再让 preflight 引用 getScanStrategy**；getScanStrategy 退出扫描路径（扫描策略由主进程 `SCAN_POLICY` 派生）。

---

## 12. 分组草案 → 导入后提交（唯一提交语义，P1-5）

**采用推荐方案：扫描期只存草案（零写库），普通导入成功后再提交媒体组。**

- **草案阶段（selecting-candidates，零写库）**：`BatchImportGroupingStep` 开启后调用 `mediaGroupScanRootFromImportSource({sourceToken})` 派生一次性 rootToken → `mediaGroupStartScan({pageId, rootToken})`（只读，返回 `{scanSessionId, groups}`）→ 用户勾选组/成员/角色，形成 `GroupDraft`，经 `setGroupDraft(draft)` 写入 `state.groupDraft`。**不调用 `mediaGroupConfirmCandidates`（该接口会建资源写库，故批量导入流程禁用之）。**
- **提交阶段（confirm 内，T2）**：`executeBatchImport`（T1）成功后，若存在 `state.groupDraft`，调用新 `mediaGroupCommitDraft`（T2）：主进程**重新 detectExistingResources** 拾取 T1 刚写入的资源 → 逐成员解析权威 `{resourceType, resourceId}`（alreadyImported 用 `existingReference`；T1 新导入者按规范化 realPath 命中重检测结果）→ 未命中者记 skipped 不建资源 → 单一事务只插入 groups+members。
- **两个事务之间的语义**：
  - T1 部分失败：只有 success + 已存在成员可入组；skipped/failed 成员从组草案剔除并计数。
  - 重复项：duplicateInDB 成员若在组草案中且 `existingReference` 可解析，则正常入组（引用既有资源）；无法解析则 skipped。
  - 取消：confirm 之前取消 → 无导入、无分组（草案丢弃）。
  - 摘要：最终 summary 区分“普通导入计数”+“分组提交计数（createdGroupIds/skippedMembers）”。
  - 重试：retry 重扫 → 丢弃旧草案 + 旧 scanSession；晚到分组结果按 operationId 丢弃。
- **单文件源禁用分组**：媒体组需要“主视频+同伴”多文件集合，单文件无同伴，故 `source.kind==='file'` 时分组开关隐藏/禁用。
- **folder 分组根一致性**：分组扫描根由 `source.sourceToken`（folder）派生，主进程校验后铸一次性 rootToken，保证与批量导入扫描根是**同一 realpath**。

`GroupDraft` / `GroupCommitResult`：

```ts
export interface GroupDraftMember { candidateId: string; role: 'main'|'cover'|'alternateVideo'|'gallery'|'subtitle'|'audioTrack'|'attachment' }
export interface GroupDraftGroup { groupCandidateId: string; displayName: string; members: GroupDraftMember[] }
export interface GroupDraft { scanSessionId: string; groups: GroupDraftGroup[] }
export interface GroupCommitResult { ok: boolean; createdGroupIds: string[]; skippedMembers: Array<{ candidateId: string; reason: string }>; error?: string }
```

---

## 13. 数据库写入点、事务边界、部分失败与摘要语义

| 阶段 | 写库？ | 事务 | 说明 |
|---|---|---|---|
| 源选择/扫描/候选/preflight | 否 | — | 只读 + 主进程能力令牌（内存） |
| 分组草案（媒体组扫描） | 否 | — | `mediaGroupStartScan` 只读（scanDirectory + createScanSession 内存） |
| 普通导入（T1，confirm） | 是 | `executeBatchImport`：push→一次 saveData→失败回滚 | 语义冻结不变 |
| 分组提交（T2，confirm） | 是 | `mediaGroupCommitDraft` 单一事务只插 groups+members | 只引用已存在资源 |
| 关闭/取消/ESC/遮罩/Back | 否 | — | 不触发任何写入 |

- **T1 与 T2 是两个独立事务**，非原子：T2 失败不回溯 T1（普通导入已落库），最终 summary 报告“导入成功、分组提交失败”的独立状态；T1 部分失败时 T2 只对可解析成员建组。
- **真实 database.db 会被触碰**：T1（saveData → sqlite）与 T2（media-group-commit-draft）都会写真实库——上一版“任何新路径不触碰 database.db”的表述作废，本设计**明确承认**这两处写库点，且测试只用临时库/:memory:。
- 摘要：`summary`（BatchImportSummary，冻结结构）+ 新增 `groupCommit`（createdGroupIds/skippedMembers/error），UI 分开展示。

---

## 14. 真实调用链（六条入口）

所有入口最终收敛到 coordinator 单例，差异仅在 lease 的建立方式与 targetContext：

1. **普通资源页工具栏导入**（`GRV:4385-4418`）：`openForResourcePage({...targetFolderContext: resolveImportFolderTarget() (通常 null)...})` → lease 建立 → selecting-source → chooseSource → scanning/selecting-candidates → confirm。
2. **文件夹窗口导入**（`GRV:4385-4418`，isFolderWindow）：targetFolderContext={folderWindowScope.folderId,...} → 同上。
3. **展开文件夹导入**（`GRV:1104-1131`）：pendingFolderContext → openForResourcePage({...targetFolderContext, onCleanup}) → 同上。
4. **创建文件夹后自动导入**（`GRV:1231-1243`）：folderCreate 结果 → openForResourcePage({...captured...}) → 同上。
5. **全局入口**（App 薄转发 → GlobalBatchImportHost.openBatchImport）：openFromGlobal → selecting-target → onTargetPageSelected → navigating-to-target（navigateTo+waitForPC 建立 lease）→ selecting-source → ...。
6. **retry 一致性**：任一链扫描失败后 retry 只读 `lease`（context+targetContext 深拷贝）与 `source.sourceToken`，不回查 `getRegisteredContext`、不回传路径。

---

## 15. 精确实施文件白名单（后续 23B-02 返工实施时）

| 文件 | 修改目的 |
|---|---|
| `electron/services/import-source-token.js`（新增） | importSourceToken 存储/校验/撤销/清理 |
| `electron/ipc/import-source-handlers.js`（新增）或 `dialog-handlers.js` | `import-select-folder-source` / `import-select-file-source` / `import-source-release` |
| `electron/ipc/import-scanner-handlers.js` | `import-scan-folder-source` / `import-build-file-candidate` |
| `electron/services/import-scanner.js` | `SCAN_POLICY` 表 + `buildSingleFileCandidate` 纯函数（消费 realPath，不由 renderer 传） |
| `electron/ipc/media-group-handlers.js` | `media-group-scan-root-from-import-source` / `media-group-commit-draft` |
| `electron/database/media-group-repository.js` | `commitDraftGroupsTx`（只引用已存在资源，复用 createGroupTx 校验） |
| `electron/preload.js` | 上述 6 个 preload 方法 |
| `src/global.d.ts` | 上述 API 类型 |
| `src/types/batch-import.ts` | `SourceCapability` / `CandidateConflict` / `GroupDraft` / `GroupCommitResult` |
| `src/services/BatchImportService.ts` | `classifyImportCandidate` + `preflightImportConflicts`；executeBatchImport 调用共用原语（写入/事务/回滚语义不变） |
| `src/composables/useBatchImportCoordinator.ts` | selecting-source phase、lease 模型、chooseSource/retryScan/back/setGroupDraft、confirm 状态转换 |
| `src/components/BatchImportDialog.vue` | 源选择步骤、scanWarnings/conflicts 展示、分组草案接线、retry/back 意图上抛 |
| 新增/修改 `src/components/batch-import/*.vue` | `BatchImportSourceStep.vue`（新增）；ScanStep/ConflictList/ConflictBadge/GroupingStep（改） |
| `src/styles/components/batch-import-overlay.scss` | 源选择/告警/冲突/分组草案流程类 |
| 测试 | 见 §17 |

---

## 16. 精确冻结文件清单

- `src/App.vue`（全程）
- `src/components/GenericResourceView.vue`（架构；四处 `openForResourcePage` 调用点与 `registerPageContext` 不改）
- 数据库、仓储与迁移的既有写入语义（`executeBatchImport` 的 push/saveData/回滚；`media-group-confirm-candidates`；`applyPreparedImportTx` 及所有既有 *Tx 写函数）
- 主题、首页、分类中心、详情栏、推荐
- 桌宠冻结区（`shared/pet-layout.json`、`electron/window/pet-window.js`、`electron/preload/pet-preload.js`、`src/components/pet/**`、`src/composables/pet/**`、`src/config/petActivity.ts`）
- `src/fun-ui`（既有脏嵌套工作区）
- `package.json`、lockfile、`tsconfig`

---

## 17. 测试设计（覆盖 §五.18 全部要求）

新增/修订 spec（仅 mock / `:memory:` / 独立临时目录，不访问真实 SaveData，无类型逃逸）：

| # | 要求 | 测试设计 |
|---|---|---|
| 1 | renderer 伪造 filePath/rootPath 被拒绝 | 直接调 `import-scan-folder-source` 传无 token 或伪造 token，断言 SOURCE_TOKEN_* 拒绝；renderer 不暴露任何接 path 的入口 |
| 2 | token sender 不匹配 | 用另一 webContentsId 校验 token，断言 WRONG_SENDER |
| 3 | token 过期 | 伪造 createdAt 超 TTL，断言 EXPIRED |
| 4 | token 在 Back/Close 后失效 | chooseSource→Back(换目标)/close→再 scan，断言 REVOKED |
| 5 | retry 只能重扫原权威源 | retry 断言调用 `importScanFolderSource` 且 token 不变，且不弹新选择器 |
| 6 | folder/file 两种源成功、取消、失败 | 覆盖选择成功/取消/不支持扩展/IPC 异常四态 |
| 7 | warnings 与候选同屏 | 顶层 `warnings[]` + 候选同屏，候选可选，不伪造成 candidate.warning |
| 8 | preflight 全分类与 executeBatchImport 共用规则 | 契约测试：descriptor 缺失/duplicateInDB/duplicateInBatch/`<folder>`/`*`/大小写/typeMismatch 逐条对比两份结果一致 |
| 9 | A→Back→B 的 cleanup 租约 | 断言 A.onCleanup 恰 1 次（Back 时）、B.onCleanup 恰 1 次（关闭/confirm） |
| 10 | confirm 失败不会困在 importing | executeBatchImport 抛错→phase 回 selecting-candidates、锁释放、可重试/关闭 |
| 11 | 分组流程不会发生未声明的提前写库 | 草案阶段断言未调 `mediaGroupConfirmCandidates`、未调 saveData；仅 confirm 后调 `mediaGroupCommitDraft` |
| 12 | 晚到扫描/分组结果不能污染新 operation | 旧 operationId 的扫描/分组 resolve 后丢弃 |
| 13 | 派生 rootToken 只对 folder token 生效 | file token 请求派生 → KIND_MISMATCH |
| 14 | cleanup 自身抛错不阻断 lease 释放 | onCleanup 抛错后仍可换目标/关闭，且仅一次 |

---

## 18. 从当前未通过代码迁移到修订实现的文件级步骤

1. 主进程能力层：新增 `import-source-token.js`。
2. 扫描策略：在 `import-scanner.js` 新增 `SCAN_POLICY` 与 `buildSingleFileCandidate`。
3. 源选择 IPC：新增 `import-select-folder-source`/`import-select-file-source`/`import-source-release`。
4. 扫描/候选 IPC：新增 `import-scan-folder-source`/`import-build-file-candidate`。
5. 媒体组 IPC：新增 `media-group-scan-root-from-import-source`/`media-group-commit-draft`（repository 增 `commitDraftGroupsTx`）。
6. preload + `global.d.ts`：补 6 个方法 + 类型。
7. 类型：`types/batch-import.ts` 增 SourceCapability/CandidateConflict/GroupDraft/GroupCommitResult。
8. service：`classifyImportCandidate` + `preflightImportConflicts`；executeBatchImport 复用原语（写入语义不变）。
9. coordinator：lease 模型 + 新 phase + chooseSource/retryScan/back/setGroupDraft + confirm 状态转换。
10. 组件：Dialog/SourceStep/ScanStep/ConflictList/ConflictBadge/GroupingStep + scss。
11. 测试：§17；删除上一版 candidate.warning 夹具与 registerPageContext 同对象伪装。
12. 文档同步。

---

## 19. Git、数据库、Backups、pet-data 与测试隔离声明

- 本轮只读设计：未运行测试/Build/Electron/npm；未访问真实 SaveData；未安装依赖；未 commit/push/publish/创建 PR/修改 remote；未 reset/checkout/restore/clean/stash。
- HEAD 保持 `013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 数据库基线 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`；主 Backups 670 files / 65863680 bytes；`pet-data.json` 不存在 —— 本设计不触碰。
- 用户已确认 `disguise/`、`disguise - 副本/` 及两张 README 图片删除是用户本人改动；本任务不恢复/覆盖/暂存/主张。
- `src/fun-ui` 既有脏状态与桌宠冻结区未触碰。

---

## 20. 文档同步

- 新增本报告；上一版 `23-batch-import-source-selection-context-retry-contract-design.md` 保留为历史证据（其 P1-1~P1-6 已被 ACCEPT-093 判不通过）。
- `MASTER-PLAN.md`：仅记录“待 Codex 验收的候选契约”，不写成已批准权威设计。
- `CURRENT-STATE.md`：状态更新为“设计返工完成，等待 Codex 独立验收；23B-02 仍未通过，禁止实施和进入 23B-03”。
