import { createRequire } from 'node:module'
import { afterEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { trustedEvent } from './helpers/trusted-sender'
import { createSchemaDbFile } from './helpers/favorites-fixtures'
import fs from 'node:fs'
import Database from 'better-sqlite3'

const require = createRequire(import.meta.url)
const sources = require('../../electron/services/import-source-token')
const drafts = require('../../electron/services/import-draft-session')

const owner = { webContentsId: 191 }
const policy = { policyId: 'video', policyVersion: 1, strategy: 'all-files', extensionsSnapshot: ['.mp4'] }
const root = 'C:/fixtures/PRIVATE_CANARY_7429'
const issue = () => sources.createSourceToken(owner, 'folder', 'videos', 'Video', policy, root, 'fixture', '')

afterEach(() => {
  sources.setLibrarySessionReader?.(null)
  sources.__reset()
  drafts.__reset()
})

it('revokes old source and draft tokens on same-window same-library rule rotation', () => {
  let generation = 1
  sources.setLibrarySessionReader?.(() => ({ libraryId: 'fixture', generation }))
  const source = issue()
  const draft = drafts.createDraftSession(owner, source.sourceToken, 'videos', 'Video', policy, root, [])
  const begin = drafts.beginCommit(draft.draftSessionToken, owner.webContentsId, 0)
  expect(begin.ok).toBe(true)
  generation++
  expect(sources.assertSourceAlive(source.sourceToken, owner.webContentsId)).toMatchObject({ ok: false, code: 'SOURCE_TOKEN_REVOKED' })
  expect(drafts.assertCommitStillAuthorized(draft.draftSessionToken, begin.commitAttemptId, owner.webContentsId, sources))
    .toMatchObject({ ok: false, code: 'DRAFT_SESSION_REVOKED' })
  expect(issue().ok).toBe(true)
})

it('rejects a changed selected file even if its copied library ID and generation are equal', () => {
  let databasePath = join(tmpdir(), 'fixtures', 'one', 'database.db')
  sources.setLibrarySessionReader?.(() => ({ libraryId: 'fixture', generation: 1, databasePath }))
  const source = issue()
  databasePath = join(tmpdir(), 'fixtures', 'two', 'database.db')
  expect(sources.assertSourceAlive(source.sourceToken, owner.webContentsId)).toMatchObject({ ok: false, code: 'SOURCE_TOKEN_REVOKED' })
})

it('fails closed for an unavailable or throwing configured reader', () => {
  const unavailable = vi.fn().mockReturnValueOnce(null).mockImplementationOnce(() => { throw new Error('fixture') })
  sources.setLibrarySessionReader?.(unavailable)
  expect(issue()).toMatchObject({ ok: false, code: 'SOURCE_TOKEN_REVOKED' })
  expect(issue()).toMatchObject({ ok: false, code: 'SOURCE_TOKEN_REVOKED' })
})

it('drops an in-flight operation before return or progress, and requires fresh native consent', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'myhub-session-scan-'))
  const sqlite = require('../../electron/database/sqlite')
  const { clearTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
  const validation = require('../../electron/utils/validate-sender-frame')
  const { registerIpcHandlers } = require('../../electron/ipc/import-scanner-handlers')
  const dbPath = join(fixture, 'unused.db')
  sqlite.__setTestDbPath(dbPath)
  validation.configureSenderValidation({ isDev: true })
  let generation = 0
  sources.setLibrarySessionReader(() => ({ libraryId: 'fixture', generation, databasePath: dbPath }))
  const handle = new Map<string, (...args: any[]) => Promise<any>>()
  let loadEntered!: () => void
  let release!: (value: unknown[]) => void
  const entered = new Promise<void>(resolve => { loadEntered = resolve })
  const stalled = new Promise<unknown[]>(resolve => { release = resolve })
  const loader = vi.fn().mockImplementationOnce(() => { loadEntered(); return stalled }).mockResolvedValue([])
  registerIpcHandlers({ handle: (channel: string, fn: (...args: any[]) => Promise<any>) => handle.set(channel, fn) }, { loadSourceRules: loader })
  const sender = trustedEvent()
  const progress = vi.fn()
  Object.assign(sender.sender as object, { send: progress })
  try {
    const file = join(fixture, 'PRIVATE_CANARY_7429.mp4')
    await writeFile(file, '')
    const paths = [file]
    const authorize = handle.get('import-register-native-drop')!
    const scan = handle.get('import-scan-selected-sources')!
    expect(await authorize(sender, paths)).toBe(true)
    const input = { source: 'drop', mode: 'auto', paths, operationId: 1 }
    const pending = scan(sender, input)
    await entered
    generation++
    release([])
    expect(await pending).toMatchObject({ success: false, code: 'CANCELLED' })
    expect(progress).not.toHaveBeenCalled()
    expect(await scan(sender, input)).toMatchObject({ success: false, code: 'SOURCE_SELECTION_FAILED' })
    expect(await authorize(sender, paths)).toBe(true)
    expect(await scan(sender, { ...input, operationId: 2 })).toMatchObject({ success: true })
  } finally {
    release([])
    sqlite.__resetTestDbPath()
    clearTrustedWebContents()
    validation.configureSenderValidation({ isDev: false })
    await rm(fixture, { recursive: true, force: true })
  }
})

