import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import {
  __resetWorkspacePanelSessionForTest,
  useWorkspacePanels,
  type WorkspacePanelOptions,
  type WorkspacePanelPersistence,
} from '../../composables/useWorkspacePanels'
import type { WorkspaceLayoutPatch, WorkspaceLayoutPreference } from '../../utils/SaveManager'

type PanelApi = ReturnType<typeof useWorkspacePanels>
type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

const mountedWrappers: VueWrapper[] = []
const observedPromises: Promise<unknown>[] = []
const deferredCleanups: Array<() => void> = []

function deferred<T>(cleanupValue: T): Deferred<T> {
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)

  const resolve = (value: T): void => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason: unknown): void => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }

  deferredCleanups.push(() => resolve(cleanupValue))
  return { promise, resolve, reject }
}

function observe<T>(promise: Promise<T>): Promise<T> {
  observedPromises.push(promise)
  void promise.then(() => undefined, () => undefined)
  return promise
}

function settlementFlag<T>(promise: Promise<T>): () => boolean {
  let settled = false
  void promise.then(
    () => { settled = true },
    () => { settled = true },
  )
  return () => settled
}

function makePersistence(
  save: WorkspacePanelPersistence['save'],
  load: WorkspacePanelPersistence['load'] = async () => null,
): WorkspacePanelPersistence {
  return { load, save }
}

function mountPanels(options: WorkspacePanelOptions = {}) {
  let panels!: PanelApi
  const wrapper = mount(defineComponent({
    name: 'WorkspacePanelsExitPreparationHost',
    setup() {
      panels = useWorkspacePanels(options)
      return () => h('div')
    },
  }))
  mountedWrappers.push(wrapper)
  return { wrapper, panels }
}

function unmountPanel(wrapper: VueWrapper): void {
  const index = mountedWrappers.indexOf(wrapper)
  if (index >= 0) mountedWrappers.splice(index, 1)
  wrapper.unmount()
}

function readPanelState(panels: PanelApi) {
  return {
    leftOpen: panels.leftOpen.value,
    rightOpen: panels.rightOpen.value,
    leftWidthRem: panels.leftWidthRem.value,
    rightWidthRem: panels.rightWidthRem.value,
    persistenceStatus: panels.persistenceStatus.value,
    persistenceError: panels.persistenceError.value,
  }
}

async function drainAsyncWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

afterEach(async () => {
  for (const cleanup of deferredCleanups.splice(0)) cleanup()
  await drainAsyncWork()
  await Promise.allSettled(observedPromises.splice(0))
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  await drainAsyncWork()
  __resetWorkspacePanelSessionForTest()
  vi.restoreAllMocks()
})

