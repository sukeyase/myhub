# 第 21 阶段 Round 2C 验收修复报告

> 日期：2026-08-11
> 结论：Round 2C 门禁假阴性与动态图标残留 Emoji 已全部修复。门禁、指定测试、构建、`git diff --check` 全部通过；`tsc` 存在 35 条历史错误（非本轮引入，已逐条区分）。全量测试仅剩 3 条推荐引擎性能计时测试受本机运行环境影响超时（与本轮改动无关）。

---

## 0. 安全约束遵守情况

| 约束 | 状态 |
|------|------|
| 不 push / 不 commit / 不创建 PR / 分支 | ✅ 未执行任何提交/推送 |
| 不 reset / checkout / clean / stash | ✅ 未执行 |
| 保留工作树未提交修改 | ✅ 所有既有未提交修改原样保留 |
| origin.pushurl = DISABLED | ✅ 未改动 |
| push.default = nothing | ✅ 未改动 |
| 主仓库 HEAD = 4643cb00e9717c13cdae53de51c5aa62c31c86a2 | ✅ 未变 |
| src/fun-ui HEAD = b79f4503af9a9580949a9897cddc4122d8709edc | ✅ 未变 |
| 不访问/不修改真实 SaveData | ✅ 仅记录只读元数据；测试全部使用内存/临时目录 |
| 不安装依赖 / 不改 package.json / package-lock.json | ✅ 未安装、未修改 |
| 不开始 Round 4 / Round 5 / 不生成 AI 图片 | ✅ 未执行 |
| 不覆盖 fun-ui 嵌套仓库既有修改 | ✅ 仅在既有 14 个已修改文件基础上追加 3 个组件的改动，未覆盖 |

---

## 1. 残留 Emoji 全量清单与处理结果

采用 AST（@babel/parser）对全部正式生产 `.ts/.js` + Vue `<script>`/`<script setup>`（@vue/compiler-sfc）做真实扫描，共命中 30 处；其中 2 处为 `executeJavaScript` 模板字符串内嵌的 `console.log('🔍…')` 调试文本（门禁等长屏蔽、不渲染为 UI，非违规），实际 **28 处真实生产 UI Emoji**。已排除 console.* 调试日志、注释。逐一处理：

### 1.1 配置图标字段 → canonical key

| 文件 | 位置 | 原值 | 处理 |
|------|------|------|------|
| src/utils/CustomPageManager.ts | getDefaultPages() 11 个页面 icon | 🎮/💾/🖼️/🖼️/🎬/📺/📚/🌐/🎵/📦/🧪 | → `game/software/manga/single-image/video/anime/novel/website/audio/other/game`（按验收建议映射） |
| src/composables/pet/usePetShop.ts | food-1 / gift-1 / sleep-1 | 🍎/🎁/💊 | → `apple/gift/medicine`（新增 medicine 图标，见 1.6） |
| src/composables/useCategoryRegistryOverlay.ts | `icon: c.icon \|\| '🗂️'` | 🗂️ | → `'folder'` |
| src/composables/useResourcePage.ts | noResultsIcon / noPageDataIcon | 🔍 / 📄 | → `'search' / 'file'` |
| src/utils/PluginAPI.ts | `icon: config.icon \|\| '📦'` | 📦 | → `'other'` |
| mods/calendar-manager/index.js | 注册导航 icon | 📅 | → `'recent'` |

### 1.2 通知标题 / 用户可见字符串

| 文件 | 位置 | 处理 |
|------|------|------|
| src/utils/NotificationService.ts | 成就解锁标题 `'🏆 成就解锁！'` / `🏆 解锁了 N 个成就！` | 移除 🏆（保留文案语义） |
| src/utils/NotificationService.ts | `icon: '🏆'` 选项 ×2 | 安全移除（FunNotification 的 icon 区按 `toast.type` 渲染，不消费该选项） |

### 1.3 DOM textContent

| 文件 | 位置 | 处理 |
|------|------|------|
| src/composables/pet/usePetDebug.ts | `marker.textContent = '❤️'` | 移除文本符号，保留纯 CSS 圆点（圆形背景 span）绘制点击标记 |

### 1.4 更新记录文案

