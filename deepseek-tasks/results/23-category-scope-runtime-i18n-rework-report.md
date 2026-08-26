# 第23阶段｜分类范围标签运行时四语言响应修复 — 返工实施报告

- 任务标题：第23阶段｜分类范围标签运行时四语言响应修复
- 对应验收：ACCEPT-115（2026-08-26，结论不通过；唯一阻断 P1 范围标签不响应应用内语言即时切换）
- 日期：2026-08-26
- 基线 HEAD：`a091a1412d95fa5976f78ba795676ea0eae00189`（全程未变化）
- 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。**
- 本轮只关闭 ACCEPT-115 的 P1；范围语义、搜索规范化、父路径降级、两类空状态、清除恢复逻辑与 CategoryCard/CategoryRow/CategoryMoreMenu 既有行为零改动。

---

## 1. ACCEPT-115 根因

`CategoryCenterView.vue` 的 `scopeOptions = SCOPE_OPTIONS.map((option) => ({ value, label: t(option.labelKey) }))` 是 setup 时求值的**普通数组**：`t()` 只在组件初始化时执行一次，返回值是当时的静态字符串。项目 i18n 为 `createI18n({ legacy: false })` 组合式实例，设置页 `GeneralSettings.vue → onLanguageChange → setLanguage(lang)` 仅原地更新 `i18n.global.locale.value`（reactive ref），页面不重载。模板中的 `t(...)` 调用因渲染副作用追踪 locale ref 会随切换刷新，而这个 setup 时固化的数组不会——因此四个范围 chip 在语言切换后保持旧语言。

## 2. 实际修改文件（本轮增量）

| 文件 | 修改 |
|---|---|
| green-resources-manager/src/pages/CategoryCenterView.vue | scopeOptions 不再在 setup 时用 t() 求值：直接暴露稳定常量 SCOPE_OPTIONS（value + labelKey）；模板改为渲染期调用 t(option.labelKey) |
| green-resources-manager/src/tests/round23-category-scope-search.spec.ts | 新增「七、范围标签运行时语言响应」2 例真实挂载回归测试；import 增加 getCurrentLanguage |
| deepseek-tasks/CURRENT-STATE.md | §1 定位、§4 置顶条目 |
| deepseek-tasks/results/23-category-scope-runtime-i18n-rework-report.md | 本报告 |

四语言 JSON 未修改（键已存在且正确）；其余一切文件未触碰。

## 3. 响应式翻译实现方式（任务书允许的最小方案二）

采用任务书列出的第二种最小方案：**保留稳定 labelKey，在模板渲染时调用 t(option.labelKey)**。

- script：`const scopeOptions = SCOPE_OPTIONS`（模块级常量，仅含 value 与 labelKey，无任何已求值文案）；
- template：chip 文本由 `{{ option.label }}` 改为 `{{ t(option.labelKey) }}`。

模板内的 t() 与页面所有其他文案走同一条 vue-i18n 渲染链：渲染副作用读取 locale ref，setLanguage 更新 locale 即触发重渲染。相比 computed 方案少一层派生，行为等价且 diff 最小（2 行 + 注释）。未使用 watch 手工复制文案、未强制刷新或重载页面、未修改 setLanguage 全局行为、未重构视图其他部分、无 any/@ts-ignore/@ts-nocheck/unknown as X。

## 4. 多语言切换测试及状态保持证据

新增于 round23-category-scope-search.spec.ts「七、范围标签运行时语言响应（ACCEPT-115 返工）」，全部真实挂载 CategoryCenterView 并断言真实 DOM（chip textContent / aria-pressed / input.value / 行名称列表），不检查 JSON 键或源码字符串：

