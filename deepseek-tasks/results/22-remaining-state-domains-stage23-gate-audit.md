# 第22阶段｜剩余状态域审计与第23阶段准入判定

- 日期：2026-08-18
- 审计编号：PLAN-033
- 性质：**只读架构审计**。本轮未实施任何生产代码、测试、配置、路由、IPC、数据库、UI、主题、布局或视觉资产修改；未修改 App.vue、GenericResourceView.vue、MASTER-PLAN；未进入第23阶段。
- 结论状态：**不自行宣称审计已通过；等待 Codex 独立验收后决定是否关闭第22阶段。**

---

## 1. 实际扫描命令（本轮真实执行）

| 目的 | 命令 |
|---|---|
| TypeScript 门禁 | `npx tsc --noEmit --pretty false`（green-resources-manager 目录） |
| 定向测试（漫画/C8/C9/C1/C2/C6/媒体组/推荐等 10 文件） | `npx vitest run src/tests/comic-viewer-session.spec.ts src/tests/round22c8-detail-panel-state.spec.ts src/tests/round22c9-preview-request-boundary.spec.ts src/tests/round22c1-fix1-session-race.spec.ts src/tests/round22c1-game-running-ownership.spec.ts src/tests/round22c2-navigation.spec.ts src/tests/round22c6-resource-collection.spec.ts src/tests/folder-window-album-activity.spec.ts src/tests/media-group-ui-integration.spec.ts src/tests/recommendation-settings-toggle.spec.ts` |
| 定向逐文件隔离复跑（排除并行干扰） | 对上述 10 个文件逐一 `npx vitest run <file>` |
| 标准全量 | `npm run test:run`（含 pretest:run 的 `npm rebuild better-sqlite3`，共 2 次） |
| 用户指定参数全量 | `npm run test:run -- --silent=passed-only`（vitest 4 接受该参数） |
| 性能抖动隔离复跑 | `npx vitest run src/tests/recommendation-performance.spec.ts`（3 次） |
| Build | `npm run build` |
| Git 门禁 | `git rev-parse HEAD`、`git config --list`（pushurl/push.default）、`git diff --check`、`git status --short` |
| 数据库/备份/桌宠门禁 | PowerShell：`Get-FileHash -Algorithm SHA256`、`Get-Item`（大小/UTC mtime）、`Get-ChildItem` 统计、`Test-Path` |
| 代码结构扫描 | ripgrep 正则（ref/shallowRef/reactive/computed/watch/setTimeout/addEventListener/electronAPI.onX 等）+ 对 App.vue（1931 行）全文、GenericResourceView.vue（5600 行）全文分块逐行阅读 |

本轮已完整阅读的任务文档：MASTER-PLAN.md、CURRENT-STATE.md、22-design-report.md、22-design-report-v2-codex-acceptance.md、22-comic-viewer-visible-commit-identity-rejection-report.md、22-comic-viewer-visible-commit-identity-rejection-codex-acceptance.md。

本轮已完整阅读的代码：`src/App.vue` 全文；`src/components/GenericResourceView.vue` 全文；第22阶段相关 composables 全文或关键区段（useNavigation、useAppShell、useBackgroundTasks、useAppUsageTracking、useResourceCollection、useDetailPanelState、useResourceViewers、useComicViewerSession、createResourcePage、useResourceCRUD 注入点、useMediaGroups、useRecommendations、useFolderRecommendation、useFolderTree、useInlineFolderExpansion、useDescendantScan、useBatchImportCoordinator、useWorkspacePanels、stores/game-running.ts、utils/scopedResourceSaver.ts、utils/ResourceActionHandlers.ts 全部注册 handler、useVideoFolder/useVideoPlayback/useVideoThumbnail/useImageCache/useImagePages/useGameScreenshot 的订阅/清理扫描）。

---

## 2. App.vue 状态域清单（实际扫描，1931 行）

### 2.1 data() 字段（第 330~473 行）

