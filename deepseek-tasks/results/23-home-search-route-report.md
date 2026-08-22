# 第23阶段｜首页搜索入口与规范搜索路由接线 — 实施报告

- 设计内部 ID：23A-02（仅文档定位用，对外标题使用上面的语义化标题）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 验收通过前不得开始 23A-03「首页资源类型导航映射与溢出菜单」。
- 实施依据：`deepseek-tasks/results/23-core-home-information-architecture-design-v2.md` §5.1.2（PLAN-041-v2，已由 ACCEPT-047 验收通过）。
- 实施日期：2026-08-21

---

## 1. 目标与范围

本批只实现首页搜索入口与规范搜索路由接线：首页中央内容区新增全局搜索输入框 + 提交按钮，
提交后由 `useHomeSearchNavigation` 唯一实现关键词清洗、规范路由构造（`buildSearchLocation({ keyword })`）
与导航失败处理，经 `router.push` 导航到规范搜索路由。真正搜索仍由 SearchView 监听 `route.query` 后执行，
首页不复制任何搜索执行链。

严格未做（按任务边界）：类型胶囊、最近浏览、收藏、资源包、右栏、壳层拆分、App 壳层、GenericResourceView 重构。

---

## 2. 实际修改文件（严格白名单）

| 文件 | 操作 |
|---|---|
| `green-resources-manager/src/pages/HomeView.vue` | 修改（接入搜索入口） |
| `green-resources-manager/src/components/home/HomeSearchBar.vue` | 新增 |
| `green-resources-manager/src/composables/useHomeSearchNavigation.ts` | 新增 |
| `green-resources-manager/src/locales/zh-CN/home.json` | 修改（+5 键） |
| `green-resources-manager/src/locales/zh-TW/home.json` | 修改（+5 键） |
| `green-resources-manager/src/locales/en/home.json` | 修改（+5 键） |
| `green-resources-manager/src/locales/ja/home.json` | 修改（+5 键） |
| `green-resources-manager/src/tests/round23-home-search-route.spec.ts` | 新增 |
| `deepseek-tasks/results/23-home-search-route-report.md` | 新增（本文件） |
| `deepseek-tasks/CURRENT-STATE.md` | 修改（状态同步） |

禁止触碰文件（App.vue / GenericResourceView.vue / HomeWorkspaceShell.vue / SearchView.vue /
useGlobalSearch.ts / useNavigation.ts / searchQueryRoute.ts / tagQueryRoute.ts / 路由定义 / 两份 preload /
global.d.ts / electron 主进程 / IPC / 数据库与迁移 / SaveData / 真实 database.db / Backups /
styles/themes / 主题资产 / 图标注册表 / package.json / package-lock.json / tsconfig / vite 配置 /
桌宠冻结区 / 既有性能测试与预算）**零修改**。

---

## 3. 实现细节

### 3.1 新增 `useHomeSearchNavigation.ts`（关键词清洗 + 规范路由 + 失败处理的唯一实现）

- 导出常量 `HOME_SEARCH_KEYWORD_MAX_CODE_UNITS = 128`（与 `buildSearchLocation` 的 128 上限一致）。
- `normalizeKeyword(raw)`：先 `trim`；空 → `{ value: '', truncated: false }`；`length <= 128` 原样返回；
  超过 128 时截断到 128，若第 128 个 code unit 是高代理项（0xD800–0xDBFF）则退到 127，
  绝不产生半个代理对。只做 trim + 长度截断，不为控制字符/Tag 等自造清洗规则。
- `submitKeyword(raw)`：`normalizeKeyword` 后空则不导航；否则
  `const location = buildSearchLocation({ keyword })` → `await router.push(location)`（实参与返回值严格相等，同一引用）。
  `NavigationDuplicated` 静默返回 `duplicated`；其他拒绝被捕获并 `console.warn` 受控警告、返回 `failed`，
  不产生未处理 rejection、不调用 pushHome、不再次导航到 home。
- 依赖注入最小 `HomeSearchRouter` 接口（只声明 `push`），生产传 `this.$router`，测试传 typed mock。
- 零 `any` / `as any` / `unknown as` / `@ts-ignore` / `@ts-nocheck`（用类型谓词 `hasNameProperty` 安全读取拒绝值 name）。

### 3.2 新增 `HomeSearchBar.vue`（纯展示：输入框 + 提交按钮 + Enter + 焦点 + 可访问性）

- 只负责输入框（`maxlength` 长度提示）、提交按钮、键盘 Enter 提交、焦点与可访问性；
  通过 props（`maxLength`/`hint`）与 emits（`submit`）与 HomeView 交互，`defineExpose({ focusInput })` 供恢复焦点。
