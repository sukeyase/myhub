# 第 21 阶段 Round 2C 实施报告（剩余 Emoji 清理 + Electron 原生界面 + 四语言 + 全项目永久门禁）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 2C | **日期**: 2026-08-10
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；嵌套仓库 `src/fun-ui` HEAD `b79f4503af9a9580949a9897cddc4122d8709edc`（未变）
- **安全声明**: 全程未 commit / push / publish / PR / 分支；未 reset / checkout / clean / stash；未修改依赖与 package 文件；未访问或迁移真实 SaveData；未生成 AI 位图；未开始 Round 4 / 5。

---

## 一、实施前完整分类清单

对 `src/pages/**/*.vue`、`src/components/**/*.vue`、`src/fun-ui/**/*.vue`、`src/configs/**/*.ts`、`configs/**/*.json`、`src/locales/**/*.json`、`electron/**/*.js`、`public/**`（HTML/JS）、CSS/SCSS content 全量扫描，共 **343 处违规**（306 模板 + 20 locale + 12 electron category-ids 种子 + 5 public HTML）。分类与处置如下：

| 类别 | 说明 | 处置 |
|---|---|---|
| **A. 正式功能图标** | 关闭 `✕`、方向箭头 `←→▲▼▶◀`、搜索 `🔍`、文件夹 `📁📂`、编辑 `✏️`、删除 `🗑️`、播放 `▶`、刷新 `🔄`、勾选 `✓` 等模板内图标 | → AppIcon 规范键 |
| **B. 状态图标** | 警告 `⚠️`、成功 `✅`、失败 `❌`、加载 `⏳`、信息 `ℹ️` 等 | → AppIcon（warning/check-circle/x-circle/spinner/messages） |
| **C. Electron 原生界面** | 菜单 / 托盘 tooltip / 通知 / 对话框 / auto-updater 文案 | 检查后确认**已无 Emoji**；console.log 属日志（门禁豁免） |
| **D. locale 可见文案** | zh-CN/help.json 标题 Emoji（20 处）、四语言 categories.json 排序箭头 `↑↓`（12 处） | → 剥离 Emoji 保留纯文本含义 |
| **E. 用户内容** | 资源名/tag/正文 Emoji | **不修改**（本次未涉及） |
| **F. 测试夹具** | 测试文件中的 legacy/unknown Emoji 输入 | 整体豁免（src/tests） |
| **G. 注释/日志** | 生产代码注释与 console.log 内 Emoji | 门禁豁免（不渲染为 UI）；本轮未改动日志控制流 |
| **H. 普通标点/数学/版权符号** | `·` `×` `÷` `©` `∅` `±` 等 | 不误报（门禁正则不含） |

**脚本级正式图标配置字段**（模板不直接输出，但 §7 要求规范键）：UserView userTabs、ResourceView/ResourceHomeView resourceConfigMap、PetMenu tabs、PetMenuShop shopItems、MessageCenterView messageTabs、ExpandableResourceFolderCard/ResourceFolderCard 右键菜单、DetailPanel 运行状态文本。逐一改为规范键。

---

## 二、修改文件清单

### 新增文件
| 文件 | 说明 |
|---|---|
| `scripts/check-ui-emoji.js` | **全项目 UI Emoji 永久门禁**（可导出纯函数 + CLI，exit code） |
| `src/tests/round2c-emoji-gate.spec.ts` | 门禁自测（20 tests，覆盖 §11 全部 12 项要求） |
| `src/tests/round2c-ui.spec.ts` | 关键替换组件真实 mount（11 tests） |
| `src/assets/icons/{trophy,shopping-cart,coins,apple,gift,window,sun}.svg` | 7 个新规范键 SVG（Round 2C 需要） |

