# 第 21 阶段 Round 2B 实施报告（主要页面与组件 Emoji 功能图标替换）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 2B | **日期**: 2026-08-10
- **基线**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **参考**: `21-design-report.md`（v3）、`21-style-gate-preparation.md`、`21-round2a-report.md`、`21-round2a-fix-report.md`
- **安全声明**: 全程未 commit / push / publish / PR / 分支；未 reset / checkout / clean / stash；未修改依赖与 package 文件；未访问或迁移真实 SaveData；未生成 AI 位图；未开始 Round 2C / 4 / 5。

---

## 一、实施前 Emoji/符号清单与分类

对 `src/pages/**/*.vue`、`src/components/**/*.vue` 模板段、`configs/pages/*.json`、`src/configs/resources/*.ts` 做全量扫描，共 **324 行模板命中**。分类如下：

| 类别 | 代表字符 | 处置 |
|---|---|---|
| 页面功能/状态图标 | 🔍 ⏳ ⚠️ ☆ ★ ⭐ 🗃️ 🗂️ ✕ ↑ ↓ ➡️ ✏️ 🗑️ 📄 📁 🎞️ ➕ | 替换为 AppIcon |
| 配置图标（pages JSON） | 🎮 🖼️ 📺 🎵 📚 📦 💾 🎬 🌐 🔖 📥 ➕ | 规范化为 `icon:<key>` |
| 配置图标（resources TS） | 👁️ ▶️ ⏹️ 📁 ✏️ 🗑️ 📖 📚 🖼️ 📸 📊 🗜️ 🔗 🔄 | 规范化为 `icon:<key>` |
| 播放器控制 | ⏮️ ⏸️ ▶️ ⏭️ 🔀 🔁 🔂 🔇 🔊 ⬇️ ⬆️ 📋 🎵 × | 替换为 AppIcon |
| 空状态/详情操作 | ⚠️ 📦 📁 🔗 ⭐ 🗂️ | 替换为 AppIcon |
| 工具栏/右键菜单 | ➕ 📁 📑 🏷️ 🗃️ 🗑️ 📥 🔓 📂 | 替换为 AppIcon / 规范键 |
| locale 文案内嵌 | search.title `🔍`、favorites.emptyHint `⭐` | 清理为纯文本 |
| 不替换（用户内容/日志/注释） | console.log/console.warn 内 Emoji、HTML 注释内箭头（`→`） | 保留，不误报 |
| 普通标点/数学符号 | `·`、`∅`（排除指示）等 | `∅` 替换为 AppIcon x-circle，其余标点保留 |

---

## 二、修改文件清单

**页面（4）**：`src/pages/{SearchView,FavoritesView,CategoryCenterView,SettingsView}.vue`
**组件（13）**：`src/components/{MediaCard,DetailPanel,GenericResourceView,GlobalAudioPlayer,BatchImportDialog,BaseView,Toolbar,FilterSidebar,ContextMenu}.vue`、`src/components/home/ResourceCard.vue`、`src/components/category/{CategoryDeleteConfirmDialog,CategoryEditDialog,CategoryPickerDialog}.vue`
**fun-ui（1）**：`src/fun-ui/feedback/ContextMenu/FunContextMenu.vue`
**注册表/资产**：`src/utils/iconRegistry.ts`、`src/assets/icons/icon-data.json`、`src/assets/icons/*.svg`（65 个）
**配置**：`configs/pages/*.json`（10 个，emptyState/toolbar 图标字段）、`src/configs/resources/*.ts`（11 个，actions/detailActions 图标字段）
**locale（8 处）**：`src/locales/{zh-CN,zh-TW,ja,en}/search.json`（title）、`src/locales/{zh-CN,zh-TW,ja,en}/common.json`（favorites.emptyHint）
**测试**：新增 `round2b-ui.spec.ts`、`round2b-emoji-gate.spec.ts`；修改 `batch-import-dialog.spec.ts`（i18n fixture 结构）、`category-center-view.spec.ts`（上移按钮定位）、`favorites-view-sync.spec.ts`、`search-view-integration.spec.ts`、`favorites-detail-panel.spec.ts`（星标断言改 data-key）

---

## 三、旧图标 → canonical key 映射

