# 第23阶段｜核心界面信息架构与重构边界设计（v2 修订版）

- 日期：2026-08-18
- 设计编号：PLAN-035-v2（修订 PLAN-035；审计编号沿用 PLAN-035，验收编号待 Codex 分配）
- 性质：**只读设计修订**。本轮未修改任何生产代码、测试代码、路由、IPC/preload、数据库、主题 CSS、视觉资产或桌宠冻结区；未新增任何 Vue/TS/JS 生产文件；未安装依赖；未实施任何第23阶段组件拆分、preload 或 App.vue 监听清理。
- 修订触发：`results/23-core-interface-information-architecture-design-codex-acceptance.md`（ACCEPT-036）对 PLAN-035 判定**不通过**，阻断根因是首个实施批次建立在错误的“安全键 IPC 退订契约”上。
- 结论状态：**本修订不自行宣称已验收；等待 Codex 独立验收后才允许开始第一实施小阶段。**

---

## 0. 本轮交付物与修订范围

1. 本修订报告：`deepseek-tasks/results/23-core-interface-information-architecture-design-v2.md`（新增）。
2. 同步：`deepseek-tasks/CURRENT-STATE.md`（修改；状态改为“设计修订已完成，等待 Codex 独立验收”）。
3. MASTER-PLAN.md：**不修改**。修订后的两个前置实施小阶段 + 原 B2～B13 全部落在 MASTER-PLAN §8 既有 Round 23A～23F 边界内；阶段顺序、Round 边界、完成标准均未变化（详见 §12）。

**与原 PLAN-035 相比修订的章节**（其余章节以 PLAN-035 为准，未在本文件重述的部分不视为失效）：

| PLAN-035 章节 | v2 处置 |
|---|---|
| §1.1/§1.2 实测行数（App.vue 1816 / GRV 5412） | **修正**：App.vue 实为 **1931 行**、GRV 实为 **5713 行**（LF-only UTF-8；原 1816/5412 为 `Get-Content` 默认 ANSI 编码误读导致的少计，脚本区行号 created 1178 / mounted 1197 / beforeUnmount 1555 与真实一致） |
| §2.1 “7 处匿名监听” 措辞 | **修正**：实为 6 个 window 事件 + 1 个 IPC；其中 `plugin-show-custom-view` 是 mounted 内局部 `const`（稳定引用但生命周期不可清理），不是匿名箭头 |
| §2.1 “folder-window 不注册任何窗口监听” 隐含表述 | **修正**：`appearance-changed` 在 folder-window 提前返回之前注册（mounted 1208 早于 1211） |
| §10 批次表（B1～B13） | **修订**：在旧 B1 之前插入“安全键 IPC 监听退订契约补齐”作为第一实施小阶段；旧 B1 降为第二实施小阶段并改范围；全部批次辅助索引顺延（§6 附旧→新映射） |
| §11 第一实施批次完整规格 | **整体替换**：第一实施小阶段改为“第23阶段｜安全键 IPC 监听退订契约补齐”（§7） |
| §12 测试矩阵 | **修订**：新增契约测试 7 项验证点 + 第二小阶段生命周期测试（§9） |
| §15 交接与声明 | **修订**：下一任务改为等待 Codex 验收本 v2（§11） |

---

## 1. 验收结论与修订原因

### 1.1 ACCEPT-036 结论

PLAN-035 的主体信息架构、D 首页文本规格映射、App/GRV 分批边界、语义化任务标题原则**可保留**；但首个实施批次规格存在确定性契约反证，验收**不通过**，不得开始 App 壳层监听清理或任何第23阶段 UI 实施。

### 1.2 根因（以真实代码为准，不得沿用原错误假设）

1. `green-resources-manager/electron/preload.js:239` 为
   `onSafetyKeyTriggered: (callback) => ipcRenderer.on('safety-key-triggered', callback)`。
2. `green-resources-manager/public/preload.js:183` 同样直接返回 `ipcRenderer.on(...)`。
3. Electron 的 `ipcRenderer.on` 返回 **IpcRenderer 对象**，不是退订函数；两份 preload 均未为 `safety-key-triggered` 包装 `removeListener`。
4. 现有 10 个 App 相关测试使用 `onSafetyKeyTriggered: vi.fn().mockReturnValue(() => {})`，其中 4 个（round22c2/c3/c4/c5）还在局部 Window 类型中伪造 `onSafetyKeyTriggered: (callback: () => void) => () => void`。该 mock/签名只代表“期望契约”，不代表当前真实 preload；若按 PLAN-035 直接实施，会产生“测试证明已退订、真实应用没有退订”的假阳性。
5. preload 虽暴露 `removeAllListeners(channel)`，但用它清理 `safety-key-triggered` 会删除该 channel 的全部订阅者，破坏订阅所有权隔离，**禁止采用**。
6. `plugin-show-custom-view` 当前回调是 mounted 内局部 `const`（稳定引用），但没有保存为实例字段、也没有卸载清理；PLAN-035 把它概括为“匿名监听”措辞不准确，但其生命周期问题本身成立。

