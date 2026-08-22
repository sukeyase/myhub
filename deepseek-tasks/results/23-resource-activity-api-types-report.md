# 第23阶段｜活动记录添加与查询类型声明分别补齐 — 实施报告

- 设计内部 ID：23A-04（仅文档定位用，对外标题使用上面的语义化标题）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 验收通过前不得开始 23A-05「首页最近浏览横向陈列」或任何其他第23阶段首页内容。
- 实施依据：`deepseek-tasks/results/23-core-home-information-architecture-design-v2.md` §5.1.4 / §5.1.4.1 / §5.1.4.2（PLAN-041-v2，已由 ACCEPT-047 验收通过）；前置 23A-03 已由 ACCEPT-050 独立验收通过。
- 实施日期：2026-08-21

---

## 1. 目标与范围

为 `Window.electronAPI` 的两个既有运行时方法 `activityAdd` 与 `activityQuery` 分别补齐精确 TypeScript 声明。
两者成功返回结构不同（Add 成功 `data` 为对象、Query 成功 `data` 为数组），**不得共用同一宽泛 envelope**。
本轮只补 TypeScript API 契约，不实施最近浏览或任何可见 UI，不修改任何运行时行为。

严格未做（按任务边界）：最近浏览 UI、首页任何可见内容、两份 preload、IPC handler、数据库/迁移、
`src/types/resourceActivity.ts`、`ResourceActivityService.ts`、页面/组件、依赖、tsconfig、vite 配置。

---

## 2. 实际修改文件（严格白名单）

| 文件 | 操作 |
|---|---|
| `green-resources-manager/src/global.d.ts` | 修改（顶部新增 import；electronAPI 内新增两条方法声明；未改动任何既有声明） |
| `green-resources-manager/src/tests/activity-preload-contract.spec.ts` | 新增（聚焦测试，16 例） |
| `deepseek-tasks/results/23-resource-activity-api-types-report.md` | 新增（本文件） |
| `deepseek-tasks/CURRENT-STATE.md` | 修改（状态同步） |

未修改：`src/tests/preload-contract.spec.ts`（沿用既有 71 例并随定向/全量运行）、`src/tests/resource-activity.spec.ts`
（既有 24 例，仓储返回结构由它证明，本轮复用并运行，不重复实现）。

---

## 3. global.d.ts 新增 import 与两条方法声明

### 3.1 顶部类型导入（与既有 category / MediaGroup / search / recommendation 导入同风格）

~~~ts
import type {
  ResourceActivity,
  ActivityAddInput,
  ActivityQueryFilter,
} from './types/resourceActivity'
~~~

复用既有类型，不在 global.d.ts 重复定义 `ResourceActivity` / `ResourceActivityAction` / `ActivityAddInput` / `ActivityQueryFilter` 的任何字段。
源码门禁测试验证 global.d.ts 中不存在 `interface|type ResourceActivity / ActivityAddInput / ActivityQueryFilter` 定义。

### 3.2 electronAPI 内两条方法声明（逐字对齐任务规格）

~~~ts
activityAdd: (input: ActivityAddInput) => Promise<
  | {
      ok: true
      data: {
        id: string
        skipped?: boolean
      }
      message?: string
    }
  | {
      ok: false
      code: string
      message: string
    }
>

activityQuery: (filter: ActivityQueryFilter) => Promise<
  | {
      ok: true
      data: ResourceActivity[]
    }
  | {
      ok: false
      code: string
      message: string
    }
>
~~~

要求核对：

1. 两个方法分别声明，各自内联 discriminated union，不引用任何命名 envelope 类型；
2. `ActivityIpcResult` / `ActivityQueryResult` 仍留在 `resourceActivity.ts`，但新增声明未引用它们（源码门禁断言区段零命中）；
3. Add 成功 `data` 为 `{ id: string; skipped?: boolean }`（1500ms 去重窗口内 `id: ''`、`skipped: true`，视为已跳过而非失败）；
4. Query 成功 `data` 为 `ResourceActivity[]`（可为空数组，按 occurredAt DESC）；
5. 两条失败分支均为 `{ ok: false; code: string; message: string }`；
6. Add 成功分支允许可选 `message`；Query 成功分支不添加设计之外字段；
7. 未改动 `[key: string]: any` 索引签名（仍为既有第 602 行），未新增其他宽泛索引签名。

---

## 4. Add 与 Query envelope 对照

| 通道 | 输入类型 | 成功 | 失败 | 特例 |
|---|---|---|---|---|
| `activityAdd` | `ActivityAddInput`（resourceId/resourceType/pageId/action） | `{ ok: true; data: { id: string; skipped?: boolean }; message?: string }` | `{ ok: false; code: string; message: string }`（真实实现 `ADD_FAILED` / handler `INVALID_INPUT` / `IPC_ERROR` 均落入此分支） | 去重窗口内 `data.id === ''` 且 `skipped === true`，不是失败 |
| `activityQuery` | `ActivityQueryFilter`（limit/resourceId/resourceType/pageId 全部可选） | `{ ok: true; data: ResourceActivity[] }` | `{ ok: false; code: string; message: string }`（真实实现 `QUERY_FAILED` / handler `IPC_ERROR`） | `data` 可为空数组 |

