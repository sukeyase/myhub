# 第23阶段｜批量导入会话撤销作用域与终态回执一致性修订

- 日期：2026-08-24
- 编号：23B-02 返工设计（第六轮·只读收口，不实施代码）
- 性质：针对 ACCEPT-097 唯一不通过项（三项 P1 + 一项 P2）的**收敛修订**；所有已经验收认可的方向保持不变，本报告只关闭这四项，不重新展开页面策略、跨类型 companion、fresh resolution 或 UI 架构。本报告仍为**候选契约**，不是已批准权威设计。
- 验收前 HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- 上游结论：ACCEPT-096→ACCEPT-097 连续不通过。ACCEPT-097 已确认可保留：事务前再授权 `assertCommitStillAuthorized`、attemptId/CAS、无 await 同步事务段、12 类扩展 literal、renderer↔main 防漂移测试、deferred 异步竞态测试、以及“不用补偿性删除真实资源”。
- 交付范围：仅新增本报告，并同步 `deepseek-tasks/MASTER-PLAN.md` 与 `deepseek-tasks/CURRENT-STATE.md`。**未修改任何生产代码、测试代码、样式、locales、Electron/IPC、数据库、package.json/lockfile/tsconfig、视觉资产。**
- 视觉基准（Codex 已写好并通过复核，本轮只读不修改）：`d-categories-target-v1.png`/`d-categories-target-v1-text-spec.md`、`d-resource-library-target-v1.png`/`d-resource-library-target-v1-text-spec.md`、`d-batch-import-target-v1.png`/`d-batch-import-target-v1-text-spec.md`。
- 禁止项复核：本轮不实施 23B-02，不进入 23B-03；不改 `App.vue`、GenericResourceView 架构、既有 `executeBatchImport`/`media-group-confirm-candidates`/`applyPreparedImportTx` 对外行为、数据库迁移、主题/首页/分类/详情/推荐、桌宠、`src/fun-ui`。

---

## 1. ACCEPT-097 四项问题逐条关闭矩阵

| 问题 | 本报告关闭方式 | 落点 |
|---|---|---|
| P1：Close 与 sender destroyed 共用 `revokeBySender`，状态与作用域自相矛盾 | 拆成三个作用域明确的接口：`revokeDraftSession(token, expectedSenderId)`（普通 Close/ESC/遮罩，仅撤销当前 draft，保留 revoked tombstone）、`revokeBySource(parentSourceTokenId)`（Back/重新选源/source release，仅级联撤销该 source 的子 draft）、`deleteBySender(webContentsId)`（仅 webContents destroyed，删除该 sender 全部 source token 与 DraftSession）。全篇删除“或 revokeBySource”二选一文字；cleanup 矩阵、接口、测试逐行唯一映射。 | §2/§3/§5/§8/§9 |
| P1：TTL 对外结果仍不稳定（EXPIRED 或 NOT_FOUND） | 采用**有限期 expired tombstone**：DraftSession 增加 `expired` 状态与 `terminalReason`；session 自身 TTL 到期 `active/committing → expired` 并清空 attemptId，保留有限期 tombstone；父 source TTL 到期 → source 进入 expired（revoked+reason=`expired`），所有子 draft 级联 `expired`；tombstone 保留期结束后 GC 才删除记录（此后才 NOT_FOUND）。主动 assert/begin/finish、定时 evict、父 source 过期、其后重放分别给出唯一错误码。 | §2/§4 |
| P1：成功 CAS 回执未检查，仍可能广播成功 | handler 改为检查 `finishCommitConsumed` 返回值：`!finished.ok` → 不广播、不补偿删除数据库资源、记录内部一致性错误、返回明确内部错误（`DATABASE_ERROR`）且不返回 `ok:true`；仅 `finished.ok` 才广播并返回成功。异步准备失败、openDb 失败、事务失败三条路径都检查 `finishCommitFailed` 回执：若返回值是 `REVOKED/EXPIRED/NOT_FOUND/ATTEMPT_STALE`，返回该权威 lifecycle 错误，绝不返回更早的 `STORAGE_ENUMERATION_FAILED`/`FILE_CHANGED` 等。正文、伪代码、状态表、测试完全一致。 | §5/§6 |
| P2：session 相关输入校验出现在取得 session 之前 | 拆分 `validateConfirmInputShape(confirmed)`（纯 renderer 输入形状）与 `validateConfirmAgainstSession(session, confirmed)`（基于权威 session 的成员/角色校验）；固定同步顺序：validateSenderFrame → validateConfirmInputShape → inspectActiveSession（只读权威 session+revision）→ validateConfirmAgainstSession → beginCommit(token, senderId, expectedRevision)。步骤间无 await；`beginCommit` 校验 `expectedRevision` 以防未来引入 await 后检查/使用分离。输入验证失败时 session 保持 active，可修正后重提。 | §7 |

已验收认可方向（本报告**不重新发散**，直接继承并保持）：PAGE_IMPORT_POLICY 的 pageId/pageResourceType 主进程配对；完整 CLASS_IMPORT_POLICY literal；renderer↔main 扩展名防漂移测试；不可变 source policy snapshot；原子 DraftSession；commitAttemptId/CAS；异步准备零写库；事务前 assertCommitStillAuthorized；无 await 的同步 better-sqlite3 事务段；T2 创建缺失 singleImage/audio/other companion；fresh DB resolution；T2 失败终态；唯一 dialog-handlers.js 来源选择落点；删除 operationCapabilityId；不补偿性删除已提交的真实资源；App.vue、GenericResourceView 架构及 23B-03 继续冻结。

> 重要：本报告**不重新编写**扩展名策略 literal（沿用第四/五轮已锁定的 `CLASS_IMPORT_POLICY`，逐字不变）、跨类型 companion 架构、页面 UI 或完整批量导入设计。这些内容以 `results/23-batch-import-async-commit-revocation-gate-complete-extension-policy-contract-design.md` 与 `results/23-batch-import-page-policy-cross-type-companion-commit-final-contract-design.md` 为准，作为既定契约沿用。

