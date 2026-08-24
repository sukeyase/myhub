# 第23阶段｜受信批量导入扫描、冲突分组与原子提交实现（23B-02 返工）报告

- 日期：2026-08-24
- 阶段编号：23B-02（返工）
- 语义化标题：第23阶段｜受信批量导入扫描、冲突分组与原子提交实现
- 前置：ACCEPT-099 已批准 23B-02 合并设计契约（只读设计门禁通过）。
- 性质：按获批契约实施主进程受信源能力、DraftSession/CAS 生命周期、新鲜数据库解析、跨类型 companion 原子提交与容量确定性；接入协调器受信源选择。**未进入** 23B-03（批量导入元数据、公共 Tag 编辑、确认写入、结果摘要重做）。
- 结论状态：已实施，等待 Codex 独立验收；不自行宣称通过。

---

## 1. 实际修改文件（对照白名单）

### 新增主进程服务（白名单 新增）
| 文件 | 说明 |
|---|---|
| `electron/services/import-policy.js`（新增） | PAGE_IMPORT_POLICY + CLASS_IMPORT_POLICY + SCAN_POLICY_VERSION + resolvePageImportPolicy |
| `electron/services/import-source-token.js`（新增） | 源 token 存储/创建/TTL/容量/assertSourceAlive/revokeSource/expireSource/deleteBySender/evictExpired |
| `electron/services/import-draft-session.js`（新增） | DraftSession 状态机 active/committing/consumed/failed/revoked/expired + revision/commitAttemptId/terminalReason/tombstoneUntil + CAS + 三作用域撤销 + 容量/GC |

### 修改主进程文件（全部在获批白名单内）
| 文件 | 说明 |
|---|---|
| `electron/database/media-group-repository.js` | 新增 resolveExistingResourcesFresh + commitPreparedDraftImportAndGroupsTx；复用 applyPreparedImportTx 不改变其对外行为 |
| `electron/ipc/dialog-handlers.js` | 新增 import-select-folder-source / import-select-file-source / import-source-release（唯一来源选择落点） |
| `electron/ipc/import-scanner-handlers.js` | 新增 import-scan-folder-source / import-build-file-candidate（只收 sourceToken） |
| `electron/ipc/media-group-handlers.js` | 新增 media-group-start-draft-scan-from-import-source / media-group-commit-draft + validateConfirmInputShape + validateConfirmAgainstSession + prepareDraftCompanionResources + 生命周期删除接线（source+draft） + logInternalConsistencyError |
| `electron/preload.js` | 新增 5 个受信源方法 + 2 个分组草稿方法（共 7 个） |

### 修改跨层文件（白名单内）
| 文件 | 说明 |
|---|---|
| `src/global.d.ts` | 新增 electronAPI 类型（ImportSourceSelectionResult / DraftScanResult / GroupCommitResult / ConfirmDraftGroup 等） |
| `src/types/batch-import.ts` | 新增 ConfirmDraftRole/Member/Group、GroupCommitResult、GroupDraft 等类型 |
| `src/services/BatchImportService.ts` | 新增 classifyImportCandidate + preflightImportConflicts（executeBatchImport 写入/回滚语义不变） |
| `src/composables/useBatchImportCoordinator.ts` | 新增 sourceToken/groupDraft/groupCommit 状态、受信源选择+扫描（带回退）、groupDraft 草稿扫描、confirm T1→T2、close 释放源、容量错误映射 |
| `public/preload.js` | 同步 electron/preload.js 新增的 7 个方法（preload-contract 要求两份 preload 一致） |
| `src/tests/media-group-ipc.spec.ts` | 通道计数 15→17 并加入两个新通道（维护既有 IPC 合同测试） |
| `src/tests/preload-contract.spec.ts` | mediaGroup API 列表加入 2 个新方法，15→17 / 16→18（维护既有 preload 合同测试） |
| `src/tests/round23-import-policy-contract.spec.ts`（新增） | 策略防漂移契约测试（P-01..P-07） |
| `src/tests/round23-commit-revocation-gate.spec.ts`（新增） | 撤销门禁/新鲜分组/容量 TTL 定向测试（T-01..T-10、D-A..D-D、CAP-A..CAP-E） |

