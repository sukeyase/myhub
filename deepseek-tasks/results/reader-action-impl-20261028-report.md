# 阅读动作 R 实施报告

2026-10-29 Asia/Shanghai；owner `/root/reader_action_impl`；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。ACTIVATE 已解除只读 HOLD；当前任务已 stopWrites。

## 实施范围

按 R 设计修改 APP 并逐叶同步 N：

- `src/components/GenericResourceView.vue`
- `src/utils/ResourceActionHandlers.ts`
- `src/configs/resources/novel.ts`
- 新增 `src/tests/resource-reader-action-contract.spec.ts`
- 新增 `src/tests/media-group-novel-action-owner.spec.ts`

依 main 的精确追加授权，同步修正四个既有测试夹具/断言：

- `src/tests/detail-panel-editorial-layout.spec.ts`：只把参数化 `read-v2` case 的真实 dispatcher owner 断言改为 `{ handlerName: 'openEpubReaderV2' }`；其余 primary actions 保留单参断言。
- `src/tests/mobi-unsupported.spec.ts`：测试先经页面加载真实 Novel，再按 id 取当前实例；原 MOBI/AZW/DOC/PDF/EPUB/TXT 行为断言保留。
- `src/tests/desktop-rebuild/grv-text-reader-exit-owner.spec.ts`：给正向 TXT/PDF owner case 加载对应源行，所有直接打开改为传页面中的当前 Novel；原异步/关闭/失败/焦点断言未改。
- `src/tests/desktop-rebuild/folder-current-exit-owners.spec.ts`：仅正向 FolderWindow TXT case 从 `folderChildren` 已加载资源取当前实例，并提供与之匹配的 synthetic `sqliteGetPageData`/单资源保存；故意 stale case 未改。

新 spec 具体覆盖真实页面/menu action、external 默认下的 explicit EPUB V2、TXT/PDF/unknown 菜单过滤、详情 non-EPUB 拒绝、缺 reader context、真实 guard/Coordinator 的 SHARED 无执行结果、settings await 后同 id 替换/unmount、同一个 Novel 引用 A→B session 的旧 ACK，以及媒体组 TXT/PDF/EPUB 的真实当前菜单入口、源页 activity/候选、PDF/CFI 关闭重试/重开恢复、custom-category 成员、组对象/main/version 迟到屏障和 Game/Video 共享 action-handler 控制。文本组用真实 TextReader/read-state service，PDF/EPUB decoder 留给受控 stub 与 Terra runtime。

## 实际行为变化

- Novel 右键只对 EPUB 投影“使用 EPUB 阅读器 V2”；菜单和详情动作均通过 `handlerName` override 进入显式 handler。普通“开始阅读”仍服从 external/internal 设置和现有格式回退。
- 内部 Novel 打开先检查 source/currentness、reader commit 及必要保存回调，再同步提交且只显示目标 reader。没有 reader context 返回失败。`executeActionHandler` 对 reader handler 的 SHARED 等待者不再按 descriptor 宣告成功。
- 媒体组 play 在菜单开启时保存组对象、page/version/main 身份；执行时复核组与当前 batch scope。主资源优先复用当前 root/cache 实例，否则经 `readMediaResourceRows` 与 `hydrateMediaResource` 取真实源 row/page，再走完整 GRV action context。activity 使用实际来源 page。
- PDF 页码与 EPUB CFI 使用 session/sourcePage 专属单资源候选。写前重新读取并核对来源页、完整 type/id 与存储路径；只合入 `currentPage`、`epubLocation`、`visitedSessions`，成功 ACK 后才投影字段。TXT 仍走现有 TextReader/read-state owner，不写 TXT 八字段到普通候选。
- 每个 Novel session 用独立 `createPendingWriteExitOwner` 跟踪 in-flight 与失败重试，并加入 `getPageExitOwners`。PDF/EPUB 关闭先排空 owner；失败保留 reader 与候选。旧 session 的 ACK 仍写其捕获的 source candidate，但只有当前 session key 能更新 live model；同一资源引用关闭/重开 B 的反例已写入新 spec。
- 组入口按当前实际源码使用 `ResourceLibraryGroupSection` → `.rlg-group` contextmenu → 生产组菜单；未引入当前页面未使用的 `MediaGroupCard`。

## 文件同步与验证边界

- APP/N 的上述 9 个目标叶逐文件同步，完成逐文件文本相等检查；未复制目录。
- 主任务在授权时提供的基线：Terra `63ff2569` types 0、favorite 3/3、既有 owner 6/6、APP Build 0；GUI 使用稳定 dist，时间 `2026-10-28T15:12:37.2863686Z`。本任务没有重跑或改变该 dist。
- 作者未运行任何测试、types、Build、GUI、引擎或 native 工具。无测试通过结果可报告。
- `NOT VERIFIED`：两份新 spec 与四份既有定向 spec、全局 types、renderer Build、实际 Electron EPUB/PDF 文件加载、进度关闭/重开、group 真实运行入口均待 Terra/main 后续门禁。实现与测试源已交付，不表示独立验收。
- 保留了 `GenericResourceView.vue` 和 `ResourceActionHandlers.ts` 的预存 dirty，包括 B1/R3/菜单/低高度内容；未改 Electron/native/其他源文件、共享 CURRENT/INDEX/ledger、Git 历史或真实 SaveData。

已创建唯一 receipt：`deepseek-tasks/results/task-completions/reader_action_impl-reader-action-impl-20261028-r1.md`。未写总队列；等待 main 按 receipt 流程消费。

## R2：普通非小说 action 路径收窄

2026-10-29；main 完整源码审查指出，R1 把 `context.isCurrent`、closeDetail late check 与 activity currentness 无条件扩到了所有资源。已仅修改本报告原白名单的 `src/components/GenericResourceView.vue`，限制新增 currentness 到 Novel 与显式 `sourceCapture` 媒体组动作；普通非小说 action 不再把该 predicate 交给 `executeActionHandler`，保持原 closeDetail、activity 与按 id 更新路径。Novel/媒体组仍保留原 source/currentness 与完整 identity 保护。

公开 setup seam 名 `handleResourceAction` 保留为两参数 wrapper，内部委托 `handleResourceActionWithSource`。已只读核对：game launch persistence/context/lifecycle specs 抽取的是保存/退出变量清单，没有读取该 action 函数名；`round23-resource-folder-single-grid.spec.ts` 仍命中公开 `vm.handleResourceAction`。详情静态 dispatcher 继续使用原 `handleDetailActionImpl`，仅 read-v2 的 owner options 按既有授权。

R2 只改上述 GRV 原叶；APP→N 单叶复制并复核文本相等。无 tests/types/Build/GUI 运行或新增测试/工具变更。R2 后再 stopWrites。新增 immutable receipt：`deepseek-tasks/results/task-completions/reader_action_impl-reader-action-impl-20261028-r2.md`。
