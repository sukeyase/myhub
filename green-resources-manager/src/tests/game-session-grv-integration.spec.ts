import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, nextTick, toRaw } from 'vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import { Game } from '../configs/resources/game'
import { Software } from '../configs/resources/soft'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import MediaCard from '../components/MediaCard.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { useGameRunningStore } from '../stores/game-running'
import type { GameSessionResourceRef, GameSessionSnapshot } from '../types/gameSession'
import i18n from '../locales'
import notify from '../utils/NotificationService.ts'
import saveManager from '../utils/SaveManager.ts'

type ResourceType = 'Game' | 'Software'
type MenuItem = { key: string; icon: string; label: string; children?: MenuItem[] }

const GAME_PAGE = {
  id: 'games',
  name: '游戏',
  icon: '',
  description: '',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' as const }],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加资源', editTitle: '编辑资源', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [] },
}
const AUDIO_PAGE = { ...GAME_PAGE, id: 'audio', name: '音频', settingsKey: 'audio', resourceTypes: ['Audio'], type: 'Audio' }
const ANIME_PAGE = { ...GAME_PAGE, id: 'anime-series', name: '番剧', settingsKey: 'anime-series', resourceTypes: ['Anime'], type: 'Anime' }
const PAGE_ORDER = [
  { fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false },
  { fileName: 'AudioPage.json', order: 2, isDefault: true, isHidden: false },
  { fileName: 'AnimePage.json', order: 3, isDefault: true, isHidden: false },
]

const GAME_REF: GameSessionResourceRef = { resourceType: 'games', resourceId: 'grv-session-game' }

function makeResource(type: 'Game', id: string, overrides?: Record<string, unknown>): Game
function makeResource(type: 'Software', id: string, overrides?: Record<string, unknown>): Software
function makeResource(type: ResourceType, id: string, overrides: Record<string, unknown> = {}): Game | Software {
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[type]
  const resource = descriptor.resourceClass.fromJSON({
    id,
    name: `QA-${type}-${id}`,
    description: '',
    tags: [],
    resourcePath: `C:\\QA\\${id}.exe`,
    resourceType: descriptor.resourceTypeValue,
    isFavorite: false,
    playTime: 37,
    playCount: 2,
    visitedSessions: ['before-session'],
    ...overrides,
  })
  if (type === 'Game' && resource instanceof Game) return resource
  if (type === 'Software' && resource instanceof Software) return resource
  throw new Error(`Production resource mapping returned the wrong model for ${type}`)
}

function makeSnapshot(
  resourceRef: GameSessionResourceRef,
  sessionId: string,
  overrides: Partial<GameSessionSnapshot> = {},
): GameSessionSnapshot {
  return {
    resourceRef,
    sessionId,
    pid: 5101,
    phase: 'running',
    confirmedAt: 1_000,
    elapsedSeconds: 0,
    accountedSeconds: 0,
    windowTitles: ['QA fixture window'],
    gameName: 'QA fixture game',
    statsStatus: 'saved',
    statsRevision: 1,
    stats: { playTime: 37, playCount: 3, visitedSessions: ['before-session', 'started-session'] },
    ...overrides,
  }
}

function simpleStub(template = '<div />') {
  return { template }
}

const FunCardStub = defineComponent({
  name: 'FunCard',
  emits: ['click', 'contextmenu'],
  template: '<div class="fun-card-stub" @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)"><slot /></div>',
})

const wrappers = new Set<VueWrapper>()
const stores: Array<ReturnType<typeof useGameRunningStore>> = []
let previousElectronApi: PropertyDescriptor | undefined

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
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

function createElectronApi() {
  const listeners = new Set<(event: unknown, snapshot: GameSessionSnapshot) => void>()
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
    resolveResourcePath: vi.fn(async () => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: 'C:\\QA\\resolved.exe',
    })),
    launchGame: vi.fn(async () => ({ success: true, pid: 5201, windowTitles: ['Legacy game'] })),
    launchGameWithLocale: vi.fn(async () => ({ success: true, pid: 5202, windowTitles: ['Legacy locale game'] })),
    terminateGame: vi.fn(async () => ({ success: true, pid: 5201 })),
    launchGameSession: vi.fn(async () => ({ success: false, error: 'unexpected fixture launch' })),
    terminateGameSession: vi.fn(async () => ({ success: false, error: 'unexpected fixture termination' })),
    syncGameSessions: vi.fn(async () => ({ success: true, sessions: [] })),
    onGameSessionChanged: vi.fn((callback: (event: unknown, snapshot: GameSessionSnapshot) => void) => {
      listeners.add(callback)
      return () => listeners.delete(callback)
    }),
    onGameProcessEnded: vi.fn(() => () => {}),
    emitGameSessionChanged(snapshot: GameSessionSnapshot) {
      for (const listener of [...listeners]) listener(undefined, snapshot)
    },
    openFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    openExternal: vi.fn(async () => ({ success: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'fixture-activity' } })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  return api
}

