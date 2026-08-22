# 第 20 阶段设计报告（修订版 v7）：图书管理与多文字编码阅读

> **日期**: 2026-08-05（v7，按 Codex 第六轮审查意见修订）
> **阶段文件**: `deepseek-tasks/20-book-management-and-text-encodings.md`
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin.pushurl DISABLED；push.default nothing
> **性质**: 本报告仅检查与设计，未修改任何项目代码、未运行迁移、未触碰真实 SaveData。

---

## 0. 基线验证与 v7 关键变更总览

```
git rev-parse HEAD → 4643cb00e9717c13cdae53de51c5aa62c31c86a2
git config --get remote.origin.pushurl → DISABLED
git config --get push.default → nothing
node --version → v24.15.0
```

**v7 相对 v6 的关键变更**（Codex 第六轮意见）：
1. **code unit 索引与 code point 索引分离**：DecodedBlock 采用三套紧凑前缀映射（§2.3-2.5），修复 JS string `slice`（UTF-16 code unit 维度）与 charCursor/column/maxChars（code point 维度）混用导致的代理对切断。
2. **cursor generation + 原子提交协议**：operation 只写本地 staging，成功且 generation 未变才一次性提交到持久 cursor（§2.6）。
3. **file-change-recovery token 校验修复**：stale session 保存旧 fingerprint，禁止要求 token.newValue === session.fingerprint；新增 `recoveryAction: 'reset' | 'keep-percentage'`，服务端决定结果（§10.4-10.6）。
4. **五模式字段变化矩阵**：每种模式允许修改的字段不可绕过（§10.7）。

**既有源码事实（v4-v6 已确认，沿用）**：前后端 FOLDER_METADATA_WHITELIST 完全一致（含 author/publisher/series/genre/publishYear，不含 translator/publishDate/isbn/language/volume/seriesInfo）；ResourceMetadataForm 自动消费带 editType 字段（:107-115）；文件夹表单往返链 folderToFormData（ResourceFolderEditDialog.vue:300-307）→ formDataToMetadata（:330-346）→ filterMetadata（resource-folder-repository.js:80-92）；saveResourceToTable 用 INSERT OR REPLACE（reading-state 专用 repo 用 UPDATE）；getResourceById（sqlite.js:459）、bindingService.resolveResourcePath（storage-binding-handlers.js:99-106）主进程可复用。

**Big5 关键实测（v5 已定案）**：WHATWG 特判 pointer 1133/1135/1164/1166 → 字节 0x8862/0x8864/0x88A3/0x88A5 → 规范输出 U+00CA U+0304 等组合序列；Node 24 实测输出 PUA 单字符；挖除特殊单元后拼接解码 fatal:true 合法。

---

## 一、现状审计（v4 结论不变）

| 项 | 状态 |
|---|---|
| Novel 类 | 缺进度/编码/元数据字段（cardDisplayConfig 引用但无定义，novel.ts:153-187）；acceptedExtensions（:20-23）与选择器（:57-59）不一致 |
| 阅读链路 | 全部入口过 executeGuardedResourceAction（守卫合规，resolvedPath 不写回模型）→ openNovelReaderHandler（ResourceActionHandlers.ts:409）→ EbookReader/PdfReader/TextReader |
| 编码缺口 | readTextFile（file-utils.js:519-560）硬编码 utf8、整读无上限、无 BOM/检测；TextReader 全量加载 + 换行 bug（:149-151） |
| 数据库/迁移 | 资源表 id+jsonData；页面 novels → 表 novel；迁移 001-007，无 008 |
| 死代码 | NovelManager 系无引用且依赖不存在文件（第 22 阶段清理） |

---

## 二、编码引擎（v7 重写：三套映射 + cursor 原子提交）

### 2.1 字节边界规则（v5 定案，不变）

| 编码 | 单元判定 |
|---|---|
| UTF-8 | 1-4 字节（拒过长、代理区、超 U+10FFFF、孤立续字节） |
| GB18030 | 1 字节（00-7F、0x80=€）；2 字节（首 81-FE，次 40-FE 且 ≠0x7F）；4 字节（81-FE 30-39 81-FE 30-39） |
| Big5 | 1 字节（00-7F）；2 字节（首 81-FE，次 40-7E 或 A1-FE） |
| Shift-JIS | 1 字节（00-7F、A1-DF）；2 字节（首 81-9F 或 E0-FC，次 40-7E 或 80-FC） |
| UTF-16LE/BE | 2 字节（BMP）；4 字节（代理对，孤立 surrogate 非法） |

### 2.2 Big5 规范兼容层（v5 定案，不变）

- `BIG5_SPECIAL = Map<0x8862|0x8864|0x88A3|0x88A5 → { codepoints }>`（指针 1133/1135/1164/1166 → U+00CA U+0304 / U+00CA U+030C / U+00EA U+0304 / U+00EA U+030C）；
- special 单元永不进 TextDecoder（扫描时自解码规范序列）→ 同时兼容当前 PUA 输出与未来原生正确运行时，结构上无重复补偿；
- codePointCount 扫描时即确定（special=2、其余=1），分页选择前已知；消费后仅防御性校验（不符即 INTERNAL，不重算游标）；
- 测试断言最终文本 === 规范 Unicode 序列（非行为快照）；覆盖四单元连续、混合、跨窗口、EOF。

### 2.3 DecodedBlock（v7 核心：三套紧凑前缀映射）

```ts
interface DecodedBlock {
  blockId: number
  byteStart: number                 // 源字节区间起点（BOM 后基准）
  byteEnd: number                   // 源字节区间终点（下一块 byteStart === 本块 byteEnd）
  byteView: Uint8Array | null       // 受控共享引用（窗口 Buffer view）；整块消费后置 null
  text: string                      // 本窗口全部解码 code points（JS string，UTF-16 code unit 表示）
  unitTextCodeUnitStarts: Uint32Array  // v7：每单元在 text 中的 UTF-16 code unit 起始索引（slice 专用）
  unitCodePointStarts: Uint32Array     // v7：每单元在 text 中的 code point 起始索引（charCursor/column/maxChars/搜索/进度专用）
  unitByteEnds: Uint32Array            // 每单元源字节结束偏移（相对 byteStart）
  unitCount: number
  specialMask: Uint8Array | null
  queueUnits: number                // 预估占用（§2.5）
}
```

