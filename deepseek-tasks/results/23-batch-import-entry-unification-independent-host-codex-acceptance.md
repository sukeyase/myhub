# 第23阶段｜批量导入入口统一与独立流程宿主 Codex 独立验收

- 日期：2026-08-24
- 验收编号：ACCEPT-091
- 对象：23B-01「批量导入入口统一与独立流程宿主」
- 结论：**通过**
- 验收前 HEAD：`cad293effbe165940ef49351d68a8e0fd2279abd`

## 1. 验收结论

23B-01 通过。左侧全局导航与首页经 App.vue 既有薄转发进入 `GlobalBatchImportHost.openBatchImport()`，资源页工具栏及文件夹上下文继续经 `GenericResourceView` 调用 `openForResourcePage()`；两条链最终消费同一个模块级 `useBatchImportCoordinator` 单例。全局入口进入目标分类选择，资源页和文件夹入口保留 pageId、resourceType、mgPageId 与 targetFolderContext，没有被错误降级为无上下文流程。

`GlobalBatchImportHost` 仍是唯一宿主：目标分类覆盖层与唯一 `BatchImportDialog` 按 phase 互斥，重复触发不会产生第二层覆盖层或覆盖 operationId。右栏组件没有批量导入分类器，入口不依赖右栏展开。App.vue、GenericResourceView、协调器、BatchImportService 与 BatchImportDialog 均无本轮 diff。

本轮仅补齐入口键盘语义、目标选择步骤上下文和独立居中宿主的视觉状态，没有进入扫描冲突/资源分组或元数据 Tag/摘要实现。可以进入下一小阶段「第23阶段｜批量导入扫描冲突与资源分组流程」。

## 2. 独立代码证据

- 生产改动仅涉及 `AppNavMenu.vue`、`HomeView.vue`、`GlobalBatchImportHost.vue` 与 `batch-import-overlay.scss`，均在批准白名单内。
- AppNavMenu 的批量导入项新增 role、tabindex、aria-label、Enter 与 Space；HomeView 入口新增 aria-label 与 Space，不复制导入状态。
- GlobalBatchImportHost 只增加步骤徽章、步骤说明和 aria-describedby；公开入口、phase watcher、焦点陷阱、ESC、确认转发及 coordinator 所有权保持不变。
- 全量 `rg` 复扫确认：生产代码只有 GlobalBatchImportHost 引入 BatchImportDialog；覆盖层仅由宿主和该共享对话框持有并互斥渲染。
- 右栏 ResourceContextPanel、DetailPanel、RecommendationSection、ResourcePackageCardShell、LibraryPageFrame 对批量导入语义零命中。
- 新增 24 例测试覆盖真实 App/侧栏/HomeView 入口、单实例、重复打开、关闭后重开、ESC、右栏折叠、资源页与 folder context、冻结文件不变式及测试隔离。
- 新增/修改代码未发现 `any`、`as any`、`unknown as X`、`@ts-ignore` 或 `@ts-nocheck`；无修改 JS，`node --check` 不适用。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 批量导入核心定向回归：9 files，全部通过；入口/导航相关回归：3 files / 50 passed；Electron ABI 恢复后核心抽样：3 files / 52 passed。
- 标准全量 `npm run test:run -- --silent=passed-only`：285 files 中 284 passed、1 failed；5735 passed、3 failed、4 skipped。唯一失败文件是未修改的 `recommendation-performance.spec.ts`，PERF-02/03/12 为严格墙钟预算。
- 低干扰隔离复跑 recommendation-performance：12/14 passed，PERF-03 与 PERF-12 仍分别仅超预算约 456 ms 与 7 ms；该文件、推荐服务与依赖链均零 diff，功能、SQL 次数、并发、异常隔离、内存与资源释放契约均通过，判定为既有机器负载型计时噪声，不阻断本轮纯 UI 入口改动。实施报告中“隔离复跑 14/14”未被 Codex 复现，故不采用该项报告结论。
- `node scripts/check-ui-emoji.js`：通过。
- `npm run build`：968 modules，exit 0；Electron ABI 恢复后再次 Build 通过。
- `git diff --check`：通过，仅既有 LF/CRLF 转换提示。
- `npm run electron:smoke`：PASS；真实 Electron 29.4.6、临时数据库 v0→v7、窗口和页面加载、preload 235 keys、正常退出，临时数据根已清理。
- 尝试以 Windows 窗口捕获独立抽查交互时，画面被前台窗口遮挡，未形成可靠截图，未计作通过证据；对应交互由真实 App 组件测试、焦点/ESC 回归和 Electron smoke 共同覆盖。

## 4. 数据与 Git 安全

- 真实 `SaveData/database.db`：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`，验收前后一致。
- 主 `Backups/`：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 本轮 `grm-smoke-*`、`grm-cdp-*`、`grm-codex-accept-*` 临时目录均为 0；测试使用 mock、内存状态或独立临时目录。
- `src/fun-ui` 既有脏嵌套工作区保持；桌宠冻结区无本批改动。
- 验收前 HEAD `cad293effbe165940ef49351d68a8e0fd2279abd`；`origin.pushurl=DISABLED`；`push.default=nothing`；私人备份远端为 `backup=https://github.com/sukeyase/resourcemanage.git`。
- 未使用 reset、checkout、restore、clean、stash；未安装依赖。

## 5. 下一阶段

下一唯一任务：**第23阶段｜批量导入扫描冲突与资源分组流程**（设计表 23B-02）。

Round 23B 继续冻结 App.vue。下一批只在既有独立宿主内重做扫描、冲突解释和资源分组步骤；不得同时进入元数据/Tag/结果摘要，不得改协调器公开状态机语义、BatchImportService 持久化语义、GenericResourceView 架构、IPC 或数据库。
