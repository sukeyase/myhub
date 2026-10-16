/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Module = require('module')
const origLoad = Module._load

function mockElectron() {
  const invoke = vi.fn()
  const on = vi.fn()
  const removeListener = vi.fn()
  const removeAllListeners = vi.fn()
  let api: Record<string, any> | null = null
  Module._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        contextBridge: { exposeInMainWorld: (_k: string, a: any) => { api = a } },
        ipcRenderer: { invoke, on, removeListener, removeAllListeners },
      }
    }
    return origLoad(request, parent, isMain)
  }
  return { invoke, on, removeListener, removeAllListeners, getApi: () => api! }
}

function restore() { Module._load = origLoad }

function loadPreload(p: string) {
  delete require.cache[require.resolve(p)]
  return require(p)
}

describe('preload contract', () => {
  afterEach(restore)

  it.each(['electron', 'public'])('%s/preload omits the obsolete pet games bridge', (directory) => {
    const { invoke, getApi } = mockElectron()
    loadPreload(`../../${directory}/preload`)
    const api = getApi()
    expect(api).not.toBeNull()
    expect(api).not.toHaveProperty('getPetGamesData')
    expect(readFileSync(resolve(process.cwd(), directory, 'preload.js'), 'utf8'))
      .not.toContain('get-pet-games-data')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('electron/preload exposes and invokes all storage APIs', () => {
    const { invoke, getApi } = mockElectron()
    loadPreload('../../electron/preload')
    const api = getApi()
    expect(api).not.toBeNull()

    api.listStorageVolumes()
    expect(invoke).toHaveBeenCalledWith('list-storage-volumes')

    api.getStorageInfoForPath('C:\\disk')
    expect(invoke).toHaveBeenCalledWith('get-storage-info-for-path', 'C:\\disk')

    api.createStorageBinding('C:\\test.txt')
    expect(invoke).toHaveBeenCalledWith('create-storage-binding', 'C:\\test.txt')

    const b = { stableId: 'g1', version: 1 }
    api.resolveResourcePath(b, 'C:\\x', false)
    expect(invoke).toHaveBeenCalledWith('resolve-resource-path', b, 'C:\\x', false)

    api.bindStorageToResource({ resourceId: 'r', resourceType: 'audio' }, b)
    expect(invoke).toHaveBeenCalledWith('bind-storage-to-resource', { resourceId: 'r', resourceType: 'audio' }, b)

    const oldB = { stableId: 'guid-1', relativePath: 'a.txt', version: 1 }
    api.rebindStorage({ resourceId: 'r1', resourceType: 'game' }, 'D:\\new.exe', oldB)
    const c = invoke.mock.calls[invoke.mock.calls.length - 1] as [string, ...any[]]
    expect(c[0]).toBe('rebind-storage')
    expect(c[3]).toBe(oldB)
  })

  it('public/preload exposes and invokes all storage APIs', () => {
    const { invoke, getApi } = mockElectron()
    loadPreload('../../public/preload')
    const api = getApi()
    expect(api).not.toBeNull()

    api.listStorageVolumes()
    expect(invoke).toHaveBeenCalledWith('list-storage-volumes')

    api.getStorageInfoForPath('D:\\test')
    expect(invoke).toHaveBeenCalledWith('get-storage-info-for-path', 'D:\\test')

    api.createStorageBinding('C:\\pub.txt')
    expect(invoke).toHaveBeenCalledWith('create-storage-binding', 'C:\\pub.txt')

    const b = { stableId: 'gp', version: 1 }
    api.resolveResourcePath(b, 'E:\\file.txt', true)
    expect(invoke).toHaveBeenCalledWith('resolve-resource-path', b, 'E:\\file.txt', true)

    api.bindStorageToResource({ resourceId: 'r2', resourceType: 'software' }, b)
    expect(invoke).toHaveBeenCalledWith('bind-storage-to-resource', { resourceId: 'r2', resourceType: 'software' }, b)

    api.rebindStorage({ resourceId: 'r2', resourceType: 'software' }, 'E:\\app.exe', b)
    const c = invoke.mock.calls[invoke.mock.calls.length - 1] as [string, ...any[]]
    expect(c[0]).toBe('rebind-storage')
    expect(c[3]).toBe(b)
  })

  // ============================================================
  // 文件夹 API 契约测试 (Phase 8)
  // ============================================================
  describe('folder APIs', () => {
    it('electron/preload exposes all 8 folder APIs', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()
      expect(api).not.toBeNull()

      // Verify all folder APIs exist (Phase 8 + Phase 15)
      expect(typeof api.folderCreate).toBe('function')
      expect(typeof api.folderUpdate).toBe('function')
      expect(typeof api.folderGet).toBe('function')
      expect(typeof api.folderList).toBe('function')
      expect(typeof api.folderDelete).toBe('function')
      expect(typeof api.folderAssign).toBe('function')
      expect(typeof api.folderUnassign).toBe('function')
      expect(typeof api.folderChildren).toBe('function')
      // Phase 15 tree APIs
      expect(typeof api.folderMove).toBe('function')
      expect(typeof api.folderMoveResources).toBe('function')
      expect(typeof api.folderTreeChildren).toBe('function')
      expect(typeof api.folderAncestors).toBe('function')
      expect(typeof api.folderChildCounts).toBe('function')
      expect(typeof api.folderDeletePreview).toBe('function')
      expect(typeof api.folderTreeSearch).toBe('function')
      expect(typeof api.onFoldersChanged).toBe('function')
      expect(typeof api.focusMainWindow).toBe('function')
    })

    it('electron/preload folderCreate invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()

      const input = { pageId: 'games', resourceType: 'game', name: 'My Folder' }
      api.folderCreate(input)
      expect(invoke).toHaveBeenCalledWith('folder-create', input)
    })

    it('electron/preload folderUpdate invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()

      const input = { folderId: 'abc', updates: { name: 'New' } }
      api.folderUpdate(input)
      expect(invoke).toHaveBeenCalledWith('folder-update', input)
    })

    it('electron/preload folderGet invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()

      const input = { folderId: 'abc' }
      api.folderGet(input)
      expect(invoke).toHaveBeenCalledWith('folder-get', input)
    })

    it('electron/preload folderList invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()

      const input = { pageId: 'games', resourceTypes: ['game'] }
      api.folderList(input)
      expect(invoke).toHaveBeenCalledWith('folder-list', input)
    })

    it('electron/preload folderDelete invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()

      const input = { folderId: 'abc' }
      api.folderDelete(input)
      expect(invoke).toHaveBeenCalledWith('folder-delete', input)
    })

    it('electron/preload folderAssign invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()

      const input = { resourceId: 'r1', resourceType: 'game', folderId: 'f1' }
      api.folderAssign(input)
      expect(invoke).toHaveBeenCalledWith('folder-assign', input)
    })

    it('electron/preload folderUnassign invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()

      const input = { resourceId: 'r1', resourceType: 'game' }
      api.folderUnassign(input)
      expect(invoke).toHaveBeenCalledWith('folder-unassign', input)
    })

    it('electron/preload folderChildren invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()

      const input = { folderId: 'abc' }
      api.folderChildren(input)
      expect(invoke).toHaveBeenCalledWith('folder-children', input)
    })

    it('electron/preload focusMainWindow invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()

      api.focusMainWindow()
      expect(invoke).toHaveBeenCalledWith('focus-main-window')
    })

    it('public/preload exposes all 8 folder APIs', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../public/preload')
      const api = getApi()
      expect(api).not.toBeNull()

      // Verify all folder APIs exist (Phase 8 + Phase 15)
      expect(typeof api.folderCreate).toBe('function')
      expect(typeof api.folderUpdate).toBe('function')
      expect(typeof api.folderGet).toBe('function')
      expect(typeof api.folderList).toBe('function')
      expect(typeof api.folderDelete).toBe('function')
      expect(typeof api.folderAssign).toBe('function')
      expect(typeof api.folderUnassign).toBe('function')
      expect(typeof api.folderChildren).toBe('function')
      // Phase 15 tree APIs
      expect(typeof api.folderMove).toBe('function')
      expect(typeof api.folderMoveResources).toBe('function')
      expect(typeof api.folderTreeChildren).toBe('function')
      expect(typeof api.folderAncestors).toBe('function')
      expect(typeof api.folderChildCounts).toBe('function')
      expect(typeof api.folderDeletePreview).toBe('function')
      expect(typeof api.folderTreeSearch).toBe('function')
      expect(typeof api.onFoldersChanged).toBe('function')
      expect(typeof api.focusMainWindow).toBe('function')
    })

    it('public/preload folderCreate invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../public/preload')
      const api = getApi()

      const input = { pageId: 'audio', resourceType: 'audio', name: 'My Music' }
      api.folderCreate(input)
      expect(invoke).toHaveBeenCalledWith('folder-create', input)
    })

    it('public/preload folderDelete invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../public/preload')
      const api = getApi()

      const input = { folderId: 'xyz' }
      api.folderDelete(input)
      expect(invoke).toHaveBeenCalledWith('folder-delete', input)
    })

    it('public/preload folderChildren invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../public/preload')
      const api = getApi()

      const input = { folderId: 'xyz' }
      api.folderChildren(input)
      expect(invoke).toHaveBeenCalledWith('folder-children', input)
    })

    it('public/preload focusMainWindow invokes correct IPC channel', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../public/preload')
      const api = getApi()

      api.focusMainWindow()
      expect(invoke).toHaveBeenCalledWith('focus-main-window')
    })

    // ============================================================
    // Phase 9 folder cover + tag sync + bulk assign APIs
    // ============================================================
    describe('Phase 9 APIs', () => {
      it('electron/preload exposes all 7 Phase 9 folder APIs', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload('../../electron/preload')
        const api = getApi()
        expect(api).not.toBeNull()

        expect(typeof api.folderCoverStage).toBe('function')
        expect(typeof api.folderCoverFinalize).toBe('function')
        expect(typeof api.folderCoverDiscard).toBe('function')
        expect(typeof api.folderCoverClear).toBe('function')
        expect(typeof api.folderCoverStagingPreview).toBe('function')
        expect(typeof api.folderSyncTags).toBe('function')
        expect(typeof api.folderAssignMany).toBe('function')
      })

      it('electron/preload folderCoverStage invokes correct IPC channel', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload('../../electron/preload')
        const api = getApi()
        const input = { folderId: 'f1', coverMode: 'custom', operationId: 'op-1' }
        api.folderCoverStage(input)
        expect(invoke).toHaveBeenCalledWith('folder-cover-stage', input)
      })

      it('electron/preload folderCoverFinalize invokes correct IPC channel', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload('../../electron/preload')
        const api = getApi()
        const input = { folderId: 'f1', stagingToken: 'token', expectedOperationId: 'op-1' }
        api.folderCoverFinalize(input)
        expect(invoke).toHaveBeenCalledWith('folder-cover-finalize', input)
      })

      it('electron/preload folderCoverDiscard invokes correct IPC channel', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload('../../electron/preload')
        const api = getApi()
        const input = { folderId: 'f1', stagingToken: 'token', expectedOperationId: 'op-1' }
        api.folderCoverDiscard(input)
        expect(invoke).toHaveBeenCalledWith('folder-cover-discard', input)
      })

      it('electron/preload folderCoverClear invokes correct IPC channel', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload('../../electron/preload')
        const api = getApi()
        const input = { folderId: 'f1' }
        api.folderCoverClear(input)
        expect(invoke).toHaveBeenCalledWith('folder-cover-clear', input)
      })

      it('exposes folderCoverStagingPreview and invokes folder-cover-staging-preview', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload('../../electron/preload')
        const api = getApi()

        expect(typeof api.folderCoverStagingPreview).toBe('function')

        const input = { folderId: 'f1', stagingToken: 'tok-123' }
        api.folderCoverStagingPreview(input)
        expect(invoke).toHaveBeenCalledWith('folder-cover-staging-preview', input)
      })

      it('electron/preload folderSyncTags invokes correct IPC channel', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload('../../electron/preload')
        const api = getApi()
        const input = { folderId: 'f1', targetResourceIds: ['r1', 'r2'] }
        api.folderSyncTags(input)
        expect(invoke).toHaveBeenCalledWith('folder-sync-tags', input)
      })

      it('electron/preload folderAssignMany invokes correct IPC channel', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload('../../electron/preload')
        const api = getApi()
        const input = { resourceIds: ['r1', 'r2'], folderId: 'f1' }
        api.folderAssignMany(input)
        expect(invoke).toHaveBeenCalledWith('folder-assign-many', input)
      })

      it('public/preload exposes all 7 Phase 9 folder APIs', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload('../../public/preload')
        const api = getApi()
        expect(api).not.toBeNull()

        expect(typeof api.folderCoverStage).toBe('function')
        expect(typeof api.folderCoverFinalize).toBe('function')
        expect(typeof api.folderCoverDiscard).toBe('function')
        expect(typeof api.folderCoverClear).toBe('function')
        expect(typeof api.folderCoverStagingPreview).toBe('function')
        expect(typeof api.folderSyncTags).toBe('function')
        expect(typeof api.folderAssignMany).toBe('function')
      })

      it('Phase 9 IPC channel naming follows kebab-case convention', () => {
        const expectedChannels = [
          'folder-cover-stage',
          'folder-cover-finalize',
          'folder-cover-discard',
          'folder-cover-clear',
          'folder-cover-staging-preview',
          'folder-sync-tags',
          'folder-assign-many',
        ]

        const { invoke, getApi } = mockElectron()
        loadPreload('../../electron/preload')
        const api = getApi()

        for (const ch of expectedChannels) {
          const camelName = ch.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
          const input = { test: true }
          ;(api as any)[camelName](input)
          expect(invoke).toHaveBeenCalledWith(ch, input)
        }
      })
    })

    it('both preload files use identical IPC channel naming convention', () => {
      // Channel names follow pattern: 'folder-<action>' in kebab-case
      const expectedChannels = [
        'folder-create',
        'folder-update',
        'folder-get',
        'folder-list',
        'folder-delete',
        'folder-assign',
        'folder-unassign',
        'folder-children',
      ]

      // Test electron/preload
      const { invoke: invoke1, getApi: getApi1 } = mockElectron()
      loadPreload('../../electron/preload')
      const api1 = getApi1()

      for (const ch of expectedChannels) {
        const camelName = ch.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
        const input = { test: true }
        ;(api1 as any)[camelName](input)
        expect(invoke1).toHaveBeenCalledWith(ch, input)
      }

      // Test public/preload
      const { invoke: invoke2, getApi: getApi2 } = mockElectron()
      loadPreload('../../public/preload')
      const api2 = getApi2()

      for (const ch of expectedChannels) {
        const camelName = ch.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
        const input = { test: true }
        ;(api2 as any)[camelName](input)
        expect(invoke2).toHaveBeenCalledWith(ch, input)
      }
    })
  })

  // ============================================================
  // 统一分类注册表 API 契约测试 (Phase 13, T9)
  // ============================================================
  describe('category APIs (Phase 13 + Phase 14)', () => {
    const CATEGORY_API_TO_CHANNEL: Array<[string, string]> = [
      ['categoryList', 'category-list'],
      ['categoryGet', 'category-get'],
      ['categoryCreate', 'category-create'],
      ['categoryUpdate', 'category-update'],
      ['categoryReorder', 'category-reorder'],
      ['categoryResetSystem', 'category-reset-system'],
      ['categoryDelete', 'category-delete'],
      ['categoryMembersAdd', 'category-members-add'],
      ['categoryMembersRemove', 'category-members-remove'],
      ['categoryMembersList', 'category-members-list'],
      ['categoriesForResource', 'category-categories-for-resource'],
      // Phase 14 and category Tag facets (15 invoke + onCategoriesChanged = 16 APIs)
      ['categoryResourceCounts', 'category-resource-counts'],
      ['categoryTagFacets', 'category-tag-facets'],
      ['categoryMembersHydrate', 'category-members-hydrate'],
      ['categoryMembersApply', 'category-members-apply'],
    ]
    /** 无入参 API（invoke 只带通道名） */
    const NO_INPUT_APIS = new Set(['categoryList', 'categoryResourceCounts'])

    for (const preloadPath of ['../../electron/preload', '../../public/preload']) {
      it(`${preloadPath} exposes all 16 category APIs with correct channels`, () => {
        const { invoke, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        expect(api).not.toBeNull()

        // 15 invoke channels
        for (const [apiName, channel] of CATEGORY_API_TO_CHANNEL) {
          expect(typeof api[apiName]).toBe('function')
          if (NO_INPUT_APIS.has(apiName)) {
            api[apiName]()
            expect(invoke).toHaveBeenCalledWith(channel)
          } else {
            const input = { probe: apiName }
            api[apiName](input)
            expect(invoke).toHaveBeenCalledWith(channel, input)
          }
        }

        // The 16th API subscribes to categories-changed and returns a disposer.
        expect(typeof api.onCategoriesChanged).toBe('function')
        const off = api.onCategoriesChanged(() => undefined)
        expect(typeof off).toBe('function')
      })

      it(`${preloadPath} categoryTagFacets forwards the input once and preserves the resolved envelope`, async () => {
        const { invoke, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        expect(invoke).not.toHaveBeenCalled()

        const envelope = { success: true, facets: [{ tag: 'favorite', count: 2 }] }
        const response = Promise.resolve(envelope)
        invoke.mockReturnValueOnce(response)
        const input = { categoryId: 'games' }

        const result = api.categoryTagFacets(input)
        expect(result).toBe(response)
        expect(invoke).toHaveBeenCalledTimes(1)
        expect(invoke).toHaveBeenCalledWith('category-tag-facets', input)
        await expect(result).resolves.toBe(envelope)
      })

      it(`${preloadPath} categoryTagFacets propagates an invoke rejection`, async () => {
        const { invoke, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        const failure = new Error('category facets unavailable')
        invoke.mockRejectedValueOnce(failure)
        const input = { categoryId: 'games' }

        const result = api.categoryTagFacets(input)
        expect(invoke).toHaveBeenCalledTimes(1)
        expect(invoke).toHaveBeenCalledWith('category-tag-facets', input)
        await expect(result).rejects.toBe(failure)
        expect(invoke).toHaveBeenCalledTimes(1)
      })
    }

    it('两份 preload 的分类 API 名称集合完全一致', () => {
      const collect = (p: string) => {
        const { getApi } = mockElectron()
        loadPreload(p)
        const api = getApi()
        return Object.keys(api).filter((k) => k.startsWith('categor') || k === 'onCategoriesChanged').sort()
      }
      const a = collect('../../electron/preload')
      restore()
      const b = collect('../../public/preload')
      expect(a).toEqual(b)
      expect(a).toContain('categoryTagFacets')
      expect(a.length).toBe(16)
    })
  })

  describe('mediaGroup APIs (Phase 16)', () => {
    const MEDIA_GROUP_API_TO_CHANNEL: Array<[string, string]> = [
      ['mediaGroupCreate', 'media-group-create'],
      ['mediaGroupGet', 'media-group-get'],
      ['mediaGroupList', 'media-group-list'],
      ['mediaGroupListUngrouped', 'media-group-list-ungrouped'],
      ['mediaGroupAddMember', 'media-group-add-member'],
      ['mediaGroupRemoveMember', 'media-group-remove-member'],
      ['mediaGroupChangeRole', 'media-group-change-role'],
      ['mediaGroupChangeMain', 'media-group-change-main'],
      ['mediaGroupMerge', 'media-group-merge'],
      ['mediaGroupSplit', 'media-group-split'],
      ['mediaGroupDissolve', 'media-group-dissolve'],
      ['mediaGroupSelectScanRoot', 'media-group-select-scan-root'],
      ['mediaGroupStartScan', 'media-group-start-scan'],
      ['mediaGroupConfirmCandidates', 'media-group-confirm-candidates'],
      ['mediaGroupGetByResource', 'media-group-get-by-resource'],
      ['mediaGroupReadMembers', 'media-group-read-members'],
      ['mediaGroupStartDraftScanFromImportSource', 'media-group-start-draft-scan-from-import-source'],
      ['mediaGroupCommitDraft', 'media-group-commit-draft'],
      ['mediaGroupRevokeDraft', 'media-group-revoke-draft'],
    ]
    /** 无入参 API */
    const NO_INPUT_APIS = new Set(['mediaGroupSelectScanRoot'])

    for (const preloadPath of ['../../electron/preload', '../../public/preload']) {
      it(`${preloadPath} exposes all 19 mediaGroup invoke APIs with correct channels`, () => {
        const { invoke, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        expect(api).not.toBeNull()

        for (const [apiName, channel] of MEDIA_GROUP_API_TO_CHANNEL) {
          expect(typeof api[apiName]).toBe('function')
          if (NO_INPUT_APIS.has(apiName)) {
            api[apiName]()
            expect(invoke).toHaveBeenCalledWith(channel)
          } else {
            const input = { probe: apiName }
            api[apiName](input)
            expect(invoke).toHaveBeenCalledWith(channel, input)
          }
        }
      })

      it(`${preloadPath} onMediaGroupsChanged subscribes to media-groups-changed`, () => {
        const { on, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        api.onMediaGroupsChanged(() => undefined)
        expect(on).toHaveBeenCalledWith('media-groups-changed', expect.any(Function))
      })

      it(`${preloadPath} onMediaGroupsChanged wrapper passes only payload to callback`, () => {
        const { on, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        const cb = vi.fn()
        api.onMediaGroupsChanged(cb)
        // Find the media-groups-changed wrapper (preload also registers app-ready first)
        const call = on.mock.calls.find((c: any[]) => c[0] === 'media-groups-changed')
        const wrapper = call![1]
        const payload = { changeType: 'create', pageId: 'videos', seq: 1 }
        wrapper({ some: 'event' }, payload)
        expect(cb).toHaveBeenCalledWith(payload)
      })

      it(`${preloadPath} disposer removes the SAME wrapper via removeListener`, () => {
        const { on, removeListener, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        const off = api.onMediaGroupsChanged(() => undefined)
        expect(typeof off).toBe('function')
        const call = on.mock.calls.find((c: any[]) => c[0] === 'media-groups-changed')
        const wrapper = call![1]
        off()
        expect(removeListener).toHaveBeenCalledWith('media-groups-changed', wrapper)
        // The exact wrapper function reference must be identical
        expect(removeListener.mock.calls[0][1]).toBe(wrapper)
      })

      it(`${preloadPath} multiple subscribers are independent`, () => {
        const { on, removeListener, removeAllListeners, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        const cb1 = vi.fn(); const cb2 = vi.fn()
        const off1 = api.onMediaGroupsChanged(cb1)
        const off2 = api.onMediaGroupsChanged(cb2)
        const mgc = on.mock.calls.filter((c: any[]) => c[0] === 'media-groups-changed')
        const w1 = mgc[0][1]
        const w2 = mgc[1][1]
        expect(w1).not.toBe(w2) // distinct wrappers
        off1()
        expect(removeListener).toHaveBeenCalledWith('media-groups-changed', w1)
        expect(removeListener).not.toHaveBeenCalledWith('media-groups-changed', w2)
        expect(removeAllListeners).not.toHaveBeenCalled()
      })
    }

    it('两份 preload 的媒体组 API 名称集合完全一致（19 invoke + onMediaGroupsChanged = 20）', () => {
      const collect = (p: string) => {
        const { getApi } = mockElectron()
        loadPreload(p)
        const api = getApi()
        return Object.keys(api).filter((k) => k.startsWith('mediaGroup') || k === 'onMediaGroupsChanged').sort()
      }
      const a = collect('../../electron/preload')
      restore()
      const b = collect('../../public/preload')
      expect(a).toEqual(b)
      expect(a.length).toBe(20)
      expect(a).toContain('onMediaGroupsChanged')
      expect(a).toContain('mediaGroupCreate')
      expect(a).toContain('mediaGroupConfirmCandidates')
      expect(a).toContain('mediaGroupReadMembers')
    })
  })

  describe('search APIs (Phase 17 Round 3)', () => {
    const SEARCH_API_TO_CHANNEL: Array<[string, string]> = [
      ['searchQuery', 'search-query'],
      ['searchTagReconcile', 'search-tag-reconcile'],
    ]

    for (const preloadPath of ['../../electron/preload', '../../public/preload']) {
      it(`${preloadPath} exposes searchQuery/searchTagReconcile with correct channels`, () => {
        const { invoke, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        expect(api).not.toBeNull()

        for (const [apiName, channel] of SEARCH_API_TO_CHANNEL) {
          expect(typeof api[apiName]).toBe('function')
          const input = { probe: apiName }
          api[apiName](input)
          expect(invoke).toHaveBeenCalledWith(channel, input)
        }
      })
    }

    it('两份 preload 的搜索 API 名称集合完全一致且通道名准确', () => {
      const collect = (p: string) => {
        const { getApi } = mockElectron()
        loadPreload(p)
        const api = getApi()
        return Object.keys(api).filter((k) => k === 'searchQuery' || k === 'searchTagReconcile').sort()
      }
      const a = collect('../../electron/preload')
      restore()
      const b = collect('../../public/preload')
      expect(a).toEqual(b)
      expect(a).toEqual(['searchQuery', 'searchTagReconcile'])
    })
  })

  describe('recommendQuery APIs (Phase 18 Round 2)', () => {
    it('electron/preload 暴露 recommendQuery 并 invoke recommend-query', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()
      expect(typeof api.recommendQuery).toBe('function')
      const input = { context: { kind: 'home' }, limit: 10 }
      api.recommendQuery(input)
      expect(invoke).toHaveBeenCalledWith('recommend-query', input)
    })

    it('public/preload 暴露 recommendQuery 并 invoke recommend-query', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../public/preload')
      const api = getApi()
      expect(typeof api.recommendQuery).toBe('function')
      const input = { context: { kind: 'resource', resourceType: 'game', resourceId: 'x' } }
      api.recommendQuery(input)
      expect(invoke).toHaveBeenCalledWith('recommend-query', input)
    })

    it('两份 preload 的 recommendQuery 通道名完全一致', () => {
      const collect = (p: string) => {
        const { getApi } = mockElectron()
        loadPreload(p)
        const api = getApi()
        return typeof api.recommendQuery === 'function' ? 'recommendQuery' : null
      }
      const a = collect('../../electron/preload')
      restore()
      const b = collect('../../public/preload')
      expect(a).toBe('recommendQuery')
      expect(b).toBe('recommendQuery')
    })
  })

  describe('文本阅读 9 通道（第20阶段 Round 3）', () => {
    const CHANNELS: Array<[string, unknown]> = [
      ['createTextSession', { resourceRef: { resourceType: 'novel', resourceId: 'n1' } }],
      ['closeTextSession', { sessionId: 's1' }],
      ['closeTextCursor', { sessionId: 's1', cursorId: 'c1' }],
      ['cancelTextOperation', { sessionId: 's1', operationId: 'o1' }],
      ['readTextChunk', { sessionId: 's1', cursorId: 'c1', maxChars: 10, operationId: 'o1' }],
      ['buildTextIndex', { sessionId: 's1', operationId: 'o1' }],
      ['searchText', { sessionId: 's1', operationId: 'o1', query: '词' }],
      ['updateNovelReadingState', {
        resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: {}, expectedOldState: {}, sourceOpId: 'x',
      }],
      ['getNovelReadingState', { resourceId: 'n1' }],
    ]

    it('electron/preload 暴露 9 个文本阅读 API 并 invoke 对应通道', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()
      for (const [name, input] of CHANNELS) {
        expect(typeof api[name]).toBe('function')
        api[name](input)
        expect(invoke).toHaveBeenCalledWith(name, input)
      }
    })

    it('public/preload 暴露 9 个文本阅读 API 并 invoke 对应通道', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../public/preload')
      const api = getApi()
      for (const [name, input] of CHANNELS) {
        expect(typeof api[name]).toBe('function')
        api[name](input)
        expect(invoke).toHaveBeenCalledWith(name, input)
      }
    })

    it('两份 preload 的 9 通道名完全一致', () => {
      const collect = (p: string) => {
        const { getApi } = mockElectron()
        loadPreload(p)
        const api = getApi()
        return CHANNELS.map(([name]) => (typeof api[name] === 'function' ? name : null))
      }
      const a = collect('../../electron/preload')
      restore()
      const b = collect('../../public/preload')
      expect(a).toEqual(CHANNELS.map(([name]) => name))
      expect(b).toEqual(CHANNELS.map(([name]) => name))
    })

    it('readTextChunk 通道不接受 byteOffset 之外的权威参数（input 原样传递，主进程校验）', () => {
      const { invoke, getApi } = mockElectron()
      loadPreload('../../electron/preload')
      const api = getApi()
      const input = { sessionId: 's1', cursorId: 'c1', maxChars: 5, operationId: 'o1', byteOffset: 100 }
      api.readTextChunk(input)
      expect(invoke).toHaveBeenCalledWith('readTextChunk', input)
    })
  })

  // ============================================================
  // 安全键 IPC 监听退订契约（第23阶段｜安全键 IPC 监听退订契约补齐）
  // 覆盖：electron/preload 与 public/preload 的 onSafetyKeyTriggered
  // 每次订阅创建独立包装函数并返回只移除自身包装函数的退订函数；
  // 禁止 removeAllListeners；回调无载荷桥接。setSafetyKey 通道一并验证。
  // 本区段不使用 any 类型逃逸：mock 调用记录经只读 unknown[] 辅助函数读取，
  // 包装函数在调用前必须经 typeof 收窄（SK-G1 为区段类型逃逸门禁）。
  // ============================================================
  describe('onSafetyKeyTriggered contract', () => {
    const SAFETY_KEY_CHANNEL = 'safety-key-triggered'

    // ---- 区段辅助：以类型安全方式读取 Vitest mock 调用记录（无 any）----
    type ChannelEntry = readonly unknown[]

    function findChannelCall(
      calls: readonly (readonly unknown[])[],
      channel: string
    ): ChannelEntry | undefined {
      return calls.find((entry) => entry[0] === channel)
    }

    function filterChannelCalls(
      calls: readonly (readonly unknown[])[],
      channel: string
    ): readonly (readonly unknown[])[] {
      return calls.filter((entry) => entry[0] === channel)
    }

    function requireListener(
      entry: ChannelEntry | undefined
    ): (...args: unknown[]) => void {
      const candidate = entry?.[1]
      if (typeof candidate !== 'function') {
        throw new Error('expected safety-key listener wrapper function')
      }
      return candidate as (...args: unknown[]) => void
    }

    for (const preloadPath of ['../../electron/preload', '../../public/preload']) {
      describe(preloadPath, () => {
        it('SK-01 注册 channel 正确：on 以 safety-key-triggered 与函数参数调用', () => {
          const { on, getApi } = mockElectron()
          loadPreload(preloadPath)
          const api = getApi()
          api.onSafetyKeyTriggered(() => undefined)
          expect(on).toHaveBeenCalledWith(SAFETY_KEY_CHANNEL, expect.any(Function))
          const call = findChannelCall(on.mock.calls, SAFETY_KEY_CHANNEL)
          expect(call).toBeDefined()
          expect(typeof call?.[1]).toBe('function')
        })

        it('SK-02 返回值确实是函数', () => {
          const { getApi } = mockElectron()
          loadPreload(preloadPath)
          const api = getApi()
          const off = api.onSafetyKeyTriggered(() => undefined)
          expect(typeof off).toBe('function')
        })

        it('SK-03 注册与移除使用同一包装函数引用', () => {
          const { on, removeListener, getApi } = mockElectron()
          loadPreload(preloadPath)
          const api = getApi()
          const off = api.onSafetyKeyTriggered(() => undefined)
          const call = findChannelCall(on.mock.calls, SAFETY_KEY_CHANNEL)
          const fn = call?.[1]
          off()
          expect(removeListener).toHaveBeenCalledWith(SAFETY_KEY_CHANNEL, fn)
          expect(removeListener.mock.calls[0][1]).toBe(fn)
        })

        it('SK-04 两个订阅者使用不同包装函数', () => {
          const { on, getApi } = mockElectron()
          loadPreload(preloadPath)
          const api = getApi()
          api.onSafetyKeyTriggered(() => undefined)
          api.onSafetyKeyTriggered(() => undefined)
          const calls = filterChannelCalls(on.mock.calls, SAFETY_KEY_CHANNEL)
          expect(calls.length).toBe(2)
          expect(calls[0][1]).not.toBe(calls[1][1])
        })

        it('SK-05 退订第一个不会移除第二个', () => {
          const { on, removeListener, removeAllListeners, getApi } = mockElectron()
          loadPreload(preloadPath)
          const api = getApi()
          const off1 = api.onSafetyKeyTriggered(() => undefined)
          const off2 = api.onSafetyKeyTriggered(() => undefined)
          const calls = filterChannelCalls(on.mock.calls, SAFETY_KEY_CHANNEL)
          const fn1 = calls[0][1]
          const fn2 = calls[1][1]
          off1()
          expect(removeListener).toHaveBeenCalledWith(SAFETY_KEY_CHANNEL, fn1)
          expect(removeListener).not.toHaveBeenCalledWith(SAFETY_KEY_CHANNEL, fn2)
          expect(removeAllListeners).not.toHaveBeenCalled()
          off2()
          expect(removeListener).toHaveBeenCalledWith(SAFETY_KEY_CHANNEL, fn2)
        })

        it('SK-06 正常订阅/退订路径不调用 removeAllListeners', () => {
          const { removeListener, removeAllListeners, getApi } = mockElectron()
          loadPreload(preloadPath)
          const api = getApi()
          const off1 = api.onSafetyKeyTriggered(() => undefined)
          const off2 = api.onSafetyKeyTriggered(() => undefined)
          off1()
          off2()
          expect(removeAllListeners).not.toHaveBeenCalled()
          expect(removeAllListeners.mock.calls.length).toBe(0)
          expect(removeListener.mock.calls.length).toBe(2)
        })

        it('SK-07 回调桥接正确：触发包装函数恰一次且不接收多余参数', () => {
          const { on, getApi } = mockElectron()
          loadPreload(preloadPath)
          const api = getApi()
          const cb = vi.fn()
          const off = api.onSafetyKeyTriggered(cb)
          const call = findChannelCall(on.mock.calls, SAFETY_KEY_CHANNEL)
          const fn = requireListener(call)
          // 主进程该事件无业务载荷，即使误带 event/参数也不应桥接给业务 callback
          fn({}, 'unexpected-payload')
          expect(cb).toHaveBeenCalledTimes(1)
          expect(cb.mock.calls[0].length).toBe(0)
          // 退订后再次触发不引发错误（退订已生效由 removeListener mock 断言覆盖）
          off()
          expect(() => fn()).not.toThrow()
        })

        it('SK-08 同一业务 callback 订阅两次仍生成两个独立包装函数，off1/off2 分别移除各自包装函数', () => {
          const { on, removeListener, getApi } = mockElectron()
          loadPreload(preloadPath)
          const api = getApi()
          const shared = vi.fn()
          const off1 = api.onSafetyKeyTriggered(shared)
          const off2 = api.onSafetyKeyTriggered(shared)
          const calls = filterChannelCalls(on.mock.calls, SAFETY_KEY_CHANNEL)
          expect(calls.length).toBe(2)
          const fn1 = calls[0][1]
          const fn2 = calls[1][1]
          expect(fn1).not.toBe(fn2)
          expect(off1).not.toBe(off2)
          off1()
          expect(removeListener).toHaveBeenCalledWith(SAFETY_KEY_CHANNEL, fn1)
          expect(removeListener).not.toHaveBeenCalledWith(SAFETY_KEY_CHANNEL, fn2)
          off2()
          expect(removeListener).toHaveBeenCalledWith(SAFETY_KEY_CHANNEL, fn2)
        })
      })
    }

    it('SK-09 两份 preload 的安全键监听行为完全一致', () => {
      const run = (p: string) => {
        const { on, removeListener, removeAllListeners, getApi } = mockElectron()
        loadPreload(p)
        const api = getApi()
        const cb = vi.fn()
        const off = api.onSafetyKeyTriggered(cb)
        const call = findChannelCall(on.mock.calls, SAFETY_KEY_CHANNEL)
        const fn = requireListener(call)
        fn()
        off()
        return {
          channel: call ? call[0] : null,
          offType: typeof off,
          cbTimes: cb.mock.calls.length,
          cbArgCount: cb.mock.calls[0] ? cb.mock.calls[0].length : -1,
          removedChannel: removeListener.mock.calls[0] ? removeListener.mock.calls[0][0] : null,
          sameFn: removeListener.mock.calls[0] ? removeListener.mock.calls[0][1] === fn : false,
          removeAllCalls: removeAllListeners.mock.calls.length,
        }
      }
      const a = run('../../electron/preload')
      restore()
      const b = run('../../public/preload')
      expect(a).toEqual(b)
      expect(a.channel).toBe(SAFETY_KEY_CHANNEL)
      expect(a.offType).toBe('function')
      expect(a.cbTimes).toBe(1)
      expect(a.cbArgCount).toBe(0)
      expect(a.sameFn).toBe(true)
      expect(a.removeAllCalls).toBe(0)
    })

    it('SK-10 setSafetyKey invoke set-safety-key 通道（两份 preload 行为一致）', () => {
      const run = (p: string) => {
        const { invoke, getApi } = mockElectron()
        loadPreload(p)
        const api = getApi()
        api.setSafetyKey(true, 'https://example.com')
        const call = findChannelCall(invoke.mock.calls, 'set-safety-key')
        return call ? call[0] : null
      }
      const a = run('../../electron/preload')
      restore()
      const b = run('../../public/preload')
      expect(a).toBe('set-safety-key')
      expect(b).toBe('set-safety-key')
    })

    it('SK-G1 安全键测试区段无类型逃逸（显式 any 标注与 ts 抑制指令均为零）', () => {
      // 检测模式全部动态拼接：禁用短语不以字面量出现在本文件源码中，
      // 避免自扫描把门禁自身的拼接源码或注释误判为违规（沿用 PLAN-029 判例）。
      const join = (head: string, tail: string) => head + tail
      const forbidden: string[] = [
        join('any', '[]'),
        join(':', ' any'),
        join('as ', 'any'),
        join('unknown ', 'as'),
        join('@ts-', 'ignore'),
        join('@ts-', 'nocheck'),
      ]
      const selfSource = readFileSync(resolve(process.cwd(), 'src/tests/preload-contract.spec.ts'), 'utf8')
      const marker = '安全键 IPC 监听退订契约'
      const markerIndex = selfSource.indexOf(marker)
      expect(markerIndex).toBeGreaterThanOrEqual(0)
      const section = selfSource.slice(markerIndex)
      const hits = forbidden.filter((needle) => section.includes(needle))
      expect(hits).toEqual([])
    })
  })
})
