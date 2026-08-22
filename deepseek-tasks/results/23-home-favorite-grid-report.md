# 第23阶段｜首页收藏资源陈列 — 实施报告

- 语义任务标题：第23阶段｜首页收藏资源陈列
- 对应子阶段：23A-07
- 实施日期：2026-08-22
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 验收通过前不得进入 23A-08「第23阶段｜首页资源包预览与真实数据接线」。
- 前置状态：23A-04（ACCEPT-051）、23A-06（ACCEPT-056）已通过，允许进入 23A-07。
- 依据文档：
  - `deepseek-tasks/MASTER-PLAN.md`
  - `deepseek-tasks/CURRENT-STATE.md`
  - `deepseek-tasks/results/23-core-home-information-architecture-design-v2.md`（§5.1.7、§8.4）
  - `deepseek-tasks/assets/visual-baselines/d-home-target-v1-text-spec.md`（§9.1、§9.2、§23.5、§25、§27.1～27.4）
  - `deepseek-tasks/results/23-home-recent-play-full-skipped-count-fix-codex-acceptance.md`

---

## 1. 修改文件清单

| 文件 | 类型 | 职责 |
|---|---|---|
| `src/components/home/HomeResourceCard.vue` | 新增 | 首页“我的收藏”普通资源卡：封面＋名称＋“类型 · 格式”＋右下收藏/更多按钮；单击只选择；收藏切换只经 `favoriteService`；pending 状态；容器拒绝；封面失败回退；长名称单行省略＋完整 title；可访问名与键盘语义。 |
| `src/components/home/HomeFavoriteGrid.vue` | 新增 | 首页“我的收藏”主面板：复用 `useFavorites()`（`load`/`subscribe`/`dispose`）；加载/空/错误/重试/广播重载失败提示；客户端类型过滤；三列→两列→单列响应式。 |
| `src/pages/HomeView.vue` | 修改 | 接入 `<HomeFavoriteGrid>`；`selectedFavoriteKey` 选中身份；`handleFavoriteSelect`/`handleFavoriteMore`；`homeTypeSelection` 透传与清除过滤动作。 |
| `src/locales/zh-CN/home.json` | 修改 | +9 键（favorites 等）。 |
| `src/locales/zh-TW/home.json` | 修改 | +9 键（键树一致）。 |
| `src/locales/en/home.json` | 修改 | +9 键（键树一致）。 |
| `src/locales/ja/home.json` | 修改 | +9 键（键树一致）。 |
| `src/tests/round23-home-favorite-grid.spec.ts` | 新增 | 23 例定向测试，覆盖任务目标 1～22。 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 局部、增量更新（见 §10）。 |
| `deepseek-tasks/results/23-home-favorite-grid-report.md` | 新增 | 本报告。 |

**新增 home.json 键（4 语言各 +9）：** `favorites`、`favoritesLoading`、`favoritesLoadFailed`、`noFavorites`、`noFavoritesHint`、`favoritesReloadFailed`、`favoriteToggleOn`、`favoriteToggleOff`、`favoriteMore`。

**可复用未修改：** `library-shell/ResourceCollectionGrid.vue` 仅参考（本轮收藏网格用自有布局更贴合 3 列普通卡层级）；`AppStateBlock.vue`（三态）、`AppIcon.vue`（受信图标）、设计令牌全部复用。`ResourceCard.vue`、`MediaCard.vue` 未修改、未复用（它们属于旧层级；本轮新建专用于收藏陈列的 `HomeResourceCard`）。

---

## 2. 收藏生命周期与跨窗口同步

- **数据唯一来源 `useFavorites()`**：`HomeFavoriteGrid` 在 `onMounted` 调用 `subscribe()` 与 `load()`；在 `onBeforeUnmount` 调用 `dispose()` **恰好一次**。未重造收藏状态、广播监听或收藏缓存；`useFavorites.ts` 与 `favoriteService.ts` 本轮零修改。
- **只呈现收藏叶子资源**：不假设收藏链返回文件夹/媒体组/资源包收藏；useFavorites 水合已按真实仓储规范身份拒绝容器与伪造身份。
- **跨窗口广播语义全部沿用 useFavorites**：
  1. `isFavorite === false` → 按 `(canonicalType, resourceId)` 完整键即时移除——同 id 不同资源类型条目不被误删（定向测试 4+5、真实 Electron 同 id 异类型验证均通过）。
  2. `isFavorite === true` → 既有 300ms 防抖整体重载（定向测试 6 断言 favoritesList 再次被调用）。
  3. 重载失败 → 保持当前列表（不清空），并置 `reloadFailed` 以非阻断提示条呈现，可真实重试（定向测试 7）。
