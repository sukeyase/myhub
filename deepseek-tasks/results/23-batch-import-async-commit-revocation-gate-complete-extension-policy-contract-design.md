# 第23阶段｜批量导入异步提交撤销门禁与完整扩展策略契约补全

- 日期：2026-08-24
- 编号：23B-02 返工设计（第五轮·定稿修订，只读，不实施代码）
- 性质：针对 ACCEPT-096 唯一不通过项的**收敛修订**；所有已经验收认可的方向保持不变，本报告只补齐两项阻断（异步提交撤销门禁 / 完整扩展策略 literal）。本报告仍为**候选契约**，不是已批准权威设计。
- 验收前 HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- 上游结论：ACCEPT-095→ACCEPT-096 连续不通过；ACCEPT-096 已确认可保留：主进程 `PAGE_IMPORT_POLICY` 校验 (pageId,pageResourceType)、不可变 policy snapshot、原子 DraftSession、跨类型 companion T2、fresh DB resolution、T2 失败终态、唯一 handler 落点（`dialog-handlers.js`）、删除 operationCapabilityId、复用 `applyPreparedImportTx`（不改其对外行为）。
- 交付范围：仅新增本报告，并同步 `deepseek-tasks/MASTER-PLAN.md` 与 `deepseek-tasks/CURRENT-STATE.md`。**未修改任何生产代码、测试代码、样式、locales、Electron/IPC、数据库、package.json/lockfile/tsconfig。**
- 禁止项复核：本轮不实施 23B-02，不进入 23B-03；不改 `App.vue`、GenericResourceView 架构、既有 `executeBatchImport`/`media-group-confirm-candidates`/`applyPreparedImportTx` 对外行为、数据库迁移、主题/首页/分类/详情/推荐、桌宠、`src/fun-ui`。

---

## 1. ACCEPT-096 两项阻断逐条关闭矩阵

| 阻断 | 本报告关闭方式 | 落点 |
|---|---|---|
| P1（异步提交无事务前门禁 + 无 CAS 终态） | 引入 `commitAttemptId`，入口 `beginCommit` 原子 `active→committing(attemptId)`；所有异步准备（fresh resolution、realpath/stat/fingerprint、createStorageBinding）完成后、开启数据库事务**之前**同步 `assertCommitStillAuthorized(token, attemptId, senderId)` 从权威 store 复核；终态全部 compare-and-set（仅当前 attempt 可 `committing→consumed/failed`；revoked/consumed/failed/不存在时完成回写不得覆盖）。 | §2/§3/§4/§5/§6 |
| P1（`CLASS_IMPORT_POLICY` 含占位符） | 逐一复扫 12 个真实 ResourceClass 的 `acceptedExtensions`，给出完整 literal（顺序/大小写/点号/`*`/`<folder>` 全部精确），并新增 renderer↔main 防漂移契约测试。 | §7/§8 |

已验收认可方向（本报告**不重新发散**，直接沿用）：主进程 `PAGE_IMPORT_POLICY` 校验页面/类型配对；source token 保存不可变 policy snapshot；原子 DraftSession 与父子级联撤销；T2 创建缺失 singleImage/audio/other companion；fresh DB resolution；T2 失败为终态并进入 summary；source selection 唯一位于 `dialog-handlers.js`；不使用 operationCapabilityId；复用 `applyPreparedImportTx`。

---

## 2. 最终 DraftSession 字段结构

设计为**主进程内存 store**（模块级 `Map<draftSessionToken, DraftSession>`），与 `group-candidate-scanner` 的 scanSessions、`root-token` 同构，非数据库表。字段如下：

```js
// electron/services/import-draft-session.js
draftSession = {
  // 身份
  draftSessionToken,            // uuid；store 主键（不返 renderer 之外的机器可读值）
  webContentsId,                // 创建时登记的 sender id（owner-only）
  parentSourceTokenId,          // 唯一父子绑定（无 operationCapabilityId）
  canonicalPageId,              // 来自 resolvePageImportPolicy 的规范页面（如 'videos'）
  canonicalPageResourceType,    // 规范 class name（如 'Video'）

  // 不可变 policy snapshot（创建时从父 source token 拷贝；授权复核以父 token 为权威）
  policySnapshot: {
    policyId, policyVersion, strategy, extensionsSnapshot,   // extensionsSnapshot 为深冻结数组
  },

  // 分组草案原始数据（只读投影；确认阶段只允许 renderer 传 candidateId/role）
  rootRealPath,                 // 扫描根 realpath（从父 source token 派生）
  internalGroups,               // scanDirectory 原始 groups：member.{candidateId, fingerprint:{size,mtimeMs,normalizedRealPath}, realPath, detectedResourceType, extension, existingReference, alreadyGrouped, ambiguous, roleConfidence}

  // 生命周期
  createdAt,                    // Date.now()
  expiresAt,                    // createdAt + DRAFT_SESSION_TTL_MS
  state,                        // 'active' | 'committing' | 'consumed' | 'failed' | 'revoked'
  commitAttemptId,              // string|null；仅 state==='committing' 时非空；其余恒为 null
  sourceOpId,                   // 主进程铸造的广播回声值（renderer 不得传入）
}
```

要点：

- `commitAttemptId` 是本次提交的唯一持有者；它**不是普通对象字段**，而是 state 机转换的钥匙：所有终态转换必须同时满足 `state==='committing'` 且 `commitAttemptId===当前请求`。
- `state` 只在 `import-draft-session.js` 内部方法中变化，不暴露裸 setter。
- `expiresAt` 之外，`parentSourceTokenId` 还承载父 source token 的 TTL；重新授权时两者都要复核。
- `internalGroups` 只含主进程权威快照；renderer 只能回传 `candidateId` 与 `role`，不能回传路径/表名/resourceType/resourceId/StorageBinding（`rejectForbidden` 覆盖）。