| # | 字段 | 行号 | 状态所有者 | 写入方 | 消费方 | 生命周期 | 第二所有者/镜像 watcher | pending Promise 晚到风险 | 监听/计时/IPC 泄漏风险 | 阻碍第23阶段 UI 重构 | 分类 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A1 | theme | 332 | appearanceManager（useAppearance.ts 单例）为权威；App 仅镜像 themeId | appearance-changed 广播 handler（1208~1213，稳定引用 _appearanceChangedHandler） | themePackId computed（486~488）→ 模板图标 | beforeUnmount 移除监听（1562~1565）+ appearanceManager.dispose（1561） | 无（单一广播源） | 无（同步赋值） | 无（稳定引用已清理） | 否 | A |
| A2 | version | 333 | App 本地常量（mounted 读 package.json） | mounted | 模板（51） | 挂载一次 | 无 | 无 | 无 | 否 | B |
| A3 | isLoading | 334 | App 启动标志 | mounted 末尾置 false（1537） | 模板加载遮罩与各 v-show | 启动一次 | 无 | 无 | 无 | 否（第23阶段重做启动视觉） | B |
| A4 | showVersionModal / changelogEntries | 335~336 | App 本地 UI | mounted 依据 hasShowUpdateDialog（1539~1552）；onVersionModalClose（866~877） | 模板弹窗 | 随组件 | 无 | 无 | 无 | 否 | B |
| A5 | isInitialized | 337 | App 启动标志 | mounted SaveManager.init try/catch（1314~1329） | folder-window 提前返回判断（1214） | 启动一次 | 无 | init 异步但只置标志，失败也置 true，无晚到写业务状态 | 无 | 否 | B |
| A6 | isLogoClicked / themeAppMarkFailed | 338~339 | App 本地 UI | onLogoClick（658~667）/onLogoError（652~656） | logoIcon computed（637~640） | 随组件 | 无 | 无 | 无 | 否 | B |
| A7 | showFilterSidebar / isFilterSidebarLoading / currentFilterData | 341~346 | App 旧筛选镜像 | route watcher（1358/1360/1385）、resetFilterData（958~962）、updateFilterData（963~967，来自 router-view @filter-data-updated） | **无模板消费者**：FilterSidebar 已注册（321）但模板未渲染；真实 FilterSidebar 在 GRV 内（pageFilterData，GRV 845） | 随组件 | 与 GRV pageFilterData 不是竞争双写：App 只消费 GRV 向上 emit 的数据（单向），但该镜像已是死状态（只写不读） | 无 | 无 | 否（死状态，随第23阶段壳层重构删除） | B |
| A8 | hasCheckedFileLoss | 347 | App 文件丢失检测标志 | shouldCheckFileLoss/markFileLossChecked（680~687） | 同方法 | 随组件 | 无 | 无 | 无 | 否（真实检测在第26阶段删除安全前重审） | B/D |
| A9 | winRARInstalled / winRARPath / winRARExecutable | 349~351 | App 环境探测 | checkWinRARInstallation（mounted await，1455） | 压缩相关动作 | 启动一次 | 无 | 探测失败 catch 置 false，无晚到写 | 无 | 否 | B |
| A10 | safetyKeyEnabled / safetyKeyUrl | 353~354 | 设置（saveManager）为权威；App 镜像 | loadSafetyKeySettings（1448）+ safety-key-changed 广播（1514~1521，匿名监听） | setupSafetyKeyListener | 随组件；beforeUnmount 调 setSafetyKey(false,'')（1604~1610） | 无 | 无 | safety-key-changed 为匿名监听未移除（见 §2.4） | 否 | B |
| A11 | appZoomHintVisible / appZoomHintPercent / appZoomHintTimer / removeAppZoomChanged | 356~359 | App 缩放提示 | setupAppZoomListener（1270~1286） | 模板（4~6） | beforeUnmount 调 removeAppZoomChanged + clearTimeout（1612~1620） | 无 | 无 | 无（精确退订句柄已保存并幂等调用） | 否 | A |
| A12 | customAppTitle / customAppSubtitle | 361~362 | 设置（appearance settings）为权威；App 镜像 | mounted（1421~1426）+ 两个匿名广播监听（1484~1493） | 模板（49~50） | 随组件 | 无 | 无 | 匿名监听未移除（见 §2.4） | 否 | B |
| A13 | backgroundImagePath / backgroundImageUrl | 364~365 | appearance 广播驱动；App 持有展示 URL | background-image-changed 匿名监听（1503~1512）→ applyBackgroundImage（1011~1042） | pageContentStyle computed（642~648）、has-background 类 | 随组件 | 无（App 不再直接读旧设置，注释 1427~1428） | applyBackgroundImage 晚到只写 URL 展示，无持久化 | 匿名监听未移除（见 §2.4） | 否 | B |
| A14 | pages | 367 | pageConfigManager 配置为权威；App 缓存列表 | reloadCustomPages（763~804） | navGroups/resourcePages/buildBatchImportTargetPages | 随组件；custom-pages-updated 匿名监听触发重载（1524~1526） | 无 | reloadCustomPages 内 await 后写 this.pages/$router.push；App 根组件不卸载，无跨实例晚到 | 匿名监听未移除（见 §2.4） | 否 | B |
| A15 | isHomeMenuExpanded | 368 | App 导航 UI | toggleHomeMenu（879~881）、route watcher（1367~1369） | 模板子菜单（68~84） | 随组件 | 无 | 无 | 无 | 否 | B |
| A16 | pluginNavigationItems / handlePluginNavigationUpdate / pluginView | 370~378 | App 插件 UI | updatePluginNavigationItems（836~838）；plugin-show-custom-view 匿名监听（1477~1481） | 模板插件区 | beforeUnmount remove plugin-navigation-updated（1579~1581）+ closePluginView（1602） | 无 | 无 | plugin-show-custom-view 匿名监听未移除（见 §2.4） | 否 | B |
| A17 | viewConfig / navItems | 379~453 | App 静态配置 | reloadCustomPages（769~784） | viewConfig 被 navGroups/footerNavItems 消费；navItems 仅 reloadCustomPages 写入、模板未消费（遗留字段） | 随组件 | 无 | 无 | 无 | 否（navItems 为死字段候选，第23阶段清理） | B |
| A18 | hasTabs / activeTabIsHome | 455~456 | TabBar 组件拥有标签页；App 镜像两个派生布尔 | onTabsChanged（1077~1085）、checkActiveTabIsHome（1088~1098）、mounted 初始化（1229~1234） | 模板（侧栏/TabBar 可见性，17/20/40） | 随组件 | 无（App 不持有 tabs 数组本体） | 无 | 无 | 否 | A |
| A19 | registryCategories / unsubCategoriesChanged / registryReloadTimer | 458~460 | useCategoryRegistryOverlay 加载为权威；App 缓存投影 | initCategoryRegistryOverlay（811~820）+ 300ms 防抖 timer | resourcePages/customCategoryNavItems computed（533~540） | beforeUnmount clearTimeout + unsub（1573~1574） | 无 | 防抖回调晚到只重载缓存；根组件不卸载 | 无（timer 与订阅均精确清理） | 否 | A |
| A20 | batchImportCoordinator | 462 | useBatchImportCoordinator 模块单例（useBatchImportCoordinator.ts 468~471） | coordinator 内部 phase 机 | 模板共享对话框（253~272）、GRV 同单例 | beforeUnmount coordinator.close（1599）+ phase watcher stop（1593~1596）+ ESC/焦点清理（1587~1597） | 无（App 与 GRV 共享同一实例，非双所有者） | confirm/navigate 链路由 coordinator operationId + waiter 取消保护 | 无 | 否 | A |
| A21 | _homeOpenBatchImportHandler / _appearanceChangedHandler | 464~465 | 稳定引用槽（为 removeEventListener 服务） | mounted（1497~1500 / 1205~1213） | beforeUnmount 精确移除（1562~1565 / 1583~1586） | 随组件 | 无 | 无 | 无 | 否 | A |
| A22 | _batchImportPrevFocus / _batchImportEscHandler / _batchImportModalCleanup / _batchImportPhaseWatcherStop | 467~472 | Fix1/Fix2/Fix3 焦点与 ESC 生命周期槽 | openFromGlobal 流程（1223~1266） | _teardownBatchImportModal（934~953）在 ESC/遮罩/关闭/选目标/卸载共用 | beforeUnmount 全部清理（1587~1597） | 无 | 无 | 无（done 标志幂等） | 否 | A |

### 2.2 computed（第 475~648 行）

isFolderWindow（476）、sidebarStyle（480）、sidebarToggleStyle（483）、themePackId（486）、mainContentStyle（490）、currentPageConfig（493）、currentViewOwnsHeader（509）、mainNavViewIds（526）、resourcePages（533）、customCategoryNavItems（538）、isResourcePageActive（542）、footerNavItems（546）、hiddenNavViewIds（563）、navGroups（568）、themeAppMarkUrl（630）、logoIcon（637）、pageContentStyle（642）。全部为派生只读：样式类委托 useAppShell（C3 已收口），导航投影委托 useCategoryRegistryOverlay，无第二状态所有者。**全部分类 A/B（派生适配）。**

### 2.3 watch / 计时器 / IPC

| # | 项 | 行号 | 说明 | 分类 |
|---|---|---|---|---|
| W1 | route watcher（this.$watch） | 1346~1381 | 唯一路由 watcher：persistCurrentView 委托 useNavigation（1363，C2 收口）+ 筛选镜像写入（1358/1360，死镜像 A7）+ isHomeMenuExpanded 展开。Vue 实例卸载自动停止 | A（导航）+ B（筛选镜像部分） |
| W2 | 批量导入 phase watcher | 1247~1266 | this.$watch 返回 stop 句柄保存于 _batchImportPhaseWatcherStop，beforeUnmount 调用（1593~1596） | A |
| T1 | appZoomHintTimer | 1278~1281 | setTimeout 2 秒自动隐藏；beforeUnmount clearTimeout（1617~1620） | A |
| T2 | registryReloadTimer | 815~818 | 300ms 防抖；重入先 clearTimeout；beforeUnmount 清理（1573） | A |
| T3 | printDiskInfo 内 1 秒延迟 | 698 | fire-and-forget 控制台打印，无任何状态写入/持久化 | B |
| I1 | electronAPI.onAppZoomChanged | 1272 | 保存 removeAppZoomChanged 句柄；beforeUnmount 调用（1613~1616） | A |
| I2 | electronAPI.setSafetyKey(false,'') | 1605~1609 | beforeUnmount 清理全局快捷键（非 await，catch 容错） | A |
| I3 | electronAPI.onSafetyKeyTriggered | 1530~1533 | 空体回调（主进程已处理），未退订 | B（见 §2.4） |

