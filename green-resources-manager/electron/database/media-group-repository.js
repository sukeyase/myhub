/**
 * MediaGroup Repository — Phase 16 Round A (fixes)
 *
 * Transaction layer for media_groups + media_group_members tables.
 *
 * Connection ownership:
 *  - Public wrapper methods acquire a connection, execute, and close in finally.
 *  - Transaction helpers (suffixed *Tx) receive db from the caller.
 *  - Tests inject a factory via __setDbFactory.
 */

const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const { assertOrdinaryLibraryWrite } = require('./library-policy-repository')
const { createLibraryWritePolicy } = require('../services/library-write-policy')

const { readCoverOverride } = require('./cover-override-repository')
const { RESOURCE_TABLES } = require('./resource-table-map')
const { resolveTableName } = require('./resource-table-map')
const {
  canonicalResourceIdentity,
  identityToTableName,
  LEAF_IDENTITIES,
  CONTAINER_IDENTITIES,
} = require('./resource-identity')
const { normalizePathForComparison } = require('../services/group-candidate-scanner')
const { SYSTEM_CATEGORY_IDS, SYSTEM_CATEGORY_SEED, validateCategoryId, legacyPageIdToPageTableName } = require('./category-ids')

// ============================================================================
// Constants
// ============================================================================

const PERSISTED_ROLES = ['main', 'cover', 'alternateVideo', 'gallery', 'subtitle', 'audioTrack', 'attachment']
const VALID_ROLES = new Set(PERSISTED_ROLES)
const MANUAL_MAIN_IDENTITIES = Object.freeze(['video', 'games', 'novel', 'manga', 'singleImage'])
const PREPARED_IMPORT_MAIN_IDENTITIES = Object.freeze(['video'])
const GROUP_MEMBER_IDENTITIES = Object.freeze(['video', 'games', 'novel', 'singleImage', 'manga', 'audio', 'other'])
const MANUAL_MAIN_TYPE_ALIASES = Object.freeze({
  video: Object.freeze(['video', 'videos', 'movie']),
  games: Object.freeze(['games', 'game']),
  novel: Object.freeze(['novel', 'novels']),
  manga: Object.freeze(['manga', 'image', 'images']),
  singleImage: Object.freeze(['singleImage', 'single-image']),
})

// Scanner and prepared-import contract; IPC draft preparation consumes this export.
const ROLE_IDENTITY_COMPAT = Object.freeze({
  main:            new Set(['video']),
  alternateVideo:  new Set(['video']),
  cover:           new Set(['singleImage', 'manga']),
  gallery:         new Set(['singleImage', 'manga']),
  subtitle:        new Set(['other']),
  audioTrack:      new Set(['audio']),
  attachment:      new Set(['other']),
})

// Manual CRUD contract. Keep separate from the scanner/prepared-import roles above.
const MANUAL_ROLE_IDENTITY_COMPAT = Object.freeze({
  main:            new Set(['video', 'games', 'novel', 'manga', 'singleImage']),
  alternateVideo:  new Set(['video']),
  cover:           new Set(['singleImage', 'manga']),
  gallery:         new Set(['singleImage', 'manga']),
  subtitle:        new Set(['other']),
  audioTrack:      new Set(['audio']),
  attachment:      new Set(['other', 'games', 'novel']),
})

const PUBLIC_ERROR_CODES = new Set([
  'INVALID_INPUT',           'INVALID_RESOURCE_TYPE',
  'INVALID_ROLE',            'GROUP_NOT_FOUND',
  'MEMBER_NOT_FOUND',        'MAIN_ALREADY_EXISTS',
  'MAIN_REQUIRED',           'MAIN_CANNOT_BE_REMOVED',
  'ROLE_TYPE_INCOMPATIBLE',  'RESOURCE_ALREADY_GROUPED',
  'RESOURCE_NOT_FOUND',      'RESOURCE_TYPE_MISMATCH',
  'RESOURCE_ID_CONFLICT',    'AMBIGUOUS_RESOURCE_PATH',
  'CATEGORY_NOT_FOUND',      'CATEGORY_NAME_TAKEN',
  'CUSTOM_ONLY_OPERATION',   'RESOURCE_TYPE_NOT_ALLOWED',
  'VERSION_CONFLICT',        'CANNOT_SPLIT_SINGLE_MEMBER',
  'DATABASE_BUSY',           'DATABASE_ERROR',
  'LIBRARY_POLICY_DENIED', 'SOURCE_PROTECTED', 'SOURCE_REVIEW_REQUIRED', 'FILE_CHANGED',
])

const PUBLIC_MESSAGES = {
  SOURCE_PROTECTED: '来源受保护，不能写入普通库。',
  SOURCE_REVIEW_REQUIRED: '来源需要审核，不能写入普通库。',
  FILE_CHANGED: '来源已变化，请重新扫描。',
  LIBRARY_POLICY_DENIED: '资源不符合普通库写入规则。',
  INVALID_INPUT: '缺少必填参数或参数不合法',
  INVALID_RESOURCE_TYPE: '不支持的资源类型',
  INVALID_ROLE: '无效的成员角色',
  GROUP_NOT_FOUND: '媒体组不存在',
  MEMBER_NOT_FOUND: '组成员不存在',
  MAIN_ALREADY_EXISTS: '该组已有主资源',
  MAIN_REQUIRED: '该组缺少主资源，请指定主资源后再打开',
  MAIN_CANNOT_BE_REMOVED: '不能直接移除主资源，请先指定新的主资源',
  ROLE_TYPE_INCOMPATIBLE: '该角色不适用于此资源类型',
  RESOURCE_ALREADY_GROUPED: '该资源已属于其他媒体组',
  RESOURCE_NOT_FOUND: '资源不存在',
  RESOURCE_TYPE_MISMATCH: '资源类型与目标数据不一致',
  RESOURCE_ID_CONFLICT: '导入资源已存在，请刷新后重试',
  AMBIGUOUS_RESOURCE_PATH: '来源路径对应多个资源，无法安全导入',
  CATEGORY_NOT_FOUND: '分类不存在',
  CATEGORY_NAME_TAKEN: '分类名称已被占用，请刷新后重试',
  CUSTOM_ONLY_OPERATION: '此操作仅适用于自定义分类',
  RESOURCE_TYPE_NOT_ALLOWED: '分类不允许此资源类型',
  VERSION_CONFLICT: '媒体组已被其他窗口修改，请刷新后重试',
  CANNOT_SPLIT_SINGLE_MEMBER: '只有1个成员的组无法拆分',
  DATABASE_BUSY: '数据库忙，请稍后重试',
  DATABASE_ERROR: '操作失败，请稍后重试',
}

// ============================================================================
// ID generation
// ============================================================================

function generateGroupId()  { return `mg_${crypto.randomUUID()}` }
function generateMemberId() { return `mgm_${crypto.randomUUID()}` }

// ============================================================================
// Helpers
// ============================================================================

function normalizeRole(raw) {
  if (typeof raw !== 'string') return null
  if (raw === 'poster') return 'cover'
  return VALID_ROLES.has(raw) ? raw : null
}

function nowISO() { return new Date().toISOString() }

function fail(code) {
  const c = PUBLIC_ERROR_CODES.has(code) ? code : 'DATABASE_ERROR'
  return { ok: false, code: c, message: PUBLIC_MESSAGES[c] }
}

function bizError(code) {
  const e = new Error(code)
  e.bizCode = code
  return e
}

function mediaGroupHasCreatorColumnTx(db) {
  return db.prepare("PRAGMA table_info('media_groups')").all().some(column => column.name === 'creatorName')
}

function mediaGroupSelectColumnsTx(db) {
  const creatorProjection = mediaGroupHasCreatorColumnTx(db) ? 'creatorName' : "'' AS creatorName"
  return 'id, pageId, canonicalGroupKey, displayName, ' + creatorProjection +
    ', version, createdAt, updatedAt'
}

function ensureMediaGroupCreatorColumnTx(db) {
  if (!mediaGroupHasCreatorColumnTx(db)) {
    db.exec("ALTER TABLE media_groups ADD COLUMN creatorName TEXT NOT NULL DEFAULT ''")
  }
}

// ============================================================================
// Test injection
// ============================================================================

let __testDbFactory = null

function __setDbFactory(factory) { __testDbFactory = factory }
function __resetDbFactory() { __testDbFactory = null }

// ============================================================================
// Connection management (fail-closed in test)
// ============================================================================

function getDatabasePath() {
  const sqlite = require('./sqlite')
  return sqlite.getDatabasePath()
}

