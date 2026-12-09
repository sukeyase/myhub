'use strict'

const {
  LEAF_IDENTITIES,
  canonicalResourceIdentity,
  identityToTableName,
} = require('./resource-identity')
const { RESOURCE_TABLES } = require('./resource-table-map')

const MAX_GROUP_ID_LENGTH = 256
const MAX_GROUP_MEMBERS = 200
const MAX_GALLERY_PAGE_MEMBERS = 1000
const MAX_LAN_GROUP_MEMBERS = 5000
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

function readSnapshotTx(db, input, maxMembers = MAX_GROUP_MEMBERS) {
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
  ).all(input.groupId, maxMembers + 1)

  if (rows.length > maxMembers) return fail('GROUP_MEMBER_LIMIT_EXCEEDED')

  return {
    ok: true,
    data: {
      groupId: group.id,
      version: group.version,
      members: rows.map(row => hydrateMemberTx(db, row)),
    },
  }
}

const GALLERY_PAGE_BY_IDENTITY = Object.freeze({
  games: 'games', software: 'software', manga: 'images', singleImage: 'single-image',
  video: 'videos', novel: 'novels', website: 'websites', audio: 'audio', other: 'other',
})
const GALLERY_STORAGE_BINDING_KEYS = new Set([
  'version', 'stableId', 'identitySource', 'identityReliable', 'relativePath',
  'entryKind', 'originalDriveLetter', 'volumeLabelHint', 'createdAt', 'updatedAt',
])

function galleryPrimitive(value) {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  if (value && typeof value === 'object' && !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, 'value')) return galleryPrimitive(value.value)
  return undefined
}

function galleryString(value, maxLength = 32768) {
  const primitive = galleryPrimitive(value)
  if (typeof primitive !== 'string') return ''
  return primitive.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, maxLength)
}

function galleryStorageBinding(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const wrapped = Object.getOwnPropertyDescriptor(value, 'value')
    if (wrapped && Object.prototype.hasOwnProperty.call(wrapped, 'value') && wrapped.enumerable === true) {
      value = wrapped.value
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return undefined
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== 'string' || !GALLERY_STORAGE_BINDING_KEYS.has(key))) return undefined
  const binding = {}
  for (const key of GALLERY_STORAGE_BINDING_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) binding[key] = descriptor.value
  }
  if (binding.version !== 1 || typeof binding.stableId !== 'string' || !binding.stableId || binding.stableId.length > 128 ||
      !['volume-guid', 'volume-serial'].includes(binding.identitySource) || typeof binding.identityReliable !== 'boolean' ||
      typeof binding.relativePath !== 'string' || binding.relativePath.length > 4096 ||
      /[\u0000-\u001f\u007f-\u009f]/.test(binding.relativePath) ||
      !['file', 'directory'].includes(binding.entryKind) ||
      (binding.originalDriveLetter !== null && typeof binding.originalDriveLetter !== 'string') ||
      (binding.volumeLabelHint !== null && typeof binding.volumeLabelHint !== 'string') ||
      typeof binding.createdAt !== 'string' || typeof binding.updatedAt !== 'string' ||
      binding.relativePath.split(/[\\/]+/).includes('..')) return undefined
  return binding
}

function galleryAvailability(resource) {
  const fileExists = galleryPrimitive(resource?.fileExists)
  if (fileExists === true) return 'available'
  if (fileExists === false) return 'missing'
  return 'unknown'
}

function galleryFormat(resourcePath) {
  const filename = resourcePath.slice(Math.max(resourcePath.lastIndexOf('/'), resourcePath.lastIndexOf('\\')) + 1)
  const dot = filename.lastIndexOf('.')
  if (dot <= 0 || dot === filename.length - 1) return ''
  const extension = filename.slice(dot + 1)
  return /^[A-Za-z0-9]{1,16}$/.test(extension) ? extension.toUpperCase() : ''
}

function galleryKind(identity, resourcePath) {
  if (identity === 'video') return 'video'
  if (identity === 'manga') return 'album'
  if (identity === 'singleImage') return galleryFormat(resourcePath) === 'GIF' ? 'gif' : 'still'
  return 'other'
}

function invalidGalleryMember(row) {
  return {
    memberId: row.id,
    role: row.role,
    sortOrder: row.sortOrder,
    kind: 'unknown',
    format: '',
    availability: 'unknown',
    resource: null,
  }
}

