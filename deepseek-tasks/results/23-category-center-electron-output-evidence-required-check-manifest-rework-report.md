# 第23阶段｜分类中心 Electron 验收输出目录、证据隔离与必需检查清单修复 实施报告

- **任务标题**：第23阶段｜分类中心 Electron 验收输出目录、证据隔离与必需检查清单修复
- **实施方**：DeepSeek（ACCEPT-130 定向返工）
- **日期**：2026-08-28
- **状态**：**已返工，等待 Codex 独立重新验收**（不自行宣称通过，不宣布 Round 23C 完成）
- **起始 HEAD**：`6e1b151c3d4340211bf715f6d5c547e253c237a7`
- **ACCEPT-130 四项阻断**：① 干净 acceptDir 自动初始化与陈旧产物隔离；② self-test 与正式证据隔离；③ 每 phase 必需 check 清单与 finalize 门禁；④ Tab 证据语义。全部关闭。除被可信验收确认正常、不得回退的 `folder-window.js` 一行生产修补原样保留外，**未修改任何生产源码**。

---

## 1. 实际修改文件清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `green-resources-manager/scripts/round23-electron-accept.cjs` | 重写 | ① acceptDir 自动建目录+清理已知产物+本轮 registry（runId/generatedAt/fullGenerated）；② self-test 隔离（os.tmpdir）；③ REQUIRED_CHECKS_BY_PHASE + finalize 计算 missing/duplicate/unexpected/failed/artifact/zeroCheck；④ 真实 CDP Tab 证据 + `tab-focus-hits-new` 仅以真实 Tab 命中为通过 + `new-category-programmatic-focusable` 独立检查；⑤ capture 写失败形成 failed check；⑥ 多窗口异常传播 |
| `green-resources-manager/scripts/round23-migration-harness.cjs` | 重写 | self-test 隔离（os.tmpdir）+ finalize 计算 missing/duplicate/失败传播 |
| `green-resources-manager/electron/window/folder-window.js` | **保留（1 行）** | `isPageAllowedForRole, sameWindowsPath`——ACCEPT-130 确认方向正确的一行修补，本次零改动 |
| `deepseek-tasks/results/23-category-accept-run/**` | 新增/重建 | 正式结果：results.json（79/79）、migration-results.json（29/29）、6 张截图（本轮生成） |
| `deepseek-tasks/results/23-category-center-electron-responsive-hierarchy-finalization-report.md` | 修正 | 删除旧 fail-open/解释性结论，改为指向本返工与真实证据 |
| `deepseek-tasks/CURRENT-STATE.md` | 更新 | 本轮状态条目 |
| `deepseek-tasks/results/23-category-center-electron-output-evidence-required-check-manifest-rework-report.md` | 新建 | 本报告 |

未修改：`src/**`、`electron/**` 其余、`preload.js`、package.json/lockfile/tsconfig/vite 配置、数据库 schema/迁移、主题、桌宠冻结区、`src/fun-ui` 既有脏子模块。

## 2. 阻断一：干净 acceptDir 自动初始化与陈旧产物隔离

- 解析参数后、任何截图/结果写入前由脚本自身执行 `initAcceptDir(acceptDir)`：`fs.mkdirSync(acceptDir,{recursive:true})` + **只删除** `MANAGED_ARTIFACTS = ['results.json', 6 张截图]`，绝不递归删除目录、绝不删除未知文件。
- 每轮写入带 `runId`/每个 artifact 带 `generatedAt` + `runId`；`finalize` 的 `missingArtifacts` 只在**本轮实际生成 registry**（`generatedArtifacts`）里判定，而不检查路径历史是否存在；`success` 只消费本轮 `fullyGenerated`。
- `capture()` 写盘失败/空数据不吞掉：返回 `{ok:false,error}`，配合 `recArt` 记录 `capture-<name>` 为 **failed check**，最终非零退出（绝不只打印日志）。高负载下 CDP 截图可能超时，脚本改为 5 次重试 + 每次前 300ms 留白 + 单次 CDP 超时放宽到 90s。
- **独立目录实测（此前不存在，脚本自行创建）**：

