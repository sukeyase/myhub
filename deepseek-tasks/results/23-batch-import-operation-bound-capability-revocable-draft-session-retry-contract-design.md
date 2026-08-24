# 第23阶段｜批量导入操作绑定能力、可撤销分组会话与可重试提交契约修订设计

- 日期：2026-08-24
- 编号：23B-02 返工设计（第三轮，小范围只读契约返工，不实施代码）
- 性质：修订上一版 `23-batch-import-trusted-source-context-lease-grouping-commit-contract-design.md` 未通过项；本设计取代它，作为待 Codex 验收的**候选契约**（非已批准权威设计）。
- 验收前 HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- 上游结论：ACCEPT-091 通过（23B-01）；ACCEPT-092/093/094 均不通过（23B-02 实现与两版契约设计）。
- 交付范围：仅新增本报告，并同步 `deepseek-tasks/MASTER-PLAN.md` 与 `deepseek-tasks/CURRENT-STATE.md`。**未修改任何生产代码、测试代码、样式、locales、Electron/IPC、数据库、package.json/lockfile/tsconfig。**

---

## 1. ACCEPT-094 六项阻断逐条关闭表

| 阻断 | 本设计关闭方式 |
|---|---|
| P1-1 策略未绑定 capability | 源 token 在铸造时**不可变绑定** canonicalPageResourceType + policyId + policyVersion + strategy + extensionsSnapshot；后续 scan/build/draft 只接收 sourceToken，不再接收 pageResourceType |
| P1-2 派生 rootToken 可脱离父操作 | 取消两步派生；改为原子 IPC `media-group-start-draft-scan-from-import-source`，主进程一次完成校验+扫描+draft session 铸造，只返回 opaque draftSessionToken |
| P1-3 scanSession 未绑定操作且可 Close 后提交 | 新增主进程 `DraftSession`（绑定 parentSourceTokenId/pageId/resourceType/rootRealPath/state），级联撤销；commit 只信 session，不信 renderer pageId/sourceOpId/path |
| P1-4 T1 异常与 lease 生命周期矛盾 | T1 真抛错→回 selecting-candidates **保留 lease/source/candidates/groupDraft**，不跑 cleanup；cleanup 只在成功进 summary/Close/Back 离开目标时恰一次；给出 try/catch/finally 伪代码 |
| P1-5 T2 权威解析无接口 | 采用方案一：`group-candidate-scanner.js` 导出既有 `detectExistingResources`（加入白名单），T2 用它对 session 成员重检测，得到权威 existingReference |
| P1-6 commit-draft 契约不闭合 | §14 完整定义输入/返回联合类型、全部校验、事务、幂等、重放、稳定错误码 |

---

## 2. 唯一方案摘要

批量导入在 coordinator 单例内运行唯一状态机。磁盘访问全部经**主进程铸造的、策略绑定、操作绑定的 capability**：

- **源 capability（importSourceToken）**：仅主进程文件/文件夹选择器铸造，不可变绑定 sender + canonical realPath + source kind + canonicalPageResourceType + 扫描策略快照（strategy/extensionsSnapshot/policyId/policyVersion）+ canonicalPageId。
- **分组草案会话（DraftSession）**：由原子 IPC 在“校验源 capability → 媒体组只读扫描 → 铸造会话”中一次完成，绑定 parentSourceTokenId + pageId + resourceType + rootRealPath + 内部 groups/fingerprints + state，**可级联撤销**。renderer 只拿 opaque draftSessionToken + 安全投影。
- **提交（media-group-commit-draft）**：只信 draftSessionToken；主进程从 session 读取权威 pageId/rootRealPath/成员指纹，重新 `detectExistingResources` 拾取 T1 新导入资源，只引用已存在 resourceId 建组；全组单事务全成全败；未导入成员只记 skipped，不建资源/StorageBinding。
- **confirm**：T1（executeBatchImport）真抛错→回 selecting-candidates 且**保留 lease**（可重试）；saveData 内部吸收→进 summary；T2 失败进 summary 且不回滚 T1；`importing` 必然离开。

---

## 3. SourceCapability 主进程结构（含策略绑定）

```js
// electron/services/import-source-token.js
const TTL_MS = 600_000; const MAX_TOKENS = 50

token = {
  tokenId,                    // opaque capability id（crypto.randomUUID）
  webContentsId,              // sender 绑定
  kind,                       // 'file' | 'folder'
  canonicalPageId,            // coordinator 的 mgPageId || targetPageId（分组/导入目标页）
  canonicalPageResourceType,  // lease.context.resourceType（如 'Game'，选择时解析）
  policyId,                   // SCAN_POLICY[canonicalPageResourceType] 的标识
  policyVersion,              // SCAN_POLICY 表版本（表变更递增）
  strategy,                   // 'all-files'|'folders-as-resources'|'launcher-candidates'（快照）
  extensionsSnapshot,         // 不可变深拷贝数组（快照）
  realPath,                   // fs.realpathSync（主进程唯一权威根，不返 renderer）
  name,                       // basename
  extension,                  // file: 小写含 '.'；folder: ''
  createdAt, expiresAt, revoked,
}

createImportSourceToken(webContentsId, snapshot) -> tokenId
getImportSourceToken(tokenId, webContentsId) -> { ok:true, token } | { ok:false, code }
revokeImportSourceToken(tokenId, webContentsId) -> void   // 级联撤销子 draft session
deleteTokensByWebContentsId(webContentsId) -> void
__reset() // test only
```

