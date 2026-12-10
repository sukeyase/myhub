import type { AppearanceSettings } from '../models/appearance'
import type { StorageBinding } from '../types/storageBinding'

export interface RendererEventPayloadMap {
  'route-changed': { routeName: string | symbol }
  'custom-pages-updated': void
  'recommendations-toggled': { enabled: boolean }
  'audio-player-layout-changed': 'mainbar' | 'bottom'
  'home-open-batch-import': void
  'collections-open-smart-package-import': void
  'disguise-mode-changed': { enabled: boolean }
  'safety-key-changed': { enabled: boolean; url: string }
  'auto-backup-interval-changed': { interval: number }
  'custom-app-title-changed': { title: string }
  'custom-app-subtitle-changed': { subtitle: string }
  'appearance-changed': {
    appearance: AppearanceSettings | null
    themeId: string
    resolvedTheme: 'light' | 'dark'
  } | null
  'background-image-changed': { path: string; source: 'user' | 'theme' | 'none' } | null
  'global-play-audio': GlobalAudioPlaybackRequest
  'global-add-to-playlist': PlaylistAudio
  'grm:user-profile-saved': void
  'dossier-created': void
}

export interface GlobalAudioPlaybackRequest {
  id?: string | number
  name: string
  filePath: string
  resourcePath: string
  artist?: string
  duration?: number
  playCount?: number
  lastPlayed?: string
  firstPlayed?: string | null
  coverPath?: string
  tags?: string[]
  actors?: string[]
  description?: string
  addedDate?: string
  rating?: number
  comment?: string
  isFavorite?: boolean
  activityRequestId?: string
}

export interface PlaylistAudio {
  id: string | number
  name: string
  filePath: string
  resourcePath: string
  storageBinding: StorageBinding | null
  artist: string
  duration: number
  coverPath: string
}

export type RendererEventName = keyof RendererEventPayloadMap
export type RendererEventListener<Name extends RendererEventName> = (
  detail: RendererEventPayloadMap[Name],
) => void

type AnyRendererEventListener = (detail: unknown) => void
interface RendererEventListenerEntry {
  listener: AnyRendererEventListener
  subscriptions: Set<object>
}

const listeners = new Map<RendererEventName, Map<AnyRendererEventListener, RendererEventListenerEntry>>()

/**
 * DOM compatibility is explicit and limited to contracts still consumed by
 * legacy renderer code, existing automation, or public integration points.
 * Internal publishers and consumers should use this typed bus directly.
 */
const LEGACY_DOM_EVENTS = new Set<RendererEventName>([
  'background-image-changed',
  'route-changed',
  'global-play-audio',
  'home-open-batch-import',
  'disguise-mode-changed',
])

const LEGACY_DOM_INPUT_EVENTS = new Set<RendererEventName>([
  // The browser regression harness and legacy renderer callers use this event
  // as an input; internal publishers use the typed bus and do not mirror it out.
  'appearance-changed',
  'background-image-changed',
  'global-play-audio',
  'home-open-batch-import',
])

const rendererEmittedDomEvents = new WeakSet<Event>()
const legacyDomBridgeHandlers = new Map<RendererEventName, EventListener>()

type RendererHotContext = { dispose(callback: () => void): void }
const rendererHotContext = (import.meta as ImportMeta & { hot?: RendererHotContext }).hot

function notifyListeners<Name extends RendererEventName>(
  name: Name,
  detail: RendererEventPayloadMap[Name],
): void {
  const eventListeners = listeners.get(name)
  if (!eventListeners) return

  for (const entry of Array.from(eventListeners.values())) {
    if (eventListeners.get(entry.listener) !== entry || entry.subscriptions.size === 0) continue
    try {
      entry.listener(detail)
    } catch (error) {
      // Event listeners are independent observers; one failure must not block
      // the remaining listeners or prevent a compatibility notification.
      console.error(`[rendererEventBus] Listener failed for "${name}":`, error)
    }
  }
}

function addLegacyDomInputBridge<Name extends RendererEventName>(name: Name): void {
  if (
    !LEGACY_DOM_INPUT_EVENTS.has(name)
    || legacyDomBridgeHandlers.has(name)
    || typeof window === 'undefined'
  ) return

  const handler: EventListener = (event) => {
    if (rendererEmittedDomEvents.has(event)) return
    const detail = (event as CustomEvent<RendererEventPayloadMap[Name]>).detail
    notifyListeners(name, detail)
  }
  legacyDomBridgeHandlers.set(name, handler)
  window.addEventListener(name, handler)
}

function removeLegacyDomInputBridge(name: RendererEventName): void {
  const handler = legacyDomBridgeHandlers.get(name)
  if (!handler) return
  if (typeof window !== 'undefined') window.removeEventListener(name, handler)
  legacyDomBridgeHandlers.delete(name)
}

/** Subscribe to a same-renderer application event. The returned cleanup is idempotent. */
export function onRendererEvent<Name extends RendererEventName>(
  name: Name,
  listener: RendererEventListener<Name>,
): () => void {
  let eventListeners = listeners.get(name)
  if (!eventListeners) {
    eventListeners = new Map<AnyRendererEventListener, RendererEventListenerEntry>()
    listeners.set(name, eventListeners)
  }

  const storedListener = listener as AnyRendererEventListener
  let entry = eventListeners.get(storedListener)
  if (!entry) {
    entry = { listener: storedListener, subscriptions: new Set<object>() }
    eventListeners.set(storedListener, entry)
  }
  const subscriptionToken = {}
  entry.subscriptions.add(subscriptionToken)
  addLegacyDomInputBridge(name)
  let subscribed = true

  return () => {
    if (!subscribed) return
    subscribed = false
    entry?.subscriptions.delete(subscriptionToken)
    if (entry?.subscriptions.size === 0 && eventListeners?.get(storedListener) === entry) {
      eventListeners.delete(storedListener)
    }
    if (eventListeners?.size === 0 && listeners.get(name) === eventListeners) {
      listeners.delete(name)
      removeLegacyDomInputBridge(name)
    }
  }
}

/** Publish a typed event and, for the explicit compatibility set, mirror it to window. */
export function emitRendererEvent<Name extends RendererEventName>(
  name: Name,
  detail: RendererEventPayloadMap[Name],
): void {
  notifyListeners(name, detail)

  if (!LEGACY_DOM_EVENTS.has(name) || typeof window === 'undefined' || typeof CustomEvent === 'undefined') return
  const legacyEvent = new CustomEvent(name, { detail })
  rendererEmittedDomEvents.add(legacyEvent)
  window.dispatchEvent(legacyEvent)
}

rendererHotContext?.dispose(() => {
  for (const name of Array.from(legacyDomBridgeHandlers.keys())) {
    removeLegacyDomInputBridge(name)
  }
  listeners.clear()
})
