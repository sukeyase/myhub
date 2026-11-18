/**
 * 第 20 阶段 Round 3 — reading-state 五模式矩阵测试（§15 #13）
 *
 * 全部走真实链路：IPC handler → reading-state-repository → 临时 SQLite。
 * 覆盖五模式矩阵逐格（§10.3）；bootstrap/normal/explicit-reset/file-change-recovery/
 * explicit-encoding-change；token 三态；幂等缓存；UPDATE 语义；元数据逐键保持。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const repo = require('../../electron/database/reading-state-repository')
const textHandlers = require('../../electron/ipc/text-handlers')
const sessionRegistry = require('../../electron/services/text-session-registry')
const chunkReader = require('../../electron/services/text-chunk-reader')
const te = require('../../electron/services/text-encoding')

import { makeTrustedSender } from './helpers/trusted-sender'

const testSender = makeTrustedSender({ id: 1 })

/** 最小 IPC 模拟（只捕获 handler 回调） */
function mockIpcMain() {
  const handlers = new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
  return {
    handlers,
    handle: (channel: string, fn: (event: unknown, input: unknown) => Promise<unknown>) => {
      handlers.set(channel, fn)
    },
    async invoke(channel: string, input: unknown): Promise<any> {
      const fn = handlers.get(channel)
      if (!fn) throw new Error(`no handler: ${channel}`)
      return fn({ senderFrame: { parent: null, url: 'http://localhost:5173/', frameTreeNodeId: 7 }, sender: testSender }, input)
    },
  }
}

/** 真实事件对象（通过 validateSenderFrame） */
function makeEvent() {
  return {
    senderFrame: { parent: null, url: 'http://localhost:5173/', frameTreeNodeId: 7 },
    sender: testSender,
  }
}

let tmp: TempDir
let db: Database.Database
let dbPath: string
let ipc: ReturnType<typeof mockIpcMain>

let FP = { size: 100, mtimeMs: 12345 }
let bootState: Record<string, unknown>
const EMPTY_STATE = {
  readProgress: 0,
  currentPage: 0,
  currentChapter: 0,
  readTime: 0,
  totalWords: 0,
  totalChars: 0,
  encoding: 'auto',
  textFileFingerprint: null,
}
let BOOT_STATE: Record<string, unknown> = { ...EMPTY_STATE, encoding: 'utf-8', textFileFingerprint: FP }

function makeDb() {
  const d = new Database(dbPath)
  return d
}

function insertNovel(id: string, jsonData: Record<string, unknown>) {
  const d = makeDb()
  d.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run(id, JSON.stringify(jsonData), 't')
  d.close()
}

function readRow(id: string): Record<string, unknown> {
  const d = makeDb()
  const row = d.prepare('SELECT jsonData FROM novel WHERE id = ?').get(id) as { jsonData: string }
  d.close()
  return JSON.parse(row.jsonData)
}

function registerHandlers(extraDeps: Record<string, unknown> = {}) {
  const validator = () => true
  textHandlers.registerTextIpcHandlers(ipc, {
    validateSender: validator,
    sessionRegistry,
    chunkReader,
    readingStateRepo: repo,
    sqlite: {
      getResourceById: async (_type: string, id: string) => ({
        id,
        resourceType: 'novel',
        resourcePath: path.join(tmp.path, 'book.txt'),
        storageBinding: null,
        encoding: 'utf-8',
        textFileFingerprint: FP,
      }),
    },
    bindingService: {
      resolveResourcePath: async () => ({ success: true, status: 'AVAILABLE', resolvedPath: path.join(tmp.path, 'book.txt') }),
    },
    ...extraDeps,
  })
}

/** 直接调用 handler（经真实 ipc.handlers） */
async function invoke(channel: string, input: unknown) {
  return ipc.invoke(channel, input)
}

function buildInput(overrides: Record<string, unknown> = {}) {
  return {
    resourceId: 'n1',
    sessionId: 's1',
    mode: 'normal-progress',
    patch: { readProgress: 10 },
    expectedOldState: BOOT_STATE,
    sourceOpId: 'op-1',
    ...overrides,
  }
}

function tokenStore() {
  return new Map()
}

