# 所有资源右键公开入口限定验收

2026-10-28，owner `/root/terra_resource_acceptance`，parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。结论：**FAIL / FIX REQUIRED（源码确认的菜单能力缺口）**；其他类型的真实运行多数 **NOT VERIFIED**。本任务不改生产、测试、工具、CURRENT、队列或共享 ledger。

## 已确认的缺口与可复现路径

1. **网站刷新图标为空操作（源码 FAIL）**：`src/configs/resources/website.ts:100` 展示 `refresh-favicon`；`src/components/GenericResourceView.vue:4567` 将其绑定为空函数。公开分发链 `MediaCard → resourceLibraryActions → BaseView/FunContextMenu → useResourceContextMenu` 会到这个键，但不刷新也不提示。复现：在 owned 合成网站卡片右键选“刷新图标”，观察无刷新结果。此批无网站夹具，未做实际点击。建议独立设计/实现范围：GRV 对应处理器及其现有网站图标服务/状态 owner，另设真实公开入口用例；不将菜单存在当成功。
2. **游戏压缩/解压叶子缺处理器（源码 FAIL）**：`src/configs/resources/game.ts:238–254` 声明 `compress-to`、`compress-here`、`extract`、`extract-here`；`src/composables/useResourceLibraryActions.ts:43–76` 仅允许这些键通过，GRV 的 `contextMenuHandlers` 没有为这四键注册处理函数；`src/composables/useResourceContextMenu.ts:28–36` 找不到时只警告。复现：合成游戏卡右键展开对应子菜单并选叶子；当前代码按该链不会启动所示操作。本批未启动游戏、压缩或解压外部程序。下一批先定合法目标、确认/取消和失败边界，再由实现 owner 限定 GRV/相关既有工具 owner 及公开入口测试；不要仅把允许键通过 adapter 视为功能完成。
3. **右键没有收藏/取消收藏（真实界面和源码 FAIL）**：小说、单图真实菜单均无该项；九个叶子类静态菜单和 GRV 动态附加项也没有收藏键，adapter 白名单没有该键。`GenericResourceView.vue:3189–3190` 的现有收藏服务供详情面板使用；容器 `audioFolder/videoFolder` 在现有身份规则中不是可收藏叶子，不能盲目增加。下一批应针对九类合法叶子设计菜单标签、当前对象身份、成功/失败及广播，候选连接点为 GRV 动态菜单、`useResourceLibraryActions.ts` 和既有 `favoriteService`；回归应从真实右键到持久化与跨视图变化，容器继续依其合同处理。
4. **番剧容器菜单缺基础动作，混合类型按页面而非实例选菜单（源码 FAIL / 实际交互待证）**：`batchImportResourceMap.ts` 将 Anime 映射为 `VideoFolder`；该类及其 `BaseResources` 均没有 `contextMenuItems`，所以 GRV `6819–6855` 在 Anime 页面仅附加刮削、分类和文件夹归属项，没有详情/编辑/移除等类菜单。另 GRV `1074–1099` 取页面 `ResourceClass`，`6842` 使用它生成所有卡菜单；音频页可水合 `AudioFolder`（`1404–1410`、`1478–1481`），却会拿 Audio 页的“播放/添加到播放列表”等键，而不是基于该实例的文件夹语义。`handleResourceAction` 按实例 handler 分派，故“播放”标签可能实际走 `openFolder`；播放列表会收到提取出的路径。复现需要当前页同时包含合成 Audio 和 AudioFolder，分别右键核对菜单和目标，不执行真实文件。建议先设计每个资源实例的菜单 owner 与容器适用性，候选范围 `GenericResourceView.vue`、相关 `videoFolder.ts`/`audioFolder.ts` 及既有 adapter/公开入口测试，禁止以页面类型替代对象身份。
5. **小说 V2 标签与实际分派不一致（源码及菜单显示证据）**：小说静态菜单对 TXT 样本也显示“EPUB阅读器V2”；GRV `4563–4564` 对 `read`、`read-v2` 都调用相同 `handleResourceAction(item)`，`ResourceActionHandlers.ts:517–575` 先遵从全局外部模式，内部模式再按扩展名选阅读器。因此 `read-v2` 不是强制 V2：TXT 会走文本分支，EPUB 在外部默认模式会走外部程序。本次没有点击阅读器或外部打开。下一批先明确该项是仅对 EPUB 的显式 V2 还是应移除重复项，再在 GRV/Novel 菜单及现有 reader owner 增加公开行为测试。
6. **媒体组小说播放上下文缺失（源码高风险，真实交互 NOT VERIFIED）**：媒体组菜单在 GRV `721–722` 提供 play，`1264–1275` 调 `handleGroupPlay`；`6068–6114` 对主成员直接 `executeActionHandler`，传入的上下文只有 `isElectronEnvironment` 和 `updateResource`。小说可作为组 main（`mediaResourceIdentity.ts:51–68`），而 `openNovelReaderHandler` 对内部 TXT/PDF/EPUB 依赖 `setCurrentNovel`/`showNovelReader` 或 V2 回调；当路径守卫成功而这些回调缺失时，handler 仍可返回成功（`ResourceActionHandlers.ts:517–593`）。用合成小说主成员媒体组，在右键 play 后断言真实 reader 打开及成功状态，可复现此缺口；当前无组夹具，未运行。建议由 main 收敛复用 GRV 既有完整 action owner 的窄设计，覆盖取消/缺盘与迟到状态，不直接将简化 context 的返回值当成功。