**三套映射的用途（写死，不得混用）**：

| 数组 | 维度 | 消费方 |
|---|---|---|
| `unitTextCodeUnitStarts` | UTF-16 code unit | **text.slice(codeUnitStarts[i], codeUnitStarts[i+1])** 切出单元文本；**禁止用 code point 索引做 slice** |
| `unitCodePointStarts` | Unicode code point | charCursor、column、maxChars、搜索位置、阅读进度（readProgress 百分比分母/分子） |
| `unitByteEnds` | 原始字节 | byteOffset/anchor/byteCursor 的字节维度 |

**每单元三个维度的累计规则（写死）**：
- 普通 BMP 字符：codeUnit +1、codePoint +1、字节按编码宽度（UTF-8 1-3 / GB18030 1-2 / Big5/SJIS 1-2 / UTF-16 2）；
- emoji/增补字符（UTF-8 4 字节、UTF-16 surrogate pair、GB18030 四字节）：**codeUnit +2、codePoint +1**、字节 4；
- Big5 特殊双输出（组合序列，如 U+00CA + U+0304）：**按实际组合序列分别累计**——codeUnit +2（两个 BMP 各 1）、codePoint +2、字节 2。

**构建流程（写死）**：字节解析得单元边界 → 解码（special 自解码、普通经 TextDecoder 分配）→ 对每单元片段用 `frag.length`（code unit 数）与 `[...frag].length`（code point 数，仅构建期一次，O(块内)）累计三数组。**禁止在消费路径用 `[...text]` 反推原始字节**（`[...text]` 与字节无闭式关系，且 O(n) 展开每页重复）。

**slice 安全性**：任何合法 code point 的 code unit 边界必是 code point 边界（代理对内部无分割点），且 unitTextCodeUnitStarts 只在对齐 code point 边界处取值 → `text.slice` 永不切断代理对/组合序列。

### 2.4 窗口解码流程（每窗口解码恰一次，每单元最多解码一次）

```
readTextChunk 处理流程（staging 驱动，§2.6）：
1. cursor.unitQueue 非空 → staging 直接消费队列前缀（0 次 fd 读、0 次扫描、0 次解码）；
2. 队列空 → 窗口 = staging.pendingBytes(≤4B) + fd.read(WIN_BYTES=128KiB)；
3. scanEncodedUnits(窗口) → units[]（含 special 标记）+ incompleteBytes；
4. 构建 DecodedBlock：special 挖除 → 普通段单次 TextDecoder（fatal:true）→ 三数组填充（§2.3）；
5. 消费 K 个单元（§2.5 maxChars）→ 准备结果（text 切片、锚点）；
6. 提交（§2.6 第 4 条）：未消费块入 cursor 队列；incompleteBytes → pendingBytes；fd 只向前。
```

每窗口 TextDecoder 调用恰 1 次；每完整单元最多解码一次（块持有 text，后续消费 = 三数组区间切分，不重解码）。

### 2.5 内存预算（v7：三数组计入真实内存）

| 项 | 公式 | 预算 |
|---|---|---|
| 块 text | `textCodeUnits × 2 B`（UTF-16） | 单块 ≤ 512 KiB；队列 ≤ **4 MiB** |
| 三套 Uint32Array | `unitCount × 12 B`（unitTextCodeUnitStarts + unitCodePointStarts + unitByteEnds） | 队列 ≤ 200_000 单元 ≈ **2.4 MiB** |
| specialMask | `unitCount × 1 B`（仅含 special 时分配） | ≤ 200 KiB |
| 窗口 byteView 引用 | 实际窗口 Buffer（128 KiB/块，最多 16 块） | ≤ 2 MiB |
| **队列总预算** | 合计 | **≤ 9 MiB**（写死 `MAX_QUEUE_BUDGET = 9 MiB`；text 4 MiB + 三数组 2.4 MiB + mask 0.2 MiB + 窗口 2 MiB + 余量） |

- `MAX_QUEUE_TEXT_BYTES = 4 MiB`、`MAX_QUEUE_UNITS = 200_000`、`MAX_QUEUE_BLOCKS = 16`（写死）；
- 超限 → 立即返回当前已消费内容并置 `truncated: true`（强制翻页）；
- **块不可变**（text/三数组只读）；**消费即释放**：块被完全消费 → `byteView = null; text = ''; 三数组置空` 并从队列 shift；窗口 Buffer 不池化，最后引用释放后 GC；
- **v7 修正旧表述**：取消/异常**只销毁 staging**（§2.6 第 5 条），**不清空持久 cursor 队列**；只有 `closeTextCursor` / `closeTextSession` / LRU 淘汰 / session stale 才清持久 cursor 队列。

### 2.6 cursor generation + 原子提交协议（v7 核心）

**问题（v6）**：一次 read operation 边读取边直接修改持久 cursor，取消/晚到会污染 cursor 状态。

**协议（写死）**：

```
ReadCursor {
  cursorId, generation,                     // v7：generation 初始 0，失效即递增
  byteCursor, charCursor, lineCursor,       // 持久游标（仅原子提交更新）
  pendingBytes: Buffer | null,
  unitQueue: DecodedBlock[],                // 持久块队列（块不可变）
  queueBudget,                              // §2.5 预算累计
  pendingCR,                                // 跨窗口换行状态（顺序阅读）
  lockChain: Promise,                       // v7：per-cursor 串行锁
  lastAnchorRef, createdAt, lastUsedAt,
}
```

