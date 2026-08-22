# 第 21 阶段 Style Gate 准备报告（只读视觉设计盘点 + 四套候选方向 + 样张提示词 + 资产清单 + 决策表）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21（Style Gate 准备任务；**仅设计准备，未修改任何项目代码**）
- **本报告性质**: 视觉设计准备报告。为设计报告 v3（`21-design-report.md`）§20/§21 的 Style Gate 落地做"盘点 + 候选方向 + 提示词 + 资产清单 + 决策表"前置工作。
- **依据设计**: `deepseek-tasks/results/21-design-report.md`（v3，§11 Style Gate、§18 Emoji 映射、§19 资产生成规范、§20 五套候选风格、§21 确认流程）
- **项目路径**: `C:\Users\34036\Desktop\codex\GreenResourcesManager\green-resources-manager`
- **检查日期**: 2026-08-10
- **安全声明**: 本轮**未 commit、未 push、未 publish、未创建 PR**；**未修改任何源码、配置、依赖、SaveData 与现有图片**；**未安装依赖**；**未生成或写入任何正式 SVG、Logo、背景、封面、图标**；**未使用 Emoji 作为任何正式图标或视觉资产**。全流程只读。

---

## 0. 检查基线

| 项 | 状态 |
|---|---|
| git HEAD | `4643cb0`（`更新qq链接`；与设计报告基线 `4643cb00e9717c13cdae53de51c5aa62c31c86a2` 一致，未变） |
| 视觉基础设施 | **Round 1 已完成**：`src/styles/base/tokens.css`、`src/styles/themes/{dark,legacy,custom}.css`、`src/composables/useAppearance.ts`、`src/models/appearance.ts`、`src/utils/themePackage.ts` 已存在；令牌全部为**中性候选值**（零视觉回归，未锁风格） |
| Round 2（图标/Emoji 归零） | **未开始**：`src/components/common/` 无 `AppIcon.vue`；`src/utils/` 无 `iconRegistry.ts` / `assetRegistry.ts`；全项目 **0 个 SVG** |
| Round 3 | 已完成（侧边栏分组、批量导入一级入口等，见 `21-round3-report.md`，与本次视觉准备无冲突） |
| 图片资产 | **66 个图片文件实测**（public 45 + disguise 10 + disguise - 副本 9 + image/README 2），与设计报告附录 A 一致 |
| Emoji | `src/**/*.vue` 实测 **739 个** Emoji/符号码点（含 ✕ ✓ ↑ ↓ 等符号字形）；四语言 locale **31 处**；`configs/pages/*.json` 分类/工具栏/空状态图标**全部为 Emoji 字符串** |

**Style Gate 就绪状态**：基础设施齐备、批量图标管线未动，正是"生成样张 → 用户确认 → 批量制作"的入口点。

---

## 1. 当前视觉资源盘点

> 全部为只读核实结果（真实文件路径 + 引用位置 + 处置建议）。处置建议仅供后续轮次参考，**本轮不执行任何修改**。

### 1.1 现有 Logo、应用图标、分类图标、功能图标

| 资源 | 真实路径 | 尺寸/格式 | 使用位置 | 处置建议 |
|---|---|---|---|---|
| 主 Logo（黄油） | `public/butter-icon.png` | 1024×1024 / PNG / 1126KB / RGB | `src/App.vue:591` 侧边栏 logo 80px（`isLogoClicked ? './hide-icon.png' : './butter-icon.png'`）、`src/App.vue:25` `.sidebar-logo` | P1 随风格重绘：SVG 母版 + PNG 512@1x/1024@2x 透明 |
| 窗口/网页图标 | `public/butter-icon.ico` | 256×256 / ICO / 256KB | `index.html:4` favicon；Electron 窗口图标 | P1 新 Logo 导出多尺寸 ICO（16/32/48/256） |
| 隐藏态图标 | `public/hide-icon.png` | 2048×2048 / PNG / 2615KB / RGB | `src/App.vue:591` logo 点击切换 | P2 重绘/压缩至 512@1x/1024@2x |
| 引擎分类图标 ×21 | `public/icon/engine/*.png` | 全部 16×16 / PNG | `src/components/ResourcesEditDialog.vue:599-605`（`'./icon/engine/' + icon`）、`src/components/ResourceMetadataForm.vue:157`；**文件名即键，不可改名** | P3 保留；可选 32px@2x 重绘以适配高 DPI |
| 分类页图标（10 类） | `configs/pages/{Game,Image,anime,audio,novel,other,singleImage,software,video,website}Page.json` 的 `icon` 字段 | Emoji 字符串 | `src/App.vue:42` 子菜单、资源页头部、分类中心 | P1 走 `resolveIconKey` 解析层映射为 SVG，**不改写用户 JSON** |
| 导航/路由 meta 图标 | `src/router/index.ts:12-229`、`src/App.vue:358-480`（viewConfig）、`src/App.vue:488-585`（`mainNavViewIds`/`footerViews`/`filterNavIcon`） | Emoji 或空字符串 | 侧边栏 `nav-menu`（`src/App.vue:33-108` 模板内 `<span class="nav-icon">{{ item.icon }}</span>`） | P1 经图标注册表渲染 |
| 工具栏/动作图标 | `configs/pages/*.json` 的 `toolbarConfig.items[].icon`；`src/configs/resources/*.ts` 的 `actions`/`detailActions` | Emoji 字符串 | 资源页工具条、右键菜单/详情菜单 | P1 解析层映射，功能图标一律 SVG |

**现状特征**：图标 = 0 个 SVG + 21 个 16×16 引擎 PNG + 大量 Emoji 字符串；分类与功能图标"无统一视觉语言"。

### 1.2 默认封面、空状态插图、背景图

