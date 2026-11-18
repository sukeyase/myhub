import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NOT_APPLICABLE_RESOURCE_DRIVE,
  projectResourceStorage,
  UNKNOWN_RESOURCE_DRIVE,
} from '../utils/resourceStorageOverview'

const pageLoaderFixture = vi.hoisted(() => ({ configs: [] as unknown[] }))

vi.mock('../configs/pages/PageConfigLoader', () => ({
  pageConfigLoader: {
    ready: vi.fn(async () => undefined),
    getAllPageConfigs: vi.fn(() => pageLoaderFixture.configs),
  },
}))

import ResourceView from '../pages/ResourceView.vue'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function mountResourceView() {
  return mount(ResourceView, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { AppIcon: true, AppPageHeader: true, AppStateBlock: true },
    },
  })
}

function installStorageApi(api: Record<string, unknown>): void {
  ;(window as unknown as { electronAPI: unknown }).electronAPI = api
}

function drive(letter: string, totalBytes = 100 * 1024 * 1024) {
  return {
    driveLetter: letter,
    friendlyName: letter,
    mediaType: 'SSD',
    totalBytes,
    usedBytes: totalBytes / 2,
    freeBytes: totalBytes / 2,
    usagePercent: 50,
  }
}

beforeEach(() => {
  pageLoaderFixture.configs = [{ config: { id: 'games', resourceTypes: ['Game'] } }]
})

afterEach(() => {
  Reflect.deleteProperty(window, 'electronAPI')
})

