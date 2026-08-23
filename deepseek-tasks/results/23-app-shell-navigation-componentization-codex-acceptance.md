# 第23阶段｜App 壳层导航区域组件化与应用标识收敛 Codex 独立验收

验收日期：2026-08-23
验收编号：ACCEPT-087
验收结论：**不通过**

## 1. 结论

四个壳层组件的生产拆分、导航事件链和现有行为回归总体成立，但本批违反明确的新增测试零类型逃逸门禁，且新增门禁测试通过缩小扫描范围漏掉自身违规；样式迁移还把原 App.vue scoped 的通用 `.version` 规则扩大为全局选择器。验收不通过，不得进入“第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化”，本轮不 commit、不 push。

## 2. 阻断项

### P1：新增测试实际含两处禁止的 `as unknown as`，门禁未扫描自身

- `src/tests/round23-app-shell-navigation-componentization.spec.ts:619-620` 对 `saveManager` 和 `appearanceManager` 使用两处 `as unknown as`。
- 本轮提示词明确禁止新增测试使用 `unknown as X` / `as unknown as`；两个真实对象本身已经公开 `__resetSettingsSaveStateForTest()` 与 `__resetForTest()`，可直接调用，不需要任何断言。
- 同文件第 119～136 行名为“新增代码无类型逃逸”的测试，其 `newSources` 只包含四个组件和 `types.ts`，没有包含该测试文件自身，因此违规被门禁漏掉。
- 实施报告第 84 行宣称新增代码完全无 `as unknown as`，与实际源码相反。必须修正测试、扩大门禁并更正报告/CURRENT-STATE，不得只改报告。

### P2：从 scoped 样式迁移出的 `.version` 失去侧栏作用域

- `src/styles/layout/sidebar.scss:347` 新增裸全局 `.version`。迁移前同规则位于 `App.vue` scoped 样式，本轮移入全局入口后选择器作用域扩大。
- 现有精确扫描暂未发现侧栏之外使用裸 `class="version"`，所以当前没有已证实页面回归；但这不满足“结构等价迁移、不产生全局样式泄漏”的契约。
- 应把该规则至少收窄到 `.sidebar .version`；现有 `.nav-footer .version` 更具体规则继续自然覆盖。不得借返工调整颜色、间距或其他视觉规则。

## 3. 已通过的独立验证

- 实际 diff 范围基本符合组件化目标；`GenericResourceView.vue`、`ResourceView.vue`、`HomeView.vue`、Electron/IPC/数据库、主题、桌宠与批量导入状态机零改动。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 14 个受影响定向文件：254 passed / 0 failed；覆盖新增 28 例、导航、AppShell、品牌回退、批量导入、页头和模态回归。
- 标准全量：283 files / 5691 passed / 4 skipped / 2 failed；仅未改动 `recommendation-performance` 的 PERF-03、PERF-12 墙钟预算。随后隔离复跑该性能文件 14/14 通过。本轮不修改推荐代码、预算、timeout 或 Vitest。
- `node scripts/check-ui-emoji.js`：exit 0。
- `npm run build`：exit 0，built in 11.30s。
- `git diff --check`：exit 0（仅 LF/CRLF 提示）。
- 本批无新增或修改纯 `.js` 文件，`node --check` 不适用。
- 实施方 Electron smoke 报告为 PASS，临时数据根已清理；本次 Codex 没有重复运行 Electron，因为上述静态硬门禁已足以否决，且定向行为覆盖已通过。

## 4. 数据与安全

- HEAD 保持 `32ae06c1a12198fc04f1965fb7b2a90ff36ec0fc`；`origin.pushurl=DISABLED`，`push.default=nothing`。
- 真实数据库保持 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- 主 Backups 670 files / 65863680 bytes；`pet-data.json` 不存在；12 个历史 ABI 探针目录不变；`grm-smoke-*`、`grm-cdp-*` 均为 0。
- `src/fun-ui` 既有脏子模块保持；未发现新增临时或调试产物。

## 5. 返工边界

下一唯一任务：**第23阶段｜导航组件化测试类型逃逸与样式作用域修复**。只修上述 P1/P2、相应门禁和文档事实，不改变已通过的生产组件职责、导航行为或视觉设计；返工通过前不得进入 23A-17。
