import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive, ref, toRaw } from 'vue'

import GameSettings from '../../components/settings/GameSettings.vue'
import { useGameScreenshot } from '../../composables/game/useGameScreenshot'
import FunSlider from '../../fun-ui/basic/Slider/FunSlider.vue'
import FunSwitch from '../../fun-ui/basic/Switch/FunSwitch.vue'
import type { GameLaunchToolsV1 } from '../../types/gameLaunchTools'
import notificationService from '../../utils/NotificationService'
import saveManager from '../../utils/SaveManager.ts'

type SettingsState = {
  screenshotKey: string
  screenshotLocation: string
  screenshotsPath: string
  screenshotFormat: string
  screenshotQuality: number
  screenshotNotification: boolean
  autoOpenScreenshotFolder: boolean
  smartWindowDetection: boolean
  useBuiltInFlashPlayer: boolean
  customFlashPlayerPath: string
  game: {
    localeEmulatorPath: string
    launchTools: GameLaunchToolsV1
  }
}

type SettingsUpdate = { key: string; value: unknown }
type GameAction = { type: string }
type NotificationMethod = 'success' | 'error' | 'warning' | 'info'
type NotificationCall = { method: NotificationMethod; args: unknown[] }
type Settlement<T> =
  | { status: 'pending' }
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; message: string }
type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
  settle(): void
}
type SettlementObserver<T> = { read(): Settlement<T> }
type HostSnapshot = {
  settings: SettingsState
  updates: SettingsUpdate[]
  actions: GameAction[]
  launchToolsSaveCalls: unknown[][]
}
type MountedGameHost = {
  root: HTMLDivElement
  wrapper: VueWrapper
  settings: SettingsState
  parentUpdates: SettingsUpdate[]
  actions: GameAction[]
  saveLaunchTools: ReturnType<typeof vi.fn>
  unmount(): void
}
type LateOutcome =
  | { kind: 'resolve'; value: string | null }
  | { kind: 'reject'; error: Error }

const ownedHosts = new Set<MountedGameHost>()
const ownedDeferredReleases = new Set<() => void>()
const notificationCalls: NotificationCall[] = []
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let electronApiDescriptorCaptured = false

function cloneSnapshot<T>(value: T): T {
  const serialized = JSON.stringify(toRaw(value))
  if (serialized === undefined) throw new Error('Expected a serializable owned fixture snapshot')
  return JSON.parse(serialized) as T
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function createDeferred<T>(fallback: T): Deferred<T> {
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let rejectPromise!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  let release!: () => void
  const forget = () => ownedDeferredReleases.delete(release)
  const deferred: Deferred<T> = {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
      forget()
    },
    reject(reason) {
      if (settled) return
      settled = true
      rejectPromise(reason)
      forget()
    },
    settle() {
      if (settled) return
      settled = true
      resolvePromise(fallback)
      forget()
    },
  }
  release = () => deferred.settle()
  ownedDeferredReleases.add(release)
  void promise.then(forget, forget)
  return deferred
}

function observeSettlement<T>(promise: Promise<T>): SettlementObserver<T> {
  let state: Settlement<T> = { status: 'pending' }
  void promise.then(
    value => { state = { status: 'fulfilled', value } },
    error => { state = { status: 'rejected', message: errorMessage(error) } },
  )
  return { read: () => state }
}

async function drainPromises(): Promise<void> {
  for (let pass = 0; pass < 6; pass += 1) {
    await flushPromises()
    await nextTick()
  }
}

async function releaseAndDrainOwnedDeferreds(): Promise<void> {
  for (let pass = 0; pass < 3; pass += 1) {
    const releases = Array.from(ownedDeferredReleases)
    if (releases.length === 0) return
    for (const release of releases) release()
    await drainPromises()
  }
  if (ownedDeferredReleases.size > 0) {
    throw new Error('Owned deferred cleanup did not settle within its fixed bound')
  }
}

