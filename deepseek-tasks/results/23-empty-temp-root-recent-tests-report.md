# 第23阶段｜启动器空临时根拒绝与最近浏览测试覆盖恢复 实施报告

- 日期：2026-08-22
- 前置：ACCEPT-062 判定不通过，两个代码/测试阻断：①空/无效 --temp-data 仍可 fail-open；②round23-home-recent-strip.spec.ts 从 55 例截断为 49 例。
- 状态：**修复与覆盖恢复已实施，等待 Codex 独立验收；不自行宣称通过。** 数据库新基线与 CURRENT-STATE 完整性仍需用户决定，本轮不擅自决定，也不进入首页选择状态/右栏。

## 1. 实际修改文件

| 文件 | 操作 | 说明 |
|---|---|---|
| `green-resources-manager/scripts/electron-dev.cjs` | 修改 | 启动器统一临时数据隔离模型：`tempDataRequested` / `tempData` / `isolateMisuse` 三态；所有"表达隔离意图但没有有效绝对路径"的输入 → `isolateMisuse=true` + 退出码 2。新增 `normalizeTempDataInput`（Node path API 校验绝对路径；不手写 Windows 正则）。 |
| `green-resources-manager/src/tests/electron-launcher.spec.ts` | 修改 | 新增空/空白/后续选项/环境变量临时根 fail-closed 行为测试（含真实 CLI）。 |
| `green-resources-manager/src/tests/round23-home-recent-strip.spec.ts` | 修改 | 从 49 例恢复至 55 例（新增 6 个独立行为等价相对时间/i18n 回归用例），并按需修正内部 `t` 翻译器（去掉 `home.` 命名空间前缀，使断言真正校验本地化值）。 |
| `deepseek-tasks/CURRENT-STATE.md` | 局部补丁 | 记录本轮进展 + 基线仍待用户决定。 |
| `deepseek-tasks/results/23-empty-temp-root-recent-tests-report.md` | 新增 | 本报告。 |

**未修改**：`electron/utils/data-root.js`（未发现启动器层无法实现的缺口）、任何数据库仓储、`SaveData`、`Backups`、`useHomeCategoryEntries.ts`、`round23-home-category-entries.spec.ts`、`HomeView.vue`、`HomeCategoryEntries.vue`、`App.vue`、`GenericResourceView.vue`、路由/分类契约、首页选择状态/右栏、主题资产、批量导入、`package.json/lock/tsconfig/vite`、桌宠冻结区、`MASTER-PLAN.md`。

## 2. 空/空白/后续选项/环境变量临时根的统一模型

`parseArgs` 现在建立三态模型，不再依赖 truthy/falsy 判断 `--temp-data`：

- `tempDataRequested`：是否**明确请求**临时数据隔离（来自 env `GRM_TEMP_DATA_ROOT` 存在，或 CLI `--temp-data` / `--temp-data=`）。
- `tempData`：校验后的有效**绝对**路径，或 `null`。
- `isolateMisuse`：请求了隔离但**没有有效路径**（空值、仅空白、后续为另一选项、位于 `--` 之后、非绝对路径等）→ 必须拒绝启动。

`normalizeTempDataInput(raw)`：
- `raw` 非 string → null；
- `raw.trim()` 为空 → null；
- `!path.isAbsolute(trimmed)` → null（用 Node path API 校验，不手写 Windows 正则）；
- 否则返回 `path.resolve(trimmed)`。

统一规则：
- 只要 `tempDataRequested === true` 且 `normalizeTempDataInput(raw) === null` → `isolateMisuse = true`。
- 只要 `isolateMisuse === true` → `runLaunch` 返回退出码 2、不启动 Vite、不启动 Electron、不访问真实 SaveData、输出明确错误。
- 合法绝对路径正常工作（`tempData` 为绝对路径，`buildElectronEnv` 注入 `GRM_TEMP_DATA_ROOT`）。
- 绝不"静默 trim 后回退真实路径"；绝不把另一个 `--option` 当作路径；绝不手写 Windows 正则（用 `path.isAbsolute`/`path.resolve`）。
- Windows 路径、Unicode、含空格路径正常支持（`path.isAbsolute`/`path.resolve` 原生处理）。
- `--user-data-dir` 等真正属于 Electron 的透传参数（位于 `--` 之后）不受影响，仍原样进入 `electronArgs`。

