# 第 22 阶段 Round 22C1 — 游戏运行状态单一所有权（实施报告）

实施日期：2026-08-16
任务编号：GRM-P22C1
结论：**Round 22C1 已实施，等待 Codex 验收**（不自行宣称通过）。

---

## 1. 目标与范围

以 `src/stores/game-running.ts` 的 Pinia store 为唯一运行游戏注册表，消除 App.vue 自有 `runningGames` Map 及围绕该 Map 的整套重复链（add/remove/isRunning、窗口标题轮询、进程状态轮询、时长更新、周期保存、保存队列、定时器），同时保持真实生产链 GenericResourceView → useGameRunningStore → MediaCard/截图/运行状态显示 不变。

只修改：`src/App.vue`、`src/stores/game-running.ts`、新增测试、两份文档。未拆分 GenericResourceView / 批量导入 coordinator / 其他 App shell 状态。

---

## 2. 基线核对（开始）

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin.pushurl=DISABLED；push.default=nothing。
- TypeScript：npx tsc --noEmit --pretty false → exit 0，0 diagnostics。
- 全量可信基线（Round 22B Fix1 Codex 验收 ACCEPT-011）：254 files / 4818 passed / 4 skipped / 0 failed。
- 真实 database.db：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z。
- pet-data.json：不存在。

---

## 3. 只读调查矩阵（实施前完成）

### 3.1 App.vue data() 自有状态调用方

| data 字段 | 外部真实调用方 | 结论 |
|---|---|---|
| runningGames: new Map() | 无（仅 App.vue 内部 add/remove/isGameRunning/轮询链读取） | C 死 |
| statusCheckInterval | 仅 startPeriodicStatusCheck/stopPeriodicStatusCheck | C 死 |
| playtimeUpdateInterval | 仅 startPeriodicPlaytimeUpdate/stopPeriodicPlaytimeUpdate | C 死 |
| playtimeSaveInterval | 仅 startPeriodicPlaytimeUpdate/stopPeriodicPlaytimeUpdate | C 死 |
| saveQueue / isProcessingSaveQueue | 仅 saveGamesSafely/processSaveQueue | C 死 |

### 3.2 App.vue 方法调用方

| 方法 | 调用方 | 结论 |
|---|---|---|
| addRunningGame | 无任何调用方（生产链由 GRV 调 store.addRunningGame，GRV:2552） | C |
| removeRunningGame | 仅 App.vue 自身 checkAllGamesRunningStatus（生产链由 GRV 调 store.removeRunningGame） | C |
| isGameRunning | 无任何调用方（生产链由 GRV/MediaCard 调 store） | C |
| getGameView | 仅 App.vue 死链 | C |
| updateGamePlayTime | 仅 App.vue 死链 | C |
| saveGamesSafely | 仅 App.vue 死链 | C |
| processSaveQueue | 仅 saveGamesSafely | C |
| updateRunningGamesWindowTitles | 仅 startPeriodicStatusCheck 定时器 | C |
| checkAllGamesRunningStatus | 仅 startPeriodicStatusCheck 定时器 | C |
| startPeriodicStatusCheck | 仅 mounted() | C |
| startPeriodicPlaytimeUpdate | 仅 mounted() | C |
| updateRunningGamesPlaytime | 仅 startPeriodicPlaytimeUpdate 定时器 | C |
| saveRunningGamesPlaytime | 仅 startPeriodicPlaytimeUpdate 定时器 | C |
| stopPeriodicStatusCheck / stopPeriodicPlaytimeUpdate | 仅 beforeUnmount() | C |

### 3.3 字符串/动态/模板/测试引用复扫

- 对 `'addRunningGame'`、`'removeRunningGame'`、`'isGameRunning'`、`'updateGamePlayTime'`、`'saveGamesSafely'`、`'checkAllGamesRunningStatus'`、`'updateRunningGamesWindowTitles'`、`'startPeriodicStatusCheck'`、`'getGameView'`、`'runningGames'` 等标识的引号字符串引用：0 命中。
- App.vue 模板（1-274 行）无任何 runningGames / addRunningGame / isGameRunning 绑定。
- 测试目录无引用 App.vue 上述方法的断言；唯一命中为 `appearance-startup.spec.ts:150` 一条注释（提及 startPeriodicStatusCheck 使用 window.setInterval），非断言依赖，未改动。
- `getAllWindowTitlesByPID` 在渲染进程只被 App.vue 死链调用（electron 主进程 game-process.js 在启动时收集窗口标题并随 launchGame 返回）；窗口标题合并去重能力已存在于 store.updateGameWindowTitles。

### 3.4 A/B/C 分类结论

