# 所有资源右键管理：首批实例菜单与收藏实施合同

2026-10-28；设计 owner `/root/all_resource_context_menu_design`（Sol 6.1 ultra）；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。状态：**设计交付，待 main 审阅后激活 Luna；不是实施或验收通过**。用户目标覆盖所有资源类型、资源容器及其实际能力，不能收缩成游戏菜单。

P=`C:/Users/34036/Desktop/codex/GreenResourcesManager`。APP=`P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager` 为唯一生产源；N=`P/.grm-workspaces/node-current-20261023/green-resources-manager` 仅为精确 Node 验证镜像。下文相对生产路径均相对 APP。保留全部既有 dirty、子模块、真实数据、历史运行根和首失败。设计者本轮没有写 production/tests/tools、运行门禁或操作 GUI。

## 1. 已核事实与本批成果边界

已读当前 AGENTS、CURRENT（含 10-28 最新覆盖）、WORKFLOW、INDEX、MASTER 当前产品与公共管理段、Terra 六项缺口报告与错误文件、相关 ERR-064～068，并读 APP 当前源码及 GRV 实际 Git diff。当前 GRV 的 reader、焦点、低高度、右栏显式详情等 dirty 均为前序成果，本批不得覆盖。历史 adapter 报告只解释分层，不再把“安全空操作”当作功能完成。

| 缺口 | 当前实际 owner 与证据 | 处理顺序 |
| --- | --- | --- |
| 九类叶子无右键收藏 | `GenericResourceView.vue:3189` 已有详情收藏入口；`favoriteService.ts` 已有确认后提交和串行队列；adapter 未接收藏键 | **首批** |
| 页面类误套混合实例；媒体容器缺基础菜单 | GRV `6842` 使用页面 `ResourceClass.contextMenuItems`；AudioFolder/VideoFolder 已有 `actionConfig.handlerName='openFolder'`，没有类菜单 | **首批** |
| 网站刷新图标为空操作 | GRV `4567` 空函数；Website `getSaveData` 没有 favicon；旧 WebsiteManager 不是当前卡片持久 owner | 后续 W |
| 游戏压缩解压四叶无 handler | Game 菜单存在；preload 与 system-handlers 后端存在；不是“整个后端不存在” | 后续 A |
| Novel read-v2 与默认分派相同 | GRV `4563–4564` 同走默认 action；handler 先读全局 external，再按扩展名 | 后续 R |
| 小说主成员媒体组 play 缺完整上下文 | GRV `6068–6114` 只传 Electron/updateResource；内部 reader 回调缺失仍可能返回成功 | 后续 R，与上项共用 GRV/reader owner，串行整合 |

Terra 原 7 spec / 246 pass 是已有菜单呈现、桥接与局部行为证据，adapter 对 favicon/压缩的 mock 转发不证明这些业务可用。本文不重跑或升级这些数字。

## 2. 首批：每张卡的实际实例决定菜单，叶子可收藏

可见成果：在 GRV 网格、列表、展开子卡和 owned 文件夹窗口中，右键对象 A 的菜单和执行目标均为 A；Audio 与 AudioFolder 同页时菜单各自正确；VideoFolder 有基础管理动作；九类合法叶子出现“收藏”或“取消收藏”，状态真实保存并沿原广播同步。

### 2.1 精确写白名单

Luna 独占下列 **5 个生产文件**，GRV 不允许其他 writer 同时修改：

1. `src/components/GenericResourceView.vue`：实例菜单投影、收藏接线、当前实例/操作快照门禁、混合编辑类绑定、当前缓存收藏广播投影；只改相关 template/script 小段，不改样式、viewer 或游戏执行。
2. `src/components/BaseView.vue`：当前菜单所选对象和叶子快照的一次分发/清理，修正下一 tick 清理误伤新菜单的竞态；不改菜单布局、几何、主题或全局导航。
3. `src/composables/useResourceLibraryActions.ts`：收藏键准入与收藏服务的既有串行意图语义；保留其他动作、文件夹和 unknown/stale fail-closed。
4. `src/configs/resources/audioFolder.ts`：新增类级适用基础 `contextMenuItems`，不改身份、字段、保存结构或 actionConfig。
5. `src/configs/resources/videoFolder.ts`：同上。

