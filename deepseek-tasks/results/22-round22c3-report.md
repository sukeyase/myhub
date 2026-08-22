# 第 22 阶段 Round 22C3 — App 左侧导航栏布局状态域收敛到 useAppShell（实施报告）

实施日期：2026-08-17
任务编号：GRM-P22C3
结论：**Round 22C3 已实施，等待 Codex 验收**（不自行宣称通过，不得进入 Round 22C4）。

---

## 1. 目标

新增 `src/composables/useAppShell.ts`，把 App.vue 中左侧导航栏的可见性、宽度、拖拽状态、派生样式和事件监听生命周期收敛为单一实现；App.vue 只保留模板绑定、必要依赖传递和薄适配。未处理后台任务、导航/lastView、批量导入、GenericResourceView、右侧详情栏、主题/UI、桌宠或第 23 阶段 UI。

---

## 2. 实际修改文件

| 文件 | 变更 | 说明 |
|---|---|---|
| `src/composables/useAppShell.ts` | 新增 | 左侧导航栏布局状态域唯一实现（见 §3 所有权对照） |
| `src/App.vue` | 修改 | 删除 data 中 sidebarVisible/sidebarWidth/isSidebarResizing/sidebarResizeStartX/sidebarResizeStartWidth；删除 startSidebarResize/onSidebarResizeMove/onSidebarResizeEnd 三个方法；sidebarStyle/sidebarToggleStyle/mainContentStyle 改为薄 computed 委托 useAppShell；created() 注入 `this.shell = useAppShell()`；beforeUnmount 调用 `this.shell.dispose()`；模板绑定改为 shell.state.* / shell.* |
| `src/tests/round22c3-app-shell.spec.ts` | 新增 | 21 例（见 §4 测试映射） |
| `src/tests/ui-framework/app-shell-integration.spec.ts` | 最小更新 | 3 处源码断言因薄适配调整（见 §5 逐项解释） |
| `deepseek-tasks/results/22-round22c3-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 更新 | §1/§4/§6/§7/§8 同步（见 §8） |

未修改：GenericResourceView、useBatchImportCoordinator、useNavigation、router、preload/IPC、数据库、资源模型、主题/视觉样式、桌宠区域、package.json/tsconfig/vite.config.js 及其他页面。

---

## 3. 状态所有权前后对照

| 状态/规则/监听 | 迁移前（App.vue） | 迁移后 |
|---|---|---|
| sidebarVisible（默认 true） | data() 字段 | useAppShell.state.sidebarVisible（reactive） |
| sidebarWidth（默认 280） | data() 字段 | useAppShell.state.sidebarWidth |
| isSidebarResizing / sidebarResizeStartX / sidebarResizeStartWidth | data() 字段 | useAppShell.state 内（拖拽内部状态） |
| startSidebarResize | App.vue 方法（document.addEventListener + body 样式） | useAppShell.startSidebarResize |
| onSidebarResizeMove / onSidebarResizeEnd | App.vue 方法 | useAppShell 内部 onSidebarResizeMove/onSidebarResizeEnd（同一函数引用注册/移除） |
| 宽度边界 100～480 px | App.vue Math.max(100, Math.min(480, w)) | useAppShell SIDEBAR_MIN_WIDTH/SIDEBAR_MAX_WIDTH 常量 |
| sidebarWidth < 200 → sidebar-narrow | App.vue 模板 `sidebarWidth < 200` | useAppShell.isSidebarNarrow()（SIDEBAR_NARROW_THRESHOLD） |
| sidebarStyle | App.vue computed（isLoading/非 home 返回 {}） | useAppShell.sidebarStyle({ isLoading, activeTabIsHome }) |
| sidebarToggleStyle | App.vue computed（Math.max(8, sidebarWidth-52)/8px） | useAppShell.sidebarToggleStyle()（SIDEBAR_TOGGLE_MIN_LEFT=8） |
| mainContentStyle | App.vue computed（home 时按可见性/宽度算 marginLeft） | useAppShell.mainContentStyle(activeTabIsHome) |
| 拖拽期间 body cursor/userSelect | App.vue document.body.style 直接赋值 | useAppShell start 设置 / end·dispose 恢复 |
| 卸载清理（拖拽未结束时也要清理） | App.vue 此前缺失（潜在泄漏） | beforeUnmount → this.shell.dispose()（幂等） |

唯一所有权复扫：
- `src/App.vue` 中 `isSidebarResizing` / `sidebarResizeStartX` / `sidebarResizeStartWidth` / `this.sidebarWidth` / `sidebarWidth: 280` / `sidebarWidth < 200` / `sidebarVisible = !sidebarVisible` / `document.addEventListener('mousemove'...` 等 = 0 命中；剩余 `document.addEventListener`/`removeEventListener` 仅为既有批量导入 ESC keydown 监听（另一状态域，非本域）。
- `useAppShell.ts` 为宽度/拖拽状态机、mousemove/mouseup 注册与派生样式的唯一实现；无 any/as any/@ts-ignore/@ts-nocheck/unknown as X/宽泛索引签名。
- App.vue 无第二份状态：模板全部读 `shell.state.*`，切换走 `shell.toggleSidebar()`，拖拽走 `shell.startSidebarResize`。

---

## 4. 测试映射（round22c3-app-shell.spec.ts，21 例）

| 任务要求 | 测试 |
|---|---|
| 1 初始 sidebarVisible=true/sidebarWidth=280 | `初始 sidebarVisible=true、sidebarWidth=280、未在拖拽` |
| 2 切换仅修改 composable 唯一状态 | `显示/隐藏切换仅修改 composable 唯一状态` |
| 3 拖拽向左/向右正确计算宽度 | `拖拽向左和向右正确计算宽度` |
| 4 宽度严格 100～480 | `宽度严格限制在 100～480` |
| 5 连续 mousemove 用上一次位置/宽度 | `连续 mousemove 使用上一次位置和宽度继续计算（与既有 App 行为一致）` |
| 6 开始拖拽注册监听 + body 样式 | `开始拖拽注册 mousemove/mouseup 并设置 body cursor/userSelect` |
| 7 mouseup 精确移除 + 恢复样式 | `mouseup 精确移除监听器（同一函数引用）并恢复 body 样式` |
| 8 未开始拖拽 move/end 无副作用 | `未开始拖拽时 move/end 安全无副作用` |
| 9 重复 start/end/dispose 幂等 | `重复 start/end/dispose 幂等，不遗留监听器` |
| 10 拖拽中卸载清理 | 单元 `拖拽过程中 dispose（卸载路径）也会清理监听器和 body 样式` + App 集成 `拖拽过程中组件卸载：dispose 清理监听器与 body 样式` |
| 11 派生样式全状态保持原结果 | `sidebarStyle 在 loading/非 home tab 下返回空对象…` / `sidebarToggleStyle 保持 left 计算规则` / `mainContentStyle 在 home/non-home、显示/隐藏下保持原结果` / `sidebar-narrow 阈值：sidebarWidth < 200 才触发` |
| 12 真实 App.vue 开关切换 DOM 一致 | `点击左栏开关后 DOM 显示状态、aria-expanded、图标语义和主内容 margin 保持一致` |
| 13 真实 App.vue resizer 拖拽 + narrow | `resizer mousedown/mousemove/mouseup 正确更新宽度与 sidebar-narrow，并精确清理` |
| 14 源码所有权门禁 | `App.vue 不再拥有独立的宽度/拖拽状态机或 document mousemove/mouseup 注册逻辑` |
| 15 导航/folder window/tab/批量导入不回归 | `既有导航、folder window、tab home/non-home 与批量导入语义不回归（App 页面语义未改）` + 定向运行既有套件 |

单元测试通过注入最小 `AppShellEventListenerHost`（MemoryResizeHost，按函数引用过滤 remove）与 `AppShellBodyStyleTarget`（MemoryBodyStyle），不复制 App 实例；App 集成复用既有真实 App.vue 挂载模式（typed ElectronApiMock + 内存路由 + 内存 SaveManager + Pinia）。

---

## 5. 既有测试最小更新说明（app-shell-integration.spec.ts）

该文件属于 App shell 契约源码断言，因薄适配需要最小更新，逐项解释：

1. `:aria-expanded="sidebarVisible"` → `:aria-expanded="shell.state.sidebarVisible"`：可见性唯一状态迁移到 useAppShell.state，App.vue 模板改为绑定 shell 状态；断言随模板同步。
2. mainContentStyle 源码正则改为断言 `useAppShell.ts` 中的 `mainContentStyle ... marginLeft: state.sidebarVisible ? state.sidebarWidth + 'px' : '0px'`，并追加断言 App.vue 薄适配 `return this.shell.mainContentStyle(this.activeTabIsHome)`：margin 释放语义不变，所有权位置迁移。
3. `v-show="!isLoading && activeTabIsHome && sidebarVisible"` → `... && shell.state.sidebarVisible`：同 1，模板同步。

除此之外未修改其他既有测试文件。

---

## 6. 命令汇总（真实输出）

1. **npx tsc --noEmit --pretty false**：exit 0，0 diagnostics（修改后复跑确认）。
2. **新测试**（round22c3-app-shell.spec.ts）：**21 passed / 0 failed**。
3. **定向 7 文件**（round22c3-app-shell + round4c-shell + round5b-fix10-lite-layout + round5b-fix10-lite-window + nav-icon-integration + round22c2-navigation + ui-framework/app-shell-integration）：**103 passed / 0 failed**（4.74s）。
4. **npm run test:run 标准命令**：
   - 第 1 次：258 files / 4882 passed / 4 skipped / 2 failed（仅 recommendation-performance PERF-03 6485ms、PERF-12 6075ms 计时抖动 vs 6000ms 硬预算；单独复跑该文件 14/14 通过，非本轮引入）。
   - 第 2 次：258 files / 4883 passed / 4 skipped / 1 failed（仅 PERF-03 6012.8ms 计时抖动，超预算 12.8ms）。
   - 与 Round 22C1/22C2/22C2-Fix1 记录一致的既有本机限制：标准并行度下无法稳定满足 PERF 6000ms 硬预算；本机单独复跑 PERF 14/14 通过。本轮新增/相关测试（round22c3-app-shell 21、app-shell-integration 7、round22c2-navigation 28、nav-icon-integration 10、round4c-shell 11 等）全绿，无任何本轮相关失败。
5. **npm run build**：exit 0（896 modules transformed / built in 6.47s；仅既有 Sass legacy-js-api 弃用与 prism-themes path 外置警告）。
6. **git diff --check**：exit 0（前后两次均 0 命中）。
7. **node --check**：本轮修改/新增文件均为 .ts/.vue/.md，无 JS 文件，**不适用**。

---

## 7. 安全指纹

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- origin.pushurl：DISABLED；push.default：nothing。
- database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（前后一致）。
- SaveData/Settings/pet-data.json：不存在。
- 测试全 mock/内存/临时目录，未访问真实 SaveData；桌宠冻结区无改动。
- 产物扫描：green-resources-manager/ 内无 .tmp/.bak/.orig；仓库根 `results/02-result.md.bak` 为 2026-07-13 的既有历史文件（位于应用目录外，非本轮产生，未触碰）。
- 未 commit/push/publish/创建 PR/安装依赖/reset/checkout/restore/clean/stash/创建 worktree；保留工作树全部既有未提交修改。
- 本轮新增文件无 Emoji。

---

## 8. 文档同步

- `deepseek-tasks/CURRENT-STATE.md`：§1 当前定位、§4 最新可核实工程证据、§6 下一轮唯一任务、§7 阶段状态表、§8 调整日志（新增 PLAN-016 条目）。
- `deepseek-tasks/MASTER-PLAN.md`：阶段结构无变化，未修改。

---

## 9. 未完成事项与下一轮边界

- 本机标准 `npm run test:run` 仍受既有 PERF 计时抖动影响（6000ms 硬预算，独立复跑 14/14 通过）；建议 Codex 在验收机按标准命令复核 0 failed。
- Round 22C 后续小批次仅剩 App 其他状态域（如筛选器、主题、批量导入 overlay 等）的同类收敛，待验收通过后按 ACCEPT 结论逐批推进。
- **Round 22C3 已实施，等待 Codex 验收；不得自行宣称通过，不得进入 Round 22C4。**

（报告结束。）