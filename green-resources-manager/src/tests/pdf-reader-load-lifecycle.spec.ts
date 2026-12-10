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
  readPdfFileBytes: ReturnType<typeof vi.fn>
  getFileUrl: ReturnType<typeof vi.fn>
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

function createPdfDocument(numPages: number) {
  const page = {
    cleanup: vi.fn(),
    getViewport: vi.fn(({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
    })),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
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
  const readPdfFileBytes = vi.fn(async (filePath: string): Promise<ArrayBuffer | null> => {
    const file = filesByPath.get(filePath)
    if (!file) throw new Error('Unexpected synthetic PDF path: ' + filePath)
    return file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength) as ArrayBuffer
  })
  const getFileUrl = vi.fn(async (filePath: string) => ({ success: true, url: `file://${filePath}` }))
  const api = { readFileAsDataUrl, readPdfFileBytes, getFileUrl }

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

  return { readFileAsDataUrl, readPdfFileBytes, getFileUrl, fetchMock, documentInputs }
}

function installCanvasContext(): void {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as any,
  )
}

function mountReader(filePath: string, initialPage = 1, attachTo?: HTMLElement): VueWrapper {
  const wrapper = mount(PdfReader, {
    attachTo,
    props: { filePath, initialPage, initialScale: 1 },
    global: { stubs: { AppIcon: true } },
  })
  activeWrapper = wrapper
  return wrapper
}

function installViewportLayout(wrapper: VueWrapper) {
  const content = wrapper.get('.pdf-content').element as HTMLDivElement
  const scrollTo = vi.fn(({ top }: ScrollToOptions) => { content.scrollTop = top ?? 0 })
  Object.defineProperty(content, 'scrollTo', { configurable: true, value: scrollTo })
  content.style.paddingTop = '20px'
  vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect)
  // Model the browser's vertical layout from the requested sizes and the page gap.
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLCanvasElement) {
    let top = 120 - content.scrollTop
    for (const slot of wrapper.findAll<HTMLElement>('.pdf-page-slot')) {
      if (slot.attributes('data-page-slot') === this.dataset.page) break
      top += parseFloat(slot.element.style.height) + 16
    }
    const height = parseFloat(this.parentElement?.style.height || '0')
    return { top, height, bottom: top + height } as DOMRect
  })
  return { content, scrollTo }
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
  activeWrapper?.unmount()
  activeWrapper = undefined

  for (const task of loadingTasks) {
    if (!task.deferred.isSettled()) {
      task.deferred.reject(new Error('Released pending synthetic PDF load during test cleanup'))
    }
  }
  await flushMicrotasks()

  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  restoreElectronApi?.()
  restoreElectronApi = undefined
  getDocumentMock.mockReset()
  loadingTasks = []
})

