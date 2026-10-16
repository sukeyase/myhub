import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import TextReader from '../../components/TextReader.vue'
import readingZhCN from '../../locales/zh-CN/reading.json'
import saveManager from '../../utils/SaveManager'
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

type ExitResult = { ok: boolean; code?: string }

interface ReaderExitSurface {
  prepareExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
  commitExit(attemptId: string): Promise<ExitResult>
}

function isReaderExitSurface(value: unknown): value is ReaderExitSurface {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'prepareExit') === 'function' &&
    typeof Reflect.get(value, 'abortExit') === 'function' &&
    typeof Reflect.get(value, 'commitExit') === 'function'
  )
}

interface ReaderResource {
  resourceType: string
  resourceId: string
}

interface ReaderOwner {
  resource: ReaderResource
  sessionId: string
  cursorId: string
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
  release(): void
  isSettled(): boolean
}

interface Observed<T> {
  settlement: Promise<
    | { status: 'fulfilled'; value: T }
    | { status: 'rejected'; reason: unknown }
  >
  isSettled(): boolean
}

interface RequestPlan<Input, Response> {
  called: Deferred<void>
  respond(input: Input): Promise<Response>
}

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
  unexpectedCalls: string[]
  respondToNextCreate(responder: (input: CreateInput) => Promise<CreateResponse>): Promise<void>
  respondToNextCloseSession(
    responder: (input: CloseSessionInput) => Promise<CloseSessionResponse>,
  ): Promise<void>
  respondToNextCloseCursor(
    responder: (input: CloseCursorInput) => Promise<CloseCursorResponse>,
  ): Promise<void>
  respondToNextCancel(responder: (input: CancelInput) => Promise<CancelResponse>): Promise<void>
  respondToNextRead(responder: (input: ReadInput) => Promise<ReadResponse>): Promise<void>
  respondToNextBuild(responder: (input: BuildInput) => Promise<BuildResponse>): Promise<void>
  respondToNextSearch(responder: (input: SearchInput) => Promise<SearchResponse>): Promise<void>
  respondToNextUpdate(responder: (input: UpdateInput) => Promise<UpdateResponse>): Promise<void>
  respondToNextGet(responder: (input: GetInput) => Promise<GetResponse>): Promise<void>
  allowCleanup(): void
  whenIdle(): Promise<void>
  getPendingRequestCount(): number
}

interface MountedReader {
  api: ExternalApiHarness
  wrapper: ReturnType<typeof mount>
  exit: ReaderExitSurface
  owner: ReaderOwner | null
  attemptIds: string[]
  unmounted: boolean
}

interface ReaderSettingsFixture {
  resource: ReaderResource
  sessionId: string
  cursorId: string
  firstPage: string
  pageOneState: NovelReadingState
}

interface InitialOpenSignals {
  calls: Promise<void>[]
  initialSave: Promise<void>
}

const DEADLINE_MS = 1000
const MAX_CHARS = 2000
const RESOURCE_N1: ReaderResource = { resourceType: 'novel', resourceId: 'public-exit-n1' }
const RESOURCE_N2: ReaderResource = { resourceType: 'novel', resourceId: 'public-exit-n2' }
const SESSION_N1 = 'public-exit-session-n1'
const SESSION_N2 = 'public-exit-session-n2'
const CURSOR_N1 = 'public-exit-cursor-n1'
const CURSOR_N2 = 'public-exit-cursor-n2'
const PAGE_1 = '甲'.repeat(100)
const PAGE_2 = '乙'.repeat(100)
const PAGE_3 = '丙'.repeat(100)
const PAGE_N2 = '丁'.repeat(100)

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

const PAGE_1_STATE: NovelReadingState = {
  ...INITIAL_STATE,
  readProgress: 10,
  currentPage: 1,
}

const PAGE_2_STATE: NovelReadingState = {
  ...INITIAL_STATE,
  readProgress: 20,
  currentPage: 2,
}

const PAGE_3_STATE: NovelReadingState = {
  ...INITIAL_STATE,
  readProgress: 30,
  currentPage: 3,
}

let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalStorageEntries: Array<{ key: string; value: string }> = []
let mountedReaders: MountedReader[] = []
let externalHarnesses: ExternalApiHarness[] = []
let deferredReleases: Array<() => void> = []
let deferredSettledChecks: Array<() => boolean> = []
let observedSettlements: Array<Promise<void>> = []
let observedSettledChecks: Array<() => boolean> = []
let localeRestorers: Array<() => void> = []
let settingsLoadCount = 0

function deferred<T>(cleanupValue: T): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason: unknown) => void = () => undefined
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

function observe<T>(operation: Promise<T>): Observed<T> {
  let settled = false
  const settlement = operation.then(
    (value) => {
      settled = true
      return { status: 'fulfilled' as const, value }
    },
    (reason: unknown) => {
      settled = true
      return { status: 'rejected' as const, reason }
    },
  )
  observedSettlements.push(settlement.then(() => undefined))
  observedSettledChecks.push(() => settled)
  return { settlement, isSettled: () => settled }
}

async function withinDeadline<T>(operation: Promise<T>, label: string): Promise<T> {
  let timeoutId: number | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = window.setTimeout(
      () => reject(new Error('Exceeded the owned 1000 ms deadline while waiting for ' + label)),
      DEADLINE_MS,
    )
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId)
  }
}

