# 第23阶段｜分类父子层级数据契约与迁移008仓储落地 Codex 独立验收

- 验收编号：ACCEPT-108
- 日期：2026-08-25
- 结论：**不通过**
- 验收对象：`23-category-parent-hierarchy-contract-migration-implementation-report.md` 及实际工作树

## 1. 结论

迁移 008、repository 层级门禁、宽树算法、错误优先级、删除提升和运行测试主体均通过检查，但本批仍有三项可复现阻断，不能进入「分类中心工作区外壳与数据加载状态收口」。不得 commit 或 push 当前实现。

## 2. 阻断项

### P1-1：CategoryRecord.parentId 被错误弱化为可选字段

- ACCEPT-107 通过的权威设计明确要求 `CategoryRecord` 新增 `parentId: string | null`；repository 的 `rowToRecord` 也确实始终输出该字段。
- 实际 `src/types/category.ts` 却声明为 `parentId?: string | null`，并以兼容旧测试夹具为理由允许字段缺失。
- 这使迁移后的权威记录契约无法在 TypeScript 层保证，后续树投影仍被迫处理一个生产端不会产生的“字段缺失”状态，属于以放宽接口绕过夹具更新。
- 必须改为必填 `parentId: string | null`，并给所有真实 `CategoryRecord` 测试构造器补 `parentId: null` 或真实父 id；不得用断言、`Partial` 扩大、`any` 或再次改回可选逃避。

### P1-2：新增宽树测试泄漏数据库连接和临时目录

- `category-repository.spec.ts` 第 723、830 行使用 `openDb().prepare(...).get()`，没有保存并关闭连接。
- Windows 下 `afterEach` 的 `tmp.cleanup()` 因数据库仍被占用而静默失败；helper 只 `console.warn`，测试仍显示通过。
- 当前系统 TEMP 中有 39 个当日 `grm-test-*` 残留；Codex 的两轮验收测试稳定各新增 2 个，共新增 4 个，目录内均含 `test.db`。
- 实施报告“临时探针全部清理、无残留”的结论不成立。
- 两处查询必须使用 `const db=openDb(); try {...} finally { db.close() }`，并增加针对本 spec 运行前后 `grm-test-*` 集合不增长的可重复证明。修复后只清理本轮确认的 `grm-test-*` 测试目录，不得删除其他路径。

### P2：新增测试引入禁止的 `as any`

- `category-i18n-contract.spec.ts` 新增层级错误键测试使用 `(categories as any).errors[code]`。
- 本批提示词明确禁止新增 `any`。该新增命中必须用可索引的明确错误字典类型或 `keyof` 收窄消除，不能改成另一种类型逃逸。

## 3. 范围审计

- 三个白名单外测试改动（migration-004 注册数量、category-allowed-types 错误码数量、migration-005 真实 v4 夹具）均是注册 008 后的必要事实联动，内容本身没有发现行为回退；返工时明确把这三文件纳入窄白名单即可，不要求回退。
- 应用 UI、preload、App.vue、GenericResourceView、主题与桌宠未修改；`src/fun-ui` 既有脏状态保持。

## 4. 独立运行结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics；但它未发现必填契约被人为弱化。
- JS `node --check`：category-repository、migrations/index、migration 008 三个文件全部通过。
- 定向测试：15 files / 408 passed / 0 failed。
- 全量测试：290 files / 5863 passed / 4 skipped / 0 failed。
- Build：通过，989 modules，6.08s。
- Emoji 门禁、`git diff --check`：通过。

## 5. 数据和 Git 安全

- HEAD 保持 `110debbeac686d1ea121b9b6f93fa795f71f268b`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 database.db 前后完全一致：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC `2026-08-23T08:43:58.4133014Z`。
- Backups：670 files / 65863680 bytes；pet-data.json 不存在；桌宠冻结区零改动。
- 因验收不通过，本轮未 commit、未 push。

## 6. 下一唯一任务

**第23阶段｜分类层级必填类型契约与测试数据库连接泄漏修复**

只关闭上述三项问题并重新运行完整门禁；不得开始 Round 23C 批 2。
