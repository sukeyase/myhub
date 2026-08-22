# 第 19 阶段 Round 1 实施报告

> **日期**: 2026-08-04
> **依据**: `19-design-report.md`（v11 最终版，已通过 Codex 设计验收）
> **范围**: 仅 Round 1（核心推荐 UI + 首页接入 + SaveManager FIFO）；**未实施 Round 2 / Round 3**。
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（保持），origin pushurl DISABLED（保持），push.default nothing（保持）。

---

## 1. 实际新增与修改文件

### 新增 14 个文件（全部位于 `green-resources-manager/` 项目内）

| # | 文件 | 说明 |
|---|------|------|
| 1 | `src/composables/useRecommendations.ts` | 推荐查询状态管理（operationId / BUSY 重试 / 四语言脱敏 / timer 清理 / **plain object snapshot 禁止 Proxy 泄漏**） |
| 2 | `src/components/recommendation/RecommendationSection.vue` | 推荐区（loading skeleton / empty / error+retry / disabled 完全隐藏 / hits 网格） |
| 3 | `src/components/recommendation/RecommendationCard.vue` | resource / folder / mediaGroup 三类专用只读卡片 |
| 4 | `src/components/recommendation/RecommendationReasons.vue` | 主/副理由渲染（reasons[0]/[1]，UI 不自行排序） |
| 5 | `src/locales/zh-CN/recommendation.json` | 21 键四语言同构（zh-CN） |
| 6 | `src/locales/zh-TW/recommendation.json` | 同上（zh-TW） |
| 7 | `src/locales/en/recommendation.json` | 同上（en） |
| 8 | `src/locales/ja/recommendation.json` | 同上（ja） |
| 9 | `src/tests/recommendation-ui/useRecommendations.spec.ts` | 40 用例（35 原有 + 5 IPC-CLONE） |
| 10 | `src/tests/recommendation-ui/RecommendationSection.spec.ts` | 6 用例 |
| 11 | `src/tests/recommendation-ui/RecommendationCard.spec.ts` | 10 用例（7 原有 + 3 CARD-KEY/COVER/SENSITIVE） |
| 12 | `src/tests/recommendation-ui/RecommendationReasons.spec.ts` | 30 用例 |
| 13 | `src/tests/recommendation-ui/home-recommendations-ui.spec.ts` | 6 用例 |
| 14 | `src/tests/settings-save-queue.spec.ts` | 11 用例 |
| **合计** | **14 新增文件** | **103 测试** |

### 修改 10 个文件

| # | 文件 | 改动 |
|---|------|------|
| 1 | `src/pages/HomeView.vue` | 推荐区由随机 shuffle 替换为 `RecommendationSection` + `useRecommendations`（context `{kind:'home'}`、limit 6）；移除 `generateRandomRecommendations` / `refreshRecommendations` 随机逻辑；mounted 触发 refresh；保留最近浏览区；`handleRecommendationSelect` 完成 Round 1 简单导航（resource → 类型页映射 / folder、mediaGroup → `hit.pageId`，不构造深链 query） |
| 2 | `src/utils/SaveManager.ts` | 新增 `enqueueSettingsSave`（入队深拷贝 + FIFO tail + IPC 前二次克隆 + 仅 ok 更新 committed cache）、`saveSettings` 改为兼容包装（Promise<boolean>）、`__resetSettingsSaveStateForTest`；新增 `settingsSaveTail` 字段 |
| 3–6 | `src/locales/{zh-CN,zh-TW,en,ja}/index.ts` | 注册 `recommendation` 命名空间（import + export） |
| 7–10 | `src/locales/{zh-CN,zh-TW,en,ja}/home.json` | 移除已被推荐引擎 UI 取代的旧随机推荐键（`recommended`/`refreshBatch`/`noRecommendations`）；保留最近浏览键 |

---

## 2. 各项行为完成情况

### 2.1 首页真实推荐替换（任务三第 1 条）✅
- `HomeView.vue` mounted 调用 `recommendations.refresh()` → `recommendQuery({ context: { kind: 'home' }, limit: 6 })`。
- 旧 `generateRandomRecommendations`（随机 shuffle）与 `home.refreshBatch` 文案已移除（测试断言验证）。

