# Round 22C6 Codex 独立复验

- 日期：2026-08-17
- 验收编号：ACCEPT-023
- 结论：**通过；ACCEPT-022 的“未实施”阻断已关闭，Round 22C6 完成。**

## 1. 独立代码审查

- `src/composables/useResourceCollection.ts` 已真实存在并成为 normal/scoped 资源集合加载、`isLoadingData` / `hasLoadedData`、水合后提交、成功回调与 generation/dispose 晚到保护的唯一实现。
- normal 路径仅调用 `sqliteGetPageData`，全部行水合成功后一次提交；未知资源类型返回 null 并跳过，保留既有 PMH-05；真实 `fromJSON` 异常仍 fail-fast，不提交半成品。
- scoped 路径仅调用当前 `folderId` 的 `folderChildren`；单行水合失败跳过，成功提交后只触发一次 snapshot 回调；不加载整个分类、文件夹列表或 normal 数据。
- A 旧/B 新乱序、旧请求失败、dispose 后成功/失败晚到、重复 dispose 与 dispose 后重载均有确定性 deferred-Promise 覆盖；旧代不得写 items/flags 或执行回调。
- `GenericResourceView.vue` 已删除旧 `loadData` 方法体和 onMounted 中重复 scoped 加载实现；初始加载与 `reloadCurrentView` 均为 composable 薄适配，卸载调用 `collection.dispose()`。GRV 中剩余 `sqliteGetPageData` 属于媒体组播放回退，不是资源集合加载链，本轮不越界迁移。
- 新增 `round22c6-resource-collection.spec.ts` 25 例；新 composable 和测试未发现 `any`、`as any`、`unknown as X`、`@ts-ignore`、`@ts-nocheck`、虚假 interface 或宽泛索引签名。`T | null` 水合边界属于必要且行为保持的类型表达，接受该实现偏差。
- 本轮未修改 App.vue、IPC/preload/electron 主进程、数据库、StorageBinding、SaveManager、主题/UI/国际化或桌宠冻结区。

## 2. 独立验证结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：7 files / 152 passed / 0 failed，其中 C6 新测试 25/25；同时覆盖导航、GRV 文件夹守卫、folder-window scoped、C4/C5 生命周期与数据根隔离。
- 标准全量 `npm run test:run -- --silent=passed-only`：**261 files / 4970 passed / 4 skipped / 0 failed**。实施报告中两条 performance 计时抖动在 Codex 标准全量复跑中未复现。
- `npm run build`：exit 0，899 modules transformed，5.22s；只有既有 Vite/Sass deprecation 与 chunk 警告。
- `git diff --check`：exit 0；只有既有 LF/CRLF 提示，无 whitespace error。
- 本轮新增/修改实现仅 `.ts` / `.vue` / `.md`，无 JavaScript 文件，`node --check` 不适用。

## 3. Git、数据库与隔离门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`；三项与冻结基线完全一致。
- 验收窗口内真实 SaveData 无新写入；`pet-data.json` 不存在；源码、electron、public、scripts、deepseek-tasks 范围无 `.tmp` / `.bak` / `.orig` / `.rej` 调试产物。
- 未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash，保留全部既有未提交修改。

## 4. 下一步

Round 22C6 完成。下一轮为 **Round 22C7：GenericResourceView 详情面板状态域精确边界审计（只读设计小批次）**。先冻结 `useResourceCRUD` / `createResourcePage` 与 GRV 之间的详情选择所有权、右栏同步、预览异步链及推荐上下文依赖，再据此切分后续实施批次；C7 不修改生产代码或测试，不同时进入媒体组对话框、查看器或第 23 阶段 UI。

