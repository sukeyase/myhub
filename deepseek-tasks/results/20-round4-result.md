# 第 20 阶段 Round 4 实施报告：阅读器 UI、编码选择、书系元数据、卷排序与扩展名统一

> **日期**: 2026-08-09（v6：Codex v5 复验 1 个 P1 生命周期阻断问题修复版）
> **范围**: R4（useTextReading + TextEncodingPicker + TextReader 分块改造 + GenericResourceView 接线 + 扩展名契约统一 + 书系元数据白名单 + 卷号自然排序 + 四语言文案 + §15 #14-20 七个测试文件）
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin.pushurl DISABLED；push.default nothing
> **性质**: 未 commit/push；未触碰真实 SaveData；未实施 Round 5（Windows Electron 手工验收与打包）

---

## 〇、Codex 复验 5 个阻断问题修复记录（v2）

| # | 问题 | 根因 | 修复 | 回归测试 |
|---|---|---|---|---|
| 1 | saveNow 不可 await；flush 不等待在途/追加保存 | saveNow 是 `void flushResource`（fire-and-forget）；flushResource 只处理一次 pending 即返回；`chains` Map 条目永不删除导致 flushAll 的「chains 空」退出检查死循环（worker 崩溃）；chain 内 seq 过期丢弃使并发 saveNow 只保存最后一次 | saveNow 改 async 且内部 `await flushResource`；flushResource 循环直到无 pending 且无在途 chain（等待在途保存与期间追加的新调度）；awaitChain settle 后删除 chains 条目（修复死循环）；移除 fn 内 seq 过期丢弃——chain 串行天然保证顺序，每个 saveNow 的调度都必须完成 | reading-concurrency：`saveNow 在在途保存完成前不返回；期间追加的新保存也被等待并保存`、`flushAll 等待在途保存与 flush 期间追加的新保存` |
| 2 | explicit-encoding-change 用旧 sessionId 提交 | `saverSaveNow` 固定取 `sessionId.value`（旧 session），但 token.ownerSessionId = 签发 token 的新 session，旧 sessionId 提交会被主进程 claimToken 拒绝 | saverSaveNow 增加 sessionIdOverride 参数；changeEncoding 用新 session 的 sessionId 提交；保存成功前保留旧 session，失败只关闭新 session | reading-concurrency：`提交使用签发 token 的新 sessionId；成功后旧 session 才关闭`、`explicit-encoding-change 失败：只关闭新 session，保留旧 session` |
| 3 | 连续上一页历史错乱（A→B→C→B→A 时 pageIndex/进度/保存值错误） | pageStarts 每次显示页都 push，回退后数组继续增长，`pageStarts[len-2]` 取到错误页 | 引入 currentPageIdx 位置模型：前进/跳转截断当前位置之后的历史再 push；上一页复用历史 entry（不新增），currentPageIdx 回退，pageIndex=idx+1、进度/保存值按回退后的页计算 | reading-concurrency：`A→B→C→B→A：pageIndex / 进度 / 保存值序列正确`、`回退后前进覆盖旧分支` |
| 4 | TextReader resourceRef watcher 复用切换不触发/多次触发 | 旧实现回调内用 `props.resourceRef` 与 next 比较（回调时已是新值恒不等）；deep watch 对每次新对象引用都触发 | 以 `type:id` 键去重（lastResourceKey）：资源身份真正变化才恰好调用一次 switchResource | text-reader-component：`setProps n1→n2 恰好一次 switchResource；重复 setProps 同资源不重复` |
| 5 | close 保存失败后被 error.value=null 清除 | close() 末尾无条件 `error.value = null` | 移除 close 末尾的 error 清除；flush 失败（SAVE_FAILED 等）保留给调用方；另修复 recoverFromFileChange 未捕获 recreateSession 抛错导致的 unhandled rejection | text-reader-component：`卸载时保存失败：error 保留（close 后不被 error.value=null 清除）` |

**测试纪律（v2）**：并发正确性全部用 deferred Promise 显式 resolve 驱动（如 slow.resolve 控制晚到结果），异步完成用 `vi.waitFor` 轮询——不再使用固定 sleep 断言并发；未放宽任何 mock 或断言。

## 〇.5、Codex v2 复验 3 个阻断问题修复记录（v3）

