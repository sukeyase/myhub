# 第23阶段｜批量导入页面策略授权与跨类型分组资源落地契约定稿

- 日期：2026-08-24
- 编号：23B-02 返工设计（第四轮·最终定稿，只读，不实施代码）
- 性质：修订上一版 `23-batch-import-operation-bound-capability-revocable-draft-session-retry-contract-design.md` 未通过项；本设计取代它，作为待 Codex 验收的**候选契约**（非已批准权威设计）。
- 验收前 HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- 上游结论：ACCEPT-091 通过；ACCEPT-092/093/094/095 均不通过。
- 交付范围：仅新增本报告，并同步 `deepseek-tasks/MASTER-PLAN.md` 与 `deepseek-tasks/CURRENT-STATE.md`。**未修改任何生产代码、测试代码、样式、locales、Electron/IPC、数据库、package.json/lockfile/tsconfig。**

---

## 1. ACCEPT-095 六项阻断关闭表

| 阻断 | 本定稿关闭方式 |
|---|---|
| P1-1 无页面策略配对 | 新增主进程 `PAGE_IMPORT_POLICY`（pageId→允许 class），源选择时校验 `(pageId,pageResourceType)` 配对，错配 `PAGE_RESOURCE_POLICY_MISMATCH` |
| P1-2 跨类型成员无法落地 | T2 对草案中未导入的 companion（singleImage/audio/other）在主进程受信准备后创建资源+StorageBinding，与建组同一 T2 事务；T1 主视频不重建 |
| P1-3 可变 detectExistingResources | 新增纯函数 `resolveExistingResourcesFresh`，每次从不可变 fingerprint 构建全新结果，不复用旧字段 |
| P1-4 T2 失败“可重试”不可达 | 定稿为**终态**：active→committing→consumed(成功)/failed(失败)；T2 失败进 summary，源+session 撤销，不重试、不重跑 T1 |
| P1-5 handler 落点二选一 | 唯一落点：source selection 直接加入已注册的 `dialog-handlers.js`；不新增 import-source-handlers.js、不改 electron/main.js |
| P1-6 虚假 operationCapabilityId | 删除 operationCapabilityId；准确所有权：renderer operationId/opUuid=UI generation+回声，主进程 source token=一次受信源+policy，DraftSession 只绑定 parentSourceTokenId |

---

## 2. 唯一产品方案（不再二选一）

批量导入唯一状态机；磁盘访问全经主进程 capability。**T1 普通导入完成后，T2 使用受信 DraftSession**：

- 对已存在或刚由 T1 创建的成员：`resolveExistingResourcesFresh` 解析权威 resourceId，复用（不重建）。
- 对草案中尚未导入的**跨类型 companion**（singleImage/audio/other）：T2 在主进程安全准备后创建对应资源 + StorageBinding。
- 在一个 T2 数据库事务中：创建缺失 companion 资源 + 创建媒体组（复用 `applyPreparedImportTx`）。
- T2 **不重建** T1 已导入的主资源（video）；主资源未命中即该组失败（恰一 main 校验）。
- T2 失败不回滚已完成 T1；T2 本轮失败**不可重试**，直接进 summary，session 置 failed 并撤销。
- 用户后续如需重试分组，必须重新发起一次新的批量导入；本轮不增加 summary 后重试状态。

**分组适用范围（唯一）**：仅当 `source.kind==='folder'` 且 `canonicalPageResourceType==='Video'` 时启用（主资源为视频文件 + 同伴）。Anime/AudioFolder（`<folder>` 策略，T1 建文件夹资源）与单文件源禁用分组（`GROUPING_NOT_SUPPORTED_FOR_PAGE` / `SOURCE_TOKEN_KIND_MISMATCH`）。

---

## 3. 页面策略权威映射（PAGE_IMPORT_POLICY）

新增 `electron/services/import-policy.js`（主进程唯一权威）：

