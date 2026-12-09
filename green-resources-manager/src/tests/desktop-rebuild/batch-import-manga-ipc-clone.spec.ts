import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { isProxy, nextTick } from 'vue'
import { deserialize, serialize } from 'node:v8'
import { Manga } from '../../configs/resources/manga'
import type { ImportCandidate } from '../../types/batch-import'
import type { CreateBindingResult, StorageBinding } from '../../types/storageBinding'

const CBZ_PATH = 'C:\\owned-fixtures\\manga\\Original.cbz'
const CBZ_ROOT = 'C:\\owned-fixtures\\manga'

const STORAGE_BINDING: StorageBinding = {
  version: 1,
  stableId: 'volser:1234-5678',
  identitySource: 'volume-serial',
  identityReliable: true,
  relativePath: 'manga/Original.cbz',
  entryKind: 'file',
  originalDriveLetter: 'C:',
  volumeLabelHint: 'OwnedFixtures',
  createdAt: '2026-11-11T00:00:00.000Z',
  updatedAt: '2026-11-11T00:00:00.000Z',
}

const CBZ_CANDIDATE: ImportCandidate = {
  absolutePath: CBZ_PATH,
  relativePath: 'Original.cbz',
  kind: 'file',
  name: 'Original.cbz',
  extension: '.cbz',
  suggestedResourceType: 'manga',
}

