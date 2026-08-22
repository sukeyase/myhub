# 第13阶段修复轮结果报告（13-fix-result.md）

- 日期：2026-07-26
- 范围：仅修复 Codex 验收意见中的 4 项阻断问题；未实施任何第14阶段内容，未构建分类中心 UI。
- 执行环境：云沙盒（Anthropic 隔离容器）+ 设备文件桥（只读暂存 / 带 mtime 守卫写回）。沙盒无法在用户机器上执行命令，因此凡需本机执行的验证（vitest / build / tsc / git）均如实标注"未运行"并附本机复核命令。

---

## 一、逐问题：根因、修改位置、新增测试

### 问题一：`skipped(NO_REAL_DATA)` 必须为非终态

**根因**
`electron/database/category-legacy-import.js` 的 `sourceNeedsProcessing()` 原实现为"无记录或 `failed` → 需要处理；`consumed`/一切 `skipped` → 跳过"。因此来源行一旦被记为 `skipped(NO_REAL_DATA)`（当时没有真实数据），即使同一 S5 动态表 / 同一 S6 JSON 文件后来出现有效成员，下次启动也永远不再评估——`NO_REAL_DATA` 事实上成了终态。

**修改位置**
`electron/database/category-legacy-import.js`
1. `sourceNeedsProcessing()`（唯一行为改动点）：新增分支——`status === 'skipped'` 且 `JSON.parse(detail).reason === 'NO_REAL_DATA'` → 返回需要处理；`detail` 解析失败时维持跳过（防御式，不扩大重扫）。
2. 文件头"核心不变量"注释同步补充 NO_REAL_DATA 非终态语义与日志脱敏约定。

**边界收敛（按修复意见第 9 条）**
- 仅 `NO_REAL_DATA` 来源行触发重扫；`consumed` 与其他 `skipped` 原因（`TOMBSTONED`、`SYSTEM_HANDLED_BY_ACTIVE_CONFIG`、`SUPERSEDED_BY_SETTINGS_PAGES`、`NOT_PARSED`）一律不重扫。
- tombstone 的单元级检查发生在 `sourceNeedsProcessing` 之前（`importLegacySources` 主循环内），优先级高于本规则——tombstone 仍为绝对终态。
- 不修改任何旧文件/旧表（原有只读扫描路径未动）。
- 有效新数据到达后走既有写事务：恰好生成一个合法 `custom-*` 分类 + 成员；可恢复缺失成员进 pending、单元 `partial`；第 3+ 次运行幂等（`INSERT OR IGNORE` + 状态行同值 upsert，全库快照零变化）。

**新增测试**（`src/tests/category-legacy-import.spec.ts`，新 describe「NO_REAL_DATA 非终态：同一来源晚到数据重新评估（修复轮）」，3 个 it + 新夹具 `appendDynamicPageRows`）
1. `空 test_game_page → skipped(NO_REAL_DATA) → 同一表出现成员 → 第二次导入恰建 1 个合法 custom-* 分类；第三次幂等；consumed 来源不重扫`
   —— 覆盖：首轮 skipped 断言（单元 + 来源行 + 无分类）；第二轮恰 1 个 `custom-*`（正则校验）+ 成员 + 来源转 `consumed`；第三轮 `dumpAll()` 全库快照严格相等；随后再向同一表追加成员，重跑不吸收（证明未把 consumed 改成每次重扫）。
2. `空 S6 文件 → skipped(NO_REAL_DATA) → 修改同一夹具文件加入成员 → 下次启动成功导入；可恢复缺失成员 → pending + partial → 补齐`
   —— 覆盖：同一临时夹具文件（非新文件）从空数组改为 1 个已入库 + 1 个未入库成员；第二轮建分类、单元 `partial`（不得标最终 imported）、pending 行 reason=`RESOURCE_NOT_FOUND`；资源入库后 `reconcilePendingMembers` 幂等补齐、`partial → imported`；再跑全库零变化。
3. `NO_REAL_DATA 单元后续导入成功再删除 → tombstone 仍为绝对终态，同一来源新增数据不复活`
   —— 覆盖：skipped → 晚到数据导入 → `deleteCategory` → tombstone；随后同一 S5 表新增数据 + 此后才首次出现的 S6 文件均不复活，晚到 S6 来源行记 `skipped(TOMBSTONED)`，成员表保持 0 行。

