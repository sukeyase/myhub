# Round 22C7 Fix1 报告：详情状态域设计事实修正与门禁复核

- 日期：2026-08-17
- 轮次：Round 22C7 Fix1（ACCEPT-024 后的文档修正轮，仅修文档）
- 结论性质：本报告不自行宣称 C7 或 Fix1 已通过；等待 Codex 复验，通过前不得实施 Round 22C8。

## 1. 本轮范围与修改文件清单（本轮实际修改文件清单）

本轮只修文档，禁止修改生产代码、测试、依赖、配置、UI、数据库或 MASTER-PLAN；未实施 useDetailPanelState；未进入 Round 22C8。

本轮实际修改/新建文件（共 2 个已完成，1 个本次新建）：

1. 修改：`deepseek-tasks/results/22-round22c7-design-report.md`（ACCEPT-024 五项阻断的 Fix1 修正版）。
2. 新建：`deepseek-tasks/results/22-round22c7-fix1-report.md`（本文件）。
3. 修改：`deepseek-tasks/CURRENT-STATE.md`（新增 PLAN-023，见 §6）。

除此之外未修改任何文件。生产代码（src/、electron/、public/、scripts/）、测试、依赖、配置、SaveData、pet 冻结区均零改动。

## 2. ACCEPT-024 五项阻断逐项对照

以下每项的“修改后事实”均附实际代码证据（生产文件路径与行号，均为本轮直接复扫生产代码所得，非转述旧报告）。

### 阻断 1：推荐卡 select 真实链路

修改前错误表述（设计报告旧 §3.1 相似推荐行）：

> “RecommendationSection 的 hit action 经 GRV 推荐 action 处理，最终重新进入资源详情或资源动作。”

修改后事实（设计报告 §3.1 相似推荐行、§5 决策 11、§7 测试映射）：

- `RecommendationCard.vue` 点击会 emit `select`：模板 `@click="$emit('select', hit)"`（生产代码实测）。
- `RecommendationSection.vue:50` 将 `select` 继续向父级 emit：`@select="$emit('select', $event)"`（生产代码实测）。
- GRV 当前三处 `RecommendationSection`（文件夹内联 `144-157`、文件夹区 `161-174`、详情区 `260-273`）均未绑定 `@select`，只绑定 `refresh/dismiss/reduce-tag/clear-feedback`（模板实测）。
- 因此 `select` 当前在 GRV 边界被丢弃，不会打开详情，也不会执行资源动作；这不是当前详情打开入口。
- 报告已删除“最终重新进入详情或资源动作”表述。

已将“是否补接推荐选择及其目标行为”列为单独后续决策（§5 决策 11）：本文档轮不得修复生产代码；不得把它暗中塞入 C8 的基础状态提取；若未来补接，必须独立决定资源 hit、文件夹折叠 hit、离线硬盘、StorageBinding guard、资源组 hit 各自行为，并单独验收。

### 阻断 2：showDetail 与 activity 顺序

修改前错误表述（设计报告旧 §3.1 普通资源卡点击行）：

> “先记录资源查看活动（该函数后续 2924-2935），再开详情。”

修改后事实（设计报告 §1、§3.1、§5 决策 5；生产代码 `GenericResourceView.vue:2921-2931` 实测）：

1. `showDetailAndRecordActivity` 先同步调用 `resourcePage.showDetail(item)`（`2922`）。
2. 随后提取 resourceId、resourceType、pageId（`2923-2927`）。
3. 条件完整时调用 `recordActivityFromParts(..., 'view')`（`2928-2930`）。
4. activity Promise 使用 `catch(() => {})`，不阻塞详情打开。
5. activity 失败不会回滚或关闭已经打开的详情。

入口表（§3.1）、执行摘要（§1）、边界建议（§5 决策 5）中所有相反表述均已修正为“先开详情后记活动”。

### 阻断 3：右栏单向同步契约

修改前表述（设计报告旧 §5 决策 6）：

> “controller 通过 onOpen/onClose 或注入 setter 同步”，未说明 onClose 绝不能默认关闭右栏。

修改后事实（设计报告新增 §3.3 方向表 + §5 决策 6）：