### 2.4 App.vue 挂载期监听器处置矩阵

| 监听 | 注册行 | 引用形式 | 卸载移除 | 评估 |
|---|---|---|---|---|
| appearance-changed | 1208 | 稳定引用 _appearanceChangedHandler | 1563 ✓ | 无泄漏 |
| keydown（ESC，document） | 1243 | 稳定引用 _batchImportEscHandler | 1589 ✓ | 无泄漏 |
| plugin-navigation-updated | 1474 | 方法引用 handlePluginNavigationUpdate | 1580 ✓ | 无泄漏 |
| home-open-batch-import | 1500 | 稳定引用 _homeOpenBatchImportHandler | 1584 ✓ | 无泄漏 |
| plugin-show-custom-view | 1481 | 匿名 | ✗ | 根组件生命周期 = 渲染进程生命周期；每窗口独立渲染进程，无累积 |
| custom-app-title-changed | 1484 | 匿名 | ✗ | 同上 |
| custom-app-subtitle-changed | 1490 | 匿名 | ✗ | 同上 |
| background-image-changed | 1503 | 匿名 async | ✗ | 同上 |
| safety-key-changed | 1514 | 匿名 async | ✗ | 同上 |
| custom-pages-updated | 1524 | 匿名 | ✗ | 同上 |
| onSafetyKeyTriggered（IPC） | 1530 | 匿名 | ✗ | 同上（空体） |

**评估**：App.vue 是每个渲染进程的根组件，挂载一次、随窗口销毁；上述匿名监听不存在"同一 window 上重复挂载累积"的可能（主窗口与文件夹窗口是独立渲染进程）。因此不构成"无法证明的泄漏"，不满足 C 类触发条件；归入 **B 类卫生项**，在第23阶段壳层重构时统一改为稳定引用 + 卸载移除。

### 2.5 async 初始化与晚到回调

mounted（1197~1553）为单链 await：SaveManager.init → reloadCustomPages → navigation.restoreLastView（1342）→ 服务 init → appearanceManager.init → checkFirstLoginAchievement → printDiskInfo（后台）→ prefetchResourceViews（idle）→ usageTracking.start（1445）→ loadSafetyKeySettings → backgroundTasks.register/loadAutoBackupSettings（1451~1452）→ checkWinRARInstallation → pluginManager。folder-window shell 在 1211~1228 提前返回（不注册主窗口监听、不启动 usageTracking，C5 边界保持）。除 printDiskInfo/prefetchResourceViews 两个无状态写后台任务外，所有 await 后续写入均为根组件自有启动状态；**不存在跨实例晚到写生产状态路径**。

### 2.6 与 GRV 重复业务域核对

- 游戏运行/时长：App.vue **零**游戏状态（C1 已删除 runningGames Map；C5 已删除使用时长死字段）。该域现仅存在于 useGameRunningStore + GRV。无重复。
- 导航/lastView：仅 useNavigation 一份（C2）。无重复。
- 批量导入：模块单例 coordinator（A20）。无重复。
- 筛选：App 侧为死镜像（A7），GRV 侧 pageFilterData 为真实渲染源；单向 emit，不构成竞争。第23阶段删除 App 死镜像即可。

---

## 3. GenericResourceView.vue 状态域清单（实际扫描，5600 行）

### 3.1 顶层 ref / shallowRef / reactive 分类

**集合与加载（C6 收口）**

| 状态 | 行号 | 所有者 | 写入方 | 分类 |
|---|---|---|---|---|
| items | 1400 | 页面工作集；**加载/水合写入唯一位于 useResourceCollection**（1411~1446；dispose 3967） | collection.loadData/loadScoped；其余为显式编辑动作（CRUD/handler/批量操作） | A |
| isLoadingData / hasLoadedData | 1447~1448 | collection 的 Ref 别名 | 仅 collection | A |
| isElectronEnvironment | 1401 | setup 快照 | 仅 1941 一次性赋值 | B |
| searchQuery / sortBy | 1402~1403 | 注入 createResourcePage/useResourceFilter | 工具栏事件 | B |

**详情面板与预览（C8/C9 收口）**

| 状态 | 行号 | 所有者 | 分类 |
|---|---|---|---|
| detailPanel（isOpen/selectedItem/show/close/dispose） | 1861~1866 | **useDetailPanelState 唯一所有者**；createResourcePage 经 DI 共享同一 controller（createResourcePage.ts 27/101/185，GRV 3279）；dispose 3969 | A |
| showDetailModal | 1870 | 只读 computed = detailPanel.showDetailDialog（无第二份布尔、无镜像 watcher，注释 1868~1869） | A |
| detailPages | 1856 | Ref 本体由 GRV 创建，**唯一写入方为 previewLoader（C9）** | A |
| previewLoader（isLoading/error/generation/dispose） | 1883~1896 | useResourceViewers 唯一请求边界；dispose 3972 | A |
| imagePagesComposable / imageCacheComposable | 1873~1876 / 3142~3151 | 分页与缓存；只读消费 detailPages | A |

**漫画查看器会话（PLAN-030/031/032 收口，ACCEPT-033 通过）**

| 状态 | 行号 | 所有者 | 分类 |
|---|---|---|---|
| currentAlbum / pages / currentPageIndex / isOpen（showComicViewer） | 由 useComicViewerSession 拥有（GRV 不再定义，注释 1852~1853；返回绑定 4748~4753） | useComicViewerSession 唯一所有者；generation + 权威身份 + lease + commitOpen；dispose 3974 | A |

**游戏运行与时长（C1/Fix1 收口）**

| 状态 | 行号 | 所有者 | 写入方 | 消费方 | 生命周期 | 分类 |
|---|---|---|---|---|---|---|
| gameRunningStore.runningGames | 1947 | **stores/game-running.ts 唯一所有者** | addRunningGame（context 2635~2645，仅 launchExecutable 成功路径）；consumeRunningGame 一次性消费（2530/2579） | isResourceRunning（1965~1969）、筛选、时长计算 | 跨页面持久（窗口级 Pinia） | A |
| gameInitialPlayTimes（Map） | 1950 | GRV 本地"启动时基线 playTime"缓存 | saveInitialPlayTime context（2660~2663）；handleRequestUpdatePlaytime 首次补录（3801~3803） | terminateGame（2533~2534）、handleGameProcessEnded（2585~2586）、handleRequestFinalPlaytime（3826） | 消费即 delete（2545/2590/3834） | A（受 store pid 守卫门禁；多实例各自缓存但取值幂等，见 §5.4） |
| playtimeUpdateTimer | 1953（let） | GRV 本地 | onMounted 3929~3941 setInterval | onBeforeUnmount clearInterval 4003~4006 | 对称注册/清理 | A |
| gameProcessEndedUnsubscribe | 1955（let） | preload 精确退订句柄 | onMounted 3900~3904 | onBeforeUnmount 3998~4001（幂等置 null） | 对称 | A |
| showTerminateConfirmDialog / resourceToTerminate | 1958 / 1962 | 对话框 UI | context.showTerminateConfirmDialog（2670~2674） | 模板 | 随组件 | B |

