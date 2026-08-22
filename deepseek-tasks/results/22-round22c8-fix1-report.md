# Round 22C8 Fix1 报告：源码所有权门禁控制字符修复

- 日期：2026-08-18
- 轮次：Round 22C8 Fix1（PLAN-026）
- 结论性质：本报告不自行宣称 C8 已通过；等待 Codex 独立验收，通过前不得进入 C9。

## 1. 本轮范围与修改文件清单

本轮唯一目标是修复 C8 测试文件中的三个 U+0008 控制字符、增加反例与无 C0 控制字符门禁；生产代码零修改。

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/tests/round22c8-detail-panel-state.spec.ts` | 修改 | 三处 U+0008 → 真实 \b（0x5C 0x62）；门禁正则收口到两个常量；新增 22c 反例测试与 22d 无 C0 门禁（29 → 31 例） |
| `deepseek-tasks/results/22-round22c8-fix1-report.md` | 新建 | 本文件 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 登记 PLAN-026（见 §9） |

未修改：`useDetailPanelState.ts`、`useResourceCRUD.ts`、`createResourcePage.ts`、`GenericResourceView.vue` 及其他一切生产代码、其他测试、MASTER-PLAN、依赖、配置、UI、主题、IPC、数据库、App.vue、桌宠。未新增依赖、未运行 npm install/npm ci。

## 2. 三个 U+0008 的原始位置与根因

修复前字节扫描（Node `charCodeAt`）确认文件恰有 3 个 C0 控制字符，全部为 U+0008（退格）：

| 原行号 | 列 | 字符码 | 内容 |
|---|---|---|---|
| 728 | 55 | 8 | `expect(crudSource).not.toMatch(/const selectedItem\x08/)` |
| 737 | 58 | 8 | `expect(grvSource).not.toMatch(/const showDetailDialog\x08/)` |
| 738 | 54 | 8 | `expect(grvSource).not.toMatch(/const selectedItem\x08/)` |

根因：生成该测试文件时，`\b` 写在反引号模板字符串/普通字符串字面量里被 JS 转义引擎解释为退格转义（`\b` 在字符串字面量中即 U+0008），而不是“反斜杠 + 字母 b”两个字节。因此文件里表面显示 `\b`，实际是单个退格字符。对应正则只会匹配“变量名后紧跟退格字符”的源码，对真实违规声明 `const selectedItem = ref(null)` / `const showDetailDialog = ref(false)` 均返回 false，形成确定性假阴性（ACCEPT-027 唯一阻断）。

## 3. 修复后的正则原文

三处门禁现统一引用两个常量（`src/tests/round22c8-detail-panel-state.spec.ts:724-725`）：

```ts
const VIOLATION_SELECTED_ITEM = /const selectedItem\b\s*=\s*(?:ref|shallowRef)\s*(?:<[^>]*>)?\s*\(/
const VIOLATION_SHOW_DETAIL_DIALOG = /const showDetailDialog\b\s*=\s*(?:ref|shallowRef)\s*(?:<[^>]*>)?\s*\(/
```

- 单词边界是真实反斜杠 + 小写 b（文件字节 0x5C 0x62），不是 U+0008。
- 保留 \b 后追加 `= ref( / = shallowRef(`（含可选泛型实参）限定：命中“重新定义详情状态 ref”的违规类（`const selectedItem = ref(...)`、`const selectedItem = shallowRef<T | null>(null)`、`const showDetailDialog = ref(...)`）。
- 收口为常量后，测试 22c 的反例断言与测试 23/24 的 `not.toMatch` 门禁使用同一正则，杜绝门禁与反例漂移。

为何不能对 grvSource 直接用裸 `/const selectedItem\b/`：GRV 在 4080/4097/4148 行存在合法的派生局部变量 `const selectedItem = resourcePage.selectedItem.value`（读取 controller.selectedItem，已通过 Codex 生产审查）。裸 \b 正则会把它们当违规命中，使门禁对冻结的生产代码错误失败。限定 `= ref( / = shallowRef(` 后既保留真实单词边界，又只禁止“重新定义详情状态 ref”，与所有权断言意图一致。

## 4. 修复位置的字符码证据

修复后独立字节扫描（Node，非编辑器显示）：

- 全文件 C0 控制字符数：**0**（除 tab=0x09、LF=0x0A、CR=0x0D 外，U+0000～U+001F 其余字符为 0 个）。
- 常量 `VIOLATION_SELECTED_ITEM`（第 724 行）：标识符 `selectedItem` 之后的字节为 `[92, 98, 92, 115, 42, 61, ...]` = `\b\s*=\s*`，即单词边界为字符码 92、98（0x5C 0x62），不是 8。
- 常量 `VIOLATION_SHOW_DETAIL_DIALOG`（第 725 行）：`showDetailDialog` 之后的字节为 `[92, 98, ...]`，同样为 0x5C 0x62。
- 三处原门禁行（现第 738/747/748 行）已改为引用常量，不再含任何 U+0008。

## 5. 违规样本能命中、安全相似名称不误命中的测试证据

新增测试 22c（`round22c8-detail-panel-state.spec.ts:785-802`）逐项断言（真实执行结果）：

| 断言 | 结果 |
|---|---|
| `/const selectedItem\b/.test('const selectedItem = ref(null)')` | true |
| `/const showDetailDialog\b/.test('const showDetailDialog = ref(false)')` | true |
| `/const selectedItem\b/.test('const selectedItems = ref(new Set())')` | false |
| `/const showDetailDialog\b/.test('const showDetailDialogValue = ref(0)')` | false |
| `/const selectedItem\b/.test('const selectedItemFoo = ref(null)')` | false |
| `VIOLATION_SELECTED_ITEM.test('const selectedItem = ref(null)')` | true |
| `VIOLATION_SELECTED_ITEM.test('const selectedItem = shallowRef<unknown \| null>(null)')` | true |
| `VIOLATION_SHOW_DETAIL_DIALOG.test('const showDetailDialog = ref(false)')` | true |
| `VIOLATION_SELECTED_ITEM.test('const selectedItem = resourcePage.selectedItem.value')` | false |
| `VIOLATION_SELECTED_ITEM.test('const selectedItems = ref(new Set())')` | false |
| `VIOLATION_SHOW_DETAIL_DIALOG.test('const showDetailDialogValue = ref(0)')` | false |

即：门禁对真实违规声明（重新定义详情状态 ref）现在必然命中（不再假阴性），对相似长名称（selectedItems、showDetailDialogValue、selectedItemFoo）与 GRV 合法派生局部变量均不误命中。

## 6. 无 C0 控制字符扫描结果

新增测试 22d（`round22c8-detail-panel-state.spec.ts:804-814`）：读取本测试文件自身，用 `charCodeAt` 逐字符扫描 U+0000～U+001F，仅允许 0x09（tab）、0x0A（LF）、0x0D（CR），其余 C0 必须为 0 个；断言 `bad` 数组为 `[]`。测试当前通过，且独立 Node 扫描确认全文件 C0 控制字符数为 0。

## 7. 新增测试数与定向/全量结果

- 测试文件由 29 例增至 **31 例**（新增 22c 反例、22d 无 C0 门禁；原 29 例行为覆盖未改变）。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- C8 文件单独运行：1 file / 31 passed / 0 failed。
- 定向回归（12 files，任务要求清单）：**156 passed / 0 failed**，exit 0。
- 标准全量 `npm run test:run -- --silent=passed-only`：**262 files / 5001 passed / 4 skipped / 0 failed，exit 0**（69.41s；无 PERF 计时抖动；5001 = 上次 4999 + 新增 2 例）。
- `npm run build`：exit 0，built in 5.96s；仅既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；仅既有 LF/CRLF 提示。
- 本轮无 JS 修改（仅 .ts/.md），`node --check` 不适用。

## 8. Git、数据库与隔离门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`、446464 bytes、UTC mtime `2026-08-12T14:35:13.0684147Z`，门禁前后一致（无真实 SaveData 写入）。
- 应用根 `Backups/`：门禁前后均为 670 个文件；最新文件仍为 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC mtime `2026-08-17T12:23:15.1894422Z`）；完整 `name|length|mtime ticks` 快照 Compare-Object 差异为 0（IDENTICAL_TO_BEFORE）——全量与定向测试均未向应用根 Backups/ 新增或改写文件。
- `pet-data.json` 不存在；桌宠冻结区零改动；应用目录无本轮 tmp/bak/orig/rej 产物（递归扫描 0 个，排除 node_modules/dist/Backups/deepseek-tasks）。
- 未安装依赖、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash、未删除或整理既有 670 个备份。

## 9. CURRENT-STATE 同步

`deepseek-tasks/CURRENT-STATE.md` 已登记 PLAN-026（§1/§4/§8）：Fix1 修复记录、字节证据、反例/门禁测试、定向/全量/Build 原始结果与安全门禁；下一里程碑改为 C8 Fix1 验收，通过前不得进入 C9。

## 10. 明确声明

- 本报告不自行宣称 C8 或 Fix1 已通过；等待 Codex 独立验收。
- 生产代码零修改：`useDetailPanelState.ts`、`useResourceCRUD.ts`、`createResourcePage.ts`、`GenericResourceView.vue` 及其余生产文件均未改动。
- 未进入 C9：未实现 preview generation / late callback，未迁移图片/CBZ/截图、Anime folderVideos、detailPages、资源字段回写、推荐、媒体组或阅读器。
- 原 29 个 C8 测试的行为覆盖未改变；新增 2 例为 Fix1 专用回归（反例 + 无 C0 门禁）。
## 11. 独立复验（2026-08-18 任务接管轮，Fix1 状态复核）

在任务接管轮对 Fix1 修复状态做独立复核（只读验证，未改动测试文件与生产代码；工作树含后续已实施轮次的未提交修改，因此全量文件数/测试数高于 Fix1 当时基线）：

### 11.1 字节扫描（Node 实际执行）

- `NODE_C0=0`：全文件除 tab(0x09)/LF(0x0A)/CR(0x0D) 外 C0 控制字符为 0。
- `NODE_BACKSPACE8=0`：全文件 U+0008 退格字符为 0。
- `NODE_UTF16_BAD_COUNT=0`：charCodeAt 逐字符扫描 U+0000～U+001F 非白名单 C0 为 0；文件 37129 bytes。
- 门禁常量标识符后字节：第 724 行 `VIOLATION_SELECTED_ITEM` 的 `selectedItem` 之后为 `[92,98,92,115,42,61,92,115]`（`\b\s*=\s`，0x5C 0x62）；第 725 行 `VIOLATION_SHOW_DETAIL_DIALOG` 的 `showDetailDialog` 之后为 `[92,98,92,115]`——均为真实反斜杠+字母 b，不是字符码 8。

### 11.2 测试与构建（本轮实际重新运行）

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- C8 文件 `round22c8-detail-panel-state.spec.ts`：1 file / **31 passed** / 0 failed（含 22c 反例、22d 无 C0 门禁）。
- 定向回归（任务要求 12 文件清单）：**12 files / 156 passed / 0 failed**。
- 标准全量 `npm run test:run -- --silent=passed-only`（两次，原始结果如实保留）：
  - 第 1 次：263 files / 5024 passed / 4 skipped / 2 failed，仅既有 recommendation-performance PERF-03（8624ms）与 PERF-12（13165ms）计时抖动。
  - 第 2 次：263 files / 5025 passed / 4 skipped / 1 failed，仅 PERF-03（9468ms）。
  - 隔离复跑 recommendation-performance.spec.ts：14/14 passed。非 perf 文件 262/263 全绿（263 = Fix1 当时 262 + 后续轮次新增 1 个测试文件；C8 31 例始终通过）。
- `npm run build`：exit 0，901 modules，built in 8.00s；仅既有 Vite/Sass/prism 警告。
- `git diff --check`：exit 0，0 个 trailing whitespace（全树）。
- 本轮无 JS 修改（仅只读复核），`node --check` 不适用。

### 11.3 安全与隔离（本轮复核）

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`、446464 bytes、UTC mtime `2026-08-12T14:35:13.0684147Z` 一致；无真实 SaveData 写入。
- 应用根 `Backups/`：670 个文件、65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC `2026-08-17T12:23:15.1894422Z`）不变。
- 所有已知位置 `pet-data.json` 不存在；桌宠冻结区 mtime 停留 2026-08-10～08-14（零改动）；无本轮 tmp/bak/orig/rej 产物。
- 未安装依赖、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash。

### 11.4 结论

Fix1 的三项要求全部复核通过：三处门禁为真实 `\b`（字节 0x5C 0x62，非 U+0008）；22c 反例证明真实违规命中、相似长名称不误命中；22d 无 C0 门禁有效且全文件零 C0。生产代码（useDetailPanelState/useResourceCRUD/createResourcePage/GenericResourceView）零改动；未进入 C9。本复核不自行宣称 C8 或 Fix1 已通过，等待 Codex 独立验收。

