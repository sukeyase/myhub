# 第 21 阶段 Round 1 实施报告：外观基础设施

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21（Round 1 基础设施，依据权威设计报告 v3 §11 Round 1）
- **实施日期**: 2026-08-09
- **基线 HEAD**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **范围**: 外观令牌基础、useAppearance 单一入口、appearance 模型与持久化、背景来源分流、旧字段同步投影、推荐开关状态机兼容、主题包安全框架、动效/密度/字号基础接入
- **未执行**: Round 2～5、Style Gate、任何图片/SVG/Logo/背景/封面/插图生成

---

## 1. 实际修改/新增的每个文件

### 新增文件（11 个）

| # | 文件 | 说明 |
|---|---|---|
| 1 | `src/styles/base/tokens.css` | 设计令牌全量定义（§5.1/§5.2/§5.3） |
| 2 | `src/styles/themes/dark.css` | 内置深色主题令牌覆盖 |
| 3 | `src/styles/themes/legacy.css` | 遗留命名主题（ukiyoe/chinese/forest/ocean/light/cream）令牌迁移 |
| 4 | `src/styles/themes/custom.css` | `[data-theme="custom"]` 占位（JS 注入位） |
| 5 | `src/models/appearance.ts` | appearance 数据模型 + 持久化安全实现（§6） |
| 6 | `src/utils/themePackage.ts` | 主题包安全框架（§10.6 全部 19 项约束） |
| 7 | `src/composables/useAppearance.ts` | 外观单一入口（§6.2-3 / §10.2） |
| 8 | `src/tests/tokens.spec.ts` | 令牌静态断言 |
| 9 | `src/tests/appearance-persistence.spec.ts` | appearance 持久化与安全 |
| 10 | `src/tests/recommendation-appearance-concurrency.spec.ts` | 推荐开关 × appearance 并发 |
| 11 | `src/tests/background-sources.spec.ts` | 用户/主题背景来源分流 |
| 12 | `src/tests/theme-package-security.spec.ts` | 主题包安全框架 |

### 修改文件（4 个）

