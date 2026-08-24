# 第23阶段｜批量导入受信扫描源、上下文租约与分组提交契约修订设计 Codex 独立验收

- 验收日期：2026-08-24
- 验收编号：ACCEPT-094
- 验收对象：`results/23-batch-import-trusted-source-context-lease-grouping-commit-contract-design.md`
- 结论：**不通过。不得按当前候选契约实施，不得进入 23B-03。**

## 1. 验收方式与范围

本轮是只读设计门禁。独立阅读候选报告，并逐项对照真实 `useBatchImportCoordinator.ts`、`BatchImportService.ts`、import scanner、root-token、group-candidate-scanner、media-group handlers/repository 和现有 BatchImportGroupingStep。按任务约束未运行 tsc、测试、Build 或 Electron，未修改生产代码。

工作树中的素材删除已经用户确认是本人改动；上一轮未通过的 23B-02 生产/测试改动也继续原样保留，二者均不计为本轮设计越界。

## 2. 已关闭的 ACCEPT-093 问题

- 删除 renderer 路径型 `media-group-authorize-scan-root` 与单文件 `{filePath}` 候选构建，改用主进程选择器铸造 opaque capability，方向正确。
- `preflightImportConflicts({ candidates, pageResourceType }, deps)` 已补齐输入，并提出与 executeBatchImport 共用 `classifyImportCandidate`。
- `ContextLease` 明确旧目标离开时先运行 cleanup，不再覆盖未执行 callback。
- 分组选择了唯一语义：“扫描期草案零写库，普通导入后只引用已存在 resourceId 提交分组”。
- 明确认可 T1/T2 写库和非原子边界，不再声称新路径永不触碰 database.db。
- confirm 的 phase 必须离开 importing，方向正确。

以上改进可保留，但下述契约仍阻断实施。

## 3. 阻断项

### P1-1：importSourceToken 没有绑定 `pageResourceType` / 扫描策略

报告 §2 的 token 仅保存 `webContentsId/kind/realPath/name/extension`，不保存选择时的 `pageResourceType` 或 policy identity。`import-select-folder-source` 甚至不接收 pageResourceType；`import-scan-folder-source` 和 `import-build-file-candidate` 则允许 renderer 每次重新提交任意合法 `pageResourceType`。

因此 renderer 可在同一已授权路径上把扫描类别从窄扩展集合切换为另一合法类别（例如 `Other` 的更宽策略），主进程只检查“键存在”无法阻止能力扩大。文件 token 虽在选择时用一种类型过滤，retry 时也能换另一类型重新构建。

修订要求：选择源时必须把主进程解析后的 policy identity（至少 canonical pageResourceType + strategy + immutable extensions snapshot/policy version）绑定进 token；后续 scan/build/媒体组派生不能由 renderer 再指定或替换策略。若 IPC 为诊断携带 pageResourceType，也必须与 token 内值完全匹配，否则拒绝。folder 选择入口也必须在铸 token 前绑定权威策略。

### P1-2：父 token revoke 不能撤销已经派生的 rootToken，Close/Back 后仍可启动扫描

报告 §3 声称主 token 失效会阻断旧源媒体组扫描，但真实 `root-token.js` 的 `createRootToken()` 创建的是独立、仅绑定 sender/rootRealPath 的一次性 token；它与 importSourceToken 没有父子关系，也没有按 token id 撤销 API。

一旦 renderer 在 Back/Close 前调用 `media-group-scan-root-from-import-source` 取得 rootToken，之后 revoke importSourceToken 并不会删除该派生 token。它仍可在 300 秒内调用现有 `media-group-start-scan`。renderer generation 只能丢弃 UI 结果，不能阻止主进程执行已经失去操作授权的磁盘扫描。

修订要求：不要把独立 rootToken 返回给 renderer 后再分两步消费。应由一个主进程 IPC 原子完成“校验 import source capability → 按其权威根启动媒体组扫描 → 创建与父 capability/operation 绑定的 draft session”，或为 rootToken 增加可验证的 parent id 与级联撤销。必须证明 Back/Close/reselect 后，尚未消费的派生能力也立即失效。

### P1-3：媒体组 scanSession 未绑定当前导入操作，Close 后仍可能提交写库

真实 `group-candidate-scanner.createScanSession()` 只保存 `{ owner:webContentsId, pageId, rootRealPath, groups }`；`getScanSession()` 只校验 sender。报告的新 `media-group-commit-draft` 也只写“校验 sender 与 session 归属”，输入中的 `sourceOpId` 只是 renderer 提交的 UUID，不是主进程授权凭据。

