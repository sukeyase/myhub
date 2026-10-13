import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createApp, defineComponent, h, ref } from 'vue'
import { useGameScreenshot } from '../../composables/game/useGameScreenshot'
import notify from '../../utils/NotificationService.ts'
import saveManager from '../../utils/SaveManager.ts'

const SCREENSHOT_NOTIFICATION_DELAY_MS = 100
const VUE_RENDERER_BOOTSTRAP_DELAY_MS = 3_000
const FIXED_NOW = 1_700_000_000_000
const GAME_ID = 'owned-game-screenshot-lifecycle'
const GAME_NAME = 'Owned Screenshot Fixture'
const WINDOW_TITLE = 'Owned screenshot fixture window'
const GAME_START_TIME = 1_699_999_000_000
const SCREENSHOT_DIRECTORY = 'C:/codex-owned-fixtures/game-screenshots'
const SCREENSHOT_FILEPATH = SCREENSHOT_DIRECTORY + '/owned-capture.png'

type ScreenshotApiResult =
  | {
      success: true
      filepath: string
      windowName: string
      gameId: string
      matchedGame: boolean
      gameFolder: string
    }
  | {
      success: false
      error: string
    }

type ScreenshotSettings = Awaited<ReturnType<typeof saveManager.loadSettings>>

const SUCCESS_RESULT: ScreenshotApiResult = {
  success: true,
  filepath: SCREENSHOT_FILEPATH,
  windowName: WINDOW_TITLE,
  gameId: GAME_ID,
  matchedGame: true,
  gameFolder: SCREENSHOT_DIRECTORY,
}

const RendererBootstrapFixture = defineComponent({
  name: 'GameScreenshotRendererBootstrapFixture',
  render: () => h('div', { 'data-owned-renderer-bootstrap': '' }),
})

function createSettings(overrides: Partial<ScreenshotSettings> = {}): ScreenshotSettings {
  return {
    screenshotLocation: 'custom',
    screenshotsPath: SCREENSHOT_DIRECTORY,
    screenshotFormat: 'png',
    screenshotQuality: 87,
    screenshotNotification: true,
    autoOpenScreenshotFolder: true,
    smartWindowDetection: true,
    screenshotKey: 'Ctrl+F12',
    ...overrides,
  } as ScreenshotSettings
}

function createOwnedElectronApi() {
  return {
    ensureDirectory: vi.fn(async (_path: string) => ({ success: true })),
    takeScreenshot: vi.fn(async (
      _path: string,
      _format: string,
      _quality: number,
      _runningGames: Record<string, unknown>,
    ): Promise<ScreenshotApiResult> => SUCCESS_RESULT),
    openFolder: vi.fn(async (_path: string) => ({ success: true })),
    showNotification: vi.fn(),
  }
}

type OwnedElectronApi = ReturnType<typeof createOwnedElectronApi>

type MountedScreenshotHost = {
  wrapper: VueWrapper
  host: HTMLDivElement
  screenshotTasks: Promise<void>[]
  mounted: boolean
}

type AudioFixture = {
  construct: ReturnType<typeof vi.fn>
  play: ReturnType<typeof vi.fn>
  instances: Array<{ source: string; volume: number }>
}

let electronApi: OwnedElectronApi | null = null
let audioFixture: AudioFixture | null = null
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousAudioDescriptor: PropertyDescriptor | undefined

const mountedHosts: MountedScreenshotHost[] = []
const ownedScreenshotTasks: Promise<void>[] = []
const ownedDeferredReleases: Array<() => void> = []

function getElectronApi(): OwnedElectronApi {
  if (!electronApi) throw new Error('The owned in-memory screenshot API is not installed')
  return electronApi
}

function getAudioFixture(): AudioFixture {
  if (!audioFixture) throw new Error('The owned fake Audio fixture is not installed')
  return audioFixture
}

function restoreOwnedProperty(
  target: object,
  property: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, property, descriptor)
  } else if (!Reflect.deleteProperty(target, property)) {
    throw new Error('Could not remove the owned property: ' + String(property))
  }
}

function createOwnedDeferred<T>(fallbackValue: T): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
} {
  let settled = false
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let rejectPromise!: (reason?: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason: unknown) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }

  ownedDeferredReleases.push(() => resolve(fallbackValue))
  return { promise, resolve, reject }
}

function createRunningGames() {
  return new Map([
    [
      GAME_ID,
      {
        id: GAME_ID,
        pid: 4_281,
        windowTitles: [WINDOW_TITLE],
        gameName: GAME_NAME,
        startTime: GAME_START_TIME,
      },
    ],
  ])
}

