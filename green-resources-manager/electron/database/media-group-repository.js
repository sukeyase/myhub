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
const MANUAL_MAIN_IDENTITIES = Object.freeze(['video', 'games', 'novel'])
const PREPARED_IMPORT_MAIN_IDENTITIES = Object.freeze(['video'])
const GROUP_MEMBER_IDENTITIES = Object.freeze(['video', 'games', 'novel', 'singleImage', 'manga', 'audio', 'other'])
const MANUAL_MAIN_TYPE_ALIASES = Object.freeze({
  video: Object.freeze(['video', 'videos', 'movie']),
  games: Object.freeze(['games', 'game']),
  novel: Object.freeze(['novel', 'novels']),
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
  main:            new Set(['video', 'games', 'novel']),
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
  'VERSION_CONFLICT',        'CANNOT_SPLIT_SINGLE_MEMBER',
  'DATABASE_BUSY',           'DATABASE_ERROR',
])

const PUBLIC_MESSAGES = {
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
  throw bizError('ROLE_TYPE_INCOMPATIBLE')
}

// ============================================================================
// createGroupTx
// ============================================================================

function createGroupTx(db, { pageId, members, displayName }) {
  const pagePolicy = resolveGroupPagePolicyTx(db, pageId)
  if (!Array.isArray(members) || members.length < 2 || members.length > 200) throw bizError('INVALID_INPUT')

  const mainMembers = members.filter(m => normalizeRole(m.role) === 'main')
  if (mainMembers.length !== 1) throw bizError('INVALID_INPUT')

  const resolved = []
  const seen = new Set()
  for (const m of members) {
    const role = normalizeRole(m.role)
    if (!role) throw bizError('INVALID_ROLE')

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
    'SELECT id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt FROM media_groups WHERE id = ?'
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
  resolveGroupPagePolicyTx(db, pageId)

  const groups = db.prepare(
    `SELECT id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt
     FROM media_groups WHERE pageId = ?
     ORDER BY updatedAt DESC, id ASC LIMIT ? OFFSET ?`
  ).all(pageId, limit, offset)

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

function addMemberTx(db, { groupId, resourceType, resourceId, role, sortOrder, expectedVersion }) {
  if (!groupId) throw bizError('INVALID_INPUT')
  const normRole = normalizeRole(role)
  if (!normRole) throw bizError('INVALID_ROLE')

  optimisticGuardTx(db, groupId, expectedVersion)

  if (normRole === 'main') throw bizError('INVALID_ROLE')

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

function applyPreparedImportTx(db, preparedPayloads, preparedGroups, pageId) {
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
      sqlite.createResourceRowTx(db, em.payload)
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
function commitPreparedDraftImportAndGroupsTx(db, preparedPayloads, preparedGroups, preparedVerif, pageId) {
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
  return applyPreparedImportTx(db, preparedPayloads, preparedGroups, pageId)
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
  addMemberTx, removeMemberTx, changeMemberRoleTx, changeMainResourceTx,
  mergeGroupsTx, splitGroupTx, dissolveGroupTx,
  repairGroupAfterResourceDeletionTx,
  resolveAuthoritativeMemberTx,
  applyPreparedImportTx,
  resolveExistingResourcesFresh,
  commitPreparedDraftImportAndGroupsTx,
  resolveGroupPagePolicyTx,
  getGroupByResourceTx,
  // Test injection
  __setDbFactory, __resetDbFactory,
  // Constants
  VALID_ROLES, ROLE_IDENTITY_COMPAT,
}