function acquireDb() {
  if (__testDbFactory) return __testDbFactory()
  if ((typeof process !== 'undefined' && (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test'))) {
    throw new Error('TEST_DB_NOT_CONFIGURED: Public Repository method requires __setDbFactory injection. Do not open default SaveData in tests.')
  }
  const Database = require('better-sqlite3')
  return new Database(getDatabasePath())
}

// ============================================================================
// Optimistic guard
// ============================================================================

function optimisticGuardTx(db, groupId, expectedVersion) {
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 0) {
    throw bizError('INVALID_INPUT')
  }
  const row = db.prepare('SELECT version FROM media_groups WHERE id = ?').get(groupId)
  if (!row) throw bizError('GROUP_NOT_FOUND')
  if (row.version !== expectedVersion) throw bizError('VERSION_CONFLICT')
}

// ============================================================================
// Category policy — unified entry for pageId validation
// ============================================================================

function resolveGroupPagePolicyTx(db, pageId, mainIdentities = MANUAL_MAIN_IDENTITIES) {
  if (!validateCategoryId(pageId)) throw bizError('INVALID_INPUT')

  let allowedResourceTypes = null

  // System categories
  for (const seed of SYSTEM_CATEGORY_SEED) {
    if (seed.id === pageId) {
      allowedResourceTypes = seed.allowedResourceTypes
      break
    }
  }

  // Custom categories
  if (!allowedResourceTypes) {
    const catRow = db.prepare(
      "SELECT allowedResourceTypes FROM categories WHERE id = ?"
    ).get(pageId)
    if (!catRow) throw bizError('INVALID_INPUT')

    let parsed
    try { parsed = JSON.parse(catRow.allowedResourceTypes) }
    catch (_) { throw bizError('DATABASE_ERROR') }

    if (!Array.isArray(parsed)) {
      throw bizError('DATABASE_ERROR')
    }
    // Empty array [] means unlimited — allow each main identity supported by this policy.
    if (parsed.length > 0) {
      // Normalize all types through canonicalResourceIdentity
      const normalized = []
      for (const t of parsed) {
        if (typeof t !== 'string') throw bizError('DATABASE_ERROR')
        const c = canonicalResourceIdentity(t)
        if (!c) throw bizError('DATABASE_ERROR')
        normalized.push(c)
      }
      allowedResourceTypes = normalized
    } else {
      // [] = unlimited, bounded by the operation's main-identity policy.
      allowedResourceTypes = [...mainIdentities]
    }
  }

  if (!allowedResourceTypes.some(type => mainIdentities.includes(type))) {
    throw bizError('RESOURCE_TYPE_MISMATCH')
  }

  return { pageId, allowedResourceTypes }
}

function resolvePreparedImportPagePolicyTx(db, pageId) {
  // Prepared imports retain their existing video-only page admission.
  return resolveGroupPagePolicyTx(db, pageId, PREPARED_IMPORT_MAIN_IDENTITIES)
}

// ============================================================================
// Authoritative member identity resolution (all manual operations)
// ============================================================================

function resolveAuthoritativeMemberTx(db, requestedResourceType, resourceId) {
  if (typeof requestedResourceType !== 'string' || typeof resourceId !== 'string' || !resourceId) {
    throw bizError('INVALID_INPUT')
  }

  const requestedIdentity = canonicalResourceIdentity(requestedResourceType)
  if (!requestedIdentity) throw bizError('INVALID_RESOURCE_TYPE')

  const tableName = identityToTableName(requestedIdentity)
  if (!tableName || !RESOURCE_TABLES.has(tableName)) throw bizError('INVALID_RESOURCE_TYPE')

  const row = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(resourceId)
  if (!row) throw bizError('RESOURCE_NOT_FOUND')

  let jsonData
  try { jsonData = JSON.parse(row.jsonData) }
  catch (_) { throw bizError('DATABASE_ERROR') }

  const actualIdentity = canonicalResourceIdentity(jsonData.resourceType)
  if (!actualIdentity) throw bizError('RESOURCE_TYPE_MISMATCH')

  if (identityToTableName(actualIdentity) !== tableName) throw bizError('RESOURCE_TYPE_MISMATCH')

  if (actualIdentity !== requestedIdentity) throw bizError('RESOURCE_TYPE_MISMATCH')

  assertOrdinaryLibraryWrite(db, jsonData)
  return { resourceType: actualIdentity, resourceId, tableName, jsonData }
}

// ============================================================================
// Role compatibility check
// ============================================================================

function checkRoleCompatibility(role, actualIdentity, roleIdentityCompat = ROLE_IDENTITY_COMPAT) {
  const allowed = roleIdentityCompat[role]
  if (!allowed) throw bizError('INVALID_ROLE')
  if (!allowed.has(actualIdentity)) throw bizError('ROLE_TYPE_INCOMPATIBLE')
}

function assertManualMainFitsPageTx(pagePolicy, actualIdentity) {
  checkRoleCompatibility('main', actualIdentity, MANUAL_ROLE_IDENTITY_COMPAT)
  if (!pagePolicy.allowedResourceTypes.includes(actualIdentity)) {
    throw bizError('RESOURCE_TYPE_MISMATCH')
  }
}

function demotedMainRoleForIdentity(actualIdentity) {
  if (actualIdentity === 'video') return 'alternateVideo'
  if (actualIdentity === 'games' || actualIdentity === 'novel') return 'attachment'
  if (actualIdentity === 'manga' || actualIdentity === 'singleImage') return 'gallery'
  throw bizError('ROLE_TYPE_INCOMPATIBLE')
}

const CANONICAL_MEMBER_TYPE_ALIASES = Object.freeze({
  games: ['games', 'game'],
  software: ['software', 'soft'],
  manga: ['manga', 'image', 'images'],
  singleImage: ['singleImage', 'single-image'],
  video: ['video', 'videos', 'movie'],
  novel: ['novel', 'novels'],
  website: ['website', 'websites'],
  audio: ['audio'],
  other: ['other'],
})

function appendCanonicalMemberExistsClause(identities, groupAlias = 'media_groups') {
  const clauses = []
  const params = []
  for (const identity of [...new Set(identities)]) {
    const aliases = CANONICAL_MEMBER_TYPE_ALIASES[identity]
    const table = identityToTableName(identity)
    if (!aliases || !table || !RESOURCE_TABLES.has(table)) continue
    const memberTypes = aliases.map(() => '?').join(',')
    clauses.push(
      'EXISTS (SELECT 1 FROM media_group_members canonicalMember ' +
      'JOIN "' + table + '" canonicalResource ON canonicalResource.id = canonicalMember.resourceId ' +
      'WHERE canonicalMember.groupId = ' + groupAlias + '.id ' +
      'AND canonicalMember.resourceType IN (' + memberTypes + ') ' +
      'AND json_valid(canonicalResource.jsonData) = 1 ' +
      'AND json_extract(canonicalResource.jsonData, \'$.resourceType\') IN (' + memberTypes + '))',
    )
    params.push(...aliases, ...aliases)
  }
  return { sql: clauses.length ? ' OR (' + clauses.join(' OR ') + ')' : '', params }
}

// ============================================================================
// createGroupTx
// ============================================================================

function createGroupTx(db, input) {
  const { pageId, members, displayName } = input
  assertOrdinaryLibraryWrite(db, input)
  const pagePolicy = resolveGroupPagePolicyTx(db, pageId)
  if (!Array.isArray(members) || members.length < 2 || members.length > 200) throw bizError('INVALID_INPUT')

  const mainMembers = members.filter(m => normalizeRole(m.role) === 'main')
  if (mainMembers.length !== 1) throw bizError('INVALID_INPUT')

  const resolved = []
  const seen = new Set()
  for (const m of members) {
    const role = normalizeRole(m.role)
    if (!role) throw bizError('INVALID_ROLE')

    assertOrdinaryLibraryWrite(db, m)
    const auth = resolveAuthoritativeMemberTx(db, m.resourceType, m.resourceId)
    if (role === 'main') {
      assertManualMainFitsPageTx(pagePolicy, auth.resourceType)
    } else {
      checkRoleCompatibility(role, auth.resourceType, MANUAL_ROLE_IDENTITY_COMPAT)
    }

    const key = `${auth.resourceType}::${auth.resourceId}`
    if (seen.has(key)) throw bizError('INVALID_INPUT')
    seen.add(key)

    resolved.push({ role, resourceType: auth.resourceType, resourceId: auth.resourceId })
  }

  for (const r of resolved) {
    const existing = db.prepare(
      'SELECT id FROM media_group_members WHERE resourceType = ? AND resourceId = ?'
    ).get(r.resourceType, r.resourceId)
    if (existing) throw bizError('RESOURCE_ALREADY_GROUPED')
  }

  const groupId = generateGroupId()
  const now = nowISO()
  const cgk = `${pageId}::manual::${groupId}`

  db.prepare(`INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt)
    VALUES (?,?,?,?,0,?,?)`).run(groupId, pageId, cgk, displayName || '', now, now)

  for (let i = 0; i < resolved.length; i++) {
    const r = resolved[i]
    const memberId = generateMemberId()
    db.prepare(`INSERT INTO media_group_members (id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt)
      VALUES (?,?,?,?,?,?,?,?)`)
      .run(memberId, groupId, r.resourceType, r.resourceId, r.role, i, now, now)
  }

  return groupId
}

// ============================================================================
// getGroupByIdTx
// ============================================================================

function getGroupByIdTx(db, groupId) {
  const group = db.prepare(
    'SELECT ' + mediaGroupSelectColumnsTx(db) + ' FROM media_groups WHERE id = ?'
  ).get(groupId)
  if (!group) return null

  const members = db.prepare(
    'SELECT id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt FROM media_group_members WHERE groupId = ? ORDER BY sortOrder'
  ).all(groupId)

  const hasMain = members.some(m => m.role === 'main')

  return { ...group, members, hasMain }
}

// ============================================================================
// listGroupsTx / listUngroupedResourcesTx
// ============================================================================

function listGroupsTx(db, pageId, { limit = 24, offset = 0 } = {}) {
  const policy = resolveGroupPagePolicyTx(db, pageId)
  const compatibleTypes = [...new Set(policy.allowedResourceTypes)]
  // Manga albums and single images retain actual page indexes while groups
  // remain discoverable from each compatible resource page.
  if (pageId === 'images' || pageId === 'single-image') {
    if (!compatibleTypes.includes('manga')) compatibleTypes.push('manga')
    if (!compatibleTypes.includes('singleImage')) compatibleTypes.push('singleImage')
  }
  const isSystemPage = SYSTEM_CATEGORY_IDS.includes(pageId)
  const customCategoryExists = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='category_members'"
  ).get()
  const customMembership = customCategoryExists && !SYSTEM_CATEGORY_IDS.includes(pageId)
    ? ' OR EXISTS (SELECT 1 FROM media_group_members member JOIN category_members categoryMember ' +
      'ON categoryMember.resourceType = member.resourceType AND categoryMember.resourceId = member.resourceId ' +
      'WHERE member.groupId = media_groups.id AND categoryMember.categoryId = ?)'
    : ''
  const compatibleMembers = isSystemPage
    ? appendCanonicalMemberExistsClause(compatibleTypes)
    : { sql: '', params: [] }

  const groups = db.prepare(
    'SELECT ' + mediaGroupSelectColumnsTx(db) +
    ' FROM media_groups WHERE pageId = ?' + compatibleMembers.sql + customMembership +
    ' ORDER BY updatedAt DESC, id ASC LIMIT ? OFFSET ?'
  ).all(pageId, ...compatibleMembers.params, ...(customMembership ? [pageId] : []), limit, offset)

  if (groups.length === 0) return []

  // Batch-load members for all returned groups (single query, no N+1)
  const groupIds = groups.map(g => g.id)
  const placeholders = groupIds.map(() => '?').join(',')
  const allMembers = db.prepare(
    `SELECT id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt
     FROM media_group_members WHERE groupId IN (${placeholders})
     ORDER BY groupId, sortOrder, id ASC`
  ).all(...groupIds)

  // Index members by groupId
  const memberMap = new Map()
  for (const m of allMembers) {
    if (!memberMap.has(m.groupId)) memberMap.set(m.groupId, [])
    memberMap.get(m.groupId).push(m)
  }

  return groups.map(g => {
    const members = memberMap.get(g.id) || []
    const hasMain = members.some(m => m.role === 'main')
    return { ...g, members, hasMain }
  })
}

const MEDIA_GROUP_GALLERY_MAX_LIMIT = 200
const MEDIA_GROUP_GALLERY_PAGE_IDENTITIES = Object.freeze({
  images: ['manga', 'singleImage'],
  'single-image': ['manga', 'singleImage'],
  videos: ['video'],
})
const MEDIA_GROUP_GALLERY_IDENTITIES = Object.freeze([
  'video', 'manga', 'singleImage', 'games', 'novel', 'software', 'website', 'audio', 'other',
])

function unwrapResourceValue(value) {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  if (value && typeof value === 'object' && !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, 'value')) return unwrapResourceValue(value.value)
  return undefined
}

function galleryResourceText(value, maxLength = 300) {
  const unwrapped = unwrapResourceValue(value)
  if (typeof unwrapped !== 'string') return ''
  return unwrapped.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, maxLength)
}

function galleryMediaKind(identity, resource) {
  if (identity === 'video') return 'video'
  if (identity === 'manga') return 'album'
  if (identity === 'singleImage') {
    const source = galleryResourceText(resource.resourcePath || resource.filePath, 32768)
    return path.win32.extname(source).toLowerCase() === '.gif' ? 'gif' : 'image'
  }
  return null
}

function galleryMediaCount(kind, resource) {
  if (kind !== 'album') return kind ? 1 : 0
  const pages = unwrapResourceValue(resource.pagesCount)
  return Number.isSafeInteger(pages) && pages > 0 ? pages : 0
}

function collectGalleryCreatorNames(resource, groupCreatorName = '') {
  const values = [groupCreatorName]
  for (const key of ['author', 'artist', 'developer', 'developers', 'creator']) {
    const value = unwrapResourceValue(resource?.[key])
    if (typeof value === 'string') values.push(value)
    else if (Array.isArray(value)) values.push(...value)
  }
  const names = []
  const seen = new Set()
  for (const value of values) {
    if (typeof value !== 'string') continue
      const name = Array.from(value.normalize('NFC').trim().replace(/[\u0000-\u001f\u007f-\u009f]/g, '')).slice(0, 120).join('')
    const key = name.toLocaleLowerCase()
    if (!name || seen.has(key)) continue
    seen.add(key)
    names.push(name)
    if (names.length >= 30) break
  }
  return names
}

function readGalleryStorageBinding(value, identity) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const wrapped = Object.getOwnPropertyDescriptor(value, 'value')
    if (wrapped && Object.prototype.hasOwnProperty.call(wrapped, 'value') && wrapped.enumerable === true) {
      value = wrapped.value
    }
  }
  try { return validateSmartStorageBinding(value, identity) } catch (_) { return null }
}

function galleryCanonicalMemberQuery(groupIds) {
  if (!groupIds.length) return { sql: '', params: [] }
  const selectedGroupValues = groupIds.map(() => '(?)').join(',')
  const branches = []
  const params = [...groupIds]
  for (const identity of MEDIA_GROUP_GALLERY_IDENTITIES) {
    const table = identityToTableName(identity)
    const aliases = CANONICAL_MEMBER_TYPE_ALIASES[identity]
    if (!table || !RESOURCE_TABLES.has(table) || !aliases) continue
    const aliasMarks = aliases.map(() => '?').join(',')
    branches.push(
      'SELECT member.groupId, member.id AS memberId, member.resourceType, member.resourceId, ' +
      'member.role, member.sortOrder, ? AS identity, resource.jsonData ' +
      'FROM selectedGroups selected JOIN media_group_members member ON member.groupId = selected.id ' +
      'JOIN "' + table + '" resource ON resource.id = member.resourceId ' +
      'WHERE member.resourceType IN (' + aliasMarks + ') AND json_valid(resource.jsonData) = 1 ' +
      'AND json_extract(resource.jsonData, \'$.resourceType\') IN (' + aliasMarks + ') ' +
      'AND json_extract(resource.jsonData, \'$.id\') = resource.id',
    )
    params.push(identity, ...aliases, ...aliases)
  }
  return {
    sql: 'WITH selectedGroups(id) AS (VALUES ' + selectedGroupValues + ') ' + branches.join(' UNION ALL '),
    params,
  }
}

