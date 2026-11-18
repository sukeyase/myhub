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
type GameSaveData = ReturnType<Game['getSaveData']>
type StatisticsSave = () => Promise<void>

const RESOURCE_ID = 'game-launch-save-boundary-fixture'
const RESOURCE_NAME = 'Save boundary fixture game'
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
  localeEmulatorPath?: string
  saveStatistics?: StatisticsSave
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
  const savedResources = new Map<string, GameSaveData>([[RESOURCE_ID, initialSaveData]])
  const saveStatistics = vi.fn<StatisticsSave>(async () => {
    await options.saveStatistics?.()
  })
  const updateResource = vi.fn<ActionHandlerContext['updateResource']>(async (id, updates) => {
    if (id !== RESOURCE_ID) return

    // Match GenericResourceView's public callback boundary: ResourceFields are
    // updated before saveData is awaited, and the in-memory saved row advances
    // only when the controlled save callback resolves.
    resource.playCount.value = updates.playCount
    resource.visitedSessions.value = updates.visitedSessions
    await saveStatistics()

    const current = savedResources.get(id)
    if (current) savedResources.set(id, { ...current, ...updates })
  })
  const addRunningResource = vi.fn<NonNullable<ActionHandlerContext['addRunningResource']>>(() => undefined)
  const saveInitialPlayTime = vi.fn<NonNullable<ActionHandlerContext['saveInitialPlayTime']>>(() => undefined)
  const closeDetail = vi.fn<NonNullable<ActionHandlerContext['closeDetail']>>(() => undefined)

  const context: ActionHandlerContext = {
    isElectronEnvironment: true,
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
    savedResources,
    updateResource,
    saveStatistics,
    addRunningResource,
    saveInitialPlayTime,
    closeDetail,
    settingsSpy,
    toastSpy,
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

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function expectedStatisticsUpdate() {
  return {
    visitedSessions: [...INITIAL_VISITS, LAUNCH_TIME],
    playCount: INITIAL_PLAY_COUNT + 1,
  }
}

function expectOneStatisticsAttempt(harness: GameLaunchHarness): void {
  expect(harness.updateResource).toHaveBeenCalledTimes(1)
  expect(harness.updateResource).toHaveBeenCalledWith(RESOURCE_ID, expectedStatisticsUpdate())
  expect(harness.saveStatistics).toHaveBeenCalledTimes(1)
}

function expectOneRunRegistration(
  harness: GameLaunchHarness,
  pid: number,
  windowTitles: string[],
): void {
  expect(harness.addRunningResource).toHaveBeenCalledTimes(1)
  expect(harness.addRunningResource).toHaveBeenCalledWith({
    id: RESOURCE_ID,
    pid,
    windowTitles,
    gameName: RESOURCE_NAME,
  })
  expect(harness.saveInitialPlayTime).toHaveBeenCalledTimes(1)
  expect(harness.saveInitialPlayTime).toHaveBeenCalledWith(RESOURCE_ID, INITIAL_PLAY_TIME)
}

function expectIdentityAndPlayTimeRemainStable(harness: GameLaunchHarness): void {
  expect(harness.resource.getSaveData()).toMatchObject({
    id: RESOURCE_ID,
    resourcePath: RAW_RESOURCE_PATH,
    playTime: INITIAL_PLAY_TIME,
  })
}

function expectLaunchSuccessFeedback(harness: GameLaunchHarness): void {
  expect(harness.toastSpy.mock.calls.some(([kind]) => kind === 'success')).toBe(true)
  expect(harness.toastSpy.mock.calls.some(([kind, title]) => kind === 'error' && title === '启动失败')).toBe(false)
}

function expectStatisticsWarningWithoutLaunchFailure(harness: GameLaunchHarness): void {
  expect(harness.toastSpy.mock.calls.filter(([kind]) => kind === 'warning')).toHaveLength(1)
  expect(harness.toastSpy.mock.calls.some(([kind, title]) => kind === 'error' && title === '启动失败')).toBe(false)
}

describe('game launch statistics save boundary after API success', () => {
  it('S01: keeps an acknowledged ordinary launch successful when statistics saving rejects', async () => {
    const launchGame = vi.fn<ElectronApi['launchGame']>(async () => ({
      success: true,
      pid: 851,
      windowTitles: ['Ordinary fixture window'],
    }))

    await withHarness({ launchGame }, {
      saveStatistics: async () => {
        throw new Error('fixture statistics save failure')
      },
    }, async (harness) => {
      await expect(Promise.resolve(launchExecutableHandler(
        harness.resource,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      ))).resolves.toEqual({ ok: true, action: 'open' })

      expect(launchGame).toHaveBeenCalledTimes(1)
      expect(launchGame).toHaveBeenCalledWith(RESOLVED_RESOURCE_PATH, RESOURCE_NAME)
      expectOneStatisticsAttempt(harness)
      expectOneRunRegistration(harness, 851, ['Ordinary fixture window'])
      expect(harness.closeDetail).toHaveBeenCalledTimes(1)
      expectIdentityAndPlayTimeRemainStable(harness)
      expectStatisticsWarningWithoutLaunchFailure(harness)
      expectLaunchSuccessFeedback(harness)
    })
  })

  it('S02: keeps an acknowledged locale launch successful when statistics saving rejects', async () => {
    const launchGameWithLocale = vi.fn<ElectronApi['launchGameWithLocale']>(async () => ({
      success: true,
      pid: 852,
      windowTitles: ['Locale fixture window'],
    }))

    await withHarness({ launchGameWithLocale }, {
      localeEmulatorPath: LOCALE_EMULATOR_PATH,
      saveStatistics: async () => {
        throw new Error('fixture locale statistics save failure')
      },
    }, async (harness) => {
      await expect(Promise.resolve(launchWithLocaleHandler(
        harness.resource,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      ))).resolves.toEqual({ ok: true, action: 'open' })

      expect(harness.settingsSpy).toHaveBeenCalledTimes(1)
      expect(launchGameWithLocale).toHaveBeenCalledTimes(1)
      expect(launchGameWithLocale).toHaveBeenCalledWith(
        LOCALE_EMULATOR_PATH,
        RESOLVED_RESOURCE_PATH,
        RESOURCE_NAME,
      )
      expectOneStatisticsAttempt(harness)
      expectOneRunRegistration(harness, 852, ['Locale fixture window'])
      expect(harness.closeDetail).toHaveBeenCalledTimes(1)
      expectIdentityAndPlayTimeRemainStable(harness)
      expectStatisticsWarningWithoutLaunchFailure(harness)
      expectLaunchSuccessFeedback(harness)
    })
  })

  it('S03: registers an acknowledged ordinary launch while statistics saving is pending', async () => {
    const saveEntered = createDeferred<void>()
    const saveRelease = createDeferred<void>()
    const launchGame = vi.fn<ElectronApi['launchGame']>(async () => ({
      success: true,
      pid: 853,
      windowTitles: ['Pending fixture window'],
    }))

    await withHarness({ launchGame }, {
      saveStatistics: () => {
        saveEntered.resolve()
        return saveRelease.promise
      },
    }, async (harness) => {
      let actionPromise: Promise<ActionExecutionResult> | undefined
      try {
        actionPromise = Promise.resolve(launchExecutableHandler(
          harness.resource,
          harness.context,
          RESOLVED_RESOURCE_PATH,
        ))
        await Promise.race([
          saveEntered.promise,
          actionPromise.then(() => {
            throw new Error('ordinary handler completed before entering the statistics save callback')
          }),
        ])

        expect(launchGame).toHaveBeenCalledTimes(1)
        expect(launchGame).toHaveBeenCalledWith(RESOLVED_RESOURCE_PATH, RESOURCE_NAME)
        expectOneStatisticsAttempt(harness)
        expectOneRunRegistration(harness, 853, ['Pending fixture window'])
        expect(harness.closeDetail).not.toHaveBeenCalled()
        expect(harness.savedResources.get(RESOURCE_ID)).toEqual(harness.initialSaveData)
        expect(harness.toastSpy).not.toHaveBeenCalled()

        saveRelease.resolve()
        await expect(actionPromise).resolves.toEqual({ ok: true, action: 'open' })
        expectOneStatisticsAttempt(harness)
        expectOneRunRegistration(harness, 853, ['Pending fixture window'])
        expect(harness.closeDetail).toHaveBeenCalledTimes(1)
        expect(harness.savedResources.get(RESOURCE_ID)).toMatchObject({
          id: RESOURCE_ID,
          resourcePath: RAW_RESOURCE_PATH,
          playCount: INITIAL_PLAY_COUNT + 1,
          playTime: INITIAL_PLAY_TIME,
          visitedSessions: [...INITIAL_VISITS, LAUNCH_TIME],
        })
        expectLaunchSuccessFeedback(harness)
      } finally {
        saveRelease.resolve()
        if (actionPromise) await actionPromise.catch(() => undefined)
      }
    })
  })

  it('S04: records normal locale statistics and preserves the existing game identity and play time', async () => {
    const launchGameWithLocale = vi.fn<ElectronApi['launchGameWithLocale']>(async () => ({
      success: true,
      pid: 854,
      windowTitles: ['Locale success fixture window'],
    }))

    await withHarness({ launchGameWithLocale }, {
      localeEmulatorPath: LOCALE_EMULATOR_PATH,
    }, async (harness) => {
      await expect(Promise.resolve(launchWithLocaleHandler(
        harness.resource,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      ))).resolves.toEqual({ ok: true, action: 'open' })

      expect(harness.settingsSpy).toHaveBeenCalledTimes(1)
      expect(launchGameWithLocale).toHaveBeenCalledTimes(1)
      expect(launchGameWithLocale).toHaveBeenCalledWith(
        LOCALE_EMULATOR_PATH,
        RESOLVED_RESOURCE_PATH,
        RESOURCE_NAME,
      )
      expectOneStatisticsAttempt(harness)
      expect(harness.savedResources.get(RESOURCE_ID)).toMatchObject({
        id: RESOURCE_ID,
        resourcePath: RAW_RESOURCE_PATH,
        playCount: INITIAL_PLAY_COUNT + 1,
        playTime: INITIAL_PLAY_TIME,
        visitedSessions: [...INITIAL_VISITS, LAUNCH_TIME],
      })
      expectOneRunRegistration(harness, 854, ['Locale success fixture window'])
      expect(harness.closeDetail).toHaveBeenCalledTimes(1)
      expectIdentityAndPlayTimeRemainStable(harness)
      expect(harness.toastSpy.mock.calls.some(([kind]) => kind === 'warning')).toBe(false)
      expect(harness.toastSpy.mock.calls.some(([kind]) => kind === 'error')).toBe(false)
      expectLaunchSuccessFeedback(harness)
    })
  })
})
