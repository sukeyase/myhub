/**
 * ============================================================================
 * 文本分块阅读器 — 第 20 阶段 Round 2（Codex 验收修复版）
 * ============================================================================
 *
 * 窗口解码、DecodedBlock 构建、maxChars 分页、CRLF 跨窗口处理、
 * generation + staging 原子提交、流式索引与搜索。
 *
 * Codex 验收修复（2026-08-05）：
 * - readTextChunk 异步化 + 真实 per-cursor lockChain（withCursorLock）
 * - 权威锚点：startAnchor 读取前保存、endAnchor 消费后保存（不重复加 codePoints）
 * - staging 原子性：消费只记录 head 偏移与待移除块，成功提交后才释放旧块；
 *   失败只释放 staging 新建块，不得修改 cursor 原有块内容
 * - lineCursor/columnCursor/pendingCR 随真实解码单元推进（LF/CR/CRLF/增补/双输出）
 * - 操作在 fd 读前/读后/decode 后/提交前设取消检查点
 * - 跨窗口搜索：carryover 携带 code-point 长度、起始 charOffset、字节锚点映射、行列状态
 * - 真实索引：行锚点数组（有界 + 稀疏降级），提交到 session.indexTask，
 *   anchorCount 等于实际保存锚点数，locateIndexAnchor 可定位
 * - 完整 9MiB 预算估算（byteView + text UTF-16 + 三套 TypedArray + specialMask +
 *   pendingBytes + 块开销），超限不入队
 * ============================================================================
 */
'use strict'

const fs = require('fs')

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const WIN_BYTES = 128 * 1024
const MAX_QUEUE_TEXT_BYTES = 4 * 1024 * 1024
const MAX_QUEUE_UNITS = 200000
const MAX_QUEUE_BLOCKS = 16
const MAX_QUEUE_BUDGET = 9 * 1024 * 1024
const DEFAULT_MAX_CHARS = 2000
const DEFAULT_MAX_RESULTS = 20
const MAX_FILE_SIZE = 100 * 1024 * 1024
/** 索引锚点上限（内存预算约束；超限降级为稀疏采样） */
const MAX_INDEX_ANCHORS = 200000
/** 稀疏索引采样间隔（行） */
const SPARSE_INDEX_STRIDE = 100

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

function now() { return Date.now() }

let _blockIdCounter = 0
function nextBlockId() { return ++_blockIdCounter }

/** 测试 hook（证明 lockChain 串行/并行语义；生产为 null） */
let _testHook = null
function __setTestHook(fn) { _testHook = fn }
async function runTestHook(phase, cursorId) {
  if (_testHook) await _testHook({ phase, cursorId })
}

function makeError(code, msg) {
  const e = new Error(msg || code)
  e.code = code
  return e
}

// ---------------------------------------------------------------------------
// 取消检查点
// ---------------------------------------------------------------------------

/**
 * 操作存活检查：op 存在且未取消、未被替换/移除（身份一致）、
 * session 未关闭未 stale、cursor（如有）未关闭。
 * registry + opId 提供时执行身份检查：session.foregroundOperations.get(opId) === op。
 */
function assertOperationAlive(op, session, cursor, registry, opId) {
  if (!op || op.cancelled) throw makeError('READ_CANCELLED', '操作已取消')
  if (registry && opId) {
    const current = registry.getOperation(session ? session.sessionId : null, opId)
    if (current !== op) throw makeError('READ_CANCELLED', '操作已被替换或移除')
  }
  if (!session || session.closed) throw makeError('SESSION_CLOSED', '会话已关闭')
  if (session.stale) throw staleError(registry, session.sessionId)
  if (cursor && cursor.closed) throw makeError('CURSOR_STALE', 'cursor 已关闭')
}

/**
 * 构造 SESSION_STALE 错误并附加 recoveryToken（v7 §14：read/search 响应携带 recoveryToken）。
 * token 取 session.actionTokens 中最早一个 issued 的 recovery 类 token
 * （checkFingerprint 发现变化时已签发并存入）。
 */
function staleError(sessionRegistry, sessionId) {
  const err = makeError('SESSION_STALE', '会话已过期（文件已更改）')
  try {
    const session = sessionRegistry && sessionRegistry.getSession
      ? sessionRegistry.getSession(sessionId)
      : null
    if (session && session.actionTokens && typeof session.actionTokens.forEach === 'function') {
      session.actionTokens.forEach((info, tok) => {
        if (!err.recoveryToken && info && info.kind === 'recovery' && info.state === 'issued') {
          err.recoveryToken = tok
        }
      })
    }
  } catch (_) { /* 附加 token 失败不影响 SESSION_STALE 语义 */ }
  return err
}