**阅读器/播放器本地开关（小说/PDF/TXT/EPUB/视频/音频）**

| 状态 | 行号 | 分类 |
|---|---|---|
| currentReadingNovel / showNovelReader / showEbookReaderV2 / ebookReaderV2FilePath | 1926~1929 | B（查看器会话重构归第25阶段，见 §5.3） |
| novelReaderResourceRef | 1932~1938 | B（只读派生） |
| ebookNavigation / ebookBookAvailable / ebookRendition / ebookReaderRef | 2794~2807 | B（epubjs 句柄随 v-if 子组件销毁；第25阶段统一） |
| videoFolderComposable / videoPlaybackComposable / videoThumbnailComposable | 1474~1476 | A（composable 内无全局监听/计时器；缩略图用临时 video 元素成对 add/removeEventListener） |

**文件夹树 / 内联展开 / 后代扫描（Phase 15 收口）**

| 状态 | 行号 | 所有者 | 分类 |
|---|---|---|---|
| folderTree（expandedIds/childrenCache/nodeStates/广播 seq/搜索 reqId） | 1040 | useFolderTree 唯一所有者；内部 onBeforeUnmount 自动 dispose（useFolderTree.ts 326~330）；setPageId watcher（GRV 1378） | A |
| expansion（expandedFolderId/expandedChildren/…） | 1051~1068 | useInlineFolderExpansion；disposeExpansion 于 3984 | A |
| descendantScan | 1010~1016 | useDescendantScan；scanOpId 门禁；dispose 3982 | A |
| watch(showFolderPicker) | 1018~1028 | 驱动 descendantScan；setup watch 随卸载自动停止 | B |
| folderComposable（folders） / folderActions / mutationRefresh | 898 / 1786~1798 / 1803~1817 | useResourceFolders / useResourceFolderActions / useInlineFolderMutationRefresh | A |
| folderChildCounts | 1170 | 页面本地计数缓存 | B |
| showFolderDialog…deletePreviewError（文件夹对话框族 1000~1046） | — | 对话框 UI；真实变更经 folderComposable/folderActions + sourceOpId 回声抑制 | B |
| pendingFolderContext / resolveImportFolderTarget | 1038 / 1140~1149 | 批量导入目标快照（文件夹窗口固定作用域，1141~1143） | B |

**媒体组（Phase 16）**

| 状态 | 行号 | 所有者 | 分类 |
|---|---|---|---|
| mg（groups/ungrouped/分页/扫描/订阅） | 901 | **useMediaGroups 唯一所有者**：ungroupedOpId 门禁（useMediaGroups.ts 58/119~141）、回声抑制 pendingSourceOpIds（69~91）、IPC 订阅 disposer + onUnmounted 自动退订（316~326） | A |
| viewMode / selectedGroup / showGroup*Dialog / merge* / addMember* / changeMainSelected / groupMutating / showGroupContextMenu / groupContextMenuPos | 900 / 902~914 / 933~934 / 976~977 | GRV 对话框/选择 UI；变更前 fetchGroup 刷新并以 expectedVersion 提交，VERSION_CONFLICT 有处理（4370~4384 等） | B |
| mg.currentGroup（composable 内） vs GRV selectedGroup | useMediaGroups.ts 44 vs GRV 908 | currentGroup 仅为 fetchGroup 结果缓存，GRV 不消费它；selectedGroup 是详情面板选择，不构成双写竞争 | B（见 §5.2） |

**推荐（Phase 19）**

| 状态 | 行号 | 所有者 | 分类 |
|---|---|---|---|
| detailRecommendations / folderRecommendations | 4661~4676 | **useRecommendations 唯一所有者**：operationId 门禁（useRecommendations.ts 90~158）、retryTimer 清理（83~88）、recommendations-toggled 同引用 add/remove（225/232）、onBeforeUnmount disposed（227~233） | A |
| detailRecContext / folderRecContext | 4649~4672 | 只读 computed（文件夹窗口强制 null，4651/4667） | A |
| 反馈（dismiss/reduceTag/clear） | 4679~4698 | recommendationFeedbackOwner 单例 | A |
| recFolder（activeRecommendationFolderId 等） | 1381~1382 | useFolderRecommendation；卸载 resetActiveRecFolder（3980） | A |

**深链与路由（Phase 19 Round 2）**

| 状态 | 行号 | 所有者 | 分类 |
|---|---|---|---|
| deepLinkOpId / deepLinkDisposed / lastDeepLinkPageId / lastConsumedFingerprint / lastInvalidFingerprint | 2358~2363 | 统一深链唯一 watcher（2473~2489）；pageId 切换递增 opId + 清指纹；busy 门禁（2396~2398/2407~2409）；replace 后复位指纹（2444~2452）；卸载 deepLinkDisposed=true + ++opId（3978~3979） | A |

**收藏 / 分类 / 批量 / Tag**

| 状态 | 行号 | 分类 |
|---|---|---|
| disposeFavoriteChanged / handleFavoriteBroadcast | 3866 / 2331~2355 | A（favoriteService 广播；canonical 身份双重匹配；卸载 3986~3990） |
| favoritesFilterActive / handleToggleFavorite | 2232 / 2238 | A |
| categoryPickerVisible / categoryPickerMode / categoryPickerMembers / categoryPickerSkipped | 2241~2244 | B（对话框 UI） |
| isMultiSelectMode / selectedItems | 1406~1407 | B（选择 UI） |
| showBatchAddTagDialog / showBatchDeleteTagDialog / showBatchDeleteConfirmDialog | 1458 / 1461 / 1464 | B |
| handleBatchAddTagConfirm / handleBatchDeleteTagConfirm / handleBatchDeleteConfirm | 2010~2134 | B（写回仅限当前 items + saveData，身份来自页面内查找） |
| showBookmarkImportDialog / bookmarkImportDialogRef | 1454~1455 | B |
| showScraperDialog / scraperMatches / scraperCurrentItem | 1959~1961 | B |

**保存与回写**

| 状态 | 行号 | 分类 |
|---|---|---|
| scopedSaver + saveData | 1726~1761 | A（scoped 模式逐资源串行队列 + 快照差分；normal 模式整页 sqliteSavePageResources；错误脱敏） |
| filterComposable（filterStates） | 2214 | A（useResourceFilter；stopLocaleWatch 于 3991~3993） |
| pageFilterData / pageFilterLoading / publishFilterData | 845~851 | A（页面内 FilterSidebar 唯一渲染源；向上 emit 兼容） |
| audioDurationInFlight（single-flight Set） | 1471 | B（finally 清理，3772~3788） |