### 2.2 useRecommendations（任务三第 2 条）✅
- **operationId 在第一个 await 前生成**：`refreshInternal` 顶部 `const opId = crypto.randomUUID()` 先于 `loadSettings`。
- **settings 读取晚到丢弃 / recommendQuery 晚到丢弃**：每个 await 后检查 `state.operationId !== opId || disposed`。
- **context 变化、关闭、卸载均使旧操作失效**：watch(context) 触发 refresh（新 opId）；`disable()` 生成新 operationId 作废旧回调；`onBeforeUnmount` 置 `disposed = true` 并清 operationId。
- **DATABASE_BUSY 最多自动重试一次**：`busyRetryCount` 0→1 安排 3s timer；timer 触发后再次 BUSY 不再安排；手动 refresh / context 变化归零。
- **timer 所有结束路径清理**：`clearRetryTimer()` 在 refresh、disable、unmount、timer 触发后统一执行。
- **disabled 时清空 hits 并完全隐藏**：`disable()` 置 `disabled=true`、`hits=[]`；Section 层 `v-if="!disabled"` 完全隐藏。
- **所有公开错误使用四语言脱敏文案**：`mapErrorCodeToLocale`（六码 × 四语言，§15.4 精确文案），未知 code → DATABASE_ERROR；不显示 `result.message`、路径、SQL、binding（测试断言 error 文案不含原始 message 内容）。
- **不传 feedback 字段**：Round 1 查询参数仅 `{ context, limit }`，无 `excludeEntityKeys`/`tagPenalties`（注入留待 Round 3）。

### 2.3 三类专用只读卡片（任务三第 3 条）✅
- **resource**：封面（`resourcePayload.coverPath || cover || thumbnail` → file:// 转换）、标题、`resourceTypes.*` 类型标签（canonical identity → 复数键映射）、可用性（drive-offline 离线图标）、理由、命中标签（`displayTagsFromHit`，canonical→原始大小写，≤3）。
- **folder**：默认文件夹 SVG（按 `hit.pageId` 映射 TYPE_ICON_MAP 等价图标，不调用 `getFolderCoverUrl`，不泄露路径）、标题、`search.kinds.folder` 标签、子项计数、`folderCollapse` 理由、`matchedMemberSummary` 摘要入口。
- **mediaGroup**：16:9 placeholder、标题（`name || groupId`）、去重 role chips（≤4）、`groupMembers` 理由。

### 2.4 禁止伪装 / 禁止复用 MediaCard（任务三第 4 条）✅
- RecommendationCard 是独立只读组件，纯数据 props，不构造资源类实例、不依赖 `item.constructor.getCardDisplayConfig()`。

### 2.5 理由 / 离线 / 摘要入口 Round 1 基础渲染（任务三第 5 条）✅
- 理由：`RecommendationReasons` 渲染 reasons[0] 主理由 + reasons[1] 副理由（hover title）。
- 离线：drive-offline 卡片渲染离线图标 + 灰色遮罩 + `recommendation.driveOffline` title。
- 文件夹摘要入口：卡片显示 `matchedMemberSummary` 文本（展开组件 `RecommendationFolderSummary` 属 Round 2，未实现）。

### 2.6 feedbackEnabled 恒为 false（任务三第 6 条）✅
- Round 1 首页不传 `feedbackEnabled`（默认 false）；测试断言无"不感兴趣"/"减少 Tag"按钮；不实现 localStorage 反馈；不传 `excludeEntityKeys`/`tagPenalties`。

### 2.7 点击导航（任务三第 7 条）✅
- Round 1 仅完成简单页面导航（resource → `RESOURCE_VIEW_MAP[resourceType] ?? pageId`；folder/mediaGroup → `pageId`），不构造深链 query、不调用统一深链 consumer（测试断言 `query.resourceId/folderId/groupId/view/action` 均 undefined）。

### 2.8 四语言同构注册（任务三第 8 条）✅
- 四语言 `recommendation.json` 键树完全一致（21 键，含 `reasons.*` × 6、`folderSummary.*` × 2），经四个生产 locale `index.ts` 注册；测试从生产 i18n 实例（`i18n.global.getLocaleMessage`）遍历验证，禁止直接读 JSON。

