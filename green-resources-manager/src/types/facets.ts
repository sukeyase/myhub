import type { StorageBinding } from './storageBinding'

export type FacetKind = 'tag' | 'character' | 'creator' | 'series'
export type FacetResourceType = 'games' | 'software' | 'manga' | 'singleImage' | 'video' |
  'novel' | 'website' | 'audio' | 'other' | 'audioFolder' | 'videoFolder' | 'mediaGroup'

export interface FacetRef {
  dimension: FacetKind
  canonical: string
}

interface FacetFilters {
  offset?: number
  limit?: number
}

export interface FacetSummaryInput extends FacetFilters {
  dimension?: FacetKind
  query?: string
  sortBy?: 'count' | 'recent' | 'name'
}

export interface FacetResourceQuery extends FacetFilters {
  include?: FacetRef[]
  exclude?: FacetRef[]
  resourceTypes?: FacetResourceType[]
  keyword?: string
  sortBy?: 'name' | 'updated' | 'added'
}

export interface FacetResourceItem {
  masked?: false
  entityKind: 'resource' | 'folder' | 'group'
  resourceType: FacetResourceType
  resourceId: string
  id: string
  name: string
  description?: string
  updatedAt?: string
  addedAt?: string
  pageId?: string
  coverPath?: string
  resourcePath?: string
  storageBinding?: StorageBinding
  isFavorite?: boolean
  actors?: string | string[]
  author?: string | string[]
  creator?: string | string[]
  creatorName?: string | string[]
  series?: string | string[]
  duration?: number | string
  pagesCount?: number | string
  tags?: string | string[]
  developers?: string | string[]
  artist?: string | string[]
}

export interface FacetMaskedResourceItem {
  name: string
  masked: true
}

export interface FacetRelatedItem extends FacetRef {
  display: string
  resourceCount: number
}

export interface FacetSummaryItem extends FacetRelatedItem {
  pinned: boolean
  dossierId: string | null
  customCoverPath?: string
  countsByType: Partial<Record<FacetResourceType, number>>
  sampleResources: FacetResourceItem[]
  related: FacetRelatedItem[]
}

export interface FacetReclassifyInput extends FacetRef {
  dimension: 'tag'
  targetDimension: FacetKind
}

export interface FacetPinInput extends FacetRef {
  pinned: boolean
}

export type FacetFailure = {
  success: false
  error: 'INVALID_INPUT' | 'NOT_FOUND' | 'UNAUTHORIZED' | 'SOURCE_UNAVAILABLE' |
    'DISGUISE_ACTIVE' | 'FACETS_UNAVAILABLE'
}

export type FacetListResult<T> = { success: true; items: T[]; total: number } | FacetFailure
export type FacetMutationResult = { success: true } | FacetFailure
