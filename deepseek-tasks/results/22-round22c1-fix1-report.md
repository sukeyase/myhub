# 第 22 阶段 Round 22C1 Fix1 — 会话竞态接入真实生产入口（实施报告）

实施日期：2026-08-16
任务编号：GRM-P22C1-Fix1
结论：**Round 22C1 Fix1 已实施，等待 Codex 验收**（不自行宣称通过，不得进入 Round 22C2）。

---

## 1. 目标

ACCEPT-012 唯一阻断：Round 22C1 的 startTime 守卫只存在于 store 单测，真实 GenericResourceView 的 `handleGameProcessEnded` / `terminateGame` 仍按资源 ID 无条件 `removeRunningGame`，旧进程 A 的晚到 pid 事件可删除已重启的新会话 B 并污染时长；`onGameProcessEnded` 注册后未精确退订。

本 Fix1 把会话身份守卫接入真实生产入口，并增加精确退订。

---

## 2. 实际修改文件

1. `src/stores/game-running.ts`：新增 `consumeRunningGame(gameId, expectedPid: number | null): number | null`（pid 守卫的一次性消费）。
2. `src/components/GenericResourceView.vue`：`terminateGame` 与 `handleGameProcessEnded` 改用 `consumeRunningGame`，以非 null 消费结果作为唯一副作用门槛；`onGameProcessEnded` 保存 unsubscribe 句柄并在 `onBeforeUnmount` 精确退订。
3. `electron/preload.js`：`onGameProcessEnded` 改为返回精确 unsubscribe（`ipcRenderer.removeListener('game-process-ended', callback)`）。
4. `src/global.d.ts`：新增全局 `GameProcessEndedEventPayload`；`terminateGame` 显式类型；`onGameProcessEnded` 返回 `(() => void)`。
5. `src/tests/round22c1-fix1-session-race.spec.ts`：新增（7 例，走真实生产入口）。
6. 文档：本报告 + `CURRENT-STATE.md`。

未修改：App.vue（保留 22C1 删除结果）、MediaCard、ResourceActionHandlers、批量导入、数据库/主题/UI/桌宠、package.json/tsconfig/vite.config.js、`public/preload.js`（主窗口实际使用 `electron/preload.js`）。

---

## 3. 会话身份设计（pid 优先，startTime 说明）

- **`consumeRunningGame(gameId, expectedPid)`**：生产完成信号的唯一副作用门槛。身份取生产事件自带的 `pid`（`game-process-ended` 与 `terminateGame` 结果都携带）。仅当 `expectedPid !== null` 且等于当前登记会话 pid 时才删除并返回会话时长；找不到会话、pid 不匹配、已消费的重复事件一律返回 null。
- **`removeRunningGame(gameId, expectedStartTime?)`**：保留 22C1 的 startTime 守卫，用于未接入 pid 的历史调用点（`removeRunningResource` 上下文回调，当前无生产调用）与既有所有权测试；不再被 terminate/process-ended 路径使用。
- 两者共用同一份 `runningGames` Map（唯一容器）；startTime 在 `addRunningGame` 时写入且永不被改写，可作辅助会话 token。

---

## 4. 会话竞争时序（两种完成信号）

强制终止时主进程会：① 发送 `game-process-ended` 事件；② 让 `terminateGame` Promise 返回（二者顺序不保证）。Fix1 让两条路径共用 `consumeRunningGame`：

- **terminate-result 先到**：`consumeRunningGame(resourceId, result.pid)` 成功 → 写 playTime + 删初始缓存 + `saveData` 一次；随后 process-ended 的 `consumeRunningGame` 返回 null → 直接退出，无副作用。
- **process-ended 先到**：同理，process-ended 消费并保存一次；随后 terminate 的消费返回 null → 只 toast，不写时长不保存。
- **旧进程 A → 新进程 B**：A 的晚到事件 pid=A 与 store 当前会话 pid=B 不匹配 → 返回 null → 不删 B、不改 playTime、不 `saveData`。

---

## 5. 每个测试如何走真实生产入口

`src/tests/round22c1-fix1-session-race.spec.ts`（真实挂载 GenericResourceView + 捕获 preload 回调 + 调用组件真实暴露的 terminateGame，未复制实现）：

1. **旧 pid 不能删新会话**：捕获的 `onGameProcessEnded` 回调 → 真实 `handleGameProcessEnded`，断言 B 未被删、saveData 0。
2. **当前 pid 成功消费**：真实 `handleGameProcessEnded`，断言 store 空、saveData 1、保存 playTime=100+30=130。
3. **重复事件只保存一次**：同一回调触发两次，saveData 仍 1。
4. **terminate 先到**：真实 `w.vm.terminateGame` + 真实回调，saveData 1、playTime 130。
5. **process-ended 先到**：真实回调 + 真实 `w.vm.terminateGame`（deferred promise 控序），saveData 1、playTime 130。
6. **卸载精确退订**：真实 `onBeforeUnmount` 调用 unsubscribe（断言恰一次、回调被移除），晚到事件无副作用。
7. **游戏与软件共用 store**：真实挂载 + 直接 store 登记，同一 Map 两项。

（辅助：`consumeRunningGame` 的纯 store 契约由 22C1 既有 `round22c1-game-running-ownership.spec.ts` 继续覆盖。）

---

## 6. 验收命令结果

1. **npx tsc --noEmit --pretty false**：exit 0，0 diagnostics。
2. **定向测试**（`round22c1-fix1-session-race.spec.ts` + `round22c1-game-running-ownership.spec.ts`）：**17 passed / 0 failed**（7 + 10）。
3. **npm run test:run**（标准命令）：**256 files / 4833 passed / 4 skipped / 2 failed**。2 条失败均为 `recommendation-performance.spec.ts` 的 PERF-03（6057ms vs 6000ms）/ PERF-12（6042ms vs 6000ms）——**既有环境计时抖动**（较 22C1 的 6865ms 已大幅收敛，仅超预算 42-57ms）；该文件单独复跑 **14/14 passed**（exit 0），证明为并行 CPU 争用而非本轮回归。**Fix1 新增 7 例全部通过，无新增失败。**
4. **npm run build**：exit 0（约 6.36s）。
5. **git diff --check**：exit 0（修复了 GRV 一处既有 trailing whitespace 后为 0）。
6. **node --check**：本轮修改 JS 为 `electron/preload.js`，`node --check electron/preload.js` exit 0。
7. **复扫**：全 src 无第二份 runningGames 容器；terminate/process-ended 生产路径已改用 `consumeRunningGame`，不再按资源 ID 无条件移除。
8. **HEAD / origin.pushurl / push.default**：`4643cb00e9717c13cdae53de51c5aa62c31c86a2` / DISABLED / nothing。
9. **真实 database.db**：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z（前后一致）。
10. **测试未访问真实 SaveData**（全 mock electronAPI + 内存路由 + 内存 pinia）；pet-data.json 不存在；无 .tmp/.bak/.orig 产物；桌宠冻结区无改动。

---

## 7. 安全指纹（验收后复核）

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- origin.pushurl：DISABLED；push.default：nothing。
- database.db：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z。
- pet-data.json：不存在。
- 未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未安装依赖；未创建 worktree；工作树既有未提交修改全部保留。

---

## 8. 结论与下一步边界

- 会话身份守卫已接入真实 GenericResourceView 生产路径，terminate/process-ended 共用一次消费，精确退订到位。
- **Round 22C1 Fix1 已实施，等待 Codex 验收；不得自行宣称通过，不得进入 Round 22C2。**

（报告结束。）