**工作区外壳与页头**

| 状态 | 行号 | 分类 |
|---|---|---|
| workspaceLeftOpen / workspaceRightOpen | 832~837 | A（useWorkspacePanels；右栏关闭→详情关闭单向桥 4193~4202） |
| pageHeaderTitle / Description / Icon | 840~842 | B（只读派生） |
| dialogConfig / supportsRunningTracking / detailPanelType / shouldShowPreview / isAnimeWithFolderVideos / emptyStateKind / pathUpdate*（3103~3138）/ contextMenuItems（2136）/ toolbarConfig（938）/ mgUngroupedItems（946） | — | B（只读派生） |

### 3.2 watch 清单（GRV）

| watcher | 行号 | 门禁 | 分类 |
|---|---|---|---|
| watch(currentPageId → folderTree.setPageId) | 1378 | immediate；setup 作用域随卸载停止 | B |
| watch(showFolderPicker) | 1018~1028 | 同上 | B |
| 统一深链 watcher | 2473~2489 | opId/指纹/disposed 三重门禁（§3.1 深链表） | A |
| watch([pageConfig.id, resourceType] → collapseFolder) | 4017~4020 | 同步折叠 | B |
| watch(favoritesFilterActive → collapseFolder) | 4023~4027 | 同步折叠 | B |
| watch(items.length → 富集作业) | 4030~4050 | 100ms 延迟后 checkFileExistence/calculate*/refresh*（见 §5.6 备注） | B |

### 3.3 计时器 / 监听器 / IPC（GRV）

| 项 | 注册 | 清理 | 结论 |
|---|---|---|---|
| playtimeUpdateTimer（setInterval 1s） | 3929~3941 | clearInterval 4003~4006 | 对称 ✓ |
| game-request-update-playtime / game-request-final-playtime | 3925~3926 | removeEventListener 3995~3996（同函数引用） | 对称 ✓ |
| electronAPI.onGameProcessEnded | 3900~3904 | 精确 unsubscribe 3998~4001 | 对称 ✓（ACCEPT-013 已核） |
| electronAPI.onGlobalScreenshotTrigger | 3907~3910 | removeGlobalScreenshotListener / removeAllListeners('global-screenshot-trigger') 4008~4012 | 对称 ✓ |
| onFavoriteChanged 广播 | 3866 | disposeFavoriteChanged 3986~3990 | 对称 ✓ |
| useFolderTree onMediaFoldersChanged | useFolderTree.ts 269~271 | 内部 disposer，onBeforeUnmount 326~330 | 对称 ✓ |
| useMediaGroups onMediaGroupsChanged | useMediaGroups.ts 309~312 | 内部 disposer + onUnmounted 323~326 | 对称 ✓ |
| useRecommendations recommendations-toggled（×2 实例） | useRecommendations.ts 225 | onBeforeUnmount 232 | 对称 ✓ |
| setTimeout：1438（筛选发布 100ms）/3505/3557（同）/3662/3709（10ms 批间节流）/4036（100ms） | — | 无显式清理 | 全部为纯 UI 发布/节流的微延时；组件卸载后回调只触达已废弃实例的 items/filter 数据，无持久化写入（1438/3505/3557 仅 publishFilterData；3662/3709 在批内；4036 后进入富集作业，见 §5.6） | B |

### 3.4 onMounted / onBeforeUnmount 完整核对

- onMounted（3863~3962）：收藏广播订阅（scoped 提前返回之前注册）→ collection 加载（scoped/normal 分支）→ 深链消费 → loadFolders → 分页设置 → 进程结束订阅 → 截图监听 → 时长监听/计时器 → 富集作业。scoped 分支在 3874~3879 提前返回（不注册主窗口监听，与 C6 边界一致）。
- onBeforeUnmount（3965~4013）：collection.dispose → detailPanel.dispose → previewLoader.dispose → comicViewerSession.dispose → unregisterImportContext → deepLinkDisposed/++opId → resetActiveRecFolder → descendantScan.dispose → disposeExpansion → disposeFavoriteChanged → stopLocaleWatch → 两个 playtime 监听移除 → gameProcessEndedUnsubscribe → clearInterval → 截图监听移除。**全部 disposer 在卸载执行且幂等（各 composable 内部 disposed/alive 标志防重入）。**

---

## 4. A/B/C/D 分类汇总表

| 分类 | 数量 | 状态域 |
|---|---|---|
| A 已正确收口 | 34 | App：appearance 镜像、缩放提示、标签页派生标志、注册表 overlay、批量导入单例、导航（useNavigation）、壳层（useAppShell）、后台任务（useBackgroundTasks）、使用时长（useAppUsageTracking）。GRV：资源集合（C6）、详情面板（C8）、详情预览（C9）、漫画会话（PLAN-030/031/032）、items 写入口径、detailPages 写入口径、游戏运行 store、时长计时器/退订、useFolderTree、useInlineFolderExpansion、useDescendantScan、useResourceFolders/Actions/mutationRefresh、useMediaGroups 数据与订阅、useRecommendations ×2、useFolderRecommendation、统一深链、收藏广播、scopedSaver/saveData、useResourceFilter、pageFilterData、useWorkspacePanels、createResourcePage/detailPanel DI、useVideoFolder/Playback/Thumbnail、feedback owner |
| B 合理组件局部 UI 状态（随第23阶段 UI 重构处理） | 40+ | App：启动/版本/日志/logo/WinRAR/安全键/缩放提示可见性、自定义标题、背景 URL、pages 缓存、导航展开、插件视图、hasTabs 镜像、**死筛选镜像（A7）**、**匿名监听卫生项（§2.4）**、navItems 死字段。GRV：全部对话框开关（文件夹/删除/Tag/分类/书签/刮削/终止）、多选与选择集、picker 状态、媒体组对话框/选择/合并分页、阅读器与 EPUB 句柄开关、folderChildCounts、audioDurationInFlight、pathUpdate* 派生、contextMenuItems 派生、微延时 setTimeout 族 |
| C 第22阶段硬阻断候选 | **0** | 无（§5 逐项给出否决证据） |
| D 后续阶段职责 | 6 | 小说/PDF/TXT/EPUB 阅读器会话统一（第25阶段查看器）；游戏启动流程与时长广播整合（第25阶段游戏启动）；挂载富集作业取消语义（第23阶段页面壳重构或第25阶段）；saveData 全页覆盖语义（第26阶段删除/事务安全统筹）；文件丢失检测真实链路（第26阶段）；桌宠（第29阶段，冻结） |

---

## 5. 重点复核项目（任务 §八 十项逐一独立复核）

### 5.1 推荐状态是否已由 useRecommendations 拥有，GRV 是否只剩适配

**是。** useRecommendations.ts 独占 reactive state（65~78）、operationId 门禁（90~158：新请求先递增 opId；结算前检查 disposed + opId 一致）、retryTimer 唯一清理入口（83~88）、recommendations-toggled 监听同函数引用注册/移除（225/232）、onBeforeUnmount disposed（227~233）。GRV 仅提供 nullable context computed（4649~4672，文件夹窗口强制 null）与模板消费；无任何第二份 hits/loading/ref 或镜像 watcher。**分类 A。**