function listGroupsGalleryTx(db, { limit = 24, offset = 0, memberPageId } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MEDIA_GROUP_GALLERY_MAX_LIMIT ||
      !Number.isSafeInteger(offset) || offset < 0 ||
      (memberPageId !== undefined && !Object.prototype.hasOwnProperty.call(MEDIA_GROUP_GALLERY_PAGE_IDENTITIES, memberPageId))) {
    throw bizError('INVALID_INPUT')
  }

  let where = ''
  let whereParams = []
  if (memberPageId !== undefined) {
    const memberMatch = appendCanonicalMemberExistsClause(MEDIA_GROUP_GALLERY_PAGE_IDENTITIES[memberPageId])
    where = ' WHERE pageId = ?' + memberMatch.sql
    whereParams = [memberPageId, ...memberMatch.params]
  }
  const total = db.prepare('SELECT COUNT(*) AS total FROM media_groups' + where).get(...whereParams).total
  const groups = db.prepare(
    'SELECT ' + mediaGroupSelectColumnsTx(db) + ' FROM media_groups' + where +
    ' ORDER BY updatedAt DESC, id ASC LIMIT ? OFFSET ?'
  ).all(...whereParams, limit, offset)
  if (groups.length === 0) return { groups: [], total, offset, limit }

  const groupIds = groups.map(group => group.id)
  const groupMarks = groupIds.map(() => '?').join(',')
  const memberCounts = new Map(db.prepare(
    'SELECT groupId, COUNT(*) AS memberCount FROM media_group_members ' +
    'WHERE groupId IN (' + groupMarks + ') GROUP BY groupId'
  ).all(...groupIds).map(row => [row.groupId, row.memberCount]))
  const canonicalQuery = galleryCanonicalMemberQuery(groupIds)
  const canonicalMembers = db.prepare(canonicalQuery.sql + ' ORDER BY groupId, sortOrder, memberId')
    .all(...canonicalQuery.params)
  const membersByGroup = new Map()
  for (const row of canonicalMembers) {
    let resource
    try { resource = JSON.parse(row.jsonData) } catch (_) { continue }
    if (!resource || typeof resource !== 'object' || Array.isArray(resource) ||
        canonicalResourceIdentity(resource.resourceType) !== row.identity || resource.id !== row.resourceId) continue
    const member = { ...row, resource }
    if (!membersByGroup.has(row.groupId)) membersByGroup.set(row.groupId, [])
    membersByGroup.get(row.groupId).push(member)
  }

  const projectMemberRef = member => ({
    resourceType: member.identity,
    resourceId: member.resourceId,
    role: member.role,
    sortOrder: member.sortOrder,
    pageId: SMART_PACKAGE_PAGE_BY_IDENTITY[member.identity] ||
      ({ games: 'games', novel: 'novels', software: 'software', website: 'websites', audio: 'audio', other: 'other' })[member.identity] || '',
  })

  const projectCover = (group, members) => {
    const imageMembers = members.filter(member => ['manga', 'singleImage'].includes(member.identity))
    const override = readCoverOverride(db, { targetKind: 'media_group', targetType: '', targetId: group.id })
    const preferred = override?.coverFileName && imageMembers.find(member =>
      member.identity === override.sourceResourceType && member.resourceId === override.sourceResourceId)
    const selected = preferred || imageMembers.find(member => member.role === 'cover') ||
      imageMembers.find(member => member.role === 'main') || imageMembers[0] ||
      members.find(member => member.identity === 'video' && member.role === 'main') || null
    if (!selected) return null
    const resourcePath = galleryResourceText(selected.resource.resourcePath || selected.resource.filePath, 32768)
    const coverPath = galleryResourceText(selected.resource.coverPath || selected.resource.thumbnail, 32768)
    const sourcePath = coverPath || resourcePath
    if (!sourcePath) return null
    const cover = {
      resourceType: selected.identity,
      resourceId: selected.resourceId,
      pageId: projectMemberRef(selected).pageId,
      name: galleryResourceText(selected.resource.name, 240) || group.displayName,
      resourcePath,
      sourcePath,
    }
    if (coverPath) cover.coverPath = coverPath
    const binding = readGalleryStorageBinding(selected.resource.storageBinding, selected.identity)
    if (binding) cover.storageBinding = binding
    return cover
  }

  const projectedGroups = groups.map(group => {
    const members = membersByGroup.get(group.id) || []
    const counts = { image: 0, gif: 0, video: 0, total: 0 }
    const creators = []
    const seenCreators = new Set()
    for (const member of members) {
      const kind = galleryMediaKind(member.identity, member.resource)
      if (kind) counts[kind === 'album' ? 'image' : kind] += galleryMediaCount(kind, member.resource)
      for (const name of collectGalleryCreatorNames(member.resource, group.creatorName)) {
        const key = name.toLocaleLowerCase()
        if (!seenCreators.has(key)) { seenCreators.add(key); creators.push(name) }
        if (creators.length >= 30) break
      }
    }
    counts.total = counts.image + counts.gif + counts.video
    const projected = {
      id: group.id,
      pageId: group.pageId,
      canonicalGroupKey: group.canonicalGroupKey,
      displayName: group.displayName,
      creatorName: group.creatorName || '',
      version: group.version,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
      memberCount: memberCounts.get(group.id) || 0,
      creators,
      counts,
      cover: projectCover(group, members),
    }
    if (memberPageId !== undefined) {
      const identities = new Set(MEDIA_GROUP_GALLERY_PAGE_IDENTITIES[memberPageId])
      projected.memberRefs = members.filter(member => identities.has(member.identity)).map(projectMemberRef)
    }
    return projected
  })

  return { groups: projectedGroups, total, offset, limit }
}

function listUngroupedResourcesTx(db, pageId, { limit = 24, offset = 0 } = {}) {
  resolveGroupPagePolicyTx(db, pageId)

  const allResults = []
  for (const resourceType of GROUP_MEMBER_IDENTITIES) {
    const tableName = identityToTableName(resourceType)
    let rows
    try {
      rows = db.prepare(`
        SELECT resource.id, resource.jsonData
        FROM "${tableName}" AS resource
        WHERE NOT EXISTS (
          SELECT 1 FROM media_group_members AS member
          WHERE member.resourceType = ? AND member.resourceId = resource.id
        ) AND json_valid(resource.jsonData) = 1
      `).all(resourceType)
    } catch (e) {
      if (e && e.code === 'SQLITE_BUSY') throw bizError('DATABASE_BUSY')
      throw bizError('DATABASE_ERROR')
    }
    for (const row of rows) {
      let data
      try { data = JSON.parse(row.jsonData) } catch (_) { continue }
      if (canonicalResourceIdentity(data?.resourceType) !== resourceType) continue
      allResults.push({
        resourceType,
        resourceId: row.id,
        date: String(data.updatedAt || data.addedDate || ''),
      })
    }
  }

  // Stable sort: updatedAt/addedDate DESC, then identity, then resourceId
  allResults.sort((a, b) => {
    const cmp = b.date.localeCompare(a.date)
    if (cmp !== 0) return cmp
    const ic = a.resourceType.localeCompare(b.resourceType)
    if (ic !== 0) return ic
    return a.resourceId.localeCompare(b.resourceId)
  })

  return allResults.slice(offset, offset + limit).map(r => ({
    resourceType: r.resourceType, resourceId: r.resourceId,
  }))
}

/**
 * Page-only projection for the visible ungrouped section. Attachment selectors keep
 * using listUngroupedResourcesTx, whose cross-type result is part of their contract.
 */
function listPageUngroupedResourcesTx(db, pageId, { limit = 24, offset = 0 } = {}) {
  const pagePolicy = resolveGroupPagePolicyTx(db, pageId)
  const identities = [...new Set(pagePolicy.allowedResourceTypes.filter(identity => MANUAL_MAIN_IDENTITIES.includes(identity)))]
  if (identities.length === 0) return { data: [], total: 0 }

  const isSystemPage = SYSTEM_CATEGORY_SEED.some(category => category.id === pageId)
  let membershipTable
  if (isSystemPage) {
    membershipTable = legacyPageIdToPageTableName(pageId)
    if (!membershipTable) throw bizError('INVALID_INPUT')
    const exists = db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
      .get('table', membershipTable)
    if (!exists) return { data: [], total: 0 }
  } else {
    membershipTable = 'category_members'
    const exists = db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?')
      .get('table', membershipTable)
    if (!exists) throw bizError('DATABASE_ERROR')
  }

  const sources = []
  const params = []
  for (const resourceType of identities) {
    const tableName = identityToTableName(resourceType)
    const aliases = MANUAL_MAIN_TYPE_ALIASES[resourceType]
    if (!tableName || !RESOURCE_TABLES.has(tableName) || !aliases) continue
    const aliasParams = aliases.map(() => '?').join(', ')
    const updatedAt = `CASE json_type(resource.jsonData, '$.updatedAt')
      WHEN 'text' THEN json_extract(resource.jsonData, '$.updatedAt')
      WHEN 'true' THEN 'true'
      WHEN 'integer' THEN CASE WHEN json_extract(resource.jsonData, '$.updatedAt') = 0 THEN '' ELSE CAST(json_extract(resource.jsonData, '$.updatedAt') AS TEXT) END
      WHEN 'real' THEN CASE WHEN json_extract(resource.jsonData, '$.updatedAt') = 0 THEN '' ELSE CAST(json_extract(resource.jsonData, '$.updatedAt') AS TEXT) END
      WHEN 'object' THEN '[object Object]'
      ELSE '' END`
    const addedDate = `CASE json_type(resource.jsonData, '$.addedDate')
      WHEN 'text' THEN json_extract(resource.jsonData, '$.addedDate')
      WHEN 'true' THEN 'true'
      WHEN 'integer' THEN CASE WHEN json_extract(resource.jsonData, '$.addedDate') = 0 THEN '' ELSE CAST(json_extract(resource.jsonData, '$.addedDate') AS TEXT) END
      WHEN 'real' THEN CASE WHEN json_extract(resource.jsonData, '$.addedDate') = 0 THEN '' ELSE CAST(json_extract(resource.jsonData, '$.addedDate') AS TEXT) END
      WHEN 'object' THEN '[object Object]'
      ELSE '' END`
    const orderDate = `COALESCE(NULLIF(${updatedAt}, ''), NULLIF(${addedDate}, ''), '')`
    sources.push(`
      SELECT DISTINCT ? AS resourceType, resource.id AS resourceId, ${orderDate} AS orderDate
      FROM "${membershipTable}" AS membership
      JOIN "${tableName}" AS resource ON resource.id = membership.resourceId
      WHERE ${isSystemPage ? '' : 'membership.categoryId = ? AND'}
        membership.resourceType IN (${aliasParams})
        AND json_valid(resource.jsonData) = 1
        AND json_extract(resource.jsonData, '$.resourceType') IN (${aliasParams})
        AND NOT EXISTS (
          SELECT 1 FROM media_group_members AS member
          WHERE member.resourceType = ? AND member.resourceId = resource.id
        )
    `)
    params.push(resourceType, ...(isSystemPage ? [] : [pageId]), ...aliases, ...aliases, resourceType)
  }
  if (sources.length === 0) return { data: [], total: 0 }

  const safeLimit = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 500) : 24
  const safeOffset = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0
  const cte = `WITH ungrouped AS (${sources.join(' UNION ALL ')})`
  const rows = db.prepare(`${cte}, summary AS (
      SELECT COUNT(*) AS total FROM ungrouped
    ), page AS (
      SELECT resourceType, resourceId, orderDate FROM ungrouped
      ORDER BY orderDate DESC, resourceType COLLATE BINARY ASC, resourceId COLLATE BINARY ASC
      LIMIT ? OFFSET ?
    )
    SELECT summary.total AS total, page.resourceType AS resourceType, page.resourceId AS resourceId, page.orderDate AS orderDate
    FROM summary LEFT JOIN page ON 1 = 1
    ORDER BY page.orderDate DESC, page.resourceType COLLATE BINARY ASC, page.resourceId COLLATE BINARY ASC
  `).all(...params, safeLimit, safeOffset)

  const total = rows.length > 0 ? rows[0].total : 0
  const data = rows.filter(row => typeof row.resourceType === 'string' && typeof row.resourceId === 'string')
    .map(row => ({ resourceType: row.resourceType, resourceId: row.resourceId }))
  return { data, total }
}
// addMemberTx
// ============================================================================

function addMemberTx(db, input) {
  const { groupId, resourceType, resourceId, role, sortOrder, expectedVersion } = input
  assertOrdinaryLibraryWrite(db, input)
  if (!groupId) throw bizError('INVALID_INPUT')
  const normRole = normalizeRole(role)
  if (!normRole) throw bizError('INVALID_ROLE')

  optimisticGuardTx(db, groupId, expectedVersion)

  if (normRole === 'main') throw bizError('INVALID_ROLE')

  for (const member of db.prepare('SELECT resourceType, resourceId FROM media_group_members WHERE groupId = ?').all(groupId)) {
    resolveAuthoritativeMemberTx(db, member.resourceType, member.resourceId)
  }

  const auth = resolveAuthoritativeMemberTx(db, resourceType, resourceId)
  checkRoleCompatibility(normRole, auth.resourceType, MANUAL_ROLE_IDENTITY_COMPAT)

  const existing = db.prepare(
    'SELECT id FROM media_group_members WHERE resourceType = ? AND resourceId = ?'
  ).get(auth.resourceType, auth.resourceId)
  if (existing) throw bizError('RESOURCE_ALREADY_GROUPED')

  const memberId = generateMemberId()
  const now = nowISO()
  const ord = typeof sortOrder === 'number' ? sortOrder : 0

  db.prepare(`INSERT INTO media_group_members (id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt)
    VALUES (?,?,?,?,?,?,?,?)`)
    .run(memberId, groupId, auth.resourceType, auth.resourceId, normRole, ord, now, now)

  db.prepare('UPDATE media_groups SET version = version + 1, updatedAt = ? WHERE id = ?').run(now, groupId)

  return memberId
}

// ============================================================================
// removeMemberTx
// ============================================================================

function removeMemberTx(db, { groupId, memberId, expectedVersion }) {
  if (!groupId || !memberId) throw bizError('INVALID_INPUT')
  optimisticGuardTx(db, groupId, expectedVersion)

  const member = db.prepare(
    'SELECT id, role FROM media_group_members WHERE id = ? AND groupId = ?'
  ).get(memberId, groupId)
  if (!member) throw bizError('MEMBER_NOT_FOUND')

  if (member.role === 'main') throw bizError('MAIN_CANNOT_BE_REMOVED')

  db.prepare('DELETE FROM media_group_members WHERE id = ?').run(memberId)

  const cnt = db.prepare('SELECT COUNT(*) AS c FROM media_group_members WHERE groupId = ?').get(groupId)
  if (cnt.c === 0) {
    db.prepare('DELETE FROM media_groups WHERE id = ?').run(groupId)
  } else {
    db.prepare('UPDATE media_groups SET version = version + 1, updatedAt = ? WHERE id = ?').run(nowISO(), groupId)
  }
}

// ============================================================================
// changeMemberRoleTx
// ============================================================================

function changeMemberRoleTx(db, { groupId, memberId, newRole, expectedVersion }) {
  if (!groupId || !memberId) throw bizError('INVALID_INPUT')
  const normRole = normalizeRole(newRole)
  if (!normRole) throw bizError('INVALID_ROLE')

  optimisticGuardTx(db, groupId, expectedVersion)

  if (normRole === 'main') throw bizError('INVALID_ROLE')

  const member = db.prepare(
    'SELECT id, role, resourceType, resourceId FROM media_group_members WHERE id = ? AND groupId = ?'
  ).get(memberId, groupId)
  if (!member) throw bizError('MEMBER_NOT_FOUND')

  if (member.role === 'main') throw bizError('MAIN_CANNOT_BE_REMOVED')

  const auth = resolveAuthoritativeMemberTx(db, member.resourceType, member.resourceId)
  checkRoleCompatibility(normRole, auth.resourceType, MANUAL_ROLE_IDENTITY_COMPAT)

  const now = nowISO()
  db.prepare('UPDATE media_group_members SET role = ?, updatedAt = ? WHERE id = ?')
    .run(normRole, now, memberId)

  db.prepare('UPDATE media_groups SET version = version + 1, updatedAt = ? WHERE id = ?').run(now, groupId)
}

// ============================================================================
// changeMainResourceTx
// ============================================================================

