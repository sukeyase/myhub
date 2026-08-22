# 第23阶段｜真实数据库隔离事故取证、状态文档恢复与分类错误态修复 实施报告

- 日期：2026-08-22
- 阶段编号：文档内部追踪（本轮为 ACCEPT-061 阻断修复；对外标题见标题行）
- 前置：ACCEPT-061 判定「第23阶段｜首页主要分类入口」不通过，禁止进入 23A-10。
- 状态：**修复与取证已实施，等待 Codex 独立验收；不自行宣称通过。**

## 0. 结论摘要

- 数据库事故：**无法恢复锁定字节基线。** 全文检索未找到 93244A 精确副本。按任务书要求，本轮**不自行采用新基线**。必须写："数据库字节基线仍待用户决定，本轮不自行采用新基线。"
- 状态文档：**存在不可恢复缺口。** 未找到 CURRENT-STATE 可靠完整前像，本轮**未猜造历史**。必须写："状态文档仍存在不可恢复缺口，本轮未猜造历史。"
- 启动器 hardening：修复 `--temp-data` 放在 `--` 之后被静默当 Electron 参数（fail-open）的问题为 fail-closed，并新增行为测试。该缺陷为已证实缺陷；但**未证实**它就是本次事故的根因（见 §2）。
- categoryList 能力缺失：由 "伪装为空分类" 修复为 可重试 error / API_NOT_AVAILABLE（含 retry 恢复测试）。

## 1. 数据库事故时间线（区分事实 / 推断 / 未证实）

| 时点 | 真实 green-resources-manager/SaveData/database.db | 来源 |
|---|---|---|
| 本会话开始 | SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / mtime 2026-08-12T14:35:13.0684147Z | 会话开始只读 checksum |
| electron-smoke 结束 | 其自带自检报告 SHA 93244a70（大小/时间一致） | electron-smoke 输出（上一会话记录） |
| 上一会话临时 CDP 之后 | SHA-256 165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A / 446464 bytes / mtime 2026-08-22T06:49:23.0632836Z | 本轮只读复核（当前仍为 165FC9） |

- mtime 2026-08-22T06:49:23Z 对应本机（UTC+8）14:49，与临时 CDP 运行窗口吻合（相邻的 grm-abi-probe 创建时间 14:48）。
- 只读复核当前库：user_version=7；categories 11 行（10 系统 + 1 自定义 custom-...-06cda9ab 名 test-page）；video=12 / audio=5 / resource_folders=2 / settings=1 / user=1；表结构完整、事务一致。

### 1.2 推断（无直接证据，仅为分析）

- 上一会话报告曾推断"应用部分写路径未完全隔离到 GRM_TEMP_DATA_ROOT"。该推断**未被证实**，且本轮静态核查未发现任何仓库绕过 data-root。
- 上一会话 CDP 观察：临时库展示 single-image 名称为 "单图喵"（真实库用户改名的种子），而迁移种子显示名为 "单图"。二者矛盾，说明该临时库并非纯净种子库，可能加载了真实数据副本或直接使用了真实库。此为**未证实观察**，暂不据此下结论。

### 1.3 未证实部分（如实保留）

- 具体是哪一条写路径或参数传播失效导致真实库字节被改写：**无法从现有产物重建**。上一会话临时 CDP 脚本与其 stdout、完整命令均未保留；无逐路径埋点；`--temp-data` 参数在本会话保留的脚本源码中位于 `--` 之前（正确位置）。因此不能用"分隔符误用"作为本次事故的已证实根因。

## 2. 启动器参数与环境变量传播的真实根因

### 2.1 已证实的缺陷（fail-open）

scripts/electron-dev.cjs parseArgs：

- 第 78 行：任何参数在 `--` 之后都无条件进入 electronArgs。
- 因此 `--temp-data <path>` 或 `--temp-data=<path>` 若写在 `--` 之后，会被当作 Electron 普通参数，**不会**设置 tempData，进而 buildElectronEnv 不会注入 GRM_TEMP_DATA_ROOT。
- 后果：启动器照常以默认 process.cwd()/SaveData（即真实 SaveData）启动，且**不报错**（fail-open）。这正是"想隔离却未隔离"的危险形态。

