/**
 * 游戏运行状态 Store
 * 管理全局游戏运行状态，替代 App.vue 中的 runningGames Map
 */
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type {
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
  sessionSnapshot?: GameSessionSnapshot
  receivedAt?: number
  mutationVersion?: number
}

interface CommittedGameSessionStats {
  resourceRef: GameSessionResourceRef
  stats: GameSessionStats | null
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
  const gameSessionRevision = ref(0)
  const monotonicNow = (): number => typeof performance !== 'undefined' ? performance.now() : Date.now()
  const displayNow = ref(monotonicNow())

  let mutationVersion = 0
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

  function validSessionSnapshot(value: unknown): value is GameSessionSnapshot {
    if (!value || typeof value !== 'object') return false
    const snapshot = value as Partial<GameSessionSnapshot>
    return Boolean(
      snapshot.resourceRef &&
      (snapshot.resourceRef.resourceType === 'games' || snapshot.resourceRef.resourceType === 'software') &&
      typeof snapshot.resourceRef.resourceId === 'string' &&
      snapshot.resourceRef.resourceId.length > 0 &&
      typeof snapshot.sessionId === 'string' && snapshot.sessionId.length > 0 &&
      (snapshot.phase === 'running' || snapshot.phase === 'ended' || snapshot.phase === 'untracked') &&
      (typeof snapshot.pid === 'number' || snapshot.pid === null) &&
      typeof snapshot.confirmedAt === 'number' && Number.isFinite(snapshot.confirmedAt) &&
      typeof snapshot.elapsedSeconds === 'number' && Number.isFinite(snapshot.elapsedSeconds) &&
      typeof snapshot.accountedSeconds === 'number' && Number.isFinite(snapshot.accountedSeconds) &&
      (snapshot.statsStatus === 'saved' || snapshot.statsStatus === 'pending' ||
        snapshot.statsStatus === 'resource-missing' || snapshot.statsStatus === 'conflict') &&
      (snapshot.statsRevision === null || typeof snapshot.statsRevision === 'number') &&
      Array.isArray(snapshot.windowTitles) && snapshot.windowTitles.every((title) => typeof title === 'string') &&
      snapshot.stats &&
      typeof snapshot.stats.playTime === 'number' && Number.isFinite(snapshot.stats.playTime) &&
      typeof snapshot.stats.playCount === 'number' && Number.isFinite(snapshot.stats.playCount) &&
      Array.isArray(snapshot.stats.visitedSessions) &&
      snapshot.stats.visitedSessions.every((entry) => typeof entry === 'string')
    )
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

  function applyGameSessionSnapshot(snapshotValue: unknown): boolean {
    if (!validSessionSnapshot(snapshotValue)) return false
    const snapshot = snapshotValue
    const resourceRef = { ...snapshot.resourceRef }
    const key = resourceSessionKey(resourceRef)
    const priorProjection = committedGameSessionStats.value.get(key)
    const version = ++mutationVersion
    let projection: CommittedGameSessionStats = priorProjection
      ? { ...priorProjection, resourceRef, mutationVersion: version }
      : { resourceRef, stats: null, statsRevision: null, mutationVersion: version }

    if (
      snapshot.statsStatus === 'saved' &&
      canApplyCommittedStats(snapshot.statsRevision, projection.statsRevision, projection.stats !== null)
    ) {
      projection = {
        resourceRef,
        stats: cloneStats(snapshot.stats),
        statsRevision: snapshot.statsRevision,
        mutationVersion: version,
      }
    }
    committedGameSessionStats.value.set(key, projection)
    gameSessionRevision.value += 1

    const existing = getRuntimeEntry(resourceRef)
    const existingRuntime = existing?.[1]
    const sameSession = existingRuntime?.sessionId === snapshot.sessionId
    const snapshotRevision = snapshot.statsRevision
    const existingRevision = existingRuntime?.sessionSnapshot?.statsRevision ?? null

    if (snapshot.statsStatus === 'resource-missing') {
      if (sameSession && existing) {
        runningGames.value.delete(existing[0])
        restoreRawRuntimeKey(resourceRef)
      }
      stopDisplayTimerWhenIdle()
      return true
    }

    if (snapshot.phase === 'running' && snapshot.pid !== null) {
      if (
        (!existingRuntime && projection.statsRevision !== null &&
          (snapshotRevision === null || snapshotRevision < projection.statsRevision))
      ) return false
      if (existingRuntime && !sameSession) {
        // A different live session may replace the current one only with a newer
        // committed resource revision. A null/older revision cannot claim it.
        if (
          snapshotRevision === null ||
          existingRevision === null ||
          snapshotRevision <= existingRevision
        ) return false
      }
      if (sameSession && existingRuntime?.sessionSnapshot?.phase !== 'running') return false

      const now = monotonicNow()
      const previousSnapshot = sameSession ? existingRuntime?.sessionSnapshot : undefined
      const mergedSnapshot: GameSessionSnapshot = previousSnapshot
        ? {
            ...snapshot,
            elapsedSeconds: Math.max(previousSnapshot.elapsedSeconds, snapshot.elapsedSeconds),
            accountedSeconds: Math.max(previousSnapshot.accountedSeconds, snapshot.accountedSeconds),
          }
        : snapshot
      const runtime: GameRuntimeInfo = {
        id: resourceRef.resourceId,
        pid: snapshot.pid,
        windowTitles: [...snapshot.windowTitles],
        gameName: snapshot.gameName ?? '',
        startTime: snapshot.confirmedAt,
        resourceRef,
        sessionId: snapshot.sessionId,
        sessionSnapshot: mergedSnapshot,
        receivedAt: now,
        mutationVersion: version,
      }
      if (existing && !sameSession) runningGames.value.delete(existing[0])
      const runtimeKey = sameSession && existing
        ? existing[0]
        : preferredRuntimeKey(resourceRef)
      runningGames.value.set(runtimeKey, runtime)
      startDisplayTimer()
      return true
    }

    if (sameSession && existing) {
      runningGames.value.delete(existing[0])
      restoreRawRuntimeKey(resourceRef)
    }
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
    try {
      const result = await api.syncGameSessions({ targets: [target] })
      if (!result || !('success' in result) || result.success !== true || !Array.isArray(result.sessions)) return false

      for (const snapshot of result.sessions) {
        if (!validSessionSnapshot(snapshot) || !isSameResourceRef(snapshot.resourceRef, target.resourceRef)) return false
        if (target.sessionId && snapshot.sessionId !== target.sessionId) return false
        const current = getRuntimeForSession(target.resourceRef)
        if (current && current.mutationVersion !== undefined && current.mutationVersion > versionAtRequest &&
            current.sessionId !== snapshot.sessionId) continue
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
        const projection = committedGameSessionStats.value.get(key)
        if (projection && projection.mutationVersion > versionAtRequest) continue
        applyGameSessionSnapshot(snapshot)
      }

      // The empty-target contract is authoritative for owned running sessions.
      // Do not remove an entry touched by a newer event while this sync was in flight.
      for (const [runtimeKey, runtime] of Array.from(runningGames.value.entries())) {
        if (!runtime.sessionId || !runtime.resourceRef || !isRuntimeRunning(runtime)) continue
        const key = resourceSessionKey(runtime.resourceRef)
        if (seen.has(key) || (runtime.mutationVersion ?? 0) > versionAtRequest) continue
        runningGames.value.delete(runtimeKey)
        restoreRawRuntimeKey(runtime.resourceRef)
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