function mountScreenshotHost(onScreenshotSuccess = vi.fn()): MountedScreenshotHost {
  const host = document.createElement('div')
  host.dataset.testOwner = 'game-screenshot-lifecycle-stage-a'
  document.body.append(host)

  const screenshotTasks: Promise<void>[] = []
  const runningGames = createRunningGames()
  const Host = defineComponent({
    name: 'GameScreenshotLifecycleHost',
    setup() {
      const screenshot = useGameScreenshot(
        ref(true),
        () => runningGames,
        onScreenshotSuccess,
      )

      const handleTakeScreenshot = () => {
        const task = screenshot.takeScreenshot()
        screenshotTasks.push(task)
        ownedScreenshotTasks.push(task)
      }

      return () => h(
        'button',
        {
          type: 'button',
          'data-action': 'take-screenshot',
          onClick: handleTakeScreenshot,
        },
        'Take screenshot',
      )
    },
  })

  try {
    const wrapper = mount(Host, { attachTo: host })
    const owner = { wrapper, host, screenshotTasks, mounted: true }
    mountedHosts.push(owner)
    return owner
  } catch (error) {
    host.remove()
    throw error
  }
}

async function clickScreenshot(owner: MountedScreenshotHost): Promise<{ task: Promise<void> }> {
  await owner.wrapper.get('[data-action="take-screenshot"]').trigger('click')
  await flushPromises()
  const task = owner.screenshotTasks[owner.screenshotTasks.length - 1]
  if (!task) throw new Error('The public screenshot button did not capture its returned task')
  return { task }
}

function unmountScreenshotHost(owner: MountedScreenshotHost): void {
  if (!owner.mounted) return
  const root = owner.wrapper.element
  owner.wrapper.unmount()
  owner.mounted = false
  expect(root.isConnected, 'unmounting the public Vue host must detach its rendered root').toBe(false)
}

function installOwnedAudio(): void {
  const construct = vi.fn()
  const play = vi.fn(async () => undefined)
  const instances: Array<{ source: string; volume: number }> = []

  class OwnedAudio {
    volume = 0

    constructor(readonly source: string) {
      construct(source)
      instances.push(this)
    }

    play = play
  }

  Object.defineProperty(globalThis, 'Audio', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: OwnedAudio,
  })
  audioFixture = { construct, play, instances }
}

beforeAll(async () => {
  const host = document.createElement('div')
  const inner = document.createElement('div')
  host.dataset.testOwner = 'game-screenshot-lifecycle-renderer-bootstrap'
  host.append(inner)
  document.body.append(host)

  let bootstrapApp: ReturnType<typeof createApp> | null = null
  try {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    bootstrapApp = createApp(RendererBootstrapFixture)
    bootstrapApp.mount(inner)

    const root = inner.firstElementChild
    expect(root?.getAttribute('data-owned-renderer-bootstrap')).toBe('')
    const bootstrapTimers = vi.getTimerCount()
    if (bootstrapTimers > 0) {
      expect(bootstrapTimers, 'the isolated first-mount fixture may own only its observed timer').toBe(1)
      await vi.advanceTimersByTimeAsync(VUE_RENDERER_BOOTSTRAP_DELAY_MS)
      await flushPromises()
    }
    expect(vi.getTimerCount(), 'the bootstrap fixture must settle before screenshot timers are observed').toBe(0)
  } finally {
    if (bootstrapApp) bootstrapApp.unmount()
    host.remove()
    if (vi.isFakeTimers()) {
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  }
})

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousAudioDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Audio')
  if (previousElectronApiDescriptor && !previousElectronApiDescriptor.configurable) {
    throw new Error('The existing electronAPI property cannot be safely replaced by an owned fixture')
  }
  if (previousAudioDescriptor && !previousAudioDescriptor.configurable) {
    throw new Error('The existing Audio property cannot be safely replaced by an owned fixture')
  }

  electronApi = createOwnedElectronApi()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: electronApi,
  })
  installOwnedAudio()

  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue(createSettings())
  vi.spyOn(notify, 'toast').mockImplementation(() => null)
  vi.spyOn(notify, 'native').mockImplementation(() => false)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.spyOn(Date, 'now').mockReturnValue(FIXED_NOW)
  expect(vi.getTimerCount(), 'each screenshot case starts with an empty owned timer queue').toBe(0)
})

