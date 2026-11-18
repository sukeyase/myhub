import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import TextReader from '../components/TextReader.vue'
import readingZhCN from '../locales/zh-CN/reading.json'
import saveManager from '../utils/SaveManager.ts'

vi.mock('../utils/SaveManager.ts', () => ({ default: { loadSettings: vi.fn() } }))

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: { 'zh-CN': { reading: readingZhCN } },
})

type Api = Record<string, ReturnType<typeof vi.fn>>
type LocalEscapeOwner = { handleLocalEscape(): boolean }

function makeApi(): Api {
  return {
    getNovelReadingState: vi.fn(async () => ({ ok: false, code: 'NOT_FOUND' })),
    createTextSession: vi.fn(async () => ({
      ok: true,
      sessionId: 'theme-session',
      detected: 'utf-8',
      encoding: 'utf-8',
      confidence: 'high',
      candidates: [{ encoding: 'utf-8', score: 100, preview: '合成正文' }],
      fileInfo: { size: 100 },
    })),
    buildTextIndex: vi.fn(async () => ({ ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10 })),
    readTextChunk: vi.fn(async (input: Record<string, unknown>) => ({
      ok: true,
      text: '合成阅读正文',
      truncated: true,
      cursorId: input.cursorId || 'theme-cursor',
      startAnchorRef: { anchorId: 1, sessionId: 'theme-session' },
      endAnchorRef: { anchorId: 2, sessionId: 'theme-session' },
      operationId: input.operationId,
    })),
    searchText: vi.fn(async () => ({ ok: true, matches: [], truncated: false })),
    updateNovelReadingState: vi.fn(async () => ({ ok: true, state: {
      readProgress: 0,
      currentPage: 1,
      currentChapter: 0,
      readTime: 0,
      totalWords: 0,
      totalChars: 1000,
      encoding: 'utf-8',
      textFileFingerprint: { size: 100, mtimeMs: 1 },
    } })),
    closeTextCursor: vi.fn(async () => ({ ok: true })),
    closeTextSession: vi.fn(async () => ({ ok: true })),
    cancelTextOperation: vi.fn(async () => ({ ok: true })),
  }
}

const wrappers: VueWrapper[] = []
const attachedRoots: HTMLElement[] = []
const focusModelRestorers: Array<() => void> = []
let previousElectronApi: PropertyDescriptor | undefined
let previousThemeAttribute: string | null = null

function emulateBrowserFocus() {
  const originalActiveElement = Object.getOwnPropertyDescriptor(document, 'activeElement')
  let activeElement: Element | null = document.activeElement
  Object.defineProperty(document, 'activeElement', {
    configurable: true,
    get: () => activeElement,
  })
  const canReceiveFocus = (target: HTMLElement) =>
    target.isConnected && !target.matches(':disabled') && !target.closest('[inert], [aria-hidden="true"]')
  const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement) {
    if (canReceiveFocus(this)) activeElement = this
  })
  const blurSpy = vi.spyOn(HTMLElement.prototype, 'blur').mockImplementation(function (this: HTMLElement) {
    if (activeElement === this) activeElement = document.body
  })
  focusModelRestorers.push(() => {
    focusSpy.mockRestore()
    blurSpy.mockRestore()
    if (originalActiveElement) Object.defineProperty(document, 'activeElement', originalActiveElement)
    else Reflect.deleteProperty(document, 'activeElement')
  })
}

