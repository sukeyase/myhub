# 第23阶段｜首页收藏请求与跨窗口重载竞态修复 — 实施报告

- 语义任务标题：第23阶段｜首页收藏请求与跨窗口重载竞态修复
- 对应子阶段：23A-07 的 ACCEPT-057 修复轮
- 实施日期：2026-08-22
- 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。** 重新验收通过前不得进入「第23阶段｜首页资源包预览与真实数据接线」（23A-08）。
- 验收依据：`deepseek-tasks/results/23-home-favorite-grid-codex-acceptance.md`（ACCEPT-057，结论不通过，两个阻断）。
- 前置：23A-07「首页收藏资源陈列」已实施（`results/23-home-favorite-grid-report.md`），被 ACCEPT-057 判不通过。

---

## 1. ACCEPT-057 两个阻断的逐项修复

### 阻断一：pending 与资源实例重载竞态

**根因（原 `HomeResourceCard.vue`）：**
- `resetFavState()`（原 108-110 行）在同步收藏状态时无条件执行 `pending.value = false`；
- `props.entry.resource` watcher（原 114-117 行）在资源实例被广播重载替换时调用 `resetFavState()`；
- `useFavorites` 收到 `isFavorite === true` 广播后 300ms 防抖整体重载，`HomeFavoriteGrid` 为同一身份构造新的 `entry/resource` 实例；
- 因此原收藏请求尚未 settle 时就触发 watcher → 提前解除 pending、重新启用按钮 → 用户可再次点击；而原请求晚到后又无条件把旧 `outcome.isFavorite` 写入本地 `favState`，可能覆盖新实例的权威状态。

**修复（仅改 `src/components/home/HomeResourceCard.vue`）：**
1. **拆分职责**：删除 `resetFavState()` 中清 pending 的副作用；改为 `syncFavStateFromCurrent()`（只 `favState.value = isResourceFavorited(props.entry.resource)`，**绝不清除 pending**）。资源实例刷新只同步当前实例的权威收藏显示，不干扰在途请求的 pending。
2. **请求令牌 + 资源实例版本门禁**：新增模块级 `let requestToken = 0`。`handleFavorite()` 开始时 `const resource = props.entry.resource`（捕获本次操作绑定的资源实例作为“资源版本”），`pending.value = true`，`const token = ++requestToken`。
3. **settle 时按是否替换分支**：
   - 成功：`favState.value = props.entry.resource === resource ? outcome.isFavorite : isResourceFavorited(props.entry.resource)`——实例未变则保持 commit-after-success（采用服务确认的 outcome）；实例已被同身份广播重载替换则**绝不把旧 outcome 覆盖到新实例状态**，改读当前资源实例的已提交状态。
   - 失败：`if (props.entry.resource !== resource) favState.value = isResourceFavorited(props.entry.resource)`——未替换则保持原已提交状态（toast 由服务统一发出，未吞掉）；已替换则也不把新实例状态回滚，改读当前实例已提交状态。
4. **pending 生命周期**：`pending` 只在 `finally` 中、且仅当 `token === requestToken` 时结束（`pending.value = false`）。资源实例替换不触发 pending 结束；pending 持续到发起它的请求真正 settle。
5. **保留 resource watcher（不删除）**：广播重载后仍同步当前资源实例状态（满足“不得通过删除 watcher 掩盖问题”）。
6. **未改** `favoriteService` 队列/广播/IPC；未访问 `favoriteSet`/`electronAPI`；未加乐观假状态；未吞服务失败 toast；未降按钮可访问性/事件阻止/卡片选择/封面/响应式行为。

真实时序：
1. 点击取消收藏 → `resource = props.entry.resource`（实例 A，已收藏 true），`pending=true`，`toggleFavorite(A)` 发起（favoriteSet 挂起）。
2. 广播 `isFavorite=true` → 300ms 防抖重载 → grid 用同 key 新构造 `resource` 实例 B（已收藏 true，来自重载前 DB 状态）→ `props.entry.resource` watcher 触发 `syncFavStateFromCurrent()` → `favState = isResourceFavorited(B) = true`，但 `pending` 保持 true。
3. 按钮仍 `disabled` + `aria-busy="true"`；再次点击被 `if (pending.value) return` 拦截，不产生第二次 `toggleFavorite`/`favoriteSet`。
4. 旧请求 settle（成功，`outcome.isFavorite = false`）：`props.entry.resource === resource` 为 false（A≠B）→ `favState = isResourceFavorited(props.entry.resource) = true`，旧 false **未**覆盖新实例 true 状态。
5. `finally`：`token === requestToken` → `pending = false`（pending 正常结束）。

### 阻断二：调试文件遗留 `diffcheck.txt`

