<template>
  <div class="pdf-reader" :class="{ 'pdf-reader--dim': dimPages }" @keydown="onReaderKey">
    <div class="pdf-toolbar">
      <div class="toolbar-right">
        <button type="button" class="btn-toolbar" :disabled="!totalPages" :aria-expanded="sidebarOpen"
          aria-controls="pdf-navigation-panel" @click="toggleSidebar">{{ outline.length ? '目录' : '缩略图' }}</button>
        <AppSegmentedControl
          :model-value="fitMode"
          :options="fitOptions"
          aria-label="页面适应方式"
          @update:model-value="changeFit"
        />
        <button type="button" class="btn-toolbar pdf-dim-toggle" :aria-pressed="dimPages"
          @click="dimPages = !dimPages">柔和反色</button>
        <div class="reader-tool-group" role="group" aria-label="缩放">
          <button type="button" class="btn-toolbar btn-zoom-step" @click="zoomOut" :disabled="displayScale <= 0.5" title="缩小" aria-label="缩小">
            <AppIcon name="minus" decorative size="16" />
          </button>
          <span class="zoom-info">{{ Math.round(displayScale * 100) }}%</span>
          <button type="button" class="btn-toolbar btn-zoom-step" @click="zoomIn" :disabled="displayScale >= 3" title="放大" aria-label="放大">
            <AppIcon name="plus" decorative size="16" />
          </button>
        </div>
        <button type="button" class="btn-toolbar" @click="resetZoom" title="重置缩放" aria-label="重置缩放">
          <AppIcon name="refresh" decorative size="16" />
        </button>
      </div>
    </div>

    <div class="pdf-body">
      <aside v-if="sidebarOpen" id="pdf-navigation-panel" ref="thumbnailPanel" class="pdf-sidebar"
        :aria-label="outline.length ? 'PDF 目录' : 'PDF 缩略图'" @scroll="updateThumbnails">
        <template v-if="outline.length">
          <PdfOutlineList :entries="outline" @select="openDestination" />
        </template>
        <template v-else>
          <button v-for="slot in slots" :key="slot.page" type="button" class="pdf-thumbnail"
            :aria-current="slot.page === currentPage ? 'page' : undefined"
            @click="changePage(slot.page, true)">
            <canvas v-if="thumbnailPages.has(slot.page)" :ref="el => setThumbnailRef(el as HTMLCanvasElement | null, slot.page)"
              :data-thumbnail="slot.page" aria-hidden="true"></canvas>
            <span>第 {{ slot.page }} 页</span>
          </button>
        </template>
      </aside>
      <!-- PDF 内容区域 -->
      <div class="pdf-content" ref="pdfContainer" tabindex="0" aria-label="PDF 页面" :aria-busy="loading" @scroll="onScroll">
        <div v-if="loading" class="loading-content" role="status">
          <div class="loading-spinner" aria-hidden="true"></div>
          <p>正在加载 PDF...</p>
        </div>
        <div v-else-if="error" class="error-content" role="alert">
          <p>加载 PDF 失败: {{ error }}</p>
          <button type="button" class="btn-retry" @click="loadPdf">重试</button>
        </div>
        <div v-else class="pdf-pages">
          <div v-for="slot in slots" :key="slot.page" class="pdf-page-slot" :data-page-slot="slot.page"
            :style="{ width: slot.width + 'px', height: slot.height + 'px' }">
            <canvas v-if="visiblePages.has(slot.page)"
              :ref="el => setPageRef(el as HTMLCanvasElement | null, slot.page)" :data-page="slot.page"
              class="pdf-page" :aria-label="'第 ' + slot.page + ' 页'"></canvas>
          </div>
          <div v-if="tailHeight" aria-hidden="true" :style="{ height: tailHeight + 'px' }"></div>
        </div>
      </div>

    </div>

    <!-- 底部导航栏 -->
    <nav class="pdf-navigation" aria-label="PDF 分页">
      <button type="button" class="btn-nav" @click="previousPage" :disabled="currentPage <= 1" title="上一页">
        <AppIcon name="chevron-left" decorative size="14" />
        上一页
      </button>
      <span class="page-info" aria-live="polite">
        <template v-if="totalPages">第 <strong>{{ currentPage }}</strong> / {{ totalPages }} 页</template>
      </span>
      <input v-model="pageInput" class="pdf-page-input" type="text" inputmode="numeric" aria-label="跳转页码"
        :disabled="!totalPages" @keydown.enter.prevent="submitPage" @blur="pageInput = String(currentPage)" />
      <button type="button" class="btn-nav" @click="nextPage" :disabled="currentPage >= totalPages" title="下一页">
        下一页
        <AppIcon name="chevron-right" decorative size="14" />
      </button>
    </nav>
  </div>
