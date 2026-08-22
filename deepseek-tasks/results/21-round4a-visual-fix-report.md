# 第 21 阶段 Round 4A 视觉验收修复报告（页头所有权 + 外壳集成测试）

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 4A 视觉验收修复 | **日期**: 2026-08-11
- **范围**: 只修复 Round 4A 遗留的页头所有权问题（App.vue 全局 content-header 与 HomeView/SearchView 自渲染 AppPageHeader 重复）与相关外壳集成测试；不开始 Round 4B，不大规模重构，不制作图片素材
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；嵌套仓库 `src/fun-ui` HEAD `b79f4503af9a9580949a9897cddc4122d8709edc`（未变）
- **安全声明**: 全程未 commit / push / publish / 创建 PR；未 reset / checkout / clean / stash；未创建分支或额外工作树；未覆盖或丢弃用户现有修改；未访问或修改真实 SaveData；未安装/升级依赖，未修改 package.json / package-lock.json；未处理 macOS；未使用 Emoji 作为正式图标；未生成任何图片素材。

---

## 1. 修改摘要

Codex 视觉验收发现：主页和搜索页各出现**两个页头**——App.vue 的全局 `content-header` 与页面组件内自渲染的 `AppPageHeader` 同时显示。本轮：

1. 在 App.vue 新增语义计算属性 `currentViewOwnsHeader`，仅对已迁移到自渲染页头的页面（home / search）返回 true，并据此在全局 `content-header` 上使用 `v-if="!currentViewOwnsHeader"`，从**渲染结构**上消除双页头（不用 CSS 隐藏，不删除整个 content-header）。
2. HomeView 保持且只保留一个 `AppPageHeader`（原有正确，因 App.vue 不再重复而消除重复）。
3. SearchView 的自定义 `search-header` 统一迁移到共享 `AppPageHeader`，并把「修复索引」按钮放入 `AppPageHeader` 的 `actions` 插槽（功能/loading/disabled/事件行为不变）。
4. 新增真实 App.vue 外壳 × 真实 HomeView/SearchView 的页头所有权集成测试。

## 2. 修改文件清单

| 文件 | 状态 | 修改 |
|---|---|---|
| `src/App.vue` | 修改（在工作树既有未提交修改之上增量） | 新增 `currentViewOwnsHeader` 计算属性；全局 `content-header` 加 `v-if="!currentViewOwnsHeader"` |
| `src/pages/SearchView.vue` | 修改（同上） | 自定 `search-header` 迁移到 `AppPageHeader`（title/description/icon 契约 + actions 插槽放修复索引按钮）；删除 `.search-header` 私有样式；import + 注册 AppPageHeader |
| `src/pages/HomeView.vue` | 无本轮改动（保留 Round 4A 已就绪的唯一 AppPageHeader） | —（仅核验） |
| `src/tests/round4a-header-ownership.spec.ts` | 新增 | 3 tests，真实 App.vue 外壳集成测试 |
| `C:\Users\34036\Desktop\codex\GreenResourcesManager\deepseek-tasks\results\21-round4a-visual-fix-tsc-diagnostics.txt` | 新增（外层规定目录） | 本轮 tsc 完整诊断 |

> 上一轮误存于项目内部 `green-resources-manager\deepseek-tasks\results\21-round4a-tsc-diagnostics.txt` 的诊断文件**未删除**（按要求不移动/删除既有内容）；本轮诊断已重新保存到外层规定目录。

## 3. 页头所有权最终规则

```
currentViewOwnsHeader = ($route.name === 'home' || $route.name === 'search')

App.vue 全局 content-header 渲染条件：activeTabIsHome && !currentViewOwnsHeader
  → home / search：不渲染全局 content-header，由页面组件自渲染 AppPageHeader
  → 其他所有尚未迁移页面：继续渲染 App.vue 全局 content-header
```

- 精确命中已迁移页面，**不做模糊字符串匹配**，不隐藏其他页面页头。
- 已迁移页面数量随后续轮次扩展时，只需把对应路由名加入该计算属性。

## 4. HomeView 修复说明

