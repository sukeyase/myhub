# 第23阶段｜批量导入页面策略授权与跨类型分组资源落地契约定稿 Codex 独立验收

- 验收编号：ACCEPT-096
- 日期：2026-08-24
- 结论：**不通过**
- 性质：只读设计门禁；未实施生产代码，未进入 23B-03

## 1. 验收范围

独立阅读并对照：

- `results/23-batch-import-page-policy-cross-type-companion-commit-final-contract-design.md`
- 真实 `PRODUCTION_RESOURCE_CLASS_MAP`、各 ResourceClass `acceptedExtensions`
- `electron/ipc/media-group-handlers.js`
- `electron/database/media-group-repository.js`
- `electron/database/sqlite.js`
- `electron/services/storage-binding-service.js`
- 既有媒体组与批量导入测试契约

本轮只验收设计是否已足够精确、安全且可实施。按设计门禁约束，没有运行 TypeScript、测试、Build 或 Electron，也没有修改生产/测试代码。

## 2. 已关闭且可保留的设计方向

- 主进程 `PAGE_IMPORT_POLICY` 校验 `(pageId,pageResourceType)`，方向上关闭了 renderer 从选择入口扩大策略的问题。
- source capability 持有不可变 policy snapshot；DraftSession 原子创建、父子级联撤销、T2 失败终态、source selection 固定到 `dialog-handlers.js`、删除 `operationCapabilityId`，方向正确。
- T2 以 fresh DB resolution 复用 T1 已导入资源，并在缺失时创建 `singleImage/audio/other` companion，再复用 `applyPreparedImportTx` 原子建 companion 与媒体组，能够表达主视频+封面/字幕/音轨。
- 真实 `applyPreparedImportTx` 与 `createResourceRowTx` 接受 canonical identity（`video/singleImage/audio/other`），并为 companion 写入对应页面索引；本轮没有发现该复用方向的资源类型不兼容。

## 3. 阻断项

### P1：异步准备期间的撤销没有事务前门禁，旧请求仍可能写库

设计规定 commit 在入口同步把 session 从 `active` 置为 `committing`，随后依次执行 fresh resolution、`fs.promises.realpath/stat` 与异步 `createStorageBinding`，最后打开 T2 事务；同时状态机又允许 `active/committing → revoked`，cleanup 矩阵要求 Close、TTL、父 source revoke、sender destroyed 能撤销或删除 session。

但报告只写了入口 session 校验，没有规定每个异步边界结束后、尤其是**开启数据库事务之前**必须重新从权威 store 读取并校验：

- DraftSession 仍存在且状态仍为 `committing`；
- sender 仍匹配且未 destroyed；
- 父 source capability 仍存在、未过期、未 revoked，且仍与 session 绑定；
- 本次 commit attempt/generation 仍是当前唯一拥有者。

因此 Close、TTL、sender destroyed 或父 token revoke 若发生在 StorageBinding 等 await 期间，已取得局部 `session` 引用的旧 handler 仍可能继续进入事务写库。报告也没有定义 compare-and-set 终态：异步请求结束后可能把已经 `revoked` 的 session 覆盖成 `consumed` 或 `failed`。

修订必须给出明确原子契约：入口 `active → committing(attemptId)`；事务前 `assertCommitStillAuthorized(sessionToken, attemptId, senderId)`；仅当前 attempt 可执行 `committing → consumed/failed`；`revoked/deleted` 永远不可被完成回写覆盖。测试必须用可控 deferred StorageBinding/fresh resolver，在 await 中触发 Close、父 revoke、TTL、sender destroyed，断言零资源、零页面索引、零媒体组、无广播且状态不复活。

### P1：`CLASS_IMPORT_POLICY` 仍含占位符，不是可直接实施的最终契约

报告把下列四项写成注释占位符：

- `Image.extensions: [/* manga acceptedExtensions */]`
- `Manga.extensions: [/* manga acceptedExtensions */]`
- `Novel.extensions: [/* novel acceptedExtensions */]`
- `Website.extensions: [/* website acceptedExtensions */]`

这与“主进程不可导入 renderer TypeScript、策略表必须精确、测试锁定完全一致”的目标冲突。真实值已经可从当前代码确定：Manga/Image 为 `.zip/.rar/.7z/.cbr/.cbz/.pdf/<folder>`；Novel 为 `NOVEL_IMPORT_EXTENSIONS` 当前 12 项；Website 为 `.url/.webloc/.html/.htm`。修订报告必须列出所有 literal 值，并说明主进程策略与 renderer 单一事实来源如何防漂移；不能把关键授权白名单留给实施者猜测。

## 4. 安全与工作树核对

- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- `origin.pushurl=DISABLED`；`push.default=nothing`
- 数据库：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC mtime `2026-08-23T08:43:58.4133014Z`
- 主 Backups：670 files / 65863680 bytes
- `pet-data.json` 不存在
- 用户确认的 `disguise/`、`disguise - 副本/` 与两张 README 图片删除保持原样；此前未通过的 23B-02 生产/测试改动、`src/fun-ui` 脏状态保持原样。
- 未运行 npm install/npm ci，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash。

## 5. 结论与下一门禁

最终候选契约仍有可导致撤销后写库的生命周期竞态，并且主进程扩展名授权表尚未完整定稿，因此 **ACCEPT-096 不通过**。不得实施 23B-02，不得进入 23B-03。

下一唯一任务：**第23阶段｜批量导入异步提交撤销门禁与完整扩展策略契约补全**。只读修订当前报告，精确补齐事务前再授权、attemptId/CAS 状态转换、撤销竞态测试，以及四处扩展名 literal；其余已经收敛的架构不再扩写。
