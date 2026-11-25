import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../../configs/batchImportResourceMap'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { executeActionHandler, type ActionHandlerContext } from '../../utils/ResourceActionHandlers'
import { getInsertDriveDialogCoordinator, resetCoordinatorForTest } from '../../services/InsertDriveDialogCoordinator'
import { registerInsertDriveDialog, unregisterInsertDriveDialog } from '../../services/dialogRegistry'

type OwnedApi = {
  resolveResourcePath: ReturnType<typeof vi.fn>
  openResourceWith: ReturnType<typeof vi.fn>
  openExternal: ReturnType<typeof vi.fn>
  openVideoWindow: ReturnType<typeof vi.fn>
}

let api: OwnedApi
let previousElectronApi: unknown

function makeResource(typeKey: 'Website' | 'Manga' | 'SingleImage' | 'Video', id: string, overrides: Record<string, unknown> = {}): BaseResources {
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[typeKey]
  if (!descriptor) throw new Error(`Missing production resource descriptor: ${typeKey}`)
  return descriptor.resourceClass.fromJSON({
    id,
    name: `QA-${typeKey}-${id}`,
    resourceType: descriptor.resourceTypeValue,
    resourcePath: `C:\\QA\\${id}`,
    storageBinding: null,
    visitedSessions: [],
    ...overrides,
  }) as BaseResources
}

function makeContext(overrides: Record<string, unknown> = {}): ActionHandlerContext {
  return {
    isElectronEnvironment: true,
    isCurrent: () => true,
    updateResource: vi.fn(async () => undefined),
    recordResourceOpenVisit: vi.fn(async () => undefined),
    ...overrides,
  } as unknown as ActionHandlerContext
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  previousElectronApi = (window as any).electronAPI
  resetCoordinatorForTest()
  api = {
    resolveResourcePath: vi.fn(async (_binding: unknown, path?: string) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: path ? `R:\\resolved\\${path.split(/[\\/]/).pop()}` : null,
      binding: null,
    })),
    openResourceWith: vi.fn(async () => ({ success: true, disposition: 'external', mode: 'system' })),
    openExternal: vi.fn(async () => ({ success: true })),
    openVideoWindow: vi.fn(async () => ({ success: true })),
  }
  Object.assign(window, { electronAPI: api })
})

afterEach(() => {
  unregisterInsertDriveDialog()
  resetCoordinatorForTest()
  if (previousElectronApi === undefined) Reflect.deleteProperty(window, 'electronAPI')
  else Object.assign(window, { electronAPI: previousElectronApi })
  vi.restoreAllMocks()
})

