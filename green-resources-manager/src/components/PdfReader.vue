<!-- The PDF reader includes layout styles adapted from GreenResourcesManager. Modified for myhub. See LICENSE.upstream.txt for the terms. -->
<template>
  <div class="pdf-reader">
    <!-- PDF 工具栏（仅缩放控制） -->
    <div class="pdf-toolbar">
      <div class="toolbar-right">
        <button type="button" class="btn-toolbar" @click="zoomOut" :disabled="scale <= 0.5" title="缩小">
          <span class="btn-icon">−</span>
        </button>
        <span class="zoom-info">{{ Math.round(scale * 100) }}%</span>
        <button type="button" class="btn-toolbar" @click="zoomIn" :disabled="scale >= 3" title="放大">
          <span class="btn-icon">+</span>
        </button>
        <button type="button" class="btn-toolbar" @click="resetZoom" title="重置缩放">
          <AppIcon name="home" decorative size="14" />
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
    <div class="pdf-navigation">
      <button type="button" class="btn-nav" @click="previousPage" :disabled="currentPage <= 1" title="上一页">
        <AppIcon name="chevron-left" decorative size="14" />
        上一页
      </button>
      <span class="page-info" aria-live="polite">
        第 {{ currentPage }} / {{ totalPages }} 页
      </span>
      <button type="button" class="btn-nav" @click="nextPage" :disabled="currentPage >= totalPages" title="下一页">
        下一页
        <AppIcon name="chevron-right" decorative size="14" />
      </button>
    </div>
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

async function openSource(filePath: string, signal: AbortSignal): Promise<{ data: ArrayBuffer } | { url: string }> {
  if (!filePath) throw new Error('没有可打开的 PDF 文件')
  const bridge = window.electronAPI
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
    let pendingScroll: ScrollBehavior | undefined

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

    function scrollToPage(page: number, behavior: ScrollBehavior) {
      const container = pdfContainer.value
      const canvas = canvases.get(page)
      if (!container || !canvas) return
      const inset = parseFloat(getComputedStyle(container).paddingTop) || 0
      const position = container.scrollTop + canvas.getBoundingClientRect().top - container.getBoundingClientRect().top - inset
      container.scrollTo?.({ top: position, behavior })
    }

    async function renderViewport(request: ReaderRequest) {
      const document = request.document
      if (!document || !owns(request)) return
      const revision = cancelRenders()
      const isCurrent = () => owns(request) && revision === renderRevision
      const page = currentPage.value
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

      const scroll = pendingScroll
      pendingScroll = undefined
      if (scroll) scrollToPage(page, scroll)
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
        pendingScroll = 'auto'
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
      pendingScroll = 'smooth'
      void renderViewport(request)
    }

    function changeScale(next: number) {
      if (!mounted) return
      const zoom = Math.min(3, Math.max(0.5, next))
      if (zoom === scale.value) return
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
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-primary);
}

.pdf-toolbar {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  padding: 10px 20px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-secondary);
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.btn-toolbar {
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  padding: 6px 12px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease;
  min-width: 32px;
  height: 32px;
}

.btn-toolbar:hover:not(:disabled) {
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border-color: var(--accent-color);
}

.btn-toolbar:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-nav {
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  padding: 8px 16px;
  border-radius: 6px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: background 0.3s ease;
  font-size: 14px;
  min-width: auto;
  height: auto;
}

.btn-nav:hover:not(:disabled) {
  background: var(--accent-hover);
}

.btn-nav:disabled {
  background: var(--bg-tertiary);
  color: var(--text-tertiary);
  cursor: not-allowed;
  opacity: 0.6;
}

.zoom-info {
  color: var(--text-secondary);
  font-size: 0.9rem;
  min-width: 80px;
  text-align: center;
}

.pdf-content {
  flex: 1;
  overflow-y: auto;
  overflow-x: auto;
  padding: 20px;
  background: var(--bg-primary);
}

.pdf-navigation {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 15px 20px;
  border-top: 1px solid var(--border-color);
  background: var(--bg-secondary);
  flex-shrink: 0;
}

.page-info {
  color: var(--text-secondary);
  font-size: 0.9rem;
  font-weight: 500;
  flex: 1;
  text-align: center;
}

.pdf-pages {
  min-width: 100%;
  width: max-content;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20px;
}

.pdf-page {
  display: block;
  margin: 0 auto;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  background: white;
}

.loading-content,
.error-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary);
}

.loading-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid var(--border-color);
  border-top: 3px solid var(--accent-color);
  border-radius: 50%;
  animation: spin 1s linear infinite;
  margin-bottom: 15px;
}

@keyframes spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

.btn-retry {
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  padding: 8px 16px;
  border-radius: 6px;
  cursor: pointer;
  margin-top: 10px;
  transition: background 0.3s ease;
}

.btn-retry:hover {
  background: var(--accent-hover);
}

@media (prefers-reduced-motion: reduce) {
  .loading-spinner { animation: none; }
}
</style>

