# 第 22 阶段 Round 22C5 — App 应用使用时长跟踪生命周期收敛到 useAppUsageTracking（实施报告）

实施日期：2026-08-17
任务编号：GRM-P22C5
结论：**Round 22C5 已实施，等待 Codex 验收**（不自行宣称通过，不得提前开始 Round 22C6 或 GenericResourceView 拆分）。

---

## 1. 目标

新增 `src/composables/useAppUsageTracking.ts`，把 App.vue 的 `startAppUsageTracking` / `stopAppUsageTracking` 及其生命周期所有权（启动、停止、重复调用、pending 竞态、卸载清理）收敛为单一实现；App.vue 只保留构造注入与薄生命周期调用。未修改 GenericResourceView 或其他 App 状态域，未进入第 23 阶段 UI。

---

## 2. 死字段复扫结论

全仓库复扫（src/electron/public/scripts/pages/tests）确认：
- `appUsageTimer`：App.vue data 声明后从未赋值、从未读取，无任何真实消费者（定时器用途）。
- `appSessionStartTime`：App.vue data 声明 + 方法内赋值/清空，从未被任何代码读取。
- 两者均为死字段 → 从 App.vue 删除；未在新 composable 中制造虚假 timer（本状态域无周期任务需求）。

---

## 3. 所有权前后对照

| 状态/方法 | 迁移前（App.vue） | 迁移后 |
|---|---|---|
| startAppUsageTracking | App.vue 方法（await saveManager.startUsageTracking + 赋值死字段 + console 日志） | useAppUsageTracking.start()（单一实现） |
| stopAppUsageTracking | App.vue 方法（await saveManager.endUsageTracking + 清空死字段 + console 日志） | useAppUsageTracking.dispose()/stop()（委托唯一 endTransition 实现） |
| appSessionStartTime / appUsageTimer | App.vue data 死字段 | 已删除（零消费者） |
| mounted 启动 | `await this.startAppUsageTracking()` | `await this.usageTracking.start()`（薄调用） |
| beforeUnmount 停止 | `this.stopAppUsageTracking()`（fire-and-forget） | `this.usageTracking.dispose()`（fire-and-forget；pending start 成功后自动串联 end） |
| SaveManager.startUsageTracking/endUsageTracking 生产调用 | App.vue 直接调用 | 唯一位于 useAppUsageTracking.ts |

---

## 4. 生命周期语义（useAppUsageTracking 实现）

内部状态：`phase: idle | starting | active | ended` + `disposed` 标志 + `endRequestedWhileStarting` 标志。

| 场景 | 行为 |
|---|---|
| 正常 start | idle → starting → startUsageTracking 一次 → active + 日志 |
| 活跃期重复 start | 幂等无操作，不重复调用 |
| start 仍 pending 时重复 start | 共用同一 in-flight 启动（返回同一 promise），不产生第二个调用 |
| start 成功后 dispose/stop | endUsageTracking 恰好一次（active → ended） |
| 重复 dispose/stop | 完全幂等，不重复 end |
| start pending 时先 dispose 再成功 | 标记 endRequestedWhileStarting；start 成功后串联一次 end（不留下已启动未结束的会话） |
| start pending 时先 dispose 再失败 | 不错误调用 end；阶段置 ended；错误日志 |
| start 抛错（未卸载） | 记录错误、不调用 end、start() resolve 无未处理拒绝 |
| end 抛错 | 记录错误、stop()/dispose() resolve 无未处理拒绝 |
| dispose 后再次 start | 永久安全无副作用（disposed 标志；本状态域无重注册需求，不建立可重注册机制） |
| 旧异步结果晚到 | runStart/runEnd 内代次/阶段校验：卸载后不得恢复 active、不得重复 end |

依赖注入：最小 `AppUsageTrackingSaveManager`（仅 startUsageTracking/endUsageTracking）、最小 `AppUsageTrackingLogger`（log/error，生产默认 console；错误不转为用户通知）。不使用真实 timer；不更改 SaveManager 持久化格式或 IPC。

---

## 5. 实际修改文件