---

## 4. 不可变扫描 policy 绑定方式

- 主进程新增 `SCAN_POLICY`（`electron/services/import-scanner.js` 或独立模块）：键为 pageResourceType（Game/Software/Image/Manga/SingleImage/Video/Anime/Novel/Audio/AudioFolder/Website/Other），值 `{ policyId, strategy, extensions }`；`SCAN_POLICY_VERSION` 整表版本号。
- `extensions` ≡ 对应 renderer ResourceClass 的 `acceptedExtensions`（契约测试断言相等）；`strategy` 派生规则同 `getScanStrategy`（全 `<folder>` → folders-as-resources；Game/Software → launcher-candidates；否则 all-files）。
- **选择源即绑定**：`import-select-folder-source`/`import-select-file-source` 都**必须接收并校验 `pageResourceType`**（∈ SCAN_POLICY，否则 `INVALID_PAGE_RESOURCE_TYPE`），铸 token 时把 policyId/policyVersion/strategy/extensionsSnapshot 冻结进 token。
- **后续 IPC 只接收 sourceToken**：`import-scan-folder-source` / `import-build-file-candidate` / `media-group-start-draft-scan-from-import-source` 一律不接收 pageResourceType；主进程从 token 读 policy。若为诊断仍携带 pageResourceType，必须与 token.canonicalPageResourceType 完全相等，否则 `SOURCE_POLICY_MISMATCH`。
- 覆盖用例（§20 测试）：Game token 改传 Other、Video token 改传 Anime、file token retry 改类型、folder token scan 改类型、未知类型、policy 版本失配 → 全部稳定拒绝。

---

## 5. DraftSession 主进程结构和状态机

```js
// electron/services/import-draft-session.js
const DRAFT_TTL_MS = 300_000; const MAX_DRAFT_SESSIONS = 20

draftSession = {
  draftSessionToken,          // opaque（crypto.randomUUID）
  webContentsId,              // sender
  parentSourceTokenId,        // 父源 capability（级联）
  canonicalPageId,            // = sourceToken.canonicalPageId
  canonicalPageResourceType,  // = sourceToken.canonicalPageResourceType
  operationCapabilityId,      // ≡ parentSourceTokenId（每操作唯一源）
  rootRealPath,               // = sourceToken.realPath
  internalGroups,             // scanDirectory 原始 groups（含 member.fingerprint/realPath/existingReference/alreadyGrouped）
  createdAt, expiresAt,
  state,                      // 'active' | 'committing' | 'consumed' | 'revoked'
  sourceOpId,                 // 广播回声值（主进程铸，非授权凭据）
}

createDraftSession(snapshot) -> draftSessionToken
getDraftSession(token, webContentsId) -> { ok:true, session } | { ok:false, code }
setDraftState(token, state) -> void        // active -> committing -> consumed/active(失败回退)
revokeDraftSession(token) -> void
revokeBySourceTokenId(sourceTokenId) -> void   // 级联
deleteByWebContentsId(wcId) -> void
__reset()
```

状态机：`active → committing → consumed`（成功）；`active → committing → active`（事务失败回退，可重试）；`active → revoked`（级联/显式撤销）。任何非 `active` 状态调 commit 都稳定失败且零写库。

---

## 6. source/draft 父子关系与级联撤销图

`importSourceToken`（每操作唯一）
  └─ `DraftSession`（0..1，分组扫描时创建；新 draft 替换旧 draft）

级联规则：`revokeImportSourceToken` 内部调用 `importDraftSession.revokeBySourceTokenId(tokenId)`，使“撤销源”自动撤销其全部子会话；单独 `revokeDraftSession` 只撤销该会话（retry 重扫用）。

| 触发 | 撤销源 token | 撤销 draft session |
|---|---|---|
| Back 到源选择后重新 chooseSource | revoke 旧 + 铸新 | 级联 revoke 旧 |
| Back 到目标选择（global） | revoke | 级联 revoke |
| retry 重扫 | 保留 | revoke 旧（新 draft 替换） |
| Close / ESC / 遮罩 | revoke | 级联 revoke |
| confirm 成功（进 summary） | revoke | 级联 revoke |
| confirm T1 真抛错（回 selecting-candidates） | 保留 | 保留（可 retry） |
| sender destroyed | delete | delete |
| TTL 到期 | evict | evict |
| 新 draft scan 替换旧 draft | 保留 | revoke 旧 |

Close/Back/revoke 后旧 draftSessionToken 调 commit → `DRAFT_SESSION_REVOKED`，零写库。

---

## 7. main → preload → renderer 全部 IPC 联合类型

（所有 handler 经 `secureHandle`；sender 身份 + 顶层帧 + 角色 + 脱敏。）

