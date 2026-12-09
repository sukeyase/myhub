import { computed, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'

export const resourceViewModes = ['masonry', 'grid', 'list'] as const
export type ResourceViewMode = typeof resourceViewModes[number]

const masonryPages = new Set(['images', 'single-image', 'videos', 'anime', 'anime-series', 'games', 'novels', 'audio'])

export function defaultResourceViewMode(pageId: string): ResourceViewMode {
  return masonryPages.has(pageId) ? 'masonry' : 'grid'
}

export function useResourceViewPreference(
  scope: MaybeRefOrGetter<string>,
  fallback: MaybeRefOrGetter<ResourceViewMode>,
) {
  const key = computed(() => 'myhub.resource-view-mode.' + toValue(scope))
  const selected = ref<ResourceViewMode>(toValue(fallback))

  watch(key, () => {
    selected.value = toValue(fallback)
    try {
      const stored = localStorage.getItem(key.value)
      if (resourceViewModes.includes(stored as ResourceViewMode)) selected.value = stored as ResourceViewMode
    } catch {
      // Storage can be unavailable in private or sandboxed windows.
    }
  }, { immediate: true, flush: 'sync' })

  return computed({
    get: () => selected.value,
    set: (mode: ResourceViewMode) => {
      selected.value = mode
      try { localStorage.setItem(key.value, mode) } catch { /* Keep the in-memory preference. */ }
    },
  })
}