```js
const PAGE_IMPORT_POLICY = Object.freeze({
  'games':        ['Game'],
  'software':     ['Software'],
  'images':       ['Image', 'Manga'],
  'single-image': ['SingleImage'],
  'videos':       ['Video'],
  'anime-series': ['Anime'],
  'novels':       ['Novel'],
  'websites':     ['Website'],
  'audio':        ['Audio', 'AudioFolder'],
  'other':        ['Other'],
})

// 12 个规范 class name → 策略快照（strategy/extensions/policyId）
const CLASS_IMPORT_POLICY = Object.freeze({
  Game:        { policyId:'game',        strategy:'launcher-candidates', extensions:['.exe','.swf','.bat','.lnk','.zip','.rar','.7z','.tar','.gz','.tar.gz','.bz2','.tar.bz2','.xz','.tar.xz'] },
  Software:    { policyId:'software',    strategy:'launcher-candidates', extensions:['.exe','.msi','.dmg','.app','.apk','.bat','.sh','.zip','.rar','.7z','.tar','.gz','.tar.gz','.bz2','.tar.bz2','.xz','.tar.xz'] },
  Image:       { policyId:'manga',       strategy:'all-files',          extensions:[/* manga acceptedExtensions */] },
  Manga:       { policyId:'manga',       strategy:'all-files',          extensions:[/* manga acceptedExtensions */] },
  SingleImage: { policyId:'singleImage', strategy:'all-files',          extensions:['.jpg','.jpeg','.png','.gif','.bmp','.webp','.svg','.ico','.tiff','.tif','.heic','.heif'] },
  Video:       { policyId:'video',       strategy:'all-files',          extensions:['.mp4','.avi','.mkv','.mov','.wmv','.flv','.webm','.m4v','.mpg','.mpeg','.3gp','.ogv','.ts','.m2ts'] },
  Anime:       { policyId:'videoFolder', strategy:'folders-as-resources', extensions:['<folder>'] },
  Novel:       { policyId:'novel',       strategy:'all-files',          extensions:[/* novel acceptedExtensions */] },
  Audio:       { policyId:'audio',       strategy:'all-files',          extensions:['.mp3','.wav','.flac','.aac','.ogg','.m4a','.wma','.opus','.ape','.alac','.aiff','.mid','.midi'] },
  AudioFolder: { policyId:'audioFolder', strategy:'folders-as-resources', extensions:['<folder>'] },
  Website:     { policyId:'website',     strategy:'all-files',          extensions:[/* website acceptedExtensions */] },
  Other:       { policyId:'other',       strategy:'all-files',          extensions:['*'] },
})
const SCAN_POLICY_VERSION = 1

function resolvePageImportPolicy(pageId, pageResourceType):
  // 1) pageId ∈ PAGE_IMPORT_POLICY，否则 INVALID_PAGE_ID
  // 2) pageResourceType ∈ 12 个规范 class name（大小写敏感；resourceTypeValue 别名如 movie/animation/single-image/audioFolder 不接受），否则 INVALID_PAGE_RESOURCE_TYPE
  // 3) pageResourceType ∈ PAGE_IMPORT_POLICY[pageId]，否则 PAGE_RESOURCE_POLICY_MISMATCH
  // 返回 { ok:true, canonicalPageId, canonicalPageResourceType, policy, policyVersion }
```

- 错配示例均拒绝：`{videos,Other}`、`{audio,Video}`、`{images,SingleImage}`。
- **别名规则**：`pageResourceType` 只接受 12 个规范 class name；`resourceTypeValue`（movie/animation/audioFolder/single-image/game…）仅作 DB 存储值，由主进程按 class 派生，**不作为 pageResourceType 输入**。
- 契约测试：renderer `PRTM`（useBatchImportCoordinator）与 `PRODUCTION_RESOURCE_CLASS_MAP` 的键，必须与主进程 `PAGE_IMPORT_POLICY` + `CLASS_IMPORT_POLICY` 一致；各 class 的 `extensions` 必须等于对应 ResourceClass `acceptedExtensions`。

---

## 4. SourceCapability / DraftSession 数据结构

```js
// electron/services/import-source-token.js
token = {
  tokenId, webContentsId, kind,              // 'file'|'folder'
  canonicalPageId,                            // 规范化 pageId（来自 resolvePageImportPolicy）
  canonicalPageResourceType,                  // 规范 class name
  policyId, policyVersion, strategy, extensionsSnapshot,  // 不可变快照
  realPath, name, extension,                  // 权威根（不返 renderer）
  createdAt, expiresAt, revoked,
}
// electron/services/import-draft-session.js
draftSession = {
  draftSessionToken, webContentsId,
  parentSourceTokenId,                        // 唯一父子绑定（无 operationCapabilityId）
  canonicalPageId, canonicalPageResourceType,
  rootRealPath,
  internalGroups,                             // scanDirectory 原始 groups（member.fingerprint/realPath/detectedResourceType/extension）
  createdAt, expiresAt,
  state,                                      // 'active' | 'committing' | 'consumed' | 'failed' | 'revoked'
  sourceOpId,                                 // 广播回声值（主进程铸）
}
```

