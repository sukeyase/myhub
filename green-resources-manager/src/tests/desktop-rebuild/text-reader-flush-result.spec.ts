import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTextReading } from '../../composables/useTextReading'
import type { NovelReadingState } from '../../types/textReading'

type ElectronApi = NonNullable<Window['electronAPI']>
type TextReadingApi = Pick<
  ElectronApi,
  | 'createTextSession'
  | 'closeTextSession'
  | 'closeTextCursor'
  | 'cancelTextOperation'
  | 'readTextChunk'
  | 'buildTextIndex'
  | 'searchText'
  | 'updateNovelReadingState'
  | 'getNovelReadingState'
>

type CreateInput = Parameters<ElectronApi['createTextSession']>[0]
type CreateResponse = Awaited<ReturnType<ElectronApi['createTextSession']>>
type CloseSessionInput = Parameters<ElectronApi['closeTextSession']>[0]
type CloseSessionResponse = Awaited<ReturnType<ElectronApi['closeTextSession']>>
type CloseCursorInput = Parameters<ElectronApi['closeTextCursor']>[0]
type CloseCursorResponse = Awaited<ReturnType<ElectronApi['closeTextCursor']>>
type CancelInput = Parameters<ElectronApi['cancelTextOperation']>[0]
type CancelResponse = Awaited<ReturnType<ElectronApi['cancelTextOperation']>>
type ReadInput = Parameters<ElectronApi['readTextChunk']>[0]
type ReadResponse = Awaited<ReturnType<ElectronApi['readTextChunk']>>
type BuildInput = Parameters<ElectronApi['buildTextIndex']>[0]
type BuildResponse = Awaited<ReturnType<ElectronApi['buildTextIndex']>>
type SearchInput = Parameters<ElectronApi['searchText']>[0]
type SearchResponse = Awaited<ReturnType<ElectronApi['searchText']>>
type UpdateInput = Parameters<ElectronApi['updateNovelReadingState']>[0]
type UpdateResponse = Awaited<ReturnType<ElectronApi['updateNovelReadingState']>>
type GetInput = Parameters<ElectronApi['getNovelReadingState']>[0]
type GetResponse = Awaited<ReturnType<ElectronApi['getNovelReadingState']>>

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

type CreateResponder = (input: CreateInput) => Promise<CreateResponse>
type CancelResponder = (input: CancelInput) => Promise<CancelResponse>
type ReadResponder = (input: ReadInput) => Promise<ReadResponse>
type BuildResponder = (input: BuildInput) => Promise<BuildResponse>
type UpdateResponder = (input: UpdateInput) => Promise<UpdateResponse>
type GetResponder = (input: GetInput) => Promise<GetResponse>

interface ApiCalls {
  createTextSession: CreateInput[]
  closeTextSession: CloseSessionInput[]
  closeTextCursor: CloseCursorInput[]
  cancelTextOperation: CancelInput[]
  readTextChunk: ReadInput[]
  buildTextIndex: BuildInput[]
  searchText: SearchInput[]
  updateNovelReadingState: UpdateInput[]
  getNovelReadingState: GetInput[]
}

interface ExternalApiHarness {
  calls: ApiCalls
  respondToNextCreate(responder: CreateResponder): void
  respondToNextCancel(responder: CancelResponder): void
  respondToNextRead(responder: ReadResponder): void
  respondToNextBuild(responder: BuildResponder): void
  respondToNextUpdate(responder: UpdateResponder): void
  respondToNextGet(responder: GetResponder): void
  allowCleanup(): void
  getPendingRequestCount(): number
}

interface Harness {
  api: ExternalApiHarness
  reading: ReturnType<typeof useTextReading>
}

const RESOURCE_ID = 'reading-flush'
const RESOURCE_TYPE = 'novel'
const SESSION_ID = 'reading-flush-session'
const CURSOR_ID = 'reading-flush-cursor'
const PAGE_A = 'A'.repeat(100)
const PAGE_B = 'B'.repeat(100)

const PERSISTED_STATE: NovelReadingState = {
  readProgress: 0,
  currentPage: 0,
  currentChapter: 0,
  readTime: 12,
  totalWords: 300,
  totalChars: 1000,
  encoding: 'utf-8',
  textFileFingerprint: { size: 4096, mtimeMs: 1760054321000 },
}

