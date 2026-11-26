/**
 * Round 22C4：App 自动备份后台任务域 —— 设置读取、interval 状态、定时器启停、备份执行、
 * 设置变更事件监听与卸载清理的单一实现。
 *
 * 本文件是以下 App 自动备份行为的唯一实现：
 * - state.autoBackupInterval（默认 0，分钟；0 表示禁用）
 * - state.autoBackupTimer（注入 timer host 返回的句柄，默认 number | null）
 * - state.lastBackupTime（默认 null）
 * - loadAutoBackupSettings：读取 settings，autoBackupEnabled 为 true 时 interval =
 *   settings.autoBackupInterval || 5，否则 0；加载后按 interval 启停定时器；
 *   settings 缺失或加载失败不抛出未处理拒绝
 * - performAutoBackup：再次读取 settings，maxBackupCount = settings?.maxBackupCount || 5，
 *   调用 saveManager.backupEntireSaveData(maxBackups)；成功更新 lastBackupTime 并成功通知，
 *   success:false / 抛错走失败通知且不更新 lastBackupTime
 * - startAutoBackupTimer：先停止既有 timer；interval <= 0 不创建 timer；
 *   interval 毫秒值严格为 autoBackupInterval * 60 * 1000
 * - setAutoBackupInterval / stopAutoBackupTimer / dispose（清除 timer 与 listener，幂等）
 * - auto-backup-interval-changed 事件：interval || 0 更新后重启 timer；
 *   listener 使用稳定函数引用，register() 只注册一次，dispose() 精确移除
 *
 * 依赖注入（不复制整个 App 实例；不含 any/as any/@ts-ignore/@ts-nocheck/unknown as X/宽泛索引签名）：
 * - saveManager：最小接口（仅 loadSettings / backupEntireSaveData）
 * - notifier：最小通知接口（仅 success / error）
 * - timerHost：setInterval/clearInterval（可注入；生产默认 window）
 * - eventHost：可注入的 legacy test host；生产默认使用 rendererEventBus
 * - now()：返回当前时间的 getter（可注入以稳定测试 lastBackupTime）
 *
 * 使用时长跟踪、文件丢失检测、缩放提示、安全键等其他后台任务不在本域，继续留在 App.vue。
 */
import { reactive } from 'vue'
import { onRendererEvent } from '../services/rendererEventBus'

/** 自动备份设置中 autoBackupInterval 缺失/为 0 时的默认值（分钟）。 */
export const DEFAULT_AUTO_BACKUP_INTERVAL = 5
/** 自动备份设置中 maxBackupCount 缺失/为 0 时的默认保留数量。 */
export const DEFAULT_MAX_BACKUP_COUNT = 5
/** auto-backup-interval-changed 事件名。 */
export const AUTO_BACKUP_INTERVAL_CHANGED_EVENT = 'auto-backup-interval-changed'

/** 自动备份所需的 settings 最小字段。 */
export interface BackgroundTasksSettings {
  autoBackupEnabled?: boolean
  autoBackupInterval?: number
  maxBackupCount?: number
}

/** 自动备份备份结果。 */
export interface BackgroundTasksBackupResult {
  success: boolean
  backupPath?: string
  error?: string
}

/** SaveManager 所需最小接口（自动备份域只依赖这两个方法）。 */
export interface BackgroundTasksSaveManager {
  loadSettings(): Promise<BackgroundTasksSettings | null>
  backupEntireSaveData(maxBackups?: number): Promise<BackgroundTasksBackupResult>
}

/** 通知服务所需最小接口（仅 success/error）。 */
export interface BackgroundTasksNotifier {
  success(title: string, message: string): unknown
  error(title: string, message: string): unknown
}

/** 定时器 host 所需最小接口。 */
export interface BackgroundTasksTimerHost {
  setInterval(handler: () => void, timeout: number): number
  clearInterval(timer: number): void
}

