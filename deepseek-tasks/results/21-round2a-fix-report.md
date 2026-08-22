# 第 21 阶段 Round 2A 验收修复报告

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 2A 修复轮 | **日期**: 2026-08-10
- **基线**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **安全声明**: 全程未 commit / push / publish / PR / 分支；未 reset / checkout / clean / stash；未修改依赖与 package 文件；未访问或迁移真实 SaveData；未生成 AI 图片；未开始 Round 2B/2C。

---

## 一、问题根因与实际修复

### 问题 1：全局批量导入目标分类为空

**根因**：`App.vue openSidebarBatchImport` 与首页 `home-open-batch-import` handler 各自从 `this.pages.find(...).resourceTypes` 构造目标页 resourceTypes，而 `PageConfigManager.getPages()` 返回的 `PageConfig` 只有 `type` 字段、无 `resourceTypes`。传入 coordinator 的 `resourceTypes` 全为空数组 → `openFromGlobal` 白名单过滤 `rt && vpr(...)` 恒失败 → 目标列表为空。且两处逻辑重复、易漂移。

**实际修复**（`src/App.vue`）：
- 新增共享 helper `buildBatchImportTargetPages()`，侧边栏与首页入口共用，消除重复。
- 只包含真实存在且未隐藏的资源页面：先建 `this.pages`（未隐藏）的 `id → PageConfig` 映射，再过滤 `resourcePages` 中能命中真实配置的项。
- `resourceTypes` 一律取权威 `[pc.type]`（`PageConfig.type`），不信任显示层/自定义分类伪造的字段。
- `name`/`icon` 沿用显示层（用户侧栏所见），图标经 `resolveIconKey`/`AppIcon` 处理。
- 未修改 `PageConfigManager.ts` / `types/page.ts`（不强行声明运行时不存在的字段）；未修改 `useBatchImportCoordinator.ts` 的既有安全白名单语义。
- 10 个系统分类正常出现；sponsor/workshop/scraper 本就不在 `this.pages`（仅固定路由），不会进入目标列表或侧边栏。

### 问题 2：限制 AppIcon 的 attrs 透传

**根因**：`AppIcon.vue` 遍历 `Object.keys(attrs)` 并把全部属性写入根 SVG，调用方可覆盖内部属性或注入 `innerHTML`/`on*` 等危险内容。

**实际修复**（`src/components/common/AppIcon.vue`）：
- 只透传明确允许的 `class` / `style` / `data-testid`（白名单）。
- 内部完全控制且调用方不可覆盖：`xmlns`、`viewBox`、`width/height`、`fill/stroke/stroke-width`、`role`、`aria-label/aria-hidden`、`data-icon-key`。
- `innerHTML`/`textContent`/`src`/`href`/`xlink:href`/全部 `on*`/未知属性一律丢弃。
- 仍以 render 函数构建 VNode，无 v-html、无 DOM 字符串解析。

### 问题 3：修复非原始图标值强制转换

**根因**：`normalizeIconValue` 对任意输入直接 `String(value)`，会调用对象/数组/包装对象的自定义 `toString`/`valueOf`，可能被用于原型污染或副作用。

**实际修复**（`src/utils/iconRegistry.ts`）：
- 先判类型：原始 `string` 正常处理（NFC + 去变体选择符 + trim）；有限 `number` 安全转换；`NaN`/`Infinity` 回退。
- 数组、普通对象、`Date`、包装对象（`new String`）、函数、`Symbol`、`BigInt` 一律直接回退空串 → placeholder，**不调用 `String()`**，不触发自定义 `toString`/`valueOf`。
- 不修改、不污染注册表（注册表保持冻结，数量不变）。

### 问题 4：修复 decorative 可访问性语义

**根因**：原逻辑 label 优先于 decorative——`decorative=true` 且传入 `label` 时会输出 `role="img"`+`aria-label`，与“装饰图标仅 aria-hidden”语义冲突。

**实际修复**（`src/components/common/AppIcon.vue`）：
- `decorative=true` → 强制 `aria-hidden="true"`，即使传入 `label` 也不输出 `role`/`aria-label`。
- `decorative=false` 且 `label` 非空 → `role="img"` + `aria-label`。
- 无 label → 默认装饰图标，`aria-hidden="true"`。
- 调用方 attrs（`role`/`aria-label` 等）经白名单拦截，无法覆盖上述结果。

### 问题 5：修复目标选择弹窗国际化

**根因**：目标选择弹窗使用 `$t('batchImport.selectTargetPage')`（缺 `common.` 命名空间前缀）与硬编码 `aria-label="close"`，四语言下缺失键/文案错误。