**A. 源选择（铸 token）**
```ts
// import-select-folder-source
req:  { pageId: string; pageResourceType: string }
resp: { success:true; sourceToken:string; displayPath:string }
    | { success:false; code:'CANCELLED'|'INVALID_PAGE_RESOURCE_TYPE'|'SOURCE_SELECTION_FAILED'; message:string }

// import-select-file-source
req:  { pageId: string; pageResourceType: string }
resp: { success:true; sourceToken:string; displayPath:string; name:string; extension:string; candidate:ImportCandidate }
    | { success:false; code:'CANCELLED'|'INVALID_PAGE_RESOURCE_TYPE'|'EXTENSION_NOT_ACCEPTED'|'NOT_A_FILE'|'SYMLINK_SKIPPED'|'SOURCE_SELECTION_FAILED'; message:string }
```

**B. 扫描/候选构建（只收 token）**
```ts
// import-scan-folder-source
req:  { sourceToken: string }
resp: { success:true; candidates:ImportCandidate[]; warnings:ImportWarning[] }
    | { success:false; code:SOURCE_TOKEN_*|'SCAN_ERROR'; message:string }

// import-build-file-candidate
req:  { sourceToken: string }
resp: { success:true; candidate:ImportCandidate }
    | { success:false; code:SOURCE_TOKEN_*|'FILE_CHANGED'|'EXTENSION_NOT_ACCEPTED'; message:string }

// import-source-release
req:  { sourceToken: string }
resp: { ok:true } | { ok:false; code:SOURCE_TOKEN_* }
```

**C. 分组草案（原子，只收 token）**
```ts
// media-group-start-draft-scan-from-import-source
req:  { sourceToken: string }
resp: { ok:true; data:{ draftSessionToken:string; groups:RendererGroupCandidate[]; sourceOpId:string } }
    | { ok:false; code:SOURCE_TOKEN_*|'INVALID_PAGE_ID'|'DATABASE_ERROR'; message:string }
// 说明：pageId 来自 sourceToken；无 renderer 传 pageId/rootPath；rootToken 不返回 renderer。
```

**D. 分组提交（只信 draftSessionToken）**
```ts
type ConfirmDraftMember = { candidateId: string; role: 'main'|'cover'|'alternateVideo'|'gallery'|'subtitle'|'audioTrack'|'attachment' }
type ConfirmDraftGroup  = { groupCandidateId: string; displayName?: string; members: ConfirmDraftMember[] }

// media-group-commit-draft
req:  { draftSessionToken: string; confirmed: ConfirmDraftGroup[] }
resp: { ok:true; data:{ createdGroupIds:string[]; skippedMembers:Array<{candidateId:string; reason:'NOT_IMPORTED'|'ALREADY_GROUPED'}> } }
    | { ok:false; code:DRAFT_SESSION_*|'INVALID_INPUT'|'GROUP_TOO_SMALL'|'MAIN_COUNT_INVALID'|'INVALID_ROLE'|'ROLE_TYPE_INCOMPATIBLE'|'RESOURCE_ALREADY_GROUPED'|'FILE_CHANGED'|'CANDIDATE_VALIDATION_FAILED'|'DATABASE_BUSY'|'DATABASE_ERROR'; message:string; failures?:Array<{candidateId:string; code:string}> }
// 说明：不接收 renderer 的 pageId/resourceType/rootPath/absolutePath/sourceOpId。
```

preload 新增方法：`importSelectFolderSource` / `importSelectFileSource` / `importScanFolderSource` / `importBuildFileCandidate` / `importSourceRelease` / `mediaGroupStartDraftScanFromImportSource` / `mediaGroupCommitDraft`；`src/global.d.ts` 同步类型。

---

## 8. 稳定错误码表

| 域 | 错误码 |
|---|---|
| 源 capability | `SOURCE_TOKEN_NOT_FOUND` / `SOURCE_TOKEN_WRONG_SENDER` / `SOURCE_TOKEN_REVOKED` / `SOURCE_TOKEN_EXPIRED` / `SOURCE_TOKEN_KIND_MISMATCH` / `SOURCE_POLICY_MISMATCH` |
| 源选择 | `INVALID_PAGE_RESOURCE_TYPE` / `EXTENSION_NOT_ACCEPTED` / `NOT_A_FILE` / `SYMLINK_SKIPPED` / `CANCELLED` / `SOURCE_SELECTION_FAILED` |
| 分组草案会话 | `DRAFT_SESSION_NOT_FOUND` / `DRAFT_SESSION_WRONG_SENDER` / `DRAFT_SESSION_REVOKED` / `DRAFT_SESSION_EXPIRED` / `DRAFT_SESSION_COMMITTING` / `DRAFT_SESSION_CONSUMED` / `DRAFT_SESSION_NOT_ACTIVE` |
| 提交校验/事务 | `INVALID_INPUT` / `GROUP_TOO_SMALL` / `MAIN_COUNT_INVALID` / `INVALID_ROLE` / `ROLE_TYPE_INCOMPATIBLE` / `RESOURCE_ALREADY_GROUPED` / `FILE_CHANGED` / `PATH_OUTSIDE_ROOT` / `CANDIDATE_VALIDATION_FAILED` / `DATABASE_BUSY` / `DATABASE_ERROR` / `UNAUTHORIZED` / `INVALID_PAGE_ID` |

