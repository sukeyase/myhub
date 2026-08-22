# 第 21 阶段 Round 2A 实施报告（代码原生 SVG 图标体系 + 应用外壳/主导航接入）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 2A | **日期**: 2026-08-10
- **基线**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **依据设计**: `21-design-report.md`（v3）、`21-style-gate-preparation.md`、`21-round3-report.md`
- **安全声明**: 全程未 commit / push / publish / PR；未 reset / checkout / clean；未读取或迁移真实 SaveData；未安装依赖；未修改 package.json / package-lock.json；未生成 AI 图片。

---

## 一、实际修改与新增文件

### 新增文件

| 文件 | 说明 |
|---|---|
| `src/assets/icons/icon-data.json` | 46 个图标定义（aria / mode / nodes）——单一事实来源 |
| `src/assets/icons/*.svg`（46 个） | 由 icon-data.json 生成的代码原生 SVG（24×24 viewBox / currentColor / 1.8 描边 / round cap+join） |
| `src/utils/iconRegistry.ts` | 受信图标注册表 + 解析（IconKey / ICON_REGISTRY / resolveIconKey / isIconKey / getIconDefinition / resolveIconSize / legacy 映射 / 渲染开关） |
| `src/components/common/AppIcon.vue` | 正式 UI 唯一功能图标渲染入口（render 函数构建 VNode，无 v-html） |
| `src/tests/icon-registry.spec.ts` | 22 tests |
| `src/tests/app-icon.spec.ts` | 12 tests |
| `src/tests/nav-icon-integration.spec.ts` | 8 tests |
| `src/tests/round2a-emoji-gate.spec.ts` | 3 tests（Round 2A 局部门禁） |

### 修改文件

| 文件 | 变更 |
|---|---|
| `src/App.vue` | 侧边栏/子菜单/footer/批量导入/关闭按钮/展开箭头全部改用 `<AppIcon>`；viewConfig 图标改为规范键；navGroups / footerNavItems 图标先经 `resolveIconKey`；移除模板内 Emoji 直接输出 |
| `configs/pages/{GamePage,ImagePage,animePage,audioPage,novelPage,otherPage,singleImagePage,softwarePage,videoPage,websitePage}.json` | 10 个内置配置顶层 `icon` 字段：Emoji → `icon:<key>` 规范键（其余字段未动，toolbar/emptyState 图标保留给 Round 2B） |

未修改：任何 Electron 主进程 / preload / IPC / 数据库仓库 / SaveManager / GenericResourceView 数据层 / Round 3 批量导入协调器逻辑。

---

## 二、图标键数量与 SVG 文件数量

- **图标键（IconKey）数量：46**
  - 应用与导航（14）：`placeholder, home, search, favorites, category-center, recent, resource-view, database, messages, help, changelog, user, settings, import`
  - 10 资源分类：`game, software, manga, single-image, video, anime, novel, website, audio, other`
  - 基础操作（22）：`folder, folder-open, plus, minus, edit, trash, eye, close, check, chevron-up, chevron-down, chevron-left, chevron-right, refresh, warning, check-circle, x-circle, spinner, play, stop, star-filled, star-outline`
- **SVG 文件数量：46**（与注册表键一一对应；`icon-registry.spec.ts` 断言目录内无多余 SVG）

---

## 三、接入的真实 UI 位置

| 位置 | 实现 |
|---|---|
| 侧边栏一级导航（navGroups） | `<AppIcon :name="item.icon">`，图标在 navGroups 计算属性中已先经 `resolveIconKey` |
| 侧边栏资源分类子菜单（10 类 + 自定义分类） | `<AppIcon :name="child.icon">`，`resolveIconKey(p.icon)` / `resolveIconKey(c.icon)` |
| footer 用户/设置 | `<AppIcon :name="item.icon">`，footerNavItems 图标先经 `resolveIconKey` |
| 全局批量导入一级入口 | `<AppIcon name="import">`（navGroups batch-import 项 `icon: 'import'`） |
| 批量导入目标页选择列表 | `<AppIcon :name="page.icon">`（模板渲染路径；有效页面数据下渲染为规范键，见第五节发现） |
| 侧边栏展开/收起箭头 | `<AppIcon name="chevron-right">`（替换 `&#x25B6;`） |
| 插件视图关闭按钮 | `<AppIcon name="close">`（替换 `✕`） |
| 批量导入对话框关闭按钮 | `<AppIcon name="close">`（替换 CSS `batch-import__x-icon`） |

