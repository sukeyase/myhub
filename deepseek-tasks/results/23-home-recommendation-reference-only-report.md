# 第23阶段｜首页推荐 reference-only 身份兼容与注释收口（ACCEPT-070 返工）实施报告

- 日期：2026-08-23
- 状态：**已实施，等待 Codex 独立验收，不自行宣称通过。**
- 返工依据：`results/23-home-selection-identity-normalization-codex-acceptance.md`（ACCEPT-070，不通过）。
- 数据库基线：方案 A。当前真实基线三项指纹（与 ACCEPT-067 一致）：
  - SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A`
  - 大小 `446464 bytes`
  - UTC mtime `2026-08-22T06:49:23.0632836Z`

## 1. 实际修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/pages/HomeView.vue` | 修改 | `recommendationHitReference` 修正 fallback 判定（顶层 pageId 不计入 fallback）；`handleRecommendationSelect` 注释收口 |
| `src/tests/round23-home-selection.spec.ts` | 修改 | 新增 reference-only / 完整 fallback / 部分 fallback / 空白处理 / 无 reference 的入口测试（51 例） |
| `src/tests/recommendation-ui/home-recommendations-ui.spec.ts` | 修改 | 过时 describe 标题收口为“进入统一选择链并打开右栏引导态（不再旧导航）” |
| `deepseek-tasks/results/23-home-recommendation-reference-only-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 仅增量追加返工条目 |

> 本轮未修改 `src/composables/useHomeSelection.ts`（与任务范围一致）。

## 2. fallback-presence 的最终判定规则

- **顶层 `pageId` 是所有 kind 共用的必填上下文字段，不代表顶层资源 fallback 已存在。**
- fallback 开始提供 = 顶层 `resourceType` / `resourceId` **任一非空**（`nonEmptyIdentity`，空白按缺失）。
- 顶层 `resourceType` + `resourceId` **都非空**，才视为提供了“完整 fallback”。
- 顶层 `resourceType` / `resourceId` 只有一个非空，属“不完整 fallback”，fail-closed（不静默退回 reference）。
- `reference` 任一项非空且经权威 `createResourceReference` 规范化成功，才视为“合法 reference”。

## 3. reference-only / 完整 fallback / 部分 fallback 行为矩阵

| 场景 | 判定 | 结果 |
|---|---|---|
| reference 合法 + 顶层 resourceType/resourceId 均缺失（reference-only） | 校验共享顶层 pageId 与 reference.pageId 一致 | 允许，建立 reference 身份 |
| reference-only + 顶层 pageId 与 reference.pageId 不一致 | — | fail-closed（**必须拒绝**） |
| reference 合法 + 顶层 resourceType/resourceId 均非空（完整 fallback） | 以共享顶层 pageId 构造 fallback，与 reference 规范化后逐项（resourceId / resourceType / pageId）比较 | 全部一致才允许；任一冲突 fail-closed |
| reference 合法 + 顶层只给出 resourceType（或只给出 resourceId） | 不完整 fallback | fail-closed |
| reference 合法 + 顶层 resourceType/resourceId 均空白 | 按 reference-only 处理（空白=缺失） | 校验 pageId 后允许 |
| 无 reference + 顶层 resourceType/resourceId/pageId 均非空 | 完整 fallback，经权威 `createResourceReference` 规范化 | 允许 |
| 无 reference + fallback 缺 resourceType/resourceId/pageId 任一项 | — | fail-closed |

空白字符串按缺失处理；不把顶层 pageId 计入 fallback-presence；不用名称/entityKey/数组位置/展示字段补齐身份。

## 4. 新增测试明细（`round23-home-selection.spec.ts`，44 → 51 例）

新增真实 RecommendationSection 入口测试（不整体 stub）：
1. 合法 reference-only 打开右栏且不导航（建立 `games:g1`）。
2. reference-only 顶层 pageId 与 reference.pageId 冲突时拒绝（0 次 show / 0 次打开右栏 / 0 次导航 / activityAdd 0 / save 0）。
3. reference + 完整 fallback（含合法别名）规范化后一致时允许（与既有“一致性允许”/“别名”用例共同覆盖）。
4. reference + 只有顶层 resourceType 时拒绝（不完整 fallback）。
5. reference + 只有顶层 resourceId 时拒绝（不完整 fallback）。
6. reference + 空白 resourceType/resourceId 按 reference-only 处理（允许）。
7. 无 reference、只有完整 fallback 时允许。
8. 无 reference、fallback 缺 resourceType/resourceId/pageId 任一项时拒绝。

既有跨 kind 冲突矩阵（resource+folderId/groupId、folder+resource/groupId、mediaGroup+resource/folderId、reference 与 fallback 的 id/type/pageId 冲突）与 reference/fallback 完全一致时允许的用例继续保留并通过。

## 5. TypeScript、定向、全量、Build、Electron smoke、diff check 真实结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向（验收要求命令）：`npx vitest run src/tests/round23-home-selection.spec.ts src/tests/recommendation-ui/home-recommendations-ui.spec.ts src/tests/home-workspace-shell.spec.ts src/tests/ui-framework/adaptive-workspace-shell.spec.ts`：**4 files / 77 passed / 0 failed**。
- 全量 `npm run test:run -- --silent=passed-only`：**276 files / 5483 tests：5478 passed / 4 skipped / 1 failed**。唯一失败为 `recommendation-performance` PERF-03（10 万实体 < 6000ms 严格计时预算，本机在全量并行负载下 6100+ms）。**隔离低负载复跑 `recommendation-performance`：14 passed / 0 failed**。本轮范围内**无任何功能失败**；该失败源于本机速度在全量并行时的计时抖动，与本轮（未触碰推荐引擎）零相关。
- `npm run build`：exit 0，`✓ built in 6.34s`。
- `npm run electron:smoke`：**PASS**（真实 `electron.exe`，生产模式加载 `dist`，独立绝对临时根 `grm-smoke-iLClDR`；日志打印“使用临时数据根（真实 SaveData 不受影响）”；app-ready/db-ready/window-created/page-loaded/preload(235 键) 通过；应用正常退出；真实 `database.db` 三项指纹前后不变；临时目录已清理）。
- `git diff --check`：exit 0。
- `node --check`：**不适用**（本轮未修改任何纯 `.js` 文件；改动为 `.vue` 组件、`.ts` 测试与 `.md` 文档）。

## 6. 数据库与 Git 安全核对

- 真实数据库前后指纹一致：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / `446464` bytes / UTC `2026-08-22T06:49:23.0632836Z`。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin=https://github.com/klsdf/GreenResourcesManager.git`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- Backups：`670 files / 65863680 bytes`；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（mtime `2026-08-17T12:23:15.1894422Z`，未变）。
- `SaveData/pet-data.json`：不存在。
- 桌宠冻结区零改动；无新增 tmp/bak/orig/rej/coverage/调试产物；`grm-smoke-*` 临时目录数量 0；无残留 Electron 进程。
- 测试只 mock electronAPI / 内存 router / i18n，零访问真实 SaveData；唯一 Electron 验证经 `--temp-data` 显式隔离。

## 7. 明确声明

- 未进入「第23阶段｜首页右栏基础资源详情」（23A-11），也未实现文件夹/资源组成员展示、右栏相似推荐请求、完整可用性/缺盘内容。
- 未 commit、未 push、未创建 GitHub 仓库、未修改 remote、未解除 push 防护。
- **等待 Codex 独立验收，不自行宣称通过。**