# 第23阶段｜首页资源包可用性边界与格式派生修复 — 实施报告

- 日期：2026-08-22
- 内部追踪：关闭 ACCEPT-059（23A-08 首页资源包预览与真实数据接线 不通过）的三个阻断
- 状态：已实施，等待 Codex 独立验收；**不自行宣称通过。** 验收通过前不得进入 23A-09「首页主要分类入口」。
- 前置：ACCEPT-059 判定 23A-08 不通过（P1-1 可用性阶段越界 / P1-2 类型逃逸 / P2-1 格式派生错误）。

---

## 1. 实际修改文件

| 文件 | 操作 | 说明 |
|---|---|---|
| `green-resources-manager/src/composables/useHomePackagePreview.ts` | 修改 | 删除越界可用性探测链（resolveResourceAvailability / StorageBinding / readStorageBinding / probeAvailability / HomePackageMember.available / HomePackagePreview.partialAvailable）；修复 `deriveFormatLabel` 的 Windows 双分隔符与转义点号 |
| `green-resources-manager/src/components/home/HomePackageCard.vue` | 修改 | 删除“部分可用”标签与对应渲染/CSS（不再消费 `partialAvailable` / `packagePartialAvailable`） |
| `green-resources-manager/src/locales/zh-CN/home.json` | 修改 | 删除仅服务于成员离线标签的 `packagePartialAvailable` 键 |
| `green-resources-manager/src/locales/zh-TW/home.json` | 修改 | 同上（键树一致） |
| `green-resources-manager/src/locales/en/home.json` | 修改 | 同上（键树一致） |
| `green-resources-manager/src/locales/ja/home.json` | 修改 | 同上（键树一致） |
| `green-resources-manager/src/tests/round23-home-package-preview.spec.ts` | 修改 | 精确替换基于错误 availability 模型的测试；新增可用性边界 3 例 + 格式派生 5 例；扩展源码门禁（无 StorageBinding/可用性依赖/六类类型逃逸）；32 → 40 例 |
| `deepseek-tasks/results/23-core-home-information-architecture-design-v2.md` | 修改（局部补丁） | 修订 §5.1.8 行为验收与定向测试的可用性冲突文字（阶段数量/顺序/MASTER-PLAN 不变） |
| `deepseek-tasks/results/23-home-package-availability-boundary-format-fix-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改（局部补丁） | 同步当前阶段与交接 |

**未修改**：`HomeView.vue`（本轮零改动——移除的模型字段 `partialAvailable` 未在 HomeView 被引用，无需机械同步）、`ResourcePackageCardShell.vue`、`useMediaGroups.ts`、`MediaGroupDetailPanel.vue`、`Group*Dialog`、媒体组主进程/IPC/preload/仓储/数据库、`App.vue`、`GenericResourceView.vue`、`favoriteService`/`useFavorites`、`ResourceAvailabilityService.ts`、StorageBinding 主进程与 IPC、主题资产、批量导入流程、桌宠冻结区。

---

## 2. 阻断一：移除越界可用性探测

### 删除的可用性探测代码

从 `useHomePackagePreview` 删除：

- `import { resolveResourceAvailability } from '../services/ResourceAvailabilityService'`
- `import type { StorageBinding } from '../types/storageBinding'`
- `readStorageBinding(row)`（从 unknown 断言 StorageBinding 的读取函数）
- `probeAvailability(row, resourceType)`（调用 `resolveResourceAvailability` 的探测函数）
- `HomePackageMember.available: boolean | null` 字段
- `HomePackagePreview.partialAvailable: boolean` 字段
- `buildGroupPreview` 内对主预览/代表成员的 `probeAvailability` 调用与 `partialAvailable` 计算
- `buildMemberFromRow` 的 `available` 参数与返回字段

同时：

- `HomePackageCard` 删除“部分可用”标签（`v-if` + `role="status"` span）与 `.home-package-card__partial` CSS，及文档注释中的 `partialAvailable` 描述；改注“本阶段不显示部分可用标签”。
- 四语言删除 `packagePartialAvailable` 键（仅服务于该标签）。

### 为什么本阶段不显示“部分可用”

- `§10`（首页数据来源表）明确：离线硬盘状态**列表级不批量探测**，`resolveResourceAvailability` 只对**选中资源与用户显式触发项**探测；`§5.1.14`（23A-14「首页资源可用性与缺盘状态呈现」）为统一可用性/缺盘独立的后续阶段。
- 旧实现仅在首页首轮加载时探测**主预览 + 前 2 个代表成员**，第 3 个及更后成员离线时 `partialAvailable` 仍为 false——“资源包部分可用”结论既越界又不可靠。
- 本阶段改为：只展示真实成员摘要（标题/成员数/主预览/代表成员），**不探测、不构造“部分可用/全部可用”结论**。未探测数据不得解释成任何结论。
- 真实缺盘/离线/部分可用表达由后续 23A-14（`HomeAvailabilityBadge.vue`）统一完成。

> 注意：本阶段**保留**的 `status='partial'` 与 `packagePartialNotice` 是“**部分页面查询失败**”语义（`mediaGroupList` 部分 pageId 失败），与“成员离线/部分可用”是两回事，二者不得混淆、未删除。

---

## 3. 阻断二：类型逃逸消除

`P1-2` 指出 `raw as StorageBinding` 把 `BaseResources.extractPrimitiveValue` 返回的 unknown 直接断言为业务类型。

按阻断一删除整条探测链后：

- `readStorageBinding` 整体删除 → `raw as StorageBinding` 不再存在。
- `StorageBinding` import 删除 → 不再出现该业务类型断言。
- 未使用替代性双重断言（`as any` / `unknown as StorageBinding` / `as unknown as StorageBinding`）、`@ts-ignore`、`@ts-nocheck`、虚假类型保护或新建不符合真实结构的 interface。

源码门禁（新增，见报告 §6）断言 `useHomePackagePreview` 源码中不存在：`StorageBinding`、`resolveResourceAvailability`、`resolveResourcePath`、`ResourceAvailabilityService`、`as StorageBinding`、以及任意形式的 `any`/`as any`/`unknown as`/`@ts-ignore`/`@ts-nocheck`。

---

## 4. 阻断三：格式派生修复

### 修复前（错误行为）

`useHomePackagePreview` 原 `deriveFormatLabel`：

```
const lastSegment = resourcePath.split(/[/]/).pop() ?? ''
const match = /.([A-Za-z0-9]+)$/.exec(lastSegment)
return match ? match[1].toUpperCase() : ''
```

- `split(/[/]/)` 只按 `/` 分割，未覆盖 Windows 反斜杠 `\`。
- `/.([A-Za-z0-9]+)$/` 的点**未转义**，把任意末尾字母数字串当作扩展名。

实测输入 `C:\\media\\README`（Windows 路径、无扩展名）→ 错误派生为 `README`。

### 修复后（正确行为）

复用 `HomeFavoriteGrid.vue:176-182` 已验证口径：

```
const lastSegment = resourcePath.split(/[\\/]/).pop() ?? ''
const match = /\.([A-Za-z0-9]+)$/.exec(lastSegment)
return match ? match[1].toUpperCase() : ''
```

- `split(/[\\/]/)` 同时按 `/` 与 `\\` 分割，正确取末段。
- `\\.` 转义点号，扩展名前必须是真实点号。
- 扩展名转大写；无扩展名/尾随点/无路径返回空串，不伪造格式。

| 输入（字符串字面值） | 修复前 | 修复后 |
|---|---|---|
| `C:\\media\\movie.mp4` | MP4 | **MP4** |
| `C:\\media\\README` | README（错误） | **空串** |
| `C:\\media\\file.` | 空 | **空串** |
| `/mnt/media/book.epub` | EPUB | **EPUB** |
| 无 resourcePath | 空 | **空串** |

卡片 `memberMeta` 在格式为空时只显示“类型”，不出现“类型 · README”一类伪格式。

---

## 5. 为何查询失败 partial 状态仍保留

- 查询失败 `partial` 是 `mediaGroupList` **页面查询失败**的幂等/部分结果语义，由 §8.5.2 步骤 10～11 与 §8.5.3 B 组测试（部分失败保留成功页、只重试失败页、重试幂等、旧代次丢弃）约束。
- 删除的是**成员可用性**相关的 `partialAvailable`（仅展示成员探测结论），与查询失败 `status='partial'`（页面是否查询成功）是不同维度，二者互不替代。
- 因此 `packagePartialNotice`（“部分资源包加载失败，结果可能不完整”）保留，且继续在 HomeView 的 partial 分支渲染（HomeView 本轮零改动）。
- 新增测试（报告 §6 例 3）断言：`mediaGroupList` 部分失败仍进入 `status='partial'`，且 `packagePartialNotice` 键在四语言中保留且非空；`packagePartialAvailable` 键不存在。

---

## 6. 新增测试（`round23-home-package-preview.spec.ts`，32 → 40 例）

### 可用性边界（P1-1）
1. 首页资源包 load 后 `resolveResourcePath` 调用 0 次。
2. 两张卡、多成员时 `resolveResourcePath` 仍为 0 次。
3. 部分查询失败的 `partial` 状态保留；`packagePartialNotice` 为“查询失败”语义且保留、`packagePartialAvailable` 不存在。
4. 未展示成员/任何成员离线都不能产生“部分可用”标签；`HomePackagePreview` 不再携带 `partialAvailable`；卡片不渲染 `.home-package-card__partial`。

### 格式派生（P2-1，真实 composable 路径）
5. Windows 有扩展名 `C:\\media\\movie.mp4` → `MP4`。
6. Windows 无扩展名 `C:\\media\\README` → 空串。
7. 尾随点 `C:\\media\\file.` → 空串。
8. Unix `/mnt/media/book.epub` → `EPUB`。
9. 无 `resourcePath` → 空串。

### 源码门禁（P1-2 / 阻断二 + 阻断三）
- `useHomePackagePreview` 中不存在 `StorageBinding` / `resolveResourceAvailability` / `resolveResourcePath` / `ResourceAvailabilityService` / `as StorageBinding`。
- 无六类类型逃逸：`any[]`、`: any`、`as any`、`unknown as`、`@ts-ignore`、`@ts-nocheck`。
- `HomePackageCard` 不存在 `partialAvailable` / `resolveResourcePath` / `resolveResourceAvailability` / `StorageBinding`。
- 原 32 例中与查询、并发、全局排序、第 4 页结果、去重、partial 查询失败、失败页重试、请求代次/卸载门禁、点击不播放/不启动/不打开成员、四语言键树、无假资源包、无新增 IPC、无 Emoji 相关的测试**全部保留、未删除、未弱化**（等价断言仅按移除的 availability 模型做精确替换）。

---

## 7. 全量验证与安全基线（本轮真实命令输出）

### 定向 / 回归
- `npx tsc --noEmit --pretty false` → **exit 0，0 diagnostics**。
- `npx vitest run src/tests/round23-home-package-preview.spec.ts --silent=passed-only` → **40 passed / 0 failed**。
- 首页 + 收藏 + 搜索 + 类型 + 工作区 + 壳层 + 媒体组 + 分类回归：30 files / **738 passed / 0 failed**。

### 全量
- `npm run test:run -- --silent=passed-only`（`pretest:run` 触发 `npm rebuild better-sqlite3`，如实记录）→ **274 files / 5377 passed / 4 skipped / 1 failed**。
- 唯一失败：`recommendation-performance.spec.ts` **PERF-12**（10 万资源 < 6000ms 预算，实测 6033.6ms，超 33ms）。属**本机计时抖动**（前一轮隔离复跑 14/14 passed；本轮再次隔离复跑**仍 14/14 passed**，PERF-12 实测约 5290ms）。与本轮首页资源包改动零相关，未触碰推荐引擎。

### Build / 语法 / 差异
- `npm run build` → **exit 0**（built in 6.26s）。
- `git diff --check` → **exit 0**。
- `node --check`：**不适用**。本轮仅修改 `.ts`/`.vue`/`.json` 与文档，无任何 `.js` 生产文件修改。

### 安全与数据基线（前后一致）
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（不变）；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `green-resources-manager/SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`，与基线一致。
- `green-resources-manager/Backups`：**670 files / 65863680 bytes** / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db` / UTC `2026-08-17T12:23:15.1894422Z`，与基线一致。
- `pet-data.json`：不存在。
- 测试仅 mock electronAPI / 内存 i18n，零访问真实 SaveData；未运行真实 Electron（本轮无 Electron 环境验证）。
- 桌宠冻结区零改动；无本轮新增 tmp/bak/orig/rej/日志/调试产物（仅项目根既有 `results/02-result.md.bak` 2026-07-13，前序已登记）。
- 未 commit/push/publish/PR；未安装依赖（`npm rebuild better-sqlite3` 为 ABI 恢复非安装）；未 reset/checkout/restore/clean/stash；既有未提交工作树完整保留。

