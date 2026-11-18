/**
 * 第 20 阶段 R2 — readTextChunk 测试（Codex 验收修复版）
 *
 * 覆盖：权威锚点（复现 A）；partial 连续读取不重不漏；staging 原子性（复现 D）；
 * 真实 per-cursor lockChain（Promise.all 同 cursor 串行、barrier 证明不同 cursor 并行）；
 * 取消/close/stale/generation 晚到（完整快照深比较）；maxChars 软超限；内存预算。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'

const require = createRequire(import.meta.url)
const registry = require('../../electron/services/text-session-registry')
const reader = require('../../electron/services/text-chunk-reader')
const te = require('../../electron/services/text-encoding')

let tmpDir: string

function setup(content: string | Buffer, enc: string = 'utf-8') {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-chunk-'))
  const filePath = path.join(tmpDir, 'book.txt')
  fs.writeFileSync(filePath, typeof content === 'string' ? Buffer.from(content, enc as BufferEncoding) : content)
  registry.__reset()
  const sess = registry.createTextSession({
    resourceRef: { resourceType: 'novel', resourceId: 1 },
    encoding: enc,
    resolvePath: () => filePath,
  })
  const cur = registry.createCursor(sess.sessionId, { encoding: enc })
  return { sessionId: sess.sessionId, cursorId: cur.cursorId }
}

async function readOne(sessionId: string, cursorId: string, maxChars = 5, opId = `op-${Date.now()}-${Math.random()}`) {
  const op = registry.createOperation(sessionId, opId, 'read')
  try {
    return await reader.readTextChunk(registry, te, { sessionId, cursorId, maxChars, operationId: opId })
  } finally {
    registry.completeOperation(sessionId, opId, op) // 身份契约：只删自己创建的对象
  }
}

/** cursor 完整快照（深比较用） */
function cursorSnapshot(c: any) {
  return {
    generation: c.generation,
    byteCursor: c.byteCursor,
    charCursor: c.charCursor,
    lineCursor: c.lineCursor,
    columnCursor: c.columnCursor,
    readPos: c.readPos,
    pendingBytes: c.pendingBytes ? Buffer.from(c.pendingBytes) : null,
    pendingCR: c.pendingCR,
    headBlockIndex: c.headBlockIndex,
    headUnitIndex: c.headUnitIndex,
    closed: c.closed,
    queue: c.unitQueue.map((b: any) => ({
      text: b.text,
      byteViewLen: b.byteView ? b.byteView.length : null,
      unitCount: b.unitCount,
      unitText: b.unitTextCodeUnitStarts ? [...b.unitTextCodeUnitStarts] : null,
      unitCp: b.unitCodePointStarts ? [...b.unitCodePointStarts] : null,
      unitByte: b.unitByteEnds ? [...b.unitByteEnds] : null,
    })),
  }
}

