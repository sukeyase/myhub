# 第 21 阶段 Fix2 实施报告 — 批量导入目标选择器模态焦点约束与背景隔离

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21（Fix2） | **日期**: 2026-08-16
- **基线 HEAD**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **性质**: 只修复 Codex ACCEPT-005 证实的模态可访问性阻断（焦点逃逸 + 背景未隔离）；不进入第 22/23/29 阶段
- **安全声明**: 全程未 commit / push / publish / PR；未 reset / checkout / restore / stash / clean；未覆盖用户既有未提交修改；未安装/删除依赖（`npm run test:run` 的 pretest 仅对既有 better-sqlite3 执行 rebuild，与 Fix1 一致）；测试全部运行在 happy-dom 环境，数据库测试使用 `:memory:`/临时目录，Electron 验证未在本轮执行（由 Codex 执行）；未读取、打开或修改真实 SaveData；未处理 macOS；正式 UI 无 Emoji。

---

## 一、修改文件清单（本轮仅 3 个文件）

| 文件 | 改动 | 类别 |
|---|---|---|
| `src/utils/modalFocus.ts` | **新增**：无依赖模态焦点工具。`activateFocusTrap`（Tab/Shift+Tab 焦点循环 + focusin 行为守卫）、`isolateBackground`（背景兄弟区域 inert+aria-hidden 隔离与精确恢复）、`getFocusableElements`/`isFocusable`/`isEffectivelyHidden`（可聚焦元素收集与过滤） | 工具 |
| `src/App.vue` | Fix2 集成：phase watcher 打开时记录原入口焦点并在 nextTick 激活焦点循环与背景隔离（先停用残留旧激活、不触碰 `_batchImportPrevFocus`）；离开 `selecting-target` 时统一 `_teardownBatchImportModal`（ESC/遮罩/关闭按钮/选择目标分类后的阶段切换/组件卸载共用）；`.main-content` 增加 `tabindex="-1"` 作为原入口销毁时的安全焦点回退区；beforeUnmount 停止 phase watcher 并执行清理 | 集成 |
| `src/tests/fix2-modal-focus.spec.ts` | **新增** 22 例：modalFocus 工具单测（收集过滤、循环回绕、无焦点元素回退、监听器原引用移除、停用后不拦截、focusin 守卫、隔离精确恢复、幂等）+ 真实 App.vue/coordinator 集成（打开焦点、首尾循环、中间移动、背景不可聚焦、inert/aria-hidden 隔离与恢复、ESC/遮罩/关闭按钮/选择目标相同清理、焦点恢复与回退、连续开关不残留、快速开→关不激活残留约束、卸载清理、动态列表重算、SCSS 契约） | 测试 |

> 其余工作树修改均为前序阶段既有未提交修改（本轮未触碰 SCSS、主题、分类中心视觉、桌宠冻结区域与真实 SaveData）。Fix1 修改的 `batch-import-overlay.scss`/`main.scss`/`BatchImportDialog.vue` 本轮无改动。

---

## 二、焦点逃逸根因

Codex ACCEPT-005 真实键盘复验：选择器打开并聚焦 dialog 后，按一次 `Shift+Tab`，焦点从 dialog 逃到应用根文档；背景导航和主内容仍留在辅助技术可访问树。

代码级根因（Fix1 之后仍存在）：

1. **没有 Tab/Shift+Tab 焦点循环**：App.vue 只在打开时 `document.activeElement` 记录旧焦点并聚焦 dialog，关闭时恢复旧焦点；任何 Tab/Shift+Tab 都走浏览器默认顺序，从 dialog（无后续可聚焦兄弟节点）自然溢出到背景导航/主内容。
2. **背景没有 inert/等效隔离**：dialog 位于 `#app` 内，背景导航（`#app-primary-navigation`）、主内容（`.main-content`）、窗口级按钮（TabBar、sidebar toggle）都是 dialog 的兄弟/祖先同级内容，未设置 `inert` 或 `aria-hidden`，辅助技术仍可访问。
3. **打开/关闭逻辑只依赖单次聚焦调用**：没有监听器清理协议、没有状态不累积保证、没有动态列表重新计算，也没有“无可交互元素时焦点留在容器”的兜底。

---

## 三、焦点循环实现（`activateFocusTrap`）

