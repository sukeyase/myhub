# 第 22 阶段 Round 22C4 Fix1 — useBackgroundTasks 异步卸载竞态修复（实施报告）

实施日期：2026-08-17
任务编号：GRM-P22C4-Fix1
结论：**Round 22C4 Fix1 已实施，等待 Codex 复验**（关闭 ACCEPT-017 阻断；不自行宣称 Round 22C4 通过，不得进入 Round 22C5）。

---

## 1. 根因

`src/composables/useBackgroundTasks.ts` 的 `loadAutoBackupSettings()` 在 `await saveManager.loadSettings()` 返回后直接调用 `startAutoBackupTimer()`，没有卸载/代次检查。若 App 在设置读取未完成时卸载，`beforeUnmount()` 先执行 `dispose()`（清 timer、移 listener）；随后旧 Promise 返回仍执行 `startAutoBackupTimer()`，在已销毁实例上重新创建 timer——listener 已移除且组件已销毁，该 timer 永远不会再被清理。

`performAutoBackup()` 存在同类竞态：dispose 后旧备份结果（成功/失败/异常）仍会更新 `lastBackupTime` 或发送成功/失败通知，构成已卸载实例的 UI 副作用。

Codex 已用 deferred Promise 独立复现（探针 1/1 failed，验收后已删除）：pending load → dispose → resolve `{ autoBackupEnabled: true, autoBackupInterval: 5 }` → `setInterval` 被调用一次、`state.autoBackupTimer` 非 null；正确行为是 0 次、timer 保持 null。

---

## 2. generation 生命周期设计

在 composable 内部引入单调递增的 `generation`（生命周期代次），不引入任何布尔 disposed 门禁：

- `let generation = 0`：实例创建时的初始代次。
- `register()`：**先** `generation += 1`（建立新生命周期代次，旧代 in-flight 异步结果全部失效），再确保设置变更监听只注册一次。重复 register 幂等（listener 不重复），但每次都推进代次。
- `dispose()`：`generation += 1`（使当前代次 in-flight 异步结果失效），再 `stopAutoBackupTimer()` + 用同一函数引用移除 listener。重复 dispose 幂等（只推进代次并重复无害清理）。
- `loadAutoBackupSettings()` / `performAutoBackup()`：发起时捕获 `const startedAt = generation`；每次 `await` 恢复后校验 `generation !== startedAt` 则直接返回（不修改状态、不创建/替换/清除 timer、不发通知、不更新 lastBackupTime）。

register() 与 dispose() 都推进代次，保证：
- 卸载（dispose）后旧代结果失效；
- 同一实例未来重新 register/load 建立新代次，旧代结果（旧 load A 或旧备份）永远无法覆盖新代（B）的状态或 timer。

---

## 3. 每个竞态的行为说明

| 场景 | 修复后行为 |
|---|---|
| pending load → dispose → resolve | await 恢复时代次不一致 → 直接返回：不修改 autoBackupInterval、不创建 timer（setInterval 0 次、timer 保持 null） |
| load A pending → dispose → 新 register/load B → A 最后返回 | A 代次已失效：不覆盖 B 的 interval、不替换/清除 B 的 timer（B 的 timer 句柄与 timeout 保持不变） |
| 重复 dispose | 每次推进代次并重复执行无害清理（timer 已 null、listener 已移除）；旧异步持续失效 |
| 正常首次 register/load（未卸载） | 代次一致 → 行为与 Fix1 前完全一致（interval 应用 + timer 启动） |
| folder-window | App.vue 不调用 register()/loadAutoBackupSettings()，代次停在初始值，无监听、无 timer（行为不变） |
| dispose 后旧备份成功晚到 | 备份已交给 SaveManager 的写入不取消（继续执行完毕）；但代次不一致 → 不更新 lastBackupTime、不发成功通知 |
| dispose 后旧备份 success:false 晚到 | 不发失败通知、不发成功通知、不更新 lastBackupTime |
| dispose 后旧备份异常晚到 | 不发失败通知（catch 内先校验代次） |
| 旧生命周期 A 备份晚到 vs 新生命周期 B | A 结果被代次门槛阻止；B 的正常成功仍更新 lastBackupTime 并只发一次成功通知 |
| performAutoBackup 中 dispose 发生在 backupEntireSaveData 交给 SaveManager 之前 | 备份尚未提交 → 不再发起真实备份写入（不算取消已提交写入） |
| 正常未卸载的备份成功/失败/异常 | 代次一致 → 成功/失败通知语义与 Fix1 前完全一致 |