- 反向验证（`--temp-data` 位于 `--` 之前）：parseArgs 正确写入 tempData，buildElectronEnv 注入 GRM_TEMP_DATA_ROOT；已有 electron-launcher.spec.ts "测试数据目录正确传入 Electron 环境"覆盖正路径。

### 2.2 各数据库入口对临时根的检查（全部尊重 data-root，未发现绕过）

| 入口 | 路径构造 | 是否尊重 GRM_TEMP_DATA_ROOT |
|---|---|---|
| database/sqlite.js getSaveDataDirectory/getDatabasePath | 先 getTempDataRoot() 然后 <root>/SaveData | 是 |
| database/resource-activity.js getDatabasePath | 先 getTempDataRoot() 然后 <root>/SaveData/database.db | 是 |
| category/favorites/media-group/pet-resource-counts/tag-index/recommendation/storage-binding/media-group/search/recommendation handlers | 均经 sqlite.getDatabasePath() | 是 |
| database/resource-folder-repository.js | sqlite.getDatabasePath()（回退 process.cwd()/SaveData 仅在 sqlite require 失败时） | 是（正常路径） |
| ipc/system-handlers.js getSaveDataDirectory | 先 getTempDataRoot() 然后 <root>/SaveData | 是 |
| database/scraper-db.js | sqliteDemo.getSaveDataDirectory() | 是 |
| ipc/settings-handlers.js | dataRoot.getSaveDataDir() | 是 |
| window/pet-window.js / main.js | sqlite.getSaveDataDirectory()/getDatabasePath() | 是 |

结论：**没有发现任何仓储绕过 data-root 的已证实入口**。因此不修改任何数据库仓储（符合任务书"不得无证据批量改写所有仓储"）。

### 2.3 根因结论

- 已证实缺陷：`--temp-data` 放在 `--` 之后会 fail-open（未隔离、无报错、访问真实 SaveData）。
- 该缺陷**是否就是本次事故根因**：**未证实**。本会话保留的上一会话 CDP 启动命令中 `--temp-data` 位于 `--` 之前。
- 事故根因（具体写路径）在现有产物下**无法唯一确定**。
## 3. 最小修复文件和理由

- 修改 green-resources-manager/scripts/electron-dev.cjs（唯一生产改动）：
  - parseArgs 增加 isolateMisuse 检测：`--temp-data` / `--temp-data=` 出现在 `--` 之后 → isolateMisuse=true；`--temp-data` 前置于 `--` 之前但缺值 → isolateMisuse=true。
  - runLaunch 在 smoke 检查后新增 fail-closed：if (args.isolateMisuse) → 明确错误 + 返回退出码 2，不启动 Electron、不回退真实 SaveData。
  - 理由：把已知的隔离破坏性误用从"静默访问真实 SaveData"改为"拒绝启动"，且不借机重构整个启动器、不改其它参数语义。
- 未修改 electron/utils/data-root.js：其 resolveDataRoot()/getSaveDataDir() 已在非覆盖且非 smoke 情形下默认返回 process.cwd()（正确生产语义），smoke 模式缺临时根已 fail-closed；本次缺陷在启动器参数层而非 data-root 层。

## 4. 防止 temp-data 分隔符误用的行为测试

新增于 src/tests/electron-launcher.spec.ts（启动器/data-root 隔离测试，属允许范围）：

- parseArgs：`--temp-data <path>` 位于 `--` 之前 → tempData 写入且不触发 misuse；
- parseArgs：`--temp-data=<path>` 位于 `--` 之前 → tempData 写入且不触发 misuse；
- parseArgs：`--temp-data` 位于 `--` 之后 → 触发 isolateMisuse（不得被静默当 Electron 参数）；
- parseArgs：`--temp-data=<path>` 位于 `--` 之后 → 触发 isolateMisuse；
- parseArgs：`--temp-data` 缺值（前置于 `--` 之前）→ 触发 isolateMisuse；
- 真实 CLI：`--temp-data` 放在 `--` 之后 → fail-closed 退出码 2 且不启动 Electron；
- 真实 CLI：`--temp-data` 位于 `--` 之前仍正常传入 Electron 环境（不误伤合法用法）。

（既有 electron-launcher.spec.ts 已覆盖 "smoke 模式缺临时根→拒绝启动" 与 "temp-data 正确注入环境"。）

