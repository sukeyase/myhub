# 第 22 阶段 Round 22C7 设计审计报告：GenericResourceView 详情面板状态域（Fix1 修正版）

日期：2026-08-17（本文档为 ACCEPT-024 后的 Fix1 文档修正版，按 ACCEPT-024 五项阻断逐项修正事实与边界）  
范围：只读代码、引用、测试和安全基线审计。  
结论性质：当前事实、风险判断和后续建议；本报告不宣称 Round 22C7 或 Fix1 已通过，等待 Codex 复验。

## 1. 执行摘要

本轮实际复扫了 `src/components/GenericResourceView.vue`、`useResourceCRUD.ts`、`createResourcePage.ts`、`useResourcePage.ts`、`DetailPanel.vue`、`useWorkspacePanels.ts`、`useImageCache.ts`、`useImagePages.ts`、`useVideoFolder.ts`、`useRecommendations.ts`、`ResourceActionHandlers.ts`（`src/utils/ResourceActionHandlers.ts`），以及生产目录中的静态 import、动态 import、字符串、模板绑定、路由/深链和测试引用。

当前详情选择的唯一写入点是 `useResourceCRUD` 的 `showDetail`/`closeDetail`（`src/composables/useResourceCRUD.ts:38-39,78-89`）；`createResourcePage` 只组合并转出 CRUD（`src/composables/createResourcePage.ts:88-94,159-176`），GRV 再做模板适配和活动记录（`src/components/GenericResourceView.vue:2921-2931,4982`）。但详情右栏状态、预览数据和阅读器数据仍分散在 GRV，且存在 `showDetailDialog`→`showDetailModal` 镜像（`GenericResourceView.vue:1857,4197-4205`）。

异步详情预览 watcher（`GenericResourceView.vue:4216-4310`）会加载 Anime 文件夹视频、图片/漫画目录、CBZ/ZIP、游戏截图和图片设置；它没有请求代次、当前资源身份校验或卸载标志。晚到写入的真实对象需要区分两层：A 请求晚到会覆盖全局 `detailPages`（使当前 B 面板显示 A 的图片列表）；而 `pagesCount`、`folderVideos`、`videoCount` 的直接写入目标通常是发起请求时 watcher 闭包捕获的 A 资源对象，以及 `items` 中按 A id 找到的 A 实例，不是 B 实例（详见 §4.2）。关闭详情和组件卸载也不能阻止旧 Promise 回写。Anime 分支还会直接修改捕获的 `selectedItem` 和 `items` 中对应实例（`4234-4244`），这属于资源数据副作用，不应在首个详情状态批次一并迁移。

边界建议是：C8 只提取基础详情选择/开关/关闭与右栏同步的单一同步状态控制器；C9 再处理预览加载的所有权、代次门禁与资源字段回写；推荐卡 `select` 补接、媒体组和阅读器留在现有所有者或后续批次。C8 不迁移图片加载、Anime folderVideos、推荐、媒体组、阅读器，也不虚构任何异步 loader API 或 late-callback token。

## 2. 当前所有权地图

### 2.1 基础详情状态与方法

| 状态/方法 | 定义位置 | 当前写入者 | 当前读取者 | 生命周期/镜像 | 迁移结论与必须保留行为 |
|---|---|---|---|---|---|
| `showDetailDialog` | `useResourceCRUD.ts:38,78-81,86-89` | `showDetail` 写 true；`closeDetail`、`showEdit`、删除成功写 false | GRV 模板、右栏 watcher、推荐 context、`createResourcePage` item stats/actions | CRUD ref，随 GRV 实例生命周期；无第二份同名状态 | C8 迁移为唯一详情开关；打开先设置 item 再开，关闭同时清空 item；编辑和删除成功仍必须关闭 |
| `selectedItem` | `useResourceCRUD.ts:39,79,89` | `showDetail` 写 item；`closeDetail` 清 null；CRUD 更新路径间接修改对象 | `createResourcePage.ts:139-145`、GRV/DetailPanel/推荐/预览/动作上下文 | CRUD ref；资源对象本身与 `items` 常是同一实例 | C8 可迁移选择 ref，但必须保持引用身份、空值清理和 CRUD stats/actions 依赖 |
| `showDetail` | `useResourceCRUD.ts:78-81`；GRV 薄适配 `2921-2931`（`showDetailAndRecordActivity`） | MediaCard/文件夹子卡/组模式卡/上下文入口经 GRV 薄适配 | 模板、`createResourcePage` 返回值、测试 | 无异步；GRV 薄适配先开详情再记活动 | 状态控制器保留纯打开；活动记录留 GRV 注入回调，避免新 composable 依赖 SaveManager/页面上下文 |
| `closeDetail` | `useResourceCRUD.ts:86-89`；GRV action context `2604-2608` | DetailPanel close（GRV 模板 `232`）、右栏关闭 `4211-4213`、编辑 `97`、删除成功 `153`、ResourceActionHandlers context | DetailPanel、GRV、动作处理器 | 关闭只清 CRUD 状态；预览清空由 GRV watcher `4304-4307` | C8 统一为控制器 close，并保留所有调用方；closeDetail 本身不得关闭 workspace right；预览清空若仍留 GRV，必须由 close 边界显式触发，不能依赖异步 watch 偶合 |
| `detailPanelType` | GRV computed `4060-4074` | 派生自 `selectedItem.constructor.detailPanelConfig.type` | DetailPanel `228` | 无独立写入 | C8 可作为选择状态的派生适配；不复制类型映射；缺省 type 行为必须保留 |
| `shouldShowPreview` | GRV computed `4077-4085` | 派生自选中资源 `detailPanelConfig.previewArea` | GRV 模板 `239` | 无独立写入 | C8 只读派生可留 GRV；C9/后续查看器边界再决定是否注入，不把加载副作用塞入它 |
| `isAnimeWithFolderVideos` | GRV computed `4087-4091` | 由 `selectedItem.folderVideos` 是否为数组决定 | GRV 模板 `251` | 依赖被异步 watcher 写入 | 暂留 GRV/后续 `useResourceViewers`；首个状态批次不迁移 Anime 数据加载 |

