import { describe, expect, it, vi, type Mock } from 'vitest'
import {
  useBackgroundTasks,
  AUTO_BACKUP_INTERVAL_CHANGED_EVENT,
  type BackgroundTasksApi,
  type BackgroundTasksBackupResult,
  type BackgroundTasksEventHost,
  type BackgroundTasksExitResult,
  type BackgroundTasksIntervalDetail,
  type BackgroundTasksNotifier,
  type BackgroundTasksSaveManager,
  type BackgroundTasksSettings,
  type BackgroundTasksTimerHost,
} from '../../composables/useBackgroundTasks'

class MemoryTimerHost implements BackgroundTasksTimerHost {
  private nextId = 1
  private active = new Map<number, { handler: () => void; timeout: number }>()
  private callbacks = new Map<number, () => void>()
  private timeouts = new Map<number, number>()
  private clears = new Map<number, number>()

  setInterval(handler: () => void, timeout: number): number {
    const id = this.nextId++
    this.active.set(id, { handler, timeout })
    this.callbacks.set(id, handler)
    this.timeouts.set(id, timeout)
    return id
  }

  clearInterval(timer: number): void {
    this.active.delete(timer)
    this.clears.set(timer, (this.clears.get(timer) ?? 0) + 1)
  }

  count(): number {
    return this.active.size
  }

  ids(): number[] {
    return [...this.active.keys()]
  }

  timeoutOf(id: number): number | undefined {
    return this.timeouts.get(id)
  }

  clearCount(id: number): number {
    return this.clears.get(id) ?? 0
  }

  savedCallback(id: number): (() => void) | undefined {
    return this.callbacks.get(id)
  }

  fire(id: number): void {
    this.callbacks.get(id)?.()
  }
}

type IntervalListener = (event: CustomEvent<BackgroundTasksIntervalDetail>) => void

class MemoryEventHost implements BackgroundTasksEventHost {
  private listeners = new Map<string, IntervalListener[]>()
  private removed = new Map<string, IntervalListener[]>()

  addEventListener(type: string, listener: IntervalListener): void {
    const entries = this.listeners.get(type) ?? []
    entries.push(listener)
    this.listeners.set(type, entries)
  }

  removeEventListener(type: string, listener: IntervalListener): void {
    const entries = this.listeners.get(type) ?? []
    this.listeners.set(type, entries.filter((entry) => entry !== listener))
    const removed = this.removed.get(type) ?? []
    removed.push(listener)
    this.removed.set(type, removed)
  }

  count(type: string): number {
    return (this.listeners.get(type) ?? []).length
  }

  listenersOf(type: string): IntervalListener[] {
    return [...(this.listeners.get(type) ?? [])]
  }

  removedListeners(type: string): IntervalListener[] {
    return [...(this.removed.get(type) ?? [])]
  }

  dispatch(type: string, detail: BackgroundTasksIntervalDetail): void {
    const event = new CustomEvent<BackgroundTasksIntervalDetail>(type, { detail })
    for (const listener of this.listenersOf(type)) listener(event)
  }
}

interface SaveManagerMock extends BackgroundTasksSaveManager {
  loadSettings: Mock<BackgroundTasksSaveManager['loadSettings']>
  backupEntireSaveData: Mock<BackgroundTasksSaveManager['backupEntireSaveData']>
}

interface NotifierMock extends BackgroundTasksNotifier {
  success: Mock<BackgroundTasksNotifier['success']>
  error: Mock<BackgroundTasksNotifier['error']>
}

interface Fixture {
  tasks: BackgroundTasksApi
  timerHost: MemoryTimerHost
  eventHost: MemoryEventHost
  saveManager: SaveManagerMock
  notifier: NotifierMock
  now: Date
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
  release(): void
}

class OwnedWork {
  private releases: Array<() => void> = []
  private drains: Array<Promise<void>> = []

  defer<T>(fallback: T): Deferred<T> {
    let resolvePromise: (value: T) => void = () => {}
    let rejectPromise: (reason: unknown) => void = () => {}
    let settled = false
    const promise = new Promise<T>((resolve, reject) => {
      resolvePromise = resolve
      rejectPromise = reject
    })
    const gate: Deferred<T> = {
      promise,
      resolve: (value) => {
        if (settled) return
        settled = true
        resolvePromise(value)
      },
      reject: (reason) => {
        if (settled) return
        settled = true
        rejectPromise(reason)
      },
      release: () => {
        if (settled) return
        settled = true
        resolvePromise(fallback)
      },
    }
    this.releases.push(gate.release)
    this.track(promise)
    return gate
  }