精确测试白名单 **3 个文件**：

1. 新增 `src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts`。
2. 新增 `src/tests/desktop-rebuild/all-resource-context-menu-favorite.spec.ts`。
3. 追加既有 `src/tests/desktop-rebuild/resource-context-menu-runtime-contract.spec.ts` 的菜单快照反例，保留原六例。

其他九类配置、favoriteService、favoriteStatus、IPC/repository、locale、通用 CRUD、FunContextMenu、ResourcesEditDialog、resourceTypeRegistry 和工具均只读复用。已有 `home.favoriteToggleOn/Off` 四语言文本及 `star-filled/star-outline` 图标足够，不增 locale 文件。不新增组件、菜单平台、并行收藏状态或通用框架。

N 相同 8 叶仅可由 main 审后指定的单一 Luna 精确同步；不能整目录覆盖。首批实现 owner 不执行 GUI/门禁、不重建依赖/native。私 report/errors/immutable receipt 由 main 激活时给定，不授共享文档写权。若确需第六生产叶，先提交具体失败与最小依赖给 main，不能静默扩白名单。

### 2.2 实例菜单和容器能力合同

- 保留 `MediaCard → resourceLibraryActions → GRV → BaseView → FunContextMenu → adapter → GRV 原业务 owner`。不直连新 IPC、不搬移详情、选择、pending、reader 或确认框 owner。
- 只接受真实 `BaseResources`、有效自身 id/type，且对象引用仍属于本实例 `items` 或 `folderTree.childrenCache.resources`。保留现有 `candidate === resource`，不能以同 id/type 找替身、在门禁中重新水合，或退回页面类型。
- 菜单类来自**已登记的实际资源类与自身规范身份的一致组合**。复用 `PRODUCTION_RESOURCE_CLASS_MAP` / 现有 registry / `normalizeMediaResourceIdentity`，不新增第二份类型矩阵，不信 constructor.name。可在 GRV 内核对已登记类的 `instanceof` 与自身 canonical type。现有 `getResourceClassForItem(raw)` 直接对 raw.resourceType.toString，不能把 ResourceField 实例未经解包传入。
- 每次打开从该类配置生成新菜单投影（含新子菜单条目对象），不原地修改静态数组或别张卡菜单。保留该类已有合法键；首批不删除 favicon、游戏压缩解压、read-v2 来掩盖后续缺口。
- GRV 的菜单 computed/fallback 和 methods 中实际 custom 菜单只能有一个实例投影来源；单资源不得再回落到页面 `ResourceClass.contextMenuItems`。无合法当前实例时不打开菜单，不用空 custom 数组触发 BaseView 页面 fallback。
- 单选菜单顺序：类内 `detail`、原主要打开/播放动作之后插入一项收藏切换，再保留类原管理动作和适用公共项。容器无收藏项。首批不加批量收藏，也不改变已有多选批量菜单。

| 实例 | 基础菜单语义 | 收藏 |
| --- | --- | --- |
| Game / Software / Manga / SingleImage / Video / Novel / Website / Audio / Other | 保各自原静态动作；按自身类投影，不能借页面类互相继承菜单 | 一项 `toggleFavorite`，复用严格已提交状态和既有文字/星形图标 |
| AudioFolder（包括 Audio 页中的混合行） | `detail` 查看详情、`open` 打开文件夹、`edit` 编辑信息、`remove` 移除记录 | 无；不得出现 Audio 的 play/addToPlaylist |
| VideoFolder（animation / videoFolder） | 同上，`open` 走原 openFolder handler；不把容器伪作视频文件播放 | 无 |
| ResourceFolderData 资源分类文件夹 | 保已有 tab/window/展开/移动/封面/删除预览 owner，继续独立 folder 分支 | 无，不进入叶子收藏 |
| MediaGroup | 保组详情/play/成员等现有 owner，reader 闭环归后续 R | 无，不把组当资源叶子 |

