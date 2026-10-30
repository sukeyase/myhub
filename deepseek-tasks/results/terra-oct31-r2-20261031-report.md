# 2026-10-31 Reader R2 类型首次复验

- owner：`/root/terra_oct31_combined_gate`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`。
- 状态：`FIX_REQUIRED_TYPES / R2_TESTS_AND_BUILD_NOT_RUN`。

## 准入

读取 CURRENT 的 R2 ACTIVATE、`reader-session-identity-fix-20261031-report.md` 和回执 `8f56dd53-0ea8-4e08-9bb4-bcc4b3a8c8ef`、`oct31-fixture-types-fix-20261031-report.md` 和回执 `oct31-fixture-types-fix-20261031-r1-01a16425`。两作者报告停写；main 已核源并冻结产品和测试。实际源码可见 GRV session holder 使用 `shallowRef`，媒体组 fixture 已提供订阅及释放函数。

先对 30 个本轮相关 APP/N 叶做逐字节比较，包括六个修正叶、真实 media-group/reader 相邻源码、直接配置和五份待验 spec；全部相等。证据为 `terra-oct31-r2-20261031-leaves.json`；不是全树对比。未重跑 ONS、启动对照、running-menu 或 archive 已有绿证。

Node 为 v24.15.0/ABI 137、Vue 3.5.27、Vitest 4.0.18、TypeScript 5.9.3。首次创建专属 `.grm-workspaces/terra-oct31-r2-20261031-owned`，TEMP/TMP/TMPDIR 均指向此根；已有 node-compile-cache 保留。测试计划先写于 `terra-oct31-r2-20261031-plan.json`。

## 首次全局类型检查

在 N 直接执行 `node node_modules/typescript/bin/tsc --noEmit --pretty false`，从 `2026-10-30T17:45:55.221Z` 到 `2026-10-30T17:46:15.281Z`，**exit 2，共 1 条诊断**：

```text
src/tests/media-group-novel-action-owner.spec.ts(627,5): error TS2554: Expected 2 arguments, but got 1.
```

首日志与元数据分别为 `terra-oct31-r2-20261031-types-first.log` 和 `terra-oct31-r2-20261031-types-first.json`。上轮 21 条没有出现在本次完整输出；不能据此声明当前全局类型通过。

只读定位：`media-group-novel-action-owner.spec.ts:497` 的 `unmountOwned(wrapper, store)` 接收两个参数，并在卸载后调用 `expectMediaGroupSubscriptionsReleased(store)`；TXT 与 PDF case 的 `:558`、`:592` 都传了 store，EPUB case 的 `:627` 仍只传 wrapper。`:418–421` 的释放检查会读取 store 的订阅状态，因此若该 EPUB case 在运行时走到此调用，缺失参数还会造成夹具错误；这是源码推论，未执行该 case。

## 门禁边界

按照本次类型红灯后仅做只读诊断的指令，五份完整 spec 均未运行，APP Vite Build 未运行。原 151 项首次结果与本次新的类型首证均保留：不能把原来未到达的 10 个媒体组业务断言、两项 reader 失败断言或新增 CFI/owner 断言记为通过。未改源码、测试或工具，未运行 GUI、应用、引擎、native、安装、pretest，未访问真实 SaveData/Backups，也未提交或推送。

本次 types 结束后查询未发现命令行关联本轮 APP/N/owned 根的 Node/Electron 进程；未杀进程。下一步由 main 审阅首证并安排有界类型/fixture 修复，然后在新版本明确授权后重新验证。
