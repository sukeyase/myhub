# 恢复开发：ONS 现存证据核对与 renderer 首次定向运行

2026-10-30 Asia/Shanghai。owner `/root/terra_resume_verification`；parentThreadId `01a16425-eb5d-7801-a4df-5d155ae7e774`。本报告是定向验证和只读诊断，不是 main 独立验收或阶段完成。

## ONS Step 2 的既有记录

只读 `ons-process-observer-20261029-step2-terra-relative-process.jsonl` 和同前缀 stdout/stderr 快照：2026-10-28 17:34:09 UTC 记录 PID 27048、相对 root `.`、实际可执行文件/命令行元数据；17:34:20 UTC READY 记录窗口 handle 1903982、标题 `ONScripter`；17:35:19 UTC 记录该进程 exit code 0、双管道捕获完整，最终 `EXITED` 且 noKillOrTerminate/noSecondLaunch。stdout 为版本、640x480、音频和无法打开 system.lua 信息；stderr 列 6 个缺失 cursor bitmap。以上是 observer 所记录的进程/窗口元数据，不证明窗口内显示了预期 token 或应用启动 ACK。

2026-10-29 18:xx UTC 的当前 Win32_Process 一次只读查询中 PID 27048 不存在；未发现可检查的复用身份。没有杀进程、GUI 操作或重跑引擎。此处未取得屏幕截图或原视觉观察记录，token、应用端正确接线及实际内容成功均 `NOT VERIFIED`。

## 准入与运行

- 已读 CURRENT 最新恢复条目、工作流、INDEX/MASTER 相关处、reader R1/R2 和菜单实施报告/回执、相关错误；writer 报告均为 stopWrites。当前 archive backend 的 4 个生产/类型叶和 2 测试叶仍被排除。
- APP 与 N 的 reader/menu 相关 16 个目标叶逐文本比较均一致：GRV、ResourceActionHandlers、novel、useResourceLibraryActions、4 个 common.json 及本次 8 个 spec。没有通过 Git 根目录的空状态推断镜像一致。
- N 的 vite.config.js 使用 happy-dom、无 setupFiles/globalSetup；8 个 spec 的直接 import/动态 import、显式文件读取、模拟 electronAPI/SQLite 与 renderer src 引用经只读检查；未发现对正在写入的 electron/ipc/system-handlers.js、electron/main.js、electron/preload.js 或 src/global.d.ts 的运行时引用。全局类型检查未运行。测试中 `detail-panel-editorial-layout` 仅读 GRV 和 ResourceLibraryContextContent 源，菜单 spec 仅读 4 份 locale JSON。模拟数据保存在测试内存，未启动 Electron/IPC 或打开真实 SaveData/Backups。
- N 使用 Node v24.15.0 和已有 `node_modules/vitest/vitest.mjs`；N 的 node_modules 是到既有 `Documents/Codex/2026-09-07/grm-electron-isolated-validation-01a07b45/node-test/node_modules` 的 junction。直接在 N 调用 Vitest，默认测试配置并发，不用 npm/pretest、安装或 native 重建。`--no-cache`、default + JSON reporter；TEMP/TMP/TMPDIR 均设为新建独占 `P/.grm-workspaces/qa-terra-resume-verification-20261030`，运行后该根立即内容为空并保留。
- 单次完整 8-spec 运行开始 `2026-10-29T18:19:21.2999756Z`，结束 `18:19:30.3849794Z`，进程 exit 1；Vitest 报告 8 文件 3 pass/5 fail，59 测试 33 pass/26 fail/0 pending。JSON 中 `numTotalTestSuites=20` 含嵌套 suite，不能当成文件数。首次日志和 JSON 均已保留，未重复运行。

## 分文件结果

| Spec | pass | fail | 首次结果边界 |
| --- | ---: | ---: | --- |
| detail-panel-editorial-layout | 14 | 0 | 全文件受控通过 |
| mobi-unsupported | 10 | 0 | 全文件受控通过 |
| desktop-rebuild/folder-current-exit-owners | 3 | 0 | 全文件受控通过 |
| resource-reader-action-contract | 2 | 6 | 2 个 handler 控制通过；6 个页面测试在挂载阶段失败 |
| media-group-novel-action-owner | 0 | 10 | 10 个页面测试在挂载阶段失败 |
| desktop-rebuild/grv-text-reader-exit-owner | 1 | 7 | 无 reader 的 ready-page 控制通过；7 个 case 在合成 API 创建时失败 |
| desktop-rebuild/folder-menu-expand-inline | 2 | 1 | stale folder 与已有错误呈现 case 通过；nested 文件夹主 case 失败 |
| desktop-rebuild/running-resource-context-menu | 1 | 2 | stale menu/path 异步保护 case 通过；运行态主 case 和确认身份 case 失败 |