function createSettings(hostId: string): SettingsState {
  return {
    screenshotKey: 'Ctrl+F12',
    screenshotLocation: 'default',
    screenshotsPath: '',
    screenshotFormat: 'png',
    screenshotQuality: 84,
    screenshotNotification: true,
    autoOpenScreenshotFolder: false,
    smartWindowDetection: false,
    useBuiltInFlashPlayer: true,
    customFlashPlayerPath: '',
    game: {
      localeEmulatorPath: '',
      launchTools: {
        version: 1,
        profiles: [{
          id: 'synthetic-' + hostId,
          label: 'Synthetic launcher ' + hostId,
          kind: 'custom',
          executablePath: 'S:/synthetic-tools/' + hostId + '/launcher.exe',
        }],
      },
    },
  }
}

function createElectronApi(
  browseOutcomes: Array<Deferred<string | null>>,
  detectOutcomes: Array<Deferred<string | null>>,
) {
  const browseQueue = [...browseOutcomes]
  const detectQueue = [...detectOutcomes]
  return {
    selectExecutableFile: vi.fn((): Promise<string | null> =>
      browseQueue.shift()?.promise ?? Promise.resolve(null)),
    detectLocaleEmulator: vi.fn((): Promise<string | null> =>
      detectQueue.shift()?.promise ?? Promise.resolve(null)),
  }
}

type ElectronApiFixture = ReturnType<typeof createElectronApi>

function installElectronApi(api: ElectronApiFixture): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function recordNotification(method: NotificationMethod, args: unknown[]): null {
  notificationCalls.push({ method, args: cloneSnapshot(args) })
  return null
}

function installNotificationSpies(): void {
  vi.spyOn(notificationService, 'success')
    .mockImplementation((...args) => recordNotification('success', args))
  vi.spyOn(notificationService, 'error')
    .mockImplementation((...args) => recordNotification('error', args))
  vi.spyOn(notificationService, 'warning')
    .mockImplementation((...args) => recordNotification('warning', args))
  vi.spyOn(notificationService, 'info')
    .mockImplementation((...args) => recordNotification('info', args))
}

function mountGameSettingsHost(hostId: string): MountedGameHost {
  const root = document.createElement('div')
  root.dataset.fixtureHost = hostId
  document.body.appendChild(root)

  const settings = reactive(createSettings(hostId)) as SettingsState
  const parentUpdates: SettingsUpdate[] = []
  const actions: GameAction[] = []
  const saveLaunchTools = vi.fn(async (
    _registry: unknown,
    _options?: { replaceInvalidRegistry?: boolean },
  ): Promise<boolean> => true)

  const Host = defineComponent({
    name: 'GameLocaleSettingsTestHost',
    setup() {
      const handleSettingsUpdate = (update: SettingsUpdate) => {
        parentUpdates.push(cloneSnapshot(update))
        const keys = update.key.split('.')
        const rootSettings = settings as unknown as Record<string, unknown>
        if (keys.length === 1) {
          rootSettings[keys[0]] = update.value
        } else if (keys.length === 2) {
          if (rootSettings[keys[0]] === null || typeof rootSettings[keys[0]] !== 'object') {
            rootSettings[keys[0]] = {}
          }
          const group = rootSettings[keys[0]]
          if (typeof group === 'object' && group !== null) {
            (group as Record<string, unknown>)[keys[1]] = update.value
          }
        }
      }
      const handleAction = (action: GameAction) => {
        actions.push(cloneSnapshot(action))
      }

      return () => h(GameSettings, {
        settings,
        saveLaunchTools,
        'onUpdate:settings': handleSettingsUpdate,
        onAction: handleAction,
      })
    },
  })

  let wrapper: VueWrapper
  try {
    wrapper = mount(Host, {
      attachTo: root,
      global: { components: { 'fun-slider': FunSlider, 'fun-switch': FunSwitch } },
    })
  } catch (error) {
    root.remove()
    throw error
  }
  let closed = false
  let host!: MountedGameHost
  host = {
    root,
    wrapper,
    settings,
    parentUpdates,
    actions,
    saveLaunchTools,
    unmount() {
      if (closed) return
      closed = true
      try {
        wrapper.unmount()
      } finally {
        root.remove()
        ownedHosts.delete(host)
      }
    },
  }
  ownedHosts.add(host)
  return host
}

