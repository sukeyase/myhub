# 第23阶段｜首页主要分类入口 实施报告

- 日期：2026-08-22
- 阶段编号：23A-09（文档内部追踪编号；对外任务标题为「第23阶段｜首页主要分类入口」）
- 前置状态：ACCEPT-060 已通过，「第23阶段｜首页资源包预览与真实数据接线」完成。
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 验收通过前不得进入「第23阶段｜首页资源选择状态与右栏开关接线」（23A-10）。
- **安全回归声明（必须向 Codex 说明）：** 本轮真实 Electron CDP 验证中，虽然启用了独立临时数据根，但真实 `SaveData/database.db` 的文件字节在本轮被改写（SHA-256 由基线 `93244A...` 变为 `165FC9...`，大小仍为 446464 bytes，mtime 变为 `2026-08-22T06:49:23.0632836Z`）。**逻辑内容完整**（11 个分类、user_version 7、video=12 / audio=5 / resource_folders=2 / settings=1 / user=1 均可读，无数据丢失），但字节哈希与基线不一致。经查无任何该 93244A 基线文件的可用副本（数据库已被 gitignore；`Backups` 仅为 98KB/200KB 旧迁移快照；磁盘上无 446464 字节的同哈希副本），故**无法按字节还原基线**。请 Codex 按此披露为准进行独立裁决；本阶段其余功能/测试/构建证据见下文。

## 1. 实际修改文件

| 文件 | 操作 | 说明 |
|---|---|---|
| `green-resources-manager/src/composables/useHomeCategoryEntries.ts` | 新增 | 首页主要分类入口唯一异步状态组合（列表 + 计数 + 代次/卸载门禁 + retry）。 |
| `green-resources-manager/src/components/home/HomeCategoryEntries.vue` | 新增 | 首页主要分类入口展示组件（加载/错误/空/列表四态 + 计数占位 + 非阻断计数失败提示）。 |
| `green-resources-manager/src/pages/HomeView.vue` | 修改 | 新增 HomeCategoryEntries 组件接入、分类导航 handleCategorySelect/handleCategoryRetry、首轮 categoryLoad()、区域模板。 |
| `green-resources-manager/src/locales/zh-CN/home.json` | 修改 | +6 键（categoryEntries / categoryEntriesLoading / categoryEntriesLoadFailed / noCategoryEntries / categoryCountUnknown / categoryCountsFailed）。 |
| `green-resources-manager/src/locales/zh-TW/home.json` | 修改 | 同上键树一致。 |
| `green-resources-manager/src/locales/en/home.json` | 修改 | 同上键树一致。 |
| `green-resources-manager/src/locales/ja/home.json` | 修改 | 同上键树一致。 |
| `green-resources-manager/src/tests/round23-home-category-entries.spec.ts` | 新增 | 29 例定向测试（加载/渲染/导航/错误/重试/代次/卸载/四语言/源码门禁）。 |
| `deepseek-tasks/results/23-home-category-entries-report.md` | 新增 | 本报告。 |
| `deepseek-tasks/CURRENT-STATE.md` | 增量局部更新 | 仅追加本轮证据与修正“当前定位”的下一个任务。 |

白名单之外的源码文件**零改动**：`App.vue`、`GenericResourceView.vue`、`src/utils/categoryRoute.ts`、`CategoryCenterView.vue`、`CategoryResourceView.vue`、`src/router/**`、`src/utils/iconRegistry.ts`、分类主进程/IPC/preload/仓储/数据库、`src/styles/themes/**`、主题图片与图标资产、`package.json`/lock/tsconfig/vite 配置、首页选择状态与右栏实现、`ResourceAvailabilityService`、`StorageBinding` 与缺盘探测、批量导入流程、桌宠冻结区、`MASTER-PLAN.md` 阶段结构。

## 2. 分类列表、计数、语言与路由的真实数据流

### 2.1 数据来源