---

## 3. commitAttemptId / CAS 状态转换表

定义规范常数：

```js
const DRAFT_SESSION_TTL_MS = 15 * 60 * 1000          // 15 分钟
const SOURCE_TOKEN_TTL_MS = 10 * 60 * 1000           // 10 分钟（父 source token）
```

状态全集：`active`、`committing`、`consumed`、`failed`、`revoked`。

| 当前状态 | 触发 | 前置条件 | 目标状态 | commitAttemptId | 说明 |
|---|---|---|---|---|---|
| active | beginCommit | 未过期、sender 匹配 | committing | 设为新 uuid | 唯一允许进入 committing 的路径 |
| committing | beginCommit（第二次） | —— | 不变 | 不变 | 返回 `DRAFT_SESSION_COMMITTING`（零写库） |
| active / committing | revokeBySource | 父 source 被 revoke/删除/过期 | revoked | 置 null（永久失效） | 级联撤销；consumed/failed 不复活 |
| active / committing | revokeBySender | sender destroyed | 删除记录 | —— | 镜像 `deleteSessionsByWebContentsId` |
| committing | evictExpired | 超过 DRAFT_SESSION_TTL_MS | 删除记录 | —— | TTL 到期 |
| active | evictExpired | 超时 | 删除记录 | —— | TTL 到期 |
| committing | finishCommitConsumed | state===committing 且 attemptId 匹配 | consumed | 置 null | 成功终态；仅当前 attempt |
| committing | finishCommitFailed | state===committing 且 attemptId 匹配 | failed | 置 null | 失败终态；仅当前 attempt |
| revoked / consumed / failed / （记录不存在） | finishCommitConsumed / finishCommitFailed | —— | 不变 | 不变 | 返回 stale 错误码；**不得覆盖** |
| revoked / consumed / failed | revokeBySource / revokeBySender | —— | 不变 | 不变 | 终态不复活、不回调 |

稳定错误码（全部保留独立，不做合并；安全原因、renderer 可见行为、测试断言见下表）：

| 错误码 | 触发场景 | 含义 | renderer 可见映射 | 测试断言 |
|---|---|---|---|---|
| `DRAFT_SESSION_COMMITTING` | beginCommit 时 state===committing | 已有提交在进行 | 显示“正在提交”，禁用再次确认 | 双击提交第二次返回该码且零写库 |
| `DRAFT_SESSION_REVOKED` | beginCommit/assert 时 state===revoked，或父 source 失效联动 | 会话已被撤销 | 显示“导入已取消”，退回源选择/关闭 | 撤销后任何提交拒绝且零写入 |
| `DRAFT_SESSION_EXPIRED` | beginCommit/assert 时已超时 | TTL 到期 | 显示“会话已过期，请重新扫描” | Date.now 越过 TTL 后提交拒绝且零写入 |
| `DRAFT_SESSION_NOT_FOUND` | 记录不存在（已删除/sender destroyed/TTL evict） | 会话不存在 | 显示“会话不存在，请重新开始导入” | sender destroyed 后提交返回该码且零写入 |
| `DRAFT_SESSION_ATTEMPT_STALE` | assert/finish 时 attemptId !== 当前 | 旧 attempt 不再是所有者 | 显示“导入已更新，请重新确认” | 旧 attempt 晚到返回该码且不覆盖新状态 |
| `DRAFT_SESSION_CONSUMED` | beginCommit/finish 时 state===consumed | 已被消费 | 显示“已导入完成，不能重复提交” | 成功后再提交返回该码且零写入 |
| `DRAFT_SESSION_FAILED` | beginCommit/finish 时 state===failed | 已失败终态 | 显示“上次导入失败，请重新开始” | 失败后再提交返回该码且零写入 |

错误码合并说明：**本条不合并任何错误码**。原因：7 个码各自对应不同的生命周期状态，renderer 需要据此进入不同的 UI 分支（取消/过期/不存在/完成/失败/提交中/旧请求），合并会丢失可行动信息；且每个码都有独立、可重复的测试断言。引入 `staleCode(s)` 仅是**内部分类函数**（把当前 state 映射成对应码），不是合并接口。

## 4. 从 handler 入口到同步 T2 transaction 的逐步伪代码

主进程单线程事件循环说明（支撑第 5 点的无 await 论证）：

- Electron 主进程所有 IPC handler、`webContents` destroy 回调、定时器回调都在**同一个 Node 事件循环**上串行执行（better-sqlite3 是同步 API，不切线程）。
- 一次 IPC handler 只要进入一个**同步执行段**（从某次 `await` 解析后的微任务续体开始，到下一次 `await` 为止），期间不会有任何其他 IPC/回调/定时器插入。微任务（promise 续体）在当前宏任务继续之前被完整清空。
- 因此，从“最后一个异步准备的 await 解析”到“事务提交 + CAS 终态回写 + 广播”之间只要**不再出现 await**，就构成一个不可被撤销操作插入的原子段。