| 资源 | 真实路径 | 尺寸/格式 | 使用位置 | 处置建议 |
|---|---|---|---|---|
| 默认封面 ×6 | `public/default-{game,image,video,novel,audio,web}.png` | 全部 2048×2048 / PNG，单张 **3.0–4.3MB** | 硬编码回退路径：`src/components/home/ResourceCard.vue:148-156`、`src/components/DetailPanel.vue:562/605/634`、`src/components/ComicViewer.vue:410/584/759/783`、MediaCard 等 | P1 重绘为 WebP 512×512 ≤120KB；收敛到 `resolveCover`（§9.3），**未实施前保留现文件** |
| 空状态插图 | 无独立插图文件 | — | 空状态由 `configs/pages/*.json` 的 `emptyStateConfig.icon`（Emoji）驱动；`src/fun-ui/data-display/EmptyState/FunEmptyState.vue` 接受 icon 字符串/组件 | P1 统一 FunEmptyState + 图标/插画 |
| 用户背景图 | 无内置背景资产；`settings.backgroundImagePath` 单字段 | 用户自选本地图片，dataURL 注入（`src/App.vue` background-image 链路） | `src/App.vue:1216-1244` 附近（设计报告 §1.7/§6.1 位置） | P1 接入 `--app-background-*` 令牌桥（tokens.css 已预留），背景渲染 Round 5 接入 |
| 宠物/装饰图 | `public/hat-soft.png`（568×526 RGBA 43KB）、`public/imgs/pets/仓鼠娘.png`（1536×2730 RGBA 3.9MB） | — | Pet* 组件、`src/components/pet/*` | 保留；仓鼠娘可选 P2 压缩 |
| 赞助/名片/头像 | `public/imgs/{alipay-sponsor.jpg, wechat-sponsor.png, blycr.png, 名片 - 正面.png, 名片 - 背面.png, 猫猫D菌_NekoD.jpg}`、`public/imgs/games-sponsor/*.jpg`（7 张） | — | SponsorView（已隐藏入口）、`help/sections/AboutSection.vue`、FunBusinessCard | 仅隐藏/保留（P0/P3），不动 |
| 伪装/未引用图 | `disguise/*.png`（10）、`disguise - 副本/*.png`（9，未引用）、`image/README/*.png`（2，未引用） | — | DisguiseManager 运行时扫描（文件名即键）；后两者零引用 | 伪装图保留；未引用图保留不动（处理须经批准） |

### 1.3 字体及字体加载方式

| 项 | 状态 | 处置建议 |
|---|---|---|
| 令牌字体栈 | `src/styles/base/tokens.css:16-23`：`--font-family-base` 按 `:lang()` 分四语言（zh-CN=Segoe UI→Microsoft YaHei UI→Microsoft YaHei；zh-TW=Segoe UI→Microsoft JhengHei UI→Microsoft JhengHei；ja=Segoe UI→Yu Gothic UI→Meiryo；en=Segoe UI→Arial）；`--font-family-mono: "Cascadia Mono", Consolas, monospace` | 沿用（§5.2），**不含 Noto/思源为分发依赖** |
| **遗留覆盖冲突** | `src/styles/base/reset.scss:14-17` 的 `body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', ... }` **仍硬编码西文栈且不含中/日文回退**，直接覆盖了令牌栈 | **实施时必须将 body 改为 `var(--font-family-base)`**，否则四语言字体栈不生效 |
| 字体文件加载 | 无 `@font-face`、无打包字体、index.html 无字体链接；字号为固定 px/rem 混合，`--font-scale` 已由 useAppearance 提供但页面未全部改 rem | 沿用系统字体策略，不新增字体文件；Round 4 将字号收敛为 rem |
| 阅读器字体 | 小说阅读器独立 `novelFontSize/novelLineHeight/novelFontFamily`（设置页） | 保留，与全局体系正交 |

### 1.4 当前颜色、圆角、阴影、间距和动效令牌

来源：`src/styles/base/tokens.css`（Round 1 中性候选值，未锁风格）。

| 令牌族 | 当前候选值 | 备注 |
|---|---|---|
| 品牌/强调色 | `--color-primary:#007bff`（hover `#0056b3`）；`--color-accent:#667eea`（hover `#5a67d8`）；soft 12% 底 | 中性候选；`--color-accent` 默认=primary 可自定义 |
| 中性表面 | `--bg-page:#f8fafc`、`--bg-card:#fff`、`--bg-sidebar:#fff`、`--bg-popover:#fff`、`--bg-overlay:rgba(15,23,42,.5)`；`--text-primary:#1a202c`、`--text-tertiary:#718096`；`--border-color:#e2e8f0` | Slate 系 |
| 语义状态色 | `--status-success:#48bb78 / warning:#ed8936 / error:#f56565 / info:#4299e1`（各带 -soft） | 均有 soft 底 |
| 封面占位 | `--cover-placeholder-bg:#eef2f7 / fg:#94a3b8` | 占位色组，可随风格调整 |
| 圆角 | `--radius-sm:4px / md:6px / lg:8px / xl:12px / pill:999px`；`[data-radius]` 三档 | 默认 medium |
| 阴影 | `--shadow-xs/sm/md/lg`（极浅）；`[data-shadow]` flat/normal/soft | 默认 normal |
| 间距/密度 | `--spacing-xs…3xl = 4…30px × var(--density)`；`[data-density]` compact .875 / comfortable 1 / relaxed 1.125 | 默认 comfortable |
| 动效 | `--ease-out:cubic-bezier(.16,1,.3,1)`；`--duration-fast:120ms / base:200ms / slow:300ms`；`@media (prefers-reduced-motion: reduce)` 全降级块 | 符合 §22 |
| 字号/字重 | `--font-size-xs…2xl = 11…24px`（rem 等价）；`--font-weight-regular…bold 400-700`；`--font-scale` | fontScale 由 useAppearance 写 |
| 背景令牌桥 | `--app-background-url/fit/fixed/blur/overlay` | Round 5 接入位 |
| 遗留别名层 | `tokens.css:127-139`：`--bg-primary`→`--bg-page` 等 14 个别名 | 兼容现有页面 |

