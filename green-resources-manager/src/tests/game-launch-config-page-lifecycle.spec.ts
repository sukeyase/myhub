import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import {
  computed,
  defineComponent,
  h,
  reactive,
  ref,
  shallowRef,
  toRaw,
  watch,
} from 'vue'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

import ResourceLibraryContextContent from '../components/resource-library/ResourceLibraryContextContent.vue'
import GameLaunchConfigEditor from '../components/GameLaunchConfigEditor.vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { Game } from '../configs/resources/game.ts'
import type { GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import type { RecommendationHit } from '../types/recommendation'
import { getCurrentLanguage, setLanguage } from '../locales'
import i18n from '../locales'
import { validateGameLaunchConfig } from '../utils/gameLaunchConfig.ts'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'
import { createPendingWriteExitOwner } from '../composables/createPendingWriteExitOwner'
import { useMyhubResourceWriteScope } from '../components/myhub-resource-view/useMyhubResourceWriteScope'

type MemoryRecord = Record<string, unknown>
type SaveResponse = { ok: boolean }
type SaveOutcome = { ok: boolean; code?: string }
type ToolsReadResult =
  | { ok: true; value: unknown }
  | { ok: false; code: 'INVALID_GAME_LAUNCH_TOOLS' | 'GAME_LAUNCH_TOOLS_READ_FAILED' }
type ReadResultInput = ToolsReadResult | Promise<ToolsReadResult>
type ReadStatus = 'idle' | 'loading' | 'ready' | 'invalid' | 'error'
type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T | PromiseLike<T>): void
  reject(reason?: unknown): void
  settle(): void
}
type PageConfig = { id: string; type: string; name: string }
type RuntimeControls = {
  selectGame(game: Game): void
  setRightOpen(open: boolean): void
  setPageConfig(config: PageConfig): void
  setItems(items: Game[]): void
}
type ProductionRuntime = {
  scopedSaver: ReturnType<typeof createScopedResourceSaver>
  saveData(): Promise<unknown>
  saveGameLaunchConfig(game: Game, input: unknown): Promise<SaveOutcome>
  retryGameLaunchToolsRead(): void
  gameLaunchConfigGame: { value: Game | null }
  currentPageId: { value: string }
  workspaceRightOpen: { value: boolean }
  gameLaunchToolsReadStatus: { value: ReadStatus }
  gameLaunchToolsReadValue: { value: unknown }
  gameLaunchToolsEditorValue: { value: unknown }
  controls: RuntimeControls
}
type Fixture = ReturnType<typeof createFixture>
type MountedHost = { wrapper: VueWrapper; runtime: ProductionRuntime }

const originalLanguage = getCurrentLanguage()
const mountedWrappers = new Set<VueWrapper>()
const deferredSettlers: Array<() => void> = []

function isRecord(value: unknown): value is MemoryRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cloneRecord(value: unknown): MemoryRecord {
  const clone: unknown = JSON.parse(JSON.stringify(value))
  if (!isRecord(clone)) throw new Error('owned fixture expected a record')
  return clone
}

function clonePage(value: unknown): MemoryRecord[] {
  if (!Array.isArray(value)) throw new Error('owned fixture expected a page array')
  return value.map(cloneRecord)
}

function createDeferred<T>(fallback: T): Deferred<T> {
  let resolvePromise: ((value: T | PromiseLike<T>) => void) | undefined
  let rejectPromise: ((reason?: unknown) => void) | undefined
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const deferred: Deferred<T> = {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise?.(value)
    },
    reject(reason) {
      if (settled) return
      settled = true
      rejectPromise?.(reason)
    },
    settle() {
      if (settled) return
      settled = true
      resolvePromise?.(fallback)
    },
  }
  deferredSettlers.push(() => deferred.settle())
  return deferred
}

async function drainPromises(): Promise<void> {
  for (let pass = 0; pass < 5; pass += 1) await flushPromises()
}

function gameInput(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    resourceType: 'game',
    name: 'Owned lifecycle game ' + id,
    resourcePath: 'C:\\grm-owned-fixtures\\games\\' + id + '.exe',
    storageBinding: null,
    parentFolderId: null,
    tags: ['fixture-tag'],
    playTime: 37,
    playCount: 6,
    visitedSessions: ['2026-05-06T07:08:09.000Z'],
    rating: 4,
    comment: 'owned lifecycle fixture',
    isFavorite: false,
    ...overrides,
  }
}

function createGame(id: string, overrides: Record<string, unknown> = {}): Game {
  return Game.fromJSON(gameInput(id, overrides))
}

function literalConfig(): GameLaunchConfig {
  return {
    version: 1,
    mode: 'direct',
    extraArgs: ['', '--profile', '"two words"', '  spaced  '],
    workingDirectory: { mode: 'custom', path: 'C:\\Owned Games\\Working Folder' },
  }
}

const productionScript = readFileSync('src/components/MyhubResourceViewSetup.ts', 'utf8')
const productionSource = ts.createSourceFile(
  'MyhubResourceViewSetup.game-launch-lifecycle-seam.ts',
  productionScript,
  ts.ScriptTarget.Latest,
  true,
)