it('refuses to persist an old history proof and keeps verified history scoped to its library ID', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'myhub-session-history-'))
  const dbPath = join(fixture, 'unused.db')
  const { createRecentImportSources } = require('../../electron/services/recent-import-sources')
  const directory = join(fixture, 'PRIVATE_CANARY_7429')
  const src = join(directory, 'fixture.mp4')
  const getStoredResources = vi.fn(() => [{ path: src }])
  let generation = 1
  let libraryId = 'ordinary-one'
  const sender = {}
  sources.setLibrarySessionReader(() => ({ libraryId, generation, databasePath: dbPath }))
  const recent = createRecentImportSources({
    getDatabasePath: () => dbPath,
    getHistoryDirectory: () => join(fixture, 'history'),
    validateSelectedPath: async () => ({ ok: true, kind: 'folder', identity: 'dir-1', absolutePath: directory }),
    getStoredResources,
  })
  const issueProof = () => recent.issue(sender, dbPath, [{ absolutePath: directory, identity: 'dir-1' }], [{ absolutePath: src }])
  try {
    await mkdir(directory)
    await writeFile(src, '')
    const proof = issueProof()
    const result = await recent.recordVerified(sender, proof, [], async () => {
      generation++
      return true
    })
    expect(result).toBe(false)
    expect(getStoredResources).not.toHaveBeenCalled()
    expect(recent.list()).toEqual([])
    expect(recent.record(sender, issueProof(), [])).toBe(true)
    generation++
    expect(recent.list()).toHaveLength(1)
    libraryId = 'ordinary-two'
    expect(recent.list()).toEqual([])
  } finally {
    await rm(fixture, { recursive: true, force: true })
  }
})