行为约束全部满足：不直接输出 `item.icon`；不使用 `<span>{{ emoji }}</span>`；现有导航/路由/展开/滚动/批量导入协调器行为不变；sponsor/workshop/scraper 保持“导航隐藏但路由保留”；不删除旧路由；不改写用户 SaveData 或用户自定义分类数据。

---

## 四、legacy 映射范围

`iconRegistry.ts` 覆盖（均以码点书写，源码零字面 Emoji）：
- **Emoji → 键**：主页/搜索/收藏/分类/文件夹/库/游戏/软件/图片/视频/番剧/小说/网站/音频/其它/设置/用户/信息/帮助/更新记录/添加/编辑/删除/查看/播放/停止/加载/刷新/成功/失败/警告/关闭/勾选/方向箭头 等 61 个码点组合（含变体选择符输入，归一化剥离 U+FE0F/U+FE0E）。
- **资源类型 / 页面 ID 别名**：`games→game`、`soft→software`、`image/images→manga`、`singleImage/singleimage→single-image`、`movie→video`、`animation→anime`、`web→website`、`anime-series`、`videos/novels/websites` 等。
- **中文标签别名**：`主页/搜索/收藏/分类/文件夹/最近/资源视图/数据库/本地存档/信息中心/帮助/更新记录/用户/设置/批量导入/游戏/软件/漫画/单图/视频/电影/番剧/动画/小说/网站/音频/其它/添加/编辑/删除/查看/关闭/勾选/刷新/警告/成功/失败/播放/停止/方向` 等。
- **输入兼容**：`icon:<key>` 前缀、规范键、legacy Emoji、null/undefined/空串、未知普通字符串、未知 Emoji、Unicode 组合形式（NFC 归一化）。

---

## 五、未知图标回退行为

- 未知普通字符串 / 未知 Emoji / 空值 / 对象 / 数组 → 一律返回 `placeholder` 键，**绝不把原字符串渲染到界面**。
- `placeholder` 是真实 SVG（虚线圆 + 中心点），全部由注册表解析输出。
- 渲染开关：`setIconRenderingEnabled(false)` 时 AppIcon 一律渲染 `placeholder`（非 Emoji 安全回退），默认开启；开关不影响注册表本身。
- 内置 `configs/pages/*.json` 顶层 icon 改为规范键后，解析结果为精确分类键；用户已有配置中的 Emoji 仍可经 legacy 映射正常解析，运行时绝不覆盖用户配置文件。

---

## 六、可访问性实现

- AppIcon 默认 `aria-hidden="true"`（无 label 时，符合设计报告 §22）。
- 装饰图标 `decorative` → `aria-hidden="true"`，无 role。
- 提供 `label` → `role="img"` + `aria-label`（交互语义图标）。
- 危险操作图标不依赖纯颜色：本轮接入的关闭按钮保留 `aria-label`；删除类图标的文字确认语义由 Round 4 组件/现有确认框承载（本轮未接入危险操作图标）。
- SVG 全部 `currentColor`，随主题着色；不内嵌文字。

---

## 七、测试文件逐个统计

| 文件 | tests | 内容 |
|---|---|---|
| `src/tests/icon-registry.spec.ts` | 22 | 注册键定义/文件存在/viewBox/currentColor/无危险内容/无 Emoji；legacy 映射；别名；icon: 前缀；未知回退；不输出原始值；对象/数组不污染；注册表冻结；isIconKey/getIconDefinition/resolveIconSize/渲染开关；静态一致 |
| `src/tests/app-icon.spec.ts` | 12 | 已知/未知键渲染；decorative aria-hidden；label 可访问名；合法/非法 size；class/style 透传；不渲染原始 Emoji 文本；源不使用 v-html/innerHTML；渲染开关回退 |
| `src/tests/nav-icon-integration.spec.ts` | 8 | 挂载真实 App.vue（mock electronAPI + 真实 configs/pages）：主导航/10 分类规范键/footer/批量导入入口/sponsor·workshop·scraper 不进入导航/路由跳转/展开折叠/目标选择界面/自定义分类 placeholder |
| `src/tests/round2a-emoji-gate.spec.ts` | 3 | App.vue 接入模板无 Emoji 直接输出；新增生产文件（AppIcon/iconRegistry/icon-data.json/SVG）无字面 Emoji |

**要求组定向测试（Round 2A）**：4 files, **45 passed, 0 failed**。