it('keeps the newer file when an older PDF load resolves later', async () => {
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

  await flushMicrotasks()
  expect(harness.readPdfFileBytes.mock.calls.map(([path]) => path)).toEqual([pathA])
  expect(getDocumentMock).toHaveBeenCalledTimes(1)

  await wrapper.setProps({ filePath: pathB })
  await flushMicrotasks()
  expect(harness.readPdfFileBytes.mock.calls.map(([path]) => path)).toEqual([pathA, pathB])
  expect(getDocumentMock).toHaveBeenCalledTimes(2)
  expect(harness.fetchMock).not.toHaveBeenCalled()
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

  await flushMicrotasks()
  expect(harness.readPdfFileBytes.mock.calls.map(([path]) => path)).toEqual([pathA])
  expect(getDocumentMock).toHaveBeenCalledTimes(1)

  await wrapper.setProps({ filePath: pathB })
  await flushMicrotasks()
  expect(harness.readPdfFileBytes.mock.calls.map(([path]) => path)).toEqual([pathA, pathB])
  expect(getDocumentMock).toHaveBeenCalledTimes(2)
  expect(harness.fetchMock).not.toHaveBeenCalled()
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

it('uses the prior resolved file URL bridge when the byte bridge is unavailable', async () => {
  installCanvasContext()

  const filePath = '/synthetic/legacy.pdf'
  const task = createLoadingTask(deferred<PdfDocumentDouble>())
  const harness = installReaderHarness(new Map([[filePath, syntheticPdfFile('A')]]), [task])
  delete (window.electronAPI as any).readPdfFileBytes
  const wrapper = mountReader(filePath)

  await flushMicrotasks()
  expect(harness.getFileUrl).toHaveBeenCalledExactlyOnceWith(filePath)
  expect(harness.readFileAsDataUrl).not.toHaveBeenCalled()
  expect(harness.fetchMock).not.toHaveBeenCalled()
  expect(harness.documentInputs[0]).toEqual({ url: `file://${filePath}`, verbosity: 0 })
  expect(getDocumentMock).toHaveBeenCalledOnce()
  wrapper.unmount()
  activeWrapper = undefined
})

it('retains the browser-only URL fallback when no Electron preload is present', async () => {
  installCanvasContext()

  const filePath = '/synthetic/browser-only.pdf'
  const task = createLoadingTask(deferred<PdfDocumentDouble>())
  const harness = installReaderHarness(new Map([[filePath, syntheticPdfFile('B')]]), [task])
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: undefined })
  const wrapper = mountReader(filePath)

  await flushMicrotasks()
  expect(harness.fetchMock).not.toHaveBeenCalled()
  expect(harness.documentInputs[0]).toEqual({ url: filePath, verbosity: 0 })
  expect(getDocumentMock).toHaveBeenCalledOnce()
  wrapper.unmount()
  activeWrapper = undefined
})

it('destroys the owned loading task and ignores a late completion after unmount', async () => {
  installCanvasContext()

  const filePath = '/synthetic/A.pdf'
  const pendingLoad = deferred<PdfDocumentDouble>()
  const loadingTask = createLoadingTask(pendingLoad)
  const harness = installReaderHarness(
    new Map([[filePath, syntheticPdfFile('A')]]),
    [loadingTask],
  )
  const wrapper = mountReader(filePath)

  await flushMicrotasks()
  expect(harness.readPdfFileBytes.mock.calls.map(([path]) => path)).toEqual([filePath])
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

  await flushMicrotasks()
  expect(harness.readPdfFileBytes.mock.calls.map(([path]) => path)).toEqual([filePath])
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

  const fit = wrapper.get('[role="radiogroup"][aria-label="页面适应方式"]')
  const [fitWidth, fitPage] = fit.findAll('[role="radio"]')
  expect(fitWidth!.attributes('aria-checked')).toBe('false')
  await fitWidth!.trigger('click')
  expect(fitWidth!.attributes('aria-checked')).toBe('true')
  await fitWidth!.trigger('keydown', { key: 'ArrowRight' })
  expect(fitPage!.attributes('aria-checked')).toBe('true')
  expect(wrapper.emitted('page-changed')).toEqual([[2], [1]])
  await wrapper.get('button.btn-toolbar[title="放大"]').trigger('click')
  expect(fitPage!.attributes('aria-checked')).toBe('false')
})