function changeMainResourceTx(db, { groupId, newMainMemberId, expectedVersion }) {
  if (!groupId || !newMainMemberId) throw bizError('INVALID_INPUT')
  optimisticGuardTx(db, groupId, expectedVersion)

  const newMember = db.prepare(
    'SELECT id, role, resourceType, resourceId FROM media_group_members WHERE id = ? AND groupId = ?'
  ).get(newMainMemberId, groupId)
  if (!newMember) throw bizError('MEMBER_NOT_FOUND')

  const auth = resolveAuthoritativeMemberTx(db, newMember.resourceType, newMember.resourceId)
  const group = db.prepare('SELECT pageId FROM media_groups WHERE id = ?').get(groupId)
  const pagePolicy = resolveGroupPagePolicyTx(db, group.pageId)
  assertManualMainFitsPageTx(pagePolicy, auth.resourceType)

  const now = nowISO()

  const oldMain = db.prepare(
    "SELECT id, resourceType, resourceId FROM media_group_members WHERE groupId = ? AND role = 'main'"
  ).get(groupId)

  if (oldMain) {
    if (oldMain.id === newMainMemberId) return
    const oldMainAuth = resolveAuthoritativeMemberTx(db, oldMain.resourceType, oldMain.resourceId)
    const demotedRole = demotedMainRoleForIdentity(oldMainAuth.resourceType)
    db.prepare('UPDATE media_group_members SET role = ?, updatedAt = ? WHERE id = ?')
      .run(demotedRole, now, oldMain.id)
  }

  db.prepare("UPDATE media_group_members SET role = 'main', updatedAt = ? WHERE id = ?")
    .run(now, newMainMemberId)

  db.prepare('UPDATE media_groups SET version = version + 1, updatedAt = ? WHERE id = ?').run(now, groupId)
}

// ============================================================================
// mergeGroupsTx (fixed)
// ============================================================================

function mergeGroupsTx(db, { sourceGroupIds, targetGroupId, expectedVersions }) {
  // 1. Input validation
  if (!targetGroupId || typeof targetGroupId !== 'string') throw bizError('INVALID_INPUT')
  if (!Array.isArray(sourceGroupIds) || sourceGroupIds.length === 0) throw bizError('INVALID_INPUT')

  // 2. Check sourceGroupIds are all non-empty strings and no duplicates
  const srcSet = new Set()
  for (const sid of sourceGroupIds) {
    if (typeof sid !== 'string' || !sid) throw bizError('INVALID_INPUT')
    if (srcSet.has(sid)) throw bizError('INVALID_INPUT')
    srcSet.add(sid)
  }

  // 3. sourceGroupIds must not contain targetGroupId
  if (srcSet.has(targetGroupId)) throw bizError('INVALID_INPUT')

  // 4. expectedVersions must contain exactly target + all sources
  if (!expectedVersions || typeof expectedVersions !== 'object') throw bizError('INVALID_INPUT')
  const allGroupIds = [targetGroupId, ...sourceGroupIds]
  const expectedKeys = Object.keys(expectedVersions)
  const allSet = new Set(allGroupIds)
  for (const k of expectedKeys) {
    if (!allSet.has(k)) throw bizError('INVALID_INPUT')
  }
  for (const id of allGroupIds) {
    if (typeof expectedVersions[id] !== 'number' || !Number.isInteger(expectedVersions[id]) || expectedVersions[id] < 0) {
      throw bizError('INVALID_INPUT')
    }
  }

  // 5. Verify all groups exist and CAS
  const groupPages = new Map()
  for (const id of allGroupIds) {
    const g = db.prepare('SELECT id, pageId, version FROM media_groups WHERE id = ?').get(id)
    if (!g) throw bizError('GROUP_NOT_FOUND')
    if (g.version !== expectedVersions[id]) throw bizError('VERSION_CONFLICT')
    groupPages.set(id, g.pageId)
  }

  // 6. All groups must have same pageId
  const targetPageId = groupPages.get(targetGroupId)
  for (const sid of sourceGroupIds) {
    if (groupPages.get(sid) !== targetPageId) throw bizError('RESOURCE_TYPE_MISMATCH')
  }
  const pagePolicy = resolveGroupPagePolicyTx(db, targetPageId)

  // 7. Target must have a main
  const targetMain = db.prepare(
    "SELECT id FROM media_group_members WHERE groupId = ? AND role = 'main'"
  ).get(targetGroupId)
  if (!targetMain) throw bizError('MAIN_REQUIRED')

  const now = nowISO()

  // 8. Resolve authoritative identity for ALL members of target + all sources
  const allMemberRows = db.prepare(
    `SELECT id, groupId, role, resourceType, resourceId FROM media_group_members WHERE groupId IN (${allGroupIds.map(() => '?').join(',')})`
  ).all(...allGroupIds)

  const actualIdentitiesByMemberId = new Map()
  for (const m of allMemberRows) {
    const auth = resolveAuthoritativeMemberTx(db, m.resourceType, m.resourceId)
    if (m.role === 'main') {
      assertManualMainFitsPageTx(pagePolicy, auth.resourceType)
    } else {
      checkRoleCompatibility(m.role, auth.resourceType, MANUAL_ROLE_IDENTITY_COMPAT)
    }
    actualIdentitiesByMemberId.set(m.id, auth.resourceType)
  }

  // 9. Collect target existing member keys
  const targetMemberKeys = new Set()
  for (const m of allMemberRows.filter(r => r.groupId === targetGroupId)) {
    targetMemberKeys.add(`${m.resourceType}::${m.resourceId}`)
  }

  // 10. Process each source group
  for (const srcId of sourceGroupIds) {
    const srcMembers = allMemberRows.filter(r => r.groupId === srcId)

    for (const sm of srcMembers) {
      const key = `${sm.resourceType}::${sm.resourceId}`
      if (targetMemberKeys.has(key)) {
        // Duplicate identity across groups → data corruption
        throw bizError('DATABASE_ERROR')
      }

      const newRole = sm.role === 'main'
        ? demotedMainRoleForIdentity(actualIdentitiesByMemberId.get(sm.id))
        : sm.role

      db.prepare('UPDATE media_group_members SET groupId = ?, role = ?, updatedAt = ? WHERE id = ?')
        .run(targetGroupId, newRole, now, sm.id)
      targetMemberKeys.add(key)
    }

    db.prepare('DELETE FROM media_groups WHERE id = ?').run(srcId)
  }

  // 11. Increment target version exactly once
  db.prepare('UPDATE media_groups SET version = version + 1, updatedAt = ? WHERE id = ?')
    .run(now, targetGroupId)
}

// ============================================================================
// splitGroupTx (fixed)
// ============================================================================

function splitGroupTx(db, { groupId, memberIds, newGroupMainMemberId, originalReplacementMainMemberId, allowOriginalMainMissing, expectedVersion }) {
  // 1. Input validation
  if (!groupId || typeof groupId !== 'string') throw bizError('INVALID_INPUT')
  if (!Array.isArray(memberIds) || memberIds.length === 0) throw bizError('INVALID_INPUT')
  if (typeof newGroupMainMemberId !== 'string' || !newGroupMainMemberId) throw bizError('INVALID_INPUT')

  // 2. Deduplicate memberIds
  const deduped = [...new Set(memberIds)]
  if (deduped.length !== memberIds.length) throw bizError('INVALID_INPUT')

  if (!deduped.includes(newGroupMainMemberId)) throw bizError('INVALID_INPUT')

  optimisticGuardTx(db, groupId, expectedVersion)
  const group = db.prepare('SELECT pageId FROM media_groups WHERE id = ?').get(groupId)
  const pagePolicy = resolveGroupPagePolicyTx(db, group.pageId)

  // 3. Resolve authoritative identity for ALL current members and re-verify roles
  const allMembers = db.prepare(
    'SELECT id, role, resourceType, resourceId FROM media_group_members WHERE groupId = ?'
  ).all(groupId)

  if (allMembers.length <= 1) throw bizError('CANNOT_SPLIT_SINGLE_MEMBER')

  // Verify all split memberIds belong to this group
  const allIdsSet = new Set(allMembers.map(m => m.id))
  for (const mid of deduped) {
    if (!allIdsSet.has(mid)) throw bizError('MEMBER_NOT_FOUND')
  }

  if (deduped.length >= allMembers.length) throw bizError('CANNOT_SPLIT_SINGLE_MEMBER')

  // Re-verify ALL members' identities and roles
  const actualIdentitiesByMemberId = new Map()
  for (const m of allMembers) {
    const auth = resolveAuthoritativeMemberTx(db, m.resourceType, m.resourceId)
    if (m.role === 'main') {
      assertManualMainFitsPageTx(pagePolicy, auth.resourceType)
    } else {
      checkRoleCompatibility(m.role, auth.resourceType, MANUAL_ROLE_IDENTITY_COMPAT)
    }
    actualIdentitiesByMemberId.set(m.id, auth.resourceType)
  }

  const splitSet = new Set(deduped)
  const remainingMembers = allMembers.filter(m => !splitSet.has(m.id))
  const splitMembers = allMembers.filter(m => splitSet.has(m.id))

  // 4. Original main handling
  const originalMain = allMembers.find(m => m.role === 'main')
  const originalMainMoved = originalMain && splitSet.has(originalMain.id)

  if (originalMainMoved) {
    if (!originalReplacementMainMemberId && !allowOriginalMainMissing) {
      throw bizError('INVALID_INPUT')
    }
    if (originalReplacementMainMemberId) {
      if (!remainingMembers.some(m => m.id === originalReplacementMainMemberId)) {
        throw bizError('INVALID_INPUT')
      }
      const replMember = remainingMembers.find(m => m.id === originalReplacementMainMemberId)
      assertManualMainFitsPageTx(pagePolicy, actualIdentitiesByMemberId.get(replMember.id))
    }
  } else {
    // Original main is NOT moving — must not have replacement
    if (originalReplacementMainMemberId) throw bizError('INVALID_INPUT')
  }

  // 5. Validate newGroupMainMemberId is in split set and allowed on this page
  const newMainMember = splitMembers.find(m => m.id === newGroupMainMemberId)
  if (!newMainMember) throw bizError('INVALID_INPUT')
  assertManualMainFitsPageTx(pagePolicy, actualIdentitiesByMemberId.get(newMainMember.id))

  const now = nowISO()
  const newGroupId = generateGroupId()
  const oldGroup = db.prepare('SELECT pageId, canonicalGroupKey FROM media_groups WHERE id = ?').get(groupId)

  // Create new group
  db.prepare(`INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt)
    VALUES (?,?,?,?,0,?,?)`).run(newGroupId, oldGroup.pageId, `${oldGroup.canonicalGroupKey}::split::${newGroupId}`, '', now, now)

  // 6. Move split members to new group with correct role assignment
  for (const m of splitMembers) {
    let newRole
    if (m.id === newGroupMainMemberId) {
      newRole = 'main'
    } else if (m.role === 'main') {
      // Demote according to the authoritative identity, preserving video behavior.
      newRole = demotedMainRoleForIdentity(actualIdentitiesByMemberId.get(m.id))
    } else {
      newRole = m.role
    }

    db.prepare('UPDATE media_group_members SET groupId = ?, role = ?, updatedAt = ? WHERE id = ?')
      .run(newGroupId, newRole, now, m.id)
  }

  // 7. Set replacement main on original group if needed
  if (originalReplacementMainMemberId) {
    db.prepare("UPDATE media_group_members SET role = 'main', updatedAt = ? WHERE id = ?")
      .run(now, originalReplacementMainMemberId)
  }

  // 8. Assertions before commit
  // New group: exactly one main
  const newGroupMainCount = db.prepare(
    "SELECT COUNT(*) AS c FROM media_group_members WHERE groupId = ? AND role = 'main'"
  ).get(newGroupId).c
  if (newGroupMainCount !== 1) throw bizError('DATABASE_ERROR')

  // Original group: exactly one main unless allowOriginalMainMissing
  const origGroupMainCount = db.prepare(
    "SELECT COUNT(*) AS c FROM media_group_members WHERE groupId = ? AND role = 'main'"
  ).get(groupId).c
  if (allowOriginalMainMissing) {
    if (origGroupMainCount > 1) throw bizError('DATABASE_ERROR')
  } else {
    if (origGroupMainCount !== 1) throw bizError('DATABASE_ERROR')
  }

  // Every member role is compatible with authoritative resourceType
  const newGroupMembers = db.prepare(
    'SELECT id, role, resourceType, resourceId FROM media_group_members WHERE groupId = ?'
  ).all(newGroupId)
  for (const nm of newGroupMembers) {
    const auth = resolveAuthoritativeMemberTx(db, nm.resourceType, nm.resourceId)
    checkRoleCompatibility(nm.role, auth.resourceType, MANUAL_ROLE_IDENTITY_COMPAT)
  }
  const origMembersAfter = db.prepare(
    'SELECT id, role, resourceType, resourceId FROM media_group_members WHERE groupId = ?'
  ).all(groupId)
  for (const om of origMembersAfter) {
    const auth = resolveAuthoritativeMemberTx(db, om.resourceType, om.resourceId)
    checkRoleCompatibility(om.role, auth.resourceType, MANUAL_ROLE_IDENTITY_COMPAT)
  }

  // Update original group version
  db.prepare('UPDATE media_groups SET version = version + 1, updatedAt = ? WHERE id = ?').run(now, groupId)

  return { newGroupId }
}

// ============================================================================
// getGroupByResourceTx
// ============================================================================

function getGroupByResourceTx(db, resourceType, resourceId) {
  const identity = canonicalResourceIdentity(resourceType)
  if (!identity) return null
  const member = db.prepare(
    'SELECT groupId FROM media_group_members WHERE resourceType = ? AND resourceId = ?'
  ).get(identity, resourceId)
  if (!member) return null
  return getGroupByIdTx(db, member.groupId)
}

// ============================================================================
// dissolveGroupTx
// ============================================================================

function dissolveGroupTx(db, { groupId, expectedVersion }) {
  if (!groupId) throw bizError('INVALID_INPUT')
  optimisticGuardTx(db, groupId, expectedVersion)
  db.prepare('DELETE FROM media_groups WHERE id = ?').run(groupId)
}

