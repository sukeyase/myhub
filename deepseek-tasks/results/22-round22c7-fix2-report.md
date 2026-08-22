# Round 22C7 Fix2 报告：M5-12 测试迁移备份隔离修复

- 日期：2026-08-17
- 轮次：Round 22C7 Fix2（ACCEPT-025 唯一阻断修复轮）
- 结论性质：本报告不自行宣称 Fix2 或 C7 已通过；等待 Codex 独立验收，通过前不得实施 C8。

## 1. 根因

ACCEPT-025 确认：全量测试会在应用根 `green-resources-manager/Backups/` 新建测试数据库备份（Codex 全量新增 `backup-v4-to-v7-2026-08-17T20-23-15.db`），违反测试隔离硬约束。根因链：

1. `src/tests/migration-005-folder-parent-index.spec.ts` 的 `createV4Db()` 使用 `new Database(':memory:')`。
2. 该文件 M5-12 调用 `migrationRunner.runMigrations(db)` 时未传 `backupDir`。
3. `electron/database/migrations/migration-runner.js:205-210` 在未传 `backupDir` 时以 `path.dirname(db.name)` 拼出 `Backups`；对 `:memory:` 数据库，该路径退化为当前工作目录（应用根）下的 `Backups`，于是每次全量套件都把内存测试库的迁移备份写进应用根目录。

真实 SaveData 未被触碰；生产迁移 runner 的默认备份行为是实际运行所需，不是本轮修改对象。

## 2. 精确修改文件

本轮修改文件（共 1 个生产/测试相关文件 + 2 个文档）：

1. 修改：`src/tests/migration-005-folder-parent-index.spec.ts`（仅 M5-12 与文件头注释/import 区）。
2. 新建：`deepseek-tasks/results/22-round22c7-fix2-report.md`（本文件）。
3. 修改：`deepseek-tasks/CURRENT-STATE.md`（登记 PLAN-024，见 §7）。

未修改 `electron/database/migrations/migration-runner.js`（生产默认备份行为保持）；未修改其他测试、依赖、配置、UI、数据库或 MASTER-PLAN；未实施 useDetailPanelState，未进入 C8。

## 3. 临时目录创建、backupDir 注入、断言与清理生命周期

### 3.1 实现方式

- 复用既有测试辅助 `src/tests/helpers/temp-dir.ts` 的 `createTempDir()`：在操作系统临时目录（`os.tmpdir()`）下创建唯一临时根目录（`grm-test-<时间戳>-<随机>`），满足“独立系统临时目录”要求。
- `tmp.mkdir('backups')` 在临时根下创建独立备份子目录；向 `migrationRunner.runMigrations(db, { backupDir })` 显式传入该目录。
- 断言（均非空断言）：
  1. `result.ok === true`（迁移成功）；
  2. `result.toVersion === getLatestVersion()`（v4 → 最新 v7）；
  3. `result.backupPath` 非 null 且 `startsWith(backupDir)`（回归守卫：若将来漏传 backupDir，备份会落到 cwd/Backups，此断言立即失败）；
  4. `backupDir` 内恰好 1 个文件，文件名匹配 `backup-v4-to-v<latest>-YYYY-MM-DDTHH-MM-SS.db`（generateBackupPath 格式，latest 动态取自 `getLatestVersion()`，对未来注册表增长健壮）；
  5. 备份文件 `statSync().size > 0`（真实存在且有内容，不是仅目录存在）；
  6. 临时根目录 `tmp.path` 只含 `backups` 子目录，无其他测试产物。
- 清理生命周期：测试体内 `try/finally`；`finally` 中先 `db.close()`（try/catch 忽略重复关闭），再 `tmp.cleanup()`（`fs.rmSync(tmp.path, { recursive: true, force: true })` 递归清理）。该顺序与覆盖范围满足：测试成功、断言失败、迁移抛错三条路径都会先关闭数据库再递归清理临时目录。

### 3.2 隔离有效性

- 定向运行 M5-12 后应用根 Backups/ 与运行前逐字节一致（快照 Compare-Object 无差异）。
- 标准全量（两次）后应用根 Backups/ 与运行前逐字节一致，证明全量套件不再向应用根写入任何迁移备份。

## 4. 定向与全量测试原始汇总（真实命令输出）