## 按类型的菜单矩阵

下列为生产配置和当前分发的**源码盘点**；“已接线”只表示发现了 handler，并非业务或真实平台通过。所有单资源菜单还按 `parentFolderId` 附加刮削、管理分类和加入文件夹，或移动/解除归属；它们的完整保存及失败边界未在本轮实机证明。

| 类型 | 配置中的主要键 | 当前证据和限制 |
| --- | --- | --- |
| Game | detail、launch、launchWithLocale、folder、screenshot-folder、update-folder-size、compress/extract 子项、edit、remove | 普通/转区有接线；压缩/解压叶子缺 handler。普通非 direct 明确 unsupported，任何真实游戏启动均未验。 |
| Software | detail、launch、folder、update-folder-size、edit、remove | 已接线；真实启动、编辑保存、记录移除未验。 |
| Manga | detail、open、folder、edit、remove | 已接线；真实操作未验。 |
| SingleImage | detail、open、folder、edit、remove | 本轮真实菜单打开，编辑到正确合成对象并取消；详情、打开、保存及移除未验。 |
| Video | detail、play、openWithDefault、folder、edit、remove | 已接线；系统打开及内置播放未验。 |
| Anime / VideoFolder | 无类级 contextMenuItems，仅 GRV 公共附加项 | 类菜单缺基础资源操作；未实机验证。 |
| Audio | detail、play、addToPlaylist、folder、edit、delete | `delete` 转同一 remove owner，播放列表发全局事件；未实际验证播放器与保存。 |
| AudioFolder | 无类级 contextMenuItems；在音频页实际按 Audio 页面菜单生成 | 混合页面菜单 owner 有错配风险，见上；容器不适用收藏。未实机验证。 |
| Novel | detail、read、read-v2、folder、edit、remove | 真实菜单、详情、编辑取消和空文件夹选择器可达；V2 分派语义见上，保存/移除未验。 |
| Website | detail、visit、refresh-favicon、edit、delete | 刷新图标 handler 为空；访问及编辑保存未验。 |
| Other | detail、launch、folder、update-folder-size、edit、remove | 已接线；真实外部打开、编辑保存及移除未验。 |
| 资源文件夹 | 卡片有新窗口、展开、编辑、封面、删除；展开卡/树另有子文件夹、移动，树另有新标签 | 已见公开事件及分发源码；本轮无文件夹，真实右键与确认/取消、持久化、物理文件安全均未验。 |
| 媒体组 | 详情、播放、加成员、改主成员、合并、拆分、解散 | 游戏/视频/小说可作为手动组 owner；部分受控测试通过，小说播放上下文缺口见上；真实组操作及删除/解散未验。 |

## 测试与真实窗口

先逐文件比较 APP/N：上述 11 类配置、GRV、BaseView、MediaCard、FunContextMenu、folder 树/卡片、group section/card、CRUD、action/identity/dispatch、7 个所选 spec 等已核文字一致；未计算哈希。然后在 N 用现有 `node node_modules/vitest/vitest.mjs run` 一次运行 7 个完整 spec，exit 0、**246/246**、0 pending：菜单 runtime 6、resource-library-actions 72、folder UI 48、single-grid 59、folder-tab context 6、media-group UI 45、media-group GRV 10。`round23-resource-library-actions.spec.ts:511–517` 对 `refresh-favicon`、压缩等只断言 mock 回调被转发，不能证明业务 handler。未运行全量、types、Build 或重建 native；旧全量 r8 的 24 fail/117 pending 仍然有效的历史边界。

真实 Electron PID 18516、窗口 198876、端口 49323；独占 W 的合成 temp-data/chromium，日志确认 4 小说、4 单图。截图只 inline。小说右键出现完整菜单，选择详情展示同一长标题对象；编辑显示同一对象并取消；加入文件夹打开选择器，提示当前无文件夹并取消。详情入口源码会记录浏览 activity，可能写入该合成根；没有接触真实数据。单图右键菜单的编辑打开 `QA-单图-窄窗与卡片布局`，未改字段直接取消。两菜单均未出现收藏项。没有点击删除、外部文件/游戏/工具或确认编辑及文件夹持久变更。

真实 GUI 使用已有 2026-10-27 APP dist（未重建）；相关菜单源码文件 mtime 早于 dist，不能以本轮证明后续分类弹窗主题补丁已构建或验收。应用以 Ctrl+Q 正常退出，session exit 0、日志记载 Electron exit 0；本次 Electron/启动器无残留，49323 无监听。预先存在的 Codex app-server MCP 服务不属于本次实例，未终止。没有打开真实 SaveData/Backups。

结果：`terra-all-resource-context-menu-20261028-first.json`、同名 `.log`；真实运行日志 `terra-all-resource-context-menu-20261028-runtime.log`。本轮错误见同前缀 `-errors.md`。
