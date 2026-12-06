<template>
  <div
    class="media-image"
    :class="{ 'media-image--default-cover': defaultCover && !activePreview }"
    ref="coverRoot"
  >
    <template v-if="activePreview?.kind === 'thumbnail'">
      <img
        :key="activePreview.renderKey"
        :data-preview-render-key="activePreview.renderKey"
        class="media-auto-preview-image"
        :src="activePreview.thumbnailUrl"
        :alt="alt"
        loading="eager"
        draggable="false"
        @error="handlePreviewImageError"
      >
    </template>
    <div
      v-else-if="activePreview?.kind === 'format'"
      :key="activePreview.renderKey"
      class="media-format-plate"
      :class="`media-format-plate--${activePreview.formatCategory}`"
      role="img"
      :aria-label="activePreview.formatBadge"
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
    <slot
      v-else
      :cover-key="coverKey"
      :cover-image-attributes="coverImageAttributes"
      :handle-cover-error="handleCoverError"
    />
    <div
      v-if="fallbackEnabled && fallbackVisible && fallbackKey === coverKey && !activePreview"
      class="resource-library-cover-fallback"
      role="img"
      :aria-label="fallbackLabel"
    >
      <AppIcon :name="coverIcon" decorative size="28" />
      <span>{{ fallbackLabel }}</span>
    </div>
    <slot name="overlay" />
  </div>
</template>

<script>
import AppIcon from '../common/AppIcon.vue'

const STORAGE_BINDING_FIELDS = [
  'version',
  'stableId',
  'identitySource',
  'identityReliable',
  'relativePath',
  'entryKind',
  'originalDriveLetter',
  'volumeLabelHint',
  'createdAt',
  'updatedAt',
]
const PREVIEW_CONCURRENCY = 3
const previewJobQueue = []
let activePreviewJobs = 0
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
        if (!entry.isIntersecting) continue
        const onVisible = previewObserverCallbacks.get(entry.target)
        if (!onVisible) continue
        previewObserverCallbacks.delete(entry.target)
        sharedPreviewObserver.unobserve(entry.target)
        onVisible()
      }
    }, { rootMargin: '240px 0px' })
  }

  previewObserverCallbacks.set(element, callback)
  sharedPreviewObserver.observe(element)
  return () => {
    previewObserverCallbacks.delete(element)
    sharedPreviewObserver?.unobserve(element)
  }
}

function pumpPreviewJobs() {
  while (activePreviewJobs < PREVIEW_CONCURRENCY && previewJobQueue.length > 0) {
    const job = previewJobQueue.shift()
    if (!job || job.cancelled || !job.isCurrent()) continue

    activePreviewJobs += 1
    Promise.resolve()
      .then(job.run)
      .catch(() => {})
      .finally(() => {
        activePreviewJobs = Math.max(0, activePreviewJobs - 1)
        pumpPreviewJobs()
      })
  }
}

function enqueuePreviewJob(job) {
  previewJobQueue.push(job)
  pumpPreviewJobs()
}

function cloneScalarStorageBinding(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const clone = {}
  for (const key of STORAGE_BINDING_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue
    const fieldValue = value[key]
    if (fieldValue === null || ['string', 'number', 'boolean'].includes(typeof fieldValue)) {
      clone[key] = fieldValue
    }
  }
  return Object.keys(clone).length > 0 ? clone : null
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
  if (data.kind === 'thumbnail' && typeof data.thumbnailUrl === 'string' && data.thumbnailUrl.trim()) {
    return {
      kind: 'thumbnail',
      thumbnailUrl: data.thumbnailUrl.trim(),
      renderKey,
    }
  }
  if (data.kind !== 'format') return null

  const formatBadge = normalizeFormatBadge(data.formatBadge, resourcePath)
  if (!formatBadge) return null
  const iconDataUrl = typeof data.iconDataUrl === 'string'
    && /^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i.test(data.iconDataUrl)
    ? data.iconDataUrl
    : null
  return {
    kind: 'format',
    iconDataUrl,
    formatBadge,
    formatCategory: normalizeFormatCategory(data.formatCategory),
    renderKey,
  }
}

function isPreviewablePath(value) {
  const path = typeof value === 'string' ? value.trim() : ''
  return Boolean(path) && !/^(?:https?:|data:|blob:|archive:|mailto:)/i.test(path)
}