### 修改文件（本轮直接修改，含代理并行清理）
**Vue 模板清理（4 个并行代理 + 本人跟进，共 ~90 文件）**：
- 页面（~20）：`src/pages/{CategoryResourceView,CollectionsView,DatabaseView,DebugView,FolderWindowPage,MessageCenterView,ResourceView,ResourceHomeView,ScraperLibraryView,SponsorView,WorkshopView,UserView}.vue`、`src/pages/user/{ProfileView,StatisticsView}.vue`、`src/pages/video/{AddVideoDialog,VideoSelector}.vue`
- 组件（~45）：`src/components/{BatchAddTagDialog,BatchDeleteConfirmDialog,BatchDeleteTagDialog,BookmarkImportDialog,ChildResourceCoverGrid,ComicViewer,FolderBreadcrumb,FolderChildrenGrid,FolderCoverPicker,FolderDeleteConfirmDialog,FolderPickerDialog,GroupCreateDialog,GroupMergeConfirmDialog,GroupPickerDialog,GroupSplitDialog,InsertDriveDialog,MediaGroupCard,MediaGroupDetailPanel,PageConfigEditor,PasswordInputDialog,PathUpdateDialog,PdfReader,ResourceFolderEditDialog,ResourceMetadataForm,ResourcesEditDialog,ScraperUpdateDialog,SyncTagsDialog,TagSelectionPanel,TextReader}.vue`、`src/components/{settings,video,image,pet,epub-reader-v2,help,category,home}/**`
- fun-ui（~15）：`src/fun-ui/{basic/DataTable/FunDataTable,data-display/Achievement/FunAchievementItem,data-display/EmptyState/FunEmptyState,data-display/Statistic/FunStatistic,data-input/DropZone/FunDropZone,data-input/Rate/FunRate,data-input/ShortcutInput/FunShortcutInput,feedback/Alert/FunAlert,feedback/ConfirmDialog/FunConfirmDialog,feedback/Modal/FunModal,feedback/Notification/FunNotification,navigation/Menu/FunMenu,navigation/Pagination/FunPagination}.vue`
- 本人跟进修复：`src/components/pet/{PetMenu,PetMenuShop,EarningsResourceItem}.vue`、`src/components/{DetailPanel,ExpandableResourceFolderCard,ResourceFolderCard,help/HelpSidebar}.vue`、`src/pages/{UserView,ResourceView,ResourceHomeView,MessageCenterView}.vue`

**图标系统**：`src/utils/iconRegistry.ts`（IconKey + 7 新键 + legacy 映射 + 中文别名）、`src/assets/icons/icon-data.json`（65→72）

**配置规范化**：`src/router/index.ts`（17 个 meta.icon → 规范键）、`electron/database/category-ids.js`（SYSTEM_CATEGORY_SEED 10 个 icon → `icon:<key>`）

**locale**：`src/locales/{zh-CN,zh-TW,ja,en}/categories.json`（排序标签箭头→纯文本）、`src/locales/zh-CN/help.json`（20 处标题剥离 Emoji）

**public**：`public/html/{blank-tab,pet,video-player}.html`（📄☰➤❤️❌ → 内联 SVG / 纯文本）

**Electron**：`electron/window/main-window.js`、`electron/window/video-window.js` 等 27 文件的 console.log 已核实为日志（门禁豁免，未改动控制流）；原生菜单/托盘/通知文案确认零 Emoji（`electron/menu/app-menu.js`、`electron/tray/system-tray.js`、`electron/services/auto-updater.js`）

**测试适配**：`src/tests/{resource-folder-ui,media-group-ui,media-group-ui-integration,category-repository}.spec.ts`（关闭按钮 `$t('common.close')` 需 i18n mock；种子 icon 断言改为规范键）

---

## 三、旧图标 → canonical key 映射

沿用 Round 2A/2B 注册表，新增 7 键。完整映射：

| 旧 | 键 | 旧 | 键 | 旧 | 键 |
|---|---|---|---|---|---|
| ✕ | close | ✓ | check | ⚠️ | warning |
| ✅ | check-circle | ❌ | x-circle | ⏳ | spinner |
| 🔍 | search | 📁 | folder | 📂 | folder-open |
| 📄 | file | ✏️ | edit | 🗑️ | trash |
| 🔄 | refresh | ▶ | play | ◀ | chevron-left |
| → | chevron-right | ← | chevron-left | ▲ | chevron-up |
| ▼ | chevron-down | 👁️ | eye | ⭐ | star-filled |
| 🎮 | game | 💾 | software | 🖼️ | manga |
| 🎬 | video | 📺 | anime | 📚 | novel |
| 🌐 | website | 🎵 | audio | 📦 | other |
| 📋 | changelog/clipboard | 📢 | messages | ❓ | help |
| ❤️ | favorites | ➕ | plus | 📥 | import |
| ⏹️ | stop | ⏮️ | skip-back | ⏸️ | pause |
| ⏭️ | skip-forward | 🔀 | shuffle | 🔁 | repeat |
| 🔊 | volume | 🔇 | volume-mute | 📸 | camera |
| 📊 | chart | 🔖 | bookmark | 🔗 | link |
| 🏷️ | tag | 🔓 | unlock | 🗜️ | archive |
| 🐾 | paw | 🧩 | puzzle | 🎨 | palette |
| ⌂ | home | 👤 | user | 🗃️ | category-center |