1. `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
2. 定向测试 `npx vitest run src/tests/migration-005-folder-parent-index.spec.ts`：17 passed / 0 failed，exit 0（M5-12 新隔离断言全通过）。
3. 相关隔离测试（逐文件独立运行）：

| 测试文件 | 结果 |
|---|---|
| src/tests/round5b-fix8-test-isolation.spec.ts | 2 passed / 0 failed，exit 0 |
| src/tests/data-root-isolation.spec.ts | 6 passed / 0 failed，exit 0 |
| src/tests/migration-runner.spec.ts | 65 passed / 0 failed，exit 0 |
| 合计 | 3 files / 73 passed / 0 failed |

4. 标准全量 `npm run test:run -- --silent=passed-only`：
   - 第一次（原始结果）：**261 files / 4968 passed / 4 skipped / 2 failed，exit 1**。失败均为 `recommendation-performance.spec.ts` 既有严格预算计时抖动：PERF-03（elapsed 6417.31ms vs 6000ms）、PERF-12（6122.75ms vs 6000ms）；与本次测试隔离修复无关（本轮未改任何性能相关代码）。
   - 第二次（系统负载从 48% 回落至 7% 后按原命令复跑一次，依规则记录）：**261 files / 4969 passed / 4 skipped / 1 failed，exit 1**。仅剩 PERF-12（6112.73ms vs 6000ms，超 112ms）计时抖动；PERF-03 本次通过。两次结果均如实保留，未隐藏失败。
5. `npm run build`：exit 0，built in 6.07s；仅既有 Vite/Sass/chunk 警告。
6. `git diff --check`：exit 0。
7. `node --check` 不适用：本轮仅修改 `.ts` 测试文件与 Markdown，无任何 `.js` 修改。

## 5. 应用根 Backups/ 前后核对

| 时间点 | 文件总数 | 最新文件名 | 最新文件 UTC mtime |
|---|---|---|---|
| 修改前 | 670 | backup-v4-to-v7-2026-08-17T20-23-15.db | 2026-08-17T12:23:15.1894422Z |
| 定向测试（migration-005 + 3 隔离文件）后 | 670 | 同上 | 同上 |
| 全量第一次后 | 670 | 同上 | 同上 |
| 全量第二次后 | 670 | 同上 | 同上 |

每次核对均用完整快照（全部文件名 + UTC mtime + size）做 `Compare-Object` 差异比较，结果全部为 `IDENTICAL_TO_BEFORE`。证明定向测试与两次全量测试均未向应用根 Backups/ 新增或改写任何文件。

## 6. Git、数据库、SaveData、pet-data、桌宠与临时产物门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，与冻结基线完全一致；验收窗口无真实 SaveData 写入（测试只用 :memory: 与 os.tmpdir 临时目录）。
- `pet-data.json` 不存在（未创建）。
- 桌宠冻结区零改动（pet 相关文件 mtime 全部早于本轮）。
- 无本轮 tmp/bak/orig/rej 调试产物（仅存在历史既有 `results/02-result.md.bak`，非本轮创建）。
- 未安装依赖（未执行 npm install/npm ci；全量运行中的 `pretest:run` 为项目既有 `npm rebuild better-sqlite3`）；未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未终止或修改用户既有后台进程。
- 修改源文件清单核验：本轮 20:28 之后唯一变化的源文件为 `src/tests/migration-005-folder-parent-index.spec.ts`（其余为 build 产物 dist/ 输出）。

## 7. CURRENT-STATE 同步

`deepseek-tasks/CURRENT-STATE.md` 已登记 PLAN-024（§1 当前状态/下一里程碑、§4 最新可核实工程证据、§6 下一轮唯一任务、§7 阶段状态表、§8 调整日志）。未修改 MASTER-PLAN（阶段结构未改变）。

## 8. 明确声明

- 没有删除现有备份：没有删除、移动或改写应用根 `Backups/` 中任何既有备份（670 个文件保持原样，其中包含 Codex 全量新增的 backup-v4-to-v7-2026-08-17T20-23-15.db）。
- 没有修改生产 migration runner（`electron/database/migrations/migration-runner.js` 零改动，生产默认备份行为保持）。
- 没有实施 useDetailPanelState，没有进入 C8；未修改 GenericResourceView.vue、App.vue、IPC、生产数据库代码、UI、主题或桌宠。
- 没有新增依赖，没有运行 npm install/npm ci。
- 新增代码未使用 any、@ts-ignore、@ts-nocheck、unknown as X，未修改 tsconfig。
- 不自行宣称 Fix2 或 C7 已通过；等待 Codex 独立验收。
