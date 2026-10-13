import { ref, type Ref } from 'vue'
import type {
  CategoriesChangedPayload,
  CategoryEnvelope,
  CategoryTagFacet,
  CategoryTagFacetsResult,
} from '../types/category'

const RELOAD_DEBOUNCE_MS = 120

export interface CategoryContextTagsApi {
  categoryId: Ref<string | null>
  facets: Ref<CategoryTagFacet[]>
  loading: Ref<boolean>
  error: Ref<string>
  setCategory: (categoryId: string | null) => void
  retry: () => Promise<void>
  handleBroadcast: (payload: CategoriesChangedPayload) => void
  dispose: () => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFacetResult(value: unknown, categoryId: string): value is CategoryTagFacetsResult {
  if (!isRecord(value) || value.categoryId !== categoryId || !Array.isArray(value.facets)) return false
  const seen = new Set<string>()
  for (const item of value.facets) {
    if (!isRecord(item)) return false
    const canonical = item['tagCanonical']
    const display = item['tagDisplay']
    const count = item['count']
    if (typeof canonical !== 'string' || canonical.trim() === '' || seen.has(canonical)) return false
    if (typeof display !== 'string' || display.trim() === '') return false
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return false
    seen.add(canonical)
  }
  return true
}

/**
 * Owns the read-only Tag facet request for the currently selected category.
 * Broadcast ownership stays with CategoryCenterView, which forwards its single
 * categories-changed subscription here.
 */
export function useCategoryContextTags(): CategoryContextTagsApi {
  const categoryId = ref<string | null>(null)
  const facets = ref<CategoryTagFacet[]>([])
  const loading = ref(false)
  const error = ref('')

  let alive = true
  let generation = 0
  let reloadTimer: ReturnType<typeof setTimeout> | null = null

  function cancelReload(): void {
    if (reloadTimer !== null) {
      clearTimeout(reloadTimer)
      reloadTimer = null
    }
  }

  function isCurrent(generationValue: number, categoryIdValue: string): boolean {
    return alive && generationValue === generation && categoryId.value === categoryIdValue
  }

  function fail(generationValue: number, categoryIdValue: string, code: string): void {
    if (!isCurrent(generationValue, categoryIdValue)) return
    facets.value = []
    error.value = code
  }

  async function load(generationValue: number, categoryIdValue: string): Promise<void> {
    const api = window.electronAPI
    if (!api || typeof api.categoryTagFacets !== 'function') {
      fail(generationValue, categoryIdValue, 'API_NOT_AVAILABLE')
      return
    }

    let response: CategoryEnvelope<CategoryTagFacetsResult>
    try {
      response = await api.categoryTagFacets({ categoryId: categoryIdValue })
    } catch {
      fail(generationValue, categoryIdValue, 'DATABASE_ERROR')
      return
    }

    if (!isCurrent(generationValue, categoryIdValue)) return
    if (!response || response.ok !== true) {
      fail(generationValue, categoryIdValue, response?.code ?? 'DATABASE_ERROR')
      return
    }
    if (!isFacetResult(response.data, categoryIdValue)) {
      fail(generationValue, categoryIdValue, 'DATABASE_ERROR')
      return
    }

    facets.value = response.data.facets.map((facet) => ({
      tagCanonical: facet.tagCanonical,
      tagDisplay: facet.tagDisplay,
      count: facet.count,
    }))
    error.value = ''
  }

  async function run(generationValue: number, categoryIdValue: string): Promise<void> {
    if (!isCurrent(generationValue, categoryIdValue)) return
    loading.value = true
    error.value = ''
    try {
      await load(generationValue, categoryIdValue)
    } finally {
      if (isCurrent(generationValue, categoryIdValue)) loading.value = false
    }
  }

  function reset(): void {
    facets.value = []
    loading.value = false
    error.value = ''
  }

  function setCategory(nextCategoryId: string | null): void {
    if (!alive || nextCategoryId === categoryId.value) return
    cancelReload()
    categoryId.value = nextCategoryId
    generation += 1
    reset()
    if (nextCategoryId !== null) void run(generation, nextCategoryId)
  }

  async function retry(): Promise<void> {
    if (!alive || categoryId.value === null) return
    cancelReload()
    generation += 1
    const generationValue = generation
    const categoryIdValue = categoryId.value
    reset()
    await run(generationValue, categoryIdValue)
  }

  function handleBroadcast(payload: CategoriesChangedPayload): void {
    if (!alive || !payload || categoryId.value === null) return
    if (payload.changeType === 'delete' && payload.categoryId === categoryId.value) {
      setCategory(null)
      return
    }
    if (payload.changeType === 'tags') {
      if (payload.categoryId !== undefined) return
      generation += 1
      facets.value = []
      error.value = ''
      loading.value = true
    } else {
      if (payload.changeType !== 'members') return
      if (payload.categoryId !== undefined && payload.categoryId !== categoryId.value) return
    }

    cancelReload()
    reloadTimer = setTimeout(() => {
      reloadTimer = null
      if (!alive || categoryId.value === null) return
      generation += 1
      void run(generation, categoryId.value)
    }, RELOAD_DEBOUNCE_MS)
  }

  function dispose(): void {
    if (!alive) return
    alive = false
    generation += 1
    cancelReload()
    categoryId.value = null
    reset()
  }

  return { categoryId, facets, loading, error, setCategory, retry, handleBroadcast, dispose }
}