function snapshotHost(host: MountedGameHost): HostSnapshot {
  return cloneSnapshot({
    settings: toRaw(host.settings),
    updates: host.parentUpdates,
    actions: host.actions,
    launchToolsSaveCalls: host.saveLaunchTools.mock.calls,
  })
}

function localeButton(host: MountedGameHost, selector: '.btn-browse' | '.btn-detect'): HTMLButtonElement {
  const button = host.root.querySelector<HTMLButtonElement>(selector)
  if (!button || !host.root.contains(button)) {
    throw new Error('Expected the real GameSettings button: ' + selector)
  }
  return button
}

async function clickLocaleButton(
  host: MountedGameHost,
  selector: '.btn-browse' | '.btn-detect',
): Promise<HTMLButtonElement> {
  const button = localeButton(host, selector)
  if (!button.isConnected) throw new Error('Expected the GameSettings button to be connected')
  button.click()
  await drainPromises()
  return button
}

function notificationSnapshot(): NotificationCall[] {
  return cloneSnapshot(notificationCalls)
}

function expectedNotification(
  method: NotificationMethod,
  title: string,
  message: string,
): NotificationCall {
  return { method, args: [title, message] }
}

function expectSuccessfulUpdate(
  before: HostSnapshot,
  host: MountedGameHost,
  path: string,
): void {
  const expected = cloneSnapshot(before)
  expected.settings.game.localeEmulatorPath = path
  expected.updates.push({ key: 'game.localeEmulatorPath', value: path })
  expected.actions.push({ type: 'save-settings' })
  expect(snapshotHost(host)).toEqual(expected)
}

function settleLateOutcome(gate: Deferred<string | null>, outcome: LateOutcome): void {
  if (outcome.kind === 'reject') gate.reject(outcome.error)
  else gate.resolve(outcome.value)
}