</template>

<script lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import AppSegmentedControl from './common/AppSegmentedControl.vue'
import AppIcon from './common/AppIcon.vue'
import PdfOutlineList, { type OutlineEntry } from './PdfOutlineList.vue'

type CompatiblePromise = PromiseConstructor & {
  try?: <T>(action: () => T | PromiseLike<T>) => Promise<T>
  withResolvers?: <T>() => {
    promise: Promise<T>
    resolve: (value: T | PromiseLike<T>) => void
    reject: (reason?: unknown) => void
  }
}

// PDF.js also runs on Electron's Chromium before these Promise methods were added.
const pdfPromise = Promise as CompatiblePromise
pdfPromise.try ??= <T,>(action: () => T | PromiseLike<T>) =>
  new Promise<T>(resolve => resolve(action()))
pdfPromise.withResolvers ??= <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept
    reject = decline
  })
  return { promise, resolve, reject }
}
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

type PdfLoadingTask = ReturnType<typeof pdfjsLib.getDocument>
type PdfDocument = Awaited<PdfLoadingTask['promise']>
type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>
type PdfRenderTask = ReturnType<PdfPage['render']>

interface ReaderRequest {
  abort: AbortController
  loadingTask?: PdfLoadingTask
  document?: PdfDocument
  pages: Map<number, PageUse>
}

interface PageUse {
  page: Promise<PdfPage>
  count: number
}

interface PageSize {
  width: number
  height: number
}

interface CanvasRender {
  task: PdfRenderTask
  cancelled: boolean
}

interface ReadingAnchor {
  page: number
  fraction: number
}

async function openSource(filePath: string, signal: AbortSignal): Promise<{ data: ArrayBuffer } | { url: string }> {
  if (!filePath) throw new Error('没有可打开的 PDF 文件')
  const bridge = window.electronAPI
  if (bridge?.readPdfFileBytes) {
    const bytes = await bridge.readPdfFileBytes(filePath)
    if (signal.aborted) throw signal.reason
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0) throw new Error('无法读取 PDF 文件')
    return { data: bytes }
  }

  // Older preloads can still produce a resolved file URL; prefer it over
  // fetch(data:) so the CSP does not need to allow data: connections.
  if (bridge?.getFileUrl) {
    const result = await bridge.getFileUrl(filePath)
    if (signal.aborted) throw signal.reason
    if (result?.success && typeof result.url === 'string' && result.url) return { url: result.url }
  }

  // Compatibility path for older and browser-only contexts.
  if (!bridge?.readFileAsDataUrl) return { url: filePath }

  const source = await bridge.readFileAsDataUrl(filePath)
  if (signal.aborted) throw signal.reason
  if (typeof source !== 'string' || !source.startsWith('data:')) {
    throw new Error('无法读取 PDF 文件')
  }
  const response = await fetch(source, { signal })
  if (!response.ok) throw new Error('无法读取 PDF 文件')
  return { data: await response.arrayBuffer() }
}

function describeError(error: unknown) {
  const message = error instanceof Error ? error.message : '未知错误'
  if (error instanceof Error && ['InvalidPDFException', 'MissingPDFException'].includes(error.name)) {
    return 'PDF 文件无效或损坏: ' + message
  }
  return message
}

