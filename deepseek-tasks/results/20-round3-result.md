# 第 20 阶段 Round 3 实施报告：IPC 通道、Novel 阅读字段、reading-state 五模式

> **日期**: 2026-08-05
> **范围**: R3（9 IPC 通道 + preload/类型契约 + Novel 15 字段 + safePick + reading-state repository + 五模式矩阵 + token 三态 + 进度保存器）
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin.pushurl DISABLED；push.default nothing
> **性质**: 新增 8 个主进程/渲染进程模块 + 5 个测试文件 + 修改 5 个已跟踪文件（preload×2/global.d.ts/main.js/novel.ts/ResourcesDataBase 关联/preload-contract.spec）；未 commit/push；未触碰真实 SaveData
> **版本**: v2（Codex 正式验收修复版，2026-08-05）

---

## 〇、Codex 正式验收 5 个阻断问题修复记录

| # | 问题 | 根因 | 修复 | 验证测试 |
|---|---|---|---|---|
| 1 | 生产数据库未接通（getNovelReadingState/update 返回 TEST_DB_NOT_CONFIGURED） | main.js 只注册 handler，未注入 repo dbFactory | main.js 在 `!VITEST && NODE_ENV!=='test'` 时用 `sqlite.getDatabasePath()` + better-sqlite3 注入生产工厂（经 registerTextIpcHandlers deps.dbFactory）；测试/VITEST 环境缺省仍 fail-closed | 未注入 → TEST_DB_NOT_CONFIGURED；临时工厂可读写；main 注册链注入；测试环境不回退真实路径 |
| 2 | expectedOldState 只比较 fingerprint/encoding，非完整 CAS | 无统一 8 字段比较函数；file-change-recovery 存在永假条件 `key in patch && ... && !(key in patch)` | 新增 `compareState8`（6 数值 + encoding + fingerprint，null==null 视为相等）；五模式全部完整 CAS：DB 8 字段 === expected，否则 READING_STATE_CONFLICT/currentState（encoding 不同 → ENCODING_CHANGED）；recovery/encoding-change 只允许模式声明字段变化；fingerprint size/mtimeMs 非法不静默转 0（返回 null） | DB=80 expected=10 explicit-reset 冲突；currentPage/readTime 任一变化冲突；recovery 旧快照不一致拒绝；encoding-change 非编码字段不一致拒绝；完整一致各模式成功；NaN size → null |
| 3 | 事务 COMMIT 与内存副作用顺序错误（consume/缓存/closeSession 在 COMMIT 前） | 副作用在 db.transaction 回调内执行 | 改手动 `BEGIN IMMEDIATE → 读/校验/reserve/计算/UPDATE → 返回 postCommit 描述 → COMMIT`；COMMIT 成功后才 consumeToken/idempotencyCache.set/closeSession；失败（含 `__setBeforeCommitHook` 模拟 COMMIT 抛错）→ ROLLBACK + reserved 回 issued + 不写缓存 + 不关 session | COMMIT 抛错：token 回 issued、session 未关、DB 未变、重试成功；UPDATE 成功后幂等缓存命中 |
| 4 | Session owner 隔离缺失（create 记录后入口不校验） | 无统一 owner 校验函数 | registry 新增 `requireSessionOwner(sessionId, event)`（精确核对 senderFrame.id + sender.id；owner 绑定或 event 缺失均拒绝）；close/read/index/search/update 等 7 入口经 handler `checkOwner` 校验；claimToken 精确校验 owner（token 绑定存在而 context 缺失 → 拒绝） | 窗口 A 创建 → 窗口 B（同 sessionId）7 入口全 SESSION_OWNER_MISMATCH；窗口 A 正常；getNovelReadingState 不依赖 session 仍可用 |
| 5 | 输入安全与资源串行化：pickAllowed 浅复制、resourceChains 未使用 | 顶层 pickAllowed 只复制值不审计嵌套 | `pickNested` 递归安全取值（getter/原型污染/危险键/非普通对象拒绝）；reading-state-repository `withResourceChain` 真正实现 per-resource 串行（同资源严格串行、不同资源并行、成功/失败路径清理链、不形成 rejected chain）；IPC await 串行结果 | 同资源并发顺序一致；不同 resourceId 互不阻塞 |

---

## 〇.5、第二轮 Codex 复验三个剩余问题修复记录

