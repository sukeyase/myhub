# 第 21 阶段 Round 5B 实施报告 — 页面级主题接线 + App mark + 视觉验收（整改版）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 5B（整改轮） | **日期**: 2026-08-12
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **安全声明**: 本轮未 commit / push / publish / PR；未 reset / checkout / restore / stash / clean；未安装/升级/删除依赖；未修改 package.json / package-lock.json；未访问/打开/迁移/修改真实 SaveData；未处理 macOS；未进入第 22 / 第 23 阶段。未重新生成/覆盖 A/B/D 主题资产。未创建第二套主题运行时。
- **本轮整改四项**: ① 截图脚本失败关闭 + 路径/配置白名单 + 安全测试；② 清除 Round 5B 测试 readonly 警告；③ 补充真实组件行为覆盖；④ 修正本报告（数量/状态如实）。详见 §8b。
- **最后整改（Round 5B 收口）**: 拒绝 `R5B_SHOTS=[]`（0 张截图不允许成功）；主脚本第二层防御（空 configs 立即失败）+ 成功条件必须 `results.length===configs.length && results.length>0`；新增 2 项安全测试（详见 §8c）。
- **真实视觉缺陷整改（本轮）**: 修复 `AdaptiveThemeIcon` 图标膨胀为 300×300（Codex 实测 chevron-right / import 巨型方块）。根因：外层容器未固定逻辑尺寸，`<img width/height:100%>` 回落到 SVG 固有 300×300。修复：外层容器经安全内联 style 固定为 `logicalSize×logicalSize`（width/height/min-width/min-height/flex-basis），全局作用于 A/B/D 三主题（详见 §8d）。

---

## 1. 只读审计结论

### 1.1 已有能力（Round 5A 完成，直接复用）

| 能力 | 位置 |
|---|---|
| AppStateBlock 支持 `illustrationSemantic`（白名单）+ `themeId` 显式模式 + 动态租约 | `src/components/common/AppStateBlock.vue` |
| `resolveThemeEmptyState` 纯解析器 + 3×8 冻结映射 | `src/utils/themeRuntime.ts` + `themeAssetIndex.ts` |
| `EMPTY_STATE_KEYS` 白名单 + `isEmptyStateSemanticKey` | `themeAssetIndex.ts` |
| BaseView 空库→library、搜索无结果→search（B6） | `src/components/BaseView.vue` |
| `resolveThemeAppMark` / `themeAssetToUrl` / `useThemeAppMark` | `themeRuntime.ts` + `useThemeAssets.ts` |
| 主题背景 `--theme-background-image` + D 角色 `--theme-character-image` | `useAppearance.ts` + `abd.css` |
| `resolveCover` / `resolveThemeCover` 封面解析 | `themeRuntime.ts` |
| fun-carousel fallback-image 机制 | `FunCarousel.vue` |
| sponsor/workshop/scraper 导航隐藏 | `App.vue` `hiddenNavViewIds` |

### 1.2 真实缺口（本轮接线）

| 缺口 | 接线 |
|---|---|
| 8 个页面未传 `illustrationSemantic` | 本轮补语义键 |
| BaseView 仅支持 library/search，缺 folder/filter | 本轮加 `emptyStateKind` prop |
| 文件夹窗口空状态未表达 folder 语义 | GenericResourceView 计算 `emptyStateKind` |
| App.vue 产品标识（sidebar-logo）未用主题 App mark | 本轮接线 + 回退链 |
| SponsorView 硬编码 `./default-game.png` ×2 | 本轮迁移 `resolveCover` |
| 装饰资产（背景/角色）已接线（Round 5A），AdaptiveWorkspaceShell 无装饰资产 | 本轮仅核查，不铺图 |

### 1.3 实际修改文件（18 改 + 8 增）