### 已统一覆盖的布尔输入矩阵

| # | 输入 | tempDataRequested | isolateMisuse | 说明 |
|---|---|---|---|---|
| 1 | `--temp-data=` | true | true | 空等号值 |
| 2 | `--temp-data=   ` | true | true | 空白等号值 |
| 3 | `--temp-data ''` | true | true | 空字符串值 |
| 4 | `--temp-data '   '` | true | true | 空白值 |
| 5 | `--temp-data --smoke` | true | true | 后续是选项，不误当路径 |
| 6 | `--temp-data --prod` | true | true | 后续是选项 |
| 7 | `--temp-data`（后无值） | true | true | 缺值 |
| 8 | `--temp-data` 位于 `--` 后 | true | true | 分隔符后 |
| 9 | `--temp-data=` 位于 `--` 后 | true | true | 分隔符后 |
| 10 | `GRM_TEMP_DATA_ROOT` 存在但为空 | true | true | 环境变量空 |
| 11 | `GRM_TEMP_DATA_ROOT` 只有空白 | true | true | 环境变量空白 |
| 12 | `relative/path`（非绝对） | true | true | 非绝对路径 |
| 13 | 合法绝对路径（CLI/env，Windows/Unicode/空格） | true | false | 正常注入 |

## 3. 每个 fail-closed 行为测试

新增于 `src/tests/electron-launcher.spec.ts`（使用现有假 Vite/假 Electron/临时目录，不启动真实 Electron，不触碰真实 SaveData）：

- parseArgs：`--temp-data=` 空等号值 → isolateMisuse；
- parseArgs：`--temp-data=   ` 空白等号值 → isolateMisuse；
- parseArgs：`--temp-data ''` 独立空串 → isolateMisuse；
- parseArgs：`--temp-data '   '` 独立空白 → isolateMisuse；
- parseArgs：`--temp-data --smoke`（后续为选项）→ isolateMisuse，且 `--smoke` 仍被识别（不误当路径）；
- parseArgs：`--temp-data --prod` → isolateMisuse；
- parseArgs：非绝对路径 → isolateMisuse；
- parseArgs：`GRM_TEMP_DATA_ROOT` 存在但为空 → isolateMisuse；
- parseArgs：`GRM_TEMP_DATA_ROOT` 只有空白 → isolateMisuse；
- parseArgs：`GRM_TEMP_DATA_ROOT` 为有效绝对路径 → tempData 设置且无 misuse；CLI 覆盖 env；
- parseArgs：Windows/含空格/Unicode 绝对路径合法且不误伤；
- 真实 CLI：`--temp-data` 位于 `--` 之前 → 正常注入 `GRM_TEMP_DATA_ROOT`、`ELECTRON_RUN_AS_NODE` 仍被清除、不误伤合法启动（既有）；
- 真实 CLI：全部无效隔离输入（空/空白/后续选项/非绝对/环境变量空）→ 退出码 2、不出现假 Electron 已启动标记、不启动 Electron（故不创建真实 SaveData 内容）；
- 真实 CLI：`GRM_TEMP_DATA_ROOT` 为有效绝对路径 → 正常启动且正确注入。

已保留：`--temp-data` 位于 `--` 分隔符后的既有 fail-closed 测试、smoke 模式缺临时根的既有拒绝测试、合法绝对路径注入测试。

## 4. 最近浏览测试恢复来源与"原文/新增加载覆盖"区分

- **原文恢复：未找到逐字前像。**（检索 `C:\Users\34036\.codex\sessions` 无本项目 rollout、DSH spill 中的最近浏览 read 结果被上限截断在 1~1119 行、VS Code Local History 无该文件、无其它逐字缓存。）
- **新的覆盖来源：六个独立、行为等价的回归用例（新增等价覆盖）。** 依据公开生产契约（`useHomeRecentEntries.formatHomeRecentRelativeTime` 的 5 档区间 + 未来/非法回退 + `HomeRecentT`）新增，明确标注为"新增等价覆盖"，不声称恢复原文。
- 六个独立测试：
  1. “刚刚”时间区间，四语言输出（稳定、非空）；
  2. 分钟区间及 n 插值，四语言输出（含真实数字、无 missing-key）；
  3. 小时区间及 n 插值，四语言输出；
  4. 昨天边界，四语言输出；
  5. 多天区间及 n 插值，四语言输出；
  6. 非法时间/未来时间稳定回退“刚刚”，且无 NaN/负数/missing-key。
