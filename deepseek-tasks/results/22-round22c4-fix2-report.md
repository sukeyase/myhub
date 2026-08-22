# 第 22 阶段 Round 22C4 Fix2 — 重复 register/dispose 幂等修复（实施报告 · 文档补录）

实施日期：2026-08-17
任务编号：GRM-P22C4-Fix2
文档性质：**文档补录**。Fix2 技术实现此前已完成并经过 Codex ACCEPT-019 独立核查；本报告是依据当前实际工作树、Fix1 实施报告与 ACCEPT-019 验收证据补录的正式实施记录，不伪造此前不存在的执行时间或命令。
结论：**Round 22C4 Fix2 文档已补录，等待 Codex 文档闭环复验；不自行宣称 Round 22C4 通过，不得进入 Round 22C5。**

---

## 1. 背景与 ACCEPT-018 根因

ACCEPT-018（Fix1 复验）指出：`useBackgroundTasks.ts` 的 `register()` 在 `listenerRegistered` 幂等判断之前无条件执行 `generation += 1`。因此同一活跃生命周期内重复调用本应幂等的 `register()`，会使正在进行的 `loadAutoBackupSettings()` 或 `performAutoBackup()` 被错误判定为旧代并静默丢弃。

Codex 独立最小复现：register → 启动 deferred settings load → 再次 register → settings 返回 enabled/5。实际结果为 `autoBackupInterval === 0` 且 `setInterval` 0 次；正确结果应为 interval 5 且 timer 创建一次。

---

## 2. Fix2 修复：lifecycleActive + generation 真实转换规则（依据当前工作树如实记录）

`src/composables/useBackgroundTasks.ts` 引入显式 `lifecycleActive` 状态（初始为 true，保留创建后可直接调用 load/backup 的既有行为），generation 只在真实生命周期转换时推进：

| 操作 | lifecycleActive 转换 | generation | listenerRegistered |
|---|---|---|---|
| 初始 | true | 0 | false |
| register()（活跃中，首次） | true → true（不变） | 不推进 | false → true（注册一次） |
| register()（活跃中，重复） | true → true（不变） | 不推进 | true（不变，不重复注册） |
| dispose()（active → inactive） | true → false | +1（in-flight 异步结果失效） | true → false（精确移除） |
| dispose()（已 inactive，重复） | false → false（不变） | 不推进 | false（不变） |
| register()（inactive → active，dispose 后首次） | false → true | +1（建立新生命周期） | false → true（重新注册） |

语义要点：
1. 同一活跃生命周期内重复 `register()` 完全幂等：listener 仍只有一个、generation 不推进、pending load/backup 不失效、timer/状态/通知行为不变。
2. `dispose()` 使当前活跃生命周期失效：清除 timer、精确移除 listener、推进 generation，当前代 pending load/backup 按 Fix1 规则失效；已提交给 SaveManager 的备份不取消，但卸载后不得更新状态或通知。
3. `dispose()` 后首次 `register()` 建立新生命周期（inactive → active 推进 generation）；旧生命周期 A 的异步结果继续失效；不使用永久 disposed 布尔值阻止重用。
4. 重复 `dispose()` 完全幂等：不重复清理、无多余 generation 递增、无可观察副作用。

---

## 3. 新增测试（round22c4-background-tasks.spec.ts：37 → 43 例）

Fix2 新增 6 例确定性 deferred-Promise 测试，逐项映射：

| 验收要求 | 测试 |
|---|---|
| register → pending load → 重复 register → resolve：interval 正常更新、timer 创建一次、listener 只有一个 | `register → pending load → 重复 register → resolve：interval/timer 正常、listener 只有一个` |
| register → pending backup 成功 → 重复 register → resolve：lastBackupTime 一次、success 一次 | `register → pending backup 成功 → 重复 register → resolve：lastBackupTime 一次、success 一次` |
| register → pending backup success:false → 重复 register → 完成：正常失败通知一次 | `register → pending backup success:false → 重复 register → 完成：正常失败通知一次` |
| register → pending backup 异常 → 重复 register → 完成：正常失败通知一次 | `register → pending backup 异常 → 重复 register → 完成：正常失败通知一次` |
| dispose → 重复 dispose：timer/listener 清理一次且保持清理状态、旧异步结果无副作用 | `dispose → 重复 dispose：timer/listener 只清理一次且保持清理状态、旧异步结果无副作用` |
| dispose → register → 重复 register → 新 load/backup：新生命周期正常、旧 A 晚到不影响新 B | `dispose → register → 重复 register → 新 load/backup：新生命周期正常、旧 A 晚到不影响新 B` |