| # | 问题 | 根因 | 修复 | 验证测试 |
|---|---|---|---|---|
| 1 | resourceChains 永久残留（Map 永不清理） | `resourceChains.set(id, next.catch(...))` 存入的对象 ≠ `finally` 中比较的 `next`，清理条件恒 false | 执行结果 Promise（result）与队列尾 Promise（tail）分离；Map 存入 tail，finally 与同一个 tail 引用比较；tail catch 吞错防 unhandled rejection；新增只读测试钩子 `__getResourceChainCount()` | 单任务成功/失败后 count=0；同资源多任务后 count=0；不同资源并发期间 count=2 结束后 0；前序 rejected 不阻断后序 |
| 2 | 嵌套输入静默跳过危险字段（非 fail-closed） | pickNested 遇危险项 `continue` 跳过 | 改显式结果 `{ ok:true, value } / { ok:false }`；递归遇 accessor/危险键/Symbol key/非普通原型/非法叶子/超深/超键数/超长/超大数组 → 整个请求 INVALID_INPUT；绝不调用 getter；create 的 resourceRef/expectedStorageBinding 与 update 的 patch/expectedOldState 统一规则 | patch 含 accessor/constructor 自有键 → INVALID_INPUT 且 Repository 0 调用；expectedOldState 内 fingerprint accessor → INVALID_INPUT；resourceRef getter → INVALID_INPUT；expectedStorageBinding 危险键 → INVALID_INPUT；Symbol/非普通原型/超深对象拒绝；getter 调用 0 次；合法对象正常通过 |
| 3 | Session owner 未完整 fail-closed；checkOwner 用全局 registry | create 前不校验 owner 存在；requireSessionOwner 允许单侧 undefined 跳过；checkOwner 固定模块级 sessionRegistry | createTextSession 在创建前必须取得 frameId+webContentsId（任一缺失 → SESSION_OWNER_MISMATCH 不创建）；requireSessionOwner 要求保存两 owner 与 event 两 owner 全部存在且逐项相等；checkOwner 移入 registerTextIpcHandlers 闭包使用注入的 registry | 创建缺 frame/sender → 不创建 session；已有 session 缺任一保存 owner → 7 入口全拒；调用事件缺 owner → 拒；注入 registry 生效；双 owner 一致正常成功 |

## 一、实际文件清单

### 新增（主进程）
| 文件 | 说明 |
|---|---|
| `electron/ipc/text-handlers.js` | 9 通道 IPC（validateSenderFrame + 输入白名单 + 脱敏 + operation 身份清理） |
| `electron/database/reading-state-repository.js` | 五模式矩阵 + token 三态 + 单 IMMEDIATE 事务 UPDATE + 幂等缓存（fail-closed） |

### 新增（渲染进程）
| 文件 | 说明 |
|---|---|
| `src/types/textReading.ts` | ReadingMode/RecoveryAction/NovelReadingState/UpdateInput/DecodedBlock/TextAnchorRef 等类型 |
| `src/constants/novelExtensions.ts` | 文本扩展名单一清单（与主进程一致；MOBI/AZW/DOC 等禁止） |
| `src/utils/novelFieldSanitize.ts` | safePick 协议 + 逐字段消毒（encoding 白名单/数值上限/fingerprint 两键） |
| `src/services/textReadingService.ts` | 渲染进程 9 通道服务封装（fail-closed） |
| `src/composables/useReadingProgressSaver.ts` | 节流/同资源串行/flush/五模式分派/冲突重试 |

### 修改（已跟踪）
| 文件 | 改动 |
|---|---|
| `src/configs/resources/novel.ts` | +15 字段（8 阅读状态 + 7 书籍元数据），getSaveData 输出 |
| `electron/main.js` | 挂载 textHandlers |
| `electron/preload.js` / `public/preload.js` | +9 文本阅读 API（六处契约之一） |
| `src/global.d.ts` | +9 通道类型签名（六处契约之一） |
| `src/tests/preload-contract.spec.ts` | +4 用例（9 通道两份 preload 一致） |

`src/configs/resources/base/ResourcesDataBase.ts` 未改：fromJSON/getSaveableData 基于 ResourceField 反射，新字段自动纳入往返。

---

## 二、Novel 15 字段模型