---

## 2. 最终状态与 terminal reason 表

DraftSession 状态全集（新增 `expired`）：`active`、`committing`、`consumed`、`failed`、`revoked`、`expired`。每个记录额外携带 `terminalReason`（仅终态非空）与 `tombstoneUntil`（终态后保留期）。

| state | terminalReason | commitAttemptId | tombstoneUntil | 含义 | 提交/再授权返回码 |
|---|---|---|---|---|---|
| active | `null` | `null` | `null` | 未开始提交 | （运行 inspect/validate/begin） |
| committing | `null` | 非空 uuid | `null` | 提交进行中 | 二次 begin→DRAFT_SESSION_COMMITTING；非当前 attempt→DRAFT_SESSION_ATTEMPT_STALE |
| consumed | `'consumed'` | `null` | now+SESSION_GC_TTL_MS | 成功终态 | `DRAFT_SESSION_CONSUMED` |
| failed | `'failed'` | `null` | now+SESSION_GC_TTL_MS | 失败终态 | `DRAFT_SESSION_FAILED` |
| revoked | `'revoked'` | `null` | now+SESSION_GC_TTL_MS | 普通撤销（Close/ESC/遮罩/Back/重新选源/source release/父 source revoke） | `DRAFT_SESSION_REVOKED` |
| expired | `'expired'` | `null` | now+SESSION_GC_TTL_MS | TTL 到期（自身或父 source） | `DRAFT_SESSION_EXPIRED` |
| （记录已删除） | —— | —— | —— | deleteBySender（sender destroyed）或 GC 后 | `DRAFT_SESSION_NOT_FOUND` |

字段增量（相对第五轮 §2 节）：

```js
draftSession = {
  // ...（既有字段保留：draftSessionToken、webContentsId、parentSourceTokenId、canonicalPageId、
  //      canonicalPageResourceType、policySnapshot、rootRealPath、internalGroups、
  //      createdAt、expiresAt、state、commitAttemptId、sourceOpId）
  // 新增：
  revision,          // 非负整数；每次状态迁移 +1（含 beginCommit 进入 committing）
  terminalReason,    // 'consumed' | 'failed' | 'revoked' | 'expired' | null
  tombstoneUntil,    // ms 时间戳；仅终态非空；GC 保留期截止
}
```

`staleCode(s)`（内部分类，把当前 state 映射为唯一错误码，不是合并接口）：

```js
function staleCode(s) {
  switch (s.state) {
    case 'revoked':  return 'DRAFT_SESSION_REVOKED'
    case 'expired':  return 'DRAFT_SESSION_EXPIRED'
    case 'consumed': return 'DRAFT_SESSION_CONSUMED'
    case 'failed':   return 'DRAFT_SESSION_FAILED'
    case 'committing': return 'DRAFT_SESSION_COMMITTING'
    default:         return 'DRAFT_SESSION_ATTEMPT_STALE'   // active 但 attemptId 不匹配（防御）
  }
}
```

稳定错误码（7 个，独立保留，各自唯一、可重复断言）：

| 错误码 | 唯一触发 | renderer 可见映射 |
|---|---|---|
| `DRAFT_SESSION_COMMITTING` | beginCommit 时 state=committing | 正在提交，禁用再次确认 |
| `DRAFT_SESSION_REVOKED` | 普通撤销（revokeDraftSession / revokeBySource 级联 / 父 source revoke）后任何提交 | 导入已取消，退回源选择/关闭 |
| `DRAFT_SESSION_EXPIRED` | session 或父 source TTL 到期（expired tombstone 保留期内） | 会话已过期，请重新扫描 |
| `DRAFT_SESSION_NOT_FOUND` | deleteBySender（sender destroyed）或 GC 后 | 会话不存在，请重新开始导入 |
| `DRAFT_SESSION_ATTEMPT_STALE` | 非当前 attemptId 或 revision 不匹配 | 导入已更新，请重新确认 |
| `DRAFT_SESSION_CONSUMED` | begin/assert/finish 时 state=consumed | 已导入完成，不能重复提交 |
| `DRAFT_SESSION_FAILED` | begin/assert/finish 时 state=failed | 上次导入失败，请重新开始 |

TTL 确定性结论（关闭 P1）：**active/committing 在 TTL 到期时统一进入 `expired` tombstone，直至保留期结束才被 GC 删除，因此保留期内一切 begin/assert/finish 唯一返回 `DRAFT_SESSION_EXPIRED`；只有 deleteBySender 或 GC 后才是 `DRAFT_SESSION_NOT_FOUND`。测试表不接受“或 NOT_FOUND”。**

---

## 3. 三种撤销接口的作用域表

同一会话对象只被其 owner sender 与绑定 source 影响；三种接口作用域互斥，不得混用：

| 接口 | 用途（唯一） | 作用域 | 转移动 | 对同 sender 其他 draft | 对其他 source | 后续提交返回 |
|---|---|---|---|---|---|---|
| `revokeDraftSession(draftSessionToken, expectedSenderId)` | 关闭当前批量导入 / ESC / 遮罩（仅当前 draft） | 单个 token；校验 `expectedSenderId` 为 owner | active/committing → revoked；attemptId 清空；tombstoneUntil=now+GC_TTL | **不影响** | 不影响 | `DRAFT_SESSION_REVOKED` |
| `revokeBySource(parentSourceTokenId)` | Back 离开目标 / 重新选源 / import-source-release | 该 source 的全部子 draft | active/committing → revoked；attemptId 清空；tombstoneUntil=now+GC_TTL | 仅该 source 的子 draft；不影响本 sender 其他 source 的 draft | 仅该 source | `DRAFT_SESSION_REVOKED` |
| `deleteBySender(webContentsId)` | **仅** webContents destroyed | 该 sender 的全部 source token + DraftSession（越界删除） | 删除记录 | 删除该 sender 全部 draft | 删除该 sender 全部 source | `DRAFT_SESSION_NOT_FOUND` |

硬约束：