describe('resource-open-with actual action handlers', () => {
  it('website waits for K ACK before recording one visit and carries the one-time choice', async () => {
    const website = makeResource('Website', 'open-with-site', {
      resourcePath: 'https://owned.test/path?q=one',
      openWith: { mode: 'program', programId: 'browser-owned' },
    })
    const pending = deferred<{ success: true; disposition: 'external'; mode: 'system' }>()
    const order: string[] = []
    api.openResourceWith.mockImplementationOnce(async (request: unknown) => {
      order.push('K request')
      expect(request).toEqual({
        kind: 'website',
        target: 'https://owned.test/path?q=one',
        resourceChoice: { mode: 'program', programId: 'browser-owned' },
        temporaryChoice: { mode: 'system' },
      })
      return pending.promise
    })
    const context = makeContext({
      temporaryChoice: { mode: 'system' },
      recordResourceOpenVisit: vi.fn(async () => { order.push('visit') }),
    })

    const action = executeActionHandler(website, context)
    await vi.waitFor(() => expect(api.openResourceWith).toHaveBeenCalledTimes(1))
    expect(context.recordResourceOpenVisit).not.toHaveBeenCalled()
    expect(api.resolveResourcePath).not.toHaveBeenCalled()

    pending.resolve({ success: true, disposition: 'external', mode: 'system' })
    await expect(action).resolves.toEqual({ ok: true, action: 'open' })
    expect(order).toEqual(['K request', 'visit'])
    expect(context.recordResourceOpenVisit).toHaveBeenCalledTimes(1)
  })

  it('a stale website ACK does not write a visit or report a successful open', async () => {
    const website = makeResource('Website', 'stale-open-with-site', { resourcePath: 'https://owned.test/stale' })
    const pending = deferred<{ success: true; disposition: 'external'; mode: 'program' }>()
    let current = true
    api.openResourceWith.mockImplementationOnce(() => pending.promise)
    const context = makeContext({
      isCurrent: () => current,
      recordResourceOpenVisit: vi.fn(async () => undefined),
    })

    const action = executeActionHandler(website, context)
    await vi.waitFor(() => expect(api.openResourceWith).toHaveBeenCalledTimes(1))
    current = false
    pending.resolve({ success: true, disposition: 'external', mode: 'program' })

    await expect(action).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(context.recordResourceOpenVisit).not.toHaveBeenCalled()
  })

  it('internal manga reaches the real viewer commit before visit statistics', async () => {
    const manga = makeResource('Manga', 'internal-manga')
    api.openResourceWith.mockResolvedValueOnce({ success: true, disposition: 'internal' })
    const order: string[] = []
    const lease = { generation: 3, identity: 'manga:internal-manga' } as any
    const context = makeContext({
      setCurrentAlbum: vi.fn(() => order.push('set album')),
      setCurrentPageIndex: vi.fn(() => order.push('reset page')),
      clearPages: vi.fn(() => order.push('clear pages')),
      loadAlbumPages: vi.fn(async (resolvedPath: string) => {
        order.push(`load ${resolvedPath}`)
        return { ok: true, pageCount: 1, pages: ['owned'], lease }
      }),
      commitComicOpen: vi.fn(() => { order.push('viewer commit'); return true }),
      updateViewInfo: vi.fn(async (_resource: unknown, receivedLease: unknown) => {
        expect(receivedLease).toBe(lease)
        order.push('visit after commit')
      }),
    })

    await expect(executeActionHandler(manga, context)).resolves.toEqual({ ok: true, action: 'read' })
    expect(api.openResourceWith).toHaveBeenCalledWith({
      kind: 'manga', target: 'R:\\resolved\\internal-manga', resourceChoice: null,
    })
    expect(order.indexOf('viewer commit')).toBeLessThan(order.indexOf('visit after commit'))
    expect(context.commitComicOpen).toHaveBeenCalledTimes(1)
    expect(context.updateViewInfo).toHaveBeenCalledTimes(1)
    expect(context.recordResourceOpenVisit).not.toHaveBeenCalled()
  })

  it('does not reset the viewer when the owner changes after K returns but before the viewer starts', async () => {
    const manga = makeResource('Manga', 'stale-before-viewer')
    api.openResourceWith.mockResolvedValueOnce({ success: true, disposition: 'internal' })
    const isCurrent = vi.fn()
      .mockReturnValueOnce(true)  // guarded action enters its handler
      .mockReturnValueOnce(true)  // K request starts
      .mockReturnValueOnce(true)  // K acknowledges
      .mockReturnValueOnce(false) // owner changes before the handler resumes
    const context = makeContext({
      isCurrent,
      setCurrentAlbum: vi.fn(),
      setCurrentPageIndex: vi.fn(),
      clearPages: vi.fn(),
      loadAlbumPages: vi.fn(),
      commitComicOpen: vi.fn(() => true),
      updateViewInfo: vi.fn(async () => undefined),
    })

    await expect(executeActionHandler(manga, context)).resolves.toEqual({
      ok: false,
      code: 'RESOURCE_SCOPE_CHANGED',
    })
    expect(isCurrent).toHaveBeenCalledTimes(4)
    expect(context.setCurrentAlbum).not.toHaveBeenCalled()
    expect(context.setCurrentPageIndex).not.toHaveBeenCalled()
    expect(context.clearPages).not.toHaveBeenCalled()
    expect(context.loadAlbumPages).not.toHaveBeenCalled()
    expect(context.commitComicOpen).not.toHaveBeenCalled()
    expect(context.updateViewInfo).not.toHaveBeenCalled()
  })

  it('does not commit or clear a newer viewer lease when an older album load returns late', async () => {
    api.openResourceWith.mockResolvedValueOnce({ success: true, disposition: 'internal' })
    const mangaA = makeResource('Manga', 'late-album-A')
    const mangaB = makeResource('Manga', 'current-album-B')
    const staleLease = { generation: 4, identity: 'manga:late-album-A' } as any
    const currentLease = { generation: 5, identity: 'manga:current-album-B' } as any
    const pending = deferred<any>()
    let current = true
    let viewerOwner = ''
    const commitComicOpen = vi.fn((lease: unknown) => {
      if (lease === currentLease) viewerOwner = 'B'
      return lease === currentLease
    })
    const context = makeContext({
      isCurrent: () => current,
      setCurrentAlbum: vi.fn((album: BaseResources) => {
        viewerOwner = String(BaseResources.extractPrimitiveValue(album.id))
      }),
      setCurrentPageIndex: vi.fn(),
      clearPages: vi.fn(() => { viewerOwner = 'cleared' }),
      loadAlbumPages: vi.fn(() => pending.promise),
      commitComicOpen,
      updateViewInfo: vi.fn(async () => undefined),
    })

    const actionA = executeActionHandler(mangaA, context)
    await vi.waitFor(() => expect(context.loadAlbumPages).toHaveBeenCalledTimes(1))

    current = false
    context.setCurrentAlbum?.(mangaB)
    context.clearPages?.()
    context.commitComicOpen?.(currentLease)
    expect(viewerOwner).toBe('B')

    pending.resolve({ ok: true, pageCount: 1, pages: ['stale A'], lease: staleLease })

    await expect(actionA).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(viewerOwner).toBe('B')
    expect(commitComicOpen).toHaveBeenCalledTimes(1)
    expect(commitComicOpen).toHaveBeenCalledWith(currentLease)
    expect(context.updateViewInfo).not.toHaveBeenCalled()
  })

  it('external single-image selection skips the internal viewer and records only after K ACK', async () => {
    const image = makeResource('SingleImage', 'external-single-image', {
      openWith: { mode: 'program', programId: 'image-owned' },
    })
    const pending = deferred<{ success: true; disposition: 'external'; mode: 'program' }>()
    const order: string[] = []
    api.openResourceWith.mockImplementationOnce(async () => { order.push('K request'); return pending.promise })
    const context = makeContext({
      temporaryChoice: { mode: 'program', programId: 'image-temporary' },
      setCurrentAlbum: vi.fn(),
      clearPages: vi.fn(),
      loadAlbumPages: vi.fn(),
      commitComicOpen: vi.fn(),
      updateViewInfo: vi.fn(),
      recordResourceOpenVisit: vi.fn(async () => { order.push('visit') }),
    })

    const action = executeActionHandler(image, context)
    await vi.waitFor(() => expect(api.openResourceWith).toHaveBeenCalledTimes(1))
    expect(api.openResourceWith).toHaveBeenCalledWith({
      kind: 'singleImage',
      target: 'R:\\resolved\\external-single-image',
      resourceChoice: { mode: 'program', programId: 'image-owned' },
      temporaryChoice: { mode: 'program', programId: 'image-temporary' },
    })
    expect(context.commitComicOpen).not.toHaveBeenCalled()
    expect(context.recordResourceOpenVisit).not.toHaveBeenCalled()

    pending.resolve({ success: true, disposition: 'external', mode: 'program' })
    await expect(action).resolves.toEqual({ ok: true, action: 'read' })
    expect(context.recordResourceOpenVisit).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['K request', 'visit'])
  })

  it('internal disposition alone cannot claim a video viewer commit', async () => {
    const video = makeResource('Video', 'internal-video')
    api.openResourceWith.mockResolvedValueOnce({ success: true, disposition: 'internal' })
    api.openVideoWindow.mockResolvedValueOnce({ success: false, error: 'hidden detail' })
    const context = makeContext({ recordResourceOpenVisit: vi.fn(async () => undefined) })

    await expect(executeActionHandler(video, context)).resolves.toEqual({ ok: false, code: 'OPEN_WITH_DISPATCH_FAILED' })
    expect(api.openVideoWindow).toHaveBeenCalledTimes(1)
    expect(api.openVideoWindow).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ resourceId: 'internal-video' }),
    )
    expect(context.recordResourceOpenVisit).not.toHaveBeenCalled()
    expect(api.openExternal).not.toHaveBeenCalled()
  })

  it('rejects an unknown nested openWith value without recursively treating it as a valid choice', async () => {
    const video = makeResource('Video', 'unknown-nested-open-with', {
      openWith: { version: 2, value: { mode: 'system' } },
    })
    const context = makeContext({ recordResourceOpenVisit: vi.fn(async () => undefined) })

    await expect(executeActionHandler(video, context)).resolves.toEqual({
      ok: false,
      code: 'OPEN_WITH_INVALID_CHOICE',
    })
    expect(api.openResourceWith).not.toHaveBeenCalled()
    expect(api.openVideoWindow).not.toHaveBeenCalled()
    expect(context.recordResourceOpenVisit).not.toHaveBeenCalled()
  })

  it('lets an explicit one-time choice override a malformed saved value without repairing it', async () => {
    const video = makeResource('Video', 'temporary-over-invalid-open-with', {
      openWith: { version: 2, value: { mode: 'system' } },
    })
    const context = makeContext({
      temporaryChoice: { mode: 'system' },
      recordResourceOpenVisit: vi.fn(async () => undefined),
    })

    await expect(executeActionHandler(video, context)).resolves.toEqual({ ok: true, action: 'play' })
    expect(api.openResourceWith).toHaveBeenCalledWith({
      kind: 'video',
      target: 'R:\\resolved\\temporary-over-invalid-open-with',
      resourceChoice: null,
      temporaryChoice: { mode: 'system' },
    })
    expect((video as any).openWith.value).toEqual({ version: 2, value: { mode: 'system' } })
    expect(context.recordResourceOpenVisit).toHaveBeenCalledTimes(1)
  })

  it('a shared guarded waiter whose callback did not run is not a second successful video action', async () => {
    const binding = {
      version: 1,
      stableId: 'owned-video-drive',
      identitySource: 'volume-guid',
      identityReliable: true,
      relativePath: 'library/owned.mp4',
      entryKind: 'file',
      originalDriveLetter: 'D:',
      volumeLabelHint: 'Owned fixture',
      createdAt: '2026-10-31T00:00:00.000Z',
      updatedAt: '2026-10-31T00:00:00.000Z',
    }
    const video = makeResource('Video', 'shared-video-action', { storageBinding: binding })
    const pathResults = [
      { success: true, status: 'DRIVE_NOT_CONNECTED', binding },
      { success: true, status: 'DRIVE_NOT_CONNECTED', binding },
      { success: true, status: 'AVAILABLE', resolvedPath: 'R:\\resolved\\shared-video.mp4', binding },
    ]
    api.resolveResourcePath.mockImplementation(async () => pathResults.shift() ?? {
      success: true, status: 'AVAILABLE', resolvedPath: 'R:\\resolved\\shared-video.mp4', binding,
    })
    let dialogRequest: { operationId: string } | null = null
    registerInsertDriveDialog({ show: options => { dialogRequest = options } })
    const firstVisits = vi.fn(async () => undefined)
    const secondVisits = vi.fn(async () => undefined)
    const firstContext = makeContext({ temporaryChoice: { mode: 'system' }, recordResourceOpenVisit: firstVisits })
    const secondContext = makeContext({
      temporaryChoice: { mode: 'program', programId: 'different-choice' },
      recordResourceOpenVisit: secondVisits,
    })

    const first = executeActionHandler(video, firstContext)
    await vi.waitFor(() => expect(dialogRequest).toBeTruthy())
    const second = executeActionHandler(video, secondContext)
    await vi.waitFor(() => expect(api.resolveResourcePath).toHaveBeenCalledTimes(2))
    getInsertDriveDialogCoordinator().resolveFound(dialogRequest!.operationId)
    const [firstResult, secondResult] = await Promise.all([first, second])

    expect(firstResult).toEqual({ ok: true, action: 'play' })
    expect(secondResult).toEqual({ ok: false, code: 'ACTION_NOT_EXECUTED' })
    expect(api.openResourceWith).toHaveBeenCalledTimes(1)
    expect(api.openResourceWith).toHaveBeenCalledWith({
      kind: 'video',
      target: 'R:\\resolved\\shared-video.mp4',
      resourceChoice: null,
      temporaryChoice: { mode: 'system' },
    })
    expect(firstVisits).toHaveBeenCalledTimes(1)
    expect(secondVisits).not.toHaveBeenCalled()
  })
})