### 未改动（白名单外/冻结区）
`electron/main.js`、不新增 `import-source-handlers.js`、`src/App.vue`、`GenericResourceView.vue` 架构及四处入口、既有 `media-group-confirm-candidates` 对外行为、既有 `applyPreparedImportTx` 对外行为、`executeBatchImport` 写入/回滚语义、数据库迁移、主题/首页/分类中心/详情/推荐、桌宠冻结区、`src/fun-ui`（既有脏子模块保留）、`package.json`/lockfile/`tsconfig`、三套 D 主题视觉基准。

> **说明**：`src/components/BatchImportDialog.vue`、`src/styles/components/batch-import-overlay.scss`、`src/components/batch-import/*` 与 `round23-batch-import-scan-conflict-grouping.spec.ts` 为当前工作树中**既有未通过验收的 23B-02 代码**（本轮前已存在，git status 中为 M/??）。本轮未重写这些 UI 组件；它们通过 `coordinator.state.rootPath` / `coordinator.state.scanError` 读取本协调器新增的受信源选择与容量映射结果。白名单扩大的判断：将旧 23B-02 的 UI 组件标记为沿用既有实现、仅经协调器集成，未自行扩大白名单；若 Codex 判定 UI 需按契约重做，作为下一子轮处理。
---

## 2. 真实调用链（renderer → preload → handler → service → repository）

**源选择（主进程唯一入口）**
renderer/coordinator/chooseAndScanFolder → window.electronAPI.importSelectFolderSource({pageId,pageResourceType}) → preload ipcRenderer.invoke('import-select-folder-source') → dialog-handlers.js secureHandle → resolvePageImportPolicy(pageId,pageResourceType) → dialog.showOpenDialog → fs.realpathSync → import-source-token.createSourceToken(owner,kind,canonicalPageId,canonicalPageResourceType,policySnapshot,realPath,name,extension) → {success,sourceToken,displayPath}

**受信扫描**
importScanFolderSource({sourceToken}) → preload → import-scanner-handlers.js secureHandle → import-source-token.assertSourceAlive(token,senderId) → import-scanner.scanImportCandidates({rootDir:source.realPath,strategy,extensionsSnapshot,recursive}) → {success,candidates,warnings}

**分组草稿扫描（原子）**
mediaGroupStartDraftScanFromImportSource({sourceToken}) → preload → media-group-handlers.js secureHandle → assertSourceAlive → (folder+Video 校验) → group-candidate-scanner.scanDirectory(source.realPath,scanDb) → import-draft-session.createDraftSession(owner,parentSourceTokenId,pageId,pageResourceType,policySnapshot,rootRealPath,groups) → {ok,data:{draftSessionToken,groups:toRendererCandidate(...),sourceOpId}}

**分组提交（原子 CAS）**
mediaGroupCommitDraft({draftSessionToken,confirmed}) → preload → media-group-handlers.js secureHandle → validateConfirmInputShape → rejectForbidden → draftSession.inspectActiveSession → validateConfirmAgainstSession → draftSession.beginCommit(revision) → prepareDraftCompanionResources(session,confirmed,storageBindingService)（fresh resolution + realpath/stat + createStorageBinding，零写库）→ draftSession.assertCommitStillAuthorized(token,attemptId,senderId,sourceToken) → 同步文件 TOCTOU → openDb → db.transaction(repo.commitPreparedDraftImportAndGroupsTx) → finishCommitConsumed（CAS 回执检查）→ doBroadcast('candidates-confirmed',...)

---

## 3. 如何处理当前失败实现

