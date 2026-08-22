# 第22阶段｜详情预览验收门禁修复与文档一致性 Codex 独立验收（ACCEPT-030）

- 日期：2026-08-18
- 结论：**通过；ACCEPT-029 三项阻断全部关闭，“详情预览异步隔离与过期结果防护”完成。**

## 1. 修复审查

- 新测试原 13 处双重类型断言全部删除；`fieldValue(item: unknown, key: string)` 与 `primitiveIdOf(item: unknown)` 通过真实 `isRecord` 类型谓词和 `in` 操作符收窄，没有替换为其他类型逃逸。
- 新增 14f/14g：同时扫描 `useResourceViewers.ts` 与测试文件自身；五类禁止模式动态拼接，避免门禁匹配自身，并有人工违规样本命中和安全守卫样本不误命中的正反例。
- 独立静态扫描确认两文件的五类模式全部 0 命中。
- GenericResourceView 指定空行的 4 个空格已删除；未发现其他生产语义修改。`useResourceViewers.ts` mtime 和大小保持上一轮基线，生产 loader 未被触碰。
- 原实施报告已统一为语义化主标题和 PLAN-028；本修复为 PLAN-029；原 23 例与修复后 25 例的组成记录正确。

## 2. 独立验证

- TypeScript：exit 0，0 diagnostics。
- 详情预览边界：25/25。
- C8 详情状态：31/31。
- 定向回归：15 files / 251 passed / 0 failed。
- 标准全量：263 files / 5026 passed / 4 skipped / 0 failed，exit 0，62.42s。
- Build：901 modules，exit 0，built in 5.02s；仅既有 Vite/Sass/chunk 警告。
- 全树 `git diff --check`：exit 0；仅既有 LF/CRLF 提示。
- 本轮没有 JavaScript 修改，`node --check` 不适用。

## 3. 安全与隔离

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库 SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`。
- 应用根 Backups：670 files / 65863680 bytes；最新文件和 mtime 完全匹配基线。
- SaveData、SaveData/Settings 和仓库根均无 `pet-data.json`；无 `.tmp/.bak/.orig/.rej` 产物；桌宠冻结区未被修改。
- 未安装依赖，未执行 commit/push/publish/PR 或禁止的 Git 操作。

## 4. 下一任务判定

GRV 仍直接拥有 `currentAlbum`、`pages`、`currentPageIndex`、`showComicViewer`，并在 ResourceActionHandlers 注入、`loadAlbumPages`、详情预览点击、activity/save 与关闭路径中分散写入，因此设计报告中“仅必要时实施”的条件已满足。

下一任务为“第22阶段｜漫画查看器会话状态收口”：建立单一查看器会话所有者和详情预览到查看器的显式 handoff，保持 StorageBinding resolvedPath 只读使用、单图/目录/CBZ 行为、activity/save 和关闭语义；不得与推荐、媒体组或第23阶段 UI 合并。