**整改轮（Round 5B 整改）新增/重写：**
- `scripts/round5b-screenshot-validation.cjs` — **新增** 纯 Node 校验模块（无 Electron 副作用）：R5B_SHOTS / R5B_TEMP_DIR / R5B_OUT_DIR / R5B_DIST_INDEX 全部白名单校验 + 写入路径防目录穿越。
- `scripts/round5b-screenshot-main.js` — **重写为失败关闭安全版**：环境变量/配置校验 → `userData` 隔离并校验 `getPath` → `chdir` 隔离并校验 `cwd` → 全部通过后才注册 `app.whenReady()`（唯一窗口创建入口）；任一失败 `app.exit(1)`；截图失败最终非 0；成功/失败路径都关闭全部窗口。
- `scripts/round5b-screenshot-preload.js` — 保持纯 mock（不改写；数据库/文件/导入/删除/分类/资源写操作全部返回受控空值，绝不落盘）。
- `src/tests/round5b-screenshot-safety.spec.ts` — **新增** 截图安全测试（31 项）。
- `src/tests/round5b-component-behavior.spec.ts` — **新增** 真实组件行为测试（13 项）。
- `src/tests/round5b-page-semantics.spec.ts` — **修改**：删除对只读 `state.facets` 的直接赋值（消除 readonly 警告），只经公开 `applyConditions` 构造状态。

**真实视觉缺陷整改（本轮）：**
- `src/components/theme-icons/AdaptiveThemeIcon.vue` — **修改**：外层容器新增安全内联 style `containerStyle`（width/height/min-width/min-height/flex-basis = logicalSize px），根因修复 300×300 图标膨胀（详见 §8d）。
- `src/tests/ui-framework/theme-icon-scaling.spec.ts` — **修改**：新增 6 项真实 DOM 布局测试（合计 26 it）。
- `src/tests/ui-framework/app-shell-integration.spec.ts` — **修改**：新增 2 项主页展开箭头 / 批量导入图标真实挂载测试（合计 7 it）。

**修改（8 个已跟踪，Round 5B 原接线）：**
- `src/App.vue` — App mark 接线 + 回退链 + 主题切换重置失败标志
- `src/components/BaseView.vue` — `emptyStateKind` prop + folder/filter 语义 + 插画扩展
- `src/components/GenericResourceView.vue` — `emptyStateKind` computed + 绑定
- `src/pages/DatabaseView.vue` — error/library 语义
- `src/pages/HomeView.vue` — library 语义
- `src/pages/RecentView.vue` — library 语义
- `src/pages/SearchView.vue` — `emptySemantic` computed + 绑定
- `src/pages/SponsorView.vue` — 游戏封面 fallback 迁移 resolveCover

**修改（4 个在 git 中为 untracked，仓库历史状态，文件内容已改）：**
- `src/pages/CategoryCenterView.vue` — folder 语义
- `src/pages/CategoryResourceView.vue` — folder 语义
- `src/pages/FavoritesView.vue` — favorites/filter 语义
- `src/tests/ui-framework/app-shell-integration.spec.ts` — 适配 theme 更新多行块

**新增（Round 5B 原）：**
- `src/tests/round5b-page-semantics.spec.ts`
- `src/tests/round5b-app-mark.spec.ts`
- `src/tests/round5b-visual-contract.spec.ts`

### 1.4 明确不修改的文件

- `src/pages/ResourceView.vue`（资源概览统计页，仅 loading AppStateBlock，无 empty 接线点）
- `src/pages/SponsorView.vue` 的赞助二维码 / 游戏封面图片 / 路由
- `src/pages/FolderWindowPage.vue`（文件夹窗口由 GenericResourceView 的 `emptyStateKind` 表达 folder，不改此页）
- `public/themes/**`（资产冻结，未触碰）
- `configs/resources/**`（封面键来源，未改）
- `src/components/AdaptiveWorkspaceShell.vue`（无装饰资产，仅核查）
- 不修改 / 不重建资源模型、Repository、IPC、文件夹数据模型、树形导航

### 1.5 每项缺口对应测试

