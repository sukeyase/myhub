# 第 21 阶段设计报告（修订版 v3）：前端 UI、导航、字体与主题体系重构（实施前设计）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21（仅设计，未修改任何项目代码）
- **基于**: 第 20 阶段 Round 5 v3 已验收（HEAD = 4643cb00e9717c13cdae53de51c5aa62c31c86a2）
- **检查日期**: 2026-08-09（v1 / v2 修订 / v3 修订，均当日）
- **范围**: 设计报告 + 完整视觉资产盘点（66 个图片文件逐文件）+ Emoji 归零方案 + AI 资产生成规范 + 主题体系与安全模型
- **重要声明**: 本轮（含 v2、v3 修订）**未修改任何项目代码、未运行测试、未安装依赖、未执行任何 Git 写操作、未创建任何备份**。以下全部为实施前设计。

## 修订说明（v2 → v3）

### v2 已完成的修订（保留，全部继续有效）
1. **删除全部违反 Git 安全约束的设计**——报告内不再出现 commit/revert/reset/checkout/clean/分支/push/PR 等任何 Git 写操作建议；回滚策略改为精确反向 apply_patch。
2. **新增主题包安全模型**（§10.6）。
3. **修正 appearance 持久化设计**：选型 B（`appearance.background` 整对象更新），含路径白名单、字段校验、钳制、迁移幂等与并发兼容（§6.4）。
4. **重生成完整视觉资产清单**：实测 66 个图片文件，逐文件明细见附录 A。
5. **新增美术风格确认门（Style Gate）**：实施顺序为 Round 1 基础设施 → Style Gate 样张与用户确认 → 批量生成（§11、§21）；"1.8px 描边"等全部降级为候选值。
6. **修正字体设计**：按四语言分别设计系统字体栈（zh-CN/zh-TW/ja/en），Noto/思源仅作可选回退（§5.2）。
7. **修正高 DPI 测试描述**：jsdom 边界明确化，真实 DPI 验收必须在 Electron 窗口进行并保存截图，无法截图的项目标记"未验证"（§12、§13）。
8. **收紧 Emoji 门禁**：精确扫描范围 + 逐条白名单，拒绝目录级豁免；未知配置图标必须回退 placeholder SVG（§12.3）。

### v3 修订内容（本版）
1. **自定义背景与主题包背景分流**（§6.1、§6.4、§10.5、§10.6）：新增显式来源字段 `background.source = 'user' | 'theme' | 'none'`，禁止按路径格式猜测来源。**用户自选背景允许文件选择器给出的任意绝对本地路径（不要求位于 SaveData/Themes）**；主题包背景仅允许主题目录内相对路径（realpath 包含校验）。修正 v2 将两类背景一律限制在主题根内的错误。补充两类来源的独立测试。
2. **修正推荐开关状态机并发设计**（§6.4、§12.2）：以 `src/pages/SettingsView.vue:304-317` **真实分支顺序**为准——① no-op → ② 受控推荐 toggle-only 跳过 → ③ `recTogglePendingCount > 0` 时置 `recDeferredDirty/revision`（**此时任何 appearance 变更必须进入 deferred 分支**）→ ④ 否则 `scheduleAutoSave`。**删除 v2 的错误描述**：appearance 不触碰 deferred、"各自原子提交"、测试断言"不进入 deferred"。补齐完整状态转换（8 步）与 6 项并发测试。
3. **统一旧字段兼容契约**（§6.3、§12.2）：兼容期内采用**同步投影**——`appearance.themeId` 更新同步写 `settings.theme`；用户背景更新同步写 `settings.backgroundImagePath`；加载时 appearance 优先、旧字段仅用于缺失迁移；reset 时旧字段写**确定的兼容默认值**（`theme:'auto'`、`backgroundImagePath:''`），禁止"删除或置空均可"的不确定描述；确认所有读取方迁移完成前不删除旧字段。补充双写、重启恢复、旧组件读取、reset 测试。
4. **精确化主题 realpath 包含校验**（§10.6-1）：给出精确算法——`canonicalRoot = realpath(SaveData/Themes)`、`canonicalThemeDir = realpath(candidateThemeDir)`、Windows 规范化与大小写一致化、判定条件 `candidate === root || candidate.startsWith(root + path.sep)`、manifest 每个引用文件同样检查、路径各级 lstat 检查、相似前缀（如 `Themes-evil`）不得通过。删除 v2 含糊表述"父路径必须位于用户主题根内"。补充 Windows 大小写、相似前缀、junction 逃逸测试。
5. **清除备份歧义**（§11 Round 4）：回退方式改为"记录精确修改文件、定位与修改前片段 → 验收失败用 apply_patch 精确反向修改 → **未经用户明确批准不得复制文件或目录作为备份**"。
6. **一致性检查**（§六）：修订完成后全文核对，无矛盾残留。

---

## 0. 检查基线

