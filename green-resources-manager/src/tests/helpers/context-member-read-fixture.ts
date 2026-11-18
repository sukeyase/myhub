import type {
  MediaGroupData,
  MediaGroupReadMember,
  MediaGroupReadMembersResult,
} from '../../types/MediaGroup'
import { normalizeResourceType } from '../../utils/resourceReference'

type FixtureResourceRow = Readonly<Record<string, unknown>>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readString(value: unknown): string {
  if (typeof value === 'string') return value
  if (!isRecord(value)) return ''
  return typeof value.value === 'string' ? value.value : ''
}

function readField(row: FixtureResourceRow, key: string): string {
  return readString(row[key])
}

function formatFromResourcePath(resourcePath: string): string {
  const segments = resourcePath.split(/[\\/]/)
  const filename = segments[segments.length - 1] ?? ''
  const dot = filename.lastIndexOf('.')
  if (dot <= 0 || dot === filename.length - 1) return ''

  const extension = filename.slice(dot + 1)
  return /^[A-Za-z0-9]+$/.test(extension) ? extension.toUpperCase() : ''
}

function projectMember(
  member: MediaGroupData['members'][number],
  rows: readonly FixtureResourceRow[],
): MediaGroupReadMember {
  const canonicalType = normalizeResourceType(member.resourceType)
  const projection = {
    memberId: member.id,
    resourceType: canonicalType || member.resourceType,
    resourceId: member.resourceId,
    role: member.role,
    sortOrder: member.sortOrder,
  }

  if (!canonicalType) {
    return { ...projection, status: 'invalid', code: 'INVALID_RESOURCE_TYPE' }
  }
  if (!member.resourceId) {
    return { ...projection, status: 'invalid', code: 'RESOURCE_ID_MISMATCH' }
  }

  const row = rows.find((candidate) =>
    normalizeResourceType(readField(candidate, 'resourceType')) === canonicalType &&
    readField(candidate, 'id') === member.resourceId,
  )

  if (row) {
    return {
      ...projection,
      status: 'ready',
      name: readField(row, 'name'),
      format: formatFromResourcePath(readField(row, 'resourcePath')),
    }
  }

  const sameIdRow = rows.find((candidate) => readField(candidate, 'id') === member.resourceId)
  if (sameIdRow) {
    return { ...projection, status: 'invalid', code: 'RESOURCE_TYPE_MISMATCH' }
  }

  return { ...projection, status: 'missing', code: 'RESOURCE_NOT_FOUND' }
}

/** Project existing controlled group rows into the public metadata-only read result. */
export function createContextMemberReadFixture(
  group: MediaGroupData,
  rows: readonly FixtureResourceRow[],
): MediaGroupReadMembersResult {
  return {
    ok: true,
    data: {
      groupId: group.id,
      version: group.version,
      members: group.members.map((member) => projectMember(member, rows)),
    },
  }
}