it('renders the initially visible PDF pages into their canvases on first load', async () => {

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
    cleanup: ReturnType<typeof vi.fn>
    render: ReturnType<typeof vi.fn>
  }>()
  const document: PdfDocumentDouble = {
    numPages: 3,
    getPage: vi.fn(async (pageNumber: number) => {
      let page = pageDoubles.get(pageNumber)
      if (!page) {
        page = {
          cleanup: vi.fn(),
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

  await flushMicrotasks()

  expect(harness.readPdfFileBytes.mock.calls.map(([path]) => path)).toEqual([filePath])
  expect(harness.fetchMock).not.toHaveBeenCalled()
  expect(getDocumentMock).toHaveBeenCalledTimes(1)
  expect(wrapper.get('.page-info').text()).toContain('第 1 / 3 页')
  expect(wrapper.find('.loading-content').exists()).toBe(false)
  expect(wrapper.find('.error-content').exists()).toBe(false)
  expect(wrapper.find('.pdf-pages').exists()).toBe(true)

  const canvases = wrapper.findAll<HTMLCanvasElement>('canvas[data-page]')
  expect(canvases.map(({ element }) => Number(element.dataset.page))).toEqual([1, 2, 3])

  for (const pageNumber of [1, 2, 3]) {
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
  await flushMicrotasks()
  await first.get('button.btn-nav[title="下一页"]').trigger('click')
  await flushMicrotasks()
  const pageEvents = first.emitted('page-changed') ?? []
  const savedPage = pageEvents[pageEvents.length - 1]?.[0] as number
  expect(savedPage).toBe(2)
  first.unmount()
  activeWrapper = undefined
  expect(firstDocument.destroy).toHaveBeenCalledTimes(1)

  const reopened = mountReader(filePath, savedPage, document.body)
  const { content, scrollTo } = installViewportLayout(reopened)
  expect(getComputedStyle(content).paddingTop).toBe('20px')

  await flushMicrotasks()

  expect(reopened.get('.page-info').text()).toContain('第 2 / 3 页')
  expect(reopened.findAll('canvas').map(canvas => canvas.attributes('data-page'))).toEqual(['1', '2', '3'])
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 816, behavior: 'auto' })
  expect((reopened.get('canvas[data-page="2"]').element as HTMLCanvasElement).getBoundingClientRect().top).toBe(120)
  expect(reopened.emitted('page-changed')).toBeUndefined()
})

it('keeps the page actually being read and its relative offset when zooming and resetting', async () => {
  installCanvasContext()
  const filePath = '/synthetic/C.pdf'
  const ready = deferred<PdfDocumentDouble>()
  ready.resolve(createPdfDocument(3))
  installReaderHarness(new Map([[filePath, syntheticPdfFile('C')]]), [createLoadingTask(ready)])
  const wrapper = mountReader(filePath, 2, document.body)
  const { content, scrollTo } = installViewportLayout(wrapper)
  await flushMicrotasks()

  // The selected page is still 2, but the reader has scrolled a quarter into page 3.
  expect(content.scrollTop).toBe(816)
  content.scrollTop = 1832
  scrollTo.mockClear()

  for (const [button, top] of [['放大', 2282], ['缩小', 1832], ['缩小', 1382], ['重置缩放', 1832]] as const) {
    await wrapper.get(`button[title="${button}"]`).trigger('click')
    await flushMicrotasks()
    expect(scrollTo).toHaveBeenLastCalledWith({ top, behavior: 'auto' })
  }
  expect(scrollTo).toHaveBeenCalledTimes(4)
  expect(wrapper.get('.page-info').text()).toContain('第 2 / 3 页')
  expect(wrapper.emitted('page-changed')).toBeUndefined()
})

it('keeps the original zoom anchor through partial redraws and gives explicit navigation priority', async () => {
  installCanvasContext()
  const filePath = '/synthetic/C.pdf'
  const pdf = createPdfDocument(3)
  const page = await pdf.getPage(1)
  const ready = deferred<PdfDocumentDouble>()
  ready.resolve(pdf)
  installReaderHarness(new Map([[filePath, syntheticPdfFile('C')]]), [createLoadingTask(ready)])
  const wrapper = mountReader(filePath, 2, document.body)
  const { content, scrollTo } = installViewportLayout(wrapper)
  await flushMicrotasks()

  content.scrollTop = 1016 // One quarter of the way into page 2.
  const zoomIn = wrapper.get('button[title="放大"]')
  const firstZoom = deferred<void>()
  const laterZoom = deferred<void>()
  try {
    page.render.mockReturnValueOnce({ promise: firstZoom.promise, cancel: vi.fn() })
    await zoomIn.trigger('click')
    await flushMicrotasks()
    expect(wrapper.get<HTMLCanvasElement>('canvas[data-page="1"]').element.style.height).toBe('1000px')
    expect(wrapper.get<HTMLCanvasElement>('canvas[data-page="2"]').element.style.height).toBe('1000px')

    await zoomIn.trigger('click')
    firstZoom.resolve(undefined)
    await flushMicrotasks()
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1516, behavior: 'auto' })

    page.render.mockReturnValueOnce({ promise: laterZoom.promise, cancel: vi.fn() })
    await wrapper.get('button[title="缩小"]').trigger('click')
    await flushMicrotasks()
    await wrapper.get('button[title="下一页"]').trigger('click')
    await flushMicrotasks()
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 2032, behavior: 'auto' })
    expect(wrapper.emitted('page-changed')).toEqual([[3]])

    laterZoom.resolve(undefined)
    await flushMicrotasks()
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 2032, behavior: 'auto' })
  } finally {
    firstZoom.resolve(undefined)
    laterZoom.resolve(undefined)
  }
})

