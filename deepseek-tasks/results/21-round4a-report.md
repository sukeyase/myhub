# 第 21 阶段 Round 4A 实施报告（共享视觉组件 + 全局字体桥接 + 首页/搜索页主题无关重构）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 4A | **日期**: 2026-08-11
- **性质**: 直接实施（非仅设计报告）
- **范围**: 共享组件（AppStateBlock / AppPageHeader / AppChip）+ 全局字体桥接 + HomeView/SearchView 主题无关重构
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；嵌套仓库 `src/fun-ui` HEAD `b79f4503af9a9580949a9897cddc4122d8709edc`（未变）
- **安全声明**: 全程未 commit / push / publish / PR / 创建或切换分支；未 reset / checkout / restore / stash / clean；未复制源码作为备份；未安装/更新/删除依赖；未修改 package.json / package-lock.json；未访问或迁移真实 SaveData；未生成任何 AI 位图或正式图片资产；未开始 Round 4B / 4C / 5。

---

## 1. 开始前 Git 与数据库基线

| 项 | 值 |
|---|---|
| 主仓库 HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ |
| remote.origin.pushurl | `DISABLED` ✓ |
| push.default | `nothing` ✓ |
| 嵌套仓库 src/fun-ui HEAD | `b79f4503af9a9580949a9897cddc4122d8709edc` ✓ |
| SaveData/database.db size | 200704 bytes ✓ |
| SaveData/database.db LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z ✓ |
| SaveData/database.db SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` ✓ |
| 工作树 | 第 20 阶段 R5 及第 21 阶段 R1–R3 全部既有未提交修改原样保留，未覆盖、未删除 |
| 测试隔离 | 现有测试全部使用 mock electronAPI / 内存路由 / `:memory:` 或临时目录；本轮测试不打开真实 SaveData |

## 2. 实际读取的报告与源码

**必读报告（全部完整阅读）**：
`21-design-report.md`（含 §5/§6/§8.1/§8.2/§9/§12/§13/§14/§18/§22）、`21-style-gate-preparation.md`、`21-round1-implementation-report.md`、`21-round1-fix-report.md`、`21-round2a-report.md`、`21-round2a-fix-report.md`、`21-round2b-report.md`、`21-round2b-fix-report.md`、`21-round2c-report.md`、`21-round2c-fix-report.md`、`21-round3-report.md`。

**真实源码（逐文件）**：
- `src/components/common/AppIcon.vue`（共享组件现有契约）
- `src/utils/iconRegistry.ts`（IconKey / resolveIconKey / ICON_SIZE_MAP）
- `src/styles/base/tokens.css`、`src/styles/themes/dark.css`（令牌集 + 暗色覆盖集）
- `src/styles/base/reset.scss`（字体栈现状）
- `src/pages/HomeView.vue`、`src/pages/SearchView.vue`（本轮改造对象）
- `src/tests/tokens.spec.ts`（暗色覆盖集完整断言逻辑）
- `src/tests/search-view-integration.spec.ts`、`search-view-tag-placeholder.spec.ts`、`home-recommendations.spec.ts`、`recommendation-ui/home-recommendations-ui.spec.ts`、`app-icon.spec.ts`
- `src/main.scss`（样式导入顺序）、`src/locales/{zh-CN,zh-TW,ja,en}/{home,search,nav,views}.json`（文案键）

**报告与代码一致性核对**：设计报告 §8.2 所述 SearchView 现状（Emoji 状态区、availability 硬编码色）在 Round 2B/2C 后大部分已改为 AppIcon；本轮把**状态区**换为 AppStateBlock、把 **availability 硬编码色**换为 AppChip 语义色调。HomeView 的 `#f5f5f5/#333/#666/#dc2626` 等硬编码色与设计报告 §1.2 清单一致，已全部令牌化。所有不一致点已在正文说明，以真实代码为准。

## 3. 新增/修改文件完整清单

### 新增（生产组件 3 个 + 测试 4 个）

