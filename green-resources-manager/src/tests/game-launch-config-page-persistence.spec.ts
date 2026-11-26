import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, ref, shallowRef, toRaw } from 'vue'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { Game } from '../configs/resources/game.ts'
import type { GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import { validateGameLaunchConfig } from '../utils/gameLaunchConfig.ts'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'
import { createPendingWriteExitOwner } from '../composables/createPendingWriteExitOwner'
import { useMyhubResourceWriteScope } from '../components/myhub-resource-view/useMyhubResourceWriteScope'

type MemoryRecord = Record<string, unknown>
type SaveResponse = { ok: boolean }
type SaveOutcome = { ok: boolean; code?: string }
type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T | PromiseLike<T>): void
  reject(reason?: unknown): void
  settle(): void
}
type RuntimeControls = {
  changeScope(key: string, pageId: string): void
  replaceItems(next: Game[]): void
  dispose(): void
}
type ProductionRuntime = {
  scopedSaver: ReturnType<typeof createScopedResourceSaver>
  saveData(): Promise<unknown>
  saveGameLaunchConfig(game: Game, input: unknown): Promise<SaveOutcome>
  onDelete(id: string): Promise<void | false>
  controls: RuntimeControls
}

const deferredSettlers: Array<() => void> = []
const mountedScopeOwners = new Set<VueWrapper>()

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
    name: 'Owned game ' + id,
    resourcePath: 'C:\\grm-owned-fixtures\\games\\' + id + '.exe',
    storageBinding: null,
    parentFolderId: 'owned-parent',
    tags: ['owned-tag'],
    playTime: 37,
    playCount: 6,
    visitedSessions: ['2026-05-06T07:08:09.000Z'],
    rating: 4,
    comment: 'before configuration',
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
    extraArgs: ['', '--profile', '"two words"', '  spaced  ', 'C:\\Owned Tools\\launcher.exe'],
    workingDirectory: { mode: 'custom', path: 'C:\\Owned Games\\Working Folder' },
  }
}

const productionScript = readFileSync('src/components/MyhubResourceViewSetup.ts', 'utf8')
const productionSource = ts.createSourceFile(
  'GenericResourceView.persistence-seam.ts',
  productionScript,
  ts.ScriptTarget.Latest,
  true,
)
const productionSnippets = new Map<string, string>()
const productionVariableNames = new Set([
  'enqueueResourceViewWrite',
  'pageWrites',
  'persistPageScope',
  'scopedSaver',
  'saveData',
  'pendingGameLaunchConfigSaves',
  'saveGameLaunchConfig',
  'menuRemoveTargets',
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
  if (ts.isPropertyAssignment(node) && node.name.getText(productionSource) === 'onDelete') {
    productionSnippets.set('onDelete', node.initializer.getText(productionSource))
  }
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'sameResourceObjectReference') {
    productionSnippets.set('sameResourceObjectReference', node.getText(productionSource))
  }
  ts.forEachChild(node, collectProductionSnippets)
}
collectProductionSnippets(productionSource)

function productionSnippet(name: string): string {
  const snippet = productionSnippets.get(name)
  if (!snippet) throw new Error('GenericResourceView production seam is missing: ' + name)
  return snippet
}

if (productionSnippets.size !== 10) throw new Error('MyhubResourceView persistence seam is incomplete')

function isRuntimeControls(value: unknown): value is RuntimeControls {
  if (!isRecord(value)) return false
  return typeof value.changeScope === 'function'
    && typeof value.replaceItems === 'function'
    && typeof value.dispose === 'function'
}

function isProductionRuntime(value: unknown): value is ProductionRuntime {
  if (!isRecord(value)) return false
  return typeof value.saveData === 'function'
    && typeof value.saveGameLaunchConfig === 'function'
    && typeof value.onDelete === 'function'
    && isRuntimeControls(value.controls)
    && typeof value.scopedSaver === 'object'
    && value.scopedSaver !== null
}

