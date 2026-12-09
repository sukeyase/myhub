import { ref } from 'vue'
import { resolveResourceAvailability } from '../services/ResourceAvailabilityService'
import { textReadingService } from '../services/textReadingService'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { TEXT_READER_EXTENSIONS } from '../constants/novelExtensions'
import type { StorageBinding } from '../types/storageBinding'
import type { QuickLookCurrentItem } from './useQuickLookContext'

export type QuickLookPreviewKind = 'image' | 'audio' | 'video' | 'text' | 'pdf' | 'summary' | 'hidden' | 'unavailable'

export interface QuickLookPreviewState {
  kind: QuickLookPreviewKind
  loading: boolean
  sourceUrl: string
  text: string
  pdfBytes: ArrayBuffer | null
  extension: string
  fileSize: number | null
  message: string
}

const TEXT_PREVIEW_CHARS = 6000
const DEV_DATA_URL_MAX_BYTES = 8 * 1024 * 1024
const TEXT_PREVIEW_EXTENSIONS = new Set<string>(TEXT_READER_EXTENSIONS.map(value => value.slice(1)))
const PREVIEW_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mpg: 'video/mpeg', mpeg: 'video/mpeg', wmv: 'video/x-ms-wmv', ogv: 'video/ogg',
  mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/opus', wma: 'audio/x-ms-wma',
}

function readField(resource: unknown, field: string): unknown {
  if (!resource || typeof resource !== 'object') return undefined
  return BaseResources.extractPrimitiveValue((resource as Record<string, unknown>)[field])
}

function readString(resource: unknown, field: string): string {
  const value = readField(resource, field)
  return typeof value === 'string' ? value.trim() : ''
}

function readNumber(resource: unknown, fields: string[]): number | null {
  for (const field of fields) {
    const value = readField(resource, field)
    if (value === null || value === undefined || value === '') continue
    const number = typeof value === 'number' ? value : Number(value)
    if (Number.isFinite(number) && number >= 0) return number
  }
  return null
}

function readStorageBinding(resource: unknown): StorageBinding | null | undefined {
  const value = readField(resource, 'storageBinding')
  if (value == null) return null
  if (typeof value !== 'object') return undefined
  const binding = value as Record<string, unknown>
  if (
    binding.version !== 1 ||
    typeof binding.stableId !== 'string' ||
    typeof binding.identitySource !== 'string' ||
    typeof binding.identityReliable !== 'boolean' ||
    typeof binding.relativePath !== 'string' ||
    (binding.entryKind !== 'file' && binding.entryKind !== 'directory') ||
    typeof binding.createdAt !== 'string' ||
    typeof binding.updatedAt !== 'string'
  ) return undefined
  return binding as unknown as StorageBinding
}

function extensionOf(path: string): string {
  const filename = path.split(/[\\/]/).pop() ?? ''
  const match = /\.([a-z0-9]{1,12})$/i.exec(filename)
  return match?.[1]?.toLowerCase() ?? ''
}

function classify(extension: string): QuickLookPreviewKind {
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'tif', 'tiff'].includes(extension)) return 'image'
  if (['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi', 'mpg', 'mpeg', 'wmv', 'ogv'].includes(extension)) return 'video'
  if (['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wma'].includes(extension)) return 'audio'
  if (extension === 'pdf') return 'pdf'
  if (TEXT_PREVIEW_EXTENSIONS.has(extension)) return 'text'
  return 'summary'
}

function devDataUrlWithKnownMime(dataUrl: unknown, extension: string): string {
  if (typeof dataUrl !== 'string') return ''
  const match = /^data:([^;,]+);base64,/i.exec(dataUrl)
  if (!match) return ''
  if (match[1].toLowerCase() !== 'application/octet-stream') return dataUrl
  const mime = PREVIEW_MIME_BY_EXTENSION[extension]
  return mime ? dataUrl.replace(/^data:application\/octet-stream;/i, `data:${mime};`) : ''
}

function isLoopbackDevelopmentOrigin(): boolean {
  if (window.location.protocol !== 'http:') return false
  const hostname = window.location.hostname.toLowerCase()
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
}