**遗留 variables.css**（`src/styles/base/variables.css`）仍定义旧 `--bg-*`、`--accent-color`、`--shadow-light/medium/dark`、`--transition-*`（0.15/0.2/0.3s）、`--scrollbar-*`、z-index 层等，作为别名共存——迁移期按 §5.1 保留。

### 1.5 仍使用 Emoji 的界面位置（实测）

| 位置 | 代表 Emoji | 真实文件 | 处置 |
|---|---|---|---|
| 侧边栏导航/子菜单图标 | 主页/搜索/收藏/分类/各资源类目图标（Emoji 或空） | `src/App.vue:33-108`（nav-menu 模板）、`src/router/index.ts:12-229` | P1 图标注册表渲染 |
| 资源页分类图标（10 类） | 🎮🖼️📺🎵📚📦💾🎦🌐 | `configs/pages/*Page.json` `icon` 字段（已实测全部为 Emoji） | P1 解析层映射，不改用户 JSON |
| 工具栏/空状态图标 | ➕ 📥 🔖（空状态同分类 Emoji） | `configs/pages/*.json` `toolbarConfig.items[].icon` / `emptyStateConfig.icon` | P1 同上 |
| 各页面状态/操作图标 | ⏳⚠️✅❌🗑️✏️👁️▶️ 等 | `src/pages/SearchView.vue:28,61,89`、`FavoritesView.vue:5,51`、`CategoryCenterView.vue:5,19,47`、`src/components/BatchImportDialog.vue`、`GlobalAudioPlayer.vue`（38 处）、`AddVideoDialog.vue`（46 处）等 | P1 统一 `AppStateBlock`/`AppIcon` |
| 关闭/勾选/方向符号 | ✕ ✓ ▲ ▼ ↑ ↓（符号字形，非彩色 Emoji） | `src/App.vue:153`、FunModal/FunContextMenu/分页等 | P1 一并替换为 SVG |
| 设置页分类图标 | ⚙️🎨🧩🔄 等 | `src/pages/SettingsView.vue`（14 处） | P1 settings 分类映射表 |
| 信息中心/统计/消息 | 各类状态 Emoji | `src/pages/MessageCenterView.vue`（21）、`src/pages/user/StatisticsView.vue`（40） | P1 |
| 帮助文档 | help.json 大量 | `src/locales/zh-CN/help.json`（23 处）等四语言 | P1 文案剥离为纯文本 |
| locale 文案内嵌 | 搜索占位、常见文案 | `src/locales/{en,ja,zh-CN,zh-TW}/{common,search}.json`（各 1-2 处） | P1 |
| 桌面宠物/伪装 | 宠物交互 Emoji | `src/components/pet/*.vue`、`src/utils/DisguiseManager.ts` 相关 UI | P2 图标替换清单，交互不动 |

**计数**：本次实测 `src/**/*.vue` 匹配 **739 个** Emoji/符号码点（含 ✕ ✓ ▲ ▼ ↑ ↓ 等符号字形与 HTML 实体；设计报告 §1.1 严格 UI Emoji 基线为模板 408 处 + locale 31 处，与本轮口径互补）。**门禁脚本（§12.3）应沿用"精确白名单 + 未知图标回退 placeholder SVG"策略**。

### 1.6 仍使用旧图片或不统一图标的界面位置

| 位置 | 问题 | 真实文件 | 处置建议 |
|---|---|---|---|
| 封面回退路径硬编码 | 6 处 `'./default-*.png'` 直接内联，绕过令牌/注册表 | `src/components/home/ResourceCard.vue:148-156`、`DetailPanel.vue:562/605/634`、`ComicViewer.vue:410/584/759/783` | Round 5 收敛到 `resolveCover` |
| 硬编码颜色绕过令牌 | `#f5f5f5/#333/#666/#dc2626/#fbbf24/#b45309/#111827/#3b82f6/#ef4444` 等 | `src/pages/HomeView.vue:457/549`、`SearchView.vue:646-652`、`FavoritesView.vue:330-332/408`、`CategoryCenterView.vue:340-385`、`RecentView.vue:328`、`SettingsView.vue:1691-1728`、`MessageCenterView.vue:548-556` 等 | Round 4 全部换令牌 |
| 右键菜单不统一 | 收藏中心自实现 `.favorites-context-menu` 与 fun-ui FunContextMenu 并存 | `src/pages/FavoritesView.vue:393-413` | Round 4 统一 |
| 空状态不统一 | 各页 `.search-state/.favorites-state/...` 私有实现 + Emoji | SearchView/FavoritesView/CategoryCenterView 等 | Round 4 统一 `AppStateBlock` |
| 引擎图标低分辨率 | 21 张 16×16 PNG，高 DPI 下模糊 | `public/icon/engine/*.png` | P3 可选 32px@2x |
| Logo/封面体积 | butter 1126KB、hide 2615KB、6 张封面 3.0-4.3MB | `public/*.png` | P1 重绘压缩 |
| 字体栈被覆盖 | reset.scss 西文硬编码覆盖 tokens.css 四语言栈 | `src/styles/base/reset.scss:14-17` | 实施必改 `var(--font-family-base)` |
| 图标语汇不统一 | 线性/实心/Emoji/位图混用，无统一网格 | 全站 | Round 2 统一 24 网格 SVG |

---

## 2. 四套候选视觉方向