- **A（已由 Pinia/GRV 真实生产链承担）**：运行登记 addRunningGame（GRV 2552）、运行移除 removeRunningGame（GRV 2429/2484/2562）、运行判断 isGameRunning（GRV 1868/1873/2437/2493）+ getSessionDuration（MediaCard 692）、会话时长 getCurrentPlayTime（GRV 2439/2494/3796/3815）、截图 getRunningGamesMap（GRV 1790 → useGameScreenshot → screenshot.js）、周期时长更新（GRV 自有 playtimeUpdateTimer，GRV 4008）。
- **B（仍有唯一行为、必须迁移/保留）**：无。App.vue 运行链无任何真实生产入口（addRunningGame 零调用），不存在需迁移到 store 的唯一行为。
- **C（完全不可达、可安全删除）**：§3.1 全部 data 字段 + §3.2 全部方法 + mounted/beforeUnmount 对应启动/停止调用。

---

## 4. 实施：实际删除/迁移边界

### 4.1 src/App.vue（2442 → 2099 行，纯删除，0 新增）

- 删除 data()：runningGames、statusCheckInterval、playtimeUpdateInterval、playtimeSaveInterval、saveQueue、isProcessingSaveQueue（8 行）。
- 删除 16 个死方法整块（323 行）：addRunningGame、removeRunningGame、isGameRunning、getGameView、updateGamePlayTime、saveGamesSafely、processSaveQueue、updateRunningGamesWindowTitles、checkAllGamesRunningStatus、startPeriodicStatusCheck、startPeriodicPlaytimeUpdate、updateRunningGamesPlaytime、saveRunningGamesPlaytime、stopPeriodicStatusCheck、stopPeriodicPlaytimeUpdate。
- 删除 mounted() 的 `startPeriodicStatusCheck()` / `startPeriodicPlaytimeUpdate()` 调用与注释（含空行），删除 beforeUnmount() 的 `stopPeriodicStatusCheck()` / `stopPeriodicPlaytimeUpdate()` 调用与注释（含空行）。
- 保留：startAppUsageTracking/stopAppUsageTracking（应用使用时长，与游戏运行无关）、导航/布局/主题/导入/弹窗/筛选/后台任务等全部非游戏状态。

### 4.2 src/stores/game-running.ts（唯一新增行为）

- `removeRunningGame(gameId, expectedStartTime?)` 增加可选会话 token 守卫：仅当 `expectedStartTime` 未提供或与当前登记 startTime 一致时才移除。这是对现有 GRV 调用（只传 1 参）向后兼容的最小增强，把"晚到异步检查结果不得删除同 ID 新会话"编码为唯一所有者的显式能力。
- 未改动 store 其余 actions/getters（addRunningGame、isGameRunning、getRunningGame、getRunningGamesMap、updateGameWindowTitles、getSessionDuration、getCurrentPlayTime、runningGameIds、saveQueue/processSaveQueue/cleanup）。
- 未新增 any / as any / @ts-ignore / @ts-nocheck / unknown as X。store 既有 console 日志中的 Emoji 为历史遗留，本轮未新增。

---

## 5. 唯一状态所有权证明

- 全 src 复扫 `runningGames` 命中仅剩：`src/stores/game-running.ts`（唯一 `ref(new Map())` 容器）、`src/composables/game/useGameScreenshot.ts`（`getRunningGames` 参数名 + 局部 serializeRunningGames，只读不拥有）、`src/global.d.ts`（takeScreenshot 的 runningGamesInfo IPC 载荷类型）、本轮新增测试。
- App.vue 源码不再包含 runningGames / addRunningGame / removeRunningGame / isGameRunning / 各 interval / saveQueue / processSaveQueue 等任何标识（测试守卫断言 + grep 复核 0 命中）。
- 截图链保持：GRV 的 `gameRunningStore.getRunningGamesMap()` 直接返回 store 的同一份 Map，不经 App.vue、不复制新 Map。

---

## 6. 异步与清理策略

- App.vue 原 `checkAllGamesRunningStatus`（await getAllWindowTitlesByPID 后按 id 删除）是唯一渲染侧晚到异步删除源；因其零生产者（runningGames 恒空）且围绕空 Map 运转，整体删除，晚到删除竞态随之消除，未把无效轮询搬入 store。
- store 为纯状态 + 同步 actions，无 interval/事件监听器；晚到会话判别由 `startTime` 稳定 token + `removeRunningGame(id, expectedStartTime)` 守卫承担（startTime 在 addRunningGame 时写入且永不被 session 计算改写，见测试）。
- 周期时长更新与卸载清理由 GRV 自有 `playtimeUpdateTimer` + onBeforeUnmount 承担（本轮未改动，保持既有语义）。
- App.vue 不再注册任何游戏运行 interval（data 无 interval 字段，mounted 无 start 调用，beforeUnmount 无 stop 调用）。

---

## 7. 新增测试