状态机：`active → committing → consumed`（成功）；`active → committing → failed`（失败终态）；`active/committing → revoked`（级联/关闭）。`committing/consumed/failed/revoked` 均拒绝再次提交。

---

## 5. 跨类型 companion 准备与事务设计

**companion 类型 → identity/表/角色/行为：**

| 草案 detectedResourceType | canonical identity | tableName | 角色 | T2 行为 |
|---|---|---|---|---|
| video | video | video | main / alternateVideo | **不创建**；fresh 命中→引用，未命中→skip（组失败 MAIN_COUNT_INVALID） |
| singleImage | singleImage | singleImage | cover / gallery | fresh 命中→复用；未命中→T2 创建 |
| audio | audio | audio | audioTrack | fresh 命中→复用；未命中→T2 创建 |
| other | other | other | subtitle / attachment | fresh 命中→复用；未命中→T2 创建 |

**companion payload 最小字段（Branch A）**：`resourceType`（canonical identity，主进程派生）、`resourceId`（crypto.randomUUID，主进程生成）、`tableName`（identityToTableName 派生）、`name`（basename 去扩展名）、`resourcePath`（session 内 realPath）、`storageBinding`（createStorageBinding(realPath).data.binding）、`role`（确认角色）、`tags:[]`（本阶段不继承 commonTags）、`existingReference:null`。

**准备/事务两个新内部函数：**

```js
// media-group-handlers.js（或独立 helper）：Stage A 准备，事务外、异步
async function prepareDraftCompanionResources(draftSession, confirmedGroups, freshResults, storageBindingService)
  -> { ok:true, preparedPayloads, preparedGroups, preparedVerif }
   | { ok:false, code, failures }   // 任一失败即返回，绝不打开写事务

// media-group-repository.js：Stage B(TOCTOU) + Stage C(复用 applyPreparedImportTx)，单一事务
function commitPreparedDraftImportAndGroupsTx(db, preparedPayloads, preparedGroups, preparedVerif, pageId)
  -> string[] createdGroupIds   // 内部：先 TOCTOU 再 applyPreparedImportTx
```

- `prepareDraftCompanionResources`：对每确认成员做 fingerprint TOCTOU（realpath/stat/size/mtime/isPathInsideRoot）+ 角色兼容 + StorageBinding（异步，事务外）；`StorageBinding 失败 → 返回失败，不开写事务`。
- `commitPreparedDraftImportAndGroupsTx`：事务内先对已存在引用 `resolveAuthoritativeMemberTx` 二次校验（防 TOCTOU），再复用 `applyPreparedImportTx`（Branch A 建缺失 companion 资源+页索引，Branch B 引用已存在，并建组）。**T2 全事务失败 → 本轮新建 companion 与媒体组全部回滚；T1 已完成资源不回滚**。
- **不调用 saveData** 重存整页；renderer 不提交 tableName/resourceType/resourceId/absolutePath/StorageBinding。

---

## 6. fresh resolution 签名（P1-3）

```js
// electron/database/media-group-repository.js（新增，纯/只读）
// 输入：DraftSession 的不可变成员（candidateId + fingerprint）
// 输出：每次全新结果，不复用旧 existingReference/alreadyGrouped
function resolveExistingResourcesFresh(immutableMembers, db) -> FreshResolutionResult[]
// FreshResolutionResult = {
//   candidateId,
//   matches: Array<{ resourceType, resourceId, tableName }>,  // 0 | 1 | many
//   currentlyGrouped: boolean,                                // 查当前 media_group_members
// }
```

- 同一权威 DB 连接内执行；对每成员遍历 `RESOURCE_TABLES`，`json_valid(jsonData)=1`，`JSON.parse` 失败跳过，`canonicalResourceIdentity(data.resourceType)` 非法或 `identityToTableName(identity)!==tableName` 跳过，`normalizePathForComparison(data.resourcePath)===member.fingerprint.normalizedRealPath`（同一路径规范化算法，来自 group-candidate-scanner，已导出）命中则收集。
- 零条/一条/多条分别 → 未导入 / 唯一引用 / `AMBIGUOUS_RESOURCE_PATH`。
- DB 行已删除、路径已改变、已取消分组、后来被分组：都反映在**当前**查询结果（不依赖扫描时旧值）。
- 提交事务内再经 `resolveAuthoritativeMemberTx` 防 TOCTOU。

