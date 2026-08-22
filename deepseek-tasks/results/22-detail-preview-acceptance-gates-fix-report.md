# 第22阶段｜详情预览验收门禁修复与文档一致性 实施报告

- 日期：2026-08-18
- 审计编号：PLAN-029（历史追踪：原实施为 Round 22C9 / PLAN-028；按用户决定，任务主标题使用语义化标题）
- 结论性质：本报告不自行宣称修复已通过；等待 Codex 独立复验。
- 背景：ACCEPT-029 判定“第22阶段｜详情预览异步隔离与过期结果防护”不通过，生产 loader 行为与竞态测试通过，阻断为三类验收门禁。本任务只修复这三类门禁，未修改已通过审查的 loader 生产行为。

## 1. 本轮实际修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/tests/round22c9-preview-request-boundary.spec.ts` | 修改 | 清除 13 处双重类型断言；fieldValue 改收 unknown 并新增 isRecord/primitiveIdOf 安全辅助；新增类型逃逸自扫描门禁 14f/14g；14d 禁用语改用动态拼接模式；头部注释去除禁用短语 |
| `src/components/GenericResourceView.vue` | 修改 | 仅删除约 2187 行的 4 个尾随空格（该空行只含空格），不改变任何生产语义 |
| `deepseek-tasks/results/22-round22c9-report.md` | 修改 | 主标题改语义化、审计编号改 PLAN-028、测试数量改 15+3+5、按事实修正类型逃逸与 diff check 声明 |
| `deepseek-tasks/results/22-detail-preview-acceptance-gates-fix-report.md` | 新建 | 本文件 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 保留 ACCEPT-029 不通过历史；登记 PLAN-029 修复实施等待 Codex 复验（§1/§4/§6/§7/§8）；修正 PLAN-028 条目测试数量 |

未修改：`src/composables/useResourceViewers.ts`（生产 loader 零改动）、useDetailPanelState、useResourceCRUD、createResourcePage、App.vue、useImagePages/useImageCache/useVideoFolder、ResourceActionHandlers、推荐/媒体组/阅读器/播放器、UI/主题/布局/IPC/数据库/依赖/配置/路由、桌宠冻结区、MASTER-PLAN。未新增依赖，未运行 npm install/npm ci。

## 2. 13 处双重类型断言逐项消除

原 13 处 `as unknown as Record<string, unknown>` 全部替换为安全类型守卫辅助函数调用，无一保留为断言：

| 原行 | 原形式 | 修复后 |
|---|---|---|
| 285、290 | `fieldValue(b/a as unknown as Record<string, unknown>, 'pagesCount')` | `fieldValue(b, 'pagesCount')` / `fieldValue(a, 'pagesCount')` |
| 426、427、428 | `fieldValue(separateCurrent/itemsInstance/other as unknown as Record<string, unknown>, 'pagesCount')` | `fieldValue(separateCurrent/itemsInstance/other, 'pagesCount')` |
| 446、478、556、591 | `fieldValue(a as unknown as Record<string, unknown>, 'pagesCount')` | `fieldValue(a, 'pagesCount')` |
| 844、846（原） | `const m2Pages = (m2Item as unknown as Record<string, unknown>)['pagesCount']` 再 `fieldValue(m2Pages as Record<string, unknown>, 'value')` | `expect(fieldValue(m2Item, 'pagesCount')).toBe(3)`（同一辅助函数直接解包 ResourceField） |
| 853、854（原） | 同上（m1） | `expect(fieldValue(m1Item, 'pagesCount')).toBe(5)` |
| 887（原） | `const selected = vm.selectedItem as unknown as Record<string, unknown>` | `const selected = vm.selectedItem`，字段读取改 `fieldValue(selected, 'folderVideos'/'videoCount')` |
| 895（原） | `const fvItem = (a1Item as unknown as Record<string, unknown>)['folderVideos']` | `const fvItem = fieldValue(a1Item, 'folderVideos')` |

附带清理：B1/B2 中三处 `(i.id as { value: string }).value ?? i.id` 改为 `primitiveIdOf(i)`（同一安全辅助函数），GRV 集成测试对 vm.selectedItem / items 实例字段的读取统一经过安全辅助函数，不再直接断言或双重断言。全部原有 deferred-Promise 行为断言保持不变（仅读取方式变化，断言值与顺序一致）。

## 3. 新类型守卫与测试辅助函数的真实类型

``ts
/** 类型守卫：普通对象记录（真实类型收窄，不使用断言）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

/** 安全读取字段原始值（isRecord 收窄 + in 操作符收窄，不使用断言）。
 *  ResourceField 形态（含 value 键的对象）自动解包为原始值。 */
function fieldValue(item: unknown, key: string): unknown {
  if (!isRecord(item)) return undefined
  const raw = item[key]
  if (raw !== null && typeof raw === 'object' && 'value' in raw) return raw['value']
  return raw
}

