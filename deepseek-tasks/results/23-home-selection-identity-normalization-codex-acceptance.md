# 第23阶段｜首页选择身份规范化与测试范围收口 Codex 独立验收

- 验收编号：ACCEPT-070
- 日期：2026-08-23
- 结论：**不通过**
- 门禁：不得进入首页右栏基础资源详情；不得 commit、push 或上传 GitHub。

## 1. 已确认关闭的 ACCEPT-069 阻断

- `useHomeSelection` 已复用 `normalizeResourceType` / `createResourceReference`，合法别名归一，未知类型及 `folder`/`mediaGroup` 容器文本被拒绝，三类实体相同文本 ID 不再碰撞。
- `select()` 已先走 `parseHomeSelectionReference(value: unknown)`，dispose 后畸形输入不抛异常、不恢复 current、不递增 generation。
- 推荐的跨 kind 冲突矩阵以及 reference/fallback 不一致检查已经接入；真实 HomePackageCard 与 RecommendationSection 入口测试保留。
- `home-recommendations-ui.spec.ts` 已纳入范围，实际类型逃逸已清理；四文件类型门禁运行通过。

## 2. 剩余阻断

### P1：合法 reference-only 推荐命中被误判为不完整 fallback

`RecommendationHit.pageId` 在 `src/types/recommendation.ts` 中是所有 kind 共用的必填字段，`reference`、`resourceType` 和 `resourceId` 则是可选字段。

但 `src/pages/HomeView.vue:289-300` 的 `fallbackPresent` 使用：

```text
nonEmpty(resourceType) || nonEmpty(resourceId) || nonEmpty(pageId)
```

因此只要 resource 命中携带合法 `reference`，其必填顶层 `pageId` 就会让 `fallbackPresent=true`；即使顶层 `resourceType/resourceId` 都不存在，代码仍调用 `createResourceReference(undefined, undefined, pageId)` 并返回 null。于是以下由真实 `RecommendationHit` 类型允许、且实施报告明确声称应支持的“合法 reference 或合法 fallback”输入会被错误拒绝：

```ts
{
  kind: 'resource',
  pageId: 'games',
  reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' },
  resourceType: undefined,
  resourceId: undefined,
}
```

当前 44 例没有覆盖 reference-only；现有“一致性允许”两例都由 `makeHit()` 默认同时提供顶层 `resourceType/resourceId`，所以没有发现该分支回归。

正确边界应区分：

- `reference` 有效且顶层 resourceType/resourceId 都缺失：允许，但仍校验共享顶层 pageId 与 reference.pageId 一致。
- 顶层 resourceType/resourceId 任一出现：视为 fallback 已开始提供；必须三项完整并与 reference 规范化后一致，否则 fail-closed。
- 只有 fallback、没有 reference：三项完整合法时允许。

### P2：两处过时导航注释仍未收口

- `src/pages/HomeView.vue:684-687` 仍写“推荐卡片点击导航”。
- `src/tests/recommendation-ui/home-recommendations-ui.spec.ts:127` 的 describe 仍写“首页卡片点击导航”。

实际行为与断言已经改成统一选择链。它们不是本次主要失败原因，但与报告“注释已同步”的声明不一致，应随极小返工一并修正。

## 3. 独立验证

- TypeScript：`npx tsc --noEmit --pretty false` -> exit 0，0 diagnostics。
- 定向：4 files / 70 passed / 0 failed。
- 全量：276 files passed；5472 passed / 4 skipped / 0 failed（5476 total）。实施报告记录的 4 个计时失败在本次独立运行中未复现。
- Build：exit 0；940 modules；6.07s。
- Electron smoke：PASS；Electron 29.4.6，preload 235 keys，独立绝对临时根已清理，真实数据库指纹前后不变。
- `git diff --check`：exit 0，仅现有 LF/CRLF 提示。
- 本小批没有修改纯 `.js`，`node --check` 不适用。

## 4. 安全核对

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- origin：`https://github.com/klsdf/GreenResourcesManager.git`；pushurl=`DISABLED`；push.default=`nothing`。
- database.db：`165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC `2026-08-22T06:49:23.0632836Z`，完全匹配权威新基线。
- Backups：670 files / 65863680 bytes；最新文件与 mtime 不变。
- pet-data.json 不存在；Electron smoke 临时目录已清理；本轮没有修改桌宠冻结区。
- 工作树中受保护区域存在此前阶段的未提交修改，本次未覆盖、还原或据此宣称为本小批改动。
- 因验收不通过，没有 commit、修改 remote 或上传 GitHub。

## 5. 决定

ACCEPT-069 的三个原始阻断大体已关闭，但 reference-only 是公开类型允许的合法资源命中，当前实现会静默不打开右栏，属于选择入口契约缺口。下一唯一任务为：**第23阶段｜首页推荐 reference-only 身份兼容与注释收口**。