---

## 7. 全部 IPC 联合类型

（handler 经 `secureHandle`；sender 身份+顶层帧+角色+脱敏。）

**A. 源选择（dialog-handlers.js，唯一落点）**
```ts
import-select-folder-source  req:{ pageId:string; pageResourceType:string }
  resp:{ success:true; sourceToken:string; displayPath:string }
     | { success:false; code:'CANCELLED'|'INVALID_PAGE_ID'|'INVALID_PAGE_RESOURCE_TYPE'|'PAGE_RESOURCE_POLICY_MISMATCH'|'SOURCE_SELECTION_FAILED'; message:string }
import-select-file-source   req:{ pageId:string; pageResourceType:string }
  resp:{ success:true; sourceToken:string; displayPath:string; name:string; extension:string; candidate:ImportCandidate }
     | { success:false; code:'CANCELLED'|'INVALID_PAGE_ID'|'INVALID_PAGE_RESOURCE_TYPE'|'PAGE_RESOURCE_POLICY_MISMATCH'|'EXTENSION_NOT_ACCEPTED'|'NOT_A_FILE'|'SYMLINK_SKIPPED'|'SOURCE_SELECTION_FAILED'; message:string }
import-source-release       req:{ sourceToken:string } resp:{ ok:true }|{ ok:false; code:SOURCE_TOKEN_* }
```

**B. 扫描/候选（import-scanner-handlers.js，只收 token）**
```ts
import-scan-folder-source    req:{ sourceToken:string } resp:{ success:true; candidates:ImportCandidate[]; warnings:ImportWarning[] }|{ success:false; code:SOURCE_TOKEN_*|'SCAN_ERROR'; message:string }
import-build-file-candidate  req:{ sourceToken:string } resp:{ success:true; candidate:ImportCandidate }|{ success:false; code:SOURCE_TOKEN_*|'FILE_CHANGED'|'EXTENSION_NOT_ACCEPTED'; message:string }
```

**C. 分组草案扫描（media-group-handlers.js，原子，只收 token）**
```ts
media-group-start-draft-scan-from-import-source  req:{ sourceToken:string }
  resp:{ ok:true; data:{ draftSessionToken:string; groups:RendererGroupCandidate[]; sourceOpId:string } }
     | { ok:false; code:SOURCE_TOKEN_*|'GROUPING_NOT_SUPPORTED_FOR_PAGE'|'INVALID_PAGE_ID'|'DATABASE_ERROR'; message:string }
```

**D. 分组提交（media-group-handlers.js，只信 draftSessionToken）**
```ts
type ConfirmDraftMember = { candidateId:string; role:'main'|'cover'|'alternateVideo'|'gallery'|'subtitle'|'audioTrack'|'attachment' }
type ConfirmDraftGroup  = { groupCandidateId:string; displayName?:string; members:ConfirmDraftMember[] }

media-group-commit-draft  req:{ draftSessionToken:string; confirmed:ConfirmDraftGroup[] }
  resp:{ ok:true; data:{ createdGroupIds:string[]; createdCompanionCount:number; referencedExistingCount:number;
                          skippedMembers:Array<{candidateId:string; reason:string}> } }
     | { ok:false; code:DRAFT_SESSION_*|'INVALID_INPUT'|'GROUP_TOO_SMALL'|'MAIN_COUNT_INVALID'|'INVALID_ROLE'
         |'ROLE_TYPE_INCOMPATIBLE'|'RESOURCE_ALREADY_GROUPED'|'AMBIGUOUS_RESOURCE_PATH'|'MAIN_NOT_IMPORTED'
         |'FILE_CHANGED'|'PATH_OUTSIDE_ROOT'|'STORAGE_ENUMERATION_FAILED'|'CANDIDATE_VALIDATION_FAILED'
         |'DATABASE_BUSY'|'DATABASE_ERROR'; message:string;
          failures?:Array<{candidateId:string; code:string}> }
// 禁止输入：pageId/pageResourceType/rootPath/absolutePath/tableName/resourceType/resourceId/StorageBinding/sourceOpId/commonTags
```