### 5.2 媒体组状态是否存在第二所有者或异步资源串写

**否。** 组数据/未分组/分页/扫描状态与 IPC 订阅唯一位于 useMediaGroups（ungrouped 请求带 opId 门禁，119~141；广播回声按 sourceOpId 抑制，88~91；disposer + onUnmounted 自动退订，316~326）。GRV 的 selectedGroup 是详情面板选择态：每次变更前 `await mg.fetchGroup(selectedGroup.value.id)` 刷新并以 `selectedGroup.value.version` 作为 expectedVersion 提交（4372/4391 等），后端版本冲突返回 VERSION_CONFLICT 且有 toast 处理；mg.currentGroup 仅是 fetchGroup 的顺带缓存，GRV 不读不写它，不构成双所有者。handleGroupPlay 的跨页主资源查找先查当前 items、再走 sqliteGetPageData 兜底（4417~4443），按 canonical identity + resourceId 双匹配，不会写错资源。**分类 A/B。**

### 5.3 小说/PDF/TXT/EPUB/视频/音频查看器是否有必须在第23阶段前修复的生命周期问题

**否（无硬阻断；存在已记录的展示级残留，归 B/D）。** 实际调用链：handleResourceAction → getActionHandler('openNovelReader') → openNovelReaderHandler（ResourceActionHandlers.ts 390~558）。该 handler 的持久化（updateResource 写 visitedSessions）按传入资源 id 精确定位 items 实例（GRV 2618~2631），**先于**查看器显示且与显示顺序无关——无论 A/B 打开顺序如何交错，visitedSessions 只写到被点击的资源本体，不存在跨资源串写；显示侧 setCurrentNovel/showNovelReader/showEbookReaderV2 为同步赋值，最坏情形是"晚到链把先点击的小说显示出来"（展示级 stale，无持久化后果），且该异步窗口仅为 getGlobalSettings/updateReadingStats 两个本地快速读取。无监听器、无计时器、无 IPC 订阅。EPUB/PDF 句柄（ebookRendition/ebookNavigation）随 v-if 子组件树销毁。视频/音频：useVideoFolder/useVideoPlayback 无全局监听；useVideoThumbnail 使用临时 video 元素且成对 add/removeEventListener + timeout 清理（500~533/704~721）。**分类：B（第23阶段 UI 局部）+ D（第25阶段统一查看器会话时与漫画会话同规格收敛）。**

### 5.4 游戏启动、终止确认、运行时长是否仍有 App/GRV/store 重复所有权

**否。** runningGames 唯一所有者为 stores/game-running.ts（C1/Fix1，ACCEPT-013 已核）；App.vue 无任何游戏状态。完成信号双通道（terminateGame 返回值 / onGameProcessEnded 事件）共用同一 `consumeRunningGame(gameId, expectedPid)` pid 一次性消费门槛（game-running.ts 90~102；GRV 2530/2579），只有首个匹配消费才写 playTime + 删初始缓存 + saveData。gameInitialPlayTimes 是 GRV 本地"启动基线"缓存而非第二份运行状态：其值在启动成功时由 handler 写入（2660~2663）、在消费时删除（2545/2590/3834）；多 GRV 实例（主窗口+文件夹窗口）各自缓存，但 handleRequestUpdatePlaytime 首次补录取的是当时未递增的 playTime（3801~3803），计算结果与启动实例一致（total = 基线 + 会话秒数），无分歧写入。时长 interval 与两个 window 事件监听在 onMounted/onBeforeUnmount 对称注册/清理（§3.3）。**分类 A（时长 interval 的多实例重复派发为第25阶段游戏启动整合的优化点，非阻断）。**

### 5.5 批量添加、批量编辑、批量删除和 Tag 弹窗是否只是合理 UI 局部状态

**是。** showBatchAddTagDialog/showBatchDeleteTagDialog/showBatchDeleteConfirmDialog（1458/1461/1464）、多选模式（1406~1407）、对话框确认回调（2010~2134）全部为 GRV 组件局部：布尔开关 + 选择集 + 同步遍历 items 写回 + saveData。批量导入主流程由模块单例 coordinator 拥有（App 与 GRV 共享同一实例，operationId/cfLocked/waiter 取消语义，useBatchImportCoordinator.ts 216~449）；GRV 的 registerPageContext（1765~1783）带 clearContext/unregisterImportContext 对称注销（1767/3976）。**分类 A/B。**

### 5.6 文件夹树、内联展开、收藏、分类是否已有明确 composable/service 所有者

**是。** 文件夹树：useFolderTree（节点 token 90~101、搜索 reqId 201~215、广播 seq 门禁 262~263、disposed 314~321、内部 onBeforeUnmount dispose）。内联展开：useInlineFolderExpansion（dispose 于 GRV 3984；token 失效语义见其 131~139）。后代扫描：useDescendantScan（scanOpId 42、dispose 110~111、GRV 3982）。收藏：favoriteService.toggleFavorite + onFavoriteChanged 广播 + scopedResourceSaver 白名单快照补丁（GRV 2331~2355；canonicalTypeOf 双重匹配防错配）。分类：CategoryPickerDialog + useCategories/useCategoryMembers 服务链（对话框状态 2241~2244 为局部 UI）。文件夹变更走 useResourceFolderActions + useInlineFolderMutationRefresh（1786~1817）。**分类 A。**

**挂载富集作业备注（D/B）**：checkFileExistence（3496~）、calculateResourceSizes（3564~）、calculateMangaPagesCounts（3604~）、calculateAnimeVideoCounts（3668~）、refreshUnknownVideoDurations/refreshUnknownAudioDurations（3700~/3757~）在 onMounted 与 items.length watcher（4030~4050）触发，**无卸载取消**。理论情形：用户在长批作业中途离开页面，作业在已卸载实例上继续并最终 saveData，可能以旧快照覆盖同页（pageId 由 props 固定，**不可能写到其他页面/其他资源**）。这是应用级 saveData 整页覆盖语义的既有特性（先于第22阶段存在），无重复所有者、无跨资源写错、无可复现的用户可见损坏证据；记录为第23阶段页面壳重构时的取消候选（或第26阶段保存事务统筹），**不满足 C 类触发条件**。

### 5.7 深链、路由切换和页面卸载是否存在旧请求晚到

**已防护。** 统一深链 watcher（2473~2489）是唯一深链入口：pageId 切换递增 deepLinkOpId 并清指纹（2476~2483）；busy 门禁在 isLoadingData/!hasLoadedData 时暂存 deepLinkToConsume（2396~2398/2407~2409）；消费前 `if (deepLinkDisposed || thisOpId !== deepLinkOpId) return`（consumeValidatedResourceReference 2385~2386、consumeFolderDeepLink 2416~2418、consumeMediaGroupDeepLink 同）；router.replace 成功后复位指纹（2444~2452）；卸载置 deepLinkDisposed=true + ++opId（3978~3979）。路由切换对集合加载的影响由 useResourceCollection 的 generation/disposed 门禁覆盖（C6）。**分类 A。**

