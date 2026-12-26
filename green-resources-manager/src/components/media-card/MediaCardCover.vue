<template>
  <component :is="tag"
    class="media-image"
    :class="{
      'media-image--default-cover': defaultCover && !activePreview && !visibleOverride,
      'media-image--cover-loaded': gifHoverSource ? gifHoverLoaded : coverImageLoaded,
    }"
    ref="coverRoot"
  >
    <img
      v-if="visibleOverride"
      :key="visibleOverride.coverUrl"
      class="media-auto-preview-image"
      :src="visibleOverride.coverUrl"
      :style="{ objectPosition: overridePosition }"
      :alt="alt"
      loading="lazy"
      draggable="false"
      @load="handleOverrideLoad"
      @error="handleOverrideError"
    >
    <img
      v-else-if="gifHoverSource"
      class="media-auto-preview-image"
      :src="gifHoverSource"
      :alt="alt"
      draggable="false"
      @load="handleGifHoverLoad"
      @error="releaseGifHover"
    >
    <template v-else-if="activePreview?.kind === 'thumbnail'">
      <img
        :key="activePreview.renderKey"
        :data-preview-render-key="activePreview.renderKey"
        class="media-auto-preview-image"
        :src="activePreview.thumbnailUrl"
        :alt="alt"
        :style="{ objectPosition: coverObjectPosition(persistedOverride) }"
        loading="eager"
        draggable="false"
        @load="handlePreviewImageLoad"
        @error="handlePreviewImageError"
      >
    </template>
    <div
      v-else-if="activePreview?.kind === 'format'"
      :key="activePreview.renderKey"
      class="media-format-plate"
      :class="[
        `media-format-plate--${activePreview.formatCategory}`,
        { 'media-format-plate--text': activePreview.textExcerpt },
      ]"
      role="img"
      :aria-label="activePreview.textExcerpt
        ? `${activePreview.formatBadge}. ${activePreview.textExcerpt}`
        : activePreview.formatBadge"
    >
      <div v-if="activePreview.textExcerpt" class="media-format-plate__page">
        <p class="media-format-plate__excerpt">{{ activePreview.textExcerpt }}</p>
        <span class="media-format-plate__badge" aria-hidden="true">
          {{ activePreview.formatBadge }}
        </span>
      </div>
      <div
        v-else
        class="media-format-plate__file"
        :class="[
          `media-format-plate__file--${activePreview.formatCategory}`,
          {
            'media-format-plate__file--folded': activePreview.formatCategory !== 'media'
              && activePreview.formatBadge !== 'FOLDER',
          },
        ]"
      >
        <span class="media-format-plate__icon">
          <img
            v-if="activePreview.iconDataUrl && !previewIconFailed"
            :src="activePreview.iconDataUrl"
            :data-preview-render-key="activePreview.renderKey"
            alt=""
            loading="eager"
            draggable="false"
            @error="handlePreviewIconError"
          >
          <AppIcon v-else :name="coverIcon" decorative size="32" />
        </span>
        <span class="media-format-plate__badge" aria-hidden="true">
          {{ activePreview.formatBadge }}
        </span>
      </div>
    </div>
    <slot
      v-else-if="!gifHoverEligible"
      :cover-key="coverKey"
      :cover-image-attributes="coverImageAttributes"
      :handle-cover-load="handleCoverLoad"
      :handle-cover-error="handleCoverError"
    />
    <AppIcon v-else :name="coverIcon" decorative size="32" />
    <div
      v-if="fallbackEnabled && fallbackVisible && fallbackKey === coverKey && !activePreview && !visibleOverride"
      class="resource-library-cover-fallback"
      role="img"
      :aria-label="fallbackLabel"
    >
      <AppIcon :name="coverIcon" decorative size="28" />
      <span>{{ fallbackLabel }}</span>
    </div>
    <slot name="overlay" />
  </component>
</template>

<script>
import { cloneScalarStorageBinding, isSafeImageDataUrl } from './mediaCardSourceGuards'
import { markRaw } from 'vue'
import { coverObjectPosition, resourceCoverTarget, useCoverOverride } from '../../composables/useCoverOverride'
import AppIcon from '../common/AppIcon.vue'
import { captureLibrarySession, librarySessionKey } from '../../services/librarySession'

