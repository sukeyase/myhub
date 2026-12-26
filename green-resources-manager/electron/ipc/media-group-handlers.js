/**
 * MediaGroup IPC Handlers — Phase 16 Round B (final)
 */
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
// Lazy-load electron to support test environment (vitest mocks)
const repo = require('../database/media-group-repository')
const rootToken = require('../services/root-token')
const scanner = require('../services/group-candidate-scanner')
const { validateSenderFrame } = require('../utils/validate-sender-frame')
const { secureHandle } = require('../utils/ipc-gate')
const { canonicalResourceIdentity, identityToTableName } = require('../database/resource-identity')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { readGroupMembersTx, readGroupGalleryMembersTx } = require('../database/media-group-member-reader')
const { createCategoriesChangedBroadcaster } = require('./category-change-events')
const { registerSmartPackageCommitHandler } = require('./media-group-smart-package-handler')
const sourceToken = require('../services/import-source-token')
const draftSession = require('../services/import-draft-session')
const { createSourcePathEvaluator, evaluateDirectoryTree } = require('../services/library-source-policy')

// 生产接线（一次性）：source 过期 → 级联迁移其子 draft 到 expired tombstone。
// 避免 source-token 与 draft-session 循环依赖；注册一次即可。
let _sourceExpireWired = false
function wireSourceExpireToDraft() {
  if (_sourceExpireWired) return
  _sourceExpireWired = true
  sourceToken.setOnSourceExpire((tokenId) => draftSession.expireBySource(tokenId))
}

// 同步文件级 TOCTOU 复核（beginCommit 之后、事务之前；失败需走 CAS 收尾）。
function syncRecheckFiles(preparedVerif, sessionRootRealPath) {
  for (const v of preparedVerif) {
    let realSync
    try { realSync = fs.realpathSync(v.absolutePath) } catch (_) { return { ok: false, code: 'FILE_CHANGED' } }
    if (scanner.normalizePathForComparison(realSync) !== v.normalizedRealPath) return { ok: false, code: 'FILE_CHANGED' }
    if (!scanner.isPathInsideRoot(sessionRootRealPath, realSync)) return { ok: false, code: 'PATH_OUTSIDE_ROOT' }
    let statSync
    try { statSync = fs.statSync(realSync) } catch (_) { return { ok: false, code: 'FILE_CHANGED' } }
    if (!statSync.isFile()) return { ok: false, code: 'FILE_CHANGED' }
    if (statSync.size !== v.fingerprint.size || statSync.mtimeMs !== v.fingerprint.mtimeMs) return { ok: false, code: 'FILE_CHANGED' }
  }
  return { ok: true }
}

// StorageBinding service — injectable for tests. Production default creates
// the service with the same dependencies as storage-binding-handlers.
let _storageBindingService = null
function __setStorageBindingService(svc) { _storageBindingService = svc }
function getStorageBindingService() {
  if (_storageBindingService) return _storageBindingService
  const { createStorageBindingService } = require('../services/storage-binding-service')
  const { listStorageVolumes, getStorageInfoForPath, normalizeDriveLetter } = require('../services/storage-resolver')
  _storageBindingService = createStorageBindingService({
    listVolumes: listStorageVolumes,
    getPathInfo: getStorageInfoForPath,
    normalizeDriveLetter,
    pathApi: path.win32,
  })
  return _storageBindingService
}

// DB factory (test injection)
let __dbFactory = null
function __setDbFactory(f) { __dbFactory = f }
function __resetDbFactory() { __dbFactory = null }
function openDb() {
  if (__dbFactory) return __dbFactory()
  if ((typeof process !== 'undefined' && (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test'))) throw new Error('TEST_DB_NOT_CONFIGURED')
  const Database = require('better-sqlite3')
  return new Database(require('../database/sqlite').getDatabasePath())
}

// Constants
const SOURCE_OP_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PUBLIC_ERROR_CODES = new Set([
  'INVALID_INPUT','UNAUTHORIZED','INVALID_RESOURCE_TYPE','INVALID_ROLE',
  'GROUP_NOT_FOUND','MEMBER_NOT_FOUND','MAIN_ALREADY_EXISTS','MAIN_REQUIRED',
  'MAIN_CANNOT_BE_REMOVED','ROLE_TYPE_INCOMPATIBLE','RESOURCE_ALREADY_GROUPED',
  'RESOURCE_NOT_FOUND','RESOURCE_TYPE_MISMATCH','VERSION_CONFLICT','GROUP_MEMBER_LIMIT_EXCEEDED',
  'CANNOT_SPLIT_SINGLE_MEMBER','SESSION_NOT_FOUND','CANDIDATE_VALIDATION_FAILED',
  'FILE_CHANGED','PATH_OUTSIDE_ROOT','ROOT_TOKEN_EXPIRED',
  'STORAGE_ENUMERATION_FAILED','GROUP_TOO_SMALL','MAIN_COUNT_INVALID','SOURCE_REVIEW_REQUIRED','SOURCE_PROTECTED','SOURCE_DIRECTORY_LIMIT',
  'DATABASE_BUSY','DATABASE_ERROR',
  'INVALID_PAGE_ID','INVALID_PAGE_RESOURCE_TYPE','PAGE_RESOURCE_POLICY_MISMATCH',
  'RESOURCE_TYPE_NOT_ALLOWED','CATEGORY_NAME_TAKEN','CATEGORY_NOT_FOUND','CUSTOM_ONLY_OPERATION',
  'SOURCE_TOKEN_NOT_FOUND','SOURCE_TOKEN_EXPIRED','SOURCE_TOKEN_REVOKED',
  'SOURCE_TOKEN_KIND_MISMATCH','SOURCE_TOKEN_CAPACITY_EXCEEDED',
  'GROUPING_NOT_SUPPORTED_FOR_PAGE','AMBIGUOUS_RESOURCE_PATH','MAIN_NOT_IMPORTED',
  'DRAFT_SESSION_NOT_FOUND','DRAFT_SESSION_REVOKED','DRAFT_SESSION_EXPIRED',
  'DRAFT_SESSION_CONSUMED','DRAFT_SESSION_FAILED','DRAFT_SESSION_COMMITTING',
  'DRAFT_SESSION_ATTEMPT_STALE','DRAFT_SESSION_CAPACITY_EXCEEDED',
])
const MSG = { INVALID_INPUT:'缺少必填参数或参数不合法',UNAUTHORIZED:'未授权的调用来源',INVALID_RESOURCE_TYPE:'不支持的资源类型',INVALID_ROLE:'无效的成员角色',GROUP_NOT_FOUND:'媒体组不存在',MEMBER_NOT_FOUND:'组成员不存在',MAIN_ALREADY_EXISTS:'该组已有主资源',MAIN_REQUIRED:'该组缺少主资源',MAIN_CANNOT_BE_REMOVED:'不能直接移除主资源',ROLE_TYPE_INCOMPATIBLE:'该角色不适用于此资源类型',RESOURCE_ALREADY_GROUPED:'该资源已属于其他媒体组',RESOURCE_NOT_FOUND:'资源不存在',RESOURCE_TYPE_MISMATCH:'资源类型与目标数据不一致',VERSION_CONFLICT:'媒体组已被其他窗口修改，请刷新后重试',CANNOT_SPLIT_SINGLE_MEMBER:'只有1个成员的组无法拆分',SESSION_NOT_FOUND:'扫描会话不存在或已过期',CANDIDATE_VALIDATION_FAILED:'候选组验证失败',FILE_CHANGED:'文件已被修改或删除',PATH_OUTSIDE_ROOT:'路径不在扫描根目录内',ROOT_TOKEN_EXPIRED:'目录授权已过期',STORAGE_ENUMERATION_FAILED:'存储枚举失败',GROUP_TOO_SMALL:'候选组至少需要2个成员',MAIN_COUNT_INVALID:'每组恰好需要一个主资源',DATABASE_BUSY:'数据库忙，请稍后重试',DATABASE_ERROR:'操作失败，请稍后重试',INVALID_PAGE_ID:'不支持的页面',INVALID_PAGE_RESOURCE_TYPE:'不支持的资源类型',PAGE_RESOURCE_POLICY_MISMATCH:'页面与资源类型不匹配',SOURCE_TOKEN_NOT_FOUND:'导入来源不存在',SOURCE_TOKEN_EXPIRED:'导入来源已过期，请重新选择',SOURCE_TOKEN_REVOKED:'导入来源已取消',SOURCE_TOKEN_KIND_MISMATCH:'来源类型不匹配',SOURCE_TOKEN_CAPACITY_EXCEEDED:'当前打开的导入流程过多，请关闭其他导入流程后重试',GROUPING_NOT_SUPPORTED_FOR_PAGE:'该页面不支持资源分组',AMBIGUOUS_RESOURCE_PATH:'同一路径存在多个资源，无法确定引用',MAIN_NOT_IMPORTED:'主资源尚未导入',DRAFT_SESSION_NOT_FOUND:'会话不存在，请重新开始导入',DRAFT_SESSION_REVOKED:'导入已取消，请重新开始',DRAFT_SESSION_EXPIRED:'会话已过期，请重新扫描',DRAFT_SESSION_CONSUMED:'已导入完成，不能重复提交',DRAFT_SESSION_FAILED:'上次导入失败，请重新开始',DRAFT_SESSION_COMMITTING:'正在提交，请稍候',DRAFT_SESSION_ATTEMPT_STALE:'导入已更新，请重新确认',DRAFT_SESSION_CAPACITY_EXCEEDED:'当前导入会话过多，请关闭其他导入流程后重试' }
MSG.GROUP_MEMBER_LIMIT_EXCEEDED = '组成员超过读取上限'
MSG.SOURCE_REVIEW_REQUIRED = '所选来源需要审核'
MSG.SOURCE_PROTECTED = '所选来源受保护'
MSG.SOURCE_DIRECTORY_LIMIT = '该目录包含的项目过多，请分批导入或选择子目录。'
MSG.RESOURCE_TYPE_NOT_ALLOWED = '当前分类不允许此资源类型'
MSG.CATEGORY_NAME_TAKEN = '此名称已被系统分类使用'
MSG.CATEGORY_NOT_FOUND = '自定义分类不存在'
MSG.CUSTOM_ONLY_OPERATION = '该操作只适用于自定义分类'

function unauthorized() { return { ok: false, code: 'UNAUTHORIZED', message: MSG.UNAUTHORIZED } }
function fail(code) { const c = PUBLIC_ERROR_CODES.has(code) ? code : 'DATABASE_ERROR'; return { ok: false, code: c, message: MSG[c] } }

/**
 * Map a caught error to a public-safe failure response.
 * Priority: SQLITE_BUSY → DATABASE_BUSY; known bizCode → pass through;
 * everything else → DATABASE_ERROR.
 * Never leaks err.message, SQL, absolute paths, or stack traces.
 */
function mapPublicError(err) {
  if (err && err.code === 'SQLITE_BUSY') return fail('DATABASE_BUSY')
  if (err && err.bizCode && PUBLIC_ERROR_CODES.has(err.bizCode)) return fail(err.bizCode)
  return fail('DATABASE_ERROR')
}

const MEDIA_GROUP_READ_INPUT_KEYS = new Set(['groupId', 'expectedVersion'])
const MEDIA_GROUP_READ_MEMBER_CODES = new Set([
  'INVALID_RESOURCE_TYPE',
  'RESOURCE_NOT_FOUND',
  'INVALID_RESOURCE_PAYLOAD',
  'RESOURCE_TYPE_MISMATCH',
  'RESOURCE_ID_MISMATCH',
])

function validateMediaGroupReadMembersInput(input) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null
    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) return null

    const keys = Reflect.ownKeys(input)
    if (keys.length !== MEDIA_GROUP_READ_INPUT_KEYS.size ||
        !keys.every(key => typeof key === 'string' && MEDIA_GROUP_READ_INPUT_KEYS.has(key))) return null

    const groupIdDescriptor = Object.getOwnPropertyDescriptor(input, 'groupId')
    const versionDescriptor = Object.getOwnPropertyDescriptor(input, 'expectedVersion')
    if (!groupIdDescriptor || !Object.prototype.hasOwnProperty.call(groupIdDescriptor, 'value') ||
        groupIdDescriptor.enumerable !== true ||
        groupIdDescriptor.configurable !== true ||
        groupIdDescriptor.writable !== true ||
        !versionDescriptor || !Object.prototype.hasOwnProperty.call(versionDescriptor, 'value') ||
        versionDescriptor.enumerable !== true ||
        versionDescriptor.configurable !== true ||
        versionDescriptor.writable !== true) return null

    const groupId = groupIdDescriptor.value
    const expectedVersion = versionDescriptor.value
    if (typeof groupId !== 'string' || groupId.length === 0 || groupId.length > 256) return null
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return null
    return { groupId, expectedVersion }
  } catch (_) {
    return null
  }
}