### 2.9 禁止显示敏感字段（任务三第 9 条）✅
- 卡片不渲染 `entityKey` / `score` / `storageBinding` / `resolvedPath`（测试断言文本不包含）。

### 2.10 禁止写回（任务三第 10 条）✅
- Round 1 无任何资源模型 / 数据库写入；全部 IPC 为只读 `recommendQuery`（测试 mock）。

### 2.11 IPC Proxy 泄漏修复（验收修复一）✅
- **问题**：`refreshInternal` 将 `state.context`（reactive Proxy）直接传入 `recommendQuery`，Electron IPC structured clone 无法克隆 Proxy → DataCloneError。
- **修复**：在第一个 await 前通过 `JSON.parse(JSON.stringify())` 捕获不可变 plain object `contextSnapshot`；`state.context` 仅用于 UI；IPC 调用传入 `contextSnapshot` 和独立 `limitCaptured` primitive。
- **构造异常兜底**：snapshot JSON 序列化失败时直接进入 DATABASE_ERROR（脱敏文案），不调用 recommendQuery、不遗留 loading。
- **新增测试**：IPC-CLONE-01~05（5 用例）。

### 2.12 SaveManager FIFO（任务四，§13.1 严格实现）✅
1. 所有 `saveSettings` 调用自动进入同一 FIFO（兼容包装 → `enqueueSettingsSave`）。
2. 入队时 `JSON.parse(JSON.stringify(settings))` 深拷贝独立 snapshot（FIFO-01）。
3. B 不得越过 A：A 的 IPC 完成前 B 不调用 `sqliteSaveSettings`（FIFO-02）。
4. A 失败不阻塞 B：tail 吞掉链错误（FIFO-03/07）。
5. 每个调用返回自己的 `Promise<boolean>`（FIFO-04）。
6. 只有对应 IPC 返回 ok 后才更新 committed settingsCache（FIFO-05）。
7. 失败 snapshot 不污染 `loadSettings` 返回值（FIFO-06）。
8. 入队克隆失败：resolve false、不 reject、不调用 IPC、不修改 cache、不破坏 tail（FIFO-08）。
9. IPC 前二次克隆失败：当前 task 返回 false，其余同 8（FIFO-09）。
10. `settingsSaveTail` 吸收链错误，后续任务继续。
11. `__resetSettingsSaveStateForTest` 仅测试使用（beforeEach/afterEach 重置 singleton 队列、cache、mock）。
12. 每个测试先 await 自己的任务结束再重置（epoch 防护：全部用例 await 各自 Promise）。

### 2.13 RecommendationCard key 与 coverFailed 泄漏修复（验收修复二）✅
- **问题**：RecommendationSection 使用 `${hit.kind}-${idx}` 作为卡片 key，导致同位置同 kind 不同 entity 时 Vue 复用组件实例，旧 `coverFailed` 状态泄漏到新实体。
- **修复**：Section 层卡片 key 改为 `hit.entityKey`（entity-unique，确保实体变化时重建组件实例）；RecommendationCard 新增 `watch: { hit() { this.coverFailed = false } }` 显式重置封面错误。
- **entityKey 仅作 Vue 内部 key**：不出现在 DOM 文本或属性中（CARD-SENSITIVE-01 验证）。
- **新增测试**：CARD-KEY-01 / CARD-COVER-01 / CARD-SENSITIVE-01（3 用例）。

### 2.14 推荐回归验证命令修正（验收修复三）✅
- **问题**：原报告使用 `npx vitest run src/tests/recommendation-*.spec.ts`，Windows/Vitest 下不展开通配符（退出码 1）。本报告已更新为显式 11 文件列表。
- **结果**：11 文件 / 261 测试 / 0 失败，包含全部第 18 阶段性能用例 PERF-01~14。

---

## 3. 验证结果

