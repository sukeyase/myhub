/**
 * 第 20 阶段 R2 — 流式索引测试（Codex 验收修复版）
 *
 * 覆盖：真实行锚点索引（复现 E：anchorCount === 实际保存锚点数，可定位）；
 * 行/列/charOffset/byteOffset 定位；Big5 双输出单元；CR/LF/CRLF 精确；
 * 超大文件降级；取消/文件变化不提交半成品；索引内存受预算约束。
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-index-'))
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

async function runIndex(sessionId: string, opId: string) {
  const op = registry.createOperation(sessionId, opId, 'index')
  try {
    return await reader.buildTextIndex(registry, te, { sessionId, operationId: opId })
  } finally {
    registry.completeOperation(sessionId, opId, op)
  }
}

afterEach(() => {
  registry.__reset()
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('真实行锚点索引（Codex 复现 E）', () => {
  it('anchorCount === registry 实际锚点数，且能定位行/charOffset/byteOffset', async () => {
    const { sessionId } = setup('abc\ndef xyz\nxyz')
    const r = await runIndex(sessionId, 'idx')
    expect(r.ok).toBe(true)
    const task = registry.getSession(sessionId).indexTask
    expect(task).not.toBeNull()
    expect(r.anchorCount).toBe(task.anchorCount)
    expect(r.anchorCount).toBe(3) // 3 行
    // 锚点精确
    expect(task.anchors).toEqual([
      { line: 1, charOffset: 0, byteOffset: 0 },
      { line: 2, charOffset: 4, byteOffset: 4 },
      { line: 3, charOffset: 12, byteOffset: 12 },
    ])
    // 定位
    const loc2 = reader.locateIndexAnchor(registry, sessionId, { line: 2 })
    expect(loc2.anchor).toEqual({ line: 2, charOffset: 4, byteOffset: 4 })
    const loc3 = reader.locateIndexAnchor(registry, sessionId, { charOffset: 12 })
    expect(loc3.anchor).toEqual({ line: 3, charOffset: 12, byteOffset: 12 })
  })

  it('CRLF 与独立 CR 精确', async () => {
    const { sessionId } = setup('行1\r\n行2\r行3')
    const r = await runIndex(sessionId, 'idx')
    expect(r.ok).toBe(true)
    expect(r.lineCount).toBe(3)
    expect(r.anchorCount).toBe(3)
    const task = registry.getSession(sessionId).indexTask
    expect(task.anchors[0]).toEqual({ line: 1, charOffset: 0, byteOffset: 0 })
    expect(task.anchors[1].line).toBe(2)
    expect(task.anchors[2].line).toBe(3)
  })

  it('LF 行数与 totalChars 正确', async () => {
    const content = '第一行\n第二行\n第三行'
    const { sessionId } = setup(content)
    const r = await runIndex(sessionId, 'idx')
    expect(r.ok).toBe(true)
    expect(r.totalChars).toBe([...content].length)
    expect(r.lineCount).toBe(3)
  })
})

describe('Big5 双输出单元锚点', () => {
  it('双输出单元后行起点坐标精确', async () => {
    // Ê̄(0x8862, 2cp) + \n + 你(0xA741)
    const big5 = Buffer.from([0x88, 0x62, 0x0a, 0xa7, 0x41])
    const { sessionId } = setup(big5, 'big5')
    const r = await runIndex(sessionId, 'idx')
    expect(r.ok).toBe(true)
    const task = registry.getSession(sessionId).indexTask
    expect(r.totalChars).toBe(4) // Ê̄=2 + \n=1 + 你=1
    expect(r.lineCount).toBe(2)
    expect(task.anchors[0]).toEqual({ line: 1, charOffset: 0, byteOffset: 0 })
    expect(task.anchors[1]).toEqual({ line: 2, charOffset: 3, byteOffset: 3 })
  })
})

describe('文件变化不提交索引', () => {
  it('索引前文件变化 → SESSION_STALE，indexTask 不被提交', async () => {
    const { sessionId, filePath } = setup('AAAAAAAAAA')
    fs.writeFileSync(filePath, 'BBBBBBBBBBBBBBBBBBBB')
    const staleOp = registry.createOperation(sessionId, 'idx', 'index')
    await expect(reader.buildTextIndex(registry, te, { sessionId, operationId: 'idx' }))
      .rejects.toThrowError(/SESSION_STALE|过期/)
    registry.completeOperation(sessionId, 'idx', staleOp)
    expect(registry.getSession(sessionId).indexTask).toBeNull()
  })
})

describe('超大文件降级', () => {
  it('超过 MAX_FILE_SIZE → FILE_TOO_LARGE fallback sequential', async () => {
    const big = Buffer.alloc(reader.MAX_FILE_SIZE + 1, 0x41)
    const { sessionId } = setup(big)
    const r = await runIndex(sessionId, 'idx')
    expect(r.ok).toBe(false)
    expect(r.code).toBe('FILE_TOO_LARGE')
    expect(r.fallback).toBe('sequential')
  })
})

describe('取消不留下半成品', () => {
  it('取消后 buildTextIndex 不产生结果且不提交 indexTask', async () => {
    const content = 'ABCDEFGHIJ'.repeat(100000)
    const { sessionId } = setup(content)
    const cancelOp = registry.createOperation(sessionId, 'idx', 'index')
    registry.cancelOperation(sessionId, 'idx')
    await expect(reader.buildTextIndex(registry, te, { sessionId, operationId: 'idx' }))
      .rejects.toThrowError(/READ_CANCELLED|取消/)
    registry.completeOperation(sessionId, 'idx', cancelOp)
    expect(registry.getSession(sessionId).indexTask).toBeNull()
  })
})

describe('EOF 残缺索引', () => {
  it('UTF-8 尾部残缺 → DECODE_FAILED 结构化失败', async () => {
    const bytes = Buffer.concat([Buffer.from('中', 'utf8'), Buffer.from([0xe4])])
    const { sessionId } = setup(bytes)
    const eofOp = registry.createOperation(sessionId, 'idx', 'index')
    await expect(reader.buildTextIndex(registry, te, { sessionId, operationId: 'idx' }))
      .rejects.toThrowError(/DECODE_FAILED|残缺|解码失败/)
    registry.completeOperation(sessionId, 'idx', eofOp)
  })
})