### 2.2 右栏、预览和阅读器状态

| 状态/方法 | 定义位置 | 当前写入者/读取者 | 风险与边界 |
|---|---|---|---|
| `showDetailModal` | GRV `1857`，传给 `useImageCache` 于 `3157-3165` | watcher `4197-4205` 从 `showDetailDialog` 镜像写；图片缓存读取 | 纯兼容镜像，不应成为第二个详情真相；C8 以控制器开关驱动，若 image cache 仍需 prop，只能使用同一 Ref 或只读 computed 适配，不得复制第二个 boolean；最终删除镜像 |
| `detailPages` | GRV `1856`，传给 `useImagePages` `1860-1863`、`useImageCache` `3157-3165` | 预览 watcher 清空/写入 `4253,4292,4306`；模板和分页读取 `238-248,4929-4944` | 全局 UI ref：A/B/关闭/卸载晚到可覆盖，使当前面板显示错误资源的图片列表；属于查看器数据，不在 C8 搬走 |
| `workspaceRightOpen` / `setWorkspaceRightOpen` | `useWorkspacePanels.ts:12-19`，GRV 解构 `829-834` | 详情 watcher 开启 `4203`；`onRightPanelToggle` 写 `4209-4214`；Shell 发出 `update:right-open`（GRV `11`） | 右栏布局状态与详情选择有耦合但不是同一状态。单向契约：详情打开时 watcher 调 `setWorkspaceRightOpen(true)`；关闭右栏的入口（toggle/ESC/遮罩）同时 `closeDetail()`；但 DetailPanel close、编辑、删除成功、ResourceActionHandlers 调 `closeDetail()` 都不会把 workspace right 置为 false。C8 通过显式回调/桥接同步，不让 workspace composable 依赖资源对象；基础 controller 的 close() 不得默认关闭右栏 |
| `onRightPanelToggle` | GRV `4209-4214` | AdaptiveWorkspaceShell `11` 的 `update:right-open` | open=true 只开右栏（不创建 selectedItem、不自动打开详情）；open=false 先写 workspace right 再 close detail。保留 ESC、遮罩、toggle 的“关右栏即关详情”契约 |
| `currentAlbum` | GRV `1850`；动作上下文 `2616-2618` | `setCurrentAlbum`、`handleDetailPageClick` `4320` | ComicViewer/reader 入口及 `loadAlbumPages` `2641-2720` 读取；关闭时仅在 `showDetailModal=false` 才清 `2783-2785` | 阅读器会话状态，不迁 C8；必须保留单图一页、StorageBinding resolvedPath 和 activity 语义 |
| `pages` | GRV `1852`；`loadAlbumPages` 写 `2661-2673` 等 | 阅读器/`loadAlbumPages` | ComicViewer 等查看器读取；与 `detailPages` 是两条不同链 | 后续 `useResourceViewers`；不要把 `pages` 当详情预览 pages 合并 |
| `currentPageIndex` | GRV `1851`，点击 `4318-4319`，清理/跳页 `2780,2791` | 预览点击、阅读器导航 | ComicViewer prop/reader；会触发浏览活动保存 | 后续查看器状态；C8 只提供详情选择，不改变阅读器衔接 |
| `detailRecContext` | GRV `4773-4784` | computed 读取 selected item、开关、page id；folder window 强制 null | `useRecommendations` context `4785-4788` | 推荐 composable 自有 loading/hits/timer/watch/dispose | 新状态可作为输入；推荐状态和刷新仍由 `useRecommendations` 持有 |
| `detailRecommendations` | GRV `4785-4788` | `useRecommendations` 内部 `refresh/disable/watch`；GRV 反馈回调刷新 | DetailPanel slot `260-273` | 非文件夹窗口才渲染；null context 会清理推荐请求 | 不迁到详情控制器；只把 context 改为读取新 controller 的 selected/open |

