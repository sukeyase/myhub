# R：显式 EPUB V2 与媒体组阅读动作实施短合同

2026-10-28；设计 owner `/root/resource_reader_action_design`；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。分工为 Sol6.1 ultra 设计、Luna max 工程、Terra6.1 max 独立测试与真实运行。此件是 source-only 设计，不是 ACTIVATE；当前组合 R2 门禁继续独占，R 不得提前写源或运行。

P=`C:/Users/34036/Desktop/codex/GreenResourcesManager`；APP=`P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager`；N=`P/.grm-workspaces/node-current-20261023/green-resources-manager`。已读 AGENTS、最新 CURRENT/WORKFLOW/INDEX、MASTER §5.3、原 all-resource-context-menu-design 的 R 段、Terra 菜单报告第 5/6 项及相关错误；以当前 APP 源码和相关 Git diff 重新核定，不沿用旧行号作证。

## 1. 本次要交付的完整行为

EPUB 资源右键“使用 EPUB 阅读器 V2”明确进入现有应用内 V2，即使全局默认为 external。普通“开始阅读”继续遵从原默认设置、TXT/PDF/EPUB 分类及不支持格式的外部回退。媒体组 play 对小说主成员调用同一个完整动作 owner；当前页、展开缓存、其他系统页或自定义分类的真实来源身份均可打开、保存相应进度并重开恢复。组成员不进入当前可写 items，不保存当前整页来更新别页。

本批不涉及新的阅读器、阅读状态平台、游戏 B1/CJS、压缩解压、favicon、跨应用菜单消费者或公共菜单框架。组合 R2 与其首证保持不变。

## 2. 当前源证和真实失败 seam

| 读取时位置 | 已证事实 | 必须覆盖的反例 |
| --- | --- | --- |
| `GenericResourceView.vue:4917–4925/5119–5122`；`novel.ts:242–256` | detail 的 read-v2 和菜单 read-v2 均回默认 handleResourceAction；静态菜单给所有格式显示 V2 | external 默认下真实 EPUB 菜单 V2 仍 openExternal；TXT/PDF 也出现 V2 |
| `ResourceActionHandlers.ts:550–659` | 内部分支仅按可选函数逐个调用；缺所有 reader 回调仍走 native“开始阅读”及 `{ok:true,action:'read'}` | 真实 openNovelReaderHandler + 已放行路径 + internal 设置 + 无 reader context；断言没有任何 reader commit 却成功，即当前假成功 |
| `ResourceActionHandlers.ts:244–277`；`executeGuardedResourceAction.ts`；`InsertDriveDialogCoordinator.ts:48–54` | 同 resourceKey 共用缺盘 promise，只执行首个 pendingAction；后一个 handlerResult 为 null，却按 descriptor 返回成功 | 首个普通 read 外部打开、第二个显式 V2 同资源缺盘 SHARED；真实 resolveFound 后 V2 的 commit 计数 0，当前却可 read 成功。不能只 mock guard resolve 来证明此问题 |
| `GenericResourceView.vue:6633–6685` | group play 只按规范系统页读，未捕获组/version/main/scope；直接 executeActionHandler 且只有 Electron/updateResource | 小说 main 内部阅读没有 viewer 回调；延迟读取后切组/换主/换页仍可能执行旧动作；仅自定义分类内成员可能查不到 |
| `GenericResourceView.vue:4050–4062/4091–4099/4275–4287` | EPUB 保存要求 scope.items.includes(novel)，foreign 会 fulfilled-return 而未保存；阅读统计和 PDF 只按 id 查 items，PDF 页码甚至没有持久保存 | 当前页 game 与 foreign novel 同 id：不能改 game；跨页 EPUB CFI callback 不能把无写入当保存成功；PDF 翻页必须有实际源记录保存 |

TXT 已有 `TextReader → useTextReading → useReadingProgressSaver → textReadingService → reading-state repository` 权威链，按 novel id + session/owner 验证，独立于页索引；GRV 已接 TextReader prepare/abort/commit 退出 owner。PDF/EPUB 则走普通资源 JSON，不能混用 TXT 八字段/CAS 保存。`sqlite.js:134–144` 在普通保存时保留 TXT 权威字段与 textResumeAnchor；PDF currentPage/EPUB epubLocation 仍明确保普通保存语义。

