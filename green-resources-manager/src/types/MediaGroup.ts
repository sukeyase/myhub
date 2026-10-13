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
  version: number
  hasMain: boolean
  members: MediaGroupMemberData[]
  createdAt: string
  updatedAt: string
}

export interface CandidateMemberData {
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