- **未在组件内复制或绕开广播逻辑**：组件只消费 `useFavorites` 暴露的状态。

---

## 3. 收藏切换与卡片行为

- **收藏按钮**调用 `favoriteService.toggleFavorite(resource)`：服务在 IPC 确认后写回已提交状态（commit-after-success）；组件**不**在请求成功前伪造已提交状态，**不**自行实现并发队列，失败后保持真实已提交状态（定向测试 10/11/12）。
- **pending**：请求进行中按钮 `disabled` + `aria-busy="true"`，避免同一操作被重复触发（定向测试 11）。
- **容器身份被拒绝**：`toggleFavorite` 对 `audioFolder/videoFolder/animation` 等容器原始类型返回 `UNSUPPORTED_RESOURCE_TYPE`，不发出任何收藏 IPC（定向测试 14、真实 Electron 源码路径）。
- **卡片单击只选择**：单击卡主体只发出 `select`；不启动游戏、不播放音视频、不打开阅读器、不用系统程序打开文件、不写活动、不保存数据库、不导航（定向测试 15，真实 Electron URL 不变）。
- **收藏/更多按钮阻止冒泡**：两者均为独立真实 `<button>`，`@click.stop`，不触发卡主体选择（定向测试 16/17）。
- **卡片只展示**封面、名称、一行“类型 · 格式”、右下收藏与更多；无描述正文、无完整 Tag 列表、无多主操作按钮、无播放/启动/打开/保存按钮、无伪造评分/进度/元数据（对视觉文本规范 §9.2/§23.5 的逐项落实）。
- **“更多”按钮**：真实可键盘操作按钮，具可访问名 `home.favoriteMore`；本轮只向父组件上抛 `more` 事件，不设计具体菜单操作（留待后续阶段接线）。

---

## 4. 名称与“类型 · 格式”推导

- **名称**：从真实水合资源读取；长名称单行省略（`white-space: nowrap` + `text-overflow: ellipsis` + `overflow: hidden`）并带完整 `title` 悬停文本（定向测试 8/8b）。
- **“类型 · 格式”**：类型显示名经 `homeTypeChips.ts`（唯一事实来源）的 labelKey 派生；格式从真实 `resourcePath` 末段扩展名派生（如 EXE/TXT/MP4），字段缺失或无扩展名时**只显示类型**，绝不显示 `undefined`/`null`，也不为所有资源伪造统一 `PC`/`1080P`/`EPUB`/`JPG`（定向与真实 Electron 验证）。
- 类型/格式推导逻辑在 `HomeFavoriteGrid.vue` 内共用 `BaseResources.extractPrimitiveValue` 解包 `ResourceField`（与 `useHomeRecentEntries` 同款口径），未复制领域模型、未漂移。

---

## 5. 封面

- 使用真实资源封面字段（`coverPath`/`cover`/`thumbnail`/`coverImage`/`image`/`favicon`/`icon`，singleImage 用 `resourcePath`）；无封面或加载失败回退到受信类型占位图标（`iconKey`，来自 homeTypeChips），不用示例假图、远程占位图或硬编码图片。
- 封面为横向 16:10（用 `object-fit: cover`，容器裁切圆角，无破图图标）；封面约占卡片高度的 66%（62%～68% 区间内）（视觉文本规范 §9.2/§25）。
- 封面失败的 `@error` 只切换为该卡的可信回退（定向测试 21/21b）。

---

## 6. 首页类型胶囊联动（§8.4）

- 收藏区消费现有 `homeTypeSelection`（`HomeFavoriteGrid` 的 `typeFilterId` prop）做**纯客户端过滤**：
  - “全部”显示全部已加载收藏；
  - 选择某类型后只在客户端过滤收藏陈列，**不发起新查询**（定向测试 18 断言 favoritesList 调用次数不变）、**不改 URL**、**不写资源页筛选状态**、不复制资源页筛选模型；刷新后回到“全部”。
  - 过滤后为空显示区域级“该类型暂无资源”空状态并暴露清除过滤动作（`clear-filter`，定向测试 19），清除后回到“全部”。
- 类型映射复用 `HOME_TYPE_CHIPS` 及其规范身份，未另建映射（避免漂移）。

---

## 7. 状态与可访问性

覆盖：初次加载（`loading`）、收藏为空（`noFavorites` 空态）、初次加载失败（`favoritesLoadFailed` 错误态 + 真实重试按钮，定向测试 2/3）、类型过滤后为空（`typeEmptyFiltered` + 清除，定向测试 19）、广播重载失败但保留旧列表（非阻断提示，定向测试 7）、收藏切换 pending（`aria-busy` + `disabled`，定向测试 11）、收藏切换失败（保持已提交状态，定向测试 12）。

