<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import AppModal from './common/AppModal.vue'
import { activateFocusTrap, getFocusableElements, isolateBackground } from '../utils/modalFocus'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import { useQuickLookPreview } from '../composables/useQuickLookPreview'
import type { QuickLookCurrentItem } from '../composables/useQuickLookContext'
import type { QuickLookOpenMode } from '../composables/useQuickLookContext'

interface Props {
  visible: boolean
  currentItem: QuickLookCurrentItem | null
  currentIndex: number
  itemCount: number
  returnFocus?: HTMLElement | null
}

const props = withDefaults(defineProps<Props>(), { returnFocus: null })
const emit = defineEmits<{
  close: []
  open: [mode: QuickLookOpenMode]
}>()

const { t, locale } = useI18n()
const appModalRef = ref<{ $el?: Element } | null>(null)
const disguiseMode = ref(isDisguiseModeEnabled())
const preview = useQuickLookPreview()
let ownedAudioElement: HTMLAudioElement | null = null
let ownedVideoElement: HTMLVideoElement | null = null
const previewVolume = ref(0.75)
let previewGeneration = 0
const mediaError = ref(false)
const IMAGE_ZOOM = 1.75
const imageZoom = ref<{ width: number; height: number; viewportHeight: number } | null>(null)
const previewElement = ref<HTMLElement | null>(null)

function resetImageZoom(): void {
  imageZoom.value = null
  if (previewElement.value) {
    previewElement.value.scrollLeft = 0
    previewElement.value.scrollTop = 0
  }
}

async function toggleImageZoom(event?: MouseEvent): Promise<void> {
  if (!props.visible || disguiseMode.value || preview.state.value.kind !== 'image' || mediaError.value) return
  const scroller = previewElement.value
  const image = scroller?.querySelector('img')
  if (!scroller || !image) return
  if (imageZoom.value) {
    resetImageZoom()
    return
  }
  const fit = image.getBoundingClientRect()
  if (!fit.width || !fit.height) return
  const viewport = scroller.getBoundingClientRect()
  const x = event ? Math.min(1, Math.max(0, (event.clientX - fit.left) / fit.width)) : 0.5
  const y = event ? Math.min(1, Math.max(0, (event.clientY - fit.top) / fit.height)) : 0.5
  const anchorX = event ? event.clientX - viewport.left : scroller.clientWidth / 2
  const anchorY = event ? event.clientY - viewport.top : scroller.clientHeight / 2
  imageZoom.value = { width: fit.width * IMAGE_ZOOM, height: fit.height * IMAGE_ZOOM, viewportHeight: viewport.height }

  await nextTick()
  if (!imageZoom.value || previewElement.value !== scroller || !image.isConnected) return
  scroller.scrollLeft = image.offsetLeft + image.offsetWidth * x - anchorX
  scroller.scrollTop = image.offsetTop + image.offsetHeight * y - anchorY
}
const pdfCanvas = ref<HTMLCanvasElement | null>(null)
const pdfLoading = ref(false)
const pdfPageCount = ref(0)
const pdfError = ref(false)

type CompatiblePromise = PromiseConstructor & {
  try?: <T>(action: () => T | PromiseLike<T>) => Promise<T>
  withResolvers?: <T>() => { promise: Promise<T>; resolve: (value: T | PromiseLike<T>) => void; reject: (reason?: unknown) => void }
}
const pdfPromise = Promise as CompatiblePromise
pdfPromise.try ??= <T,>(action: () => T | PromiseLike<T>) => new Promise<T>(resolve => resolve(action()))
pdfPromise.withResolvers ??= <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline })
  return { promise, resolve, reject }
}
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

let focusRelease: (() => void) | null = null
let modalCleanup: (() => void) | null = null
let opener: HTMLElement | null = null
let pdfGeneration = 0
let pdfLoadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null
type PdfDocument = Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>
type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>
type PdfRenderTask = ReturnType<PdfPage['render']>
let pdfRenderTask: PdfRenderTask | null = null

const modalTitle = computed(() => disguiseMode.value
  ? t('app.quickLook.title')
  : (props.currentItem?.title || t('app.quickLook.title')))
