# 第22阶段｜漫画查看器会话状态收口 Codex 独立验收（ACCEPT-031）

- 日期：2026-08-18
- 结论：**不通过；不得进入第23阶段。**

## 1. 已通过部分

- 规定交付物均已出现：`useComicViewerSession.ts`、`comic-viewer-session.spec.ts`、实施报告和 CURRENT-STATE 登记。
- GRV 已删除四个本地 viewer refs 和完整 `loadAlbumPages` 实现；模板、ResourceActionHandlers context、详情预览 handoff、close/page-change 和卸载路径均接到新 session。
- session 对页面加载阶段的 generation、当前资源身份、close/dispose 晚到结果、单图/目录/CBZ、resolvedPath 只读使用和 canonicalPath 不回写已有有效覆盖。
- 新生产文件和新测试文件未发现 `any`、双重断言、编译器忽略指令或虚假接口。

## 2. 阻断问题

### 2.1 direct handler 的“加载完成、保存晚到”窗口没有会话门禁

`ResourceActionHandlers.ts:386` 在页面加载成功后等待 `updateViewInfo(resource)`，随后于 389 行无条件调用 `showComicViewer(true)`；`useComicViewerSession.ts:161-164` 的 `openViewer(true)` 只检查 disposed，不验证该调用是否仍属于当前 generation/identity。

因此存在确定性序列：A 页面加载已成功，A 的 `updateViewInfo`/`saveData` pending；用户随后打开 B 或关闭查看器；A 的保存晚到后仍会继续调用 `openViewer(true)`。这会记录一个从未真正显示的 A 浏览，且在关闭后可能重新打开空查看器或当前 B 会话。现有测试只覆盖“页面列表 Promise 晚到”，没有覆盖“页面已成功、updateViewInfo/saveData 晚到”。这违反 close 后晚到不得重开、旧会话不得产生 activity/save 的要求。

### 2.2 preview handoff 的资源回写只按 id，不按权威身份

`GenericResourceView.vue:1906-1909` 从 album 提取 id 后，用 `items.find` 仅比较 id；没有同时比较 resourceType。页面中若存在不同类型但相同 id，`visitedSessions` 会写到第一个同 id 资源，违反报告所称的 `${resourceType}:${id}` 权威身份与“只命中同一权威身份实例”。新增测试没有构造同 id、不同 resourceType 的真实 GRV 场景。

### 2.3 CURRENT-STATE 的 PLAN-030 记录混入上一任务残留

CURRENT-STATE 的 PLAN-030 条目末尾又出现“定向 15 files / 251 passed”和 `22-detail-preview-acceptance-gates-fix-report.md` 两条，属于 PLAN-029 内容，和本任务实际 17 files / 316 passed、`22-comic-viewer-session-report.md` 冲突。

## 3. 独立验证

- TypeScript：exit 0，0 diagnostics。
- 新测试：34/34；详情预览：25/25；C8：31/31。
- 17 文件定向回归：316/316。
- 标准全量：264 files / 5060 passed / 4 skipped / 0 failed，exit 0。
- Build：902 modules，built in 5.04s，exit 0；仅既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；仅既有 LF/CRLF 提示。
- 本任务没有 JavaScript 修改，`node --check` 不适用。

自动化全绿不能覆盖上述两个遗漏的异步序列和跨类型同 id 写错对象问题，因此不构成通过依据。

## 4. 安全与隔离

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库 SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`。
- 应用根 Backups：670 files / 65863680 bytes；最新文件与 UTC mtime匹配基线。
- `pet-data.json` 不存在；无 `.tmp/.bak/.orig/.rej` 产物；本任务没有桌宠改动。
- 未安装依赖，未 commit/push/publish/PR，未执行禁止的 Git 操作。

## 5. 下一步

下一任务固定为“第22阶段｜漫画查看器晚到提交与权威身份修复”。只修上述两个生产缺陷、补相应 deferred/同 id 不同类型测试并清理 CURRENT-STATE 错位记录；其余已通过行为保持冻结，不进入第23阶段。
