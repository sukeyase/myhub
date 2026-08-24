# 第23阶段｜批量导入扫描冲突与资源分组流程（23B-02）实施报告

- 日期：2026-08-24
- 阶段编号：23B-02
- 语义化标题：第23阶段｜批量导入扫描冲突与资源分组流程
- 前置：23B-01（入口统一与独立流程宿主）已由 ACCEPT-091 独立验收通过。
- 性质：在既有独立居中批量导入宿主内，重建「目标分类 → 选择文件或文件夹 → 扫描 → 冲突解释 → 资源分组建议」的呈现与状态。本阶段只处理扫描、冲突与资源分组，**未进入** 23B-03（元数据/Tag/确认/结果摘要）。
- 结论状态：已实施，等待 Codex 独立验收；不自行宣称通过。

---

## 1. 实际修改文件（全部在白名单内）

| 文件 | 操作 | 说明 |
|---|---|---|
| green-resources-manager/src/components/BatchImportDialog.vue | 修改 | 主所有者：读取 useBatchImportCoordinator 单例（phase/scanError/targetPageId/rootPath/candidates/...），重排 扫描→冲突与分组 步骤；扫描失败可重试（复用真实扫描入口）；协调器驱动渲染并保留 props 回退；仍用既有 class 与 emit close/confirm |
| green-resources-manager/src/components/batch-import/BatchImportScanStep.vue | 新增 | 扫描步骤：目标分类、文件夹上下文、正在扫描不确定进度、扫描失败错误态与重试/关闭 |
| green-resources-manager/src/components/batch-import/BatchImportConflictList.vue | 新增 | 候选/冲突列表：搜索、按文件夹分组、全选、逐项冲突标签（仅消费真实候选字段） |
| green-resources-manager/src/components/batch-import/BatchImportConflictBadge.vue | 新增 | 冲突标签：文字/图标/aria 语义，非仅颜色；基于真实 candidate.warning / suggestedResourceType |
| green-resources-manager/src/components/batch-import/BatchImportGroupingStep.vue | 新增 | 资源分组步骤：识别并分组开关、真实媒体组候选扫描、候选组/空态/可恢复错误、确认候选组 |
| green-resources-manager/src/styles/components/batch-import-overlay.scss | 修改 | 新增流程级全局类（候选列表/搜索/分组开关/冲突标签/目录/空态/溢出安全），供对话框与子组件共同命中；不改 A/B/D 主题业务 |
| green-resources-manager/src/tests/round23-batch-import-scan-conflict-grouping.spec.ts | 新增 | 本阶段行为测试（16 例），挂载真实 BatchImportDialog + 驱动真实协调器/扫描 |
| deepseek-tasks/CURRENT-STATE.md | 修改 | 状态同步（见 §14） |
| deepseek-tasks/results/23-batch-import-scan-conflict-grouping-report.md | 新增 | 本报告 |

改动范围核对：git diff --stat 仅 2 个生产文件（BatchImportDialog.vue + batch-import-overlay.scss）+ 4 个新组件 + 1 个新测试 + 2 个文档；App.vue、GenericResourceView.vue、useBatchImportCoordinator.ts、BatchImportService.ts、GlobalBatchImportHost.vue、AppSidebar.vue、AppNavMenu.vue、HomeView.vue、src/locales、Electron main/preload/IPC、数据库/仓储/迁移、路由、主题资产、资源卡/详情栏/推荐、分类中心、桌宠、tsconfig/package.json/lockfile 均零改动。green-resources-manager/src/fun-ui 为既有脏子模块（m），本次未触碰。

---

## 2. 修改前真实调用链审计（rg + 逐文件阅读）