| 文件 | 说明 |
|---|---|
| `src/components/common/AppStateBlock.vue` | 主题无关 loading/error/empty 三态状态块（第 5 节契约） |
| `src/components/common/AppPageHeader.vue` | 主题无关页面标题区（标题/描述/左侧图标/右侧 actions 插槽） |
| `src/components/common/AppChip.vue` | 主题无关筛选/标签/状态胶囊（default/active/disabled + button/span 两种语义） |
| `src/tests/app-state-block.spec.ts` | 10 tests |
| `src/tests/app-page-header.spec.ts` | 8 tests |
| `src/tests/app-chip.spec.ts` | 14 tests |
| `src/tests/round4a-home-search.spec.ts` | 15 tests（HomeView/SearchView 集成 + 静态令牌门禁） |

### 修改（4 个生产文件 + 1 个既有测试）

| 文件 | 修改 |
|---|---|
| `src/styles/base/reset.scss` | body 字体栈由西文硬编码栈改为 `var(--font-family-base)`（第 4 节） |
| `src/styles/base/tokens.css` | 新增语义令牌 `--color-favorite`（收藏星标，第 4 节） |
| `src/styles/themes/dark.css` | 新增暗色覆盖 `--color-favorite`（保持「暗色覆盖集完整」断言通过） |
| `src/pages/HomeView.vue` | 接入 AppPageHeader/AppStateBlock/AppIcon；批量导入入口保留 + 图标 AppIcon 化 + 全令牌化样式（第 6 节） |
| `src/pages/SearchView.vue` | loading/error/empty 接入 AppStateBlock；availability 换 AppChip 语义色调；星标换 `--color-favorite`；样式全令牌化（第 7 节） |
| `src/tests/search-view-integration.spec.ts` | SV-14 错误态选择器从 `.search-error` 改为 `.app-state-block--error`（保留全部行为断言，第 7 节） |

> 说明：`tokens.css`、`dark.css`、`src/components/common/`、`search-view-integration.spec.ts` 在 Git 中显示为 `??`（未跟踪），因为第 21 阶段此前全部轮次的工作树均未提交（基线即如此）。本轮在其上增量修改，未覆盖任何既有内容。

## 4. 全局字体桥接

- `src/styles/base/reset.scss` `body { font-family: var(--font-family-base) }`，替换原 `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', ...` 西文硬编码栈。
- `--font-family-base` 由 tokens.css 定义，按 `:lang(zh-CN/zh-TW/ja)` 切换四语言系统字体栈（en=Segoe UI/Arial）；完全保留系统字体策略，未引入/下载任何字体文件、无远程字体。
- 不破坏小说阅读器独立字体设置（阅读器 `novelFontSize/novelLineHeight/novelFontFamily` 位于阅读器组件自身，与 body 字体正交，本轮未触碰）。
- 未做全项目机械替换；仅此一处全局字体入口桥接。
- 新增 `--color-favorite: #f59e0b`（tokens.css :root）+ 暗色覆盖 `#f0ad4e`（dark.css），供 SearchView 收藏星标语义化；两处均满足「暗色覆盖集完整」断言。

## 5. 共享组件公开契约

### 5.1 AppStateBlock.vue
```
props:
  state: 'loading' | 'error' | 'empty'   （必填）
  title?: string                          （可选标题，文本插值渲染）
  description?: string                    （可选说明，文本插值渲染）
  icon?: string                           （覆盖默认状态图标，受信 AppIcon 键）
  iconSize?: number | string              （默认 40）
  actionLabel?: string                    （重试/动作按钮文字，显式文字）
  busy?: boolean                          （动作进行中禁用按钮，防重复提交）
emits:
  action                                  （点击动作按钮恰好 emit 一次）
结构:
  role: error → 'alert'；loading/empty → 'status'
  默认图标: loading→spinner / error→x-circle / empty→folder-open
  AppIcon 一律 decorative（aria-hidden="true"）
安全: title/description 仅 `{{ }}` 文本插值，不把任意字符串当 HTML/SVG 渲染；无 v-html
样式: 仅引用语义令牌；loading spinner 旋转动画，`prefers-reduced-motion` 降级为静止
```

### 5.2 AppPageHeader.vue
```
props:
  title: string        （必填，文本插值渲染）
  description?: string （可选）
  icon?: string        （左侧可选图标，受信 AppIcon 键，decorative）
slots:
  actions              （右侧动作区，`$slots.actions` 存在时渲染）
样式: flex + flex-wrap（窄窗口自动换行）；title/desc `overflow-wrap: anywhere`（高 DPI / 字体缩放不截断）；仅引用语义令牌
安全: title/description 文本插值渲染，无 v-html；不绑定任何页面业务
```