const requiredProductionNames = [
  'resourceTypeToPageIdMap',
  'resourceType',
  'pageConfig',
  'currentPageId',
  'scopedSaver',
  'enqueueResourceViewWrite',
  'pageWrites',
  'persistPageScope',
  'saveData',
  'pendingGameLaunchConfigSaves',
  'saveGameLaunchConfig',
  'UNCONFIRMED_GAME_LAUNCH_TOOLS',
  'gameLaunchConfigGame',
  'gameLaunchToolsReadStatus',
  'gameLaunchToolsReadValue',
  'gameLaunchToolsEditorValue',
  'isCurrentGameLaunchToolsRead',
  'readGameLaunchToolsFor',
  'retryGameLaunchToolsRead',
] as const
const productionSnippets = new Map<string, string>()
let toolsReadWatchRegistration = ''
const writeScopeText = readFileSync('src/components/myhub-resource-view/useMyhubResourceWriteScope.ts', 'utf8')
const writeScopeSource = ts.createSourceFile(
  'useMyhubResourceWriteScope.lifecycle-owner.ts',
  writeScopeText,
  ts.ScriptTarget.Latest,
  true,
)
let writeScopeWatchRegistration = ''
let writeScopeUnmountRegistration = ''

function isNamedCall(node: ts.CallExpression, name: string): boolean {
  return ts.isIdentifier(node.expression) && node.expression.text === name
}

function collectProductionSeams(node: ts.Node): void {
  if (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    requiredProductionNames.includes(node.name.text as (typeof requiredProductionNames)[number]) &&
    !productionSnippets.has(node.name.text) &&
    (node.name.text !== 'resourceType' ||
      (node.initializer && ts.isCallExpression(node.initializer) && isNamedCall(node.initializer, 'computed')))
  ) {
    if (!node.initializer) throw new Error('GenericResourceView declaration has no initializer: ' + node.name.text)
    productionSnippets.set(node.name.text, node.initializer.getText(productionSource))
  }

  if (ts.isCallExpression(node) && isNamedCall(node, 'watch')) {
    const source = node.arguments[0]
    if (source && ts.isArrayLiteralExpression(source)) {
      const names = source.elements.map(element => element.getText(productionSource))
      if (
        names.some(name => name === 'gameLaunchConfigGame') &&
        names.some(name => name === 'workspaceRightOpen') &&
        names.some(name => name === 'batchSaveScopeKey') &&
        names.some(name => name === '() => items.value')
      ) {
        toolsReadWatchRegistration = node.getText(productionSource)
      }
    }
  }

  ts.forEachChild(node, collectProductionSeams)
}
collectProductionSeams(productionSource)

function collectWriteScopeLifecycle(node: ts.Node): void {
  if (ts.isCallExpression(node) && isNamedCall(node, 'watch')) {
    const source = node.arguments[0]
    if (source && ts.isIdentifier(source) && source.text === 'batchSaveScopeKey') {
      writeScopeWatchRegistration = node.getText(writeScopeSource)
    }
  }
  if (ts.isCallExpression(node) && isNamedCall(node, 'onBeforeUnmount')) {
    const handler = node.arguments[0]
    if (handler && ts.isIdentifier(handler) && handler.text === 'dispose') {
      writeScopeUnmountRegistration = node.getText(writeScopeSource)
    }
  }
  ts.forEachChild(node, collectWriteScopeLifecycle)
}
collectWriteScopeLifecycle(writeScopeSource)

function productionSnippet(name: (typeof requiredProductionNames)[number]): string {
  const snippet = productionSnippets.get(name)
  if (!snippet) throw new Error('GenericResourceView production seam is missing: ' + name)
  return snippet
}

if (
  productionSnippets.size !== requiredProductionNames.length ||
  !toolsReadWatchRegistration ||
  !productionScript.includes('useMyhubResourceWriteScope({') ||
  !writeScopeWatchRegistration ||
  !writeScopeUnmountRegistration
) {
  throw new Error('MyhubResourceView production watcher/lifecycle seam is incomplete')
}

function isRuntimeControls(value: unknown): value is RuntimeControls {
  if (!isRecord(value)) return false
  return typeof value.selectGame === 'function'
    && typeof value.setRightOpen === 'function'
    && typeof value.setPageConfig === 'function'
    && typeof value.setItems === 'function'
}

function isProductionRuntime(value: unknown): value is ProductionRuntime {
  if (!isRecord(value)) return false
  return typeof value.saveData === 'function'
    && typeof value.saveGameLaunchConfig === 'function'
    && typeof value.retryGameLaunchToolsRead === 'function'
    && isRecord(value.gameLaunchConfigGame)
    && isRecord(value.currentPageId)
    && isRecord(value.workspaceRightOpen)
    && isRecord(value.gameLaunchToolsReadStatus)
    && isRecord(value.gameLaunchToolsReadValue)
    && isRecord(value.gameLaunchToolsEditorValue)
    && isRuntimeControls(value.controls)
    && typeof value.scopedSaver === 'object'
    && value.scopedSaver !== null
}

function readStatus(value: unknown): ReadStatus {
  if (value === 'idle' || value === 'loading' || value === 'ready' || value === 'invalid' || value === 'error') {
    return value
  }
  return 'error'
}

