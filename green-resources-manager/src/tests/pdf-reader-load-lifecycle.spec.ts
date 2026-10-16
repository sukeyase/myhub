import { afterEach, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import * as pdfjsLib from 'pdfjs-dist'
import PdfReader from '../components/PdfReader.vue'

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: vi.fn(),
}))

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: 'pdf-worker-test-url',
}))

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: Error): void
  isSettled(): boolean
}

interface PdfDocumentDouble {
  numPages: number
  getPage: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
}

interface LoadingTaskDouble {
  promise: Promise<PdfDocumentDouble>
  destroy: ReturnType<typeof vi.fn>
  onProgress?: unknown
  deferred: Deferred<PdfDocumentDouble>
}

interface SyntheticPdfFile {
  dataUrl: string
  bytes: Uint8Array
}

interface ReaderHarness {
  readFileAsDataUrl: ReturnType<typeof vi.fn>
  fetchMock: ReturnType<typeof vi.fn>
  documentInputs: unknown[]
}

const getDocumentMock = vi.mocked(pdfjsLib.getDocument)

let activeWrapper: VueWrapper | undefined
let restoreElectronApi: (() => void) | undefined
let loadingTasks: LoadingTaskDouble[] = []

function deferred<T>(): Deferred<T> {
  let settleResolve!: (value: T | PromiseLike<T>) => void
  let settleReject!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    settleResolve = resolve
    settleReject = reject
  })

  // Keep an intentionally released request from becoming an unhandled rejection if setup fails early.
  void promise.catch(() => undefined)

  return {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      settleResolve(value)
    },
    reject(reason) {
      if (settled) return
      settled = true
      settleReject(reason)
    },
    isSettled: () => settled,
  }
}

function createLoadingTask(pending: Deferred<PdfDocumentDouble>): LoadingTaskDouble {
  const task: LoadingTaskDouble = {
    promise: pending.promise,
    destroy: vi.fn(async () => undefined),
    deferred: pending,
  }
  loadingTasks.push(task)
  return task
}

function createPdfDocument(numPages: number): PdfDocumentDouble {
  const page = {
    getViewport: vi.fn(({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
    })),
    render: vi.fn(() => ({ promise: Promise.resolve() })),
  }

  return {
    numPages,
    getPage: vi.fn(async (_pageNumber: number) => page),
    destroy: vi.fn(async () => undefined),
  }
}

function syntheticPdfFile(label: 'A' | 'B' | 'C'): SyntheticPdfFile {
  const base64ByLabel = {
    A: 'JVBERi1B',
    B: 'JVBERi1C',
    C: 'JVBERi1D',
  }

  return {
    dataUrl: 'data:application/pdf;base64,' + base64ByLabel[label],
    bytes: new TextEncoder().encode('%PDF-' + label),
  }
}

function installReaderHarness(
  filesByPath: Map<string, SyntheticPdfFile>,
  tasks: LoadingTaskDouble[],
): ReaderHarness {
  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const readFileAsDataUrl = vi.fn(async (filePath: string): Promise<string | null> => {
    const file = filesByPath.get(filePath)
    if (!file) throw new Error('Unexpected synthetic PDF path: ' + filePath)
    return file.dataUrl
  })
  const api = { readFileAsDataUrl }

  if (previousElectronApi && !previousElectronApi.configurable) {
    if (!('value' in previousElectronApi) || !previousElectronApi.writable) {
      throw new Error('The existing electronAPI property cannot be safely stubbed')
    }
    Object.defineProperty(window, 'electronAPI', { value: api })
  } else {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: previousElectronApi?.enumerable ?? true,
      writable: true,
      value: api,
    })
  }

  restoreElectronApi = () => {
    if (previousElectronApi) {
      Object.defineProperty(window, 'electronAPI', previousElectronApi)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  }

  const fetchMock = vi.fn(async (input: unknown): Promise<Response> => {
    const requestedUrl = String(input)
    const file = [...filesByPath.values()].find(candidate => candidate.dataUrl === requestedUrl)
    if (!file) throw new Error('Unexpected synthetic PDF data URL: ' + requestedUrl)

    const bytes = file.bytes.slice()
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      arrayBuffer: async () => bytes.buffer as ArrayBuffer,
    } as Response
  })
  vi.stubGlobal('fetch', fetchMock)

  const documentInputs: unknown[] = []
  let taskIndex = 0
  getDocumentMock.mockImplementation((input) => {
    documentInputs.push(input)
    const task = tasks[taskIndex]
    taskIndex += 1
    if (!task) throw new Error('Unexpected PDF.js loading task request')
    return task as unknown as ReturnType<typeof pdfjsLib.getDocument>
  })

  return { readFileAsDataUrl, fetchMock, documentInputs }
}