// ---------------------------------------------------------------------------
// DecodedBlock 构建
// ---------------------------------------------------------------------------

function buildDecodedBlock(buffer, encoding, byteOffset, textEncoding) {
  if (buffer.length === 0) return { block: null, incomplete: null }
  const scan = textEncoding.scanEncodedUnits(buffer, encoding, { final: false })
  if (scan.failed) throw makeError('DECODE_FAILED', '解码失败：非法序列')
  const incomplete = scan.incomplete || null
  if (scan.units.length === 0) {
    return { block: null, incomplete }
  }
  const out = textEncoding.decodeEncodedUnits(scan.units, buffer, encoding)
  const block = {
    blockId: nextBlockId(),
    byteStart: byteOffset,
    byteEnd: byteOffset + buffer.length,
    byteView: buffer,
    text: out.text,
    unitTextCodeUnitStarts: out.codeUnitStarts,
    unitCodePointStarts: out.codePointStarts,
    unitByteEnds: out.byteEnds,
    unitCount: out.unitCount,
    specialMask: null,
    queueUnits: out.unitCount,
  }
  return { block, incomplete }
}

// ---------------------------------------------------------------------------
// 窗口读取（异步）
// ---------------------------------------------------------------------------

async function readWindowAsync(fh, position, pendingBytes) {
  const buf = Buffer.alloc(WIN_BYTES)
  let result
  try {
    result = await fh.read(buf, 0, WIN_BYTES, position)
  } catch (e) {
    throw makeError('FILE_UNREADABLE', '文件读取失败')
  }
  const bytesRead = result.bytesRead
  const chunk = bytesRead < WIN_BYTES ? buf.subarray(0, bytesRead) : buf
  const window = pendingBytes && pendingBytes.length > 0
    ? Buffer.concat([pendingBytes, chunk])
    : Buffer.from(chunk)
  return {
    buffer: window,
    bytesRead,
    eof: bytesRead < WIN_BYTES,
  }
}

// ---------------------------------------------------------------------------
// maxChars 算法（v7 §2.7）
// ---------------------------------------------------------------------------

/**
 * 选择 ≤ maxChars 个 code point 的前缀。
 * allowSoftOver：仅当本页尚未消费任何单元（codePoints === 0）时允许
 * Big5 双输出软超限（K=0 且首单元超额度 → 消费 1 单元）。
 * 已消费过普通字符后（allowSoftOver=false），首单元超额度 → 返回 { k:0, blocked:true }，
 * 由调用方结束本页（剩余留给下一页，保证普通单元结果严格不超过 maxChars）。
 */
function selectMaxChars(blocks, headBlockIndex, headUnitIndex, maxChars, allowSoftOver) {
  if (blocks.length === 0) return { k: 0, codePoints: 0, text: '' }
  let remaining = maxChars
  let totalUnits = 0
  const textParts = []
  for (let bi = headBlockIndex; bi < blocks.length; bi++) {
    const block = blocks[bi]
    if (!block || block.unitCount === 0) continue
    const startUnit = bi === headBlockIndex ? headUnitIndex : 0
    for (let ui = startUnit; ui < block.unitCount; ui++) {
      const cpCount = block.unitCodePointStarts[ui + 1] - block.unitCodePointStarts[ui]
      if (totalUnits === 0 && cpCount > maxChars && maxChars >= 1) {
        if (allowSoftOver) {
          // 唯一原子性软超限：本页尚未消费任何单元
          const cuStart = block.unitTextCodeUnitStarts[ui]
          const cuEnd = block.unitTextCodeUnitStarts[ui + 1]
          return { k: 1, codePoints: cpCount, text: block.text.slice(cuStart, cuEnd), softOver: true }
        }
        // 本页已消费过：不软超限，剩余留给下一页
        return { k: 0, codePoints: 0, text: '', blocked: true }
      }
      if (cpCount > remaining) {
        return { k: totalUnits, codePoints: maxChars - remaining, text: textParts.join('') }
      }
      const cuStart = block.unitTextCodeUnitStarts[ui]
      const cuEnd = block.unitTextCodeUnitStarts[ui + 1]
      textParts.push(block.text.slice(cuStart, cuEnd))
      remaining -= cpCount
      totalUnits += 1
    }
  }
  return { k: totalUnits, codePoints: maxChars - remaining, text: textParts.join(''), exhausted: true }
}

// ---------------------------------------------------------------------------
// Staging 创建与推进（原子性修复）
// ---------------------------------------------------------------------------