it('waits for a cancelled canvas render before drawing the latest zoom', async () => {
  installCanvasContext()
  const filePath = '/synthetic/C.pdf'
  const interrupted = deferred<void>()
  const cancel = vi.fn()
  const render = vi.fn()
    .mockReturnValueOnce({ promise: interrupted.promise, cancel })
    .mockImplementation(() => ({ promise: Promise.resolve(), cancel: vi.fn() }))
  const document: PdfDocumentDouble = {
    numPages: 1,
    getPage: vi.fn(async () => ({
      cleanup: vi.fn(),
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
      render,
    })),
    destroy: vi.fn(async () => undefined),
  }
  const ready = deferred<PdfDocumentDouble>()
  ready.resolve(document)
  installReaderHarness(new Map([[filePath, syntheticPdfFile('C')]]), [createLoadingTask(ready)])
  const wrapper = mountReader(filePath)

  try {
    await flushMicrotasks()
    expect(render).toHaveBeenCalledTimes(1)

    await wrapper.get('button.btn-toolbar[title="放大"]').trigger('click')
    await wrapper.get('button.btn-toolbar[title="放大"]').trigger('click')
    await flushMicrotasks()
    expect(cancel).toHaveBeenCalledExactlyOnceWith()
    expect(render).toHaveBeenCalledTimes(1)

    interrupted.reject(new Error('Rendering cancelled'))
    await flushMicrotasks()
    const canvas = wrapper.get('canvas[data-page="1"]').element as HTMLCanvasElement
    expect(render).toHaveBeenCalledTimes(2)
    expect(canvas.style.width).toBe('900px')
    expect(canvas.style.transform).toBe('')
    expect(wrapper.get('.zoom-info').text()).toBe('150%')
    expect(wrapper.emitted('scale-changed')).toEqual([[1.25], [1.5]])
    expect(wrapper.find('.error-content').exists()).toBe(false)
  } finally {
    interrupted.reject(new Error('Released test render'))
  }
})

