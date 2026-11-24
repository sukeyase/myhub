import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, nextTick, toRaw } from 'vue'
import { readFileSync } from 'node:fs'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../../configs/batchImportResourceMap'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import BaseView from '../../components/BaseView.vue'
import MediaCard from '../../components/MediaCard.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { useGameRunningStore } from '../../stores/game-running'
import i18n from '../../locales'
import notify from '../../utils/NotificationService.ts'
import saveManager from '../../utils/SaveManager.ts'

type ExecutableType = 'Game' | 'Software' | 'Novel'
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

function makePageConfig(): PageConfig {
  return {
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
}

const GAME_PAGE = makePageConfig()
const AUDIO_PAGE = { ...GAME_PAGE, id: 'audio', name: '音频', settingsKey: 'audio', resourceTypes: ['Audio'], type: 'Audio' }
const ANIME_PAGE = { ...GAME_PAGE, id: 'anime-series', name: '番剧', settingsKey: 'anime-series', resourceTypes: ['Anime'], type: 'Anime' }
const PAGE_ORDER = [
  { fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false },
  { fileName: 'AudioPage.json', order: 2, isDefault: true, isHidden: false },
  { fileName: 'AnimePage.json', order: 3, isDefault: true, isHidden: false },
]

function simpleStub(template = '<div />') {
  return { template }
}

const FunCardStub = defineComponent({
  name: 'FunCard',
  emits: ['click', 'contextmenu'],
  template: '<div class="fun-card-stub" @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)"><slot /></div>',
})

function makeResource(typeKey: ExecutableType, id: string, overrides: Record<string, unknown> = {}): BaseResources {
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[typeKey]
  const raw = {
    id,
    name: `QA-${typeKey}-${id}`,
    description: '',
    tags: [],
    resourcePath: `C:\\QA\\${id}${typeKey === 'Novel' ? '.epub' : '.exe'}`,
    resourceType: descriptor.resourceTypeValue,
    ...(typeKey === 'Game' || typeKey === 'Software' ? { folderSize: 1 } : {}),
    isFavorite: false,
    ...overrides,
  }
  return descriptor.resourceClass.fromJSON(raw) as BaseResources
}

function flattenItems(items: MenuItem[]): MenuItem[] {
  return items.flatMap((item) => [item, ...(item.children ? flattenItems(item.children) : [])])
}

function menuItemsOf(wrapper: VueWrapper): MenuItem[] {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('Real FunContextMenu is not open')
  return menu.props('menuItems') as MenuItem[]
}

function menuItemDom(label: string): HTMLElement {
  const element = Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find((candidate) => candidate.querySelector('.fun-context-label')?.textContent === label)
  if (!element) throw new Error(`Rendered context-menu row is missing: ${label}`)
  return element
}

function resourceCard(wrapper: VueWrapper, resource: BaseResources) {
  const card = wrapper.findAllComponents(MediaCard).find((candidate) =>
    toRaw(candidate.props('item')) === toRaw(resource),
  )
  if (!card) throw new Error(`No real MediaCard was rendered for ${BaseResources.extractPrimitiveValue(resource.id)}`)
  return card
}

async function openResourceMenu(wrapper: VueWrapper, resource: BaseResources): Promise<MenuItem[]> {
  await resourceCard(wrapper, resource).trigger('contextmenu', { button: 2, clientX: 130, clientY: 170 })
  await nextTick()
  await flushPromises()
  return menuItemsOf(wrapper)
}

async function clickMenuKey(wrapper: VueWrapper, key: string): Promise<void> {
  const item = flattenItems(menuItemsOf(wrapper)).find((entry) => entry.key === key)
  if (!item) throw new Error(`Real context menu does not contain ${key}`)
  menuItemDom(item.label).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await nextTick()
  await flushPromises()
}

function terminationButton(label: string) {
  const dialog = document.querySelector<HTMLElement>('.resource-terminate-dialog[role="dialog"]')
  const button = Array.from(dialog?.querySelectorAll('button') ?? [])
    .find(candidate => candidate.textContent?.trim() === label || candidate.getAttribute('aria-label') === label)
  if (!button) throw new Error('Missing termination button: ' + label)
  return new DOMWrapper(button)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function readExecutableMenuLocale(locale: string) {
  const document = JSON.parse(readFileSync(`src/locales/${locale}/common.json`, 'utf8')) as {
    executableMenu?: Record<string, unknown>
  }
  return document.executableMenu
}

function stateChangedToast() {
  return [
    'warning',
    String(i18n.global.t('common.executableMenu.stateChangedTitle')),
    String(i18n.global.t('common.executableMenu.stateChangedBody')),
  ] as const
}

const wrappers = new Set<VueWrapper>()
let previousElectronApi: unknown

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

async function mountGrv(resources: BaseResources[] = []) {
  const resolveResourcePath = vi.fn(async () => ({
    success: true,
    status: 'AVAILABLE',
    resolvedPath: 'C:\\QA\\resolved.exe',
  }))
  const launchGame = vi.fn(async () => ({ success: true, pid: 4821, windowTitles: ['QA game window'] }))
  const launchGameWithLocale = vi.fn(async () => ({ success: true, pid: 4822, windowTitles: ['QA locale window'] }))
  const terminateGame = vi.fn(async (_path: string, _name: string) => ({ success: true, pid: 4821 }))
  const api: Record<string, any> = {
    readJsonFile: vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') return { success: true, data: PAGE_ORDER }
      if (filePath === 'configs/pages/GamePage.json') return { success: true, data: GAME_PAGE }
      if (filePath === 'configs/pages/AudioPage.json') return { success: true, data: AUDIO_PAGE }
      if (filePath === 'configs/pages/AnimePage.json') return { success: true, data: ANIME_PAGE }
      return { success: false, error: 'not found' }
    }),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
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
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    sqliteAddResourceToPage: vi.fn(async () => ({ ok: true })),
    resolveResourcePath,
    launchGame,
    launchGameWithLocale,
    terminateGame,
    openFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    openExternal: vi.fn(async () => ({ success: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'activity-owned' } })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  Object.assign(window, { electronAPI: api })

  const { default: GenericResourceView } = await import('../../components/GenericResourceView.vue')
  const { pageConfigLoader } = await import('../../configs/pages/PageConfigLoader.ts')
  await pageConfigLoader.ready()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/audio', name: 'audio', component: { template: '<div />' } },
      { path: '/anime-series', name: 'anime-series', component: { template: '<div />' } },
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
        common: {
          detail: { rightEmptyHint: '选择资源查看详情' },
          executableMenu: {
            forceStopGame: '强制结束游戏…',
            forceStopSoftware: '强制结束软件…',
            stateChangedTitle: '运行状态已变化',
            stateChangedBody: '请重新打开菜单后再操作。',
          },
        },
      },
    },
  })
  const wrapper = mount(GenericResourceView, {
    props: { resourceType: 'Game' },
    global: {
      plugins: [router, i18n],
      components: { 'fun-context-menu': FunContextMenu },
      stubs: {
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
        ScraperUpdateDialog: simpleStub(),
        ResourceFolderEditDialog: simpleStub(),
        ExpandableResourceFolderCard: simpleStub(),
        FolderChildrenGrid: simpleStub(),
        FolderTreeChildren: simpleStub(),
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
  try {
    await flushPromises()
    await nextTick()
    if (resources.length > 0) wrapper.vm.items.splice(0, wrapper.vm.items.length, ...resources)
    await nextTick()
    return { wrapper, api }
  } catch (error) {
    wrapper.unmount()
    wrappers.delete(wrapper)
    throw error
  }
}

describe('running executable context-menu state projection', () => {
  beforeAll(async () => {
    const previousApi = (window as any).electronAPI
    let wrapper: VueWrapper | undefined
    try {
      // Warm the large view import and mount outside the behavior tests' 5s budget.
      setActivePinia(createPinia())
      const prewarmed = await mountGrv()
      wrapper = prewarmed.wrapper
    } finally {
      if (wrapper?.exists()) wrapper.unmount()
      if (wrapper) wrappers.delete(wrapper)
      await nextTick()
      if (previousApi === undefined) Reflect.deleteProperty(window, 'electronAPI')
      else Object.assign(window, { electronAPI: previousApi })
    }
  })

  it('projects a pending path comparison without probing or saving either path', async () => {
    const game = makeResource('Game', 'path-presentation', { name: '路径展示 #100%', resourcePath: '' })
    const oldPath = 'C:\\旧目录\\app #100%.exe'
    const newPath = 'D:\\新目录\\app #100%.exe'
    Object.assign(game, { executablePath: { value: oldPath } })
    const mounted = await mountGrv([game])
    const effects = [mounted.api.resolveResourcePath, mounted.api.getFileStats,
      mounted.api.sqliteSaveResource, mounted.api.sqliteSavePageResources]
    effects.forEach(effect => effect.mockClear())
    mounted.wrapper.vm.pathUpdateInfo = { existingItem: game, newPath, newFileName: 'app #100%.exe' }
    mounted.wrapper.vm.showPathUpdateDialog = true
    await nextTick()
    await flushPromises()

    const dialog = document.querySelector<HTMLElement>('.path-update-dialog')!
    expect(dialog.getAttribute('aria-label')).toBe('更新游戏路径')
    expect(dialog.textContent).toContain('路径展示 #100%')
    expect(Array.from(dialog.querySelectorAll('code')).map(element => element.textContent)).toEqual([oldPath, newPath])
    effects.forEach(effect => expect(effect).not.toHaveBeenCalled())
    expect(BaseResources.extractPrimitiveValue(game.resourcePath)).toBe('')
    expect((game as any).executablePath.value).toBe(oldPath)
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    expect(document.querySelector('.path-update-dialog')).toBeNull()
    effects.forEach(effect => expect(effect).not.toHaveBeenCalled())
  })

  it('opens the shared termination sheet from the real menu and releases focus for every dismissal', async () => {
    const game = makeResource('Game', 'modal-focus-target')
    const mounted = await mountGrv([game])
    useGameRunningStore().addRunningGame({ id: 'modal-focus-target', pid: 4481, windowTitles: [], gameName: 'Focus target' })
    const opener = resourceCard(mounted.wrapper, game).element as HTMLElement
    opener.tabIndex = 0

    for (const dismissal of ['Escape', '关闭', '取消', 'backdrop']) {
      opener.focus()
      await openResourceMenu(mounted.wrapper, game)
      await clickMenuKey(mounted.wrapper, 'terminate')
      const dialog = document.querySelector<HTMLElement>('.resource-terminate-dialog')!
      expect(dialog.closest('.generic-resource-view')).toBeNull()
      expect(dialog.getAttribute('aria-modal')).toBe('true')
      expect(dialog.querySelector('.fun-modal__content')).not.toBeNull()
      const cancel = terminationButton('取消').element
      expect(document.activeElement).toBe(cancel)
      expect(opener.closest('[inert]')).not.toBeNull()
      const close = terminationButton('关闭').element
      const confirm = terminationButton('确认结束').element
      confirm.focus()
      confirm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      expect(document.activeElement).toBe(close)
      close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
      expect(document.activeElement).toBe(confirm)

      if (dismissal === 'Escape') dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      else if (dismissal === 'backdrop') dialog.querySelector('.fun-modal__overlay')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      else await terminationButton(dismissal).trigger('click')
      await nextTick()
      expect(document.querySelector('.resource-terminate-dialog')).toBeNull()
      expect(opener.closest('[inert]')).toBeNull()
      expect(document.activeElement).toBe(opener)
      expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    }

    await openResourceMenu(mounted.wrapper, game)
    await clickMenuKey(mounted.wrapper, 'terminate')
    mounted.wrapper.unmount()
    await nextTick()
    expect(document.querySelector('.resource-terminate-dialog')).toBeNull()
    expect(document.body.querySelector('[inert]')).toBeNull()
  })

  it('projects only actual game/software executables and preserves normal launch/locale/card behavior', async () => {
    const game = makeResource('Game', 'menu-running-game', { name: 'QA menu game' })
    const software = makeResource('Software', 'menu-running-software', { name: 'QA menu software' })
    const novel = makeResource('Novel', 'menu-running-game', { name: 'QA same-id novel' })
    const mounted = await mountGrv([game, software, novel])
    const runningStore = useGameRunningStore()
    runningStore.addRunningGame({ id: 'menu-running-game', pid: 3201, windowTitles: [], gameName: 'QA menu game' })
    const toast = vi.spyOn(notify, 'toast')
    const settings = vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ game: { localeEmulatorPath: 'C:\\QA\\LEProc.exe' } } as any)

    const runningGameItems = await openResourceMenu(mounted.wrapper, game)
    const runningGameFlat = flattenItems(runningGameItems)
    expect(runningGameFlat.some((item) => item.key === 'terminate' && item.icon === 'icon:stop' &&
      item.label === String(i18n.global.t('common.executableMenu.forceStopGame')))).toBe(true)
    expect(runningGameFlat.filter((item) => item.key === 'terminate')).toHaveLength(1)
    expect(runningGameFlat.findIndex((item) => item.key === 'toggleFavorite')).toBe(
      runningGameFlat.findIndex((item) => item.key === 'terminate') + 1,
    )
    expect(runningGameFlat.some((item) => item.key === 'launch' || item.key === 'launchWithLocale')).toBe(false)
    const consumedTerminateLeaf = runningGameFlat.find((item) => item.key === 'terminate')!
    await clickMenuKey(mounted.wrapper, 'terminate')
    ;(mounted.wrapper.findComponent(BaseView).vm as any).handleContextMenuClick(consumedTerminateLeaf)
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)
    expect(toRaw(mounted.wrapper.vm.resourceToTerminate)).toBe(toRaw(game))
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    await terminationButton('取消').trigger('click')
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()

    await openResourceMenu(mounted.wrapper, game)
    await clickMenuKey(mounted.wrapper, 'terminate')
    mounted.api.terminateGame.mockResolvedValueOnce({ success: true, pid: 3201 })
    await terminationButton('确认结束').trigger('click')
    await flushPromises()
    expect(mounted.api.terminateGame).toHaveBeenCalledTimes(1)
    expect(mounted.api.terminateGame).toHaveBeenCalledWith('C:\\QA\\menu-running-game.exe', 'QA menu game')
    expect(runningStore.getRunningGame('menu-running-game')).toBeUndefined()

    const softwareItems = await openResourceMenu(mounted.wrapper, software)
    expect(flattenItems(softwareItems).map((item) => item.key)).toContain('launch')
    expect(flattenItems(softwareItems).some((item) => item.key === 'terminate' || item.key === 'launchWithLocale')).toBe(false)
    await clickMenuKey(mounted.wrapper, 'launch')
    expect(mounted.api.launchGame).toHaveBeenCalledTimes(1)
    expect(mounted.api.launchGame).toHaveBeenCalledWith('C:\\QA\\resolved.exe', 'QA menu software')
    expect(mounted.api.launchGameWithLocale).not.toHaveBeenCalled()
    expect(mounted.api.terminateGame).toHaveBeenCalledTimes(1)

    const plainGame = makeResource('Game', 'menu-running-plain-game', { name: 'QA plain game' })
    mounted.wrapper.vm.items.push(plainGame)
    await nextTick()
    const plainGameItems = flattenItems(await openResourceMenu(mounted.wrapper, plainGame))
    expect(plainGameItems.find((item) => item.key === 'launch')?.label).toBe('启动游戏')
    expect(plainGameItems.find((item) => item.key === 'launchWithLocale')?.label).toBe('转区启动')
    await clickMenuKey(mounted.wrapper, 'launch')
    expect(mounted.api.launchGame).toHaveBeenCalledTimes(2)
    expect(mounted.api.launchGame).toHaveBeenLastCalledWith('C:\\QA\\resolved.exe', 'QA plain game')
    expect(mounted.api.launchGameWithLocale).not.toHaveBeenCalled()
    expect(mounted.api.terminateGame).toHaveBeenCalledTimes(1)

    const runningSoftware = makeResource('Software', 'menu-running-software-stop', { name: 'QA software stop' })
    mounted.wrapper.vm.items.push(runningSoftware)
    runningStore.addRunningGame({ id: 'menu-running-software-stop', pid: 3202, windowTitles: [], gameName: 'QA software stop' })
    await nextTick()
    const runningSoftwareItems = flattenItems(await openResourceMenu(mounted.wrapper, runningSoftware))
    expect(runningSoftwareItems.some((item) => item.key === 'terminate' && item.icon === 'icon:stop' &&
      item.label === String(i18n.global.t('common.executableMenu.forceStopSoftware')))).toBe(true)
    expect(runningSoftwareItems.filter((item) => item.key === 'terminate')).toHaveLength(1)
    expect(runningSoftwareItems.some((item) => item.key === 'launch')).toBe(false)
    await clickMenuKey(mounted.wrapper, 'terminate')
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)
    await terminationButton('取消').trigger('click')
    expect(mounted.api.terminateGame).toHaveBeenCalledTimes(1)

    runningStore.addRunningGame({ id: 'menu-running-game', pid: 3203, windowTitles: [], gameName: 'QA menu game' })
    const novelItems = flattenItems(await openResourceMenu(mounted.wrapper, novel))
    expect(novelItems.map((item) => item.key)).toContain('read')
    expect(novelItems.some((item) => item.key === 'terminate' || item.key === 'launchWithLocale')).toBe(false)
    ;(mounted.wrapper.findComponent(BaseView).vm as any).closeContextMenu()
    await nextTick()

    const localeGame = makeResource('Game', 'menu-running-locale-game', { name: 'QA locale game' })
    mounted.wrapper.vm.items.push(localeGame)
    await nextTick()
    const stoppedLocaleGame = await openResourceMenu(mounted.wrapper, localeGame)
    expect(flattenItems(stoppedLocaleGame).map((item) => item.key)).toContain('launchWithLocale')
    await clickMenuKey(mounted.wrapper, 'launchWithLocale')
    expect(settings).toHaveBeenCalled()
    expect(mounted.api.launchGameWithLocale).toHaveBeenCalledTimes(1)
    expect(mounted.api.launchGameWithLocale).toHaveBeenCalledWith('C:\\QA\\LEProc.exe', 'C:\\QA\\resolved.exe', 'QA locale game')
    expect(mounted.api.terminateGame).toHaveBeenCalledTimes(1)

    const gameClass = PRODUCTION_RESOURCE_CLASS_MAP.Game.resourceClass as any
    const staticGameMenu = gameClass.contextMenuItems as MenuItem[]
    expect(staticGameMenu.find((item) => item.key === 'launch')?.label).toBe('启动游戏')
    expect(staticGameMenu.some((item) => item.key === 'launchWithLocale')).toBe(true)

    const localeEntries = ['zh-CN', 'zh-TW', 'en', 'ja'].map(readExecutableMenuLocale)
    for (const locale of localeEntries) {
      expect(typeof locale?.forceStopGame).toBe('string')
      expect(typeof locale?.forceStopSoftware).toBe('string')
      expect(typeof locale?.stateChangedTitle).toBe('string')
      expect(typeof locale?.stateChangedBody).toBe('string')
      expect(String(locale?.forceStopGame)).not.toContain('common.executableMenu')
    }
    // A normal card action still follows the shared default running guard and opens the same confirmation.
    const runningCard = resourceCard(mounted.wrapper, game)
    runningStore.addRunningGame({ id: 'menu-running-game', pid: 3203, windowTitles: [], gameName: 'QA menu game' })
    await nextTick()
    await runningCard.vm.emitResourceAction(new MouseEvent('click'))
    await flushPromises()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)
    expect(toRaw(mounted.wrapper.vm.resourceToTerminate)).toBe(toRaw(game))
    expect(mounted.api.terminateGame).toHaveBeenCalledTimes(1)
  })

  it('rejects stale menu snapshots before click and after deferred path resolution without launch effects', async () => {
    const startNowGame = makeResource('Game', 'menu-started-before-click', { name: 'QA stale game' })
    const stopNowGame = makeResource('Game', 'menu-stopped-before-click', { name: 'QA stale stop game' })
    const replaceBeforeClick = makeResource('Game', 'menu-replaced-before-click', { name: 'QA menu resource A' })
    const replaceDuringResolve = makeResource('Game', 'menu-replaced-during-resolve', { name: 'QA resource A' })
    const deferredLaunch = makeResource('Game', 'menu-deferred-launch', { name: 'QA deferred launch' })
    const deferredLocale = makeResource('Game', 'menu-deferred-locale', { name: 'QA deferred locale' })
    const mounted = await mountGrv([startNowGame, stopNowGame, replaceBeforeClick, replaceDuringResolve, deferredLaunch, deferredLocale])
    const runningStore = useGameRunningStore()
    const toast = vi.spyOn(notify, 'toast')
    const settings = vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ game: { localeEmulatorPath: 'C:\\QA\\LEProc.exe' } } as any)

    await openResourceMenu(mounted.wrapper, startNowGame)
    runningStore.addRunningGame({ id: 'menu-started-before-click', pid: 3311, windowTitles: [], gameName: 'QA stale game' })
    toast.mockClear()
    mounted.api.resolveResourcePath.mockClear()
    await clickMenuKey(mounted.wrapper, 'launch')
    expect(toast).toHaveBeenCalledWith(...stateChangedToast())
    expect(mounted.api.resolveResourcePath).not.toHaveBeenCalled()
    expect(mounted.api.launchGame).not.toHaveBeenCalled()
    expect(mounted.api.launchGameWithLocale).not.toHaveBeenCalled()
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)

    await openResourceMenu(mounted.wrapper, replaceBeforeClick)
    const replacementBeforeClick = makeResource('Game', 'menu-replaced-before-click', { name: 'QA menu resource B' })
    mounted.wrapper.vm.items.splice(2, 1, replacementBeforeClick)
    toast.mockClear()
    mounted.api.resolveResourcePath.mockClear()
    await clickMenuKey(mounted.wrapper, 'launch')
    expect(mounted.api.resolveResourcePath).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalledWith(...stateChangedToast())
    expect(mounted.api.launchGame).not.toHaveBeenCalled()
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()

    runningStore.addRunningGame({ id: 'menu-stopped-before-click', pid: 3312, windowTitles: [], gameName: 'QA stale stop game' })
    await openResourceMenu(mounted.wrapper, stopNowGame)
    runningStore.removeRunningGame('menu-stopped-before-click')
    toast.mockClear()
    await clickMenuKey(mounted.wrapper, 'terminate')
    expect(toast).toHaveBeenCalledWith(...stateChangedToast())
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()

    const replacementGate = deferred<{ success: true; status: 'AVAILABLE'; resolvedPath: string }>()
    mounted.api.resolveResourcePath.mockImplementationOnce(() => replacementGate.promise)
    await openResourceMenu(mounted.wrapper, replaceDuringResolve)
    await clickMenuKey(mounted.wrapper, 'launch')
    expect(mounted.api.resolveResourcePath).toHaveBeenCalledTimes(1)
    const replacement = makeResource('Game', 'menu-replaced-during-resolve', { name: 'QA resource B' })
    mounted.wrapper.vm.items.splice(3, 1, replacement)
    replacementGate.resolve({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\QA\\resolved.exe' })
    toast.mockClear()
    await flushPromises()
    await nextTick()
    expect(toast).not.toHaveBeenCalledWith(...stateChangedToast())
    expect(mounted.api.launchGame).not.toHaveBeenCalled()
    expect(mounted.api.launchGameWithLocale).not.toHaveBeenCalled()
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(mounted.api.activityAdd).not.toHaveBeenCalled()

    const launchGate = deferred<{ success: true; status: 'AVAILABLE'; resolvedPath: string }>()
    mounted.api.resolveResourcePath.mockImplementationOnce(() => launchGate.promise)
    await openResourceMenu(mounted.wrapper, deferredLaunch)
    await clickMenuKey(mounted.wrapper, 'launch')
    runningStore.addRunningGame({ id: 'menu-deferred-launch', pid: 3321, windowTitles: [], gameName: 'QA deferred launch' })
    launchGate.resolve({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\QA\\resolved.exe' })
    toast.mockClear()
    await flushPromises()
    expect(toast).toHaveBeenCalledWith(...stateChangedToast())
    expect(mounted.api.launchGame).not.toHaveBeenCalled()
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.activityAdd).not.toHaveBeenCalled()

    const localeGate = deferred<{ success: true; status: 'AVAILABLE'; resolvedPath: string }>()
    mounted.api.resolveResourcePath.mockImplementationOnce(() => localeGate.promise)
    await openResourceMenu(mounted.wrapper, deferredLocale)
    await clickMenuKey(mounted.wrapper, 'launchWithLocale')
    runningStore.addRunningGame({ id: 'menu-deferred-locale', pid: 3322, windowTitles: [], gameName: 'QA deferred locale' })
    localeGate.resolve({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\QA\\resolved.exe' })
    toast.mockClear()
    settings.mockClear()
    await flushPromises()
    expect(toast).toHaveBeenCalledWith(...stateChangedToast())
    expect(settings).not.toHaveBeenCalled()
    expect(mounted.api.launchGameWithLocale).not.toHaveBeenCalled()
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.activityAdd).not.toHaveBeenCalled()
  })

  it('checks the captured pid/startTime at confirmation and does not let an older completion clear a newer target', async () => {
    const game = makeResource('Game', 'menu-confirm-target', { name: 'QA confirm target' })
    const now = vi.spyOn(Date, 'now').mockReturnValue(100)
    const mounted = await mountGrv([game])
    const runningStore = useGameRunningStore()
    const toast = vi.spyOn(notify, 'toast')
    runningStore.addRunningGame({ id: 'menu-confirm-target', pid: 4401, windowTitles: [], gameName: 'QA confirm target' })
    const initialStartTime = runningStore.getRunningGame('menu-confirm-target')?.startTime

    await openResourceMenu(mounted.wrapper, game)
    await clickMenuKey(mounted.wrapper, 'terminate')
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)
    runningStore.removeRunningGame('menu-confirm-target')
    now.mockReturnValue(200)
    runningStore.addRunningGame({ id: 'menu-confirm-target', pid: 4401, windowTitles: [], gameName: 'QA replacement session' })
    toast.mockClear()
    await terminationButton('确认结束').trigger('click')
    await flushPromises()
    expect(toast).toHaveBeenCalledWith(...stateChangedToast())
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)
    expect(runningStore.getRunningGame('menu-confirm-target')?.pid).toBe(4401)
    expect(runningStore.getRunningGame('menu-confirm-target')?.startTime).not.toBe(initialStartTime)

    const firstTermination = deferred<{ success: true; pid: number }>()
    mounted.api.terminateGame.mockImplementationOnce(() => firstTermination.promise)
    await openResourceMenu(mounted.wrapper, game)
    await clickMenuKey(mounted.wrapper, 'terminate')
    await terminationButton('确认结束').trigger('click')
    expect(mounted.api.terminateGame).toHaveBeenCalledTimes(1)

    runningStore.removeRunningGame('menu-confirm-target')
    runningStore.addRunningGame({ id: 'menu-confirm-target', pid: 4403, windowTitles: [], gameName: 'QA newer session' })
    await openResourceMenu(mounted.wrapper, game)
    await clickMenuKey(mounted.wrapper, 'terminate')
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)
    firstTermination.resolve({ success: true, pid: 4401 })
    await flushPromises()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)
    expect(runningStore.getRunningGame('menu-confirm-target')?.pid).toBe(4403)
    expect(mounted.api.terminateGame).toHaveBeenCalledTimes(1)
  })
})