### 5.8 saveData、活动记录和资源字段回写是否还有未受身份约束的异步入口

**全部受约束。** 逐入口核对：
1. updateViewInfo（漫画浏览 activity/save）：lease 门禁（2682）+ resourceIdentityKey 完整权威身份匹配，null key 直接 return（2684~2687）。
2. onViewActivity（preview handoff）：resourceIdentityKey null 直接 return（1907~1909）。
3. updateResource（handler context）：按 handler 传入的 id 在 items 精确查找（2618~2631）；调用方均为"对被点击资源本体"的 handler，同页 id 由 `${Date.now()}_${random}` 生成，无已证实的跨类型碰撞风险（记录为 B 备注）。
4. updateReadingStats（小说）：按 novelId 查找，先于/独立于显示。
5. terminateGame/handleGameProcessEnded：store.consumeRunningGame pid 守卫为唯一副作用门槛（2530~2547/2579~2596）。
6. 截图自动封面回调（1832~1848）：触发时实时查 items，仅 coverPath 为空才写，写后 saveData；无陈旧闭包。
7. handleRequestUpdatePlaytime/FinalPlaytime：按 gameId 查 items，仅修改 playTime 显示值/初始缓存，最终保存由消费路径负责。
8. 批量 Tag/删除：遍历 selectedItems 的 id 在当前 items 查找。**无未受约束的异步回写入口。分类 A。**

### 5.9 App.vue 与 GRV 是否仍有相同业务域的重复 refs

**无。** §2.6 已核对：游戏（App 零状态）、导航（useNavigation 一份）、批量导入（单例）、筛选（App 死镜像只写不读，非竞争）。左右栏/窗口状态：App 侧为 useAppShell（左侧导航壳）+ TabBar 镜像布尔；GRV 侧为 useWorkspacePanels（页面内左右工作区），二者是不同层级的壳，不镜像同一状态。全局播放器：GlobalAudioPlayer.vue 作为 App 模板单例组件挂载（183），自身拥有播放状态；GRV 无音频播放器状态。**分类 A。**

### 5.10 所有 disposer 是否在卸载时执行且幂等

**是。** App.vue：shell.dispose（幂等，C3）、backgroundTasks.dispose（幂等，C4 Fix2）、appearanceManager.dispose、usageTracking.dispose（幂等，C5）、removeAppZoomChanged、clearTimeout(appZoomHintTimer/registryReloadTimer)、unsubCategoriesChanged、四个稳定引用监听移除、phase watcher stop、_teardownBatchImportModal（done 标志幂等）、coordinator.close、setSafetyKey(false)。GRV：collection/detailPanel/previewLoader/comicViewerSession/disposable 四件套（各自 disposed 标志）+ unregisterImportContext + deepLinkDisposed + descendantScan.dispose + disposeExpansion + disposeFavoriteChanged + stopLocaleWatch + 监听/计时器对称清理 + 截图监听移除；useFolderTree/useMediaGroups/useRecommendations 在自身 onBeforeUnmount/onUnmounted 自动清理。**分类 A。**

---

## 6. 异步 generation / dispose / identity 门禁核对总表

| 门禁 | 位置 | 机制 | 结论 |
|---|---|---|---|
| 资源集合加载 | useResourceCollection.ts 76~77/119~123/129/152/158/170~177 | generation + disposed；旧请求晚到不覆盖 items/flags/回调 | ✓ |
| 详情打开/选中 | useDetailPanelState.ts 63~85 | disposed 门禁 show/close/dispose | ✓ |
| 详情预览 | useResourceViewers.ts 136~155/303~310/315~324 | generation + currentRequestIdentity + isOpen + disposed；close 仅清当前身份；字段回写按完整身份找 items | ✓ |
| 漫画会话 | useComicViewerSession.ts 195~210/232~238/252~261/351~372/374~393 | generation + 权威身份 + lease + commitOpen 原子可见提交；identity 缺失 fail-closed；close 不重开 | ✓（ACCEPT-033） |
| GRV 漫画回写 | GenericResourceView.vue 2680~2700 / 1905~1922 | lease + resourceIdentityKey（null 拒绝） | ✓ |
| 统一深链 | GenericResourceView.vue 2358~2363/2396~2409/2444~2452/2473~2489/3978~3979 | opId + 指纹 + disposed + busy 暂存 | ✓ |
| 文件夹树 | useFolderTree.ts 90~101/201~215/262~263/314~321 | 节点 token + 搜索 reqId + 广播 seq + disposed | ✓ |
| 后代扫描 | useDescendantScan.ts 39~42/110~111 | scanOpId + disposed | ✓ |
| 内联展开 | useInlineFolderExpansion.ts 131~139 | token 失效 + dispose | ✓ |
| 媒体组 ungrouped | useMediaGroups.ts 58/119~141/310 | opId + alive | ✓ |
| 推荐 | useRecommendations.ts 80~81/90~104/140~158/227~233 | operationId + disposed + retryTimer | ✓ |
| 游戏完成信号 | stores/game-running.ts 90~102 | consumeRunningGame pid 一次性消费 | ✓（ACCEPT-013） |
| 后台任务 | useBackgroundTasks（C4 Fix2） | lifecycleActive + generation | ✓（ACCEPT-019/020） |
| 使用时长 | useAppUsageTracking（C5） | phase 机 + disposed + endRequestedWhileStarting | ✓（ACCEPT-021） |
| scoped 保存 | scopedResourceSaver.ts | 逐资源串行链 + 快照差分 + isFavorite 白名单补丁 | ✓ |
| 批量导入 | useBatchImportCoordinator.ts | operationId + cfLocked + waiter 取消 + cleanupOnce 幂等 | ✓ |

---

## 7. listener / timer / IPC disposer 核对总表

见 §2.3、§2.4、§3.3、§5.10。结论：

- 全部 **对称注册/清理** 项（19 项）无泄漏。
- App.vue 7 个匿名 window/IPC 监听（§2.4）不满足"无法证明的泄漏"：根组件每渲染进程挂载一次，无累积路径；归类为 B 卫生项，第23阶段壳层重构统一改稳定引用。
- GRV 微延时 setTimeout 族（§3.3 末行）仅触达已废弃实例内存态，无持久化写入。

---

## 8. 第22阶段是否可关闭的唯一结论

### 结论一：**第22阶段可以关闭（等待 Codex 准入验收，本审计不自行宣布通过）**

证明：

1. **TypeScript 0 错误**：`npx tsc --noEmit --pretty false` 本轮实测 exit 0、0 diagnostics。
2. **已知重复所有权与高风险异步状态域均已处理**：导航（C2）、壳层（C3）、后台任务（C4/Fix2）、使用时长（C5）、资源集合加载（C6）、测试备份隔离（C7）、详情面板（C8/Fix1）、详情预览（C9+ACCEPT-030）、漫画查看器会话（PLAN-030/031/032，ACCEPT-033）、游戏运行（C1/Fix1）——全部经 Codex 独立验收；本轮复核确认生产代码保持该状态。
3. **剩余内容全部属于 B/D**：§4 分类表中 C 类为 **0**；§5 十项重点复核逐项给出否决 C 的真实调用链证据。
4. **不存在必须在第23阶段前实施的新状态控制器**：推荐、媒体组、查看器、游戏、批量、树、深链、saveData 入口均已有单一所有者与门禁；App.vue 死筛选镜像与匿名监听卫生项不妨碍安全拆 UI。

