# ONS 路径有限修复实施报告

2026-10-30 Asia/Shanghai；actualTaskId：`/root/ons_path_impl`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`。

## 目标与范围

依据 `CURRENT-STATE.md` 中 2026-10-30 的 ACTIVATE 和 `results/ons-path-integration-design-20261030.md`，只改 APP/N 的四个已授权叶：`electron/services/game-process.js`、`src/utils/ResourceActionHandlers.ts`、`src/tests/game-launch-engine-tools-execution.spec.ts`、`src/tests/game-launch-invalid-config-handler.spec.ts`。

开工前，APP 中 game-process 和 ResourceActionHandlers 已有未提交修改，engine-tools-execution spec 是既有未跟踪文件，invalid-config-handler spec 也已有修改。APP 与 N 的四叶在改动前逐文件比较一致；这些既有内容都保留在定点修改中，未碰白名单外文件。

## 修复

- 只在 ONS Yuri 0.7.6 的 root argv 接点新增选择器：同一普通盘符先用 `path.win32.relative(customOrResourceCwd, entryDirectory)`，同目录传 `.`；候选必须为可打印 ASCII 且不超过 242 字节。无可用相对候选时，仅允许可打印 ASCII 的盘符绝对入口；UNC、device namespace、盘符相对值、Unicode 候选和超限候选都返回 `GAME_ENGINE_ROOT_PATH_UNSUPPORTED`。没有切换 cwd、入口或启动方式，也不重试第二次 spawn。
- 盘符比较改为比较解析根的 drive-letter 与冒号，并忽略大小写；这会将 `R:\...` 与 `r:/.../` 视作同盘，同时 spawn 保留 custom cwd 的原始字符串。该细节由 main 源审指出，已在首份交付前修正；现有同目录规格覆盖正反斜线、大小写和尾分隔符组合。
- 242 边界经固定 tag 源码复核：ONS Yuri v0.7.6 `ScriptHandler::fopen` 使用 256 字节 `filename` 缓冲并拼接 `archive_path + path`；`readScript` 固定启动标记最长 12 字节；Windows 的 `BaseReader.h` 默认 `RELATIVEPATH` 为空，入口路径增加一个分隔符。因此 `242 + 1 + 12 + 1 = 256`。这只约束已知启动标记的 root 拼接，不保证游戏后续任意素材/存档路径的安全或兼容。来源：[ScriptHandler.cpp](https://raw.githubusercontent.com/YuriSizuku/OnscripterYuri/v0.7.6/src/onsyuri/ScriptHandler.cpp)、[BaseReader.h](https://raw.githubusercontent.com/YuriSizuku/OnscripterYuri/v0.7.6/src/onsyuri/BaseReader.h)、[ONScripter.cpp](https://raw.githubusercontent.com/YuriSizuku/OnscripterYuri/v0.7.6/src/onsyuri/ONScripter.cpp)、[CMakeLists.txt](https://raw.githubusercontent.com/YuriSizuku/OnscripterYuri/v0.7.6/CMakeLists.txt)。
- `ResourceActionHandlers` 的既有失败码集合和 switch 各新增该错误码一次，向普通 Game 显示可操作提示；失败消费仍在统计、running、初始时长和详情关闭之前结束。未改 config、持久身份、entry 校验、`ons_args` 读取、直接启动、KRKR、locale、spawn、ACK 或统计分支。
- 两个既有规格更新/补充了 `.`、相对 root、custom cwd 原值、入口与 custom cwd 的 decoy 隔离、配置不变、相对候选不可表示时拒绝和 reservation 释放重试、跨盘 ASCII/Unicode、242/243 边界、UNC/device cwd、无效 custom cwd 保持原错误、resolved-anchor 事件身份，以及新错误的提示和零副作用控制。原有用例保留。

实现和测试叶已从 APP 同步到 N；同步后四叶逐行比较一致。同步后已停止所有源码写入。

## 验证与边界

最终定点 `git diff --check` 无输出；APP 状态仍仅显示原有 game-process / ResourceActionHandlers dirty、invalid-config-handler 修改和 engine-tools-execution 未跟踪状态。没有覆盖或恢复原改动。

按 ACTIVATE，未运行 Vitest、TypeScript、Build、ONS/其他引擎、应用、GUI、native 或安装动作。新回归断言是已写入的测试合同，尚未执行。既有 Step1 绝对中文 root 失败与 Step2 `.` 后窗口/exit 0 的结果仍不能证明 token 或应用 ACK；本次不声称真实引擎、应用接线或通用 Unicode 路径已通过。没有 unicode-relative、跨盘 Unicode 或 arbitrary-assets 兼容承诺。

**状态：DONE_WITH_CONCERNS / TESTS_NOT_RUN。** 实现限于本批四叶；等待 main 独立源审与授权验收。
