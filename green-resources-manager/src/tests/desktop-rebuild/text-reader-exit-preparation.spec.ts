import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTextReading } from '../../composables/useTextReading'
import type { NovelReadingState, TextSearchMatch } from '../../types/textReading'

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
type StateRecord = NovelReadingState & Record<string, unknown>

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
type CloseSessionResponder = (input: CloseSessionInput) => Promise<CloseSessionResponse>
type CloseCursorResponder = (input: CloseCursorInput) => Promise<CloseCursorResponse>
type CancelResponder = (input: CancelInput) => Promise<CancelResponse>
type ReadResponder = (input: ReadInput) => Promise<ReadResponse>
type BuildResponder = (input: BuildInput) => Promise<BuildResponse>
type SearchResponder = (input: SearchInput) => Promise<SearchResponse>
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
  respondToNextCloseSession(responder: CloseSessionResponder): void
  respondToNextCloseCursor(responder: CloseCursorResponder): void
  respondToNextCancel(responder: CancelResponder): void
  respondToNextRead(responder: ReadResponder): void
  respondToNextBuild(responder: BuildResponder): void
  respondToNextSearch(responder: SearchResponder): void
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
const OTHER_RESOURCE_ID = 'reading-flush-next'
const SESSION_ID = 'reading-flush-session'
const CURSOR_ID = 'reading-flush-cursor'
const PAGE_A = 'A'.repeat(100)
const PAGE_B = 'B'.repeat(100)

const INITIAL_STATE: NovelReadingState = {
  readProgress: 0,
  currentPage: 0,
  currentChapter: 0,
  readTime: 12,
  totalWords: 300,
  totalChars: 1000,
  encoding: 'utf-8',
  textFileFingerprint: { size: 4096, mtimeMs: 1760054321000 },
}

const PAGE_A_STATE: NovelReadingState = {
  ...INITIAL_STATE,
  readProgress: 10,
  currentPage: 1,
}

const PAGE_B_STATE: NovelReadingState = {
  ...INITIAL_STATE,
  readProgress: 20,
  currentPage: 2,
}

const SEARCH_MATCH: TextSearchMatch = {
  text: 'needle',
  charOffset: 0,
  line: 1,
  column: 1,
  anchorRef: { anchorId: 100, sessionId: SESSION_ID },
}

let originalElectronApiDescriptor: PropertyDescriptor | undefined
let harness: Harness | undefined
let activeAttemptId: string | undefined
let fakeTimersInstalled = false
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

function stateRecord(state: NovelReadingState): StateRecord {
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
  } satisfies StateRecord
}

function createSuccess(): CreateResponse {
  return {
    ok: true,
    sessionId: SESSION_ID,
    detected: 'utf-8',
    encoding: 'utf-8',
    confidence: 'high',
    candidates: [{ encoding: 'utf-8', score: 100 }],
    fileInfo: { size: 4096 },
  }
}

function buildSuccess(input: BuildInput): BuildResponse {
  return {
    ok: true,
    totalChars: 1000,
    lineCount: 10,
    anchorCount: 10,
    operationId: input.operationId,
  }
}

function readPage(input: ReadInput, text: string, startAnchor: number, endAnchor: number): ReadResponse {
  return {
    ok: true,
    text,
    truncated: true,
    cursorId: CURSOR_ID,
    startAnchorRef: { anchorId: startAnchor, sessionId: SESSION_ID },
    endAnchorRef: { anchorId: endAnchor, sessionId: SESSION_ID },
    operationId: input.operationId,
  }
}

function getSuccess(state: NovelReadingState): GetResponse {
  return { ok: true, state: stateRecord(state) }
}

