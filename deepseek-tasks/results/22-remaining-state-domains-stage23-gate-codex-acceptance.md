# 第22阶段｜剩余状态域审计与第23阶段准入判定 Codex 独立验收

- 验收日期：2026-08-18
- 验收编号：ACCEPT-034
- 对应实施：PLAN-033
- 结论：**不通过；第22阶段不得关闭，不得进入第23阶段。**

## 1. 独立复核结论

审计报告对大多数既有状态域、监听器、disposer、身份门禁与单一所有者的盘点基本可信，且本轮确实没有修改生产代码或测试。但是，报告已识别出一条真实的卸载后陈旧写入链，却将其降级为 B/D 后续项，因此“C 类硬阻断候选为 0”和“第22阶段可以关闭”的核心结论不成立。

### 阻断：页面富集任务卸载后仍可提交陈旧整页保存

真实调用链如下：

1. `GenericResourceView.vue` 的 `onMounted`（3943～3960）与 `items.length` watcher（4029～4049）会启动文件存在性、资源大小、漫画页数、番剧视频数、视频时长和音频时长富集任务。
2. `onBeforeUnmount`（3965～4013）只使资源集合、详情、预览、漫画、深链等控制器失效，没有使上述富集任务失效，也没有递增其 generation。
3. `calculateResourceSizesBatch` 在每次 `await calculateResourceSize` 后直接修改传入的旧资源对象；`refreshUnknownVideoDurations` 与 `refreshUnknownAudioDurations` 也会在异步探测返回后直接修改旧 `items`。
4. `calculateResourceSizes`、`refreshUnknownVideoDurations`、`refreshUnknownAudioDurations` 随后调用 `saveData()`；普通页面的 `saveData` 会把该旧组件实例的整个 `items.value` 映射后传给 `sqliteSavePageResources(pageId, saveableData)`。
5. 因此，用户离开页面后若旧富集任务晚到，它仍能以旧组件快照覆盖同一页面的新数据。`pageId` 固定只能证明不会写到另一页面，不能证明不会覆盖同一页面内其他资源或较新的字段修改；整页保存恰好扩大了影响范围。

这不是单纯的展示残留或监听器卫生问题，而是已能由真实代码路径证明的“dispose 后异步副作用 + 陈旧整页持久化”。它与第22阶段此前对资源集合、详情预览和漫画会话实施的 generation/dispose/identity 门禁属于同一类风险，必须在 UI 重构前关闭。报告 §5.6 已承认“最终 saveData，可能以旧快照覆盖同页”，却又以“既有特性”和“无可复现损坏证据”为由降级；既有风险不会因此失去阻断性质，而且当前代码链本身已构成充分反证。

## 2. 范围与零修改核对

- PLAN-033 报告存在：`deepseek-tasks/results/22-remaining-state-domains-stage23-gate-audit.md`。
- App.vue 实际 1931 行，GenericResourceView.vue 实际 5600 行，与报告一致。
- 自 ACCEPT-033 基准时间后，`src/` 与 `electron/` 没有新增生产或测试文件修改；App.vue、GenericResourceView.vue 与 MASTER-PLAN mtime 均早于本审计。
- 本轮审计只新增报告并同步 CURRENT-STATE；无 JS 修改，因此 `node --check` 不适用。
- 保留工作树全部既有未提交修改；未执行 commit、push、publish、PR、reset、checkout、restore、clean 或 stash；未安装依赖。

## 3. 独立质量门禁

- TypeScript：`npx tsc --noEmit --pretty false` → exit 0，0 diagnostics。
- 状态域定向测试：10 个文件逐文件隔离运行，合计 **230 passed / 0 failed**：漫画 45、详情 31、预览 25、游戏 race 7、游戏 ownership 10、导航 28、资源集合 25、文件夹窗口活动 12、媒体组 29、推荐设置 18。
- 首次参数全量：264 files / 5070 passed / 4 skipped / 1 failed；唯一失败为 `electron-launcher.spec.ts` 的伪 Electron 子进程异常退出码，隔离复跑 **7/7 通过**。
- 标准全量权威复跑：**264 files / 5071 passed / 4 skipped / 0 failed**。
- Build：exit 0，902 modules，built in 5.31s；只有既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；只有既有 LF/CRLF 提示。

质量门禁通过不消除上述设计级异步持久化阻断；当前缺少直接覆盖该陈旧保存链的测试。

## 4. Git、数据库与安全门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `remote.origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- 应用根 `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，与基线一致。
- `pet-data.json` 不存在；桌宠冻结区最新 mtime 仍早于本轮，零改动。
- 未发现本轮新增的 tmp/bak/orig/rej 或调试产物；既有 `.codex-temp` 目录时间早于本轮。

## 5. 下一步

下一任务必须是一个语义明确的最小实施批次：**第22阶段｜页面富集任务卸载失效与陈旧整页保存阻断**。只处理 GenericResourceView 富集作业的 generation/dispose/identity/保存门禁及其测试，不得顺带重构 App.vue、页面信息架构、UI、主题、IPC、数据库或桌宠。该批次通过 Codex 独立验收后，才可重新执行第23阶段准入判定。
