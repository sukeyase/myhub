import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import { filterLibrary, getFilterFunctions, type FilterType } from '../configs/filters/filterLibrary'
import { pageConfigLoader } from '../configs/pages/PageConfigLoader'
import i18n from '../locales'
import type { FilterConfig, FilterItem } from '../types/filter'
import type { SortOptionConfig } from '../types/sort'
import { sortBy } from '../utils/sortBy'

export interface ResourceFilterState {
  selected: Ref<string[]>
  excluded: Ref<string[]>
  items: Ref<FilterItem[]>
}

export interface ResourceFilterSnapshot {
  key: string
  title: string
  items: FilterItem[]
  selected: string[]
  excluded: string[]
}

export interface UseResourceFilterOptions {
  onFiltersRebuilt?: () => void
  getSortOptions?: () => readonly SortOptionConfig[]
}

export interface ResourceFilterResult<T> {
  filteredItems: ComputedRef<T[]>
  filteredGames: ComputedRef<T[]>
  filterStates: Record<string, ResourceFilterState>
  extractAllFilters: () => void
  extractAvailabilityFilters: () => void
  getFilterData: () => { filters: ResourceFilterSnapshot[] }
  stopLocaleWatch: () => void
  [dynamicMethod: string]: any
}

interface ResolvedFilter<T> {
  config: FilterConfig<T>
  fieldAccessor?: (item: T) => unknown
  extractFn?: (items: T[], additionalData?: any) => FilterItem[]
  matchFn?: (item: T, selected: string[], excluded: string[], additionalData?: any) => boolean
  matcherKind: 'factory' | 'custom' | 'none'
}

function unwrapValue(value: unknown): unknown {
  if (value !== null && typeof value === 'object' && 'value' in value) {
    return (value as { value?: unknown }).value
  }
  return value
}

function stringKey(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const key = String(value)
  return key.length > 0 ? key : null
}

function isFilterType(value: string): value is FilterType {
  return Object.prototype.hasOwnProperty.call(filterLibrary, value)
}

function titleForFavorites(): string {
  return i18n.global.t('common.favorites.filterTitle') as string
}

function labelForFavorites(): string {
  return i18n.global.t('common.favorites.onlyFavorites') as string
}

function createEmptyResult<T>(): ResourceFilterResult<T> {
  const filteredItems = computed<T[]>(() => [])
  return {
    filteredItems,
    filteredGames: filteredItems,
    filterStates: {},
    extractAllFilters: () => {},
    extractAvailabilityFilters: () => {},
    getFilterData: () => ({ filters: [] }),
    stopLocaleWatch: () => {},
  }
}

function toMethodSuffix(key: string): string {
  return key.length > 0 ? key.charAt(0).toUpperCase() + key.slice(1) : ''
}

function fieldValue<T>(filter: ResolvedFilter<T>, item: T): unknown {
  if (!filter.fieldAccessor) return undefined
  return unwrapValue(filter.fieldAccessor(item))
}

function getFilterKeys(value: unknown, isArray: boolean): string[] {
  const values = isArray ? (Array.isArray(value) ? value : []) : [value]
  const keys: string[] = []
  for (const entry of values) {
    const key = stringKey(unwrapValue(entry))
    if (key !== null) keys.push(key)
  }
  return keys
}