| 项 | 状态 |
|---|---|
| git HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| origin.pushurl | DISABLED ✓ 未动 |
| push.default | nothing ✓ 未动 |
| 工作树 | 78 个文件含第 20 阶段 R5 未提交修改（含 `src/App.vue`、`src/components/BatchImportDialog.vue`、`src/pages/*.vue`、`src/styles/layout/sidebar.scss` 等）——**全部保留，未改动** |
| 全量测试 | 171 files / 3573 passed / 0 failed / 1 skipped（上轮验收口径，本轮未运行测试，未改代码） |
| 真实资源文件 | 未修改、未删除（configs/pages/*.json 为用户可编辑配置，仅读取） |
| 图片资产实测 | **66 个图片文件**：public/ 45 个（根 10 + engine 21 + imgs 根 6 + games-sponsor 7 + pets 1）、disguise/ 10 个、disguise - 副本/ 9 个、image/README 2 个；**全项目 0 个 SVG**（附录 A 逐文件） |

**必须保护的 R5 修复（设计约束，实施时不得回退）**：
1. 侧边栏 `overflow: hidden`，`nav-menu` 独立 `overflow-y: auto; min-height: 0`，`nav-footer` 固定底部（`src/styles/layout/sidebar.scss:12-53, 186-194`）。
2. 打包配置读取路径语义（开发=项目根/configs，打包=win-unpacked/configs）+ 临时 cwd SaveData 语义（`src/configs/pages/PageConfigLoader.ts` 头注释、`electron/utils/file-utils.js`）。
3. `PageConfigLoader` 不再内置第二套兜底页面配置（R5 v3 删除 SYSTEM_PAGE_SEEDS）；新方案不得复活任何兜底页面配置。
4. `mainNavViewIds` / `footerViews` 结构、`sidebarWidth` 拖拽（100–480px）、`sidebar-narrow`（<200px 只显示图标）行为。
5. 主页子菜单展开/折叠、资源页自动展开逻辑（App.vue:1620-1623）。

---

## 1. 当前 UI 问题清单（附代码证据）

### 1.1 Emoji 充当 UI 图标（最高优先级，正式 UI 必须归零）

全 `src/` 扫描结果：**1389 个 Emoji 码点出现**，其中 **Vue 模板内 408 处**、**locale JSON 内 31 处**，其余为 console 调试日志。主要分布：

| 位置 | Emoji | 文件:行 |
|---|---|---|
| 侧边栏一级导航图标 | 🏠 🔍 🗄️ 📚 📊 | App.vue:41, 96, 111, 126, 141, 156, 171（viewConfig 兜底） |
| 底部导航图标 | 🎨 👤 📢 ❓ 📋 ❤️ ⚙️ | App.vue:539（footerViews）+ viewConfig |
| 路由 meta 图标 | 🏠 🔍 🐛 🗄️ 📚 🎨 👤 📢 ⚙️ ❓ 📋 ❤️ 🗂️ ⭐ 🗃️ 📊 🕒 | router/index.ts:12-229 全部固定路由 |
| 资源页图标（10 类） | 🎮 🖼️ 📺 🎵 📚 📦 💾 🎬 🌐 | configs/pages/GamePage.json 等 10 个 JSON 的 `icon` 字段 |
| 工具栏按钮图标 | ➕ 📥 | configs/pages/*.json 的 `toolbarConfig.items[].icon` |
| 空状态图标 | 🎮 等 | configs/pages/*.json 的 `emptyStateConfig.icon` |
| 资源动作菜单图标（右键/详情） | 👁️ ▶️ ➕ 📁 ✏️ 🗑️ 📖 🌐 📸 📊 🗜️ 📦 ⏹️ | src/configs/resources/{audio,game,manga,novel,...}.ts 的 `actions`/`detailActions` |
| 设置页分类图标 | ⚙️ 🎨 🧩 🎮 🖼️ 🎬 🎵 📚 🌐 📦 🐾 🔄 | SettingsView.vue:171-182 |
| 对话框/状态图标 | ⏳ ⚠️ ✅ ❌ 🗑️ ⭐ ★ ☆ | SearchView.vue:28,61,89,115,142；FavoritesView.vue:5,51,64,69；CategoryCenterView.vue:5,19,47,58-60,116；BatchImportDialog.vue:11,27,70,142,157-181（HTML 实体 &#x1F4E5; 等） |
| 关闭/确认符号 | ✕（U+2715）、✓（U+2713）、▶（U+25B6） | App.vue:49,241；FunModal.vue:15；FunConfirmDialog、FilterSidebar、TagSelectionPanel 等 |
| locale 文案内嵌 Emoji | ⭐ 🔍（search.json placeholder）、help.json 大量 | locales/{en,ja,zh-CN,zh-TW}/{common,search,help}.json |

**问题**：
- Emoji 是操作系统字体，跨机器渲染不一致；高分屏（150%/200%）下模糊、偏色。
- 主题切换无法着色（只有系统色），与统一视觉目标冲突。
- 图标语义随字体环境变化，不可控。
- 大量 `configs/pages/*.json` 和 `configs/resources/*.ts` 中图标是**字符串数据**，被渲染为 Emoji 文本，替换需走"数据迁移/解析层"而非简单模板替换；**用户已自定义的配置图标不得改写**，由解析层映射，未知值一律回退 placeholder SVG（§9.4、§18）。

### 1.2 硬编码颜色绕过设计令牌

- HomeView.vue:442 `background: #f5f5f5`、449 `background: white`、463 `color: #333`、466 `#666`、476 `#dc2626`——完全不随主题。
- SearchView.vue:646-652 收藏星色 `#f59e0b`、availability 四色硬编码 rgba 底/文字色。
- FavoritesView.vue:330-332 filter-chip active `#fbbf24/#b45309`、409 `color: #111827`。
- CategoryCenterView.vue 大量 `rgba(128,128,128,0.35)` 边框、`#dc2626` 危险色、`#3b82f6` primary 兜底。
- App.vue:1875-1879 zoom hint `rgba(0,0,0,0.75)`；sidebar-logo box-shadow `rgba(0,0,0,0.4)`。
- button.scss:183-184 `.btn-remove` 硬编码 `#fee2e2/#dc2626/#fecaca`。
- GenericResourceView.vue:433 内联 `style="background: #ef4444"`。
- MediaCard.vue、DetailPanel.vue、ResourceCard.vue 等封面回退路径硬编码 `'./default-*.png'`（见附录 A）。

### 1.3 主题系统现状与缺陷

- 现状：`src/styles/base/variables.css` 以 `[data-theme="..."]` 硬编码 8 套主题（默认/dark/ukiyoe/chinese/forest/ocean/light/cream），切换只改 `data-theme` 属性 + 写 `localStorage['butter-manager-theme']`。
- `applyTheme` 在 **App.vue:1246-1262、SettingsView.vue:558-573、GeneralSettings.vue:261-275** 三处重复实现。
- 主题值只支持 `'auto'|'light'|'dark'|5 个命名主题`，**无自定义主色/强调色、无密度、无字号缩放、无圆角档位、无阴影档位**。
- 主题与背景图片分离：背景图片仅 `settings.backgroundImagePath` 单一字段，固定 cover + opacity 0.3 + multiply（App.vue:1912-1927），无模糊/遮罩/填充模式/深浅分离，**无来源概念**（v3 引入 `background.source`，§6.1）。

### 1.4 字体体系缺陷

- `src/styles/base/reset.scss:14-15` 字体栈只有西文字体（-apple-system/Segoe UI/Roboto…），**无中/日文系统字体回退**（zh-CN 应含 Microsoft YaHei、zh-TW 应含 Microsoft JhengHei、ja 应含 Yu Gothic UI/Meiryo）。
- 全部字号为固定 px/rem 混合（`--font-size-base: 14px` 等），无全局缩放因子；Electron 缩放（`zoom-in/out` 0.5 步进，electron/window/main-window.js:314-332）与 UI 字号无联动，导致高 DPI 下布局溢出。
- 小说阅读器已有独立 `novelFontSize/novelLineHeight/novelFontFamily` 设置（SettingsView.vue:218-220），与全局字体体系无关，保留。

### 1.5 侧边栏与信息架构问题

- 侧边栏**中部菜单与底部区域**虽已实现独立滚动（R5），但**一级菜单无分组**：资源页（主页子菜单）与 搜索/本地存档/本地刮削库/资源视图 平铺，底部 7 项（workshop/users/messages/help/changelog/sponsor/settings）太多，800px 高度 + 150% 缩放时底部溢出。
- **本地刮削库、创意工坊、赞助产品**仍在一级导航（App.vue:146-159、footerViews:539）与路由表（router/index.ts:51-72, 152-162）中。
- 导航图标全部为 Emoji（见 1.1）。
- 当前分类状态指示：主页子菜单高亮资源页，但**自定义分类/分类中心/筛选侧栏的"当前分类"无统一视觉状态**。
- 高 DPI 下 `sidebar-header` 内 h1 渐变文字 + 80px logo + 版本号占位较高，进一步压缩 nav-menu 空间。

### 1.6 高 DPI / 窗口缩放缺陷（设计重点）

- **版本更新弹窗**（App.vue:274-291）：FunModal `max-width: 560px`、body `max-height: 60vh`（App.vue:2097-2100）。ChangelogEntryCard 内固定字号，长条目在 125%/150% 缩放下存在**横向裁切、关闭按钮被 body 遮住**风险——FunModal 头部 flex-shrink:0 但关闭按钮只有 18px 字号 ✕（FunModal.vue:99-107），命中区过小；`max-height: 85vh` + `overflow: hidden`（FunModal.vue:77-79），内容超限时 body 滚动条不可见即裁切。
- 通用 `.modal-content`（modal.scss:16-26）`width: 90%; max-height: 90vh`，对话框内容（批量导入 1096 行组件、分类编辑等）在窄窗口下无 `overflow-wrap` 兜底。
- **无全局 `overflow-wrap: anywhere`**：长文件名/URL（书签导入、搜索结果）在窄容器横向溢出。
- `main-content` 的 `margin-left: 280px`（main-content.scss:4）与拖拽宽度同步时存在 6px 拖拽条间隙；高分屏下 6px 命中区过窄。
- 首页资源网格 `repeat(6, 1fr)`（HomeView.vue:482）在缩放 + 窄窗（<1200px）退化 2 列（:494-498），1200/768 断点按 CSS 像素，未考虑 Windows 缩放，需以 rem/视口单位重估。

### 1.7 页面层问题

- **首页**：仅推荐区 + 最近浏览，无分类快速入口、无批量导入入口；样式全部硬编码；空状态只有 `<p>`。
- **搜索页**：Emoji 状态图标（⏳/📄/📁/🎞️）；`search-icon` 是绝对定位 Emoji 覆盖在输入框内（SearchView.vue:28,524-529）；无统一空状态组件。
- **收藏中心**：标题内嵌 ⭐；加载/错误/空状态图标为 Emoji（⏳⚠️☆🔍）；右键菜单为**独立自实现**（FavoritesView.vue:393-413）与 fun-ui FunContextMenu 并存，样式不统一。
- **分类中心**：标题 🗃️、卡片图标回退 '🗂️'、按钮内嵌 ➡️🔍✏️↑↓🗑️；`category-action-btn` 边框全部硬编码 rgba。
- **资源页（GenericResourceView 5796 行）**：布局/工具条由 `toolbarConfig` 驱动，按钮图标 Emoji；空状态由 `emptyStateConfig.icon` Emoji 驱动；内嵌阅读器样式独立未入令牌；"强制结束程序"弹窗用旧类 + 内联色。
- **设置页**：左侧 12 个分类图标全 Emoji；表单控件依赖通用 `.btn/.btn-*` 与组件私有样式并存；`settingsCategories` 中文描述硬编码（SettingsView.vue:171-182）。

### 1.8 文案本地化缺口

- 多处硬编码中文：App.vue viewConfig（:397-480）、SettingsView settingsCategories（:171-182）、GenericResourceView "章节列表"（:339）、ScraperLibraryView 全部按钮文案等。
- **要求**：四种语言（zh-CN/zh-TW/ja/en）视觉样式不得依赖固定中文长度——需要 min-width/white-space/ellipsis 体系与文案长度审计（§13 含四语言文案检查）。

### 1.9 性能与资产问题

- 默认封面 PNG 巨大：default-game.png 3.41MB、default-novel.png 4.42MB 等 6 张均为 2048×2048（附录 A 明细）。
- butter-icon.png 1.15MB、hide-icon.png 2.68MB（2048×2048），侧边栏 80px 显示用。
- 背景图片以 dataURL 注入（App.vue:1216-1244），大图直接膨胀内存。
- **全项目零 SVG 资产**，图标全部走 Emoji。

### 1.10 测试与验收相关

- 测试中存在 Emoji fixture（text-chunk-reader.spec.ts、tag-normalization.spec.ts、folder-tree-i18n.spec.ts 等）——允许保留（仅验证 Unicode 能力，不渲染为 UI），但必须**精确白名单豁免（文件+字符串）**，不得整目录豁免（§12.3）。
- 上轮全量测试 171 files 全部通过；本轮设计不得引入需要新增依赖的测试框架。

---

## 2. 信息架构与导航分组设计

### 2.1 目标结构（侧边栏三段式 + 分组）

```
┌─ TabBar（40px，保留）──────────────────────────────┐
│ 侧边栏 header：Logo(SVG) + 标题 + 副标题 + 版本     │
├─ 分组 A「资源」(nav-menu 上部)──────────────────────┤
│  ▸ 主页（可展开）                                  │
│      ├ 游戏 / 软件 / 漫画 / 单图 / 电影            │
│      ├ 番剧 / 小说 / 网站 / 声音 / 其它（10 大类）  │
│      └ 自定义分类（Phase 14 overlay 投影）          │
│  ▸ 批量导入（一级入口，见 §3）                      │
├─ 分组 B「管理」(nav-menu 中部)──────────────────────┤
│    搜索 / 收藏中心 / 分类中心 / 资源视图 / 最近浏览  │
│    本地存档                                         │
├─ 分组 C「系统」(nav-menu 下部)──────────────────────┤
│    信息中心 / 帮助 / 更新记录                        │
├─ nav-footer 固定底部────────────────────────────────│
│    用户 / 设置                                      │
└─────────────────────────────────────────────────────┘
```

设计要点：

1. **分组 A「资源」**：主页（含资源子菜单，维持现有展开/折叠 + 自动展开逻辑）+ 全局「批量导入」一级项。
2. **分组 B「管理」**：搜索、收藏中心、分类中心、资源视图、最近浏览（现有 RecentView 路由存在但未进导航，纳入）、本地存档。
3. **分组 C「系统」**：信息中心、帮助、更新记录。
4. **底部固定（footer）**：只保留 **用户、设置** 两项（现 footerViews 的 workshop/sponsor 移除、changelog 移入分组 C、messages/help 移入分组 C）。footer 高度固定 ≈ 2 项，消除 7 项溢出风险。
5. 分组标题用 11px 半透明小字，`nav-group` 无滚动，整体在 `nav-menu` 内滚动（R5 模型不变）。
6. **当前分类状态**：分组 A 主页子菜单高亮当前资源页（保留）；分组 B「分类中心」在路由为 category-detail 时高亮；筛选侧栏与分类中心卡片点击后统一带 `active` 态（左 3px 主色条 + 文字主色）。
7. 数据驱动：`mainNavViewIds`/`footerViews` 计算属性改造为 `navGroups` 结构（保留兼容 getter 名），自定义页/隐藏页继续从 `pageConfigManager` + 注册表 overlay 流入分组 A 子菜单，**不改变数据源**。
8. 侧边栏宽度：默认 280 保持；narrow 模式（<200px）分组标题隐藏、图标居中，行为与 R5 一致。

### 2.2 路由层面（保留全部路由，仅导航隐藏）

- 路由表**不删除** `scraper-library/workshop/sponsor`（见 §4），只从导航移除。
- `lastView` 恢复逻辑（App.vue loadLastView + router afterEach）对已移除导航的页面：保留恢复；**路由守卫新增过滤**：若 lastView 命中已移除页面（scraper-library/workshop/sponsor），回退 home（§12.2 有对应测试）。

---

## 3. 批量导入一级入口设计

现状：批量导入仅存在于每个资源页工具栏（configs/pages/*.json `toolbarConfig` 的 `showBatchImportDialog` 按钮，图标 📥），用户必须先进资源页才能找到。

目标：**全局一级入口**，双入口 + 保留旧入口：

1. **侧边栏分组 A「批量导入」项**（图标：import SVG，独立于任何资源页）：
   - 点击 → 打开全局 `GlobalBatchImportDialog`（复用现有 `BatchImportDialog` 组件与 `useBatchImport` 组合式函数，零数据层改动）。
   - 流程：选择文件夹（`electronAPI.selectFolder`）→ 扫描候选（`batchImportService.scanCandidates`）→ 选择**目标资源页**（下拉，数据来自 `pageConfigManager.getPages()` 可见页）→ 确认导入。
   - 目标页下拉是唯一新增交互：`BatchImportDialog` 新增 `targetPageId` prop（缺省时弹窗内选择），确认时把选中的 pageId 传给提交链路。
2. **首页「批量导入」快捷卡片**：推荐区下方/最近浏览上方，复用同一全局入口。
3. 资源页工具栏内原有「批量导入本地资源」按钮**保留**（就近语义，定向导入当前页）。

验收标准：侧边栏、首页两个新入口 + 资源页旧入口三处均可打开同一对话框；四语言下按钮文案完整显示。

---

## 4. 「赞助产品 / 创意工坊 / 本地刮削库」移除完整影响范围

### 4.1 决策

- **赞助产品（sponsor）**：从正式 UI 移除。路由保留（老书签/旧存档 lastView 兼容），入口隐藏。
- **创意工坊（workshop）**：从正式 UI 移除。路由保留，入口隐藏。
- **本地刮削库（scraper-library）**：从正式 UI 移除。路由保留，入口隐藏。
- **注意**：右键菜单/详情中的「刮削补全」（ScraperUpdateDialog、`scrapableFields.ts`、configs/resources/*.ts 中"可被刮削的字段"）是**实际使用的功能**，不属于"本地刮削库页面"，**必须保留**。只隐藏/移除"本地刮削库"**页面**入口。

### 4.2 影响面清单（全部已核实）

| 文件 | 现有引用 | 处理 |
|---|---|---|
| src/App.vue:146-159 | 本地刮削库一级导航 | 从模板移除 |
| src/App.vue:397-480 | viewConfig 中 sponsor/workshop/scraper-library 定义 | 移除（不再渲染） |
| src/App.vue:518-520 | `mainNavViewIds` 含 `scraper-library` | 改为分组结构后移除 |
| src/App.vue:538-540 | `footerViews` 含 workshop/sponsor | 改为底部固定两项 |
| src/router/index.ts:51-72,152-162 | 三个路由定义 | **保留**路由，仅移除导航；`lastView` 守卫过滤 |
| src/pages/SponsorView.vue / WorkshopView.vue / ScraperLibraryView.vue | 页面组件 | 保留文件（老 deep-link 兼容），不做 UI 重构 |
| src/components/help/HelpSidebar.vue + sections/{WorkshopSection,SupportSection,IntroSection}.vue | 帮助文档含创意工坊/赞助内容 | 帮助文档改为不展示已移除入口（文案层处理，节保留文件） |
| src/data/changelog.ts | 历史版本记录提过这些功能 | 历史记录保留（是数据不是入口），不改 |
| src/utils/PluginManager.ts / pluginNavigationManager.ts | 通用插件导航注册 | 不动（核实无耦合） |
| electron/menu/*.js | 检查无引用 | 无需处理（已核实） |
| public/imgs/{alipay-sponsor.jpg, wechat-sponsor.png}、public/imgs/games-sponsor/*.jpg（7 张） | 仅 SponsorView 引用（已核实 src/pages/SponsorView.vue:74-86） | **仅隐藏**：文件保留不动（页面入口移除后即不可达） |
| 测试 | 路由/导航相关 spec（若有引用三个路由名） | 逐条核对：导航隐藏后相关断言若断，按 §12 更新测试（不得删功能测试） |

### 4.3 死链接检查清单（实施轮必做）

- [ ] App.vue 模板内所有 `navigateTo('sponsor'|'workshop'|'scraper-library')`
- [ ] HelpView / help sections 内 href / 按钮指向三页面
- [ ] 首页、宠物菜单、设置页快捷入口
- [ ] `views.json` 四语言文案中三页面的 name/description（保留键值可，不渲染入口）
- [ ] changelog 更新弹窗（版本历史显示）不出现按钮跳转

---

## 5. 视觉规范（设计令牌体系）

### 5.1 色彩令牌（新增/统一定义于 `:root`，全部组件禁止硬编码色值）

```
--color-primary / --color-primary-hover / --color-primary-active / --color-primary-soft(12%底)
--color-accent           （强调色，默认 = primary，可自定义）
--color-accent-hover / --color-accent-soft
--bg-page                （页面底色）
--bg-card                （卡片底）
--bg-sidebar / --bg-sidebar-header / --bg-sidebar-hover / --bg-sidebar-active
--bg-popover             （弹窗/菜单底）
--bg-overlay             （遮罩）
--bg-input / --bg-input-hover
--text-primary / --text-secondary / --text-tertiary / --text-disabled / --text-inverse
--border-color / --border-color-strong / --border-color-input
--status-success / --status-warning / --status-error / --status-info
--status-success-soft / --status-warning-soft / --status-error-soft / --status-info-soft
--cover-placeholder-*    （默认封面底色组，见 §9）
--shadow-{xs,sm,md,lg}（三档，主题可调）
```

映射旧令牌：`--bg-primary`→`--bg-page`、`--bg-secondary`→`--bg-card`、`--bg-tertiary`→`--bg-popover`、`--accent-color`→`--color-accent`、`--danger-color`→`--status-error` 等。**保留旧变量名同值并存一个版本**（别名层），实施轮每改一个页面即删其私有兜底。

### 5.2 字体令牌（按语言设计，Windows 面向）

> 修正：**Noto Sans CJK / 思源字体并不随 Windows 默认安装**，只能作为"已安装时的可选回退"，绝不能写进默认字体栈。

字体栈由当前 locale 决定（`<html lang>` + `:lang()` 选择器，或 i18n locale 切换时由 useAppearance 写入 `--font-family-base`）：

```
zh-CN: "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif
zh-TW: "Segoe UI", "Microsoft JhengHei UI", "Microsoft JhengHei", sans-serif
ja:    "Segoe UI", "Yu Gothic UI", "Meiryo", sans-serif
en:    "Segoe UI", Arial, sans-serif
可选回退（仅当系统已安装时自然命中，不作为分发依赖）:
  "Noto Sans CJK SC" / "Source Han Sans SC"（zh-CN）
  "Noto Sans CJK TC"（zh-TW） / "Noto Sans CJK JP"（ja）
--font-family-mono: "Cascadia Mono", Consolas, monospace（阅读器/代码块用）
--font-scale: 1.0          （全局缩放因子，0.875/1/1.125/1.25，应用于所有 rem 字号）
--font-size-xs .8125rem / --font-size-sm .875rem / --font-size-base 1rem
--font-size-md 1.125rem / --font-size-lg 1.375rem / --font-size-xl 1.75rem / --font-size-2xl 2.25rem
--font-weight-{regular,medium,semibold,bold}: 400/500/600/700
--line-height-{tight,base,relaxed}: 1.25/1.5/1.75
--letter-spacing-title: 0.02em（标题微调）
```

硬性要求：
- **未安装自定义字体时，界面必须正常显示**（系统回退链保证），不新增任何字体文件依赖（§16）。
- 字号全部改为 rem，`html { font-size: 16px * font-scale }`；与 Electron 缩放正交（zoom 管视口缩放，font-scale 管界面字号）。
- 四语言验收：长文案、混合字符（中日英混排）、缺字回退（§13 含专项检查项）。

### 5.3 间距/圆角/阴影/动效/密度

```
--spacing-{xs,sm,md,lg,xl,2xl,3xl} = 4/8/12/16/24/32/48（乘 density 系数）
--density: compact .875 / comfortable 1 / relaxed 1.125
--radius-sm 6px / --radius-md 10px / --radius-lg 14px / --radius-pill 999px（按主题档位）
--shadow-xs 0 1px 2px / --shadow-sm 0 1px 3px+4px / --shadow-md 0 4px 12px / --shadow-lg 0 12px 32px
--ease-out cubic-bezier(.16,1,.3,1)；--duration-fast 120ms / --duration-base 200ms / --duration-slow 300ms
  动效原则：只作用于 transform/opacity/color；hover 位移 ≤2px；尊重 prefers-reduced-motion
```

### 5.4 界面密度

- `density` 三档影响：控件高度（按钮/输入框 32/36/40px）、间距、卡片 padding。
- 通过 `--density` 系数统一计算，组件用 `calc()` 引用，不新增每组件判断。

---

## 6. 主题与外观数据模型 + 持久化安全实现

### 6.1 数据模型（新增 `appearance` 对象，保持旧字段兼容）

```ts
// 新增（SaveData settings.json 内）
interface AppearanceSettings {
  themeId: 'light' | 'dark' | 'auto' | string          // 内置或主题包 id（安全正则见 §10.6）；旧 settings.theme 同步投影（§6.3）
  accent?: string                                       // 自定义强调色（hex），空 = 主题默认
  density?: 'compact' | 'comfortable' | 'relaxed'       // 默认 comfortable
  fontScale?: number                                    // 0.875–1.25，默认 1
  radius?: 'small' | 'medium' | 'large'                 // 默认 medium
  shadow?: 'flat' | 'normal' | 'soft'                   // 默认 normal
  background?: {
    source: 'user' | 'theme' | 'none'                   // v3：显式来源字段，禁止按路径格式猜测来源
    path: string                                        // user: 文件选择器给出的绝对本地路径（可位于任意目录）；
                                                        // theme: 主题目录内相对路径；none: 空字符串
    enabled: boolean
    fit: 'cover' | 'contain' | 'stretch' | 'center'     // 默认 cover
    fixed: boolean                                      // 默认 true
    blur: number                                        // 0–20px，默认 0
    overlayOpacity: number                              // 0–0.9，默认 0.45
    overlayColor?: string                               // 默认随主题（light #fff / dark #000）
    perTheme?: Record<string, { source?: 'user' | 'theme' | 'none'; path?: string; enabled?: boolean }>
                                                        // 深浅分离；每项复用同一来源校验规则（§6.4-5）
  }
}
```

### 6.2 持久化流程（整体）

1. 读取：`saveManager.loadSettings()` → `appearance` 存在用之；否则由旧 `theme` + `backgroundImagePath` 幂等迁移生成（§6.3 迁移契约）。
2. 写入：设置页任何外观变更 → §6.4 的受控 setter → 现有 `scheduleAutoSave`（1s 防抖）链路，**不改动 SaveManager**；旧字段同步投影见 §6.3。
3. 应用：`useAppearance.ts` 单例（替换 App.vue/SettingsView/GeneralSettings 三份重复 applyTheme），事件 `appearance-changed` 广播；`background-image-changed` 事件保留兼容。
4. 主题包加载：见 §10。

### 6.3 旧字段兼容契约（v3：同步投影，消除不确定描述）

**兼容期内采用同步投影，双向保持一致**：

1. **写入方向（投影）**：
   - `appearance.themeId` 更新时**同步**写 `settings.theme`（相同值）；
   - 用户背景（`background.source === 'user'`）更新时**同步**写 `settings.backgroundImagePath`（相同路径）；
   - 主题包背景（`source === 'theme'`）更新时**不写**旧 `backgroundImagePath`（旧字段无此语义）。
2. **读取方向（优先级）**：加载时 **`appearance` 优先**；旧字段 `settings.theme` / `settings.backgroundImagePath` **只用于 appearance 缺失时的迁移**，迁移后不再作为读取源。
3. **reset 契约（确定值，禁止"删除或置空均可"）**：`appearance` 恢复 `DEFAULT_APPEARANCE`；同时旧字段写**确定的兼容默认值**——`settings.theme = 'auto'`、`settings.backgroundImagePath = ''`。
4. **字段保留期限**：在确认所有读取方（App.vue:1671-1686 读取 settings.theme/backgroundImagePath、SettingsView、GeneralSettings 等）完成迁移之前，**不删除旧字段**；删除动作须在后续阶段单独立项并经批准。
5. **迁移幂等**：`migrateAppearance(settings)` 重复执行结果一致，且第二次零写入。

**旧值映射表**：

| 旧存档字段 | 新模型 | 迁移行为 |
|---|---|---|
| `theme: 'auto'` | `themeId: 'auto'` | 直接映射 + 投影保持 |
| `theme: 'ukiyoe'|'chinese'|'forest'|'ocean'|'cream'` | 保留为内置主题 id | 原 CSS 块令牌化后同 id 生效 |
| `theme: 'light'|'dark'` | 同 id | 直接映射 |
| 自定义（未来主题包） | `themeId: '<pkg>'` | 包缺失/损坏时回退 `auto`（§10.6） |
| `backgroundImagePath`（非空） | `background.source='user'`, `path=<同路径>`, `enabled=true, fit=cover, fixed=true` | 迁移 + 投影保持 |
| `backgroundImagePath`（空/缺失） | `source='none'` | 迁移 |

### 6.4 appearance 持久化安全实现（选型 B — appearance.background 整对象更新）

> `SettingsView.handleSettingUpdate` 只支持两层路径（`settings[key]` / `settings[keys[0]][keys[1]]`，SettingsView.vue:353-364）。选型 B 不扩展现有路径机制，最小化对自动保存队列与推荐开关状态机的侵入。

**选型 B 具体设计**：

1. **允许路径白名单**（现有两层路径可写集合）：
   ```
   APPEARANCE_KEYS = ['appearance.themeId','appearance.accent','appearance.density',
                      'appearance.fontScale','appearance.radius','appearance.shadow']
   ```
   白名单之外的 `appearance.*` 路径一律拒绝（返回错误码 `appearance.pathRejected`，不写入）。
2. **拒绝危险键**：任何含 `__proto__`、`prototype`、`constructor` 的路径（任意层级）直接拒绝。
3. **不信任任意字符串路径**：路径只允许白名单常量；新增键必须显式加入白名单并过校验函数，不存在"任意深度点路径写入"。
4. **`appearance.background` 整对象更新**：唯一专用 setter `updateAppearanceBackground(patch)`：
   - patch 整对象校验（**含 `source` 字段**）→ 与 `DEFAULT_BACKGROUND` 逐键合并（缺失补默认）→ **整对象替换**；
   - 禁止部分字段点路径写入。
5. **背景来源分流（v3 核心修订）**——两类来源独立校验，**来源判定只依赖 `background.source` 字段，禁止按路径格式猜测**：

   **A. 用户自选背景（`source: 'user'`）**——来自文件选择器：
   - **允许任意绝对本地路径，不要求位于 SaveData/Themes**（例如 `D:\Pictures\wallpaper.png`）；
   - 校验：字符串类型、`path.isAbsolute` 为真、扩展名 ∈ `png/webp/jpg/jpeg`、文件存在、`lstat` 为普通文件；
   - **不扫描目录、不执行文件内容、不允许 URL/协议前缀**（`http:https:data:javascript:file:` 等一律拒绝）；
   - **路径失效时仅回退纯色背景：不删除用户配置、不白屏**（下次启动重新校验，仍失败则继续纯色）。
   
   **B. 主题包背景（`source: 'theme'`）**——来自主题 manifest：
   - manifest 内**只能保存主题目录内的相对路径**；
   - 禁止绝对路径、`..`、URL、符号链接、junction/reparse point；
   - **必须执行 §10.6-1 的 realpath 根目录包含校验**；
   - 校验失败 → 该主题无效 → 回退 `auto`（不白屏）。

   **C. `source: 'none'`**：无背景，纯色。

   校验表（v3 修订版）：

   | 字段 | 校验 | 钳制/枚举 |
   |---|---|---|
   | themeId | 字符串 + `^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$` 且 ∈ 内置集 ∪ 已装主题包 | - |
   | accent | `^#[0-9a-fA-F]{3,8}$` | 非法 → 拒绝并回退主题默认 |
   | density | 枚举 | compact/comfortable/relaxed |
   | fontScale | 数值 | 钳制 [0.875, 1.25]，步进 0.125 |
   | radius | 枚举 | small/medium/large |
   | shadow | 枚举 | flat/normal/soft |
   | background.source | 枚举 | user / theme / none；迁移遗留对象缺 source 时按旧 backgroundImagePath 存在性补 'user' 或 'none'（仅迁移路径允许，运行时必须显式携带） |
   | background.enabled / fixed | 布尔 | 非法 → false |
   | background.path | **按 source 分流**（§6.4-5）：user → 任意绝对本地路径 + 存在性 + 普通文件 + 禁 URL；theme → 主题目录内相对路径 + realpath 包含校验（§10.6-1）；none → 必须为空字符串 | user 失效 → 回退纯色**不删配置**；theme 非法 → 主题无效 |
   | background.fit | 枚举 | cover/contain/stretch/center |
   | background.blur | 数值 | 钳制 [0,20] 整数 |
   | background.overlayOpacity | 数值 | 钳制 [0,0.9] |
   | background.overlayColor | 同 accent 校验 | 非法 → 主题默认 |
   | background.perTheme | 对象，键 ∈ 'light'/'dark'；每项复用 source/path 分流校验（缺省 source 继承主 source 规则） | 非法 → 忽略该键 |

6. **缺失字段补默认值**：`DEFAULT_APPEARANCE`/`DEFAULT_BACKGROUND` 常量；`normalizeAppearance(raw)` 深合并后输出完整对象。
7. **resetSettings 包含完整 appearance 默认值**：SettingsView.vue:574-679 的 resetSettings 重置对象中加入 `appearance: structuredClone(DEFAULT_APPEARANCE)`，并按 §6.3-3 同步写旧字段确定默认值。
8. **旧数据迁移幂等**：见 §6.3-5。
9. **与自动保存队列和推荐开关状态机兼容（v3，以真实代码为准）**：

   真实分支顺序（`src/pages/SettingsView.vue:304-317`）：
   ```
   ① no-op（快照无变化）→ 什么都不做
   ② 受控推荐 toggle-only（guard 且仅 recommendations 变化）→ 跳过
   ③ recTogglePendingCount > 0（推荐开关请求 pending 中，发生任何其他变更，含 appearance）
      → recDeferredDirty = true; recDeferredRevision++; 暂不普通自动保存
   ④ 否则 → scheduleAutoSave()
   ```

   因此：**推荐开关请求 pending 期间修改 appearance，必然进入 deferred 分支（③）**，不会立即普通保存，落盘时机统一由 finalizeRecommendationsToggle 决定。

   **完整状态转换（并发契约，8 步）**：
   1. 推荐开关请求进入 pending（`recTogglePendingCount++`、`recToggleGeneration++`）。
   2. 用户修改 appearance（含背景整对象更新 `updateAppearanceBackground`）。
   3. settings deep watcher 检测到变更：pending > 0 → 置 `recDeferredDirty = true`、`recDeferredRevision++`，**暂不触发普通自动保存**。
   4. 全部推荐请求结束且 `recTogglePendingCount === 0`。
   5. `finalizeRecommendationsToggle` 以**最新 appearance + `recCommittedEnabled`** 构造 deferred snapshot（`buildDeferredSnapshot`）。
   6. 保存成功且 generation/revision 仍匹配 → 清 dirty；不匹配 → 放弃清理，等待下一轮（旧结果不得落地）。
   7. 保存失败 → 沿用现有有界重试（`MAX_DEFERRED_ATTEMPTS = 2`）与单次通知（`notifyDeferredFailureOnce`）。
   8. **旧异步结果不得覆盖新 appearance 或新推荐状态**：所有写入基于 finalize 时刻快照；revision/generation 不匹配的结果一律丢弃。

   `updateAppearanceBackground` **不做独立原子提交**（v2 的错误描述已删除）：它只更新内存 settings 对象，落盘时机统一由上述状态机决定；任何时刻的持久化值 = 最新 appearance + 最终 committed recommendations + 完整其余 settings 字段。

### 6.5 高 DPI / 背景渲染无关项（占位，见 §7、§10.5）

---

## 7. 高 DPI、不同窗口尺寸的响应式策略

### 7.1 原则

- **以 rem/视口单位 + `clamp()` 为核心**，不再依赖固定 px 断点判断缩放。
- 对话框统一模板：`max-width: min(calc(100vw - 48px), 主题档位最大宽)`、`max-height: min(85vh, 720px)`、body `overflow-y:auto`、header `position: sticky; top:0`（关闭按钮永不离开可视区）、正文 `overflow-wrap: anywhere`。
- FunModal 增强（fun-ui/feedback/Modal/FunModal.vue）：补 max-height clamp、关闭按钮 32×32 命中区、`aria-label` 国际化。
- Electron 缩放（0.5 步进）与 font-scale 叠加时，页面最低有效宽度 = 侧栏 100 + 内容 480；低于此给出水平滚动而不是裁切。

### 7.2 关键验收窗口矩阵

| 窗口 | 缩放 | 必查项 |
|---|---|---|
| 1280×800 | 100% | 默认 |
| 1280×800 | 125%/150% | 版本弹窗不裁切、侧栏可滚动、footer 两项可见 |
| 1024×720 | 100%/125% | 首页网格 2 列、搜索页 facet 折叠 |
| 800×600 | 100% | 侧栏 narrow、正文滚动、所有弹窗可用 |
| 1920×1080 | 200% | 无模糊、图标 SVG 锐利 |

> **验证方式**：此矩阵必须在**真实 Electron Windows 窗口**中逐格验证并保存截图（§13）；jsdom 单测不能证明任何一格（§12.2 边界说明）。DeepSeek 无法截图时，逐格标记"未验证"，交 Codex 在 Windows 上验收。

### 7.3 侧边栏专项

- 保持 R5 滚动模型；分组标题 11px；narrow 模式图标 20px SVG 居中。
- footer 恒 2 项（用户/设置）；720px 高度 + 150% 下 header（logo 64px→narrow 48px 自适应）+ footer 合计 ≤ 40% 视高，nav-menu 始终保有滚动区。

---

## 8. 各核心页面重构方案

### 8.1 首页 HomeView.vue

- 布局：推荐区（保留现有组件）→ **批量导入快捷卡** → 分类快捷区（10 大类图标网格，SVG）→ 最近浏览（保留 ResourceCard）。
- 样式：改用令牌，删除全部硬编码色（§1.2 清单）。
- 空状态：统一 FunEmptyState（icon 走 AppIcon）。

### 8.2 搜索页 SearchView.vue

- 搜索框：🔍 → `AppIcon name="search"`；clear ✕ → AppIcon close。
- 状态区（⏳/error/empty）→ 统一 `AppStateBlock`（loading/error/empty 三态，含重试按钮）。
- 结果行：📄📁🎞️ → AppIcon（file/folder/film）；availability 四色 → `--status-*-soft` 令牌。
- 布局：`search-body` 固定 1100px → `clamp(720px, 90%, 1200px)`；facets 窄窗可折叠。

### 8.3 收藏中心 FavoritesView.vue

- 标题 ⭐ → AppIcon star；状态图标 → AppStateBlock。
- 右键菜单改由 `fun-ui/feedback/ContextMenu/FunContextMenu` 统一承载（替换自实现 `.favorites-context-menu`），样式令牌化。
- 分页控件 → FunPagination；筛选 chip 颜色 → 令牌。

### 8.4 分类中心 CategoryCenterView.vue

- 标题/卡片图标 → AppIcon（图标来自分类注册表，见 §9.4）；兜底 '🗂️' → 通用 category 占位 SVG。
- 卡片按钮 ➡️🔍✏️↑↓🗑️ → AppIcon。
- 硬编码 rgba 边框 → 令牌。
- 工具栏「＋ 创建」→ AppIcon plus + 文案。

### 8.5 设置页 SettingsView.vue + 设置子组件

- 12 个分类图标 → AppIcon（settings-categories 映射表）。
- 新增「外观」分类（主题选择 + 自定义主色/密度/字号/圆角/背景设置 UI），写入 §6 模型，全部经 §6.4 受控 setter。
- 子组件统一使用令牌类按钮/输入，删除私有重复样式。

### 8.6 资源页（GenericResourceView 及其驱动配置）

- `configs/pages/*.json` 图标字段：**图标键优先**解析（`icon: "icon:games"` 或纯键名），`legacyEmoji→iconKey` 映射兜底（§9.4），**不强制改写用户 JSON**；未知值 → placeholder SVG（**绝不重新输出原 Emoji**）。
- 工具栏/空状态按钮图标 → AppIcon。
- 内嵌阅读器（小说/漫画/PDF/EPUB）外壳样式令牌化（不动阅读器逻辑）。
- "强制结束程序"等旧式对话框 → FunModal 统一（保留确认文案与危险色语义）。
- **不重构数据层**：items/folders/分页/保存/守卫/推荐/媒体组全部原样。

### 8.7 其他页面

- ResourceHomeView / ResourceView / RecentView / CollectionsView / MessageCenterView / UserView / DatabaseView / HelpView / ChangelogView：替换导航/标题/状态图标 + 令牌化，功能不动。
- DebugView：保留（仅图标替换）。
- 四个 locale：Emoji 从文案剥离 → 纯文本；新增 appearance/navGroups/批量导入/空状态文案键。

---

## 9. 共享组件改造方案（避免页面重复 CSS）

### 9.1 新增共享组件（src/components/common/）

| 组件 | 用途 | 取代 |
|---|---|---|
| `AppIcon.vue` | 唯一图标渲染口（SVG） | 全部 Emoji 图标 |
| `AppStateBlock.vue` | loading/error/empty 三态 | 各页 `.search-state/.favorites-state/.category-center-state` |
| `AppPageHeader.vue` | 页面标题/描述/工具栏 | 各页 toolbar/title 私有实现 |
| `AppSectionTitle.vue` | 分区标题（分组/区块） | 各页 section-title |
| `AppChip.vue` | 筛选/标签胶囊 | filter-chip/tag-pill/availability 私有类 |

### 9.2 组件样式策略

- 全局可复用样式已存在于 `styles/components/{button,form,card,modal,grid}.scss` → 补全令牌引用并**删除各组件内同名私有类**（按页面轮次推进）。
- 新增 `styles/components/{state-block,chip,page-header}.scss`。
- 页面私有样式仅保留布局差异（网格列数等），颜色/间距一律引用令牌。

### 9.3 视觉资产解析层（asset manifest + 解析函数）

```
src/utils/assetRegistry.ts
  - resolveAsset(kind, name, themeId) → URL | null
  - 回退链：主题包资源 → 内置浅色资源 → 内置占位 → null（调用方显示纯色占位）
  - 默认封面：resolveCover(pageType, themeId) → default-<type>.(webp|png)
```
所有 `'./default-*.png'` 硬编码（MediaCard/DetailPanel/ResourceCard/ComicViewer）收敛到 `resolveCover`。

### 9.4 图标解析层（图标注册表）

- 注册表：`src/utils/iconRegistry.ts`：`{ key: { path?: string, inline?: string, aria?: string } }`，键即 `<AppIcon name>`。
- `resolveIconKey(legacyValue: string): IconKey`：输入可能是 `'icon:games'`、`'games'`、Emoji 字符——Emoji 走 **legacy 映射表**（覆盖 §1.1 全部出现过的 Emoji），**未知 Emoji/未知值 → `'placeholder'` 占位图标，绝不重新输出原 Emoji**。
- 数据来源适配：`configs/pages/*.json`、`configs/resources/*.ts`、分类注册表（useCategoryRegistryOverlay 的 icon 字段）、路由 meta、App.vue viewConfig —— 全部经 `resolveIconKey` 渲染。

### 9.5 样式全局入口

`main.scss` 保持分层导入顺序；新增 `styles/themes/`（见 §10）与 `styles/base/tokens.css`（令牌定义独立于主题文件）。

---

## 10. 主题体系：切换流程、主题包结构、安全模型

### 10.1 主题分层

```
styles/base/tokens.css        → 令牌全量定义（:root 默认 = light）
styles/themes/dark.css        → [data-theme="dark"] 覆盖令牌
styles/themes/{legacy}.css    → ukiyoe/chinese/forest/ocean/light/cream 迁移为令牌覆盖
styles/themes/custom.css      → [data-theme="custom"]：由 JS 注入 CSS 变量（主色/强调/背景/圆角/阴影/密度/字号）
themes/<package-id>/theme.json + 资源（用户主题，§10.6 安全模型）
```

### 10.2 主题切换流程（无重启）

1. `useAppearance.apply(themeId)` → 解析 `'auto'`（matchMedia）+ 监听 `prefers-color-scheme` 变化实时切换。
2. 写 `data-theme`（内置主题）或 `data-theme="custom"` + 注入 `style.setProperty`（自定义色）。
3. 广播 `appearance-changed`（含 background 变更），图标 currentColor 自动跟随。
4. 失败回退：主题包加载失败/JSON 损坏 → `apply('auto')` + toast「主题加载失败，已恢复默认」（**绝不白屏**，§10.6-19）。

### 10.3 主题包目录结构（用户主题根）

```
SaveData/Themes/<theme-id>/
  theme.json      { id, name, base: 'light'|'dark', colors:{...}, radius, shadow, density, fontScale,
                    background:{source:'theme', path:'bg.webp', fit, fixed, blur, overlayOpacity},
                    iconPack?: 'default', covers?: { game:'cover-game.webp', ... } }
  covers/*.webp / *.png / *.jpg（可选）
  bg.*（可选）
```
- 用户主题根 = 临时 cwd 对应的 `SaveData/Themes`（与 SaveData 同根语义，R5 路径规则一致）；**这是唯一允许的用户主题根**。
- **主题包 manifest 中的 background.path 只能是主题目录内的相对路径**（`source: 'theme'`；禁止绝对路径/`..`/URL/符号链接，§10.6）。
- 渲染端扫描由主进程只读 IPC 提供（`themePackages:list` / `themePackages:get`），渲染进程不直接读文件系统。

### 10.4 主题来源分级

| 级别 | 位置 | 权限 |
|---|---|---|
| **内置主题** | 随应用发布（`styles/themes/` + 内置资源） | 只读，不可被用户修改 |
| **用户主题** | 临时 cwd 对应 `SaveData/Themes/<id>/`（唯一用户主题根） | 可安装/删除；**必须过 §10.6 全部校验** |
| **测试主题** | 仅限测试临时目录（vitest `mkdtemp` 或 `:memory:` 等价物） | 只用于安全测试与回归，**禁止指向真实 SaveData** |

> **与用户自选背景的区别**（v3）：用户自选背景（`background.source='user'`）来自文件选择器，**不属于主题包**，路径可位于任意目录（§6.4-5A）；主题包背景（`source='theme'`）才受 §10.6 主题根约束。

### 10.5 背景图片系统（扩展自现有单图）

在现有 `backgroundImagePath` 语义上扩展 §6.1 模型（含 `source` 字段）；渲染层：`#app` 内固定定位 `background-layer` div（z-index 0，main 内容 z-index 1），支持 fit/blur/fixed/overlay；`backdrop-filter` 仅在 blur>0 时启用，且对背景层使用 `filter: blur()` 而不是 backdrop-filter（性能更优）；图片加载走 `getFileUrl` 优先、dataURL 兜底（App.vue:1216-1244 已具备，扩展参数）。

- `source='user'`：直接以绝对路径加载；**加载失败 → 纯色回退，保留用户配置**。
- `source='theme'`：先经 §10.6 校验，解析为主题内绝对路径后加载；失败 → 主题无效回退。
- `source='none'`：纯色背景。

### 10.6 主题包安全模型（19 项约束）

> 用户主题包是不受信输入，加载器必须先校验后渲染。以下约束全部为硬性设计，配套测试见 §12.2。

1. **realpath 包含校验（精确算法，v3）**：
   - `canonicalRoot = realpath(SaveData/Themes)`；
   - 候选主题目录解析为 `canonicalThemeDir = realpath(candidateThemeDir)`；
   - Windows 规范化：路径统一大小写一致化（比较前 `toLowerCase()`）、分隔符一致化（`\`/`/` 归一）、去除尾部分隔符；
   - **位于根内 ⇔ `candidate === root || candidate.startsWith(root + path.sep)`**；
   - **目录前缀相似（如 `Themes-evil`、`Themes.bak`）因不满足 `root + path.sep` 前缀而不得通过**；
   - manifest 引用的**每个文件**执行同一判定（realpath 后 `candidate === root || startsWith(root + sep)`）；
   - 候选路径**各级逐一 `lstat`**：任一级为符号链接、junction 或 reparse point → 拒绝（防链接逃逸）；
   - 任一校验失败 → 主题无效（`theme.invalid` / `theme.unsafe`）→ 回退 `auto`。
2. **拒绝 `..` 路径穿越**：manifest 内任何 `path` 字段先做规范化，含 `..`/`.` 段（除根自身）或绝对路径 → 拒绝。
3. **拒绝符号链接 / junction / reparse point 逃逸**：对每个文件 `lstat`，符号链接或 Windows junction/reparse point → 拒绝；对目标再做一次 §10.6-1 realpath 包含校验。
4. **theme id 安全正则**：`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$`；目录名必须与 id 一致；不满足 → 主题无效。
5. **manifest 严格 schema**：固定 JSON Schema（字段白名单），类型、枚举、必填项严格校验；schema 校验失败 → 主题无效。
6. **未知字段策略（拒绝）**：manifest 中出现白名单外的字段 → 主题无效（拒绝而非忽略），避免未来字段语义漂移。
7. **单文件大小上限**：≤ 5 MB。
8. **主题总大小上限**：≤ 50 MB。
9. **文件数量上限**：≤ 200 个。
10. **图片像素上限**：单张 ≤ 4096×4096；超出 → 拒绝该文件（主题仍可加载，但该图回退）。
11. **允许的图片格式**：仅 PNG / WebP / JPEG；其他扩展名 → 拒绝。
12. **禁止 URL 字段**：背景/封面路径不得是远程 URL、`data:`、`javascript:`、`file:` 或任意协议；只允许相对主题包内的文件路径。
13. **禁止注入原始 CSS/HTML/JS**：主题只能携带"值"（颜色/数值/枚举/路径）；任何以 `<`、`</`、`{`（CSS 块）、`(`（JS 调用）开头的字符串值 → 拒绝；渲染只发生在应用令牌层，主题不落地任何样式/脚本代码。
14. **颜色格式校验**：`^#[0-9a-fA-F]{3,8}$` 或预定义语义键（`--color-primary` 等白名单）；其他格式 → 拒绝。
15. **数值钳制**：blur ∈ [0,20] 整数、overlayOpacity ∈ [0,0.9]、fontScale ∈ [0.875,1.25]、radius/shadow/density/fit 均为枚举；越界 → 钳制或拒绝（按字段规则）。
16. **外部主题不得直接加载任意 SVG**：主题包内的 `.svg` 一律不被渲染；**功能 SVG 只来自应用内置、受信任的图标注册表**（§9.4）。
17. **iconPack 与装饰位图限制**：用户主题只能引用受信 iconPack id（内置注册表内），或使用符合第 7-11 条上限的安全装饰性位图（封面/背景）；不得携带自定义 SVG 或图标脚本。
18. **IPC sender/frame 校验**：`themePackages:list/get` 等 IPC handler 校验 `event.senderFrame` 为主窗口/受信 webContents 且 sender 为应用自身；不满足 → 拒绝（log 后返回脱敏错误）。
19. **公开错误码脱敏 + 损坏回退**：对外错误码固定枚举（`theme.invalid` / `theme.missing` / `theme.tooLarge` / `theme.unsafe`），不暴露内部异常、路径、堆栈；任何校验失败 → 主题无效 → 回退 `auto`，**渲染前先校验，校验失败不注入任何 CSS/资源，绝不白屏**。

> 注：§10.6 只约束**主题包**（`source='theme'`）。用户自选背景（`source='user'`，§6.4-5A）不经过主题根包含校验——它只要求绝对本地路径 + 存在性 + 普通文件 + 禁 URL，且失效仅回退纯色。

---

## 11. 分轮实施计划（Round 1 基础设施 → Style Gate → 批量生成；每轮可独立测试和回退）

### Round 1 — 基础设施（无最终视觉风格）

- `styles/base/tokens.css`（新令牌 + 旧名别名；颜色用**中性候选值**，不锁美术风格）、`styles/themes/` 目录骨架。
- `useAppearance.ts` 组合式函数（替换 3 处 applyTheme）、appearance 数据模型 + §6.4 持久化安全实现（白名单/校验/钳制/迁移/reset）+ §6.3 旧字段同步投影。
- 主题包安全框架（§10.6 校验器 + 加载器骨架，先于任何主题内容）。
- 动效/密度/font-scale 基础接入。
- 验收：全量测试通过 + §12.2 新增安全/持久化/并发测试 + 四语言启动无回归。
- 回退：文件级精确反向修改（§14）。

### Style Gate — 美术风格确认门（本报告不锁定风格）

- 提供 **3～5 套风格方向**（§20，样张为候选值，非既定规范）。
- 每套只生成少量样张（共 6 类）：**Logo、一个资源分类图标、一个功能图标、一个空状态、一个默认封面、一个背景**。
- **停止并等待用户选择**；未经用户确认，不得进入批量生成（约 60 个 SVG、Logo、背景、默认封面或插图均不得正式制作）。

### Round 2 — 图标体系与 Emoji 归零（风格确认后）

- 依所选风格批量生成/整理功能 SVG（约 60 个，候选"24 网格/1.8 描边"为候选值，最终以风格样张为准）。
- `AppIcon.vue`、`iconRegistry.ts`、legacy emoji 映射、全 UI 替换（模板 408 处 + locale 31 处 + 配置解析层）。
- 验收：Emoji 门禁（§12.3）通过；用户配置数据不被改写（解析层验证）。
- 回退：`AppIcon` 渲染层开关。

### Round 3 — 侧边栏重构 + 信息架构 + 批量导入一级入口 + 无关入口移除（与风格无关，可与 Round 2 并行）

- `navGroups` 结构、分组渲染、footer 缩减为 2 项、全局批量导入对话框、首页快捷卡、路由 lastView 过滤、sponsor/workshop/scraper 导航移除（路由保留）。
- 验收：§2/§3 验收项 + 死链接清单全绿；R5 滚动行为回归。
- 回退：`navGroups` 计算属性驱动，恢复旧数组即还原。

### Round 4 — 核心页面统一重构（依赖 Round 1、2）

- 共享组件（AppStateBlock/AppPageHeader/AppChip 等）+ 首页/搜索/收藏/分类中心/资源页/设置页逐个令牌化与组件替换（§8 逐项）。
- 验收：每页单测 + 手工清单；性能抽查。
- **回退（v3）**：记录**精确修改文件、定位与修改前片段**；验收失败时用 apply_patch 对该轮文件做**精确反向修改**；**未经用户明确批准，不得复制文件或目录作为备份**（§14）。

### Round 5 — 视觉资产管线 + 主题包 + 高 DPI 收尾（依赖风格确认）

- 默认封面重制（WebP/优化 PNG，附录 A 输出规格）、logo 重制、`resolveCover/resolveAsset`、背景图高级选项 UI（含 source 分流）、主题包实现（列表/加载/回退，§10.6 全约束）、`prefers-reduced-motion` 支持、FunModal 高 DPI 加固、版本弹窗专项验收。
- 验收：§13 手工清单全绿（含逐格截图）+ 四语言文案长度审计 + 性能对比。
- 回退：文件级精确反向修改（§14）。

> 依赖关系：Round 2/3 不依赖对方；Round 4 依赖 1+2；Round 5 依赖 1-4 与风格确认。允许 Codex 合并轮次，但**每轮必须保持可回退**（§14），且 **Style Gate 未通过前禁止任何批量资产生成**。

---

## 12. 自动化测试计划

### 12.1 现有测试不动

171 files / 3573 tests 全部保留；测试内 Emoji fixture（Unicode 验证用）按 §12.3 **精确白名单豁免**（文件+字符串逐条），不采用"整个测试目录豁免"。

### 12.2 新增测试（vitest，纯 Node 环境，无新依赖）

| 测试 | 内容 | 边界说明 |
|---|---|---|
| `tokens.spec.ts` | tokens.css 解析：必需令牌键存在；旧名别名覆盖新名；暗色覆盖集完整 | 静态 CSS 断言 |
| `icon-registry.spec.ts` | 注册表每个 key 有真实 SVG 文件；legacy emoji 映射不遗漏（扫描 §1.1 清单）；**未知值/未知 Emoji → placeholder**（断言绝不输出原 Emoji） | 静态 + 解析函数 |
| `emoji-ui-gate.spec.ts` | §12.3 门禁扫描（门禁逻辑本身有测试：白名单格式、文件:行定位、未知图标回退断言） | 静态扫描 |
| `appearance-persistence.spec.ts` | ① **三级字段持久化**：`updateAppearanceBackground` 整对象写入 → SaveData 往返一致；② **重启恢复**：写后重新 loadSettings 值完整（source/path/blur/overlayOpacity/perTheme 等）；③ **重置**：resetSettings 后 appearance = DEFAULT_APPEARANCE **且旧字段为确定的兼容默认值**（`theme='auto'`、`backgroundImagePath=''`）；④ **旧数据迁移幂等**：连续两次迁移结果一致且第二次零写入；⑤ 白名单拒绝（`appearance.foo`）；⑥ `__proto__/prototype/constructor` 拒绝；⑦ 数值钳制（fontScale 2.0 → 1.25、blur 99 → 20）；⑧ 缺省补默认（含 source 缺省补 'none'/'user' 迁移规则）；⑨ **旧字段同步投影（双写）**：themeId 更新 → settings.theme 同步；用户背景更新 → backgroundImagePath 同步；`source='theme'` 背景**不写**旧字段；⑩ **旧组件读取**：App.vue 旧读取路径（settings.theme/backgroundImagePath）在投影后拿到一致值；⑪ **推荐并发（v3 正确断言）**：见下 `recommendation-appearance-concurrency.spec.ts` | 纯内存/临时目录 |
| `recommendation-appearance-concurrency.spec.ts`（v3 新增） | ① **toggle 成功期间修改 appearance**：请求 pending 中修改 appearance → 断言进入 deferred（recDeferredDirty=true 且未发生普通保存）→ pending 结束 finalize → 持久化值同时含**最新 appearance**与**最终 committed recommendation**；② **toggle 失败/回滚期间修改 appearance**：toggle 保存失败回滚 → appearance 仍在 deferred 快照中、不被回滚覆盖；③ **连续两个 toggle 与 appearance 交错**：两次请求 + 中间修改 appearance → 最终值 = 最后一次 committed 推荐 + 最新 appearance；④ **deferred 保存失败后重试**：首次 deferred 保存失败 → 有界重试（≤2）→ 成功或单次通知；⑤ **不丢其他字段**：最终持久化 settings 快照包含全部非 appearance、非 recommendations 字段；⑥ **旧异步结果不覆盖**：revision/generation 不匹配的旧保存结果被丢弃 | 纯内存/临时目录 |
| `background-sources.spec.ts`（v3 新增） | **用户源（source='user'）**：① 任意目录绝对路径（如 `C:\Users\X\Pictures\bg.png`，**不在 SaveData/Themes 内**）可正常保存与恢复；② 非绝对路径/非法扩展名/不存在/非普通文件 → 拒绝；③ 路径失效后加载 → 纯色回退且**配置保留**（不删除、不白屏）；④ URL/协议前缀（http/https/data/javascript/file）→ 拒绝；**主题源（source='theme'）**：⑤ 仅相对路径可接受；⑥ 绝对路径/`..`/URL → 拒绝；⑦ 越根文件（realpath 后不在根内）→ 拒绝；⑧ **两条独立断言同时成立**：用户任意目录背景可用 + 主题包无法越根；⑨ 来源判定只依赖 source 字段（构造"绝对路径 + source='theme'"与"相对路径 + source='user'"两组反例均被拒） | 纯内存/临时目录 |
| `theme-package-security.spec.ts` | §10.6 逐项（v3 更新）：① **realpath 精确算法**：`candidate === root || startsWith(root + sep)` 判定；**Windows 大小写**（`THEMES` vs `themes` 视为同一根）；**相似前缀**（`Themes-evil`、`Themes.bak` 拒绝）；**junction 逃逸**（Windows 可用 mklink /J 时实测，不可用环境跳过并标注）；② `..` 穿越拒绝；③ 符号链接/junction/reparse 逃逸拒绝；④ 非法 themeId；⑤ 未知字段拒绝；⑥ 单文件/总量/数量/像素超限；⑦ 非法格式（非 PNG/WebP/JPEG）；⑧ URL 注入（https:/data:/javascript:/file:）；⑨ CSS/HTML/JS 注入字符串；⑩ 非法颜色；⑪ 越界数值钳制；⑫ **外部 SVG 拒绝**；⑬ iconPack 非白名单拒绝；⑭ **损坏主题 → 回退 auto 且无注入**；⑮ 错误码脱敏断言 | 测试主题仅用临时目录 |
| `nav-groups.spec.ts` | navGroups 分组正确；sponsor/workshop/scraper-library 不在任何导航组；footerViews = [users, settings]；lastView 命中已移除页 → home | 路由/组件级 |
| `batch-import-entry.spec.ts` | 全局入口可打开对话框；目标页选择 → 提交参数含 pageId；资源页旧入口行为不变 | 组件级 |
| `high-dpi-modal.spec.ts` | **仅限静态断言**：FunModal/版本弹窗 CSS 类存在、`max-width: min(...)` 计算值、`max-height` clamp 规则、body overflow-y、header sticky、关闭按钮 32×32 最小尺寸、DOM 结构（关闭按钮不在 body 内） | ⚠️ **jsdom 只能验证类名/计算样式/DOM 结构，不能证明真实 DPI 下按钮可见**；125%/150%/200% 视觉验证见 §13（真实 Electron 窗口 + 截图），**禁止用本测试冒充视觉验收** |

### 12.3 Emoji 门禁（收紧版）

`scripts/check-ui-emoji.js`（新增，Node 原生，无依赖；退出码非零即失败）：

**扫描范围**（正式 UI 禁止 Emoji）：
1. `src/**/*.vue` 的 `<template>` 段（生产组件模板）；
2. `configs/pages/*.json` 与 `src/configs/**/*.ts` 的 `icon` / `toolbarConfig.items[].icon` / `emptyStateConfig.icon` 等图标数据字段；
3. 四语言 locale：`src/locales/{en,ja,zh-CN,zh-TW}/**/*.json` 全部字符串；
4. Electron 菜单与通知：`electron/menu/*.js`、`src/utils/NotificationService.ts` 用户可见字符串；
5. `src/` 生产 `.ts/.js`（排除 `src/tests/`）中**渲染路径**（模板字符串/字符串字面量进入 DOM 的路径，如 innerHTML/aria-label 赋值）。

**豁免规则（精确白名单）**：
- 豁免清单为 `allowlist.json`（或 `--allow 'file:line:字符串片段'`），**粒度 = 文件 + 行 + 具体字符串**；
- 测试内 Unicode/编码 fixture **逐条列出**（如 `src/tests/text-chunk-reader.spec.ts:行:🚀`），**禁止整目录豁免**；
- console.log 调试日志中的 Emoji（App.vue 等大量存在）如需保留，同样逐条进白名单并标注"调试日志，非 UI 渲染"——不视为正式 UI 图标。

**回退断言**：`resolveIconKey` 对未知配置图标返回 `placeholder` SVG 键，门禁测试断言 **placeholder 存在且输出路径不含原 Emoji 字符**。

---

## 13. Electron 手工视觉验收清单（交给 Codex/人工；截图与"未验证"标记）

> 单元测试**不能**替代视觉验收（§12.2 边界）。以下每项需在打包版（或 `npm run dev` Electron 壳）的**真实 Windows 窗口**中人工核对。

**流程要求**：
- 每个 DPI × 窗口组合（§7.2 矩阵）**保存截图 PNG** 到 `deepseek-tasks/results/21-visual-*.png`（命名含窗口尺寸与缩放，如 `21-visual-1280x800-150pct.png`）。
- **DeepSeek 无法截图**：本报告不为任何视觉项声称"已通过截图验收"；Codex 执行时逐格记录"已验证"或"未验证"，未验证项必须继续交人工核对，**不得以单测结果替代**。

**主题/外观**
- [ ] light/dark/auto 三态即时生效、无闪烁；系统深色模式下 auto 跟随（截图 ×2 主题）
- [ ] 自定义主色、密度三档、字号 4 档、圆角三档各自生效且联动（弹窗/卡片/按钮同步）
- [ ] 背景图启用：**用户自选任意目录图片**可生效；cover/contain/stretch/center、模糊 0/8/16、遮罩 0/0.45/0.8、深浅分别配置
- [ ] **用户背景路径失效 → 纯色回退，设置项保留**（重新打开设置仍显示原路径，无报错弹窗）
- [ ] 主题包背景（相对路径）经校验后生效；损坏主题包 → 回退 auto 无白屏
- [ ] 四语言下切主题无文案裁切（zh-CN/zh-TW/ja/en 各走一遍）

**高 DPI / 窗口（§7.2 矩阵全过，每格截图）**
- [ ] 版本更新弹窗 125%/150%/200%：不超出窗口、关闭按钮可见可点、长版本条目自动换行
- [ ] 批量导入对话框窄窗：候选列表滚动、全选/分组行不裁切
- [ ] 侧栏 800px 高度 + 150%：header/footer 固定，nav-menu 可滚，分组标题可见
- [ ] 侧栏拖拽 100→480 全区间 + narrow 模式图标对齐
- [ ] 首页网格 2/3/4 列随宽度平滑变化，无横向溢出

**导航与入口**
- [ ] 侧栏分组 A/B/C 与 footer（用户/设置）符合 §2 图
- [ ] 10 大资源类图标统一风格；当前资源页高亮；自定义分类子菜单可用
- [ ] 赞助产品/创意工坊/本地刮削库在导航中不可见；旧 deep-link 直达仍可开页（不 404）
- [ ] 批量导入三入口（侧栏/首页/资源页工具栏）行为一致
- [ ] 键盘：Tab 遍历焦点可见（focus-visible 描边）、Enter 激活、Esc 关弹窗

**字体（四语言专项）**
- [ ] zh-CN / zh-TW / ja / en 各走一遍：长文案不裁切、中日英混排正常、缺字回退不出现方框
- [ ] 未安装自定义字体（可选回退字体不存在）时界面正常

**Emoji 归零**
- [ ] 全 UI 无任何 Emoji 渲染（包括对话框、空状态、右键菜单、帮助、设置、阅读器工具栏、Electron 菜单与通知）
- [ ] 所有操作图标为 SVG，浅色/深色下对比度达标（≥3:1 功能色，≥4.5:1 文字）
- [ ] 危险操作（删除真实文件）有文字确认

---

## 14. 回滚策略（无任何 Git 写操作）

> 本项目 Git 安全约束：**全程禁止 commit、git revert、reset、checkout、clean、创建分支、push、PR**。回滚不依赖任何 Git 机制。

1. **每轮记录精确文件清单与修改点**：实施时每轮产出 `round-N-files.md`（或合并进报告附录），列出：本轮新增/修改/删除的**每个文件路径**、每个文件内的**修改点定位**（函数/选择器/数据块 + 行号范围）、以及**修改前片段**。清单之外的文件一律不碰。
2. **验收失败 → apply_patch 精确反向修改**：依据 `round-N-files.md` 的修改前片段，用 apply_patch 对该轮文件做**精确反向修改**（只恢复该轮改过的那几处）；不批量覆盖、不触碰其他轮次与其他阶段（第 20 阶段 R5 的 78 个文件）以及用户自己的修改。
3. **不自动创建任何备份**：任何轮次不得自动把 `configs/`、`src/` 等目录或文件复制为备份。
4. **如确需临时备份**：先停止当前工作，**等待用户明确批准**后再执行最小范围备份（仅本轮涉及的文件）。
5. **配置兼容兜底**：`configs/pages/*.json`、`configs/resources/*.ts` 只读不改写（解析层适配），用户数据零迁移风险；旧 `settings.theme`/`backgroundImagePath` 全程按 §6.3 投影兼容。
6. **功能开关**：Round 2 图标渲染层、Round 3 navGroups、Round 5 主题包加载均设计为可开关（环境变量/计算属性），紧急情况一键回到上一行为。
7. **验收门槛**：每轮全量测试通过（171 文件口径）+ §13 手工清单对应子项通过才算完成，不达标即按本条回退重做该轮。

---

## 15. 不在第 21 阶段范围内

| 范围外 | 说明 |
|---|---|
| 数据层/数据库仓库 | sqlite.js、Repository、SaveManager 读写逻辑、storage 绑定与守卫、路径解析、临时 cwd 语义 |
| 批量导入/媒体组/分类/推荐/收藏等业务逻辑 | 仅入口与外壳样式，组合式函数与 IPC 原样 |
| 小说/漫画/PDF/EPUB 阅读器内部 | 仅外壳与工具栏样式 |
| 桌宠（Pet*）与伪装模式（disguise） | 功能保留；宠物/伪装相关 Emoji 走图标替换清单，但不重做交互 |
| 更新引擎/自动更新流程 | 仅更新弹窗 UI 加固 |
| Electron 主进程/菜单/托盘 | 不重构；仅新增 `themePackages:list/get` 只读 IPC（带 §10.6-18 校验） |
| TypeScript 35 项历史错误 | 不属于本阶段自动修复范围 |
| 测试内 Emoji fixture | 精确白名单豁免（§12.3） |
| 美术风格最终确定与图片生成 | 由 Style Gate（§11、§21）等待用户选择，本轮不生成、不锁定 |
| 新增 npm 依赖 | 禁止（§16） |
| disguise - 副本/ 与 image/README/ 等未引用资产 | 保留不动（§附录 A 标注），如需处理须先经用户批准 |
| 删除旧字段 settings.theme / backgroundImagePath | §6.3-4：迁移完成前不删除；删除须后续阶段单独立项并经批准 |

---

## 16. 不新增依赖的可行性说明

| 需求 | 无依赖实现 |
|---|---|
| 主题切换/自定义色 | 纯 CSS 变量 + `style.setProperty`，无主题库 |
| SVG 图标 | 按风格确认后整理线性图标 + 注册表，无图标库（lucide 等均不需要） |
| 四语言字体 | **系统字体栈**：zh-CN=Segoe UI/Microsoft YaHei UI/Microsoft YaHei；zh-TW=Segoe UI/Microsoft JhengHei UI/Microsoft JhengHei；ja=Segoe UI/Yu Gothic UI/Meiryo；en=Segoe UI/Arial（§5.2）。**Noto/思源仅作可选回退，不随应用分发**；无需任何字体文件 |
| 默认封面重制 | 开发期用现有工具（画图/AI 生成）产出，运行时只加载；PNG→WebP 转换在交付时离线完成（不引入运行时编码依赖） |
| 背景图模糊/遮罩 | CSS `filter: blur()` + 遮罩层，无 canvas 库 |
| 背景路径校验（user/theme 分流） | 主进程 `fs`（existsSync/lstat/realpath，已有 file-utils 模式）+ 纯函数校验器（无 schema 库，手写白名单校验） |
| 图片缺失检测 | 现有 `getFileUrl`/`readFileAsDataUrl` 失败分支 |
| 测试 | vitest 已在 devDependencies（未新增） |
| 高 DPI 适配 | 纯 CSS（rem/clamp/min/max） |
| 主题包扫描与安全校验 | 主进程 `fs`（realpath/lstat，已有 file-utils 模式）+ 纯函数校验器（无 schema 库，手写白名单校验） |

结论：**现有技术栈（Vue 3 + Vite + SCSS + vitest + Electron）完全可承载第 21 阶段全部目标，无需新增依赖。** 若实施中发现确需新增（本报告判断不需要），须先停止并等待批准。

---

## 17. 视觉资产总清单（摘要；逐文件明细见附录 A）

**实测总数：66 个图片文件，全项目 0 个 SVG。**

| 目录 | 数量 | 代表资产 | 处置摘要 |
|---|---|---|---|
| public/ 根 | 10 | butter-icon.png/.ico、hide-icon.png、hat-soft.png、default-{game,image,video,novel,audio,web}.png ×6 | Logo 重绘（P1）、默认封面重绘（P1）、hat-soft 保留 |
| public/icon/engine | **21** | bakin/default/flash/godot/java/krkr/pixel/python/renpy/rm2k/rmmv/rmmz/rmva/rmvx/rmxp/srpg/tybuilder/tyscript/unity/unreal/wolf（16×16） | 功能图标，保留（P3，可选 32px 2x 重绘） |
| public/imgs/ 根 | 6 | alipay-sponsor.jpg、wechat-sponsor.png（仅 SponsorView）、blycr.png、名片正/背面、猫猫D菌_NekoD.jpg | 赞助图仅隐藏（P0 无操作）；其余保留（P3） |
| public/imgs/games-sponsor | 7 | 1.jpg–7.jpg（1920×1080，仅 SponsorView） | 仅隐藏（P0 无操作） |
| public/imgs/pets | 1 | 仓鼠娘.png（1536×2730，3.95MB） | 保留（可选压缩 P2） |
| disguise/ | 10 | c语言/博弈论/哲学/图形学/数学实验/数电/概率论/洛必达/线性代数/英国史 | 功能资产（DisguiseManager 运行时扫描），保留（可选压缩 P2） |
| disguise - 副本/ | 9 | Screenshot_*.png（9 张，**零引用**） | 保留不动（未引用；处理须先经用户批准） |
| image/README/ | 2 | 1766245824032.png、1766470127070.png（**零引用**） | 保留不动（未引用） |

> 处置字段定义：保留 / 压缩 / 重绘 / 删除 / 仅隐藏。优先级：P0=无操作（仅隐藏入口）、P1=随风格确认后重绘、P2=可选优化、P3=低优先保留。

---

## 18. Emoji 替换清单（核心映射；图标规格为候选值，以 Style Gate 确认样张为准）

> 规则：功能图标 → 本地 SVG（AppIcon）；装饰/状态 → SVG 或 AI 插图；**测试与 console 日志中的 Emoji 按 §12.3 精确白名单豁免**。图标网格/描边等规格（如"24 网格、1.8 描边"）为**候选值**，最终以风格确认后的样张定稿，不得提前锁定。

| Emoji | 出现位置（代表） | 语义 | 推荐 SVG 键 | 类型 |
|---|---|---|---|---|
| 🏠 | 导航/路由 meta | 主页 | `home` | 功能 |
| 🔍 | 搜索/导航/工具栏 | 搜索 | `search` | 功能 |
| ⭐ ★ ☆ | 收藏中心/详情 | 收藏/未收藏 | `star-filled`/`star-outline` | 功能 |
| 🗄️ 🗃️ 🗂️ 📁 📂 | 存档/分类/文件夹 | 库/文件夹 | `database`/`category`/`folder` | 功能 |
| 📚 | 刮削库/小说 | 库/书 | `library`/`novel` | 功能 |
| 🎮 | 游戏页/设置 | 游戏 | `game` | 分类 |
| 💾 | 软件页/保存 | 软件/保存 | `software`/`save` | 分类 |
| 🖼️ | 漫画/单图页 | 图片 | `image`/`single-image` | 分类 |
| 🎬 🎞️ | 电影/媒体组 | 视频 | `video`/`film` | 分类 |
| 📺 | 番剧页 | 番剧 | `anime` | 分类 |
| 📖 | 小说 | 阅读 | `book-open` | 分类 |
| 🌐 | 网站页/转区 | 网站 | `globe` | 分类 |
| 🎵 🔊 | 音频页/播放器 | 音频/音量 | `music`/`volume` | 分类/功能 |
| 📦 | 其它页/解压 | 包/其它 | `package`/`other` | 分类 |
| ⚙️ | 设置 | 设置 | `settings` | 功能 |
| 👤 | 用户 | 用户 | `user` | 功能 |
| 📢 | 信息中心 | 消息 | `megaphone`/`bell` | 功能 |
| ❓ | 帮助 | 帮助 | `help` | 功能 |
| 📋 | 更新记录 | 文档 | `clipboard` | 功能 |
| ❤️ | 赞助/点赞 | 爱心/支持 | `heart` | 功能/装饰 |
| ➕ ➖ | 添加/工具栏 | 添加 | `plus`/`minus` | 功能 |
| 📥 | 批量导入 | 导入 | `download-in`/`import` | 功能 |
| ✏️ ✍ | 编辑 | 编辑 | `edit` | 功能 |
| 🗑️ | 删除 | 删除 | `trash` | 功能 |
| 👁️ | 详情 | 查看 | `eye` | 功能 |
| ▶️ ⏹️ | 播放/启动 | 播放/停止 | `play`/`stop` | 功能 |
| ⏳ 🔄 | 加载/刷新 | 加载/刷新 | `spinner`/`refresh` | 状态 |
| ✅ ❌ ⚠️ | 通知/确认 | 成功/失败/警告 | `check-circle`/`x-circle`/`warning` | 状态 |
| ✕ ✓ ✔ | 关闭/选中 | 关闭/勾选 | `close`/`check` | 功能 |
| ↑ ↓ ▲ ▼ ▶ ◀ | 排序/展开 | 方向 | `chevron-up/down/left/right` | 功能 |
| 🧩 🎨 🔄 📸 🐾 等设置分类 | SettingsView | 分类图标 | `settings-*` 映射 | 功能 |

**导航与分类图标统一体系（键名已定，图形待 Style Gate）**：
- 资源 10 类：`game/software/manga/single-image/video/anime/novel/website/audio/other`。
- 导航 12 项：`home/search/favorites/category-center/recent/resource-view/database/messages/help/changelog/user/settings` + `import`（批量导入）。
- 图标包目录：`src/assets/icons/<key>.svg`；主题可整体替换图标包（`iconPack`，仅限内置受信 id，§10.6-17）。
- **未知配置图标（含未知 Emoji）→ `placeholder` SVG，绝不重新输出原 Emoji**（§9.4、§12.3 断言）。

---

## 19. AI 生成资产清单与生成规范

### 19.1 需 AI 统一生成的内容（**Style Gate 确认前不生成任何资产**）

| 资产 | 用途 | 建议尺寸/比例 | 透明 | 深浅双版 | 说明 |
|---|---|---|---|---|---|
| 应用 Logo（新） | 侧边栏/标题栏/关于 | 512×512（SVG 导出） | 是 | 是 | 非 Emoji；含品牌字可另出无字版 |
| 启动图 | 加载页 | 1024×512 | 否 | 是 | 可与 Logo 同系列 |
| 10 类资源图标（装饰大图） | 分类中心卡片/首页分类 | 512×512 | 否 | 是 | 功能图标用 SVG；此为封面级装饰 |
| 空状态插图 ×6 | 无收藏/无结果/空库/无搜索/错误/离线 | 640×480 | 是 | 是 | 统一构图：居中单主体 + 留白 |
| 默认封面 ×10 | 游戏/软件/漫画/单图/电影/番剧/小说/网站/声音/其它 | 768×1024（竖版）或 512×512 方形 | 否 | 否（深色底安全） | 替代 3-4.4MB 旧图；输出 WebP ≤120KB |
| 首页主视觉/背景 | 首页功能区背景 | 1920×1080 | 否 | 是 | 低饱和，文字区域留白 |
| 主题装饰 | 可选主题包背景 | 1920×1080 | 否 | 每主题 | 后续主题包用 |
| 错误/离线/硬盘未插入 | 状态插图 | 640×480 | 是 | 是 | 存储守卫相关文案页 |
| 加载中插图 | 加载动画背景 | 512×512 | 是 | 是 | 可选 |

### 19.2 资产生成规范（提交给 AI 图片生成工具的约束模板；风格参数为候选值）

统一风格描述前缀（每套候选风格固定一段，保证整套一致；最终锚点在 Style Gate 确认后定稿）：
```
风格锚点：<风格名>；配色主色 #XXXXXX 辅色 #XXXXXX；描边（候选值：1.8px）圆角风格；
无文字或仅允许英文小字；构图：主体居中，四周留白 ≥15%（安全边距）；背景纯色或低饱和渐变；无阴影硬边；供浅色/深色两版。
```
每条提示词模板：
```
为「<资产名>」生成 <尺寸> 的 <风格名> 风格插画/图标：<主体描述>；
透明背景（或指定底色）；输出 1x/2x/3x（<基础px> 的 100%/200%/300%）；
仅中心 <60%> 区域绘制，四边留白；避免文字与锐利边缘；符合上述风格锚点。
```
输出要求：PNG（图标 24/32/48px 用 SVG 化处理）、WebP（封面/背景 ≤120KB）、SVG（功能性图标，人工整理）。一致性方法：同一风格锚点共享；每批生成后人工抽查 3 项对锚点符合度，不合格批次重新生成。

### 19.3 功能性图标与装饰性图片分离（硬性规则）

- **功能图标**（导航/添加/删除/编辑/播放/收藏/搜索/关闭等）→ 本地 SVG，统一网格与描边（候选值：24 网格、1.8 描边），currentColor、带 aria-label；**不得**用 AI 位图或 Emoji；语义不得随主题变化；危险操作必配文字。
- **装饰资产**（背景/插图/纹理/默认封面）→ AI 位图，走 assetRegistry，不影响操作图标含义。
- 关键操作不只靠颜色/图片表达：主按钮始终有文字或 aria-label。
- 外部主题不得直接加载任意 SVG（§10.6-16）；功能 SVG 仅来自内置受信图标注册表（§10.6-17）。

---

## 20. 候选美术风格（5 套方向，等待用户选择；本报告不锁定任何风格）

> 风格参数全部为**候选方向**；每套只在 Style Gate 生成 6 类样张（Logo/一个分类图标/一个功能图标/一个空状态/一个默认封面/一个背景）供用户选择，确认后才批量制作。

| # | 风格名 | 配色方向（候选） | 字体方向 | 图标语言（候选） | 背景/卡片 | 动效 |
|---|---|---|---|---|---|---|
| 1 | **简洁现代**（Clean Modern） | 中性灰 + 单主色（蓝/青），浅底白卡 | 系统无衬线，标题 600-700 | 线性（候选 1.8px）SVG | 白卡片 + 极浅阴影 + 微圆角 10px | 克制：150-200ms 淡入 + 2px hover |
| 2 | **柔和治愈**（Soft Heal） | 米白/奶油底 + 粉/杏强调，低饱和 | 同左 + 更圆润字重 | 圆角线性/实心混合 | 大圆角 14px + 毛玻璃 + 柔和投影 | 弹性 ease-out，呼吸感弱化 |
| 3 | **深色科技**（Dark Tech） | 深蓝黑底 + 霓虹青/紫强调 | 同左 + mono 点缀 | 细线性 + 发光描边 | 深色卡片 + 细边框 + 低透明度玻璃 | 微光晕 + 位移，快速 120ms |
| 4 | **二次元收藏库**（Anime Library） | 明快高饱和，多色分区 | 活泼字重 | 实心/描边混合，圆润 | 彩色渐变卡角 + 白色卡片 | 轻快弹跳 hover |
| 5 | **纸质书库/档案馆**（Paper Archive） | 纸张米黄 + 棕/墨强调 | 标题衬线（Georgia/宋体回退） | 档案线性 + 纸纹理 | 纸纹背景 + 细线边框 + 档案标签 | 极缓，几乎无位移 |

---

## 21. 风格确认门（Style Gate）与 AI 资产生成流程

1. **用户选择候选风格**（§20，或指定其他方向）。
2. **Style Gate 样张**：为所选方向生成每套 6 类样张（Logo、一个资源分类图标、一个功能图标、一个空状态、一个默认封面、一个背景）。
3. **停止并等待用户确认**——未获确认前：不得批量生成约 60 个 SVG、Logo、背景、默认封面或插图；不得将任何样张视觉参数写入 tokens（Round 1 只使用中性候选值）。
4. 确认后按 §19.2 锚点批量生成 → 每批 3 项抽查 → 不合格重生成。
5. 功能 SVG 图标：人工逐一核对可辨识度 + 语义 + 深浅对比度，替换注册表后跑 `emoji-ui-gate` + §13 清单。
6. 全部资产入库后，主题包契约（§10.3）用样例包验证安全回退链路（§10.6 全约束）。

---

## 22. 可访问性与键盘/焦点要求（保留项 + 强化项）

- 保留：现有 aria-label（分类中心卡片、动作按钮已带）、`:focus-visible` 描边、Esc/Enter 行为。
- 强化：AppIcon 默认 `aria-hidden="true"` + 关键按钮显式 aria-label（i18n）；危险操作（删除真实文件）保持文字确认框；图标颜色对比度深浅双主题达标；装饰元素（背景层、分隔线）aria-hidden；`prefers-reduced-motion` 时禁用位移动效。

---

## 附录 A：66 个图片资产逐文件清单

> 字段：路径 | 文件名 | 格式 | 宽×高 | 大小 | 透明 | 引用位置 | 引用状态 | 处置 | 优先级 | 推荐输出 | 适用主题。
> 处置：保留 / 压缩 / 重绘 / 删除 / 仅隐藏。引用状态：已引用 / 运行时动态 / 仅 SponsorView / 未引用。
> 推荐输出均为"风格确认后"的目标规格；未标注主题 = 全主题通用。

### A.1 public/ 根目录（10）

| # | 文件名 | 格式 | 尺寸 | 大小 | 透明 | 引用位置 | 状态 | 处置 | 优先级 | 推荐输出 | 主题 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | butter-icon.png | PNG | 1024×1024 | 1,152,693 B | 否(RGB) | App.vue:543 sidebar-logo（80px） | 已引用 | **重绘** | P1 | 新 Logo SVG + PNG 512@1x/1024@2x（透明） | 全主题 |
| 2 | butter-icon.ico | ICO | 256×256 | 255,998 B | 是 | index.html favicon；Electron 窗口图标 | 已引用 | 重绘后同步 | P1 | 新 Logo 导出 ICO（含 16/32/48/256 多尺寸） | 全主题 |
| 3 | default-game.png | PNG | 2048×2048 | 3,412,129 B | 否 | ResourceCard.vue:148、MediaCard/DetailPanel 回退 | 已引用 | **重绘** | P1 | WebP 512×512 ≤120KB（游戏封面占位） | 全主题，深色底安全 |
| 4 | default-image.png | PNG | 2048×2048 | 3,388,837 B | 否 | ResourceCard.vue:150、ComicViewer.vue:410 等 | 已引用 | **重绘** | P1 | WebP 512×512 ≤120KB | 全主题 |
| 5 | default-video.png | PNG | 2048×2048 | 3,138,073 B | 否 | ResourceCard.vue:150-151、DetailPanel.vue:605 | 已引用 | **重绘** | P1 | WebP 512×512 ≤120KB | 全主题 |
| 6 | default-novel.png | PNG | 2048×2048 | 4,418,907 B | 否 | ResourceCard.vue:153 | 已引用 | **重绘** | P1 | WebP 512×512 ≤120KB | 全主题 |
| 7 | default-audio.png | PNG | 2048×2048 | 3,254,866 B | 否 | ResourceCard.vue:152 | 已引用 | **重绘** | P1 | WebP 512×512 ≤120KB | 全主题 |
| 8 | default-web.png | PNG | 2048×2048 | 3,217,939 B | 否 | ResourceCard.vue:154 | 已引用 | **重绘** | P1 | WebP 512×512 ≤120KB | 全主题 |
| 9 | hide-icon.png | PNG | 2048×2048 | 2,678,156 B | 否 | App.vue:543 logo 点击切换 | 已引用 | **重绘/压缩** | P2 | PNG 512@1x/1024@2x 透明 | 全主题 |
| 10 | hat-soft.png | PNG | 568×526 | 43,557 B | 是(RGBA) | 宠物帽子装饰（Pet* 组件） | 已引用 | 保留 | P3 | 保持原样 | 全主题 |

### A.2 public/icon/engine（21，运行时动态加载）

> 引用：ResourcesEditDialog.vue:599-605 `'./icon/engine/' + icon`（default.png 兜底）、ResourceMetadataForm.vue:157 `getOptionIcon`。全部 16×16，运行时按引擎名拼接，**文件名即键**，不可改名。

| # | 文件名 | 格式 | 尺寸 | 大小 | 透明 | 状态 | 处置 | 优先级 | 推荐输出 | 主题 |
|---|---|---|---|---|---|---|---|---|---|---|
| 11 | bakin.png | PNG | 16×16 | 225 B | 是(RGBA) | 运行时动态 | 保留 | P3 | 可选：32px@2x 重绘，保持文件名 | 全主题 |
| 12 | default.png | PNG | 16×16 | 2,268 B | 否(P) | 运行时动态（兜底） | 保留 | P3 | 同上 | 全主题 |
| 13 | flash.png | PNG | 16×16 | 762 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 14 | godot.png | PNG | 16×16 | 1,051 B | 是(P) | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 15 | java.png | PNG | 16×16 | 2,011 B | 是(P) | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 16 | krkr.png | PNG | 16×16 | 285 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 17 | pixel.png | PNG | 16×16 | 251 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 18 | python.png | PNG | 16×16 | 1,750 B | 是(P) | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 19 | renpy.png | PNG | 16×16 | 863 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 20 | rm2k.png | PNG | 16×16 | 373 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 21 | rmmv.png | PNG | 16×16 | 1,597 B | 是(P) | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 22 | rmmz.png | PNG | 16×16 | 737 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 23 | rmva.png | PNG | 16×16 | 336 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 24 | rmvx.png | PNG | 16×16 | 669 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 25 | rmxp.png | PNG | 16×16 | 751 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 26 | srpg.png | PNG | 16×16 | 651 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 27 | tybuilder.png | PNG | 16×16 | 904 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 28 | tyscript.png | PNG | 16×16 | 663 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 29 | unity.png | PNG | 16×16 | 1,446 B | 是(LA) | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 30 | unreal.png | PNG | 16×16 | 1,485 B | 是(LA) | 运行时动态 | 保留 | P3 | 同上 | 全主题 |
| 31 | wolf.png | PNG | 16×16 | 987 B | 是 | 运行时动态 | 保留 | P3 | 同上 | 全主题 |

### A.3 public/imgs/ 根（6）

| # | 文件名 | 格式 | 尺寸 | 大小 | 透明 | 引用位置 | 状态 | 处置 | 优先级 | 推荐输出 | 主题 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 32 | alipay-sponsor.jpg | JPG | 1395×2093 | 155,910 B | 否 | SponsorView.vue:74 | 仅 SponsorView | **仅隐藏** | P0 | 无（入口移除后不可达） | - |
| 33 | wechat-sponsor.png | PNG | 1448×1971 | 183,412 B | 是 | SponsorView.vue:74 | 仅 SponsorView | **仅隐藏** | P0 | 无 | - |
| 34 | blycr.png | PNG | 460×460 | 29,961 B | 是 | help/sections/AboutSection.vue:107 | 已引用 | 保留 | P3 | 保持原样 | 全主题 |
| 35 | 名片 - 正面.png | PNG | 2850×4425 | 3,711,540 B | 是 | fun-ui/BusinessCard/FunBusinessCard.vue:61 | 已引用 | 保留（可选压缩） | P3 | 可选：压缩至 ≤1MB（1600px 长边） | 全主题 |
| 36 | 名片 - 背面.png | PNG | 2850×4425 | 3,564,423 B | 是 | FunBusinessCard.vue:62 | 已引用 | 保留（可选压缩） | P3 | 同上 | 全主题 |
| 37 | 猫猫D菌_NekoD.jpg | JPG | 640×640 | 61,160 B | 否 | help/sections/AboutSection.vue:102 | 已引用 | 保留 | P3 | 保持原样 | 全主题 |

### A.4 public/imgs/games-sponsor（7，仅 SponsorView）

| # | 文件名 | 格式 | 尺寸 | 大小 | 透明 | 引用位置 | 状态 | 处置 | 优先级 | 推荐输出 | 主题 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 38 | 1.jpg | JPG | 1920×1080 | 372,800 B | 否 | SponsorView.vue:85 | 仅 SponsorView | **仅隐藏** | P0 | 无 | - |
| 39 | 2.jpg | JPG | 1920×1080 | 1,168,823 B | 否 | SponsorView.vue:86 | 仅 SponsorView | **仅隐藏** | P0 | 无 | - |
| 40 | 3.jpg | JPG | 1920×1080 | 981,728 B | 否 | SponsorView.vue:87（推测，与 1-7 同列表） | 仅 SponsorView | **仅隐藏** | P0 | 无 | - |
| 41 | 4.jpg | JPG | 1920×1080 | 646,913 B | 否 | 同上 | 仅 SponsorView | **仅隐藏** | P0 | 无 | - |
| 42 | 5.jpg | JPG | 1920×1080 | 1,039,535 B | 否 | 同上 | 仅 SponsorView | **仅隐藏** | P0 | 无 | - |
| 43 | 6.jpg | JPG | 1920×1080 | 634,479 B | 否 | 同上 | 仅 SponsorView | **仅隐藏** | P0 | 无 | - |
| 44 | 7.jpg | JPG | 1920×1080 | 700,494 B | 否 | 同上 | 仅 SponsorView | **仅隐藏** | P0 | 无 | - |

### A.5 public/imgs/pets（1）

| # | 文件名 | 格式 | 尺寸 | 大小 | 透明 | 引用位置 | 状态 | 处置 | 优先级 | 推荐输出 | 主题 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 45 | 仓鼠娘.png | PNG | 1536×2730 | 3,950,603 B | 是 | PetView.vue:7（`/imgs/pets/仓鼠娘.png`） | 已引用 | 保留（可选压缩） | P2 | 可选：WebP ≤1MB（原尺寸等比） | 全主题 |

### A.6 disguise/（10，DisguiseManager 运行时扫描）

> 引用：`src/utils/DisguiseManager.ts` 在 Electron 环境读取**根目录 disguise 文件夹**全部图片（"从根目录的disguise文件夹中加载所有图片文件"）；**文件名即内容**，不可改名/删除（伪装功能）。

| # | 文件名 | 格式 | 尺寸 | 大小 | 透明 | 状态 | 处置 | 优先级 | 推荐输出 | 主题 |
|---|---|---|---|---|---|---|---|---|---|---|
| 46 | c语言.png | PNG | 1679×1183 | 760,673 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 可选：WebP 同尺寸 ≤500KB | 全主题 |
| 47 | 博弈论.png | PNG | 2184×1184 | 1,617,581 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 同上 | 全主题 |
| 48 | 哲学.png | PNG | 1215×901 | 901,449 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 同上 | 全主题 |
| 49 | 图形学.png | PNG | 2205×1190 | 992,740 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 同上 | 全主题 |
| 50 | 数学实验.png | PNG | 2182×1210 | 1,292,881 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 同上 | 全主题 |
| 51 | 数电.png | PNG | 1725×1117 | 1,362,617 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 同上 | 全主题 |
| 52 | 概率论.png | PNG | 2219×1035 | 1,406,911 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 同上 | 全主题 |
| 53 | 洛必达.png | PNG | 2154×1117 | 1,680,274 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 同上 | 全主题 |
| 54 | 线性代数.png | PNG | 1672×1123 | 1,582,768 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 同上 | 全主题 |
| 55 | 英国史.png | PNG | 2049×1228 | 1,576,645 B | 是 | 运行时动态 | 保留（可选压缩） | P2 | 同上 | 全主题 |

### A.7 disguise - 副本/（9，全部未引用）

| # | 文件名 | 格式 | 尺寸 | 大小 | 透明 | 引用 | 状态 | 处置 | 优先级 | 推荐输出 | 主题 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 56 | Screenshot_20251116233705.png | PNG | 888×343 | 553,289 B | 是 | 全项目 grep 零命中 | **未引用** | 保留不动 | P0 | 无（如需处理须经用户批准） | - |
| 57 | Screenshot_20251116233730.png | PNG | 504×472 | 355,741 B | 是 | 未引用 | 保留不动 | P0 | 无 | - |
| 58 | Screenshot_20251116233828.png | PNG | 716×466 | 692,620 B | 是 | 未引用 | 保留不动 | P0 | 无 | - |
| 59 | Screenshot_20251116233857.png | PNG | 857×475 | 753,644 B | 是 | 未引用 | 保留不动 | P0 | 无 | - |
| 60 | Screenshot_20251116233918.png | PNG | 468×286 | 259,791 B | 是 | 未引用 | 保留不动 | P0 | 无 | - |
| 61 | Screenshot_20251116234856.png | PNG | 744×462 | 695,618 B | 是 | 未引用 | 保留不动 | P0 | 无 | - |
| 62 | Screenshot_20251212170258.png | PNG | 633×360 | 382,772 B | 是 | 未引用 | 保留不动 | P0 | 无 | - |
| 63 | Screenshot_20251212170332.png | PNG | 588×420 | 372,054 B | 是 | 未引用 | 保留不动 | P0 | 无 | - |
| 64 | Screenshot_20251212170351.png | PNG | 691×336 | 319,250 B | 是 | 未引用 | 保留不动 | P0 | 无 | - |

### A.8 image/README（2，全部未引用）

| # | 文件名 | 格式 | 尺寸 | 大小 | 透明 | 引用 | 状态 | 处置 | 优先级 | 推荐输出 | 主题 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 65 | 1766245824032.png | PNG | 763×495 | 44,655 B | 否 | 全项目 grep 零命中 | **未引用** | 保留不动 | P0 | 无（如需处理须经用户批准） | - |
| 66 | 1766470127070.png | PNG | 995×1279 | 58,119 B | 否 | 未引用 | 保留不动 | P0 | 无 | - |

**计数核对**：A.1(10) + A.2(21) + A.3(6) + A.4(7) + A.5(1) + A.6(10) + A.7(9) + A.8(2) = **66** ✓（public 45 = A.1..A.5）。

---

## 附录 B：本轮实际检查过的文件（真实清单）

- src/App.vue（2120 行全文）、src/router/index.ts（338 行全文）
- src/main.scss、src/styles/base/{variables.css, reset.scss}、src/styles/layout/{sidebar.scss, main-content.scss}、src/styles/components/{modal,button}.scss
- src/pages/{HomeView,SearchView,CategoryCenterView,FavoritesView,SettingsView(前800行+304-317 状态机分支核实),ScraperLibraryView(头部)}.vue
- src/components/{GenericResourceView(前480行+关键定位),BatchImportDialog(前300行),Toolbar(前120行),MediaCard(关键段),FunModal(全文),ChangelogEntryCard(样式段),ResourcesEditDialog(引擎图标定位),ResourceMetadataForm(引擎图标定位)}
- src/fun-ui/README.md、plan.txt、目录结构
- src/configs/pages/index.ts、PageConfigLoader.ts、CustomPageManager.ts、configs/pages/*.json（10 个资源页配置的 icon/toolbar/emptyState）
- src/configs/resources/{audio,game,manga,...}.ts 动作图标定义
- src/locales/ 四语言目录结构与 nav/views/common/search/help 样例
- src/utils/SaveManager.ts（theme/localStorage/saveSettings 定位）、composables/useCategoryRegistryOverlay.ts、utils/DisguiseManager.ts（伪装目录加载语义）
- **src/pages/SettingsView.vue:304-317**（推荐开关状态机真实分支顺序，v3 并发契约依据）
- electron/window/main-window.js（zoom）、electron/services/auto-updater.js、electron/menu（核实无 sponsor/workshop 引用）
- 全部图片资产实测：public/ 45、disguise/ 10、disguise - 副本/ 9、image/README 2 = 66（PIL 尺寸/模式 + 字节大小 + 全项目 grep 引用核对）
- git：HEAD/remote/pushurl/push.default/工作树 78 文件改动清单/最近提交（只读）
- 全 src Emoji 扫描（模板 408 / locale 31 / 总计 1389 码点）

**声明（v3 修订版）**：本轮修订未修改、未删除、未提交任何项目文件（含源码、配置、依赖、SaveData、database.db）；未创建任何备份；未安装依赖；未运行任何会访问真实 SaveData 的测试；未执行任何 Git 写操作；截图验收由 Codex 在真实 Windows Electron 窗口执行，DeepSeek 不声称完成任何视觉验收。本轮唯一被修改的文件是 `21-design-report.md` 本身。