---

## 4. 新增测试逐项映射（round22c4-background-tasks.spec.ts，原 29 例 + 新增 8 例 = 37 例）

新增 describe `useBackgroundTasks 异步卸载竞态（Round 22C4 Fix1）`：

| 验收要求 | 测试 |
|---|---|
| pending load → dispose → resolve 无副作用 | `pending load → dispose → resolve：不修改状态、不创建 timer` |
| 旧 A 晚到不得覆盖新 B / 替换或清除 B timer | `旧 load A 晚到不覆盖新 load B（generation 失效，B timer 不被替换/清除）` |
| 重复 dispose 幂等且旧异步失效 | `重复 dispose 幂等且旧异步持续失效` |
| 正常首次 register/load 行为保持不变 | `正常首次 register/load 行为保持不变（未卸载时应用设置并启动 timer）` |
| folder-window 行为保持不变 | 既有 App.vue 集成测试 `folder-window 不加载设置、不注册 listener、不启动 timer`（本 Fix1 未触碰 App.vue 与 folder-window 分支） |
| dispose 后旧备份成功晚到 | `dispose 后旧备份成功晚到：不更新 lastBackupTime、不发成功通知`（先断言 backupEntireSaveData 已被调用 1 次 = 备份已提交不取消） |
| dispose 后旧备份 success:false 晚到 | `dispose 后旧备份 success:false 晚到：不发失败通知` |
| dispose 后旧备份异常晚到 | `dispose 后旧备份异常晚到：不发失败通知` |
| 旧 A 晚于新 B 的备份结果互不影响 | `旧生命周期 A 的备份晚到不影响新生命周期 B`（A 成功被阻止；B 成功更新一次 lastBackupTime + 一次成功通知） |
| 正常未卸载成功/失败通知语义不变 | 既有测试 `备份成功只更新一次 lastBackupTime 并调用一次成功通知`、`success:false 调用失败通知，不更新 lastBackupTime`、`backup 抛错时调用失败通知且无未处理拒绝` |

测试全部使用注入的内存 timer host（deferred 手动 fire）/内存事件 host/typed mock saveManager（loadSettings 与 backupEntireSaveData 均可返回 deferred promise）/typed mock notifier，绝不等待真实分钟定时器；无 any/类型逃逸。

**有效性证明**：临时移除 loadAutoBackupSettings 中的代次检查后重跑，`pending load → dispose → resolve`（expected 5 to be +0）、`旧 load A 晚到不覆盖新 load B`（expected 5 to be 10）、`重复 dispose 幂等`（expected 5 to be +0）三条竞态测试精确失败；恢复修复后 37/37 全绿。

---

## 5. 实际修改文件

