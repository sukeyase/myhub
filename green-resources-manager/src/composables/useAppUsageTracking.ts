/**
 * Round 22C5：App 应用使用时长跟踪生命周期收敛 —— SaveManager.startUsageTracking /
 * endUsageTracking 的启动、停止、重复调用、pending 竞态与卸载清理的单一实现。
 *
 * 生命周期语义：
 * - start()：idle 时启动一次；starting 时共享同一 in-flight 启动（不产生第二个调用）；
 *   active 时幂等无操作；disposed 后安全无副作用（本状态域无重注册需求）。
 * - dispose()/stop()（唯一生命周期结束实现 endTransition 的两个入口）：
 *   - active 时调用 endUsageTracking 恰好一次；
 *   - starting（start 仍 pending）时标记停止请求，待 start 成功后串联一次 end，
 *     不留下已启动但未结束的会话；start 最终失败则不得错误调用 end；
 *   - 重复调用完全幂等，不重复 end；
 *   - 不产生 unhandled rejection；旧异步结果不得在卸载后恢复活跃状态。
 * - start/end 抛错维持当前容错语义：日志记录，不阻断 App 启动/卸载。
 *
 * 依赖注入（不复制 App 实例；不含 any/as any/@ts-ignore/@ts-nocheck/unknown as X/宽泛索引签名）：
 * - saveManager：最小接口（仅 startUsageTracking / endUsageTracking）；
 * - logger：最小日志接口（log/error），生产默认 console。
 *
 * 不使用真实 timer（本状态域没有周期任务需求）；不更改 SaveManager 持久化格式或 IPC 行为。
 */

/** 使用时长跟踪生命周期阶段。 */
type AppUsageTrackingPhase = 'idle' | 'starting' | 'active' | 'ended'

/** SaveManager 所需最小接口（使用时长域只依赖这两个方法）。 */
export interface AppUsageTrackingSaveManager {
  startUsageTracking(): Promise<boolean>
  endUsageTracking(): Promise<boolean>
  checkpointUsageTracking?(): Promise<boolean>
}

/** 日志所需最小接口（保持当前成功/失败语义；错误不转为用户通知）。 */
export interface AppUsageTrackingLogger {
  log(message: string): void
  error(message: string, error: unknown): void
}

export interface AppUsageTrackingDeps {
  saveManager: AppUsageTrackingSaveManager
  logger?: AppUsageTrackingLogger
}

export interface AppUsageTrackingExitResult {
  ok: boolean
  code?: string
}

export interface AppUsageTrackingApi {
  start(): Promise<void>
  stop(): Promise<void>
  checkpoint(): Promise<boolean>
  dispose(): void
  prepareExit(id: string): Promise<AppUsageTrackingExitResult>
  abortExit(id: string): AppUsageTrackingExitResult
  commitExit(id: string): Promise<AppUsageTrackingExitResult>
}

type AppUsageTrackingStartOutcome =
  | { ok: true }
  | { ok: false; kind: 'false' }
  | { ok: false; kind: 'throw'; error: unknown }

interface AppUsageTrackingEndOutcome {
  ok: boolean
}

type AppUsageTrackingExitLeasePhase = 'preparing' | 'ready' | 'committing'

interface AppUsageTrackingExitLease {
  id: string
  phase: AppUsageTrackingExitLeasePhase
  preparePromise: Promise<AppUsageTrackingExitResult>
  commitPromise: Promise<AppUsageTrackingExitResult> | null
}

const defaultLogger: AppUsageTrackingLogger = {
  log: (message) => console.log(message),
  error: (message, error) => console.error(message, error),
}

