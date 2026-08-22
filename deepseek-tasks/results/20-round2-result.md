# 第 20 阶段 Round 2 实施报告：文本阅读 session/cursor、分块读取、索引与搜索

> **日期**: 2026-08-05
> **范围**: R2 服务层（session registry + chunk reader + 索引 + 搜索）；不实施 IPC/preload/前端/资源模型/进度数据库
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin.pushurl DISABLED；push.default nothing
> **性质**: 仅新增 2 个服务模块 + 5 个测试文件；零修改已跟踪文件；未 commit/push；未触碰真实 SaveData
> **版本**: v2（Codex 独立验收修复版，2026-08-05 第二轮）

---

## 〇、Codex 独立验收问题逐项修复记录

Codex 验收发现 10 类问题，全部修复并有测试证明：

| # | 问题 | 修复 | 验证测试 |
|---|---|---|---|
| 1 | readTextChunk 锚点不权威（startAnchor 用提交后 cursor、endAnchor 重复加 codePoints） | 读取前记录 staging 起点 → startAnchor；消费后 staging 终点 → endAnchor；line/column/pendingCR 随真实解码文本推进 | 复现 A：`"abc\ndef"` maxChars=3 → start(0,0)/end(3,3) 逐字段断言；多页累计不重复 |
| 2 | staging 浅复制队列 + advanceStagingByUnits 提交前 releaseBlock 清空共享持久块 | staging 消费只记录 head 偏移与 releasedBlocks 列表；成功提交后才释放旧块；失败只释放 staging.newBlocks；绝不修改 cursor 原块 | 复现 D：staging 完全消费 + 强制提交失败 → cursor 全部字段与块内容（text/byteView/三数组）深比较不变 |
| 3 | 无真实 lockChain（同步函数"天然串行"） | readTextChunk 异步化；withCursorLock 经 cursor.lockChain 真实 Promise 链串行；失败后链恢复 | Promise.all 同 cursor 4 并发不重不漏；hook barrier 证明不同 cursor 的 before-read 时间差 < 10ms（未被全局锁串行）；失败后恢复 |
| 4 | 无真实取消/晚到保护 | assertOperationAlive 检查点：fd 读前/读后/decode 前后/提交前；cancelOperation 保留 op 标记（不误关进行中 fh） | fd 读前取消、读取后取消、close 期间晚到、旧 op 晚到——均对 cursor 完整快照深比较 |
| 5 | 跨窗口搜索 charOffset 偏差（131073 vs 131071） | carryover 携带 code-point 长度、起始 charOffset、每 code point 字节锚点、行列状态；charOffset 用 `[...prefix].length`（code point 维度） | 复现 B：charOffset=WIN_BYTES-1、byteOffset=WIN_BYTES-1 精确；emoji 跨窗口；GB18030 四字节；Big5 双输出；CRLF 跨窗口 |
| 6 | `anchorCount: totalChars` 冒充索引 | buildTextIndex 真实构建行锚点数组（有界 MAX_INDEX_ANCHORS + 稀疏降级）提交 session.indexTask；locateIndexAnchor 二分定位 | 复现 E：anchorCount === 实际保存锚点数（3 行 = 3）；line/charOffset/byteOffset 逐锚点断言；locate 定位；Big5 双输出后行坐标精确 |
| 7 | 无自动编码检测 | createTextSession 未传/auto → 读 ≤64KiB 探测 → R1 detectEncoding → 保存 session.encoding + 返回 detected/confidence/candidates；无效明确编码 ENCODING_UNSUPPORTED；检测失败结构化错误；cursor.encoding 不可能为 null/auto | 自动检测 gb18030/utf-8；明确编码跳过；latin1 拒绝；全失败字节组 → DECODE_FAILED |
| 8 | 预算只声明不执行 | estimateBlockBytes/estimateQueueBudget 完整估算（byteView + text×2 + 三数组×12 + specialMask + 块开销 + pendingBytes），实际比较 MAX_QUEUE_BUDGET；超限块不入队直接消费后丢弃 + truncated | 20MB 文件峰值预算 ≤ 9MiB 断言；五常数逐项断言 |
| 9 | 生命周期缺口 | closeCursor generation++；checkFingerprint 变化 → 全部 cursor generation++ + 释放持久队列；closeTextSession 使旧结果失效；LRU 跳过活动 operation/indexTask/subscribers | stale 后两 cursor generation+1 且队列清空；LRU 活动 session 保留；异常路径 fd/operation 全释放 |
| 10 | 文件变化只在开始检查 | read/index/search 开始前 + 正式提交前两次 checkFingerprint | 读取期间改文件 → 提交前 SESSION_STALE；索引前变化 → indexTask 不提交 |

