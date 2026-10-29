# 所有资源右键首批实例菜单与收藏实施报告

日期：2026-10-28  
任务：`/root/all_resource_context_menu_impl`  
parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`  
状态：**实现停止写入，CODE_ONLY；未做门禁或独立验收。**

## 范围与改动

按 main 补充授权完成 APP/N 六个生产叶和三个测试叶的逐叶同步。第六生产叶为 main 追加授权的 `useResourceCRUD.ts` false 拒绝协议。N 目录不是独立 Git 仓库；本轮只对九个授权叶进行内容级同步，没有目录复制。

生产改动：

- `GenericResourceView.vue` 按真实登记类、规范类型和当前对象引用生成一次性菜单投影；九种叶子在原主要打开动作后插入收藏，AudioFolder/VideoFolder 使用自身基础菜单。分类使用实例原始类型；刮削按实例映射现有表并在异步搜索/确认前后核原对象和 scope。
- 树缓存保留 plain row。GRV 在自身生命周期内按 exact raw row 引用建立稳定 BaseResources 实例；树卡展示与详情、动作、选择、右键都消费该实例。同 id/type 的当前 root 替换会拒绝旧实例。
- cache-only 子实例 edit/remove 使用 canonical type + id 隔离的 `createScopedResourceSaver`，外层接入现有 `enqueueResourceViewWrite/pageWrites`；保存候选先构造，不塞入页面 `items`，不调用整页保存或添加页面索引。持久化成功后才投影/刷新；数据库提交后 scope 失效仅停止 UI 投影，不声称取消了已提交写入。收藏广播同时更新 root、当前树 raw row/对应实例和现有 scoped saver 字段级快照。
- `BaseView` 点击只接受当前菜单中原引用的叶子，先同步消费本次快照再 emit；同一事件同步打开的新菜单不会被延后清理覆盖。
- `useResourceLibraryActions` 增加 `toggleFavorite` 准入，并让重新打开菜单的收藏意图直接进入既有 favoriteService desired-state 队列；不新增第二层队列。
- `useResourceCRUD` 保持旧 `void` 成功语义，明确 `false` 表示未执行；false 时不显示成功、不关闭编辑或详情。删除确认后继续核原页面 scope，成功后仅当详情仍选择被删的原实例才关闭。

## 写入叶

生产文件，APP 与 N：

- `src/components/GenericResourceView.vue`
- `src/components/BaseView.vue`
- `src/composables/useResourceLibraryActions.ts`
- `src/composables/useResourceCRUD.ts`
- `src/configs/resources/audioFolder.ts`
- `src/configs/resources/videoFolder.ts`

测试文件，APP 与 N：

- 新增 `src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts`
- 新增 `src/tests/desktop-rebuild/all-resource-context-menu-favorite.spec.ts`
- 追加 `src/tests/desktop-rebuild/resource-context-menu-runtime-contract.spec.ts`，保留原六例并加入同步开 B、旧叶、关闭菜单和重复点击反例。

## 测试覆盖设计

- owner spec 以真实 GRV、BaseView、MediaCard、FunContextMenu 的 DOM 右键与叶子点击覆盖九类叶子、Audio/AudioFolder 混合菜单、VideoFolder 实际 open guard、AudioFolder 编辑类/取消、同 id/type 替换拒绝、删除确认中 A→B、A 删除成功时保留 B 详情，以及由真实 folderChildren plain rows 加载的 cache-only 子实例候选成功/失败/取消/移除和异类型同 id。
- favorite spec 以生产 schema 临时 SQLite、真实 `favorites-repository`、真实 `registerFavoritesIpcHandlers` 和 live broadcast 接收者贯通九类菜单→favoriteService→IPC→DB→root/cache/scoped views。断言只改 jsonData.isFavorite，保留 extra fields、timestamp/version 和 page index；覆盖同 id 不同类型、true/1/false/0/'true' 标签、missing-row 失败/单 toast、旧菜单零 IPC、快速重开三次的 desired-state 队列，以及容器/文件夹/媒体组不出现收藏入口。
- 所有 owned SQLite 夹具由 `favorites-fixtures` 建立并在 `afterEach` 清理；未访问真实 SaveData/Backups。

## 证据边界

- APP 目标叶在受限 status/diff 中确认；N 不是独立 Git 仓库，故没有以其 `git status` 推断状态。对九个指定叶逐个做文本内容比较，最终 APP/N 全部 MATCH。
- 按实施提示，本任务未运行任何 Vitest、tsc、Build、GUI/Electron、native、外部程序或下载。上面测试仅为源码写入，**NOT VERIFIED**，不代表通过。
- Terra 尚未执行本批首个门禁；浏览器/运行时行为、native/打包、数据回归和所有测试结果仍 **NOT VERIFIED**。
- 后续 R（EPUB V2/媒体组小说播放）、A（压缩/解压）、W（网站图标）及 C（非 GRV 页面消费者）未在本批实现；Favorites、Search、Recent、HomeFavoriteGrid 等不宣称已统一。

交付错误记录：`deepseek-tasks/results/all-resource-context-menu-impl-20261028-errors.md`。完成回执写入 `deepseek-tasks/results/task-completions/all-resource-context-menu-impl-20261028-r1.md`。