---

## 八、定向与全量测试真实结果

- Round 3 导航/批量导入回归：`round3-navigation` + `batch-import-dialog` + `appearance-startup` + `category-sidebar-overlay` + `tokens` 合计 **180 passed / 0 failed**。
- appearance/theme 相关：`appearance-startup`、`tokens` 等通过（含在 180 内）；preload/IPC 测试全量通过（纯前端图标修改未触及主进程）。
- **全量测试：186 files, 3966 passed, 5 skipped, 0 failed**（较 Round 3 基线 182 files / 3921 passed 净增 4 个测试文件、45 个断言，全部通过）。

---

## 九、Build / TypeScript / git diff --check

| 项 | 结果 |
|---|---|
| build（`vite build`） | ✓ 通过（约 4.6s） |
| tsc 总诊断数 | **35**（全部为历史既有错误，设计报告/Round 3 已记载的 35 项） |
| 本轮新增诊断数 | **0**（新增文件无任何 tsc 报错） |
| git diff --check | 通过（无空白错误；CRLF 提示为仓库既有换行行为，非错误） |

---

## 十、安全基线验证

| 项 | 开始 | 结束 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| origin.pushurl | DISABLED | DISABLED ✓ |
| push.default | nothing | nothing ✓ |
| SaveData/database.db 大小 | 200704 | 200704 ✓ |
| 修改时间 | 2026-07-27 17:25:41.177838000 +0800 | 2026-07-27 17:25:41.177838000 +0800 ✓ |
| SHA-256 | `7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa` | 同 ✓ |

数据库未打开、未迁移；测试仅用内存 store / 真实 configs 读取（只读）/ 临时 mocks。

---

## 十一、重要发现（既有问题，本轮未修改）

**Round 3 侧边栏/首页批量导入入口的资源类型接线缺口**：`App.vue openSidebarBatchImport`（及 home 入口）把 `this.pages.find(...)?.resourceTypes || []` 传给 `openFromGlobal`，而 `PageConfigManager.getPages()` 返回的 `PageConfig` 不含 `resourceTypes` 字段（仅派生出 `type`）。因此 coordinator 的过滤 `rt && vpr(...)` 恒为空，真实应用中全局入口的“目标页选择列表”为空白。属 Round 3 既有接线问题，**不在 Round 2A 范围，未改写其逻辑**；`nav-icon-integration.spec.ts` 已分别验证：真实点击行为（overlay 出现 + 关闭按钮 AppIcon）与目标页列表图标渲染链（给定 coordinator 契约输入时渲染为规范键）。建议 Codex 在后续轮次评估是否在数据层补齐该字段或由 coordinator 按 pageId 推导。

---

## 十二、真实视觉截图验收声明

**本轮未进行任何真实视觉截图验收。** DeepSeek 无法在真实 Windows Electron 窗口截图；`nav-icon-integration.spec.ts` 等测试仅验证 DOM/属性/解析行为，**不得视为视觉验收**。图标形状、深浅主题对比、高 DPI 清晰度、narrow 模式对齐等视觉项全部标记**未验证**，需 Codex 在真实窗口人工核对（§13 清单）。

---

## 十三、后续轮次边界（本轮未实施）

- **Round 2B 未实施**：全站 Vue 模板 / 工具栏 / 详情操作 / 设置页 / 播放器 / 状态视图的 Emoji 替换；locale 可见 Emoji 清理；内置 configs/resources 图标字段清理（`configs/pages/*.json` 的 `emptyStateConfig.icon` / `toolbarConfig.items[].icon` 仍为 Emoji，本轮保留）。
- **Round 2C 未实施**：`scripts/check-ui-emoji.js` 全项目门禁与 allowlist；剩余 Emoji 清零；四语言与 Electron 菜单/通知检查（本轮仅做 Round 2A 局部门禁 `round2a-emoji-gate.spec.ts`）。
- **Round 4 未实施**：AppStateBlock / AppPageHeader / AppChip 等共享组件；首页/搜索/收藏/分类/资源页/设置页视觉重构。
- **Round 5 未实施**：A/B/D 正式背景、Logo、默认封面、空状态与 D 人物资产；assetRegistry / resolveCover；高 DPI 与主题包收尾（D 的马剃天爱星背景/封面/空状态留到 Round 5）。

---

**状态**：Round 2A 完成，等待 Codex 实际验收。不继续 Round 2B。