## 红灯只读诊断和未执行断言

1. **产品确认对话框关闭缺陷：** running-resource-context-menu 第一个 case 到达 331–346 行：运行游戏的终止菜单投影、目标身份和未执行 terminate 断言已通过，并执行了已消费菜单叶的重复点击；触发 `.modal-overlay .btn-cancel` 后，347 行期望 `showTerminateConfirmDialog=false`，实际仍 true。GRV 571/575/584 行三个 DOM click 均直接绑定 `closeTerminateConfirmDialog`；4986–4987 行将首参当可选 `expectedMenuTarget`，DOM click 传入的 MouseEvent 为真且不等于保存的 snapshot，因此 guard 直接 return。此因果由失败和源码共同支持；对遮罩/右上角 close、普通卡入口的同类影响是源码推论，未单独运行。该 case 348 行之后的确认终止、Software、locale、各语言文案、普通卡行为等未执行，不能据此判这些行为通过或失败。
2. **16 个 reader 新页面 case 的夹具前置错误：** resource-reader-action-contract 的 6 个及 media-group-novel-action-owner 的 10 个，在 GRV 247 行解构 right slot 的 `closePanel` 时得到 undefined。两份测试各自的 `ShellSlots` 分别在 176/306 行调用 `slots.right?.()` 未提供参数，而真实 `AdaptiveWorkspaceShell.vue` 990/993 行提供 `:close-panel`。两份测试均在 `mount(...)` 抛错后未到其后业务断言；EPUB 菜单、detail、same-session ACK、stale/unmount、组内 TXT/PDF/EPUB progress、Game/Video shared chain 及失败重试在这 16 case 中均 `NOT VERIFIED`。另一份 reader spec 的 missing-context 与 SHARED handler 控制独立通过，不能代替这些页面断言。
3. **7 个 GRV reader owner case 的夹具前置错误：** `grv-text-reader-exit-owner.spec.ts:381` 新增 `rows.map(row => clone(row))`，全文件只在 381/403/412 行调用 `clone`，没有定义或导入；7 个有 rows 的 case 发生 `ReferenceError: clone is not defined`，在 `mountResourcePage` 创建 synthetic API 时退出。相应关闭保存、失败重试、Teleport/focus、held read/save、重开及 PDF/TXT owner 断言未执行，不能判产品相应行为失败。
4. **嵌套 folder case：** `folder-menu-expand-inline.spec.ts:453` 找不到 `menu-folder-nested-novel`。按 case 顺序，直接子资源水合、重复展开幂等、两个 nested 节点展开及对应读取调用断言已到达；nested card 类型/标题与后续普通点击窗口断言 454–463 未执行。完整日志另有 `FolderTreeChildren` 缺少 template/render 的 Vue warning，发生于该 nested 递归处；test 的 323 行把 `FolderTreeChildren: false` 放进 stubs，VTU 会为 stubs 名称注册 `{name}` 全局占位，而 Vue 对该 SFC 的递归解析可能先命中它。此是有源码支持的夹具原因，不是生产递归成功的证明；修正夹具后须验证，实际产品 nested 行为 `NOT VERIFIED`。
5. **确认身份 case 提前中断：** `running-resource-context-menu.spec.ts:542` 的第一次 openResourceMenu 未能打开 `FunContextMenu`，未到 543–573 行的旧 pid/startTime 拒绝、旧完成不清理新确认等断言。测试在 mount 之后把 `Date.now` 设为 100；当前 VTU 的 trigger 将 event `_vts` 设为 `Date.now()+1`，Vue runtime-dom 与挂载时记录的较大 invoker.attached 比较并可丢弃事件。此为源码支持的夹具原因推断，尚未有修后运行，相关业务行为 `NOT VERIFIED`。

其他没有全局 types、Build、archive、真实 Electron/GUI、游戏或人工视觉门禁；保留所有原始证据，不修源、不改单测、不重跑。

## 私有证据

- 首次完整日志：`C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-resume-verification-20261030-first.log`（1,888,374 bytes）
- 首次 JSON：`C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-resume-verification-20261030-first.json`（69,614 bytes）
- ONS 原始记录：`C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/ons-process-observer-20261029-step2-terra-relative-process.jsonl`
- task errors：`C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-resume-verification-20261030-errors.md`