- 普通 Close / ESC / 遮罩**只能**调用 `revokeDraftSession`，**绝不能**调用 `deleteBySender`（否则会误伤同一窗口中其他操作的会话）。
- `deleteBySender` 只在 `lifecycleCallbacks.onWebContentsCreated` 捕获的 `wc.on('destroyed',...)` 以及 `onWebContentsDestroyed(wcId)` 回调中调用；它同时删除该 sender 的 source token 与 DraftSession（镜像既有 `rootToken.deleteTokensByWebContentsId` 与 `scanner.deleteSessionsByWebContentsId`）。
- `revokeBySource` 只级联撤销该 source 的子 draft；不触碰 source store 之外的其他 source；调用方（coordinator/handler）负责先对 source token 调用 `sourceStore.revokeSource(sourceTokenId)`（Back/重新选源/release）或 `sourceStore.expireSource(sourceTokenId)`（父 source TTL 到期），再调用本次级联。
- 全篇（正文、伪代码、状态表、cleanup 矩阵、接口）不再出现“`revokeBySender`（或 revokeBySource）→ revoked”这类二选一表述；`revokeBySender` 这一名称一并弃用，改名为 `deleteBySender`。

---

## 4. TTL tombstone / GC 契约

规范常数：

```js
// electron/services/import-draft-session.js
const DRAFT_SESSION_TTL_MS  = 15 * 60 * 1000   // session 活跃期（createdAt 起）
const SESSION_GC_TTL_MS     = 10 * 60 * 1000   // 终态 tombstone 保留期（tombstoneUntil 起）
const MAX_SESSIONS          = 40               // store 内存上限（安全兜底）

// electron/services/import-source-token.js
const SOURCE_TOKEN_TTL_MS   = 10 * 60 * 1000   // 父 source token 活跃期
const SOURCE_GC_TTL_MS      = 10 * 60 * 1000   // source tombstone 保留期
const MAX_SOURCE_TOKENS     = 40
```

**session 自身 TTL 到期**（active/committing 且 now > expiresAt）：

- 状态：active/committing → expired；`commitAttemptId` 清空；`terminalReason='expired'`；`tombstoneUntil = now + SESSION_GC_TTL_MS`。
- 触发点：任何 store 访问（`inspectActiveSession`/`beginCommit`/`assertCommitStillAuthorized`/`finishCommitFailed`/`finishCommitConsumed`）内部先做惰性 TTL 检查，以及 `evictExpired()` 定时/机会性清扫。
- 该转换是一次同步、单点、幂等的 store 迁移，因此**无论 promise 恢复顺序如何**，转换后唯一结果是 `expired`，任何后续 begin/assert/finish 均返回 `DRAFT_SESSION_EXPIRED`。

**父 source TTL 到期**（now > source.expiresAt 且 source 未 revoked）：

- `sourceStore.expireSource(sourceTokenId)`：把 source token 置为 `revoked=true`、`revokeReason='expired'`、`tombstoneUntil = now + SOURCE_GC_TTL_MS`。
- `draftSession.expireBySource(parentSourceTokenId)`：对该 source 的**每个**子 draft（active/committing）→ `expired`，清空 attemptId，设 `terminalReason='expired'`、`tombstoneUntil = now + SESSION_GC_TTL_MS`。子 draft 的 `expired` 是 **tombstone，立即保留**，故之后 begin/assert/finish 唯一返回 `DRAFT_SESSION_EXPIRED`（不可能是 NOT_FOUND，除非再被 GC）。

**GC（`evictExpired`）时机与步骤**（同步，单线程；在每次 store 访问 + 周期定时器触发）：

```js
// import-draft-session.js
function evictExpired() {
  const now = Date.now()
  // 1) 活跃/提交中且已超时 → 迁移为 expired tombstone
  for (const [token, s] of store) {
    if ((s.state === 'active' || s.state === 'committing') && now > s.expiresAt) expireSession(s)
  }
  // 2) 终态 tombstone 保留期结束 → 删除（此后才 NOT_FOUND）
  for (const [token, s] of store) {
    if (isTerminal(s.state) && s.tombstoneUntil && now > s.tombstoneUntil) store.delete(token)
  }
  // 3) 内存上限兜底：优先淘汰“已过保留期的 tombstone”，其次“最早的终态 tombstone”
  enforceSessionCountCap(now)
  // 4) 同步清理 source store（含父 source 过期级联）
  sourceStore.evictExpired()   // 内部：过期 source → expireSource + 级联；保留期结束 → 删除；上限兜底
}
function isTerminal(state) { return state === 'consumed' || state === 'failed' || state === 'revoked' || state === 'expired' }
```

**确定性总结**：

| 场景 | 唯一返回码 |
|---|---|
| session 自身 TTL 到期（保留期内） | `DRAFT_SESSION_EXPIRED` |
| 父 source TTL 到期 → 子 draft（保留期内） | `DRAFT_SESSION_EXPIRED` |
| tombstone 保留期结束后被 GC | `DRAFT_SESSION_NOT_FOUND` |
| sender destroyed（deleteBySender） | `DRAFT_SESSION_NOT_FOUND` |
| 普通撤销（保留期内） | `DRAFT_SESSION_REVOKED` |

- 由于“TTL 到期 → expired tombstone”是同步的、且保留期（10 分钟）远大于一次提交的异步窗口（毫秒级），**pending commit 在 TTL 到期后恢复唯一得到 `DRAFT_SESSION_EXPIRED`，不可能得到 `DRAFT_SESSION_NOT_FOUND`**；NOT_FOUND 只由 deleteBySender（sender destroyed）或保留期结束后 GC 产生。
- 该设计不依赖任何定时器调度的先后次序来决定公开错误码：错误码由同步状态迁移唯一决定，定时器只是触发清扫的时机，不会改变“expired tombstone 在保留期内返回 EXPIRED”的事实。
- 内存上限是安全兜底（正常流程远达不到）；仅在病态过量时可能提前淘汰 tombstone 并返回 NOT_FOUND，文档显式记录该退化，不用于常规路径。

---

