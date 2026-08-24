# 第23阶段｜批量导入元数据 Tag 确认与结果摘要（23B-03）实施报告

- 日期：2026-08-25
- 范围：只实现批量导入后半流程（扫描/冲突与分组完成后 → 元数据与公共 Tag 编辑 → 独立最终确认 → 真实结果摘要）；**未进入**分类中心（23C）、资源页重构、搜索收藏或第24阶段及以后；Round 23B 继续冻结 `App.vue` 与 `GenericResourceView.vue` 架构。
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 验收前 HEAD：`08025fa5d74209dd0eda40c15ba3690a10965033`；`origin.pushurl=DISABLED`；`push.default=nothing`。

---

## 1. 实际审计到的可保存 / 只读 / 不支持元数据字段矩阵

审计依据：`BatchImportService.createResourceFromCandidate`（产资源实例的唯一字段来源）+ `executeBatchImport`（请求结构）+`useBatchImportCoordinator.confirm`（请求组装与权威候选解析）。

| 字段 | 现有生产链能否保存 | 结论 | 处理 |
|---|---|---|---|
| 公共标签（commonTags → tags） | 能。经 coordinator `buildEffectiveTags`（trim/NFC/稳定去重 + 可选 folderTags 合并）→ `executeBatchImport` → `normalizeTags`（trim/空项过滤/稳定去重）写入资源 tags。 | **可编辑、可保存** | 提供公共标签编辑器（元数据/Tag 步骤）。 |
| 名称（display name） | 服务能从 `candidate.name` 派生并保存（`createResourceFromCandidate` → `extractResourceName`），但现有 T1 链**不携带 renderer 显示名覆盖**：`coordinator.confirm` 对调用方候选做权威解析并**忽略调用者 name/kind/extension/relativePath**（`resolved.push(auth)`），且 `extractResourceName` 对含点名称（如 `Game.Title`）会把 `.Title` 当作扩展名剥离为 `Game`，有损。 | **只读展示（缺口）** | 元数据/Tag 步骤只读展示候选名称（文件名），**不提供名称输入框**；名称编辑在报告中登记为缺口，未伪造无法保存的输入框。 |
| description / coverPath / rating / comment / isFavorite / developers / author / actors / genre / series / actress / thumbnail / duration 等 | 均为 `createResourceFromCandidate` 的硬编码默认值（`''`/`0`/`false`/`[]`），请求结构中没有从 renderer 接收这些值的通道。 | **无持久化能力** | 不提供输入框；不新增刮削/网络元数据/自动识别作者/封面下载。 |
| resourcePath / absolutePath / canonicalPath / relativePath | 由主进程扫描与 source capability 决定，`executeBatchImport` 使用 `candidate.absolutePath` 作为 `resourcePath`。 | **只读，renderer 不得修改** | 路径只读展示；renderer 不提交绝对路径作为授权依据；`coordinator.confirm` 只接受本次扫描内的候选。 |
| sourceToken / DraftSession / StorageBinding / companion | 由主进程受信 source / DraftSession / mediaGroupCommitDraft 事务决定。 | **renderer 不得创建** | renderer 不创建媒体组/StorageBinding/companion；全部经 coordinator.confirm → 主进程 T1/T2。 |

**结论**：元数据/Tag 步骤中，唯一可编辑且能真正保存的元数据是**公共标签**；名称、路径、类型、冲突状态均为只读展示。未为满足界面要求伪造无法保存的输入框。

---

## 2. 状态机与步骤切换

- 流程入口：`GlobalBatchImportHost` → `coordinator`（`openForResourcePage`/`openFromGlobal`→`onTargetPageSelected`）→ `BatchImportDialog`。宿主负责目标分类选择（步骤1）与唯一覆盖层/ESC/焦点。
- 协调器 phase 保持既有：`idle / selecting-target / navigating-to-target / scanning / selecting-candidates / importing / summary`。**本轮未改协调器 phase 语义、confirm T1/T2 门禁、releaseSource、Close 或 DraftSession 语义。**
- 对话框新增**流程内子步骤**（仅 UI 只读导航，不写库）：