const previewKindLabel = computed(() => {
  const kind = preview.state.value.kind
  const key = kind === 'image' ? 'typeImage'
    : kind === 'video' ? 'typeVideo'
      : kind === 'audio' ? 'typeAudio'
        : kind === 'text' ? 'typeText'
          : kind === 'pdf' ? 'typePdf'
            : 'typeSummary'
  return t(`app.quickLook.${key}`)
})
const safeSubtitle = computed(() => disguiseMode.value ? '' : props.currentItem?.subtitle || '')
const safeSize = computed(() => {
  const size = preview.state.value.fileSize
  if (disguiseMode.value || size === null) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let value = size
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1 }
  const formatted = `${new Intl.NumberFormat(locale.value, { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value)} ${units[unit]}`
  return t('app.quickLook.fileSize', { size: formatted })
})

function isolateModalBackground(modalElement: HTMLElement): () => void {
  const appRoot = document.getElementById('app')
  if (!appRoot || !appRoot.contains(modalElement)) return () => undefined
  const teardowns: Array<() => void> = []
  let ancestor = modalElement.parentElement
  while (ancestor) {
    teardowns.push(isolateBackground({ modalElement, root: ancestor }))
    if (ancestor === appRoot) break
    ancestor = ancestor.parentElement
  }
  return () => {
    for (let index = teardowns.length - 1; index >= 0; index -= 1) teardowns[index]()
  }
}

function findModalRoot(): HTMLElement | null {
  const root = appModalRef.value?.$el
  return root instanceof HTMLElement ? root : null
}

function findDialog(): HTMLElement | null {
  return findModalRoot()?.querySelector<HTMLElement>('.quicklook-modal__content') ?? null
}

function releaseModalFocus(restore: boolean): void {
  const ownedFocusSession = focusRelease !== null || modalCleanup !== null || opener !== null
  focusRelease?.()
  focusRelease = null
  modalCleanup?.()
  modalCleanup = null
  const target = opener
  opener = null
  if (!restore || !ownedFocusSession) return
  if (target?.isConnected && !target.closest('[inert], [aria-hidden="true"]')) {
    try { target.focus({ preventScroll: true }); return } catch { /* use the main surface below */ }
  }
  const main = document.querySelector<HTMLElement>('main.grm-desktop-frame__main')
  if (!main) return
  try { (getFocusableElements(main)[0] ?? main).focus({ preventScroll: true }) } catch { /* ignore focus failures */ }
}

async function activateModalFocus(): Promise<void> {
  await nextTick()
  const dialog = findDialog()
  const root = findModalRoot()
  if (!props.visible || !dialog || !root || focusRelease) return
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-label', modalTitle.value)
  dialog.setAttribute('tabindex', '-1')
  focusRelease = activateFocusTrap({
    container: dialog,
    initialFocus: dialog.querySelector<HTMLElement>('.fun-modal__close') ?? dialog,
  })
  modalCleanup = isolateModalBackground(root)
}

function stopMediaElement(element: HTMLMediaElement | null): void {
  if (!element) return
  try { element.pause() } catch { /* media may already be detached */ }
  element.removeAttribute('src')
  try { element.load() } catch { /* browser media engine may already be closed */ }
}

function setAudioElement(value: Element | null): void {
  if (value instanceof HTMLAudioElement) {
    value.volume = previewVolume.value
    ownedAudioElement = value
    return
  }
  if (ownedAudioElement) stopMediaElement(ownedAudioElement)
  ownedAudioElement = null
}

function setVideoElement(value: Element | null): void {
  if (value instanceof HTMLVideoElement) {
    value.volume = previewVolume.value
    ownedVideoElement = value
    return
  }
  if (ownedVideoElement) stopMediaElement(ownedVideoElement)
  ownedVideoElement = null
}

function releaseMedia(): void {
  previewGeneration += 1
  stopMediaElement(ownedAudioElement)
  stopMediaElement(ownedVideoElement)
  ownedAudioElement = null
  ownedVideoElement = null
}

function rememberVolume(event: Event): void {
  const element = event.currentTarget
  if (element instanceof HTMLMediaElement) previewVolume.value = element.volume
}

function handleMediaError(event: Event): void {
  mediaError.value = true
  const element = event.currentTarget
  if (element instanceof HTMLMediaElement) stopMediaElement(element)
}

let disguiseListener: (() => void) | null = null
function refreshDisguiseMode(): void {
  const next = isDisguiseModeEnabled()
  if (next === disguiseMode.value) return
  resetImageZoom()
  disguiseMode.value = next
  releaseMedia()
  if (next) {
    preview.clear()
    clearPdf()
  } else if (props.visible && props.currentItem) {
    void preview.load(props.currentItem, false)
  }
}

