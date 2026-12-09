/**
 * MediaGroup IPC tests — Phase 16 Round B
 * Temp file DB + temp media dirs. No real SaveData access.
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

// Fake StorageBinding service injected via handlers.__setStorageBindingService
function fakeBindingService() {
  return {
    createStorageBinding: vi.fn(async () => ({
      success: true,
      data: { binding: {
        version: 1, stableId: 'vol-test', identitySource: 'volume-guid', identityReliable: true,
        relativePath: 'x', entryKind: 'file', originalDriveLetter: null, volumeLabelHint: null,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      } },
    })),
  }
}

import { makeTrustedSender } from './helpers/trusted-sender'

const repo = require('../../electron/database/media-group-repository')
const handlers = require('../../electron/ipc/media-group-handlers')
const vsf = require('../../electron/utils/validate-sender-frame')
const rootToken = require('../../electron/services/root-token')
const scanner = require('../../electron/services/group-candidate-scanner')

function mockIpcMain() { const h: Record<string,Function>={}; const c: string[]=[]; return { handle(ch:string,fn:Function){h[ch]=fn;c.push(ch)},getHandlers(){return h},getCalls(){return c} } }
/** 同一 senderId 复用同一登记对象，保证统一 IPC 门禁的严格身份校验通过 */
const senderCache: Record<number, ReturnType<typeof makeTrustedSender>> = {}
function mockEvent(senderId=1) {
  if (!senderCache[senderId]) senderCache[senderId] = makeTrustedSender({ id: senderId })
  return { senderFrame:{parent:null,url:'file:///C:/test/dist/index.html'}, sender: senderCache[senderId] }
}

const ALL_CHANNELS = ['media-group-create','media-group-get','media-group-list','media-group-list-ungrouped','media-group-add-member','media-group-remove-member','media-group-change-role','media-group-change-main','media-group-merge','media-group-split','media-group-dissolve','media-group-select-scan-root','media-group-start-scan','media-group-confirm-candidates','media-group-get-by-resource','media-group-start-draft-scan-from-import-source','media-group-commit-draft','media-group-revoke-draft','media-group-read-members','media-group-commit-smart-packages','media-group-list-gallery','media-group-read-gallery']

const SOURCE_OP_ID = '00000000-0000-4000-8000-000000000000'

let tmp: TempDir; let dbPath: string; let mediaDir: string

function openDb() { return new Database(dbPath) }

function seedCategories(db: Database.Database) {
  const now = new Date().toISOString()
  db.prepare(`INSERT OR REPLACE INTO categories (id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('videos','system','电影','videos','','','','["video"]',5,0,0,now,now)
}

function touch(relPath: string, size = 100) {
  const p = path.join(mediaDir, relPath)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, Buffer.alloc(size))
}

/** Create rootToken for a sender and return { token, rootRealPath } */
function createTokenFor(senderId: number) {
  const rootRealPath = fs.realpathSync(mediaDir)
  return { token: rootToken.createRootToken(senderId, rootRealPath), rootRealPath }
}

/** Run start-scan through the real handler and return scanSessionId + groups */
async function doStartScan(ipc: any, senderId = 1) {
  const { token } = createTokenFor(senderId)
  const r = await ipc.getHandlers()['media-group-start-scan'](mockEvent(senderId), { pageId: 'videos', rootToken: token })
  return r
}

beforeEach(() => {
  tmp = createTempDir(); dbPath = path.join(tmp.path, 'test.db')
  mediaDir = path.join(tmp.path, 'media'); fs.mkdirSync(mediaDir, { recursive: true })
  const db = new Database(dbPath)
  const v6 = require('../../electron/database/migrations/migrations/006-media-groups')
  for (const t of ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder'])
    db.exec(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec('CREATE TABLE IF NOT EXISTS videos_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
  db.exec(`CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, kind TEXT, displayName TEXT, nameKey TEXT, icon TEXT, color TEXT, description TEXT, allowedResourceTypes TEXT, sortOrder INTEGER, isHidden INTEGER, version INTEGER, createdAt TEXT, updatedAt TEXT)`)
  db.exec(`CREATE TABLE IF NOT EXISTS category_members (categoryId TEXT, resourceType TEXT, resourceId TEXT, addedAt TEXT, PRIMARY KEY (categoryId, resourceType, resourceId))`)
  v6.up(db)
  seedCategories(db)
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)`).run('v1', JSON.stringify({ id:'v1',resourceType:'video',name:'M',description:'',series:'',tags:[],actors:[],resourcePath:'/m/v1.mp4',thumbnail:'',duration:0,visitedSessions:[],addedDate:now,rating:0,comment:'',isFavorite:false,storageBinding:null,parentFolderId:null }), now)
  db.prepare('INSERT INTO videos_page (id, resourceType, resourceId) VALUES (?,?,?)').run('videos::v1', 'video', 'v1')
  db.prepare(`INSERT INTO singleImage (id, jsonData, timestamp) VALUES (?,?,?)`).run('s1', JSON.stringify({ id:'s1',resourceType:'singleImage',name:'C',description:'',author:'',tags:[],resourcePath:'/m/s1.jpg',visitedSessions:[],addedDate:now,rating:0,comment:'',isFavorite:false,storageBinding:null,parentFolderId:null }), now)
  db.close()
  repo.__setDbFactory(() => new Database(dbPath))
  handlers.__setDbFactory(() => new Database(dbPath))
  handlers.__setStorageBindingService(fakeBindingService())
  vsf.configureSenderValidation({ isDev: false, indexPath: 'C:\\test\\dist\\index.html' })
  rootToken.__reset()
  scanner.__resetSessions()
})
afterEach(() => {
  repo.__resetDbFactory(); handlers.__resetDbFactory()
  try { tmp.cleanup() } catch (_) {}
})