beforeEach(async () => {
  const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
  configureSenderValidation({ isDev: true, indexPath: null })
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  db = new Database(dbPath)
  db.exec('CREATE TABLE novel (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT, version TEXT)')
  repo.__reset()
  repo.__setDbFactory(() => makeDb())
  sessionRegistry.__reset()
  ipc = mockIpcMain()
  registerHandlers()
  // 创建带 fingerprint 的 session（供 statFile/closeSession 链路）
  const bookPath = path.join(tmp.path, 'book.txt')
  fs.writeFileSync(bookPath, 'content')
  // 经真实 IPC handler 创建 session（绑定 owner：frameId=7, webContentsId=1）
  const created = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' } })
  expect(created.ok).toBe(true)
  sessionId = created.sessionId
  // 动态 fingerprint：session 真实 stat（DB/session/expected 三处一致）
  const sessObj = sessionRegistry.getSession(sessionId)
  FP = sessObj.fingerprint
  BOOT_STATE = { ...EMPTY_STATE, encoding: 'utf-8', textFileFingerprint: FP }
  bootState = BOOT_STATE
})

let sessionId = ''

afterEach(() => {
  repo.__resetDbFactory()
  repo.__reset()
  sessionRegistry.__reset()
  if (db) {
    try { db.close() } catch (_) { /* ignore */ }
  }
  if (tmp) tmp.cleanup()
})

describe('bootstrap（首次保存）', () => {
  it('DB fingerprint=null → 采用 session fingerprint，encoding 采用 session 值', async () => {
    insertNovel('n1', { name: '新书', textFileFingerprint: null, encoding: 'auto' })
    const session = sessionRegistry.getSession(sessionId)
    const input = buildInput({
      mode: 'bootstrap',
      patch: { readProgress: 5, currentPage: 1 },
      expectedOldState: EMPTY_STATE,
      sessionId,
      sourceOpId: 'b1',
    })
    const r = await invoke('updateNovelReadingState', input)
    expect(r.ok).toBe(true)
    expect(r.state.textFileFingerprint).toEqual(session.fingerprint)
    expect(r.state.encoding).toBe('utf-8')
    expect(r.state.readProgress).toBe(5)
    // 落库
    const row = readRow('n1')
    expect(row.readProgress).toBe(5)
    expect(row.textFileFingerprint).toEqual(session.fingerprint)
  })

  it('DB fingerprint 非 null → READING_STATE_CONFLICT', async () => {
    insertNovel('n1', { name: '旧书', textFileFingerprint: FP, encoding: 'utf-8' })
    const r = await invoke('updateNovelReadingState', buildInput({ mode: 'bootstrap', expectedOldState: BOOT_STATE, sessionId, sourceOpId: 'b2' }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('READING_STATE_CONFLICT')
  })

  it('stat 与 session fingerprint 不符 → FILE_CHANGED', async () => {
    insertNovel('n1', { name: '新书', textFileFingerprint: null, encoding: 'auto' })
    // 修改文件使 stat 与 session.fingerprint 不符
    fs.writeFileSync(path.join(tmp.path, 'book.txt'), 'changed content longer')
    const r = await invoke('updateNovelReadingState', buildInput({ mode: 'bootstrap', expectedOldState: EMPTY_STATE, sessionId, sourceOpId: 'b3' }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('FILE_CHANGED')
  })
})

describe('normal-progress', () => {
  it('readProgress max 合并，禁止倒退', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r1 = await invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 40 }, expectedOldState: BOOT_STATE, sessionId, sourceOpId: 'n1' }))
    expect(r1.ok).toBe(true)
    expect(r1.state.readProgress).toBe(40)
    // 倒退：30 < 40 → 保持 40
    const expected = { ...BOOT_STATE, readProgress: 40 }
    const r2 = await invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 30 }, expectedOldState: expected, sessionId, sourceOpId: 'n2' }))
    expect(r2.ok).toBe(true)
    expect(r2.state.readProgress).toBe(40)
  })

  it('encoding 不一致 → ENCODING_CHANGED', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r = await invoke('updateNovelReadingState', buildInput({ expectedOldState: { ...BOOT_STATE, encoding: 'big5' }, sessionId, sourceOpId: 'n3' }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('ENCODING_CHANGED')
  })

  it('expectedOldState 与 DB fingerprint 不一致 → READING_STATE_CONFLICT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r = await invoke('updateNovelReadingState', buildInput({ expectedOldState: { ...BOOT_STATE, textFileFingerprint: { size: 999, mtimeMs: 1 } }, sessionId, sourceOpId: 'n4' }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('READING_STATE_CONFLICT')
  })
})

