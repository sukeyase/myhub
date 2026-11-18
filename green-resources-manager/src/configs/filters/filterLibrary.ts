import type { FilterItem } from '../../types/filter'
import { isFavoritableAndFavorited } from '../../utils/favoriteStatus'
import { isRemoteWebsiteResource } from '../../utils/resourceLocalAvailability'

type FilterKey = 'resourceField' | 'runningStatus' | 'favoriteStatus' | 'missingResources'

export interface RunningStatusParams {
  runningLabel: string
}

export interface ResourceFieldParams {
  resource: string
  field: string
}

interface FavoriteStatusParams {
  getLabel: () => string
}

interface MissingResourcesParams {
  missingLabel: string
}

type ExtractFn<T = any> = (items: T[], additionalData?: any) => FilterItem[]
type MatchFn<T = any> = (
  item: T,
  selected: string[],
  excluded: string[],
  additionalData?: any,
) => boolean

interface FilterFunctions<T = any> {
  extractFn?: ExtractFn<T>
  matchFn?: MatchFn<T>
}

type FilterFactory = (params: any) => FilterFunctions

function createResourceFieldFilter(_params: ResourceFieldParams): FilterFunctions {
  return {
    extractFn: undefined,
    matchFn: undefined,
  }
}

function createRunningStatusFilter({ runningLabel }: RunningStatusParams): FilterFunctions {
  const isRunning = (item: any, additionalData?: any): boolean => (
    typeof additionalData?.isGameRunning === 'function'
      && Boolean(additionalData.isGameRunning(item))
  )

  return {
    extractFn: (items, additionalData) => {
      let count = 0
      items.forEach(item => {
        if (isRunning(item, additionalData)) count += 1
      })
      return [{ name: runningLabel, count }]
    },
    matchFn: (item, selected, excluded, additionalData) => {
      const running = isRunning(item, additionalData)
      if (excluded.includes(runningLabel) && running) return false
      if (selected.length === 0) return true
      return selected.includes(runningLabel) && running
    },
  }
}

function createFavoriteStatusFilter({ getLabel }: FavoriteStatusParams): FilterFunctions {
  return {
    extractFn: items => {
      let count = 0
      items.forEach(item => {
        if (isFavoritableAndFavorited(item)) count += 1
      })
      return [{ name: getLabel(), count }]
    },
    matchFn: (item, selected, excluded) => {
      const favorited = isFavoritableAndFavorited(item)
      if (excluded.length > 0 && favorited) return false
      if (selected.length === 0) return true
      return favorited
    },
  }
}

function createMissingResourcesFilter({ missingLabel }: MissingResourcesParams): FilterFunctions {
  const isMissingLocalResource = (item: any): boolean => {
    const fileExists = item?.fileExists
    const value = fileExists !== null && typeof fileExists === 'object' && 'value' in fileExists
      ? fileExists.value
      : fileExists
    return value === false && !isRemoteWebsiteResource(item)
  }

  return {
    extractFn: items => {
      let count = 0
      items.forEach(item => {
        if (isMissingLocalResource(item)) count += 1
      })
      return [{ name: missingLabel, count }]
    },
    matchFn: (item, selected, excluded) => {
      const missing = isMissingLocalResource(item)
      if (excluded.includes(missingLabel) && missing) return false
      if (selected.length === 0) return true
      return selected.includes(missingLabel) && missing
    },
  }
}

export const filterLibrary: Record<FilterKey, FilterFactory> = {
  resourceField: createResourceFieldFilter,
  runningStatus: createRunningStatusFilter,
  favoriteStatus: createFavoriteStatusFilter,
  missingResources: createMissingResourcesFilter,
}

export type FilterType = keyof typeof filterLibrary

export function getFilterFunctions(filterType: FilterType, params: any): FilterFunctions {
  if (Object.prototype.hasOwnProperty.call(filterLibrary, filterType)) {
    return filterLibrary[filterType](params)
  }
  throw new Error('未知的 filterType: ' + filterType)
}
