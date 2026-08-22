# 第23阶段｜首页工作区测试 electronAPI 类型逃逸修复 Codex 独立验收

- 日期：2026-08-20
- 验收编号：ACCEPT-044
- 结论：**通过。ACCEPT-043 唯一阻断关闭。**
- 验收对象：`results/23-home-workspace-electron-api-type-fix-report.md`

## 1. 独立代码检查

- `src/tests/home-workspace-shell.spec.ts` 原两处 `(window as any).electronAPI` 已清除：注入改为 `vi.stubGlobal('electronAPI', api)`，清理改为 `vi.unstubAllGlobals()`。
- `ElectronApiMock` 使用明确方法签名和 `unknown[]`，未以 `any`、`as any`、`unknown as X`、`@ts-ignore` 或 `@ts-nocheck` 绕过类型系统。
- 原 10 个 H1 测试全部保留；新增第 11 个源码门禁测试，定向执行确认有效。
- `vi.unstubAllGlobals()` 位于统一 `afterEach`，与 `vi.stubGlobal` 成对，测试结束后不会向其他文件泄漏 `electronAPI`。
- 本轮生产代码零修改；未触碰 `HomeView.vue`、`HomeWorkspaceShell.vue`、App.vue、GenericResourceView.vue、路由、IPC、数据库、主题或桌宠冻结区。

## 2. Codex 独立验证

| 项目 | 实际结果 |
|---|---|
| `npx.cmd tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| `npx.cmd vitest run src/tests/home-workspace-shell.spec.ts` | 1 file / 11 passed / 0 failed |
| `npm.cmd run test:run` | 267 files / 5133 passed / 4 skipped / 1 failed；唯一失败为 PERF-12 6130.3 ms 对 6000 ms 的计时阈值 |
| 低负载隔离 `recommendation-performance.spec.ts` | 1 file / 14 passed / 0 failed；PERF-12 10 万资源 4999.0 ms，小于 6000 ms |
| `npm.cmd run build` | exit 0；908 modules；5.82 s |
| `git diff --check` | exit 0；仅既有 LF/CRLF 警告 |
| 两份 preload `node --check` | 均 exit 0 |

全量中的 PERF-12 与本轮仅修改测试全局注入/清理无调用关系；同一性能文件在低负载隔离复跑全部通过，按既有 PERF-03/PERF-12 计时抖动判例记录，不阻断本验收。

## 3. Git、数据库与安全门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- 应用根 `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，与基线一致。
- `pet-data.json` 不存在；桌宠冻结区抽查 26 个源文件，最大 UTC mtime `2026-08-14T16:10:43.7944832Z`，本轮零改动。
- 未发现本轮新增 `.tmp`、`.bak`、`.orig`、`.rej`；仓库根既有 `results/02-result.md.bak` 的 UTC mtime 为 2026-07-13，不属于本轮。
- 未 commit、push、publish、PR、reset、checkout、restore、clean 或 stash；未运行 npm install/npm ci。

## 4. 裁决与下一步

ACCEPT-043 指出的两处 H1 测试类型逃逸已真实关闭，首页工作区外壳恢复为通过状态。但旧 PLAN-041 经后续设计复查发现阶段顺序、首页职责依赖和 Round 23F 缺失等问题，因此不得直接执行旧 H2。

下一步是只读设计任务：**第23阶段｜核心桌面 UI 实施顺序与首页职责边界设计修订**。应生成 `23-core-home-information-architecture-design-v2.md` 和对应报告，并以扩写后的 `d-home-target-v1-text-spec.md` 全文作为 DeepSeek 无法识图时的 D 首页视觉基准；v2 经 Codex 验收后，才进入新的语义化代码小阶段。