与真实实现逐字段对齐依据：`electron/database/resource-activity.js` 第 251/257/260 行（addActivity 成功/去重/失败）
与第 309/312 行（queryActivities 成功/失败）；`electron/main.js` 第 452～469 行（activity-add / activity-query handler 的
`INVALID_INPUT` / `IPC_ERROR` 失败分支同样满足失败 envelope）。

---

## 5. preload 通道及参数透传测试（`activity-preload-contract.spec.ts`）

只证明 preload 的 channel 名、参数原样透传、不额外包装参数；mock invoke 的返回值不被当作返回结构证据。

- `activityAdd(input)` 恰一次 `ipcRenderer.invoke('activity-add', input)`：`toHaveBeenCalledTimes(1)`、
  `toHaveBeenCalledWith('activity-add', input)`、`call.length === 2`（无 `{input}` 包装、无额外参数）、`call[1] === input`（同一引用）。
- `activityQuery(filter)` 恰一次 `ipcRenderer.invoke('activity-query', filter)`：同上，`call[1] === filter`。
- 仅对 `electron/preload.js` 作通道断言；`public/preload.js` 缺 `activity*` 与 `sqlite*` 是已登记既有风险（设计 §15.1），本轮不修复。

既有 `src/tests/preload-contract.spec.ts`（71 例）与 `src/tests/resource-activity.spec.ts`（24 例）随定向与全量运行，
仓储侧返回结构（添加成功/去重跳过/查询成功/occurredAt 倒序/limit/失败 envelope，全部 `:memory:` 或临时目录）继续由它们覆盖。

---

## 6. TypeScript 编译时收窄证明

### 6.1 类型级断言（tsc --noEmit 强制，10 条）

~~~ts
type ElectronApi = NonNullable<Window['electronAPI']>
type AddReturn = Awaited<ReturnType<ElectronApi['activityAdd']>>
type QueryReturn = Awaited<ReturnType<ElectronApi['activityQuery']>>
type AddOk = Extract<AddReturn, { ok: true }>
type AddFail = Extract<AddReturn, { ok: false }>
type QueryOk = Extract<QueryReturn, { ok: true }>
type QueryFail = Extract<QueryReturn, { ok: false }>
~~~

| 断言 | 证明 |
|---|---|
| `AssertAddOkDataShape` | Add 成功 data 精确为 `{ id: string; skipped?: boolean }` |
| `AssertAddSkippedOptional` | `skipped` 为 `boolean | undefined` |
| `AssertAddMessageOptional` | Add 成功 `message` 可选 |
| `AssertAddFailShape` | Add 失败含 `ok:false / code / message` |
| `AssertAddDataNotArray` | Add 成功 data 不能被误认为数组 |
| `AssertQueryOkDataIsArray` | Query 成功 data 精确为 `ResourceActivity[]` |
| `AssertQueryFailShape` | Query 失败含 `ok:false / code / message` |
| `AssertQueryDataNotIdObject` | Query 成功 data 不能被误认为 `{ id: string }` |
| `AssertEnvelopesDifferA / B` | Add 与 Query 成功 data 类型双向不同（不共用 envelope） |

### 6.2 收窄消费函数（编译期 + 运行时双重验证）

`describeAddResult` / `describeQueryResult` 在 `if (result.ok)` 成功分支读取 `data.id` / `data.skipped` / `data.message`，
失败分支读取 `code` / `message`；`window.electronAPI` 桩测试经真实全局类型完成端到端收窄消费。

**适配说明（如实登记）**：仓库 tsconfig 为 `strict: false`（strictNullChecks 关闭）。实测（最小复现 + tsc 5.9.3 验证）：
对 discriminated union 的真值收窄只有 truthy 分支（`if (result.ok)`）生效，falsy 分支（`if (!result.ok)` / `else`）不生效。
因此失败分支改用仓库既有代码同款显式等式收窄 `if (result.ok === false)`（既有先例：`SettingsView.vue`、`useTextReading.ts`、
`models/appearance.ts`、`ResourceActionHandlers.ts`）。这是仓库 tsconfig 约束下的等价写法，不是类型断言逃逸，也没有改动 tsconfig。

---

## 7. 验证结果（本轮真实命令输出）

