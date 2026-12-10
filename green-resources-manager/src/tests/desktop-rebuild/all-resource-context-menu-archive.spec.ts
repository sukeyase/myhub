import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, nextTick, toRaw } from 'vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../../configs/batchImportResourceMap'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import BaseView from '../../components/BaseView.vue'
import MediaCard from '../../components/MediaCard.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import confirmService from '../../utils/ConfirmService'
import notify from '../../utils/NotificationService.ts'

type ResourceKey = 'Game' | 'Website'
type MenuItem = { key: string; icon: string; label: string; children?: MenuItem[] }
type PageConfig = {
  id: string
  name: string
  icon: string
  description: string
  settingsKey: string
  defaultPageSize: number
  resourceTypes: string[]
  type: string
  displayLayoutConfig: { minWidth: number; maxWidth: number }
  sortOptions: Array<{ id: string; label: string; field: string; order: 'asc' }>
  emptyStateConfig: { icon: string; title: string; description: string; buttonText: string; buttonAction: string }
  filterConfig: unknown[]
  dialogConfig: { addTitle: string; editTitle: string; addButtonText: string; editButtonText: string }
  toolbarConfig: { items: unknown[] }
}

const GAME_PAGE: PageConfig = {
  id: 'games',
  name: '游戏',
  icon: '',
  description: '',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [] },
}

const PAGE_ORDER = [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }]
const wrappers = new Set<VueWrapper>()
let previousElectronApi: unknown

const FunCardStub = defineComponent({
  name: 'FunCard',
  emits: ['click', 'contextmenu'],
  template: '<div class="fun-card-stub" @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)"><slot /></div>',
})

function simpleStub(template = '<div />') {
  return { template }
}

beforeEach(() => {
  previousElectronApi = (window as any).electronAPI
  setActivePinia(createPinia())
})

afterEach(async () => {
  for (const wrapper of [...wrappers].reverse()) {
    if (wrapper.exists()) wrapper.unmount()
  }
  wrappers.clear()
  await nextTick()
  if (previousElectronApi === undefined) Reflect.deleteProperty(window, 'electronAPI')
  else Object.assign(window, { electronAPI: previousElectronApi })
  vi.restoreAllMocks()
})

function makeResource(typeKey: ResourceKey, id: string, overrides: Record<string, unknown> = {}): BaseResources {
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[typeKey]
  if (!descriptor) throw new Error('Missing production resource descriptor: ' + typeKey)
  return descriptor.resourceClass.fromJSON({
    id,
    name: 'Display label ' + id,
    description: '',
    tags: [],
    resourcePath: 'C:\\QA\\' + id,
    resourceType: descriptor.resourceTypeValue,
    ...(typeKey === 'Game' ? { folderSize: 1 } : {}),
    isFavorite: false,
    ...overrides,
  }) as BaseResources
}

function setResourceField(resource: BaseResources, key: string, value: unknown): void {
  const record = resource as any
  const field = record[key]
  if (field !== null && typeof field === 'object' && 'value' in field) field.value = value
  else record[key] = value
}

function flattenItems(items: MenuItem[]): MenuItem[] {
  return items.flatMap(item => [item, ...(item.children ? flattenItems(item.children) : [])])
}

function menuItemsOf(wrapper: VueWrapper): MenuItem[] {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('Real FunContextMenu is not open')
  return menu.props('menuItems') as MenuItem[]
}

async function openResourceMenu(wrapper: VueWrapper, resource: BaseResources): Promise<MenuItem[]> {
  const menu = wrapper.findComponent(FunContextMenu)
  if (menu.exists() && menu.props('visible')) {
    const baseView = wrapper.findComponent(BaseView)
    if (baseView.exists()) (baseView.vm as any).closeContextMenu()
    await nextTick()
  }
  const card = wrapper.findAllComponents(MediaCard)
    .find(candidate => toRaw(candidate.props('item')) === toRaw(resource))
  if (!card) throw new Error('No real MediaCard was rendered for ' + BaseResources.extractPrimitiveValue(resource.id))
  await card.trigger('contextmenu', { button: 2, clientX: 120, clientY: 160 })
  await nextTick()
  await flushPromises()
  return menuItemsOf(wrapper)
}