// ============================================================================
describe('MediaGroup IPC — channels', () => {
  it('IPC-01: 22 channels registered', () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    expect(ipc.getCalls().length).toBe(22)
    for (const ch of ALL_CHANNELS) expect(ipc.getCalls()).toContain(ch)
  })
})

// ============================================================================
describe('MediaGroup IPC — senderFrame unauthorized (15 tests)', () => {
  const CHANNEL_INPUTS: Array<[string, unknown]> = [
    ['media-group-create', { pageId:'videos',members:[],sourceOpId:SOURCE_OP_ID }],
    ['media-group-get', { groupId:'mg_x' }],
    ['media-group-list', { pageId:'videos' }],
    ['media-group-list-ungrouped', { pageId:'videos' }],
    ['media-group-add-member', { groupId:'mg_x',resourceType:'video',resourceId:'y',role:'cover',expectedVersion:0,sourceOpId:SOURCE_OP_ID }],
    ['media-group-remove-member', { groupId:'mg_x',memberId:'mgm_y',expectedVersion:0,sourceOpId:SOURCE_OP_ID }],
    ['media-group-change-role', { groupId:'mg_x',memberId:'mgm_y',newRole:'cover',expectedVersion:0,sourceOpId:SOURCE_OP_ID }],
    ['media-group-change-main', { groupId:'mg_x',newMainMemberId:'mgm_y',expectedVersion:0,sourceOpId:SOURCE_OP_ID }],
    ['media-group-merge', { sourceGroupIds:['mg_a'],targetGroupId:'mg_b',expectedVersions:{},sourceOpId:SOURCE_OP_ID }],
    ['media-group-split', { groupId:'mg_x',memberIds:['mgm_y'],newGroupMainMemberId:'mgm_y',expectedVersion:0,sourceOpId:SOURCE_OP_ID }],
    ['media-group-dissolve', { groupId:'mg_x',expectedVersion:0,sourceOpId:SOURCE_OP_ID }],
    ['media-group-select-scan-root', {}],
    ['media-group-start-scan', { pageId:'videos',rootToken:'tok' }],
    ['media-group-confirm-candidates', { scanSessionId:'s',confirmed:[],sourceOpId:SOURCE_OP_ID }],
    ['media-group-get-by-resource', { resourceType:'video',resourceId:'x' }],
  ]
  for (const [ch, input] of CHANNEL_INPUTS) {
    it(`IPC-${100 + ALL_CHANNELS.indexOf(ch)}: ${ch} → UNAUTHORIZED`, async () => {
      const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
      const r = await ipc.getHandlers()[ch]({ senderFrame: null }, input)
      expect(r.code).toBe('UNAUTHORIZED')
    })
  }
})

// ============================================================================
describe('MediaGroup IPC — input validation', () => {
  it('IPC-20: invalid input null → INVALID_INPUT', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    expect((await ipc.getHandlers()['media-group-create'](mockEvent(), null)).code).toBe('INVALID_INPUT')
  })
  it('IPC-21: invalid sourceOpId → INVALID_INPUT', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-create'](mockEvent(), { pageId:'videos',members:[{resourceType:'video',resourceId:'x',role:'main'},{resourceType:'singleImage',resourceId:'y',role:'cover'}],sourceOpId:'bad' })
    expect(r.code).toBe('INVALID_INPUT')
  })
  it('IPC-22: merge empty sources → INVALID_INPUT', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-merge'](mockEvent(), { sourceGroupIds:[],targetGroupId:'x',expectedVersions:{},sourceOpId:SOURCE_OP_ID })
    expect(r.code).toBe('INVALID_INPUT')
  })
  it('IPC-23: merge missing expectedVersions → INVALID_INPUT', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-merge'](mockEvent(), { sourceGroupIds:['a'],targetGroupId:'x',expectedVersions:null,sourceOpId:SOURCE_OP_ID })
    expect(r.code).toBe('INVALID_INPUT')
  })
  it('IPC-24: confirm forbidden absolutePath → INVALID_INPUT', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(), { scanSessionId:'x',confirmed:[{groupCandidateId:'g1',members:[{candidateId:'c1',selected:true}]}],sourceOpId:SOURCE_OP_ID,absolutePath:'/bad' })
    expect(r.code).toBe('INVALID_INPUT')
  })
  it('IPC-25: confirm forbidden existingReference → INVALID_INPUT', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(), { scanSessionId:'x',confirmed:[{groupCandidateId:'g1',members:[{candidateId:'c1',selected:true}]}],sourceOpId:SOURCE_OP_ID,existingReference:{resourceType:'video',resourceId:'x'} })
    expect(r.code).toBe('INVALID_INPUT')
  })
  it('IPC-26: confirm invalid commonTags type → INVALID_INPUT', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(), { scanSessionId:'x',confirmed:[{groupCandidateId:'g1',members:[{candidateId:'c1',selected:true}]}],sourceOpId:SOURCE_OP_ID,commonTags:'bad' })
    expect(r.code).toBe('INVALID_INPUT')
  })
  it('IPC-27: start-scan rejects renderer rootPath', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const { token } = createTokenFor(1)
    const r = await ipc.getHandlers()['media-group-start-scan'](mockEvent(), { pageId:'videos',rootToken:token,rootPath:'/evil' })
    expect(r.code).toBe('INVALID_INPUT')
  })
  it('IPC-28: start-scan rejects empty rootPath field', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const { token } = createTokenFor(1)
    const r = await ipc.getHandlers()['media-group-start-scan'](mockEvent(), { pageId:'videos',rootToken:token,rootPath:'' })
    expect(r.code).toBe('INVALID_INPUT')
  })
})