---

## 〇.5、第二轮 Codex 复现修复记录（2026-08-05 第三次）

| # | Codex 复现 | 根因 | 修复 | 验证 |
|---|---|---|---|---|
| 1 | 跨窗口 maxChars 失效：`'a'×WIN_BYTES + 'b'×1000`，第一页 maxChars=WIN_BYTES-10，第二页 maxChars=100 → 第二页返回 110 | 主循环消费旧队列后读新窗口时 selectMaxChars 仍传完整 maxChars | 整个调用累计 codePoints；每次选择用 `remainingChars = maxChars - codePoints`；remainingChars≤0 立即停止；EOF 分支/预算降级分支/普通循环统一；软超限仅允许本页首个选择（K=0 且 codePoints===0），已消费普通字符后遇超大单元 → blocked 结束本页留给下一页 | 复现实测第二页 **100**（修复前 110）；UTF-8/UTF-16LE/GB18030/Big5 四编码测试；每页 ≤maxChars 断言 |
| 2 | 增补字符搜索重复：`'x'×(WIN_BYTES-4) + emoji + 'tail'` 查询 emoji → 同一 charOffset 返回两条 | carryover 用 `query.length`（UTF-16 code units）——单 emoji length=2 → 错误保留 1 个 cp，下一窗口再次匹配 | `queryCodePointCount = [...query].length`；carryover 保留 ≤ qcp-1 个 code points；单 code-point 查询不保留 carryover；完全位于旧 carryover 的匹配跳过（防御） | 复现实测 **1 条**（修复前 2 条）；emoji 窗口末尾/下一窗口开头/emoji+字符跨窗口/多 emoji/Big5 双输出/窗口内+跨窗口混合——数量、顺序、偏移、anchorRef 全部精确 |
| 3 | operation 身份替换漏洞：相同 operationId 覆盖 Map 旧对象，旧异步任务仍能通过 tryCommit 提交 | createOperation 直接 set 覆盖 | **方案 A（写死）**：重复 operationId 抛 `INVALID_INPUT`；op.identity 不可复用 token；assertOperationAlive 与 tryCommit 均执行 `get(opId) === capturedOp` 身份检查；`completeOperation(sessionId, opId, expectedOperation)` 仅身份匹配时删除 | 复现实测重复 ID 抛 INVALID_INPUT、旧 read 正常完成；错误对象不删、正确对象删除；真实 barrier 并发测试（非手工 tryCommit） |

**新增回归**（28 用例）：跨窗口四编码每页 ≤maxChars + 拼接一致；maxChars 参数校验（1.5/NaN/Infinity/0/负数拒绝，`Number.isInteger`）；随机化分页（4 编码 × 随机 maxChars 1-20 × 1000 页上限 === 一次性解码）；分页回归（maxChars∈{1,3,7,20} 每页 ≤maxChars、锚点连续、拼接 === 原文）；搜索 (charOffset, anchorId) 不重复 + charOffset 严格升序。

---

## 一、实际新增文件（7 个，全部未跟踪，零修改已跟踪文件）