function createFixture(folderWindow = false) {
  const game = createGame('page-config-game')
  const secondGame = createGame('page-config-second-game', { comment: 'second record' })
  const items = shallowRef([game, secondGame])
  const pageConfig = ref({ id: 'games' })
  const scopeOwner = mount(defineComponent({
    setup() {
      return {
        writeScope: useMyhubResourceWriteScope({
          items,
          isFolderWindow: computed(() => folderWindow),
          currentPageId: computed(() => pageConfig.value.id),
          pageConfigId: () => pageConfig.value.id,
          resourceTypeProp: () => 'Game',
          folderWindowScope: () => folderWindow
            ? { folderId: 'page-config-folder-fixture', pageId: pageConfig.value.id }
            : null,
          onScopeChanged: () => {},
        }),
      }
    },
    template: '<div />',
  }))
  mountedScopeOwners.add(scopeOwner)
  const disposeScope = () => {
    if (mountedScopeOwners.delete(scopeOwner)) scopeOwner.unmount()
  }
  const pageWrites: Array<{ pageId: string; records: MemoryRecord[] }> = []
  const pageRecords = new Map<string, MemoryRecord[]>()
  const resourceRecords = new Map<string, MemoryRecord>()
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
  }
  const code = [
    'let resourceViewSaveTail=null',
    'const batchSaveScopeKey=writeScope.batchSaveScopeKey',
    'const captureBatchSaveScope=writeScope.captureBatchSaveScope',
    'const isBatchSaveScopeCurrent=writeScope.isBatchSaveScopeCurrent',
    'const enqueueResourceViewWrite=' + productionSnippet('enqueueResourceViewWrite'),
    'const scopedSaver=' + productionSnippet('scopedSaver'),
    'const persistPageScope=' + productionSnippet('persistPageScope'),
    'const pageWrites=' + productionSnippet('pageWrites'),
    'const saveData=' + productionSnippet('saveData'),
    'const pendingGameLaunchConfigSaves=' + productionSnippet('pendingGameLaunchConfigSaves'),
    'const saveGameLaunchConfig=' + productionSnippet('saveGameLaunchConfig'),
    'const menuRemoveTargets=' + productionSnippet('menuRemoveTargets'),
    productionSnippet('sameResourceObjectReference'),
    'const onDelete=' + productionSnippet('onDelete'),
    'const controls={changeScope(_key,pageId){pageConfig.value={id:pageId}},replaceItems(next){items.value=next},dispose(){disposeScope()}}',
    '({scopedSaver,saveData,saveGameLaunchConfig,onDelete,controls})',
  ].join(';')
  const compiled = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const runtimeValue: unknown = runInNewContext(compiled, {
    createScopedResourceSaver,
    createPendingWriteExitOwner,
    toRaw,
    BaseResources,
    Game,
    validateGameLaunchConfig,
    items,
    pageConfig,
    disposeScope,
    writeScope: scopeOwner.vm.writeScope,
    isFolderWindow: { value: folderWindow },
    resourceType: { value: 'game' },
    isElectronEnvironment: { value: true },
    window: { electronAPI: api },
  })
  if (!isProductionRuntime(runtimeValue)) throw new Error('GenericResourceView fixture could not load production closures')
  const initialRecords = items.value.map(item => cloneRecord(item.getSaveData()))
  pageRecords.set('games', clonePage(initialRecords))
  for (const record of initialRecords) {
    if (typeof record.id === 'string') resourceRecords.set(record.id, cloneRecord(record))
  }
  runtimeValue.scopedSaver.initSnapshots(items.value)
  return {
    game,
    secondGame,
    items,
    pageConfig,
    pageWrites,
    pageRecords,
    resourceRecords,
    recordPageCall,
    commitPage,
    api,
    runtime: runtimeValue,
  }
}

function savedGame(records: MemoryRecord[] | undefined, id: string): MemoryRecord | undefined {
  return records?.find(record => record.id === id)
}

afterEach(async () => {
  for (const owner of mountedScopeOwners) owner.unmount()
  mountedScopeOwners.clear()
  for (const settle of deferredSettlers) settle()
  await drainPromises()
  deferredSettlers.length = 0
  vi.restoreAllMocks()
})