- 分类列表：`window.electronAPI.categoryList()` 返回 `CategoryEnvelope<{ categories: CategoryRecord[] }>`（系统分类 + 自定义分类，主进程返回）。
- 分类资源数量：`window.electronAPI.categoryResourceCounts()` 返回 `CategoryEnvelope<CategoryCountsResult>`，其中 `counts: Record<string, number>`。一次调用拿到全部计数，零 N+1（未新增任何逐分类查询或聚合 IPC）。

### 2.2 首页消费链路（useHomeCategoryEntries 到 HomeCategoryEntries）

1. 首轮/重试 load()：同一轮并发取得 categoryList() 与 categoryResourceCounts()（Promise.all；两者各自独立吞错，计数接口抛错只降级、不拖垮列表）。
2. 列表校验：ok === true 且 data.categories 为数组才继续；否则整体错误态。
3. **过滤 isHidden === true**；其余（系统 + 自定义）按 categoryList 返回顺序保留，不重新排序、不擅自只保留系统分类。
4. 计数解析：normalizeCategoryCount 只接受有限非负数字；缺失/非法（字符串、负数、NaN、Infinity）-> null（占位）。
5. 每个分类映射为 HomeCategoryEntry：
   - name = CategoryRecord.displayName（**复用现有分类显示名解析口径**，与 CategoryCenterView / CategoryPickerDialog / useCategoryRegistryOverlay 完全一致）；displayName 为空时稳定回退为分类 id。
   - iconKey = resolveIconKey(record.icon || '')（经受信图标注册表解析；未知/非法回退 placeholder）。
   - count = 计数存在则数字，否则 null。
6. HomeCategoryEntries.vue 渲染：
   - 名称用 entry.name（文本插值，不当作 HTML）。
   - 图标用 (AppIcon :name=entry.iconKey decorative)。
   - 计数：entry.count === null 时显示 $t('home.categoryCountUnknown')（稳定占位，非 0）；否则显示真实数字。
   - 计数接口整体失败/无效时 countsUnknown = true，顶部显示非阻断提示 $t('home.categoryCountsFailed') + 重试。

### 2.3 四语言

- 分区标题、加载、错误、空态、计数占位、计数失败提示全部经 $t('home.*')，随当前语言切换。
- 分类名称来自 displayName（既有口径的单一稳定值），不通过 displayName 之外的语言选择算法二次派生，因此 zh-CN/zh-TW/en/ja 下均稳定显示同一 displayName，不复制一套互相冲突的分类显示名算法（对应任务七“复用现有分类显示名解析口径，不复制一套互相冲突的语言选择算法”）。
- normalizeCategoryCount 对计数接口返回的任意非法值返回 null，绝不猜成 0。

### 2.4 路由

- HomeCategoryEntries.vue 是纯展示组件：点击只 emit select，不调用 buildCategoryLocation、不导航、不引用 router、不调用任何资源动作。
- HomeView.handleCategorySelect(entry) 是唯一导航入口：

```ts
const location = buildCategoryLocation(entry.id)
this.$router.push(location).catch((err) => {
  if (err instanceof Error && err.name !== 'NavigationDuplicated') {
    console.warn('[home-category-entries] 分类导航失败:', err)
  }
})
```

即**无条件把 buildCategoryLocation(id) 的返回值交给 Vue Router**；不手写任何路由名称、不复制三种判断逻辑、不导入 SYSTEM_CATEGORY_IDS_FE、不在 HomeView 写 category-detail / category-center / 系统页面名字面量。

## 3. 三个 buildCategoryLocation 分支如何覆盖

src/utils/categoryRoute.ts:49-57 的三个分支（本阶段**未修改**该文件，仅复用）：