function readOwnDataString(object, key) {
  try {
    if (!object || typeof object !== 'object' || Array.isArray(object)) return ''
    const descriptor = Object.getOwnPropertyDescriptor(object, key)
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) return ''
    if (typeof descriptor.value === 'string') return descriptor.value
    const nested = descriptor.value
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) return ''
    const valueDescriptor = Object.getOwnPropertyDescriptor(nested, 'value')
    return valueDescriptor && Object.prototype.hasOwnProperty.call(valueDescriptor, 'value') &&
      typeof valueDescriptor.value === 'string'
      ? valueDescriptor.value
      : ''
  } catch (_) {
    return ''
  }
}

function mediaGroupReadFormat(resource) {
  const resourcePath = readOwnDataString(resource, 'resourcePath')
  const filename = resourcePath.slice(Math.max(resourcePath.lastIndexOf('/'), resourcePath.lastIndexOf('\\')) + 1)
  const dot = filename.lastIndexOf('.')
  if (dot <= 0 || dot === filename.length - 1) return ''
  const extension = filename.slice(dot + 1)
  return /^[A-Za-z0-9]+$/.test(extension) ? extension.toUpperCase() : ''
}

function projectMediaGroupReadMember(member) {
  if (!member || typeof member !== 'object' || Array.isArray(member) ||
      typeof member.memberId !== 'string' ||
      typeof member.resourceType !== 'string' ||
      typeof member.resourceId !== 'string' ||
      typeof member.role !== 'string' ||
      !Number.isSafeInteger(member.sortOrder)) {
    throw new Error('Invalid media group member projection')
  }

  const base = {
    memberId: member.memberId,
    resourceType: member.resourceType,
    resourceId: member.resourceId,
    role: member.role,
    sortOrder: member.sortOrder,
  }

  if (member.status === 'ready') {
    return {
      ...base,
      status: 'ready',
      name: readOwnDataString(member.resource, 'name'),
      format: mediaGroupReadFormat(member.resource),
    }
  }

  if ((member.status === 'missing' || member.status === 'invalid') &&
      MEDIA_GROUP_READ_MEMBER_CODES.has(member.code)) {
    return { ...base, status: member.status, code: member.code }
  }

  throw new Error('Invalid media group member status')
}

function validateSourceOpId(opId) { return typeof opId === 'string' && opId.length === 36 && SOURCE_OP_ID_RE.test(opId) }

// Validate limit (1..200) and offset (>=0) for list endpoints. Returns null on success or error code.
function validatePagination(input) {
  if (input && 'limit' in input) {
    if (typeof input.limit !== 'number' || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 200) return 'INVALID_INPUT'
  }
  if (input && 'offset' in input) {
    if (typeof input.offset !== 'number' || !Number.isInteger(input.offset) || input.offset < 0) return 'INVALID_INPUT'
  }
  return null
}
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }
function str(v) { return typeof v === 'string' ? v : '' }

const FORBIDDEN_FIELDS = ['absolutePath','rootPath','resourceType','resourceId','tableName','storageBinding','fingerprint','groupId','existingResourceId','existingReference','normalizedRealPath','originalRealPath']
function rejectForbidden(obj, label) {
  if (!obj || typeof obj !== 'object') return
  if (Array.isArray(obj)) { for (const item of obj) rejectForbidden(item, `${label}[]`); return }
  for (const key of Object.keys(obj)) { if (FORBIDDEN_FIELDS.includes(key)) throw new Error('INVALID_INPUT'); rejectForbidden(obj[key], `${label}.${key}`) }
}

// Broadcast
let broadcastSeq = 0; let _getAllWindows = null
function setGetAllWindows(fn) { _getAllWindows = fn }
function getBroadcastWindows() {
  if (_getAllWindows) return _getAllWindows()
  try { return require('electron').BrowserWindow.getAllWindows() } catch (_) { return [] }
}
function broadcast(payload) {
  const wins = getBroadcastWindows()
  for (const w of wins) { if (w.isDestroyed()) continue; try { w.webContents.send('media-groups-changed', payload) } catch (_) {} }
}
function doBroadcast(ct, pageId, groupId, aids, sourceOpId) {
  ++broadcastSeq
  broadcast({ changeType: ct, pageId: pageId || '', groupId: groupId || undefined, affectedGroupIds: (aids && aids.length <= 200) ? aids : [], invalidateScope: (aids && aids.length > 200) ? 'page' : 'groups', sourceOpId, seq: broadcastSeq })
}

