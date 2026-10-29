import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import saveManager, { type GameLaunchToolsReadResult } from '../utils/SaveManager'
import type { GameLaunchToolsV1, GameLaunchToolsV2 } from '../types/gameLaunchTools'

type SettingsReadMock = () => Promise<unknown>
type SettingsSaveMock = (settings: Record<string, unknown>) => Promise<unknown>

let sqliteGetSettingsMock: ReturnType<typeof vi.fn<SettingsReadMock>>
let sqliteSaveSettingsMock: ReturnType<typeof vi.fn<SettingsSaveMock>>
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousDefaultSettings: typeof saveManager.defaultData.settings
let previousDataCache: typeof saveManager.dataCache

const ownedDeferredReleases = new Set<() => void>()
const ownedPendingWork = new Set<Promise<unknown>>()

const readFailed: GameLaunchToolsReadResult = {
  ok: false,
  code: 'GAME_LAUNCH_TOOLS_READ_FAILED',
}

function createRegistry(label = ' KRKR 主工具 '): GameLaunchToolsV1 {
  return {
    version: 1,
    profiles: [
      {
        id: 'krkr-primary',
        label,
        kind: 'krkr',
        executablePath: ' C:\\本地工具\\KRKR.exe ',
      },
    ],
  }
}

function createRegistryV2(): GameLaunchToolsV2 {
  return {
    version: 2,
    profiles: [
      {
        id: 'krkr-primary',
        label: 'KRKR 主工具',
        kind: 'krkr',
        executablePath: ' C:\\本地工具\\KRKR.exe ',
        adapterId: 'krkrz-1.4.0r2',
      },
      {
        id: 'ons-primary',
        label: 'ONS 工具',
        kind: 'ons',
        executablePath: ' D:\\本地工具\\ONS.exe ',
        adapterId: null,
      },
    ],
  }
}

function createOwnedDeferred<T>(fallback: T): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolvePromise: (value: T) => void = () => {}
  let settled = false
  let releaseFallback: () => void = () => {}
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: T) => {
    if (settled) return
    settled = true
    ownedDeferredReleases.delete(releaseFallback)
    resolvePromise(value)
  }
  releaseFallback = () => resolve(fallback)
  ownedDeferredReleases.add(releaseFallback)
  return { promise, resolve }
}

function trackOwnedWork<T>(promise: Promise<T>): Promise<T> {
  let trackedPromise: Promise<T>
  trackedPromise = promise.finally(() => ownedPendingWork.delete(trackedPromise))
  ownedPendingWork.add(trackedPromise)
  return trackedPromise
}

async function drainOwnedWork(): Promise<void> {
  for (const release of [...ownedDeferredReleases]) release()
  while (ownedPendingWork.size > 0) {
    await Promise.allSettled([...ownedPendingWork])
  }
  await saveManager.settingsSaveTail.catch(() => undefined)
}

function installOwnedElectronApi(): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: {
      sqliteGetSettings: sqliteGetSettingsMock,
      sqliteSaveSettings: sqliteSaveSettingsMock,
    },
  })
}

function readResult(): Promise<GameLaunchToolsReadResult> {
  return trackOwnedWork(saveManager.loadGameLaunchToolsResult())
}

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousDefaultSettings = saveManager.defaultData.settings
  previousDataCache = saveManager.dataCache
  saveManager.__resetSettingsSaveStateForTest()

  sqliteGetSettingsMock = vi.fn<SettingsReadMock>().mockResolvedValue({
    ok: true,
    settings: {},
  })
  sqliteSaveSettingsMock = vi.fn<SettingsSaveMock>().mockResolvedValue({ ok: true })
  installOwnedElectronApi()
})

