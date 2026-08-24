# 第23阶段｜受信批量导入扫描、冲突分组与原子提交实现 Codex 独立验收

- 验收编号：ACCEPT-100
- 日期：2026-08-24
- 结论：**不通过**
- 范围：23B-02 实现；不得进入批量导入元数据、Tag 与结果摘要

## 1. 已独立验证且可保留

- 主进程页面策略、opaque source token、DraftSession 基础 CAS/store、fresh DB resolution、companion 准备与 T2 事务的主体代码已经落地。
- TypeScript：`npx tsc --noEmit --pretty false` exit 0，0 diagnostics。
- 定向测试：8 files / 292 passed。
- Build、Emoji 门禁、9 个新增/修改 JS 的 `node --check`、`git diff --check` 均通过。
- Electron smoke PASS：真实窗口、页面、242 个 preload API、临时数据根与清理均成立。
- 全量测试：287 files passed、1 file failed；5775 passed、2 failed、4 skipped。两项失败是未修改推荐模块的 PERF-03/PERF-12 墙钟预算；恢复 Node ABI 后隔离复跑该文件 14/14 passed。这不是本轮不通过的主因，但全量单次结果仍不是 0 failed。

## 2. 阻断项

### P1：用户可见分组开关仍走旧写入链，新 DraftSession 提交链与用户选择脱节

`src/components/batch-import/BatchImportGroupingStep.vue` 仍执行：

1. `mediaGroupSelectScanRoot()`；
2. `mediaGroupStartScan({ pageId, rootToken })`；
3. `mediaGroupConfirmCandidates(...)`。

该旧链会重新选择扫描根，并能在批量导入 T1 之前直接创建 StorageBinding、资源与媒体组。它没有消费本次受信 source token/DraftSession。

与此同时，`useBatchImportCoordinator.ts` 在受信扫描后自动创建 `groupDraft`，并在普通导入后通过 `buildDraftConfirm(state.groupDraft)` 自动提交建议成员；它不读取 `recognizeAndGroup`、`mgSelectedMap` 或 `mgOverriddenRoles`。因此：

- 用户关闭“识别并分组”时，新 T2 仍可能自动建组；
- 用户在旧面板取消成员或修改角色，不会传给新 `mediaGroupCommitDraft`；
- 用户若在旧面板点击确认，旧链与新链可能分别尝试写组；
- source token 的受信边界在实际可见分组交互中没有成为唯一入口。

必须删除批量导入工作流对旧 scan-root/confirm-candidates 链的使用，把同一个 `groupDraft.groups`、成员选择和角色覆盖展示给用户，并只在 T1 成功后把用户确认结果提交给 `mediaGroupCommitDraft`。关闭分组选项必须保证零 T2 调用。

### P1：Close 与 source TTL 的生产接线不符合已批准的三作用域/EXPIRED 契约

- `revokeDraftSession` 没有任何生产调用；coordinator `close()` 只调用 `importSourceRelease`，后者执行 `revokeSource + revokeBySource`。普通 Close/ESC/遮罩没有走“仅撤销当前 draft”的作用域。
- `expireBySource` 只有定义和导出，没有生产调用。
- 父 source TTL 到期时，`assertCommitStillAuthorized` 调用 `expireSource` 后返回 `DRAFT_SESSION_REVOKED`，没有把子 draft 迁移到 expired tombstone。

独立直接复现结果：

```json
{"auth":{"ok":false,"code":"DRAFT_SESSION_REVOKED"},"sessionState":"committing","parentReason":"expired"}
```

获批契约要求父 source TTL 后 pending draft 唯一返回 `DRAFT_SESSION_EXPIRED`，并保留 expired tombstone。必须增加单 draft revoke IPC/预加载类型并把普通 Close 接到它；Back/reselect/source release 才使用 source 级联撤销；source expiry 必须调用 `expireBySource`。

### P1：beginCommit 后的同步文件复核失败没有 CAS 收尾，session 永久残留 committing

`electron/ipc/media-group-handlers.js` 在 `beginCommit` 成功后，事务前同步 `realpathSync/statSync/fingerprint/isPathInsideRoot` 复核的失败分支直接 `return fail(...)`，没有调用 `finishCommitFailed`。这会使 DraftSession 保持 `committing`，后续重放只能得到 `DRAFT_SESSION_COMMITTING`，与“T2 失败进入 failed 终态”的契约冲突。

所有 `beginCommit` 之后、事务提交之前的失败出口都必须统一检查 `finishCommitFailed` 回执；若 CAS 已被 revoke/expire/delete/stale 改变，则生命周期错误优先。不得只修一条 FILE_CHANGED 分支。

### P1：DraftSession 容量错误在 renderer 被吞掉

`startGroupDraftScan()` 对全部失败统一返回 `null`；`DRAFT_SESSION_CAPACITY_EXCEEDED` 没有进入 `state.scanError/importError`，renderer 只映射了 source token 容量。获批的稳定 DraftSession 容量错误因此在真实界面不可见。

必须保留结构化失败结果并映射为“当前导入会话过多，请关闭其他导入流程后重试”，且不得把容量满误当成“无分组建议”。

## 3. 测试与范围问题

- 新 spec 标题声称覆盖 T-01～T-10，但实际没有 T-04、T-05、T-07：缺少 session TTL pending、父 source TTL pending、成功事务后 `finishCommitConsumed` stale 的真实 handler 断言。
- 缺少“同步 TOCTOU 失败后 session=failed”“Close 只撤销当前 draft”“分组开关关闭零 T2”“成员取消/角色覆盖进入新 commit payload”“旧媒体组确认 IPC 在批量导入 UI 不可达”“DraftSession 容量错误可见”等集成测试。
- 本轮新增了 `a:any`/`desc:any`/`window as any`，违反任务的无新增 any 约束。
- `public/preload.js` 不在原批准白名单内；实施报告以同步镜像为由直接扩大范围，而提示词要求遇到白名单扩大先停止说明。该镜像若为真实运行合同所必需，可在返工报告中给出真实构建/测试证据，但不得继续无记录扩展其他文件。

## 4. 安全核对

- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC mtime `2026-08-23T08:43:58.4133014Z`。
- Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 无 `grm-smoke-*`/`grm-cdp-*` 临时目录残留；Node ABI 已恢复。
- 用户素材删除、`src/fun-ui` 既有脏状态、桌宠冻结区和三套 D 主题视觉基准保持。
- 本轮未 commit/push/publish/PR，未修改 remote，未 reset/checkout/restore/clean/stash，未安装依赖。

## 5. 结论

23B-02 主进程主体已有可保留基础，但用户实际交互仍连接旧写入链，且 source TTL、Close 作用域、post-begin 失败终态和容量提示均未闭合，因此 **ACCEPT-100 不通过**。

下一唯一任务：**第23阶段｜批量导入分组确认链与会话终态修复**。只关闭以上阻断，不进入批量导入元数据、Tag 与结果摘要。
