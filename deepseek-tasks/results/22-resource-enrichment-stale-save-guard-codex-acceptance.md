# 第22阶段｜页面富集任务卸载失效与陈旧整页保存阻断 Codex 独立验收

- 验收日期：2026-08-18
- 验收编号：ACCEPT-035
- 对应实施：PLAN-034
- 结论：**通过。ACCEPT-034 的唯一 C 类阻断已关闭；第22阶段完成，准许进入第23阶段的设计批次。**

## 1. 独立代码结论

本轮实现没有只在 `saveData` 前增加表面判断，而是关闭了从调度、异步返回、字段提交到保存的完整陈旧写入链：

1. 新增 `useResourceEnrichment` 作为六类页面富集作业的统一 generation/dispose/identity 门禁所有者。
2. `beginBatch` 建立“最新批次胜出”语义；新批次启动后，旧批次的 `isCurrent` 与 `commit` 均失败。
3. `dispose` 幂等地使全部在途批次及后续调度失效，且已在 GRV `onBeforeUnmount` 执行。
4. `commit` 复用 `resourceIdentityKey`，拒绝缺失权威身份，并在提交时从当前 `items` 重新定位同身份实例；捕获的旧对象不是写入目标。
5. `runEnrichmentBatch` 是 mounted 与 items.length watcher 的共同执行入口。文件存在性、资源大小、漫画页数、番剧视频数、视频时长和音频时长六类作业都在 await 后验证代次，字段写入都经过身份提交门禁。
6. `calculateResourceSizesBatch` 已完成计算/提交分离，不再在异步返回后直接修改传入资源；每次探测前后验证调用方 gate，缺少 gate 时 fail-closed。
7. 三条会保存的富集路径只在当前代次仍有效且实际提交成功时调用 `saveData`；卸载或旧批次晚到不能再触发 `sqliteSavePageResources`。
8. 文件缺失提醒和延迟筛选发布同样受代次门禁；音频 single-flight 改为 Promise Map，跨批次复用且 settle 后释放。

未发现绕过统一门禁的第二条六类富集调度或直接陈旧字段提交路径。实现范围保持在 GRV、资源大小服务、一个专用 composable 与定向测试内，没有进入 UI 重构。

## 2. 独立验证

- TypeScript：`npx tsc --noEmit --pretty false` → exit 0，0 diagnostics。
- 新增富集生命周期测试：**18 passed / 0 failed**。真实挂载 GRV，并以 deferred Promise 覆盖卸载晚到、A/B 批次竞争、身份变化/移除、正常六类提交、提醒/筛选门禁和音频 single-flight。
- 相关回归：11 个文件逐文件隔离运行，**248 passed / 0 failed**。
- 标准全量：**265 files / 5089 passed / 4 skipped / 0 failed**。
- Build：exit 0，903 modules，built in 5.31s；只有既有 Vite/Sass/chunk 警告。
- 全树与本批次 scoped `git diff --check`：均 exit 0；只有既有 LF/CRLF 提示。
- 本轮没有新增或修改 `.js` 文件，`node --check` 不适用。

## 3. Git、数据库与安全门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `remote.origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`，完全一致。
- 应用根 `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，完全一致。
- `pet-data.json` 不存在；桌宠冻结区最新 mtime 仍为 2026-08-14，零改动。
- 未发现本轮 tmp/bak/orig/rej 或调试产物；App.vue 与 MASTER-PLAN 未修改。
- 未执行 commit、push、publish、PR、reset、checkout、restore、clean、stash 或依赖安装；既有未提交修改全部保留。

## 4. 阶段判定

PLAN-033 审计中除富集任务陈旧整页保存外，没有发现其他必须在 UI 重构前关闭的 C 类状态阻断；ACCEPT-034 将该唯一反证重新打开，PLAN-034 已完整修复并由本次独立验收确认。因此：

- 第22阶段的 TypeScript 清零、状态所有权收敛、关键异步 generation/dispose/identity 门禁及可重构基础达到阶段门槛。
- App 匿名监听稳定引用化、死筛选镜像和 navItems 等属于第23阶段壳层拆分时的卫生清理。
- 查看器会话统一、游戏启动整合和一般整页保存事务语义仍按第25/26阶段职责保留，不阻止第23阶段设计。
- 第22阶段正式完成。

## 5. 下一步

下一任务标题必须为：**第23阶段｜核心界面信息架构与重构边界设计**。

该任务只产出实施前设计：App 壳层与 GenericResourceView 的组件树、状态挂载点、信息架构、迁移顺序和首个最小实施单元。不得一次性同时重构 App.vue 与 GenericResourceView，不得在设计验收前开始 UI 实施。