容器 `remove` 的文案为“移除记录”；继续调用既有确认和记录移除 owner，不能删除物理目录或其子文件。它不同于 ResourceFolderData 的 `deleteFolderAction`。

公共追加项也必须按实例能力：分类与文件夹归属使用资源自身 id/raw type，parentFolderId 从当前实例读取；不得借页面 fallback 把缺类型对象变合法。刮削当前两处取 `resourceType.value`（GRV `3990/4512`）会在混合页选错表，应在本文件按已验证实例 canonical identity 选现有 scraper 表，并在异步确认时仍核原对象/作用域。`electron/database/scraper-db.js:11–14` 有 videoFolder、没有 audioFolder；AudioFolder 不展示不适用刮削项，也绝不冒用 audio 表。这是能力边界，不是把已支持功能隐藏结案。

### 2.3 菜单快照、选中对象和迟到边界

- BaseView 打开菜单时保留原资源引用与当次菜单投影；点击只认当次投影中真实、无 children 的叶子引用。关闭、过期叶子、另张卡 A 的旧条目、父级 submenu 点击均不派发。不能仅按 key 接受旧条目。
- 一次点击先局部捕获 `{selectedItem, item}`，同步消费/清理当次菜单后再 emit；或者用等效代次校验保证清理仅清本次菜单。禁止现有无条件 nextTick 清空覆盖 emit 期间新开的 B 菜单。原资源和点击条目引用保留，不扩公开 payload 形状。
- adapter 在菜单点击时再次核原资源引用当前性。打开 A 菜单后 A 被同 id/type 的 B 替换，点击 A 必须零 business/IPC；不能重定向 B。打开 B 后正常一次。
- `edit` 打开时捕获实际资源实例/类型/所属 scope，编辑对话框的 `resource-class` 用该实例登记类；添加对话框仍用页面类。当前编辑 `:resource-class="ResourceClass"`（GRV `388`）必须窄改，否则 AudioFolder 会用 Audio 表单。复用既有 ResourcesEditDialog/CRUD，不新增编辑器。
- `edit/remove` 跨确认或保存准备的后续回调必须核所捕获对象仍是同 scope 的当前实例，不能在 await 后只按 id 查出 B 再写/删。GRV 原 onUpdate/onDelete 现只按 id 找对象，须在本文件操作入口及对应回调补这条保护；操作本身所需目标/短期并发门禁由既有 GRV owner 持有，取消/失败/finally 清理。并发菜单不得覆盖另一个尚在确认的目标。
- 展开缓存实例必须仍可进入适用 owner，不得让菜单显示 edit/remove 后因不在 root items 就静默成功。优先复用对应当前实例/已有 scoped 保存通道；不得把只读组成员、全局候选灌入可写 page collection，也不得保存其他页面。若既有 owner 不能合法保存某一该批真实入口，保留失败反例交 main 限定后续补丁，不声称该入口通过。
- 收藏点击开始前核当前；开始后服务已捕获 type/id 的数据库动作可完成，切选 B 不得改变它的目标。迟到不 reopen 旧菜单、抢回详情或以整页 save 覆盖新页。相同 canonical identity 的新当前实例收到**已确认数据库广播**后反映持久状态是合法同步，不能误判为旧 payload 被放行。

### 2.4 收藏必须复用的纵向合同

