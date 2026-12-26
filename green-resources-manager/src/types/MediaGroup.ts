/**
 * Phase 16: MediaGroup type definitions.
 *
 * Renderer-side types — never expose absolutePath, rootRealPath,
 * existingResourceId, fingerprint, StorageBinding, or SQL table names.
 */

export interface MediaGroupMemberData {
  id: string
  groupId: string
  resourceType: string
  resourceId: string
  role: 'main' | 'cover' | 'alternateVideo' | 'gallery' | 'subtitle' | 'audioTrack' | 'attachment'
  sortOrder: number
  addedAt: string
  updatedAt: string
}

export interface MediaGroupData {
  id: string
  pageId: string
  canonicalGroupKey: string
  displayName: string
  creatorName?: string
  version: number
  hasMain: boolean
  members: MediaGroupMemberData[]
  createdAt: string
  updatedAt: string
}

export interface CandidateMemberData {
  contentRating?: import('./batch-import').ImportContentRating
  candidateId: string
  relativeDisplayPath: string
  extension: string
  fileSize?: number
  suggestedRole: string
  roleConfidence: number
  alreadyImported: boolean
  alreadyGrouped: boolean
  ambiguous: boolean
  selected: boolean
}

export interface GroupCandidateData {
  contentRating?: import('./batch-import').ImportContentRating
  groupCandidateId: string
  displayName: string
  members: CandidateMemberData[]
  confidence: number
  confidenceLevel: 'high' | 'medium' | 'low'
}

export interface CandidateValidationFailure {
  candidateId: string
  code: string
}

// ============================================================================
// IPC input/output types
// ============================================================================

export interface MediaGroupCreateInput {
  pageId: string
  members: Array<{ resourceType: string; resourceId: string; role: string }>
  displayName?: string
  sourceOpId: string
}

export interface MediaGroupGetInput {
  groupId: string
}

export interface MediaGroupListInput {
  pageId: string
  limit?: number
  offset?: number
}

export interface MediaGroupAddMemberInput {
  groupId: string
  resourceType: string
  resourceId: string
  role: string
  sortOrder?: number
  expectedVersion: number
  sourceOpId: string
}

export interface MediaGroupRemoveMemberInput {
  groupId: string
  memberId: string
  expectedVersion: number
  sourceOpId: string
}

export interface MediaGroupChangeRoleInput {
  groupId: string
  memberId: string
  newRole: string
  expectedVersion: number
  sourceOpId: string
}

export interface MediaGroupChangeMainInput {
  groupId: string
  newMainMemberId: string
  expectedVersion: number
  sourceOpId: string
}

export interface MediaGroupMergeInput {
  sourceGroupIds: string[]
  targetGroupId: string
  expectedVersions: Record<string, number>
  sourceOpId: string
}

export interface MediaGroupSplitInput {
  groupId: string
  memberIds: string[]
  newGroupMainMemberId: string
  originalReplacementMainMemberId?: string
  allowOriginalMainMissing?: boolean
  expectedVersion: number
  sourceOpId: string
}

export interface MediaGroupDissolveInput {
  groupId: string
  expectedVersion: number
  sourceOpId: string
}

export interface MediaGroupConfirmCandidate {
  groupCandidateId: string
  displayName?: string
  members: Array<{
    candidateId: string
    selected: boolean
    overriddenRole?: string
  }>
}

export interface MediaGroupConfirmCandidatesInput {
  scanSessionId: string
  confirmed: MediaGroupConfirmCandidate[]
  commonTags?: string[]
  sourceOpId: string
}

export interface MediaGroupGetByResourceInput {
  resourceType: string
  resourceId: string
}

export interface MediaGroupReadMembersInput {
  groupId: string
  expectedVersion: number
}

export type MediaGroupReadMembersFailureCode =
  | 'INVALID_INPUT'
  | 'UNAUTHORIZED'
  | 'GROUP_NOT_FOUND'
  | 'VERSION_CONFLICT'
  | 'GROUP_MEMBER_LIMIT_EXCEEDED'
  | 'DATABASE_BUSY'
  | 'DATABASE_ERROR'