export default {
  name: 'PdfReader',
  components: { AppIcon, AppSegmentedControl, PdfOutlineList },
  props: {
    filePath: { type: String, required: true },
    initialPage: { type: Number, default: 1 },
    initialScale: { type: Number, default: 1 },
  },
  emits: ['page-changed', 'scale-changed'],
  setup(props, { emit }) {
    const loading = ref(true)
    const error = ref<string | null>(null)
    const currentPage = ref(Math.max(1, Math.trunc(props.initialPage) || 1))
    const totalPages = ref(0)
    const scale = ref(Math.min(3, Math.max(0.5, props.initialScale || 1)))
    const pdfContainer = ref<HTMLDivElement | null>(null)
    const thumbnailPanel = ref<HTMLElement | null>(null)
    const pageInput = ref(String(currentPage.value))
    const sidebarOpen = ref(false)
    const dimPages = ref(false)
    const outline = ref<OutlineEntry[]>([])
    const fitMode = ref<'width' | 'page' | null>(null)
    const fitOptions = computed(() => [
      { value: 'width', label: '适应宽度', disabled: !totalPages.value },
      { value: 'page', label: '适应页面', disabled: !totalPages.value },
    ] as const)
    const stageSize = ref({ width: 0, height: 0 })
    const pageSizes = ref(new Map<number, PageSize>())
    const visiblePages = ref(new Set<number>())
    const thumbnailPages = ref(new Set<number>())
    const canvases = new Map<number, HTMLCanvasElement>()
    const thumbnails = new Map<number, HTMLCanvasElement>()
    const renders = new Map<HTMLCanvasElement, CanvasRender>()
    const pendingDraws = new WeakMap<HTMLCanvasElement, { zoom: number }>()
    const bufferedPages = new WeakMap<HTMLCanvasElement, () => void>()
    const painted = new WeakMap<HTMLCanvasElement, number>()
    const pageGap = 16
    const thumbnailHeight = 132
    const defaultSize = { width: 600, height: 800 }
    const slots = computed(() => {
      const fallback = pageSizes.value.get(1) ?? defaultSize
      let top = 0
      return Array.from({ length: totalPages.value }, (_, index) => {
        const page = index + 1
        const size = pageSizes.value.get(page) ?? fallback
        const widthFit = stageSize.value.width / size.width
        const heightFit = stageSize.value.height / size.height
        let zoom = scale.value
        if (fitMode.value && widthFit > 0) {
          zoom = fitMode.value === 'page' && heightFit > 0 ? Math.min(widthFit, heightFit) : widthFit
        }
        const slot = { page, top, width: size.width * zoom, height: size.height * zoom, zoom }
        top += slot.height + pageGap
        return slot
      })
    })
    const displayScale = computed(() => slots.value[currentPage.value - 1]?.zoom ?? scale.value)
    const tailHeight = computed(() => {
      const last = slots.value[slots.value.length - 1]
      return last ? Math.max(0, stageSize.value.height - last.height - pageGap) : 0
    })

    let mounted = false
    let activeRequest: ReaderRequest | undefined
    let resizeObserver: ResizeObserver | undefined
    let pendingScroll: ReadingAnchor | undefined
    let programmaticScrollTop: number | undefined
    let layoutRevision = 0
    let destinationRevision = 0

    function owns(request: ReaderRequest) {
      return mounted && activeRequest === request && !request.abort.signal.aborted
    }

    function clearCanvas(canvas: HTMLCanvasElement) {
      canvas.width = 0
      canvas.height = 0
      painted.delete(canvas)
    }

    function cancelCanvas(canvas: HTMLCanvasElement) {
      pendingDraws.delete(canvas)
      const job = renders.get(canvas)
      if (job && !job.cancelled) {
        job.cancelled = true
        job.task.cancel()
      }
      clearCanvas(canvas)
      bufferedPages.get(canvas)?.()
      bufferedPages.delete(canvas)
    }

    function retainPage(request: ReaderRequest, document: PdfDocument, number: number) {
      let use = request.pages.get(number)
      if (!use) {
        use = { page: document.getPage(number), count: 0 }
        request.pages.set(number, use)
      }
      const retained = use
      retained.count++
      return {
        page: retained.page,
        release() {
          if (--retained.count !== 0) return
          request.pages.delete(number)
          // The render promise and page lookup have settled before the last release.
          void retained.page.then(page => {
            if (!request.pages.has(number)) page.cleanup()
          }, () => undefined)
        },
      }
    }

    function release(request: ReaderRequest | undefined) {
      if (!request || request.abort.signal.aborted) return
      request.abort.abort()
      const owner = request.document ?? request.loadingTask
      if (owner) void owner.destroy().catch(() => undefined)
    }

    function assignCanvas(map: Map<number, HTMLCanvasElement>, canvas: HTMLCanvasElement | null, page: number) {
      const previous = map.get(page)
      if (previous === canvas) return
      if (previous) cancelCanvas(previous)
      if (canvas) map.set(page, canvas)
      else map.delete(page)
    }

    function setPageRef(canvas: HTMLCanvasElement | null, page: number) {
      assignCanvas(canvases, canvas, page)
    }

    function setThumbnailRef(canvas: HTMLCanvasElement | null, page: number) {
      assignCanvas(thumbnails, canvas, page)
    }

    function pageAt(offset: number) {
      const pages = slots.value
      let first = 0
      let last = pages.length - 1
      while (first < last) {
        const middle = Math.floor((first + last) / 2)
        if (pages[middle].top + pages[middle].height <= offset) first = middle + 1
        else last = middle
      }
      return pages[first]
    }

    function captureAnchor(): ReadingAnchor | undefined {
      const offset = pdfContainer.value?.scrollTop ?? 0
      const slot = pageAt(offset)
      if (slot) return { page: slot.page, fraction: Math.max(0, (offset - slot.top) / slot.height) }
    }

    function refreshStage() {
      const container = pdfContainer.value
      if (!container) return
      const style = getComputedStyle(container)
      const padding = (value: string) => parseFloat(value) || 0
      const width = Math.max(0, container.clientWidth - padding(style.paddingLeft) - padding(style.paddingRight))
      const height = Math.max(0, container.clientHeight - padding(style.paddingTop) - padding(style.paddingBottom))
      if (width === stageSize.value.width && height === stageSize.value.height) return
      const anchor = pendingScroll ?? captureAnchor()
      stageSize.value = { width, height }
      if (anchor) void restoreAnchor(anchor)
    }

    function trackWindow(offset: number, report: boolean) {
      const first = pageAt(offset)
      if (!first) return
      const bottom = offset + Math.max(1, stageSize.value.height) - 1
      const last = pageAt(bottom) ?? first
      const pages = new Set<number>()
      for (let page = Math.max(1, first.page - 2); page <= Math.min(totalPages.value, last.page + 2); page++) {
        pages.add(page)
      }
      if (report && currentPage.value !== first.page) {
        currentPage.value = first.page
        emit('page-changed', first.page)
      }
      if (pages.size === visiblePages.value.size && [...pages].every(page => visiblePages.value.has(page))) return
      visiblePages.value = pages
      void drawVisible()
    }

    function onScroll() {
      const offset = pdfContainer.value?.scrollTop ?? 0
      if (offset === programmaticScrollTop) return
      programmaticScrollTop = undefined
      ++destinationRevision
      ++layoutRevision
      pendingScroll = undefined
      trackWindow(offset, true)
    }

    async function restoreAnchor(anchor: ReadingAnchor) {
      pendingScroll = anchor
      const revision = ++layoutRevision
      const slot = slots.value[anchor.page - 1]
      if (!slot) {
        pendingScroll = undefined
        return
      }
      const top = slot.top + anchor.fraction * slot.height
      trackWindow(top, false)
      await nextTick()
      if (revision !== layoutRevision || !mounted) return
      const container = pdfContainer.value
      if (container && Math.abs(top - container.scrollTop) >= 0.5) {
        if (container.scrollTo) container.scrollTo({ top, behavior: 'auto' })
        else container.scrollTop = top
        programmaticScrollTop = container.scrollTop
      }
      pendingScroll = undefined
      void drawVisible()
    }

    function rememberSize(page: number, size: PageSize) {
      if (pageSizes.value.has(page) || !size.width || !size.height) return
      const estimated = pageSizes.value.get(1) ?? defaultSize
      const anchor = pendingScroll ?? captureAnchor()
      pageSizes.value.set(page, size)
      if (anchor && (estimated.width !== size.width || estimated.height !== size.height)) void restoreAnchor(anchor)
    }

    async function paint(
      request: ReaderRequest,
      canvasesByPage: Map<number, HTMLCanvasElement>,
      number: number,
      canvas: HTMLCanvasElement,
      zoom: number,
      thumbnail: boolean,
    ) {
      const document = request.document
      if (!document || painted.get(canvas) === zoom || pendingDraws.get(canvas)?.zoom === zoom) return
      cancelCanvas(canvas)
      const draw = { zoom }
      pendingDraws.set(canvas, draw)
      const isCurrent = () => owns(request) && canvasesByPage.get(number) === canvas && pendingDraws.get(canvas) === draw
      let releasePage: (() => void) | undefined
      try {
        const waiting = renders.get(canvas)
        if (waiting) await waiting.task.promise.catch(() => undefined)
        if (!isCurrent()) return
        const use = retainPage(request, document, number)
        releasePage = use.release
        const page = await use.page
        if (!isCurrent()) return
        const natural = page.getViewport({ scale: 1 })
        rememberSize(number, natural)
        const renderScale = thumbnail ? Math.min(88 / natural.width, 102 / natural.height) : slots.value[number - 1]?.zoom
        if (!renderScale) return
        const viewport = renderScale === 1 ? natural : page.getViewport({ scale: renderScale })
        const context = canvas.getContext('2d')
        if (!context) throw new Error('无法绘制 PDF 页面')
        const pixelRatio = thumbnail ? 1 : Math.min(
          window.devicePixelRatio || 1,
          8192 / Math.max(viewport.width, viewport.height),
          Math.sqrt(16_000_000 / (viewport.width * viewport.height)),
        )
        canvas.width = Math.max(1, Math.ceil(viewport.width * pixelRatio))
        canvas.height = Math.max(1, Math.ceil(viewport.height * pixelRatio))
        canvas.style.width = viewport.width + 'px'
        canvas.style.height = viewport.height + 'px'
        const task = page.render({
          canvas: null,
          canvasContext: context,
          viewport,
          transform: pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0],
        })
        const job = { task, cancelled: false }
        renders.set(canvas, job)
        try {
          await task.promise
          if (isCurrent()) {
            painted.set(canvas, thumbnail ? zoom : renderScale)
            bufferedPages.set(canvas, use.release)
            releasePage = undefined
          }
        } finally {
          if (renders.get(canvas) === job) renders.delete(canvas)
        }
      } catch (failure) {
        if (isCurrent() && !thumbnail) error.value = describeError(failure)
      } finally {
        if (isCurrent()) pendingDraws.delete(canvas)
        releasePage?.()
      }
    }

    async function drawVisible() {
      const request = activeRequest
      if (!request?.document || !owns(request)) return
      await nextTick()
      if (!owns(request)) return
      for (const [number, canvas] of canvases) {
        const slot = slots.value[number - 1]
        if (slot && visiblePages.value.has(number)) void paint(request, canvases, number, canvas, slot.zoom, false)
      }
    }

    async function updateThumbnails(event?: Event) {
      const request = activeRequest
      if (!request?.document || !owns(request) || !sidebarOpen.value || outline.value.length) return
      const panel = (event?.currentTarget as HTMLElement | undefined) ?? thumbnailPanel.value
      const first = Math.floor((panel?.scrollTop ?? 0) / thumbnailHeight) + 1
      const last = Math.min(totalPages.value, first + Math.ceil((panel?.clientHeight || stageSize.value.height) / thumbnailHeight) + 1)
      thumbnailPages.value = new Set(Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index))
      await nextTick()
      if (!owns(request)) return
      for (const [number, canvas] of thumbnails) void paint(request, thumbnails, number, canvas, 1, true)
    }

    function toggleSidebar() {
      sidebarOpen.value = !sidebarOpen.value
      if (sidebarOpen.value) void updateThumbnails()
    }

    async function readOutline(request: ReaderRequest, document: PdfDocument) {
      try {
        const entries = await document.getOutline()
        if (owns(request)) outline.value = entries ?? []
      } catch {
        // A PDF with unreadable bookmarks can still use the thumbnail navigator.
      }
    }

    async function openDestination(destination: OutlineEntry['dest']) {
      const request = activeRequest
      const document = request?.document
      if (!request || !document || !destination) return
      const revision = ++destinationRevision
      try {
        const explicit = typeof destination === 'string' ? await document.getDestination(destination) : destination
        if (!explicit?.length || !owns(request) || revision !== destinationRevision) return
        const target = explicit[0]
        let index = -1
        if (typeof target === 'number' && Number.isInteger(target)) index = target
        else if (target && typeof target === 'object') index = await document.getPageIndex(target)
        if (owns(request) && revision === destinationRevision && index >= 0 && index < totalPages.value) {
          changePage(index + 1, true)
        }
      } catch {
        // Malformed and external destinations have no page to jump to.
      }
    }

    function clampPage(page: number) {
      return Math.max(1, Math.min(totalPages.value, Math.trunc(page) || 1))
    }

    async function loadPdf() {
      if (!mounted) return
      const previous = activeRequest
      const request: ReaderRequest = { abort: new AbortController(), pages: new Map() }
      activeRequest = request
      ++layoutRevision
      ++destinationRevision
      for (const canvas of [...canvases.values(), ...thumbnails.values()]) cancelCanvas(canvas)
      release(previous)
      pendingScroll = undefined
      programmaticScrollTop = undefined
      outline.value = []
      sidebarOpen.value = false
      pageSizes.value = new Map()
      visiblePages.value = new Set()
      thumbnailPages.value = new Set()
      error.value = null
      loading.value = true
      totalPages.value = 0

      try {
        const source = await openSource(props.filePath, request.abort.signal)
        if (!owns(request)) return
        request.loadingTask = pdfjsLib.getDocument({ ...source, verbosity: 0 })
        const document = await request.loadingTask.promise
        if (!owns(request)) return
        request.document = document
        if (!Number.isInteger(document.numPages) || document.numPages < 1) {
          throw new Error('PDF 没有可阅读的页面')
        }
        totalPages.value = document.numPages
        currentPage.value = clampPage(props.initialPage)
        loading.value = false
        void readOutline(request, document)
        await restoreAnchor({ page: currentPage.value, fraction: 0 })
      } catch (failure) {
        if (!owns(request)) return
        error.value = describeError(failure)
        loading.value = false
        release(request)
      }
    }

    function changePage(page: number, report: boolean) {
      const request = activeRequest
      if (!request?.document || !owns(request) || error.value) return
      ++destinationRevision
      const next = clampPage(page)
      const changed = next !== currentPage.value
      if (!changed && !report) return
      currentPage.value = next
      pageInput.value = String(next)
      // The parent can close while the canvases are still drawing.
      if (changed && report) emit('page-changed', next)
      void restoreAnchor({ page: next, fraction: 0 })
    }

    function submitPage() {
      const query = pageInput.value.trim()
      const page = /^\d+$/.test(query) ? Number(query) : NaN
      if (Number.isFinite(page)) changePage(page, true)
      pageInput.value = String(currentPage.value)
    }

    function onReaderKey(event: KeyboardEvent) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.defaultPrevented) return
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"], .app-segmented')) return
      const keys: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, PageUp: -1, ArrowRight: 1, ArrowDown: 1, PageDown: 1 }
      if (!(event.key in keys) || !totalPages.value) return
      event.preventDefault()
      changePage(currentPage.value + keys[event.key], true)
    }

    function changeFit(mode: 'width' | 'page') {
      const anchor = pendingScroll ?? captureAnchor()
      fitMode.value = mode
      if (anchor) void restoreAnchor(anchor)
    }

    function changeScale(next: number) {
      if (!mounted) return
      const zoom = Math.min(3, Math.max(0.5, next))
      if (zoom === scale.value && !fitMode.value) return
      const anchor = pendingScroll ?? captureAnchor()
      fitMode.value = null
      scale.value = zoom
      emit('scale-changed', zoom)
      if (anchor) void restoreAnchor(anchor)
    }

    watch(() => props.filePath, () => { void loadPdf() })
    watch(stageSize, () => { void updateThumbnails() })
    watch(() => props.initialPage, page => changePage(page, false))
    watch(currentPage, page => { pageInput.value = String(page) })
    onMounted(() => {
      mounted = true
      refreshStage()
      if (typeof ResizeObserver !== 'undefined' && pdfContainer.value) {
        resizeObserver = new ResizeObserver(refreshStage)
        resizeObserver.observe(pdfContainer.value)
      }
      void loadPdf()
    })
    onBeforeUnmount(() => {
      mounted = false
      resizeObserver?.disconnect()
      for (const canvas of [...canvases.values(), ...thumbnails.values()]) cancelCanvas(canvas)
      release(activeRequest)
      activeRequest = undefined
      canvases.clear()
      thumbnails.clear()
    })

    return {
      loading, error, currentPage, totalPages, displayScale, pdfContainer, visiblePages,
      slots, tailHeight, outline, thumbnailPanel, sidebarOpen, toggleSidebar, openDestination, thumbnailPages, updateThumbnails,
      setPageRef, setThumbnailRef, loadPdf, changePage, onScroll, onReaderKey, pageInput, submitPage,
      dimPages, fitMode, fitOptions, changeFit,
      previousPage: () => changePage(currentPage.value - 1, true),
      nextPage: () => changePage(currentPage.value + 1, true),
      zoomIn: () => changeScale(displayScale.value + 0.25),
      zoomOut: () => changeScale(displayScale.value - 0.25),
      resetZoom: () => changeScale(1),
    }
  },
}
</script>

