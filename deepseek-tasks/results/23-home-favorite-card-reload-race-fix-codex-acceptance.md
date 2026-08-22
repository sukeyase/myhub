# 第23阶段｜首页收藏请求与跨窗口重载竞态修复 Codex 独立验收

- 日期：2026-08-22
- 验收编号：ACCEPT-058
- 结论：**通过。ACCEPT-057 的两个阻断均已关闭，23A-07「首页收藏资源陈列」完成；允许进入「第23阶段｜首页资源包预览与真实数据接线」。**

## 独立代码复核

- `HomeResourceCard.vue` 已把“同步当前资源收藏状态”与“结束当前请求 pending”分离。资源实例 watcher 不再清除 pending；收藏请求捕获发起时资源实例并使用请求令牌，旧实例请求晚到时改读当前实例的已提交收藏状态，不能用旧 outcome 覆盖广播重载后的新状态。
- `finally` 仅由当前请求令牌清除 pending；pending 期间按钮继续保持 disabled/`aria-busy`，重复点击不会产生第二次 `favoriteSet`。
- 新增 AC.CD.1 覆盖“请求 pending → 同身份 resource 实例替换 → 旧 false 结果晚到”的组合竞态；AC.CD.2 保留无替换时的普通 commit-after-success 路径。原有 23 例未删除、未弱化。
- 项目根 `diffcheck.txt` 已精确删除且未重新出现。本修复未进入资源包、分类、右栏、IPC、数据库、主题或桌宠范围；生产修改未引入 `any`、`@ts-ignore`、`@ts-nocheck`、`unknown as`。

## 独立运行结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 定向测试：`round23-home-favorite-grid.spec.ts`，25/25 passed；恢复 Node ABI 后再次运行仍为 25/25 passed。
- 收藏相关回归：5 files / 76 passed / 0 failed。
- 标准全量：`npm run test:run -- --silent=passed-only`，273 files / 5338 passed / 4 skipped / 0 failed。
- Build：`npm run build`，exit 0，931 modules，6.25s。
- 真实 Electron：`node scripts/electron-smoke.cjs`，PASS；app-ready、db-ready、window-created、page-loaded，preload 235 keys，临时数据根清理成功。随后 `npm rebuild better-sqlite3` 恢复 Node ABI，exit 0。
- `git diff --check`：exit 0；本修复无 `.js` 文件修改，`node --check` 不适用。

## 安全与数据基线

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，与基线一致。
- `pet-data.json` 未创建；Electron 临时目录已清理；桌宠冻结区无本轮改动；未发现本轮新增 tmp/bak/orig/rej 或调试产物。
- 未 commit、push、publish、PR；未安装依赖；未 reset、checkout、restore、clean、stash；既有未提交工作树完整保留。

## 下一任务

下一唯一任务为：**第23阶段｜首页资源包预览与真实数据接线**。只实施权威设计 23A-08；不得提前混入主要分类入口、首页选择状态、右栏内容或后续阶段。