## 5. 完整 handler 伪代码（已含四项修订）

```js
// media-group-handlers.js — media-group-commit-draft
secureHandle(ipcMain, 'media-group-commit-draft', async (event, input) => {
  // ===== 同步 1：senderFrame =====
  if (!validateSenderFrame(event)) return unauthorized()

  // ===== 同步 2：纯输入形状（不触碰 session）=====
  if (!isPlainObject(input) || !str(input.draftSessionToken) || !Array.isArray(input.confirmed) || !input.confirmed.length) return fail('INVALID_INPUT')
  const shape = validateConfirmInputShape(input.confirmed)   // 仅校验 renderer 输入自身
  if (!shape.ok) return { ok: false, code: shape.code }      // INVALID_INPUT / INVALID_ROLE 字面量 / CANDIDATE_VALIDATION_FAILED（输入自身）
  rejectForbidden(input, 'input')                            // 禁止 absolutePath/rootPath/resourceType/resourceId/tableName/storageBinding/sourceOpId/pageId/pageResourceType/commonTags
  const senderId = event.sender.id

  // ===== 同步 3：只读权威 session + revision =====
  const insp = draftSession.inspectActiveSession(input.draftSessionToken, senderId)
  if (!insp.ok) return fail(insp.code)                       // NOT_FOUND / REVOKED / EXPIRED / CONSUMED / FAILED / COMMITTING
  const session = insp.session
  const expectedRevision = insp.revision

  // ===== 同步 4：基于权威 session 的成员/角色校验 =====
  const vs = validateConfirmAgainstSession(session, input.confirmed)   // groupCandidateId∈session、candidateId∈internalGroup、不跨组、≥2 有效成员、恰一 main、role 白名单+身份兼容、无路径/表名/类型/id/StorageBinding
  if (!vs.ok) return { ok: false, code: vs.code, failures: vs.failures || [] }

  // ===== 同步 5：原子 active -> committing(attemptId)；校验 revision =====
  const begin = draftSession.beginCommit(input.draftSessionToken, senderId, expectedRevision)
  if (!begin.ok) return fail(begin.code)                     // COMMITTING / REVOKED / EXPIRED / NOT_FOUND / CONSUMED / FAILED / ATTEMPT_STALE(revision)

  // ===== 同步 1..5 之间无 await，故其他 IPC 不可在此插入 =====
  const commitAttemptId = begin.commitAttemptId

  // ===== 异步 6：只读/瞬态准备（每个 await 都是潜在撤销插入点）=====
  const prep = await prepareDraftCompanionResources(input.draftSessionToken, session, input.confirmed, storageBindingService)
  if (!prep.ok) {
    // 7) 检查 failed CAS 回执（await 期间可能已 revoke/expired/delete）
    const failed = draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId)
    if (failed.ok) return { ok: false, code: prep.code, failures: prep.failures || [] }  // 原本准备错误
    return { ok: false, code: failed.code, failures: prep.failures || [] }               // 权威 lifecycle 错误优先（见 §6）
  }

  // ===== 同步 8：事务前再授权（无 await）=====
  const auth = draftSession.assertCommitStillAuthorized(input.draftSessionToken, commitAttemptId, senderId)
  if (!auth.ok) return fail(auth.code)                       // REVOKED / EXPIRED / NOT_FOUND / ATTEMPT_STALE / CONSUMED / FAILED

  // ===== 同步 9：openDb + 同步事务段（无 await）=====
  let db
  try { db = openDb() }
  catch (e) {
    const failed = draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId)   // 检查 openDb 失败回执
    return failed.ok ? mapPublicError(e) : { ok: false, code: failed.code }
  }
  try {
    const apply = db.transaction(() =>
      repo.commitPreparedDraftImportAndGroupsTx(db, prep.payloads, prep.groups, prep.verif, auth.session.canonicalPageId))
    const createdGroupIds = apply.immediate()                 // 同步提交
    if (db && db.open) db.close()
    // 10) 成功 CAS 必须回执检查
    const finished = draftSession.finishCommitConsumed(input.draftSessionToken, commitAttemptId)
    if (!finished.ok) {
      // DB 已提交；不补偿删除真实资源；记录内部一致性错误；不广播；返回明确内部错误
      logInternalConsistencyError('finishCommitConsumed', input.draftSessionToken, finished.code)
      return { ok: false, code: 'DATABASE_ERROR' }
    }
    doBroadcast('candidates-confirmed', auth.session.canonicalPageId, undefined, createdGroupIds, auth.session.sourceOpId)
    return { ok: true, data: { createdGroupIds, createdCompanionCount: prep.createdCompanionCount,
                               referencedExistingCount: prep.referencedExistingCount, skippedMembers: prep.skippedMembers } }
  } catch (err) {
    try { if (db && db.open) db.close() } catch (_) {}
    const failed = draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId)   // 事务失败回执检查
    return failed.ok ? mapPublicError(err) : { ok: false, code: failed.code }                  // 权威 lifecycle 错误优先
  }
})
```

**同步 1..5 之间无 await**：`validateSenderFrame`、`validateConfirmInputShape`、`inspectActiveSession`、`validateConfirmAgainstSession`、`beginCommit` 全部同步，同一 IPC 回调内串行执行，其他 IPC/回调/定时器无法插入，因此“取得 session 并校验”与“进入 committing”之间不可能被撤销。

**输入验证失败保持 active**：步骤 2（shape）或步骤 4（validateConfirmAgainstSession）失败时 `beginCommit` 尚未执行，session 仍为 `active`，返回 `INVALID_INPUT`/`CANDIDATE_VALIDATION_FAILED`（或具体码），renderer 可修正 `confirmed` 后重新提交；期间零异步调用、零写库。

---

## 6. 成功 / 失败 CAS 回执分支

**成功 CAS（`finishCommitConsumed` 回执检查）**：

