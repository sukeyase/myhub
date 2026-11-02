import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { GameSessionResourceRef, GameSessionSnapshot } from '../types/gameSession'
import { useGameRunningStore } from '../stores/game-running'

const GAME_REF: GameSessionResourceRef = { resourceType: 'games', resourceId: 'session-store-game' }
const SOFTWARE_REF: GameSessionResourceRef = { resourceType: 'software', resourceId: 'session-store-game' }

function makeSnapshot(
  resourceRef: GameSessionResourceRef = GAME_REF,
  overrides: Partial<GameSessionSnapshot> = {},
): GameSessionSnapshot {
  return {
    resourceRef,
    sessionId: 'session-store-1',
    pid: 4401,
    phase: 'running',
    confirmedAt: 1_000,
    elapsedSeconds: 0,
    accountedSeconds: 0,
    windowTitles: ['Owned fixture window'],
    gameName: 'Owned fixture game',
    statsStatus: 'saved',
    statsRevision: 1,
    stats: { playTime: 100, playCount: 4, visitedSessions: ['2026-10-31T00:00:00.000Z'] },
    ...overrides,
  }
}

type SessionListener = (event: unknown, snapshot: GameSessionSnapshot) => void

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const stores: Array<ReturnType<typeof useGameRunningStore>> = []
let previousElectronApi: PropertyDescriptor | undefined