| 事件 | 详情状态 | workspace right | 当前结果 |
|---|---|---|---|
| showDetail(item) | 打开并选择 item | watcher 打开右栏（`4203`） | 详情显示 |
| DetailPanel close | closeDetail（`232`→`86-89`） | 不主动关闭右栏 | 右栏保持打开，显示 empty hint（`276`） |
| showEdit | closeDetail 后开编辑（`94-99`） | 不主动关闭右栏 | 详情消失，右栏保持 |
| 删除成功 | closeDetail（`153`） | 不主动关闭右栏 | 详情消失，右栏保持 |
| ResourceActionHandlers 调 closeDetail | 关闭详情（`2604-2608`） | 不主动关闭右栏 | 右栏保持 |
| 右栏 toggle=false | onRightPanelToggle 先写 right=false，再 closeDetail（`4209-4214`） | 关闭 | 两者都关闭 |
| ESC/遮罩关闭右栏 | 进入同一 onRightPanelToggle(false) | 关闭 | 两者都关闭 |
| onRightPanelToggle(true) | 不创建 selectedItem、不自动打开详情 | 打开（`4210`） | 显示已有详情或 empty hint |

C8 建议已明确（§5 决策 6、§6 C8）：基础 controller 的 `close()` 不能默认调用 `setWorkspaceRightOpen(false)`；`open()` 可以通过显式 `onOpened` 回调打开右栏；只有外部 right-panel close 入口负责同时调用 `controller.close()`；不得使用含混的“onOpen/onClose 同步”表述；若未来产品决定 DetailPanel close 同时收起右栏，那属于行为改变，需要单独用户决策和测试，不能在行为保持型 C8 中暗改。

### 阻断 4：异步晚到的实际写入对象

修改前错误表述（设计报告旧 §1、旧 §4）：

> “A 的晚到结果可能写入 B 的 `detailPages`、B 的 `pagesCount` 或错误地写入资源实例”；“A 晚到可污染 B，失败也可能把 B 的字段置空”。

修改后事实（设计报告 §1、§4.1、新增 §4.2；生产代码 watcher `GenericResourceView.vue:4216-4310` 实测）：

1. 全局 UI 串页：A 请求晚到可能覆盖全局 `detailPages`（`4292`），因此当前 B 面板可能显示 A 的图片列表。
2. 旧资源实例过期回写：watcher 闭包捕获发起时 `selectedItem`；A 晚到时，`pagesCount`（`4295-4299`）、`folderVideos`、`videoCount`（`4235-4241`）通常写回 A 对象以及 `items` 中按 A id 找到的 A 实例（`4237-4241`）。
3. 关闭详情后晚到：即使 `selectedItem` 已清空，旧闭包仍持有 A；仍可能写 `detailPages` 或 A 的资源字段（`4235-4244,4295-4299`）。
4. 卸载后晚到：当前 watcher 没有 generation/dispose 门禁；Promise 返回后仍可能执行回调和资源字段写入。
5. 同一资源重新打开：旧 A1 请求与新 A2 请求可能对同一个资源实例和 `detailPages` 产生乱序覆盖。
6. Anime 失败路径：catch 中的 `selectedItem.folderVideos=[]`（`4244`）写入捕获的旧对象；与全局 `detailPages` 串页风险分开描述。

报告中“写入 B 的 pagesCount”“写错 B 实例”等不准确说法已全部删除。

### 阻断 5：C8/C9 边界修正（修正后的精确边界）

修改前表述（设计报告旧 §6 C8 竞态门禁行）：

> “C8 不实现 viewer 请求，但测试先建立 controller 的 open generation/disposed contract，证明后续 loader 可消费”，自相矛盾且无实际 API/消费者定义。

修改后事实（设计报告 §6 C8/C9 重写）：

C8 采用同步基础状态方案，不提前虚构异步 loader API。C8 只允许：

- 新建 `useDetailPanelState.ts`；
- 唯一拥有 `showDetailDialog`、`selectedItem`、`showDetail`、`closeDetail`；
- open A→B 同步替换选择；
- close 清空 open 和 selected item；
- 重复 open/close 行为确定；
- dispose 后状态清理及再次调用的明确语义；
- 与 `useResourceCRUD`/`createResourcePage` 的最小依赖注入；
- open 后显式通知 GRV 打开 workspace right；
- 保留“closeDetail 本身不关闭 right panel”的当前行为；
- 消除 `showDetailModal` 的第二可写真相时，只能使用同一 Ref 或只读 computed 适配，不得复制第二个 boolean。

C8 不需要也不得要求：preview Promise generation；late callback token；图片、CBZ/ZIP、截图加载；Anime folderVideos；`detailPages`；`pagesCount/videoCount`；推荐请求；`currentAlbum/pages/currentPageIndex`；阅读器或播放器；媒体组对话框。

