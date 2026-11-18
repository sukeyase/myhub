import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useReadingProgressSaver } from '../../composables/useReadingProgressSaver'
import type { NovelReadingState, ProgressSaveRequest } from '../../types/textReading'

type ElectronApi = NonNullable<Window['electronAPI']>
type UpdateInput = Parameters<ElectronApi['updateNovelReadingState']>[0]
type UpdateResponse = Awaited<ReturnType<ElectronApi['updateNovelReadingState']>>
type GetInput = Parameters<ElectronApi['getNovelReadingState']>[0]
type GetResponse = Awaited<ReturnType<ElectronApi['getNovelReadingState']>>
type Saver = ReturnType<typeof useReadingProgressSaver>

type Settlement<T> =
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; reason: unknown }

interface Observed<T> {
  settlement: Promise<Settlement<T>>
  isSettled(): boolean
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
  release(): void
  isSettled(): boolean
}

type UpdateResponder = (input: UpdateInput) => Promise<UpdateResponse>
type GetResponder = (input: GetInput) => Promise<GetResponse>

const RESOURCE_A = 'reading-save-a'
const RESOURCE_B = 'reading-save-b'
const SESSION_A = 'reading-session-a'
const SESSION_B = 'reading-session-b'
const MICRO_TURN_LIMIT = 8

const activeOperations = new Set<Promise<unknown>>()
const operationSettledChecks: Array<() => boolean> = []
const deferredReleases: Array<() => void> = []
const deferredSettledChecks: Array<() => boolean> = []
const pendingRequestChecks: Array<() => number> = []
const activeSavers = new Map<Saver, Set<string>>()
let originalElectronApiDescriptor: PropertyDescriptor | undefined

function makeState(overrides: Partial<NovelReadingState> = {}): NovelReadingState {
  const fingerprint = overrides.textFileFingerprint
  return {
    readProgress: overrides.readProgress ?? 12,
    currentPage: overrides.currentPage ?? 4,
    currentChapter: overrides.currentChapter ?? 2,
    readTime: overrides.readTime ?? 95,
    totalWords: overrides.totalWords ?? 420,
    totalChars: overrides.totalChars ?? 2190,
    encoding: overrides.encoding ?? 'utf-8',
    textFileFingerprint: fingerprint === undefined
      ? { size: 4096, mtimeMs: 1760054321000 }
      : fingerprint === null
        ? null
        : { ...fingerprint },
  }
}

function stateRecord(state: NovelReadingState): Record<string, unknown> {
  return {
    readProgress: state.readProgress,
    currentPage: state.currentPage,
    currentChapter: state.currentChapter,
    readTime: state.readTime,
    totalWords: state.totalWords,
    totalChars: state.totalChars,
    encoding: state.encoding,
    textFileFingerprint: state.textFileFingerprint === null ? null : { ...state.textFileFingerprint },
  }
}

function makeRequest(
  resourceId: string,
  sessionId: string,
  patch: ProgressSaveRequest['patch'],
): ProgressSaveRequest {
  return {
    resourceId,
    sessionId,
    mode: 'normal-progress',
    patch: { ...patch },
  }
}

function numericPatchRecord(patch: ProgressSaveRequest['patch']): Record<string, number> {
  const record: Record<string, number> = {}
  if (patch.readProgress !== undefined) record.readProgress = patch.readProgress
  if (patch.currentPage !== undefined) record.currentPage = patch.currentPage
  if (patch.currentChapter !== undefined) record.currentChapter = patch.currentChapter
  if (patch.readTime !== undefined) record.readTime = patch.readTime
  if (patch.totalWords !== undefined) record.totalWords = patch.totalWords
  if (patch.totalChars !== undefined) record.totalChars = patch.totalChars
  return record
}

function expectedUpdate(
  request: ProgressSaveRequest,
  expectedOldState: NovelReadingState,
  sourceOpId: string,
): UpdateInput {
  return {
    resourceId: request.resourceId,
    sessionId: request.sessionId,
    mode: request.mode,
    patch: numericPatchRecord(request.patch),
    expectedOldState: stateRecord(expectedOldState),
    sourceOpId,
  }
}

function updateSuccess(state: NovelReadingState): UpdateResponse {
  return { ok: true, state: stateRecord(state) }
}

function getSuccess(state: NovelReadingState): GetResponse {
  return { ok: true, state: stateRecord(state) }
}

function observe<T>(operation: Promise<T>): Observed<T> {
  let settled = false
  activeOperations.add(operation)
  const settlement = operation.then(
    (value): Settlement<T> => {
      settled = true
      return { status: 'fulfilled', value }
    },
    (reason: unknown): Settlement<T> => {
      settled = true
      return { status: 'rejected', reason }
    },
  )
  operationSettledChecks.push(() => settled)
  return { settlement, isSettled: () => settled }
}