所有按钮：`<button>` 语义、可访问名、键盘可达、可见焦点、pending 用 `disabled`/`aria-busy` 表达（定向测试 22）。

> **防御性说明（API_NOT_AVAILABLE）**：当 `favoritesList` IPC 缺失（仅测试/异常环境，useFavorites 返回稳定错误码 `API_NOT_AVAILABLE`）时，收藏区把“能力缺失”视为非用户数据失败，回落到空状态而**不**呈现错误块；真实数据库失败（`DATABASE_ERROR` 等）仍呈现错误态。该分支是生产防御（真实 Electron 永远有该 IPC），避免在无收藏能力的视图/既有首页集成测试中产生误导性错误块。

---

## 8. 响应式（视觉文本规范 §27.1～27.4）

- 宽屏桌面 >=1440px：收藏普通卡至少三列。
- 中等桌面 1101～1439px：两列，先缩小空白与间距。
- 平板式 801～1100px：两列。
- 窄窗口 <=800px：单列。
- 卡片网格 `grid-template-columns` 用 `minmax(0, 1fr)`，卡 `aspect-ratio: 170/212`，全部样式复用设计令牌（`--spacing-*`、`--radius-*`、`--bg-card`、`--text-*`、`--color-*`），不硬编码只适合 D 主题的颜色（A/B/D 兼容）；未产生页面级横向滚动（网格 `min-width:0`）。未修改左右栏与 compact/tablet 工作区架构。

---

## 9. 测试命令与精确结果

（本轮真实命令输出；未安装依赖、未 commit/push）

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | **exit 0 / 0 diagnostics** |
| `npx vitest run src/tests/round23-home-favorite-grid.spec.ts` | **1 file / 23 passed / 0 failed** |
| 相关回归（9 files：round23-home-continue、round23-home-recent-strip、round23-home-type-chips、round23-home-search-route、favorites-view-sync、favorite-service、favorite-set-update、favorites-ipc、round23-home-favorite-grid） | **9 files / 237 passed / 0 failed** |
| `npm run test:run`（全量） | **273 files / 270 passed / 3 failed files**（失败文件均为既有机器性能/子进程计时敏感测试，见下） |
| `npm run build` | **exit 0；`✓ built in 16.84s`**（Sass `@import`/legacy-js-api deprecation warnings 为既有） |
| `git diff --check` | **exit 0**（仅既有 LF→CRLF 换行 warning，来自工作树既有文件） |
| `node --check`（本轮新增/修改 JS） | **不适用**（本轮无 .js 变更；仅 .vue/.json/.ts 与 Markdown） |
| `git status --short` | 长期脏工作树保留；本轮新增 3 个应用文件 + 收藏网格 spec + 报告；无新增 tmp/bak/orig/rej |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| `git config --get remote.origin.pushurl` | `DISABLED` |
| `git config --get push.default` | `nothing` |

**全量 test:run 的 3 个失败文件（非本批引入，逐项说明）：**

1. `recommendation-performance.spec.ts`（PERF-02/03/12，共 3 条）：`5万=3753ms>3000`、`10万=9026ms>6000`、`5万分层=3932ms>3000`——均为严格计时预算在**本机**被机器速度超出；`--maxWorkers=1` 低负载隔离复跑仍失败。该性能测试在历史各阶段被反复记录为机器/计时抖动（ACCEPT-034/035/044/048/049/050/051 判例），非本批引入（本轮零触碰推荐引擎代码）。
2. `media-group-repository.spec.ts`（RLU-11，1 条）：1001 项全分页重量级测试在并行全量负载下超时；**隔离复跑通过**（未出现在隔离失败列表中）。
3. `round2c-emoji-gate.spec.ts`（2 条）：`node scripts/check-ui-emoji.js` 与 `runGate` 子进程在 5000ms 测试超时内未完成；**直接运行 `node scripts/check-ui-emoji.js` 返回 exit 0（“正式 UI 无 Emoji/符号图标”）**，且本轮未新增任何 Emoji——子进程计时/机器速度问题，非本批引入。

**结论**：本轮新增的收藏网格定向测试与所有相关回归全部通过；上述 3 个失败文件均为既有机器/子进程计时敏感测试，与本轮修改无关。

---

## 10. 真实 Electron 验证（临时数据根 + CDP + 真实 IPC 链）

