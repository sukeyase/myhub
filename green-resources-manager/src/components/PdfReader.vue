<template>
  <div class="pdf-reader">
    <!-- PDF 工具栏（仅缩放控制） -->
    <div class="pdf-toolbar">
      <div class="toolbar-right">
        <div class="reader-tool-group" role="group" aria-label="缩放">
          <button type="button" class="btn-toolbar btn-zoom-step" @click="zoomOut" :disabled="scale <= 0.5" title="缩小" aria-label="缩小">
            <AppIcon name="minus" decorative size="16" />
          </button>
          <span class="zoom-info">{{ Math.round(scale * 100) }}%</span>
          <button type="button" class="btn-toolbar btn-zoom-step" @click="zoomIn" :disabled="scale >= 3" title="放大" aria-label="放大">
            <AppIcon name="plus" decorative size="16" />
          </button>
        </div>
        <button type="button" class="btn-toolbar" @click="resetZoom" title="重置缩放" aria-label="重置缩放">
          <AppIcon name="refresh" decorative size="16" />
        </button>
      </div>
    </div>

    <!-- PDF 内容区域 -->
    <div class="pdf-content" ref="pdfContainer" :aria-busy="loading">
      <div v-if="loading" class="loading-content" role="status">
        <div class="loading-spinner" aria-hidden="true"></div>
        <p>正在加载 PDF...</p>
      </div>
      <div v-else-if="error" class="error-content" role="alert">
        <p>加载 PDF 失败: {{ error }}</p>
        <button type="button" class="btn-retry" @click="loadPdf">重试</button>
      </div>
      <div v-else class="pdf-pages">
        <canvas
          v-for="pageNum in visiblePages"
          :key="pageNum"
          :ref="el => setPageRef(el as HTMLCanvasElement | null, pageNum)"
          :data-page="pageNum"
          class="pdf-page"
          :aria-label="`第 ${pageNum} 页`"
        ></canvas>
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
// @ts-expect-error Vite returns the URL of the PDF.js worker bundled with the same version.
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import AppIcon from './common/AppIcon.vue'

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
  components: { AppIcon },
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
    const canvases = new Map<number, HTMLCanvasElement>()
    const renders = new Map<HTMLCanvasElement, CanvasRender>()
    const visiblePages = computed(() => {
      const first = Math.max(1, currentPage.value - 1)
      const last = Math.min(totalPages.value, currentPage.value + 1)
      return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index)
    })

    let mounted = false
    let activeRequest: ReaderRequest | undefined
    let renderRevision = 0
    let pendingScroll: ReadingAnchor | undefined

    function owns(request: ReaderRequest) {
      return mounted && activeRequest === request && !request.abort.signal.aborted
    }

    function cancelRenders() {
      ++renderRevision
      for (const job of renders.values()) {
        if (job.cancelled) continue
        job.cancelled = true
        job.task.cancel()
      }
      return renderRevision
    }

    function release(request: ReaderRequest | undefined) {
      if (!request || request.abort.signal.aborted) return
      request.abort.abort()
      const owner = request.document ?? request.loadingTask
      if (owner) void owner.destroy().catch(() => undefined)
    }

    function setPageRef(canvas: HTMLCanvasElement | null, page: number) {
      if (canvas) canvases.set(page, canvas)
      else canvases.delete(page)
    }

    async function drawPage(document: PdfDocument, number: number, zoom: number, isCurrent: () => boolean) {
      const page = await document.getPage(number)
      if (!isCurrent()) return
      const canvas = canvases.get(number)
      if (!canvas) return

      // PDF.js permits only one render task per canvas until cancellation settles.
      const previous = renders.get(canvas)
      if (previous) await previous.task.promise.catch(() => undefined)
      if (!isCurrent() || canvases.get(number) !== canvas) return

      const context = canvas.getContext('2d')
      if (!context) throw new Error('无法绘制 PDF 页面')
      const viewport = page.getViewport({ scale: zoom })
      const pixelRatio = window.devicePixelRatio || 1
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
      } finally {
        if (renders.get(canvas) === job) renders.delete(canvas)
      }
    }

    function readingTop(container: HTMLDivElement) {
      const inset = parseFloat(getComputedStyle(container).paddingTop) || 0
      return container.getBoundingClientRect().top + inset
    }

    function captureReadingAnchor(): ReadingAnchor | undefined {
      const container = pdfContainer.value
      if (!container) return
      const top = readingTop(container)

      for (const page of visiblePages.value) {
        const bounds = canvases.get(page)?.getBoundingClientRect()
        if (bounds && bounds.height > 0 && bounds.bottom > top) {
          return { page, fraction: Math.max(0, (top - bounds.top) / bounds.height) }
        }
      }
    }

    function restoreReadingAnchor({ page, fraction }: ReadingAnchor) {
      const container = pdfContainer.value
      const canvas = canvases.get(page)
      if (!container || !canvas) return
      const bounds = canvas.getBoundingClientRect()
      const top = container.scrollTop + bounds.top + fraction * bounds.height - readingTop(container)
      container.scrollTo?.({ top, behavior: 'auto' })
    }

    async function renderViewport(request: ReaderRequest) {
      const document = request.document
      if (!document || !owns(request)) return
      const revision = cancelRenders()
      const isCurrent = () => owns(request) && revision === renderRevision
      const pages = visiblePages.value
      const zoom = scale.value

      await nextTick()
      if (!isCurrent()) return
      try {
        for (const number of pages) {
          if (!isCurrent()) return
          await drawPage(document, number, zoom, isCurrent)
        }
      } catch (failure) {
        if (isCurrent()) error.value = describeError(failure)
        return
      }
      if (!isCurrent()) return

      const anchor = pendingScroll
      pendingScroll = undefined
      if (anchor) restoreReadingAnchor(anchor)
    }

    function clampPage(page: number) {
      return Math.max(1, Math.min(totalPages.value, Math.trunc(page) || 1))
    }

    async function loadPdf() {
      if (!mounted) return
      const previous = activeRequest
      const request: ReaderRequest = { abort: new AbortController() }
      activeRequest = request
      cancelRenders()
      release(previous)
      pendingScroll = undefined
      canvases.clear()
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
        pendingScroll = { page: currentPage.value, fraction: 0 }
        await renderViewport(request)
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
      const next = clampPage(page)
      if (next === currentPage.value) return
      currentPage.value = next
      // The parent can close while the canvases are still drawing. Record the selection now.
      if (report) emit('page-changed', next)
      pendingScroll = { page: next, fraction: 0 }
      void renderViewport(request)
    }

    function changeScale(next: number) {
      if (!mounted) return
      const zoom = Math.min(3, Math.max(0.5, next))
      if (zoom === scale.value) return
      // A superseded render may already have resized a neighboring canvas.
      pendingScroll ??= captureReadingAnchor()
      scale.value = zoom
      emit('scale-changed', zoom)
      if (activeRequest && !error.value) void renderViewport(activeRequest)
    }

    watch(() => props.filePath, () => { void loadPdf() })
    watch(() => props.initialPage, page => changePage(page, false))
    onMounted(() => {
      mounted = true
      void loadPdf()
    })
    onBeforeUnmount(() => {
      mounted = false
      cancelRenders()
      release(activeRequest)
      activeRequest = undefined
      canvases.clear()
    })

    return {
      loading, error, currentPage, totalPages, scale, pdfContainer, visiblePages,
      setPageRef, loadPdf,
      previousPage: () => changePage(currentPage.value - 1, true),
      nextPage: () => changePage(currentPage.value + 1, true),
      zoomIn: () => changeScale(scale.value + 0.25),
      zoomOut: () => changeScale(scale.value - 0.25),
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

.pdf-content {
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
  gap: var(--reader-inset, 16px);
  width: max-content;
  min-width: 100%;
}

.pdf-page {
  display: block;
  flex: none;
  background: #fff;
  box-shadow: 0 0 0 1px var(--reader-line, var(--border-color)), var(--reader-paper-shadow, var(--shadow-md));
}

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