### 1.3 原设计三处互相冲突的要求

PLAN-035 同时要求“7 处全部稳定引用并对称清理”“第一实施小阶段只改 App.vue”“禁止修改 IPC/preload”“测试按真实返回类型验证”。真实 preload 不返回退订函数，这四点不可同时满足。修订后的顺序是：**先补 preload 契约（第一小阶段），再做 App.vue 监听清理（第二小阶段）**。

---

## 2. 保留的架构边界（原报告不变项，逐条确认）

1. **右栏是页面级资源上下文，不属于 App 全局壳层。** App.vue 永不渲染资源上下文右栏；资源页由 GRV 的 AdaptiveWorkspaceShell `#right` 承载，首页/收藏在接入工作区外壳时各自承载。
2. **批量导入是独立居中流程，永不进入右栏。** 目标分类 overlay + BatchImportDialog 收敛为 App 层 GlobalBatchImportHost；流程状态唯一所有者是 useBatchImportCoordinator 模块单例。
3. **App.vue 与 GenericResourceView.vue 不得在同一小阶段同时重构。** 任一 GRV 批次的允许文件面不含 App.vue，反之亦然。
4. **D 首页文本规格继续作为不能识图时的唯一可执行视觉基准**（`deepseek-tasks/assets/visual-baselines/d-home-target-v1-text-spec.md`，436 行）。
5. **第23阶段负责结构与交互，第24阶段负责 A/B/D 视觉资产和材质精修。**
6. **桌宠继续冻结到第29阶段。** 冻结区 `shared/pet-layout.json`、`electron/window/pet-window.js`、`electron/preload/pet-preload.js`、`src/components/pet/**`、`src/composables/pet/**`、`src/config/petActivity.ts`、`src/tests/**/pet*.spec.*` 全部不动。
7. **首个用户可见 UI 变化 = 「第23阶段｜首页中央内容区按收藏馆结构重建」**（§6 序号 6，旧 B5）；在此之前的所有批次（含两个前置小阶段）均零用户可见变化。

---

## 3. App 壳层目标组件树

保持 PLAN-035 §4.2 的目标组件树与契约表不变（AppBootOverlay / AppZoomHint / TabBar / AppSidebar(AppBrandMark / AppNavMenu / AppUserSummaryCard / AppSidebarResizer) / AppMainArea(AppLegacyPageHeader / PluginViewHost / router-view) / GlobalAudioPlayer / GlobalDialogHost / GlobalBatchImportHost）。

本轮仅修正两点事实（不改变树形）：

1. App.vue 当前为 **1931 行**（template 1–274 / script 276–1623 / style 1625–1931；LF-only）。原“1816 行”为编码误读，脚本区行号锚点（created 1178 / mounted 1197 / beforeUnmount 1555）与 PLAN-035 一致。
2. GenericResourceView.vue 当前为 **5713 行**（原“5412 行”同为编码误读）。

组件契约、状态所有者、生命周期所有者、禁止复制的红线清单（useResourceCollection 的 hydrate/commit/generation；useResourceEnrichment 的 beginBatch/isCurrent/commit/dispose；previewLoader 的 generation/late-callback；comicViewerSession 的 visible commit；深链 opId/fingerprint/busy；saveData 双轨；batchImportCoordinator.registerPageContext 语义；收藏广播幂等）全部沿用 PLAN-035 §4.2/§5。

---

## 4. 窗口及 IPC 监听生命周期归属（本轮核心修订）

### 4.1 当前真实监听清单（App.vue，按注册顺序，行号为真实 LF 行号）

| # | 监听 | 类型 | 处理器形式 | 注册位置 | 当前清理 | 归属小阶段 |
|---|---|---|---|---|---|---|
| A | `appearance-changed` | window | 实例字段 `_appearanceChangedHandler`（稳定） | mounted 1208（**folder-window 提前返回 1211 之前**） | beforeUnmount 1563 removeEventListener + 置 null（**在 folder-window 提前返回 1567 之前**） | 不动（已正确） |
| B | `keydown`（批量导入 ESC） | document | 实例字段 `_batchImportEscHandler`（稳定） | mounted 1243 | beforeUnmount 1589 removeEventListener + 置 null | 不动（已正确） |
| C | `plugin-navigation-updated` | window | 实例字段 `handlePluginNavigationUpdate`（稳定） | mounted 1474 | beforeUnmount 1580 removeEventListener | 不动（已正确） |
| D | `plugin-show-custom-view` | window | **mounted 内局部 `const`** `handlePluginShowCustomView`（稳定引用，但无实例字段、无清理） | mounted 1481 | 无 | **第二小阶段** |
| E | `custom-app-title-changed` | window | 匿名箭头 | mounted 1484 | 无 | **第二小阶段** |
| F | `custom-app-subtitle-changed` | window | 匿名箭头 | mounted 1490 | 无 | **第二小阶段** |
| G | `home-open-batch-import` | window | 实例字段 `_homeOpenBatchImportHandler`（稳定） | mounted 1500 | beforeUnmount 1584 removeEventListener + 置 null | 不动（已正确） |
| H | `background-image-changed` | window | 匿名异步箭头 | mounted 1503 | 无 | **第二小阶段** |
| I | `safety-key-changed` | window | 匿名异步箭头 | mounted 1514 | 无 | **第二小阶段** |
| J | `custom-pages-updated` | window | 匿名箭头 | mounted 1524 | 无 | **第二小阶段** |
| K | `onSafetyKeyTriggered` | IPC（preload） | 匿名箭头（空回调占位） | mounted 1529–1534 | 无（且真实 preload 不返回退订函数） | **第一小阶段补契约 → 第二小阶段保存退订句柄并清理** |