| # | 问题 | 根因 | 修复 | 回归测试 |
|---|---|---|---|---|
| 1 | pos 语义混用：previousPage 后 pos 是页起点，nextPage/applyChunkResult 把 pos 当页末尾 → A→B→C→B→C 后正文正确但进度 20% 而非 30%，历史 charOffset 错误 | applyChunkResult 记录 `pageStarts.charOffset = pos`（起点）后 `pos += 页长`（末尾），但 previousPage 用 `pos = 历史起点`（起点）且进度用 `currentEndOffset() = pos + 页长`——同一变量在起点/末尾间切换，回退后前进时 push 记录了错误起点 | **统一 pos 语义（写死）**：pos 始终 = 当前页末尾（下一页起点）。applyChunkResult 进入时 pos 是本页起点（调用方设置），push 记录起点后 `pos += 页长` 转末尾，进度直接用 pos；previousPage 用「历史起点 + 本页长」恢复末尾。删除 currentEndOffset。A→B→C→B→C 时 push 正确记录 C 的起点 200 | reading-concurrency：`A→B→C→B→C：pageIndex=3、progress=30%、保存 patch 正确；再 prev 回 B 进度 20%`（断言 pageIndex/progress/保存 patch currentPage=3·readProgress=30，再 prev 20%，多次 back/forward 后仍 30%） |
| 2 | 资源切换并发交错：TextReader watcher 对每次变化 `void switchResource`，多个 close/open 并发，快速 n1→n2→n3 可能展示错误资源；mounted 初始 open(n1) 未完成时切 n2 会被覆盖 | switchResource = close() + open() 无串行保护；open 无身份检查，晚到结果可落状态 | ① open/close/switchResource 全部走**资源级串行队列**（chainResource：promise 链串行执行，快速 n1→n2→n3 不交错，最终只展示 n3）② 每个 open 携带 **resourceOp 代数**，getNovelReadingState/createTextSession/ensureIndex/readAt 每个 await 后检查 `isSuperseded(op)`，失效立即终止且**晚到的 session 立即关闭**、结果不落状态 ③ 相同资源身份由 TextReader watcher 的 type:id 键去重（不重复切换） | reading-concurrency：`快速 n1→n2→n3：最终只展示 n3；被取代的 session 全部关闭`（deferred 控制）、`初始 open(n1) 未完成时切 n2：n1 晚到结果不得覆盖 n2`（deferred 控制 n1 session 晚到）、`相同资源身份更新不重复切换` |
| 3 | 保存失败被资源切换掩盖：close 保留 SAVE_FAILED 但 switchResource 随后无条件 open，新 open 清除错误 | close 无结构化返回；switchResource 不检查 close 结果 | ① close 返回 `{ ok, code? }`：flush 失败 → `{ ok:false, code:'SAVE_FAILED' }` 且 error 保留 ② **中止切换策略（写死）**：switchResource 先 closeInternal，`!ok` 时中止——不更新 resourceRef、不打开新资源，错误保留可见；成功才 openInternal ③ TextReader watcher `.catch(() => {})` 兜底，永不产生 unhandled rejection | text-reader-component：`旧资源 flush SAVE_FAILED → 切换中止：不打开新资源、不清除错误、无 unhandled`（断言 createTextSession 数量不变、error.code=SAVE_FAILED、sessionId=null=旧 session 已关闭且未创建新 session） |

**v3 测试纪律**：新增并发/晚到断言全部用 deferred Promise 显式 resolve 驱动 + `vi.waitFor` 轮询（open 经串行队列在微任务链启动，用 waitFor 等待挂起点），无固定 sleep；未放宽任何 mock 或断言。

## 〇.6、Codex v3 复验 3 个阻断问题修复记录（v4）

