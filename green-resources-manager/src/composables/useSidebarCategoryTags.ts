import type { Ref } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { useCategoryContextTags } from './useCategoryContextTags'
import type { CategoriesChangedPayload, CategoryTagFacet } from '../types/category'
import { isKnownCategoryIdShape } from '../utils/categoryRoute'
import { buildSearchLocation, parseSearchQuery, sanitizeTag } from '../utils/searchQueryRoute'

/** Read-only Tag data and scoped navigation intent for the currently selected category. */
export interface SidebarCategoryTagsApi {
  categoryId: Ref<string | null>
  facets: Ref<CategoryTagFacet[]>
  loading: Ref<boolean>
  error: Ref<string>
  setCategory: (categoryId: string | null) => void
  retry: () => Promise<void>
  handleBroadcast: (payload: CategoriesChangedPayload) => void
  getSearchLocation: (categoryId: string, tagCanonical: string) => RouteLocationRaw | null
  dispose: () => void
}

/**
 * Adds category-ID validation and scoped Tag navigation around the existing
 * single-category context owner. Request generations, stale-result handling,
 * and members debounce remain owned by useCategoryContextTags.
 */
export function useSidebarCategoryTags(): SidebarCategoryTagsApi {
  const context = useCategoryContextTags()
  let alive = true

  function setCategory(categoryId: string | null): void {
    if (!alive) return
    const nextCategoryId = typeof categoryId === 'string' && isKnownCategoryIdShape(categoryId)
      ? categoryId
      : null
    context.setCategory(nextCategoryId)
  }

  async function retry(): Promise<void> {
    if (!alive) return
    const currentCategoryId = context.categoryId.value
    if (currentCategoryId === null || !isKnownCategoryIdShape(currentCategoryId)) return
    await context.retry()
  }

  function handleBroadcast(payload: CategoriesChangedPayload): void {
    if (!alive) return
    const currentCategoryId = context.categoryId.value
    if (currentCategoryId !== null && !isKnownCategoryIdShape(currentCategoryId)) {
      context.setCategory(null)
      return
    }
    context.handleBroadcast(payload)
  }

  function getSearchLocation(categoryId: string, tagCanonical: string): RouteLocationRaw | null {
    if (!alive || !isKnownCategoryIdShape(categoryId)) return null
    if (context.categoryId.value !== categoryId || context.loading.value || context.error.value !== '') return null
    if (typeof tagCanonical !== 'string' || tagCanonical.trim() === '') return null

    const facet = context.facets.value.find((item) => item.tagCanonical === tagCanonical)
    if (!facet || !Number.isSafeInteger(facet.count) || facet.count <= 0) return null

    const tagDisplay = sanitizeTag(facet.tagDisplay)
    if (tagDisplay === null) return null

    const location = buildSearchLocation({ categoryIds: [categoryId], tags: [tagDisplay] })
    if (typeof location !== 'object' || location === null || !('query' in location) || !location.query) return null

    // Fail closed if route sanitization ever drops either required scope field.
    const parsed = parseSearchQuery(location.query as Record<string, unknown>)
    if (!parsed.conditions.categoryIds.includes(categoryId) || !parsed.conditions.tags.includes(tagDisplay)) return null
    return location
  }

  function dispose(): void {
    if (!alive) return
    alive = false
    context.dispose()
  }

  return {
    categoryId: context.categoryId,
    facets: context.facets,
    loading: context.loading,
    error: context.error,
    setCategory,
    retry,
    handleBroadcast,
    getSearchLocation,
    dispose,
  }
}