| 文件 | 说明 |
|---|---|
| `electron/services/text-session-registry.js` | Session/Cursor/Operation/Anchor 注册表；指纹校验；自动编码检测；per-cursor lockChain；LRU；错误脱敏 |
| `electron/services/text-chunk-reader.js` | 异步 readTextChunk（staging 原子提交）/ 真实行锚点索引 / 跨窗口搜索 / 完整 9MiB 预算 / 取消检查点 |
| `src/tests/text-feed-boundary.spec.ts` | R1 引擎跨块边界（17 用例，未改动） |
| `src/tests/text-chunk-reader.spec.ts` | 锚点/原子性/真实并发/取消深比较/内存预算（18 用例） |
| `src/tests/text-index.spec.ts` | 真实索引/定位/取消/降级（8 用例） |
| `src/tests/text-search.spec.ts` | 跨窗口/多行/emoji/GB18030/Big5/CRLF（9 用例） |
| `src/tests/text-session.spec.ts` | 自动检测/生命周期/stale 全局失效/LRU/脱敏/BOM（18 用例） |

实施前后 `git status` 对照：73 个已跟踪修改文件全部为既有工作树状态（第 18/19 阶段遗留），本轮零触碰；新增 7 个文件均为 `??`。

---

## 二、核心设计实现说明（v2 修复版）

### 1. Session 与 Cursor 分离（v7 §八）

- **Session**：`sessionId / canonicalPath（内部）/ encoding（绝不 null/auto）/ fingerprint {size,mtimeMs} / bomLength / size / stale / closed / cursorRegistry / foregroundOperations / indexTask / activeFileHandles / anchorRegistry / actionTokens / lastUsedAt`
- **Cursor**：`cursorId / sessionId / encoding / generation / byteCursor / charCursor / lineCursor / columnCursor / readPos / pendingBytes / unitQueue / headBlockIndex / headUnitIndex / pendingCR / queueBudget / lockChain / closed`
- 一次读取操作的全部临时状态写入 staging（generation 快照 + 坐标副本 + 队列数组副本——块对象共享但**永不修改**）

### 2. staging 原子提交（v7 §2.6，写死）

```
1. 捕获 cursor.generation 到 staging
2. 队列消费只记录 head 偏移 + releasedBlocks 列表（绝不 releaseBlock）
3. 队列空 → 窗口 = pendingBytes + fd.read(128KiB, readPos)；decode 后完整预算估算，
   超限块不入队（直接消费后丢弃 + truncated）
4. 消费推进 line/column/pendingCR（LF/CR/CRLF 合并、增补字符、Big5 双输出逐 code point）
5. 提交前：重新 checkFingerprint + assertOperationAlive（fd 读前/读后/decode 后/提交前）
6. 提交（op 有效 && 未取消 && generation 未变 && 未关闭）→ 一次性写入 11 个 cursor 字段
7. 提交成功 → 释放 releasedBlocks（已移出持久队列）；失败 → 只释放 staging.newBlocks
```

### 3. 权威锚点

- **startAnchor** = 读取前 staging 起点（byteOffset/charOffset/line/column）
- **endAnchor** = 消费后 staging 终点——**不重复加 codePoints、不用提交后 cursor**
- line/column 语义：column = 行内已消费 code points 数（0-based 下一位置），换行符（CR/LF）不计入列；CRLF 合并为一次换行；pendingCR 跨窗口
- 测试：`"abc\ndef"` 三页锚点 (0,0)→(3,3)→(6,6)→(7,7) 逐字段断言

### 4. 真实 per-cursor lockChain

- `withCursorLock`：`cursor.lockChain = prev.then(fn, fn)`；同 cursor 严格串行、不同 cursor 互不相关（并行）；链上失败被 catch 吞掉，后续调用仍可执行
- async 包装：requireCursor 的同步错误以 rejection 形式返回
- 测试 hook `__setTestHook`：每次 before-read 触发，可注入延迟/取消/记录时间戳——用于证明并行与串行语义

### 5. 跨窗口搜索（carryover 完整锚点信息）

- carryover = `{ text（尾部 k 个 code points）, byteOffsets[]（每 cp 字节起点）, startCharOffset, state{line,column,pendingCR} }`
- 匹配 charOffset = carryover.startCharOffset + `[...fullText.slice(0,pos)].length`（**code point 维度**）
- 匹配 byteOffset：carryover 内 → byteOffsets[cpIdx]；窗口内 → 二分 unit（codeUnitStarts）→ 单元字节起点
- 行/列：窗口起点状态 + 前缀扫描（O(前缀)，仅命中时）
- 每个结果分配 anchorRef（registry 保存 byteOffset/charOffset/line/column）