1. **generation + per-cursor 串行锁**：同 cursor 的 read operation 经 `lockChain` 串行；不同 cursor 并行。
2. **operation 开始**：记录 `{ cursorId, generation }`，把 byteCursor/charCursor/lineCursor/pendingBytes/队列引用/pendingCR **复制到本地 staging**（块不可变，staging 与 cursor 共享块引用是安全的；消费 = 记录队列前缀偏移）。
3. **fd 读取、解码、DecodedBlock 构建、结果准备全部写入 staging**，不直接修改 cursor。
4. **原子提交**（成功且 `operationId` 仍有效 && `cursor.generation === 开始时 generation`）才一次性提交：byteCursor、charCursor、lineCursor、pendingBytes、blockQueue（新增块入队/前缀消费）、pendingCR。
5. **取消、超时、异常、旧 operation 晚到**（generation 已变）→ 只销毁 staging（fd/decoder/timer/临时块引用），**不改变 cursor 任何字段**。
6. **generation 递增时机（使旧结果失效）**：closeTextCursor、seek（anchor/charOffset 跳转）、编码变化（session 重开）、session stale、文件变化恢复成功。
7. **operation finally 只清理本地 fd/decoder/timer/staging**；绝不触碰 cursor 队列。
8. **持久 cursor 队列只在以下时机清空**：`closeTextCursor`、`closeTextSession`、LRU 淘汰、session stale。

### 2.7 maxChars 软上限算法（v5 定案 + v7 code point 维度）

```
1. K = 最大前缀单元数使 Σ(unitCodePointStarts[i+1] - unitCodePointStarts[i]) ≤ maxChars
   （逐单元按已确定 codePointCount 求和，special=2）；
2. K ≥ 1 → 消费前 K 个；返回 code points = Σ（≤ maxChars，严格不超）；
3. K = 0 且单元存在（当前页尚未选择任何单元，首单元本身超额度）→ 唯一原子性软超限：消费 units[0]，
   单次软超限 ≤ 1（maxChars ≥ 1 且最大单元 codePointCount = 2）；
4. 除第 3 条外不得超额返回（两双输出 maxChars=2 → 返回 2 非 4）。
```
- **maxChars=1 不切断代理对**：K 按 code point 计数，单代理对单元 codePointCount=1 → 恰返回 1 个完整 code point（4 字节、2 code units）；
- **text 切片一律用 unitTextCodeUnitStarts**（code unit 维度），charOffset/column/进度用 unitCodePointStarts（code point 维度）。

---

## 三、跨窗口换行状态（pendingCR）

- 索引器状态机 `{ line, pendingCR, pendingLineCharOffset, pendingLineByteOffset }`；窗口尾 CR 暂不结行，下一窗口首 LF 合并 CRLF，否则前 CR 独立成行；EOF flush；
- 顺序阅读的 pendingCR 属于 cursor（随 cursor 原子提交，§2.6）；索引构建的 pendingCR 属于 indexTask；
- 换行识别/行/列/偏移消费 decoded-block 流（行首/列按 code point 维度，字节偏移经 unitByteEnds 链式映射，双输出单元锚点 = 单元源区间起点）；
- 双输出单元前中后 line/column/charOffset/byteOffset 精确断言。

---

## 四、检测算法（v5 定案）

BOM 定案 → 纯 ASCII 不竞争 → UTF-16 奇偶 NUL + oddTail → GB18030/Big5/SJIS 合法序列评分 → 分差 < 8 低置信度 + preview（单字符串，BOM 剥离）→ DECODE_FAILED。createTextSession 内执行；novel.encoding ≠ 'auto' 跳过。

---

## 五、createTextSession

```ts
createTextSession({ resourceRef: { resourceType, resourceId }, encoding?, expectedStorageBinding? })
  → { ok, sessionId, detected, candidates, fileInfo: { size }, encodingChangeToken? }
```
流程：validateSenderFrame + 参数校验 → getResourceById → 主进程独立 resolve → CAS（expectedStorageBinding 深比较）→ 扩展名白名单 → 建 session + fingerprint → session.encoding ≠ 资源持久化 encoding 时生成 encodingChangeToken。resolvedPath 永不返回。

---

## 六、anchor 服务端权威

- 对外 `TextAnchorRef = { anchorId, sessionId, line?, column? }`；anchorId = session 内单调编号；主进程 registry 存 `{ byteOffset, charOffset, line, column }`（charOffset 按 code point，byteOffset 经 unitByteEnds，双输出单元锚点 = 单元源区间起点）；
- readTextChunk 只接受 anchorId 或 charOffset（服务端索引重解）；客户端 byteOffset 忽略不 seek；编码切换后旧 anchor 随 session 失效，按百分比重映射；**seek/anchor 跳转使旧 cursor generation++ 失效（§2.6）**。

---

## 七、fingerprint 统一

- fingerprint 权威存于 session（size + mtimeMs）；每次 read/index/search 前主进程 fs.stat 比对 → FILE_CHANGED（响应附 recoveryToken，§10.5）；客户端不提交；头尾采样 SHA-256 列为后续增强；
- fingerprint=null（旧资源首次阅读）→ bootstrap 模式首次写入（§10.7）。

---

## 八、session / cursor / operation 状态（v7 重写）

```js
{
  sessionId, canonicalPath, encoding, fingerprint, stale: boolean,   // v7：stale 标记（§10.5）
  ownerFrameId, ownerWebContentsId,
  cursorRegistry: Map<cursorId, ReadCursor>,      // §2.6（generation + lockChain + 持久队列）
  foregroundOperations: Map<operationId, { type:'read'|'search'|'index', fd, decoder, timer, abortController, staging }>,
      // v7：staging = operation 本地副本（fd/decoder/timer 外的所有游标/队列状态）
  indexTask, indexSubscribers: Map<consumerId, AbortController>,
  activeFileHandles: Set<fd>, anchorRegistry,
  actionTokens: Map<token, { kind:'recovery'|'encoding-change', ownerSessionId, ownerFrameId, resourceId,
                              oldValue, newValue, canonicalPath, expiresAt, state:'issued'|'reserved'|'consumed' }>,
      // v7：state 三态（issued → reserved → consumed；失败回退 issued）
  lastUsedAt, openAt, idleTimer, closed,
}
```

