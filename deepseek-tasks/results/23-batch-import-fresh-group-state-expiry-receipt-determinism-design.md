# 第23阶段｜批量导入新鲜分组状态与过期回执确定性修订

- 日期：2026-08-24
- 编号：23B-02 返工设计（第七轮·只读定稿，不实施代码）
- 性质：针对 ACCEPT-098 唯一不通过项（两项 P1 + 一项测试文字问题）的**收敛修订**；所有已经验收认可的方向保持不变，只关闭这三项，不再次扩写完整批量导入架构、扩展名清单、CAS、UI 或页面策略。本报告仍为**候选契约**，不是已批准权威设计。
- 验收前 HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- 上游结论：ACCEPT-097→ACCEPT-098 连续不通过。ACCEPT-098 已确认可保留：三种撤销作用域（`revokeDraftSession`/`revokeBySource`/`deleteBySender`）、expired tombstone、成功/失败 CAS 回执、纯形状校验与权威 session 校验顺序、事务前再授权、无 await 同步事务段。
- 交付范围：仅新增本报告，并同步 `deepseek-tasks/MASTER-PLAN.md` 与 `deepseek-tasks/CURRENT-STATE.md`。**未修改任何生产代码、测试代码、样式、locales、Electron/IPC、数据库、package.json/lockfile/tsconfig、视觉资产。**
- 禁止项复核：本轮不实施 23B-02，不进入 23B-03；不改 `App.vue`、GenericResourceView 架构、既有 `executeBatchImport`/`media-group-confirm-candidates`/`applyPreparedImportTx` 对外行为、数据库迁移、主题/首页/分类/详情/推荐、桌宠、`src/fun-ui`；不修改三套 D 主题视觉基准。

---

## 1. ACCEPT-098 两项 P1 与文字问题关闭矩阵

| 问题 | 本报告关闭方式 | 落点 |
|---|---|---|
| P1：权威 session 校验重新信任扫描时 `alreadyGrouped`，破坏 fresh resolution | 从 `validateConfirmAgainstSession` 删除 `if (intM.alreadyGrouped) ...` 门禁；角色兼容改用候选的 `detectedResourceType`（不读旧 `existingReference`）；明确 `internalGroups` 内的 `alreadyGrouped`/`existingReference`/`alreadyImported` 只是扫描显示快照，不能决定提交阶段资源是否存在、当前引用或当前是否已分组；提交资格、当前引用、当前分组状态统一由 `resolveExistingResourcesFresh` 与事务内权威复核决定。 | §2/§3/§4 |
| P1：容量上限允许提前淘汰 tombstone，破坏 TTL 唯一错误码 | 改写容量策略：**只允许 GC 删除 now > tombstoneUntil 的终态记录**；revoked/expired/consumed/failed tombstone 在保留期内绝不因容量压力被删除；清理完已过保留期记录后若 store 仍达上限，**拒绝创建**新 session/source，返回稳定错误码 `DRAFT_SESSION_CAPACITY_EXCEEDED`/`SOURCE_TOKEN_CAPACITY_EXCEEDED`，不删除任何现存记录；renderer 映射为“当前导入会话过多，请关闭其他导入流程后重试”；source token 已建而 session 建失败时保留 source token 到正常 TTL；给出容量计数口径与“创建+容量检查同一同步段”。 | §5/§6/§7 |
| P2：测试表存在损坏文字（T-02 的 损坏字符） | 修正 T-02 唯一预期为明确的“A → revoked；B 仍为 active 并可继续使用”；全报告去除制表符损坏、乱码与“或 NOT_FOUND”等不确定文字。 | §8 |

已通过内容（本报告**不重新改写**，直接继承）：PAGE_IMPORT_POLICY 与完整 CLASS_IMPORT_POLICY literal；renderer/main 扩展策略防漂移测试；source policy snapshot；commitAttemptId/CAS；事务前 assertCommitStillAuthorized；无 await 的同步 better-sqlite3 事务段；revokeDraftSession/revokeBySource/deleteBySender 三种撤销作用域；expired tombstone；成功和失败 CAS 回执检查；validateConfirmInputShape 与 validateConfirmAgainstSession 的同步顺序；T2 跨类型 companion；fresh DB resolution；T2 失败终态；唯一 dialog-handlers.js 来源选择落点；不补偿删除已提交资源；现有 UI、视觉资产和冻结范围。