| 缺口 | 测试 |
|---|---|
| 8 页面语义 | round5b-page-semantics「1-3」源码契约 + SearchView「4-7」行为 |
| BaseView folder/filter | round5b-page-semantics「8-12」 |
| 错误不被覆盖 | round5b-page-semantics「13-14」 |
| App mark 接线 | round5b-app-mark「1-11」 |
| SponsorView 收口 | round5b-visual-contract「10-11」 |
| 装饰资产边界 | round5b-visual-contract「1-7」 |
| 页面真实挂载行为语义（Favorites/Category/Database/Recent/Home） | round5b-component-behavior「1-6」 |
| GenericResourceView emptyStateKind 映射 | round5b-component-behavior「7」 |
| 截图脚本失败关闭 / 路径白名单 | round5b-screenshot-safety（31 it） |
| readonly 警告清除 | round5b-page-semantics 整改（定向输出无警告） |

---

## 2. 8 个页面空状态语义映射表

| 页面 | 状态条件 | illustrationSemantic | 说明 |
|---|---|---|---|
| HomeView | 最近浏览为空 | `library` | 推荐区有独立 loading，不误标空库 |
| SearchView | 关键词非空且无结果 | `search` | `emptySemantic` computed |
| SearchView | 无关键词 + availability/tags 等条件 | `filter` | 仅筛选导致无结果 |
| SearchView | 完全无条件（整库为空） | `search` | 任务允许 search\|filter，取 search |
| FavoritesView | 无任何收藏 | `favorites` | |
| FavoritesView | 筛选无结果 | `filter` | 保留清除筛选按钮 |
| CategoryCenterView | 自定义分类为空 | `folder` | 保留创建按钮 |
| CategoryResourceView | 分类资源为空 | `folder` | |
| DatabaseView | 本地存档表为空 | `library` | |
| DatabaseView | 错误状态 | `error` | 保留真实错误文本 + role=alert |
| RecentView | 最近记录为空 | `library` | |
| ResourceView | 无 empty 接线点 | — | 仅 loading AppStateBlock（审计说明） |

**约束遵守**：只传 `EmptyStateSemanticKey` 白名单键；不传任意 URL；不拼接资产路径；文案/错误码/按钮/role/动作保留；插画 `aria-hidden`；解析 null 由 AppStateBlock 回退 AppIcon；页面只传语义键，不自行 acquire 主题租约；不把 resolvedPath 写入模型/数据库。

---

## 3. 动态资源页 library/folder/search/filter 判定表

| 上下文 | 判定 | 语义 |
|---|---|---|
| 文件夹窗口（folderWindowScope）+ 无子资源 | `isFolderWindow && total===0` | `folder` |
| 普通分类页整体为空 | `total===0` | `library` |
| 有数据 + 文字搜索无结果 | `filteredItems===0 && searchQuery 非空` | `search` |
| 有数据 + 仅筛选器无结果 | `filteredItems===0 && searchQuery 空` | `filter` |
| 有可见内容 / 有子文件夹 | `hasFolders \|\| visible>0` | 不显示空状态 |

- 实现：GenericResourceView 的 `emptyStateKind` computed 传 BaseView 新 prop。
- 存储盘缺失 / 路径失效 / 权限错误：走既有 toast/内联错误提示（GenericResourceView 既有链），**不被**归类为空状态；不重构文件夹模型/Repository/IPC/树导航。

---

## 4. App mark 接线与回退链

- **解析链**（复用现有）：`themePackForAppearance(this.theme)` → `resolveThemeAppMark(themeId)`（冻结索引 `APP_MARK_BY_PACK` + `hasThemeAsset` + `isSafeThemeAssetPath`）→ `themeAssetToUrl`（唯一 DOM URL 转换边界）。
- **实时更新**：`theme` 由 `appearance-changed` 事件驱动；主题切换时先重置 `themeAppMarkFailed` 再更新。
- **回退链**：解析 null → `./butter-icon.png`；`<img>` 加载失败（`@error`）→ `themeAppMarkFailed=true` → 回退 `./butter-icon.png`；点击态 `./hide-icon.png` 不变。
- 应用名称 / 副标题 / 版本不因 App mark 失败隐藏；不修改 Window icon / 安装包 icon / Electron 可执行图标；不重新生成 app-mark 资产 / manifest；不恢复 sponsor/workshop/scraper 导航。
- **禁止**：直接拼 `themes/${theme}/...`、接受用户 URL/远程/绝对/data/file URL。

