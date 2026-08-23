# 第23阶段|首页右栏基础资源详情 — 实施报告（23A-11）

- 日期：2026-08-23
- 阶段：第23阶段 23A-11|首页右栏基础资源详情
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 前置门禁：用户确认首次私人 GitHub 备份已完成（本机 Git 事实：HEAD 已到 a5d42d90fcc76c5c55edb29fdf5171563e152286；backup remote 指向 sukeyase/resourcemanage.git）；备份状态登记见 §8。

---

## 1. 实际修改文件（白名单内）

| 文件 | 变更类型 | 说明 |
|---|---|---|
| `src/pages/HomeView.vue` | 修改 | 新增右栏基础资源详情归一化辅助（cast-free 判别读取）+ `homeContextDetail` computed + `handleHomeContextTagClick`/`handleHomeContextMore` + 注册 HomeResourceContextContent + 填充 `#right-content` 插槽 |
| `src/components/home/HomeWorkspaceShell.vue` | **未修改** | 既有 `#right-content` 插槽已存在；HomeView 通过 `<template v-if="homeContextDetail" #right-content>` 填充，未改 header 所有权或 AdaptiveWorkspaceShell/工作区契约 |
| `src/components/home/HomeResourceContextContent.vue` | **新增** | 薄组装组件：只读基础详情（封面/名称/类型·平台/评分/Tag）+ 收藏切换 + 安全更多入口外壳 |
| `src/locales/zh-CN/home.json` | 修改 | +5 键（contextRating/contextNoRating/contextTags/contextMore/contextTagClick），键树与其余语言一致 |
| `src/locales/zh-TW/home.json` | 修改 | 同 +5 键（等值译） |
| `src/locales/en/home.json` | 修改 | 同 +5 键（等值译） |
| `src/locales/ja/home.json` | 修改 | 同 +5 键（等值译） |
| `src/tests/round23-home-context-detail.spec.ts` | **新增** | 26 例定向测试（含 HomeView 集成 + 源码门禁） |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 增量更新（见 §8） |

范围外未修改任何文件。未修改 DetailPanel.vue、MediaGroupDetailPanel.vue、ResourceActionHandlers.ts、GenericResourceView.vue、App.vue、useHomeSelection、useDetailPanelState、useWorkspacePanels、AdaptiveWorkspaceShell、Electron/IPC/数据库/迁移/Repository、主题资产、桌宠冻结区、package.json/lock/tsconfig/vite。

---

## 2. 真实字段来源

只消费 HomeView 当前选中的真实 resource 数据与规范 ResourceReference（homeSelection.current.reference，已规范化）。所有字段均为真实来源，缺失一律稳定占位/不渲染，绝不猜造。

| detail 字段 | 真实来源 |
|---|---|
| `reference` | homeSelection.current.reference.reference（权威 ResourceReference，经 createResourceReference/normalizeResourceType 规范化） |
| `name` | 真实资源行 name 字段（favorite 用 resource.name；recent/continue/play/推荐命中用其真实展示名） |
| `cover` | 真实 coverPath/cover/thumbnail/coverImage/image/favicon/icon 候选序列（复用既有列）；单图资源回退 resourcePath；推荐命中用 resourcePayload 真实持久化封面字段 |
| `typeLabelKey`/`iconKey` | 规范身份经 homeTypeChips 唯一映射事实来源派生（不硬编码规范身份字符串） |
| `format`（即“平台”行） | 真实 resourcePath 末段扩展名派生（复用已验证双分隔符 + 转义点号口径）；为空则不显示“类型 · ”尾巴；不伪造 PC/1080P/EPUB/JPG |
| `rating` | 真实资源 rating 字段（BaseResources.extractPrimitiveValue 兼容 ResourceField/裸值/{value}）；非有限正数（0/NaN/Infinity/负数/缺失）→ null |
| `tags` | 真实资源 tags 字段；空白 Tag 净化去重；无 Tag → []（不渲染 Tag 行） |
| `favoritable` | isFavoritableResourceType(canonicalType)（叶子类型白名单；容器不可收藏） |
| `resource` | 真实收藏资源对象（仅 favorite 入口携带），供 favoriteService.toggleFavorite 切换；不携带/不可收藏 → null |