// ============================================================================
// repairGroupAfterResourceDeletionTx
// ============================================================================

function repairGroupAfterResourceDeletionTx(db, canonicalIdentity, resourceId) {
  const tableExists = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='media_group_members'"
  ).get()
  if (!tableExists) return

  const rows = db.prepare(
    'SELECT id, groupId, role FROM media_group_members WHERE resourceType = ? AND resourceId = ?'
  ).all(canonicalIdentity, resourceId)

  for (const m of rows) {
    db.prepare('DELETE FROM media_group_members WHERE id = ?').run(m.id)

    const cnt = db.prepare('SELECT COUNT(*) AS c FROM media_group_members WHERE groupId = ?').get(m.groupId)
    const now = nowISO()
    if (cnt.c === 0) {
      db.prepare('DELETE FROM media_groups WHERE id = ?').run(m.groupId)
    } else {
      db.prepare('UPDATE media_groups SET version = version + 1, updatedAt = ? WHERE id = ?').run(now, m.groupId)
    }
  }
}

// ============================================================================
// applyPreparedImportTx (fully secured)
// ============================================================================

function applyPreparedImportTx(db, preparedPayloads, preparedGroups, pageId, { confirmedGeneralPayloadIndices = [] } = {}) {
  const confirmedIndices = new Set(confirmedGeneralPayloadIndices)
  const checkWrite = createLibraryWritePolicy(db)
  // 0. Category policy
  resolvePreparedImportPagePolicyTx(db, pageId)

  // 1. Input shape validation
  if (!Array.isArray(preparedPayloads) || preparedPayloads.length === 0) throw bizError('INVALID_INPUT')
  if (!Array.isArray(preparedGroups) || preparedGroups.length === 0) throw bizError('INVALID_INPUT')

  // ==========================================================================
  // Phase A: Pre-validation — build effectiveMembers BEFORE any DB writes
  // ==========================================================================

  const sqlite = require('./sqlite')

  // Per-group validation + build usedPayloadIndices
  const usedPayloadIndices = new Set()
  for (const group of preparedGroups) {
    assertOrdinaryLibraryWrite(db, group)
    if (!group.memberPayloadIndices || !Array.isArray(group.memberPayloadIndices) || group.memberPayloadIndices.length < 2) {
      throw bizError('INVALID_INPUT')
    }
    let mainCount = 0
    const groupPayloadSet = new Set()
    for (const idx of group.memberPayloadIndices) {
      if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= preparedPayloads.length) {
        throw bizError('INVALID_INPUT')
      }
      if (groupPayloadSet.has(idx)) throw bizError('INVALID_INPUT')
      groupPayloadSet.add(idx)
      if (usedPayloadIndices.has(idx)) throw bizError('INVALID_INPUT')
      usedPayloadIndices.add(idx)

      const p = preparedPayloads[idx]
      const role = p.role || 'gallery'
      if (!VALID_ROLES.has(role)) throw bizError('INVALID_ROLE')
      if (role === 'main') mainCount++
    }
    if (mainCount !== 1) throw bizError('INVALID_INPUT')
  }

  // Every payload must be referenced exactly once
  if (usedPayloadIndices.size !== preparedPayloads.length) throw bizError('INVALID_INPUT')

  // Resolve each payload → effective member (authoritative identity + role compatibility)
  const effectiveMembers = []
  for (let i = 0; i < preparedPayloads.length; i++) {
    const payload = preparedPayloads[i]
    const role = payload.role || 'gallery'
    assertOrdinaryLibraryWrite(db, payload, payload.existingReference)

    let auth

    if (payload.existingReference) {
      // Branch B: already imported — use resolveAuthoritativeMemberTx
      const ref = payload.existingReference
      // If payload carries resourceType/resourceId that conflict with existingReference, reject
      if (payload.resourceType !== undefined && payload.resourceType !== ref.resourceType) {
        throw bizError('INVALID_INPUT')
      }
      if (payload.resourceId !== undefined && payload.resourceId !== ref.resourceId) {
        throw bizError('INVALID_INPUT')
      }
      auth = resolveAuthoritativeMemberTx(db, ref.resourceType, ref.resourceId)
      checkWrite?.(auth.jsonData, { identity: auth.resourceType, confirmedGeneral: confirmedIndices.has(i) })
      // tableName consistency: if payload carries tableName, must equal auth.tableName
      if (payload.tableName !== undefined && payload.tableName !== auth.tableName) {
        throw bizError('INVALID_INPUT')
      }
      // All subsequent identity operations use auth.resourceType/auth.resourceId/auth.tableName
      // Do NOT trust payload.tableName for SQL table selection
      // Verify not already in a group
      const gm = db.prepare(
        'SELECT id FROM media_group_members WHERE resourceType = ? AND resourceId = ?'
      ).get(auth.resourceType, auth.resourceId)
      if (gm) throw bizError('RESOURCE_ALREADY_GROUPED')
    } else {
      // Branch A: new file — validate required fields first
      if (!payload.resourceId || !payload.tableName || !payload.resourceType || !payload.resourcePath) {
        throw bizError('INVALID_INPUT')
      }
      // tableName must equal identityToTableName(resourceType)
      if (payload.tableName !== identityToTableName(payload.resourceType)) throw bizError('INVALID_RESOURCE_TYPE')
      auth = { resourceType: payload.resourceType, resourceId: payload.resourceId, tableName: payload.tableName }
    }

    // Role compatibility check for EVERY member BEFORE any write
    checkRoleCompatibility(role, auth.resourceType)

    effectiveMembers.push({
      payloadIndex: i,
      role,
      resourceType: auth.resourceType,
      resourceId: auth.resourceId,
      tableName: auth.tableName,
      isNew: !payload.existingReference,
      payload,
    })
  }

  // ==========================================================================
  // Phase B: All DB writes (validated members only)
  // ==========================================================================

  const now = nowISO()

  // 1. Create resource rows for new members only
  for (const em of effectiveMembers) {
    if (em.isNew) {
      sqlite.createResourceRowTx(db, em.payload, {
        checkWrite, confirmedGeneral: confirmedIndices.has(em.payloadIndex),
      })
    }
  }

  // 2. Page indices
  const mainPageTable = legacyPageIdToPageTableName(pageId)
  if (!mainPageTable) throw bizError('INVALID_INPUT')

  db.exec(`CREATE TABLE IF NOT EXISTS "${mainPageTable}" (
    id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL
  )`)

  // Companion page map: canonical resourceIdentity → compatible pageId
  const COMPANION_PAGE_MAP = Object.freeze({
    singleImage: 'single-image',
    audio: 'audio',
    other: 'other',
  })

  // Pre-create companion pages
  const companionPagesNeeded = new Set()
  for (const em of effectiveMembers) {
    if (em.role !== 'main') {
      const cp = COMPANION_PAGE_MAP[em.resourceType]
      if (cp) companionPagesNeeded.add(cp)
    }
  }
  for (const cp of companionPagesNeeded) {
    const cpTable = legacyPageIdToPageTableName(cp)
    if (cpTable) {
      db.exec(`CREATE TABLE IF NOT EXISTS "${cpTable}" (
        id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL
      )`)
    }
  }

  // 2. Page indices — ONLY for NEW resources (existingReference members keep all existing indices)
  //   main new resource → target pageId only
  //   companion new resource with own page → companion page only (NOT target pageId)
  //   other non-main new resource, no companion page → target pageId
  for (const em of effectiveMembers) {
    if (!em.isNew) continue  // existingReference: no page index changes at all

    const cp = COMPANION_PAGE_MAP[em.resourceType]

    if (em.role === 'main') {
      const idxId = `pi_${crypto.randomUUID()}`
      db.prepare(`INSERT INTO "${mainPageTable}" (id, resourceType, resourceId) VALUES (?,?,?)`)
        .run(idxId, em.resourceType, em.resourceId)
    } else if (cp) {
      const cpTable = legacyPageIdToPageTableName(cp)
      if (cpTable) {
        const idxId = `pi_${crypto.randomUUID()}`
        db.prepare(`INSERT INTO "${cpTable}" (id, resourceType, resourceId) VALUES (?,?,?)`)
          .run(idxId, em.resourceType, em.resourceId)
      }
    } else {
      const idxId = `pi_${crypto.randomUUID()}`
      db.prepare(`INSERT INTO "${mainPageTable}" (id, resourceType, resourceId) VALUES (?,?,?)`)
        .run(idxId, em.resourceType, em.resourceId)
    }
  }

  // 3. Create groups and members
  const createdGroupIds = []
  for (const group of preparedGroups) {
    const groupId = group.groupId || generateGroupId()
    db.prepare(`INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt)
      VALUES (?,?,?,?,0,?,?)`)
      .run(groupId, pageId, group.canonicalGroupKey || '', group.displayName || '', now, now)

    for (let i = 0; i < group.memberPayloadIndices.length; i++) {
      const idx = group.memberPayloadIndices[i]
      const em = effectiveMembers.find(m => m.payloadIndex === idx)
      const memberId = generateMemberId()
      db.prepare(`INSERT INTO media_group_members (id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt)
        VALUES (?,?,?,?,?,?,?,?)`)
        .run(memberId, groupId, em.resourceType, em.resourceId, em.role, i, now, now)
    }
    createdGroupIds.push(groupId)
  }

  return createdGroupIds
}

const SMART_PACKAGE_PAGE_BY_IDENTITY = Object.freeze({
  video: 'videos',
  videoFolder: 'anime-series',
  manga: 'images',
  singleImage: 'single-image',
  games: 'games',
  software: 'software',
  novel: 'novels',
  website: 'websites',
  audio: 'audio',
  audioFolder: 'audio',
  other: 'other',
})
const SMART_PACKAGE_RESOURCE_KEYS = new Set([
  'resourceType', 'name', 'resourcePath', 'storageBinding', 'tags',
  'author', 'artist', 'developer', 'developers', 'publisher', 'genre', 'category',
  'series', 'pagesCount', 'coverPath', 'candidateIds',
  'contentRating', 'libraryId', 'policy', 'libraryPolicy',
])
const SMART_PACKAGE_GROUP_KEYS = new Set([
  'title', 'creatorName', 'displayName', 'resourceIndices', 'mainIndex', 'coverIndex', 'coverPath', 'creatorCategoryName',
])
const SMART_PACKAGE_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif'])

function isPlainDataRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  return Reflect.ownKeys(value).every(key => {
    if (typeof key !== 'string') return false
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') && descriptor.enumerable === true
  })
}

function smartImportText(value, maxLength, allowEmpty = false) {
  if (typeof value !== 'string') throw bizError('INVALID_INPUT')
  const normalized = value.normalize('NFC').trim()
  if ((!allowEmpty && normalized.length === 0) || Array.from(normalized).length > maxLength ||
      /[\u0000-\u001f\u007f-\u009f]/.test(normalized)) throw bizError('INVALID_INPUT')
  return normalized
}

function smartImportPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 32768 ||
      /[\u0000-\u001f\u007f-\u009f]/.test(value) ||
      !(path.isAbsolute(value) || path.win32.isAbsolute(value))) throw bizError('INVALID_INPUT')
  return value
}

function validateSmartStorageBinding(binding, identity) {
  if (binding === undefined || binding === null) return null
  if (!isPlainDataRecord(binding)) throw bizError('INVALID_INPUT')
  const keys = new Set([
    'version', 'stableId', 'identitySource', 'identityReliable', 'relativePath',
    'entryKind', 'originalDriveLetter', 'volumeLabelHint', 'createdAt', 'updatedAt',
  ])
  if (Reflect.ownKeys(binding).some(key => typeof key !== 'string' || !keys.has(key))) throw bizError('INVALID_INPUT')
  if (binding.version !== 1 || typeof binding.stableId !== 'string' || !binding.stableId || binding.stableId.length > 128 ||
      !['volume-guid', 'volume-serial'].includes(binding.identitySource) || typeof binding.identityReliable !== 'boolean' ||
      typeof binding.relativePath !== 'string' || binding.relativePath.length > 4096 ||
      /[\u0000-\u001f\u007f-\u009f]/.test(binding.relativePath) ||
      !['file', 'directory'].includes(binding.entryKind) ||
      (identity === 'manga' && !['file', 'directory'].includes(binding.entryKind)) ||
      (['videoFolder', 'audioFolder'].includes(identity) && binding.entryKind !== 'directory') ||
      (!['manga', 'videoFolder', 'audioFolder'].includes(identity) && binding.entryKind !== 'file') ||
      (binding.originalDriveLetter !== null && typeof binding.originalDriveLetter !== 'string') ||
      (binding.volumeLabelHint !== null && typeof binding.volumeLabelHint !== 'string') ||
      typeof binding.createdAt !== 'string' || typeof binding.updatedAt !== 'string') {
    throw bizError('INVALID_INPUT')
  }
  const relativeParts = binding.relativePath.split(/[\\/]+/)
  if (relativeParts.includes('..') || path.isAbsolute(binding.relativePath) || path.win32.isAbsolute(binding.relativePath)) {
    throw bizError('INVALID_INPUT')
  }
  return { ...binding }
}

