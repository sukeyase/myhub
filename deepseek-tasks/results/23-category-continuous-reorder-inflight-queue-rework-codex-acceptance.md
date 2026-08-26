# 第23阶段｜连续排序队列飞行项隔离与乐观基线修复 Codex 独立重新验收

验收日期：2026-08-27
验收编号：ACCEPT-124
结论：**不通过。** ACCEPT-123 的飞行项覆盖、乐观基线和 `zoneClass` 类型问题已经关闭，但移动会话仍会把不完整或身份错误的 `ok:true` 成功响应当作权威数据提交，违反本批既有“无效返回结构必须回滚”契约。不得进入删除提升或 Electron 整体验收，不得 commit/push。

## 1. 已关闭的 ACCEPT-123 阻断

- `inFlight` 与 `pending` 已分离，成功只完成当前飞行身份，不再覆盖/shift 飞行期间加入的操作。
- pending 保存语义操作，发送时从最新 `lastCommitted` 重算；连续反向、同方向、乐观边界、reorder→moveParent、moveParent→reorder、成功后失败、首项失败、冲突和 dispose 的新增真实测试成立。
- `pendingCount` 采用 inFlight + pending 的明确口径。
- `zoneClass` 已改为 `Record<string, boolean>`，真实 DOM active/illegal class 回归通过。
- Codex 独立运行新增文件：58 passed / 0 failed；上轮“飞行中 B 下移再上移只发一次”的确定性问题不再复现。

## 2. 新阻断

### P1：畸形成功响应被接受并覆盖权威分类全集

位置：`green-resources-manager/src/composables/useCategoryMoveSession.ts:185-197,233-246`。

`isValidReorderResult` 目前只确认：

- `result.ok === true`；
- `data.categories` 是数组；
- 每个元素具有字符串 `id`。

它没有验证：

- 返回 ID 集合与提交前权威全集完全一致；
- 数量一致、无重复、无缺失、无额外 ID；
- 每一项满足真实 `CategoryRecord` 必填结构；
- version、sortOrder、parentId、kind 等关键字段类型有效。

Codex 独立最小 Vitest 探针让 reorder 返回：

```ts
{ ok: true, data: { categories: [{ id: originalFirstId }] } }
```

正确行为应按 `DATABASE_ERROR/reorder` 回滚到原三项权威列表。实际行为是把该响应判为成功、零错误提示，并由 `applyReorderSuccess` 将 `lastCommitted`、`store.categories` 和显示列表缩成一个残缺对象。探针失败信息为：期望 `onFailure('DATABASE_ERROR', 'reorder')`，实际调用次数 0。临时探针已清除。

`isValidMoveResult` 同样只验证返回对象有字符串 id，没有验证返回 id 等于正在移动的 categoryId，也没有验证完整 CategoryRecord。若主进程返回另一个分类或残缺对象，会被当作成功；`applyMoveParentSuccess` 可能不更新目标分类，却继续处理 pending，并使用旧版本形成后续冲突或错误乐观状态。

这不是要求 renderer 重做 repository 校验，而是对 IPC 成功封套做最小、确定性的权威响应身份与结构验证。实施报告明确声称“无效返回结构一律回滚”，现有测试只覆盖 `data.categories` 整体缺失，未覆盖数组存在但集合/记录非法。

## 3. 独立门禁

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 新增批次测试：58 passed / 0 failed。
- 规定相关组合：16 files / 504 passed / 0 failed。
- 标准全量：298 files / 6152 passed / 4 skipped / 0 failed，exit 0；本次 recommendation performance 全部通过。
- Build：exit 0，1018 modules，7.11s；只有既有 Sass/Vite 警告。
- Emoji 与 `git diff --check`：exit 0。
- 本批无 JavaScript 新增或修改，`node --check` 不适用；生产新增差异没有 any、as any、unknown as、`@ts-ignore` 或 `@ts-nocheck`。

## 4. 安全核对

- HEAD 保持 `b68c498ea6fcc6c22c391e7659ece88037a072dc`；`origin.pushurl=DISABLED`、`push.default=nothing`。
- 真实数据库严格匹配 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` / 450560 bytes / UTC `2026-08-25T20:28:11.5803442Z`。
- 主 Backups 严格匹配 670 files / 65863680 bytes；`pet-data.json` 不存在。
- `%TEMP%` 下 `grm-test-*`、`grm-smoke-*`、`grm-cdp-*`、`grm-probe*` 终态均为 0；Codex 临时探针不存在。
- `src/fun-ui` 用户既有脏子模块原样；桌宠冻结区零改动。
- 因不通过未 commit、未 push；私人 `backup/main` 仍为 `b68c498ea6fcc6c22c391e7659ece88037a072dc`。

## 5. 裁定

连续操作状态机返工方向正确并关闭 ACCEPT-123，但成功响应缺少全集身份与记录结构校验，会让畸形响应直接破坏页面权威状态。常规测试和 Build 全绿不能覆盖该确定性缺口，因此 ACCEPT-124 判定不通过。

下一唯一任务：**第23阶段｜分类移动会话权威响应完整性与身份校验修复**。只修复成功封套验证及对应回归；不得进入删除提升、Electron 整体验收或后续阶段。
