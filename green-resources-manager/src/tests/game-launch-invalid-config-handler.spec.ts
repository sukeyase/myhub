import { describe, expect, it, vi } from 'vitest'
import { Game } from '../configs/resources/game.ts'
import { Software } from '../configs/resources/soft.ts'
import {
  INVALID_GAME_LAUNCH_CONFIG,
  type GameLaunchConfig,
} from '../types/gameLaunchConfig.ts'
import {
  launchExecutableHandler,
  launchWithLocaleHandler,
  type ActionHandler,
  type ActionHandlerContext,
} from '../utils/ResourceActionHandlers.ts'
import notify from '../utils/NotificationService.ts'
import saveManager from '../utils/SaveManager.ts'

type ElectronApi = NonNullable<Window['electronAPI']>
type LaunchApiFixture = Pick<ElectronApi, 'launchGame' | 'launchGameWithLocale'>

const RESOURCE_ID = 'game-launch-invalid-config-owned-fixture'
const RESOURCE_NAME = 'Invalid config fixture resource'
const RAW_RESOURCE_PATH = 'C:\\grm-owned-fixtures\\launch\\original.exe'
const RESOLVED_RESOURCE_PATH = 'C:\\grm-owned-fixtures\\mounted\\resolved.exe'
const LOCALE_EMULATOR_PATH = 'C:\\grm-owned-fixtures\\tools\\LEProc.exe'
const INITIAL_PLAY_COUNT = 6
const INITIAL_PLAY_TIME = 37
const INITIAL_VISITED_SESSIONS = [
  '2026-02-03T04:05:06.000Z',
  '2026-05-06T07:08:09.000Z',
]
const LAUNCH_TIME = '2026-10-07T08:09:10.000Z'

const INVALID_DIRECT_VERSION_CONFIG: unknown = {
  version: 2,
  mode: 'direct',
  extraArgs: ['--owned-direct-fixture'],
  workingDirectory: { mode: 'resource' },
}

const INVALID_TOOL_WITHOUT_ID_CONFIG: unknown = {
  version: 1,
  mode: 'tool',
  extraArgs: ['--owned-tool-fixture'],
  workingDirectory: { mode: 'resource' },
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

function createLaunchHarness() {
  const api = {
    launchGame: vi.fn<ElectronApi['launchGame']>(async () => ({
      success: true,
      pid: 901,
      windowTitles: ['Owned ordinary launch window'],
    })),
    launchGameWithLocale: vi.fn<ElectronApi['launchGameWithLocale']>(async () => ({
      success: true,
      pid: 902,
      windowTitles: ['Owned locale launch window'],
    })),
  } satisfies LaunchApiFixture
  const restoreElectronApi = installElectronApi(api)
  const updateResource = vi.fn<ActionHandlerContext['updateResource']>(async () => undefined)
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
  const loadSettings = vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
    game: { localeEmulatorPath: LOCALE_EMULATOR_PATH },
  })
  const loadGameLaunchToolsResult = vi.spyOn(saveManager, 'loadGameLaunchToolsResult').mockResolvedValue({
    ok: true,
    value: null,
  })
  const toast = vi.spyOn(notify, 'toast').mockImplementation(() => null)
  const date = vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(LAUNCH_TIME)

  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    date.mockRestore()
    toast.mockRestore()
    loadGameLaunchToolsResult.mockRestore()
    loadSettings.mockRestore()
    restoreElectronApi()
  }

  return {
    api,
    context,
    updateResource,
    addRunningResource,
    saveInitialPlayTime,
    closeDetail,
    loadSettings,
    loadGameLaunchToolsResult,
    toast,
    restore,
  }
}

type LaunchHarness = ReturnType<typeof createLaunchHarness>

function createHydratedInvalidGame(launchConfig: unknown): Game {
  return Game.fromJSON({
    id: RESOURCE_ID,
    resourceType: 'game',
    name: RESOURCE_NAME,
    resourcePath: RAW_RESOURCE_PATH,
    launchConfig,
    playCount: INITIAL_PLAY_COUNT,
    playTime: INITIAL_PLAY_TIME,
    visitedSessions: [...INITIAL_VISITED_SESSIONS],
  })
}

function createGameAtPath(resourcePath: string, launchConfig?: unknown): Game {
  return Game.fromJSON({
    id: RESOURCE_ID,
    resourceType: 'game',
    name: RESOURCE_NAME,
    resourcePath,
    ...(launchConfig === undefined ? {} : { launchConfig }),
    playCount: INITIAL_PLAY_COUNT,
    playTime: INITIAL_PLAY_TIME,
    visitedSessions: [...INITIAL_VISITED_SESSIONS],
  })
}