**Round 2C 新增键**：🏆→trophy、🛒→shopping-cart、💰→coins、🍎→apple、🎁→gift、🪟→window、☀→sun（EPUB 阅读器亮度图标）

---

## 四、Electron 原生文案修改清单

- **Menu.buildFromTemplate**（`electron/menu/app-menu.js`）：标签「文件/新建/打开/退出/编辑/撤销/重做/剪切/复制/粘贴/视图/窗口」等——**已零 Emoji，无需修改**。
- **托盘**（`electron/tray/system-tray.js`）：`tray.setToolTip('Green Resource Manager')`、菜单「显示主窗口/最小化到托盘/设置/退出」——**已零 Emoji**。
- **通知**（`displayBalloon` / `new Notification`）：title/content 由调用方传入——硬编码部分零 Emoji。
- **对话框**（`dialog.showErrorBox` `electron/main.js`：「数据库迁移失败」等）：**已零 Emoji**。
- **auto-updater**（`electron/services/auto-updater.js`：「发现新版本」「更新就绪」「现在重启」「稍后重启」）：**已零 Emoji**。
- 本轮 `electron/**` 中所有 Emoji 均为 `console.log/console.warn` 调试日志（27 文件、187 行），按 §5.G 门禁豁免（不渲染为 UI），**未改动日志控制流**。

---

## 五、四语言修改清单

| 语言 | 文件 | 修改 |
|---|---|---|
| zh-CN | `categories.json` | `名称 ↑/↓` → `名称（升序/降序）`、`加入时间 ↓` → `加入时间（降序）` |
| zh-TW | `categories.json` | `名稱 ↑/↓` → `名稱（升序/降序）`、`加入時間 ↓` → `加入時間（降序）` |
| ja | `categories.json` | `名前 ↑/↓` → `名前（昇順/降順）`、`追加日時 ↓` → `追加日時（降順）` |
| en | `categories.json` | `Name ↑/↓` → `Name (ascending/descending)`、`Added ↓` → `Added (descending)` |
| zh-CN | `help.json` | 20 处标题剥离 Emoji（`📚 帮助中心`→`帮助中心` 等），保留文字含义 |
| zh-TW / ja / en | help.json | 扫描确认零 Emoji（无需修改） |

键结构保持一致（仅值改变），无新增/删除键；未翻译用户资源内容。

---

## 六、新增 SVG 清单与安全验证

**新增 7 键**（`src/assets/icons/`）：`trophy`（成就）、`shopping-cart`（商店）、`coins`（金币/收益）、`apple`（食物）、`gift`（礼物）、`window`（新窗口）、`sun`（亮度/日间）。

安全验证（`icon-registry.spec.ts` + `round2b-emoji-gate.spec.ts` + 人工核验）：全部
- **24×24 viewBox** ✓
- **currentColor** ✓
- **无 `<script>` / `<style>` / `<foreignObject>`** ✓
- **无外部 URL / data URL / 位图 / Emoji**（xmlns 标准命名空间除外）✓
- 注册表键与 SVG 文件一一对应（72 键 / 72 文件）✓

---

## 七、永久门禁扫描范围与 allowlist