| # | 问题 | 根因 | 修复 | 回归测试 |
|---|---|---|---|---|
| 1 | latest-wins 不真正生效：resourceOp 在 openInternal 出队时才递增，正在 await 的旧 open 无法被新请求立即失效；已排队未开始的过期任务仍会执行 | requestId 生成时机错误（任务出队时而非 public 调用时） | **requestId 在 public open()/switchResource() 调用时同步提交**（`++resourceRequestSeq`）；队列任务捕获自己的 requestId；出队时 `isSuperseded(requestId)` 检查——过期任务直接跳过（**不 createTextSession**）；openInternal 每个 await 后检查（晚到 session 立即关闭，sessionId/encoding/index/pageText 从未写入）；ensureIndex/readAt 增加 reqId 参数——await 后**先检查过期再写 totalChars/pageText** | reading-concurrency：`快速 n1→n2→n3：最终只展示 n3（createTextSession 只收到 n3）`、`初始 open(n1) 未完成时切 n2：sessionId/pageText 从未落入 n1，晚到 session 立即关闭` |
| 2 | 切换失败后无法用相同目标重试：watcher 在 switchResource 成功前就设置 lastResourceKey，SAVE_FAILED 后再次 setProps n2 被去重跳过 | 成功身份与挂起身份未分离 | TextReader watcher 拆分 **lastSuccessfulResourceKey**（仅 switchResource 返回 ok:true 更新）与 **pendingResourceKey**（切换中防重复）；失败/异常时清除 pending、保留最后成功身份 → 同一目标可重试；**switchSeq 序号**防止多个异步回调的旧结果提交新 key；catch 恢复 pending 状态（不单纯吞错） | text-reader-component：`n1→n2 首次 SAVE_FAILED；随后再次请求 n2 真实执行第二次切换`（断言第二次 createTextSession 真实发生、错误在真正成功后清除） |
| 3 | stale lastResult 污染：closeInternal 每次读 saver.lastResult（全局最后一次结果），一次历史失败会误判后续无保存任务的 close | close 依据历史结果而非本次 flush 结果 | ① flushResource/flushAll **返回本次 flush 的结构化结果 `{ ok, code? }`**（每次调用独立 outcome，不复用 lastResult）② closeInternal 只用 flushAll 返回值判断；失败时 `discardFailed` **显式放弃**失败 pending（资源关闭后进度无法再保存；错误保留在 error 状态，新调度合并清除 failed 标记后可重试）③ chain fn 失败标记**仅当 pending 仍是 map 当前项时设置**——被新调度替换的旧 pending 不标记（替换者重试，最终结果由最后保留者决定；P1 失败 + P2 成功 = 重试成功） | reading-concurrency：`第一次 flush SAVE_FAILED → 失败 pending 保留；无 pending 的新 flush 不被历史失败误判；新调度重试成功`、`close 只依据本次 flush 结果：第二次 close（无 pending）不被第一次失败误判` |

**v4 失败 pending 处理策略（写死）**：保存失败 → pending 保留并标记 failed（不删除、不无限重试）→ close 报告失败并**显式放弃**（discardFailed 删除，错误保留在 error 状态）→ 无 pending 的新 close/switch 不受历史失败影响 → 用户重试（再次切换或新调度）合并清除 failed 标记，**真正成功时错误才被清除**。

**v4 测试纪律**：并发/晚到断言全部用 deferred Promise 显式 resolve + `vi.waitFor` 轮询；无固定 sleep；未放宽 mock 或断言。

## 〇.7、Codex v4 复验 1 个生命周期阻断问题修复记录（v5）

| # | 问题 | 根因 | 修复 | 回归测试 |
|---|---|---|---|---|
| 1 | public close() 只排入 resourceChain，未在调用时同步递增 resourceRequestSeq——open/createTextSession/buildTextIndex/readTextChunk 正在等待时 close/unmount 无法立即使其失效；旧 session/pageText 可能在卸载后落状态；close 可能长期排队 | close 未参与 latest-wins 失效协议 | ① **close() 调用时同步 `++resourceRequestSeq`**：正在 await 的 open/switchResource 立即在下一个检查点发现 superseded；已排队未开始的过期任务直接跳过；close 是终止性操作不因后续请求失效，后续 open 排队在其后正常执行 ② 新增 **abandonSession** helper：superseded/失败路径统一关闭已建 session、清空 sessionId/cursorId/操作引用/pageText（createTextSession 后的检查点改为走它；ensureIndex/readAt 后的检查点补充关闭 session）③ closeInternal 取消在途**读与索引**操作（用当前 sessionId，不误伤其他 session）④ close Promise 正常完成（内部全 catch），`void reading.close()` 无 unhandled rejection | reading-concurrency `close 同步失效在途 open/switch（问题 v5）`：`createTextSession 挂起 → close → resolve：n1 session 关闭、sessionId/pageText 从未落入、close 完成`、`buildTextIndex 挂起 → close → resolve：totalChars/index 未落入且 session 关闭`、`readTextChunk 挂起 → close → resolve：pageText/progress 未变化且 session 关闭`、`switch(n2) 已排队未开始 → close：n2 未调用 createTextSession`、`close 后再 open(n3)：最终仅 n3 可见`（全部 deferred 驱动，无固定 sleep） |

