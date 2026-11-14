import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { useGameRunningStore } from '../stores/game-running'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { Game } from '@resources/game.ts'
import { Website } from '@resources/website.ts'
import { useResourceLibraryActions, type FolderContextMenuPayload, type ResourceActionOptions, type ResourceContextMenuPayload } from '../composables/useResourceLibraryActions'
import type { ResourceFolderData } from '../types/ResourceFolder'
import type { WorkspaceTabStateSnapshot } from '../types/workspace-tab'
import type { ActionExecutionResult } from '../utils/ResourceActionHandlers'
import type { ResolveResult, StorageBinding } from '../types/storageBinding'
import { getInsertDriveDialogCoordinator, resetCoordinatorForTest } from '../services/InsertDriveDialogCoordinator'
import { registerInsertDriveDialog, unregisterInsertDriveDialog } from '../services/dialogRegistry'
import MediaCard from '../components/MediaCard.vue'
import * as ResourceActionHandlers from '../utils/ResourceActionHandlers'
import notify from '../utils/NotificationService.ts'

type RunnerActionIsolationApi = {
  buildFormalElectronLaunchContract: (
    parentEnv: Record<string, string | undefined>,
    context: { tempRoot: string; rootOwnershipToken: string; runId: string },
  ) => {
    electronEnv: Record<string, string | undefined>
    resourceLibraryOptions: { externalIoAdapter: boolean; tempRoot: string }
  }
  evaluateRound23ResourceActionIsolationContract: (evidence: unknown) => {
    pass: boolean
    status: 'PASS' | 'FAIL' | 'NOT VERIFIED'
    selectionPass: boolean
    selectionStatus: 'PASS' | 'FAIL' | 'NOT VERIFIED'
    selectionVerified: boolean
    primaryActionPass: boolean
    folderLocationPass: boolean
    folderTreeContextTabPass: boolean
    inlineExpandPass: boolean
    explicitWindowPass: boolean
    failures: string[]
    notVerified: string[]
  }
}

const runnerActionContract = require('../../scripts/round23-resource-accept.cjs') as RunnerActionIsolationApi

function validRunnerActionEvidence() {
  return {
    selection: {
      routeBefore: '#/games',
      routeAfter: '#/games',
      selectedResourceId: 'game-r23-01',
      detailResourceId: 'game-r23-01',
      detailVisible: true,
      actionCount: 0,
      externalIoCalls: 0,
      folderOpenCount: 0,
      tabDelta: 0,
      windowDelta: 0,
    },
    primaryAction: {
      source: '.detail-actions button.btn-play',
      resourceId: 'game-r23-01',
      invocationCount: 1,
      completionCount: 1,
      clickCount: 1,
      guardBlocked: true,
      launchSideEffects: 0,
      externalIoCalls: 0,
      duplicateEffects: 0,
    },
    folderLocation: {
      source: 'resource-library-context-folder-crumb',
      folderId: 'r23root',
      invocationCount: 1,
      targetReady: true,
      targetId: 'location-target-1',
      windowDelta: 1,
      tabDelta: 0,
    },
    folderTreeContextTab: {
      source: 'resource-library-folder-tree-context-tab',
      path: 'resource-library-folder-tree-context-tab',
      folderId: 'r23root',
      invocationCount: 1,
      targetReady: true,
      tabId: 'folder-tab-1',
      windowDelta: 0,
      tabDelta: 1,
    },
    inlineExpand: {
      source: 'resource-library-folder-card-inline-expand',
      folderId: 'r23child',
      invocationCount: 1,
      targetReady: true,
      routeBefore: '#/games',
      routeAfter: '#/games',
      windowDelta: 0,
      tabDelta: 0,
    },
    explicitWindow: {
      source: 'resource-library-folder-tree-window-button',
      folderId: 'r23root',
      invocationCount: 1,
      targetReady: true,
      targetId: 'explicit-window-target-1',
      windowDelta: 1,
      tabDelta: 0,
    },
  }
}

describe('Round 23 resource-library runner business-action contract', () => {
  it('keeps selection, primary action, folder location, explicit tree tab, inline expansion, and explicit window separate', () => {
    expect(runnerActionContract.evaluateRound23ResourceActionIsolationContract(validRunnerActionEvidence())).toMatchObject({
      pass: true,
      status: 'PASS',
      selectionPass: true,
      selectionStatus: 'PASS',
      selectionVerified: true,
      primaryActionPass: true,
      folderLocationPass: true,
      folderTreeContextTabPass: true,
      inlineExpandPass: true,
      explicitWindowPass: true,
      failures: [],
      notVerified: [],
    })
  })

  it('keeps an incomplete selection window observation NOT VERIFIED instead of calling it a side effect', () => {
    const evidence = validRunnerActionEvidence()
    Reflect.set(evidence.selection, 'windowDelta', null)

    const result = runnerActionContract.evaluateRound23ResourceActionIsolationContract(evidence)

    expect(evidence.selection.windowDelta).toBeNull()
    expect(result).toMatchObject({
      pass: false,
      status: 'NOT VERIFIED',
      selectionPass: false,
      selectionStatus: 'NOT VERIFIED',
      selectionVerified: false,
      failures: [],
      notVerified: ['selection-window-evidence-incomplete'],
    })
  })

  it('still fails a proven nonzero window delta during ordinary selection', () => {
    const evidence = validRunnerActionEvidence()
    evidence.selection.windowDelta = 1

    expect(runnerActionContract.evaluateRound23ResourceActionIsolationContract(evidence)).toMatchObject({
      pass: false,
      status: 'FAIL',
      selectionStatus: 'FAIL',
      selectionVerified: true,
      failures: ['selection-is-not-side-effect-free'],
    })
  })

  it('rejects the old ordinary folder-card/default source for a folder tab', () => {
    const evidence = validRunnerActionEvidence()
    evidence.folderTreeContextTab.source = 'folder-card-default-open'
    evidence.folderTreeContextTab.path = 'folder-card-default-open'
    expect(runnerActionContract.evaluateRound23ResourceActionIsolationContract(evidence).pass).toBe(false)
  })

  it.each([
    ['ordinary inline expansion creates a tab', evidence => { evidence.inlineExpand.tabDelta = 1 }],
    ['ordinary inline expansion opens a window', evidence => { evidence.inlineExpand.windowDelta = 1 }],
    ['the explicit tree tab opens a BrowserWindow', evidence => { evidence.folderTreeContextTab.windowDelta = 1 }],
    ['the independent tree-window button opens a tab', evidence => { evidence.explicitWindow.tabDelta = 1 }],
  ])('fails closed when %s', (_label, mutate) => {
    const evidence = validRunnerActionEvidence()
    mutate(evidence)
    expect(runnerActionContract.evaluateRound23ResourceActionIsolationContract(evidence).pass).toBe(false)
  })

  it.each([
    ['selection dispatches a primary action', evidence => { evidence.selection.actionCount = 1 }],
    ['the primary action repeats', evidence => { evidence.primaryAction.invocationCount = 2 }],
    ['the offline action launches anyway', evidence => { evidence.primaryAction.launchSideEffects = 1 }],
    ['folder location is replaced by a tab action', evidence => { evidence.folderLocation.windowDelta = 0; evidence.folderLocation.tabDelta = 1 }],
    ['the explicit tree context tab creates a BrowserWindow', evidence => { evidence.folderTreeContextTab.windowDelta = 1 }],
    ['the explicit new-window control creates only a tab', evidence => { evidence.explicitWindow.windowDelta = 0; evidence.explicitWindow.tabDelta = 1 }],
    ['folder location and explicit window share a target', evidence => { evidence.folderLocation.targetId = evidence.explicitWindow.targetId }],
  ])('fails closed when %s', (_label, mutate) => {
    const evidence = validRunnerActionEvidence()
    mutate(evidence)
    expect(runnerActionContract.evaluateRound23ResourceActionIsolationContract(evidence).pass).toBe(false)
  })
})

describe('Round 23 formal Electron launch contract', () => {
  it('uses normal GPU and binds record mode to the same action options when the parent environment is stale', () => {
    const context = {
      tempRoot: 'C:\\owned\\round23-launch-contract',
      rootOwnershipToken: 'owned-root-token',
      runId: 'round23-run-id',
    }
    const launchContract = runnerActionContract.buildFormalElectronLaunchContract({
      PATH: 'C:\\owned\\node-bin',
      ELECTRON_DISABLE_GPU: '1',
      ELECTRON_RUN_AS_NODE: '1',
      GRM_ROUND23_EXTERNAL_IO: 'disabled',
      GRM_ROUND23_SAFETY_DB: 'C:\\owned\\safety.db',
    }, context)

    expect(launchContract.electronEnv).toMatchObject({
      PATH: 'C:\\owned\\node-bin',
      NODE_ENV: 'development',
      GRM_SMOKE_TEST: '1',
      GRM_TEMP_DATA_ROOT: context.tempRoot,
      GRM_ROUND23_ROOT_TOKEN: context.rootOwnershipToken,
      GRM_ROUND23_RUN_ID: context.runId,
      GRM_ROUND23_ACCEPTANCE_HOLD_OPEN: '1',
      GRM_ROUND23_EXTERNAL_IO: 'record',
      GRM_ROUND23_SAFETY_DB: 'C:\\owned\\safety.db',
    })
    expect(launchContract.electronEnv).not.toHaveProperty('ELECTRON_DISABLE_GPU')
    expect(launchContract.electronEnv).not.toHaveProperty('ELECTRON_RUN_AS_NODE')
    expect(launchContract.resourceLibraryOptions).toEqual({
      externalIoAdapter: true,
      tempRoot: context.tempRoot,
    })
  })

  it('wires formal launch and action options through one contract while preserving seed and diagnostic GPU contracts', async () => {
    const source = await readFile('scripts/round23-resource-accept.cjs', 'utf8')
    const formalStart = source.indexOf('async function runFormal')
    const diagnosticStart = source.indexOf('async function runIpcDenialDiagnostic')
    const seedStart = source.indexOf('async function seedIsolatedFixture')
    const mainStart = source.indexOf('async function main()')
    expect(formalStart).toBeGreaterThanOrEqual(0)
    expect(diagnosticStart).toBeGreaterThan(formalStart)
    expect(seedStart).toBeGreaterThanOrEqual(0)
    expect(mainStart).toBeGreaterThan(diagnosticStart)

    const formalSource = source.slice(formalStart, diagnosticStart)
    const seedSource = source.slice(seedStart, formalStart)
    const diagnosticSource = source.slice(diagnosticStart, mainStart)

    expect(formalSource.includes('buildFormalElectronLaunchContract(process.env,')).toBe(true)
    expect(formalSource.includes('env: formalLaunchContract.electronEnv')).toBe(true)
    expect(formalSource.includes('...formalLaunchContract.resourceLibraryOptions')).toBe(true)
    expect(formalSource.includes('process.env[ROUND23_EXTERNAL_IO_ENV]')).toBe(false)
    expect(formalSource.includes('ELECTRON_DISABLE_GPU')).toBe(false)
    expect(formalSource.includes('--disable-gpu')).toBe(false)

    expect(seedSource.includes("ELECTRON_DISABLE_GPU: '1'")).toBe(true)
    expect(seedSource.includes('delete seedEnv.ELECTRON_RUN_AS_NODE')).toBe(true)
    expect(diagnosticSource.includes("[ROUND23_EXTERNAL_IO_ENV]: 'record'")).toBe(true)
    expect(diagnosticSource.includes("ELECTRON_DISABLE_GPU: '1'")).toBe(true)
    expect(diagnosticSource.includes('delete electronEnv.ELECTRON_RUN_AS_NODE')).toBe(true)
  })
})