- 精确路径：`C:\Users\34036\Desktop\codex\GreenResourcesManager\diffcheck.txt`（项目根，非应用目录）。
- 删除前核实：存在；size=23418 bytes；creation time `2026-08-21T15:16:05.5075886Z`；last write `2026-08-21T15:16:05.7896453Z`；内容为上一轮把 `git diff --check` 输出重定向到文件后的 PowerShell 诊断（首行为 `git : warning: in the working copy of '.gitignore', LF will be replaced by CRLF ...` 与 `git diff --check > diffcheck.txt 2>&1` 命令行片段），确认为调试产物、非正式交付物。
- 删除方式：`Remove-Item -LiteralPath <精确路径> -Force`；**未使用** `git clean`、通配符、递归删除；未影响任何其它既有未跟踪文件。
- 删除后：`Test-Path` 返回 `False`（已不存在）。

---

## 2. 修改文件清单

| 文件 | 类型 | 职责 |
|---|---|---|
| `green-resources-manager/src/components/home/HomeResourceCard.vue` | 修改 | 修复 pending/资源实例替换/晚到结果竞态：`syncFavStateFromCurrent` 只同步显示不清 pending；`requestToken` 令牌 + `resource` 实例版本门禁；settle 按是否替换分支；pending 只在发起请求 settle 后结束。 |
| `green-resources-manager/src/tests/round23-home-favorite-grid.spec.ts` | 修改 | 保留原 23 例，新增 2 例 ACCEPT-057 回归（`AC.CD.1` 资源替换竞态、`AC.CD.2` 无替换普通成功控制）。总计 25 例。 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 局部增量更新（见 §8）。 |
| `deepseek-tasks/results/23-home-favorite-card-reload-race-fix-report.md` | 新增 | 本报告。 |
| `diffcheck.txt`（项目根） | 删除 | 阻断二的调试产物，已精确删除。 |

**未修改**：`HomeFavoriteGrid.vue`、`HomeView.vue`、`useFavorites.ts`、`favoriteService.ts`、`FavoritesView.vue`、`MediaCard.vue`、`ResourceCard.vue`、`App.vue`、`GenericResourceView.vue`、四语言文案、IPC/preload/Electron 主进程、数据库/迁移/仓储、package.json/锁文件/tsconfig/测试配置、主题、资源包、分类、右栏、桌宠冻结区、`MASTER-PLAN.md`。

---

## 3. 新增回归测试的 deferred 操作顺序

**AC.CD.1（资源替换竞态）**：
1. `installApi()` + `favoriteSet.mockReturnValueOnce(d.promise)`（favoriteSet 返回未完成 Promise）。
2. `mount(HomeResourceCard, { entry: makeEntry(...) })`（已收藏，key `games::games::g1`，resource isFavorite=true）。
3. 断言初始 `aria-pressed=true`。
4. 点击收藏按钮 → `favoriteSet` 调用 1 次；断言 `disabled` 存在、`aria-busy=true`（pending 中）。
5. **请求未完成时** `w.setProps({ entry: { ...entry, resource: newResource } })`（同一 key、新的已收藏 resource 实例，模拟 favorite=true 广播后防抖重载）。
6. 断言替换后按钮仍 `disabled`、`aria-busy=true`（pending 未被 watcher 解除）。
7. 再次 `trigger('click')` → 断言 `favoriteSet` 调用次数仍为 1（不产生第二次 toggleFavorite/favoriteSet）。
8. `d.resolve({ ok: true })` 让旧请求返回 `isFavorite=false`（服务在 `favoriteSet` 成功后返回 `{ isFavorite: false }`）。
9. `await flushPromises()` → 断言 `aria-busy=false`、`disabled` 不存在（pending 正常结束）。
10. 断言旧 false **没有**覆盖新实例已收藏 true：`aria-pressed=true`、class 含 `home-resource-card__favorite--on`（即仍 star-filled 态）。

**AC.CD.2（无替换控制）**：
1. `installApi()` + `favoriteSet.mockReturnValueOnce(d.promise)`。
2. `mount(HomeResourceCard, { entry: makeEntry(...) })`（已收藏）。
3. 断言初始 `aria-pressed=true`。
4. 点击收藏按钮 → `favoriteSet` 1 次；断言 `aria-busy=true`。
5. 不替换 resource；`d.resolve({ ok: true })`。
6. `await flushPromises()` → 断言 `aria-pressed=false`（按服务确认的 outcome=false 更新）、class **不**含 `home-resource-card__favorite--on`、`aria-busy=false`。说明普通成功路径仍按 outcome 更新。

这两个测试直接挂载 `HomeResourceCard` 以精确控制 props（未在生产代码加测试专用接口）。

---