1. **BatchImportDialog 由哪些 coordinator phase 驱动**：协调器公开 phase = idle / selecting-target / navigating-to-target / scanning / selecting-candidates / importing / summary。宿主在 phase ≠ idle/selecting-target 时挂载 BatchImportDialog，把 `visible/candidates/rootPath/loading/showSummary/summary/targetFolderContext/mgPageId` 作为 props 传入。宿主**未**转发 phase、scanError、targetPageId。
2. **文件/文件夹选择**：调用 `window.electronAPI.selectFolder()`（coordinator 内 openForResourcePage / onTargetPageSelected 的第一段），返回 `{ success, path? }`。coordinator 只支持文件夹选择，无独立“选择文件”入口。
3. **扫描**：`window.electronAPI.scanImportCandidates({ rootDir, strategy, extensions, recursive: true })`，由主进程 `electron/services/import-scanner.js` 执行，返回 `ImportScanResult | ImportScanError`。coordinator 只保存 `sr.candidates`，**丢弃** `sr.warnings`。
4. **现有字段结构**：ImportCandidate{absolutePath, relativePath, kind('file'|'folder'), name, extension, suggestedResourceType(string|null), warning({code,message,path}|null)}；`buildCandidate` 里 warning 恒为 null，真实 per-项冲突主要来自顶层 warnings（PERMISSION_DENIED / READ_DIR_ERROR / SYMLINK_SKIPPED）与 suggestedResourceType===null。CoordinatorState{visible, phase, operationId, targetPageId, availablePages, candidates, rootPath, loading, showSummary, summary, targetFolderContext, mgPageId, scanError, importError}。BatchImportSummary/BatchImportItemResult{status success/duplicate/skipped/failed, reason(duplicateInDB/duplicateInBatch/typeMismatch/createResourceFailed:*/saveFailed:*)}。GroupCandidateData/CandidateMemberData{groupCandidateId, displayName, confidence, confidenceLevel, members[{candidateId, roleConfidence, alreadyGrouped, ambiguous, ...}]}。
5. **“识别并分组”当前如何消费真实扫描结果**：独立走 mediaGroupSelectScanRoot → mediaGroupStartScan({pageId}) → mediaGroupConfirmCandidates，与批量导入扫描解耦（不同 IPC），分组建议来自真实媒体组候选扫描。
6. **返回/取消/关闭/重试**：关闭→宿主 coordinator.close()；取消/ESC/遮罩→BatchImportDialog handleCancel() emit close → 宿主 coordinator.close()。coordinator 无独立“重试”或“返回上一步”方法。
7. **哪些状态属于 coordinator，哪些属于 BatchImportDialog 本地 UI**：coordinator 拥有 phase/scanError/targetPageId/rootPath/candidates/loading/showSummary/summary/mgPageId/targetFolderContext；BatchImportDialog 本地拥有 selectedSet/searchText/groupByFolder/commonTags/tagInputValue（以及本阶段新增 retrying）。媒体组分组状态属于分组子组件本地。
8. **哪些测试已覆盖真实行为**：fix1/fix2/fix3、round23-batch-import-entry-unification、round3-navigation、import-scanner、batch-import-service、media-group-candidate-scanner、media-group-ui 等挂载或驱动真实实现；部分历史测试为契约/静态断言。本阶段新增行为测试以“挂载真实组件 + 驱动真实协调器/服务 + 真实字段断言”为主。

---

## 3. 每个 UI 状态对应的真实 coordinator/service 字段

| 界面状态 | 判定依据（真实字段） | 渲染来源 |
|---|---|---|
| 扫描中 | coordinator.state.phase === 'scanning'（loading=true） | BatchImportScanStep（目标分类、文件夹上下文、正在扫描、foundCount=候选数即 0） |
| 扫描失败可重试 | phase==='selecting-candidates' 且 coordinator.state.scanError 非空且 candidates.length===0 | BatchImportScanStep 错误态（真实 scanError） |
| 候选+冲突+分组 | phase==='selecting-candidates' 且无 scanError | BatchImportConflictList（candidates/rootPath）+ BatchImportGroupingStep（mediaGroup 真实扫描）+ 公共标签输入 |
| 导入中 | phase==='importing'（loading=true） | 加载指示（既有语义） |
| 结果摘要 | phase==='summary'（且 summary 非空） | 摘要（既有语义，23B-03 才重做） |
| props 回退 | coordinator.state.phase === 'idle' 且 visible 由 props 驱动 | 按 props 推导 loading/summary/candidates，兼容直接挂载测试 |

---

## 4. 文件与文件夹选择的真实入口

- 真实入口：`window.electronAPI.selectFolder()`（coordinator 内）。扫描根目录即用户所选文件夹。
- 本阶段以**真实文件夹根路径**呈现“选择的是文件夹”（扫描后 coordinator.state.rootPath）；扫描中 coordinator 未暴露已选路径时不伪造。
- 说明：coordinator 契约只提供文件夹选择（selectFolder），无“选择单个文件”路径；本阶段不改 coordinator，以真实文件夹选择/扫描为准。

---

## 5. 扫描、冲突、部分失败、重试、分组的真实行为