```js
// media-group-handlers.js — media-group-commit-draft
secureHandle(ipcMain, 'media-group-commit-draft', async (event, input) => {
  if (!validateSenderFrame(event)) return unauthorized()
  // 1) 形状 + 禁止字段（纯同步）
  if (!isPlainObject(input) || !str(input.draftSessionToken) || !Array.isArray(input.confirmed) || !input.confirmed.length) return fail('INVALID_INPUT')
  const rv = validateDraftConfirmShape(input.confirmed)     // groupCandidateId∈session、candidateId∈group、组内不重复、不跨组、≥2 成员、恰一 main、role 白名单+类型兼容、displayName≤256
  if (!rv.ok) return fail(rv.code)
  rejectForbidden(input, 'input')                            // 禁止 absolutePath/rootPath/resourceType/resourceId/tableName/storageBinding/sourceOpId/pageId/pageResourceType/commonTags 等
  const senderId = event.sender.id

  // ===== 入口：原子 active -> committing(commitAttemptId)（同步，无 await）=====
  const begin = draftSession.beginCommit(input.draftSessionToken, senderId)
  if (!begin.ok) return fail(begin.code)                     // COMMITTING / REVOKED / EXPIRED / NOT_FOUND / CONSUMED / FAILED
  const commitAttemptId = begin.commitAttemptId

  // ===== 异步准备 =====
  // 每个 await 都是潜在撤销/清理插入点；此阶段只做只读/瞬态工作：
  //   - fresh DB resolution（resolveExistingResourcesFresh，只读）
  //   - fs.promises.realpath / fs.promises.stat / fingerprint 复核（只读）
  //   - createStorageBinding（纯函数，不写库；返回 binding 对象，仅作内存值）
  const prep = await prepareDraftCompanionResources(
    input.draftSessionToken, input.confirmed, draftSession, storageBindingService)
  if (!prep.ok) {
    // CAS：committing -> failed（若已 revoked/consumed 则 stale，不覆盖）
    draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId)
    return { ok: false, code: prep.code, failures: prep.failures || [] }
  }

  // ===== 事务前最终再授权 + 同步事务：此段无 await =====
  const auth = draftSession.assertCommitStillAuthorized(input.draftSessionToken, commitAttemptId, senderId)
  if (!auth.ok) return fail(auth.code)                       // REVOKED / EXPIRED / NOT_FOUND / ATTEMPT_STALE / CONSUMED / FAILED

  let db
  try { db = openDb() } catch (e) { draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId); return mapPublicError(e) }
  try {
    const apply = db.transaction(() =>
      repo.commitPreparedDraftImportAndGroupsTx(
        db,
        prep.payloads,          // Branch A 缺失 companion（singleImage/audio/other）payload
        prep.groups,            // 确认分组（memberPayloadIndices）
        prep.verif,             // fingerprint TOCTOU 校验快照
        auth.session.canonicalPageId))   // pageId 来自会话（受信），不来自 renderer
    const createdGroupIds = apply.immediate()                 // 同步提交（better-sqlite3）
    if (db && db.open) db.close()
    // CAS 终态：同一原子段内，必成功（见第 5 点）
    draftSession.finishCommitConsumed(input.draftSessionToken, commitAttemptId)
    doBroadcast('candidates-confirmed', auth.session.canonicalPageId, undefined, createdGroupIds, auth.session.sourceOpId)
    return { ok: true, data: { createdGroupIds, createdCompanionCount: prep.createdCompanionCount,
                               referencedExistingCount: prep.referencedExistingCount, skippedMembers: prep.skippedMembers } }
  } catch (err) {
    try { if (db && db.open) db.close() } catch (_) {}
    draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId)   // CAS：committing -> failed（终态）
    return mapPublicError(err)                                  // SQLITE_BUSY→DATABASE_BUSY；bizCode 透传；否则 DATABASE_ERROR
  }
})
```

阶段边界总结：

1. **入口（同步）**：校验 senderFrame、输入形状、禁止字段 → `beginCommit` → 拿到 `commitAttemptId`。此段无 await，不可能被撤销插入。
2. **异步准备**：可能有任意多次 await（fresh resolution / realpath / stat / createStorageBinding）。此阶段零写库、零广播；只读 + 内存 binding。
3. **事务前再授权（同步）**：`assertCommitStillAuthorized` 从权威 store 复核。
4. **同步事务段（无 await）**：openDb → `db.transaction(...).immediate()` → db.close → `finishCommitConsumed` → `doBroadcast`。原子，不可被撤销插入。
5. **失败路径**：任一失败都经 `finishCommitFailed`（CAS），已撤销则返回 stale，不回写状态、不广播。

---

## 5. 每个 await 后及事务前的重新授权规则

```js
// electron/services/import-draft-session.js
function assertCommitStillAuthorized(draftSessionToken, commitAttemptId, senderId) {
  const s = store.get(draftSessionToken)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }

  // —— CAS 所有者判定（先判状态，再判 attempt）——
  if (s.state !== 'committing') return { ok: false, code: staleCode(s) }   // revoked/consumed/failed → 对应码
  if (s.commitAttemptId !== commitAttemptId) return { ok: false, code: 'DRAFT_SESSION_ATTEMPT_STALE' }

  // —— sender ——
  if (s.webContentsId !== senderId) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (webContentsDestroyed(s.webContentsId)) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }

  // —— TTL ——
  if (Date.now() > s.expiresAt) { store.delete(draftSessionToken); return { ok: false, code: 'DRAFT_SESSION_EXPIRED' } }

  // —— 父 source token ——
  const pt = sourceStore.get(s.parentSourceTokenId)
  if (!pt || pt.revoked) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  if (Date.now() > pt.expiresAt) { sourceStore.evictOne(pt); return { ok: false, code: 'DRAFT_SESSION_REVOKED' } }

  // —— 父 source 与 session 的绑定关系仍一致 ——
  if (pt.realPath !== s.rootRealPath) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  if (pt.canonicalPageId !== s.canonicalPageId) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  if (pt.canonicalPageResourceType !== s.canonicalPageResourceType) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }

  // —— policy snapshot 未变化（以父 token 为权威）——
  if (pt.policyId !== s.policySnapshot.policyId ||
      pt.policyVersion !== s.policySnapshot.policyVersion ||
      pt.strategy !== s.policySnapshot.strategy ||
      !arraysEqual(pt.extensionsSnapshot, s.policySnapshot.extensionsSnapshot)) {
    return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  }
  return { ok: true, session: s }
}
```