function createFixture(options: { initialGame?: Game; folderWindow?: boolean } = {}) {
  const initialGame = options.initialGame ?? createGame('lifecycle-primary')
  const secondGame = createGame('lifecycle-secondary', { comment: 'second owned game' })
  const pageConfigs: Record<string, PageConfig> = {
    games: { id: 'games', type: 'Game', name: 'Games' },
    images: { id: 'images', type: 'Manga', name: 'Images' },
  }
  const props = reactive<{
    pageConfig: PageConfig
    resourceType: string
    folderWindowScope: { pageId: string; folderId: string } | null
  }>({
    pageConfig: pageConfigs.games,
    resourceType: 'Game',
    folderWindowScope: null,
  })
  const items = ref<Game[]>([initialGame, secondGame])
  const detailPanel = {
    selectedItem: ref<Game | null>(initialGame),
    dispose: vi.fn(),
    closeDetail: vi.fn(),
  }
  const workspaceRightOpen = ref(true)
  const isFolderWindow = ref(options.folderWindow ?? false)
  const isElectronEnvironment = ref(true)
  const queuedReadResults: ReadResultInput[] = []
  const pageWrites: Array<{ pageId: string; records: MemoryRecord[] }> = []
  const resourceWrites: Array<{ resourceType: string; record: MemoryRecord }> = []
  const pageRecords = new Map<string, MemoryRecord[]>()
  const resourceRecords = new Map<string, MemoryRecord>()

  const recordPageCall = (pageId: string, payload: unknown): MemoryRecord[] => {
    const records = clonePage(payload)
    pageWrites.push({ pageId, records })
    return records
  }
  const commitPage = (pageId: string, records: MemoryRecord[]): void => {
    pageRecords.set(pageId, clonePage(records))
  }
  const recordResourceCall = (resourceType: string, payload: unknown): MemoryRecord => {
    const record = cloneRecord(payload)
    resourceWrites.push({ resourceType, record })
    return record
  }
  const commitResourceRecord = (record: MemoryRecord): void => {
    if (typeof record.id === 'string') resourceRecords.set(record.id, cloneRecord(record))
  }
  const api = {
    sqliteSavePageResources: vi.fn(async (pageId: string, payload: unknown): Promise<SaveResponse> => {
      const records = recordPageCall(pageId, payload)
      commitPage(pageId, records)
      return { ok: true }
    }),
    sqliteSaveResource: vi.fn(async (resourceType: string, payload: unknown): Promise<SaveResponse> => {
      const record = recordResourceCall(resourceType, payload)
      commitResourceRecord(record)
      return { ok: true }
    }),
    sqliteDeleteResource: vi.fn(async (_resourceType: string, id: string): Promise<SaveResponse> => {
      resourceRecords.delete(id)
      return { ok: true }
    }),
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE' })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: false, code: 'FOLDER_NOT_FOUND' })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    removeGlobalScreenshotListener: vi.fn(),
    removeAllListeners: vi.fn(),
  }
  const loadGameLaunchToolsResult = vi.fn(async (): Promise<ToolsReadResult> => {
    const next = queuedReadResults.shift() ?? { ok: true as const, value: null }
    return await next
  })
  const pageConfigLoader = {
    getPageConfig: vi.fn((pageId: string): PageConfig | undefined => pageConfigs[pageId]),
  }

  return {
    initialGame,
    secondGame,
    pageConfigs,
    props,
    items,
    detailPanel,
    workspaceRightOpen,
    isFolderWindow,
    isElectronEnvironment,
    queuedReadResults,
    pageWrites,
    resourceWrites,
    pageRecords,
    resourceRecords,
    recordPageCall,
    commitPage,
    recordResourceCall,
    commitResourceRecord,
    api,
    loadGameLaunchToolsResult,
    pageConfigLoader,
  }
}