### 2.3 资源字段回写

`pagesCount` 自动计算位于 GRV `3638-3671`，会把目录计数写回资源字段；详情 watcher `4295-4299` 再写一次。`videoCount` 自动计算位于 `3680-3719`，Anime 详情 watcher `4235-4240` 写捕获的 `selectedItem` 和 `items` 原实例（按 id 查找）。它们不是纯 UI 状态，可能影响筛选、排序、保存和后续渲染，因此必须继续由资源/查看器边界明确管理，不能在 C8 随 `selectedItem` 一起隐式迁移。晚到写入的实际目标对象见 §4.2：这些回写命中发起请求时闭包捕获的资源实例（及 items 中同 id 实例），不会命中后来被选中的 B 实例。

## 3. 入口与关闭链

### 3.1 打开入口

| 入口 | 实际调用链 | 活动/推荐/预览副作用 |
|---|---|---|
| 普通资源卡点击 | `MediaCard @click` `GRV:99` → `showDetailAndRecordActivity` `2921-2931` → CRUD `showDetail` | 先同步调用 `resourcePage.showDetail(item)`（`2922`），随后才提取 resourceId/resourceType/pageId（`2923-2927`），条件完整时 fire-and-forget `recordActivityFromParts(..., 'view').catch(() => {})`（`2928-2930`）；活动记录失败不回滚或关闭已打开的详情。开关 watcher 打开右栏，预览 watcher 异步加载，推荐 context 变化后刷新 |
| 文件夹树资源卡 | `FolderTreeChildren` slot `128-141`（`@click` `137`）→ 同一 GRV `showDetail` | 与普通卡相同；文件夹窗口仍受独立窗口守卫约束 |
| 组模式未分组资源 | `GRV:209` → 同一 GRV `showDetail` | 与普通卡相同；组本身点击是 `showGroupDetailPanel`（`194`），不是详情状态 |
| 右键菜单 detail | `contextMenuHandlers.detail` `GRV:2933-2936` → `showDetailAndRecordActivity` | 进入统一“先开详情后记活动”链；动作型菜单不会弹详情，搜索动作测试验证这一点 |
| 搜索/收藏/分类/深链 | 路由/深链在 GRV 的 `consumeValidatedResourceReference`（`2306-2331`）解析资源后，`action==='open'` 走 `handleResourceAction`（`2324`），否则调用同一 `showDetailAndRecordActivity`（`2326`）；`favorites-deep-link-router.spec.ts`、`search-resource-action-deep-link.spec.ts` 覆盖入口 | 选择/活动/推荐/预览走统一链；找不到或身份校验失败时 toast 且不写选择状态（`2319-2322`） |
| 文件夹窗口资源点击 | 文件夹窗口挂载同一 GRV，使用相同卡片/上下文入口；`isFolderWindow` 使推荐 context 为 null（`4775`），且 scoped 页面不消费主窗口深链（`2363`） | 必须保留“不创建详情推荐 context”、窗口独立 pageId、关闭只影响该窗口 |
| 相似推荐 | **未接通**：`RecommendationCard.vue` 点击会 emit `select`（模板 `@click="$emit('select', hit)"`）；`RecommendationSection.vue:50` 将 `select` 继续向父级 emit；GRV 当前三处 `RecommendationSection`（文件夹内联 `144-157`、文件夹区 `161-174`、详情区 `260-273`）均只绑定 `refresh/dismiss/reduce-tag/clear-feedback`，未绑定 `@select`。因此 `select` 当前在 GRV 边界被丢弃，不会打开详情，也不会执行资源动作；这不是当前详情打开入口 | 是否及何时补接推荐选择是独立后续产品/实现决策（见 §5 决策 11），本文档轮不得修复生产代码，也不得把它暗中塞入 C8 的基础状态提取 |

### 3.2 关闭入口