async function runBrowseUnmountScenario(outcome: LateOutcome): Promise<void> {
  const notificationStartA = notificationCalls.length
  const gateA = createDeferred<string | null>(null)
  const gateB = createDeferred<string | null>(null)
  const observerA = observeSettlement(gateA.promise)
  const observerB = observeSettlement(gateB.promise)
  const api = createElectronApi([gateA, gateB], [])
  installElectronApi(api)

  let hostA: MountedGameHost | undefined
  let hostB: MountedGameHost | undefined
  let buttonA: HTMLButtonElement | undefined
  let buttonB: HTMLButtonElement | undefined
  try {
    hostA = mountGameSettingsHost('browse-A')
    const beforeA = snapshotHost(hostA)
    buttonA = await clickLocaleButton(hostA, '.btn-browse')
    expect(api.selectExecutableFile).toHaveBeenCalledTimes(1)
    expect(observerA.read()).toEqual({ status: 'pending' })
    expect(notificationCalls.slice(notificationStartA)).toEqual([])

    hostA.unmount()
    expect(buttonA.isConnected).toBe(false)
    expect(snapshotHost(hostA)).toEqual(beforeA)
    const afterUnmountA = snapshotHost(hostA)

    hostB = mountGameSettingsHost('browse-B')
    const beforeB = snapshotHost(hostB)
    buttonB = await clickLocaleButton(hostB, '.btn-browse')
    expect(api.selectExecutableFile).toHaveBeenCalledTimes(2)
    expect(observerB.read()).toEqual({ status: 'pending' })
    const noticeStartB = notificationCalls.length

    const pathB = 'S:/synthetic-game-B/LEProc.exe'
    gateB.resolve(pathB)
    await drainPromises()
    expect(observerB.read()).toEqual({ status: 'fulfilled', value: pathB })
    expectSuccessfulUpdate(beforeB, hostB, pathB)
    expect(notificationCalls.slice(noticeStartB)).toEqual([
      expectedNotification('success', '转区工具已设置', pathB),
    ])
    expect(buttonB.isConnected).toBe(true)

    const afterSuccessfulB = snapshotHost(hostB)
    const noticesAfterSuccessfulB = notificationSnapshot()
    settleLateOutcome(gateA, outcome)
    await drainPromises()

    if (outcome.kind === 'reject') {
      expect(observerA.read()).toEqual({ status: 'rejected', message: outcome.error.message })
    } else {
      expect(observerA.read()).toEqual({ status: 'fulfilled', value: outcome.value })
    }
    expect(api.selectExecutableFile).toHaveBeenCalledTimes(2)
    expect(snapshotHost(hostA)).toEqual(afterUnmountA)
    expect(snapshotHost(hostB)).toEqual(afterSuccessfulB)
    expect(notificationSnapshot()).toEqual(noticesAfterSuccessfulB)
    expect(buttonA.isConnected).toBe(false)
    expect(buttonB.isConnected).toBe(true)
  } finally {
    try {
      hostA?.unmount()
    } finally {
      try {
        hostB?.unmount()
      } finally {
        await releaseAndDrainOwnedDeferreds()
      }
    }
  }
}

async function runDetectUnmountScenario(outcome: LateOutcome): Promise<void> {
  const notificationStartA = notificationCalls.length
  const gateA = createDeferred<string | null>(null)
  const gateB = createDeferred<string | null>(null)
  const observerA = observeSettlement(gateA.promise)
  const observerB = observeSettlement(gateB.promise)
  const api = createElectronApi([], [gateA, gateB])
  installElectronApi(api)

  let hostA: MountedGameHost | undefined
  let hostB: MountedGameHost | undefined
  let buttonA: HTMLButtonElement | undefined
  let buttonB: HTMLButtonElement | undefined
  try {
    hostA = mountGameSettingsHost('detect-A')
    const beforeA = snapshotHost(hostA)
    buttonA = await clickLocaleButton(hostA, '.btn-detect')
    expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(1)
    expect(observerA.read()).toEqual({ status: 'pending' })
    expect(notificationCalls.slice(notificationStartA)).toEqual([])

    hostA.unmount()
    expect(buttonA.isConnected).toBe(false)
    expect(snapshotHost(hostA)).toEqual(beforeA)
    const afterUnmountA = snapshotHost(hostA)

    hostB = mountGameSettingsHost('detect-B')
    const beforeB = snapshotHost(hostB)
    buttonB = await clickLocaleButton(hostB, '.btn-detect')
    expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(2)
    expect(observerB.read()).toEqual({ status: 'pending' })
    const noticeStartB = notificationCalls.length

    const pathB = 'S:/synthetic-game-B/LEProc.exe'
    gateB.resolve(pathB)
    await drainPromises()
    expect(observerB.read()).toEqual({ status: 'fulfilled', value: pathB })
    expectSuccessfulUpdate(beforeB, hostB, pathB)
    expect(notificationCalls.slice(noticeStartB)).toEqual([
      expectedNotification('success', '已识别转区工具', pathB),
    ])
    expect(buttonB.isConnected).toBe(true)

    const afterSuccessfulB = snapshotHost(hostB)
    const noticesAfterSuccessfulB = notificationSnapshot()
    settleLateOutcome(gateA, outcome)
    await drainPromises()

    if (outcome.kind === 'reject') {
      expect(observerA.read()).toEqual({ status: 'rejected', message: outcome.error.message })
    } else {
      expect(observerA.read()).toEqual({ status: 'fulfilled', value: outcome.value })
    }
    expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(2)
    expect(snapshotHost(hostA)).toEqual(afterUnmountA)
    expect(snapshotHost(hostB)).toEqual(afterSuccessfulB)
    expect(notificationSnapshot()).toEqual(noticesAfterSuccessfulB)
    expect(buttonA.isConnected).toBe(false)
    expect(buttonB.isConnected).toBe(true)
  } finally {
    try {
      hostA?.unmount()
    } finally {
      try {
        hostB?.unmount()
      } finally {
        await releaseAndDrainOwnedDeferreds()
      }
    }
  }
}