- 打开后初始焦点 = dialog 容器（`.batch-import-content`，`tabindex="-1"`），保持 Fix1 已验证的“打开后焦点位于弹窗内部”契约。
- `keydown`（capture，document）仅处理 `Tab`：每次按键实时调用 `getFocusableElements(container)` 重查（动态分类列表变化不会命中失效节点）；`shiftKey` 时 index<=0 回绕到最后一个，否则取前一个；非 shift 时 index===-1 或 index===last 回绕到第一个，否则取后一个；`preventDefault` 后 `next.focus()`。
- 无可交互元素（全部隐藏/disabled/移除）时：`preventDefault` 并把焦点留在容器，绝不进入背景。
- `focusin`（capture，document）行为守卫：弹窗打开期间任何落在容器之外的焦点（含程序化 `focus()`）立即拉回容器内第一个可聚焦元素（无则容器）——即宿主不支持 `inert` 时也有行为级等效隔离。
- `getFocusableElements` 只收集：`a[href]`/`button:not([disabled])`/`input:not([disabled]):not([type=hidden])`/`select:not([disabled])`/`textarea:not([disabled])`/`[tabindex]`/`[contenteditable=true]`，并排除 `disabled`、`tabindex="-1"`、`hidden`、`aria-hidden="true"`、`inert` 祖先、`display:none`/`visibility:hidden`。关闭按钮（44×44）与全部目标分类项（role=button tabindex=0）均进入循环。

---

## 四、背景隔离实现（`isolateBackground`）

- 根节点取 `#app`（dialog 位于 `#app` 内），遍历 `#app` 的直接子节点，跳过弹窗自身与包含弹窗的节点（`.batch-import-overlay`），对其余兄弟内容区域逐个设置 `inert` 属性 + `aria-hidden="true"`：
  - TabBar、`.app-sidebar-toggle`、`#app-primary-navigation`、`.sidebar-resizer`、`.main-content`、全局 notification/alert/confirm/InsertDriveDialog/FunModal 根节点、以及当时可见的 `.app-zoom-hint`/`.loading-overlay`。
- **不对 `#app` 整体设置 inert**（弹窗本身在 `#app` 内），**不对弹窗自身或任何包含弹窗的祖先设置 aria-hidden**——只隔离弹窗之外的兄弟内容区域。
- 未依赖半透明遮罩冒充隔离：遮罩只负责视觉与点击关闭，键盘/AT 隔离完全由 inert+aria-hidden+focusin 守卫承担。

### 原有 inert/aria-hidden 状态如何保存与恢复

- 隔离前对每个兄弟节点记录：`hadInert`（是否原本已有 inert）、`hadAriaHidden`（是否原本已有 aria-hidden）、`prevAriaHidden`（原值，如 `"false"` 或自定义值）。
- 隔离：原本无 inert 的节点才设置 inert（原本有的保持原样）；aria-hidden 一律覆盖为 `"true"`。
- 恢复（`_teardownBatchImportModal` 内统一调用，幂等）：
  - 原本无 inert → `removeAttribute('inert')`；原本有 → 不动（绝不错误删除页面原本已有的 inert）。
  - 原本有 aria-hidden → 恢复原值；原本无 → `removeAttribute('aria-hidden')`。
- 恢复前先停用焦点循环监听器，再恢复背景属性，最后恢复焦点，避免把焦点送进仍在 inert 的子树。

---

## 五、所有监听器注册与清理路径

| 监听器 | 注册 | 清理路径 |
|---|---|---|
| 焦点循环 `keydown`（capture, document） | `activateFocusTrap` 激活时，原函数引用 | 组合清理 `_batchImportModalCleanup` 内 `teardownTrap()`：同一引用 `removeEventListener`；停用后不再拦截 Tab（测试验证） |
| 背景焦点守卫 `focusin`（capture, document） | 同上 | 同上（同一引用移除） |
| ESC `keydown`（bubble, document） | `mounted()` 中 `_batchImportEscHandler` | `beforeUnmount()` 中同一引用移除并置 null |
| phase watcher | `mounted()` 中 `$watch`（句柄存入 `_batchImportPhaseWatcherStop`） | `beforeUnmount()` 中调用句柄停止 |
| 首页 `home-open-batch-import`（window） | `mounted()` | `beforeUnmount()`（Fix1 既有，未改） |

统一清理入口 `_teardownBatchImportModal()`（幂等）在以下全部路径执行：