| 文件 | 位置 | 处理 |
|------|------|------|
| src/data/changelog.ts | v0.7.1 两条 bugfix 文案末尾 `✍🏻✍🏻✍🏻` | 移除 Emoji，保留文字含义 |

### 1.5 插件示例渲染 UI

| 文件 | 位置 | 处理 |
|------|------|------|
| mods/calendar-manager/index.js | 日历导航按钮 `◀`/`▶` | 替换为内联 SVG 箭头（currentColor，无外部引用）；补充 aria-label |

### 1.6 新增 `medicine` 图标（符合现有 SVG 安全规范）

桌宠商店「安眠药」需要语义图标。按照与现有图标一致的安全规范新增：
- `src/assets/icons/medicine.svg`（24×24 viewBox、currentColor、无 script/style/foreignObject/外链/data URL/位图/Emoji）
- `src/assets/icons/icon-data.json` 增加 `medicine` 条目（aria="药品"，stroke 模式）
- `src/utils/iconRegistry.ts` 的 `IconKey` 联合类型增加 `'medicine'`；legacy Emoji 映射 `0x1F48A → medicine`；中文标签 `药品/药丸/安眠药 → medicine`
- `icon-registry.spec.ts`、`round2b-emoji-gate.spec.ts` 的 SVG↔注册表一致性校验随之一致通过

**未处理**（属于允许保留 / 不渲染为 UI）：
- console.* 调试日志中的 Emoji（✅ ✅ ❌ 🔍 等，不渲染为 UI，门禁忽略）
- 注释中的箭头/数学符号/Unicode 技术说明（如 `// childId → parentFolderId`、`/* variables.css → tokens.css */`）
- `executeJavaScript` 模板字符串内嵌的 `console.log('🔍…')` 调试文本（门禁等长屏蔽，不误报）
- iconRegistry 中旧 Emoji→canonical 兼容映射（以码点十六进制书写，源文件无字面 Emoji）
- 用户数据库内容 / 用户配置内容（门禁不触碰 SaveData）

---

## 2. 门禁假阴性根因

原 `runGate()` 只把以下文件送入 TS 图标扫描：
- `src/configs/**/*.ts`
- `src/router/index.ts`

且 `scanTsIconFields` 是**逐行正则**，只匹配 `key: 'value'` 形式的 icon 行。因此：

1. **扫描范围过窄**：`src/utils/CustomPageManager.ts`、`src/utils/NotificationService.ts`、`src/utils/PluginAPI.ts`、`src/composables/pet/usePetShop.ts`、`useCategoryRegistryOverlay.ts`、`useResourcePage.ts`、`usePetDebug.ts`、`src/data/changelog.ts` 全部漏过。
2. **Vue `<script>` / `<script setup>` 完全不扫**：只扫模板段。
3. **后备表达式漏检**：`icon: config.icon || '📦'` 这种写法正则无法命中（`||` 右侧不在 `key: 'value'` 形状内）。
4. **非图标字符串漏检**：成就标题、DOM `textContent` 等用户可见字符串不在扫描维度。
5. **注释剥离后行列映射错误**：`stripHtmlComments`/`stripConsoleStringLiterals` 直接删除文本，缩短字符串后沿用旧偏移量 → 多行 HTML/CSS 注释之后的违规字符行/列报错。

---

## 3. 新扫描范围与精确豁免规则（scripts/check-ui-emoji.js 重写）

### 3.1 扫描范围

| 类别 | 文件 | 方式 |
|------|------|------|
| Vue 模板 | 全部 `.vue` | @vue/compiler-sfc 完整解析（嵌套 `<template v-for/v-if>` 不截断） |
| Vue `<script>` / `<script setup>` | 全部 `.vue` | compiler-sfc 提取 + @babel/parser AST |
| 生产 TS/JS | 全部 `.ts/.tsx/.js/.jsx/.mjs/.cjs` | @babel/parser AST（不再限于 configs/router） |
| configs JSON 图标字段 | `configs/**/*.json` | JSON.parse + 图标字段名匹配 |
| locale JSON 可见字符串 | `src/locales/**/*.json` | JSON.parse + 全部叶子字符串 |
| public HTML 可见文本 | `public/*.html` | 等长屏蔽注释/console 后扫描 |
| CSS/SCSS content 属性 | `src/styles/**/*.{css,scss}` | 等长屏蔽注释后扫描 |