beforeAll(async () => {
  const fulfillment = createDeferred<string | null>(null)
  const fulfillmentObserver = observeSettlement(fulfillment.promise)
  expect(fulfillmentObserver.read()).toEqual({ status: 'pending' })
  fulfillment.resolve('observer-sanity')
  await drainPromises()
  expect(fulfillmentObserver.read()).toEqual({ status: 'fulfilled', value: 'observer-sanity' })

  const rejection = createDeferred<string | null>(null)
  const rejectionObserver = observeSettlement(rejection.promise)
  expect(rejectionObserver.read()).toEqual({ status: 'pending' })
  rejection.reject(new Error('observer-sanity rejection'))
  await drainPromises()
  expect(rejectionObserver.read()).toEqual({ status: 'rejected', message: 'observer-sanity rejection' })

  const cleanup = createDeferred<string | null>(null)
  const cleanupObserver = observeSettlement(cleanup.promise)
  cleanup.settle()
  cleanup.settle()
  await drainPromises()
  expect(cleanupObserver.read()).toEqual({ status: 'fulfilled', value: null })
})

beforeEach(() => {
  notificationCalls.length = 0
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  electronApiDescriptorCaptured = true
  installNotificationSpies()
})

afterEach(async () => {
  try {
    let firstUnmountError: unknown
    for (const host of Array.from(ownedHosts)) {
      try {
        host.unmount()
      } catch (error) {
        firstUnmountError ??= error
      }
    }
    await releaseAndDrainOwnedDeferreds()
    if (firstUnmountError !== undefined) throw firstUnmountError
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
    if (electronApiDescriptorCaptured) {
      if (previousElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }
    }
    previousElectronApiDescriptor = undefined
    electronApiDescriptorCaptured = false
  }
})