| 旧 | key | 旧 | key | 旧 | key |
|---|---|---|---|---|---|
| 🏠 | home | 🔍 | search | ⭐ ★ | star-filled |
| ☆ | star-outline | ✕ | close | ⏳ | spinner |
| ⚠️ | warning | 🗃️ | category-center | 🗂️ | folder |
| ➕ | plus | ✏️ | edit | ↑ ▲ | chevron-up |
| ↓ ▼ | chevron-down | ➡️ ▶ | chevron-right | 🗑️ | trash |
| 📄 | file | 📁 | folder | 🎞️ 🎬 | video |
| 🎮 | game | 🖼️ | manga / single-image | 📺 | anime |
| 🎵 | audio | 📚 | novel | 📦 | other |
| 💾 | software | 🌐 | website | 🔖 📑 | bookmark |
| 📥 | import | 👁️ | eye | ▶️ | play |
| ⏹️ | stop | 📖 | novel | 📸 | camera |
| 📊 | chart | 🗜️ | archive | 🔗 | link |
| 🔄 🔁 | refresh / repeat | 🏷️ | tag | 🔓 | unlock |
| ⏮️ | skip-back | ⏸️ | pause | ⏭️ | skip-forward |
| 🔀 | shuffle | 🔂 | repeat | 🔇 | volume-mute |
| 🔊 | volume | ⬇️ | chevron-down | ⬆️ | chevron-up |
| 📋 | clipboard | ✓ | check | 🎯 🤖 🚀 | placeholder（未知回退） |

---

## 四、新增 SVG 清单及安全验证

新增 **19** 个键（共 **65**）：`file, palette, puzzle, paw, tag, unlock, link, clipboard, pause, skip-back, skip-forward, shuffle, repeat, volume, volume-mute, camera, chart, archive, bookmark`。

安全验证（`round2b-emoji-gate.spec.ts` + `icon-registry.spec.ts`）：24×24 viewBox、`currentColor`、无 script/style/foreignObject、无外部 URL/data URL/位图/Emoji；注册表键与 SVG 文件一一对应。

---

## 五、测试文件统计

| 文件 | tests | 说明 |
|---|---|---|
| `round2b-ui.spec.ts` | 7 | Toolbar/BaseView/GlobalAudioPlayer/FunContextMenu/BatchImportDialog 真实 mount |
| `round2b-emoji-gate.spec.ts` | 5 | 本轮生产文件模板/图标字段门禁（不误报日志/注释/夹具） |
| `icon-registry.spec.ts` | 24 | 注册表完整性（含新增键） |
| `app-icon.spec.ts` | 16 | AppIcon 渲染/安全 |
| `nav-icon-integration.spec.ts` | 10 | Round 2A 主导航回归 |
| `round2a-emoji-gate.spec.ts` | 3 | Round 2A 局部门禁 |
| 既有页面测试新增断言 | +3 | SearchView/FavoritesView/CategoryCenterView 渲染 AppIcon 无 Emoji |

---

## 六、定向与全量测试原始统计

**定向（Round 2A 全部 + 本轮新增 + 批量导入/播放器/搜索/收藏/分类回归）**：
`icon-registry + app-icon + nav-icon-integration + round2a-emoji-gate + round2b-ui + round2b-emoji-gate + round3-navigation + batch-import-dialog` → **8 files, 119 passed, 0 failed**

**全量**（`npm run test:run` 同口径）：
→ **188 files, 3989 passed, 5 skipped, 0 failed**（较 Round 2A 的 186 files / 3974 passed 净增 2 个测试文件、15 个断言）

---

## 七、Build 与 TypeScript

| 项 | 结果 |
|---|---|
| build（`vite build`） | ✓ 通过（约 4.5s） |
| tsc 总诊断数 | **35** |
| 历史错误 | 35（与阶段 20 R5 / Round 2A 基线一致） |
| 本轮新增错误 | **0**（所有新增/修改文件无 tsc 报错） |
| git diff --check | 通过（并清理了资源配置文件中 142 行既有/新增的尾部空白） |

---

## 八、数据库验收前后元数据

| 项 | 修复前 | 修复后 |
|---|---|---|
| size | 200704 | 200704 ✓ |
| LastWriteTimeUtc | 2026-07-27 17:25:41.177838000 +0800 | 2026-07-27 17:25:41.177838000 +0800 ✓ |
| SHA-256 | `7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa` | 同 ✓ |

仅读取元数据，未通过程序打开数据库。

---

## 九、Git 安全配置

| 项 | 值 |
|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| remote.origin.pushurl | DISABLED ✓ |
| push.default | nothing ✓ |

---

## 十、未开始项与未验证项

- **未开始 Round 2C**：全仓库最终 Emoji 门禁脚本（`scripts/check-ui-emoji.js` + allowlist）、Electron 菜单/托盘/系统通知完整清理、测试日志与历史注释清理。
- **未开始 Round 4 / 5**：页面视觉重构、AppStateBlock/AppPageHeader/AppChip、AI 背景/角色/默认封面/插图、主题定稿、字体体系重构。
- **范围外保留**：help 章节、StatisticsView、MessageCenterView、pet 组件、video folder、settings 子组件等未列入本轮清单的 Emoji 留待后续；`configs/resources/*.ts` 中 `🗜️/📸/📊` 等语义图标已映射到新键，未新增同义重复键。
- **未验证真实视觉项**：图标外观/深浅主题对比/高 DPI 清晰度等未做真实窗口截图验收，需 Codex 在 Windows Electron 窗口人工核对（§13 清单）。

---

**状态**：Round 2B 完成，等待 Codex 验收。不开始 Round 2C。