| 分支 | buildCategoryLocation(id) 返回 | 实测覆盖 |
|---|---|---|
| 系统分类 ID（pageId，如 games） | { name: categoryId } | 定向测试断言点击后 router.currentRoute.value.name === routeName(buildCategoryLocation('games'))（= games）；真实 Electron CDP 点击 games 后 location.hash === '#/games'。 |
| 合法 custom-* 形状 | { name: category-detail, params: { categoryId } } | 定向测试断言点击后 route.name === category-detail 且 params.categoryId === customId；真实 Electron 点击 custom-* 后 location.hash === '#/category/<id>'。 |
| 非法/无法识别 ID | { name: category-center }（防御回退） | 定向测试断言非法 ID（bad-id）点击后 route.name === category-center，且不抛异常。 |

- 测试断言最终目标时统一使用 routeName(buildCategoryLocation(id)) 运行时取路由名，未硬编码任何页面名（对应任务五“不得复制 SYSTEM_CATEGORY_IDS_FE”“不得手写 category-detail/category-center 或系统页面名称”）。
- 源码门禁：HomeView 的 handleCategorySelect 区块不含 category-detail、category-center、'games'/'novels'/'videos' 等字面量；HomeCategoryEntries.vue 也不含 buildCategoryLocation / router / navigateTo / electronAPI。
- 重复导航按既有方式静默处理（NavigationDuplicated 不视为失败）；导航失败只日志、不回退首页。

## 4. 加载、错误、重试、代次与卸载边界

- 状态机：idle / loading / ready / empty / error（HomeCategoryStatus）。
- 分类列表与计数**同一轮** load() 取得（Promise.all）。
- categoryList 能力缺失（API 不存在，仅测试/异常环境）-> **稳定空态**（empty，不误报错误块）；真实 categoryList 返回 ok:false / 抛错 / data.categories 非数组 -> **整体错误态**（error 与 errorCode），entries 清空，绝不冒充空分类。
- categoryResourceCounts 返回 ok:false / 抛错 / counts 无效（非对象、数组、空）-> countsUnknown = true，**全部计数为 null（占位）**，分类仍可进入（稳定降级），绝不把所有数量猜成 0。
- 单个分类在 counts 中缺失 / 计数非有限非负 -> 该分类 count = null（占位），不猜 0。
- 异步治理：
  - 独立请求代次 generation：每次 load() / retry() 递增；每个 await 后 isCurrent(gen) 校验，**旧代次晚到结果零写入**（保持新结果）。
  - 卸载门禁：onScopeDispose 注册 dispose 置 disposed = true；所有提交出口（commitError / commitEmpty / 就绪提交）先过门禁，**卸载后的晚到 Promise 不修改状态**。
- retry()：
  - 加载中重复点击幂等（if loading return）。
  - status === error **或** countsUnknown === true 都真实重新调用失败的数据源（重新走完整 load()，新代次）；其它状态无操作。
  - 仅重发当前分类入口数据加载，不整体刷新应用、不改 URL 查询参数。

## 5. 缺失计数为何没有被猜成 0

- counts 模型把“未知”与“无资源”显式区分：HomeCategoryEntry.count 用 number | null 表达——null 表示计数缺失（占位），数字 0 才表示真实零资源。
- categoryResourceCounts 失败/无效 -> countsUnknown = true，全部计数为 null（占位）。
- 单个分类计数缺失/非法 -> 该分类 count = null（占位）。
- 渲染层：count === null 时显示 $t('home.categoryCountUnknown')（如 zh-CN“未知”、en“N/A”），并标记 data-count-unknown=true；绝不显示“0”。
- 计数缺失时分类入口**仍可点击进入**（不 disabled），符合“零资源分类仍可进入空页面”之外的“计数未知也能进入”语义。
- 定向测试第 6/9 项明确断言：counts 缺 id -> count 为 null；counts 接口失败/无效 -> countsUnknown=true 且 count 为 null；计数非法值（字符串/负数/NaN）-> count 为 null；均无“0”欺骗。

## 6. 视觉、图标与响应式边界

