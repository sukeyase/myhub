// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'
import { makeTrustedSender } from './helpers/trusted-sender'
import type { SmartPackageCommitSuccessData } from '../types/batch-import'
import type { MediaGroupGalleryListSnapshot, MediaGroupGalleryReadSnapshot } from '../types/MediaGroup'

const require = createRequire(import.meta.url)
const migrations = [
  require('../../electron/database/migrations/migrations/001-initial-baseline'),
  require('../../electron/database/migrations/migrations/002-resource-activity'),
  require('../../electron/database/migrations/migrations/003-resource-folders'),
  require('../../electron/database/migrations/migrations/004-category-registry'),
  require('../../electron/database/migrations/migrations/005-folder-parent-index'),
  require('../../electron/database/migrations/migrations/006-media-groups'),
  require('../../electron/database/migrations/migrations/007-tag-search-index'),
  require('../../electron/database/migrations/migrations/008-category-parent-hierarchy'),
]
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const handlers = require('../../electron/ipc/media-group-handlers')
const sourceTokens = require('../../electron/services/import-source-token')
const packageScanner = require('../../electron/services/mixed-package-scanner')
const validateSender = require('../../electron/utils/validate-sender-frame')

interface Harness {
  handle(channel: string, callback: (event: any, input?: unknown) => unknown): void
  channels: string[]
  handlers: Record<string, (event: any, input?: unknown) => unknown>
}

function createHarness(): Harness {
  const callbacks: Harness['handlers'] = {}
  const channels: string[] = []
  return {
    handle(channel, callback) { callbacks[channel] = callback; channels.push(channel) },
    channels,
    handlers: callbacks,
  }
}

let temp: TempDir
let databasePath: string
let mediaRoot: string
let senderId = 71
let databaseHandles: Database.Database[]
let storageBindingService: { createStorageBindingsBatch: ReturnType<typeof vi.fn>; resolveResourcePath: ReturnType<typeof vi.fn> }

function mockEvent(id = senderId) {
  return {
    senderFrame: { parent: null, url: 'file:///C:/test/dist/index.html' },
    sender: makeTrustedSender({ id }),
  }
}

beforeEach(async () => {
  temp = createTempDir()
  databasePath = path.join(temp.path, 'smart-package-ipc.db')
  mediaRoot = path.join(temp.path, 'approved-source')
  fs.mkdirSync(mediaRoot, { recursive: true })
  const migrationDb = new Database(databasePath)
  try {
    const result = await runMigrations(migrationDb, { migrations, backupDir: temp.mkdir('migration-backups') })
    expect(result.ok).toBe(true)
  } finally { if (migrationDb.open) migrationDb.close() }

  senderId = 71
  databaseHandles = []
  storageBindingService = {
    createStorageBindingsBatch: vi.fn(async (paths: string[]) => ({
      success: true,
      data: { results: paths.map(() => ({ success: false, error: { code: 'UNSUPPORTED' } })) },
    })),
    resolveResourcePath: vi.fn(async (_binding: unknown, originalPath: string) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: originalPath,
    })),
  }
  handlers.__setDbFactory(() => {
    const db = new Database(databasePath)
    databaseHandles.push(db)
    return db
  })
  handlers.__setStorageBindingService(storageBindingService)
  handlers.setGetAllWindows(() => [])
  validateSender.configureSenderValidation({ isDev: false, indexPath: 'C:\\test\\dist\\index.html' })
  sourceTokens.__reset()
  packageScanner.__reset()
})

afterEach(() => {
  handlers.__resetDbFactory()
  handlers.__setStorageBindingService(null)
  handlers.setGetAllWindows(null)
  sourceTokens.__reset()
  packageScanner.__reset()
  temp?.cleanup()
})

function openDatabase() { return new Database(databasePath) }

function assertIpcSuccess<T>(value: unknown): asserts value is { ok: true; data: T } {
  if (!value || typeof value !== 'object' || !('ok' in value) || value.ok !== true || !('data' in value)) {
    throw new Error('Expected a successful IPC response')
  }
}

