import { describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import {
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
} from 'vue-router'
import {
  useNavigation,
  type NavigationSaveManager,
} from '../../composables/useNavigation'

type LoadedSettings = Awaited<ReturnType<NavigationSaveManager['loadSettings']>>
type SettingsPayload = Exclude<LoadedSettings, null>
type SavePayload = Parameters<NavigationSaveManager['saveSettings']>[0]

const ROUTE_STUB = defineComponent({
  name: 'NavigationPersistenceExitRouteStub',
  setup: () => () => null,
})

const SETTINGS_SOURCE = {
  theme: 'B',
  backgroundImagePath: 'owned://navigation-persistence-exit/background.png',
  lastView: 'home',
  futureOwnerField: {
    revision: 4,
    routeHints: ['preserve-this-field', 'do-not-normalize'],
  },
}

const BASE_SETTINGS: SettingsPayload = { ...SETTINGS_SOURCE }

const ROUTES: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: ROUTE_STUB },
  { path: '/search', name: 'search', component: ROUTE_STUB },
  { path: '/games', name: 'games', component: ROUTE_STUB },
  { path: '/category/:categoryId', name: 'category-detail', component: ROUTE_STUB },
  { path: '/category-center', name: 'category-center', component: ROUTE_STUB },
  {
    path: '/folder/:folderId',
    name: 'folder-window',
    component: ROUTE_STUB,
    meta: { isFolderWindow: true },
  },
  { path: '/unnamed', component: ROUTE_STUB },
]

const DEADLINE_MS = 1000

interface OwnedDeferred<T> {
  readonly promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
  reject(reason: Error): void
}

function deferred<T>(): OwnedDeferred<T> {
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let rejectPromise!: (reason?: Error) => void
  let isSettled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  return {
    promise,
    get settled() {
      return isSettled
    },
    resolve(value) {
      if (isSettled) return
      isSettled = true
      resolvePromise(value)
    },
    reject(reason) {
      if (isSettled) return
      isSettled = true
      rejectPromise(reason)
    },
  }
}