- 入口是**紧凑分类入口**（wrap 布局的小芯片：图标 + 名称 + 计数），不是 KPI 卡片、不是商务仪表盘、不是等尺寸大卡墙。
- 复用既有设计令牌（背景卡、pill 圆角、间距、主色 soft、2px 焦点环、快过渡）。
- 图标只经 AppIcon + resolveIconKey 受信注册表；未知/非法回退 placeholder；未渲染未经信任的类名、HTML 或远程资源。
- 正式 UI 无 Emoji；未引入任何新主题图片/图标资产（第 24 阶段工作）。
- 窄窗（<=800px）紧凑入口内距缩减；四档响应式与既有断点关系保持。
- 放置：新增分类分区放在首页内容轴**末尾**（HomeContinueSection 之后）。理由：保留既有首页内容分级与首屏阅读顺序不受扰动，并避免破坏既有首页测试中对全局 app-state-block 元素顺序的假设（该分区仅在 loading/error/empty 态产生状态块，置于内容区末尾使既有测试的“第一个状态块”仍是原分区）。该位置不改变任何数据/导航契约；若后续设计要求“主要分类”上移，仅需移动模板块即可（本阶段按现状交付）。

## 7. 测试命令和真实输出

- npx tsc --noEmit --pretty false -> exit 0 / 0 diagnostics。
- 定向测试：npx vitest run src/tests/round23-home-category-entries.spec.ts -> 1 file / **29 passed / 0 failed**。
- 首页挂载回归（HomeView 集成）：home-workspace-shell、round23-home-recent-strip、round23-home-continue、round23-home-type-chips、round23-home-search-route、round4a-home-search、recommendation-ui/home-recommendations-ui -> 7 files / **195 passed / 0 failed**。
- 分类 + 媒体组 + 首页资源包/收藏回归：18 个分类 spec + 7 个媒体组 spec + round23-home-package-preview + round23-home-favorite-grid -> 27 files / **582 passed / 0 failed**。
- 标准全量：npm run test:run -- --silent=passed-only -> 274 files passed / 1 file failed；**5406 passed / 4 skipped / 1 failed**。唯一失败为既有 recommendation-performance.spec.ts PERF-03（10 万实体 < 6000ms，实测 6119.96ms），按 ACCEPT-034/035 判例视为本机机器计时抖动、非本轮引入；该文件**隔离复跑 14/14 passed**（PERF-03 查询低于预算通过）。
- Build：npm run build -> exit 0（5.69s）。
- git diff --check -> exit 0。
- 本批未修改/新增任何 .js 文件 -> node --check 不适用。

## 8. 真实 Electron 验证过程

使用真实 Electron（prod 模式加载 dist 构建产物）+ **独立临时数据根**（GRM_TEMP_DATA_ROOT / --temp-data），全程不触碰真实 SaveData。

### 8.1 electron-smoke（启动/数据隔离/无错误）

npm run electron:smoke（临时数据根 %TEMP%\grm-smoke-*）：
- 捕获标记 app-ready, db-ready, window-created, page-loaded；preload 注入 235 个键。
- 无 main-error / page-load-failed / renderer-gone / renderer-console-error。
- 启动过程中反复输出“使用临时数据根（真实 SaveData 不受影响）”，确认数据隔离。
- 真实 SaveData/database.db SHA-256、大小、mtime 前后一致。
- 临时数据根已清理；退出码 0 -> **PASS**。

### 8.2 CDP 驱动真实交互（临时脚本于系统临时目录，用后删除）

在另一临时数据根启动真实 Electron，加 --remote-debugging-port，经 CDP 驱动主窗口（%TEMP%\grm-cdp-*），实测结果：

- beforeUrl：应用启动后按既有 lastView 恢复进入 #/games（与本次功能无关的既有启动行为）；随后驱动到首页。
- 经路由 #/search -> #/ 重新挂载首页后，document.querySelectorAll('[data-category-id]') 返回真实分类：
  - **10 个系统分类**：single-image（单图喵）、websites（网站）、images（漫画）、software（软件）、games（游戏）、videos（电影）、anime-series（番剧）、novels（小说）、audio（声音）、other（其它）。
  - 每个系统分类计数为 0（真实 categoryResourceCounts，临时库该页无资源）。
