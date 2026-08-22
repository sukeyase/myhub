# Round 22C4 Fix2 Codex 独立验收

- 日期：2026-08-17
- 验收编号：ACCEPT-019
- 结论：**不通过（技术实现通过，交付闭环不完整）**
- 阶段约束：不得进入 Round 22C5。

## 1. 结论

Fix2 的实际代码已经关闭 ACCEPT-018 的行为阻断：重复 `register()` 不再推进生命周期代次，不会取消同一活跃生命周期内尚未完成的 settings load 或 backup；只有 inactive → active 与 active → inactive 的真实生命周期转换才推进 `generation`。新增的确定性 deferred-Promise 测试覆盖重复 register、重复 dispose、dispose → register、旧 A/新 B 隔离及 backup 成功/失败/异常通知语义，独立 TypeScript、定向测试、全量测试和 Build 全部通过。

本轮仍不能验收通过。强制交付文件 `deepseek-tasks/results/22-round22c4-fix2-report.md` 不存在，`CURRENT-STATE.md` 也仍停留在“等待 Fix2”，未记录本轮实施事实。根据 MASTER-PLAN 的完成报告与状态同步规则，缺少实施报告时不得宣称该轮完成。下一轮只能补齐 Fix2 文档闭环，不得修改生产代码或测试，不得进入 Round 22C5。

## 2. 独立代码核查

- `src/composables/useBackgroundTasks.ts`
  - 新增显式 `lifecycleActive` 状态。
  - `register()` 仅在 inactive → active 时设置 active 并推进 `generation`；活跃期重复调用不会推进代次。
  - listener 注册仍以 `listenerRegistered` 幂等保护，不重复添加事件监听器。
  - `dispose()` 仅在 active → inactive 时推进 `generation`、停止 timer 并移除监听；重复 dispose 无副作用。
  - settings load 与 backup 的 await 后 generation 校验仍保留，旧生命周期结果无法修改新生命周期状态、timer 或通知。
- `src/tests/round22c4-background-tasks.spec.ts`
  - Fix1 的 37 例扩充为 43 例。
  - 新增 6 例覆盖：pending load 后重复 register、pending backup 成功后重复 register、success:false/异常各只通知一次、重复 dispose 只清理一次、dispose → register → 重复 register 后新 load/backup 正常且旧 A 失效。
- 未发现 Fix2 对 `App.vue`、GenericResourceView、IPC、数据库、主题、UI 或桌宠冻结区的新增修改。
- Fix2 只涉及 TypeScript 与测试；无新增或修改 JavaScript，`node --check` 不适用。

## 3. 独立验证结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：5 files / 109 passed / 0 failed。
  - `round22c4-background-tasks.spec.ts`
  - `round22c3-app-shell.spec.ts`
  - `round22c2-navigation.spec.ts`
  - `settings-save-queue.spec.ts`
  - `data-root-isolation.spec.ts`
- 标准全量 `npm run test:run`：259 files / 4927 passed / 4 skipped / 0 failed。
- `npm run build`：通过，897 modules transformed，5.57s；仅既有构建警告。
- `git diff --check`：exit 0；输出仅为既有 LF/CRLF 提示，无 whitespace error。
- `node --check`：不适用，本轮实际变更无 JavaScript。

## 4. Git、数据库与隔离门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`。
- `push.default=nothing`。
- 真实 `SaveData/database.db`：
  - SHA-256：`93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`
  - 大小：446464 bytes
  - UTC mtime：`2026-08-12T14:35:13.0684147Z`
- 验收窗口内未发现真实 SaveData 文件写入。
- `pet-data.json` 不存在。
- 未发现本轮临时探针、日志、`.tmp`、`.bak` 或 `.orig` 产物；状态列表中名称含 Debug 的既有源码不属于临时产物。
- 未执行安装、commit、push、publish、PR、reset、checkout、restore、clean 或 stash。

## 5. 唯一阻断与修复要求

阻断不是生产行为，而是强制交付追踪缺失：

1. 创建 `deepseek-tasks/results/22-round22c4-fix2-report.md`，必须忠实记录实际 Fix2 代码、6 个测试及验证结果，不得伪造此前未执行的命令或时间；可明确说明报告是根据实际工作树与 ACCEPT-019 证据补录。
2. 同步 `deepseek-tasks/CURRENT-STATE.md`，记录 Fix2 已实施、技术门禁通过、等待文档闭环复验。
3. 不修改生产代码、测试、依赖、配置或 MASTER-PLAN，不进入 Round 22C5。