| `finished.ok` | 动作 | 广播 | 补偿删除 | 返回 |
|---|---|---|---|---|
| true | 状态 committing → consumed | 是（`candidates-confirmed`） | 否 | `ok:true` + data |
| false | 记录内部一致性错误；**不广播**；**不补偿删除数据库资源** | 否 | 否 | `{ ok:false, code:'DATABASE_ERROR' }` |

- 仅 `finished.ok` 才广播并返回 `ok:true`。正文与伪代码完全一致。
- 理论上的 `finished.ok=false`（同步事务段内不可达，仅协议违规/编码 bug 可能出现）：数据库已原子提交资源+页索引+媒体组，数据库是资源的唯一权威，会话只是瞬时授权 token；不为了“抹平会话状态”去删真实资源（保持“不用补偿性删除”既定方向）。

**失败 CAS（`finishCommitFailed` 回执检查，三条路径统一）**：

| 失败路径 | `failed.ok` | 返回 |
|---|---|---|
| 异步准备失败（prepareDraftCompanionResources 返回 `!ok`） | true | 返回原准备错误（`prep.code`，如 `STORAGE_ENUMERATION_FAILED`/`FILE_CHANGED`/`AMBIGUOUS_RESOURCE_PATH`/`MAIN_COUNT_INVALID`…） |
| 异步准备失败 | false 且 code 为 `REVOKED`/`EXPIRED`/`NOT_FOUND`/`ATTEMPT_STALE` | **返回 `failed.code`**（权威 lifecycle 错误），绝不返回更早的准备错误 |
| openDb 失败 | true | `mapPublicError(e)`（`DATABASE_BUSY`/`DATABASE_ERROR`） |
| openDb 失败 | false | `{ ok:false, code: failed.code }`（权威 lifecycle 错误） |
| 事务（`apply.immediate`）失败 | true | `mapPublicError(err)` |
| 事务失败 | false | `{ ok:false, code: failed.code }`（权威 lifecycle 错误） |

**回执优先级**：当 `finishCommitFailed` 返回 `ok=false` 且 code 命中 `REVOKED/EXPIRED/NOT_FOUND/ATTEMPT_STALE` 时，**必须**返回该权威 lifecycle 错误而不是较早的 StorageBinding/fingerprint 等业务错误；同时**不得覆盖** `revoked/expired/deleted` 状态（`finishCommitFailed` 的 CAS 前置保证），且**绝不广播**。所有失败路径均经 `finishCommitFailed`，其 CAS 保证状态不复活、不覆盖。

---

## 7. 纯形状校验与 session 权威校验的接口和顺序

拆分依据：`validateConfirmAgainstSession` 必须拿到权威 session（含 `internalGroups`）才能校验“candidateId 属于哪个组、角色与 detected canonical identity 兼容”等；在没有 session 参数的函数里**不能**声称做了这些校验。

**7.1 纯输入形状校验（不触碰 session）**：

```js
// 只校验 renderer 输入自身；不得声称验证 groupCandidateId∈session / candidateId∈group / 权威角色兼容
function validateConfirmInputShape(confirmed) {
  if (!Array.isArray(confirmed) || confirmed.length === 0 || confirmed.length > 100) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  const gidSet = new Set()
  for (const cg of confirmed) {
    if (typeof cg.groupCandidateId !== 'string' || !cg.groupCandidateId || cg.groupCandidateId.length > 128) return { ok: false, code: 'INVALID_INPUT' }
    if (gidSet.has(cg.groupCandidateId)) return { ok: false, code: 'INVALID_INPUT' }     // 组间 groupCandidateId 不重复
    gidSet.add(cg.groupCandidateId)
    if (!Array.isArray(cg.members) || cg.members.length === 0 || cg.members.length > 200) return { ok: false, code: 'INVALID_INPUT' }
    if (cg.displayName !== undefined && (typeof cg.displayName !== 'string' || cg.displayName.length > 256)) return { ok: false, code: 'INVALID_INPUT' }
    const cidInGroup = new Set()
    for (const m of cg.members) {
      if (typeof m.candidateId !== 'string' || !m.candidateId || m.candidateId.length > 128) return { ok: false, code: 'INVALID_INPUT' }
      if (cidInGroup.has(m.candidateId)) return { ok: false, code: 'INVALID_INPUT' }      // 组内 candidateId 不重复
      cidInGroup.add(m.candidateId)
      if (typeof m.role !== 'string' || !m.role || m.role.length > 64) return { ok: false, code: 'INVALID_INPUT' }   // 字面量形状
    }
  }
  // 跨组 candidateId 不重复（同一 candidateId 只允许出现在一个组，仅作 shape 约束）
  const cidAcross = new Map()
  for (const cg of confirmed) {
    for (const m of cg.members) {
      if (cidAcross.has(m.candidateId)) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED', failures: [{ candidateId: m.candidateId, code: 'RESOURCE_ALREADY_GROUPED' }] }
      cidAcross.set(m.candidateId, cg.groupCandidateId)
    }
  }
  return { ok: true }
}
```

**7.2 基于权威 session 的校验（必须有 session 参数）**：