watch(() => [props.visible, props.currentItem?.key, props.currentItem?.resource] as const, ([visible]) => {
  releaseMedia()
  clearPdf()
  mediaError.value = false
  resetImageZoom()
  preview.clear()
  if (visible && props.currentItem) void preview.load(props.currentItem, disguiseMode.value)
  if (visible) {
    if (!opener) opener = props.returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    void activateModalFocus()
  } else {
    releaseModalFocus(true)
  }
}, { immediate: true, flush: 'sync' })

watch(() => preview.state.value.pdfBytes, bytes => {
  if (!props.visible || disguiseMode.value || !bytes) return
  void renderPdfFirstPage(bytes)
}, { flush: 'post' })

watch(() => preview.state.value.sourceUrl, resetImageZoom, { flush: 'sync' })

watch(() => preview.state.value.sourceUrl, async sourceUrl => {
  if (!sourceUrl || !props.visible || disguiseMode.value) return
  const generation = previewGeneration
  await nextTick()
  if (generation !== previewGeneration || sourceUrl !== preview.state.value.sourceUrl || !props.visible || disguiseMode.value) return
  const media = preview.state.value.kind === 'video' ? ownedVideoElement
    : preview.state.value.kind === 'audio' ? ownedAudioElement
      : null
  if (media) void media.play().catch(() => { /* Manual controls remain available. */ })
}, { flush: 'post' })

function clearPdf(): void {
  pdfGeneration += 1
  try { pdfRenderTask?.cancel() } catch { /* no active render */ }
  pdfRenderTask = null
  const task = pdfLoadingTask
  pdfLoadingTask = null
  if (task) void task.destroy().catch(() => undefined)
  const canvas = pdfCanvas.value
  if (canvas) {
    canvas.width = 0
    canvas.height = 0
  }
  pdfLoading.value = false
  pdfPageCount.value = 0
  pdfError.value = false
}

async function renderPdfFirstPage(bytes: ArrayBuffer): Promise<void> {
  clearPdf()
  const generation = pdfGeneration
  pdfLoading.value = true
  try {
    const task = pdfjsLib.getDocument({ data: new Uint8Array(bytes) })
    pdfLoadingTask = task
    const document = await task.promise
    if (generation !== pdfGeneration || !props.visible) return
    pdfPageCount.value = document.numPages
    const page = await document.getPage(1)
    if (generation !== pdfGeneration || !props.visible) return
    await nextTick()
    const canvas = pdfCanvas.value
    const context = canvas?.getContext('2d')
    if (!canvas || !context || generation !== pdfGeneration) return
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(1.5, 900 / Math.max(1, base.width)) })
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    const render = page.render({ canvas, canvasContext: context, viewport })
    pdfRenderTask = render
    await render.promise
    if (generation === pdfGeneration) pdfLoading.value = false
  } catch {
    if (generation === pdfGeneration) {
      pdfLoading.value = false
      pdfError.value = true
    }
  }
}

function requestClose(): void {
  emit('close')
}

function requestOpen(mode: QuickLookOpenMode): void {
  if (disguiseMode.value || !props.visible || !props.currentItem) return
  ownedAudioElement?.pause()
  ownedVideoElement?.pause()
  emit('open', mode)
}

watch(() => modalTitle.value, title => {
  const dialog = findDialog()
  if (dialog) dialog.setAttribute('aria-label', title)
})

onBeforeUnmount(() => {
  disguiseListener?.()
  releaseMedia()
  clearPdf()
  preview.dispose()
  releaseModalFocus(true)
})

if (typeof window !== 'undefined') {
  const onDisguiseChange = () => refreshDisguiseMode()
  window.addEventListener('disguise-mode-changed', onDisguiseChange)
  window.addEventListener('storage', onDisguiseChange)
  disguiseListener = () => {
    window.removeEventListener('disguise-mode-changed', onDisguiseChange)
    window.removeEventListener('storage', onDisguiseChange)
  }
}
</script>