function updateSuccess(state: NovelReadingState): UpdateResponse {
  return { ok: true, state: stateRecord(state) }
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
  const closeSessionResponders: CloseSessionResponder[] = []
  const closeCursorResponders: CloseCursorResponder[] = []
  const cancelResponders: CancelResponder[] = []
  const readResponders: ReadResponder[] = []
  const buildResponders: BuildResponder[] = []
  const searchResponders: SearchResponder[] = []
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
    createTextSession(input: CreateInput): Promise<CreateResponse> {
      calls.createTextSession.push(structuredClone(input))
      const responder = createResponders.shift()
      return track(responder
        ? responder(input)
        : cleanupAllowed
          ? Promise.resolve(createSuccess())
          : Promise.reject(unexpectedCall('createTextSession')))
    },
    closeTextSession(input: CloseSessionInput): Promise<CloseSessionResponse> {
      calls.closeTextSession.push(structuredClone(input))
      const responder = closeSessionResponders.shift()
      return track(responder
        ? responder(input)
        : cleanupAllowed
          ? Promise.resolve({ ok: true })
          : Promise.reject(unexpectedCall('closeTextSession')))
    },
    closeTextCursor(input: CloseCursorInput): Promise<CloseCursorResponse> {
      calls.closeTextCursor.push(structuredClone(input))
      const responder = closeCursorResponders.shift()
      return track(responder
        ? responder(input)
        : cleanupAllowed
          ? Promise.resolve({ ok: true })
          : Promise.reject(unexpectedCall('closeTextCursor')))
    },
    cancelTextOperation(input: CancelInput): Promise<CancelResponse> {
      calls.cancelTextOperation.push(structuredClone(input))
      const responder = cancelResponders.shift()
      return track(responder
        ? responder(input)
        : cleanupAllowed
          ? Promise.resolve({ ok: true })
          : Promise.reject(unexpectedCall('cancelTextOperation')))
    },
    readTextChunk(input: ReadInput): Promise<ReadResponse> {
      calls.readTextChunk.push(structuredClone(input))
      const responder = readResponders.shift()
      return track(responder
        ? responder(input)
        : cleanupAllowed
          ? Promise.resolve(readPage(input, PAGE_A, 100, 101))
          : Promise.reject(unexpectedCall('readTextChunk')))
    },
    buildTextIndex(input: BuildInput): Promise<BuildResponse> {
      calls.buildTextIndex.push(structuredClone(input))
      const responder = buildResponders.shift()
      return track(responder
        ? responder(input)
        : cleanupAllowed
          ? Promise.resolve(buildSuccess(input))
          : Promise.reject(unexpectedCall('buildTextIndex')))
    },
    searchText(input: SearchInput): Promise<SearchResponse> {
      calls.searchText.push(structuredClone(input))
      const responder = searchResponders.shift()
      return track(responder
        ? responder(input)
        : Promise.reject(unexpectedCall('searchText')))
    },
    updateNovelReadingState(input: UpdateInput): Promise<UpdateResponse> {
      calls.updateNovelReadingState.push(structuredClone(input))
      const responder = updateResponders.shift()
      return track(responder
        ? responder(input)
        : cleanupAllowed
          ? Promise.resolve(updateSuccess(PAGE_B_STATE))
          : Promise.reject(unexpectedCall('updateNovelReadingState')))
    },
    getNovelReadingState(input: GetInput): Promise<GetResponse> {
      calls.getNovelReadingState.push(structuredClone(input))
      const responder = getResponders.shift()
      return track(responder
        ? responder(input)
        : cleanupAllowed
          ? Promise.resolve(getSuccess(INITIAL_STATE))
          : Promise.reject(unexpectedCall('getNovelReadingState')))
    },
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
    respondToNextCloseSession(responder) {
      closeSessionResponders.push(responder)
    },
    respondToNextCloseCursor(responder) {
      closeCursorResponders.push(responder)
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
    respondToNextSearch(responder) {
      searchResponders.push(responder)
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

function makeHarness(): Harness {
  const api = installExternalApi()
  const reading = useTextReading({
    resourceRef: { resourceType: 'novel', resourceId: RESOURCE_ID },
    maxChars: 100,
  })
  return { api, reading }
}

function queueOpenResponses(
  api: ExternalApiHarness,
  options: {
    create?: CreateResponder
    read?: ReadResponder
    update?: UpdateResponder
  } = {},
): void {
  api.respondToNextGet(async () => getSuccess(INITIAL_STATE))
  api.respondToNextCreate(options.create ?? (async () => createSuccess()))
  api.respondToNextBuild(async (input) => buildSuccess(input))
  api.respondToNextRead(options.read ?? (async (input) => readPage(input, PAGE_A, 100, 101)))
  api.respondToNextUpdate(options.update ?? (async () => updateSuccess(PAGE_A_STATE)))
}

function expectedUpdate(
  readProgress: number,
  currentPage: number,
  sourceOpId: string,
  expectedOldState: NovelReadingState = INITIAL_STATE,
): UpdateInput {
  return {
    resourceId: RESOURCE_ID,
    sessionId: SESSION_ID,
    mode: 'normal-progress',
    patch: { readProgress, currentPage, totalChars: 1000 },
    expectedOldState: stateRecord(expectedOldState),
    sourceOpId,
    reset: undefined,
    recoveryToken: undefined,
    recoveryAction: undefined,
    encodingChangeToken: undefined,
  }
}

function readingSnapshot(reading: Harness['reading']) {
  const error = reading.error.value
  return {
    sessionId: reading.sessionId.value,
    cursorId: reading.cursorId.value,
    generation: reading.generation.value,
    recoveryToken: reading.recoveryToken.value,
    pageText: reading.pageText.value,
    progress: reading.progress.value,
    pageIndex: reading.pageIndex.value,
    loading: reading.loading.value,
    fileChanged: reading.fileChanged.value,
    encoding: reading.encoding.value,
    detected: reading.detected.value,
    confidence: reading.confidence.value,
    candidates: reading.candidates.value.map((candidate) => ({ ...candidate })),
    error: error ? { code: error.code, message: error.message } : null,
    canGoPrevious: reading.canGoPrevious.value,
    canGoNext: reading.canGoNext.value,
  }
}

function apiCallsSnapshot(api: ExternalApiHarness): ApiCalls {
  return structuredClone(api.calls)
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

async function waitForCondition(predicate: () => boolean, label: string): Promise<void> {
  for (let turn = 0; turn < 32; turn += 1) {
    if (predicate()) return
    await Promise.resolve()
  }
  if (!predicate()) throw new Error('Timed out advancing the finite ' + label + ' microtask sequence')
}

async function waitForUpdateCount(api: ExternalApiHarness, expectedCount: number): Promise<void> {
  await waitForCondition(
    () => api.calls.updateNovelReadingState.length === expectedCount,
    'update request',
  )
}

async function waitForReadCount(api: ExternalApiHarness, expectedCount: number): Promise<void> {
  await waitForCondition(
    () => api.calls.readTextChunk.length === expectedCount,
    'read request',
  )
}

async function waitForPendingRequestCount(api: ExternalApiHarness, expectedCount: number): Promise<void> {
  await waitForCondition(
    () => api.getPendingRequestCount() === expectedCount,
    'external request settlement',
  )
}

async function openWithLivePage(
  current: Harness,
  options: { update?: UpdateResponder } = {},
  expectedPendingRequestCount: 0 | 1 = 0,
  expectedKnownState: NovelReadingState = expectedPendingRequestCount === 1
    ? INITIAL_STATE
    : PAGE_A_STATE,
): Promise<void> {
  queueOpenResponses(current.api, options)
  const opening = observe(current.reading.open())
  expect(await opening.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
  await waitForUpdateCount(current.api, 1)
  await waitForPendingRequestCount(current.api, expectedPendingRequestCount)

  expect(current.api.calls.getNovelReadingState).toStrictEqual([{ resourceId: RESOURCE_ID }])
  expect(current.api.calls.createTextSession).toStrictEqual([{
    resourceRef: { resourceType: 'novel', resourceId: RESOURCE_ID },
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
  expect(readingSnapshot(current.reading)).toMatchObject({
    sessionId: SESSION_ID,
    cursorId: CURSOR_ID,
    generation: 1,
    pageText: PAGE_A,
    progress: 10,
    pageIndex: 1,
    loading: false,
    fileChanged: false,
    encoding: 'utf-8',
  })
  expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(expectedKnownState)
  expect(current.api.getPendingRequestCount()).toBe(expectedPendingRequestCount)
}

function beginPrepare(current: Harness, attemptId: string): Observed<{ ok: boolean; code?: string }> {
  activeAttemptId = attemptId
  return observe(current.reading.prepareExit(attemptId))
}

function abortAttempt(current: Harness, attemptId: string): { ok: boolean; code?: string } {
  const result = current.reading.abortExit(attemptId)
  if (result.ok && activeAttemptId === attemptId) activeAttemptId = undefined
  return result
}

async function drainObservedOperations(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) {
    const observedCount = operationSettlements.length
    await Promise.all(operationSettlements.slice())
    await Promise.resolve()
    if (observedCount === operationSettlements.length) return
  }
  await Promise.all(operationSettlements)
}

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (originalElectronApiDescriptor?.configurable === false) {
    throw new Error('window.electronAPI cannot be safely replaced by this fixture')
  }
  harness = undefined
  activeAttemptId = undefined
  fakeTimersInstalled = false
  operationSettlements = []
  operationSettledChecks = []
  deferredReleases = []
  deferredSettledChecks = []
  vi.useFakeTimers()
  fakeTimersInstalled = true
})

afterEach(async () => {
  try {
    for (const release of deferredReleases) release()
    harness?.api.allowCleanup()
    if (fakeTimersInstalled) await vi.runOnlyPendingTimersAsync()
    await drainObservedOperations()
    if (fakeTimersInstalled) await vi.runOnlyPendingTimersAsync()
    await drainObservedOperations()

    if (harness) {
      if (activeAttemptId) abortAttempt(harness, activeAttemptId)
      const closing = observe(harness.reading.close())
      const closeOutcome = await closing.settlement
      expect(closeOutcome.status).toBe('fulfilled')
      if (fakeTimersInstalled) await vi.runOnlyPendingTimersAsync()
      await drainObservedOperations()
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
    if (fakeTimersInstalled) expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.restoreAllMocks()
    if (fakeTimersInstalled) vi.useRealTimers()
    fakeTimersInstalled = false
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
    originalElectronApiDescriptor = undefined
  }
})

describe('text reader non-destructive exit preparation', () => {
  it('shares one preparation, reports a competing attempt, and gates all eleven source operations', async () => {
    const current = makeHarness()
    harness = current
    const updateGate = deferred<UpdateResponse>(updateSuccess(PAGE_A_STATE))
    await openWithLivePage(current, { update: () => updateGate.promise }, 1)
    const beforeState = readingSnapshot(current.reading)
    const beforeCalls = apiCallsSnapshot(current.api)

    const preparing = beginPrepare(current, 'exit-attempt-a')
    const samePreparing = observe(current.reading.prepareExit('exit-attempt-a'))
    const competing = observe(current.reading.prepareExit('exit-attempt-b'))
    const prematureCommit = observe(current.reading.commitExit('exit-attempt-a'))
    expect(await competing.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXIT_ATTEMPT_BUSY' },
    })
    expect(await prematureCommit.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXIT_NOT_PREPARED' },
    })
    expect(preparing.isSettled()).toBe(false)
    expect(samePreparing.isSettled()).toBe(false)

    const blockedOpen = observe(current.reading.open())
    const blockedClose = observe(current.reading.close())
    const blockedSwitch = observe(current.reading.switchResource({
      resourceType: 'novel',
      resourceId: OTHER_RESOURCE_ID,
    }))
    const blockedNextPage = observe(current.reading.nextPage())
    const blockedPreviousPage = observe(current.reading.previousPage())
    const blockedPercentJump = observe(current.reading.jumpToPercent(50))
    const blockedMatchJump = observe(current.reading.jumpToMatch(SEARCH_MATCH))
    const blockedRestart = observe(current.reading.restartFromBeginning())
    const blockedEncodingChange = observe(current.reading.changeEncoding('gb18030'))
    const blockedRecovery = observe(current.reading.recoverFromFileChange('reset'))
    const blockedSearch = observe(current.reading.search('needle'))

    expect(await blockedOpen.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXIT_PREPARING' },
    })
    expect(await blockedClose.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXIT_PREPARING' },
    })
    expect(await blockedSwitch.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXIT_PREPARING' },
    })
    expect(await blockedNextPage.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(await blockedPreviousPage.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(await blockedPercentJump.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(await blockedMatchJump.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(await blockedRestart.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(await blockedEncodingChange.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(await blockedRecovery.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(await blockedSearch.settlement).toEqual({ status: 'fulfilled', value: [] })
    expect(current.api.calls).toEqual(beforeCalls)
    expect(readingSnapshot(current.reading)).toEqual(beforeState)
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(INITIAL_STATE)
    expect([preparing.isSettled(), samePreparing.isSettled()]).toEqual([false, false])

    updateGate.resolve(updateSuccess(PAGE_A_STATE))
    expect(await preparing.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(await samePreparing.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])
    expect(current.api.calls.cancelTextOperation).toEqual([])
    expect(current.api.getPendingRequestCount()).toBe(0)

    const stillBlocked = observe(current.reading.nextPage())
    expect(await stillBlocked.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(current.api.calls).toEqual(beforeCalls)
    expect(readingSnapshot(current.reading)).toEqual(beforeState)
  })

  it('returns the structured denial and preserves the failed save through a real next-page retry', async () => {
    const current = makeHarness()
    harness = current
    await openWithLivePage(current, {
      update: async () => ({ ok: false, code: 'EXTERNAL_SAVE_DENIED' }),
    }, 0, INITIAL_STATE)
    const before = readingSnapshot(current.reading)
    const preparing = beginPrepare(current, 'exit-denied')
    expect(await preparing.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXTERNAL_SAVE_DENIED' },
    })

    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(INITIAL_STATE)
    expect(readingSnapshot(current.reading)).toEqual(before)
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])
    expect(current.api.calls.cancelTextOperation).toEqual([])

    current.api.respondToNextCancel(async () => ({ ok: true }))
    current.api.respondToNextRead(async (input) => readPage(input, PAGE_B, 101, 102))
    current.api.respondToNextUpdate(async () => updateSuccess(PAGE_B_STATE))
    const nextPage = observe(current.reading.nextPage())
    expect(await nextPage.settlement).toEqual({ status: 'fulfilled', value: undefined })
    await waitForUpdateCount(current.api, 2)
    const flush = observe(current.reading.flushProgress())

    expect(await flush.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: true },
    })
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
      expectedUpdate(20, 2, 'progress-reading-flush-session-reading-flush-2'),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PAGE_B_STATE)
    expect(readingSnapshot(current.reading)).toMatchObject({
      sessionId: SESSION_ID,
      cursorId: CURSOR_ID,
      pageText: PAGE_B,
      progress: 20,
      pageIndex: 2,
    })
    expect(current.api.calls.cancelTextOperation).toHaveLength(1)
    expect(current.api.calls.cancelTextOperation[0]).toStrictEqual({
      sessionId: SESSION_ID,
      operationId: current.api.calls.readTextChunk[0].operationId,
    })
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])
    expect(current.api.getPendingRequestCount()).toBe(0)
  })

  it('waits for a deferred save rejection before returning SAVE_FAILED and keeps later progress usable', async () => {
    const current = makeHarness()
    harness = current
    const updateGate = deferred<UpdateResponse>(updateSuccess(PAGE_A_STATE))
    await openWithLivePage(current, { update: () => updateGate.promise }, 1)
    const before = readingSnapshot(current.reading)
    const preparing = beginPrepare(current, 'exit-reject')
    expect(preparing.isSettled()).toBe(false)
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(readingSnapshot(current.reading)).toEqual(before)
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])

    updateGate.reject(new Error('synthetic external save rejection'))
    expect(await preparing.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'SAVE_FAILED' },
    })
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(INITIAL_STATE)
    expect(readingSnapshot(current.reading)).toEqual(before)
    expect(current.api.calls.updateNovelReadingState).toHaveLength(1)
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])
    expect(current.api.calls.cancelTextOperation).toEqual([])

    current.api.respondToNextCancel(async () => ({ ok: true }))
    current.api.respondToNextRead(async (input) => readPage(input, PAGE_B, 101, 102))
    current.api.respondToNextUpdate(async () => updateSuccess(PAGE_B_STATE))
    const nextPage = observe(current.reading.nextPage())
    expect(await nextPage.settlement).toEqual({ status: 'fulfilled', value: undefined })
    await waitForUpdateCount(current.api, 2)
    const flush = observe(current.reading.flushProgress())
    expect(await flush.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
      expectedUpdate(20, 2, 'progress-reading-flush-session-reading-flush-2'),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PAGE_B_STATE)
    expect(current.api.getPendingRequestCount()).toBe(0)
  })

  it('waits for a real next-page read and its final progress save before becoming ready', async () => {
    const current = makeHarness()
    harness = current
    await openWithLivePage(current)
    current.api.respondToNextCancel(async () => ({ ok: true }))
    const readGate = deferred<ReadResponse>({
      ok: true,
      text: PAGE_B,
      truncated: true,
      cursorId: CURSOR_ID,
      startAnchorRef: { anchorId: 101, sessionId: SESSION_ID },
      endAnchorRef: { anchorId: 102, sessionId: SESSION_ID },
      operationId: 'cleanup-operation',
    })
    current.api.respondToNextRead(() => readGate.promise)
    const updateGate = deferred<UpdateResponse>(updateSuccess(PAGE_B_STATE))
    current.api.respondToNextUpdate(() => updateGate.promise)

    const nextPage = observe(current.reading.nextPage())
    await waitForReadCount(current.api, 2)
    expectNextPageReadRequest(current.api.calls.readTextChunk[1])
    expect(current.api.calls.cancelTextOperation).toStrictEqual([{
      sessionId: SESSION_ID,
      operationId: current.api.calls.readTextChunk[0].operationId,
    }])
    const preparing = beginPrepare(current, 'exit-navigation')
    expect(preparing.isSettled()).toBe(false)
    expect(nextPage.isSettled()).toBe(false)
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])

    readGate.resolve(readPage(current.api.calls.readTextChunk[1], PAGE_B, 101, 102))
    await waitForUpdateCount(current.api, 2)
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
      expectedUpdate(20, 2, 'progress-reading-flush-session-reading-flush-2', PAGE_A_STATE),
    ])
    expect(preparing.isSettled()).toBe(false)
    expect(await nextPage.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(preparing.isSettled()).toBe(false)
    expect(current.api.calls.cancelTextOperation).toHaveLength(1)
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])

    updateGate.resolve(updateSuccess(PAGE_B_STATE))
    expect(await preparing.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PAGE_B_STATE)
    expect(readingSnapshot(current.reading)).toMatchObject({
      sessionId: SESSION_ID,
      cursorId: CURSOR_ID,
      pageText: PAGE_B,
      progress: 20,
      pageIndex: 2,
    })
    expect(current.api.calls.cancelTextOperation).toHaveLength(1)
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])
  })

  it('does not supersede an admitted open while create, index, read, and its final save are pending', async () => {
    const current = makeHarness()
    harness = current
    const createGate = deferred<CreateResponse>(createSuccess())
    const updateGate = deferred<UpdateResponse>(updateSuccess(PAGE_A_STATE))
    queueOpenResponses(current.api, {
      create: () => createGate.promise,
      update: () => updateGate.promise,
    })

    const opening = observe(current.reading.open())
    await waitForCondition(
      () => current.api.calls.createTextSession.length === 1,
      'create session request',
    )
    expect(current.api.calls.getNovelReadingState).toStrictEqual([{ resourceId: RESOURCE_ID }])
    expect(current.api.calls.createTextSession).toStrictEqual([{
      resourceRef: { resourceType: 'novel', resourceId: RESOURCE_ID },
      encoding: 'utf-8',
    }])
    const preparing = beginPrepare(current, 'exit-open')
    expect(preparing.isSettled()).toBe(false)
    expect(current.api.calls.createTextSession).toHaveLength(1)
    expect(current.api.calls.cancelTextOperation).toEqual([])
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])

    createGate.resolve(createSuccess())
    expect(await opening.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    await waitForUpdateCount(current.api, 1)
    expect(current.api.calls.buildTextIndex).toHaveLength(1)
    expect(current.api.calls.buildTextIndex[0]).toMatchObject({ sessionId: SESSION_ID })
    expect(current.api.calls.readTextChunk).toHaveLength(1)
    expectOpenReadRequest(current.api.calls.readTextChunk[0])
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(readingSnapshot(current.reading)).toMatchObject({
      sessionId: SESSION_ID,
      cursorId: CURSOR_ID,
      pageText: PAGE_A,
      progress: 10,
      pageIndex: 1,
    })
    expect(preparing.isSettled()).toBe(false)
    expect(current.api.calls.createTextSession).toHaveLength(1)
    expect(current.api.calls.cancelTextOperation).toEqual([])
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])

    updateGate.resolve(updateSuccess(PAGE_A_STATE))
    expect(await preparing.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(current.api.calls.getNovelReadingState).toStrictEqual([{ resourceId: RESOURCE_ID }])
    expect(current.api.calls.createTextSession).toHaveLength(1)
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])
    expect(current.api.calls.cancelTextOperation).toEqual([])
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(current.api.calls.closeTextCursor).toEqual([])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PAGE_A_STATE)
  })

  it('isolates an aborted attempt from its replacement while the original save is still settling', async () => {
    const current = makeHarness()
    harness = current
    const updateGate = deferred<UpdateResponse>(updateSuccess(PAGE_A_STATE))
    await openWithLivePage(current, { update: () => updateGate.promise }, 1)

    const preparingA = beginPrepare(current, 'exit-aborted-a')
    expect(preparingA.isSettled()).toBe(false)
    expect(abortAttempt(current, 'exit-aborted-a')).toEqual({ ok: true })
    expect(current.reading.abortExit('exit-aborted-a')).toEqual({
      ok: false,
      code: 'STALE_EXIT_ATTEMPT',
    })

    const preparingB = beginPrepare(current, 'exit-replacement-b')
    expect(preparingB.isSettled()).toBe(false)
    const callsWhileBPreparing = apiCallsSnapshot(current.api)
    const stateWhileBPreparing = readingSnapshot(current.reading)
    expect(current.reading.abortExit('exit-aborted-a')).toEqual({
      ok: false,
      code: 'STALE_EXIT_ATTEMPT',
    })
    const navigationWhileBPreparing = observe(current.reading.nextPage())
    expect(await navigationWhileBPreparing.settlement).toEqual({
      status: 'fulfilled',
      value: undefined,
    })
    expect(current.api.calls).toEqual(callsWhileBPreparing)
    expect(readingSnapshot(current.reading)).toEqual(stateWhileBPreparing)
    expect(preparingB.isSettled()).toBe(false)

    const staleReuseA = observe(current.reading.prepareExit('exit-aborted-a'))
    expect(await staleReuseA.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
    })
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
    ])

    updateGate.resolve(updateSuccess(PAGE_A_STATE))
    expect(await preparingA.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXIT_PREPARE_CANCELLED' },
    })
    expect(await preparingB.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    const beforeBlockedNavigation = readingSnapshot(current.reading)
    const beforeBlockedCalls = apiCallsSnapshot(current.api)
    const blockedNavigation = observe(current.reading.nextPage())
    expect(await blockedNavigation.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(current.api.calls).toEqual(beforeBlockedCalls)
    expect(readingSnapshot(current.reading)).toEqual(beforeBlockedNavigation)
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PAGE_A_STATE)

    expect(abortAttempt(current, 'exit-replacement-b')).toEqual({ ok: true })
    current.api.respondToNextCancel(async () => ({ ok: true }))
    current.api.respondToNextRead(async (input) => readPage(input, PAGE_B, 101, 102))
    current.api.respondToNextUpdate(async () => updateSuccess(PAGE_B_STATE))
    const resumedNavigation = observe(current.reading.nextPage())
    expect(await resumedNavigation.settlement).toEqual({ status: 'fulfilled', value: undefined })
    await waitForUpdateCount(current.api, 2)
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
      expectedUpdate(20, 2, 'progress-reading-flush-session-reading-flush-2', PAGE_A_STATE),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PAGE_B_STATE)
    expect(readingSnapshot(current.reading)).toMatchObject({
      pageText: PAGE_B,
      progress: 20,
      pageIndex: 2,
    })
  })

  it('shares one commit, waits for cursor then session close, and keeps other sources gated', async () => {
    const current = makeHarness()
    harness = current
    await openWithLivePage(current)
    const preparing = beginPrepare(current, 'exit-commit')
    expect(await preparing.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(current.api.calls.cancelTextOperation).toEqual([])

    const beforeWrongCommit = apiCallsSnapshot(current.api)
    const wrongCommit = observe(current.reading.commitExit('exit-wrong'))
    expect(await wrongCommit.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
    })
    expect(current.api.calls).toEqual(beforeWrongCommit)

    const cursorGate = deferred<CloseCursorResponse>({ ok: true })
    const sessionGate = deferred<CloseSessionResponse>({ ok: true })
    current.api.respondToNextCloseCursor(() => cursorGate.promise)
    current.api.respondToNextCloseSession(() => sessionGate.promise)
    current.api.respondToNextCancel(
      async (_input: CancelInput): Promise<CancelResponse> => ({ ok: true }),
    )
    const commitA = observe(current.reading.commitExit('exit-commit'))
    const commitB = observe(current.reading.commitExit('exit-commit'))
    await waitForCondition(
      () => current.api.calls.closeTextCursor.length === 1,
      'cursor close request',
    )
    expect(current.api.calls.closeTextCursor).toHaveLength(1)
    expect(current.api.calls.closeTextSession).toEqual([])
    expect(commitA.isSettled()).toBe(false)
    expect(commitB.isSettled()).toBe(false)
    expect(current.reading.abortExit('exit-commit')).toEqual({
      ok: false,
      code: 'EXIT_COMMIT_IN_PROGRESS',
    })
    const blockedOpen = observe(current.reading.open())
    const blockedNavigation = observe(current.reading.nextPage())
    expect(await blockedOpen.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXIT_PREPARING' },
    })
    expect(await blockedNavigation.settlement).toEqual({ status: 'fulfilled', value: undefined })
    expect(current.api.calls.closeTextCursor).toHaveLength(1)
    expect(current.api.calls.closeTextSession).toEqual([])

    cursorGate.resolve({ ok: true })
    await waitForCondition(
      () => current.api.calls.closeTextSession.length === 1,
      'session close request',
    )
    expect(current.api.calls.closeTextSession).toHaveLength(1)
    expect(commitA.isSettled()).toBe(false)
    expect(commitB.isSettled()).toBe(false)
    expect(current.api.calls.closeTextCursor).toHaveLength(1)
    expect(current.api.calls.closeTextSession[0]).toMatchObject({ sessionId: SESSION_ID })

    sessionGate.resolve({ ok: true })
    expect(await commitA.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(await commitB.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(current.api.calls.closeTextCursor).toHaveLength(1)
    expect(current.api.calls.closeTextSession).toHaveLength(1)
    expect(current.api.calls.closeTextCursor[0]).toMatchObject({
      sessionId: SESSION_ID,
      cursorId: CURSOR_ID,
    })
    expect(current.reading.sessionId.value).toBeNull()
    expect(current.reading.cursorId.value).toBeNull()
    expect(current.reading.pageText.value).toBe('')
    expect(current.api.calls.cancelTextOperation).toStrictEqual([{
      sessionId: SESSION_ID,
      operationId: current.api.calls.readTextChunk[0].operationId,
    }])
  })

  it('rejects invalid and stale IDs, keeps ready preparation idempotent, and resumes after abort', async () => {
    const current = makeHarness()
    harness = current
    const initialState = readingSnapshot(current.reading)
    const initialCalls = apiCallsSnapshot(current.api)
    const invalidIds = ['', ' leading', 'trailing ', 'x'.repeat(129)]

    for (const invalidId of invalidIds) {
      const invalidPrepare = observe(current.reading.prepareExit(invalidId))
      expect(await invalidPrepare.settlement).toEqual({
        status: 'fulfilled',
        value: { ok: false, code: 'INVALID_EXIT_ATTEMPT' },
      })
      expect(current.reading.abortExit(invalidId)).toEqual({
        ok: false,
        code: 'INVALID_EXIT_ATTEMPT',
      })
      const invalidCommit = observe(current.reading.commitExit(invalidId))
      expect(await invalidCommit.settlement).toEqual({
        status: 'fulfilled',
        value: { ok: false, code: 'INVALID_EXIT_ATTEMPT' },
      })
    }
    expect(current.reading.abortExit('never-prepared')).toEqual({
      ok: false,
      code: 'STALE_EXIT_ATTEMPT',
    })
    const unpreparedCommit = observe(current.reading.commitExit('never-prepared'))
    expect(await unpreparedCommit.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
    })
    expect(current.api.calls).toEqual(initialCalls)
    expect(readingSnapshot(current.reading)).toEqual(initialState)

    await openWithLivePage(current)
    const ready = beginPrepare(current, 'exit-ready')
    expect(await ready.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    const readyState = readingSnapshot(current.reading)
    const readyCalls = apiCallsSnapshot(current.api)
    const readyAgain = observe(current.reading.prepareExit('exit-ready'))
    expect(await readyAgain.settlement).toEqual({ status: 'fulfilled', value: { ok: true } })
    expect(current.api.calls).toEqual(readyCalls)
    expect(readingSnapshot(current.reading)).toEqual(readyState)

    expect(current.reading.abortExit('exit-other')).toEqual({
      ok: false,
      code: 'STALE_EXIT_ATTEMPT',
    })
    const wrongCommit = observe(current.reading.commitExit('exit-other'))
    expect(await wrongCommit.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
    })
    expect(current.api.calls).toEqual(readyCalls)

    expect(abortAttempt(current, 'exit-ready')).toEqual({ ok: true })
    const stalePrepare = observe(current.reading.prepareExit('exit-ready'))
    expect(await stalePrepare.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
    })
    const staleCommit = observe(current.reading.commitExit('exit-ready'))
    expect(await staleCommit.settlement).toEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
    })
    expect(current.api.calls).toEqual(readyCalls)
    expect(readingSnapshot(current.reading)).toEqual(readyState)

    current.api.respondToNextCancel(async () => ({ ok: true }))
    current.api.respondToNextRead(async (input) => readPage(input, PAGE_B, 101, 102))
    current.api.respondToNextUpdate(async () => updateSuccess(PAGE_B_STATE))
    const resumedNavigation = observe(current.reading.nextPage())
    expect(await resumedNavigation.settlement).toEqual({ status: 'fulfilled', value: undefined })
    await waitForUpdateCount(current.api, 2)
    expect(current.api.calls.updateNovelReadingState).toStrictEqual([
      expectedUpdate(10, 1, 'progress-reading-flush-session-reading-flush-1'),
      expectedUpdate(20, 2, 'progress-reading-flush-session-reading-flush-2', PAGE_A_STATE),
    ])
    expect(current.reading.saver.getKnownState(RESOURCE_ID)).toEqual(PAGE_B_STATE)
    expect(readingSnapshot(current.reading)).toMatchObject({
      pageText: PAGE_B,
      progress: 20,
      pageIndex: 2,
    })
  })
})
