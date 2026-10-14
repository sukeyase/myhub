/**
 * 23B-02 — media-group-commit-draft 撤销门禁 / 新鲜分组 / 容量与 TTL 定向测试。
 * 全部使用 :memory: 或独立临时目录，不访问真实 SaveData。
 * 覆盖用例：T-01..T-10、D-A..D-D、CAP-A..CAP-E（见 fresh-group-state-expiry-receipt-determinism-design.md）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import * as path from 'node:path'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import { createTempDir, type TempDir } from './helpers/temp-dir'
const require = createRequire(import.meta.url)

vi.mock('electron', () => ({
  dialog: { showOpenDialog: vi.fn().mockResolvedValue({ canceled: true, filePaths: [] }) },
  BrowserWindow: { getAllWindows: vi.fn().mockReturnValue([]) },
}))

const policy = require('../../electron/services/import-policy')
const sourceToken = require('../../electron/services/import-source-token')
const draftSession = require('../../electron/services/import-draft-session')
const repo = require('../../electron/database/media-group-repository')
const handlers = require('../../electron/ipc/media-group-handlers')
const vsf = require('../../electron/utils/validate-sender-frame')
const scanner = require('../../electron/services/group-candidate-scanner')

import { makeTrustedSender } from './helpers/trusted-sender'

let broadcastSpy: ReturnType<typeof vi.fn>
const senderCache: Record<number, ReturnType<typeof makeTrustedSender>> = {}
function mockEvent(senderId = 1) {
  if (!senderCache[senderId]) senderCache[senderId] = makeTrustedSender({ id: senderId })
  return { senderFrame: { parent: null, url: 'file:///C:/test/dist/index.html' }, sender: senderCache[senderId] }
}
function mockIpcMain() { const h: Record<string, Function> = {}; return { handle(ch: string, fn: Function) { h[ch] = fn }, getHandlers() { return h } } }

let tmp: TempDir; let dbPath: string; let mediaDir: string
function openDb() { return new Database(dbPath) }

function seedCategories(db: Database.Database) {
  const now = new Date().toISOString()
  db.prepare(`INSERT OR REPLACE INTO categories (id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('videos','system','电影','videos','','','','["video"]',5,0,0,now,now)
}

const nowISO = new Date().toISOString()
function makeJson(rt: string, rp: string): string {
  if (rt === 'video') return JSON.stringify({ id:'v1', resourceType:'video', name:'M', description:'', series:'', tags:[], actors:[], resourcePath:rp, thumbnail:'', duration:0, visitedSessions:[], addedDate:nowISO, rating:0, comment:'', isFavorite:false, storageBinding:null, parentFolderId:null })
  if (rt === 'singleImage') return JSON.stringify({ id:'s1', resourceType:'singleImage', name:'C', description:'', author:'', tags:[], resourcePath:rp, visitedSessions:[], addedDate:nowISO, rating:0, comment:'', isFavorite:false, storageBinding:null, parentFolderId:null })
  return JSON.stringify({ id:'x1', resourceType:rt, name:'O', description:'', tags:[], resourcePath:rp, visitedSessions:[], addedDate:nowISO, rating:0, comment:'', isFavorite:false, storageBinding:null, parentFolderId:null })
}

function touch(rel: string, size = 100) { const p = path.join(mediaDir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(size)); return p }

function norm(p: string) { return scanner.normalizePathForComparison(p) }
function mtimeMs(p: string) { return fs.statSync(p).mtimeMs }

function makeGroup(members: any[]) {
  return [{ groupCandidateId: 'g1', displayName: 'Main', canonicalGroupKey: 'videos::m::g1', members }]
}

let bindingService: any
function fakeBinding() { return { version:1, stableId:'vol-test', identitySource:'volume-guid', identityReliable:true, relativePath:'x', entryKind:'file', originalDriveLetter:null, volumeLabelHint:null, createdAt:nowISO, updatedAt:nowISO } }

function createDraftCase(senderId = 1) {
  const snap = { policyId: 'video', policyVersion: 1, strategy: 'all-files', extensionsSnapshot: policy.CLASS_IMPORT_POLICY.Video.extensions }
  const tok = sourceToken.createSourceToken({ webContentsId: senderId }, 'folder', 'videos', 'Video', snap, mediaDir, 'm', '')
  expect(tok.ok).toBe(true)
  const dr = draftSession.createDraftSession({ webContentsId: senderId }, tok.sourceToken, 'videos', 'Video', snap, mediaDir, [])
  expect(dr.ok).toBe(true)
  // seed internalGroups by assigning to the session after creation
  return { token: tok.sourceToken, draftToken: dr.draftSessionToken }
}

function setSessionGroups(draftToken: string, groups: any[]) {
  const s = draftSession.getSession(draftToken)
  if (s) (s as any).internalGroups = groups
}

beforeEach(() => {
  tmp = createTempDir(); dbPath = path.join(tmp.path, 'test.db')
  mediaDir = path.join(tmp.path, 'media'); fs.mkdirSync(mediaDir, { recursive: true })
  const db = new Database(dbPath)
  const v6 = require('../../electron/database/migrations/migrations/006-media-groups')
  for (const t of ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder'])
    db.exec(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec('CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, kind TEXT, displayName TEXT, nameKey TEXT, icon TEXT, color TEXT, description TEXT, allowedResourceTypes TEXT, sortOrder INTEGER, isHidden INTEGER, version INTEGER, createdAt TEXT, updatedAt TEXT)')
  db.exec('CREATE TABLE IF NOT EXISTS category_members (categoryId TEXT, resourceType TEXT, resourceId TEXT, addedAt TEXT, PRIMARY KEY (categoryId, resourceType, resourceId))')
  v6.up(db)
  seedCategories(db)
  db.close()
  repo.__setDbFactory(() => new Database(dbPath))
  handlers.__setDbFactory(() => new Database(dbPath))
  bindingService = { createStorageBinding: vi.fn(async () => ({ success: true, data: { binding: fakeBinding() } })) }
  handlers.__setStorageBindingService(bindingService)
  vsf.configureSenderValidation({ isDev: false, indexPath: 'C:\\test\\dist\\index.html' })
  sourceToken.__reset(); draftSession.__reset()
  broadcastSpy = vi.fn()
  windowsArr = [{ isDestroyed: () => false, webContents: { send: broadcastSpy } }]
  handlers.setGetAllWindows(() => windowsArr)
})

let windowsArr: any[] = []
const pendingBindingCleanup: Array<() => Promise<unknown>> = []

afterEach(async () => {
  // Drain paused handlers before removing their temporary DB or restoring clocks.
  await Promise.allSettled(pendingBindingCleanup.splice(0).map(cleanup => cleanup()))
  vi.restoreAllMocks()
  repo.__resetDbFactory(); handlers.__resetDbFactory(); sourceToken.__reset(); draftSession.__reset()
  // Windows 文件锁时序：rmSync 可能因 DB 句柄晚释放而 EPERM；重试数次并回退到助手清理
  for (let i = 0; i < 4; i++) {
    try { fs.rmSync(tmp.path, { recursive: true, force: true }); break } catch { await new Promise((r) => setTimeout(r, 40)); }
  }
  try { tmp.cleanup() } catch (_) {}
})

// Helper: prepare the default success case (main video imported + cover not imported)
function prepSuccessCase() {
  const mainP = touch('main.mp4', 100)
  const coverP = touch('cover.jpg', 50)
  const mainReal = fs.realpathSync(mainP); const coverReal = fs.realpathSync(coverP)
  // Seed video resource at main path (closes existing reference, matches=1 for main)
  const db = openDb()
  db.prepare('INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)').run('v1', makeJson('video', mainReal), nowISO)
  db.close()
  const { token, draftToken } = createDraftCase()
  const groups = makeGroup([
    { candidateId: 'c1', absolutePath: mainP, realPath: mainReal, normalizedRealPath: norm(mainReal), fingerprint: { size:100, mtimeMs: mtimeMs(mainReal), normalizedRealPath: norm(mainReal) }, detectedResourceType: 'video', extension: '.mp4', suggestedRole: 'main' },
    { candidateId: 'c2', absolutePath: coverP, realPath: coverReal, normalizedRealPath: norm(coverReal), fingerprint: { size:50, mtimeMs: mtimeMs(coverReal), normalizedRealPath: norm(coverReal) }, detectedResourceType: 'singleImage', extension: '.jpg', suggestedRole: 'cover' },
  ])
  setSessionGroups(draftToken, groups)
  return { token, draftToken, groups, mainReal, coverReal, mainP, coverP }
}

function confirmedDefault() {
  return [{ groupCandidateId: 'g1', displayName: 'Main', members: [ { candidateId: 'c1', role: 'main' }, { candidateId: 'c2', role: 'cover' } ] }]
}

function handler() { const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {}); return ipc.getHandlers() }
function countRows(table: string): number { const db = openDb(); try { const r = db.prepare('SELECT COUNT(*) AS c FROM ' + table).get(); return r.c } finally { db.close() } }

// Preparation awaits filesystem I/O before requesting a binding. Synchronize on
// that actual boundary instead of assuming it is reached within 20 ms.
function pauseStorageBinding() {
  let entered!: () => void
  let release!: (result: unknown) => void
  const enteredPromise = new Promise<void>(resolve => { entered = resolve })
  const resultPromise = new Promise<unknown>(resolve => { release = resolve })
  const createStorageBinding = vi.fn(() => {
    entered()
    return resultPromise
  })
  handlers.__setStorageBindingService({ createStorageBinding })
  return {
    release,
    async waitUntilEntered(commit: Promise<unknown>) {
      pendingBindingCleanup.push(() => {
        release({ success: false, error: { code: 'STORAGE_ENUMERATION_FAILED', message: 'Test cleanup' } })
        return commit
      })
      // Fail with the actual early result if prep exits before the boundary;
      // do not turn a genuine handler regression into a hanging gate.
      await Promise.race([
        enteredPromise,
        commit.then(result => { throw new Error(`Commit finished before StorageBinding: ${JSON.stringify(result)}`) }),
      ])
      expect(createStorageBinding).toHaveBeenCalledTimes(1)
    },
  }
}

// ============================================================================
describe('round23 commit-revocation-gate — 成功提交与撤销门禁 (T-01..T-10)', () => {
  it('成功: 主视频(已存在) + 封面(新建) → 一次事务、一次广播、组创建', async () => {
    const { draftToken } = prepSuccessCase()
    const ipc = handler()
    const res = await ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    expect(res.ok).toBe(true)
    expect(res.data.createdGroupIds.length).toBe(1)
    expect(res.data.createdCompanionCount).toBe(1)
    expect(res.data.referencedExistingCount).toBe(1)
    expect(countRows('media_groups')).toBe(1)
    expect(countRows('media_group_members')).toBe(2)
    expect(countRows('video')).toBe(1)
    expect(countRows('singleImage')).toBe(1)
    expect(broadcastSpy).toHaveBeenCalledTimes(1)
  })

  it('T-01: StorageBinding await 中 Close → 唯一 DRAFT_SESSION_REVOKED，零写库/零广播', async () => {
    const { draftToken } = prepSuccessCase()
    const binding = pauseStorageBinding()
    const ipc = handler()
    const p = ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    await binding.waitUntilEntered(p)
    draftSession.revokeDraftSession(draftToken, 1)
    binding.release({ success: true, data: { binding: fakeBinding() } })
    const res = await p
    expect(res.ok).toBe(false)
    expect(res.code).toBe('DRAFT_SESSION_REVOKED')
    expect(countRows('media_groups')).toBe(0)
    expect(countRows('media_group_members')).toBe(0)
    expect(countRows('singleImage')).toBe(0)
    expect(broadcastSpy).not.toHaveBeenCalled()
  })

  it('T-02: 同 sender 两个 draft，关闭 A 只撤销 A，B 仍 active', () => {
    const { draftToken: aToken } = prepSuccessCase()
    const snap = { policyId: 'video', policyVersion: 1, strategy: 'all-files', extensionsSnapshot: policy.CLASS_IMPORT_POLICY.Video.extensions }
    const tok2 = sourceToken.createSourceToken({ webContentsId: 1 }, 'folder', 'videos', 'Video', snap, 'C:/b', 'b', '')
    const dr2 = draftSession.createDraftSession({ webContentsId: 1 }, tok2.sourceToken, 'videos', 'Video', snap, 'C:/b', [])
    draftSession.revokeDraftSession(aToken, 1)
    expect(draftSession.getSession(aToken).state).toBe('revoked')
    const insp = draftSession.inspectActiveSession(dr2.draftSessionToken, 1)
    expect(insp.ok).toBe(true)
    const beg = draftSession.beginCommit(dr2.draftSessionToken, 1, insp.revision)
    expect(beg.ok).toBe(true)
  })

  it('T-03: fresh resolution/prep await 中父 source revoke → DRAFT_SESSION_REVOKED，零写库/广播', async () => {
    const { token, draftToken } = prepSuccessCase()
    const binding = pauseStorageBinding()
    const ipc = handler()
    const p = ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    await binding.waitUntilEntered(p)
    sourceToken.revokeSource(token, 'revoked')
    draftSession.revokeBySource(token)
    binding.release({ success: true, data: { binding: fakeBinding() } })
    const res = await p
    expect(res.ok).toBe(false)
    expect(res.code).toBe('DRAFT_SESSION_REVOKED')
    expect(countRows('singleImage')).toBe(0)
    expect(broadcastSpy).not.toHaveBeenCalled()
  })

  it('T-04: StorageBinding await 中 session TTL 到期 → 唯一 DRAFT_SESSION_EXPIRED，零写库/广播', async () => {
    const { draftToken } = prepSuccessCase()
    const binding = pauseStorageBinding()
    const ipc = handler()
    const p = ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    await binding.waitUntilEntered(p)
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + draftSession.DRAFT_SESSION_TTL_MS + 1000)
    draftSession.evictExpired()
    binding.release({ success: true, data: { binding: fakeBinding() } })
    nowSpy.mockRestore()
    const res = await p
    expect(res.ok).toBe(false)
    expect(res.code).toBe('DRAFT_SESSION_EXPIRED')
    expect(countRows('media_groups')).toBe(0)
    expect(countRows('media_group_members')).toBe(0)
    expect(countRows('singleImage')).toBe(0)
    expect(broadcastSpy).not.toHaveBeenCalled()
  })

  it('T-05: 父 source TTL 到期 → source=expired，子 draft=expired，pending handler 唯一 DRAFT_SESSION_EXPIRED', async () => {
    const { token, draftToken } = prepSuccessCase()
    const binding = pauseStorageBinding()
    const ipc = handler()
    const p = ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    await binding.waitUntilEntered(p)
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + sourceToken.SOURCE_TOKEN_TTL_MS + 1000)
    sourceToken.expireSource(token)
    binding.release({ success: true, data: { binding: fakeBinding() } })
    nowSpy.mockRestore()
    const res = await p
    expect(res.ok).toBe(false)
    expect(res.code).toBe('DRAFT_SESSION_EXPIRED')
    const st = sourceToken.getSourceToken(token)
    expect(st.ok).toBe(true)
    expect(st.source.revokeReason).toBe('expired')
    expect(draftSession.getSession(draftToken).state).toBe('expired')
    expect(countRows('singleImage')).toBe(0)
    expect(broadcastSpy).not.toHaveBeenCalled()
  })

  it('T-07: 事务成功后 finishCommitConsumed stale → 数据保留、零广播、DATABASE_ERROR、不补偿删除', async () => {
    const { draftToken } = prepSuccessCase()
    const ipc = handler()
    const spy = vi.spyOn(draftSession, 'finishCommitConsumed').mockReturnValue({ ok: false, code: 'DRAFT_SESSION_ATTEMPT_STALE' } as never)
    const res = await ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    spy.mockRestore()
    expect(res.ok).toBe(false)
    expect(res.code).toBe('DATABASE_ERROR')
    expect(countRows('media_groups')).toBe(1)
    expect(countRows('media_group_members')).toBe(2)
    expect(countRows('singleImage')).toBe(1)
    expect(broadcastSpy).not.toHaveBeenCalled()
  })

  it('同步复核失败（主文件在 prep 后被删除）→ 原业务错误、session=failed、二次提交 DRAFT_SESSION_FAILED', async () => {
    const { draftToken, mainP } = prepSuccessCase()
    const binding = pauseStorageBinding()
    const ipc = handler()
    const p = ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    await binding.waitUntilEntered(p)
    fs.rmSync(mainP)
    binding.release({ success: true, data: { binding: fakeBinding() } })
    const res = await p
    expect(res.ok).toBe(false)
    expect(res.code).toBe('FILE_CHANGED')
    expect(draftSession.getSession(draftToken).state).toBe('failed')
    const rep = await ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    expect(rep.ok).toBe(false)
    expect(rep.code).toBe('DRAFT_SESSION_FAILED')
  })

  it('Close 当前 draft（经 media-group-revoke-draft IPC）→ A revoked，同 sender B 仍 active', async () => {
    const { draftToken: aToken } = prepSuccessCase()
    const snap = { policyId: 'video', policyVersion: 1, strategy: 'all-files', extensionsSnapshot: policy.CLASS_IMPORT_POLICY.Video.extensions }
    const tok2 = sourceToken.createSourceToken({ webContentsId: 1 }, 'folder', 'videos', 'Video', snap, 'C:/b', 'b', '')
    const dr2 = draftSession.createDraftSession({ webContentsId: 1 }, tok2.sourceToken, 'videos', 'Video', snap, 'C:/b', [])
    const ipc = handler()
    const r = await ipc['media-group-revoke-draft'](mockEvent(), { draftSessionToken: aToken })
    expect(r.ok).toBe(true)
    expect(r.state).toBe('revoked')
    expect(draftSession.getSession(aToken).state).toBe('revoked')
    const insp = draftSession.inspectActiveSession(dr2.draftSessionToken, 1)
    expect(insp.ok).toBe(true)
    expect(draftSession.getSession(dr2.draftSessionToken).state).toBe('active')
  })
  it('T-06: sender destroyed → DRAFT_SESSION_NOT_FOUND，零写库/广播', async () => {
    const { draftToken } = prepSuccessCase()
    draftSession.deleteBySender(1)
    sourceToken.deleteBySender(1)
    const ipc = handler()
    const res = await ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('DRAFT_SESSION_NOT_FOUND')
    expect(broadcastSpy).not.toHaveBeenCalled()
  })

  it('T-08: prep 失败 + await 中已撤销 → 权威 DRAFT_SESSION_REVOKED 优先', async () => {
    const { draftToken } = prepSuccessCase()
    const binding = pauseStorageBinding()
    const ipc = handler()
    const p = ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    await binding.waitUntilEntered(p)
    draftSession.revokeDraftSession(draftToken, 1)
    binding.release({ success: false, error: { code: 'STORAGE_ENUMERATION_FAILED', message: 'x' } })
    const res = await p
    expect(res.ok).toBe(false)
    expect(res.code).toBe('DRAFT_SESSION_REVOKED')
  })

  it('T-09: candidateId 不属于 session → 在 beginCommit 前拒绝，session 保持 active', async () => {
    const { draftToken } = prepSuccessCase()
    const ipc = handler()
    const badConfirmed = [{ groupCandidateId: 'g1', members: [ { candidateId: 'c1', role: 'main' }, { candidateId: 'nope', role: 'cover' } ] }]
    const res = await ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: badConfirmed })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('CANDIDATE_VALIDATION_FAILED')
    expect(draftSession.getSession(draftToken).state).toBe('active')
  })

  it('T-10: 双击提交只执行一次事务与一次广播', async () => {
    const { draftToken } = prepSuccessCase()
    const ipc = handler()
    const first = ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    const second = ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    const r1 = await first; const r2 = await second
    expect(r1.ok).toBe(true)
    expect(r2.ok).toBe(false)
    expect(r2.code).toBe('DRAFT_SESSION_COMMITTING')
    expect(broadcastSpy).toHaveBeenCalledTimes(1)
    expect(countRows('media_groups')).toBe(1)
    expect(countRows('media_group_members')).toBe(2)
  })
})

// ============================================================================
describe('round23 commit-revocation-gate — 新鲜分组状态双向变化 (D-A..D-D)', () => {
  it('D-A: 扫描 alreadyGrouped=true、提交前已取消分组 → 不提前拒绝，成功建组', async () => {
    const { draftToken, groups } = prepSuccessCase()
    groups[0].members[0].alreadyGrouped = true
    setSessionGroups(draftToken, groups)
    const ipc = handler()
    const res = await ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    expect(res.ok).toBe(true)
    expect(res.data.createdGroupIds.length).toBe(1)
  })

  it('D-B: 扫描未分组、提交前被分组 → RESOURCE_ALREADY_GROUPED，零新建/广播', async () => {
    const { draftToken } = prepSuccessCase()
    const now = nowISO
    const db = openDb()
    db.prepare('INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)').run('mg_existing','videos','videos::manual::mg_existing','E',now,now)
    db.prepare('INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)').run('mgm_ex','mg_existing','video','v1','main',0,now,now)
    db.close()
    const ipc = handler()
    const res = await ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    expect(res.ok).toBe(false)
    expect(res.failures.some((f: any) => f.code === 'RESOURCE_ALREADY_GROUPED')).toBe(true)
    expect(countRows('media_groups')).toBe(1)
    expect(countRows('media_group_members')).toBe(1)
    expect(broadcastSpy).not.toHaveBeenCalled()
  })

  it('D-C: 旧 existingReference 指向行已删除 → 不沿用，主视频未命中组失败', async () => {
    const { draftToken, groups } = prepSuccessCase()
    const db = openDb(); db.prepare('DELETE FROM video WHERE id=?').run('v1'); db.close()
    groups[0].members[0].existingReference = { resourceType: 'video', resourceId: 'v1' }
    groups[0].members[0].alreadyImported = true
    setSessionGroups(draftToken, groups)
    const ipc = handler()
    const res = await ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    expect(res.ok).toBe(false)
    expect(res.failures.some((f: any) => f.code === 'MAIN_NOT_IMPORTED')).toBe(true)
    expect(countRows('media_groups')).toBe(0)
  })

  it('D-D: 无 existingReference、提交前 DB 新增同路径资源 → 复用，不重复创建', async () => {
    const { draftToken, groups } = prepSuccessCase()
    groups[0].members[0].existingReference = null
    groups[0].members[0].alreadyImported = false
    setSessionGroups(draftToken, groups)
    const ipc = handler()
    const res = await ipc['media-group-commit-draft'](mockEvent(), { draftSessionToken: draftToken, confirmed: confirmedDefault() })
    expect(res.ok).toBe(true)
    expect(res.data.referencedExistingCount).toBe(1)
    expect(res.data.createdCompanionCount).toBe(1)
    expect(countRows('video')).toBe(1)
    expect(countRows('singleImage')).toBe(1)
  })
})

// ============================================================================
describe('round23 commit-revocation-gate — 容量与 TTL 确定性 (CAP-A..CAP-E)', () => {
  const snap = () => ({ policyId: 'video', policyVersion: 1, strategy: 'all-files', extensionsSnapshot: policy.CLASS_IMPORT_POLICY.Video.extensions })
  it('CAP-A: 39 tombstone + 1 committing 满载，第 41 个 → DRAFT_SESSION_CAPACITY_EXCEEDED，原 40 个不变', () => {
    sourceToken.__reset(); draftSession.__reset()
    for (let i = 0; i < 39; i++) {
      const dr = draftSession.createDraftSession({ webContentsId: 1 }, 'src' + i, 'videos', 'Video', snap(), 'C:/x' + i, [])
      draftSession.revokeDraftSession(dr.draftSessionToken, 1)
    }
    const dr40 = draftSession.createDraftSession({ webContentsId: 1 }, 'src40', 'videos', 'Video', snap(), 'C:/x40', [])
    const beg = draftSession.beginCommit(dr40.draftSessionToken, 1, 0)
    expect(beg.ok).toBe(true)
    expect(draftSession.__size()).toBe(40)
    const dr41 = draftSession.createDraftSession({ webContentsId: 1 }, 'src41', 'videos', 'Video', snap(), 'C:/x41', [])
    expect(dr41.code).toBe('DRAFT_SESSION_CAPACITY_EXCEEDED')
    expect(draftSession.__size()).toBe(40)
  })

  it('CAP-B: committing 越过 TTL → 唯一 DRAFT_SESSION_EXPIRED（非 NOT_FOUND）', () => {
    sourceToken.__reset(); draftSession.__reset()
    const dr = draftSession.createDraftSession({ webContentsId: 1 }, 'src', 'videos', 'Video', snap(), 'C:/x', [])
    const beg = draftSession.beginCommit(dr.draftSessionToken, 1, 0)
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + draftSession.DRAFT_SESSION_TTL_MS + 1000)
    draftSession.evictExpired()
    const st = draftSession.getSession(dr.draftSessionToken)
    expect(st).not.toBe(null)
    expect(st.state).toBe('expired')
    const a = draftSession.assertCommitStillAuthorized(dr.draftSessionToken, beg.commitAttemptId, 1, sourceToken)
    expect(a.ok).toBe(false)
    expect(a.code).toBe('DRAFT_SESSION_EXPIRED')
    nowSpy.mockRestore()
  })

  it('CAP-C: tombstoneUntil 到期后 GC 只删到期项，之后可成功创建', () => {
    sourceToken.__reset(); draftSession.__reset()
    const s1 = snap();
    const dr = draftSession.createDraftSession({ webContentsId: 1 }, 'src', 'videos', 'Video', s1, 'C:/a', [])
    draftSession.revokeDraftSession(dr.draftSessionToken, 1)
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + draftSession.SESSION_GC_TTL_MS + 1000)
    draftSession.evictExpired()
    expect(draftSession.getSession(dr.draftSessionToken)).toBe(null)
    const dr2 = draftSession.createDraftSession({ webContentsId: 1 }, 'src2', 'videos', 'Video', s1, 'C:/b', [])
    expect(dr2.ok).toBe(true)
    nowSpy.mockRestore()
  })

  it('CAP-D: source store 满 → SOURCE_TOKEN_CAPACITY_EXCEEDED，既有 source 不受影响', () => {
    sourceToken.__reset(); draftSession.__reset()
    for (let i = 0; i < sourceToken.MAX_SOURCE_TOKENS; i++) {
      const t = sourceToken.createSourceToken({ webContentsId: 2 }, 'file', 'videos', 'Video', snap(), 'C:/s' + i, 'x', '.mp4')
      expect(t.ok).toBe(true)
    }
    const r = sourceToken.createSourceToken({ webContentsId: 2 }, 'file', 'videos', 'Video', snap(), 'C:/s_over', 'x', '.mp4')
    expect(r.code).toBe('SOURCE_TOKEN_CAPACITY_EXCEEDED')
    expect(sourceToken.__size()).toBe(sourceToken.MAX_SOURCE_TOKENS)
  })

  it('CAP-E: 容量压力下 Close → 唯一 REVOKED，终态保留', () => {
    sourceToken.__reset(); draftSession.__reset()
    for (let i = 0; i < 39; i++) {
      const dr = draftSession.createDraftSession({ webContentsId: 1 }, 'src' + i, 'videos', 'Video', snap(), 'C:/x' + i, [])
      draftSession.revokeDraftSession(dr.draftSessionToken, 1)
    }
    const dr = draftSession.createDraftSession({ webContentsId: 1 }, 'src40', 'videos', 'Video', snap(), 'C:/x40', [])
    const beg = draftSession.beginCommit(dr.draftSessionToken, 1, 0)
    expect(beg.ok).toBe(true)
    draftSession.revokeDraftSession(dr.draftSessionToken, 1)
    expect(draftSession.getSession(dr.draftSessionToken).state).toBe('revoked')
    expect(draftSession.__size()).toBe(40)
    const rep = draftSession.beginCommit(dr.draftSessionToken, 1, 0)
    expect(rep.ok).toBe(false)
    expect(rep.code).toBe('DRAFT_SESSION_REVOKED')
  })
})
// Explicit Windows runtime for these existing drive-letter IPC page fixtures.
// Native Linux allow/deny behavior is covered in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
