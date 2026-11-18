import { describe, expect, it, vi } from 'vitest'
import { Game } from '../configs/resources/game.ts'
import {
  launchExecutableHandler,
  launchWithLocaleHandler,
  type ActionExecutionResult,
  type ActionHandlerContext,
} from '../utils/ResourceActionHandlers.ts'
import notify from '../utils/NotificationService.ts'
import saveManager from '../utils/SaveManager.ts'

type ElectronApi = NonNullable<Window['electronAPI']>
type LaunchApiFixture = Partial<Pick<ElectronApi, 'launchGame' | 'launchGameWithLocale'>>
type LaunchResult = Awaited<ReturnType<ElectronApi['launchGame']>>
type GameSaveData = ReturnType<Game['getSaveData']>

const RESOURCE_ID = 'game-launch-statistics-fixture'
const RESOURCE_NAME = 'Fixture game'
const RAW_RESOURCE_PATH = 'C:\\grm-owned-fixtures\\games\\original.exe'
const RESOLVED_RESOURCE_PATH = 'C:\\grm-owned-fixtures\\mounted\\resolved.exe'
const LOCALE_EMULATOR_PATH = 'C:\\grm-owned-fixtures\\tools\\LEProc.exe'
const INITIAL_PLAY_COUNT = 6
const INITIAL_PLAY_TIME = 37
const INITIAL_VISITS = [
  '2026-02-03T04:05:06.000Z',
  '2026-05-06T07:08:09.000Z',
]
const LAUNCH_TIME = '2026-10-07T08:09:10.000Z'

interface HarnessOptions {
  isElectronEnvironment?: boolean
  localeEmulatorPath?: string
}

function installElectronApi(api: LaunchApiFixture): () => void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: previousDescriptor?.enumerable ?? true,
    writable: true,
    value: api,
  })

  return () => {
    if (previousDescriptor) {
      Object.defineProperty(window, 'electronAPI', previousDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  }
}

function createGameLaunchHarness(
  api: LaunchApiFixture,
  options: HarnessOptions = {},
) {
  const restoreElectronApi = installElectronApi(api)
  const dateSpy = vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(LAUNCH_TIME)
  const toastSpy = vi.spyOn(notify, 'toast').mockImplementation(() => null)
  const settingsSpy = options.localeEmulatorPath === undefined
    ? undefined
    : vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
      game: { localeEmulatorPath: options.localeEmulatorPath },
    })

  const resource = new Game()
  resource.id.value = RESOURCE_ID
  resource.resourceType.value = 'game'
  resource.name.value = RESOURCE_NAME
  resource.resourcePath.value = RAW_RESOURCE_PATH
  resource.playCount.value = INITIAL_PLAY_COUNT
  resource.playTime.value = INITIAL_PLAY_TIME
  resource.visitedSessions.value = [...INITIAL_VISITS]

  const initialSaveData = resource.getSaveData()
  const persistedResources = new Map<string, GameSaveData>([[RESOURCE_ID, initialSaveData]])
  const updateResource = vi.fn(async (id: string, updates: any) => {
    const current = persistedResources.get(id)
    if (current) persistedResources.set(id, { ...current, ...updates })
  })
  const addRunningResource = vi.fn((_info: unknown) => undefined)
  const saveInitialPlayTime = vi.fn((_id: string, _playTime: number) => undefined)
  const closeDetail = vi.fn(() => undefined)

  const context: ActionHandlerContext = {
    isElectronEnvironment: options.isElectronEnvironment ?? true,
    updateResource,
    addRunningResource,
    saveInitialPlayTime,
    closeDetail,
  }

  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    settingsSpy?.mockRestore()
    toastSpy.mockRestore()
    dateSpy.mockRestore()
    restoreElectronApi()
  }

  return {
    resource,
    initialSaveData,
    persistedResources,
    updateResource,
    addRunningResource,
    saveInitialPlayTime,
    closeDetail,
    settingsSpy,
    context,
    restore,
  }
}

type GameLaunchHarness = ReturnType<typeof createGameLaunchHarness>