- HomeView 内已有一个且仅有一个 `AppPageHeader`（title=`views.home.name`、description=`views.home.description`、icon=`home`）。
- 本轮未改 HomeView 代码；重复页头的根因在 App.vue 全局 content-header 对 home 仍渲染，已通过 §3 规则在渲染结构上消除。
- 验收要求逐条满足：主页标题只出现一次、说明文字只出现一次、无 CSS 隐藏、无渲染结构重复。

## 5. SearchView 修复说明

- 原自定 `<header class="search-header"><h2>…</h2><p>…</p><button class="search-maintain-btn">…` 整块迁移为：
  ```
  <AppPageHeader :title="$t('search.title')" :description="$t('search.description')" icon="search">
    <template #actions><button class="search-maintain-btn" …/></template>
  </AppPageHeader>
  ```
- 修复索引按钮：放入 `.app-page-header__actions`；保留 `reconciling` loading 文案切换、`:disabled`、`@click="repairIndex"` 原处理链。
- 删除 `.search-header` 私有样式（不再使用），保留 `.search-maintain-btn` 样式（作用于 actions 内按钮，作用域正确）。
- 未改变：搜索逻辑、Tag 递进筛选、索引修复业务逻辑、排序/过滤/推荐、数据库查询、IPC 契约；不使用 Emoji。

## 6. App.vue 兼容策略

- 全局 `content-header` 保留（仅加条件渲染），未删除、未改写 `getCurrentViewTitle/getCurrentViewDescription`。
- 未迁移页面（recent/database/favorites/category-center/…）继续由 App.vue 显示全局页头，行为与修复前一致。
- `activeTabIsHome` 门控不变；`currentViewOwnsHeader` 仅叠加于其上。

## 7. 新增/修改测试及各自真实测试数量

| 文件 | 状态 | 测试数 | 结果 |
|---|---|---|---|
| `src/tests/round4a-header-ownership.spec.ts`（新增） | 3 | 3 passed |
| `src/tests/round4a-home-search.spec.ts`（既有，回归） | 15 | 15 passed |
| `src/tests/search-view-integration.spec.ts`（既有，回归，含 SV-14 错误态 AppStateBlock 断言） | 22 | 22 passed |
| `src/tests/nav-icon-integration.spec.ts`（既有 App.vue 外壳回归） | 10 | 10 passed |
| `src/tests/search-view-tag-placeholder.spec.ts` | 8 | 8 passed |
| `src/tests/app-state-block/app-page-header/app-chip.spec.ts` | 32 | 32 passed |

外壳集成测试覆盖验收点（真实挂载，非字符串源码断言）：
- 主页只有一个可见 `.app-page-header__title`、无 `.content-header`、说明文字全文只出现一次
- 搜索页只有一个可见 `.app-page-header__title`、无 `.content-header`、说明文字全文只出现一次
- `.search-maintain-btn` 位于 `.app-page-header__actions` 内；点击触发 `searchTagReconcile` 并随后刷新 `searchQuery`
- 未迁移页面（database，stub 页）仍显示 App.vue 全局 content-header（标题「本地存档」）
- home → search → database → search 切换时页头所有权正确变化

## 8. 定向测试结果

`round4a-header-ownership + round4a-home-search + search-view-integration + search-view-tag-placeholder + nav-icon-integration + app-state-block + app-page-header + app-chip`
→ **8 files, 90 passed, 0 failed**（exit 0）

## 9. 全量测试结果

- 首轮 `npm run test:run`：196 files / 4106 passed / 5 skipped / **3 failed** —— 3 个失败全部为 `recommendation-performance.spec.ts` 的 PERF-02/03/12 计时超预算（本机并行负载导致，与本轮改动无关；推荐引擎代码本轮未触碰）。
- **单独复跑 `recommendation-performance`：14 passed / 0 failed**（35.52s，预算内）。
- 复跑全量 `npm run test:run`：**196 files, 4109 passed, 5 skipped, 0 failed**（exit 0）。
- 较 Round 4A 基线（195 files / 4106 passed / 5 skipped）：+1 测试文件、+3 断言。

## 10. Build 结果

`npm run build` → **✓ built in 5.08s**（exit 0）。