function rowWithLabel(wrapper: VueWrapper, selector: string, label: string): HTMLElement | undefined {
  return wrapper.findAll<HTMLElement>(selector).map(row => row.element)
    .find(row => row.querySelector('.fun-context-label')?.textContent === label)
}

async function clickMenuKey(wrapper: VueWrapper, key: string): Promise<void> {
  const entries = menuItemsOf(wrapper)
  const group = entries.find(entry => entry.children?.some(child => child.key === key))
  if (group) {
    const groupRow = rowWithLabel(wrapper, '.fun-context-item', group.label)
    if (!groupRow) throw new Error('Rendered submenu group is missing: ' + group.label)
    groupRow.parentElement?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }))
    await nextTick()
    const child = group.children?.find(entry => entry.key === key)
    const childRow = child ? rowWithLabel(wrapper, '.fun-context-submenu .fun-context-item', child.label) : undefined
    if (!childRow) throw new Error('Rendered submenu action is missing: ' + key)
    childRow.click()
  } else {
    const entry = flattenItems(entries).find(item => item.key === key)
    const row = entry ? rowWithLabel(wrapper, '.fun-context-item', entry.label) : undefined
    if (!row) throw new Error('Rendered context menu does not contain ' + key)
    row.click()
  }
  await nextTick()
  await flushPromises()
}

async function mountGrv() {
  let storedChildRows: Array<Record<string, unknown>> = []
  const resolvedPath = (originalPath?: string) => {
    const basename = (originalPath || 'resource').split(/[\\/]/).pop() || 'resource'
    return 'D:\\resolved\\' + basename
  }
  const api: Record<string, any> = {
    readJsonFile: vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') return { success: true, data: PAGE_ORDER }
      if (filePath === 'configs/pages/GamePage.json') return { success: true, data: GAME_PAGE }
      return { success: false, error: 'not found' }
    }),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: storedChildRows })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    folderMove: vi.fn(async () => ({ ok: true })),
    folderMoveResources: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async (resourceType: string, data: Record<string, unknown>) => {
      const index = storedChildRows.findIndex(row =>
        String(row.id) === String(data.id) && String(row.resourceType) === resourceType,
      )
      if (index >= 0) storedChildRows[index] = { ...data }
      return { ok: true }
    }),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    sqliteAddResourceToPage: vi.fn(async () => ({ ok: true })),
    resolveResourcePath: vi.fn(async (_binding: unknown, originalPath?: string) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: resolvedPath(originalPath),
    })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    openExternal: vi.fn(async () => ({ success: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: false })),
    getFileStats: vi.fn(async (filePath: string) => {
      const isDirectory = filePath.toLowerCase().endsWith('owned-folder')
      return { success: true, isFile: !isDirectory, isDirectory, size: 1 }
    }),
    selectFolder: vi.fn(async () => ({ success: true, path: 'E:\\archives' })),
    compressFile: vi.fn(async (_sourcePath: string, archivePath: string) => ({
      success: true,
      archivePath,
      outputPath: archivePath,
    })),
    extractArchive: vi.fn(async (_archivePath: string, outputDir: string) => ({
      success: true,
      outputDir,
      outputPath: outputDir,
    })),
    testArchivePassword: vi.fn(async () => ({ success: true, passwordCorrect: true })),
    readArchivePasswords: vi.fn(async () => ({ success: true, passwords: [] })),
    writeArchivePasswords: vi.fn(async () => ({ success: true })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'activity-archive' } })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  Object.assign(window, { electronAPI: api })

  const { default: GenericResourceView } = await import('../../components/MyhubResourceView.vue')
  const { pageConfigLoader } = await import('../../configs/pages/PageConfigLoader.ts')
  await pageConfigLoader.ready()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
    ],
  })
  await router.push('/games')
  await router.isReady()
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: {
      'zh-CN': {
        home: { favoriteToggleOff: '收藏', favoriteToggleOn: '取消收藏' },
        categories: {
          contextMenu: { manage: '管理分类', batchAdd: '批量添加分类', batchRemove: '批量移出分类' },
          picker: { skippedInvalid: '跳过无效资源：{count}' },
        },
        common: { detail: { rightEmptyHint: '选择资源查看详情' } },
      },
    },
  })
  const wrapper = mount(GenericResourceView, {
    props: { resourceType: 'Game' },
    global: {
      plugins: [router, i18n],
      components: { 'fun-context-menu': FunContextMenu },
      stubs: {
        teleport: true,
        AdaptiveWorkspaceShell: { template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
        AppPageHeader: simpleStub(),
        LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
        ResourceContextPanel: simpleStub(),
        ResourceLibraryContextContent: simpleStub(),
        ResourceLibraryFolderTree: simpleStub(),
        TypeCapsuleBar: simpleStub(),
        FilterSidebar: simpleStub(),
        AppIcon: simpleStub('<span />'),
        'fun-card': FunCardStub,
        'fun-tag': simpleStub('<span />'),
        AlbumPagesGrid: simpleStub(),
        ComicViewer: simpleStub(),
        PdfReader: simpleStub(),
        TextReader: simpleStub(),
        EbookReader: simpleStub(),
        ContentView: simpleStub(),
        PathUpdateDialog: simpleStub(),
        ScraperUpdateDialog: simpleStub(),
        ResourceFolderEditDialog: simpleStub(),
        ExpandableResourceFolderCard: simpleStub(),
        FolderChildrenGrid: simpleStub(),
        FolderTreeChildren: false,
        FolderBreadcrumb: simpleStub(),
        FolderDeleteConfirmDialog: simpleStub(),
        FolderPickerDialog: simpleStub(),
        ResourceFolderCard: simpleStub(),
        FolderVideosGrid: simpleStub(),
        ResourcesEditDialog: simpleStub(),
        BatchAddTagDialog: simpleStub(),
        BatchDeleteTagDialog: simpleStub(),
        BatchDeleteConfirmDialog: simpleStub(),
        CategoryPickerDialog: simpleStub(),
        BookmarkImportDialog: simpleStub(),
        GroupCreateDialog: simpleStub(),
        GroupMergeConfirmDialog: simpleStub(),
        GroupSplitDialog: simpleStub(),
        MediaGroupDetailPanel: simpleStub(),
        RecommendationSection: simpleStub(),
      },
    },
    attachTo: document.body,
  })
  wrappers.add(wrapper)
  await flushPromises()
  await nextTick()
  return { wrapper, api }
}