<style scoped>
.pdf-reader {
  container: pdf-reader / inline-size;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  background: var(--reader-stage, var(--bg-secondary));
  color: var(--text-primary);
  font-family: var(--font-family-base);
}

.pdf-toolbar,
.pdf-navigation {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--spacing-sm);
  padding: 6px var(--reader-inset, 12px);
  background: var(--reader-chrome, var(--surface-chrome-background, var(--bg-card)));
  border-color: var(--reader-line, var(--border-color));
  border-style: solid;
  border-width: 0;
}

.pdf-toolbar { justify-content: flex-end; border-bottom-width: 1px; }
.pdf-navigation { justify-content: center; border-top-width: 1px; }

.toolbar-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-xs);
}

.btn-toolbar,
.btn-nav,
.btn-retry {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-xs);
  min-height: var(--control-min-block-size);
  box-sizing: border-box;
  padding: var(--spacing-xs) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--reader-group, var(--action-secondary-bg, var(--bg-card)));
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  cursor: pointer;
}

.btn-toolbar { min-width: var(--control-min-block-size); padding-inline: var(--spacing-sm); }
.btn-zoom-step { border-color: transparent; background: transparent; }

.btn-toolbar:hover:not(:disabled),
.btn-nav:hover:not(:disabled) {
  background: var(--action-secondary-hover, var(--bg-tertiary));
  border-color: var(--border-color-strong, var(--border-color));
}