let originalElectronApiDescriptor: PropertyDescriptor | undefined
let harness: Harness | undefined
let operationSettlements: Array<Promise<void>> = []
let operationSettledChecks: Array<() => boolean> = []
let deferredReleases: Array<() => void> = []
let deferredSettledChecks: Array<() => boolean> = []

function observe<T>(operation: Promise<T>): Observed<T> {
  let settled = false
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
  operationSettlements.push(settlement.then(() => undefined))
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

function unexpectedCall(channel: string): Error {
  return new Error('Unexpected external electronAPI call: ' + channel)
}

function installExternalApi(): ExternalApiHarness {
  const calls: ApiCalls = {
    createTextSession: [],
    closeTextSession: [],
    closeTextCursor: [],
    cancelTextOperation: [],
    readTextChunk: [],
    buildTextIndex: [],
    searchText: [],
    updateNovelReadingState: [],
    getNovelReadingState: [],
  }
  const createResponders: CreateResponder[] = []
  const cancelResponders: CancelResponder[] = []
  const readResponders: ReadResponder[] = []
  const buildResponders: BuildResponder[] = []
  const updateResponders: UpdateResponder[] = []
  const getResponders: GetResponder[] = []
  let pendingRequests = 0
  let cleanupAllowed = false

  function track<T>(request: Promise<T>): Promise<T> {
    pendingRequests += 1
    return request.then(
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

  const api = {
    createTextSession: vi.fn((input: CreateInput): Promise<CreateResponse> => {
      calls.createTextSession.push(structuredClone(input))
      const responder = createResponders.shift()
      return track(responder
        ? responder(input)
        : Promise.reject(unexpectedCall('createTextSession')))
    }),
    closeTextSession: vi.fn((input: CloseSessionInput): Promise<CloseSessionResponse> => {
      calls.closeTextSession.push(structuredClone(input))
      return track(cleanupAllowed
        ? Promise.resolve({ ok: true })
        : Promise.reject(unexpectedCall('closeTextSession')))
    }),
    closeTextCursor: vi.fn((input: CloseCursorInput): Promise<CloseCursorResponse> => {
      calls.closeTextCursor.push(structuredClone(input))
      return track(cleanupAllowed
        ? Promise.resolve({ ok: true })
        : Promise.reject(unexpectedCall('closeTextCursor')))
    }),
    cancelTextOperation: vi.fn((input: CancelInput): Promise<CancelResponse> => {
      calls.cancelTextOperation.push(structuredClone(input))
      const responder = cancelResponders.shift()
      return track(responder
        ? responder(input)
        : cleanupAllowed
          ? Promise.resolve({ ok: true })
          : Promise.reject(unexpectedCall('cancelTextOperation')))
    }),
    readTextChunk: vi.fn((input: ReadInput): Promise<ReadResponse> => {
      calls.readTextChunk.push(structuredClone(input))
      const responder = readResponders.shift()
      return track(responder
        ? responder(input)
        : Promise.reject(unexpectedCall('readTextChunk')))
    }),
    buildTextIndex: vi.fn((input: BuildInput): Promise<BuildResponse> => {
      calls.buildTextIndex.push(structuredClone(input))
      const responder = buildResponders.shift()
      return track(responder
        ? responder(input)
        : Promise.reject(unexpectedCall('buildTextIndex')))
    }),
    searchText: vi.fn((input: SearchInput): Promise<SearchResponse> => {
      calls.searchText.push(structuredClone(input))
      return track(Promise.reject(unexpectedCall('searchText')))
    }),
    updateNovelReadingState: vi.fn((input: UpdateInput): Promise<UpdateResponse> => {
      calls.updateNovelReadingState.push(structuredClone(input))
      const responder = updateResponders.shift()
      return track(responder
        ? responder(input)
        : Promise.reject(unexpectedCall('updateNovelReadingState')))
    }),
    getNovelReadingState: vi.fn((input: GetInput): Promise<GetResponse> => {
      calls.getNovelReadingState.push(structuredClone(input))
      const responder = getResponders.shift()
      return track(responder
        ? responder(input)
        : Promise.reject(unexpectedCall('getNovelReadingState')))
    }),
  } satisfies TextReadingApi

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })

  return {
    calls,
    respondToNextCreate(responder) {
      createResponders.push(responder)
    },
    respondToNextCancel(responder) {
      cancelResponders.push(responder)
    },
    respondToNextRead(responder) {
      readResponders.push(responder)
    },
    respondToNextBuild(responder) {
      buildResponders.push(responder)
    },
    respondToNextUpdate(responder) {
      updateResponders.push(responder)
    },
    respondToNextGet(responder) {
      getResponders.push(responder)
    },
    allowCleanup() {
      cleanupAllowed = true
    },
    getPendingRequestCount() {
      return pendingRequests
    },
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
    textFileFingerprint: state.textFileFingerprint === null
      ? null
      : { ...state.textFileFingerprint },
  }
}

function getSuccess(state: NovelReadingState): GetResponse {
  return { ok: true, state: stateRecord(state) }
}

function updateSuccess(state: NovelReadingState): UpdateResponse {
  return { ok: true, state: stateRecord(state) }
}

function makeHarness(): Harness {
  const api = installExternalApi()
  api.respondToNextGet(async () => getSuccess(PERSISTED_STATE))
  api.respondToNextCreate(async () => ({
    ok: true,
    sessionId: SESSION_ID,
    detected: 'utf-8',
    encoding: 'utf-8',
    confidence: 'high',
    candidates: [{ encoding: 'utf-8', score: 100 }],
    fileInfo: { size: 4096 },
  }))
  api.respondToNextBuild(async (input) => ({
    ok: true,
    totalChars: 1000,
    lineCount: 10,
    anchorCount: 10,
    operationId: input.operationId,
  }))
  api.respondToNextRead(async (input) => ({
    ok: true,
    text: PAGE_A,
    truncated: true,
    cursorId: CURSOR_ID,
    startAnchorRef: { anchorId: 100, sessionId: SESSION_ID },
    endAnchorRef: { anchorId: 101, sessionId: SESSION_ID },
    operationId: input.operationId,
  }))

  const reading = useTextReading({
    resourceRef: { resourceType: RESOURCE_TYPE, resourceId: RESOURCE_ID },
    maxChars: 100,
  })
  return { api, reading }
}

function readingSnapshot(reading: Harness['reading']) {
  return {
    sessionId: reading.sessionId.value,
    cursorId: reading.cursorId.value,
    generation: reading.generation.value,
    pageText: reading.pageText.value,
    progress: reading.progress.value,
    pageIndex: reading.pageIndex.value,
  }
}

function cleanupCounts(api: ExternalApiHarness) {
  return {
    closeSession: api.calls.closeTextSession.length,
    closeCursor: api.calls.closeTextCursor.length,
    cancelOperation: api.calls.cancelTextOperation.length,
  }
}

function expectNoCloseOrCancelDuringBody(api: ExternalApiHarness): void {
  expect(cleanupCounts(api)).toEqual({
    closeSession: 0,
    closeCursor: 0,
    cancelOperation: 0,
  })
}

function expectNoSessionOrCursorCloseDuringBody(api: ExternalApiHarness): void {
  expect({
    closeSession: api.calls.closeTextSession.length,
    closeCursor: api.calls.closeTextCursor.length,
  }).toEqual({
    closeSession: 0,
    closeCursor: 0,
  })
}

function expectOperationId(operationId: string): void {
  expect(operationId).toMatch(/^rd-reading-flush-[0-9a-z]+-[0-9]+$/)
}

function expectOpenReadRequest(input: ReadInput): void {
  expect(Object.keys(input).sort()).toEqual([
    'charOffset',
    'maxChars',
    'operationId',
    'sessionId',
  ])
  expect(input).toMatchObject({
    sessionId: SESSION_ID,
    charOffset: 0,
    maxChars: 100,
  })
  expectOperationId(input.operationId)
}

function expectNextPageReadRequest(input: ReadInput): void {
  expect(Object.keys(input).sort()).toEqual([
    'cursorId',
    'maxChars',
    'operationId',
    'sessionId',
  ])
  expect(input).toMatchObject({
    sessionId: SESSION_ID,
    cursorId: CURSOR_ID,
    maxChars: 100,
  })
  expectOperationId(input.operationId)
}

async function openWithLivePage(current: Harness, expectedPendingRequestCount: 0 | 1): Promise<void> {
  const opening = observe(current.reading.open())
  const outcome = await opening.settlement
  expect(outcome).toEqual({ status: 'fulfilled', value: { ok: true } })
  await waitForUpdateCount(current.api, 1)
  await waitForPendingRequestCount(current.api, expectedPendingRequestCount)

  expect(current.api.calls.getNovelReadingState).toStrictEqual([{ resourceId: RESOURCE_ID }])
  expect(current.api.calls.createTextSession).toStrictEqual([{
    resourceRef: { resourceType: RESOURCE_TYPE, resourceId: RESOURCE_ID },
    encoding: 'utf-8',
  }])
  expect(current.api.calls.buildTextIndex).toHaveLength(1)
  expect(current.api.calls.buildTextIndex[0]).toMatchObject({ sessionId: SESSION_ID })
  expect(Object.keys(current.api.calls.buildTextIndex[0]).sort()).toEqual([
    'operationId',
    'sessionId',
  ])
  expectOperationId(current.api.calls.buildTextIndex[0].operationId)
  expect(current.api.calls.readTextChunk).toHaveLength(1)
  expectOpenReadRequest(current.api.calls.readTextChunk[0])
  expect(current.api.calls.updateNovelReadingState).toStrictEqual([
    expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
  ])
  expect(current.api.calls.searchText).toEqual([])
  expect(readingSnapshot(current.reading)).toEqual({
    sessionId: SESSION_ID,
    cursorId: CURSOR_ID,
    generation: 1,
    pageText: PAGE_A,
    progress: 10,
    pageIndex: 1,
  })
  expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PERSISTED_STATE)
  expectNoCloseOrCancelDuringBody(current.api)
  expect(current.api.getPendingRequestCount()).toBe(expectedPendingRequestCount)
}