### 5.3 AppChip.vue
```
props:
  as?: 'button' | 'span'   （默认 'span'；button = 可交互，span = 非交互展示）
  active?: boolean         （active 态：check 指示图标 + aria-pressed(button) / aria-current(span)，非纯颜色提示）
  disabled?: boolean       （button 输出 disabled；span 输出 aria-disabled）
  tone?: 'default'|'primary'|'success'|'warning'|'error'|'info' （默认 'default'，全部映射语义令牌）
  ariaLabel?: string
emits:
  click                    （仅 button 且未 disabled 时 emit）
键盘: button 为原生 `<button type="button">`，Tab 可聚焦；`:focus-visible` 主色描边
安全: 仅透传 class/style/data-testid/title；内容走默认插槽（父级已受信文本）；无 v-html
样式: 仅引用语义令牌；active/disabled 均有颜色之外的状态表达
```

## 6. HomeView 改造内容

- **页面标题区**：接入 `AppPageHeader`（`views.home.name` + `views.home.description` + `icon="home"`），不再是无标题裸页面。
- **批量导入入口（保留并增强）**：`.batch-import-card` 保持 Round 3 的 `openBatchImport()`（派发 `home-open-batch-import` 事件，App.vue 既有 handler 不变）；新增 `role="button"`、`tabindex="0"`、`@keydown.enter` 键盘激活；图标由空 span + CSS 三角形 `::after` 改为 `<AppIcon name="import">`（受信 SVG）；新增右侧 `chevron-right` 指示图标。
- **最近浏览空态**：`<div class="empty-state"><p>` 改为共享 `AppStateBlock`（state="empty"）。
- **硬编码颜色归零**：`#f5f5f5/white/#333/#666/#999/#dc2626`、`rgba(...)` 阴影、`var(--color-primary, #2563EB)` 兜底全部替换为语义令牌（`--bg-page/--bg-card/--text-primary/--text-secondary/--text-tertiary/--color-primary/--shadow-sm/--shadow-md` 等）。
- **间距/圆角/阴影令牌化**：卡片 padding/间距用 `--spacing-*`，圆角用 `--radius-lg`，阴影用 `--shadow-sm/md`，动效用 `--duration-*` + `--ease-out`。
- **窄窗口/125%/150% 缩放**：资源网格 `repeat(6, 1fr)` + 固定断点改为 `repeat(auto-fill, minmax(160px, 1fr))` 响应式；批量导入卡片文字 `overflow-wrap: anywhere`；`.section-header` 加 `flex-wrap`。
- **未改变**：资源数量、点击行为、路由、数据加载、推荐区、`home-open-batch-import` 事件契约、批量导入目标页构建逻辑（App.vue 的 `buildBatchImportTargetPages`）。

## 7. SearchView 改造内容

- **三态状态区**：loading（`state.loading && hits.length===0`）/ error / empty 三块手写 `.search-state` 改为共享 `AppStateBlock`，条件链与优先级不变；error 态 `@action="retry"`（真实调用 `search.retry()`）。
- **availability**：`.meta-avail` + `.avail-{available,missing,drive-offline,unknown}` 硬编码 rgba/hex 四色改为 `AppChip` 语义色调（available→success / missing→error / drive-offline→warning / unknown→default），新增 `availTone()` 映射方法。
- **收藏星标**：`.meta-fav` 的 `#f59e0b` 硬编码改为 `color: var(--color-favorite)`（新增语义令牌）；已收藏显示 star-filled、未收藏不显示星标的既有语义不变。
- **搜索图标**：已用 AppIcon（Round 2B 遗留，保留），本轮测试补断言 `data-icon-key="search"`。
- **其余硬编码颜色归零**：`.tag-pill` 的 `rgba(37,99,235,…)` → `--color-primary-soft`；全部 `var(--x, #hex)` 兜底 → 纯 `var(--x)`；`.result-item` hover 阴影 → `--shadow-sm`；`.result-ancestors` `--text-hint` → `--text-tertiary`。
- **未改变**：Tag 叠加（SearchConditionBar/SearchFacetPanel 原样）、文件夹/资源/媒体组结果结构、键盘搜索/清除/重试、排序/过滤/推荐、数据库查询、IPC 契约、`search-maintain-btn` 独立索引维护入口。