所有错误脱敏（不泄露 realPath/堆栈/DB 内容）；`message` 用稳定文案，`failures[]` 只含 candidateId + 稳定 code。

---

## 9. CoordinatorPhase / CoordinatorState / ActiveOp / ContextLease 所有权

```ts
export type CoordinatorPhase = 'idle'|'selecting-target'|'navigating-to-target'|'selecting-source'|'scanning'|'selecting-candidates'|'importing'|'summary'

interface SourceCapability { sourceToken: string; kind:'file'|'folder'; displayPath: string; name?: string; extension?: string }
interface GroupDraft { draftSessionToken: string; groups: Array<{ groupCandidateId:string; displayName:string; members:Array<{candidateId:string; role:string}> }> }
interface GroupCommitResult { ok:boolean; createdGroupIds:string[]; skippedMembers:Array<{candidateId:string; reason:string}>; error?:string }

interface CoordinatorState {
  visible:boolean; phase:CoordinatorPhase; operationId:number; operationUuid:string
  targetPageId:string; availablePages:Array<{id:string;name:string;icon:string;resourceTypes:string[]}>
  source:SourceCapability|null; candidates:ImportCandidate[]; scanWarnings:ImportWarning[]
  conflicts:CandidateConflict[]; rootPath:string
  groupDraft:GroupDraft|null; groupCommit:GroupCommitResult|null
  loading:boolean; showSummary:boolean; summary:BatchImportSummary|null
  targetFolderContext:{targetFolderId?:string;syncFolderTags?:boolean;folderTags?:string[]}|null
  mgPageId:string; scanError:string; importError:string
}
```

私有：
```ts
interface TargetContextSnapshot { targetFolderId?:string; syncFolderTags?:boolean; folderTags?:string[] }
interface ContextLease { context:ResourcePageImportContext; targetContext:TargetContextSnapshot|null; cleanupOnce:{count:number;run():void} }
interface ActiveOp { opId:number; opUuid:string; entry:'global'|'resource'; pageId:string; resourceType:string; lease:ContextLease|null; source:SourceCapability|null }
```

所有权：`ActiveOp/ContextLease/source/targetContext` 私有；`state` 公开只读镜像；`reg` 仅供 `waitForPC` 解析新目标，已解析目标只读 `lease`。`state.source` 只含 token/kind/displayPath（无 realPath）。

---

## 10. 方法前后置条件

```ts
function chooseSource(kind:'file'|'folder'): Promise<boolean>
function retryScan(): Promise<boolean>
function back(): boolean
function setGroupDraft(draft: GroupDraft|null): void
function confirm(sc: ImportCandidate[], ct: string[]): Promise<BatchImportSummary|null>
function close(): void
// 已有：openForResourcePage/openFromGlobal/onTargetPageSelected/registerPageContext/getRegisteredContext
```

- **chooseSource(kind)**：前置 `phase==='selecting-source' && lease!==null && !importing && !scanLock`。folder → `importSelectFolderSource({pageId, pageResourceType})` 铸 token → `importScanFolderSource({sourceToken})`；file → `importSelectFileSource({pageId, pageResourceType})`（含候选）→ 直接 selecting-candidates。取消/失败停留 selecting-source。异步落地前校验 `operationId===capturedOpId`。
- **retryScan()**：前置 `phase==='selecting-candidates' && lease!==null && source!==null && !importing && !scanLock`。只消费 `source.sourceToken`（folder→scan，file→build）。不重新选择、不回查 `getRegisteredContext`、不传 pageResourceType。撤销旧 draft session。不跑 cleanup、不递增 operationId。`scanLock` 防重入。
- **back()**：前置 `phase∈{'selecting-source','selecting-candidates'} && !importing`。selecting-candidates→selecting-source（保留 lease/source，清 candidates/scanWarnings/conflicts/scanError/rootPath，撤销 draft session）；selecting-source（global）→ releaseLease + revoke source + 级联撤销 draft + selecting-target；selecting-source（resource）→ 等价 close。
- **close()**：`importing` 拒绝；否则 dispOp（releaseLease + revoke source + 级联撤销 draft + reset）。
- **confirm(sc,ct)**：见 §11/§12。

---

## 11. confirm 的 try/catch/finally 伪代码（P1-4 唯一语义）