function createApprovedManifest() {
  const contents = [
    { name: '001.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage' },
    { name: 'motion.gif', extension: '.gif', classifiedResourceType: 'SingleImage' },
    { name: 'trailer.mp4', extension: '.mp4', classifiedResourceType: 'Video' },
  ]
  const candidates = contents.map(item => {
    const absolutePath = path.join(mediaRoot, item.name)
    fs.writeFileSync(absolutePath, Buffer.from(`owned-${item.name}`))
    return {
      absolutePath,
      relativePath: item.name,
      name: item.name,
      extension: item.extension,
      classifiedResourceType: item.classifiedResourceType,
      kind: 'file',
    }
  })
  const snapshot = {
    policyId: packageScanner.SMART_AUTO_POLICY_ID,
    policyVersion: 1,
    strategy: 'all-files',
    extensionsSnapshot: ['*'],
  }
  const source = sourceTokens.createSourceToken(
    { webContentsId: senderId }, 'folder', 'other', 'Other', snapshot, mediaRoot, 'owned-source', '',
  )
  if (!source.ok) throw new Error('Unable to create owned source-token fixture')
  const drafts = packageScanner.buildPackageDrafts({ rootPath: mediaRoot, candidates, completeDirectoryRoots: [mediaRoot] })
  const manifest = packageScanner.createMixedPackageManifest({
    ownerId: senderId,
    sourceToken: source.sourceToken,
    operationId: 441,
    rootPath: mediaRoot,
    candidates,
    completeDirectoryRoots: [mediaRoot],
    authorizedSources: [{ kind: 'folder', absolutePath: mediaRoot }],
    drafts,
  })
  if (!manifest) throw new Error('Unable to create owned mixed-package fixture')
  return {
    manifest,
    input: {
      manifestToken: manifest.manifestToken,
      sourceToken: source.sourceToken,
      operationId: 441,
      selectedCandidateIds: manifest.candidates.map((entry: { candidateId: string }) => entry.candidateId),
      packages: [{ packageId: manifest.packages[0].packageId, title: 'Night', creatorName: 'Mira', staticMode: 'singles' }],
      categoryIds: [],
      commonTags: ['from-scan'],
    },
    originalBytes: candidates.map(candidate => fs.readFileSync(candidate.absolutePath)),
  }
}

function createManifestForFiles(files: Array<{
  relativePath: string
  extension: string
  classifiedResourceType: string
}>, operationId: number) {
  const candidates = files.map(file => {
    const absolutePath = path.join(mediaRoot, ...file.relativePath.split(/[\\/]/g))
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
    fs.writeFileSync(absolutePath, Buffer.from(`owned-${file.relativePath}`))
    return {
      absolutePath,
      relativePath: file.relativePath,
      name: path.basename(absolutePath),
      extension: file.extension,
      classifiedResourceType: file.classifiedResourceType,
      kind: 'file',
    }
  })
  const snapshot = {
    policyId: packageScanner.SMART_AUTO_POLICY_ID,
    policyVersion: 1,
    strategy: 'all-files',
    extensionsSnapshot: ['*'],
  }
  const source = sourceTokens.createSourceToken(
    { webContentsId: senderId }, 'folder', 'other', 'Other', snapshot, mediaRoot, 'owned-source', '',
  )
  if (!source.ok) throw new Error('Unable to create owned source-token fixture')
  const drafts = packageScanner.buildPackageDrafts({ rootPath: mediaRoot, candidates, completeDirectoryRoots: [mediaRoot] })
  const manifest = packageScanner.createMixedPackageManifest({
    ownerId: senderId,
    sourceToken: source.sourceToken,
    operationId,
    rootPath: mediaRoot,
    candidates,
    completeDirectoryRoots: [mediaRoot],
    authorizedSources: [{ kind: 'folder', absolutePath: mediaRoot }],
    drafts,
  })
  if (!manifest) throw new Error('Unable to create owned mixed-package fixture')
  return {
    manifest,
    input: {
      manifestToken: manifest.manifestToken,
      sourceToken: source.sourceToken,
      operationId,
      selectedCandidateIds: manifest.candidates.map((entry: { candidateId: string }) => entry.candidateId),
      packages: manifest.packages.map((pkg: { packageId: string; suggestedTitle: string; suggestedCreator: string }) => ({
        packageId: pkg.packageId,
        title: pkg.suggestedTitle,
        creatorName: pkg.suggestedCreator,
        staticMode: 'singles' as const,
      })),
      categoryIds: [],
      commonTags: ['from-scan'],
    },
  }
}