class FixtureLifecycleCancelled extends Error {
  constructor() {
    super('测试夹具生命周期已取消')
    this.name = 'FixtureLifecycleCancelled'
  }
}

type FixtureCancellationSignal = { readonly kind: 'cancelled' }

type FixtureLifecycle = {
  readonly wrappers: Set<VueWrapper>
  readonly cancellation: Promise<FixtureCancellationSignal>
  isActive(): boolean
  cancel(): void
}

type PageConfigLoaderFixtureHook = (pageConfigLoader: { ready(): Promise<void> }) => void

function createFixtureLifecycle(): FixtureLifecycle {
  let active = true
  let resolveCancellation: (() => void) | null = null
  const cancellation = new Promise<FixtureCancellationSignal>((resolve) => {
    resolveCancellation = () => resolve({ kind: 'cancelled' })
  })

  return {
    wrappers: new Set<VueWrapper>(),
    cancellation,
    isActive: () => active,
    cancel: () => {
      if (!active) return
      active = false
      resolveCancellation?.()
      resolveCancellation = null
    },
  }
}

function assertFixtureLifecycleActive(owner: FixtureLifecycle): void {
  if (!owner.isActive()) throw new FixtureLifecycleCancelled()
}

async function awaitFixtureBoundary<T>(owner: FixtureLifecycle, operation: PromiseLike<T>): Promise<T> {
  assertFixtureLifecycleActive(owner)
  const operationResult = Promise.resolve(operation).then((value) => ({ kind: 'value' as const, value }))
  const cancellationResult = owner.cancellation.then(() => ({ kind: 'cancelled' as const }))
  const result = await Promise.race([operationResult, cancellationResult])
  if (result.kind === 'cancelled') throw new FixtureLifecycleCancelled()
  assertFixtureLifecycleActive(owner)
  return result.value
}

function disposeFixtureWrappers(owner: FixtureLifecycle): void {
  const wrappers = [...owner.wrappers]
  owner.wrappers.clear()
  for (const wrapper of wrappers) wrapper.unmount()
}

function createDeferred<T>() {
  let resolveDeferred: ((value: T) => void) | null = null
  const promise = new Promise<T>((resolve) => {
    resolveDeferred = resolve
  })
  return {
    promise,
    resolve(value: T): void {
      if (!resolveDeferred) throw new Error('deferred 已完成')
      resolveDeferred(value)
      resolveDeferred = null
    },
  }
}

function makeGame(id = 'game-1'): Game {
  const game = new Game()
  game.id.value = id
  game.name.value = 'Test game'
  game.resourceType.value = 'game'
  game.resourcePath.value = 'C:\\library\\game.exe'
  return game
}

function makeWebsite(id = 'website-1'): Website {
  const website = new Website()
  website.id.value = id
  website.name.value = 'Test website'
  website.resourceType.value = 'website'
  website.resourcePath.value = 'https://example.test'
  return website
}

function makeFolder(id = 'folder-1'): ResourceFolderData {
  return {
    id,
    pageId: 'games',
    resourceType: 'game',
    name: 'Test folder',
    description: '',
    tags: [],
    metadata: {},
    defaultOpenMode: 'expand',
    parentFolderId: null,
    createdAt: '',
    updatedAt: '',
  }
}

function makeMenuItem(key: string) {
  return { key, icon: 'icon:test', label: key }
}

function createHarness(options: {
  isResourceCurrent?: (resource: BaseResources) => boolean
  isFolderCurrent?: (folder: ResourceFolderData) => boolean
  isFolderIdCurrent?: (folderId: string) => boolean
} = {}) {
  const handleResourceAction = vi.fn(
    async (_resource: BaseResources, _actionOptions?: ResourceActionOptions): Promise<ActionExecutionResult> => ({
      ok: true,
      action: 'open',
    }),
  )
  const handleContextMenu = vi.fn((_event: MouseEvent, _resource: BaseResources): void => {})
  const handleContextMenuClick = vi.fn((_payload: ResourceContextMenuPayload): void => {})
  const handleFolderCardContextMenu = vi.fn((_payload: FolderContextMenuPayload): void => {})
  const handleFolderClick = vi.fn((_folder: ResourceFolderData): void => {})
  const handleFolderTreeOpenWindow = vi.fn((_folderId: string): void => {})
  const showAddDialogHandler = vi.fn((): void => {})
  const openAddFolderDialog = vi.fn((_parentId?: string | null): void => {})

  const actions = useResourceLibraryActions({
    handleResourceAction,
    handleContextMenu,
    handleContextMenuClick,
    handleFolderCardContextMenu,
    handleFolderClick,
    handleFolderTreeOpenWindow,
    showAddDialogHandler,
    openAddFolderDialog,
    ...options,
  })

  return {
    actions,
    handleResourceAction,
    handleContextMenu,
    handleContextMenuClick,
    handleFolderCardContextMenu,
    handleFolderClick,
    handleFolderTreeOpenWindow,
    showAddDialogHandler,
    openAddFolderDialog,
  }
}