```ts
async function confirm(sc, ct): Promise<BatchImportSummary|null> {
  if (cfLocked || importing) return null
  if (!currentOp || !currentOp.lease) return null
  if (currentOp.opId !== state.operationId) return null
  if (state.phase !== 'selecting-candidates') return null
  if (state.scanError || !state.rootPath || !state.candidates?.length || !sc?.length) return null
  // 权威候选解析（不变，见既有 v8 逻辑）
  const resolved = resolveAuthoritativeCandidates(sc)
  if (!resolved.length) return null

  const op = currentOp; const lease = currentOp.lease; const o = state.operationId
  cfLocked = true; importing = true; loading = true; importError = ''
  state.phase = 'importing'

  try {
    // ---- T1：普通导入（executeBatchImport 内部吸收 saveData 错误并返回 failed 摘要）----
    const req = { candidates: resolved, commonTags: buildEffectiveTags(ct, lease.targetContext),
                  rootPath: op.source ? state.rootPath : state.rootPath,
                  pageResourceType: lease.context.resourceType,
                  targetFolderId: lease.targetContext?.targetFolderId, syncFolderTags: lease.targetContext?.syncFolderTags }
    const result = await executeBatchImport(req, bd(lease.context), lease.context.saveData)

    // ---- T1 完成（成功或 saveData 内部回滚失败摘要）----
    state.summary = result

    // ---- T2：分组提交（独立 try，失败不回滚 T1，也不抛给外层 catch）----
    if (state.groupDraft) {
      try {
        state.groupCommit = await mediaGroupCommitDraft({ draftSessionToken: state.groupDraft.draftSessionToken, confirmed: buildConfirmFromDraft(state.groupDraft) })
      } catch (e) {
        state.groupCommit = { ok:false, createdGroupIds:[], skippedMembers:[], error: sanitize(e) }
      }
    }

    state.showSummary = true; state.loading = false; state.phase = 'summary'
    revokeSource(op)   // 操作完成：撤销源 + 级联撤销 draft session

    if (result.succeeded > 0 && lease.context.onImported) {
      try { await lease.context.onImported(result) }
      catch { state.importError = '导入已完成，但页面刷新失败'; lease.context.notify.toast('warning','导入完成','导入已完成，但页面刷新失败') }
    }
    if (result.succeeded > 0) { /* toast 成功/重复/跳过/失败计数（既有语义） */ }
    return result
  } catch (e) {
    // ---- T1 真正抛出异常（getExistingItems 等；saveData 失败已被 executeBatchImport 吸收）----
    if (state.operationId !== o) return null
    state.importError = '导入过程中发生错误'; state.loading = false
    state.phase = 'selecting-candidates'   // 可重试；**保留 lease/source/candidates/groupDraft**
    lease.context.notify.toast('error','导入失败','导入过程中发生错误')
    return null
  } finally {
    if (state.operationId === o) {
      cfLocked = false; importing = false
      // 仅成功进 summary 时释放 lease；抛错回 selecting-candidates 时保留 lease 供重试/back/close
      if (state.phase === 'summary') releaseLease()
    }
  }
}
```

---

## 12. T1 返回摘要 vs 真正 throw 的区别

| 情形 | executeBatchImport 行为 | confirm 结果 | lease | cleanup |
|---|---|---|---|---|
| A. saveData 抛错（内部吸收并回滚） | 返回 summary（items 标 failed） | 进 summary（failed>0） | 释放 | finally 一次 |
| A2. 全部 duplicate/skipped | 返回 summary（succeeded=0） | 进 summary | 释放 | finally 一次 |
| A3. StorageBinding 单项失败（warn 继续） | 返回 summary（成功） | 进 summary | 释放 | finally 一次 |
| B. executeBatchImport 真正 throw（如 getExistingItems 抛错） | 抛异常 | 回 selecting-candidates（可重试） | **保留** | 不跑（后续成功/Close/Back 离开目标时恰一次） |
| onImported 抛错（数据已保存） | 已返回 summary | 进 summary（+importError/toast） | 释放 | finally 一次 |
| T2 提交失败 | 独立 try 捕获 | 进 summary（groupCommit.error） | 释放 | finally 一次 |

---

## 13. T2 权威 resourceId 解析函数签名与位置（方案一）

- **位置**：`electron/services/group-candidate-scanner.js`（加入实施白名单，仅新增导出，不改行为）。
- **签名**（导出既有内部函数）：`detectExistingResources(files: Array<{ fingerprint: { normalizedRealPath: string } }>, db): void` —— 按 canonical path 匹配 DB，命中即写 `existingReference={resourceType,resourceId}`、`alreadyImported=true`、`alreadyGrouped`。
- **解析规则**（沿用真实实现，不复制新逻辑）：
  - canonical path 比较：`group-candidate-scanner.normalizePathForComparison(dbPath) === fingerprint.normalizedRealPath`（同一函数，已导出）。
  - resource table 白名单：`RESOURCE_TABLES`（`resource-table-map.js`）。
  - `jsonData` 解析失败 → 跳过该行（continue）。
  - `resourceType` canonical identity：`canonicalResourceIdentity(data.resourceType)`，非法或 `identityToTableName(identity)!==tableName` → 跳过。
  - 同一路径多条 DB 记录：首个命中即 break（与既有语义一致）；若要更严格可返回 `AMBIGUOUS`，本设计沿用既有“首个命中 + 表名一致性校验”。
  - pageId 归属：由 commit 事务内 `resolveGroupPagePolicyTx(db, session.canonicalPageId)` 校验（允许类型含 video）+ 每成员 `checkRoleCompatibility` 校验；路径→identity 解析本身不按 pageId 过滤。
  - 已分组资源：`detectExistingResources` 设 `alreadyGrouped`；commit 阶段对 `alreadyGrouped` 成员报 `RESOURCE_ALREADY_GROUPED`（或记 skipped，见 §14）。
