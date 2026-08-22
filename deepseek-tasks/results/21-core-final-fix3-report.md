# 第 21 阶段 Fix3 实施报告 — 批量导入目标选择器全局键盘监听冲突修复

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21（Fix3） | **日期**: 2026-08-16
- **基线 HEAD**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **性质**: 只修复 Codex fix2-acceptance P1 阻断（全局“ESC”keydown 处理器把所有按键当作 ESC，真实 Tab/Shift+Tab/方向键都会关闭弹窗），并补真实 App 集成异步回归测试；不进入第 22/23/29 阶段
- **安全声明**: 全程未 commit / push / publish / PR；未 reset / checkout / restore / stash / clean；未覆盖用户既有未提交修改；未安装/删除依赖（`npm run test:run` 的 pretest 仅对既有 better-sqlite3 执行 rebuild）；测试全部运行在 happy-dom，数据库相关测试使用 `:memory:`/临时目录，未读取、打开或修改真实 SaveData；未处理 macOS；正式 UI 无 Emoji。

---

## 一、修改文件清单（本轮 3 个文件）

| 文件 | 改动 | 类别 |
|---|---|---|
| `src/App.vue` | Fix3 核心修复：`_batchImportEscHandler` 接收 `(event: KeyboardEvent)`，仅当 `event.key === 'Escape'` 且 phase 为 `selecting-target` 时调用 `close()`；data 类型改为 `((event: KeyboardEvent) => void) | null`；移除覆盖层模板 `@keydown.esc.stop`，document 级处理器成为唯一可靠 ESC 入口 | 修复 |
| `src/tests/fix3-esc-handler-regression.spec.ts` | **新增** 6 例：真实 App.vue + coordinator 集成回归（非 ESC 按键不关闭、首尾焦点回绕、Escape 单次关闭与焦点恢复、连续开关注不泄漏、卸载清理） | 测试 |
| `src/tests/fix2-modal-focus.spec.ts` | 测试夹具修正：mountApp 与真实 `main.ts` 引导一致安装 Pinia（`createPinia()`），消除 GenericResourceView setup 的 getActivePinia() 未处理拒绝（全量 Unhandled Errors） | 测试夹具 |

> 其余工作树修改均为前序阶段既有未提交修改（本轮未触碰 modalFocus.ts、SCSS、主题、分类中心视觉、桌宠冻结区域与真实 SaveData）。

---

## 二、根因

Codex fix2-acceptance 真实 Windows Electron 复验：目标选择器打开后按 Tab、Shift+Tab 或方向键都会立即关闭弹窗。

代码根因（`src/App.vue` 约 1716～1721 行，Fix2 遗留）：

```ts
// Fix2 之前/之中注册的处理器
this._batchImportEscHandler = () => {
  if (this.batchImportCoordinator.state.phase === 'selecting-target') {
    this.batchImportCoordinator.close()
  }
}
document.addEventListener('keydown', this._batchImportEscHandler)
```

- 处理器不接收事件参数，也从不判断 `event.key`；
- 只要 phase 为 `selecting-target`，**任何 keydown**（Tab / Shift+Tab / ArrowDown / Enter / Space / 字母键…）都会执行 `coordinator.close()`；
- 结果：真实 Tab/Shift+Tab 焦点循环、方向键遍历都无法成立——按下第一个键弹窗就关闭、焦点回到背景。

Fix2 测试为何未发现（Codex 已指明）：App 集成测试发送 Tab 后立即断言焦点，没有等待 Vue 因 `close()` 触发的下一轮 DOM 更新，也没有在每次按键后断言 `.batch-import-overlay` 仍存在，因此在旧 DOM 尚未卸载时完成断言，产生假阳性。

---

## 三、事件处理器修改前后的行为

### 修改前

- document keydown 处理器：任意按键（不判断 key）→ 若 phase 为 selecting-target → `close()`。Tab/方向键/字母键都会关闭弹窗。
- 覆盖层模板另有 `@keydown.esc.stop="batchImportCoordinator.close()"`（Vue 级 ESC 关闭），与 document 处理器形成两条关闭路径。

### 修改后

```ts
// App.vue data
_batchImportEscHandler: null as ((event: KeyboardEvent) => void) | null,

// App.vue mounted
this._batchImportEscHandler = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && this.batchImportCoordinator.state.phase === 'selecting-target') {
    this.batchImportCoordinator.close()
  }
}
document.addEventListener('keydown', this._batchImportEscHandler)
```

