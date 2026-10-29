# B1 R2 游戏启动配置与类型窄修报告

日期：2026-10-28 UTC  
owner：`/root/game_engine_r2_fix`  
parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`  
状态：实施完成，待 main 独立复核；不代表独立验收或 B1 完成。

## 范围与改动

仅改 APP/N 的两片生产叶和九片获准测试叶；APP 与 N 的这 11 片最终逐字一致。

- `src/components/GameLaunchConfigEditor.vue`：只在共享 registry 无效、已加载配置是合法 V1 tool、草稿的 toolId/args/cwd/mode 与原配置相同、没有新 entry 且没有入口错误时，提交原始 V1 配置。已有原样提交断言保留；新增草稿改动后的反向断言，确保参数有改动时仍被阻止。有效 registry 的 missing-tool 阻断、V2 entry/adapter 校验、owner/generation/picker pending 和保存握手未放宽。
- `src/utils/gameLaunchTools.ts`：先用 adapter type guard 收窄 unknown；未知 adapter 仍拒绝，kind/adapter 不匹配仍返回原错误，不使用 `any` 或强制类型转换。
- `src/tests/game-launch-engine-tools-execution.spec.ts`：仅 XP3 fake filesystem 补父目录，生产 cwd 检查不变；补 `afterEach` 导入。
- `src/tests/game-launch-tools-trusted-read.spec.ts`：unknown V2 adapter fixture 放到 `game.launchTools`；非 record 与 null game namespace 仍保留非法输入形状。
- `src/tests/game-launch-tools-ui-persistence.spec.ts`：保存读取 helper 保留 V1/V2 联合类型，调用使用 settings 根层级；仅将旧未知版本 fixture 从 2 改为 3，原保存、回读和确认断言保留。
- `src/tests/desktop-rebuild/game-launch-tools-exit-preparation.spec.ts`：仅将旧未知版本 fixture 从 2 改为 3；退出握手断言保留。
- `src/tests/game-launch-invalid-config-handler.spec.ts`：脚本启动后的资源锚点期望改为该用例实际创建的 `startup.tjs`；API 参数、resolved path、统计和配置断言保留。
- `src/tests/game-launch-direct-config-boundary.spec.ts`：两处有效 V1 tool 错误码改为 `GAME_LAUNCH_ENTRY_REQUIRED`；locale 仍为 `GAME_LAUNCH_MODE_UNSUPPORTED`，零 spawn/统计断言保留。
- `src/tests/game-duplicate-launch-reservation-boundary.spec.ts`：缺少 toolId 的非法 V1 tool 改期望 `INVALID_GAME_LAUNCH_CONFIG`；拒绝、释放及后续启动断言保留。
- `src/tests/game-launch-engine-add-flow.spec.ts`：真实添加表单定位 helper 改用 `DOMWrapper<Element>`，没有缩减表单行为断言。
- `src/tests/game-launch-config-editor.spec.ts`：保留无效 registry 下未修改合法 V1 配置的原提交断言，并加一个参数修改后不提交的反向断言。

本任务没有写 `game-launch-config-page-persistence.spec.ts`、SettingsView、game-process 或 type 文件；它们原有工作树状态保留。B1 首轮报告、组合首轮报告与原始首失败日志没有改动。其他菜单/Picker 首失败没有由本批处理。

## 执行与证据边界

完成的是源码/测试改动与两树 11 叶文本一致性核对。未运行 Vitest、TypeScript、Build、GUI、Electron、native 或外部引擎；因此本报告不宣称修后测试/类型通过。

Stage A 首轮 10 项失败与组合首轮 12 条类型诊断均保留。本批按授权处理其中 10 个游戏范围失败原因和 4 条游戏范围类型诊断；修后运行结果待 main 独立安排。组合首轮中的游戏页 VM 闭包问题及菜单/Picker 失败不在本批范围。

任务错误及执行过程小失误见同前缀 errors 文件；本任务未追加共享错误台账、未改共享状态文档、未进行 Git 写操作。