describe('resource storage overview projection', () => {
  const drives = [{ driveLetter: 'C:' }, { driveLetter: 'D:' }]

  it('counts only explicit positive size metadata and treats zero, missing, and duration as unknown', () => {
    const projection = projectResourceStorage([
      {
        pageId: 'games',
        resourceTypes: ['Game'],
        rows: [
          { id: 'measured', folderSize: 1024 },
          { id: 'zero-default', folderSize: 0 },
          { id: 'no-size', name: 'No recorded size' },
          { id: 'duration-only', duration: 5400 },
          { id: 'unowned-size', size: 8192 },
          { id: 'file-size', folderSize: 0, fileSize: 2048 },
        ],
      },
      { pageId: 'novels', resourceTypes: ['Novel'], rows: [{ id: 'novel-default', duration: 7200 }] },
      { pageId: 'audio', resourceTypes: ['Audio'], rows: [{ id: 'audio-default', duration: 180, fileSize: 0 }] },
      { pageId: 'images', resourceTypes: ['Image', 'Manga'], rows: [{ id: 'manga-default', pagesCount: 12 }] },
    ], drives)

    expect(projection.resources.map(item => [item.resourceId, item.sizeStatus, item.sizeBytes])).toEqual([
      ['measured', 'known', 1024],
      ['zero-default', 'unknown', null],
      ['no-size', 'unknown', null],
      ['duration-only', 'unknown', null],
      ['unowned-size', 'unknown', null],
      ['file-size', 'known', 2048],
      ['novel-default', 'unknown', null],
      ['audio-default', 'unknown', null],
      ['manga-default', 'unknown', null],
    ])
    expect(projection.summary.byType.games).toMatchObject({
      count: 6,
      knownBytes: 3072,
      knownCount: 2,
      unknownSizeCount: 4,
    })
    expect(projection.summary.byType.novel).toMatchObject({ knownBytes: 0, unknownSizeCount: 1 })
    expect(projection.summary.byType.audio).toMatchObject({ knownBytes: 0, unknownSizeCount: 1 })
    expect(projection.summary.byType.manga).toMatchObject({ knownBytes: 0, unknownSizeCount: 1 })
  })

  it('deduplicates the same canonical type and id across page views', () => {
    const projection = projectResourceStorage([
      { pageId: 'games', resourceTypes: ['Game'], rows: [{ id: 'shared', folderSize: 1024 }] },
      { pageId: 'favorites', resourceTypes: ['games'], rows: [{ id: 'shared', folderSize: 4096 }] },
      { pageId: 'other', resourceTypes: ['Other'], rows: [{ id: 'shared', folderSize: 2048 }] },
    ], drives)

    expect(projection.resources.map(item => [item.resourceType, item.resourceId])).toEqual([
      ['games', 'shared'],
      ['other', 'shared'],
    ])
    expect(projection.summary.byType.games.knownBytes).toBe(1024)
    expect(projection.summary.byType.other.knownBytes).toBe(2048)
  })

  it('maps only explicit Windows drive paths to an available native drive', () => {
    const projection = projectResourceStorage([{
      pageId: 'games',
      resourceTypes: ['games'],
      rows: [
        { id: 'known', resourcePath: 'D:\\Games\\Demo', folderSize: 512 },
        { id: 'offline', resourcePath: 'Z:\\Games\\Offline', folderSize: 256 },
        { id: 'relative', resourcePath: 'Games\\Relative', folderSize: 128 },
      ],
    }], drives)

    expect(projection.resources.map(item => [item.resourceId, item.driveKey, item.locationStatus])).toEqual([
      ['known', 'D:', 'known'],
      ['offline', UNKNOWN_RESOURCE_DRIVE, 'unknown'],
      ['relative', UNKNOWN_RESOURCE_DRIVE, 'unknown'],
    ])
    expect(projection.summary.byDrive['D:'].knownBytes).toBe(512)
    expect(projection.summary.byDrive[UNKNOWN_RESOURCE_DRIVE].count).toBe(2)
  })

  it('puts bound resources into the unknown drive bucket instead of trusting their old path', () => {
    const projection = projectResourceStorage([{
      pageId: 'games',
      resourceTypes: ['games'],
      rows: [{
        id: 'bound',
        resourcePath: 'C:\\OldDrive\\Games\\Demo',
        storageBinding: { version: 1, stableId: 'volume-a' },
        folderSize: 1024,
      }, {
        id: 'wrapped-bound',
        resourcePath: { value: 'D:\\OldDrive\\Games\\Demo' },
        storageBinding: { value: { version: 1, stableId: 'volume-b' } },
        folderSize: { value: 512 },
      }],
    }], drives)

    expect(projection.resources).toHaveLength(2)
    expect(projection.resources[0]).toMatchObject({
      driveKey: UNKNOWN_RESOURCE_DRIVE,
      locationStatus: 'unknown',
      sizeStatus: 'known',
      sizeBytes: 1024,
    })
    expect(projection.resources[1]).toMatchObject({
      driveKey: UNKNOWN_RESOURCE_DRIVE,
      locationStatus: 'unknown',
      sizeBytes: 512,
    })
    expect(projection.summary.byDrive[UNKNOWN_RESOURCE_DRIVE].knownBytes).toBe(1536)
  })

  it('distinguishes HTTP(S) websites from local website files with recorded sizes', () => {
    const projection = projectResourceStorage([{
      pageId: 'websites',
      resourceTypes: ['Website'],
      rows: [
        { id: 'remote-site', resourcePath: 'https://example.com', fileSize: 4096 },
        { id: 'local-html', resourcePath: 'C:\\Websites\\index.html', fileSize: 8192 },
        { id: 'local-shortcut', resourcePath: 'C:\\Links\\site.url', folderSize: 0, fileSize: 512 },
      ],
    }], drives)

    expect(projection.resources[0]).toMatchObject({
      resourceId: 'remote-site',
      resourceType: 'website',
      sizeStatus: 'not-applicable',
      sizeBytes: null,
      driveKey: NOT_APPLICABLE_RESOURCE_DRIVE,
      locationStatus: 'not-applicable',
    })
    expect(projection.resources[1]).toMatchObject({
      resourceId: 'local-html',
      sizeStatus: 'known',
      sizeBytes: 8192,
      driveKey: 'C:',
      locationStatus: 'known',
    })
    expect(projection.resources[2]).toMatchObject({
      resourceId: 'local-shortcut',
      sizeStatus: 'known',
      sizeBytes: 512,
      driveKey: 'C:',
      locationStatus: 'known',
    })
    expect(projection.summary.byType.website).toMatchObject({
      count: 3,
      knownBytes: 8704,
      knownCount: 2,
      unknownSizeCount: 0,
      notApplicableCount: 1,
    })
    expect(projection.summary.byDrive[NOT_APPLICABLE_RESOURCE_DRIVE].count).toBe(1)
    expect(projection.summary.byDrive['C:'].knownBytes).toBe(8704)
  })

  it('skips rows without a canonical identity and leaves source rows unchanged', () => {
    const valid = Object.freeze({ id: Object.freeze({ value: 'wrapped-id' }), resourceType: Object.freeze({ value: 'game' }), folderSize: Object.freeze({ value: 512 }) })
    const projection = projectResourceStorage([{
      pageId: 'games',
      resourceTypes: ['Game'],
      rows: [valid, { id: 'missing-type', resourceType: 'future-type' }, { resourceType: 'game' }, null],
    }], drives)

    expect(projection.resources).toHaveLength(1)
    expect(projection.resources[0]).toMatchObject({
      resourceId: 'wrapped-id',
      resourceType: 'games',
      sizeBytes: 512,
    })
    expect(valid).toEqual({
      id: { value: 'wrapped-id' },
      resourceType: { value: 'game' },
      folderSize: { value: 512 },
    })
  })
})