describe('Round 23D step 4 — resource library action adapter', () => {
  it('resource action uses the real resource instance and returns the protected callback result', async () => {
    const h = createHarness()
    const game = makeGame()

    await expect(h.actions.onResourceAction(game)).resolves.toEqual({ ok: true, action: 'open' })
    expect(h.handleResourceAction).toHaveBeenCalledTimes(1)
    expect(h.handleResourceAction).toHaveBeenCalledWith(game, undefined)
  })

  it('preserves the exact action options object and handlerName override', async () => {
    const h = createHarness()
    const game = makeGame()
    const options: ResourceActionOptions = { handlerName: 'launchWithLocale' }

    await h.actions.onResourceAction(game, options)

    expect(h.handleResourceAction).toHaveBeenCalledWith(game, options)
    expect(h.handleResourceAction.mock.calls[0]?.[1]).toBe(options)
  })

  it('fences duplicate in-flight resource actions to one callback', async () => {
    let release: ((result: ActionExecutionResult) => void) | null = null
    const gate = new Promise<ActionExecutionResult>((resolve) => {
      release = resolve
    })
    const h = createHarness()
    h.handleResourceAction.mockImplementation(() => gate)
    const game = makeGame()

    const first = h.actions.onResourceAction(game)
    const second = h.actions.onResourceAction(game)
    expect(h.handleResourceAction).toHaveBeenCalledTimes(1)
    if (!release) throw new Error('deferred resolver was not initialized')
    release({ ok: true, action: 'open' })
    await expect(first).resolves.toEqual({ ok: true, action: 'open' })
    await expect(second).resolves.toBeUndefined()
  })

  it('allows a later resource action after the first action settles', async () => {
    const h = createHarness()
    const game = makeGame()

    await h.actions.onResourceAction(game)
    await h.actions.onResourceAction(game)

    expect(h.handleResourceAction).toHaveBeenCalledTimes(2)
  })

  it('rejects non-resource action payloads without invoking any callback', async () => {
    const h = createHarness()

    await expect(h.actions.onResourceAction({ id: 'not-an-instance' })).resolves.toBeUndefined()
    expect(h.handleResourceAction).not.toHaveBeenCalled()
  })

  it('rejects an empty handlerName instead of forwarding an illegal override', async () => {
    const h = createHarness()
    const game = makeGame()

    await expect(h.actions.onResourceAction(game, { handlerName: ' ' })).resolves.toBeUndefined()
    expect(h.handleResourceAction).not.toHaveBeenCalled()
  })

  it('preserves the original MouseEvent for resource context menus', () => {
    const h = createHarness()
    const game = makeGame()
    const event = new MouseEvent('contextmenu', { clientX: 12, clientY: 18 })

    h.actions.onResourceContextMenu(event, game)

    expect(h.handleContextMenu).toHaveBeenCalledWith(event, game)
    expect(h.handleContextMenu.mock.calls[0]?.[0]).toBe(event)
  })

  it('rejects a missing or non-MouseEvent resource context payload', () => {
    const h = createHarness()
    const game = makeGame()

    h.actions.onResourceContextMenu(new Event('contextmenu'), game)
    h.actions.onResourceContextMenu(null, game)

    expect(h.handleContextMenu).not.toHaveBeenCalled()
  })

  it('routes a real resource context-menu item to the existing GRV wrapper', async () => {
    const h = createHarness()
    const game = makeGame()
    const item = makeMenuItem('launch')

    await h.actions.onContextMenuClick({ item, selectedItem: game })

    expect(h.handleContextMenuClick).toHaveBeenCalledWith({ item, selectedItem: game })
  })

  it('routes every production action alias through the existing wrapper', async () => {
    const h = createHarness()
    const game = makeGame()
    const keys = ['detail', 'play', 'open', 'read', 'read-v2', 'visit', 'delete', 'addToPlaylist', 'refresh-favicon', 'compress-to', 'extract-here', 'assignToFolder', 'moveToFolder']

    for (const key of keys) await h.actions.onContextMenuClick({ item: makeMenuItem(key), selectedItem: game })

    expect(h.handleContextMenuClick).toHaveBeenCalledTimes(keys.length)
  })

  it('rejects unknown resource menu keys as a safe no-op', async () => {
    const h = createHarness()

    await h.actions.onContextMenuClick({ item: makeMenuItem('not-a-production-key'), selectedItem: makeGame() })

    expect(h.handleContextMenuClick).not.toHaveBeenCalled()
  })

  it('rejects incomplete context-menu payloads without side effects', async () => {
    const h = createHarness()

    await h.actions.onContextMenuClick({ item: makeMenuItem('launch') })
    await h.actions.onContextMenuClick({ selectedItem: makeGame() })
    await h.actions.onContextMenuClick(null)

    expect(h.handleContextMenuClick).not.toHaveBeenCalled()
  })

  it('preserves folder context-menu event, folder instance, and menu array', () => {
    const h = createHarness()
    const folder = makeFolder()
    const event = new MouseEvent('contextmenu')
    const menuItems = ['openFolderInWindow', 'expandFolderInline', 'deleteFolderAction'].map(makeMenuItem)

    h.actions.onFolderCardContextMenu({ event, folder, menuItems })

    expect(h.handleFolderCardContextMenu).toHaveBeenCalledTimes(1)
    const forwarded = h.handleFolderCardContextMenu.mock.calls[0]?.[0]
    expect(forwarded?.event).toBe(event)
    expect(forwarded?.folder).toBe(folder)
    expect(forwarded?.menuItems).toBe(menuItems)
  })

  it('rejects an invalid folder context payload before GRV BaseView state changes', () => {
    const h = createHarness()
    const folder = makeFolder()

    h.actions.onFolderCardContextMenu({ event: new Event('contextmenu'), folder, menuItems: [makeMenuItem('deleteFolderAction')] })
    h.actions.onFolderCardContextMenu({ event: new MouseEvent('contextmenu'), folder: { id: '' }, menuItems: [] })

    expect(h.handleFolderCardContextMenu).not.toHaveBeenCalled()
  })

  it('routes all real folder-tree menu keys to the existing folder wrapper', async () => {
    const h = createHarness()
    const folder = makeFolder()
    const keys = ['openFolderInTab', 'openFolderInWindow', 'expandFolderInline', 'createSubfolder', 'moveFolderAction', 'editFolderAction', 'edit-cover', 'deleteFolderAction']

    for (const key of keys) await h.actions.onContextMenuClick({ item: makeMenuItem(key), selectedItem: folder })

    expect(h.handleContextMenuClick).toHaveBeenCalledTimes(keys.length)
  })

  it('rejects unknown folder menu keys and never falls through to resource handlers', async () => {
    const h = createHarness()

    await h.actions.onContextMenuClick({ item: makeMenuItem('delete-real-file'), selectedItem: makeFolder() })

    expect(h.handleContextMenuClick).not.toHaveBeenCalled()
    expect(h.handleResourceAction).not.toHaveBeenCalled()
  })

  it('routes folder clicks with the exact current folder object', () => {
    const h = createHarness()
    const folder = makeFolder()

    h.actions.onFolderClick(folder)

    expect(h.handleFolderClick).toHaveBeenCalledWith(folder)
  })

  it('rejects a folder click with a missing identifier', () => {
    const h = createHarness()

    h.actions.onFolderClick({ id: '', name: 'invalid' })

    expect(h.handleFolderClick).not.toHaveBeenCalled()
  })

  it('routes the folder-tree new-window id without opening a path itself', () => {
    const h = createHarness()

    h.actions.onFolderTreeOpenWindow('folder-42')

    expect(h.handleFolderTreeOpenWindow).toHaveBeenCalledWith('folder-42')
  })

  it('rejects an empty folder-tree new-window id', () => {
    const h = createHarness()

    h.actions.onFolderTreeOpenWindow('  ')

    expect(h.handleFolderTreeOpenWindow).not.toHaveBeenCalled()
  })

  it('rejects a non-empty folder-tree id when the caller says it is not current', () => {
    const h = createHarness({ isFolderIdCurrent: () => false })

    h.actions.onFolderTreeOpenWindow('folder-removed')

    expect(h.handleFolderTreeOpenWindow).not.toHaveBeenCalled()
  })

  it('keeps add-item and add-folder on their existing GRV callbacks', () => {
    const h = createHarness()

    h.actions.onAddItem()
    h.actions.onAddFolder('parent-1')

    expect(h.showAddDialogHandler).toHaveBeenCalledTimes(1)
    expect(h.openAddFolderDialog).toHaveBeenCalledWith('parent-1')
  })

  it('rejects stale resource payloads through the caller-provided current-instance gate', async () => {
    const h = createHarness({ isResourceCurrent: () => false })

    await h.actions.onResourceAction(makeGame())
    h.actions.onResourceContextMenu(new MouseEvent('contextmenu'), makeGame())

    expect(h.handleResourceAction).not.toHaveBeenCalled()
    expect(h.handleContextMenu).not.toHaveBeenCalled()
  })

  it('rejects stale folder payloads through the caller-provided current-folder gate', async () => {
    const h = createHarness({ isFolderCurrent: () => false })
    const folder = makeFolder()

    h.actions.onFolderClick(folder)
    h.actions.onFolderCardContextMenu({ event: new MouseEvent('contextmenu'), folder, menuItems: [makeMenuItem('deleteFolderAction')] })
    await h.actions.onContextMenuClick({ item: makeMenuItem('deleteFolderAction'), selectedItem: folder })

    expect(h.handleFolderClick).not.toHaveBeenCalled()
    expect(h.handleFolderCardContextMenu).not.toHaveBeenCalled()
    expect(h.handleContextMenuClick).not.toHaveBeenCalled()
  })

  it.each(['', '  ', 'not-a-resource-type'])('rejects a real BaseResources subclass with invalid resourceType %j', async (resourceType) => {
    const h = createHarness()
    const game = makeGame()
    game.resourceType.value = resourceType

    await h.actions.onResourceAction(game)
    await h.actions.onContextMenuClick({ item: makeMenuItem('open'), selectedItem: game })

    expect(h.handleResourceAction).not.toHaveBeenCalled()
    expect(h.handleContextMenuClick).not.toHaveBeenCalled()
  })

  it('passes through website resources without adding a local availability probe', async () => {
    const h = createHarness()
    const website = makeWebsite()

    await h.actions.onResourceAction(website)

    expect(h.handleResourceAction).toHaveBeenCalledWith(website, undefined)
  })

  it('does not mutate resource fields while adapting an action', async () => {
    const h = createHarness()
    const game = makeGame()
    const before = JSON.stringify(game)

    await h.actions.onResourceAction(game, { handlerName: 'launchWithLocale' })

    expect(JSON.stringify(game)).toBe(before)
  })

  it('uses the real BaseResources identity boundary rather than a copied resource shape', () => {
    const game = makeGame()

    expect(game).toBeInstanceOf(BaseResources)
    expect({ id: game.id.value, resourceType: 'game' }).not.toBeInstanceOf(BaseResources)
  })

  it('contains no second listener, IPC, availability, or reactive state owner', async () => {
    const source = await readFile('src/composables/useResourceLibraryActions.ts', 'utf8')

    expect(source).not.toMatch(/window\.electronAPI|addEventListener|removeEventListener|executeGuardedResourceAction|\b(ref|reactive|watch)\s*\(/)
  })
})

describe('Round 23D step 4 — real GenericResourceView current-payload gates', () => {
  const baseViewShowContextMenu = vi.fn()
  let activeFixtureOwner: FixtureLifecycle | null = null
  const gamePageConfig = {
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
    dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [] },
  }

  const BaseViewStub = {
    template: '<div class="real-grv-base"><slot /></div>',
    methods: {
      showContextMenuHandler(event: MouseEvent, item: unknown, menuItems: unknown[]): void {
        baseViewShowContextMenu(event, item, menuItems)
      },
    },
  }

  const simpleStub = (template = '<div />') => ({ template })
  const grvStubs = {
    AdaptiveWorkspaceShell: { template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
    AppPageHeader: simpleStub(),
    LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
    ResourceContextPanel: simpleStub(),
    ResourceLibraryContextContent: simpleStub(),
    ResourceLibraryCollection: { template: '<div><slot /></div>' },
    ResourceLibraryFolderTree: simpleStub(),
    TypeCapsuleBar: simpleStub(),
    FilterSidebar: simpleStub(),
    BaseView: BaseViewStub,
    MediaCard: simpleStub(),
    DetailPanel: simpleStub(),
    AppIcon: simpleStub(),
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
  }

  function beginFixtureLifecycle(): FixtureLifecycle {
    if (activeFixtureOwner) throw new Error('上一个测试夹具生命周期尚未清理')
    const owner = createFixtureLifecycle()
    activeFixtureOwner = owner
    return owner
  }

  function requireActiveFixtureLifecycle(): FixtureLifecycle {
    if (!activeFixtureOwner) throw new Error('当前测试没有活动的夹具生命周期')
    return activeFixtureOwner
  }

  function cleanupFixtureLifecycle(owner: FixtureLifecycle | null): void {
    owner?.cancel()
    if (owner && activeFixtureOwner === owner) activeFixtureOwner = null
    try {
      if (owner) disposeFixtureWrappers(owner)
    } finally {
      baseViewShowContextMenu.mockClear()
      Reflect.deleteProperty(window, 'electronAPI')
      document.body.innerHTML = ''
      vi.restoreAllMocks()
    }
  }

  beforeEach(() => {
    beginFixtureLifecycle()
  })

  async function mountRealGrv(
    owner: FixtureLifecycle = requireActiveFixtureLifecycle(),
    onPageConfigLoaderLoaded?: PageConfigLoaderFixtureHook,
    workspaceTabId?: string,
    workspaceTabState?: WorkspaceTabStateSnapshot | null,
    folderWindowScope?: { folderId: string; pageId: string } | null,
    options: { realTree?: boolean; workspaceMainOverflowY?: 'hidden' | 'auto' } = {},
  ) {
    try {
      assertFixtureLifecycleActive(owner)
      const initialFolder = makeFolder('folder-a')
      initialFolder.defaultOpenMode = 'window'
      let folderRows: ResourceFolderData[] = [initialFolder]
      const folderList = vi.fn(async () => ({ ok: true, data: folderRows }))
      const openFolderWindow = vi.fn(async (_input: { folderId: string }) => ({ ok: true }))
      const openFolderInTab = vi.fn(async (_input: { folderId: string; pageId: string; mode: 'explicit-new-tab' }) => ({ success: true, tabId: 'new-folder-tab' }))
      const captureFolderTabState = vi.fn(async (_input: { tabId: string; state: unknown }) => ({ success: true }))
      const openExternal = vi.fn(async (_url: string) => ({ success: true }))
      const api: Record<string, unknown> = {
        readJsonFile: vi.fn(async (filePath: string) => {
          if (filePath === 'configs/pages/pageOrder.json') {
            return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
          }
          if (filePath === 'configs/pages/GamePage.json') return { success: true, data: gamePageConfig }
          return { success: false, error: 'not found' }
        }),
        writeJsonFile: vi.fn(async () => ({ success: true })),
        folderList,
        folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
        folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
        folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
        folderCreate: vi.fn(async () => ({ ok: true })),
        folderUpdate: vi.fn(async () => ({ ok: true })),
        folderDelete: vi.fn(async () => ({ ok: true })),
        folderAssign: vi.fn(async () => ({ ok: true })),
        folderUnassign: vi.fn(async () => ({ ok: true })),
        folderGet: vi.fn(async () => ({ ok: true })),
        folderSyncTags: vi.fn(async () => ({ ok: true })),
        folderAssignMany: vi.fn(async () => ({ ok: true })),
        folderMove: vi.fn(async () => ({ ok: true })),
        folderMoveResources: vi.fn(async () => ({ ok: true })),
        sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
        sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
        sqliteSaveResource: vi.fn(async () => ({ ok: true })),
        checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
        getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
        openFolderWindow,
        openFolderInTab,
        captureFolderTabState,
        openExternal,
        onFoldersChanged: vi.fn(() => () => {}),
        mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
        mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
        mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
        onMediaGroupsChanged: vi.fn(() => () => {}),
      }
      Object.assign(window, { electronAPI: api })
      setActivePinia(createPinia())
      const { default: GenericResourceView } = await awaitFixtureBoundary(owner, import('../components/GenericResourceView.vue'))
      const { pageConfigLoader } = await awaitFixtureBoundary(owner, import('../configs/pages/PageConfigLoader.ts'))
      onPageConfigLoaderLoaded?.(pageConfigLoader)
      await awaitFixtureBoundary(owner, pageConfigLoader.ready())
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/games', name: 'games', component: { template: '<div />' } }],
      })
      await awaitFixtureBoundary(owner, router.push(workspaceTabId ? { path: '/games', query: { workspaceTabId } } : '/games'))
      await awaitFixtureBoundary(owner, router.isReady())
      const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
      assertFixtureLifecycleActive(owner)
      const workspaceMainOverflowY = options.workspaceMainOverflowY
      const adaptiveWorkspaceShellStub = workspaceMainOverflowY
        ? {
            template: '<div><slot name="header" /><slot name="left" /><main class="adaptive-workspace-shell__main" :style="{ overflowY: mainOverflowY }"><slot name="main" /></main><slot name="right" /></div>',
            data: () => ({ mainOverflowY: workspaceMainOverflowY }),
          }
        : grvStubs.AdaptiveWorkspaceShell
      const stubs = options.realTree || workspaceMainOverflowY
        ? {
            ...grvStubs,
            AdaptiveWorkspaceShell: adaptiveWorkspaceShellStub,
            ...(options.realTree ? { ResourceLibraryFolderTree: false } : {}),
          }
        : grvStubs
      const wrapper = mount(GenericResourceView, {
        props: {
          resourceType: 'Game',
          ...(folderWindowScope ? { pageConfig: gamePageConfig, folderWindowScope, workspaceTabState: workspaceTabState ?? null } : {}),
        },
        global: {
          plugins: [router, i18nTest],
          stubs,
        },
        attachTo: document.body,
      })
      owner.wrappers.add(wrapper)
      assertFixtureLifecycleActive(owner)
      await awaitFixtureBoundary(owner, flushPromises())
      return {
        wrapper,
        api,
        openFolderWindow,
        openFolderInTab,
        captureFolderTabState,
        openExternal,
        folderList,
        replaceFolderRows(rows: ResourceFolderData[]): void { folderRows = rows },
      }
    } catch (error) {
      disposeFixtureWrappers(owner)
      throw error
    }
  }

  function requireRealFolderTreeRow(wrapper: VueWrapper): HTMLElement {
    const root: unknown = wrapper.element
    if (!(root instanceof HTMLElement)) throw new Error('真实 GRV fixture 根节点不是 HTMLElement')
    const treeBody = root.querySelector<HTMLElement>('.resource-library-folder-tree__body')
    if (!treeBody) throw new Error('真实 GRV fixture 未挂载真实文件夹树')
    const folderRow = treeBody.querySelector<HTMLElement>('.resource-library-folder-tree__row--folder')
    if (!folderRow) throw new Error('真实文件夹树未渲染文件夹行')
    return folderRow
  }

  function pressFolderTreeCtrlEnter(row: HTMLElement, repeat = false): void {
    row.focus()
    row.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      repeat,
      bubbles: true,
      cancelable: true,
    }))
  }

  afterEach(() => {
    cleanupFixtureLifecycle(activeFixtureOwner)
  })

  it('cancels a stale GRV mount after the real teardown and keeps the next lifecycle isolated', async () => {
    const owner = requireActiveFixtureLifecycle()
    const readyDeferred = createDeferred<void>()
    const readyEntered = createDeferred<void>()
    let readyCalls = 0
    const unhandledRejections: string[] = []
    const onUnhandledRejection = (reason: Error) => { unhandledRejections.push(reason.message) }
    process.on('unhandledRejection', onUnhandledRejection)
    let staleMountSettled: Promise<void> | null = null
    let staleMountError: unknown = null

    try {
      const staleMount = mountRealGrv(owner, (pageConfigLoader) => {
        vi.spyOn(pageConfigLoader, 'ready').mockImplementationOnce(() => {
          readyCalls += 1
          readyEntered.resolve()
          return readyDeferred.promise
        })
      })
      staleMountSettled = staleMount.then(() => undefined, error => { staleMountError = error; return undefined })
      // Observe the actual seam entry; cold SFC transformation is not a 3-second lifecycle contract.
      await Promise.race([readyEntered.promise, staleMount])
      expect(readyCalls).toBe(1)
      cleanupFixtureLifecycle(owner)
      const nextOwner = beginFixtureLifecycle()
      readyDeferred.resolve()

      await expect(staleMount).rejects.toBeInstanceOf(FixtureLifecycleCancelled)
      expect(owner.wrappers.size).toBe(0)
      expect(document.body.innerHTML).toBe('')

      const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
        .mockResolvedValue({ ok: true, action: 'open' })
      const fresh = await mountRealGrv(nextOwner)
      const resource = makeGame('next-lifecycle-resource')
      fresh.wrapper.vm.items.splice(0, fresh.wrapper.vm.items.length, resource)
      const currentResource = fresh.wrapper.vm.items[0]
      if (!currentResource) throw new Error('下一生命周期未加载当前资源')
      await fresh.wrapper.vm.resourceLibraryActions.onResourceAction(currentResource)
      expect(fresh.wrapper.element.isConnected).toBe(true)
      expect(nextOwner.wrappers.size).toBe(1)
      expect(handlerSpy).toHaveBeenCalledTimes(1)
      await flushPromises()
      expect(unhandledRejections).toEqual([])
    } finally {
      if (owner.isActive()) cleanupFixtureLifecycle(owner)
      if (staleMountSettled) await staleMountSettled
      process.off('unhandledRejection', onUnhandledRejection)
    }
  })

  it('real GRV rejects stale resource A after same-id/type replacement and accepts current B once', async () => {
    const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
      .mockResolvedValue({ ok: true, action: 'open' })
    const mounted = await mountRealGrv()
    const vm = mounted.wrapper.vm
    vm.items.splice(0, vm.items.length, makeGame('same-resource'))
    const resourceA = vm.items[0]
    if (!resourceA) throw new Error('真实 GRV 未加载资源 A')
    const event = new MouseEvent('contextmenu')

    vm.items.splice(0, vm.items.length, makeGame('same-resource'))
    const resourceB = vm.items[0]
    if (!resourceB) throw new Error('真实 GRV 未加载资源 B')
    await vm.resourceLibraryActions.onResourceAction(resourceA)
    vm.resourceLibraryActions.onResourceContextMenu(event, resourceA)

    expect(handlerSpy).not.toHaveBeenCalled()
    expect(baseViewShowContextMenu).not.toHaveBeenCalled()

    await vm.resourceLibraryActions.onResourceAction(resourceB)
    vm.resourceLibraryActions.onResourceContextMenu(event, resourceB)
    expect(handlerSpy).toHaveBeenCalledTimes(1)
    expect(handlerSpy).toHaveBeenCalledWith(resourceB, expect.anything(), undefined)
    expect(baseViewShowContextMenu).toHaveBeenCalledTimes(1)
  })

  it('real GRV rejects invalid resourceType on a real Game instance for action and menu', async () => {
    const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
      .mockResolvedValue({ ok: true, action: 'open' })
    const mounted = await mountRealGrv()
    const resource = makeGame('invalid-resource')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resource)

    for (const resourceType of ['', '  ', 'not-a-resource-type']) {
      resource.resourceType.value = resourceType
      await mounted.wrapper.vm.resourceLibraryActions.onResourceAction(resource)
      mounted.wrapper.vm.resourceLibraryActions.onResourceContextMenu(new MouseEvent('contextmenu'), resource)
    }

    expect(handlerSpy).not.toHaveBeenCalled()
    expect(baseViewShowContextMenu).not.toHaveBeenCalled()
  })

  it('real GRV rejects stale folder A across click/context/menu and accepts current B', async () => {
    const mounted = await mountRealGrv()
    const vm = mounted.wrapper.vm
    const folderA = vm.folders[0]
    if (!folderA) throw new Error('真实 GRV 未加载文件夹 A')
    const replacementFolder = makeFolder(folderA.id)
    replacementFolder.defaultOpenMode = 'window'
    mounted.replaceFolderRows([replacementFolder])
    await vm.loadFolders()
    const folderB = vm.folders[0]
    if (!folderB) throw new Error('真实 GRV 未加载文件夹 B')
    const event = new MouseEvent('contextmenu')

    vm.resourceLibraryActions.onFolderClick(folderA)
    vm.resourceLibraryActions.onFolderCardContextMenu({ event, folder: folderA, menuItems: [makeMenuItem('openFolderInWindow')] })
    await vm.resourceLibraryActions.onContextMenuClick({ item: makeMenuItem('openFolderInWindow'), selectedItem: folderA })
    expect(mounted.openFolderWindow).not.toHaveBeenCalled()
    expect(baseViewShowContextMenu).not.toHaveBeenCalled()

    vm.resourceLibraryActions.onFolderClick(folderB)
    vm.resourceLibraryActions.onFolderCardContextMenu({ event, folder: folderB, menuItems: [makeMenuItem('openFolderInWindow')] })
    await vm.resourceLibraryActions.onContextMenuClick({ item: makeMenuItem('openFolderInWindow'), selectedItem: folderB })

    expect(mounted.openFolderWindow).toHaveBeenCalledTimes(2)
    expect(baseViewShowContextMenu).toHaveBeenCalledTimes(1)
  })

  it('real GRV tree open-window rejects unknown and removed ids but opens current id once', async () => {
    const mounted = await mountRealGrv()
    const vm = mounted.wrapper.vm
    const currentFolder = vm.folders[0]
    if (!currentFolder) throw new Error('真实 GRV 未加载当前文件夹')

    vm.resourceLibraryActions.onFolderTreeOpenWindow('unknown-folder')
    expect(mounted.openFolderWindow).not.toHaveBeenCalled()
    vm.resourceLibraryActions.onFolderTreeOpenWindow(currentFolder.id)
    expect(mounted.openFolderWindow).toHaveBeenCalledTimes(1)

    mounted.replaceFolderRows([])
    await vm.loadFolders()
    vm.resourceLibraryActions.onFolderTreeOpenWindow(currentFolder.id)
    expect(mounted.openFolderWindow).toHaveBeenCalledTimes(1)
  })

  it('real GRV folder-tree tab callback captures the active tab and fences duplicate explicit opens', async () => {
    const mounted = await mountRealGrv(requireActiveFixtureLifecycle(), undefined, 'active-folder-tab')
    const vm = mounted.wrapper.vm
    const currentFolder = vm.folders[0]
    if (!currentFolder) throw new Error('真实 GRV 未加载当前文件夹')
    const openFolderInTab = mounted.openFolderInTab
    const captureFolderTabState = mounted.captureFolderTabState
    const deferredOpen = createDeferred<{ success: true; tabId: string }>()
    openFolderInTab.mockImplementation(() => deferredOpen.promise)

    vm.resourceLibraryActions.onFolderTreeOpenTab('removed-folder')
    expect(captureFolderTabState).not.toHaveBeenCalled()
    expect(openFolderInTab).not.toHaveBeenCalled()

    const first = vm.resourceLibraryActions.onFolderTreeOpenTab(currentFolder.id)
    const duplicate = vm.resourceLibraryActions.onFolderTreeOpenTab(currentFolder.id)
    if (!first) throw new Error('当前文件夹的 tab callback 未触发')
    await expect(duplicate).resolves.toBeUndefined()
    await flushPromises()

    expect(captureFolderTabState).toHaveBeenCalledTimes(1)
    expect(captureFolderTabState).toHaveBeenCalledWith(expect.objectContaining({
      tabId: 'active-folder-tab',
      state: expect.objectContaining({ searchQuery: '', sortBy: 'name-asc', pageIndex: 0, expandedFolderIds: [] }),
    }))
    expect(openFolderInTab).toHaveBeenCalledTimes(1)
    expect(openFolderInTab).toHaveBeenCalledWith({ folderId: currentFolder.id, pageId: 'games', mode: 'explicit-new-tab' })
    deferredOpen.resolve({ success: true, tabId: 'new-folder-tab' })
    await expect(first).resolves.toBeUndefined()
  })

  it('real Tree Ctrl+Enter captures the active tab before one explicit new-tab open while repeated input is pending', async () => {
    const mounted = await mountRealGrv(
      requireActiveFixtureLifecycle(),
      undefined,
      'active-folder-tab',
      undefined,
      undefined,
      { realTree: true },
    )
    const row = requireRealFolderTreeRow(mounted.wrapper)
    const deferredCapture = createDeferred<{ success: true }>()
    const deferredOpen = createDeferred<{ success: true; tabId: string }>()
    const calls: string[] = []
    let captureReleased = false
    let openReleased = false
    mounted.captureFolderTabState.mockImplementation(() => {
      calls.push('capture-state')
      return deferredCapture.promise
    })
    mounted.openFolderInTab.mockImplementation(() => {
      calls.push('open-folder-tab')
      return deferredOpen.promise
    })

    try {
      pressFolderTreeCtrlEnter(row)
      await flushPromises()

      expect(calls).toEqual(['capture-state'])
      expect(mounted.captureFolderTabState).toHaveBeenCalledTimes(1)
      expect(mounted.captureFolderTabState).toHaveBeenCalledWith(expect.objectContaining({
        tabId: 'active-folder-tab',
        state: expect.objectContaining({ searchQuery: '', sortBy: 'name-asc', pageIndex: 0, expandedFolderIds: [] }),
      }))
      expect(mounted.openFolderInTab).not.toHaveBeenCalled()

      pressFolderTreeCtrlEnter(row)
      await flushPromises()

      expect(mounted.captureFolderTabState).toHaveBeenCalledTimes(1)
      expect(mounted.openFolderInTab).not.toHaveBeenCalled()
      expect(calls).toEqual(['capture-state'])

      captureReleased = true
      deferredCapture.resolve({ success: true })
      await deferredCapture.promise
      await flushPromises()

      expect(calls).toEqual(['capture-state', 'open-folder-tab'])
      expect(mounted.openFolderInTab).toHaveBeenCalledTimes(1)
      expect(mounted.openFolderInTab).toHaveBeenCalledWith({
        folderId: 'folder-a',
        pageId: 'games',
        mode: 'explicit-new-tab',
      })
      expect(mounted.openFolderWindow).not.toHaveBeenCalled()

      pressFolderTreeCtrlEnter(row)
      await flushPromises()

      expect(mounted.captureFolderTabState).toHaveBeenCalledTimes(1)
      expect(mounted.openFolderInTab).toHaveBeenCalledTimes(1)
      expect(calls).toEqual(['capture-state', 'open-folder-tab'])

      pressFolderTreeCtrlEnter(row, true)
      await flushPromises()

      expect(mounted.captureFolderTabState).toHaveBeenCalledTimes(1)
      expect(mounted.openFolderInTab).toHaveBeenCalledTimes(1)
      expect(calls).toEqual(['capture-state', 'open-folder-tab'])
    } finally {
      if (!captureReleased) {
        captureReleased = true
        deferredCapture.resolve({ success: true })
      }
      await deferredCapture.promise
      await flushPromises()

      if (!openReleased) {
        openReleased = true
        deferredOpen.resolve({ success: true, tabId: 'new-folder-tab' })
      }
      await deferredOpen.promise
      await flushPromises()
    }
  })

  it('real Tree Ctrl+Enter stops before opening a tab when active-tab state capture fails', async () => {
    const mounted = await mountRealGrv(
      requireActiveFixtureLifecycle(),
      undefined,
      'active-folder-tab',
      undefined,
      undefined,
      { realTree: true },
    )
    const row = requireRealFolderTreeRow(mounted.wrapper)
    mounted.captureFolderTabState.mockResolvedValue({ success: false })

    pressFolderTreeCtrlEnter(row)
    await flushPromises()

    expect(mounted.captureFolderTabState).toHaveBeenCalledTimes(1)
    expect(mounted.captureFolderTabState).toHaveBeenCalledWith(expect.objectContaining({ tabId: 'active-folder-tab' }))
    expect(mounted.openFolderInTab).not.toHaveBeenCalled()
    expect(mounted.openFolderWindow).not.toHaveBeenCalled()
  })

  it('real Tree explicit window button continues to open only a separate window', async () => {
    const mounted = await mountRealGrv(
      requireActiveFixtureLifecycle(),
      undefined,
      'active-folder-tab',
      undefined,
      undefined,
      { realTree: true },
    )
    const row = requireRealFolderTreeRow(mounted.wrapper)
    const windowButton = row.querySelector<HTMLButtonElement>('.resource-library-folder-tree__window-btn')
    if (!windowButton) throw new Error('真实文件夹树未渲染显式新窗口按钮')

    windowButton.click()
    await flushPromises()

    expect(mounted.openFolderWindow).toHaveBeenCalledTimes(1)
    expect(mounted.openFolderWindow).toHaveBeenCalledWith({ folderId: 'folder-a' })
    expect(mounted.captureFolderTabState).not.toHaveBeenCalled()
    expect(mounted.openFolderInTab).not.toHaveBeenCalled()
  })

  it('routes a real folder context-menu tab action through the GRV wrapper and keeps window and inline actions separate', async () => {
    const mounted = await mountRealGrv(requireActiveFixtureLifecycle(), undefined, 'active-folder-tab')
    const vm = mounted.wrapper.vm
    const currentFolder = vm.folders[0]
    if (!currentFolder) throw new Error('真实 GRV 未加载当前文件夹')

    const openTabItem = makeMenuItem('openFolderInTab')
    const first = vm.resourceLibraryActions.onContextMenuClick({ item: openTabItem, selectedItem: currentFolder })
    const duplicate = vm.resourceLibraryActions.onContextMenuClick({ item: openTabItem, selectedItem: currentFolder })
    await Promise.all([first, duplicate])

    expect(mounted.openFolderInTab).toHaveBeenCalledTimes(1)
    expect(mounted.openFolderInTab).toHaveBeenCalledWith({
      folderId: currentFolder.id,
      pageId: 'games',
      mode: 'explicit-new-tab',
    })
    expect(mounted.openFolderWindow).not.toHaveBeenCalled()

    await vm.resourceLibraryActions.onContextMenuClick({ item: makeMenuItem('openFolderInWindow'), selectedItem: currentFolder })
    expect(mounted.openFolderWindow).toHaveBeenCalledTimes(1)
    expect(mounted.openFolderWindow).toHaveBeenCalledWith({ folderId: currentFolder.id })

    await vm.resourceLibraryActions.onContextMenuClick({ item: makeMenuItem('expandFolderInline'), selectedItem: currentFolder })
    expect(mounted.openFolderInTab).toHaveBeenCalledTimes(1)
    expect(mounted.openFolderWindow).toHaveBeenCalledTimes(1)
    expect(vm.captureWorkspaceTabState().expandedFolderIds).toContain(currentFolder.id)
  })

  it('rejects a stale folder context before the main folder-tab request', async () => {
    const mounted = await mountRealGrv(requireActiveFixtureLifecycle())
    const vm = mounted.wrapper.vm
    const currentFolder = vm.folders[0]
    if (!currentFolder) throw new Error('真实 GRV 未加载当前文件夹')
    const item = makeMenuItem('openFolderInTab')

    await vm.resourceLibraryActions.onContextMenuClick({
      item,
      selectedItem: { ...currentFolder },
    })
    expect(mounted.openFolderInTab).not.toHaveBeenCalled()
    expect(mounted.captureFolderTabState).not.toHaveBeenCalled()
  })

  it('real scoped GRV restores and captures per-tab search, sort, selection, expansion, and scroll state', async () => {
    const workspaceState: WorkspaceTabStateSnapshot = {
      selectionId: 'selected-resource',
      selectedIds: ['selected-resource'],
      searchQuery: 'workspace-search',
      sortBy: 'name-desc',
      pageIndex: 0,
      expandedFolderIds: ['expanded-folder'],
      scrollTop: 37,
      detail: { open: false, resourceId: null, pageIndex: 0 },
    }
    const mounted = await mountRealGrv(
      requireActiveFixtureLifecycle(),
      undefined,
      'folder-tab-state-1',
      workspaceState,
      { folderId: 'folder-a', pageId: 'games' },
    )
    await flushPromises()
    const vm = mounted.wrapper.vm as unknown as {
      searchQuery: string
      sortBy: string
      selectedItems: Set<string>
      captureWorkspaceTabState: () => WorkspaceTabStateSnapshot
    }
    const scrollElement = mounted.wrapper.element.querySelector('.resource-content') as HTMLElement | null
    if (!scrollElement) throw new Error('scoped GRV has no resource-content scroll owner')
    expect(vm.searchQuery).toBe('workspace-search')
    expect(vm.sortBy).toBe('name-desc')
    expect(vm.selectedItems.has('selected-resource')).toBe(true)
    expect(scrollElement.scrollTop).toBe(37)
    expect(vm.captureWorkspaceTabState()).toMatchObject(workspaceState)
    expect(mounted.wrapper.emitted('workspace-ready')).toEqual([[{ ok: true, folderId: 'folder-a', pageId: 'games' }]])
  })

  const makeWorkspaceScrollState = (scrollTop: number): WorkspaceTabStateSnapshot => ({
    selectionId: 'selected-resource',
    selectedIds: ['selected-resource'],
    searchQuery: 'workspace-search',
    sortBy: 'name-desc',
    pageIndex: 0,
    expandedFolderIds: ['expanded-folder'],
    scrollTop,
    detail: { open: false, resourceId: null, pageIndex: 0 },
  })

  it('keeps resource-content as the tab scroll owner when the scoped main is hidden', async () => {
    const mounted = await mountRealGrv(
      requireActiveFixtureLifecycle(),
      undefined,
      'folder-tab-scroll-hidden',
      makeWorkspaceScrollState(37),
      { folderId: 'folder-a', pageId: 'games' },
      { workspaceMainOverflowY: 'hidden' },
    )
    const main = mounted.wrapper.element.querySelector('.adaptive-workspace-shell__main') as HTMLElement | null
    const resource = mounted.wrapper.element.querySelector('.resource-content') as HTMLElement | null
    if (!main || !resource) throw new Error('scoped GRV scroll-owner fixture is incomplete')
    const vm = mounted.wrapper.vm as unknown as {
      captureWorkspaceTabState: () => WorkspaceTabStateSnapshot
      restoreWorkspaceTabState: (state: WorkspaceTabStateSnapshot) => Promise<void>
    }

    expect(main.ownerDocument.defaultView?.getComputedStyle(main).overflowY).toBe('hidden')
    resource.scrollTop = 19
    main.scrollTop = 83
    expect(vm.captureWorkspaceTabState().scrollTop).toBe(19)

    await vm.restoreWorkspaceTabState(makeWorkspaceScrollState(44))
    expect(resource.scrollTop).toBe(44)
    expect(main.scrollTop).toBe(83)
  })

  it('uses the scoped main tab scroll owner when its computed overflow is auto', async () => {
    const mounted = await mountRealGrv(
      requireActiveFixtureLifecycle(),
      undefined,
      'folder-tab-scroll-auto',
      makeWorkspaceScrollState(37),
      { folderId: 'folder-a', pageId: 'games' },
      { workspaceMainOverflowY: 'auto' },
    )
    const main = mounted.wrapper.element.querySelector('.adaptive-workspace-shell__main') as HTMLElement | null
    const resource = mounted.wrapper.element.querySelector('.resource-content') as HTMLElement | null
    if (!main || !resource) throw new Error('scoped GRV scroll-owner fixture is incomplete')
    const vm = mounted.wrapper.vm as unknown as {
      captureWorkspaceTabState: () => WorkspaceTabStateSnapshot
      restoreWorkspaceTabState: (state: WorkspaceTabStateSnapshot) => Promise<void>
    }

    expect(main.ownerDocument.defaultView?.getComputedStyle(main).overflowY).toBe('auto')
    resource.scrollTop = 19
    main.scrollTop = 83
    expect(vm.captureWorkspaceTabState().scrollTop).toBe(83)

    await vm.restoreWorkspaceTabState(makeWorkspaceScrollState(44))
    expect(main.scrollTop).toBe(44)
    expect(resource.scrollTop).toBe(19)
  })

  it('resolves the current tab scroll owner after a mounted workspace changes overflow mode', async () => {
    const mounted = await mountRealGrv(
      requireActiveFixtureLifecycle(),
      undefined,
      'folder-tab-scroll-mode-change',
      makeWorkspaceScrollState(37),
      { folderId: 'folder-a', pageId: 'games' },
      { workspaceMainOverflowY: 'hidden' },
    )
    const main = mounted.wrapper.element.querySelector('.adaptive-workspace-shell__main') as HTMLElement | null
    const resource = mounted.wrapper.element.querySelector('.resource-content') as HTMLElement | null
    if (!main || !resource) throw new Error('scoped GRV scroll-owner fixture is incomplete')
    const vm = mounted.wrapper.vm as unknown as {
      captureWorkspaceTabState: () => WorkspaceTabStateSnapshot
      restoreWorkspaceTabState: (state: WorkspaceTabStateSnapshot) => Promise<void>
    }

    main.style.overflowY = 'hidden'
    resource.scrollTop = 12
    main.scrollTop = 81
    expect(vm.captureWorkspaceTabState().scrollTop).toBe(12)

    main.style.overflowY = 'auto'
    main.scrollTop = 34
    expect(vm.captureWorkspaceTabState().scrollTop).toBe(34)

    const pendingRestore = vm.restoreWorkspaceTabState(makeWorkspaceScrollState(46))
    main.style.overflowY = 'hidden'
    await pendingRestore
    expect(resource.scrollTop).toBe(46)
    expect(main.scrollTop).toBe(34)
    expect(vm.captureWorkspaceTabState().scrollTop).toBe(46)
  })

  it('real GRV uses canonical resource identity for the duplicate fence', async () => {
    const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
      .mockResolvedValue({ ok: true, action: 'open' })
    const mounted = await mountRealGrv()
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, makeGame('canonical-resource'))
    const resource = mounted.wrapper.vm.items[0]
    if (!resource) throw new Error('真实 GRV 未加载规范身份资源')
    await mounted.wrapper.vm.resourceLibraryActions.onResourceAction(resource)
    expect(handlerSpy).toHaveBeenCalledTimes(1)
  })
})