| 文件 | 变更 | 说明 |
|---|---|---|
| `src/composables/useAppUsageTracking.ts` | 新增 | 使用时长跟踪生命周期唯一实现（见 §3/§4） |
| `src/App.vue` | 修改 | import + created() 注入 `useAppUsageTracking({ saveManager })`；删除 data 死字段（appSessionStartTime/appUsageTimer）；删除两个方法体；mounted 薄调用 `await this.usageTracking.start()`；beforeUnmount 薄调用 `this.usageTracking.dispose()` |
| `src/tests/round22c5-app-usage-tracking.spec.ts` | 新增 | 18 例（10 单元 + 4 App 集成 + 4 源码门禁） |
| `src/tests/round22c4-background-tasks.spec.ts` | 最小更新 | 上一轮"应用使用时长仍保留在 App"所有权断言改为 C5 新边界（App 不再拥有方法体/死字段、仅薄调用 composable），见 §6 |
| `deepseek-tasks/results/22-round22c5-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 更新 | §1/§4/§6/§7/§8 同步（见 §9） |

未修改：GenericResourceView、useBackgroundTasks、useNavigation、useAppShell、IPC/preload/electron 主进程、SaveManager 实现与数据库、路由、主题、UI 样式、国际化、批量导入、资源动作、媒体播放、桌宠冻结区、MASTER-PLAN、依赖、tsconfig。

---

## 6. 既有测试更新说明（round22c4-background-tasks.spec.ts）

仅更新一处所有权断言（原"应用使用时长跟踪仍保留在 App.vue（本轮未越界迁移）"）：因 C5 将使用时长域迁入新 composable，原断言改为验证新边界——App.vue 不再包含 `startAppUsageTracking`/`stopAppUsageTracking`/`appSessionStartTime`/`appUsageTimer`，且包含 `this.usageTracking = useAppUsageTracking({ saveManager })`、`await this.usageTracking.start()`、`this.usageTracking.dispose()` 薄调用。该文件其余 42 例未改。

---

## 7. 测试映射（round22c5-app-usage-tracking.spec.ts，18 例）

单元（10）：正常 start / 活跃期重复 start / pending start 重复调用共用一次 / 正常 stop end 一次 / 重复 stop·dispose 幂等 / pending start 后先 dispose 再成功串联一次 end / 再失败不调用 end / start 抛错容错 / end 抛错容错 / dispose 后 start 无副作用。

App 集成（4）：主窗口启动 start 一次 / folder-window 不调用 start·end / 主窗口卸载 end 一次 / 快速挂载后卸载且 start 仍 pending 时最终正确结束且无未处理拒绝（deferred start mock）。

源码门禁（4）：App.vue 不再拥有方法体或死字段 / App.vue 薄适配 / SaveManager 生产调用唯一位于 composable 且无 setInterval·clearInterval / GenericResourceView 零修改。

测试全部使用 typed mock（SaveManager/Logger）与 deferred Promise，未访问真实 SaveData；无 any/as any/unknown as X/@ts-ignore/@ts-nocheck/宽泛索引签名。

---

## 8. 命令汇总（真实输出）

1. **npx tsc --noEmit --pretty false**：exit 0，0 diagnostics（实施后多次复跑确认）。
2. **新测试**（round22c5-app-usage-tracking）：**18 passed / 0 failed**。
3. **定向 6 文件**（round22c5-app-usage-tracking + round22c4-background-tasks + round22c3-app-shell + round22c2-navigation + settings-save-queue + data-root-isolation）：**127 passed / 0 failed**。
4. **npm run test:run 标准命令**：260 files / 4943 passed / 4 skipped / 2 failed；2 失败均为既有 recommendation-performance PERF-03（6451ms/6000ms）与 PERF-12（6145ms/6000ms）计时抖动，单独复跑该文件 14/14 通过，非本轮引入（与既往各轮记录的同一环境限制一致）。
5. **npm run build**：exit 0（898 modules transformed / 7.38s；仅既有 Sass/Vite 警告）。
6. **git diff --check**：exit 0。
7. **node --check**：本轮修改/新增文件均为 .ts/.vue/.md，无 JS 文件，**不适用**。
8. **类型逃逸复扫**：useAppUsageTracking.ts / round22c5-app-usage-tracking.spec.ts / round22c4-background-tasks.spec.ts 的 any/as any/unknown as X/@ts-ignore/@ts-nocheck/宽泛索引签名 = 0（仅文档注释提及禁令）。

---

## 9. 安全指纹

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- origin.pushurl：DISABLED；push.default：nothing。
- database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（前后一致）。
- SaveData/Settings/pet-data.json：不存在。
- 测试全 mock/内存（SaveManager.startUsageTracking/endUsageTracking 全部 spy/mock），未访问真实 SaveData；桌宠冻结区无改动。
- 应用目录扫描无 .tmp/.bak/.orig 产物。
- 未 commit/push/publish/创建 PR/安装依赖/reset/checkout/restore/clean/stash/创建 worktree；保留工作树全部既有未提交修改。
- 本轮新增文件无 Emoji。

---

## 10. 文档同步

- `deepseek-tasks/CURRENT-STATE.md`：§1 当前定位、§4 最新可核实工程证据、§6 下一轮唯一任务、§7 阶段状态表、§8 调整日志（新增 PLAN-020 条目）。
- `deepseek-tasks/MASTER-PLAN.md`：阶段结构无变化，未修改。

---

## 11. 未完成事项与下一轮边界

- 本机标准 `npm run test:run` 仍受既有 PERF 计时抖动影响（单独复跑 PERF 14/14 通过）；建议 Codex 在验收机按标准命令复核 0 failed。
- Round 22C 后续小批次待验收通过后按 ACCEPT 结论推进；GenericResourceView 拆分不在本批。
- **Round 22C5 已实施，等待 Codex 验收；不自行宣称通过，不提前开始 Round 22C6。**

（报告结束。）