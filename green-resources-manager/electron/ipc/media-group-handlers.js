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
  'RESOURCE_NOT_FOUND','RESOURCE_TYPE_MISMATCH','VERSION_CONFLICT',
  'CANNOT_SPLIT_SINGLE_MEMBER','SESSION_NOT_FOUND','CANDIDATE_VALIDATION_FAILED',
  'FILE_CHANGED','PATH_OUTSIDE_ROOT','ROOT_TOKEN_EXPIRED',
  'STORAGE_ENUMERATION_FAILED','GROUP_TOO_SMALL','MAIN_COUNT_INVALID',
  'DATABASE_BUSY','DATABASE_ERROR',
])
const MSG = { INVALID_INPUT:'缺少必填参数或参数不合法',UNAUTHORIZED:'未授权的调用来源',INVALID_RESOURCE_TYPE:'不支持的资源类型',INVALID_ROLE:'无效的成员角色',GROUP_NOT_FOUND:'媒体组不存在',MEMBER_NOT_FOUND:'组成员不存在',MAIN_ALREADY_EXISTS:'该组已有主资源',MAIN_REQUIRED:'该组缺少主资源',MAIN_CANNOT_BE_REMOVED:'不能直接移除主资源',ROLE_TYPE_INCOMPATIBLE:'该角色不适用于此资源类型',RESOURCE_ALREADY_GROUPED:'该资源已属于其他媒体组',RESOURCE_NOT_FOUND:'资源不存在',RESOURCE_TYPE_MISMATCH:'资源类型与目标数据不一致',VERSION_CONFLICT:'媒体组已被其他窗口修改，请刷新后重试',CANNOT_SPLIT_SINGLE_MEMBER:'只有1个成员的组无法拆分',SESSION_NOT_FOUND:'扫描会话不存在或已过期',CANDIDATE_VALIDATION_FAILED:'候选组验证失败',FILE_CHANGED:'文件已被修改或删除',PATH_OUTSIDE_ROOT:'路径不在扫描根目录内',ROOT_TOKEN_EXPIRED:'目录授权已过期',STORAGE_ENUMERATION_FAILED:'存储枚举失败',GROUP_TOO_SMALL:'候选组至少需要2个成员',MAIN_COUNT_INVALID:'每组恰好需要一个主资源',DATABASE_BUSY:'数据库忙，请稍后重试',DATABASE_ERROR:'操作失败，请稍后重试' }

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
function broadcast(payload) {
  const wins = _getAllWindows ? _getAllWindows() : (() => { try { return require('electron').BrowserWindow.getAllWindows() } catch (_) { return [] } })()
  for (const w of wins) { if (w.isDestroyed()) continue; try { w.webContents.send('media-groups-changed', payload) } catch (_) {} }
}
function doBroadcast(ct, pageId, groupId, aids, sourceOpId) {
  ++broadcastSeq
  broadcast({ changeType: ct, pageId: pageId || '', groupId: groupId || undefined, affectedGroupIds: (aids && aids.length <= 200) ? aids : [], invalidateScope: (aids && aids.length > 200) ? 'page' : 'groups', sourceOpId, seq: broadcastSeq })
}

function registerMediaGroupIpcHandlers(ipcMain, lifecycleCallbacks) {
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

  // 4. media-group-list-ungrouped
  secureHandle(ipcMain, 'media-group-list-ungrouped', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !str(input.pageId)) return fail('INVALID_INPUT')
    const pagErr = validatePagination(input)
    if (pagErr) return fail(pagErr)
    const limit = input.limit ?? 24
    const offset = input.offset ?? 0
    let db; try { db = openDb() } catch (err) { return mapPublicError(err) }
    try { return { ok: true, data: repo.listUngroupedResourcesTx(db, input.pageId, { limit, offset }) } }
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
    let mw = null; let dialog; try { const e = require('electron'); dialog = e.dialog; mw = e.BrowserWindow.getAllWindows().find(w => !w.isDestroyed()) } catch (_) {}
    if (!dialog) return { success: false, error: '对话框不可用' }
    const result = await dialog.showOpenDialog(mw, { title: '选择扫描根目录', properties: ['openDirectory'] })
    if (result.canceled || !result.filePaths.length) return { success: false, error: '未选择目录' }
    let rootRealPath; try { rootRealPath = fs.realpathSync(result.filePaths[0]) } catch (_) { return { success: false, error: '目录不存在' } }
    const token = rootToken.createRootToken(senderId, rootRealPath)
    return { success: true, rootToken: token, displayName: path.basename(rootRealPath) }
  }, { deny: () => ({ success: false, code: 'UNAUTHORIZED', error: '未授权' }) })

  // 13. media-group-start-scan
  secureHandle(ipcMain, 'media-group-start-scan', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!isPlainObject(input) || !str(input.pageId) || !str(input.rootToken)) return fail('INVALID_INPUT')
    if (Object.prototype.hasOwnProperty.call(input,'rootPath')||Object.prototype.hasOwnProperty.call(input,'absolutePath')) return fail('INVALID_INPUT')

    // Validate pageId
    let db; try { db = openDb() } catch (err) { return mapPublicError(err) }
    try { repo.resolveGroupPagePolicyTx(db, input.pageId) }
    catch (err) { return mapPublicError(err) }
    finally { if (db&&db.open) db.close() }

    const senderId = event.sender.id
    const consumed = rootToken.consumeRootToken(input.rootToken, senderId)
    if (!consumed.ok) return fail(consumed.code)

    // Scan with single connection
    let scanDb; try { scanDb = openDb() } catch (err) { return mapPublicError(err) }
    let scanResult
    try { scanResult = scanner.scanDirectory(consumed.rootRealPath, scanDb) }
    catch (err) { return mapPublicError(err) }
    finally { if (scanDb&&scanDb.open) scanDb.close() }

    const owner = { webContentsId: senderId }
    const sessionId = scanner.createScanSession(owner, input.pageId, consumed.rootRealPath, scanResult.groups)
    const rendererGroups = scanResult.groups.map(g => scanner.toRendererCandidate(g))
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

    // Stage B + C: single connection
    let db; try { db = openDb() } catch (err) { return mapPublicError(err) }
    try {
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
      const apply = db.transaction(() => repo.applyPreparedImportTx(db, preparedPayloads, preparedGroups, session.pageId))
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

  // Destroyed cleanup
  if (lifecycleCallbacks) {
    if (lifecycleCallbacks.onWebContentsCreated) {
      lifecycleCallbacks.onWebContentsCreated((wc) => {
        const wcId = wc.id
        wc.on('destroyed', () => { rootToken.deleteTokensByWebContentsId(wcId); scanner.deleteSessionsByWebContentsId(wcId) })
      })
    }
    if (lifecycleCallbacks.onWebContentsDestroyed) {
      lifecycleCallbacks.onWebContentsDestroyed((wcId) => { rootToken.deleteTokensByWebContentsId(wcId); scanner.deleteSessionsByWebContentsId(wcId) })
    }
  }
}

module.exports = { registerMediaGroupIpcHandlers, setGetAllWindows, __setDbFactory, __resetDbFactory, __setStorageBindingService }