---

## 5. SponsorView 收口

- 真实缺口确认：2 处 `fallback-image="./default-game.png"`（游戏封面降级）。
- 迁移：`useThemePack` + `resolveThemeCover('game', { themeId })` + `themeAssetToUrl`；解析失败兜底 `./default-game.png`。
- 赞助二维码（`./imgs/wechat-sponsor.png` / `./imgs/alipay-sponsor.jpg`）与游戏封面（`./imgs/games-sponsor/*.jpg`）**保留**；不删除 public/imgs；不改路由；不恢复导航；不做页面视觉重构。
- 证据：round5b-visual-contract「10-11」断言二维码/封面保留、fallback 已迁移、无新增路由、home/help 无 sponsor 入口。

---

## 6. 装饰资产接线范围

- 只接入已存在且登记在 manifest/冻结索引的背景与 D 角色面板（Round 5A 已接线，本轮未重复）。
- 背景层：`#app::before`（z-index:-2，`pointer-events:none`）→ `--theme-background-image`。
- D 角色：`[data-theme="d"] #app::after`（z-index:-1，`pointer-events:none`）。
- `AdaptiveWorkspaceShell` 无装饰资产（仅布局外壳），审计确认不铺图。
- 窄窗（≤800px）与 `prefers-reduced-motion` 隐藏 D 角色；backdrop-filter 有 `@supports not color-mix` 纯色回退。
- 装饰层不进键盘焦点（CSS 装饰层无 tabindex）。
- 不把装饰硬接到资源模型/资源包/媒体组；未新增位图；未覆盖 public/themes。

---

## 7. 用户背景与主题背景优先级

- 用户背景 → `App.vue pageContentStyle` 注入 `--bg-image-url`（page-content 层，高于 `#app::before` 主题层）→ 优先显示。
- 清除用户背景 → `backgroundImageUrl=''` → 不设 `--bg-image-url` → 恢复主题背景。
- 主题背景不可用 → `--theme-background-image` 移除 → 回退 `--bg-page` 安全色。
- 测试：round5b-visual-contract「5-6」。

---

## 8. 新增测试逐项覆盖（整改后实测数量）

### `round5b-page-semantics.spec.ts`（14 it）
8 页面语义源码契约；白名单键校验；SearchView 关键词→search / 条件→filter / 无条件→search；BaseView folder/filter/library/search；主题切换；有可见内容不显示空态；错误状态保留错误文本与 role。
（整改后：删除对只读 `state.facets` 的直接赋值，只经公开 `applyConditions` 构造状态，定向输出无 readonly 警告。）

### `round5b-app-mark.spec.ts`（11 it）
A/B/D App mark 命中冻结索引；非法/未知主题回退 a；themeAssetToUrl 拒绝绝对路径/协议/data/file/穿越；App mark 无网络访问；useThemeAppMark A→B→D 切换；租约释放无泄漏；App.vue 回退链源码契约；应用名称保留；禁止 themes/${theme} 拼接；App.vue 顶层不 acquire；导航隐藏。

### `round5b-visual-contract.spec.ts`（15 it）
装饰层 pointer-events:none + 负 z-index；窄窗/reduced-motion 隐藏角色；毛玻璃纯色回退；用户背景优先/清除恢复；导航隐藏 + 批量导入入口；SponsorView 收口；插画互斥回归 + 非法语义拒绝；无 Emoji 功能图标；不写模型/数据库/SaveManager；package.json 未动。