```js
// 校验顺序：groupCandidateId 属于 session.internalGroups → candidateId 属于对应组 → 每组合法成员数 → 恰一 main → role 白名单+身份兼容 → 无路径/表名/类型/id/StorageBinding
function validateConfirmAgainstSession(session, confirmed) {
  const failures = []
  const resolved = []
  for (const cg of confirmed) {
    const intGroup = session.internalGroups.find(g => g.groupCandidateId === cg.groupCandidateId)
    if (!intGroup) { for (const m of cg.members) failures.push({ candidateId: m.candidateId, code: 'SESSION_NOT_FOUND' }); continue }

    const seenInGroup = new Set()
    let mainCount = 0
    const memberRefs = []
    for (const m of cg.members) {
      const intM = intGroup.members.find(x => x.candidateId === m.candidateId)
      if (!intM) { failures.push({ candidateId: m.candidateId, code: 'CANDIDATE_VALIDATION_FAILED' }); continue }
      if (seenInGroup.has(m.candidateId)) { failures.push({ candidateId: m.candidateId, code: 'CANDIDATE_VALIDATION_FAILED' }); continue }
      seenInGroup.add(m.candidateId)
      if (intM.alreadyGrouped) { failures.push({ candidateId: m.candidateId, code: 'RESOURCE_ALREADY_GROUPED' }); continue }
      // 角色白名单 + 与 detected canonical identity 兼容
      if (!repo.VALID_ROLES.has(m.role)) { failures.push({ candidateId: m.candidateId, code: 'INVALID_ROLE' }); continue }
      const authRT = intM.existingReference ? intM.existingReference.resourceType : intM.detectedResourceType
      const compat = repo.ROLE_IDENTITY_COMPAT[m.role]
      if (!compat || !compat.has(authRT)) { failures.push({ candidateId: m.candidateId, code: 'ROLE_TYPE_INCOMPATIBLE' }); continue }
      if (m.role === 'main') mainCount++
      memberRefs.push(intM)
    }
    if (memberRefs.length < 2) { for (const m of cg.members) failures.push({ candidateId: m.candidateId, code: 'GROUP_TOO_SMALL' }); continue }
    if (mainCount !== 1) { for (const m of cg.members) failures.push({ candidateId: m.candidateId, code: 'MAIN_COUNT_INVALID' }); continue }
    resolved.push({ groupCandidateId: cg.groupCandidateId, members: memberRefs })
  }
  if (failures.length > 0) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED', failures }
  return { ok: true, resolved }
}
```

说明：`rejectForbidden(input)` 已覆盖 renderer 提交绝对路径/表名/resourceType/resourceId/StorageBinding/commonTags/pageId 等字段（§5 同步 2 之后调用），故 `validateConfirmAgainstSession` 无需重复校验这些字段；若实施时把 `rejectForbidden` 提前到 shape 校验之前，则 item 6 的“无路径/表名/类型/id/StorageBinding”由它承担，`validateConfirmAgainstSession` 只负责成员归属与角色。

**7.3 只读权威 session 读取 + revision/begin 接口**：

```js
// 只读取得权威 session 与当前 revision；内部先做惰性 TTL 检查（active/committing 且超时 → expired tombstone）
function inspectActiveSession(token, senderId) {
  const s = store.get(token)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (s.webContentsId !== senderId) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (Date.now() > s.expiresAt && (s.state === 'active' || s.state === 'committing')) expireSession(s)   // 惰性迁移 expired
  if (s.state !== 'active') return { ok: false, code: staleCode(s) }   // committing/consumed/failed/revoked/expired
  return { ok: true, session: s, revision: s.revision }
}

// beginCommit —— 原子 active -> committing；校验 expectedRevision（防检查/使用分离）
function beginCommit(token, senderId, expectedRevision) {
  const s = store.get(token)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (s.webContentsId !== senderId) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (Date.now() > s.expiresAt && (s.state === 'active' || s.state === 'committing')) expireSession(s)
  if (s.state === 'committing') return { ok: false, code: 'DRAFT_SESSION_COMMITTING' }
  if (s.state !== 'active') return { ok: false, code: staleCode(s) }   // revoked/expired/consumed/failed
  if (typeof expectedRevision === 'number' && expectedRevision !== s.revision) return { ok: false, code: 'DRAFT_SESSION_ATTEMPT_STALE' }
  s.state = 'committing'
  s.commitAttemptId = crypto.randomUUID()
  s.revision = s.revision + 1
  return { ok: true, commitAttemptId: s.commitAttemptId }
}
```

**7.4 固定同步顺序（无 await，其他 IPC 不可插入）**：

1. `validateSenderFrame(event)`。
2. `validateConfirmInputShape(confirmed)`（纯输入形状）。
3. `inspectActiveSession(token, senderId)`（只读权威 session + revision；含惰性 TTL 检查）。
4. `validateConfirmAgainstSession(session, confirmed)`（权威成员/角色）。
5. `beginCommit(token, senderId, expectedRevision)`（原子 active → committing；校验 revision）。

顺序保证：步骤 3~5 之间无 await，故“校验 session”与“进入 committing”之间不会被撤销；`beginCommit` 校验 `expectedRevision` 是为将来万一引入 await 时兜底，避免检查与使用分离。任一输入验证失败（步骤 2/4）时 `beginCommit` 尚未执行，session 保持 `active`，返回 `INVALID_INPUT`/`CANDIDATE_VALIDATION_FAILED`（或具体码），可修正后重提；期间零异步调用、零写库。

---

## 8. cleanup / 并发矩阵（三种撤销接口唯一映射）

| 触发 | 调用的接口 | session 状态 | commitAttemptId | tombstone | 资源/页索引/媒体组 | 成功广播 | 后续提交返回 |
|---|---|---|---|---|---|---|---|
| Close / ESC / 遮罩 | `revokeDraftSession(token, senderId)` | active/committing → revoked | 清空 | revoked（保留期） | 否 | 否 | `DRAFT_SESSION_REVOKED` |
| Back（源选择 → 目标，global） | `sourceStore.revokeSource` + `revokeBySource` | revoked | 清空 | revoked（保留期） | 否 | 否 | `DRAFT_SESSION_REVOKED` |
| 重新选择源（旧 token） | `sourceStore.revokeSource(旧)` + `revokeBySource(旧)` | revoked | 清空 | revoked（保留期） | 否 | 否 | `DRAFT_SESSION_REVOKED` |
| import-source-release | `sourceStore.revokeSource` + `revokeBySource` | revoked | 清空 | revoked（保留期） | 否 | 否 | `DRAFT_SESSION_REVOKED` |
| 父 source revoke（非 TTL） | `sourceStore.revokeSource` + `revokeBySource` | revoked | 清空 | revoked（保留期） | 否 | 否 | `DRAFT_SESSION_REVOKED` |
| 父 source TTL 到期 | `sourceStore.expireSource` + `expireBySource` | expired | 清空 | expired（保留期） | 否 | 否 | `DRAFT_SESSION_EXPIRED` |
| session TTL 到期 | `evictExpired()`（内部 `expireSession`） | expired | 清空 | expired（保留期） | 否 | 否 | `DRAFT_SESSION_EXPIRED` |
| sender destroyed | `sourceStore.deleteBySender` + `deleteBySender` | 删除记录 | —— | 删除 | 否 | 否 | `DRAFT_SESSION_NOT_FOUND` |
| tombstone 保留期结束（GC） | `evictExpired()` | 删除记录 | —— | 删除 | 否 | 否 | `DRAFT_SESSION_NOT_FOUND` |
| 旧 attempt 完成晚于新状态 | —— | 不变（revoked/expired/consumed/failed） | 不变 | 不变 | 否 | 否 | 返回对应 lifecycle 码 |