async function withHarness(
  api: LaunchApiFixture,
  options: HarnessOptions,
  action: (harness: GameLaunchHarness) => Promise<void>,
): Promise<void> {
  const harness = createGameLaunchHarness(api, options)
  try {
    await action(harness)
  } finally {
    harness.restore()
  }
}

function expectNoLaunchCommit(harness: GameLaunchHarness): void {
  expect(harness.updateResource).not.toHaveBeenCalled()
  expect(harness.persistedResources.get(RESOURCE_ID)).toEqual(harness.initialSaveData)
  expect(harness.resource.getSaveData()).toMatchObject({
    id: RESOURCE_ID,
    resourcePath: RAW_RESOURCE_PATH,
    playCount: INITIAL_PLAY_COUNT,
    playTime: INITIAL_PLAY_TIME,
    visitedSessions: INITIAL_VISITS,
  })
  expect(harness.addRunningResource).not.toHaveBeenCalled()
  expect(harness.saveInitialPlayTime).not.toHaveBeenCalled()
  expect(harness.closeDetail).not.toHaveBeenCalled()
}

function expectOneSuccessfulCommit(
  harness: GameLaunchHarness,
  pid: number,
  windowTitles: string[],
): void {
  const expectedVisits = [...INITIAL_VISITS, LAUNCH_TIME]
  expect(harness.updateResource.mock.calls).toEqual([[
    RESOURCE_ID,
    { visitedSessions: expectedVisits, playCount: INITIAL_PLAY_COUNT + 1 },
  ]])
  expect(harness.persistedResources.get(RESOURCE_ID)).toMatchObject({
    id: RESOURCE_ID,
    name: RESOURCE_NAME,
    resourcePath: RAW_RESOURCE_PATH,
    playCount: INITIAL_PLAY_COUNT + 1,
    playTime: INITIAL_PLAY_TIME,
    visitedSessions: expectedVisits,
  })
  expect(harness.addRunningResource).toHaveBeenCalledTimes(1)
  expect(harness.addRunningResource).toHaveBeenCalledWith({
    id: RESOURCE_ID,
    pid,
    windowTitles,
    gameName: RESOURCE_NAME,
  })
  expect(harness.saveInitialPlayTime).toHaveBeenCalledTimes(1)
  expect(harness.saveInitialPlayTime).toHaveBeenCalledWith(RESOURCE_ID, INITIAL_PLAY_TIME)
  expect(harness.closeDetail).toHaveBeenCalledTimes(1)
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

describe('game launch statistics commit only after launch success', () => {
  it('G01: does not count an ordinary launch API result with success false', async () => {
    const launchGame = vi.fn<ElectronApi['launchGame']>(async () => ({
      success: false,
      error: 'fixture launch failure',
    }))

    await withHarness({ launchGame }, {}, async (harness) => {
      await expect(launchExecutableHandler(
        harness.resource,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      )).resolves.toEqual({ ok: false, code: 'LAUNCH_FAILED' })

      expect(launchGame).toHaveBeenCalledTimes(1)
      expect(launchGame).toHaveBeenCalledWith(RESOLVED_RESOURCE_PATH, RESOURCE_NAME)
      expectNoLaunchCommit(harness)
    })
  })

  it('G02: does not count when the ordinary launch API rejects', async () => {
    const launchGame = vi.fn<ElectronApi['launchGame']>(async () => {
      throw new Error('fixture launch rejection')
    })

    await withHarness({ launchGame }, {}, async (harness) => {
      await expect(launchExecutableHandler(
        harness.resource,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      )).resolves.toEqual({ ok: false, code: 'LAUNCH_FAILED' })

      expect(launchGame).toHaveBeenCalledTimes(1)
      expect(launchGame).toHaveBeenCalledWith(RESOLVED_RESOURCE_PATH, RESOURCE_NAME)
      expectNoLaunchCommit(harness)
    })
  })

  it('G03: reports API_NOT_AVAILABLE without statistics when the environment is not Electron', async () => {
    const launchGame = vi.fn<ElectronApi['launchGame']>(async () => ({
      success: true,
      pid: 741,
      windowTitles: ['Fixture game'],
    }))

    await withHarness({ launchGame }, { isElectronEnvironment: false }, async (harness) => {
      await expect(launchExecutableHandler(
        harness.resource,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      )).resolves.toEqual({ ok: false, code: 'API_NOT_AVAILABLE' })

      expect(harness.resource.resourcePath.value).toBe(RAW_RESOURCE_PATH)
      expect(launchGame).not.toHaveBeenCalled()
      expectNoLaunchCommit(harness)
    })
  })

  it('G04: does not count a locale launch API result with success false', async () => {
    const launchGameWithLocale = vi.fn<ElectronApi['launchGameWithLocale']>(async () => ({
      success: false,
      error: 'fixture locale launch failure',
    }))

    await withHarness(
      { launchGameWithLocale },
      { localeEmulatorPath: LOCALE_EMULATOR_PATH },
      async (harness) => {
        await expect(launchWithLocaleHandler(
          harness.resource,
          harness.context,
          RESOLVED_RESOURCE_PATH,
        )).resolves.toEqual({ ok: false, code: 'LAUNCH_FAILED' })

        expect(launchGameWithLocale).toHaveBeenCalledTimes(1)
        expect(launchGameWithLocale).toHaveBeenCalledWith(
          LOCALE_EMULATOR_PATH,
          RESOLVED_RESOURCE_PATH,
          RESOURCE_NAME,
        )
        expect(harness.settingsSpy).toHaveBeenCalledTimes(1)
        expectNoLaunchCommit(harness)
      },
    )
  })

  it('G05: keeps statistics and run effects pending until the ordinary API confirms success', async () => {
    const launchEntered = createDeferred<void>()
    const launchResult = createDeferred<LaunchResult>()
    const launchGame = vi.fn<ElectronApi['launchGame']>((_path, _name) => {
      launchEntered.resolve()
      return launchResult.promise
    })

    await withHarness({ launchGame }, {}, async (harness) => {
      let actionPromise: Promise<ActionExecutionResult> | undefined
      try {
        actionPromise = Promise.resolve(launchExecutableHandler(
          harness.resource,
          harness.context,
          RESOLVED_RESOURCE_PATH,
        ))
        await Promise.race([
          launchEntered.promise,
          actionPromise.then(() => {
            throw new Error('ordinary handler completed before entering launchGame')
          }),
        ])

        expect(launchGame).toHaveBeenCalledTimes(1)
        expect(launchGame).toHaveBeenCalledWith(RESOLVED_RESOURCE_PATH, RESOURCE_NAME)
        expectNoLaunchCommit(harness)

        launchResult.resolve({
          success: true,
          pid: 742,
          windowTitles: ['Fixture game window'],
        })
        await expect(actionPromise).resolves.toEqual({ ok: true, action: 'open' })
        expectOneSuccessfulCommit(harness, 742, ['Fixture game window'])
      } finally {
        launchResult.resolve({ success: false, error: 'fixture deferred cleanup' })
        if (actionPromise) await actionPromise.catch(() => undefined)
      }
    })
  })

  it('G06: records one correct statistics update and run registration after ordinary launch success', async () => {
    const launchGame = vi.fn<ElectronApi['launchGame']>(async () => ({
      success: true,
      pid: 743,
      windowTitles: ['Fixture game main window'],
    }))

    await withHarness({ launchGame }, {}, async (harness) => {
      await expect(launchExecutableHandler(
        harness.resource,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      )).resolves.toEqual({ ok: true, action: 'open' })

      expect(launchGame).toHaveBeenCalledTimes(1)
      expect(launchGame).toHaveBeenCalledWith(RESOLVED_RESOURCE_PATH, RESOURCE_NAME)
      expectOneSuccessfulCommit(harness, 743, ['Fixture game main window'])
      expect(harness.resource.getSaveData()).toMatchObject({
        id: RESOURCE_ID,
        resourcePath: RAW_RESOURCE_PATH,
        playTime: INITIAL_PLAY_TIME,
      })
    })
  })
})
