# 第23阶段｜批量导入会话撤销作用域与终态回执一致性修订 Codex 独立验收

- 验收编号：ACCEPT-098
- 日期：2026-08-24
- 结论：**不通过**
- 性质：只读设计门禁；未实施 23B-02，未进入 23B-03

## 1. 已关闭且可保留

- 普通 Close、source 级联撤销和 sender destroyed 已拆成 `revokeDraftSession`、`revokeBySource`、`deleteBySender` 三个清晰作用域；普通关闭不再误伤同 sender 其他操作。
- DraftSession 新增 expired tombstone；正常保留期内 TTL 结果统一为 `DRAFT_SESSION_EXPIRED`。
- handler 已检查 `finishCommitConsumed` 与三类 `finishCommitFailed` 回执；成功 CAS 失败时不广播、不补偿删除已提交数据库资源。
- 纯输入形状校验与权威 session 校验已拆分，并以无 await 的 inspect→validate→beginCommit(revision) 固定顺序执行。
- ACCEPT-097 四个直接问题的主体方向均已关闭。

## 2. 阻断项

### P1：权威 session 校验重新信任扫描时 `alreadyGrouped`，破坏 fresh resolution

`validateConfirmAgainstSession` 在 fresh DB resolution 之前直接执行：

```js
if (intM.alreadyGrouped) {
  failures.push({ candidateId: m.candidateId, code: 'RESOURCE_ALREADY_GROUPED' })
  continue
}
```

`intM.alreadyGrouped` 是扫描时快照。前序候选契约已明确：DB 行删除、路径变化、扫描后取消分组、扫描后被其他流程分组，都必须由提交时 `resolveExistingResourcesFresh` 和事务内权威查询决定，不能沿用旧 `alreadyGrouped/existingReference`。

当前设计会使“扫描时已分组、提交前已取消分组”的合法成员在 fresh resolution 之前被错误拒绝，令既定测试“已取消分组读取当前 media_group_members”不可达。反方向“扫描时未分组、提交前后来被分组”才应由 fresh/事务检查拒绝。

修订必须规定：session 校验只验证 candidate 归属、选择唯一性、角色字面量和 detected identity 兼容；不得用扫描快照的 `alreadyGrouped` 或 `existingReference` 决定当前数据库状态。提交资格、当前引用和当前分组状态统一由 fresh resolution 与事务内权威检查决定，并补足旧 true→当前 false、旧 false→当前 true 两个方向测试。

### P1：容量上限允许提前淘汰 tombstone，再次破坏 TTL 唯一错误码

报告先承诺 expired tombstone 在 10 分钟保留期内唯一返回 `DRAFT_SESSION_EXPIRED`，但 `enforceSessionCountCap` 又允许在 `MAX_SESSIONS=40` 时提前淘汰“最早的终态 tombstone”，并明确承认此时会返回 NOT_FOUND。

40 个会话不是不可达的理论状态。容量压力若可改变同一个 pending commit 的公开生命周期错误码，则 T-04 的“唯一 EXPIRED”仍不成立。

容量控制必须在创建新 session/source 时拒绝或只删除已经超过 `tombstoneUntil` 的记录，不能提前删除尚在承诺保留期内的 revoked/expired/consumed/failed tombstone。需要给出稳定的容量错误码或复用明确的资源耗尽错误，并增加“40 个保留期内 tombstone + pending expired commit”的测试，仍须得到 EXPIRED。

### P2：测试表存在损坏文字

T-02 的唯一预期包含 `A\to` 的损坏字符，应修正为明确的 `A → revoked`。这不单独构成安全阻断，但最终实施契约不应保留不可复制的测试文字。

## 3. 安全核对

- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`
- `origin.pushurl=DISABLED`；`push.default=nothing`
- 数据库：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC mtime `2026-08-23T08:43:58.4133014Z`
- 主 Backups：670 files / 65863680 bytes；`pet-data.json` 不存在
- 用户素材删除、既有未通过的 23B-02 实现、`src/fun-ui` 脏状态和三套 D 主题视觉基准保持原样。
- 本轮未运行 tsc/测试/Build/Electron，未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash；`git diff --check` 通过。

## 4. 结论

ACCEPT-097 四项问题的主体已经关闭，但新设计重新引入扫描快照 `alreadyGrouped` 作为提交门禁，并以容量上限破坏 expired tombstone 的稳定返回，因此 **ACCEPT-098 不通过**。不得实施 23B-02，不得进入 23B-03。

下一唯一任务：**第23阶段｜批量导入新鲜分组状态与过期回执确定性修订**。只读删除扫描快照分组门禁、固定容量策略与测试；不得再次改写已经关闭的撤销接口、CAS、扩展策略或 UI。