- 处理器接收 `KeyboardEvent`，只有 `event.key === 'Escape'` **且** phase 为 `selecting-target` 时才关闭。
- Tab、Shift+Tab、ArrowUp、ArrowDown、ArrowLeft、ArrowRight、Enter、Space、字母键以及其他普通按键都不关闭弹窗（由 Fix2 的 `activateFocusTrap` 负责 Tab 循环，其余按键在弹窗内无副作用）。
- 移除覆盖层 `@keydown.esc.stop`，document 级处理器成为**唯一可靠 ESC 入口**：Escape 一次只触发一次 `close()`，不存在双重 close 路径。
- `addEventListener` 与 `beforeUnmount` 中的 `removeEventListener` 使用完全相同的函数引用（`this._batchImportEscHandler`）；组件销毁时清理监听器（既有逻辑保持）。
- 关闭后的焦点恢复仍由 Fix2 的 phase watcher 统一走 `_teardownBatchImportModal`（恢复背景 inert/aria-hidden + 恢复原入口焦点），未被破坏。

---

## 四、每种非 Escape 按键的测试结果（真实 App.vue + coordinator，fix3-esc-handler-regression.spec.ts）

按键逐个派发（从弹窗容器真实冒泡到 document），每次派发后都执行 `vm.$nextTick()` + `flushPromises()` 再断言：

| 按键 | 断言结果 |
|---|---|
| Tab | overlay 仍存在；phase 仍为 selecting-target；焦点仍在弹窗内（trap 循环到下一个可交互元素） |
| Shift+Tab | overlay 仍存在；phase 仍为 selecting-target；焦点仍在弹窗内（trap 回绕） |
| ArrowDown | overlay 仍存在；phase 仍为 selecting-target；焦点仍在弹窗内（无副作用） |
| Enter | overlay 仍存在；phase 仍为 selecting-target；焦点仍在弹窗内（无副作用，容器无动作处理器） |
| Space（' '） | overlay 仍存在；phase 仍为 selecting-target；焦点仍在弹窗内（无副作用） |
| 字母 a | overlay 仍存在；phase 仍为 selecting-target；焦点仍在弹窗内（无副作用） |

首尾回绕测试：最后一个分类项按 Tab → 焦点回到第一个（关闭按钮）；关闭按钮按 Shift+Tab → 焦点回到最后一个；连续 Tab 遍历始终在弹窗内；背景按钮程序化聚焦会被 focusin 守卫拉回弹窗内。

---

## 五、Escape 单次关闭与焦点恢复结果

- 打开前先聚焦触发按钮（sidebar toggle）；打开后弹窗获得焦点。
- 派发 Escape（document 与弹窗容器真实冒泡两种路径各测一次）→ 等待 Vue 更新后：
  - `.batch-import-overlay` 消失；
  - coordinator phase 离开 `selecting-target`；
  - `close` **恰好调用一次**（vi.spyOn 计数，无双重 close）；
  - 焦点恢复到打开弹窗的触发按钮；
  - 背景 inert/aria-hidden 完整恢复；
  - 弹窗已关闭后再按 Escape 不再调用 `close`（close 仍为 1 次）。
- 连续 打开→关闭→再次打开 两轮：每轮 Escape 只 close 一次（无重复注册/泄漏）；每轮关闭后背景恢复；关闭后 Tab 不再被任何监听器拦截。

---

## 六、为什么新测试不会再断言旧 DOM

Fix2 集成测试的假阳性来自“派发按键后立即断言焦点”：如果全局处理器（错误地）关闭了弹窗，Vue 的 v-if 卸载 overlay 发生在下一轮响应式更新，立即断言仍能命中旧 DOM。Fix3 测试的每个按键循环都执行：

```ts
pressKeyOnContainer(w, c.key, { shiftKey: c.shiftKey })
await (w.vm as any).$nextTick()   // 等 Vue 响应式更新
await flushPromises()             // 等微任务/异步链
// 只有更新完成后才断言：
expect(w.find('.batch-import-overlay').exists()).toBe(true)
expect(coordinator.state.phase).toBe('selecting-target')
expect(container.element.contains(document.activeElement)).toBe(true)
```

即：每次按键后都等待 Vue 完成响应式更新，再检查 overlay/phase/焦点；若处理器错误关闭弹窗，overlay 在断言时必然已卸载，测试必然失败——不再可能出现旧 DOM 假阳性。