| 子步骤 | 触发 | 显示 | 底部主按钮 | 说明 |
|---|---|---|---|---|
| `candidates` | 扫描与分组完成（phase=selecting-candidates） | 候选列表 + 冲突解释 + 分组建议 | 「下一步：编辑元数据」 | 分组选择/角色经 `setDraftConfirm` 回传。 |
| `metadata` | 点击“下一步：编辑元数据” | 只读选中候选清单 + 公共标签编辑器 | 「下一步：确认导入」+「返回」 | 标签编辑本地 ref，不写库。 |
| `confirm` | 点击“下一步：确认导入” | 只读最终确认摘要（目标/来源/数量/标签/分组/路径） | 「确认导入」+「返回修改」+「取消」 | 进入此页**零写库**；只有这里点击“确认导入”才 emit → `coordinator.confirm`。 |
| （`importing`/`summary`） | confirm 运行 | 加载中 → 真实结果摘要 | 「关闭」 | 由 coordinator.phase 驱动。 |

- 步骤编号（步骤徽章）：选择分类=1（宿主）；扫描=2；候选=3；元数据=4；确认/导入/摘要=5。仅使用既有设计令牌与共享类；正式 UI 无 Emoji。

---

## 3. 元数据与 Tag 最终请求结构

- 元数据/Tag 步骤的标签编辑只收集字符串（`commonTags`）。
- 进入最终确认步骤时，展示“最终公共标签”使用真实 `normalizeTags(commonTags)`（trim/空项过滤/稳定去重）。
- 点击“确认导入”后，对话框 emit `confirm(selectedCandidates, commonTags)` → 宿主 `onSharedBatchImportConfirm` → `coordinator.confirm(selected, commonTags)`。实际写入的最终标签由 coordinator 的 `buildEffectiveTags`（trim/NFC + 可选 folderTags 合并 + 稳定去重）生成 request.commonTags，再经 `executeBatchImport` 的 `normalizeTags` 收敛。**未复制第二套 `executeBatchImport`；未绕过 coordinator.confirm；未把内部中间值写入真实数据库（saveData 在 T1 内一次提交/回滚）。**
- 最终确认页展示的“可导入/重复/跳过/冲突”数量来自只读 `preflightImportConflicts(selected, descriptor, getExistingItems)`（不写库）；分组数量/成员来自 `coordinator.state.draftConfirm`。

---

## 4. 最终确认前零写入证据

- 元数据/Tag 与最终确认步骤均为**只读导航**（localStep 切换），期间不调用 `executeBatchImport`、`mediaGroupCommitDraft`、`saveData` 或任何写库 IPC。
- `coordinator.confirm` 仅在最终确认页点击“确认导入”时由宿主接线触发；T2 门禁保持 ACCEPT-102 的 `result.succeeded > 0`，分组关闭或 T1 全失败/抛错时 `mediaGroupCommitDraft` 为 0 次。
- 对应测试：`进入最终确认页之前 saveData 与 mediaGroupCommitDraft 均为 0 次`、`取消/关闭：T1 与 T2 均为 0 次`。

---

## 5. T1/T2 结果摘要映射

| 摘要项 | 来源 | 展示 |
|---|---|---|
| 成功 / 重复 / 跳过 / 失败 | `BatchImportSummary.succeeded/duplicate/skipped/failed` | 真实计数（结果摘要网格） |
| 逐项失败原因 | `summary.items[].reason`（'duplicateInDB' 等内部码 / 'saveFailed:'/'createResourceFailed:' 标记） | 经 `localizedReason` 本地化；文件名仅显示脱敏 basename，不显示绝对路径/堆栈/DB SQL/token |
| T2 创建资源组数量 | `groupCommit.data.createdGroupIds.length` | 真实计数 |
| T2 创建 companion 数量 | `groupCommit.data.createdCompanionCount` | 真实计数 |
| T2 已存在资源引用数量 | `groupCommit.data.referencedExistingCount` | 真实计数 |
| T2 分组跳过成员 | `groupCommit.data.skippedMembers.length` | 真实计数 |
| T2 分组失败成员 | `groupCommit.data.failedMembers.length`（失败码列表） | 真实计数 + 脱敏失败码 |
| T2 整体失败/生命周期错误 | `groupCommit` 为 `{ok:false, code, message}` | 显示「资源已导入，但分组失败」+ 脱敏失败标题；不重复 T1；不做补偿性真实文件删除 |