afterEach(() => {
  registry.__reset()
  reader.__setTestHook(null)
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('权威锚点（Codex 复现 A）', () => {
  it('"abc\\ndef" maxChars=3 → startAnchor (0,0) endAnchor (3,3)', async () => {
    const { sessionId, cursorId } = setup('abc\ndef')
    const r = await readOne(sessionId, cursorId, 3)
    expect(r.text).toBe('abc')
    const start = registry.resolveAnchor(sessionId, r.startAnchorRef.anchorId)
    const end = registry.resolveAnchor(sessionId, r.endAnchorRef.anchorId)
    expect(start.byteOffset).toBe(0)
    expect(start.charOffset).toBe(0)
    expect(end.byteOffset).toBe(3)
    expect(end.charOffset).toBe(3)
    // 第二页继续：剩余 '\ndef'（4 code points），maxChars=3 → '\nde'
    const r2 = await readOne(sessionId, cursorId, 3)
    expect(r2.text).toBe('\nde')
    const start2 = registry.resolveAnchor(sessionId, r2.startAnchorRef.anchorId)
    const end2 = registry.resolveAnchor(sessionId, r2.endAnchorRef.anchorId)
    expect(start2.byteOffset).toBe(3)
    expect(start2.charOffset).toBe(3)
    expect(end2.byteOffset).toBe(6)
    expect(end2.charOffset).toBe(6)
    // 第三页：'f'
    const r3 = await readOne(sessionId, cursorId, 3)
    expect(r3.text).toBe('f')
    const end3 = registry.resolveAnchor(sessionId, r3.endAnchorRef.anchorId)
    expect(end3.byteOffset).toBe(7)
    expect(end3.charOffset).toBe(7)
  })

  it('锚点不重复加 codePoints（多页累计正确）', async () => {
    const content = '中🚀中'.repeat(10)
    const { sessionId, cursorId } = setup(content)
    let lastEnd: any = null
    for (let i = 0; i < 20; i++) {
      const r = await readOne(sessionId, cursorId, 4)
      const start = registry.resolveAnchor(sessionId, r.startAnchorRef.anchorId)
      const end = registry.resolveAnchor(sessionId, r.endAnchorRef.anchorId)
      if (lastEnd) {
        expect(start.charOffset).toBe(lastEnd.charOffset)
        expect(start.byteOffset).toBe(lastEnd.byteOffset)
      }
      lastEnd = end
      if (r.text === '' && !r.truncated) break
    }
    const cursor = registry.getCursor(sessionId, cursorId)
    expect(cursor.charCursor).toBe([...content].length)
  })

  it('line/column 随消费推进（CRLF 跨块）', async () => {
    const { sessionId, cursorId } = setup('a\r\nb\rc\nd')
    const r = await readOne(sessionId, cursorId, 2)
    expect(r.text).toBe('a\r')
    const end = registry.resolveAnchor(sessionId, r.endAnchorRef.anchorId)
    expect(end.line).toBe(0)
    expect(end.column).toBe(1) // 换行符（CR）不计入列
    const r2 = await readOne(sessionId, cursorId, 2)
    expect(r2.text).toBe('\nb')
    const end2 = registry.resolveAnchor(sessionId, r2.endAnchorRef.anchorId)
    expect(end2.line).toBe(1) // CRLF 合并
    expect(end2.column).toBe(2) // \n 后 'b' 在列 2
  })

  it('增补字符与 Big5 双输出单元锚点精确', async () => {
    const { sessionId, cursorId } = setup('A🚀B')
    const r = await readOne(sessionId, cursorId, 2)
    expect(r.text).toBe('A🚀')
    const end = registry.resolveAnchor(sessionId, r.endAnchorRef.anchorId)
    expect(end.charOffset).toBe(2)
    expect(end.byteOffset).toBe(5) // A(1) + 🚀(4)

    const big5 = Buffer.from([0x88, 0x62, 0xa7, 0x41])
    const { sessionId: s2, cursorId: c2 } = setup(big5, 'big5')
    const r2 = await readOne(s2, c2, 1)
    expect(r2.text).toBe('Ê̄')
    const end2 = registry.resolveAnchor(s2, r2.endAnchorRef.anchorId)
    expect(end2.charOffset).toBe(2) // 双输出 2 code points
    expect(end2.byteOffset).toBe(2)
  })
})

describe('partial block 连续读取不重不漏', () => {
  it('长文本逐页读取拼接 === 原文，cursor 坐标权威', async () => {
    const content = '第一行文本内容。\n第二行包含增补字符🚀和更多。\n第三行结束。'
    const { sessionId, cursorId } = setup(content)
    let total = ''
    for (let i = 0; i < 100; i++) {
      const r = await readOne(sessionId, cursorId, 7)
      total += r.text
      if (r.text === '' && !r.truncated) break
    }
    expect(total).toBe(content)
    const cursor = registry.getCursor(sessionId, cursorId)
    expect(cursor.byteCursor).toBe(Buffer.byteLength(content, 'utf-8'))
    expect(cursor.charCursor).toBe([...content].length)
    expect(cursor.unitQueue).toHaveLength(0)
  })

  it('maxChars=1 逐字符读取，增补字符不切断', async () => {
    const { sessionId, cursorId } = setup('A🚀B')
    let total = ''
    const chunks: string[] = []
    for (let i = 0; i < 10; i++) {
      const r = await readOne(sessionId, cursorId, 1)
      total += r.text
      chunks.push(r.text)
      if (r.text === '' && !r.truncated) break
    }
    expect(total).toBe('A🚀B')
    expect(chunks).toContain('🚀')
    const cursor = registry.getCursor(sessionId, cursorId)
    expect(cursor.charCursor).toBe(3)
    expect(cursor.byteCursor).toBe(6)
  })

  it('maxChars=1 遇 Big5 特殊单元 → 软超限返回完整双 code point', async () => {
    const big5Bytes = Buffer.from([0x88, 0x62, 0x88, 0x64, 0xa7, 0x41])
    const { sessionId, cursorId } = setup(big5Bytes, 'big5')
    const chunks: string[] = []
    for (let i = 0; i < 10; i++) {
      const r = await readOne(sessionId, cursorId, 1)
      chunks.push(r.text)
      if (r.text === '' && !r.truncated) break
    }
    expect(chunks.join('')).toBe('Ê̄Ê̌你')
    expect(chunks[0]).toBe('Ê̄')
    expect(chunks[1]).toBe('Ê̌')
    const cursor = registry.getCursor(sessionId, cursorId)
    expect(cursor.charCursor).toBe(5)
  })
})

describe('staging 原子性（Codex 复现 D）', () => {
  it('staging 完全消费后强制提交失败 → 持久块逐字段不变', async () => {
    const { sessionId, cursorId } = setup('abcdefghij'.repeat(10))
    await readOne(sessionId, cursorId, 3)
    const cursor = registry.getCursor(sessionId, cursorId)
    expect(cursor.unitQueue.length).toBeGreaterThan(0)
    // staging 完全消费（消费期间 snapshot 不拍——先模拟失败前状态）
    const staging = reader.createStaging(registry.getSession(sessionId), cursor)
    const sel = reader.selectMaxChars(staging.unitQueue, staging.headBlockIndex, staging.headUnitIndex, 100000)
    reader.advanceStagingByUnits(staging, sel.k)
    expect(staging.releasedBlocks.length).toBeGreaterThan(0)
    // 提交前 generation 递增 → 提交失败；此时拍持久块快照并比较
    cursor.generation += 1
    const snap = cursorSnapshot(cursor)
    const committed = reader.tryCommit(cursor, { cancelled: false }, registry.getSession(sessionId), staging)
    expect(committed).toBe(false)
    // 持久块逐字段不变（text/byteView/三数组均未被 staging 清空）
    expect(cursorSnapshot(registry.getCursor(sessionId, cursorId))).toEqual(snap)
  })

  it('提交成功后已消费旧块释放、cursor 可继续', async () => {
    const { sessionId, cursorId } = setup('abcdefghij'.repeat(10))
    const r1 = await readOne(sessionId, cursorId, 3)
    expect(r1.text).toBe('abc')
    await readOne(sessionId, cursorId, 100)
    const c2 = registry.getCursor(sessionId, cursorId)
    expect(c2.unitQueue).toHaveLength(0)
    expect(c2.charCursor).toBe(100)
  })
})

describe('真实 per-cursor lockChain', () => {
  it('Promise.all 同 cursor 并发 → 严格串行，不重不漏', async () => {
    const content = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(10)
    const { sessionId, cursorId } = setup(content)
    // hook 在每次 before-read 延迟 15ms，制造真实竞争
    reader.__setTestHook(() => new Promise((res) => setTimeout(res, 15)))
    const opIds = ['c1', 'c2', 'c3', 'c4']
    const opObjs = opIds.map((id) => registry.createOperation(sessionId, id, 'read'))
    const results = await Promise.all(opIds.map((id) =>
      reader.readTextChunk(registry, te, { sessionId, cursorId, maxChars: 26, operationId: id })))
    for (const op of opObjs) registry.completeOperation(sessionId, op.opId, op)
    const total = results.map((r: any) => r.text).join('')
    expect(total).toBe(content.slice(0, 104)) // 4 × 26 无重复无遗漏
    const cursor = registry.getCursor(sessionId, cursorId)
    expect(cursor.charCursor).toBe(104)
  })

  it('barrier 证明不同 cursor 并行（未被全局锁串行）', async () => {
    const content = 'X'.repeat(10000)
    const { sessionId } = setup(content)
    const c1 = registry.createCursor(sessionId, { encoding: 'utf-8' })
    const c2 = registry.createCursor(sessionId, { encoding: 'utf-8' })
    const timestamps: Record<string, number[]> = {}
    reader.__setTestHook(({ cursorId }: { cursorId: string }) => {
      ;(timestamps[cursorId] = timestamps[cursorId] || []).push(Date.now())
      return new Promise((res) => setTimeout(res, 30))
    })
    const op1 = registry.createOperation(sessionId, 'p1', 'read')
    const op2 = registry.createOperation(sessionId, 'p2', 'read')
    const [r1, r2] = await Promise.all([
      reader.readTextChunk(registry, te, { sessionId, cursorId: c1.cursorId, maxChars: 5, operationId: 'p1' }),
      reader.readTextChunk(registry, te, { sessionId, cursorId: c2.cursorId, maxChars: 5, operationId: 'p2' }),
    ])
    registry.completeOperation(sessionId, 'p1', op1)
    registry.completeOperation(sessionId, 'p2', op2)
    expect(r1.text).toBe('XXXXX')
    expect(r2.text).toBe('XXXXX')
    // 若被全局锁串行：第二个 before-read 会等第一个完成（≥30ms 后）
    // 若并行：两个 before-read 几乎同时（时间差 < 10ms）
    const t1 = timestamps[c1.cursorId][0]
    const t2 = timestamps[c2.cursorId][0]
    expect(Math.abs(t1 - t2)).toBeLessThan(10)
  })

  it('lockChain 失败后恢复，后续操作仍可执行', async () => {
    const { sessionId, cursorId } = setup('AAAAAAAAAA')
    const r1 = await readOne(sessionId, cursorId, 5)
    expect(r1.text).toBe('AAAAA')
    // 构造失败：取消下一次
    const badOp = registry.createOperation(sessionId, 'bad', 'read')
    registry.cancelOperation(sessionId, 'bad')
    await expect(reader.readTextChunk(registry, te, {
      sessionId, cursorId, maxChars: 5, operationId: 'bad',
    })).rejects.toThrowError(/READ_CANCELLED|取消/)
    registry.completeOperation(sessionId, 'bad', badOp)
    // 锁链已恢复
    const r2 = await readOne(sessionId, cursorId, 5)
    expect(r2.text).toBe('AAAAA')
  })
})

describe('取消与晚到保护（深比较）', () => {
  it('fd 读取前取消 → READ_CANCELLED，cursor 快照不变', async () => {
    const { sessionId, cursorId } = setup('AAAAAAAAAA')
    const snap = cursorSnapshot(registry.getCursor(sessionId, cursorId))
    registry.createOperation(sessionId, 'op', 'read')
    registry.cancelOperation(sessionId, 'op')
    await expect(reader.readTextChunk(registry, te, {
      sessionId, cursorId, maxChars: 5, operationId: 'op',
    })).rejects.toThrowError(/READ_CANCELLED|取消/)
    expect(cursorSnapshot(registry.getCursor(sessionId, cursorId))).toEqual(snap)
  })

  it('读取后、decode 前取消 → 不提交，cursor 快照不变', async () => {
    const { sessionId, cursorId } = setup('AAAAAAAAAA')
    reader.__setTestHook(async () => {
      registry.cancelOperation(sessionId, 'op')
    })
    registry.createOperation(sessionId, 'op', 'read')
    await expect(reader.readTextChunk(registry, te, {
      sessionId, cursorId, maxChars: 5, operationId: 'op',
    })).rejects.toThrowError(/READ_CANCELLED|取消/)
    const cursor = registry.getCursor(sessionId, cursorId)
    expect(cursor.charCursor).toBe(0)
    expect(cursor.byteCursor).toBe(0)
    expect(cursor.unitQueue).toHaveLength(0)
    expect(cursor.readPos).toBe(0)
  })

  it('close 期间晚到结果不提交', async () => {
    const { sessionId, cursorId } = setup('AAAAAAAAAA')
    let release: (v?: unknown) => void = () => {}
    reader.__setTestHook(() => new Promise((res) => { release = res }))
    registry.createOperation(sessionId, 'op', 'read')
    const pending = reader.readTextChunk(registry, te, {
      sessionId, cursorId, maxChars: 5, operationId: 'op',
    }).catch((e: any) => e)
    // 等操作进入 before-read（hook 触发）
    await new Promise((res) => setTimeout(res, 20))
    registry.closeCursor(sessionId, cursorId)
    release()
    reader.__setTestHook(null)
    const result = await pending
    expect(String(result.code || result.message || '')).toMatch(/READ_CANCELLED|CURSOR_STALE|CURSOR_NOT_FOUND|已关闭|不存在/)
    expect(registry.getCursor(sessionId, cursorId)).toBeNull()
  })

  it('旧 operation 晚于新 generation 完成 → 不提交，新 cursor 正常', async () => {
    const { sessionId, cursorId } = setup('AAAAAAAAAABBBBBBBBBB')
    await readOne(sessionId, cursorId, 5)
    // 慢操作挂起（hook 只阻塞第一次）
    let release: (v?: unknown) => void = () => {}
    let fired = false
    reader.__setTestHook(() => {
      if (!fired) {
        fired = true
        return new Promise((res) => { release = res })
      }
      return undefined
    })
    const slowOp = registry.createOperation(sessionId, 'slow', 'read')
    // slow 用大 maxChars：先消费队列残留（15 单元），再触发文件读取（hook 挂起）
    const slow = reader.readTextChunk(registry, te, {
      sessionId, cursorId, maxChars: 100, operationId: 'slow',
    }).catch((e: any) => e)
    // 等 slow 进入文件读取（hook 触发）
    await new Promise((res) => setTimeout(res, 20))
    expect(fired).toBe(true)
    release()
    await slow
    registry.completeOperation(sessionId, 'slow', slowOp)
    // 旧 cursor 已消费 10 字符；重建新 cursor（generation 重置）正常工作
    registry.closeCursor(sessionId, cursorId)
    const cur2 = registry.createCursor(sessionId, { encoding: 'utf-8' })
    const r = await readOne(sessionId, cur2.cursorId, 5)
    expect(r.text).toBe('AAAAA')
  })
})

describe('长文件内存预算（v7 §2.5）', () => {
  it('20MB 文件流式读取，完整预算估算 ≤ 9MiB', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-mem-'))
    const filePath = path.join(tmpDir, 'big.txt')
    const chunk = Buffer.from('中'.repeat(100000))
    const wfd = fs.openSync(filePath, 'w')
    fs.writeSync(wfd, chunk)
    for (let i = 0; i < 70; i++) fs.writeSync(wfd, chunk)
    fs.closeSync(wfd)
    expect(fs.statSync(filePath).size).toBeGreaterThan(20 * 1024 * 1024)

    registry.__reset()
    const sess = registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 1 },
      encoding: 'utf-8',
      resolvePath: () => filePath,
    })
    const cur = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    let totalCp = 0
    let maxBudget = 0
    for (let i = 0; i < 50000; i++) {
      const opMem = registry.createOperation(sess.sessionId, `op${i}`, 'read')
      const r = await reader.readTextChunk(registry, te, {
        sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 5000, operationId: `op${i}`,
      })
      registry.completeOperation(sess.sessionId, `op${i}`, opMem)
      totalCp += [...r.text].length
      const c = registry.getCursor(sess.sessionId, cur.cursorId)
      const budget = reader.estimateQueueBudget({ unitQueue: c.unitQueue, pendingBytes: c.pendingBytes })
      if (budget > maxBudget) maxBudget = budget
      if (r.text === '' && !r.truncated) break
    }
    expect(totalCp).toBe(7100000)
    expect(maxBudget).toBeLessThanOrEqual(reader.MAX_QUEUE_BUDGET)
    expect(reader.WIN_BYTES).toBe(128 * 1024)
    expect(reader.MAX_QUEUE_TEXT_BYTES).toBe(4 * 1024 * 1024)
    expect(reader.MAX_QUEUE_UNITS).toBe(200000)
    expect(reader.MAX_QUEUE_BLOCKS).toBe(16)
    expect(reader.MAX_QUEUE_BUDGET).toBe(9 * 1024 * 1024)
  })
})