**v5 测试纪律**：5 个新测试全部用 deferred Promise 显式 resolve + `vi.waitFor` 轮询挂起点；无固定 sleep；未放宽 mock 或断言。

## 〇.8、Codex v5 复验 1 个 P1 生命周期阻断问题修复记录（v6）

| # | 问题 | 根因 | 修复 | 回归测试 |
|---|---|---|---|---|
| 1 | close() 虽同步递增 resourceRequestSeq，但 cancelTextOperation 位于排队的 closeInternal() 中——队首 openInternal 正在 await buildTextIndex/readTextChunk 时 closeInternal 无法执行，取消无法发出；旧 IPC 不返回则 close 永久阻塞 | 取消动作被推迟到队列出队 | 新增 **cancelCurrentOperations()**：在 public open()/close()/switchResource() **进入 resourceChain 之前立即**执行——① 同步快照当前 sessionId + readOperationId/indexOperationId；② 用快照参数立即调用 cancelTextOperation（异步取消不误伤后来创建的新 session/new operation）；③ 快照后同步清理引用（readOperationId/indexOperationId 置 null），旧取消回调（fire-and-forget 不处理响应）不会清除新引用；④ createTextSession 无 operationId 不伪造取消——由 resourceRequestSeq 令其失效，create 返回后 abandonSession 关闭晚到 session；⑤ closeInternal 保留 flush/cursor/session 关闭/状态清理与幂等取消兜底（不承担首次取消） | reading-concurrency `提交请求时立即取消在途操作（问题 v6）`：`buildTextIndex 挂起时 close：cancelTextOperation 立即用旧 sessionId+indexOperationId 取消，close 完成（不手动 resolve deferred）`、`readTextChunk 挂起时 close：cancelTextOperation 立即用旧 sessionId+readOperationId 取消，pageText/progress 未变化，close 完成`、`switchResource 取代正在读取的旧资源：立即取消旧 operation（旧 sessionId + 旧 readOperationId），新 session/new operation 不被误伤`（全部 deferred 驱动，fake cancelTextOperation 模拟真实服务取消 reject 挂起请求，close 由取消结果出队完成——测试不手动 resolve 原 deferred） |

**v6 测试纪律**：3 个新测试全部用 deferred Promise + fake cancelTextOperation 模拟真实服务取消（reject 挂起的 index/read deferred）驱动 close 出队，测试**不手动 resolve 原 deferred**；无固定 sleep；未放宽 mock 或断言。

## 一、实际新增文件（12 个）

| 文件 | 说明 |
|---|---|
| `src/composables/useTextReading.ts` | 阅读器核心状态管理（session/cursor/generation/operation/分块/搜索/恢复） |
| `src/components/TextEncodingPicker.vue` | 编码选择组件（当前编码/检测/置信度/候选/预览/手动覆盖/结构化错误） |
| `src/utils/novelVolumeSort.ts` | 卷号自然排序独立工具（阿拉伯+中文数字解析、番外分组、createdAt/id 兜底） |
| `src/utils/folderMetadataForm.ts` | 书系文件夹 metadata 往返工具（safePick fail-closed） |
| `src/locales/zh-CN/reading.json` | 阅读器四语言文案（简体） |
| `src/locales/zh-TW/reading.json` | 阅读器四语言文案（繁体） |
| `src/locales/en/reading.json` | 阅读器四语言文案（英文） |
| `src/locales/ja/reading.json` | 阅读器四语言文案（日文） |
| `src/tests/reading-concurrency.spec.ts` | §15 #14 |
| `src/tests/text-reader-component.spec.ts` | §15 #15 |
| `src/tests/text-reader-newline.spec.ts` | §15 #16 |
| `src/tests/novel-volume-sort.spec.ts` | §15 #17 |
| `src/tests/mobi-unsupported.spec.ts` | §15 #18 |
| `src/tests/extension-contract.spec.ts` | §15 #19 |
| `src/tests/folder-metadata-whitelist.spec.ts` | §15 #20 |

## 二、实际修改文件（12 个）

