# 第23阶段｜批量导入分组确认链与会话终态修复 Codex 独立验收

- 验收编号：ACCEPT-101
- 日期：2026-08-25
- 结论：**不通过**
- 范围：ACCEPT-100 返工；不得进入批量导入元数据、公共 Tag、最终确认页与结果摘要重做

## 1. 已关闭且可保留的 ACCEPT-100 阻断

- `BatchImportGroupingStep.vue` 已只消费 coordinator 的受信 `groupDraft`，旧 `mediaGroupSelectScanRoot → mediaGroupStartScan → mediaGroupConfirmCandidates` 写入链在该生产组件中不可达；用户开关、成员选择和角色覆盖进入 `draftConfirm`，分组关闭时零 T2。
- 普通 Close 已接 `media-group-revoke-draft`，主进程按 sender 约束只撤销当前 draft；父 source TTL 已通过 `setOnSourceExpire → expireBySource` 级联为 expired tombstone。
- beginCommit 后同步文件复核失败已调用 `finishCommitFailed` 并尊重 CAS 生命周期回执；事务成功而 `finishCommitConsumed` stale 时零广播、不补偿删除。
- DraftSession 容量错误已结构化进入 `groupingError`，界面显示稳定容量提示；本轮新增的 `any` 已收窄为 `ElectronImportIpc`。
- T-04/T-05/T-07、同步复核失败、单 draft Close、分组关闭/选择/角色覆盖等定向用例已经补入并通过。

## 2. 剩余阻断项

### P1：T1 返回全失败摘要后仍会执行 T2

`src/composables/useBatchImportCoordinator.ts:526-550` 在 `executeBatchImport()` 返回后，无条件按 `groupingEnabled + draftSessionToken + draftConfirm` 判断并调用 `mediaGroupCommitDraft()`。`result.succeeded` 只在随后第 553、561 行用于刷新和成功通知，没有参与 T2 门禁。

`executeBatchImport()` 的持久化失败可以被收敛为 `{ succeeded: 0, failed: n }` 摘要而不是抛异常，因此外层 `catch` 不能阻止此路径。结果是主资源一个也没有写入时，T2 仍会被提交；这违反已批准并在 ACCEPT-100 明确要求的“只在 T1 成功后提交 T2”。fresh resolution 能阻止部分错误引用，但不能替代 renderer 对 T1 全失败的零 T2 约束，也不能保证无无效提交、错误状态覆盖或不必要生命周期消耗。

现有新增测试只覆盖“分组关闭 + T1 正常”和“分组开启 + T1 正常”，没有覆盖 T1 返回全失败摘要或真实抛错时 `mediaGroupCommitDraft` 必须为 0 次。

修复要求：只有 T1 确实导入至少一个主资源时才允许尝试 T2；T1 全失败摘要和抛异常均必须零 T2。若允许部分成功，T2 仍服从 fresh resolution，不能为缺失主资源创建错误分组。补生产 coordinator 路径测试，不得只测 mock helper。

### P1：重新选择/扫描重试没有释放旧 source，`releaseSource()` 是未接线的死入口

`src/composables/useBatchImportCoordinator.ts:593-600` 定义并导出 `releaseSource()`，它才会调用 `importSourceRelease`，但全量生产引用复扫没有任何调用方。

`src/components/BatchImportDialog.vue:387-396` 的真实扫描重试路径调用 `coordinator.close()` 后立即重新 `openForResourcePage(ctx)`。`close()` 只执行当前 draft 撤销，不释放旧 source。于是每次重试/重新选择都会遗留旧 source token 到 TTL，且旧 source 的其他子 draft不会按“Back/reselect/source release”契约级联撤销；反复操作还会累积 source token，最终可能提前触发容量上限。

普通 Close 只撤销当前 draft 的新语义是正确的，不能把 Close 改回 source 级联来掩盖问题。应把真正的 Back/重选/重试生产路径接到 `releaseSource()`/`importSourceRelease`，并明确等待释放或以等价的串行门禁避免旧源释放与新源创建竞态。补充“重试只释放旧 source 一次、旧 source 子 draft 被撤销、新 source 不受影响、普通 Close 不释放 source、快速重复重试不并发”的生产集成测试。

### P2（通过门禁）：累计实现仍新增一个 `any[]`

独立 `git diff -U0` 扫描仍命中 `src/services/BatchImportService.ts:512` 新增的 `getExistingItems?: () => any[]`。实施报告只移除了 `a:any`、`desc:any` 和 `window as any`，没有消除这一处累计新增类型逃逸，因此“本轮新增 any 已移除”和任务的“不得新增 any”门禁尚未完全成立。

应以最小真实结构（至少覆盖 `resourcePath` 为字符串或带 `value` 的引用形态）收窄 `preflightImportConflicts` 的 getter 返回类型；如复用的 `buildExistingPathSet` 仍迫使调用方使用 `any[]`，可在同一文件内同步收窄该旧 helper，但不得用 `unknown as X` 或虚假宽接口掩盖。

## 3. 独立验证结果

- TypeScript：`npx tsc --noEmit --pretty false` exit 0，0 diagnostics。
- 定向测试：7 files / 230 passed / 0 failed。
- 标准全量：288 files / 5784 passed / 4 skipped / 0 failed。本机本次没有复现实施报告中的三项推荐性能墙钟失败。
- Build：`npm run build` exit 0，980 modules。
- Electron smoke：PASS；app-ready、db-ready、window-created、page-loaded、243 个 preload API、正常退出、临时数据根清理均成立。
- `git diff --check` exit 0；UI Emoji 门禁 exit 0；9 个新增/修改 JavaScript 文件 `node --check` 全部 exit 0。
- 以上绿色检查不覆盖本报告第 2 节两个未写入测试的生产分支，不能据此判定功能通过。

## 4. 范围与安全核对

- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC mtime `2026-08-23T08:43:58.4133014Z`，验收及 smoke 前后完全一致。
- Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 本轮 smoke 临时根已清理；一个 2026-08-22 创建的既有 `grm-round23-accept-*` 非空目录保持原样，未把它误删或归因于本轮。
- 用户确认的 disguise/README 图片删除、`src/fun-ui` 既有脏状态、桌宠冻结区和三套 D 主题视觉基准保持原样。
- 未 commit、push、publish、创建 PR 或修改 remote；未 reset/checkout/restore/clean/stash；未安装依赖；Electron smoke 后已恢复 Node ABI。

## 5. 结论与下一步

ACCEPT-100 的四项原阻断已经实质关闭，但 T1 全失败仍可能提交 T2，真实“重试/重新选择来源”没有释放旧 source，且累计 diff 仍新增一处 `any[]`。前两项位于批量导入生产调用链和能力生命周期边界，后一项违反明确类型门禁，故 **ACCEPT-101 不通过**。

下一唯一任务：**第23阶段｜批量导入失败门禁与来源重选释放修复**。只关闭本报告两项 P1 与一项类型门禁；通过前仍不得进入批量导入元数据、公共 Tag、最终确认页与结果摘要重做。