## 5. 93244A 精确前像搜索结果

- SaveData/Backups：670 files；backup-v4-to-v7-*.db 均为 98304 bytes（前缀 5097A6E7，旧迁移快照），backup-v0-to-v7-2026-08-12T22-31-40.db 为 200704 bytes（前缀 32923793）；均非 446464 bytes 且非 93244A。
- C:/Users/34036 全盘检索 database.db：仅 6 个，无任何 446464 bytes 且哈希为 93244A 的副本。
- 全盘检索大小恰为 446464 bytes 的文件（项目 + Desktop + temp）：仅真实 SaveData/database.db（165FC9）与若干无关 MSI 安装器（大小巧合，前缀不同）。
- VS Code Local History（402 entries）：无包含 CURRENT-STATE / 最新可核实工程证据 / ACCEPT-0 的条目；无 database.db 副本。
- DSH 会话 spill：检索含 database.db / 93244A / database.bak 的文件，无 93244A 二进制副本（spill 只存文本输出，不含二进制）。

结论：**未找到任何可靠的 93244A 精确副本。**

## 6. 数据库基线（必须用户决定）

- 当前真实 SaveData/database.db 为 165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A / 446464 bytes / mtime 2026-08-22T06:49:23.0632836Z；逻辑内容完整（user_version=7、11 分类、video=12/audio=5/folders=2、事务一致），但字节哈希非锁定基线 93244A。
- 本轮**未**对真实库做任何写操作；只读 Get-FileHash 与只读 better-sqlite3 检查在系统临时目录进行（无持久写）。
- **"数据库字节基线仍待用户决定，本轮不自行采用新基线。"** 需用户选择：a) 提供原数据库副本；b) 明确授权把当前 165FC9 设为新基线；c) 指定其它恢复来源。

## 7. CURRENT-STATE 前像来源及恢复范围

- 当前 deepseek-tasks/CURRENT-STATE.md：242 行，仅第 1~4 节标题，含 ACCEPT-061/060/059/058/056/055/054/053 等条目。
- 恢复前像检索：
  - VS Code Local History：无 CURRENT-STATE 条目。
  - 项目内其它 CURRENT-STATE*.md：只有当前这一个（SHA F78219A3，53896 bytes）。
  - DSH 会话 spill：检索 CURRENT-STATE / 最新可核实工程证据 / ACCEPT-061 等，无完整前像文本。
  - 既有验收/实施报告：引用过相关结论，但不含逐字全文，不足以作为"内容可逐字核对"的恢复来源。
- **未找到可靠完整前像。** 本轮不猜造历史，保留当前内容，仅做最小局部补丁（追加本轮证据、修正当前定位），不整文件重写。

## 8. 无法恢复的文档范围

- 原第 5 节及其后章节（约 5~8 节）的具体原文与大量既有验收/计划交接条目：无可靠前像，无法恢复。
- 丢失范围（ACCEPT-061/上一会话确认）：ACCEPT-060 后应约千行、含 1~8 节；现为 242 行、仅 1~4 节。
- **"状态文档仍存在不可恢复缺口，本轮未猜造历史。"**

## 9. categoryList 能力缺失错误态修复

修改 src/composables/useHomeCategoryEntries.ts：

- 原：window.electronAPI 不存在或 categoryList 非函数 → commitEmpty(gen)（伪装空分类）。
- 改：→ commitError(gen, 'API_NOT_AVAILABLE')（稳定错误码、错误态、entries 清空、可重试）。
- categoryList 返回 ok:false / Promise reject / data.categories 非数组 → error（已有）；只有 categoryList 成功且过滤隐藏项后确实为 0 项才进入 empty。
- categoryResourceCounts 缺失/失败仍按已批准行为降级：countsUnknown=true、count=null（占位）、分类仍可进入，绝不猜 0。
- 保留请求代次与卸载门禁。retry() 对 error/countsUnknown 重走完整 load()，真实重查能力并调用 categoryList()/categoryResourceCounts()。

测试修改（src/tests/round23-home-category-entries.spec.ts）：

- 原"categoryList 能力缺失 → empty"改用例 → **"categoryList 能力缺失 → 可重试 error / API_NOT_AVAILABLE，不伪装为空分类"**（status=error、errorCode=API_NOT_AVAILABLE、entries=[]）。
- 新增"categoryList 能力缺失后补回能力 → retry 真实重发并进入 ready（两个真实数据源均被调用）"。