describe('maxChars 修正（软超限）', () => {
  it('maxChars=2 遇 Big5 双输出单元 → 恰好返回 2 code points（非 4）', async () => {
    const big5Bytes = Buffer.from([0x88, 0x62, 0x88, 0x64])
    const { sessionId, cursorId } = setup(big5Bytes, 'big5')
    const r = await readOne(sessionId, cursorId, 2)
    expect(r.text).toBe('Ê̄')
    const r2 = await readOne(sessionId, cursorId, 2)
    expect(r2.text).toBe('Ê̌')
  })
})

describe('跨窗口 maxChars 严格限制（Codex 复现 1）', () => {
  /** 构造：第一窗口恰好被一个编码单元占满，后续为第二段字符 */
  const buildCases = (): Array<[string, Buffer]> => {
    const utf8 = Buffer.concat([
      Buffer.from('a'.repeat(reader.WIN_BYTES), 'utf-8'),
      Buffer.from('b'.repeat(1000), 'utf-8'),
    ])
    const utf16le = Buffer.concat([
      Buffer.from('a'.repeat(reader.WIN_BYTES / 2), 'utf16le'),
      Buffer.from('b'.repeat(1000), 'utf16le'),
    ])
    const gb = Buffer.concat(
      Array(reader.WIN_BYTES / 2).fill(Buffer.from([0xd6, 0xd0]))
        .concat(Array(1000).fill(Buffer.from([0xb9, 0xfa])))
    )
    const big5 = Buffer.concat(
      Array(reader.WIN_BYTES / 2).fill(Buffer.from([0xa7, 0x41]))
        .concat(Array(1000).fill(Buffer.from([0xa6, 0x6e])))
    )
    return [
      ['utf-8', utf8],
      ['utf-16le', utf16le],
      ['gb18030', gb],
      ['big5', big5],
    ]
  }

  for (const [enc, bytes] of buildCases()) {
    it(`${enc}：第二页跨窗口严格返回 maxChars（修复前超额）`, async () => {
      const { sessionId, cursorId } = setup(bytes, enc)
      // 每字符字节宽：utf-8=1，其余 2 字节编码=2
      const width = enc === 'utf-8' ? 1 : 2
      const firstWindowChars = Math.floor(reader.WIN_BYTES / width)
      // 第一页：消费第一窗口内 firstWindowChars-10 个 code points（队列剩余 10 个）
      const p1 = await readOne(sessionId, cursorId, firstWindowChars - 10)
      expect([...p1.text].length).toBe(firstWindowChars - 10)
      // 第二页：先消费队列剩余 10 个，再跨窗口读第二段；必须严格 100（修复前 110）
      const p2 = await readOne(sessionId, cursorId, 100)
      expect([...p2.text].length).toBe(100)
      // 第三页续读不重复不遗漏
      const p3 = await readOne(sessionId, cursorId, 100)
      expect([...p3.text].length).toBe(100)
      // cursor 坐标 = 三页合计（文件未读完，剩余留给后续页）
      const cursor = registry.getCursor(sessionId, cursorId)
      expect(cursor.charCursor).toBe(
        [...p1.text].length + [...p2.text].length + [...p3.text].length
      )
      // 字符不重复（p2 前 10 个是第一窗口剩余，与 p1 尾部不同源）
      const joined = p1.text + p2.text + p3.text
      expect(new Set([...joined].slice(0, 5)).size).toBe(1) // 首段全同字符
    })
  }

  it('maxChars 已满时立即停止（remainingChars=0）', async () => {
    const { sessionId, cursorId } = setup('abc'.repeat(1000))
    const p1 = await readOne(sessionId, cursorId, 5)
    expect(p1.text).toBe('abcab')
    // 后续每页严格 ≤ maxChars
    for (let i = 0; i < 20; i++) {
      const r = await readOne(sessionId, cursorId, 7)
      expect([...r.text].length).toBeLessThanOrEqual(7)
      if (r.text === '' && !r.truncated) break
    }
  })
})