async function withinDeadline<T>(value: PromiseLike<T> | T, label: string): Promise<T> {
  const promise = Promise.resolve(value)
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(label + ' exceeded ' + DEADLINE_MS + 'ms')), DEADLINE_MS)
  })

  try {
    return await Promise.race([promise, deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function flushPromiseJobs(): Promise<void> {
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve()
}

interface Drainable {
  drain(): Promise<void>
}

interface Watched<T> extends Drainable {
  readonly promise: Promise<T>
  readonly state: 'pending' | 'fulfilled' | 'rejected'
}

function watch<T>(
  value: PromiseLike<T> | T,
  label: string,
  ownedPublicPromises: Drainable[],
): Watched<T> {
  const promise = Promise.resolve(value)
  let state: Watched<T>['state'] = 'pending'
  const settled = promise.then(
    () => { state = 'fulfilled' },
    () => { state = 'rejected' },
  )
  const watched: Watched<T> = {
    promise,
    get state() {
      return state
    },
    async drain() {
      await withinDeadline(settled, label)
    },
  }
  ownedPublicPromises.push(watched)
  return watched
}

async function drainPublicPromises(ownedPublicPromises: readonly Drainable[]): Promise<void> {
  await Promise.all(ownedPublicPromises.map((owned) => owned.drain()))
}

interface FixtureOptions {
  loadSettings?: NavigationSaveManager['loadSettings']
  saveSettings?: NavigationSaveManager['saveSettings']
}

async function createNavigationFixture(options: FixtureOptions = {}) {
  const history = createMemoryHistory()
  const router = createRouter({ history, routes: ROUTES })
  await router.push({ name: 'home' })

  const loadSettings = vi.fn<NavigationSaveManager['loadSettings']>(
    options.loadSettings ?? (async () => ({ ...BASE_SETTINGS })),
  )
  const savedPayloads: SavePayload[] = []
  const saveSettings = vi.fn<NavigationSaveManager['saveSettings']>(async (settings) => {
    savedPayloads.push(settings)
    return options.saveSettings ? await options.saveSettings(settings) : true
  })
  const navigation = useNavigation({
    router,
    getRoute: () => router.currentRoute.value,
    saveManager: { loadSettings, saveSettings },
    getHiddenViewIds: () => [],
    getValidViewIds: () => ['home', 'search', 'games', 'category-detail', 'category-center', 'folder-window'],
  })
  const routerPush = vi.spyOn(router, 'push')

  return {
    history,
    router,
    routerPush,
    navigation,
    loadSettings,
    saveSettings,
    savedPayloads,
  }
}

describe('useNavigation exit persistence preparation', () => {
  it('waits for an accepted read and true save, locks new navigation work, and commits without a second save', async () => {
    const heldLoad = deferred<LoadedSettings>()
    const heldSave = deferred<boolean>()
    const loadStarted = deferred<void>()
    const saveStarted = deferred<void>()
    const ownedPublicPromises: Drainable[] = []
    const fixture = await createNavigationFixture({
      loadSettings: async () => {
        loadStarted.resolve(undefined)
        return await heldLoad.promise
      },
      saveSettings: async () => {
        saveStarted.resolve(undefined)
        return await heldSave.promise
      },
    })

    try {
      await fixture.router.push({ name: 'search' })
      fixture.routerPush.mockClear()

      const acceptedPersist = watch(
        fixture.navigation.persistCurrentView(),
        'accepted persistCurrentView',
        ownedPublicPromises,
      )
      await withinDeadline(loadStarted.promise, 'accepted settings read')
      expect(fixture.loadSettings).toHaveBeenCalledTimes(1)
      expect(fixture.saveSettings).not.toHaveBeenCalled()

      const preparation = watch(
        fixture.navigation.prepareExit('exit-lock-search'),
        'exit preparation behind held settings save',
        ownedPublicPromises,
      )
      expect(fixture.navigation.prepareExit('exit-lock-search')).toBe(preparation.promise)
      const competingAttempt = watch(
        fixture.navigation.prepareExit('exit-lock-games'),
        'competing exit attempt',
        ownedPublicPromises,
      )
      expect(await withinDeadline(competingAttempt.promise, 'competing exit result'))
        .toMatchObject({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      await flushPromiseJobs()
      expect(preparation.state).toBe('pending')

      const blockedCalls = [
        watch(fixture.navigation.persistCurrentView(), 'locked persistCurrentView', ownedPublicPromises),
        watch(fixture.navigation.saveCurrentView('games'), 'locked saveCurrentView', ownedPublicPromises),
        watch(fixture.navigation.navigateTo('games'), 'locked navigateTo', ownedPublicPromises),
        watch(
          fixture.navigation.navigateToCustomCategory('late-category'),
          'locked navigateToCustomCategory',
          ownedPublicPromises,
        ),
        watch(fixture.navigation.restoreLastView(), 'locked restoreLastView', ownedPublicPromises),
      ]
      await withinDeadline(
        Promise.all(blockedCalls.map((call) => call.promise)),
        'locked public calls',
      )
      expect(fixture.loadSettings).toHaveBeenCalledTimes(1)
      expect(fixture.saveSettings).not.toHaveBeenCalled()
      expect(fixture.routerPush).not.toHaveBeenCalled()

      heldLoad.resolve({ ...BASE_SETTINGS })
      await withinDeadline(saveStarted.promise, 'accepted boolean save begins')
      expect(fixture.loadSettings).toHaveBeenCalledTimes(1)
      expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
      expect(fixture.savedPayloads).toEqual([{
        theme: 'B',
        backgroundImagePath: 'owned://navigation-persistence-exit/background.png',
        lastView: 'search',
        futureOwnerField: {
          revision: 4,
          routeHints: ['preserve-this-field', 'do-not-normalize'],
        },
      }])
      await flushPromiseJobs()
      expect(preparation.state).toBe('pending')

      heldSave.resolve(true)
      expect(await withinDeadline(preparation.promise, 'ready exit result')).toMatchObject({ ok: true })
      await withinDeadline(acceptedPersist.promise, 'accepted persist settles after true save')
      const committedExit = watch(
        fixture.navigation.commitExit('exit-lock-search'),
        'commit prepared exit',
        ownedPublicPromises,
      )
      expect(await withinDeadline(committedExit.promise, 'commit prepared exit')).toMatchObject({ ok: true })
      expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
      expect(fixture.router.currentRoute.value.name).toBe('search')
      expect(fixture.routerPush).not.toHaveBeenCalled()
    } finally {
      heldLoad.resolve({ ...BASE_SETTINGS })
      heldSave.resolve(true)
      loadStarted.resolve(undefined)
      saveStarted.resolve(undefined)
      try {
        await drainPublicPromises(ownedPublicPromises)
      } finally {
        fixture.history.destroy()
      }
    }
  })

  it('keeps false and rejected saves locked until abort, then retries through a new public persist and true acknowledgement', async () => {
    for (const failureMode of ['false', 'reject'] as const) {
      const firstSave = deferred<boolean>()
      const retrySave = deferred<boolean>()
      const saveStarted = deferred<void>()
      const retrySaveStarted = deferred<void>()
      const ownedPublicPromises: Drainable[] = []
      let savePhase = 0
      const fixture = await createNavigationFixture({
        saveSettings: async () => {
          savePhase += 1
          if (savePhase === 1) {
            saveStarted.resolve(undefined)
            return await firstSave.promise
          }
          retrySaveStarted.resolve(undefined)
          return await retrySave.promise
        },
      })

      try {
        await fixture.router.push({ name: 'search' })
        fixture.routerPush.mockClear()

        const failedPersist = watch(
          fixture.navigation.persistCurrentView(),
          failureMode + ' failed persistCurrentView',
          ownedPublicPromises,
        )
        await withinDeadline(saveStarted.promise, failureMode + ' initial save')
        const exitId = 'exit-save-' + failureMode
        const failedPreparation = watch(
          fixture.navigation.prepareExit(exitId),
          failureMode + ' failed exit preparation',
          ownedPublicPromises,
        )
        await flushPromiseJobs()
        expect(failedPreparation.state).toBe('pending')
        expect(fixture.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixture.saveSettings).toHaveBeenCalledTimes(1)

        if (failureMode === 'false') firstSave.resolve(false)
        else firstSave.reject(new Error('owned settings write rejection'))

        const failedResult = await withinDeadline(failedPreparation.promise, failureMode + ' failure result')
        expect(failedResult).toMatchObject({ ok: false, code: 'NAVIGATION_SAVE_FAILED' })
        const sameFailedAttempt = fixture.navigation.prepareExit(exitId)
        expect(sameFailedAttempt).toBe(failedPreparation.promise)
        expect(await withinDeadline(sameFailedAttempt, failureMode + ' retained failure result')).toBe(failedResult)
        const failedCommit = watch(
          fixture.navigation.commitExit(exitId),
          failureMode + ' commit before successful preparation',
          ownedPublicPromises,
        )
        expect(await withinDeadline(failedCommit.promise, failureMode + ' failed commit result'))
          .toMatchObject({ ok: false, code: 'EXIT_NOT_PREPARED' })
        const competingAttempt = watch(
          fixture.navigation.prepareExit(exitId + '-other'),
          failureMode + ' competing failed lease',
          ownedPublicPromises,
        )
        expect(await withinDeadline(competingAttempt.promise, failureMode + ' busy result'))
          .toMatchObject({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })

        const rejectedLockedPersist = watch(
          fixture.navigation.persistCurrentView(),
          failureMode + ' persist blocked by failed lease',
          ownedPublicPromises,
        )
        const rejectedLockedNavigation = watch(
          fixture.navigation.navigateTo('games'),
          failureMode + ' navigation blocked by failed lease',
          ownedPublicPromises,
        )
        await withinDeadline(
          Promise.all([rejectedLockedPersist.promise, rejectedLockedNavigation.promise]),
          failureMode + ' locked calls settle',
        )
        expect(fixture.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
        expect(fixture.routerPush).not.toHaveBeenCalled()
        await failedPersist.drain()

        expect(fixture.navigation.abortExit(exitId)).toMatchObject({ ok: true })
        const retiredPreparation = watch(
          fixture.navigation.prepareExit(exitId),
          failureMode + ' retired exit attempt',
          ownedPublicPromises,
        )
        expect(await withinDeadline(retiredPreparation.promise, failureMode + ' stale result'))
          .toMatchObject({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

        const retryPersist = watch(
          fixture.navigation.persistCurrentView(),
          failureMode + ' retry persistCurrentView',
          ownedPublicPromises,
        )
        await withinDeadline(retrySaveStarted.promise, failureMode + ' retry save')
        const retryId = exitId + '-retry'
        const retryPreparation = watch(
          fixture.navigation.prepareExit(retryId),
          failureMode + ' retry exit preparation',
          ownedPublicPromises,
        )
        await flushPromiseJobs()
        expect(retryPreparation.state).toBe('pending')
        expect(fixture.loadSettings).toHaveBeenCalledTimes(2)
        expect(fixture.saveSettings).toHaveBeenCalledTimes(2)

        retrySave.resolve(true)
        expect(await withinDeadline(retryPreparation.promise, failureMode + ' retry ready result'))
          .toMatchObject({ ok: true })
        await withinDeadline(retryPersist.promise, failureMode + ' retry public persist')
        const retryCommit = watch(
          fixture.navigation.commitExit(retryId),
          failureMode + ' retry commit',
          ownedPublicPromises,
        )
        expect(await withinDeadline(retryCommit.promise, failureMode + ' retry commit result'))
          .toMatchObject({ ok: true })
        expect(fixture.loadSettings).toHaveBeenCalledTimes(2)
        expect(fixture.saveSettings).toHaveBeenCalledTimes(2)
        expect(fixture.savedPayloads).toEqual([
          {
            theme: 'B',
            backgroundImagePath: 'owned://navigation-persistence-exit/background.png',
            lastView: 'search',
            futureOwnerField: {
              revision: 4,
              routeHints: ['preserve-this-field', 'do-not-normalize'],
            },
          },
          {
            theme: 'B',
            backgroundImagePath: 'owned://navigation-persistence-exit/background.png',
            lastView: 'search',
            futureOwnerField: {
              revision: 4,
              routeHints: ['preserve-this-field', 'do-not-normalize'],
            },
          },
        ])
        expect(fixture.router.currentRoute.value.name).toBe('search')
        expect(fixture.routerPush).not.toHaveBeenCalled()
      } finally {
        firstSave.resolve(true)
        retrySave.resolve(true)
        saveStarted.resolve(undefined)
        retrySaveStarted.resolve(undefined)
        try {
          await drainPublicPromises(ownedPublicPromises)
        } finally {
          fixture.history.destroy()
        }
      }
    }
  })

  it('fails preparation on null or rejected reads without saving, then retires the failed attempt on abort', async () => {
    for (const failureMode of ['null', 'reject'] as const) {
      const heldRead = deferred<LoadedSettings>()
      const readStarted = deferred<void>()
      const ownedPublicPromises: Drainable[] = []
      const fixture = await createNavigationFixture({
        loadSettings: async () => {
          readStarted.resolve(undefined)
          return await heldRead.promise
        },
      })

      try {
        const publicPersist = watch(
          fixture.navigation.persistCurrentView(),
          failureMode + ' read persistCurrentView',
          ownedPublicPromises,
        )
        await withinDeadline(readStarted.promise, failureMode + ' settings read')
        const exitId = 'exit-read-' + failureMode
        const preparation = watch(
          fixture.navigation.prepareExit(exitId),
          failureMode + ' read-failure preparation',
          ownedPublicPromises,
        )
        await flushPromiseJobs()
        expect(preparation.state).toBe('pending')
        expect(fixture.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixture.saveSettings).not.toHaveBeenCalled()

        if (failureMode === 'null') heldRead.resolve(null)
        else heldRead.reject(new Error('owned settings read rejection'))

        const failedResult = await withinDeadline(preparation.promise, failureMode + ' read failure result')
        expect(failedResult).toMatchObject({ ok: false, code: 'NAVIGATION_READ_FAILED' })
        expect(fixture.saveSettings).not.toHaveBeenCalled()
        expect(fixture.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixture.navigation.prepareExit(exitId)).toBe(preparation.promise)
        expect(await withinDeadline(
          fixture.navigation.prepareExit(exitId),
          failureMode + ' retained read failure',
        )).toBe(failedResult)
        expect(fixture.navigation.abortExit(exitId)).toMatchObject({ ok: true })
        const stalePreparation = watch(
          fixture.navigation.prepareExit(exitId),
          failureMode + ' stale read lease',
          ownedPublicPromises,
        )
        expect(await withinDeadline(stalePreparation.promise, failureMode + ' stale read result'))
          .toMatchObject({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
        await publicPersist.drain()
        expect(fixture.routerPush).not.toHaveBeenCalled()
      } finally {
        heldRead.resolve({ ...BASE_SETTINGS })
        readStarted.resolve(undefined)
        try {
          await drainPublicPromises(ownedPublicPromises)
        } finally {
          fixture.history.destroy()
        }
      }
    }
  })

  it('keeps a new exit waiting for the same accepted read or save after the older attempt is aborted', async () => {
    for (const phase of ['read', 'save'] as const) {
      const heldRead = deferred<LoadedSettings>()
      const heldSave = deferred<boolean>()
      const loadStarted = deferred<void>()
      const saveStarted = deferred<void>()
      const ownedPublicPromises: Drainable[] = []
      const fixture = await createNavigationFixture({
        loadSettings: async () => {
          loadStarted.resolve(undefined)
          return phase === 'read' ? await heldRead.promise : { ...BASE_SETTINGS }
        },
        saveSettings: async () => {
          saveStarted.resolve(undefined)
          return await heldSave.promise
        },
      })

      try {
        const acceptedPersist = watch(
          fixture.navigation.persistCurrentView(),
          phase + ' accepted persistCurrentView',
          ownedPublicPromises,
        )
        await withinDeadline(loadStarted.promise, phase + ' accepted read')
        if (phase === 'save') await withinDeadline(saveStarted.promise, 'held accepted save')

        const oldId = 'exit-old-' + phase
        const oldPreparation = watch(
          fixture.navigation.prepareExit(oldId),
          phase + ' old exit preparation',
          ownedPublicPromises,
        )
        await flushPromiseJobs()
        expect(oldPreparation.state).toBe('pending')
        expect(fixture.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixture.saveSettings).toHaveBeenCalledTimes(phase === 'save' ? 1 : 0)

        expect(fixture.navigation.abortExit(oldId)).toMatchObject({ ok: true })
        expect(await withinDeadline(oldPreparation.promise, phase + ' immediate old stale result'))
          .toMatchObject({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
        const newPreparation = watch(
          fixture.navigation.prepareExit('exit-new-' + phase),
          phase + ' new exit preparation',
          ownedPublicPromises,
        )
        await flushPromiseJobs()
        expect(newPreparation.state).toBe('pending')
        expect(fixture.loadSettings).toHaveBeenCalledTimes(1)

        if (phase === 'read') {
          heldRead.resolve({ ...BASE_SETTINGS })
          await withinDeadline(saveStarted.promise, 'save starts after late read')
          expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
          await flushPromiseJobs()
          expect(newPreparation.state).toBe('pending')
        } else {
          expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
        }

        heldSave.resolve(true)
        expect(await withinDeadline(newPreparation.promise, phase + ' new ready result'))
          .toMatchObject({ ok: true })
        expect(await withinDeadline(oldPreparation.promise, phase + ' old result remains stale'))
          .toMatchObject({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
        await withinDeadline(acceptedPersist.promise, phase + ' original accepted work settles')
        expect(fixture.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
        const newCommit = watch(
          fixture.navigation.commitExit('exit-new-' + phase),
          phase + ' new commit',
          ownedPublicPromises,
        )
        expect(await withinDeadline(newCommit.promise, phase + ' commit result')).toMatchObject({ ok: true })
        expect(fixture.savedPayloads).toEqual([{
          theme: 'B',
          backgroundImagePath: 'owned://navigation-persistence-exit/background.png',
          lastView: 'home',
          futureOwnerField: {
            revision: 4,
            routeHints: ['preserve-this-field', 'do-not-normalize'],
          },
        }])
        expect(fixture.routerPush).not.toHaveBeenCalled()
      } finally {
        heldRead.resolve({ ...BASE_SETTINGS })
        heldSave.resolve(true)
        loadStarted.resolve(undefined)
        saveStarted.resolve(undefined)
        try {
          await drainPublicPromises(ownedPublicPromises)
        } finally {
          fixture.history.destroy()
        }
      }
    }
  })

  it('disposes A without letting its late read or save affect an independent live B instance', async () => {
    for (const phase of ['read', 'save'] as const) {
      const aHeldRead = deferred<LoadedSettings>()
      const aHeldSave = deferred<boolean>()
      const aLoadStarted = deferred<void>()
      const aSaveStarted = deferred<void>()
      const bHeldRead = deferred<LoadedSettings>()
      const bHeldSave = deferred<boolean>()
      const bLoadStarted = deferred<void>()
      const bSaveStarted = deferred<void>()
      const ownedPublicPromises: Drainable[] = []
      const fixtureA = await createNavigationFixture({
        loadSettings: async () => {
          aLoadStarted.resolve(undefined)
          return phase === 'read' ? await aHeldRead.promise : { ...BASE_SETTINGS }
        },
        saveSettings: async () => {
          aSaveStarted.resolve(undefined)
          return await aHeldSave.promise
        },
      })
      const fixtureB = await createNavigationFixture({
        loadSettings: async () => {
          bLoadStarted.resolve(undefined)
          return await bHeldRead.promise
        },
        saveSettings: async () => {
          bSaveStarted.resolve(undefined)
          return await bHeldSave.promise
        },
      })

      try {
        const aPersist = watch(
          fixtureA.navigation.persistCurrentView(),
          phase + ' A accepted persist',
          ownedPublicPromises,
        )
        await withinDeadline(aLoadStarted.promise, phase + ' A read')
        if (phase === 'save') await withinDeadline(aSaveStarted.promise, 'A held save')
        const aPreparation = watch(
          fixtureA.navigation.prepareExit('exit-A-' + phase),
          phase + ' A preparation',
          ownedPublicPromises,
        )
        await flushPromiseJobs()
        expect(aPreparation.state).toBe('pending')

        const bPersist = watch(
          fixtureB.navigation.persistCurrentView(),
          phase + ' B accepted persist',
          ownedPublicPromises,
        )
        await withinDeadline(bLoadStarted.promise, phase + ' B read')
        const bPreparation = watch(
          fixtureB.navigation.prepareExit('exit-B-' + phase),
          phase + ' B preparation',
          ownedPublicPromises,
        )
        await flushPromiseJobs()
        expect(bPreparation.state).toBe('pending')
        expect(fixtureA.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixtureA.saveSettings).toHaveBeenCalledTimes(phase === 'save' ? 1 : 0)
        expect(fixtureB.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixtureB.saveSettings).not.toHaveBeenCalled()

        fixtureA.navigation.dispose()
        fixtureA.navigation.dispose()
        expect(await withinDeadline(aPreparation.promise, phase + ' A ended result'))
          .toMatchObject({ ok: false, code: 'EXIT_NAVIGATION_ENDED' })
        const aAfterDispose = [
          watch(fixtureA.navigation.persistCurrentView(), phase + ' disposed A persist', ownedPublicPromises),
          watch(fixtureA.navigation.saveCurrentView('games'), phase + ' disposed A saveCurrentView', ownedPublicPromises),
          watch(fixtureA.navigation.navigateTo('games'), phase + ' disposed A navigate', ownedPublicPromises),
          watch(
            fixtureA.navigation.navigateToCustomCategory('disposed-category'),
            phase + ' disposed A custom navigation',
            ownedPublicPromises,
          ),
          watch(fixtureA.navigation.restoreLastView(), phase + ' disposed A restore', ownedPublicPromises),
        ]
        const aSecondPreparation = watch(
          fixtureA.navigation.prepareExit('exit-A-after-dispose-' + phase),
          phase + ' A post-dispose preparation',
          ownedPublicPromises,
        )
        expect(await withinDeadline(aSecondPreparation.promise, phase + ' A post-dispose result'))
          .toMatchObject({ ok: false, code: 'EXIT_NAVIGATION_ENDED' })
        await withinDeadline(
          Promise.all(aAfterDispose.map((call) => call.promise)),
          phase + ' disposed A calls settle',
        )
        expect(fixtureA.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixtureA.saveSettings).toHaveBeenCalledTimes(phase === 'save' ? 1 : 0)
        expect(fixtureA.routerPush).not.toHaveBeenCalled()

        if (phase === 'read') aHeldRead.resolve({ ...BASE_SETTINGS })
        else aHeldSave.resolve(true)
        await aPersist.drain()
        expect(fixtureA.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixtureA.saveSettings).toHaveBeenCalledTimes(phase === 'save' ? 1 : 0)
        await flushPromiseJobs()
        expect(bPreparation.state).toBe('pending')
        expect(fixtureB.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixtureB.saveSettings).not.toHaveBeenCalled()

        bHeldRead.resolve({ ...BASE_SETTINGS })
        await withinDeadline(bSaveStarted.promise, phase + ' B save')
        await flushPromiseJobs()
        expect(bPreparation.state).toBe('pending')
        expect(fixtureB.saveSettings).toHaveBeenCalledTimes(1)
        bHeldSave.resolve(true)
        expect(await withinDeadline(bPreparation.promise, phase + ' B ready result'))
          .toMatchObject({ ok: true })
        await withinDeadline(bPersist.promise, phase + ' B persist settles')
        const bCommit = watch(
          fixtureB.navigation.commitExit('exit-B-' + phase),
          phase + ' B commit',
          ownedPublicPromises,
        )
        expect(await withinDeadline(bCommit.promise, phase + ' B commit result')).toMatchObject({ ok: true })
        expect(fixtureB.loadSettings).toHaveBeenCalledTimes(1)
        expect(fixtureB.saveSettings).toHaveBeenCalledTimes(1)
        expect(fixtureB.savedPayloads).toEqual([{
          theme: 'B',
          backgroundImagePath: 'owned://navigation-persistence-exit/background.png',
          lastView: 'home',
          futureOwnerField: {
            revision: 4,
            routeHints: ['preserve-this-field', 'do-not-normalize'],
          },
        }])
        expect(fixtureB.routerPush).not.toHaveBeenCalled()
      } finally {
        aHeldRead.resolve({ ...BASE_SETTINGS })
        aHeldSave.resolve(true)
        bHeldRead.resolve({ ...BASE_SETTINGS })
        bHeldSave.resolve(true)
        aLoadStarted.resolve(undefined)
        aSaveStarted.resolve(undefined)
        bLoadStarted.resolve(undefined)
        bSaveStarted.resolve(undefined)
        try {
          await drainPublicPromises(ownedPublicPromises)
        } finally {
          fixtureA.history.destroy()
          fixtureB.history.destroy()
        }
      }
    }
  })

  it('preserves folder and unnamed route controls, validates attempt IDs, and retains the six legacy navigation APIs', async () => {
    const ownedPublicPromises: Drainable[] = []
    const fixture = await createNavigationFixture()

    try {
      const normalNavigation = watch(
        fixture.navigation.navigateTo('search'),
        'legacy navigateTo normal route',
        ownedPublicPromises,
      )
      await withinDeadline(normalNavigation.promise, 'legacy navigateTo normal route')
      expect(fixture.router.currentRoute.value.name).toBe('search')

      const fallbackNavigation = watch(
        fixture.navigation.navigateTo('does-not-exist'),
        'legacy navigateTo fallback',
        ownedPublicPromises,
      )
      await withinDeadline(fallbackNavigation.promise, 'legacy navigateTo fallback')
      expect(fixture.router.currentRoute.value.name).toBe('home')

      const customNavigation = watch(
        fixture.navigation.navigateToCustomCategory('owned-category'),
        'legacy navigateToCustomCategory',
        ownedPublicPromises,
      )
      await withinDeadline(customNavigation.promise, 'legacy custom category navigation')
      expect(fixture.router.currentRoute.value.name).toBe('category-detail')
      expect(fixture.router.currentRoute.value.params.categoryId).toBe('owned-category')

      const lastView = watch(
        fixture.navigation.loadLastView(),
        'legacy loadLastView',
        ownedPublicPromises,
      )
      expect(await withinDeadline(lastView.promise, 'legacy loadLastView result')).toBe('home')
      const restoredView = watch(
        fixture.navigation.restoreLastView(),
        'legacy restoreLastView',
        ownedPublicPromises,
      )
      expect(await withinDeadline(restoredView.promise, 'legacy restoreLastView result')).toBe('home')
      expect(fixture.router.currentRoute.value.name).toBe('home')

      const persistedCurrentView = watch(
        fixture.navigation.persistCurrentView(),
        'legacy persistCurrentView',
        ownedPublicPromises,
      )
      await withinDeadline(persistedCurrentView.promise, 'legacy persistCurrentView')
      const savedExplicitView = watch(
        fixture.navigation.saveCurrentView('games'),
        'legacy saveCurrentView',
        ownedPublicPromises,
      )
      await withinDeadline(savedExplicitView.promise, 'legacy saveCurrentView')
      expect(fixture.loadSettings).toHaveBeenCalledTimes(4)
      expect(fixture.saveSettings).toHaveBeenCalledTimes(2)
      expect(fixture.savedPayloads).toEqual([
        {
          theme: 'B',
          backgroundImagePath: 'owned://navigation-persistence-exit/background.png',
          lastView: 'home',
          futureOwnerField: {
            revision: 4,
            routeHints: ['preserve-this-field', 'do-not-normalize'],
          },
        },
        {
          theme: 'B',
          backgroundImagePath: 'owned://navigation-persistence-exit/background.png',
          lastView: 'games',
          futureOwnerField: {
            revision: 4,
            routeHints: ['preserve-this-field', 'do-not-normalize'],
          },
        },
      ])

      await fixture.router.push({ name: 'folder-window', params: { folderId: 'owned-folder' } })
      fixture.routerPush.mockClear()
      const folderPersist = watch(
        fixture.navigation.persistCurrentView(),
        'folder route persist control',
        ownedPublicPromises,
      )
      await withinDeadline(folderPersist.promise, 'folder route persist')
      expect(fixture.loadSettings).toHaveBeenCalledTimes(4)
      expect(fixture.saveSettings).toHaveBeenCalledTimes(2)
      expect(fixture.routerPush).not.toHaveBeenCalled()
      const folderPreparation = watch(
        fixture.navigation.prepareExit('folder-with-no-pending-work'),
        'folder route empty preparation',
        ownedPublicPromises,
      )
      expect(await withinDeadline(folderPreparation.promise, 'folder route empty result'))
        .toMatchObject({ ok: true })
      const folderAbort = fixture.navigation.abortExit('folder-with-no-pending-work')
      expect(folderAbort).toMatchObject({ ok: true })
      const retiredFolderPreparation = watch(
        fixture.navigation.prepareExit('folder-with-no-pending-work'),
        'aborted folder attempt is retired',
        ownedPublicPromises,
      )
      expect(
        await withinDeadline(retiredFolderPreparation.promise, 'aborted folder attempt stale result'),
      ).toMatchObject({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(fixture.loadSettings).toHaveBeenCalledTimes(4)
      expect(fixture.saveSettings).toHaveBeenCalledTimes(2)

      await fixture.router.push('/unnamed')
      fixture.routerPush.mockClear()
      expect(fixture.router.currentRoute.value.name).toBeUndefined()
      const unnamedPersist = watch(
        fixture.navigation.persistCurrentView(),
        'unnamed route persist control',
        ownedPublicPromises,
      )
      await withinDeadline(unnamedPersist.promise, 'unnamed route persist')
      expect(fixture.loadSettings).toHaveBeenCalledTimes(4)
      expect(fixture.saveSettings).toHaveBeenCalledTimes(2)
      const unnamedPreparation = watch(
        fixture.navigation.prepareExit('unnamed-with-no-pending-work'),
        'unnamed route empty preparation',
        ownedPublicPromises,
      )
      expect(await withinDeadline(unnamedPreparation.promise, 'unnamed route empty result'))
        .toMatchObject({ ok: true })
      const unnamedAbort = fixture.navigation.abortExit('unnamed-with-no-pending-work')
      expect(unnamedAbort).toMatchObject({ ok: true })
      const retiredUnnamedPreparation = watch(
        fixture.navigation.prepareExit('unnamed-with-no-pending-work'),
        'aborted unnamed attempt is retired',
        ownedPublicPromises,
      )
      expect(
        await withinDeadline(
          retiredUnnamedPreparation.promise,
          'aborted unnamed attempt stale result',
        ),
      ).toMatchObject({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(fixture.loadSettings).toHaveBeenCalledTimes(4)
      expect(fixture.saveSettings).toHaveBeenCalledTimes(2)

      for (const invalidId of ['', '  ', ' leading-space', 'trailing-space ', 'x'.repeat(129)]) {
        const invalidPreparation = watch(
          fixture.navigation.prepareExit(invalidId),
          'invalid exit id ' + invalidId.length,
          ownedPublicPromises,
        )
        expect(await withinDeadline(invalidPreparation.promise, 'invalid exit id result'))
          .toMatchObject({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }
      expect(fixture.navigation.commitExit('unknown-attempt')).toMatchObject({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT',
      })
      expect(fixture.navigation.abortExit('unknown-attempt')).toMatchObject({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT',
      })

      const emptyWorkPreparation = watch(
        fixture.navigation.prepareExit('empty-work-ready'),
        'empty-work ready preparation',
        ownedPublicPromises,
      )
      expect(await withinDeadline(emptyWorkPreparation.promise, 'empty-work ready result'))
        .toMatchObject({ ok: true })
      const emptyWorkCommit = watch(
        fixture.navigation.commitExit('empty-work-ready'),
        'empty-work commit',
        ownedPublicPromises,
      )
      expect(await withinDeadline(emptyWorkCommit.promise, 'empty-work commit result'))
        .toMatchObject({ ok: true })
      const retiredPreparation = watch(
        fixture.navigation.prepareExit('empty-work-ready'),
        'committed attempt is retired',
        ownedPublicPromises,
      )
      expect(await withinDeadline(retiredPreparation.promise, 'committed attempt stale result'))
        .toMatchObject({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(fixture.navigation.commitExit('empty-work-ready')).toMatchObject({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT',
      })
      expect(fixture.navigation.abortExit('empty-work-ready')).toMatchObject({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT',
      })
      const endedPreparation = watch(
        fixture.navigation.prepareExit('after-end'),
        'new attempt after commit result',
        ownedPublicPromises,
      )
      expect(await withinDeadline(endedPreparation.promise, 'new attempt after commit result'))
        .toMatchObject({ ok: false, code: 'EXIT_NAVIGATION_ENDED' })
      expect(fixture.navigation.commitExit('after-end')).toMatchObject({
        ok: false,
        code: 'EXIT_NAVIGATION_ENDED',
      })
      expect(fixture.navigation.abortExit('after-end')).toMatchObject({
        ok: false,
        code: 'EXIT_NAVIGATION_ENDED',
      })

      fixture.navigation.dispose()
      fixture.navigation.dispose()
      const postDisposePreparation = watch(
        fixture.navigation.prepareExit('after-dispose'),
        'post-dispose attempt result',
        ownedPublicPromises,
      )
      expect(await withinDeadline(postDisposePreparation.promise, 'post-dispose result'))
        .toMatchObject({ ok: false, code: 'EXIT_NAVIGATION_ENDED' })
      const postDisposeCalls = [
        watch(fixture.navigation.persistCurrentView(), 'post-dispose persist', ownedPublicPromises),
        watch(fixture.navigation.saveCurrentView('games'), 'post-dispose explicit save', ownedPublicPromises),
        watch(fixture.navigation.navigateTo('search'), 'post-dispose navigation', ownedPublicPromises),
        watch(fixture.navigation.restoreLastView(), 'post-dispose restore', ownedPublicPromises),
      ]
      await withinDeadline(
        Promise.all(postDisposeCalls.map((call) => call.promise)),
        'post-dispose public calls',
      )
      expect(fixture.loadSettings).toHaveBeenCalledTimes(4)
      expect(fixture.saveSettings).toHaveBeenCalledTimes(2)
      expect(fixture.routerPush).not.toHaveBeenCalled()
    } finally {
      try {
        await drainPublicPromises(ownedPublicPromises)
      } finally {
        fixture.history.destroy()
      }
    }
  })
})
