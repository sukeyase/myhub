import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { createRequire } from 'node:module'
import { serialize, deserialize } from 'node:v8'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir } from './helpers/temp-dir'
import { makeTrustedSender } from './helpers/trusted-sender'
import { Novel } from '../configs/resources/novel'
import { useTextReading } from '../composables/useTextReading'
import { createPendingWriteExitOwner } from '../composables/createPendingWriteExitOwner'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')
const registry = require('../../electron/services/text-session-registry')
const repo = require('../../electron/database/reading-state-repository')
const handlers = require('../../electron/ipc/text-handlers')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const clone = <T>(input: T): T => deserialize(serialize(input))

// Real V8 clone boundary, production text handlers, TXT engine and temporary SQLite.
// Only transport and a controlled acknowledgement delay replace Electron process IPC.
describe('reader close and page persistence native composition', () => {
  it('flushes an accepted write before session release, reopens exact text, then saves the reactive page and prepares exit', async () => {
    const tmp = createTempDir()
    const dbPath = join(tmp.path, 'reader.db')
    const bookPath = tmp.writeFile('book.txt', Array.from({ length: 200 }, (_, i) => `Chapter ${i}: synthetic reading text.\n`).join(''))
    sqlite.__setTestDbPath(dbPath)
    repo.__setDbFactory(() => new Database(dbPath))
    registry.__reset()
    configureSenderValidation({ isDev: true, indexPath: null })
    const previousApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    const registered = new Map<string, Function>()
    handlers.registerTextIpcHandlers({ handle: (name: string, fn: Function) => registered.set(name, fn) })
    const sender = makeTrustedSender({ id: 1 })
    const event = { senderFrame: { parent: null, url: 'http://localhost:5173/', frameTreeNodeId: 7 }, sender }
    let hold = false
    let release!: () => void
    let accepted!: () => void
    const acceptedWrite = new Promise<void>(resolve => { accepted = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const closedSessions: string[] = []
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: Object.fromEntries([...registered].map(([name, fn]) => [name, async (input: unknown) => {
      const result = await fn(event, clone(input))
      if (name === 'updateNovelReadingState' && hold) { hold = false; accepted(); await gate }
      if (name === 'closeTextSession') closedSessions.push((input as any).sessionId)
      return clone(result)
    }])) })
    let reading = useTextReading({ resourceRef: { resourceType: 'novel', resourceId: 'synthetic-reader' }, maxChars: 100 })
    try {
      expect((await sqlite.saveResourceToTable('novel', {
        id: 'synthetic-reader', resourceType: 'novel', resourcePath: bookPath,
        storageBinding: null, encoding: 'auto', textFileFingerprint: null,
      })).ok).toBe(true)
      expect((await reading.open()).ok).toBe(true)
      expect((await reading.flushProgress()).ok).toBe(true)
      hold = true
      await reading.nextPage()
      expect(reading.pageIndex.value).toBe(2)
      const expectedText = reading.pageText.value
      const session = reading.sessionId.value!
      const prepared = reading.prepareExit('close-one')
      await acceptedWrite
      let settled = false
      void prepared.then(() => { settled = true })
      await Promise.resolve()
      expect(settled).toBe(false)
      expect(closedSessions).not.toContain(session)
      release()
      expect(await prepared).toEqual({ ok: true })
      expect(await reading.commitExit('close-one')).toEqual({ ok: true })
      expect(closedSessions).toContain(session)
      reading = useTextReading({ resourceRef: { resourceType: 'novel', resourceId: 'synthetic-reader' }, maxChars: 100 })
      expect((await reading.open()).ok).toBe(true)
      expect(reading.pageText.value).toBe(expectedText)
      expect(reading.pageIndex.value).toBe(2)
      await reading.nextPage()
      expect(reading.pageIndex.value).toBe(3)
      await reading.previousPage()
      expect(reading.pageIndex.value).toBe(2)
      expect(reading.pageText.value).toBe(expectedText)
      expect(await reading.prepareExit('close-two')).toEqual({ ok: true })
      expect(await reading.commitExit('close-two')).toEqual({ ok: true })

      const persisted = await sqlite.getResourceById('novel', 'synthetic-reader')
      expect(persisted.textFileFingerprint).not.toBeNull()
      expect(persisted.currentPage).toBe(2)
      const model = reactive(Novel.fromJSON(persisted))
      model.visitedSessions.value = ['synthetic-reopened']
      const persistPage = async () => {
        const result = await sqlite.savePageResources('novels', clone([model.getSaveData()]))
        if (!result.ok) throw new Error(result.code)
      }
      const page = createPendingWriteExitOwner(persistPage)
      await page.track(persistPage())
      expect(await page.owner.prepareExit('application-exit')).toEqual({ ok: true })
      const after = await sqlite.getResourceById('novel', 'synthetic-reader')
      expect(after.textFileFingerprint).toEqual(persisted.textFileFingerprint)
      expect(after.textResumeAnchor).toEqual(persisted.textResumeAnchor)
      expect(after.visitedSessions).toEqual(['synthetic-reopened'])
    } finally {
      release()
      await reading.close()
      if (previousApi) Object.defineProperty(window, 'electronAPI', previousApi)
      else delete window.electronAPI
      registry.__reset()
      repo.__resetDbFactory()
      repo.__reset()
      sqlite.__resetTestDbPath()
      tmp.cleanup()
    }
  })

  it('reads the first bounded TXT chunk through the production handler without building an index, honoring UTF-8 BOM and session ownership', async () => {
    const tmp = createTempDir()
    const bookPath = tmp.writeFile('quick-look.txt', Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('First preview line.\nSecond line.', 'utf8'),
    ]))
    registry.__reset()
    configureSenderValidation({ isDev: true, indexPath: null })

    const registered = new Map<string, Function>()
    handlers.registerTextIpcHandlers({ handle: (name: string, fn: Function) => registered.set(name, fn) }, {
      validateSender: () => true,
      sessionRegistry: registry,
      sqlite: {
        getResourceById: async () => ({
          id: 'synthetic-quick-look',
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
    })

    const sender = makeTrustedSender({ id: 2517001 })
    const event = { senderFrame: { parent: null, url: 'http://localhost:5173/', frameTreeNodeId: 2517007 }, sender }
    const otherSender = makeTrustedSender({ id: 2517002 })
    const otherEvent = { senderFrame: { parent: null, url: 'http://localhost:5173/', frameTreeNodeId: 2517008 }, sender: otherSender }
    const invoke = async (name: string, input: unknown, target = event) => {
      const handler = registered.get(name)
      if (!handler) throw new Error(`Missing handler: ${name}`)
      return await handler(target, clone(input))
    }

    try {
      const opened = await invoke('createTextSession', {
        resourceRef: { resourceType: 'novel', resourceId: 'synthetic-quick-look' },
        expectedStorageBinding: null,
      }) as { ok: boolean; sessionId?: string }
      expect(opened.ok).toBe(true)
      expect(opened.sessionId).toBeTruthy()
      const sessionId = opened.sessionId!
      expect(registry.getSession(sessionId).indexTask).toBeNull()

      const chunk = await invoke('readTextChunk', {
        sessionId,
        maxChars: 21,
        charOffset: 0,
        operationId: 'quick-look-first-chunk',
      }) as { ok: boolean; text?: string }
      expect(chunk.ok).toBe(true)
      expect(chunk.text).toBe('First preview line.\nS')
      expect(registry.getSession(sessionId).indexTask).toBeNull()

      const nonZero = await invoke('readTextChunk', {
        sessionId,
        maxChars: 5,
        charOffset: 1,
        operationId: 'quick-look-non-zero',
      }) as { ok: boolean; code?: string }
      expect(nonZero).toMatchObject({ ok: false, code: 'SESSION_NOT_FOUND' })

      const wrongOwner = await invoke('readTextChunk', {
        sessionId,
        maxChars: 5,
        charOffset: 0,
        operationId: 'quick-look-wrong-owner',
      }, otherEvent) as { ok: boolean; code?: string }
      expect(wrongOwner).toMatchObject({ ok: false, code: 'SESSION_OWNER_MISMATCH' })

      expect(await invoke('closeTextSession', { sessionId })).toMatchObject({ ok: true })
    } finally {
      registry.__reset()
      tmp.cleanup()
    }
  })
})
