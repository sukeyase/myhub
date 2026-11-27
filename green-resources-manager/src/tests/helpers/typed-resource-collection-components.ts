import type { DefineComponent } from 'vue'
import ResourceCollectionGridComponent from '../../components/library-shell/ResourceCollectionGrid.vue'
import ResourceLibraryCollectionComponent from '../../components/resource-library/ResourceLibraryCollection.vue'

type ViewMode = 'grid' | 'list'
type CollectionState = 'ready' | 'loading' | 'empty' | 'error'
type MaybeNumber = number | string

/** Mirrors the public generic props of ResourceCollectionGrid.vue for typed test mounts. */
export interface ResourceCollectionGridProps<T> {
  items?: T[]
  viewMode?: ViewMode
  state?: CollectionState
  itemKey?: keyof T | ((item: T, index: number) => string | number)
  ariaLabel?: string
  loadingTitle?: string
  loadingDescription?: string
  emptyTitle?: string
  emptyDescription?: string
  errorTitle?: string
  errorDescription?: string
  retryLabel?: string
  gridTemplateColumns?: string
  gap?: MaybeNumber
  padding?: MaybeNumber
  customStyle?: Record<string, string>
  singleColumnOnMobile?: boolean
  hasSupplementalContent?: boolean
}

/** Mirrors the public generic props of ResourceLibraryCollection.vue for typed test mounts. */
export interface ResourceLibraryCollectionProps<T> {
  items?: T[]
  itemKey?: keyof T | ((item: T, index: number) => string | number)
  viewMode?: ViewMode
  hasVisibleFolders?: boolean
  scale?: number
  baseWidth?: number
  minScaledWidth?: number
  maxScaledWidth?: number
  customLayoutStyle?: Record<string, string>
  singleColumnOnMobile?: boolean
}

/**
 * The legacy *.vue ambient shim erases SFC generic parameters for plain tsc.
 * Keep the one adapter boundary constrained to each component's declared props,
 * so tests retain strict item/key contracts while mounting the real component.
 */
export function resourceCollectionGridFor<T>(): DefineComponent<ResourceCollectionGridProps<T>> {
  return ResourceCollectionGridComponent as unknown as DefineComponent<ResourceCollectionGridProps<T>>
}

export function resourceLibraryCollectionFor<T>(): DefineComponent<ResourceLibraryCollectionProps<T>> {
  return ResourceLibraryCollectionComponent as unknown as DefineComponent<ResourceLibraryCollectionProps<T>>
}