function installElectronApi(overrides: Record<string, unknown> = {}) {
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const listeners = new Set<SessionListener>()
  const order: string[] = []
  let unsubscribeCount = 0
  const api = {
    onGameSessionChanged: vi.fn((listener: SessionListener) => {
      order.push('listen')
      listeners.add(listener)
      return () => {
        if (listeners.delete(listener)) unsubscribeCount += 1
      }
    }),
    syncGameSessions: vi.fn(async () => {
      order.push('sync')
      return { success: true, sessions: [] }
    }),
    ...overrides,
  }
  Object.assign(window, { electronAPI: api })
  return {
    api,
    listeners,
    order,
    unsubscribeCount: () => unsubscribeCount,
    emit(snapshot: GameSessionSnapshot) {
      for (const listener of [...listeners]) listener(undefined, snapshot)
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-02T00:00:00.000Z'))
  setActivePinia(createPinia())
})

afterEach(() => {
  for (const store of stores.splice(0)) store.disconnect()
  if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
  else Reflect.deleteProperty(window, 'electronAPI')
  previousElectronApi = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('game session renderer store contract', () => {
  it('subscribes before one full sync and gives each renderer one exact unsubscribe', async () => {
    const fixture = installElectronApi()
    const mainPinia = createPinia()
    setActivePinia(mainPinia)
    const mainStore = useGameRunningStore()
    stores.push(mainStore)

    const mainOwner = {}
    const secondaryMainOwner = {}
    const firstConnect = mainStore.connect(mainOwner)
    const secondConnect = mainStore.connect(secondaryMainOwner)
    const duplicateConnect = mainStore.connect(mainOwner)
    await Promise.all([firstConnect, secondConnect, duplicateConnect])

    expect(fixture.order).toEqual(['listen', 'sync'])
    expect(fixture.api.onGameSessionChanged).toHaveBeenCalledTimes(1)
    expect(fixture.api.syncGameSessions).toHaveBeenCalledTimes(1)
    expect(fixture.api.syncGameSessions).toHaveBeenCalledWith({ targets: [] })

    setActivePinia(createPinia())
    const folderStore = useGameRunningStore()
    stores.push(folderStore)
    await folderStore.connect()
    expect(fixture.listeners.size).toBe(2)

    const running = makeSnapshot()
    fixture.emit(running)
    expect(mainStore.isGameSessionRunning(GAME_REF)).toBe(true)
    expect(folderStore.isGameSessionRunning(GAME_REF)).toBe(true)

    mainStore.disconnect(mainOwner)
    mainStore.disconnect(mainOwner)
    expect(fixture.unsubscribeCount()).toBe(0)
    expect(fixture.listeners.size).toBe(2)
    fixture.emit(makeSnapshot(GAME_REF, { phase: 'ended', durationSeconds: 5, endedAt: 6_000 }))
    expect(mainStore.isGameSessionRunning(GAME_REF)).toBe(false)
    expect(folderStore.isGameSessionRunning(GAME_REF)).toBe(false)

    mainStore.disconnect(secondaryMainOwner)
    expect(fixture.unsubscribeCount()).toBe(1)
    expect(fixture.listeners.size).toBe(1)
    fixture.emit(makeSnapshot(GAME_REF, { sessionId: 'after-disconnect', statsRevision: 2 }))
    expect(mainStore.isGameSessionRunning(GAME_REF)).toBe(false)
    expect(folderStore.isGameSessionRunning(GAME_REF)).toBe(true)

    folderStore.disconnect()
    expect(fixture.unsubscribeCount()).toBe(2)
  })

  it('keeps typed identities separate and projects only saved, non-regressing stats across the R2 watermark', () => {
    installElectronApi()
    const store = useGameRunningStore()
    stores.push(store)

    store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, {
      sessionId: 'game-session',
      elapsedSeconds: 5,
      stats: { playTime: 100, playCount: 5, visitedSessions: ['game-start'] },
    }))
    store.applyGameSessionSnapshot(makeSnapshot(SOFTWARE_REF, {
      sessionId: 'software-session',
      pid: 4401,
      statsRevision: 1,
      stats: { playTime: 9, playCount: 2, visitedSessions: ['software-start'] },
    }))

    expect(store.isGameSessionRunning(GAME_REF)).toBe(true)
    expect(store.isGameSessionRunning(SOFTWARE_REF)).toBe(true)
    expect(store.runningGames.size).toBe(2)
    expect(store.getSessionDuration(store.getSessionLookupId(GAME_REF))).toBe(5)
    expect(store.getSessionDuration(store.getSessionLookupId(SOFTWARE_REF))).toBe(0)
    expect(store.getGameSessionDisplayPlayTime(GAME_REF, 1)).toBe(105)

    vi.advanceTimersByTime(2_000)
    expect(store.getGameSessionDisplayPlayTime(GAME_REF, 1)).toBe(107)

    store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, {
      sessionId: 'game-session',
      elapsedSeconds: 7,
      accountedSeconds: 7,
      statsRevision: 2,
      stats: { playTime: 107, playCount: 5, visitedSessions: ['game-start'] },
    }))
    expect(store.getGameSessionDisplayPlayTime(GAME_REF, 1)).toBe(107)

    store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, {
      sessionId: 'game-session',
      statsRevision: null,
      stats: { playTime: 900, playCount: 90, visitedSessions: ['null-revision'] },
    }))
    store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, {
      sessionId: 'game-session',
      statsRevision: 1,
      stats: { playTime: 50, playCount: 1, visitedSessions: ['older-revision'] },
    }))
    expect(store.getCommittedGameSessionStats(GAME_REF)).toMatchObject({
      statsRevision: 2,
      stats: { playTime: 107, playCount: 5, visitedSessions: ['game-start'] },
    })

    store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, {
      sessionId: 'game-session',
      statsStatus: 'pending',
      statsRevision: 3,
      elapsedSeconds: 9,
      accountedSeconds: 7,
      stats: { playTime: 999, playCount: 99, visitedSessions: ['pending-only'] },
    }))
    expect(store.getCommittedGameSessionStats(GAME_REF)).toMatchObject({
      statsRevision: 2,
      stats: { playTime: 107, playCount: 5, visitedSessions: ['game-start'] },
    })
    expect(store.getGameSessionDisplayPlayTime(GAME_REF, 1)).toBe(109)

    store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, {
      sessionId: 'game-session',
      phase: 'untracked',
      pid: null,
      elapsedSeconds: 7,
      accountedSeconds: 7,
      statsStatus: 'saved',
      statsRevision: 2,
      stats: { playTime: 107, playCount: 5, visitedSessions: ['game-start'] },
    }))
    vi.advanceTimersByTime(10_000)
    expect(store.isGameSessionRunning(GAME_REF)).toBe(false)
    expect(store.getSessionDuration(store.getSessionLookupId(GAME_REF))).toBe(0)
    expect(store.getGameSessionDisplayPlayTime(GAME_REF, 1)).toBe(107)

    // The legacy facade remains one Map and its old PID consumer cannot consume a modern session.
    store.applyGameSessionSnapshot(makeSnapshot(GAME_REF, {
      sessionId: 'new-session',
      pid: 4401,
      phase: 'running',
      elapsedSeconds: 0,
      accountedSeconds: 0,
      statsRevision: 3,
      stats: { playTime: 107, playCount: 6, visitedSessions: ['game-start', 'new-start'] },
    }))
    expect(store.getRunningGamesMap()).toBe(store.runningGames)
    expect(store.consumeRunningGame(GAME_REF.resourceId, 4401)).toBeNull()
    expect(store.getGameSessionRuntime(GAME_REF)?.sessionId).toBe('new-session')
  })

  it('ignores late full and targeted snapshots from an older session without replacing the current one', async () => {
    const fullSync = deferred<{ success: true; sessions: GameSessionSnapshot[] }>()
    const fixture = installElectronApi({
      syncGameSessions: vi.fn(() => fullSync.promise),
    })
    const store = useGameRunningStore()
    stores.push(store)
    const connecting = store.connect()

    const current = makeSnapshot(GAME_REF, {
      sessionId: 'current-session',
      statsRevision: 5,
      elapsedSeconds: 11,
      accountedSeconds: 4,
      stats: { playTime: 104, playCount: 8, visitedSessions: ['current'] },
    })
    fixture.emit(current)
    fullSync.resolve({
      success: true,
      sessions: [makeSnapshot(GAME_REF, {
        sessionId: 'older-session',
        statsRevision: 4,
        elapsedSeconds: 20,
        accountedSeconds: 0,
        stats: { playTime: 80, playCount: 7, visitedSessions: ['older'] },
      })],
    })
    await connecting

    expect(store.getGameSessionRuntime(GAME_REF)?.sessionId).toBe('current-session')
    expect(store.getCommittedGameSessionStats(GAME_REF)).toMatchObject({
      statsRevision: 5,
      stats: { playTime: 104, playCount: 8, visitedSessions: ['current'] },
    })

    ;(fixture.api.syncGameSessions as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      sessions: [makeSnapshot(GAME_REF, {
        sessionId: 'older-session',
        phase: 'ended',
        durationSeconds: 20,
        endedAt: 21_000,
        statsRevision: 4,
        stats: { playTime: 80, playCount: 7, visitedSessions: ['older'] },
      })],
    })
    await store.syncGameSessionTarget({ resourceRef: GAME_REF, sessionId: 'older-session' })
    expect(store.getGameSessionRuntime(GAME_REF)?.sessionId).toBe('current-session')

    ;(fixture.api.syncGameSessions as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      sessions: [],
    })
    await store.syncGameSessionTarget({ resourceRef: GAME_REF, sessionId: 'older-session' })
    expect(store.getGameSessionRuntime(GAME_REF)?.sessionId).toBe('current-session')
  })

  it('connects App before child views and disconnects the renderer owner once', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    const createdIndex = source.indexOf('created() {')
    const connectIndex = source.indexOf('void this._gameRunningStore.connect(this)')
    const mountedIndex = source.indexOf('async mounted() {')
    const unmountIndex = source.indexOf('beforeUnmount() {')
    const disconnectIndex = source.indexOf('this._gameRunningStore?.disconnect(this)', unmountIndex)

    expect(createdIndex).toBeGreaterThanOrEqual(0)
    expect(connectIndex).toBeGreaterThanOrEqual(0)
    expect(connectIndex).toBeGreaterThan(createdIndex)
    expect(mountedIndex).toBeGreaterThan(connectIndex)
    expect(unmountIndex).toBeGreaterThan(connectIndex)
    expect(disconnectIndex).toBeGreaterThan(unmountIndex)
    expect(source).toContain('routeMeta?.isFolderWindow === undefined || routeMeta?.isFolderWindow === false')
    expect(source).toContain('routeMeta?.isFolderWindow === true')
    expect(source).toContain("typeof sessionBridge?.onGameSessionChanged === 'function'")
    expect(source).toContain("typeof sessionBridge?.syncGameSessions === 'function'")
  })
})