it('reports the selected PDF page before its canvas is ready when the reader closes immediately', async () => {
  installCanvasContext()
  const filePath = '/synthetic/C.pdf'
  const pendingCanvas = deferred<void>()
  const cancel = vi.fn()
  const page = {
    cleanup: vi.fn(),
    getViewport: vi.fn(() => ({ width: 600, height: 800 })),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  }
  const delayedPage = {
    cleanup: vi.fn(),
    getViewport: page.getViewport,
    render: vi.fn(() => ({ promise: pendingCanvas.promise, cancel })),
  }
  const document: PdfDocumentDouble = {
    numPages: 4,
    getPage: vi.fn(async (number: number) => number === 4 ? delayedPage : page),
    destroy: vi.fn(async () => undefined),
  }
  const loaded = deferred<PdfDocumentDouble>()
  loaded.resolve(document)
  installReaderHarness(new Map([[filePath, syntheticPdfFile('C')]]), [createLoadingTask(loaded)])
  const pageChanged = vi.fn()
  const wrapper = mount(PdfReader, {
    props: { filePath },
    attrs: { onPageChanged: pageChanged },
    global: { stubs: { AppIcon: true } },
  })
  activeWrapper = wrapper

  try {
    await flushMicrotasks()
    expect(pageChanged).not.toHaveBeenCalled()
    expect(delayedPage.render).not.toHaveBeenCalled()

    const next = wrapper.get<HTMLButtonElement>('button.btn-nav[title="下一页"]')
    expect(next.element.disabled).toBe(false)
    const click = next.trigger('click')
    expect(pageChanged).toHaveBeenCalledExactlyOnceWith(2)
    await click
    await flushMicrotasks()
    expect(delayedPage.render).toHaveBeenCalledTimes(1)
    expect(pendingCanvas.isSettled()).toBe(false)

    wrapper.unmount()
    activeWrapper = undefined
    expect(cancel).toHaveBeenCalledTimes(1)
    pendingCanvas.resolve(undefined)
    await flushMicrotasks()
    expect(pageChanged).toHaveBeenCalledExactlyOnceWith(2)
  } finally {
    pendingCanvas.resolve(undefined)
  }
})

it('tracks a long continuous document and releases the canvases left behind', async () => {
  installCanvasContext()
  const filePath = '/synthetic/long.pdf'
  const pdf = createPdfDocument(150)
  const ready = deferred<PdfDocumentDouble>()
  ready.resolve(pdf)
  installReaderHarness(new Map([[filePath, syntheticPdfFile('C')]]), [createLoadingTask(ready)])
  const wrapper = mountReader(filePath)
  const { content } = installViewportLayout(wrapper)
  await flushMicrotasks()

  expect(wrapper.findAll('.pdf-page-slot')).toHaveLength(150)
  const oldCanvas = wrapper.get<HTMLCanvasElement>('canvas[data-page="1"]').element
  expect(oldCanvas.width).toBeGreaterThan(0)

  content.scrollTop = 816 * 123 + 120
  await wrapper.get('.pdf-content').trigger('scroll')
  await flushMicrotasks()
  expect(wrapper.get('.page-info strong').text()).toBe('124')
  expect(wrapper.findAll('canvas[data-page]').map(canvas => canvas.attributes('data-page'))).toEqual(['122', '123', '124', '125', '126'])
  expect(oldCanvas.width).toBe(0)
  expect(oldCanvas.height).toBe(0)
  expect(pdf.getPage.mock.calls.length).toBeLessThan(12)

  const input = wrapper.get<HTMLInputElement>('.pdf-page-input')
  await input.setValue('146')
  await input.trigger('keydown', { key: 'Enter' })
  await flushMicrotasks()
  expect(wrapper.get('.page-info strong').text()).toBe('146')
  expect(content.scrollTop).toBe(816 * 145)
  await wrapper.get('.pdf-content').trigger('keydown', { key: 'PageUp' })
  expect(wrapper.emitted('page-changed')).toEqual([[124], [146], [145]])

  await wrapper.get('button[aria-controls="pdf-navigation-panel"]').trigger('click')
  await flushMicrotasks()
  expect(wrapper.findAll('.pdf-thumbnail')).toHaveLength(150)
  expect(wrapper.findAll('canvas[data-thumbnail]').length).toBeLessThan(10)
  const thumbnail = wrapper.get<HTMLCanvasElement>('canvas[data-thumbnail]').element
  expect(thumbnail.width).toBeLessThanOrEqual(88)
  expect(thumbnail.height).toBeLessThanOrEqual(102)
  await wrapper.get('button[aria-controls="pdf-navigation-panel"]').trigger('click')
  expect(thumbnail.width).toBe(0)
})

