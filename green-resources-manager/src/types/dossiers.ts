import type { FacetKind, FacetResourceItem, FacetResourceType } from './facets'

export type DossierKind = 'character' | 'creator' | 'work'
export type DossierRole = 'featured' | 'member' | 'attachment'
export type DossierRule = { ruleKind: 'facet'; dimension: FacetKind; canonical: string } |
  { ruleKind: 'keyword'; keyword: string }

export type DossierEntity = ({
  entityKind: 'resource'
  resourceType: Exclude<FacetResourceType, 'mediaGroup'>
  resourceId: string
} | {
  entityKind: 'media_group'
  groupId: string
}) & { role?: DossierRole; sortOrder?: number }

export interface DossierArtworkSource {
  resourceType: FacetResourceType
  resourceId: string
  cropPosition?: string
}

export interface DossierAttribute {
  label: string
  value: string
}

export interface DossierInput {
  kind: DossierKind
  title: string
  subtitle?: string
  aliases?: string[]
  avatarSource?: DossierArtworkSource | null
  bannerSource?: DossierArtworkSource | null
  attributes?: DossierAttribute[]
  bioText?: string
  tags?: string[]
  relatedDossierIds?: string[]
  rating?: number
  pinned?: boolean
  rules?: DossierRule[]
  entities?: DossierEntity[]
}

export interface Dossier extends Required<Omit<DossierInput, 'entities'>> {
  id: string
  createdAt: string
  updatedAt: string
  counts: Partial<Record<FacetResourceType, number>>
  avatarResource?: FacetResourceItem
  bannerResource?: FacetResourceItem
  relatedDossiers?: Dossier[]
}

export interface DossierDraft {
  input: DossierInput
  candidates: FacetResourceItem[]
}

export interface DossierSuggestion {
  dimension: 'character' | 'creator' | 'series'
  canonical: string
  label: string
  count: number
  kind: DossierKind
}

export interface DossierResourceItem extends FacetResourceItem {
  role: DossierRole
  automatic: boolean
  sortOrder: number
}

interface PageQuery {
  offset?: number
  limit?: number
}

export interface DossierListQuery extends PageQuery {
  query?: string
  kind?: DossierKind
  pinned?: boolean
  sort?: 'recent' | 'name' | 'rating'
}

export type DossierMediaType = 'all' | 'manga' | 'singleImage' | 'video' | 'games' |
  'readingAudio' | 'mediaGroup' | 'attachments'

export interface DossierResourceQuery extends PageQuery {
  mediaType?: DossierMediaType
  role?: DossierRole
}

export interface DossierFailure {
  success: false
  error: 'INVALID_INPUT' | 'NOT_FOUND' | 'UNAUTHORIZED' | 'SOURCE_UNAVAILABLE' |
    'DISGUISE_ACTIVE' | 'DOSSIERS_UNAVAILABLE'
}

export type DossierResult<T = object> = ({ success: true } & T) | DossierFailure
export type DossierListResult<T> = DossierResult<{ items: T[]; total: number }>

export interface DossierApi {
  list(input?: DossierListQuery): Promise<DossierListResult<Dossier>>
  get(id: string): Promise<DossierResult<{ item: Dossier }>>
  create(input: DossierInput): Promise<DossierResult<{ item: Dossier }>>
  update(id: string, input: Partial<DossierInput>): Promise<DossierResult<{ item: Dossier }>>
  remove(id: string): Promise<DossierResult>
  attach(id: string, entities: DossierEntity[]): Promise<DossierResult>
  resources(id: string, input?: DossierResourceQuery): Promise<DossierListResult<DossierResourceItem>>
  findByFacet(dimension: FacetKind, canonical: string): Promise<DossierResult<{ item: Dossier | null }>>
  suggestFromLibrary(): Promise<DossierListResult<DossierSuggestion>>
  draftFromResources(entities: DossierEntity[]): Promise<DossierResult<{ draft: DossierDraft }>>
}