.btn-toolbar:focus-visible,
.btn-nav:focus-visible,
.btn-retry:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.btn-toolbar:disabled,
.btn-nav:disabled {
  background: transparent;
  color: var(--text-disabled);
  border-color: var(--border-color);
  cursor: default;
}

.zoom-info,
.page-info {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.zoom-info { min-width: 4.5em; }
.page-info {
  min-width: min(8rem, 30%);
  padding: 6px 8px;
  overflow-wrap: anywhere;
}
.page-info strong { color: var(--text-primary); font-weight: var(--font-weight-semibold); }

.pdf-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}

.pdf-sidebar {
  flex: 0 0 min(14rem, 44%);
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--reader-chrome, var(--bg-card));
  border-inline-end: 1px solid var(--reader-line, var(--border-color));
}

.pdf-thumbnail {
  display: grid;
  place-content: center;
  justify-items: center;
  width: 100%;
  height: 132px;
  background: transparent;
  color: inherit;
  border: 0;
  border-bottom: 1px solid var(--reader-line, var(--border-color));
  font: inherit;
  cursor: pointer;
}

.pdf-thumbnail[aria-current="page"],
.btn-toolbar[aria-pressed="true"] {
  border-color: var(--color-primary);
  background: var(--action-secondary-hover, var(--bg-tertiary));
}