**DraftSession store 最小接口（均为内部方法，体现 commitAttemptId/CAS，不只是普通字段赋值）：**

```js
// beginCommit —— 唯一进入 committing 的入口（同步、无 await；原子）
function beginCommit(draftSessionToken, senderId) {
  const s = store.get(draftSessionToken)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (s.webContentsId !== senderId) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (Date.now() > s.expiresAt) { store.delete(draftSessionToken); return { ok: false, code: 'DRAFT_SESSION_EXPIRED' } }
  if (s.state === 'committing') return { ok: false, code: 'DRAFT_SESSION_COMMITTING' }
  if (s.state === 'revoked') return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  if (s.state === 'consumed') return { ok: false, code: 'DRAFT_SESSION_CONSUMED' }
  if (s.state === 'failed') return { ok: false, code: 'DRAFT_SESSION_FAILED' }
  const commitAttemptId = crypto.randomUUID()
  s.state = 'committing'
  s.commitAttemptId = commitAttemptId
  return { ok: true, commitAttemptId }
}

// assertCommitStillAuthorized —— 见上文（事务前同步再授权；CAS 判定 + 父 source/sender/TTL/policy 复核）

// finishCommitConsumed —— CAS：仅当前 attempt 可 committing->consumed
function finishCommitConsumed(draftSessionToken, commitAttemptId) {
  const s = store.get(draftSessionToken)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (s.state !== 'committing') return { ok: false, code: staleCode(s) }
  if (s.commitAttemptId !== commitAttemptId) return { ok: false, code: 'DRAFT_SESSION_ATTEMPT_STALE' }
  s.state = 'consumed'; s.commitAttemptId = null
  return { ok: true }
}

// finishCommitFailed —— CAS：仅当前 attempt 可 committing->failed（终态，不覆盖 revoked/consumed）
function finishCommitFailed(draftSessionToken, commitAttemptId) {
  const s = store.get(draftSessionToken)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (s.state !== 'committing') return { ok: false, code: staleCode(s) }
  if (s.commitAttemptId !== commitAttemptId) return { ok: false, code: 'DRAFT_SESSION_ATTEMPT_STALE' }
  s.state = 'failed'; s.commitAttemptId = null
  return { ok: true }
}

// revokeBySource —— 父 source 失效联动；active/committing -> revoked；终态不复活
function revokeBySource(parentSourceTokenId) {
  for (const [token, s] of store) {
    if (s.parentSourceTokenId !== parentSourceTokenId) continue
    if (s.state === 'active' || s.state === 'committing') { s.state = 'revoked'; s.commitAttemptId = null }
    // consumed/failed/revoked：保持（不复活）
  }
  sourceStore.revoke(parentSourceTokenId)
}

// revokeBySender —— sender destroyed；直接删除该 sender 全部会话（镜像 deleteSessionsByWebContentsId）
function revokeBySender(wcId) {
  for (const [token, s] of store) { if (s.webContentsId === wcId) store.delete(token) }
}

// evictExpired —— TTL；删除过期 session 与过期 source token
function evictExpired() {
  const now = Date.now()
  for (const [token, s] of store) { if (now > s.expiresAt) store.delete(token) }
  sourceStore.evictExpired()
}

// staleCode —— 内部分类（把当前 state 映射为相应错误码，不合并接口）
function staleCode(s) {
  if (s.state === 'revoked') return 'DRAFT_SESSION_REVOKED'
  if (s.state === 'consumed') return 'DRAFT_SESSION_CONSUMED'
  if (s.state === 'failed') return 'DRAFT_SESSION_FAILED'
  if (s.state === 'committing') return 'DRAFT_SESSION_COMMITTING'
  return 'DRAFT_SESSION_ATTEMPT_STALE'
}
```

规则表（每类 await 之后）：

| await 位置 | 允许做的工作 | 是否需要立即再授权 | 是否可写库 |
|---|---|---|---|
| fresh DB resolution（`resolveExistingResourcesFresh`） | 只读查询当前 DB，构建 fresh 映射 | 不必须；最后统一授权 | 否 |
| `fs.promises.realpath` / `fs.promises.stat` | 复核真实路径与 fingerprint | 不必须；最后统一授权 | 否 |
| `createStorageBinding` | 纯函数，返回 binding 内存对象 | 不必须；最后统一授权 | 否 |
| 所有异步准备**完成、开启事务之前** | —— | **必须** `assertCommitStillAuthorized` | 否（仅授权判定） |
| `assertCommitStillAuthorized` 通过后 | openDb → 事务 → finish → broadcast | 通过即视为已授权，此段**无 await** | 是（唯一授权写库段） |

要点：中间 await 不做写库，即使它们之后发现 session 已被撤销，也只是返回失败；真正“可能写库”的唯一入口是“事务前再授权通过后的同步事务段”。因此只需在事务前做一次权威再授权即可，无需在每个 await 后重复（但那会增加少量只读磨损，不作为强制要求）。

## 6. cleanup / revoke 与正在提交请求的竞态矩阵

“正在提交请求”指 `beginCommit` 已返回 `commitAttemptId` 且异步准备仍在进行（state 处于 `committing`）。矩阵列出每种撤销触发在 `committing` 期间发生时的行为：