---

## 6. 成功 / 全失败 / 抛错 / 部分成功 / T2 失败行为矩阵

| 场景 | 摘要标题 | T1 计数 | T2 | 关键行为 |
|---|---|---|---|---|
| T1 全部成功 | 导入完成 | 成功 N / 其余 0 | 按分组开关与 succeeded>0 门禁 | 真实计数；T2 成功则显示组/companion。 |
| T1 全失败摘要（succeeded=0/failed>0） | **导入失败**（不显示“导入成功”） | 失败 N | 0 次（succeeded>0 为 false） | 摘要明确“导入失败”。 |
| T1 真实抛异常（外层 catch） | 进入 `importing`（coordinator 既有相位） | —— | 0 次 | 走既有 ACCEPT-102 相位行为；不返回成功摘要。 |
| T1 部分成功 | 导入完成（含失败数） | 成功 + 失败 / 重复 | 若 succeeded>0 且分组开启则尝试 T2 | 分别展示成功与失败。 |
| T1 成功且 T2 成功 | 导入完成 | 成功 N | 成功 | 显示真实资源组数/companion/引用已有/分组跳过/失败。 |
| T1 成功但 T2 失败 | **「资源已导入，但分组失败」** | 成功 N 保留 | 失败（终态，不重试） | 保留 T1 成功；不重复执行 T1；不做补偿性真实文件删除；显示脱敏 T2 失败说明与“分组失败不会自动重试”。 |
| 分组关闭 | 导入完成 | 成功 N | 0 次 | 无论 T1 结果，T2 恒 0 次。 |

---

## 7. 新增测试及其真实生产入口

新增 `src/tests/round23-batch-import-metadata-confirm-summary.spec.ts`（15 例）：挂载真实 `BatchImportDialog`（读取 `useBatchImportCoordinator` 单例），mock electronAPI 驱动真实扫描入口与协调器，驱动 候选 → 元数据/Tag → 最终确认 → 导入 → 摘要 的完整流程；仅使用内存/mock，不访问真实 SaveData。

| 测试 | 真实生产入口 |
|---|---|
| 1. 元数据/Tag 步骤展示真实选中候选并可编辑标签 | BatchImportDialog localStep → BatchImportMetadataStep |
| 2. 公共标签保存链：标签被 normalizeTags 规范化写入资源，路径/token/StorageBinding 未被改 | coordinator.confirm → executeBatchImport → createResourceFromCandidate |
| 3. Unicode 名称与标签正确往返 | 标签编辑 + finalTags + coordinator.confirm |
| 4. 返回修改后用户编辑（标签）保持 | localStep 返回（metadata←→confirm） |
| 5. 进入最终确认页前 saveData 与 mediaGroupCommitDraft 均为 0 次 | coordinator.confirm 门禁 + localStep 只读导航 |
| 6. 取消/关闭：T1 与 T2 均为 0 次 | handleCancel → emit close（宿主 coordinator.close） |
| 7. 快速双击确认只执行一次 T1（T2 至多一次） | coordinator.confirm cfLocked/importing 守卫 |
| 8. T1 全失败：摘要显示“导入失败” | executeBatchImport saveData 拒绝 → 全失败摘要 |
| 9. T1 部分成功分别展示成功/重复，且不泄露绝对路径 | executeBatchImport duplicate 检测 |
| 10. T1 成功且 T2 成功：摘要显示真实资源组与 companion | mediaGroupCommitDraft 成功 → groupCommit.data |
| 11. 分组开启、T1 成功但 T2 失败：保留 T1 成功、显示“资源已导入，但分组失败”、不重复 T1 | mediaGroupCommitDraft 失败 → groupCommit {ok:false} |
| 12. 分组关闭：即使 T1 成功，T2 恒 0 次 | coordinator.confirm 分组门禁 |
| 13. duplicate/skipped/failed 原因不泄露绝对路径/堆栈/token | localizedReason + 脱敏 basename |
| 14. 摘要关闭后回到稳定状态、可重新开始新流程 | coordinator.close → idle → openForResourcePage |
| 16. 长名称、大量候选与安全路径显示（结构门禁 + SCSS） | BatchImportMetadataStep 渲染 + 共享/batch-import scss 结构断言 |