// ============================================================================
describe('MediaGroup IPC — rootToken security', () => {
  it('IPC-30: cross-sender consume → ROOT_TOKEN_EXPIRED', () => {
    const { token } = createTokenFor(1)
    const r = rootToken.consumeRootToken(token, 2)
    expect(r.ok).toBe(false); expect(r.code).toBe('ROOT_TOKEN_EXPIRED')
  })
  it('IPC-31: cross-sender attempt does not delete owner token', () => {
    const { token } = createTokenFor(1)
    rootToken.consumeRootToken(token, 2) // failed attempt
    const r = rootToken.consumeRootToken(token, 1)
    expect(r.ok).toBe(true) // owner can still consume
  })
  it('IPC-32: single-use — replay fails after owner consume', () => {
    const { token } = createTokenFor(1)
    expect(rootToken.consumeRootToken(token, 1).ok).toBe(true)
    const r2 = rootToken.consumeRootToken(token, 1)
    expect(r2.ok).toBe(false); expect(r2.code).toBe('ROOT_TOKEN_EXPIRED')
  })
  it('IPC-33: unknown token → ROOT_TOKEN_EXPIRED', () => {
    const r = rootToken.consumeRootToken('nope', 1)
    expect(r.ok).toBe(false); expect(r.code).toBe('ROOT_TOKEN_EXPIRED')
  })
  it('IPC-34: deleteTokensByWebContentsId removes tokens', () => {
    const { token } = createTokenFor(1)
    rootToken.deleteTokensByWebContentsId(1)
    expect(rootToken.consumeRootToken(token, 1).ok).toBe(false)
  })
  it('IPC-35: rootToken expires after 300s TTL and is evicted', () => {
    const baseTime = 1_700_000_000_000
    const spy = vi.spyOn(Date, 'now').mockReturnValue(baseTime)
    rootToken.__reset()
    try {
      const { token } = createTokenFor(1)
      // Token works at baseTime
      const r1 = rootToken.consumeRootToken(token, 1)
      expect(r1.ok).toBe(true) // consumed

      // Create a new token, then fast-forward past TTL
      const { token: token2 } = createTokenFor(1) // createdAt = baseTime
      spy.mockReturnValue(baseTime + 301_000)

      const r2 = rootToken.consumeRootToken(token2, 1)
      expect(r2.ok).toBe(false)
      expect(r2.code).toBe('ROOT_TOKEN_EXPIRED')

      // Verify token is no longer in storage (evicted)
      const r3 = rootToken.consumeRootToken(token2, 1)
      expect(r3.code).toBe('ROOT_TOKEN_EXPIRED')
    } finally {
      spy.mockRestore()
    }
  })
})

// ============================================================================
describe('MediaGroup IPC — ScanSession security', () => {
  it('IPC-40: cross-sender session → SESSION_NOT_FOUND', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    touch('Movie.mp4'); touch('Movie.jpg')
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(2), { scanSessionId:r.data.scanSessionId,confirmed:[{groupCandidateId:'g',members:[{candidateId:'c',selected:true}]}],sourceOpId:SOURCE_OP_ID })
    expect(c.code).toBe('SESSION_NOT_FOUND')
  })
  it('IPC-41: session preserved after confirm failure (allows retry)', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    touch('Show.S01E01.mp4'); touch('Show.S01E01.srt')
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    // Confirm with only 1 member selected → GROUP_TOO_SMALL failure
    const g = r.data.groups[0]
    const main = g.members.find((m: any) => m.suggestedRole === 'main')
    const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), { scanSessionId:r.data.scanSessionId,confirmed:[{groupCandidateId:g.groupCandidateId,members:[{candidateId:main.candidateId,selected:true}]}],sourceOpId:SOURCE_OP_ID })
    expect(c.code).toBe('CANDIDATE_VALIDATION_FAILED')
    // Session still exists — can retry
    const sr = scanner.getScanSession(r.data.scanSessionId, 1)
    expect(sr.ok).toBe(true)
  })
  it('IPC-43: ScanSession expires after 300s TTL and is evicted', () => {
    const baseTime = 1_700_000_000_000
    const spy = vi.spyOn(Date, 'now').mockReturnValue(baseTime)
    scanner.__resetSessions()
    try {
      const sid = scanner.createScanSession({ webContentsId: 1 }, 'videos', '/fake/root', [])
      // Fast-forward past TTL
      spy.mockReturnValue(baseTime + 301_000)
      const sr = scanner.getScanSession(sid, 1)
      expect(sr.ok).toBe(false)
      expect(sr.code).toBe('SESSION_NOT_FOUND')
      // Verify session removed from internal storage
      const sr2 = scanner.getScanSession(sid, 1)
      expect(sr2.code).toBe('SESSION_NOT_FOUND')
    } finally {
      spy.mockRestore()
    }
  })
  it('IPC-42: session deleted after successful confirm', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    touch('Movie.mp4'); touch('Movie.jpg')
    const r = await doStartScan(ipc, 1)
    const g = r.data.groups[0]
    const sel = g.members.filter((m: any) => m.selected).map((m: any) => ({ candidateId: m.candidateId, selected: true }))
    const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), { scanSessionId:r.data.scanSessionId,confirmed:[{groupCandidateId:g.groupCandidateId,members:sel}],sourceOpId:SOURCE_OP_ID })
    expect(c.ok).toBe(true)
    expect(c.data.groupIds.length).toBe(1)
    const sr = scanner.getScanSession(r.data.scanSessionId, 1)
    expect(sr.ok).toBe(false)
  })
})