| 文件 | 变更 | 说明 |
|---|---|---|
| `src/composables/useBackgroundTasks.ts` | 修改 | 新增 generation 生命周期代次（register/dispose 推进、异步方法捕获并校验）；loadAutoBackupSettings/performAutoBackup 每次 await 恢复后校验代次 |
| `src/tests/round22c4-background-tasks.spec.ts` | 修改 | 新增 deferred 辅助与 8 例竞态测试（37 例总计） |
| `deepseek-tasks/results/22-round22c4-fix1-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 更新 | §1/§4/§6/§7/§8 同步（见 §8） |

未修改 src/App.vue（本 Fix1 无需薄适配改动，App.vue 当前 M 状态为 Round 22C4 既有未提交修改）；未修改其他产品代码、测试、配置。

---

## 6. 命令汇总（真实输出）

1. **npx tsc --noEmit --pretty false**：exit 0，0 diagnostics（多次复跑确认）。
2. **Fix1 竞态测试**（新增 8 例）：全绿；回退验证 3/3 失败、恢复后 37/37 全绿。
3. **原 round22c4-background-tasks.spec.ts 全部测试**：**37 passed / 0 failed**（含原 29 例）。
4. **定向 5 文件**（round22c4-background-tasks + round22c3-app-shell + round22c2-navigation + settings-save-queue + data-root-isolation）：**103 passed / 0 failed**。
5. **npm run test:run 标准命令**（3 次，未降低并发、未调整阈值/超时）：
   - 第 1 次：259 files / 4917 passed / 4 skipped / 4 failed（PERF-02 3563ms/3000ms、PERF-03 7256ms/6000ms、PERF-12 3407ms/3000ms 计时抖动 + round3-navigation 冷缓存 GenericResourceView 编译争用超时）。
   - 第 2 次：259 files / 4918 passed / 4 skipped / 3 failed（仅 PERF-02 3193ms/3000ms、PERF-03 6559ms/6000ms、PERF-12 3081ms/3000ms）。
   - 第 3 次：259 files / 4918 passed / 4 skipped / 3 failed（PERF-03 7105ms/6000ms、PERF-12 3313ms/3000ms + round3 冷编译争用）。
   - 全部失败均为既有环境抖动：round3 单独复跑 42/42 通过；PERF 在低负载时 14/14 通过，本机今日持续高负载下偶发预算边缘超时（与 Round 22C1/22C2/22C2-Fix1/22C3/22C4 记录的同一环境限制一致；ACCEPT-017 验收机曾记录 259 files / 4913 passed / 4 skipped / 0 failed）。Fix1 相关测试与全部 5 个定向文件在全量运行中 0 失败。
6. **npm run build**：exit 0（897 modules transformed / built in 6.41s；仅既有 Sass/Vite 警告）。
7. **git diff --check**：exit 0。
8. **node --check**：本轮修改/新增文件均为 .ts/.md，无 JS 文件，**不适用**。

---

## 7. 安全指纹

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- origin.pushurl：DISABLED；push.default：nothing。
- database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（前后一致）。
- SaveData/Settings/pet-data.json：不存在。
- 测试全 mock/内存/临时目录：新测试对 backupEntireSaveData 全部使用 typed mock（含 deferred），绝不调用真实备份；未访问真实 SaveData；桌宠冻结区无改动。
- 应用目录扫描无 .tmp/.bak/.orig 产物；无临时竞态探针（Codex 探针已删除，本 Fix1 未新建任何探针文件）。
- 未 commit/push/publish/创建 PR/安装依赖/reset/checkout/restore/clean/stash/创建 worktree；保留工作树全部既有未提交修改。
- 本轮修改文件无 Emoji；无代码级 any/as any/unknown as X/@ts-ignore/@ts-nocheck/宽泛索引签名（含新增测试）。

---

## 8. 文档同步

- `deepseek-tasks/CURRENT-STATE.md`：§1 当前定位、§4 最新可核实工程证据、§6 下一轮唯一任务、§7 阶段状态表、§8 调整日志（新增 PLAN-018 条目）。
- `deepseek-tasks/MASTER-PLAN.md`：阶段结构无变化，未修改。

---

## 9. 未完成事项与下一轮边界

- 本机标准 `npm run test:run` 仍受既有 PERF 计时抖动与冷编译争用影响（非 Fix1 引入，独立复跑 round3 42/42、PERF 低负载 14/14）；建议 Codex 在验收机按标准命令复核 0 failed。
- **Round 22C4 Fix1 已实施，等待 Codex 复验；不自行宣称 Round 22C4 通过，不得开始 Round 22C5。**

（报告结束。）