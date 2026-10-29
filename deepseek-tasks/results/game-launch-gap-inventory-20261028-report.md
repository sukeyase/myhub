# 游戏启动与右键管理缺口盘点

日期：2026-10-28  
范围：只读追踪当前生产源、已有合成 fixture、适用测试入口与下一批入口合同。  
唯一生产源 `APP`：`C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager`。

## 结论

**游戏启动与右键管理都还没有整体完成。** 当前普通启动链确实能直接运行 EXE；未配置模式的 LNK 也有独立解析和运行路径。直接模式的参数数组、自定义工作目录、启动确认、重复路径闸门及统计更新已有生产代码和合成测试。然而详情编辑器里可保存的 `launchConfig.mode=locale` 和 `mode=tool` 没接入普通“启动”动作：普通 handler 对二者明确返回 `GAME_LAUNCH_MODE_UNSUPPORTED`。独立“转区启动”仍读取全局 `settings.game.localeEmulatorPath`，不消费单游戏配置的参数、工作目录或 tool profile。KRKR、ONS、自定义启动器不能据 profile 可保存或旧模型测试宣称为可用启动能力。

右键“查看详情”有 2026-10-27 的主审与 A/B 窗口证据；当前源也把启动、转区、终止、编辑、移除、文件夹和截图文件夹动作绑定到详情动作实现。但这些新增/汇总绑定位于当前未提交的 `GenericResourceView.vue` 工作树改动中；已有真实菜单证据只覆盖“查看详情”，不能推成所有管理动作已验收。

## 真实入口与接线情况