---

## 七、验证命令真实结果（2026-08-16 本机）

| 命令 | 结果 | 退出码 |
|---|---|---|
| Fix3 新增定向测试（`fix3-esc-handler-regression.spec.ts`） | 6 passed / 0 failed | 0 |
| 相关回归 7 文件（fix3 6 + fix2-modal-focus 22 + fix1-batch-import-overlay 2 + fix1-category-create-chain 2 + batch-import-dialog 13 + round3-navigation 42 + round4b-header-ownership 8） | **7 files / 95 passed / 0 failed** | 0 |
| `npm run test:run`（含 pretest rebuild） | **251 files / 4815 passed / 4 skipped / 0 failed**（无 Unhandled Errors） | 0 |
| `npm run build` | ✓ built in 5.56s | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史诊断**（src/composables/** 31 + src/utils/NotificationService.ts 4）；**本轮修改文件（App.vue / fix3 spec / fix2 spec）0 新增** | 2 |
| `node scripts/check-ui-emoji.js`（实际门禁命令） | 通过：正式 UI 无 Emoji/符号图标 | 0 |
| `git diff --check` | 干净 | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| 项目内临时文件/日志/测试产物扫描 | 无 *.tmp/*.log/*.bak/*.orig；无调试 spec 残留 | - |

全量过程说明（如实记录）：第一次全量运行出现 1 次 Unhandled Error（fix2 目标分类选择测试导航到真实动态资源路由挂载 GenericResourceView，其 setup 调用 `useGameRunningStore()` 而测试未安装 Pinia → getActivePinia() 未处理拒绝）；已按真实 `main.ts` 引导在 fix2/fix3 的 mountApp 安装 `createPinia()`，复跑后 **0 Unhandled Errors**。另有一次全量运行出现 recommendation-performance PERF-03 计时抖动（6184ms vs 6000ms 预算，与 Fix1/Fix2 记载的既有波动一致），最终复跑 0 failed。测试文件数 250→251、通过数 4809→4815 的增量来自新增 fix3 spec（6 例），与 Codex 基线一致。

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

## 九、Git 安全配置（验收前后一致）

| 项 | 值 |
|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| origin.pushurl | `DISABLED` |
| push.default | `nothing` |

未 commit / push / publish / PR；未 reset / checkout / restore / stash / clean；未覆盖用户既有未提交修改。

---

## 十、未验证项目（明确未验证）

- **真实视觉与键盘最终验收**：由 Codex 使用隔离临时数据根（`GRM_TEMP_DATA_ROOT`）启动真实 Windows Electron 完成；本机自动化只覆盖 DOM/焦点行为级验证（happy-dom 无真实布局与原生 Tab 行为）。
- A/B/D 三主题最终视觉验收——属第 23～24 阶段，本轮未做任何视觉重做。
- 第 22 阶段类型清零——未开始。
- 桌宠（第 29 阶段）——本轮未触碰冻结区域，活动开关保持关闭。

---

## 十一、结论

批量导入目标选择器的全局键盘监听冲突已按 Fix3 要求收口：

1. `_batchImportEscHandler` 接收 `KeyboardEvent`，仅 `event.key === 'Escape'` 且 phase 为 `selecting-target` 时关闭；Tab/Shift+Tab/方向键/Enter/Space/字母键等普通按键不再关闭弹窗。
2. 覆盖层 `@keydown.esc.stop` 移除，document 级处理器成为唯一可靠 ESC 入口：Escape 一次只 close 一次，无双重 close；焦点恢复与背景恢复（Fix2 机制）未被破坏。
3. 新增真实 App.vue + coordinator 集成回归测试（6 例），每次按键后等待 Vue 更新再断言 overlay/phase/焦点，杜绝旧 DOM 假阳性；测试夹具按真实 `main.ts` 安装 Pinia，消除全量 Unhandled Errors。

自动化证据（定向 95 passed、全量 251 files/4815 passed/4 skipped/0 failed、Build、tsc 35 历史 0 新增、emoji 门禁、git 安全配置、数据库指纹一致）全部通过。

**不自行宣布第 21 阶段最终验收通过**：真实视觉与键盘最终验收由 Codex 使用隔离临时数据根做独立 Electron 验收后给出；通过前不进入第 22/23/29 阶段。