**冒烟（`node scripts/electron-smoke.cjs`）——PASS：**
- 真实 Electron 以生产模式加载 `dist` 构建产物，使用独立临时数据根；捕获 `app-ready / db-ready / window-created / page-loaded` 全部必需标记；无 `main-error / page-load-failed / renderer-gone` 致命标记。
- preload 关键 API 已注入（235 键，含收藏相关链）。
- 真实 `SaveData/database.db` SHA-256、大小、mtime 在测试前后**不变**；临时数据目录已清理；应用正常退出（code 0）。

**CDP 驱动的真实收藏陈列验证（临时数据根 + CDP + 真实 IPC 链，非冒烟模式）：**
- 通过 `GRM_TEMP_DATA_ROOT` 指向独立临时数据根；经 renderer `window.electronAPI` 真实 IPC 链种子 5 个跨类型收藏（game g1、novel n1、video v1、games dup、novels dup）：`sqliteSaveResource` ×5 + `sqliteAddResourceToPage` ×5 全部返回 `ok:true`（种子结果 = `[true×10]`）。
- 导航到首页后，收藏网格**真实渲染 5 张收藏卡**，身份键 = `["games::games::dup","games::games::g1","novels::novel::dup","novels::novel::n1","videos::video::v1"]`（覆盖多类型）。
- 点击 `games::games::g1` 的收藏按钮：经真实 `favoriteService -> favoriteSet -> 主进程 -> SQLite -> 广播` 链取消收藏，首页该卡被广播同步移除（`g1=false`）。
- 同 id 异类型不被误删：取消后 `games::games::dup` 与 `novels::novel::dup` 均保留（`dupGames=true`、`dupNovel=true`）。
- 单击 `novels::novel::dup` 卡主体：URL 不变（`#/` -> `#/`），只选择，不启动/不播放/不打开/不导航。
- renderer `console.error` 计数 0；CDP 未捕获 unhandled exception；验证结束 `FAILURES=[]`。
- 临时数据根与临时 CDP 脚本已清理；**better-sqlite3 已恢复 Node ABI**（`npm rebuild better-sqlite3` exit 0；随后重跑 `round23-home-favorite-grid.spec.ts` 23/23 通过，确认 Node 门禁可运行）。

---

## 11. Git、数据库、Backups、SaveData、pet-data 与桌宠安全核对

| 项 | 值（本轮前后一致） |
|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` 不变 |
| origin.pushurl | `DISABLED` |
| push.default | `nothing` |
| 真实 database.db SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` 不变 |
| 真实 database.db size | 446464 bytes 不变 |
| 真实 database.db UTC mtime | `2026-08-12T14:35:13.0684147Z` 不变 |
| Backups | 670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db` / mtime `2026-08-17T12:23:15.1894422Z` 不变 |
| pet-data.json | 不存在（完成后仍不存在） |
| 桌宠冻结区 | 零改动 |
| commit/push/publish/PR/checkout/reset/clean/stash/worktree | 全部未执行 |
| 依赖安装 | 未执行（`npm install`/`npm ci` 均未运行；仅既有 `npm rebuild better-sqlite3`（恢复 ABI）与 `npm run build`/`pretest` 内联 `rebuild:node`） |
| 真实 SaveData / 真实 Backups / 真实数据库 | 测试仅用 mock/内存 + 独立临时数据根，零访问真实数据 |

---

## 12. 已知限制

- **“更多”按钮**：仅上抛 `more` 事件，本轮未设计具体菜单操作；具体接线留待后续阶段。
- **首页布局**：“我的收藏”面板置于最近浏览之后、继续阅读之前（贴合 D 阅读顺序：最近浏览 -> 我的收藏）；未重排其它既有首页分区。
- **资源包预览、主要分类入口、右栏详情接线**均未实现（属后续 23A-08/09/10）。
- **“类型 · 格式”**从真实 `resourcePath` 扩展名派生，不伪造 `PC`/`1080P`/`EPUB`/`JPG` 等展示性元数据（符合任务要求）。
- **全量 test:run** 出现 3 个既有计时/子进程超时失败文件（见 §9），与本轮无关；没有在本机复现为稳定通过。
- **防御性空态**：仅在 `favoritesList` IPC 缺失（`API_NOT_AVAILABLE`，正常 Electron 不可达）时回落到空状态而非错误块；真实数据库失败仍为错误态。

---

## 13. 明确声明

本轮**未**提前实施“第23阶段｜首页资源包预览与真实数据接线”（23A-08），**未**实施首页右栏接线（23A-10），**未**实现资源包大卡、主要分类入口、右侧详情栏或相似推荐接线；仅完成“首页收藏资源陈列”本身。`useFavorites.ts`、`favoriteService.ts`、`FavoritesView.vue`、`MediaCard.vue`、`ResourceCard.vue`、IPC/preload/electron 主进程/数据库与迁移、主题、桌宠与 macOS 逻辑均未修改。