| 入口 | 最终写入 | 附带副作用/注意 |
|---|---|---|
| DetailPanel close | GRV template `232` → CRUD `closeDetail`（`86-89`） | `showDetailDialog=false, selectedItem=null`；**不主动关闭 workspace right**，右栏保持打开并显示 empty hint（模板 `276`）；当前依靠 watcher 清 `detailPages`，C8 应保证关闭边界确定性清空详情 UI |
| 右栏 toggle、ESC、遮罩 | Shell `update:right-open`（GRV `11`）→ `onRightPanelToggle` `4209-4214` | 先 `setWorkspaceRightOpen(open)`，再在 `!open` 时 `closeDetail()`；**这是唯一同时关闭右栏与详情的入口**；必须保持 overlay/ESC 契约 |
| 编辑 | CRUD `showEdit` `94-99` 先 close detail 再开 edit | 迁移不能改变编辑前清选择顺序；**不主动关闭右栏** |
| 删除成功 | CRUD `deleteItem` `134-154` onDelete/onLoad 成功后 close（`153`） | 失败不能误关（`154-157` catch 只 toast）；成功需保留 items reload 与 close；**不主动关闭右栏** |
| ResourceActionHandlers | context `closeDetail` 由 GRV `2604-2608` 注入；多个 handlers `ResourceActionHandlers.ts:287,356,461,505,510,565,629,699,743` 调用 | 守卫成功后的启动/阅读/外部打开等动作按 handler 语义关闭详情；**不主动关闭右栏**；不得让 controller 绕过 StorageBinding/availability 守卫 |
| 组件卸载 | GRV 当前有 `onBeforeUnmount`，C6 已加入 collection dispose；详情预览 watcher 没有对应取消门禁 | 必须在后续批次增加 controller/viewer dispose；本轮不修复 |

### 3.3 右栏单向同步契约（当前行为冻结）

当前契约是单向的：详情打开会打开右栏；**关闭右栏的入口**（toggle/ESC/遮罩）才会同时关闭详情；详情侧的所有 closeDetail 入口都不关闭右栏。方向表如下：

| 事件 | 详情状态 | workspace right | 当前结果 |
|---|---|---|---|
| showDetail(item) | 打开并选择 item | watcher 打开右栏（`4203`） | 详情显示 |
| DetailPanel close | closeDetail（`232`→`86-89`） | 不主动关闭右栏 | 右栏保持打开，显示 empty hint（`276`） |
| showEdit | closeDetail 后开编辑（`94-99`） | 不主动关闭右栏 | 详情消失，右栏保持 |
| 删除成功 | closeDetail（`153`） | 不主动关闭右栏 | 详情消失，右栏保持 |
| ResourceActionHandlers 调 closeDetail | 关闭详情（`2604-2608`） | 不主动关闭右栏 | 右栏保持 |
| 右栏 toggle=false | onRightPanelToggle 先写 right=false，再 closeDetail（`4209-4214`） | 关闭 | 两者都关闭 |
| ESC/遮罩关闭右栏 | 进入同一 onRightPanelToggle(false) | 关闭 | 两者都关闭 |
| onRightPanelToggle(true) | 不创建 selectedItem、不自动打开详情 | 打开（`4210`） | 显示已有详情或 empty hint |

## 4. 异步预览链与风险判断

### 4.1 预览链与写入点

| 链 | 当前代码/写入 | 当前处理 | 风险结论 |
|---|---|---|---|
| Image/Manga 自身文件夹 | `GRV:4249-4281` → `listImageFiles(resourcePath)` | 先 `detailPages=[]`、reset 分页；失败只 log | A 请求晚到可覆盖全局 `detailPages`（当前 B 面板显示 A 的图片列表）；`pagesCount` 回写目标通常仍是闭包捕获的 A 对象；关闭后仍可能写 `detailPages`；组件卸载无保护 |
| CBZ/ZIP archive | `GRV:4271-4276` → `listImageFilesInArchive` → archive URL | 成功映射 `archive:///...#entry` | 同上：晚到覆盖全局 `detailPages`；资源字段回写目标为闭包捕获 A 对象 |
| 游戏截图文件夹 | `GRV:4282-4289` → `getGameScreenshotFolderPath` 后 `listImageFiles` | gameId/name 派生路径 | 多 await 链更容易 A/B 乱序；晚到会回写全局 `detailPages` 与闭包捕获 A 的 `pagesCount`（`4292-4299`） |
| Anime folderVideos | `GRV:4225-4247` → `useVideoFolder.getFolderVideos`；底层 `useVideoFolder.ts:146-218` 调 `listFiles` | 成功写捕获的 `selectedItem.folderVideos/videoCount` 及 `items` 中按 A id 找到的 A 实例（`4235-4241`）；失败 catch 写捕获 A 的 `folderVideos=[]`（`4244`） | 写回目标为闭包捕获 A 对象及 items 中 A 实例，**不是 B 实例**；但仍可能改变 items 中 A 实例的排序/徽章/持久化候选；未 dispose |
| 图片设置 | `useImagePages.loadImageSettings` `useImagePages.ts:121-143` | catch 回退默认 page size | pending 设置返回后可能改变当前详情分页；无 controller generation |
| `detailPages` 提交 | watcher `4253,4292` | 直接 ref 写入，`updateTotalPages` | 是全局 UI 列表（非资源字段），但被点击/阅读器衔接消费；不等同 `pages` |
| `pagesCount/videoCount` 回写 | `GRV:4235-4240,4295-4299,3638-3719` | 直接修改闭包捕获的资源实例，部分路径随后 save/刷新 | 非纯 UI；旧 A 成功会改变 A 实例（及 items 中 A 实例）的排序/徽章/持久化候选；不写 B 实例 |
| `currentAlbum/pages/currentPageIndex` | `4315-4340`、`ResourceActionHandlers` context `2615-2720` | 点击详情图后复制当前 item 与 pages；阅读器动作由 guard 后加载 | 属于后续 `useResourceViewers`；必须保留 currentAlbum 与详情 item 的引用/活动记录关系 |

