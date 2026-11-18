import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h, ref, shallowRef, toRaw } from 'vue'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

import ResourceLibraryContextContent from '../components/resource-library/ResourceLibraryContextContent.vue'
import GameLaunchConfigEditor from '../components/GameLaunchConfigEditor.vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { Game } from '../configs/resources/game.ts'
import type { GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import type { GameLaunchToolsV2 } from '../types/gameLaunchTools'
import type { RecommendationHit } from '../types/recommendation'
import { getCurrentLanguage, setLanguage } from '../locales'
import i18n from '../locales'
import { validateGameLaunchConfig } from '../utils/gameLaunchConfig.ts'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'
import { createPendingWriteExitOwner } from '../composables/createPendingWriteExitOwner'

type MemoryRecord = Record<string, unknown>
type SaveResponse = { ok: boolean }
type SaveOutcome = { ok: boolean; code?: string }
type ToolsReadResult =
  | { ok: true; value: unknown }
  | { ok: false; code: 'INVALID_GAME_LAUNCH_TOOLS' | 'GAME_LAUNCH_TOOLS_READ_FAILED' }
type ReadStatus = 'idle' | 'loading' | 'ready' | 'invalid' | 'error'
type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T | PromiseLike<T>): void
  reject(reason?: unknown): void
  settle(): void
}
type RuntimeControls = {
  setGame(game: Game): void
  selectGame(game: Game): void
  setVisible(visible: boolean): void
  changePage(pageId: string): void
  queueReadResult(result: ToolsReadResult): void
  queueReadPromise(promise: Promise<ToolsReadResult>): void
}
type ConsumerRuntime = {
  scopedSaver: ReturnType<typeof createScopedResourceSaver>
  saveGameLaunchConfig(game: Game, input: unknown): Promise<SaveOutcome>
  retryGameLaunchToolsRead(): void
  gameLaunchConfigGame: { value: unknown }
  workspaceRightOpen: { value: unknown }
  gameLaunchToolsReadStatus: { value: unknown }
  gameLaunchToolsReadValue: { value: unknown }
  gameLaunchToolsEditorValue: { value: unknown }
  controls: RuntimeControls
}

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
    name: 'Owned context game',
    resourcePath: 'C:\\grm-owned-fixtures\\games\\' + id + '.exe',
    storageBinding: null,
    parentFolderId: null,
    tags: ['context-fixture'],
    playTime: 12,
    playCount: 2,
    visitedSessions: [],
    rating: 0,
    comment: '',
    isFavorite: false,
    ...overrides,
  }
}

function createGame(id: string, overrides: Record<string, unknown> = {}): Game {
  return Game.fromJSON(gameInput(id, overrides))
}

function gameId(game: Game): string {
  const value = BaseResources.extractPrimitiveValue(game.id)
  return typeof value === 'string' ? value : ''
}

function literalUiConfig(): GameLaunchConfig {
  return {
    version: 1,
    mode: 'direct',
    extraArgs: ['', '  --profile "two words"  '],
    workingDirectory: { mode: 'custom', path: 'C:\\Owned Games\\Current Session' },
  }
}

const productionText = readFileSync('src/components/GenericResourceView.vue', 'utf8')
const scriptStart = productionText.indexOf('<script lang="ts">') + '<script lang="ts">'.length
const scriptEnd = productionText.indexOf('</script>')
if (scriptStart < '<script lang="ts">'.length || scriptEnd < scriptStart) {
  throw new Error('GenericResourceView script seam is missing')
}
const productionScript = productionText.slice(scriptStart, scriptEnd)
const productionSource = ts.createSourceFile(
  'GenericResourceView.context-seam.ts',
  productionScript,
  ts.ScriptTarget.Latest,
  true,
)
const productionSnippets = new Map<string, string>()
const productionVariableNames = new Set([
  'batchSaveScopeVersion',
  'captureBatchSaveScope',
  'isBatchSaveScopeCurrent',
  'enqueueResourceViewWrite',
  'pageWrites',
  'persistPageScope',
  'scopedSaver',
  'pendingGameLaunchConfigSaves',
  'saveGameLaunchConfig',
  'UNCONFIRMED_GAME_LAUNCH_TOOLS',
  'gameLaunchToolsEditorValue',
  'gameLaunchToolsReadStatus',
  'gameLaunchToolsReadValue',
  'isCurrentGameLaunchToolsRead',
  'readGameLaunchToolsFor',
  'retryGameLaunchToolsRead',
])