export function useAppUsageTracking(deps: AppUsageTrackingDeps): AppUsageTrackingApi {
  const { saveManager } = deps
  const logger = deps.logger ?? defaultLogger

  let phase: AppUsageTrackingPhase = 'idle'
  let startInFlight: Promise<void> | null = null
  let startOutcomeInFlight: Promise<AppUsageTrackingStartOutcome> | null = null
  /** All stop callers share the single end operation until it settles. */
  let endInFlight: Promise<void> | null = null
  let endOutcomeInFlight: Promise<AppUsageTrackingEndOutcome> | null = null
  let endSaveFailed = false
  /** dispose/stop 后永久失效：后续 start 安全无副作用（无重注册需求）。 */
  let disposed = false
  /** start 仍 pending 时收到结束请求：成功后必须串联一次 end。 */
  let endRequestedWhileStarting = false
  let activeExitLease: AppUsageTrackingExitLease | null = null
  const retiredExitAttemptIds = new Set<string>()

  async function runEnd(): Promise<AppUsageTrackingEndOutcome> {
    try {
      const ended = await saveManager.endUsageTracking()
      if (ended) {
        logger.log('应用使用时长跟踪已停止')
        return { ok: true }
      } else {
        logger.error('停止应用使用时长跟踪失败:', new Error('使用时长结束保存返回 false'))
        return { ok: false }
      }
    } catch (error) {
      logger.error('停止应用使用时长跟踪失败:', error)
      return { ok: false }
    }
  }

  function runEndOnce(): Promise<AppUsageTrackingEndOutcome> {
    if (!endOutcomeInFlight) {
      endOutcomeInFlight = runEnd()
      endInFlight = endOutcomeInFlight.then(() => undefined)
      void endInFlight.catch(() => undefined)
    }
    return endOutcomeInFlight
  }

  function runEndOnceVoid(): Promise<void> {
    runEndOnce()
    return endInFlight ?? Promise.resolve()
  }

  async function beginStart(): Promise<AppUsageTrackingStartOutcome> {
    try {
      const started = await saveManager.startUsageTracking()
      return started ? { ok: true } : { ok: false, kind: 'false' }
    } catch (error) {
      return { ok: false, kind: 'throw', error }
    }
  }

  async function finishStart(startOutcome: Promise<AppUsageTrackingStartOutcome>): Promise<void> {
    try {
      const outcome = await startOutcome
      if (phase !== 'starting') return
      if (outcome.ok === false) {
        if (outcome.kind === 'throw') throw outcome.error
        phase = 'ended'
        logger.error('开始应用使用时长跟踪失败:', new Error('使用时长启动保存返回 false'))
        return
      }
      if (endRequestedWhileStarting) {
        // 卸载发生在 start pending 期间：串联一次 end，不留下已启动未结束的会话
        phase = 'ended'
        await runEndOnce()
      } else {
        phase = 'active'
        logger.log('应用使用时长跟踪已开始')
      }
    } catch (error) {
      if (phase !== 'starting') return
      phase = 'ended'
      logger.error('开始应用使用时长跟踪失败:', error)
    }
  }

  function start(): Promise<void> {
    if (disposed || phase === 'active' || phase === 'ended') return Promise.resolve()
    if (phase === 'starting' && startInFlight) return startInFlight
    if (activeExitLease) return Promise.resolve()
    phase = 'starting'
    startOutcomeInFlight = beginStart()
    startInFlight = finishStart(startOutcomeInFlight)
    return startInFlight
  }

  function isValidExitAttemptId(id: string): boolean {
    return id.length > 0 && id.length <= 128 && id.trim() === id
  }

  function retireExitLease(lease: AppUsageTrackingExitLease): void {
    retiredExitAttemptIds.add(lease.id)
    if (activeExitLease === lease) activeExitLease = null
  }

  function retireLeaseForLegacyEnd(): void {
    const lease = activeExitLease
    if (lease && lease.phase !== 'committing') retireExitLease(lease)
  }

  async function finishExitPreparation(
    lease: AppUsageTrackingExitLease,
    startOutcome: Promise<AppUsageTrackingStartOutcome>,
  ): Promise<AppUsageTrackingExitResult> {
    const outcome = await startOutcome
    if (activeExitLease !== lease || lease.phase !== 'preparing') {
      return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
    }
    if (!outcome.ok) {
      retireExitLease(lease)
      return { ok: false, code: 'USAGE_START_FAILED' }
    }
    lease.phase = 'ready'
    return { ok: true }
  }

  function prepareExit(id: string): Promise<AppUsageTrackingExitResult> {
    if (!isValidExitAttemptId(id)) return Promise.resolve({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
    if (retiredExitAttemptIds.has(id)) return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

    if (activeExitLease) {
      if (activeExitLease.id !== id) return Promise.resolve({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      return activeExitLease.preparePromise
    }
    if (disposed || phase === 'ended') return Promise.resolve({ ok: false, code: 'EXIT_USAGE_ENDED' })
    // Only a fresh explicit exit attempt retries a failed write. Legacy stop/dispose
    // still share the settled end operation and never silently retry it.
    if (endSaveFailed) {
      endOutcomeInFlight = null
      endInFlight = null
      endSaveFailed = false
    }

    const lease: AppUsageTrackingExitLease = {
      id,
      phase: phase === 'starting' ? 'preparing' : 'ready',
      preparePromise: Promise.resolve({ ok: true }),
      commitPromise: null,
    }
    activeExitLease = lease

    if (phase === 'starting') {
      const startOutcome = startOutcomeInFlight
      if (!startOutcome) {
        retireExitLease(lease)
        lease.preparePromise = Promise.resolve({ ok: false, code: 'USAGE_START_FAILED' })
        return lease.preparePromise
      }
      lease.preparePromise = finishExitPreparation(lease, startOutcome)
    }
    return lease.preparePromise
  }

  function abortExit(id: string): AppUsageTrackingExitResult {
    if (!isValidExitAttemptId(id)) return { ok: false, code: 'INVALID_EXIT_ATTEMPT' }
    if (retiredExitAttemptIds.has(id)) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
    const lease = activeExitLease
    if (!lease || lease.id !== id) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
    if (lease.phase === 'committing') return { ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' }
    retireExitLease(lease)
    return { ok: true }
  }

  function finishExitCommit(
    lease: AppUsageTrackingExitLease,
    resolve: (result: AppUsageTrackingExitResult) => void,
    outcome: AppUsageTrackingEndOutcome,
  ): void {
    if (activeExitLease === lease) retireExitLease(lease)
    resolve(outcome.ok ? { ok: true } : { ok: false, code: 'SAVE_FAILED' })
  }

  function beginExitCommit(lease: AppUsageTrackingExitLease): Promise<AppUsageTrackingExitResult> {
    let resolveCommit: (result: AppUsageTrackingExitResult) => void = () => undefined
    const commitPromise = new Promise<AppUsageTrackingExitResult>((resolve) => {
      resolveCommit = resolve
    })
    lease.commitPromise = commitPromise
    lease.phase = 'committing'

    if (phase === 'idle') {
      phase = 'ended'
      disposed = true
      finishExitCommit(lease, resolveCommit, { ok: true })
      return commitPromise
    }
    // Do not dispose the lifecycle until persistence succeeds. A failed close is retryable.
    void runEndOnce().then(outcome => {
      if (outcome.ok) {
        phase = 'ended'
        disposed = true
      } else {
        endSaveFailed = true
      }
      finishExitCommit(lease, resolveCommit, outcome)
    })
    return commitPromise
  }

  function commitExit(id: string): Promise<AppUsageTrackingExitResult> {
    if (!isValidExitAttemptId(id)) return Promise.resolve({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
    if (retiredExitAttemptIds.has(id)) return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    const lease = activeExitLease
    if (!lease || lease.id !== id) return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    if (lease.phase === 'preparing') return Promise.resolve({ ok: false, code: 'EXIT_NOT_PREPARED' })
    if (lease.phase === 'committing') return lease.commitPromise ?? Promise.resolve({ ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' })
    return beginExitCommit(lease)
  }

  /**
   * 唯一生命周期结束实现：stop() 与 dispose() 均委托此实现。
   * active → end 一次；starting → 标记停止请求并由 runStart 串联 end；
   * ended → 等待尚未完成的同一次 end。
   * 返回的 Promise 恒 resolve（内部全部吞错），dispose() 可安全 void 化。
   */
  function endTransition(): Promise<void> {
    retireLeaseForLegacyEnd()
    disposed = true
    if (phase === 'active') {
      phase = 'ended'
      return runEndOnceVoid()
    }
    if (phase === 'starting') {
      endRequestedWhileStarting = true
      return startInFlight ?? Promise.resolve()
    }
    return endInFlight ?? Promise.resolve()
  }

  function stop(): Promise<void> {
    return endTransition()
  }

  function dispose(): void {
    void endTransition()
  }

  async function checkpoint(): Promise<boolean> {
    if (startInFlight) await startInFlight
    if (disposed || phase !== 'active') return phase === 'idle'
    try { return await saveManager.checkpointUsageTracking?.() === true } catch { return false }
  }

  return { start, stop, dispose, checkpoint, prepareExit, abortExit, commitExit }
}