## 8. 未完成与明确留待后续轮次的内容

- **FavoritesView / CategoryCenterView / GenericResourceView / SettingsView 完整重构** → Round 4B / 4C
- **主题包读取 IPC、A/B/D 正式主题包、AI 图片生成或图片入库** → Round 5
- **Logo / 默认封面 / 背景 / 空状态位图生产** → Round 5
- **`resolveCover` / `resolveAsset` 完整资产链** → Round 5
- **SponsorView 文件删除 / 旧图片清理** → 不处理（保留）
- **业务功能重写 / TypeScript 历史错误清理 / 新依赖 / macOS 支持** → 不处理
- 共享组件的样式选择：设计报告 §9.2 建议提取到 `styles/components/{state-block,chip,page-header}.scss`；本轮按「最小增量、可回退」采用组件内 `<style scoped>`（与 AppIcon 同模式），完全自包含、不触碰 main.scss 导入顺序，跨轮复用不受影响。是否外提为全局 scss 留待 Codex 决策。

## 9. 验证命令与真实结果

| # | 命令 | 退出码 | 测试文件数 / 测试数 | 结果 |
|---|---|---|---|---|
| 1 | 定向 Vitest（4 个新测试文件 + search-view-integration） | 0 | 5 files / 69 tests | 69 passed / 0 failed |
| 2 | Round 2 图标与 Emoji Gate 回归（icon-registry/app-icon/nav-icon-integration/round2a·2b·2c-emoji-gate/round2b-ui/round2b-grv-folder-menu/round2c-ui） | 0 | 9 files / 135 tests | 135 passed / 0 failed |
| 3 | HomeView/SearchView 既有相关测试（home-recommendations/recommendation-ui/home-recommendations-ui/search-view-tag-placeholder/category-search-entry/search-facet-panel） | 0 | 5 files / 35 tests | 35 passed / 0 failed |
| 4 | `npm run test:run`（全量，含 pretest `npm rebuild better-sqlite3`，非新依赖） | 0 | **195 files / 4111 tests** | **4106 passed / 5 skipped / 0 failed** |
| 5 | `npm run build`（vite build） | 0 | — | ✓ built in 5.30s |
| 6 | `npx tsc --noEmit --pretty false` | 2（预期，35 条历史错误） | — | 35 条全部为历史既有，**本轮新增 0** |
| 7 | `git diff --check` | 0 | — | 通过（仅既有 LF→CRLF 提示，非错误） |
| 8 | `git status --short` | 0 | — | 见第 3 节（既有未提交修改全部保留） |
| 9 | `git diff --stat` | 0 | 176 files（整体，含前序阶段） | — |
| 10 | `git rev-parse HEAD` | 0 | — | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| 11 | `git config --get remote.origin.pushurl` | 0 | — | `DISABLED` |
| 12 | `git config --get push.default` | 0 | — | `nothing` |
| 13 | `git -C src/fun-ui rev-parse HEAD` | 0 | — | `b79f4503af9a9580949a9897cddc4122d8709edc` |
| 14 | `node scripts/check-ui-emoji.js`（独立门禁） | 0 | — | 「通过：正式 UI 无 Emoji/符号图标。」 |

全量测试较 Round 2C 修复基线（191 files / 4059 passed / 5 skipped）净增 **+4 测试文件、+47 断言**，0 失败。

## 10. TypeScript 新旧诊断对比

- **总数**：35 条（与阶段 20 R5 / Round 1–3 基线一致）。
- **分布**：`src/composables/**` 31 条（audio/game/image/novel/video/useResourceFilter/useResourceDragDrop/createResourcePage 等）+ `src/utils/NotificationService.ts` 4 条 —— 全部为文档记载的历史既有错误（`ResourceField` 泛型、缺失 `../../types/*` 模块、`options.silent` 等），与设计报告 §15 / Round 2C 修复报告 §5.4 的基线完全一致。
- **本轮新增**：**0 条**。逐文件 grep 确认 `HomeView.vue / SearchView.vue / AppStateBlock.vue / AppPageHeader.vue / AppChip.vue / round4a* / app-{state-block,page-header,chip}.spec.ts / search-view-integration.spec.ts / reset.scss / tokens.css / dark.css` 均无 `error TS`。
- 完整诊断已保存至 `deepseek-tasks/results/21-round4a-tsc-diagnostics.txt`（35 条）。