| 触发 | session 状态变化 | commitAttemptId | 已准备的 StorageBinding | 是否创建资源/页索引/媒体组 | 是否广播成功 | 是否复活 revoked |
|---|---|---|---|---|---|---|
| Close / ESC / 遮罩 | `revokeBySender`（或 revokeBySource）→ revoked | 置 null（永久失效） | 内存丢弃，不写库 | 否 | 否 | 否 |
| Back（源选择→目标） | 级联 revoked | 置 null | 内存丢弃 | 否 | 否 | 否 |
| 重新选择源 | 旧 token 撤销 → 级联 revoked | 置 null | 内存丢弃 | 否 | 否 | 否 |
| 父 source revoke | `revokeBySource` → revoked | 置 null | 内存丢弃 | 否 | 否 | 否 |
| TTL 到期（session） | evictExpired 删除记录 | （记录不存在） | 内存丢弃 | 否 | 否 | 否 |
| TTL 到期（父 source） | `revokeBySource` → revoked | 置 null | 内存丢弃 | 否 | 否 | 否 |
| sender destroyed | `revokeBySender` 删除记录 | （记录不存在） | 内存丢弃 | 否 | 否 | 否 |
| 旧 attempt 完成晚于新状态 | 不变（已被 revoked/consumed/failed） | 不变 | 内存丢弃 | 否 | 否 | 否 |

事务执行权与状态所有权设计（明确成功事务后 CAS 理论失败的处理，不用补偿性删除资源）：

- `commitAttemptId` 是“执行权 + 状态所有权”的同一把钥匙：只有 `state==='committing'` 且 `commitAttemptId` 匹配的 attempt 才被允许运行写事务并做终态回写。
- 因为第 4/5 点设计了“事务前再授权 → 同步事务段无 await”，所以**同步事务期间不可能发生 revoke**：revoke 由 IPC/回调/定时器触发，而它们无法在无 await 的同步段内插入。因此 `finishCommitConsumed` 在事务成功后必然成功（state 仍是 committing、attemptId 仍匹配）。
- 若出现理论上的 `finishCommitConsumed` stale（只可能是协议违规/编码 bug，正常不可达），处理原则是：**不做任何补偿性删除真实资源**。因为 T2 事务已经原子地创建了资源+页索引+媒体组，数据库本身就是资源/组的唯一权威；会话只是瞬时授权 token，其状态与 DB 结果“不一致”不影响 DB 数据的有效性与一致性。此时停止广播，记录内部错误，返回失败即可；不得为了“抹平会话状态”去删真实资源。
- “不得把 revoked/deleted 状态复活”由 `finishCommitConsumed/finishCommitFailed` 的 CAS 前置（state===committing && attemptId 匹配）保证：一旦 revoked/consumed/failed/不存在，回写直接返回 stale，绝不覆盖。

---

## 7. 完整 PAGE_IMPORT_POLICY 和 CLASS_IMPORT_POLICY literal

（本报告逐项复扫真实 ResourceClass `acceptedExtensions`，全部 literal，无占位符。）

```js
// electron/services/import-policy.js（主进程唯一权威）
const PAGE_IMPORT_POLICY = Object.freeze({
  'games':         ['Game'],
  'software':      ['Software'],
  'images':        ['Image', 'Manga'],
  'single-image':  ['SingleImage'],
  'videos':        ['Video'],
  'anime-series':  ['Anime'],
  'novels':        ['Novel'],
  'websites':      ['Website'],
  'audio':         ['Audio', 'AudioFolder'],
  'other':         ['Other'],
})

const CLASS_IMPORT_POLICY = Object.freeze({
  Game: {
    policyId: 'game', strategy: 'launcher-candidates',
    extensions: Object.freeze([
      '.exe', '.swf', '.bat', '.lnk',
      '.zip', '.rar', '.7z', '.tar', '.gz', '.tar.gz', '.bz2', '.tar.bz2', '.xz', '.tar.xz',
    ]),
  },
  Software: {
    policyId: 'software', strategy: 'launcher-candidates',
    extensions: Object.freeze([
      '.exe', '.msi', '.dmg', '.app', '.apk', '.bat', '.sh',
      '.zip', '.rar', '.7z', '.tar', '.gz', '.tar.gz', '.bz2', '.tar.bz2', '.xz', '.tar.xz',
    ]),
  },
  Image: {
    policyId: 'manga', strategy: 'all-files',
    extensions: Object.freeze(['.zip', '.rar', '.7z', '.cbr', '.cbz', '.pdf', '<folder>']),
  },
  Manga: {
    policyId: 'manga', strategy: 'all-files',
    extensions: Object.freeze(['.zip', '.rar', '.7z', '.cbr', '.cbz', '.pdf', '<folder>']),
  },
  SingleImage: {
    policyId: 'singleImage', strategy: 'all-files',
    extensions: Object.freeze([
      '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.ico', '.tiff', '.tif', '.heic', '.heif',
    ]),
  },
  Video: {
    policyId: 'video', strategy: 'all-files',
    extensions: Object.freeze([
      '.mp4', '.avi', '.mkv', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.mpg', '.mpeg', '.3gp', '.ogv', '.ts', '.m2ts',
    ]),
  },
  Anime: {
    policyId: 'videoFolder', strategy: 'folders-as-resources',
    extensions: Object.freeze(['<folder>']),
  },
  Novel: {
    policyId: 'novel', strategy: 'all-files',
    extensions: Object.freeze([
      '.txt', '.text', '.md', '.markdown', '.epub', '.pdf', '.mobi', '.azw', '.azw3', '.doc', '.docx', '.rtf',
    ]),
  },
  Audio: {
    policyId: 'audio', strategy: 'all-files',
    extensions: Object.freeze([
      '.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.wma', '.opus', '.ape', '.alac', '.aiff', '.mid', '.midi',
    ]),
  },
  AudioFolder: {
    policyId: 'audioFolder', strategy: 'folders-as-resources',
    extensions: Object.freeze(['<folder>']),
  },
  Website: {
    policyId: 'website', strategy: 'all-files',
    extensions: Object.freeze(['.url', '.webloc', '.html', '.htm']),
  },
  Other: {
    policyId: 'other', strategy: 'all-files',
    extensions: Object.freeze(['*']),
  },
})
const SCAN_POLICY_VERSION = 1

function resolvePageImportPolicy(pageId, pageResourceType) {
  // 1) pageId ∈ PAGE_IMPORT_POLICY 键 → 否则 INVALID_PAGE_ID
  // 2) pageResourceType ∈ 12 个规范 class name（大小写敏感；resourceTypeValue 别名如 movie/animation/single-image/audioFolder 不接受）→ 否则 INVALID_PAGE_RESOURCE_TYPE
  // 3) pageResourceType ∈ PAGE_IMPORT_POLICY[pageId] → 否则 PAGE_RESOURCE_POLICY_MISMATCH
  // 返回 { ok:true, canonicalPageId, canonicalPageResourceType, policy:{policyId,strategy,extensions}, policyVersion }
}
```