1. key 固定 `toggleFavorite`。显示条件严格复用 `isFavoritableResourceType`；标签/图标复用 `isResourceFavorited`（仅 true/1）。禁止使用 Boolean('true')、原始类型直接猜表或自建白名单。
2. GRV handler 调当前已有 `handleToggleFavorite(item) → favoriteService.toggleFavorite(item)`。不调用 saveData、sqliteSavePageResources、旧 manager 或自建 favoriteSet。服务失败已有一次 toast，调用链须消费 reject，避免未处理 Promise 或重复提示。
3. favoriteService 保持唯一 per-resource desired-state 串行队列。adapter 的其他动作 `dispatchOnce` 不变；收藏准入不能把“关闭后重新打开菜单的后续点击”当重复而吞掉。首批需要让有效 `toggleFavorite` 意图进入服务队列，不再加另一层 pending 队列。单个已消费菜单的重复点击由 BaseView 快照阻止。
4. 确认前共享实例和标签仍为已提交状态；ok:true 后才提交。ok:false/reject（含 DATABASE_BUSY）不改状态，队列后续意图仍按原服务合同执行。不能乐观翻转后再尝试回滚。
5. 复用现有 `favorite-set → favorites-repository.setFavorite → resource-favorite-changed`；后端按库内真实 canonical type/id 广播。`onFavoriteChanged` disposer 的既有 mounted/unmount 生命周期保持。
6. GRV 广播当前只遍历 root items（`3292`）。首批须将匹配投影覆盖本 GRV 当前 root items 和 childrenCache.resources，按引用去重；canonical type + id 双条件，容器/同 id 异类不变；仅对实际变化刷新筛选数据。owned folder window 的 `scopedSaver.applyPersistedPatch` 保字段级，不能转成整页保存。广播不新建资源、不追加列表、不重新开详情。

## 3. 必须写的真实回归与 Terra 验收合同

实现者先写会在当前代码失败的公开用例，保首次输出；测试执行及 GUI 由 Terra/max 唯一 owner 按 main 排程完成。新用例不直接调用内部菜单 builder 来自证，不 mock `toggleFavorite`/业务 handler/持久化成功，不用复制实现的菜单白名单生成期望。数据与平台边界可用 owned 合成 fixture/mock，报告准确标受控。

### 三个测试文件的责任

- **owner.spec**：挂真实 GRV、BaseView、MediaCard、FunContextMenu，经 DOM contextmenu 和实际叶子 click；使用生产 descriptor 水合 9 叶子+2 媒体容器，核每类的必要语义和禁止错配项。Audio 同页含 AudioFolder；展开子卡与 scoped 窗口至少各一个。容器 detail 指向原实例；open 到真实 executeActionHandler/openFolder/守卫链并核平台 API 参数；edit 使用实际类字段并取消无保存；remove 取消无记录/文件变更。另留确认期间 A→同 id/type B、scope 换页/卸载反例，B 不得被写删。
- **favorite.spec**：从真实卡菜单点击到真实 favoriteService，至少一个贯通 fixture 接真实 `registerFavoritesIpcHandlers` 与 `favorites-repository`、owned 合成 schema DB，借 `__setDbFactory` 注入该库（参考现有 favorite-set-update/favorites-ipc 与 helpers/favorites-fixtures），finally 复原工厂并清本任务根。断言 DB jsonData 只改 isFavorite、原 identity/version/页面索引/额外字段保持，发给存活窗口的 canonical 广播实达。其他 UI 样本可用明确 IPC 边界受控，不把其计为真实 DB。
- **runtime-contract.spec**：追加 A 点击 emit 同步开 B，新 tick B 的对象和条目保留；A 旧条目/关闭菜单/重复点击不派发；B 的有效叶子仍一次原引用。保留原六例几何/清理，不改 timeout/阈值来取绿。