### 4.2 必须纠正的表述

1. **不是“7 处匿名监听”**：7 个待清理项 = 6 个 window 事件（D/E/F/H/I/J）+ 1 个 IPC（K）。其中 D 是 mounted 内局部 `const`，不是匿名箭头；准确描述为**“局部稳定引用但生命周期不可清理”**。
2. **folder-window 并非完全不注册窗口监听**：`appearance-changed`（A）在 folder-window 提前返回（1211）之前注册，且卸载时在提前返回（1567）之前清理。因此正确表述是：**folder-window 注册 `appearance-changed`（A），不注册 D～K 这 7 项主窗口专属监听**。
3. `onSafetyKeyTriggered`（K）的退订依赖 preload 契约，不能在本阶段用 `removeAllListeners('safety-key-triggered')` 冒充精确退订（会误删同 channel 其他订阅者）。

### 4.3 目标生命周期归属

| 归属 | 目标 |
|---|---|
| 6 个 window 事件（D/E/F/H/I/J） | data 实例字段保存稳定处理器 → mounted 注册 → beforeUnmount 用**完全相同的处理器引用**精确 `removeEventListener` 一次 → 置 null |
| `onSafetyKeyTriggered`（K） | 保存真实 preload 返回的退订函数到实例字段 → beforeUnmount 调用一次 → 置 null |
| 已正确的 A/B/C/G + keydown | 零改动；注册顺序、回调行为、folder-window 边界、启动链、模板零变化 |

---

## 5. 状态所有权映射

PLAN-035 §6 的 20 项状态挂载点映射表全部保留。本轮新增 2 项监听生命周期所有权（不迁移任何既有状态定义）：

| # | 状态/句柄 | 当前所有者 | 目标所有者 | 是否迁移 | 归属小阶段 | 禁止出现的第二所有者 | 回归测试 |
|---|---|---|---|---|---|---|---|
| 21 | `onSafetyKeyTriggered` 退订句柄 | 真实 preload 未提供（返回 IpcRenderer）；App.vue 忽略返回值 | preload 返回 `() => void`；App.vue 实例字段 `_safetyKeyTriggeredUnsubscribe` | 契约补齐 + App 持有句柄 | 第一小阶段（契约）+ 第二小阶段（句柄） | 使用 `removeAllListeners` 清理；App 内复制第二份订阅 | 新契约测试 + 新生命周期测试 + round22c2/c3/c4/c5 |
| 22 | 6 个 window 事件处理器引用 | App.vue（D 为局部 const；E/F/H/I/J 为匿名） | App.vue 实例字段（`_pluginShowCustomViewHandler` 等 6 个） | 否（仅引用形式变化，回调行为不变） | 第二小阶段 | 页面/新组件复制这些事件处理器 | 新生命周期测试 + fix1/fix2/fix3 + appearance-* |

---

## 6. 小批次迁移顺序（语义化标题；禁止同批重构 App.vue 与 GenericResourceView）

总约束不变：每批一个清晰主要所有者；每批可单独测试/Build/回滚；每批开始前读取 CURRENT-STATE 与本设计；任何批次需要扩大文件面先更新本设计再实施。

辅助索引仅作表格定位；正文标题、下一任务标题、实施报告标题与交付标题一律使用“第23阶段｜具体目标”。