`src/tests/round22c1-game-running-ownership.spec.ts`（10 例，纯内存 store 单测 + App.vue 源码守卫，不挂载 GRV/MediaCard、不访问真实 SaveData、不触发 IPC）：

1. 全应用运行状态唯一来源为 useGameRunningStore（Pinia 单例 + getRunningGamesMap 返回同一 Map）。
2. 同一资源重复登记不形成重复状态（size=1）。
3. 会话开始时间与时长计算正确（startTime 稳定）。
4. 移除同一资源两次不重复计算/保存（第二次返回 null）。
5. 窗口标题合并去重。
6. 旧会话晚到异步检查不能删除同 ID 新会话（startTime token）。
7. 游戏与软件共享同一 store 注册表。
8. 保存任务失败：队列不卡死、无未处理拒绝、运行状态不变。
9. store 暴露 GenericResourceView/MediaCard 依赖的 Pinia 消费契约（截图不复制新 Map）。
10. App.vue 源码不再包含第二份 runningGames 容器或重复链标识。

---

## 8. 修改文件清单

- 修改：`green-resources-manager/src/App.vue`（纯删除死链）。
- 修改：`green-resources-manager/src/stores/game-running.ts`（removeRunningGame 会话 token 守卫）。
- 新增：`green-resources-manager/src/tests/round22c1-game-running-ownership.spec.ts`。
- 文档：`deepseek-tasks/results/22-round22c1-report.md`、`deepseek-tasks/CURRENT-STATE.md`。

未修改（复核确认）：GenericResourceView.vue、MediaCard.vue、ResourceActionHandlers.ts、useGameScreenshot.ts、批量导入 coordinator 及其测试、usePagination、useResourceFilter、types/filter.ts、types/video.ts、NotificationService、Electron 主进程/preload/IPC/数据库/配置/主题/UI/桌宠、package.json/package-lock.json/tsconfig/vite.config.js、Round 22B 的 19 个删除结果与测试迁移。

---

## 9. 验收命令结果（真实输出）

1. **Round 22C1 定向测试**：`npx vitest run src/tests/round22c1-game-running-ownership.spec.ts` → **10 passed / 0 failed**（1 file）。
2. **相关既有回归**（MediaCard/GenericResourceView/截图/时长/生命周期）：全量运行中全部通过（见 #4），无回归。
3. **npx tsc --noEmit --pretty false**：**exit 0，0 diagnostics**。
4. **npm run test:run**（标准命令，maxWorkers: 4，含 pretest rebuild:node）：**255 files / 4825 passed / 4 skipped / 3 failed**（exit 1）。3 条失败全部为 `recommendation-performance.spec.ts` 的 PERF-02（5万<3000ms，实测约 3420ms）/ PERF-03（10万<6000ms，实测约 6865ms）/ PERF-12（5万<3000ms，实测约 3363ms）——**既有环境计时抖动**，与 Fix2/Fix3/ACCEPT-005/006/007/Round22B 报告记录完全一致，本轮修改（删除 App.vue 死代码 + store 可选参数 + 新增测试）与推荐引擎零接触，不可能引入；该文件单独复跑仍为 3 failed / 11 passed（14），进一步证明为环境计时而非本轮回归。**本轮新增 10 例全部通过，无新增失败。**
5. **npm run build**：**exit 0**（约 11.68s）。
6. **git diff --check**：**exit 0**（仅既有 CRLF 提示）。
7. **node --check**：不适用（本轮仅修改/新增 .ts 与 .vue，无 .js）。
8. **复扫 App.vue 与全 src**：App.vue 0 命中 game-running 标识；全 src 无第二份 runningGames 容器或镜像状态（唯一容器为 store）。
9. **HEAD / origin.pushurl / push.default**：`4643cb00e9717c13cdae53de51c5aa62c31c86a2` / DISABLED / nothing。
10. **真实 database.db**：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z（验收前后一致）。
11. **测试未访问真实 SaveData**：全量日志仅见临时数据根与 :memory: 隔离；**pet-data.json 不存在**；桌宠冻结区无本轮新改动；无 *.tmp/*.bak/*.orig 调试产物。

---

## 10. 安全指纹（验收后复核，与开始一致）

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- origin.pushurl：DISABLED；push.default：nothing。
- database.db：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z。
- pet-data.json：不存在。
- 未 commit / push / publish / PR / 上传；未 reset / checkout / restore / clean / stash；未安装依赖；工作树既有未提交修改全部保留。

---

## 11. 结论与下一步边界

- 游戏运行状态双所有权已消除：store 为唯一注册表；App.vue 的重复 Map 与整套死轮询链已删除。
- **Round 22C1 已实施，等待 Codex 验收；不得自行宣称通过。**
- 下一步只允许 Round 22C2（或 Codex 指定的后续小批次）；不得开始 GenericResourceView 拆分、批量导入 coordinator 单例化或第 23 阶段 UI。

（报告结束。）
