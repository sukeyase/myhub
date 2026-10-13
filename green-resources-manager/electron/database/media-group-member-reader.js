'use strict'

const {
  LEAF_IDENTITIES,
  canonicalResourceIdentity,
  identityToTableName,
} = require('./resource-identity')
const { RESOURCE_TABLES } = require('./resource-table-map')

const MAX_GROUP_ID_LENGTH = 256
const MAX_GROUP_MEMBERS = 200
const GROUP_MEMBER_PROBE_LIMIT = MAX_GROUP_MEMBERS + 1
const INPUT_KEYS = new Set(['groupId', 'expectedVersion'])

function fail(code) {
  return { ok: false, code }
}

function validateInput(input) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null

    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) return null

    const keys = Reflect.ownKeys(input)
    if (keys.length !== INPUT_KEYS.size || !keys.every(key => INPUT_KEYS.has(key))) return null

    const groupIdDescriptor = Object.getOwnPropertyDescriptor(input, 'groupId')
    const versionDescriptor = Object.getOwnPropertyDescriptor(input, 'expectedVersion')
    if (!groupIdDescriptor || !Object.prototype.hasOwnProperty.call(groupIdDescriptor, 'value') ||
        !versionDescriptor || !Object.prototype.hasOwnProperty.call(versionDescriptor, 'value')) {
      return null
    }

    const { value: groupId } = groupIdDescriptor
    const { value: expectedVersion } = versionDescriptor
    if (typeof groupId !== 'string' || groupId.length === 0 || groupId.length > MAX_GROUP_ID_LENGTH) {
      return null
    }
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return null

    return { groupId, expectedVersion }
  } catch (_) {
    return null
  }
}

function memberProjection(row, resourceType) {
  return {
    memberId: row.id,
    resourceType: resourceType === undefined ? row.resourceType : resourceType,
    resourceId: row.resourceId,
    role: row.role,
    sortOrder: row.sortOrder,
  }
}

function invalidMember(row, code, resourceType) {
  return {
    ...memberProjection(row, resourceType),
    status: 'invalid',
    code,
  }
}

function hydrateMemberTx(db, row) {
  if (typeof row.id !== 'string' || row.id.length === 0 ||
      typeof row.role !== 'string' || row.role.length === 0 ||
      !Number.isSafeInteger(row.sortOrder)) {
    throw new Error('Invalid media group member metadata')
  }

  const identity = canonicalResourceIdentity(row.resourceType)
  if (!identity || !LEAF_IDENTITIES.has(identity)) {
    // Preserve the persisted reference when it has no supported canonical leaf identity.
    return invalidMember(row, 'INVALID_RESOURCE_TYPE')
  }

  const tableName = identityToTableName(identity)
  if (!tableName || !RESOURCE_TABLES.has(tableName)) {
    return invalidMember(row, 'INVALID_RESOURCE_TYPE', identity)
  }

  if (typeof row.resourceId !== 'string' || row.resourceId.length === 0) {
    return invalidMember(row, 'RESOURCE_ID_MISMATCH', identity)
  }

  const resourceRow = db.prepare(`SELECT id, jsonData FROM "${tableName}" WHERE id = ?`)
    .get(row.resourceId)
  if (!resourceRow) {
    return {
      ...memberProjection(row, identity),
      status: 'missing',
      code: 'RESOURCE_NOT_FOUND',
    }
  }

  let resource
  try {
    if (typeof resourceRow.jsonData !== 'string') throw new TypeError('jsonData is not text')
    resource = JSON.parse(resourceRow.jsonData)
  } catch (_) {
    return invalidMember(row, 'INVALID_RESOURCE_PAYLOAD', identity)
  }

  if (resource === null || typeof resource !== 'object' || Array.isArray(resource)) {
    return invalidMember(row, 'INVALID_RESOURCE_PAYLOAD', identity)
  }

  const resourceIdentity = canonicalResourceIdentity(resource.resourceType)
  if (!resourceIdentity || !LEAF_IDENTITIES.has(resourceIdentity) || resourceIdentity !== identity) {
    return invalidMember(row, 'RESOURCE_TYPE_MISMATCH', identity)
  }

  if (resourceRow.id !== row.resourceId ||
      !Object.prototype.hasOwnProperty.call(resource, 'id') ||
      typeof resource.id !== 'string' || resource.id !== row.resourceId) {
    return invalidMember(row, 'RESOURCE_ID_MISMATCH', identity)
  }

  return {
    ...memberProjection(row, identity),
    status: 'ready',
    resource,
  }
}

function readSnapshotTx(db, input) {
  const group = db.prepare('SELECT id, version FROM media_groups WHERE id = ?').get(input.groupId)
  if (!group) return fail('GROUP_NOT_FOUND')

  if (typeof group.id !== 'string' || group.id !== input.groupId ||
      !Number.isSafeInteger(group.version) || group.version < 0) {
    throw new Error('Invalid media group metadata')
  }
  if (group.version !== input.expectedVersion) return fail('VERSION_CONFLICT')

  const rows = db.prepare(
    `SELECT id, resourceType, resourceId, role, sortOrder
     FROM media_group_members
     WHERE groupId = ?
     ORDER BY sortOrder ASC, id ASC
     LIMIT ?`,
  ).all(input.groupId, GROUP_MEMBER_PROBE_LIMIT)

  if (rows.length > MAX_GROUP_MEMBERS) return fail('GROUP_MEMBER_LIMIT_EXCEEDED')

  return {
    ok: true,
    data: {
      groupId: group.id,
      version: group.version,
      members: rows.map(row => hydrateMemberTx(db, row)),
    },
  }
}

/**
 * Read a bounded group snapshot using the caller-owned synchronous SQLite connection.
 * The reader never acquires, closes, or retains a database connection.
 */
function readGroupMembersTx(db, input) {
  const normalizedInput = validateInput(input)
  if (!normalizedInput) return fail('INVALID_INPUT')

  try {
    const readTransaction = db.transaction(() => readSnapshotTx(db, normalizedInput))
    return readTransaction()
  } catch (error) {
    return fail(error && error.code === 'SQLITE_BUSY' ? 'DATABASE_BUSY' : 'DATABASE_ERROR')
  }
}

module.exports = { readGroupMembersTx }