| # | 文件 | 修改点 |
|---|---|---|
| 13 | `src/main.scss` | 在 variables.css 之后、reset 之前插入 tokens.css 与 themes/*.css 导入（保证别名接管与主题覆盖层序） |
| 14 | `src/App.vue` | `applyTheme` 方法体改为委托 `appearanceManager.applyThemeOnly(theme)`（保留 `this.theme` 赋值与日志）；新增 import |
| 15 | `src/pages/SettingsView.vue` | `applyTheme` 方法体改为委托 `appearanceManager`（保留 theme-changed emit）；新增 import |
| 16 | `src/components/settings/GeneralSettings.vue` | `applyTheme` 方法体改为委托 `appearanceManager`（保留 theme-changed emit）；新增 import |

### 其他产物

- `deepseek-tasks/results/21-round1-tsc-diagnostics.txt`：tsc 完整诊断（35 项历史错误，与设计报告 §15 基线一致）

---

## 2. 每个文件的修改点

### 2.1 `src/styles/base/tokens.css`

- **颜色令牌**：`--color-primary/-hover/-active/-soft`、`--color-accent/-hover/-soft`（中性候选值 = 既有页面当前值，零视觉回归，不锁美术风格）
- **表面/边框**：`--bg-page`、`--bg-card`、`--bg-sidebar*`、`--bg-popover`、`--bg-overlay`、`--bg-input*`、`--text-*`、`--border-*`
- **语义状态色**：`--status-{success,warning,error,info}(-soft)`
- **封面占位**：`--cover-placeholder-*`
- **阴影**：`--shadow-{xs,sm,md,lg}`（完整 box-shadow 值；旧 `--shadow-light/medium/dark` 色值变量不动）
- **间距/密度**：`--spacing-*` 改为 `calc(px * var(--density))`（density=1 时与既有值一致）；`[data-density]` 三档 0.875/1/1.125
- **圆角**：保持既有值（零回归）+ `--radius-pill`；`[data-radius]` small/medium/large 档位
- **阴影档位**：`[data-shadow]` flat/normal/soft
- **动效**：`--ease-out`、`--duration-*`；`@media (prefers-reduced-motion: reduce)` 全局降级块
- **字体**：`--font-family-base/-mono`、`--font-scale`、`--font-size-*`（rem，值为旧 px ÷ 16，fontScale=1 时渲染一致）、字重/行高/字距；`:lang(zh-CN/zh-TW/ja)` 四语言字体栈按 §5.2，**默认栈不含 Noto/思源**
- **背景令牌桥**：`--app-background-*`（Round 5 渲染层接入位）
- **别名层**：`--bg-primary→--bg-page`、`--bg-secondary→--bg-card`、`--bg-tertiary→--bg-popover`、`--accent-color→--color-accent`、`--danger-color→--status-error` 等 11 组旧名同值并存
- **auto 支持**：`@media (prefers-color-scheme: dark)` 下 `:root:not([data-theme])` 深色兜底

### 2.2 `src/styles/themes/dark.css`

- `[data-theme="dark"]` 覆盖集完整：tokens.css `:root` 全部色彩/背景/阴影令牌逐一覆盖（tokens.spec「暗色覆盖集完整」断言通过）

### 2.3 `src/styles/themes/legacy.css`

- 6 个遗留主题的原值迁移为新令牌（`--bg-page`/`--bg-card`/`--bg-popover`/`--text-*`/`--border-color`/`--color-accent*`），保持原视觉；旧 `--sidebar-*`、`--shadow-*` 色值由 variables.css 原块继续生效

### 2.4 `src/styles/themes/custom.css`

- `[data-theme="custom"]` 空骨架 + 注释（JS 注入位；无任何样式/脚本代码落地）

### 2.5 `src/models/appearance.ts`（核心，§6 全契约）

- **模型**：`AppearanceSettings`/`AppearanceBackground`、`DEFAULT_APPEARANCE`/`DEFAULT_BACKGROUND`、`APPEARANCE_KEYS` 白名单（6 键）、枚举与常量
- **危险键**：`isDangerousKey`/`hasDangerousKeys` 拒绝 `__proto__`/`prototype`/`constructor`（任意层级）
- **校验与钳制**：`normalizeFontScale`（[0.875,1.25] 步进 0.125）、`normalizeBlur`（[0,20] 整数）、`normalizeOverlayOpacity`（[0,0.9]）、hex 颜色、themeId 正则
- **路径分流**：`validateUserBackgroundPath`（绝对路径 + 扩展名 png/webp/jpg/jpeg + 禁 URL + 可选存在性/普通文件校验）、`validateThemeBackgroundPath`（仅相对路径 + 禁 `..`/绝对/URL）、source='none' 强制空路径
- **`normalizeAppearance`**：缺失字段补默认输出完整对象；非法 themeId 回退 'auto'
- **`migrateAppearance`**：appearance 缺失时由旧 `settings.theme`/`backgroundImagePath` 生成（迁移路径允许缺 source 推断）；幂等（第二次 migrated=false 零写入）
- **`applyAppearancePath`**：白名单路径写入，themeId 更新同步投影 `settings.theme`；**禁止任意深度字符串路径写入**
- **`updateAppearanceBackground`**：整对象校验（source 必须显式携带）→ 与 DEFAULT_BACKGROUND 逐键合并 → 整对象替换；来源分流显式校验返回精确错误码；旧字段投影：user→`backgroundImagePath` 同步、none/theme→显式清空（防旧用户图片继续显示）
- **`syncLegacyProjection`**：appearance 优先读取，旧字段仅用于缺失迁移
- **`buildResetAppearanceSettings`**：appearance=DEFAULT_APPEARANCE + 旧字段确定默认值（`theme='auto'`、`backgroundImagePath=''`）
- **`verifyUserBackgroundFile`**：electronAPI 异步文件验证（保存时用）

### 2.6 `src/utils/themePackage.ts`（§10.6 全部 19 项）

- **realpath 包含判定**：`isWithinRoot` 精确算法 `candidate === root || candidate.startsWith(root + path.sep)`，Windows 比较前统一小写/分隔符；相似前缀（Themes-evil/Themes.bak/Themes2）拒绝
- **themeId 正则**、**manifest 严格白名单**（顶层/background/colors/covers 各层）、**未知字段拒绝**
- **限制**：单文件 ≤5MB、总量 ≤50MB、数量 ≤200、单图 ≤4096×4096（超限引用图回退、主题仍加载）
- **只允许安全位图**：PNG/WebP/JPEG；SVG 一律拒绝；`.gif` 等拒绝
- **注入拒绝**：URL 前缀、`<`/`</`/`{`/`(` 开头字符串、非法颜色
- **iconPack 白名单**：仅内置 `default`
- **符号链接/junction/reparse**：逐级 lstat 拒绝；引用文件 realpath 再包含校验
- **`parseImageSizeFromBuffer`**：PNG/WebP/JPEG 文件头尺寸解析（零依赖）
- **`loadThemePackage`**：`themesRoot` 必须显式注入，缺失抛错（fail-closed，禁止回退真实 SaveData）
- **`registerThemePackageIpc`**：`themePackages:list/get` 只读 IPC 骨架；sender/frame 校验（file:// 与 localhost 受信）；公开错误码脱敏（`theme.invalid/missing/tooLarge/unsafe`）
- **损坏回退**：全部校验失败返回公开错误码，消费方（useAppearance）回退 auto

### 2.7 `src/composables/useAppearance.ts`（§6.2-3 / §10.2）

- 模块级单例（防多组件重复注册/泄漏）；`useAppearance()` 返回单例
- **light/dark/auto**：auto 解析 matchMedia + 实时监听切换
- **令牌应用**：`data-theme`、`data-density`/`data-radius`/`data-shadow`、html `font-size = 16px × fontScale`、`--color-accent` 自定义色注入
- **广播**：`appearance-changed`（含 appearance/themeId/resolvedTheme）；保留 `background-image-changed` 兼容事件（user 带路径、none/theme 显式空路径）
- **失败回退**：init 加载异常 → 回退 auto（不白屏）
- **监听管理**：`updateSystemThemeListener`/`removeSystemThemeListener`（先移除旧监听，防重复注册）；`onAppearanceChanged` 返回取消订阅函数；`dispose()` 释放；`__resetForTest()` 测试隔离
- **委托入口**：`applyThemeOnly(themeId)` 供 App.vue/SettingsView/GeneralSettings 三处 applyTheme 委托

### 2.8 三个 Vue 文件

- App.vue / SettingsView.vue / GeneralSettings.vue 的 `applyTheme` 全部改为委托 `appearanceManager.applyThemeOnly(theme)`；DOM 写入（data-theme、localStorage）收敛到单例；`theme-changed` emit 保留；行为与既有调用方完全兼容

---

## 3. 测试数量与结果

### 新增测试（5 个文件，217 用例）

| 文件 | 用例数 | 结果 |
|---|---|---|
| `tokens.spec.ts` | 29 | 29 passed |
| `appearance-persistence.spec.ts` | 33 | 33 passed |
| `recommendation-appearance-concurrency.spec.ts` | 7 | 7 passed |
| `background-sources.spec.ts` | 16 | 15 passed + 1 skipped（symlink 权限） |
| `theme-package-security.spec.ts` | 50 | 46 passed + 4 skipped（symlink×2 / junction×2 权限） |
| **合计** | **217** | **213 passed / 4 skipped / 0 failed** |

> skip 说明：Windows 无开发者模式/管理员权限时 `fs.symlinkSync` 不可用、`mklink /J` 探测失败 → 显式 `skipIf` 跳过并标注，未伪装成通过（§12.2 要求）。

### 全量回归

- 基线（设计报告 §0）：171 files / 3573 passed / 1 skipped
- 本轮后：**176 files / 3786 passed / 5 skipped / 0 failed**（+5 文件、+213 用例、+4 显式 skip）

### 测试隔离保证

- 全部使用纯内存或 `mkdtemp` 临时目录（`createTempDir` 辅助）；测试主题根显式注入 `SaveData/Themes` 语义临时根
- `loadThemePackage` 缺少 themesRoot → 抛错（fail-closed）
- 未通过 cwd 或默认值指向真实 SaveData；SettingsView 状态机测试 mock saveManager/electronAPI（沿用 Phase 19 既有测试隔离模式）
- 测试前后真实 `SaveData/database.db` 指纹完全不变（见 §5）

---

## 4. Build 与 tsc 结果

| 验证项 | 结果 |
|---|---|
| `npm run test:run`（含 pretest:run = npm rebuild better-sqlite3，非新依赖） | ✅ 176 files / 3786 passed / 5 skipped / 0 failed |
| `npm run build`（vite build） | ✅ built in ~5-8s，无错误 |
| `npx tsc --noEmit --pretty false` | ⚠️ 35 项错误 = 设计报告 §15 明确记录的历史错误（types/audio、types/video 缺失、ResourceField 泛型等），**本轮新增文件 0 错误**；完整诊断已存 `21-round1-tsc-diagnostics.txt` |
| `git diff --check` | ✅ CLEAN（仅既有 LF/CRLF 提示） |

---

## 5. database.db 前后指纹

真实数据库：`green-resources-manager/SaveData/database.db`

| 项 | 实施前基线 | 实施后（验证完成） | 结论 |
|---|---|---|---|
| size | 200704 | 200704 | 不变 |
| mtime UTC | 2026-07-27T09:25:41.1778380Z | 2026-07-27T09:25:41.1778380Z（本地 17:25:41 +0800） | 不变 |
| SHA-256 | 7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA | 7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA | 不变 |

## 6. Git 安全配置

| 项 | 验证结果 |
|---|---|
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（与基线一致，未变） |
| `git config --get remote.origin.pushurl` | `DISABLED` |
| `git config --get push.default` | `nothing` |
| 工作树 | 第 20 阶段 R5 全部既有未提交修改保留（未覆盖、未删除） |

---

## 7. 未完成项（明确属于后续轮次，本轮未实施）

1. **Round 2**：Emoji/SVG 全量替换、AppIcon/iconRegistry、emoji-ui-gate —— 未实施
2. **Round 3**：navGroups 导航重构、批量导入一级入口、sponsor/workshop/scraper 入口移除 —— 未实施
3. **Round 4**：页面视觉重构（首页/搜索/收藏/分类/资源页/设置页令牌化与共享组件）—— 未实施
4. **Round 5**：视觉资产管线、主题包 UI 加载与渲染、背景图高级选项 UI、resolveCover/assetRegistry、FunModal 高 DPI 加固 —— 未实施
5. **Style Gate**：样张生成与用户风格确认 —— 未执行
6. **主题包实际渲染**：`themePackages:list/get` IPC 骨架已就绪，但主进程注册与渲染层消费（`--app-background-*` 令牌桥消费）属 Round 5
7. **设置页外观 UI**：appearance 写入入口（SettingsView 外观分类）属 Round 4/5；当前模型函数已可被受控 setter 调用
8. **TypeScript 历史错误**（35 项）：按设计报告 §15 不在本阶段范围，未处理

## 8. 手工视觉验收项（jsdom 单测不能证明，须真实 Electron 窗口逐格验证）

- [ ] light/dark/auto 三态即时生效、无闪烁；系统深色模式下 auto 跟随（§13）
- [ ] 四语言下切主题无文案裁切（zh-CN/zh-TW/ja/en）
- [ ] 密度三档 / 字号四档 / 圆角三档 / 阴影三档各自生效且联动（本轮仅基础机制，档位 UI 未接入）
- [ ] 用户自选背景任意目录图片可生效；路径失效 → 纯色回退且设置项保留（本轮仅模型层保障，渲染层 Round 5）
- [ ] 旧主题（ukiyoe 等）切换无视觉回归（令牌迁移值与原值一致）
- [ ] prefers-reduced-motion 下动效禁用

## 9. 明确声明

1. **未执行** commit / push / PR / 创建分支；`origin pushurl` 保持 `DISABLED`，`push.default` 保持 `nothing`；HEAD 未变。
2. **未运行** `npm install` / `npm ci`，未新增任何 npm 依赖；`npm run test:run` 触发的 `npm rebuild better-sqlite3` 为既有脚本（原生模块重编译，非新增依赖）。
3. **未生成任何正式视觉资产**：未批量生成/绘制图片、SVG、Logo、背景、默认封面或插图；tokens.css 全部颜色/尺寸为中性临时候选值（与既有页面当前值一致，零回归），最终美术风格须等 Style Gate 用户确认。
4. **未创建任何备份**（未复制项目文件）；回退机制为文件级精确反向修改（设计报告 §14）。
5. **未修改真实数据库**：`SaveData/database.db` 指纹前后完全一致。
6. 全量测试 0 失败；如有失败本报告会如实列出（当前无）。