function hydrateGalleryMembersTx(db, rows) {
  const statements = new Map()
  const prepared = []
  for (const row of rows) {
    if (typeof row.id !== 'string' || !row.id || typeof row.role !== 'string' || !row.role ||
        !Number.isSafeInteger(row.sortOrder) || typeof row.resourceId !== 'string' || !row.resourceId) {
      throw new Error('Invalid media group member metadata')
    }
    const identity = canonicalResourceIdentity(row.resourceType)
    if (!identity || !LEAF_IDENTITIES.has(identity)) {
      prepared.push({ row, identity: null, resourceRow: null })
      continue
    }
    const tableName = identityToTableName(identity)
    if (!tableName || !RESOURCE_TABLES.has(tableName)) {
      prepared.push({ row, identity: null, resourceRow: null })
      continue
    }
    let statement = statements.get(tableName)
    if (!statement) {
      statement = db.prepare(`SELECT id, jsonData FROM "${tableName}" WHERE id = ?`)
      statements.set(tableName, statement)
    }
    prepared.push({ row, identity, resourceRow: statement.get(row.resourceId) || null })
  }

  return prepared.map(({ row, identity, resourceRow }) => {
    if (!identity || !resourceRow || resourceRow.id !== row.resourceId || typeof resourceRow.jsonData !== 'string') {
      return invalidGalleryMember(row)
    }
    let rawResource
    try { rawResource = JSON.parse(resourceRow.jsonData) } catch (_) { return invalidGalleryMember(row) }
    if (!rawResource || typeof rawResource !== 'object' || Array.isArray(rawResource) ||
        !Object.prototype.hasOwnProperty.call(rawResource, 'id') || rawResource.id !== row.resourceId ||
        canonicalResourceIdentity(rawResource.resourceType) !== identity) return invalidGalleryMember(row)

    const resourcePath = galleryString(rawResource.resourcePath ?? rawResource.filePath)
    const resource = {
      id: row.resourceId,
      resourceType: identity,
      pageId: GALLERY_PAGE_BY_IDENTITY[identity] || '',
      name: galleryString(rawResource.name, 240),
      resourcePath,
    }
    const storageBinding = galleryStorageBinding(rawResource.storageBinding)
    if (storageBinding) resource.storageBinding = storageBinding
    if (identity === 'manga') {
      const pagesCount = galleryPrimitive(rawResource.pagesCount)
      if (Number.isSafeInteger(pagesCount) && pagesCount >= 0) resource.pagesCount = pagesCount
      const coverPath = galleryString(rawResource.coverPath)
      if (coverPath) resource.coverPath = coverPath
    }
    const format = galleryFormat(resourcePath)
    return {
      memberId: row.id,
      role: row.role,
      sortOrder: row.sortOrder,
      kind: galleryKind(identity, resourcePath),
      format,
      availability: galleryAvailability(rawResource),
      resource,
    }
  })
}

function validateGalleryOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return null
  const prototype = Object.getPrototypeOf(options)
  if (prototype !== Object.prototype && prototype !== null) return null
  const keys = Reflect.ownKeys(options)
  if (keys.length !== 3 || !keys.every(key => key === 'gallery' || key === 'offset' || key === 'limit') || options.gallery !== true ||
      !Number.isSafeInteger(options.offset) || options.offset < 0 ||
      !Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > MAX_GALLERY_PAGE_MEMBERS) return null
  return { offset: options.offset, limit: options.limit }
}

function readGallerySnapshotTx(db, input, pagination) {
  const group = db.prepare('SELECT id, pageId, version FROM media_groups WHERE id = ?').get(input.groupId)
  if (!group) return fail('GROUP_NOT_FOUND')
  if (typeof group.id !== 'string' || group.id !== input.groupId || typeof group.pageId !== 'string' ||
      !Number.isSafeInteger(group.version) || group.version < 0) throw new Error('Invalid media group metadata')
  if (group.version !== input.expectedVersion) return fail('VERSION_CONFLICT')
  const total = db.prepare('SELECT COUNT(*) AS total FROM media_group_members WHERE groupId = ?').get(input.groupId).total
  const rows = db.prepare(
    'SELECT id, resourceType, resourceId, role, sortOrder FROM media_group_members ' +
    'WHERE groupId = ? ORDER BY sortOrder ASC, id ASC LIMIT ? OFFSET ?'
  ).all(input.groupId, pagination.limit, pagination.offset)
  return {
    ok: true,
    data: {
      groupId: group.id,
      version: group.version,
      pageId: group.pageId,
      total,
      offset: pagination.offset,
      limit: pagination.limit,
      members: hydrateGalleryMembersTx(db, rows),
    },
  }
}

/**
 * Read a bounded group snapshot using the caller-owned synchronous SQLite connection.
 * The reader never acquires, closes, or retains a database connection.
 */
function readGroupMembersTx(db, input, options) {
  const normalizedInput = validateInput(input)
  if (!normalizedInput) return fail('INVALID_INPUT')

  if (options !== undefined) {
    const pagination = validateGalleryOptions(options)
    if (!pagination) return fail('INVALID_INPUT')
    try {
      const readTransaction = db.transaction(() => readGallerySnapshotTx(db, normalizedInput, pagination))
      return readTransaction()
    } catch (error) {
      return fail(error && error.code === 'SQLITE_BUSY' ? 'DATABASE_BUSY' : 'DATABASE_ERROR')
    }
  }

  try {
    const readTransaction = db.transaction(() => readSnapshotTx(db, normalizedInput))
    return readTransaction()
  } catch (error) {
    return fail(error && error.code === 'SQLITE_BUSY' ? 'DATABASE_BUSY' : 'DATABASE_ERROR')
  }
}

function readGroupGalleryMembersTx(db, input, { offset, limit } = {}) {
  return readGroupMembersTx(db, input, { gallery: true, offset, limit })
}

// The LAN provider already owns a read-only snapshot spanning listing and projection.
function readLanGroupMembersTx(db, input) {
  const identity = validateInput(input)
  if (!identity) return fail('INVALID_INPUT')
  try {
    return readSnapshotTx(db, identity, MAX_LAN_GROUP_MEMBERS)
  } catch (error) {
    return fail(error?.code === 'SQLITE_BUSY' ? 'DATABASE_BUSY' : 'DATABASE_ERROR')
  }
}

module.exports = { readGroupMembersTx, readGroupGalleryMembersTx, readLanGroupMembersTx, MAX_LAN_GROUP_MEMBERS }