**实际修复**（`src/App.vue`）：
- 目标提示 `{{ $t('common.batchImport.selectTargetPage') }}`（四个 locale 的 `common.json` 均已存在该键，未新增同义键）。
- 关闭按钮 `:aria-label="$t('common.close')"`。

---

## 二、修改文件清单

| 文件 | 变更 |
|---|---|
| `src/App.vue` | 新增 `buildBatchImportTargetPages()` 共享 helper（基于 `PageConfig.type`）；侧边栏/首页两入口共用；目标提示改用 `common.batchImport.selectTargetPage`；关闭按钮改用 `common.close` |
| `src/components/common/AppIcon.vue` | attrs 白名单（class/style/data-testid）；内部属性不可覆盖；decorative 强制 aria-hidden 并抑制 role/aria-label |
| `src/utils/iconRegistry.ts` | `normalizeIconValue` 类型安全：非原始值（数组/对象/包装对象/函数/Symbol/BigInt/非有限数字）不调用 `String()`，直接回退 |
| `src/tests/nav-icon-integration.spec.ts` | 重写批量导入集成测试（真实入口，不再直接调用 coordinator） |
| `src/tests/app-icon.spec.ts` | 新增 attrs 白名单/恶意 attrs/decorative+label 冲突测试 |
| `src/tests/icon-registry.spec.ts` | 新增非原始值强制转换安全测试 |

未修改：`src/utils/PageConfigManager.ts`、`src/types/page.ts`、`src/composables/useBatchImportCoordinator.ts`（均保持原样）。

---

## 三、测试文件逐个统计（Round 2A 相关）

| 文件 | tests | 本轮变更 |
|---|---|---|
| `src/tests/icon-registry.spec.ts` | 24 | +2（非原始值转换安全 / 不污染注册表冻结） |
| `src/tests/app-icon.spec.ts` | 16 | +4（恶意/冲突 attrs 不透传 / data-testid 白名单 / decorative+label 冲突 / decorative 时调用方 aria 不可覆盖） |
| `src/tests/nav-icon-integration.spec.ts` | 10 | 批量导入测试重写为真实入口（侧边栏 / 首页事件 / 点击目标进入导航链 / 四语言 i18n），移除绕过式直接调用 |
| `src/tests/round2a-emoji-gate.spec.ts` | 3 | 不变 |
| **小计** | **53** | |

---

## 四、定向与全量测试真实结果

**定向测试（6 个文件）**：
`icon-registry` + `app-icon` + `nav-icon-integration` + `round2a-emoji-gate` + `round3-navigation` + `batch-import-dialog`
→ **6 files, 107 passed, 0 failed**

**全量测试**（`npm run test:run` 同口径 `vitest run`）：
→ **186 files, 3974 passed, 5 skipped, 0 failed**

---

## 五、Build 与 TypeScript

| 项 | 结果 |
|---|---|
| build（`npm run build` / `vite build`） | ✓ 通过（约 5.4s） |
| tsc 总诊断数 | **35** |
| 历史错误数 | 35（与阶段 20 R5 / Round 3 基线一致） |
| 本轮新增错误 | **0** |

说明：修复过程中曾出现 1 条新增 tsc 错误（`normalizeIconValue` 内 `unknown` 上调用 `.normalize`，类型收窄问题），已通过直接 `typeof` 收窄修复；终态 tsc = 35（全为历史既有），本轮新增为 0。

---

## 六、数据库验收前后元数据

| 项 | 修复前 | 修复后 |
|---|---|---|
| size | 200704 | 200704 ✓ |
| LastWriteTimeUtc | 2026-07-27 17:25:41.177838000 +0800 | 2026-07-27 17:25:41.177838000 +0800 ✓ |
| SHA-256 | `7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa` | 同 ✓ |

仅读取元数据（`ls -la` / `sha256sum` / `stat`），未通过程序打开数据库。

---

## 七、Git 安全基线

| 项 | 值 |
|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| remote.origin.pushurl | DISABLED ✓ |
| push.default | nothing ✓ |
| git diff --check | 通过 ✓ |

---

## 八、未开始与未验证

- **未开始 Round 2B / 2C**：全站 Emoji 替换、locale 可见 Emoji 清理、`scripts/check-ui-emoji.js` 门禁均未实施；`configs/pages/*.json` 的 `emptyStateConfig.icon` / `toolbarConfig.items[].icon` 仍为 Emoji（属 Round 2B），本轮仅保留 Round 2A 局部门禁。
- **未验证事项**：无真实视觉截图验收（图标外观/深浅对比/高 DPI 由 Codex 在真实 Windows Electron 窗口人工核对）；`BatchImportDialog` 内 `$t('batchImport.title')` 等缺命名空间前缀的既有缺失键为 Round 3 遗留问题，不在本轮修复范围，未改动该组件。

---

**状态**：Round 2A 修复完成，等待 Codex 再次验收。