> 说明：设计报告 §20 原列 5 套；本报告按要求收敛为 **4 套明显不同**的方向，均适配私人本地资源管理器。第 5 套「纸质书库/档案馆」未列入，如用户偏好档案/纸书气质可在决策时重新评估。**以下全部为候选方向，未锁定；每套只待 Style Gate 生成样张供选择。**

---

### 方向 A — 简洁现代（Clean Modern）

**定位**：干净、克制、信息密度优先的工具化界面，让资源本身成为主角；像成熟的效率类应用。

- **明暗主题**：亮色优先（白/浅 Slate 底），暗色为低对比深灰（非纯黑），两者同等打磨。
- **配色**：
  - 主色 `#2563EB`（蓝）· hover `#1D4ED8`；辅助 `#06B6D4`（青）
  - 中性：底 `#F8FAFC`、卡 `#FFFFFF`、文字 `#0F172A/#475569/#94A3B8`、边框 `#E2E8F0`
  - 成功 `#10B981` / 警告 `#F59E0B` / 错误 `#EF4444` / 信息 `#3B82F6`（各带 soft 底）
- **字体**：系统栈（zh-CN=Segoe UI→Microsoft YaHei；en=Segoe UI→Arial；ja=Yu Gothic UI），标题 600-700，正文 400-500；mono 用 Cascadia Mono。不打包字体文件。
- **图标设计规则**：**24 网格**，线性描边，**1.8px** 线宽，圆端（round cap/join），描边式为主，`currentColor`，关键图标可补一点实心（如星/心）。
- **组件视觉**：
  - 卡片：白底 + 1px 边框 + `--shadow-xs`，圆角 8-10px
  - 按钮：primary 实底主色 / secondary 白底 1px 边框 / ghost 无底描边
  - 输入框：1px 边框，focus 主色 2px 柔光圈
  - 导航：40px 项高，激活项左 3px 主色条 + 主色文字，hover 浅灰底
  - 弹窗：16px 圆角 + `--shadow-lg`，标题 18px/600，分隔线 1px
- **背景 / 默认封面 / 空状态**：背景纯色或极淡径向渐变；默认封面中性深灰底 + 分类线标；空状态细线插画单主体居中 + 一句文案。
- **动效**：克制——150-200ms 淡入 + hover 位移 ≤2px；仅 transform/opacity/color。
- **高 DPI / Windows 清晰度**：全部图标 SVG + `currentColor`，字号 rem，依赖 Segoe UI/YaHei 天然抗锯齿；不依赖任何位图装饰。
- **分类适配**：10 类以统一线标图标区分（同构异形），封面承载分类色彩；游戏/软件页等密集网格观感最整齐。
- **优点**：可读性最高、迁移成本最低（与现有 Slate 中性令牌高度一致）、制作成本最低、最稳。
- **缺点**：个性弱，收藏库"温度感"低；与大多数工具类应用同质。
- **实施成本**：低（约 60 个线标 SVG + 少量封面重绘）。
- **长期主题扩展**：换主色/强调色即出变体，暗色扩展天然；最适合后续主题包机制。

---

### 方向 B — 柔和治愈（Soft Heal）

**定位**：温暖、低饱和、大圆角的"归巢感"收藏库，久看不累，适合睡前逛库。

- **明暗主题**：亮色优先（奶油/米白底），暗色为暖灰棕（非蓝灰）。
- **配色**：
  - 主色 `#F59E6D`（杏橙）· hover `#E78A52`；辅助 `#8FBFA8`（鼠尾草绿）/ `#B8A6D9`（淡紫）
  - 中性：底 `#FDF9F3`、卡 `#FFFDF9`、文字 `#3D3833/#7A726A/#B0A79D`、边框 `#EDE6DC`
  - 成功 `#7FBE8F` / 警告 `#E6B85C` / 错误 `#E07A6A` / 信息 `#8FA8C8`（各带 soft 底）
- **字体**：系统栈同 A，标题 500-600（避免过粗的生硬感），正文 400；可选 Segoe UI Semilight。
- **图标设计规则**：**24 网格**，圆角线性 + 关键实心混合，**2px** 线宽圆端，整体更圆润（corner 大倒角）。
- **组件视觉**：
  - 卡片：白底 + 大圆角 14px + 柔和投影（低透明度、大扩散）
  - 按钮：主按钮杏橙实底圆角 pill；次按钮奶油底描边
  - 输入框：奶油底 + 圆角 10px，focus 柔和主色光圈
  - 导航：大圆角项、hover 奶油底，激活项主色 soft 底
  - 弹窗：毛玻璃（backdrop-filter blur）浅色 + 大圆角 + 柔和投影
- **背景 / 默认封面 / 空状态**：背景可为奶油渐变或低饱和水彩感；默认封面低饱和渐变 + 圆角插画风；空状态圆角扁平插画（可 AI）。
- **动效**：弹性 ease-out，轻微呼吸感，hover 位移 2-3px + 缩放 1.01。
- **高 DPI / Windows 清晰度**：同样依赖 SVG + 系统字体；毛玻璃注意 Windows 下 backdrop-filter 的硬件开销与降级（无支持时纯色）。
- **分类适配**：以"温暖插画风"装饰大图区分 10 类，适合漫画/小说/音频等"藏书感"品类；密集网格观感稍软。
- **优点**：个性温暖、收藏库归属感强、明暗都柔和耐看。
- **缺点**：信息密度低、对比度偏低，资源密集页（封面墙）视觉重量不足；深色下暖调对比需精细调。
- **实施成本**：中（多一套插画风装饰大图 + 毛玻璃性能调优）。
- **长期主题扩展**：以"奶油底 + 杏橙"为基底，换辅助色即可出季节/心情变体，主题包友好。

---

### 方向 C — 深色科技（Dark Tech）

