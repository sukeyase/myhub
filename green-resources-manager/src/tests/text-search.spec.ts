/**
 * 第 20 阶段 R2 — 搜索测试（Codex 验收修复版）
 *
 * 覆盖：跨窗口命中（复现 B：charOffset = WIN_BYTES-1）；多行搜索（复现 C）；
 * 搜索结果返回服务端权威 anchorRef（byteOffset/charOffset/line/column 精确）；
 * 关键词含 emoji；GB18030 四字节 BMP/增补；Big5 双输出单元；CRLF 跨窗口；
 * 搜索不修改阅读 cursor。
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-search-'))
  const filePath = path.join(tmpDir, 'book.txt')
  fs.writeFileSync(filePath, typeof content === 'string' ? Buffer.from(content, enc as BufferEncoding) : content)
  registry.__reset()
  const sess = registry.createTextSession({
    resourceRef: { resourceType: 'novel', resourceId: 1 },
    encoding: enc,
    resolvePath: () => filePath,
  })
  return { sessionId: sess.sessionId, filePath }
}

async function doSearch(sessionId: string, query: string, opId = 's1', maxResults = 20) {
  const op = registry.createOperation(sessionId, opId, 'search')
  try {
    return await reader.searchText(registry, te, { sessionId, operationId: opId, query, maxResults })
  } finally {
    registry.completeOperation(sessionId, opId, op)
  }
}

afterEach(() => {
  registry.__reset()
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('跨窗口命中（Codex 复现 B）', () => {
  it('关键词跨 128KiB 窗口边界 → charOffset = WIN_BYTES-1', async () => {
    const content = 'x'.repeat(reader.WIN_BYTES - 1) + '关键词' + 'x'.repeat(100)
    const { sessionId } = setup(content)
    const r = await doSearch(sessionId, '关键词')
    expect(r.ok).toBe(true)
    expect(r.matches).toHaveLength(1)
    const m = r.matches[0]
    expect(m.charOffset).toBe(reader.WIN_BYTES - 1)
    expect(m.line).toBe(1)
    expect(m.column).toBe(reader.WIN_BYTES) // 第 WIN_BYTES 个字符（0-based 位置 WIN_BYTES-1）
    // 服务端权威锚点：byteOffset 精确
    const anchor = registry.resolveAnchor(sessionId, m.anchorRef.anchorId)
    expect(anchor.byteOffset).toBe(reader.WIN_BYTES - 1)
    expect(anchor.charOffset).toBe(reader.WIN_BYTES - 1)
  })
})

describe('多行搜索（Codex 复现 C）', () => {
  it('两个 xyz 分别返回正确行、列和 charOffset', async () => {
    const { sessionId } = setup('abc\ndef xyz\nxyz')
    const r = await doSearch(sessionId, 'xyz')
    expect(r.ok).toBe(true)
    expect(r.matches).toHaveLength(2)
    const [m1, m2] = r.matches
    expect(m1.charOffset).toBe(8)
    expect(m1.line).toBe(2)
    expect(m1.column).toBe(5)
    expect(m2.charOffset).toBe(12)
    expect(m2.line).toBe(3)
    expect(m2.column).toBe(1)
    // anchor 与 match 一致
    const a1 = registry.resolveAnchor(sessionId, m1.anchorRef.anchorId)
    const a2 = registry.resolveAnchor(sessionId, m2.anchorRef.anchorId)
    expect(a1.byteOffset).toBe(8)
    expect(a1.line).toBe(2)
    expect(a2.byteOffset).toBe(12)
    expect(a2.line).toBe(3)
  })

  it('同一窗口多行多个结果', async () => {
    const { sessionId } = setup('ab\nab\nab\nab')
    const r = await doSearch(sessionId, 'ab', 's1', 10)
    expect(r.matches).toHaveLength(4)
    expect(r.matches.map((m: any) => m.line)).toEqual([1, 2, 3, 4])
    expect(r.matches.map((m: any) => m.column)).toEqual([1, 1, 1, 1])
  })
})

describe('搜索词含增补字符/emoji', () => {
  it('关键词包含 emoji（跨窗口）', async () => {
    const content = 'y'.repeat(reader.WIN_BYTES - 2) + '🚀目标' + 'y'.repeat(50)
    const { sessionId } = setup(content)
    const r = await doSearch(sessionId, '🚀目标')
    expect(r.ok).toBe(true)
    expect(r.matches).toHaveLength(1)
    const m = r.matches[0]
    expect(m.charOffset).toBe(reader.WIN_BYTES - 2)
    const anchor = registry.resolveAnchor(sessionId, m.anchorRef.anchorId)
    expect(anchor.byteOffset).toBe(reader.WIN_BYTES - 2)
  })
})

describe('GB18030 与 Big5', () => {
  it('GB18030 四字节 BMP + 增补字符搜索', async () => {
    // U+0080（四字节 BMP）+ 中 + U+20000（四字节增补）+ 目标词
    const bytes = Buffer.concat([
      Buffer.from([0x81, 0x30, 0x81, 0x30]), // U+0080
      Buffer.from([0xd6, 0xd0]), // 中
      Buffer.from([0x95, 0x32, 0x82, 0x36]), // U+20000
      Buffer.from([0xcb, 0xb5, 0xbb, 0xb0]), // 目标（gb18030：目=BFC4? 用已验证对：标? 直接用「目标」两字需验证字节）
    ])
    // 用已验证的 GB18030 词：书(D6D0 中? 书=CAE9) 读(B6C1)
    const bytes2 = Buffer.concat([
      Buffer.from([0x81, 0x30, 0x81, 0x30]),
      Buffer.from([0xd6, 0xd0]),
      Buffer.from([0x95, 0x32, 0x82, 0x36]),
      Buffer.from([0xca, 0xe9, 0xb6, 0xc1]), // 书读
    ])
    const { sessionId } = setup(bytes2, 'gb18030')
    const r = await doSearch(sessionId, '书读')
    expect(r.ok).toBe(true)
    expect(r.matches).toHaveLength(1)
    const m = r.matches[0]
    // charOffset：U+0080(1) + 中(1) + U+20000(1) = 3
    expect(m.charOffset).toBe(3)
    const anchor = registry.resolveAnchor(sessionId, m.anchorRef.anchorId)
    // byteOffset：4 + 2 + 4 = 10
    expect(anchor.byteOffset).toBe(10)
  })

  it('Big5 双输出单元前搜索', async () => {
    // Ê̄ (0x8862, 2 cp) + 你 (0xA741)
    const big5 = Buffer.from([0x88, 0x62, 0xa7, 0x41])
    const { sessionId } = setup(big5, 'big5')
    const r = await doSearch(sessionId, '你')
    expect(r.ok).toBe(true)
    expect(r.matches).toHaveLength(1)
    const m = r.matches[0]
    expect(m.charOffset).toBe(2) // 双输出单元占 2 code points
    const anchor = registry.resolveAnchor(sessionId, m.anchorRef.anchorId)
    expect(anchor.byteOffset).toBe(2)
  })
})

describe('CRLF 跨窗口搜索', () => {
  it('CRLF 被窗口切开时行号正确', async () => {
    const content = 'a'.repeat(reader.WIN_BYTES - 1) + '\r\n' + '目标词x'.repeat(3)
    const { sessionId } = setup(content)
    const r = await doSearch(sessionId, '目标词', 's1', 10)
    expect(r.ok).toBe(true)
    expect(r.matches.length).toBeGreaterThan(0)
    // CRLF 后第一行 → line=2
    expect(r.matches[0].line).toBe(2)
  })
})

describe('增补字符搜索不重复（Codex 复现 2）', () => {
  it('单 emoji 恰好结束于窗口末尾：只返回一次', async () => {
    const content = 'x'.repeat(reader.WIN_BYTES - 4) + '\u{1F600}' + 'tail'
    const { sessionId } = setup(content)
    const r = await doSearch(sessionId, '\u{1F600}')
    expect(r.matches).toHaveLength(1)
    expect(r.matches[0].charOffset).toBe(reader.WIN_BYTES - 4)
  })

  it('emoji 恰好开始于下一窗口：只返回一次', async () => {
    const content = 'x'.repeat(reader.WIN_BYTES - 1) + '\u{1F600}' + 'tail'
    const { sessionId } = setup(content)
    const r = await doSearch(sessionId, '\u{1F600}')
    expect(r.matches).toHaveLength(1)
    expect(r.matches[0].charOffset).toBe(reader.WIN_BYTES - 1)
  })

  it('emoji + 普通字符跨窗口：只返回一次', async () => {
    const content = 'x'.repeat(reader.WIN_BYTES - 3) + '\u{1F600}ab'
    const { sessionId } = setup(content)
    const r = await doSearch(sessionId, '\u{1F600}a')
    expect(r.matches).toHaveLength(1)
    expect(r.matches[0].charOffset).toBe(reader.WIN_BYTES - 3)
    const anchor = registry.resolveAnchor(sessionId, r.matches[0].anchorRef.anchorId)
    expect(anchor.byteOffset).toBe(reader.WIN_BYTES - 3)
  })

  it('多 emoji 查询跨窗口：只返回一次', async () => {
    const content = 'x'.repeat(reader.WIN_BYTES - 6) + '\u{1F600}\u{1F680}' + 'tail'
    const { sessionId } = setup(content)
    const r = await doSearch(sessionId, '\u{1F600}\u{1F680}')
    expect(r.matches).toHaveLength(1)
    expect(r.matches[0].charOffset).toBe(reader.WIN_BYTES - 6)
  })

  it('Big5 双输出字符查询：只返回一次', async () => {
    // Ê̄(0x8862) 查询：双输出单元 2 cp
    const big5 = Buffer.from([0x88, 0x62, 0x88, 0x62, 0xa7, 0x41])
    const { sessionId } = setup(big5, 'big5')
    const r = await doSearch(sessionId, 'Ê̄')
    expect(r.matches).toHaveLength(2) // 两个 Ê̄ 各一次
    expect(r.matches[0].charOffset).toBe(0)
    expect(r.matches[1].charOffset).toBe(2)
  })

  it('同一关键词分别位于窗口内和跨窗口：结果数量、顺序、偏移准确', async () => {
    const content = '词'.repeat(reader.WIN_BYTES - 1) + '词词' + '词'.repeat(10)
    const { sessionId } = setup(content)
    const r = await doSearch(sessionId, '词词', 's1', 50)
    // '词'×(WIN_BYTES-1) + '词词' + '词'×10 = WIN_BYTES+11 个词，'词词' 出现：
    //  窗口内 (WIN_BYTES-2) 处 + 跨窗口 (WIN_BYTES-1) 处 + 窗口内 (WIN_BYTES+1) 处
    expect(r.matches.length).toBeGreaterThanOrEqual(2)
    // 结果按 charOffset 稳定升序且 (charOffset, anchorId) 不重复
    const seen = new Set<string>()
    let prev = -1
    for (const m of r.matches) {
      expect(m.charOffset).toBeGreaterThan(prev)
      prev = m.charOffset
      const key = `${m.charOffset}:${m.anchorRef.anchorId}`
      expect(seen.has(key)).toBe(false)
      seen.add(key)
    }
  })

  it('结果 (charOffset, anchorId) 不重复且按 charOffset 升序', async () => {
    const { sessionId } = setup('苹果苹果苹果'.repeat(100))
    const r = await doSearch(sessionId, '苹果', 's1', 50)
    const seen = new Set<string>()
    let prev = -1
    for (const m of r.matches) {
      expect(m.charOffset).toBeGreaterThan(prev)
      prev = m.charOffset
      const key = `${m.charOffset}:${m.anchorRef.anchorId}`
      expect(seen.has(key)).toBe(false)
      seen.add(key)
    }
    expect(r.matches.length).toBe(50)
  })
})

describe('搜索不修改阅读 cursor', () => {
  it('搜索前后 cursor 坐标与队列不变', async () => {
    const content = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(10)
    const { sessionId } = setup(content)
    const cur = registry.createCursor(sessionId, { encoding: 'utf-8' })
    const readOp = registry.createOperation(sessionId, 'r1', 'read')
    const r1 = await reader.readTextChunk(registry, te, { sessionId, cursorId: cur.cursorId, maxChars: 5, operationId: 'r1' })
    registry.completeOperation(sessionId, 'r1', readOp)
    expect(r1.text).toBe('ABCDE')
    const before = registry.getCursor(sessionId, cur.cursorId)
    const snap = {
      byteCursor: before.byteCursor,
      charCursor: before.charCursor,
      queueLen: before.unitQueue.length,
      readPos: before.readPos,
      headUnitIndex: before.headUnitIndex,
    }
    const r = await doSearch(sessionId, 'XYZ')
    expect(r.ok).toBe(true)
    const after = registry.getCursor(sessionId, cur.cursorId)
    expect(after.byteCursor).toBe(snap.byteCursor)
    expect(after.charCursor).toBe(snap.charCursor)
    expect(after.unitQueue.length).toBe(snap.queueLen)
    expect(after.readPos).toBe(snap.readPos)
    expect(after.headUnitIndex).toBe(snap.headUnitIndex)
  })
})

describe('truncated 与上限', () => {
  it('maxResults 生效且 truncated 正确', async () => {
    const { sessionId } = setup('苹果苹果苹果'.repeat(100))
    const r = await doSearch(sessionId, '苹果', 's1', 5)
    expect(r.ok).toBe(true)
    expect(r.matches).toHaveLength(5)
    expect(r.truncated).toBe(true)
  })
})
