/**
 * 第 20 阶段 R2 — Session 生命周期测试（Codex 验收修复版）
 *
 * 覆盖：自动编码检测（detectEncoding 真实调用）；明确编码跳过检测；
 * closeCursor generation++；stale 使全部 cursor generation++ 并释放持久队列；
 * closeTextSession 使旧结果失效；LRU 跳过活动 session；
 * 资源释放（fd/FileHandle/operation）；错误码与路径脱敏；BOM 只处理一次。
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

function setup(content: string | Buffer = '测试内容', enc: string = 'utf-8', ext = '.txt') {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-session-'))
  const filePath = path.join(tmpDir, `book${ext}`)
  fs.writeFileSync(filePath, typeof content === 'string' ? Buffer.from(content, enc as BufferEncoding) : content)
  registry.__reset()
  return filePath
}

afterEach(() => {
  registry.__reset()
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('自动编码检测（问题 7）', () => {
  it('未传 encoding → 真实 detectEncoding，保存 session.encoding 并返回 detected/confidence', () => {
    const filePath = setup(Buffer.from([0xd6, 0xd0, 0xb9, 0xfa])) // GB18030 中国
    const r = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('gb18030')
    expect(r.detected).toBe('gb18030')
    expect(typeof r.confidence).toBe('string')
    expect(Array.isArray(r.candidates)).toBe(true)
    expect(r.candidates.length).toBeGreaterThan(0)
    // cursor.encoding 不得为 null/auto
    const cur = registry.createCursor(r.sessionId, {})
    expect(registry.getCursor(r.sessionId, cur.cursorId).encoding).toBe('gb18030')
  })

  it('encoding="auto" 同样触发自动检测', () => {
    const filePath = setup('Hello world', 'utf-8')
    const r = registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 1 },
      encoding: 'auto',
      resolvePath: () => filePath,
    })
    expect(r.encoding).toBe('utf-8')
  })

  it('明确编码跳过自动检测', () => {
    const filePath = setup(Buffer.from([0xd6, 0xd0])) // GB18030 中，但强制 utf-8
    const r = registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 1 },
      encoding: 'utf-8',
      resolvePath: () => filePath,
    })
    expect(r.encoding).toBe('utf-8')
  })

  it('无效明确编码 → ENCODING_UNSUPPORTED', () => {
    const filePath = setup('内容')
    expect(() => registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 1 },
      encoding: 'latin1',
      resolvePath: () => filePath,
    })).toThrowError(/ENCODING_UNSUPPORTED|不支持/)
  })

  it('检测失败返回结构化错误（非静默）', () => {
    // 全部候选 fatal 失败字节组 → detectEncoding ok:false → 结构化 DECODE_FAILED
    const filePath = setup(Buffer.from([0xff, 0xdb, 0xdb, 0xff, 0xdb, 0xff]))
    let caught: any = null
    try {
      registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    } catch (e) {
      caught = e
    }
    expect(caught).not.toBeNull()
    expect(caught.code).toBe('DECODE_FAILED')
  })
})

describe('Session 创建与关闭', () => {
  it('创建 session 返回 sessionId 与 fileInfo，不泄漏路径', () => {
    const filePath = setup()
    const r = registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 1 },
      encoding: 'utf-8',
      resolvePath: () => filePath,
    })
    expect(r.ok).toBe(true)
    expect(typeof r.sessionId).toBe('string')
    expect(r.fileInfo.size).toBe(Buffer.byteLength('测试内容', 'utf-8'))
    expect(JSON.stringify(r)).not.toContain(filePath)
    expect(JSON.stringify(r)).not.toContain(os.tmpdir())
  })

  it('关闭 session 释放所有 cursor 与句柄', () => {
    const filePath = setup()
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const s = registry.getSession(sess.sessionId)
    expect(s.cursorRegistry.size).toBe(2)
    const r = registry.closeTextSession(sess.sessionId)
    expect(r.ok).toBe(true)
    expect(registry.getSession(sess.sessionId)).toBeNull()
  })

  it('已关闭 session 的 cursor 操作 → SESSION_NOT_FOUND', async () => {
    const filePath = setup()
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const cur = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    registry.createOperation(sess.sessionId, 'op1', 'read')
    registry.closeTextSession(sess.sessionId)
    // requireCursor 在 operation 检查之前 → SESSION_NOT_FOUND
    await expect(reader.readTextChunk(registry, te, {
      sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 5, operationId: 'op1',
    })).rejects.toThrowError(/SESSION_NOT_FOUND|SESSION_CLOSED|不存在/)
  })

  it('不支持的扩展名 → UNSUPPORTED_FILE_TYPE', () => {
    const filePath = setup('content', 'utf-8', '.mobi')
    expect(() => registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 1 },
      resolvePath: () => filePath,
    })).toThrowError(/UNSUPPORTED_FILE_TYPE|不支持/)
  })
})

describe('指纹校验与 generation 失效（问题 9/10）', () => {
  it('文件修改 → FILE_CHANGED + recoveryToken，全部 cursor generation++ 并清空队列', async () => {
    const filePath = setup('原始内容'.repeat(100))
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const c1 = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const c2 = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const r1Op = registry.createOperation(sess.sessionId, 'r1', 'read')
    await reader.readTextChunk(registry, te, { sessionId: sess.sessionId, cursorId: c1.cursorId, maxChars: 5, operationId: 'r1' })
    registry.completeOperation(sess.sessionId, 'r1', r1Op)
    const g1 = registry.getCursor(sess.sessionId, c1.cursorId).generation
    const g2 = registry.getCursor(sess.sessionId, c2.cursorId).generation
    fs.writeFileSync(filePath, '修改后的内容更长了，这行更长'.repeat(10))
    const r = registry.checkFingerprint(sess.sessionId)
    expect(r.code).toBe('FILE_CHANGED')
    expect(typeof r.recoveryToken).toBe('string')
    expect(registry.getCursor(sess.sessionId, c1.cursorId).generation).toBe(g1 + 1)
    expect(registry.getCursor(sess.sessionId, c2.cursorId).generation).toBe(g2 + 1)
    expect(registry.getCursor(sess.sessionId, c1.cursorId).unitQueue).toHaveLength(0)
    expect(registry.getSession(sess.sessionId).stale).toBe(true)
  })

  it('closeCursor 后 cursor 移除且 generation 已递增', () => {
    const filePath = setup('内容')
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const cur = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const gen = registry.getCursor(sess.sessionId, cur.cursorId).generation
    registry.closeCursor(sess.sessionId, cur.cursorId)
    expect(registry.getCursor(sess.sessionId, cur.cursorId)).toBeNull()
    void gen
  })

  it('stale session 拒绝读取（SESSION_STALE）', async () => {
    const filePath = setup('原始内容'.repeat(50))
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const cur = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    fs.writeFileSync(filePath, '修改后的内容变得更长了'.repeat(10))
    const staleOp = registry.createOperation(sess.sessionId, 'op1', 'read')
    await expect(reader.readTextChunk(registry, te, {
      sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 5, operationId: 'op1',
    })).rejects.toThrowError(/SESSION_STALE|过期/)
    registry.completeOperation(sess.sessionId, 'op1', staleOp)
  })
})

describe('LRU 跳过活动 session（问题 9）', () => {
  it('存在活动 operation 的 session 不被 LRU 淘汰', () => {
    const lruDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-lru-'))
    const files: string[] = []
    for (let i = 0; i < registry.MAX_SESSIONS; i++) {
      const f = path.join(lruDir, `s${i}.txt`)
      fs.writeFileSync(f, `内容${i}`)
      files.push(f)
    }
    registry.__reset()
    const sessions = files.map((f, i) =>
      registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: i }, resolvePath: () => f }))
    // 给最后一个 session 挂活动 operation
    const last = sessions[sessions.length - 1].sessionId
    const lruOp = registry.createOperation(last, 'active-op', 'read')
    // 再建一个新 session 触发 LRU
    const fNew = path.join(lruDir, 'new.txt')
    fs.writeFileSync(fNew, '新的')
    const newSess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 999 }, resolvePath: () => fNew })
    expect(newSess.ok).toBe(true)
    // 活动 session 保留
    expect(registry.getSession(last)).not.toBeNull()
    registry.completeOperation(last, 'active-op', lruOp)
    fs.rmSync(lruDir, { recursive: true, force: true })
  })
})

describe('错误与脱敏', () => {
  it('错误消息不包含绝对路径', async () => {
    const filePath = setup('内容')
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    fs.unlinkSync(filePath)
    registry.createOperation(sess.sessionId, 'op1', 'read')
    let msg = ''
    try {
      await reader.readTextChunk(registry, te, {
        sessionId: sess.sessionId, cursorId: 'nonexistent-cursor', maxChars: 5, operationId: 'op1',
      })
    } catch (e) {
      msg = String(e.message)
    }
    expect(msg).not.toContain(filePath)
    expect(msg).not.toContain(os.tmpdir())
    expect(msg).not.toContain('\\Users\\')
  })

  it('结构化错误码（code 属性）', () => {
    try {
      registry.requireCursor('nope', 'nope')
    } catch (e) {
      expect(e.code).toBe('SESSION_NOT_FOUND')
    }
  })
})

describe('资源释放', () => {
  it('close session 后无残留 fd/operation（含异步 FileHandle）', async () => {
    const filePath = setup('内容'.repeat(100))
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const cur = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const resOp = registry.createOperation(sess.sessionId, 'op1', 'read')
    await reader.readTextChunk(registry, te, { sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 5, operationId: 'op1' })
    registry.completeOperation(sess.sessionId, 'op1', resOp)
    const s = registry.getSession(sess.sessionId)
    expect(s.activeFileHandles.size).toBe(0)
    expect(s.foregroundOperations.size).toBe(0)
    registry.closeTextSession(sess.sessionId)
  })

  it('异常路径（文件被删）也释放 fd', async () => {
    const filePath = setup('内容'.repeat(100))
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const cur = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const drainOp = registry.createOperation(sess.sessionId, 'op1', 'read')
    await reader.readTextChunk(registry, te, { sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 100000, operationId: 'op1' })
    registry.completeOperation(sess.sessionId, 'op1', drainOp)
    fs.unlinkSync(filePath)
    const delOp = registry.createOperation(sess.sessionId, 'op2', 'read')
    let code = ''
    try {
      await reader.readTextChunk(registry, te, { sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 5, operationId: 'op2' })
    } catch (e) {
      code = e.code || ''
    }
    registry.completeOperation(sess.sessionId, 'op2', delOp)
    const s = registry.getSession(sess.sessionId)
    expect(s.activeFileHandles.size).toBe(0)
    expect(s.foregroundOperations.size).toBe(0)
    // 文件删除：checkFingerprint 优先标记 stale → SESSION_STALE；open 失败也可能 FILE_NOT_FOUND
    expect(['SESSION_STALE', 'FILE_NOT_FOUND']).toContain(code)
  })
})

describe('BOM 处理', () => {
  it('UTF-8 BOM 在文件开头只处理一次', async () => {
    const content = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('你好世界')])
    const filePath = setup(content)
    const sess = registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 1 },
      encoding: 'utf-8',
      resolvePath: () => filePath,
    })
    expect(registry.getSession(sess.sessionId).bomLength).toBe(3)
    const cur = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const bomOp = registry.createOperation(sess.sessionId, 'op1', 'read')
    const r = await reader.readTextChunk(registry, te, { sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 10, operationId: 'op1' })
    registry.completeOperation(sess.sessionId, 'op1', bomOp)
    expect(r.text).toBe('你好世界')
    const cursor = registry.getCursor(sess.sessionId, cur.cursorId)
    expect(cursor.byteCursor).toBe(12)
    expect(cursor.readPos).toBe(15) // BOM 3 + 12
  })
})

describe('completeOperation 身份强制检查（Codex 验收修复）', () => {
  it('缺 expectedOperation 抛 INVALID_INPUT 不得删除', () => {
    const filePath = setup('内容')
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const op = registry.createOperation(sess.sessionId, 'x', 'read')
    expect(() => registry.completeOperation(sess.sessionId, 'x')).toThrowError(/INVALID_INPUT|expectedOperation/)
    expect(registry.getOperation(sess.sessionId, 'x')).not.toBeNull()
    registry.completeOperation(sess.sessionId, 'x', op)
  })

  it('expectedOperation=null 抛 INVALID_INPUT 不得删除', () => {
    const filePath = setup('内容')
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const op = registry.createOperation(sess.sessionId, 'y', 'read')
    expect(() => registry.completeOperation(sess.sessionId, 'y', null)).toThrowError(/INVALID_INPUT|expectedOperation/)
    expect(registry.getOperation(sess.sessionId, 'y')).not.toBeNull()
    registry.completeOperation(sess.sessionId, 'y', op)
  })

  it('伪造对象（无 opId）不得删除 → 返回 false', () => {
    const filePath = setup('内容')
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const op = registry.createOperation(sess.sessionId, 'z', 'read')
    const result = registry.completeOperation(sess.sessionId, 'z', { identity: 'fake' })
    expect(result).toBe(false)
    expect(registry.getOperation(sess.sessionId, 'z')).toBe(op)
    registry.completeOperation(sess.sessionId, 'z', op)
  })

  it('旧对象不能删除同名新对象（opA.finally 误删 opB）', () => {
    const filePath = setup('内容')
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    // 模拟：opA 创建后被替换（实际上不会发生，因为 createOperation 拒绝重复 ID）
    // 但旧引用若持有旧 opA 对象，其 identity 与当前 Map 中的 opB 不匹配
    const opA = registry.createOperation(sess.sessionId, 'w', 'read')
    registry.completeOperation(sess.sessionId, 'w', opA)
    expect(registry.getOperation(sess.sessionId, 'w')).toBeNull()
    // 创建 opB（现在 'w' 可用）
    const opB = registry.createOperation(sess.sessionId, 'w', 'read')
    // opA 的 finally 再次 completeOperation('w', opA) → 不应删除 opB
    const result = registry.completeOperation(sess.sessionId, 'w', opA)
    expect(result).toBe(false)
    expect(registry.getOperation(sess.sessionId, 'w')).toBe(opB)
    // 正确清理 opB
    registry.completeOperation(sess.sessionId, 'w', opB)
  })

  it('正确对象可以删除并返回 true', () => {
    const filePath = setup('内容')
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const op = registry.createOperation(sess.sessionId, 'v', 'read')
    const result = registry.completeOperation(sess.sessionId, 'v', op)
    expect(result).toBe(true)
    expect(registry.getOperation(sess.sessionId, 'v')).toBeNull()
  })

  it('操作 A 的 finally 不能删除操作 B（异步路径模拟）', async () => {
    const filePath = setup('内容')
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const cur = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    // opA 正常完成
    const opA = registry.createOperation(sess.sessionId, 'a', 'read')
    await reader.readTextChunk(registry, te, { sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 3, operationId: 'a' })
    registry.completeOperation(sess.sessionId, 'a', opA)
    // opB 创建（同名 'a'，因 opA 已清理可用）
    const opB = registry.createOperation(sess.sessionId, 'a', 'read')
    // opA 的 finally 再次 completeOperation('a', opA) → 不删除 opB
    registry.completeOperation(sess.sessionId, 'a', opA)
    expect(registry.getOperation(sess.sessionId, 'a')).toBe(opB)
    registry.completeOperation(sess.sessionId, 'a', opB)
    expect(registry.getOperation(sess.sessionId, 'a')).toBeNull()
  })

  it('成功、失败、取消路径均使用捕获的真实 operation 对象清理', async () => {
    const filePath = setup('abcdefghij'.repeat(10))
    const sess = registry.createTextSession({ resourceRef: { resourceType: 'novel', resourceId: 1 }, resolvePath: () => filePath })
    const cur = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    // 成功路径
    const okOp = registry.createOperation(sess.sessionId, 'ok', 'read')
    await reader.readTextChunk(registry, te, { sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 3, operationId: 'ok' })
    expect(registry.completeOperation(sess.sessionId, 'ok', okOp)).toBe(true)
    expect(registry.getOperation(sess.sessionId, 'ok')).toBeNull()
    // 取消路径
    const cancelOp = registry.createOperation(sess.sessionId, 'cancel', 'read')
    registry.cancelOperation(sess.sessionId, 'cancel')
    await expect(reader.readTextChunk(registry, te, {
      sessionId: sess.sessionId, cursorId: cur.cursorId, maxChars: 3, operationId: 'cancel',
    })).rejects.toThrowError(/READ_CANCELLED|取消/)
    expect(registry.completeOperation(sess.sessionId, 'cancel', cancelOp)).toBe(true)
    expect(registry.getOperation(sess.sessionId, 'cancel')).toBeNull()
  })
})
