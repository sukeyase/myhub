export interface MediaBookmarkIdentity {
  resourceType: 'video' | 'audio' | 'manga'
  resourceId: string
}

export interface MediaBookmark extends MediaBookmarkIdentity {
  id: string
  label: string
  positionMs: number
  pageIndex: number | null
  note: string | null
  createdAtMs: number
  updatedAtMs: number
}

export type AddMediaBookmarkInput = { resourceId: string; label?: string; note?: string | null } &
  ({ resourceType: 'video' | 'audio'; positionMs: number } | { resourceType: 'manga'; pageIndex: number })

export type MediaBookmarkResult<T extends object = Record<never, never>> =
  | ({ ok: true } & T)
  | { ok: false; code: string }

export interface MediaCoverUpdated {
  resourceType: 'video' | 'manga'
  resourceId: string
  coverPath: string
}