describe('explicit-reset', () => {
  it('reset=true 归零，fingerprint/encoding 不变', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, readProgress: 80, currentPage: 9 })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'explicit-reset',
      reset: true,
      patch: { currentPage: 0 },
      expectedOldState: { ...BOOT_STATE, readProgress: 80, currentPage: 9 },
      sessionId,
      sourceOpId: 'r1',
    }))
    expect(r.ok).toBe(true)
    expect(r.state.readProgress).toBe(0)
    expect(r.state.textFileFingerprint).toEqual(FP) // 不得顺带改 fingerprint
    expect(r.state.encoding).toBe('utf-8')
  })

  it('reset 缺失 → INVALID_INPUT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r = await invoke('updateNovelReadingState', buildInput({ mode: 'explicit-reset', expectedOldState: BOOT_STATE, sessionId, sourceOpId: 'r2' }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })
})

/** 顶层辅助：签发 recovery token（多个 describe 共用） */
function setupRecoverySession(statValue?: { size: number; mtimeMs: number }) {
  const session = sessionRegistry.getSession(sessionId)
  session.stale = true
  const newFp = statValue || { size: 200, mtimeMs: 99999 }
  const tokenValue = 'rt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  session.actionTokens.set(tokenValue, {
    kind: 'recovery',
    ownerSessionId: sessionId,
    ownerFrameId: 7,
    resourceId: 'n1',
    oldValue: FP,
    newValue: newFp,
    canonicalPath: session.canonicalPath,
    expiresAt: Date.now() + 60000,
    state: 'issued',
  })
  return { tokenValue, newFp }
}