const GIF_HOVER_DELAY_MS = 260
const MAX_GIF_DATA_URL_LENGTH = Math.ceil(8 * 1024 * 1024 / 3) * 4 + 22
const MAX_COVER_RATIOS = 512
const coverRatios = new Map()

const PREVIEW_CONCURRENCY = 3
const PREVIEW_BATCH_DELAY_MS = 16
const PREVIEW_BATCH_SIZE = 64
const previewJobQueue = []
const previewBatchJobQueue = []
const pendingPreviewJobs = []
let activePreviewJobs = 0
let activePreviewBatchJobs = 0
let previewBatchTimer = null
let nextPreviewRenderKey = 1
let sharedPreviewObserver = null
const previewObserverCallbacks = new WeakMap()

function getIntersectionObserverConstructor() {
  return typeof window !== 'undefined' && typeof window.IntersectionObserver === 'function'
    ? window.IntersectionObserver
    : null
}

function observeNearViewport(element, callback) {
  const Observer = getIntersectionObserverConstructor()
  if (!element || !Observer) return null

  if (!sharedPreviewObserver) {
    sharedPreviewObserver = new Observer((entries) => {
      for (const entry of entries) {
        const onVisibilityChange = previewObserverCallbacks.get(entry.target)
        if (onVisibilityChange) onVisibilityChange(Boolean(entry.isIntersecting))
      }
    }, { rootMargin: '0px' })
  }

  previewObserverCallbacks.set(element, callback)
  sharedPreviewObserver.observe(element)
  return () => {
    previewObserverCallbacks.delete(element)
    sharedPreviewObserver?.unobserve(element)
  }
}

function pumpPreviewQueue(queue, concurrency, isBatch) {
  while ((isBatch ? activePreviewBatchJobs : activePreviewJobs) < concurrency && queue.length > 0) {
    const job = queue.shift()
    if (!job || job.cancelled || !job.isCurrent()) continue

    if (isBatch) activePreviewBatchJobs += 1
    else activePreviewJobs += 1
    Promise.resolve()
      .then(job.run)
      .catch(() => {})
      .finally(() => {
        if (isBatch) activePreviewBatchJobs = Math.max(0, activePreviewBatchJobs - 1)
        else activePreviewJobs = Math.max(0, activePreviewJobs - 1)
        pumpPreviewJobs()
      })
  }
}

function pumpPreviewJobs() {
  pumpPreviewQueue(previewBatchJobQueue, 1, true)
  pumpPreviewQueue(previewJobQueue, PREVIEW_CONCURRENCY, false)
}

function enqueuePreviewJob(job, isBatch = false) {
  const queue = isBatch ? previewBatchJobQueue : previewJobQueue
  queue.push(job)
  pumpPreviewJobs()
}

function isPendingPreviewJobCurrent(job) {
  return !job.cancelled && job.status === 'pending' && job.isCurrent()
}

function requestPreviewSingle(job, getResourcePreview) {
  if (!isPendingPreviewJobCurrent(job)) return
  job.onDispatched()
  let request
  try {
    request = getResourcePreview(job.input)
  } catch {
    job.onComplete()
    return
  }
  return Promise.resolve(request)
    .then((result) => {
      if (!job.cancelled && job.isCurrent()) job.onResult(result)
    })
    .catch(() => {
      // Keep the existing cover source when the optional preview API is unavailable.
    })
    .finally(job.onComplete)
}

function requestPreviewBatch(jobs, getResourcePreviewsBatch) {
  const activeJobs = jobs.filter(isPendingPreviewJobCurrent)
  if (activeJobs.length === 0) return

  for (const job of activeJobs) job.onDispatched()
  let request
  try {
    request = getResourcePreviewsBatch(activeJobs.map(job => job.input))
  } catch {
    for (const job of activeJobs) job.onComplete()
    return
  }
  return Promise.resolve(request)
    .then((results) => {
      if (!Array.isArray(results)) return
      for (let index = 0; index < activeJobs.length; index += 1) {
        const job = activeJobs[index]
        if (job && !job.cancelled && job.isCurrent()) job.onResult(results[index])
      }
    })
    .catch(() => {
      // A failed optional batch leaves each card's existing cover in place.
    })
    .finally(() => {
      for (const job of activeJobs) job.onComplete()
    })
}