**定位**：深色优先、霓虹强调的沉浸式技术界面，夜间长时浏览最舒适，呼应"资源引擎"的科技感。

- **明暗主题**：暗色优先（`#0B1220` 深蓝黑），亮色为可选项但非主打；深浅双主题都完整提供。
- **配色**：
  - 主色 `#22D3EE`（霓虹青）· hover `#06B6D4`；辅助 `#8B5CF6`（电紫）
  - 中性：底 `#0B1220`、卡 `#121A2B`、文字 `#E5EAF3/#8B96A8/#5B6678`、边框 `rgba(148,163,184,.14)`
  - 成功 `#34D399` / 警告 `#FBBF24` / 错误 `#F87171` / 信息 `#60A5FA`（各带 soft 底）
- **字体**：系统栈 + **mono 点缀**（Cascadia Mono 用于编号/标签/计数，如"24/48/64"页数、存储占用），正文 Segoe UI。
- **图标设计规则**：**24 网格**，细线性 **1.5px**，关键激活态带微光（`filter: drop-shadow` 低强度），`currentColor`。
- **组件视觉**：
  - 卡片：深色卡 + 1px 细边框（低透明度白）+ 低透明玻璃（backdrop-filter 8px）
  - 按钮：primary 霓虹青底深字 / 玻璃底描边
  - 输入框：深底 + 细边框，focus 主色光晕
  - 导航：激活项左 3px 霓虹条 + 文字主色，hover 玻璃底
  - 弹窗：深色玻璃 + 细边框 + 中阴影
- **背景 / 默认封面 / 空状态**：背景深色渐变 + 可选霓虹网格/星云装饰（低饱和，保证文字区留白）；默认封面深底 + 霓虹描边线标；空状态深色线框插画。
- **动效**：快速 120ms + 微光晕与位移；尊重 reduced-motion。
- **高 DPI / Windows 清晰度**：SVG 全矢量；发光用 CSS 而非位图光斑，避免高 DPI 模糊；暗色下注意文字对比 ≥4.5:1。
- **分类适配**：霓虹色相区分 10 类（青/紫/红/橙各司其职），游戏/番剧/电影资源最"对味"。
- **优点**：沉浸感强、夜间阅读舒适、科技氛围契合资源引擎定位、暗色资产天然高 DPI 友好。
- **缺点**：亮色主题先天弱；高饱和霓虹在深色下易疲劳；发光/玻璃有渲染性能成本；制作成本偏高。
- **实施成本**：中-高（双主题完整覆盖 + 发光/玻璃调优 + 深色装饰资产）。
- **长期主题扩展**：以"深蓝黑 + 霓虹"为骨架，主色可切青/紫/绿出子主题；主题包机制最自然。

---

### 方向 D — 二次元收藏库（Anime Library）

**定位**：明快活泼、分类用色分区的"收藏乐园"，与现有仓鼠娘宠物 IP 气质一致，辨识度最高。

- **明暗主题**：亮色为主（白底 + 彩色分区），暗色深底保持高饱和分区但不刺眼（压饱和 + 提亮度）。
- **配色**：**10 分类各配一主色**（色相区分）：
  - 游戏 `#F97316` / 软件 `#3B82F6` / 漫画 `#EC4899` / 电影 `#EF4444` / 番剧 `#8B5CF6` / 小说 `#14B8A6` / 音频 `#F59E0B` / 网站 `#22C55E` / 单图 `#06B6D4` / 其它 `#64748B`
  - 中性：底 `#FAFAF9`、卡 `#FFFFFF`、文字 `#1C1917/#57534E/#A8A29E`
  - 成功 `#22C55E` / 警告 `#F59E0B` / 错误 `#EF4444` / 信息 `#3B82F6`
- **字体**：系统栈，标题 700（活泼有力），正文 400。
- **图标设计规则**：**24 网格**，实心/描边混合（主要图标实心、辅助描边），圆润大倒角 2px，可带分类色。
- **组件视觉**：
  - 卡片：白卡 + 分类色渐变卡角/角标 + `--shadow-sm`，圆角 10-12px
  - 按钮：主按钮分类色实底 / 描边
  - 输入框：白底 1px 边框，focus 分类色光圈
  - 导航：激活项分类色 soft 底 + 圆角 pill
  - 弹窗：白底 + 彩色顶部条
- **背景 / 默认封面 / 空状态**：背景白底 + 淡彩渐变分区；默认封面每类一种彩色渐变 + 简笔线标；空状态活泼扁平插画（与宠物同画风）。
- **动效**：轻快弹跳 hover（位移 + 缩放 1.03，200ms ease-out-back）。
- **高 DPI / Windows 清晰度**：SVG 全矢量；彩色分区在暗色下用降饱和处理，保证文字对比。
- **分类适配**：分类辨识度最高，10 类一眼可辨；游戏/番剧/漫画资源视觉丰富度最足。
- **优点**：个性最强、分类辨识度最高、与宠物 IP 一致、年轻活泼。
- **缺点**：色彩繁复易喧宾夺主、深色下高饱和易刺眼、装饰资产制作量最大。
- **实施成本**：中-高（10 类各一套装饰大图/封面 + 配色体系 + 暗色压饱和调优）。
- **长期主题扩展**：以"分类色分区"为结构，换分区色板即可出主题包；与现有"每类一种图标"的数据结构天然契合。

---

## 3. 每套方向的六类 AI 样张提示词

> 使用说明（每套 6 条，供 Style Gate 阶段生成样张用）：
> - 每条提示词**只写文字、不调用图像生成、不创建图片**；由 Codex/用户在确认方向后执行生成。
> - **搜索功能图标**的样张仅用于确定"风格走向"，正式版功能图标将按 §19.3 用**代码原生 SVG 重绘**（本提示词结果不做生产资产）。
> - 六条共用约束见下方【公共约束】；每套提示词内嵌本套**风格锚点**，保证整套一致性。