并发规则（v6 定案 + v7 原子提交）：read 与 search 并行；同类新操作取消旧 operation（仅 staging，cursor 不受影响）；新 read 不误杀 indexTask；indexSubscribers 退订只移除自身；session close 才 abort 共享任务；旧 operation finally 只清理自己的 fd/decoder/timer/staging；LRU 跳过活动 session；**同 cursor 串行（lockChain）、不同 cursor 并行**。

---

## 九、已知字段校验（safePick 协议，v5 定案）

- `safePick`：getOwnPropertyDescriptors + Reflect.ownKeys，只接受可枚举自有 data property（accessor 拒绝且不调用）、原型 Object.prototype/null、危险键拒绝、symbol 拒绝；嵌套递归；getter 副作用 0 次测试；
- 逐字段规则：encoding 白名单回退 auto；readProgress clamp 0-100；数值字段有限非负整数上限；textFileFingerprint 严格两键（允许 null）；字符串 trim + 上限；tags 既有管线；metadata 递归 + 上限。

---

## 十、进度字段级持久化和 CAS（v7 重写：五模式字段变化矩阵 + token 修复）

### 10.1 接口（写死）

```ts
type ReadingMode = 'bootstrap' | 'normal-progress' | 'explicit-reset'
                 | 'file-change-recovery' | 'explicit-encoding-change'
type RecoveryAction = 'reset' | 'keep-percentage'      // v7 新增

updateNovelReadingState({
  resourceId: string,
  sessionId: string,                    // 必填
  mode: ReadingMode,                    // 枚举白名单
  patch: { readProgress?, currentPage?, currentChapter?, readTime?, totalWords?, totalChars? },  // 仅 6 数值
  expectedOldState: {                   // 完整 8 字段快照（6 数值 + encoding + textFileFingerprint，仅比较）
    readProgress, currentPage, currentChapter, readTime, totalWords, totalChars,
    encoding, textFileFingerprint,
  },
  sourceOpId: string,
  reset?: boolean,                      // 仅 explicit-reset
  recoveryToken?: string,               // 仅 file-change-recovery 必填
  recoveryAction?: RecoveryAction,      // v7 仅 file-change-recovery 必填；'reset' | 'keep-percentage'
  encodingChangeToken?: string,         // 仅 explicit-encoding-change 必填
})
getNovelReadingState({ resourceId })
```

### 10.2 校验（写死）

- patch 键 ⊆ 6 字段白名单；值有限非负整数（readProgress 0-100）；客户端不得提交 encoding/textFileFingerprint（忽略，服务端注入）；
- **file-change-recovery 模式下 patch 不得包含 readProgress**（服务端按 recoveryAction 决定结果；包含 → INVALID_INPUT）；
- expectedOldState 恰好 8 键、类型正确（fingerprint 允许 null）——缺/多/错类型 → INVALID_INPUT；所有模式必携完整快照；
- mode 白名单；reset 仅 explicit-reset；recoveryToken/recoveryAction 仅 file-change-recovery 必填（其他模式携带 → INVALID_INPUT）；encodingChangeToken 仅 explicit-encoding-change 必填；
- **token 类型不得混用或同时提交**：同时携带 recoveryToken 与 encodingChangeToken → INVALID_INPUT；token kind 与模式不符 → INVALID_INPUT；
- sourceOpId 幂等键 = `resourceId + ':' + sourceOpId`；**幂等缓存仅在事务提交成功后写入**（失败重试不命中缓存）。

### 10.3 五种模式字段变化矩阵（v7 核心，不可绕过）

| 模式 | fingerprint | encoding | readProgress | 其他数值字段 | 前置条件 |
|---|---|---|---|---|---|
| `bootstrap` | **仅当数据库 fingerprint=null 时采用 session fingerprint**；提交前**重新 fs.stat 验证 session 未变化**（stat === session.fingerprint，否则 FILE_CHANGED） | session 值 | 按 patch（首读从 0 起） | 按 patch | DB fingerprint=null 且 stat 一致 |
| `normal-progress` | **不变**（必须与 session 及数据库一致） | **不变**（必须与 session 及数据库一致；不同 → ENCODING_CHANGED） | **max 合并**（仅 fingerprint 相同允许） | 按 patch | 全一致 |
| `explicit-reset` | **不变（必须完全一致），绝不顺带采用新 fingerprint** | **不变（必须完全一致），绝不顺带采用新 encoding** | **归零**（允许降低） | 按 patch | 完全一致；冲突直接拒绝 |
| `file-change-recovery` | **仅允许 old fingerprint → token.newFingerprint** | **不得改变 encoding**（必须与数据库一致） | **服务端按 recoveryAction 决定**：reset → 0；keep-percentage → cur.readProgress；客户端 patch 不得含 readProgress | 按 patch | token 校验（§10.5） |
| `explicit-encoding-change` | **必须完全一致（不变）** | **仅允许 old encoding → token.newEncoding** | 按 patch（normal 语义 max） | 按 patch | token 校验 |

### 10.4 一次性 token（v7 修复）

`session.actionTokens: Map<token, { kind, ownerSessionId, ownerFrameId, resourceId, oldValue, newValue, canonicalPath, expiresAt, state: 'issued'|'reserved'|'consumed' }>`

| 属性 | recoveryToken | encodingChangeToken |
|---|---|---|
| 生成时机 | FILE_CHANGED 响应时（主进程 fs.stat 发现指纹变化；**session 标记 stale，保持旧 fingerprint**） | createTextSession 响应时（session.encoding ≠ 资源持久化 encoding） |
| 绑定 | oldFingerprint（stale session 保存的旧值）、**newFingerprint（新 fs.stat 值）**、canonicalPath 身份、resourceId、sessionId、owner、TTL 60s | oldEncoding（资源持久化值）、newEncoding（session 值）、同左 |
| 防并发 | **per-resource 串行 + state 三态**：issued（可被事务领取）→ reserved（事务进行中，其他提交看到 reserved → 冲突拒绝）→ consumed（提交成功后）；**UPDATE/提交失败 → 解除 reserved 回 issued，允许同一 sourceOpId 安全重试** | 同左 |
| 消费时机 | **仅数据库提交成功后置 consumed**；失败回滚不消费 | 同左 |