收藏最少覆盖：九类合法叶子都展示且发自身 type/id；true/1 显取消，false/0/'true' 显收藏；两种媒体容器及 ResourceFolderData/MediaGroup 不发 favorite IPC；延迟 ack 前不变/成功后变；失败无 DB/UI/广播假成功且 toast 一次；重开三次点击进入原服务 desired 序列并终态正确；同 id 异类型互不串；A 菜单后替换 B 零 IPC；开始 A 收藏后切 B，完成不抢 B；广播更新另一真实 GRV 的 root/展开缓存/owned scoped 样本，反向取消能更新仅收藏筛选；unmount 后 disposer 配对且不写已卸载 UI。至少一次菜单→真实 DB→真实广播接收者，不以手工调用 GRV 广播函数替代整条证据。

main 源审/精确 N 同步后，Terra 按当前既有直接 Vitest 入口运行新三 spec，并把已有 `round23-resource-library-actions.spec.ts`、`round23-resource-library-context-shell-selection.spec.ts`、favorite-service/set-update/ipc/view-sync/scoped-saver-patch 作为相关回归；types 和 APP renderer Build 各一次，由 main 串行安排。无 npm pretest、安装或 native rebuild。若旧断言红，先解释真实合同再由授权 Luna 窄修，不扩大测试白名单或放宽断言。

真实 Electron 用 owned 合成根，至少做混合 Audio/AudioFolder、VideoFolder 和一叶子收藏/取消→切页或独占重启后保持、两当前视图广播；检查右键对象、详情、编辑取消、记录移除取消与末端菜单可达。没有夹具或平台条件的类型标 NOT VERIFIED，不能从静态矩阵或 246 pass 泛化。应用/端口/进程由 Terra 负责准确归属和收尾，真实 SaveData/Backups 不碰。

首批关闭只表示**GRV 实例菜单/叶子收藏这一个有限合同**通过；不表示下列后续功能、全应用右键、全主题或阶段交付完成。

## 4. 六项缺口的有限后续批次

各批均先 main 定 exact white list/当前源，再单 Luna 实施、Terra 受控及 owned 实际验收；涉及 GRV 的批次串行，不能与首批并写。下列为有限设计顺序和候选叶，**不是本设计者或首批 Luna 的额外写权**。

### R：显式 EPUB V2 与组小说播放，共用现有打开 owner

优先紧接首批：`GenericResourceView.vue`、`ResourceActionHandlers.ts`、`useResourceLibraryActions.ts`（仅若 options 型别确需）、`novel.ts`，配两条公开行为 spec；不重写 reader。使用现有 classifyNovelFile、executeActionHandler、executeGuardedResourceAction、GRV Text/Pdf/Ebook V2 回调与保存退出 owner。

- `read` 继续遵从默认打开设置；`read-v2` 对 EPUB 明确强制应用内 V2，菜单标签可改“使用 EPUB 阅读器 V2”。TXT/PDF/不支持格式没有这一不适用的显式动作，但原 read/系统打开能力保留；不是删除 V2 功能。借既有显式 handlerName override 指向窄的 EPUB V2 handler/共享内部打开函数，不改全局设置、不复制默认阅读大分支。
- 缺必要 reader 回调时返回明确失败；不能在没有 viewer 的条件下发成功通知、activity 或统计。回调齐备、文件守卫成功并完成可见打开后才返回 read 成功。覆盖 external 默认下 read-v2 仍进 V2、TXT 不误进 V2、guard 取消/缺盘/失败无打开、同 id 异型及迟到不串 reader。
- 组 play 先捕获 group id/version、main type/id、当前 scope/代次；fallback await 后仍核这些值。复用现有 `readMediaResourceRows/hydrateMediaResource` 的请求身份读取，不能把整页/全局成员并入 editable items。接**同一完整 GRV action owner**，不继续传只有两个回调的 context。
- group 主成员不在本页 items 时，小说读取/进度持久化须按其真实来源 page/identity 使用既有对应记录 owner；不能因 `updateReadingStats` 只在当前 items 按 id 查找而静默丢失，也不能 save 当前整页来写其他页。需要的最小 context 组装留在 GRV 原 owner 内，不造通用新平台。main 在实施前核该跨页保存依赖；它是本有限 R 的必需闭环，不能只“显示 reader”结案。
- 公开组菜单 play→真实 TXT/PDF/EPUB reader 至少覆盖 TXT 与 EPUB 受控、一个 owned 实际，保 game/video 主成员回归；缺 main、改变 main/version、A→B、卸载、路径取消和失败不记成功。当前“可能返回成功”是源码反例，尚无本轮实际组夹具证明。