.pdf-sidebar button:focus-visible,
.pdf-page-input:focus-visible,
.pdf-content:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.pdf-page-input {
  width: 4.5em;
  min-height: var(--control-min-block-size);
  text-align: center;
  color: inherit;
  font: inherit;
  background: var(--reader-group, var(--bg-card));
  border: 1px solid var(--reader-line, var(--border-color));
  border-radius: var(--radius-md);
}

.pdf-dim-toggle { display: none; }
:global([data-color-scheme="dark"] .pdf-dim-toggle) { display: inline-flex; }
:global([data-color-scheme="dark"] .pdf-reader--dim :is(.pdf-page-slot, .pdf-thumbnail canvas)) {
  filter: invert(86%) hue-rotate(180deg);
}

.pdf-content {
  overflow-anchor: none;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  padding: var(--reader-inset, 16px);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.pdf-pages {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  width: max-content;
  min-width: 100%;
}

.pdf-page-slot {
  display: block;
  flex: none;
  background: #fff;
  box-shadow: 0 0 0 1px var(--reader-line, var(--border-color)), var(--reader-paper-shadow, var(--shadow-md));
}

.pdf-page { display: block; max-width: 100%; max-height: 100%; }

.loading-content,
.error-content {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  align-items: center;
  justify-content: center;
  min-height: 100%;
  box-sizing: border-box;
  padding: var(--spacing-md);
  color: var(--text-secondary);
  text-align: center;
  overflow-wrap: anywhere;
}

.loading-content p,
.error-content p { max-width: 100%; margin: 0; }

.loading-spinner {
  width: var(--control-min-block-size);
  height: var(--control-min-block-size);
  box-sizing: border-box;
  border: 3px solid var(--border-color-strong, var(--border-color));
  border-top-color: var(--color-primary);
  border-radius: 50%;
  animation: pdf-loading 0.9s linear infinite;
}

@keyframes pdf-loading { to { transform: rotate(1turn); } }

.btn-retry {
  background: var(--action-primary-bg, var(--color-primary));
  border-color: var(--action-primary-bg, var(--color-primary));
  color: var(--action-primary-fg);
}

.btn-retry:hover { background: var(--action-primary-hover, var(--color-primary-hover)); }

@container pdf-reader (max-width: 21rem) {
  .pdf-toolbar,
  .pdf-navigation { padding-inline: var(--spacing-sm); }
  .pdf-navigation { flex-wrap: wrap; }
  .pdf-navigation .page-info { order: -1; flex-basis: 100%; }
  .btn-nav { flex: 1 1 auto; }
  .pdf-content { padding: var(--spacing-sm); }
}

@media (prefers-reduced-motion: reduce) {
  .loading-spinner { animation: none; }
}
</style>