`scripts/check-ui-emoji.js` 扫描范围：
1. **全部正式 Vue 模板**（`src/**/*.vue`，`@vue/compiler-sfc` 完整解析，不用 indexOf 截取；无模板渲染函数组件合法跳过）
2. **Vue `<style>` 段 CSS `content:` 属性**（伪元素图标不得用 Emoji/符号冒充）
3. **正式图标配置字段**：`configs/pages/*.json`（icon/emptyIcon/noResultsIcon/noPageDataIcon/actionIcon/toolbar）、`src/configs/resources/*.ts`、`src/router/index.ts` meta.icon
4. **全部 locale JSON 可见字符串**（`src/locales/{zh-CN,zh-TW,ja,en}/*.json`）
5. **Electron 用户可见字符串**（`electron/**/*.js` + `public/js/**/*.js`，`@babel/parser` AST，排除 console.* 与注释）
6. **public 用户可见 HTML**（`public/**/*.html`）
7. **CSS/SCSS content**（`src/styles/**/*.{css,scss}`）

**排除**：node_modules、dist、SaveData、Backups、deepseek-tasks/results、测试临时目录。

**测试策略**：`src/tests` 整体豁免（测试夹具保留 unknown/legacy Emoji 输入合法）；正式生产代码不被测试 allowlist 豁免。

**allowlist**：集中定义、精确路径、用途明确、**当前为空**（清理后无生产豁免）；禁止「整个 src 目录」或宽泛正则豁免；`isAllowlisted` 只对精确路径生效（自测验证不能豁免相邻未授权文件）。

**失败行为**：违规输出 `文件:行:列 字符 上下文`；exit code 非 0；SFC/JSON/JS 解析失败一律报错退出，禁止静默跳过；脚本不写文件、不改代码。

---

## 八、门禁自测与组件行为测试

### round2c-emoji-gate.spec.ts（20 tests）覆盖 §11 全部 12 项
1. 嵌套 `<template v-for>` 后半段 Emoji 能发现 ✓
2. HTML 注释既定处理（忽略）✓
3. locale JSON 中 Emoji 能发现（含行列）✓
4. JSON 图标字段中 Emoji 能发现 ✓
5. Electron Menu label 中 Emoji 能发现 ✓
6. CSS content 中 Emoji 能发现 ✓ + Vue `<style>` content ✓
7. 普通标点（`·×÷©∅±`）不误报 ✓
8. 测试夹具按明确 allowlist 处理（src/tests 豁免、生产不豁免）✓
9. allowlist 不能豁免相邻未授权文件 ✓
10. 非法 SFC/JSON/JS 解析必须失败 ✓
11. 错误输出包含路径、行号和字符 ✓
12. 真实项目运行门禁 exit code 0 ✓

### round2c-ui.spec.ts（11 tests）真实 mount
FunMenu（图标 AppIcon/回退 placeholder/折叠箭头/子菜单）、FunStatistic（icon prop→AppIcon，不显示文字键名）、FunRate（star-filled）、FunShortcutInput（edit）、EarningsResourceItem（game 规范键/aria-hidden/loading）、UserView（user/trophy/chart 三 tab）、PetMenuShop（apple/gift + buy 事件）、PetMenu（chart/favorites/shopping-cart/other/coins/novel + tab 切换）。

---

## 九、每个测试文件测试数

| 文件 | tests |
|---|---|
| `round2c-emoji-gate.spec.ts`（新增） | 20 |
| `round2c-ui.spec.ts`（新增） | 11 |
| `icon-registry.spec.ts` | 24 |
| `app-icon.spec.ts` | 16 |
| `nav-icon-integration.spec.ts` | 10 |
| `round2a-emoji-gate.spec.ts` | 3 |
| `round2b-ui.spec.ts` | 12 |
| `round2b-emoji-gate.spec.ts` | 10 |
| `round2b-grv-folder-menu.spec.ts` | 1 |
| `round3-navigation.spec.ts` | 41 |
| `batch-import-dialog.spec.ts` | 12 |
| **定向小计** | **160** |

---

## 十、定向与全量测试原始统计

**定向（11 files）**：
`icon-registry + app-icon + nav-icon-integration + round2a-emoji-gate + round2b-ui + round2b-emoji-gate + round2b-grv-folder-menu + round3-navigation + batch-import-dialog + round2c-emoji-gate + round2c-ui`
→ **11 files, 160 passed, 0 failed**