describe('media-group-commit-smart-packages IPC', () => {
  it('commits scanner-authorized mixed image/GIF/Video members once without changing source files', async () => {
    const owned = createApprovedManifest()
    owned.input.packages = owned.input.packages.map((plan: any) => ({ ...plan, displayName: 'Edited package label' }))
    const harness = createHarness()
    handlers.registerMediaGroupIpcHandlers(harness, {})
    expect(harness.channels).toContain('media-group-commit-smart-packages')
    const commit = harness.handlers['media-group-commit-smart-packages']
    const result = await commit(mockEvent(), owned.input)
    expect(result).toMatchObject({ ok: true, data: { resourceCount: 3, createdResourceCount: 3, groupCount: 1 } })
    assertIpcSuccess<SmartPackageCommitSuccessData>(result)
    expect(result.data.resourceResults.map((row: { resourceType: string }) => row.resourceType).sort())
      .toEqual(['singleImage', 'singleImage', 'video'])
    expect(result.data.createdGroupCompanionCount).toBe(2)

    const binding = {
      version: 1, stableId: 'fixture-volume', identitySource: 'volume-guid', identityReliable: true,
      relativePath: 'approved-source/001.jpg', entryKind: 'file', originalDriveLetter: 'C:',
      volumeLabelHint: 'Fixture', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }

    const db = openDatabase()
    try {
      expect(db.prepare('SELECT COUNT(*) AS count FROM singleImage').get().count).toBe(2)
      expect(db.prepare('SELECT COUNT(*) AS count FROM video').get().count).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_groups').get().count).toBe(1)
      expect(db.prepare('SELECT displayName, creatorName FROM media_groups').get())
        .toEqual({ displayName: 'Edited package label', creatorName: 'Mira' })
      const videoResource = result.data.resourceResults.find((row: { resourceType: string }) => row.resourceType === 'video')
      const savedVideo = JSON.parse(db.prepare('SELECT jsonData FROM video WHERE id = ?').get(videoResource.resourceId).jsonData)
      expect(savedVideo.series).toBe('Night')
      const staticImage = result.data.resourceResults.find((row: { resourceName: string }) => row.resourceName === '001.jpg')
      const saved = JSON.parse(db.prepare('SELECT jsonData FROM singleImage WHERE id = ?').get(staticImage.resourceId).jsonData)
      saved.storageBinding = { value: binding }
      db.prepare('UPDATE singleImage SET jsonData = ? WHERE id = ?').run(JSON.stringify(saved), staticImage.resourceId)
    } finally { if (db.open) db.close() }
    const listed = await harness.handlers['media-group-list-gallery'](mockEvent(), { limit: 20, offset: 0, memberPageId: 'videos' })
    expect(listed).toMatchObject({ ok: true, data: { total: 1, groups: [{ pageId: 'single-image', counts: { image: 1, gif: 1, video: 1, total: 3 } }] } })
    assertIpcSuccess<MediaGroupGalleryListSnapshot>(listed)
    expect(listed.data.groups[0].cover?.storageBinding).toEqual(binding)

    const groupId = result.data.createdGroupIds[0]
    const read = await harness.handlers['media-group-read-gallery'](mockEvent(), { groupId, expectedVersion: 0, offset: 0, limit: 1000 })
    expect(read).toMatchObject({ ok: true, data: { total: 3 } })
    assertIpcSuccess<MediaGroupGalleryReadSnapshot>(read)
    expect(read.data.members.every(member =>
      member.availability === 'available' && typeof member.resource?.resolvedPath === 'string')).toBe(true)
    expect(read.data.members.find(member => member.resource?.name === '001.jpg')?.resource?.storageBinding)
      .toEqual(binding)
    expect(storageBindingService.resolveResourcePath).toHaveBeenCalledTimes(3)
    expect(storageBindingService.resolveResourcePath.mock.calls.some((call: unknown[]) => JSON.stringify(call[0]) === JSON.stringify(binding))).toBe(true)
    expect(databaseHandles.every(db => !db.open)).toBe(true)

    const candidatePaths = owned.manifest.candidates.map((entry: { candidate: { absolutePath: string } }) => entry.candidate.absolutePath)
    expect(candidatePaths.map((filePath: string) => fs.readFileSync(filePath)))
      .toEqual(owned.originalBytes)
    const retry = await commit(mockEvent(), owned.input)
    expect(retry).toMatchObject({ ok: false, code: 'DRAFT_SESSION_NOT_FOUND' })
  })

  it('derives a legacy package display name from edited raw title and creator when omitted', async () => {
    const owned = createApprovedManifest()
    owned.input.packages[0].title = 'Edited raw title'
    owned.input.packages[0].creatorName = 'Nina'
    const harness = createHarness()
    handlers.registerMediaGroupIpcHandlers(harness, {})

    const result = await harness.handlers['media-group-commit-smart-packages'](mockEvent(), owned.input)
    assertIpcSuccess<SmartPackageCommitSuccessData>(result)
    const db = openDatabase()
    try {
      expect(db.prepare('SELECT displayName, creatorName FROM media_groups').get())
        .toEqual({ displayName: 'Nina · Edited raw title', creatorName: 'Nina' })
      const videoResource = result.data.resourceResults.find(row => row.resourceType === 'video')
      const savedVideo = JSON.parse(db.prepare('SELECT jsonData FROM video WHERE id = ?').get(videoResource?.resourceId).jsonData)
      expect(savedVideo.series).toBe('Edited raw title')
    } finally { if (db.open) db.close() }
  })

  it('imports an exact categorized album as one Manga plus individual GIF and Video members', async () => {
    const owned = createManifestForFiles([
      { relativePath: 'Night/图/001.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage' },
      { relativePath: 'Night/图/002.png', extension: '.png', classifiedResourceType: 'SingleImage' },
      { relativePath: 'Night/GIF/motion.gif', extension: '.gif', classifiedResourceType: 'SingleImage' },
      { relativePath: 'Night/视频/trailer.mp4', extension: '.mp4', classifiedResourceType: 'Video' },
    ], 442)
    expect(owned.manifest.packages).toHaveLength(1)
    expect(owned.manifest.packages[0].albumEligible).toBe(true)
    owned.input.packages = owned.input.packages.map((plan: { staticMode: string }) => ({
      ...plan, staticMode: 'album', displayName: 'Edited album label',
    }))

    const harness = createHarness()
    handlers.registerMediaGroupIpcHandlers(harness, {})
    const result = await harness.handlers['media-group-commit-smart-packages'](mockEvent(), owned.input)
    expect(result).toMatchObject({ ok: true, data: { resourceCount: 3, createdResourceCount: 3, groupCount: 1 } })
    assertIpcSuccess<SmartPackageCommitSuccessData>(result)
    expect(result.data.resourceResults.map(row => row.resourceType).sort()).toEqual(['manga', 'singleImage', 'video'])
    const mangaResult = result.data.resourceResults.find(row => row.resourceType === 'manga')
    expect(mangaResult?.candidateIds).toHaveLength(2)

    const db = openDatabase()
    try {
      expect(db.prepare('SELECT COUNT(*) AS count FROM manga').get().count).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM singleImage').get().count).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM video').get().count).toBe(1)
      const manga = JSON.parse(db.prepare('SELECT jsonData FROM manga WHERE id = ?').get(mangaResult?.resourceId).jsonData)
      expect(manga).toMatchObject({ pagesCount: 2, name: 'Night' })
      expect(manga.resourcePath).toBe(path.join(mediaRoot, 'Night', '图'))
      const videoResource = result.data.resourceResults.find(row => row.resourceType === 'video')
      const video = JSON.parse(db.prepare('SELECT jsonData FROM video WHERE id = ?').get(videoResource?.resourceId).jsonData)
      expect(video.series).toBe('Night')
      expect(db.prepare('SELECT displayName FROM media_groups WHERE id = ?').get(result.data.createdGroupIds[0]).displayName)
        .toBe('Edited album label')
      expect(db.prepare("SELECT pageId FROM media_groups WHERE id = ?").get(result.data.createdGroupIds[0]).pageId).toBe('images')
    } finally { if (db.open) db.close() }
  })

  it('rejects an album whose direct contents change during asynchronous storage binding before opening SQLite', async () => {
    const owned = createManifestForFiles([
      { relativePath: 'Night/图/001.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage' },
      { relativePath: 'Night/图/002.png', extension: '.png', classifiedResourceType: 'SingleImage' },
      { relativePath: 'Night/GIF/motion.gif', extension: '.gif', classifiedResourceType: 'SingleImage' },
      { relativePath: 'Night/视频/trailer.mp4', extension: '.mp4', classifiedResourceType: 'Video' },
    ], 443)
    owned.input.packages = owned.input.packages.map((plan: { staticMode: string }) => ({ ...plan, staticMode: 'album' }))
    const albumPath = path.join(mediaRoot, 'Night', '图')
    storageBindingService.createStorageBindingsBatch.mockImplementationOnce(async (paths: string[]) => {
      await Promise.resolve()
      fs.writeFileSync(path.join(albumPath, 'late.jpg'), Buffer.from('late-page'))
      return {
        success: true,
        data: { results: paths.map(() => ({ success: false, error: { code: 'UNSUPPORTED' } })) },
      }
    })

    const harness = createHarness()
    handlers.registerMediaGroupIpcHandlers(harness, {})
    const result = await harness.handlers['media-group-commit-smart-packages'](mockEvent(), owned.input)
    expect(result).toMatchObject({ ok: false, code: 'FILE_CHANGED' })
    expect(storageBindingService.createStorageBindingsBatch).toHaveBeenCalledTimes(1)
    expect(databaseHandles).toHaveLength(0)

    const db = openDatabase()
    try {
      expect(db.prepare('SELECT COUNT(*) AS count FROM manga').get().count).toBe(0)
      expect(db.prepare('SELECT COUNT(*) AS count FROM singleImage').get().count).toBe(0)
      expect(db.prepare('SELECT COUNT(*) AS count FROM video').get().count).toBe(0)
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_groups').get().count).toBe(0)
    } finally { if (db.open) db.close() }
  })

  it('allows explicit one-file same-kind Video and SingleImage packages to create main groups', async () => {
    const owned = createManifestForFiles([
      { relativePath: 'Only video/trailer.mp4', extension: '.mp4', classifiedResourceType: 'Video' },
      { relativePath: 'Only image/poster.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage' },
    ], 444)
    expect(owned.manifest.packages).toHaveLength(2)
    expect(owned.manifest.packages.every((pkg: { sameKindEligible: boolean }) => pkg.sameKindEligible)).toBe(true)

    const harness = createHarness()
    handlers.registerMediaGroupIpcHandlers(harness, {})
    const result = await harness.handlers['media-group-commit-smart-packages'](mockEvent(), owned.input)
    expect(result).toMatchObject({ ok: true, data: { resourceCount: 2, groupCount: 2 } })
    assertIpcSuccess<SmartPackageCommitSuccessData>(result)
    const db = openDatabase()
    try {
      expect(db.prepare('SELECT pageId FROM media_groups ORDER BY pageId').all().map((row: { pageId: string }) => row.pageId))
        .toEqual(['single-image', 'videos'])
      expect(db.prepare("SELECT COUNT(*) AS count FROM media_group_members WHERE role = 'main'").get().count).toBe(2)
    } finally { if (db.open) db.close() }
  })

  it('rejects renderer-supplied paths/types and stale senders without opening the database', async () => {
    const harness = createHarness()
    handlers.registerMediaGroupIpcHandlers(harness, {})
    const commit = harness.handlers['media-group-commit-smart-packages']
    const forged = await commit(mockEvent(), {
      manifestToken: 'opaque', sourceToken: 'opaque', operationId: 1,
      selectedCandidateIds: ['candidate'], packages: [], categoryIds: [], commonTags: [],
      absolutePath: 'C:\\private\\SaveData\\must-not-be-read', resourceType: 'video',
    })
    expect(forged).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    const unauthorized = await commit({ senderFrame: null, sender: mockEvent().sender }, {})
    expect(unauthorized).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(databaseHandles).toHaveLength(0)
  })
})