---

## 8. commit 校验、幂等与终态

**校验顺序**：session（active/未过期/sender 匹配，否则 DRAFT_SESSION_*）→ 输入形状（confirmed 非空、groupCandidateId∈session 且全局唯一、candidateId∈对应 group、组内不重复、同 candidateId 不跨组、每组有效成员≥2、恰一 main、role 白名单+类型兼容、displayName≤256）→ fresh resolution → 缺失 companion 受信准备（StorageBinding 事务外）→ fingerprint 二次校验 → 单一 T2 事务。

**终态与幂等**：
- 成功：`consumed`；重放 → `DRAFT_SESSION_CONSUMED`。
- 失败：`failed`；重放 → `DRAFT_SESSION_FAILED`。
- 双击并发：首次同步置 `committing`；第二次 → `DRAFT_SESSION_COMMITTING`（零写库）。
- 撤销：`revoked` → `DRAFT_SESSION_REVOKED`。
- 成功广播（`sourceOpId=session.sourceOpId`）；失败不广播。
- 不泄露绝对路径/DB 内容/堆栈。

---

## 9. coordinator 状态与 confirm 伪代码

```ts
// CoordinatorState 增：groupDraft:GroupDraft|null; groupCommit:GroupCommitResult|null
// GroupCommitResult = { ok:boolean; createdGroupIds:string[]; createdCompanionCount:number;
//                       referencedExistingCount:number; skippedMembers:Array<{candidateId:string;reason:string}>;
//                       failedMembers:Array<{candidateId:string;code:string}>; error?:string }
```

```ts
async confirm(sc, ct):
  // 前置：phase==='selecting-candidates'、lease、!importing、!cfLocked、opId 匹配、scanError 空、candidates/sc 非空
  const op=currentOp; const lease=currentOp.lease; const o=state.operationId
  cfLocked=true; importing=true; loading=true; importError=''; state.phase='importing'
  try:
    // T1：executeBatchImport（saveData 内部失败被吸收为 failed 摘要，不抛）
    const result = await executeBatchImport(buildReq(resolved, ct, lease), bd(lease.context), lease.context.saveData)
    state.summary = result
    // T2：仅当 groupDraft 存在（Video+folder 分组）
    if (state.groupDraft):
      try:
        const r = await mediaGroupCommitDraft({ draftSessionToken: state.groupDraft.draftSessionToken, confirmed: buildConfirm(state.groupDraft) })
        state.groupCommit = { ok:true, ...r.data }
      catch/fail:
        state.groupCommit = { ok:false, error: r?.message, failedMembers: r?.failures ?? [] }   // 终态，不进外层 catch
    state.showSummary=true; state.loading=false; state.phase='summary'
    revokeSource(op)   // 撤销源 + 级联撤销 draft（已 consumed/failed 终态）
    if (result.succeeded>0 && lease.context.onImported): try await lease.context.onImported(result) catch toast
    if (result.succeeded>0) toast 摘要
    return result
  catch (e):
    // T1 真正抛出（getExistingItems 等）
    if (state.operationId!==o) return null
    state.importError='导入过程中发生错误'; state.loading=false; state.phase='selecting-candidates'  // 保留 lease/source/candidates/groupDraft，可重试 T1
    return null
  finally:
    if (state.operationId===o):
      cfLocked=false; importing=false
      if (state.phase==='summary') releaseLease()   // 仅成功/摘要路径释放；T1 抛错保留 lease
```

- T2 失败：进 summary（T1 已提交，不回滚），`groupCommit.ok=false`；源+session 撤销；lease 释放一次；**不可重试、不可再点 confirm（phase=summary 无 confirm）**。
- T1 抛错：回 selecting-candidates，保留 lease/source/candidates/groupDraft，可再次 confirm（只重跑 T1）。
- `importing` 必然离开（summary 或 selecting-candidates）。

---

## 10. T1/T2 摘要结构

summary 区分为两部分展示：

- **T1 导入结果**：既有 `BatchImportSummary`（total/succeeded/duplicate/skipped/failed/items）不变。
- **T2 分组结果**：`groupCommit` —— createdGroupIds / createdCompanionCount（T2 新建 companion 数）/ referencedExistingCount（复用已存在/T1 数）/ skippedMembers / failedMembers / error。

---