function stateRecord(state: NovelReadingState) {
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

function createSuccess(sessionId: string): CreateResponse {
  return {
    ok: true,
    sessionId,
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

function readPage(
  input: ReadInput,
  sessionId: string,
  cursorId: string,
  text: string,
  startAnchor: number,
  endAnchor: number,
): ReadResponse {
  return {
    ok: true,
    text,
    truncated: true,
    cursorId,
    startAnchorRef: { anchorId: startAnchor, sessionId },
    endAnchorRef: { anchorId: endAnchor, sessionId },
    operationId: input.operationId,
  }
}

function getSuccess(state: NovelReadingState): GetResponse {
  return { ok: true, state: stateRecord(state) }
}

function updateSuccess(state: NovelReadingState): UpdateResponse {
  return { ok: true, state: stateRecord(state) }
}

function expectedUpdate(
  resourceId: string,
  sessionId: string,
  readProgress: number,
  currentPage: number,
  sequence: number,
  expectedOldState: NovelReadingState,
): UpdateInput {
  return {
    resourceId,
    sessionId,
    mode: 'normal-progress',
    patch: { readProgress, currentPage, totalChars: 1000 },
    expectedOldState: stateRecord(expectedOldState),
    sourceOpId: 'progress-' + sessionId + '-' + resourceId + '-' + sequence,
    reset: undefined,
    recoveryToken: undefined,
    recoveryAction: undefined,
    encodingChangeToken: undefined,
  }
}

function unexpectedCall(channel: string): Error {
  return new Error('Unexpected external electronAPI call: ' + channel)
}

function createPlan<Input, Response>(
  plans: Array<RequestPlan<Input, Response>>,
  responder: (input: Input) => Promise<Response>,
): Promise<void> {
  const called = deferred<void>(undefined)
  plans.push({ called, respond: responder })
  return called.promise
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
  const unexpectedCalls: string[] = []
  const createPlans: Array<RequestPlan<CreateInput, CreateResponse>> = []
  const closeSessionPlans: Array<RequestPlan<CloseSessionInput, CloseSessionResponse>> = []
  const closeCursorPlans: Array<RequestPlan<CloseCursorInput, CloseCursorResponse>> = []
  const cancelPlans: Array<RequestPlan<CancelInput, CancelResponse>> = []
  const readPlans: Array<RequestPlan<ReadInput, ReadResponse>> = []
  const buildPlans: Array<RequestPlan<BuildInput, BuildResponse>> = []
  const searchPlans: Array<RequestPlan<SearchInput, SearchResponse>> = []
  const updatePlans: Array<RequestPlan<UpdateInput, UpdateResponse>> = []
  const getPlans: Array<RequestPlan<GetInput, GetResponse>> = []
  const idleWaiters: Array<Deferred<void>> = []
  let pendingRequests = 0
  let cleanupAllowed = false

  function settleRequest(): void {
    pendingRequests -= 1
    if (pendingRequests === 0) {
      for (const waiter of idleWaiters.splice(0)) waiter.resolve(undefined)
    }
  }

  function track<T>(request: Promise<T>): Promise<T> {
    pendingRequests += 1
    return request.then(
      (value) => {
        settleRequest()
        return value
      },
      (reason: unknown) => {
        settleRequest()
        throw reason
      },
    )
  }

  function dispatch<Input, Response>(
    channel: string,
    input: Input,
    records: Input[],
    plans: Array<RequestPlan<Input, Response>>,
    fallback: (input: Input) => Response,
    fallbackBeforeCleanup = false,
  ): Promise<Response> {
    const snapshot = structuredClone(input)
    records.push(snapshot)
    const plan = plans.shift()
    if (plan) {
      plan.called.resolve(undefined)
      return track(Promise.resolve().then(() => plan.respond(snapshot)))
    }
    if (cleanupAllowed || fallbackBeforeCleanup) {
      return track(Promise.resolve(fallback(snapshot)))
    }
    unexpectedCalls.push(channel)
    return track(Promise.reject(unexpectedCall(channel)))
  }

  const api = {
    createTextSession(input: CreateInput): Promise<CreateResponse> {
      return dispatch(
        'createTextSession',
        input,
        calls.createTextSession,
        createPlans,
        (request) => createSuccess(
          String(request.resourceRef.resourceId) === RESOURCE_N2.resourceId ? SESSION_N2 : SESSION_N1,
        ),
      )
    },
    closeTextSession(input: CloseSessionInput): Promise<CloseSessionResponse> {
      return dispatch(
        'closeTextSession',
        input,
        calls.closeTextSession,
        closeSessionPlans,
        () => ({ ok: true }),
      )
    },
    closeTextCursor(input: CloseCursorInput): Promise<CloseCursorResponse> {
      return dispatch(
        'closeTextCursor',
        input,
        calls.closeTextCursor,
        closeCursorPlans,
        () => ({ ok: true }),
      )
    },
    cancelTextOperation(input: CancelInput): Promise<CancelResponse> {
      return dispatch(
        'cancelTextOperation',
        input,
        calls.cancelTextOperation,
        cancelPlans,
        () => ({ ok: true }),
        true,
      )
    },
    readTextChunk(input: ReadInput): Promise<ReadResponse> {
      return dispatch(
        'readTextChunk',
        input,
        calls.readTextChunk,
        readPlans,
        (request) => request.sessionId === SESSION_N2
          ? readPage(request, SESSION_N2, CURSOR_N2, PAGE_N2, 100, 200)
          : readPage(request, SESSION_N1, CURSOR_N1, PAGE_1, 100, 200),
      )
    },
    buildTextIndex(input: BuildInput): Promise<BuildResponse> {
      return dispatch(
        'buildTextIndex',
        input,
        calls.buildTextIndex,
        buildPlans,
        (request) => buildSuccess(request),
      )
    },
    searchText(input: SearchInput): Promise<SearchResponse> {
      return dispatch(
        'searchText',
        input,
        calls.searchText,
        searchPlans,
        (request) => ({
          ok: true,
          matches: [],
          truncated: false,
          operationId: request.operationId,
        }),
      )
    },
    updateNovelReadingState(input: UpdateInput): Promise<UpdateResponse> {
      return dispatch(
        'updateNovelReadingState',
        input,
        calls.updateNovelReadingState,
        updatePlans,
        () => updateSuccess(PAGE_1_STATE),
      )
    },
    getNovelReadingState(input: GetInput): Promise<GetResponse> {
      return dispatch(
        'getNovelReadingState',
        input,
        calls.getNovelReadingState,
        getPlans,
        () => getSuccess(INITIAL_STATE),
      )
    },
  } satisfies TextReadingApi

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })

  const harness: ExternalApiHarness = {
    calls,
    unexpectedCalls,
    respondToNextCreate: (responder) => createPlan(createPlans, responder),
    respondToNextCloseSession: (responder) => createPlan(closeSessionPlans, responder),
    respondToNextCloseCursor: (responder) => createPlan(closeCursorPlans, responder),
    respondToNextCancel: (responder) => createPlan(cancelPlans, responder),
    respondToNextRead: (responder) => createPlan(readPlans, responder),
    respondToNextBuild: (responder) => createPlan(buildPlans, responder),
    respondToNextSearch: (responder) => createPlan(searchPlans, responder),
    respondToNextUpdate: (responder) => createPlan(updatePlans, responder),
    respondToNextGet: (responder) => createPlan(getPlans, responder),
    allowCleanup() {
      cleanupAllowed = true
    },
    whenIdle() {
      if (pendingRequests === 0) return Promise.resolve()
      const idle = deferred<void>(undefined)
      idleWaiters.push(idle)
      return idle.promise
    },
    getPendingRequestCount() {
      return pendingRequests
    },
  }

  externalHarnesses.push(harness)
  return harness
}

function queueInitialOpen(
  api: ExternalApiHarness,
  fixture: ReaderSettingsFixture,
): InitialOpenSignals {
  const calls = [
    api.respondToNextGet(async () => getSuccess(INITIAL_STATE)),
    api.respondToNextCreate(async () => createSuccess(fixture.sessionId)),
    api.respondToNextBuild(async (input) => buildSuccess(input)),
    api.respondToNextRead(async (input) => readPage(
      input,
      fixture.sessionId,
      fixture.cursorId,
      fixture.firstPage,
      100,
      200,
    )),
  ]
  const initialSave = api.respondToNextUpdate(async () => updateSuccess(fixture.pageOneState))
  return { calls, initialSave }
}

function makeI18n(): ReturnType<typeof createI18n> {
  const instance = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': { reading: readingZhCN } },
  })
  const originalLocale = instance.global.locale.value
  localeRestorers.push(() => {
    instance.global.locale.value = originalLocale
  })
  return instance
}

