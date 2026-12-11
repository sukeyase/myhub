export type CoverStudioTargetKind = 'resource' | 'media_group' | 'dossier_avatar' | 'dossier_banner' | 'folder' | 'creator_avatar' | 'creator_cover' | 'creator_representative'

export interface CoverStudioTarget {
  targetKind: CoverStudioTargetKind
  targetType: string
  targetId: string
}

export interface CoverStudioFocal {
  focalX: number
  focalY: number
}

export interface CoverStudioMember {
  resourceType: string
  resourceId: string
  pageIndex?: number
}

export interface CoverStudioSource extends CoverStudioMember {
  kind: 'image' | 'album' | 'video'
  name: string
  src: string
  bookmarked?: boolean
}

export interface CoverStudioOverride extends CoverStudioTarget, CoverStudioFocal {
  coverFileName: string | null
  coverUrl: string | null
  sourceResourceType: string | null
  sourceResourceId: string | null
  width: number | null
  height: number | null
  aspectRatio: number | null
  updatedAtMs: number
}

type CoverStudioResult<T> = Promise<({ ok: true } & T) | { ok: false; code: string }>
export interface CoverStudioAPI {
  coverStudioGetOverride(target: CoverStudioTarget): CoverStudioResult<{ override: CoverStudioOverride | null }>
  coverStudioGetOverridesBatch(targets: CoverStudioTarget[]): CoverStudioResult<{ entries: (CoverStudioOverride | null)[] }>
  coverStudioSaveFromFile(target: CoverStudioTarget, focal: CoverStudioFocal): CoverStudioResult<{ override: CoverStudioOverride | null }>
  coverStudioSaveFromBytes(target: CoverStudioTarget, bytes: Uint8Array, mime: string, focal: CoverStudioFocal): CoverStudioResult<{ override: CoverStudioOverride | null }>
  coverStudioSaveFromMember(target: CoverStudioTarget, member: CoverStudioMember, focal: CoverStudioFocal): CoverStudioResult<{ override: CoverStudioOverride | null }>
  coverStudioUpdateFocal(target: CoverStudioTarget, focal: CoverStudioFocal): CoverStudioResult<{ override: CoverStudioOverride | null }>
  coverStudioResetToDefault(target: CoverStudioTarget): CoverStudioResult<{ override: CoverStudioOverride | null }>
  coverStudioPickFile(target: CoverStudioTarget): CoverStudioResult<{ bytes: Uint8Array; mime: string }>
  coverStudioListSources(target: CoverStudioTarget): CoverStudioResult<{ sources: CoverStudioSource[] }>
  onCoverOverrideChanged(callback: (target: CoverStudioTarget) => void): () => void
}
