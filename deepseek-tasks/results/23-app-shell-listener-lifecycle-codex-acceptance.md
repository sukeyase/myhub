# 第23阶段｜App 壳层窗口监听稳定引用与对称清理 Codex 独立验收

- 验收编号：ACCEPT-040
- 对应实施：PLAN-B2
- 日期：2026-08-19
- 结论：**通过**

## 独立核对

本轮白名单实际集中于 `src/App.vue`、新增 `round23-app-shell-listener-hygiene.spec.ts` 与文档。6 个 window 事件均保存为实例字段并在 `beforeUnmount` 使用同一引用精确移除；`onSafetyKeyTriggered` 保存真实 preload 退订函数，卸载时调用一次并置空；未使用 `removeAllListeners`。folder-window 提前返回边界、既有监听、外部订阅者保护均有测试覆盖。

## 门禁结果

| 门禁 | 结果 |
|---|---|
| TypeScript | `tsc` 0 diagnostics |
| 新增生命周期测试 | 15 passed / 0 failed |
| 全量测试 | 266 files / 5121 passed / 4 skipped；2 个失败均为 recommendation-performance 计时预算 |
| 性能隔离复跑 | 14 passed / 0 failed；PERF-02 2382.9ms、PERF-03 4955.4ms、PERF-12 三档 442.3/2344.0/4459.2ms，均在预算内 |
| Build | 903 modules，5.52s，通过 |
| preload `node --check` | 两份均通过 |
| `git diff --check` | 通过，仅既有 LF/CRLF 提示 |

全量中的性能超时与 App 壳层监听改动无关；低负载隔离 14/14 通过，按既有性能抖动判例处理。未修改性能预算或测试。

## 安全基线

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- `origin.pushurl=DISABLED`，`push.default=nothing`
- database.db SHA-256：`93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`
- `Backups/`：670 files，65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`
- pet-data.json 不存在；桌宠冻结区零改动；无本轮 tmp/bak/orig/rej；未 commit/push/install。

## 结论

PLAN-B2 已通过。下一阶段可以提交语义化 UI 设计或实施计划，但不得一次性同时重构 `App.vue` 与 `GenericResourceView.vue`。