- **阅读状态 8 项**（saveable，无 editType 不进表单）：`readProgress/currentPage/currentChapter/readTime/totalWords/totalChars/encoding/textFileFingerprint`
- **书籍元数据 7 项**（saveable + editType 可编辑）：`publisher/series/translator/publishDate/isbn/language/volume`
- getSaveData 输出全部 15 字段；fromJSON 自动还原；旧数据缺失字段兼容（默认值兜底）
- 普通保存不丢失 reading-state 权威字段（测试断言）

## 三、safePick 与消毒（v7 §九）

- `safePick`：getOwnPropertyDescriptors + Reflect.ownKeys；只接受可枚举自有 data property；accessor 拒绝且 **getter 调用 0 次**（测试断言）；原型仅 Object.prototype/null；symbol/危险键（`__proto__`/`prototype`/`constructor`）拒绝；嵌套递归；深度 6/键数 64/字符串 10000/数组 500 上限
- `sanitizeNovelReadingState`：恰好 8 键；readProgress 0-100；数值有限非负整数上限（currentPage/Chapter 1e8，readTime/Words/Chars 1e9）；encoding 白名单（6 编码 + auto）回退 auto；fingerprint 严格两键或 null（**精确值不截断**——修复了 mtimeMs 超限被截的 bug）
- patch 只接受 6 数值字段（encoding/fingerprint 客户端不可提交）

## 四、reading-state Repository（v7 §10）

- **fail-closed**：测试环境未注入 dbFactory → `TEST_DB_NOT_CONFIGURED`
- 单 `db.transaction(fn).immediate()`（IMMEDIATE）事务：读取 → 校验 → 模式合并 → UPDATE → token 消费/幂等缓存；无 CAS 重试循环
- 只 UPDATE novel 表；不 INSERT OR REPLACE；不创建不存在的资源（RESOURCE_NOT_FOUND）；收藏/Tag/parentFolderId/storageBinding/categoryIds 逐键保持（测试断言）
- expectedOldState 恰好 8 键（缺/多/错类型 → INVALID_INPUT）；patch 白名单；file-change-recovery 模式 patch 禁 readProgress

## 五、五模式矩阵（§10.3 逐格实现）

| 模式 | fingerprint | encoding | readProgress | 前置 |
|---|---|---|---|---|
| bootstrap | DB=null 时采用 session；提交前重新 stat === session.fingerprint | session 值 | 按 patch | DB fingerprint=null 且 stat 一致 |
| normal-progress | 不变（DB===session===expected） | 不变（不同 → ENCODING_CHANGED） | max 合并禁倒退 | 全一致 |
| explicit-reset | 不变（绝不顺带采用新值） | 不变 | 归零 | reset=true；冲突直接拒绝 |
| file-change-recovery | old → token.newValue | 不变（与 DB 一致） | 服务端：reset→0 / keep-percentage→cur | token 校验 + stat===newValue + DB===oldValue |
| explicit-encoding-change | 完全不变 | old → token.newValue | normal max 语义 | token 校验 |

## 六、Token 三态（§10.4）

- `issued → reserved → consumed`；UPDATE/提交失败 → reserved 回 issued（可重试）；提交成功后才 consumed（幂等缓存同时写入，失败不写）
- token 绑定 ownerSessionId/ownerFrameId/resourceId/canonicalPath/oldValue/newValue/TTL 60s；kind 必须匹配模式；两类 token 混用或同时提交 → INVALID_INPUT
- 文件再次变化（stat ≠ newValue）→ 旧 token 失效（按对象身份删除）+ 签发新 token（响应携带）
- recovery 成功后关闭旧 session（含全部 cursor/anchor/actionTokens）

## 七、9 通道契约（六处一致）

| # | 通道 | 要点 |
|---|---|---|
| 1 | createTextSession | resourceRef 查真实资源 → 主进程独立 resolve → CAS expectedStorageBinding → 白名单 → owner 绑定；encoding 变化签发 encodingChangeToken；resolvedPath 绝不返回 |
| 2 | closeTextSession | 关闭并清空 |
| 3 | closeTextCursor | 关闭 cursor |
| 4 | cancelTextOperation | 取消（保留 op 标记） |
| 5 | readTextChunk | byteOffset 忽略不 seek；anchorId/charOffset 服务端锚点定位；IPC 创建 operation 并在 finally 用捕获对象清理 |
| 6 | buildTextIndex | 流式索引 |
| 7 | searchText | 跨窗口搜索 |
| 8 | updateNovelReadingState | 真实 handler→repo→临时 SQLite |
| 9 | getNovelReadingState | 读取 8 键 |