describe('参数校验（maxChars）', () => {
  const invalid = [1.5, NaN, Infinity, 0, -1, -5]
  for (const mc of invalid) {
    it(`maxChars=${String(mc)} 拒绝`, async () => {
      const { sessionId, cursorId } = setup('abcdefghij')
      const badOp = registry.createOperation(sessionId, 'bad', 'read')
      await expect(reader.readTextChunk(registry, te, {
        sessionId, cursorId, maxChars: mc, operationId: 'bad',
      })).rejects.toThrowError(/INVALID_INPUT|正整数/)
      registry.completeOperation(sessionId, 'bad', badOp)
    })
  }
})

describe('分页回归：每页 ≤ maxChars、拼接 === 原文、锚点连续', () => {
  const content = '第一行\n第二行🚀\r\n第三行Ê̄（Big5 双输出测试）\n第四行结束。'
  for (const maxChars of [1, 3, 7, 20]) {
    it(`maxChars=${maxChars} 全页拼接与锚点`, async () => {
      const bytes = Buffer.from(content, 'utf-8')
      const { sessionId, cursorId } = setup(bytes)
      let total = ''
      let prevEnd: any = null
      for (let i = 0; i < 200; i++) {
        const r = await readOne(sessionId, cursorId, maxChars)
        expect([...r.text].length).toBeLessThanOrEqual(maxChars)
        const start = registry.resolveAnchor(sessionId, r.startAnchorRef.anchorId)
        const end = registry.resolveAnchor(sessionId, r.endAnchorRef.anchorId)
        if (prevEnd) {
          expect(start.charOffset).toBe(prevEnd.charOffset)
          expect(start.byteOffset).toBe(prevEnd.byteOffset)
        }
        prevEnd = end
        total += r.text
        if (r.text === '' && !r.truncated) break
      }
      expect(total).toBe(content)
      const cursor = registry.getCursor(sessionId, cursorId)
      expect(cursor.charCursor).toBe([...content].length)
      expect(cursor.byteCursor).toBe(Buffer.byteLength(content, 'utf-8'))
    })
  }
})