function createStaging(session, cursor) {
  return {
    sessionId: cursor.sessionId,
    cursorId: cursor.cursorId,
    generation: cursor.generation,
    byteCursor: cursor.byteCursor,
    charCursor: cursor.charCursor,
    lineCursor: cursor.lineCursor,
    columnCursor: cursor.columnCursor,
    readPos: cursor.readPos,
    pendingBytes: cursor.pendingBytes ? Buffer.from(cursor.pendingBytes) : null,
    unitQueue: cursor.unitQueue.slice(), // 数组副本；块对象共享（不可变，不释放）
    headUnitIndex: cursor.headUnitIndex,
    headBlockIndex: cursor.headBlockIndex,
    pendingCR: cursor.pendingCR,
    queueBudget: cursor.queueBudget,
    releasedBlocks: [], // staging 视角已消费的旧块（提交成功后释放）
    newBlocks: [],      // staging 期间新建的块（提交失败时释放）
  }
}

/**
 * 推进 staging 消费 k 个单元。
 * 只记录 head 偏移与待移除块（releasedBlocks），绝不修改块内容。
 */
function advanceStagingByUnits(staging, k) {
  let remaining = k
  while (remaining > 0 && staging.headBlockIndex < staging.unitQueue.length) {
    const block = staging.unitQueue[staging.headBlockIndex]
    const startUnit = staging.headUnitIndex
    const available = block.unitCount - startUnit
    if (remaining >= available) {
      remaining -= available
      staging.byteCursor = block.byteStart + block.unitByteEnds[block.unitCount - 1]
      staging.charCursor += block.unitCodePointStarts[block.unitCount] - block.unitCodePointStarts[startUnit]
      staging.releasedBlocks.push(block)
      staging.unitQueue.splice(staging.headBlockIndex, 1)
      staging.headBlockIndex = 0
      staging.headUnitIndex = 0
    } else {
      const lastUnit = startUnit + remaining - 1
      staging.byteCursor = block.byteStart + block.unitByteEnds[lastUnit]
      staging.charCursor += block.unitCodePointStarts[lastUnit + 1] - block.unitCodePointStarts[startUnit]
      staging.headUnitIndex = lastUnit + 1
      remaining = 0
    }
  }
}

/** 释放块内存引用（仅用于：提交成功后已移出持久队列的旧块、或提交失败的新建块） */
function releaseBlock(block) {
  if (block) {
    block.byteView = null
    block.text = ''
  }
}

/**
 * 按真实解码文本推进 lineCursor/columnCursor/pendingCR。
 * 逐 code point 状态机：CRLF 合并（line+1, column=1）、独立 CR（line+1）、LF（line+1）。
 */
function advanceLineColumnState(state, text) {
  let { line, column, pendingCR } = state
  for (const ch of text) {
    if (pendingCR) {
      pendingCR = false
      if (ch === '\n') { line += 1; column = 1; continue }
      line += 1
      column = 1
    }
    if (ch === '\r') { pendingCR = true; continue }
    if (ch === '\n') { line += 1; column = 1; continue }
    column += 1
  }
  return { line, column, pendingCR }
}

// ---------------------------------------------------------------------------
// 完整内存预算（v7 §2.5：byteView + text + 三套 TypedArray + mask + 块开销）
// ---------------------------------------------------------------------------

function estimateBlockBytes(block) {
  let bytes = 0
  if (!block) return 0
  bytes += block.byteView ? block.byteView.length : 0
  bytes += block.text ? block.text.length * 2 : 0
  bytes += block.unitCount * 12 // 三套 Uint32Array
  bytes += block.specialMask ? block.specialMask.length : 0
  bytes += 64 // 块对象开销
  return bytes
}

function estimateQueueBudget(staging) {
  let bytes = 0
  for (const b of staging.unitQueue) bytes += estimateBlockBytes(b)
  if (staging.pendingBytes) bytes += staging.pendingBytes.length
  return bytes
}

// ---------------------------------------------------------------------------
// 原子提交（v7 §2.6）
// ---------------------------------------------------------------------------

/**
 * 提交：op 有效且未取消、session/cursor 未关闭、generation 未变 → 一次性写入 cursor。
 * 提交后调用方负责释放 staging.releasedBlocks（已不在 cursor 队列）。
 */
function tryCommit(cursor, op, session, staging, opRegistry, opId) {
  if (!op || op.cancelled) return false
  if (opRegistry && opId && opRegistry.get(opId) !== op) return false // 身份检查：被替换/移除不得提交
  if (!session || session.closed) return false
  if (cursor.closed) return false
  if (cursor.generation !== staging.generation) return false
  cursor.byteCursor = staging.byteCursor
  cursor.charCursor = staging.charCursor
  cursor.lineCursor = staging.lineCursor
  cursor.columnCursor = staging.columnCursor
  cursor.readPos = staging.readPos
  cursor.pendingBytes = staging.pendingBytes
  cursor.pendingCR = staging.pendingCR
  cursor.queueBudget = staging.queueBudget
  cursor.unitQueue = staging.unitQueue
  cursor.headBlockIndex = staging.headBlockIndex
  cursor.headUnitIndex = staging.headUnitIndex
  cursor.lastUsedAt = now()
  return true
}