function newOperationId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch { /* fallback below */ }
  return `quick-look-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

interface TextSessionLease {
  sessionId: string
  operationId: string
  closePromise: Promise<void> | null
}

function emptyState(kind: QuickLookPreviewKind = 'summary'): QuickLookPreviewState {
  return { kind, loading: false, sourceUrl: '', text: '', pdfBytes: null, extension: '', fileSize: null, message: '' }
}

/** Bounded, read-only preview loader with latest-wins and text-session cleanup. */
export function useQuickLookPreview() {
  const state = ref<QuickLookPreviewState>(emptyState())
  let requestGeneration = 0
  let activeTextSession: TextSessionLease | null = null

  function isCurrent(generation: number): boolean {
    return requestGeneration === generation
  }

  function closeTextSession(lease: TextSessionLease, cancelOperation: boolean): Promise<void> {
    if (lease.closePromise) return lease.closePromise
    if (activeTextSession === lease) activeTextSession = null
    lease.closePromise = (async () => {
      if (cancelOperation) {
        try { await textReadingService.cancelTextOperation(lease.sessionId, lease.operationId) } catch { /* best-effort cancellation */ }
      }
      try { await textReadingService.closeTextSession(lease.sessionId) } catch { /* the session may already be retired */ }
    })()
    return lease.closePromise
  }

  function releaseActiveTextSession(): void {
    const lease = activeTextSession
    if (lease) void closeTextSession(lease, true)
  }

  function clear(): void {
    requestGeneration += 1
    releaseActiveTextSession()
    state.value = emptyState()
  }

  async function safeFileUrl(resolvedPath: string, extension: string): Promise<string> {
    const api = window.electronAPI
    if (typeof api?.getFileUrl === 'function') {
      try {
        const result = await api.getFileUrl(resolvedPath)
        if (result?.success && typeof result.url === 'string' && result.url.startsWith('file://')) {
          // Chromium's HTTP dev origin cannot load file:// URLs. Never expose a
          // raw path as a URL fallback in that environment. A small, stat-bound
          // DataURL is the only development fallback; packaged builds stream.
          if (window.location.protocol === 'file:') return result.url
          if (!isLoopbackDevelopmentOrigin()) return ''
          const stats = await api.getFileStats?.(resolvedPath)
          if (stats?.success && stats.isFile && typeof stats.size === 'number' && stats.size <= DEV_DATA_URL_MAX_BYTES) {
            const dataUrl = await api.readFileAsDataUrl?.(resolvedPath)
            return devDataUrlWithKnownMime(dataUrl, extension)
          }
          return ''
        }
        // Explicit bridge failure is authoritative. Do not fall back to a URL
        // that bypasses the bridge's path check.
        return ''
      } catch { return '' }
    }
    return ''
  }

  async function load(item: QuickLookCurrentItem, disguiseMode: boolean): Promise<void> {
    const generation = ++requestGeneration
    releaseActiveTextSession()
    state.value = emptyState(disguiseMode ? 'hidden' : 'summary')
    if (disguiseMode) {
      state.value.message = 'hidden'
      return
    }

    const resource = item.resource
    const resourcePath = readString(resource, 'resourcePath')
    const extension = extensionOf(resourcePath)
    const kind = classify(extension)
    const fileSize = readNumber(resource, ['fileSize', 'size', 'resourceSize'])
    state.value = { ...emptyState(kind), loading: kind !== 'summary', extension, fileSize }

    if (kind === 'summary' || !resourcePath) return
    const binding = readStorageBinding(resource)
    if (binding === undefined) {
      state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
      return
    }

    const identityId = readField(resource, 'id')
    const identityType = readString(resource, 'resourceType') || item.resourceType
    if (kind === 'text' && (typeof identityId !== 'string' && typeof identityId !== 'number' || !identityType)) {
      state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
      return
    }

    let resolvedPath = ''
    try {
      const resolution = await resolveResourceAvailability(binding, resourcePath, false, true)
      if (!isCurrent(generation)) return
      if (!resolution.success || resolution.status !== 'AVAILABLE' || !resolution.resolvedPath) {
        state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
        return
      }
      resolvedPath = resolution.resolvedPath
    } catch {
      if (isCurrent(generation)) state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
      return
    }

    if (kind === 'text') {
      let lease: TextSessionLease | null = null
      const operationId = newOperationId()
      try {
        const opened = await textReadingService.createTextSession({
          resourceRef: { resourceType: identityType, resourceId: identityId as string | number },
          expectedStorageBinding: binding ? { ...binding } : null,
        })
        if (!opened.ok || !opened.sessionId) {
          if (isCurrent(generation)) state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
          return
        }
        lease = { sessionId: opened.sessionId, operationId, closePromise: null }
        if (!isCurrent(generation)) return
        activeTextSession = lease
        const chunk = await textReadingService.readTextChunk({
          sessionId: lease.sessionId,
          maxChars: TEXT_PREVIEW_CHARS,
          charOffset: 0,
          operationId,
        })
        if (!isCurrent(generation)) return
        if (!chunk.ok || typeof chunk.text !== 'string') {
          state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
          return
        }
        state.value = { ...emptyState('text'), text: chunk.text, extension, fileSize }
      } catch {
        if (isCurrent(generation)) state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
      } finally {
        if (lease) await closeTextSession(lease, !isCurrent(generation))
      }
      return
    }

    if (kind === 'pdf') {
      try {
        const bytes = await window.electronAPI?.readPdfFileBytes?.(resolvedPath)
        if (!isCurrent(generation)) return
        if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0) {
          state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
          return
        }
        state.value = { ...emptyState('pdf'), pdfBytes: bytes, extension, fileSize }
      } catch {
        if (isCurrent(generation)) state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
      }
      return
    }

    try {
      const sourceUrl = await safeFileUrl(resolvedPath, extension)
      if (!isCurrent(generation)) return
      if (!sourceUrl) {
        state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
        return
      }
      state.value = { ...emptyState(kind), sourceUrl, extension, fileSize }
    } catch {
      if (isCurrent(generation)) state.value = { ...emptyState('unavailable'), extension, fileSize, message: 'unavailable' }
    }
  }

  function dispose(): void {
    requestGeneration += 1
    releaseActiveTextSession()
    state.value = emptyState()
  }

  return { state, load, clear, dispose }
}