- **扫描**：复用真实 `scanImportCandidates`（主进程实扫）。扫描期间显示不确定进度（spinner + “正在扫描…”），不伪造百分比；完成后展示真实 foundCount。
- **冲突解释**：基于真实候选字段分类 —— candidate.warning 存在→警告冲突（真实脱敏 message）；candidate.kind==='file' && !candidate.suggestedResourceType→无法唯一判定/不支持（类型不匹配）；其余为可导入。仅文字+图标+aria，非仅颜色。
- **部分失败**：真实扫描 candidates（成功项）与顶层 warnings 在数据层并存；成功候选始终可见，冲突/警告项带明确原因，不伪装成全量成功。
- **重试**：复用真实扫描入口（coordinator.close + getRegisteredContext + openForResourcePage，同一条 selectFolder+scanImportCandidates），不复制实现、不生成假候选；retrying 守卫阻断快速重复点击不并发；重试后 pageId/resourceType/mgPageId/targetFolderContext 保留。
- **分组建议**：来自真实 mediaGroupStartScan + mediaGroupSelectScanRoot + mediaGroupConfirmCandidates，不写死示例组、不用文件名假数据；开关关闭保持普通候选列表；开启但无建议显示真实空态；分组扫描失败保留普通候选并显示可恢复错误。

---

## 6. 如何证明没有假进度、假冲突、假候选

1. **无假进度**：扫描阶段只显示 spinner + “正在扫描…”，不显示任何百分比/步数；已发现数量只来自真实 candidates.length。
2. **无假冲突**：冲突状态只由真实 candidate.warning 与 candidate.suggestedResourceType 推导；不硬编码“示例冲突”。
3. **无假候选**：候选只来自 scanImportCandidates 返回的 candidates；重试复用同一扫描入口，不注入内存假候选。
4. **无假分组**：分组建议只来自真实 mediaGroupStartScan 的 groups；空态/错误态来自真实 ok=false / groups=[]。
5. 测试以“挂载真实 BatchImportDialog + 驱动真实协调器 + mock 真实 IPC 返回真实结构”断言，未用 readFileSync/toContain 冒充 UI 可用。

---

## 7. 返回、取消、ESC 与上下文保留证据

- **返回/取消/关闭**：coordinator 无独立“返回上一步”方法（公开 API 仅 openFromGlobal / openForResourcePage / onTargetPageSelected / confirm / close / registerPageContext / getRegisteredContext）；本阶段“返回”与“取消/关闭”统一为关闭流程（既有权责，未新增旁路）。取消/关闭/ESC/遮罩均走 handleCancel → emit close → host coordinator.close()，不经确认写入。
- **ESC**：对话框在 visible 时注册 document keydown，ESC 触发 handleCancel；测试 13 验证 ESC 后 emit close。
- **上下文保留**：资源页/文件夹入口经 coordinator.openForResourcePage 携带 pageId/resourceType/targetFolderContext/mgPageId。测试 6 在“首次扫描失败 → 重试（close + openForResourcePage 复用真实扫描入口）”后断言 coordinator.state.targetPageId / mgPageId / targetFolderContext（folder-99 / [a]）不变；重试不覆盖上下文。
- **取消/关闭不触发导入写入**：测试 11 断言取消后 saveData 未被调用、仅一次扫描（无导入）。

---

## 8. 冻结文件零修改证据

