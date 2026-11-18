import { describe, expect, it, vi, type Mock } from 'vitest'
import {
  AUTO_BACKUP_INTERVAL_CHANGED_EVENT,
  useBackgroundTasks,
  type BackgroundTasksApi,
  type BackgroundTasksBackupResult,
  type BackgroundTasksEventHost,
  type BackgroundTasksIntervalDetail,
  type BackgroundTasksNotifier,
  type BackgroundTasksSaveManager,
  type BackgroundTasksSettings,
  type BackgroundTasksTimerHost,
} from '../../composables/useBackgroundTasks'

type IntervalListener = (event: CustomEvent<BackgroundTasksIntervalDetail>) => void

class MemoryTimerHost implements BackgroundTasksTimerHost {
  private nextId = 1
  private readonly timers = new Map<number, { handler: () => void; intervalMs: number }>()

  setInterval(handler: () => void, timeout: number): number {
    const id = this.nextId
    this.nextId += 1
    this.timers.set(id, { handler, intervalMs: timeout })
    return id
  }

  clearInterval(timer: number): void {
    this.timers.delete(timer)
  }

  count(): number {
    return this.timers.size
  }

  currentId(): number | null {
    for (const id of this.timers.keys()) return id
    return null
  }

  currentIntervalMs(): number | null {
    for (const timer of this.timers.values()) return timer.intervalMs
    return null
  }

  fireCurrent(): number {
    for (const [id, timer] of this.timers) {
      timer.handler()
      return id
    }
    throw new Error('No current auto-backup timer is registered')
  }
}

class MemoryEventHost implements BackgroundTasksEventHost {
  private readonly listeners = new Map<string, Set<IntervalListener>>()

  addEventListener(type: string, listener: IntervalListener): void {
    let listeners = this.listeners.get(type)
    if (!listeners) {
      listeners = new Set<IntervalListener>()
      this.listeners.set(type, listeners)
    }
    listeners.add(listener)
  }

  removeEventListener(type: string, listener: IntervalListener): void {
    this.listeners.get(type)?.delete(listener)
  }

  dispatchInterval(detail: BackgroundTasksIntervalDetail): void {
    const event = new CustomEvent<BackgroundTasksIntervalDetail>(AUTO_BACKUP_INTERVAL_CHANGED_EVENT, { detail })
    for (const listener of Array.from(this.listeners.get(AUTO_BACKUP_INTERVAL_CHANGED_EVENT) ?? [])) {
      listener(event)
    }
  }

  listenerCount(): number {
    return this.listeners.get(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)?.size ?? 0
  }
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })

  return {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
  }
}

interface TestSaveManager extends BackgroundTasksSaveManager {
  loadSettings: Mock<BackgroundTasksSaveManager['loadSettings']>
  backupEntireSaveData: Mock<BackgroundTasksSaveManager['backupEntireSaveData']>
}

interface TestNotifier extends BackgroundTasksNotifier {
  success: Mock<BackgroundTasksNotifier['success']>
  error: Mock<BackgroundTasksNotifier['error']>
}

interface TestHarness {
  tasks: BackgroundTasksApi
  timerHost: MemoryTimerHost
  eventHost: MemoryEventHost
  saveManager: TestSaveManager
  notifier: TestNotifier
  nowValue: Date
}

function createHarness(): TestHarness {
  const timerHost = new MemoryTimerHost()
  const eventHost = new MemoryEventHost()
  const saveManager: TestSaveManager = {
    loadSettings: vi.fn<BackgroundTasksSaveManager['loadSettings']>(),
    backupEntireSaveData: vi.fn<BackgroundTasksSaveManager['backupEntireSaveData']>(),
  }
  const notifier: TestNotifier = {
    success: vi.fn<BackgroundTasksNotifier['success']>(),
    error: vi.fn<BackgroundTasksNotifier['error']>(),
  }
  const nowValue = new Date('2026-10-09T00:00:00.000Z')
  const tasks = useBackgroundTasks({
    saveManager,
    notifier,
    timerHost,
    eventHost,
    now: () => nowValue,
  })

  return { tasks, timerHost, eventHost, saveManager, notifier, nowValue }
}

