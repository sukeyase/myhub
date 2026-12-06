import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const path = require('node:path') as typeof import('node:path')
const moduleApi = require('node:module') as any
const originalModuleLoad = moduleApi._load
const {
  COMMIT_CHANNEL,
  PREVIEW_CHANNEL,
  createResourceTrashService,
  registerResourceTrashIpcHandlers,
} = require('../../electron/ipc/resource-trash-handlers.js') as {
  COMMIT_CHANNEL: string
  PREVIEW_CHANNEL: string
  createResourceTrashService: (options: Record<string, unknown>) => ResourceTrashService
  registerResourceTrashIpcHandlers: (ipcMain: unknown, options: Record<string, unknown>) => ResourceTrashService
}

type ResourceTrashService = {
  preview: (event: object, request: unknown) => Promise<Record<string, unknown>>
  commit: (event: object, request: unknown) => Promise<Record<string, unknown>>
}

type ResourcePayload = {
  id: string
  resourceType: string
  resourcePath: string
  storageBinding?: Record<string, unknown> | null
}

type FileIdentity = {
  dev: string
  ino: string
  size: string
  mtimeNs: string
  ctimeNs: string
  nlink: string
}

type FixtureOptions = {
  payload?: ResourcePayload
  volumes?: Array<Record<string, unknown>>
  inspectPath?: (filePath: string, callIndex: number) => Promise<Record<string, unknown>> | Record<string, unknown>
  inspectDirectory?: (filePath: string, callIndex: number) => Promise<Record<string, unknown>> | Record<string, unknown>
  resolveCandidatePath?: (input: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>
  trashItem?: (filePath: string) => Promise<unknown> | unknown
  getProtectedRoots?: () => string[]
  now?: () => number
  previewTtlMs?: number
  useDefaultVolumeProvider?: boolean
}

const fixturePath = 'D:\\Media\\Bookmarks\\guide.url'

function makeOwner() {
  return { sender: {}, senderFrame: { parent: null, processId: 7, routingId: 3, url: 'app://main' } }
}

function makeIdentity(overrides: Partial<FileIdentity> = {}): FileIdentity {
  return {
    dev: 'volume-1',
    ino: 'file-17',
    size: '37',
    mtimeNs: '1000',
    ctimeNs: '900',
    nlink: '1',
    ...overrides,
  }
}

function makeStorageBinding(
  entryKind: 'file' | 'directory',
  relativePath = 'Media\\Collections\\comic',
) {
  return {
    version: 1,
    stableId: 'volume-guid-1',
    identitySource: 'volume-guid',
    identityReliable: true,
    relativePath,
    entryKind,
    originalDriveLetter: 'D:',
    volumeLabelHint: 'Fixture Media',
    createdAt: '2026-11-12T00:00:00.000Z',
    updatedAt: '2026-11-12T00:00:00.000Z',
  }
}

function makeDirectoryInspection(filePath: string, overrides: Record<string, unknown> = {}) {
  const rootIdentity = makeIdentity({ ino: 'dir-root', size: '4096', nlink: '2' })
  const fileIdentity = makeIdentity({ ino: 'dir-file-1', size: '37', nlink: '1' })
  const volumeRoot = path.win32.parse(filePath).root
  const relativeParent = path.win32.relative(volumeRoot, path.win32.dirname(filePath))
  const parentPaths = [volumeRoot]
  let parentPath = volumeRoot
  for (const segment of relativeParent.split(/[\\/]+/).filter(Boolean)) {
    parentPath = path.win32.join(parentPath, segment)
    parentPaths.push(parentPath)
  }
  return {
    ok: true,
    targetKind: 'directory',
    path: filePath,
    rootIdentity,
    parentChain: parentPaths.map((parent, index) => ({
      path: parent,
      identity: makeIdentity({ ino: `dir-parent-${index}`, size: '2048', nlink: '2' }),
    })),
    manifest: [
      { relativePath: 'Volumes', kind: 'directory', ...makeIdentity({ ino: 'dir-child', size: '1024', nlink: '2' }) },
      { relativePath: 'Volumes/one.cbz', kind: 'file', ...fileIdentity },
    ],
    fileCount: 1,
    sizeBytes: 37,
    ...overrides,
  }
}

function makeVolume(overrides: Record<string, unknown> = {}) {
  return {
    stableId: 'volume-guid-1',
    identitySource: 'volume-guid',
    identityReliable: true,
    driveLetters: ['D:'],
    isReady: true,
    fileSystem: 'NTFS',
    volumeLabel: 'Fixture Media',
    ...overrides,
  }
}

function makeFixture(options: FixtureOptions = {}) {
  const payload: ResourcePayload = options.payload ?? {
    id: 'resource-1',
    resourceType: 'website',
    resourcePath: fixturePath,
    storageBinding: null,
  }
  const volumes = options.volumes ?? [makeVolume()]
  let currentRow: { rowId: string; payload: ResourcePayload } | null = {
    rowId: payload.id,
    payload,
  }
  const db = {
    readResource: vi.fn(async () => currentRow === null ? null : structuredClone(currentRow)),
    writeResource: vi.fn(),
    setCurrentRow(row: { rowId: string; payload: ResourcePayload } | null) { currentRow = row },
  }
  const volume = {
    listStorageVolumes: vi.fn(async () => ({ success: true, data: structuredClone(volumes) })),
  }
  let inspectCount = 0
  const filesystem = {
    inspectPath: vi.fn(async (filePath: string) => {
      if (options.inspectPath) return options.inspectPath(filePath, inspectCount++)
      return { ok: true, path: filePath, size: 37, identity: makeIdentity() }
    }),
  }
  let inspectDirectoryCount = 0
  const directoryFilesystem = {
    inspectDirectory: vi.fn(async (filePath: string) => {
      if (options.inspectDirectory) return options.inspectDirectory(filePath, inspectDirectoryCount++)
      return makeDirectoryInspection(filePath)
    }),
  }
  const resolver = {
    resolveCandidatePath: vi.fn(async (input: Record<string, unknown>) => {
      if (options.resolveCandidatePath) return options.resolveCandidatePath(input)
      const binding = input.binding as Record<string, unknown> | null
      const originalPath = input.originalPath as string
      const resolvedPath = binding ? 'D:\\Media\\Bookmarks\\guide.url' : originalPath
      return { success: true, status: 'AVAILABLE', resolvedPath }
    }),
  }
  const shell = {
    trashItem: vi.fn(async (filePath: string) => options.trashItem
      ? options.trashItem(filePath)
      : undefined),
  }
  let tokenIndex = 0
  const serviceOptions: Record<string, unknown> = {
    platform: 'win32',
    pathApi: path.win32,
    readResource: db.readResource,
    resolveCandidatePath: resolver.resolveCandidatePath,
    inspectPath: filesystem.inspectPath,
    inspectDirectory: directoryFilesystem.inspectDirectory,
    getProtectedRoots: options.getProtectedRoots ?? (() => ['C:\\App', 'C:\\Data', 'C:\\Windows']),
    now: options.now ?? (() => 1_000),
    previewTtlMs: options.previewTtlMs,
    createPreviewToken: () => `preview-token-${String(++tokenIndex).padStart(4, '0')}`,
    trashItem: shell.trashItem,
  }
  if (!options.useDefaultVolumeProvider) serviceOptions.listStorageVolumes = volume.listStorageVolumes
  const service = createResourceTrashService(serviceOptions)
  return { service, payload, db, volume, filesystem, directoryFilesystem, resolver, shell }
}

function makeDirectoryFixture(inspectDirectory: NonNullable<FixtureOptions['inspectDirectory']>) {
  const directoryPath = 'D:\\Media\\Collections\\comic'
  return makeFixture({
    payload: {
      id: 'resource-1',
      resourceType: 'manga',
      resourcePath: directoryPath,
      storageBinding: makeStorageBinding('directory'),
    },
    inspectDirectory,
  })
}

function requestFor(resourceType = 'website', resourceId = 'resource-1') {
  return { resourceRef: { resourceType, resourceId } }
}

function previewToken(result: Record<string, unknown>): string {
  return String(result.previewToken)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('resource trash IPC service', () => {
  it('uses fresh default volume snapshots for preview and commit rechecks', async () => {
    const fixture = makeFixture({ useDefaultVolumeProvider: true })
    const freshList = vi.fn(() => fixture.volume.listStorageVolumes())
    const cachedList = vi.fn(() => { throw new Error('cached provider should not be used') })
    moduleApi._load = function (request: string, parent: any, isMain: boolean) {
      const parentPath = String(parent?.filename || '').replace(/\\/g, '/')
      if (request === '../services/storage-resolver' && parentPath.endsWith('/electron/ipc/resource-trash-handlers.js')) {
        return { listStorageVolumes: cachedList, listStorageVolumesFresh: freshList }
      }
      return originalModuleLoad.call(this, request, parent, isMain)
    }

    try {
      const owner = makeOwner()
      const preview = await fixture.service.preview(owner, requestFor())
      const committed = await fixture.service.commit(owner, { previewToken: previewToken(preview) })

      expect(preview.ok).toBe(true)
      expect(committed.ok).toBe(true)
      expect(freshList).toHaveBeenCalledTimes(2)
      expect(cachedList).not.toHaveBeenCalled()
    } finally {
      moduleApi._load = originalModuleLoad
    }
  })

  it('previews a locally stored website shortcut with the resolved path, volume, count and size, with no trash or database write', async () => {
    const fixture = makeFixture()
    const before = structuredClone(fixture.payload)

    const result = await fixture.service.preview(makeOwner(), requestFor())

    expect(result).toMatchObject({
      ok: true,
      targetPath: fixturePath,
      volume: { driveLetter: 'D:', label: 'Fixture Media', fileSystem: 'NTFS' },
      count: 1,
      sizeBytes: 37,
    })
    expect(typeof result.previewToken).toBe('string')
    expect(fixture.db.readResource).toHaveBeenCalledTimes(1)
    expect(fixture.volume.listStorageVolumes).toHaveBeenCalledTimes(1)
    expect(fixture.filesystem.inspectPath).toHaveBeenCalledWith(fixturePath)
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
    expect(fixture.db.writeResource).not.toHaveBeenCalled()
    expect(fixture.payload).toEqual(before)
  })

  it('leaves a cancelled preview read-only when no commit is sent', async () => {
    const fixture = makeFixture()
    const before = structuredClone(fixture.payload)

    const preview = await fixture.service.preview(makeOwner(), requestFor())

    expect(preview.ok).toBe(true)
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
    expect(fixture.db.writeResource).not.toHaveBeenCalled()
    expect(fixture.payload).toEqual(before)
  })

  it('rejects extra request and resource-reference fields before reading the database', async () => {
    const fixture = makeFixture()

    const extraEnvelope = await fixture.service.preview(makeOwner(), { ...requestFor(), confirm: true })
    const extraReference = await fixture.service.preview(makeOwner(), {
      resourceRef: { resourceType: 'website', resourceId: 'resource-1', path: fixturePath },
    })

    expect(extraEnvelope).toEqual({ ok: false, code: 'INVALID_ARGUMENT' })
    expect(extraReference).toEqual({ ok: false, code: 'INVALID_ARGUMENT' })
    expect(fixture.db.readResource).not.toHaveBeenCalled()
  })

  it('binds the one-time token to both sender and top-level frame without consuming it on an owner mismatch', async () => {
    const fixture = makeFixture()
    const owner = makeOwner()
    const token = previewToken(await fixture.service.preview(owner, requestFor()))

    const wrongFrame = await fixture.service.commit({
      sender: owner.sender,
      senderFrame: { parent: null, processId: 7, routingId: 4, url: 'app://main' },
    }, { previewToken: token })
    const wrongSender = await fixture.service.commit({
      sender: {},
      senderFrame: owner.senderFrame,
    }, { previewToken: token })
    const rightOwner = await fixture.service.commit(owner, { previewToken: token })

    expect(wrongFrame).toEqual({ ok: false, code: 'TOKEN_OWNER_MISMATCH' })
    expect(wrongSender).toEqual({ ok: false, code: 'TOKEN_OWNER_MISMATCH' })
    expect(rightOwner.ok).toBe(true)
    expect(fixture.shell.trashItem).toHaveBeenCalledTimes(1)
  })

  it('rejects an expired preview token before any operating-system action', async () => {
    let time = 1_000
    const fixture = makeFixture({ now: () => time, previewTtlMs: 100 })
    const owner = makeOwner()
    const token = previewToken(await fixture.service.preview(owner, requestFor()))
    time = 1_100

    const result = await fixture.service.commit(owner, { previewToken: token })

    expect(result).toEqual({ ok: false, code: 'TOKEN_EXPIRED' })
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('claims a token once and rejects replay after a successful trash action', async () => {
    const fixture = makeFixture()
    const owner = makeOwner()
    const token = previewToken(await fixture.service.preview(owner, requestFor()))

    const first = await fixture.service.commit(owner, { previewToken: token })
    const replay = await fixture.service.commit(owner, { previewToken: token })

    expect(first).toMatchObject({ ok: true, targetPath: fixturePath, count: 1, sizeBytes: 37 })
    expect(replay).toEqual({ ok: false, code: 'TOKEN_INVALID' })
    expect(fixture.shell.trashItem).toHaveBeenCalledTimes(1)
    expect(fixture.shell.trashItem).toHaveBeenCalledWith(fixturePath)
  })

  it('holds one execution lease while the operating-system action is pending and keeps another token retryable', async () => {
    const pendingTrash = deferred<unknown>()
    const fixture = makeFixture({ trashItem: () => pendingTrash.promise })
    const owner = makeOwner()
    const firstToken = previewToken(await fixture.service.preview(owner, requestFor()))
    const secondToken = previewToken(await fixture.service.preview(owner, requestFor()))

    const firstCommit = fixture.service.commit(owner, { previewToken: firstToken })
    const busy = await fixture.service.commit(owner, { previewToken: secondToken })
    pendingTrash.resolve(undefined)
    const first = await firstCommit
    const retry = await fixture.service.commit(owner, { previewToken: secondToken })

    expect(busy).toEqual({ ok: false, code: 'BUSY' })
    expect(first.ok).toBe(true)
    expect(retry.ok).toBe(true)
    expect(fixture.shell.trashItem).toHaveBeenCalledTimes(2)
  })

  it('rejects a replaced row before the operating-system action', async () => {
    const fixture = makeFixture()
    const owner = makeOwner()
    const token = previewToken(await fixture.service.preview(owner, requestFor()))
    fixture.payload.resourcePath = 'D:\\Media\\Bookmarks\\replacement.url'

    const result = await fixture.service.commit(owner, { previewToken: token })

    expect(result).toEqual({ ok: false, code: 'PREVIEW_STALE' })
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('re-reads the complete storage binding and never silently follows a changed relative path', async () => {
    const binding = {
      version: 1,
      stableId: 'volume-guid-1',
      identitySource: 'volume-guid',
      identityReliable: true,
      relativePath: 'Media\\Bookmarks\\guide.url',
      entryKind: 'file',
      originalDriveLetter: 'D:',
      volumeLabelHint: 'Fixture Media',
      createdAt: '2026-11-12T00:00:00.000Z',
      updatedAt: '2026-11-12T00:00:00.000Z',
    }
    const fixture = makeFixture({ payload: {
      id: 'resource-1',
      resourceType: 'website',
      resourcePath: fixturePath,
      storageBinding: binding,
    } })
    const owner = makeOwner()
    const token = previewToken(await fixture.service.preview(owner, requestFor()))
    fixture.payload.storageBinding = { ...binding, relativePath: 'Media\\Bookmarks\\replacement.url' }

    const result = await fixture.service.commit(owner, { previewToken: token })

    expect(result).toEqual({ ok: false, code: 'PREVIEW_STALE' })
    expect(fixture.resolver.resolveCandidatePath).toHaveBeenCalledTimes(2)
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rejects a missing row after preview', async () => {
    const fixture = makeFixture()
    const owner = makeOwner()
    const token = previewToken(await fixture.service.preview(owner, requestFor()))
    fixture.db.setCurrentRow(null)

    const result = await fixture.service.commit(owner, { previewToken: token })

    expect(result).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' })
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rechecks the path for reparse points immediately before commit', async () => {
    const fixture = makeFixture({
      inspectPath: (_filePath, callIndex) => callIndex === 0
        ? { ok: true, path: fixturePath, size: 37, identity: makeIdentity() }
        : { ok: false, code: 'REPARSE_POINT' },
    })
    const owner = makeOwner()
    const token = previewToken(await fixture.service.preview(owner, requestFor()))

    const result = await fixture.service.commit(owner, { previewToken: token })

    expect(result).toEqual({ ok: false, code: 'REPARSE_POINT' })
    expect(fixture.filesystem.inspectPath).toHaveBeenCalledTimes(2)
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rejects a directory that conflicts with a persisted file binding', async () => {
    const fileBinding = makeStorageBinding('file', 'Media\\Bookmarks\\guide.url')
    const fixture = makeFixture({
      payload: {
        id: 'resource-1',
        resourceType: 'manga',
        resourcePath: fixturePath,
        storageBinding: fileBinding,
      },
      inspectPath: filePath => ({ ok: false, code: 'DIRECTORY_TARGET', path: filePath }),
    })

    const result = await fixture.service.preview(makeOwner(), requestFor('manga'))

    expect(result).toEqual({ ok: false, code: 'BINDING_KIND_MISMATCH' })
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('revalidates the full directory manifest and commits one top-level directory target', async () => {
    const directoryPath = 'D:\\Media\\Collections\\comic'
    const fixture = makeFixture({
      payload: {
        id: 'resource-1',
        resourceType: 'manga',
        resourcePath: directoryPath,
        storageBinding: makeStorageBinding('directory'),
      },
      inspectDirectory: filePath => makeDirectoryInspection(filePath),
    })
    const owner = makeOwner()
    const preview = await fixture.service.preview(owner, requestFor('manga'))

    expect(preview).toMatchObject({
      ok: true,
      targetPath: directoryPath,
      targetKind: 'directory',
      count: 1,
      fileCount: 1,
      sizeBytes: 37,
    })
    expect(fixture.filesystem.inspectPath).not.toHaveBeenCalled()
    expect(fixture.directoryFilesystem.inspectDirectory).toHaveBeenCalledWith(directoryPath)
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
    expect(fixture.db.writeResource).not.toHaveBeenCalled()

    const committed = await fixture.service.commit(owner, { previewToken: previewToken(preview) })

    expect(committed).toMatchObject({
      ok: true,
      targetPath: directoryPath,
      targetKind: 'directory',
      count: 1,
      fileCount: 1,
      sizeBytes: 37,
    })
    expect(fixture.directoryFilesystem.inspectDirectory).toHaveBeenCalledTimes(2)
    expect(fixture.shell.trashItem).toHaveBeenCalledTimes(1)
    expect(fixture.shell.trashItem).toHaveBeenCalledWith(directoryPath)
  })

  it('allows changed ancestor metadata when preview and commit retain the same directory identities', async () => {
    const fixture = makeDirectoryFixture((filePath, callIndex) => {
      const inspection = makeDirectoryInspection(filePath)
      if (callIndex === 1) {
        const parent = inspection.parentChain[inspection.parentChain.length - 1].identity
        Object.assign(parent, { size: '2049', mtimeNs: '2000', ctimeNs: '1900', nlink: '3' })
      }
      return inspection
    })
    const owner = makeOwner()
    const preview = await fixture.service.preview(owner, requestFor('manga'))
    expect(preview).toMatchObject({ ok: true, targetKind: 'directory' })

    const result = await fixture.service.commit(owner, { previewToken: previewToken(preview) })

    expect(result).toMatchObject({ ok: true, targetKind: 'directory' })
    expect(fixture.directoryFilesystem.inspectDirectory).toHaveBeenCalledTimes(2)
    expect(fixture.shell.trashItem).toHaveBeenCalledOnce()
    expect(fixture.shell.trashItem).toHaveBeenCalledWith('D:\\Media\\Collections\\comic')
  })

  it.each(['path', 'dev', 'ino'])('rejects a changed ancestor %s between preview and commit', async field => {
    const fixture = makeDirectoryFixture((filePath, callIndex) => {
      const inspection = makeDirectoryInspection(filePath)
      if (callIndex === 1) {
        const parent = inspection.parentChain[inspection.parentChain.length - 1]
        if (field === 'path') parent.path = 'D:\\Media\\Replaced'
        if (field === 'dev') parent.identity.dev = 'replaced-volume'
        if (field === 'ino') parent.identity.ino = 'replaced-ancestor'
      }
      return inspection
    })
    const owner = makeOwner()
    const preview = await fixture.service.preview(owner, requestFor('manga'))
    expect(preview).toMatchObject({ ok: true, targetKind: 'directory' })

    const result = await fixture.service.commit(owner, { previewToken: previewToken(preview) })

    expect(result).toEqual({ ok: false, code: 'PREVIEW_STALE' })
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it.each(['target', 'child directory', 'child file'])('rejects changed %s metadata between preview and commit', async entry => {
    const fixture = makeDirectoryFixture((filePath, callIndex) => {
      const inspection = makeDirectoryInspection(filePath)
      if (callIndex === 1) {
        if (entry === 'target') inspection.rootIdentity.ctimeNs = '1900'
        if (entry === 'child directory') inspection.manifest[0].ctimeNs = '1900'
        if (entry === 'child file') inspection.manifest[1].ctimeNs = '1900'
      }
      return inspection
    })
    const owner = makeOwner()
    const preview = await fixture.service.preview(owner, requestFor('manga'))
    expect(preview).toMatchObject({ ok: true, targetKind: 'directory' })

    const result = await fixture.service.commit(owner, { previewToken: previewToken(preview) })

    expect(result).toEqual({ ok: false, code: 'PREVIEW_STALE' })
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rejects a reparse point reported by the directory inspector before commit', async () => {
    const fixture = makeDirectoryFixture((filePath, callIndex) => callIndex === 0
      ? makeDirectoryInspection(filePath)
      : { ok: false, code: 'REPARSE_POINT' })
    const owner = makeOwner()
    const preview = await fixture.service.preview(owner, requestFor('manga'))
    expect(preview).toMatchObject({ ok: true, targetKind: 'directory' })

    const result = await fixture.service.commit(owner, { previewToken: previewToken(preview) })

    expect(result).toEqual({ ok: false, code: 'REPARSE_POINT' })
    expect(fixture.directoryFilesystem.inspectDirectory).toHaveBeenCalledTimes(2)
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('switches an unbound directory-capable resource only after the regular inspector affirms a directory', async () => {
    const directoryPath = 'D:\\Media\\Collections\\comic'
    const fixture = makeFixture({
      payload: {
        id: 'resource-1',
        resourceType: 'manga',
        resourcePath: directoryPath,
        storageBinding: null,
      },
      inspectPath: filePath => ({ ok: false, code: 'DIRECTORY_TARGET', path: filePath }),
      inspectDirectory: filePath => makeDirectoryInspection(filePath),
    })

    const result = await fixture.service.preview(makeOwner(), requestFor('manga'))

    expect(result).toMatchObject({ ok: true, targetKind: 'directory', count: 1, fileCount: 1, sizeBytes: 37 })
    expect(fixture.filesystem.inspectPath).toHaveBeenCalledWith(directoryPath)
    expect(fixture.directoryFilesystem.inspectDirectory).toHaveBeenCalledWith(directoryPath)
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it.each(['audioFolder', 'videoFolder'])('admits persisted %s rows as directories and rejects file targets', async resourceType => {
    const directoryPath = 'D:\\Media\\Collections\\comic'
    const directory = makeFixture({
      payload: {
        id: 'resource-1',
        resourceType,
        resourcePath: directoryPath,
        storageBinding: makeStorageBinding('directory'),
      },
      inspectDirectory: filePath => makeDirectoryInspection(filePath),
    })
    const file = makeFixture({ payload: {
      id: 'resource-1',
      resourceType,
      resourcePath: fixturePath,
      storageBinding: null,
    } })

    const directoryPreview = await directory.service.preview(makeOwner(), requestFor(resourceType))
    const fileResult = await file.service.preview(makeOwner(), requestFor(resourceType))

    expect(directoryPreview).toMatchObject({ ok: true, targetKind: 'directory', count: 1 })
    expect(fileResult).toEqual({ ok: false, code: 'DIRECTORY_REQUIRED' })
    expect(file.directoryFilesystem.inspectDirectory).not.toHaveBeenCalled()
    expect(directory.shell.trashItem).not.toHaveBeenCalled()
    expect(file.shell.trashItem).not.toHaveBeenCalled()
  })

  it('keeps CBZ-style manga files on the existing file preview shape', async () => {
    const fixture = makeFixture({ payload: {
      id: 'resource-1',
      resourceType: 'manga',
      resourcePath: fixturePath,
      storageBinding: null,
    } })

    const result = await fixture.service.preview(makeOwner(), requestFor('manga'))

    expect(result).toMatchObject({ ok: true, targetPath: fixturePath, count: 1, sizeBytes: 37 })
    expect(result).not.toHaveProperty('targetKind')
    expect(result).not.toHaveProperty('fileCount')
    expect(fixture.directoryFilesystem.inspectDirectory).not.toHaveBeenCalled()
  })

  it('rejects website directories without invoking the directory inspector', async () => {
    const directoryPath = 'D:\\Media\\Collections\\websites'
    const fixture = makeFixture({
      payload: {
        id: 'resource-1',
        resourceType: 'website',
        resourcePath: directoryPath,
        storageBinding: null,
      },
      inspectPath: filePath => ({ ok: false, code: 'DIRECTORY_TARGET', path: filePath }),
    })

    const result = await fixture.service.preview(makeOwner(), requestFor())

    expect(result).toEqual({ ok: false, code: 'DIRECTORY_UNSUPPORTED' })
    expect(fixture.directoryFilesystem.inspectDirectory).not.toHaveBeenCalled()
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rejects directory manifests that changed after preview', async () => {
    const directoryPath = 'D:\\Media\\Collections\\comic'
    const fixture = makeFixture({
      payload: {
        id: 'resource-1',
        resourceType: 'manga',
        resourcePath: directoryPath,
        storageBinding: makeStorageBinding('directory'),
      },
      inspectDirectory: (filePath, callIndex) => {
        const inspection = makeDirectoryInspection(filePath)
        if (callIndex === 1) inspection.manifest[1].ino = 'replaced-file'
        return inspection
      },
    })
    const owner = makeOwner()
    const preview = await fixture.service.preview(owner, requestFor('manga'))

    const result = await fixture.service.commit(owner, { previewToken: previewToken(preview) })

    expect(result).toEqual({ ok: false, code: 'PREVIEW_STALE' })
    expect(fixture.directoryFilesystem.inspectDirectory).toHaveBeenCalledTimes(2)
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rechecks token expiry after a directory walk before OS handoff', async () => {
    let time = 1_000
    const directoryPath = 'D:\\Media\\Collections\\comic'
    const fixture = makeFixture({
      payload: {
        id: 'resource-1',
        resourceType: 'manga',
        resourcePath: directoryPath,
        storageBinding: makeStorageBinding('directory'),
      },
      now: () => time,
      previewTtlMs: 100,
      inspectDirectory: (filePath, callIndex) => {
        if (callIndex === 1) time = 1_200
        return makeDirectoryInspection(filePath)
      },
    })
    const owner = makeOwner()
    const preview = await fixture.service.preview(owner, requestFor('manga'))
    time = 1_050

    const result = await fixture.service.commit(owner, { previewToken: previewToken(preview) })

    expect(result).toEqual({ ok: false, code: 'TOKEN_EXPIRED' })
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('does not mint a partial preview when the directory inspector hits a finite limit', async () => {
    const directoryPath = 'D:\\Media\\Collections\\comic'
    const fixture = makeFixture({
      payload: {
        id: 'resource-1',
        resourceType: 'manga',
        resourcePath: directoryPath,
        storageBinding: makeStorageBinding('directory'),
      },
      inspectDirectory: filePath => ({ ok: false, code: 'DIRECTORY_SCAN_LIMIT', path: filePath }),
    })

    const result = await fixture.service.preview(makeOwner(), requestFor('manga'))

    expect(result).toEqual({ ok: false, code: 'DIRECTORY_SCAN_LIMIT' })
    expect(result).not.toHaveProperty('previewToken')
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rejects a directory ancestor of protected data before walking children', async () => {
    const directoryPath = 'D:\\Media'
    const fixture = makeFixture({
      payload: {
        id: 'resource-1',
        resourceType: 'manga',
        resourcePath: directoryPath,
        storageBinding: makeStorageBinding('directory', 'Media'),
      },
      getProtectedRoots: () => ['D:\\Media\\SaveData'],
    })

    const result = await fixture.service.preview(makeOwner(), requestFor('manga'))

    expect(result).toEqual({ ok: false, code: 'PROTECTED_PATH' })
    expect(fixture.directoryFilesystem.inspectDirectory).not.toHaveBeenCalled()
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('preserves the canonical audio versus AudioFolder identity boundary', async () => {
    const fixture = makeFixture({ payload: {
      id: 'resource-1',
      resourceType: 'audioFolder',
      resourcePath: fixturePath,
      storageBinding: null,
    } })

    const result = await fixture.service.preview(makeOwner(), requestFor('audio'))

    expect(result).toEqual({ ok: false, code: 'RESOURCE_TYPE_MISMATCH' })
    expect(fixture.volume.listStorageVolumes).not.toHaveBeenCalled()
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rejects an HTTP website URL as a physical file target', async () => {
    const fixture = makeFixture({ payload: {
      id: 'resource-1',
      resourceType: 'website',
      resourcePath: 'https://example.invalid/',
      storageBinding: null,
    } })

    const result = await fixture.service.preview(makeOwner(), requestFor())

    expect(result).toEqual({ ok: false, code: 'LOCAL_FILE_REQUIRED' })
    expect(fixture.volume.listStorageVolumes).not.toHaveBeenCalled()
    expect(fixture.filesystem.inspectPath).not.toHaveBeenCalled()
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it.each([
    ['UNC path', '\\\\server\\share\\guide.url', 'LOCAL_FILE_REQUIRED'],
    ['device path', '\\\\?\\D:\\Media\\guide.url', 'LOCAL_FILE_REQUIRED'],
    ['alternate data stream', 'D:\\Media\\guide.url:metadata', 'PATH_INVALID'],
    ['volume root', 'D:\\', 'VOLUME_ROOT'],
  ])('rejects %s before enumerating volumes', async (_label, resourcePath, expectedCode) => {
    const fixture = makeFixture({ payload: {
      id: 'resource-1',
      resourceType: 'website',
      resourcePath,
      storageBinding: null,
    } })

    const result = await fixture.service.preview(makeOwner(), requestFor())

    expect(result).toEqual({ ok: false, code: expectedCode })
    expect(fixture.volume.listStorageVolumes).not.toHaveBeenCalled()
    expect(fixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rejects an ambiguous or unreliable current volume', async () => {
    const duplicateVolume = makeVolume({ stableId: 'volume-guid-2', driveLetters: ['D:'] })
    const ambiguous = makeFixture({ volumes: [makeVolume(), duplicateVolume] })
    const unreliable = makeFixture({ volumes: [makeVolume({ identityReliable: false })] })

    const ambiguousResult = await ambiguous.service.preview(makeOwner(), requestFor())
    const unreliableResult = await unreliable.service.preview(makeOwner(), requestFor())

    expect(ambiguousResult).toEqual({ ok: false, code: 'VOLUME_NOT_UNIQUE' })
    expect(unreliableResult).toEqual({ ok: false, code: 'VOLUME_UNRELIABLE' })
    expect(ambiguous.shell.trashItem).not.toHaveBeenCalled()
    expect(unreliable.shell.trashItem).not.toHaveBeenCalled()
  })

  it('rejects website directory bindings and protected application targets', async () => {
    const directoryBinding = {
      version: 1,
      stableId: 'volume-guid-1',
      identitySource: 'volume-guid',
      identityReliable: true,
      relativePath: 'Media\\Collection',
      entryKind: 'directory',
      originalDriveLetter: 'D:',
      volumeLabelHint: 'Fixture Media',
      createdAt: '2026-11-12T00:00:00.000Z',
      updatedAt: '2026-11-12T00:00:00.000Z',
    }
    const directory = makeFixture({ payload: {
      id: 'resource-1',
      resourceType: 'website',
      resourcePath: fixturePath,
      storageBinding: directoryBinding,
    } })
    const protectedPath = 'C:\\App\\unpacked\\resource.exe'
    const protectedFixture = makeFixture({
      resolveCandidatePath: () => ({ success: true, status: 'AVAILABLE', resolvedPath: protectedPath }),
      getProtectedRoots: () => ['C:\\App'],
    })

    const directoryResult = await directory.service.preview(makeOwner(), requestFor())
    const protectedResult = await protectedFixture.service.preview(makeOwner(), requestFor())

    expect(directoryResult).toEqual({ ok: false, code: 'DIRECTORY_UNSUPPORTED' })
    expect(directory.resolver.resolveCandidatePath).not.toHaveBeenCalled()
    expect(directory.directoryFilesystem.inspectDirectory).not.toHaveBeenCalled()
    expect(protectedResult).toEqual({ ok: false, code: 'PROTECTED_PATH' })
    expect(protectedFixture.filesystem.inspectPath).not.toHaveBeenCalled()
    expect(protectedFixture.shell.trashItem).not.toHaveBeenCalled()
  })

  it('returns a stable failure when Electron refuses to move the file to Trash and has no permanent-delete fallback', async () => {
    const fixture = makeFixture({ trashItem: () => { throw new Error('OS rejected operation') } })
    const owner = makeOwner()
    const token = previewToken(await fixture.service.preview(owner, requestFor()))

    const result = await fixture.service.commit(owner, { previewToken: token })

    expect(result).toEqual({ ok: false, code: 'TRASH_FAILED' })
    expect(fixture.shell.trashItem).toHaveBeenCalledTimes(1)
    expect(fixture.payload.resourcePath).toBe(fixturePath)
  })

  it('registers only the exact preview and commit contracts for main and folder roles', async () => {
    const fixture = makeFixture()
    type IpcHandler = (...args: unknown[]) => unknown
    const registrations: Array<{ channel: string; handler: IpcHandler; options: Record<string, unknown> }> = []
    const ipcMain = {
      handle(channel: string, handler: IpcHandler, options?: Record<string, unknown>) {
        registrations.push({ channel, handler, options: options ?? {} })
      },
    }
    const secureHandle = vi.fn((
      target: typeof ipcMain,
      channel: string,
      handler: IpcHandler,
      options?: Record<string, unknown>,
    ) => {
      target.handle(channel, handler, options)
    })

    registerResourceTrashIpcHandlers(ipcMain, { service: fixture.service, secureHandle })

    expect(registrations.map(item => item.channel)).toEqual([PREVIEW_CHANNEL, COMMIT_CHANNEL])
    expect(secureHandle).toHaveBeenCalledTimes(2)
    expect(secureHandle.mock.calls.map(call => call[3])).toEqual([
      { allowedRoles: ['main', 'folder'] },
      { allowedRoles: ['main', 'folder'] },
    ])
    const extraArgument = await registrations[0].handler(makeOwner(), requestFor(), 'unexpected')
    expect(extraArgument).toEqual({ ok: false, code: 'INVALID_ARGUMENT' })
  })
})