## 11. cleanup / 撤销矩阵

| 触发 | source token | draft session | lease | cleanup |
|---|---|---|---|---|
| Back(候选→源选择) | 保留 | revoke | 保留 | 否 |
| Back(源选择→目标选择, global) | revoke+级联 | 级联 revoke | releaseLease | 是(旧目标一次) |
| Back(源选择→close, resource) | revoke+级联 | 级联 revoke | releaseLease | 是 |
| retry 重扫 | 保留 | revoke 旧(新替换) | 保留 | 否 |
| 重新 chooseSource | revoke 旧+铸新 | 级联 revoke 旧 | 保留 | 否 |
| Close/ESC/遮罩 | revoke+级联 | 级联 revoke | releaseLease | 是 |
| confirm T1 成功+T2 成功 | revoke+级联 | 级联 revoke | releaseLease | 是 |
| confirm T1 成功+T2 失败 | revoke+级联 | 级联 revoke(已 failed) | releaseLease | 是 |
| confirm T1 真抛错 | 保留 | 保留 | 保留 | 否 |
| sender destroyed | delete | delete | — | 否(主进程) |
| TTL 到期 | evict | evict | — | 否 |

cleanup 次数：每目标 lease 的 onCleanup 恰一次（离开目标/Close/摘要时）；retry/back 不释放；onImported 仅在 T1 succeeded>0 时一次。

---

## 12. 精确白名单和冻结清单

**白名单（后续实施）**：

| 文件 | 用途 |
|---|---|
| `electron/services/import-policy.js`（新增） | PAGE_IMPORT_POLICY + CLASS_IMPORT_POLICY + resolvePageImportPolicy |
| `electron/services/import-source-token.js`（新增） | 源 capability 存储/校验/撤销 |
| `electron/services/import-draft-session.js`（新增） | DraftSession 状态机/级联撤销 |
| `electron/ipc/dialog-handlers.js` | 加入 import-select-folder-source / import-select-file-source / import-source-release（唯一落点） |
| `electron/ipc/import-scanner-handlers.js` | import-scan-folder-source / import-build-file-candidate |
| `electron/ipc/media-group-handlers.js` | media-group-start-draft-scan-from-import-source / media-group-commit-draft + prepareDraftCompanionResources + lifecycle 清理接入 |
| `electron/database/media-group-repository.js` | resolveExistingResourcesFresh + commitPreparedDraftImportAndGroupsTx |
| `electron/services/group-candidate-scanner.js` | 仅导出 `normalizePathForComparison` 已在导出中；必要时只读导出成员投影（不改行为） |
| `electron/services/storage-binding-service.js` | **仅调用不修改**（复用 createStorageBinding） |
| `electron/preload.js` | 7 个新 preload 方法 |
| `src/global.d.ts` | API 类型 |
| `src/types/batch-import.ts` | SourceCapability/GroupDraft/GroupCommitResult/CandidateConflict |
| `src/services/BatchImportService.ts` | classifyImportCandidate + preflightImportConflicts（executeBatchImport 写入语义不变） |
| `src/composables/useBatchImportCoordinator.ts` | phase/lease/source/groupDraft/chooseSource/retryScan/back/confirm |
| `src/components/BatchImportDialog.vue` + `src/components/batch-import/*.vue` + `batch-import-overlay.scss` | 源选择/告警/冲突/分组草案/摘要 |
| 测试 | §14 |

**明确不修改**：`electron/main.js`（不新增 require/register）、不新增 `import-source-handlers.js`、`src/App.vue`、`GenericResourceView.vue` 架构及四处入口、既有 `media-group-confirm-candidates` 对外行为、既有 `applyPreparedImportTx`（只复用不改）、`executeBatchImport` 写入/回滚语义、既有数据库迁移、主题/首页/分类/详情/推荐、桌宠冻结区、`src/fun-ui`、`package.json`/lockfile/`tsconfig`。

---

## 13. 迁移步骤

1. 主进程策略：新增 `import-policy.js`。
2. 能力层：新增 `import-source-token.js`、`import-draft-session.js`。
3. 源选择 handler：扩展 `dialog-handlers.js`。
4. 扫描/候选 handler：扩展 `import-scanner-handlers.js`。
5. 分组 handler：扩展 `media-group-handlers.js`（draft scan + commit + prepare + lifecycle 清理）。
6. repository：新增 `resolveExistingResourcesFresh` + `commitPreparedDraftImportAndGroupsTx`。
7. preload + `global.d.ts` + `types/batch-import.ts`。
8. service：`classifyImportCandidate` + `preflightImportConflicts`。
9. coordinator：lease/source/groupDraft + chooseSource/retryScan/back/confirm。
10. 组件 + scss。
11. 测试（§14）。
12. 文档同步。

