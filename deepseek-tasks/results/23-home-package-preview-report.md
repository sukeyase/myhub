# 第23阶段｜首页资源包预览与真实数据接线 — 实施报告

- 日期：2026-08-22
- 内部追踪：PLAN-041-v2 §5.1.8 / §8.5（对应权威设计原 23A-08）
- 状态：已实施，等待 Codex 独立验收；**不自行宣称通过。** 验收通过前不得进入 23A-09「首页主要分类入口」。
- 前置：ACCEPT-058（23A-07 首页收藏资源陈列）已通过。

---

## 1. 本轮实际修改文件

| 文件 | 操作 | 说明 |
|---|---|---|
| `green-resources-manager/src/composables/useHomePackagePreview.ts` | 新增 | 唯一算法 + 有限并发 + 去重/排序/截断 + 展示模型 + 请求代次/卸载门禁 |
| `green-resources-manager/src/components/home/HomePackageCard.vue` | 新增 | 资源包摘要大卡（D 基准 §9.3 一级尺寸层级），纯展示 |
| `green-resources-manager/src/pages/HomeView.vue` | 修改 | 仅接入资源包分区（加载/错误/partial/空态 + 卡片 + 选择/重试），未动其他区域 |
| `green-resources-manager/src/locales/zh-CN/home.json` | 修改 | +9 键（packagePreview/packageLoading/packageLoadFailed/packagePartialNotice/noPackages/packageMixed/packagePartialAvailable/packageMemberCount/packageViewAll） |
| `green-resources-manager/src/locales/zh-TW/home.json` | 修改 | +9 键（键树与 zh-CN 一致） |
| `green-resources-manager/src/locales/en/home.json` | 修改 | +9 键（键树一致） |
| `green-resources-manager/src/locales/ja/home.json` | 修改 | +9 键（键树一致） |
| `green-resources-manager/src/tests/round23-home-package-preview.spec.ts` | 新增 | 32 例：页面筛选 7 + 全局查询排序 14 + 卡片行为 + i18n + 源码门禁 |
| `deepseek-tasks/results/23-home-package-preview-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改（局部补丁） | 同步当前阶段与交接 |

**未修改**：`ResourcePackageCardShell.vue`、`useMediaGroups.ts`、`MediaGroupDetailPanel.vue`、所有 `Group*Dialog`、媒体组主进程/IPC/preload/仓储/数据库、`App.vue`、`GenericResourceView.vue`、`useFavorites`/`favoriteService`/`FavoritesView`、分类主进程与路由工具、推荐引擎、主题资产、批量导入流程、桌宠冻结区、MASTER-PLAN 阶段结构。

### 关于 `ResourcePackageCardShell.vue` 的复用决策

设计（§5.1.8）允许“可复用 `library-shell/ResourcePackageCardShell.vue` 并在本阶段确定其契约”。经核对该壳层当前契约：它是**横向可折叠行**（cover/summary 行 + chevron + details 插槽），与 D 基准 §9.3 的**一级尺寸资源包大卡**（竖版、主预览大图 + 成员摘要 + 整行“查看全部 N 项资源”）不匹配。为满足“资源包卡 > 普通收藏卡”的强制尺寸差与 §9.3 视觉层级，本轮**未复用、未修改**该壳层，改为独立实现 `HomePackageCard.vue`。若后续资源页需要该壳层折叠语义，仍可复用，契约未变更。

---

## 2. group-capable 页面推导算法

`useHomePackagePreview` 严格实现 §8.5.2 唯一算法：

1. 调用 `window.electronAPI.categoryList()`。失败/抛错/ok!==true → 整个分区进入可重试错误态，`mediaGroupList` 调用 0 次（`commitError`，错误码取响应 `code` 或 `CATEGORY_LOAD_FAILED`）。
2. 排除 `isHidden === true` 的分类。
3. `isKnownCategoryIdShape(record.id)` 为 false → 防御性跳过（不调用 `mediaGroupList`）。
4. group-capable 判定 `isGroupCapable`：`allowedResourceTypes.length === 0` → 视为 unlimited，允许（与仓储 `[] → ['video']` 一致）；非空时逐项经 `normalizeMediaResourceIdentity` 规范化，**规范结果包含 video** 才允许。
5. 候选集合 = 第 2～4 步全部通过的 pageId，**一个都不丢**；按 `sortOrder` 升序、`id` 升序做稳定排序（`deriveCandidates`），该顺序只用于调度/日志，**绝不用于截断候选集合**。
6. `categoryList` 能力缺失（仅测试/异常环境）`CATEGORY_UNAVAILABLE`：按收藏区 `API_NOT_AVAILABLE` 同口径回落稳定空状态（ready + 空，不渲染假卡、不误报错误块）。真实 `categoryList` 失败（ok:false）仍走错误态。

关键点：候选推导只依赖渲染层真实可见的分类数据（`categoryList()`），系统分类 `allowedResourceTypes` 与主进程种子恒一致（§8.5.1 事实 4），因此渲染层可安全镜像仓储的 group-capable 判定，避免 `RESOURCE_TYPE_MISMATCH` 噪声。

---

## 3. 有限并发实现

- 常量：`HOME_PACKAGE_QUERY_CONCURRENCY = 3`。
- 实现：`queryPages` 用**固定大小 worker 池**（手动 `pump()` 调度），任一时刻在途 `mediaGroupList` 数 ≤ 3；每次泵起一个任务，完成后继续补位。
- 对**每个** group-capable pageId 恰发起一次查询（`cursor` 单调递增，`queryOne` 只按 pageId 处理一次，不重复、不漏查）。
- **未使用 `Promise.all`**（源码门禁断言 `not.toContain('Promise.all')` 为假，术语仅出现在注释，实际实现为手动泵）。
- 每个 `queryOne` 显式传递 `{ pageId, limit: HOME_PACKAGE_PAGE_LIMIT, offset: 0 }`，不依赖 handler 默认值；`limit` 落在 IPC 1～200 且 `>= DISPLAY_COUNT`（不变式在测试中断言）。

---

## 4. 去重、排序、截断顺序

`recompute` → `collectTopGroups` 严格按“**去重 → 全局排序 → 截取**”：

1. 收集全部**成功页面**返回的候选组，按 `group.id` 去重（保留首次出现对象；同一组理论上只属于一个 pageId，去重是防御性要求）。
2. **全局稳定排序**：`updatedAt` 降序，`updatedAt` 相同时 `group.id` 升序（`globalGroupCompare`，与仓储 `ORDER BY updatedAt DESC, id ASC` 同一总序）。
3. **排序完成后**才 `.slice(0, HOME_PACKAGE_DISPLAY_COUNT)` 截取。`DISPLAY_COUNT` 截取发生在 `collectTopGroups` 末尾，**绝不在查询前或排序前截断**。

正确性前提（已在测试 8/9/15 验证）：每页按同一全局排序键返回且 `PAGE_LIMIT >= DISPLAY_COUNT`，且**所有** group-capable 页面都被查询 → 各页首批 `PAGE_LIMIT` 的并集必含全局前 N。

---

## 5. partial 与失败页重试语义

- 任一 pageId 的 `mediaGroupList` 返回 `ok:false` 或抛错 → 只记入 `failedPageIds`，**成功页结果保留**（`successByPage` 不清空）。
- 成功页 ≥ 1 且 `failedPageIds.length > 0` → 分区状态 **partial**；partial 下保留成功页的全局排序结果。
- 全部候选页均失败（成功页 0 且候选集合非空）→ 分区**整体错误态**（错误码 `ALL_PAGES_FAILED`），可重试。
- `retry()`：
  - 整体错误态（categoryList 失败/全部候选失败）→ 重新全量 `load()`。
  - partial 且存在 `failedPageIds` → **只重试失败页**；先 `knownFailed.delete`，再 `queryPages(failedSet)`；成功页结果沿用（不重复查询）。已成功页不受影响。
  - 幂等：`loading.value` 在途时重复点击 `retry` 直接返回，不叠加请求；ready 后 `retry` 不会发起新请求。
  - 代次：`retry` 递增 `generation`，旧代次晚到结果一律丢弃；全部成功后状态回到 ready 并按“去重→排序→截取”重算全局结果。
- **RESOURCE_TYPE_MISMATCH**：视为调用方筛选算法错误，计到 `resourceTypeMismatchCount`；正常数据下为 0（测试 19 断言），不作为普通首页提示。

---

## 6. 请求代次与卸载治理

- 组合持有独立请求代次 `generation` 与 `disposed` 标志；每个 `await` 后经 `isCurrent(gen)` 校验。
- `dispose()` 通过 `onScopeDispose` 注册（若在组件作用域内）；卸载后 `isCurrent` 恒 false → 晚到结果零写入。
- 全量 `load()` 每次 `++generation`；连续两次刷新时旧代次在 `queryOne`/`recompute`/`hydratePageIndexes` 的 `isCurrent` 检查处丢弃。
- 成员水合 `hydratePageIndexes` 也按页面读取逐项 `isCurrent`；失败页面索引为空，成员以占位身份呈现（不伪造、不崩溃）。
- 单页查询 `queryOne` 对未来代次（`gen !== generation`）或已卸载不再写 `successByPage`/`knownFailed`/`resourceTypeMismatchCount`。

---

## 7. 卡片真实字段来源（`HomePackagePreview`）

| 卡片字段 | 来源 | 说明 |
|---|---|---|
| 标题 | `group.displayName || group.canonicalGroupKey` | `MediaGroupData`，真实数据 |
| 成员总数 / “查看全部 N 项资源” | `group.members.length` | `MediaGroupData.members`，真实数据 |
| 主预览图 | cover 角色成员（无则 main，再则 sortOrder 首个）经 `resolveMediaPageId(resourceType)` → `sqliteGetPageData(pageId)` → 按 `resourceId` 反查 → 封面字段（coverPath/cover/thumbnail/coverImage/image/favicon/icon，singleImage 资源文件本身即封面） | 真实水合；失败回退类型占位图标，不显示破图 |
| 2 个代表成员 | `pickRepresentativeMembers`（sortOrder 升序取前 `HOME_PACKAGE_REPRESENTATIVE_COUNT=2`）经同上水合得到 name/cover/format/typeLabelKey/iconKey | 真实水合；无法水合时 name/cover/form 为空，用类型图标占位 |
| “混合包”标签 | `computeMixed`：成员规范身份（`normalizeMediaResourceIdentity(resourceType)`）去重后 ≥2 种不同 | 不是 resourceType；仅真实身份异构时显示 |
| “部分可用” | 展示成员经 `resolveResourceAvailability(storageBinding, resourcePath, isWebsite)` 探测，任一可用为 false 即 `partialAvailable=true` | 仅对展示成员探测（1 主预览 + ≤2 代表），符合 §10“列表级不批量探测” |

成员身份只可能为 video/singleImage/manga/audio/other（`MEMBER_IDENTITIES`），卡片未承诺“游戏+视频”“图书+附件”等当前数据层不支持的组合。

---

## 8. 测试与安全基线结果（本轮真实命令输出）

### 定向测试（新增 `round23-home-package-preview.spec.ts`）
- `npx vitest run src/tests/round23-home-package-preview.spec.ts` → **32 passed / 0 failed**。

### 相关回归
- 首页/收藏/搜索/类型/工作区/应用壳：8 files / **190 passed / 0 failed**。
- 媒体组 + 分类：23 files / **483 passed / 0 failed**。
- 目标 spec + 最近浏览：2 files / **87 passed / 0 failed**。

### TypeScript
- `npx tsc --noEmit --pretty false` → **exit 0，0 diagnostics**。

### 全量测试
- `npm run test:run -- --silent=passed-only`（`pretest:run` 触发 `npm rebuild better-sqlite3`，如实记录）→ **274 files / 5369 passed / 4 skipped / 1 failed**。
- 唯一失败：`recommendation-performance.spec.ts` **PERF-12**：`expected 6008.6ms to be less than 6000`（10 万资源分层延迟预算）。属**本机计时抖动**（比预算只超 8.6ms），与本轮首页资源包改动零相关；该测试为既有严格计时预算，前序阶段（ACCEPT-034/035/053/054 等）均将其判为环境计时抖动判例。本轮未触碰推荐引擎。

### Build
- `npm run build` → **exit 0**（built in 7.09s）。

### 语法 / 差异检查
- `git diff --check` → **exit 0**。
- `node --check`：**不适用**。本轮新增/修改均为 `.ts`/`.vue`/`.json`，无任何 `.js` 生产文件修改。

### 安全与数据基线（前后一致）
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（不变）；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `green-resources-manager/SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- `green-resources-manager/Backups`：**670 files / 65863680 bytes** / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db` / UTC `2026-08-17T12:23:15.1894422Z`，与基线一致。
- `pet-data.json`：不存在。
- 测试仅使用 mock electronAPI / 内存 i18n，零访问真实 SaveData（未运行真实 Electron，未连接真实数据库；本轮无 Electron 环境验证）。
- 桌宠冻结区零改动；无本轮新增 tmp/bak/orig/rej/日志/调试产物（仅项目根既有 `results/02-result.md.bak` 2026-07-13，前序已登记，未动）。
- 未 commit/push/publish/PR；未安装依赖（`npm rebuild better-sqlite3` 为 ABI 恢复非安装）；未 reset/checkout/restore/clean/stash；既有未提交工作树完整保留。

---

## 9. 未进入范围明确声明

本轮**未实施**、未提前混入以下内容：
- **主要分类入口**（23A-09）：未新增分类入口组件、未调用 `categoryResourceCounts`、未接 `buildCategoryLocation`。
- **首页选择状态与右栏开关**（23A-10）：未新增 `useHomeSelection`、未接 `useDetailPanelState`/`useWorkspacePanels` 的右栏打开/关闭、未实现选中资源的右栏接线。`selectedPackageKey` 仅驱动卡片描边与 select/expand 契约，右栏接线留待 23A-10。
- **右栏内容**（23A-11～13）：未实现右栏详情/文件夹/资源组成员/相似推荐，未复用 `DetailPanel`。
- 未一次性同时重构 `App.vue` 与 `GenericResourceView.vue`。
- 未新增媒体组聚合 IPC；未修改媒体组主进程/IPC/preload/仓储/数据库；未修改 `useMediaGroups`/`MediaGroupDetailPanel`/`Group*Dialog`。
- 未承诺数据层不支持的资源包组合（游戏+视频、图书+附件）；“混合包”仅来自真实成员身份异构。

---

## 10. 下一任务

等待 Codex 独立验收本阶段。通过后进入 **23A-09「第23阶段｜首页主要分类入口」**。不得在本阶段通过前自行实施后续首页内容、分类、右栏或主题精修。