### 问题二：日志彻底脱敏

**根因**
`category-repository.js` 的 `mapError()` 与 `category-legacy-import.js` 的 8 处 `console.error` 直接输出 `err.message`（可能携带驱动错误码、绝对路径、SQL 文本、驱动原文），其中系统单元/自定义单元失败日志还输出用户可控的 `pageId` / `legacyPageKey`。

**修改位置**
1. `electron/database/category-repository.js` — `mapError(err, logTag)`：改为
   `console.error(\`[CategoryRepo] ${logTag} 失败: ${code}\`)`，其中 `logTag` 为 13 个固定字面量操作标签（`listCategories`…`getLegacySourceEntries`），`code ∈ {DATABASE_ERROR, DATABASE_BUSY}`。不再输出 `err.message` 的任何部分。`PUBLIC_ERROR_CODES` 外部契约（13 个错误码及固定中文文案）未做任何改动。
2. `electron/database/category-legacy-import.js` — 全部 8 处 `console.error` 改造：
   - `recordUnitFailure` catch → `recordUnitFailure 失败: STATE_WRITE_FAILED（将于下次启动重试）`（固定文案）；
   - `importLegacySources` 外层 catch、`processSystemUnit` catch、`processCustomOrAliasUnit` catch、`reconcilePendingMembers` 外层 catch → 只输出受控 reason：`err.bizCode` 先经 `repo.PUBLIC_ERROR_CODES.has()` 白名单校验后才允许输出，否则一律 `IMPORT_ERROR`；
   - `INVALID_LEGACY_ID 记录失败` / `NO_REAL_DATA 记录失败` → 固定文案 `STATE_WRITE_FAILED`；
   - `pending 批处理失败` → 固定文案 `BATCH_ERROR（下次启动重试）`；
   - 系统单元与自定义单元失败日志不再输出 `pageId` / `legacyPageKey`（用户可控内容彻底移出日志）。
3. `electron/main.js` — 第 0.5 步导入块（本轮重写时一并落实）：失败分支只输出受控码 `importResult.code`；catch 只输出固定文案 `[Main] category-legacy-import unexpected failure (will retry on next launch)`，不输出异常原文；成功日志仅计数。

**新增测试**
- `src/tests/category-repository.spec.ts` 新增 it：`(修复轮) 日志脱敏：异常含驱动码/敏感路径/SQL 文本/用户输入 → console.error 全部参数只含固定标签与受控错误码`
  —— `vi.spyOn(console, 'error')`；注入两类异常：① message 含 `SQLITE_CANTOPEN` + `/secret/path.db` + `INSERT INTO ...` SQL 文本（DATABASE_ERROR 路径，经 `createCategory`）；② `code='SQLITE_BUSY'` 且 message 含敏感路径与 `SELECT` 文本（DATABASE_BUSY 路径，经 `getCategory`）。断言：返回值脱敏（code + 固定文案）；`console.error` 恰被调用 2 次；日志含 `createCategory 失败: DATABASE_ERROR` 与 `getCategory 失败: DATABASE_BUSY`；全部日志参数不含 `SQLITE_CANTOPEN` / `SQLITE_BUSY` / `secret` / `path.db` / `INSERT` / `SELECT` / `locked` / 用户输入的 displayName。
- `src/tests/category-legacy-import.spec.ts` — T16 两个既有事务失败 it 内新增 console.error 间谍断言：
  - 单层失败（业务事务回滚 + failed 独立保存成功）：日志含 `[CategoryLegacyImport]` 与 `IMPORT_ERROR`，不含 `injected` / `INSERT` / `category_members` / legacyPageKey；
  - 两层失败（failed 状态写入也失败）：日志含 `STATE_WRITE_FAILED`，不含 `injected` / `INSERT` / `category_legacy_units` / legacyPageKey。
  （注入异常的 message 刻意携带 SQL 片段与正则原文，若实现回退到输出 `err.message` 该断言立即失败。）

### 问题三：allowedResourceTypes 原始输入长度上限 32 → 11

**根因**
`normalizeAllowedResourceTypes()` 的原始数组长度门槛写成 `input.length > 32`，导致 12–32 个元素的输入（即使去重后 ≤11）能进入归一化流程，与"原始输入最多 11"的验收口径不符。