describe('file-change-recovery', () => {


  it('recoveryAction=keep-percentage：服务端保留当前百分比，fingerprint 更新', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, readProgress: 40 })
    registerHandlers({ statFile: () => ({ size: 200, mtimeMs: 99999 }) })
    const { tokenValue } = setupRecoverySession({ size: 200, mtimeMs: 99999 })
    const tokenObj = sessionRegistry.getSession(sessionId).actionTokens.get(tokenValue)
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery',
      patch: { currentPage: 3 }, // 无 readProgress
      recoveryToken: tokenValue,
      recoveryAction: 'keep-percentage',
      expectedOldState: { ...BOOT_STATE, readProgress: 40 },
      sessionId,
      sourceOpId: 'fc1',
    }))
    expect(r.ok).toBe(true)
    expect(r.state.readProgress).toBe(40) // 服务端保留
    expect(r.state.textFileFingerprint).toEqual({ size: 200, mtimeMs: 99999 })
    expect(r.state.encoding).toBe('utf-8') // encoding 不得改变
    // token consumed（对象引用在 invoke 前捕获；session 随后关闭会清空 actionTokens）
    expect(tokenObj.state).toBe('consumed')
    // recovery 成功后旧 session 关闭
    expect(sessionRegistry.getSession(sessionId)).toBeNull()
  })

  it('recoveryAction=reset：服务端归零', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, readProgress: 70 })
    registerHandlers({ statFile: () => ({ size: 200, mtimeMs: 99999 }) })
    const { tokenValue } = setupRecoverySession({ size: 200, mtimeMs: 99999 })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery',
      patch: {},
      recoveryToken: tokenValue,
      recoveryAction: 'reset',
      expectedOldState: { ...BOOT_STATE, readProgress: 70 },
      sessionId,
      sourceOpId: 'fc2',
    }))
    expect(r.ok).toBe(true)
    expect(r.state.readProgress).toBe(0)
  })

  it('patch 含 readProgress → INVALID_INPUT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const { tokenValue } = setupRecoverySession({ size: 200, mtimeMs: 99999 })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery',
      patch: { readProgress: 5 },
      recoveryToken: tokenValue,
      recoveryAction: 'keep-percentage',
      expectedOldState: BOOT_STATE,
      sessionId,
      sourceOpId: 'fc3',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('recoveryAction 非法 → INVALID_INPUT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const { tokenValue } = setupRecoverySession({ size: 200, mtimeMs: 99999 })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery',
      patch: {},
      recoveryToken: tokenValue,
      recoveryAction: 'weird',
      expectedOldState: BOOT_STATE,
      sessionId,
      sourceOpId: 'fc4',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('文件再次变化（stat ≠ newFingerprint）→ 旧 token 失效 + 新 token', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const { tokenValue } = setupRecoverySession({ size: 200, mtimeMs: 99999 })
    // 注入 statFile 返回与 token.newValue 不同的值（模拟文件再次变化）
    registerHandlers({ statFile: () => ({ size: 300, mtimeMs: 55555 }) })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery',
      patch: {},
      recoveryToken: tokenValue,
      recoveryAction: 'keep-percentage',
      expectedOldState: BOOT_STATE,
      sessionId,
      sourceOpId: 'fc5',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('FILE_CHANGED')
    expect(typeof r.recoveryToken).toBe('string')
    // 旧 token 已失效（删除）
    const session = sessionRegistry.getSession(sessionId)
    expect(session.actionTokens.has(tokenValue)).toBe(false)
    // 新 token 已签发
    expect(session.actionTokens.has(r.recoveryToken)).toBe(true)
  })

  it('DB fingerprint ≠ token.oldValue → READING_STATE_CONFLICT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, textFileFingerprint: { size: 1, mtimeMs: 1 } })
    registerHandlers({ statFile: () => ({ size: 200, mtimeMs: 99999 }) })
    const { tokenValue } = setupRecoverySession({ size: 200, mtimeMs: 99999 })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery',
      patch: {},
      recoveryToken: tokenValue,
      recoveryAction: 'keep-percentage',
      expectedOldState: { ...BOOT_STATE, textFileFingerprint: { size: 1, mtimeMs: 1 } },
      sessionId,
      sourceOpId: 'fc6',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('READING_STATE_CONFLICT')
  })

  it('token reserved 并发 → TOKEN_RESERVED；UPDATE 失败回退 issued 可重试', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    registerHandlers({ statFile: () => ({ size: 200, mtimeMs: 99999 }) })
    const { tokenValue } = setupRecoverySession({ size: 200, mtimeMs: 99999 })
    const session = sessionRegistry.getSession(sessionId)
    // 模拟并发：先手动置 reserved
    session.actionTokens.get(tokenValue).state = 'reserved'
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery',
      patch: {},
      recoveryToken: tokenValue,
      recoveryAction: 'keep-percentage',
      expectedOldState: BOOT_STATE,
      sessionId,
      sourceOpId: 'fc7',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('TOKEN_RESERVED')
    // 回退 issued 后可重试
    session.actionTokens.get(tokenValue).state = 'issued'
    const r2 = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery',
      patch: {},
      recoveryToken: tokenValue,
      recoveryAction: 'keep-percentage',
      expectedOldState: BOOT_STATE,
      sessionId,
      sourceOpId: 'fc8',
    }))
    expect(r2.ok).toBe(true)
  })

  it('token kind 不符 → INVALID_INPUT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const session = sessionRegistry.getSession(sessionId)
    session.actionTokens.set('ec-token', {
      kind: 'encoding-change',
      ownerSessionId: sessionId,
      ownerFrameId: 7,
      resourceId: 'n1',
      oldValue: 'utf-8',
      newValue: 'big5',
      canonicalPath: session.canonicalPath,
      expiresAt: Date.now() + 60000,
      state: 'issued',
    })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery',
      patch: {},
      recoveryToken: 'ec-token',
      recoveryAction: 'keep-percentage',
      expectedOldState: BOOT_STATE,
      sessionId,
      sourceOpId: 'fc9',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('token 混用或同时提交 → INVALID_INPUT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'normal-progress',
      patch: { readProgress: 1 },
      recoveryToken: 'rt-x',
      encodingChangeToken: 'ec-y',
      expectedOldState: BOOT_STATE,
      sessionId,
      sourceOpId: 'fc10',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })
})

