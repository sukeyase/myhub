# 第23阶段｜批量导入分组确认链与会话终态修复（ACCEPT-100 返工）报告

- 日期：2026-08-24
- 阶段编号：23B-02（ACCEPT-100 返工）
- 语义化标题：第23阶段｜批量导入分组确认链与会话终态修复
- 前置：ACCEPT-100 不通过（4 个 P1 + 测试/范围问题）。本轮只关闭以上阻断；未重新设计已由 ACCEPT-099 批准的主进程架构；未进入批量导入元数据、公共 Tag、最终确认页、结果摘要重做。
- 结论状态：已实施，等待 Codex 独立验收；不自行宣称通过。

---

## 1. ACCEPT-100 每个阻断的根因与代码落点

### P1-1：用户分组开关仍走旧写入链（root cause）
旧 `src/components/batch-import/BatchImportGroupingStep.vue` 调用 `mediaGroupSelectScanRoot` → `mediaGroupStartScan` → `mediaGroupConfirmCandidates`，引入了与受信 source token/DraftSession 无关的第二条写入链；同时 `useBatchImportCoordinator.ts` 的 `buildDraftConfirm(state.groupDraft)` 用建议角色自动提交，不读取用户 `recognizeAndGroup`/选择/角色覆盖。
修复落点：
- `BatchImportGroupingStep.vue` 重写：只读 `coordinator.state.groupDraft.groups`（受信草稿），不再调用任何旧媒体组 IPC；开关 ON 时通过 `useBatchImportCoordinator().setGroupingEnabled/setDraftConfirm` 回传用户的选择与角色覆盖。
- `useBatchImportCoordinator.ts`：删除 `buildDraftConfirm`；新增 `groupingEnabled`/`draftConfirm`/`groupingError` 状态与 `setGroupingEnabled`/`setDraftConfirm`；`confirm` 的 T2 只在 `groupingEnabled && draftSessionToken && draftConfirm.length>0` 时用 `draftConfirm` 提交；分组关闭零 T2。

### P1-2：Close 与 source TTL 生产接线不符（root cause）
- `close()` 只调 `importSourceRelease`（= revokeSource + revokeBySource），未做“仅撤销当前 draft”。
- `expireBySource` 无生产调用；`assertCommitStillAuthorized` 在父 source TTL 后返回 `DRAFT_SESSION_REVOKED` 而非 `DRAFT_SESSION_EXPIRED`，且未迁移子 draft。
修复落点：
- 新增主进程 IPC `media-group-revoke-draft`（`electron/ipc/media-group-handlers.js`，sender 约束，只撤销当前 draft）。
- `electron/preload.js`、`public/preload.js`、`src/global.d.ts` 增加 `mediaGroupRevokeDraft`；preload-contract/media-group-ipc 测试随通道数同步（15→18 / 16→19；17→18）。
- `useBatchImportCoordinator.ts` `close()` 改为只调 `mediaGroupRevokeDraft`（若存在 groupDraft）；新增 `releaseSource()` 走 `importSourceRelease`（source 级联），供 Back/reselect/release。
- `import-source-token.js` 新增 `setOnSourceExpire` 回调；`media-group-handlers.js` `registerMediaGroupIpcHandlers` 中 `wireSourceExpireToDraft()` 注册 `expireBySource`，实现父 source 过期→子 draft 级联。

### P1-3：beginCommit 后同步文件复核失败没有 CAS 收尾（root cause）
`media-group-handlers.js` 事务前同步 `realpathSync/statSync/fingerprint/isPathInsideRoot` 失败分支直接 `return fail(...)`，使 session 永久 `committing`。
修复落点：抽出 `syncRecheckFiles(preparedVerif, sessionRootRealPath)` 纯函数；handler 中 `!recheck.ok` 时统一 `finishCommitFailed` 并检查 CAS 回执（`failed.ok` → 返回原业务码；否则返回权威 lifecycle 码）。

### P1-4：DraftSession 容量错误在 renderer 被吞（root cause）
`startGroupDraftScan()` 对全部失败返回 `null`，`DRAFT_SESSION_CAPACITY_EXCEEDED` 未进入可见错误状态。
修复落点：`startGroupDraftScan` 返回结构化 `GroupDraftScanResult`（`{ok:true,groupDraft} | {ok:false,code,message}`），容量码映射为“当前导入会话过多，请关闭其他导入流程后重试”，写入 `state.groupingError`；`BatchImportGroupingStep` 展示该真实错误，不冒充空态/不支持/扫描失败。

### 测试/范围问题
- 新增 T-04/T-05/T-07 与同步复核失败、Close-只撤销当前 draft（经 IPC）、分组开关关闭零 T2、成员取消/角色覆盖进入新 commit、旧媒体组 IPC 不可达、DraftSession 容量可见等测试。
- 类型逃逸：移除本轮新增的 `a:any`/`desc:any`/`window as any`，改用 `ElectronImportIpc`（`Pick<NonNullable<typeof window.electronAPI>, ...>`）+ `getIpc()`。
- `public/preload.js`：为真实运行合同所必需（`preload-contract.spec.ts` 同时加载 `../../electron/preload` 与 `../../public/preload` 并要求 mediaGroup API 名称集合完全一致）；已在返工报告中提供该测试证据，未继续扩大其他文件。
---