// ============================================================================
describe('MediaGroup IPC — shared companion confirm (real flow)', () => {
  function setupSharedScenario() {
    touch('Show.S01E01.mp4'); touch('Show.S01E01.srt')
    touch('Show.S01E02.mp4'); touch('Show.S01E02.srt')
    touch('Show-cover.jpg')
  }
  function findCoverCid(groups: any[]) {
    return groups[0].members.find((m: any) => m.relativeDisplayPath.includes('cover'))!.candidateId
  }

  it('IPC-50: shared cid selected in both groups → CANDIDATE_VALIDATION_FAILED + zero DB writes', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    setupSharedScenario()
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    const g1 = r.data.groups.find((g: any) => g.members.some((m: any) => m.relativeDisplayPath.includes('S01E01')))
    const g2 = r.data.groups.find((g: any) => g.members.some((m: any) => m.relativeDisplayPath.includes('S01E02')))
    const coverCid = findCoverCid(r.data.groups)
    // Select EVERY member of both groups (main+srt+cover) — cover appears selected in both
    const buildAll = (g: any) => g.members.map((m: any) => ({ candidateId: m.candidateId, selected: true }))
    const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), {
      scanSessionId: r.data.scanSessionId,
      confirmed: [
        { groupCandidateId: g1.groupCandidateId, members: buildAll(g1) },
        { groupCandidateId: g2.groupCandidateId, members: buildAll(g2) },
      ],
      sourceOpId: SOURCE_OP_ID,
    })
    expect(c.ok).toBe(false)
    expect(c.code).toBe('CANDIDATE_VALIDATION_FAILED')
    // failure must reference the real shared candidateId
    expect(c.failures[0].candidateId).toBe(coverCid)
    // Zero DB writes
    const db = openDb()
    expect(db.prepare('SELECT COUNT(*) AS c FROM media_groups').get().c).toBe(0)
    expect(db.prepare('SELECT COUNT(*) AS c FROM media_group_members').get().c).toBe(0)
    db.close()
  })

  it('IPC-51: shared cid selected in ONE group only → full success + DB records', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    setupSharedScenario()
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    const g1 = r.data.groups.find((g: any) => g.members.some((m: any) => m.relativeDisplayPath.includes('S01E01')))
    const g2 = r.data.groups.find((g: any) => g.members.some((m: any) => m.relativeDisplayPath.includes('S01E02')))
    const coverCid = findCoverCid(r.data.groups)
    // Group1: select everything (incl. cover). Group2: select everything EXCEPT cover.
    const buildAll = (g: any) => g.members.map((m: any) => ({ candidateId: m.candidateId, selected: true }))
    const buildWithoutCover = (g: any) => g.members
      .filter((m: any) => m.candidateId !== coverCid)
      .map((m: any) => ({ candidateId: m.candidateId, selected: true }))
    const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), {
      scanSessionId: r.data.scanSessionId,
      confirmed: [
        { groupCandidateId: g1.groupCandidateId, members: buildAll(g1) },
        { groupCandidateId: g2.groupCandidateId, members: buildWithoutCover(g2) },
      ],
      sourceOpId: SOURCE_OP_ID,
    })
    expect(c.ok).toBe(true)
    expect(c.data.groupIds.length).toBe(2)
    // DB records exist
    const db = openDb()
    expect(db.prepare('SELECT COUNT(*) AS c FROM media_groups').get().c).toBe(2)
    expect(db.prepare('SELECT COUNT(*) AS c FROM media_group_members').get().c).toBeGreaterThanOrEqual(5)
    db.close()
  })

  it('IPC-52: shared cid unselected in both → exact CANDIDATE_VALIDATION_FAILED (GROUP_TOO_SMALL)', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    setupSharedScenario()
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    // Confirm only the two main videos (cover unselected in both) — each group has 1 member
    const g1 = r.data.groups.find((g: any) => g.members.some((m: any) => m.relativeDisplayPath.includes('S01E01')))
    const g2 = r.data.groups.find((g: any) => g.members.some((m: any) => m.relativeDisplayPath.includes('S01E02')))
    const main1 = g1.members.find((m: any) => m.suggestedRole === 'main')
    const main2 = g2.members.find((m: any) => m.suggestedRole === 'main')
    const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), {
      scanSessionId: r.data.scanSessionId,
      confirmed: [
        { groupCandidateId: g1.groupCandidateId, members: [{ candidateId: main1.candidateId, selected: true }] },
        { groupCandidateId: g2.groupCandidateId, members: [{ candidateId: main2.candidateId, selected: true }] },
      ],
      sourceOpId: SOURCE_OP_ID,
    })
    expect(c.ok).toBe(false)
    expect(c.code).toBe('CANDIDATE_VALIDATION_FAILED')
    expect(c.failures.length).toBeGreaterThan(0)
    expect(c.failures.every((f: any) => f.code === 'GROUP_TOO_SMALL')).toBe(true)
    // Zero DB writes
    const db = openDb()
    expect(db.prepare('SELECT COUNT(*) AS c FROM media_groups').get().c).toBe(0)
    db.close()
  })
})