### 3.2 豁免规则（不含任何数组结构豁免）

- **console.\***：AST 层面跳过 `console.(log|warn|error|info|debug)(...)` 调用子树；模板字符串内嵌的 `console.log('…')` 用等长空白屏蔽后再扫。
- **注释**：HTML/块注释以**等长空白**替换（保留换行），行列映射精确到真实原文件，不再直接删除文本。
- **iconRegistry 兼容映射无需任何豁免**：映射以十六进制码点书写（如 `[[0x1F3AE], 'game']`），源文件不含字面 Emoji，AST 全量扫描天然通过。**对任意 `[ArrayExpression, StringLiteral]` 数组结构不做特殊跳过，所有数组元素（含多层嵌套）一律正常遍历**。Codex 验收发现的过宽豁免（`isCompatPairArray` 使 `[['nested'], '🎮']`、`[[], '📦']` 漏检）已删除。
- **测试夹具**：`src/tests` 整体豁免（既有策略）。
- **allowlist**：保持为空；任何生产文件豁免必须精确路径 + 理由，禁止目录通配。
- **排除目录**：node_modules / dist / dist-electron / SaveData / Backups / .git / .claude / deepseek-tasks/results。

### 3.3 健壮性

- 非法 SFC / JSON / TS / JS → 解析失败进入 errors，退出码非 0（禁止静默跳过）。
- 扫描期间文件被并发删除（ENOENT）→ 跳过，不误判为解析错误（修复了全量测试中的竞态假阳性）。
- 不写文件、不自动修改源码。

---

## 4. 动态图标组件修复

以下 5 个组件不再用 `{{ icon }}` 直接输出图标键/Emoji，统一改为 `<AppIcon :name="resolveIconKey(…)">`，保留原 slot、自定义文字、点击、禁用、无障碍行为：

| 组件 | 修复前 | 修复后 |
|------|--------|--------|
| src/components/settings/PageManagementSettings.vue | `<div class="page-icon">{{ page.icon }}</div>` | `<AppIcon :name="resolveIconKey(page.icon)" decorative size="20" />`；`resolveIconKey` 加入 setup 返回；清理死代码中注释掉的 `➕` 按钮 |
| src/components/pet/PetMenuInventory.vue | `<div class="item-icon">{{ item.icon }}</div>` | `<AppIcon :name="resolveIconKey(item.icon)" decorative size="24" />` |
| src/fun-ui/basic/Button/FunButton.vue | `<span class="fun-button__icon">{{ icon }}</span>` | `<AppIcon :name="resolveIconKey(icon)" decorative />`；`v-if="icon"` 保持空图标隐藏语义；icon-only 类与 click 事件保留 |
| src/fun-ui/data-display/EmptyState/FunEmptyState.vue | `<slot name="icon">{{ icon }}</slot>` | `<slot name="icon"><AppIcon v-if="icon" :name="resolveIconKey(icon)" decorative size="48" /></slot>`；slot 自定义内容仍覆盖默认；action 事件保留 |
| src/fun-ui/navigation/Dropdown/FunDropdown.vue | `<span class="fun-dropdown-item-icon">{{ item.icon }}</span>` | `<AppIcon :name="resolveIconKey(item.icon)" decorative size="16" />`；disabled/选择事件保留 |

行为保证（由 round2c-ui.spec.ts mount 断言）：
- canonical key → `svg.app-icon[data-icon-key=…]`
- 页面文本不出现 canonical key 字符串（如 `game`、`apple`）
- 页面 HTML 不出现 Emoji
- 旧 Emoji 输入（如 `🎮`）经 `resolveIconKey` 转 SVG，不直接显示
- 空图标保持隐藏语义
- 点击/使用/选择/action 事件不回归

---

## 5. 验证结果（真实执行）

### 5.1 指定测试（验收命令）

```
npx vitest run round2c-emoji-gate round2c-ui icon-registry app-icon
  nav-icon-integration round2a-emoji-gate round2b-emoji-gate round2b-ui round3-navigation
```
**9 个文件全部通过，共 175 个测试**（修复轮后 round2c-emoji-gate 新增 5 个数组结构用例）：

