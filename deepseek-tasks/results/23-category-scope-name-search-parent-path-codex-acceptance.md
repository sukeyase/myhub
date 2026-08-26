# 第23阶段｜分类范围切换与名称搜索父路径过滤 Codex 独立验收

- 验收编号：ACCEPT-115
- 日期：2026-08-26
- 结论：**不通过**
- 基线 HEAD：`a091a1412d95fa5976f78ba795676ea0eae00189`

## 1. 结论摘要

范围矩阵、名称规范化过滤、父路径损坏数据降级、两类空状态、零新增 IPC、既有菜单行为和工程门禁主体均通过；但新增四个范围标签没有接入运行时响应式语言链。应用已支持在设置页即时调用 `setLanguage(lang)`，当前实现却在 `setup()` 中只执行一次 `SCOPE_OPTIONS.map(... label: t(...))`，导致页面挂载后切换语言时，其他模板文案更新而四个范围标签仍保持旧语言。四份 JSON 键存在不能替代实际运行时行为。

因此本批不得整体准入，不得进入父级选择器或中央分类树。

## 2. 唯一阻断

### P1｜范围标签不响应应用内语言即时切换

- 文件：`green-resources-manager/src/pages/CategoryCenterView.vue`
- 根因位置：`scopeOptions` 是普通数组，`label: t(option.labelKey)` 只在 `setup()` 初始化时求值一次；它不是 `computed`，模板也没有按 key 直接调用 `t`。
- 真实产品链：`GeneralSettings.vue` 的 `onLanguageChange` 直接调用 `setLanguage(lang)`，`src/locales/index.ts` 原地更新 `i18n.global.locale.value`，应用不重载页面。
- Codex 独立运行探针：挂载真实 `CategoryCenterView`，先确认 `category-scope-all` 为“全部”，调用 `setLanguage('en')` 并等待 Vue 刷新后，期望“All”，实际仍为“全部”；探针 **1 failed**。探针代码已从工作树清除，没有留下测试或调试产物。
- 影响：新增加的范围控件在应用内切换简中、繁中、英文、日文后会与页面其余文案语言不一致。
- 必须修复：将范围选项标签改为响应式翻译（例如 `computed(() => SCOPE_OPTIONS.map(...))`，或模板使用稳定 labelKey 调用 `t`）；不得引入 watch 手工缓存或页面重载规避。新增真实挂载回归测试，至少验证已挂载页面 `zh-CN → en → ja` 时四个范围标签逐次更新，同时范围值、搜索输入和列表结果不被语言切换重置。

## 3. 已通过部分

- 范围语义：all/system/custom/hidden 符合任务定义；过滤顺序为范围后名称搜索。
- 搜索：`trim().toLowerCase().includes()`，不写回数据、不新增读取或写入 IPC。
- 父路径：使用已加载列表；根到直接父；孤儿、自指和祖先环有限降级；命中项保持可见。
- 空状态：真实空数据使用 emptyAll；有数据但筛选无命中使用 searchNoResult，清除动作恢复列表顺序。
- 既有菜单 48 例及受影响分类测试保持通过。
- 冻结范围：Electron、preload、IPC、数据库、迁移、App.vue、GenericResourceView、HomeView、CategoryResourceView、主题与桌宠均未进入；`src/fun-ui` 仅为用户既有脏子模块状态。

## 4. 独立验证结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：12 files / 184 passed / 0 failed。
- Codex 运行时语言切换探针：1 failed；英文切换后范围标签实际仍为“全部”。
- `npm run test:run -- --silent=passed-only`：293 files / 5965 passed / 4 skipped / 0 failed。
- `npm run build`：exit 0，1002 modules，6.23s。
- `node scripts/check-ui-emoji.js`：通过。
- `git diff --check`：通过，仅既有 LF/CRLF 提示。
- 本批无 `.js` 新增或修改，`node --check` 不适用。
- 本批 diff 未新增 `any`、`@ts-ignore`、`@ts-nocheck` 或 `unknown as X`。

## 5. 数据与 Git 安全

- database.db：`97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` / 450560 bytes / UTC `2026-08-25T20:28:11.5803442Z`，严格匹配 ACCEPT-114 当前权威基线。
- Backups：670 files / 65863680 bytes；pet-data.json 不存在。
- `grm-test-*`、`grm-smoke-*`、`grm-cdp-*`、`grm-probe*`：均为 0。
- HEAD：`a091a1412d95fa5976f78ba795676ea0eae00189`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 未 commit、未 push；验收不通过，不执行私人 GitHub 备份。

## 6. 下一唯一任务

**第23阶段｜分类范围标签运行时四语言响应修复**。

只关闭上述 P1，并保留本批已通过主体。修复通过 Codex 独立重新验收前，不得进入父级选择器、中央分类树、右栏详情、移动父级或拖拽。