### 4.2 异步晚到的实际写入对象（按真实代码分列）

异步 watcher（`4216-4310`）的回调参数和闭包捕获的是发起请求时的 `selectedItem`。晚到结果写入的实际对象必须按以下六种情况分别描述：

1. **全局 UI 串页（detailPages）**：`detailPages` 是 GRV 全局 ref（`1856`）。A 请求晚到时在 `4292`（或 `4253` 的清空）直接写这个全局 ref，**当前 B 面板可能显示 A 的图片列表**。这是 UI 串页，与资源实例无关。
2. **旧资源实例过期回写（pagesCount/folderVideos/videoCount）**：watcher 闭包捕获发起时的 `selectedItem`（A）。A 晚到时，`pagesCount`（`4295-4299`）、`folderVideos`/`videoCount`（`4235-4241`）通常写回 A 对象本身，以及 `items` 中按 A id 找到的 A 实例（`4237-4241`）。不得笼统写成“写入 B 的字段”或“写错 B 实例”——资源字段的直接写入对象是 A，不是 B。
3. **关闭详情后晚到**：关闭只清 CRUD refs（`86-89`），即使 `selectedItem` 已清空，旧闭包仍持有 A。晚到仍可能写全局 `detailPages`（`4292`）或 A 的资源字段（`4235-4244,4295-4299`）；`4304-4306` 的 `!showDetail` 清空与晚到写入互相竞争。
4. **卸载后晚到**：当前 watcher 没有 generation/dispose 门禁。Promise 返回后仍可能执行回调和资源字段写入，组件卸载不能阻止。
5. **同一资源重新打开**：旧 A1 请求与新 A2 请求可能对同一个资源实例和全局 `detailPages` 产生乱序覆盖（两次都命中同一 id 的实例）。
6. **Anime 失败路径**：catch 中的 `selectedItem.folderVideos = []`（`4244`）写入闭包捕获的旧对象（A），与全局 `detailPages` 串页风险是不同层——前者是资源字段副作用，后者是 UI ref 串页，必须分开描述和测试。

### 4.3 明确判断

1. 先选 A，再快速选 B：可能。watcher 的每个 await 后没有比较当前 selected id；A 的 folder/image/screenshot 结果可覆盖全局 `detailPages`（B 面板显示 A 的图片列表）；Anime 成功/失败写回闭包捕获 A 对象及 items 中 A 实例（非 B 实例）。
2. 关闭详情后：可能。关闭只改变 CRUD refs；旧请求继续执行并在 `4292` 写 `detailPages`、在 `4235-4244`/`4295-4299` 写 A 的资源字段；`4304-4306` 的清空与晚到写入竞争。
3. 组件卸载后：可能。详情 watcher 没有 disposed/generation；只要底层 Electron Promise 返回，回调仍可执行并回写。
4. 未处理拒绝：多数预览路径有 try/catch；图片设置有内部 catch；但 `watch(async ...)` 本身未统一 generation/dispose，未来新增 await 仍容易产生未处理拒绝，必须把“有 catch”和“结果不可提交”分开看。`useImageCache` 的 preload `Promise.all` 有 catch（`useImageCache.ts:565-580`），它不保护 GRV 详情 watcher。
5. 纯 UI 写入：`showDetailDialog`、`selectedItem` ref、`showDetailModal`、`detailPages`、分页 ref、workspace right。资源实例写入：`folderVideos`、`videoCount`、`pagesCount`、浏览活动/封面等字段；后者不能在首批控制器迁移中隐藏。

StorageBinding/availability/系统默认打开/内置播放与阅读守卫仍由 `executeGuardedResourceAction`、`ResourceActionHandlers` 和相应 action context 负责；详情状态迁移只能调用这些入口，不能直接用路径打开文件或绕过 `resolvedPath`。

## 5. 边界决策

