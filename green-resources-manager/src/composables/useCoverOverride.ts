import { computed, onScopeDispose, ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { onRendererEvent } from '../services/rendererEventBus'
import type { CoverStudioOverride, CoverStudioTarget } from '../types/coverStudio'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import { normalizeResourceType } from '../utils/resourceReference'
import { captureLibrarySession, librarySessionKey } from '../services/librarySession'

export type CoverTarget = CoverStudioTarget
export type CoverOverride = CoverStudioOverride

function keyOf(target: CoverTarget): string {
  return JSON.stringify([librarySessionKey(), target.targetKind, target.targetType, target.targetId])
}

function createEntry(target: CoverTarget) {
  return { target, key: keyOf(target), override: shallowRef<CoverOverride | null>(null), consumers: 0, ticket: 0, state: 'idle' as 'idle' | 'pending' | 'ready' }
}

type Entry = ReturnType<typeof createEntry>
const active = new Map<string, Entry>()
const queued = new Set<Entry>()
const disguise = ref(false)
let scheduled = false
let consumers = 0
let unsubscribe: Array<() => void> = []

export function resourceCoverTarget(type: unknown, id: unknown): CoverTarget | null {
  const targetType = normalizeResourceType(type)
  const targetId = typeof id === 'string' || typeof id === 'number' ? String(id).trim() : ''
  return targetType && targetId ? { targetKind: 'resource', targetType, targetId } : null
}

export function canOpenCoverStudio(): boolean {
  return typeof window !== 'undefined' && !isDisguiseModeEnabled()
    && typeof window.electronAPI?.coverStudioGetOverride === 'function'
}

export function coverObjectPosition(override: CoverOverride | null | undefined): string {
  return override ? `${override.focalX}% ${override.focalY}%` : 'center 18%'
}

function invalidate(): void {
  queued.clear()
  active.forEach(entry => {
    entry.ticket++
    entry.override.value = null
    entry.state = 'idle'
    enqueue(entry)
  })
}

function refreshAppearance(): void {
  const next = isDisguiseModeEnabled()
  if (next === disguise.value) return
  disguise.value = next
  invalidate()
}

function changeTarget(target?: CoverTarget): void {
  if (!target?.targetKind || !target.targetId) {
    invalidate()
    return
  }
  const entry = active.get(keyOf(target))
  if (entry) enqueue(entry, true)
}

function enqueue(entry: Entry, refresh = false): void {
  if (typeof window === 'undefined' || disguise.value || isDisguiseModeEnabled()) return
  if (!refresh && entry.state !== 'idle') return
  entry.ticket++
  entry.state = 'pending'
  queued.add(entry)
  if (scheduled) return
  scheduled = true
  queueMicrotask(flush)
}

async function flush(): Promise<void> {
  scheduled = false
  const entries = [...queued].map(entry => ({ entry, ticket: entry.ticket }))
  queued.clear()
  const batchSize = 256
  const bridge = window.electronAPI
  const currentLibrary = captureLibrarySession()
  await Promise.allSettled(Array.from({ length: Math.ceil(entries.length / batchSize) }, async (_, index) => {
    const batch = entries.slice(index * batchSize, (index + 1) * batchSize)
    let result: (CoverOverride | null)[] | undefined
    try {
      if (!disguise.value && !isDisguiseModeEnabled()) {
        const response = await bridge?.coverStudioGetOverridesBatch?.(batch.map(({ entry }) => entry.target))
        if (response?.ok) result = response.entries
      }
    } finally {
      if (!currentLibrary() || disguise.value || isDisguiseModeEnabled()) return
      batch.forEach(({ entry, ticket }, offset) => {
        if (entry.ticket !== ticket || !entry.consumers) return
        entry.state = result ? 'ready' : 'idle'
        if (result) entry.override.value = result[offset] ?? null
      })
    }
  }))
}

function release(entry: Entry): void {
  if (--entry.consumers) return
  queued.delete(entry)
  active.delete(entry.key)
}

export function useCoverOverride(target: MaybeRefOrGetter<CoverTarget | null | undefined>) {
  const current = shallowRef<Entry | null>(null)
  if (typeof window !== 'undefined') {
    if (!consumers++) {
      disguise.value = isDisguiseModeEnabled()
      const stop = window.electronAPI?.onCoverOverrideChanged?.(changeTarget)
      window.addEventListener('disguise-mode-changed', refreshAppearance)
      window.addEventListener('storage', refreshAppearance)
      unsubscribe = [
        () => window.removeEventListener('disguise-mode-changed', refreshAppearance),
        () => window.removeEventListener('storage', refreshAppearance),
        onRendererEvent('appearance-changed', refreshAppearance),
        onRendererEvent('grm:user-profile-saved', invalidate),
      ]
      if (typeof stop === 'function') unsubscribe.push(stop)
    }
    watch(() => {
      const value = toValue(target)
      return value?.targetId ? keyOf(value) : ''
    }, key => {
      if (current.value) release(current.value)
      const value = toValue(target)
      if (!key || !value) {
        current.value = null
        return
      }
      const entry = active.get(key) ?? createEntry({ ...value })
      active.set(key, entry)
      entry.consumers++
      current.value = entry
      enqueue(entry)
    }, { immediate: true, flush: 'sync' })
    onScopeDispose(() => {
      if (current.value) release(current.value)
      if (--consumers) return
      unsubscribe.forEach(stop => stop())
      unsubscribe = []
    })
  }
  return computed(() => disguise.value || isDisguiseModeEnabled() ? null : current.value?.override.value ?? null)
}