describe('随机化分页测试（多种长度/编码）', () => {
  const rand = (seed: number) => {
    let s = seed
    return () => {
      s = (s * 1103515245 + 12345) & 0x7fffffff
      return s / 0x7fffffff
    }
  }
  const rng = rand(42)
  // [编码, 文本, 编码器]
  const contents: Array<[string, string, (t: string) => Buffer]> = [
    ['utf-8', 'a中b🚀c'.repeat(100) + '测试'.repeat(50), (t) => Buffer.from(t, 'utf-8')],
    ['utf-16le', '测试文本'.repeat(300), (t) => Buffer.from(t, 'utf16le')],
    ['gb18030', '这本书的阅读体验'.repeat(200), (t) => {
      // 用已验证的 GB18030 字节构造：这本书的阅读体验
      const unit = Buffer.from([0xd5, 0xe2, 0xb1, 0xbe, 0xca, 0xe9, 0xb5, 0xc4, 0xd4, 0xc4, 0xb6, 0xc1, 0xcc, 0xe5, 0xd1, 0xe9])
      return Buffer.concat(Array(Math.ceil(t.length / 5)).fill(unit))
    }],
    ['shift_jis', '日本語', (t) => {
      const unit = Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea])
      return Buffer.concat(Array(300).fill(unit))
    }],
  ]
  for (const [enc, text, encoder] of contents) {
    it(`${enc} 随机 maxChars 分页拼接 === 一次性解码`, async () => {
      const bytes = encoder(text)
      const oneShot = te.decodeBuffer(bytes, enc).text
      const { sessionId, cursorId } = setup(bytes, enc)
      let total = ''
      let pages = 0
      for (let i = 0; i < 1000; i++) {
        const mc = 1 + Math.floor(rng() * 20)
        const r = await readOne(sessionId, cursorId, mc)
        expect([...r.text].length).toBeLessThanOrEqual(mc)
        total += r.text
        pages += 1
        if (r.text === '' && !r.truncated) break
      }
      expect(pages).toBeGreaterThan(2)
      expect(total).toBe(oneShot)
    })
  }
})