async function drainPromiseContinuations(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

async function finishCase(
  harness: TestHarness,
  inFlight: readonly Promise<unknown>[],
  releaseGates: readonly (() => void)[],
): Promise<void> {
  for (const releaseGate of releaseGates) releaseGate()
  await Promise.allSettled([...inFlight])
  await drainPromiseContinuations()
  harness.tasks.dispose()
  vi.restoreAllMocks()
}

describe('useBackgroundTasks 设置事件与在途读取竞态 Stage A', () => {
  it('首次设置读取等待时公开禁用事件不被旧 enabled 设置覆盖', async () => {
    const harness = createHarness()
    const settingsGate = deferred<BackgroundTasksSettings | null>()
    harness.saveManager.loadSettings.mockReturnValueOnce(settingsGate.promise)
    let loadPromise: Promise<void> | undefined

    try {
      harness.tasks.register()
      loadPromise = harness.tasks.loadAutoBackupSettings()

      harness.eventHost.dispatchInterval({ interval: 0 })
      expect(harness.tasks.state.autoBackupInterval).toBe(0)
      expect(harness.timerHost.count()).toBe(0)

      settingsGate.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 })
      await loadPromise

      expect(harness.tasks.state.autoBackupInterval).toBe(0)
      expect(harness.timerHost.count()).toBe(0)
      expect(harness.timerHost.currentId()).toBeNull()
    } finally {
      await finishCase(harness, loadPromise ? [loadPromise] : [], [
        () => settingsGate.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 }),
      ])
    }
  })

  it('timer 已触发但设置仍在读取时禁用会阻止尚未开始的备份', async () => {
    const harness = createHarness()
    const performSettingsGate = deferred<BackgroundTasksSettings | null>()
    const backupResultGate = deferred<BackgroundTasksBackupResult>()
    harness.saveManager.loadSettings
      .mockResolvedValueOnce({ autoBackupEnabled: true, autoBackupInterval: 5 })
      .mockReturnValueOnce(performSettingsGate.promise)
    harness.saveManager.backupEntireSaveData.mockReturnValueOnce(backupResultGate.promise)
    let initialLoad: Promise<void> | undefined

    try {
      harness.tasks.register()
      initialLoad = harness.tasks.loadAutoBackupSettings()
      await initialLoad
      expect(harness.timerHost.currentIntervalMs()).toBe(300000)

      harness.timerHost.fireCurrent()
      expect(harness.saveManager.loadSettings).toHaveBeenCalledTimes(2)
      expect(harness.saveManager.backupEntireSaveData).not.toHaveBeenCalled()

      harness.eventHost.dispatchInterval({ interval: 0 })
      expect(harness.tasks.state.autoBackupInterval).toBe(0)
      expect(harness.timerHost.count()).toBe(0)

      performSettingsGate.resolve({
        autoBackupEnabled: false,
        autoBackupInterval: 0,
        maxBackupCount: 3,
      })
      await drainPromiseContinuations()

      expect(harness.saveManager.backupEntireSaveData).not.toHaveBeenCalled()
      expect(harness.tasks.state.lastBackupTime).toBeNull()
      expect(harness.notifier.success).not.toHaveBeenCalled()
      expect(harness.notifier.error).not.toHaveBeenCalled()
    } finally {
      await finishCase(harness, initialLoad ? [initialLoad] : [], [
        () => performSettingsGate.resolve({ autoBackupEnabled: false, autoBackupInterval: 0 }),
        () => backupResultGate.resolve({ success: true, backupPath: '/synthetic/backup.zip' }),
      ])
    }
  })

  it('首次设置读取等待时较新的公开 interval 事件胜过旧读取', async () => {
    const harness = createHarness()
    const settingsGate = deferred<BackgroundTasksSettings | null>()
    harness.saveManager.loadSettings.mockReturnValueOnce(settingsGate.promise)
    let loadPromise: Promise<void> | undefined

    try {
      harness.tasks.register()
      loadPromise = harness.tasks.loadAutoBackupSettings()

      harness.eventHost.dispatchInterval({ interval: 10 })
      const eventTimerId = harness.timerHost.currentId()
      expect(harness.tasks.state.autoBackupInterval).toBe(10)
      expect(harness.timerHost.count()).toBe(1)
      expect(harness.timerHost.currentIntervalMs()).toBe(600000)

      settingsGate.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 })
      await loadPromise

      expect(harness.tasks.state.autoBackupInterval).toBe(10)
      expect(harness.timerHost.count()).toBe(1)
      expect(harness.timerHost.currentId()).toBe(eventTimerId)
      expect(harness.timerHost.currentIntervalMs()).toBe(600000)
    } finally {
      await finishCase(harness, loadPromise ? [loadPromise] : [], [
        () => settingsGate.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 }),
      ])
    }
  })

  it('无竞态 timer 备份仍按 maxBackupCount 执行并在 dispose 清理', async () => {
    const harness = createHarness()
    const backupResultGate = deferred<BackgroundTasksBackupResult>()
    harness.saveManager.loadSettings
      .mockResolvedValueOnce({ autoBackupEnabled: true, autoBackupInterval: 5 })
      .mockResolvedValueOnce({ autoBackupEnabled: true, maxBackupCount: 3 })
    harness.saveManager.backupEntireSaveData.mockReturnValueOnce(backupResultGate.promise)

    try {
      harness.tasks.register()
      await harness.tasks.loadAutoBackupSettings()
      expect(harness.timerHost.count()).toBe(1)
      expect(harness.timerHost.currentIntervalMs()).toBe(300000)

      harness.timerHost.fireCurrent()
      await drainPromiseContinuations()

      expect(harness.saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
      expect(harness.saveManager.backupEntireSaveData).toHaveBeenCalledWith(3)
      expect(harness.tasks.state.lastBackupTime).toBeNull()

      backupResultGate.resolve({ success: true, backupPath: '/synthetic/backup.zip' })
      await drainPromiseContinuations()

      expect(harness.tasks.state.lastBackupTime).toEqual(harness.nowValue)
      expect(harness.notifier.success).toHaveBeenCalledTimes(1)
      expect(harness.notifier.success).toHaveBeenCalledWith(
        '自动备份成功',
        '存档已备份到: /synthetic/backup.zip',
      )
      expect(harness.notifier.error).not.toHaveBeenCalled()

      harness.tasks.dispose()
      expect(harness.timerHost.count()).toBe(0)
      expect(harness.timerHost.currentId()).toBeNull()
      expect(harness.eventHost.listenerCount()).toBe(0)
    } finally {
      await finishCase(harness, [], [
        () => backupResultGate.resolve({ success: true, backupPath: '/synthetic/backup.zip' }),
      ])
    }
  })

  it('backend 已提交后公开禁用不会取消迟到成功结果', async () => {
    const harness = createHarness()
    const backupResultGate = deferred<BackgroundTasksBackupResult>()
    harness.saveManager.loadSettings
      .mockResolvedValueOnce({ autoBackupEnabled: true, autoBackupInterval: 5 })
      .mockResolvedValueOnce({ autoBackupEnabled: true, autoBackupInterval: 5, maxBackupCount: 3 })
    harness.saveManager.backupEntireSaveData.mockReturnValueOnce(backupResultGate.promise)
    let initialLoad: Promise<void> | undefined
    let performPromise: Promise<void> | undefined

    try {
      harness.tasks.register()
      initialLoad = harness.tasks.loadAutoBackupSettings()
      await initialLoad
      expect(harness.tasks.state.autoBackupInterval).toBe(5)
      expect(harness.timerHost.count()).toBe(1)
      expect(harness.timerHost.currentIntervalMs()).toBe(300000)

      performPromise = harness.tasks.performAutoBackup()
      await drainPromiseContinuations()

      expect(harness.saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
      expect(harness.saveManager.backupEntireSaveData).toHaveBeenCalledWith(3)
      expect(harness.tasks.state.lastBackupTime).toBeNull()
      expect(harness.notifier.success).not.toHaveBeenCalled()
      expect(harness.notifier.error).not.toHaveBeenCalled()

      harness.eventHost.dispatchInterval({ interval: 0 })
      expect(harness.tasks.state.autoBackupInterval).toBe(0)
      expect(harness.timerHost.count()).toBe(0)
      expect(harness.timerHost.currentId()).toBeNull()

      backupResultGate.resolve({ success: true, backupPath: '/synthetic/late-success-backup.zip' })
      await performPromise

      expect(harness.tasks.state.autoBackupInterval).toBe(0)
      expect(harness.timerHost.count()).toBe(0)
      expect(harness.timerHost.currentId()).toBeNull()
      expect(harness.tasks.state.lastBackupTime).toEqual(harness.nowValue)
      expect(harness.notifier.success).toHaveBeenCalledTimes(1)
      expect(harness.notifier.success).toHaveBeenCalledWith(
        '自动备份成功',
        '存档已备份到: /synthetic/late-success-backup.zip',
      )
      expect(harness.notifier.error).not.toHaveBeenCalled()
    } finally {
      await finishCase(
        harness,
        [...(initialLoad ? [initialLoad] : []), ...(performPromise ? [performPromise] : [])],
        [() => backupResultGate.resolve({ success: true, backupPath: '/synthetic/late-success-backup.zip' })],
      )
    }
  })

  it('backend 已提交后公开禁用仍会通知迟到失败结果', async () => {
    const harness = createHarness()
    const backupResultGate = deferred<BackgroundTasksBackupResult>()
    const failureMessage = 'synthetic backend failure after disable'
    harness.saveManager.loadSettings
      .mockResolvedValueOnce({ autoBackupEnabled: true, autoBackupInterval: 5 })
      .mockResolvedValueOnce({ autoBackupEnabled: true, autoBackupInterval: 5, maxBackupCount: 3 })
    harness.saveManager.backupEntireSaveData.mockReturnValueOnce(backupResultGate.promise)
    let initialLoad: Promise<void> | undefined
    let performPromise: Promise<void> | undefined

    try {
      harness.tasks.register()
      initialLoad = harness.tasks.loadAutoBackupSettings()
      await initialLoad
      expect(harness.tasks.state.autoBackupInterval).toBe(5)
      expect(harness.timerHost.count()).toBe(1)
      expect(harness.timerHost.currentIntervalMs()).toBe(300000)

      performPromise = harness.tasks.performAutoBackup()
      await drainPromiseContinuations()

      expect(harness.saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
      expect(harness.saveManager.backupEntireSaveData).toHaveBeenCalledWith(3)
      expect(harness.tasks.state.lastBackupTime).toBeNull()
      expect(harness.notifier.success).not.toHaveBeenCalled()
      expect(harness.notifier.error).not.toHaveBeenCalled()

      harness.eventHost.dispatchInterval({ interval: 0 })
      expect(harness.tasks.state.autoBackupInterval).toBe(0)
      expect(harness.timerHost.count()).toBe(0)
      expect(harness.timerHost.currentId()).toBeNull()

      backupResultGate.resolve({ success: false, error: failureMessage })
      await performPromise

      expect(harness.tasks.state.autoBackupInterval).toBe(0)
      expect(harness.timerHost.count()).toBe(0)
      expect(harness.timerHost.currentId()).toBeNull()
      expect(harness.tasks.state.lastBackupTime).toBeNull()
      expect(harness.notifier.error).toHaveBeenCalledTimes(1)
      expect(harness.notifier.error).toHaveBeenCalledWith('自动备份失败', failureMessage)
      expect(harness.notifier.success).not.toHaveBeenCalled()
    } finally {
      await finishCase(
        harness,
        [...(initialLoad ? [initialLoad] : []), ...(performPromise ? [performPromise] : [])],
        [() => backupResultGate.resolve({ success: false, error: failureMessage })],
      )
    }
  })
})