function createProductionRuntime(fixture: Fixture): ProductionRuntime {
  const writeScope = useMyhubResourceWriteScope({
    items: fixture.items,
    isFolderWindow: computed(() => fixture.isFolderWindow.value),
    currentPageId: computed(() => fixture.props.pageConfig.id || ''),
    pageConfigId: () => fixture.props.pageConfig?.id ?? '',
    resourceTypeProp: () => fixture.props.resourceType,
    folderWindowScope: () => fixture.props.folderWindowScope,
    onScopeChanged: () => {},
  })
  const code = [
    'let folderDialogDisposed=false',
    'let resourceViewSaveTail=null',
    'let gameLaunchToolsReadAttempt=0',
    'let batchAddTagPresentationId=0',
    'let batchDeleteTagPresentationId=0',
    'let batchDeletePresentationId=0',
    'let workspaceTabDisposed=false',
    'let deepLinkDisposed=false',
    'let deepLinkOpId=0',
    'let disposeFavoriteChanged=null',
    'let gameProcessEndedUnsubscribe=null',
    'let playtimeUpdateTimer=null',
    'const resourceTypeToPageIdMap=' + productionSnippet('resourceTypeToPageIdMap'),
    'const resourceType=' + productionSnippet('resourceType'),
    'const pageConfig=' + productionSnippet('pageConfig'),
    'const currentPageId=' + productionSnippet('currentPageId'),
    'const batchSaveScopeKey=writeScope.batchSaveScopeKey',
    'const captureBatchSaveScope=writeScope.captureBatchSaveScope',
    'const isBatchSaveScopeCurrent=writeScope.isBatchSaveScopeCurrent',
    'const scopedSaver=' + productionSnippet('scopedSaver'),
    'const persistPageScope=' + productionSnippet('persistPageScope'),
    'const pageWrites=' + productionSnippet('pageWrites'),
    'const enqueueResourceViewWrite=' + productionSnippet('enqueueResourceViewWrite'),
    'const saveData=' + productionSnippet('saveData'),
    'const pendingGameLaunchConfigSaves=' + productionSnippet('pendingGameLaunchConfigSaves'),
    'const saveGameLaunchConfig=' + productionSnippet('saveGameLaunchConfig'),
    'const UNCONFIRMED_GAME_LAUNCH_TOOLS=' + productionSnippet('UNCONFIRMED_GAME_LAUNCH_TOOLS'),
    'const gameLaunchConfigGame=' + productionSnippet('gameLaunchConfigGame'),
    'const gameLaunchToolsReadStatus=' + productionSnippet('gameLaunchToolsReadStatus'),
    'const gameLaunchToolsReadValue=' + productionSnippet('gameLaunchToolsReadValue'),
    'const gameLaunchToolsEditorValue=' + productionSnippet('gameLaunchToolsEditorValue'),
    'const isCurrentGameLaunchToolsRead=' + productionSnippet('isCurrentGameLaunchToolsRead'),
    'const readGameLaunchToolsFor=' + productionSnippet('readGameLaunchToolsFor'),
    'const retryGameLaunchToolsRead=' + productionSnippet('retryGameLaunchToolsRead'),
    'const controls={selectGame(game){detailPanel.selectedItem.value=game},setRightOpen(open){workspaceRightOpen.value=open},setPageConfig(config){props.pageConfig=config},setItems(next){items.value=next}}',
    toolsReadWatchRegistration,
    '({scopedSaver,saveData,saveGameLaunchConfig,retryGameLaunchToolsRead,gameLaunchConfigGame,currentPageId,workspaceRightOpen,gameLaunchToolsReadStatus,gameLaunchToolsReadValue,gameLaunchToolsEditorValue,controls})',
  ].join(';\n')
  const compiled = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const runtimeValue: unknown = runInNewContext(compiled, {
    createScopedResourceSaver,
    createPendingWriteExitOwner,
    BaseResources,
    Game,
    validateGameLaunchConfig,
    computed,
    ref,
    shallowRef,
    resourceOpenWithDialogOperation: shallowRef(null),
    reactive,
    watch,
    writeScope,
    items: fixture.items,
    props: fixture.props,
    pageConfigLoader: fixture.pageConfigLoader,
    detailPanel: fixture.detailPanel,
    showBatchAddTagDialog: ref(false),
    showBatchDeleteTagDialog: ref(false),
    showBatchDeleteConfirmDialog: ref(false),
    // Neutral folder-dialog presentation dependencies of the extracted shared
    // scope/unmount closures; this fixture still exercises real game writes.
    folderDialogMode: ref('add'),
    folderDialogSaveFailed: ref(false),
    folderPickerSaveFailed: ref(false),
    folderDialogFromPicker: ref(false),
    showFolderDialog: ref(false),
    showFolderPicker: ref(false),
    pendingCreateParentFolderId: ref(null),
    pickerTargetResource: ref(null),
    pickerTargetFolder: ref(null),
    workspaceRightOpen: fixture.workspaceRightOpen,
    isFolderWindow: fixture.isFolderWindow,
    isElectronEnvironment: fixture.isElectronEnvironment,
    saveManager: { loadGameLaunchToolsResult: fixture.loadGameLaunchToolsResult },
    window: {
      electronAPI: fixture.api,
      removeEventListener: vi.fn(),
    },
    collection: { dispose: vi.fn() },
    previewLoader: { dispose: vi.fn() },
    comicViewerSession: { dispose: vi.fn() },
    enrichment: { dispose: vi.fn() },
    unregisterImportContext: vi.fn(),
    resetActiveRecFolder: vi.fn(),
    descendantScan: { dispose: vi.fn() },
    disposeExpansion: vi.fn(),
    filterComposable: { stopLocaleWatch: vi.fn() },
    handleRequestUpdatePlaytime: vi.fn(),
    handleRequestFinalPlaytime: vi.fn(),
    clearInterval: vi.fn(),
  })
  if (!isProductionRuntime(runtimeValue)) {
    throw new Error('GenericResourceView lifecycle fixture could not load production closures')
  }
  const initialRecords = fixture.items.value.map(item => cloneRecord(toRaw(item).getSaveData()))
  fixture.pageRecords.set('games', clonePage(initialRecords))
  for (const record of initialRecords) {
    if (typeof record.id === 'string') fixture.resourceRecords.set(record.id, cloneRecord(record))
  }
  runtimeValue.scopedSaver.initSnapshots(fixture.items.value)
  return runtimeValue
}

const DetailPanelStub = {
  props: ['visible', 'embedded', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'],
  template: '<div data-testid="detail-panel-stub"><slot name="extra" /></div>',
}
const AvailabilityHintStub = { template: '<div data-testid="availability-hint-stub" />' }
const AppIconStub = { props: ['name', 'decorative', 'size'], template: '<span data-testid="app-icon-stub" />' }

const similarHit: RecommendationHit = {
  entityKey: 'resource::games::lifecycle-related',
  pageId: 'games',
  name: 'Related owned game',
  kind: 'resource',
  tags: ['fixture-tag'],
  score: 0.9,
  reasons: [{ code: 'tag-overlap', detail: 'owned fixture match' }],
  availability: 'available',
  resourceType: 'Game',
  resourceId: 'lifecycle-related',
  matchedTagCanonicals: ['fixture-tag'],
}

function mountHost(fixture: Fixture, withContext = false): MountedHost {
  if (withContext) vi.stubGlobal('electronAPI', fixture.api)
  let mountedRuntime: ProductionRuntime | null = null
  const Harness = defineComponent({
    name: 'GameLaunchConfigPageLifecycleHarness',
    setup() {
      const runtime = createProductionRuntime(fixture)
      mountedRuntime = runtime
      if (!withContext) return () => h('div', { 'data-testid': 'lifecycle-host' })

      return () => {
        const game = runtime.gameLaunchConfigGame.value
        const id = game ? BaseResources.extractPrimitiveValue(toRaw(game).id) : ''
        const pageId = runtime.currentPageId.value
        return h(ResourceLibraryContextContent, {
          selectedItem: game,
          detailPanelType: 'game',
          isRunning: false,
          visible: runtime.workspaceRightOpen.value,
          reference: game && typeof id === 'string'
            ? { resourceType: 'game', resourceId: id, pageId }
            : null,
          parentFolderId: null,
          onUpdateResource: async () => {},
          onToggleFavorite: () => {},
          game,
          launchTools: runtime.gameLaunchToolsEditorValue.value,
          launchToolsReadStatus: readStatus(runtime.gameLaunchToolsReadStatus.value),
          onRetryLaunchTools: runtime.retryGameLaunchToolsRead,
          onSaveGameLaunchConfig: runtime.saveGameLaunchConfig,
          recommendationVisible: true,
          recommendationHits: [similarHit],
          recommendationLoading: false,
          recommendationDisabled: false,
          recommendationError: null,
          recommendationErrorCode: null,
          recommendationLimit: 4,
          recommendationFeedbackEnabled: true,
        }, {
          extra: () => h('div', { 'data-testid': 'existing-extra-slot' }, 'Existing preview'),
        })
      }
    },
  })
  const wrapper = mount(Harness, {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: {
        DetailPanel: DetailPanelStub,
        AvailabilityHint: AvailabilityHintStub,
        AppIcon: AppIconStub,
      },
    },
  })
  mountedWrappers.add(wrapper)
  if (!mountedRuntime) throw new Error('Vue host did not register the production lifecycle fixture')
  return { wrapper, runtime: mountedRuntime }
}