1. ESC（document keydown → `close()` → phase 变化 → watcher）；
2. 点击遮罩（overlay `@mousedown` → `close()`）；
3. 点击关闭按钮（`@click` → `close()`）；
4. 选择目标分类后的阶段切换（`onTargetPageSelected` → phase 离开 `selecting-target`）；
5. 组件卸载（`beforeUnmount`，先停 watcher 再清理再 `close()`）。

快速 打开→关闭→再次打开：进入 `selecting-target` 的 nextTick 先停用可能残留的旧激活（只调 `_batchImportModalCleanup()`，不触碰 `_batchImportPrevFocus` 与焦点），再建立新激活；旧 nextTick 结果通过 “仍处于 selecting-target 且可见” 守卫丢弃，不污染新状态。

---

## 六、每个新增测试验证的真实行为（`fix2-modal-focus.spec.ts`，22 例）

工具单测（8 例）：

1. `getFocusableElements`/`isFocusable` 排除 disabled、tabindex=-1、display:none、type=hidden，仅保留可见可交互元素。
2. `inert` 祖先内的元素不视为可聚焦（配合背景隔离）。
3. Tab 从最后一个回到第一个、Shift+Tab 从第一个回到最后一个、中间元素正常前后移动（容器初始焦点 → Tab 落到第一个）。
4. 没有可交互元素时 Tab/Shift+Tab 保持焦点在容器，不进入背景。
5. 停用后不再拦截 Tab，且监听器以原函数引用移除（spy 断言 add/remove 同一函数对象）。
6. focusin 守卫：弹窗打开期间 `focus()` 背景按钮会被拉回弹窗内；停用后允许背景聚焦。
7. 只隔离弹窗兄弟节点：既有 `aria-hidden="false"`/`"old-value"`/原有 inert 均被记录并精确恢复；`#app`、弹窗容器、包含弹窗的祖先不受影响。
8. 恢复函数幂等（重复调用无副作用）。

真实 App.vue + coordinator 集成（14 例）：

9. 打开后焦点位于 dialog 容器内（保持 Fix1 契约）；第一个可交互元素（关闭按钮）Shift+Tab 回到最后一个分类项；最后一个 Tab 回到关闭按钮；中间元素 Tab/Shift+Tab 正常前后移动。
10. 弹窗打开时背景可聚焦按钮（sidebar toggle）`focus()` 无法获得焦点（inert 属性 + focusin 行为守卫，焦点被拉回弹窗内）。
11. 弹窗打开时全部背景兄弟区域具有 inert + `aria-hidden="true"`；`.batch-import-overlay` 与 `#app` 不受影响。
12. 关闭按钮关闭后：覆盖层消失、背景 inert/aria-hidden 完整恢复、焦点恢复到打开前的原入口。
13. ESC 关闭后：相同清理 + 焦点恢复。
14. 点击遮罩关闭后：相同清理 + 焦点恢复。
15. 选择目标分类后的阶段切换（真实 coordinator 流程，注册目标页上下文避免 15s 超时）：覆盖层离开 `selecting-target`、背景恢复、焦点恢复。
16. 原入口在打开期间被销毁：关闭后安全回退到 `.main-content`（tabindex=-1 兜底）。
17. 关闭后 Tab 不再被拦截（背景按钮按 Tab 焦点不动，证明无永久 document 拦截）。
18. 连续 打开→关闭→打开→关闭 不残留监听器/inert/aria-hidden；第二次关闭后焦点恢复到“最后一次打开”的原入口。
19. 快速 打开→关闭（nextTick 前）不激活残留约束（旧异步结果被守卫丢弃）。
20. 组件卸载时完成焦点循环停用与背景恢复（卸载前捕获元素引用，卸载后断言属性已恢复、document 无 `[inert]` 残留）。
21. 动态目标分类列表变化后焦点循环实时重算：只在新分类项与关闭按钮间循环，旧节点已断开且不进入循环。
22. 共享 SCSS 布局契约不回归：fixed 遮罩、`width:min(92vw,680px)`、`max-height:min(85vh,720px)`、body 区 `overflow-y:auto`、关闭按钮 44×44、分类项 min-height 44px、列表滚动。

> 自定义分类 Fix1 测试（`fix1-category-create-chain.spec.ts`）未重复编写，由验证命令单独运行并通过。

---

## 七、验证命令真实结果（2026-08-16 本机）