async function mountReadyReader(
  resource: ReaderResource,
  sessionId: string,
  cursorId: string,
  firstPage: string,
): Promise<MountedReader> {
  const api = installExternalApi()
  const pageOneState = PAGE_1_STATE
  const opening = queueInitialOpen(api, { resource, sessionId, cursorId, firstPage, pageOneState })
  const i18n = makeI18n()
  const wrapper = mount(TextReader, {
    props: { resourceRef: { ...resource }, title: '退出接口测试', wordsPerPage: MAX_CHARS },
    global: { plugins: [i18n] },
  })
  const exitSurface = wrapper.vm
  if (!isReaderExitSurface(exitSurface)) {
    wrapper.unmount()
    throw new Error('TextReader public exit surface is incomplete')
  }
  const reader: MountedReader = {
    api,
    wrapper,
    exit: exitSurface,
    owner: { resource, sessionId, cursorId },
    attemptIds: [],
    unmounted: false,
  }
  mountedReaders.push(reader)

  await withinDeadline(Promise.all(opening.calls).then(() => undefined), 'initial reader API calls')
  await waitForReaderText(reader, firstPage)

  const primeId = 'prime-' + resource.resourceId
  const priming = beginPrepare(reader, primeId)
  await withinDeadline(opening.initialSave, 'initial page progress update request')
  const primeResult = await withinDeadline(priming.settlement, 'initial page progress flush')
  expect(primeResult).toStrictEqual({ status: 'fulfilled', value: { ok: true } })
  expect(reader.exit.abortExit(primeId)).toStrictEqual({ ok: true })

  await withinDeadline(api.whenIdle(), 'initial API request drain')
  await withinDeadline(flushPromises(), 'initial Vue promise drain')
  expectInitialOpenCalls(reader, resource, sessionId, cursorId, firstPage)
  expect(api.unexpectedCalls).toEqual([])
  return reader
}

function beginPrepare(reader: MountedReader, attemptId: string): Observed<ExitResult> {
  reader.attemptIds.push(attemptId)
  return observe(reader.exit.prepareExit(attemptId))
}

function beginCommit(reader: MountedReader, attemptId: string): Observed<ExitResult> {
  reader.attemptIds.push(attemptId)
  return observe(reader.exit.commitExit(attemptId))
}

