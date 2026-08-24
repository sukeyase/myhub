# 第23阶段｜批量导入扫描源选择与上下文安全重试契约修订设计 Codex 独立验收

- 验收日期：2026-08-24
- 验收编号：ACCEPT-093
- 验收对象：`results/23-batch-import-source-selection-context-retry-contract-design.md`
- 结论：**不通过。不得按当前设计实施，不得进入 23B-03。**

## 1. 验收范围与方法

本轮是设计门禁，只读核对设计报告、真实生产代码、`git status/diff`、MASTER-PLAN/CURRENT-STATE 同步和安全基线；按任务约束不运行 TypeScript、测试、Build、Electron，也不修改生产代码。

工作树中的 `disguise/`、`disguise - 副本/` 及两张 README 图片删除已经用户确认是其本人改动，故保持原样、排除在 DeepSeek 越界判定之外。上一轮未通过的 23B-02 生产代码和测试改动仍保留，未被本轮设计任务覆盖或恢复。

## 2. 阻断项

### P1-1：`media-group-authorize-scan-root` 破坏现有媒体组 rootToken 授权边界

设计 §15.1、§16.2 允许 renderer 直接提交 `{ rootPath }`，主进程只做 realpath/目录存在校验后即铸造 rootToken。真实 `electron/ipc/media-group-handlers.js` 则刻意执行以下约束：

- `media-group-start-scan` 明确拒绝 renderer 传 `rootPath` / `absolutePath`；
- rootToken 只能由主进程文件夹选择器 `media-group-select-scan-root` 在用户实际选择目录后创建；
- token 绑定 sender、一次消费，再由主进程保存的 realpath 驱动扫描。

realpath 校验只能证明“路径存在”，不能证明“该路径由用户在本次导入操作中授权”。新增 authorizer 会让 renderer 为任意可读目录铸 token，等价绕过现有能力令牌边界。设计中“来自受信对话框的字符串”不是可由主进程验证的事实。

修订要求：文件与文件夹源选择必须在主进程生成不透明 `importSourceToken`（绑定 sender、规范路径、source kind、TTL/操作生命周期）；后续单文件候选构建、文件夹重扫和媒体组扫描只能消费或派生该 token，不接受 renderer 原始路径来重新授权。必须给出 token 创建、复用、失效、重试、Back、Close、sender destroyed 的完整矩阵。

### P1-2：单文件“权威候选”同样没有可验证的选择授权

设计 §16.1 让 renderer 先通过 `selectFileWithExtensions()` 获取字符串，再把任意 `{ filePath }` 交给 `build-single-file-import-candidate`。主进程的 stat/realpath/扩展名校验仍不能证明该文件就是对话框选中的文件，因此“renderer 不能伪造可信 candidate”的结论不成立。

修订要求：单文件选择和候选构建应由同一个主进程受信流程完成，或由选择器返回 opaque source token，再由候选构建 API 只接收 token。不得以 renderer 回传的绝对路径作为授权凭据。

### P1-3：`preflightImportConflicts` 签名缺少判定所需的 `pageResourceType`

报告 §9.4 给出的唯一签名是：

```ts
preflightImportConflicts(candidates, deps)
```

但其规则要求读取 `deps.resourceClassMap[pageResourceType]`，签名、依赖和状态中均没有把 `pageResourceType` 传入该函数。真实 `executeBatchImport(request, deps, saveData)` 是通过 `request.pageResourceType` 选择 descriptor，再读取 `descriptor.resourceClass.acceptedExtensions`。同时报告 §9.3 又写成使用 `getScanStrategy(...).extensions`，与 §9.4 及真实执行顺序不一致。

这不是实施者可以无歧义落地的契约，也无法完成报告所要求的 preflight/executeBatchImport 一致性测试。

修订要求：给出唯一、可编译的输入，例如 `preflightImportConflicts({ candidates, pageResourceType }, deps)`；逐条与 `executeBatchImport` 对齐 descriptor 缺失、`<folder>`、`*`、大小写扩展名、duplicateInDB、duplicateInBatch 的顺序，并明确复用同一纯分类原语，避免仅用两套测试比较两份复制逻辑。

### P1-4：全局 Back 丢弃未执行的 cleanup callback

设计 §6.3 规定 global 入口在 `selecting-source -> selecting-target` 时执行：

```ts
currentOp.context = null
currentOp.cleanupOnce = makeCO(null)
```