### A：既有压缩/解压前后端闭环

候选 owner：GRV 四键接线、`useArchive.ts`、`electron/ipc/system-handlers.js`；必要时精确涉及现有密码对话框/类型/preload 的相应叶，必须另列后 main 激活。engineCLI、游戏引擎执行和全局框架不属于 A。

复用事实：`useArchive.ts` 已有 compressFile/compressFileToCurrentDir/extractArchive/extractArchiveToCurrentDir、confirmService、passwordDialog callback；生产目前没有调用 useArchive（isArchiveFile 另有消费者）。preload `174/180` 已暴露 extractArchive/compressFile；system-handlers `268/590` 探测 WinRAR/7-Zip 并 spawn，无需再造压缩服务。当前 helper 会把某些文件扩成父目录（getFolderToCompress），不能不审语义直接接进去。

- `compress-to`：明确显示源（游戏安装目录还是选中文件）、所选目标和最终包名，确认后执行；`compress-here` 必须明确“当前目录”实际位置。游戏 EXE 取安装目录仅在 UI 确认显示该目录后成立；普通文档不能默默扩大为父目录。输出不能落进被压缩源形成自包含；包名需合法路径段，不用可编辑展示名直接拼任意路径。
- `extract`/`extract-here` 只对真实压缩包路径执行；非压缩资源收到明确不适用反馈，不启动外部工具。here 保现有“压缩包所在目录的同名子目录”语义并在确认里写清；指定目标显示实际目录。
- 目标已有内容时默认不覆盖；必须选择新目录/取消，或经过清楚的显式覆盖确认后才允许 backend 的覆盖参数。不能无提示使用现有 `-o+/-y`。选择器取消、确认取消、密码取消均零实际写入/零进程（除已声明无写探测）。路径先走原 StorageBinding 解析，不把 resolvedPath 写回资源；执行前后核当前操作 snapshot。
- 复用已有密码本/手动输入能力并审默认行为，测试只用 owned 合成配置，不能读真实 passwords.txt。`useArchive` 当前首次调用可能创建 SaveData/passwords.txt、循环尝试密码，缺 testArchivePassword 时会降级实际解压；不能把这条副作用当作单纯无写密码检测。密码失败/取消不得谎报成功，日志和错误不含密码。
- 必须先写两个 backend 受控反例：compress/extract 子进程 close code=null（信号终止）不算成功；含 `-p<password>` 的 argv 不得完整输出到 console（当前 system-handlers `~760` 会打印 args）。code=0 仍需合理输出成功证据，spawn error/工具缺失/权限错误/取消清理都有封套。其风险为当前源码确认，未实测，不能声称已执行红测试。
- 测试从公开菜单到真实 useArchive/API owner，另以合成 child_process 事件测正确目标、覆盖、密码脱敏与失败；owned 实际小目录→压缩→新目录解压→内容一致→取消不覆盖。工具缺失就报告所缺，不安装应用来绕过。首批之外的其他本地资源以后按同一 capability 投影复用，不增“只游戏才能管理”的永久限制。

### W：网站图标真正获取、显示与持久化

候选有限叶：GRV 接线、`configs/resources/website.ts`、现有 `utils/WebsiteManager.ts` 的图标方法（或同一用途的单一窄 owner）、`MediaCard.vue` 的网站 favicon 读取与重载；对应两条 model/公开菜单业务 spec。若网络/CSP 确实需要主进程 owner，先列最小 IPC/preload 白名单再激活，不擅自开启任意 URL 代理或新增通用下载平台。