const PAGE_CONFIG = {
  id: 'images',
  name: '漫画',
  icon: '',
  settingsKey: 'images',
  defaultPageSize: 20,
  resourceTypes: ['Manga'],
  displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
  sortOptions: [],
  emptyStateConfig: { icon: '', title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
  toolbarConfig: { items: [{ type: 'button', action: 'showAddDialog' }] },
  dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
  filterConfig: [],
}

const ownedWrappers = new Set<{ unmount: () => void }>()

function unmountOwnedWrapper(wrapper: { unmount: () => void }): void {
  if (!ownedWrappers.delete(wrapper)) return
  wrapper.unmount()
}

type MountedMangaPage = {
  wrapper: { unmount: () => void }
  coordinator: any
  api: Record<string, any>
  getCloneError: () => string | null
  getAttemptedBindingIsProxy: () => boolean
  getTransportedPayload: () => unknown[]
}

async function mountMangaPage(
  bindingResult: CreateBindingResult,
  saveOutcome: 'ok' | 'false' | 'reject' = 'ok',
): Promise<MountedMangaPage> {
  const readJsonFile = vi.fn(async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return { success: true, data: [{ fileName: 'MangaPage.json', order: 1, isDefault: true, isHidden: false }] }
    }
    if (filePath === 'configs/pages/MangaPage.json') return { success: true, data: PAGE_CONFIG }
    return { success: false, error: `not found: ${filePath}` }
  })

  let cloneError: string | null = null
  let attemptedBindingIsProxy = false
  let transportedPayload: unknown[] = []
  const sqliteSavePageResources = vi.fn(async (_pageId: string, resources: unknown[]) => {
    attemptedBindingIsProxy = isProxy((resources[0] as any)?.storageBinding)
    try {
      // Model the renderer-to-preload V8 structured-clone boundary, not JSON serialization.
      transportedPayload = deserialize(serialize(resources)) as unknown[]
    } catch (error) {
      cloneError = error instanceof Error ? error.message : String(error)
      throw error
    }
    if (saveOutcome === 'reject') throw new Error('fixture IPC rejection')
    if (saveOutcome === 'false') return { ok: false, message: 'fixture IPC returned false' }
    return { ok: true }
  })

  const api: Record<string, any> = {
    readJsonFile,
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true, data: { id: 'new-folder', pageId: 'images', resourceType: 'manga', name: 'F' } })),
    folderUpdate: vi.fn(async () => ({ ok: true, data: {} })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources,
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    selectFolder: vi.fn(async () => ({ success: true, path: CBZ_ROOT })),
    scanImportCandidates: vi.fn(async () => ({ success: true, candidates: [CBZ_CANDIDATE], warnings: [] })),
    createStorageBinding: vi.fn(async () => bindingResult),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
  }
  ;(window as any).electronAPI = api

  // Load the real config/coordinator/GRV modules only after installing this test-owned IPC surface.
  vi.resetModules()
  const pageConfigModule = await import('../../configs/pages/PageConfigLoader')
  ;(pageConfigModule.PageConfigLoader as unknown as { instance: unknown }).instance = null
  const loader = pageConfigModule.PageConfigLoader.getInstance()
  await loader.ready()
  expect(loader.getPageConfig('images')).toBeTruthy()

  const coordinatorModule = await import('../../composables/useBatchImportCoordinator')
  coordinatorModule.__resetCoordinatorForTest()
  const GenericResourceView = (await import('../../components/MyhubResourceView.vue')).default
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const wrapper = mount(GenericResourceView, {
    props: { resourceType: 'Manga' },
    global: {
      plugins: [pinia, i18n],
      stubs: {
        BaseView: { template: '<div><slot /></div>' },
        FunGrid: { template: '<div><slot /></div>' },
        MediaCard: { template: '<div />' },
        ExpandableResourceFolderCard: { template: '<div />' },
        FolderChildrenGrid: { template: '<div />' },
        DetailPanel: { template: '<div />' },
        'fun-pagination': { template: '<div />' },
        'fun-empty-state': { template: '<div />' },
        'fun-context-menu': { template: '<div />' },
        GameToolbar: { template: '<div />' },
        ResourcesEditDialog: { template: '<div />' },
        ResourceFolderEditDialog: { template: '<div />' },
        FolderPickerDialog: { template: '<div />' },
        BookmarkImportDialog: { template: '<div />' },
        BatchAddTagDialog: { template: '<div />' },
        BatchDeleteTagDialog: { template: '<div />' },
        BatchDeleteConfirmDialog: { template: '<div />' },
        PathUpdateDialog: { template: '<div />' },
        ScraperUpdateDialog: { template: '<div />' },
        AlbumPagesGrid: { template: '<div />' },
        ComicViewer: { template: '<div />' },
        PdfReader: { template: '<div />' },
        TextReader: { template: '<div />' },
        EbookReader: { template: '<div />' },
        ContentView: { template: '<div />' },
        FolderVideosGrid: { template: '<div />' },
        'fun-button': { template: '<button><slot /></button>' },
      },
    },
  })
  ownedWrappers.add(wrapper)
  await nextTick()

  const coordinator = coordinatorModule.useBatchImportCoordinator()
  await vi.waitFor(() => expect(coordinator.getRegisteredContext('images')).toBeDefined(), { timeout: 3000 })
  return {
    wrapper,
    coordinator,
    api,
    getCloneError: () => cloneError,
    getAttemptedBindingIsProxy: () => attemptedBindingIsProxy,
    getTransportedPayload: () => transportedPayload,
  }
}

async function openRealPageContext(mounted: MountedMangaPage) {
  const context = mounted.coordinator.getRegisteredContext('images')
  expect(context).toMatchObject({ pageId: 'images', resourceType: 'Manga' })
  expect(await mounted.coordinator.openForResourcePage(context)).toBe(true)
  expect(mounted.coordinator.state.candidates).toHaveLength(1)
  expect(mounted.coordinator.state.candidates[0]).toMatchObject({ absolutePath: CBZ_PATH, extension: '.cbz' })
  return context
}

async function importThroughRealPageContext(mounted: MountedMangaPage) {
  await openRealPageContext(mounted)
  return mounted.coordinator.confirm([mounted.coordinator.state.candidates[0]], [])
}