literal 来源对照表（本报告复扫真实文件；`*`=通配、`<folder>`=文件夹标记）：

| 规范 class name | 来源文件 | acceptedExtensions 逐项（顺序保留） | 策略（按 `getScanStrategy`） |
|---|---|---|---|
| Game | `src/configs/resources/game.ts` | .exe .swf .bat .lnk .zip .rar .7z .tar .gz .tar.gz .bz2 .tar.bz2 .xz .tar.xz（14） | launcher-candidates |
| Software | `src/configs/resources/soft.ts` | .exe .msi .dmg .app .apk .bat .sh .zip .rar .7z .tar .gz .tar.gz .bz2 .tar.bz2 .xz .tar.xz（17） | launcher-candidates |
| Image | `src/configs/resources/manga.ts`（resourceClass=Manga） | .zip .rar .7z .cbr .cbz .pdf <folder>（7） | all-files |
| Manga | `src/configs/resources/manga.ts` | .zip .rar .7z .cbr .cbz .pdf <folder>（7） | all-files |
| SingleImage | `src/configs/resources/singleImage.ts` | .jpg .jpeg .png .gif .bmp .webp .svg .ico .tiff .tif .heic .heif（12） | all-files |
| Video | `src/configs/resources/video.ts` | .mp4 .avi .mkv .mov .wmv .flv .webm .m4v .mpg .mpeg .3gp .ogv .ts .m2ts（14） | all-files |
| Anime | `src/configs/resources/videoFolder.ts` | <folder>（1） | folders-as-resources |
| Novel | `src/configs/resources/novel.ts` 经 `src/constants/novelExtensions.ts` NOVEL_IMPORT_EXTENSIONS | .txt .text .md .markdown .epub .pdf .mobi .azw .azw3 .doc .docx .rtf（12） | all-files |
| Audio | `src/configs/resources/audio.ts` | .mp3 .wav .flac .aac .ogg .m4a .wma .opus .ape .alac .aiff .mid .midi（13） | all-files |
| AudioFolder | `src/configs/resources/audioFolder.ts` | <folder>（1） | folders-as-resources |
| Website | `src/configs/resources/website.ts` | .url .webloc .html .htm（4） | all-files |
| Other | `src/configs/resources/other.ts` | *（1） | all-files |

与既有主进程扩展名表面的关系（重要澄清，避免实施者混淆）：

- `CLASS_IMPORT_POLICY` 是**导入白名单 / 扫描策略**的权威镜像（用于源选择 preflight、扫描策略、policy snapshot），其 Novel 扩展名以 renderer `NOVEL_IMPORT_EXTENSIONS`（12 项，含 `.text`/`.markdown`）为准，与 `Novel.acceptedExtensions` 一致。
- `electron/services/import-scanner.js` 内的 `RESOURCE_TYPE_EXTENSIONS`（现有）只用于计算 `suggestedResourceType`（去歧义），它的 `novel` 集合（`.txt .epub .pdf .mobi .azw .azw3 .doc .docx .rtf .md`，10 项）与 `Novel.acceptedExtensions` **不相同**（缺 `.text`/`.markdown`）。二者用途不同：前者只产候选元数据建议，不决定“是否允许导入”；后者才是导入授权。本报告不把 `RESOURCE_TYPE_EXTENSIONS` 当作授权白名单；防止漂移契约针对 `CLASS_IMPORT_POLICY` ↔ renderer `acceptedExtensions`。
- 主进程**不能 import renderer TypeScript**（renderer 是 ESM TS 模块依赖 Vue/构建管线，主进程是 CommonJS .js），因此当前采用“经过契约测试锁定的受控 literal 镜像”。同时保留把 renderer 侧 `getScanStrategy` 逻辑在 main 侧复制为一致分类的约束，契约测试把两者钉死。

## 8. renderer / main 扩展策略防漂移测试

新增 `src/tests/round23-import-policy-contract.spec.ts`（后续实施阶段创建；本轮不写测试）。测试读取真实模块，不复制生产逻辑。渲染侧用 ESM import，主进程用 `createRequire`（与 `extension-contract.spec.ts` 相同模式）。

比较规则（**无损精确比较，不做任何规范化**）：

