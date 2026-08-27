# 第23阶段｜分类删除成功回执完整性与真实广播投影测试修复 Codex 独立重新验收

验收日期：2026-08-27
验收编号：ACCEPT-127
结论：**不通过。** ACCEPT-126 的两个行为阻断已经关闭，真实广播投影测试也成立；但新增测试文件引入两处明确的 `any` 类型逃逸，违反本轮硬门禁，且实施报告错误声称新增行零 any。不得进入批 10，不得 commit/push。

## 1. 已关闭的 ACCEPT-126 行为阻断

- `CategoryDeleteConfirmDialog` 已对删除成功回执逐字段 fail-closed：`removedMembers`、`removedPending`、`promotedChildren` 必须全部为有限、非负整数；data 缺失/null/数组、字段缺失、错误类型、负数、小数、NaN、Infinity 均保留对话框并按 DATABASE_ERROR 处理，不再发出 confirmed/close/conflict。
- `CategoryCenterView.handleDeleted` 已移除 `?? 0`，只消费经过守卫的真实 removedMembers/promotedChildren。
- `useCategoryMembers` 保持单一 categories-changed 订阅，将结构变化与 members 刷新分流；当前分类自身 delete 仍安全退出，父级或其他结构变化防抖递增 metaRefreshToken。
- `CategoryResourceView` 消费 metaRefreshToken 并复用既有 categoryGet generation、categoryId 和卸载门禁刷新元数据；父分类删除后，已打开子分类详情会重新读取提升后的 ancestors/parentId/version，不重复加载成员。
- 新投影测试真实挂载 App、HomeView、CategoryResourceView，捕获各自实际注册的广播回调；旧的主动 loader/mock 自证与文档空测试已移除。

## 2. 唯一阻断：新增测试使用显式 any

位置：`green-resources-manager/src/tests/round23-category-projection-consistency.spec.ts:303,306`。

```ts
const data: Record<string, any> = {}
save: (settings: Record<string, any>) => { ... }
```

该文件是本轮新增文件，因此两处都是新增类型逃逸，不属于历史遗留。任务明确禁止新增或使用 `any` / `as any`，实施报告 §5 却称“0 处实际类型逃逸”，与真实代码不符。

这不影响当前运行结果，但会削弱 App 设置存储夹具的静态契约。应最小改为 `Record<string, unknown>` 或等价明确结构；不得用 `as any`、`unknown as X`、`@ts-ignore`、`@ts-nocheck` 转移问题，不得改生产代码。

## 3. 独立工程门禁

- TypeScript：exit 0，0 diagnostics。
- 四个核心文件：4 files / 99 passed / 0 failed。
- 七个分类关联文件：7 files / 290 passed / 0 failed。
- 标准全量：299 files / 6215 passed / 4 skipped / 1 failed；唯一失败为 `recommendation-performance.spec.ts` PERF-12，实测 6009.59ms > 6000ms。用户确认当时正在运行游戏，且本批未触碰该模块，因此按主机负载造成的墙钟抖动处理。
- performance 隔离复跑：14 passed / 0 failed；该性能项不构成本轮阻断。
- Build：exit 0，1018 modules，9.71s；仅既有 Vite/Sass 警告。
- Emoji 门禁与 `git diff --check`：exit 0。
- 本批无 JavaScript 新增或修改，`node --check` 不适用。

## 4. 安全核对

- HEAD 与私人 `backup/main` 均保持 `3fe83dcf21e893ef353c8af8ec45021d79cacf7a`；因验收不通过未 commit、未 push。
- `origin.pushurl=DISABLED`、`push.default=nothing`。
- database.db 保持 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` / 450560 bytes / UTC `2026-08-25T20:28:11.5803442Z`。
- Backups 保持 670 files / 65863680 bytes；pet-data.json 不存在；四类 grm 临时项为 0。
- `src/fun-ui` 用户既有脏子模块保持；桌宠、后端、IPC、数据库零改动。

## 5. 裁定

行为修复可以保留，但类型门禁尚未关闭。ACCEPT-127 判定不通过。

下一唯一任务：**第23阶段｜分类广播投影测试设置存储类型收窄**。只修复新增测试第303、306行的显式 any，并更正报告与 CURRENT-STATE；禁止改生产代码或进入批 10。