<template>
  <AppModal
    ref="appModalRef"
    :model-value="visible"
    :title="modalTitle"
    :max-width="'72rem'"
    :content-class="'quicklook-modal__content'"
    :close-label="t('common.close')"
    @update:model-value="requestClose"
  >
    <div class="quicklook-modal__body">
      <div class="quicklook-modal__resource-bar">
        <div class="quicklook-modal__identity">
          <span class="quicklook-modal__kind">{{ previewKindLabel }}</span>
          <span v-if="safeSubtitle" class="quicklook-modal__subtitle">{{ safeSubtitle }}</span>
        </div>
        <span class="quicklook-modal__position" aria-live="polite">
          {{ t('app.quickLook.resourceCount', { current: currentIndex + 1, total: itemCount }) }}
        </span>
      </div>

      <div ref="previewElement" class="quicklook-modal__preview"
        :class="{ 'quicklook-modal__preview--zoomed': imageZoom }"
        :style="imageZoom ? { height: imageZoom.viewportHeight + 'px' } : undefined" :aria-busy="preview.state.value.loading || pdfLoading">
        <p v-if="disguiseMode" class="quicklook-modal__message" role="status">{{ t('app.quickLook.hidden') }}</p>
        <template v-else-if="preview.state.value.kind === 'pdf'">
          <div class="quicklook-modal__pdf-wrap">
            <canvas ref="pdfCanvas" class="quicklook-modal__pdf" />
            <p v-if="pdfLoading" class="quicklook-modal__message" role="status">{{ t('app.loading') }}</p>
            <p v-else-if="pdfError" class="quicklook-modal__message" role="status">{{ t('app.quickLook.previewFailed') }}</p>
            <span v-if="pdfPageCount > 0" class="quicklook-modal__pdf-count">{{ t('app.quickLook.pdfPage', { count: pdfPageCount }) }}</span>
          </div>
        </template>
        <p v-else-if="preview.state.value.loading" class="quicklook-modal__message" role="status">
          {{ t('app.loading') }}
        </p>
        <p v-else-if="mediaError" class="quicklook-modal__message" role="status">{{ t('app.quickLook.previewFailed') }}</p>
        <template v-else-if="preview.state.value.kind === 'image' && preview.state.value.sourceUrl">
          <button type="button" class="quicklook-modal__image-zoom" :aria-pressed="Boolean(imageZoom)"
            :aria-label="(locale.startsWith('zh') ? '缩放预览图 · ' : 'Zoom preview image · ') + modalTitle"
            @dblclick="toggleImageZoom" @keydown.enter.prevent="toggleImageZoom()" @keydown.space.prevent="toggleImageZoom()">
            <img :key="preview.state.value.sourceUrl" class="quicklook-modal__image"
              :style="imageZoom ? { width: imageZoom.width + 'px', height: imageZoom.height + 'px' } : undefined"
              :src="preview.state.value.sourceUrl" :alt="modalTitle" @error="handleMediaError">
          </button>
        </template>
        <template v-else-if="preview.state.value.kind === 'video' && preview.state.value.sourceUrl">
          <video :ref="setVideoElement" class="quicklook-modal__video" :src="preview.state.value.sourceUrl" controls muted playsinline preload="metadata" @volumechange="rememberVolume" @error="handleMediaError" />
        </template>
        <template v-else-if="preview.state.value.kind === 'audio' && preview.state.value.sourceUrl">
          <div class="quicklook-modal__audio-card">
            <span class="quicklook-modal__audio-title">{{ modalTitle }}</span>
            <audio :ref="setAudioElement" class="quicklook-modal__audio" :src="preview.state.value.sourceUrl" controls preload="metadata" @volumechange="rememberVolume" @error="handleMediaError" />
          </div>
        </template>
        <template v-else-if="preview.state.value.kind === 'text'">
          <div class="quicklook-modal__text-wrap">
            <p class="quicklook-modal__text-note">{{ t('app.quickLook.textLimited') }}</p>
            <pre class="quicklook-modal__text">{{ preview.state.value.text }}</pre>
          </div>
        </template>
        <template v-else>
          <div class="quicklook-modal__summary">
            <span class="quicklook-modal__summary-type">{{ preview.state.value.extension ? preview.state.value.extension.toUpperCase() : previewKindLabel }}</span>
            <p>{{ preview.state.value.kind === 'unavailable' ? t('app.quickLook.unavailable') : t('app.quickLook.summary') }}</p>
            <span v-if="safeSize" class="quicklook-modal__file-size">{{ safeSize }}</span>
          </div>
        </template>
      </div>
    </div>

    <template #footer>
      <div class="quicklook-modal__footer">
        <button type="button" class="quicklook-modal__button quicklook-modal__button--primary" :disabled="!currentItem || disguiseMode" @click="requestOpen('internal')">
          {{ t('app.quickLook.open') }}
        </button>
        <button v-if="currentItem?.scope === 'resource-library'" type="button" class="quicklook-modal__button" :disabled="!currentItem || disguiseMode" @click="requestOpen('system')">
          {{ t('app.quickLook.openSystem') }}
        </button>
      </div>
    </template>
  </AppModal>