---

## 8. 未进入范围明确声明

本轮**未实施**、未提前混入：
- **首页主要分类入口**（23A-09）。
- **首页选择状态与右栏开关**（23A-10）与**右栏内容**（23A-11～13）。
- **完整可用性/缺盘阶段**（23A-14）：未新增 `HomeAvailabilityBadge`、未对选中/明确触发项探测、未把 `resolveResourceAvailability` 移入其它生命周期/watcher/hover/卡片内部。
- 未一次性同时重构 `App.vue` 与 `GenericResourceView.vue`；未新增媒体组聚合 IPC；未修改媒体组主进程/IPC/preload/仓储/数据库、`useMediaGroups`、`MediaGroupDetailPanel`、`Group*Dialog`、`ResourceAvailabilityService`、StorageBinding 主进程与 IPC、`favoriteService`/`useFavorites`、主题资产、批量导入流程、桌宠、MASTER-PLAN 阶段结构。
- 未把未探测或仅探测展示成员的数据解释成“全部可用”或“部分可用”。

---

## 9. 设计文档修订

在 `23-core-home-information-architecture-design-v2.md` `§5.1.8` 做最小局部补丁（未重写整份报告）：
- 行为验收：把“成员部分离线时显示部分可用状态"改为"本阶段只展示真实成员摘要，不主动探测列表成员可用性（§10 / §5.1.14），不得根据未探测或仅部分探测的数据显示部分可用；成员离线/缺盘/部分可用由后续 23A-14 统一完成"。
- 定向测试：追加"本阶段定向测试不构造成员离线/部分可用标签（只验证不显示部分可用标签与 resolveResourcePath 调用 0 次）"。
- 阶段数量、顺序、前置依赖与 MASTER-PLAN 皆未改变。

---

## 10. 下一任务

等待 Codex 独立验收本修复。通过后进入 **23A-09「第23阶段｜首页主要分类入口」**。不得在本阶段通过前自行实施后续首页内容、分类、右栏、完整可用性/缺盘阶段或主题精修。