| 文件 | 改动 |
|---|---|
| `src/constants/novelExtensions.ts` | 扩展为统一契约单一来源（NOVEL_IMPORT/PDF/EPUB/TEXT_READER/BLOCKED + normalizeExtension + classifyNovelFile/isTextReaderExtension/isBlockedTextFormat） |
| `src/configs/resources/novel.ts` | acceptedExtensions 与文件选择器 filter 引用 NOVEL_IMPORT_EXTENSIONS；detailPanelConfig.objectiveInfo 新增 7 个书籍元数据字段（publisher/series/translator/publishDate/isbn/language/volume，空值自动隐藏） |
| `src/utils/ResourceActionHandlers.ts` | openNovelReaderHandler 统一扩展名分派（epub→EbookReader；pdf/text→内部阅读器；external/unknown→外部程序打开，不再默认 TXT） |
| `src/components/GenericResourceView.vue` | getFileType/getNovelFileType 改走 classifyNovelFile（未知不再当 TXT）；TextReader 改传 resource-ref（不接收 resolvedPath）；移除旧 handleTextPageChanged/handleTextProgressChanged（进度改由 reading-state 仓库权威保存）；新增 novelReaderResourceRef |
| `src/components/TextReader.vue` | 整文件读取主路径删除，改用 useTextReading 分块渲染；混合换行 CRLF/LF/CR 单次换行 + 跨页 CRLF 合并；搜索/进度跳转/编码菜单/从头阅读/FILE_CHANGED 三选恢复；卸载 flush/cancel/close |
| `src/composables/useReadingProgressSaver.ts` | saveNow 可 await；flushResource/flushAll 循环等待在途与追加保存；chains settle 后清理（死循环修复）；移除 seq 过期丢弃 | 
| `src/components/ResourceFolderEditDialog.vue` | loadFolderData/formDataToMetadata 改走共享工具 folderDataToFormData/folderFormToMetadata（safePick） |
| `src/types/ResourceFolder.ts` | FOLDER_METADATA_WHITELIST +5（translator/publishDate/isbn/language/volume，无 seriesInfo） |
| `electron/database/resource-folder-repository.js` | FOLDER_METADATA_WHITELIST +5（与前端一致） |
| `electron/utils/constants.js` | 新增 NOVEL_IMPORT_FORMATS/PDF_FORMATS/EPUB_FORMATS/TEXT_SESSION_FORMATS/TEXT_BLOCKED_FORMATS（SUPPORTED_TEXT_FORMATS 重定义为导入清单） |
| `electron/services/text-session-registry.js` | TEXT_EXTENSIONS 改从 electron/utils/constants.js 单一来源派生 |
| `electron/services/text-chunk-reader.js` | SESSION_STALE 错误附加 recoveryToken（v7 §14：read/search 响应携带 recoveryToken） |
| `electron/ipc/text-handlers.js` | sanitizeError 透传 recoveryToken（仅限合法 token 字符串，仍脱敏路径/栈） |
| `src/locales/{zh-CN,zh-TW,en,ja}/index.ts` | 注册 reading 命名空间 |

## 三、每个新增测试文件的真实测试数

| 文件 | 实际执行 | 结果 |
|---|---|---|
| reading-concurrency.spec.ts | **29** | 全部通过 |
| text-reader-component.spec.ts | **17** | 全部通过 |
| text-reader-newline.spec.ts | **9** | 全部通过 |
| novel-volume-sort.spec.ts | **29** | 全部通过 |
| mobi-unsupported.spec.ts | **10** | 全部通过 |
| extension-contract.spec.ts | **34** | 全部通过 |
| folder-metadata-whitelist.spec.ts | **16** | 全部通过 |
| **合计** | **144** | **144/144** |

## 四、TextReader 如何避免整文件读取

- 旧的 `window.electronAPI.readTextFile` 整读路径已删除；组件只持有当前分块 `pageText`（≤ maxChars，默认 1000 code points）。
- 全部读取经 9 个 IPC 通道：`createTextSession`（主进程独立解析路径 + 白名单 + 自动检测）→ `buildTextIndex`（行锚点，进度跳转依赖）→ `readTextChunk`（cursor/anchor/charOffset 定位，服务端分块解码）。
- 渲染进程不做任何解码；`displayLines` 只对当前分块做换行拆分。
- 内存保护由主进程 9MiB 队列预算 + 窗口解码保证（R2），渲染进程内存恒定 O(页)。

## 五、useTextReading 的 session/cursor/generation/operation 生命周期