## 11. database.db 前后指纹

真实数据库：`green-resources-manager/SaveData/database.db`（仅读取元数据，未通过程序/测试打开）

| 项 | 开始 | 结束 | 结论 |
|---|---|---|---|
| size | 200704 | 200704 | 不变 |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 同 | 不变 |
| SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 同 | 不变 |

## 12. Git 安全配置

| 项 | 值 |
|---|---|
| 主仓库 HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| remote.origin.pushurl | `DISABLED` ✓ 未动 |
| push.default | `nothing` ✓ 未动 |
| 嵌套仓库 src/fun-ui HEAD | `b79f4503af9a9580949a9897cddc4122d8709edc` ✓ 未变 |
| 嵌套仓库 status | 既有 16 个已修改文件保留（Round 2B/2C），**本轮未改动 fun-ui** |

## 13. 声明

1. **未执行** commit / push / publish / 创建 PR / 创建或切换分支；未 reset / checkout / restore / stash / clean；未复制任何源码或目录作为备份；回退机制为文件级精确反向修改（设计报告 §14）。
2. **未安装/更新/删除任何依赖**；未修改 package.json / package-lock.json（`npm run test:run` 触发的 `npm rebuild better-sqlite3` 为既有脚本的原生模块重编译，非新增依赖）。
3. **未访问/迁移真实 SaveData**：所有测试仅用 mock electronAPI / 内存路由 / `:memory:` / 临时目录；`SaveData/database.db` 指纹前后完全一致。
4. 未生成任何 AI 位图 / Logo / 背景 / 封面 / 空状态插图；未建立 A/B/D 主题资产包；图标仅使用既有受信 AppIcon + 图标注册表，无 Emoji 顶替。
5. 全量测试 0 失败；如有失败本报告会如实列出（当前无）。

## 14. 需要 Codex 手工进行的 Windows Electron 视觉检查清单

以下为**代码层已验证、但未在真实 Windows Electron 窗口人工目视**的项目（遵循约束：本环境无法截图，未声称任何视觉验收）：

- [ ] HomeView 新 AppPageHeader（主页/欢迎页面）在 1280×800 @100%/125%/150% 下标题不截断、actions 区不溢出
- [ ] 首页资源网格 auto-fill 在 1024/1280/1920 宽度下列数平滑变化，无横向溢出；批量导入卡片图标（import/chevron-right SVG）清晰
- [ ] 批量导入卡片键盘激活（Tab 聚焦 + Enter）焦点描边可见；role=button 语义不干扰鼠标交互
- [ ] SearchView 三态 AppStateBlock（loading spinner 旋转 / error 红色 x-circle / empty 空文件夹图标）在深浅主题下对比度 ≥4.5:1
- [ ] availability AppChip 四色调（success/error/warning/default）在浅色/深色/legacy 主题下可读，深浅主题均有 soft 底与文字色
- [ ] 收藏星标（`--color-favorite`）浅色 #f59e0b / 深色 #f0ad4e 下对比度达标
- [ ] 四语言（zh-CN/zh-TW/ja/en）下 `views.home.name/description`、`home.batchImport`、`search.status.loading`、`search.noResults`、`search.errors.retry` 文案长度不裁切
- [ ] 全局字体桥接后 zh-CN（Microsoft YaHei）、ja（Yu Gothic UI）、zh-TW（Microsoft JhengHei）正文渲染正常；小说阅读器独立字体设置不受影响
- [ ] `prefers-reduced-motion` 系统设置下 AppStateBlock spinner 静止
- [ ] HomeView/SearchView 无任何 Emoji 渲染（门禁已保证，视觉复核确认）

---

**状态**：Round 4A 完成。不自行开始 Round 4B 或 Round 5，等待 Codex 验收。