function deferred<T>(cleanupValue: T): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason: unknown) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  const release = () => resolve(cleanupValue)

  deferredReleases.push(release)
  deferredSettledChecks.push(() => settled)
  return { promise, resolve, reject, release, isSettled: () => settled }
}

function installExternalApi() {
  const updateResponders: UpdateResponder[] = []
  const getResponders: GetResponder[] = []
  const updateRequests: UpdateInput[] = []
  const getRequests: GetInput[] = []
  let pendingRequests = 0

  function account<T>(promise: Promise<T>): Promise<T> {
    pendingRequests += 1
    return promise.then(
      (value) => {
        pendingRequests -= 1
        return value
      },
      (reason: unknown) => {
        pendingRequests -= 1
        throw reason
      },
    )
  }

  const updateNovelReadingState = vi.fn((input: UpdateInput): Promise<UpdateResponse> => {
    const snapshot = structuredClone(input)
    updateRequests.push(snapshot)
    const responder = updateResponders.shift()
    const response = responder
      ? responder(snapshot)
      : Promise.resolve({ ok: false, code: 'UNEXPECTED_UPDATE_REQUEST' })
    return account(response)
  })

  const getNovelReadingState = vi.fn((input: GetInput): Promise<GetResponse> => {
    const snapshot = structuredClone(input)
    getRequests.push(snapshot)
    const responder = getResponders.shift()
    const response = responder
      ? responder(snapshot)
      : Promise.resolve({ ok: false, code: 'UNEXPECTED_GET_REQUEST' })
    return account(response)
  })

  const api = {
    updateNovelReadingState,
    getNovelReadingState,
  } satisfies Pick<ElectronApi, 'updateNovelReadingState' | 'getNovelReadingState'>

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
  pendingRequestChecks.push(() => pendingRequests)

  return {
    updateRequests,
    getRequests,
    respondToNextUpdate(responder: UpdateResponder) {
      updateResponders.push(responder)
    },
    respondToNextGet(responder: GetResponder) {
      getResponders.push(responder)
    },
    getPendingRequestCount() {
      return pendingRequests
    },
  }
}

function createSaver(...resourceIds: string[]): Saver {
  const saver = useReadingProgressSaver()
  activeSavers.set(saver, new Set(resourceIds))
  return saver
}

async function waitForUpdateRequests(api: ReturnType<typeof installExternalApi>, expectedCount: number): Promise<void> {
  for (let turn = 0; turn < MICRO_TURN_LIMIT && api.updateRequests.length < expectedCount; turn += 1) {
    await Promise.resolve()
  }
}

async function drainMicrotasks(): Promise<void> {
  for (let turn = 0; turn < MICRO_TURN_LIMIT; turn += 1) await Promise.resolve()
}

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (originalElectronApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely install the owned electronAPI fixture over a non-configurable property')
  }
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(async () => {
  try {
    for (const release of deferredReleases) release()
    await Promise.allSettled(Array.from(activeOperations))
    await drainMicrotasks()

    const cleanupFlushes: Array<Promise<Settlement<{ ok: boolean; code?: string }>>> = []
    for (const [saver, resourceIds] of activeSavers) {
      for (const resourceId of resourceIds) {
        cleanupFlushes.push(observe(saver.flushResource(resourceId)).settlement)
      }
    }
    await Promise.all(cleanupFlushes)
    await Promise.allSettled(Array.from(activeOperations))
    await drainMicrotasks()

    for (const [saver, resourceIds] of activeSavers) {
      for (const resourceId of resourceIds) saver.discardFailed(resourceId)
    }
    await drainMicrotasks()

    const unsettledOperations = operationSettledChecks.filter((isSettled) => !isSettled()).length
    const unreleasedDeferreds = deferredSettledChecks.filter((isSettled) => !isSettled()).length
    const pendingRequests = pendingRequestChecks.reduce((total, getCount) => total + getCount(), 0)
    const pendingTimers = vi.getTimerCount()
    if (unsettledOperations !== 0 || unreleasedDeferreds !== 0 || pendingRequests !== 0 || pendingTimers !== 0) {
      throw new Error(
        `Owned save fixture did not drain: operations=${unsettledOperations}, deferred=${unreleasedDeferreds}, requests=${pendingRequests}, timers=${pendingTimers}`,
      )
    }
  } finally {
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
    vi.restoreAllMocks()
    vi.useRealTimers()
    activeOperations.clear()
    operationSettledChecks.length = 0
    deferredReleases.length = 0
    deferredSettledChecks.length = 0
    pendingRequestChecks.length = 0
    activeSavers.clear()
    originalElectronApiDescriptor = undefined
  }
})