**修改位置**
`electron/database/category-repository.js` — `normalizeAllowedResourceTypes()`：`input.length > 32` → `input.length > 11`，即超过 11 个原始元素立即 `INVALID_INPUT`，不做"先归一/去重再判长"。注释同步。归一化（`canonicalResourceIdentity`）、白名单校验（`identityToTableName`）、去重、未知类型 `INVALID_RESOURCE_TYPE` 语义全部保留。`createCategory` 与 `updateCategory` 共用该入口，两条路径同时生效。

**新增测试**（`src/tests/category-repository.spec.ts`）
`(修复轮) allowedResourceTypes 原始数组长度 >11 → INVALID_INPUT，即使 12 个全是可归一化的合法重复类型`
—— ① `Array(12).fill('game')`（12 个重复合法类型）经 `createCategory` → `INVALID_INPUT`；② 同样 12 元素数组经 `updateCategory` → `INVALID_INPUT`；③ 恰 11 个原始元素（含别名与重复：`game/games/soft/software/manga/image/movie/video/novel/audio/other`）→ 通过并归一去重为 `['games','software','manga','video','novel','audio','other']`；④ `['game','bogus']` → 仍 `INVALID_RESOURCE_TYPE`。

### 问题四：`favorites-deep-link-router.spec.ts` 不稳定

**根因**
`mountWithRouter()` 在每次调用（即每个 it 的计时内）执行 `await import('../components/GenericResourceView.vue')`。该组件依赖树庞大，全量测试运行下首个 it 需为组件转译 + 冷加载买单，逼近默认 5s testTimeout → 约 2/3 的全量运行失败。此外测试用固定 sleep（20ms / 10ms / 0ms）等待异步状态，时序敏感。

**修改位置**
`src/tests/favorites-deep-link-router.spec.ts`（整体重写，Phase-12 断言语义不变）：
1. 组件加载移出单测计时：改为模块级静态 `import GenericResourceView from '../components/GenericResourceView.vue'`（vitest 将 `vi.mock` 工厂提升到所有 import 之前，PageConfigLoader / NotificationService 两个 mock 依然生效）；冷加载发生在文件收集阶段，不再计入任何 it 的超时预算。
2. 移除全部固定 sleep，改为等待显式状态：`vi.waitFor` 等 `vm.showDetailDialog`、`router.currentRoute.value.query` 清理、`notify.toast` 被调用、`sqliteGetPageData` 被调用等确定性信号，配合 `@vue/test-utils` 的 `flushPromises` 清空微任务队列；"恰记一次 view"改为 waitFor 首次出现 → flushPromises → 断言恰为 1。
3. 保留恰好 4 个 it 与全部真实 Router 断言（深链打开详情 + 恰一次 view + query 清理；无 query 不误报；ghost 资源 toast + query 清理；挂载后二次深链 watcher 消费）。未提高全局 testTimeout，未加任何新的固定 sleep。

---

## 二、新增/修改测试计数

| 文件 | 修复前 | 修复后 | 变化 |
|---|---|---|---|
| src/tests/category-legacy-import.spec.ts | 15 it | 18 it | +3（NO_REAL_DATA describe）；T16 两个既有 it 内加日志脱敏断言 |
| src/tests/category-repository.spec.ts | 19 it | 21 it | +2（日志脱敏间谍；12 重复类型上限） |
| src/tests/favorites-deep-link-router.spec.ts | 4 it | 4 it | 数量不变，整体重写去 flaky |

新增 it 合计 +5。上一轮全量为 1402 tests（1401 passed + 1 skipped），本轮预期 **1407 tests，1406 passed，0 failed，1 skipped**，与验收要求一致。

---

## 三、验证结果（如实区分"已运行/未运行"）

### 3.1 沙盒已真实运行

沙盒无法运行 `npm`（第13阶段禁止安装依赖，vitest/vue 工具链不可用），继续采用上一轮建立的 Node 22 `node:sqlite` 适配层对**主进程真实模块**做行为验证（加载的是本轮交付的 `category-repository.js` / `category-legacy-import.js` / `004-category-registry.js` / `category-ids.js` 真实代码）：