**v7 修复的死路**：stale session 保存的是旧 fingerprint，token.newFingerprint 是新 fs.stat 值——**禁止要求 token.newValue === session.fingerprint**（旧协议死路）。正确校验见 §10.5。

### 10.5 file-change-recovery 协议（v7 重写）

```
前置：session.stale = true（fs.stat 与 session.fingerprint 不符时标记）；
      stale session 禁止普通 read（返回 FILE_CHANGED + recoveryToken）与 normal-progress（拒绝）。

recovery 事务（单 IMMEDIATE）：
  token 领取：token 存在 && state==='issued' && 未过期 && ownerSessionId/ownerFrameId/resourceId/canonicalPath 匹配
    → state='reserved'（失败或并发 reserved → RECOVERY_TOKEN_INVALID / TOKEN_RESERVED）
  当前 stat（事务受控流程中重新 fs.stat，非事务外快照）：
    stat === token.newFingerprint → 继续；否则 → 旧 token 失效（state 回 issued 或删除）并签发新 token，
      返回 FILE_CHANGED + 新 token（文件再次变化）
  数据库当前 fingerprint === token.oldFingerprint（否则 READING_STATE_CONFLICT）
  expectedOldState.textFileFingerprint === token.oldFingerprint（否则 INVALID_INPUT/冲突）
  快照其余 7 字段比较（encoding 必须与数据库一致，不得改变）
  recoveryAction：reset → readProgress = 0；keep-percentage → readProgress = cur.readProgress（服务端决定）
  fingerprint = token.newFingerprint；encoding 不变（数据库值）
  UPDATE 提交成功 → token.state='consumed'
  成功后：关闭旧 stale session（含全部 cursor/anchor/actionTokens 清除）；前端重新创建绑定新 fingerprint 的 session
```

- **保持百分比语义**：readProgress 是字符偏移百分比——文件变化后按百分比重映射到新文件（§6 重映射规则），服务端把 cur.readProgress 原样保留（百分比语义不变）；
- 文件再次变化（stat ≠ newFingerprint）→ 旧 token 失效 + 签发新 token（携带在响应中）；
- 恢复成功后旧 session/cursor/anchor/其他 token 全部失效。

### 10.6 事务算法（写死，单 IMMEDIATE 事务，无 CAS 重试循环）

```
repo.update(resourceId, input) → 单 db.transaction（IMMEDIATE）：
  row = SELECT jsonData FROM novel WHERE id = ?            → 无行 RESOURCE_NOT_FOUND
  cur = parse(row.jsonData)
  按 §10.3 矩阵分支（bootstrap/normal-progress/explicit-reset/file-change-recovery/explicit-encoding-change）：
    前置条件 → 不符按矩阵返回（READING_STATE_CONFLICT + currentState / ENCODING_CHANGED /
                FILE_CHANGED + 新 token / RECOVERY_TOKEN_INVALID / ENCODING_CHANGE_TOKEN_INVALID / TOKEN_RESERVED）
    合并：只允许矩阵允许的字段变化（fingerprint/encoding 严格按矩阵）
  UPDATE novel SET jsonData = ?, timestamp = ? WHERE id = ?   （UPDATE 语义）
  提交成功 → 置 token.consumed（file-change-recovery / explicit-encoding-change）；
            → 幂等缓存写入（resourceId:sourceOpId → 最终响应）；
            → file-change-recovery 成功后关闭旧 stale session（§10.5）
  提交失败 → 回滚：token 解除 reserved 回 issued；幂等缓存不写入
```

- 读 → 校验 → 合并 → UPDATE → token 消费/幂等缓存写入全部在同一 IMMEDIATE 事务；无 CAS 重试循环；
- 冲突响应携带 currentState（8 字段）；normal-progress 冲突后前端刷新重试一次；**explicit-reset / file-change-recovery / explicit-encoding-change 冲突直接拒绝**；
- 同资源串行（per-resourceId chain + per-resource token 防并发）、不同资源并行。

### 10.7 测试（§15 #13）

bootstrap（fingerprint=null 首次保存 + stat 验证）；normal-progress（max + ENCODING_CHANGED）；explicit-reset（归零 + **不得顺带改 fingerprint/encoding** + 冲突直接拒绝）；file-change-recovery（**token 校验修复：stat === newFingerprint、DB fingerprint === oldFingerprint、expectedOldState fingerprint === oldFingerprint**；recoveryAction reset/keep-percentage 服务端决定；patch 含 readProgress → INVALID_INPUT；**文件再变 → 旧 token 失效 + 新 token**；**token reserved/consumed 状态机：并发提交 reserved 拒绝、UPDATE 失败解除 reserved 可重试、提交后 consumed**；恢复后旧 session/cursor/anchor/token 失效）；explicit-encoding-change（token 有效落库 / 无效拒绝 / fingerprint 不得改变 / 两 encoding session）；**token 混用或同时提交 → INVALID_INPUT**；幂等缓存仅在提交成功后写入；UPDATE 语义；并发收藏/Tag/归属/重绑定不丢失。

---

## 十一、元数据 UI 消费链（v5 定案）

- Novel +15 字段带 editType 经 ResourceMetadataForm 自动消费 → 编辑窗口/书系文件夹表单；详情面板新增条目（空值隐藏）；卡片不新增；
- 书系文件夹：复用扁平 author/publisher/series；前后端白名单同时加入 translator/publishDate/isbn/language/volume 五键（无 seriesInfo）；往返链零新代码；safePick 协议；往返测试。

---

## 十二、统一扩展名（v5 定案）

三清单单一来源 + 契约测试；MOBI/AZW/AZW3/DOC/DOCX/RTF 禁止进入文本 session。

---

## 十三、卷号自然排序（v5 定案）

parseVolume（阿拉伯 + 中文数字）→ 有效 > 空；数字升序；同数 `localeCompare(a,b,{numeric:true})`；番外介于有效卷后、空卷前；无法区分 → createdAt ASC → id ASC。

