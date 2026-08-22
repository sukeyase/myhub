# 第22阶段 Round 22C1 Codex 独立验收

- 日期：2026-08-16
- 验收编号：ACCEPT-012
- 结论：**不通过；不得进入 Round 22C2。下一轮仅做 Round 22C1 Fix1。**

## 1. 实际范围

已阅读 `22-round22c1-report.md` 并独立检查实际代码、工作树与测试。Round 22C1 的主要改动确实为：

- `src/App.vue` 删除自有 `runningGames` Map 和旧轮询/保存链；
- `src/stores/game-running.ts` 为 `removeRunningGame` 增加可选 `expectedStartTime`；
- 新增 `src/tests/round22c1-game-running-ownership.spec.ts`；
- 同步本轮报告与 `CURRENT-STATE.md`。

`App.vue` 的重复运行状态已删除，`useGameRunningStore` 现在是 `src` 下唯一真实运行注册表容器。该部分符合 Round 22C1 的所有权收敛目标。

## 2. 阻断问题

### P1：会话守卫没有接入真实生产入口，旧进程事件仍会删除新会话并污染时长

`src/stores/game-running.ts:67` 的 `expectedStartTime` 只在新增 store 单测中使用。两个真实消费入口仍然无条件删除当前资源 ID：

- `src/components/GenericResourceView.vue:2425-2456`：强制结束成功后调用 `removeRunningGame(resourceId)`，不携带 PID 或 startTime；
- `src/components/GenericResourceView.vue:2471-2513`：`game-process-ended` 已携带 `pid`，但处理函数仍调用 `removeRunningGame(resourceId)`，完全没有把事件 PID 与当前 store 会话 PID 对照。

因此真实时序仍可复现：进程 A 结束后，同一资源已启动进程 B；A 的晚到 `game-process-ended` 事件按资源路径找到资源，随后无条件删除 B，再把 A 的 `playTime` 写入资源并执行 `saveData()`。新增 startTime 守卫无法保护该路径，因为生产代码从未传入它。

同一缺口还使强制终止结果与随后到达的 `game-process-ended` 事件可能分别执行时长更新；当前代码没有以“一次成功消费会话”为更新与保存门槛。新增测试“移除同一资源两次不会重复计算或保存时长”只断言 store 返回值与 Map 大小，没有挂载真实入口，也没有断言资源修改次数或 `saveData()` 次数，测试名称所声称的保存行为未被验证。

此外，`onGameProcessEnded` 在 `GenericResourceView.vue:3979` 注册，但 `onBeforeUnmount` 清理链未注销该监听器。旧组件回调可能在卸载后继续处理事件；Fix1 应用精确、可重复调用的 unsubscribe 清理，不能用会误删其他页面监听器的全局粗暴清理代替。

## 3. 独立命令结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 定向测试：4 files / 63 passed / 0 failed。
- 标准全量：255 files / 4828 passed / 4 skipped / 0 failed，exit 0。
- Build：`npm run build` 通过（Vite 5.4.21，5.16s；仅既有弃用警告）。
- `git diff --check`：exit 0。
- `node --check`：对工作树中 24 个现存新增/修改 JS 全部执行，24 passed / 0 failed。

测试全部通过不能覆盖上述阻断，因为本轮新增测试只直接调用 store，并未走 `GenericResourceView` 的真实进程结束/强制终止链。

## 4. 安全与数据核对

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 未 commit、push、publish、PR、安装依赖或执行破坏性 Git 操作。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，三项与基线完全一致。
- `SaveData/Settings/pet-data.json` 不存在。
- 全量测试通过既有真实 SaveData 隔离门禁；未发现 `.tmp`、`.bak`、`.orig` 产物。
- 本轮实施未新增桌宠改动；桌宠继续冻结到第29阶段。

## 5. 下一轮唯一任务

Round 22C1 Fix1 必须把会话身份守卫接到真实生产入口，并用真实入口测试证明旧 PID、重复事件以及 terminate-result / process-ended 竞争只允许一次成功消费、一次时长更新和一次保存。Fix1 通过前不得进入 Round 22C2。

## 6. 可复制给 DeepSeek 新对话的完整提示词

