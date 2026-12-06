import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportCandidate } from '../types/batch-import'
import { __resetCoordinatorForTest, useBatchImportCoordinator, type ResourcePageImportContext } from '../composables/useBatchImportCoordinator'

function candidate(path: string, resourceType: string, extension: string): ImportCandidate {
  return {
    absolutePath: path,
    relativePath: path.split(/[\\/]/).pop() || path,
    kind: 'file',
    name: path.split(/[\\/]/).pop() || path,
    extension,
    suggestedResourceType: null,
    classifiedResourceType: resourceType as ImportCandidate['classifiedResourceType'],
    warning: null,
  }
}

function makeContext(pageId: string, resourceType: string, onImported = vi.fn()) {
  return {
    pageId,
    resourceType,
    existingItems: { value: [] },
    saveData: vi.fn().mockResolvedValue(undefined),
    notify: { toast: vi.fn() },
    onImported,
  } satisfies ResourcePageImportContext
}

beforeEach(() => __resetCoordinatorForTest())
afterEach(() => {
  __resetCoordinatorForTest()
  delete (window as { electronAPI?: unknown }).electronAPI
})

describe('smart multi-type batch import coordinator', () => {
  it('replaces the global target chooser, marks duplicates before publishing, and confirms with an empty cross-drive root', async () => {
    const duplicate = candidate('D:\\library\\already.exe', 'Game', '.exe')
    const game = candidate('D:\\new\\game.exe', 'Game', '.exe')
    const video = candidate('E:\\clips\\movie.mp4', 'Video', '.mp4')
    const candidates = [duplicate, game, video]
    const pageLookups: string[] = []
    const api = {
      importScanSelectedSources: vi.fn().mockResolvedValue({ success: true, candidates, warnings: [], rootPath: '' }),
      sqliteGetPageData: vi.fn(async (pageId: string) => {
        pageLookups.push(pageId)
        return { ok: true, data: pageId === 'games' ? [{ resourcePath: 'D:\\library\\already.exe' }] : [] }
      }),
      sqliteBatchAddResourcesToPages: vi.fn(async (entries: any[]) => ({ ok: true, count: entries.length })),
      createStorageBindingsBatch: vi.fn(async (paths: string[]) => ({
        success: true,
        data: { results: paths.map(() => ({ success: false, error: { code: 'NO_VOLUME', message: '' } })) },
      })),
      createStorageBinding: vi.fn(),
      categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [
        { id: 'custom-1710000000000-1234abcd', allowedResourceTypes: [] },
      ] } }),
      categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 1 } }),
    }
    Object.assign(window, { electronAPI: api })

    const coordinator = useBatchImportCoordinator()
    const gameReload = vi.fn()
    const videoReload = vi.fn()
    coordinator.registerPageContext('games', makeContext('games', 'Game', gameReload))
    coordinator.registerPageContext('videos', makeContext('videos', 'Video', videoReload))
    expect(await coordinator.openFromGlobal([{ id: 'games', name: '游戏', icon: '', resourceTypes: ['Game'] }])).toBe(true)
    expect(coordinator.state.phase).toBe('selecting-target')

    const opened = await coordinator.openSmartImport({
      source: 'files',
      categoryId: 'custom-1710000000000-1234abcd',
    })
    expect(opened).toBe(true)
    expect(coordinator.state.smartMode).toBe(true)
    expect(coordinator.state.rootPath).toBe('')
    expect(coordinator.state.candidates.map(item => item.duplicateInDB)).toEqual([true, false, false])
    expect(pageLookups).toEqual(['games', 'videos'])

    const summary = await coordinator.confirm(coordinator.state.candidates, [], undefined)
    expect(summary).toMatchObject({ succeeded: 2, duplicate: 1, failed: 0 })
    expect(api.sqliteBatchAddResourcesToPages).toHaveBeenCalledOnce()
    const savedEntries = api.sqliteBatchAddResourcesToPages.mock.calls[0][0]
    expect(savedEntries.map((entry: any) => [entry.pageId, entry.resourceType])).toEqual([
      ['games', 'game'], ['videos', 'movie'],
    ])
    expect(api.createStorageBindingsBatch).toHaveBeenCalledOnce()
    expect(api.createStorageBindingsBatch.mock.calls[0][0]).toEqual(['D:\\new\\game.exe', 'E:\\clips\\movie.mp4'])
    expect(api.categoryMembersApply).toHaveBeenCalledWith({
      members: [
        { resourceType: 'games', resourceId: expect.any(String) },
        { resourceType: 'video', resourceId: expect.any(String) },
      ],
      addCategoryIds: ['custom-1710000000000-1234abcd'],
      removeCategoryIds: [],
    })
    expect(summary?.categoryLinkResult).toEqual({ ok: true, addedCount: 1 })
    expect(gameReload).toHaveBeenCalledOnce()
    expect(videoReload).toHaveBeenCalledOnce()
  })

  it('checks database duplicates only in each candidate destination page for mixed imports', async () => {
    const clipPath = 'D:\\clips\\one.mp4'
    const duplicateVideoPath = 'D:\\clips\\already-in-videos.mp4'
    const clip = candidate(clipPath, 'Video', '.mp4')
    const sql = candidate('D:\\incoming\\extra.sql', 'Other', '.sql')
    const duplicateVideo = candidate(duplicateVideoPath, 'Video', '.mp4')
    let scanCandidates = [clip]
    const pageLookups: string[] = []
    const api = {
      importScanSelectedSources: vi.fn(async () => ({ success: true as const, candidates: scanCandidates, warnings: [], rootPath: '' })),
      sqliteGetPageData: vi.fn(async (pageId: string) => {
        pageLookups.push(pageId)
        const data = pageId === 'other'
          ? [{ resourcePath: clipPath }]
          : pageId === 'videos'
            ? [{ resourcePath: duplicateVideoPath }]
            : []
        return { ok: true, data }
      }),
      sqliteBatchAddResourcesToPages: vi.fn(async (entries: any[]) => ({ ok: true, count: entries.length })),
      createStorageBindingsBatch: vi.fn(async (paths: string[]) => ({
        success: true,
        data: { results: paths.map(() => ({ success: false, error: { code: 'NO_VOLUME', message: '' } })) },
      })),
      createStorageBinding: vi.fn(),
    }
    Object.assign(window, { electronAPI: api })

    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({ source: 'files' })).toBe(true)
    expect(coordinator.state.candidates.map(item => item.duplicateInDB)).toEqual([false])
    const alone = await coordinator.confirm(coordinator.state.candidates, [])
    expect(alone?.items).toContainEqual(expect.objectContaining({ absolutePath: clipPath, status: 'success' }))
    coordinator.close()

    scanCandidates = [clip, sql, duplicateVideo]
    expect(await coordinator.openSmartImport({ source: 'files' })).toBe(true)
    expect(coordinator.state.candidates.map(item => item.duplicateInDB)).toEqual([false, false, true])
    const mixed = await coordinator.confirm(coordinator.state.candidates, [])
    expect(mixed).toMatchObject({ succeeded: 2, duplicate: 1, failed: 0 })
    expect(mixed?.items).toContainEqual(expect.objectContaining({ absolutePath: clipPath, status: 'success' }))
    expect(mixed?.items).toContainEqual(expect.objectContaining({ absolutePath: 'D:\\incoming\\extra.sql', status: 'success' }))
    expect(mixed?.items).toContainEqual(expect.objectContaining({ absolutePath: duplicateVideoPath, status: 'duplicate', reason: 'duplicateInDB' }))
    const savedEntries = api.sqliteBatchAddResourcesToPages.mock.calls[1][0]
    expect(savedEntries.map((entry: any) => [entry.pageId, entry.resourceType])).toEqual([
      ['videos', 'movie'], ['other', 'other'],
    ])
    expect(pageLookups).toEqual(['videos', 'videos', 'videos', 'other', 'videos', 'other'])
  })

  it('retries a smart scan using the frozen source options after a recoverable scan error', async () => {
    const file = candidate('C:\\picked\\book.epub', 'Novel', '.epub')
    const scan = vi.fn()
      .mockResolvedValueOnce({ success: false, code: 'SCAN_FAILED', message: '扫描失败' })
      .mockResolvedValueOnce({ success: true, candidates: [file], warnings: [], rootPath: 'C:\\picked' })
    Object.assign(window, {
      electronAPI: {
        importScanSelectedSources: scan,
        sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        sqliteBatchAddResourcesToPages: vi.fn().mockResolvedValue({ ok: true, count: 1 }),
        createStorageBindingsBatch: vi.fn().mockResolvedValue({ success: true, data: { results: [{ success: false }] } }),
        createStorageBinding: vi.fn(),
      },
    })

    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({ source: 'drop', paths: ['C:\\picked'] })).toBe(false)
    expect(coordinator.state.scanError).toBe('扫描失败')
    expect(await coordinator.retrySmartImport()).toBe(true)
    expect(scan).toHaveBeenCalledTimes(2)
    expect(scan.mock.calls[1][0]).toEqual({ source: 'drop', mode: 'auto', paths: ['C:\\picked'] })
    expect(coordinator.state.candidates).toHaveLength(1)
  })

  it('fills a Manga archive cover through the existing image-entry helpers before atomic persistence', async () => {
    const manga = candidate('F:\\manga\\volume.cbz', 'Manga', '.cbz')
    const saveBatch = vi.fn(async (entries: any[]) => ({ ok: true, count: entries.length }))
    Object.assign(window, {
      electronAPI: {
        importScanSelectedSources: vi.fn().mockResolvedValue({ success: true, candidates: [manga], warnings: [], rootPath: '' }),
        sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        sqliteBatchAddResourcesToPages: saveBatch,
        createStorageBindingsBatch: vi.fn().mockResolvedValue({ success: true, data: { results: [{ success: false }] } }),
        createStorageBinding: vi.fn(),
        listImageFilesInArchive: vi.fn().mockResolvedValue({ success: true, files: ['pages/001.png', 'cover/front.jpg'] }),
      },
    })

    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({ source: 'files' })).toBe(true)
    const summary = await coordinator.confirm(coordinator.state.candidates, [])
    expect(summary?.succeeded).toBe(1)
    const savedManga = saveBatch.mock.calls[0][0][0].resource
    expect(savedManga.coverPath).toBe('archive:///F:/manga/volume.cbz#cover%2Ffront.jpg')
  })

  it('accepts a multi-file source from the global target chooser and applies the selected page policy', async () => {
    const files = [
      candidate('D:\\games\\one.exe', 'Game', '.exe'),
      candidate('E:\\games\\two.swf', 'Game', '.swf'),
    ]
    const scan = vi.fn().mockResolvedValue({ success: true, candidates: files, warnings: [], rootPath: '' })
    const saveBatch = vi.fn(async (entries: any[]) => ({ ok: true, count: entries.length }))
    Object.assign(window, {
      electronAPI: {
        importScanSelectedSources: scan,
        sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        sqliteBatchAddResourcesToPages: saveBatch,
        createStorageBindingsBatch: vi.fn().mockResolvedValue({ success: true, data: { results: [
          { success: false }, { success: false },
        ] } }),
        createStorageBinding: vi.fn(),
      },
    })

    const coordinator = useBatchImportCoordinator()
    const reloaded = vi.fn()
    const context = makeContext('games', 'Game', reloaded)
    coordinator.registerPageContext('games', context)
    await coordinator.openFromGlobal([{ id: 'games', name: '游戏', icon: '', resourceTypes: ['Game'] }])
    expect(await coordinator.onTargetPageSelected({ pageId: 'games', source: 'files', navigateTo: vi.fn() })).toBe(true)
    expect(coordinator.state.smartMode).toBe(true)
    expect(scan).toHaveBeenCalledWith({ source: 'files', mode: 'page', pageId: 'games', resourceType: 'Game' })
    expect(coordinator.state.candidates.every(item => item.duplicateInDB === false)).toBe(true)

    const summary = await coordinator.confirm(coordinator.state.candidates, [])
    expect(summary?.succeeded).toBe(2)
    expect(saveBatch.mock.calls[0][0].map((entry: any) => entry.pageId)).toEqual(['games', 'games'])
    expect(context.saveData).not.toHaveBeenCalled()
    expect(reloaded).toHaveBeenCalledOnce()
  })
})