// ---------------------------------------------------------------------------
// readTextChunk（异步 + 真实 lockChain）
// ---------------------------------------------------------------------------

/**
 * 读取一页。经 cursor.lockChain 串行。
 * 锚点：startAnchor = 读取前 staging 起点；endAnchor = 消费后终点（不重复加）。
 */
function readTextChunk(sessionRegistry, textEncoding, opts) {
  const { sessionId, cursorId, maxChars = DEFAULT_MAX_CHARS, operationId } = opts
  return sessionRegistry.withCursorLock(sessionId, cursorId, async () => {
    const { session, cursor } = sessionRegistry.requireCursor(sessionId, cursorId)
    if (!operationId) throw makeError('INVALID_INPUT', '缺少 operationId')
    if (typeof maxChars !== 'number' || !Number.isInteger(maxChars) || maxChars < 1 || !Number.isFinite(maxChars)) {
      throw makeError('INVALID_INPUT', 'maxChars 必须为正整数')
    }
    const op = sessionRegistry.getOperation(sessionId, operationId)
    assertOperationAlive(op, session, cursor, sessionRegistry, operationId)

    // 读取前重新校验文件身份
    const fpBefore = sessionRegistry.checkFingerprint(sessionId)
    if (fpBefore && fpBefore.code === 'FILE_CHANGED') {
      throw staleError(sessionRegistry, sessionId)
    }

    // 创建 staging（块引用共享但绝不修改块内容）
    const staging = createStaging(session, cursor)

    // 权威起点锚点（读取前）
    const startAnchorData = {
      byteOffset: staging.byteCursor,
      charOffset: staging.charCursor,
      line: staging.lineCursor,
      column: staging.columnCursor,
    }

    const textParts = []
    let codePoints = 0
    let truncated = false
    let fh = null

    try {
      // 主循环：整个调用累计 codePoints；每次选择用 remainingChars = maxChars - codePoints
      for (;;) {
        // 检查点：decode/读前
        assertOperationAlive(op, session, cursor, sessionRegistry, operationId)
        const remainingChars = maxChars - codePoints
        if (remainingChars <= 0) break // maxChars 已满，立即停止
        const sel = selectMaxChars(
          staging.unitQueue,
          staging.headBlockIndex,
          staging.headUnitIndex,
          remainingChars,
          codePoints === 0 // 软超限仅允许本页首个选择
        )
        if (sel.k > 0) {
          codePoints += sel.codePoints
          textParts.push(sel.text)
          advanceStagingByUnits(staging, sel.k)
          if (!sel.exhausted) {
            truncated = true
            break // 队列仍有未消费单元 → 本次返回
          }
          // exhausted：队列已空但 maxChars 未满 → 继续读文件
          if (staging.eof) break
          continue
        }
        if (sel.blocked) {
          // 已消费过普通字符后遇超大单元（Big5 双输出 > remaining）→ 本页结束，剩余留给下一页
          truncated = true
          break
        }
        // 队列空 → 读窗口
        if (staging.eof) break
        if (!fh) fh = await sessionRegistry.openFileHandleAsync(sessionId, op)
        // 检查点：fd 读取前
        assertOperationAlive(op, session, cursor, sessionRegistry, operationId)
        await runTestHook('before-read', cursor.cursorId)
        const win = await readWindowAsync(fh, staging.readPos, staging.pendingBytes)
        // 检查点：fd 读取后
        assertOperationAlive(op, session, cursor, sessionRegistry, operationId)
        staging.readPos += win.bytesRead
        staging.pendingBytes = null
        staging.eof = win.eof
        // 检查点：decode 前
        assertOperationAlive(op, session, cursor, sessionRegistry, operationId)
        const { block, incomplete } = buildDecodedBlock(win.buffer, cursor.encoding, staging.byteCursor, textEncoding)
        if (staging.eof && incomplete) {
          throw makeError('DECODE_FAILED', '解码失败：文件末尾存在残缺序列')
        }
        staging.pendingBytes = incomplete
        if (block) {
          // 完整预算估算：超限则本块不入队，直接消费后丢弃（强制翻页）
          const projected = estimateQueueBudget(staging) + estimateBlockBytes(block)
          if (projected > MAX_QUEUE_BUDGET) {
            truncated = true
            // 直接消费本块（用 remainingChars），消费后丢弃
            const selTmp = selectMaxChars([block], 0, 0, remainingChars, codePoints === 0)
            if (selTmp.k > 0) {
              codePoints += selTmp.codePoints
              textParts.push(selTmp.text)
              staging.byteCursor = block.byteStart + block.unitByteEnds[selTmp.k - 1]
              staging.charCursor += block.unitCodePointStarts[selTmp.k] - block.unitCodePointStarts[0]
            }
            releaseBlock(block)
            truncated = true
            break
          }
          staging.unitQueue.push(block)
          staging.newBlocks.push(block)
        }
        // EOF 且无块 → 结束；EOF 且有块 → 循环顶部用 remainingChars 消费
        if (staging.eof && !block) break
      }
    } finally {
      if (fh) await sessionRegistry.closeFileHandleAsync(op)
    }

    // 提交前：重新校验文件身份（读取期间变化 → 不提交）
    const fpCommit = sessionRegistry.checkFingerprint(sessionId)
    if (fpCommit && fpCommit.code === 'FILE_CHANGED') {
      throw staleError(sessionRegistry, sessionId)
    }
    // 检查点：原子提交前
    assertOperationAlive(op, session, cursor, sessionRegistry, operationId)

    // 按真实解码文本推进 line/column/pendingCR
    const consumedText = textParts.join('')
    const lc = advanceLineColumnState(
      { line: staging.lineCursor, column: staging.columnCursor, pendingCR: staging.pendingCR === true },
      consumedText
    )
    staging.lineCursor = lc.line
    staging.columnCursor = lc.column
    staging.pendingCR = lc.pendingCR ? true : null

    // 权威终点锚点（消费后）
    const endAnchorData = {
      byteOffset: staging.byteCursor,
      charOffset: staging.charCursor,
      line: staging.lineCursor,
      column: staging.columnCursor,
    }

    // 原子提交
    const committed = tryCommit(cursor, op, session, staging, session.foregroundOperations, operationId)
    if (!committed) {
      // 失败：只释放 staging 新建块；releasedBlocks 中的旧块仍属 cursor，不动
      for (const b of staging.newBlocks) releaseBlock(b)
      throw makeError('READ_CANCELLED', '操作已取消或过期')
    }
    // 提交成功：释放已移出持久队列的旧块
    for (const b of staging.releasedBlocks) releaseBlock(b)

    const startAnchor = sessionRegistry.allocateAnchor(sessionId, startAnchorData)
    const endAnchor = sessionRegistry.allocateAnchor(sessionId, endAnchorData)

    return {
      ok: true,
      text: consumedText,
      startAnchorRef: { anchorId: startAnchor.anchorId, sessionId },
      endAnchorRef: { anchorId: endAnchor.anchorId, sessionId },
      truncated,
      cursorId,
      operationId,
    }
  })
}