> 重要：本报告**不重新编写**扩展名清单（沿用已锁定 literal）、跨类型 companion 架构、CAS 状态机或页面 UI；这些以第五轮/第六轮报告及对应 ACCEPT 验收为准。

---

## 2. 最终 validateConfirmAgainstSession 伪代码（无扫描快照分组门禁）

```js
// 权威 session 校验（必须有 session 参数）。
// 只验证：候选归属、选择唯一性、角色字面量、detected canonical identity 兼容、组规模、main 数量。
// 禁止：使用 intM.alreadyGrouped / intM.existingReference / intM.alreadyImported 决定当前数据库状态。
// 提交资格、当前引用、当前分组状态由 resolveExistingResourcesFresh 与事务内权威复核决定。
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
      // 角色字面量白名单
      if (!repo.VALID_ROLES.has(m.role)) { failures.push({ candidateId: m.candidateId, code: 'INVALID_ROLE' }); continue }
      // role 与候选的 detected canonical identity 兼容（只用 detectedResourceType，不用旧 existingReference）
      const compat = repo.ROLE_IDENTITY_COMPAT[m.role]
      if (!compat || !compat.has(intM.detectedResourceType)) { failures.push({ candidateId: m.candidateId, code: 'ROLE_TYPE_INCOMPATIBLE' }); continue }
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

要点：

- 相对第六轮，**删除**了 `if (intM.alreadyGrouped) { failures.push({... 'RESOURCE_ALREADY_GROUPED'}); continue }`。
- 相对第六轮，角色兼容的 `authRT` 由 `intM.existingReference ? intM.existingReference.resourceType : intM.detectedResourceType` 改为**只用 `intM.detectedResourceType`**：`existingReference` 是扫描时快照，提交阶段不得据此判定身份；提交阶段身份以 fresh resolution 结果与事务内复核为准。
- 组内/跨组唯一性：组内唯一在 `validateConfirmAgainstSession` 内用 `seenInGroup` 校验；跨组唯一在 `validateConfirmInputShape`（纯输入形状）中用 `cidAcross` 校验。两者都属于纯候选选择约束，与数据库当前状态无关。
- renderer 禁止字段（绝对路径/tableName/resourceType/resourceId/StorageBinding/existingReference）由 `rejectForbidden(input)` 在 shape 校验后（同步 2 之后）承担；此处不再重复校验。

---

## 3. fresh resolution 对旧快照的覆盖表

`internalGroups`（扫描快照）中的 `alreadyGrouped`/`existingReference`/`alreadyImported` 只用于扫描阶段的提示；提交阶段的数据库事实（资源是否存在、当前权威引用、当前是否已分组）一律以 `resolveExistingResourcesFresh`（提交前只读）与 `commitPreparedDraftImportAndGroupsTx`（事务内权威复核）为准。

| 扫描时快照（intM） | fresh matches | fresh currentlyGrouped | 提交阶段决定 |
|---|---|---|---|
| alreadyGrouped=true | 任何 | false | **允许提交**（方向 A：扫描后已取消分组 → fresh 读到当前未分组，使用当前引用成功建组） |
| alreadyGrouped=false | 任何 | true | **拒绝** `RESOURCE_ALREADY_GROUPED`（方向 B：扫描后被其他流程分组 → fresh 或事务复核读到已分组，整笔失败，零建组/零广播） |
| existingReference=（旧 type,id） | 0 | false | **不沿用旧引用**；按当前 companion/main 规则处理（方向 C：旧 DB 行已删 → fresh matches=0 → companion 创建 / main 则不满足 main 而组失败） |
| existingReference=（旧 type,id） | 1 | false | **使用 fresh 的权威引用**（覆盖旧 existingReference 指向） |
| existingReference=（旧 type,id） | >1 | false | **拒绝** `AMBIGUOUS_RESOURCE_PATH` |
| existingReference=null | 0 | false | 按当前 companion/main 规则处理（方向 C 反向） |
| existingReference=null | 1 | false | **复用当前资源**，不重复创建（方向 D：扫描后 DB 新增同路径资源 → fresh matches=1 → 复用） |
| existingReference=null | >1 | false | **拒绝** `AMBIGUOUS_RESOURCE_PATH` |
| （任意） | 任意 | true | **拒绝** `RESOURCE_ALREADY_GROUPED` |

**主视频 vs 同伴类型（matches 的后续处理）**：

| 类型 | matches=0 | matches=1 | matches>1 |
|---|---|---|---|
| main（video） | 组失败 `MAIN_COUNT_INVALID`（主资源未导入） | 引用当前权威 video | `AMBIGUOUS_RESOURCE_PATH` |
| companion（singleImage/audio/other） | 按既定 Branch A 创建（新资源+StorageBinding） | 引用当前权威 resourceType/resourceId/tableName（不重复创建） | `AMBIGUOUS_RESOURCE_PATH` |

**事务内权威复核（commitPreparedDraftImportAndGroupsTx）**：在同一提交事务内再次确认（a）资源行仍存在；（b）当前仍未加入其他媒体组；（c）当前路径与规范身份仍匹配；若发生竞态（TOCTOU），**整笔 T2 回滚**（新建 companion 与媒体组全部回滚；T1 已完成资源不回滚）。

---

## 4. 当前分组状态的双向变化测试（证明旧快照不参与当前数据库结论）

| # | 场景 | 旧快照 | fresh/tx 当前事实 | 预期 | 证明点 |
|---|---|---|---|---|---|
| A | 扫描时 alreadyGrouped=true，提交前已取消分组 | alreadyGrouped=true | matches=1 / currentlyGrouped=false | `validateConfirmAgainstSession` **不**提前拒绝；走 fresh 分支，使用当前权威资源引用成功建组 | 旧 alreadyGrouped 不作为提交门禁 |
| B | 扫描时 alreadyGrouped=false，提交前被其他流程分组 | alreadyGrouped=false | currentlyGrouped=true | `RESOURCE_ALREADY_GROUPED`；零 companion 创建、零新媒体组、零广播 | 当前分组状态由 fresh/tx 复核判定 |
| C | old existingReference 指向的资源 DB 行已删除 | existingReference=（旧 type,id） | matches=0 | **不**用旧 existingReference；按当前 companion/main 规则（companion 创建 / main 组失败） | 旧引用不决定当前身份 |
| D | 无 existingReference，提交前 DB 新增同路径资源 | existingReference=null | matches=1 | 复用当前资源；**不**重复创建 | 当前引用由 fresh 判定 |

> 测试断言必须明确：测试中旧 `alreadyGrouped`/`existingReference` 的值不代表当前数据库结论；所有“当前”判断都由提交时刻的 fresh resolution 与事务内复核给出。

---

## 5. 不提前删除 tombstone 的容量算法伪代码

总原则：**GC/容量控制只能删除 now > tombstoneUntil 的终态记录**；revoked/expired/consumed/failed tombstone 在保留期内绝不因容量压力被删除；若清理完已过保留期记录后 store 仍达上限，则**拒绝创建**新对象并返回稳定容量错误码，不删除任何现存记录。

```js
// electron/services/import-draft-session.js
const DRAFT_SESSION_TTL_MS = 15 * 60 * 1000    // session 活跃期
const SESSION_GC_TTL_MS    = 10 * 60 * 1000    // 终态 tombstone 保留期
const MAX_SESSIONS         = 40                // 容量上限（计数口径见下）