【公共约束】（叠加于每条提示词，无需重复）：
1. 输出尺寸与宽高比：见每条指定；图标类按 1024×1024 方形出图，封面 768×1024 竖版，背景 1920×1080。
2. 色彩限制：只能使用本套风格锚点列出的颜色；禁止渐变彩虹、禁止超出调色板的撞色。
3. 禁止文字、禁止字母/数字、禁止水印、禁止任何 Emoji 图标。
4. 图标主体仅占画布中心约 60% 区域，四边留白 ≥15%（安全边距），便于缩放到 16/20/24/32px 仍可辨识（缩小后轮廓清晰、无细碎细节）。
5. 背景不得影响文字可读性：如用于界面背景，中心与主要区域保持低饱和、低对比，禁止高对比纹理铺满。
6. 不得模仿任何特定在世艺术家的风格（不出现"XX 风格/XX 画师"字样与标志性笔法）。
7. 明暗主题各出 1 版（除默认封面为深色底安全版）。

---

### 方向 A · 简洁现代（Clean Modern）— 样张提示词

> 风格锚点 A：扁平线性、克制的几何构成、主蓝 #2563EB 辅青 #06B6D4、中性 Slate 白底、1.8px 圆端线性描边、无渐变高光、无纹理、无阴影硬边。

1. **Logo（应用标）**：为「黄油块状的收藏书签/箱子」设计极简扁平 Logo：一个由直线与圆角矩形构成的抽象"盒子+书签"符号，单主色 #2563EB 填充，透明背景，1024×1024，主体居中留白 15%；无文字无水印无 Emoji；缩小到 32px 仍清晰。
2. **游戏分类图标（样张）**：扁平线性"游戏手柄"图标，1.8px 圆端描边，主色 #2563EB，透明背景，1024×1024，主体占 60% 留白；无文字无 Emoji；缩小到 16px 可辨。
3. **搜索功能图标（风格样张）**：扁平线性"放大镜"图标（圆 + 斜柄），1.8px 圆端描边，主色 #2563EB，透明背景，1024×1024，留白；无文字无 Emoji；缩小到 16px 可辨。
4. **空状态插图**：细线插画"空书架"：一个开口空盒子，几本竖起的书脊，单主色 #2563EB 加浅灰 #94A3B8，透明背景，1024×768，主体居中留白 20%；无文字无 Emoji；画面安静克制。
5. **默认资源封面**：深中性灰 #1F2937 底 + 居中细线分类线标（游戏手柄），主色 #2563EB 线标 + 极浅灰点缀，不透明背景，768×1024 竖版，中心留白；无文字无水印；适合放文字叠加而可读。
6. **桌面应用背景**：纯色 #F8FAFC 底 + 极淡蓝色径向渐变（右上微亮），左下角落一枚极浅的几何线标装饰，不透明背景，1920×1080，中心大面积纯色留白以保证文字可读；无文字无 Emoji。

---

### 方向 B · 柔和治愈（Soft Heal）— 样张提示词

> 风格锚点 B：奶油米白底 #FDF9F3、低饱和、大圆角、2px 圆端线条、柔和的扁平插画感、淡杏 #F59E6D 辅鼠尾草绿 #8FBFA8、无锐利边缘、无强对比阴影。

1. **Logo（应用标）**：一个圆润的"奶油罐 + 书签"组合图形，大倒角圆角矩形，杏橙 #F59E6D 与奶油白双色，透明背景，1024×1024，主体居中留白 15%；无文字无水印无 Emoji；32px 仍可辨。
2. **游戏分类图标（样张）**：圆润圆角"游戏手柄"，2px 圆端描边 + 局部实心，主杏橙 #F59E6D，透明背景，1024×1024，留白；无文字无 Emoji；16px 可辨。
3. **搜索功能图标（风格样张）**：圆润"放大镜"：圆 + 斜柄，2px 圆端，杏橙 #F59E6D，透明背景，1024×1024，留白；无文字无 Emoji；16px 可辨。
4. **空状态插图**：温柔扁平插画"靠窗的毛毯与书堆"：低饱和杏橙/鼠尾草绿/奶油白三色，透明背景，1024×768，主体居中留白 20%；无文字无 Emoji；氛围治愈安静。
5. **默认资源封面**：奶油米白 #FDF9F3 底 + 低饱和渐变晕染（杏橙/鼠尾草绿两色） + 居中圆角线标，不透明背景，768×1024 竖版，中心留白可叠文字；无文字无水印。
6. **桌面应用背景**：奶油米白 #FDF9F3 底 + 左下/右上两团极淡的杏橙与鼠尾草绿水彩晕染（低饱和、大面积留白），不透明背景，1920×1080，中央与顶部保持纯色以保证文字可读；无文字无 Emoji。

---

### 方向 C · 深色科技（Dark Tech）— 样张提示词

> 风格锚点 C：深蓝黑底 #0B1220、霓虹青 #22D3EE 与电紫 #8B5CF6、1.5px 细线性、局部微光（低强度发光）、细边框、科技网格点缀、低对比留白。