function normalizeSmartPackageResource(db, raw) {
  if (!isPlainDataRecord(raw)) throw bizError('INVALID_INPUT')
  const policy = assertOrdinaryLibraryWrite(db, raw)
  if (Object.keys(raw).some(key => !SMART_PACKAGE_RESOURCE_KEYS.has(key))) throw bizError('INVALID_INPUT')
  const identity = canonicalResourceIdentity(raw.resourceType)
  if (!identity || identity !== raw.resourceType || !Object.prototype.hasOwnProperty.call(SMART_PACKAGE_PAGE_BY_IDENTITY, identity) ||
      !identityToTableName(identity)) {
    throw bizError('INVALID_RESOURCE_TYPE')
  }
  const name = smartImportText(raw.name, 240)
  const resourcePath = smartImportPath(raw.resourcePath)
  if (!Array.isArray(raw.tags ?? []) || (raw.tags ?? []).length > 200) throw bizError('INVALID_INPUT')
  const { processTagsList } = require('../utils/tag-normalization')
  const tagResult = processTagsList(raw.tags ?? [])
  if (tagResult.skipped > 0) throw bizError('INVALID_INPUT')
  const tags = []
  const seenTags = new Set()
  for (const tag of tagResult.entries) {
    if (!seenTags.has(tag.tagCanonical)) { seenTags.add(tag.tagCanonical); tags.push(tag.tagDisplay) }
  }
  let author = ''
  let artist = ''
  let developer = ''
  let developers = []
  let publisher = ''
  let genre = ''
  let category = ''
  let series = ''
  let pagesCount = 0
  let coverPath = ''
  if (raw.author !== undefined) author = smartImportText(raw.author, 120, true)
  if (raw.artist !== undefined) artist = smartImportText(raw.artist, 120, true)
  if (raw.developer !== undefined) developer = smartImportText(raw.developer, 120, true)
  if (raw.developers !== undefined) {
    if (!Array.isArray(raw.developers) || raw.developers.length > 100) throw bizError('INVALID_INPUT')
    developers = raw.developers.map(value => smartImportText(value, 120))
  }
  if (raw.publisher !== undefined) publisher = smartImportText(raw.publisher, 120, true)
  if (raw.genre !== undefined) genre = smartImportText(raw.genre, 120, true)
  if (raw.category !== undefined) category = smartImportText(raw.category, 120, true)
  if (raw.series !== undefined) series = smartImportText(raw.series, 240, true)
  if (raw.pagesCount !== undefined) {
    if (!Number.isSafeInteger(raw.pagesCount) || raw.pagesCount < 0 || raw.pagesCount > 1000000) throw bizError('INVALID_INPUT')
    pagesCount = raw.pagesCount
  }
  if (raw.coverPath !== undefined && raw.coverPath !== null && raw.coverPath !== '') {
    coverPath = smartImportPath(raw.coverPath)
    const extension = path.win32.extname(coverPath).toLowerCase() || path.extname(coverPath).toLowerCase()
    if (!SMART_PACKAGE_IMAGE_EXTENSIONS.has(extension)) throw bizError('INVALID_INPUT')
  }
  if (identity !== 'manga' && raw.pagesCount !== undefined) throw bizError('INVALID_INPUT')
  if (!['manga', 'singleImage', 'novel'].includes(identity) && raw.author !== undefined) throw bizError('INVALID_INPUT')
  if (!['audio', 'audioFolder'].includes(identity) && raw.artist !== undefined) throw bizError('INVALID_INPUT')
  if (identity !== 'software' && raw.developer !== undefined) throw bizError('INVALID_INPUT')
  if (identity !== 'games' && raw.developers !== undefined) throw bizError('INVALID_INPUT')
  if (identity !== 'games' && identity !== 'software' && raw.publisher !== undefined) throw bizError('INVALID_INPUT')
  if (identity !== 'novel' && raw.genre !== undefined) throw bizError('INVALID_INPUT')
  if (identity !== 'other' && raw.category !== undefined) throw bizError('INVALID_INPUT')
  if (!['video', 'videoFolder', 'novel'].includes(identity) && raw.series !== undefined) throw bizError('INVALID_INPUT')
  if (['video', 'singleImage', 'manga'].includes(identity) && raw.coverPath !== undefined && identity !== 'manga') {
    throw bizError('INVALID_INPUT')
  }
  let candidateIds = []
  if (raw.candidateIds !== undefined) {
    if (!Array.isArray(raw.candidateIds) || raw.candidateIds.length === 0 || raw.candidateIds.length > 5000) {
      throw bizError('INVALID_INPUT')
    }
    const seenCandidateIds = new Set()
    candidateIds = raw.candidateIds.map(candidateId => {
      const normalized = smartImportText(candidateId, 128)
      if (seenCandidateIds.has(normalized)) throw bizError('INVALID_INPUT')
      seenCandidateIds.add(normalized)
      return normalized
    })
    if (identity !== 'manga' && candidateIds.length !== 1) throw bizError('INVALID_INPUT')
    if (identity === 'manga' && candidateIds.length !== 1 &&
        !(pagesCount > 0 && candidateIds.length === pagesCount)) throw bizError('INVALID_INPUT')
  }
  return {
    identity,
    policy,
    pageId: SMART_PACKAGE_PAGE_BY_IDENTITY[identity],
    name,
    resourcePath,
    storageBinding: validateSmartStorageBinding(raw.storageBinding, identity),
    tags,
    author,
    artist,
    developer,
    developers,
    publisher,
    genre,
    category,
    series,
    pagesCount,
    coverPath,
    candidateIds,
  }
}

function existingSmartPackageResourcesByPathTx(db, normalizedResources) {
  const existingTables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name))
  const resourcesByPath = new Map()
  const selectPathByTable = new Map()
  const targetTables = new Set(normalizedResources.map(resource => identityToTableName(resource.identity)).filter(Boolean))
  for (const table of targetTables) {
    if (!existingTables.has(table)) continue
    selectPathByTable.set(table, db.prepare('SELECT id, jsonData FROM "' + table + '" WHERE json_valid(jsonData)=1'))
  }
  for (const [table, statement] of selectPathByTable) {
    for (const row of statement.all()) {
      let resource
      try { resource = JSON.parse(row.jsonData) } catch (_) { continue }
      const resourcePath = typeof resource?.resourcePath === 'string'
        ? resource.resourcePath
        : typeof resource?.filePath === 'string' ? resource.filePath : ''
      if (!resourcePath) continue
      try {
        const normalizedPath = normalizePathForComparison(resourcePath)
        const identity = canonicalResourceIdentity(resource?.resourceType)
        const matches = resourcesByPath.get(normalizedPath) || []
        matches.push({
          identity: identity && identityToTableName(identity) === table ? identity : null,
          resourceId: row.id,
          tableName: table,
          resource,
        })
        resourcesByPath.set(normalizedPath, matches)
      } catch (_) { /* ignore malformed legacy paths */ }
    }
  }
  return resourcesByPath
}

function uniqueSmartResourceIdTx(db, identity, statements = new Map()) {
  const tableName = identityToTableName(identity)
  let exists = statements.get(tableName)
  if (!exists) {
    exists = db.prepare('SELECT 1 FROM "' + tableName + '" WHERE id = ?')
    statements.set(tableName, exists)
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = 'r_' + crypto.randomUUID()
    if (!exists.get(id)) return id
  }
  throw bizError('RESOURCE_ID_CONFLICT')
}

function smartPackageDisplayName(creatorName, title) {
  const creator = String(creatorName || '').trim()
  const workTitle = String(title || '').trim()
  const fold = value => String(value || '').normalize('NFC').toLocaleLowerCase('en-US').replace(/\s+/gu, '')
  const suggested = creator && workTitle && !fold(workTitle).includes(fold(creator))
    ? creator + ' · ' + workTitle
    : workTitle
  return Array.from(suggested).slice(0, 240).join('')
}

function makeSmartPackageResource(db, payload, creatorName, title, resourceId, resourceIdStatements) {
  const id = resourceId || uniqueSmartResourceIdTx(db, payload.identity, resourceIdStatements)
  const now = nowISO()
  const tags = [...payload.tags]
  if (creatorName && !tags.some(tag => tag.toLocaleLowerCase() === creatorName.toLocaleLowerCase())) tags.push(creatorName)
  if (payload.identity === 'singleImage' && path.win32.extname(payload.resourcePath).toLowerCase() === '.gif' &&
      !tags.some(tag => tag.toLowerCase() === 'gif')) tags.push('GIF')

  let resource
  if (payload.identity === 'video') {
    resource = {
      id, resourceType: 'video', name: payload.name, description: '', series: payload.series || title || '',
      tags, actors: [], resourcePath: payload.resourcePath, thumbnail: '', duration: 0, visitedSessions: [],
      addedDate: now, rating: 0, comment: '', isFavorite: false, storageBinding: payload.storageBinding, parentFolderId: null,
    }
  } else if (payload.identity === 'manga') {
    resource = {
      id, resourceType: 'manga', name: payload.name, description: '', author: payload.author || creatorName || '',
      tags, resourcePath: payload.resourcePath, coverPath: payload.coverPath, pagesCount: payload.pagesCount,
      visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false,
      storageBinding: payload.storageBinding, parentFolderId: null,
    }
  } else if (payload.identity === 'singleImage') {
    resource = {
      id, resourceType: 'singleImage', name: payload.name, description: '', author: payload.author || creatorName || '',
      tags, resourcePath: payload.resourcePath, visitedSessions: [], addedDate: now, rating: 0, comment: '',
      isFavorite: false, storageBinding: payload.storageBinding, parentFolderId: null,
    }
  } else if (payload.identity === 'games') {
    resource = {
      id, resourceType: 'game', name: payload.name, nickname: '', nameZh: '', nameEn: '', nameJa: '', description: '',
      developers: payload.developers, publisher: payload.publisher, tags, engine: '', coverPath: payload.coverPath,
      resourcePath: payload.resourcePath, launchConfig: null, folderSize: 0, playTime: 0, playCount: 0,
      visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false,
      storageBinding: payload.storageBinding, parentFolderId: null,
    }
  } else if (payload.identity === 'software') {
    resource = {
      id, resourceType: 'software', name: payload.name, nickname: '', description: '', developer: payload.developer,
      tags, resourcePath: payload.resourcePath, coverPath: payload.coverPath, folderSize: 0, playTime: 0, playCount: 0,
      visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false,
      storageBinding: payload.storageBinding, parentFolderId: null,
    }
  } else if (payload.identity === 'novel') {
    resource = {
      id, resourceType: 'novel', name: payload.name, description: '', author: payload.author || creatorName || '',
      genre: payload.genre, tags, resourcePath: payload.resourcePath, coverPath: payload.coverPath,
      publishYear: '', visitedSessions: [], epubLocation: '', readProgress: 0, currentPage: 0, currentChapter: 0,
      readTime: 0, totalWords: 0, totalChars: 0, encoding: 'auto', textFileFingerprint: null,
      publisher: payload.publisher, series: payload.series, translator: '', publishDate: '', isbn: '', language: '', volume: '',
      addedDate: now, rating: 0, comment: '', isFavorite: false,
      storageBinding: payload.storageBinding, parentFolderId: null,
    }
  } else if (payload.identity === 'audio' || payload.identity === 'audioFolder') {
    resource = payload.identity === 'audioFolder'
      ? {
          id, resourceType: 'audioFolder', name: payload.name, description: '', artist: payload.artist || creatorName || '',
          tags, actors: [], resourcePath: payload.resourcePath, coverPath: payload.coverPath, visitedSessions: [],
          addedDate: now, rating: 0, comment: '', isFavorite: false,
          storageBinding: payload.storageBinding, parentFolderId: null,
        }
      : {
          id, resourceType: 'audio', name: payload.name, description: '', artist: payload.artist || creatorName || '',
          tags, actors: [], resourcePath: payload.resourcePath, coverPath: payload.coverPath, duration: 0,
          visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false,
          storageBinding: payload.storageBinding, parentFolderId: null,
        }
  } else if (payload.identity === 'videoFolder') {
    resource = {
      id, resourceType: 'videoFolder', name: payload.name, description: '', series: payload.series || title || '',
      tags, actors: [], voiceActors: [], productionTeam: [], resourcePath: payload.resourcePath, openWith: null,
      thumbnail: payload.coverPath, visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false,
      storageBinding: payload.storageBinding, parentFolderId: null,
    }
  } else if (payload.identity === 'website') {
    resource = {
      id, resourceType: 'website', name: payload.name, description: '', resourcePath: payload.resourcePath,
      favicon: '', coverPath: payload.coverPath, openWith: null, tags, visitedSessions: [],
      addedDate: now, rating: 0, comment: '', isFavorite: false,
      storageBinding: payload.storageBinding, parentFolderId: null,
    }
  } else if (payload.identity === 'other') {
    resource = {
      id, resourceType: 'other', name: payload.name, description: '', category: payload.category, tags,
      resourcePath: payload.resourcePath, coverPath: payload.coverPath, folderSize: 0, visitedSessions: [],
      addedDate: now, rating: 0, comment: '', isFavorite: false,
      storageBinding: payload.storageBinding, parentFolderId: null,
    }
  }
  if (!resource) throw bizError('INVALID_RESOURCE_TYPE')
  if (payload.policy.contentRating) resource.contentRating = payload.policy.contentRating
  if (payload.policy.libraryId) resource.libraryId = payload.policy.libraryId
  return { id, identity: payload.identity, pageId: payload.pageId, resource, tableName: identityToTableName(payload.identity) }
}

function ensureSmartResourcePageIndexTx(db, pageId, identity, resourceId) {
  const pageTable = legacyPageIdToPageTableName(pageId)
  if (!pageTable || !SYSTEM_CATEGORY_IDS.includes(pageId)) throw bizError('INVALID_INPUT')
  const quotedPageTable = '"' + pageTable + '"'
  db.exec('CREATE TABLE IF NOT EXISTS ' + quotedPageTable +
    ' (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
  const links = db.prepare('SELECT resourceType FROM ' + quotedPageTable + ' WHERE resourceId = ?').all(resourceId)
  if (links.some(link => canonicalResourceIdentity(link.resourceType) === identity)) return false
  if (links.length > 0) throw bizError('RESOURCE_ID_CONFLICT')
  db.prepare('INSERT INTO ' + quotedPageTable + ' (id, resourceType, resourceId) VALUES (?, ?, ?)')
    .run('pi_' + crypto.randomUUID(), identity, resourceId)
  return true
}

function uniqueSmartGroupIdTx(db, exists = db.prepare('SELECT 1 FROM media_groups WHERE id = ?')) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = generateGroupId()
    if (!exists.get(id)) return id
  }
  throw bizError('DATABASE_ERROR')
}