function publishSmartImportCommitted(result, sourceOpId) {
  if (!result || typeof result !== 'object') return
  const groupIds = Array.isArray(result.createdGroupIds)
    ? result.createdGroupIds.filter(id => typeof id === 'string')
    : Array.isArray(result.groupIds) ? result.groupIds.filter(id => typeof id === 'string') : []
  const pageIds = new Set([
    ...(Array.isArray(result.groupPageIds) ? result.groupPageIds : []),
    ...(Array.isArray(result.pageIds) ? result.pageIds : []),
  ].filter(pageId => typeof pageId === 'string' && pageId))
  const opId = validateSourceOpId(sourceOpId) ? sourceOpId : crypto.randomUUID()
  for (const pageId of pageIds) doBroadcast('members-changed', pageId, undefined, groupIds, opId)

  if (result.categoryChanged || result.categoryLinkResult?.addedCount > 0) {
    const broadcastCategoryChange = createCategoriesChangedBroadcaster(getBroadcastWindows)
    const created = new Set(Array.isArray(result.createdCreatorCategoryIds)
      ? result.createdCreatorCategoryIds.filter(id => typeof id === 'string') : [])
    for (const id of created) broadcastCategoryChange('create', id)
    const changed = Array.isArray(result.categoryIds) ? result.categoryIds.filter(id => typeof id === 'string') : []
    for (const id of changed) if (!created.has(id)) broadcastCategoryChange('members', id)
    if (result.categoryChanged && created.size === 0 && changed.length === 0) broadcastCategoryChange('members')
  }
  if (result.tagChanged) createCategoriesChangedBroadcaster(getBroadcastWindows)('tags')
}

function validateGalleryListInput(input) {
  try {
    if (!isPlainObject(input)) return null
    const keys = Reflect.ownKeys(input)
    const allowed = new Set(['limit', 'offset', 'memberPageId'])
    if (keys.some(key => typeof key !== 'string' || !allowed.has(key))) return null
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(input, key)
      if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') || descriptor.enumerable !== true) return null
    }
    const limit = input.limit === undefined ? 24 : input.limit
    const offset = input.offset === undefined ? 0 : input.offset
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0) return null
    if (input.memberPageId !== undefined && !['images', 'single-image', 'videos'].includes(input.memberPageId)) return null
    return { limit, offset, ...(input.memberPageId === undefined ? {} : { memberPageId: input.memberPageId }) }
  } catch (_) { return null }
}

function validateGalleryReadInput(input) {
  try {
    if (!isPlainObject(input)) return null
    const keys = Reflect.ownKeys(input)
    const allowed = new Set(['groupId', 'expectedVersion', 'offset', 'limit'])
    if (keys.length !== allowed.size || keys.some(key => typeof key !== 'string' || !allowed.has(key))) return null
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(input, key)
      if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') || descriptor.enumerable !== true) return null
    }
    if (typeof input.groupId !== 'string' || input.groupId.length < 1 || input.groupId.length > 256 ||
        !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 ||
        !Number.isSafeInteger(input.offset) || input.offset < 0 ||
        !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 1000) return null
    return { groupId: input.groupId, expectedVersion: input.expectedVersion, offset: input.offset, limit: input.limit }
  } catch (_) { return null }
}

async function resolveGalleryAvailability(snapshot, storageBindingService) {
  if (!snapshot || !Array.isArray(snapshot.members) || !storageBindingService ||
      typeof storageBindingService.resolveResourcePath !== 'function') return snapshot
  const work = snapshot.members.filter(member => member && member.resource &&
    typeof member.resource.resourcePath === 'string' && member.resource.resourcePath)
  let cursor = 0
  const workerCount = Math.min(8, work.length)
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (cursor < work.length) {
      const member = work[cursor++]
      const resource = member.resource
      try {
        const result = await storageBindingService.resolveResourcePath(
          resource.storageBinding || null,
          resource.resourcePath,
          resource.resourceType === 'website',
          { recommendBinding: false, useFreshSnapshot: false },
        )
        if (!result || !result.success) continue
        if (result.status === 'AVAILABLE') {
          member.availability = 'available'
          if (typeof result.resolvedPath === 'string' && result.resolvedPath &&
              !/[\u0000-\u001f\u007f-\u009f]/.test(result.resolvedPath)) {
            resource.resolvedPath = result.resolvedPath
          }
        } else if (result.status === 'RESOURCE_NOT_FOUND') {
          member.availability = 'missing'
        } else if (result.status === 'DRIVE_NOT_CONNECTED') {
          member.availability = 'drive-offline'
        }
      } catch (_) {
        // Availability is advisory; guarded open/play still resolves before acting.
      }
    }
  }))
  return snapshot
}

function deleteMixedPackageManifestsBySender(senderId) {
  try {
    const mixedPackageScanner = require('../services/mixed-package-scanner')
    if (typeof mixedPackageScanner.deleteBySender === 'function') mixedPackageScanner.deleteBySender(senderId)
  } catch (_) { /* Import service may be unavailable during isolated legacy tests. */ }
}
/** 记录内部一致性错误（脱敏；不泄露 token/路径/堆栈）。 */
function logInternalConsistencyError(where, token, code) {
  // 仅记录脱敏信息：位置 + 稳定错误码；不记录原始 token 或路径。
  console.warn('[media-group] internal consistency', typeof where === 'string' ? where : 'unknown', typeof code === 'string' ? code : '')
}

// ============================================================================
// 23B-02 — 受信批量导入分组确认：纯形状 / 权威 session 校验 / 受信准备
// ============================================================================

/**
 * 纯 renderer 输入形状校验（不触碰 session，不校验归属/角色兼容）。
 * 只校验：confirmed 非空、groupCandidateId/candidateId/role 字面量与长度、
 * 组内不重复、跨组 candidateId 不重复、displayName 长度。
 */
function validateConfirmInputShape(confirmed) {
  if (!Array.isArray(confirmed) || confirmed.length === 0 || confirmed.length > 100) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  const gidSet = new Set()
  for (const cg of confirmed) {
    if (typeof cg.groupCandidateId !== 'string' || !cg.groupCandidateId || cg.groupCandidateId.length > 128) return { ok: false, code: 'INVALID_INPUT' }
    if (gidSet.has(cg.groupCandidateId)) return { ok: false, code: 'INVALID_INPUT' }
    gidSet.add(cg.groupCandidateId)
    if (!Array.isArray(cg.members) || cg.members.length === 0 || cg.members.length > 200) return { ok: false, code: 'INVALID_INPUT' }
    if (cg.displayName !== undefined && (typeof cg.displayName !== 'string' || cg.displayName.length > 256)) return { ok: false, code: 'INVALID_INPUT' }
    const cidInGroup = new Set()
    for (const m of cg.members) {
      if (typeof m.candidateId !== 'string' || !m.candidateId || m.candidateId.length > 128) return { ok: false, code: 'INVALID_INPUT' }
      if (cidInGroup.has(m.candidateId)) return { ok: false, code: 'INVALID_INPUT' }
      cidInGroup.add(m.candidateId)
      if (typeof m.role !== 'string' || !m.role || m.role.length > 64) return { ok: false, code: 'INVALID_INPUT' }
    }
  }
  const cidAcross = new Map()
  for (const cg of confirmed) {
    for (const m of cg.members) {
      if (cidAcross.has(m.candidateId)) {
        return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED', failures: [{ candidateId: m.candidateId, code: 'RESOURCE_ALREADY_GROUPED' }] }
      }
      cidAcross.set(m.candidateId, cg.groupCandidateId)
    }
  }
  return { ok: true }
}

/**
 * 基于权威 session 的成员/角色校验（必须有 session 参数）。
 * 只用 intM.detectedResourceType 判定角色兼容；不使用扫描快照 alreadyGrouped/existingReference/alreadyImported。
 */
function validateConfirmAgainstSession(session, confirmed) {
  const failures = []
  const resolved = []
  for (const cg of confirmed) {
    const intGroup = session.internalGroups.find(g => g.groupCandidateId === cg.groupCandidateId)
    if (!intGroup) { for (const m of cg.members) failures.push({ candidateId: m.candidateId, code: 'SESSION_NOT_FOUND' }); continue }
    const seenInGroup = new Set()
    let mainCount = 0
    const memberRefs = []
    for (const m of cg.members) {
      const intM = intGroup.members.find(x => x.candidateId === m.candidateId)
      if (!intM) { failures.push({ candidateId: m.candidateId, code: 'CANDIDATE_VALIDATION_FAILED' }); continue }
      if (seenInGroup.has(m.candidateId)) { failures.push({ candidateId: m.candidateId, code: 'CANDIDATE_VALIDATION_FAILED' }); continue }
      seenInGroup.add(m.candidateId)
      if (!repo.VALID_ROLES.has(m.role)) { failures.push({ candidateId: m.candidateId, code: 'INVALID_ROLE' }); continue }
      const compat = repo.ROLE_IDENTITY_COMPAT[m.role]
      if (!compat || !compat.has(intM.detectedResourceType)) { failures.push({ candidateId: m.candidateId, code: 'ROLE_TYPE_INCOMPATIBLE' }); continue }
      if (m.role === 'main') mainCount++
      memberRefs.push(intM)
    }
    if (memberRefs.length < 2) { for (const m of cg.members) failures.push({ candidateId: m.candidateId, code: 'GROUP_TOO_SMALL' }); continue }
    if (mainCount !== 1) { for (const m of cg.members) failures.push({ candidateId: m.candidateId, code: 'MAIN_COUNT_INVALID' }); continue }
    resolved.push({ groupCandidateId: cg.groupCandidateId, members: memberRefs })
  }
  if (failures.length > 0) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED', failures }
  return { ok: true, resolved }
}