- **提交时调用**：commit handler 把 session.internalGroups 展平为 members 数组，重跑 `detectExistingResources(members, db)` 拾取 T1 新导入资源；随后对每成员读 `existingReference` 得到权威 resourceId；无 → 未导入，记 skipped，不建资源、不建 StorageBinding。

---

## 14. commit-draft 全部输入校验、事务、幂等与重放语义

**输入**：`{ draftSessionToken, confirmed: ConfirmDraftGroup[] }`（不接收 pageId/resourceType/rootPath/absolutePath/sourceOpId）。

**第 0 步（会话）**：`draftSessionToken` 必须存在、sender 匹配、未过期、`state==='active'`，否则 `DRAFT_SESSION_*`（零写库）。校验通过后原子置 `state='committing'`（同步，先于任何 await），阻断并发/重放。

**第 1 步（输入形状，事务前）**：
- `confirmed` 非空、≤100；每组 `groupCandidateId` 必须 ∈ session.groups 且全局唯一；每组 `members` 非空、≤200、组内 `candidateId` 不重复；每个 `candidateId` 必须属于对应 session group；同一 candidateId 不得跨多组重复出现（否则 `CANDIDATE_VALIDATION_FAILED`）。
- 每组有效成员 ≥2（`GROUP_TOO_SMALL`）、恰一个 `main`（`MAIN_COUNT_INVALID`）；`role` ∈ 白名单（`INVALID_ROLE`）；`displayName` 存在时 ≤256 字符、非空串（否则 `INVALID_INPUT`）。
- **commonTags 禁止**：本 IPC 不接受 `commonTags`（普通导入已在 T1 落 Tag；分组只建组不写 Tag），传了即 `INVALID_INPUT`。

**第 2 步（权威解析 + TOCTOU，事务前，但已持 DB 只读）**：
- 展平 session 成员，重跑 `detectExistingResources`（拾取 T1 新导入）。
- 对每确认成员解析权威 `{resourceType, resourceId}`：有 `existingReference` → 使用；无 → 记 `skipped(reason:'NOT_IMPORTED')` 并排除（不建资源/StorageBinding）。
- 排除后每组重校验 ≥2 成员 + 恰一 main；不足则该组失败（全成失败语义）。
- TOCTOU：对每被引用资源 `realpathSync` + `statSync.isFile()` + `normalizePathForComparison(realPath)===member.fingerprint.normalizedRealPath` + size/mtime 一致（否则 `FILE_CHANGED`）；`isPathInsideRoot(session.rootRealPath, realPath)`（否则 `PATH_OUTSIDE_ROOT`）。
- `alreadyGrouped` 成员 → `RESOURCE_ALREADY_GROUPED`（整笔失败，见下）；角色兼容 `checkRoleCompatibility`（`ROLE_TYPE_INCOMPATIBLE`）。