- 双方采用**原始字面值精确相等**（深等于），覆盖：数组**顺序**、大小写、前导点号、`*`、`<folder>`。理由：两侧定义的都是“小写 + 含点号 + 特殊标记”的规范列表；运行时比较（`matchesExtension`/`executeBatchImport`）虽做小写归一，但**列表定义本身应保持逐字一致**，这样任一侧顺序/大小写/点号/标记漂移都会失败。
- 若未来需要忽略顺序，必须先给出双方共同采用的**无损规范化规则**（如排序后比较），并在契约测试中显式覆盖；当前设计不采用该规则，以免弱化契约。

用例表：

| # | 用例 | 断言 |
|---|---|---|
| P-01 | 每类 extensions 与 ResourceClass.acceptedExtensions 精确一致 | 对 `PRODUCTION_RESOURCE_CLASS_MAP` 每个键，`CLASS_IMPORT_POLICY[key].extensions` 深等于 `[...descriptor.resourceClass.acceptedExtensions]`；断言扩展名小写、含点号或为 `*`/`<folder>`、无重复（复用 `assertCanonical` 思路）。 |
| P-02 | 策略与 getScanStrategy 一致 | 对每键，`CLASS_IMPORT_POLICY[key].strategy` 等于 `getScanStrategy(descriptor.resourceClass, key).strategy`，且 `extensions` 等于 `getScanStrategy(...).extensions`。 |
| P-03 | PAGE_IMPORT_POLICY 与 PRODUCTION_RESOURCE_CLASS_MAP 一致 | `PAGE_IMPORT_POLICY` 每个值都是 `PRODUCTION_RESOURCE_CLASS_MAP` 的键；`PAGE_IMPORT_POLICY` 全部值的并集恰等于 12 个键；反查 `PRODUCTION_RESOURCE_CLASS_MAP` 无遗漏。 |
| P-04 | Novel 单一来源 | `CLASS_IMPORT_POLICY.Novel.extensions` 深等于 `[...NOVEL_IMPORT_EXTENSIONS]`。 |
| P-05 | 页面/类型错配在选择器铸 token 前拒绝 | `resolvePageImportPolicy('videos','Other')`、`('audio','Video')`、`('images','SingleImage')` → `PAGE_RESOURCE_POLICY_MISMATCH`；非法 pageId/类型 → `INVALID_PAGE_ID`/`INVALID_PAGE_RESOURCE_TYPE`。 |
| P-06 | 渲染侧变更而主进程未同步即失败 | （P-01 的失败承载）只要 `src/configs/resources/*.ts` 任一 `acceptedExtensions` 变化而 `CLASS_IMPORT_POLICY` 未同步，P-01 即失败；同理 Novel 清单变化而 `CLASS_IMPORT_POLICY.Novel` 未同步，P-04 失败。 |
| P-07 | 主进程 token 策略不可切换 | 用同一 source token 传不同 `pageResourceType` → `SOURCE_POLICY_MISMATCH`（既有的 token 快照校验）。 |

---

## 9. deferred 并发撤销测试表

新增（后续实施阶段）关于 `media-group-commit-draft` 的 deferred 并发撤销测试。测试仅使用 `:memory:` 或独立临时目录（复用 `helpers/temp-dir` + `__setDbFactory`），禁止访问真实 SaveData。

受控异步边界注入点（均为主进程 handler 现有/新增注入入口）：

- `createStorageBinding` 用 `__setStorageBindingService({ createStorageBinding: ... })` 注入一个返回 deferred promise 的回调。
- fresh DB resolution 用 `repo.__setDbFactory` 或对 `resolveExistingResourcesFresh` 做 `vi.spyOn`（如 handler 经 `media-group-repository` 引用），注入 deferred。
- 撤销触发：`Close` 经 `revokeBySender`；父 source revoke 经 `sourceStore.revokeSource(parentTokenId)`；TTL 用 `vi.spyOn(Date,'now')`；sender destroyed 用 lifecycle `onWebContentsCreated` 捕获 `wc.on('destroyed', listener)` 后手动触发。
- 断言零写入：`video/singleImage/audio/other/games/...` 行数 0；对应页面表（`videos_page` 等）行数 0；`media_groups`/`media_group_members` 行数 0；`media-groups-changed` 广播 0 次；`draftSession.state` 不变为 consumed/failed（若被撤销则保持 revoked/不存在）。

| # | 用例 | 控制方法 | 断言 |
|---|---|---|---|
| T-REV-01 | StorageBinding await 中 Close | deferred binding；pending 期间调用 `revokeBySender(senderId)`（Close 路径） | `DRAFT_SESSION_REVOKED`；零资源/页索引/媒体组；零广播；状态为 revoked |
| T-REV-02 | fresh resolution await 中父 source revoke | deferred fresh resolver；pending 期间 `revokeSource(parentTokenId)` → 级联 revokeBySource | same；状态为 revoked |
| T-REV-03 | StorageBinding await 中 TTL 到期 | deferred binding；pending 期间把 `Date.now` 越过 `expiresAt` 并触发 `evictExpired` | `DRAFT_SESSION_EXPIRED`（或 NOT_FOUND，若已 evict）；零写入/广播 |
| T-REV-04 | StorageBinding await 中 sender destroyed | lifecycle 捕获 destroyed 回调；pending 期间触发 | `DRAFT_SESSION_NOT_FOUND`；零写入/广播 |
| T-REV-05 | 旧 attempt 完成晚于新状态 | attempt A 进入 committing；pending 期间 revoke（→revoked）；随后 A 的 async prep 恢复并尝试 finish/提交 | 拒绝且状态保持 revoked，不复活为 consumed/failed；零写入/广播 |
| T-REV-06 | 双击 commit | 两次并发 `commit-draft`，同一 token | 第一次 beginCommit 成功（committing=A）；第二次 beginCommit → `DRAFT_SESSION_COMMITTING`；仅一次写库、一次广播 |

---

## 10. 精确修改白名单和冻结清单