C8 测试只覆盖同步状态和真实行为（初始关闭/null、show 赋值顺序、A→B 替换、close 双清、重复 show/close、dispose、CRUD edit/delete-success 调 close、删除失败不关闭、真实 GRV 卡片点击、真实深链打开、DetailPanel close 后右栏保持并显示 empty hint、right-panel toggle/ESC/遮罩同时关详情、onRightPanelToggle(true) 不凭空创建详情、activity 在 show 之后发起且失败不回滚、文件夹窗口推荐隔离不回归、StorageBinding/ResourceActionHandlers 守卫不变）。

所有 preview 的 A/B 乱序、close 后晚到、dispose 后晚到测试全部归 C9。C9 才负责 preview loader 的 generation/current identity/dispose、A/B `detailPages` 串页、旧 A 资源字段过期回写、close/unmount 后回写、图片目录/archive/截图/Anime/图片设置、`pagesCount/folderVideos/videoCount` 的当前身份校验。

## 3. 设计报告具体修改章节

对 `deepseek-tasks/results/22-round22c7-design-report.md` 的修改：

| 章节 | 修改内容 |
|---|---|
| §1 执行摘要 | 修正异步晚到写入对象表述（全局 detailPages vs 闭包捕获 A 实例）；补充“C8 不虚构异步 loader API”结论 |
| §2.2 右栏、预览和阅读器状态 | workspaceRightOpen 行改写为单向契约；showDetailModal 行补充“同一 Ref 或只读 computed，不得复制第二个 boolean”；detailPages 行明确为全局 UI ref |
| §2.3 资源字段回写 | 明确回写目标为闭包捕获实例及 items 同 id 实例，不写 B 实例 |
| §3.1 打开入口 | 相似推荐行改为“未接通”并给出三处组件证据；普通资源卡点击行修正为“先 showDetail 后记 activity”；右键菜单行修正调用点 2933-2936；深链行补充 consumeValidatedResourceReference 2313-2327 |
| §3.2 关闭入口 | 各关闭入口行补充“不主动关闭右栏”；右栏 toggle 行明确为唯一同时关闭入口 |
| §3.3 右栏单向同步契约（新增） | 八行方向表冻结当前行为 |
| §4.1 预览链与写入点 | 各链的晚到写入目标按真实对象改写 |
| §4.2 异步晚到的实际写入对象（新增） | 六种情况分列（全局 UI 串页/旧实例过期回写/关闭后晚到/卸载后晚到/同资源重开/Anime 失败路径） |
| §4.3 明确判断 | 判断 1/2/4 按真实写入对象修正 |
| §5 边界决策 | 决策 6 重写为精确单向契约；新增决策 11（推荐 select 补接为独立后续决策） |
| §6 C8/C9 | C8 改为同步基础状态方案，删除虚构 generation/callback 契约；明确 C8 允许/不允许/测试范围；C9 边界精确化 |
| §7 测试映射 | 新增 RecommendationCard/RecommendationSection/action-guard 精确映射；补充“无测试证明 GRV 消费推荐 select”“组件 emit 测试不等于端到端入口”“GRV 消费推荐 select 列为单独缺口” |
| §8 验证与安全门禁 | 记录 C7 原轮 4970/0 声明与 ACCEPT-024 实测 4960/10 不一致，以 Codex 实测为准；Fix1 轮实测见本报告 |

## 4. 验证与安全门禁结果（Fix1 轮实测）

### 4.1 环境与后台进程

只读检查：系统 CPU 负载约 4-9%，RAM 剩余约 2.2-3.7GB；既有后台进程（Adobe CC 体验 node.exe PID 21332 起于 13:12、Codex CUA node_repl PID 31612/2868 起于 20:00、DSH web node PID 18624）均未终止、未干预。

### 4.2 门禁实测（真实命令输出）