function serializeFixture(value: unknown): string {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) {
    throw new Error('Owned launch fixture must be JSON serializable')
  }
  return serialized
}

function snapshotGame(game: Game) {
  const visitedSessions = game.visitedSessions.value
  return {
    id: game.id.value,
    resourcePath: game.resourcePath.value,
    playCount: game.playCount.value,
    playTime: game.playTime.value,
    visitedSessions: Array.isArray(visitedSessions) ? [...visitedSessions] : visitedSessions,
    launchConfigJson: JSON.stringify(game.launchConfig.value),
  }
}

async function expectInvalidConfigBlocked(
  launchConfig: unknown,
  handler: ActionHandler,
): Promise<void> {
  const harness = createLaunchHarness()
  const game = createHydratedInvalidGame(launchConfig)
  try {
    expect(game.getLaunchConfigResult()).toEqual({
      ok: false,
      code: INVALID_GAME_LAUNCH_CONFIG,
    })
    const stateBefore = snapshotGame(game)
    expect(stateBefore.launchConfigJson).toBe(serializeFixture(launchConfig))

    const result = await handler(game, harness.context, RESOLVED_RESOURCE_PATH)
    const observations = {
      result,
      ordinaryLaunchCalls: harness.api.launchGame.mock.calls.length,
      localeLaunchCalls: harness.api.launchGameWithLocale.mock.calls.length,
      settingsReads: harness.loadSettings.mock.calls.length,
      toolReads: harness.loadGameLaunchToolsResult.mock.calls.length,
      resourceUpdates: harness.updateResource.mock.calls.length,
      runningRegistrations: harness.addRunningResource.mock.calls.length,
      initialPlayTimeSaves: harness.saveInitialPlayTime.mock.calls.length,
      detailCloses: harness.closeDetail.mock.calls.length,
      stateAfter: snapshotGame(game),
    }

    expect(observations).toEqual({
      result: { ok: false, code: INVALID_GAME_LAUNCH_CONFIG },
      ordinaryLaunchCalls: 0,
      localeLaunchCalls: 0,
      settingsReads: 0,
      toolReads: 0,
      resourceUpdates: 0,
      runningRegistrations: 0,
      initialPlayTimeSaves: 0,
      detailCloses: 0,
      stateAfter: stateBefore,
    })
  } finally {
    harness.restore()
  }
}

function createUnconfiguredGame(): Game {
  const game = new Game()
  game.id.value = RESOURCE_ID
  game.resourceType.value = 'game'
  game.name.value = RESOURCE_NAME
  game.resourcePath.value = RAW_RESOURCE_PATH
  game.playCount.value = INITIAL_PLAY_COUNT
  game.playTime.value = INITIAL_PLAY_TIME
  game.visitedSessions.value = [...INITIAL_VISITED_SESSIONS]
  return game
}

function createSoftware(): Software {
  const software = new Software()
  software.id.value = RESOURCE_ID
  software.resourceType.value = 'software'
  software.name.value = RESOURCE_NAME
  software.resourcePath.value = RAW_RESOURCE_PATH
  software.playCount.value = INITIAL_PLAY_COUNT
  software.playTime.value = INITIAL_PLAY_TIME
  software.visitedSessions.value = [...INITIAL_VISITED_SESSIONS]
  return software
}

function expectSuccessfulLaunchEffects(
  harness: LaunchHarness,
  expectedPid: number,
  expectedWindowTitle: string,
): void {
  expect(harness.updateResource).toHaveBeenCalledTimes(1)
  expect(harness.updateResource).toHaveBeenCalledWith(RESOURCE_ID, {
    visitedSessions: [...INITIAL_VISITED_SESSIONS, LAUNCH_TIME],
    playCount: INITIAL_PLAY_COUNT + 1,
  })
  expect(harness.addRunningResource).toHaveBeenCalledTimes(1)
  expect(harness.addRunningResource).toHaveBeenCalledWith({
    id: RESOURCE_ID,
    pid: expectedPid,
    windowTitles: [expectedWindowTitle],
    gameName: RESOURCE_NAME,
  })
  expect(harness.saveInitialPlayTime).toHaveBeenCalledTimes(1)
  expect(harness.saveInitialPlayTime).toHaveBeenCalledWith(RESOURCE_ID, INITIAL_PLAY_TIME)
  expect(harness.closeDetail).toHaveBeenCalledTimes(1)
  expect(harness.toast.mock.calls.some(([kind]) => kind === 'success')).toBe(true)
}