上述是假成功/错归属的当前源码可复现 seam，本设计未执行用例，不能标成已跑 red 或真实运行失败。

## 3. 生产合同：一个完整 action context，局部阅读会话

### 3.1 显式动作和成功判据

1. Novel 类仅将该项文案定为“使用 EPUB 阅读器 V2”。GRV 已有逐实例菜单克隆时，仅对规范 novel 且 `classifyNovelFile(resourcePath/filePath)==='epub'` 保留 read-v2；TXT/PDF/unknown 不显示。公共菜单组件、adapter 白名单及其他类菜单不改。
2. 菜单和 detail 的 read-v2 均使用既有 `options.handlerName` override，指向新窄注册名 `openEpubReaderV2`，descriptor action=read。该 handler 与默认 handler 共享现有内部打开代码，只强制 epub；它不读 external 默认、不改设置、不复制整个默认 handler，不支持格式返回明确失败。普通 read 仍注册为 openNovelReader，原 external/未知格式语义保留。
3. 在 GRV 原 action context 内形成一个窄的 `commitNovelOpen(resource, kind, resolvedPath): boolean` 可见提交回调，复用原 currentReadingNovel、Text/PDF/V2 显示状态和 EPUB session 设置；不另造 composable/viewer。handler 在内部打开前检查此回调及必要保存回调，缺失返回 `READER_CONTEXT_UNAVAILABLE`；commit false 返回 `RESOURCE_SCOPE_CHANGED`。同一次同步 commit 必须确认来源仍当前、设置正确 novel、保留独立临时 resolvedPath 并显示且仅显示目标 reader，返回 true 后才允许统计/成功通知/read activity。不能用“可选回调都跳过”成功。PDF 实际 file-path 使用本次守卫 resolvedPath；TXT 继续只传 resourceRef；resolvedPath 不写模型。
4. executeActionHandler 对 openNovelReader/openEpubReaderV2 在 guard 返回但本次 handlerResult 为空时，返回 `{ok:false,code:'ACTION_NOT_EXECUTED'}`，不得从 declared activity 推导 read 成功；不重放 SHARED callback、不改协调器的一次执行语义。该窄分支不改其他 handler 的既有并发结果。GRV 不为取消、旧 owner、ACTION_NOT_EXECUTED 报成功或追加 activity，重复失败提示只由一层负责。

### 3.2 媒体组 play 的来源和迟到边界

1. 在组右键打开/实际 play 接受时捕获原组对象、id/pageId/version、唯一 main 成员的 id/规范 type/resourceId、当前 batch scope，以及本次局部代次。菜单 play 消费自己的快照，不能在点击后重新读取已切到 B 的 selectedGroup。直接详情 play 捕获当时当前组。原对象被替换，即使同 id/version 也不采纳旧请求。
2. 局部 `isCurrent` 同时核 disposed、代次、scope、原组引用/id/version/pageId、main 身份和角色仍相同；读取、设置加载、路径守卫/缺盘 retry/rebind 的每个 await 后、可见 commit 前及新保存入队前都核验。取消/缺盘/读取失败、换组/换主/换页/卸载后零新 reader、统计、activity、当前 UI 写入。已被接受且进入存储的 A 写入仍归 A，ACK 不能提交到 B。
3. 同页 root/cache 中存在合法当前实例时复用原引用及已有 root/cache owner。否则只对捕获 main ref 调 `readMediaResourceRows`，传实际 group/source page 优先值、sqliteGetPageData、categoriesForResource 和上述 isCurrent，再用 hydrateMediaResource；使用它返回的 **row + pageId**。不再只猜 resolveMediaPageId，不把 groupReferencedResources 的展示缓存当写权，不灌入 items/页面索引。
4. handleGroupPlay 不再自造简化 context，回到同一 handleResourceAction。只给 GRV 私有调用增加捕获来源参数；公开 handlerName options 结构不扩。完整 context 的更新/统计/activity 按捕获的 canonical type+id+sourcePageId，不能 items.find(id) 或将当前 host page 记为 foreign novel 的来源。游戏/视频继续走既有完整 context/handler/可用性链，不能在本批改 B1 引擎执行分支。
5. ActionHandlerContext 仅增加可选当前性谓词和上述窄 commit 回调；executeActionHandler 在 guarded callback 真正执行前核谓词，小说 handler 在 settings await 后再次核。不能只在 handleGroupPlay 最开始检查一次，也不能让旧缺盘 callback 在新页面调用全套 setter。