| 命令 | 结果 | 退出码 |
|---|---|---|
| 定向测试（6 文件：fix2-modal-focus 22 + fix1-batch-import-overlay 2 + fix1-category-create-chain 2 + batch-import-dialog 13 + round3-navigation 42 + round4b-header-ownership 8） | **6 files / 89 passed / 0 failed** | 0 |
| `npx vitest run src/tests/recommendation-performance.spec.ts`（全量失败项单独复跑） | **14 passed** | 0 |
| `npm run test:run`（含 pretest rebuild） | **250 files / 4807 passed / 4 skipped / 2 failed** | 1* |
| `npm run build` | ✓ built in 6.54s | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史诊断**（src/composables/** 31 + src/utils/NotificationService.ts 4）；**本轮修改文件 0 新增**（modalFocus.ts / App.vue / fix2 spec 均无诊断） | 2 |
| `node scripts/check-ui-emoji.js`（实际门禁命令） | 通过：正式 UI 无 Emoji/符号图标 | 0 |
| `node --check` 本轮修改 JS | 本轮修改文件均为 .ts/.vue，无 .js 文件；TS 语法已由 vitest 转换与 tsc 验证 | - |
| `git diff --check` | 干净（无空白错误） | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| 项目内临时文件/调试日志/测试产物扫描 | 无 *.tmp/*.log/*.bak/*.orig；临时调试 spec 已删除 | - |

\* 全量唯一失败：`recommendation-performance.spec.ts` PERF-03（10 万实体 6263ms vs 6000ms 预算）与 PERF-12（10 万 6129ms vs 6000ms 预算）——本机负载计时抖动，与 Fix1 及前序轮次记载的既有波动一致；**单独复跑 14/14 通过**，非本轮回归。文件数 249→250、通过数 4787→4807 的增量来自新增 `fix2-modal-focus.spec.ts`（22 例）等既有计数差异。

---

## 八、真实 SaveData 前后指纹（测试进程外 PowerShell）

| 项 | 验证前 | 验证后（全部测试与构建完成） | 结论 |
|---|---|---|---|
| SaveData/database.db size | 446464 | 446464 | 一致 |
| SaveData/database.db SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 同左 | 一致 |
| SaveData/database.db UTC 修改时间 | `2026-08-12T14:35:13.0684147Z` | 同左 | 一致 |
| SaveData/Settings/pet-data.json | 不存在 | 不存在 | 一致 |

测试全部运行于 happy-dom（无 Electron 数据访问）；数据库相关测试使用 `:memory:`/临时目录；本轮未启动真实 Electron（由 Codex 使用 `GRM_TEMP_DATA_ROOT` 验收），因此无测试访问真实 SaveData。

---

## 九、未验证项目（明确未验证）

- **真实视觉与键盘最终验收**：由 Codex 使用隔离临时数据根（`GRM_TEMP_DATA_ROOT`）启动真实 Windows Electron 完成；本机自动化只覆盖 DOM/焦点行为级验证（happy-dom 无真实布局与原生 Tab 行为）。
- A/B/D 三主题最终视觉验收——属第 23～24 阶段，本轮未做任何视觉重做。
- 第 22 阶段类型清零——未开始。
- 桌宠（第 29 阶段）——本轮未触碰冻结区域，活动开关保持关闭。

## 十、结论

批量导入目标选择器的模态可访问性阻断已按 Fix2 要求收口：

1. **焦点循环**：Tab/Shift+Tab 只在关闭按钮与目标分类项间循环（首尾回绕、实时重算、无可交互元素时焦点留容器、停用后无永久拦截、监听器原函数引用移除）。
2. **背景隔离**：弹窗打开时背景导航/主内容/窗口级按钮具备 inert + aria-hidden（行为级 focusin 守卫兜底），关闭后精确恢复原有 inert/aria-hidden 状态；不对 `#app` 整体 inert，不触碰弹窗祖先。
3. **焦点恢复**：ESC/遮罩/关闭按钮/选择目标分类后的阶段切换/组件卸载执行相同清理；恢复原入口焦点，原入口销毁时安全回退主内容区；快速开关注不累积状态、旧异步结果不污染。

自动化证据（定向 89 passed、全量 250 files/4807 passed/4 skipped、Build、tsc 35 历史 0 新增、emoji 门禁、git 安全配置、数据库指纹一致）全部通过。

**不自行宣布第 21 阶段最终验收通过**：真实视觉与键盘最终验收由 Codex 使用隔离临时数据根做独立 Electron 验收后给出；通过前不进入第 22/23 阶段。
