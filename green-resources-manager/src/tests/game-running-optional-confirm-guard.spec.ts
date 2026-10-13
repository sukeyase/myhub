import { describe, expect, it, vi } from 'vitest'
import { Game } from '../configs/resources/game.ts'
import {
  launchExecutableHandler,
  launchWithLocaleHandler,
  type ActionHandlerContext,
} from '../utils/ResourceActionHandlers.ts'
import notify from '../utils/NotificationService.ts'
import saveManager from '../utils/SaveManager.ts'

type ElectronApi = NonNullable<Window['electronAPI']>
type LaunchApiFixture = Partial<Pick<ElectronApi, 'launchGame' | 'launchGameWithLocale'>>

const RESOURCE_ID = 'game-running-optional-confirm-fixture'
const RESOURCE_NAME = 'Optional confirm fixture game'
const RAW_RESOURCE_PATH = 'C:\\grm-owned-fixtures\\games\\original.exe'
const RESOLVED_RESOURCE_PATH = 'C:\\grm-owned-fixtures\\mounted\\resolved.exe'
const LOCALE_EMULATOR_PATH = 'C:\\grm-owned-fixtures\\tools\\LEProc.exe'
const INITIAL_PLAY_COUNT = 6
const INITIAL_PLAY_TIME = 37
const INITIAL_VISITS = [
  '2026-02-03T04:05:06.000Z',
  '2026-05-06T07:08:09.000Z',
]
const FIXED_LAUNCH_TIME = '2026-10-07T08:09:10.000Z'

interface HarnessOptions {
  includeTerminateConfirmation?: boolean
}

function installElectronApi(api: LaunchApiFixture): () => void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (previousDescriptor && !previousDescriptor.configurable) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: previousDescriptor?.enumerable ?? true,
    writable: true,
    value: api,
  })

  return () => {
    if (previousDescriptor) {
      Object.defineProperty(window, 'electronAPI', previousDescriptor)
    } else if (!Reflect.deleteProperty(window, 'electronAPI')) {
      throw new Error('Could not remove the owned electronAPI fixture')
    }
  }
}

function createGameRunningHarness(
  api: LaunchApiFixture,
  options: HarnessOptions = {},
) {
  const restoreElectronApi = installElectronApi(api)
  const dateSpy = vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(FIXED_LAUNCH_TIME)
  const toastSpy = vi.spyOn(notify, 'toast').mockImplementation(() => null)
  const settingsSpy = vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
    game: { localeEmulatorPath: LOCALE_EMULATOR_PATH },
  })

  const game = new Game()
  game.id.value = RESOURCE_ID
  game.name.value = RESOURCE_NAME
  game.resourcePath.value = RAW_RESOURCE_PATH
  game.playCount.value = INITIAL_PLAY_COUNT
  game.playTime.value = INITIAL_PLAY_TIME
  game.visitedSessions.value = [...INITIAL_VISITS]

  const isResourceRunning = vi.fn((candidate: unknown) => candidate === game)
  const showTerminateConfirmDialog = vi.fn((_candidate: unknown) => undefined)
  const updateResource = vi.fn(async (_id: string, _updates: any) => undefined)
  const addRunningResource = vi.fn((_info: unknown) => undefined)
  const saveInitialPlayTime = vi.fn((_id: string, _playTime: number) => undefined)
  const closeDetail = vi.fn(() => undefined)

  const context: ActionHandlerContext = {
    isElectronEnvironment: true,
    updateResource,
    isResourceRunning,
    addRunningResource,
    saveInitialPlayTime,
    closeDetail,
    ...(options.includeTerminateConfirmation
      ? { showTerminateConfirmDialog }
      : {}),
  }

  const restore = () => {
    settingsSpy.mockRestore()
    toastSpy.mockRestore()
    dateSpy.mockRestore()
    restoreElectronApi()
  }

  return {
    game,
    context,
    isResourceRunning,
    showTerminateConfirmDialog,
    updateResource,
    addRunningResource,
    saveInitialPlayTime,
    closeDetail,
    settingsSpy,
    restore,
  }
}

type GameRunningHarness = ReturnType<typeof createGameRunningHarness>

async function withGameRunningHarness(
  api: LaunchApiFixture,
  options: HarnessOptions,
  action: (harness: GameRunningHarness) => Promise<void>,
): Promise<void> {
  const harness = createGameRunningHarness(api, options)
  try {
    await action(harness)
  } finally {
    harness.restore()
  }
}