**第 3 步（事务，全成全败）**：`media-group-repository.commitDraftGroupsTx(db, pageId, preparedGroups)` —— 单一事务只插 `media_groups` + `media_group_members`（只引用已存在资源；不调 `createResourceRowTx`、不建 StorageBinding、不改页索引），复用 `resolveAuthoritativeMemberTx`/`checkRoleCompatibility`/已分组检查`。任何失败 → 整笔回滚，返回 `{ok:false, code, failures}`。

**第 4 步（结果）**：
- 成功：`state='consumed'`，广播（`sourceOpId=session.sourceOpId`），返回 `{ok:true, data:{createdGroupIds, skippedMembers}}`。
- 事务/校验失败：`state='active'`（可重试，用户修正后重提交），返回 `{ok:false, code, message, failures}`；`skippedMembers` 只在成功结果里出现，失败组与 skipped 成员区分。
- 重放：`committing` 期间二次调用 → `DRAFT_SESSION_COMMITTING`；`consumed` 后再调 → `DRAFT_SESSION_CONSUMED`；`revoked` → `DRAFT_SESSION_REVOKED`。三者均零写库。
- 提交进行中 Close/Back：coordinator 在 `importing` 拒绝 Close/Back/ESC/遮罩，故 commit 进行中不会被关闭打断；会话状态由主进程 `committing→consumed/active` 原子推进。

---

## 15. Back/Close/retry/reselect/TTL/sender destroyed 清理矩阵

| 触发 | source token | draft session | lease | cleanup |
|---|---|---|---|---|
| Back(候选→源选择) | 保留 | revoke | 保留 | 否 |
| Back(源选择→目标选择, global) | revoke+级联 | 级联 revoke | releaseLease | 是（旧目标一次） |
| Back(源选择→close, resource) | revoke+级联 | 级联 revoke | releaseLease | 是 |
| retry 重扫 | 保留 | revoke 旧（新替换） | 保留 | 否 |
| 重新 chooseSource | revoke 旧 + 铸新 | 级联 revoke 旧 | 保留 | 否 |
| Close/ESC/遮罩 | revoke+级联 | 级联 revoke | releaseLease | 是 |
| confirm 成功(进 summary) | revoke+级联 | 级联 revoke | releaseLease | 是 |
| confirm T1 真抛错(回候选) | 保留 | 保留 | 保留 | 否 |
| sender destroyed | delete | delete | — | 否（主进程清理） |
| TTL 到期 | evict | evict | — | 否 |

---

## 16. cleanup / onImported 次数矩阵

| 链路 | 目标A.onCleanup | 目标B.onCleanup | onImported | 说明 |
|---|---|---|---|---|
| A→Back→B→Close | 1(Back时) | 1(Close时) | 0 | 每目标恰一次 |
| A→Back→B→Confirm成功 | 1 | 1(finally) | B 1次(succeeded>0) | — |
| A→Back→B→Confirm失败(T1真抛错) | 1(Back时) | 0(保留lease) | 0 | 后续Close时B再1次 |
| 连续换目标 A→B→C→Close | A1、B1(各自Back时)、C1(Close) | — | 0 | — |
| 等待 context 超时 | 0(未建lease) | — | 0 | — |
| 导航失败 | 0 | — | 0 | — |
| cleanup 自身抛错 | 1(makeCO捕获) | — | — | lease仍清 |
| retry 成功/失败 | 0 | 0 | 0 | — |
| T1 真抛错后再次 confirm 成功 | 0(未换目标) | 0(仍同lease) | 1 | 同 lease 不重复 cleanup |
| T1 真抛错后 Close | 1(Close时) | — | 0 | — |
| Close/ESC/遮罩 | 1(当前lease) | — | 0 | — |
| importing 关闭尝试 | 0(拒绝) | — | 0 | — |

---

## 17. 精确实施文件白名单（后续实施时）

| 文件 | 修改目的 |
|---|---|
| `electron/services/import-source-token.js`（新增） | 源 capability 存储/校验/撤销（策略绑定） |
| `electron/services/import-draft-session.js`（新增） | DraftSession 存储/状态机/级联撤销 |
| `electron/services/import-scanner.js` | 增 `SCAN_POLICY` + `SCAN_POLICY_VERSION` |
| `electron/services/group-candidate-scanner.js` | 仅导出 `detectExistingResources`（窄接口，不改行为） |
| `electron/ipc/import-source-handlers.js`（新增）或 `dialog-handlers.js` | `import-select-folder-source`/`import-select-file-source`/`import-source-release` |
| `electron/ipc/import-scanner-handlers.js` | `import-scan-folder-source`/`import-build-file-candidate` |
| `electron/ipc/media-group-handlers.js` | `media-group-start-draft-scan-from-import-source`/`media-group-commit-draft` |
| `electron/database/media-group-repository.js` | `commitDraftGroupsTx`（只引用已存在资源，复用 resolve/checkRole/已分组校验） |
| `electron/preload.js` | 上述 7 个 preload 方法 |
| `src/global.d.ts` | 上述 API 类型 |
| `src/types/batch-import.ts` | SourceCapability/GroupDraft/GroupCommitResult/CandidateConflict |
| `src/services/BatchImportService.ts` | `classifyImportCandidate` + `preflightImportConflicts`；executeBatchImport 复用原语（写入语义不变） |
| `src/composables/useBatchImportCoordinator.ts` | phase/lease/source/groupDraft/chooseSource/retryScan/back/confirm 状态转换 |
| `src/components/BatchImportDialog.vue` | 源选择/告警/冲突/分组草案接线、retry/back 意图上抛 |
| 新增/修改 `src/components/batch-import/*.vue` | SourceStep（新增）、ScanStep/ConflictList/ConflictBadge/GroupingStep（改） |
| `src/styles/components/batch-import-overlay.scss` | 流程级类 |
| 测试 | §20 |

---

## 18. 精确冻结文件清单

- `src/App.vue`（全程）
- `src/components/GenericResourceView.vue`（架构及四处 `openForResourcePage` 与 `registerPageContext`）
- `executeBatchImport` 的 push/saveData/回滚事务语义（`BatchImportService.ts` 内既有函数不改写入语义）
- `media-group-confirm-candidates` 与 `applyPreparedImportTx`（独立媒体组特性继续用，批量导入禁用之）
- 既有数据库迁移（`electron/database/sqlite.js` 迁移、`migration-*.js`）
- 主题、首页、分类中心、详情栏、推荐
- 桌宠冻结区（`shared/pet-layout.json`、`electron/window/pet-window.js`、`electron/preload/pet-preload.js`、`src/components/pet/**`、`src/composables/pet/**`、`src/config/petActivity.ts`）
- `src/fun-ui`（既有脏嵌套工作区）
- `package.json`、lockfile、`tsconfig`

（`group-candidate-scanner.js` 与 `root-token.js`：本设计只对前者做“导出 detectExistingResources”的窄改动，已列入白名单；`root-token.js` **不改**——本设计不再产生脱离父操作的独立 rootToken。）

---

## 19. 从当前未通过实现迁移的文件级步骤

1. 主进程策略：`import-scanner.js` 增 `SCAN_POLICY` + 版本号。
2. 能力层：新增 `import-source-token.js`、`import-draft-session.js`（含级联）。
3. 窄导出：`group-candidate-scanner.js` 导出 `detectExistingResources`。
4. 源选择 IPC：`import-select-folder-source`/`import-select-file-source`/`import-source-release`。
5. 扫描/候选 IPC：`import-scan-folder-source`/`import-build-file-candidate`（只收 token）。
6. 分组 IPC：`media-group-start-draft-scan-from-import-source`/`media-group-commit-draft`（repository 增 `commitDraftGroupsTx`）。
7. preload + `global.d.ts` + `types/batch-import.ts`。
8. service：`classifyImportCandidate` + `preflightImportConflicts`；executeBatchImport 复用原语。
9. coordinator：lease + source/groupDraft + chooseSource/retryScan/back/confirm 状态转换。
10. 组件 + scss。
11. 测试（§20），删除上一版不可达夹具。
12. 文档同步。

---

## 20. 完整测试清单

| # | 用例 | 断言 |
|---|---|---|
| 1 | 同一 source token 切换 pageResourceType 被拒绝 | scan/build 带诊断 pageResourceType 与 token 不等 → `SOURCE_POLICY_MISMATCH` |
| 2 | folder/file token policy 均不可变 | Game token 传 Other、Video 传 Anime 均拒绝；retry 换类型拒绝 |
| 3 | Back/Close 后未启动的 draft scan 被拒绝 | 撤销源后调 draft-scan → `SOURCE_TOKEN_REVOKED` |
| 4 | Back/Close 后旧 draft commit 被拒绝且零写库 | `DRAFT_SESSION_REVOKED`，saveData/媒体组写均为 0 |
| 5 | retry 撤销旧 draft session | retry 后旧 draftSessionToken commit → `DRAFT_SESSION_REVOKED` |
| 6 | sender 不匹配 / TTL / replay | 跨 sender → `WRONG_SENDER`；过期 → `EXPIRED`；二次 commit → `CONSUMED` |
| 7 | T1 throw 后 lease 保留且可再次 confirm | 首次 confirm 真抛错→selecting-candidates，lease 非 null；再 confirm 成功 |
| 8 | saveData 返回失败摘要后进入 summary | executeBatchImport 内部回滚 → phase=summary，cleanup 一次 |
| 9 | draft candidate/group 伪造 | groupCandidateId/candidateId 不属于 session → `CANDIDATE_VALIDATION_FAILED` |
| 10 | 同 candidate 跨组重复 | → `CANDIDATE_VALIDATION_FAILED` |
| 11 | 角色不兼容 | 非视频 main、role 与类型不符 → `ROLE_TYPE_INCOMPATIBLE`/`INVALID_ROLE` |
| 12 | 事务失败后的 session 状态 | DB 失败 → `{ok:false}` 且 session 回 `active` 可重试 |
| 13 | 双击 confirm 只产生一次写入 | 第二次 → `DRAFT_SESSION_COMMITTING`/`CONSUMED`，写库一次 |
| 14 | 未导入成员 skipped 且不创建资源/StorageBinding | 断言无 `createResourceRowTx`、无 StorageBinding，成员进 skippedMembers |
| 15 | T2 只能引用权威 DB resourceId | 伪造 resourceId 被拒；只接受 detectExistingResources 命中的 existingReference |
| 16 | cleanup 每个目标恰一次 | A→Back→B→Close/Confirm 矩阵断言 onCleanup 各 1 次 |
| 17 | 晚到 scan/commit 不污染新 operation | 旧 operationId 的 scan/commit resolve 后丢弃 |
| 18 | preflight 全分类与 executeBatchImport 共用规则 | descriptor 缺失/duplicateInDB/duplicateInBatch/`<folder>`/`*`/大小写/typeMismatch 两份结果一致 |
| 19 | warnings 与候选同屏，不伪造成 candidate.warning | 顶层 `warnings[]` + 候选同屏可选 |
| 20 | 单文件源禁用分组 | file token 请求 draft-scan → `SOURCE_TOKEN_KIND_MISMATCH` |

（全部使用 mock / `:memory:` / 独立临时目录，不访问真实 SaveData，无类型逃逸。）

---

## 21. Git、数据库、Backups、pet-data 与隔离声明

- 本轮只读设计：未运行 tsc/测试/Build/Electron/npm install/npm ci；未访问真实 SaveData；未安装依赖；未 commit/push/publish/创建 PR/修改 remote；未 reset/checkout/restore/clean/stash。
- HEAD 保持 `013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 数据库基线 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`；主 Backups 670 files / 65863680 bytes；`pet-data.json` 不存在 —— 本设计不触碰。
- 用户已确认 `disguise/`、`disguise - 副本/` 及两张 README 图片删除是其本人改动；本任务不恢复/覆盖/归因。
- `src/fun-ui` 既有脏状态、桌宠冻结区、上一轮未通过的生产/测试改动均原样保留。

---

## 22. 文档同步

- 新增本报告；上一版 `23-batch-import-trusted-source-context-lease-grouping-commit-contract-design.md` 及其 ACCEPT-094 验收保留为历史证据。
- `MASTER-PLAN.md`：仅记录“待 Codex 验收的候选契约”，不登记为权威实施设计。
- `CURRENT-STATE.md`：状态更新为“本轮修订设计完成，等待 Codex 独立验收；23B-02 仍未通过，禁止实施和进入 23B-03”。