- **新增 run-smoke3.js（修复轮专项）：14/14 通过**
  - 修复一（S5）：空表 skipped(NO_REAL_DATA) → 晚到成员第二轮恰建 1 个合法 `custom-*` + 成员、来源转 consumed → 第三轮全库快照零变化 → consumed 来源追加成员不被吸收（4 项）；
  - 修复一（S6）：空文件 skipped → 修改同一文件（1 入库 + 1 未入库）→ partial + pending → reconcile 补齐 → imported → 幂等（3 项）；
  - 修复一（tombstone）：skipped → 导入 → 删除 → tombstone 后 S5 新数据 + 晚到 S6 均不复活、S6 记 skipped(TOMBSTONED)、成员 0 行（1 项）；
  - 修复二：repository DATABASE_ERROR/DATABASE_BUSY 日志恰 2 条、只含固定标签 + 受控码，注入的 SQLITE_CANTOPEN / secret / path.db / INSERT / SELECT / locked / 用户输入全部不外泄（1 项）；legacy-import 单层失败日志含 IMPORT_ERROR、两层失败日志含 STATE_WRITE_FAILED，均不含注入内容/SQL/legacyPageKey；恢复后重发现并导入成功（3 项）；
  - 修复三：12 个重复合法类型 create/update 均 INVALID_INPUT；恰 11 原始元素（含别名/重复）通过并归一去重；未知类型仍拒（2 项）。
- **回归：run-smoke.js 45/45 通过，run-smoke2.js 5/5 通过**（含此前的迁移、CRUD、Unicode、tombstone、事务、pending、分页、test-game 等核心路径——确认修复未破坏既有行为）。
- **node --check**：本轮交付的全部 7 个 JS 文件（main.js、两个 preload、sqlite.js、migrations/index.js、category-legacy-import.js、category-repository.js）语法检查全部通过。
- **行尾字节审计**：逐文件统计 CRLF / 独立 LF ——
  `electron/main.js` 654 CRLF / 0 LF；`electron/preload.js` 342 CRLF / 0 LF；其余 10 个文件均为纯 LF、0 CRLF。12 个文件全部行尾纯净、无混排。
- **双 preload 契约**：`electron/preload.js` 与 `public/preload.js` 的分类 API 集合逐字比对——12 个 API（11 通道 + `onCategoriesChanged`）完全一致。

### 3.2 未运行（需 Codex 在本机执行并复核）

沙盒无依赖环境且不能在用户机器执行命令，以下均**未运行**，请在 `green-resources-manager` 目录执行：

1. 定向测试：
   `npx vitest run src/tests/category-repository.spec.ts src/tests/category-legacy-import.spec.ts src/tests/category-ipc.spec.ts src/tests/category-members.spec.ts src/tests/migration-004-category-registry.spec.ts src/tests/sqlite-page-id-guard.spec.ts src/tests/preload-contract.spec.ts`
2. 修复四稳定性（要求连续 5 次全绿）：
   `for /l %i in (1,1,5) do npx vitest run src/tests/favorites-deep-link-router.spec.ts`
3. 全量两轮：`npm run test:run`（连续执行两次；预期两轮均 1407 tests / 1406 passed / 0 failed / 1 skipped）
4. 构建：`npm run build`
5. 类型检查：`npx tsc --noEmit --pretty false`（允许保留 36 条历史诊断；不得出现新的第13阶段相关诊断。本轮对 .ts 的改动仅限 3 个 spec 文件，未触碰任何 src 运行时类型）
6. `git diff --check`（本轮已彻底统一行尾，预期无空白错误）

---

## 四、Git 与安全约束证据