describe('GenericResourceView game launch configuration persistence', () => {
  it('waits for the normal page ACK, then lets the next complete save capture the committed config and later fields', async () => {
    const f = createFixture()
    const gate = createDeferred<SaveResponse>({ ok: true })
    f.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      f.recordPageCall(pageId, payload)
      const response = await gate.promise
      if (response.ok) f.commitPage(pageId, payload)
      return response
    })

    const save = f.runtime.saveGameLaunchConfig(f.game, literalConfig())
    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(f.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })

    f.game.comment.value = 'edited while configuration ACK is pending'
    f.game.playTime.value = 41
    f.game.tags.value = ['owned-tag', 'changed-while-pending']
    f.game.isFavorite.value = true
    const followingSave = f.runtime.saveData()
    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)

    gate.resolve({ ok: true })
    await expect(save).resolves.toEqual({ ok: true })
    await followingSave

    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(2)
    expect(f.pageWrites.map(call => call.pageId)).toEqual(['games', 'games'])
    const firstGame = savedGame(f.pageWrites[0]?.records, 'page-config-game')
    const secondGame = savedGame(f.pageWrites[1]?.records, 'page-config-game')
    expect(firstGame?.launchConfig).toEqual(literalConfig())
    expect(firstGame?.comment).toBe('before configuration')
    expect(secondGame?.launchConfig).toEqual(literalConfig())
    expect(secondGame?.comment).toBe('edited while configuration ACK is pending')
    expect(secondGame?.playTime).toBe(41)
    expect(secondGame?.tags).toEqual(['owned-tag', 'changed-while-pending'])
    expect(secondGame?.isFavorite).toBe(true)
    expect(secondGame?.resourcePath).toBe(gameInput('page-config-game').resourcePath)
    expect(secondGame?.storageBinding).toBeNull()
    expect(firstGame?.tags).toEqual(['owned-tag'])
    const hydrated = Game.fromJSON(secondGame ?? {})
    expect(hydrated.getLaunchConfigResult()).toEqual({ ok: true, value: literalConfig() })
  })

  it('does not commit a candidate after a false or rejected page write and accepts a fresh retry', async () => {
    const f = createFixture()
    f.api.sqliteSavePageResources.mockResolvedValueOnce({ ok: false })
    await expect(f.runtime.saveGameLaunchConfig(f.game, literalConfig()))
      .resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })

    f.api.sqliteSavePageResources.mockRejectedValueOnce(new Error('owned fixture rejection'))
    await expect(f.runtime.saveGameLaunchConfig(f.game, literalConfig()))
      .resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })

    await expect(f.runtime.saveGameLaunchConfig(f.game, literalConfig())).resolves.toEqual({ ok: true })
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: literalConfig() })
    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(3)
  })

  it('runs a queued configuration after an ordinary page save and preserves the ordinary edits', async () => {
    const f = createFixture()
    const gate = createDeferred<SaveResponse>({ ok: true })
    f.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      f.recordPageCall(pageId, payload)
      const response = await gate.promise
      if (response.ok) f.commitPage(pageId, payload)
      return response
    })

    f.game.comment.value = 'ordinary write first'
    f.game.playTime.value = 45
    f.game.tags.value = ['owned-tag', 'ordinary-tag']
    f.game.isFavorite.value = true
    const ordinarySave = f.runtime.saveData()
    const configSave = f.runtime.saveGameLaunchConfig(f.game, literalConfig())
    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)

    gate.resolve({ ok: true })
    await ordinarySave
    await expect(configSave).resolves.toEqual({ ok: true })

    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(2)
    const firstGame = savedGame(f.pageWrites[0]?.records, 'page-config-game')
    const secondGame = savedGame(f.pageWrites[1]?.records, 'page-config-game')
    expect(firstGame?.launchConfig).toBeUndefined()
    expect(secondGame?.launchConfig).toEqual(literalConfig())
    expect(secondGame?.comment).toBe('ordinary write first')
    expect(secondGame?.playTime).toBe(45)
    expect(secondGame?.tags).toEqual(['owned-tag', 'ordinary-tag'])
    expect(secondGame?.isFavorite).toBe(true)
  })

  it('runs a queued configuration after an ordinary page save fails', async () => {
    const f = createFixture()
    f.api.sqliteSavePageResources.mockResolvedValueOnce({ ok: false })

    const ordinarySave = f.runtime.saveData()
    const configSave = f.runtime.saveGameLaunchConfig(f.game, literalConfig())
    await expect(ordinarySave).rejects.toThrow()
    await expect(configSave).resolves.toEqual({ ok: true })

    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(2)
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: literalConfig() })
    expect(savedGame(f.pageRecords.get('games'), 'page-config-game')?.launchConfig).toEqual(literalConfig())
  })

  it('accepts direct, locale, and tool candidates while preserving literal arguments and directories', async () => {
    const configs: GameLaunchConfig[] = [
      literalConfig(),
      {
        version: 1,
        mode: 'locale',
        extraArgs: ['', '  --language ja  '],
        workingDirectory: { mode: 'resource' },
      },
      {
        version: 1,
        mode: 'tool',
        toolId: 'owned-tool-id',
        extraArgs: ['--profile', 'two words', ' C:\\Owned Games\\file '],
        workingDirectory: { mode: 'custom', path: 'C:\\Owned Games\\Tool Working' },
      },
      {
        version: 2,
        mode: 'tool',
        toolId: 'owned-krkr-adapter',
        entry: { kind: 'xp3', relativePath: '..\\data\\owned.xp3' },
        extraArgs: ['--script-arg', '中文 value'],
        workingDirectory: { mode: 'resource' },
      },
    ]

    for (const config of configs) {
      const f = createFixture()
      await expect(f.runtime.saveGameLaunchConfig(f.game, config)).resolves.toEqual({ ok: true })
      expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: config })
      expect(savedGame(f.pageRecords.get('games'), 'page-config-game')?.launchConfig).toEqual(config)
    }
  })

  it('rejects invalid candidates and duplicate same-instance writes before a second IPC', async () => {
    const f = createFixture()
    const invalid = {
      version: 1,
      mode: 'direct',
      extraArgs: [7],
      workingDirectory: { mode: 'resource' },
    }
    await expect(f.runtime.saveGameLaunchConfig(f.game, invalid))
      .resolves.toEqual({ ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' })
    expect(f.api.sqliteSavePageResources).not.toHaveBeenCalled()

    const gate = createDeferred<SaveResponse>({ ok: true })
    f.api.sqliteSavePageResources.mockImplementationOnce(async (_pageId, _payload) => gate.promise)
    const first = f.runtime.saveGameLaunchConfig(f.game, literalConfig())
    await expect(f.runtime.saveGameLaunchConfig(f.game, literalConfig()))
      .resolves.toEqual({ ok: false, code: 'BUSY' })
    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    gate.resolve({ ok: true })
    await expect(first).resolves.toEqual({ ok: true })
  })

  it('serializes null clearing of an invalid loaded config without invoking the strict old serializer', async () => {
    const f = createFixture()
    const invalidGame = createGame('page-config-invalid-loaded', {
      launchConfig: {
        version: 1,
        mode: 'direct',
        extraArgs: [false],
        workingDirectory: { mode: 'resource' },
      },
    })
    expect(invalidGame.getLaunchConfigResult().ok).toBe(false)
    const invalidPayload = invalidGame.getSaveDataWithLaunchConfig(null)
    expect(Object.prototype.hasOwnProperty.call(invalidPayload, 'launchConfig')).toBe(false)
    f.runtime.controls.replaceItems([invalidGame, f.secondGame])

    await expect(f.runtime.saveGameLaunchConfig(invalidGame, null)).resolves.toEqual({ ok: true })
    expect(invalidGame.getLaunchConfigResult()).toEqual({ ok: true, value: null })
    const stored = savedGame(f.pageRecords.get('games'), 'page-config-invalid-loaded')
    expect(stored).toBeDefined()
    expect(Object.prototype.hasOwnProperty.call(stored ?? {}, 'launchConfig')).toBe(false)
    const rehydrated = Game.fromJSON(stored ?? {})
    expect(rehydrated.getLaunchConfigResult()).toEqual({ ok: true, value: null })
  })

  it('replaces an invalid loaded config through a valid candidate without calling getSaveData on that Game', async () => {
    const f = createFixture()
    const invalidGame = createGame('page-config-invalid-replaced', {
      launchConfig: {
        version: 1,
        mode: 'direct',
        extraArgs: [false],
        workingDirectory: { mode: 'resource' },
      },
    })
    expect(invalidGame.getLaunchConfigResult().ok).toBe(false)
    f.runtime.controls.replaceItems([invalidGame, f.secondGame])

    const replacement: GameLaunchConfig = {
      version: 1,
      mode: 'tool',
      toolId: 'replacement-tool',
      extraArgs: ['--preserve', ' spaced '],
      workingDirectory: { mode: 'custom', path: 'C:\\Owned Games\\Replacement' },
    }
    await expect(f.runtime.saveGameLaunchConfig(invalidGame, replacement)).resolves.toEqual({ ok: true })

    expect(invalidGame.getLaunchConfigResult()).toEqual({ ok: true, value: replacement })
    expect(savedGame(f.pageRecords.get('games'), 'page-config-invalid-replaced')?.launchConfig).toEqual(replacement)
    expect(Game.fromJSON(savedGame(f.pageRecords.get('games'), 'page-config-invalid-replaced') ?? {})
      .getLaunchConfigResult()).toEqual({ ok: true, value: replacement })
  })

  it('uses the existing scoped resource queue and commits only after its ACK', async () => {
    const f = createFixture(true)
    const before = f.runtime.scopedSaver.getSnapshot('page-config-game')
    const gate = createDeferred<SaveResponse>({ ok: true })
    f.api.sqliteSaveResource.mockImplementationOnce(async (_type, payload) => {
      const record = cloneRecord(payload)
      const response = await gate.promise
      if (response.ok && typeof record.id === 'string') f.resourceRecords.set(record.id, record)
      return response
    })

    const save = f.runtime.saveGameLaunchConfig(f.game, literalConfig())
    expect(f.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(f.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
    expect(f.runtime.scopedSaver.getSnapshot('page-config-game')).toBe(before)

    gate.resolve({ ok: true })
    await expect(save).resolves.toEqual({ ok: true })
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: literalConfig() })
    expect(f.runtime.scopedSaver.getSnapshot('page-config-game')).not.toBe(before)
    expect(f.resourceRecords.get('page-config-game')?.launchConfig).toEqual(literalConfig())
    expect(f.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('keeps scoped candidate snapshots unchanged after false and rejected saves, then permits retry', async () => {
    const f = createFixture(true)
    const before = f.runtime.scopedSaver.getSnapshot('page-config-game')
    f.api.sqliteSaveResource.mockResolvedValueOnce({ ok: false })
    await expect(f.runtime.saveGameLaunchConfig(f.game, literalConfig()))
      .resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
    expect(f.runtime.scopedSaver.getSnapshot('page-config-game')).toBe(before)

    f.api.sqliteSaveResource.mockRejectedValueOnce(new Error('owned scoped fixture rejection'))
    await expect(f.runtime.saveGameLaunchConfig(f.game, literalConfig()))
      .resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
    expect(f.runtime.scopedSaver.getSnapshot('page-config-game')).toBe(before)

    await expect(f.runtime.saveGameLaunchConfig(f.game, literalConfig())).resolves.toEqual({ ok: true })
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: literalConfig() })
    expect(f.runtime.scopedSaver.getSnapshot('page-config-game')).not.toBe(before)
    expect(f.api.sqliteSaveResource).toHaveBeenCalledTimes(3)
  })

  it('orders folder-window configuration before deletion so the delete tombstone wins', async () => {
    const f = createFixture(true)
    const gate = createDeferred<SaveResponse>({ ok: true })
    f.api.sqliteSaveResource.mockImplementationOnce(async (_type, payload) => {
      const record = cloneRecord(payload)
      const response = await gate.promise
      if (response.ok && typeof record.id === 'string') f.resourceRecords.set(record.id, record)
      return response
    })

    const save = f.runtime.saveGameLaunchConfig(f.game, literalConfig())
    const deletion = f.runtime.onDelete('page-config-game')
    expect(f.api.sqliteDeleteResource).not.toHaveBeenCalled()

    gate.resolve({ ok: true })
    await expect(save).resolves.toEqual({ ok: true })
    await deletion
    expect(f.api.sqliteDeleteResource).toHaveBeenCalledExactlyOnceWith('game', 'page-config-game')
    expect(f.resourceRecords.has('page-config-game')).toBe(false)
    expect(f.items.value).toEqual([f.secondGame])
    expect(f.runtime.scopedSaver.getSnapshot('page-config-game')).toBeUndefined()
    expect(f.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('keeps normal page deletion ordered with configuration in both call orders', async () => {
    const configFirst = createFixture()
    const configGate = createDeferred<SaveResponse>({ ok: true })
    configFirst.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      configFirst.recordPageCall(pageId, payload)
      const response = await configGate.promise
      if (response.ok) configFirst.commitPage(pageId, payload)
      return response
    })
    const configSave = configFirst.runtime.saveGameLaunchConfig(configFirst.game, literalConfig())
    const deleteAfterConfig = configFirst.runtime.onDelete('page-config-game')
    expect(configFirst.items.value).toEqual([configFirst.secondGame])
    configGate.resolve({ ok: true })
    await expect(configSave).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    await deleteAfterConfig
    expect(configFirst.api.sqliteSavePageResources).toHaveBeenCalledTimes(2)
    expect(configFirst.pageRecords.get('games')?.map(record => record.id)).toEqual(['page-config-second-game'])
    expect(configFirst.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })

    const deleteFirst = createFixture()
    const deleteGate = createDeferred<SaveResponse>({ ok: true })
    deleteFirst.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      deleteFirst.recordPageCall(pageId, payload)
      const response = await deleteGate.promise
      if (response.ok) deleteFirst.commitPage(pageId, payload)
      return response
    })
    const deleteBeforeConfig = deleteFirst.runtime.onDelete('page-config-game')
    const configAfterDelete = deleteFirst.runtime.saveGameLaunchConfig(deleteFirst.game, literalConfig())
    expect(deleteFirst.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    deleteGate.resolve({ ok: true })
    await deleteBeforeConfig
    await expect(configAfterDelete).resolves.toEqual({ ok: false, code: 'RESOURCE_NOT_IN_SCOPE' })
    expect(deleteFirst.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(deleteFirst.pageRecords.get('games')?.map(record => record.id)).toEqual(['page-config-second-game'])
    expect(deleteFirst.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
  })

  it('does not send a queued folder-window candidate after the same instance was deleted', async () => {
    const f = createFixture(true)
    const gate = createDeferred<SaveResponse>({ ok: true })
    f.api.sqliteDeleteResource.mockImplementationOnce(async () => {
      const response = await gate.promise
      if (response.ok) f.resourceRecords.delete('page-config-game')
      return response
    })

    const deletion = f.runtime.onDelete('page-config-game')
    const save = f.runtime.saveGameLaunchConfig(f.game, literalConfig())
    expect(f.api.sqliteDeleteResource).toHaveBeenCalledTimes(1)
    expect(f.api.sqliteSaveResource).not.toHaveBeenCalled()

    gate.resolve({ ok: true })
    await deletion
    await expect(save).resolves.toEqual({ ok: false, code: 'RESOURCE_NOT_IN_SCOPE' })
    expect(f.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(f.resourceRecords.has('page-config-game')).toBe(false)
    expect(f.items.value).toEqual([f.secondGame])
  })

  it('drops a queued old-scope candidate before it can write into the newly selected page', async () => {
    const f = createFixture()
    const ordinaryGate = createDeferred<SaveResponse>({ ok: true })
    f.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      f.recordPageCall(pageId, payload)
      const response = await ordinaryGate.promise
      if (response.ok) f.commitPage(pageId, payload)
      return response
    })

    const ordinarySave = f.runtime.saveData()
    const configSave = f.runtime.saveGameLaunchConfig(f.game, literalConfig())
    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    f.runtime.controls.changeScope('page:next', 'next')
    ordinaryGate.resolve({ ok: true })

    await ordinarySave
    await expect(configSave).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(f.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(f.pageWrites).toHaveLength(1)
    expect(f.pageWrites[0]?.pageId).toBe('games')
  })

  it('does not commit a late ACK onto a same-id replacement instance', async () => {
    const f = createFixture()
    const gate = createDeferred<SaveResponse>({ ok: true })
    f.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      f.recordPageCall(pageId, payload)
      const response = await gate.promise
      if (response.ok) f.commitPage(pageId, payload)
      return response
    })
    const save = f.runtime.saveGameLaunchConfig(f.game, literalConfig())
    const replacement = createGame('page-config-game', { comment: 'replacement lifecycle' })
    f.items.value.splice(0, 1, replacement)

    gate.resolve({ ok: true })
    await expect(save).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(f.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
    expect(replacement.getLaunchConfigResult()).toEqual({ ok: true, value: null })
  })

  it('does not commit a late ACK after the captured items array is replaced or the view is disposed', async () => {
    const arrayFixture = createFixture()
    const arrayGate = createDeferred<SaveResponse>({ ok: true })
    arrayFixture.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      arrayFixture.recordPageCall(pageId, payload)
      const response = await arrayGate.promise
      if (response.ok) arrayFixture.commitPage(pageId, payload)
      return response
    })
    const arraySave = arrayFixture.runtime.saveGameLaunchConfig(arrayFixture.game, literalConfig())
    arrayFixture.runtime.controls.replaceItems([...arrayFixture.items.value])
    arrayGate.resolve({ ok: true })
    await expect(arraySave).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(arrayFixture.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })

    const disposedFixture = createFixture()
    const disposedGate = createDeferred<SaveResponse>({ ok: true })
    disposedFixture.api.sqliteSavePageResources.mockImplementationOnce(async (pageId, payload) => {
      disposedFixture.recordPageCall(pageId, payload)
      const response = await disposedGate.promise
      if (response.ok) disposedFixture.commitPage(pageId, payload)
      return response
    })
    const disposedSave = disposedFixture.runtime.saveGameLaunchConfig(disposedFixture.game, literalConfig())
    disposedFixture.runtime.controls.dispose()
    disposedGate.resolve({ ok: true })
    await expect(disposedSave).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(disposedFixture.game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
  })
})