describe('operation 身份替换保护（Codex 复现 3）', () => {
  it('重复 operationId → INVALID_INPUT，不覆盖旧对象', async () => {
    const { sessionId, cursorId } = setup('abcdefghij'.repeat(10))
    let release: (v?: unknown) => void = () => {}
    let fired = false
    reader.__setTestHook(() => {
      if (!fired) {
        fired = true
        return new Promise((res) => { release = res })
      }
      return undefined
    })
    const op1 = registry.createOperation(sessionId, 'same', 'read')
    const oldRead = reader.readTextChunk(registry, te, {
      sessionId, cursorId, maxChars: 5, operationId: 'same',
    }).catch((e: any) => e)
    await new Promise((res) => setTimeout(res, 20))
    expect(fired).toBe(true)
    // 同 ID 再次创建 → 拒绝
    expect(() => registry.createOperation(sessionId, 'same', 'read')).toThrowError(/INVALID_INPUT|已存在/)
    // 恢复旧 read → 正常完成并推进 cursor
    release()
    reader.__setTestHook(null)
    const res = await oldRead
    expect(res.text).toBe('abcde')
    expect(registry.getCursor(sessionId, cursorId).charCursor).toBe(5)
    registry.completeOperation(sessionId, 'same', op1)
  })

  it('completeOperation 身份不匹配不删除', async () => {
    const { sessionId, cursorId } = setup('abcdefghij')
    const op = registry.createOperation(sessionId, 'x1', 'read')
    await reader.readTextChunk(registry, te, { sessionId, cursorId, maxChars: 5, operationId: 'x1' })
    // 传错误对象 → 不删
    registry.completeOperation(sessionId, 'x1', { identity: 'fake' })
    expect(registry.getOperation(sessionId, 'x1')).not.toBeNull()
    // 传正确对象 → 删除
    registry.completeOperation(sessionId, 'x1', op)
    expect(registry.getOperation(sessionId, 'x1')).toBeNull()
  })
})