beforeEach(() => {
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  setActivePinia(createPinia())
})

afterEach(async () => {
  for (const wrapper of [...wrappers].reverse()) {
    if (wrapper.exists()) wrapper.unmount()
  }
  wrappers.clear()
  for (const store of stores.splice(0)) store.disconnect()
  await nextTick()
  if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
  else Reflect.deleteProperty(window, 'electronAPI')
  previousElectronApi = undefined
  vi.restoreAllMocks()
})

async function mountGrv(resources: BaseResources[] = [], existingApi?: Record<string, any>) {
  const api = existingApi ?? createElectronApi()
  Object.assign(window, { electronAPI: api })

  const { default: GenericResourceView } = await import('../components/GenericResourceView.vue')
  const { pageConfigLoader } = await import('../configs/pages/PageConfigLoader.ts')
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
  const wrapperI18n = createI18n({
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
      plugins: [router, wrapperI18n],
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
        PathUpdateDialog: simpleStub(),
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
  await flushPromises()
  await nextTick()
  if (resources.length > 0) wrapper.vm.items.splice(0, wrapper.vm.items.length, ...resources)
  const store = useGameRunningStore()
  stores.push(store)
  await store.connect()
  await nextTick()
  return { wrapper, api, store }
}

describe('GenericResourceView game-session integration', () => {
  it('keeps a late normal launch and ended snapshot on the captured A identity after the page shows same-path B', async () => {
    const resourceA = makeResource('Game', GAME_REF.resourceId, {
      name: 'QA A',
      resourcePath: 'C:\\QA\\same-path.exe',
      playTime: 37,
      playCount: 2,
      visitedSessions: ['before-session'],
    })
    const resourceB = makeResource('Game', 'grv-session-game-b', {
      name: 'QA B',
      resourcePath: 'C:\\QA\\same-path.exe',
      playTime: 12,
      playCount: 1,
      visitedSessions: ['b-before'],
    })
    const launchReply = deferred<{ success: true; session: GameSessionSnapshot }>()
    const mounted = await mountGrv([resourceA, resourceB])
    const launchSnapshot = makeSnapshot(GAME_REF, 'session-A', {
      pid: 5201,
      statsRevision: 1,
      stats: { playTime: 37, playCount: 3, visitedSessions: ['before-session', 'started-A'] },
    })
    const endedSnapshot = makeSnapshot(GAME_REF, 'session-A', {
      pid: 5201,
      phase: 'ended',
      elapsedSeconds: 7,
      accountedSeconds: 7,
      endedAt: 8_000,
      durationSeconds: 7,
      statsRevision: 2,
      stats: { playTime: 44, playCount: 3, visitedSessions: ['before-session', 'started-A'] },
    })
    mounted.api.launchGameSession.mockReturnValueOnce(launchReply.promise)
    mounted.api.syncGameSessions.mockImplementation(async (input: { targets: Array<{ resourceRef: GameSessionResourceRef; sessionId?: string }> }) => {
      if (input.targets.length === 0) return { success: true, sessions: [] }
      const target = input.targets[0]
      return target.resourceRef.resourceId === GAME_REF.resourceId && target.sessionId === 'session-A'
        ? { success: true, sessions: [endedSnapshot] }
        : { success: true, sessions: [] }
    })

    const launchPromise = Promise.resolve(resourceCard(mounted.wrapper, resourceA).vm.emitResourceAction(new MouseEvent('click')))
    await flushPromises()
    expect(mounted.api.launchGameSession).toHaveBeenCalledTimes(1)
    expect(mounted.api.launchGameSession).toHaveBeenCalledWith(expect.objectContaining({
      resourceRef: GAME_REF,
      executablePath: 'C:\\QA\\resolved.exe',
      launchRoute: 'normal',
    }))
    expect(mounted.api.launchGame).not.toHaveBeenCalled()

    mounted.wrapper.unmount()
    wrappers.delete(mounted.wrapper)
    const currentPage = await mountGrv([resourceB], mounted.api)
    expect(currentPage.store).toBe(mounted.store)
    launchReply.resolve({ success: true, session: launchSnapshot })
    await launchPromise
    await flushPromises()
    await nextTick()

    expect(mounted.api.syncGameSessions).toHaveBeenCalledWith({
      targets: [{ resourceRef: GAME_REF, sessionId: 'session-A' }],
    })
    expect(currentPage.store.getGameSessionRuntime(GAME_REF)).toBeUndefined()
    expect(currentPage.store.getCommittedGameSessionStats(GAME_REF)).toMatchObject({
      statsRevision: 2,
      stats: { playTime: 44, playCount: 3, visitedSessions: ['before-session', 'started-A'] },
    })
    expect(resourceA.getSaveData()).toMatchObject({ playTime: 37, playCount: 2, visitedSessions: ['before-session'] })
    expect(resourceB.getSaveData()).toMatchObject({ playTime: 12, playCount: 1, visitedSessions: ['b-before'] })
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    expect(mounted.api.onGameProcessEnded).not.toHaveBeenCalled()

    currentPage.wrapper.vm.items.splice(0, currentPage.wrapper.vm.items.length, resourceA, resourceB)
    await nextTick()
    expect(resourceA.getSaveData()).toMatchObject({ playTime: 44, playCount: 3, visitedSessions: ['before-session', 'started-A'] })
    expect(resourceB.getSaveData()).toMatchObject({ playTime: 12, playCount: 1, visitedSessions: ['b-before'] })
    await currentPage.wrapper.unmount()
    wrappers.delete(currentPage.wrapper)
  })

  it('routes a locale menu action through the modern session API without changing the LEProc inputs', async () => {
    const game = makeResource('Game', 'grv-session-locale', { name: 'QA locale session' })
    const mounted = await mountGrv([game])
    const localeSnapshot = makeSnapshot({ resourceType: 'games', resourceId: 'grv-session-locale' }, 'locale-session', {
      pid: 5302,
      statsRevision: 1,
    })
    mounted.api.launchGameSession.mockResolvedValueOnce({ success: true, session: localeSnapshot })
    vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
      game: { localeEmulatorPath: 'C:\\QA\\LEProc.exe' },
    } as any)

    await openResourceMenu(mounted.wrapper, game)
    await clickMenuKey(mounted.wrapper, 'launchWithLocale')
    await flushPromises()

    expect(mounted.api.launchGameSession).toHaveBeenCalledWith(expect.objectContaining({
      resourceRef: { resourceType: 'games', resourceId: 'grv-session-locale' },
      executablePath: 'C:\\QA\\resolved.exe',
      launchRoute: 'legacy-locale',
      localeEmulatorPath: 'C:\\QA\\LEProc.exe',
    }))
    expect(mounted.api.launchGameWithLocale).not.toHaveBeenCalled()
    expect(mounted.api.launchGame).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(mounted.store.getGameSessionRuntime(localeSnapshot.resourceRef)?.sessionId).toBe('locale-session')
  })

  it('guards the termination confirmation by sessionId and ends only the confirmed modern session', async () => {
    const game = makeResource('Game', GAME_REF.resourceId, { name: 'QA termination target' })
    const mounted = await mountGrv([game])
    const first = makeSnapshot(GAME_REF, 'first-session', { statsRevision: 1 })
    const replacement = makeSnapshot(GAME_REF, 'replacement-session', {
      pid: first.pid,
      statsRevision: 2,
      elapsedSeconds: 3,
    })
    mounted.store.applyGameSessionSnapshot(first)
    const toast = vi.spyOn(notify, 'toast')

    await openResourceMenu(mounted.wrapper, game)
    const firstMenu = menuItemsOf(mounted.wrapper)
    const firstTerminate = flattenItems(firstMenu).find((item) => item.key === 'terminate')
    if (!firstTerminate) throw new Error('Modern running game menu has no terminate item')
    await clickMenuKey(mounted.wrapper, 'terminate')
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)

    mounted.store.applyGameSessionSnapshot(replacement)
    await mounted.wrapper.find('.modal-overlay .btn-confirm').trigger('click')
    await flushPromises()
    expect(toast).toHaveBeenCalledWith(
      'warning',
      String(i18n.global.t('common.executableMenu.stateChangedTitle')),
      String(i18n.global.t('common.executableMenu.stateChangedBody')),
    )
    expect(mounted.api.terminateGameSession).not.toHaveBeenCalled()
    expect(mounted.store.getGameSessionRuntime(GAME_REF)?.sessionId).toBe('replacement-session')

    await openResourceMenu(mounted.wrapper, game)
    const secondMenu = menuItemsOf(mounted.wrapper)
    const secondTerminate = flattenItems(secondMenu).find((item) => item.key === 'terminate')
    if (!secondTerminate) throw new Error('Replacement session menu has no terminate item')
    await clickMenuKey(mounted.wrapper, 'terminate')
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)
    const ended = makeSnapshot(GAME_REF, 'replacement-session', {
      pid: replacement.pid,
      phase: 'ended',
      endedAt: 5_000,
      elapsedSeconds: 4,
      accountedSeconds: 0,
      durationSeconds: 4,
      statsStatus: 'pending',
      statsRevision: 2,
    })
    const terminationReply = deferred<{ success: true; session: GameSessionSnapshot }>()
    mounted.api.terminateGameSession.mockReturnValueOnce(terminationReply.promise)
    const confirmPromise = mounted.wrapper.find('.modal-overlay .btn-confirm').trigger('click')
    await flushPromises()

    const newest = makeSnapshot(GAME_REF, 'newest-session', {
      pid: replacement.pid,
      statsRevision: 3,
      elapsedSeconds: 0,
    })
    mounted.store.applyGameSessionSnapshot(newest)
    terminationReply.resolve({ success: true, session: ended })
    await confirmPromise
    await flushPromises()

    expect(mounted.api.terminateGameSession).toHaveBeenCalledWith({
      resourceRef: GAME_REF,
      sessionId: 'replacement-session',
    })
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    expect(mounted.store.getGameSessionRuntime(GAME_REF)?.sessionId).toBe('newest-session')
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
  })

  it('renders the committed base plus only the unaccounted seconds without ticking the resource model', async () => {
    const game = makeResource('Game', GAME_REF.resourceId, {
      name: 'QA checkpoint display',
      playTime: 37,
      playCount: 2,
      visitedSessions: ['before-session'],
    })
    const mounted = await mountGrv([game])
    const card = resourceCard(mounted.wrapper, game)
    mounted.store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, 'checkpoint-display', {
      elapsedSeconds: 9,
      accountedSeconds: 4,
      statsStatus: 'pending',
      statsRevision: 1,
      stats: { playTime: 37, playCount: 3, visitedSessions: ['before-session', 'started-session'] },
    }))
    await nextTick()

    const firstPlayTime = ((card.vm as any).cardStats as Array<{ field: string; value: unknown }>)
      .find((stat) => stat.field === 'playTime')
    expect(firstPlayTime?.value).toBe(42)
    expect(BaseResources.extractPrimitiveValue(game.playTime)).toBe(37)
    expect(BaseResources.extractPrimitiveValue(game.playCount)).toBe(2)

    mounted.store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, 'checkpoint-display', {
      elapsedSeconds: 9,
      accountedSeconds: 8,
      statsStatus: 'saved',
      statsRevision: 2,
      stats: { playTime: 41, playCount: 3, visitedSessions: ['before-session', 'started-session'] },
    }))
    await nextTick()

    const checkpointedPlayTime = ((card.vm as any).cardStats as Array<{ field: string; value: unknown }>)
      .find((stat) => stat.field === 'playTime')
    expect(checkpointedPlayTime?.value).toBe(42)
    expect(BaseResources.extractPrimitiveValue(game.playTime)).toBe(41)
    expect(BaseResources.extractPrimitiveValue(game.playCount)).toBe(3)
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
  })

  it('projects one changed snapshot into each mounted matching resource without page saves', async () => {
    const resourceOne = makeResource('Game', GAME_REF.resourceId, { name: 'QA first mounted view' })
    const resourceTwo = makeResource('Game', GAME_REF.resourceId, { name: 'QA second mounted view' })
    const first = await mountGrv([resourceOne])
    const second = await mountGrv([resourceTwo], first.api)
    const ended = makeSnapshot(GAME_REF, 'shared-ended-session', {
      phase: 'ended',
      endedAt: 9_000,
      elapsedSeconds: 8,
      accountedSeconds: 8,
      durationSeconds: 8,
      statsRevision: 2,
      stats: { playTime: 45, playCount: 3, visitedSessions: ['before-session', 'shared-start'] },
    })

    first.api.emitGameSessionChanged(ended)
    await nextTick()

    expect(resourceOne.getSaveData()).toMatchObject({ playTime: 45, playCount: 3, visitedSessions: ['before-session', 'shared-start'] })
    expect(resourceTwo.getSaveData()).toMatchObject({ playTime: 45, playCount: 3, visitedSessions: ['before-session', 'shared-start'] })
    expect(first.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(first.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(second.api.sqliteSavePageResources).toBe(first.api.sqliteSavePageResources)
  })
})
