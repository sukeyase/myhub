# 第22阶段｜漫画查看器可见提交原子化与身份缺失拒绝 Codex 独立验收（ACCEPT-033）

- 日期：2026-08-18
- 结论：**通过；ACCEPT-032 三项阻断全部关闭。**

## 1. 生产实现审查

- `commitOpen(lease)` 成为 direct handler 唯一可见提交点：在同一同步调用中验证 dispose、generation、非空完整身份、当前 album 和非空 pages，验证成功后才置 `isOpen=true`。
- `openAlbumHandler` 的顺序已改为 load 成功 → 成功 lease 运行时防御 → `commitComicOpen` 同步提交 → `updateViewInfo`/save；提交失败在任何持久化前返回，提交成功后不再进行第二次 open 或把已显示资源伪装成 stale。
- `ComicPagesResult` 是可辨识联合，成功分支 lease 必填；运行时畸形成功结果缺 lease 或 context 缺 commit 方法均 fail-closed，不触发保存或 activity。
- `resourceIdentityKey` 同时拒绝 id/resourceType 的 undefined、null、空字符串和纯空白；GRV direct 回写与 preview handoff 继续复用同一个身份函数。
- 未修改 useResourceViewers、ComicViewer、推荐、媒体组、UI、IPC、数据库或桌宠。

## 2. 行为覆盖审查

- S1 覆盖提交前 stale：A 页面加载晚到，A 没有可见提交、visitedSessions、saveData 或 activity，B 仅一次。
- R1/R2/R3 覆盖提交后保存 pending：A 已真实显示，因此一次保存/activity 合法；随后 B、close 或 dispose 不会使 A 重开、覆盖或错误返回 stale。
- S2/S2a/S2b/S2c 覆盖普通字段与 ResourceField 的缺失身份、空白身份、缺类型同 id 和有类型/缺类型不匹配。
- S3 通过真实 handler 与真实 session 验证成功缺 lease 返回 INVALID_COMIC_LEASE，update/save/show/commit 全部不执行。
- 原页面加载竞态、单图/目录/CBZ、resolvedPath 只读、canonicalPath 不回写、关闭矩阵和所有权门禁均保留。

## 3. 独立验证

- TypeScript：exit 0，0 diagnostics。
- 漫画会话：45/45；C9：25/25；C8：31/31。
- 17 文件定向回归：327/327。
- 标准全量：264 files / 5071 passed / 4 skipped / 0 failed，exit 0。
- Build：902 modules，built in 5.45s，exit 0；仅既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；仅既有 LF/CRLF 提示。
- 本轮无 JavaScript 修改，`node --check` 不适用。

## 4. 安全与隔离

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库 SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`。
- 应用根 Backups：670 files / 65863680 bytes；最新文件与 UTC mtime匹配基线。
- `pet-data.json` 不存在；无 `.tmp/.bak/.orig/.rej` 产物；桌宠冻结区无本任务改动。
- 未安装依赖，未 commit/push/publish/PR，未执行禁止的 Git 操作。

## 5. 下一步

漫画查看器会话状态域完成。下一任务为“第22阶段｜剩余状态域审计与第23阶段准入判定”：只读审计 App.vue 与 GenericResourceView 的剩余高风险状态域、确认是否仍有必须在 UI 重构前处理的阻断，并给出第22阶段完成或最后一个最小实施批次的明确结论；不得直接实施第23阶段 UI。
