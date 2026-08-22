# Round 22C7 Fix2 Codex 独立验收

- 日期：2026-08-17
- 验收编号：ACCEPT-026
- 验收对象：Round 22C7 Fix2（PLAN-024）
- 结论：**通过；ACCEPT-025 的测试备份隔离阻断关闭，Round 22C7 完成。下一轮可进入 Round 22C8，但只能实施同步基础详情状态控制器。**

## 1. 独立代码审查

实际修改符合限定范围：

- `src/tests/migration-005-folder-parent-index.spec.ts` 的 M5-12 使用既有 `createTempDir()`，在系统临时目录下创建独立 `backups` 子目录，并向 `migrationRunner.runMigrations(db, { backupDir })` 显式注入。
- 测试验证迁移成功、目标版本等于最新版本、返回的 backupPath 位于显式目录、目录中恰好生成一个符合 `backup-v4-to-v<latest>-<timestamp>.db` 格式且非空的备份，并验证临时根没有其他测试产物。
- `finally` 中先关闭数据库，再调用 `tmp.cleanup()`；成功、断言失败和迁移抛错都经过该清理路径。
- `createTempDir()` 的真实实现以 `os.tmpdir()` 为根，并对绝对路径、`..` 和解析后越界进行限制。
- 本轮没有新增 `any`、`@ts-ignore`、`@ts-nocheck`、`unknown as X` 或 tsconfig 逃逸。文件中其余历史 `any` 不属于本轮新增。
- `electron/database/migrations/migration-runner.js` mtime 仍为 UTC `2026-07-13T07:24:08.0338616Z`；本轮范围起点之后，`src/electron/public/scripts` 中唯一变化的源文件是目标测试文件。生产迁移默认备份行为未修改。
- 未实施 `useDetailPanelState`，未进入 C8；未触碰 GRV、App、IPC、UI、主题或桌宠。

## 2. 独立验证

### 2.1 TypeScript 与定向测试

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- `migration-005-folder-parent-index.spec.ts`：1 file / 17 passed / 0 failed。
- 隔离相关测试：3 files / 73 passed / 0 failed：
  - `round5b-fix8-test-isolation.spec.ts`：2 passed
  - `data-root-isolation.spec.ts`：6 passed
  - `migration-runner.spec.ts`：65 passed
- 迁移定向与三项隔离测试前后均对应用根 `Backups/` 的完整 `name|length|mtime ticks` 快照执行比较，差异为 0，文件数保持 670。

沙箱内首次启动 Vitest 时，esbuild 因工作区上层目录访问权限报错，未进入测试执行；随后按权限流程在沙箱外运行相同测试，取得以上真实结果。该权限错误未用于验收判定。

### 2.2 全量测试

标准命令：`npm run test:run -- --silent=passed-only`。

- 第一次取得完整汇总：261 files / 4969 passed / 4 skipped / 1 failed，exit 1。唯一失败是既有 `recommendation-performance.spec.ts` PERF-03，实测 6535.64ms 超过 6000ms；与本轮测试隔离修改无代码关联。
- CPU 回落到约 3%～5% 后，按同一标准命令复跑：**261 files / 4970 passed / 4 skipped / 0 failed，exit 0**，72.29s。
- 两次结果均保留，最终通过结果不是单独跳过性能测试或缩小测试范围所得。

验收过程中另有两次大输出捕获会话未返回最终汇总；未将其计入通过证据。残留测试进程均自然退出，没有终止用户进程。最终以上两次结果来自保留真实进程会话并轮询到明确 exit code 的标准命令。

### 2.3 Build 与静态门禁

- `npm run build`：exit 0，899 modules，5.50s；仅既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；只有既有 LF/CRLF 提示。
- 本轮没有修改 JS，`node --check` 不适用。

## 3. 备份隔离、安全与数据库门禁

验收开始、迁移定向后、隔离定向后、全量测试后和 Build 后，应用根 `green-resources-manager/Backups/` 均保持：

- 文件数：670
- 最新文件：`backup-v4-to-v7-2026-08-17T20-23-15.db`
- 最新文件大小：98304 bytes
- 最新文件 UTC mtime：`2026-08-17T12:23:15.1894422Z`
- 总大小：65863680 bytes

迁移 runner 每次生成唯一时间戳文件；以上指标与定向完整快照共同证明本轮测试没有再向应用根备份目录新增或改写文件。没有删除、移动或整理现有 670 个备份。

其余安全门禁：

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，与冻结基线完全一致。
- `pet-data.json` 不存在；桌宠冻结区零改动。
- 没有安装依赖；没有 commit、push、publish、PR；没有 reset、checkout、restore、clean、stash。
- 本轮为取得可靠全量汇总创建的 `C:\tmp\grm-round22c7-fix2-codex-full.log` 已删除；项目目录未留下本轮 tmp/bak/orig/rej 调试产物。
- 系统临时目录中存在早于本轮的历史 `grm-test-*` 目录，但未发现本轮时间创建且遗留的目录；没有清理这些历史目录。

## 4. 结论与下一轮

ACCEPT-025 的唯一阻断已经真实关闭。Round 22C7 的设计审计、Fix1 事实修正和 Fix2 测试隔离现均完成，允许进入 Round 22C8。

Round 22C8 必须继续遵守已通过的 C7 边界：只提取同步基础详情选择控制器；不实现 preview generation/late callback，不迁移图片、archive、截图、Anime、`detailPages`、资源字段回写、推荐、媒体组或阅读器；这些异步查看器职责仍归 C9。
