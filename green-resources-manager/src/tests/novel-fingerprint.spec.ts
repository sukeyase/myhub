/**
 * 第 20 阶段 Round 3 — 文件指纹变化测试（§15 #11）
 *
 * 覆盖：FILE_CHANGED 响应附 recoveryToken；checkFingerprint 标记 stale；
 * 三选恢复（reset / keep-percentage）走真实 file-change-recovery 事务；
 * 恢复后重开会话。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createTempDir, type TempDir } from './helpers/temp-dir'
import Database from 'better-sqlite3'

const require = createRequire(import.meta.url)
const registry = require('../../electron/services/text-session-registry')
const repo = require('../../electron/database/reading-state-repository')

let tmp: TempDir
let dbPath: string
let bookPath: string
let sessionId = ''

const EMPTY = {
  readProgress: 0,
  currentPage: 0,
  currentChapter: 0,
  readTime: 0,
  totalWords: 0,
  totalChars: 0,
  encoding: 'auto',
  textFileFingerprint: null,
}

function makeDb() {
  const d = new Database(dbPath)
  return d
}

beforeEach(() => {
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  const db = new Database(dbPath)
  db.exec('CREATE TABLE novel (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT, version TEXT)')
  db.close()
  bookPath = path.join(tmp.path, 'book.txt')
  fs.writeFileSync(bookPath, 'original content')
  repo.__reset()
  repo.__setDbFactory(() => makeDb())
  registry.__reset()
  const sess = registry.createTextSession({
    resourceRef: { resourceType: 'novel', resourceId: 'n1' },
    encoding: 'utf-8',
    resolvePath: () => bookPath,
  })
  sessionId = sess.sessionId
})

afterEach(() => {
  repo.__resetDbFactory()
  repo.__reset()
  registry.__reset()
  if (tmp) tmp.cleanup()
})

describe('FILE_CHANGED 与 recoveryToken', () => {
  it('文件修改后 checkFingerprint → FILE_CHANGED + recoveryToken，session 标记 stale', () => {
    expect(registry.checkFingerprint(sessionId)).toBeNull()
    fs.writeFileSync(bookPath, 'modified content is longer now')
    const r = registry.checkFingerprint(sessionId)
    expect(r).not.toBeNull()
    expect(r.code).toBe('FILE_CHANGED')
    expect(typeof r.recoveryToken).toBe('string')
    expect(registry.getSession(sessionId).stale).toBe(true)
    // token 已签发（issued）
    const session = registry.getSession(sessionId)
    const token = session.actionTokens.get(r.recoveryToken)
    expect(token).toBeDefined()
    expect(token.kind).toBe('recovery')
    expect(token.state).toBe('issued')
    expect(token.oldValue).toEqual(session.fingerprint)
    expect(token.newValue).not.toEqual(session.fingerprint)
  })

  it('stale session 禁止普通 read（SESSION_STALE）', async () => {
    // 先建 cursor（session 未 stale），再改文件触发 stale
    const cur = registry.createCursor(sessionId, { encoding: 'utf-8' })
    fs.writeFileSync(bookPath, 'modified content is longer now')
    registry.checkFingerprint(sessionId)
    const chunkReader = require('../../electron/services/text-chunk-reader')
    const te = require('../../electron/services/text-encoding')
    const op = registry.createOperation(sessionId, 'r1', 'read')
    await expect(chunkReader.readTextChunk(registry, te, {
      sessionId, cursorId: cur.cursorId, maxChars: 5, operationId: 'r1',
    })).rejects.toThrowError(/SESSION_STALE|过期/)
    registry.completeOperation(sessionId, 'r1', op)
  })
})

/** 顶层辅助：setupRecovery / runRecovery（供两个 describe 共用） */
function setupRecovery(fingerprint: { size: number; mtimeMs: number }) {
  const session = registry.getSession(sessionId)
  session.stale = true
  const newFp = { size: fs.statSync(bookPath).size, mtimeMs: fs.statSync(bookPath).mtimeMs }
  const tokenValue = 'rt-recover'
  session.actionTokens.set(tokenValue, {
    kind: 'recovery',
    ownerSessionId: sessionId,
    ownerFrameId: undefined,
    resourceId: 'n1',
    oldValue: fingerprint,
    newValue: newFp,
    canonicalPath: session.canonicalPath,
    expiresAt: Date.now() + 60000,
    state: 'issued',
  })
  return { session, tokenValue, newFp }
}

