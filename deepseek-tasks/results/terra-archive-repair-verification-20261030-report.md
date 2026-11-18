# Archive 后端修复：两份 spec 首次受控复验

2026-10-30 Asia/Shanghai；owner `/root/terra_resume_verification`；parentThreadId `01a16425-eb5d-7801-a4df-5d155ae7e774`。这是 Terra 的定向受控验证，不是 main 的整体验收，也不表示 archive 用户功能已完成。

## 准入、依赖与数据边界

- 已读 CURRENT 最新授权和 `archive-backend-resume-20261030-report.md`、errors、不可变 receipt `5288190f-7eca-46d8-bf3c-758a88a6e350`；作者 stopWrites。读取 4 个生产/类型叶的相关实现及两份完整 spec 的关键夹具/断言，并查看对应 Git diff 统计。
- 本次运行前和运行后，APP/N 六叶逐文本相等：`electron/ipc/system-handlers.js`、`electron/main.js`、`electron/preload.js`、`src/global.d.ts`、`src/tests/archive-system-handlers.spec.ts`、`src/tests/desktop-rebuild/main-service-quit-wait.spec.ts`。另核实际读取的 5 个 handler 辅助模块和 `electron/services/application-exit.js` 在两个根的文本均相等。根 Git 对未跟踪文件的 diff 不作为同步证据。
- archive spec 将真实 system handler、secureHandle 及可信 sender 源放入受控 VM；filesystem 是内存 Map/Set，spawn 是 EventEmitter 替身，程序路径和密码均为合成值。其 VM 对非预先登记应用模块拒绝加载。Main spec 读取真实 `electron/main.js` 和 `application-exit.js`，通过明确白名单的 VM require 加载模拟依赖；`./services/game-process` 在 497 行为替身，因此不会读取当前 ONS writer 正在修改的 game-process 源。它也不导入 reader/menu writer 的六叶。
- Main spec 对 fs、child process、数据库、网络、真实 GUI 和进程结束操作设置禁止边界，且通过 case 的 `expectContainedFixture` 检查相关计数。archive spec 的 `electron` 包加载只是 Node 包入口读取其安装路径配置，不启动 Electron。未打开真实 SaveData/Backups，未启动真实 Electron、7-Zip、WinRAR 或其他 native 工具。
- preload 和 global.d.ts 只进行了当前源码与镜像读取；这两份 spec 不构成 preload/runtime IPC 或类型检查。

## 首次运行

N 根直接使用已有 Node v24.15.0 / Vitest 4.0.18：

```text
node node_modules/vitest/vitest.mjs run --no-cache --no-color --reporter=default --reporter=json --outputFile.json=<本次first.json> src/tests/archive-system-handlers.spec.ts src/tests/desktop-rebuild/main-service-quit-wait.spec.ts
```

TEMP、TMP、TMPDIR 指向此前不存在的新自有根 `C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/terra-archive-repair-verification-20261030-owned`，运行后该根立即内容为空并保留。未用 npm pretest、安装或 native 重建。

运行开始 `2026-10-29T18:28:19.4016201Z`，结束 `2026-10-29T18:28:20.2947430Z`，进程 exit 0。Vitest 报 **2 文件、39 测试全部通过、0 pending**：archive handler **24/24**，Main quit wait **15/15**。JSON 的 5 suite 为嵌套 suite 统计，不是 5 个测试文件。完整首次 JSON 和日志已保存，不重复运行。此前 2026-10-29 的 10 项首证 JSON/log 仍在原路径，记录的大小和修改时间与本轮读取前一致；本任务未写这些文件。

## 原首红的每项断言是否到达

下面均为实际测试通过、按测试源码顺序成立的受控 VM 结果，不是实机压缩或真实日志检查。

1. **compress-file `close(null, SIGTERM)`：** 到达并通过 `success=false`、`code=PROCESS_TERMINATED`、`exitCode=null`、`signal=SIGTERM`、`passwordCorrect` 不为 true、spawn 次数为 1 的断言。
2. **extract-archive `close(null, SIGTERM)`：** 上述结果与 spawn 次数 2（含模拟版本探测）均到达并通过。
3. **test-archive-password `close(null, SIGTERM)`：** 上述结果、先前被首个失败遮蔽的 `passwordCorrect` 不为 true 及 spawn 次数 2 均到达并通过。
4. **extract-archive 子进程输出含合成密码 sentinel：** 测试先确认模拟启动参数含 sentinel，再注入 stdout 和 stderr；`success=false`、返回 envelope 不含 sentinel、随后 captured console 不含 sentinel 的断言全部到达并通过。
5. **extract-archive 模拟 spawn error 含 sentinel：** 参数含 sentinel，触发 error 后 close；`success=false`、返回 envelope 不含、随后 captured console 不含的断言全部到达并通过。
6. **test-archive-password 子进程输出含 sentinel：** 参数含 sentinel、输出注入和上述 envelope/console 两项排除断言全部到达并通过。
7. **test-archive-password 模拟 spawn error 含 sentinel：** 参数含 sentinel、error+close 和上述 envelope/console 两项排除断言全部到达并通过。

三项正常 code-zero 控制亦通过。另一个 compress-file 模拟 spawn error case 检查了 error 后、close 前 operation 尚未完成；close 后 `SPAWN_FAILED`，合成 sentinel 不在 envelope 或 captured console 中。以上 captured console 指 VM 注入的内存 console，不表示已检查真实工具或应用日志。

## 其余受控覆盖和限制

archive 另外到达并通过：已存在目标不启动进程及不写入、源目录内目标拒绝、合成 traversal 和 link/Mode 记录拒绝、模拟 7Z 命令参数、RAR 测试请求拒绝、只读密码探测与旧无参行为、停止接入/等待 close、旧版 7-Zip 假探测拒绝、两类合成密码错误输出分类，以及临时目录残留路径测试。

Main 的 archive drain pending、失败后保持窗口、重试等通过；这里调用的是 Main VM 中的 `stopArchiveOperationsAndWait` 替身。archive spec 分别对真实 system handler 的 drain 做受控测试，但没有把真实 Main 与真实 system handler 在 Electron 中联合运行。

**NOT VERIFIED：** 全局类型检查与 Build、preload 实际 IPC、真实 WinRAR/7-Zip 版本及参数兼容、真实 ZIP/7Z 读写及加密分类、Windows 文件系统竞争与安全边界、renderer archive 接线、真实 Electron/GUI 和完整项目回归。RAR/CBR 不因本批结果被称为支持。保留前述首红，不改源/测试/工具、不做重跑或额外门禁。

## 证据

- 本次首次完整日志：`C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-archive-repair-verification-20261030-first.log`
- 本次首次 JSON：`C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-archive-repair-verification-20261030-first.json`
- 原首红报告：`C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-archive-reader-gates-20261029-report.md`
- 本任务 errors：`C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-archive-repair-verification-20261030-errors.md`