function collectProductionSnippets(node: ts.Node): void {
  if (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    productionVariableNames.has(node.name.text)
  ) {
    if (!node.initializer) throw new Error('GenericResourceView declaration has no initializer')
    productionSnippets.set(node.name.text, node.initializer.getText(productionSource))
  }
  ts.forEachChild(node, collectProductionSnippets)
}
collectProductionSnippets(productionSource)

function productionSnippet(name: string): string {
  const snippet = productionSnippets.get(name)
  if (!snippet) throw new Error('GenericResourceView production seam is missing: ' + name)
  return snippet
}

if (productionSnippets.size !== 16) throw new Error('GenericResourceView context seam is incomplete')

function isRuntimeControls(value: unknown): value is RuntimeControls {
  if (!isRecord(value)) return false
  return typeof value.setGame === 'function'
    && typeof value.selectGame === 'function'
    && typeof value.setVisible === 'function'
    && typeof value.changePage === 'function'
    && typeof value.queueReadResult === 'function'
    && typeof value.queueReadPromise === 'function'
}

function isConsumerRuntime(value: unknown): value is ConsumerRuntime {
  if (!isRecord(value)) return false
  return typeof value.saveGameLaunchConfig === 'function'
    && typeof value.retryGameLaunchToolsRead === 'function'
    && isRecord(value.gameLaunchConfigGame)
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

function createFixture(initialGame = createGame('context-launch-game')) {
  const items = ref([initialGame])
  const pageConfig = ref({ id: 'games' })
  const batchSaveScopeKey = ref('page:games')
  const pageWrites: Array<{ pageId: string; records: MemoryRecord[] }> = []
  const pageRecords = new Map<string, MemoryRecord[]>()
  const resourceRecords = new Map<string, MemoryRecord>()
  const queuedReadPromises: Array<Promise<ToolsReadResult>> = []
  const queuedReadResults: ToolsReadResult[] = []
  const recordPageCall = (pageId: string, payload: unknown[]): MemoryRecord[] => {
    const records = clonePage(payload)
    pageWrites.push({ pageId, records })
    return records
  }
  const commitPage = (pageId: string, payload: unknown[]): void => {
    pageRecords.set(pageId, clonePage(payload))
  }
  const api = {
    sqliteSavePageResources: vi.fn(async (pageId: string, payload: unknown[]): Promise<SaveResponse> => {
      recordPageCall(pageId, payload)
      commitPage(pageId, payload)
      return { ok: true }
    }),
    sqliteSaveResource: vi.fn(async (_type: string, payload: unknown): Promise<SaveResponse> => {
      const record = cloneRecord(payload)
      if (typeof record.id === 'string') resourceRecords.set(record.id, record)
      return { ok: true }
    }),
    sqliteDeleteResource: vi.fn(async (_type: string, id: string): Promise<SaveResponse> => {
      resourceRecords.delete(id)
      return { ok: true }
    }),
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE' })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: false, code: 'FOLDER_NOT_FOUND' })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    selectFolder: vi.fn(async () => ({ success: true, path: 'C:\\grm-owned-fixtures\\games\\project' })),
    selectFileWithExtensions: vi.fn(async () => 'C:\\grm-owned-fixtures\\games\\data.xp3'),
  }
  const loadGameLaunchToolsResult = vi.fn(async (): Promise<ToolsReadResult> => {
    const pending = queuedReadPromises.shift()
    if (pending) return pending
    return queuedReadResults.shift() ?? { ok: true, value: null }
  })
  const code = [
    'let batchSaveScopeVersion=0',
    'let batchSaveDisposed=false',
    'let resourceViewSaveTail=null',
    'let gameLaunchToolsReadAttempt=0',
    'const batchSaveScopeKey=scopeKey',
    'const captureBatchSaveScope=' + productionSnippet('captureBatchSaveScope'),
    'const isBatchSaveScopeCurrent=' + productionSnippet('isBatchSaveScopeCurrent'),
    'const enqueueResourceViewWrite=' + productionSnippet('enqueueResourceViewWrite'),
    'const scopedSaver=' + productionSnippet('scopedSaver'),
    'const persistPageScope=' + productionSnippet('persistPageScope'),
    'const pageWrites=' + productionSnippet('pageWrites'),
    'const pendingGameLaunchConfigSaves=' + productionSnippet('pendingGameLaunchConfigSaves'),
    'const saveGameLaunchConfig=' + productionSnippet('saveGameLaunchConfig'),
    'const UNCONFIRMED_GAME_LAUNCH_TOOLS=' + productionSnippet('UNCONFIRMED_GAME_LAUNCH_TOOLS'),
    'const gameLaunchToolsReadStatus=' + productionSnippet('gameLaunchToolsReadStatus'),
    'const gameLaunchToolsReadValue=' + productionSnippet('gameLaunchToolsReadValue'),
    'const gameLaunchToolsEditorValue=' + productionSnippet('gameLaunchToolsEditorValue'),
    'const isCurrentGameLaunchToolsRead=' + productionSnippet('isCurrentGameLaunchToolsRead'),
    'const readGameLaunchToolsFor=' + productionSnippet('readGameLaunchToolsFor'),
    'const retryGameLaunchToolsRead=' + productionSnippet('retryGameLaunchToolsRead'),
    'const controls={setGame(game){gameLaunchConfigGame.value=game;items.value=[game];batchSaveScopeVersion+=1},selectGame(game){gameLaunchConfigGame.value=game},setVisible(visible){workspaceRightOpen.value=visible},changePage(pageId){batchSaveScopeVersion+=1;batchSaveScopeKey.value="page:"+pageId;pageConfig.value={id:pageId}},queueReadResult(result){queuedReadResults.push(result)},queueReadPromise(promise){queuedReadPromises.push(promise)}}',
    '({scopedSaver,saveGameLaunchConfig,retryGameLaunchToolsRead,gameLaunchConfigGame,workspaceRightOpen,gameLaunchToolsReadStatus,gameLaunchToolsReadValue,gameLaunchToolsEditorValue,controls})',
  ].join(';')
  const compiled = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const runtimeValue: unknown = runInNewContext(compiled, {
    createScopedResourceSaver,
    createPendingWriteExitOwner,
    BaseResources,
    Game,
    validateGameLaunchConfig,
    ref,
    shallowRef,
    computed,
    items,
    pageConfig,
    scopeKey: batchSaveScopeKey,
    gameLaunchConfigGame: ref(initialGame),
    workspaceRightOpen: ref(true),
    saveManager: { loadGameLaunchToolsResult },
    isFolderWindow: ref(false),
    resourceType: ref('game'),
    isElectronEnvironment: ref(true),
    window: { electronAPI: api },
    queuedReadPromises,
    queuedReadResults,
  })
  if (!isConsumerRuntime(runtimeValue)) throw new Error('GenericResourceView consumer fixture could not load production closures')
  const initialRecords = items.value.map(item => cloneRecord(item.getSaveData()))
  pageRecords.set('games', clonePage(initialRecords))
  for (const record of initialRecords) {
    if (typeof record.id === 'string') resourceRecords.set(record.id, cloneRecord(record))
  }
  runtimeValue.scopedSaver.initSnapshots(items.value)
  return {
    initialGame,
    items,
    pageWrites,
    pageRecords,
    resourceRecords,
    recordPageCall,
    commitPage,
    api,
    loadGameLaunchToolsResult,
    runtime: runtimeValue,
  }
}

const similarHit: RecommendationHit = {
  kind: 'resource',
  entityKey: 'resource::games::similar-owned',
  pageId: 'games',
  name: 'Related owned game',
  tags: ['fixture'],
  score: 0.9,
  reasons: [{ code: 'tag-overlap', detail: 'fixture match' }],
  availability: 'available',
  resourceType: 'Game',
  resourceId: 'similar-owned',
  matchedTagCanonicals: ['fixture'],
}

const DetailPanelStub = {
  props: ['visible', 'embedded', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'],
  template: '<div data-testid="detail-panel-stub"><slot name="extra" /></div>',
}
const AvailabilityHintStub = { template: '<div data-testid="availability-hint-stub" />' }
const AppIconStub = { props: ['name', 'decorative', 'size'], template: '<span data-testid="app-icon-stub" />' }

function mountContext(fixture: ReturnType<typeof createFixture>): VueWrapper {
  const Harness = defineComponent({
    name: 'GameLaunchConfigContextHarness',
    setup() {
      return () => {
        const selected = fixture.runtime.gameLaunchConfigGame.value
        const game = selected instanceof Game ? selected : null
        const id = game ? gameId(game) : ''
        const status = readStatus(fixture.runtime.gameLaunchToolsReadStatus.value)
        const tools = fixture.runtime.gameLaunchToolsEditorValue.value
        return h(ResourceLibraryContextContent, {
          selectedItem: game,
          detailPanelType: 'game',
          isRunning: false,
          visible: fixture.runtime.workspaceRightOpen.value === true,
          reference: game ? { resourceType: 'game', resourceId: id, pageId: 'games' } : null,
          parentFolderId: null,
          onUpdateResource: async () => {},
          onToggleFavorite: () => {},
          game,
          launchTools: tools,
          launchToolsReadStatus: status,
          onRetryLaunchTools: fixture.runtime.retryGameLaunchToolsRead,
          onSaveGameLaunchConfig: fixture.runtime.saveGameLaunchConfig,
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
  return wrapper
}

function installOwnedElectronApi(api: ReturnType<typeof createFixture>['api']): void {
  vi.stubGlobal('electronAPI', api)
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

describe('real resource-library context and GameLaunchConfigEditor integration', () => {
  it('saves through the real GRV callback, keeps the detail and recommendation, and reloads the committed Game on reopen', async () => {
    setLanguage('zh-CN')
    const f = createFixture()
    installOwnedElectronApi(f.api)
    const wrapper = mountContext(f)

    await wrapper.get('[data-testid="resource-library-launch-config-entry"]').trigger('click')
    await flushPromises()
    const editor = wrapper.findComponent(GameLaunchConfigEditor)
    expect(editor.exists()).toBe(true)
    expect(editor.find('[data-state="unconfigured"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="resource-library-launch-tools-read-status"]').text())
      .toContain('尚未配置共享启动工具')

    await editor.get('[data-action="start-edit"]').trigger('click')
    await editor.get('[data-action="argument-add"]').trigger('click')
    await editor.get('[data-action="argument-add"]').trigger('click')
    await editor.get('[data-action="argument-input"][data-index="1"]').setValue('  --profile "two words"  ')
    await editor.get('[data-action="working-directory-mode"]').setValue('custom')
    await editor.get('[data-action="working-directory-path"]').setValue('C:\\Owned Games\\Current Session')
    await editor.get('[data-state="editing"]').trigger('submit')
    await flushPromises()

    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(f.initialGame.getLaunchConfigResult()).toEqual({ ok: true, value: literalUiConfig() })
    const stored = f.pageRecords.get('games')?.find(record => record.id === gameId(f.initialGame))
    expect(stored?.launchConfig).toEqual(literalUiConfig())
    expect(wrapper.get('[data-testid="resource-library-launch-config-entry"]').attributes('aria-expanded'))
      .toBe('false')
    expect(wrapper.find('[data-testid="detail-panel-stub"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="existing-extra-slot"]').text()).toBe('Existing preview')
    expect(wrapper.find('.recommendation-section').exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('[data-testid="resource-library-launch-config-entry"]').element)

    await wrapper.get('[data-testid="resource-library-launch-config-entry"]').trigger('click')
    await flushPromises()
    expect(f.loadGameLaunchToolsResult).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-state="configured"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="existing-extra-slot"]').exists()).toBe(true)
    expect(wrapper.find('.recommendation-section').exists()).toBe(true)
  })

  it('saves a selected KRKR engine entry through the real Game and page-persistence path', async () => {
    const registry: GameLaunchToolsV2 = {
      version: 2,
      profiles: [{
        id: 'owned-krkr-adapter',
        label: 'Owned KRKR',
        kind: 'krkr',
        executablePath: 'C:\\grm-owned-fixtures\\tools\\tvpwin64.exe',
        adapterId: 'krkrz-1.4.0r2',
      }],
    }
    const f = createFixture()
    f.runtime.controls.queueReadResult({ ok: true, value: registry })
    installOwnedElectronApi(f.api)
    const wrapper = mountContext(f)

    await wrapper.get('[data-testid="resource-library-launch-config-entry"]').trigger('click')
    await flushPromises()
    const editor = wrapper.findComponent(GameLaunchConfigEditor)
    await editor.get('[data-action="start-edit"]').trigger('click')
    await editor.get('[data-action="launch-mode"]').setValue('tool')
    await editor.get('[data-action="tool-id"]').setValue('owned-krkr-adapter')
    await editor.get('[data-action="entry-directory"]').trigger('click')
    await flushPromises()
    await editor.get('[data-state="editing"]').trigger('submit')
    await flushPromises()

    const expected: GameLaunchConfig = {
      version: 2,
      mode: 'tool',
      toolId: 'owned-krkr-adapter',
      entry: { kind: 'directory', relativePath: 'project' },
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    }
    expect(f.api.selectFolder).toHaveBeenCalledTimes(1)
    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(f.initialGame.getLaunchConfigResult()).toEqual({ ok: true, value: expected })
    expect(f.pageRecords.get('games')?.find(record => record.id === gameId(f.initialGame))?.launchConfig)
      .toEqual(expected)
  })

  it('keeps read failure and invalid registry distinct from a confirmed legacy-empty result, then retries the real reader', async () => {
    setLanguage('zh-CN')
    const f = createFixture()
    installOwnedElectronApi(f.api)
    f.runtime.controls.queueReadResult({ ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' })
    f.runtime.controls.queueReadResult({ ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' })
    f.runtime.controls.queueReadResult({
      ok: true,
      value: {
        version: 1,
        profiles: [{
          id: 'owned-launcher',
          label: 'Owned launcher',
          kind: 'custom',
          executablePath: 'C:\\grm-owned-fixtures\\tools\\launcher.exe',
        }],
      },
    })
    const wrapper = mountContext(f)

    await wrapper.get('[data-testid="resource-library-launch-config-entry"]').trigger('click')
    await flushPromises()
    expect(readStatus(f.runtime.gameLaunchToolsReadStatus.value)).toBe('error')
    expect(wrapper.get('[data-testid="resource-library-launch-tools-read-status"]').text())
      .toContain('不会按空列表处理')
    expect(wrapper.find('[data-state="invalid-tools"]').exists()).toBe(true)

    await wrapper.get('[data-testid="resource-library-launch-tools-retry"]').trigger('click')
    await flushPromises()
    expect(readStatus(f.runtime.gameLaunchToolsReadStatus.value)).toBe('invalid')
    expect(wrapper.get('[data-testid="resource-library-launch-tools-read-status"]').text())
      .toContain('配置无效')
    expect(wrapper.find('[data-state="invalid-tools"]').exists()).toBe(true)

    await wrapper.get('[data-testid="resource-library-launch-tools-retry"]').trigger('click')
    await flushPromises()
    expect(readStatus(f.runtime.gameLaunchToolsReadStatus.value)).toBe('ready')
    expect(f.runtime.gameLaunchToolsReadValue.value).toEqual({
      version: 1,
      profiles: [{
        id: 'owned-launcher',
        label: 'Owned launcher',
        kind: 'custom',
        executablePath: 'C:\\grm-owned-fixtures\\tools\\launcher.exe',
      }],
    })
    expect(wrapper.find('[data-state="invalid-tools"]').exists()).toBe(false)

    const editor = wrapper.findComponent(GameLaunchConfigEditor)
    await editor.get('[data-action="start-edit"]').trigger('click')
    await editor.get('[data-action="launch-mode"]').setValue('tool')
    expect(editor.get('[data-action="tool-id"]').find('option[value="owned-launcher"]').exists()).toBe(true)
    expect(f.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('keeps a missing configured tool id visible without falling back to another profile', async () => {
    const game = createGame('context-missing-tool', {
      launchConfig: {
        version: 1,
        mode: 'tool',
        toolId: 'removed-owned-tool',
        extraArgs: ['--keep-this'],
        workingDirectory: { mode: 'resource' },
      },
    })
    const f = createFixture(game)
    f.runtime.controls.queueReadResult({
      ok: true,
      value: {
        version: 1,
        profiles: [{
          id: 'different-owned-tool',
          label: 'Available launcher',
          kind: 'custom',
          executablePath: 'C:\\grm-owned-fixtures\\tools\\available.exe',
        }],
      },
    })
    installOwnedElectronApi(f.api)
    const wrapper = mountContext(f)

    await wrapper.get('[data-testid="resource-library-launch-config-entry"]').trigger('click')
    await flushPromises()
    const editor = wrapper.findComponent(GameLaunchConfigEditor)
    expect(editor.find('[data-state="configured"]').exists()).toBe(true)
    await editor.get('[data-action="start-edit"]').trigger('click')

    const missingOption = editor.find('option[data-state="missing-tool"]')
    expect(missingOption.exists()).toBe(true)
    expect(missingOption.attributes('value')).toBe('removed-owned-tool')
    expect(editor.get('[data-action="tool-id"]').element).toMatchObject({ value: 'removed-owned-tool' })
    expect(editor.find('option[value="different-owned-tool"]').exists()).toBe(true)
    expect(f.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('discards an unsaved editor draft without IPC and keeps the detail and recommendation open', async () => {
    const f = createFixture()
    installOwnedElectronApi(f.api)
    const wrapper = mountContext(f)

    await wrapper.get('[data-testid="resource-library-launch-config-entry"]').trigger('click')
    await flushPromises()
    const editor = wrapper.findComponent(GameLaunchConfigEditor)
    await editor.get('[data-action="start-edit"]').trigger('click')
    await editor.get('[data-action="argument-add"]').trigger('click')
    await editor.get('[data-action="argument-input"]').setValue('draft-only argument')
    await editor.get('[data-action="cancel"]').trigger('click')
    await flushPromises()

    expect(f.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(f.initialGame.getLaunchConfigResult()).toEqual({ ok: true, value: null })
    expect(wrapper.get('[data-testid="resource-library-launch-config-entry"]').attributes('aria-expanded'))
      .toBe('false')
    expect(wrapper.find('[data-testid="detail-panel-stub"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="existing-extra-slot"]').exists()).toBe(true)
    expect(wrapper.find('.recommendation-section').exists()).toBe(true)
  })

  it('lets an in-flight save finish on its original Game when selection moves to another listed Game', async () => {
    const firstGame = createGame('context-selection-a')
    const secondGame = createGame('context-selection-b')
    const f = createFixture(firstGame)
    f.items.value = [firstGame, secondGame]
    f.runtime.scopedSaver.initSnapshots(f.items.value)
    const gate = createDeferred<SaveResponse>({ ok: true })
    f.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      f.recordPageCall(pageId, payload)
      const response = await gate.promise
      if (response.ok) f.commitPage(pageId, payload)
      return response
    })
    installOwnedElectronApi(f.api)
    const wrapper = mountContext(f)

    await wrapper.get('[data-testid="resource-library-launch-config-entry"]').trigger('click')
    await flushPromises()
    const editor = wrapper.findComponent(GameLaunchConfigEditor)
    await editor.get('[data-action="start-edit"]').trigger('click')
    await editor.get('[data-action="argument-add"]').trigger('click')
    await editor.get('[data-action="argument-input"]').setValue('saved on original Game')
    const submission = editor.get('[data-state="editing"]').trigger('submit')
    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)

    f.runtime.controls.selectGame(secondGame)
    await flushPromises()
    expect(wrapper.get('[data-testid="resource-library-launch-config-entry"]').attributes('aria-expanded'))
      .toBe('false')
    gate.resolve({ ok: true })
    await submission
    await flushPromises()

    expect(firstGame.getLaunchConfigResult()).toEqual({
      ok: true,
      value: {
        version: 1,
        mode: 'direct',
        extraArgs: ['saved on original Game'],
        workingDirectory: { mode: 'resource' },
      },
    })
    expect(secondGame.getLaunchConfigResult()).toEqual({ ok: true, value: null })
    expect(wrapper.find('[data-testid="detail-panel-stub"]').exists()).toBe(true)
    expect(wrapper.find('.recommendation-section').exists()).toBe(true)
  })

  it('ignores a late read from the previous same-id Game instance while a fresh owner read is pending', async () => {
    const firstGame = createGame('context-same-id')
    const f = createFixture(firstGame)
    installOwnedElectronApi(f.api)
    const firstRead = createDeferred<ToolsReadResult>({ ok: true, value: null })
    const secondRead = createDeferred<ToolsReadResult>({ ok: true, value: null })
    const profiles = {
      version: 1,
      profiles: [{
        id: 'fresh-owner-launcher',
        label: 'Fresh owner launcher',
        kind: 'ons',
        executablePath: 'C:\\grm-owned-fixtures\\tools\\ons.exe',
      }],
    }
    f.runtime.controls.queueReadPromise(firstRead.promise)
    f.runtime.controls.queueReadPromise(secondRead.promise)
    const wrapper = mountContext(f)

    await wrapper.get('[data-testid="resource-library-launch-config-entry"]').trigger('click')
    expect(readStatus(f.runtime.gameLaunchToolsReadStatus.value)).toBe('loading')
    const replacement = createGame('context-same-id', { comment: 'new object with same ID' })
    f.runtime.controls.setGame(replacement)
    await flushPromises()
    f.runtime.retryGameLaunchToolsRead()
    expect(f.loadGameLaunchToolsResult).toHaveBeenCalledTimes(2)

    firstRead.resolve({ ok: true, value: null })
    await flushPromises()
    expect(readStatus(f.runtime.gameLaunchToolsReadStatus.value)).toBe('loading')
    expect(f.runtime.gameLaunchToolsReadValue.value).toEqual({ version: 0, profiles: [] })

    secondRead.resolve({ ok: true, value: profiles })
    await flushPromises()
    expect(readStatus(f.runtime.gameLaunchToolsReadStatus.value)).toBe('ready')
    expect(f.runtime.gameLaunchToolsReadValue.value).toEqual(profiles)
    const selectedGame = toRaw(f.runtime.gameLaunchConfigGame.value)
    expect(selectedGame).toBe(replacement)
    expect(selectedGame).not.toBe(firstGame)
    expect(wrapper.find('[data-testid="resource-library-launch-config-entry"]').exists()).toBe(true)
  })
})