async function waitForReaderText(reader: MountedReader, expectedText: string): Promise<void> {
  const hasText = () => {
    const page = reader.wrapper.find('.novel-text')
    return page.exists() && page.text().includes(expectedText)
  }
  if (hasText()) return

  let observer: MutationObserver | undefined
  const changed = new Promise<void>((resolve) => {
    observer = new MutationObserver(() => {
      if (hasText()) resolve()
    })
    observer.observe(reader.wrapper.element, {
      childList: true,
      subtree: true,
      characterData: true,
    })
  })
  try {
    await withinDeadline(changed, 'reader DOM text ' + expectedText.slice(0, 8))
  } finally {
    observer?.disconnect()
  }
}

function expectOperationId(operationId: string, resourceId: string): void {
  const prefix = 'rd-' + resourceId + '-'
  expect(operationId.startsWith(prefix)).toBe(true)
  const suffix = operationId.slice(prefix.length).split('-')
  expect(suffix).toHaveLength(2)
  expect(suffix[0]).toMatch(/^[0-9a-z]+$/)
  expect(suffix[1]).toMatch(/^[0-9]+$/)
}

function expectInitialOpenCalls(
  reader: MountedReader,
  resource: ReaderResource,
  sessionId: string,
  cursorId: string,
  firstPage: string,
): void {
  const { calls } = reader.api
  expect(calls.getNovelReadingState).toStrictEqual([{ resourceId: resource.resourceId }])
  expect(calls.createTextSession).toStrictEqual([{
    resourceRef: resource,
    encoding: 'utf-8',
  }])
  expect(calls.buildTextIndex).toHaveLength(1)
  expect(calls.buildTextIndex[0]).toMatchObject({ sessionId })
  expect(Object.keys(calls.buildTextIndex[0]).sort()).toStrictEqual(['operationId', 'sessionId'])
  expectOperationId(calls.buildTextIndex[0].operationId, resource.resourceId)
  expect(calls.readTextChunk).toHaveLength(1)
  expectOpenRead(calls.readTextChunk[0], sessionId, resource.resourceId)
  expect(calls.updateNovelReadingState).toStrictEqual([
    expectedUpdate(resource.resourceId, sessionId, 10, 1, 1, INITIAL_STATE),
  ])
  expect(calls.closeTextCursor).toEqual([])
  expect(calls.closeTextSession).toEqual([])
  expect(calls.searchText).toEqual([])
  expect(calls.cancelTextOperation).toEqual([])
  expect(reader.wrapper.find('.novel-text').text()).toContain(firstPage)
}

function expectOpenRead(input: ReadInput, sessionId: string, resourceId: string): void {
  expect(Object.keys(input).sort()).toStrictEqual([
    'charOffset',
    'maxChars',
    'operationId',
    'sessionId',
  ])
  expect(input.sessionId).toBe(sessionId)
  expect(input.charOffset).toBe(0)
  expect(input.maxChars).toBe(MAX_CHARS)
  expectOperationId(input.operationId, resourceId)
}

function expectNextRead(input: ReadInput, sessionId: string, cursorId: string, resourceId: string): void {
  expect(Object.keys(input).sort()).toStrictEqual([
    'cursorId',
    'maxChars',
    'operationId',
    'sessionId',
  ])
  expect(input.sessionId).toBe(sessionId)
  expect(input.cursorId).toBe(cursorId)
  expect(input.maxChars).toBe(MAX_CHARS)
  expectOperationId(input.operationId, resourceId)
}

function expectUpdates(api: ExternalApiHarness, updates: UpdateInput[]): void {
  expect(api.calls.updateNovelReadingState).toStrictEqual(updates)
}

async function commitAndClose(reader: MountedReader, attemptId: string): Promise<void> {
  const owner = reader.owner
  if (!owner) throw new Error('Expected an open reader owner before commit')

  const cursorGate = deferred<CloseCursorResponse>({ ok: true })
  const sessionGate = deferred<CloseSessionResponse>({ ok: true })
  const cursorCalled = reader.api.respondToNextCloseCursor(async () => cursorGate.promise)
  const sessionCalled = reader.api.respondToNextCloseSession(async () => sessionGate.promise)
  const cursorCallsBefore = reader.api.calls.closeTextCursor.length
  const sessionCallsBefore = reader.api.calls.closeTextSession.length
  const updatesBefore = reader.api.calls.updateNovelReadingState.length
  const committing = beginCommit(reader, attemptId)

  await withinDeadline(cursorCalled, 'commit cursor close request')
  expect(reader.api.calls.closeTextCursor).toHaveLength(cursorCallsBefore + 1)
  expect(reader.api.calls.closeTextCursor[cursorCallsBefore]).toStrictEqual({
    sessionId: owner.sessionId,
    cursorId: owner.cursorId,
  })
  expect(reader.api.calls.closeTextSession).toHaveLength(sessionCallsBefore)
  expect(committing.isSettled()).toBe(false)

  cursorGate.resolve({ ok: true })
  await withinDeadline(sessionCalled, 'commit session close request')
  expect(reader.api.calls.closeTextSession).toHaveLength(sessionCallsBefore + 1)
  expect(reader.api.calls.closeTextSession[sessionCallsBefore]).toStrictEqual({
    sessionId: owner.sessionId,
  })
  expect(committing.isSettled()).toBe(false)

  sessionGate.resolve({ ok: true })
  const result = await withinDeadline(committing.settlement, 'commit completion')
  expect(result).toStrictEqual({ status: 'fulfilled', value: { ok: true } })
  expect(reader.api.calls.updateNovelReadingState).toHaveLength(updatesBefore)
  reader.owner = null
}