describe('game launch handlers reject invalid hydrated launch configurations', () => {
  it('GIC-01: blocks a hydrated direct configuration with an unsupported version in the ordinary handler', async () => {
    await expectInvalidConfigBlocked(INVALID_DIRECT_VERSION_CONFIG, launchExecutableHandler)
  })

  it('GIC-02: blocks a hydrated tool configuration without toolId in the ordinary handler', async () => {
    await expectInvalidConfigBlocked(INVALID_TOOL_WITHOUT_ID_CONFIG, launchExecutableHandler)
  })

  it('GIC-03: blocks a hydrated direct configuration with an unsupported version in the locale handler', async () => {
    await expectInvalidConfigBlocked(INVALID_DIRECT_VERSION_CONFIG, launchWithLocaleHandler)
  })

  it('GIC-04: blocks a hydrated tool configuration without toolId in the locale handler', async () => {
    await expectInvalidConfigBlocked(INVALID_TOOL_WITHOUT_ID_CONFIG, launchWithLocaleHandler)
  })

  it('requires engine configuration for a script anchor instead of sending the script to OS spawn', async () => {
    const harness = createLaunchHarness()
    const game = createGameAtPath(RAW_RESOURCE_PATH.replace(/original\.exe$/, 'startup.tjs'))
    const before = snapshotGame(game)
    try {
      await expect(Promise.resolve(launchExecutableHandler(game, harness.context, RESOLVED_RESOURCE_PATH.replace(/resolved\.exe$/, 'startup.tjs'))))
        .resolves.toEqual({ ok: false, code: 'GAME_LAUNCH_CONFIGURATION_REQUIRED' })
      expect(harness.api.launchGame).not.toHaveBeenCalled()
      expect(harness.updateResource).not.toHaveBeenCalled()
      expect(harness.addRunningResource).not.toHaveBeenCalled()
      expect(harness.saveInitialPlayTime).not.toHaveBeenCalled()
      expect(harness.closeDetail).not.toHaveBeenCalled()
      expect(snapshotGame(game)).toEqual(before)

      const directConfig: GameLaunchConfig = {
        version: 1,
        mode: 'direct',
        extraArgs: [],
        workingDirectory: { mode: 'resource' },
      }
      const directScriptGame = createGameAtPath(RAW_RESOURCE_PATH.replace(/original\.exe$/, 'data.xp3'), directConfig)
      expect(await launchExecutableHandler(
        directScriptGame,
        harness.context,
        RESOLVED_RESOURCE_PATH.replace(/resolved\.exe$/, 'data.xp3'),
      )).toEqual({ ok: false, code: 'GAME_LAUNCH_CONFIGURATION_REQUIRED' })
      expect(harness.api.launchGame).not.toHaveBeenCalled()
    } finally {
      harness.restore()
    }
  })

  it('requires a V1 tool draft to receive an explicit V2 entry before calling IPC', async () => {
    const harness = createLaunchHarness()
    const legacyTool: GameLaunchConfig = {
      version: 1,
      mode: 'tool',
      toolId: 'owned-launcher',
      extraArgs: ['--legacy'],
      workingDirectory: { mode: 'resource' },
    }
    const game = createGameAtPath(RAW_RESOURCE_PATH, legacyTool)
    const before = snapshotGame(game)
    try {
      expect(await launchExecutableHandler(game, harness.context, RESOLVED_RESOURCE_PATH))
        .toEqual({ ok: false, code: 'GAME_LAUNCH_ENTRY_REQUIRED' })
      expect(harness.api.launchGame).not.toHaveBeenCalled()
      expect(harness.updateResource).not.toHaveBeenCalled()
      expect(harness.addRunningResource).not.toHaveBeenCalled()
      expect(snapshotGame(game)).toEqual(before)
    } finally {
      harness.restore()
    }
  })

  it('passes an explicit V2 engine config through the ordinary launch API before committing stats', async () => {
    const harness = createLaunchHarness()
    harness.api.launchGame.mockResolvedValue({
      success: true,
      pid: 901,
      windowTitles: ['Owned ordinary launch window'],
      launchKind: 'engine',
      adapterId: 'krkrz-1.4.0r2',
    })
    const config: GameLaunchConfig = {
      version: 2,
      mode: 'tool',
      toolId: 'owned-krkr-profile',
      entry: { kind: 'directory', relativePath: 'project' },
      extraArgs: ['', '中文 参数', '&&'],
      workingDirectory: { mode: 'resource' },
    }
    const game = createGameAtPath(RAW_RESOURCE_PATH.replace(/original\.exe$/, 'startup.tjs'), config)
    try {
      await expect(Promise.resolve(launchExecutableHandler(
        game,
        harness.context,
        RESOLVED_RESOURCE_PATH.replace(/resolved\.exe$/, 'startup.tjs'),
      ))).resolves.toEqual({ ok: true, action: 'open' })

      expect(harness.api.launchGame).toHaveBeenCalledWith(
        RESOLVED_RESOURCE_PATH.replace(/resolved\.exe$/, 'startup.tjs'),
        RESOURCE_NAME,
        config,
      )
      expect(harness.api.launchGameWithLocale).not.toHaveBeenCalled()
      expectSuccessfulLaunchEffects(harness, 901, 'Owned ordinary launch window')
      expect(harness.toast).toHaveBeenCalledWith('success', '游戏引擎已启动', `${RESOURCE_NAME} 已交由引擎启动`)
      expect(game.resourcePath.value).toBe(RAW_RESOURCE_PATH.replace(/original\.exe$/, 'startup.tjs'))
      expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: config })
    } finally {
      harness.restore()
    }
  })

  it('keeps engine backend failures out of running and statistics state', async () => {
    const harness = createLaunchHarness()
    harness.api.launchGame.mockResolvedValue({ success: false, error: 'GAME_LAUNCH_ENTRY_NOT_FOUND' })
    const config: GameLaunchConfig = {
      version: 2,
      mode: 'tool',
      toolId: 'owned-krkr-profile',
      entry: { kind: 'directory', relativePath: 'project' },
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    }
    const game = createGameAtPath(RAW_RESOURCE_PATH.replace(/original\.exe$/, 'startup.tjs'), config)
    const before = snapshotGame(game)
    try {
      await expect(Promise.resolve(launchExecutableHandler(
        game,
        harness.context,
        RESOLVED_RESOURCE_PATH.replace(/resolved\.exe$/, 'startup.tjs'),
      ))).resolves.toEqual({ ok: false, code: 'GAME_LAUNCH_ENTRY_NOT_FOUND' })

      expect(harness.updateResource).not.toHaveBeenCalled()
      expect(harness.addRunningResource).not.toHaveBeenCalled()
      expect(harness.saveInitialPlayTime).not.toHaveBeenCalled()
      expect(harness.closeDetail).not.toHaveBeenCalled()
      expect(snapshotGame(game)).toEqual(before)
    } finally {
      harness.restore()
    }
  })

  it('shows the ONS root-path limit as an actionable ordinary Game failure without changing saved state', async () => {
    const harness = createLaunchHarness()
    harness.api.launchGame.mockResolvedValue({
      success: false,
      error: 'GAME_ENGINE_ROOT_PATH_UNSUPPORTED',
    })
    const config: GameLaunchConfig = {
      version: 2,
      mode: 'tool',
      toolId: 'owned-ons-profile',
      entry: { kind: 'directory', relativePath: 'project' },
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    }
    const game = createGameAtPath(RAW_RESOURCE_PATH, config)
    const before = snapshotGame(game)
    try {
      await expect(Promise.resolve(launchExecutableHandler(game, harness.context, RESOLVED_RESOURCE_PATH)))
        .resolves.toEqual({ ok: false, code: 'GAME_ENGINE_ROOT_PATH_UNSUPPORTED' })

      expect(harness.api.launchGame).toHaveBeenCalledTimes(1)
      expect(harness.api.launchGame).toHaveBeenCalledWith(RESOLVED_RESOURCE_PATH, RESOURCE_NAME, config)
      expect(harness.api.launchGameWithLocale).not.toHaveBeenCalled()
      expect(harness.loadSettings).not.toHaveBeenCalled()
      expect(harness.toast).toHaveBeenCalledWith(
        'error',
        '启动失败',
        '当前 ONS Yuri 0.7.6 适配器暂不支持此入口与工作目录的路径组合。请尝试使用资源目录，或较短的英文、数字本地路径。原配置已保留。',
      )
      expect(harness.updateResource).not.toHaveBeenCalled()
      expect(harness.addRunningResource).not.toHaveBeenCalled()
      expect(harness.saveInitialPlayTime).not.toHaveBeenCalled()
      expect(harness.closeDetail).not.toHaveBeenCalled()
      expect(snapshotGame(game)).toEqual(before)
    } finally {
      harness.restore()
    }
  })

  it('GIC-05: keeps an unconfigured Game on the ordinary legacy launch path', async () => {
    const harness = createLaunchHarness()
    const game = createUnconfiguredGame()
    try {
      await expect(Promise.resolve(launchExecutableHandler(game, harness.context, RESOLVED_RESOURCE_PATH))).resolves.toEqual({
        ok: true,
        action: 'open',
      })

      expect(harness.api.launchGame).toHaveBeenCalledTimes(1)
      expect(harness.api.launchGame).toHaveBeenCalledWith(RESOLVED_RESOURCE_PATH, RESOURCE_NAME)
      expect(harness.api.launchGameWithLocale).not.toHaveBeenCalled()
      expect(harness.loadSettings).not.toHaveBeenCalled()
      expect(harness.loadGameLaunchToolsResult).not.toHaveBeenCalled()
      expectSuccessfulLaunchEffects(harness, 901, 'Owned ordinary launch window')
      expect(game.id.value).toBe(RESOURCE_ID)
      expect(game.resourcePath.value).toBe(RAW_RESOURCE_PATH)
      expect(game.playTime.value).toBe(INITIAL_PLAY_TIME)
      expect(game.playCount.value).toBe(INITIAL_PLAY_COUNT)
      expect(game.visitedSessions.value).toEqual(INITIAL_VISITED_SESSIONS)
    } finally {
      harness.restore()
    }
  })

  it('GIC-06: keeps an unconfigured Game on the explicit locale legacy launch path', async () => {
    const harness = createLaunchHarness()
    const game = createUnconfiguredGame()
    try {
      await expect(Promise.resolve(launchWithLocaleHandler(game, harness.context, RESOLVED_RESOURCE_PATH))).resolves.toEqual({
        ok: true,
        action: 'open',
      })

      expect(harness.api.launchGameWithLocale).toHaveBeenCalledTimes(1)
      expect(harness.api.launchGameWithLocale).toHaveBeenCalledWith(
        LOCALE_EMULATOR_PATH,
        RESOLVED_RESOURCE_PATH,
        RESOURCE_NAME,
      )
      expect(harness.api.launchGame).not.toHaveBeenCalled()
      expect(harness.loadSettings).toHaveBeenCalledTimes(1)
      expect(harness.loadGameLaunchToolsResult).not.toHaveBeenCalled()
      expectSuccessfulLaunchEffects(harness, 902, 'Owned locale launch window')
      expect(game.id.value).toBe(RESOURCE_ID)
      expect(game.resourcePath.value).toBe(RAW_RESOURCE_PATH)
      expect(game.playTime.value).toBe(INITIAL_PLAY_TIME)
      expect(game.playCount.value).toBe(INITIAL_PLAY_COUNT)
      expect(game.visitedSessions.value).toEqual(INITIAL_VISITED_SESSIONS)
    } finally {
      harness.restore()
    }
  })

  it('GIC-07: keeps Software on the ordinary legacy launch path', async () => {
    const harness = createLaunchHarness()
    const software = createSoftware()
    try {
      await expect(Promise.resolve(launchExecutableHandler(software, harness.context, RESOLVED_RESOURCE_PATH))).resolves.toEqual({
        ok: true,
        action: 'open',
      })

      expect(harness.api.launchGame).toHaveBeenCalledTimes(1)
      expect(harness.api.launchGame).toHaveBeenCalledWith(RESOLVED_RESOURCE_PATH, RESOURCE_NAME)
      expect(harness.api.launchGameWithLocale).not.toHaveBeenCalled()
      expect(harness.loadSettings).not.toHaveBeenCalled()
      expect(harness.loadGameLaunchToolsResult).not.toHaveBeenCalled()
      expectSuccessfulLaunchEffects(harness, 901, 'Owned ordinary launch window')
      expect(software.id.value).toBe(RESOURCE_ID)
      expect(software.resourcePath.value).toBe(RAW_RESOURCE_PATH)
      expect(software.playTime.value).toBe(INITIAL_PLAY_TIME)
      expect(software.playCount.value).toBe(INITIAL_PLAY_COUNT)
      expect(software.visitedSessions.value).toEqual(INITIAL_VISITED_SESSIONS)
    } finally {
      harness.restore()
    }
  })
})