- **session**：`open()` 先 `getNovelReadingState` 取持久状态 → `createTextSession`（持久 encoding 非 auto 时显式传入，否则自动检测）→ 检测结果与持久 encoding 不一致且已有状态时先走 explicit-encoding-change 落库 → 建索引 → 按原百分比 charOffset 定位首读 → 无状态时 bootstrap 保存。`close()`/`switchResource()`/编码切换/文件恢复均清理旧 session 并（如需）重建。
- **cursor**：首读/跳转/上一页由服务端按 anchorId/charOffset 创建新 cursor（响应携带 cursorId）；nextPage 复用同一 cursorId（per-cursor 串行）。
- **翻页历史**：pageStarts 存每页起点 {anchorId, charOffset} + currentPageIdx 位置索引；前进/跳转截断当前位置之后的历史（A→B→C→B 后前进覆盖旧 C 分支）；上一页复用历史 entry 不新增，支持连续回退 A→B→C→B→A。
- **pos 语义（v3 写死）**：pos 始终 = 当前页末尾 charOffset；applyChunkResult 进入时 pos 是本页起点（push 记录真实起点）随后转末尾；previousPage 用「历史起点 + 本页长」恢复末尾——A→B→C→B→C 后进度恢复 30% 且历史起点不污染。
- **资源级串行队列（v6）**：open/close/switchResource 经 chainResource 串行执行；**requestId 在 public open()/switchResource()/close() 调用时同步提交**（latest-wins）——close/unmount 立即使正在 await 的 open 失效；**提交请求时立即 cancelCurrentOperations()**（同步快照 sessionId + read/indexOperationId，用快照参数立即 cancelTextOperation——不依赖队列出队，close 不被旧 IPC 永久阻塞；快照后清理引用，旧取消不误伤新操作）；队列任务出队检查过期（跳过不 createTextSession）；openInternal/ensureIndex/readAt 每个 await 后检查（写 totalChars/pageText 前发现过期），superseded/失败路径统一 abandonSession（关闭已建 session、清空状态）；closeInternal 保留 flush/cursor/session 关闭/状态清理与幂等取消兜底；switchResource 先 closeInternal，flush 失败中止切换（保留错误、不打开新资源）；close 只依据本次 flushAll 的结构化结果（不复用历史 lastResult），失败 pending 显式放弃（discardFailed），新调度合并清除 failed 后可重试。
- **TextReader 切换去重（v4）**：lastSuccessfulResourceKey 仅成功时更新；pendingResourceKey 防挂起重复；失败清除 pending 保留成功身份（同一目标可重试）；switchSeq 防旧回调提交新 key。
- **generation**：`generation` ref 在 session 重建、编码切换、恢复、close 时递增；每次读取捕获开始时的 generation，响应返回时 `generation.value` 不一致即丢弃（晚到结果隔离）。
- **operation**：每次读取独立 `operationId`（`rd-{resourceId}-{seq}`）；`readOperationId` 记录当前读 op，`indexOperationId` 独立记录索引 op（读取消不误杀索引）；响应返回时 `readOperationId.value !== opId` 即丢弃（operation 身份隔离）。

## 六、快速翻页与晚到结果隔离

- `beginNavigation()`：新翻页请求先 `cancelReadOperation()`（取消旧 op + 清引用）再发起新读；旧 op 晚到结果经「op 身份 + generation」双校验丢弃，不覆盖新页面。
- 同 cursor 并发读由主进程 lockChain 串行（真实 Promise 链）；不同 cursor 并行（reading-concurrency.spec 以真实 registry 验证不重不漏与并行）。
- `close()` 后晚到 promise 不再写任何状态（退订）。

## 七、编码切换完整流程

1. TextEncodingPicker 手动选择 → TextReader `handleEncodingChange(enc)` → `useTextReading.changeEncoding(enc)`。
2. 取消在途读 op → `createTextSession({ encoding: enc })` 新建 session；主进程签发 encodingChangeToken（持久 encoding ≠ 新 session encoding 时）。
3. `useReadingProgressSaver.saveNow({ mode: 'explicit-encoding-change', encodingChangeToken, patch: { readProgress: 当前百分比 } })` 落库（token 经 issued→reserved→consumed 三态消费）。
4. 失败（ENCODING_CHANGED / ENCODING_CHANGE_TOKEN_INVALID / FILE_CHANGED / READING_STATE_CONFLICT / DECODE_FAILED）→ 放弃新 session、保留旧编码，结构化错误展示（仅 i18n 文案，不泄露路径/栈）。
5. 成功 → 关闭旧 session（含旧 cursor/anchor/token）→ 切到新 session → 重建索引 → 按原百分比 charOffset 重新定位。

## 八、文件变化恢复完整流程

