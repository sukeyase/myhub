# 第22阶段 Round 22C4 Fix1 Codex 独立复验

- 日期：2026-08-17
- 验收编号：ACCEPT-018
- 结论：**不通过；不得进入 Round 22C5。下一轮只做 Round 22C4 Fix2。**

## 1. 已关闭的问题

- ACCEPT-017 的 pending load → dispose → resolve 泄漏已关闭：旧设置结果不会修改 interval 或重建 timer。
- dispose 后旧备份成功、`success:false`、异常结果不会更新 `lastBackupTime` 或发送通知；已提交给 SaveManager 的备份不会被取消。
- dispose → register 后的新生命周期 B 不受旧生命周期 A 的 load/backup 晚到结果影响。
- Fix1 新增 8 例竞态测试均走 deferred Promise 控制完成顺序，覆盖有效。

## 2. 新阻断

`register()` 在 `listenerRegistered` 幂等判断之前无条件执行 `generation += 1`。因此同一活跃生命周期内重复调用本应幂等的 `register()`，会使正在进行的 `loadAutoBackupSettings()` 或 `performAutoBackup()` 被错误判定为旧代并静默丢弃。

Codex 独立最小复现：register → 启动 deferred settings load → 再次 register → settings 返回 enabled/5。实际结果为 `autoBackupInterval === 0` 且 `setInterval` 0 次；正确结果应为 interval 5 且 timer 创建一次。探针 1/1 failed，验收后已删除。

现有测试 `listener 只注册一次（重复 register 幂等）` 只断言 listener 数量，没有断言重复注册不得取消同生命周期 in-flight load/backup。Fix1 把监听器幂等误当成了整个 API 幂等。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：5 files / 103 passed / 0 failed。
- 标准 `npm run test:run`：259 files / 4921 passed / 4 skipped / 0 failed，exit 0。
- `npm run build`：通过，Vite 5.4.21，897 modules，5.83s；仅既有 Sass/Vite 警告。
- `git diff --check`：exit 0。
- Fix1 无 JS 修改，`node --check` 不适用。
- 自动化全绿不能消除上述未覆盖且已实际复现的幂等回归。

## 4. 安全与隔离

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- 2026-08-17 真实 SaveData 无写入；`pet-data.json` 不存在；临时探针已删除；应用目录无 `.tmp` / `.bak` / `.orig`。
- 未 commit、push、publish、创建 PR、安装依赖、reset、checkout、restore、clean、stash 或创建 worktree。

## 5. Round 22C4 Fix2 唯一范围

1. 同一活跃生命周期内重复 `register()` 必须完全幂等：不重复 listener，也不推进 generation，不得使 in-flight load/backup 失效。
2. `dispose()` 必须使当前活跃生命周期失效；之后首次 `register()` 建立一个新生命周期并推进 generation，使旧 A 结果继续失效。
3. 重复 `dispose()` 也应完全幂等；不得因为无意义代次推进掩盖状态机问题。
4. 建议用最小 `lifecycleActive` 状态表达 inactive → active 与 active → inactive 转换；不是永久 disposed 门禁。保留初始直接调用 load/backup 的既有行为，避免破坏现有单元与生产语义。
5. 增加重复 register 期间 pending load、pending backup 成功/失败，以及 dispose → register 的新生命周期测试；全部断言 listener、timer、状态和通知次数。
6. 不修改 App.vue 或任何其他状态域、页面、IPC、数据库、UI、主题、桌宠；不得进入 Round 22C5。

## 6. 下一条提示词

完整 DeepSeek 新对话提示词由本次 Codex 验收回复提供；完成报告命名为 `deepseek-tasks/results/22-round22c4-fix2-report.md`。