- 本轮（沙盒与设备两侧）**未执行任何 git 写命令**：无 commit / push / publish / PR；无 reset / checkout / restore / stash / clean。第 1—13 阶段全部未提交修改仍保留在工作树。
- HEAD 应保持 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`、`origin.pushurl=DISABLED`、`push.default=nothing` ——均为上一轮本机验证值；**本轮未复核**（沙盒无法在设备执行命令），请以本机 `git rev-parse HEAD && git config --get remote.origin.pushurl && git config --get push.default` 为准。
- `git diff --check`：**未运行**（同上），预期干净（见 3.1 行尾审计）。
- 未修改 `package.json` / `package-lock.json`；未运行 `npm install` / `npm ci`；未新增或升级任何依赖。
- **真实 SaveData / database.db 本轮未读取、未修改**：全部测试与冒烟均使用沙盒临时目录 + 临时数据库；写回仅覆盖下列 12 个源码/测试文件，不涉及任何 SaveData 路径。

---

## 五、设备端文件状态异常的如实记录（重要）

本轮在写回前发现并处理了一次设备端文件状态往复，如实报告时间线（UTC）：

1. **09:54 暂存快照**：7 个"既有修改文件"（`electron/main.js`、`electron/preload.js`、`public/preload.js`、`electron/database/sqlite.js`、`electron/database/migrations/index.js`、`src/global.d.ts`、`src/tests/preload-contract.spec.ts`）在设备上为**第13阶段之前的原始内容**（如 main.js 24854 字节、migrations/index.js 1686 字节，均无任何 category 引用）；12 个第13阶段**新增**文件完好未动。推测为本地工具的回合级检查点还原（只还原了被修改的既有文件）。
2. **11:58:29–39 设备端批量写入**：上述文件被改回第13阶段实现轮内容（逐文件 mtime 连续递增、大小与实现轮一致）。该写入**并非本会话所为**（本会话该时段没有任何设备写入操作），推测为本地检查点机制的再次还原/重放。
3. **13:00:43–51 本轮写回**：以 11:58 状态的 mtime 作为写入守卫，12/12 文件全部写入成功、0 拒绝。写回内容 = 实现轮全部改动 + 本轮 4 项修复，且**逐文件行尾已统一为原始风格**（main.js 与 electron/preload.js 纯 CRLF，其余纯 LF）。实现轮曾用逐段插入方式产生个别文件 CRLF/LF 混排，这既可能触发 `git diff --check` 噪音，也可能是检查点机制反复还原这些文件的诱因——本轮已消除该隐患。

**当前设备上 12 个文件的最终大小（写回后逐目录复核）：**

| 文件 | 字节 | 行尾 |
|---|---|---|
| electron/main.js | 26650 | CRLF |
| electron/preload.js | 19892 | CRLF |
| public/preload.js | 14743 | LF |
| electron/database/sqlite.js | 54054 | LF |
| electron/database/migrations/index.js | 1777 | LF |
| electron/database/category-legacy-import.js | 41128 | LF |
| electron/database/category-repository.js | 35102 | LF |
| src/global.d.ts | 23661 | LF |
| src/tests/preload-contract.spec.ts | 17931 | LF |
| src/tests/category-legacy-import.spec.ts | 35705 | LF |
| src/tests/category-repository.spec.ts | 17216 | LF |
| src/tests/favorites-deep-link-router.spec.ts | 12711 | LF |

其余第13阶段文件（`category-ids.js`、`004-category-registry.js`、`category-handlers.js`、`src/types/category.ts`、`category-ipc.spec.ts`、`category-members.spec.ts`、`migration-004-category-registry.spec.ts`、`sqlite-page-id-guard.spec.ts`、`helpers/temp-dir.ts`）本轮**未做任何改动**。

---

## 六、未验证事项清单（诚实列出）

1. `npm run test:run` 两轮、`npm run build`、`npx tsc --noEmit`、`git diff --check`、favorites spec 连续 5 次运行——全部未在本轮运行（原因与复核命令见 §3.2、§4）。
2. 3 个 .ts spec 文件无法在沙盒做语法/类型验证（无 tsc / vitest）；已通过人工比对既有 spec 的 API 用法（`vi.waitFor`、`flushPromises`、`vi.spyOn` 均为库内既有模式）控制风险，但**编译与运行以本机为准**。
3. 修复四的"5 次连跑全绿"只能在本机验证；沙盒无法运行 Vue 组件测试。
4. HEAD / pushurl / push.default 本轮未复核（见 §4）。
5. 设备端 11:58 批量写入的确切来源（Codex 检查点还原 or 其他本地机制）无法从沙盒侧证实，仅报告观测事实。

---

## 七、结论

4 项阻断问题全部修复并具备对应自动化测试；行为层已在沙盒以真实主进程模块验证（14 项修复专项 + 50 项回归全部通过）；12 个文件已带守卫写回设备且行尾纯净。等待 Codex 在本机执行 §3.2 的验证序列并重新验收。**未开始第14阶段。**