- 同时保留：四语言 home.json 键树一致性、recentRelativeJustNow/recentRelativeMinutes/recentRelativeHours/recentRelativeYesterday/recentRelativeDays、最近浏览错误态与空态断言限定在 `.recent-section`、分类入口错误块不干扰最近浏览分区断言、以及原活动身份/页面水合/重试/代次/卸载/过滤/点击边界测试。

## 5. 测试数量

- 修改前：`round23-home-recent-strip.spec.ts` 49 tests（ACCEPT-061 前为 55）。
- 修改后：**55 tests**（49 保留 + 6 新增等价覆盖）。
- 修复过程中修正了既有 i18n 综合用例内部 `t` 翻译器（去掉 `home.` 命名空间前缀），使断言真正校验本地化值（此前该综合用例因 `t` 读取的是带前缀 key 而恒返回空串、自洽通过），未删除或收拢任何既有测试。

## 6. 验证结果

- `node --check scripts/electron-dev.cjs` → exit 0。
- `npx tsc --noEmit --pretty false` → exit 0 / 0 diagnostics。
- 定向：`electron-launcher` **27 passed**、`round23-home-recent-strip` **55 passed**、`round23-home-category-entries` **30 passed（不倒退）**、`data-root-isolation` 6 passed → 合计 4 files / 118 passed。
- 首页挂载相关回归：8 files / **205 passed / 0 failed**。
- 标准全量：`npm run test:run -- --silent=passed-only` → **274 files passed / 1 file failed（recommendation-performance） / 5427 passed / 4 skipped / 1 failed**；唯一失败为既有 PERF-03（6133.6ms>6000）本机计时抖动，隔离复跑 recommendation-performance **14/14 passed**（判定环境计时抖动、非本轮引入；本轮未触碰推荐引擎）。
- `npm run build` → exit 0（6.12s）。
- `git diff --check` → exit 0。

## 7. 数据库与文档基线（仍待用户决定）

- 当前真实 `SaveData/database.db` 只读观察值：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC `2026-08-22T06:49:23.0632836Z`。
- 旧锁定基线仍为 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / `2026-08-12T14:35:13.0684147Z`。
- 没有用户明确授权前：未把 165FC9 写成新基线；未覆盖当前数据库；未修改 mtime；未执行写 PRAGMA/VACUUM/迁移/恢复；未运行真实 Electron；未运行 CDP；未创建分类/设置/用户/活动记录。只执行 `Get-FileHash`/`Get-Item` 等只读检查。
- **数据库基线与 CURRENT-STATE 完整性仍待用户决定**：需用户提供原 93244A 副本 / 授权把当前 165FC9 设为新基线 / 指定其它恢复来源；并决定是否接受 CURRENT-STATE 的不可恢复历史缺口。

## 8. Backups、pet-data 与临时目录

- `Backups`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db` / UTC `2026-08-17T12:23:15.1894422Z`，未改动。
- `pet-data.json`：不存在。
- 无 `grm-smoke-*`/`grm-cdp-*` 临时目录；无新增 tmp/bak/orig/rej。

## 9. 明确未进入的后续阶段

未进入首页资源选择状态（23A-10）、右栏内容（23A-11~13）、资源可用性/缺盘（23A-14）、壳层重构、第 24 阶段主题精修。本轮禁止 Electron smoke 与自定义 CDP（未运行），由 Codex 在 fail-closed 独立验收通过后决定是否运行安全 smoke。

## 10. 安全约束

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 未 commit、push、publish、PR；未 reset/checkout/restore/clean/stash；未 npm install/ci；未覆盖已有未提交修改。
- 未使用 Emoji。

## 11. 结论

- 关闭 P1-1：启动器空/空白/后续选项/环境变量临时根已统一 fail-closed（退出码 2、不启动 Vite/Electron、不访问真实 SaveData）。
- 关闭 P1-2：最近浏览测试覆盖已恢复至 55 tests（49 保留 + 6 新增等价覆盖，明确非原文恢复）。
- 数据库基线与 CURRENT-STATE 完整性仍未关闭，需用户决定。
- 完成后停止，等待 Codex 独立验收。