</template>

<style scoped>
.quicklook-modal__body {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  height: 100%;
  min-height: 0;
}

.quicklook-modal__resource-bar,
.quicklook-modal__identity,
.quicklook-modal__footer {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.quicklook-modal__resource-bar {
  justify-content: space-between;
  min-width: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.quicklook-modal__identity {
  min-width: 0;
  overflow: hidden;
}

.quicklook-modal__kind {
  flex: none;
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--radius-pill);
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
}

.quicklook-modal__subtitle,
.quicklook-modal__position {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quicklook-modal__preview {
  display: grid;
  flex: 1 1 auto;
  place-items: center;
  min-height: 0;
  container-type: size;
  overflow: auto;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--bg-secondary);
}

.quicklook-modal__image-zoom {
  display: grid;
  place-items: center;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: zoom-in;
}
.quicklook-modal__image-zoom:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.quicklook-modal__preview--zoomed {
  position: relative;
  display: block;
  flex: 0 0 auto;
  box-sizing: border-box;
}
.quicklook-modal__preview--zoomed .quicklook-modal__image-zoom {
  width: max-content;
  min-width: 100%;
  max-width: none;
  min-height: 100%;
  cursor: zoom-out;
}
.quicklook-modal__preview--zoomed .quicklook-modal__image {
  max-width: none;
  max-height: none;
}
.quicklook-modal__image,
.quicklook-modal__video {
  display: block;
  max-width: 100%;
  max-height: min(100cqh, 58vh, 46rem);
  object-fit: contain;
}

.quicklook-modal__audio-card,
.quicklook-modal__summary {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-md);
  width: min(100% - 2rem, 38rem);
  padding: var(--spacing-xl);
  text-align: center;
  color: var(--text-primary);
}

.quicklook-modal__audio-title {
  max-width: 100%;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.quicklook-modal__audio {
  width: 100%;
}

.quicklook-modal__text-wrap {
  width: 100%;
  align-self: stretch;
  padding: var(--spacing-md);
}

.quicklook-modal__text-note,
.quicklook-modal__file-size,
.quicklook-modal__pdf-count {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.quicklook-modal__text {
  max-height: 54vh;
  overflow: auto;
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--text-primary);
  font-family: var(--font-family-mono, monospace);
  line-height: 1.55;
}

.quicklook-modal__pdf-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-sm);
  width: 100%;
  padding: var(--spacing-md);
}

.quicklook-modal__pdf {
  display: block;
  max-width: 100%;
  height: auto;
  border-radius: var(--radius-sm);
  background: white;
  box-shadow: var(--shadow-md);
}

.quicklook-modal__summary-type {
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
}

.quicklook-modal__summary p,
.quicklook-modal__message {
  margin: 0;
  color: var(--text-secondary);
  text-align: center;
}

.quicklook-modal__footer {
  justify-content: flex-end;
  width: 100%;
}

.quicklook-modal__button {
  min-height: var(--control-min-block-size);
  padding: 0 var(--spacing-md);
  border: 1px solid var(--action-secondary-border, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--action-secondary-background, transparent);
  color: var(--action-secondary-fg, var(--text-primary));
  cursor: pointer;
}

.quicklook-modal__button--primary {
  border-color: transparent;
  background: var(--color-primary);
  color: var(--action-primary-fg);
}

.quicklook-modal__button:disabled {
  opacity: 0.55;
  cursor: default;
}

.quicklook-modal__button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

:deep(.quicklook-modal__content) {
  width: min(90vw, 72rem);
  height: min(85dvh, 50rem);
  max-width: 72rem !important;
}

@media (max-width: 700px) {
  .quicklook-modal__resource-bar { align-items: flex-start; flex-direction: column; }
}
</style>