afterEach(async () => {
  const cleanupFailures: unknown[] = []
  const cleanup = (action: () => void) => {
    try {
      action()
    } catch (error) {
      cleanupFailures.push(error)
    }
  }

  for (const owner of mountedHosts.splice(0).reverse()) {
    cleanup(() => unmountScreenshotHost(owner))
    cleanup(() => owner.host.remove())
  }

  for (const release of ownedDeferredReleases.splice(0)) cleanup(release)

  const settledTasks = await Promise.allSettled(ownedScreenshotTasks.splice(0))
  for (const result of settledTasks) {
    if (result.status === 'rejected') {
      cleanup(() => {
        throw result.reason
      })
    }
  }

  try {
    await flushPromises()
  } catch (error) {
    cleanupFailures.push(error)
  }

  if (vi.isFakeTimers()) cleanup(() => vi.clearAllTimers())
  cleanup(() => restoreOwnedProperty(window, 'electronAPI', previousElectronApiDescriptor))
  cleanup(() => restoreOwnedProperty(globalThis, 'Audio', previousAudioDescriptor))
  cleanup(() => vi.restoreAllMocks())
  if (vi.isFakeTimers()) cleanup(() => vi.useRealTimers())

  electronApi = null
  audioFixture = null
  previousElectronApiDescriptor = undefined
  previousAudioDescriptor = undefined

  if (cleanupFailures.length > 0) {
    const messages = cleanupFailures.map(error => error instanceof Error ? error.message : String(error))
    throw new Error('Owned screenshot fixture cleanup failed: ' + messages.join(' | '))
  }
})

