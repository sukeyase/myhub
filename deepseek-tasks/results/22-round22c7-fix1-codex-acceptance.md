# Round 22C7 Fix1 Codex 独立验收

- 日期：2026-08-17
- 验收编号：ACCEPT-025
- 验收对象：`22-round22c7-design-report.md` Fix1、`22-round22c7-fix1-report.md`、PLAN-023
- 结论：**不通过；五项设计文档阻断已正确关闭，但测试隔离硬门禁失败，不得进入 Round 22C8。**

## 1. 结论摘要

ACCEPT-024 指出的五项设计事实与批次边界错误均已被 Fix1 正确修正：推荐 `select` 当前未被 GRV 消费；详情先打开再异步记录 activity；详情关闭与右栏关闭的单向契约已冻结；全局 `detailPages` 串页与闭包捕获旧 A 实例的字段回写已分开；C8 已缩为同步详情状态/CRUD/右栏适配，全部预览异步竞态归 C9。修正版可直接作为后续 C8/C9 的设计依据。

但是独立全量测试在应用根目录 `green-resources-manager/Backups/` 新建了测试数据库备份，违反“测试只能使用 `:memory:` 或独立临时目录，不得在应用工作目录留下测试产物”的绝对安全约束。因此 Fix1 不能通过，C8 继续冻结。下一轮只允许修复这一测试隔离缺口，不得修改生产迁移默认行为，也不得顺带实施 C8。

## 2. 文档复核

五项 ACCEPT-024 阻断逐项复扫结果：

1. **推荐选择链路：通过。** `RecommendationCard` emit `select`，`RecommendationSection` 继续向上 emit，而 GRV 三处 `RecommendationSection` 均未绑定 `@select`。修正版不再把它写成真实详情/动作入口，并把未来补接列为独立产品决策。
2. **详情与 activity 顺序：通过。** 修正版准确记录 `showDetailAndRecordActivity` 先同步 `resourcePage.showDetail(item)`，再 fire-and-forget 调用 `recordActivityFromParts(..., 'view').catch(() => {})`；activity 失败不回滚详情。
3. **右栏单向契约：通过。** 修正版明确详情打开会打开右栏；DetailPanel/edit/delete/action 的 `closeDetail` 只关详情并让右栏保持空态；right toggle=false、ESC、遮罩才同时关闭二者；toggle=true 不凭空创建详情。
4. **异步晚到写入目标：通过。** 修正版准确区分全局 `detailPages` 的 A/B 串页与闭包捕获旧 A 对象及 `items` 中 A 实例的 `pagesCount/folderVideos/videoCount` 过期回写，也覆盖关闭、卸载和同资源重开。
5. **C8/C9 边界：通过。** C8 只含同步详情状态、CRUD 最小注入和右栏适配，不再虚构无消费者的 generation/callback API；图片、archive、截图、Anime 与资源字段回写的 late-result 保护全部归 C9。

未发现 Fix1 修改生产代码、测试、依赖、配置、UI、数据库、主题或桌宠；未实施 `useDetailPanelState`，未进入 C8。MASTER-PLAN 无需因本次失败调整。

## 3. 独立验证结果

### 3.1 类型、测试与构建

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试逐文件独立运行：10 files / 107 passed / 0 failed。
  - `favorites-deep-link-router.spec.ts`：4 passed
  - `favorites-detail-panel.spec.ts`：9 passed
  - `round5b-fix5-folder-window-rec.spec.ts`：4 passed
  - `media-group-grv-integration.spec.ts`：10 passed
  - `recommendation-action-guard.spec.ts`：18 passed
  - `RecommendationCard.spec.ts`：10 passed
  - `RecommendationSection.spec.ts`：12 passed
  - `folder-window-album-activity.spec.ts`：12 passed
  - `round4c-open-with-default-guard.spec.ts`：3 passed
  - `round22c6-resource-collection.spec.ts`：25 passed
- `npm run test:run -- --silent=passed-only`：exit 0，261 files / 4970 passed / 4 skipped / 0 failed，64.13s。
- `npm run build`：exit 0，899 modules，5.04s；只有既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0。
- 本轮交付只改 Markdown，无新增或修改 JS，`node --check` 不适用。

首次尝试用 PowerShell 循环捕获十个 Vitest 子进程时，esbuild 因 stdout pipe 编排报错；随后将十个文件按实际命令逐一直接运行，全部通过。该编排失败不是测试断言失败，也未用于通过判定。

### 3.2 Git、数据库与冻结区

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，与冻结基线完全一致。
- 验收窗口未写入真实 SaveData；`pet-data.json` 不存在；桌宠冻结区零改动。
- 未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash。
- 除下述 `Backups/` 问题外，未发现本轮新增 `.tmp/.bak/.orig/.rej` 调试产物。

## 4. 唯一阻断：M5-12 把测试备份写到应用根目录

独立全量运行前，应用根 `green-resources-manager/Backups/` 最新文件为：

- `backup-v4-to-v7-2026-08-17T20-13-13.db`
- `backup-v4-to-v7-2026-08-17T20-11-38.db`

Codex 本次全量运行新增：

- `backup-v4-to-v7-2026-08-17T20-23-15.db`
- 98304 bytes
- UTC mtime `2026-08-17T12:23:15.1894422Z`

验收结束时该目录共有 670 个备份文件。未删除任何一个，以避免越权清理用户或历史产物。

根因由生产代码和测试调用共同确认：

- `src/tests/migration-005-folder-parent-index.spec.ts:21-22` 的 `createV4Db()` 使用 `new Database(':memory:')`。
- 同文件 `M5-12`（约 `161-168`）调用 `migrationRunner.runMigrations(db)`，没有传入独立的 `backupDir`。
- `electron/database/migrations/migration-runner.js:205-210` 在未传 `backupDir` 时以 `path.dirname(db.name)` 拼出 `Backups`；对 `:memory:`，该路径退化为当前工作目录下的 `Backups`。
- 所以每次全量套件都会把内存测试库的迁移备份写进应用根目录。真实 SaveData 没有被触碰，但测试隔离仍然失败。

生产迁移 runner 的默认备份行为是实际运行所需，不是本轮应修改的对象。正确修复点是 M5-12：为测试创建独立临时目录，显式传入 `backupDir`，验证备份位于该目录，并在数据库关闭后清理临时目录。

## 5. 下一轮边界

下一轮固定为 **Round 22C7 Fix2：M5-12 测试备份隔离修复**：

- 只修改 `src/tests/migration-005-folder-parent-index.spec.ts` 及必要的本轮报告/CURRENT-STATE。
- 使用独立临时目录并向 `runMigrations` 显式传入 `backupDir`；测试后关闭数据库并清理目录。
- 增加足以防止再次遗漏 `backupDir` 的回归断言，并在全量测试前后记录应用根 `Backups/` 文件清单/数量/最新 mtime，证明没有新增文件。
- 不修改 `migration-runner.js` 的生产默认行为。
- 不删除或整理当前 670 个既有备份；如需清理，必须由用户另行明确授权。
- 不实施 C8，不修改 GRV/App/UI/IPC/数据库生产代码/主题/桌宠。

Fix2 通过 Codex 独立复验后，才可关闭 C7 并进入同步状态范围的 C8。