function expectedUpdate(
  readProgress: number,
  currentPage: number,
  sourceOpId: string,
): UpdateInput {
  return {
    resourceId: RESOURCE_ID,
    sessionId: SESSION_ID,
    mode: 'normal-progress',
    patch: { readProgress, currentPage, totalChars: 1000 },
    expectedOldState: stateRecord(PERSISTED_STATE),
    sourceOpId,
    reset: undefined,
    recoveryToken: undefined,
    recoveryAction: undefined,
    encodingChangeToken: undefined,
  }
}

async function waitForUpdateCount(api: ExternalApiHarness, expectedCount: number): Promise<void> {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    if (api.calls.updateNovelReadingState.length === expectedCount) return
    await Promise.resolve()
  }
  if (api.calls.updateNovelReadingState.length !== expectedCount) {
    throw new Error('Timed out advancing the finite update microtask sequence')
  }
}

async function waitForPendingRequestCount(api: ExternalApiHarness, expectedCount: number): Promise<void> {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    if (api.getPendingRequestCount() === expectedCount) return
    await Promise.resolve()
  }
  if (api.getPendingRequestCount() !== expectedCount) {
    throw new Error('Timed out advancing the finite external request microtask sequence')
  }
}

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (originalElectronApiDescriptor?.configurable === false) {
    throw new Error('window.electronAPI cannot be safely replaced by this fixture')
  }
  operationSettlements = []
  operationSettledChecks = []
  deferredReleases = []
  deferredSettledChecks = []
  harness = undefined
  vi.useFakeTimers()
})