关键点：recent/continue/play 入口由现有组合窄化为展示字段（名称/封面/格式），未携带真实资源对象，因此这些入口的评分/Tag/收藏按钮为稳定占位（不猜造）。评分/Tag 完整真实数据仅在 favorite 入口（携带真实 resource 对象）与 resource 推荐命中（真实 name+tags+resourcePayload）可达。

---

## 3. 收藏与 Tag 路由复用方式

**收藏切换**：只经既有 favoriteService.toggleFavorite(resource)（唯一入口）。组件内维持：
- commit-after-success：IPC 确认后才写回 favState，不提前伪造成功；
- pending 在途 disabled + aria-busy；requestToken 防御门禁，只由发起请求的作用域结束；
- 失败保留原已提交状态（toast 由服务统一发出，不伪造）；
- 同资源广播/防抖重载语义沿用 favoriteService onFavoriteChanged 既有契约，未复制新收藏状态系统。

**Tag 点击**：组件只上抛已净化的 tag 值；HomeView.handleHomeContextTagClick 调用既有 buildTagSearchLocation([value])（内部委托 buildSearchLocation，含 NFC/trim/去空/去控制字符/去重/上限 10）构造规范搜索路由并交给 Vue Router。不在首页执行全局搜索（不调用 searchQuery），不手写搜索 query。空白/非法 Tag 直接 return 不导航。

---

## 4. 危险动作零接线证据

- HomeResourceContextContent.vue 不 import ResourceActionHandlers、DetailPanel、GenericResourceView、useResourceCollection/useResourceEnrichment/saveData；无 launch/terminate/remove/screenshot/folder 动作；无 activityAdd；无 saveData；无 sqliteSaveResource。
- 行为断言（round23-home-context-detail.spec.ts）：选择/展示右栏时 activityAdd 调用 0 次、sqliteSaveResource 0 次。
- 源码门禁断言：HomeResourceContextContent.vue 不含上述危险 handler 引用；HomeView.vue 右栏接线不 import 启动/终止/删除 handler。
- 组件无评分/评论/Tag/元数据编辑入口；封面为静态图，不挂载播放器；更多上抛 more 后由 handleHomeContextMore（本轮安全空壳）处理。
- 不写库、不记录活动、不启动/播放/终止、不打开真实文件、不删除记录、不保存 resolvedPath、不调用截图文件夹。

---

## 5. 测试结果

### 5.1 定向测试（round23-home-context-detail.spec.ts，26 例）
`npx vitest run round23-home-context-detail --silent=passed-only` → 26 passed / 0 failed。

覆盖：真实封面/名称/类型·平台/评分/Tag；缺失字段无假数据；评分 0/NaN/Infinity/负数→占位；Tag 为空不渲染；格式为空只显示类型；封面失败占位/无破图；长名称与 Unicode；收藏成功（commit-after-success）/失败回滚/在途幂等/不可收藏不渲染；Tag 点击既有路由/空白 Tag 不导航/更多只上抛；未选中 null；最近浏览入口评分/Tag 稳定占位；folder/mediaGroup 不伪装资源详情；选择→详情→关闭→回 null；A→B 切换不残留；危险动作零接线；四语言键树一致；源码门禁（零类型逃逸 + 无危险 handler）。

### 5.2 首页选择/工作区/关联回归
- home-workspace-shell.spec.ts：11 passed
- round23-home-selection.spec.ts：51 passed
- round23-home-context-detail.spec.ts：26 passed
-（合计 88 passed，三项同时跑）
- 其余 round23-home-*（search-route 22 / continue 51 / category-entries 30 / recent-strip 55 / package-preview 40 / favorite-grid 25 / type-chips 35）→ 合计 258 passed。

### 5.3 标准全量（npm run test:run -- --silent=passed-only，含 pretest node rebuild）
**277 files / 5509 tests：5503 passed / 4 skipped / 2 failed。**

2 个失败均为既有 src/tests/recommendation-performance.spec.ts 的严格计时预算（机器速度抖动）：
- PERF-03：10 万实体 6985.1ms > 6000ms；
- PERF-12：3030.1ms > 3000ms 分层预算。