describe('Round 23D step 4 — real GenericResourceView to MediaCard entry', () => {
  const validCover = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
  const baseViewShowContextMenu = vi.fn()
  let activeFixtureOwner: FixtureLifecycle | null = null
  const simpleStub = (template = '<div />') => ({ template })
  const funCardStub = {
    template: '<div class="fun-card" @click="$emit(\'click\', $event)"><slot /></div>',
    emits: ['click'],
  }
  const funTagStub = { template: '<span class="fun-tag-stub">{{ text }}</span>', props: ['text'] }
  const appIconStub = {
    template: '<span class="app-icon-stub" :data-icon="name" />',
    props: ['name', 'decorative', 'size'],
  }
  const baseViewStub = {
    template: '<div class="real-card-grv-base"><slot /></div>',
    methods: {
      showContextMenuHandler(event: MouseEvent, item: unknown, menuItems: unknown[]): void {
        baseViewShowContextMenu(event, item, menuItems)
      },
    },
  }
  const gamePageConfig = {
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
    dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [] },
  }

  function makeStorageBinding(stableId = 'vol:round23'): StorageBinding {
    return {
      version: 1,
      stableId,
      identitySource: 'volume-serial',
      identityReliable: true,
      relativePath: 'games/test.exe',
      entryKind: 'file',
      originalDriveLetter: 'C:',
      volumeLabelHint: 'Round23',
      createdAt: '2026-09-06T00:00:00.000Z',
      updatedAt: '2026-09-06T00:00:00.000Z',
    }
  }

  function prepareGame(id: string, canonicalPath = 'C:\\canonical\\game.exe') {
    const game = makeGame(id)
    const binding = makeStorageBinding(`vol:${id}`)
    game.coverPath.value = validCover
    game.tags.value = ['entry-tag']
    game.resourcePath.value = canonicalPath
    game.storageBinding.value = binding
    game.folderSize.value = 1
    return { game, binding, canonicalPath }
  }

  async function awaitRealAction(
    handlerSpy: { mock: { results: ReadonlyArray<{ value?: unknown }> } },
    eventPromise: Promise<unknown>,
    expectedCalls: number,
  ): Promise<void> {
    await vi.waitFor(() => expect(handlerSpy).toHaveBeenCalledTimes(expectedCalls), { timeout: 3000, interval: 20 })
    const handlerResult = handlerSpy.mock.results[expectedCalls - 1]?.value
    if (!(handlerResult instanceof Promise)) throw new Error('真实 action handler 未返回可等待 Promise')
    await handlerResult
    await eventPromise
  }

  function beginFixtureLifecycle(): FixtureLifecycle {
    if (activeFixtureOwner) throw new Error('上一个测试夹具生命周期尚未清理')
    const owner = createFixtureLifecycle()
    activeFixtureOwner = owner
    return owner
  }

  function requireActiveFixtureLifecycle(): FixtureLifecycle {
    if (!activeFixtureOwner) throw new Error('当前测试没有活动的夹具生命周期')
    return activeFixtureOwner
  }

  function cleanupFixtureLifecycle(owner: FixtureLifecycle | null): void {
    owner?.cancel()
    if (owner && activeFixtureOwner === owner) activeFixtureOwner = null
    try {
      if (owner) disposeFixtureWrappers(owner)
    } finally {
      unregisterInsertDriveDialog()
      resetCoordinatorForTest()
      baseViewShowContextMenu.mockClear()
      Reflect.deleteProperty(window, 'electronAPI')
      document.body.innerHTML = ''
      vi.restoreAllMocks()
    }
  }

  beforeEach(() => {
    beginFixtureLifecycle()
  })

  async function mountRealGrvWithMediaCard(
    owner: FixtureLifecycle = requireActiveFixtureLifecycle(),
    onPageConfigLoaderLoaded?: PageConfigLoaderFixtureHook,
  ) {
    try {
      assertFixtureLifecycleActive(owner)
      const initialFolder = makeFolder('folder-card')
    initialFolder.defaultOpenMode = 'window'
    let folderRows: ResourceFolderData[] = [initialFolder]
    const openFolderWindow = vi.fn(async (_input: { folderId: string }) => ({ ok: true }))
    const resolveResourcePath = vi.fn(async (_binding: StorageBinding | null, _originalPath?: string, _isWebsite?: boolean): Promise<ResolveResult> => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: 'D:\\resolved\\game.exe',
    }))
    const launchGame = vi.fn(async (_resolvedPath: string, _resourceName: string) => ({
      success: true,
      pid: 4321,
      windowTitles: [],
    }))
    const api = {
      readJsonFile: vi.fn(async (filePath: string) => {
        if (filePath === 'configs/pages/pageOrder.json') {
          return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
        }
        if (filePath === 'configs/pages/GamePage.json') return { success: true, data: gamePageConfig }
        return { success: false, error: 'not found' }
      }),
      writeJsonFile: vi.fn(async () => ({ success: true })),
      folderList: vi.fn(async () => ({ ok: true, data: folderRows })),
      folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
      folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
      folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
      folderCreate: vi.fn(async () => ({ ok: true })),
      folderUpdate: vi.fn(async () => ({ ok: true })),
      folderDelete: vi.fn(async () => ({ ok: true })),
      folderAssign: vi.fn(async () => ({ ok: true })),
      folderUnassign: vi.fn(async () => ({ ok: true })),
      folderGet: vi.fn(async () => ({ ok: true })),
      folderSyncTags: vi.fn(async () => ({ ok: true })),
      folderAssignMany: vi.fn(async () => ({ ok: true })),
      folderMove: vi.fn(async () => ({ ok: true })),
      folderMoveResources: vi.fn(async () => ({ ok: true })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
      sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
      sqliteSaveResource: vi.fn(async () => ({ ok: true })),
      checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
      getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
      resolveResourcePath,
      launchGame,
      activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'activity-1' } })),
      openFolderWindow,
      openExternal: vi.fn(async (_url: string) => ({ success: true })),
      onFoldersChanged: vi.fn(() => () => {}),
      mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
      mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
      onMediaGroupsChanged: vi.fn(() => () => {}),
    }
    Object.assign(window, { electronAPI: api })
    setActivePinia(createPinia())
    const { default: GenericResourceView } = await awaitFixtureBoundary(owner, import('../components/GenericResourceView.vue'))
    const { pageConfigLoader } = await awaitFixtureBoundary(owner, import('../configs/pages/PageConfigLoader.ts'))
    onPageConfigLoaderLoaded?.(pageConfigLoader)
    await awaitFixtureBoundary(owner, pageConfigLoader.ready())
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/games', name: 'games', component: { template: '<div />' } },
        { path: '/search', name: 'search', component: { template: '<div />' } },
      ],
    })
    await awaitFixtureBoundary(owner, router.push('/games'))
    await awaitFixtureBoundary(owner, router.isReady())
    const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
    assertFixtureLifecycleActive(owner)
    const wrapper = mount(GenericResourceView, {
      props: { resourceType: 'Game' },
      global: {
        plugins: [router, i18nTest],
        stubs: {
          AdaptiveWorkspaceShell: { template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
          AppPageHeader: simpleStub(),
          LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
          ResourceLibraryFolderTree: simpleStub(),
          TypeCapsuleBar: simpleStub(),
          FilterSidebar: simpleStub(),
          BaseView: baseViewStub,
          AppIcon: appIconStub,
          'fun-card': funCardStub,
          'fun-tag': funTagStub,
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
    owner.wrappers.add(wrapper)
    assertFixtureLifecycleActive(owner)
    await awaitFixtureBoundary(owner, flushPromises())
    return { wrapper, api, MediaCard, resolveResourcePath, launchGame, router, replaceFolderRows: (rows: ResourceFolderData[]) => { folderRows = rows } }
    } catch (error) {
      disposeFixtureWrappers(owner)
      throw error
    }
  }

  afterEach(() => {
    cleanupFixtureLifecycle(activeFixtureOwner)
  })

  async function selectResourceAndFindLaunchButton(mounted: Awaited<ReturnType<typeof mountRealGrvWithMediaCard>>) {
    const card = mounted.wrapper.find('.media-card--resource-library')
    expect(card.exists()).toBe(true)
    await card.trigger('click')
    await flushPromises()

    const context = mounted.wrapper.find('[data-testid="resource-library-context"]')
    expect(context.exists()).toBe(true)
    const action = context.find('.detail-actions button.btn-play')
    expect(action.exists()).toBe(true)
    expect(action.element.tagName).toBe('BUTTON')
    expect(action.attributes('role')).toBeUndefined()
    return action
  }

  it('cancels a stale GRV-to-MediaCard mount after the real teardown and keeps the next lifecycle actionable', async () => {
    const owner = requireActiveFixtureLifecycle()
    const readyDeferred = createDeferred<void>()
    let readyCalls = 0
    const unhandledRejections: string[] = []
    const onUnhandledRejection = (reason: Error) => { unhandledRejections.push(reason.message) }
    process.on('unhandledRejection', onUnhandledRejection)
    let staleMountSettled: Promise<void> | null = null
    let staleMountError: unknown = null

    try {
      const staleMount = mountRealGrvWithMediaCard(owner, (pageConfigLoader) => {
        vi.spyOn(pageConfigLoader, 'ready').mockImplementationOnce(() => {
          readyCalls += 1
          return readyDeferred.promise
        })
      })
      staleMountSettled = staleMount.then(() => undefined, error => { staleMountError = error; return undefined })
      await vi.waitFor(() => {
        if (staleMountError) {
          const detail = staleMountError instanceof Error ? staleMountError.stack || staleMountError.message : String(staleMountError)
          throw new Error(`stale GRV-to-MediaCard mount failed before PageConfigLoader.ready: ${detail}`)
        }
        expect(readyCalls).toBe(1)
      }, { timeout: 3000, interval: 20 })
      cleanupFixtureLifecycle(owner)
      const nextOwner = beginFixtureLifecycle()
      readyDeferred.resolve()

      await expect(staleMount).rejects.toBeInstanceOf(FixtureLifecycleCancelled)
      expect(owner.wrappers.size).toBe(0)
      expect(document.body.innerHTML).toBe('')

      const fresh = await mountRealGrvWithMediaCard(nextOwner)
      const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
      const prepared = prepareGame('next-card-lifecycle')
      fresh.wrapper.vm.items.splice(0, fresh.wrapper.vm.items.length, prepared.game)
      await flushPromises()
      const action = await selectResourceAndFindLaunchButton(fresh)
      await awaitRealAction(handlerSpy, action.trigger('click'), 1)
      expect(fresh.wrapper.element.isConnected).toBe(true)
      expect(nextOwner.wrappers.size).toBe(1)
      expect(fresh.launchGame).toHaveBeenCalledTimes(1)
      await flushPromises()
      expect(unhandledRejections).toEqual([])
    } finally {
      if (owner.isActive()) cleanupFixtureLifecycle(owner)
      if (staleMountSettled) await staleMountSettled
      process.off('unhandledRejection', onUnhandledRejection)
    }
  })

  it('通过真实 GRV、ResourceLibraryCollection 与 MediaCard 到达最终 IPC，并保持详情/标签/多选边界', async () => {
    const mounted = await mountRealGrvWithMediaCard()
    const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
    const toastSpy = vi.spyOn(notify, 'toast')
    const prepared = prepareGame('entry-resource')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, prepared.game)
    await flushPromises()
    // The real GRV also probes this bound resource when the collection changes.
    // Observe that background probe before exact action/detail call accounting.
    await vi.waitFor(() => expect(mounted.resolveResourcePath).toHaveBeenCalledExactlyOnceWith(
      prepared.binding, prepared.canonicalPath, false,
    ), { timeout: 3000 })
    await flushPromises()
    const currentResource = mounted.wrapper.vm.items[0]
    if (!currentResource) throw new Error('真实 GRV 未渲染当前资源')

    const card = mounted.wrapper.find('.media-card--resource-library')
    expect(card.exists()).toBe(true)
    expect(card.find('.media-tag-clickable').exists()).toBe(false)
    expect(card.find('button.resource-library-action').exists()).toBe(false)
    const selectionProbeCallStarts: number[] = []
    async function selectAndVerifyAvailabilityProbe() {
      const resolverCallsBeforeSelection = mounted.resolveResourcePath.mock.calls.length
      const handlerCallsBeforeSelection = handlerSpy.mock.calls.length
      const ipcCallsBeforeSelection = mounted.launchGame.mock.calls.length
      const action = await selectResourceAndFindLaunchButton(mounted)
      const selectionProbeCalls = mounted.resolveResourcePath.mock.calls.slice(resolverCallsBeforeSelection)
      expect(selectionProbeCalls).toHaveLength(1)
      const selectionProbeCall = selectionProbeCalls[0]
      expect(selectionProbeCall?.[0]).toMatchObject(prepared.binding)
      expect(selectionProbeCall?.[1]).toBe(prepared.canonicalPath)
      expect(selectionProbeCall?.[2]).toBe(false)
      expect(handlerSpy).toHaveBeenCalledTimes(handlerCallsBeforeSelection)
      expect(mounted.launchGame).toHaveBeenCalledTimes(ipcCallsBeforeSelection)
      selectionProbeCallStarts.push(resolverCallsBeforeSelection)
      return action
    }

    let launchButton = await selectAndVerifyAvailabilityProbe()
    const resolveCallsBeforeTag = mounted.resolveResourcePath.mock.calls.length
    const tag = mounted.wrapper.find('[data-testid="resource-library-context"] .detail-tag-clickable')
    expect(tag.exists()).toBe(true)
    await tag.trigger('click')
    await flushPromises()
    expect(mounted.router.currentRoute.value.name).toBe('search')
    expect(mounted.router.currentRoute.value.query).toEqual({ categoryIds: 'games', tags: 'entry-tag' })
    expect(mounted.wrapper.vm.selectedItem?.id?.value).toBe('entry-resource')
    expect(handlerSpy).not.toHaveBeenCalled()
    expect(mounted.resolveResourcePath).toHaveBeenCalledTimes(resolveCallsBeforeTag)
    expect(mounted.launchGame).not.toHaveBeenCalled()
    launchButton = mounted.wrapper.find('.detail-actions button.btn-play')
    expect(launchButton.exists()).toBe(true)

    let reselectProbeCalls = 0
    for (const expectedCalls of [1, 2, 3]) {
      expect(launchButton.exists()).toBe(true)
      const resolverCallsBeforeAction = mounted.resolveResourcePath.mock.calls.length
      const handlerCallsBeforeAction = handlerSpy.mock.calls.length
      const ipcCallsBeforeAction = mounted.launchGame.mock.calls.length
      await awaitRealAction(handlerSpy, launchButton.trigger('click'), handlerCallsBeforeAction + 1)
      expect(handlerSpy).toHaveBeenCalledTimes(expectedCalls)
      expect(mounted.resolveResourcePath).toHaveBeenCalledTimes(resolverCallsBeforeAction + 1)
      const actionResolveCall = mounted.resolveResourcePath.mock.calls[resolverCallsBeforeAction]
      expect(actionResolveCall?.[0]).toMatchObject(prepared.binding)
      expect(actionResolveCall?.[1]).toBe(prepared.canonicalPath)
      expect(actionResolveCall?.[2]).toBe(false)
      expect(mounted.launchGame).toHaveBeenCalledTimes(ipcCallsBeforeAction + 1)
      expect(mounted.launchGame).toHaveBeenNthCalledWith(expectedCalls, 'D:\\resolved\\game.exe', 'Test game')
      await flushPromises()
      expect(mounted.wrapper.vm.showDetailDialog).toBe(false)
      expect(mounted.wrapper.vm.selectedItem).toBeNull()
      useGameRunningStore().removeRunningGame('entry-resource')
      await flushPromises()

      if (expectedCalls < 3) {
        const resolverCallsBeforeReselection = mounted.resolveResourcePath.mock.calls.length
        launchButton = await selectAndVerifyAvailabilityProbe()
        reselectProbeCalls += mounted.resolveResourcePath.mock.calls.length - resolverCallsBeforeReselection
        expect(mounted.wrapper.vm.showDetailDialog).toBe(true)
        expect(mounted.wrapper.vm.selectedItem?.id?.value).toBe('entry-resource')
      }
    }

    expect(selectionProbeCallStarts).toHaveLength(3)
    expect(reselectProbeCalls).toBe(2)
    expect(mounted.resolveResourcePath).toHaveBeenCalledTimes(resolveCallsBeforeTag + 3 + reselectProbeCalls)
    for (const call of mounted.resolveResourcePath.mock.calls.slice(resolveCallsBeforeTag)) {
      expect(call[0]).toMatchObject(prepared.binding)
      expect(call[1]).toBe(prepared.canonicalPath)
      expect(call[2]).toBe(false)
    }
    expect(mounted.launchGame).toHaveBeenNthCalledWith(1, 'D:\\resolved\\game.exe', 'Test game')
    expect(mounted.launchGame).toHaveBeenNthCalledWith(2, 'D:\\resolved\\game.exe', 'Test game')
    expect(mounted.launchGame).toHaveBeenNthCalledWith(3, 'D:\\resolved\\game.exe', 'Test game')
    expect(prepared.game.resourcePath.value).toBe(prepared.canonicalPath)
    expect(prepared.game.storageBinding.value).toMatchObject(prepared.binding)
    expect(toastSpy.mock.calls.filter(([type]) => type === 'error')).toHaveLength(0)

    const resolverCallsBeforeMultiSelection = mounted.resolveResourcePath.mock.calls.length
    await mounted.wrapper.vm.toggleMultiSelectMode()
    await flushPromises()
    const multiCard = mounted.wrapper.find('.media-card--resource-library')
    expect(multiCard.find('button.resource-library-action').exists()).toBe(false)
    await multiCard.trigger('click')
    await flushPromises()
    expect(mounted.wrapper.vm.selectedItems.has('entry-resource')).toBe(true)
    expect(handlerSpy).toHaveBeenCalledTimes(3)
    expect(mounted.resolveResourcePath).toHaveBeenCalledTimes(resolverCallsBeforeMultiSelection)
    expect(mounted.launchGame).toHaveBeenCalledTimes(3)
  })

  it('真实 MediaCard 的旧实例 action 在同 id 替换后被 GRV 当前实例守卫拒绝，而当前实例只执行一次', async () => {
    const mounted = await mountRealGrvWithMediaCard()
    const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
    const resourceA = prepareGame('same-card-resource', 'C:\\canonical\\old.exe')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resourceA.game)
    await flushPromises()
    const staleCard = mounted.wrapper.findComponent(mounted.MediaCard)
    expect(staleCard.exists()).toBe(true)

    const resourceB = prepareGame('same-card-resource', 'C:\\canonical\\new.exe')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resourceB.game)
    await flushPromises()
    staleCard.vm.$emit('action', resourceA.game)
    await flushPromises()
    expect(mounted.resolveResourcePath).not.toHaveBeenCalled()
    expect(mounted.launchGame).not.toHaveBeenCalled()

    const currentAction = await selectResourceAndFindLaunchButton(mounted)
    const resolveCallsBeforeAction = mounted.resolveResourcePath.mock.calls.length
    await awaitRealAction(handlerSpy, currentAction.trigger('click'), 1)
    expect(mounted.resolveResourcePath).toHaveBeenCalledTimes(resolveCallsBeforeAction + 1)
    expect(mounted.resolveResourcePath.mock.calls[resolveCallsBeforeAction]?.[0]).toMatchObject(resourceB.binding)
    expect(mounted.resolveResourcePath.mock.calls[resolveCallsBeforeAction]?.[1]).toBe(resourceB.canonicalPath)
    expect(mounted.launchGame).toHaveBeenCalledWith('D:\\resolved\\game.exe', 'Test game')
  })

  it('真实守卫在 RESOURCE_NOT_FOUND 时提示一次、不进入最终启动 IPC，并保留 canonical/resourceBinding', async () => {
    const mounted = await mountRealGrvWithMediaCard()
    const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
    const toastSpy = vi.spyOn(notify, 'toast')
    const appI18n = (await import('../locales')).default
    const prepared = prepareGame('unavailable-resource')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, prepared.game)
    await flushPromises()

    const action = await selectResourceAndFindLaunchButton(mounted)
    const resolveCallsBeforeAction = mounted.resolveResourcePath.mock.calls.length
    mounted.resolveResourcePath.mockResolvedValue({
      success: false,
      error: { code: 'RESOURCE_NOT_FOUND', message: '资源不可用' },
    })
    await awaitRealAction(handlerSpy, action.trigger('click'), 1)

    expect(mounted.resolveResourcePath).toHaveBeenCalledTimes(resolveCallsBeforeAction + 1)
    expect(mounted.launchGame).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith(
      'error',
      String(appI18n.global.t('common.error')),
      String(appI18n.global.t('common.resourceNotFound')),
    )
    expect(prepared.game.resourcePath.value).toBe(prepared.canonicalPath)
    expect(prepared.game.storageBinding.value).toMatchObject(prepared.binding)
  })

  it('真实缺盘动作经既有 Coordinator pendingAction 重试，最终解析与启动各恰好一次', async () => {
    const mounted = await mountRealGrvWithMediaCard()
    const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
    const prepared = prepareGame('pending-resource')
    const results: ResolveResult[] = [
      { success: true, status: 'DRIVE_NOT_CONNECTED', binding: prepared.binding },
      { success: true, status: 'AVAILABLE', resolvedPath: 'D:\\rebound\\game.exe' },
    ]
    let resolveIndex = 0
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, prepared.game)
    await flushPromises()
    const action = await selectResourceAndFindLaunchButton(mounted)
    const resolveCallsBeforeAction = mounted.resolveResourcePath.mock.calls.length
    mounted.resolveResourcePath.mockImplementation(async () => {
      const result = results[Math.min(resolveIndex, results.length - 1)]
      resolveIndex += 1
      return result
    })

    let operationId: string | null = null
    const dialogShow = vi.fn((options: { operationId: string }) => { operationId = options.operationId })
    registerInsertDriveDialog({ show: dialogShow })
    const actionPromise = action.trigger('click')
    await vi.waitFor(() => expect(handlerSpy).toHaveBeenCalledTimes(1), { timeout: 3000, interval: 20 })
    const handlerResult = handlerSpy.mock.results[0]?.value
    if (!(handlerResult instanceof Promise)) throw new Error('真实 pending action handler 未返回可等待 Promise')
    await vi.waitFor(() => expect(dialogShow).toHaveBeenCalledTimes(1), { timeout: 3000, interval: 20 })
    if (!operationId) throw new Error('真实 Coordinator 未产生 operationId')
    const coordinator = getInsertDriveDialogCoordinator()
    coordinator.resolveFound(operationId)
    coordinator.resolveFound(operationId)
    await handlerResult
    await actionPromise

    expect(mounted.resolveResourcePath).toHaveBeenCalledTimes(resolveCallsBeforeAction + 2)
    expect(mounted.resolveResourcePath.mock.calls[resolveCallsBeforeAction]?.[0]).toMatchObject(prepared.binding)
    expect(mounted.resolveResourcePath.mock.calls[resolveCallsBeforeAction]?.[1]).toBe(prepared.canonicalPath)
    expect(mounted.resolveResourcePath.mock.calls[resolveCallsBeforeAction + 1]?.[0]).toMatchObject(prepared.binding)
    expect(mounted.resolveResourcePath.mock.calls[resolveCallsBeforeAction + 1]?.[1]).toBe(prepared.canonicalPath)
    expect(mounted.launchGame).toHaveBeenCalledTimes(1)
    expect(mounted.launchGame).toHaveBeenCalledWith('D:\\rebound\\game.exe', 'Test game')
    expect(prepared.game.resourcePath.value).toBe(prepared.canonicalPath)
  })

  it('真实 Coordinator 取消不会被 GRV 追加错误提示，也不会进入最终启动 IPC', async () => {
    const mounted = await mountRealGrvWithMediaCard()
    const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
    const toastSpy = vi.spyOn(notify, 'toast')
    const prepared = prepareGame('cancelled-resource')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, prepared.game)
    await flushPromises()
    const action = await selectResourceAndFindLaunchButton(mounted)
    const resolveCallsBeforeAction = mounted.resolveResourcePath.mock.calls.length
    mounted.resolveResourcePath.mockResolvedValue({
      success: true,
      status: 'DRIVE_NOT_CONNECTED',
      binding: prepared.binding,
    })

    let operationId: string | null = null
    const dialogShow = vi.fn((options: { operationId: string }) => { operationId = options.operationId })
    registerInsertDriveDialog({ show: dialogShow })
    const actionPromise = action.trigger('click')
    await vi.waitFor(() => expect(handlerSpy).toHaveBeenCalledTimes(1), { timeout: 3000, interval: 20 })
    const handlerResult = handlerSpy.mock.results[0]?.value
    if (!(handlerResult instanceof Promise)) throw new Error('真实取消 action handler 未返回可等待 Promise')
    await vi.waitFor(() => expect(dialogShow).toHaveBeenCalledTimes(1), { timeout: 3000, interval: 20 })
    if (!operationId) throw new Error('真实 Coordinator 未产生取消 operationId')
    getInsertDriveDialogCoordinator().cancel(operationId)
    await handlerResult
    await actionPromise

    expect(mounted.resolveResourcePath).toHaveBeenCalledTimes(resolveCallsBeforeAction + 1)
    expect(toastSpy.mock.calls.filter(([type]) => type === 'error')).toHaveLength(0)
    expect(mounted.launchGame).not.toHaveBeenCalled()
  })

  it('owned DEV observer receives the real GRV cancellation result only after the pending guard settles', async () => {
    const mounted = await mountRealGrvWithMediaCard()
    const prepared = prepareGame('observed-cancelled-resource')
    mounted.resolveResourcePath.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: prepared.binding })
    const token = '10000000-0000-4000-8000-000000000001'
    const attribute = 'data-grm-action-observer-token'
    const previous = document.documentElement.getAttribute(attribute)
    const events: unknown[] = []
    const listener = (event: Event) => events.push((event as CustomEvent<unknown>).detail)
    let operationId: string | null = null
    let pending: Promise<ActionExecutionResult> | null = null
    const dialogShow = vi.fn((options: { operationId: string }) => { operationId = options.operationId })
    registerInsertDriveDialog({ show: dialogShow })
    document.documentElement.setAttribute(attribute, token)
    document.addEventListener('grm:resource-action-complete', listener)
    try {
      pending = mounted.wrapper.vm.handleResourceAction(prepared.game)
      await vi.waitFor(() => expect(dialogShow).toHaveBeenCalledTimes(1), { timeout: 3000, interval: 20 })
      expect(events).toEqual([])
      if (!operationId) throw new Error('missing real guard operation')
      getInsertDriveDialogCoordinator().cancel(operationId)
      expect(await pending).toEqual({ ok: false, code: 'CANCELLED' })
      expect(events).toEqual([{
        token,
        resourceId: 'observed-cancelled-resource',
        resourceType: 'game',
        name: 'Test game',
        result: { ok: false, code: 'CANCELLED' },
      }])
      expect(mounted.launchGame).not.toHaveBeenCalled()
      expect(prepared.game.resourcePath.value).toBe(prepared.canonicalPath)
    } finally {
      if (operationId) getInsertDriveDialogCoordinator().cancel(operationId)
      if (pending) await pending.catch(() => undefined)
      document.removeEventListener('grm:resource-action-complete', listener)
      if (previous === null) document.documentElement.removeAttribute(attribute)
      else document.documentElement.setAttribute(attribute, previous)
    }
  })

  it('已有 handler 启动失败提示不会被 GRV 重复提示', async () => {
    const mounted = await mountRealGrvWithMediaCard()
    const handlerSpy = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')
    const toastSpy = vi.spyOn(notify, 'toast')
    const prepared = prepareGame('handler-failure-resource')
    mounted.launchGame.mockImplementation(async () => ({ success: false, pid: 0, windowTitles: [] }))
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, prepared.game)
    await flushPromises()

    const action = await selectResourceAndFindLaunchButton(mounted)
    const resolveCallsBeforeAction = mounted.resolveResourcePath.mock.calls.length
    await awaitRealAction(handlerSpy, action.trigger('click'), 1)
    expect(mounted.resolveResourcePath).toHaveBeenCalledTimes(resolveCallsBeforeAction + 1)
    const errorCalls = toastSpy.mock.calls.filter(([type]) => type === 'error')
    expect(errorCalls).toHaveLength(1)
    expect(toastSpy).toHaveBeenCalledWith('error', '启动失败', '未知错误')
    expect(mounted.launchGame).toHaveBeenCalledTimes(1)
  })
})