**全量**（`npm run test:run`）：
→ **191 files, 4030 passed, 5 skipped, 0 failed**
（较 Round 2B 的 189 files / 3999 passed 净增 2 个测试文件、31 个断言；首轮出现 5 个文件 30 个失败——4 个为 dialog 关闭按钮新增 `$t('common.close')` 需 i18n mock、1 个为种子 icon 规范键断言——已修复并复跑全量通过）

**性能测试**：首轮全量中 `recommendation-performance.spec.ts` PERF-12 因机器并行负载超时失败；**单独复跑该文件 14 passed 0 failed**（30.83s 在预算内），符合任务要求的不放宽预算、单独复跑、如实记录。

---

## 十一、Build 与 TypeScript

| 项 | 结果 |
|---|---|
| build（`vite build`） | ✓ 通过（约 4.9s） |
| tsc 总诊断数 | **35** |
| 历史错误 | 35（全部在既有 composables/NotificationService，与阶段 20 R5 / Round 2B 基线一致） |
| 本轮新增错误 | **0**（所有新增/修改文件无 tsc 报错） |
| git diff --check | 通过（仅 CRLF 换行提示，非错误） |

---

## 十二、35 个历史 tsc 错误与本轮新增区分

35 个历史错误全部位于：`src/utils/NotificationService.ts`(4)、`src/composables/{createResourcePage,game/*,image/*,novel/*,video/*,audio/*,useResourceFilter,useResourceDragDrop}.ts` 等——均为阶段 20 既有类型错误（`ResourceField` 泛型、缺失 `../../types/*` 模块、`EventTarget.contains` 等），**与 Round 2C 改动无关**。逐文件 grep 确认 `round2c` / 本轮修改文件（iconRegistry、AppIcon、UserView、ResourceView、PetMenu*、FunMenu、FunStatistic、HelpSidebar、category-ids、check-ui-emoji 等）**零报错**。

---

## 十三、主仓库与嵌套 fun-ui Git 状态

| 项 | 值 |
|---|---|
| 主仓库 HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| remote.origin.pushurl | DISABLED ✓ |
| push.default | nothing ✓ |
| git diff --check | 通过 |
| 嵌套仓库 HEAD | `b79f4503af9a9580949a9897cddc4122d8709edc` ✓ 未变 |
| 嵌套 status | `M` 13 个 fun-ui 文件（本轮清理：FunDataTable/FunAchievementItem/FunEmptyState/FunStatistic/FunDropZone/FunRate/FunShortcutInput/FunAlert/FunConfirmDialog/FunModal/FunNotification/FunMenu/FunPagination）+ 既有 `FunContextMenu.vue`（Round 2B，保留） |
| 嵌套 diff --check | 通过 |

嵌套仓库命令均以 `git -c safe.directory=...` 单次注入执行，未修改全局 `safe.directory`；未在嵌套仓库 commit/checkout/reset/clean/stash。

---

## 十四、数据库验收前后元数据

| 项 | 修复前 | 修复后 |
|---|---|---|
| size | 200704 | 200704 ✓ |
| LastWriteTimeUtc | 2026-07-27 17:25:41.177838000 +0800 | 同 ✓ |
| SHA-256 | `7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa` | 同 ✓ |

仅读取元数据（`stat` / `sha256sum`），未通过 SQLite / 应用 / 测试代码打开数据库。

---

## 十五、未验证的真实视觉事项

- 图标形状/深浅主题对比/高 DPI 清晰度/窄侧栏对齐：未做真实 Windows Electron 窗口截图验收，需 Codex 人工核对。
- 帮助文档、EPUB 阅读器、pet 菜单等在真实窗口中的图标渲染观感未验证。
- `FunStatistic` / `EarningsResourceItem` / `PetMenuShop` 等图标由 AppIcon 渲染，视觉尺寸（size 16-48）需真实窗口确认。

## 十六、明确声明

**未开始 Round 4**（页面布局重构、AppStateBlock/AppPageHeader/AppChip 共享组件、令牌化）；
**未开始 Round 5**（A/B/D 正式背景、Logo、默认封面、空状态、马剃天爱星角色资产、resolveCover/assetRegistry、主题包收尾）；
**未生成任何 AI 位图**；未确定最终字体或页面视觉风格。

---

**状态**：Round 2C 完成，等待 Codex 实际验收。不继续其他阶段。