### `round5b-screenshot-safety.spec.ts`（33 it，整改一新增）
截图失败关闭安全测试：缺少环境变量；非法 JSON；**空数组 `[]` 必须拒绝并返回稳定错误文本 `R5B_SHOTS 至少需要一个截图配置`（直接测试校验函数）**；tempRoot 指向项目目录 / SaveData / 非系统临时目录 / 用户主目录 / 文件系统根目录；chdir 失败必须终止；userData 校验失败必须终止；cwd 校验失败必须终止；outDir 白名单；distIndex 约束；文件名目录穿越 / 绝对路径 / URL·data·file·javascript / 非 PNG 后缀；非法 theme / locale / 宽高 / zoom / route / 面板状态；resolveShotOutPath 防穿越；主脚本第二层防御（空 configs → EMPTY_SHOTS 立即失败）；成功条件 = 无失败 且 结果数量等于配置数量 且 至少一张 PNG；合法配置可进入执行阶段；preload 纯 mock、无 fs/better-sqlite3/ipcRenderer；测试自身不访问真实 SaveData。

### `round5b-component-behavior.spec.ts`（13 it，整改三新增）
真实组件行为覆盖：FavoritesView 无收藏→favorites / 筛选无结果→filter；CategoryCenterView 无分类→folder；CategoryResourceView 空分类→folder；DatabaseView 空库→library / 错误→error 并保留真实错误文本；RecentView 无最近→library；HomeView 最近浏览为空→library；GenericResourceView 普通页空库→library / 文件夹窗口空→folder / 文字搜索无结果→search / 仅筛选（收藏筛选）→filter / 有可见资源或子文件夹→不显示空状态。

**原有 3 份 Round 5B 测试合计 40 it（11+14+15）；新增 2 份 + 收口补 2 it 后合计 86 it / 5 files（11+14+15+33+13）。**

---

## 8b. 整改说明（本轮四项整改）

### 整改一：截图脚本失败关闭 + 路径/配置白名单
- **校验模块** `scripts/round5b-screenshot-validation.cjs`（纯 Node，无 Electron 副作用，可被 Vitest 直接测试）：
  - `resolveTempRoot`：必须解析为系统临时目录（`os.tmpdir()`）下的独立子目录；明确拒绝项目根目录 / 项目内任意目录 / 项目 `SaveData` / 用户真实 SaveData / 用户主目录 / 文件系统根目录（主目录与根目录仅拒绝“等于”，因系统临时目录本就在其下）。
  - `resolveOutDir`：`path.resolve` 规范化后必须与白名单输出目录 `deepseek-tasks/results/round5b-screenshots` 完全一致，不允许任意输出目录。
  - `resolveDistIndex`：必须是绝对路径、指向项目构建产物 `dist/index.html`、必须是已存在的普通文件。
  - `parseShots` / `validateShots`：必须是 JSON 数组；逐项校验 file（安全 ASCII + .png，拒绝 `/ \ .. : URL 绝对路径`）、theme(a|b|d)、locale(zh-CN|zh-TW|en|ja)、width/height（有限整数且合理范围）、zoom(100|125|150|200)、route（仅安全 hash 路由）、面板状态（预定义值）。
  - `resolveShotOutPath`：`path.resolve(outDir, cfg.file)` 后再确认父目录与规范化输出目录完全一致，防目录穿越。
- **主脚本** `scripts/round5b-screenshot-main.js` 重写为失败关闭：
  - 所有校验在创建任何 `BrowserWindow` 之前完成；任一失败 → 结构化错误 + `app.exit(1)` 立即终止。
  - `app.setPath('userData', 临时根/userData)` → 读 `app.getPath('userData')` 确认一致；不一致立即终止。
  - `process.chdir(临时根)` → 读 `process.cwd()` 确认一致；不一致立即终止。
  - 全部校验与隔离通过后才注册 `app.whenReady()`（唯一窗口创建入口，内部调用 `shoot`）。
  - 写入 PNG 前再经 `resolveShotOutPath` 确认父目录；任一截图失败最终退出码非 0；成功/失败路径都关闭全部窗口。
  - 不加载 `electron/main.js`；不 require `better-sqlite3`；不做递归删除/清理；preload 全部数据/文件/导入/删除/分类/资源写操作保持纯 mock。
- **测试证据**：`round5b-screenshot-safety.spec.ts`（31 it，全部通过）。