function runRecovery(tokenValue: string, action: 'reset' | 'keep-percentage', expectedOld: Record<string, unknown>): Promise<any> {
  return repo.updateNovelReadingState(
    {
      resourceId: 'n1',
      sessionId,
      mode: 'file-change-recovery',
      patch: { currentPage: 2 },
      recoveryToken: tokenValue,
      recoveryAction: action,
      expectedOldState: expectedOld,
      sourceOpId: `recover-${Date.now()}`,
    },
    {
      tokenStore: registry.getSession(sessionId).actionTokens,
      sessionId,
      resourceId: 'n1',
      canonicalPath: registry.getSession(sessionId).canonicalPath,
      session: registry.getSession(sessionId),
      statFile: () => {
        const s = fs.statSync(bookPath)
        return { size: s.size, mtimeMs: s.mtimeMs }
      },
      closeSession: (sid: string) => registry.closeTextSession(sid),
    }
  )
}

describe('三选恢复（真实 file-change-recovery 事务）', () => {
  it('文件变化 → reset 恢复（进度归零）+ 新 fingerprint 落库 + 旧 session 关闭', async () => {
    const oldFp = registry.getSession(sessionId).fingerprint
    const db = makeDb()
    db.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run(
      'n1',
      JSON.stringify({ name: '书', ...EMPTY, encoding: 'utf-8', textFileFingerprint: oldFp, readProgress: 60 }),
      't'
    )
    db.close()
    // 文件变化
    fs.writeFileSync(bookPath, 'changed much longer content for recovery')
    const changed = registry.checkFingerprint(sessionId)
    expect(changed.code).toBe('FILE_CHANGED')
    const { tokenValue } = setupRecovery(oldFp)
    const expectedOld = { ...EMPTY, encoding: 'utf-8', textFileFingerprint: oldFp, readProgress: 60 }
    const r = await runRecovery(tokenValue, 'reset', expectedOld)
    expect(r.ok).toBe(true)
    expect(r.state.readProgress).toBe(0) // reset → 0
    expect(r.state.textFileFingerprint).toEqual({ size: fs.statSync(bookPath).size, mtimeMs: fs.statSync(bookPath).mtimeMs })
    // 落库
    const check = makeDb()
    const row = check.prepare('SELECT jsonData FROM novel WHERE id = ?').get('n1') as { jsonData: string }
    check.close()
    const parsed = JSON.parse(row.jsonData)
    expect(parsed.textFileFingerprint).toEqual(r.state.textFileFingerprint)
    expect(parsed.readProgress).toBe(0)
    // 旧 session 关闭（recovery 成功后）
    expect(registry.getSession(sessionId)).toBeNull()
  })

  it('keep-percentage 恢复：服务端保留百分比', async () => {
    const oldFp = registry.getSession(sessionId).fingerprint
    const db = makeDb()
    db.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run(
      'n1',
      JSON.stringify({ name: '书', ...EMPTY, encoding: 'utf-8', textFileFingerprint: oldFp, readProgress: 45 }),
      't'
    )
    db.close()
    fs.writeFileSync(bookPath, 'changed much longer content for recovery')
    registry.checkFingerprint(sessionId)
    const { tokenValue } = setupRecovery(oldFp)
    const expectedOld = { ...EMPTY, encoding: 'utf-8', textFileFingerprint: oldFp, readProgress: 45 }
    const r = await runRecovery(tokenValue, 'keep-percentage', expectedOld)
    expect(r.ok).toBe(true)
    expect(r.state.readProgress).toBe(45) // 百分比语义不变
  })
})

describe('恢复后重开会话', () => {
  it('新 fingerprint 下重建 session 正常读取', async () => {
    const oldFp = registry.getSession(sessionId).fingerprint
    const db = makeDb()
    db.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run(
      'n1',
      JSON.stringify({ name: '书', ...EMPTY, encoding: 'utf-8', textFileFingerprint: oldFp }),
      't'
    )
    db.close()
    fs.writeFileSync(bookPath, 'changed much longer content for recovery')
    registry.checkFingerprint(sessionId)
    const { tokenValue } = setupRecovery(oldFp)
    const expectedOld = { ...EMPTY, encoding: 'utf-8', textFileFingerprint: oldFp }
    const r = await runRecovery(tokenValue, 'reset', expectedOld)
    expect(r.ok).toBe(true)
    // 重开 session：新 fingerprint 匹配（checkFingerprint 返回 null）
    const sess2 = registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      encoding: 'utf-8',
      resolvePath: () => bookPath,
    })
    expect(sess2.ok).toBe(true)
    expect(registry.checkFingerprint(sess2.sessionId)).toBeNull()
    registry.closeTextSession(sess2.sessionId)
  })
})