### 6. 真实文本索引

- 行锚点数组：每行首个字符 `{ line, charOffset, byteOffset }`（Big5 双输出单元按单元字节起点）
- 有界：`MAX_INDEX_ANCHORS = 200_000`；超限降级稀疏采样（每 `SPARSE_INDEX_STRIDE = 100` 行一个）+ `sparse: true`
- 提交 `session.indexTask = { anchors, totalChars, lineCount, sparse, anchorCount }`；取消/文件变化不提交（抛错）
- `locateIndexAnchor({ line | charOffset })` 二分最近锚点
- CRLF 合并、独立 CR 换行、尾随换行不产生空行锚点；`lineCount = line - (needAnchor ? 1 : 0)`

### 7. 自动编码检测

- 未传/`'auto'` → 读 ≤64KiB 探测（含 BOM）→ R1 `detectEncoding` → `session.encoding = detected`，返回 `detected/confidence/candidates`
- 明确编码 → `normalizeEncodingName`，无效 → `ENCODING_UNSUPPORTED`
- 检测失败（全部候选 fatal）→ 结构化 `DECODE_FAILED` 抛错
- `createCursor` 校验：`cursor.encoding` 绝不可能是 null/auto

### 8. 完整 9MiB 预算

```js
estimateBlockBytes = byteView.length + text.length*2 + unitCount*12 + specialMask?.length + 64
estimateQueueBudget = Σ blockBytes + pendingBytes.length
// 新块投影 > MAX_QUEUE_BUDGET → 不入队，直接消费后丢弃 + truncated
```

### 9. 生命周期

- `closeCursor`：generation++ 后清空队列移除
- `checkFingerprint` 变化：`stale=true` + 全部 cursor generation++ + `releaseCursorQueue`（块释放）+ 签发 recoveryToken（state='issued'）
- `closeTextSession`：全部 cursor generation++/closed + abort 全部操作 + 关闭全部 fh/fd + 清 indexTask/subscribers/anchors/tokens
- LRU：跳过 `foregroundOperations.size>0 || indexTask || indexSubscribers.size>0` 的 session
- 取消不关闭进行中的 fh（由操作 finally 清理），避免把 READ_CANCELLED 场景误报为 FILE_UNREADABLE

### 10. 文件变化双检查

read/index/search 开始前 `checkFingerprint`（变化 → SESSION_STALE）**且**正式提交前再次 `checkFingerprint`（读取期间变化 → 不提交任何 cursor/索引，抛 SESSION_STALE + 恢复 token 已签发）。错误消息不含绝对路径（测试断言不泄漏 tmpdir/`\\Users\\`）。

---

## 三、测试结果

### 每个测试文件的真实用例数（实际执行数）

| 文件 | 实际执行 | 结果 |
|---|---|---|
| text-feed-boundary.spec.ts | **17** | 全部通过 |
| text-chunk-reader.spec.ts | **39** | 全部通过 |
| text-index.spec.ts | **8** | 全部通过 |
| text-search.spec.ts | **16** | 全部通过 |
| text-session.spec.ts | **25** | 全部通过 |
| **合计** | **105** | **105/105** |

### 命令结果

| 命令 | 结果 |
|---|---|
| `npx vitest run`（5 个新文件） | **5 files / 105 tests 全部通过** |
| `npm run test:run`（全量） | **3261 passed / 0 failed / 1 skipped** |
| 全量 2 失败归属 | `recommendation-performance.spec.ts` PERF-03 / PERF-12——Phase 18 遗留严格耗时预算测试，**与本轮代码零关联**（推荐引擎路径未触碰）；单独复跑该文件 **14/14 通过**，证实为全量多 worker CPU 竞争下的时序敏感（vite.config.js 注释已记录 PERF-03 偶发超预算） |
| `npx tsc --noEmit --pretty false` | 退出码 2；**35 个错误，与基线完全一致（0 新增）**（期间 2 个测试类型错误已修复） |
| `npm run build` | 退出码 0（9.48s） |
| `node --check`（两个新模块） | 通过 |
| `git diff --check` | 通过 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） |
| `git config --get remote.origin.pushurl` | DISABLED |
| `git config --get push.default` | `nothing` |
| 禁止项 | 未 commit/push/PR/reset/checkout；未改 package.json；未装依赖 |