| 功能 | 当前源链 | 状态边界 |
| --- | --- | --- |
| 普通 EXE 启动 | `GenericResourceView.vue` action → `ResourceActionHandlers.ts:245-332` → preload `launch-game` → `electron/services/game-process.js:511-805` | 未配置时启动路径，工作目录为资源目录。有效 `direct` 配置把逐项 `extraArgs` 和 `workingDirectory` 传到主进程。后端只接受 `.exe` 的 direct 配置。属于 source-wired；目前任务没有运行测试或实机游戏。 |
| 普通 LNK 启动 | 同一普通 handler → `game-process.js:185-307, 537-629` | 先用 PowerShell COM 解析链接目标、工作目录和 Arguments，再把目标与解析出的 argv 用 `spawn` 分开传入；解析失败现在返回 `SHORTCUT_RESOLUTION_FAILED`，不再回退到 `start` shell 命令。当前工作树 diff 把解析改为 `execFile` 固定命令行、链接路径经环境变量传入。direct 配置因扩展名不是 `.exe` 被拒；未配置 LNK 才走旧解析路径。测试是合成 VM stub，未实际调用 Windows COM。 |
| 单游戏配置入口与保存 | `ResourceLibraryContextContent.vue:151-186, 376-431` 只在详情 owner 是当前选中 `Game` 时挂载 `GameLaunchConfigEditor.vue`；`GameLaunchConfigEditor.vue:334-345, 442-515, 547-581` 可保存 `direct/locale/tool`、逐项 args、resource/custom cwd 和 toolId；`Game` 模型保存/重载字段见 `src/configs/resources/game.ts:102-105, 155-220` | 编辑器/数据模型有保存路径，不等同执行路径。输入的 custom cwd 在 UI validator 只要求非空；主进程另要求绝对路径，但没有在 spawn 前检查目录存在且为目录。 |
| 全局转区入口 | `GameSettings.vue:141-147` 与 `SettingsView.vue:1153-1175, 1720-1745` 保存/加载 `game.localeEmulatorPath`。单独 action 是 `ResourceActionHandlers.ts:338-409` → preload `launch-game-with-locale` → `game-process.js:816-976` | 该入口独立于单游戏模式。主进程以 locale 工具为 spawn command、以 `[executablePath]` 为 argv、工作目录取游戏路径目录；不接单游戏 `extraArgs`/custom cwd。`.swf` 明确不支持；`.lnk` 被直接作为 locale 工具参数传递，真实工具是否接收尚未验证。当前代码注释对 LEProc 参数写法不一致；不要按注释猜加 `-run`。 |
| KRKR/ONS/custom profile | 全局 profile 管理器 `GameLaunchToolsSettings.vue`；类型为 `kind: krkr/ons/custom`、`executablePath`、`id`、`label`，见 `src/types/gameLaunchTools.ts:1-19` 与 `src/utils/gameLaunchTools.ts:11-103`。单游戏编辑器可保存 `toolId` | `SettingsView.vue`/`GameSettings.vue` 有持久化接线，单游戏选择也有保存/重载测试；但 profile 没有命令模板、入口/root 路径、版本适配或参数分栏。普通 handler 拒绝 `mode=tool`；没有从 `toolId` 读取并启动该 profile 的执行器。引擎识别或 kind 元数据不是 CLI 合同。 |
| launchconfig.locale | 类型/validator/editor允许保存，见 `src/types/gameLaunchConfig.ts:1-29`、`src/utils/gameLaunchConfig.ts:122-178` | 普通启动 handler `ResourceActionHandlers.ts:271-284` 对任何有效非-direct配置明确 toast 并返回 `GAME_LAUNCH_MODE_UNSUPPORTED`；它不会把 locale 配置重定向到独立 locale handler。独立转区 action 读取全局路径、不读取 `launchConfig.mode`。 |
| direct 参数与 cwd | 主进程验证自有数据字段、dense string[]、NUL 和绝对 custom cwd，见 `game-process.js:83-178`；直接 `spawn(executable, args, options)`，见 634-643 | 参数保留为独立 argv，不拼 shell 字符串。已有合成执行测试覆盖空字符串、空格、引号、`$HOME`、`&&`、中文等字面参数；不代表真实游戏解析这些参数。 |
| 重复启动与进程归属 | 前端 `isResourceRunning` 检查；主进程 `pendingGameLaunches` 与 `gameProcesses` 以传入的 `executablePath` 做逐字面值去重，见 `game-process.js:310-328`。启动成功前先等合法 PID 与 spawn 确认，再最多查询窗口标题；标题仍为空时只要进程仍活着也可确认成功。 | 同一路径普通/locale 启动共享主进程路径闸门，已有同路径重复/失败释放/迟到退出用例。闸门不按资源 ID、规范化路径或 session token 定身份，路径别名/不同资源记录的归属仍需合同和验证。 |
| 时长与结束回调 | 主进程 Map 记录 spawn 出来的 PID/启动时间；进程 exit 时发送 `{pid, playTime, executablePath}`；渲染层 `GenericResourceView.vue:3521-3567` 按完全相等的 executablePath 找资源，再用 resourceId+PID 的 `consumeRunningGame` 一次消费并保存。启动 ACK 后才登记 playCount/visitedSessions。 | 直接 EXE 的 owner 通常就是目标进程；locale/tool 记录的是 wrapper。wrapper 先退出而游戏子进程还在时，当前主进程会移除 wrapper 并发结束事件，不能表示真实游戏仍在运行或继续计时。主进程也没有把 `findGameInfoByPID` 接入生命周期跟踪。事件不带 gameId/sessionId，当前来源匹配依赖路径。模型注释称 playTime“分钟”，但 formatter/store/成就按秒使用；新工作应保持现有秒单位，顺便由 owner 核注释，不要因注释改单位。 |
| 右键管理 | `src/configs/resources/game.ts:230-237` 定义详情、普通启动、转区、文件夹、截图文件夹等菜单项。`GenericResourceView.vue:3970-3983, 4442-4506, 4552-4565` 当前源中详情明确开右栏；启动/转区/终止确认/文件夹/截图文件夹/编辑/移除绑定到统一 detail action 实现。 | source-wired 不等于菜单每个操作都实测。2026-10-27 `explicit-detail-open-main-review.md` 记录 detail 四 spec 88/88 及 A 宽、B 原生 800 窄窗菜单详情通过；该报告只支持详情入口和开栏，不支持所有菜单动作、完整主题矩阵或当前未提交改动的独立接受。 |

### 当前工作树边界

只对目标文件检查了 Git 状态和 diff，没有读取全仓状态。APP 当前相关 dirty 文件为：

- `electron/services/game-process.js`：LNK `execFile` 字面路径解析及失败不回退 shell 的本地改动；应保留并在后续针对性复验。
- `src/components/GenericResourceView.vue`：当前右键统一绑定及其他 GRV 改动；不要覆盖。
- `electron/preload.js`：当前增加 Wallpaper Engine 只读状态 API，与游戏启动无关；不要覆盖。
- `src/components/resource-library/ResourceLibraryContextContent.vue`：当前样式改动，与游戏启动接线无关；不要覆盖。