但又规定 Back 不运行 cleanup。这样旧 context 的 `onCleanup` 被直接丢弃，之后关闭或重新选目标也永远无法执行。真实调用方用 `onCleanup` 清理 `pendingFolderContext`；该设计违反报告自己的“cleanup 恰一次”不变式。

修订要求：区分“整个导入操作生命周期”与“当前目标页面 context 租约”。离开已解析目标时必须恰一次释放旧 context，再等待新目标并建立新的 context cleanup；或者保持同一 context 不允许回到目标选择。不能覆盖尚未执行的 once callback。测试必须覆盖 A→Back→B→Close、A→Back→B→Confirm、连续换目标、cleanup 抛错四条链。

### P1-5：分组步骤不是无副作用的“建议”，当前设计会提前导入并写库

报告 §15.1 明确保留现有 `mediaGroupStartScan/mediaGroupConfirmCandidates` 流程，并把确认分组定义为独立提交点。真实 `media-group-confirm-candidates` 不只是保存分组：它会为未导入候选创建 StorageBinding、构造资源 payload，并在事务中调用 `applyPreparedImportTx` 创建资源和媒体组；现有 `BatchImportGroupingStep.vue` 成功后还会 `emit('close')`。

因此当前设计中的“分组建议”实际可能在普通 `executeBatchImport` 之前完成资源导入并关闭流程；其后“取消批量导入不回滚分组”意味着用户即使取消，资源也已经落库。报告 §17.5 关于“任何新路径不会触碰真实 database.db”的表述也与该真实写入链冲突。

修订要求：明确唯一产品语义并闭合调用顺序。推荐方案是扫描期只展示/编辑分组草案，不写库；`executeBatchImport` 成功后再以已创建/已存在的权威 resourceId 确认分组，或在一个明确的最终提交阶段协调两次事务和部分失败摘要。若坚持“确认分组即独立导入”，UI、关闭行为、摘要、重复判定、取消语义必须明确改成独立流程，不能继续称其为批量导入中的建议步骤。

### P1-6：confirm 失败状态契约自相矛盾，会留下不可关闭的 importing 状态

状态图 §10.1 声称 `importing` 失败后回到 `selecting-candidates`；§6.4 却声称 confirm 除 rootPath 外“不变”。真实 coordinator 的 catch 只写 `importError/loading=false`，没有把 phase 从 `importing` 改回去，而 close/back 在 importing 都被拒绝。若按“confirm 不变”实施，失败后会困在不可关闭状态。

修订要求：明确修改 confirm 的失败转换、锁释放、cleanup 所有权及是否允许原候选重试；补充 saveData 抛错、StorageBinding 部分失败、onImported 抛错三种不同结果的状态与按钮行为，不能用一条互相矛盾的“语义不变”覆盖。

## 3. 已确认正确的方向

- 当前操作保存原始 `ResourcePageImportContext` 和深拷贝 `targetContext`，重试不再查询注册表，这一方向可以保留。
- 顶层 `scanWarnings[]` 独立进入 coordinator/UI，不伪造成 `candidate.warning`，方向正确。
- 新增真实 `selecting-source` 与 Back 状态、单文件和文件夹两种入口、重试不重新弹选择器，产品方向正确。
- 23B-02 必须解冻 coordinator 与最小类型/只读分类逻辑，MASTER-PLAN 的修订动机成立；但两条具体 IPC 和分组提交契约未通过，不得把当前报告登记为权威实施设计。

## 4. 验证与安全结果

- 设计报告存在，MASTER-PLAN/CURRENT-STATE 已同步到“等待验收”，但因本次不通过，需要 CURRENT-STATE 回写失败结论。
- 本轮按设计门禁未运行 tsc、定向测试、全量测试、Build 或 Electron；没有新增/修改 JS，`node --check` 不适用。
- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 数据库：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`，446464 bytes，UTC `2026-08-23T08:43:58.4133014Z`，与基线一致。
- 主 Backups：670 files / 65863680 bytes，与基线一致；`pet-data.json` 不存在。
- 未 commit、push、publish 或创建 PR。

## 5. 门禁结论

ACCEPT-093：**不通过。** 下一步仍是“批量导入扫描源选择、上下文安全重试与分组提交契约修订设计”，只修设计，不实施；修订通过前不得进入 23B-02 返工实现或 23B-03。