**“正在提交请求”在清理竞态下的行为**：每个 await 边界都可能是撤销插入点；但一旦进入同步事务段（步骤 8/9/10 无 await），撤销 IPC/回调/定时器无法插入。若撤销发生在异步准备期间，则 `assertCommitStillAuthorized` 或 `finishCommitFailed` 的 CAS 会返回权威 lifecycle 错误，使 handler 返回 `REVOKED/EXPIRED/NOT_FOUND/ATTEMPT_STALE` 而非业务错误，且零写库、零广播，状态不复活。

---

## 9. 精确测试表（唯一预期，不接受“或”）

新增 `src/tests/round23-commit-revocation-gate.spec.ts`（后续实施；本轮不写测试）。仅使用 `:memory:` 或独立临时目录（`helpers/temp-dir` + `__setDbFactory`），禁止访问真实 SaveData。

受控注入点：`__setStorageBindingService({ createStorageBinding })` 注入 deferred；fresh resolution 用 `repo.__setDbFactory`/对 `resolveExistingResourcesFresh` `vi.spyOn` 注入 deferred；撤销用 `revokeDraftSession`/`revokeBySource`/`deleteBySender`/`sourceStore.*`；TTL 用 `vi.spyOn(Date,'now')`；sender destroyed 用 `onWebContentsCreated` 捕获 `wc.on('destroyed', listener)` 后触发。断言零写入：各资源表 0 行、各页面表 0 行、`media_groups`/`media_group_members` 0 行、`media-groups-changed` 0 次。

| # | 用例 | 精确调用与条件 | **唯一预期** |
|---|---|---|---|
| T-01 | StorageBinding await 中 Close | deferred binding；pending 期间 `revokeDraftSession(token, senderId)` | handler 返回 `DRAFT_SESSION_REVOKED`；当前 draft 保留状态 revoked；零资源/页索引/媒体组/广播 |
| T-02 | 同 sender 两个 draft（A/B） | 关闭 A：`revokeDraftSession(A, senderId)` | A	o`revoked`；B 仍 `active` 且可继续使用（对 B `beginCommit` 成功） |
| T-03 | fresh resolution await 中父 source revoke | deferred fresh resolver；pending 期间 `sourceStore.revokeSource(parentToken)` + `revokeBySource(parentToken)` | 子 draft 返回 `DRAFT_SESSION_REVOKED`；零写入/广播 |
| T-04 | StorageBinding await 中 session TTL 到期 | deferred binding；pending 期间把 `Date.now` 越过 `expiresAt` 并调 `evictExpired()` | **唯一** `DRAFT_SESSION_EXPIRED`（不接受 NOT_FOUND）；零写入/广播 |
| T-05 | 父 source TTL 到期 | 把 `Date.now` 越过父 source `expiresAt`，调 `sourceStore.expireSource` + `expireBySource` | 子 draft **唯一** `DRAFT_SESSION_EXPIRED`；零写入/广播 |
| T-06 | sender destroyed | lifecycle 捕获 destroyed 回调；pending 期间触发 `deleteBySender(senderId)` | `DRAFT_SESSION_NOT_FOUND`；零写入/广播 |
| T-07 | 成功事务后模拟 `finishCommitConsumed` 返回 stale | 事务已提交；spy/mock `finishCommitConsumed` → `{ok:false, code:ATTEMPT_STALE}` | 数据库保持已提交；**零成功广播**；返回 `{ok:false, code:'DATABASE_ERROR'}`；**不执行补偿删除**（资源/页索引/媒体组保留） |
| T-08 | await 中 revoke 后准备本身也失败 | deferred binding 在 resolve 前 revoke；随后让 `prepareDraftCompanionResources` 返回 `{ok:false, code:STORAGE_ENUMERATION_FAILED}` | `finishCommitFailed` 返回 `REVOKED`；handler **最终返回 `DRAFT_SESSION_REVOKED`**，而非 `STORAGE_ENUMERATION_FAILED` |
| T-09 | 输入形状合法但 candidateId 不属于 session | `confirmed` 形状合法但含不在 `internalGroups` 的 `candidateId` | 在 `beginCommit` **前**被 `validateConfirmAgainstSession` 拒绝（`CANDIDATE_VALIDATION_FAILED`）；session 保持 `active`；零异步调用、零写库 |
| T-10 | 双击提交 | 两次并发 `commit-draft`，同一 token | 第一次 `beginCommit` 成功（committing=A）；第二次 `beginCommit` → `DRAFT_SESSION_COMMITTING`；仅一次事务、一次广播 |

> 一致性声明：以上测试的**唯一预期**、§6 的 CAS 回执分支、§8 的 cleanup 矩阵、以及 §5 的 handler 伪代码逐行一致；正文不再出现“成功但无条件广播”“EXPIRED 或 NOT_FOUND”“或 revokeBySource”等二选一或自相矛盾表述。

---

## 10. 精确修改白名单和冻结清单

**白名单（后续 23B-02 实施；相对第五轮仅细化会话/源 store 接口与生命周期接线）：**