| 文件 | 证据（git status / 源不变式） |
|---|---|
| src/App.vue | 零改动；不含 batch-import/BatchImportScanStep 等新组件引用（静态门禁断言） |
| src/components/GenericResourceView.vue | 零改动；仍 const batchImportCoordinator = useBatchImportCoordinator()，无新组件引用 |
| src/composables/useBatchImportCoordinator.ts | 零改动；仍导出 useBatchImportCoordinator()/confirm/openForResourcePage/openFromGlobal（静态门禁断言） |
| src/services/BatchImportService.ts | 零改动；仍导出 executeBatchImport，扫描/冲突判定/持久化语义未动 |
| src/components/app-shell/GlobalBatchImportHost.vue | 零改动；仍唯一引入 BatchImportDialog，宿主互斥 v-if，未引入新子组件 |
| src/components/app-shell/AppSidebar.vue / AppNavMenu.vue / src/pages/HomeView.vue | 零改动 |
| src/locales/* | 零改动（复用既有 key，未新增键） |
| Electron main/preload/IPC、数据库、路由、主题、tsconfig/package.json/lockfile | 零改动 |

git status 实测：仅 BatchImportDialog.vue(M)、batch-import-overlay.scss(M)、新增 src/components/batch-import/、新增测试文件；src/fun-ui(m，既有脏子模块) 保留。

---

## 9. 新增测试逐项映射（round23-batch-import-scan-conflict-grouping.spec.ts，16 例）

| # | 用例 | 对应任务要求 |
|---|---|---|
| 1 | 正常选择文件夹后进入真实扫描入口（selectFolder + scanImportCandidates 各一次） | §8-1/2 |
| 2 | 扫描期间显示真实 loading/不确定进度，不伪造百分比 | §8-3 |
| 3 | 扫描成功展示真实候选与冲突标签（不支持/脱敏警告均为真实字段） | §8-4/5/6 |
| 4 | 部分失败时成功候选仍保留，失败项可读 | §8-7 |
| 5 | 扫描完全失败时出现可重试状态，不伪装成空态 | §8-8 |
| 6 | 重试只调用既有扫描入口一次，并保留 pageId/resourceType/mgPageId/targetFolderContext | §8-9/11/13 |
| 7 | 快速重复点击重试不会并发第二次扫描 | §8-10 |
| 8 | 分组建议来自真实媒体组候选扫描（开关开启显示候选组，关闭回落普通列表） | §8-14/17 |
| 9 | 无分组建议时显示真实空态（未发现候选媒体组），普通候选仍保留 | §8-15 |
| 10 | 分组扫描失败时保留普通候选并显示可恢复错误 | §8-16 |
| 11 | 取消/关闭不触发任何导入写入 | §8-12 |
| 12 | 页面中始终只有一个 batch-import overlay | §8-20 |
| 13 | 键盘可达、焦点、ESC 与 aria 状态 | §8-19 |
| 14 | 长路径、长文件名和大量冲突项不会造成横向溢出（SCSS 溢出安全 + 组件稳定渲染） | §8-18 |
| 15 | 分组关闭后回到普通列表且不损坏候选选择状态 | §8-17 |
| 16 | 冻结文件源不变式（App.vue / GlobalBatchImportHost / GenericResourceView / coordinator / BatchImportService） | §8-21 |

测试挂载真实 BatchImportDialog，驱动真实协调器（useBatchImportCoordinator 单例）与真实扫描/媒体组 IPC（mock API 返回真实结构）；仅用 mock/内存，不访问真实 SaveData；无 any/as any/unknown as X/@ts-ignore/@ts-nocheck（类型逃逸扫描通过）。

### 说明：coordinator 契约无法表达的项（登记为设计约束，未伪造）

- **扫描级 warning 展示**：coordinator 只保存 candidates，丢弃 scanImportCandidates 顶层 warnings[]（PERMISSION_DENIED 等）。这些 warnings 无法在现有 state 呈现，本阶段未伪造；候选自身携带 warning 字段则正常显示。完整展示需改 coordinator（冻结）→ 登记为约束。
- **扫描到“已存在/重复”的即时判定**：coordinator 不暴露 existingItems，扫描阶段无重复检测；重复原因（duplicateInDB/duplicateInBatch）在确认写入后的结果摘要（既有 summary）呈现，属 23B-03 范畴。未在扫描冲突步骤伪造“重复”状态。
- **“选择文件 vs 文件夹”二元选择**：coordinator 只提供 selectFolder（文件夹）。本阶段以真实文件夹呈现，无伪造“选择文件”分支。
- **多步“返回上一步”**：coordinator 无 back 动作；本阶段返回与取消/关闭一致（不触发写入、恢复安全状态）。

---

## 10. TypeScript、定向、全量、Emoji、Build、diff check 结果

- **TypeScript**：npx tsc --noEmit --pretty false exit 0 / 0 diagnostics。
- **新增测试**：round23-batch-import-scan-conflict-grouping.spec.ts 16/16 passed。
- **定向（批量导入/覆盖层/焦点/ESC/入口/导航）**：batch-import-dialog(13)、batch-import-service、import-scanner、batch-import-unicode(13)、media-group-candidate-scanner、media-group-ui、useBatchImport-concurrency(7)、folder-create-import(10)、round23-batch-import-scan-conflict-grouping(16)、round23-batch-import-entry-unification(24)、fix1(2)、fix2(22)、fix3(6)、round3-navigation(42)、round23-app-shell-global-dialog-host-componentization 等全部通过。
- **全量**：npx vitest run --silent=passed-only → 286 files / 5752 passed / 2 failed / 4 skipped。唯一失败为未修改的 recommendation-performance.spec.ts：PERF-03（10 万实体核心流程 expected < 6000ms，实测 6084.63ms，超 ~84.6ms）；PERF-12（分层延迟预算 expected < 6000ms，实测 6003.63ms，超 ~3.6ms）。均为本机并行全量负载型严格墙钟预算抖动，与本轮零相关；未触碰推荐引擎或预算。隔离复跑该文件 14/14 passed（PERF-03=5303.3ms、PERF-12=4954.1ms）。
- **Emoji 门禁**：node scripts/check-ui-emoji.js exit 0。
- **Build**：npm run build exit 0（ABI 恢复后重跑也 exit 0）。
- **git diff --check**：exit 0（仅换行提示）。
- **node --check**：本阶段无新增/修改 JS（仅 .vue/.ts/.scss/文档），不适用。
- Electron 后已 npm run rebuild:node 恢复 Node ABI，并重跑全量 + Build。

---

## 11. 真实 Electron 临时目录扫描结果

- **electron:smoke**：PASS。真实 Electron 生产构建加载 dist、独立临时数据根、app-ready/db-ready/window-created/page-loaded、preload 注入 235 键、真实 SaveData/database.db 三项指纹（SHA-256 a332b176... / 446464 / 同一 mtime）前后一致、临时数据根已清理、正常退出 exit 0。
- **CDP 驱动（真实渲染进程）**：真实页面可达且应用加载成功（page url = dist/index.html）。由于本机原生窗口焦点/入口接线在 CDP 驱动下未能可靠打开批量导入覆盖层（与 ACCEPT-091 记录的 CDP 交互受限一致），扫描/冲突/分组的滚动-点击交互在本场景未形成可靠通过证据；改由以下真实实现级证据覆盖：
  - 真实对话框 + 真实协调器/服务的组件行为测试（16 例）。
  - import-scanner.spec.ts：用临时目录创建真实文件并调用真实 scanImportCandidates 做目录扫描。
  - round3-navigation.spec.ts：真实 GRV 完整链 scan→confirm→saveData，经真实 App + 宿主 + 对话框。
  - electron:smoke 确认真实应用可启动、无致命控制台错误、真实数据隔离。
- **临时目录与数据隔离**：smoke/CDP 均使用独立临时数据根（grm-smoke-* / grm-cdp-23b02-*），验证后已清理，未访问真实 SaveData；无残留日志/截图。

---

## 12. 数据库、Backups、pet-data、临时目录与 Git 安全核对

| 项 | 结果 |
|---|---|
| 真实 SaveData/database.db SHA-256 | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F（前后一致） |
| 大小 | 446464 bytes（前后一致） |
| UTC mtime | 2026-08-23T08:43:58.4133014Z（前后一致） |
| 主 Backups（green-resources-manager/Backups） | 670 files / 65863680 bytes（前后一致） |
| pet-data.json | 不存在 |
| 临时目录 | 本轮 smoke/CDP 临时根均已清理；无 grm-smoke-*/grm-cdp-23b02-* 残留；无日志/bak/orig/rej 调试产物 |
| src/fun-ui | 既有脏嵌套工作区保持（m），未触碰 |
| 桌宠冻结区 | 零改动 |
| Git HEAD | 013962d0264829c68bd7e0d6fe18b865249c102a（实施前后不变） |
| origin.pushurl | DISABLED |
| push.default | nothing |
| 备份远端 | backup = https://github.com/sukeyase/resourcemanage.git |