describe('GameSettings locale emulator live controls and unmount ownership', () => {
  it('keeps browse selection validation, cancellation, save action, and feedback on the live instance', async () => {
    const validPath = 'S:/synthetic-game-live/LEProc.exe'
    const valid = createDeferred<string | null>(null)
    const cancelled = createDeferred<string | null>(null)
    const nonExe = createDeferred<string | null>(null)
    const wrongExecutable = createDeferred<string | null>(null)
    const rejected = createDeferred<string | null>(null)
    const scenarios = [
      {
        gate: valid,
        observer: observeSettlement(valid.promise),
        settle: () => valid.resolve(validPath),
        updatedPath: validPath,
        notice: expectedNotification('success', '转区工具已设置', validPath),
        settlement: { status: 'fulfilled', value: validPath } as Settlement<string | null>,
      },
      {
        gate: cancelled,
        observer: observeSettlement(cancelled.promise),
        settle: () => cancelled.resolve(null),
        updatedPath: undefined,
        notice: null,
        settlement: { status: 'fulfilled', value: null } as Settlement<string | null>,
      },
      {
        gate: nonExe,
        observer: observeSettlement(nonExe.promise),
        settle: () => nonExe.resolve('S:/synthetic-game-live/LEProc.txt'),
        updatedPath: undefined,
        notice: expectedNotification('error', '文件格式错误', '请选择 .exe 格式的可执行文件'),
        settlement: { status: 'fulfilled', value: 'S:/synthetic-game-live/LEProc.txt' } as Settlement<string | null>,
      },
      {
        gate: wrongExecutable,
        observer: observeSettlement(wrongExecutable.promise),
        settle: () => wrongExecutable.resolve('S:/synthetic-tools/LEInstaller.exe'),
        updatedPath: undefined,
        notice: expectedNotification(
          'error',
          '请选择 LEProc.exe',
          '转区工具必须指定为 Locale Emulator 的 LEProc.exe，不能使用 LEInstaller.exe 或其他程序。',
        ),
        settlement: {
          status: 'fulfilled',
          value: 'S:/synthetic-tools/LEInstaller.exe',
        } as Settlement<string | null>,
      },
      {
        gate: rejected,
        observer: observeSettlement(rejected.promise),
        settle: () => rejected.reject(new Error('controlled browse rejection')),
        updatedPath: undefined,
        notice: expectedNotification('error', '选择失败', 'controlled browse rejection'),
        settlement: { status: 'rejected', message: 'controlled browse rejection' } as Settlement<string | null>,
      },
    ]
    const api = createElectronApi(scenarios.map(scenario => scenario.gate), [])
    installElectronApi(api)
    let host: MountedGameHost | undefined

    try {
      host = mountGameSettingsHost('browse-live')
      for (const [index, scenario] of scenarios.entries()) {
        const before = snapshotHost(host)
        const noticeStart = notificationCalls.length
        const button = await clickLocaleButton(host, '.btn-browse')
        expect(button.isConnected).toBe(true)
        expect(api.selectExecutableFile).toHaveBeenCalledTimes(index + 1)
        expect(scenario.observer.read()).toEqual({ status: 'pending' })

        scenario.settle()
        await drainPromises()
        expect(scenario.observer.read()).toEqual(scenario.settlement)
        if (scenario.updatedPath !== undefined) {
          expectSuccessfulUpdate(before, host, scenario.updatedPath)
        } else {
          expect(snapshotHost(host)).toEqual(before)
        }
        expect(notificationCalls.slice(noticeStart))
          .toEqual(scenario.notice === null ? [] : [scenario.notice])
        expect(host.saveLaunchTools).not.toHaveBeenCalled()
      }
    } finally {
      try {
        host?.unmount()
      } finally {
        await releaseAndDrainOwnedDeferreds()
      }
    }
  })

  it('keeps detection validation, empty results, save action, and feedback on the live instance', async () => {
    const validPath = 'S:/synthetic-game-live/LEProc.exe'
    const valid = createDeferred<string | null>(null)
    const empty = createDeferred<string | null>(null)
    const wrongExecutable = createDeferred<string | null>(null)
    const rejected = createDeferred<string | null>(null)
    const scenarios = [
      {
        gate: valid,
        observer: observeSettlement(valid.promise),
        settle: () => valid.resolve(validPath),
        updatedPath: validPath,
        notice: expectedNotification('success', '已识别转区工具', validPath),
        settlement: { status: 'fulfilled', value: validPath } as Settlement<string | null>,
      },
      {
        gate: empty,
        observer: observeSettlement(empty.promise),
        settle: () => empty.resolve(null),
        updatedPath: undefined,
        notice: expectedNotification('warning', '未检测到', '未在常见位置检测到 Locale Emulator，请手动选择 LEProc.exe。'),
        settlement: { status: 'fulfilled', value: null } as Settlement<string | null>,
      },
      {
        gate: wrongExecutable,
        observer: observeSettlement(wrongExecutable.promise),
        settle: () => wrongExecutable.resolve('S:/synthetic-tools/LEInstaller.exe'),
        updatedPath: undefined,
        notice: expectedNotification(
          'warning',
          '请选择 LEProc.exe',
          '自动识别到的不是 LEProc.exe，转区启动需使用 LEProc.exe。请通过「浏览」手动选择 LEProc.exe。',
        ),
        settlement: {
          status: 'fulfilled',
          value: 'S:/synthetic-tools/LEInstaller.exe',
        } as Settlement<string | null>,
      },
      {
        gate: rejected,
        observer: observeSettlement(rejected.promise),
        settle: () => rejected.reject(new Error('controlled detection rejection')),
        updatedPath: undefined,
        notice: expectedNotification('error', '识别失败', 'controlled detection rejection'),
        settlement: { status: 'rejected', message: 'controlled detection rejection' } as Settlement<string | null>,
      },
    ]
    const api = createElectronApi([], scenarios.map(scenario => scenario.gate))
    installElectronApi(api)
    let host: MountedGameHost | undefined

    try {
      host = mountGameSettingsHost('detect-live')
      for (const [index, scenario] of scenarios.entries()) {
        const before = snapshotHost(host)
        const noticeStart = notificationCalls.length
        const button = await clickLocaleButton(host, '.btn-detect')
        expect(button.isConnected).toBe(true)
        expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(index + 1)
        expect(scenario.observer.read()).toEqual({ status: 'pending' })

        scenario.settle()
        await drainPromises()
        expect(scenario.observer.read()).toEqual(scenario.settlement)
        if (scenario.updatedPath !== undefined) {
          expectSuccessfulUpdate(before, host, scenario.updatedPath)
        } else {
          expect(snapshotHost(host)).toEqual(before)
        }
        expect(notificationCalls.slice(noticeStart))
          .toEqual(scenario.notice === null ? [] : [scenario.notice])
        expect(host.saveLaunchTools).not.toHaveBeenCalled()
      }
    } finally {
      try {
        host?.unmount()
      } finally {
        await releaseAndDrainOwnedDeferreds()
      }
    }
  })

  it('silences each late browse result after its owner and parent unmount while another live browse succeeds', async () => {
    for (const outcome of [
      { kind: 'resolve', value: 'S:/synthetic-game-A/LEProc.exe' },
      { kind: 'resolve', value: 'S:/synthetic-tools/LEInstaller.exe' },
      { kind: 'reject', error: new Error('controlled late browse rejection') },
    ] satisfies LateOutcome[]) {
      await runBrowseUnmountScenario(outcome)
    }
  })

  it('silences each late detection result after its owner and parent unmount while another live detection succeeds', async () => {
    for (const outcome of [
      { kind: 'resolve', value: 'S:/synthetic-game-A/LEProc.exe' },
      { kind: 'resolve', value: null },
      { kind: 'resolve', value: 'S:/synthetic-tools/LEInstaller.exe' },
      { kind: 'reject', error: new Error('controlled late detection rejection') },
    ] satisfies LateOutcome[]) {
      await runDetectUnmountScenario(outcome)
    }
  })

  it('opens the same configured base path as the public screenshot producer', async () => {
    const previousDataDirectory = saveManager.dataDirectory
    const syntheticDataDirectory = 'S:/synthetic/custom-save-root'
    saveManager.dataDirectory = syntheticDataDirectory
    const api = Object.assign(createElectronApi([], []), {
      ensureDirectory: vi.fn(async (_path: string) => ({ success: true })),
      openFolder: vi.fn(async (_path: string) => ({ success: true })),
      takeScreenshot: vi.fn(async (
        path: string,
        _format: string,
        _quality: number,
        _runningGames: Record<string, unknown>,
      ) => ({
        success: true,
        filepath: path + '/public-producer.png',
        windowName: 'Synthetic screenshot window',
        gameId: 'synthetic-screenshot-game',
        matchedGame: false,
        gameFolder: path,
      })),
    })
    installElectronApi(api)

    const producerSettings = createSettings('screenshot-producer')
    producerSettings.screenshotNotification = false
    producerSettings.autoOpenScreenshotFolder = false
    vi.spyOn(saveManager, 'loadSettings').mockResolvedValue(
      producerSettings as unknown as Awaited<ReturnType<typeof saveManager.loadSettings>>,
    )

    const settingsHost = mountGameSettingsHost('screenshot-folder-targets')
    const producerRoot = document.createElement('div')
    document.body.appendChild(producerRoot)
    const screenshotTasks: Promise<void>[] = []
    const Producer = defineComponent({
      name: 'PublicScreenshotFolderTargetProducer',
      setup() {
        const screenshot = useGameScreenshot(ref(true), () => new Map())
        return () => h('button', {
          type: 'button',
          onClick: () => screenshotTasks.push(screenshot.takeScreenshot()),
        }, 'Capture')
      },
    })
    let producerWrapper: VueWrapper | null = null

    try {
      producerWrapper = mount(Producer, { attachTo: producerRoot })
      await producerWrapper.get('button').trigger('click')
      await drainPromises()
      const screenshotTask = screenshotTasks[0]
      if (!screenshotTask) throw new Error('The public screenshot producer did not start a capture')
      await screenshotTask

      const producerTarget = api.takeScreenshot.mock.calls[0]?.[0]
      const expectedFallback = syntheticDataDirectory + '/Game/Screenshots'
      expect(producerTarget).toBe(expectedFallback)

      const openSettingsFolder = async () => {
        api.ensureDirectory.mockClear()
        api.openFolder.mockClear()
        await settingsHost.wrapper.get('button.btn-open-screenshot-folder').trigger('click')
        await drainPromises()
      }

      await openSettingsFolder()
      expect(api.ensureDirectory).toHaveBeenCalledWith(producerTarget)
      expect(api.openFolder).toHaveBeenCalledWith(producerTarget)

      settingsHost.settings.screenshotLocation = 'custom'
      settingsHost.settings.screenshotsPath = 'T:/synthetic/explicit-screenshots'
      await openSettingsFolder()
      expect(api.ensureDirectory).toHaveBeenCalledWith('T:/synthetic/explicit-screenshots')
      expect(api.openFolder).toHaveBeenCalledWith('T:/synthetic/explicit-screenshots')

      settingsHost.settings.screenshotsPath = '  \t '
      await openSettingsFolder()
      expect(api.ensureDirectory).toHaveBeenCalledWith(expectedFallback)
      expect(api.openFolder).toHaveBeenCalledWith(expectedFallback)
    } finally {
      producerWrapper?.unmount()
      producerRoot.remove()
      settingsHost.unmount()
      saveManager.dataDirectory = previousDataDirectory
    }
  })

  it('does not open or report a folder after unmount while directory setup is pending', async () => {
    const previousDataDirectory = saveManager.dataDirectory
    const syntheticDataDirectory = 'S:/synthetic/pending-save-root'
    saveManager.dataDirectory = syntheticDataDirectory
    const ensure = createDeferred<{ success: boolean }>({ success: false })
    const api = Object.assign(createElectronApi([], []), {
      ensureDirectory: vi.fn((_path: string) => ensure.promise),
      openFolder: vi.fn(async (_path: string) => ({ success: true })),
    })
    installElectronApi(api)
    const host = mountGameSettingsHost('screenshot-folder-unmount')

    try {
      await host.wrapper.get('button.btn-open-screenshot-folder').trigger('click')
      await drainPromises()
      expect(api.ensureDirectory).toHaveBeenCalledWith(
        syntheticDataDirectory + '/Game/Screenshots',
      )
      expect(api.openFolder).not.toHaveBeenCalled()

      host.unmount()
      ensure.resolve({ success: true })
      await drainPromises()

      expect(host.root.isConnected).toBe(false)
      expect(api.openFolder).not.toHaveBeenCalled()
      expect(notificationCalls).toEqual([])
    } finally {
      host.unmount()
      saveManager.dataDirectory = previousDataDirectory
    }
  })
})
