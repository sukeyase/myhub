# 第 22 阶段 Round 22C4 — App 自动备份后台任务域收敛到 useBackgroundTasks（实施报告）

实施日期：2026-08-17
任务编号：GRM-P22C4
结论：**Round 22C4 已实施，等待 Codex 验收**（不自行宣称通过，不得进入 Round 22C5）。

---

## 1. 目标

新增 `src/composables/useBackgroundTasks.ts`，本批只迁移 App.vue 的自动备份状态与生命周期（设置读取、interval 状态、定时器启停、备份执行、auto-backup-interval-changed 事件监听与卸载清理）。应用使用时长跟踪、文件丢失检测、缩放提示、安全键等其他后台任务继续留在 App.vue，未顺带迁移。

---

## 2. 实际修改文件

| 文件 | 变更 | 说明 |
|---|---|---|
| `src/composables/useBackgroundTasks.ts` | 新增 | 自动备份后台任务域唯一实现（见 §3 所有权对照） |
| `src/App.vue` | 修改 | 删除 data 中 autoBackupInterval/autoBackupTimer/lastBackupTime；删除 loadAutoBackupSettings/performAutoBackup/startAutoBackupTimer/stopAutoBackupTimer 四个方法体；删除匿名 auto-backup-interval-changed listener；mounted 主窗口流程改薄调用 `this.backgroundTasks.register()` + `await this.backgroundTasks.loadAutoBackupSettings()`；created() 构造 `useBackgroundTasks({ saveManager, notifier: notificationService })`；beforeUnmount 顶部调用 `this.backgroundTasks.dispose()` 并移除旧 `stopAutoBackupTimer()` |
| `src/tests/round22c4-background-tasks.spec.ts` | 新增 | 29 例（见 §4 测试映射） |
| `deepseek-tasks/results/22-round22c4-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 更新 | §1/§4/§6/§7/§8 同步（见 §8） |

未修改：GenericResourceView、useBatchImportCoordinator、useNavigation、useAppShell、router、preload/IPC、数据库、资源模型、主题/视觉样式、桌宠区域、package.json/tsconfig/vite.config.js 及其他页面。

---

## 3. 自动备份所有权前后对照

| 状态/规则/监听 | 迁移前（App.vue） | 迁移后（useBackgroundTasks.ts） |
|---|---|---|
| autoBackupInterval（默认 0） | data() 字段 | state.autoBackupInterval（reactive） |
| autoBackupTimer（默认 null） | data() 字段（隐式 any） | state.autoBackupTimer: number \| null（对应注入 timer host 的句柄类型） |
| lastBackupTime（默认 null） | data() 字段 | state.lastBackupTime: Date \| null |
| loadAutoBackupSettings | App.vue 方法（loadSettings → enabled ? interval\|\|5 : 0 → start） | useBackgroundTasks.loadAutoBackupSettings（同语义；settings 缺失/失败吞错） |
| performAutoBackup | App.vue 方法（再次 loadSettings → maxBackupCount\|\|5 → backupEntireSaveData → 成功/失败通知） | useBackgroundTasks.performAutoBackup（同语义；now() 可注入稳定 lastBackupTime） |
| startAutoBackupTimer / stopAutoBackupTimer | App.vue 方法（setInterval/clearInterval 直接调用） | useBackgroundTasks.start/stopAutoBackupTimer（注入 timer host；interval * 60 * 1000） |
| auto-backup-interval-changed 监听 | App.vue 匿名 window.addEventListener（从不移除，潜在泄漏） | useBackgroundTasks 稳定函数引用 onAutoBackupIntervalChanged；register() 注册一次，dispose() 精确移除 |
| 卸载清理 | App.vue beforeUnmount 调 stopAutoBackupTimer（listener 从不移除） | beforeUnmount → this.backgroundTasks.dispose()（清除 timer + listener，幂等） |
| folder-window | 提前 return，不加载/不注册 | 不变：register()/loadAutoBackupSettings() 只在主窗口 mounted 流程调用；folder-window 提前 return 在其之前 |

唯一所有权复扫：`src/App.vue` 中 `setInterval(`/`clearInterval(`/`auto-backup-interval-changed`/`this.autoBackupInterval`/`this.autoBackupTimer`/`this.lastBackupTime`/`this.performAutoBackup`/`this.startAutoBackupTimer`/`this.stopAutoBackupTimer`/`autoBackupInterval: 0`/`lastBackupTime: null` = 0 命中；App.vue 仅剩薄调用（register/loadAutoBackupSettings/dispose）。应用使用时长跟踪（startAppUsageTracking/stopAppUsageTracking/appSessionStartTime/appUsageTimer）仍完整保留在 App.vue。

---

## 4. 测试映射（round22c4-background-tasks.spec.ts，29 例）

| 任务要求 | 测试 |
|---|---|
| 1 初始 interval=0/timer=null/lastBackupTime=null | `初始 interval=0、timer=null、lastBackupTime=null` |
| 2 enabled=true 且配置 interval 按配置启动 | `enabled=true 且配置 interval 时按配置启动` |
| 3 enabled=true interval 缺失/为 0 用默认 5 | `enabled=true 且 interval 缺失或为 0 时使用默认 5` |
| 4 enabled=false interval=0 且无 timer | `enabled=false 时 interval=0 且无 timer` |
| 5 settings=null 不抛错不误启动 | `settings=null 时不抛错、不误启动` |
| 6 loadSettings reject 无 unhandled rejection | `loadSettings reject 时无 unhandled rejection（内部吞错）` |
| 7 start 先清理旧 timer 同一时刻一个 | `start 每次先清理旧 timer，同一时刻最多一个 timer` |
| 8 interval <= 0 不创建 timer | `interval <= 0 不创建 timer` |
| 9 interval 换算成分钟毫秒 | `interval 正确换算成分钟毫秒（* 60 * 1000）` |
| 10 timer callback 调用 performAutoBackup | `timer callback 真实调用 performAutoBackup` |
| 11 maxBackupCount 按配置传给 backupEntireSaveData | `maxBackupCount 按配置传给 backupEntireSaveData` |
| 12 maxBackupCount 缺失/为 0 默认 5 | `maxBackupCount 缺失或为 0 时保持默认 5` |
| 13 成功只更新一次 lastBackupTime + 一次成功通知 | `备份成功只更新一次 lastBackupTime 并调用一次成功通知` |
| 14 success:false 失败通知且不更新 lastBackupTime | `success:false 调用失败通知，不更新 lastBackupTime` |
| 15 loadSettings/backup 抛错失败通知且无未处理拒绝 | `backup 抛错时调用失败通知且无未处理拒绝` + `performAutoBackup 中 loadSettings 抛错时调用失败通知且无未处理拒绝` |
| 16 事件更新 interval 并替换旧 timer | `auto-backup-interval-changed 更新 interval 并替换旧 timer` + `事件 interval 缺失/为 0 时按 interval \|\| 0 处理（不创建 timer）` |
| 17 listener 只注册一次 | `listener 只注册一次（重复 register 幂等）` |
| 18 dispose 同一引用移除 listener 并清除 timer | `dispose 使用同一函数引用移除 listener 并清除 timer` |
| 19 重复 stop/dispose 幂等 | `重复 stop/dispose 幂等，不遗留 timer/listener` |
| 20 真实 App.vue 主窗口薄入口 | `主窗口启动走 backgroundTasks 薄入口：enabled=true 且 interval 缺失时按默认 5 启动 timer` |
| 21 真实 App.vue folder-window 不加载/不注册/不启动 | `folder-window 不加载设置、不注册 listener、不启动 timer` |
| 22 真实 App.vue 卸载后 timer/listener 清理 | `卸载后 timer 与 listener 均被清理（dispose 使用同一函数引用）` |
| 23 App.vue 无自动备份状态机/setInterval/匿名 listener | `App.vue 不再包含自动备份状态机、setInterval/clearInterval 或匿名 auto-backup listener` |
| 24 使用时长跟踪保留在 App.vue | `应用使用时长跟踪仍保留在 App.vue（本轮未越界迁移）` |
| 25 useNavigation/useAppShell/批量导入/卸载不回归 | `useNavigation、useAppShell、批量导入与现有卸载行为不回归` + 定向运行既有套件 |

单元测试全部使用注入的内存 timer host（MemoryTimerHost，手动 fire）/内存事件 host（MemoryEventHost，按函数引用过滤移除）/mock saveManager（loadSettings/backupEntireSaveData 均为 typed vi.fn）/mock notifier/固定 now()，绝不等待真实分钟定时器；App 集成复用真实 App.vue 挂载（typed ElectronApiMock + 内存路由 + 内存 SaveManager + Pinia），并通过 spyOn(window.setInterval/clearInterval/addEventListener/removeEventListener) 验证真实 window 生命周期。

---

## 5. 事件与 timer 生命周期

- register()：`listenerRegistered` 标志保证只注册一次 `auto-backup-interval-changed`（稳定引用 onAutoBackupIntervalChanged）；主窗口 mounted 在 folder-window 提前 return 之后调用，folder-window 永不注册。
- startAutoBackupTimer()：先 stopAutoBackupTimer()（同一时刻最多一个 timer）；interval <= 0 直接返回；否则 timerHost.setInterval(callback, autoBackupInterval * 60 * 1000)，callback 内 `void performAutoBackup()`（不产生未处理拒绝）。
- stopAutoBackupTimer()：仅当句柄非 null 时 clearInterval 并置 null；幂等。
- dispose()：stopAutoBackupTimer() + 用同一函数引用 removeEventListener + listenerRegistered 置 false；幂等，重复调用安全。
- beforeUnmount（App.vue）：`this.shell.dispose()` 之后立即 `this.backgroundTasks.dispose()`，位于 folder-window 提前 return 之前，任何分支都清理。

---

## 6. 命令汇总（真实输出）

1. **npx tsc --noEmit --pretty false**：exit 0，0 diagnostics（实施后多次复跑确认）。
2. **新测试**（round22c4-background-tasks）：**29 passed / 0 failed**。
3. **定向 5 文件**（round22c4-background-tasks + round22c3-app-shell + round22c2-navigation + settings-save-queue + data-root-isolation）：**95 passed / 0 failed**。
4. **npm run test:run 标准命令**（共 3 次）：
   - 第 1 次：259 files / 4912 passed / 4 skipped / 1 failed（仅 recommendation-performance PERF-03 6320ms vs 6000ms 计时抖动）。
   - 第 2 次：259 files / 4909 passed / 4 skipped / 4 failed（PERF-02 3564ms/3000ms、PERF-03 6627ms/6000ms、PERF-12 3260ms/3000ms 计时抖动 + round3-navigation 冷缓存 GenericResourceView 编译争用超时）。
   - 第 3 次：259 files / 4912 passed / 4 skipped / 1 failed（仅 PERF-12 3004ms vs 3000ms，超预算 4ms）。
   - 全部失败均为既有环境抖动：单独复跑 recommendation-performance 14/14 通过、round3-navigation 42/42 通过；与 Round 22C1/22C2/22C2-Fix1/22C3 记录一致（本机标准并行度下无法稳定满足 PERF 硬预算），非 Round 22C4 引入。本轮新增/相关测试（round22c4 29、round22c3 21、round22c2 28、settings-save-queue、data-root-isolation）在全量运行中全绿。
5. **npm run build**：exit 0（897 modules transformed / built in 8.74s；仅既有 Sass/Vite 警告）。
6. **git diff --check**：exit 0。
7. **node --check**：本轮修改/新增文件均为 .ts/.vue/.md，无 JS 文件，**不适用**。

---

## 7. 安全指纹

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- origin.pushurl：DISABLED；push.default：nothing。
- database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（前后一致）。
- SaveData/Settings/pet-data.json：不存在。
- 测试全 mock/内存/临时目录：新测试对 backupEntireSaveData 全部使用 typed mock，绝不调用真实备份；未访问真实 SaveData；桌宠冻结区无改动。
- 应用目录扫描无 .tmp/.bak/.orig 产物（仓库根 `results/02-result.md.bak` 为 2026-07-13 既有历史文件，非本轮产生）。
- 未 commit/push/publish/创建 PR/安装依赖/reset/checkout/restore/clean/stash/创建 worktree；保留工作树全部既有未提交修改。
- 本轮新增文件无 Emoji（正则扫描 0 命中）。

---

## 8. 文档同步

- `deepseek-tasks/CURRENT-STATE.md`：§1 当前定位、§4 最新可核实工程证据、§6 下一轮唯一任务、§7 阶段状态表、§8 调整日志（新增 PLAN-017 条目）。
- `deepseek-tasks/MASTER-PLAN.md`：阶段结构无变化，未修改。

---

## 9. 未完成事项与下一轮边界

- 本机标准 `npm run test:run` 仍受既有 PERF 计时抖动与冷编译争用影响（独立复跑全部通过）；建议 Codex 在验收机按标准命令复核 0 failed。
- Round 22C 后续小批次（App 其他状态域收敛，如安全键、缩放提示、文件丢失检测等）待本批验收通过后按 ACCEPT 结论逐批推进。
- **Round 22C4 已实施，等待 Codex 验收；不得自行宣称通过，不得进入 Round 22C5。**

（报告结束。）