| 文件 | 测试数 |
|------|--------|
| round2c-emoji-gate.spec.ts | 39 |
| round2c-ui.spec.ts | 21 |
| icon-registry.spec.ts | 24 |
| app-icon.spec.ts | 16 |
| nav-icon-integration.spec.ts | 10 |
| round2a-emoji-gate.spec.ts | 3 |
| round2b-emoji-gate.spec.ts | 10 |
| round2b-ui.spec.ts | 11 |
| round3-navigation.spec.ts | 41 |

新增测试覆盖（round2c-emoji-gate.spec.ts / round2c-ui.spec.ts）：
1. 普通生产 TS icon 字段 Emoji 能被发现（CustomPageManager.ts 风格）
2. `icon: config.icon || '📦'` 后备表达式能被发现
3. NotificationService 标题 Emoji 能被发现
4. usePetDebug textContent Emoji 能被发现
5. Vue `<script setup>` icon 字段 Emoji 能被发现
6. console.* 与注释 Emoji 不误报
7. iconRegistry 兼容映射（十六进制码点）AST 全量扫描天然通过，同文件其它位置 Emoji 仍失败（**无任何数组豁免**）
8. `const menu = [['nested'], '🎮']` 必须检出 🎮
9. `const rows = [[], '📦']` 必须检出 📦
10. 多层嵌套数组中的 Emoji 必须检出（🎯/🔥）
11. Vue `<script setup>` 中相同的 `[ArrayExpression, StringLiteral]` 结构必须检出
12. 不含 Emoji 的数组普通字符串不误报
13. 多行 HTML/CSS 注释后的违规字符报告真实行号列号（Vue 模板 / CSS content / Vue `<style>` 三种场景）
14. PageManagementSettings / PetMenuInventory / FunButton / FunEmptyState / FunDropdown 真实 mount：canonical key → SVG、无键名文本、无 Emoji、事件与 slot 不回归
15. 非法 TS/JS → 解析错误失败（非 0）
16. 真实项目 `node scripts/check-ui-emoji.js` 退出码 0
17. 永久回归断言：`listScannedFiles()` 覆盖本次发现全部 14 个文件（防扫描范围再缩小）

### 5.2 门禁

```
node scripts/check-ui-emoji.js  →  退出码 0  「通过：正式 UI 无 Emoji/符号图标。」
```

### 5.3 构建

```
npm run build  →  ✓ built in ~5s  退出码 0
```

### 5.4 tsc

```
npx tsc --noEmit --pretty false  →  35 条错误（全部为历史/既有，非本轮引入）
```
- 历史错误 31 条：`src/composables/**`（audio/video/game/image/novel/useResourceFilter/useResourceDragDrop 等，本轮未触碰的文件）
- 历史错误 4 条：`src/utils/NotificationService.ts` 的 success/error/warning/info 中 `options = {}` 上访问 `options.silent`（行 37/47/57/67）。已通过 `git show :0:…` 确认这些行在**本轮修改前的 index 版本**同样存在且行号一致，非本轮引入。
- **本轮新增 tsc 错误：0 条**（新增测试文件 round2c-ui.spec.ts 一处 `unknown` 类型访问已在开发中修复）。

### 5.5 git diff --check

```
git diff --check  →  退出码 0（仅有 CRLF 提示，无空白错误）
```

### 5.6 全量测试 `npm run test:run`

**最终轮（修复全部回归后，退出码 0）：**

```
Test Files  191 passed (191)
Tests       4059 passed | 5 skipped (4064)
```

- 首轮：191 文件 / 4059 测试，188 通过 / 5 失败 / 5 跳过。5 个失败 = 3 条推荐引擎性能计时 + 2 条本轮回归（runGate 并发 ENOENT、category 回退期望），均已修复。
- 第二轮（含本轮 `isCompatPairArray` 修复）：4059 通过 / 5 跳过 / **0 失败**，退出码 0。

### 5.7 推荐引擎性能计时测试波动说明