### 整改二：清除 Round 5B 测试 readonly 警告
- 问题：`round5b-page-semantics.spec.ts` 两处 `vm.search.state.facets = []`（约 307/317 行）触发 `Set operation on key "facets" failed: target is readonly`。
- 修复：删除所有对只读状态（`useGlobalSearch` 返回 `readonly(state)`）的直接赋值；`useGlobalSearch` 在 `total===0` 时自动清空 facets（受控 electronAPI 返回 `facets:[]`），filter 语义由公开 `applyConditions({ keyword:'', tags:[...] })` 条件字段驱动。定向测试输出已无 readonly 警告；关键词→search / availability→filter / tags→filter / 无条件→search 四项行为覆盖完整保留。

### 整改三：补充真实组件行为覆盖
- 新增 `round5b-component-behavior.spec.ts`（13 it）：真实组件（尽量浅的受控挂载）+ 全部数据层/SaveManager/IPC/网络 mock；不访问真实数据库。
- 覆盖页面：FavoritesView / CategoryCenterView / CategoryResourceView / DatabaseView / RecentView / HomeView / GenericResourceView（emptyStateKind 映射）。BaseView 渲染侧（folder/filter/library/search + 有可见内容不显示空态）已由 round5b-page-semantics「8-12」覆盖，不重复创建。

---

## 8c. 最后整改：拒绝 `R5B_SHOTS=[]`（0 张截图不允许成功）

**问题**：`validateShots()` 原先接受 `R5B_SHOTS=[]`；主脚本随后不生成任何截图，但因 `errors.length===0` 会输出成功并以 0 退出，形成“0 张截图也成功”的假阳性。

**修复**：
- `scripts/round5b-screenshot-validation.cjs`：`validateShots()` 拒绝空数组，返回稳定错误文本 `R5B_SHOTS 至少需要一个截图配置`。
- `scripts/round5b-screenshot-main.js` 第二层防御：
  - 校验后追加 `EMPTY_SHOTS` 检查——即使校验模块异常返回空 `configs` 也立即 `exitFailure`；
  - 最终成功条件改为同时满足 `errors.length === 0 && results.length === shots.configs.length && results.length > 0`；
  - 不允许打印 `ok:true` 或以 0 退出，除非至少成功写入一张 PNG。

**测试证据**（`round5b-screenshot-safety.spec.ts` 新增 2 it，合计 33 it）：
- 2b：直接测试 `validateShots('[]')` → `ok:false` 且 `error === 'R5B_SHOTS 至少需要一个截图配置'`；`parseShots('[]')` 仍返回合法空数组（业务层拒绝）。
- 2c：主脚本含 `EMPTY_SHOTS` 防御与稳定错误文本。
- 19：主脚本成功条件必须同时满足 `errors.length===0 && results.length===shots.configs.length && results.length>0`；0 张截图不可能成功。

---

## 8d. 真实视觉缺陷整改：`AdaptiveThemeIcon` 图标膨胀 300×300

**Codex 实测证据**：`codex-a-home-1440.png` / `codex-a-home-800.png` 中 `chevron-right` 与 `import` 渲染为 300×300px，其他导航图标正常 20–30px；巨型箭头遮挡主页/批量导入/后续导航，800px 窄窗更严重。

**根因**：`src/components/theme-icons/AdaptiveThemeIcon.vue` 外层 `.adaptive-theme-icon` 未绑定 `selection.logicalSize`；`<img>` 用 `width:100%; height:100%`，当父级（如 `.nav-arrow` 无固定宽度）没有确定尺寸时，SVG 回落为默认 300×300 固有尺寸。

**修复**（全局、作用于 A/B/D 三主题，不临时给单个图标加 CSS）：
- 外层容器新增安全内联 style 对象 `containerStyle`（值只来自 `selection.logicalSize` 白名单数字）：
  - `width` / `height` = `logicalSize px`
  - `min-width` / `min-height` = `logicalSize px`
  - `flex-basis` = `logicalSize px`（防止被 SVG 固有尺寸撑大）
