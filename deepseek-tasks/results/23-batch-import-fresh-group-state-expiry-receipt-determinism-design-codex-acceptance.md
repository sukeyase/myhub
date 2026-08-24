# 第23阶段｜批量导入新鲜分组状态与过期回执确定性修订 Codex 独立验收

- 验收编号：ACCEPT-099
- 日期：2026-08-24
- 结论：**通过**
- 性质：只读设计门禁；本轮未实施 23B-02，未进入 23B-03

## 1. 独立验收范围

独立阅读第七轮候选报告，并与 ACCEPT-098、第五/第六轮契约、CURRENT-STATE、MASTER-PLAN 和当前工作树交叉核对。本轮只判断设计是否已经闭合到可实施状态；按只读设计门禁未运行 TypeScript、测试、Build 或 Electron，未修改生产代码与测试代码。

## 2. 通过依据

### 2.1 扫描快照不再决定提交时数据库事实

- `validateConfirmAgainstSession` 已删除扫描快照 `intM.alreadyGrouped` 门禁，也不再使用旧 `existingReference`/`alreadyImported` 判断当前资源、引用或分组状态。
- session 阶段只校验候选归属、选择唯一性、角色字面量、`detectedResourceType` 兼容、组规模和 main 数量。
- 当前资源命中、当前权威引用与当前分组状态统一交给 `resolveExistingResourcesFresh`，并由 `commitPreparedDraftImportAndGroupsTx` 在同步事务内复核。
- D-A～D-D 已覆盖旧 true→当前 false、旧 false→当前 true、旧引用行删除、扫描后新增同路径资源四个关键方向。

实施解释锁定：报告 §3 表中 `alreadyGrouped=true / fresh matches=任何 / currentlyGrouped=false` 的“允许提交”仅表示**不得在 session 校验阶段提前拒绝**；后续最终结果仍严格服从 fresh 的 `matches=0/1/>1` 和 main/companion 规则。它不表示 `matches=0` 的 main 可以成功建组。

### 2.2 容量压力不再破坏 tombstone 的稳定回执

- GC 只删除 `now > tombstoneUntil` 的终态记录；保留期内的 revoked/expired/consumed/failed tombstone 全部计入容量且不可提前淘汰。
- 清理安全过期记录后仍满载时，创建新 DraftSession/source token 分别稳定返回 `DRAFT_SESSION_CAPACITY_EXCEEDED`/`SOURCE_TOKEN_CAPACITY_EXCEEDED`，且不改变任何既有记录。
- 创建与容量检查位于同一无 await 同步段，不会因并发创建突破上限。
- CAP-A～CAP-E 覆盖满容量创建拒绝、pending committing 超时后唯一 EXPIRED、保留期结束后安全 GC、source 满载、容量压力下 Close 后唯一 REVOKED。

### 2.3 测试文字与继承契约一致

- T-02 已修正为“A → revoked；B 仍为 active 并可继续使用”。
- 第七轮报告无制表符、Unicode replacement character 或 NUL；不再接受“EXPIRED 或 NOT_FOUND”。
- 三作用域撤销、expired tombstone、成功/失败 CAS 回执、纯形状→权威 session→beginCommit(revision) 顺序、事务前再授权、无 await 同步事务段、扩展策略 literal 与跨类型 companion 等已关闭方向继续继承，未被第七轮重新发散。

## 3. 工作树与安全核对

- 最新交付范围是新增第七轮设计报告并同步 CURRENT-STATE/MASTER-PLAN；此前未通过的 23B-02 生产/测试改动仍保持脏状态，本轮没有把它们误认成已通过实现。
- 用户确认删除的 `disguise/`、`disguise - 副本/` 与 README 图片保持；`src/fun-ui` 既有脏状态和三套 D 主题视觉基准保持。
- `git diff --check` 通过。
- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC mtime `2026-08-23T08:43:58.4133014Z`，与当前基线一致。
- 主 Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 本轮未运行 tsc/测试/Build/Electron，未访问真实 SaveData，未安装依赖，未 commit/push/publish/PR，未改 remote，未 reset/checkout/restore/clean/stash。

## 4. 结论与下一任务

**ACCEPT-099 通过。** 第七轮关闭了 ACCEPT-098 的全部阻断，23B-02 的合并设计契约获准进入实施；这不代表当前既有 23B-02 代码已经通过验收。

下一唯一任务：**第23阶段｜受信批量导入扫描、冲突分组与原子提交实现**。只实施已经批准的 23B-02 合并契约；完成并经 Codex 独立代码验收前，不得进入“批量导入元数据、Tag 与结果摘要”。