// ---------------------------------------------------------------------------
// 真实文本索引（行锚点，有界 + 稀疏降级）
// ---------------------------------------------------------------------------

/**
 * 流式构建行锚点索引并提交到 session.indexTask。
 * 锚点 = 每行首个字符的 { line, charOffset, byteOffset }（Big5 双输出单元按单元字节起点）。
 * 内存预算：MAX_INDEX_ANCHORS 上限，超限降级为每 SPARSE_INDEX_STRIDE 行采样。
 */
async function buildTextIndex(sessionRegistry, textEncoding, opts) {
  const { sessionId, operationId } = opts
  const session = sessionRegistry.requireSession(sessionId)
  if (session.stale) throw staleError(sessionRegistry, sessionId)

  const fpBefore = sessionRegistry.checkFingerprint(sessionId)
  if (fpBefore && fpBefore.code === 'FILE_CHANGED') {
    throw staleError(sessionRegistry, sessionId)
  }

  const op = sessionRegistry.getOperation(sessionId, operationId)
  assertOperationAlive(op, session, null, sessionRegistry, operationId)

  const stat = sessionRegistry.statFile(session.canonicalPath)
  if (stat.size > MAX_FILE_SIZE) {
    return { ok: false, code: 'FILE_TOO_LARGE', fallback: 'sequential' }
  }

  let fh = null
  const anchors = []
  let totalChars = 0
  let pendingCR = false
  let line = 1 // 当前行号（1-based）
  let needAnchor = true // 下一个字符是行起点（首行起点）
  let pendingBytes = null
  let readPos = session.bomLength || 0
  let sparse = false
  let windowCharBase = 0 // 本窗口起点的全局 charOffset

  const pushAnchor = (lineNo, charOffset, byteOffset) => {
    if (anchors.length >= MAX_INDEX_ANCHORS) {
      if (!sparse) {
        sparse = true
        anchors.length = 0 // 降级：只保留每 SPARSE_INDEX_STRIDE 行一个锚点
      }
      if (lineNo % SPARSE_INDEX_STRIDE === 0) {
        anchors.push({ line: lineNo, charOffset, byteOffset })
      }
      return
    }
    anchors.push({ line: lineNo, charOffset, byteOffset })
  }

  try {
    fh = await sessionRegistry.openFileHandleAsync(sessionId, op)
    for (;;) {
      assertOperationAlive(op, session, null, sessionRegistry, operationId)
      const pendingLen = pendingBytes ? pendingBytes.length : 0
      const readPosBefore = readPos
      const win = await readWindowAsync(fh, readPos, pendingBytes)
      readPos += win.bytesRead
      pendingBytes = null
      if (win.buffer.length === 0) break

      const scan = textEncoding.scanEncodedUnits(win.buffer, session.encoding, { final: win.eof })
      if (scan.failed) throw makeError('DECODE_FAILED', '解码失败')
      if (scan.incomplete && !win.eof) pendingBytes = scan.incomplete
      if (scan.units.length === 0) {
        if (win.eof) break
        continue
      }

      const out = textEncoding.decodeEncodedUnits(scan.units, win.buffer, session.encoding)
      const windowByteStart = readPosBefore - pendingLen
      for (let ui = 0; ui < out.unitCount; ui++) {
        const frag = out.text.slice(out.codeUnitStarts[ui], out.codeUnitStarts[ui + 1])
        const fragCps = [...frag]
        const unitByteStart = windowByteStart + (ui === 0 ? 0 : out.byteEnds[ui - 1])
        const unitCharStart = out.codePointStarts[ui]
        for (let ci = 0; ci < fragCps.length; ci++) {
          const ch = fragCps[ci]
          const charOffset = windowCharBase + unitCharStart + ci
          // 行起点锚点（行首字符；Big5 双输出单元按单元字节起点）
          if (needAnchor) {
            pushAnchor(line, charOffset, unitByteStart)
            needAnchor = false
          }
          // 换行状态机（pendingCR 跨窗口；CRLF 合并）
          if (pendingCR) {
            pendingCR = false
            if (ch === '\n') { line += 1; needAnchor = true; continue }
            line += 1
            needAnchor = true
          }
          if (ch === '\r') { pendingCR = true; continue }
          if (ch === '\n') { line += 1; needAnchor = true; continue }
        }
      }
      windowCharBase += out.codePointStarts[out.unitCount]
      totalChars = windowCharBase
      if (win.eof) break
    }
    // EOF：pendingCR flush（独立 CR 换行，不产生新行锚点）
    if (pendingCR) {
      line += 1
      needAnchor = true
    }
  } finally {
    if (fh) await sessionRegistry.closeFileHandleAsync(op)
  }

  // lineCount = 已开始的行数；末尾 needAnchor（以换行结尾）不计空行
  const lineCount = line - (needAnchor ? 1 : 0)

  // 提交前重新校验 + 检查点
  const fpCommit = sessionRegistry.checkFingerprint(sessionId)
  if (fpCommit && fpCommit.code === 'FILE_CHANGED') {
    throw staleError(sessionRegistry, sessionId)
  }
  assertOperationAlive(op, session, null, sessionRegistry, operationId)

  // 提交索引到 session.indexTask（原子替换，取消/失败不提交）
  const indexTask = {
    anchors,
    totalChars,
    lineCount,
    sparse,
    anchorCount: anchors.length,
    aborted: false,
  }
  session.indexTask = indexTask

  return {
    ok: true,
    totalChars,
    lineCount,
    anchorCount: anchors.length,
    sparse,
    operationId,
  }
}