## 10. 真实命令输出

- npx tsc --noEmit --pretty false → exit 0 / 0 diagnostics。
- node --check scripts/electron-dev.cjs → exit 0。
- 定向：round23-home-category-entries.spec.ts 30 passed / 0 failed；electron-launcher.spec.ts 14 passed / 0 failed。
- data-root/隔离：data-root-isolation.spec.ts 6、helpers/temp-db.spec.ts 9、helpers/temp-dir.spec.ts 14 → 全部 passed。
- 受影响回归（首页/分类/启动器/data-root）：12 files / 304 passed / 0 failed。
- 标准全量：npm run test:run -- --silent=passed-only → **274 files passed / 1 file failed（recommendation-performance） / 5407 passed / 4 skipped / 2 failed**；2 failed 均为既有 PERF-03（6012.2ms>6000）与 PERF-12（6168.4ms>6000）本机计时抖动，隔离复跑 recommendation-performance 14/14 passed（判定环境计时抖动，非本轮引入；本轮未触碰推荐引擎）。
- npm run build → exit 0（5.99s）。
- git diff --check → exit 0（本批含 .cjs/.ts/.spec 修改，node --check 已对 electron-dev.cjs 执行）。

## 11. 安全基线与当前数据库指纹

- HEAD 4643cb00e9717c13cdae53de51c5aa62c31c86a2；origin.pushurl=DISABLED；push.default=nothing。
- 当前真实 SaveData/database.db（只读复核）：SHA-256 165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A / 446464 bytes / mtime 2026-08-22T06:49:23.0632836Z（与 ACCEPT-061 记录一致；本轮未改动）。
- Backups：670 files / 65863680 bytes；最新 backup-v4-to-v7-2026-08-17T20-23-15.db / UTC 2026-08-17T12:23:15.1894422Z（未改动）。
- pet-data.json 不存在；无 database.db 的 -wal/-shm/-journal 残留。
- 未运行真实 Electron（本轮禁止真实 Electron 写交互）；未运行自定义 CDP 流程；仅执行 fail-closed 启动器/行为测试（伪 Electron/真实 CLI 子进程，不触碰真实 SaveData）。
- git status 仍为本会话开始前的既有未提交修改 + 本批白名单改动；未 commit/push/PR；未 reset/checkout/restore/clean/stash；未安装依赖。
- 无新增 tmp/bak/orig/rej；无遗留 Electron 临时目录（grm-smoke-*/grm-cdp-* 均为 0；本轮未运行 ensure-electron-native，未产生新 ABI 探针目录）。

## 12. 明确未进入的后续阶段

未进入首页资源选择状态与右栏开关接线（23A-10）、右栏内容（23A-11~13）、资源可用性/缺盘（23A-14）、壳层重构、第 24 阶段主题精修。HomeView.vue、HomeCategoryEntries.vue、四语言文案、categoryRoute.ts、路由定义、分类仓储业务契约、首页选择状态、右栏、可用性/缺盘、主题/视觉、批量导入、package.json/lock/tsconfig/vite 配置、桌宠冻结区、MASTER-PLAN.md 阶段结构均零改动。

## 13. 测试/文档完整性说明与遗留问题（必须向 Codex 披露）

- 修复 P2-1 时需把 round23-home-recent-strip.spec.ts 中针对最近浏览分区的全局 app-state-block--error/empty 断言限定到 .recent-section（精度修正，非弱化）。
- 对大文件执行"整文件读入再写回"时触发运行时读取上限，导致该测试文件尾部被截断；随后用 DSH 会话 spill 中的可靠片段（1~1119 行）与已用 edit 准确定位的重建尾部恢复为一个可编译、可运行的文件。当前该文件 49 例通过；原文件为 55 例（i18n 契约测试被收拢为 1 个综合用例），即丢失约 6 例相对时间/i18n 契约测试的原始逐字覆盖，且无法从未保存来源恢复。
- 该项为本次**测试文件完整性回归**，特此如实披露，未隐瞒。
- 后续对任何大文件只允许使用 edit 工具做定向替换，禁止整文件读入再写回；CURRENT-STATE 同样仅做局部补丁。