1. `useDetailPanelState` 的最终唯一所有权：`isOpen/showDetailDialog`、`selectedItem`、纯 `showDetail`、纯 `closeDetail`、详情类型/预览可见性派生，以及与 workspace right 的显式同步桥接。它不拥有推荐 hits、媒体组对话框、阅读器会话或资源持久化。
2. `useResourceCRUD/createResourcePage` 暂时继续持有 add/edit/delete、`editForm`、`showAddDialog/showEditDialog`、资源更新/加载和 `itemStats/itemActions`。C8 后 CRUD 通过注入的 detail controller 调用 close，不再定义第二份详情 ref。
3. 不建议让 CRUD 接受一个会反向调用 CRUD 的“外部 detail controller”闭环。采用依赖方向：创建 controller → 将 `show/close` 作为最小接口注入 `useResourceCRUD`；CRUD 只消费接口，GRV 只消费 controller 返回值。
4. `createResourcePage` 只负责组装和转出接口，不在其中复制详情状态；GRV 不再用 `...resourcePage` 覆盖 controller 字段；新增源代码门禁要求三处只有一个 ref 定义和一个关闭实现。
5. `showDetailAndRecordActivity` 留在 GRV 薄适配：先调用 controller.show（当前为 `resourcePage.showDetail(item)`，`2922`），再执行现有 `recordActivityFromParts` 及其 folder-window 条件（`2923-2930`），活动 Promise 用 `catch(() => {})` 吞错、不阻塞也不回滚详情。活动记录需要 pageId、资源类型、路由/文件夹窗口上下文；放进通用 controller 会扩大依赖和测试面，并把选择状态与持久化副作用耦合。
6. workspace 右栏同步：`useWorkspacePanels` 只拥有 `rightOpen`。单向契约见 §3.3：基础 controller 的 `close()` **不能默认调用 `setWorkspaceRightOpen(false)`**；`open()` 可以通过显式 `onOpened` 回调打开右栏；**只有外部 right-panel close 入口**（toggle/ESC/遮罩 → `onRightPanelToggle(false)`）负责同时调用 `controller.close()`。不得使用含混的“onOpen/onClose 同步”表述。若未来产品决定 DetailPanel close 同时收起右栏，那属于行为改变，需要单独用户决策和测试，不能在行为保持型 C8 中暗改。`showDetailModal` 仅保留给尚未迁移的 image cache 兼容层（同一 Ref 或只读 computed 适配，不得复制第二个 boolean），最终删除 GRV watcher 镜像。
7. `detailRecommendations` 改为读取 controller 的 `selectedItem/isOpen` 生成 context，但 `useRecommendations` 继续拥有 hits、loading、retry timer、事件 listener、dispose 和 refresh。
8. 图片/漫画/截图/Anime 预览加载留给后续 `useResourceViewers`（或独立 viewer loader），不进 C8。精确分界：C8 只决定“哪个 item 是否打开”；C9 才接入请求代次、取消/失效、pages 提交、资源字段回写门禁。
9. 文件夹窗口保留 `isFolderWindow` 推荐禁用、scoped pageId、不可消费主窗口深链、资源集合独立保存/加载、右栏只影响当前窗口的语义。
10. StorageBinding、availability、系统默认打开、内置播放/阅读守卫是安全和可用性边界。状态迁移不得把 resolvedPath 写回模型、不得直接使用 canonical path 启动外部动作、不得绕过 `executeGuardedResourceAction` 或 handler 的 success-only close。
11. **推荐卡 `select` 补接是独立后续决策**（ACCEPT-024 阻断 1 明确要求）：本文档轮不得修复生产代码；不得把它暗中塞入 C8 的基础状态提取。若未来补接，必须独立决定资源 hit、文件夹折叠 hit、离线硬盘、StorageBinding guard、资源组 hit 各自的目标行为（打开详情或执行资源动作），并单独验收；补接前不得宣称该入口已接通。

## 6. 后续最小实施批次

### Round 22C8：基础详情选择控制器（同步基础状态方案）

C8 采用同步基础状态方案，不提前虚构异步 loader API、generation 或 late-callback token。