| 验证 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向测试（3 files）`npx vitest run src/tests/activity-preload-contract.spec.ts src/tests/preload-contract.spec.ts src/tests/resource-activity.spec.ts --silent=passed-only` | **111 passed / 0 failed**（新增 16 + preload 71 + 仓储 24） |
| `npm run test:run -- --silent=passed-only`（含 pretest rebuild better-sqlite3） | 270 files / **5206 passed / 4 skipped / 1 failed**；唯一失败为 `recommendation-performance.spec.ts` PERF-03 计时抖动 6140.17ms vs 6000ms |
| PERF-03 低负载隔离复跑 `npx vitest run src/tests/recommendation-performance.spec.ts` | **14/14 passed / 0 failed**（内部测量值低于预算；沿用 ACCEPT-034/035/044/048 计时抖动判例，本轮零触碰推荐引擎代码） |
| `npm run build` | exit 0，built in 6.66s |
| `git diff --check` | exit 0（仅既有 LF/CRLF 提示） |
| `git status --short` | 701 条（较 ACCEPT-050 基线 700 增 1：新增 `activity-preload-contract.spec.ts`） |
| `git diff --stat` | 247 files changed, 14138 insertions(+), 22345 deletions(-)（长期脏工作树含既有变更；本批 tracked 变更仅为 global.d.ts +36 行） |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| `git config --get remote.origin.pushurl` | `DISABLED` |
| `git config --get push.default` | `nothing` |
| `node --check` | **不适用**：本批未新增或修改任何 JavaScript 文件（global.d.ts 为类型声明，spec 为 .ts，文档为 .md） |

全量测试计数核对：ACCEPT-050 基线 269 files / 5195（5191 passed + 4 skipped）；本轮 +1 file / +16 tests = 270 files / 5211（5206 passed + 4 skipped + 1 failed），与本批新增聚焦测试一致。

---

## 8. Git 与数据库安全核对

- HEAD、`origin.pushurl=DISABLED`、`push.default=nothing` 全部不变；未 commit / push / publish / PR / reset / checkout / restore / clean / stash。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC `2026-08-17T12:23:15.1894422Z`），不变。
- 两处 `pet-data.json` 均不存在。
- 桌宠冻结区：45 个 pet 相关源文件 max mtime `2026-08-14T16:16:11.1765795Z`，零改动。
- 仓库根旧 `results/02-result.md.bak`（2026-07-13）未修改或删除；仓库内无新增 tmp/bak/orig/rej（唯一 .bak 即上述既有文件）。
- 测试仅使用 `:memory:` 或独立临时目录；全程未访问真实 SaveData。探针实验文件位于系统临时目录，已清理，无残留。

---

## 9. 白名单逐项对照

| 任务允许修改 | 本轮实际 |
|---|---|
| `green-resources-manager/src/global.d.ts` | 修改（新增 import + 两条声明，既有声明零改动） |
| `src/tests/preload-contract.spec.ts` 或新增 `activity-preload-contract.spec.ts` | 新增聚焦 spec（16 例）；未改既有 preload spec |
| `deepseek-tasks/results/23-resource-activity-api-types-report.md` | 新增（本文件） |
| `deepseek-tasks/CURRENT-STATE.md` | 修改（状态同步） |

| 任务禁止修改 | 本轮实际 |
|---|---|
| `src/types/resourceActivity.ts` / `ResourceActivityService.ts` | 零修改（只复用类型） |
| `electron/preload.js` / `public/preload.js` | 零修改 |
| `electron/main.js` / `electron/database/resource-activity.js` / 任何 IPC handler / 数据库或迁移 | 零修改 |
| 任何页面或组件（HomeView / HomeTypeChips / App / GenericResourceView / SearchView 等） | 零修改 |
| package.json / package-lock.json / tsconfig / vite.config.js | 零修改（tsconfig 未动；`npm run test:run` 的 pretest `npm rebuild better-sqlite3` 为既有脚本行为，非安装依赖） |
| locale / 主题系统 / 桌宠冻结区 / SaveData | 零修改 |
| 新增 activityDelete / activityClear / activityCleanup | 未新增（源码门禁断言） |

---

## 10. 已知问题或停止条件

- 无触发任何停止条件：无需修改两份 preload、IPC、数据库或 `resourceActivity.ts`；无需修改页面或组件；
  真实返回结构与任务定义逐字段一致；无需 `any`、类型断言逃逸或修改 tsconfig；白名单外文件零修改；真实数据库、Backups、pet-data 与桌宠冻结区零变化。
- 已知项（非本轮产生，仅登记）：`public/preload.js` 缺 `activity*` 与 `sqlite*` 的既有差异（设计 §15.1 风险项），本轮不修复。
- 已知项：`strict: false` 下 falsy 真值收窄不生效的适配（见 §6.2），为仓库既有约束下的等价写法，不影响契约精确性。

## 11. 下一步

- 将本报告与 `CURRENT-STATE.md` 交给 **Codex 独立验收**；本批不自行宣称通过。
- 验收通过前不得开始 23A-05「首页最近浏览横向陈列」；本轮未实施任何可见 UI 或最近浏览逻辑。