Fix1 的全部 37 例竞态测试保留并通过（ACCEPT-017 修复不回退）。测试全部使用注入的内存 timer host / 内存事件 host / typed mock saveManager（deferred Promise 控制完成顺序）/ typed mock notifier，绝不等待真实分钟定时器；无 any/类型逃逸。

---

## 4. 验证结果（区分两类证据）

### 4.1 Codex ACCEPT-019 已独立验证的结果（验收机）

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：5 files / 109 passed / 0 failed。
- 标准全量 `npm run test:run`：259 files / 4927 passed / 4 skipped / 0 failed。
- `npm run build`：通过，897 modules transformed，5.57s；仅既有构建警告。
- `git diff --check`：exit 0；无 whitespace error。
- 本轮实际变更无 JavaScript，`node --check` 不适用。

### 4.2 本次文档补录实际重新运行的结果（本机）

1. **npx tsc --noEmit --pretty false**：exit 0，0 diagnostics。
2. **定向 5 文件**（round22c4-background-tasks + round22c3-app-shell + round22c2-navigation + settings-save-queue + data-root-isolation）：**109 passed / 0 failed**。
3. **npm run test:run 标准命令**：259 files / 4925 passed / 4 skipped / 2 failed；2 失败均为既有 recommendation-performance PERF-03（6276ms/6000ms）与 PERF-12（6252ms/6000ms）计时抖动，单独复跑该文件 14/14 通过，非本补录轮引入（与既往各轮记录的同一环境限制一致）。
4. **npm run build**：exit 0（897 modules transformed / 6.38s；仅既有 Sass/Vite 警告）。
5. **git diff --check**：exit 0。
6. **node --check**：本轮仅修改 Markdown 文档，无 JavaScript 修改，**不适用**。

---

## 5. 本轮实际修改文件

| 文件 | 变更 | 说明 |
|---|---|---|
| `deepseek-tasks/results/22-round22c4-fix2-report.md` | 新增 | 本报告（Fix2 文档补录） |
| `deepseek-tasks/CURRENT-STATE.md` | 更新 | §1/§4/§6/§8 同步（新增 PLAN-019，保留 ACCEPT-019 事实；见 §7） |

本轮未修改任何生产代码、测试、依赖、配置、MASTER-PLAN、App.vue、GenericResourceView、IPC、preload、数据库、资源模型、主题、UI 或桌宠冻结区。工作树中 `useBackgroundTasks.ts` 与 `round22c4-background-tasks.spec.ts` 的 Fix2 内容为上一实施轮已存在的未提交修改，本补录轮未触碰。

---

## 6. 安全指纹

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- origin.pushurl：DISABLED；push.default：nothing。
- database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（前后一致）。
- SaveData/Settings/pet-data.json：不存在。
- 应用目录扫描无 .tmp/.bak/.orig 产物；无临时探针或调试产物。
- 未 commit/push/publish/创建 PR/安装依赖/reset/checkout/restore/clean/stash/创建 worktree；保留工作树全部既有未提交修改。
- 本轮仅 Markdown 变更，无 Emoji。

---

## 7. 文档同步

- `deepseek-tasks/CURRENT-STATE.md`：保留 ACCEPT-019 事实（技术实现通过、交付闭环不完整），新增 PLAN-019 记录本轮文档补录；§1/§4/§6 同步为"Fix2 文档已补录，等待 Codex 文档闭环复验"；§8 调整日志追加 PLAN-019。
- `deepseek-tasks/MASTER-PLAN.md`：阶段结构无变化，未修改。

---

## 8. 未完成事项与下一轮边界

- 本机标准全量运行仍受既有 PERF 计时抖动影响（独立复跑 PERF 14/14 通过）；Codex ACCEPT-019 验收机已取得 259 files / 4927 passed / 4 skipped / 0 failed。
- 下一轮仍为 Codex 文档闭环复验；不得提前写 Round 22C5 已开始。
- **Round 22C4 Fix2 文档已补录，等待 Codex 文档闭环复验；不自行宣称 Round 22C4 通过，不得进入 Round 22C5。**

（报告结束。）