`ResourceActionHandlers.ts`、`GameLaunchConfigEditor.vue`、游戏配置/工具类型及本报告列出的测试在这次限定状态查询中没有显示 dirty。此任务没有改任何源文件或测试。

## 合成 fixture 与后续 Terra 现成命令

`src/tests/game-launch-direct-config-execution.spec.ts` 从 APP 读取真实 `electron/services/game-process.js`，用 `vm.runInNewContext`、可控 `EventEmitter` child、虚拟 C:/R: 路径、固定时钟、假的 spawn/windows API 和 mocked SaveManager 观察 command/argv/cwd；不启动外部程序、不访问真实 SaveData。`game-launch-direct-config-boundary.spec.ts` 还跨过真实 preload 源与注册的 CJS callback。

另外 `electron/utils/round23-smoke-external-adapter.js` 会在 `GRM_SMOKE_TEST=1`、`GRM_ROUND23_EXTERNAL_IO=record`、owned temp root/token/run id/marker 全部有效时，把位于 owned root 内的 spawn 记录到合成日志并返回 synthetic child；它不是游戏引擎 smoke harness，synthetic child 会很快退出，不能证明长生命周期或真实窗口。测试本身无需启动此 adapter。

APP 现有 `node_modules/vitest/vitest.mjs` 存在。以下只提供给 Terra 在自己的验收轮次执行，本任务没有运行：

工作目录：`C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager`

```powershell
node node_modules/vitest/vitest.mjs run src/tests/game-launch-direct-config-execution.spec.ts src/tests/game-launch-direct-config-boundary.spec.ts src/tests/game-launch-invalid-config-handler.spec.ts src/tests/game-shortcut-path-literal.spec.ts src/tests/game-shortcut-argument-boundary.spec.ts src/tests/game-process-launch-acknowledgement.spec.ts src/tests/game-process-start-confirmation-boundary.spec.ts src/tests/game-process-owned-termination-contract.spec.ts src/tests/game-duplicate-launch-reservation-boundary.spec.ts src/tests/game-launch-statistics-contract.spec.ts src/tests/game-launch-statistics-save-boundary.spec.ts
```

```powershell
node node_modules/vitest/vitest.mjs run src/tests/game-launch-config-model.spec.ts src/tests/game-launch-config-editor.spec.ts src/tests/game-launch-config-context-integration.spec.ts src/tests/game-launch-config-page-persistence.spec.ts src/tests/game-launch-tools-settings.spec.ts src/tests/game-launch-tools-ui-persistence.spec.ts src/tests/game-launch-tools-trusted-read.spec.ts
```

```powershell
node node_modules/vitest/vitest.mjs run src/tests/round23-resource-library-context-shell-selection.spec.ts src/tests/round23-resource-library-actions.spec.ts
```

不要用 `npm run test:run` 代替上面命令：APP package 中 `pretest:run` 会先执行 `npm run rebuild:node`。后续真实 GUI 与 tests 按 CURRENT 分工交给 Terra，不能从这些 fixture 的现存状态推断它们本轮已通过。

## 建议的下一批与 Sol 必须先裁定的合同

最明确的未完成能力是：**单游戏 `launchConfig.mode=locale/tool` 虽可保存，却没有进入普通启动执行链。** 建议先让 Sol 交一页窄设计、main 审阅，再交 Luna 实施；不复活旧 prompt、不把引擎猜测塞进代码。

### 最小生产/测试白名单

如果 Sol 确认现有配置 schema 已足够，下一批先只允许以下生产文件：

- `APP/src/utils/ResourceActionHandlers.ts`
- `APP/electron/preload.js`
- `APP/src/global.d.ts`
- `APP/electron/services/game-process.js`

测试文件沿用本报告上面列出的 direct-config、boundary、invalid-config、process ack/start-confirmation、owned-termination、duplicate-reservation、shortcut 和 config-context specs；仅新增 `APP/src/tests/game-launch-non-direct-config-execution.spec.ts`，覆盖 locale/tool 模式解析、精确 argv/cwd、缺 profile/无效路径、拒绝 shell 拼接、启动失败不计数和重复请求。模式接线不可只改普通 handler 或只验证保存。

当前 `game-process.js` 与 `electron/preload.js` 均有既存 dirty 改动；必须先到该文件 owner 的安全停写边界、由 main 看过差异，再给单一 Luna writer。不要把右键组件、全局 settings/editor、资源模型或无关 native/build 文件加进这个模式接线批次。