**白名单（后续 23B-02 实施）：**

| 文件 | 用途 |
|---|---|
| `electron/services/import-policy.js`（新增） | PAGE_IMPORT_POLICY + CLASS_IMPORT_POLICY + resolvePageImportPolicy |
| `electron/services/import-source-token.js`（新增） | source token 存储/校验/撤销/TTL |
| `electron/services/import-draft-session.js`（新增） | DraftSession 状态机 + commitAttemptId/CAS + 级联撤销 + TTL evict |
| `electron/ipc/dialog-handlers.js` | 加入 import-select-folder-source / import-select-file-source / import-source-release（唯一落点） |
| `electron/ipc/import-scanner-handlers.js` | import-scan-folder-source / import-build-file-candidate |
| `electron/ipc/media-group-handlers.js` | media-group-start-draft-scan-from-import-source / media-group-commit-draft + prepareDraftCompanionResources + lifecycle 清理接入（销毁回调调用 `revokeBySender`/`deleteTokensByWebContentsId`） |
| `electron/database/media-group-repository.js` | resolveExistingResourcesFresh + commitPreparedDraftImportAndGroupsTx（内部复用 applyPreparedImportTx，不改为其对外行为） |
| `electron/services/group-candidate-scanner.js` | 仅导出 `normalizePathForComparison`/`isPathInsideRoot`（已导出；必要时只读导出成员投影，不改行为） |
| `electron/services/storage-binding-service.js` | 仅调用复用 `createStorageBinding`，不修改 |
| `electron/preload.js` | 7 个新 preload 方法 |
| `src/global.d.ts` | API 类型 |
| `src/types/batch-import.ts` | SourceCapability/GroupDraft/GroupCommitResult/CandidateConflict |
| `src/services/BatchImportService.ts` | classifyImportCandidate + preflightImportConflicts（executeBatchImport 写入语义不变） |
| `src/composables/useBatchImportCoordinator.ts` | phase/lease/source/groupDraft/chooseSource/retryScan/back/confirm |
| `src/components/BatchImportDialog.vue` + `src/components/batch-import/*.vue` + `batch-import-overlay.scss` | 源选择/告警/冲突/分组草案/摘要 |
| 测试 | `round23-import-policy-contract.spec.ts`、`round23-commit-revocation-gate.spec.ts`（新增） |

**明确不修改**：`electron/main.js`（不新增 require/register）、不新增 `import-source-handlers.js`、`src/App.vue`、`GenericResourceView.vue` 架构及四处入口、既有 `media-group-confirm-candidates` 对外行为、既有 `applyPreparedImportTx`（只复用不改其对外行为）、`executeBatchImport` 写入/回滚语义、既有数据库迁移、主题/首页/分类/详情/推荐、桌宠冻结区、`src/fun-ui`、`package.json`/lockfile/`tsconfig`。

---

## 11. 实施顺序

1. 主进程策略：新增 `import-policy.js`（§7 literal 完整落地）。
2. 能力层：新增 `import-source-token.js`、`import-draft-session.js`（§2/§3/§5 接口与 CAS）。
3. 源选择 handler：扩展 `dialog-handlers.js`（pageId/pageResourceType 配对校验在铸 token 前）。
4. 扫描/候选 handler：扩展 `import-scanner-handlers.js`。
5. 分组 handler：扩展 `media-group-handlers.js`（draft scan + commit + prepare + lifecycle 撤销接入）。
6. repository：新增 `resolveExistingResourcesFresh` + `commitPreparedDraftImportAndGroupsTx`。
7. preload + `global.d.ts` + `types/batch-import.ts`。
8. service：`classifyImportCandidate` + `preflightImportConflicts`。
9. coordinator：lease/source/groupDraft + chooseSource/retryScan/back/confirm。
10. 组件 + scss。
11. 测试：`round23-import-policy-contract.spec.ts`（§8）+ `round23-commit-revocation-gate.spec.ts`（§9）+ 既有 §14 27 项补全。
12. 文档同步（本报告 + MASTER-PLAN + CURRENT-STATE）。

---

## 12. 安全基线

- 本轮为只读设计修订，未运行 tsc/测试/Build/Electron；未访问真实 SaveData；未安装依赖；未 commit/push/publish/PR/改 remote；未 reset/checkout/restore/clean/stash。
- HEAD `013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db` SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC mtime `2026-08-23T08:43:58.4133014Z`（前后一致）。
- `green-resources-manager/Backups` 670 files / 65863680 bytes。
- `pet-data.json` 不存在。
- 用户确认删除的 `disguise/`、`disguise - 副本/` 与两张 README 图片保持原样，不恢复/覆盖/归因到本轮。
- 此前未通过的 23B-02 生产/测试改动（`BatchImportDialog.vue`、`batch-import-overlay.scss`、`batch-import/`、`round23-batch-import-scan-conflict-grouping.spec.ts`）、`src/fun-ui` 既有脏子模块、桌宠冻结区均原样保留。

## 13. 文档同步与待验收

- 本报告为**候选契约**，等待 Codex 独立验收；**不自行宣称通过**。
- `MASTER-PLAN.md`：仅登记“待 Codex 验收的候选契约（第五轮）”，不提前称权威设计；保留 23B-02 未通过、禁止实施/进入 23B-03 的状态。
- `CURRENT-STATE.md`：状态更新为“ACCEPT-096 两项阻断已出收敛修订（只读），等待 Codex 独立验收；23B-02 仍未通过，禁止实施和进入 23B-03”。
- 等待 Codex 独立验收。若验收通过，下一唯一任务为按 §10/§11 实施 23B-02；若再发现新阻断，只修阻断项，不重新发散已收敛架构。