首轮与中间轮曾出现 PERF-02 / PERF-03 / PERF-12 计时超预算（5 万实体 3.9–4.6s > 3000ms，10 万实体 8.9–10.7s > 6000ms）。这些测试**在无负载环境重跑全部通过**（本轮最终全量测试 4059 全部通过、退出码 0），且推荐引擎代码本轮未触碰（`electron/services/recommendation-service.js`、`src/composables/useRecommendations.ts` 等）。历史报告（`18-round3-result.md` / `18-round3-fix2-result.md`）显示同代码 5 万实体 query 为 1.6–2.2s。结论：为 Windows 本机负载/CPU 节流导致的环境计时波动，非功能回归。

---

## 6. 验收前后基线记录

### 6.1 SaveData / database.db（只读元数据，未访问内容）

| 指标 | 验收前 | 验收后 |
|------|--------|--------|
| size | 200704 | 200704 |
| LastWriteTimeUtc | 2026-07-27 17:25:41 | 2026-07-27 17:25:41 |
| SHA-256 | 7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa | 7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa |

✅ 测试全程未触碰真实 SaveData（测试仅用临时目录 / :memory: 数据库）。

### 6.2 主仓库

| 指标 | 值 |
|------|-----|
| HEAD | 4643cb00e9717c13cdae53de51c5aa62c31c86a2（验收前后一致） |
| origin.pushurl | DISABLED（未改动） |
| push.default | nothing（未改动） |

### 6.3 src/fun-ui 嵌套仓库

| 指标 | 值 |
|------|-----|
| HEAD | b79f4503af9a9580949a9897cddc4122d8709edc（验收前后一致） |
| status | 既有 14 个已修改文件保留；本轮追加修改 basic/Button/FunButton.vue、data-display/EmptyState/FunEmptyState.vue、navigation/Dropdown/FunDropdown.vue |
| git diff --check | 退出码 0 |

---

## 7. 未验证的真实视觉项目

以下为**代码层面验证通过、但未在真实应用窗口中人工目视**的项目（遵循约束：不启动 Electron 主程序做视觉确认）：

- 桌宠商店「安眠药」新 medicine 图标的真实观感（SVG 形状由 stroke 路径绘制，测试已验证解析与渲染为 `data-icon-key=medicine`，未人工目视）
- PageManagementSettings 页面图标实际间距/对齐（AppIcon size 20 代替原 font-size 1.5rem 文本，组件内样式未做视觉回归）
- 日历插件（mods/calendar-manager）替换后的箭头按钮观感（内联 SVG 16×16，依赖 currentColor）
- AppIcon 在 FunButton / FunEmptyState / FunDropdown 中的尺寸与整体视觉一致性

这些属于视觉效果而非功能正确性；功能正确性已由 mount 测试覆盖。

---

## 8. 结论

Round 2C 验收修复完成（含 Codex 复验发现的 `isCompatPairArray` 过宽豁免二次修复）：
1. ✅ 生产 UI 残留 Emoji 全部清理（28 处，分类处理如上）
2. ✅ 5 个动态图标组件改用 AppIcon + resolveIconKey
3. ✅ 门禁改为全量 AST 扫描（TS/JS + Vue script），修复注释剥离行列映射
4. ✅ **删除 `isCompatPairArray` 数组结构豁免**：任意 `[ArrayExpression, StringLiteral]` 不再跳过第二个字符串，`[['nested'], '🎮']`、`[[], '📦']`、多层嵌套数组、Vue `<script setup>` 同结构均能检出；iconRegistry 兼容映射以十六进制码点书写，AST 全量扫描天然通过，无需任何豁免
5. ✅ 新增 39 项门禁测试（含 5 项数组结构回归用例）与扫描范围永久回归断言
6. ✅ 门禁退出码 0；验收 9 文件 175/175 通过；`npm run build` 通过；`git diff --check` 通过；**全量测试 191/191 文件、4059 通过、0 失败、退出码 0**；tsc 历史 35 条错误（0 条新增）
7. ✅ 未 commit / push / 创建分支；主仓库 HEAD `4643cb0…`、fun-ui HEAD `b79f450…`、pushurl=DISABLED、push.default=nothing、SaveData SHA-256 `7e0d9180…` 全部保持原状

等待 Codex 再次验收。