```text
你接手 GreenResourcesManager 私人项目的持续开发。当前只实施第22阶段 Round 22C1 Fix1，不得进入 Round 22C2、第23阶段 UI 或其他状态域。

工作区：C:\Users\34036\Desktop\codex\GreenResourcesManager
应用：C:\Users\34036\Desktop\codex\GreenResourcesManager\green-resources-manager

先完整阅读：
1. deepseek-tasks/MASTER-PLAN.md
2. deepseek-tasks/CURRENT-STATE.md
3. deepseek-tasks/results/22-round22c1-report.md
4. deepseek-tasks/results/22-round22c1-codex-acceptance.md

背景：Round 22C1 已成功删除 App.vue 自有 runningGames Map，Pinia store 已是唯一容器；不要恢复 App.vue 旧轮询链。Codex 验收编号 ACCEPT-012 判定不通过，唯一阻断是新会话守卫只存在于 store 单测，没有接入真实 GenericResourceView 生产路径。

必须修复的真实根因：
- src/components/GenericResourceView.vue 的 handleGameProcessEnded 收到 { executablePath, playTime, pid }，但当前按资源 ID 无条件 removeRunningGame；旧进程 A 的晚到事件会删除已重启的进程 B，并把 A 的 playTime 写回与 saveData。
- terminateGame 成功结果与随后 game-process-ended 事件可能重复消费、重复修改时长或重复保存。
- 当前 round22c1 测试只直接测 store，所谓“不重复保存”没有断言真实资源写入或 saveData 次数。
- onGameProcessEnded 注册后没有精确注销，组件卸载后可能残留回调。

实施要求：
1. 保持 useGameRunningStore 为唯一运行状态所有者。为会话消费设计最小、明确的类型化身份守卫，优先使用生产事件已有的 pid；如同时保留 startTime，必须说明各自来源和用途。禁止 any、as any、@ts-ignore、@ts-nocheck、unknown as X 或虚假类型。
2. handleGameProcessEnded 在删除、修改 playTime、删除 gameInitialPlayTimes、saveData 之前，必须确认事件 pid 与 store 当前会话 pid 一致，并以 remove/consume 的非 null 成功结果作为唯一一次副作用门槛。旧 pid、找不到会话、已消费的重复事件必须直接退出，不能触碰新会话、资源时长、初始时长缓存或持久化。
3. 强制终止路径必须与 process-ended 共用同一“一次消费”语义。考虑主进程可能先发 process-ended 再让 terminateGame Promise 返回，也可能反过来；无论顺序如何，只有第一个与当前会话身份匹配的完成信号可以修改一次、保存一次，第二个必须无副作用。不得仅靠资源 ID。
4. 为 onGameProcessEnded 使用精确、幂等的 unsubscribe，并在 onBeforeUnmount 调用。若 preload 当前不能返回 unsubscribe，可做最小桥接类型调整，使同一个 callback 可被 removeListener；不得使用会删除其他页面监听器的 removeAllListeners 作为常规方案，不得改 IPC channel 或扩大权限。
5. 新增/改写测试必须走真实生产处理入口（挂载 GenericResourceView 并捕获 preload 回调，或抽取一个真正被组件调用的最小类型化 production helper；不能复制实现到测试）。至少覆盖：
   - A 结束、同资源 B 已启动时，A 的旧 pid 事件不能删除 B，不能修改 playTime，saveData 0 次；
   - 当前 pid 事件成功消费，资源时长正确，只保存 1 次；
   - 相同事件重复两次，只修改/保存 1 次；
   - terminate-result 与 process-ended 两种先后顺序，都只消费/修改/保存 1 次；
   - 组件卸载后监听已精确注销，晚到事件无副作用；
   - 游戏和软件共用同一 store 的既有行为保持。
6. 只允许为上述修复最小修改 src/stores/game-running.ts、src/components/GenericResourceView.vue、必要的 preload 精确退订桥接与 global.d.ts、相关测试、CURRENT-STATE 和实施报告。不要重构 GenericResourceView，不要改 App.vue 的本轮删除结果，不要改数据库、主题、UI、资源模型、其他 IPC、批量导入或桌宠。

强制验证：
- npx tsc --noEmit --pretty false，必须 exit 0 / 0 diagnostics。
- 运行新增会话竞态/退订测试及相关 game-running 定向测试，必须 0 failed。
- npm run test:run，必须 0 failed；记录 files/passed/skipped。
- npm run build。
- git diff --check。
- 对本轮新增/修改 JS 执行 node --check；无 JS 时明确不适用。
- 核对 HEAD 仍为 4643cb00e9717c13cdae53de51c5aa62c31c86a2，origin.pushurl=DISABLED，push.default=nothing。
- 测试只能使用 :memory: 或独立临时目录，禁止访问/修改真实 SaveData。
- 真实 SaveData/database.db 必须保持 SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D、446464 bytes、UTC mtime 2026-08-12T14:35:13.0684147Z；pet-data.json 不得创建。
- 不安装依赖，不 commit/push/publish/PR，不执行 reset/checkout/restore/clean/stash，不创建 worktree，不使用 Emoji，不触碰桌宠冻结区。

完成后写 deepseek-tasks/results/22-round22c1-fix1-report.md，并同步 deepseek-tasks/CURRENT-STATE.md。报告必须列出实际文件、会话竞争时序、每个测试如何走真实生产入口、全部命令原始汇总和安全指纹。完成后停止，等待 Codex 验收，不得自行进入 Round 22C2。
```