afterEach(async () => {
  try {
    for (const release of deferredReleases) release()
    await Promise.all(operationSettlements)

    if (harness) {
      harness.api.allowCleanup()
      const closing = observe(harness.reading.close())
      const closeOutcome = await closing.settlement
      expect(closeOutcome.status).toBe('fulfilled')
      for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
      expect(harness.reading.sessionId.value).toBeNull()
      expect(harness.reading.cursorId.value).toBeNull()
    }

    expect(operationSettledChecks.map((isSettled) => isSettled())).toEqual(
      operationSettledChecks.map(() => true),
    )
    expect(deferredSettledChecks.map((isSettled) => isSettled())).toEqual(
      deferredSettledChecks.map(() => true),
    )
    expect(harness?.api.getPendingRequestCount() ?? 0).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.restoreAllMocks()
    vi.useRealTimers()
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  }
})

describe('text reader flush result and live session preservation', () => {
  it('returns the structured external denial and retains the opened page across repeat flush', async () => {
    const current = makeHarness()
    harness = current
    current.api.respondToNextUpdate(async () => ({
      ok: false,
      code: 'EXTERNAL_SAVE_DENIED',
    }))
    await openWithLivePage(current, 0)
    const before = readingSnapshot(current.reading)

    const firstFlush = observe(current.reading.flushProgress())
    const firstOutcome = await firstFlush.settlement
    const repeatedFlush = observe(current.reading.flushProgress())
    const repeatedOutcome = await repeatedFlush.settlement

    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PERSISTED_STATE)
    expect(readingSnapshot(current.reading)).toEqual(before)
    expectNoCloseOrCancelDuringBody(current.api)
    expect(current.api.getPendingRequestCount()).toBe(0)
    expect(firstOutcome).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXTERNAL_SAVE_DENIED' },
    })
    expect(repeatedOutcome).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXTERNAL_SAVE_DENIED' },
    })
  })

  it('returns SAVE_FAILED on a deferred update rejection without ending the active reading session', async () => {
    const current = makeHarness()
    harness = current
    const updateGate = deferred<UpdateResponse>({
      ok: false,
      code: 'CLEANUP_RELEASE',
    })
    current.api.respondToNextUpdate(() => updateGate.promise)
    await openWithLivePage(current, 1)
    const before = readingSnapshot(current.reading)

    const firstFlush = observe(current.reading.flushProgress())
    await waitForUpdateCount(current.api, 1)
    expect(firstFlush.isSettled()).toBe(false)
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(current.api.getPendingRequestCount()).toBe(1)

    updateGate.reject(new Error('synthetic external update rejection'))
    const firstOutcome = await firstFlush.settlement
    const repeatedFlush = observe(current.reading.flushProgress())
    const repeatedOutcome = await repeatedFlush.settlement

    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PERSISTED_STATE)
    expect(readingSnapshot(current.reading)).toEqual(before)
    expectNoCloseOrCancelDuringBody(current.api)
    expect(current.api.getPendingRequestCount()).toBe(0)
    expect(firstOutcome).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'SAVE_FAILED' },
    })
    expect(repeatedOutcome).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'SAVE_FAILED' },
    })
  })

  it('makes overlapping flushes wait for one deferred success and returns true for an empty flush', async () => {
    const current = makeHarness()
    harness = current
    const savedState: NovelReadingState = {
      ...PERSISTED_STATE,
      readProgress: 10,
      currentPage: 1,
    }
    const updateGate = deferred<UpdateResponse>({
      ok: false,
      code: 'CLEANUP_RELEASE',
    })
    current.api.respondToNextUpdate(() => updateGate.promise)
    await openWithLivePage(current, 1)
    const before = readingSnapshot(current.reading)

    const firstFlush = observe(current.reading.flushProgress())
    await waitForUpdateCount(current.api, 1)
    const secondFlush = observe(current.reading.flushProgress())
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()

    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect([firstFlush.isSettled(), secondFlush.isSettled()]).toEqual([false, false])
    expect(current.api.getPendingRequestCount()).toBe(1)
    expect(readingSnapshot(current.reading)).toEqual(before)
    expectNoCloseOrCancelDuringBody(current.api)

    updateGate.resolve(updateSuccess(savedState))
    const outcomes = await Promise.all([
      firstFlush.settlement,
      secondFlush.settlement,
    ])
    const emptyFlush = observe(current.reading.flushProgress())
    const emptyOutcome = await emptyFlush.settlement

    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(savedState)
    expect(readingSnapshot(current.reading)).toEqual(before)
    expectNoCloseOrCancelDuringBody(current.api)
    expect(current.api.getPendingRequestCount()).toBe(0)
    expect(outcomes).toEqual([
      { status: 'fulfilled', value: { ok: true } },
      { status: 'fulfilled', value: { ok: true } },
    ])
    expect(emptyOutcome).toEqual({
      status: 'fulfilled',
      value: { ok: true },
    })
  })

  it('keeps a failed pending save through the next real page and succeeds on its retried progress', async () => {
    const current = makeHarness()
    harness = current
    const retriedState: NovelReadingState = {
      ...PERSISTED_STATE,
      readProgress: 20,
      currentPage: 2,
    }
    current.api.respondToNextUpdate(async () => ({
      ok: false,
      code: 'EXTERNAL_SAVE_DENIED',
    }))
    await openWithLivePage(current, 0)
    const original = readingSnapshot(current.reading)

    const firstFlush = observe(current.reading.flushProgress())
    const firstOutcome = await firstFlush.settlement
    const repeatedFlush = observe(current.reading.flushProgress())
    const repeatedOutcome = await repeatedFlush.settlement

    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PERSISTED_STATE)
    expect(readingSnapshot(current.reading)).toEqual(original)
    expectNoCloseOrCancelDuringBody(current.api)

    const previousReadOperationId = current.api.calls.readTextChunk[0].operationId
    current.api.respondToNextCancel(async () => ({ ok: true }))
    current.api.respondToNextRead(async (input) => ({
      ok: true,
      text: PAGE_B,
      truncated: true,
      cursorId: CURSOR_ID,
      startAnchorRef: { anchorId: 101, sessionId: SESSION_ID },
      endAnchorRef: { anchorId: 102, sessionId: SESSION_ID },
      operationId: input.operationId,
    }))
    current.api.respondToNextUpdate(async () => updateSuccess(retriedState))
    const nextPage = observe(current.reading.nextPage())
    const nextPageOutcome = await nextPage.settlement
    expect(nextPageOutcome).toEqual({ status: 'fulfilled', value: undefined })
    await waitForUpdateCount(current.api, 2)
    expect(current.api.calls.readTextChunk).toHaveLength(2)
    expectOpenReadRequest(current.api.calls.readTextChunk[0])
    expectNextPageReadRequest(current.api.calls.readTextChunk[1])
    expect(readingSnapshot(current.reading)).toEqual({
      sessionId: SESSION_ID,
      cursorId: CURSOR_ID,
      generation: 1,
      pageText: PAGE_B,
      progress: 20,
      pageIndex: 2,
    })
    expect(current.api.calls.createTextSession).toHaveLength(1)
    expect(current.api.calls.getNovelReadingState).toStrictEqual([{ resourceId: RESOURCE_ID }])
    expect(current.api.calls.buildTextIndex).toHaveLength(1)
    expect(current.api.calls.updateNovelReadingState).toHaveLength(2)
    expect(current.api.calls.cancelTextOperation).toStrictEqual([{
      sessionId: SESSION_ID,
      operationId: previousReadOperationId,
    }])
    expectNoSessionOrCursorCloseDuringBody(current.api)

    const retryFlush = observe(current.reading.flushProgress())
    const retryOutcome = await retryFlush.settlement

    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
      expectedUpdate(20, 2, 'progress-reading-flush-session-reading-flush-2'),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(retriedState)
    expect(readingSnapshot(current.reading)).toEqual({
      sessionId: SESSION_ID,
      cursorId: CURSOR_ID,
      generation: 1,
      pageText: PAGE_B,
      progress: 20,
      pageIndex: 2,
    })
    expectNoSessionOrCursorCloseDuringBody(current.api)
    expect(current.api.calls.cancelTextOperation).toStrictEqual([{
      sessionId: SESSION_ID,
      operationId: previousReadOperationId,
    }])
    expect(current.api.getPendingRequestCount()).toBe(0)
    expect(firstOutcome).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXTERNAL_SAVE_DENIED' },
    })
    expect(repeatedOutcome).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXTERNAL_SAVE_DENIED' },
    })
    expect(retryOutcome).toEqual({
      status: 'fulfilled',
      value: { ok: true },
    })
  })
})