  track<T>(operation: PromiseLike<T> | T): Promise<T> {
    const promise = Promise.resolve(operation)
    this.drains.push(promise.then(() => undefined, () => undefined))
    return promise
  }

  async drain(): Promise<void> {
    for (const release of this.releases) release()
    await withRealDeadline(Promise.all(this.drains), 'owned deferred/public work did not drain within 1000ms')
  }
}

function withRealDeadline<T>(operation: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = globalThis.setTimeout(() => reject(new Error(message)), 1000)
  })
  return Promise.race([operation, deadline]).finally(() => {
    if (timer !== undefined) globalThis.clearTimeout(timer)
  })
}

function watchSettlement<T>(promise: Promise<T>): () => boolean {
  let settled = false
  void promise.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    },
  )
  return () => settled
}

function makeSaveManager(): SaveManagerMock {
  return {
    loadSettings: vi.fn<BackgroundTasksSaveManager['loadSettings']>(async () => null),
    backupEntireSaveData: vi.fn<BackgroundTasksSaveManager['backupEntireSaveData']>(async () => ({
      success: true,
      backupPath: '/owned/backups/default',
    })),
  }
}

function makeNotifier(): NotifierMock {
  return {
    success: vi.fn<BackgroundTasksNotifier['success']>(),
    error: vi.fn<BackgroundTasksNotifier['error']>(),
  }
}

function setup(): Fixture {
  const timerHost = new MemoryTimerHost()
  const eventHost = new MemoryEventHost()
  const saveManager = makeSaveManager()
  const notifier = makeNotifier()
  const now = new Date('2026-10-12T00:00:00.000Z')
  const tasks = useBackgroundTasks({
    saveManager,
    notifier,
    timerHost,
    eventHost,
    now: () => now,
  })
  return { tasks, timerHost, eventHost, saveManager, notifier, now }
}

type ExitCode =
  | 'INVALID_EXIT_ATTEMPT'
  | 'STALE_EXIT_ATTEMPT'
  | 'EXIT_ATTEMPT_BUSY'
  | 'EXIT_NOT_PREPARED'
  | 'BACKGROUND_READ_FAILED'
  | 'BACKGROUND_BACKUP_FAILED'
  | 'EXIT_BACKGROUND_ENDED'

function expectExitState(result: BackgroundTasksExitResult, status: 'ready' | 'failed' | 'ended'): void {
  expect(result).toMatchObject({ status })
}

function expectExitCode(result: BackgroundTasksExitResult, code: ExitCode): void {
  expect(result).toMatchObject({ code })
}

function prepareBackupGate(
  fixture: Fixture,
  owned: OwnedWork,
  backupResult: BackgroundTasksBackupResult,
): { started: Deferred<void>; result: Deferred<BackgroundTasksBackupResult> } {
  const started = owned.defer<void>(undefined)
  const result = owned.defer<BackgroundTasksBackupResult>(backupResult)
  fixture.saveManager.backupEntireSaveData.mockImplementationOnce((_maxBackupCount) => {
    started.resolve(undefined)
    return result.promise
  })
  return { started, result }
}