1. read/search 返回 `SESSION_STALE`（现附 recoveryToken，v7 §14 契约）→ `fileChanged` 置位，弹出三选恢复对话框。
2. **从头开始**：`file-change-recovery` + `recoveryAction='reset'` + recoveryToken → 服务端归零进度并采用新 fingerprint。
3. **保持百分比**：`file-change-recovery` + `recoveryAction='keep-percentage'` + recoveryToken → 服务端保留百分比并采用新 fingerprint。
4. **取消**：关闭阅读器（emit close → GenericResourceView 关闭 → TextReader 卸载清理）。
5. 恢复成功后旧 session 已被 repo 关闭 → `recreateSession`（新 fingerprint）→ 按 reset(0) / keep-percentage(原百分比) 重新定位。
6. 文件再次变化 → 响应携带新 token（旧 token 失效），对话框可重试。

## 九、扩展名清单如何保持一致

- 渲染进程单一来源 `src/constants/novelExtensions.ts`（NOVEL_IMPORT / PDF / EPUB / TEXT_READER / TEXT_READER_BLOCKED，全部小写含点号）。
- 主进程单一来源 `electron/utils/constants.js`（TEXT_SESSION_FORMATS 等）；`text-session-registry.js` 的 `TEXT_EXTENSIONS` 改从 constants 派生，主进程内部零漂移。
- 跨进程深度一致性由 `extension-contract.spec.ts` 逐项锁定（含大小写/点号/无重复/零交集断言）。
- `Novel.acceptedExtensions` 与文件选择器 filter 均引用 NOVEL_IMPORT_EXTENSIONS（同一数组派生）。
- `classifyNovelFile` 统一分派，GenericResourceView 与 ResourceActionHandlers 均引用，不在组件内复制清单。

## 十、PDF/EPUB/MOBI 等格式的实际分派

| 格式 | 分类 | 分派 |
|---|---|---|
| `.pdf` | pdf | PdfReader（原行为） |
| `.epub` | epub | EbookReader V2（原行为） |
| `.txt/.md/.json/…`（TEXT_READER_EXTENSIONS） | text | 新版分块 TextReader（仅传 resourceRef） |
| `.mobi/.azw/.azw3/.doc/.docx/.rtf` | external | 提示使用外部程序 + openExternal，**不创建文本 session**（mobi-unsupported.spec 断言 createTextSession 0 调用） |
| 其他未知扩展名 | unknown | 同样走外部程序，**不默认当 TXT** |

所有打开入口仍经 `executeGuardedResourceAction`（守卫解析 resolvedPath 只供 PDF/EPUB/外部程序使用，TextReader 不接收）。

## 十一、卷号排序规则和实际接入位置

- 规则（`src/utils/novelVolumeSort.ts`）：阿拉伯数字（1/2/10/Vol.2/第3卷）与中文数字（一/二/十/十一/二十/二十一）解析为数值；有效卷号按数值升序在最前；同数值用 `localeCompare(a, b, undefined, { numeric: true })` 兜底；番外（含"番外"字样）居中；空卷号最后；仍无法区分按 createdAt ASC → id ASC；稳定排序、不修改输入数组。
- **接入位置**：`useInlineFolderExpansion.loadExpandedChildren` —— 书系/文件夹资源展示链路（GenericResourceView 内联展开与文件夹树共用此 composable）；仅当子资源含非空 volume 字段时启用排序，非书系文件夹保持原顺序（行为不变）。

## 十二、文件夹 metadata 前后端白名单

- 前端 `src/types/ResourceFolder.ts` 与后端 `electron/database/resource-folder-repository.js` 的 `FOLDER_METADATA_WHITELIST` 同时新增 `translator / publishDate / isbn / language / volume` 五键；不含 seriesInfo。
- 往返链：`folderDataToFormData`（folderToFormData）→ ResourceMetadataForm（共享表单自动消费 Novel editType 字段）→ `folderFormToMetadata`（formDataToMetadata）→ Repository filterMetadata；两端白名单逐项深等（folder-metadata-whitelist.spec）。
- ResourceFolderEditDialog 两个方向均走 safePick：getter 调用 0 次、危险键/symbol/原型污染拒绝；顶层 name/description/tags 不被 metadata 覆盖。
- Repository 临时 SQLite 往返（createFolder → getFolderById → updateFolder → deserializeFolder）验证 5 新键完整保留、非白名单键不落库。

## 十三、四语言 key 一致性