function installCanvasContext(): void {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as any,
  )
}

function mountReader(filePath: string, initialPage = 1): VueWrapper {
  const wrapper = mount(PdfReader, {
    props: { filePath, initialPage, initialScale: 1 },
    global: { stubs: { AppIcon: true } },
  })
  activeWrapper = wrapper
  return wrapper
}

async function advanceReaderStartup(): Promise<void> {
  // PdfReader has two existing waits: 100 ms for worker setup and 50 ms before reading the file.
  await vi.advanceTimersByTimeAsync(150)
  await flushMicrotasks()
}

async function flushMicrotasks(): Promise<void> {
  for (let pass = 0; pass < 8; pass += 1) {
    await Promise.resolve()
    await nextTick()
  }
}

function getPdfDataFromInput(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || !('data' in input)) {
    throw new Error('PDF.js request did not contain its data payload')
  }
  return (input as { data: unknown }).data
}

function bytesFromPdfData(data: unknown): number[] {
  if (data instanceof ArrayBuffer) return Array.from(new Uint8Array(data))
  if (ArrayBuffer.isView(data)) {
    return Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  }
  throw new Error('PDF.js request data was not an ArrayBuffer or typed-array view')
}

afterEach(async () => {
  // Advance only the reader's bounded startup delay, then unmount and settle any owned deferreds.
  await vi.advanceTimersByTimeAsync(150)
  activeWrapper?.unmount()
  activeWrapper = undefined

  for (const task of loadingTasks) {
    if (!task.deferred.isSettled()) {
      task.deferred.reject(new Error('Released pending synthetic PDF load during test cleanup'))
    }
  }
  await flushMicrotasks()

  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  restoreElectronApi?.()
  restoreElectronApi = undefined
  getDocumentMock.mockReset()
  loadingTasks = []
})

it('keeps the newer file when an older PDF load resolves later', async () => {
  vi.useFakeTimers()
  installCanvasContext()

  const pathA = '/synthetic/A.pdf'
  const pathB = '/synthetic/B.pdf'
  const fileA = syntheticPdfFile('A')
  const fileB = syntheticPdfFile('B')
  const pendingA = deferred<PdfDocumentDouble>()
  const pendingB = deferred<PdfDocumentDouble>()
  const taskA = createLoadingTask(pendingA)
  const taskB = createLoadingTask(pendingB)
  const harness = installReaderHarness(
    new Map([[pathA, fileA], [pathB, fileB]]),
    [taskA, taskB],
  )
  const wrapper = mountReader(pathA)

  await advanceReaderStartup()
  expect(harness.readFileAsDataUrl.mock.calls.map(([path]) => path)).toEqual([pathA])
  expect(getDocumentMock).toHaveBeenCalledTimes(1)

  await wrapper.setProps({ filePath: pathB })
  await advanceReaderStartup()
  expect(harness.readFileAsDataUrl.mock.calls.map(([path]) => path)).toEqual([pathA, pathB])
  expect(getDocumentMock).toHaveBeenCalledTimes(2)
  expect(harness.fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
    fileA.dataUrl,
    fileB.dataUrl,
  ])
  expect(harness.documentInputs.map(getPdfDataFromInput).map(bytesFromPdfData)).toEqual([
    Array.from(fileA.bytes),
    Array.from(fileB.bytes),
  ])

  pendingB.resolve(createPdfDocument(7))
  await flushMicrotasks()
  expect(wrapper.get('.page-info').text()).toContain('第 1 / 7 页')

  pendingA.resolve(createPdfDocument(3))
  await flushMicrotasks()
  expect(wrapper.get('.page-info').text()).toContain('第 1 / 7 页')
  expect(wrapper.find('.error-content').exists()).toBe(false)
})