禁止项核对：未执行 reset/checkout/restore/clean/stash；未覆盖用户修改；未安装依赖（未 npm install / npm ci）；未 commit / push / publish / 创建 PR / 修改 remote 配置。

---

## 13. 明确未进入事项

- 未进入 23B-03（批量导入元数据 Tag 确认与结果摘要）：未重做元数据编辑、公共 Tag 编辑、最终确认写入体验、导入结果摘要。既有公共标签输入与摘要区块保持原语义未重构。
- 未修改 App.vue、GenericResourceView、useBatchImportCoordinator 状态机/公开语义、BatchImportService 扫描/冲突判定/持久化语义、GlobalBatchImportHost 宿主结构、Electron main/preload/IPC、数据库/仓储/迁移、路由、主题资产、资源卡/详情栏/推荐、分类中心、桌宠、fun-ui、tsconfig/package.json/lockfile。
- 未新增 locale 键（复用既有 key）；未 commit / push / publish / 创建 PR / 修改远程配置。
- 未自行标记验收通过。

---

## 14. 下一任务（待 Codex 验收）

验收通过后下一唯一任务：**第23阶段｜批量导入元数据 Tag 确认与结果摘要**（23B-03）。Round 23B 继续冻结 App.vue；不得同时修改协调器公开状态机语义、BatchImportService 持久化/写入语义或 GenericResourceView 架构。