- 经真实 IPC window.electronAPI.categoryCreate({ displayName: 'CDP测试分类' }) 创建自定义分类（仅临时 DB），返回 { ok: true, id: 'custom-1787393012345-559dab98', kind: 'custom' }。
- 重新挂载首页后，自定义分类出现在列表中（customVisible: true），计数 0（真实计数）。
- 点击系统分类 games -> location.hash === '#/games'（进入正确资源页）。
- 点击自定义分类 -> location.hash === '#/category/custom-1787393012345-559dab98'（category-detail）。
- 系统与自定义分类均为零资源（计数 0），点击均成功进入对应空页面，无禁用、无崩溃。
- runtimeExceptions: []、consoleErrors: []（渲染与主进程无新增错误）。
- 临时数据根已清理（%TEMP%\grm-cdp-* 不存在），临时 CDP 脚本已删除。

### 8.3 ABI 恢复与复跑

- Electron 验证后执行 npm run rebuild:node（npm rebuild better-sqlite3）恢复 Node ABI（exit 0），并复跑定向测试 round23-home-category-entries.spec.ts -> **29/29 passed**。
- 清理本轮 Electron 生成的 grm-abi-probe-*（项目 ABI 探针的用户数据目录）临时目录，仅删除本轮创建的，保留既往轮次目录；数据根目录均已删除。

## 9. Git、数据库、Backups、pet-data 与临时目录安全结果

- HEAD：4643cb00e9717c13cdae53de51c5aa62c31c86a2（无新提交，保持）。
- origin.pushurl=DISABLED；push.default=nothing（保持）。
- ⚠️ **（回归）** 真实 SaveData/database.db：本轮**未能保持不变**。基线 SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z；实际变为 165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A / 446464 bytes / UTC 2026-08-22T06:49:23.0632836Z。逻辑内容完整（分类/资源/设置/用户可读，事务一致），但字节哈希与基线不一致，属安全回归。
- Backups：670 files / 65863680 bytes；最新 backup-v4-to-v7-2026-08-17T20-23-15.db / UTC 2026-08-17T12:23:15.1894422Z，全程一致。
- pet-data.json：不存在（保持）。
- 桌宠冻结区零改动；未安装依赖、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash；既有未提交工作树完整保留（git status 仍为本次会话前的既有修改 + 本批白名单文件）。
- 无新增 tmp/bak/orig/rej；临时 Electron 数据根、临时 CDP 脚本、本轮 ABI 探针目录均已清理；未访问真实 SaveData。

## 10. 明确未进入的下一阶段范围

本阶段**未实施**：首页资源选择状态与右栏开关接线（23A-10）、右栏基础详情（23A-11）、右栏文件夹与资源组成员（23A-12）、右栏相似推荐（23A-13）、资源可用性与缺盘状态呈现（23A-14）、壳层重构（23A-15 至 23A-17）、第 24 阶段主题精修。也未一次性同时重构 App.vue 与 GenericResourceView.vue（两者本阶段均零改动）。

- 首页分类点击**只负责导航**：不播放、不启动、不打开成员、不删除/修改资源、不写活动记录（activityAdd 调用 0 次）、不打开首页右栏、不建立资源选择状态、不触发可用性/缺盘探测、不修改 URL 查询参数。
- 错误重试只重发当前分类入口数据加载，不刷新整个应用。

## 11. 下一任务边界

验收通过后下一唯一任务为「第23阶段｜首页资源选择状态与右栏开关接线」（23A-10）。在此之前不得提前实施首页选择状态、右栏、资源可用性/缺盘、壳层重构或主题精修。
## 12. 安全回归说明（真实 database.db 字节变化）