/** 设置变更事件 detail。 */
export interface BackgroundTasksIntervalDetail {
  interval?: number
}

/** Legacy event host seam retained for focused tests. */
export interface BackgroundTasksEventHost {
  addEventListener(type: string, listener: (event: CustomEvent<BackgroundTasksIntervalDetail>) => void): void
  removeEventListener(type: string, listener: (event: CustomEvent<BackgroundTasksIntervalDetail>) => void): void
}

export interface BackgroundTasksState {
  autoBackupInterval: number
  autoBackupTimer: number | null
  lastBackupTime: Date | null
}

type BackgroundTasksExitFailureCode = 'BACKGROUND_READ_FAILED' | 'BACKGROUND_BACKUP_FAILED'

export type BackgroundTasksExitResult =
  | { status: 'ready'; id: string }
  | { status: 'failed'; id: string; code: BackgroundTasksExitFailureCode }
  | { status: 'aborted'; id: string }
  | { status: 'committed'; id: string }
  | { status: 'ended'; id: string; code: 'EXIT_BACKGROUND_ENDED' }
  | { status: 'invalid'; code: 'INVALID_EXIT_ATTEMPT' }
  | { status: 'stale'; id: string; code: 'STALE_EXIT_ATTEMPT' }
  | { status: 'busy'; id: string; code: 'EXIT_ATTEMPT_BUSY' }
  | { status: 'not-prepared'; id: string; code: 'EXIT_NOT_PREPARED' }

interface BackgroundTasksAcceptedWork {
  generation: number
  completion: Promise<void>
  failureCode: BackgroundTasksExitFailureCode | null
}

interface BackgroundTasksExitLease {
  id: string
  generation: number
  state: 'pending' | 'ready' | 'failed' | 'aborted' | 'ended' | 'committed'
  promise: Promise<BackgroundTasksExitResult>
  resolve(result: BackgroundTasksExitResult): void
}

export interface BackgroundTasksApi {
  state: BackgroundTasksState
  register(): void
  loadAutoBackupSettings(): Promise<void>
  performAutoBackup(): Promise<void>
  setAutoBackupInterval(interval: number): void
  startAutoBackupTimer(): void
  stopAutoBackupTimer(): void
  dispose(): void
  prepareExit(id: unknown): Promise<BackgroundTasksExitResult>
  abortExit(id: unknown): BackgroundTasksExitResult
  commitExit(id: unknown): BackgroundTasksExitResult
}

export interface BackgroundTasksDeps {
  saveManager: BackgroundTasksSaveManager
  notifier: BackgroundTasksNotifier
  timerHost?: BackgroundTasksTimerHost
  eventHost?: BackgroundTasksEventHost
  now?: () => Date
}

function defaultTimerHost(): BackgroundTasksTimerHost | null {
  return typeof window !== 'undefined' ? window : null
}

function defaultNow(): Date {
  return new Date()
}

/** 从 unknown 错误中提取可读 message（无类型断言逃逸）。 */
interface ErrorLike {
  message: unknown
}

function hasMessage(error: unknown): error is ErrorLike {
  return typeof error === 'object' && error !== null && 'message' in error
}