it('does not let an older PDF rejection replace the newer document state', async () => {
  vi.useFakeTimers()
  installCanvasContext()

  const pathA = '/synthetic/A.pdf'
  const pathB = '/synthetic/B.pdf'
  const fileA = syntheticPdfFile('A')
  const fileB = syntheticPdfFile('B')
  const pendingA = deferred<PdfDocumentDouble>()
  const pendingB = deferred<PdfDocumentDouble>()
  const taskA = createLoadingTask(pendingA)
  const taskB = createLoadingTask(pendingB)
  const harness = installReaderHarness(
    new Map([
      [pathA, fileA],
      [pathB, fileB],
    ]),
    [taskA, taskB],
  )
  const wrapper = mountReader(pathA)

  await advanceReaderStartup()
  expect(harness.readFileAsDataUrl.mock.calls.map(([path]) => path)).toEqual([pathA])
  expect(getDocumentMock).toHaveBeenCalledTimes(1)

  await wrapper.setProps({ filePath: pathB })
  await advanceReaderStartup()
  expect(harness.readFileAsDataUrl.mock.calls.map(([path]) => path)).toEqual([pathA, pathB])
  expect(getDocumentMock).toHaveBeenCalledTimes(2)
  expect(harness.fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
    fileA.dataUrl,
    fileB.dataUrl,
  ])
  expect(harness.documentInputs.map(getPdfDataFromInput).map(bytesFromPdfData)).toEqual([
    Array.from(fileA.bytes),
    Array.from(fileB.bytes),
  ])

  pendingB.resolve(createPdfDocument(7))
  await flushMicrotasks()
  expect(wrapper.get('.page-info').text()).toContain('第 1 / 7 页')

  pendingA.reject(new Error('synthetic older PDF failure'))
  await flushMicrotasks()
  expect(wrapper.get('.page-info').text()).toContain('第 1 / 7 页')
  expect(wrapper.find('.error-content').exists()).toBe(false)
  expect(wrapper.find('.loading-content').exists()).toBe(false)
  expect(wrapper.find('.pdf-pages').exists()).toBe(true)
})

it('destroys the owned loading task and ignores a late completion after unmount', async () => {
  vi.useFakeTimers()
  installCanvasContext()

  const filePath = '/synthetic/A.pdf'
  const pendingLoad = deferred<PdfDocumentDouble>()
  const loadingTask = createLoadingTask(pendingLoad)
  const harness = installReaderHarness(
    new Map([[filePath, syntheticPdfFile('A')]]),
    [loadingTask],
  )
  const wrapper = mountReader(filePath)

  await advanceReaderStartup()
  expect(harness.readFileAsDataUrl.mock.calls.map(([path]) => path)).toEqual([filePath])
  expect(getDocumentMock).toHaveBeenCalledTimes(1)

  wrapper.unmount()
  activeWrapper = undefined
  const destroyCallsAtUnmount = loadingTask.destroy.mock.calls.length
  const lateDocument = createPdfDocument(2)
  pendingLoad.resolve(lateDocument)
  await flushMicrotasks()

  const pageRequestsAfterLateCompletion = lateDocument.getPage.mock.calls.length
  const pageEventsAfterUnmount = wrapper.emitted('page-changed')
  const scaleEventsAfterUnmount = wrapper.emitted('scale-changed')
  expect(destroyCallsAtUnmount).toBe(1)
  expect(pageRequestsAfterLateCompletion).toBe(0)
  expect(pageEventsAfterUnmount).toBeUndefined()
  expect(scaleEventsAfterUnmount).toBeUndefined()
})

