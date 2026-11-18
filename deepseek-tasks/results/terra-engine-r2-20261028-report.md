# 游戏引擎 B1 R2 定向复验报告

日期：2026-10-28；owner：/root/terra_engine_acceptance；parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774。

## 限定结果

**定向受控测试 PASS：10 个完整 spec、131/131 passed、0 failed、0 pending，Vitest 退出 0。** 这包含 main 指定的 9 个 R2 测试，以及因编辑器生产源改变而获准追加的 `game-launch-config-context-integration.spec.ts`。该结果不等于 B1 完整集成验收或真实解释器通过。

已读 R2 实施 report/errors 与 stopWrites receipt `78f9fcf8-52ba-4b4f-b6df-18472c455c19`、CURRENT 最近状态和实际关键源码。11 个 R2 授权叶以 `Get-Content -Raw` 后 ordinal 文本比较，APP/N 全部 TEXT_MATCH；这是文本一致性，不声明字节一致或历史 diff 已独立重建。

11 叶为生产 `src/components/GameLaunchConfigEditor.vue`、`src/utils/gameLaunchTools.ts`，及下表中除 `game-launch-config-context-integration.spec.ts` 外的九个测试文件。所有生产作者已停写；menu R2 仍写五个单独测试文件。对本次 10 个测试的相对 import、字面动态 import、源码读取和 fixture 做静态依赖核对，未发现运行时依赖这五个活动测试叶；尤其没有运行或作为测试入口读取正在修改的 `game-launch-config-page-persistence.spec.ts`。context integration 直接读取已冻结的 GRV 源并提取闭包，不读取上述活动 spec。

## 每个完整 spec

| 测试（相对 N 的 `src/tests/`） | 结果 |
| --- | --- |
| `game-launch-config-editor.spec.ts` | PASS，21/21 |
| `game-launch-engine-tools-execution.spec.ts` | PASS，37/37 |
| `game-launch-tools-trusted-read.spec.ts` | PASS，23/23 |
| `game-launch-tools-ui-persistence.spec.ts` | PASS，10/10 |
| `desktop-rebuild/game-launch-tools-exit-preparation.spec.ts` | PASS，5/5 |
| `game-launch-invalid-config-handler.spec.ts` | PASS，11/11 |
| `game-launch-direct-config-boundary.spec.ts` | PASS，7/7 |
| `game-duplicate-launch-reservation-boundary.spec.ts` | PASS，6/6 |
| `game-launch-engine-add-flow.spec.ts` | PASS，4/4 |
| `game-launch-config-context-integration.spec.ts` | PASS，7/7 |

## 可核实的受控行为

- 原 V1 tool、无效共享 registry 且草稿未变时，编辑器原有断言再次观察到原 V1 原样提交；新增参数修改反例观察到保存禁用、零提交、旧配置保留。实际源码的例外还比较 toolId、模式、逐项参数、工作目录、入口与错误状态；本次反例实际改变的是参数，不把所有可能改动推称已单独实测。
- XP3 补齐内存 fake filesystem 父目录后，真实 `game-process.js` 注册回调在封闭 VM 中按预期向假 child 传递 XP3 argv 和 cwd，并获假 spawn ACK。此项证明受控计划，不是实际 XP3 文件或 KRKRZ 窗口证据。
- unknown adapter 测试现在把数据放入 `settings.game.launchTools`，可信读返回无效；V2 父页面测试执行到内存 API 的保存载荷、父状态及重新读取断言。SQLite API 在这些测试均为 mock，不是真实数据库持久化。
- 脚本资源锚点期望、旧 V1 tool 的 ENTRY_REQUIRED 与缺 toolId 的 INVALID 配置对照，以及原零 spawn/统计、保存失败/取消和退出握手断言均在完整 spec 内通过。
- 追加的 context integration 使用合成 page API、真实 Game/editor 与从 GRV 源提取的闭包；选定 KRKR entry 保存候选及内存重读通过。并不覆盖正在返修的页面删除时序 spec、实际 Electron 或真实磁盘。

## 环境与首证

N 为 `C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/node-current-20261023/green-resources-manager`，Node v24.15.0 / ABI 137，Vitest 4.0.18 / Vite 5.4.21。采用原有 happy-dom 与最多 4 workers，不改断言/超时；`--no-cache`，不使用 npm pretest、安装或重建 native。engine、direct 和 duplicate spec 将真实 service 源放入 VM，文件系统、child process、settings、Electron 与 IPC 均为假对象；组件测试的 API/持久化为内存 mock。没有实际 spawn 引擎或打开真实 SaveData/Backups/数据库。

原始 Vitest JSON：`terra-engine-r2-20261028-first.json`；完整 stdout/stderr 和 `EXIT_CODE=0`：`terra-engine-r2-20261028-first.log`。每个文件的数量及各测试状态已从 JSON 复核。原 Stage A 291 项首轮、组合首轮 tsc 12 条与 74 项首证继续保留，不改写、不用本轮局部绿覆盖原失败。

```powershell
node node_modules/vitest/vitest.mjs run src/tests/game-launch-config-editor.spec.ts src/tests/game-launch-engine-tools-execution.spec.ts src/tests/game-launch-tools-trusted-read.spec.ts src/tests/game-launch-tools-ui-persistence.spec.ts src/tests/desktop-rebuild/game-launch-tools-exit-preparation.spec.ts src/tests/game-launch-invalid-config-handler.spec.ts src/tests/game-launch-direct-config-boundary.spec.ts src/tests/game-duplicate-launch-reservation-boundary.spec.ts src/tests/game-launch-engine-add-flow.spec.ts src/tests/game-launch-config-context-integration.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=C:\Users\34036\Desktop\codex\GreenResourcesManager\deepseek-tasks\results\terra-engine-r2-20261028-first.json" --no-color
```

本轮没有全局 TypeScript、Build、GUI、Electron 或真实 KRKR/ONS；修正的 4 条游戏类型诊断仅有源码修改，**修后类型检查 NOT VERIFIED**。页面保存/删除 VM、菜单 R2、完整组合回归、真实配置持久化/冷启、真实目录/XP3、游戏会话及 custom/locale 同样 NOT VERIFIED。后续等 main 在所有相关写入停止后授权组合验证。