function errorMessage(error: unknown): string {
  if (hasMessage(error) && typeof error.message === 'string' && error.message.length > 0) {
    return error.message
  }
  return String(error)
}
export function useBackgroundTasks(deps: BackgroundTasksDeps): BackgroundTasksApi {
  const { saveManager, notifier } = deps
  const timerHost = deps.timerHost ?? defaultTimerHost()
  const eventHost = deps.eventHost
  const now = deps.now ?? defaultNow

  const state = reactive<BackgroundTasksState>({
    autoBackupInterval: 0,
    autoBackupTimer: null,
    lastBackupTime: null,
  })

  let listenerRegistered = false
  let unsubscribeRendererEvent: (() => void) | null = null
  /** dispose/reactivation remains a reusable lifecycle until commitExit succeeds. */
  let lifecycleActive = true
  let generation = 0
  let intervalEventRevision = 0
  let latestDisabledIntervalEventRevision = 0
  let schedulingRequested = false
  let exitCommitted = false
  let activeExitLease: BackgroundTasksExitLease | null = null
  const retiredExitIds = new Set<string>()
  const acceptedWorks = new Set<BackgroundTasksAcceptedWork>()

  function canStartWork(): boolean {
    return lifecycleActive && !exitCommitted && activeExitLease === null
  }

  function trackAcceptedWork(run: (work: BackgroundTasksAcceptedWork) => Promise<void>): Promise<void> {
    let resolveCompletion!: () => void
    const completion = new Promise<void>((resolve) => {
      resolveCompletion = resolve
    })
    const work: BackgroundTasksAcceptedWork = {
      generation,
      completion,
      failureCode: null,
    }
    acceptedWorks.add(work)

    let operation: Promise<void>
    try {
      operation = run(work)
    } catch (error) {
      operation = Promise.reject(error)
    }

    const settle = (): void => {
      acceptedWorks.delete(work)
      resolveCompletion()
    }
    void operation.then(settle, settle)
    return operation
  }

  function stopTimerHandle(): void {
    if (state.autoBackupTimer !== null) {
      if (timerHost) timerHost.clearInterval(state.autoBackupTimer)
      state.autoBackupTimer = null
      console.log('已停止自动备份定时器')
    }
  }

  function reconcileTimer(): void {
    stopTimerHandle()
    if (!lifecycleActive || exitCommitted || activeExitLease !== null) return
    if (!schedulingRequested || state.autoBackupInterval <= 0) {
      if (state.autoBackupInterval <= 0) console.log('自动备份已禁用')
      return
    }

    const intervalMs = state.autoBackupInterval * 60 * 1000
    console.log('启动自动备份定时器，间隔: ' + state.autoBackupInterval + ' 分钟 (' + intervalMs + ' 毫秒)')
    if (!timerHost) return
    state.autoBackupTimer = timerHost.setInterval(() => {
      void performAutoBackup()
    }, intervalMs)
  }

  function onAutoBackupIntervalChanged(detail: BackgroundTasksIntervalDetail): void {
    if (!lifecycleActive || exitCommitted) return
    const interval = detail.interval || 0
    intervalEventRevision += 1
    if (interval <= 0) latestDisabledIntervalEventRevision = intervalEventRevision
    state.autoBackupInterval = interval
    schedulingRequested = interval > 0
    console.log('自动备份时间间隔已更新:', state.autoBackupInterval, '分钟')
    reconcileTimer()
  }

  function onAutoBackupIntervalChangedEvent(event: CustomEvent<BackgroundTasksIntervalDetail>): void {
    onAutoBackupIntervalChanged(event.detail)
  }

  function loadAutoBackupSettings(): Promise<void> {
    if (!canStartWork()) return Promise.resolve()
    return trackAcceptedWork(async (work) => {
      const startedAt = work.generation
      const startedIntervalEventRevision = intervalEventRevision
      let settings: BackgroundTasksSettings | null
      try {
        settings = await saveManager.loadSettings()
      } catch (error) {
        if (generation !== startedAt) return
        work.failureCode = 'BACKGROUND_READ_FAILED'
        console.warn('加载自动备份设置失败:', error)
        return
      }

      if (generation !== startedAt) return
      if (intervalEventRevision !== startedIntervalEventRevision) return
      if (settings) {
        const interval = settings.autoBackupEnabled
          ? settings.autoBackupInterval || DEFAULT_AUTO_BACKUP_INTERVAL
          : 0
        state.autoBackupInterval = interval
        schedulingRequested = interval > 0
        console.log('已加载自动备份设置:', settings.autoBackupEnabled ? state.autoBackupInterval + ' 分钟' : '已禁用')
        try {
          reconcileTimer()
        } catch (error) {
          if (generation !== startedAt) return
          console.warn('加载自动备份设置失败:', error)
        }
      }
    })
  }

  function performAutoBackup(): Promise<void> {
    if (!canStartWork()) return Promise.resolve()
    return trackAcceptedWork(async (work) => {
      const startedAt = work.generation
      const startedIntervalEventRevision = intervalEventRevision
      console.log('开始执行自动备份...')

      let settings: BackgroundTasksSettings | null
      try {
        settings = await saveManager.loadSettings()
      } catch (error) {
        if (generation !== startedAt) return
        work.failureCode = 'BACKGROUND_READ_FAILED'
        console.error('执行自动备份失败:', error)
        notifier.error('自动备份失败', errorMessage(error))
        return
      }

      if (generation !== startedAt) return
      if (latestDisabledIntervalEventRevision > startedIntervalEventRevision) return
      const maxBackups = settings?.maxBackupCount || DEFAULT_MAX_BACKUP_COUNT

      let result: BackgroundTasksBackupResult
      try {
        result = await saveManager.backupEntireSaveData(maxBackups)
      } catch (error) {
        if (generation !== startedAt) return
        work.failureCode = 'BACKGROUND_BACKUP_FAILED'
        console.error('执行自动备份失败:', error)
        notifier.error('自动备份失败', errorMessage(error))
        return
      }

      if (generation !== startedAt) return
      if (result.success) {
        state.lastBackupTime = now()
        console.log('自动备份成功:', result.backupPath)
        try {
          notifier.success('自动备份成功', '存档已备份到: ' + (result.backupPath ?? ''))
        } catch (error) {
          console.error('执行自动备份失败:', error)
          notifier.error('自动备份失败', errorMessage(error))
        }
      } else {
        work.failureCode = 'BACKGROUND_BACKUP_FAILED'
        console.error('自动备份失败:', result.error)
        notifier.error('自动备份失败', result.error ?? '未知错误')
      }
    })
  }

  function startAutoBackupTimer(): void {
    if (!canStartWork()) return
    schedulingRequested = state.autoBackupInterval > 0
    reconcileTimer()
  }

  function stopAutoBackupTimer(): void {
    schedulingRequested = false
    stopTimerHandle()
  }

  function setAutoBackupInterval(interval: number): void {
    if (exitCommitted || activeExitLease !== null) return
    state.autoBackupInterval = interval
  }

  function register(): void {
    if (exitCommitted || activeExitLease !== null) return
    if (!lifecycleActive) {
      lifecycleActive = true
      generation += 1
    }
    if (listenerRegistered) return
    if (eventHost) {
      eventHost.addEventListener(AUTO_BACKUP_INTERVAL_CHANGED_EVENT, onAutoBackupIntervalChangedEvent)
    } else {
      unsubscribeRendererEvent = onRendererEvent('auto-backup-interval-changed', onAutoBackupIntervalChanged)
    }
    listenerRegistered = true
  }

  function deactivateLifecycle(): void {
    if (!lifecycleActive) return
    lifecycleActive = false
    generation += 1
    schedulingRequested = false
    stopTimerHandle()
    if (listenerRegistered && eventHost) {
      eventHost.removeEventListener(AUTO_BACKUP_INTERVAL_CHANGED_EVENT, onAutoBackupIntervalChangedEvent)
      listenerRegistered = false
    } else if (listenerRegistered) {
      unsubscribeRendererEvent?.()
      unsubscribeRendererEvent = null
      listenerRegistered = false
    }
  }

  function dispose(): void {
    if (exitCommitted) return
    const lease = activeExitLease
    if (lease) {
      activeExitLease = null
      retiredExitIds.add(lease.id)
      if (lease.state === 'pending') {
        lease.state = 'ended'
        lease.resolve({ status: 'ended', id: lease.id, code: 'EXIT_BACKGROUND_ENDED' })
      } else {
        lease.state = 'ended'
      }
    }
    deactivateLifecycle()
  }

  function isValidExitId(id: unknown): id is string {
    return typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id
  }

  function invalidExitResult(): BackgroundTasksExitResult {
    return { status: 'invalid', code: 'INVALID_EXIT_ATTEMPT' }
  }

  function staleExitResult(id: string): BackgroundTasksExitResult {
    return { status: 'stale', id, code: 'STALE_EXIT_ATTEMPT' }
  }

  function endedExitResult(id: string): BackgroundTasksExitResult {
    return { status: 'ended', id, code: 'EXIT_BACKGROUND_ENDED' }
  }

  function notPreparedExitResult(id: string): BackgroundTasksExitResult {
    return { status: 'not-prepared', id, code: 'EXIT_NOT_PREPARED' }
  }

  function prepareExit(id: unknown): Promise<BackgroundTasksExitResult> {
    if (!isValidExitId(id)) return Promise.resolve(invalidExitResult())
    if (retiredExitIds.has(id)) return Promise.resolve(staleExitResult(id))
    if (exitCommitted || !lifecycleActive) return Promise.resolve(endedExitResult(id))

    const currentLease = activeExitLease
    if (currentLease) {
      if (currentLease.id === id) return currentLease.promise
      return Promise.resolve({ status: 'busy', id, code: 'EXIT_ATTEMPT_BUSY' })
    }

    let resolveLease!: (result: BackgroundTasksExitResult) => void
    const promise = new Promise<BackgroundTasksExitResult>((resolve) => {
      resolveLease = resolve
    })
    const lease: BackgroundTasksExitLease = {
      id,
      generation,
      state: 'pending',
      promise,
      resolve: resolveLease,
    }
    activeExitLease = lease
    const capturedWorks = Array.from(acceptedWorks)
    stopTimerHandle()

    void Promise.all(capturedWorks.map((work) => work.completion)).then(() => {
      if (activeExitLease !== lease || lease.state !== 'pending') return
      const failedWork = capturedWorks.find((work) =>
        work.generation === lease.generation && work.failureCode !== null,
      )
      if (failedWork?.failureCode) {
        lease.state = 'failed'
        lease.resolve({ status: 'failed', id, code: failedWork.failureCode })
        return
      }
      lease.state = 'ready'
      lease.resolve({ status: 'ready', id })
    })

    return promise
  }

  function abortExit(id: unknown): BackgroundTasksExitResult {
    if (!isValidExitId(id)) return invalidExitResult()
    if (retiredExitIds.has(id)) return staleExitResult(id)
    if (exitCommitted || !lifecycleActive) return endedExitResult(id)

    const lease = activeExitLease
    if (!lease) return staleExitResult(id)
    if (lease.id !== id) return staleExitResult(id)

    activeExitLease = null
    retiredExitIds.add(id)
    if (lease.state === 'pending') {
      lease.state = 'aborted'
      lease.resolve(staleExitResult(id))
    } else {
      lease.state = 'aborted'
    }
    reconcileTimer()
    return { status: 'aborted', id }
  }

  function commitExit(id: unknown): BackgroundTasksExitResult {
    if (!isValidExitId(id)) return invalidExitResult()
    if (retiredExitIds.has(id)) return staleExitResult(id)
    if (exitCommitted || !lifecycleActive) return endedExitResult(id)

    const lease = activeExitLease
    if (!lease) return staleExitResult(id)
    if (lease.id !== id) return staleExitResult(id)
    if (lease.state !== 'ready') return notPreparedExitResult(id)

    activeExitLease = null
    retiredExitIds.add(id)
    lease.state = 'committed'
    exitCommitted = true
    deactivateLifecycle()
    return { status: 'committed', id }
  }

  return {
    state,
    register,
    loadAutoBackupSettings,
    performAutoBackup,
    setAutoBackupInterval,
    startAutoBackupTimer,
    stopAutoBackupTimer,
    dispose,
    prepareExit,
    abortExit,
    commitExit,
  }
}

