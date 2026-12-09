/**
 * Phase 16: Renderer-side canonical resource identity mapping.
 * Must match backend resource-identity.js + media-group-repository.js ROLE_IDENTITY_COMPAT.
 */

/** Normalize a raw resourceType string to a canonical identity. */
export function normalizeMediaResourceIdentity(raw: string | undefined | null): string | null {
  if (!raw) return null
  const t = raw.toLowerCase().trim()
  const map: Record<string, string> = {
    movie: 'video', video: 'video', videos: 'video',
    videofolder: 'videoFolder', animation: 'videoFolder',
    singleimage: 'singleImage', 'single-image': 'singleImage',
    manga: 'manga', image: 'manga', images: 'manga',
    audio: 'audio', audiofolder: 'audioFolder',
    game: 'games', games: 'games',
    software: 'software', soft: 'software',
    novel: 'novel', novels: 'novel', website: 'website',
    other: 'other',
  }
  return map[t] || null
}

/** Map canonical identity to pageId for SQLite queries. */
export function resolveMediaPageId(identity: string): string | null {
  const map: Record<string, string> = {
    video: 'videos', videoFolder: 'anime-series',
    games: 'games', software: 'software',
    manga: 'images', singleImage: 'single-image',
    novel: 'novels', website: 'websites',
    audio: 'audio', audioFolder: 'audio',
    other: 'other',
  }
  return map[identity] || null
}

/** Role compatibility for ADD-MEMBER (main excluded — addMember cannot create main). Containers have no roles. */
export function getCompatibleRolesForAddMember(identity: string): string[] {
  switch (identity) {
    case 'video': return ['alternateVideo']
    case 'singleImage': case 'manga': return ['cover', 'gallery']
    case 'audio': return ['audioTrack']
    case 'games': case 'novel': return ['attachment']
    case 'other': return ['subtitle', 'attachment']
    case 'videoFolder': case 'audioFolder': return []
    default: return []
  }
}

/** All compatible roles for a given identity (including main, for change-main). */
export function getCompatibleRoles(identity: string): string[] {
  switch (identity) {
    case 'video': return ['main', 'alternateVideo']
    case 'singleImage': case 'manga': return ['main', 'cover', 'gallery']
    case 'audio': return ['audioTrack']
    case 'games': case 'novel': return ['main', 'attachment']
    case 'other': return ['subtitle', 'attachment']
    default: return []
  }
}

/** System resource-page admission for manual groups; companion-only types are not owners.
 * Reuse the manual role contract above rather than maintaining another type allowlist.
 * Custom-category admission still belongs to the backend's allowedResourceTypes policy.
 */
export function canOwnManualMediaGroup(rawType: string | undefined | null): boolean {
  const identity = normalizeMediaResourceIdentity(rawType)
  return identity !== null && getCompatibleRoles(identity).includes('main')
}

/**
 * A resource page may display groups when its resources are valid members,
 * even when that page does not own the group. Write actions still belong to
 * the owner page (`MediaGroupData.pageId`).
 */
export function canViewMediaGroupsForResourcePage(rawType: string | undefined | null): boolean {
  const identity = normalizeMediaResourceIdentity(rawType)
  return identity !== null && (
    canOwnManualMediaGroup(identity)
    || identity === 'manga'
    || identity === 'singleImage'
  )
}

export type MediaResourceGalleryKind = 'still' | 'gif' | 'video' | 'album' | null

/** Classifies gallery content from trusted resource identity and its real file extension. */
export function mediaResourceGalleryKind(
  rawType: string | undefined | null,
  rawPathOrFormat: string | undefined | null,
): MediaResourceGalleryKind {
  const identity = normalizeMediaResourceIdentity(rawType)
  if (identity === 'video') return 'video'
  if (identity === 'manga') return 'album'
  if (identity !== 'singleImage') return null

  const value = typeof rawPathOrFormat === 'string' ? rawPathOrFormat.trim() : ''
  const filename = (value.split(/[\\/]/).pop() ?? value).split(/[?#]/, 1)[0] ?? ''
  const extension = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1]?.toLowerCase()
  return extension === 'gif' ? 'gif' : 'still'
}

/** Normalized image file type for UI badges, independent of editable tags. */
export function isAnimatedGifResource(
  rawType: string | undefined | null,
  rawPath: string | undefined | null,
): boolean {
  return mediaResourceGalleryKind(rawType, rawPath) === 'gif'
}