async function unmountReader(reader: MountedReader): Promise<void> {
  if (reader.unmounted) return
  const owner = reader.owner
  const cursorCallsBefore = reader.api.calls.closeTextCursor.length
  const sessionCallsBefore = reader.api.calls.closeTextSession.length
  let cursorCalled: Promise<void> | undefined
  let sessionCalled: Promise<void> | undefined

  if (owner) {
    cursorCalled = reader.api.respondToNextCloseCursor(async () => ({ ok: true }))
    sessionCalled = reader.api.respondToNextCloseSession(async () => ({ ok: true }))
  }
  reader.api.allowCleanup()
  reader.wrapper.unmount()
  reader.unmounted = true

  if (owner && cursorCalled && sessionCalled) {
    await withinDeadline(cursorCalled, 'unmount cursor close request')
    await withinDeadline(sessionCalled, 'unmount session close request')
    expect(reader.api.calls.closeTextCursor).toStrictEqual([
      ...reader.api.calls.closeTextCursor.slice(0, cursorCallsBefore),
      { sessionId: owner.sessionId, cursorId: owner.cursorId },
    ])
    expect(reader.api.calls.closeTextSession).toStrictEqual([
      ...reader.api.calls.closeTextSession.slice(0, sessionCallsBefore),
      { sessionId: owner.sessionId },
    ])
  }

  await withinDeadline(flushPromises(), 'unmount Vue promise drain')
  await withinDeadline(reader.api.whenIdle(), 'unmount external API drain')
  await withinDeadline(flushPromises(), 'unmount final promise drain')
  await withinDeadline(reader.api.whenIdle(), 'unmount final API drain')
  expect(reader.api.getPendingRequestCount()).toBe(0)
  if (!owner) {
    expect(reader.api.calls.closeTextCursor).toHaveLength(cursorCallsBefore)
    expect(reader.api.calls.closeTextSession).toHaveLength(sessionCallsBefore)
  }
}

function localStorageEntries(): Array<{ key: string; value: string }> {
  const entries: Array<{ key: string; value: string }> = []
  const storage = window.localStorage
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key !== null) entries.push({ key, value: storage.getItem(key) ?? '' })
  }
  return entries
}

function restoreLocalStorage(entries: Array<{ key: string; value: string }>): void {
  const storage = window.localStorage
  for (const entry of localStorageEntries()) storage.removeItem(entry.key)
  for (const entry of entries) storage.setItem(entry.key, entry.value)
}

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (originalElectronApiDescriptor?.configurable === false) {
    throw new Error('window.electronAPI cannot be safely replaced by this fixture')
  }
  originalStorageEntries = localStorageEntries()
  mountedReaders = []
  externalHarnesses = []
  deferredReleases = []
  deferredSettledChecks = []
  observedSettlements = []
  observedSettledChecks = []
  localeRestorers = []
  settingsLoadCount = 0
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => {
    settingsLoadCount += 1
    return {}
  })
})

afterEach(async () => {
  try {
    for (const release of deferredReleases) release()
    for (const api of externalHarnesses) api.allowCleanup()
    await withinDeadline(
      Promise.all(observedSettlements).then(() => undefined),
      'owned public operation settlements',
    )

    for (const reader of mountedReaders) {
      for (const attemptId of reader.attemptIds) reader.exit.abortExit(attemptId)
      if (!reader.unmounted) {
        reader.wrapper.unmount()
        reader.unmounted = true
      }
    }

    await withinDeadline(flushPromises(), 'owned post-unmount promise drain')
    await withinDeadline(
      Promise.all(externalHarnesses.map((api) => api.whenIdle())).then(() => undefined),
      'owned external API request drain',
    )
    await withinDeadline(flushPromises(), 'owned final microtask drain')
    await withinDeadline(
      Promise.all(externalHarnesses.map((api) => api.whenIdle())).then(() => undefined),
      'owned final external API drain',
    )

    expect(deferredSettledChecks.map((isSettled) => isSettled())).toEqual(
      deferredSettledChecks.map(() => true),
    )
    expect(observedSettledChecks.map((isSettled) => isSettled())).toEqual(
      observedSettledChecks.map(() => true),
    )
    expect(externalHarnesses.map((api) => api.getPendingRequestCount())).toEqual(
      externalHarnesses.map(() => 0),
    )
    expect(externalHarnesses.flatMap((api) => api.unexpectedCalls)).toEqual([])
  } finally {
    for (const restoreLocale of localeRestorers) restoreLocale()
    restoreLocalStorage(originalStorageEntries)
    vi.restoreAllMocks()
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
    originalElectronApiDescriptor = undefined
  }
})