function extractFieldItems<T>(filter: ResolvedFilter<T>, items: T[]): FilterItem[] {
  if (!filter.fieldAccessor) return []
  const counts = new Map<string, number>()
  for (const item of items) {
    if (item === null || item === undefined) continue
    const value = fieldValue(filter, item)
    for (const key of getFilterKeys(value, filter.config.isArray === true)) {
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return Array.from(counts, ([name, count]) => ({ name, count }))
    .sort((left, right) => left.name.localeCompare(right.name))
}

function matchesDefaultFilter<T>(
  filter: ResolvedFilter<T>,
  item: T,
  selected: string[],
  excluded: string[],
): boolean {
  const value = fieldValue(filter, item)
  const keys = getFilterKeys(value, filter.config.isArray === true)

  if (excluded.length > 0 && keys.some(key => excluded.includes(key))) {
    return false
  }
  if (selected.length === 0) return true

  if (filter.config.isArray) {
    return selected.every(key => keys.includes(key))
  }
  return selected.some(key => keys.includes(key))
}

function matchesSearch<T>(item: T, query: string, filters: ResolvedFilter<T>[]): boolean {
  if (item === null || item === undefined) return false
  const resource = item as Record<string, unknown>
  const name = String(unwrapValue(resource.name) || '').toLowerCase()
  if (name.includes(query)) return true

  for (const filter of filters) {
    if (!filter.fieldAccessor) continue
    const value = fieldValue(filter, item)

    if (filter.config.isArray) {
      if (!Array.isArray(value)) continue
      if (value.some(entry => {
        const unwrapped = unwrapValue(entry)
        return unwrapped !== null
          && unwrapped !== undefined
          && String(unwrapped).toLowerCase().includes(query)
      })) return true
      continue
    }

    if (value !== null && value !== undefined && String(value).toLowerCase().includes(query)) return true
  }
  return false
}

function isDateSortField(field: string): boolean {
  return field === 'addedDate'
    || field === 'lastRead'
    || field === 'lastPlayed'
    || field === 'lastViewed'
}

function sortFieldValue<T>(item: T, field: string): unknown {
  if (item === null || item === undefined) return null
  // VideoFolder fields such as counts can be plain values, not ResourceFields.
  const raw = (item as Record<string, unknown>)[field]
  const value = unwrapValue(raw)
  if (isDateSortField(field)) {
    return value ? new Date(value as any).getTime() : null
  }
  return value !== null && value !== undefined ? value : null
}

export function useResourceFilter<T>(
  items: Ref<T[]>,
  searchQuery: Ref<string>,
  selectedSort: Ref<string>,
  pageId: string,
  additionalData?: any,
  options?: UseResourceFilterOptions,
): ResourceFilterResult<T> {
  const pageConfig = pageConfigLoader.getPageConfig(pageId)
  if (!pageConfig) return createEmptyResult<T>()

  const filterConfigs = Array.isArray(pageConfig.filterConfig)
    ? (pageConfig.filterConfig as unknown as FilterConfig<T>[]).map(config => ({
        ...config,
        ...(config.params ? { params: { ...config.params } } : {}),
      }))
    : []

  if (!filterConfigs.some(config => config.key === 'favorites')) {
    filterConfigs.unshift({
      key: 'favorites',
      title: titleForFavorites(),
      filterType: 'favoriteStatus',
      params: { getLabel: labelForFavorites },
    })
  }
  if (!filterConfigs.some(config => config.key === 'missing-resources')) {
    filterConfigs.unshift({
      key: 'missing-resources',
      title: '丢失的资源',
      filterType: 'missingResources',
      params: { missingLabel: '丢失的资源' },
    })
  }

  const resolvedFilters: ResolvedFilter<T>[] = filterConfigs.map(config => {
    let fieldAccessor: ((item: T) => unknown) | undefined
    if (config.filterType === 'resourceField') {
      const field = config.params?.field
      if (typeof field === 'string') {
        fieldAccessor = item => (item as Record<string, unknown> | null | undefined)?.[field]
      }
    } else if (typeof config.fieldAccessor === 'string') {
      const field = config.fieldAccessor
      fieldAccessor = item => (item as Record<string, unknown> | null | undefined)?.[field]
    } else if (typeof config.fieldAccessor === 'function') {
      fieldAccessor = config.fieldAccessor
    }

    let extractFn = config.extractFn
    let matchFn = config.matchFn
    let matcherKind: ResolvedFilter<T>['matcherKind'] = typeof matchFn === 'function' ? 'custom' : 'none'

    if (config.filterType && config.filterType !== 'resourceField' && config.params && isFilterType(config.filterType)) {
      const factory = getFilterFunctions(config.filterType, config.params)
      if (typeof factory.extractFn === 'function') extractFn = factory.extractFn
      if (typeof factory.matchFn === 'function') {
        matchFn = factory.matchFn
        matcherKind = 'factory'
      }
    }

    return { config, fieldAccessor, extractFn, matchFn, matcherKind }
  })

  const filterStates: Record<string, ResourceFilterState> = {}
  for (const filter of resolvedFilters) {
    if (!filterStates[filter.config.key]) {
      filterStates[filter.config.key] = {
        selected: ref<string[]>([]),
        excluded: ref<string[]>([]),
        items: ref<FilterItem[]>([]),
      }
    }
  }

  function extractFilter(filter: ResolvedFilter<T>, allItems: T[]): void {
    const filterItems = filter.extractFn
      ? filter.extractFn(allItems, additionalData)
      : extractFieldItems(filter, allItems)
    const state = filterStates[filter.config.key]
    if (state) state.items.value = Array.isArray(filterItems) ? filterItems.map(item => ({ ...item })) : []
  }

  function extractAllFilters(): void {
    const allItems = Array.isArray(items.value) ? items.value : []
    for (const filter of resolvedFilters) extractFilter(filter, allItems)
  }

  function shouldExtractAvailability(filter: ResolvedFilter<T>): boolean {
    const config = filter.config
    if (config.key === 'missing-resources' || config.filterType === 'missingResources') return true
    if (config.filterType === 'resourceField') {
      if (filter.extractFn) return true
      return config.params?.field === 'fileExists'
    }
    if (config.filterType && config.params && isFilterType(config.filterType)) return false
    if (typeof config.fieldAccessor === 'string') return config.fieldAccessor === 'fileExists'
    return true
  }

  function extractAvailabilityFilters(): void {
    const allItems = Array.isArray(items.value) ? items.value : []
    for (const filter of resolvedFilters) {
      if (shouldExtractAvailability(filter)) extractFilter(filter, allItems)
    }
  }

  function getFilterData(): { filters: ResourceFilterSnapshot[] } {
    return {
      filters: resolvedFilters.map(filter => {
        const state = filterStates[filter.config.key]
        return {
          key: filter.config.key,
          title: filter.config.title,
          items: (state?.items.value ?? []).map(item => ({ ...item })),
          selected: state?.selected.value.slice() ?? [],
          excluded: state?.excluded.value.slice() ?? [],
        }
      }),
    }
  }

  function setFilterState(key: string, value: string, mode: 'include' | 'exclude'): void {
    const state = filterStates[key]
    if (!state || typeof value !== 'string') return
    const current = mode === 'include' ? state.selected.value : state.excluded.value
    const opposite = mode === 'include' ? state.excluded.value : state.selected.value

    if (current.includes(value)) {
      const remaining = current.filter(item => item !== value)
      if (mode === 'include') state.selected.value = remaining
      else state.excluded.value = remaining
      if (opposite.includes(value)) {
        const oppositeRemaining = opposite.filter(item => item !== value)
        if (mode === 'include') state.excluded.value = oppositeRemaining
        else state.selected.value = oppositeRemaining
      }
      return
    }

    if (mode === 'include') {
      state.excluded.value = opposite.filter(item => item !== value)
      state.selected.value = [...current, value]
    } else {
      state.selected.value = opposite.filter(item => item !== value)
      state.excluded.value = [...current, value]
    }
  }

  const result: ResourceFilterResult<T> = {
    filteredItems: undefined as unknown as ComputedRef<T[]>,
    filteredGames: undefined as unknown as ComputedRef<T[]>,
    filterStates,
    extractAllFilters,
    extractAvailabilityFilters,
    getFilterData,
    stopLocaleWatch: () => {},
  }

  for (const filter of resolvedFilters) {
    const suffix = toMethodSuffix(filter.config.key)
    result['filterBy' + suffix] = (value: string) => setFilterState(filter.config.key, value, 'include')
    result['excludeBy' + suffix] = (value: string) => setFilterState(filter.config.key, value, 'exclude')
    result['clear' + suffix + 'Filter'] = () => {
      const state = filterStates[filter.config.key]
      if (state) {
        state.selected.value = []
        state.excluded.value = []
      }
    }
  }

  const filteredItems = computed<T[]>(() => {
    const allItems = Array.isArray(items.value) ? items.value : []
    const query = String(searchQuery.value ?? '').toLowerCase()
    const hasSearch = query.length > 0

    const activeFilters = resolvedFilters.filter(filter => {
      const state = filterStates[filter.config.key]
      if (!state) return false
      if (filter.matcherKind === 'custom' && filter.matchFn) return true
      return state.selected.value.length > 0 || state.excluded.value.length > 0
    })

    let filtered: T[]
    if (!hasSearch && activeFilters.length === 0) {
      filtered = allItems.slice()
    } else {
      // Built-in matchers only read conditions. Snapshot their reactive arrays once
      // per evaluation, and leave custom callbacks on the live, ordered path below.
      const preparedFilters = activeFilters.some(filter => filter.matcherKind === 'custom')
        ? null
        : activeFilters.map(filter => {
            const state = filterStates[filter.config.key]
            return { filter, selected: state.selected.value.slice(), excluded: state.excluded.value.slice() }
          })
      filtered = allItems.filter(item => {
        if (hasSearch && !matchesSearch(item, query, resolvedFilters)) return false
        if (preparedFilters) {
          for (const { filter, selected, excluded } of preparedFilters) {
            if (filter.matchFn) {
              if (!filter.matchFn(item, selected, excluded, additionalData)) return false
            } else if (filter.fieldAccessor && !matchesDefaultFilter(filter, item, selected, excluded)) {
              return false
            }
          }
          return true
        }
        for (const filter of resolvedFilters) {
          const state = filterStates[filter.config.key]
          if (!state) continue
          const selected = state.selected.value
          const excluded = state.excluded.value

          if (filter.matcherKind === 'factory' && filter.matchFn) {
            if (selected.length === 0 && excluded.length === 0) continue
            if (!filter.matchFn(item, selected, excluded, additionalData)) return false
            continue
          }

          if (filter.matcherKind === 'custom' && filter.matchFn) {
            if (!filter.matchFn(item, selected, excluded, additionalData)) return false
            continue
          }

          if (filter.fieldAccessor && (selected.length > 0 || excluded.length > 0)) {
            if (!matchesDefaultFilter(filter, item, selected, excluded)) return false
          }
        }
        return true
      })
    }

    const sortOptions = options?.getSortOptions?.() ?? pageConfig.sortOptions
    const sortOption = sortOptions?.find(option => option.id === selectedSort.value)
    if (!sortOption) return filtered

    return sortBy(filtered, {
      order: sortOption.order,
      fieldAccessor: item => sortFieldValue(item, sortOption.field),
    })
  })

  result.filteredItems = filteredItems
  result.filteredGames = filteredItems

  const stopLocaleWatch = watch(
    () => i18n.global.locale.value,
    () => {
      const favorites = resolvedFilters.find(filter => filter.config.key === 'favorites')
      if (favorites) {
        favorites.config.title = titleForFavorites()
        const state = filterStates.favorites
        if (state) {
          state.selected.value = []
          state.excluded.value = []
        }
      }
      extractAllFilters()
      try { options?.onFiltersRebuilt?.() } catch { /* keep the locale rebuild complete */ }
    },
  )
  result.stopLocaleWatch = stopLocaleWatch

  return result
}