---

## 十四、统一 IPC 清单（9 通道，签名定稿）

| # | 通道 | 输入 | 返回 |
|---|---|---|---|
| 1 | `createTextSession` | `{ resourceRef, encoding?, expectedStorageBinding? }` | `{ ok, sessionId, detected, candidates, fileInfo:{size}, encodingChangeToken? }` |
| 2 | `closeTextSession` | `{ sessionId }` | `{ ok }` |
| 3 | `closeTextCursor` | `{ sessionId, cursorId }` | `{ ok }` |
| 4 | `cancelTextOperation` | `{ sessionId, operationId }` | `{ ok }` |
| 5 | `readTextChunk` | `{ sessionId, cursorId?, maxChars, anchorId?, charOffset?, operationId }` | `{ ok, text, startAnchorRef, endAnchorRef, truncated, cursorId, operationId, recoveryToken? }` |
| 6 | `buildTextIndex` | `{ sessionId, operationId }` | `{ ok, totalChars, lineCount, anchorCount, operationId }` / `{ ok:false, code:'FILE_TOO_LARGE', fallback:'sequential' }` |
| 7 | `searchText` | `{ sessionId, operationId, query, maxResults? }` | `{ ok, matches, truncated, operationId, recoveryToken? }` |
| 8 | `updateNovelReadingState` | `{ resourceId, sessionId, mode, patch, expectedOldState, sourceOpId, reset?, recoveryToken?, recoveryAction?, encodingChangeToken? }` | `{ ok }` / `{ ok:false, code, currentState?, recoveryToken? }` |
| 9 | `getNovelReadingState` | `{ resourceId }` | `{ ok, state }` |

六处一致：text-handlers.js / electron/preload.js / public/preload.js / src/global.d.ts / preload-contract.spec.ts / text-ipc.spec.ts。无 filePath、无 fingerprint 参数、无权威 byteOffset、无 expectedResourceVersion；错误响应不含完整路径。

---

## 十五、测试矩阵（精确统计：20 新增 + 1 修改；全部 :memory:/临时目录，禁真实 SaveData）

| # | 新增测试文件 | 覆盖点（v7 增补加粗） |
|---|---|---|
| 1 | `text-scan-units.spec.ts` | 5 编码单元边界；GB18030 四字节/0x80=€/0x7F；UTF-16 代理对；Big5 特殊表（四单元连续/混合/跨窗口/EOF → 最终文本 === 规范序列）；codePointCount 扫描时确定；无重复补偿；scanner O(n)；EOF fatal；无 Buffer.byteLength 路径 |
| 2 | `text-encoding.spec.ts` | 全编码解码正确性；fatal |
| 3 | `text-encoding-detect.spec.ts` | BOM；ASCII 不竞争；UTF-16 奇偶；歧义 low + preview；评分维度 |
| 4 | `text-feed-boundary.spec.ts` | 各编码跨块；**三套映射正确性（unitTextCodeUnitStarts/unitCodePointStarts/unitByteEnds 对齐）**；**UTF-8 emoji、UTF-16 surrogate pair、GB18030 增补字符位于分页边界**；**maxChars=1 不切断代理对**；**text.slice 用 code-unit 映射（代理对/组合序列不切断）**；**charOffset/column 用 code-point 映射**；**分页拼接 === 原文**；块级消费释放；内存预算超限 truncated；fd 总读 ≤ fileSize；scanner O(n)；每单元最多解码一次 |
| 5 | `text-chunk-reader.spec.ts` | **cursor 原子提交：取消发生在 fd.read 前/decode 中/提交前各阶段 → cursor 逐字段不变（快照比较）**；**旧 operation 晚到不能覆盖新 generation**；**同 cursor 并发调用串行（lockChain）**；**不同 cursor 并行**；**close cursor 后旧结果 → CURSOR_NOT_FOUND/CURSOR_STALE**；**seek/anchor 跳转、编码变化、session stale 使 generation++**；cursorId 续读；maxChars 修正（两/三双输出 × 1/2/3；软超限仅 K=0 且 ≤1）；向后翻页；降级顺序；byteOffset 忽略 |
| 6 | `text-index.spec.ts` | 行索引；pendingCR 跨窗口（4 编码）；双输出单元前中后 line/column/charOffset/byteOffset 精确断言；totalChars 完整累计；上限降级 |
| 7 | `text-search.spec.ts` | anchorRef 定位；搜索/预览消费同一 decoded-block 流；**搜索位置按 code point 维度**；truncated；中日文 |
| 8 | `text-session.spec.ts` | 伪造 anchorId/token；CAS；白名单（MOBI）；fd 清理；自动 stat；LRU；**actionTokens 生命周期（TTL 过期/owner 不符/state 三态）**；**stale session 禁止普通 read/normal-progress** |
| 9 | `text-ipc.spec.ts` | 9 通道校验；mode 白名单；reset 仅 explicit-reset；**recoveryAction 校验（仅 file-change-recovery 必填、枚举白名单）**；**file-change-recovery 模式下 patch 含 readProgress → INVALID_INPUT**；**token 混用/同时提交 → INVALID_INPUT**；fail-closed；sender/owner；脱敏；byteOffset 忽略；无 expectedResourceVersion；缺 expectedOldState/多键/错类型 → INVALID_INPUT |
| 10 | `novel-model-fields.spec.ts` | 字段往返；非法值回退；getter 0 次；原型污染；上限；fingerprint=null 合法 |
| 11 | `novel-fingerprint.spec.ts` | FILE_CHANGED（响应附 recoveryToken）；三选恢复；恢复后重开会话 |
| 12 | `reading-progress-saver.spec.ts` | 节流；串行；重试；flush；五模式分派（mode/recoveryAction 正确传递） |
| 13 | `reading-state-ipc.spec.ts` | **五模式字段变化矩阵全量断言（§10.3 逐格）**；bootstrap（fingerprint=null + stat 验证）；normal-progress（max + ENCODING_CHANGED）；explicit-reset（归零且 fingerprint/encoding 不变、冲突直接拒绝）；file-change-recovery（**token 校验修复协议、recoveryAction reset/keep-percentage、patch 无 readProgress、文件再变 → 旧 token 失效 + 新 token、reserved/consumed 状态机、UPDATE 失败解除 reserved 重试、提交后 consumed、恢复后旧 session/cursor/anchor/token 失效**）；explicit-encoding-change（token 有效/无效、fingerprint 不变）；token 混用拒绝；幂等缓存提交后写入；UPDATE 语义；并发收藏/Tag/归属/重绑定不丢失 |
| 14 | `reading-concurrency.spec.ts` | read vs indexTask；订阅退订；晚到（generation）；finally 清理 staging |
| 15 | `text-reader-component.spec.ts` | 分块渲染；编码菜单；错误展示（MOBI）；进度 emit（mode/recoveryAction 分派）；卸载 flush |
| 16 | `text-reader-newline.spec.ts` | 混合换行无双换行 |
| 17 | `novel-volume-sort.spec.ts` | §13 全规则 |
| 18 | `mobi-unsupported.spec.ts` | MOBI 等不进 session |
| 19 | `extension-contract.spec.ts` | 三清单一致 + 主进程副本深等 |
| 20 | `folder-metadata-whitelist.spec.ts` | 前后端白名单深等；5 新键；往返测试；safePick getter 0 次 |