### 3.3 进度保存 owner 必须同时闭合

每次 reader 可见提交捕获独立 session key、novel 原引用、完整规范身份、源 page、入口 scope、resolvedPath 和保存 owner。TXT 沿现有 resourceRef/session/reading-state owner，不把 readProgress/currentPage/currentChapter/readTime/totalWords/totalChars/encoding/fingerprint/anchor 写回普通候选。

PDF/EPUB 使用现有 `createScopedResourceSaver` 的单资源候选/队列；foreign session 在 GRV 内建小 owner，按 sourcePageId+canonical type+id+session 区分并 initSnapshots，只允许 visitedSessions、PDF currentPage、EPUB epubLocation 的阅读元数据候选。复用同页现有 root/cache 保存 owner 时也必须完整身份与原引用匹配。候选成功才提交该会话模型字段；false/reject 保留可重试候选，不将无写入的 early return 当成功。保存前用实际源 page 读回核同一完整身份、路径和成员仍存在，以最新源行合入允许的阅读字段，保源行其余元数据；不拼当前 items 整页 payload、不改源页成员关系，不使用 group host page 的 sqliteSavePageResources。

PDF page-changed 绑定该 session 的回调并给 reader session key，不能收到事件时再从“当前小说/id”猜目标；有效正整数页码进入上述 owner 并真正持久化。EPUB 继续复用 EbookReader 的 saveLocation/flushLocation：GRV callback 必须 await 实际保存，失效/失败明确 reject，不能 fulfilled-return 令 EbookReader.savedCfi 误前进；旧 session 的关闭失败不提示或关闭 B。

必须把进度在途/失败与退出等待接通，不能仅注册显示：复用 `createPendingWriteExitOwner` 在 GRV 为本 session 的 PDF/EPUB 元数据队列提供 prepare/abort/重试，并加入现有 getPageExitOwners；关闭前 flush 同一 owner，失败保 reader/错误与候选。若借共用 resourceViewSaveTail 排队，允许原局部 enqueue 函数选择此 reader owner 的 track；不要把 foreign 失败只交现 pageWrites 的 retry 回调——当前该回调仅 persist 当前页，重存当前页不能证明源进度补写。TextReader 既有退出接口不改；EPUB 的 save callback 同步注册在途，延迟到 microtask 后才登记不合格。

源表为全局 canonical type+id 记录，page 是核来源/成员资格和 activity 的上下文；sqliteSaveResource 不修改 page 索引。这已足以在既有单记录保存语义下完成本批，不需要给 SaveManager 增加“保存别页整页”或新 IPC。**跨窗口并发编辑/删除的原子字段级 CAS 不是现有 scoped saver 的能力**；本批不得声称解决该既有全记录写入限制。若实现发现只有放弃源行复核、覆盖陈旧整记录或复活已删除源行才能通过其反例，须保留失败交 main 另审精确 update-existing/patch 接口；不能默默扩大到 Electron DB/preload/types。本合同不准假造该能力。

## 4. 精确最小白名单与必需触点

只有 main 待组合 R2 门禁/cleanup结束、审阅后另行 ACTIVATE，Luna 才可增量写 APP 与 N 同叶：

| 生产叶（3） | 精确范围 |
| --- | --- |
| `src/components/GenericResourceView.vue` | Novel V2 实例过滤及两处 override；原 context 的窄 commit/current guard；group play 快照/共享读取水合/完整调用；源页阅读统计/activity；局部 PDF/EPUB progress owner/关闭和退出等待。保菜单首批、低高度、焦点、game editor 等既有 dirty |
| `src/utils/ResourceActionHandlers.ts` | Novel 共享内部打开、显式 EPUB handler/注册/必要回调失败；context 两个窄接口及小说 callback-not-executed 失败。B1 常量、launchExecutable/工具分发所有 hunks 冻结 |
| `src/configs/resources/novel.ts` | 仅显式 EPUB V2 文案；模型字段、默认 actionConfig 与序列化语义保持 |