describe('useWorkspacePanels exit preparation', () => {
  it('readies without persistence debt, shares the active attempt, and freezes all user inputs while geometry updates', async () => {
    const saveWithoutKey = vi.fn(async (_scope: string, _patch: WorkspaceLayoutPatch) => true)
    const { panels } = mountPanels({
      leftOpen: false,
      rightOpen: false,
      rememberExplicitChoice: true,
      persistence: makePersistence(saveWithoutKey),
    })
    await drainAsyncWork()

    const first = observe(panels.prepareExit('missing-storage-key'))
    const sameAttempt = observe(panels.prepareExit('missing-storage-key'))
    expect(sameAttempt).toBe(first)
    expect(await observe(panels.prepareExit('another-attempt'))).toEqual({
      ok: false,
      code: 'EXIT_ATTEMPT_BUSY',
    })
    expect(await first).toEqual({ ok: true })

    const before = readPanelState(panels)
    const blockedInputs = [
      () => panels.setLeftOpen(true),
      () => panels.setRightOpen(true),
      () => panels.toggleLeft(),
      () => panels.toggleRight(),
      () => panels.closePanels(),
      () => panels.beginResize('left'),
      () => panels.updateWidth('left', 24),
      () => panels.commitWidth('left'),
      () => panels.cancelResize('left'),
      () => panels.requestPanelOpen('right'),
      () => panels.releasePanelRequest('right'),
      () => panels.retryPersistence(),
    ]
    for (const input of blockedInputs) {
      input()
      expect(readPanelState(panels)).toEqual(before)
    }

    panels.setViewportMode('compact')
    expect(panels.viewportMode.value).toBe('compact')
    expect(panels.layoutPressure.value).toBe(false)
    panels.setViewportMode('desktop')
    panels.setHostWidth(500)
    expect(panels.viewportMode.value).toBe('desktop')
    expect(panels.layoutPressure.value).toBe(true)
    expect(saveWithoutKey).not.toHaveBeenCalled()

    const saveWithoutPreference = vi.fn(async (_scope: string, _patch: WorkspaceLayoutPatch) => true)
    const noPreference = mountPanels({
      leftOpen: true,
      rightOpen: false,
      surfaceKey: 'exit-null-preference',
      rememberExplicitChoice: true,
      persistence: makePersistence(saveWithoutPreference, async () => null),
    })
    await drainAsyncWork()
    expect(await observe(noPreference.panels.prepareExit('null-preference'))).toEqual({ ok: true })
    expect(saveWithoutPreference).not.toHaveBeenCalled()
  })

  it('waits for every accepted serial patch before reporting ready', async () => {
    const firstSave = deferred<boolean>(false)
    const secondSave = deferred<boolean>(false)
    let saveCalls = 0
    const save = vi.fn((_scope: string, _patch: WorkspaceLayoutPatch) => {
      saveCalls += 1
      return saveCalls === 1 ? firstSave.promise : secondSave.promise
    })
    const { panels } = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'exit-serial-patches',
      rememberExplicitChoice: true,
      persistence: makePersistence(save),
    })
    await drainAsyncWork()

    panels.setLeftOpen(false)
    await drainAsyncWork()
    panels.setRightOpen(false)
    const preparation = observe(panels.prepareExit('serial-patches'))
    const preparationAgain = observe(panels.prepareExit('serial-patches'))
    expect(preparationAgain).toBe(preparation)
    expect(await observe(panels.prepareExit('serial-busy'))).toEqual({
      ok: false,
      code: 'EXIT_ATTEMPT_BUSY',
    })
    const isPrepared = settlementFlag(preparation)
    await drainAsyncWork()
    expect(isPrepared()).toBe(false)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenNthCalledWith(1, 'exit-serial-patches', { leftOpen: false })

    firstSave.resolve(true)
    await drainAsyncWork()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenNthCalledWith(2, 'exit-serial-patches', { rightOpen: false })
    expect(isPrepared()).toBe(false)

    secondSave.resolve(true)
    expect(await preparation).toEqual({ ok: true })
    expect(panels.persistenceStatus.value).toBe('idle')
    expect(readPanelState(panels)).toMatchObject({ leftOpen: false, rightOpen: false })
  })

  it('returns a structured failure on false and preserves queued choices for one explicit retry', async () => {
    const firstSave = deferred<boolean>(false)
    const retrySave = deferred<boolean>(false)
    let saveCalls = 0
    const save = vi.fn((_scope: string, _patch: WorkspaceLayoutPatch) => {
      saveCalls += 1
      return saveCalls === 1 ? firstSave.promise : retrySave.promise
    })
    const { panels } = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'exit-false-retain-queue',
      rememberExplicitChoice: true,
      persistence: makePersistence(save),
    })
    await drainAsyncWork()

    panels.setLeftOpen(false)
    await drainAsyncWork()
    panels.setRightOpen(false)
    const preparation = observe(panels.prepareExit('false-save'))
    const isPrepared = settlementFlag(preparation)
    await drainAsyncWork()
    expect(isPrepared()).toBe(false)

    firstSave.resolve(false)
    expect(await preparation).toEqual({ ok: false, code: 'WORKSPACE_SAVE_FAILED' })
    expect(panels.persistenceStatus.value).toBe('error')
    expect(panels.persistenceError.value).toBeTruthy()
    expect(readPanelState(panels)).toMatchObject({ leftOpen: false, rightOpen: false })
    expect(save).toHaveBeenCalledTimes(1)

    panels.retryPersistence()
    await drainAsyncWork()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenNthCalledWith(2, 'exit-false-retain-queue', {
      leftOpen: false,
      rightOpen: false,
    })
    retrySave.resolve(true)
    await drainAsyncWork()
    expect(panels.persistenceStatus.value).toBe('idle')
    expect(await observe(panels.prepareExit('after-explicit-retry'))).toEqual({ ok: true })
  })

  it('converts a rejected save to a failure result, observes it, and remains explicitly retryable', async () => {
    const rejectedSave = deferred<boolean>(false)
    const retrySave = deferred<boolean>(false)
    let saveCalls = 0
    const save = vi.fn((_scope: string, _patch: WorkspaceLayoutPatch) => {
      saveCalls += 1
      return saveCalls === 1 ? rejectedSave.promise : retrySave.promise
    })
    const { panels } = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'exit-rejected-save',
      rememberExplicitChoice: true,
      persistence: makePersistence(save),
    })
    await drainAsyncWork()

    panels.setRightOpen(false)
    await drainAsyncWork()
    const preparation = observe(panels.prepareExit('rejected-save'))
    const isPrepared = settlementFlag(preparation)
    await drainAsyncWork()
    expect(isPrepared()).toBe(false)

    rejectedSave.reject(new Error('controlled save rejection'))
    expect(await preparation).toEqual({ ok: false, code: 'WORKSPACE_SAVE_FAILED' })
    expect(panels.persistenceStatus.value).toBe('error')
    expect(panels.persistenceError.value).toBeTruthy()
    expect(panels.rightOpen.value).toBe(false)
    expect(save).toHaveBeenCalledTimes(1)

    panels.retryPersistence()
    await drainAsyncWork()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenNthCalledWith(2, 'exit-rejected-save', { rightOpen: false })
    retrySave.resolve(true)
    await drainAsyncWork()
    expect(panels.persistenceStatus.value).toBe('idle')
  })

  it('does not auto-retry a previously failed patch and retires its failed attempt id', async () => {
    let saveCalls = 0
    const save = vi.fn((_scope: string, _patch: WorkspaceLayoutPatch) => {
      saveCalls += 1
      return Promise.resolve(saveCalls === 1 ? false : true)
    })
    const { panels } = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'exit-no-auto-retry',
      rememberExplicitChoice: true,
      persistence: makePersistence(save),
    })
    await drainAsyncWork()

    panels.setLeftOpen(false)
    await drainAsyncWork()
    expect(save).toHaveBeenCalledTimes(1)
    const firstResult = await observe(panels.prepareExit('retired-failure'))
    expect(firstResult).toEqual({ ok: false, code: 'WORKSPACE_SAVE_FAILED' })
    expect(await observe(panels.prepareExit('retired-failure'))).toEqual({
      ok: false,
      code: 'STALE_EXIT_ATTEMPT',
    })
    expect(save).toHaveBeenCalledTimes(1)

    panels.retryPersistence()
    await drainAsyncWork()
    expect(save).toHaveBeenCalledTimes(2)
    expect(await observe(panels.prepareExit('fresh-after-retry'))).toEqual({ ok: true })
    expect(firstResult).toEqual({ ok: false, code: 'WORKSPACE_SAVE_FAILED' })
  })

  it('keeps a new attempt after aborting an in-flight older attempt', async () => {
    const firstSave = deferred<boolean>(false)
    const secondSave = deferred<boolean>(false)
    let saveCalls = 0
    const save = vi.fn((_scope: string, _patch: WorkspaceLayoutPatch) => {
      saveCalls += 1
      return saveCalls === 1 ? firstSave.promise : secondSave.promise
    })
    const { panels } = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'exit-abort-isolation',
      rememberExplicitChoice: true,
      persistence: makePersistence(save),
    })
    await drainAsyncWork()

    panels.setLeftOpen(false)
    await drainAsyncWork()
    const attemptA = observe(panels.prepareExit('attempt-A'))
    const abortResult = await observe(Promise.resolve(panels.abortExit('attempt-A')))
    expect(abortResult).toEqual({ ok: true })

    panels.setRightOpen(false)
    const attemptB = observe(panels.prepareExit('attempt-B'))
    expect(observe(panels.prepareExit('attempt-B'))).toBe(attemptB)
    expect(await observe(panels.prepareExit('attempt-A'))).toEqual({
      ok: false,
      code: 'STALE_EXIT_ATTEMPT',
    })
    expect(await observe(panels.prepareExit('attempt-C'))).toEqual({
      ok: false,
      code: 'EXIT_ATTEMPT_BUSY',
    })
    const isAttemptBReady = settlementFlag(attemptB)
    await drainAsyncWork()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenNthCalledWith(1, 'exit-abort-isolation', { leftOpen: false })

    firstSave.resolve(true)
    await drainAsyncWork()
    expect(await attemptA).toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenNthCalledWith(2, 'exit-abort-isolation', { rightOpen: false })
    expect(isAttemptBReady()).toBe(false)
    expect(await observe(panels.prepareExit('attempt-C'))).toEqual({
      ok: false,
      code: 'EXIT_ATTEMPT_BUSY',
    })

    secondSave.resolve(true)
    expect(await attemptB).toEqual({ ok: true })
    expect(await observe(panels.prepareExit('attempt-A'))).toEqual({
      ok: false,
      code: 'STALE_EXIT_ATTEMPT',
    })
  })

  it('allows only a ready owner to share commit and keeps the committed instance frozen until ordinary unmount', async () => {
    const save = vi.fn(async (_scope: string, _patch: WorkspaceLayoutPatch) => true)
    const { wrapper, panels } = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'exit-ready-only-commit',
      rememberExplicitChoice: true,
      persistence: makePersistence(save),
    })
    await drainAsyncWork()

    expect(await observe(panels.commitExit('not-prepared'))).toEqual({
      ok: false,
      code: 'EXIT_NOT_PREPARED',
    })
    panels.setLeftOpen(false)
    await drainAsyncWork()
    expect(save).toHaveBeenCalledTimes(1)
    expect(await observe(panels.prepareExit('ready-owner'))).toEqual({ ok: true })
    expect(await observe(panels.commitExit('different-owner'))).toEqual({
      ok: false,
      code: 'STALE_EXIT_ATTEMPT',
    })

    const commit = observe(panels.commitExit('ready-owner'))
    const sharedCommit = observe(panels.commitExit('ready-owner'))
    expect(sharedCommit).toBe(commit)
    expect(await commit).toEqual({ ok: true })
    expect(panels.abortExit('ready-owner')).toEqual({
      ok: false,
      code: 'EXIT_COMMIT_IN_PROGRESS',
    })
    expect(wrapper.exists()).toBe(true)

    const committedState = readPanelState(panels)
    const blockedInputs = [
      () => panels.setLeftOpen(true),
      () => panels.setRightOpen(false),
      () => panels.toggleLeft(),
      () => panels.toggleRight(),
      () => panels.closePanels(),
      () => panels.beginResize('right'),
      () => panels.updateWidth('right', 24),
      () => panels.commitWidth('right'),
      () => panels.cancelResize('right'),
      () => panels.requestPanelOpen('left'),
      () => panels.releasePanelRequest('left'),
      () => panels.retryPersistence(),
    ]
    for (const input of blockedInputs) {
      input()
      expect(readPanelState(panels)).toEqual(committedState)
    }
    expect(save).toHaveBeenCalledTimes(1)

    unmountPanel(wrapper)
  })

  it('preserves an active resize draft through prepare and abort and commits only the clamped explicit width', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    const save = vi.fn(async (_scope: string, _patch: WorkspaceLayoutPatch) => true)
    const { panels } = mountPanels({
      leftOpen: false,
      rightOpen: false,
      surfaceKey: 'exit-width-draft',
      rememberExplicitChoice: true,
      persistence: makePersistence(save, () => load.promise),
    })

    panels.beginResize('left')
    panels.updateWidth('left', 22.25)
    expect(panels.leftWidthRem.value).toBe(22.25)
    expect(save).not.toHaveBeenCalled()

    expect(await observe(panels.prepareExit('draft-attempt'))).toEqual({ ok: true })
    expect(panels.leftWidthRem.value).toBe(22.25)
    expect(save).not.toHaveBeenCalled()

    load.resolve({ leftWidthRem: 14 })
    await drainAsyncWork()
    expect(panels.leftWidthRem.value).toBe(22.25)
    expect(save).not.toHaveBeenCalled()
    expect(panels.abortExit('draft-attempt')).toEqual({ ok: true })
    expect(panels.leftWidthRem.value).toBe(22.25)

    panels.updateWidth('left', 1000)
    expect(panels.leftWidthRem.value).toBe(22.5)
    panels.commitWidth('left')
    await drainAsyncWork()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('exit-width-draft', { leftWidthRem: 22.5 })
  })

  it('keeps save completion scoped to each independent panel instance', async () => {
    const saveA = deferred<boolean>(false)
    const saveB = deferred<boolean>(false)
    const persistA = vi.fn((_scope: string, _patch: WorkspaceLayoutPatch) => saveA.promise)
    const persistB = vi.fn((_scope: string, _patch: WorkspaceLayoutPatch) => saveB.promise)
    const a = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'exit-scope-A',
      rememberExplicitChoice: true,
      persistence: makePersistence(persistA),
    })
    const b = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'exit-scope-B',
      rememberExplicitChoice: true,
      persistence: makePersistence(persistB),
    })
    await drainAsyncWork()

    a.panels.setLeftOpen(false)
    const preparationA = observe(a.panels.prepareExit('scope-A'))
    await drainAsyncWork()
    b.panels.setRightOpen(false)
    const preparationB = observe(b.panels.prepareExit('scope-B'))
    expect(persistA).toHaveBeenCalledTimes(1)
    expect(persistA).toHaveBeenCalledWith('exit-scope-A', { leftOpen: false })
    expect(persistB).toHaveBeenCalledTimes(1)
    expect(persistB).toHaveBeenCalledWith('exit-scope-B', { rightOpen: false })
    const isPreparationAReady = settlementFlag(preparationA)
    const isPreparationBReady = settlementFlag(preparationB)

    saveB.resolve(true)
    await drainAsyncWork()
    expect(isPreparationBReady()).toBe(true)
    expect(isPreparationAReady()).toBe(false)

    saveA.resolve(true)
    expect(await preparationB).toEqual({ ok: true })
    expect(await preparationA).toEqual({ ok: true })
  })

  it('waits for an accepted save before returning owner-disposed after real unmount', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    const saveResult = deferred<boolean>(false)
    const save = vi.fn((_scope: string, _patch: WorkspaceLayoutPatch) => saveResult.promise)
    const { wrapper, panels } = mountPanels({
      leftOpen: false,
      rightOpen: true,
      surfaceKey: 'exit-unmounted-owner',
      rememberExplicitChoice: true,
      persistence: makePersistence(save, () => load.promise),
    })

    panels.setRightOpen(false)
    await drainAsyncWork()
    expect(save).toHaveBeenCalledTimes(1)
    const preparation = observe(panels.prepareExit('unmounted-owner'))
    const isPrepared = settlementFlag(preparation)
    await drainAsyncWork()
    expect(isPrepared()).toBe(false)

    panels.beginResize('left')
    panels.updateWidth('left', 21)
    unmountPanel(wrapper)
    const stateAtUnmount = readPanelState(panels)
    expect(stateAtUnmount.leftWidthRem).toBe(17.5)
    expect(isPrepared()).toBe(false)
    await drainAsyncWork()
    expect(isPrepared()).toBe(false)

    load.resolve({ rightOpen: true, leftWidthRem: 14 })
    saveResult.resolve(true)
    expect(await preparation).toEqual({ ok: false, code: 'EXIT_OWNER_DISPOSED' })
    await drainAsyncWork()
    expect(readPanelState(panels)).toEqual(stateAtUnmount)
    expect(save).toHaveBeenCalledTimes(1)
  })
})