function simulateDisabledControlBlur(target: HTMLElement) {
  target.blur()
  expect(document.activeElement).toBe(document.body)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function makeReadChunkResult(
  input: Record<string, unknown>,
  options: { text?: string; truncated?: boolean } = {},
) {
  return {
    ok: true,
    text: options.text ?? '合成下一页正文',
    truncated: options.truncated ?? true,
    cursorId: input.cursorId || 'theme-cursor-next',
    startAnchorRef: { anchorId: 3, sessionId: 'theme-session' },
    endAnchorRef: { anchorId: 4, sessionId: 'theme-session' },
    operationId: input.operationId,
  }
}

function lastReadInput(api: Api): Record<string, unknown> {
  const calls = api.readTextChunk.mock.calls
  return calls[calls.length - 1]![0] as Record<string, unknown>
}

function createAttachedRoot(): HTMLElement {
  const root = document.createElement('div')
  root.dataset.testOwner = 'text-reader-theme-appearance'
  document.body.append(root)
  attachedRoots.push(root)
  return root
}

async function mountReader(api: Api, readerSettings?: Record<string, unknown>, showTitle?: boolean) {
  Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value: api })
  vi.mocked(saveManager.loadSettings).mockResolvedValue({
    novel: readerSettings ? { readerSettings } : {},
  } as never)
  const wrapper = mount(TextReader, {
    props: {
      resourceRef: { resourceType: 'novel', resourceId: 'theme-reader-01' },
      title: '合成小说标题',
      ...(showTitle === undefined ? {} : { showTitle }),
    },
    attachTo: createAttachedRoot(),
    global: { plugins: [i18n] },
  })
  wrappers.push(wrapper)
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.find('.novel-text').exists()).toBe(true))
  return wrapper
}

beforeEach(() => {
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousThemeAttribute = document.documentElement.getAttribute('data-theme')
  vi.clearAllMocks()
  vi.mocked(saveManager.loadSettings).mockResolvedValue({ novel: {} } as never)
})

afterEach(async () => {
  for (const wrapper of wrappers.splice(0).reverse()) wrapper.unmount()
  await flushPromises()
  for (const root of attachedRoots.splice(0)) root.remove()
  for (const restore of focusModelRestorers.splice(0).reverse()) restore()
  if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
  else Reflect.deleteProperty(window, 'electronAPI')
  if (previousThemeAttribute === null) document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', previousThemeAttribute)
  vi.restoreAllMocks()
})