function isTerminal(state) {
  return state === 'consumed' || state === 'failed' || state === 'revoked' || state === 'expired'
}

// GC：只做两件事 —— (1) 把已超时的 active/committing 迁移为 expired tombstone；(2) 删除已过保留期的终态记录。
function evictExpired() {
  const now = Date.now()
  for (const [token, s] of store) {
    if ((s.state === 'active' || s.state === 'committing') && now > s.expiresAt) expireSession(s)
  }
  for (const [token, s] of store) {
    if (isTerminal(s.state) && s.tombstoneUntil && now > s.tombstoneUntil) store.delete(token)
  }
  sourceStore.evictExpired()   // source store 同规则（详见 §6）
}

// 容量计数：active、committing 与所有“未过保留期的终态 tombstone”都计数。
// 在 createDraftSession 里先 evictExpired()，故此处 store.size 即该口径。
function countSessions() {
  return store.size
}

// 创建 + 容量检查必须在同一同步段内完成（无 await），保证不会出现“检查通过又被别的创建塞满”。
function createDraftSession(owner, parentSourceTokenId, pageId, pageResourceType, policySnapshot, rootRealPath, internalGroups) {
  evictExpired()                                          // 先 GC（只删已过保留期记录）
  if (countSessions() >= MAX_SESSIONS) {
    return { ok: false, code: 'DRAFT_SESSION_CAPACITY_EXCEEDED' }   // 不删除任何现存记录
  }
  const token = crypto.randomUUID()
  store.set(token, {
    draftSessionToken: token, webContentsId: owner.webContentsId,
    parentSourceTokenId, canonicalPageId: pageId, canonicalPageResourceType: pageResourceType,
    policySnapshot, rootRealPath, internalGroups,
    createdAt: Date.now(), expiresAt: Date.now() + DRAFT_SESSION_TTL_MS,
    state: 'active', commitAttemptId: null,
    revision: 0, terminalReason: null, tombstoneUntil: null,
    sourceOpId: crypto.randomUUID(),
  })
  return { ok: true, draftSessionToken: token }
}
```

要点：

- **删除**了第六轮“超过 MAX_SESSIONS 时提前淘汰最早的终态 tombstone（并承认会返回 NOT_FOUND）”的 `enforceSessionCountCap` 策略；容量压力不再改变任何既有会话的公开生命周期错误码。
- `evictExpired` 只删除 `now > tombstoneUntil` 的终态记录；对 active/committing 只做“超时 → expired tombstone”迁移，绝不删除。
- 创建（`createDraftSession`）与容量检查在无 await 的同步段内串行，因此并发创建不会突破上限。
- 计数口径：active + committing + 所有未过保留期 tombstone（GC 后 `store.size`）。

source token store 同规则：

```js
// electron/services/import-source-token.js
const SOURCE_TOKEN_TTL_MS  = 10 * 60 * 1000
const SOURCE_GC_TTL_MS     = 10 * 60 * 1000
const MAX_SOURCE_TOKENS    = 40