如果 Sol 判定 tool 运行确需新增配置字段，则必须先明确扩展白名单，不得悄悄扩写。精确候选是：`APP/src/types/gameLaunchConfig.ts`、`APP/src/utils/gameLaunchConfig.ts`、`APP/src/components/GameLaunchConfigEditor.vue`、`APP/src/types/gameLaunchTools.ts`、`APP/src/utils/gameLaunchTools.ts`、`APP/src/components/settings/GameLaunchToolsSettings.vue`、`APP/src/components/settings/GameSettings.vue`、`APP/src/pages/SettingsView.vue`、`APP/src/configs/resources/game.ts`；配套测试为现有 `game-launch-config-model/editor/context-integration/page-persistence` 与 `game-launch-tools-settings/ui-persistence/trusted-read` 七个 spec。不得只加执行端字段而漏掉 save/load/validation。

### Sol 需裁定的入口合同

1. **普通“启动”与显式“转区启动”关系**：建议普通 `launch` 按已保存模式 dispatch（direct/locale/tool）；右键/详情的 `launchWithLocale` 保持独立的显式转区 override。要确认 mode=locale 使用现有全局 `settings.game.localeEmulatorPath`，并确认未配置该路径时 fail closed、不退回 direct。
2. **KRKR/ONS 的目标对象**：当前 `resourcePath` 被按可执行文件处理，profile 只有可执行程序路径。对每个明确支持的实现/版本，Sol 要指定 `resourcePath` 是游戏 exe、脚本/档案根还是别的入口；不以 engine 字段推断项目根，不猜 `-run`、`--root` 或某个 fork 的参数。若需要入口/root 路径，须把字段加入上方 schema 白名单并串起持久化。
3. **逐项参数与工作目录**：定义 `extraArgs` 是传给目标游戏还是 wrapper、参数在入口参数前后顺序、tool profile 自身是否需要固定参数/模板；明确 custom cwd 是 wrapper cwd 还是 child 游戏 cwd。所有输入仍以 string[] 传递，不 shell 拼接，并定义 cwd 缺失/相对/非目录/不可访问的拒绝时机。
4. **LNK 与配置模式**：未配置 LNK 的现有快捷方式解析需保留。Sol 要决定 locale/tool/direct 配置遇到 `.lnk` 时是先解析 target 并如何合并 `.lnk Arguments` 与额外参数，还是显式拒绝；当前 direct config `.lnk` 是明确拒绝，不能暗改成回退。
5. **进程 owner 与时长**：wrapper 子进程的真实 game PID 如何被可靠确认为本 resource/session 的 owner、wrapper 先退出时如何保持运行状态/去重/计时、终止操作结束哪个 owned PID、结束事件如何按 `{resourceId, sessionId, pid}` 一次消费。当前 wrapper PID 退出就结束记账，不能称符合 MASTER 298。若这一项要在同批完成，Sol 必须把 session/child-owner 变更纳入独立的准确白名单和反例测试；不能让一个未知 launcher 被“spawn 成功”就累计完整游戏时长。
6. **失败与统计**：定义“启动成功”门槛、何时增加 playCount/visitedSessions、异常退出是否记已运行秒数，以及迟到/重复退出事件如何不改错资源；保当前 playTime 秒单位和启动失败不累计行为。

2026-10-07 的历史 `game-launcher-execution-audit-20261007-main.md` 只作为当时官方源码语义核查的背景：其中记录 LEProc/ONS/krkrz 入口差异与不应盲加 `-run`。它不是本机工具版本或当前运行证明。要实现真实引擎支持，仍须 Sol 先固定适配合同；真实游戏/外部程序在本盘点中未运行。

## 未执行与未验证

- 没有运行任何 tests、types、build、GUI、Electron、MCP smoke 或 process adapter。
- 没有启动真实 EXE/LNK/LEProc/KRKR/ONS/custom 工具；没有打开或改动真实 SaveData、SQLite、用户资源。
- 2026-10-27 右键详情宽/窄窗口证据和 2026-10-07 启动器合同报告均按各自日期/范围描述；不升级成当前游戏启动的实机验收。
- 本盘点确认的是当前源接线与现有验证入口，不是游戏六项完成、右键所有业务动作通过或阶段验收。