function flushPendingPreviewJobs() {
  previewBatchTimer = null
  const jobs = pendingPreviewJobs.splice(0).filter(isPendingPreviewJobCurrent)
  if (jobs.length === 0) return

  const bridge = typeof window !== 'undefined' ? window.electronAPI : null
  const getResourcePreviewsBatch = bridge?.getResourcePreviewsBatch
  if (typeof getResourcePreviewsBatch === 'function') {
    for (let index = 0; index < jobs.length; index += PREVIEW_BATCH_SIZE) {
      const batch = jobs.slice(index, index + PREVIEW_BATCH_SIZE)
      enqueuePreviewJob({
        cancelled: false,
        isCurrent: () => batch.some(isPendingPreviewJobCurrent),
        run: () => requestPreviewBatch(batch, inputs => bridge.getResourcePreviewsBatch(inputs)),
      }, true)
    }
    return
  }

  const getResourcePreview = bridge?.getResourcePreview
  if (typeof getResourcePreview !== 'function') return
  for (const job of jobs) {
    enqueuePreviewJob({
      cancelled: false,
      isCurrent: () => isPendingPreviewJobCurrent(job),
      run: () => requestPreviewSingle(job, input => bridge.getResourcePreview(input)),
    })
  }
}

function enqueuePendingPreviewJob(job) {
  pendingPreviewJobs.push(job)
  if (previewBatchTimer !== null) return
  previewBatchTimer = setTimeout(flushPendingPreviewJobs, PREVIEW_BATCH_DELAY_MS)
}

function removePendingPreviewJob(job) {
  const index = pendingPreviewJobs.indexOf(job)
  if (index !== -1) pendingPreviewJobs.splice(index, 1)
  if (pendingPreviewJobs.length === 0 && previewBatchTimer !== null) {
    clearTimeout(previewBatchTimer)
    previewBatchTimer = null
  }
}