- `reading.json` 在 zh-CN/zh-TW/en/ja 四份中 key 完全一致（22 个顶层键 + errorCodes 9 键 + encodingNames 6 键）；均已注册进各语言 index.ts 的 reading 命名空间。
- 组件一律经 `t('reading.…')` 取文案；编码名与错误码先尝试翻译，缺失时回退原始编码名/空串，页面不直接显示 i18n key。
- 错误提示只显示 i18n 文案（不泄露内部路径、SQL、堆栈、原始异常）。

## 十四、定向测试结果（Round 4）

| 命令 | 结果 |
|---|---|
| `npx vitest run`（7 个新文件） | **7 files / 120 tests 全部通过** |

## 十五、Round 1–4 测试结果

| 范围 | 文件数 | 结果 |
|---|---|---|
| R1（text-scan-units/text-encoding/text-encoding-detect） | 3 | 159/159 |
| R2（feed-boundary/chunk-reader/index/search/session） | 5 | 105/105 |
| R3（text-ipc/novel-model-fields/novel-fingerprint/reading-progress-saver/reading-state-ipc/preload-contract） | 6 | 166/166 |
| R4（7 个新文件） | 7 | 144/144 |
| R1–R4 合计（21 文件） | 21 | **574/574** |

## 十六、全量测试结果

| 命令 | 结果 |
|---|---|
| `npm run test:run`（含 pretest rebuild better-sqlite3） | **169 files / 3523 passed / 0 failed / 1 skipped**（R3 基线 162/3379，+7 文件 +144 用例；PERF-03/12 为 Phase 18 遗留耗时预算测试，全量偶发超预算、单独复跑 14/14 通过，与本轮零关联——同 R1/R2 报告记录） |

## 十七、Build 结果

`npm run build` → **退出码 0**（built in ~4.5s）。

## 十八、tsc 历史错误和新增错误对比

`npx tsc --noEmit --pretty false` → **35 个错误，与基线完全一致（0 新增 0 修复）**。错误分布全部为第 18/19 阶段遗留（NotificationService.silent、useImageFilter/useGamePlayTime/useResourceFilter/useNovel* 类型缺失等）；Round 4 新增/修改文件（含 7 个测试文件、useTextReading、novelExtensions、novelVolumeSort、folderMetadataForm、TextReader/TextEncodingPicker/GenericResourceView/ResourceFolderEditDialog、novel.ts、locales）零诊断。

## 十九、SaveData 前后指纹

```
SaveData/database.db
SHA-256:  7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA  （前后一致）
大小:     200704 bytes                                                （前后一致）
修改时间: 2026-07-27T09:25:41.1778380Z                                  （前后一致）
```

仅读取属性，未打开数据库、未执行 SQL、未访问 Backups/。测试全部使用 :memory:/临时目录（folder-metadata-whitelist 含 assertNotRealSaveData 断言）。

## 二十、主进程语法检查与安全检查

| 命令 | 结果 |
|---|---|
| `node --check`（text-encoding / text-session-registry / text-chunk-reader / text-handlers / reading-state-repository / resource-folder-repository / constants / main） | 8/8 通过 |
| `git diff --check` | 通过（仅既有 LF→CRLF 警告） |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） |
| `git config --get remote.origin.pushurl` | DISABLED |
| `git config --get push.default` | nothing |

## 二十一、未完成项与风险

1. **Round 5 未实施**：Windows Electron 手工验收（夹具文件各编码显示、大文件翻页流畅度、移动硬盘守卫回归等 §16.5 十项）与最终打包/发布，按任务要求留给下一轮。
2. **上一页锚点历史**：pageStarts 随翻页增长（每页一个 anchorId），长文连续回溯后服务端 anchorRegistry 累积（R2 已记录的既有风险，未新增）；跳转（进度/搜索/编码切换/恢复）会重置历史，跨跳转回溯不可用（设计未要求）。
3. **进度跳转依赖索引**：`FILE_TOO_LARGE` 降级时 buildTextIndex 不可用，jumpToPercent 返回 INDEX_UNAVAILABLE 提示（顺序翻页不受影响）。
4. **编码检测边界**：纯 CJK 无 NUL 的 UTF-16 病理样本可能低置信度（R1 已记录的既有边界）。
5. **未做**：不在消费路径 `[...text]` 反推字节、不新增依赖、不改 package.json、不加 migration、不清理 NovelManager 死代码（按设计报告 §16.3）。

未 commit、未 push、未创建 PR、未 reset/checkout/clean、未改 package.json、未装依赖。等待 Codex 正式验收。