1. **Logo（应用标）**：一个"方块脉冲 + 收藏节点"符号：由细线构成的等角立方体，一条霓虹青光带穿过，深蓝黑透明背景，1024×1024，主体居中留白 15%；无文字无水印无 Emoji；32px 仍可辨（亮色版：同图形换深色线）。
2. **游戏分类图标（样张）**：细线性"游戏手柄"，1.5px 描边，霓虹青 #22D3EE + 局部电紫 #8B5CF6 点缀，深蓝黑透明背景，1024×1024，留白；无文字无 Emoji；16px 可辨。
3. **搜索功能图标（风格样张）**：细线性"放大镜"（圆 + 斜柄），1.5px，霓虹青 #22D3EE，深蓝黑透明背景，1024×1024，留白；无文字无 Emoji；16px 可辨。
4. **空状态插图**：深色科技风空状态：空的光学扫描窗 + 一排虚线占位卡片，霓虹青/电紫细线 + 深蓝黑底，透明背景，1024×768，主体居中留白 20%；无文字无 Emoji；克制不刺眼。
5. **默认资源封面**：深蓝黑 #0B1220 底 + 细霓虹线标（游戏手柄）+ 微光晕，不透明背景，768×1024 竖版，中心留白可叠文字；无文字无水印；深色底安全。
6. **桌面应用背景**：深蓝黑 #0B1220 底 + 极淡霓虹青渐变光晕（左上）+ 细网格线（透明度 <8%），不透明背景，1920×1080，中央与文字区保持低对比纯色；无文字无 Emoji。

---

### 方向 D · 二次元收藏库（Anime Library）— 样张提示词

> 风格锚点 D：明快活泼、白底亮色分区、大圆角、实心 + 描边混合、分类色（本样张以游戏分类橙 #F97316 为代表）、简笔扁平插画、轻快氛围。

1. **Logo（应用标）**：一个活泼的"收藏箱 + 星形扣"图形：大圆角盒子上盖贴一枚分类色星星（橙 #F97316），奶油白底，透明背景，1024×1024，主体居中留白 15%；无文字无水印无 Emoji；32px 仍可辨。
2. **游戏分类图标（样张）**：实心圆润"游戏手柄"，橙 #F97316，白描边或不描边，透明背景，1024×1024，留白；无文字无 Emoji；16px 可辨。
3. **搜索功能图标（风格样张）**：实心"放大镜"：圆 + 斜柄，橙 #F97316，透明背景，1024×1024，留白；无文字无 Emoji；16px 可辨。
4. **空状态插图**：活泼扁平插画"空空的收藏岛"：一只小仓鼠坐在空的分类箱旁（卡通简笔，非写实），橙/蓝/绿分区色，透明背景，1024×768，主体居中留白 20%；无文字无 Emoji；可爱不喧闹。
5. **默认资源封面**：分类色渐变底（橙 #F97316 → 淡橙 #FDBA74）+ 居中实心线标（游戏手柄），不透明背景，768×1024 竖版，中心留白可叠文字；无文字无水印。
6. **桌面应用背景**：白底 #FAFAF9 + 顶部与底部分类色柔光条（橙/青/紫低饱和），大面积留白，不透明背景，1920×1080，中央保持纯色以保证文字可读；无文字无 Emoji。

---

## 4. 资产生产清单（建议数量与规格）

> 均待 Style Gate 确认后执行；此时仅列清单。**功能图标优先代码原生 SVG；装饰/封面/背景适合 AI 位图；Logo 采用"SVG 母版 + 导出"而非 AI 直出终版**。

| 类别 | 建议数量 | 规格 | 形态 | 明暗 | 生成方式 |
|---|---|---|---|---|---|
| 应用 Logo | 1 套 | SVG 母版 + PNG 512@1x/1024@2x + ICO(16/32/48/256) | 矢量母版 | 深浅共用（透明底）或双版 | 人工/SVG 绘制为主，AI 仅出概念样张 |
| 分类装饰大图 ×10 | 10 | 512×512 PNG/WebP | 位图 | 深浅双版 | AI |
| 分类功能小图标 ×10 | 10 | 24 网格 SVG，`currentColor` | 代码 SVG | 共用 | **代码原生** |
| 功能图标（导航/工具/动作/状态） | 约 50-60 | 24 网格 SVG，1.5-2px 描边，`currentColor` | 代码 SVG | 共用 | **代码原生** |
| 引擎图标 | 21（可选） | 32×32@2x 重绘，**文件名不变** | 位图或 SVG | 共用 | 可选 |
| 默认封面 ×10 | 10 | WebP 512×512 ≤120KB（或竖版 768×1024） | 位图 | 深色底安全 或 深浅双版 | AI |
| 空状态插图 ×6 | 6 | 640×480 透明 或 代码 SVG | 位图 或 SVG | 深浅双版（位图）/共用（SVG） | 推荐 **代码 SVG 优先**（主题可着色）；AI 作候选 |
| 背景 ×2（明/暗） | 2 | WebP 1920×1080 ≤300KB | 位图 | 明/暗各 1 | AI |
| 主题包装饰背景（后续） | 按主题 | 同上 | 位图 | 每主题 | AI（Round 5） |
| 状态/提示插图（警告/错误/离线/加载） | 4-6 | SVG，`currentColor` | 代码 SVG | 共用 | **代码原生** |

**不应使用 AI 生成的内容**：
- 全部功能图标（语义与可缩放的 SVG，AI 位图放大/缩小会糊，且不可 `currentColor` 着色）；
- 含品牌文字的 Logo 正字版、任何含中文/英文文案的图（AI 文字易出错）；
- 字体（系统字体栈，不打包）；
- 名片、赞助图、伪装图等真实/隐私内容（保留现文件）；
- 涉及准确语义的危险操作图标（删除/覆盖），需文字确认，不得依赖 AI 图形表达。

**明暗共用 vs 分别制作**：功能 SVG 一律共用（`currentColor` 自动跟随）；分类装饰大图、背景、空状态插图（若 AI）做深浅双版；默认封面以"深色底安全"单版或双版按方向定（方向 A/C 深色底安全单版可行，方向 D 建议双版）。

---

## 5. Style Gate 决策表

评分：◎优 / ○良 / △中 / ×差。注：四项均为候选方向，评分用于引导用户选择，不代表既定结论。