function uniqueSmartMemberIdTx(db, exists = db.prepare('SELECT 1 FROM media_group_members WHERE id = ?')) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = generateMemberId()
    if (!exists.get(id)) return id
  }
  throw bizError('DATABASE_ERROR')
}

/** Apply mixed typed resources and groups within one caller-owned transaction. */
function applySmartPackageImportTx(db, input, { confirmedGeneralCandidateIds = [], directoryProofs } = {}) {
  const confirmedCandidates = new Set(confirmedGeneralCandidateIds)
  const confirmedGeneral = resource => resource.candidateIds.length > 0 &&
    resource.candidateIds.every(id => confirmedCandidates.has(id))
  const checkWrite = createLibraryWritePolicy(db)
  const categoryRepository = require('./category-repository')
  const allowedTopKeys = new Set(['resources', 'groups', 'categoryIds', 'allowedResourceTypes'])
  if (!isPlainDataRecord(input) || Reflect.ownKeys(input).some(key => typeof key !== 'string' || !allowedTopKeys.has(key))) {
    throw bizError('INVALID_INPUT')
  }
  if (!Array.isArray(input.resources) || input.resources.length === 0 || input.resources.length > 5000) {
    throw bizError('INVALID_INPUT')
  }
  const rawGroups = input.groups === undefined ? [] : input.groups
  const categoryIds = input.categoryIds === undefined ? [] : input.categoryIds
  const rawAllowedResourceTypes = input.allowedResourceTypes === undefined ? [] : input.allowedResourceTypes
  if (!Array.isArray(rawGroups) || rawGroups.length > 5000 || !Array.isArray(categoryIds) || categoryIds.length > 32 ||
      !Array.isArray(rawAllowedResourceTypes) || rawAllowedResourceTypes.length > 32) {
    throw bizError('INVALID_INPUT')
  }

  const normalizedResources = input.resources.map(resource => normalizeSmartPackageResource(db, resource))
  const allowedResourceTypes = new Set()
  for (const rawType of rawAllowedResourceTypes) {
    const identity = canonicalResourceIdentity(rawType)
    if (!identity || identity !== rawType || allowedResourceTypes.has(identity)) throw bizError('INVALID_INPUT')
    allowedResourceTypes.add(identity)
  }
  if (allowedResourceTypes.size > 0 && normalizedResources.some(resource => !allowedResourceTypes.has(resource.identity))) {
    throw bizError('RESOURCE_TYPE_NOT_ALLOWED')
  }
  const existingByPath = existingSmartPackageResourcesByPathTx(db, normalizedResources)
  const requestPaths = new Set()
  const requestCandidateIds = new Set()
  const existingReferencesByIndex = new Map()
  for (let resourceIndex = 0; resourceIndex < normalizedResources.length; resourceIndex++) {
    const resource = normalizedResources[resourceIndex]
    let normalizedPath
    try { normalizedPath = normalizePathForComparison(resource.resourcePath) } catch (_) { throw bizError('INVALID_INPUT') }
    if (requestPaths.has(normalizedPath)) throw bizError('AMBIGUOUS_RESOURCE_PATH')
    requestPaths.add(normalizedPath)

    for (const candidateId of resource.candidateIds) {
      if (requestCandidateIds.has(candidateId)) throw bizError('INVALID_INPUT')
      requestCandidateIds.add(candidateId)
    }

    const matches = existingByPath.get(normalizedPath) || []
    const targetTable = identityToTableName(resource.identity)
    if (matches.some(match => match.tableName === targetTable && !match.identity)) {
      throw bizError('AMBIGUOUS_RESOURCE_PATH')
    }
    const compatible = matches.filter(match => match.identity === resource.identity)
    if (compatible.length > 1) throw bizError('AMBIGUOUS_RESOURCE_PATH')
    if (compatible.length === 1) {
      const match = compatible[0]
      if (typeof match.resourceId !== 'string' || match.resource.id !== match.resourceId ||
          canonicalResourceIdentity(match.resource.resourceType) !== resource.identity ||
          normalizePathForComparison(match.resource.resourcePath || match.resource.filePath || '') !== normalizedPath) {
        throw bizError('RESOURCE_TYPE_MISMATCH')
      }
      const actual = resolveAuthoritativeMemberTx(db, resource.identity, match.resourceId)
      checkWrite?.(actual.jsonData, {
        identity: actual.resourceType, confirmedGeneral: confirmedGeneral(resource), directoryProofs,
      })
      if (actual.jsonData.id !== match.resourceId ||
          normalizePathForComparison(actual.jsonData.resourcePath || actual.jsonData.filePath || '') !== normalizedPath) {
        throw bizError('RESOURCE_TYPE_MISMATCH')
      }
      existingReferencesByIndex.set(resourceIndex, {
        resourceId: match.resourceId,
        resourceType: resource.identity,
        pageId: resource.pageId,
      })
    }
  }

  const categoryIdSet = new Set()
  for (const categoryId of categoryIds) {
    if (!validateCategoryId(categoryId) || categoryIdSet.has(categoryId)) throw bizError('INVALID_INPUT')
    categoryIdSet.add(categoryId)
  }

  const metadataByResourceIndex = new Map()
  const packageEntries = []
  const groupPlans = []
  const groupedResourceIndices = new Set()
  for (const rawGroup of rawGroups) {
    if (!isPlainDataRecord(rawGroup) || Reflect.ownKeys(rawGroup).some(key => typeof key !== 'string' || !SMART_PACKAGE_GROUP_KEYS.has(key))) {
      throw bizError('INVALID_INPUT')
    }
    if (!Array.isArray(rawGroup.resourceIndices) || rawGroup.resourceIndices.length === 0 || rawGroup.resourceIndices.length > 5000) {
      throw bizError('INVALID_INPUT')
    }
    const resourceIndices = []
    const localSeen = new Set()
    for (const index of rawGroup.resourceIndices) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= normalizedResources.length ||
          localSeen.has(index) || groupedResourceIndices.has(index)) throw bizError('INVALID_INPUT')
      localSeen.add(index)
      groupedResourceIndices.add(index)
      resourceIndices.push(index)
    }
    const title = smartImportText(rawGroup.title, 240)
    const creatorName = rawGroup.creatorName === undefined ? '' : smartImportText(rawGroup.creatorName, 80, true)
    const displayName = rawGroup.displayName === undefined
      ? smartPackageDisplayName(creatorName, title)
      : smartImportText(rawGroup.displayName, 240)
    const creatorCategoryName = rawGroup.creatorCategoryName === undefined || rawGroup.creatorCategoryName === null || rawGroup.creatorCategoryName === ''
      ? '' : smartImportText(rawGroup.creatorCategoryName, 50)
    const coverPath = rawGroup.coverPath === undefined || rawGroup.coverPath === null || rawGroup.coverPath === ''
      ? '' : smartImportPath(rawGroup.coverPath)
    const mainIndex = rawGroup.mainIndex === undefined || rawGroup.mainIndex === null ? null : rawGroup.mainIndex
    if (mainIndex !== null && (!Number.isSafeInteger(mainIndex) || !localSeen.has(mainIndex))) throw bizError('INVALID_INPUT')
    const coverIndex = rawGroup.coverIndex === undefined || rawGroup.coverIndex === null ? null : rawGroup.coverIndex
    if (coverIndex !== null && (!Number.isSafeInteger(coverIndex) || !localSeen.has(coverIndex) ||
        !['manga', 'singleImage'].includes(normalizedResources[coverIndex].identity))) throw bizError('INVALID_INPUT')

    for (const index of resourceIndices) {
      const prior = metadataByResourceIndex.get(index)
      if (prior && (prior.creatorName !== creatorName || prior.title !== title)) throw bizError('INVALID_INPUT')
      metadataByResourceIndex.set(index, { creatorName, title })
    }
    packageEntries.push({ resourceIndices, title, creatorName, creatorCategoryName, suppressCategory: false, suppressGroup: false })

    if (mainIndex === null) continue
    const mainIdentity = normalizedResources[mainIndex].identity
    if (!MANUAL_MAIN_IDENTITIES.includes(mainIdentity)) throw bizError('ROLE_TYPE_INCOMPATIBLE')
    const ownerPageId = SMART_PACKAGE_PAGE_BY_IDENTITY[mainIdentity]
    const pagePolicy = resolveGroupPagePolicyTx(db, ownerPageId, MANUAL_MAIN_IDENTITIES)
    assertManualMainFitsPageTx(pagePolicy, mainIdentity)
    const orderedIndices = [mainIndex, ...resourceIndices.filter(index => index !== mainIndex)]
    const roles = orderedIndices.map(index => {
      if (index === mainIndex) return 'main'
      if (index === coverIndex) return 'cover'
      return normalizedResources[index].identity === 'video' ? 'alternateVideo' : 'gallery'
    })
    for (let i = 0; i < orderedIndices.length; i++) {
      checkRoleCompatibility(roles[i], normalizedResources[orderedIndices[i]].identity, MANUAL_ROLE_IDENTITY_COMPAT)
    }
    if (mainIdentity === 'manga' && coverPath && !normalizedResources[mainIndex].coverPath) {
      const extension = path.win32.extname(coverPath).toLowerCase() || path.extname(coverPath).toLowerCase()
      if (!SMART_PACKAGE_IMAGE_EXTENSIONS.has(extension)) throw bizError('INVALID_INPUT')
      normalizedResources[mainIndex].coverPath = coverPath
    }
    groupPlans.push({ ownerPageId, orderedIndices, roles, title, creatorName, displayName, resourceIndices, coverIndex })
  }

  const existingGroupMemberForPackage = db.prepare(
    'SELECT id FROM media_group_members WHERE resourceType = ? AND resourceId = ?'
  )
  const skippedCandidateResults = []
  const alreadyGroupedResourceIndices = new Set()
  for (const entry of packageEntries) {
    const existingStates = entry.resourceIndices.map(index => existingReferencesByIndex.has(index))
    const existingCount = existingStates.filter(Boolean).length
    if (existingCount === 0) continue
    entry.suppressCategory = true
    for (const index of entry.resourceIndices) {
      const existing = existingReferencesByIndex.get(index)
      if (existing && existingGroupMemberForPackage.get(existing.resourceType, existing.resourceId)) {
        alreadyGroupedResourceIndices.add(index)
      }
    }
  }

  // Reuse matching rows that are still ungrouped, and keep importing new
  // members. Rows already owned by another group are reported as reused
  // duplicates in resourceResults, but are excluded from this package's new
  // group so their ownership is never transferred.
  for (let index = groupPlans.length - 1; index >= 0; index--) {
    const plan = groupPlans[index]
    const availableIndices = plan.orderedIndices.filter(resourceIndex => !alreadyGroupedResourceIndices.has(resourceIndex))
    if (availableIndices.length === 0) {
      groupPlans.splice(index, 1)
      continue
    }

    let mainIndex = availableIndices.includes(plan.orderedIndices[0]) ? plan.orderedIndices[0] : null
    if (mainIndex === null) {
      for (const identity of ['manga', 'singleImage', 'video', 'games', 'novel']) {
        const candidateMainIndex = availableIndices.find(resourceIndex => normalizedResources[resourceIndex].identity === identity)
        if (candidateMainIndex !== undefined) {
          mainIndex = candidateMainIndex
          break
        }
      }
    }
    if (mainIndex === null || !MANUAL_MAIN_IDENTITIES.includes(normalizedResources[mainIndex].identity)) {
      groupPlans.splice(index, 1)
      continue
    }

    const mainIdentity = normalizedResources[mainIndex].identity
    const ownerPageId = SMART_PACKAGE_PAGE_BY_IDENTITY[mainIdentity]
    const pagePolicy = resolveGroupPagePolicyTx(db, ownerPageId, MANUAL_MAIN_IDENTITIES)
    assertManualMainFitsPageTx(pagePolicy, mainIdentity)
    const orderedIndices = [mainIndex, ...availableIndices.filter(resourceIndex => resourceIndex !== mainIndex)]
    const roles = orderedIndices.map(resourceIndex => {
      if (resourceIndex === mainIndex) return 'main'
      if (resourceIndex === plan.coverIndex) return 'cover'
      return normalizedResources[resourceIndex].identity === 'video' ? 'alternateVideo' : 'gallery'
    })
    for (let roleIndex = 0; roleIndex < orderedIndices.length; roleIndex++) {
      checkRoleCompatibility(roles[roleIndex], normalizedResources[orderedIndices[roleIndex]].identity, MANUAL_ROLE_IDENTITY_COMPAT)
    }
    plan.ownerPageId = ownerPageId
    plan.orderedIndices = orderedIndices
    plan.roles = roles
  }

  const sqlite = require('./sqlite')
  const resourceIdStatements = new Map()
  const createdResources = normalizedResources.map((payload, index) => {
    const metadata = metadataByResourceIndex.get(index) || { creatorName: '', title: '' }
    const existing = existingReferencesByIndex.get(index)
    if (existing) return { ...existing, candidateIds: payload.candidateIds, name: payload.name, reused: true }
    const created = makeSmartPackageResource(db, payload, metadata.creatorName, metadata.title, undefined, resourceIdStatements)
    return {
      resourceType: created.identity,
      resourceId: created.id,
      pageId: created.pageId,
      candidateIds: payload.candidateIds,
      name: payload.name,
      reused: false,
      resource: created.resource,
    }
  })
  const resourceEntries = createdResources.filter(resource => !resource.reused && !resource.skipped).map(resource => ({
    resourceType: resource.resourceType,
    pageId: resource.pageId,
    resource: resource.resource,
  }))
  const categoryRefs = createdResources.filter(resource => !resource.reused && !resource.skipped).map(resource => ({
    resourceType: resource.resourceType,
    resourceId: resource.resourceId,
  }))

  if (groupPlans.length > 0) ensureMediaGroupCreatorColumnTx(db)
  if (resourceEntries.length > 0) {
    const confirmedGeneralResourceIds = new Set(createdResources
      .filter(resource => !resource.reused && !resource.skipped && confirmedGeneral(resource))
      .map(resource => resource.resourceId))
    sqlite.batchAddResourcesToPagesTx(db, resourceEntries, { confirmedGeneralResourceIds, directoryProofs, checkWrite })
  }
  for (const resource of createdResources) {
    if (resource.reused && !resource.skipped) ensureSmartResourcePageIndexTx(db, resource.pageId, resource.resourceType, resource.resourceId)
  }
  for (const item of createdResources) {
    if (item.skipped) continue
    const actual = resolveAuthoritativeMemberTx(db, item.resourceType, item.resourceId)
    if (actual.resourceType !== item.resourceType || actual.jsonData.id !== item.resourceId ||
        identityToTableName(actual.resourceType) !== identityToTableName(item.resourceType)) {
      throw bizError('RESOURCE_TYPE_MISMATCH')
    }
  }

  const now = nowISO()
  const createdGroupIds = []
  let createdGroupMemberCount = 0
  let createdGroupResourceCount = 0
  let createdGroupCompanionCount = 0
  let referencedExistingGroupMemberCount = 0
  if (groupPlans.length > 0) {
    const groupIdExists = db.prepare('SELECT 1 FROM media_groups WHERE id = ?')
    const memberIdExists = db.prepare('SELECT 1 FROM media_group_members WHERE id = ?')
    const existingGroupMember = existingGroupMemberForPackage
    const insertGroup = db.prepare(
      'INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, creatorName, version, createdAt, updatedAt) ' +
      'VALUES (?, ?, ?, ?, ?, 0, ?, ?)'
    )
    const insertMember = db.prepare(
      'INSERT INTO media_group_members (id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    for (const plan of groupPlans) {
      const groupId = uniqueSmartGroupIdTx(db, groupIdExists)
      insertGroup.run(groupId, plan.ownerPageId, plan.ownerPageId + '::smart::' + groupId,
        plan.displayName, plan.creatorName, now, now)
      for (let position = 0; position < plan.orderedIndices.length; position++) {
        const resource = createdResources[plan.orderedIndices[position]]
        if (existingGroupMember.get(resource.resourceType, resource.resourceId)) throw bizError('RESOURCE_ALREADY_GROUPED')
        insertMember.run(uniqueSmartMemberIdTx(db, memberIdExists), groupId, resource.resourceType, resource.resourceId,
          plan.roles[position], position, now, now)
        createdGroupMemberCount++
        if (resource.reused) referencedExistingGroupMemberCount++
        else {
          createdGroupResourceCount++
          if (plan.roles[position] !== 'main') createdGroupCompanionCount++
        }
      }
      createdGroupIds.push(groupId)
    }
  }

  const addedCategoryIds = new Set()
  let categoryMemberCount = 0
  let skippedCategoryMemberCount = 0
  if (categoryIds.length > 0 && categoryRefs.length > 0) {
    const linked = categoryRepository.linkSmartImportMembersTx(db, { categoryIds, members: categoryRefs })
    categoryMemberCount += linked.addedCount
    skippedCategoryMemberCount += linked.skippedCount || 0
    for (const id of linked.changedCategoryIds || []) addedCategoryIds.add(id)
  }
  const createdCreatorCategoryIds = []
  for (const entry of packageEntries) {
    if (!entry.creatorCategoryName || entry.suppressCategory) continue
    const members = entry.resourceIndices.map(index => ({
      resourceType: createdResources[index].resourceType,
      resourceId: createdResources[index].resourceId,
    }))
    const linked = categoryRepository.linkSmartImportMembersTx(db, {
      categoryIds: [], creatorCategoryName: entry.creatorCategoryName, members,
    })
    categoryMemberCount += linked.addedCount
    skippedCategoryMemberCount += linked.skippedCount || 0
    for (const id of linked.changedCategoryIds || []) addedCategoryIds.add(id)
    if (linked.createdCategoryId) createdCreatorCategoryIds.push(linked.createdCategoryId)
  }

  return {
    resourceIds: createdResources.filter(resource => !resource.skipped).map(resource => resource.resourceId),
    groupIds: createdGroupIds,
    createdGroupIds,
    pageIds: [...new Set(createdResources.filter(resource => !resource.skipped).map(resource => resource.pageId))],
    groupPageIds: [...new Set(groupPlans.map(plan => plan.ownerPageId))],
    categoryIds: [...addedCategoryIds],
    createdCreatorCategoryIds,
    categoryCreatedCount: createdCreatorCategoryIds.length,
    resourceCount: createdResources.filter(resource => !resource.skipped).length,
    createdResourceCount: createdResources.filter(resource => !resource.reused && !resource.skipped).length,
    reusedResourceCount: createdResources.filter(resource => resource.reused && !resource.skipped).length,
    createdGroupMemberCount,
    createdGroupResourceCount,
    createdGroupCompanionCount,
    referencedExistingGroupMemberCount,
    groupCount: createdGroupIds.length,
    categoryMemberCount,
    skippedCategoryMemberCount,
    categoryLinkResult: { ok: true, addedCount: categoryMemberCount, skippedCount: skippedCategoryMemberCount },
    resourceResults: createdResources.map(resource => ({
      ...(resource.skipped ? {} : { resourceId: resource.resourceId }),
      resourceType: resource.resourceType,
      resourceName: resource.name,
      candidateIds: resource.candidateIds,
      reused: resource.reused,
      ...(resource.skipped ? { skipped: true } : {}),
    })).filter(resource => !resource.skipped),
    skippedCandidateResults,
    categoryChanged: categoryMemberCount > 0 || createdCreatorCategoryIds.length > 0,
    tagChanged: createdResources.some(resource => !resource.skipped && !resource.reused && resource.resource.tags.length > 0),
  }
}