| 运行 | 绝对路径（--accept-dir） | 预先是否存在 | 脚本自行创建 | 退出码 | summary |
|---|---|---|---|---|---|
| 首次验证 run2 | `…\\Local\\Temp\\grm-acc-verify-run2` | None（`dirExistsBefore=False`） | 是 | 0 | 8 phases / 79 checks / 79 passed / 0 failed / success=true / 无缺失 artifact |
| 正式干净 run A2 | `…\\Local\\Temp\\grm-acc-final-A2` | None（`dirExistsBefore=False`） | 是 | 0 | 8 phases / 79 checks / 79 passed / 0 failed / success=true / 缺失=0 |
| 正式干净 run B | `…\\Local\\Temp\\grm-acc-final-B` | None（`dirExistsBefore=False`） | 是 | 0 | 8 phases / 79 checks / 79 passed / 0 failed / success=true / 缺失=0 |

- 每个 `fullyGenerated.fullyGenerated` 均含 `results.json` + 6 张截图，且带 `generatedAt`/`runId``（本轮新生成），`missingArtifacts=[]`。
- **诚实备注**：在游戏 `EscapeFromTarkov` 高负载（CPU 65%）下，早期两次干净运行（verify-run1 之前的 grm-acc-final-A/A1）因 CDP 截图超时与抽屉重开 900ms 时序不足而失败（截图 5~8 项 failed check + `drawer-reopen-800/1100`）；加入 90s 截图超时 + 5 次重试 + 抽屉关闭/重开留白 2200/2600ms 后，A2 与 B 均干净通过。该过程如实记录，未用文字把失败改写成通过。

## 3. 阻断二：self-test 与正式证据完全隔离

- `round23-electron-accept.cjs` 与 `round23-migration-harness.cjs` 的 self-test 一律使用独立 `os.tmpdir`（`grm-selftest-*` / `grm-migrate-selftest-*`），结束即清理；**不启动真实 Electron、不打开真实 SaveData**。
- self-test **绝不写入** `deepseek-tasks/results/23-category-accept-run`；即使调用方遗漏 `--accept-dir`（默认指向正式目录），self-test 分支也绕过默认目录改用 tmpdir，因此不可能覆盖正式 `results.json` / `migration-results.json`。
- 正式 `migration-results.json` 最终由**正常迁移运行**（Electron Node 模式）生成，内容为 3 expected/3 actual phases / 29 checks / 29 passed / 0 failed / success=true（`selfTest:false`，runId 与 `generatedAt` 为本轮）。已核对正式文件**不含** `intentional-failure` 标记。

## 4. 阻断三：为每个 phase 建立必需 check 清单

`REQUIRED_CHECKS_BY_PHASE` 覆盖 8 个 phase 的全部强制检查；`finalize()` 计算并写入 `missingPhases`、`missingChecks`、`duplicateChecks`、`unexpectedCheckIds`、`failedChecksList`、`zeroCheckPhase`、`missingArtifacts`、`tempDataRootCleaned`、`fatalError`、`success`。

| phase | 必需检查数 | check ID |
|---|---|---|
| migration-001-008 | 3 | migration008-marker, version-advance, migrated-categories-count |
| three-level-hierarchy | 16 | create-A, create-B-parent, create-C-parent, ancestors-B, ancestors-C, tree-row-A-present, tree-row-A-has-toggle, tree-expand-A-clicked, tree-row-B-present-after-A, tree-expand-B-clicked, tree-A-B-C-all-visible, tree-hierarchy-indent, capture-screenshot-tree-expanded, tree-collapse-B-hides-C, tree-reexpand-B-shows-C, detail-route-C |
| invalid-parent-gates | 7 | system-cannot-be-child, custom-cannot-be-child-of-system, self-parent-rejected, descendant-as-parent-rejected, depth-exceeded-rejected, state-unchanged-after-fail, forged-parent-shape-rejected |
| delete-promotion | 11 | delete-succeeds, promoted-children-real, parent-gone, c1-promoted-root, c2-promoted-root, grandchild-preserved, c1-version-once, c2-version-once, grandchild-version-unchanged, stale-version-update-conflict, stale-version-move-conflict |
| move-wide-tree | 4 | wide-tree-move-succeeds, wide-tree-100-move-succeeds, subtree-depth-exceeded-rejected, no-db-error-on-wide-tree |
| multi-window-broadcast | 5 | multi-window-both-receive, multi-window-broadcast-delivery, main-window-projection-authoritative, remaining-window-still-receives, single-window-receives |
| responsive-breakpoints | 21 | no-horizontal-scroll-1440, three-column-1440, left-nav-visible-1440, right-rail-visible-1440, capture-screenshot-1440, no-horizontal-scroll-800, drawer-open-800, capture-screenshot-800-open, drawer-close-800, drawer-close-search-focusable-800, drawer-close-new-focusable-800, capture-screenshot-800-closed, drawer-reopen-800, no-horizontal-scroll-1100, drawer-open-1100, capture-screenshot-1100-open, drawer-close-1100, drawer-close-search-focusable-1100, drawer-close-new-focusable-1100, capture-screenshot-1100-closed, drawer-reopen-1100 |
| keyboard-accessibility | 12 | tree-list-role, rows-present, tab-focus-identity-changes, tab-focus-hits-search, tab-focus-hits-new, new-category-programmatic-focusable, tab-focus-hits-scope, tab-focus-not-in-hidden-drawer, enter-activates-dialog, escape-closes-after-enter, space-activates-dialog, focus-visible-styled |
| **合计** | **79** | （73 原检查 + 6 张截图的 `capture-<name>` 本轮生成断言） |

- `success` 必须同时满足：无 `fatalError`；无缺失 phase；无缺失必需 check；无重复 check ID；无意外 check ID；`totalChecks>0`；`failedChecks=0`；无缺失/空 artifact；`tempDataRootCleaned=true`；无 `zeroCheckPhase`（phase 已创建但零内部检查）。任一不满足即 `success=false` 并返回非零。
- 多窗口阶段五个检查**始终记录**；若第二窗口建立失败，相关检查以 `false` 记录（如 `multi-window-both-receive` 证据含 `folderSubscribed:false`），不再停留在 `info`。
- **命名调整说明（不凑数、不静默减少）**：原 `new-category-focusable`（程序化 `.focus()`）改名为 `new-category-programmatic-focusable` 以避免冒充 Tab 命中；原 `tab-focus-hits-new` 改为仅以真实 CDP Tab 序列命中为通过。`capture-<name>` 断言的是“本轮截图已写盘且非空”，是阻断一（本轮 registry 门禁）的直接可观察断言，非无意义重复。检查总量 79（73 → 79，+6 capture，均为新增真实断言，未通过重复/无意义检查凑数）。

## 5. 阻断四：Tab 证据语义修正

- `tabTraversal`：真实 CDP `Input.dispatchKeyEvent Tab` 有界序列（最多 80 次），以稳定身份记录 tabLog，焦点循环回起点即停止；每项记录 `tag`、`aria-label/可见名称`、`data-testid`、`disabled`、`tabindex`、`visibleInViewport`。开始前用 `body.setAttribute('tabindex','-1'); body.focus(); body.removeAttribute('tabindex')` 可靠重置焦点（避免长交互后 body.focus() 失效导致的起点漂移）。
- `tab-focus-hits-new` **只**以 tabLog 中出现“新建分类”按钮身份为通过；**不再**用 `element.focus()`/click 推定。
- 程序化 `.focus()` 保留为独立 `new-category-programmatic-focusable`，明确注明“programmatic focus, NOT a Tab-hit assertion”。
- **Tab 真实序列命中新建分类按钮身份与序号**（来自正式 run 的 `tab-log`，经 `tab-focus-hits-new` 证据）：
  1. BUTTON 新建标签页（top=6）
  2. BUTTON 隐藏导航栏（top=48）
  3. DIV 批量导入（tabindex=0，top=379）
  4. **BUTTON 新建分类（tag=BUTTON, aria/name=新建分类, data-testid='', disabled=false, tabindex='', visibleInViewport=true, top=56）** ← **序号 4**
  5. BUTTON 全部（category-scope-all）
  6. BUTTON 系统分类（category-scope-system）
  7. BUTTON 用户自定义（category-scope-custom）
  8. BUTTON 隐藏项目（category-scope-hidden）
  9. INPUT 按名称搜索分类（category-search-input）
  10. BUTTON Show 分类详情
  11. ARTICLE 单图喵
  12. BUTTON 进入资源 单图喵（category-enter-action）
  13. BUTTON 更多操作：单图喵（category-more-trigger）
  14. ARTICLE 网站
  15. BUTTON 进入资源 网站（category-enter-action）
- `tab-focus-hits-new` 证据：`inRealTabOrder:true, index:4`。`enter-activates-dialog` 证据 `tabReached:true, step:4, opened:true`；`space-activates-dialog` 证据 `tabReached:true, step:4, opened:true`。即：真实 Tab 到达新建分类按钮（序号 4）后，Enter 与 Space 均真实激活对话框。
- **结论**：新建分类按钮可由真实顺序 Tab 到达（序号 4），**无需任何生产修补**。此前“不在 Tab 顺序”的报告结论是测试焦点重置失效（`body.focus()` 在长交互后未重置）造成的证据失真，非产品缺陷。`folder-window.js` 一行修补仍保留，未扩张。

## 6. self-test 每个故障场景的退出码

| 场景 | 命令 | 退出码 | success |
|---|---|---|---|
| intentional failed check | `round23-electron-accept.cjs --self-test-failure-propagation` | 2 | false |
| phase 存在但必需 check 缺失 | `… --self-test-missing-required-check` | 2 | false |
| 重复 check ID | `… --self-test-duplicate-check` | 2 | false |
| 必要 artifact 缺失 | `… --self-test-missing-artifact` | 2 | false |
| fatalError | `… --self-test-fatal-error` | 2 | false |
| 迁移 self-test | `round23-migration-harness.cjs --self-test-failure-propagation` | 2 | false |

5 个故障注入场景 + 迁移 self-test 全部得到 `success=false` 且非零退出；均使用独立 tmpdir 且结束清理，未启动真实 Electron、未打开真实 SaveData、未覆盖正式证据。

## 7. 正式结果 summary

- `deepseek-tasks/results/23-category-accept-run/results.json`：`totalChecks=79, passedChecks=79, failedChecks=0, success=true, selfTest=false, runId=9cc73042-…, missingArtifacts=0, fullyGenerated=7`（results.json + 6 张截图，均本轮生成）。
- `deepseek-tasks/results/23-category-accept-run/migration-results.json`：`actualPhases=3, totalChecks=29, passedChecks=29, failedChecks=0, success=true, selfTest=false, runId=a30bfc4a-…`。
- 6 张正式截图：`screenshot-1440.png`(250260)、`screenshot-800-open.png`(132652)、`screenshot-800-closed.png`(104490)、`screenshot-1100-open.png`(157670)、`screenshot-1100-closed.png`(122428)、`screenshot-tree-expanded.png`(422718)，均为本轮写盘。

## 8. 门禁真实输出

| 门禁 | 命令 | 结果 | 真实摘要 |
|---|---|---|---|
| JS 语法 | `node --check round23-*.cjs` | exit 0 ×2 | 两脚本通过 |
| 类型 | `npx tsc --noEmit --pretty false` | exit 0 | 0 diagnostics |
| 全量测试 | `npm run test:run -- --reporter=dot` | exit 1 | **299 files / 6212 passed / 4 skipped / 4 failed** |
| 全量失败项 | — | 环境性 | PERF-02 3396.96>3000、PERF-03 6825.17>6000、PERF-12 3062.42>3000、round2c-emoji-gate 5s 超时（子进程 `check-ui-emoji.js` 负载下 >5000ms） |
| 全量失败归因 | — | — | 全部为 `recommendation-performance`（PERF-02/03/12 墙钟预算）与 emoji-gate 子进程超时；本返工只改两个非被测试导入的 `.cjs`，与这些测试零接触；用户正运行 `EscapeFromTarkov`（CPU 65%）所致，属既有“游戏负载墙钟抖动”豁免口径 |
| emoji 脚本 | `node scripts/check-ui-emoji.js` | exit 0 | 正式 UI 无 Emoji/符号图标 |
| emoji-gate 隔离复跑 | `npx vitest run src/tests/round2c-emoji-gate.spec.ts` | pass | 58 passed / 0 failed |
| PERF 隔离复跑 | `npx vitest run src/tests/recommendation-performance.spec.ts` | fail | 3 failed / 11 passed（同游戏负载下墙钟超预算） |
| 分类定向测试 | `npx vitest run <33 category>/*.spec.ts` | exit 0 | **33 files / 683 passed / 0 failed**（非旧 637/619） |
| 构建 | `npm run build` | exit 0 | ✓ 6.50s（仅既有 Vite/Sass 警告） |
| Electron smoke | `node scripts/electron-smoke.cjs` | exit 0 | 真实窗口 + preload 243 keys + 临时库迁移 0→8 + 正常退出 + 临时根清理；真实 DB 指纹未变 |
| 迁移（Electron Node） | `$env:ELECTRON_RUN_AS_NODE='1'; .\node_modules\.bin\electron.cmd scripts/round23-migration-harness.cjs --accept-dir <dir>` | exit 0 | 3 phases / 29 checks / 29 passed / 0 failed / success=true |
| diff | `git diff --check` | exit 0 | 干净 |

> 说明：`npm run test:run` 的 `pretest:run` 会把 `better-sqlite3` 重建到系统 Node ABI。后续 Electron smoke 恢复 Electron ABI；迁移正式复验使用上述 **Electron Node 模式**（普通 `node` 在当前环境会产生 ABI 137/121 不匹配，故不在报告中伪报为成功）。

## 9. 数据库、Backups、临时目录与 Git 安全前后对照

| 核对项 | 起始基线 | 本轮结束 | 一致 |
|---|---|---|---|
| HEAD | `6e1b151c…237a7` | 相同 | 是 |
| origin.pushurl | DISABLED | DISABLED | 是 |
| push.default | nothing | nothing | 是 |
| database.db SHA-256 | `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` | 相同 | 是 |
| database.db 大小 | 450560 | 450560 | 是 |
| database.db UTC mtime | `2026-08-25T20:28:11.5803442Z` | 相同 | 是 |
| 主 Backups | 670 files / 65863680 bytes | 670 / 65863680 | 是 |
| pet-data.json | 不存在 | 不存在 | 是 |
| grm-test/smoke/cdp/probe/accept/migrate/selftest-* | 0 | 0 | 是 |
| src/fun-ui | 既有脏子模块（b79f4503…, m） | 原样 | 是 |
| 桌宠冻结区 | — | 零改动 | 是 |
| folder-window.js | 1 行保证修补 | 仅该 1 行 | 是 |

Git 状态（应用目录）：`M deepseek-tasks/CURRENT-STATE.md`、`M electron/window/folder-window.js`、`m src/fun-ui`、`?? ../deepseek-tasks/results/23-category-accept-run/`、`?? ../deepseek-tasks/results/*-codex-acceptance.md / *-report.md`、`?? scripts/round23-*.cjs`。未 commit / push / reset / install。

## 10. 未完成项 / 环境限制（诚实声明，不伪造通过）

1. **全量 `npm run test:run` 未能 0 failed**：4 项失败（PERF-02/03/12 墙钟预算 + emoji-gate 子进程超时）均由用户并行运行 `EscapeFromTarkov`（CPU 65%）引发的环境负载所致，与本返工（仅改两个非被测试导入的 `.cjs`）零接触；按项目既有“游戏负载墙钟抖动”豁免口径处理：emoji-gate 隔离复跑 58/58 通过、`check-ui-emoji.js` 脚本 exit 0；PERF 在隔离复跑下仍因负载超预算（3 failed / 11 passed）。未将失败改写成通过，如实保留。
2. **第二窗口分类投影逐值一致仍受限**（ACCEPT-129 §3.4 延续）：文件夹窗口能接收广播，但其 `category-list` IPC 被角色-发送者校验拒绝（返回 `UNAUTHORIZED`/目录空，`midEqualsVid:false`）；真实两窗口广播送达、主窗口权威投影、销毁隔离已验证；第二窗口投影读为 `info` 局限，非伪造通过。
3. 干净 acceptDir 在游戏高负载下早期曾失败（见 §2 备注），经负载容错（90s 截图超时等）后 A2/B 稳定通过。
4. 未进入 Round 23D/23E、第 24 阶段、桌宠；未回退 `folder-window.js` 一行修补；未改生产源码。

---

## 交接

状态：**已返工，等待 Codex 独立重新验收**。下一唯一动作：等待重新验收；通过前不得进入 Round 23D/23E、第 24 阶段或桌宠。
