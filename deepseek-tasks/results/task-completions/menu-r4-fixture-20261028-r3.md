# R5 favorite 多挂载夹具修正回执

- deliveryId：`52cbc36a-1a14-4185-a1f7-35c18fd7a31c`
- taskId/owner：`/root/menu_r4_fixture`（协作子任务）
- sourceThreadId：子任务未暴露独立 threadId；未创建 standalone task
- parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`
- completedAt：2026-10-28 23:09 Asia/Shanghai
- stopWrites：`true`
- scope：仅 APP/N `src/tests/desktop-rebuild/all-resource-context-menu-favorite.spec.ts`
- facts：R5 sidebar 查找失败与三次同用例挂载不一致的 FilterSidebar 策略相符；Vue Test Utils mount 替换模块级 VNode transformer，后续 VNode 使用最近配置。三次挂载现均显式使用真实 FilterSidebar，helper 经 sender 根 DOM 定位，真实 include click 保留。业务断言未删减或 mock。
- verification：仅静态源审、原始失败报告阅读及 APP/N 文本相等核对；未运行任何门禁。是否消除 R5 失败待 Terra 复验。
- report/errors：`deepseek-tasks/results/menu-r4-fixture-20261028-report.md`、`deepseek-tasks/results/menu-r4-fixture-20261028-errors.md`（R3 追加）
- prior receipts：R1、R2 保持未改。

