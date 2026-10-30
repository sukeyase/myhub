# 2026-10-31 Reader R3 修后首次复验

- owner：`/root/terra_oct31_combined_gate`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`。
- 状态：`FIX_REQUIRED_TEST_ORACLE / BUILD_NOT_RUN`。

## 准入与结果

读取 `oct31-fixture-types-fix-20261031` R2 报告/回执；按 main ACTIVATE 只比较最新同步的一叶 `src/tests/media-group-novel-action-owner.spec.ts`，APP/N 字节相同，证据为 `terra-oct31-r3-20261031-leaf.json`。在受控 TEMP 根预先列出五份完整 spec，计划为 `terra-oct31-r3-20261031-plan.json`。其他相关叶沿用 R2 停写时的 30 叶一致性证据；该结论有时间边界，并非全树对比。

在 N 直接执行 `node node_modules/typescript/bin/tsc --noEmit --pretty false`，2026-10-30T17:49:11.666Z–17:49:29.180Z，exit 0，首日志为空。随后一次 Vitest 五文件运行，2026-10-30T17:49:44.397Z–17:49:53.487Z，exit 1：**4 文件通过、1 文件失败；34 测试 33 通过、1 失败、0 pending**。

| 文件 | 通过 / 失败 |
| --- | --- |
| resource-reader-action-contract | 10 / 0 |
| media-group-novel-action-owner | 9 / 1 |
| desktop-rebuild/folder-current-exit-owners | 3 / 0 |
| desktop-rebuild/grv-text-reader-exit-owner | 8 / 0 |
| desktop-rebuild/folder-menu-expand-inline | 3 / 0 |

曾被 session 身份故障挡住的 EPUB 访问记录、PDF 旧 ACK 的受控断言已到达并通过；新增的 EPUB CFI 保存与关闭后 owner 移除也通过。媒体组 9 项已越过订阅夹具前置，并通过其各自受控断言，包括 TXT/PDF/EPUB 及 Video 对照；这不是实际文件解码、原生 GUI 或真实数据证据。

## 唯一失败与只读定位

`media-group-novel-action-owner.spec.ts:706` 的 Game 对照预期 activityAdd `resourceType: 'game'`，实际收到 `resourceType: 'games'`；resourceId、pageId 和 action 相符，前面的 `launchGame` 调用断言已到达。后续两条 reader 隐藏断言未到达，不计通过。Video 对照独立通过。

真实调用链由 `GenericResourceView.vue:4559–4567` 调用 `recordActivityFromParts`；`ResourceActivityService.ts:59,74–77,130–139` 建立并规范化引用后传给 activityAdd；N 与 APP 各自源码可见 `src/utils/resourceReference.ts:35–37` 将 game/Game 规范为数据库资源表名 games，既有 activity preload 测试同样使用 games。因该测试把组成员 `memberType` 直接用作 activity 规范类型，这一失败有明确的测试期望错误证据；没有修改源码、夹具或业务断言。

## 安全与证据

由于 Vitest 红灯，没有运行 APP Vite Build。未重跑无变化的 ONS、启动对照、running-menu 或 archive；未执行 GUI/引擎、native、安装、pretest，未访问真实 SaveData/Backups。Node 24.15.0/ABI 137、Vitest 4.0.18，合成 API 与独占 `.grm-workspaces/terra-oct31-r3-20261031-owned`；node-compile-cache 保留。运行后查询无关联本任务的 Node/Electron 进程，未杀进程。

首次证据：`terra-oct31-r3-20261031-types-first.log` / `types-first.json`，`terra-oct31-r3-20261031-tests-first.log` / `tests-first.json` / `tests-first-meta.json`；前缀均为 `deepseek-tasks/results/terra-oct31-r3-20261031-`。原始 151 项和 R2 首次类型红证均保留。主任务另行组织的后续修正不改变本回执或本次首证。