## 2. 用户界面到新 DraftSession/T2 的唯一真实调用链

用户选题/角色覆盖 → `BatchImportGroupingStep.vue`（读 `coordinator.state.groupDraft?.groups`）→ 调 `coordinator.setGroupingEnabled(true)` + `coordinator.setDraftConfirm(confirmGroups)` → 存 `state.groupingEnabled`/`state.draftConfirm`。

用户点“导入确认” → `BatchImportDialog` emit confirm → `coordinator.confirm(selected, tags)` → T1 `executeBatchImport`（原写入/回滚语义不变）→ 仅当 `groupingEnabled && draftSessionToken && draftConfirm.length>0` 时 → `window.electronAPI.mediaGroupCommitDraft({draftSessionToken, confirmed: draftConfirm})` → `preload` → `media-group-handlers.js media-group-commit-draft` → `validateConfirmInputShape`→`validateConfirmAgainstSession`→`beginCommit`(revision)→`prepareDraftCompanionResources`→`assertCommitStillAuthorized`→`syncRecheckFiles`→`commitPreparedDraftImportAndGroupsTx`→`finishCommitConsumed`(CAS)→`doBroadcast`。

分组开关关闭：`groupingEnabled=false` → T2 不执行、零 companion、零媒体组、零广播。

---

## 3. beginCommit 后全部失败出口清单

| 出口 | 是否走 finishCommitFailed | 回执 |
|---|---|---|
| `prepareDraftCompanionResources` 失败 | 是 | `failed.ok`→返回 `prep.code`；否则返回权威 lifecycle 码 |
| `assertCommitStillAuthorized` 失败（revoked/expired/not_found/stale/consumed/failed） | 否（session 已终态，立即返回权威码，不覆盖） | 返回 `auth.code` |
| `syncRecheckFiles` 失败 | 是 | `failed.ok`→返回 `recheck.code`；否则返回权威 lifecycle 码 |
| `openDb()` 失败 | 是 | `failed.ok`→`mapPublicError(e)`；否则返回 `failed.code` |
| `commitPreparedDraftImportAndGroupsTx` 事务失败 | 是 | `failed.ok`→`mapPublicError(err)`；否则返回 `failed.code` |
| 事务成功但 `finishCommitConsumed` stale | —— | 不广播、不补偿删除、记录内部一致性错误、返回 `DATABASE_ERROR` |

---

## 4. Close/Back/reselect/release/destroyed/TTL 唯一作用域矩阵

| 触发 | 入口 | 作用域 | 结果 |
|---|---|---|---|
| Close/ESC/遮罩 | `media-group-revoke-draft`（`close()`） | 仅当前 draft | 当前 draft → revoked；同 sender/同 source 其他 draft 不受影响 |
| Back/重新选择源/release | `importSourceRelease`（`releaseSource()`） | 该 source 全部子 draft | revokeSource + revokeBySource → revoked |
| source TTL 到期 | `sourceToken.expireSource`（on-expire 回调）→ `draftSession.expireBySource` | 该 source 全部 active/committing 子 draft | source=expired(revokeReason=expired)；子 draft→expired tombstone；commitAttemptId 清空；保留期内 begin/assert/finish 唯一 `DRAFT_SESSION_EXPIRED` |
| session TTL 到期 | `evictExpired`/惰性 | 该 session | → expired tombstone；唯一 `DRAFT_SESSION_EXPIRED` |
| webContents destroyed | `deleteBySender`（lifecycle 接线） | 该 sender 全部 source+draft | 删除记录；后续提交 `DRAFT_SESSION_NOT_FOUND` |
---

## 5. 新增/更新测试及结果（全部通过）

`round23-commit-revocation-gate.spec.ts`（17 → 22 例）：新增 T-04（Session TTL pending→EXPIRED 零写库/广播）、T-05（父 source TTL→source=expired、子 draft=expired、pending handler 唯一 EXPIRED）、T-07（事务成功但 finishCommitConsumed stale→数据保留、零广播、DATABASE_ERROR、不补偿删除）、同步复核失败（主文件 prep 后被删→FILE_CHANGED、session=failed、二次提交 DRAFT_SESSION_FAILED）、Close 当前 draft（经 media-group-revoke-draft IPC→A revoked、同 sender B 仍 active）。原有 T-01/02/03/06/08/09/10、D-A..D-D、CAP-A..CAP-E、成功主视频+封面全部保留。