// ============================================================================
describe('MediaGroup IPC — TOCTOU existingReference', () => {
  function seedExistingOther(id: string, filePath: string) {
    const db = openDb()
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)`).run(id, JSON.stringify({ id, resourceType:'other', name:'Sub', description:'', category:'', tags:[], resourcePath:filePath, coverPath:'', folderSize:0, visitedSessions:[], addedDate:now, rating:0, comment:'', isFavorite:false, storageBinding:null, parentFolderId:null }), now)
    db.close()
  }

  it('IPC-60: existingReference file deleted before confirm → CANDIDATE_VALIDATION_FAILED', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    touch('Movie.mp4')
    const subPath = path.join(mediaDir, 'Movie.srt'); fs.writeFileSync(subPath, 'sub')
    seedExistingOther('ext_del', subPath)
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    // Delete the file after scan
    fs.rmSync(subPath)
    const g = r.data.groups[0]
    const sel = g.members.filter((m: any) => m.selected).map((m: any) => ({ candidateId: m.candidateId, selected: true }))
    const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), { scanSessionId:r.data.scanSessionId,confirmed:[{groupCandidateId:g.groupCandidateId,members:sel}],sourceOpId:SOURCE_OP_ID })
    expect(c.ok).toBe(false)
    expect(c.code).toBe('CANDIDATE_VALIDATION_FAILED')
    const db = openDb()
    expect(db.prepare('SELECT COUNT(*) AS c FROM media_groups').get().c).toBe(0)
    db.close()
  })

  it('IPC-61: existingReference file replaced with different size → CANDIDATE_VALIDATION_FAILED', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    touch('Movie.mp4')
    const subPath = path.join(mediaDir, 'Movie.srt'); fs.writeFileSync(subPath, 'sub')
    seedExistingOther('ext_rep', subPath)
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    // Replace with different size
    fs.writeFileSync(subPath, Buffer.alloc(500))
    const g = r.data.groups[0]
    const sel = g.members.filter((m: any) => m.selected).map((m: any) => ({ candidateId: m.candidateId, selected: true }))
    const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), { scanSessionId:r.data.scanSessionId,confirmed:[{groupCandidateId:g.groupCandidateId,members:sel}],sourceOpId:SOURCE_OP_ID })
    expect(c.ok).toBe(false)
    expect(c.code).toBe('CANDIDATE_VALIDATION_FAILED')
  })

  it('IPC-62: same size but mtime changed after scan → CANDIDATE_VALIDATION_FAILED + zero DB writes', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    touch('Movie.mp4')
    const subPath = path.join(mediaDir, 'Movie.srt'); fs.writeFileSync(subPath, Buffer.alloc(100))
    seedExistingOther('ext_mtime', subPath)
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    // Change mtime only, keep same size
    const newMtime = new Date(Date.now() + 60000)
    fs.utimesSync(subPath, newMtime, newMtime)
    const g = r.data.groups[0]
    const sel = g.members.filter((m: any) => m.selected).map((m: any) => ({ candidateId: m.candidateId, selected: true }))
    const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), { scanSessionId:r.data.scanSessionId,confirmed:[{groupCandidateId:g.groupCandidateId,members:sel}],sourceOpId:SOURCE_OP_ID })
    expect(c.ok).toBe(false)
    expect(c.code).toBe('CANDIDATE_VALIDATION_FAILED')
    // Zero DB writes
    const db = openDb()
    expect(db.prepare('SELECT COUNT(*) AS c FROM media_groups').get().c).toBe(0)
    expect(db.prepare('SELECT COUNT(*) AS c FROM media_group_members').get().c).toBe(0)
    db.close()
  })

  it('IPC-63: path outside root after scan (isPathInsideRoot mock) → CANDIDATE_VALIDATION_FAILED', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    touch('Movie.mp4'); touch('Movie.jpg')
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    const g = r.data.groups[0]
    const sel = g.members.filter((m: any) => m.selected).map((m: any) => ({ candidateId: m.candidateId, selected: true }))
    // Spy on scanner.isPathInsideRoot (CJS module) to simulate path escaping root
    // after scanning. This models a TOCTOU attack where a symlink or junction
    // replaces the original path between scan and confirm.
    const spy = vi.spyOn(scanner, 'isPathInsideRoot').mockReturnValue(false)
    try {
      const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), { scanSessionId:r.data.scanSessionId,confirmed:[{groupCandidateId:g.groupCandidateId,members:sel}],sourceOpId:SOURCE_OP_ID })
      expect(c.ok).toBe(false)
      expect(c.code).toBe('CANDIDATE_VALIDATION_FAILED')
      expect(c.failures.length).toBeGreaterThan(0)
      expect(c.failures.every((f: any) => f.code === 'PATH_OUTSIDE_ROOT')).toBe(true)
      // Zero DB writes
      const db = openDb()
      expect(db.prepare('SELECT COUNT(*) AS c FROM media_groups').get().c).toBe(0)
      db.close()
    } finally {
      spy.mockRestore()
    }
  })
})

// ============================================================================
describe('MediaGroup IPC — broadcast', () => {
  it('IPC-70: successful create broadcasts exactly once with seq/changeType/pageId', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const sent: any[] = []
    const win = { isDestroyed: () => false, webContents: { send: (ch: string, payload: any) => { expect(ch).toBe('media-groups-changed'); sent.push(payload) } } }
    handlers.setGetAllWindows(() => [win])
    const r = await ipc.getHandlers()['media-group-create'](mockEvent(), { pageId:'videos',members:[{resourceType:'video',resourceId:'v1',role:'main'},{resourceType:'singleImage',resourceId:'s1',role:'cover'}],sourceOpId:SOURCE_OP_ID })
    expect(r.ok).toBe(true)
    expect(sent.length).toBe(1)
    expect(sent[0].changeType).toBe('create')
    expect(sent[0].pageId).toBe('videos')
    expect(sent[0].sourceOpId).toBe(SOURCE_OP_ID)
    expect(typeof sent[0].seq).toBe('number')
    expect(sent[0].affectedGroupIds).toEqual([r.data.groupId])
  })

  it('IPC-71: failed operation broadcasts zero times', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const sent: any[] = []
    const win = { isDestroyed: () => false, webContents: { send: (ch: string, p: any) => sent.push(p) } }
    handlers.setGetAllWindows(() => [win])
    // invalid merge
    await ipc.getHandlers()['media-group-merge'](mockEvent(), { sourceGroupIds:[],targetGroupId:'x',expectedVersions:{},sourceOpId:SOURCE_OP_ID })
    expect(sent.length).toBe(0)
  })

  it('IPC-72: seq strictly increases across broadcasts', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const sent: any[] = []
    const win = { isDestroyed: () => false, webContents: { send: (_ch: string, p: any) => sent.push(p) } }
    handlers.setGetAllWindows(() => [win])
    // Seed a second video + singleImage for the second create
    const db = openDb(); const now = new Date().toISOString()
    db.prepare(`INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)`).run('v2', JSON.stringify({ id:'v2',resourceType:'video',name:'M2',description:'',series:'',tags:[],actors:[],resourcePath:'/m/v2.mp4',thumbnail:'',duration:0,visitedSessions:[],addedDate:now,rating:0,comment:'',isFavorite:false,storageBinding:null,parentFolderId:null }), now)
    db.prepare(`INSERT INTO singleImage (id, jsonData, timestamp) VALUES (?,?,?)`).run('s2', JSON.stringify({ id:'s2',resourceType:'singleImage',name:'C2',description:'',author:'',tags:[],resourcePath:'/m/s2.jpg',visitedSessions:[],addedDate:now,rating:0,comment:'',isFavorite:false,storageBinding:null,parentFolderId:null }), now)
    db.close()
    await ipc.getHandlers()['media-group-create'](mockEvent(), { pageId:'videos',members:[{resourceType:'video',resourceId:'v1',role:'main'},{resourceType:'singleImage',resourceId:'s1',role:'cover'}],sourceOpId:SOURCE_OP_ID })
    await ipc.getHandlers()['media-group-create'](mockEvent(), { pageId:'videos',members:[{resourceType:'video',resourceId:'v2',role:'main'},{resourceType:'singleImage',resourceId:'s2',role:'cover'}],sourceOpId:SOURCE_OP_ID })
    expect(sent.length).toBe(2)
    expect(sent[1].seq).toBeGreaterThan(sent[0].seq)
  })

  it('IPC-73: destroyed windows skipped safely', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const alive: any[] = []
    const destroyed = { isDestroyed: () => true, webContents: { send: () => { throw new Error('should not send') } } }
    const win = { isDestroyed: () => false, webContents: { send: (_ch: string, p: any) => alive.push(p) } }
    handlers.setGetAllWindows(() => [destroyed, win])
    await ipc.getHandlers()['media-group-create'](mockEvent(), { pageId:'videos',members:[{resourceType:'video',resourceId:'v1',role:'main'},{resourceType:'singleImage',resourceId:'s1',role:'cover'}],sourceOpId:SOURCE_OP_ID })
    expect(alive.length).toBe(1)
  })
})

// ============================================================================
describe('MediaGroup IPC — webContents destroyed lifecycle', () => {
  it('IPC-90: destroyed webContents cleans up rootToken and ScanSession', () => {
    rootToken.__reset()
    scanner.__resetSessions()
    // Capture the callback that onWebContentsCreated receives
    let capturedCreator: Function | null = null
    const lifecycleCallbacks = {
      onWebContentsCreated: (fn: Function) => { capturedCreator = fn }
    }
    const ipc = mockIpcMain()
    handlers.registerMediaGroupIpcHandlers(ipc, lifecycleCallbacks)
    expect(capturedCreator).not.toBeNull()

    // Create fake WebContents with id and on('destroyed', listener)
    let destroyedListener: Function | null = null
    const fakeWc = {
      id: 99,
      on: (event: string, listener: Function) => {
        if (event === 'destroyed') destroyedListener = listener
      },
    }

    // Trigger the captured creator with fake WebContents (simulates new window)
    capturedCreator!(fakeWc)
    expect(destroyedListener).not.toBeNull()

    // Create rootToken and ScanSession for this webContentsId
    const { token } = createTokenFor(99)
    const sid = scanner.createScanSession({ webContentsId: 99 }, 'videos', '/fake/root', [])

    // Trigger destroyed listener (simulates window close)
    destroyedListener!()

    // Verify rootToken is invalid
    expect(rootToken.consumeRootToken(token, 99).ok).toBe(false)

    // Verify ScanSession returns SESSION_NOT_FOUND
    const sr = scanner.getScanSession(sid, 99)
    expect(sr.ok).toBe(false)
    expect(sr.code).toBe('SESSION_NOT_FOUND')
  })
})

// ============================================================================
describe('MediaGroup IPC — CRUD', () => {
  it('IPC-80: create group via handler', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-create'](mockEvent(), { pageId:'videos',members:[{resourceType:'video',resourceId:'v1',role:'main'},{resourceType:'singleImage',resourceId:'s1',role:'cover'}],sourceOpId:SOURCE_OP_ID })
    expect(r.ok).toBe(true); expect(r.data.groupId).toMatch(/^mg_/)
  })
  it('IPC-80A: rejects a one-member group without persisting a group', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-create'](mockEvent(), {
      pageId: 'videos',
      members: [{ resourceType: 'video', resourceId: 'v1', role: 'main' }],
      sourceOpId: SOURCE_OP_ID,
    })
    expect(r).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    const db = openDb()
    try {
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_groups').get().count).toBe(0)
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_group_members').get().count).toBe(0)
    } finally { if (db.open) db.close() }
  })
  it('IPC-81: get group by id', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const cr = await ipc.getHandlers()['media-group-create'](mockEvent(), { pageId:'videos',members:[{resourceType:'video',resourceId:'v1',role:'main'},{resourceType:'singleImage',resourceId:'s1',role:'cover'}],sourceOpId:SOURCE_OP_ID })
    const r = await ipc.getHandlers()['media-group-get'](mockEvent(), { groupId: cr.data.groupId })
    expect(r.ok).toBe(true); expect(r.data.members.length).toBe(2)
  })
  it('IPC-82: list groups', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    await ipc.getHandlers()['media-group-create'](mockEvent(), { pageId:'videos',members:[{resourceType:'video',resourceId:'v1',role:'main'},{resourceType:'singleImage',resourceId:'s1',role:'cover'}],sourceOpId:SOURCE_OP_ID })
    const r = await ipc.getHandlers()['media-group-list'](mockEvent(), { pageId:'videos' })
    expect(r.ok).toBe(true); expect(r.data.length).toBe(1)
  })
  it('IPC-83: get-by-resource null for ungrouped', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-get-by-resource'](mockEvent(), { resourceType:'video', resourceId:'v1' })
    expect(r.ok).toBe(true); expect(r.data).toBeNull()
  })
  it('IPC-84: dissolve group', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const cr = await ipc.getHandlers()['media-group-create'](mockEvent(), { pageId:'videos',members:[{resourceType:'video',resourceId:'v1',role:'main'},{resourceType:'singleImage',resourceId:'s1',role:'cover'}],sourceOpId:SOURCE_OP_ID })
    const r = await ipc.getHandlers()['media-group-dissolve'](mockEvent(), { groupId:cr.data.groupId,expectedVersion:0,sourceOpId:SOURCE_OP_ID })
    expect(r.ok).toBe(true)
  })
  it('IPC-85: DB fail-closed without factory → DATABASE_ERROR', async () => {
    handlers.__resetDbFactory(); repo.__resetDbFactory()
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-get'](mockEvent(), { groupId:'mg_x' })
    expect(r.code).toBe('DATABASE_ERROR')
  })
})

// ============================================================================
describe('MediaGroup IPC — SQLITE_BUSY and error mapping', () => {
  it('IPC-200: DB factory throws SQLITE_BUSY on openDb → DATABASE_BUSY', async () => {
    handlers.__setDbFactory(() => {
      const err: any = new Error('SQLITE_BUSY: database is locked C:\\Users\\secret\\data.db')
      err.code = 'SQLITE_BUSY'
      throw err
    })
    try {
      const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
      const r = await ipc.getHandlers()['media-group-get-by-resource'](mockEvent(), { resourceType:'video', resourceId:'x' })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('DATABASE_BUSY')
      // Must not leak secret info
      const str = JSON.stringify(r)
      expect(str).not.toContain('secret')
      expect(str).not.toContain('data.db')
      expect(str).not.toContain('C:\\Users')
    } finally {
      handlers.__resetDbFactory()
    }
  })

  it('IPC-201: confirm transaction throws SQLITE_BUSY → DATABASE_BUSY', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    touch('Movie.mp4'); touch('Movie.jpg')
    const r = await doStartScan(ipc, 1)
    expect(r.ok).toBe(true)
    const g = r.data.groups[0]
    const sel = g.members.filter((m: any) => m.selected).map((m: any) => ({ candidateId: m.candidateId, selected: true }))
    const spy = vi.spyOn(repo, 'applyPreparedImportTx').mockImplementation(() => {
      const err: any = new Error('SQLITE_BUSY: database is locked')
      err.code = 'SQLITE_BUSY'
      throw err
    })
    try {
      const c = await ipc.getHandlers()['media-group-confirm-candidates'](mockEvent(1), { scanSessionId:r.data.scanSessionId,confirmed:[{groupCandidateId:g.groupCandidateId,members:sel}],sourceOpId:SOURCE_OP_ID })
      expect(c.ok).toBe(false)
      expect(c.code).toBe('DATABASE_BUSY')
      expect(JSON.stringify(c)).not.toContain('locked')
    } finally {
      spy.mockRestore()
    }
  })

  it('IPC-202: unknown exception with secrets → DATABASE_ERROR without leaking', async () => {
    handlers.__setDbFactory(() => {
      const err: any = new Error('SELECT * FROM video WHERE id = "x" failed at C:\\Users\\secret\\data.db')
      err.stack = 'at Database.prepare (C:\\Users\\secret\\node_modules\\better-sqlite3\\lib\\index.js:123:45)'
      throw err
    })
    try {
      const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
      const r = await ipc.getHandlers()['media-group-get-by-resource'](mockEvent(), { resourceType:'video', resourceId:'x' })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('DATABASE_ERROR')
      const str = JSON.stringify(r)
      expect(str).not.toContain('C:\\Users')
      expect(str).not.toContain('SELECT')
      expect(str).not.toContain('data.db')
      expect(str).not.toContain('better-sqlite3')
      expect(str).not.toContain('secret')
    } finally {
      handlers.__resetDbFactory()
    }
  })

  it('IPC-203: DB constructor throws plain Error → DATABASE_ERROR', async () => {
    handlers.__setDbFactory(() => {
      throw new Error('plain connection failure')
    })
    try {
      const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
      const r = await ipc.getHandlers()['media-group-get-by-resource'](mockEvent(), { resourceType:'video', resourceId:'x' })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('DATABASE_ERROR')
    } finally {
      handlers.__resetDbFactory()
    }
  })


// ============================================================================
describe('MediaGroup IPC — limit/offset validation', () => {
  // All limits: -1, 0, 201, 1.5, 'str', null, {} → INVALID_INPUT
  const BAD_LIMITS = [-1, 0, 201, 1.5, 'abc', null, {}]
  for (const bad of BAD_LIMITS) {
    it('IPC-LIM-'+JSON.stringify(bad)+': limit='+JSON.stringify(bad)+' → INVALID_INPUT for list', async () => {
      const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
      const r = await ipc.getHandlers()['media-group-list'](mockEvent(), { pageId:'videos', limit:bad })
      expect(r.code).toBe('INVALID_INPUT')
    })
  }

  const BAD_OFFSETS = [-1, 1.5, 'abc', null, {}]
  for (const bad of BAD_OFFSETS) {
    it('IPC-OFF-'+JSON.stringify(bad)+': offset='+JSON.stringify(bad)+' → INVALID_INPUT for list', async () => {
      const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
      const r = await ipc.getHandlers()['media-group-list'](mockEvent(), { pageId:'videos', limit:24, offset:bad })
      expect(r.code).toBe('INVALID_INPUT')
    })
  }

  // Valid boundaries: limit=1, limit=200, offset=0
  it('IPC-LIM-OK: limit=1, offset=0 passes', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-list'](mockEvent(), { pageId:'videos', limit:1, offset:0 })
    expect(r.ok).toBe(true)
  })

  // Missing limit/offset uses defaults (no INVALID_INPUT)
  it('IPC-LIM-DEF: missing limit/offset uses defaults', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-list'](mockEvent(), { pageId:'videos' })
    expect(r.ok).toBe(true)
  })

  // list-ungrouped also validates
  for (const bad of [-1, 0, 201]) {
    it('IPC-LIM-UG-'+bad+': limit='+bad+' → INVALID_INPUT for ungrouped', async () => {
      const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
      const r = await ipc.getHandlers()['media-group-list-ungrouped'](mockEvent(), { pageId:'videos', limit:bad })
      expect(r.code).toBe('INVALID_INPUT')
    })
  }

  // ungrouped offset validation
  for (const bad of [-1, 1.5, 'abc', null, {}]) {
    it('IPC-UG-OFF-' + JSON.stringify(bad) + ': ungrouped offset ' + JSON.stringify(bad) + ' → INVALID_INPUT', async () => {
      const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
      const r = await ipc.getHandlers()['media-group-list-ungrouped'](mockEvent(), { pageId: 'videos', limit: 50, offset: bad })
      expect(r.code).toBe('INVALID_INPUT')
    })
  }

  it('IPC-LIM-200: limit=200 legal for list', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-list'](mockEvent(), { pageId: 'videos', limit: 200, offset: 0 })
    expect(r.ok).toBe(true)
  })

  it('IPC-LIM-UG-200: limit=200 legal for ungrouped', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const r = await ipc.getHandlers()['media-group-list-ungrouped'](mockEvent(), { pageId: 'videos', limit: 200, offset: 0 })
    expect(r.ok).toBe(true)
  })

  it('IPC-UG-PAGE: page scope returns the scoped count while the default keeps cross-type attachments', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const page = await ipc.getHandlers()['media-group-list-ungrouped'](mockEvent(), {
      pageId: 'videos', scope: 'page', limit: 24, offset: 0,
    })
    expect(page).toEqual({ ok: true, data: [{ resourceType: 'video', resourceId: 'v1' }], total: 1 })

    const attachments = await ipc.getHandlers()['media-group-list-ungrouped'](mockEvent(), {
      pageId: 'videos', limit: 24, offset: 0,
    })
    expect(attachments.ok).toBe(true)
    expect(attachments.data).toEqual(expect.arrayContaining([
      { resourceType: 'video', resourceId: 'v1' },
      { resourceType: 'singleImage', resourceId: 's1' },
    ]))
    expect(attachments).not.toHaveProperty('total')
  })

  it('IPC-UG-SCOPE: rejects unknown ungrouped projection scopes', async () => {
    const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
    const result = await ipc.getHandlers()['media-group-list-ungrouped'](mockEvent(), {
      pageId: 'videos', scope: 'unexpected',
    })
    expect(result.code).toBe('INVALID_INPUT')
  })

  it('IPC-NO-DB: illegal limit does not open DB', async () => {
    let dbOpened = false
    handlers.__setDbFactory(() => { dbOpened = true; return new (require('better-sqlite3'))(dbPath) })
    try {
      const ipc = mockIpcMain(); handlers.registerMediaGroupIpcHandlers(ipc, {})
      await ipc.getHandlers()['media-group-list'](mockEvent(), { pageId: 'videos', limit: -1 })
      expect(dbOpened).toBe(false)
    } finally { handlers.__resetDbFactory() }
  })
})

})

// Explicit Windows runtime for these existing drive-letter IPC page fixtures.
// Native Linux allow/deny behavior is covered in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
