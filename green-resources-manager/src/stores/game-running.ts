/**
 * 游戏运行状态 Store
 * 管理全局游戏运行状态，替代 App.vue 中的 runningGames Map
 */
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type {
  GameSessionBindingSnapshot,
  GameSessionConfirmedSnapshot,
  GameSessionResourceRef,
  GameSessionSnapshot,
  GameSessionStats,
} from '../types/gameSession'

export interface GameRuntimeInfo {
  id: string
  pid: number
  windowTitles: string[]
  gameName: string
  startTime: number // 游戏启动时间（不变）
  resourceRef?: GameSessionResourceRef
  sessionId?: string
  sessionSnapshot?: GameSessionConfirmedSnapshot
  receivedAt?: number
  mutationVersion?: number
}

interface CommittedGameSessionStats {
  resourceRef: GameSessionResourceRef
  stats: GameSessionStats | null
  statsRevision: number | null
  mutationVersion: number
}

interface GameSessionStateWatermark {
  sessionId: string
  phase: GameSessionSnapshot['phase']
  runtimeSequence?: number
  statsRevision: number | null
  mutationVersion: number
}

interface SaveTask {
  id: string
  execute: () => Promise<void>
  resolve: () => void
  reject: (error: Error) => void
  timestamp: number
}

export const useGameRunningStore = defineStore('gameRunning', () => {
  // 状态
  const runningGames = ref(new Map<string, GameRuntimeInfo>())
  const saveQueue = ref<SaveTask[]>([])
  const isProcessingQueue = ref(false)
  const committedGameSessionStats = ref(new Map<string, CommittedGameSessionStats>())
  const pendingGameSessions = ref(new Map<string, GameSessionBindingSnapshot>())
  const gameSessionRevision = ref(0)
  const monotonicNow = (): number => typeof performance !== 'undefined' ? performance.now() : Date.now()
  const displayNow = ref(monotonicNow())

  let mutationVersion = 0
  const gameSessionStateWatermarks = new Map<string, GameSessionStateWatermark>()
  let connectionGeneration = 0
  let fullSyncGeneration = 0
  const defaultConnectionOwner = {}
  const connectionOwners = new Set<object>()
  let connectionUnsubscribe: (() => void) | null = null
  let connectionPromise: Promise<void> | null = null
  let displayTimer: ReturnType<typeof setInterval> | null = null

  const isSameResourceRef = (left: GameSessionResourceRef, right: GameSessionResourceRef): boolean =>
    left.resourceType === right.resourceType && left.resourceId === right.resourceId

  const resourceSessionKey = (resourceRef: GameSessionResourceRef): string =>
    JSON.stringify([resourceRef.resourceType, resourceRef.resourceId])

  const sessionLookupPrefix = '\u0000grm-game-session:'
  const legacyRuntimePrefix = '\u0000grm-legacy-game:'

  function getSessionLookupId(resourceRef: GameSessionResourceRef): string {
    return `${sessionLookupPrefix}${resourceSessionKey(resourceRef)}`
  }

  function parseSessionLookupId(value: string): GameSessionResourceRef | null {
    if (!value.startsWith(sessionLookupPrefix)) return null
    try {
      const parsed: unknown = JSON.parse(value.slice(sessionLookupPrefix.length))
      if (!Array.isArray(parsed) || parsed.length !== 2) return null
      const [resourceType, resourceId] = parsed
      if ((resourceType !== 'games' && resourceType !== 'software') || typeof resourceId !== 'string') return null
      return { resourceType, resourceId }
    } catch {
      return null
    }
  }

  function isRuntimeRunning(runtime: GameRuntimeInfo): boolean {
    return runtime.sessionSnapshot
      ? runtime.sessionSnapshot.phase === 'running'
      : true
  }

  function getRuntimeEntry(resourceRef: GameSessionResourceRef): [string, GameRuntimeInfo] | null {
    for (const entry of runningGames.value.entries()) {
      const runtime = entry[1]
      if (runtime.sessionId && runtime.resourceRef && isSameResourceRef(runtime.resourceRef, resourceRef)) return entry
    }
    return null
  }

  function getRuntimeForSession(resourceRef: GameSessionResourceRef): GameRuntimeInfo | undefined {
    const entry = getRuntimeEntry(resourceRef)
    return entry ? entry[1] : undefined
  }

  function getCommittedEntry(resourceRef: GameSessionResourceRef): CommittedGameSessionStats | undefined {
    return committedGameSessionStats.value.get(resourceSessionKey(resourceRef))
  }

  function startDisplayTimer(): void {
    if (displayTimer !== null) return
    displayNow.value = monotonicNow()
    displayTimer = setInterval(() => {
      displayNow.value = monotonicNow()
    }, 1000)
  }

  function stopDisplayTimerWhenIdle(): void {
    const hasRunningSession = Array.from(runningGames.value.values()).some(isRuntimeRunning)
    if (hasRunningSession || displayTimer === null) return
    clearInterval(displayTimer)
    displayTimer = null
  }

  function cloneStats(stats: GameSessionStats): GameSessionStats {
    return {
      playTime: stats.playTime,
      playCount: stats.playCount,
      visitedSessions: [...stats.visitedSessions],
    }
  }

  function canApplyCommittedStats(
    incomingRevision: number | null,
    currentRevision: number | null,
    hasCurrentStats: boolean,
  ): boolean {
    if (hasCurrentStats && incomingRevision === null) return false
    if (incomingRevision === null || currentRevision === null) return true
    return incomingRevision >= currentRevision
  }

  function isTerminalSessionPhase(phase: GameSessionSnapshot['phase']): boolean {
    return phase === 'binding-closed' || phase === 'ended' || phase === 'untracked'
  }

  function isConfirmedGameSessionSnapshot(
    snapshot: GameSessionSnapshot,
  ): snapshot is GameSessionConfirmedSnapshot {
    return snapshot.phase === 'running' || snapshot.phase === 'ended' || snapshot.phase === 'untracked'
  }

  function shouldApplySessionState(
    snapshot: GameSessionSnapshot,
    current: GameSessionStateWatermark | undefined,
  ): boolean {
    // Binding attempts are live state, never a persisted marker. Without the
    // main-owned sequence there is no safe way to order them against a close.
    if (snapshot.phase === 'binding-required' && snapshot.runtimeSequence === undefined) return false
    if (!current) return true

    const incomingSequence = snapshot.runtimeSequence
    const currentSequence = current.runtimeSequence
    if (incomingSequence !== undefined && currentSequence !== undefined) {
      if (incomingSequence < currentSequence) return false
      if (incomingSequence === currentSequence && snapshot.sessionId !== current.sessionId) return false
    } else if (incomingSequence === undefined && currentSequence !== undefined &&
        snapshot.sessionId !== current.sessionId) {
      // An unsequenced historical snapshot may contribute a newer committed
      // statsRevision, but it cannot replace the phase watermark of a live attempt.
      return false
    }

    if (snapshot.sessionId === current.sessionId) {
      if (isTerminalSessionPhase(current.phase) && snapshot.phase !== current.phase) {
        const untrackedToEnded = current.phase === 'untracked' && snapshot.phase === 'ended' &&
          isNewerRuntimeSequence(snapshot, current)
        if (!untrackedToEnded) return false
      }
      if (current.phase === 'running' &&
          (snapshot.phase === 'binding-required' || snapshot.phase === 'binding-closed')) return false
    }

    // Keep the historical stats-revision guard for projections that predate
    // runtimeSequence. They may update committed stats, but cannot order a new
    // pending attempt.
    if (incomingSequence === undefined && currentSequence === undefined &&
        snapshot.sessionId !== current.sessionId &&
        snapshot.statsRevision !== null && current.statsRevision !== null &&
        snapshot.statsRevision < current.statsRevision) return false

    return true
  }

  function isNewerRuntimeSequence(
    snapshot: GameSessionSnapshot,
    current: GameSessionStateWatermark | undefined,
  ): boolean {
    return snapshot.runtimeSequence !== undefined &&
      (current?.runtimeSequence === undefined || snapshot.runtimeSequence > current.runtimeSequence)
  }

  function validSessionSnapshot(value: unknown): value is GameSessionSnapshot {
    if (!value || typeof value !== 'object') return false
    const snapshot = value as Partial<GameSessionSnapshot>
    const hasValidBase = Boolean(
      snapshot.resourceRef &&
      (snapshot.resourceRef.resourceType === 'games' || snapshot.resourceRef.resourceType === 'software') &&
      typeof snapshot.resourceRef.resourceId === 'string' &&
      snapshot.resourceRef.resourceId.length > 0 &&
      typeof snapshot.sessionId === 'string' && snapshot.sessionId.length > 0 &&
      (snapshot.runtimeSequence === undefined ||
        (typeof snapshot.runtimeSequence === 'number' && Number.isFinite(snapshot.runtimeSequence) && snapshot.runtimeSequence >= 0)) &&
      (snapshot.statsRevision === null ||
        (typeof snapshot.statsRevision === 'number' && Number.isFinite(snapshot.statsRevision))) &&
      Array.isArray(snapshot.windowTitles) && snapshot.windowTitles.every((title) => typeof title === 'string') &&
      (snapshot.gameName === null || typeof snapshot.gameName === 'string')
    )
    if (!hasValidBase) return false

    if (snapshot.phase === 'binding-required' || snapshot.phase === 'binding-closed') {
      return snapshot.pid === null && snapshot.confirmedAt === null &&
        snapshot.elapsedSeconds === 0 && snapshot.accountedSeconds === 0 &&
        snapshot.statsStatus === 'not-applicable' && snapshot.statsRevision === null && snapshot.stats === null &&
        (snapshot.bindingReason === 'no-target' || snapshot.bindingReason === 'ambiguous' ||
          snapshot.bindingReason === 'access-denied' || snapshot.bindingReason === 'job-unavailable' ||
          snapshot.bindingReason === 'launch-unconfirmed' || snapshot.bindingReason === 'cancelled' ||
          snapshot.bindingReason === 'expired' || snapshot.bindingReason === 'resource-changed')
    }

    if (snapshot.phase !== 'running' && snapshot.phase !== 'ended' && snapshot.phase !== 'untracked') return false
    const confirmed = snapshot as Partial<GameSessionConfirmedSnapshot>
    return (typeof confirmed.pid === 'number' || confirmed.pid === null) &&
      typeof confirmed.confirmedAt === 'number' && Number.isFinite(confirmed.confirmedAt) &&
      typeof confirmed.elapsedSeconds === 'number' && Number.isFinite(confirmed.elapsedSeconds) &&
      typeof confirmed.accountedSeconds === 'number' && Number.isFinite(confirmed.accountedSeconds) &&
      (confirmed.statsStatus === 'saved' || confirmed.statsStatus === 'pending' ||
        confirmed.statsStatus === 'resource-missing' || confirmed.statsStatus === 'conflict') &&
      confirmed.stats !== null && confirmed.stats !== undefined &&
      typeof confirmed.stats.playTime === 'number' && Number.isFinite(confirmed.stats.playTime) &&
      typeof confirmed.stats.playCount === 'number' && Number.isFinite(confirmed.stats.playCount) &&
      Array.isArray(confirmed.stats.visitedSessions) &&
      confirmed.stats.visitedSessions.every((entry) => typeof entry === 'string')
  }

  function preferredRuntimeKey(resourceRef: GameSessionResourceRef): string {
    const rawId = resourceRef.resourceId
    const existing = runningGames.value.get(rawId)
    if (!existing || (existing.resourceRef && isSameResourceRef(existing.resourceRef, resourceRef))) return rawId
    if (!existing.sessionId) return `${sessionLookupPrefix}${resourceSessionKey(resourceRef)}`

    // Keep the legacy raw-ID entry available to existing card/screenshot consumers.
    if (resourceRef.resourceType === 'games' && existing.resourceRef?.resourceType === 'software') {
      const softwareKey = `${sessionLookupPrefix}${resourceSessionKey(existing.resourceRef)}`
      if (!runningGames.value.has(softwareKey)) {
        runningGames.value.delete(rawId)
        runningGames.value.set(softwareKey, existing)
        return rawId
      }
    }

    return `${sessionLookupPrefix}${resourceSessionKey(resourceRef)}`
  }

  function normalizeRawRuntimeKey(resourceId: string): void {
    const entries = Array.from(runningGames.value.entries()).filter(([, runtime]) => runtime.id === resourceId)
    if (entries.length !== 1 || runningGames.value.has(resourceId)) return
    const [key, runtime] = entries[0]
    if (key !== resourceId) {
      runningGames.value.delete(key)
      runningGames.value.set(resourceId, runtime)
    }
  }

  function restoreRawRuntimeKey(resourceRef: GameSessionResourceRef): void {
    normalizeRawRuntimeKey(resourceRef.resourceId)
  }

  function getLegacyRuntimeEntry(gameId: string): [string, GameRuntimeInfo] | null {
    const raw = runningGames.value.get(gameId)
    if (raw && !raw.sessionId) return [gameId, raw]
    for (const entry of runningGames.value.entries()) {
      if (entry[1].id === gameId && !entry[1].sessionId) return entry
    }
    return null
  }

  // 计算属性
  const runningGameIds = computed(() => 
    [...new Set(Array.from(runningGames.value.values()).filter(isRuntimeRunning).map((runtime) => runtime.id))]
  )

  const runningGamesCount = computed(() => 
    Array.from(runningGames.value.values()).filter(isRuntimeRunning).length
  )

  function getGameSessionRuntime(resourceRef: GameSessionResourceRef): GameRuntimeInfo | undefined {
    return getRuntimeForSession(resourceRef)
  }

  function getPendingGameSession(resourceRef: GameSessionResourceRef): GameSessionBindingSnapshot | undefined {
    const snapshot = pendingGameSessions.value.get(resourceSessionKey(resourceRef))
    if (!snapshot) return undefined
    const projectedSnapshot: GameSessionBindingSnapshot = {
      resourceRef: {
        resourceType: snapshot.resourceRef.resourceType,
        resourceId: snapshot.resourceRef.resourceId,
      },
      sessionId: snapshot.sessionId,
      ...(snapshot.runtimeSequence === undefined ? {} : { runtimeSequence: snapshot.runtimeSequence }),
      pid: null,
      phase: snapshot.phase,
      confirmedAt: null,
      elapsedSeconds: 0,
      accountedSeconds: 0,
      windowTitles: [...snapshot.windowTitles],
      gameName: snapshot.gameName,
      statsStatus: 'not-applicable',
      statsRevision: null,
      stats: null,
      bindingReason: snapshot.bindingReason,
      ...(snapshot.endedAt === undefined ? {} : { endedAt: snapshot.endedAt }),
      ...(snapshot.durationSeconds === undefined ? {} : { durationSeconds: snapshot.durationSeconds }),
      ...(snapshot.exitCode === undefined ? {} : { exitCode: snapshot.exitCode }),
      ...(snapshot.exitSignal === undefined ? {} : { exitSignal: snapshot.exitSignal }),
    }
    return projectedSnapshot
  }

  function isGameSessionRunning(resourceRef: GameSessionResourceRef): boolean {
    return getRuntimeForSession(resourceRef)?.sessionSnapshot?.phase === 'running'
  }

  function getCommittedGameSessionStats(resourceRef: GameSessionResourceRef): CommittedGameSessionStats | undefined {
    const entry = getCommittedEntry(resourceRef)
    if (!entry?.stats) return undefined
    return {
      resourceRef: { ...entry.resourceRef },
      stats: cloneStats(entry.stats),
      statsRevision: entry.statsRevision,
      mutationVersion: entry.mutationVersion,
    }
  }

  function getGameSessionDisplayPlayTime(resourceRef: GameSessionResourceRef, fallbackPlayTime: number): number {
    const runtime = getRuntimeForSession(resourceRef)
    const committed = getCommittedEntry(resourceRef)
    const snapshot = runtime?.sessionSnapshot
    const basePlayTime = committed?.stats?.playTime ?? snapshot?.stats.playTime ?? fallbackPlayTime

    if (!snapshot || snapshot.phase !== 'running' || !runtime) {
      return committed?.stats?.playTime ?? fallbackPlayTime
    }

    // elapsedSeconds is anchored by main. The renderer only advances that snapshot
    // for display and subtracts the checkpoint watermark already present in stats.
    const elapsedSinceSnapshot = Math.max(0, Math.floor((displayNow.value - (runtime.receivedAt ?? displayNow.value)) / 1000))
    const estimatedElapsedSeconds = snapshot.elapsedSeconds + elapsedSinceSnapshot
    return basePlayTime + Math.max(0, estimatedElapsedSeconds - snapshot.accountedSeconds)
  }

  function getGameSessionDisplayDuration(resourceRef: GameSessionResourceRef): number {
    const runtime = getRuntimeForSession(resourceRef)
    const snapshot = runtime?.sessionSnapshot
    if (!runtime || !snapshot || snapshot.phase !== 'running') return 0
    const elapsedSinceSnapshot = Math.max(0, Math.floor((displayNow.value - (runtime.receivedAt ?? displayNow.value)) / 1000))
    const estimatedElapsedSeconds = snapshot.elapsedSeconds + elapsedSinceSnapshot
    return Math.max(0, estimatedElapsedSeconds - snapshot.accountedSeconds)
  }

  function applyGameSessionSnapshot(
    snapshotValue: unknown,
    options: { acceptState?: boolean } = {},
  ): boolean {
    if (!validSessionSnapshot(snapshotValue)) return false
    const snapshot = snapshotValue
    const resourceRef = { ...snapshot.resourceRef }
    const key = resourceSessionKey(resourceRef)
    const priorState = gameSessionStateWatermarks.get(key)
    const stateAccepted = options.acceptState !== false && shouldApplySessionState(snapshot, priorState)
    const version = ++mutationVersion
    let projection: CommittedGameSessionStats | undefined

    if (snapshot.phase !== 'binding-required' && snapshot.phase !== 'binding-closed') {
      const confirmed = snapshot as GameSessionConfirmedSnapshot
      const priorProjection = committedGameSessionStats.value.get(key)
      projection = priorProjection
        ? { ...priorProjection, resourceRef, mutationVersion: version }
        : { resourceRef, stats: null, statsRevision: null, mutationVersion: version }

      if (
        confirmed.statsStatus === 'saved' &&
        canApplyCommittedStats(confirmed.statsRevision, projection.statsRevision, projection.stats !== null)
      ) {
        projection = {
          resourceRef,
          stats: cloneStats(confirmed.stats),
          statsRevision: confirmed.statsRevision,
          mutationVersion: version,
        }
      }
      committedGameSessionStats.value.set(key, projection)
      gameSessionRevision.value += 1
    }

    const existing = getRuntimeEntry(resourceRef)
    const existingRuntime = existing?.[1]
    const sameSession = existingRuntime?.sessionId === snapshot.sessionId
    const snapshotRevision = snapshot.statsRevision
    const existingRevision = existingRuntime?.sessionSnapshot?.statsRevision ?? null
    const currentRuntimeSequence = priorState?.runtimeSequence ?? existingRuntime?.sessionSnapshot?.runtimeSequence
    const sequenceIsNewer = snapshot.runtimeSequence !== undefined &&
      (currentRuntimeSequence === undefined || snapshot.runtimeSequence > currentRuntimeSequence)

    if (!stateAccepted) return false

    if (snapshot.phase === 'binding-required') {
      if (existingRuntime && !sameSession && !sequenceIsNewer) return false
      if (existingRuntime && !sameSession && existing) {
        runningGames.value.delete(existing[0])
        restoreRawRuntimeKey(resourceRef)
      }
      gameSessionStateWatermarks.set(key, {
        sessionId: snapshot.sessionId,
        phase: snapshot.phase,
        runtimeSequence: snapshot.runtimeSequence,
        statsRevision: null,
        mutationVersion: version,
      })
      pendingGameSessions.value.set(key, { ...snapshot, resourceRef })
      stopDisplayTimerWhenIdle()
      return true
    }

    if (snapshot.phase === 'binding-closed') {
      if (existingRuntime && sameSession && existingRuntime.sessionSnapshot?.phase === 'running') return false
      gameSessionStateWatermarks.set(key, {
        sessionId: snapshot.sessionId,
        phase: snapshot.phase,
        runtimeSequence: snapshot.runtimeSequence ?? (priorState?.sessionId === snapshot.sessionId
          ? priorState.runtimeSequence
          : undefined),
        statsRevision: priorState?.sessionId === snapshot.sessionId ? priorState.statsRevision : null,
        mutationVersion: version,
      })
      const pending = pendingGameSessions.value.get(key)
      if (pending && (pending.sessionId === snapshot.sessionId || sequenceIsNewer)) {
        pendingGameSessions.value.delete(key)
      }
      stopDisplayTimerWhenIdle()
      return true
    }

    if (!isConfirmedGameSessionSnapshot(snapshot)) return false
    const confirmed = snapshot
    const pending = pendingGameSessions.value.get(key)
    const acceptedRuntimeSequence = confirmed.runtimeSequence ?? (priorState?.sessionId === confirmed.sessionId
      ? priorState.runtimeSequence
      : undefined)
    const acceptedStatsRevision = confirmed.statsRevision ?? (priorState?.sessionId === confirmed.sessionId
      ? priorState.statsRevision
      : null)

    if (confirmed.statsStatus === 'resource-missing') {
      gameSessionStateWatermarks.set(key, {
        sessionId: confirmed.sessionId,
        phase: confirmed.phase,
        runtimeSequence: acceptedRuntimeSequence,
        statsRevision: acceptedStatsRevision,
        mutationVersion: version,
      })
      if ((sameSession || sequenceIsNewer) && existing) {
        runningGames.value.delete(existing[0])
        restoreRawRuntimeKey(resourceRef)
      }
      if (pending && (pending.sessionId === confirmed.sessionId || sequenceIsNewer)) {
        pendingGameSessions.value.delete(key)
      }
      stopDisplayTimerWhenIdle()
      return true
    }

    if (confirmed.phase === 'running' && confirmed.pid !== null) {
      if (!existingRuntime && projection?.statsRevision !== null && projection?.statsRevision !== undefined &&
          !sequenceIsNewer &&
          (snapshotRevision === null || snapshotRevision < projection.statsRevision)) return false
      if (existingRuntime && !sameSession) {
        // runtimeSequence orders live attempts; statsRevision remains the
        // independent compatibility guard for older projections.
        if (!sequenceIsNewer && (
          snapshotRevision === null ||
          existingRevision === null ||
          snapshotRevision <= existingRevision
        )) return false
      }
      if (sameSession && existingRuntime?.sessionSnapshot?.phase !== 'running') return false

      const now = monotonicNow()
      const previousSnapshot = sameSession ? existingRuntime?.sessionSnapshot : undefined
      const mergedSnapshot: GameSessionConfirmedSnapshot = previousSnapshot
        ? {
            ...confirmed,
            elapsedSeconds: Math.max(previousSnapshot.elapsedSeconds, confirmed.elapsedSeconds),
            accountedSeconds: Math.max(previousSnapshot.accountedSeconds, confirmed.accountedSeconds),
          }
        : confirmed
      const runtime: GameRuntimeInfo = {
        id: resourceRef.resourceId,
        pid: confirmed.pid,
        windowTitles: [...confirmed.windowTitles],
        gameName: confirmed.gameName ?? '',
        startTime: confirmed.confirmedAt,
        resourceRef,
        sessionId: confirmed.sessionId,
        sessionSnapshot: mergedSnapshot,
        receivedAt: now,
        mutationVersion: version,
      }
      if (existing && !sameSession) runningGames.value.delete(existing[0])
      if (pending && (pending.sessionId === confirmed.sessionId || sequenceIsNewer)) {
        pendingGameSessions.value.delete(key)
      }
      gameSessionStateWatermarks.set(key, {
        sessionId: confirmed.sessionId,
        phase: confirmed.phase,
        runtimeSequence: acceptedRuntimeSequence,
        statsRevision: acceptedStatsRevision,
        mutationVersion: version,
      })
      const runtimeKey = sameSession && existing
        ? existing[0]
        : preferredRuntimeKey(resourceRef)
      runningGames.value.set(runtimeKey, runtime)
      startDisplayTimer()
      return true
    }

    gameSessionStateWatermarks.set(key, {
      sessionId: confirmed.sessionId,
      phase: confirmed.phase,
      runtimeSequence: acceptedRuntimeSequence,
      statsRevision: acceptedStatsRevision,
      mutationVersion: version,
    })
    if (pending && (pending.sessionId === confirmed.sessionId || sequenceIsNewer)) {
      pendingGameSessions.value.delete(key)
    }
    if ((sameSession || sequenceIsNewer) && existing) {
      runningGames.value.delete(existing[0])
      restoreRawRuntimeKey(resourceRef)
    }
    stopDisplayTimerWhenIdle()
    return true
  }

  function closeMissingGameSession(
    resourceRef: GameSessionResourceRef,
    sessionId: string,
    versionAtRequest: number,
  ): boolean {
    const key = resourceSessionKey(resourceRef)
    const watermark = gameSessionStateWatermarks.get(key)
    if ((watermark && watermark.mutationVersion > versionAtRequest) ||
        (watermark && watermark.sessionId !== sessionId)) return false

    const pending = pendingGameSessions.value.get(key)
    if (pending?.sessionId === sessionId) {
      pendingGameSessions.value.delete(key)
      gameSessionStateWatermarks.set(key, {
        sessionId,
        phase: 'binding-closed',
        runtimeSequence: watermark?.runtimeSequence ?? pending.runtimeSequence,
        statsRevision: watermark?.sessionId === sessionId ? watermark.statsRevision : null,
        mutationVersion: ++mutationVersion,
      })
      return true
    }

    const existing = getRuntimeEntry(resourceRef)
    const runtime = existing?.[1]
    const runningSnapshot = runtime?.sessionSnapshot
    if (!existing || !runtime || runtime.sessionId !== sessionId || !runningSnapshot ||
        runningSnapshot.phase !== 'running' ||
        ((runtime.mutationVersion ?? 0) > versionAtRequest)) return false

    runningGames.value.delete(existing[0])
    restoreRawRuntimeKey(resourceRef)
    gameSessionStateWatermarks.set(key, {
      sessionId,
      phase: 'ended',
      runtimeSequence: watermark?.runtimeSequence ?? runningSnapshot.runtimeSequence,
      statsRevision: watermark?.sessionId === sessionId
        ? watermark.statsRevision
        : runningSnapshot.statsRevision,
      mutationVersion: ++mutationVersion,
    })
    stopDisplayTimerWhenIdle()
    return true
  }

  async function syncGameSessionTarget(target: {
    resourceRef: GameSessionResourceRef
    sessionId?: string
  }): Promise<boolean> {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    if (!api || typeof api.syncGameSessions !== 'function') return false

    const versionAtRequest = mutationVersion
    const targetKey = resourceSessionKey(target.resourceRef)
    const pendingAtRequest = pendingGameSessions.value.get(targetKey)
    const runtimeAtRequest = getRuntimeForSession(target.resourceRef)
    const watermarkAtRequest = gameSessionStateWatermarks.get(targetKey)
    const targetSessionIdAtRequest = target.sessionId ?? pendingAtRequest?.sessionId ??
      runtimeAtRequest?.sessionId ?? watermarkAtRequest?.sessionId
    try {
      const result = await api.syncGameSessions({ targets: [target] })
      if (!result || !('success' in result) || result.success !== true || !Array.isArray(result.sessions)) return false

      if (result.sessions.length === 0 && targetSessionIdAtRequest) {
        closeMissingGameSession(target.resourceRef, targetSessionIdAtRequest, versionAtRequest)
      }

      for (const snapshot of result.sessions) {
        if (!validSessionSnapshot(snapshot) || !isSameResourceRef(snapshot.resourceRef, target.resourceRef)) return false
        if (target.sessionId && snapshot.sessionId !== target.sessionId) return false
        const watermark = gameSessionStateWatermarks.get(resourceSessionKey(target.resourceRef))
        if (watermark && watermark.mutationVersion > versionAtRequest &&
            !isNewerRuntimeSequence(snapshot, watermark)) {
          // A newer event/ACK owns phase state, while this exact old-session
          // reply may still carry a higher committed statsRevision.
          applyGameSessionSnapshot(snapshot, { acceptState: false })
          continue
        }
        const current = getRuntimeForSession(target.resourceRef)
        if (current && current.mutationVersion !== undefined && current.mutationVersion > versionAtRequest &&
            current.sessionId !== snapshot.sessionId &&
            !(snapshot.runtimeSequence !== undefined &&
              (current.sessionSnapshot?.runtimeSequence === undefined ||
                snapshot.runtimeSequence > current.sessionSnapshot.runtimeSequence))) {
          applyGameSessionSnapshot(snapshot, { acceptState: false })
          continue
        }
        applyGameSessionSnapshot(snapshot)
      }
      // An empty exact result is a valid stale-target response. It must not clear
      // a newer runtime for this resource.
      return true
    } catch {
      // Launch success and the event subscription remain authoritative; a failed
      // one-shot reconciliation must not trigger another launch or local save.
      return false
    }
  }

  async function syncAllGameSessions(connectionId: number): Promise<void> {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    if (!api || typeof api.syncGameSessions !== 'function') return
    const syncGeneration = ++fullSyncGeneration
    const versionAtRequest = mutationVersion

    try {
      const result = await api.syncGameSessions({ targets: [] })
      if (connectionId !== connectionGeneration || syncGeneration !== fullSyncGeneration) return
      if (!result || !('success' in result) || result.success !== true || !Array.isArray(result.sessions)) return

      const seen = new Set<string>()
      for (const snapshot of result.sessions) {
        if (!validSessionSnapshot(snapshot)) continue
        const key = resourceSessionKey(snapshot.resourceRef)
        seen.add(key)
        const watermark = gameSessionStateWatermarks.get(key)
        if (watermark && watermark.mutationVersion > versionAtRequest &&
            !isNewerRuntimeSequence(snapshot, watermark)) {
          applyGameSessionSnapshot(snapshot, { acceptState: false })
          continue
        }
        applyGameSessionSnapshot(snapshot)
      }

      // The empty-target contract includes every live pending attempt. An
      // unchanged local attempt omitted from a successful full sync is closed;
      // retain its state watermark so a late launch ACK cannot revive it.
      for (const [key, pending] of Array.from(pendingGameSessions.value.entries())) {
        if (seen.has(key)) continue
        closeMissingGameSession(pending.resourceRef, pending.sessionId, versionAtRequest)
      }

      // The empty-target contract is authoritative for owned running sessions.
      // Close only entries whose session state was not touched after this request.
      for (const runtime of Array.from(runningGames.value.values())) {
        if (!runtime.sessionId || !runtime.resourceRef || !isRuntimeRunning(runtime)) continue
        const key = resourceSessionKey(runtime.resourceRef)
        if (seen.has(key) || (runtime.mutationVersion ?? 0) > versionAtRequest) continue
        closeMissingGameSession(runtime.resourceRef, runtime.sessionId, versionAtRequest)
      }
      stopDisplayTimerWhenIdle()
    } catch {
      // A failed full sync is non-destructive; the event subscription stays live.
    }
  }

  function connect(owner: object = defaultConnectionOwner): Promise<void> {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    if (!api || typeof api.onGameSessionChanged !== 'function' || typeof api.syncGameSessions !== 'function') {
      return Promise.resolve()
    }
    if (connectionOwners.has(owner)) return connectionPromise ?? Promise.resolve()
    connectionOwners.add(owner)
    if (connectionUnsubscribe) return connectionPromise ?? Promise.resolve()

    const connectionId = ++connectionGeneration
    try {
      const unsubscribe = api.onGameSessionChanged((_event, snapshot) => {
        if (connectionId !== connectionGeneration) return
        applyGameSessionSnapshot(snapshot)
      })
      connectionUnsubscribe = unsubscribe
    } catch {
      connectionOwners.delete(owner)
      return Promise.resolve()
    }

    // The store subscribes before the initial snapshot so an exit during sync is
    // observed, and the full-snapshot generation guard prevents it from rewinding.
    connectionPromise = syncAllGameSessions(connectionId).finally(() => {
      if (connectionId === connectionGeneration) connectionPromise = null
    })
    return connectionPromise
  }

  function disconnect(owner: object = defaultConnectionOwner): void {
    if (!connectionOwners.delete(owner) || connectionOwners.size > 0) return
    connectionGeneration += 1
    fullSyncGeneration += 1
    connectionPromise = null
    if (connectionUnsubscribe) {
      const unsubscribe = connectionUnsubscribe
      connectionUnsubscribe = null
      try { unsubscribe() } catch {}
    }
    if (displayTimer !== null) {
      clearInterval(displayTimer)
      displayTimer = null
    }
  }

  // Actions - 游戏运行管理
  function addRunningGame(gameInfo: Omit<GameRuntimeInfo, 'startTime'>) {
    const now = Date.now()
    const runtimeInfo: GameRuntimeInfo = {
      ...gameInfo,
      startTime: now // 游戏启动时间（不变）
    }
    const existing = runningGames.value.get(gameInfo.id)
    const runtimeKey = existing?.sessionId
      ? `${legacyRuntimePrefix}${gameInfo.id}`
      : gameInfo.id
    runningGames.value.set(runtimeKey, runtimeInfo)
    console.log('✅ 添加运行游戏:', runtimeInfo)
  }
  
  // 计算当前会话时长（从启动到现在）
  function getSessionDuration(gameId: string): number {
    const typedRef = parseSessionLookupId(gameId)
    let runtimeInfo: GameRuntimeInfo | undefined
    if (typedRef) {
      runtimeInfo = getRuntimeForSession(typedRef)
    } else {
      runtimeInfo = getLegacyRuntimeEntry(gameId)?.[1]
      if (!runtimeInfo) {
        const rawRuntime = runningGames.value.get(gameId)
        const matches = Array.from(runningGames.value.values()).filter((runtime) =>
          runtime.id === gameId && isRuntimeRunning(runtime),
        )
        runtimeInfo = rawRuntime && isRuntimeRunning(rawRuntime)
          ? rawRuntime
          : matches.length === 1 ? matches[0] : undefined
      }
    }
    if (!runtimeInfo) {
      return 0
    }
    if (!isRuntimeRunning(runtimeInfo)) return 0
    if (runtimeInfo.sessionSnapshot) {
      const elapsedSinceSnapshot = Math.max(0, Math.floor((monotonicNow() - (runtimeInfo.receivedAt ?? monotonicNow())) / 1000))
      return runtimeInfo.sessionSnapshot.elapsedSeconds + elapsedSinceSnapshot
    }
    const now = Date.now()
    return Math.floor((now - runtimeInfo.startTime) / 1000) // 本次会话时长（秒）
  }
  
  // 计算当前总时长（需要传入初始 playTime）
  // initialPlayTime: 游戏启动时的初始 playTime（从 game.playTime 获取）
  function getCurrentPlayTime(gameId: string, initialPlayTime: number): number {
    const sessionDuration = getSessionDuration(gameId)
    return initialPlayTime + sessionDuration // 总时长 = 初始时长 + 本次会话时长
  }

  function removeRunningGame(gameId: string, expectedStartTime?: number): number | null {
    const entry = getLegacyRuntimeEntry(gameId)
    if (!entry) {
      console.warn(`⚠️ 未找到游戏运行信息: ${gameId}`)
      return null
    }
    const [runtimeKey, runtimeInfo] = entry

    // 晚到异步检查守卫：仅当期望的会话 startTime 与当前登记一致时才移除，
    // 防止旧会话的异步进程检查结果误删已重新启动的同 ID 新会话。
    if (expectedStartTime !== undefined && runtimeInfo.startTime !== expectedStartTime) {
      return null
    }

    const sessionDuration = Math.floor((Date.now() - runtimeInfo.startTime) / 1000)
    runningGames.value.delete(runtimeKey)
    normalizeRawRuntimeKey(gameId)
    console.log(`✅ 移除运行游戏: ${gameId}, 会话时长: ${sessionDuration}秒`)
    
    return sessionDuration
  }

  // 一次性消费运行会话（生产完成信号唯一副作用门槛）：
  // 仅当当前登记会话的 pid 与期望 pid 一致时才移除并返回会话时长（秒）；
  // 找不到会话、pid 不匹配（旧进程事件 / 已重启的新会话）或已消费的重复事件一律返回 null。
  function consumeRunningGame(gameId: string, expectedPid: number | null): number | null {
    const entry = getLegacyRuntimeEntry(gameId)
    if (!entry) return null
    const [runtimeKey, runtimeInfo] = entry
    if (expectedPid === null || runtimeInfo.pid !== expectedPid) {
      return null
    }
    const sessionDuration = Math.floor((Date.now() - runtimeInfo.startTime) / 1000)
    runningGames.value.delete(runtimeKey)
    normalizeRawRuntimeKey(gameId)
    console.log(`✅ 消费运行会话: ${gameId}, 会话时长: ${sessionDuration}秒`)
    return sessionDuration
  }

  function isGameRunning(gameId: string): boolean {
    return Array.from(runningGames.value.values()).some((runtime) => runtime.id === gameId && isRuntimeRunning(runtime))
  }

  function getRunningGame(gameId: string): GameRuntimeInfo | undefined {
    const raw = runningGames.value.get(gameId)
    if (raw) return raw
    const matches = Array.from(runningGames.value.values()).filter((runtime) => runtime.id === gameId && isRuntimeRunning(runtime))
    return matches.length === 1 ? matches[0] : undefined
  }

  function getRunningGamesMap(): Map<string, GameRuntimeInfo> {
    return runningGames.value
  }

  function updateGameWindowTitles(gameId: string, titles: string[]) {
    const game = getLegacyRuntimeEntry(gameId)?.[1]
    if (game) {
      const oldTitles = game.windowTitles || []
      const allTitles = [...new Set([...oldTitles, ...titles])]
      
      if (allTitles.length !== oldTitles.length) {
        game.windowTitles = allTitles
        console.log(`✅ 更新游戏窗口标题: ${gameId}`, allTitles)
      }
    }
  }

  // Actions - 保存队列管理
  function enqueueSaveTask(task: Omit<SaveTask, 'id' | 'timestamp'>): Promise<void> {
    return new Promise((resolve, reject) => {
      const saveTask: SaveTask = {
        id: `task-${Date.now()}-${Math.random()}`,
        ...task,
        timestamp: Date.now()
      }
      
      saveQueue.value.push(saveTask)
      console.log(`📝 保存任务已加入队列，当前队列长度: ${saveQueue.value.length}`)
      
      // 如果队列处理程序没有运行，启动它
      if (!isProcessingQueue.value) {
        processSaveQueue()
      }
    })
  }

  async function processSaveQueue() {
    if (isProcessingQueue.value) {
      return
    }

    isProcessingQueue.value = true
    console.log('🔄 开始处理保存队列')

    while (saveQueue.value.length > 0) {
      const task = saveQueue.value.shift()
      
      if (!task) {
        continue
      }

      try {
        console.log(`💾 执行保存任务 (队列剩余: ${saveQueue.value.length})`)
        await task.execute()
        console.log('✅ 保存任务完成')
        task.resolve()
      } catch (error) {
        console.error('❌ 保存任务失败:', error)
        task.reject(error as Error)
      }

      // 任务之间稍作延迟，避免过于频繁的写入
      if (saveQueue.value.length > 0) {
        await new Promise(resolve => setTimeout(resolve, 50))
      }
    }

    isProcessingQueue.value = false
    console.log('✅ 保存队列处理完成')
  }

  // 清理函数（如果需要）
  function cleanup() {
    // 清理保存队列
    saveQueue.value = []
    isProcessingQueue.value = false
  }

  return {
    // State
    runningGames,
    saveQueue,
    isProcessingQueue,
    gameSessionRevision,
    // Computed
    runningGameIds,
    runningGamesCount,
    // Actions
    addRunningGame,
    removeRunningGame,
    consumeRunningGame,
    isGameRunning,
    getRunningGame,
    getRunningGamesMap,
    updateGameWindowTitles,
    getSessionLookupId,
    getGameSessionRuntime,
    getPendingGameSession,
    isGameSessionRunning,
    getCommittedGameSessionStats,
    getGameSessionDisplayPlayTime,
    getGameSessionDisplayDuration,
    applyGameSessionSnapshot,
    syncGameSessionTarget,
    connect,
    disconnect,
    enqueueSaveTask,
    processSaveQueue,
    getCurrentPlayTime,
    getSessionDuration,
    cleanup
  }
})