修改（1 个）：`preload-contract.spec.ts`（9 通道三处契约一致，含 recoveryAction）。既有全量 149 文件 / 2997 passed 保持不降。

---

## 十六、实施文件清单、错误码、不做事项、命令、验收、分轮

### 16.1 文件清单（v7）

**新增（主进程）**：`electron/services/text-encoding.js`（scanEncodedUnits + BIG5_SPECIAL + BOM + 检测）；`electron/services/text-session-registry.js`（session/cursorRegistry + generation/lockChain/actionTokens 三态/anchorRegistry/__reset）；`electron/services/text-chunk-reader.js`（三映射 DecodedBlock 构建 + staging 原子提交 + 行索引 + 搜索 + 指纹 stat + 取消）；`electron/ipc/text-handlers.js`（9 通道）；`electron/database/reading-state-repository.js`（五模式矩阵 + 单事务 UPDATE + token reserved/consumed + 幂等缓存提交后写入）。

**新增（渲染进程）**：`src/types/textReading.ts`（含 DecodedBlock 三映射/ReadCursor/ReadingMode/RecoveryAction/ReadingStateInput）；`src/constants/novelExtensions.ts`；`src/utils/novelFieldSanitize.ts`；`src/composables/useTextReading.ts`（cursorId/generation 管理）；`src/composables/useReadingProgressSaver.ts`（五模式 + recoveryAction 分派 + token 回传）；`src/services/textReadingService.ts`；`src/components/TextEncodingPicker.vue`；`src/tests/helpers/text-encoding-fixtures.ts`（含 mock 双输出单元）；20 个新测试文件。

**修改**：`src/configs/resources/novel.ts`；`ResourcesDataBase.ts`（fromJSON 可选回调，默认不变）；`TextReader.vue`；`GenericResourceView.vue`（接线）；`DetailPanel.vue`（空值隐藏）；`ResourceFolderEditDialog.vue`（safePick）；`src/types/ResourceFolder.ts`（白名单 +5）；`resource-folder-repository.js`（白名单 +5 + safePick）；`electron/utils/constants.js`；`electron/preload.js` + `public/preload.js` + `src/global.d.ts`（9 通道含 recoveryAction）；`src/locales/*`（四语种，含五模式/恢复选项提示）；`electron/main.js`（挂载）；`preload-contract.spec.ts`；本报告 + `20-result.md`。

**明确不改**：sqlite.js 表结构、resource-table-map.js、migrations（无 008）、守卫层、MediaGroup/Category 模型、NovelManager 死代码、package.json（不改，不新增依赖）。

### 16.2 错误码（v7 增补）

`ENCODING_UNSUPPORTED` / `DECODE_FAILED` / `ENCODING_MISMATCH` / `FILE_NOT_FOUND` / `FILE_UNREADABLE` / `FILE_TOO_LARGE` / `FILE_CHANGED` / `INVALID_INPUT` / `RESOURCE_NOT_FOUND` / `STORAGE_STATE_CHANGED` / `UNSUPPORTED_FILE_TYPE` / `MOBI_UNSUPPORTED` / `SESSION_NOT_FOUND` / `SESSION_CLOSED` / `SESSION_STALE` / `SESSION_OWNER_MISMATCH` / `READ_CANCELLED` / `READING_STATE_CONFLICT` / `ENCODING_CHANGED` / `RECOVERY_TOKEN_INVALID` / `ENCODING_CHANGE_TOKEN_INVALID` / `TOKEN_RESERVED` / `CURSOR_NOT_FOUND` / `CURSOR_STALE` / `READ_FAILED` / `INTERNAL`

### 16.3 不做事项

不做完整国际化；不重构 EPUB 管线；不做 DOC/DOCX/RTF/HTML 内部渲染；MOBI/AZW/AZW3 不进入 TextDecoder；不做全文搜索数据库索引；不做 OCR/PDF 文本提取；不清理 NovelManager 死代码；不新增依赖、不改 package.json；不做文件写入/转码；不动其他资源模型；不建辅助表；不创建 seriesInfo；不做"解码后校正游标"路径；**不做消费路径的 `[...text]` 展开反推字节**。

### 16.4 自动化测试命令（实施轮如实记录）

```powershell
npm run test:run
npx tsc --noEmit --pretty false
npm run build
node --check electron/services/text-encoding.js
node --check electron/services/text-session-registry.js
node --check electron/services/text-chunk-reader.js
node --check electron/ipc/text-handlers.js
node --check electron/database/reading-state-repository.js
git diff --check
git rev-parse HEAD && git config --get remote.origin.pushurl && git config --get push.default
# 复核真实 SaveData/database.db SHA-256 实施前后一致
```

### 16.5 Windows Electron 手工验收