/**
 * 通过行号或 charOffset 定位最近行锚点（服务端权威）。
 * opts: { line } 或 { charOffset } → { ok, anchor: { line, charOffset, byteOffset }, totalChars, lineCount }
 */
function locateIndexAnchor(sessionRegistry, sessionId, opts) {
  const session = sessionRegistry.getSession(sessionId)
  if (!session || !session.indexTask) {
    throw makeError('SESSION_NOT_FOUND', '索引不存在')
  }
  const task = session.indexTask
  const anchors = task.anchors
  if (anchors.length === 0) {
    return { ok: true, anchor: { line: 1, charOffset: 0, byteOffset: 0 }, totalChars: task.totalChars, lineCount: task.lineCount }
  }
  let target = null
  if (opts && typeof opts.line === 'number') {
    target = opts.line
  } else if (opts && typeof opts.charOffset === 'number') {
    target = opts.charOffset
  }
  if (target === null) throw makeError('INVALID_INPUT', '需要 line 或 charOffset')
  const key = (a) => (opts && typeof opts.line === 'number' ? a.line : a.charOffset)
  // 二分最近 ≤ target 的锚点
  let lo = 0
  let hi = anchors.length - 1
  let best = anchors[0]
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (key(anchors[mid]) <= target) {
      best = anchors[mid]
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return {
    ok: true,
    anchor: { line: best.line, charOffset: best.charOffset, byteOffset: best.byteOffset },
    totalChars: task.totalChars,
    lineCount: task.lineCount,
  }
}

// ---------------------------------------------------------------------------
// 跨窗口搜索（carryover 携带完整锚点信息）
// ---------------------------------------------------------------------------

/** 统计前缀 [0, pos) 的行列状态（pos 为 code-unit 索引，前缀可为跨窗口拼接文本） */
function lineColumnAt(state, prefix) {
  return advanceLineColumnState(state, prefix)
}

/**
 * 流式搜索。carryover 携带：code-point 长度、起始 charOffset、每 code point 字节锚点、
 * 起点行列状态。每个结果返回权威 anchorRef（registry 保存 byteOffset/charOffset/line/column）。
 */
async function searchText(sessionRegistry, textEncoding, opts) {
  const { sessionId, operationId, query, maxResults = DEFAULT_MAX_RESULTS } = opts
  const session = sessionRegistry.requireSession(sessionId)
  if (session.stale) throw staleError(sessionRegistry, sessionId)
  if (!query || typeof query !== 'string' || query.length === 0) {
    throw makeError('INVALID_INPUT', '缺少搜索词')
  }

  const fpBefore = sessionRegistry.checkFingerprint(sessionId)
  if (fpBefore && fpBefore.code === 'FILE_CHANGED') {
    throw staleError(sessionRegistry, sessionId)
  }

  const op = sessionRegistry.getOperation(sessionId, operationId)
  assertOperationAlive(op, session, null, sessionRegistry, operationId)

  let fh = null
  const matches = []
  let truncated = false
  let pendingBytes = null
  let readPos = session.bomLength || 0
  // carryover：上一窗口尾部 k 个 code points 的完整锚点信息
  let carryover = {
    text: '',
    byteOffsets: [],
    startCharOffset: 0,
    state: { line: 1, column: 1, pendingCR: false },
  }

  try {
    fh = await sessionRegistry.openFileHandleAsync(sessionId, op)
    for (;;) {
      assertOperationAlive(op, session, null, sessionRegistry, operationId)
      const pendingLen = pendingBytes ? pendingBytes.length : 0
      const readPosBefore = readPos
      const win = await readWindowAsync(fh, readPos, pendingBytes)
      readPos += win.bytesRead
      pendingBytes = null
      if (win.buffer.length === 0) break

      const scan = textEncoding.scanEncodedUnits(win.buffer, session.encoding, { final: win.eof })
      if (scan.failed) throw makeError('DECODE_FAILED', '解码失败')
      if (scan.incomplete && !win.eof) pendingBytes = scan.incomplete
      if (scan.units.length === 0) {
        if (win.eof) break
        continue
      }

      const out = textEncoding.decodeEncodedUnits(scan.units, win.buffer, session.encoding)
      // 本窗口内容相对文件的字节起点（pending 在窗口前部，其起点 = 读前 readPos - pendingLen）
      const windowByteStart = readPosBefore - pendingLen
      const fullText = carryover.text + out.text
      const fullTextCharBase = carryover.startCharOffset

      // 窗口起点状态 = carryover 起点状态
      const winState = carryover.state

      // 匹配循环
      let searchIdx = 0
      while (matches.length < maxResults) {
        const pos = fullText.indexOf(query, searchIdx)
        if (pos === -1) break
        // 禁止重新报告完全位于旧 carryover 中的匹配（防窗口划分导致重复）
        if (pos + query.length <= carryover.text.length) {
          searchIdx = pos + query.length
          continue
        }
        // 逻辑 charOffset：前缀 code point 数（禁止用 code-unit 长度）
        const cpPrefix = [...fullText.slice(0, pos)].length
        const charOffset = fullTextCharBase + cpPrefix
        // 字节锚点
        let byteOffset
        if (pos < carryover.text.length) {
          const cpInCarry = [...carryover.text.slice(0, pos)].length
          byteOffset = carryover.byteOffsets[cpInCarry]
        } else {
          const localPos = pos - carryover.text.length
          const cpInWin = [...out.text.slice(0, localPos)].length
          // 二分定位单元：最大的 i 使 codeUnitStarts[i] ≤ localPos
          let lo = 0
          let hi = out.unitCount - 1
          let unitIdx = 0
          while (lo <= hi) {
            const mid = (lo + hi) >> 1
            if (out.codeUnitStarts[mid] <= localPos) { unitIdx = mid; lo = mid + 1 } else { hi = mid - 1 }
          }
          byteOffset = windowByteStart + (unitIdx === 0 ? 0 : out.byteEnds[unitIdx - 1])
        }
        // 行/列：窗口起点状态 + 前缀扫描
        const lc = lineColumnAt(winState, fullText.slice(0, pos))
        const anchorId = sessionRegistry.allocateAnchor(sessionId, {
          byteOffset,
          charOffset,
          line: lc.line,
          column: lc.column,
        }).anchorId
        matches.push({
          text: query,
          charOffset,
          line: lc.line,
          column: lc.column,
          anchorRef: { anchorId, sessionId },
        })
        searchIdx = pos + query.length
      }

      // 更新窗口终点状态（统计 out.text）
      const endState = advanceLineColumnState(winState, out.text)
      void endState

      // 裁剪 carryover：保留尾部 k = queryCodePointCount-1 个 code points
      // （query.length 是 UTF-16 code units，不得用于逻辑字符计数——
      //   单 emoji 查询 length=2 会错误保留 1 个 cp 导致重复报告）
      const queryCodePointCount = [...query].length
      const k = Math.max(0, queryCodePointCount - 1)
      const totalCp = out.codePointStarts[out.unitCount]
      const keepCp = Math.min(k, totalCp)
      let keepText = ''
      const byteOffsets = []
      let keepState = { line: 1, column: 1, pendingCR: false }
      if (keepCp > 0) {
        // 从尾部向前收集 k 个 code points 及其字节起点
        const pieces = []
        let collected = 0
        for (let ui = out.unitCount - 1; ui >= 0 && collected < keepCp; ui--) {
          const frag = out.text.slice(out.codeUnitStarts[ui], out.codeUnitStarts[ui + 1])
          const fragCps = [...frag]
          const unitByteStart = windowByteStart + (ui === 0 ? 0 : out.byteEnds[ui - 1])
          for (let ci = fragCps.length - 1; ci >= 0 && collected < keepCp; ci--) {
            pieces.unshift(fragCps[ci])
            byteOffsets.unshift(unitByteStart)
            collected += 1
          }
        }
        keepText = pieces.join('')
      }
      // 精确定位裁剪点（code point 维度，不切开代理对/组合序列）
      const cutCp = totalCp - keepCp
      let cutCu = 0
      for (let i = 0; i <= out.unitCount; i++) {
        if (out.codePointStarts[i] >= cutCp) { cutCu = out.codeUnitStarts[i]; break }
      }
      keepState = advanceLineColumnState(winState, out.text.slice(0, cutCu))
      carryover = {
        text: keepText,
        byteOffsets,
        startCharOffset: fullTextCharBase + totalCp - keepCp,
        state: keepState,
      }

      if (win.eof) break
    }

    if (matches.length >= maxResults) truncated = true

    // 提交前重新校验 + 检查点
    const fpCommit = sessionRegistry.checkFingerprint(sessionId)
    if (fpCommit && fpCommit.code === 'FILE_CHANGED') {
      throw staleError(sessionRegistry, sessionId)
    }
    assertOperationAlive(op, session, null, sessionRegistry, operationId)

    return { ok: true, matches, truncated, operationId }
  } finally {
    if (fh) await sessionRegistry.closeFileHandleAsync(op)
  }
}

// ---------------------------------------------------------------------------
// 操作取消
// ---------------------------------------------------------------------------

function cancelChunkOperation(sessionRegistry, opts) {
  const { sessionId, operationId } = opts
  sessionRegistry.cancelOperation(sessionId, operationId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

module.exports = {
  WIN_BYTES,
  MAX_QUEUE_TEXT_BYTES,
  MAX_QUEUE_UNITS,
  MAX_QUEUE_BLOCKS,
  MAX_QUEUE_BUDGET,
  DEFAULT_MAX_CHARS,
  DEFAULT_MAX_RESULTS,
  MAX_FILE_SIZE,
  MAX_INDEX_ANCHORS,
  SPARSE_INDEX_STRIDE,
  readTextChunk,
  buildTextIndex,
  searchText,
  cancelChunkOperation,
  locateIndexAnchor,
  buildDecodedBlock,
  readWindowAsync,
  selectMaxChars,
  createStaging,
  advanceStagingByUnits,
  advanceLineColumnState,
  tryCommit,
  estimateBlockBytes,
  estimateQueueBudget,
  releaseBlock,
  assertOperationAlive,
  __setTestHook,
}