1. `git status --short`：工作树仍为既有大量用户未提交修改（与历史各轮一致），`deepseek-tasks/` 目录未纳入 git 跟踪；本轮文件仅为 deepseek-tasks 下 2 个修改 + 1 个新建文档，未触碰生产代码/测试。
2. `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
3. 定向测试（逐文件串行，避免有全局 module mock 的重型 GRV 文件盲目并发组合；每文件独立记录）：

| 测试文件 | 结果 |
|---|---|
| src/tests/favorites-deep-link-router.spec.ts | 4 passed / 0 failed，exit 0 |
| src/tests/favorites-detail-panel.spec.ts | 9 passed / 0 failed，exit 0 |
| src/tests/round5b-fix5-folder-window-rec.spec.ts | 4 passed / 0 failed，exit 0 |
| src/tests/media-group-grv-integration.spec.ts | 10 passed / 0 failed，exit 0 |
| src/tests/recommendation-ui/recommendation-action-guard.spec.ts | 18 passed / 0 failed，exit 0 |
| src/tests/recommendation-ui/RecommendationCard.spec.ts | 10 passed / 0 failed，exit 0 |
| src/tests/recommendation-ui/RecommendationSection.spec.ts | 12 passed / 0 failed，exit 0 |
| src/tests/folder-window-album-activity.spec.ts | 12 passed / 0 failed，exit 0 |
| src/tests/round4c-open-with-default-guard.spec.ts | 3 passed / 0 failed，exit 0 |
| src/tests/round22c6-resource-collection.spec.ts | 25 passed / 0 failed，exit 0 |
| 合计 | 10 files / 107 passed / 0 failed |

4. 标准全量 `npm run test:run -- --silent=passed-only`：
   - 第一次（原始结果）：**261 files / 4969 passed / 4 skipped / 1 failed，exit 1**。唯一失败为 `recommendation-performance.spec.ts` PERF-03 严格预算（elapsed 6006.5653ms vs 6000ms 预算，超 6.6ms），属既有性能计时抖动类失败，非本轮引入。
   - 第二次（系统空闲后按原命令复跑一次，依规则记录）：**261 files / 4970 passed / 4 skipped / 0 failed，exit 0**（PERF-03 本次通过）。两次结果均如实保留，未隐藏第一次失败。
5. `npm run build`：exit 0，built in 5.56s；仅既有 Vite/Sass/chunk 警告。
6. `git diff --check`：exit 0；仅既有 LF/CRLF 提示。
7. 本轮无 JS 修改（仅 Markdown），`node --check` 不适用。

### 4.3 Git、数据库与隔离门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`；门禁前后三次实测一致，验收窗口无真实 SaveData 写入（冻结基线三项指纹完全不变）。
- 已知既有测试副作用（如实记录，非本轮引入）：全量套件中 `migration-005-folder-parent-index.spec.ts` M5-12 以默认迁移注册表裸调 `runMigrations(db)`（不传 backupDir），`electron/database/migrations/migration-runner.js:206-208` 按 `path.dirname(db.name)` 解析备份目录，测试库为相对路径时备份文件（`backup-v4-to-v7-<timestamp>.db`，98304 bytes，为小型测试库副本而非真实 446464 bytes 库）落在应用根 `green-resources-manager/Backups/`。本轮两次全量运行各产生一个（20:11:38、20:13:13）；ACCEPT-024 验收窗口（13:31-15:03）期间同样存在同类文件，属既有全量套件的既定副作用，未触碰 `SaveData/database.db` 冻结基线；本报告未删除这些文件（不清理工作树）。
- `pet-data.json` 不存在（未创建）。
- 桌宠冻结区零改动：pet 相关文件 mtime 全部早于本轮（最新为 2026-08-15 00:10），本轮未触碰。
- 无本轮 tmp/bak/orig/rej 调试产物（仅存在历史既有 `results/02-result.md.bak`，非本轮创建）。
- 未安装依赖（未执行 npm install/npm ci；全量运行中的 `pretest:run` 为项目既有 `npm rebuild better-sqlite3`）；未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未终止或修改用户既有后台进程。

## 5. 明确声明

- 本轮未修改任何生产代码或测试（也未修改依赖、配置、UI、数据库或 MASTER-PLAN）。
- 本轮未实施 `useDetailPanelState`，未进入 Round 22C8。
- 本轮仅修改 `deepseek-tasks/results/22-round22c7-design-report.md`、新建 `deepseek-tasks/results/22-round22c7-fix1-report.md`、修改 `deepseek-tasks/CURRENT-STATE.md`（PLAN-023）。
- 本报告不自行宣称 C7 或 Fix1 已通过；ACCEPT-024 五项阻断已在文档层逐项修正（修改前错误表述、修改后事实及代码证据见 §2），但关闭判定由 Codex 复验决定。
- 等待 Codex 复验，通过前不得实施 C8。