describe('ResourceView storage controller', () => {
  const mb = 1024 * 1024

  it('formats mixed known, unknown, local website, and remote website records', async () => {
    pageLoaderFixture.configs = [
      { config: { id: 'games', resourceTypes: ['Game'] } },
      { config: { id: 'websites', resourceTypes: ['Website'] } },
    ]
    const api = {
      getLogicalDrivesInfo: vi.fn(async () => ({ success: true, drives: [drive('C:')] })),
      sqliteGetPageData: vi.fn(async (pageId: string) => pageId === 'games'
        ? { ok: true, data: [
            { id: 'known', resourcePath: 'C:\\Games\\A', folderSize: mb },
            { id: 'unknown', resourcePath: 'C:\\Games\\B', folderSize: 0 },
          ] }
        : { ok: true, data: [
            { id: 'remote-site', resourcePath: 'https://example.com', fileSize: mb },
            { id: 'local-site-file', resourcePath: 'C:\\Websites\\index.html', fileSize: 2 * mb },
          ] }),
    }
    installStorageApi(api)

    const wrapper = mountResourceView()
    await flushPromises()

    const values = wrapper.findAll('.distribution-value').map(item => item.text())
    expect(values).toContain('1MB + 1项未知 (2个)')
    expect(values).toContain('2MB + 1项不适用 (2个)')
    expect(values).toContain('不适用 (1个)')
    expect(wrapper.vm.allResources).toHaveLength(4)
    wrapper.unmount()
  })

  it('keeps successful page data when another page or native drive lookup fails', async () => {
    pageLoaderFixture.configs = [
      { config: { id: 'games', resourceTypes: ['Game'] } },
      { config: { id: 'novels', resourceTypes: ['Novel'] } },
    ]
    installStorageApi({
      getLogicalDrivesInfo: vi.fn(async () => { throw new Error('native drive listing failed') }),
      sqliteGetPageData: vi.fn(async (pageId: string) => {
        if (pageId === 'novels') throw new Error('page read failed')
        return { ok: true, data: [{ id: 'kept', resourcePath: 'C:\\Games\\Kept', folderSize: 1024 }] }
      }),
    })

    const wrapper = mountResourceView()
    await flushPromises()

    expect(wrapper.vm.isLoading).toBe(false)
    expect(wrapper.vm.diskInfo).toEqual([])
    expect(wrapper.vm.allResources.map(resource => resource.id)).toEqual(['kept'])
    expect(wrapper.vm.allResources[0].drive).toBe(UNKNOWN_RESOURCE_DRIVE)
    expect(wrapper.vm.pageReadStatus).toBe('partial')
    expect(wrapper.vm.pageReadFailedIds).toEqual(['novels'])
    expect(wrapper.vm.pageReadPageCount).toBe(2)
    expect(wrapper.find('[role="status"]').text()).toContain('1/2')
    wrapper.unmount()
  })

  it('keeps a successful empty page distinct from a failed page read', async () => {
    pageLoaderFixture.configs = [
      { config: { id: 'games', resourceTypes: ['Game'] } },
      { config: { id: 'novels', resourceTypes: ['Novel'] } },
    ]
    installStorageApi({
      getLogicalDrivesInfo: vi.fn(async () => ({ success: true, drives: [] })),
      sqliteGetPageData: vi.fn(async (pageId: string) => pageId === 'games'
        ? { ok: true, data: [] }
        : { ok: false, message: 'page read failed' }),
    })

    const wrapper = mountResourceView()
    await flushPromises()

    expect(wrapper.vm.isLoading).toBe(false)
    expect(wrapper.vm.allResources).toEqual([])
    expect(wrapper.vm.pageReadStatus).toBe('partial')
    expect(wrapper.vm.pageReadFailedIds).toEqual(['novels'])
    expect(wrapper.find('[role="status"]').text()).toContain('1/2')
    wrapper.unmount()
  })

  it('reports a complete empty result when every configured page read succeeds empty', async () => {
    pageLoaderFixture.configs = [
      { config: { id: 'games', resourceTypes: ['Game'] } },
      { config: { id: 'novels', resourceTypes: ['Novel'] } },
    ]
    installStorageApi({
      getLogicalDrivesInfo: vi.fn(async () => ({ success: true, drives: [] })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    })

    const wrapper = mountResourceView()
    await flushPromises()

    expect(wrapper.vm.isLoading).toBe(false)
    expect(wrapper.vm.allResources).toEqual([])
    expect(wrapper.vm.pageReadStatus).toBe('complete')
    expect(wrapper.vm.pageReadFailedIds).toEqual([])
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('reports all failed page reads instead of presenting zero resources as complete', async () => {
    pageLoaderFixture.configs = [
      { config: { id: 'games', resourceTypes: ['Game'] } },
      { config: { id: 'novels', resourceTypes: ['Novel'] } },
    ]
    installStorageApi({
      getLogicalDrivesInfo: vi.fn(async () => ({ success: true, drives: [] })),
      sqliteGetPageData: vi.fn(async () => { throw new Error('page read failed') }),
    })

    const wrapper = mountResourceView()
    await flushPromises()

    expect(wrapper.vm.isLoading).toBe(false)
    expect(wrapper.vm.allResources).toEqual([])
    expect(wrapper.vm.pageReadStatus).toBe('failed')
    expect(wrapper.vm.pageReadFailedIds).toEqual(['games', 'novels'])
    expect(wrapper.find('[role="status"]').text()).toContain('2/2')
    expect(wrapper.find('[role="status"]').text()).toContain('无法提供完整统计')
    wrapper.unmount()
  })

  it('ignores a late older refresh and makes no per-resource filesystem probes', async () => {
    const oldDrive = deferred<unknown>()
    const oldPage = deferred<unknown>()
    const newDrive = deferred<unknown>()
    const newPage = deferred<unknown>()
    const forbiddenProbe = vi.fn(() => { throw new Error('filesystem probing is not allowed') })
    const api = {
      getLogicalDrivesInfo: vi.fn()
        .mockReturnValueOnce(oldDrive.promise)
        .mockReturnValueOnce(newDrive.promise),
      sqliteGetPageData: vi.fn()
        .mockReturnValueOnce(oldPage.promise)
        .mockReturnValueOnce(newPage.promise),
      getFileSize: forbiddenProbe,
      getFolderSize: forbiddenProbe,
      scanDirectory: forbiddenProbe,
      listDirectory: forbiddenProbe,
    }
    installStorageApi(api)

    const wrapper = mountResourceView()
    await flushPromises()
    const view = wrapper.vm as unknown as {
      loadData: () => Promise<void>
      allResources: Array<{ id: string }>
      diskInfo: Array<{ totalBytes: number }>
      pageReadStatus: string
      pageReadFailedIds: string[]
    }
    const currentRefresh = view.loadData()
    await flushPromises()

    newDrive.resolve({ success: true, drives: [drive('C:', 100 * mb)] })
    newPage.resolve({ ok: true, data: [{ id: 'new', resourcePath: 'C:\\Games\\New', folderSize: mb }] })
    await currentRefresh
    expect(view.allResources.map(resource => resource.id)).toEqual(['new'])
    expect(view.diskInfo[0]?.totalBytes).toBe(100 * mb)
    expect(view.pageReadStatus).toBe('complete')

    oldDrive.resolve({ success: true, drives: [drive('C:', 10 * mb)] })
    oldPage.resolve({ ok: false, message: 'stale page read failed' })
    await flushPromises()

    expect(view.allResources.map(resource => resource.id)).toEqual(['new'])
    expect(view.diskInfo[0]?.totalBytes).toBe(100 * mb)
    expect(view.pageReadStatus).toBe('complete')
    expect(view.pageReadFailedIds).toEqual([])
    expect(forbiddenProbe).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('does not commit pending page or drive results after unmount', async () => {
    const pendingDrive = deferred<unknown>()
    const pendingPage = deferred<unknown>()
    installStorageApi({
      getLogicalDrivesInfo: vi.fn(() => pendingDrive.promise),
      sqliteGetPageData: vi.fn(() => pendingPage.promise),
    })

    const wrapper = mountResourceView()
    await flushPromises()
    const view = wrapper.vm as unknown as {
      diskInfo: unknown[]
      allResources: unknown[]
      ownerActive: boolean
      pageReadStatus: string
      pageReadFailedIds: string[]
    }
    const originalDisks = view.diskInfo
    const originalResources = view.allResources
    const originalFailures = view.pageReadFailedIds
    wrapper.unmount()

    pendingDrive.resolve({ success: true, drives: [drive('C:')] })
    pendingPage.resolve({ ok: false, message: 'late page read failed' })
    await flushPromises()

    expect(view.ownerActive).toBe(false)
    expect(view.diskInfo).toBe(originalDisks)
    expect(view.allResources).toBe(originalResources)
    expect(view.pageReadStatus).toBe('loading')
    expect(view.pageReadFailedIds).toBe(originalFailures)
  })
})