/**
 * 受信准备：fresh resolution + 文件 TOCTOU + 缺失 companion StorageBinding。
 * 事务外（零写库）；任一成员失败即返回，绝不打开写事务。
 * @returns
 *   { ok:true, preparedPayloads, preparedGroups, preparedVerif, createdCompanionCount, referencedExistingCount }
 *   | { ok:false, code, failures }
 */
async function prepareDraftCompanionResources(session, confirmed, storageBindingService) {
  const failures = []
  const preparedPayloads = []
  const preparedGroups = []
  const preparedVerif = []
  let createdCompanionCount = 0
  let referencedExistingCount = 0

  const memberByCandidateId = new Map()
  for (const cg of session.internalGroups) {
    for (const m of cg.members) {
      memberByCandidateId.set(m.candidateId, m)
    }
  }
  const immutableMembers = []
  for (const cg of confirmed) {
    for (const m of cg.members) {
      const intM = memberByCandidateId.get(m.candidateId)
      if (intM) immutableMembers.push({ candidateId: intM.candidateId, fingerprint: intM.fingerprint });
    }
  }

  // Fresh resolution（只读当前数据库，不读扫描快照）
  const freshByCandidate = new Map()
  let readDb;
  try { readDb = openDb() } catch (_) { return { ok: false, code: 'DATABASE_ERROR', failures } }
  try {
    if (!sourceToken.matchesLibraryDatabase(session.librarySession, readDb.name)) {
      return { ok: false, code: 'DRAFT_SESSION_REVOKED', failures }
    }
    const fresh = repo.resolveExistingResourcesFresh(immutableMembers, readDb)
    for (const f of fresh) freshByCandidate.set(f.candidateId, f);
  } catch (_) { return { ok: false, code: 'DATABASE_ERROR', failures } } finally { if (readDb && readDb.open) readDb.close() }

  for (const cg of confirmed) {
    if (!sourceToken.isLibrarySessionCurrent(session.librarySession)) {
      return { ok: false, code: 'DRAFT_SESSION_REVOKED', failures }
    }
    const intGroup = session.internalGroups.find(g => g.groupCandidateId === cg.groupCandidateId)
    if (!intGroup) { for (const m of cg.members) failures.push({ candidateId: m.candidateId, code: 'SESSION_NOT_FOUND' }); continue }
    const indices = [];
    for (const sm of cg.members) {
      const m = sm;
      const intM = intGroup.members.find(x => x.candidateId === m.candidateId);
      if (!intM) { failures.push({ candidateId: m.candidateId, code: 'CANDIDATE_VALIDATION_FAILED' }); continue }
      const fresh = freshByCandidate.get(intM.candidateId) || { matches: [], currentlyGrouped: false };
      const matches = fresh.matches;
      const currentlyGrouped = fresh.currentlyGrouped;
      if (currentlyGrouped) { failures.push({ candidateId: m.candidateId, code: 'RESOURCE_ALREADY_GROUPED' }); continue }
      if (matches.length > 1) { failures.push({ candidateId: m.candidateId, code: 'AMBIGUOUS_RESOURCE_PATH' }); continue }

      let realPath;
      try { realPath = await fs.promises.realpath(intM.absolutePath) } catch (_) { failures.push({ candidateId: m.candidateId, code: 'FILE_CHANGED' }); continue }
      if (!scanner.isPathInsideRoot(session.rootRealPath, realPath)) { failures.push({ candidateId: m.candidateId, code: 'PATH_OUTSIDE_ROOT' }); continue }
      if (scanner.normalizePathForComparison(realPath) !== intM.fingerprint.normalizedRealPath) { failures.push({ candidateId: m.candidateId, code: 'FILE_CHANGED' }); continue }
      let stat;
      try { stat = await fs.promises.stat(realPath) } catch (_) { failures.push({ candidateId: m.candidateId, code: 'FILE_CHANGED' }); continue }
      if (!stat.isFile()) { failures.push({ candidateId: m.candidateId, code: 'FILE_CHANGED' }); continue }
      if (stat.size !== intM.fingerprint.size || stat.mtimeMs !== intM.fingerprint.mtimeMs) { failures.push({ candidateId: m.candidateId, code: 'FILE_CHANGED' }); continue }

      const role = m.role;
      if (matches.length === 0) {
        if (role === 'main') { failures.push({ candidateId: m.candidateId, code: 'MAIN_NOT_IMPORTED' }); continue }
        // Branch A：缺失 companion → 主进程派生 identity/tableName/resourceId/路径/StorageBinding
        let binding = null;
        try {
          const br = await storageBindingService.createStorageBinding(realPath);
          if (!br.success) { failures.push({ candidateId: m.candidateId, code: 'STORAGE_ENUMERATION_FAILED' }); continue }
          binding = br.data.binding;
        } catch (_) { failures.push({ candidateId: m.candidateId, code: 'STORAGE_ENUMERATION_FAILED' }); continue }
        const idx = preparedPayloads.length;
        preparedPayloads.push({
          resourceType: intM.detectedResourceType,
          resourceId: crypto.randomUUID(),
          tableName: identityToTableName(intM.detectedResourceType),
          name: path.basename(intM.absolutePath, intM.extension), resourcePath: realPath,
          storageBinding: binding, role, tags: [], existingReference: undefined,
        });
        preparedVerif.push({ candidateId: m.candidateId, absolutePath: intM.absolutePath, normalizedRealPath: intM.fingerprint.normalizedRealPath, fingerprint: Object.assign({}, intM.fingerprint), existingReference: null });
        indices.push(idx);
        createdCompanionCount += 1;
      } else {
        // matches === 1：引用当前权威资源（不重复创建）
        const match = matches[0];
        const compat = repo.ROLE_IDENTITY_COMPAT[role];
        if (!compat || !compat.has(match.resourceType)) { failures.push({ candidateId: m.candidateId, code: 'ROLE_TYPE_INCOMPATIBLE' }); continue }
        const idx = preparedPayloads.length;
        preparedPayloads.push({
          resourceType: match.resourceType, resourceId: match.resourceId, tableName: match.tableName,
          name: path.basename(intM.absolutePath, intM.extension), resourcePath: realPath,
          storageBinding: null, role, tags: [],
          existingReference: { resourceType: match.resourceType, resourceId: match.resourceId },
        });
        preparedVerif.push({ candidateId: m.candidateId, absolutePath: intM.absolutePath, normalizedRealPath: intM.fingerprint.normalizedRealPath, fingerprint: Object.assign({}, intM.fingerprint), existingReference: { resourceType: match.resourceType, resourceId: match.resourceId } });
        indices.push(idx);
        referencedExistingCount += 1;
      }
    }
    if (indices.length >= 2) {
      preparedGroups.push({ groupId: undefined, displayName: cg.displayName || intGroup.displayName, canonicalGroupKey: intGroup.canonicalGroupKey, memberPayloadIndices: indices });
    }
  }

  if (failures.length > 0) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED', failures }
  if (preparedGroups.length === 0) return { ok: false, code: 'GROUP_TOO_SMALL', failures }
  return { ok: true, preparedPayloads, preparedGroups, preparedVerif, createdCompanionCount, referencedExistingCount };
}