it('resolves nested named and explicit outline destinations and ignores late source results', async () => {
  installCanvasContext()
  const pathA = '/synthetic/outline.pdf'
  const pathB = '/synthetic/replacement.pdf'
  const target = { num: 7, gen: 0 }
  const staleDestination = deferred<unknown[]>()
  const pdf = Object.assign(createPdfDocument(130), {
    getOutline: vi.fn(async () => [{
      title: 'Chapter', dest: null, items: [
        { title: 'Named', dest: 'chapter-name', items: [] },
        { title: 'Explicit', dest: [target, { name: 'Fit' }], items: [] },
        { title: 'Late', dest: 'late', items: [] },
      ],
    }]),
    getDestination: vi.fn(async (name: string) => name === 'late' ? staleDestination.promise : [117, { name: 'Fit' }]),
    getPageIndex: vi.fn(async () => 104),
  })
  const readyA = deferred<PdfDocumentDouble>()
  const readyB = deferred<PdfDocumentDouble>()
  readyA.resolve(pdf)
  readyB.resolve(createPdfDocument(130))
  installReaderHarness(new Map([[pathA, syntheticPdfFile('A')], [pathB, syntheticPdfFile('B')]]), [
    createLoadingTask(readyA), createLoadingTask(readyB),
  ])
  const wrapper = mountReader(pathA)
  await flushMicrotasks()
  await wrapper.get('button[aria-controls="pdf-navigation-panel"]').trigger('click')
  const bookmarks = wrapper.findAll('.pdf-outline button')
  expect(bookmarks.map(button => button.text())).toEqual(['Named', 'Explicit', 'Late'])
  await bookmarks[0].trigger('click')
  await flushMicrotasks()
  expect(pdf.getDestination).toHaveBeenCalledWith('chapter-name')
  expect(wrapper.get('.page-info strong').text()).toBe('118')
  await bookmarks[1].trigger('click')
  await flushMicrotasks()
  expect(pdf.getPageIndex).toHaveBeenCalledExactlyOnceWith(target)
  expect(wrapper.get('.page-info strong').text()).toBe('105')
  await bookmarks[2].trigger('click')
  await wrapper.setProps({ filePath: pathB })
  staleDestination.resolve([120, { name: 'Fit' }])
  await flushMicrotasks()
  expect(wrapper.get('.page-info strong').text()).toBe('1')
  expect(wrapper.find('.pdf-sidebar').exists()).toBe(false)
  expect(wrapper.emitted('page-changed')).toEqual([[118], [105]])
})


it('preserves a later scroll within the same page when an outline destination finishes late', async () => {
  installCanvasContext()
  const filePath = '/synthetic/late-bookmark.pdf'
  const destination = deferred<unknown[]>()
  const pdf = Object.assign(createPdfDocument(140), {
    getOutline: vi.fn(async () => [{ title: 'Late bookmark', dest: 'late', items: [] }]),
    getDestination: vi.fn(() => destination.promise),
  })
  const ready = deferred<PdfDocumentDouble>()
  ready.resolve(pdf)
  installReaderHarness(new Map([[filePath, syntheticPdfFile('A')]]), [createLoadingTask(ready)])
  const wrapper = mountReader(filePath, 2)
  const { content } = installViewportLayout(wrapper)
  await flushMicrotasks()
  await wrapper.get('button[aria-controls="pdf-navigation-panel"]').trigger('click')
  await wrapper.get('.pdf-outline button').trigger('click')

  // A queued scroll event for the initial restore is not a new navigation.
  await wrapper.get('.pdf-content').trigger('scroll')
  content.scrollTop += 100
  await wrapper.get('.pdf-content').trigger('scroll')
  destination.resolve([125, { name: 'Fit' }])
  await flushMicrotasks()

  expect(content.scrollTop).toBe(916)
  expect(wrapper.get('.page-info strong').text()).toBe('2')
  expect(wrapper.emitted('page-changed')).toBeUndefined()
})