afterEach(async () => {
  const cleanupErrors: unknown[] = []
  for (const wrapper of [...ownedWrappers]) {
    try {
      unmountOwnedWrapper(wrapper)
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  delete (window as any).electronAPI
  const coordinatorModule = await import('../../composables/useBatchImportCoordinator')
  coordinatorModule.__resetCoordinatorForTest()
  if (cleanupErrors.length > 0) throw cleanupErrors[0]
})

describe('batch Manga CBZ payload at the real GRV IPC structured-clone boundary', () => {
  describe('with a supported storage binding', () => {
    let mounted: MountedMangaPage

    beforeEach(async () => {
      mounted = await mountMangaPage({ success: true, data: { binding: STORAGE_BINDING } })
    })

    it('saves a non-empty StorageBinding after the actual GRV context calls sqliteSavePageResources', async () => {
      const summary = await importThroughRealPageContext(mounted)

      expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledWith('images', expect.any(Array))
      expect(mounted.getCloneError()).toBeNull()
      expect(mounted.getAttemptedBindingIsProxy()).toBe(false)
      expect(summary).toMatchObject({ succeeded: 1, failed: 0 })
      expect(mounted.getTransportedPayload()[0]).toMatchObject({
        resourceType: 'manga',
        name: 'Original',
        resourcePath: CBZ_PATH,
        storageBinding: STORAGE_BINDING,
        openWith: null,
        parentFolderId: null,
      })
    })
  })

  it('uses a plain Manga model with a non-empty binding as a serializer positive control', () => {
    const rawManga = Manga.fromJSON({
      id: 'raw-manga-cbz',
      resourceType: 'manga',
      name: 'Original',
      resourcePath: CBZ_PATH,
      storageBinding: STORAGE_BINDING,
    })
    const payload = [rawManga.getSaveData()]

    expect(isProxy(payload[0]?.storageBinding)).toBe(false)
    expect(deserialize(serialize(payload))).toMatchObject([{
      resourceType: 'manga',
      resourcePath: CBZ_PATH,
      storageBinding: STORAGE_BINDING,
    }])
  })

  it('does not fail through the real GRV save owner when binding creation is unsupported and the field stays empty', async () => {
    const mounted = await mountMangaPage({
      success: false,
      error: { code: 'UNSUPPORTED', message: 'fixture has no stable volume binding' },
    })
    try {
      const summary = await importThroughRealPageContext(mounted)

      expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      expect(mounted.getCloneError()).toBeNull()
      expect(summary).toMatchObject({ succeeded: 1, failed: 0 })
      expect(mounted.getTransportedPayload()[0]).toMatchObject({
        resourceType: 'manga',
        resourcePath: CBZ_PATH,
        storageBinding: null,
      })
    } finally {
      unmountOwnedWrapper(mounted.wrapper)
    }
  })

  it.each(['false', 'reject'] as const)('fails and rolls back only the imported CBZ when IPC %s', async (saveOutcome) => {
    const mounted = await mountMangaPage(
      { success: true, data: { binding: STORAGE_BINDING } },
      saveOutcome,
    )
    try {
      const context = await openRealPageContext(mounted)
      const { Manga: PageManga } = await import('../../configs/resources/manga')
      const existingPath = 'C:\\owned-fixtures\\manga\\Existing'
      const existing = PageManga.fromJSON({
        id: 'existing-manga',
        resourceType: 'manga',
        name: 'Existing',
        resourcePath: existingPath,
        storageBinding: null,
      })
      context.existingItems.value.push(existing)

      const summary = await mounted.coordinator.confirm([mounted.coordinator.state.candidates[0]], [])

      expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      expect(mounted.getCloneError()).toBeNull()
      expect(summary).toMatchObject({ succeeded: 0, failed: 1 })
      expect(summary?.items[0]?.reason).toContain('saveFailed:')
      expect(summary?.items[0]?.reason).toContain(
        saveOutcome === 'false' ? 'fixture IPC returned false' : 'fixture IPC rejection',
      )
      expect(mounted.getTransportedPayload()).toHaveLength(2)
      expect(mounted.getTransportedPayload()[0]).toMatchObject({
        id: 'existing-manga',
        name: 'Existing',
        resourcePath: existingPath,
      })
      expect(mounted.getTransportedPayload()[1]).toMatchObject({
        resourceType: 'manga',
        resourcePath: CBZ_PATH,
        storageBinding: STORAGE_BINDING,
      })
      expect(context.existingItems.value).toHaveLength(1)
      expect(context.existingItems.value[0]?.getSaveData()).toMatchObject({
        id: 'existing-manga',
        resourcePath: existingPath,
      })
    } finally {
      unmountOwnedWrapper(mounted.wrapper)
    }
  })
})