it('keeps public page navigation and zoom events working for a loaded document', async () => {
  vi.useFakeTimers()
  installCanvasContext()

  const filePath = '/synthetic/C.pdf'
  const document = createPdfDocument(3)
  const alreadyLoaded = deferred<PdfDocumentDouble>()
  alreadyLoaded.resolve(document)
  const task = createLoadingTask(alreadyLoaded)
  const harness = installReaderHarness(
    new Map([[filePath, syntheticPdfFile('C')]]),
    [task],
  )
  const wrapper = mountReader(filePath)

  await advanceReaderStartup()
  expect(harness.readFileAsDataUrl.mock.calls.map(([path]) => path)).toEqual([filePath])
  expect(getDocumentMock).toHaveBeenCalledTimes(1)
  expect(wrapper.get('.page-info').text()).toContain('第 1 / 3 页')

  const content = wrapper.get('.pdf-content').element as HTMLDivElement
  Object.defineProperty(content, 'scrollTo', { configurable: true, value: vi.fn() })

  await wrapper.get('button.btn-nav[title="下一页"]').trigger('click')
  await flushMicrotasks()
  expect(wrapper.get('.page-info').text()).toContain('第 2 / 3 页')

  await wrapper.get('button.btn-nav[title="上一页"]').trigger('click')
  await flushMicrotasks()
  expect(wrapper.get('.page-info').text()).toContain('第 1 / 3 页')

  await wrapper.get('button.btn-toolbar[title="放大"]').trigger('click')
  await flushMicrotasks()
  expect(wrapper.get('.zoom-info').text()).toBe('125%')

  await wrapper.get('button.btn-toolbar[title="缩小"]').trigger('click')
  await flushMicrotasks()
  expect(wrapper.get('.zoom-info').text()).toBe('100%')
  expect(wrapper.emitted('page-changed')).toEqual([[2], [1]])
  expect(wrapper.emitted('scale-changed')).toEqual([[1.25], [1]])
})

it('renders the initially visible PDF pages into their canvases on first load', async () => {
  vi.useFakeTimers()

  const contextByCanvas = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>()
  const contextRequests: Array<{ canvas: HTMLCanvasElement; contextId: string }> = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
  ) {
    contextRequests.push({ canvas: this, contextId })
    if (contextId !== '2d') return null

    const context = { canvas: this } as unknown as CanvasRenderingContext2D
    contextByCanvas.set(this, context)
    return context
  })

  const filePath = '/synthetic/C.pdf'
  const pageDoubles = new Map<number, {
    getViewport: ReturnType<typeof vi.fn>
    render: ReturnType<typeof vi.fn>
  }>()
  const document: PdfDocumentDouble = {
    numPages: 3,
    getPage: vi.fn(async (pageNumber: number) => {
      let page = pageDoubles.get(pageNumber)
      if (!page) {
        page = {
          getViewport: vi.fn(({ scale }: { scale: number }) => ({
            width: 600 * scale,
            height: 800 * scale,
          })),
          render: vi.fn((_renderContext: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => ({
            promise: Promise.resolve(),
          })),
        }
        pageDoubles.set(pageNumber, page)
      }
      return page
    }),
    destroy: vi.fn(async () => undefined),
  }
  const pendingLoad = deferred<PdfDocumentDouble>()
  pendingLoad.resolve(document)
  const loadingTask = createLoadingTask(pendingLoad)
  const harness = installReaderHarness(
    new Map([[filePath, syntheticPdfFile('C')]]),
    [loadingTask],
  )
  const wrapper = mountReader(filePath)

  await advanceReaderStartup()

  expect(harness.readFileAsDataUrl.mock.calls.map(([path]) => path)).toEqual([filePath])
  expect(harness.fetchMock).toHaveBeenCalledTimes(1)
  expect(getDocumentMock).toHaveBeenCalledTimes(1)
  expect(wrapper.get('.page-info').text()).toContain('第 1 / 3 页')
  expect(wrapper.find('.loading-content').exists()).toBe(false)
  expect(wrapper.find('.error-content').exists()).toBe(false)
  expect(wrapper.find('.pdf-pages').exists()).toBe(true)

  const canvases = wrapper.findAll<HTMLCanvasElement>('canvas[data-page]')
  expect(canvases.map(({ element }) => Number(element.dataset.page))).toEqual([1, 2])

  for (const pageNumber of [1, 2]) {
    const page = pageDoubles.get(pageNumber)
    const canvas = wrapper.get(`canvas[data-page="${pageNumber}"]`).element as HTMLCanvasElement
    const context = contextByCanvas.get(canvas)
    const viewport = page?.getViewport.mock.results[0]?.value

    expect(page).toBeDefined()
    expect(contextRequests).toContainEqual({ canvas, contextId: '2d' })
    expect(context?.canvas).toBe(canvas)
    expect(viewport).toBeDefined()
    expect(page?.render).toHaveBeenCalledTimes(1)
    expect(page?.render).toHaveBeenCalledWith(expect.objectContaining({
      canvasContext: context,
      viewport,
    }))
  }

  expect(wrapper.emitted('page-changed')).toBeUndefined()
  expect(wrapper.emitted('scale-changed')).toBeUndefined()
})