function expectNoLaunchEffects(harness: GameRunningHarness): void {
  expect(harness.updateResource).not.toHaveBeenCalled()
  expect(harness.addRunningResource).not.toHaveBeenCalled()
  expect(harness.saveInitialPlayTime).not.toHaveBeenCalled()
  expect(harness.closeDetail).not.toHaveBeenCalled()
  expect(harness.game.getSaveData()).toMatchObject({
    id: RESOURCE_ID,
    resourcePath: RAW_RESOURCE_PATH,
    playCount: INITIAL_PLAY_COUNT,
    playTime: INITIAL_PLAY_TIME,
    visitedSessions: INITIAL_VISITS,
  })
}

function expectRunningCheckForFixtureGame(harness: GameRunningHarness): void {
  expect(harness.isResourceRunning).toHaveBeenCalledTimes(1)
  expect(harness.isResourceRunning).toHaveBeenCalledWith(harness.game)
}

function createOrdinaryLaunchFixture() {
  const launchGame = vi.fn<ElectronApi['launchGame']>(async () => ({
    success: true,
    pid: 881,
    windowTitles: ['Optional confirm ordinary window'],
  }))

  return { api: { launchGame }, launchGame }
}

function createLocaleLaunchFixture() {
  const launchGameWithLocale = vi.fn<ElectronApi['launchGameWithLocale']>(async () => ({
    success: true,
    pid: 882,
    windowTitles: ['Optional confirm locale window'],
  }))

  return { api: { launchGameWithLocale }, launchGameWithLocale }
}

describe('game running guard with optional terminate confirmation', () => {
  it('R01: rejects a running ordinary launch when the optional confirmation callback is absent', async () => {
    const { api, launchGame } = createOrdinaryLaunchFixture()

    await withGameRunningHarness(api, {}, async (harness) => {
      const result = await Promise.resolve(launchExecutableHandler(
        harness.game,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      ))

      expect(result).toEqual({ ok: false, code: 'ALREADY_RUNNING' })
      expect(harness.context.showTerminateConfirmDialog).toBeUndefined()
      expectRunningCheckForFixtureGame(harness)
      expect(harness.settingsSpy).not.toHaveBeenCalled()
      expect(launchGame).not.toHaveBeenCalled()
      expect(harness.showTerminateConfirmDialog).not.toHaveBeenCalled()
      expectNoLaunchEffects(harness)
    })
  })

  it('R02: rejects a running locale launch when the optional confirmation callback is absent', async () => {
    const { api, launchGameWithLocale } = createLocaleLaunchFixture()

    await withGameRunningHarness(api, {}, async (harness) => {
      const result = await Promise.resolve(launchWithLocaleHandler(
        harness.game,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      ))

      expect(result).toEqual({ ok: false, code: 'ALREADY_RUNNING' })
      expect(harness.context.showTerminateConfirmDialog).toBeUndefined()
      expectRunningCheckForFixtureGame(harness)
      expect(harness.settingsSpy).not.toHaveBeenCalled()
      expect(launchGameWithLocale).not.toHaveBeenCalled()
      expect(harness.showTerminateConfirmDialog).not.toHaveBeenCalled()
      expectNoLaunchEffects(harness)
    })
  })

  it('R03: rejects a running locale launch and calls the supplied confirmation exactly once', async () => {
    const { api, launchGameWithLocale } = createLocaleLaunchFixture()

    await withGameRunningHarness(api, { includeTerminateConfirmation: true }, async (harness) => {
      const result = await Promise.resolve(launchWithLocaleHandler(
        harness.game,
        harness.context,
        RESOLVED_RESOURCE_PATH,
      ))

      expect(result).toEqual({ ok: false, code: 'ALREADY_RUNNING' })
      expectRunningCheckForFixtureGame(harness)
      expect(harness.showTerminateConfirmDialog).toHaveBeenCalledTimes(1)
      expect(harness.showTerminateConfirmDialog).toHaveBeenCalledWith(harness.game)
      expect(harness.settingsSpy).not.toHaveBeenCalled()
      expect(launchGameWithLocale).not.toHaveBeenCalled()
      expectNoLaunchEffects(harness)
    })
  })
})