export type MediaGroupReadMemberCode =
  | 'INVALID_RESOURCE_TYPE'
  | 'RESOURCE_NOT_FOUND'
  | 'INVALID_RESOURCE_PAYLOAD'
  | 'RESOURCE_TYPE_MISMATCH'
  | 'RESOURCE_ID_MISMATCH'

export interface MediaGroupReadMemberBase {
  memberId: string
  resourceType: string
  resourceId: string
  role: string
  sortOrder: number
}

export type MediaGroupReadMember =
  | (MediaGroupReadMemberBase & { status: 'ready'; name: string; format: string })
  | (MediaGroupReadMemberBase & { status: 'missing' | 'invalid'; code: MediaGroupReadMemberCode })

export interface MediaGroupReadMembersSnapshot {
  groupId: string
  version: number
  members: MediaGroupReadMember[]
}

/** Public, path-safe identity used by the cross-page media group catalog. */
export interface MediaGroupGalleryMemberRef {
  resourceType: string
  resourceId: string
  role: string
  sortOrder: number
  pageId: string
}

/** Real cover member selected by the native catalog projection. */
export interface MediaGroupGalleryCover {
  resourceType: string
  resourceId: string
  pageId: string
  name: string
  resourcePath: string
  sourcePath: string
  coverPath?: string
  storageBinding?: unknown
}

/** Bounded all-page summary used by CollectionsView, Home, and card badge projections. */
export interface MediaGroupGallerySummary {
  id: string
  pageId: string
  canonicalGroupKey: string
  displayName: string
  creatorName: string
  version: number
  createdAt: string
  updatedAt: string
  memberCount: number
  creators: string[]
  counts: { image: number; gif: number; video: number; total: number }
  cover: MediaGroupGalleryCover | null
  /** Present only for a member-page query; contains refs that belong to that page. */
  memberRefs?: MediaGroupGalleryMemberRef[]
}

export interface MediaGroupGalleryListInput {
  limit: number
  offset: number
  memberPageId?: string
}

export interface MediaGroupGalleryListSnapshot {
  groups: MediaGroupGallerySummary[]
  total: number
  offset: number
  limit: number
}

export interface MediaGroupGalleryReadInput {
  groupId: string
  expectedVersion: number
  limit: number
  offset: number
}

export interface MediaGroupGalleryReadMember {
  memberId: string
  role: string
  sortOrder: number
  kind: 'still' | 'gif' | 'video' | 'album' | 'other' | 'unknown'
  format: string
  availability: 'available' | 'missing' | 'drive-offline' | 'unknown'
  resource: {
    id: string
    resourceType: string
    pageId: string
    name: string
    resourcePath: string
    storageBinding?: unknown
    pagesCount?: number
    coverPath?: string
    [key: string]: unknown
  } | null
}

export interface MediaGroupGalleryReadSnapshot {
  groupId: string
  version: number
  pageId: string
  offset: number
  limit: number
  total: number
  members: MediaGroupGalleryReadMember[]
}

export type MediaGroupGalleryFailureCode =
  | MediaGroupReadMembersFailureCode
  | 'INVALID_INPUT'
  | 'UNAUTHORIZED'
  | 'DATABASE_BUSY'
  | 'DATABASE_ERROR'

export type MediaGroupGalleryListResult =
  | { ok: true; data: MediaGroupGalleryListSnapshot }
  | { ok: false; code: MediaGroupGalleryFailureCode; message: string }

export type MediaGroupGalleryReadResult =
  | { ok: true; data: MediaGroupGalleryReadSnapshot }
  | { ok: false; code: MediaGroupGalleryFailureCode; message: string }

export type MediaGroupReadMembersResult =
  | { ok: true; data: MediaGroupReadMembersSnapshot }
  | { ok: false; code: MediaGroupReadMembersFailureCode; message: string }

export interface MediaGroupsChangedPayload {
  changeType: 'create' | 'update' | 'delete' | 'members-changed' | 'candidates-confirmed'
  pageId: string
  groupId?: string
  affectedGroupIds?: string[]
  invalidateScope: 'groups' | 'page'
  sourceOpId: string
  seq: number
}