function getFormatExtension(resourcePath) {
  const cleanPath = String(resourcePath || '').split(/[?#]/, 1)[0]
  const leaf = cleanPath.split(/[\\/]/).pop() || ''
  const dot = leaf.lastIndexOf('.')
  return dot > 0 ? leaf.slice(dot + 1).replace(/[^a-z0-9.+_-]/gi, '').slice(0, 12) : ''
}

function normalizeFormatBadge(value, resourcePath) {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : getFormatExtension(resourcePath)
  return raw.replace(/[^a-z0-9.+_-]/gi, '').slice(0, 12).toUpperCase()
}

function normalizeFormatCategory(value) {
  const categories = ['archive', 'executable', 'document', 'media', 'code', 'data']
  return categories.includes(value) ? value : 'data'
}

function normalizePreviewResult(result, resourcePath, renderKey) {
  if (!result || result.success !== true || !result.data || typeof result.data !== 'object') return null
  const data = result.data
  if (data.kind === 'thumbnail' && isSafeThumbnailUrl(data.thumbnailUrl)) {
    const thumbnailUrl = data.thumbnailUrl.trim()
    const developmentThumbnailUrl = isSafeLocalFileUrl(thumbnailUrl)
      && isViteDevelopmentOrigin()
      && isSafeDevelopmentThumbnailUrl(data.developmentThumbnailUrl)
      ? data.developmentThumbnailUrl
      : thumbnailUrl
    return {
      kind: 'thumbnail',
      thumbnailUrl: developmentThumbnailUrl,
      aspectRatio: Number.isFinite(data.aspectRatio) && data.aspectRatio > 0 ? data.aspectRatio : null,
      renderKey,
    }
  }
  if (data.kind !== 'format') return null

  const formatBadge = normalizeFormatBadge(data.formatBadge, resourcePath)
  if (!formatBadge) return null
  const textExcerpt = normalizeTextExcerpt(data.textExcerpt)
  const iconDataUrl = isSafeImageDataUrl(data.iconDataUrl) ? data.iconDataUrl.trim() : null
  return {
    kind: 'format',
    iconDataUrl,
    formatBadge,
    formatCategory: normalizeFormatCategory(data.formatCategory),
    textExcerpt,
    renderKey,
  }
}

function isPreviewablePath(value) {
  const path = typeof value === 'string' ? value.trim() : ''
  if (!path || /[\u0000-\u001f\u007f]/.test(path) || /^(?:\\\\|\/\/)/.test(path)) return false
  if (/^[a-z]:[\\/](?![\\/])/i.test(path)) return true
  return path.startsWith('/') && !path.startsWith('//')
}

function isSafeLocalFileUrl(value) {
  if (typeof value !== 'string') return false
  const url = value.trim()
  const match = /^file:\/\/([^/?#]*)(\/[^?#]*)(?:\?v=\d+)?$/i.exec(url)
  if (!match || (match[1] !== '' && match[1].toLowerCase() !== 'localhost')) return false
  if (!match[2] || match[2] === '/' || match[2].startsWith('//')) return false
  if (/%(?![a-f\d]{2})/i.test(match[2])) return false
  try {
    const parsed = new URL(url)
    const decodedPath = decodeURIComponent(parsed.pathname)
    return parsed.protocol === 'file:'
      && parsed.hostname === ''
      && parsed.username === ''
      && parsed.password === ''
      && parsed.port === ''
      && parsed.pathname !== ''
      && !parsed.pathname.startsWith('//')
      && !decodedPath.startsWith('//')
      && !decodedPath.includes('\\')
  } catch {
    return false
  }
}

function isSafeThumbnailUrl(value) {
  return isSafeImageDataUrl(value) || isSafeLocalFileUrl(value)
}

function sameImageSource(actual, expected, baseUri = 'http://local.invalid/') {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !actual.trim() || !expected.trim()) return false
  if (actual.trim() === expected.trim()) return true
  try {
    return new URL(actual, baseUri).href === new URL(expected, baseUri).href
  } catch {
    return false
  }
}

function isViteDevelopmentOrigin() {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false
  return window.location?.origin === 'http://localhost:5173'
    || window.location?.origin === 'http://127.0.0.1:5173'
}

function isSafeDevelopmentThumbnailUrl(value) {
  return typeof value === 'string'
    && /^myhub-preview:\/\/cache\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
}

function normalizeTextExcerpt(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 640)
}

export default {
  name: 'MediaCardCover',
  components: { AppIcon },
  props: {
    tag: { type: String, default: 'div' },
    overrideTarget: { type: Object, default: null },
    resourceId: { type: [String, Number], default: '' },
    thumbnailOnly: { type: Boolean, default: false },
    coverIdentity: { type: String, default: '' },
    coverRatioRevision: { type: String, default: '' },
    animateGifOnHover: { type: Boolean, default: false },
    animatedGifResourceId: { type: String, default: '' },
    foregroundReady: { type: Boolean, default: true },
    defaultCover: {
      type: Boolean,
      default: false,
    },
    coverKey: {
      type: String,
      default: '',
    },
    source: {
      type: String,
      default: '',
    },
    alt: {
      type: String,
      default: '',
    },
    resourcePath: {
      type: String,
      default: '',
    },
    resourceType: {
      type: String,
      default: '',
    },
    storageBinding: {
      type: Object,
      default: null,
    },
    previewRevision: {
      type: [String, Number],
      default: '',
    },
    manualCover: {
      type: Boolean,
      default: false,
    },
    autoPreviewEnabled: {
      type: Boolean,
      default: true,
    },
    fallbackEnabled: {
      type: Boolean,
      default: false,
    },
    fallbackVisible: {
      type: Boolean,
      default: false,
    },
    fallbackKey: {
      type: String,
      default: null,
    },
    fallbackLabel: {
      type: String,
      default: '',
    },
    coverIcon: {
      type: String,
      default: 'placeholder',
    },
  },
  emits: ['cover-error', 'aspect-ratio-change'],
  setup(props) {
    const persistedOverride = useCoverOverride(() => props.overrideTarget || resourceCoverTarget(props.resourceType, props.resourceId))
    return { persistedOverride, coverObjectPosition }
  },
  data() {
    return {
      previewState: null,
      failedOverrideUrl: '',
      emittedCoverRatio: null,
      gifHoverTarget: null,
      gifHoverTimer: null,
      gifHoverOperation: 0,
      gifHoverSource: '',
      gifHoverLoaded: false,
      previewIconFailed: false,
      loadedCoverIdentity: null,
      previewOperationId: 0,
      previewJob: null,
      previewObserverCleanup: null,
      previewMounted: false,
      previewDisposed: false,
    }
  },
  computed: {
    visibleOverride() {
      const override = this.persistedOverride
      return override?.coverUrl && override.coverUrl !== this.failedOverrideUrl ? override : null
    },
    overridePosition() { return coverObjectPosition(this.visibleOverride) },
    coverImageAttributes() {
      return {
        src: this.source,
        alt: this.alt,
        loading: 'lazy',
        draggable: 'false',
        style: { objectPosition: coverObjectPosition(this.persistedOverride) },
      }
    },
    activePreview() {
      return !this.visibleOverride && this.autoPreviewEnabled && !this.manualCover &&
        (!this.thumbnailOnly || this.previewState?.kind === 'thumbnail') ? this.previewState : null
    },
    coverImageIdentity() {
      if (this.visibleOverride) return this.visibleOverride.coverUrl
      if (this.activePreview) {
        return JSON.stringify([
          'preview',
          this.activePreview.kind,
          this.activePreview.renderKey,
          this.activePreview.kind === 'thumbnail' ? this.activePreview.thumbnailUrl : '',
        ])
      }
      return JSON.stringify([
        'cover',
        this.coverKey,
        this.source,
      ])
    },
    coverImageLoaded() {
      return this.loadedCoverIdentity === this.coverImageIdentity
    },
    previewIdentity() {
      const binding = cloneScalarStorageBinding(this.storageBinding)
      return JSON.stringify([
        librarySessionKey(),
        this.coverIdentity,
        this.animatedGifResourceId,
        this.coverKey,
        this.resourcePath,
        this.resourceType,
        this.previewRevision,
        this.manualCover,
        Boolean(this.visibleOverride),
        this.autoPreviewEnabled,
        binding,
      ])
    },
    coverRatioCacheKey() {
      if (!this.coverIdentity) return ''
      const scope = librarySessionKey()
      if (this.visibleOverride) return JSON.stringify([scope, this.coverIdentity, this.visibleOverride.coverUrl])
      return this.coverRatioRevision
        ? JSON.stringify([scope, this.coverIdentity, this.coverRatioRevision])
        : JSON.stringify([scope, this.coverIdentity, this.coverKey, this.previewRevision])
    },
    gifHoverEligible() {
      return !this.visibleOverride && this.animateGifOnHover && this.autoPreviewEnabled && !this.manualCover
        && Boolean(this.coverIdentity && this.animatedGifResourceId.trim()) && isPreviewablePath(this.resourcePath)
        && /^single-?image$/i.test(this.resourceType.trim()) && /\.gif$/i.test(this.resourcePath.trim())
    },
    previewEligible() {
      const bridge = typeof window !== 'undefined' ? window.electronAPI : null
      return !this.visibleOverride && this.autoPreviewEnabled
        && !this.manualCover
        && isPreviewablePath(this.resourcePath)
        && (typeof bridge?.getResourcePreview === 'function'
          || typeof bridge?.getResourcePreviewsBatch === 'function')
    },
  },
  watch: {
    gifHoverEligible() {
      this.bindGifHover()
    },
    coverRatioCacheKey() {
      this.releaseGifHover()
      this.emittedCoverRatio = null
      if (this.visibleOverride) this.emitCoverRatio(this.visibleOverride.aspectRatio)
      else this.emitCoverRatio(coverRatios.get(this.coverRatioCacheKey))
    },
    coverImageIdentity: {
      handler() {
        this.loadedCoverIdentity = null
      },
      flush: 'sync',
    },
    previewIdentity: {
      handler() {
        this.resetPreviewForIdentityChange()
      },
      flush: 'sync',
    },
  },
  methods: {
    handleOverrideLoad(event) {
      if (event.currentTarget?.getAttribute('src') === this.visibleOverride?.coverUrl) {
        this.loadedCoverIdentity = this.coverImageIdentity
      }
    },
    handleOverrideError(event) {
      const url = event.currentTarget?.getAttribute('src')
      if (url && url === this.visibleOverride?.coverUrl) this.failedOverrideUrl = url
    },
    emitCoverRatio(value) {
      const key = this.coverRatioCacheKey
      if (this.previewDisposed || !key || !Number.isFinite(value) || value <= 0) return
      const ratio = Math.round(value * 10000) / 10000 || value
      if (this.emittedCoverRatio === ratio) return
      coverRatios.delete(key)
      coverRatios.set(key, ratio)
      if (coverRatios.size > MAX_COVER_RATIOS) coverRatios.delete(coverRatios.keys().next().value)
      this.emittedCoverRatio = ratio
      this.$emit('aspect-ratio-change', ratio)
    },
    async loadGifHover(operation, identity) {
      const currentLibrary = captureLibrarySession()
      const bridge = typeof window !== 'undefined' ? window.electronAPI : null
      if (typeof bridge?.getResourcePreview !== 'function' || !this.gifHoverEligible) return
      const input = {
        resourcePath: this.resourcePath,
        resourceType: this.resourceType,
        resourceId: this.animatedGifResourceId,
        animatedGif: true,
      }
      const storageBinding = cloneScalarStorageBinding(this.storageBinding)
      if (storageBinding) input.storageBinding = storageBinding
      try {
        const result = await bridge.getResourcePreview(input)
        const data = result?.data
        if (!currentLibrary() || operation !== this.gifHoverOperation || identity !== this.coverIdentity || !this.gifHoverEligible) return
        if (result.success === true && data?.kind === 'animated-gif' && typeof data.gifDataUrl === 'string'
          && data.gifDataUrl.length <= MAX_GIF_DATA_URL_LENGTH
          && /^data:image\/gif;base64,[a-z0-9+/]+={0,2}$/i.test(data.gifDataUrl)) {
          this.gifHoverSource = data.gifDataUrl
        }
      } catch {
        // Keep the static cover when animation is unavailable.
      }
    },
    bindGifHover() {
      this.unbindGifHover()
      const cover = this.$refs.coverRoot
      if (!this.previewMounted || !this.gifHoverEligible || !cover) return
      const target = cover.closest('[data-myhub-media-card]') || cover
      target.addEventListener('pointerenter', this.scheduleGifHover)
      target.addEventListener('pointerleave', this.releaseGifHover)
      target.addEventListener('pointercancel', this.releaseGifHover)
      this.gifHoverTarget = target
    },
    unbindGifHover() {
      const target = this.gifHoverTarget
      if (target) {
        target.removeEventListener('pointerenter', this.scheduleGifHover)
        target.removeEventListener('pointerleave', this.releaseGifHover)
        target.removeEventListener('pointercancel', this.releaseGifHover)
        this.gifHoverTarget = null
      }
      this.releaseGifHover()
    },
    scheduleGifHover(event) {
      if (event.pointerType !== 'mouse' || !this.gifHoverEligible) return
      this.releaseGifHover()
      const operation = this.gifHoverOperation
      const identity = this.coverIdentity
      this.gifHoverTimer = setTimeout(() => {
        this.gifHoverTimer = null
        void this.loadGifHover(operation, identity)
      }, GIF_HOVER_DELAY_MS)
    },
    handleGifHoverLoad(event) {
      const image = event.currentTarget
      if (!this.gifHoverEligible || !this.gifHoverSource || image?.currentSrc !== this.gifHoverSource) return
      this.gifHoverLoaded = true
      this.emitCoverRatio(image.naturalWidth / image.naturalHeight)
    },
    releaseGifHover() {
      clearTimeout(this.gifHoverTimer)
      this.gifHoverTimer = null
      this.gifHoverOperation += 1
      this.gifHoverSource = ''
      this.gifHoverLoaded = false
    },
    resetPreviewForIdentityChange() {
      this.releaseGifHover()
      this.cancelPreviewWork()
      this.previewState = null
      this.previewIconFailed = false
      if (this.previewMounted && !this.previewDisposed) this.observeForPreview()
    },
    cancelPreviewWork() {
      this.previewOperationId += 1
      if (this.previewObserverCleanup) {
        this.previewObserverCleanup()
        this.previewObserverCleanup = null
      }
      if (this.previewJob) {
        if (this.previewJob.status === 'pending') removePendingPreviewJob(this.previewJob)
        this.previewJob.cancelled = true
        this.previewJob = null
      }
    },
    observeForPreview() {
      if (!this.previewEligible || !this.$refs.coverRoot) return
      const operationId = this.previewOperationId
      const identity = this.previewIdentity
      this.previewObserverCleanup = observeNearViewport(this.$refs.coverRoot, (isIntersecting) => {
        if (isIntersecting) this.queuePreviewRequest(operationId, identity)
        else this.cancelPendingPreviewRequest()
      })
    },
    isPreviewOperationCurrent(operationId, identity) {
      return !this.previewDisposed
        && this.previewMounted
        && this.previewOperationId === operationId
        && this.previewIdentity === identity
        && this.previewEligible
    },
    queuePreviewRequest(operationId, identity) {
      if (!this.isPreviewOperationCurrent(operationId, identity)) return
      if (this.previewJob && !this.previewJob.cancelled) return

      const input = { resourcePath: this.resourcePath }
      if (typeof this.resourceType === 'string' && this.resourceType.trim()) {
        input.resourceType = this.resourceType.trim()
      }
      const storageBinding = cloneScalarStorageBinding(this.storageBinding)
      if (storageBinding) input.storageBinding = storageBinding

      const job = markRaw({
        cancelled: false,
        status: 'pending',
        input,
        isCurrent: () => this.isPreviewOperationCurrent(operationId, identity),
        onDispatched: () => {
          job.status = 'dispatched'
          if (this.previewJob === job && this.previewObserverCleanup) {
            this.previewObserverCleanup()
            this.previewObserverCleanup = null
          }
        },
        onResult: result => {
          if (!this.isPreviewOperationCurrent(operationId, identity)) return
          const renderKey = nextPreviewRenderKey++
          this.previewState = normalizePreviewResult(result, input.resourcePath, renderKey)
          this.previewIconFailed = false
          if (this.activePreview?.kind === 'thumbnail') this.emitCoverRatio(this.activePreview.aspectRatio)
        },
        onComplete: () => {
          if (this.previewJob === job) this.previewJob = null
        },
      })
      this.previewJob = job
      enqueuePendingPreviewJob(job)
    },
    cancelPendingPreviewRequest() {
      if (this.previewJob?.status !== 'pending') return
      removePendingPreviewJob(this.previewJob)
      this.previewJob.cancelled = true
      this.previewJob = null
    },
    handlePreviewImageError(event) {
      const renderKey = event?.currentTarget?.dataset?.previewRenderKey
      if (renderKey !== undefined && String(this.previewState?.renderKey) === renderKey && this.previewState?.kind === 'thumbnail') {
        this.previewState = null
      }
    },
    handlePreviewImageLoad(event) {
      const image = event?.currentTarget || event?.target
      const renderKey = image?.dataset?.previewRenderKey
      if (!image || this.activePreview?.kind !== 'thumbnail' || String(this.activePreview.renderKey) !== String(renderKey)) return
      this.recordLoadedForeground(image)
    },
    handlePreviewIconError(event) {
      const renderKey = event?.currentTarget?.dataset?.previewRenderKey
      if (renderKey !== undefined && String(this.previewState?.renderKey) === renderKey && this.previewState?.kind === 'format') {
        this.previewIconFailed = true
      }
    },
    handleCoverError(event, renderKey = this.coverKey) {
      const image = event?.currentTarget || event?.target
      if (renderKey === this.coverKey
        && !this.activePreview
        && image?.parentElement === this.$refs.coverRoot) {
        this.loadedCoverIdentity = null
      }
      this.$emit('cover-error', {
        event,
        image: event?.currentTarget || event?.target,
        key: renderKey,
      })
    },
    handleCoverLoad(event, renderKey = this.coverKey) {
      const image = event?.currentTarget || event?.target
      if (renderKey !== this.coverKey || this.activePreview || image?.parentElement !== this.$refs.coverRoot) return
      this.recordLoadedForeground(image)
    },
    recordLoadedForeground(image) {
      const attributeSource = image?.getAttribute?.('src') ?? ''
      if (!image || image.naturalWidth <= 0
        || !sameImageSource(image.currentSrc, attributeSource, image.baseURI || document.baseURI)) return
      this.loadedCoverIdentity = this.coverImageIdentity
      const thumbnail = this.activePreview?.kind === 'thumbnail' ? this.activePreview : null
      const expectedSource = thumbnail ? thumbnail.thumbnailUrl : this.source
      if ((thumbnail || (!this.defaultCover && this.foregroundReady))
        && sameImageSource(image.currentSrc, expectedSource, image.baseURI || document.baseURI)) {
        this.emitCoverRatio(thumbnail?.aspectRatio || image.naturalWidth / image.naturalHeight)
      }
    },
  },
  mounted() {
    this.previewMounted = true
    this.emitCoverRatio(coverRatios.get(this.coverRatioCacheKey))
    this.bindGifHover()
    this.observeForPreview()
  },
  beforeUnmount() {
    this.previewDisposed = true
    this.previewMounted = false
    this.unbindGifHover()
    this.cancelPreviewWork()
  },
}
</script>
