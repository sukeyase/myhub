import {
  computed,
  getCurrentScope,
  onScopeDispose,
  reactive,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { useSidebarCategoryTags, type SidebarCategoryTagsApi } from './useSidebarCategoryTags'
import type { SidebarCategoryTagContext } from '../components/app-shell/types'
import type { CategoriesChangedPayload } from '../types/category'
import type { TabKind, WorkspaceTabProjection } from '../types/workspace-tab'
import { buildCategoryLocation, isKnownCategoryIdShape } from '../utils/categoryRoute'
import { buildSearchLocation } from '../utils/searchQueryRoute'

export interface WorkspaceStartPageCategory {
  readonly id: string
  readonly label: string
  readonly icon: string
}

export interface WorkspaceStartPageTab {
  readonly id: string
  readonly kind: TabKind
}

export interface WorkspaceStartPageProjection {
  readonly activeTabId: string
  readonly activeSurfaceStatus: WorkspaceTabProjection['activeSurfaceStatus']
  readonly tabs: readonly WorkspaceStartPageTab[]
}

export interface UseWorkspaceStartPageInput {
  readonly projection: Readonly<Ref<WorkspaceStartPageProjection>>
  readonly categories: Readonly<Ref<readonly WorkspaceStartPageCategory[]>>
}

export interface WorkspaceStartPageControllerApi {
  readonly activeStartTabId: ComputedRef<string | null>
  readonly categories: ComputedRef<readonly WorkspaceStartPageCategory[]>
  readonly selectedCategoryId: ComputedRef<string | null>
  readonly selectedTagCanonical: ComputedRef<string | null>
  readonly searchQuery: ComputedRef<string>
  readonly tagContext: ComputedRef<SidebarCategoryTagContext | null>
  selectCategory(expectedTabId: string, categoryId: string): boolean
  selectTag(expectedTabId: string, categoryId: string, tagCanonical: string | null): boolean
  setSearchQuery(expectedTabId: string, query: string): boolean
  retryTags(expectedTabId: string, categoryId: string): Promise<boolean>
  getEnterLocation(
    expectedTabId: string,
    categoryId: string,
    tagCanonical: string | null,
  ): RouteLocationRaw | null
  getSearchLocation(expectedTabId: string, query: string): RouteLocationRaw | null
  handleBroadcast(payload: CategoriesChangedPayload): void
  dispose(): void
}

interface StartPageTabState {
  selectedCategoryId: string | null
  selectedTagCanonical: string | null
  searchQuery: string
}

interface ActiveTagOwner {
  readonly tabId: string
  readonly api: SidebarCategoryTagsApi
}

/**
 * Keeps start-page choices in this controller instance, keyed by confirmed
 * start-page tab ID. The host supplies the trusted workspace projection and
 * category entries; this composable only returns safe route intents.
 */
export function useWorkspaceStartPage({ projection, categories: categoryEntries }: UseWorkspaceStartPageInput): WorkspaceStartPageControllerApi {
  const disposed = shallowRef(false)
  const states = reactive(new Map<string, StartPageTabState>())
  const activeTagOwner = shallowRef<ActiveTagOwner | null>(null)
  let stopWatching: () => void = () => undefined

  const activeStartTabId = computed<string | null>(() => {
    if (disposed.value) return null
    const current = projection.value
    if (current.activeSurfaceStatus !== 'confirmed') return null
    const activeTab = current.tabs.find((tab) => tab.id === current.activeTabId)
    return activeTab?.kind === 'start-page' ? activeTab.id : null
  })

  const visibleCategories = computed<readonly WorkspaceStartPageCategory[]>(() => categoryEntries.value)

  function hasAvailableCategory(categoryId: string): boolean {
    return isKnownCategoryIdShape(categoryId) && categoryEntries.value.some((entry) => entry.id === categoryId)
  }

  function activeState(): StartPageTabState | null {
    const tabId = activeStartTabId.value
    return tabId === null ? null : states.get(tabId) ?? null
  }

  const selectedCategoryId = computed<string | null>(() => activeState()?.selectedCategoryId ?? null)
  const selectedTagCanonical = computed<string | null>(() => activeState()?.selectedTagCanonical ?? null)
  const searchQuery = computed<string>(() => activeState()?.searchQuery ?? '')

  const tagContext = computed<SidebarCategoryTagContext | null>(() => {
    const tabId = activeStartTabId.value
    const state = activeState()
    const owner = activeTagOwner.value
    const categoryId = state?.selectedCategoryId ?? null
    if (
      tabId === null ||
      categoryId === null ||
      !hasAvailableCategory(categoryId) ||
      owner === null ||
      owner.tabId !== tabId ||
      owner.api.categoryId.value !== categoryId
    ) return null

    return {
      navItemId: tabId,
      categoryId,
      facets: owner.api.facets.value,
      loading: owner.api.loading.value,
      error: owner.api.error.value,
    }
  })

  function disposeActiveTagOwner(): void {
    const owner = activeTagOwner.value
    if (owner === null) return
    activeTagOwner.value = null
    owner.api.dispose()
  }

  function synchronizeActiveTagOwner(): void {
    const tabId = activeStartTabId.value
    let owner = activeTagOwner.value
    if (owner !== null && owner.tabId !== tabId) {
      owner.api.dispose()
      activeTagOwner.value = null
      owner = null
    }

    const state = tabId === null ? null : states.get(tabId) ?? null
    const categoryId = state?.selectedCategoryId ?? null
    if (tabId === null || categoryId === null || !hasAvailableCategory(categoryId)) {
      disposeActiveTagOwner()
      return
    }

    if (owner === null) {
      owner = { tabId, api: useSidebarCategoryTags() }
      activeTagOwner.value = owner
    }
    if (owner.api.categoryId.value !== categoryId) owner.api.setCategory(categoryId)
  }

  function reconcileProjection(): void {
    if (disposed.value) return

    const startPageIds = new Set(
      projection.value.tabs
        .filter((tab) => tab.kind === 'start-page')
        .map((tab) => tab.id),
    )
    for (const tabId of states.keys()) {
      if (!startPageIds.has(tabId)) states.delete(tabId)
    }
    for (const tabId of startPageIds) {
      if (!states.has(tabId)) {
        states.set(tabId, {
          selectedCategoryId: null,
          selectedTagCanonical: null,
          searchQuery: '',
        })
      }
    }

    const availableCategoryIds = new Set(
      categoryEntries.value
        .filter((entry) => isKnownCategoryIdShape(entry.id))
        .map((entry) => entry.id),
    )
    for (const state of states.values()) {
      if (state.selectedCategoryId !== null && !availableCategoryIds.has(state.selectedCategoryId)) {
        state.selectedCategoryId = null
        state.selectedTagCanonical = null
      }
    }

    synchronizeActiveTagOwner()
  }

  function matchesActiveStartTab(expectedTabId: string): boolean {
    return !disposed.value && expectedTabId === activeStartTabId.value
  }

  function currentOwnerFor(tabId: string, categoryId: string): ActiveTagOwner | null {
    const owner = activeTagOwner.value
    if (
      !matchesActiveStartTab(tabId) ||
      !hasAvailableCategory(categoryId) ||
      owner === null ||
      owner.tabId !== tabId ||
      owner.api.categoryId.value !== categoryId
    ) return null
    return owner
  }

  function selectCategory(expectedTabId: string, categoryId: string): boolean {
    if (!matchesActiveStartTab(expectedTabId) || !hasAvailableCategory(categoryId)) return false
    const state = states.get(expectedTabId)
    if (state === undefined) return false

    if (state.selectedCategoryId !== categoryId) {
      state.selectedCategoryId = categoryId
      state.selectedTagCanonical = null
    }
    synchronizeActiveTagOwner()
    return true
  }

  function selectTag(expectedTabId: string, categoryId: string, tagCanonical: string | null): boolean {
    if (!matchesActiveStartTab(expectedTabId) || !hasAvailableCategory(categoryId)) return false
    const state = states.get(expectedTabId)
    if (state === undefined || state.selectedCategoryId !== categoryId) return false

    if (tagCanonical === null) {
      state.selectedTagCanonical = null
      return true
    }

    const owner = currentOwnerFor(expectedTabId, categoryId)
    if (owner === null || owner.api.getSearchLocation(categoryId, tagCanonical) === null) return false
    state.selectedTagCanonical = tagCanonical
    return true
  }

  function setSearchQuery(expectedTabId: string, query: string): boolean {
    if (!matchesActiveStartTab(expectedTabId) || typeof query !== 'string') return false
    const state = states.get(expectedTabId)
    if (state === undefined) return false
    state.searchQuery = query
    return true
  }

  async function retryTags(expectedTabId: string, categoryId: string): Promise<boolean> {
    if (!matchesActiveStartTab(expectedTabId) || !hasAvailableCategory(categoryId)) return false
    const state = states.get(expectedTabId)
    const owner = currentOwnerFor(expectedTabId, categoryId)
    if (
      state === undefined ||
      state.selectedCategoryId !== categoryId ||
      owner === null ||
      owner.api.loading.value
    ) return false

    await owner.api.retry()
    return true
  }

  function getEnterLocation(
    expectedTabId: string,
    categoryId: string,
    tagCanonical: string | null,
  ): RouteLocationRaw | null {
    if (!matchesActiveStartTab(expectedTabId) || !hasAvailableCategory(categoryId)) return null
    const state = states.get(expectedTabId)
    if (state === undefined || state.selectedCategoryId !== categoryId || state.selectedTagCanonical !== tagCanonical) {
      return null
    }
    if (tagCanonical === null) return buildCategoryLocation(categoryId)

    const owner = currentOwnerFor(expectedTabId, categoryId)
    return owner?.api.getSearchLocation(categoryId, tagCanonical) ?? null
  }

  function getSearchLocation(expectedTabId: string, query: string): RouteLocationRaw | null {
    if (!matchesActiveStartTab(expectedTabId) || typeof query !== 'string') return null
    const keyword = query.trim()
    if (keyword.length === 0 || keyword.length > 128) return null
    return buildSearchLocation({ keyword })
  }

  function handleBroadcast(payload: CategoriesChangedPayload): void {
    if (disposed.value) return
    const tabId = activeStartTabId.value
    const owner = activeTagOwner.value
    if (tabId === null || owner === null || owner.tabId !== tabId) return
    owner.api.handleBroadcast(payload)
  }

  function dispose(): void {
    if (disposed.value) return
    disposed.value = true
    stopWatching()
    disposeActiveTagOwner()
    states.clear()
  }

  stopWatching = watch(
    [
      () => projection.value.activeTabId,
      () => projection.value.activeSurfaceStatus,
      () => projection.value.tabs,
      () => categoryEntries.value,
    ],
    reconcileProjection,
    { immediate: true, flush: 'sync' },
  )

  if (getCurrentScope()) onScopeDispose(dispose)

  return {
    activeStartTabId,
    categories: visibleCategories,
    selectedCategoryId,
    selectedTagCanonical,
    searchQuery,
    tagContext,
    selectCategory,
    selectTag,
    setSearchQuery,
    retryTags,
    getEnterLocation,
    getSearchLocation,
    handleBroadcast,
    dispose,
  }
}