`round23-batch-import-scan-conflict-grouping.spec.ts`（16 → 18 例）：重写 8/9/10 为受信 groupDraft 链：8（groupDraft.groups 展示 + 旧媒体组 IPC 绝不调用 + 开关关闭回普通列表）、9（真实空态）、10（DraftSession 容量满→真实容量提示，不冒充空态/不支持/扫描失败）；新增“分组关闭：T1 正常、mediaGroupCommitDraft 0 次、无 companion/group”“分组打开：用户确认的选择/角色进入 mediaGroupCommitDraft 一次、取消成员不进入 confirmed”。原有 1-7、11-16 保留。

`media-group-ipc.spec.ts`（通道计数 17→18，ALL_CHANNELS 加入 media-group-revoke-draft）；`preload-contract.spec.ts`（mediaGroup 15→18 / 16→19）。

---

## 6. TypeScript / 定向 / 全量 / Build / Emoji / node check / diff check / Electron smoke

| 验证项 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向（media-group-ipc / preload-contract / commit-revocation-gate / import-policy-contract / entry-unification / scan-conflict-grouping / useBatchImport-concurrency） | 7 files / 230 passed |
| `npm run test:run -- --silent=passed-only` | 3 failed / 5781 passed / 4 skipped（288 files，1 file failed）。唯一失败为未修改的 `recommendation-performance.spec.ts`（PERF-02/03/12 严格墙钟预算，见 §7） |
| `npm run build` | exit 0（13.9s） |
| `node scripts/check-ui-emoji.js` | exit 0，通过 |
| `git diff --check` | exit 0 |
| 全部新增/修改 JS `node --check` | 5 个文件全部 exit 0 |
| `npm run electron:smoke` | **PASS**（app-ready/db-ready/window-created/page-loaded、preload 243 键、真实数据库三项指纹前后一致、临时数据根已清理、exit 0） |

---

## 7. 推荐性能墙钟隔离复跑（未修改推荐代码/预算/timeout）

- 全量 `npm run test:run`：`recommendation-performance.spec.ts` PERF-02（5万>3000ms）、PERF-03（10万>6000ms）、PERF-12（1万/5万/10万预算）失败；该文件其余通过。
- 恢复 Node ABI（`npm run rebuild:node` exit 0）后隔离复跑 `npx vitest run src/tests/recommendation-performance.spec.ts`：PERF-03 9073ms（预算 6000ms）、PERF-12 失败；PERF-02 通过。原始结果见上。
- 结论：`recommendation-performance.spec.ts` 为**未修改的推荐引擎严格墙钟预算测试**（`git status` 确认 `src/services/recommendation-service.ts` 等零改动）；本机 10 万实体负载下超过预算，与历史上 ACCEPT-091/092/093/100 记录的同型机器计时抖动一致。本轮未触碰推荐引擎或预算，未降低预算/超时阈值。

---

## 8. Node ABI 恢复

- Electron smoke 后执行 `npm run rebuild:node`（`npm rebuild better-sqlite3`）exit 0，恢复 Node ABI；随后隔离复跑推荐性能测试与全量均在恢复后的 ABI 下进行。

---

## 9. 数据库、Backups、pet-data、Git 与临时目录核对

| 项 | 结果 |
|---|---|
| 真实 SaveData/database.db SHA-256 | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F（前后一致） |
| 大小 | 446464 bytes（前后一致） |
| UTC mtime | 2026-08-23T08:43:58.4133014Z（前后一致） |
| 主 Backups | 670 files / 65863680 bytes（前后一致） |
| pet-data.json | 不存在 |
| Git HEAD | 013962d0264829c68bd7e0d6fe18b865249c102a |
| origin.pushurl | DISABLED |
| push.default | nothing |
| 临时产物 | 无 grm-smoke-*/grm-cdp-*/grm-test-* 残留 |
| src/fun-ui | 既有脏子模块（m）保留，未触碰 |
| 桌宠冻结区 | 零改动 |
| 三套 D 主题视觉基准 | 零改动 |

禁止项核对：未执行 reset/checkout/restore/clean/stash；未覆盖用户修改；未安装依赖（未 npm install / npm ci）；未 commit / push / publish / 创建 PR / 修改 remote。

---

## 10. 明确未进入事项

- **未进入 23B-03**（批量导入元数据、公共 Tag 编辑、最终确认页、导入结果摘要重做）。
- 未修改 `electron/main.js`、`src/App.vue`、`GenericResourceView.vue` 架构及四处入口、`executeBatchImport` 写入/回滚语义、`applyPreparedImportTx` 对外行为、数据库迁移、主题/首页/分类中心/详情/推荐、桌宠、src/fun-ui、tsconfig/package.json/lockfile、三套 D 主题视觉基准。
- 未新增 locale 键；未 commit / push / publish / 创建 PR / 修改 remote。
- 未自行标记验收通过。

---

## 11. 下一任务

验收通过后下一唯一任务：按 Codex 验收结论决定是否进入 23B-03（批量导入元数据 Tag 确认与最终确认结果摘要），或继续处理剩余的 23B-02 UI 层级契约缺口。Round 23B 继续冻结 App.vue；不得同时修改协调器公开状态机语义、BatchImportService 持久化/写入语义或 GenericResourceView 架构。