与我本轮零相关（未触碰推荐引擎；非逻辑缺陷）。隔离低负载复跑 recommendation-performance 14/14 passed（含 PERF-03/PERF-12），按 ACCEPT-034/035/060/071 既有判例判定为环境计时抖动，非本批引入。

### 5.4 Build
`npm run build` → exit 0（7.31s）。

### 5.5 Electron smoke
`npm run electron:smoke` → **PASS**：app-ready/db-ready/window-created/page-loaded；preload 235 键注入；使用显式绝对临时数据根（日志“使用临时数据根（真实 SaveData 不受影响）”）；真实 database.db 后状态 SHA-256 165FC924...E9AE413A 不变；临时目录已清理；应用正常退出（exit 0）。

### 5.6 类型检查
`npx tsc --noEmit --pretty false` → exit 0 / 0 diagnostics。

---

## 6. 安全基线核对

- HEAD：a5d42d90fcc76c5c55edb29fdf5171563e152286（用户确认的备份后新 HEAD，未回退硬编码旧 HEAD 4643cb0）。
- origin.pushurl：DISABLED；push.default：nothing。
- 真实 SaveData/database.db：SHA-256 165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A / 446464 bytes / UTC mtime 2026-08-22T06:49:23.0632836Z —— 三项与授权新基线完全一致（前后均复核，本轮未改动）。
- Backups：670 files / 65863680 bytes。
- pet-data.json：不存在。
- 桌宠冻结区：零改动。
- git diff --check：exit 0（无空白错误；仅 LF/CRLF 提示）。
- 无 .js 文件改动 → node --check 不适用（按要求声明）。
- 临时产物：grm-smoke-* 0；本轮测试产生的空 grm-*/grm-test-*/grm-fav-*/grm-abi-probe-* 已清理（临时目录计数从 559 降到 8，仅剩既有非空 pet-visual/prebuild-extract/probe/realdev/round23-accept 目录）。
- 测试仅使用 :memory: 或独立绝对临时目录；未访问真实 SaveData。

---

## 7. 范围外明确未进入

- 未进入 23A-12（文件夹/资源组成员）——不实现文件夹路径条/资源包成员概览/成员编辑器。
- 未进入 23A-13（右栏相似推荐）——不发起右栏推荐请求；不做右栏加载/空/错误/重试收口。
- 未进入 23A-14（完整可用性/缺盘探测）——不批量探测、不实现缺盘徽标/覆盖层。
- 未一次性同时重构 App.vue 与 GenericResourceView.vue（两者本阶段零改动）。
- 未修改 useHomeSelection/useDetailPanelState/useWorkspacePanels/AdaptiveWorkspaceShell 契约。
- 未修改 Electron/IPC/数据库/迁移/Repository；未安装依赖；未 commit/push/修改 remote。

---

## 8. 备份状态与 CURRENT-STATE 增量

- 本机 Git 事实：HEAD 已到 a5d42d9（“私人备份: 第23阶段首页选择状态与推荐身份链 (ACCEPT-071 通过后首次私人 GitHub 备份)”）；backup remote = sukeyase/resourcemanage.git（fetch+push 均配置）。用户确认首次私人 GitHub 备份已完成。
- 本机当前无 gh、无法连接 GitHub，未独立验证远端 PRIVATE visibility；该项按“用户确认”记录，仍待 Codex 按既定流程以工具/API 最终确认。
- 已在 CURRENT-STATE.md 增量追加本阶段记录，并更新“下一唯一任务”为 23A-12（首页右栏文件夹与资源组成员）。

---

## 9. 待 Codex 独立验收

- 以上所有 tsc/定向/全量/Build/Electron smoke/安全指纹均为本机实测结果，未自行宣称通过。
- 全量 2 个性能失败按既有判例为环境计时抖动（隔离复跑通过），需 Codex 在其验收环境复核。
- PRIVATE visibility 未由本机独立验证（无 gh、GitHub 连接失败），该项性质为“用户确认”，仍需 Codex 按既定流程以工具/API 最终确认。

**等待 Codex 独立验收，不自行宣称通过。**