注：任务书第 9 节中“名称编辑”相关条目（2/3/4）因 §1 审计结论（名称编辑为缺口）改为验证**公共标签保存链**、**路径/token/StorageBinding 不被修改**与**Unicode 标签往返**；不会为无法保存的名称伪造输入框。既有 240 个 ACCEPT-102 定向测试全部保留（7 文件 / 240 passed），未删除或降低任何断言。

---

## 8. TypeScript / 定向 / 全量 / Build / Emoji / diff check / Electron 结果（真实命令输出）

| 验证项 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 新增定向（metadata-confirm-summary） | 15/15 passed |
| ACCEPT-102 定向（7 文件） | 240/240 passed |
| 批量导入相关定向（service/unicode/tag-resolver/fix1/dialog/metadata） | 6 files / 83/83 passed |
| `npm run test:run -- --silent=passed-only`（全量） | **288 files 通过 / 1 file 失败；5807 passed / 2 failed / 4 skipped（5813 tests）**。唯一失败为未修改的 `recommendation-performance.spec.ts` PERF-03（6191ms>6000ms）与 PERF-12（6353ms>6000ms）严格墙钟抖动，与本轮零相关；隔离复跑该文件 **14/14 passed**（历史 ACCEPT-091/092/100/101/102 同型机器负载抖动）。 |
| `npm run build` | exit 0，构建成功（6.64s） |
| `node scripts/check-ui-emoji.js` | exit 0，正式 UI 无 Emoji |
| `git diff --check` | exit 0 |
| 新增/修改 JavaScript `node --check` | **不适用**：本轮仅改 .vue/.ts/.scss/.json/.md，无新增或修改 .js |
| `npm run rebuild:electron` | exit 0（Rebuild Complete） |
| `npm run electron:smoke` | **PASS**：app-ready / db-ready / window-created / page-loaded；preload 注入 243 键；真实 SaveData 数据库后 SHA-256 `a332b1769f392c0c1e7d83454efc627053e3592fc4da7bcb05131df94ae90d2f` / 446464 / mtimeMs=1787474638413.3015 前后一致；临时数据根已清理；Electron 正常退出（exit 0） |
| `npm run rebuild:node` | exit 0（恢复 Node ABI），重跑 9 files / 268 passed |

声明：全量测试如实报告为 288 files / 5807 passed / 2 failed / 4 skipped，不写“全部通过”；唯一失败为既有推荐性能墙钟抖动，隔离复跑通过，已如实记录。新增代码零 `any`、`@ts-ignore`、`@ts-nocheck`、`unknown as X`；未改 tsconfig。

---

## 9. 数据库、Backups、pet-data、Git 与临时目录前后核对

| 项 | 值（前后一致） |
|---|---|
| HEAD | `08025fa5d74209dd0eda40c15ba3690a10965033` |
| origin.pushurl | DISABLED |
| push.default | nothing |
| 真实 `SaveData/database.db` SHA-256 | `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` |
| database.db 大小 | 446464 bytes |
| database.db UTC mtime | `2026-08-23T08:43:58.4133014Z` |
| 主 Backups | 670 files / 65863680 bytes |
| pet-data.json | 不存在 |
| 临时目录 | 无 grm-smoke-* / grm-cdp-* / grm-test-* 残留（本轮 electron:smoke 使用独立临时根且已清理）；仅既有 grm-abi-probe-* / grm-pet-visual-* / grm-prebuild-extract / grm-probe / grm-realdev-* / grm-round23-accept-* 保持原样（历史产物，非本轮新建） |
| `src/fun-ui` | 既有脏子模块（m）保留，未暂存、未修改 |
| 用户素材删除 | disguise/、disguise - 副本/ 与 README 图片删除保持原样（未触碰） |