### 3.1 Round 1 定向测试（命令 1）
```
npx vitest run src/tests/recommendation-ui/useRecommendations.spec.ts \
  src/tests/recommendation-ui/RecommendationSection.spec.ts \
  src/tests/recommendation-ui/RecommendationCard.spec.ts \
  src/tests/recommendation-ui/RecommendationReasons.spec.ts \
  src/tests/recommendation-ui/home-recommendations-ui.spec.ts \
  src/tests/settings-save-queue.spec.ts
```
**结果**: 6 文件 / **103 测试 / passed 103 / failed 0 / skipped 0** / 退出码 0

各文件分布：

| 文件 | 测试数 | 覆盖 |
|------|--------|------|
| useRecommendations.spec.ts | 40 | operationId 旧结果忽略(2)、BUSY 重试(3)、settings 晚到(1)、context 慢快(1)、disable 在途(2)、unmount 在途(2)、错误码脱敏 6×4(24)、**IPC-CLONE-01~05(5)** |
| RecommendationSection.spec.ts | 6 | loading / empty / error+retry / disabled 隐藏 / hits+select / 刷新中显示列表 |
| RecommendationCard.spec.ts | 10 | 三类卡片渲染(3+1)、敏感字段禁止(1)、offline(2)、**CARD-KEY-01 / CARD-COVER-01 / CARD-SENSITIVE-01(3)** |
| RecommendationReasons.spec.ts | 30 | 六理由×四语言(24)、主/副顺序(2)、四语言 key 全量(2)、反馈按钮不渲染(2) |
| home-recommendations-ui.spec.ts | 6 | 真实推荐接入(3)、点击导航(3) |
| settings-save-queue.spec.ts | 11 | FIFO-01~09(9)、既有调用方入队+singleton 重置(2) |

### 3.2 第 18 阶段推荐回归（命令 2）
```
npx vitest run src/tests/recommendation-availability-entity-types.spec.ts \
  src/tests/recommendation-concurrency-and-snapshot.spec.ts \
  src/tests/recommendation-diversity-bucket.spec.ts \
  src/tests/recommendation-folder-collapse.spec.ts \
  src/tests/recommendation-ipc.spec.ts \
  src/tests/recommendation-media-group.spec.ts \
  src/tests/recommendation-performance.spec.ts \
  src/tests/recommendation-preload-contract.spec.ts \
  src/tests/recommendation-public-contract.spec.ts \
  src/tests/recommendation-scoring.spec.ts \
  src/tests/recommendation-settings-toggle.spec.ts
```
**注意**: Windows/Vitest 下 `npx vitest run src/tests/recommendation-*.spec.ts` 不会展开通配符（退出码 1，No test files found）。必须使用上述显式 11 文件列表。

**结果**: 11 文件 / 261 测试 / passed 261 / failed 0 / skipped 0（含性能 PERF-01~14 全部通过）

### 3.3 全量测试（命令 3）
```
npm run test:run
```
（触发 package.json 既有 `pretest:run` → `npm rebuild better-sqlite3` 钩子，未修改任何 package 文件）
**结果**: 140 文件 / **2848 passed** / **1 skipped**（既有测试，非本轮）/ 0 failed / 退出码 0

### 3.4 构建（命令 4）
```
npm run build
```
**结果**: `✓ built in 5.54s`（vite build 成功）

### 3.5 TypeScript（命令 5）
```
npx tsc --noEmit --pretty false
```
**结果**: 35 条错误 / 22 个唯一文件，**全部为历史错误**；**Round 1 新增/修改文件零错误**。

完整诊断（35 条，文件级）：`src/composables/audio/*`（4 文件）、`src/composables/game/*`（useGameDragAndDrop / useGameFilter / useGamePlayTime / useGameRunning）、`src/composables/image/*`（3 文件）、`src/composables/novel/*`（2 文件）、`src/composables/video/*`（5 文件）、`src/composables/useResourceDragDrop.ts`、`src/composables/useResourceFilter.ts`、`src/composables/createResourcePage.ts`、`src/utils/NotificationService.ts`。

**历史错误证明**（非笼统声明）：上述报错文件均为本轮未修改文件；其中被 git 标记为 M 的文件（useAudioPlayback.ts / useGameManagement.ts / useImageAlbum.ts / useResourceFilter.ts / useVideoManagement.ts / useVideoPlayback.ts 等）在**实施前只读快照** `deepseek-tasks/results/19-pre-round1-diffs/pre-round1-full.diff`（61 个文件，13,092 行，保存于实施开始前）中已包含相同修改；其余报错文件（`types/audio|image|novel|video` 缺失等）在本轮 diff 中完全不存在。`git diff` 范围核对：Round 1 涉及的 24 个文件中无任何 tsc 错误。