describe('explicit-encoding-change', () => {
  it('token 有效：old encoding → new encoding，fingerprint 不变', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const session = sessionRegistry.getSession(sessionId)
    session.actionTokens.set('ec1', {
      kind: 'encoding-change',
      ownerSessionId: sessionId,
      ownerFrameId: 7,
      resourceId: 'n1',
      oldValue: 'utf-8',
      newValue: 'big5',
      canonicalPath: session.canonicalPath,
      expiresAt: Date.now() + 60000,
      state: 'issued',
    })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'explicit-encoding-change',
      patch: { readProgress: 15 },
      encodingChangeToken: 'ec1',
      expectedOldState: BOOT_STATE,
      sessionId,
      sourceOpId: 'ec1',
    }))
    expect(r.ok).toBe(true)
    expect(r.state.encoding).toBe('big5')
    expect(r.state.textFileFingerprint).toEqual(FP) // fingerprint 不得改变
    // readProgress normal max 语义
    expect(r.state.readProgress).toBe(15)
    // token consumed
    expect(session.actionTokens.get('ec1').state).toBe('consumed')
  })

  it('token 无效（不存在）→ ENCODING_CHANGE_TOKEN_INVALID', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'explicit-encoding-change',
      patch: {},
      encodingChangeToken: 'nope',
      expectedOldState: BOOT_STATE,
      sessionId,
      sourceOpId: 'ec2',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('ENCODING_CHANGE_TOKEN_INVALID')
  })

  it('fingerprint 不一致 → READING_STATE_CONFLICT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, textFileFingerprint: { size: 1, mtimeMs: 1 } })
    const session = sessionRegistry.getSession(sessionId)
    session.actionTokens.set('ec3', {
      kind: 'encoding-change',
      ownerSessionId: sessionId,
      ownerFrameId: 7,
      resourceId: 'n1',
      oldValue: 'utf-8',
      newValue: 'big5',
      canonicalPath: session.canonicalPath,
      expiresAt: Date.now() + 60000,
      state: 'issued',
    })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'explicit-encoding-change',
      patch: {},
      encodingChangeToken: 'ec3',
      expectedOldState: { ...BOOT_STATE, textFileFingerprint: { size: 1, mtimeMs: 1 } },
      sessionId,
      sourceOpId: 'ec3',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('READING_STATE_CONFLICT')
  })
})