export default {
  name: 'MediaCardCover',
  components: { AppIcon },
  props: {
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
  emits: ['cover-error'],
  data() {
    return {
      previewState: null,
      previewIconFailed: false,
      previewOperationId: 0,
      previewJob: null,
      previewObserverCleanup: null,
      previewMounted: false,
      previewDisposed: false,
    }
  },
  computed: {
    coverImageAttributes() {
      return {
        src: this.source,
        alt: this.alt,
        loading: 'lazy',
        draggable: 'false',
      }
    },
    activePreview() {
      return this.autoPreviewEnabled && !this.manualCover ? this.previewState : null
    },
    previewIdentity() {
      const binding = cloneScalarStorageBinding(this.storageBinding)
      return JSON.stringify([
        this.coverKey,
        this.resourcePath,
        this.resourceType,
        this.previewRevision,
        this.manualCover,
        this.autoPreviewEnabled,
        binding,
      ])
    },
    previewEligible() {
      const bridge = typeof window !== 'undefined' ? window.electronAPI : null
      return this.autoPreviewEnabled
        && !this.manualCover
        && isPreviewablePath(this.resourcePath)
        && typeof bridge?.getResourcePreview === 'function'
    },
  },
  watch: {
    previewIdentity: {
      handler() {
        this.resetPreviewForIdentityChange()
      },
      flush: 'sync',
    },
  },
  methods: {
    resetPreviewForIdentityChange() {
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
        this.previewJob.cancelled = true
        this.previewJob = null
      }
    },
    observeForPreview() {
      if (!this.previewEligible || !this.$refs.coverRoot) return
      const operationId = this.previewOperationId
      const identity = this.previewIdentity
      this.previewObserverCleanup = observeNearViewport(this.$refs.coverRoot, () => {
        this.previewObserverCleanup = null
        this.queuePreviewRequest(operationId, identity)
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
      const job = {
        cancelled: false,
        isCurrent: () => this.isPreviewOperationCurrent(operationId, identity),
        run: () => this.requestPreview(operationId, identity),
      }
      this.previewJob = job
      enqueuePreviewJob(job)
    },
    async requestPreview(operationId, identity) {
      if (!this.isPreviewOperationCurrent(operationId, identity)) return
      const bridge = typeof window !== 'undefined' ? window.electronAPI : null
      if (typeof bridge?.getResourcePreview !== 'function') return

      const input = { resourcePath: this.resourcePath }
      if (typeof this.resourceType === 'string' && this.resourceType.trim()) {
        input.resourceType = this.resourceType.trim()
      }
      const storageBinding = cloneScalarStorageBinding(this.storageBinding)
      if (storageBinding) input.storageBinding = storageBinding

      try {
        const result = await bridge.getResourcePreview(input)
        if (!this.isPreviewOperationCurrent(operationId, identity)) return
        const renderKey = nextPreviewRenderKey++
        this.previewState = normalizePreviewResult(result, input.resourcePath, renderKey)
        this.previewIconFailed = false
      } catch {
        // Keep the existing cover source when the optional preview API is unavailable.
      } finally {
        if (this.previewOperationId === operationId) this.previewJob = null
      }
    },
    handlePreviewImageError(event) {
      const renderKey = event?.currentTarget?.dataset?.previewRenderKey
      if (renderKey !== undefined && String(this.previewState?.renderKey) === renderKey && this.previewState?.kind === 'thumbnail') {
        this.previewState = null
      }
    },
    handlePreviewIconError(event) {
      const renderKey = event?.currentTarget?.dataset?.previewRenderKey
      if (renderKey !== undefined && String(this.previewState?.renderKey) === renderKey && this.previewState?.kind === 'format') {
        this.previewIconFailed = true
      }
    },
    handleCoverError(event, renderKey = this.coverKey) {
      this.$emit('cover-error', {
        event,
        image: event?.currentTarget || event?.target,
        key: renderKey,
      })
    },
  },
  mounted() {
    this.previewMounted = true
    this.observeForPreview()
  },
  beforeUnmount() {
    this.previewDisposed = true
    this.previewMounted = false
    this.cancelPreviewWork()
  },
}
</script>