function unmountHost(host: MountedHost): void {
  host.wrapper.unmount()
  mountedWrappers.delete(host.wrapper)
}

function queueReadResult(fixture: Fixture, result: ReadResultInput): void {
  fixture.queuedReadResults.push(result)
}

function ownedProfiles(id: string): MemoryRecord {
  return {
    version: 1,
    profiles: [{
      id,
      label: 'Owned ' + id,
      kind: 'custom',
      executablePath: 'C:\\grm-owned-fixtures\\tools\\' + id + '.exe',
    }],
  }
}

function setGameFields(game: Game, phase: 'queued' | 'latest'): void {
  game.tags.value = ['fixture-tag', phase === 'queued' ? 'queued-tag' : 'latest-tag']
  game.playTime.value = phase === 'queued' ? 64 : 93
  game.playCount.value = phase === 'queued' ? 7 : 8
  game.isFavorite.value = phase === 'queued'
  game.comment.value = phase === 'queued' ? 'queued fields' : 'latest fields'
}

afterEach(async () => {
  for (const wrapper of mountedWrappers) wrapper.unmount()
  mountedWrappers.clear()
  for (const settle of deferredSettlers) settle()
  await drainPromises()
  deferredSettlers.length = 0
  setLanguage(originalLanguage)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('GenericResourceView game launch configuration page lifecycle', () => {
  it('runs the production immediate watcher for selected Game and page-scope changes', async () => {
    const fixture = createFixture()
    const firstProfiles = ownedProfiles('first-scope-tool')
    const selectedProfiles = ownedProfiles('selected-game-tool')
    const pageProfiles = ownedProfiles('new-page-scope-tool')
    queueReadResult(fixture, { ok: true, value: firstProfiles })
    queueReadResult(fixture, { ok: true, value: selectedProfiles })
    queueReadResult(fixture, { ok: true, value: pageProfiles })
    const host = mountHost(fixture)

    await drainPromises()
    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(1)
    expect(readStatus(host.runtime.gameLaunchToolsReadStatus.value)).toBe('ready')
    expect(host.runtime.gameLaunchToolsReadValue.value).toEqual(firstProfiles)

    host.runtime.controls.selectGame(fixture.secondGame)
    await drainPromises()
    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(2)
    expect(toRaw(host.runtime.gameLaunchConfigGame.value)).toBe(fixture.secondGame)
    expect(host.runtime.gameLaunchToolsReadValue.value).toEqual(selectedProfiles)

    host.runtime.controls.setPageConfig(fixture.pageConfigs.images)
    await drainPromises()
    expect(host.runtime.currentPageId.value).toBe('images')
    expect(toRaw(host.runtime.gameLaunchConfigGame.value)).toBe(fixture.secondGame)
    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(3)
    expect(host.runtime.gameLaunchToolsReadValue.value).toEqual(pageProfiles)
    unmountHost(host)
  })

  it('invalidates a late read on close, rereads on reopen, and preserves invalid/error/confirmed-empty states', async () => {
    const fixture = createFixture()
    const lateRead = createDeferred<ToolsReadResult>({ ok: true, value: ownedProfiles('late-close-tool') })
    queueReadResult(fixture, lateRead.promise)
    queueReadResult(fixture, { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' })
    queueReadResult(fixture, { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' })
    queueReadResult(fixture, { ok: true, value: null })
    const host = mountHost(fixture)

    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(1)
    expect(readStatus(host.runtime.gameLaunchToolsReadStatus.value)).toBe('loading')
    host.runtime.controls.setRightOpen(false)
    expect(readStatus(host.runtime.gameLaunchToolsReadStatus.value)).toBe('idle')
    lateRead.resolve({ ok: true, value: ownedProfiles('late-close-tool') })
    await drainPromises()
    expect(readStatus(host.runtime.gameLaunchToolsReadStatus.value)).toBe('idle')
    expect(host.runtime.gameLaunchToolsReadValue.value).toEqual({ version: 0, profiles: [] })

    host.runtime.controls.setRightOpen(true)
    await drainPromises()
    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(2)
    expect(readStatus(host.runtime.gameLaunchToolsReadStatus.value)).toBe('invalid')
    expect(host.runtime.gameLaunchToolsEditorValue.value).toEqual({ version: 0, profiles: [] })

    host.runtime.controls.setRightOpen(false)
    host.runtime.controls.setRightOpen(true)
    await drainPromises()
    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(3)
    expect(readStatus(host.runtime.gameLaunchToolsReadStatus.value)).toBe('error')
    expect(host.runtime.gameLaunchToolsEditorValue.value).toEqual({ version: 0, profiles: [] })

    host.runtime.controls.setRightOpen(false)
    host.runtime.controls.setRightOpen(true)
    await drainPromises()
    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(4)
    expect(readStatus(host.runtime.gameLaunchToolsReadStatus.value)).toBe('ready')
    expect(host.runtime.gameLaunchToolsReadValue.value).toBeNull()
    expect(host.runtime.gameLaunchToolsEditorValue.value).toBeNull()
    unmountHost(host)
  })

  it('clears the real context editor draft when outer visibility closes while retaining detail and recommendation owners', async () => {
    setLanguage('zh-CN')
    const fixture = createFixture()
    const host = mountHost(fixture, true)
    const { wrapper, runtime } = host
    await drainPromises()

    await wrapper.get('[data-testid="resource-library-launch-config-entry"]').trigger('click')
    await drainPromises()
    const editor = wrapper.findComponent(GameLaunchConfigEditor)
    expect(editor.exists()).toBe(true)
    await editor.get('[data-action="start-edit"]').trigger('click')
    await editor.get('[data-action="argument-add"]').trigger('click')
    await editor.get('[data-action="argument-input"]').setValue('unsaved lifecycle draft')
    expect(editor.find('[data-state="editing"]').exists()).toBe(true)

    runtime.controls.setRightOpen(false)
    await drainPromises()
    const closedState = {
      expanded: wrapper.get('[data-testid="resource-library-launch-config-entry"]').attributes('aria-expanded'),
      editing: wrapper.findComponent(GameLaunchConfigEditor).exists()
        && wrapper.findComponent(GameLaunchConfigEditor).find('[data-state="editing"]').exists(),
      detailOwner: wrapper.find('[data-testid="detail-panel-stub"]').exists(),
      extraOwner: wrapper.find('[data-testid="existing-extra-slot"]').text(),
      recommendationOwner: wrapper.find('.recommendation-section').exists(),
    }

    runtime.controls.setRightOpen(true)
    await drainPromises()
    const reopenedState = {
      expanded: wrapper.get('[data-testid="resource-library-launch-config-entry"]').attributes('aria-expanded'),
      editing: wrapper.findComponent(GameLaunchConfigEditor).exists()
        && wrapper.findComponent(GameLaunchConfigEditor).find('[data-state="editing"]').exists(),
      detailOwner: wrapper.find('[data-testid="detail-panel-stub"]').exists(),
      extraOwner: wrapper.find('[data-testid="existing-extra-slot"]').text(),
      recommendationOwner: wrapper.find('.recommendation-section').exists(),
    }

    expect({ closedState, reopenedState }).toEqual({
      closedState: {
        expanded: 'false',
        editing: false,
        detailOwner: true,
        extraOwner: 'Existing preview',
        recommendationOwner: true,
      },
      reopenedState: {
        expanded: 'false',
        editing: false,
        detailOwner: true,
        extraOwner: 'Existing preview',
        recommendationOwner: true,
      },
    })
    expect(fixture.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(fixture.initialGame.getLaunchConfigResult()).toEqual({ ok: true, value: null })
    unmountHost(host)
  })

  it('serializes scoped candidate and ordinary saves in either order without losing fields or duplicating writes', async () => {
    const runOrder = async (order: 'candidate-first' | 'ordinary-first') => {
      const fixture = createFixture({ folderWindow: true })
      const gate = createDeferred<SaveResponse>({ ok: true })
      fixture.api.sqliteSaveResource.mockImplementationOnce(async (resourceType, payload) => {
        const record = fixture.recordResourceCall(resourceType, payload)
        const response = await gate.promise
        if (response.ok) fixture.commitResourceRecord(record)
        return response
      })
      const host = mountHost(fixture)
      await drainPromises()
      const game = fixture.initialGame
      setGameFields(game, 'queued')

      let candidateSave: Promise<SaveOutcome>
      let ordinarySave: Promise<unknown>
      if (order === 'candidate-first') {
        candidateSave = host.runtime.saveGameLaunchConfig(game, literalConfig())
        ordinarySave = host.runtime.saveData()
      } else {
        ordinarySave = host.runtime.saveData()
        candidateSave = host.runtime.saveGameLaunchConfig(game, literalConfig())
      }
      await flushPromises()
      expect(fixture.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
      setGameFields(game, 'latest')
      gate.resolve({ ok: true })
      const [candidateOutcome] = await Promise.all([candidateSave, ordinarySave])
      await drainPromises()

      const writes = fixture.resourceWrites.map(({ record }) => ({
        hasLaunchConfig: Object.prototype.hasOwnProperty.call(record, 'launchConfig'),
        launchConfig: record.launchConfig ?? null,
        tags: record.tags,
        playTime: record.playTime,
        isFavorite: record.isFavorite,
      }))
      const finalRecord = fixture.resourceRecords.get(String(game.id.value))
      const summary = {
        order,
        candidateOutcome,
        writeCount: fixture.api.sqliteSaveResource.mock.calls.length,
        writes,
        finalRecord: finalRecord && {
          launchConfig: finalRecord.launchConfig ?? null,
          tags: finalRecord.tags,
          playTime: finalRecord.playTime,
          isFavorite: finalRecord.isFavorite,
        },
        modelConfig: game.getLaunchConfigResult(),
      }
      unmountHost(host)
      return summary
    }

    const candidateFirst = await runOrder('candidate-first')
    const ordinaryFirst = await runOrder('ordinary-first')
    const queuedFields = { tags: ['fixture-tag', 'queued-tag'], playTime: 64, isFavorite: true }
    const latestFields = { tags: ['fixture-tag', 'latest-tag'], playTime: 93, isFavorite: false }
    const config = literalConfig()

    expect(candidateFirst).toEqual({
      order: 'candidate-first',
      candidateOutcome: { ok: true },
      writeCount: 2,
      writes: [
        { hasLaunchConfig: true, launchConfig: config, ...queuedFields },
        { hasLaunchConfig: true, launchConfig: config, ...latestFields },
      ],
      finalRecord: { launchConfig: config, ...latestFields },
      modelConfig: { ok: true, value: config },
    })
    expect(ordinaryFirst).toEqual({
      order: 'ordinary-first',
      candidateOutcome: { ok: true },
      writeCount: 2,
      writes: [
        { hasLaunchConfig: false, launchConfig: null, ...queuedFields },
        { hasLaunchConfig: true, launchConfig: config, ...latestFields },
      ],
      finalRecord: { launchConfig: config, ...latestFields },
      modelConfig: { ok: true, value: config },
    })

    const runFailedOrder = async (order: 'candidate-first' | 'ordinary-first') => {
      const fixture = createFixture({ folderWindow: true })
      const firstGate = createDeferred<SaveResponse>({ ok: false })
      const retryGate = createDeferred<SaveResponse>({ ok: true })
      fixture.api.sqliteSaveResource.mockImplementation(async (resourceType, payload) => {
        const record = fixture.recordResourceCall(resourceType, payload)
        const callIndex = fixture.resourceWrites.length
        const response = await (callIndex === 1 ? firstGate.promise : retryGate.promise)
        if (response.ok) fixture.commitResourceRecord(record)
        return response
      })
      const host = mountHost(fixture)
      await drainPromises()
      const game = host.runtime.gameLaunchConfigGame.value
      expect(game).toBeInstanceOf(Game)
      if (!(game instanceof Game)) throw new Error('owned lifecycle fixture did not select a Game proxy')
      expect(toRaw(game)).toBe(fixture.initialGame)
      setGameFields(game, 'queued')
      const queuedOrdinaryPayload = cloneRecord(game.getSaveData())
      const queuedCandidatePayload = cloneRecord(game.getSaveDataWithLaunchConfig(literalConfig()))

      let candidateSave: Promise<SaveOutcome>
      let ordinarySave: Promise<unknown>
      if (order === 'candidate-first') {
        candidateSave = host.runtime.saveGameLaunchConfig(game, literalConfig())
        ordinarySave = host.runtime.saveData()
      } else {
        ordinarySave = host.runtime.saveData()
        candidateSave = host.runtime.saveGameLaunchConfig(game, literalConfig())
      }
      let ordinarySettled = false
      const ordinaryOutcome = ordinarySave.then(
        value => {
          ordinarySettled = true
          return { status: 'resolved' as const, value }
        },
        error => {
          ordinarySettled = true
          return {
            status: 'rejected' as const,
            message: error instanceof Error ? error.message : String(error),
          }
        },
      )
      await drainPromises()
      expect(fixture.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
      setGameFields(game, 'latest')
      const latestOrdinaryPayload = cloneRecord(game.getSaveData())
      const latestCandidatePayload = cloneRecord(game.getSaveDataWithLaunchConfig(literalConfig()))
      firstGate.resolve({ ok: false })
      await drainPromises()
      expect(fixture.api.sqliteSaveResource).toHaveBeenCalledTimes(2)
      expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: null })

      let candidateOutcome: SaveOutcome
      let ordinaryResult: { status: 'resolved'; value: unknown } | { status: 'rejected'; message: string }
      if (order === 'candidate-first') {
        candidateOutcome = await candidateSave
        expect(candidateOutcome).toEqual({ ok: false, code: 'SAVE_FAILED' })
        expect(ordinarySettled).toBe(false)
        retryGate.resolve({ ok: true })
        ordinaryResult = await ordinaryOutcome
        expect(ordinaryResult).toEqual({ status: 'resolved', value: undefined })
      } else {
        ordinaryResult = await ordinaryOutcome
        expect(ordinaryResult).toEqual({
          status: 'rejected',
          message: `保存 ${String(game.id.value)} 失败`,
        })
        retryGate.resolve({ ok: true })
        candidateOutcome = await candidateSave
        expect(candidateOutcome).toEqual({ ok: true })
      }
      await drainPromises()

      const writes = fixture.resourceWrites.map(({ resourceType, record }) => ({
        resourceType,
        record,
      }))
      const finalRecord = fixture.resourceRecords.get(String(game.id.value))
      expect(fixture.api.sqliteSaveResource.mock.calls).toEqual(
        fixture.resourceWrites.map(({ resourceType, record }) => [resourceType, record]),
      )
      expect(fixture.resourceWrites).toHaveLength(2)
      expect(finalRecord).toBeDefined()
      if (!finalRecord) throw new Error('owned fixture did not commit the successful queued write')
      expect(writes.map(({ resourceType }) => resourceType)).toEqual([
        queuedOrdinaryPayload.resourceType,
        queuedOrdinaryPayload.resourceType,
      ])
      expect(writes.map(({ record }) => record)).toEqual(order === 'candidate-first'
        ? [queuedCandidatePayload, latestOrdinaryPayload]
        : [queuedOrdinaryPayload, latestCandidatePayload])
      expect(host.runtime.scopedSaver.getSnapshot(String(game.id.value))).toBe(JSON.stringify(finalRecord))
      expect(finalRecord?.tags).toEqual(['fixture-tag', 'latest-tag'])
      expect(finalRecord?.playTime).toBe(93)
      expect(finalRecord?.isFavorite).toBe(false)
      expect(game.getLaunchConfigResult()).toEqual({
        ok: true,
        value: order === 'candidate-first' ? null : literalConfig(),
      })
      unmountHost(host)
      return { order, candidateOutcome, ordinaryResult, writes, finalRecord }
    }

    const candidateFirstFailure = await runFailedOrder('candidate-first')
    const ordinaryFirstFailure = await runFailedOrder('ordinary-first')
    const queued = {
      tags: ['fixture-tag', 'queued-tag'],
      playTime: 64,
      isFavorite: true,
      comment: 'queued fields',
    }
    const latest = {
      tags: ['fixture-tag', 'latest-tag'],
      playTime: 93,
      isFavorite: false,
      comment: 'latest fields',
    }
    const summarizeWrites = (result: Awaited<ReturnType<typeof runFailedOrder>>) => result.writes.map(({ resourceType, record }) => ({
      resourceType,
      hasLaunchConfig: Object.prototype.hasOwnProperty.call(record, 'launchConfig'),
      launchConfig: record.launchConfig ?? null,
      tags: record.tags,
      playTime: record.playTime,
      isFavorite: record.isFavorite,
      comment: record.comment,
    }))

    expect(candidateFirstFailure.order).toBe('candidate-first')
    expect(candidateFirstFailure.candidateOutcome).toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(candidateFirstFailure.ordinaryResult).toEqual({ status: 'resolved', value: undefined })
    expect(summarizeWrites(candidateFirstFailure)).toEqual([
      { resourceType: 'game', hasLaunchConfig: true, launchConfig: config, ...queued },
      { resourceType: 'game', hasLaunchConfig: false, launchConfig: null, ...latest },
    ])
    expect(candidateFirstFailure.finalRecord).toEqual(candidateFirstFailure.writes[1].record)
    expect(Object.prototype.hasOwnProperty.call(candidateFirstFailure.finalRecord, 'launchConfig')).toBe(false)

    expect(ordinaryFirstFailure.order).toBe('ordinary-first')
    expect(ordinaryFirstFailure.candidateOutcome).toEqual({ ok: true })
    expect(ordinaryFirstFailure.ordinaryResult).toEqual({
      status: 'rejected',
      message: '保存 lifecycle-primary 失败',
    })
    expect(summarizeWrites(ordinaryFirstFailure)).toEqual([
      { resourceType: 'game', hasLaunchConfig: false, launchConfig: null, ...queued },
      { resourceType: 'game', hasLaunchConfig: true, launchConfig: config, ...latest },
    ])
    expect(ordinaryFirstFailure.finalRecord).toEqual(ordinaryFirstFailure.writes[1].record)
    expect(ordinaryFirstFailure.finalRecord?.launchConfig).toEqual(config)
  })

  it('rejects an old candidate ACK after the same Game moves to a new page scope, then permits a current-scope retry', async () => {
    const fixture = createFixture()
    const gate = createDeferred<SaveResponse>({ ok: true })
    fixture.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      const records = fixture.recordPageCall(pageId, payload)
      const response = await gate.promise
      if (response.ok) fixture.commitPage(pageId, records)
      return response
    })
    const host = mountHost(fixture)
    await drainPromises()
    const game = host.runtime.gameLaunchConfigGame.value
    expect(game).toBeInstanceOf(Game)
    if (!(game instanceof Game)) throw new Error('owned lifecycle fixture did not select a Game proxy')
    expect(toRaw(game)).toBe(fixture.initialGame)
    const lateCandidate = host.runtime.saveGameLaunchConfig(game, literalConfig())
    await flushPromises()
    expect(fixture.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)

    host.runtime.controls.setPageConfig(fixture.pageConfigs.images)
    await drainPromises()
    expect(host.runtime.currentPageId.value).toBe('images')
    expect(host.runtime.gameLaunchConfigGame.value).toBe(game)
    expect(toRaw(game)).toBe(fixture.initialGame)
    gate.resolve({ ok: true })
    await expect(lateCandidate).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: null })

    await expect(host.runtime.saveGameLaunchConfig(game, literalConfig())).resolves.toEqual({ ok: true })
    expect(fixture.pageWrites).toHaveLength(2)
    expect(fixture.pageWrites[0].pageId).toBe('games')
    expect(fixture.pageWrites[1].pageId).toBe('images')
    expect(fixture.pageWrites[0].records[0].launchConfig).toEqual(literalConfig())
    expect(fixture.pageWrites[1].records[0].launchConfig).toEqual(literalConfig())
    expect(fixture.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(host.runtime.gameLaunchConfigGame.value).toBe(game)
    expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: literalConfig() })
    unmountHost(host)
  })

  it('stops the production watch on Vue host unmount and blocks an old candidate ACK from committing to its Game', async () => {
    const fixture = createFixture({ folderWindow: true })
    const readGate = createDeferred<ToolsReadResult>({ ok: true, value: ownedProfiles('late-unmount-tool') })
    const saveGate = createDeferred<SaveResponse>({ ok: true })
    queueReadResult(fixture, readGate.promise)
    fixture.api.sqliteSaveResource.mockImplementationOnce(async (resourceType, payload) => {
      const record = fixture.recordResourceCall(resourceType, payload)
      const response = await saveGate.promise
      if (response.ok) fixture.commitResourceRecord(record)
      return response
    })
    const host = mountHost(fixture)
    const game = fixture.initialGame
    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(1)
    const lateCandidate = host.runtime.saveGameLaunchConfig(game, literalConfig())
    await flushPromises()
    expect(fixture.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(readStatus(host.runtime.gameLaunchToolsReadStatus.value)).toBe('loading')

    unmountHost(host)
    host.runtime.controls.setRightOpen(false)
    host.runtime.controls.selectGame(fixture.secondGame)
    host.runtime.controls.setPageConfig(fixture.pageConfigs.images)
    host.runtime.controls.setRightOpen(true)
    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(1)

    saveGate.resolve({ ok: true })
    await expect(lateCandidate).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    readGate.resolve({ ok: true, value: ownedProfiles('late-unmount-tool') })
    await drainPromises()
    expect(fixture.loadGameLaunchToolsResult).toHaveBeenCalledTimes(1)
    expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
    expect(readStatus(host.runtime.gameLaunchToolsReadStatus.value)).toBe('loading')
    expect(host.runtime.gameLaunchToolsReadValue.value).toEqual({ version: 0, profiles: [] })
  })
})