it('restores the saved page viewport after close and reopen, once neighboring canvases are sized', async () => {
  vi.useFakeTimers()
  installCanvasContext()

  const filePath = '/synthetic/C.pdf'
  const firstDocument = createPdfDocument(3)
  const reopenedDocument = createPdfDocument(3)
  const pendingFirst = deferred<PdfDocumentDouble>()
  const pendingReopen = deferred<PdfDocumentDouble>()
  pendingFirst.resolve(firstDocument)
  pendingReopen.resolve(reopenedDocument)
  installReaderHarness(
    new Map([[filePath, syntheticPdfFile('C')]]),
    [createLoadingTask(pendingFirst), createLoadingTask(pendingReopen)],
  )

  const first = mountReader(filePath)
  await advanceReaderStartup()
  await first.get('button.btn-nav[title="下一页"]').trigger('click')
  await flushMicrotasks()
  const pageEvents = first.emitted('page-changed') ?? []
  const savedPage = pageEvents[pageEvents.length - 1]?.[0] as number
  expect(savedPage).toBe(2)
  first.unmount()
  activeWrapper = undefined
  expect(firstDocument.destroy).toHaveBeenCalledTimes(1)

  const reopened = mountReader(filePath, savedPage)
  const content = reopened.get('.pdf-content').element as HTMLDivElement
  const scrollTo = vi.fn(({ top }: ScrollToOptions) => { content.scrollTop = top ?? 0 })
  Object.defineProperty(content, 'scrollTo', { configurable: true, value: scrollTo })
  // Model browser layout: canvas heights are assigned by PDF.js rendering. The
  // saved page starts after its preceding rendered neighbor, plus padding/gap.
  vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLCanvasElement) {
    let top = 120 - content.scrollTop
    for (const canvas of reopened.findAll<HTMLCanvasElement>('canvas[data-page]')) {
      if (canvas.element === this) break
      top += parseFloat(canvas.element.style.height || '0') + 20
    }
    return { top } as DOMRect
  })

  await advanceReaderStartup()

  expect(reopened.get('.page-info').text()).toContain('第 2 / 3 页')
  expect(reopened.findAll('canvas').map(canvas => canvas.attributes('data-page'))).toEqual(['1', '2', '3'])
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 820, behavior: 'auto' })
  expect((reopened.get('canvas[data-page="2"]').element as HTMLCanvasElement).getBoundingClientRect().top).toBe(120)
  expect(reopened.emitted('page-changed')).toBeUndefined()
})