- 旧 WebsiteManager `244–315` 有候选 URL、选择和验证，`useWebsiteManagement` 包装它但没有生产 consumer；它的旧 websites 数组/saveWebsites 使用旧 shape，不能作为当前 GRV 第二保存 owner。只复用其有价值的候选逻辑，接当前 Website ResourceField/保存作用域。
- 当前 `getBestFaviconUrl` 总先返回 Google；validate 对第三方直接 true、HEAD opaque 也算可达，不能当下载/解码成功。候选构造还丢 URL port（用 hostname），必须保 origin，HTTP(S) scheme 严格验证。默认同源标准 favicon/明确页面声明图标；不自动泄漏网站地址给无关第三方，若保第三方服务应成为明确可选来源。
- Website 新增可保存 favicon（或等效单一明确字段）并经 fromJSON/getSaveData 互通；MediaCard 当前 `coverImagePath:888–905` 不读 favicon，DetailPanel 已读，须把实际网站卡展示接通。已有用户 coverPath 优先级保留，刷新 favicon 不擅自覆盖用户封面。
- 刷新必须实际请求并验证可解码图像，有超时/取消/失败反馈；重复请求按本资源代次处理。成功才提交和保存当前字段，保存失败不留假成功；URL 被改、对象被替换、切页/卸载后的迟到不覆盖新资源。不以每次点击追加 cache-buster 的字符串变化充作刷新完成。
- owned 本地 HTTP 合成站点返两版真实小图、失败/非图/超时；公开菜单刷新→卡片图变化→存储重载保持，确保网络调用与持久保存失败都可见。真实互联网网站本轮未访问；其服务、CSP、真实下载能力仍 NOT VERIFIED，不能用旧方法存在冒称已接通。

## 5. 全应用消费者边界与后续收口

本批“所有资源”覆盖 GRV 中的全部资源类型，不等于所有页面入口已统一。已核 `FavoritesView.vue:163/178/280` 有独立原生菜单，仅取消收藏，且已走 favoriteService/广播；SearchView、RecentView、HomeFavoriteGrid 目前未发现 contextmenu 绑定。不得在首批修改这些文件或宣称改 GRV 后全应用右键完成。

有限后续消费者批 C：main 先确认聚合/搜索/最近/首页允许的动作及定位/可写 owner，然后沿用本批实例能力投影。若需要跨组件复用，只将已验的**纯菜单数据投影**从 GRV 移到一个小 helper，原 BaseView/FunContextMenu 负责呈现、各页面实际 owner 负责执行；不把 GRV 私有编辑/reader/移除 callback 假接到不具备状态的页面，不复制第二套 action registry。Favorites 原取消收藏保持并纳入统一快照，缺乏当前 writable 资源上下文的动作通过既有身份路由进入资源页后由原 owner 打开。届时精确列 consumer/helper/spec 白名单，不能趁首批临时扩四页。

完整所有资源右键关闭需要：首批、R/A/W 已证缺口各自业务闭环，资源分类文件夹/媒体组合法动作及消费者边界有实际证据；未验、失败和不适用分列。不能靠 246 个转发测试、菜单存在、空 callback 或隐藏用户需要功能宣布完成。

## 6. 本轮证据等级与停写

本报告全部为**当前源码审阅与可实施设计**。未执行 tests/types/Build、没有创建夹具、没有 GUI 或外部程序操作、没有下载/安装、没有改真实数据；没有独立验收结论。五生产叶和三测试叶是拟给 Luna 的精确首批合同，只有 main 激活才成为其写权。R/A/W/C 保留有限目标和依赖，不暗授实施。

错误文件：`P/deepseek-tasks/results/all-resource-context-menu-design-20261028-errors.md`。唯一完成回执另在 canonical `deepseek-tasks/results/task-completions/`，交回后 stopWrites。