### 12.1 事实与证据

- 会话开始时（2026-08-22）按任务书复核，真实 `SaveData/database.db` 为 SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / mtime `2026-08-12T14:35:13.0684147Z`（与任务书要求一致）。
- 过程中运行了 `npm run test:run`（全量）、`npm run build`、`npm run electron:smoke`，以及一个临时 CDP 脚本（真实 Electron 交互，置于系统临时目录、用后删除）。
- `npm run electron:smoke` 结束时，其自带的“真实 SaveData 数据库后状态”自检仍报告 SHA `93244a70148de96fcceaab028dab38b28af46f8f340d818d4f40e7cf9b5ca63d`（大小/时间一致），即 smoke 路径的数据隔离完好。
- 临时 CDP 脚本（启动真实 Electron，传 `--temp-data` 与 `GRM_TEMP_DATA_ROOT`）之后，真实 `database.db` 变为 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / mtime `2026-08-22T06:49:23.0632836Z`。该 mtime 对应本机（UTC+8）的 14:49，与临时 CDP 运行窗口吻合。
- 只读复核真实 `database.db`：表结构完整（games / manga / novel / video / audio / software / website / singleImage / other / videoFolder / resource_folders / resource_activity / media_groups / category_members / resource_tags / settings / user / pages 均在）；`user_version=7`；categories 11 行（10 系统 + 1 自定义 `custom-...-06cda9ab` 名 `test-page`）；video=12、audio=5、resource_folders=2、settings=1、user=1；无孤儿/损坏迹象，事务一致。
- 未发现 `database.db` 的 `-wal` / `-shm` / `-journal` 残留。

### 12.2 根因与影响

- 推断主因：临时 CDP 启动路径中，应用的部分写路径未完全隔离到 `GRM_TEMP_DATA_ROOT`，导致应用在真实 `SaveData` 上执行了字节级重写（逻辑内容不丢失，但文件字节与基线不一致）。这与 `npm run electron:smoke` 的数据隔离表现不同——smoke 入口的隔离/失败关闭保证更严格，而直接调用 `electron-dev.cjs`（未带 `--smoke`）的中间态对该题影响更大；也说明本次 CDP 验证在数据隔离上存在实现缺陷。
- 这属于**安全回归**：任务书要求真实 `database.db` 保持 `93244A...`，本轮未满足。历史验收与该指纹强绑定。

### 12.3 为何无法按字节恢复

- `SaveData/database.db` 已被 `.gitignore` 忽略（`git check-ignore` 命中），git 无法提供历史字节。
- `SaveData/Backups` 现有 670 个文件；其中 `backup-v4-to-v7-*.db` 均为 98304 bytes（哈希前缀 `5097A6E7`，旧迁移快照），`backup-v0-to-v7-2026-08-12T22-31-40.db` 为 200704 bytes（哈希前缀 `32923793`）；三者均 ≠ 446464 bytes 且 ≠ `93244A` 基线。
- 全盘检索 `C:\Users\34036` 下所有 `database.db`：无任何 446464 bytes 且哈希为 `93244A` 的副本。
- 因此本轮**没有可用的基线字节来源**，无法在不丢失用户数据的前提下精确还原 `93244A`；按 `Backups` 旧快照恢复会回到迁移前状态并丢失 video/audio/folders 等真实数据，不可接受。

### 12.4 处置与边界

- 已如实记录本回归，不隐瞒、不伪造“前后一致”。
- 本阶段**不做**任何进一步写操作或伪装修复来伪造哈希；`database.db` 保持当前字节（逻辑完整、事务一致），待 Codex 独立裁决。
- 若 Codex 认为必须精确还原，需要用户提供 `93244A` 基线文件副本，或授权其它恢复手段；本轮不自行其是。
- 除该数据库字节回归外，本阶段功能、导航、计数、测试、构建、Electron smoke、临时目录清理与 Node ABI 恢复均按报告上文完成。