it('blocks smart package persistence when generation changes after candidate projection', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'myhub-session-smart-'))
  const scanner = require('../../electron/services/mixed-package-scanner')
  const { registerSmartPackageCommitHandler } = require('../../electron/ipc/media-group-smart-package-handler')
  const { clearTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
  const validation = require('../../electron/utils/validate-sender-frame')
  const file = join(fixture, 'PRIVATE_CANARY_7429.mp4')
  const dbPath = join(fixture, 'unused.db')
  const active = trustedEvent()
  const senderId = (active.sender as { id: number }).id
  let generation = 1
  sources.setLibrarySessionReader(() => ({ libraryId: 'fixture', generation, databasePath: dbPath }))
  validation.configureSenderValidation({ isDev: true })
  let entered!: () => void
  let release!: (value: unknown) => void
  const bindingEntered = new Promise<void>(resolve => { entered = resolve })
  const bindingResult = new Promise<unknown>(resolve => { release = resolve })
  const openDb = vi.fn(() => { throw new Error('unexpected fixture open') })
  const broadcast = vi.fn()
  const ipc = new Map<string, (...args: any[]) => Promise<any>>()
  try {
    await writeFile(file, '')
    const token = sources.createSourceToken(
      { webContentsId: senderId }, 'folder', 'other', 'Other',
      { policyId: scanner.SMART_AUTO_POLICY_ID, policyVersion: 1, strategy: 'all-files', extensionsSnapshot: ['*'] },
      fixture, 'fixture', '',
    )
    const manifest = scanner.createMixedPackageManifest({
      ownerId: senderId, sourceToken: token.sourceToken, operationId: 17, rootPath: fixture,
      authorizedSources: [{ kind: 'file', absolutePath: file }],
      candidates: [{ name: 'clip.mp4', relativePath: 'clip.mp4', absolutePath: file, extension: '.mp4', kind: 'file', classifiedResourceType: 'Video' }],
    })
    expect(manifest).toBeTruthy()
    registerSmartPackageCommitHandler({ handle: (channel: string, handler: (...args: any[]) => Promise<any>) => ipc.set(channel, handler) }, {
      validateSenderFrame: () => true,
      openDb,
      getStorageBindingService: () => ({ createStorageBindingsBatch: () => { entered(); return bindingResult } }),
      fail: (code: string) => ({ ok: false, code }),
      mapPublicError: () => ({ ok: false, code: 'DATABASE_ERROR' }),
      publishSmartImportCommitted: broadcast,
    })
    const commit = ipc.get('media-group-commit-smart-packages')!
    const input = {
      manifestToken: manifest.manifestToken, sourceToken: manifest.sourceToken, operationId: manifest.operationId,
      selectedCandidateIds: manifest.candidates.map((entry: { candidateId: string }) => entry.candidateId),
      packages: [{ packageId: manifest.packages[0].packageId, title: 'Fixture', creatorName: '', staticMode: 'singles' }],
      categoryIds: [], commonTags: [],
    }
    const result = commit(active, input)
    if (process.platform === 'win32') {
      await Promise.race([bindingEntered, result.then(value => { throw new Error('Smart package completed before binding: ' + value.code) })])
    }
    generation++
    release({ success: true, data: { results: [] } })
    expect(await result).toMatchObject({ ok: false, code: 'SOURCE_TOKEN_REVOKED' })
    expect(openDb).not.toHaveBeenCalled()
    expect(broadcast).not.toHaveBeenCalled()
    expect(scanner.inspectMixedPackageManifest(manifest.manifestToken, senderId, token.sourceToken, 17))
      .toMatchObject({ ok: false, code: 'SOURCE_TOKEN_REVOKED' })
  } finally {
    release({ success: false })
    scanner.__reset()
    clearTrustedWebContents()
    validation.configureSenderValidation({ isDev: false })
    await rm(fixture, { recursive: true, force: true })
  }
})

it('keeps the standalone SQLite batch atomic when its scope changes inside async source proof collection', async () => {
  const fixture = createSchemaDbFile()
  const files = await mkdtemp(join(tmpdir(), 'myhub-session-batch-'))
  const source = join(files, 'PRIVATE_CANARY_7429.exe')
  const sqlite = require('../../electron/database/sqlite')
  const policyRepository = require('../../electron/database/library-policy-repository')
  const db = new Database(fixture.dbPath)
  let generation = 1
  const notify = vi.fn()
  try {
    await writeFile(source, 'fixture')
    sqlite.__setTestDbPath(fixture.dbPath)
    db.pragma('user_version = 8')
    const { libraryId } = policyRepository.getLibraryPolicy(db)
    sources.setLibrarySessionReader(() => ({ libraryId, generation, databasePath: fixture.dbPath }))
    const original = fs.promises.lstat
    const interleave = vi.spyOn(fs.promises, 'lstat').mockImplementationOnce(async (...args) => {
      expect(String(args[0])).toBe(source)
      generation++
      return original(...args)
    })
    try {
      const entries = [{
        pageId: 'games', resourceType: 'game', contentRating: 'general',
        resource: { id: 'fixture-resource', resourceType: 'game', resourcePath: source },
      }]
      expect(await sqlite.batchAddResourcesToPages(entries, notify)).toMatchObject({ ok: false, code: 'LIBRARY_SESSION_EXPIRED' })
      expect(db.prepare('SELECT count(*) AS count FROM games').get()).toEqual({ count: 0 })
      expect(notify).not.toHaveBeenCalled()
      expect(await sqlite.batchAddResourcesToPages(entries, notify)).toMatchObject({ ok: true, count: 1 })
      expect(db.prepare('SELECT count(*) AS count FROM games').get()).toEqual({ count: 1 })
    } finally {
      interleave.mockRestore()
    }
  } finally {
    sqlite.__resetTestDbPath()
    db.close()
    fixture.cleanup()
    await rm(files, { recursive: true, force: true })
  }
})