1. **初始 zh-CN 四个标签正确；切 en、再切 ja 后逐次更新**：setLanguage('zh-CN') 后挂载，断言 ['全部','系统分类','用户自定义','隐藏项目']；setLanguage('en') 后断言 ['All','System','Custom','Hidden']；setLanguage('ja') 后断言 ['すべて','システム','カスタム','非表示']。
2. **语言切换只更新文案，交互状态不被重置**：切换前先选非默认范围 custom（aria-pressed=true）并输入搜索词 '合集'；每次 setLanguage('en')/('ja') 后逐一断言——custom chip aria-pressed 保持 'true'、搜索框 value 保持原输入、可见过滤结果行序逐项相等（rowNames 全量比对）。
3. **零 IPC**：初始加载后 categoryList + categoryResourceCounts 调用次数在两次语言切换前后完全不变（不重新执行分类加载）；categoryUpdate/categoryReorder/categoryResetSystem/categoryDelete 四类写 IPC 零调用。
4. **语言还原**：两例均以 try/finally 在结束时恢复测试开始前 getCurrentLanguage() 的值，避免污染同文件其他 zh-CN 断言用例。

**返工有效性双向验证**：本轮曾临时把实现回退为旧的 setup 时求值写法运行新测试——两例新测试均失败（复现 ACCEPT-115 探针现象：切 en 后标签仍为“全部”）；随后恢复修复，18 例全绿。证明回归测试对根因真实有效，非恒真断言。

## 5. IPC 调用次数

- 语言切换路径本身：0 次 categoryList、0 次 categoryResourceCounts、0 次 categoryUpdate/categoryReorder/categoryResetSystem/categoryDelete（测试断言调用次数在切换前后严格相等）。
- 其余既有 IPC 纪律不受影响：过滤/路径计算仍为零 IPC 纯前端行为（原第 16 例持续绿）。

## 6. 门禁结果（实际运行）

| 门禁 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| 本轮语言切换定向测试 | 新增 2 passed；完整 round23-category-scope-search.spec.ts **18 passed / 0 failed** |
| 受影响分类定向组合（12 文件，含菜单 48 例） | **186 passed / 0 failed** |
| npm run test:run -- --silent=passed-only | **293 files / 5967 passed / 4 skipped / 0 failed**（较上批 +2 = 本轮新增用例） |
| npm run build | exit 0（built in 5.89s） |
| node scripts/check-ui-emoji.js | exit 0 |
| git diff --check | exit 0（仅既有 LF/CRLF 提示） |
| 新增/修改 JS 的 node --check | 不适用（本轮仅改 .vue/.ts/.md，无 .js） |
| 本轮 diff 无 any/@ts-ignore/@ts-nocheck/unknown as X | 已核验（触及文件逐行扫描 CLEAN） |

## 7. 数据库与安全核对

- database.db：SHA-256 **97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7** / **450560 bytes** / UTC **2026-08-25T20:28:11.5803442Z**——开始前与结束后实测完全一致，严格等于 ACCEPT-114 权威基线；本轮未打开、修改、迁移、覆盖或复制该库（测试只用 mock electronAPI）。
- Backups：670 files / 65863680 bytes（不变）。
- pet-data.json：不存在。
- grm-test-* / grm-smoke-* / grm-cdp-*：均为 0。
- src/fun-ui：用户既有脏子模块状态原样保留；桌宠冻结区零改动。
- HEAD：a091a1412d95fa5976f78ba795676ea0eae00189（前后一致，未 commit）；origin.pushurl=DISABLED；push.default=nothing；未 commit/push/publish/GitHub 操作；未 reset/checkout/restore/clean/stash；未安装依赖。

## 8. 明确未进入的后续任务

父级选择器（批 5）、中央父子分类树（批 6）、右栏分类详情与代表资源（批 7）、移动父级与拖拽排序（批 8）、删除提升提示（批 9）、Electron 整体验收（批 10）、Round 23D/23E、第 24 阶段主题精修、桌宠——全部未进入。已通过的范围语义、搜索规范化、父路径降级、空状态区别、清除恢复逻辑、菜单 48 例行为零改动。

---

**状态：已实施，等待 Codex 独立重新验收。**