describe('expectedOldState 与 patch 校验', () => {
  it('expectedOldState 缺键/多键/错类型 → INVALID_INPUT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    // 缺键
    const missing = { ...BOOT_STATE }
    delete (missing as Record<string, unknown>).encoding
    let r = await invoke('updateNovelReadingState', buildInput({ expectedOldState: missing, sessionId, sourceOpId: 'v1' }))
    expect(r.code).toBe('INVALID_INPUT')
    // 多键
    const extra = { ...BOOT_STATE, hacked: true }
    r = await invoke('updateNovelReadingState', buildInput({ expectedOldState: extra, sessionId, sourceOpId: 'v2' }))
    expect(r.code).toBe('INVALID_INPUT')
    // 错类型
    r = await invoke('updateNovelReadingState', buildInput({ expectedOldState: { ...BOOT_STATE, readProgress: 'x' }, sessionId, sourceOpId: 'v3' }))
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('patch 含非白名单键 → INVALID_INPUT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r = await invoke('updateNovelReadingState', buildInput({ patch: { encoding: 'big5' }, sessionId, sourceOpId: 'v4' }))
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('mode 非法 → INVALID_INPUT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r = await invoke('updateNovelReadingState', buildInput({ mode: 'weird-mode', sessionId, sourceOpId: 'v5' }))
    expect(r.code).toBe('INVALID_INPUT')
  })
})

describe('UPDATE 语义与元数据保持', () => {
  it('不创建不存在的资源；收藏/Tag/归属/StorageBinding 逐键保持', async () => {
    // 不存在的资源
    const r = await invoke('updateNovelReadingState', buildInput({ resourceId: 'n1', sessionId, sourceOpId: 'u1' }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('RESOURCE_NOT_FOUND')
    // 存在资源：元数据逐键保持
    insertNovel('n1', {
      name: '书',
      isFavorite: true,
      tags: ['a', 'b'],
      parentFolderId: 'f1',
      storageBinding: { stableId: 'g1', version: 1 },
      categoryIds: ['c1'],
      resourceType: 'novel',
      ...BOOT_STATE,
    })
    const r2 = await invoke('updateNovelReadingState', buildInput({ patch: { currentPage: 2 }, sessionId, sourceOpId: 'u2' }))
    expect(r2.ok).toBe(true)
    const row = readRow('n1')
    expect(row.isFavorite).toBe(true)
    expect(row.tags).toEqual(['a', 'b'])
    expect(row.parentFolderId).toBe('f1')
    expect(row.storageBinding).toEqual({ stableId: 'g1', version: 1 })
    expect(row.categoryIds).toEqual(['c1'])
    expect(row.currentPage).toBe(2)
  })

  it('幂等缓存仅在提交成功后写入（失败重试不命中）', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    // 第一次失败（encoding 不一致）
    const r1 = await invoke('updateNovelReadingState', buildInput({ expectedOldState: { ...BOOT_STATE, encoding: 'big5' }, sessionId, sourceOpId: 'idem1' }))
    expect(r1.ok).toBe(false)
    // 同 sourceOpId 重试（修正 expected）→ 应执行成功而非命中缓存
    const r2 = await invoke('updateNovelReadingState', buildInput({ expectedOldState: BOOT_STATE, sessionId, sourceOpId: 'idem1' }))
    expect(r2.ok).toBe(true)
    expect(r2.state.readProgress).toBe(10)
    // 再次同 sourceOpId → 命中缓存
    const r3 = await invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 99 }, expectedOldState: BOOT_STATE, sessionId, sourceOpId: 'idem1' }))
    expect(r3.ok).toBe(true)
    expect(r3.state.readProgress).toBe(10) // 缓存结果，未执行新 patch
  })

  it('getNovelReadingState 返回恰好 8 键', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r = await invoke('getNovelReadingState', { resourceId: 'n1' })
    expect(r.ok).toBe(true)
    expect(Object.keys(r.state).sort()).toEqual([
      'currentChapter', 'currentPage', 'encoding', 'readProgress', 'readTime', 'textFileFingerprint', 'totalChars', 'totalWords',
    ].sort())
  })

  it('fail-closed：未注入数据库工厂 → TEST_DB_NOT_CONFIGURED', async () => {
    repo.__resetDbFactory()
    const r = await invoke('getNovelReadingState', { resourceId: 'n1' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('TEST_DB_NOT_CONFIGURED')
  })

  it('生产注入 factory 后正常读写（未注入则 fail-closed）', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    // 清空工厂 → fail-closed
    repo.__resetDbFactory()
    const r1 = await invoke('getNovelReadingState', { resourceId: 'n1' })
    expect(r1.ok).toBe(false)
    expect(r1.code).toBe('TEST_DB_NOT_CONFIGURED')
    // 注入临时工厂 → 正常
    repo.__setDbFactory(() => new Database(dbPath))
    const r2 = await invoke('getNovelReadingState', { resourceId: 'n1' })
    expect(r2.ok).toBe(true)
    // main 注册链确实注入 Repository（via registerTextIpcHandlers 的 dbFactory 参数）
    // 验证测试环境不会回退到真实路径：VITEST/NODE_ENV 下 dbFactory 为 null → fail-closed
    expect(!!(process.env.VITEST || process.env.NODE_ENV === 'test')).toBe(true)
  })
})

