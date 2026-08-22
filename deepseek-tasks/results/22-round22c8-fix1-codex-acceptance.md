# Round 22C8 Fix1 Codex 独立验收（ACCEPT-028）

- 日期：2026-08-18
- 结论：**通过；ACCEPT-027 唯一阻断关闭，Round 22C8 完成。下一任务为“第22阶段｜详情预览异步隔离与过期结果防护”。**

## 1. 独立审查结论

- 已阅读实施报告，但结论以实际源码、字节扫描、Git 状态和独立命令为准。
- `src/tests/round22c8-detail-panel-state.spec.ts` 原三处 U+0008 已消失；全文件除 tab/LF/CR 外 C0 控制字符为 0。
- 两个所有权门禁常量中的单词边界确为字节 `0x5C 0x62`（反斜杠与 `b`），并限定为 `ref` / `shallowRef` 详情状态重定义；能命中真实违规样本，不误命中 `selectedItems`、`showDetailDialogValue`、`selectedItemFoo` 或 GRV 合法派生局部变量。
- 新增 22c 正反例与 22d 文件自扫描均为有效行为门禁，C8 测试由 29 增至 31 例。
- Fix1 生产代码零修改成立：四个 C8 生产文件的 UTC mtime 均停留在 2026-08-17 15:19～15:28，Fix1 测试文件 mtime 为 17:35；本轮仅测试、报告和 CURRENT-STATE 发生变化。

## 2. 独立验证结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- C8 单文件：1 file / 31 passed / 0 failed。
- 定向回归：12 files / 156 passed / 0 failed。
- 标准全量：262 files / 5001 passed / 4 skipped / 0 failed，exit 0，62.35s。
- Build：900 modules，exit 0，built in 5.12s；只有既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；只有既有 LF/CRLF 提示。
- 本轮没有新增或修改 JavaScript，`node --check` 不适用。

## 3. 安全与隔离

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，完全匹配基线。
- 应用根 `Backups/`：670 files，65863680 bytes；最新仍为 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC mtime `2026-08-17T12:23:15.1894422Z`。
- `pet-data.json` 不存在；桌宠冻结区未被 Fix1 修改；未发现 `.tmp/.bak/.orig/.rej` 新产物。
- 未 commit、push、publish、PR、reset、checkout、restore、clean 或 stash；未安装依赖，未触碰真实 SaveData。

## 4. 阶段结论与下一步

Round 22C8 的同步详情状态控制器、CRUD/createResourcePage 注入、GRV 薄适配、右栏单向契约和 activity 顺序在 ACCEPT-027 已通过生产审查；本次 Fix1 已关闭唯一测试门禁缺陷。因此 C8 正式完成。

下一任务标题为“第22阶段｜详情预览异步隔离与过期结果防护”：为图片目录、CBZ/ZIP、游戏截图、Anime folderVideos 与图片设置加载建立 generation/current identity/dispose 门禁，阻止 A/B 串页、关闭或卸载后的晚到提交，以及旧 A 资源字段过期回写。不得合并推荐卡 select、媒体组、阅读器 `currentAlbum/pages/currentPageIndex`、UI/主题、IPC、数据库、App.vue 或桌宠改动。