未执行 reset/checkout/restore/clean/stash；未覆盖用户修改；未安装依赖（未 npm install/npm ci）；未 commit/push/publish/创建 PR/修改 remote。

---

## 10. 修改文件清单

**修改（白名单内）**
- `green-resources-manager/src/components/BatchImportDialog.vue`（localStep 子步骤 + 步骤编号 + 底部操作）
- `green-resources-manager/src/locales/{zh-CN,zh-TW,en,ja}/common.json`（新增 common.batchImport 步骤键）
- `green-resources-manager/src/styles/components/batch-import-overlay.scss`（新增公共标签编辑共享样式）
- `green-resources-manager/src/tests/batch-import-dialog.spec.ts`（适配新流程，保留核心断言）

**新增（白名单内）**
- `green-resources-manager/src/components/batch-import/BatchImportMetadataStep.vue`
- `green-resources-manager/src/components/batch-import/BatchImportConfirmStep.vue`
- `green-resources-manager/src/components/batch-import/BatchImportResultSummary.vue`
- `green-resources-manager/src/tests/round23-batch-import-metadata-confirm-summary.spec.ts`

**文档同步**
- `deepseek-tasks/CURRENT-STATE.md`（当前状态、下一任务、本轮实施日志）
- `deepseek-tasks/MASTER-PLAN.md`（23B-03 状态注记）
- `deepseek-tasks/results/23-batch-import-metadata-tag-confirmation-summary-report.md`（本文件）

**零改动**
- `src/App.vue`、`src/components/GenericResourceView.vue`、`src/composables/useBatchImportCoordinator.ts`、`src/services/BatchImportService.ts`、`src/types/batch-import.ts`、`electron/main.js`、主进程 source/DraftSession/媒体组事务、数据库/迁移/仓储、StorageBinding、首页/分类中心/搜索/收藏/资源页/右栏、推荐、主题资产/三套 D 视觉基准、桌宠冻结区、`src/fun-ui`、package.json/lockfile/tsconfig。

---

## 11. 明确未进入事项

- **未进入分类中心（23C）**、资源页重构（23D）、搜索与收藏（23E）、核心 UI 整体验收（23F）、第24阶段及以后。
- 未新增第二套 `executeBatchImport`、未复制路由、未建立第二个 coordinator 或 overlay。
- 未实现未批准的每候选复杂元数据编辑器、刮削、网络元数据、自动识别作者、封面下载。
- 未提供“查看已导入资源”（避免复制路由；任务书为“如提供才需走现有导航回调”，本轮选择不提供，仅“关闭”）。
- 未实现未经设计的自动重试写入；T2 失败终态不重跑 T1、不做补偿性真实文件删除。
- 不支持名称编辑（缺口，见 §1）；未伪造无法保存的输入框。
- 未在 A/B/D 三主题上做精修（本轮仅 D 基准结构 + 既有设计令牌）。

---

## 12. 安全与后续

- HEAD/push 防护、数据库三项指纹、Backups、pet-data、临时目录门禁与 `src/fun-ui` 脏状态全部符合基线。
- 未 commit、push、publish、创建 PR 或修改 remote；未 reset/checkout/restore/clean/stash；未安装依赖；未访问或修改真实 SaveData。
- 等待 Codex 独立验收；**本轮不自行宣称 Codex 验收通过**。
- 若验收通过，下一任务按 Codex 结论决定是否进入分类中心（23C）；Round 23B 继续冻结 `App.vue` 与 `GenericResourceView.vue` 架构。