- 不执行 IPC、不导入 useGlobalSearch、不复制 SearchView 查询/筛选/分页/结果状态、不创建第二个 AppPageHeader。
- 图标使用 `AppIcon name="search"`（受信注册表），无 Emoji；样式使用语义令牌，无硬编码颜色。

### 3.3 修改 `HomeView.vue`

- `#main` 顶部（标题正下方）新增 `<HomeSearchBar ref="searchBarRef" :max-length="homeSearchMaxLength" :hint="searchHint" @submit="handleSearchSubmit" />`。
- `created()` 用 `this.$router`（Options API 既有风格）创建 `useHomeSearchNavigation`，避免无 router 环境产生 inject 警告。
- `handleSearchSubmit(raw)`：空 → 清 hint + 恢复焦点；failed → 显示 `home.searchNavigationFailed` + 恢复焦点；
  navigated/duplicated → 截断时显示 `home.searchLengthLimit`，否则清 hint。

### 3.4 i18n 新增五键（四语言键树一致）

`searchInputLabel` / `searchPlaceholder` / `searchSubmit` / `searchLengthLimit` / `searchNavigationFailed`。

---

## 4. 测试

### 4.1 定向测试（新增 `round23-home-search-route.spec.ts`，22 例全绿）

覆盖任务 1～22：trim、纯空白不导航且不产生空 query、有效中文/日文/Unicode（含代理对）关键词、
128 正常导航、129 截断到 128、代理对边界退到 127、router.push 实参与 buildSearchLocation 返回值严格相等、
不使用 navigateTo('search')、首页 searchQuery IPC 0 次、不导入 useGlobalSearch、重复导航静默、
普通导航拒绝被捕获且不回退 home、无未处理 rejection、HomeView 集成后仍恰好一个 AppPageHeader、
HomeWorkspaceShell header 所有权不变、Enter 与提交按钮同一提交路径、空输入焦点语义、四语言键树一致、
新增源码零类型逃逸、无 Emoji 正式图标。全部 mock router / 内存 i18n / mock electronAPI，不访问真实 SaveData。

真实输出：`npx vitest run src/tests/round23-home-search-route.spec.ts` →
`Test Files 1 passed (1) / Tests 22 passed (22)`，exit 0。

### 4.2 相关回归（6 文件全绿）

`home-workspace-shell.spec.ts` / `round4a-home-search.spec.ts` / `search-query-route.spec.ts` /
`search-view-integration.spec.ts` / `round4a-header-ownership.spec.ts` / `round4b-header-ownership.spec.ts`。
真实输出：`Test Files 6 passed (6) / Tests 83 passed (83)`，exit 0。

---

## 5. 验证结果（本轮真实命令输出）

| 项 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向测试 | 1 file / 22 passed / 0 failed |
| 相关回归 | 6 files / 83 passed / 0 failed |
| `npm run test:run` | **268 files / 5156 passed / 4 skipped / 0 failed**，exit 0（较基线 267 files / 5134 passed / 4 skipped，新增 1 file / 22 passed = 本轮定向测试，无性能计时抖动复现） |
| `npm run build` | exit 0（7.00s，HomeView 独立 chunk 成功） |
| `git diff --check` | exit 0 |
| `node --check` | 不适用（本轮未修改或新增任何 `.js` 源文件，仅 `.ts`/`.vue`/`.json`/`.md`） |
| 临时产物 `*.tmp/*.bak/*.orig/*.rej` | 0 |

---

## 6. 安全门禁

- `git rev-parse HEAD` = `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变，无新提交）。
- `git config --get remote.origin.pushurl` = `DISABLED`；`git config --get push.default` = `nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` /
  446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（三项指纹不变）。
- 应用根 `Backups/`：670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC `2026-08-17T12:23:15.1894422Z`）不变。
- `pet-data.json`：不存在。
- 桌宠冻结区：31 个文件 max mtime `2026-08-14T16:13:35.7844705Z`（早于本轮，零改动）。
- 未 commit / push / publish / PR / reset / checkout / restore / clean / stash / npm install / npm ci。
- 未访问真实 SaveData / 真实 database.db 的任何测试。

---

## 7. 交接

- 状态：**等待 Codex 独立验收**，不自行宣称通过。
- 下一任务（验收通过后）：23A-03「第23阶段｜首页资源类型导航映射与溢出菜单」；本轮不得开始。
- 验收记录：待 Codex 生成。