- `<img>` 保持 `width/height:100%`，但由固定容器约束 → 任何场景都解析为 logicalSize，不会 300×300。
- AppIcon 回退路径 `:size="selection.logicalSize"`，与容器尺寸一致。
- 继续支持字符串与数字 size（`size="14"` / `:size="14"` 等，经 `normalizeLogicalIconSize` 统一）。

**不修改**：任何 SVG/PNG/主题资产、未使用 Emoji、无外部 URL / data URL / v-html。

**测试证据**：
- `theme-icon-scaling.spec.ts` 新增 6 it（合计 26 it）：6 档逻辑尺寸 14/16/20/24/32/48 容器固定；字符串与数字 size 一致；A/B/D 三主题同规则；`.nav-icon` / 无固定宽度 `.nav-arrow` / `.nav-icon-import` 三上下文均不超逻辑尺寸；AppIcon 回退尺寸一致；img 100% 填充固定容器源码契约。全部用 `getComputedStyle()`（happy-dom 的 `getBoundingClientRect()` 恒为 0，故以实际应用样式作为等价真实布局断言），非仅 data 属性/源码字符串。
- `app-shell-integration.spec.ts` 新增 2 it（合计 7 it）：主页展开箭头（`.nav-arrow`/chevron-right/14）与批量导入（`.nav-icon-import`/import/20）真实挂载，尺寸恰为逻辑尺寸，绝不 300×300。

---

## 9. 验证结果

| 项 | 结果 |
|---|---|
| Round 5B 定向测试（5 files） | **5 files / 86 passed / 0 failed**（app-mark 11 + page-semantics 14 + visual-contract 15 + screenshot-safety 33 + component-behavior 13） |
| 图标与 App 外壳定向测试（5 files） | **100 passed / 0 failed**（theme-icon-scaling 26 + app-shell-integration 7 + nav-icon-integration + app-icon + round3-navigation） |
| Round 5A + Round 5B 联合回归（含 UI-framework） | **10 files / 220 passed / 0 failed**（round5a 3 + round5b 5 + theme-icon-scaling + app-shell-integration） |
| 全量测试 | **215 files / 4487 passed / 5 skipped / 0 failed**（上一轮 4479，本轮图标整改 +8 测试） |
| Build | **通过（5.37s）** |
| tsc | **35 个历史错误；本轮 0 新增**（与 21-round4a-tsc-diagnostics.txt 逐字节一致） |
| git diff --check | **退出码 0**；仅历史 CRLF 警告（LF→CRLF），无本轮问题 |
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ |
| remote.origin.pushurl | `DISABLED` ✓ |
| push.default | `nothing` ✓ |
| 数据库指纹（前后一致） | SHA-256 `7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa`；size 200704；mtime 2026-07-27 17:25:41 ✓ |

全量测试曾 1 处失败：`app-shell-integration.spec.ts` 断言 App.vue 主题更新源码单行格式，因本轮引入多行块（新增重置失败标志）不匹配。已适配该断言（保留核心契约 `this.theme = themeId` + 新增 `themeAppMarkFailed=false` 检查），未删除/弱化测试。

---

## 10. 截图采集结果

- **目录**: `deepseek-tasks/results/round5b-screenshots/`
- **index.json**: 已生成（含环境信息、已尝试命令、根因、手工测试清单、screenshotScripts 指引）。
- **自动化截图**: **0 张**（未伪造）。
- **失败原因**: 当前自动化会话中 Electron 29 主进程（Chromium bootstrap）初始化即失败——`ELECTRON_RUN_AS_NODE=1` 由会话注入；清除后主进程模式启动即退（exit 1，无 stdout/stderr），连仅 `console.log` 的 probe 脚本都不执行。`electron.exe --version` 仅能在 node 模式输出 `v20.9.0`。已尝试：bash 直接运行、`--no-sandbox --disable-gpu`、PowerShell Start-Process + 重定向、probe 诊断；均 exit 1。`electron.exe` 为有效 PE（176 MB），用户/机器级环境变量无异常，事件日志无 electron 崩溃记录。
- **已保留工具**: `scripts/round5b-screenshot-main.js` + `round5b-screenshot-preload.js` + `scripts/round5b-screenshot-validation.cjs`（失败关闭安全版；经配置/路径白名单校验 + `process.chdir(临时目录)` + `userData=临时目录` + `cwd` 校验 + mock 数据，绝不触碰真实 SaveData）。**工具存在 ≠ 截图完成**：当前仍为 **0 张真实截图**。
- **标注**: **代码与自动化测试完成；Windows 真实视觉验收未完成，待 Codex/用户检查**。
- **状态字段**: `autoGenerated=0`、`windowsVisualAcceptanceComplete=false`、Round 5B 整体状态 = **待 Codex 视觉验收**（index.json 与报告均保持此值，不虚构通过）。