1. 夹具文件各编码打开显示正确；Big5 特殊字节显示规范组合序列（Ê̄ 等），非 PUA；
2. 无 BOM GB18030 候选预览 → 覆盖 → 重开生效（显式编码切换合法保存）；
3. **含 emoji/增补字符的 TXT 翻页：字符不被切断、进度百分比与字符计数正确**；
4. >5MB TXT 翻页流畅（cursor 续读、原子提交）、快速连续翻页后取消旧操作不破坏当前页；
5. 40% 进度 → 切编码 → 仍约 40%（旧 anchor 失效重映射）；
6. 阅读中修改文件 → "文件已变化"三选（从头开始/保持百分比）→ 恢复后新指纹生效（recoveryToken 流程）；恢复后再次修改文件 → 新 token 提示；
7. 移动硬盘守卫回归；进度持久化 + "从头阅读"显式重置；阅读中收藏/改标签不丢；
8. 四语种无 key 泄漏；MOBI 提示外部程序；混合换行无双换行；
9. 多窗口 owner 绑定生效；
10. 编辑窗口与书系文件夹表单可见全部元数据字段；保存重开数据仍在。

### 16.6 风险与分轮（v7 更新）

| 风险 | 等级 | 缓解 |
|---|---|---|
| 三套映射不一致（slice/进度/字节错位） | 高 | 构建期一次性对齐 + #4 专项（emoji/surrogate/GB18030 增补/双输出单元跨边界）；消费路径禁 `[...text]` |
| cursor 原子提交竞态 | 高 | generation + per-cursor 串行锁 + staging 全量复制 + 提交前双校验（operationId/generation）；#5 逐阶段取消快照测试 |
| token 重放/并发 | 中 | per-resource 串行 + state 三态（issued/reserved/consumed）+ 提交后消费 + 失败解除 reserved；#13 状态机测试 |
| file-change-recovery 文件再变 | 中 | 事务内重新 fs.stat === newFingerprint；不符 → 旧 token 失效 + 新 token |
| reading-state 并发 | 高 | 单 IMMEDIATE 事务 + 五模式矩阵前置条件 |
| getter 副作用 | 中 | safePick + sideEffect=0 |
| 白名单双份漂移 | 中 | 深等契约 + 往返测试 |
| tsc 历史错误 | 中 | 新代码零新增诊断 |

**分轮**：R1 编码引擎（scanEncodedUnits + Big5 兼容层 + 检测 + §15 #1-3）；R2 session/cursor/读取/索引（registry + cursor 原子提交 + 三映射 DecodedBlock + §15 #4-8）；R3 模型与 reading-state（字段 + sanitize + 五模式矩阵 repository + token 三态 + §15 #9-13）；R4 阅读器与书系（TextReader + 编码菜单 + 卷排序 + 扩展名 + 文件夹白名单 + §15 #14-20）；R5 全量验证（§16.4-16.5）+ `20-result.md`。

---

## 附：v6 → v7 修订对照

| 审查点 | v6 | v7 |
|---|---|---|
| 索引维度 | 单套 unitStarts（声称 code-point，实际与 JS string slice 的 code-unit 混用） | **三套紧凑映射**：unitTextCodeUnitStarts（slice）/ unitCodePointStarts（charCursor/column/maxChars/搜索/进度）/ unitByteEnds（字节）；累计规则（BMP +1/+1、增补 +2/+1、Big5 双输出按实际组合序列）；消费路径禁 `[...text]` 反推字节（§2.3） |
| 内存预算 | 两数组 ≈ 2.4 MiB → 总 ≤ 8.6 MiB | **三数组 = 12 B/单元 ≈ 2.4 MiB**；总预算 ≤ **9 MiB**（§2.5） |
| cursor 修改 | operation 边读边改持久 cursor | **generation + per-cursor 串行锁 + staging 原子提交**：读取/解码/构建全写 staging，成功且 operationId 有效且 generation 未变才一次性提交（byteCursor/charCursor/lineCursor/pendingBytes/队列/pendingCR）；取消/超时/异常/晚到只销毁 staging；generation++ 于 close/seek/编码变化/stale；持久队列仅 close 系列清空（§2.6） |
| 取消清理 | "取消/异常统一清空全部 cursor 块" | **删除该表述**：取消只清 staging；持久队列仅 closeTextCursor/closeTextSession/LRU/stale 清空（§2.5/§2.6） |
| recovery token | 要求 token.newValue === session.fingerprint（stale session 死路） | **修复**：session 保持旧 fingerprint 且标记 stale（禁 read/normal-progress）；token 绑定 old/new fingerprint + canonicalPath；事务受控流程重新 fs.stat === newFingerprint；DB fingerprint === old；expectedOldState fingerprint === old；满足后写入 new；成功后消费 token + 关闭旧 session；文件再变 → 旧 token 失效 + 新 token（§10.4-10.5） |
| recovery 进度 | 客户端 patch 可传进度 | **recoveryAction: 'reset' \| 'keep-percentage'** 服务端决定（0 / cur.readProgress）；file-change-recovery 模式 patch 不得含 readProgress（§10.1-10.2） |
| 五模式字段边界 | 语义描述 | **字段变化矩阵（§10.3）**：每模式 fingerprint/encoding/readProgress 允许/禁止逐格写死 |
| token 并发 | 单次消费标记 | **state 三态（issued/reserved/consumed）+ per-resource 串行**；提交前 reserved（并发拒绝）、提交后 consumed、失败解除 reserved 可重试；幂等缓存仅在提交成功后写入（§10.4/§10.6） |
| IPC | 8 通道无 recoveryAction | **9 通道**，updateNovelReadingState + `recoveryAction`（§14 #8） |
| 错误码 | 24 个 | **26 个**（+TOKEN_RESERVED、CURSOR_STALE）（§16.2） |
| 测试 | 20+1 | **20+1**（#4 三映射/emoji/surrogate/GB18030 增补跨边界、#5 原子提交逐阶段取消/generation/串行并行/stale、#9 recoveryAction/token 混用校验、#13 矩阵全量 + token 状态机）（§15） |
