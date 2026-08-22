# 第 21 阶段 Round 2B 验收修复报告

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 2B 修复轮 | **日期**: 2026-08-10
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；嵌套仓库 `src/fun-ui` HEAD `b79f4503af9a9580949a9897cddc4122d8709edc`（未变）
- **安全声明**: 全程未 commit / push / publish / PR / 分支；未 reset / checkout / clean / stash；未修改依赖与 package 文件；未访问或迁移真实 SaveData；未生成 AI 位图；未开始 Round 2C / 4 / 5。

---

## 一、门禁为什么漏检

旧实现用 `src.indexOf('<template>')` 与 `src.indexOf('</template>')` 截取模板段。当模板内出现**嵌套 `<template v-for>` / `<template v-if>`** 时，`indexOf('</template>')` 命中第一个**嵌套结束标签**，导致外层真实模板的后半段（嵌套 template 结束之后的所有渲染节点）完全不在扫描范围内。

## 二、SFC 正确解析方式

改用项目已有的 **`@vue/compiler-sfc`**：

```ts
import { parse } from '@vue/compiler-sfc'
const result = parse(source, { filename })
const tpl = result.descriptor.template.content   // 完整模板，不做手写截取
```

- `extractTemplateContent(source, filename)`：模板缺失或 `parse()` 报错一律 `throw`（必须失败，不跳过）。
- `scanTemplate(tpl)`：先移除 HTML 注释与 `console.*` 字符串字面量（调试日志，不渲染），再扫描 Emoji/符号。
- 自测（门禁自身的防回归测试）：
  1. 嵌套 `<template v-for>` 结束之后的 `📄` 能被发现；
  2. 嵌套 `<template v-if>` 结束之后的 `🗑️` 能被发现（按基础码点断言）；
  3. HTML 注释中的 `🚀` 按既定规则忽略；
  4. `console.log('📋 调试')` 不误报（调试日志不渲染）；
  5. 未闭合模板的解析错误必须抛错。

## 三、三处实际代码修复

| 文件 | 修复 |
|---|---|
| `src/components/MediaCard.vue` | `<span class="running-icon">▶️</span>` → `<span class="running-icon"><AppIcon name="play" decorative size="12" /></span>`。保留 `running-icon` 样式钩子与 `stat.showRunningStatus && isRunning` 业务条件。 |
| `src/components/DetailPanel.vue` | `<h4 class="group-section-title">🔗 {{ groupLabel }}</h4>` → `<h4 class="group-section-title"><AppIcon name="link" decorative size="14" /> {{ groupLabel }}</h4>`。保留 `groupLabel`、`open-group` 点击与现有样式。 |
| `src/components/GenericResourceView.vue` | `handleFolderContextMenu` 中 `editFolder` 图标 `✏️` → `icon:edit`、`deleteFolder` 图标 `🗑️` → `icon:trash`。key/label/action/确认流程/删除语义未变；注释中的历史示例未动。 |

同时全量复核本轮报告的“已修改生产文件”：模板段（SFC 完整解析）与脚本 `icon/emptyIcon/noResultsIcon/noPageDataIcon/actionIcon` 配置字段均无残留功能 Emoji；console 日志、注释与用户数据未误删（门禁明确豁免）。

## 四、门禁自测与真实 mount 测试

- **门禁自测**（`round2b-emoji-gate.spec.ts`，10 tests）：上述 5 条扫描器自测 + 5 条全量生产文件门禁（18 个 .vue 模板 / iconRegistry+icon-data.json+SVG / configs 图标字段 / 无 v-html / SVG 数量一致）。
- **真实 mount**：
  - `MediaCard`（`round2b-ui.spec.ts`）：`cardStats.showRunningStatus=true` 且 `isRunning=true` → 断言 `.running-icon svg.app-icon[data-icon-key="play"]` 存在、`aria-hidden="true"`、HTML 不含 `▶/▶️`、保留“运行中”；`isRunning=false` 时 `.running-icon` 不渲染（业务条件不变）。
  - `DetailPanel`（`round2b-ui.spec.ts`）：传入 `groupData` → 断言 `link` AppIcon 存在、`groupLabel`（“所属媒体组”）正常显示、点击 `.group-info` 仍发出 `open-group` 事件（payload `['mg1']`）、输出不含 `🔗`；无 `groupData` 时不渲染该区块。
  - `GenericResourceView`（`round2b-grv-folder-menu.spec.ts`）：真实 mount，捕获 `handleFolderContextMenu` 传给 BaseView 的 `menuItems`，断言 `editFolder`/`deleteFolder` 图标为规范键（`icon:edit` / `icon:trash`）、不含 Emoji、key/label 语义保留——不依赖 FunContextMenu 在渲染末端补救。

## 五、定向与全量测试统计

**定向（9 files）**：
`icon-registry + app-icon + nav-icon-integration + round2a-emoji-gate + round2b-ui + round2b-emoji-gate + round2b-grv-folder-menu + round3-navigation + batch-import-dialog`
→ **9 files, 129 passed, 0 failed**

**全量**（`npm run test:run` 同口径）：
→ **189 files, 3999 passed, 5 skipped, 0 failed**
（首轮即通过；`recommendation-performance.spec.ts` 无超时波动，无需复跑）

## 六、Build / TypeScript / git diff --check（主仓库）

| 项 | 结果 |
|---|---|
| build（`vite build`） | ✓ 通过（约 5.0s） |
| tsc 总诊断数 | **35**（全部历史，本轮新增 **0**） |
| git diff --check | 通过 |

## 七、嵌套仓库 src/fun-ui

| 项 | 值 |
|---|---|
| HEAD | `b79f4503af9a9580949a9897cddc4122d8709edc` ✓ 未变 |
| status --short | ` M feedback/ContextMenu/FunContextMenu.vue`（Round 2B 已存在的未提交修改，本轮未再改动） |
| diff --check | 通过 |

命令均以 `git -c safe.directory=...` 单次注入执行，未修改全局 `safe.directory`；未在嵌套仓库 commit/checkout/reset/clean。

## 八、数据库验收前后元数据

| 项 | 修复前 | 修复后 |
|---|---|---|
| size | 200704 | 200704 ✓ |
| LastWriteTimeUtc | 2026-07-27 17:25:41.177838000 +0800 | 2026-07-27 17:25:41.177838000 +0800 ✓ |
| SHA-256 | `7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa` | 同 ✓ |

仅读取元数据，未通过 SQLite/应用打开数据库。

## 九、Git 安全配置

| 项 | 值 |
|---|---|
| 主仓库 HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| remote.origin.pushurl | DISABLED ✓ |
| push.default | nothing ✓ |

## 十、未开始项与未验证项

- **未开始 Round 2C / 4 / 5**：全站最终 Emoji 门禁脚本、Electron 菜单/托盘/通知清理、测试日志/历史注释清理、页面视觉重构、AI 资产生成、主题定稿等均未实施。
- **范围外保留**：本轮清单之外的页面（help 章节、统计页、消息中心、pet、video folder、settings 子组件等）的 Emoji 仍留待后续。
- **未验证真实视觉项**：图标外观/深浅对比/高 DPI 未做真实窗口截图验收，需 Codex 在 Windows Electron 窗口人工核对。

---

**状态**：Round 2B 修复完成，等待 Codex 再次验收。不开始 Round 2C。
