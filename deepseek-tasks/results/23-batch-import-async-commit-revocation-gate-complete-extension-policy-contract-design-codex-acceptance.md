# 第23阶段｜批量导入异步提交撤销门禁与完整扩展策略契约补全 Codex 独立验收

- 验收编号：ACCEPT-097
- 日期：2026-08-24
- 结论：**不通过**
- 性质：只读设计门禁；未实施 23B-02，未进入 23B-03

## 1. 验收范围

独立阅读并核对最新设计、ACCEPT-096、12 个真实 ResourceClass 的 `acceptedExtensions`、`PRODUCTION_RESOURCE_CLASS_MAP`、`getScanStrategy`、Novel 扩展名单一来源，以及真实媒体组 handler/repository、同步 better-sqlite3 事务和 sender lifecycle 结构。本轮是设计门禁，未运行 TypeScript、测试、Build 或 Electron；未修改生产/测试代码。

## 2. 已关闭且必须保留的内容

- ACCEPT-096 的事务前再授权方向已经关闭：入口 `active→committing(commitAttemptId)`，异步准备零写库，最终 `assertCommitStillAuthorized` 后进入无 await 的同步事务段。
- DraftSession 终态采用 attemptId compare-and-set，`revoked/consumed/failed/不存在` 不被旧 attempt 覆盖，方向正确。
- 12 个 `CLASS_IMPORT_POLICY` 扩展名 literal 已完整列出。独立对照真实 Game、Software、Manga/Image、SingleImage、Video、Anime、Novel、Audio、AudioFolder、Website、Other 后，顺序、大小写、点号、`*` 与 `<folder>` 一致。
- renderer↔main 防漂移测试、deferred 异步竞态测试、同步 better-sqlite3 不可插入段和“不用补偿性删除真实资源”的方向可保留。

## 3. 阻断项

### P1：Close 与 sender destroyed 共用 `revokeBySender`，状态和作用域自相矛盾

状态表和最小接口规定 `revokeBySender(wcId)` 只用于 sender destroyed，并直接删除该 sender 的全部 DraftSession；删除后提交只能得到 `DRAFT_SESSION_NOT_FOUND`。但 cleanup 矩阵把普通 Close/ESC/遮罩写成“`revokeBySender`（或 `revokeBySource`）→ revoked”，T-REV-01 又明确调用 `revokeBySender(senderId)`，却要求 `DRAFT_SESSION_REVOKED` 且 session 仍为 revoked。

三者不可能同时成立，而且普通关闭一个导入流程若按 sender 维度删除，会误伤同一窗口中其他操作的会话。必须拆开：普通 Close/Back/reselect 使用 token/source 范围撤销并保留 revoked 终态；只有 `webContents destroyed` 才按 sender 删除全部会话并返回 NOT_FOUND。测试调用和预期必须完全一致，不允许“或”。

### P1：TTL 对外结果仍不稳定

状态表规定 `evictExpired` 删除记录，错误码表要求过期返回 `DRAFT_SESSION_EXPIRED`，T-REV-03 又允许 `DRAFT_SESSION_EXPIRED` **或** `DRAFT_SESSION_NOT_FOUND`。同一提交会因定时器与 promise 恢复顺序进入不同 renderer 分支，与“7 个稳定错误码、每码独立断言”冲突。

必须选择确定策略，例如有限期 expired tombstone 或统一过期映射；明确主动 assert、定时 evict、父 source 过期和之后重放分别返回什么，并发测试只能断言一个错误码。

### P1：成功 CAS 结果未检查，伪代码仍可能广播成功

正文规定 `finishCommitConsumed` 理论上返回 stale 时停止广播、记录内部错误并返回失败，但 handler 伪代码不检查返回值，下一行无条件 `doBroadcast(...)` 并返回 `ok:true`。最终伪代码必须检查 CAS；失败时不广播、不补偿删除数据库资源，并返回明确内部一致性错误。

异步准备失败时的 `finishCommitFailed` 也应检查结果：若 await 期间已经 revoke/delete，响应必须采用权威 lifecycle 错误，而不是继续返回较早的 StorageBinding/fingerprint 错误。

### P2：会话相关输入校验出现在取得 session 之前

`validateDraftConfirmShape(input.confirmed)` 的注释声称验证 `groupCandidateId∈session`、`candidateId∈group` 和角色兼容，但 handler 此时尚未取得 session，函数也没有 session 参数。必须拆成纯输入形状校验和基于权威 session 的成员/角色校验，并规定后者与 `beginCommit` 的同步顺序及失败终态。

## 4. D 主题新增视觉基准复核

本轮同时完成并逐图复核三套新增 D 主题目标图与文字规格：

- `d-categories-target-v1.png` + `d-categories-target-v1-text-spec.md`（240 行）
- `d-resource-library-target-v1.png` + `d-resource-library-target-v1-text-spec.md`（244 行）
- `d-batch-import-target-v1.png` + `d-batch-import-target-v1-text-spec.md`（268 行）

三套图片均为 1672×941；文字规格包含逐区坐标、阅读顺序、玻璃层级、真实职责映射、交互/空错加载状态、四档响应式转译、禁止误读和实施自检。视觉资产组验收通过，可作为 DeepSeek 无法识图时的文字替代基准；它不改变 23B-02 的代码准入状态。

## 5. 安全核对

- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- `origin.pushurl=DISABLED`；`push.default=nothing`
- 数据库：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC mtime `2026-08-23T08:43:58.4133014Z`
- 主 Backups：670 files / 65863680 bytes；`pet-data.json` 不存在
- 用户素材删除、此前未通过的 23B-02 生产/测试改动及 `src/fun-ui` 脏状态保持原样。
- `git diff --check` 通过；未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash。

## 6. 结论与下一门禁

ACCEPT-096 的原始两类缺口已基本关闭，但撤销接口作用域、TTL 稳定错误和 CAS 广播伪代码仍互相矛盾，因此 **ACCEPT-097 不通过**。不得实施 23B-02，不得进入 23B-03。

下一唯一任务：**第23阶段｜批量导入会话撤销作用域与终态回执一致性修订**。只读修订上述三项 P1 与一项 P2；不得重新扩写页面策略、跨类型 companion、fresh resolution 或 UI 架构。