### 建议的下一任务

- **任务标题（必须）**：`第23阶段｜核心界面信息架构与重构边界设计`
- **范围**：先做实施前设计——以 D 首页目标图 v1 为结构基准，产出 App 壳层（左导航/TabBar/右栏挂载点/启动流）与 GenericResourceView 的信息架构拆分边界、组件树与状态挂载点映射、第一批可安全落地的重构单元清单；明确第22阶段遗留 B 类（App 死筛选镜像、匿名监听稳定引用化、navItems 死字段）随哪一批 UI 重构顺带清除。
- **禁止项**：不得一次性同时重构 App.vue 与 GenericResourceView；不得在本轮审计结论被 Codex 验收前开始任何 UI 实施；不得修改桌宠冻结区、真实 SaveData、依赖与 Git 保护。

### 记录为后续候选（非本轮阻断，不合并进任何"最后批次"）

1. 小说/EPUB/PDF 查看器会话与漫画会话同规格收敛（第25阶段；含 §5.3 展示级 stale 残留）。
2. 挂载富集作业（size/pages/videoCount/duration/fileExists）的卸载取消语义（第23阶段壳重构或第25阶段；§5.6 备注）。
3. saveData 整页覆盖语义的保存事务/冲突统筹（第26阶段）。
4. 时长 interval 多实例重复派发整合（第25阶段游戏启动）。
5. App.vue 匿名监听稳定引用化 + 死筛选镜像/navItems 清理（第23阶段壳层重构顺带）。

---

## 9. 验证证据（本轮真实命令输出）

### 9.1 TypeScript

`npx tsc --noEmit --pretty false` → **exit 0，0 diagnostics**。

### 9.2 定向测试

- 初次并行批跑（10 文件一次 vitest）：4 例失败（round22c6 与 round22c8 各若干，为跨文件并行挂载干扰的偶发失败）。
- **逐文件隔离复跑（权威口径）：10 files / 230 passed / 0 failed**：
  - comic-viewer-session.spec.ts **45/45**
  - round22c8-detail-panel-state.spec.ts **31/31**
  - round22c9-preview-request-boundary.spec.ts **25/25**
  - round22c1-fix1-session-race.spec.ts 7/7
  - round22c1-game-running-ownership.spec.ts 10/10
  - round22c2-navigation.spec.ts 28/28
  - round22c6-resource-collection.spec.ts 25/25
  - folder-window-album-activity.spec.ts 12/12
  - media-group-ui-integration.spec.ts 29/29
  - recommendation-settings-toggle.spec.ts 18/18

### 9.3 标准全量与用户指定参数

- `npm run test:run`（第 1 次）：264 files / 5067 passed / 4 skipped / 4 failed —— 失败全部位于 recommendation-performance 及另一计时敏感文件（机器负载下计时抖动）。
- `npm run test:run`（第 2 次，捕获 FAIL 清单）：**264 files / 5068 passed / 4 skipped / 3 failed；3 个失败全部为 recommendation-performance.spec.ts 的 PERF-02/03/12 计时预算**。
- `npm run test:run -- --silent=passed-only`（用户指定命令）：264 files / 5068 passed / 4 skipped / 3 failed，同上仅 PERF 计时项。
- recommendation-performance 隔离复跑 3 次：12~13/14 通过；**同一文件同一次运行内 10 万实体查询在 PERF-03 通过（5572.2ms < 6000ms）而 PERF-12 的 10 万档以 6085.2ms 超预算 85ms**；另一次 PERF-12 仅超 1.8ms（3001.8ms vs 3000ms）。期间系统运行 WorldOfWarships64（CPU 2953s+，用户游戏进程），查询耗时在 5572~9408ms 区间波动。
- **判定**：PERF 失败为环境计时抖动（生产与测试代码本轮零修改；ACCEPT-033 在空闲机器记录同一套件 0 failed），非状态域审计发现；建议 Codex 在空闲验收机复核该文件。

### 9.4 Build 与 git

- `npm run build` → exit 0（902 modules，built in 13.11s；仅既有 Vite/Sass/chunk 警告）。
- `git diff --check` → exit 0。
- 本轮无 JavaScript 修改，`node --check` 不适用。

### 9.5 安全基线（验收前后两次核对一致）

| 项 | 值 |
|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（前后一致） |
| remote.origin.pushurl | `DISABLED` |
| push.default | `nothing` |
| database.db SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` |
| database.db 大小 | 446464 bytes |
| database.db UTC mtime | 2026-08-12T14:35:13.0684147Z |
| Backups | 670 files / 65863680 bytes |
| Backups 最新 | backup-v4-to-v7-2026-08-17T20-23-15.db，UTC 2026-08-17T12:23:15.1894422Z |
| pet-data.json | 不存在（SaveData/Settings 及全应用目录递归确认） |
| 桌宠冻结区 | 全部 pet 相关文件（src/components/pet/、src/composables/pet/、src/pet-main.ts、pet-styles.scss、electron/window/pet-window.js、public/html/pet.html、pet 测试族）最新 mtime 为 2026-08-14T16:16Z，早于本轮，零改动 |
| tmp/bak/orig/rej | 应用目录（排除 node_modules/dist/.git）零产物；仓库根 `results/02-result.md.bak` 为 2026-07-13 既有历史产物（非本轮产生） |

### 9.6 本轮零修改证明

- git status 共 689 条目，均为既往阶段未提交修改（分布：src/tests 241、src/other 155、src/components 97、electron 72、src/composables 65、app-other 46、configs 10、repo-root 2、deepseek-tasks 为未跟踪目录）。
- 关键生产文件 mtime 均早于本轮（本轮开始于 2026-08-18 下午）：App.vue 2026-08-16T19:31Z、GenericResourceView.vue 2026-08-18T05:33Z、MASTER-PLAN.md 2026-08-17T17:54Z、CURRENT-STATE.md 2026-08-18T06:10Z（本轮对其的同步为本任务明确允许的文档更新）。
- 本轮仅新增本审计报告并同步 CURRENT-STATE.md；未实施任何候选修复，未 commit/push/publish/PR，未执行任何禁止的 Git 操作，未安装依赖。

---

## 10. 明确声明

1. 本轮生产代码与测试**零修改**；仅新增本审计报告与 CURRENT-STATE.md 同步。
2. 本审计**不自行宣称已通过**；第22阶段是否正式关闭、是否按建议标题启动第23阶段设计，均由 Codex 独立验收本审计后决定。
3. 若 Codex 对 §5 任一否决结论提出反证，按证据重开对应状态域，不预设结论。

（报告结束。等待 Codex 独立验收。）