| 序号 | 辅助索引 | 标题 | 主要所有者 | 允许修改文件 | 禁止触碰 | 验收标准 | 回归测试 | 用户可见变化 |
|---|---|---|---|---|---|---|---|---|
| 1 | B1（新增） | **第23阶段｜安全键 IPC 监听退订契约补齐** | preload 安全键契约 | electron/preload.js、public/preload.js、src/global.d.ts、src/tests/preload-contract.spec.ts、必要直接契约测试文件、CURRENT-STATE + 实施报告 | App.vue、GRV、页面、路由、数据库、主题、UI、桌宠、依赖 | 两份 preload 均返回只移除自身包装函数的退订函数；global.d.ts 声明返回 `() => void`；契约测试 7 项验证点全过；tsc/全量/Build 通过 | 新契约测试 + preload-contract 既有全部 + recommendation-preload-contract | 无 |
| 2 | B2（旧 B1） | **第23阶段｜App 壳层窗口监听稳定引用与对称清理** | App.vue 监听生命周期 | src/App.vue + 新增 1 个直接监听生命周期测试 + CURRENT-STATE + 实施报告 | GRV、路由、IPC/preload、DB、主题、桌宠、依赖 | 6 个 window 事件保存稳定处理器 + removeEventListener 精确清理；onSafetyKeyTriggered 保存真实退订函数、beforeUnmount 调用一次后置空；行为/顺序/folder-window 边界/启动链/模板零变化 | 新生命周期测试 + round22c2/c3/c4/c5 + fix1/fix2/fix3 + appearance-* | 无 |
| 3 | B3（旧 B2） | 第23阶段｜App 壳层死筛选镜像与无消费字段清理 | App 筛选镜像域 | src/App.vue、src/components/ResourceView.vue + spec | GRV（其向上 emit 保留至 B9）、其余同上 | 死镜像/死字段/全局 filter 事件桥删除；GRV 左辅助区 FilterSidebar 行为不变 | round4c-shell + GRV 筛选/集合相关 spec | 无 |
| 4 | B4（旧 B3） | 第23阶段｜App 壳层导航区域组件化与应用标识收敛 | AppSidebar 组件族 | src/App.vue、新组件（AppSidebar/AppBrandMark/AppNavMenu/AppUserSummaryCard）+ styles/layout/sidebar.scss 仅结构等价迁移 + spec | GRV、页面、主题 CSS 语义 | 导航渲染与交互逐项等价；currentViewOwnsHeader 名单冻结 | round22c3-app-shell、nav-icon-integration、round3_navigation + 新壳层冒烟 spec | 无 |
| 5 | B5（旧 B4） | 第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化 | GlobalDialogHost/GlobalBatchImportHost/AppBootOverlay | src/App.vue、新组件 + spec | GRV、coordinator 状态机 | 通知/警告/确认/插盘/版本模态/批量导入目标 overlay 行为逐项等价；ESC 模态守卫与焦点治理不变 | fix1-batch-import-overlay、fix2-modal-focus、fix3-esc、batch-import 系列 | 无 |
| 6 | B6（旧 B5） | 第23阶段｜首页中央内容区按收藏馆结构重建 | HomeView | src/pages/HomeView.vue、（可新增首页专用展示子组件）、i18n 键 + spec | App.vue、GRV、SearchView 执行逻辑 | 标题/搜索入口/类型胶囊/最近浏览横向条/我的收藏面板/导入入口 dispatch；禁止 KPI/卡片墙/假数据 | home 新 spec + recommendation/activity/favorites 既有回归 | **首个用户可见 UI 变化（本批）** |
| 7 | B7（旧 B6） | 第23阶段｜首页右栏上下文栏与选中联动 | HomeView 右栏 | src/pages/HomeView.vue + 共享 ResourceContextPanel 消费 + spec | GRV 右栏、coordinator | 选中→右栏只读上下文；无选中→引导态；窄窗 overlay/隐藏规则 | 新 spec + round5b-fix2-theme 视口回归 | 可见 |
| 8 | B8（旧 B7） | 第23阶段｜批量导入独立流程步骤对齐 | GlobalBatchImportHost + coordinator UI | src/App.vue（宿主内）、BatchImportDialog.vue、batch-import-overlay.scss + spec | coordinator 状态机契约、BatchImportService | 目标分类→扫描→候选→元数据→确认→摘要链路完整；永不进右栏 | batch-import 全系列 spec | 可见 |
| 9 | B9（旧 B8） | 第23阶段｜资源工作区页头、工具栏与筛选轨组件化 | GRV 编排层 | src/components/GenericResourceView.vue、新子组件 + spec | App.vue、composable 状态定义、保存双轨 | 三区域模板迁出；工具栏/分页/筛选逐项等价；GRV 向上 filter emit 一并删除 | round4c-shell、round22c6、集合/筛选相关 spec | 无 |
| 10 | B10（旧 B9） | 第23阶段｜资源工作区集合展示与空错加载状态组件化 | ResourceCollectionArea/FolderSection/MediaGroupSection/CollectionStateLayer | GRV + 新子组件 + spec | 门禁 composable、保存双轨 | 网格/列表/文件夹内联展开/组模式/空错加载逐项等价；拖放语义不变 | round22c6、folder-window-album-activity、media-group-ui-integration、enrichment-lifecycle | 无 |
| 11 | B11（旧 B10） | 第23阶段｜资源工作区右栏详情面板区域组件化 | WorkspaceContextPanel | GRV + 新子组件 + spec | useDetailPanelState/useResourceViewers 契约 | 右栏内容逐项等价；C8 单向契约保持；scoped 推荐 null 保持 | round22c8、round22c9、recommendation-ui、round5b-fix5-folder-window-rec | 无 |
| 12 | B12（旧 B11） | 第23阶段｜资源工作区对话框宿主与查看器宿主收敛 | ResourceDialogHost/ViewerHost | GRV + 新子组件 + spec | 删除守卫链、漫画会话语义 | 对话框与查看器行为逐项等价；焦点/ESC 语义不变 | comic-viewer-session、text/epub、CRUD 相关 spec | 无 |
| 13 | B13（旧 B12） | 第23阶段｜分类中心收藏馆卡片与更多菜单收敛 | CategoryCenterView | pages/CategoryCenterView.vue + category 子组件 + spec | registryCategories overlay 数据契约 | 系统/自定义分类同卡片结构；进入资源主动作；编辑/排序/隐藏/删除入更多菜单 | category 相关 spec | 可见 |
| 14 | B14（旧 B13） | 第23阶段｜搜索收藏共享结构对齐与全局页头退役 | SearchView/FavoritesView + AppLegacyPageHeader 退役 | pages/* + App.vue（仅删除 content-header）+ spec | 搜索执行链（useGlobalSearch） | 剩余页面全部自渲染 AppPageHeader；App content-header 删除；搜索/收藏共享空错加载与动作语义 | round4a-header-ownership、search/favorites spec | 可见（收尾） |

说明：

1. **序号 1 是永远的第一实施小阶段**（最小、零可见、为后续建立真实 IPC 退订契约）；**序号 2 只有在序号 1 通过 Codex 验收后才允许实施**。
2. 序号 1～5 零用户可见变化；序号 6（旧 B5）起才产生用户可见 UI 变化。
3. GRV 系列（序号 9～12）与 App 系列（序号 1～5、8、14 的 App 部分）严格交替隔离。
4. 批次可依验收反馈调整顺序，但调整必须回写本文件与 CURRENT-STATE；序号 1、2 的先后依赖不可颠倒。

---

## 7. 第一实施小阶段完整规格（可复制到新对话）

### 7.1 任务标题

**第23阶段｜安全键 IPC 监听退订契约补齐**

### 7.2 根因与目标

根因：`electron/preload.js:239` 与 `public/preload.js:183` 的 `onSafetyKeyTriggered` 直接返回 `ipcRenderer.on('safety-key-triggered', callback)`，即返回 IpcRenderer 对象而非退订函数；`src/global.d.ts` 未声明该方法的返回类型（落入 `[key: string]: any`）；现有契约测试未覆盖它。主进程 `electron/services/shortcuts.js:93` 通过 `mainWindow.webContents.send('safety-key-triggered')` 触发（无载荷）。

目标：让两份 preload 的 `onSafetyKeyTriggered(callback)` 各自创建稳定包装函数并返回只移除该包装函数的退订函数，使 App 壳层在后续小阶段能真正对称清理，且多个订阅者互不干扰；补齐 `src/global.d.ts` 契约；用真实契约测试覆盖两份 preload。

### 7.3 修改文件白名单

1. `green-resources-manager/electron/preload.js`
2. `green-resources-manager/public/preload.js`
3. `green-resources-manager/src/global.d.ts`
4. `green-resources-manager/src/tests/preload-contract.spec.ts`
5. 必要的直接契约测试文件（如为保持关注点隔离而新增专用 spec；命名遵循 `*-preload-contract.spec.ts` 或 `preload-contract-*.spec.ts`）
6. 文档：`deepseek-tasks/CURRENT-STATE.md` 同步 + 本轮结果报告

### 7.4 禁止修改范围

App.vue、GenericResourceView.vue、components/* 其余全部、pages/*、router、数据库与 SaveData、主题 CSS 与视觉资产、桌宠冻结区、依赖（禁止 npm install/ci）、任何 commit/push/reset/checkout/restore/stash/clean。保留工作树全部既有未提交修改；HEAD 保持 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`remote.origin.pushurl=DISABLED`、`push.default=nothing`。

### 7.5 实施要点

1. 两份 preload 的 `onSafetyKeyTriggered(callback)` 各自改为（包装函数模式）：

```js
   onSafetyKeyTriggered: (callback) => {
     const fn = () => callback()
     ipcRenderer.on('safety-key-triggered', fn)
     return () => ipcRenderer.removeListener('safety-key-triggered', fn)
   }
```

   - `fn` 是每次调用新建的**稳定包装函数**；注册用 `ipcRenderer.on('safety-key-triggered', fn)`。
   - 返回 `() => ipcRenderer.removeListener('safety-key-triggered', fn)`，退订只移除本次注册的 `fn`。
   - **不使用 `removeAllListeners`**。
   - 主进程该 channel 无载荷发送，包装函数不转发 IpcRendererEvent、不引入多余参数（与 `onTabLoaded` 等“剥 event、转 data”的既有风格一致，但本 channel 无 data，故 `fn = () => callback()`）。
   - 与既有 `onGameProcessEnded`（直接回传原 `callback`，未包装）不同：本规格必须**包装**，保证同一 `callback` 被订阅两次时也得到两个不同 `fn`，从而每个退订函数只移除自己的包装函数。
2. `src/global.d.ts` 在 `Window.electronAPI` 事件监听区（现有 `onAppZoomChanged`/`onGameProcessEnded` 附近）补齐：

```ts
   // 安全键（主进程全局快捷键）
   setSafetyKey: (enabled: boolean, url: string) => Promise<{ success: boolean; error?: string }>
   onSafetyKeyTriggered: (callback: () => void) => () => void
```

   - `onSafetyKeyTriggered` 必须明确声明返回 `() => void`（硬性要求）。
   - `setSafetyKey` 为同一特性伴生声明，建议一并补齐（当前同落入 `[key: string]: any`），但不在验收硬性清单内。
3. `src/tests/preload-contract.spec.ts` 复用既有 `mockElectron()` 基础设施，新增 `describe('onSafetyKeyTriggered contract')`，**同时覆盖 electron/preload.js 与 public/preload.js**。

### 7.6 契约测试必须验证的 7 项

1. **注册 channel 正确**：调用后 `on` 被以 `('safety-key-triggered', 某函数)` 调用。
2. **返回值确实是函数**：`typeof off === 'function'`。
3. **调用退订函数时使用完全相同的包装函数引用**：`off()` 后 `removeListener` 被以 `('safety-key-triggered', fn)` 调用，且 `removeListener.mock.calls[0][1] === fn`（与既有 mediaGroup 契约测试 571–583 同款断言）。
4. **两个订阅者的包装函数不同**：订阅两次后，两次 `on` 调用捕获到的两个包装函数 `fn1 !== fn2`。
5. **退订第一个不会移除第二个**：`off1()` 后 `removeListener` 只收到 `fn1`，未收到 `fn2`。
6. **不调用 removeAllListeners**：`removeAllListeners` 未被调用。
7. **回调触发次数和参数桥接正确**：手动调用捕获的包装函数，`callback` 恰被调用一次且不带多余参数；退订后再次手动触发不引发错误（退订已生效的语义由 removeListener mock 断言覆盖）。

### 7.7 门禁

- `npx tsc --noEmit --pretty false` exit 0、0 diagnostics。
- 新契约测试全过；定向回归：`preload-contract.spec.ts`、`recommendation-preload-contract.spec.ts` 逐文件通过。
- 标准全量 `npm run test:run`：基线 265 files（新增/扩展契约测试后的 file 数如实记录）/0 failed；若仅 recommendation-performance 计时抖动类失败，必须低负载隔离复跑该文件通过并在报告注明（沿用 ACCEPT-034/035 判例）。
- `npm run build` exit 0；`git diff --check` exit 0；本轮修改的是 .js 与 .d.ts（preload 为 .js，global.d.ts 为 .d.ts），须对两份 preload 执行 `node --check` 并在报告记录结果（本小阶段**适用** `node --check`，不再声明“不适用”）。
- 安全门禁：HEAD/pushurl/push.default 不变；真实 database.db SHA-256=`93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`、446464 bytes、UTC mtime `2026-08-12T14:35:13.0684147Z` 不变；应用根 Backups 670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC `2026-08-17T12:23:15.1894422Z`）不变；pet-data.json 不存在；桌宠冻结区 mtime 不变；无 tmp/bak/orig/rej/调试产物。

### 7.8 Git、数据库与桌宠安全约束（实施对话必须照抄执行）

私人项目，禁止 commit、push、publish、PR、上传 GitHub、reset、checkout、restore、clean、stash、npm install、npm ci；必须保留工作树全部既有未提交修改；HEAD 必须保持 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`remote.origin.pushurl=DISABLED`、`push.default=nothing`；测试只能使用 `:memory:` 或临时目录数据库，禁止通过应用、SQLite 或测试代码打开真实 SaveData；不得把 resolvedPath 写回数据库；桌宠区域冻结到第29阶段。

### 7.9 完成判据

实施报告必须包含：真实修改文件清单（仅限白名单）、契约测试用例数与 7 项验证点逐项结果、tsc/Build/全量/`node --check` 输出、全部安全门禁证据、零文件面扩散证明（除白名单外无生产/测试文件 diff）；**不自行宣称批次通过，等待 Codex 独立验收**。

---

## 8. 第二实施小阶段边界（仅概要；完整规格在通过序号 1 验收后另立实施提示词）

### 8.1 任务标题

**第23阶段｜App 壳层窗口监听稳定引用与对称清理**

### 8.2 前置条件

**只有序号 1「第23阶段｜安全键 IPC 监听退订契约补齐」通过 Codex 验收后，才能实施本小阶段。** 未通过前不得开始。

### 8.3 修改文件白名单

1. `green-resources-manager/src/App.vue`（唯一生产文件）
2. 新增一个直接监听生命周期测试（建议 `src/tests/round23-app-shell-listener-hygiene.spec.ts`）
3. 文档：`deepseek-tasks/CURRENT-STATE.md` 同步 + 本轮结果报告

### 8.4 负责清理的 7 项

`plugin-show-custom-view`、`custom-app-title-changed`、`custom-app-subtitle-changed`、`background-image-changed`、`safety-key-changed`、`custom-pages-updated`（6 个 window 事件）+ `onSafetyKeyTriggered`（1 个 IPC）。

### 8.5 实施要求

1. 6 个 window 事件各建稳定实例字段（`_pluginShowCustomViewHandler`、`_customAppTitleChangedHandler`、`_customAppSubtitleChangedHandler`、`_backgroundImageChangedHandler`、`_safetyKeyChangedHandler`、`_customPagesUpdatedHandler`），回调体、赋值语义、注册顺序、注册时机零变化；beforeUnmount 用**完全相同的处理器引用** `removeEventListener` 一次并置 null。
2. `onSafetyKeyTriggered`：`this._safetyKeyTriggeredUnsubscribe = window.electronAPI.onSafetyKeyTriggered(() => { ... })`（保存**真实 preload 返回的退订函数**，类型 `(() => void) | null`），beforeUnmount 调用一次后置 null；**不得用 `removeAllListeners`**。
3. 不得继续通过与真实 preload 不一致的 mock 掩盖契约：本小阶段新增生命周期测试必须按真实契约断言（返回值是函数、被保存、beforeUnmount 恰调用一次、置 null）。现有 App 测试的 `mockReturnValue(() => {})` 在序号 1 落地后已与真实契约一致，不再构成“伪造”，无需在本小阶段改动；round22c2/c3/c4/c5 中重复的局部 Window 签名在 global.d.ts 补齐后变为冗余但无害，可留待后续卫生批次收敛（不阻塞本小阶段验收）。
4. folder-window 注册边界、现有注册顺序、回调行为、启动链、模板保持不变：`appearance-changed` 仍在 folder-window 提前返回之前注册并在卸载提前返回之前清理；D～K 七项仍仅在主窗口路径注册、在主窗口卸载路径清理。
5. 注意 `appearance-changed` 在 folder-window 提前返回之前注册（mounted 1208 早于 1211），报告不得错误声称 folder-window 完全不注册任何窗口监听。
6. `plugin-show-custom-view` 当前是 mounted 内局部 `const`（不是匿名箭头），没有实例字段、没有卸载清理；报告应描述为“局部稳定引用但生命周期不可清理”，不得继续称其为匿名监听。

### 8.6 生命周期测试必须覆盖

1. 主窗口挂载后 6 个 window 事件 + `onSafetyKeyTriggered` 均以稳定引用/退订句柄注册（源码静态断言：无这 7 个事件名的内联箭头注册，`plugin-show-custom-view` 转为实例字段）。
2. beforeUnmount 对 6 个 window 监听各精确 `removeEventListener` 一次；`onSafetyKeyTriggered` 退订函数恰调用一次并置 null。
3. 卸载后再 dispatch 上述事件：App 状态（customAppTitle/customAppSubtitle/backgroundImagePath/pluginView/safetyKeyEnabled/pages）不再变化。
4. folder-window 路径不注册 D～K 七项，但注册 `appearance-changed`（其注册在提前返回之前）。
5. 挂载/卸载循环两次：无重复注册（dispatch 一次，状态只变化一次）。
6. 既有稳定引用监听回归抽样：appearance-changed / plugin-navigation-updated / home-open-batch-import / ESC 行为不误伤。

---

## 9. 测试矩阵（修订）

### 9.1 新增测试

| 小阶段 | 新增/扩展测试 | 内容 |
|---|---|---|
| 1（安全键 IPC 契约） | 扩展 `preload-contract.spec.ts`（或专用直接契约 spec） | 对 electron/preload 与 public/preload 各跑 §7.6 的 7 项验证点 |
| 2（App 壳层监听清理） | 新增 `round23-app-shell-listener-hygiene.spec.ts` | §8.6 的 6 项生命周期验证 |

### 9.2 必跑既有回归

| 小阶段 | 必跑既有回归 |
|---|---|
| 1 | `preload-contract.spec.ts`（全量）、`recommendation-preload-contract.spec.ts` |
| 2 | `round22c3-app-shell`、`round22c2-navigation`、`round22c4-background-tasks`、`round22c5-app-usage-tracking`、`fix1-batch-import-overlay`、`fix2-modal-focus`、`fix3-esc-handler-regression`、`round4a/4b-header-ownership`、`round4c-shell`、`appearance-startup`、`appearance-persistence` |

每小阶段另加：tsc、标准全量、Build、`git diff --check`、§7.7 安全门禁全套；小阶段 1 额外执行 `node --check`（两份 preload 为 .js）。

---

## 10. 风险与回滚标准

### 10.1 主要风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| 改变 `onSafetyKeyTriggered` 返回类型破坏既有调用方 | 编译/行为回归 | App.vue（1529–1534）与未使用的 useSafetyKey.ts 都忽略其返回值，返回类型从 IpcRenderer 改为 `() => void` 对既有调用方零影响；tsc + 全量 + Build 验证 |
| 包装函数改写改变回调触发语义 | 主进程触发后回调不再工作 | 包装 `fn = () => callback()` 无参数桥接变化（主进程本无载荷）；契约测试第 7 项验证触发次数与参数桥接 |
| 误用 `removeAllListeners` 破坏订阅所有权隔离 | 误删同 channel 其他订阅者 | 规格与契约测试第 6 项双重禁止；评审重点检查 |
| App 监听清理改变注册顺序/folder-window 边界 | 独立窗口或主窗口行为回归 | 行为保持红线 + 生命周期测试第 4/6 项 + 既有回归集 |
| 测试 mock 与真实契约不一致 | 假阳性 | 序号 1 先补真实契约，序号 2 的测试按真实契约断言，不再依赖伪造 mock |
| PERF 计时抖动在全量中偶发失败 | 验收噪声 | 沿用 ACCEPT-034/035 判例：隔离低负载复跑该文件，通过即判定抖动并在报告注明 |
| 主题 CSS 被结构批次误改 | 三主题回归 | 允许面明确排除 styles/themes/* |

### 10.2 回滚标准

- 每个小阶段独立可回滚：回滚 = 将该小阶段白名单内文件恢复至小阶段开始前状态（`git diff` 仅限白名单文件）。
- 禁止 commit/push/reset/checkout/restore/stash/clean；回滚通过重新编辑被改文件完成，且不得触碰白名单外文件。
- 序号 1 回滚不影响 App.vue（未被触碰）；序号 2 回滚不影响 preload/global.d.ts（未被触碰）。
- 任一阶段验收不通过，先修订本文件与 CURRENT-STATE，再重新实施。

---

## 11. CURRENT-STATE 下一任务

本轮完成后，CURRENT-STATE 状态写为：**设计修订已完成，等待 Codex 独立验收**。

- 下一任务：**等待 Codex 独立验收 PLAN-035-v2**。
- 验收通过后，按 §7 完整规格执行第一实施小阶段「第23阶段｜安全键 IPC 监听退订契约补齐」。
- 第一小阶段验收通过后，才可执行第二实施小阶段「第23阶段｜App 壳层窗口监听稳定引用与对称清理」。
- 在本修订通过前，**不得开始安全键 preload 实施、不得开始 App.vue 监听清理、不得开始任何 UI 重构**。

---

## 12. 与 MASTER-PLAN Round 23A～23F 的映射

MASTER-PLAN §8 阶段结构**未变化**（本轮不修改 MASTER-PLAN）。修订后批次与 Round 的映射：

| 序号 | 标题（语义化） | 归属 Round |
|---|---|---|
| 1 | 第23阶段｜安全键 IPC 监听退订契约补齐 | Round 23A（应用外壳卫生前置） |
| 2 | 第23阶段｜App 壳层窗口监听稳定引用与对称清理 | Round 23A（应用外壳卫生前置） |
| 3～5 | App 壳层死筛选镜像清理 / 导航组件化 / 全局对话框宿主 | Round 23A（壳层） |
| 6～8 | 首页中央内容区 / 首页右栏 / 批量导入流程 | Round 23A（壳层/首页/导入入口） |
| 8（深度） | 批量导入独立流程 | Round 23B |
| 13 | 分类中心收藏馆卡片 | Round 23C |
| 9～12 | 资源工作区页头/工具栏/筛选轨、集合展示、右栏详情、对话框/查看器宿主 | Round 23D |
| 14 | 搜索收藏共享结构对齐与全局页头退役 | Round 23E |
| 三主题视觉验收 | A/B/D 视觉资产与材质精修 | Round 23F / 第24阶段 |

结论：两个新增/调整的小阶段都属于 Round 23A 的“应用外壳”范围，未改变第23～29阶段的边界、顺序或完成标准。

---

## 13. 本轮验证（文档修订轮）

本轮只改文档，仍执行并记录：

1. 生产代码与测试零修改（本轮仅新增本报告 + 修改 CURRENT-STATE；App.vue/GRV/preload/global.d.ts/测试文件 mtime 与 git 状态均为既有）。
2. `npx tsc --noEmit --pretty false`。
3. `npm run test:run`。
4. `npm run build`。
5. `git diff --check`。
6. 本轮无 .js 修改，`node --check` 不适用（§7 仅针对未来实施小阶段 1 规定适用 `node --check`）。
7. HEAD、`origin.pushurl`、`push.default`。
8. 真实 database.db 的 SHA-256、大小、mtime。
9. 应用根 Backups 数量、总大小、最新文件。
10. pet-data.json 未创建。
11. 桌宠冻结区零改动。
12. 无本轮新增 tmp/bak/orig/rej/调试产物。

（具体结果在交付时随 CURRENT-STATE 与本报告一并给出。）

---

（v2 报告结束。等待 Codex 独立验收。）