// ============================================================================
// Public wrapper methods
// ============================================================================

function makePublicWrapper(txFn) {
  return function (input) {
    let db
    try { db = acquireDb() } catch (e) { return fail('DATABASE_ERROR') }
    try {
      const apply = db.transaction(() => txFn(db, input))
      const result = apply.immediate()
      return { ok: true, data: result !== undefined ? result : undefined }
    } catch (err) {
      if (err && err.bizCode) return fail(err.bizCode)
      if (err && err.code === 'SQLITE_BUSY') return fail('DATABASE_BUSY')
      return fail('DATABASE_ERROR')
    } finally {
      if (db?.open) db.close()
    }
  }
}

function createGroup(input) {
  let db
  try { db = acquireDb() } catch (e) { return fail('DATABASE_ERROR') }
  try {
    const apply = db.transaction(() => createGroupTx(db, input))
    const groupId = apply.immediate()
    return { ok: true, data: { groupId } }
  } catch (err) {
    if (err && err.bizCode) return fail(err.bizCode)
    if (err && err.code === 'SQLITE_BUSY') return fail('DATABASE_BUSY')
    return fail('DATABASE_ERROR')
  } finally {
    if (db?.open) db.close()
  }
}

function getGroupById(groupId) {
  let db
  try { db = acquireDb() } catch (e) { return fail('DATABASE_ERROR') }
  try {
    const result = getGroupByIdTx(db, groupId)
    if (!result) return fail('GROUP_NOT_FOUND')
    return { ok: true, data: result }
  } catch (err) {
    if (err && err.bizCode) return fail(err.bizCode)
    return fail('DATABASE_ERROR')
  } finally {
    if (db?.open) db.close()
  }
}

function listGroups(pageId, opts) {
  let db
  try { db = acquireDb() } catch (e) { return fail('DATABASE_ERROR') }
  try {
    const data = listGroupsTx(db, pageId, opts)
    return { ok: true, data }
  } catch (err) {
    if (err && err.bizCode) return fail(err.bizCode)
    return fail('DATABASE_ERROR')
  } finally {
    if (db?.open) db.close()
  }
}

// Additional public wrappers for IPC
const addMember = makePublicWrapper(addMemberTx)
const removeMember = makePublicWrapper(removeMemberTx)
const changeMemberRole = makePublicWrapper(changeMemberRoleTx)
const changeMainResource = makePublicWrapper(changeMainResourceTx)
const mergeGroups = makePublicWrapper(mergeGroupsTx)
const splitGroup = makePublicWrapper(splitGroupTx)
const dissolveGroup = makePublicWrapper(dissolveGroupTx)

// ============================================================================
// ============================================================================
// Fresh resolution — authoritative current-DB reference resolution (23B-02)
// ============================================================================

/**
 * 只用当前数据库事实（不读扫描快照 alreadyGrouped/existingReference/alreadyImported）
 * 解析每个候选成员的权威引用。
 *
 * @param {Array<{candidateId:string, fingerprint:{normalizedRealPath:string}}>} immutableMembers
 * @param {import('better-sqlite3').Database} db
 * @returns {Array<{candidateId:string, matches:Array<{resourceType:string,resourceId:string,tableName:string}>, currentlyGrouped:boolean}>}
 */
function resolveExistingResourcesFresh(immutableMembers, db) {
  if (!Array.isArray(immutableMembers)) return []
  const existingTables = new Set()
  try {
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
    for (const r of rows) existingTables.add(r.name)
  } catch (_) { throw bizError('DATABASE_ERROR') }

  const results = []
  for (const m of immutableMembers) {
    const normalizedPath = m && m.fingerprint ? m.fingerprint.normalizedRealPath : ''
    const matches = []
    for (const tableName of RESOURCE_TABLES) {
      if (!existingTables.has(tableName)) continue
      let rows
      try { rows = db.prepare('SELECT id, jsonData FROM [' + tableName + '] WHERE json_valid(jsonData)=1').all() }
      catch (_) { throw bizError('DATABASE_ERROR') }
      for (const r of rows) {
        let data
        try { data = JSON.parse(r.jsonData) } catch (_) { continue }
        const dbPath = typeof data.resourcePath === 'string' ? data.resourcePath : ''
        if (normalizePathForComparison(dbPath) !== normalizedPath) continue
        const identity = canonicalResourceIdentity(data.resourceType)
        if (!identity || identityToTableName(identity) !== tableName) continue
        matches.push({ resourceType: identity, resourceId: r.id, tableName })
      }
    }
    let currentlyGrouped = false
    if (existingTables.has('media_group_members')) {
      for (const match of matches) {
        try {
          const gm = db.prepare('SELECT id FROM media_group_members WHERE resourceType=? AND resourceId=?').get(match.resourceType, match.resourceId)
          if (gm) { currentlyGrouped = true; break }
        } catch (_) { throw bizError('DATABASE_ERROR') }
      }
    }
    results.push({ candidateId: m ? m.candidateId : '', matches, currentlyGrouped })
  }
  return results
}

/**
 * 提交预准备的重点分组（含缺失 companion 创建、页索引、媒体组创建）。
 * 整个函数由调用方包在 db.transaction() 内；失败则整笔回滚。
 *
 * @param {import('better-sqlite3').Database} db
 * @param {Array<object>} preparedPayloads
 * @param {Array<object>} preparedGroups
 * @param {Array<object>} preparedVerif
 * @param {string} pageId
 */
function commitPreparedDraftImportAndGroupsTx(db, preparedPayloads, preparedGroups, preparedVerif, pageId, options) {
  if (Array.isArray(preparedVerif)) {
    for (let i = 0; i < preparedPayloads.length; i++) {
      const p = preparedPayloads[i]
      if (!p || !p.existingReference) continue
      const auth = resolveAuthoritativeMemberTx(db, p.existingReference.resourceType, p.existingReference.resourceId)
      const dbPath = typeof auth.jsonData.resourcePath === 'string' ? auth.jsonData.resourcePath : ''
      const v = preparedVerif[i]
      if (v && v.fingerprint && normalizePathForComparison(dbPath) !== v.fingerprint.normalizedRealPath) {
        throw bizError('FILE_CHANGED')
      }
      const gm = db.prepare('SELECT id FROM media_group_members WHERE resourceType=? AND resourceId=?').get(auth.resourceType, auth.resourceId)
      if (gm) throw bizError('RESOURCE_ALREADY_GROUPED')
      if (canonicalResourceIdentity(auth.jsonData.resourceType) !== auth.resourceType) {
        throw bizError('RESOURCE_TYPE_MISMATCH')
      }
    }
  }
  return applyPreparedImportTx(db, preparedPayloads, preparedGroups, pageId, options)
}

// Exports
// ============================================================================

module.exports = {
  // Public wrappers
  createGroup, getGroupById, listGroups,
  addMember, removeMember, changeMemberRole, changeMainResource,
  mergeGroups, splitGroup, dissolveGroup,
  // Tx helpers
  createGroupTx, getGroupByIdTx, listGroupsTx, listUngroupedResourcesTx, listPageUngroupedResourcesTx,
  listGroupsGalleryTx, galleryMediaKind, galleryMediaCount, collectGalleryCreatorNames,
  MEDIA_GROUP_GALLERY_PAGE_IDENTITIES,
  addMemberTx, removeMemberTx, changeMemberRoleTx, changeMainResourceTx,
  mergeGroupsTx, splitGroupTx, dissolveGroupTx,
  repairGroupAfterResourceDeletionTx,
  resolveAuthoritativeMemberTx,
  applyPreparedImportTx,
  applySmartPackageImportTx,
  mediaGroupHasCreatorColumnTx,
  ensureMediaGroupCreatorColumnTx,
  resolveExistingResourcesFresh,
  commitPreparedDraftImportAndGroupsTx,
  resolveGroupPagePolicyTx,
  getGroupByResourceTx,
  // Test injection
  __setDbFactory, __resetDbFactory,
  // Constants
  VALID_ROLES, ROLE_IDENTITY_COMPAT,
}