## 11. TypeScript 结果及新旧错误分类

- 命令：`npx tsc --noEmit --pretty false`，诊断保存至外层 `deepseek-tasks/results/21-round4a-visual-fix-tsc-diagnostics.txt`。
- 首次执行出现 37 条（35 历史 + 2 新增）：2 条新增均在本轮新测试 `round4a-header-ownership.spec.ts`（`api` 局部变量类型声明过严，`readJsonFile` 普通函数与 `platform` 字符串不匹配 `Record<string, ReturnType<typeof vi.fn>>`）。已把 `api` 声明放宽为 `Record<string, any>` 修复。
- 修复后：**35 条**，全部为历史既有 —— `src/composables/**` 31 条 + `src/utils/NotificationService.ts` 4 条（与设计报告 §15 / Round 2C 修复报告 §5.4 基线完全一致）。
- **本轮修改/新增文件新增 tsc 诊断：0 条**（`App.vue / SearchView.vue / round4a-header-ownership.spec.ts / round4a-home-search.spec.ts` 等均无 `error TS`）。

## 12. Emoji 检查结果

`node scripts/check-ui-emoji.js` → 退出码 0，「通过：正式 UI 无 Emoji/符号图标。」（本轮修改文件无 Emoji；round2c-emoji-gate 等门禁回归在全量中通过）

## 13. git diff --check 结果

`git diff --check` → 退出码 0（仅有既存 LF→CRLF warning，非错误；无空白错误）

## 14. HEAD、pushurl、push.default、fun-ui HEAD

| 项 | 值 |
|---|---|
| 主仓库 HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ 未变 |
| remote.origin.pushurl | `DISABLED` ✓ 未动 |
| push.default | `nothing` ✓ 未动 |
| 嵌套仓库 src/fun-ui HEAD | `b79f4503af9a9580949a9897cddc4122d8709edc` ✓ 未变 |

## 15. 数据库测试前后指纹

真实数据库：`green-resources-manager/SaveData/database.db`（仅读取元数据；测试只用 mock electronAPI / 内存路由 / `:memory:` / 临时目录，未通过程序打开）

| 项 | 开始 | 结束 | 结论 |
|---|---|---|---|
| 大小 | 200704 bytes | 200704 bytes | 一致 |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 同 | 一致 |
| SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 同 | 一致 |

## 16. 未验证内容和剩余风险

- **未做真实 Electron 窗口视觉验收**：本环境无法在真实 Windows Electron 窗口截图。页头唯一性已通过真实 App.vue 外壳 DOM 断言证明（只出现一个 `.app-page-header`、无 `.content-header`），但「修复索引按钮在 actions 区内的视觉位置/对齐」等观感项仍需 Codex 在真实窗口人工核对。
- **纯浏览器预览报数据库/搜索错误**：属浏览器无 Electron preload API 的环境差异，非产品缺陷；本轮未伪造数据库或改写 Electron API。
- **推荐引擎性能计时测试（PERF-02/03/12）**：全量首轮因机器负载超时，单独复跑全部通过；属既知环境计时波动，非本轮改动导致。Codex 复验如遇超时，请按既有口径单独复跑该文件。
- **其余未迁移页面**（recent/database/favorites/category-center/资源页/设置页等）仍使用 App.vue 全局页头，属 Round 4B 范围，本轮未迁移。

## 17. 声明

1. **未执行** commit / push / publish / 创建 PR；未创建或切换分支；未 reset / checkout / clean / stash；未创建额外工作树。
2. **未覆盖或丢弃任何用户现有未提交修改**；所有既有工作树改动原样保留。
3. **未访问或修改真实 SaveData/database.db**（指纹前后完全一致）。
4. **未安装/升级依赖**，未修改 package.json / package-lock.json。
5. **未处理 macOS**，未增加 macOS 专用逻辑。
6. **未使用 Emoji 作为正式图标**；未生成/替换任何图片素材。
7. 全量测试 0 failed（含单独复跑的推荐性能文件）；如有失败本报告会如实列出（当前无）。

---

**状态**：Round 4A 视觉验收修复完成。不自行进入 Round 4B，等待 Codex 验收。