- validateSenderFrame（顶层 frame）；白名单自有 data property；无 filePath/fingerprint 参数/客户端权威 byteOffset/expectedResourceVersion；未知异常统一脱敏（无路径/栈/SQL/原生消息）
- **operation 身份契约**：IPC handler 创建 operation 捕获对象，finally `completeOperation(sessionId, operationId, capturedOperation)`——禁止两参数调用

## 八、进度保存器

- 节流（800ms 合并）；同资源 per-resource chain 串行、不同资源并行；flushAll（卸载前，Round 4 调用）
- 五模式分派（mode/recoveryToken/recoveryAction/encodingChangeToken 正确传递）
- normal-progress 冲突 → 刷新状态 + 最多重试一次；explicit-reset/file-change-recovery/explicit-encoding-change 冲突不自动重试
- sourceOpId `progress-{resourceId}-{seq}` 稳定幂等；seq 比较防止旧异步结果覆盖新状态

---

## 九、测试结果

### 每个测试文件实际执行数

| 文件 | 执行 | 结果 |
|---|---|---|
| text-ipc.spec.ts | **37** | 全部通过 |
| novel-model-fields.spec.ts | **16** | 全部通过 |
| novel-fingerprint.spec.ts | **5** | 全部通过 |
| reading-progress-saver.spec.ts | **12** | 全部通过 |
| reading-state-ipc.spec.ts | **44** | 全部通过 |
| preload-contract.spec.ts（修改） | **52** | 全部通过 |
| R3 小计 | **166** | 166/166 |
| R1-R3 定向（11 文件） | **265** | 265/265 |

### 命令结果

| 命令 | 结果 |
|---|---|
| `npm run test:run`（全量） | **162 files / 3379 passed / 0 failed / 1 skipped** |
| `npx tsc --noEmit --pretty false` | 退出码 2；**35 个错误，与基线完全一致（0 新增）** |
| `npm run build` | 退出码 0（4.63s） |
| `node --check`（4 个主进程文件） | 全部通过 |
| `git diff --check` | 通过 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） |
| `git config --get remote.origin.pushurl` | DISABLED |
| `git config --get push.default` | `nothing` |
| 禁止项 | 未 commit/push/PR/reset/checkout；未装依赖；未改 package.json |

### TypeScript 错误前后对比

基线 35 个（第 18/19 阶段遗留）→ 实施后 35 个，逐行 diff **0 新增 0 修复**。R3 期间新增 99 个测试类型标注错误（mock invoke 返回 unknown、beforeEach 未导入等），已全部修复。

---

## 十、SaveData 指纹（实施前 → 后，完全一致）

```
SaveData/database.db
SHA-256:  7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa  （前后一致）
大小:     200704 bytes                                                （前后一致）
修改时间: 2026-07-27 17:25:41.177838000 +0800                          （前后一致）
```

仅读取属性，未打开数据库、未执行 SQL、未访问 Backups/。

---

## 十一、Round 4-5 明确未实施

- **Round 4**：TextReader 组件、编码选择组件（TextEncodingPicker）、卷排序、书系表单 UI、DetailPanel 空值隐藏、ResourceFolderEditDialog safePick、ResourceFolder 白名单 +5、locales 四语种、extension-contract 三清单——均未实施
- **Round 5**：Windows Electron 手工验收、20-result.md——未实施

## 十二、风险与备注

1. `useTextReading`（cursorId/generation 管理）非 UI 部分未单独实现（进度保存器直接经 textReadingService 调用）；Round 4 阅读器接线时补充
2. `readTextChunk` 的 anchorId/charOffset seek 为最小实现（anchorId 精确、charOffset 行级精度经索引定位）；byteOffset 一律忽略
3. `reading-state-repository` 的 per-resource 串行链已预留（resourceChains），当前事务内同步执行天然串行；IPC 并发时启用
4. main.js 挂载在推荐 handler 之后；生产环境 reading-state repo 的 dbFactory 注入由 main.js 负责（当前默认 fail-closed，生产需注入真实 getDatabasePath 工厂）