describe('TextReader public exit handoff surface', () => {
  it('keeps a held next-page read and save pending, shares preparation, and commits the current owner once', async () => {
    const reader = await mountReadyReader(RESOURCE_N1, SESSION_N1, CURSOR_N1, PAGE_1)
    const readGate = deferred<ReadResponse>(
      readPage(
        { sessionId: SESSION_N1, operationId: 'cleanup-read' },
        SESSION_N1,
        CURSOR_N1,
        PAGE_2,
        200,
        300,
      ),
    )
    const updateGate = deferred<UpdateResponse>(updateSuccess(PAGE_2_STATE))
    const readCalled = reader.api.respondToNextRead(async () => readGate.promise)
    const updateCalled = reader.api.respondToNextUpdate(async () => updateGate.promise)

    expect(reader.wrapper.findAll('.btn-nav')).toHaveLength(2)
    await reader.wrapper.findAll('.btn-nav')[1].trigger('click')
    await withinDeadline(readCalled, 'real next button read request')
    expectNextRead(reader.api.calls.readTextChunk[1], SESSION_N1, CURSOR_N1, RESOURCE_N1.resourceId)

    const attemptId = 'exit-held-next-read'
    reader.attemptIds.push(attemptId)
    const preparingPromise = reader.exit.prepareExit(attemptId)
    const samePreparingPromise = reader.exit.prepareExit(attemptId)
    expect(samePreparingPromise).toBe(preparingPromise)
    const preparing = observe(preparingPromise)
    const competing = observe(reader.exit.prepareExit('exit-competing'))
    const competingResult = await withinDeadline(competing.settlement, 'competing attempt result')
    expect(competingResult).toStrictEqual({
      status: 'fulfilled',
      value: { ok: false, code: 'EXIT_ATTEMPT_BUSY' },
    })
    expect(preparing.isSettled()).toBe(false)
    expectUpdates(reader.api, [
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
    ])
    expect(reader.api.calls.createTextSession).toHaveLength(1)

    readGate.resolve(readPage(
      reader.api.calls.readTextChunk[1],
      SESSION_N1,
      CURSOR_N1,
      PAGE_2,
      200,
      300,
    ))
    await waitForReaderText(reader, PAGE_2)
    await withinDeadline(updateCalled, 'next-page progress update request')
    expectUpdates(reader.api, [
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 20, 2, 2, PAGE_1_STATE),
    ])
    expect(preparing.isSettled()).toBe(false)
    expect(reader.wrapper.find('.novel-text').text()).toContain(PAGE_2)

    updateGate.resolve(updateSuccess(PAGE_2_STATE))
    const preparedResult = await withinDeadline(preparing.settlement, 'save-confirmed preparation')
    expect(preparedResult).toStrictEqual({ status: 'fulfilled', value: { ok: true } })
    expect(reader.wrapper.find('.novel-text').text()).toContain(PAGE_2)

    await commitAndClose(reader, attemptId)
    expect(reader.api.calls.createTextSession).toHaveLength(1)
    expectUpdates(reader.api, [
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 20, 2, 2, PAGE_1_STATE),
    ])
    expect(reader.api.unexpectedCalls).toEqual([])
    await unmountReader(reader)
  })

  it('retires failed leases on false and rejected saves, then succeeds through a new real save and lease', async () => {
    for (const failure of ['false', 'reject'] as const) {
      const reader = await mountReadyReader(RESOURCE_N1, SESSION_N1, CURSOR_N1, PAGE_1)
      const failedReadGate = deferred<ReadResponse>(
        readPage(
          { sessionId: SESSION_N1, operationId: 'cleanup-failed-read' },
          SESSION_N1,
          CURSOR_N1,
          PAGE_2,
          200,
          300,
        ),
      )
      const failedUpdateGate = deferred<UpdateResponse>(updateSuccess(PAGE_2_STATE))
      const failedReadCalled = reader.api.respondToNextRead(async () => failedReadGate.promise)
      const failedUpdateCalled = reader.api.respondToNextUpdate(async () => failedUpdateGate.promise)

      await reader.wrapper.findAll('.btn-nav')[1].trigger('click')
      await withinDeadline(failedReadCalled, 'failing next-page read request')
      const failedAttemptId = 'exit-save-' + failure
      const failedPreparation = beginPrepare(reader, failedAttemptId)
      failedReadGate.resolve(readPage(
        reader.api.calls.readTextChunk[1],
        SESSION_N1,
        CURSOR_N1,
        PAGE_2,
        200,
        300,
      ))
      await waitForReaderText(reader, PAGE_2)
      await withinDeadline(failedUpdateCalled, 'failing save request')
      expect(failedPreparation.isSettled()).toBe(false)
      if (failure === 'false') {
        failedUpdateGate.resolve({ ok: false, code: 'SAVE_FAILED' })
      } else {
        failedUpdateGate.reject(new Error('synthetic external rejection'))
      }

      const failureResult = await withinDeadline(failedPreparation.settlement, 'failed save preparation')
      expect(failureResult).toStrictEqual({
        status: 'fulfilled',
        value: { ok: false, code: 'SAVE_FAILED' },
      })
      expect(reader.wrapper.find('.novel-text').text()).toContain(PAGE_2)
      expectUpdates(reader.api, [
        expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
        expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 20, 2, 2, PAGE_1_STATE),
      ])
      expect(await withinDeadline(
        observe(reader.exit.prepareExit(failedAttemptId)).settlement,
        'retired prepare id',
      )).toStrictEqual({
        status: 'fulfilled',
        value: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
      })
      expect(await withinDeadline(
        observe(reader.exit.commitExit(failedAttemptId)).settlement,
        'retired commit id',
      )).toStrictEqual({
        status: 'fulfilled',
        value: { ok: false, code: 'STALE_EXIT_ATTEMPT' },
      })

      const retryReadGate = deferred<ReadResponse>(
        readPage(
          { sessionId: SESSION_N1, operationId: 'cleanup-retry-read' },
          SESSION_N1,
          CURSOR_N1,
          PAGE_3,
          300,
          400,
        ),
      )
      const retryUpdateGate = deferred<UpdateResponse>(updateSuccess(PAGE_3_STATE))
      const retryReadCalled = reader.api.respondToNextRead(async () => retryReadGate.promise)
      const retryUpdateCalled = reader.api.respondToNextUpdate(async () => retryUpdateGate.promise)
      await reader.wrapper.findAll('.btn-nav')[1].trigger('click')
      await withinDeadline(retryReadCalled, 'retry next-page read request')
      const retryAttemptId = 'exit-save-retry-' + failure
      const retryPreparation = beginPrepare(reader, retryAttemptId)
      retryReadGate.resolve(readPage(
        reader.api.calls.readTextChunk[2],
        SESSION_N1,
        CURSOR_N1,
        PAGE_3,
        300,
        400,
      ))
      await waitForReaderText(reader, PAGE_3)
      await withinDeadline(retryUpdateCalled, 'retry save request')
      expect(retryPreparation.isSettled()).toBe(false)
      expectUpdates(reader.api, [
        expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
        expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 20, 2, 2, PAGE_1_STATE),
        expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 30, 3, 3, PAGE_1_STATE),
      ])
      retryUpdateGate.resolve(updateSuccess(PAGE_3_STATE))
      expect(await withinDeadline(retryPreparation.settlement, 'replacement lease preparation'))
        .toStrictEqual({ status: 'fulfilled', value: { ok: true } })
      expect(reader.wrapper.find('.novel-text').text()).toContain(PAGE_3)

      await commitAndClose(reader, retryAttemptId)
      expect(reader.api.calls.createTextSession).toHaveLength(1)
      expect(reader.api.unexpectedCalls).toEqual([])
      await unmountReader(reader)
    }
  })

  it('waits for the admitted original read after abort and only prepares the replacement lease', async () => {
    const reader = await mountReadyReader(RESOURCE_N1, SESSION_N1, CURSOR_N1, PAGE_1)
    const readGate = deferred<ReadResponse>(
      readPage(
        { sessionId: SESSION_N1, operationId: 'cleanup-abort-read' },
        SESSION_N1,
        CURSOR_N1,
        PAGE_2,
        200,
        300,
      ),
    )
    const updateGate = deferred<UpdateResponse>(updateSuccess(PAGE_2_STATE))
    const readCalled = reader.api.respondToNextRead(async () => readGate.promise)
    const updateCalled = reader.api.respondToNextUpdate(async () => updateGate.promise)

    await reader.wrapper.findAll('.btn-nav')[1].trigger('click')
    await withinDeadline(readCalled, 'held original read request')
    const cancellationCount = reader.api.calls.cancelTextOperation.length

    const oldAttemptId = 'exit-aborted-original'
    const oldPreparation = beginPrepare(reader, oldAttemptId)
    expect(reader.exit.abortExit(oldAttemptId)).toStrictEqual({ ok: true })
    expect(reader.api.calls.cancelTextOperation).toHaveLength(cancellationCount)
    expect(readGate.isSettled()).toBe(false)

    const replacementAttemptId = 'exit-after-abort'
    const replacementPreparation = beginPrepare(reader, replacementAttemptId)
    expect(oldPreparation.isSettled()).toBe(false)
    expect(replacementPreparation.isSettled()).toBe(false)
    expect(reader.api.calls.readTextChunk).toHaveLength(2)
    expectUpdates(reader.api, [
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
    ])

    readGate.resolve(readPage(
      reader.api.calls.readTextChunk[1],
      SESSION_N1,
      CURSOR_N1,
      PAGE_2,
      200,
      300,
    ))
    await waitForReaderText(reader, PAGE_2)
    expect(await withinDeadline(oldPreparation.settlement, 'aborted original prepare completion'))
      .toStrictEqual({
        status: 'fulfilled',
        value: { ok: false, code: 'EXIT_PREPARE_CANCELLED' },
      })
    await withinDeadline(updateCalled, 'replacement preparation save request')
    expect(replacementPreparation.isSettled()).toBe(false)
    expect(reader.api.calls.readTextChunk).toHaveLength(2)
    expect(reader.api.calls.cancelTextOperation).toHaveLength(cancellationCount)
    expectUpdates(reader.api, [
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 20, 2, 2, PAGE_1_STATE),
    ])

    updateGate.resolve(updateSuccess(PAGE_2_STATE))
    expect(await withinDeadline(
      replacementPreparation.settlement,
      'replacement lease save confirmation',
    )).toStrictEqual({ status: 'fulfilled', value: { ok: true } })
    expect(reader.wrapper.find('.novel-text').text()).toContain(PAGE_2)
    expect(reader.api.calls.createTextSession).toHaveLength(1)
    expect(reader.api.unexpectedCalls).toEqual([])

    expect(reader.exit.abortExit(replacementAttemptId)).toStrictEqual({ ok: true })
    await unmountReader(reader)
  })

  it('captures the real n1 to n2 props switch and commits only the current n2 owner', async () => {
    const reader = await mountReadyReader(RESOURCE_N1, SESSION_N1, CURSOR_N1, PAGE_1)
    const createGate = deferred<CreateResponse>(createSuccess(SESSION_N2))
    const buildGate = deferred<BuildResponse>(buildSuccess({
      sessionId: SESSION_N2,
      operationId: 'cleanup-index-n2',
    }))
    const readGate = deferred<ReadResponse>(
      readPage(
        { sessionId: SESSION_N2, operationId: 'cleanup-open-n2' },
        SESSION_N2,
        CURSOR_N2,
        PAGE_N2,
        100,
        200,
      ),
    )
    const updateGate = deferred<UpdateResponse>(updateSuccess(PAGE_1_STATE))

    const oldCursorClosed = reader.api.respondToNextCloseCursor(async () => ({ ok: true }))
    const oldSessionClosed = reader.api.respondToNextCloseSession(async () => ({ ok: true }))
    const n2StateLoaded = reader.api.respondToNextGet(async () => getSuccess(INITIAL_STATE))
    const n2CreateCalled = reader.api.respondToNextCreate(async () => createGate.promise)
    const n2BuildCalled = reader.api.respondToNextBuild(async () => buildGate.promise)
    const n2ReadCalled = reader.api.respondToNextRead(async () => readGate.promise)
    const n2UpdateCalled = reader.api.respondToNextUpdate(async () => updateGate.promise)

    await reader.wrapper.setProps({ resourceRef: { ...RESOURCE_N2 } })
    await withinDeadline(oldCursorClosed, 'n1 cursor close during the real props switch')
    await withinDeadline(oldSessionClosed, 'n1 session close during the real props switch')
    await withinDeadline(n2StateLoaded, 'n2 state request')
    await withinDeadline(n2CreateCalled, 'n2 session create request')
    expect(reader.api.calls.closeTextCursor).toStrictEqual([
      { sessionId: SESSION_N1, cursorId: CURSOR_N1 },
    ])
    expect(reader.api.calls.closeTextSession).toStrictEqual([{ sessionId: SESSION_N1 }])
    expect(reader.api.calls.getNovelReadingState).toStrictEqual([
      { resourceId: RESOURCE_N1.resourceId },
      { resourceId: RESOURCE_N2.resourceId },
    ])
    expect(reader.api.calls.createTextSession).toStrictEqual([
      { resourceRef: RESOURCE_N1, encoding: 'utf-8' },
      { resourceRef: RESOURCE_N2, encoding: 'utf-8' },
    ])

    const attemptId = 'exit-current-n2'
    const preparing = beginPrepare(reader, attemptId)
    expect(preparing.isSettled()).toBe(false)
    expect(reader.api.calls.buildTextIndex).toHaveLength(1)
    expect(reader.api.calls.readTextChunk).toHaveLength(1)
    expectUpdates(reader.api, [
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
    ])

    createGate.resolve(createSuccess(SESSION_N2))
    reader.owner = { resource: RESOURCE_N2, sessionId: SESSION_N2, cursorId: CURSOR_N2 }
    await withinDeadline(n2BuildCalled, 'n2 index build request')
    expect(reader.api.calls.buildTextIndex).toHaveLength(2)
    expect(reader.api.calls.buildTextIndex[1]).toMatchObject({ sessionId: SESSION_N2 })
    expect(Object.keys(reader.api.calls.buildTextIndex[1]).sort()).toStrictEqual([
      'operationId',
      'sessionId',
    ])
    expectOperationId(reader.api.calls.buildTextIndex[1].operationId, RESOURCE_N2.resourceId)
    expect(preparing.isSettled()).toBe(false)

    buildGate.resolve(buildSuccess(reader.api.calls.buildTextIndex[1]))
    await withinDeadline(n2ReadCalled, 'n2 first chunk request')
    expect(reader.api.calls.readTextChunk).toHaveLength(2)
    expectOpenRead(reader.api.calls.readTextChunk[1], SESSION_N2, RESOURCE_N2.resourceId)
    expect(preparing.isSettled()).toBe(false)

    readGate.resolve(readPage(
      reader.api.calls.readTextChunk[1],
      SESSION_N2,
      CURSOR_N2,
      PAGE_N2,
      100,
      200,
    ))
    await waitForReaderText(reader, PAGE_N2)
    await withinDeadline(n2UpdateCalled, 'n2 state update request')
    expect(preparing.isSettled()).toBe(false)
    expect(reader.api.calls.createTextSession).toHaveLength(2)
    expect(reader.api.calls.closeTextSession).toStrictEqual([{ sessionId: SESSION_N1 }])
    expectUpdates(reader.api, [
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
      expectedUpdate(RESOURCE_N2.resourceId, SESSION_N2, 10, 1, 2, INITIAL_STATE),
    ])

    const storageBeforeExit = localStorageEntries()
    const settingsReadsBeforeExit = settingsLoadCount
    expect(reader.wrapper.find('.novel-text').text()).toContain(PAGE_N2)
    updateGate.resolve(updateSuccess(PAGE_1_STATE))
    expect(await withinDeadline(preparing.settlement, 'n2 update-confirmed preparation'))
      .toStrictEqual({ status: 'fulfilled', value: { ok: true } })
    expect(reader.wrapper.find('.novel-text').text()).toContain(PAGE_N2)

    await commitAndClose(reader, attemptId)
    expect(reader.api.calls.createTextSession).toHaveLength(2)
    expectUpdates(reader.api, [
      expectedUpdate(RESOURCE_N1.resourceId, SESSION_N1, 10, 1, 1, INITIAL_STATE),
      expectedUpdate(RESOURCE_N2.resourceId, SESSION_N2, 10, 1, 2, INITIAL_STATE),
    ])
    expect(reader.api.calls.closeTextCursor).toStrictEqual([
      { sessionId: SESSION_N1, cursorId: CURSOR_N1 },
      { sessionId: SESSION_N2, cursorId: CURSOR_N2 },
    ])
    expect(reader.api.calls.closeTextSession).toStrictEqual([
      { sessionId: SESSION_N1 },
      { sessionId: SESSION_N2 },
    ])
    expect(settingsLoadCount).toBe(settingsReadsBeforeExit)
    expect(localStorageEntries()).toStrictEqual(storageBeforeExit)
    expect(reader.api.unexpectedCalls).toEqual([])
    await unmountReader(reader)
  })
})