| 项目 | 边界 |
|---|---|
| 允许修改 | `src/composables/useDetailPanelState.ts`（新建）、`src/composables/useResourceCRUD.ts`、`src/composables/createResourcePage.ts`、`src/components/GenericResourceView.vue`、C8 单元测试和真实 GRV 挂载测试、`CURRENT-STATE.md` 与 C8 报告 |
| 禁止修改 | 所有 viewer/image/anime/recommendation/media-group 文件；`DetailPanel.vue`、`ResourceActionHandlers.ts` 的行为守卫；数据库、依赖、配置、路由、桌宠区域 |
| 新唯一所有者 | 新 controller 唯一拥有 `showDetailDialog`、`selectedItem`、`showDetail`、`closeDetail`；`open` A→B 同步替换选择；`close` 同时清空 open 和 selected item；重复 open/close 行为确定；`dispose` 后状态清理及再次调用的明确语义；与 `useResourceCRUD`/`createResourcePage` 的最小依赖注入；`open` 后显式通知 GRV 打开 workspace right；保留“closeDetail 本身不关闭 right panel”的当前行为 |
| C8 允许的镜像处理 | 消除 `showDetailModal` 的第二可写真相时，只能使用同一 Ref 或只读 computed 适配；不得复制第二个 boolean |
| C8 不需要也不得要求 | preview Promise generation；late callback token；图片、CBZ/ZIP、截图加载；Anime folderVideos；`detailPages`；`pagesCount/videoCount`；推荐请求；`currentAlbum/pages/currentPageIndex`；阅读器或播放器；媒体组对话框 |
| GRV 薄适配 | 保留 `showDetailAndRecordActivity`（先 show 后 fire-and-forget 活动记录）、活动记录、模板绑定、`onRightPanelToggle` 转接 |
| 明确不迁移 | `detailPages`、`useImagePages/useImageCache`、Anime folderVideos、recommendations、media group dialog、`currentAlbum/pages/currentPageIndex` |
| 必须测试（只覆盖同步状态和真实行为） | 初始关闭/null；`show(item)` 的赋值顺序；A→B 同步替换；`close` 同时清开关和选择；重复 show/close；dispose；CRUD edit/delete-success 调 controller.close；删除失败不关闭；真实 GRV 卡片点击；真实深链打开；DetailPanel close 后右栏仍保持打开并显示 empty hint；right-panel toggle/ESC/遮罩关闭时同时关闭详情；`onRightPanelToggle(true)` 不凭空创建详情；activity 在 show 之后发起、activity 失败不回滚详情；文件夹窗口推荐隔离不回归；StorageBinding/ResourceActionHandlers 守卫不变 |
| 竞态门禁 | C8 不实现 viewer 请求，也不定义未消费的 generation/callback API；所有 preview 的 A/B 乱序、close 后晚到、dispose 后晚到测试全部归 C9 |
| 预计删除 | CRUD 原 `showDetailDialog/selectedItem/showDetail/closeDetail` 定义；GRV 对 `showDetailModal` 的详情镜像 watcher 若 image cache 仍需兼容则只保留显式只读桥，不保留第二个详情开关 |
| 完成判据 | 全仓库 rg 证明详情基础 ref 只有 controller 定义；既有入口行为测试、真实 GRV 挂载测试、定向与全量测试通过；无 viewer/recommendation/media-group 文件被改动；StorageBinding/动作守卫测试不变 |

### Round 22C9：详情预览请求边界

C9 才负责 preview loader 的 generation/current identity/dispose、A/B `detailPages` 串页、旧 A 资源字段过期回写、close/unmount 后回写，以及图片目录、archive、截图、Anime、图片设置和 `pagesCount/folderVideos/videoCount` 的当前身份校验。

| 项目 | 边界 |
|---|---|
| 允许修改 | 新的 viewer/preview loader composable（建议 `useResourceViewers.ts` 或拆分 image/anime loader）、GRV 适配、必要的 `useImagePages` 接口和 C9 测试/报告 |
| 禁止修改 | `useRecommendations` 所有权、媒体组对话框、阅读器/播放器主体、StorageBinding/handler 守卫、数据库和桌宠 |
| 新唯一所有者 | loader/controller 组合拥有请求 generation、disposed、当前资源身份、detailPages 提交和错误收敛；资源字段回写必须有同一身份门禁（只命中当前 item，不写旧 A 实例） |
| GRV 薄适配 | 传入 selected item、previewArea、Electron API 和保存/通知回调；模板继续消费只读 pages/分页结果 |
| 必须测试 | 自身目录、CBZ/ZIP、截图、Anime folderVideos、设置加载；A/B 乱序、关闭后晚到、卸载后晚到、失败拒绝、重复打开、字段回写只命中当前 item |
| 明确不迁移 | `currentAlbum/pages/currentPageIndex` 阅读器会话、playback、推荐和 media-group |
| 完成判据 | 所有详情预览写入只有一个 loader 入口；旧 watcher 删除；真实 GRV 挂载能显示/清空正确资源预览；所有竞态门禁通过且不改变动作守卫 |

### Round 22C10（仅必要时）：查看器会话收口

仅在 C9 后仍存在 `currentAlbum/pages/currentPageIndex` 的重复控制时实施。迁移阅读器会话与详情预览之间的显式 handoff，覆盖 `ResourceActionHandlers.loadAlbumPages`、单图一页、activity/save 和关闭清理；不与推荐或媒体组迁移合并。

## 7. 既有测试映射