| 文件 | 用途 |
|---|---|
| `electron/services/import-policy.js`（新增） | PAGE_IMPORT_POLICY + CLASS_IMPORT_POLICY + resolvePageImportPolicy（沿用第五轮 literal，未变更） |
| `electron/services/import-source-token.js`（新增） | `createSourceToken`/`getSourceToken`/`assertSourceAlive`/`revokeSource`/`expireSource`/`deleteBySender`/`evictExpired` + TTL/tombstone |
| `electron/services/import-draft-session.js`（新增） | `inspectActiveSession`/`beginCommit(token,senderId,expectedRevision)`/`assertCommitStillAuthorized`/`finishCommitConsumed`/`finishCommitFailed`/`revokeDraftSession`/`revokeBySource`/`expireBySource`/`deleteBySender`/`evictExpired`/expired tombstone |
| `electron/ipc/dialog-handlers.js` | import-select-folder-source / import-select-file-source / import-source-release（唯一落点） |
| `electron/ipc/import-scanner-handlers.js` | import-scan-folder-source / import-build-file-candidate |
| `electron/ipc/media-group-handlers.js` | media-group-start-draft-scan-from-import-source / media-group-commit-draft + `prepareDraftCompanionResources` + `validateConfirmInputShape` + `validateConfirmAgainstSession` + lifecycle 接线（`onWebContentsCreated` 捕获的 `wc.on('destroyed')` 及 `onWebContentsDestroyed` 调 `sourceStore.deleteBySender` + `draftSession.deleteBySender`） |
| `electron/database/media-group-repository.js` | `resolveExistingResourcesFresh` + `commitPreparedDraftImportAndGroupsTx`（内部复用 `applyPreparedImportTx`，不改其对外行为） |
| `electron/services/group-candidate-scanner.js` | 仅导出 `normalizePathForComparison`/`isPathInsideRoot`（已导出；必要时只读导出成员投影，不改行为） |
| `electron/services/storage-binding-service.js` | 仅调用复用 `createStorageBinding`，不修改 |
| `electron/preload.js` | 新 preload 方法 |
| `src/global.d.ts` / `src/types/batch-import.ts` | API 与类型（SourceCapability/GroupDraft/GroupCommitResult/CandidateConflict/revision/terminalReason） |
| `src/services/BatchImportService.ts` | classifyImportCandidate + preflightImportConflicts（executeBatchImport 写入语义不变） |
| `src/composables/useBatchImportCoordinator.ts` | phase/lease/source/groupDraft/chooseSource/retryScan/back/confirm（Close/ESC 调 `revokeDraftSession`；Back/reselect/release 调 `sourceStore.revokeSource` + `revokeBySource`） |
| `src/components/BatchImportDialog.vue` + `src/components/batch-import/*.vue` + `batch-import-overlay.scss` | 源选择/告警/冲突/分组草案/摘要 |
| 测试 | `round23-import-policy-contract.spec.ts`（第五轮 §8）+ `round23-commit-revocation-gate.spec.ts`（§9，含 T-01~T-10） |

**明确不修改**：`electron/main.js`（不新增 require/register）、不新增 `import-source-handlers.js`、`src/App.vue`、`GenericResourceView.vue` 架构及四处入口、既有 `media-group-confirm-candidates` 对外行为、既有 `applyPreparedImportTx`（只复用不改其对外行为）、`executeBatchImport` 写入/回滚语义、既有数据库迁移、主题/首页/分类中心/详情/推荐、桌宠冻结区、`src/fun-ui`、`package.json`/lockfile/`tsconfig`，以及全部视觉基准资产（d-categories、d-resource-library、d-batch-import 三套 target-v1 图与文字规格，Codex 已写好并通过复核，本轮只读）。

**已通过方向不重写**：本报告不重新编写 PAGE_IMPORT_POLICY/CLASS_IMPORT_POLICY literal、跨类型 companion 架构、fresh DB resolution、T2 失败终态或页面 UI；这些以第五轮报告 `results/23-batch-import-async-commit-revocation-gate-complete-extension-policy-contract-design.md`、第四轮报告 `results/23-batch-import-page-policy-cross-type-companion-commit-final-contract-design.md` 及对应 ACCEPT 验收报告为准。

---

## 11. 安全基线

- 本轮为只读设计收口，未运行 tsc/测试/Build/Electron；未访问真实 SaveData；未安装依赖；未 commit/push/publish/PR/改 remote；未 reset/checkout/restore/clean/stash。
- HEAD `013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db` SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC mtime `2026-08-23T08:43:58.4133014Z`（前后一致）。
- `green-resources-manager/Backups` 670 files / 65863680 bytes。
- `pet-data.json` 不存在。
- 用户确认删除的 `disguise/`、`disguise - 副本/` 与两张 README 图片保持原样，不恢复/覆盖/归因到本轮；Codex 新增的三套 D 主题视觉基准（分类中心/资源库与详情右栏/独立批量导入，各 1672×941 图 + 240/244/268 行文字规格）保持原样，不修改、不覆盖、不归因。
- 此前未通过的 23B-02 生产/测试改动（`BatchImportDialog.vue`、`batch-import-overlay.scss`、`batch-import/`、`round23-batch-import-scan-conflict-grouping.spec.ts`）、`src/fun-ui` 既有脏子模块、桌宠冻结区均原样保留。

---

## 12. 文档同步与待验收

- 本报告为**候选契约**，等待 Codex 独立验收；**不自行宣称通过**。
- `MASTER-PLAN.md`：仅登记“待 Codex 验收的候选契约（第六轮）”，不提前称权威设计；保留 23B-02 未通过、禁止实施/进入 23B-03 的状态；保留 23B-02 仍冻结的白名单（App.vue、GenericResourceView 架构、数据库迁移与写事务语义只复用不改、主题/首页/分类中心/详情栏/推荐、桌宠、fun-ui、package.json/lockfile/tsconfig）。
- `CURRENT-STATE.md`：状态更新为“ACCEPT-097 四项问题已出收敛修订（只读，第六轮），等待 Codex 独立验收；23B-02 仍未通过，禁止实施和进入 23B-03”。
- 等待 Codex 独立验收。若验收通过，下一唯一任务为按第五轮 §10/§11（结合本报告 §10 细化）实施 23B-02；若再发现新阻断，只修阻断项，不重新发散已收敛架构。
