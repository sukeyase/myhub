import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, nextTick, toRaw, type ComponentPublicInstance } from 'vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import { Game } from '../configs/resources/game'
import { Software } from '../configs/resources/soft'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import GameProcessBindingDialog from '../components/GameProcessBindingDialog.vue'
import MediaCard from '../components/MediaCard.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { getInsertDriveDialogCoordinator, resetCoordinatorForTest } from '../services/InsertDriveDialogCoordinator'
import { registerInsertDriveDialog, unregisterInsertDriveDialog } from '../services/dialogRegistry'
import { useGameRunningStore } from '../stores/game-running'
import type {
  GameSessionBindingSnapshot,
  GameSessionConfirmedSnapshot,
  GameSessionResourceRef,
  GameSessionSnapshot,
} from '../types/gameSession'
import DetailPanel from '../components/DetailPanel.vue'
import ResourceLibraryContextContent from '../components/resource-library/ResourceLibraryContextContent.vue'
import i18n from '../locales'
import notify from '../utils/NotificationService.ts'
import saveManager from '../utils/SaveManager.ts'

type ResourceType = 'Game' | 'Software'
type MenuItem = { key: string; icon: string; label: string; children?: MenuItem[] }
type DetailPanelTestVm = ComponentPublicInstance & {
  $props: {
    canTerminate: boolean
    isRunning: boolean
  }
}
type DetailPanelTestWrapper = VueWrapper<DetailPanelTestVm>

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
    folderSize: 1,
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
  overrides: Partial<GameSessionConfirmedSnapshot> = {},
): GameSessionConfirmedSnapshot {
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

function makePendingSnapshot(
  resourceRef: GameSessionResourceRef,
  sessionId: string,
  runtimeSequence: number,
  bindingReason: GameSessionBindingSnapshot['bindingReason'] = 'launch-unconfirmed',
): GameSessionBindingSnapshot {
  return {
    resourceRef,
    sessionId,
    runtimeSequence,
    pid: null,
    phase: 'binding-required',
    confirmedAt: null,
    elapsedSeconds: 0,
    accountedSeconds: 0,
    windowTitles: [],
    gameName: 'QA pending game',
    statsStatus: 'not-applicable',
    statsRevision: null,
    stats: null,
    bindingReason,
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

const ResourceContextPanelSlotStub = defineComponent({
  name: 'ResourceContextPanelSlotStub',
  template: '<div class="resource-context-panel-slot-stub"><slot name="actions" /><slot /></div>',
})

const wrappers = new Set<VueWrapper>()
const stores: Array<ReturnType<typeof useGameRunningStore>> = []
let previousElectronApi: PropertyDescriptor | undefined

function terminationConfirm() {
  const button = document.querySelector<HTMLButtonElement>('.resource-terminate-dialog .fun-button--danger')
  if (!button) throw new Error('The termination confirmation is not visible')
  return new DOMWrapper(button)
}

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

async function settleUi(): Promise<void> {
  await nextTick()
  await flushPromises()
  await flushPromises()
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
  let candidateSelectionSequence = 0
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
    listGameSessionCandidates: vi.fn(async () => ({
      success: true,
      selectionId: `qa-selection-${++candidateSelectionSequence}`,
      expiresAt: Date.now() + 30_000,
      candidates: [{
        candidateId: 'qa-process-candidate',
        pid: 5601,
        displayName: 'QA game.exe',
        imagePath: 'C:\\QA\\game.exe',
      }],
      truncated: false,
    })),
    bindGameSessionCandidate: vi.fn(async () => ({ success: false, error: 'unexpected fixture bind' })),
    cancelGameSessionBinding: vi.fn(async () => ({ success: false, error: 'unexpected fixture cancel' })),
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
  resetCoordinatorForTest()
  unregisterInsertDriveDialog()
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
  unregisterInsertDriveDialog()
  resetCoordinatorForTest()
  vi.restoreAllMocks()
})

beforeAll(async () => {
  await import('../components/MyhubResourceView.vue')
})

async function mountGrv(
  resources: BaseResources[] = [],
  existingApi?: Record<string, any>,
  options: { renderResourceDetail?: boolean } = {},
) {
  const api = existingApi ?? createElectronApi()
  Object.assign(window, { electronAPI: api })

  const { default: GenericResourceView } = await import('../components/MyhubResourceView.vue')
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
        views: {
          gameProcessBinding: {
            entry: '选择游戏进程',
            launchUnconfirmed: '尚未确认启动，计时尚未开始。若游戏已打开，可以手动选择实际进程。',
            nonTerminable: '收藏馆无法强制结束此进程，请在游戏内退出。',
            title: '选择实际游戏进程',
            timing: '确认后开始计时',
            candidates: '可选进程',
            candidateCount: '{count} 项',
            refresh: '刷新',
            loading: '正在读取可选进程…',
            empty: '未找到可选进程。',
            unavailable: '暂时无法读取进程。',
            truncated: '只显示部分进程。',
            expired: '进程列表已过期。',
            stale: '所选进程已退出或已变化。',
            alreadyBound: '该进程已用于另一项计时。',
            exitFinishing: '收藏馆正在退出。',
            attemptEnded: '本次跟踪已结束。',
            confirming: '正在绑定…',
            checkingResult: '正在核对绑定状态…',
            previousOperation: '正在核对先前操作的状态…',
            canceling: '正在放弃本次跟踪…',
            unconfirmed: '暂时无法确认绑定状态。',
            cancelFailed: '暂时无法放弃本次跟踪。',
            confirm: '绑定并开始计时',
            later: '稍后选择',
            abandon: '放弃跟踪',
            close: '关闭',
            hint: '选择正在运行的游戏进程。',
            pid: 'PID {pid}',
            windowTitle: '窗口：{title}',
            startedAt: '启动于 {date}',
          },
        },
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
        ResourceContextPanel: options.renderResourceDetail ? ResourceContextPanelSlotStub : simpleStub(),
        ResourceLibraryContextContent: options.renderResourceDetail ? false : simpleStub(),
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

  it('keeps pending launch quiet, waits for explicit selection, and suppresses activity for shared guard waiters', async () => {
    const game = makeResource('Game', GAME_REF.resourceId, { name: 'QA pending launch' })
    const mounted = await mountGrv([game])
    const pending = makePendingSnapshot(GAME_REF, 'pending-child-attempt', 11, 'launch-unconfirmed')
    mounted.api.launchGameSession.mockResolvedValueOnce({
      success: true,
      launchKind: 'custom',
      session: pending,
    })
    mounted.api.syncGameSessions.mockResolvedValueOnce({ success: true, sessions: [pending] })

    const binding = {
      version: 1 as const,
      stableId: 'volser:ABCD-1234',
      identitySource: 'volume-serial' as const,
      identityReliable: true,
      relativePath: 'game.exe',
      entryKind: 'file' as const,
      originalDriveLetter: 'E:',
      volumeLabelHint: 'QA fixture',
      createdAt: '2026-11-11T00:00:00.000Z',
      updatedAt: '2026-11-11T00:00:00.000Z',
    }
    let retryAvailable = false
    let disconnectedResponses = 0
    mounted.api.resolveResourcePath.mockImplementation(async () => {
      if (!retryAvailable) {
        disconnectedResponses += 1
        return { success: true, status: 'DRIVE_NOT_CONNECTED', binding }
      }
      return { success: true, status: 'AVAILABLE', resolvedPath: 'C:\\QA\\resolved.exe' }
    })

    let guardDialogOperationId = ''
    let guardDialogShowCount = 0
    registerInsertDriveDialog({
      show: (options: { operationId: string }) => {
        guardDialogShowCount += 1
        guardDialogOperationId = options.operationId
      },
    })
    const toast = vi.spyOn(notify, 'toast')
    const firstAction = Promise.resolve(mounted.wrapper.vm.handleResourceAction(game))
    await settleUi()
    expect(guardDialogShowCount).toBe(1)
    const sharedAction = Promise.resolve(mounted.wrapper.vm.handleResourceAction(game))
    await settleUi()

    expect(guardDialogOperationId).not.toBe('')
    expect(guardDialogShowCount).toBe(1)
    expect(disconnectedResponses).toBe(2)
    expect(mounted.api.launchGameSession).not.toHaveBeenCalled()
    retryAvailable = true
    getInsertDriveDialogCoordinator().resolveFound(guardDialogOperationId)
    const [ownerResult, sharedWaiterResult] = await Promise.all([firstAction, sharedAction])
    await settleUi()

    expect(ownerResult).toMatchObject({ ok: true })
    expect(ownerResult).not.toHaveProperty('action')
    expect(sharedWaiterResult).toMatchObject({ ok: true })
    expect(sharedWaiterResult).not.toHaveProperty('action')
    expect(mounted.api.launchGameSession).toHaveBeenCalledTimes(1)
    expect(mounted.api.syncGameSessions).toHaveBeenLastCalledWith({
      targets: [{ resourceRef: GAME_REF, sessionId: pending.sessionId }],
    })
    expect(mounted.store.getPendingGameSession(GAME_REF)).toMatchObject({
      sessionId: 'pending-child-attempt',
      phase: 'binding-required',
    })
    expect(mounted.wrapper.findComponent(GameProcessBindingDialog).exists()).toBe(false)
    expect(mounted.api.listGameSessionCandidates).not.toHaveBeenCalled()
    expect(mounted.api.activityAdd).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith(
      'warning',
      String(i18n.global.t('views.gameProcessBinding.entry')),
      String(i18n.global.t('views.gameProcessBinding.launchUnconfirmed')),
    )

    const card = resourceCard(mounted.wrapper, game)
    await card.vm.emitResourceAction(new MouseEvent('click'))
    await settleUi()
    let dialog = mounted.wrapper.findComponent(GameProcessBindingDialog)
    expect(dialog.exists()).toBe(true)
    expect(dialog.props('modelValue')).toBe(true)
    expect(mounted.api.launchGameSession).toHaveBeenCalledTimes(1)
    expect(mounted.api.listGameSessionCandidates).toHaveBeenCalledTimes(1)

    mounted.api.cancelGameSessionBinding.mockResolvedValueOnce({ success: true, session: pending })
    const laterButton = document.body.querySelector<HTMLButtonElement>('.game-process-binding-dialog__later')
    if (!laterButton) throw new Error('The real process picker did not render its later action')
    laterButton.click()
    await settleUi()
    expect(mounted.api.cancelGameSessionBinding).toHaveBeenCalledTimes(1)
    expect(mounted.api.cancelGameSessionBinding).toHaveBeenCalledWith({
      resourceRef: GAME_REF,
      sessionId: 'pending-child-attempt',
      scope: 'selection',
      selectionId: 'qa-selection-1',
    })
    expect(mounted.store.getPendingGameSession(GAME_REF)?.sessionId).toBe('pending-child-attempt')

    const menu = await openResourceMenu(mounted.wrapper, game)
    expect(flattenItems(menu).find((item) => item.key === 'launch')?.label)
      .toBe(String(i18n.global.t('views.gameProcessBinding.entry')))
    await clickMenuKey(mounted.wrapper, 'launch')
    await settleUi()

    dialog = mounted.wrapper.findComponent(GameProcessBindingDialog)
    expect(dialog.exists()).toBe(true)
    expect(dialog.props('modelValue')).toBe(true)
    expect(dialog.props('resourceRef')).toEqual(GAME_REF)
    expect(dialog.props('sessionId')).toBe('pending-child-attempt')
    expect(mounted.api.launchGameSession).toHaveBeenCalledTimes(1)
    expect(mounted.api.listGameSessionCandidates).toHaveBeenCalledTimes(2)

    const bound = makeSnapshot(GAME_REF, 'pending-child-attempt', {
      phase: 'ended',
      runtimeSequence: 12,
      endedAt: 8_000,
      durationSeconds: 0,
      statsRevision: 2,
      stats: { playTime: 37, playCount: 3, visitedSessions: ['before-session', 'confirmed-child'] },
    })
    mounted.api.bindGameSessionCandidate.mockResolvedValueOnce({ success: true, session: bound })
    const candidateRadio = document.body.querySelector<HTMLInputElement>('.game-process-binding-dialog__radio')
    if (!candidateRadio) throw new Error('The real process picker did not render a candidate radio')
    candidateRadio.checked = true
    candidateRadio.dispatchEvent(new Event('change', { bubbles: true }))
    await settleUi()
    const confirmButton = document.body.querySelector<HTMLButtonElement>('.game-process-binding-dialog__confirm')
    if (!confirmButton || confirmButton.disabled) throw new Error('The process picker confirm action was not enabled after selection')
    confirmButton.click()
    await settleUi()

    expect(mounted.api.bindGameSessionCandidate).toHaveBeenCalledTimes(1)
    expect(mounted.api.bindGameSessionCandidate).toHaveBeenCalledWith({
      resourceRef: GAME_REF,
      sessionId: 'pending-child-attempt',
      selectionId: 'qa-selection-2',
      candidateId: 'qa-process-candidate',
    })
    expect(mounted.api.syncGameSessions).toHaveBeenCalledTimes(2)
    expect(mounted.store.getPendingGameSession(GAME_REF)).toBeUndefined()
    expect(mounted.store.getGameSessionRuntime(GAME_REF)).toBeUndefined()
    expect(mounted.store.getCommittedGameSessionStats(GAME_REF)).toMatchObject({
      statsRevision: 2,
      stats: { playTime: 37, playCount: 3, visitedSessions: ['before-session', 'confirmed-child'] },
    })
    expect(mounted.api.activityAdd).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
  })

  it('returns process picker focus to resource A when a different resource card had focus', async () => {
    const resourceA = makeResource('Game', GAME_REF.resourceId, { name: 'QA focus A' })
    const resourceB = makeResource('Game', 'grv-session-focus-b', { name: 'QA focus B' })
    const mounted = await mountGrv([resourceA, resourceB])
    const pending = makePendingSnapshot(GAME_REF, 'focus-pending', 1)
    mounted.store.applyGameSessionSnapshot(pending)

    const cardA = resourceCard(mounted.wrapper, resourceA)
    const cardB = resourceCard(mounted.wrapper, resourceB)
    cardB.element.focus()
    expect(document.activeElement).toBe(cardB.element)

    await cardA.vm.emitResourceAction(new MouseEvent('click'))
    await settleUi()

    const dialog = mounted.wrapper.findComponent(GameProcessBindingDialog)
    expect(dialog.exists()).toBe(true)
    expect(dialog.props('returnFocusTarget')).toBe(cardA.element)
    expect(dialog.props('returnFocusTarget')).not.toBe(cardB.element)
    expect(mounted.api.launchGameSession).not.toHaveBeenCalled()
    expect(mounted.api.listGameSessionCandidates).toHaveBeenCalledTimes(1)
  })

  it('rejects an old pending-process menu after Main replaces the attempt', async () => {
    const game = makeResource('Game', GAME_REF.resourceId, { name: 'QA replaced pending attempt' })
    const mounted = await mountGrv([game])
    mounted.store.applyGameSessionSnapshot(makePendingSnapshot(GAME_REF, 'pending-attempt-a', 1))
    const menu = await openResourceMenu(mounted.wrapper, game)
    expect(flattenItems(menu).find((item) => item.key === 'launch')?.label)
      .toBe(String(i18n.global.t('views.gameProcessBinding.entry')))

    mounted.store.applyGameSessionSnapshot(makePendingSnapshot(GAME_REF, 'pending-attempt-b', 2))
    await clickMenuKey(mounted.wrapper, 'launch')
    await settleUi()

    expect(mounted.store.getPendingGameSession(GAME_REF)?.sessionId).toBe('pending-attempt-b')
    expect(mounted.wrapper.findComponent(GameProcessBindingDialog).exists()).toBe(false)
    expect(mounted.api.launchGameSession).not.toHaveBeenCalled()
    expect(mounted.api.listGameSessionCandidates).not.toHaveBeenCalled()
  })

  it('routes a locale menu action through the modern session API without changing the LEProc inputs', async () => {
    const game = makeResource('Game', 'grv-session-locale', { name: 'QA locale session' })
    const mounted = await mountGrv([game])
    const localeSnapshot = makeSnapshot({ resourceType: 'games', resourceId: 'grv-session-locale' }, 'locale-session', {
      pid: 5302,
      statsRevision: 1,
    })
    mounted.api.launchGameSession.mockResolvedValueOnce({ success: true, session: localeSnapshot })
    mounted.api.syncGameSessions.mockResolvedValueOnce({ success: true, sessions: [localeSnapshot] })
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
    expect(mounted.api.syncGameSessions).toHaveBeenLastCalledWith({
      targets: [{ resourceRef: localeSnapshot.resourceRef, sessionId: localeSnapshot.sessionId }],
    })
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
    await terminationConfirm().trigger('click')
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
    const confirmPromise = terminationConfirm().trigger('click')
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

  it('honors canTerminate false in menus, launch confirmation, detail actions, and the final terminate call', async () => {
    const game = makeResource('Game', GAME_REF.resourceId, { name: 'QA manual process' })
    const mounted = await mountGrv([game])
    const toast = vi.spyOn(notify, 'toast')
    const cannotTerminate = makeSnapshot(GAME_REF, 'manual-session', {
      runtimeSequence: 3,
      binding: 'manual',
      canTerminate: false,
    })
    mounted.store.applyGameSessionSnapshot(cannotTerminate)
    await nextTick()

    expect(resourceCard(mounted.wrapper, game).element.classList.contains('grv-media-card--non-terminable')).toBe(true)
    const menu = await openResourceMenu(mounted.wrapper, game)
    expect(flattenItems(menu).some((item) => item.key === 'terminate')).toBe(false)
    mounted.wrapper.vm.handleDetailAction('terminate', game)
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)

    await resourceCard(mounted.wrapper, game).vm.emitResourceAction(new MouseEvent('click'))
    await flushPromises()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)
    expect(mounted.api.launchGameSession).not.toHaveBeenCalled()

    const manualAllowed = makeSnapshot(GAME_REF, 'manual-session', {
      runtimeSequence: 4,
      binding: 'manual',
      canTerminate: true,
    })
    mounted.store.applyGameSessionSnapshot(manualAllowed)
    const allowedMenu = await openResourceMenu(mounted.wrapper, game)
    expect(flattenItems(allowedMenu).some((item) => item.key === 'terminate')).toBe(true)
    await clickMenuKey(mounted.wrapper, 'terminate')
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)
    mounted.store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, 'manual-session', {
      runtimeSequence: 5,
      binding: 'manual',
      canTerminate: false,
    }))
    await terminationConfirm().trigger('click')
    await flushPromises()

    expect(mounted.api.terminateGameSession).not.toHaveBeenCalled()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)

    mounted.store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, 'manual-session', {
      runtimeSequence: 6,
      binding: 'manual',
      canTerminate: true,
    }))
    mounted.wrapper.vm.handleDetailAction('terminate', game)
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(true)
    await nextTick()
    const detailConfirmButton = terminationConfirm()
    expect(detailConfirmButton.exists()).toBe(true)
    mounted.store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, 'manual-session', {
      runtimeSequence: 7,
      binding: 'manual',
      canTerminate: false,
    }))
    await nextTick()
    const changedCapabilityConfirmButton = terminationConfirm()
    expect(changedCapabilityConfirmButton.exists()).toBe(true)
    await changedCapabilityConfirmButton.trigger('click')
    await flushPromises()

    expect(mounted.api.terminateGameSession).not.toHaveBeenCalled()
    expect(mounted.api.terminateGame).not.toHaveBeenCalled()
    expect(mounted.wrapper.vm.showTerminateConfirmDialog).toBe(false)
    expect(toast).toHaveBeenCalledWith(
      'warning',
      String(i18n.global.t('common.error')),
      String(i18n.global.t('views.gameProcessBinding.nonTerminable')),
    )
  })

  it('hides only the real detail terminate action when the current session forbids it', async () => {
    const game = makeResource('Game', GAME_REF.resourceId, { name: 'QA detail capability' })
    const mounted = await mountGrv([game], undefined, { renderResourceDetail: true })
    mounted.store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, 'detail-session', {
      runtimeSequence: 3,
      canTerminate: false,
    }))

    mounted.wrapper.vm.showDetail(game)
    await mounted.wrapper.vm.onRightPanelToggle(true)
    await settleUi()

    const detail = mounted.wrapper.findComponent(DetailPanel)
    expect(detail.exists()).toBe(true)
    expect(mounted.wrapper.findComponent(ResourceLibraryContextContent).exists()).toBe(true)
    expect(detail.props('isRunning')).toBe(true)
    expect(detail.props('canTerminate')).toBe(false)
    expect(detail.find('.btn-stop-game').exists()).toBe(false)
    expect(detail.find('.btn-play').exists()).toBe(false)
    expect(mounted.store.isGameSessionRunning(GAME_REF)).toBe(true)

    mounted.store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, 'detail-session', {
      runtimeSequence: 4,
      canTerminate: true,
    }))
    await settleUi()

    expect(detail.props('isRunning')).toBe(true)
    expect(detail.props('canTerminate')).toBe(true)
    expect(detail.find('.btn-stop-game').exists()).toBe(true)
    expect(mounted.store.isGameSessionRunning(GAME_REF)).toBe(true)
  })

  it('keeps explicit detail actions by default and filters only terminate when forbidden', () => {
    const game = makeResource('Game', GAME_REF.resourceId, { name: 'QA explicit detail action' })
    const explicitActions = [{
      key: 'terminate',
      icon: 'icon:stop',
      label: '结束游戏',
      class: 'btn-stop-game',
    }]
    const mountDetail = (canTerminate?: boolean): DetailPanelTestWrapper => mount(DetailPanel, {
      props: {
        visible: true,
        embedded: true,
        item: game,
        type: 'game',
        isRunning: true,
        actions: explicitActions,
        ...(canTerminate === undefined ? {} : { canTerminate }),
      },
      global: {
        plugins: [i18n],
        stubs: {
          AppIcon: simpleStub('<span />'),
          'fun-rate': simpleStub('<span />'),
          'fun-tag': simpleStub('<span />'),
        },
      },
    }) as DetailPanelTestWrapper

    const defaultAllowed = mountDetail()
    expect(defaultAllowed.props('canTerminate')).toBe(true)
    expect(defaultAllowed.props('isRunning')).toBe(true)
    expect(defaultAllowed.find('.btn-stop-game').exists()).toBe(true)
    defaultAllowed.unmount()

    const explicitlyForbidden = mountDetail(false)
    expect(explicitlyForbidden.props('isRunning')).toBe(true)
    expect(explicitlyForbidden.find('.btn-stop-game').exists()).toBe(false)
    explicitlyForbidden.unmount()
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