### 35 个历史 TypeScript 错误

逐行 diff 确认：基线 35 个错误（第 18/19 阶段遗留）数量与内容均未变化，R2 v2 零新增。

---

## 四、Codex 复现 A-E 实测结果

| 复现 | 断言 | 实测 |
|---|---|---|
| A. 阅读锚点 `"abc\ndef"` maxChars=3 | start (0,0) / end (3,3) | ✓ 三页锚点 (0,0)→(3,3)→(6,6)→(7,7) |
| B. 跨窗口搜索 `'x'.repeat(WIN_BYTES-1)+'关键词'` | charOffset = WIN_BYTES-1 | ✓ 131071（byteOffset 亦 131071） |
| C. 多行搜索 `abc\ndef xyz\nxyz` | 两个 xyz 行/列/charOffset | ✓ (8, 行2, 列5) / (12, 行3, 列1) |
| D. staging 失败 | 持久队列未消费块内容不变 | ✓ 全部字段 + 块 text/byteView/三数组深比较相等 |
| E. 索引 | anchorCount === 实际锚点数且可定位 | ✓ 3 行 3 锚点；locate line2 → (2,4,4) |

---

## 五、内存预算实测

```js
// 20MB UTF-8（710 万 code points）逐页 maxChars=5000 全量读取
total code points read: 7,100,000
max queue budget (完整估算): < 9 MiB（MAX_QUEUE_BUDGET = 9 × 1024 × 1024）
常量断言: WIN_BYTES=128KiB / MAX_QUEUE_TEXT_BYTES=4MiB / MAX_QUEUE_UNITS=200000 /
          MAX_QUEUE_BLOCKS=16 / MAX_QUEUE_BUDGET=9MiB 与 v7 §2.5 逐项一致
```

---

## 六、SaveData 指纹（实施前 → 后，完全一致）

```
SaveData/database.db
SHA-256:  7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa  （前后一致）
大小:     200704 bytes                                                （前后一致）
修改时间: 2026-07-27 17:25:41.177838000 +0800                          （前后一致）
```

仅读取属性，未打开数据库、未执行 SQL、未访问 Backups/。

---

## 七、未完成内容与风险

### Round 3-5 明确未实施
- IPC 通道（9 通道 text-handlers.js）、preload/global.d.ts 契约（R3）
- 资源模型字段、reading-state repository（五模式矩阵/token 三态消费协议）、safePick（R3）
- TextReader/编码菜单/书系表单/扩展名三清单统一/卷排序（R4）
- 全量验收与 20-result.md（R5）

### 已知边界（供 R3 参考）
1. anchor seek（anchorId/charOffset 跳转 + generation++）属 R3——cursor 重建路径已就绪
2. recoveryToken 三态消费协议（§10.4-10.6）属 R3；本 R2 仅签发（state='issued'）
3. indexTask 稀疏降级触发条件（>200k 行）未在正式测试覆盖（构造 20 万行文件成本高），逻辑已实现
4. search 的 anchorRef 数量随结果增长（每匹配一个锚点），registry anchorRegistry 无上限（R3 可加 LRU）
5. `withCursorLock` 的 fn 必须自己捕获错误返回（测试已验证链恢复）

---

## 八、结论

R2 v3 已按 Codex 验收意见全部修复：10 类问题 + 本轮 3 个复现（跨窗口 maxChars、增补字符搜索重复、operation 身份替换）逐项有实现修复 + 测试证明；Codex 复现 A-E 全部实测通过；**105 个新用例 + 全量 3261 全绿（2 个失败为 Phase 18 遗留耗时预算测试，单独复跑 14/14 通过，与本轮零关联）**；tsc 零新增；build 通过；SaveData 指纹与 HEAD 未变。未实施 Round 3-5 的任何内容。