function registerMediaGroupIpcHandlers(ipcMain, lifecycleCallbacks, { loadSourceRules } = {}) {
  const legacyRootSessions = new WeakMap()
  async function groupSourcePolicy(rootPath, librarySession) {
    if (!loadSourceRules) return undefined
    try {
      if (!sourceToken.isLibrarySessionCurrent(librarySession)) return { traversable: false }
      const evaluateSource = createSourcePathEvaluator(await loadSourceRules())
      if (!sourceToken.isLibrarySessionCurrent(librarySession)) return { traversable: false }
      let visited = 0
      const evaluated = await evaluateDirectoryTree(rootPath, evaluateSource, () => {
        if (++visited % 128 === 0 && !sourceToken.isLibrarySessionCurrent(librarySession)) throw new Error('SOURCE_TOKEN_REVOKED')
      })
      return sourceToken.isLibrarySessionCurrent(librarySession) ? evaluated : { traversable: false }
    } catch {
      return { traversable: false }
    }
  }

  const toRatedGroup = (group, policy) => {
    const candidate = scanner.toRendererCandidate(group)
    if (!policy) return candidate
    return {
      ...candidate,
      contentRating: policy.contentRating,
      members: candidate.members.map(member => ({ ...member, contentRating: policy.contentRating })),
    }
  }
  wireSourceExpireToDraft()
  registerSmartPackageCommitHandler(ipcMain, {
    validateSenderFrame,
    openDb,
    getStorageBindingService,
    fail,
    mapPublicError,
    publishSmartImportCommitted,
    repo,
  })
  // 1. media-group-create
  secureHandle(ipcMain, 'media-group-create', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !input.pageId || !Array.isArray(input.members) || !validateSourceOpId(input.sourceOpId)) return fail('INVALID_INPUT')
    const r = repo.createGroup(input)
    if (r.ok) doBroadcast('create', input.pageId, r.data.groupId, [r.data.groupId], input.sourceOpId)
    return r
  })

  // 2-3. get / list
  secureHandle(ipcMain, 'media-group-get', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || typeof input.groupId !== 'string') return fail('INVALID_INPUT')
    return repo.getGroupById(input.groupId)
  })
  secureHandle(ipcMain, 'media-group-list', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !str(input.pageId)) return fail('INVALID_INPUT')
    const pagErr = validatePagination(input)
    if (pagErr) return fail(pagErr)
    const limit = input.limit ?? 24
    const offset = input.offset ?? 0
    return repo.listGroups(input.pageId, { limit, offset })
  })

  secureHandle(ipcMain, 'media-group-list-gallery', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    const normalized = validateGalleryListInput(input)
    if (!normalized) return fail('INVALID_INPUT')
    let db
    try { db = openDb() } catch (err) { return mapPublicError(err) }
    let response
    let closeFailure
    try {
      const data = repo.listGroupsGalleryTx(db, normalized)
      response = data && Array.isArray(data.groups) && Number.isSafeInteger(data.total)
        ? { ok: true, data }
        : fail('DATABASE_ERROR')
    } catch (err) {
      response = mapPublicError(err)
    } finally {
      try { if (db && db.open) db.close() } catch (err) { closeFailure = err }
    }
    return closeFailure ? mapPublicError(closeFailure) : response
  })

  // 4. media-group-list-ungrouped
  secureHandle(ipcMain, 'media-group-list-ungrouped', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !str(input.pageId)) return fail('INVALID_INPUT')
    if (input.scope !== undefined && input.scope !== 'page') return fail('INVALID_INPUT')
    const pagErr = validatePagination(input)
    if (pagErr) return fail(pagErr)
    const limit = input.limit ?? 24
    const offset = input.offset ?? 0
    let db; try { db = openDb() } catch (err) { return mapPublicError(err) }
    try {
      if (input.scope === 'page') {
        const page = repo.listPageUngroupedResourcesTx(db, input.pageId, { limit, offset })
        return { ok: true, data: page.data, total: page.total }
      }
      return { ok: true, data: repo.listUngroupedResourcesTx(db, input.pageId, { limit, offset }) }
    }
    catch (err) { return mapPublicError(err) }
    finally { if (db&&db.open) db.close() }
  })

  // 5-11: CRUD
  const crudSpecs = [
    ['add-member', (input) => repo.addMember(input), 'members-changed', (input) => [input.groupId]],
    ['remove-member', (input) => repo.removeMember(input), 'members-changed', (input) => [input.groupId]],
    ['change-role', (input) => repo.changeMemberRole(input), 'update', (input) => [input.groupId]],
    ['change-main', (input) => repo.changeMainResource(input), 'update', (input) => [input.groupId]],
    ['merge', (input) => repo.mergeGroups(input), 'update', (input) => [input.targetGroupId, ...(input.sourceGroupIds||[])]],
    ['split', (input) => repo.splitGroup(input), 'update', (input) => [input.groupId].concat(input.expectedNewGroupId ? [input.expectedNewGroupId] : [])],
    ['dissolve', (input) => repo.dissolveGroup(input), 'delete', (input) => [input.groupId]],
  ]
  for (const [name, fn, ct, aidsFn] of crudSpecs) {
    secureHandle(ipcMain, `media-group-${name}`, async (event, input) => {
      if (!validateSenderFrame(event)) return unauthorized()
      if (!isPlainObject(input) || !validateSourceOpId(input.sourceOpId)) return fail('INVALID_INPUT')
      if (typeof input.expectedVersion !== 'number' && name !== 'merge') return fail('INVALID_INPUT')
      if (name === 'merge' && (!isPlainObject(input.expectedVersions) || !Array.isArray(input.sourceGroupIds) || !input.sourceGroupIds.length)) return fail('INVALID_INPUT')

      // Read pageId before dissolve deletes the group
      let realPageId = ''
      if (name === 'dissolve') {
        try { const g = repo.getGroupById(input.groupId); if (g.ok && g.data) realPageId = g.data.pageId } catch (_) {}
      }

      const r = fn(input)
      if (r.ok) {
        if (!realPageId) {
          let gid = input.groupId || input.targetGroupId
          if (r.data && r.data.newGroupId && name === 'split') gid = r.data.newGroupId
          try { const g = repo.getGroupById(gid); if (g.ok && g.data) realPageId = g.data.pageId } catch (_) {}
        }
        let aids = aidsFn(input)
        if (name === 'split' && r.data && r.data.newGroupId) aids = [input.groupId, r.data.newGroupId]
        doBroadcast(ct, realPageId, input.groupId || input.targetGroupId, aids, input.sourceOpId)
      }
      return r
    })
  }

  // 12. media-group-select-scan-root（success 信封，未授权沿用 success:false 契约）
  secureHandle(ipcMain, 'media-group-select-scan-root', async (event) => {
    if (!validateSenderFrame(event)) return unauthorized()
    const senderId = event.sender.id
    const librarySession = sourceToken.captureLibrarySession()
    if (!librarySession) return { success: false, code: 'ROOT_TOKEN_EXPIRED', error: '目录授权已失效' }
    let mw = null; let dialog; try { const e = require('electron'); dialog = e.dialog; mw = e.BrowserWindow.getAllWindows().find(w => !w.isDestroyed()) } catch (_) {}
    if (!dialog) return { success: false, error: '对话框不可用' }
    const result = await dialog.showOpenDialog(mw, { title: '选择扫描根目录', properties: ['openDirectory'] })
    if (result.canceled || !result.filePaths.length) return { success: false, error: '未选择目录' }
    if (!sourceToken.isLibrarySessionCurrent(librarySession)) return { success: false, code: 'ROOT_TOKEN_EXPIRED', error: '目录授权已失效' }
    const sourcePolicy = await groupSourcePolicy(result.filePaths[0], librarySession)
    if (!sourceToken.isLibrarySessionCurrent(librarySession)) return { success: false, code: 'ROOT_TOKEN_EXPIRED', error: '目录授权已失效' }
    if (sourcePolicy?.traversable === false) return { success: false, code: 'SOURCE_REVIEW_REQUIRED', error: '所选来源需要审核' }
    let rootRealPath; try { rootRealPath = fs.realpathSync(result.filePaths[0]) } catch (_) { return { success: false, error: '目录不存在' } }
    const token = rootToken.createRootToken(senderId, rootRealPath)
    let owned = legacyRootSessions.get(event.sender)
    if (!owned) {
      owned = new Map()
      legacyRootSessions.set(event.sender, owned)
    }
    if (owned.size >= 50) owned.delete(owned.keys().next().value)
    owned.set(token, librarySession)
    return { success: true, rootToken: token, displayName: path.basename(rootRealPath) }
  }, { deny: () => ({ success: false, code: 'UNAUTHORIZED', error: '未授权' }) })

  // 13. media-group-start-scan
  secureHandle(ipcMain, 'media-group-start-scan', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !str(input.pageId) || !str(input.rootToken)) return fail('INVALID_INPUT')
    if (Object.prototype.hasOwnProperty.call(input,'rootPath')||Object.prototype.hasOwnProperty.call(input,'absolutePath')) return fail('INVALID_INPUT')

    const owned = legacyRootSessions.get(event.sender)
    const librarySession = owned?.get(input.rootToken)
    if (!sourceToken.isLibrarySessionCurrent(librarySession)) {
      owned?.delete(input.rootToken)
      return fail('ROOT_TOKEN_EXPIRED')
    }

    // Validate pageId
    let db; try { db = openDb() } catch (err) { return mapPublicError(err) }
    try {
      if (!sourceToken.matchesLibraryDatabase(librarySession, db.name)) return fail('ROOT_TOKEN_EXPIRED')
      repo.resolveGroupPagePolicyTx(db, input.pageId)
    }
    catch (err) { return mapPublicError(err) }
    finally { if (db&&db.open) db.close() }

    const senderId = event.sender.id
    owned?.delete(input.rootToken)
    const consumed = rootToken.consumeRootToken(input.rootToken, senderId)
    if (!consumed.ok) return fail(consumed.code)

    const sourcePolicy = await groupSourcePolicy(consumed.rootRealPath, librarySession)
    if (!sourceToken.isLibrarySessionCurrent(librarySession)) return fail('ROOT_TOKEN_EXPIRED')
    if (sourcePolicy?.traversable === false) return fail('SOURCE_REVIEW_REQUIRED')

    // Scan with single connection
    let scanDb; try { scanDb = openDb() } catch (err) { return mapPublicError(err) }
    let scanResult
    try {
      if (!sourceToken.matchesLibraryDatabase(librarySession, scanDb.name)) return fail('ROOT_TOKEN_EXPIRED')
      scanResult = scanner.scanDirectory(consumed.rootRealPath, scanDb)
    }
    catch (err) { return mapPublicError(err) }
    finally { if (scanDb&&scanDb.open) scanDb.close() }

    const owner = { webContentsId: senderId }
    const sessionId = scanner.createScanSession(owner, input.pageId, consumed.rootRealPath, scanResult.groups)
    const session = scanner.getScanSession(sessionId, senderId)
    if (session.ok) session.session.librarySession = librarySession
    const rendererGroups = scanResult.groups.map(group => toRatedGroup(group, sourcePolicy))
    return { ok: true, data: { scanSessionId: sessionId, groups: rendererGroups } }
  })

  // 14. media-group-confirm-candidates
  secureHandle(ipcMain, 'media-group-confirm-candidates', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input)||!str(input.scanSessionId)||!Array.isArray(input.confirmed)||!input.confirmed.length||input.confirmed.length>100) return fail('INVALID_INPUT')
    if (!validateSourceOpId(input.sourceOpId)) return fail('INVALID_INPUT')
    try { rejectForbidden(input, 'input') } catch (e) { return fail('INVALID_INPUT') }
    if (input.commonTags !== undefined && (!Array.isArray(input.commonTags)||input.commonTags.length>50||input.commonTags.some(t=>typeof t!=='string'||t.length>128))) return fail('INVALID_INPUT')

    // Dedup rules (checked BEFORE session lookup — pure input validation):
    //   - groupCandidateId globally unique
    //   - candidateId unique WITHIN a group (duplicate display across groups is legal)
    //   - selected candidateId may only appear selected in ONE group across all groups
    const gidSet = new Set()
    const selectedCidsAcrossGroups = new Map() // candidateId → groupCandidateId
    let duplicateSelectedCid = null
    for (const cg of input.confirmed) {
      if (typeof cg.groupCandidateId!=='string'||!cg.groupCandidateId||cg.groupCandidateId.length>128) return fail('INVALID_INPUT')
      if (gidSet.has(cg.groupCandidateId)) return fail('INVALID_INPUT'); gidSet.add(cg.groupCandidateId)
      if (!Array.isArray(cg.members)||!cg.members.length||cg.members.length>200) return fail('INVALID_INPUT')
      const cidInGroup = new Set()
      for (const m of cg.members) {
        if (typeof m.candidateId!=='string'||!m.candidateId||m.candidateId.length>128) return fail('INVALID_INPUT')
        if (cidInGroup.has(m.candidateId)) return fail('INVALID_INPUT'); cidInGroup.add(m.candidateId)
        if (typeof m.selected!=='boolean') return fail('INVALID_INPUT')
        if (m.selected) {
          if (selectedCidsAcrossGroups.has(m.candidateId)) duplicateSelectedCid = m.candidateId
          else selectedCidsAcrossGroups.set(m.candidateId, cg.groupCandidateId)
        }
        if (m.overriddenRole!==undefined&&(typeof m.overriddenRole!=='string'||m.overriddenRole.length>64)) return fail('INVALID_INPUT')
      }
      if (cg.displayName!==undefined&&(typeof cg.displayName!=='string'||cg.displayName.length>256)) return fail('INVALID_INPUT')
    }
    // Global reject: same selected candidateId across multiple groups
    if (duplicateSelectedCid) {
      return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED', failures: [{ candidateId: duplicateSelectedCid, code: 'RESOURCE_ALREADY_GROUPED' }] }
    }

    const senderId = event.sender.id
    const sr = scanner.getScanSession(input.scanSessionId, senderId)
    if (!sr.ok) return fail(sr.code)
    const session = sr.session
    if (!sourceToken.isLibrarySessionCurrent(session.librarySession)) return fail('SESSION_NOT_FOUND')

    const sourcePolicy = await groupSourcePolicy(session.rootRealPath, session.librarySession)
    if (!sourceToken.isLibrarySessionCurrent(session.librarySession)) return fail('SESSION_NOT_FOUND')
    if (sourcePolicy?.traversable === false) return fail('SOURCE_REVIEW_REQUIRED')

    // Stage A: async prepare
    const failures = [], preparedPayloads = [], preparedGroups = [], preparedVerif = []

    for (const cg of input.confirmed) {
      const intGroup = session.groups.find(g => g.groupCandidateId === cg.groupCandidateId)
      if (!intGroup) { for (const m of cg.members) failures.push({ candidateId: m.candidateId, code: 'SESSION_NOT_FOUND' }); continue }
      const sel = cg.members.filter(m => m.selected)
      if (sel.length < 2) { for (const m of sel) failures.push({ candidateId: m.candidateId, code: 'GROUP_TOO_SMALL' }); continue }
      let mainCount = 0; const indices = []

      for (const sm of sel) {
        const intM = intGroup.members.find(m => m.candidateId === sm.candidateId)
        if (!intM) { failures.push({ candidateId: sm.candidateId, code: 'SESSION_NOT_FOUND' }); continue }
        if (intM.alreadyGrouped) { failures.push({ candidateId: sm.candidateId, code: 'RESOURCE_ALREADY_GROUPED' }); continue }

        const role = sm.overriddenRole || intM.suggestedRole
        if (!repo.VALID_ROLES.has(role)) { failures.push({ candidateId: sm.candidateId, code: 'INVALID_ROLE' }); continue }
        // Role compatibility check before StorageBinding
        const authRT = intM.existingReference ? intM.existingReference.resourceType : intM.detectedResourceType
        const compat = repo.ROLE_IDENTITY_COMPAT[role]
        if (!compat || !compat.has(authRT)) { failures.push({ candidateId: sm.candidateId, code: 'ROLE_TYPE_INCOMPATIBLE' }); continue }
        if (role === 'main') mainCount++

        let realPath
        try { realPath = await fs.promises.realpath(intM.absolutePath) } catch (_) { failures.push({ candidateId: sm.candidateId, code: 'FILE_CHANGED' }); continue }
        if (!scanner.isPathInsideRoot(session.rootRealPath, realPath)) { failures.push({ candidateId: sm.candidateId, code: 'PATH_OUTSIDE_ROOT' }); continue }
        if (scanner.normalizePathForComparison(realPath) !== intM.fingerprint.normalizedRealPath) { failures.push({ candidateId: sm.candidateId, code: 'FILE_CHANGED' }); continue }
        let stat
        try { stat = await fs.promises.stat(realPath) } catch (_) { failures.push({ candidateId: sm.candidateId, code: 'FILE_CHANGED' }); continue }
        if (!stat.isFile()) { failures.push({ candidateId: sm.candidateId, code: 'FILE_CHANGED' }); continue }
        if (stat.size !== intM.fingerprint.size || stat.mtimeMs !== intM.fingerprint.mtimeMs) { failures.push({ candidateId: sm.candidateId, code: 'FILE_CHANGED' }); continue }

        let binding = null
        if (!intM.existingReference) {
          try { const br = await getStorageBindingService().createStorageBinding(realPath); if (!br.success) { failures.push({ candidateId: sm.candidateId, code: 'STORAGE_ENUMERATION_FAILED' }); continue }; binding = br.data.binding }
          catch (_) { failures.push({ candidateId: sm.candidateId, code: 'STORAGE_ENUMERATION_FAILED' }); continue }
        }

        const idx = preparedPayloads.length
        preparedPayloads.push({
          resourceType: intM.existingReference ? intM.existingReference.resourceType : intM.detectedResourceType,
          resourceId: intM.existingReference ? intM.existingReference.resourceId : undefined,
          tableName: intM.existingReference ? undefined : identityToTableName(intM.detectedResourceType),
          name: path.basename(intM.absolutePath, intM.extension), resourcePath: realPath,
          storageBinding: binding, role, tags: input.commonTags || [],
          existingReference: intM.existingReference || undefined,
        })
        preparedVerif.push({
          candidateId: intM.candidateId, originalRealPath: intM.realPath,
          normalizedRealPath: intM.fingerprint.normalizedRealPath,
          fingerprint: { ...intM.fingerprint }, existingReference: intM.existingReference || null,
        })
        indices.push(idx)
      }

      if (mainCount !== 1) { for (const m of sel) failures.push({ candidateId: m.candidateId, code: 'MAIN_COUNT_INVALID' }); continue }
      preparedGroups.push({ groupId: undefined, displayName: cg.displayName || intGroup.displayName, canonicalGroupKey: intGroup.canonicalGroupKey, memberPayloadIndices: indices })
    }

    if (failures.length > 0) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED', failures }

    if (!sourceToken.isLibrarySessionCurrent(session.librarySession)) return fail('SESSION_NOT_FOUND')

    // Stage B + C: single connection
    let db; try { db = openDb() } catch (err) { return mapPublicError(err) }
    try {
      if (!sourceToken.matchesLibraryDatabase(session.librarySession, db.name)) return fail('SESSION_NOT_FOUND')
      // Stage B: sync TOCTOU
      for (let i = 0; i < preparedPayloads.length; i++) {
        const p = preparedPayloads[i]; const v = preparedVerif[i]
        if (p.existingReference) {
          // File-level TOCTOU checks for existingReference (same as new resources)
          let realSync
          try { realSync = fs.realpathSync(p.resourcePath) } catch (_) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          if (scanner.normalizePathForComparison(realSync) !== v.fingerprint.normalizedRealPath) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          if (!scanner.isPathInsideRoot(session.rootRealPath, realSync)) { failures.push({ candidateId: v.candidateId, code: 'PATH_OUTSIDE_ROOT' }); break }
          let statSync
          try { statSync = fs.statSync(realSync) } catch (_) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          if (!statSync.isFile()) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          if (statSync.size !== v.fingerprint.size || statSync.mtimeMs !== v.fingerprint.mtimeMs) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          // Database-level checks for existingReference
          const auth = repo.resolveAuthoritativeMemberTx(db, p.existingReference.resourceType, p.existingReference.resourceId)
          const gm = db.prepare('SELECT id FROM media_group_members WHERE resourceType=? AND resourceId=?').get(auth.resourceType, auth.resourceId)
          if (gm) { failures.push({ candidateId: v.candidateId, code: 'RESOURCE_ALREADY_GROUPED' }); break }
          const dbPath = typeof auth.jsonData.resourcePath === 'string' ? auth.jsonData.resourcePath : ''
          if (scanner.normalizePathForComparison(dbPath) !== v.fingerprint.normalizedRealPath) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          if (canonicalResourceIdentity(auth.jsonData.resourceType) !== p.existingReference.resourceType) { failures.push({ candidateId: v.candidateId, code: 'RESOURCE_TYPE_MISMATCH' }); break }
        } else {
          let realSync
          try { realSync = fs.realpathSync(p.resourcePath) } catch (_) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          if (!scanner.isPathInsideRoot(session.rootRealPath, realSync)) { failures.push({ candidateId: v.candidateId, code: 'PATH_OUTSIDE_ROOT' }); break }
          if (scanner.normalizePathForComparison(realSync) !== v.fingerprint.normalizedRealPath) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          let statSync
          try { statSync = fs.statSync(realSync) } catch (_) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          if (!statSync.isFile()) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
          if (statSync.size !== v.fingerprint.size || statSync.mtimeMs !== v.fingerprint.mtimeMs) { failures.push({ candidateId: v.candidateId, code: 'FILE_CHANGED' }); break }
        }
      }
      if (failures.length > 0) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED', failures }

      // Stage C: transaction — generate IDs inside, return real groupIds
      for (const p of preparedPayloads) { if (!p.existingReference && !p.resourceId) p.resourceId = crypto.randomUUID() }
      const apply = db.transaction(() => {
        if (!sourceToken.matchesLibraryDatabase(session.librarySession, db.name)) {
          throw Object.assign(new Error('SESSION_NOT_FOUND'), { bizCode: 'SESSION_NOT_FOUND' })
        }
        return repo.applyPreparedImportTx(db, preparedPayloads, preparedGroups, session.pageId)
      })
      const createdGroupIds = apply.immediate()

      scanner.deleteScanSession(session.id)
      doBroadcast('candidates-confirmed', session.pageId, undefined, createdGroupIds, input.sourceOpId)
      return { ok: true, data: { groupIds: createdGroupIds } }
    } catch (err) { return mapPublicError(err) } finally { if (db&&db.open) db.close() }
  })

  // 15. media-group-get-by-resource
  secureHandle(ipcMain, 'media-group-get-by-resource', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input)||!str(input.resourceType)||!str(input.resourceId)) return fail('INVALID_INPUT')
    const id = canonicalResourceIdentity(input.resourceType); if (!id) return fail('INVALID_RESOURCE_TYPE')
    let db; try { db = openDb() } catch (err) { return mapPublicError(err) }
    try {
      const m = db.prepare('SELECT groupId FROM media_group_members WHERE resourceType=? AND resourceId=?').get(id, input.resourceId)
      if (!m) return { ok: true, data: null }
      return { ok: true, data: repo.getGroupByIdTx(db, m.groupId) }
    } catch (err) { return mapPublicError(err) }
    finally { if (db&&db.open) db.close() }
  })

  // Bounded public member snapshot; raw resource payloads stay in the main process.
  secureHandle(ipcMain, 'media-group-read-members', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    const normalizedInput = validateMediaGroupReadMembersInput(input)
    if (!normalizedInput) return fail('INVALID_INPUT')

    let db
    try {
      db = openDb()
    } catch (err) {
      if (err && err.message === 'TEST_DB_NOT_CONFIGURED') throw err
      return mapPublicError(err)
    }

    let response
    let closeFailure
    try {
      const snapshot = readGroupMembersTx(db, normalizedInput)
      if (snapshot && snapshot.ok === false) {
        response = fail(snapshot.code)
      } else if (snapshot && snapshot.ok === true && snapshot.data &&
          typeof snapshot.data.groupId === 'string' &&
          Number.isSafeInteger(snapshot.data.version) &&
          Array.isArray(snapshot.data.members)) {
        response = {
          ok: true,
          data: {
            groupId: snapshot.data.groupId,
            version: snapshot.data.version,
            members: snapshot.data.members.map(projectMediaGroupReadMember),
          },
        }
      } else {
        response = fail('DATABASE_ERROR')
      }
    } catch (err) {
      response = mapPublicError(err)
    } finally {
      try {
        if (db && db.open) db.close()
      } catch (err) {
        closeFailure = err
      }
    }

    if (closeFailure) return mapPublicError(closeFailure)
    return response
  })

  // Bounded trusted gallery snapshot; unlike the legacy reader this channel
  // returns only canonical action fields and pages groups larger than 200.
  secureHandle(ipcMain, 'media-group-read-gallery', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    const normalized = validateGalleryReadInput(input)
    if (!normalized) return fail('INVALID_INPUT')
    let db
    try { db = openDb() } catch (err) { return mapPublicError(err) }
    let response
    let closeFailure
    let gallerySnapshot = null
    try {
      const snapshot = readGroupGalleryMembersTx(db,
        { groupId: normalized.groupId, expectedVersion: normalized.expectedVersion },
        { offset: normalized.offset, limit: normalized.limit })
      if (snapshot && snapshot.ok === false) response = fail(snapshot.code)
      else if (snapshot && snapshot.ok === true && snapshot.data &&
          typeof snapshot.data.groupId === 'string' && typeof snapshot.data.pageId === 'string' &&
          Number.isSafeInteger(snapshot.data.version) && Number.isSafeInteger(snapshot.data.total) &&
          Array.isArray(snapshot.data.members)) {
        gallerySnapshot = snapshot.data
        response = { ok: true, data: gallerySnapshot }
      }
      else response = fail('DATABASE_ERROR')
    } catch (err) {
      response = mapPublicError(err)
    } finally {
      try { if (db && db.open) db.close() } catch (err) { closeFailure = err }
    }
    if (closeFailure) return mapPublicError(closeFailure)
    if (gallerySnapshot) await resolveGalleryAvailability(gallerySnapshot, getStorageBindingService())
    return response
  })

  // =========================================================================
  // 23B-02 — 受信批量导入分组：从源铸 draft + 草稿提交（只信 opaque token）
  // =========================================================================

  // media-group-start-draft-scan-from-import-source
  secureHandle(ipcMain, 'media-group-start-draft-scan-from-import-source', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !str(input.sourceToken)) return fail('INVALID_INPUT')
    if (Object.keys(input).some(k => k !== 'sourceToken')) return fail('INVALID_INPUT')
    const senderId = event.sender.id;
    const alive = sourceToken.assertSourceAlive(input.sourceToken, senderId);
    if (!alive.ok) return fail(alive.code === 'SOURCE_TOKEN_EXPIRED' ? 'DRAFT_SESSION_EXPIRED' : (alive.code === 'SOURCE_TOKEN_REVOKED' ? 'DRAFT_SESSION_REVOKED' : 'DRAFT_SESSION_NOT_FOUND'));
    const src = alive.source;
    // 分组仅适用于 folder + Video 主资源（单文件/disabling 页面/文件夹资源禁用）
    if (src.kind !== 'folder' || src.canonicalPageResourceType !== 'Video') {
      return fail('GROUPING_NOT_SUPPORTED_FOR_PAGE');
    }
    const sourcePolicy = await groupSourcePolicy(src.realPath, src.librarySession)
    if (sourcePolicy?.traversable === false) return fail('SOURCE_REVIEW_REQUIRED')
    const stillAlive = sourceToken.assertSourceAlive(input.sourceToken, senderId)
    if (!stillAlive.ok) return fail('DRAFT_SESSION_REVOKED')

    let scanDb; try { scanDb = openDb() } catch (err) { return mapPublicError(err) }
    let scanResult;
    try {
      if (!sourceToken.matchesLibraryDatabase(src.librarySession, scanDb.name)) return fail('DRAFT_SESSION_REVOKED')
      scanResult = scanner.scanDirectory(src.realPath, scanDb)
    } catch (err) { return mapPublicError(err) } finally { if (scanDb && scanDb.open) scanDb.close() }
    const created = draftSession.createDraftSession({ webContentsId: senderId }, src.tokenId, src.canonicalPageId, src.canonicalPageResourceType, src.policySnapshot, src.realPath, scanResult.groups, sourcePolicy?.contentRating);
    if (!created.ok) return fail(created.code);
    const rendererGroups = scanResult.groups.map(group => toRatedGroup(group, sourcePolicy));
    const sess = draftSession.getSession(created.draftSessionToken);
    return { ok: true, data: { draftSessionToken: created.draftSessionToken, groups: rendererGroups, sourceOpId: sess ? sess.sourceOpId : null } };
  })

  // media-group-revoke-draft —— 普通 Close/ESC/遮罩：只撤销当前 draft（sender 约束），
  // 不影响同 sender 其他 draft、不级联同 source 其他 draft。
  secureHandle(ipcMain, 'media-group-revoke-draft', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !str(input.draftSessionToken)) return fail('INVALID_INPUT')
    if (Object.keys(input).some(k => k !== 'draftSessionToken')) return fail('INVALID_INPUT')
    const senderId = event.sender.id
    const r = draftSession.revokeDraftSession(input.draftSessionToken, senderId)
    if (!r.ok) return fail(r.code)
    return { ok: true, state: r.state }
  })

  // media-group-commit-draft
  secureHandle(ipcMain, 'media-group-commit-draft', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !str(input.draftSessionToken) || !Array.isArray(input.confirmed) || !input.confirmed.length) return fail('INVALID_INPUT')
    const allowedFields = ['draftSessionToken', 'confirmed', 'confirmedGeneralCandidateIds']
    if (Object.keys(input).some(field => !allowedFields.includes(field))) return fail('INVALID_INPUT')
    const generalCandidateIds = input.confirmedGeneralCandidateIds ?? []
    if (input.confirmedGeneralCandidateIds === null || !Array.isArray(generalCandidateIds) ||
        generalCandidateIds.length > 20000 ||
        generalCandidateIds.some(id => typeof id !== 'string' || !id || id.length > 128) ||
        new Set(generalCandidateIds).size !== generalCandidateIds.length) return fail('INVALID_INPUT')
    const shape = validateConfirmInputShape(input.confirmed);
    if (!shape.ok) return { ok: false, code: shape.code, failures: shape.failures || [] };
    try { rejectForbidden(input, 'input') } catch (_) { return fail('INVALID_INPUT') }
    const senderId = event.sender.id;
    const insp = draftSession.inspectActiveSession(input.draftSessionToken, senderId);
    if (!insp.ok) return fail(insp.code);
    const session = insp.session;
    const expectedRevision = insp.revision;
    const vs = validateConfirmAgainstSession(session, input.confirmed);
    if (!vs.ok) return { ok: false, code: vs.code, failures: vs.failures || [] };
    const selected = new Set(vs.resolved.flatMap(group => group.members.map(member => member.candidateId)))
    const confirmedGeneral = new Set(generalCandidateIds)
    if (generalCandidateIds.some(id => !selected.has(id))) return fail('INVALID_INPUT')
    if (session.contentRating === 'unknown' && [...selected].some(id => !confirmedGeneral.has(id))) return fail('SOURCE_REVIEW_REQUIRED')

    const begin = draftSession.beginCommit(input.draftSessionToken, senderId, expectedRevision);
    if (!begin.ok) return fail(begin.code);
    const commitAttemptId = begin.commitAttemptId;

    const sourcePolicy = await groupSourcePolicy(session.rootRealPath, session.librarySession)
    const stillAuthorized = draftSession.assertCommitStillAuthorized(input.draftSessionToken, commitAttemptId, senderId, sourceToken)
    if (!stillAuthorized.ok) return fail(stillAuthorized.code)
    if (sourcePolicy?.traversable === false ||
        (sourcePolicy?.contentRating === 'unknown' && [...selected].some(id => !confirmedGeneral.has(id)))) {
      const failed = draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId)
      return fail(failed.ok ? 'SOURCE_REVIEW_REQUIRED' : failed.code)
    }

    // 异步受信准备（fresh resolution + TOCTOU + StorageBinding；零写库）
    const prep = await prepareDraftCompanionResources(session, input.confirmed, getStorageBindingService());
    if (!prep.ok) {
      const failed = draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId);
      if (failed.ok) return { ok: false, code: prep.code, failures: prep.failures || [] };
      return { ok: false, code: failed.code, failures: prep.failures || [] };
    }


    // 事务前再授权（同步，无 await）
    const auth = draftSession.assertCommitStillAuthorized(input.draftSessionToken, commitAttemptId, senderId, sourceToken);
    if (!auth.ok) return fail(auth.code);

    // 同步文件级 TOCTOU 复核（无 await）；失败统一走 finishCommitFailed CAS 收尾
    const recheck = syncRecheckFiles(prep.preparedVerif, session.rootRealPath);
    if (!recheck.ok) {
      const failed = draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId);
      if (failed.ok) return { ok: false, code: recheck.code };
      return { ok: false, code: failed.code };
    }

    // openDb + 同步事务段（无 await）
    let db;
    try { db = openDb() } catch (e) {
      const failed = draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId);
      return failed.ok ? mapPublicError(e) : { ok: false, code: failed.code };
    }
    try {
      const confirmedGeneralPayloadIndices = prep.preparedVerif.flatMap((proof, index) =>
        confirmedGeneral.has(proof.candidateId) ? [index] : [],
      )
      const apply = db.transaction(() => {
        if (!sourceToken.matchesLibraryDatabase(auth.session.librarySession, db.name)) {
          throw Object.assign(new Error('DRAFT_SESSION_REVOKED'), { bizCode: 'DRAFT_SESSION_REVOKED' })
        }
        return repo.commitPreparedDraftImportAndGroupsTx(
          db, prep.preparedPayloads, prep.preparedGroups, prep.preparedVerif, auth.session.canonicalPageId,
          { confirmedGeneralPayloadIndices },
        )
      });
      const createdGroupIds = apply.immediate();
      if (db && db.open) db.close();
      const finished = draftSession.finishCommitConsumed(input.draftSessionToken, commitAttemptId);
      if (!finished.ok) {
        logInternalConsistencyError('finishCommitConsumed', input.draftSessionToken, finished.code);
        return { ok: false, code: 'DATABASE_ERROR' };
      }
      doBroadcast('candidates-confirmed', auth.session.canonicalPageId, undefined, createdGroupIds, auth.session.sourceOpId);
      return { ok: true, data: { createdGroupIds, createdCompanionCount: prep.createdCompanionCount, referencedExistingCount: prep.referencedExistingCount, skippedMembers: [], failedMembers: [] } };
    } catch (err) {
      try { if (db && db.open) db.close() } catch (_) {}
      const failed = draftSession.finishCommitFailed(input.draftSessionToken, commitAttemptId);
      return failed.ok ? mapPublicError(err) : { ok: false, code: failed.code };
    }
  })
  // Destroyed cleanup
  if (lifecycleCallbacks) {
    if (lifecycleCallbacks.onWebContentsCreated) {
      lifecycleCallbacks.onWebContentsCreated((wc) => {
        const wcId = wc.id
        wc.on('destroyed', () => {
          rootToken.deleteTokensByWebContentsId(wcId)
          scanner.deleteSessionsByWebContentsId(wcId)
          deleteMixedPackageManifestsBySender(wcId)
          sourceToken.deleteBySender(wcId)
          draftSession.deleteBySender(wcId)
        })
      })
    }
    if (lifecycleCallbacks.onWebContentsDestroyed) {
      lifecycleCallbacks.onWebContentsDestroyed((wcId) => {
        rootToken.deleteTokensByWebContentsId(wcId)
        scanner.deleteSessionsByWebContentsId(wcId)
        deleteMixedPackageManifestsBySender(wcId)
        sourceToken.deleteBySender(wcId)
        draftSession.deleteBySender(wcId)
      })
    }
  }
}

module.exports = {
  broadcastCoverStudioGroupChange: (pageId, groupId) => doBroadcast('members-changed', pageId, groupId, [groupId]),
  registerMediaGroupIpcHandlers, setGetAllWindows, publishSmartImportCommitted,
  __setDbFactory, __resetDbFactory, __setStorageBindingService,
  validateConfirmInputShape, validateConfirmAgainstSession, prepareDraftCompanionResources,
  validateGalleryListInput, validateGalleryReadInput,
  syncRecheckFiles, wireSourceExpireToDraft,
}