describe('game screenshot lifecycle after Vue owner unmount', () => {
  it('sends one serialized screenshot request and publishes success while its owner is mounted', async () => {
    const api = getElectronApi()
    const screenshotGate = createOwnedDeferred(SUCCESS_RESULT)
    api.takeScreenshot.mockImplementation(() => screenshotGate.promise)
    const onScreenshotSuccess = vi.fn()
    const host = mountScreenshotHost(onScreenshotSuccess)

    const { task: firstTask } = await clickScreenshot(host)
    expect(api.takeScreenshot).toHaveBeenCalledTimes(1)

    const { task: secondTask } = await clickScreenshot(host)
    await secondTask
    expect(api.takeScreenshot, 'a repeated public click must not start a second pending capture').toHaveBeenCalledTimes(1)

    screenshotGate.resolve(SUCCESS_RESULT)
    await firstTask
    await vi.advanceTimersByTimeAsync(SCREENSHOT_NOTIFICATION_DELAY_MS)
    await flushPromises()

    expect(api.ensureDirectory).toHaveBeenCalledWith(SCREENSHOT_DIRECTORY)
    expect(api.takeScreenshot).toHaveBeenCalledWith(
      SCREENSHOT_DIRECTORY,
      'png',
      87,
      {
        [GAME_ID]: {
          id: GAME_ID,
          pid: 4_281,
          windowTitles: [WINDOW_TITLE],
          gameName: GAME_NAME,
          startTime: GAME_START_TIME,
        },
      },
    )
    expect(onScreenshotSuccess).toHaveBeenCalledTimes(1)
    expect(onScreenshotSuccess).toHaveBeenCalledWith({
      gameId: GAME_ID,
      filepath: SCREENSHOT_FILEPATH,
    })
    expect(getAudioFixture().construct).toHaveBeenCalledWith('./camera.mp3')
    expect(getAudioFixture().instances).toHaveLength(1)
    expect(getAudioFixture().instances[0]?.volume).toBe(1)
    expect(getAudioFixture().play).toHaveBeenCalledTimes(1)
    expect(notify.toast).toHaveBeenCalledTimes(1)
    expect(notify.toast).toHaveBeenCalledWith(
      'success',
      '截图成功',
      '截图已保存为: ' + SCREENSHOT_FILEPATH
        + '\n游戏文件夹: ' + SCREENSHOT_DIRECTORY
        + '\n窗口: ' + WINDOW_TITLE,
    )
    expect(notify.native).not.toHaveBeenCalled()
    expect(api.openFolder).toHaveBeenCalledTimes(1)
    expect(api.openFolder).toHaveBeenCalledWith(SCREENSHOT_FILEPATH)
  })

  it('does not start screenshot work when settings resolve after the Vue owner unmounts', async () => {
    const api = getElectronApi()
    const settingsGate = createOwnedDeferred(createSettings())
    vi.mocked(saveManager.loadSettings).mockImplementation(() => settingsGate.promise)
    const onScreenshotSuccess = vi.fn()
    const host = mountScreenshotHost(onScreenshotSuccess)

    const { task: pendingTask } = await clickScreenshot(host)
    expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
    expect(api.ensureDirectory).not.toHaveBeenCalled()
    unmountScreenshotHost(host)

    settingsGate.resolve(createSettings())
    await pendingTask
    await vi.advanceTimersByTimeAsync(SCREENSHOT_NOTIFICATION_DELAY_MS)
    await flushPromises()

    expect(api.ensureDirectory).not.toHaveBeenCalled()
    expect(api.takeScreenshot).not.toHaveBeenCalled()
    expect(onScreenshotSuccess).not.toHaveBeenCalled()
    expect(getAudioFixture().play).not.toHaveBeenCalled()
    expect(notify.toast).not.toHaveBeenCalled()
    expect(notify.native).not.toHaveBeenCalled()
    expect(api.openFolder).not.toHaveBeenCalled()
  })

  it('does not publish a held screenshot result after the Vue owner unmounts', async () => {
    const api = getElectronApi()
    const screenshotGate = createOwnedDeferred(SUCCESS_RESULT)
    api.takeScreenshot.mockImplementation(() => screenshotGate.promise)
    const onScreenshotSuccess = vi.fn()
    const host = mountScreenshotHost(onScreenshotSuccess)

    const { task: pendingTask } = await clickScreenshot(host)
    expect(api.takeScreenshot).toHaveBeenCalledTimes(1)
    unmountScreenshotHost(host)

    screenshotGate.resolve(SUCCESS_RESULT)
    await pendingTask
    await vi.advanceTimersByTimeAsync(SCREENSHOT_NOTIFICATION_DELAY_MS)
    await flushPromises()

    expect(api.takeScreenshot).toHaveBeenCalledTimes(1)
    expect(onScreenshotSuccess).not.toHaveBeenCalled()
    expect(getAudioFixture().play).not.toHaveBeenCalled()
    expect(notify.toast).not.toHaveBeenCalled()
    expect(notify.native).not.toHaveBeenCalled()
    expect(api.openFolder).not.toHaveBeenCalled()
  })

  it('cancels the pending success toast when the Vue owner unmounts during its delay', async () => {
    const api = getElectronApi()
    vi.mocked(saveManager.loadSettings).mockResolvedValue(createSettings({
      autoOpenScreenshotFolder: false,
    }))
    const onScreenshotSuccess = vi.fn()
    const host = mountScreenshotHost(onScreenshotSuccess)

    const { task: completedTask } = await clickScreenshot(host)
    await completedTask
    expect(onScreenshotSuccess).toHaveBeenCalledTimes(1)
    expect(notify.toast).not.toHaveBeenCalled()
    expect(vi.getTimerCount(), 'the active success path should own only its 100ms toast timer').toBe(1)

    unmountScreenshotHost(host)
    await vi.advanceTimersByTimeAsync(SCREENSHOT_NOTIFICATION_DELAY_MS)
    await flushPromises()

    expect(onScreenshotSuccess).toHaveBeenCalledTimes(1)
    expect(notify.toast).not.toHaveBeenCalled()
    expect(notify.native).not.toHaveBeenCalled()
    expect(api.openFolder).not.toHaveBeenCalled()
  })

  it('settles a held screenshot rejection after unmount without late effects or an unhandled rejection', async () => {
    const api = getElectronApi()
    const screenshotGate = createOwnedDeferred(SUCCESS_RESULT)
    api.takeScreenshot.mockImplementation(() => screenshotGate.promise)
    const onScreenshotSuccess = vi.fn()
    const host = mountScreenshotHost(onScreenshotSuccess)

    const { task: pendingTask } = await clickScreenshot(host)
    expect(api.takeScreenshot).toHaveBeenCalledTimes(1)
    unmountScreenshotHost(host)

    screenshotGate.reject(new Error('owned synthetic screenshot failure'))
    await expect(pendingTask).resolves.toBeUndefined()
    await flushPromises()
    expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(SCREENSHOT_NOTIFICATION_DELAY_MS)
    await flushPromises()

    expect(notify.toast).not.toHaveBeenCalled()
    expect(notify.native).not.toHaveBeenCalled()
    expect(onScreenshotSuccess).not.toHaveBeenCalled()
    expect(getAudioFixture().play).not.toHaveBeenCalled()
    expect(api.openFolder).not.toHaveBeenCalled()
  })
})