function evictExpired() {
  const now = Date.now()
  for (const [id, t] of store) {
    // 已 revoked/expired 且过保留期 → 删除；否则保留
    if (t.revoked && t.tombstoneUntil && now > t.tombstoneUntil) store.delete(id)
    else if (!t.revoked && now > t.expiresAt) { expireSource(id) /* 置 revoked+reason='expired'，设 tombstoneUntil */ }
  }
}

function createSourceToken(webContentsId, kind, canonicalPageId, canonicalPageResourceType, policySnapshot, realPath, name, extension) {
  evictExpired()
  if (store.size >= MAX_SOURCE_TOKENS) {
    return { ok: false, code: 'SOURCE_TOKEN_CAPACITY_EXCEEDED' }   // 不删除任何现存 token
  }
  const id = crypto.randomUUID()
  store.set(id, { tokenId: id, webContentsId, kind, canonicalPageId, canonicalPageResourceType,
    policySnapshot, realPath, name, extension,
    createdAt: Date.now(), expiresAt: Date.now() + SOURCE_TOKEN_TTL_MS,
    revoked: false, revokeReason: null, tombstoneUntil: null })
  return { ok: true, sourceToken: id }
}
```

**source token 已建而 DraftSession 因容量失败**：source token **保留到正常 TTL**（active 期或带原因 tombstone 保留期），不进行隐式清理；renderer 可关闭其他导入流程后重试，无需重新选择源。仅当该 source 的 owner sender destroyed（`deleteBySender`）或 GC 到保留期结束才清理。

---

## 6. DraftSession / source token 容量错误码

| 错误码 | 唯一触发 | renderer 可见映射 | 安全说明 |
|---|---|---|---|
| `DRAFT_SESSION_CAPACITY_EXCEEDED` | 某个 sender 尝试创建新的 DraftSession 时 store 已达 MAX_SESSIONS（active+committing+未过保留期 tombstone），且 GC 不足以释放空间 | “当前导入会话过多，请关闭其他导入流程后重试” | 不删除任何现存记录；不泄露 store 内容/数量；不改变既有会话或 pending commit 的错误码 |
| `SOURCE_TOKEN_CAPACITY_EXCEEDED` | 某个 sender 尝试铸造新的 source token 时 store 已达 MAX_SOURCE_TOKENS，且 GC 不足以释放空间 | “当前打开的导入流程过多，请关闭其他导入流程后重试” | 不删除任何现存 token；不泄露卷/路径/数量；既有 source 与子 draft 不受影响 |

两码都必须是**稳定、可重复断言**的错误码；容量压力不得让既有会话返回 NOT_FOUND（只有 deleteBySender 或保留期结束后 GC 才产生 NOT_FOUND）。

---

## 7. 容量压力与 TTL 并发测试

| # | 场景 | 构造 | **唯一预期** |
|---|---|---|---|
| CAP-A | 40 个记录（39 个未过保留期 tombstone + 1 个 committing session） | 预填 39 个终态 tombstone（tombstoneUntil 在未来）与 1 个 committing session；再调用 `createDraftSession` | 第 41 个返回 `DRAFT_SESSION_CAPACITY_EXCEEDED`；原 40 个记录全部保持；committing session 继续完成或按 TTL 迁移为 expired |
| CAP-B | 上述 committing session 在 await 期间过期（store 仍满） | 让 committing session 越过 `expiresAt` 后恢复 pending handler | 记录迁移为 expired tombstone（不进 NOT_FOUND）；pending handler **唯一**返回 `DRAFT_SESSION_EXPIRED`；不接受 NOT_FOUND |
| CAP-C | tombstoneUntil 到期后运行 GC | 把某终态 tombstone 的 `tombstoneUntil` 置于过去，调 `evictExpired` | 仅删除该到期记录；之后 `createDraftSession` 可成功（store 降至上限以下） |
| CAP-D | source store 满 | 预填 40 个未过保留期 source token；再调 `createSourceToken` | 返回 `SOURCE_TOKEN_CAPACITY_EXCEEDED`；既有 source 与子 draft 不受影响 |
| CAP-E | 容量压力下普通 Close | store 满，当前 draft 为 committing；`revokeDraftSession(token, senderId)` | 当前 draft 进入 revoked tombstone 并保留（store 仍满）；后续提交仍返回 `DRAFT_SESSION_REVOKED` |

补充断言（跨测试通用）：所有容量测试仅使用 `:memory:` 或独立临时目录；不访问真实 SaveData；容量错误不改变既有会话/pending commit 的错误码；不提前删除任何未过保留期的 tombstone。

---

## 8. 修正后的完整测试表

**8.1 会话撤销/回执门禁（继承第六轮 T-01``T-10；修正 T-02 损坏文字；去除“或 NOT_FOUND”）**：

| # | 用例 | 精确调用与条件 | **唯一预期** |
|---|---|---|---|
| T-01 | StorageBinding await 中 Close | deferred binding；pending 期间 `revokeDraftSession(token, senderId)` | handler 返回 `DRAFT_SESSION_REVOKED`；当前 draft 保留状态 revoked；零资源/页索引/媒体组/广播 |
| T-02 | 同 sender 两个 draft（A/B） | 关闭 A：`revokeDraftSession(A, senderId)` | A → revoked；B 仍为 active 并可继续使用（对 B 的 `beginCommit` 成功） |
| T-03 | fresh resolution await 中父 source revoke | deferred fresh resolver；pending 期间 `sourceStore.revokeSource(parentToken)` + `revokeBySource(parentToken)` | 子 draft 返回 `DRAFT_SESSION_REVOKED`；零写入/广播 |
| T-04 | StorageBinding await 中 session TTL 到期 | deferred binding；pending 期间把 `Date.now` 越过 `expiresAt` 并调 `evictExpired()` | **唯一** `DRAFT_SESSION_EXPIRED`（不接受 NOT_FOUND）；零写入/广播 |
| T-05 | 父 source TTL 到期 | 把 `Date.now` 越过父 source `expiresAt`，调 `sourceStore.expireSource` + `expireBySource` | 子 draft **唯一** `DRAFT_SESSION_EXPIRED`；零写入/广播 |
| T-06 | sender destroyed | lifecycle 捕获 destroyed 回调；pending 期间触发 `deleteBySender(senderId)` | `DRAFT_SESSION_NOT_FOUND`；零写入/广播 |
| T-07 | 成功事务后模拟 `finishCommitConsumed` 返回 stale | 事务已提交；mock `finishCommitConsumed` `` {ok:false, code:ATTEMPT_STALE} | 数据库保持已提交；**零成功广播**；返回 `{ok:false, code:'DATABASE_ERROR'}`；**不执行补偿删除** |
| T-08 | await 中 revoke 后准备本身也失败 | deferred binding 在 resolve 前 revoke；随后 `prepareDraftCompanionResources` 返回 `{ok:false, code:STORAGE_ENUMERATION_FAILED}` | `finishCommitFailed` 返回 `REVOKED`；handler **最终返回 `DRAFT_SESSION_REVOKED`**，而非 `STORAGE_ENUMERATION_FAILED` |
| T-09 | 输入形状合法但 candidateId 不属于 session | `confirmed` 形状合法但含不在 `internalGroups` 的 `candidateId` | 在 `beginCommit` 前被 `validateConfirmAgainstSession` 拒绝（`CANDIDATE_VALIDATION_FAILED`）；session 保持 `active`；零异步调用、零写库 |
| T-10 | 双击提交 | 两次并发 `commit-draft`，同一 token | 第一次 `beginCommit` 成功（committing=A）；第二次 → `DRAFT_SESSION_COMMITTING`；仅一次事务、一次广播 |

**8.2 新鲜分组状态双向测试（见 §4，D-A~D-D）**：

- D-A：扫描 alreadyGrouped=true，提交前已取消分组 → fresh currentlyGrouped=false → 不提前拒绝，用当前引用成功建组。
- D-B：扫描 alreadyGrouped=false，提交前被分组 → `RESOURCE_ALREADY_GROUPED`，零新建/零广播。
- D-C：旧 existingReference 指向的 DB 行已删除 → 不用旧引用，fresh matches=0 按当前规则处理。
- D-D：无 existingReference，提交前 DB 新增同路径资源 → fresh matches=1 复用，不重复创建。

**8.3 容量与 TTL 并发测试（见 §7，CAP-A~CAP-E）**：

- CAP-A：满容量（39 tombstone + 1 committing）创建第 41 个 → `DRAFT_SESSION_CAPACITY_EXCEEDED`，原 40 记录保留。
- CAP-B：满容量下 committing 在 await 期间过期 → 迁移 expired tombstone，pending handler 唯一 `DRAFT_SESSION_EXPIRED`。
- CAP-C：tombstoneUntil 到期后 GC 只删到期记录，之后可成功创建。
- CAP-D：source store 满 → `SOURCE_TOKEN_CAPACITY_EXCEEDED`，既有 source/子 draft 不受影响。
- CAP-E：容量压力下普通 Close → revoked tombstone 保留，后续提交仍 `DRAFT_SESSION_REVOKED`。

**一致性声明**：以上测试的**唯一预期**与本报告 §2/§3/§4/§5/§6/§7 及第六轮保留内容逐行一致；全报告不保留制表符损坏、乱码，或“EXPIRED 或 NOT_FOUND”等不确定/损坏文字。

---

## 9. 精确白名单和冻结清单

**白名单（后续 23B-02 实施；继承第六轮，仅重申新鲜分组与容量相关入口）：**

| 文件 | 用途 |
|---|---|
| `electron/services/import-policy.js`（新增） | PAGE_IMPORT_POLICY + CLASS_IMPORT_POLICY + resolvePageImportPolicy（沿用已锁定 literal） |
| `electron/services/import-source-token.js`（新增） | `createSourceToken`/`evictExpired`/`expireSource`/`revokeSource`/`deleteBySender` + 容量拒绝 `SOURCE_TOKEN_CAPACITY_EXCEEDED` |
| `electron/services/import-draft-session.js`（新增） | `createDraftSession`（含容量拒绝 `DRAFT_SESSION_CAPACITY_EXCEEDED`）+ `evictExpired`（只删过保留期）+ 全部会话/CAS/撤销接口 |
| `electron/ipc/dialog-handlers.js` | import-select-folder-source / import-select-file-source / import-source-release（唯一落点） |
| `electron/ipc/import-scanner-handlers.js` | import-scan-folder-source / import-build-file-candidate |
| `electron/ipc/media-group-handlers.js` | media-group-start-draft-scan-from-import-source / media-group-commit-draft + `validateConfirmInputShape` + `validateConfirmAgainstSession`（无快照门禁）+ lifecycle 接线 |
| `electron/database/media-group-repository.js` | `resolveExistingResourcesFresh`（fresh 权威判定）+ `commitPreparedDraftImportAndGroupsTx`（事务内 TOCTOU 复核，复用 `applyPreparedImportTx`） |
| `electron/services/group-candidate-scanner.js` | 仅导出 `normalizePathForComparison`/`isPathInsideRoot` 及必要的只读成员投影（不改行为） |
| `electron/services/storage-binding-service.js` | 仅调用复用 `createStorageBinding` |
| `electron/preload.js` / `src/global.d.ts` / `src/types/batch-import.ts` | 新 IPC 与类型（含 FreshResolutionResult/CapacityError/revision/terminalReason） |
| `src/services/BatchImportService.ts` / `src/composables/useBatchImportCoordinator.ts` / `src/components/batch-import/*.vue` / `batch-import-overlay.scss` | classifyImportCandidate/preflight（写入语义不变）+ coordinator（Close/ESC→revokeDraftSession；Back/reselect/release→revokeBySource）+ 界面（容量错误映射渲染） |
| 测试 | `round23-import-policy-contract.spec.ts` + `round23-commit-revocation-gate.spec.ts`（含 T-01``T-10、D-A``D-D、CAP-A``CAP-E） |

**明确不修改**：`electron/main.js`、不新增 `import-source-handlers.js`、`src/App.vue`、`GenericResourceView.vue` 架构及四处入口、既有 `media-group-confirm-candidates` 对外行为、既有 `applyPreparedImportTx`（只复用不改）、`executeBatchImport` 写入/回滚语义、既有数据库迁移、主题/首页/分类中心/详情/推荐、桌宠冻结区、`src/fun-ui`、`package.json`/lockfile/`tsconfig`，以及三套 D 主题视觉基准（d-categories/d-resource-library/d-batch-import 的 target-v1 图与文字规格，只读）。

**不重写内容**：本报告不重新编写扩展名清单、跨类型 companion 架构、CAS 状态机或 UI；这些以第五轮/第六轮报告为准。

---

## 10. 安全基线

- 本轮为只读设计定稿，未运行 tsc/测试/Build/Electron；未访问真实 SaveData；未安装依赖；未 commit/push/publish/PR/改 remote；未 reset/checkout/restore/clean/stash。
- HEAD `013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db` SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC mtime `2026-08-23T08:43:58.4133014Z`（前后一致）。
- `green-resources-manager/Backups` 670 files / 65863680 bytes；`pet-data.json` 不存在。
- 用户确认删除的 `disguise/`、`disguise - 副本/` 与两张 README 图片保持原样；三套 D 主题视觉基准保持原样；此前未通过的 23B-02 生产/测试改动、`src/fun-ui` 脏子模块、桌宠冻结区均原样保留。

---

## 11. 文档同步与待验收

- 本报告为**候选契约**，等待 Codex 独立验收；**不自行宣称通过**。
- `MASTER-PLAN.md`：仅登记“待 Codex 验收的候选契约（第七轮）”，不提前称权威设计；保留 23B-02 未通过、禁止实施/进入 23B-03 的状态。
- `CURRENT-STATE.md`：状态更新为“ACCEPT-098 两项 P1 与测试文字问题已出收敛修订（只读，第七轮），等待 Codex 独立验收；23B-02 仍未通过，禁止实施和进入 23B-03”。
- 等待 Codex 独立验收。若验收通过，下一唯一任务为按第六轮 §10/§11（结合本报告 §9 细化）实施 23B-02；若再发现新阻断，只修阻断项，不重新发散已收敛架构。