/** 权威 id 原始值（与 loader/既有测试同一提取规则；null/undefined 归一为空串）。 */
function primitiveIdOf(item: unknown): string {
  const id = fieldValue(item, 'id')
  return id === undefined || id === null ? '' : String(id)
}
``

- `isRecord` 是真实类型谓词（type predicate），对 unknown 安全收窄为 `Record<string, unknown>`，无断言。
- `fieldValue` 内部用 `typeof raw === 'object' && 'value' in raw` 触发 TS 的 in 操作符收窄（`object & Record<'value', unknown>`），`raw['value']` 直接可索引，无断言。
- `primitiveIdOf` 复用 fieldValue 提取权威 id（ResourceField 自动解包），与生产/既有测试的提取规则一致。
- 无 any、无 as any、无其他双重断言、无 @ts-ignore、无 @ts-nocheck、无虚假 interface。

## 4. 类型逃逸自扫描门禁（14f/14g）

### 4.1 扫描范围与模式

- 范围：`src/composables/useResourceViewers.ts` 与 `src/tests/round22c9-preview-request-boundary.spec.ts`（本测试文件自身）。
- 禁止模式：`as unknown as`、`as any`、`: any`、`@ts-ignore`、`@ts-nocheck`。

### 4.2 如何避免匹配自身

- 五个检测模式全部动态拼接：`'as ' + 'unknown ' + 'as '`、`'as ' + 'any'`、`':' + ' any'`、`'@' + 'ts-ignore'`、`'@' + 'ts-nocheck'`。禁用短语不以连续字面量出现在门禁源码中，因此 includes 扫描不会命中门禁自身的拼接语句。
- 头部注释与 14d 断言全部改写，注释与断言中不再出现禁用短语；14d 对 loader 的检查同样使用动态模式变量。
- 门禁用 includes 子串匹配（非正则字面量），从根源避免“正则字面量自身含禁用文本”的误报。

### 4.3 正反例证据（14g）

- 命中（人工构造，全部运行时拼接）：`'const v = obj ' + PATTERN_AS_UNKNOWN_AS + 'Record<string, unknown>'` 命中 as unknown as；`'const v = obj ' + PATTERN_AS_ANY` 命中 as any；`'function f(v' + PATTERN_COLON_ANY + '): void {}'` 命中 : any；`'// ' + PATTERN_TS_IGNORE` 与 `'// ' + PATTERN_TS_NOCHECK` 分别命中 @ts-ignore / @ts-nocheck。
- 不命中（安全类型守卫代码，与生产/测试使用的收窄一致）：isRecord/fieldValue 守卫、`key in item` 收窄、字段索引读取——全部 `toEqual([])`。
- 零命中（14f）：两文件对五类模式均 `toEqual([])`。

### 4.4 rg 独立扫描（真实 ripgrep，任务要求 1）

- 工具：`C:\Users\34036\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules\@vscode\ripgrep-win32-x64\bin\rg.exe`（npm 全局安装的 ripgrep；pwsh PATH 无 rg，故用真实 rg.exe）。
- 命令逐类执行：`rg -n --no-heading "as unknown as" / "as any" / ": any" / "@ts-ignore" / "@ts-nocheck"` 作用于两文件。
- 结果：五类均零输出、退出码 1（rg 无匹配约定码）——两文件零命中。

## 5. GenericResourceView 空白字符修复与 diff check 原始结果

- 原状：`GenericResourceView.vue` 约 2187 行为只含 4 个空格的新增空行（`"    "`）；默认配置全树 `git diff --check` 与正确路径 scoped 检查均 exit 2，仅命中该行（原实施报告 scoped 声称 exit 0 系路径缺 `green-resources-manager/` 前缀导致空通过，已在报告修正）。
- 修复：仅把该空行的 4 个空格删除（变为真正空行），未改动任何其他字符、未格式化整个文件、未改变任何生产语义。
- 修复后原始结果：
  - scoped（正确路径 `green-resources-manager/src/components/GenericResourceView.vue`）：exit 0。
  - 本轮三代码文件 scoped：exit 0。
  - 全树 `git diff --check`：exit 0，0 个 flagged 文件（默认配置下全树此前唯一命中即 GRV:2187，现为 0）。
  - 说明：`git -c core.autocrlf=false diff --check` 会显示本工作树跨阶段未提交修改中 CRLF 行尾与索引 LF 不一致的既有文件（如 SaveManager.ts，mtime 2026-08-11），属行尾规范化提示而非真实尾随空格，且非本轮产生；默认配置（任务要求的 `git diff --check`）已 exit 0。

## 6. 验证与重新运行统计（本轮实际结果）

### 6.1 TypeScript

`npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。

### 6.2 详情预览边界测试（修改后）

`npx vitest run src/tests/round22c9-preview-request-boundary.spec.ts`：1 file / **25 passed** / 0 failed。
- 真实组成：15 个 loader 单元测试（1～12、13a、13b、13c）+ 3 个真实 GRV 集成测试（B1/B2/B3）+ 7 个源码所有权门禁（14a～14e + 新增 14f/14g 自扫描）。
- 原 23 例全部保留且行为断言未降低（仅读取方式由双重断言改为安全辅助函数），新增 14f/14g 2 例。

### 6.3 C8 详情状态测试

`round22c8-detail-panel-state.spec.ts`：31/31 passed（未降低）。

### 6.4 原 15 文件定向回归

`npx vitest run`（round22c9、round22c8、round22c6-resource-collection、favorites-deep-link-router、favorites-detail-panel、round5b-fix5-folder-window-rec、media-group-grv-integration、search-resource-action-deep-link、search-authoritative-identity、folder-window-album-activity、round4c-open-with-default-guard、media-playback-entry-guard、recommendation-ui/recommendation-action-guard、round5a-cover-migration、round5b-screenshot-safety）：**15 files / 251 passed / 0 failed**（较原 249 增加 2 例为新增 14f/14g）。

### 6.5 标准全量 `npm run test:run -- --silent=passed-only`

- 本轮首次运行：**263 files / 5026 passed / 4 skipped / 0 failed，exit 0，69.46s**（无 PERF 抖动，262 既有 + 1 新增测试文件；5024 基线 + 新增 2 例）。
- 263 = 既有 262 + 1 个详情预览边界测试文件；5026 = 5024 + 14f/14g。

### 6.6 Build

`npm run build`：exit 0，901 modules transformed，built in 7.67s；仅既有 Vite/Sass/prism 警告。

### 6.7 静态门禁与 node --check

- `git diff --check`（scoped 正确路径 + 全树）：均 exit 0（见 §5）。
- 本轮无 JavaScript 修改（仅 .ts/.vue/.md），`node --check` 不适用。

## 7. PLAN-028 / PLAN-029 与语义标题统一

- `PLAN-027` 已由“后续小阶段标题语义化”文档决策占用，本任务及原实施均不得复用；原实施审计编号为 `PLAN-028`（历史追踪 Round 22C9），本修复任务审计编号为 `PLAN-029`。
- `22-round22c9-report.md` 主标题已改为语义化标题“第22阶段｜详情预览异步隔离与过期结果防护”，Round 22C9 仅保留为历史追踪备注；轮次/文件表/§9 的 PLAN-027 已改为 PLAN-028。
- 测试数量统一为：原 23 例 = 15 loader 单元（1～12、13a、13b、13c）+ 3 真实 GRV 集成 + 5 源码所有权门禁；修复后 25 例（+14f/14g）。
- CURRENT-STATE 保留 ACCEPT-029 不通过的历史事实（§4/§8），并登记本 PLAN-029 修复实施等待 Codex 复验。

## 8. Git、数据库、Backups、pet-data 与桌宠安全结果

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`（green-resources-manager 应用目录下）：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，全部测试与 Build 前后一致（测试只用内存/typed mock，不访问真实 SaveData）。
- 应用根 `Backups/`：670 个文件、65863680 bytes；最新文件 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC mtime `2026-08-17T12:23:15.1894422Z`）——全量与定向测试后均不变，未新增/改写备份。
- 所有已知位置（应用与仓库根、SaveData/Settings 与 SaveData 下）`pet-data.json` 均不存在。
- 桌宠冻结区零改动：shared/pet-layout.json、electron/window/pet-window.js、electron/preload/pet-preload.js、src/config/petActivity.ts、src/components/pet/**、src/composables/pet/** mtime 均停留在 2026-08-10～2026-08-14，早于本轮。
- 无本轮 tmp/bak/orig/rej 调试产物（应用目录递归扫描 0 个）。
- 未安装依赖、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash、未删除或改写既有 670 个备份。

## 9. 明确声明

- 本报告不自行宣称修复已通过；等待 Codex 独立复验。
- `src/composables/useResourceViewers.ts` 生产行为零改动（mtime 保持 2026-08-17T18:16Z，未触碰）；useDetailPanelState、useResourceCRUD、createResourcePage、App.vue、查看器/播放器、推荐、媒体组、UI、主题、IPC、数据库、桌宠均未修改。
- GenericResourceView.vue 仅删除约 2187 行的 4 个尾随空格，未改变任何生产语义。
- 未进入查看器会话收口、推荐、媒体组、UI/主题/布局/IPC/数据库/App.vue/桌宠范围；未进入第 23 阶段。
- 测试未访问真实 SaveData、未向应用根 Backups 写入；deferred-Promise 均由测试精确控制 resolve/reject 顺序；无 any / as any / 其他双重断言 / @ts-ignore / @ts-nocheck / 虚假 interface。