### 3.6 语法与差异（命令 6）
```
git diff --check   → 退出码 0（无空白错误；仅有 Git 的 LF→CRLF 提示性警告）
git rev-parse HEAD → 4643cb00e9717c13cdae53de51c5aa62c31c86a2（与实施前一致）
git config --get remote.origin.pushurl → DISABLED（与实施前一致）
git config --get push.default → nothing（与实施前一致）
```

---

## 4. 测试隔离证据

- **全部 IPC 使用 mock**：`window.electronAPI` 仅赋值 `recommendQuery` / `sqliteSaveSettings` / `sqliteGetSettings` / `sqliteGetPageData` 的 `vi.fn()`；`saveManager.loadSettings` 以 `vi.spyOn` mock；未打开任何真实数据库。
- 组件测试仅挂载组件 + 生产 i18n 实例（`src/locales` 注册入口），零数据库/零 IPC 调用。
- 全量测试包含第 18 阶段既有 `:memory:` SQLite / 临时目录测试（`helpers/temp-dir`、`temp-db`），全部通过。
- 测试期间未运行任何会访问 `SaveData/` 的代码路径（npm test 钩子仅为 `npm rebuild better-sqlite3`，不触碰数据文件）。
- 未发现测试访问真实 SaveData 的情况，未修改任何真实数据。

## 5. 真实数据库核对（只读）

| 指标 | 实施前 | 实施后 | 一致 |
|------|--------|--------|------|
| SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 同左 | ✅ |
| size | 200704 | 200704 | ✅ |
| LastWriteTimeUtc | 2026-07-27 09:25:41 | 2026-07-27 09:25:41 | ✅ |

## 6. Git 状态核对

| 指标 | 实施前 | 实施后 | 一致 |
|------|--------|--------|------|
| HEAD | 4643cb00e9717c13cdae53de51c5aa62c31c86a2 | 同左 | ✅ |
| origin pushurl | DISABLED | DISABLED | ✅ |
| push.default | nothing | nothing | ✅ |

## 7. 未完成项

- 无 Round 1 范围未完成项（24 项行为全部完成，测试矩阵 Round 1 全覆盖）。
- 说明：`package.json` / `package-lock.json` / `vite.config.js` 在 git 中显示为已修改，但经实施前快照证实为**用户既有未提交修改**，本轮未触碰（任务禁止项未违反）。

## 8. 声明

- **未实施 Round 2 / Round 3**：未新增或修改 `GenericResourceView.vue`、`SettingsView.vue`、`GeneralSettings.vue`、`recommendationDeepLink.ts`、`useFolderHydration.ts`、`RecommendationFolderSummary.vue`、`recommendationFeedbackService.ts`、`recommendationFeedback.ts`、`electron/services/recommendation-service.js`、`electron/ipc/recommendation-handlers.js`、`src/types/recommendation.ts`、`recommendation-scoring.spec.ts`、`CategoryResourceView.vue` 及任何 Round 2/3 行为（深链 consumer、设置开关状态机、localStorage 反馈、后端输入扩展均未实现）。
- **未安装、删除或更新任何依赖**；`npm run test:run` 触发的 `pretest:run`（`npm rebuild better-sqlite3`）为 package.json 既有脚本，仅重建 native 模块，不修改 package 文件。
- **未修改 `package.json` / `package-lock.json` / `vite.config.js`**（其 M 状态为实施前用户既有修改，快照可证）。
- **未执行任何 Git 写操作**（无 commit / push / reset / checkout / restore / stash / clean / rebase / 分支操作）。
- **未访问或修改真实 SaveData / database.db**（仅只读 SHA-256 / size / LastWriteTimeUtc 核对，实施前后一致）。
- 本轮未修改文件均保持用户既有未提交修改原样。

---

**下一动作**: 等待 Codex 实际验收；验收通过前不自行开始 Round 2。