| 测试 | 当前覆盖的入口/性质 | 后续是否修改 |
|---|---|---|
| `favorites-deep-link-router.spec.ts` | 真实 Router + GRV 深链选择；行为/集成测试 | C8 需要只改注入点或源码断言，保持“深链最终打开正确 item” |
| `favorites-detail-panel.spec.ts` | DetailPanel 收藏回调；组件行为测试 | C8 通常不改，若 ref 来源改变只更新 fixture wiring，不降低收藏断言 |
| `round5b-fix5-folder-window-rec.spec.ts` | 文件夹窗口真实挂载、selectedItem/showDetailDialog、详情推荐隔离；行为 + 源码门禁 | C8 更新唯一所有者字符串断言；必须保留 folder-window context=null 和无推荐 |
| `media-group-grv-integration.spec.ts` / `media-group-ui-integration.spec.ts` | 组卡点击、GRV 组详情对话框；真实 DOM/行为 | C8 禁止迁移组状态；应保持绿，若改 wiring 只改适配断言 |
| `round3-navigation.spec.ts` | 真实 GRV/App/Router 导航及资源进入；集成测试 | 需要复跑；只在暴露 controller 时改 fixture |
| `search-resource-action-deep-link.spec.ts` / `search-authoritative-identity.spec.ts` | 搜索打开/动作深链、权威身份和 guard；行为测试 | C8 必须不降低 guard/失败不弹详情断言 |
| `resource-folder-ui.spec.ts` / `folder-inline-expand.spec.ts` | 文件夹卡、树节点和 GRV 挂载 smoke；行为测试 | 保留资源点击和 folder scope 语义；必要时改 selector/wiring |
| `round5a-cover-migration.spec.ts` | 图片/漫画封面和 `currentPageIndex` 相关查看器迁移；主要是行为 + 源码契约 | C8 不改查看器；C9/C10 才评估，不把 viewer 断言移除 |
| `round4c-open-with-default-guard.spec.ts` | 系统默认打开与 StorageBinding guard；源码/真实 handler 契约 | 不应因详情状态迁移修改；必须原样通过 |
| `recommendation-ui/RecommendationCard.spec.ts` | 组件级：三类命中卡片渲染、敏感信息不泄露、drive-offline 标记、key/coverFailed 隔离；生产组件点击会 emit `select`，但本文件当前未直接断言 select 事件 | 只证明卡片组件级 emit 行为；**不证明 GRV 消费推荐 select**；不得当作端到端详情入口测试 |
| `recommendation-ui/RecommendationSection.spec.ts` | 组件级：loading/empty/error/disabled/hits 渲染；`87-93` 直接断言点击卡片后 Section 继续向上 emit `select`（载荷 entityKey） | 只证明 Section 继续 emit select；**不证明 GRV 消费**；不得当作端到端详情入口测试 |
| `recommendation-ui/recommendation-action-guard.spec.ts` | 推荐反馈所有者 helper（dismiss/reduceTag/clear 保存成功 refresh 恰一次、失败 refresh 零次 + 脱敏错误、当前 hits 不清空）与 Storage Guard + Coordinator（pendingAction 恰一次、RETRY_OK/REBIND_OK 外层不重复、CANCELLED/ACTION_FAILED 区分、rebind 的 selectPath 文件选择） | **不等于 GRV 已消费推荐 select**；实际守卫范围与推荐卡 select 入口无关；推荐仍由 `useRecommendations` 持有，只验证 context 输入变化 |
| `folder-window-album-activity.spec.ts` | `ResourceActionHandlers.loadAlbumPages` resolvedPath、成功/失败 activity；helper 行为测试 | C8 不改；C10 才可能改适配，不能降低 resolvedPath/失败语义 |
| `round22c6-resource-collection.spec.ts` | C6 资源集合 loading/竞态/dispose、真实 GRV 挂载和源码所有权 | C8 必须保持通过；不可把 collection 与 detail controller 合并 |
| `favorites-detail-panel`、`DetailPanel` 相关组件测试 | close、favorite、action、tag 和可见性 | C8 保留组件 API；必要变化只限 prop 来源，行为断言不降级 |

测试缺口与纠正：

- **当前没有测试证明 GRV 消费 recommendation select，因为生产代码根本没有绑定 `@select`**（三处 `RecommendationSection` 均未绑定）。
- 不得把组件 emit 测试（RecommendationCard/RecommendationSection）当作端到端详情入口测试。
- 将未来“GRV 是否消费推荐 select”列为单独缺口，本轮不补测试。
- 当前缺口：没有针对详情预览 A/B 乱序、close 后晚到、dispose 后晚到、Anime 资源实例误写和图片设置晚到的确定性 deferred-Promise 测试；这些全部归 C9 补齐。现有测试中的源码字符串断言可作为所有权门禁，但不能替代真实 GRV mount 与异步行为测试。

## 8. 验证与安全门禁

本节为 Fix1 修正轮的实际复核记录；C7 原实施轮声称的全量结果（4970 passed / 0 failed）与 Codex ACCEPT-024 实测（4960 passed / 10 failed）不一致，以 Codex 实测为准，本报告不再重复原声明。Fix1 轮的完整门禁实测结果见 `deepseek-tasks/results/22-round22c7-fix1-report.md`，此处记录与本报告直接相关的复核：

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向与全量测试、`npm run build`、`git diff --check`：见 Fix1 报告实测记录。
- 本轮无 JS 修改，`node --check` 不适用。
- HEAD 必须为 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db` 必须保持 SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`、446464 bytes、UTC `2026-08-12T14:35:13.0684147Z`；测试只能使用 mock、`:memory:` 或临时目录。
- `pet-data.json` 不存在；桌宠冻结区零改动；无本轮 tmp/bak/orig/rej 调试产物。

等待 Codex 复验；Fix1 通过前不得开始 Round 22C8。