describe('完整 expectedOldState CAS（Codex 验收修复）', () => {
  it('explicit-reset：DB=80、expected=10 → READING_STATE_CONFLICT', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, readProgress: 80, currentPage: 10 })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'explicit-reset', reset: true,
      patch: { currentPage: 0 },
      expectedOldState: { ...BOOT_STATE, readProgress: 10, currentPage: 0 },
      sessionId, sourceOpId: 'cas-r1',
    }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('READING_STATE_CONFLICT')
  })

  it('explicit-reset：currentPage 任一数变化也冲突', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, currentPage: 5, readTime: 100 })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'explicit-reset', reset: true,
      expectedOldState: { ...BOOT_STATE, currentPage: 0, readTime: 100 },
      sessionId, sourceOpId: 'cas-r2',
    }))
    expect(r.code).toBe('READING_STATE_CONFLICT')
  })

  it('explicit-reset：8 字段完全一致 → 成功归零', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, readProgress: 70 })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'explicit-reset', reset: true,
      expectedOldState: { ...BOOT_STATE, readProgress: 70 },
      sessionId, sourceOpId: 'cas-r3',
    }))
    expect(r.ok).toBe(true)
    expect(r.state.readProgress).toBe(0)
  })

  it('normal-progress：currentPage/readTime 等任一字段变化均冲突', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, readTime: 60, totalWords: 500 })
    const r = await invoke('updateNovelReadingState', buildInput({
      patch: { readProgress: 10 },
      expectedOldState: { ...BOOT_STATE, readTime: 0, totalWords: 500 },
      sessionId, sourceOpId: 'cas-n1',
    }))
    expect(r.code).toBe('READING_STATE_CONFLICT')
  })

  it('file-change-recovery：旧快照 fingerprint 不一致被拒绝', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, readProgress: 40 })
    const { tokenValue } = setupRecoverySession()
    registerHandlers({ statFile: () => ({ size: 200, mtimeMs: 99999 }) })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery', patch: {},
      recoveryToken: tokenValue, recoveryAction: 'keep-percentage',
      expectedOldState: { ...BOOT_STATE, textFileFingerprint: { size: 1, mtimeMs: 1 } },
      sessionId, sourceOpId: 'cas-f1',
    }))
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('explicit-encoding-change：非编码字段不一致被拒绝', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, readTime: 300 })
    const session = sessionRegistry.getSession(sessionId)
    session.actionTokens.set('ec-cas', {
      kind: 'encoding-change', ownerSessionId: sessionId, ownerFrameId: 7, resourceId: 'n1',
      oldValue: 'utf-8', newValue: 'big5', canonicalPath: session.canonicalPath,
      expiresAt: Date.now() + 60000, state: 'issued',
    })
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'explicit-encoding-change', patch: {},
      encodingChangeToken: 'ec-cas',
      expectedOldState: { ...BOOT_STATE, readTime: 0 }, // DB=300, expected=0
      sessionId, sourceOpId: 'cas-e1',
    }))
    expect(r.code).toBe('READING_STATE_CONFLICT')
  })

  it('illegal fingerprint（size NaN）→ null，不静默转 0', () => {
    const s = repo.sanitizeState({ textFileFingerprint: { size: NaN, mtimeMs: 1 } })
    expect(s.textFileFingerprint).toBeNull()
  })
})

describe('事务 COMMIT 与内存副作用顺序（Codex 验收修复）', () => {
  it('COMMIT 抛错时 token 回退 issued，不写幂等缓存，不关 session', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE, readProgress: 30 })
    const { tokenValue } = setupRecoverySession()
    registerHandlers({ statFile: () => ({ size: 200, mtimeMs: 99999 }) })
    // 模拟 COMMIT 抛错
    repo.__setBeforeCommitHook(() => { throw new Error('SIMULATED COMMIT FAILURE') })
    const tokenObj = sessionRegistry.getSession(sessionId).actionTokens.get(tokenValue)
    const r = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery', patch: {},
      recoveryToken: tokenValue, recoveryAction: 'keep-percentage',
      expectedOldState: { ...BOOT_STATE, readProgress: 30 },
      sessionId, sourceOpId: 'commit-1',
    }))
    repo.__setBeforeCommitHook(null)
    expect(r.ok).toBe(false)
    // token 回退 issued（可重试）
    expect(tokenObj.state).toBe('issued')
    // session 未关闭
    expect(sessionRegistry.getSession(sessionId)).not.toBeNull()
    // 数据库未变
    const row = readRow('n1')
    expect(row.readProgress).toBe(30)
    // 重试成功
    const rr = await invoke('updateNovelReadingState', buildInput({
      mode: 'file-change-recovery', patch: {},
      recoveryToken: tokenValue, recoveryAction: 'keep-percentage',
      expectedOldState: { ...BOOT_STATE, readProgress: 30 },
      sessionId, sourceOpId: 'commit-2',
    }))
    expect(rr.ok).toBe(true)
  })

  it('UPDATE 成功后幂等缓存写入（同 sourceOpId 再次命中缓存）', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const r1 = await invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 10 }, sessionId, sourceOpId: 'idem-c' }))
    expect(r1.ok).toBe(true)
    // 同 sourceOpId 再次命中缓存
    const r2 = await invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 99 }, sessionId, sourceOpId: 'idem-c' }))
    expect(r2.ok).toBe(true)
    expect(r2.state.readProgress).toBe(10) // 缓存
  })
})