---

## 14. 完整测试清单（24 项）

| # | 用例 | 断言 |
|---|---|---|
| 1 | pageId/pageResourceType 合法配对 | videos+Video、audio+Audio 等通过；token 存规范 pair |
| 2 | 错配拒绝 | {videos,Other}/{audio,Video}/{images,SingleImage} → PAGE_RESOURCE_POLICY_MISMATCH |
| 3 | token policy 快照不可切换 | 同 token 传新 pageResourceType → SOURCE_POLICY_MISMATCH |
| 4 | 级联撤销 | Back/Close/reselect/TTL/sender destroyed 后旧 source/draft 调 scan/commit 拒绝且零写库 |
| 5 | T1 真 throw 保留 lease | 首次 confirm 抛错→selecting-candidates，lease 非空，可再 confirm 成功 |
| 6 | saveData 内部失败进 summary | executeBatchImport 回滚返回 failed 摘要→phase=summary，cleanup 一次 |
| 7 | 主视频+封面 | T2 创建 singleImage companion + 建组，主视频不重建 |
| 8 | 主视频+字幕 | T2 创建 other companion + 建组 |
| 9 | 主视频+音轨 | T2 创建 audio companion + 建组 |
| 10 | 主视频+备用视频 | alternateVideo 复用 T1 主视频，不重复创建 |
| 11 | Anime folder 源分组语义 | 分组禁用（GROUPING_NOT_SUPPORTED_FOR_PAGE），T1 只建文件夹资源 |
| 12 | 已存在 companion 复用 | fresh 命中 → 引用，不新建 |
| 13 | DB 路径变化 | 不使用旧 existingReference，按当前 DB path 重解析 |
| 14 | 已取消分组 | 读当前 media_group_members，不沿用扫描时 alreadyGrouped |
| 15 | 后来被分组 | RESOURCE_ALREADY_GROUPED |
| 16 | 同路径多资源歧义 | AMBIGUOUS_RESOURCE_PATH，整笔失败 |
| 17 | StorageBinding 准备失败零写库 | 事务外失败，无 createResourceRowTx |
| 18 | T2 事务失败回滚 companion+group，不回滚 T1 | T1 资源保留，T2 新建资源/组为 0 |
| 19 | T2 失败进 summary 且不可重试 | session=failed，二次 commit → DRAFT_SESSION_FAILED |
| 20 | 双击提交只写一次 | 第二次 → DRAFT_SESSION_COMMITTING/CONSUMED |
| 21 | renderer 伪造 resourceId/tableName/path 被拒 | commit 不接收这些字段 |
| 22 | cleanup/onImported 次数 | A→Back→B→Close/Confirm 矩阵各恰一次 |
| 23 | 晚到结果不污染新 generation | 旧 operationId 的 scan/commit 丢弃 |
| 24 | 隔离 | 只用 mock/:memory:/独立临时目录，不访问真实 SaveData |

---

## 15. 安全基线

- 本轮只读设计：未运行 tsc/测试/Build/Electron/npm install/npm ci；未访问真实 SaveData；未安装依赖；未 commit/push/publish/PR/改 remote；未 reset/checkout/restore/clean/stash。
- HEAD `013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 数据库 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`；Backups 670 files / 65863680 bytes；`pet-data.json` 不存在 —— 本设计不触碰。
- 用户对 disguise/disguise - 副本/两张 README 图片的删除是其本人改动，不恢复/覆盖/归因；`src/fun-ui` 脏状态、桌宠冻结区、此前未通过的生产/测试改动均原样保留。

---

## 16. 文档同步

- 新增本报告；此前三版设计报告及其 ACCEPT 验收保留为历史证据。
- `MASTER-PLAN.md`：仅登记“待 Codex 验收的候选契约”，不提前称权威设计。
- `CURRENT-STATE.md`：状态更新为“本轮最终候选契约完成，等待 Codex 独立验收；23B-02 仍未通过，禁止实施和进入 23B-03”。