## 4. 测试命令与精确结果

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | **exit 0 / 0 diagnostics** |
| `npx vitest run src/tests/round23-home-favorite-grid.spec.ts --silent=passed-only` | **1 file / 25 passed / 0 failed**（原 23 + 新增 2） |
| 收藏相关回归（5 files：round23-home-favorite-grid、favorites-view-sync、favorite-service、favorite-set-update、favorites-ipc） | **5 files / 76 passed / 0 failed** |
| `npm run test:run -- --silent=passed-only`（标准全量） | **273 files / 272 passed / 1 failed file**（失败文件仅为 `recommendation-performance.spec.ts` 的 PERF-12 严格计时预算，见下） |
| 隔离 `npx vitest run src/tests/recommendation-performance.spec.ts` | **2 failed / 12 passed**（PERF-03 / PERF-12 计时预算超限，本机机器速度所致） |
| 受控全量 `npm run test:run -- --maxWorkers=1 --silent=passed-only` | **273 files / 272 passed / 1 failed file**（同样仅为 recommendation-performance：PERF-03=9341ms>6000、PERF-12=14124ms>预算） |
| `npm run build` | **exit 0；931 modules；`✓ built in 5.87s`** |
| `git diff --check` | **exit 0**（仅既有 LF→CRLF warning） |
| `node --check`（本轮新增/修改 JS） | **不适用**（本轮仅修改 `.vue`、`.ts` 与 Markdown；无 `.js` 变更） |
| `node scripts/electron-smoke.cjs` | **PASS**（app-ready/db-ready/window-created/page-loaded；preload 235 键；真实 DB 三项指纹前后不变；临时数据根已清理；退出码 0） |
| `npm rebuild better-sqlite3`（恢复 Node ABI） | **exit 0**（`rebuilt dependencies successfully`） |
| 恢复后重跑 `npx vitest run src/tests/round23-home-favorite-grid.spec.ts` | **1 file / 25 passed / 0 failed** |

**关于全量非 0 failed 的说明（机器速度，非本批引入）**：
- 标准全量与受控全量（maxWorkers=1）均仅剩 `recommendation-performance.spec.ts` 因**严格计时预算在本机被机器速度超出**而失败（1万<1000ms / 5万<3000ms / 10万<6000ms）。该性能测试在历史各阶段被反复记录为机器/计时抖动（ACCEPT-034/035/044/048/049/050/051 判例），与本轮无关。
- **本轮零修改推荐引擎、数据库、仓储或任何性能路径**；仅修改 `HomeResourceCard.vue` 的竞态门禁与收藏网格测试。故 recommendation-performance 的失败系本机机器速度的既有环境限制，非本批引入。
- 除该文件外，标准全量/受控全量其余 **272 files 全部 passed**，包括本轮新增的 2 例回归与全部收藏相关回归。

---

## 5. 真实 Electron 验证

- `node scripts/electron-smoke.cjs`：PASS。真实 Electron 以生产模式加载 `dist` 构建产物，使用独立临时数据根；捕获 `app-ready / db-ready / window-created / page-loaded`；无致命标记；preload 关键 API 注入 235 键；真实 `SaveData/database.db` SHA-256、大小、mtime 前后不变；临时数据目录已清理；应用正常退出（code 0）。
- Electron smoke 后 `npm rebuild better-sqlite3` 恢复 Node ABI（exit 0，better-sqlite3 内存探针通过），随后重跑收藏网格定向测试 25/25 通过。

---

## 6. Git、数据库、Backups、SaveData、pet-data 与桌宠安全核对

| 项 | 值（本轮前后一致） |
|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` 不变 |
| origin.pushurl | `DISABLED` |
| push.default | `nothing` |
| 真实 database.db SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` 不变 |
| 真实 database.db size | 446464 bytes 不变 |
| 真实 database.db UTC mtime | `2026-08-12T14:35:13.0684147Z` 不变 |
| Backups | 670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db` / mtime `2026-08-17T12:23:15.1894422Z` 不变 |
| pet-data.json | 不存在（完成后仍不存在） |
| 桌宠冻结区 | 本轮零改动 |
| diffcheck.txt | 已删除（Test-Path False） |
| 新增 tmp/bak/orig/rej/日志/调试产物 | 无（本轮产生的临时输出文件已全部清理，仓库无残留） |
| commit / push / publish / PR / reset / checkout / restore / clean / stash / 依赖安装 | 全部未执行 |
| 真实 SaveData / 真实 Backups / 真实数据库 | 测试仅用 mock / 内存 + 独立临时数据根，零访问真实数据 |

---

## 7. 已知限制

- **受控全量非 0 failed**：本机因 recommendation-performance 严格计时预算被机器速度超出而无法达到 0 failed；该文件与本轮零相关（见 §4）。
- **pending/资源版本门禁**仅作用于 `HomeResourceCard` 单卡；`useFavorites`/`favoriteService` 的队列与广播语义保持原样，未扩大改动面。
- **资源替换后的显示**：当实例被替换且旧请求 settle 时，以当前 resource 实例的已提交状态为准；若后续出现新的 false 广播，useFavorites 会按 `(canonicalType,id)` 精确移除该卡（既有语义，未改动）。

---

## 8. 明确声明

本轮**未**实施「第23阶段｜首页资源包预览与真实数据接线」（23A-08），**未**触及资源包、主要分类、右栏、收藏服务、`useFavorites`、IPC、preload、Electron 主进程、数据库/迁移/仓储、主题、桌宠与 macOS 逻辑。`HomeFavoriteGrid.vue`、`HomeView.vue`、`useFavorites.ts`、`favoriteService.ts`、`FavoritesView.vue`、`MediaCard.vue`、`ResourceCard.vue`、`App.vue`、`GenericResourceView.vue`、四语言文案与 `MASTER-PLAN.md` 均未修改。

已完成，等待 Codex 重新验收。