测试只新增 APP/N 两叶：`src/tests/resource-reader-action-contract.spec.ts`、`src/tests/media-group-novel-action-owner.spec.ts`。不写工具、types、reader 组件、普通 CRUD、scoped saver、hydration、reading-state 服务/仓库或菜单框架。`useResourceLibraryActions.ts` 已支持 handlerName override，无必须新增生产叶。原 R outline 必须额外触及的是 **GRV 同叶已有 PDF 页码、EPUB saveLocation、getPageExitOwners/queue 这些 hunk**，只改两处分发会留下进度假成功；不需要追加公共 helper 叶。若新接口影响旧真实 fixture，先报具体失败/精确测试 hunk，由 main 才能增补，不能重写旧断言来接受未归属资源。

## 5. 两个新测试叶与首批验收终点

`resource-reader-action-contract.spec.ts`：挂真实 GRV/BaseView/MediaCard/FunContextMenu，通过 contextmenu→真实叶子点击；current 源资源由真实 Novel.fromJSON/页面加载产生。EPUB external 默认仍 V2、普通 read 仍 external；TXT/PDF/unknown 没有 V2；直接/详情 read-v2 非 EPUB 也不得偷走其他 reader。观测真实回调可见提交、返回 result、native/统计/activity/平台 API 次数，不能 mock handleResourceAction 或 executeActionHandler 取绿。另调用真实小说 handler 的缺 context 反例，以及用真实 executeActionHandler+guard+Coordinator/dialog registry 的 SHARED 反例：首普通 read、次 V2、真实 resolveFound，仅首 callback 执行，次结果必须非成功且无 read activity。取消、缺盘、解析失败、settings deferred 后 A→同 id/type B、scope/unmount 都保旧首证且零误开。

`media-group-novel-action-owner.spec.ts`：挂真实 GRV/ResourceLibraryGroupSection/MediaGroupCard，真实组菜单 play；api stub 仅在平台边界，返回系统页及仅自定义分类的真实 raw row，真实 readMediaResourceRows/hydrate/context/handler 不 stub。覆盖 TXT/PDF/EPUB main（各一）以及 game/video 正常委托控制，不启动实际程序；当前 root items 含同 id 的其他 type，foreign novel 不在 host items。必须看到目标 reader 的实际可见 commit 和原 callback 参数，断言源 type/id/page activity、host items/页索引不变、零 host 整页保存。

进度反例必须逐项证明：TXT 真实 TextReader/useTextReading 至 updateNovelReadingState 与其 exit owner（可注入合成服务但不替换 GRV callback）；PDF 真实 page-changed/EPUB saveLocation 调用至 sqliteSaveResource 的 source candidate，重挂读取已保存页码/CFI；写失败/false 不改已确认字段、不报保存成功且关闭/退出不通过，重试同源成功；group/version/main 改变、原组替换、换页/卸载、相同 id 异类、晚到旧 PDF/CFI 与 pending ACK 不写 B。至少一个源数据库使用 :memory: 或明确 owned 合成 DB，核该 type/id JSON 与页关系，不能只断言回调被调用或 vm.show*=true。真实 EPUB/PDF 解码/文件和 Electron GUI 留给 Terra 的实际入口验证，受控 stub 可见提交不能冒称真实文档加载成功。

Luna 只写代码和两新 spec、任务私件/回执，零 gates/GUI/下载。停写后由 main 源审/核精确 N 同步，再由 Terra 串行：新两完整 spec，相关 `mobi-unsupported`、`search-resource-action-deep-link`、`media-group-grv-integration`、hydration/cross-page-member-reader、reading-progress-saver、GRV TextReader exit owner 与 EPUB/PDF 既有相关 suites（先核既有本轮证据，未变不机械重复），一次全局 types 和必要 APP renderer Build。沿现有 Node 入口，不 npm pretest/native rebuild。

最后 Terra 用 owned 合成根经真实右键 EPUB V2、组 main TXT/PDF/EPUB 打开→改进度→关闭→重开验证，含默认 external 下显式 V2，记录取消/失败及 source page/identity；GUI/重门禁独占。有限 R 关闭需要公开动作、真实 callback、进度源记录和恢复都成立。任何未覆盖列 NOT VERIFIED；不扩大为全应用菜单、全部阅读器/完整项目交付。

本任务实际执行仅只读检查及这两份私件/唯一 receipt 写入；零 source/test/tool 写入，零 tests/types/Build/GUI/helper/download/派生运行。完成后 stopWrites。