afterEach(async () => {
  try {
    await drainOwnedWork()
  } finally {
    saveManager.__resetSettingsSaveStateForTest()
    saveManager.defaultData.settings = previousDefaultSettings
    saveManager.dataCache = previousDataCache
    if (previousElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
    vi.restoreAllMocks()
  }
})

describe('SaveManager.loadGameLaunchToolsResult', () => {
  it('reads the persisted V1 namespace once and returns a detached literal value', async () => {
    const sourceRegistry = createRegistry()
    const response = {
      ok: true,
      settings: {
        game: {
          launchTools: sourceRegistry,
        },
      },
    }
    const cachedSettings = { game: { launchTools: createRegistry('cached tool') } }
    const defaultSettings = { game: { launchTools: createRegistry('default tool') } }
    saveManager.settingsCache = cachedSettings
    saveManager.settingsCacheDirty = true
    saveManager.defaultData.settings = defaultSettings
    const tailAtRead = saveManager.settingsSaveTail

    sqliteGetSettingsMock.mockResolvedValue(response)
    const result = await readResult()

    expect(result).toEqual({ ok: true, value: sourceRegistry })
    expect(sqliteGetSettingsMock).toHaveBeenCalledTimes(1)
    expect(sqliteSaveSettingsMock).not.toHaveBeenCalled()
    expect(saveManager.settingsCache).toBe(cachedSettings)
    expect(saveManager.settingsCacheDirty).toBe(true)
    expect(saveManager.defaultData.settings).toBe(defaultSettings)
    expect(saveManager.settingsSaveTail).toBe(tailAtRead)

    if (!result.ok || result.value === null) throw new Error('Expected a validated registry')
    sourceRegistry.profiles[0].label = 'mutated source'
    expect(result.value.profiles[0].label).toBe(' KRKR 主工具 ')
    result.value.profiles[0].executablePath = 'mutated returned value'
    expect(sourceRegistry.profiles[0].executablePath).toBe(' C:\\本地工具\\KRKR.exe ')
  })

  it('reads a persisted V2 registry with explicit adapters as a detached literal value', async () => {
    const sourceRegistry = createRegistryV2()
    sqliteGetSettingsMock.mockResolvedValue({
      ok: true,
      settings: { game: { launchTools: sourceRegistry } },
    })

    const result = await readResult()
    expect(result).toEqual({ ok: true, value: sourceRegistry })
    expect(sqliteGetSettingsMock).toHaveBeenCalledTimes(1)
    if (!result.ok || result.value === null || result.value.version !== 2) {
      throw new Error('Expected a detached V2 launch-tools registry')
    }

    sourceRegistry.profiles[0]!.adapterId = null
    expect(result.value.profiles[0]?.adapterId).toBe('krkrz-1.4.0r2')
    result.value.profiles[1]!.executablePath = 'mutated returned path'
    expect(sourceRegistry.profiles[1]?.executablePath).toBe(' D:\\本地工具\\ONS.exe ')
  })

  it('fails closed with a precise code when a V2 adapter does not match its tool kind', async () => {
    sqliteGetSettingsMock.mockResolvedValue({
      ok: true,
      settings: {
        game: {
          launchTools: {
            version: 2,
            profiles: [{
              id: 'ons-primary',
              label: 'ONS',
              kind: 'ons',
              executablePath: 'C:\\tools\\ons.exe',
              adapterId: 'krkrz-1.4.0r2',
            }],
          },
        },
      },
    })

    expect(await readResult()).toEqual({ ok: false, code: 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH' })
    expect(sqliteGetSettingsMock).toHaveBeenCalledTimes(1)
    expect(sqliteSaveSettingsMock).not.toHaveBeenCalled()
  })

  it.each([
    ['legacy settings without game', { ok: true, settings: { theme: 'dark' } }],
    ['legacy game settings without launchTools', { ok: true, settings: { game: { listPageSize: 24 } } }],
    ['an explicit null launchTools value', { ok: true, settings: { game: { launchTools: null } } }],
  ])('returns a confirmed empty registry for %s', async (_scenario, response) => {
    sqliteGetSettingsMock.mockResolvedValue(response)

    expect(await readResult()).toEqual({ ok: true, value: null })
    expect(sqliteGetSettingsMock).toHaveBeenCalledTimes(1)
    expect(sqliteSaveSettingsMock).not.toHaveBeenCalled()
  })

  it.each([
    ['an invalid profile', { version: 1, profiles: [{ id: 'incomplete' }] }],
    ['an unknown V2 adapter', { version: 2, profiles: [{ id: 'krkr', label: 'KRKR', kind: 'krkr', executablePath: 'C:\\tool.exe', adapterId: 'other-fork' }] }],
    ['a non-record game namespace', []],
    ['a null game namespace', null],
  ])('returns INVALID_GAME_LAUNCH_TOOLS for %s', async (_scenario, launchToolsOrGame) => {
    const game = _scenario === 'a non-record game namespace' || _scenario === 'a null game namespace'
      ? launchToolsOrGame
      : { launchTools: launchToolsOrGame }
    sqliteGetSettingsMock.mockResolvedValue({
      ok: true,
      settings: { game },
    })

    expect(await readResult()).toEqual({
      ok: false,
      code: 'INVALID_GAME_LAUNCH_TOOLS',
    })
    expect(sqliteGetSettingsMock).toHaveBeenCalledTimes(1)
    expect(sqliteSaveSettingsMock).not.toHaveBeenCalled()
  })

  it('rejects game and launchTools accessors without evaluating either getter', async () => {
    let getterCalls = 0
    const gameAccessorSettings: Record<string, unknown> = {}
    Object.defineProperty(gameAccessorSettings, 'game', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls++
        return { launchTools: null }
      },
    })

    const launchToolsAccessor: Record<string, unknown> = {}
    Object.defineProperty(launchToolsAccessor, 'launchTools', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls++
        return null
      },
    })

    sqliteGetSettingsMock
      .mockResolvedValueOnce({ ok: true, settings: gameAccessorSettings })
      .mockResolvedValueOnce({ ok: true, settings: { game: launchToolsAccessor } })

    expect(await readResult()).toEqual({ ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' })
    expect(await readResult()).toEqual({ ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' })
    expect(getterCalls).toBe(0)
  })

  it('rejects inherited launchTools without evaluating an inherited getter', async () => {
    let getterCalls = 0
    const inheritedProperties: Record<string, unknown> = {}
    Object.defineProperty(inheritedProperties, 'launchTools', {
      configurable: true,
      get() {
        getterCalls++
        return null
      },
    })
    const game = Object.create(inheritedProperties) as Record<string, unknown>
    sqliteGetSettingsMock.mockResolvedValue({
      ok: true,
      settings: { game },
    })

    expect(await readResult()).toEqual({ ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' })
    expect(getterCalls).toBe(0)
  })

  it.each([
    ['an explicit unsuccessful response', { ok: false, settings: { game: { launchTools: null } } }],
    ['a missing success flag', { settings: {} }],
    ['a missing settings record', { ok: true }],
    ['a null response', null],
    ['an array in place of settings', { ok: true, settings: [] }],
  ])('returns READ_FAILED for %s without consulting or changing cached defaults', async (_scenario, response) => {
    const cachedSettings = { marker: 'committed-cache' }
    const defaultSettings = { marker: 'default-cache' }
    const dataCache = { marker: 'unrelated-data-cache' }
    saveManager.settingsCache = cachedSettings
    saveManager.settingsCacheDirty = true
    saveManager.defaultData.settings = defaultSettings
    saveManager.dataCache = dataCache
    const tailAtRead = saveManager.settingsSaveTail
    sqliteGetSettingsMock.mockResolvedValue(response)

    expect(await readResult()).toEqual(readFailed)
    expect(sqliteGetSettingsMock).toHaveBeenCalledTimes(1)
    expect(sqliteSaveSettingsMock).not.toHaveBeenCalled()
    expect(saveManager.settingsCache).toBe(cachedSettings)
    expect(saveManager.settingsCacheDirty).toBe(true)
    expect(saveManager.defaultData.settings).toBe(defaultSettings)
    expect(saveManager.dataCache).toBe(dataCache)
    expect(saveManager.settingsSaveTail).toBe(tailAtRead)
  })

  it('returns READ_FAILED when the settings API is unavailable without falling back to cache', async () => {
    const cachedSettings = { game: { launchTools: createRegistry('cached tool') } }
    saveManager.settingsCache = cachedSettings
    saveManager.settingsCacheDirty = true
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: undefined,
    })
    const tailAtRead = saveManager.settingsSaveTail

    expect(await readResult()).toEqual(readFailed)
    expect(sqliteGetSettingsMock).not.toHaveBeenCalled()
    expect(sqliteSaveSettingsMock).not.toHaveBeenCalled()
    expect(saveManager.settingsCache).toBe(cachedSettings)
    expect(saveManager.settingsCacheDirty).toBe(true)
    expect(saveManager.settingsSaveTail).toBe(tailAtRead)
  })

  it('returns READ_FAILED for rejected reads without exposing the rejection message', async () => {
    sqliteGetSettingsMock.mockRejectedValue(new Error('private SaveData path'))

    expect(await readResult()).toEqual(readFailed)
  })

  it('rejects accessors in the response envelope without evaluating them', async () => {
    let getterCalls = 0
    const okAccessorResponse: Record<string, unknown> = { settings: {} }
    Object.defineProperty(okAccessorResponse, 'ok', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls++
        return true
      },
    })
    const settingsAccessorResponse: Record<string, unknown> = { ok: true }
    Object.defineProperty(settingsAccessorResponse, 'settings', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls++
        return {}
      },
    })
    sqliteGetSettingsMock
      .mockResolvedValueOnce(okAccessorResponse)
      .mockResolvedValueOnce(settingsAccessorResponse)

    expect(await readResult()).toEqual(readFailed)
    expect(await readResult()).toEqual(readFailed)
    expect(getterCalls).toBe(0)
  })

  it('waits for the save tail captured at call time, then performs one read without changing the tail', async () => {
    const saveDeferred = createOwnedDeferred<unknown>({ ok: true })
    sqliteSaveSettingsMock.mockReturnValueOnce(saveDeferred.promise)
    const savePromise = trackOwnedWork(saveManager.enqueueSettingsSave({ theme: 'queued' }))
    const tailAtRead = saveManager.settingsSaveTail
    const readPromise = readResult()

    expect(sqliteGetSettingsMock).not.toHaveBeenCalled()
    saveDeferred.resolve({ ok: true })

    expect(await savePromise).toEqual({ ok: true })
    expect(await readPromise).toEqual({ ok: true, value: null })
    expect(sqliteGetSettingsMock).toHaveBeenCalledTimes(1)
    expect(saveManager.settingsSaveTail).toBe(tailAtRead)
  })

  it('continues reading after a failed queued save settles', async () => {
    sqliteSaveSettingsMock.mockRejectedValueOnce(new Error('private save failure'))
    const savePromise = trackOwnedWork(saveManager.enqueueSettingsSave({ theme: 'failed' }))
    const readPromise = readResult()

    expect(await savePromise).toEqual({ ok: false })
    expect(await readPromise).toEqual({ ok: true, value: null })
    expect(sqliteGetSettingsMock).toHaveBeenCalledTimes(1)
  })

  it('does not wait for a save that is enqueued after the read starts', async () => {
    const firstSaveDeferred = createOwnedDeferred<unknown>({ ok: true })
    const laterSaveDeferred = createOwnedDeferred<unknown>({ ok: true })
    let laterSaveSettled = false
    let readStartedBeforeLaterSaveSettled = false
    sqliteSaveSettingsMock
      .mockReturnValueOnce(firstSaveDeferred.promise)
      .mockImplementationOnce(() => {
        queueMicrotask(() => {
          laterSaveSettled = true
          laterSaveDeferred.resolve({ ok: true })
        })
        return laterSaveDeferred.promise
      })
    sqliteGetSettingsMock.mockImplementation(async () => {
      readStartedBeforeLaterSaveSettled = !laterSaveSettled
      return { ok: true, settings: {} }
    })

    const firstSave = trackOwnedWork(saveManager.enqueueSettingsSave({ id: 'first' }))
    const read = readResult()
    const tailCapturedByRead = saveManager.settingsSaveTail
    const laterSave = trackOwnedWork(saveManager.enqueueSettingsSave({ id: 'later' }))
    expect(saveManager.settingsSaveTail).not.toBe(tailCapturedByRead)

    firstSaveDeferred.resolve({ ok: true })
    const [firstResult, readValue, laterResult] = await Promise.all([firstSave, read, laterSave])

    expect(firstResult).toEqual({ ok: true })
    expect(readValue).toEqual({ ok: true, value: null })
    expect(laterResult).toEqual({ ok: true })
    expect(readStartedBeforeLaterSaveSettled).toBe(true)
    expect(sqliteGetSettingsMock).toHaveBeenCalledTimes(1)
  })
})