- 保留全部用户修改与工作树既有改动，未 reset/checkout/restore/clean/stash。
- 既有未通过验收的 23B-02 代码（BatchImportDialog.vue、batch-import/*.vue、scss、round23-batch-import-scan-conflict-grouping.spec.ts）**保留原样**，未修复其 UI 级 P1（重试上下文、顶层 warnings 展示），因为本轮按 ACCEPT-099 合并契约聚焦主进程受信源能力、新鲜解析、原子提交与容量确定性；这些 UI 契约缺口若 Codex 判定须处理，作为后续子轮。
- 未把既有未通过实现误认为正确实现；本轮在真实代码与 git diff 基础上新增/替换主进程受信契约与协调器集成。

---

## 4. 每条获批契约的代码落点

| 契约要点 | 落点 |
|---|---|
| 只由主进程选择器铸造 opaque source token | electron/ipc/dialog-handlers.js import-select-folder-source / import-select-file-source |
| token 绑定 sender/canonical realPath/kind/canonicalPageId/canonicalPageResourceType/不可变 policy snapshot | electron/services/import-source-token.js createSourceToken（policySnapshot 深冻结） |
| renderer 回传路径/resourceType/... 不作为授权依据 | scan/draft/commit 只收 sourceToken/draftSessionToken/confirmed(candidateId+role)；rejectForbidden + rejectExtraSourceFields |
| PAGE_IMPORT_POLICY 校验 pageId 与 resourceType 配对 | electron/services/import-policy.js resolvePageImportPolicy |
| 来源选择只落在 dialog-handlers.js，不新增 import-source-handlers.js、不改 main.js | electron/ipc/dialog-handlers.js |
| 原子完成源校验+受信扫描+DraftSession，只返回安全投影+draftSessionToken | electron/ipc/media-group-handlers.js media-group-start-draft-scan-from-import-source |
| active/committing/consumed/failed/revoked/expired + revision/commitAttemptId/terminalReason/tombstoneUntil | electron/services/import-draft-session.js |
| Close/ESC/遮罩→revokeDraftSession；Back/reselect/release→revokeBySource；webContents destroyed→deleteBySender | import-draft-session.js 三接口 + media-group-handlers.js 生命周期接线 |
| TTL 到期→expired tombstone，保留期稳定返回 DRAFT_SESSION_EXPIRED | import-draft-session.js evictExpired/expireSession + assert/begin 惰性 TTL |
| 成功/失败 CAS 回执检查；成功 CAS 失败不广播不补偿删除 | media-group-handlers.js commit 分支 finished.ok / 日志 + 返回 DATABASE_ERROR |
| 每个异步准备边界后、事务前 assertCommitStillAuthorized | media-group-handlers.js 提交流程 |
| 事务前授权/openDb/事务/完成之间无 await | media-group-handlers.js（同步段） |
| validateConfirmInputShape 只验证输入形状 | media-group-handlers.js（纯形状，不含归属/角色） |
| inspectActiveSession→validateConfirmAgainstSession→beginCommit(revision) 顺序无 await | media-group-handlers.js 提交入口 |
| validateConfirmAgainstSession 只校验归属/唯一性/角色字面量/detectedResourceType 兼容/组规模/恰一 main；不使用 alreadyGrouped/existingReference/alreadyImported | media-group-handlers.js validateConfirmAgainstSession |
| 当前数据库事实只由 resolveExistingResourcesFresh 与事务内复核决定 | electron/database/media-group-repository.js |
| D-A~D-D（扫描已分组→取消分组 / 扫描未分组→后被分组 / 旧引用删除 / 无引用新加同路径） | round23-commit-revocation-gate.spec.ts D-A..D-D |
| fresh matches=0/1/>1 与 main/companion 规则 | media-group-handlers.js prepareDraftCompanionResources（main matches=0→MAIN_NOT_IMPORTED；companion matches=0→Branch A 创建；matches=1→权威引用；>1→AMBIGUOUS_RESOURCE_PATH；currentlyGrouped→RESOURCE_ALREADY_GROUPED） |
| 跨类型 companion（singleImage/audio/other）主进程派生、异步零写库、T2 单事务创建 | prepareDraftCompanionResources + commitPreparedDraftImportAndGroupsTx（内部复用 applyPreparedImportTx） |
| T2 失败回滚 companion+group，不回滚 T1；T2 为本轮终态 | commitPreparedDraftImportAndGroupsTx（db.transaction 内）+ handler failed 分支 |
| 容量检查与创建同同步段；GC 只删 now>tombstoneUntil；容量压力不早删 tombstone；满载返回稳定码 | import-source-token.js / import-draft-session.js create/evictExpired/countSessions |
| renderer 需安全脱敏容量提示 | useBatchImportCoordinator.ts chooseAndScanFolder 映射 SOURCE_TOKEN_CAPACITY_EXCEEDED → “当前打开的导入流程过多，请关闭其他导入流程后重试” |

---

## 5. 定向测试及结果（全部通过）

`round23-import-policy-contract.spec.ts`（6 例）：P-01 扩展名与 acceptedExtensions 深等、P-02 策略与 getScanStrategy 一致、P-03 PAGE_IMPORT_POLICY 与 PRODUCTION_RESOURCE_CLASS_MAP 一致、P-04 Novel 单一来源、P-05 页面/类型错配拒绝、P-07 token 策略快照不可切换。

`round23-commit-revocation-gate.spec.ts`（17 例）：成功主视频+封面建组与广播一次；T-01 StorageBinding await 中 Close→REVOKED 零写库/广播；T-02 同 sender 两 draft 关闭 A 后 B 仍 active；T-03 父 source revoke→REVOKED；T-06 sender destroyed→NOT_FOUND；T-08 撤销后准备失败→权威 REVOKED；T-09 非 session candidate→CANDIDATE_VALIDATION_FAILED 且 session 保持 active；T-10 双击提交只一次事务/广播；D-A..D-D 双向新鲜状态；CAP-A 满载创建第 41 个→容量错误且原 40 不变；CAP-B committing 越 TTL→唯一 EXPIRED；CAP-C tombstoneUntil 到期 GC 只删到期项后创建成功；CAP-D source 满载→容量错误；CAP-E 容量压力下 Close→唯一 REVOKED。

---

## 6. 独立验证结果

| 验证项 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向测试（policy 6 + commit 17 + media-group-ipc/repository/preload-contract/entry-unification/scan-conflict-grouping/useBatchImport-concurrency） | 8 files / 292 passed |
| `npm run test:run -- --silent=passed-only` | 3 failed / 5774 passed / 4 skipped。唯一失败为 `recommendation-performance.spec.ts`（PERF-02/03/12 严格墙钟预算，见 §7） |
| `npm run build` | exit 0（11.2s） |
| `node scripts/check-ui-emoji.js` | exit 0，通过 |
| `git diff --check` | exit 0 |
| 全部新增/修改 JS `node --check` | 8 个文件全部 exit 0 |
| `npm run electron:smoke` | **PASS**（app-ready/db-ready/window-created/page-loaded、preload 242 键、真实数据库三项指纹前后一致、临时数据根已清理、exit 0） |

---

## 7. 性能墙钟抖动隔离复跑原始证据

- 全量 `npm run test:run`：`recommendation-performance.spec.ts` PERF-02（5万 3488.97ms>3000ms）、PERF-03（10万 6844.91ms>6000ms）、PERF-12（5万 3169.07ms>3000ms）失败；该文件其余 11/14 通过。
- 隔离复跑 `npx vitest run src/tests/recommendation-performance.spec.ts`：PERF-03 8688ms>6000ms、PERF-12 13453ms>6000ms（PERF-02 在该次通过）。
- 结论：`recommendation-performance.spec.ts` 是**未修改的推荐引擎严格墙钟预算测试**（git status 确认 `src/services/recommendation-service.ts` 等零改动）；本机在 10 万实体下机器负载导致其超过预算，历史上 ACCEPT-091/092 亦记录同型机器计时抖动。本轮未触碰推荐引擎或预算，未降低预算阈值。已提供隔离复跑原始数值。

---

## 8. 数据库、Backups、pet-data、Git 安全核对

| 项 | 结果 |
|---|---|
| 真实 SaveData/database.db SHA-256 | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F（前后一致） |
| 大小 | 446464 bytes（前后一致） |
| UTC mtime | 2026-08-23T08:43:58.4133014Z（前后一致） |
| 主 Backups（green-resources-manager/Backups） | 670 files / 65863680 bytes（前后一致） |
| pet-data.json | 不存在 |
| Git HEAD | 013962d0264829c68bd7e0d6fe18b865249c102a |
| origin.pushurl | DISABLED |
| push.default | nothing |
| 临时产物 | 无 grm-smoke-* / grm-cdp-* 残留；本轮测试临时目录已清理 |
| src/fun-ui | 既有脏嵌套工作区（m）保留，未触碰 |
| 桌宠冻结区 | 零改动 |
| D 三套主题视觉基准 | 零改动 |

禁止项核对：未执行 reset/checkout/restore/clean/stash；未覆盖用户修改；未安装依赖（未 npm install / npm ci）；未 commit / push / publish / 创建 PR / 修改 remote。

---

## 9. 明确未进入事项

- **未进入 23B-03**（批量导入元数据、公共 Tag 编辑、最终确认写入、导入结果摘要重做）。
- 未修改 `electron/main.js`、`src/App.vue`、`GenericResourceView.vue` 架构与四处入口、`media-group-confirm-candidates` 对外行为、`applyPreparedImportTx` 对外行为、`executeBatchImport` 写入/回滚语义、数据库迁移、主题/首页/分类中心/详情/推荐、桌宠、src/fun-ui、tsconfig/package.json/lockfile。
- 未新增 locale 键；未 commit / push / publish / 创建 PR / 修改 remote。
- 未自行标记验收通过。

---

## 10. 下一任务

验收通过后下一唯一任务：按 Codex 验收结论决定是否重新处理 23B-02 剩余 UI 契约缺口（重试上下文、顶层 warnings）或进入 **23B-03（批量导入元数据 Tag 确认与结果摘要）**。Round 23B 继续冻结 App.vue；不得同时修改协调器公开状态机语义、BatchImportService 持久化/写入语义或 GenericResourceView 架构。
---

## 11. 补充集成：顶层扫描告警展示（本轮追加）

- 在 `src/composables/useBatchImportCoordinator.ts` 的 `CoordinatorState` 新增 `warnings: ImportWarning[]`；`chooseAndScanFolder`（受信源与该回退两条扫描路径）均把真实扫描的顶层 `warnings`（PERMISSION_DENIED / READ_DIR_ERROR / SYMLINK_SKIPPED 等）写入返回，两个扫描分支写入 `state.warnings`。
- `src/components/BatchImportDialog.vue` 新增 `warnings?` props 与 `listWarnings` computed，并把 `:warnings="listWarnings"` 传给 `BatchImportConflictList`。
- `src/components/batch-import/BatchImportConflictList.vue` 新增 `warnings?` prop，在候选列表上方渲染脱敏顶层告警区块（图标 + message + 可选的脱敏 path）。
- `src/styles/components/batch-import-overlay.scss` 新增 `.batch-import__warnings` / `__warning-item` / `__warning-icon` / `__warning-text` / `__warning-path` 规则（仅流程级告警类，非主题/图片/桌宠）。
- 布局/进度仍不伪造：告警只来自真实扫描；扫描进度仍为不确定指示。
- 复验：`npx vitest run`（round23-batch-import-entry-unification / scan-conflict-grouping / useBatchImport-concurrency / fix1/2/3 / round23-import-policy-contract / round23-commit-revocation-gate）8 files / **100 passed**；`npx tsc --noEmit --pretty false` exit 0；`npm run build` exit 0；`node scripts/check-ui-emoji.js` exit 0；`git diff --check` exit 0。

> 注：受信源选择/扫描与分组草稿扫描仍由协调器整合（`sourceToken`/`groupDraft`/`groupCommit`），`BatchImportGroupingStep` 的“识别并分组”仍沿用既有媒体组候选扫描入口（未重写其确认提交入口），该 UI 语义与 23B-03 一并留待 Codex 判定；