| 维度 | A 简洁现代 | B 柔和治愈 | C 深色科技 | D 二次元收藏库 |
|---|---|---|---|---|
| 可读性（文字/长时浏览） | ◎ 最高 | ○ 良好 | ○ 夜间极佳 / 亮色弱 | △ 高饱和易分心 |
| 资源密集页面适配（封面墙/网格） | ◎ 最整齐 | ○ 略软 | ○ 沉浸但密度感重 | ○ 色彩丰富但易拥挤 |
| 图标辨识度（16px 缩放） | ◎ 线标清晰 | ○ 圆润可辨 | ○ 细线偏小需注意 | ◎ 实心最醒目 |
| 暗色主题 | ○ 完整但常规 | ○ 暖调需精调 | ◎ 主力、天然完整 | △ 需压饱和 |
| 高 DPI（Windows 200%） | ◎ SVG 全矢量 | ○ 毛玻璃注意降级 | ◎ 全矢量 + 发光用 CSS | ◎ 全矢量 |
| 自定义主题扩展 | ◎ 换主色即变体 | ○ 换辅色出变体 | ◎ 霓虹骨架最灵活 | ○ 换分区色板 |
| 资产制作成本 | ◎ 最低 | ○ 中 | △ 中-高 | △ 中-高 |
| 与当前界面迁移难度 | ◎ 最低（Slate 令牌近似） | ○ 中 | △ 高（全局重色） | △ 中-高（分区配色） |

**推荐方向（等待用户最终选择，本报告不代用户决定）**：
- **首推「方向 A · 简洁现代」**：与当前 Slate 中性令牌、现有图标注册表计划（24 网格线标）、四语言系统字体栈的迁移成本最低，可读性与高 DPI 表现最稳，实施风险最小，且换主色即可低成本出变体——对"私人本地资源管理器 + 四语言 + 高 DPI Windows"的约束组合最稳妥。
- **备选「方向 C · 深色科技」**：若用户以夜间沉浸浏览为主、且愿意承担较高的全局重色成本，C 与游戏/番剧/电影类资源的"资源引擎"气质最契合。
- **备选「方向 D · 二次元收藏库」**：若用户重视个性与宠物 IP 一致性，D 辨识度最高，但装饰资产量最大。
- **方向 B** 适合看重"收藏库归巢感"、希望弱化工具感的用户。

> **最终选择权在用户**。选定的方向由 Codex 依 §3 提示词先生成少量样张（每套 6 类，仅选定的一套或两套对比），展示后再行确认；未经确认不得进入批量制作与 Round 2。

---

## 6. 后续边界

1. **本轮未修改任何项目代码**：未改动 `src/`、`configs/`、`electron/`、`package.json`、SaveData、database 及现有 66 张图片；唯一产物是本报告文件本身。
2. **未生成正式资产**：未生成或写入任何正式 SVG、Logo、背景、封面、图标；§3 提示词仅文字，未调用图像生成、未创建图片。
3. **未进入 Round 2（批量图标替换与 Emoji 归零）**：`AppIcon.vue`、`iconRegistry.ts`、`assetRegistry.ts`、`emoji-ui-gate` 均未创建/运行；界面仍为现状。
4. **未进入 Round 4（页面视觉重构）**：共享组件（AppStateBlock/AppPageHeader/AppChip 等）与页面令牌化未实施。
5. **未进入 Round 5（视觉资产管线 + 主题包 + 高 DPI 收尾）**：封面/Logo 重绘、`resolveCover/resolveAsset`、主题包加载均未执行。
6. **下一步应由 Codex 审查本报告**，并依 §3 为选定（或候选的）方向生成**每套少量样张**（Logo / 一个游戏分类图标 / 一个搜索功能图标 / 一个空状态插图 / 一个默认封面 / 一个桌面应用背景），在真实 Windows Electron 窗口中展示明暗效果。
7. **必须等待用户选定风格**后才能开始批量资产生成与 Round 2 实施；Style Gate 未通过前，任何批量 SVG、Logo、背景、默认封面或插图均不得正式制作（设计报告 §11/§21 硬性约束）。

---

## 附录：本轮只读检查过的关键文件

- 视觉资产实测：`public/`（butter-icon.png/.ico、hide-icon.png、hat-soft.png、default-{game,image,video,novel,audio,web}.png、icon/engine/*.png ×21、imgs/*、imgs/pets/仓鼠娘.png）、`disguise/`、`disguise - 副本/`、`image/README/`（PIL 尺寸/模式 + 字节 + grep 引用核对）
- 令牌/字体：`src/styles/base/tokens.css`（全文）、`src/styles/base/variables.css`（旧令牌）、`src/styles/base/reset.scss`、`src/main.scss`、`src/styles/themes/{dark,legacy,custom}.css`（存在性）、`index.html`
- 图标现状：`src/App.vue`（logo/导航/viewConfig/nav-menu 模板）、`src/router/index.ts`、`src/configs/pages/`（GamePage.json 等 10 个 `icon`/`toolbarConfig`/`emptyStateConfig` 实测）、`src/components/home/ResourceCard.vue`、`src/components/DetailPanel.vue`、`src/components/ComicViewer.vue`、`src/components/ResourcesEditDialog.vue`、`src/components/ResourceMetadataForm.vue`
- Emoji 扫描：`src/**/*.vue`（739 码点）、`src/locales/**/*.json`（31 处）
- 硬编码色抽查：HomeView/SearchView/FavoritesView/CategoryCenterView/RecentView/SettingsView/MessageCenterView 等
- Round 状态：`src/components/common/` 空（无 AppIcon）、`src/utils/` 无 iconRegistry/assetRegistry、`src/styles/themes/` 已存在（Round 1 已实施）、git HEAD `4643cb0`