### 手工测试清单（见 index.json，23 项）
覆盖：首页/搜索/收藏/分类中心/动态资源页/设置/文件夹窗口；空库/无结果/错误状态；左/右侧栏展开隐藏；D 角色面板；四种语言长文案；100–200% 缩放；品牌与图标清晰度；个人媒体库风格；导航可见性与 sponsor 隐藏；用户背景优先级。

### 无法自动验证的真实 Windows DPI
Electron 页面缩放（`webContents.setZoomFactor`）不等价于真实 Windows 125/150/200% DPI。真实 DPI 渲染需用户在 Windows 系统显示设置下手工核对（本轮未声称已验证）。

---

## 11. 未完成事项与风险

1. **Windows 真实视觉验收未完成**：Electron 无法在当前自动化环境启动；截图矩阵（A/B/D × 浅/深 × 多窗口 × 100–200% × 多页面/状态 × 四种语言）全部待 Codex/用户在真实桌面核对（index.json 提供完整清单与可运行脚本）。
2. **A 包通用封面视觉定夺（程序性结论）**：A 包通用封面符合冻结资产与可读性要求，本轮**保持不变**；仅登记为后续美术调整候选，未重新生成/覆盖。
3. **ResourceView 无 empty 接线点**：审计确认其仅 loading AppStateBlock（资源概览统计页），动态资源页语义已由 GenericResourceView/BaseView 承担。
4. **SearchView facets 分支为防御性**：`useGlobalSearch` 在 `total===0` 时清空 facets，故搜索无结果场景 facets 分支不可达；filter 语义由条件字段（availability/tags 等）触发（已测）。
5. 部分修改文件在 git 中为 untracked（CategoryCenterView / CategoryResourceView / FavoritesView / app-shell-integration.spec.ts）——仓库历史状态（工作树含 546 条未提交变更），非本轮引入；文件内容修改已保留。

---

## 12. 是否可进入第 22 阶段

**代码、自动化测试、构建、报告已就绪**：全量测试 0 failed（215 files / 4487 passed / 5 skipped）、Build 通过、tsc 0 新增、Git 安全与数据库指纹均未变化、截图安全整改（失败关闭 + 路径/配置白名单 + 拒绝 `R5B_SHOTS=[]` 假阳性）与真实视觉缺陷整改（`AdaptiveThemeIcon` 300×300 图标膨胀）均已修复并测试。

**但** Windows 真实视觉验收未完成（Electron 无法在当前自动化环境启动，未生成真实截图）。**截图脚本存在不等于截图完成**；**0 张截图也不会被脚本判为成功**。Codex 上一轮实测发现的图标膨胀缺陷已按根因修复，需 Codex 重新截图复核。

**Round 5B 整体状态：待 Codex 视觉验收**。建议：**Codex 在真实 Windows 桌面重新运行 `scripts/round5b-screenshot-main.js`（经失败关闭校验，至少成功写入一张 PNG 才会以 0 退出）完成截图，重点复核首页 `chevron-right` / 批量导入 `import` 图标尺寸与 1440/800px 布局，并按 index.json 手工清单核对、`windowsVisualAcceptanceComplete` 置 true 后，再进入第 22 阶段**。

**停止状态**：未 commit，未 push，未进入第 22 阶段。等待 Codex 重新完成真实 Windows 视觉验收。