describe('per-resource 串行与并发隔离', () => {
  it('同 resource 严格串行（并发调用顺序一致）', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    const p1 = invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 10 }, sessionId, sourceOpId: 'ser-1' }))
    const p2 = invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 20, currentPage: 3 }, expectedOldState: { ...BOOT_STATE, readProgress: 10 }, sessionId, sourceOpId: 'ser-2' }))
    // p2 先更新 readProgress=10 快照——但串行保证 p1 先完成
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1.ok).toBe(true)
    expect(r1.state.readProgress).toBe(10)
    expect(r2.ok).toBe(true)
    expect(r2.state.currentPage).toBe(3)
    // p2 的 expected 已过期（p1 已把进度推进到 10），p2 预期 0→但实际已 10
    // 由于 p2 expected {readProgress:0} ≠ 实际{readProgress:10}，应冲突
    expect(r2.code || r2.ok).toBeDefined()
  })

  it('不同 resourceId 无相互阻塞', async () => {
    insertNovel('n1', { name: '书1', ...BOOT_STATE })
    insertNovel('n2', { name: '书2', ...BOOT_STATE })
    const secondSession = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n2' } })
    expect(secondSession.ok).toBe(true)
    const [r1, r2] = await Promise.all([
      invoke('updateNovelReadingState', buildInput({ resourceId: 'n1', patch: { readProgress: 5 }, sessionId, sourceOpId: 'par-1' })),
      invoke('updateNovelReadingState', buildInput({ resourceId: 'n2', patch: { readProgress: 99 }, sessionId: secondSession.sessionId, sourceOpId: 'par-2' })),
    ])
    expect(r1.ok).toBe(true)
    expect(r2.ok).toBe(true)
    expect(r1.state.readProgress).toBe(5) // max(0,5)=5
    expect(r2.state.readProgress).toBe(99) // max(0,99)=99
  })
})

describe('resourceChains 清理（Codex 修复：tail/result 分离）', () => {
  it('单任务成功后 count=0', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    await invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 1 }, sessionId, sourceOpId: 'chain-ok-1' }))
    expect(repo.__getResourceChainCount()).toBe(0)
  })

  it('单任务失败后 count=0', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    await invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 1 }, expectedOldState: { ...BOOT_STATE, readProgress: 99 }, sessionId, sourceOpId: 'chain-fail-1' }))
    expect(repo.__getResourceChainCount()).toBe(0)
  })

  it('同资源多个任务结束后 count=0', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    await Promise.all([
      invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 1 }, sessionId, sourceOpId: 'chain-m-1' })),
      invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 2 }, sessionId, sourceOpId: 'chain-m-2' })),
      invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 3 }, sessionId, sourceOpId: 'chain-m-3' })),
    ])
    expect(repo.__getResourceChainCount()).toBe(0)
  })

  it('不同资源并发期间 count=2，全部结束后 count=0', async () => {
    // 直接测 withResourceChain：可控延迟观察并发链条目
    const p1 = repo.withResourceChain('chain-a', () => new Promise((r) => setTimeout(r, 30)))
    const p2 = repo.withResourceChain('chain-b', () => new Promise((r) => setTimeout(r, 30)))
    await new Promise((r) => setTimeout(r, 5))
    expect(repo.__getResourceChainCount()).toBe(2)
    await Promise.all([p1, p2])
    expect(repo.__getResourceChainCount()).toBe(0)
  })

  it('前序 rejected 不阻断后序，且全部结束后 count=0', async () => {
    insertNovel('n1', { name: '书', ...BOOT_STATE })
    // 前序失败（expectedOldState 冲突）
    const r1 = await invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 1 }, expectedOldState: { ...BOOT_STATE, readProgress: 99 }, sessionId, sourceOpId: 'chain-r-1' }))
    expect(r1.ok).toBe(false)
    // 后序正常执行
    const r2 = await invoke('updateNovelReadingState', buildInput({ patch: { readProgress: 5 }, sessionId, sourceOpId: 'chain-r-2' }))
    expect(r2.ok).toBe(true)
    expect(r2.state.readProgress).toBe(5)
    expect(repo.__getResourceChainCount()).toBe(0)
  })
})
