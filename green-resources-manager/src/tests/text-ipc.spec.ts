/**
 * 第 20 阶段 Round 3 — 文本阅读 IPC 契约测试（§15 #9）
 *
 * 覆盖：9 通道注册；sender/owner 拒绝（UNAUTHORIZED）；输入白名单；
 * mode 白名单；reset 仅 explicit-reset；recoveryAction 校验；
 * token 混用拒绝；fail-closed；脱敏；byteOffset 忽略；无 expectedResourceVersion；
 * 缺 expectedOldState/多键/错类型 → INVALID_INPUT。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createTempDir, type TempDir } from './helpers/temp-dir'
import Database from 'better-sqlite3'
import { useTextReading } from '../composables/useTextReading'

const require = createRequire(import.meta.url)
const textHandlers = require('../../electron/ipc/text-handlers')
const repo = require('../../electron/database/reading-state-repository')
const sessionRegistry = require('../../electron/services/text-session-registry')
const chunkReader = require('../../electron/services/text-chunk-reader')
const te = require('../../electron/services/text-encoding')

let tmp: TempDir
let dbPath: string
let bookPath: string
let sessionId = ''
let ipc: ReturnType<typeof makeIpc>

const CHANNELS = [
  'createTextSession',
  'closeTextSession',
  'closeTextCursor',
  'cancelTextOperation',
  'readTextChunk',
  'buildTextIndex',
  'searchText',
  'scanTextChapters',
  'updateNovelReadingState',
  'getNovelReadingState',
]

import { makeTrustedSender } from './helpers/trusted-sender'

const testSender = makeTrustedSender({ id: 1 })

const textReaderDiagnosticEnabled = process.env.GRM_TEXT_READER_DIAGNOSTIC === '1'
let textReaderDiagnosticCaseSequence = 0
const textReaderDiagnosticApiOwners = new WeakMap<object, string>()

type TextReaderDiagnosticContext = { owner: string; startedAt: number }

function textReaderDiagnosticOwner(value: unknown): string {
  if ((typeof value === 'object' && value !== null) || typeof value === 'function') {
    return textReaderDiagnosticApiOwners.get(value as object) ?? 'untracked'
  }
  return 'absent'
}

function textReaderDiagnosticDescriptorOwner(descriptor?: PropertyDescriptor): string {
  if (!descriptor) return 'absent'
  if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) return 'accessor'
  return textReaderDiagnosticOwner(descriptor.value)
}

function textReaderDiagnosticCurrentOwner(): string {
  return textReaderDiagnosticDescriptorOwner(Object.getOwnPropertyDescriptor(window, 'electronAPI'))
}

function recordTextReaderDiagnostic(context: TextReaderDiagnosticContext, event: string, details: Record<string, unknown> = {}) {
  if (!textReaderDiagnosticEnabled) return
  console.info(`[text-reader-diagnostic] ${JSON.stringify({
    event,
    caseOwner: context.owner,
    elapsedMs: Date.now() - context.startedAt,
    ...details,
  })}`)
}

async function measureTextReaderLifecycle<T>(context: TextReaderDiagnosticContext, operation: 'open' | 'close', run: () => Promise<T>): Promise<T> {
  if (!textReaderDiagnosticEnabled) return run()
  const startedAt = Date.now()
  recordTextReaderDiagnostic(context, `reader-${operation}-start`, { currentApiOwner: textReaderDiagnosticCurrentOwner() })
  try {
    const result = await run()
    recordTextReaderDiagnostic(context, `reader-${operation}-end`, {
      durationMs: Date.now() - startedAt,
      outcome: 'fulfilled',
      currentApiOwner: textReaderDiagnosticCurrentOwner(),
    })
    return result
  } catch (error) {
    recordTextReaderDiagnostic(context, `reader-${operation}-end`, {
      durationMs: Date.now() - startedAt,
      outcome: 'rejected',
      currentApiOwner: textReaderDiagnosticCurrentOwner(),
    })
    throw error
  }
}

function makeIpc() {
  const handlers = new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
  return {
    handlers,
    handle: (channel: string, fn: (event: unknown, input: unknown) => Promise<unknown>) => {
      handlers.set(channel, fn)
    },
    async invoke(channel: string, input: unknown, frameId = 7): Promise<any> {
      const fn = handlers.get(channel)
      if (!fn) throw new Error(`no handler: ${channel}`)
      return fn({ senderFrame: { parent: null, url: 'http://localhost:5173/', frameTreeNodeId: frameId }, sender: testSender }, input)
    },
  }
}

function registerHandlers(extraDeps: Record<string, unknown> = {}) {
  textHandlers.registerTextIpcHandlers(ipc, {
    validateSender: (event: { senderFrame: { frameTreeNodeId: number } }) => event?.senderFrame?.frameTreeNodeId === 7,
    sessionRegistry,
    chunkReader,
    readingStateRepo: repo,
    sqlite: {
      getResourceById: async () => ({
        id: 'n1',
        resourceType: 'novel',
        resourcePath: bookPath,
        storageBinding: null,
        encoding: 'utf-8',
        textFileFingerprint: null,
      }),
    },
    bindingService: {
      resolveResourcePath: async () => ({ success: true, status: 'AVAILABLE', resolvedPath: bookPath }),
    },
    ...extraDeps,
  })
}

async function invoke(channel: string, input: unknown, frameId = 7) {
  return ipc.invoke(channel, input, frameId)
}

beforeEach(async () => {
  const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
  configureSenderValidation({ isDev: true, indexPath: null })
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  const db = new Database(dbPath)
  db.exec('CREATE TABLE novel (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT, version TEXT)')
  db.close()
  bookPath = path.join(tmp.path, 'book.txt')
  fs.writeFileSync(bookPath, 'content for reading')
  repo.__reset()
  repo.__setDbFactory(() => new Database(dbPath))
  sessionRegistry.__reset()
  ipc = makeIpc()
  registerHandlers()
  // 经真实 IPC handler 创建 session（绑定 owner：frameId=7, webContentsId=1）
  const created = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' } }, 7)
  expect(created.ok).toBe(true)
  sessionId = created.sessionId
})

afterEach(() => {
  repo.__resetDbFactory()
  repo.__reset()
  sessionRegistry.__reset()
  if (tmp) tmp.cleanup()
})

describe('文本通道注册', () => {
  it('全部通道已注册', () => {
    for (const c of CHANNELS) {
      expect(ipc.handlers.has(c)).toBe(true)
    }
  })
})

describe('TXT chapter and bookmark anchors', () => {
  async function openFixture(source: Buffer | string, encoding: string) {
    fs.writeFileSync(bookPath, source)
    const result = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' }, encoding })
    expect(result.ok).toBe(true)
    return result.sessionId as string
  }

  it('finds headings across a UTF-8 window and seeks with correct byte, character and line offsets', async () => {
    const prefix = 'x'.repeat(64 * 1024 - 1) + '\r\n'
    const title = '第一篇开始'
    const sid = await openFixture(prefix + title + '\r正文\nChapter IV: Return\n后记', 'utf-8')
    const result = await invoke('scanTextChapters', { sessionId: sid, operationId: 'scan' })
    expect(result.chapters.map((chapter: any) => [chapter.text, chapter.line])).toEqual([
      [title, 2], ['Chapter IV: Return', 4], ['后记', 5],
    ])
    const chapter = result.chapters[0]
    expect(sessionRegistry.resolveAnchor(sid, chapter.anchorRef.anchorId)).toMatchObject({
      byteOffset: Buffer.byteLength(prefix), charOffset: prefix.length, line: 2, column: 1,
    })
    const read = await invoke('readTextChunk', { sessionId: sid, anchorId: chapter.anchorRef.anchorId, maxChars: 12, operationId: 'read-heading' })
    expect(read.text.startsWith(title)).toBe(true)
  })

  it('handles BOM, rejects stale local bookmark offsets and restores a saved offset through a new live session', async () => {
    const fixture = Buffer.from('\uFEFF前面\r\n# Title\n正文', 'utf16le')
    const sid = await openFixture(fixture, 'utf-16le')
    const result = await invoke('scanTextChapters', { sessionId: sid, operationId: 'scan' })
    expect(result.chapters[0]).toMatchObject({ text: 'Title', charOffset: 4, line: 2 })
    const snapshot = await invoke('scanTextChapters', {
      sessionId: sid, operationId: 'save', bookmarkAnchorId: result.chapters[0].anchorRef.anchorId,
    })
    await invoke('closeTextSession', { sessionId: sid })
    const newSession = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' }, encoding: 'utf-16le' })
    const seek = await invoke('scanTextChapters', {
      sessionId: newSession.sessionId, operationId: 'seek', bookmark: snapshot.savedBookmark,
    })
    expect(seek.bookmark.anchorRef.sessionId).toBe(newSession.sessionId)
    const read = await invoke('readTextChunk', {
      sessionId: newSession.sessionId, anchorId: seek.bookmark.anchorRef.anchorId, maxChars: 7, operationId: 'read-saved',
    })
    expect(read.text).toBe('# Title')
    const stale = await invoke('scanTextChapters', {
      sessionId: newSession.sessionId, operationId: 'stale', bookmark: { ...snapshot.savedBookmark, encoding: 'utf-8' },
    })
    expect(stale.code).toBe('BOOKMARK_STALE')
  })

  it('caps heading results and refuses pathname and unaffiliated owner inputs', async () => {
    const sid = await openFixture(Array.from({ length: 2002 }, (_, index) => `Chapter ${index}\n`).join(''), 'utf-8')
    const input = { sessionId: sid, operationId: 'many' }
    expect((await invoke('scanTextChapters', { ...input, path: bookPath })).code).toBe('INVALID_INPUT')
    expect((await invoke('scanTextChapters', input, 8)).ok).toBe(false)
    const result = await invoke('scanTextChapters', input)
    expect(result.chapters).toHaveLength(2000)
    expect(result.truncated).toBe(true)
    const repeated = await invoke('scanTextChapters', { ...input, operationId: 'cached' })
    expect(repeated.chapters.map((entry: any) => entry.anchorRef)).toEqual(result.chapters.map((entry: any) => entry.anchorRef))
  })

  it('cancels in-flight scanning and reports a changed file with a recovery token', async () => {
    const sid = await openFixture('x'.repeat(8 * 64 * 1024), 'utf-8')
    const input = { sessionId: sid, operationId: 'stop' }
    const scan = invoke('scanTextChapters', input)
    await invoke('cancelTextOperation', input)
    expect((await scan).code).toBe('READ_CANCELLED')
    fs.appendFileSync(bookPath, 'changed')
    expect(await invoke('scanTextChapters', { ...input, operationId: 'changed' })).toMatchObject({
      ok: false, code: 'FILE_CHANGED', recoveryToken: expect.any(String),
    })
  })

  it('discards only the newly allocated cursor when a seek is rejected or canceled', async () => {
    const sid = await openFixture('第一章\n' + '正文'.repeat(64 * 1024), 'utf-8')
    const initial = await invoke('readTextChunk', { sessionId: sid, charOffset: 0, maxChars: 20, operationId: 'initial' })
    const session = sessionRegistry.getSession(sid)
    expect([...session.cursorRegistry.keys()]).toEqual([initial.cursorId])
    const anchorId = initial.startAnchorRef.anchorId

    const occupied = sessionRegistry.createOperation(sid, 'occupied', 'read')
    const rejected = await invoke('readTextChunk', { sessionId: sid, anchorId, operationId: 'occupied' })
    expect(rejected.code).toBe('INVALID_INPUT')
    expect([...session.cursorRegistry.keys()]).toEqual([initial.cursorId])
    sessionRegistry.completeOperation(sid, 'occupied', occupied)

    const canceled = invoke('readTextChunk', { sessionId: sid, anchorId, operationId: 'cancel-seek' })
    await invoke('cancelTextOperation', { sessionId: sid, operationId: 'cancel-seek' })
    expect((await canceled).code).toBe('READ_CANCELLED')
    expect([...session.cursorRegistry.keys()]).toEqual([initial.cursorId])
  })
})

describe('sender/owner 拒绝', () => {
  it('非授权 frame → UNAUTHORIZED（9 通道全部）', async () => {
    for (const c of CHANNELS) {
      const r = await invoke(c, {}, 99)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('UNAUTHORIZED')
    }
  })
})

describe('createTextSession', () => {
  it.each(['pdf', 'epub'])('ordinary %s page/location metadata remains writable', async (extension) => {
    const sqlite = require('../../electron/database/sqlite')
    sqlite.__setTestDbPath(dbPath)
    try {
      const novel = { id: 'nontext', resourceType: 'novel', resourcePath: `/synthetic/book.${extension}`, currentPage: 1, epubLocation: 'old', readProgress: 10 }
      expect((await sqlite.saveResourceToTable('novel', novel)).ok).toBe(true)
      expect((await sqlite.saveResourceToTable('novel', { ...novel, currentPage: 2, epubLocation: 'new', readProgress: 40 })).ok).toBe(true)
      const saved = await sqlite.getResourceById('novel', novel.id)
      expect(saved.currentPage).toBe(2)
      expect(saved.epubLocation).toBe('new')
      expect(saved.readProgress).toBe(40)
    } finally { sqlite.__resetTestDbPath() }
  })

  it.each(['utf-8', 'gb18030'])('real renderer bootstraps imported %s and persists pages across reader instances', async (encoding) => {
    const diagnosticCaseOwner = textReaderDiagnosticEnabled
      ? `text-reader-${encoding}-${++textReaderDiagnosticCaseSequence}`
      : 'diagnostic-disabled'
    const diagnosticContext = { owner: diagnosticCaseOwner, startedAt: Date.now() }
    if (textReaderDiagnosticEnabled) recordTextReaderDiagnostic(diagnosticContext, 'case-start', { encoding })
    const sqlite = require('../../electron/database/sqlite')
    const { createStorageBindingService } = require('../../electron/services/storage-binding-service')
    const { normalizeDriveLetter } = require('../../electron/services/storage-resolver')
    fs.writeFileSync(bookPath, encoding === 'utf-8'
      ? Buffer.from(Array.from({ length: 200 }, (_, i) => `First chapter. LINE${String(i).padStart(4, '0')} Reading content.\n`).join(''))
      : Buffer.concat(Array.from({ length: 1000 }, (_, i) => Buffer.concat([Buffer.from([0xd6, 0xd0, 0xb9, 0xfa]), Buffer.from(`-LINE${String(i).padStart(4, '0')}\n`)]))))
    const db = new Database(dbPath)
    db.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run(
      'renderer-default', JSON.stringify({ id: 'renderer-default', resourceType: 'novel', resourcePath: bookPath, storageBinding: null, encoding: 'auto', textFileFingerprint: null }), 't'
    )
    db.close()
    sqlite.__setTestDbPath(dbPath)
    const previousApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    const updates: Array<{ input: any; result: any }> = []
    const readerFixtureBindingService = createStorageBindingService({
      listVolumes: async () => ({ success: false, error: { code: 'FIXTURE_VOLUME_ENUMERATION_DISABLED' } }),
      getPathInfo: async () => ({ success: false, error: { code: 'FIXTURE_PATHINFO_UNAVAILABLE' } }),
      normalizeDriveLetter,
    })
    textHandlers.registerTextIpcHandlers(ipc, { bindingService: readerFixtureBindingService })
    const diagnosticChannelSequence = { value: 0 }
    const injectedApi = Object.fromEntries(CHANNELS.map(channel => [channel, async (input: unknown) => {
      if (!textReaderDiagnosticEnabled) {
        const result = await invoke(channel, input)
        if (channel === 'updateNovelReadingState') updates.push({ input, result })
        return result
      }
      const callId = ++diagnosticChannelSequence.value
      const startedAt = Date.now()
      recordTextReaderDiagnostic(diagnosticContext, 'channel-start', {
        channel,
        callId,
        wrapperOwner: diagnosticCaseOwner,
        currentApiOwner: textReaderDiagnosticCurrentOwner(),
      })
      try {
        const result = await invoke(channel, input)
        if (channel === 'updateNovelReadingState') updates.push({ input, result })
        recordTextReaderDiagnostic(diagnosticContext, 'channel-end', {
          channel,
          callId,
          durationMs: Date.now() - startedAt,
          outcome: 'fulfilled',
          wrapperOwner: diagnosticCaseOwner,
          currentApiOwner: textReaderDiagnosticCurrentOwner(),
        })
        return result
      } catch (error) {
        recordTextReaderDiagnostic(diagnosticContext, 'channel-end', {
          channel,
          callId,
          durationMs: Date.now() - startedAt,
          outcome: 'rejected',
          wrapperOwner: diagnosticCaseOwner,
          currentApiOwner: textReaderDiagnosticCurrentOwner(),
        })
        throw error
      }
    }]))
    if (textReaderDiagnosticEnabled) {
      textReaderDiagnosticApiOwners.set(injectedApi, diagnosticCaseOwner)
      recordTextReaderDiagnostic(diagnosticContext, 'api-inject-before', {
        ownerBefore: textReaderDiagnosticCurrentOwner(),
        installingOwner: diagnosticCaseOwner,
      })
    }
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: injectedApi })
    if (textReaderDiagnosticEnabled) {
      recordTextReaderDiagnostic(diagnosticContext, 'api-inject-after', { currentApiOwner: textReaderDiagnosticCurrentOwner() })
    }
    let reading = useTextReading({ resourceRef: { resourceType: 'novel', resourceId: 'renderer-default' }, maxChars: 100 })
    try {
      expect((await measureTextReaderLifecycle(diagnosticContext, 'open', () => reading.open())).ok).toBe(true)
      expect(reading.error.value, JSON.stringify(updates)).toBeNull()
      expect(reading.pageText.value).toContain(encoding === 'utf-8' ? 'First chapter' : '中国')
      expect((await reading.flushProgress()).ok).toBe(true)
      expect(updates[0].input.mode).toBe('bootstrap')
      expect(updates.every(item => item.result.ok), JSON.stringify(updates)).toBe(true)
      const first = await invoke('getNovelReadingState', { resourceId: 'renderer-default' })
      expect(first.state.encoding).toBe(encoding)
      expect(first.state.textFileFingerprint).not.toBeNull()
      const bookmarkInput = { resourceId: 'renderer-default', sessionId: reading.sessionId.value!, mode: 'normal-progress', patch: {}, expectedOldState: first.state, sourceOpId: 'bookmark-security' }
      // Duplicate rows can point to the same file and have identical state.
      // Window ownership/fingerprint alone must not permit cross-resource writes.
      const copied = new Database(dbPath)
      copied.prepare('INSERT INTO novel (id,jsonData,timestamp) SELECT ?,jsonData,timestamp FROM novel WHERE id=?').run('other-book', 'renderer-default')
      copied.close()
      const ownAnchor = updates.find(item => item.input.resumeAnchorId !== undefined)!.input.resumeAnchorId
      for (const change of [
        { mode: 'normal-progress', resumeAnchorId: ownAnchor },
        { mode: 'normal-progress' },
        { mode: 'explicit-reset', reset: true },
        { mode: 'file-change-recovery', recoveryToken: 'foreign', recoveryAction: 'reset' },
        { mode: 'explicit-encoding-change', encodingChangeToken: 'foreign' },
      ]) {
        expect((await invoke('updateNovelReadingState', { ...bookmarkInput, ...change, resourceId: 'other-book' })).code).toBe('SESSION_OWNER_MISMATCH')
      }
      expect((await invoke('getNovelReadingState', { resourceId: 'other-book' })).state).toEqual(first.state)

      expect((await invoke('updateNovelReadingState', { ...bookmarkInput, resumeAnchorId: 999999999 })).code).toBe('INVALID_INPUT')
      expect((await invoke('updateNovelReadingState', { ...bookmarkInput, resumeCharOffset: 50 })).code).toBe('INVALID_INPUT')
      const foreign = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'renderer-default' } })
      // No index yet: use the real foreign cursor explicitly for this ownership check.
      const foreignCursor = sessionRegistry.createCursor(foreign.sessionId, { encoding })
      const foreignChunk = await invoke('readTextChunk', { sessionId: foreign.sessionId, cursorId: foreignCursor.cursorId, maxChars: 100, operationId: 'foreign-cursor-read' })
      expect(foreignChunk.ok).toBe(true)
      expect((await invoke('updateNovelReadingState', { ...bookmarkInput, resumeAnchorId: foreignChunk.startAnchorRef.anchorId })).code).toBe('INVALID_INPUT')
      await invoke('closeTextSession', { sessionId: foreign.sessionId })

      await reading.nextPage()
      expect((await reading.flushProgress()).ok).toBe(true)
      const second = await invoke('getNovelReadingState', { resourceId: 'renderer-default' })
      expect(second.state.readProgress).toBeGreaterThan(first.state.readProgress)
      const savedPageText = reading.pageText.value
      expect(second.resumeCharOffset).toBe(100)
      await measureTextReaderLifecycle(diagnosticContext, 'close', () => reading.close())
      // Actual card-open behavior saves visitedSessions from a stale Novel,
      // first individually and then as a whole page. Neither owns TXT state.
      const staleNovel = {
        id: 'renderer-default', resourceType: 'novel', resourcePath: bookPath,
        encoding: 'auto', textFileFingerprint: null, readProgress: 0, currentPage: 0,
        visitedSessions: ['synthetic-reopen'],
      }
      expect((await sqlite.saveResourceToTable('novel', staleNovel)).ok).toBe(true)
      expect((await sqlite.saveResourceToTable('novel', { id: staleNovel.id, jsonData: JSON.stringify(staleNovel) })).ok).toBe(true)
      expect((await sqlite.savePageResources('novels', [staleNovel])).ok).toBe(true)
      const afterMetadata = await invoke('getNovelReadingState', { resourceId: 'renderer-default' })
      expect(afterMetadata.state).toEqual(second.state)
      expect((await sqlite.getResourceById('novel', 'renderer-default')).visitedSessions).toEqual(['synthetic-reopen'])
      reading = useTextReading({ resourceRef: { resourceType: 'novel', resourceId: 'renderer-default' }, maxChars: 100 })
      expect((await measureTextReaderLifecycle(diagnosticContext, 'open', () => reading.open())).ok).toBe(true)
      expect(reading.error.value).toBeNull()
      expect(reading.pageText.value).toBe(savedPageText)
      // Reopening repeatedly must not advance the current page.
      for (let attempt = 0; attempt < 2; attempt++) {
        await measureTextReaderLifecycle(diagnosticContext, 'close', () => reading.close())
        reading = useTextReading({ resourceRef: { resourceType: 'novel', resourceId: 'renderer-default' }, maxChars: 100 })
        expect((await measureTextReaderLifecycle(diagnosticContext, 'open', () => reading.open())).ok).toBe(true)
        expect(reading.pageText.value).toBe(savedPageText)
      }
      await reading.nextPage()
      expect((await reading.flushProgress()).ok).toBe(true)
      const reopened = await invoke('getNovelReadingState', { resourceId: 'renderer-default' })
      expect(reopened.state.readProgress).toBeGreaterThan(second.state.readProgress)
      // Backward navigation updates the bookmark without lowering high-water progress.
      await reading.previousPage()
      expect(reading.pageText.value).toBe(savedPageText)
      await measureTextReaderLifecycle(diagnosticContext, 'close', () => reading.close())
      reading = useTextReading({ resourceRef: { resourceType: 'novel', resourceId: 'renderer-default' }, maxChars: 100 })
      expect((await measureTextReaderLifecycle(diagnosticContext, 'open', () => reading.open())).ok).toBe(true)
      expect(reading.pageText.value).toBe(savedPageText)
      await reading.jumpToPercent(50)
      const middlePageText = reading.pageText.value
      await measureTextReaderLifecycle(diagnosticContext, 'close', () => reading.close())
      reading = useTextReading({ resourceRef: { resourceType: 'novel', resourceId: 'renderer-default' }, maxChars: 100 })
      expect((await measureTextReaderLifecycle(diagnosticContext, 'open', () => reading.open())).ok).toBe(true)
      expect(reading.pageText.value).toBe(middlePageText)
      // The authoritative explicit-reset path must still lower progress.
      await reading.restartFromBeginning()
      expect((await reading.flushProgress()).ok).toBe(true)
      const reset = await invoke('getNovelReadingState', { resourceId: 'renderer-default' })
      expect(reset.state.readProgress).toBeLessThan(reopened.state.readProgress)
    } finally {
      await measureTextReaderLifecycle(diagnosticContext, 'close', () => reading.close())
      if (textReaderDiagnosticEnabled) {
        recordTextReaderDiagnostic(diagnosticContext, 'api-restore-before', {
          ownerBefore: textReaderDiagnosticCurrentOwner(),
          restoreTarget: textReaderDiagnosticDescriptorOwner(previousApi),
        })
      }
      if (previousApi) Object.defineProperty(window, 'electronAPI', previousApi)
      else delete window.electronAPI
      sqlite.__resetTestDbPath()
    }
  })

  it('production composition opens, indexes, reads and closes a temporary TXT without injected services', async () => {
    const sqlite = require('../../electron/database/sqlite')
    const db = new Database(dbPath)
    db.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run(
      'native-default', JSON.stringify({ id: 'native-default', resourceType: 'novel', resourcePath: bookPath, storageBinding: null, encoding: 'auto' }), 't'
    )
    db.close()
    sqlite.__setTestDbPath(dbPath)
    try {
      // Deliberately use all production defaults, including sender validation,
      // SQLite lookup and platform path resolution. Only the database is temp.
      textHandlers.registerTextIpcHandlers(ipc)
      const opened = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'native-default' } })
      expect(opened.ok, JSON.stringify(opened)).toBe(true)
      const indexed = await invoke('buildTextIndex', { sessionId: opened.sessionId, operationId: 'native-default-index' })
      expect(indexed.ok, JSON.stringify(indexed)).toBe(true)
      const read = await invoke('readTextChunk', { sessionId: opened.sessionId, charOffset: 0, maxChars: 100, operationId: 'native-default-read' })
      expect(read.ok, JSON.stringify(read)).toBe(true)
      expect(read.text).toBe('content for reading')
      expect((await invoke('closeTextSession', { sessionId: opened.sessionId })).ok).toBe(true)
    } finally {
      sqlite.__resetTestDbPath()
    }
  })

  it('成功创建返回 sessionId/fileInfo，不泄漏路径', async () => {
    const r = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' } })
    expect(r.ok).toBe(true)
    expect(typeof r.sessionId).toBe('string')
    expect(r.fileInfo.size).toBeGreaterThan(0)
    expect(JSON.stringify(r)).not.toContain(tmp.path)
    expect(JSON.stringify(r)).not.toContain('book.txt')
  })

  it('expectedStorageBinding CAS 不符 → STORAGE_STATE_CHANGED', async () => {
    const r = await invoke('createTextSession', {
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      expectedStorageBinding: { stableId: 'wrong', version: 1 },
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('STORAGE_STATE_CHANGED')
  })

  it('缺失 resourceRef → INVALID_INPUT', async () => {
    const r = await invoke('createTextSession', {})
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })
})

describe('readTextChunk 契约', () => {
  it('byteOffset 传入被忽略（不用于 seek）', async () => {
    // 先创建 cursor 读一页
    const cur = sessionRegistry.createCursor(sessionId, { encoding: 'utf-8' })
    const input = {
      sessionId,
      cursorId: cur.cursorId,
      maxChars: 5,
      byteOffset: 9999, // 客户端 byteOffset 必须忽略
      operationId: 'op1',
    }
    const r = await invoke('readTextChunk', input)
    expect(r.ok).toBe(true)
    expect(r.text).toBe('conte')
  })

  it('无 expectedResourceVersion 参数（多余键拒绝）', async () => {
    const r = await invoke('readTextChunk', {
      sessionId,
      cursorId: 'x',
      operationId: 'op2',
      expectedResourceVersion: 123, // 非白名单键 → INVALID_INPUT
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('IPC 创建 operation 并在 finally 清理（成功后无残留）', async () => {
    const cur = sessionRegistry.createCursor(sessionId, { encoding: 'utf-8' })
    const r = await invoke('readTextChunk', { sessionId, cursorId: cur.cursorId, maxChars: 3, operationId: 'op3' })
    expect(r.ok).toBe(true)
    const session = sessionRegistry.getSession(sessionId)
    expect(session.foregroundOperations.size).toBe(0) // finally 已清理
  })
})

describe('updateNovelReadingState 校验', () => {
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

  function seed() {
    const db = new Database(dbPath)
    db.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run(
      'n1', JSON.stringify({ name: '书', ...EMPTY, encoding: 'utf-8', textFileFingerprint: sessionRegistry.getSession(sessionId).fingerprint }), 't'
    )
    db.close()
  }

  it('mode 白名单拒绝', async () => {
    seed()
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'weird', patch: {}, expectedOldState: EMPTY, sourceOpId: 's1',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('reset 仅 explicit-reset', async () => {
    seed()
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: { readProgress: 1 }, reset: true, expectedOldState: EMPTY, sourceOpId: 's2',
    })
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('recoveryAction 仅 file-change-recovery 必填且枚举白名单', async () => {
    seed()
    const r1 = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: { readProgress: 1 }, recoveryAction: 'reset', expectedOldState: EMPTY, sourceOpId: 's3',
    })
    expect(r1.code).toBe('INVALID_INPUT')
    const r2 = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'file-change-recovery', patch: {}, recoveryToken: 'rt', recoveryAction: 'bogus', expectedOldState: EMPTY, sourceOpId: 's4',
    })
    expect(r2.code).toBe('INVALID_INPUT')
  })

  it('token 混用或同时提交 → INVALID_INPUT', async () => {
    seed()
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: { readProgress: 1 },
      recoveryToken: 'rt', encodingChangeToken: 'ec', expectedOldState: EMPTY, sourceOpId: 's5',
    })
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('缺 expectedOldState / 多键 / 错类型 → INVALID_INPUT', async () => {
    seed()
    const r1 = await invoke('updateNovelReadingState', { resourceId: 'n1', sessionId, mode: 'normal-progress', patch: {}, sourceOpId: 's6' })
    expect(r1.code).toBe('INVALID_INPUT')
    const r2 = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: {}, expectedOldState: { ...EMPTY, extra: 1 }, sourceOpId: 's7',
    })
    expect(r2.code).toBe('INVALID_INPUT')
    const r3 = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: {}, expectedOldState: { ...EMPTY, readProgress: 'x' }, sourceOpId: 's8',
    })
    expect(r3.code).toBe('INVALID_INPUT')
  })

  it('file-change-recovery patch 含 readProgress → INVALID_INPUT', async () => {
    seed()
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'file-change-recovery', patch: { readProgress: 5 },
      recoveryToken: 'rt', recoveryAction: 'reset', expectedOldState: EMPTY, sourceOpId: 's9',
    })
    expect(r.code).toBe('INVALID_INPUT')
  })
})

describe('Session owner 隔离（Codex 验收修复）', () => {
  it('窗口 B 使用窗口 A 的 sessionId 在所有入口被拒绝', async () => {
    // 重新注册 handler：允许 frameId 7 和 99 均通过 validateSender（测试 owner 隔离而非 sender 隔离）
    registerHandlers({ validateSender: (event: { senderFrame: { frameTreeNodeId: number } }) => event?.senderFrame?.frameTreeNodeId === 7 || event?.senderFrame?.frameTreeNodeId === 99 })
    // 窗口 A（frameId=7）创建 session（session.ownerFrameId 绑定为 7）
    const sessA = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' } }, 7)
    expect(sessA.ok).toBe(true)
    const ownerSessionId = sessA.sessionId
    // 在 ownerSessionId 下创建 cursor
    const cursor = sessionRegistry.createCursor(ownerSessionId, { encoding: 'utf-8' })
    // 窗口 B（frameId=99）尝试使用 ownerSessionId → 全部 SESSION_OWNER_MISMATCH
    const ownerChannels = ['closeTextSession', 'closeTextCursor', 'cancelTextOperation', 'readTextChunk', 'buildTextIndex', 'searchText', 'updateNovelReadingState']
    for (const c of ownerChannels) {
      const input: Record<string, unknown> = c === 'readTextChunk' ? { sessionId: ownerSessionId, cursorId: cursor.cursorId, maxChars: 3, operationId: 'ob' }
        : c === 'buildTextIndex' || c === 'searchText' ? { sessionId: ownerSessionId, operationId: 'ob', query: c === 'searchText' ? 'x' : undefined }
        : c === 'closeTextCursor' ? { sessionId: ownerSessionId, cursorId: cursor.cursorId }
        : c === 'updateNovelReadingState' ? { resourceId: 'n1', sessionId: ownerSessionId, mode: 'normal-progress', patch: {}, expectedOldState: { readProgress: 0, currentPage: 0, currentChapter: 0, readTime: 0, totalWords: 0, totalChars: 0, encoding: 'auto', textFileFingerprint: null }, sourceOpId: 'ob' }
        : { sessionId: ownerSessionId }
      // Filter out undefined values
      const clean = Object.fromEntries(Object.entries(input).filter(([,v]) => v !== undefined))
      const r = await invoke(c, clean, 99)
      expect(r.code, `${c} should reject wrong owner`).toBe('SESSION_OWNER_MISMATCH')
    }
  })

  it('窗口 A 正常成功（owner 匹配）', async () => {
    registerHandlers({ validateSender: (event: { senderFrame: { frameTreeNodeId: number } }) => event?.senderFrame?.frameTreeNodeId === 7 || event?.senderFrame?.frameTreeNodeId === 99 })
    const sessA = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' } }, 7)
    const cursor = sessionRegistry.createCursor(sessA.sessionId, { encoding: 'utf-8' })
    const r = await invoke('readTextChunk', { sessionId: sessA.sessionId, cursorId: cursor.cursorId, maxChars: 3, operationId: 'oa' }, 7)
    expect(r.ok).toBe(true)
  })

  it('owner undefined → getNovelReadingState 仍可用（不依赖 session）', async () => {
    const db = new Database(dbPath)
    db.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run('ny', JSON.stringify({ name: '书', textFileFingerprint: null, encoding: 'auto', readProgress: 5 }), 't')
    db.close()
    // frameId=99 不通过 validateSender → 但 getNovelReadingState 只有 validateSender 检查
    // 用 frameId=7 测试 owner 隔离不适用（getNovelReadingState 不依赖 session）
    registerHandlers({ validateSender: (event: { senderFrame: { frameTreeNodeId: number } }) => event?.senderFrame?.frameTreeNodeId === 7 })
    const r = await invoke('getNovelReadingState', { resourceId: 'ny' }, 7)
    expect(r.ok).toBe(true)
    expect(r.state.readProgress).toBe(5)
  })
})

describe('脱敏', () => {
  it('未知异常统一脱敏（无路径/栈/原生消息）', async () => {
    // 注入抛错的服务
    registerHandlers({
      bindingService: {
        resolveResourcePath: async () => { throw new Error('SECRET_PATH:' + tmp.path) },
      },
    })
    const r = await invoke('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' } })
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).not.toContain(tmp.path)
    expect(JSON.stringify(r)).not.toContain('SECRET_PATH')
    expect(JSON.stringify(r)).not.toContain('Error')
  })

  it('fail-closed：数据库未注入 → TEST_DB_NOT_CONFIGURED', async () => {
    repo.__resetDbFactory()
    const r = await invoke('getNovelReadingState', { resourceId: 'n1' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('TEST_DB_NOT_CONFIGURED')
  })
})
describe('嵌套输入 fail-closed（Codex 修复：危险节点整体拒绝）', () => {
  const EMPTY8 = {
    readProgress: 0, currentPage: 0, currentChapter: 0, readTime: 0,
    totalWords: 0, totalChars: 0, encoding: 'auto', textFileFingerprint: null,
  }

  function seed() {
    const db = new Database(dbPath)
    db.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run(
      'n1', JSON.stringify({ name: '书', ...EMPTY8, encoding: 'utf-8', textFileFingerprint: sessionRegistry.getSession(sessionId).fingerprint }), 't'
    )
    db.close()
  }

  function expectedOk() {
    return { ...EMPTY8, encoding: 'utf-8', textFileFingerprint: sessionRegistry.getSession(sessionId).fingerprint }
  }

  it('patch 含 readProgress + accessor → INVALID_INPUT，Repository 0 调用', async () => {
    seed()
    const patch = { readProgress: 10 }
    let calls = 0
    Object.defineProperty(patch, 'evil', { enumerable: true, get() { calls += 1; return 1 } })
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch,
      expectedOldState: expectedOk(),
      sourceOpId: 'nest-1',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
    expect(calls).toBe(0) // getter 调用 0 次
  })

  it('patch 含 readProgress + constructor 自有键 → INVALID_INPUT', async () => {
    seed()
    const patch: Record<string, unknown> = { readProgress: 10 }
    Object.defineProperty(patch, 'constructor', { value: { hacked: true }, enumerable: true })
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch,
      expectedOldState: expectedOk(),
      sourceOpId: 'nest-2',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('expectedOldState 内 fingerprint accessor → INVALID_INPUT', async () => {
    seed()
    const fp: Record<string, unknown> = { size: 1 }
    Object.defineProperty(fp, 'mtimeMs', { enumerable: true, get() { return 2 } })
    const expected = { ...EMPTY8, encoding: 'utf-8', textFileFingerprint: fp }
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: {},
      expectedOldState: expected, sourceOpId: 'nest-3',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('resourceRef getter → INVALID_INPUT', async () => {
    const ref: Record<string, unknown> = { resourceType: 'novel' }
    Object.defineProperty(ref, 'resourceId', { enumerable: true, get() { return 'n1' } })
    const r = await invoke('createTextSession', { resourceRef: ref })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('expectedStorageBinding 危险嵌套键 → INVALID_INPUT', async () => {
    const binding: Record<string, unknown> = { stableId: 'g1' }
    Object.defineProperty(binding, '__proto__', { value: { polluted: true }, enumerable: true })
    const r = await invoke('createTextSession', {
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      expectedStorageBinding: binding,
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('Symbol key / 非普通原型 / 超深对象分别拒绝', async () => {
    seed()
    const withSymbol: Record<string, unknown> = { readProgress: 10 }
    ;(withSymbol as Record<symbol, unknown>)[Symbol('x')] = 1
    const r1 = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: withSymbol,
      expectedOldState: expectedOk(),
      sourceOpId: 'nest-s1',
    })
    expect(r1.code).toBe('INVALID_INPUT')

    class Custom {}
    const weird: Record<string, unknown> = { readProgress: 10, inner: new Custom() }
    const r2 = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: weird,
      expectedOldState: expectedOk(),
      sourceOpId: 'nest-s2',
    })
    expect(r2.code).toBe('INVALID_INPUT')

    // 超深对象（>6 层）
    let deep: Record<string, unknown> = { readProgress: 10 }
    for (let i = 0; i < 10; i++) deep = { inner: deep }
    const r3 = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: deep,
      expectedOldState: expectedOk(),
      sourceOpId: 'nest-s3',
    })
    expect(r3.code).toBe('INVALID_INPUT')
  })

  it('合法普通对象仍正常通过', async () => {
    seed()
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress',
      patch: { readProgress: 5 },
      expectedOldState: expectedOk(),
      sourceOpId: 'nest-ok',
    })
    expect(r.ok).toBe(true)
  })
})

describe('Session owner 完整 fail-closed（Codex 修复）', () => {
  it('Electron 29 frameTreeNodeId (without invented frame.id) opens, reads and closes with the same owner', async () => {
    // Production sender validation, registry, file reader, and IPC handler.
    registerHandlers({ validateSender: undefined })
    const event = {
      senderFrame: { parent: null, url: 'http://localhost:5173/', frameTreeNodeId: 71, routingId: 2, processId: 4 },
      sender: testSender,
    }
    expect('id' in event.senderFrame).toBe(false)
    const call = (name: string, input: unknown, source: unknown = event) =>
      ipc.handlers.get(name)!(source, input) as Promise<any>
    const opened = await call('createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' } })
    expect(opened.ok).toBe(true)
    const stored = sessionRegistry.getSession(opened.sessionId)
    expect(stored.ownerFrameId).toBe(71)
    expect(stored.ownerWebContentsId).toBe(testSender.id)
    const cursor = sessionRegistry.createCursor(opened.sessionId, { encoding: 'utf-8' })
    const input = { sessionId: opened.sessionId, cursorId: cursor.cursorId, maxChars: 7, operationId: 'native-frame' }
    const otherFrame = { ...event, senderFrame: { ...event.senderFrame, frameTreeNodeId: 72 } }
    expect((await call('readTextChunk', input, otherFrame)).code).toBe('SESSION_OWNER_MISMATCH')
    const otherWindow = { ...event, sender: makeTrustedSender({ id: 2 }) }
    expect((await call('readTextChunk', input, otherWindow)).code).toBe('SESSION_OWNER_MISMATCH')
    expect((await call('readTextChunk', input)).ok).toBe(true)
    expect((await call('closeTextSession', { sessionId: opened.sessionId })).ok).toBe(true)
  })

  it.each([undefined, NaN, Infinity, -1, '7'])('invalid frameTreeNodeId %s cannot fall back to invented id', async (frameTreeNodeId) => {
    registerHandlers({ validateSender: () => true })
    const result = await ipc.handlers.get('createTextSession')!(
      { senderFrame: { parent: null, url: 'http://localhost:5173/', id: 7, frameTreeNodeId }, sender: testSender },
      { resourceRef: { resourceType: 'novel', resourceId: 'n1' } }
    ) as { code: string }
    expect(result.code).toBe('SESSION_OWNER_MISMATCH')
  })

  it('创建事件缺 frame ID → 不创建 session（门禁放行后 handler owner 拒绝）', async () => {
    registerHandlers({ validateSender: () => true })
    const rawFn = ipc.handlers.get("createTextSession")! as (e: unknown, i: unknown) => Promise<any>
    const result = await rawFn(
      { senderFrame: { parent: null, url: 'http://localhost:5173/' }, sender: testSender },
      { resourceRef: { resourceType: 'novel', resourceId: 'n1' } }
    )
    expect(result.ok).toBe(false)
    expect(result.code).toBe('SESSION_OWNER_MISMATCH')
  })

  it('创建事件缺 sender（未登记）→ 统一门禁 UNAUTHORIZED（Round 5B-Fix 3）', async () => {
    registerHandlers({ validateSender: () => true })
    const rawFn = ipc.handlers.get("createTextSession")! as (e: unknown, i: unknown) => Promise<any>
    const result = await rawFn(
      { senderFrame: { parent: null, url: 'http://localhost:5173/', frameTreeNodeId: 7 }, sender: undefined },
      { resourceRef: { resourceType: 'novel', resourceId: 'n1' } }
    )
    expect(result.ok).toBe(false)
    expect(result.code).toBe('UNAUTHORIZED')
  })

  it('已有 session 缺任一保存 owner → 所有 session 入口拒绝', async () => {
    const cur = sessionRegistry.createCursor(sessionId, { encoding: 'utf-8' })
    const s = sessionRegistry.getSession(sessionId)
    delete (s as Record<string, unknown>).ownerWebContentsId
    const r = await invoke('readTextChunk', { sessionId, cursorId: cur.cursorId, maxChars: 3, operationId: 'ow' }, 7)
    expect(r.code).toBe('SESSION_OWNER_MISMATCH')
  })

  it('调用事件缺 sender（未登记）→ 统一门禁 UNAUTHORIZED（Round 5B-Fix 3）', async () => {
    registerHandlers({ validateSender: () => true })
    const cur = sessionRegistry.createCursor(sessionId, { encoding: 'utf-8' })
    const rawFn = ipc.handlers.get("readTextChunk")! as (e: unknown, i: unknown) => Promise<any>
    const result = await rawFn(
      { senderFrame: { parent: null, url: 'http://localhost:5173/', frameTreeNodeId: 7 }, sender: undefined },
      { sessionId, cursorId: cur.cursorId, maxChars: 3, operationId: 'ow2' }
    )
    expect(result.ok).toBe(false)
    expect(result.code).toBe('UNAUTHORIZED')
  })

  it('两个 owner 完整一致时正常成功', async () => {
    const cur = sessionRegistry.createCursor(sessionId, { encoding: 'utf-8' })
    const r = await invoke('readTextChunk', { sessionId, cursorId: cur.cursorId, maxChars: 3, operationId: 'ow3' }, 7)
    expect(r.ok).toBe(true)
  })
})
describe('数组与嵌套 undefined 拒绝（Codex 复现：数组索引 getter）', () => {
  const EMPTY8 = {
    readProgress: 0, currentPage: 0, currentChapter: 0, readTime: 0,
    totalWords: 0, totalChars: 0, encoding: 'auto', textFileFingerprint: null,
  }

  function seed() {
    const db = new Database(dbPath)
    db.prepare('INSERT INTO novel (id, jsonData, timestamp) VALUES (?, ?, ?)').run(
      'n1', JSON.stringify({ name: '书', ...EMPTY8, encoding: 'utf-8', textFileFingerprint: sessionRegistry.getSession(sessionId).fingerprint }), 't'
    )
    db.close()
  }

  function expectedOk() {
    return { ...EMPTY8, encoding: 'utf-8', textFileFingerprint: sessionRegistry.getSession(sessionId).fingerprint }
  }

  it('A. expectedStorageBinding 为带索引 getter 的数组 → INVALID_INPUT，getter 0 调用，binding 0 调用', async () => {
    let getterCalls = 0
    let bindingCalls = 0
    const arr: unknown[] = []
    Object.defineProperty(arr, '0', { enumerable: true, get() { getterCalls += 1; return 'g1' } })
    registerHandlers({
      bindingService: {
        resolveResourcePath: async () => { bindingCalls += 1; return { success: true, status: 'AVAILABLE', resolvedPath: bookPath } },
      },
    })
    const r = await invoke('createTextSession', {
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      expectedStorageBinding: arr,
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
    expect(getterCalls).toBe(0)
    expect(bindingCalls).toBe(0) // 业务副作用未触发
  })

  it('B. 普通数组 expectedStorageBinding → INVALID_INPUT', async () => {
    const r = await invoke('createTextSession', {
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      expectedStorageBinding: [{ stableId: 'g1', version: 1 }],
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('C. patch 含嵌套数组 → INVALID_INPUT，Repository 0 调用', async () => {
    seed()
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress',
      patch: { readProgress: 10, list: [1, 2, 3] },
      expectedOldState: expectedOk(),
      sourceOpId: 'arr-patch',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('D. expectedOldState 的 fingerprint 内含 undefined 自有字段 → INVALID_INPUT', async () => {
    seed()
    const fp: Record<string, unknown> = { size: 1 }
    Object.defineProperty(fp, 'mtimeMs', { value: undefined, enumerable: true })
    const expected = { ...EMPTY8, encoding: 'utf-8', textFileFingerprint: fp }
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress', patch: {},
      expectedOldState: expected, sourceOpId: 'arr-undef-d',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('E. expectedStorageBinding 含嵌套 undefined → INVALID_INPUT', async () => {
    const binding: Record<string, unknown> = { stableId: 'g1' }
    Object.defineProperty(binding, 'version', { value: undefined, enumerable: true })
    const r = await invoke('createTextSession', {
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      expectedStorageBinding: binding,
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('F. 既有合法对象继续通过', async () => {
    seed()
    const r = await invoke('updateNovelReadingState', {
      resourceId: 'n1', sessionId, mode: 'normal-progress',
      patch: { readProgress: 5 },
      expectedOldState: expectedOk(),
      sourceOpId: 'arr-ok',
    })
    expect(r.ok).toBe(true)
  })
})