it('lets an outline destination resolve during a queued programmatic scroll', async () => {
  installCanvasContext()
  const filePath = '/synthetic/bookmark-restore.pdf'
  const destination = deferred<unknown[]>()
  const pdf = Object.assign(createPdfDocument(140), {
    getOutline: vi.fn(async () => [{ title: 'Bookmark', dest: 'bookmark', items: [] }]),
    getDestination: vi.fn(() => destination.promise),
  })
  const ready = deferred<PdfDocumentDouble>()
  ready.resolve(pdf)
  installReaderHarness(new Map([[filePath, syntheticPdfFile('A')]]), [createLoadingTask(ready)])
  const wrapper = mountReader(filePath, 2)
  installViewportLayout(wrapper)
  await flushMicrotasks()
  await wrapper.get('button[aria-controls="pdf-navigation-panel"]').trigger('click')
  await wrapper.get('.pdf-outline button').trigger('click')
  await wrapper.get('.pdf-content').trigger('scroll')
  destination.resolve([125, { name: 'Fit' }])
  await flushMicrotasks()
  expect(wrapper.get('.page-info strong').text()).toBe('126')
})

it('cleans a page only after both canvases release it and cleans abandoned page work after settlement', async () => {
  installCanvasContext()
  const filePath = '/synthetic/cleanup.pdf'
  const defaultPdf = createPdfDocument(140)
  const makePage = () => ({
    cleanup: vi.fn(),
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  })
  const shared = makePage()
  const canceled = makePage()
  const late = makePage()
  const lateGetPage = deferred<typeof late>()
  const drawing = deferred<void>()
  const cancel = vi.fn()
  canceled.render.mockReturnValueOnce({ promise: drawing.promise, cancel })
  const pdf = {
    ...defaultPdf,
    getPage: vi.fn(async (page: number) => {
      if (page === 1) return shared
      if (page === 2) return canceled
      if (page === 3) return lateGetPage.promise
      return makePage()
    }),
  }
  const ready = deferred<PdfDocumentDouble>()
  ready.resolve(pdf)
  installReaderHarness(new Map([[filePath, syntheticPdfFile('A')]]), [createLoadingTask(ready)])
  const wrapper = mountReader(filePath)
  const { content } = installViewportLayout(wrapper)
  try {
    await flushMicrotasks()
    await wrapper.get('button[aria-controls="pdf-navigation-panel"]').trigger('click')
    await flushMicrotasks()
    expect(shared.render).toHaveBeenCalledTimes(2)
    expect(pdf.getPage.mock.calls.filter(([page]) => page === 1)).toHaveLength(1)

    content.scrollTop = 816 * 110
    await wrapper.get('.pdf-content').trigger('scroll')
    await flushMicrotasks()
    expect(cancel).toHaveBeenCalledOnce()
    expect(shared.cleanup).not.toHaveBeenCalled()
    expect(canceled.cleanup).not.toHaveBeenCalled()
    expect(late.cleanup).not.toHaveBeenCalled()

    await wrapper.get('button[aria-controls="pdf-navigation-panel"]').trigger('click')
    await flushMicrotasks()
    expect(shared.cleanup).toHaveBeenCalledOnce()
    expect(canceled.cleanup).not.toHaveBeenCalled()

    drawing.reject(new Error('Rendering cancelled'))
    lateGetPage.resolve(late)
    await flushMicrotasks()
    expect(canceled.cleanup).toHaveBeenCalledOnce()
    expect(late.cleanup).toHaveBeenCalledOnce()
    expect(late.render).not.toHaveBeenCalled()
    expect(wrapper.find('.error-content').exists()).toBe(false)
  } finally {
    drawing.resolve(undefined)
    lateGetPage.resolve(late)
  }
})