报告没有规定 Back、reselect、retry、Close 时删除/撤销对应 scanSession。于是 renderer 可保留旧 scanSessionId，在流程关闭后、session 的 300 秒 TTL 内调用 `media-group-commit-draft` 写库，直接违反报告测试目标“关闭/取消/Back 不触发写入”。

修订要求：主进程创建 operation/draft capability，并把 import source token、pageId、scan session、webContentsId 和 operation generation 绑定；Back/retry/reselect/Close/confirm settle/sender destroyed 必须级联撤销 draft session。commit 不得信任 renderer 传入 pageId/sourceOpId 决定授权范围，只能使用主进程 session 中的权威值；输入仅允许用户可编辑的候选选择/角色，并逐项与 session 候选交叉验证。

### P1-4：T1 异常路径同时“可重试”又无条件释放 lease，状态不可继续

报告 §7.4 规定 T1 意外抛错时回到 `selecting-candidates`、保留 source、允许重试；同一方法的 finally 又无条件调用 `releaseLease()`。而 chooseSource/retryScan/confirm 的前置条件全部要求 `lease !== null`。

结果是 UI 虽回到“可重试”的候选状态，实际 lease 已清空，无法 retry、confirm 或正常读取 context。这与 §8 的“可重试”以及 §9 的 confirm 失败 cleanup 矩阵直接冲突。

修订要求二选一并给出唯一语义：

1. 若 T1 意外异常可重试，则不得在该异常路径释放 lease；lease/source/candidates 保留，直到后续成功、Close 或 Back 离开目标时再 cleanup 恰一次。
2. 若异常必须释放 lease，则不能返回 selecting-candidates，必须结束操作或回到能重新取得 context 的状态。

同时区分 saveData 被 executeBatchImport 内部吸收并返回失败摘要，与 executeBatchImport 真正抛出异常的两条链。

### P1-5：`media-group-commit-draft` 的权威资源重检测没有可实施接口，且不在白名单内

报告要求 T2 “重新调用 `detectExistingResources`”，但真实 `electron/services/group-candidate-scanner.js` 并未导出该函数；module.exports 只导出 scan/session/path 等 API。实施白名单也没有包含该文件的修改。

若重新调用 `scanDirectory`，会生成新的候选/候选 ID，报告没有定义怎样与旧 GroupDraft 的 candidateId 稳定映射；若在 handler/repository 复制路径查库逻辑，又违反“不复制扫描器/权威解析”的方向。因此当前步骤无法按白名单无歧义实现。

修订要求：给出唯一可调用的主进程解析接口及所属文件。优先让 draft session 持有主进程内部 fingerprint/realPath，并在 commit 时通过 repository 的权威只读解析函数按 canonical identity/path 得到现有 resourceId；明确 TOCTOU、文件变更、页面归属、已有分组和跨组重复校验。若必须修改 group-candidate-scanner，须把它加入白名单并写明只增加何种窄接口。

### P1-6：新 IPC 契约仍不够完整，无法形成安全测试闭环

`media-group-commit-draft` 只给出概括性一句，未精确定义：

- pageId 是否必须等于 session 权威 pageId；
- groups 是否必须是 session groupCandidateId 的子集；
- candidateId 是否必须属于对应 group；
- 同一 candidate 跨组重复选择如何拒绝；
- 至少两个成员、恰一个 main、角色兼容、已分组冲突的稳定错误码；
- commit 成功、部分跳过、事务失败后 session 是消费、保留还是撤销；
- 重复点击 confirm 的幂等/重放行为；
- sourceOpId 的验证与广播来源；
- Close/Back/超时后的稳定失败 envelope。

现有 `media-group-confirm-candidates` 对这些边界有大量显式校验，新的写 IPC 不能只写“复用 createGroupTx”便视为契约闭合。

## 4. 验证与安全结果

- 本轮交付范围为新设计报告及 MASTER-PLAN/CURRENT-STATE；未发现本轮新增生产、测试、样式或 Electron 实施。
- 按设计门禁未运行 tsc、测试、Build、Electron；没有本轮新增/修改 JS，`node --check` 不适用。
- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 数据库：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`，446464 bytes，UTC `2026-08-23T08:43:58.4133014Z`。
- 主 Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 用户素材删除、`src/fun-ui` 既有脏状态和上一轮未通过实现均保持原样。
- 未 commit、push、publish 或创建 PR。

## 5. 门禁结论

ACCEPT-094：**不通过。** 下一步仍是小范围只读契约返工，重点只处理“策略绑定 capability、级联撤销 draft session、可重试 lease 和 T2 权威解析/校验”；不得实施或进入 23B-03。