describe('useBackgroundTasks local backup exit preparation', () => {
  it('drains one accepted backup, blocks new work during prepare, then commits without new I/O', async () => {
    const owned = new OwnedWork()
    const fixture = setup()
    const { tasks, timerHost, eventHost, saveManager, notifier, now } = fixture
    try {
      tasks.register()
      tasks.setAutoBackupInterval(5)
      tasks.startAutoBackupTimer()
      const oldTimerId = timerHost.ids()[0]
      const oldCallback = timerHost.savedCallback(oldTimerId)
      const intervalListener = eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)[0]
      const readGate = owned.defer<BackgroundTasksSettings | null>(null)
      saveManager.loadSettings.mockReturnValueOnce(readGate.promise)
      const backup = prepareBackupGate(fixture, owned, { success: true, backupPath: '/owned/backups/accepted' })
      const acceptedBackup = owned.track(tasks.performAutoBackup())
      const prepared = tasks.prepareExit('exit-success-1')
      owned.track(prepared)
      const preparedSettled = watchSettlement(prepared)

      expect(tasks.prepareExit('exit-success-1')).toBe(prepared)
      expectExitCode(await owned.track(tasks.prepareExit('exit-busy-1')), 'EXIT_ATTEMPT_BUSY')
      expect(timerHost.count()).toBe(0)
      expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(1)

      oldCallback?.()
      const blockedLoad = owned.track(tasks.loadAutoBackupSettings())
      const blockedBackup = owned.track(tasks.performAutoBackup())
      tasks.startAutoBackupTimer()
      tasks.register()
      tasks.setAutoBackupInterval(9)
      await Promise.all([blockedLoad, blockedBackup])
      expect(tasks.state.autoBackupInterval).toBe(5)
      expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
      expect(saveManager.backupEntireSaveData).not.toHaveBeenCalled()
      expect(timerHost.count()).toBe(0)
      expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(1)

      readGate.resolve({ autoBackupEnabled: true, maxBackupCount: 7 })
      await owned.track(backup.started.promise)
      expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
      expect(saveManager.backupEntireSaveData).toHaveBeenCalledWith(7)
      await Promise.resolve()
      expect(preparedSettled()).toBe(false)
      expect(notifier.success).not.toHaveBeenCalled()
      expect(notifier.error).not.toHaveBeenCalled()

      backup.result.resolve({ success: true, backupPath: '/owned/backups/accepted' })
      await acceptedBackup
      const ready = await prepared
      expectExitState(ready, 'ready')
      expect(tasks.state.lastBackupTime).toEqual(now)
      expect(notifier.success).toHaveBeenCalledTimes(1)
      expect(notifier.success).toHaveBeenCalledWith('自动备份成功', '存档已备份到: /owned/backups/accepted')

      const callsBeforeCommit = {
        loads: saveManager.loadSettings.mock.calls.length,
        backups: saveManager.backupEntireSaveData.mock.calls.length,
      }
      await owned.track(tasks.commitExit('exit-success-1'))
      expect(saveManager.loadSettings).toHaveBeenCalledTimes(callsBeforeCommit.loads)
      expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(callsBeforeCommit.backups)
      expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
      expect(eventHost.removedListeners(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toEqual([intervalListener])
      expect(timerHost.count()).toBe(0)
      expectExitCode(await owned.track(tasks.prepareExit('exit-success-1')), 'STALE_EXIT_ATTEMPT')
    } finally {
      await owned.drain()
    }
  })

  it('keeps failed leases locked until abort and retries only under a new id', async () => {
    const variants: Array<{
      label: string
      settle(gate: Deferred<BackgroundTasksBackupResult>): void
      message: string
    }> = [
      {
        label: 'false result',
        settle: (gate) => gate.resolve({ success: false, error: 'owned false result' }),
        message: 'owned false result',
      },
      {
        label: 'rejection',
        settle: (gate) => gate.reject(new Error('owned rejected backup')),
        message: 'owned rejected backup',
      },
    ]

    for (const variant of variants) {
      const owned = new OwnedWork()
      const fixture = setup()
      const { tasks, timerHost, eventHost, saveManager, notifier, now } = fixture
      try {
        tasks.register()
        tasks.setAutoBackupInterval(5)
        tasks.startAutoBackupTimer()
        saveManager.loadSettings.mockResolvedValueOnce({ autoBackupEnabled: true, maxBackupCount: 5 })
        const failedBackup = prepareBackupGate(fixture, owned, { success: true, backupPath: '/owned/backups/drain' })
        const failedWork = owned.track(tasks.performAutoBackup())
        await owned.track(failedBackup.started.promise)
        const failedAttempt = tasks.prepareExit('exit-failed-1')
        owned.track(failedAttempt)
        const failedSettled = watchSettlement(failedAttempt)

        expectExitCode(await owned.track(tasks.prepareExit('exit-busy-failed-1')), 'EXIT_ATTEMPT_BUSY')
        expectExitCode(await owned.track(tasks.commitExit('exit-failed-1')), 'EXIT_NOT_PREPARED')
        expect(timerHost.count()).toBe(0)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledWith(5)

        variant.settle(failedBackup.result)
        await failedWork
        const failure = await failedAttempt
        expectExitState(failure, 'failed')
        expectExitCode(failure, 'BACKGROUND_BACKUP_FAILED')
        expect(tasks.prepareExit('exit-failed-1')).toBe(failedAttempt)
        expectExitCode(await owned.track(tasks.commitExit('exit-failed-1')), 'EXIT_NOT_PREPARED')
        expectExitCode(await owned.track(tasks.prepareExit('exit-busy-after-fail-1')), 'EXIT_ATTEMPT_BUSY')
        expect(failedSettled()).toBe(true)
        expect(timerHost.count()).toBe(0)
        expect(notifier.error).toHaveBeenCalledTimes(1)
        expect(notifier.error).toHaveBeenCalledWith('自动备份失败', variant.message)
        expect(notifier.success).not.toHaveBeenCalled()
        expect(tasks.state.lastBackupTime).toBeNull()
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)

        await owned.track(tasks.abortExit('exit-failed-1'))
        expectExitCode(await owned.track(tasks.prepareExit('exit-failed-1')), 'STALE_EXIT_ATTEMPT')
        expect(timerHost.count()).toBe(1)
        expect(timerHost.timeoutOf(timerHost.ids()[0])).toBe(300000)
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(1)

        const successfulBackup = prepareBackupGate(fixture, owned, { success: true, backupPath: '/owned/backups/drain-retry' })
        const successfulWork = owned.track(tasks.performAutoBackup())
        await owned.track(successfulBackup.started.promise)
        const retryAttempt = tasks.prepareExit('exit-retry-1')
        owned.track(retryAttempt)
        successfulBackup.result.resolve({ success: true, backupPath: '/owned/backups/retry' })
        await successfulWork
        expectExitState(await retryAttempt, 'ready')
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(2)
        expect(saveManager.backupEntireSaveData).toHaveBeenNthCalledWith(1, 5)
        expect(saveManager.backupEntireSaveData).toHaveBeenNthCalledWith(2, 5)
        expect(tasks.state.lastBackupTime).toEqual(now)
        expect(notifier.error).toHaveBeenCalledTimes(1)
        expect(notifier.success).toHaveBeenCalledTimes(1)
        expect(notifier.success).toHaveBeenCalledWith('自动备份成功', '存档已备份到: /owned/backups/retry')
        await owned.track(tasks.commitExit('exit-retry-1'))
      } finally {
        await owned.drain()
      }
    }
  })

  it('reports held read failures while preserving null settings and default-count backup semantics', async () => {
    const readFailureModes: Array<'settings-read' | 'backup-read'> = ['settings-read', 'backup-read']
    for (const mode of readFailureModes) {
      const owned = new OwnedWork()
      const { tasks, saveManager, notifier } = setup()
      try {
        const readGate = owned.defer<BackgroundTasksSettings | null>(null)
        saveManager.loadSettings.mockReturnValueOnce(readGate.promise)
        const publicRead = mode === 'settings-read'
          ? owned.track(tasks.loadAutoBackupSettings())
          : owned.track(tasks.performAutoBackup())
        const attempt = tasks.prepareExit('exit-read-failed-' + mode)
        owned.track(attempt)
        readGate.reject(new Error('owned settings read failure'))
        await publicRead
        const failure = await attempt
        expectExitState(failure, 'failed')
        expectExitCode(failure, 'BACKGROUND_READ_FAILED')
        expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
        expect(saveManager.backupEntireSaveData).not.toHaveBeenCalled()
        expect(notifier.error).toHaveBeenCalledTimes(mode === 'settings-read' ? 0 : 1)
        if (mode === 'backup-read') {
          expect(notifier.error).toHaveBeenCalledWith('自动备份失败', 'owned settings read failure')
        }
      } finally {
        await owned.drain()
      }
    }

    {
      const owned = new OwnedWork()
      const { tasks, timerHost, saveManager } = setup()
      try {
        for (const invalidId of [undefined, null, '', ' padded ', 'x'.repeat(129), 1]) {
          expectExitCode(await owned.track(tasks.prepareExit(invalidId)), 'INVALID_EXIT_ATTEMPT')
          expectExitCode(await owned.track(tasks.abortExit(invalidId)), 'INVALID_EXIT_ATTEMPT')
          expectExitCode(await owned.track(tasks.commitExit(invalidId)), 'INVALID_EXIT_ATTEMPT')
        }
        expect(saveManager.loadSettings).not.toHaveBeenCalled()
        expect(saveManager.backupEntireSaveData).not.toHaveBeenCalled()
        const unknownExitId = 'exit-unknown-live-id'
        const [unknownAbort, unknownCommit] = await Promise.all([
          owned.track(tasks.abortExit(unknownExitId)),
          owned.track(tasks.commitExit(unknownExitId)),
        ])
        expect([unknownAbort, unknownCommit]).toMatchObject([
          { code: 'STALE_EXIT_ATTEMPT' },
          { code: 'STALE_EXIT_ATTEMPT' },
        ])
        const publicRead = owned.track(tasks.loadAutoBackupSettings())
        await publicRead
        expect(timerHost.count()).toBe(0)
        expect(tasks.state.autoBackupInterval).toBe(0)
        const attempt = tasks.prepareExit('exit-null-settings-1')
        owned.track(attempt)
        expectExitState(await attempt, 'ready')
        expect(saveManager.backupEntireSaveData).not.toHaveBeenCalled()
        await owned.track(tasks.commitExit('exit-null-settings-1'))
      } finally {
        await owned.drain()
      }
    }

    {
      const owned = new OwnedWork()
      const fixture = setup()
      const { tasks, saveManager, notifier, now } = fixture
      try {
        const backup = prepareBackupGate(fixture, owned, { success: true, backupPath: '/owned/backups/drain-null' })
        const publicBackup = owned.track(tasks.performAutoBackup())
        await owned.track(backup.started.promise)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledWith(5)
        const attempt = tasks.prepareExit('exit-null-backup-default-1')
        owned.track(attempt)
        const attemptSettled = watchSettlement(attempt)
        await Promise.resolve()
        expect(attemptSettled()).toBe(false)
        backup.result.resolve({ success: true, backupPath: '/owned/backups/null-settings' })
        await publicBackup
        expectExitState(await attempt, 'ready')
        expect(tasks.state.lastBackupTime).toEqual(now)
        expect(notifier.success).toHaveBeenCalledTimes(1)
        expect(notifier.error).not.toHaveBeenCalled()
        await owned.track(tasks.commitExit('exit-null-backup-default-1'))
      } finally {
        await owned.drain()
      }
    }
  })

  it('keeps confirmed interval events newer than a held settings read and restores their intent on abort', async () => {
    for (const interval of [0, 2]) {
      const owned = new OwnedWork()
      const { tasks, timerHost, eventHost, saveManager } = setup()
      try {
        tasks.register()
        tasks.setAutoBackupInterval(5)
        tasks.startAutoBackupTimer()
        const oldTimerId = timerHost.ids()[0]
        const listener = eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)[0]
        const readGate = owned.defer<BackgroundTasksSettings | null>(null)
        saveManager.loadSettings.mockReturnValueOnce(readGate.promise)
        const publicRead = owned.track(tasks.loadAutoBackupSettings())
        const attempt = tasks.prepareExit('exit-interval-' + interval)
        owned.track(attempt)
        expect(timerHost.count()).toBe(0)

        eventHost.dispatch(AUTO_BACKUP_INTERVAL_CHANGED_EVENT, { interval })
        expect(tasks.state.autoBackupInterval).toBe(interval)
        expect(timerHost.count()).toBe(0)
        expect(eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toEqual([listener])

        readGate.resolve({ autoBackupEnabled: true, autoBackupInterval: 10 })
        await publicRead
        expectExitState(await attempt, 'ready')
        expect(tasks.state.autoBackupInterval).toBe(interval)
        expect(timerHost.count()).toBe(0)

        await owned.track(tasks.abortExit('exit-interval-' + interval))
        expectExitCode(await owned.track(tasks.prepareExit('exit-interval-' + interval)), 'STALE_EXIT_ATTEMPT')
        expect(tasks.state.autoBackupInterval).toBe(interval)
        if (interval === 0) {
          expect(timerHost.count()).toBe(0)
        } else {
          expect(timerHost.count()).toBe(1)
          expect(timerHost.timeoutOf(timerHost.ids()[0])).toBe(120000)
          expect(timerHost.ids()[0]).not.toBe(oldTimerId)
        }
        expect(eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toEqual([listener])
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(1)
        expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
        await owned.track(tasks.dispose())
      } finally {
        await owned.drain()
      }
    }
  })

  it('retires an aborted pending attempt while the replacement lease drains the same work', async () => {
    for (const mode of ['read', 'backup'] as const) {
      const owned = new OwnedWork()
      const fixture = setup()
      const { tasks, timerHost, eventHost, saveManager, notifier, now } = fixture
      try {
        tasks.register()
        tasks.setAutoBackupInterval(5)
        tasks.startAutoBackupTimer()
        let publicWork: Promise<void>
        let backup: ReturnType<typeof prepareBackupGate> | undefined

        if (mode === 'read') {
          const readGate = owned.defer<BackgroundTasksSettings | null>(null)
          saveManager.loadSettings.mockReturnValueOnce(readGate.promise)
          publicWork = owned.track(tasks.loadAutoBackupSettings())
          const oldWorkSettled = watchSettlement(publicWork)
          const oldAttempt = tasks.prepareExit('exit-aborted-old-read')
          owned.track(oldAttempt)
          const oldState = watchSettlement(oldAttempt)
          await owned.track(tasks.abortExit('exit-aborted-old-read'))
          expectExitCode(await oldAttempt, 'STALE_EXIT_ATTEMPT')
          expect(oldState()).toBe(true)
          expect(oldWorkSettled()).toBe(false)
          expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)

          const replacement = tasks.prepareExit('exit-replacement-read')
          owned.track(replacement)
          const replacementState = watchSettlement(replacement)
          await Promise.resolve()
          expect(replacementState()).toBe(false)
          expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
          readGate.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 })
          await publicWork
          expectExitState(await replacement, 'ready')
          expect(timerHost.count()).toBe(0)
          expect(saveManager.backupEntireSaveData).not.toHaveBeenCalled()
        } else {
          saveManager.loadSettings.mockResolvedValueOnce({ autoBackupEnabled: true, maxBackupCount: 5 })
          backup = prepareBackupGate(fixture, owned, { success: true, backupPath: '/owned/backups/drain-abort' })
          publicWork = owned.track(tasks.performAutoBackup())
          await owned.track(backup.started.promise)
          const oldAttempt = tasks.prepareExit('exit-aborted-old-backup')
          owned.track(oldAttempt)
          const oldState = watchSettlement(oldAttempt)
          const oldWorkSettled = watchSettlement(publicWork)
          await owned.track(tasks.abortExit('exit-aborted-old-backup'))
          expectExitCode(await oldAttempt, 'STALE_EXIT_ATTEMPT')
          expect(oldState()).toBe(true)
          expect(oldWorkSettled()).toBe(false)
          expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
          expect(saveManager.backupEntireSaveData).toHaveBeenCalledWith(5)

          const replacement = tasks.prepareExit('exit-replacement-backup')
          owned.track(replacement)
          const replacementState = watchSettlement(replacement)
          await Promise.resolve()
          expect(replacementState()).toBe(false)
          backup.result.resolve({ success: true, backupPath: '/owned/backups/after-abort' })
          await publicWork
          expectExitState(await replacement, 'ready')
          expect(tasks.state.lastBackupTime).toEqual(now)
          expect(notifier.success).toHaveBeenCalledTimes(1)
          expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
        }

        const committedId = mode === 'read' ? 'exit-replacement-read' : 'exit-replacement-backup'
        await owned.track(tasks.commitExit(committedId))
        expectExitCode(await owned.track(tasks.prepareExit(committedId)), 'STALE_EXIT_ATTEMPT')
        expectExitCode(await owned.track(tasks.abortExit(committedId)), 'STALE_EXIT_ATTEMPT')
        expectExitCode(await owned.track(tasks.commitExit(committedId)), 'STALE_EXIT_ATTEMPT')
        expectExitCode(await owned.track(tasks.prepareExit('exit-after-commit')), 'EXIT_BACKGROUND_ENDED')
        expectExitCode(await owned.track(tasks.abortExit('exit-after-commit')), 'EXIT_BACKGROUND_ENDED')
        expectExitCode(await owned.track(tasks.commitExit('exit-after-commit')), 'EXIT_BACKGROUND_ENDED')
        expect(timerHost.count()).toBe(0)
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
      } finally {
        await owned.drain()
      }
    }
  })

  it('drains old-generation I/O across ordinary dispose/register without letting late A mutate B', async () => {
    const runOldRead = async (): Promise<void> => {
      const owned = new OwnedWork()
      const fixture = setup()
      const { tasks, timerHost, eventHost, saveManager, notifier, now } = fixture
      try {
        tasks.register()
        tasks.setAutoBackupInterval(5)
        tasks.startAutoBackupTimer()
        const oldTimerId = timerHost.ids()[0]
        const oldListener = eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)[0]
        const oldReadGate = owned.defer<BackgroundTasksSettings | null>(null)
        saveManager.loadSettings
          .mockReturnValueOnce(oldReadGate.promise)
          .mockResolvedValueOnce({ autoBackupEnabled: true, autoBackupInterval: 2 })
          .mockResolvedValueOnce({ autoBackupEnabled: true, maxBackupCount: 7 })
        const oldRead = owned.track(tasks.loadAutoBackupSettings())
        const oldAttempt = tasks.prepareExit('exit-generation-a-read')
        owned.track(oldAttempt)
        const oldAttemptState = watchSettlement(oldAttempt)

        tasks.dispose()
        expectExitCode(await oldAttempt, 'EXIT_BACKGROUND_ENDED')
        expect(oldAttemptState()).toBe(true)
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
        expect(eventHost.removedListeners(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toEqual([oldListener])
        expect(timerHost.count()).toBe(0)
        expect(timerHost.clearCount(oldTimerId)).toBe(1)
        const oldAWorkState = watchSettlement(oldRead)
        await Promise.resolve()
        expect(oldAWorkState()).toBe(false)

        tasks.dispose()
        tasks.register()
        const bListener = eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)[0]
        tasks.register()
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(1)
        expect(eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toEqual([bListener])

        const bSettings = owned.track(tasks.loadAutoBackupSettings())
        await bSettings
        expect(tasks.state.autoBackupInterval).toBe(2)
        tasks.startAutoBackupTimer()
        expect(timerHost.count()).toBe(1)
        const bTimerId = timerHost.ids()[0]
        const bBackup = prepareBackupGate(fixture, owned, { success: true, backupPath: '/owned/backups/drain-b-read' })
        const bWork = owned.track(tasks.performAutoBackup())
        await owned.track(bBackup.started.promise)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledWith(7)
        const bAttempt = tasks.prepareExit('exit-generation-b-read')
        owned.track(bAttempt)
        const bAttemptState = watchSettlement(bAttempt)
        bBackup.result.resolve({ success: true, backupPath: '/owned/backups/b-read' })
        await bWork
        expect(notifier.success).toHaveBeenCalledTimes(1)
        expect(notifier.success).toHaveBeenCalledWith('自动备份成功', '存档已备份到: /owned/backups/b-read')
        expect(tasks.state.lastBackupTime).toEqual(now)
        await Promise.resolve()
        expect(bAttemptState()).toBe(false)
        expect(oldAWorkState()).toBe(false)

        oldReadGate.resolve({ autoBackupEnabled: true, autoBackupInterval: 9 })
        await oldRead
        expectExitState(await bAttempt, 'ready')
        expect(tasks.state.autoBackupInterval).toBe(2)
        expect(tasks.state.lastBackupTime).toEqual(now)
        expect(notifier.success).toHaveBeenCalledTimes(1)
        expect(notifier.error).not.toHaveBeenCalled()
        expect(timerHost.count()).toBe(0)
        expect(timerHost.timeoutOf(bTimerId)).toBe(120000)
        expect(saveManager.loadSettings).toHaveBeenCalledTimes(3)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)

        const callsBeforeCommit = {
          loads: saveManager.loadSettings.mock.calls.length,
          backups: saveManager.backupEntireSaveData.mock.calls.length,
        }
        await owned.track(tasks.commitExit('exit-generation-b-read'))
        expect(saveManager.loadSettings).toHaveBeenCalledTimes(callsBeforeCommit.loads)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(callsBeforeCommit.backups)
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
        expect(eventHost.removedListeners(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toEqual([oldListener, bListener])
        tasks.register()
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
        expect(timerHost.count()).toBe(0)
        expectExitCode(await owned.track(tasks.prepareExit('exit-generation-b-after-commit')), 'EXIT_BACKGROUND_ENDED')
      } finally {
        await owned.drain()
      }
    }

    const runOldBackup = async (
      label: string,
      settleOld: (gate: Deferred<BackgroundTasksBackupResult>) => void,
      expectedErrorCalls: number,
    ): Promise<void> => {
      const owned = new OwnedWork()
      const fixture = setup()
      const { tasks, timerHost, eventHost, saveManager, notifier, now } = fixture
      try {
        tasks.register()
        tasks.setAutoBackupInterval(5)
        tasks.startAutoBackupTimer()
        const oldTimerId = timerHost.ids()[0]
        const oldListener = eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)[0]
        saveManager.loadSettings
          .mockResolvedValueOnce({ autoBackupEnabled: true, maxBackupCount: 5 })
          .mockResolvedValueOnce({ autoBackupEnabled: true, autoBackupInterval: 2 })
          .mockResolvedValueOnce({ autoBackupEnabled: true, maxBackupCount: 7 })
        const oldBackup = prepareBackupGate(fixture, owned, { success: true, backupPath: '/owned/backups/drain-old-' + label })
        const oldWork = owned.track(tasks.performAutoBackup())
        await owned.track(oldBackup.started.promise)
        const oldAttempt = tasks.prepareExit('exit-generation-a-backup-' + label)
        owned.track(oldAttempt)
        const oldAttemptState = watchSettlement(oldAttempt)

        tasks.dispose()
        expectExitCode(await oldAttempt, 'EXIT_BACKGROUND_ENDED')
        expect(oldAttemptState()).toBe(true)
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
        expect(eventHost.removedListeners(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toEqual([oldListener])
        expect(timerHost.count()).toBe(0)
        expect(timerHost.clearCount(oldTimerId)).toBe(1)
        const oldAWorkState = watchSettlement(oldWork)
        await Promise.resolve()
        expect(oldAWorkState()).toBe(false)

        tasks.dispose()
        tasks.register()
        const bListener = eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)[0]
        tasks.register()
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(1)
        expect(eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toEqual([bListener])

        const bSettings = owned.track(tasks.loadAutoBackupSettings())
        await bSettings
        expect(tasks.state.autoBackupInterval).toBe(2)
        tasks.startAutoBackupTimer()
        expect(timerHost.count()).toBe(1)
        const bTimerId = timerHost.ids()[0]
        const bBackup = prepareBackupGate(fixture, owned, { success: true, backupPath: '/owned/backups/drain-b-backup' })
        const bWork = owned.track(tasks.performAutoBackup())
        await owned.track(bBackup.started.promise)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(2)
        expect(saveManager.backupEntireSaveData).toHaveBeenNthCalledWith(1, 5)
        expect(saveManager.backupEntireSaveData).toHaveBeenNthCalledWith(2, 7)
        const bAttempt = tasks.prepareExit('exit-generation-b-backup-' + label)
        owned.track(bAttempt)
        const bAttemptState = watchSettlement(bAttempt)
        bBackup.result.resolve({ success: true, backupPath: '/owned/backups/b-backup-' + label })
        await bWork
        expect(notifier.success).toHaveBeenCalledTimes(1)
        expect(notifier.success).toHaveBeenCalledWith('自动备份成功', '存档已备份到: /owned/backups/b-backup-' + label)
        expect(tasks.state.lastBackupTime).toEqual(now)
        await Promise.resolve()
        expect(bAttemptState()).toBe(false)
        expect(oldAWorkState()).toBe(false)

        settleOld(oldBackup.result)
        await oldWork
        expectExitState(await bAttempt, 'ready')
        expect(tasks.state.autoBackupInterval).toBe(2)
        expect(tasks.state.lastBackupTime).toEqual(now)
        expect(notifier.success).toHaveBeenCalledTimes(1)
        expect(notifier.error).toHaveBeenCalledTimes(expectedErrorCalls)
        expect(timerHost.count()).toBe(0)
        expect(timerHost.timeoutOf(bTimerId)).toBe(120000)
        expect(saveManager.loadSettings).toHaveBeenCalledTimes(3)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(2)

        const callsBeforeCommit = {
          loads: saveManager.loadSettings.mock.calls.length,
          backups: saveManager.backupEntireSaveData.mock.calls.length,
        }
        await owned.track(tasks.commitExit('exit-generation-b-backup-' + label))
        expect(saveManager.loadSettings).toHaveBeenCalledTimes(callsBeforeCommit.loads)
        expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(callsBeforeCommit.backups)
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
        expect(eventHost.removedListeners(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toEqual([oldListener, bListener])
        tasks.register()
        expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
        expect(timerHost.count()).toBe(0)
        expectExitCode(await owned.track(tasks.prepareExit('exit-generation-b-after-commit-' + label)), 'EXIT_BACKGROUND_ENDED')
      } finally {
        await owned.drain()
      }
    }

    await runOldRead()
    await runOldBackup('true', (gate) => gate.resolve({ success: true, backupPath: '/owned/backups/late-true' }), 0)
    await runOldBackup('false', (gate) => gate.resolve({ success: false, error: 'late old backup false' }), 0)
    await runOldBackup('reject', (gate) => gate.reject(new Error('late old backup reject')), 0)
  })
})