beforeAll(async () => {
  await import('../../components/MyhubResourceView.vue')
})

describe('all-resource archive context-menu flow', () => {
  it('keeps extraction off an ordinary EXE and compresses the resolved file using its disk basename', async () => {
    const mounted = await mountGrv()
    const game = makeResource('Game', 'archive-file', {
      name: 'Editable display title',
      resourcePath: 'C:\\QA\\owned-game.exe',
    })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, game)
    await nextTick()
    const entries = await openResourceMenu(mounted.wrapper, game)
    const menuKeys = flattenItems(entries).map(item => item.key)
    expect(menuKeys).toEqual(expect.arrayContaining(['compress-to', 'compress-here']))
    expect(menuKeys).not.toContain('extract')
    expect(menuKeys).not.toContain('extract-here')

    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    const toast = vi.spyOn(notify, 'toast')
    await clickMenuKey(mounted.wrapper, 'compress-to')

    expect(mounted.api.resolveResourcePath).toHaveBeenCalled()
    expect(mounted.api.compressFile).toHaveBeenCalledWith(
      'D:\\resolved\\owned-game.exe',
      'E:\\archives\\owned-game.exe.zip',
    )
    expect(confirmation).toHaveBeenCalledWith(
      expect.stringContaining('D:\\resolved\\owned-game.exe'),
      '确认压缩',
    )
    expect(confirmation.mock.calls[0][0]).toContain('E:\\archives\\owned-game.exe.zip')
    expect(confirmation.mock.calls[0][0]).toContain('不会覆盖')
    expect(BaseResources.extractPrimitiveValue(game.resourcePath)).toBe('C:\\QA\\owned-game.exe')
    expect(toast).toHaveBeenCalledWith(
      'success',
      '压缩成功',
      'ZIP 已保存到：E:\\archives\\owned-game.exe.zip',
    )
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('compresses an actual directory beside its source and keeps file and folder targets separate', async () => {
    const mounted = await mountGrv()
    const folder = makeResource('Game', 'archive-folder', {
      name: 'Editable folder title',
      resourcePath: 'C:\\QA\\owned-folder',
    })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, folder)
    await nextTick()
    await openResourceMenu(mounted.wrapper, folder)
    vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    const toast = vi.spyOn(notify, 'toast')
    mounted.api.compressFile.mockRejectedValueOnce(new Error('synthetic archive API rejection'))

    await clickMenuKey(mounted.wrapper, 'compress-here')

    expect(mounted.api.selectFolder).not.toHaveBeenCalled()
    expect(mounted.api.compressFile).toHaveBeenCalledWith(
      'D:\\resolved\\owned-folder',
      'D:\\resolved\\owned-folder.zip',
    )
    expect(mounted.api.compressFile.mock.calls[0][1]).not.toContain('owned-folder\\owned-folder.zip')
    expect(toast).toHaveBeenCalledWith(
      'error',
      '压缩失败',
      '压缩或解压操作失败，请重试。',
    )
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('extracts CBZ into a new disk-stem directory and reports password archives for external handling', async () => {
    const mounted = await mountGrv()
    const comic = makeResource('Game', 'archive-cbz', {
      name: 'Editable archive title',
      resourcePath: 'C:\\QA\\owned-bundle.cbz',
    })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, comic)
    await nextTick()
    mounted.api.extractArchive
      .mockResolvedValueOnce({ success: true, outputDir: 'E:\\archives\\owned-bundle' })
      .mockResolvedValueOnce({
        success: false,
        code: 'PASSWORD_REQUIRED',
        requiresPassword: true,
        error: '压缩包需要密码',
      })
    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    const toast = vi.spyOn(notify, 'toast')

    const entries = await openResourceMenu(mounted.wrapper, comic)
    expect(flattenItems(entries).map(item => item.key)).toContain('extract')
    await clickMenuKey(mounted.wrapper, 'extract')
    expect(mounted.api.extractArchive).toHaveBeenNthCalledWith(
      1,
      'D:\\resolved\\owned-bundle.cbz',
      'E:\\archives\\owned-bundle',
    )
    expect(confirmation.mock.calls[0][0]).toContain('E:\\archives\\owned-bundle')
    expect(toast).toHaveBeenCalledWith(
      'success',
      '解压成功',
      '文件已解压到：E:\\archives\\owned-bundle',
    )

    await openResourceMenu(mounted.wrapper, comic)
    await clickMenuKey(mounted.wrapper, 'extract-here')
    expect(mounted.api.extractArchive).toHaveBeenNthCalledWith(
      2,
      'D:\\resolved\\owned-bundle.cbz',
      'D:\\resolved\\owned-bundle',
    )
    expect(toast).toHaveBeenCalledWith(
      'error',
      '解压失败',
      '该压缩包需要密码，请使用外部工具解压。',
    )
    expect(mounted.api.testArchivePassword).not.toHaveBeenCalled()
    expect(mounted.api.readArchivePasswords).not.toHaveBeenCalled()
    expect(mounted.api.writeArchivePasswords).not.toHaveBeenCalled()
  })

  it('does not expose extraction for RAR', async () => {
    const mounted = await mountGrv()
    const rar = makeResource('Game', 'archive-rar', { resourcePath: 'C:\\QA\\unsupported.rar' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, rar)
    await nextTick()
    const rarKeys = flattenItems(await openResourceMenu(mounted.wrapper, rar)).map(item => item.key)
    expect(rarKeys).toContain('compress-to')
    expect(rarKeys).not.toContain('extract')
    expect(rarKeys).not.toContain('extract-here')
  })

  it('does not expose archive actions or probe the local filesystem for Website URLs', async () => {
    const mounted = await mountGrv()
    const website = makeResource('Website', 'archive-website', {
      resourcePath: 'https://example.invalid/archive.zip',
    })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website)
    await nextTick()
    const websiteKeys = flattenItems(await openResourceMenu(mounted.wrapper, website)).map(item => item.key)
    expect(websiteKeys).not.toContain('compress-to')
    expect(websiteKeys).not.toContain('compress-here')
    expect(websiteKeys).not.toContain('extract')
    expect(websiteKeys).not.toContain('extract-here')
    expect(mounted.api.getFileStats).not.toHaveBeenCalled()
  })

  it.each(['resource path', 'StorageBinding'] as const)(
    'cancels before the archive IPC when the captured %s becomes stale',
    async changedField => {
      const mounted = await mountGrv()
      const game = makeResource('Game', 'archive-cancel', {
        resourcePath: 'C:\\QA\\cancel.exe',
        storageBinding: {
          version: 1,
          stableId: 'volser:1111-2222',
          identitySource: 'volume-serial',
          identityReliable: true,
          relativePath: 'cancel.exe',
          entryKind: 'file',
          originalDriveLetter: 'C:',
          volumeLabelHint: null,
          createdAt: '2026-10-31T00:00:00.000Z',
          updatedAt: '2026-10-31T00:00:00.000Z',
        },
      })
      mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, game)
      await nextTick()
      const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
      const firstMenu = await openResourceMenu(mounted.wrapper, game)
      expect(flattenItems(firstMenu).map(item => item.key)).toContain('compress-to')
      mounted.api.selectFolder.mockResolvedValueOnce({ success: false, error: 'cancelled' })
      await clickMenuKey(mounted.wrapper, 'compress-to')
      expect(confirmation).not.toHaveBeenCalled()
      expect(mounted.api.compressFile).not.toHaveBeenCalled()

      let releaseFolderSelection: (result: { success: boolean; path?: string }) => void = () => {}
      mounted.api.selectFolder.mockImplementationOnce(() => new Promise<{ success: boolean; path?: string }>(resolve => {
        releaseFolderSelection = resolve
      }))
      await openResourceMenu(mounted.wrapper, game)
      await clickMenuKey(mounted.wrapper, 'compress-to')
      expect(mounted.api.selectFolder).toHaveBeenCalledTimes(2)

      if (changedField === 'resource path') {
        setResourceField(game, 'resourcePath', 'C:\\QA\\replacement.exe')
      } else {
        setResourceField(game, 'storageBinding', {
          version: 1,
          stableId: 'volser:3333-4444',
          identitySource: 'volume-serial',
          identityReliable: true,
          relativePath: 'cancel.exe',
          entryKind: 'file',
          originalDriveLetter: 'C:',
          volumeLabelHint: null,
          createdAt: '2026-10-31T00:00:00.000Z',
          updatedAt: '2026-10-31T00:01:00.000Z',
        })
      }
      releaseFolderSelection({ success: true, path: 'E:\\archives' })
      await flushPromises()
      expect(confirmation).not.toHaveBeenCalled()
      expect(mounted.api.compressFile).not.toHaveBeenCalled()
    },
  )

  it('keeps an existing target and treats confirmation cancellation as no write', async () => {
    const mounted = await mountGrv()
    const game = makeResource('Game', 'archive-no-overwrite', {
      resourcePath: 'C:\\QA\\no-overwrite.exe',
    })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, game)
    await nextTick()
    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(false)
    const toast = vi.spyOn(notify, 'toast')

    await openResourceMenu(mounted.wrapper, game)
    mounted.api.selectFolder.mockResolvedValueOnce({ success: false, error: 'cancelled' })
    await clickMenuKey(mounted.wrapper, 'compress-to')
    expect(confirmation).not.toHaveBeenCalled()
    expect(mounted.api.compressFile).not.toHaveBeenCalled()

    await openResourceMenu(mounted.wrapper, game)
    mounted.api.selectFolder.mockResolvedValueOnce({ success: true, path: 'E:\\archives' })
    mounted.api.checkFileExists.mockResolvedValueOnce({ success: true, exists: true })
    await clickMenuKey(mounted.wrapper, 'compress-to')
    expect(toast).toHaveBeenCalledWith(
      'warning',
      '目标已存在',
      '不会覆盖已有文件或目录，请选择其他位置或取消。',
    )
    expect(confirmation).not.toHaveBeenCalled()
    expect(mounted.api.compressFile).not.toHaveBeenCalled()

    const archive = makeResource('Game', 'archive-existing-target', {
      resourcePath: 'C:\\QA\\already.zip',
    })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, archive)
    await nextTick()
    await openResourceMenu(mounted.wrapper, archive)
    mounted.api.checkFileExists.mockResolvedValueOnce({ success: true, exists: true })
    await clickMenuKey(mounted.wrapper, 'extract')
    expect(confirmation).not.toHaveBeenCalled()
    expect(mounted.api.extractArchive).not.toHaveBeenCalled()

    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, game)
    await nextTick()
    await openResourceMenu(mounted.wrapper, game)
    await clickMenuKey(mounted.wrapper, 'compress-here')
    expect(confirmation).toHaveBeenCalled()
    expect(mounted.api.compressFile).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })
})