describe('TextReader theme and custom appearance', () => {
  it('keeps the theme surface visible while global reading settings are still loading', async () => {
    let resolveSettings!: (value: unknown) => void
    const pendingSettings = new Promise(resolve => { resolveSettings = resolve })
    const api = makeApi()
    Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value: api })
    vi.mocked(saveManager.loadSettings).mockReturnValue(pendingSettings as never)
    const wrapper = mount(TextReader, {
      props: { resourceRef: { resourceType: 'novel', resourceId: 'theme-reader-pending' } },
      attachTo: createAttachedRoot(),
      global: { plugins: [i18n] },
    })
    wrappers.push(wrapper)
    await nextTick()

    expect((wrapper.get('.text-content').element as HTMLElement).style.backgroundColor).toBe('')
    expect(wrapper.find('.error-content').exists()).toBe(false)

    resolveSettings({ novel: { readerSettings: {
      colorMode: 'custom', backgroundColor: '#f1e5d2', textColor: '#203040',
    } } })
    await flushPromises()
    await vi.waitFor(() => expect(api.createTextSession).toHaveBeenCalledTimes(1))
    const expectedBackground = document.createElement('div')
    expectedBackground.style.backgroundColor = '#f1e5d2'
    expect((wrapper.get('.text-content').element as HTMLElement).style.backgroundColor)
      .toBe(expectedBackground.style.backgroundColor)
  })

  it('renders theme mode without inline white or black and keeps one session across theme changes', async () => {
    const api = makeApi()
    const wrapper = await mountReader(api, {
      colorMode: 'theme',
      backgroundColor: '#ffffff',
      textColor: '#333333',
      fontSize: 18,
      lineHeight: 1.8,
      fontFamily: 'Arial, sans-serif',
    })

    expect((wrapper.get('.text-content').element as HTMLElement).style.backgroundColor).toBe('')
    expect((wrapper.get('.novel-text').element as HTMLElement).style.color).toBe('')
    expect((wrapper.get('.novel-text').element as HTMLElement).style.fontSize).toBe('18px')
    expect(wrapper.get('.reader-toolbar .reader-title').text()).toBe('合成小说标题')
    expect(api.createTextSession).toHaveBeenCalledTimes(1)

    document.documentElement.setAttribute('data-theme', 'b')
    await nextTick()
    document.documentElement.setAttribute('data-theme', 'a')
    await nextTick()
    expect(api.createTextSession).toHaveBeenCalledTimes(1)
  })

  it('applies saved custom colors to the text page only and supports hiding the embedded title', async () => {
    const api = makeApi()
    const wrapper = await mountReader(api, {
      colorMode: 'custom',
      backgroundColor: '#f1e5d2',
      textColor: '#203040',
      fontSize: 17,
      lineHeight: 1.7,
      fontFamily: 'Arial, sans-serif',
    }, false)

    const expectedBackground = document.createElement('div')
    expectedBackground.style.backgroundColor = '#f1e5d2'
    const expectedText = document.createElement('div')
    expectedText.style.color = '#203040'
    expect((wrapper.get('.text-content').element as HTMLElement).style.backgroundColor).toBe(expectedBackground.style.backgroundColor)
    expect((wrapper.get('.novel-text').element as HTMLElement).style.color).toBe(expectedText.style.color)
    expect(wrapper.find('.reader-toolbar .reader-title').exists()).toBe(false)
    expect(api.createTextSession).toHaveBeenCalledTimes(1)
  })

  it('focuses search input and returns focus to its trigger when the owner consumes Escape', async () => {
    const wrapper = await mountReader(makeApi(), { colorMode: 'theme' })
    const searchButton = wrapper.findAll('.btn-tool')[0]!
    await searchButton.trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('.search-input').element)

    const owner = wrapper.vm as unknown as LocalEscapeOwner
    expect(owner.handleLocalEscape()).toBe(true)
    await nextTick()
    expect(wrapper.find('.search-panel').exists()).toBe(false)
    expect(document.activeElement).toBe(searchButton.element)
  })

  it('returns encoding-panel Escape to its trigger and focuses the recovery group when a file changes', async () => {
    const api = makeApi()
    let readCount = 0
    api.readTextChunk.mockImplementation(async (input: Record<string, unknown>) => {
      readCount += 1
      if (readCount > 1) return { ok: false, code: 'SESSION_STALE', recoveryToken: 'synthetic-recovery' }
      return {
        ok: true,
        text: '合成阅读正文',
        truncated: true,
        cursorId: input.cursorId || 'theme-cursor',
        startAnchorRef: { anchorId: 1, sessionId: 'theme-session' },
        endAnchorRef: { anchorId: 2, sessionId: 'theme-session' },
        operationId: input.operationId,
      }
    })
    const wrapper = await mountReader(api, { colorMode: 'theme' })
    const buttons = wrapper.findAll('.btn-tool')
    const encodingButton = buttons[buttons.length - 1]!
    await encodingButton.trigger('click')
    await nextTick()
    const pickerSelect = wrapper.get('.picker-select').element
    if (!(pickerSelect instanceof HTMLSelectElement)) throw new Error('The encoding picker select is missing')
    pickerSelect.focus()

    const owner = wrapper.vm as unknown as LocalEscapeOwner
    expect(owner.handleLocalEscape()).toBe(true)
    await nextTick()
    expect(wrapper.find('.encoding-panel').exists()).toBe(false)
    expect(document.activeElement).toBe(encodingButton.element)

    await wrapper.findAll('.btn-nav')[1]!.trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.file-changed-dialog').exists()).toBe(true))
    expect(document.activeElement).toBe(wrapper.get('.file-changed-title').element)
    expect(wrapper.get('.reader-toolbar').element.hasAttribute('inert')).toBe(true)
    expect(wrapper.get('.text-navigation').element.hasAttribute('aria-hidden')).toBe(true)
  })

  it('[search line] displays the first and final API line numbers without shifting them', async () => {
    const api = makeApi()
    api.searchText.mockImplementation(async (input: Record<string, unknown>) => {
      const isFinalLine = input.query === 'QA_READER_END'
      const line = isFinalLine ? 1802 : 1
      return {
        ok: true,
        matches: [{
          text: isFinalLine ? 'QA_READER_END' : 'FIRST_LINE',
          charOffset: isFinalLine ? 367339 : 0,
          line,
          column: 1,
          anchorRef: { anchorId: line, sessionId: 'theme-session' },
        }],
        truncated: false,
      }
    })
    const wrapper = await mountReader(api, { colorMode: 'theme' })
    await wrapper.findAll('.btn-tool')[0]!.trigger('click')
    const input = wrapper.get('.search-input')
    const search = wrapper.get('.search-input-row .btn-tool')

    await input.setValue('FIRST_LINE')
    await search.trigger('click')
    await vi.waitFor(() => expect(wrapper.get('.search-result-line').text()).toBe('L1'))

    await input.setValue('QA_READER_END')
    await search.trigger('click')
    await vi.waitFor(() => expect(wrapper.get('.search-result-line').text()).toBe('L1802'))
    expect(api.searchText).toHaveBeenCalledTimes(2)
  })

  it('[async focus] returns focus to a navigation control after its deferred read re-enables it', async () => {
    emulateBrowserFocus()
    const api = makeApi()
    const wrapper = await mountReader(api, { colorMode: 'theme' })
    const pendingRead = deferred<Record<string, unknown>>()
    api.readTextChunk.mockReturnValue(pendingRead.promise as never)

    const nextButton = wrapper.findAll('.btn-nav')[1]!.element as HTMLButtonElement
    nextButton.focus()
    expect(document.activeElement).toBe(nextButton)
    await wrapper.findAll('.btn-nav')[1]!.trigger('click')
    await vi.waitFor(() => expect(nextButton.disabled).toBe(true))
    simulateDisabledControlBlur(nextButton)

    pendingRead.resolve(makeReadChunkResult(lastReadInput(api)))
    await vi.waitFor(() => expect(nextButton.disabled).toBe(false))
    expect(document.activeElement).toBe(nextButton)
    expect(wrapper.element.contains(document.activeElement)).toBe(true)
  })

  it('[async focus] returns focus to the encoding select after a deferred encoding change', async () => {
    emulateBrowserFocus()
    const api = makeApi()
    const wrapper = await mountReader(api, { colorMode: 'theme' })
    const toolButtons = wrapper.findAll('.btn-tool')
    await toolButtons[toolButtons.length - 1]!.trigger('click')
    await nextTick()
    const select = wrapper.get('.picker-select').element as HTMLSelectElement
    const pendingSession = deferred<Record<string, unknown>>()
    api.createTextSession.mockReturnValue(pendingSession.promise as never)

    select.value = 'utf-16le'
    select.focus()
    expect((document.activeElement as Element).classList.contains('picker-select')).toBe(true)
    await wrapper.get('.picker-select').trigger('change')
    await vi.waitFor(() => expect(select.disabled).toBe(true))
    simulateDisabledControlBlur(select)

    pendingSession.resolve({
      ok: true,
      sessionId: 'theme-session-utf16',
      detected: 'utf-16le',
      encoding: 'utf-16le',
      confidence: 'high',
      candidates: [{ encoding: 'utf-16le', score: 100, preview: '合成正文' }],
      fileInfo: { size: 100 },
    })
    await vi.waitFor(() => expect(select.disabled).toBe(false))
    expect(wrapper.get('.encoding-panel').element.contains(document.activeElement)).toBe(true)
    expect((document.activeElement as Element).classList.contains('picker-select')).toBe(true)
  })

  it('[async focus] falls back to the owning dialog when a page boundary disables its trigger', async () => {
    emulateBrowserFocus()
    const api = makeApi()
    const wrapper = await mountReader(api, { colorMode: 'theme' })
    const dialog = wrapper.element.parentElement as HTMLElement
    dialog.setAttribute('role', 'dialog')
    dialog.tabIndex = -1

    const lastPageRead = deferred<Record<string, unknown>>()
    api.readTextChunk.mockReturnValue(lastPageRead.promise as never)
    const nextButton = wrapper.findAll('.btn-nav')[1]!.element as HTMLButtonElement
    nextButton.focus()
    await wrapper.findAll('.btn-nav')[1]!.trigger('click')
    await vi.waitFor(() => expect(nextButton.disabled).toBe(true))
    simulateDisabledControlBlur(nextButton)
    lastPageRead.resolve(makeReadChunkResult(lastReadInput(api), { text: '末页正文', truncated: false }))
    await vi.waitFor(() => expect(document.activeElement).toBe(dialog))
    expect(nextButton.disabled).toBe(true)

    const firstPageRead = deferred<Record<string, unknown>>()
    api.readTextChunk.mockReturnValue(firstPageRead.promise as never)
    const previousButton = wrapper.findAll('.btn-nav')[0]!.element as HTMLButtonElement
    previousButton.focus()
    await wrapper.findAll('.btn-nav')[0]!.trigger('click')
    await vi.waitFor(() => expect(previousButton.disabled).toBe(true))
    simulateDisabledControlBlur(previousButton)
    firstPageRead.resolve(makeReadChunkResult(lastReadInput(api), { text: '首页正文' }))
    await vi.waitFor(() => expect(document.activeElement).toBe(dialog))
    expect(previousButton.disabled).toBe(true)
  })

  it('[async focus] preserves a different valid control chosen during a pending read', async () => {
    emulateBrowserFocus()
    const api = makeApi()
    const wrapper = await mountReader(api, { colorMode: 'theme' })
    const pendingRead = deferred<Record<string, unknown>>()
    api.readTextChunk.mockReturnValue(pendingRead.promise as never)
    const nextButton = wrapper.findAll('.btn-nav')[1]!.element as HTMLButtonElement
    nextButton.focus()
    await wrapper.findAll('.btn-nav')[1]!.trigger('click')
    await vi.waitFor(() => expect(nextButton.disabled).toBe(true))
    simulateDisabledControlBlur(nextButton)

    const searchButton = wrapper.findAll('.btn-tool')[0]!.element as HTMLButtonElement
    searchButton.focus()
    expect(document.activeElement).toBe(searchButton)
    pendingRead.resolve(makeReadChunkResult(lastReadInput(api)))
    await vi.waitFor(() => expect(nextButton.disabled).toBe(false))
    expect(document.activeElement).toBe(searchButton)
  })

  it('[async focus] ignores a pending page result after the resource changes', async () => {
    emulateBrowserFocus()
    const api = makeApi()
    const wrapper = await mountReader(api, { colorMode: 'theme' })
    const staleRead = deferred<Record<string, unknown>>()
    let readsAfterMount = 0
    api.readTextChunk.mockImplementation(async (input: Record<string, unknown>) => {
      readsAfterMount += 1
      if (readsAfterMount === 1) return staleRead.promise
      return makeReadChunkResult(input)
    })
    const nextButton = wrapper.findAll('.btn-nav')[1]!.element as HTMLButtonElement
    nextButton.focus()
    await wrapper.findAll('.btn-nav')[1]!.trigger('click')
    await vi.waitFor(() => expect(nextButton.disabled).toBe(true))
    simulateDisabledControlBlur(nextButton)

    await wrapper.setProps({ resourceRef: { resourceType: 'novel', resourceId: 'theme-reader-02' } })
    await vi.waitFor(() => expect(api.createTextSession).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(wrapper.find('.novel-text').exists()).toBe(true))
    expect(document.activeElement).toBe(document.body)

    staleRead.resolve(makeReadChunkResult(lastReadInput(api), { text: '过期资源正文' }))
    await flushPromises()
    expect(document.activeElement).toBe(document.body)
    expect(document.activeElement).not.toBe(nextButton)
  })

  it('[async focus] does not move focus when the reader unmounts before its read settles', async () => {
    emulateBrowserFocus()
    const api = makeApi()
    const wrapper = await mountReader(api, { colorMode: 'theme' })
    const dialog = wrapper.element.parentElement as HTMLElement
    dialog.setAttribute('role', 'dialog')
    dialog.tabIndex = -1
    const closeButton = document.createElement('button')
    closeButton.type = 'button'
    closeButton.textContent = 'close owner'
    dialog.append(closeButton)

    const pendingRead = deferred<Record<string, unknown>>()
    api.readTextChunk.mockReturnValue(pendingRead.promise as never)
    const nextButton = wrapper.findAll('.btn-nav')[1]!.element as HTMLButtonElement
    nextButton.focus()
    await wrapper.findAll('.btn-nav')[1]!.trigger('click')
    await vi.waitFor(() => expect(nextButton.disabled).toBe(true))
    simulateDisabledControlBlur(nextButton)

    const ownedIndex = wrappers.indexOf(wrapper)
    if (ownedIndex >= 0) wrappers.splice(ownedIndex, 1)
    wrapper.unmount()
    closeButton.focus()
    pendingRead.resolve(makeReadChunkResult(lastReadInput(api)))
    await flushPromises()
    expect(document.activeElement).toBe(closeButton)
  })

  it('[async focus] returns focus from a deferred restart after its button re-enables', async () => {
    emulateBrowserFocus()
    const api = makeApi()
    const wrapper = await mountReader(api, { colorMode: 'theme' })
    const pendingRead = deferred<Record<string, unknown>>()
    api.readTextChunk.mockReturnValue(pendingRead.promise as never)
    const restartButton = wrapper.findAll('.btn-tool')[1]!.element as HTMLButtonElement
    restartButton.focus()
    await wrapper.findAll('.btn-tool')[1]!.trigger('click')
    await vi.waitFor(() => expect(restartButton.disabled).toBe(true))
    simulateDisabledControlBlur(restartButton)

    pendingRead.resolve(makeReadChunkResult(lastReadInput(api), { text: '从头开始正文' }))
    await vi.waitFor(() => expect(restartButton.disabled).toBe(false))
    expect(document.activeElement).toBe(restartButton)
  })

  it('[async focus] returns to the owning dialog after a successful retry removes its trigger', async () => {
    emulateBrowserFocus()
    const api = makeApi()
    api.createTextSession.mockResolvedValueOnce({ ok: false, code: 'SESSION_CREATE_FAILED' } as never)
    Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value: api })
    vi.mocked(saveManager.loadSettings).mockResolvedValue({ novel: {} } as never)
    const wrapper = mount(TextReader, {
      props: { resourceRef: { resourceType: 'novel', resourceId: 'theme-reader-retry' } },
      attachTo: createAttachedRoot(),
      global: { plugins: [i18n] },
    })
    wrappers.push(wrapper)
    await vi.waitFor(() => expect(wrapper.find('.btn-retry').exists()).toBe(true))
    const dialog = wrapper.element.parentElement as HTMLElement
    dialog.setAttribute('role', 'dialog')
    dialog.tabIndex = -1
    const retryButton = wrapper.get('.btn-retry').element as HTMLButtonElement
    retryButton.focus()
    api.createTextSession.mockResolvedValue({
      ok: true,
      sessionId: 'theme-session-retry',
      detected: 'utf-8',
      encoding: 'utf-8',
      confidence: 'high',
      candidates: [{ encoding: 'utf-8', score: 100, preview: '合成正文' }],
      fileInfo: { size: 100 },
    } as never)

    await wrapper.get('.btn-retry').trigger('click')
    await vi.waitFor(() => expect(retryButton.isConnected).toBe(false))
    await vi.waitFor(() => expect(wrapper.find('.novel-text').exists()).toBe(true))
    expect(document.activeElement).toBe(dialog)
  })
})