describe('reading save rejection lifecycle through the public saver and real text reading service', () => {
  it('keeps the initial update rejection as a structured failed pending save', async () => {
    const api = installExternalApi()
    const saver = createSaver(RESOURCE_A)
    const oldState = makeState()
    const request = makeRequest(RESOURCE_A, SESSION_A, { readProgress: 24, currentPage: 8 })
    const rejection = new Error('synthetic initial update rejection')
    saver.setKnownState(RESOURCE_A, oldState)
    api.respondToNextUpdate(() => Promise.reject(rejection))

    const save = observe(saver.saveNow(request))
    await waitForUpdateRequests(api, 1)

    expect(api.updateRequests).toEqual([expectedUpdate(request, oldState, 'progress-reading-session-a-reading-save-a-1')])
    expect(saver.getKnownState(RESOURCE_A)).toEqual(oldState)

    const saveOutcome = await save.settlement
    const repeat = observe(saver.flushResource(RESOURCE_A))
    const repeatOutcome = await repeat.settlement

    expect(saveOutcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } })
    expect(repeatOutcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } })
    expect(api.updateRequests).toHaveLength(1)
    expect(saver.getKnownState(RESOURCE_A)).toEqual(oldState)
  })

  it('makes saveNow and overlapping resource flushes wait for one deferred rejection', async () => {
    const api = installExternalApi()
    const saver = createSaver(RESOURCE_A)
    const oldState = makeState()
    const request = makeRequest(RESOURCE_A, SESSION_A, { readProgress: 31, currentPage: 10 })
    const gate = deferred<UpdateResponse>({ ok: false, code: 'CLEANUP_RELEASE' })
    saver.setKnownState(RESOURCE_A, oldState)
    api.respondToNextUpdate(() => gate.promise)

    const save = observe(saver.saveNow(request))
    await waitForUpdateRequests(api, 1)
    const firstFlush = observe(saver.flushResource(RESOURCE_A))
    const secondFlush = observe(saver.flushResource(RESOURCE_A))
    await drainMicrotasks()

    expect(api.updateRequests).toEqual([expectedUpdate(request, oldState, 'progress-reading-session-a-reading-save-a-1')])
    expect([save.isSettled(), firstFlush.isSettled(), secondFlush.isSettled()]).toEqual([false, false, false])
    expect(api.getPendingRequestCount()).toBe(1)

    gate.reject(new Error('synthetic deferred update rejection'))
    const outcomes = await Promise.all([save.settlement, firstFlush.settlement, secondFlush.settlement])
    const repeat = observe(saver.flushResource(RESOURCE_A))
    const repeatOutcome = await repeat.settlement

    expect(outcomes).toEqual([
      { status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } },
      { status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } },
      { status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } },
    ])
    expect(repeatOutcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } })
    expect(api.updateRequests).toHaveLength(1)
    expect(saver.getKnownState(RESOURCE_A)).toEqual(oldState)
  })

  it('keeps a normal-progress conflict failed when refreshing known state rejects', async () => {
    const api = installExternalApi()
    const saver = createSaver(RESOURCE_A)
    const oldState = makeState()
    const request = makeRequest(RESOURCE_A, SESSION_A, { readProgress: 42, currentPage: 13 })
    saver.setKnownState(RESOURCE_A, oldState)
    api.respondToNextUpdate(async () => ({ ok: false, code: 'READING_STATE_CONFLICT' }))
    api.respondToNextGet(() => Promise.reject(new Error('synthetic refresh rejection')))

    saver.scheduleSave(request)
    const flush = observe(saver.flushResource(RESOURCE_A))
    const outcome = await flush.settlement

    expect(api.updateRequests).toEqual([expectedUpdate(request, oldState, 'progress-reading-session-a-reading-save-a-1')])
    expect(api.getRequests).toEqual([{ resourceId: RESOURCE_A }])
    expect(saver.getKnownState(RESOURCE_A)).toEqual(oldState)

    const repeat = observe(saver.flushResource(RESOURCE_A))
    const repeatOutcome = await repeat.settlement
    expect(outcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } })
    expect(repeatOutcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } })
    expect(api.updateRequests).toHaveLength(1)
    expect(api.getRequests).toHaveLength(1)
  })

  it('keeps the fresh state after a conflict refresh succeeds but the retry rejects', async () => {
    const api = installExternalApi()
    const saver = createSaver(RESOURCE_A)
    const oldState = makeState()
    const freshState = makeState({ readProgress: 28, currentPage: 9, readTime: 101 })
    const request = makeRequest(RESOURCE_A, SESSION_A, { readProgress: 47, currentPage: 16 })
    saver.setKnownState(RESOURCE_A, oldState)
    api.respondToNextUpdate(async () => ({ ok: false, code: 'READING_STATE_CONFLICT' }))
    api.respondToNextUpdate(() => Promise.reject(new Error('synthetic retry rejection')))
    api.respondToNextGet(async () => getSuccess(freshState))

    saver.scheduleSave(request)
    const flush = observe(saver.flushResource(RESOURCE_A))
    const outcome = await flush.settlement

    expect(api.updateRequests).toEqual([
      expectedUpdate(request, oldState, 'progress-reading-session-a-reading-save-a-1'),
      expectedUpdate(request, freshState, 'progress-reading-session-a-reading-save-a-1-retry'),
    ])
    expect(api.getRequests).toEqual([{ resourceId: RESOURCE_A }])
    expect(saver.getKnownState(RESOURCE_A)).toEqual(freshState)

    const repeat = observe(saver.flushResource(RESOURCE_A))
    const repeatOutcome = await repeat.settlement
    expect(outcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } })
    expect(repeatOutcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } })
    expect(api.updateRequests).toHaveLength(2)
    expect(api.getRequests).toHaveLength(1)
    expect(saver.getKnownState(RESOURCE_A)).toEqual(freshState)
  })

  it('preserves the structured-false result and failed pending state without retrying', async () => {
    const api = installExternalApi()
    const saver = createSaver(RESOURCE_A)
    const oldState = makeState()
    const request = makeRequest(RESOURCE_A, SESSION_A, { readProgress: 53, currentPage: 17 })
    saver.setKnownState(RESOURCE_A, oldState)
    api.respondToNextUpdate(async () => ({ ok: false, code: 'EXTERNAL_SAVE_DENIED' }))

    const save = observe(saver.saveNow(request))
    const outcome = await save.settlement

    expect(api.updateRequests).toEqual([expectedUpdate(request, oldState, 'progress-reading-session-a-reading-save-a-1')])
    expect(saver.getKnownState(RESOURCE_A)).toEqual(oldState)

    const repeat = observe(saver.flushResource(RESOURCE_A))
    const repeatOutcome = await repeat.settlement
    expect(outcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'EXTERNAL_SAVE_DENIED' } })
    expect(repeatOutcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'EXTERNAL_SAVE_DENIED' } })
    expect(api.updateRequests).toHaveLength(1)
    expect(saver.getKnownState(RESOURCE_A)).toEqual(oldState)
  })

  it('makes saveNow and overlapping resource and all-resource flushes wait for deferred success', async () => {
    const api = installExternalApi()
    const saver = createSaver(RESOURCE_A)
    const oldState = makeState()
    const savedState = makeState({ readProgress: 61, currentPage: 20, readTime: 117 })
    const request = makeRequest(RESOURCE_A, SESSION_A, { readProgress: 61, currentPage: 20 })
    const gate = deferred<UpdateResponse>({ ok: false, code: 'CLEANUP_RELEASE' })
    saver.setKnownState(RESOURCE_A, oldState)
    api.respondToNextUpdate(() => gate.promise)

    const save = observe(saver.saveNow(request))
    await waitForUpdateRequests(api, 1)
    const resourceFlush = observe(saver.flushResource(RESOURCE_A))
    const allFlush = observe(saver.flushAll())
    await drainMicrotasks()

    expect(api.updateRequests).toEqual([expectedUpdate(request, oldState, 'progress-reading-session-a-reading-save-a-1')])
    expect([save.isSettled(), resourceFlush.isSettled(), allFlush.isSettled()]).toEqual([false, false, false])
    expect(api.getPendingRequestCount()).toBe(1)

    gate.resolve(updateSuccess(savedState))
    const outcomes = await Promise.all([save.settlement, resourceFlush.settlement, allFlush.settlement])
    const emptyFlush = observe(saver.flushResource(RESOURCE_A))
    const emptyOutcome = await emptyFlush.settlement

    expect(outcomes).toEqual([
      { status: 'fulfilled', value: { ok: true } },
      { status: 'fulfilled', value: { ok: true } },
      { status: 'fulfilled', value: { ok: true } },
    ])
    expect(emptyOutcome).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(api.updateRequests).toHaveLength(1)
    expect(saver.getKnownState(RESOURCE_A)).toEqual(savedState)
  })

  it('lets an appended save supersede a rejected in-flight save and reports the final success to both callers', async () => {
    const api = installExternalApi()
    const saver = createSaver(RESOURCE_A)
    const oldState = makeState()
    const savedState = makeState({ readProgress: 72, currentPage: 23, readTime: 128 })
    const firstRequest = makeRequest(RESOURCE_A, SESSION_A, { readProgress: 66, currentPage: 21 })
    const secondRequest = makeRequest(RESOURCE_A, SESSION_A, { readProgress: 72, currentPage: 23 })
    const gate = deferred<UpdateResponse>({ ok: false, code: 'CLEANUP_RELEASE' })
    saver.setKnownState(RESOURCE_A, oldState)
    api.respondToNextUpdate(() => gate.promise)
    api.respondToNextUpdate(async () => updateSuccess(savedState))

    const firstSave = observe(saver.saveNow(firstRequest))
    await waitForUpdateRequests(api, 1)
    const secondSave = observe(saver.saveNow(secondRequest))
    await drainMicrotasks()

    expect(api.updateRequests).toEqual([expectedUpdate(firstRequest, oldState, 'progress-reading-session-a-reading-save-a-1')])
    expect([firstSave.isSettled(), secondSave.isSettled()]).toEqual([false, false])
    expect(api.getPendingRequestCount()).toBe(1)

    gate.reject(new Error('synthetic first queued update rejection'))
    const outcomes = await Promise.all([firstSave.settlement, secondSave.settlement])
    const emptyFlush = observe(saver.flushResource(RESOURCE_A))
    const emptyOutcome = await emptyFlush.settlement

    expect(api.updateRequests).toEqual([
      expectedUpdate(firstRequest, oldState, 'progress-reading-session-a-reading-save-a-1'),
      expectedUpdate(secondRequest, oldState, 'progress-reading-session-a-reading-save-a-2'),
    ])
    expect(outcomes).toEqual([
      { status: 'fulfilled', value: { ok: true } },
      { status: 'fulfilled', value: { ok: true } },
    ])
    expect(emptyOutcome).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(api.getPendingRequestCount()).toBe(0)
    expect(saver.getKnownState(RESOURCE_A)).toEqual(savedState)
  })

  it('waits for every resource to settle after one resource rejects during flushAll', async () => {
    const api = installExternalApi()
    const saver = createSaver(RESOURCE_A, RESOURCE_B)
    const oldStateA = makeState()
    const oldStateB = makeState({ readProgress: 7, currentPage: 2, readTime: 36 })
    const savedStateB = makeState({ readProgress: 39, currentPage: 12, readTime: 74 })
    const requestA = makeRequest(RESOURCE_A, SESSION_A, { readProgress: 25, currentPage: 8 })
    const requestB = makeRequest(RESOURCE_B, SESSION_B, { readProgress: 39, currentPage: 12 })
    const gateA = deferred<UpdateResponse>({ ok: false, code: 'CLEANUP_RELEASE' })
    const gateB = deferred<UpdateResponse>({ ok: false, code: 'CLEANUP_RELEASE' })
    saver.setKnownState(RESOURCE_A, oldStateA)
    saver.setKnownState(RESOURCE_B, oldStateB)
    api.respondToNextUpdate(() => gateA.promise)
    api.respondToNextUpdate(() => gateB.promise)

    saver.scheduleSave(requestA)
    saver.scheduleSave(requestB)
    const flushAll = observe(saver.flushAll())
    await waitForUpdateRequests(api, 2)

    expect(api.updateRequests).toEqual([
      expectedUpdate(requestA, oldStateA, 'progress-reading-session-a-reading-save-a-1'),
      expectedUpdate(requestB, oldStateB, 'progress-reading-session-b-reading-save-b-2'),
    ])
    expect(flushAll.isSettled()).toBe(false)
    expect(api.getPendingRequestCount()).toBe(2)

    gateA.reject(new Error('synthetic first resource update rejection'))
    await drainMicrotasks()
    expect(flushAll.isSettled()).toBe(false)
    expect(api.getPendingRequestCount()).toBe(1)

    gateB.resolve(updateSuccess(savedStateB))
    const outcome = await flushAll.settlement
    const repeat = observe(saver.flushAll())
    const repeatOutcome = await repeat.settlement

    expect(outcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } })
    expect(repeatOutcome).toEqual({ status: 'fulfilled', value: { ok: false, code: 'SAVE_FAILED' } })
    expect(api.updateRequests).toHaveLength(2)
    expect(api.getPendingRequestCount()).toBe(0)
    expect(saver.getKnownState(RESOURCE_A)).toEqual(oldStateA)
    expect(saver.getKnownState(RESOURCE_B)).toEqual(savedStateB)
  })
})
