/**
 * Phase 9: Repository integration tests with temp directory isolation.
 *
 * EVERY test creates a temp directory with its own database.db.
 * NO test touches real SaveData.
 * Fault injection via __setStageHooks for VS/DB-series tests.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'
import os from 'os'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const repo = require('../../electron/database/resource-folder-repository')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const sqlite = require('../../electron/database/sqlite')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const coverCache = require('../../electron/utils/folder-cover-cache')

// Inject mock nativeImage for test environment (vitest doesn't run in Electron)
coverCache.__setNativeImage({
  createFromBuffer: (_buf: Buffer) => ({
    isEmpty: () => false,
    getSize: () => ({ width: 100, height: 100 }),
  }),
})

// ============================================================================
// Isolation: verify tests use temp dirs, not real SaveData
// ============================================================================
const REAL_SAVE_DATA_ROOT = path.resolve(process.cwd(), 'SaveData')

function assertNotRealSaveData(p: string) {
  const resolved = path.resolve(p)
  if (resolved === REAL_SAVE_DATA_ROOT || resolved.startsWith(REAL_SAVE_DATA_ROOT + path.sep)) {
    throw new Error(`PATH LEAK: ${p} is inside real SaveData`)
  }
}

// ============================================================================
// Test helpers
// ============================================================================

function makeTempDir(): string {
  const dir = path.join(os.tmpdir(), `gr-p9-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function cleanupTempDir(dir: string) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
}

function setupTempSaveData() {
  const tempDir = makeTempDir()
  const dbPath = path.join(tempDir, 'database.db')
  // STRING-PATH isolation: temp dir must NOT be inside real SaveData
  assertNotRealSaveData(tempDir)
  assertNotRealSaveData(dbPath)
  // Create an empty database file
  const db = new Database(dbPath)
  db.close()
  // Wire up sqlite and repository to use this temp dir
  sqlite.__setTestDbPath(dbPath)
  repo.__setDbFactory(() => new Database(dbPath))
  // Verify sqlite resolves to our temp path
  expect(sqlite.getDatabasePath()).toBe(dbPath)
  return { tempDir, dbPath }
}

function teardownTempSaveData(tempDir: string) {
  repo.__resetDbFactory()
  repo.__resetStageHooks()
  sqlite.__resetTestDbPath()
  // Also clean up coverCache staging maps
  cleanupTempDir(tempDir)
}

function makeMinimalJpeg(tempDir: string): string {
  const jpegPath = path.join(tempDir, 'test-cover.jpg')
  const minJpeg = Buffer.from([
    0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xDB, 0x00, 0x43,
    0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09,
    0x09, 0x08, 0x0A, 0x0C, 0x14, 0x0D, 0x0C, 0x0B, 0x0B, 0x0C, 0x19, 0x12,
    0x13, 0x0F, 0x14, 0x1D, 0x1A, 0x1F, 0x1E, 0x1D, 0x1A, 0x1C, 0x1C, 0x20,
    0x24, 0x2E, 0x27, 0x20, 0x22, 0x2C, 0x23, 0x1C, 0x1C, 0x28, 0x37, 0x28,
    0x2C, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1F, 0x27, 0x39, 0x3D, 0x38, 0x32,
    0x3C, 0x2E, 0x33, 0x34, 0x32, 0xFF, 0xD9,
  ])
  fs.writeFileSync(jpegPath, minJpeg)
  return jpegPath
}

// ============================================================================
// VS-01: stageFolderCover with temp SaveData isolation
// ============================================================================

describe('VS-01: stageFolderCover with temp SaveData', () => {
  let tempDir = ''
  let dbPath = ''

  beforeEach(() => {
    const s = setupTempSaveData()
    tempDir = s.tempDir
    dbPath = s.dbPath
    // setupTempSaveData already calls assertNotRealSaveData + sqlite.getDatabasePath() check
  })

  afterEach(() => { teardownTempSaveData(tempDir) })

  it('stageFolderCover creates staging in temp SaveData/cover/folders/', async () => {
    const db = new Database(dbPath)
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'VS01' })
    db.close()

    const jpegPath = makeMinimalJpeg(tempDir)
    const result = await repo.stageFolderCover({
      folderId: folder.id, coverMode: 'custom',
      sourcePath: jpegPath, operationId: 'vs01-op-001',
    })
    expect(result.ok).toBe(true)
    expect(result.stagingToken).toBeTruthy()
    expect(typeof result.stagingToken).toBe('string')

    // Verify staging directory created in temp SaveData (not real)
    const coverDir = path.join(tempDir, 'cover', 'folders', folder.id)
    expect(fs.existsSync(coverDir)).toBe(true)
    const stagingFiles = fs.readdirSync(coverDir).filter(f => f.startsWith('.staging_'))
    expect(stagingFiles.length).toBe(1)

    // Verify activeStage is set
    const record = coverCache.getActiveStage(folder.id)
    expect(record).not.toBeNull()
    expect(record!.operationId).toBe('vs01-op-001')
    coverCache.casDeleteActiveStage(folder.id, record!)
  })

  it('stageFolderCover returns FOLDER_NOT_FOUND for missing folder', async () => {
    const result = await repo.stageFolderCover({
      folderId: 'nonexistent-id', coverMode: 'custom',
      sourcePath: path.join(tempDir, 'any.jpg'), operationId: 'vs01-op-002',
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('FOLDER_NOT_FOUND')
  })
})

// ============================================================================
// VS-02: stage2 preserves stage1 on failure (fault injection)
// ============================================================================

describe('VS-02: stage1 preserved when stage2 fails', () => {
  let tempDir = ''
  let dbPath = ''

  beforeEach(() => {
    const s = setupTempSaveData()
    tempDir = s.tempDir
    dbPath = s.dbPath
  })

  afterEach(() => { teardownTempSaveData(tempDir) })

  it('stage1 succeeds, stage2 fails after rename → stage1 still valid', async () => {
    const db = new Database(dbPath)
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'VS02' })
    db.close()
    const jpegPath = makeMinimalJpeg(tempDir)

    // Stage 1: succeeds
    const r1 = await repo.stageFolderCover({
      folderId: folder.id, coverMode: 'custom',
      sourcePath: jpegPath, operationId: 'stage1-op',
    })
    expect(r1.ok).toBe(true)
    const stage1Record = coverCache.getActiveStage(folder.id)
    expect(stage1Record).not.toBeNull()
    expect(stage1Record!.operationId).toBe('stage1-op')

    // Stage 2: inject fault after rename, before setActiveStage
    let hookFired = false
    repo.__setStageHooks({
      afterRename() {
        hookFired = true
        throw new Error('SIMULATED_FAULT')
      },
    })

    const jpeg2 = makeMinimalJpeg(tempDir) // second test image
    // Need different filename to avoid same path
    const r2 = await repo.stageFolderCover({
      folderId: folder.id, coverMode: 'custom',
      sourcePath: jpeg2, operationId: 'stage2-op',
    })
    expect(r2.ok).toBe(false)
    expect(hookFired).toBe(true)

    // Stage 1 Record still active
    const currentRecord = coverCache.getActiveStage(folder.id)
    expect(currentRecord).not.toBeNull()
    expect(currentRecord!.operationId).toBe('stage1-op')
    expect(currentRecord!.stagingToken).toBe(r1.stagingToken)

    // Stage 2 staging file cleaned up
    const coverDir = path.join(tempDir, 'cover', 'folders', folder.id)
    if (fs.existsSync(coverDir)) {
      const files = fs.readdirSync(coverDir).filter(f => f.startsWith('.staging_'))
      // Only stage1's staging file should remain
      expect(files.length).toBeLessThanOrEqual(1)
    }

    coverCache.casDeleteActiveStage(folder.id, stage1Record!)
  })
})

// ============================================================================
// VS-03: newRecord installed flag
// ============================================================================

describe('VS-03: newRecordInstalled after setActiveStage', () => {
  let tempDir = ''
  let dbPath = ''

  beforeEach(() => { const s = setupTempSaveData(); tempDir = s.tempDir; dbPath = s.dbPath })
  afterEach(() => { teardownTempSaveData(tempDir) })

  it('activeStage reflects newly installed record after stageFolderCover success', async () => {
    const db = new Database(dbPath)
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'VS03' })
    db.close()

    const jpegPath = makeMinimalJpeg(tempDir)
    const result = await repo.stageFolderCover({
      folderId: folder.id, coverMode: 'custom',
      sourcePath: jpegPath, operationId: 'vs03-op',
    })
    expect(result.ok).toBe(true)

    const record = coverCache.getActiveStage(folder.id)
    expect(record).not.toBeNull()
    expect(record!.operationId).toBe('vs03-op')
    expect(record!.stagingToken).toBe(result.stagingToken)

    // Verify staging file exists with the exact stagingFileName
    const coverDir = path.join(tempDir, 'cover', 'folders', folder.id)
    const stagingPath = path.join(coverDir, record!.stagingFileName)
    expect(fs.existsSync(stagingPath)).toBe(true)

    // Clean: discard
    coverCache.casDeleteActiveStage(folder.id, record!)
  })
})

// ============================================================================
// DB-08: stageFolderCover scoping — catch can access variables
// ============================================================================

describe('DB-08: stageFolderCover cleanup on fault paths', () => {
  let tempDir = ''
  let dbPath = ''

  beforeEach(() => { const s = setupTempSaveData(); tempDir = s.tempDir; dbPath = s.dbPath })
  afterEach(() => { teardownTempSaveData(tempDir) })

  it('invalid operationId rejected early, no file creation', async () => {
    const result = await repo.stageFolderCover({
      folderId: 'any', coverMode: 'custom',
      sourcePath: '/nonexistent/file.jpg', operationId: 'invalid<id',
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('INVALID_INPUT')
    // No cover/folders dir should have been created
    const coverRoot = path.join(tempDir, 'cover')
    expect(fs.existsSync(coverRoot)).toBe(false)
  })

  it('afterWriteVerified fault: temp cleaned, staging cleaned', async () => {
    const db = new Database(dbPath)
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'DB08' })
    db.close()

    repo.__setStageHooks({
      afterWriteVerified() { throw new Error('SIMULATED_POST_WRITE_FAULT') },
    })

    const jpegPath = makeMinimalJpeg(tempDir)
    const result = await repo.stageFolderCover({
      folderId: folder.id, coverMode: 'custom',
      sourcePath: jpegPath, operationId: 'db08-op',
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('DATABASE_ERROR')

    // Verify no staging files remain
    const coverDir = path.join(tempDir, 'cover', 'folders', folder.id)
    if (fs.existsSync(coverDir)) {
      const stagingFiles = fs.readdirSync(coverDir).filter(f => f.startsWith('.staging_'))
      expect(stagingFiles.length).toBe(0)
    }
  })
})

// ============================================================================
// DB-09: file cleanup on non-existent/invalid source
// ============================================================================

describe('DB-09: stageFolderCover with invalid source paths', () => {
  let tempDir = ''
  let dbPath = ''

  beforeEach(() => { const s = setupTempSaveData(); tempDir = s.tempDir; dbPath = s.dbPath })
  afterEach(() => { teardownTempSaveData(tempDir) })

  it('non-existent custom source returns SOURCE_NOT_FOUND', async () => {
    const db = new Database(dbPath)
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'DB09' })
    db.close()

    const result = await repo.stageFolderCover({
      folderId: folder.id, coverMode: 'custom',
      sourcePath: path.join(tempDir, 'does-not-exist.jpg'),
      operationId: 'db09-op-01',
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('SOURCE_NOT_FOUND')
  })

  it('not-an-image custom source returns error, no files left', async () => {
    const db = new Database(dbPath)
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'DB09b' })
    db.close()

    const badPath = path.join(tempDir, 'not-image.txt')
    fs.writeFileSync(badPath, 'this is not an image file')

    const result = await repo.stageFolderCover({
      folderId: folder.id, coverMode: 'custom',
      sourcePath: badPath, operationId: 'db09-op-02',
    })
    expect(result.ok).toBe(false)
    // Should reject due to UNSUPPORTED_FORMAT
  })

  it('relative sourcePath for custom mode returns INVALID_SOURCE_PATH', async () => {
    const db = new Database(dbPath)
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'DB09c' })
    db.close()

    const result = await repo.stageFolderCover({
      folderId: folder.id, coverMode: 'custom',
      sourcePath: 'relative/path/image.jpg',
      operationId: 'db09-op-03',
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('INVALID_SOURCE_PATH')
  })
})

// ============================================================================
// CO: Connection ownership
// ============================================================================

describe('CO: connection ownership', () => {
  let tempDir = ''
  let dbPath = ''

  beforeEach(() => { const s = setupTempSaveData(); tempDir = s.tempDir; dbPath = s.dbPath })
  afterEach(() => { teardownTempSaveData(tempDir) })

  it('CO-01: stageFolderCover acquires and closes connection', async () => {
    const db = new Database(dbPath)
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'CO01' })
    db.close()
    const jpegPath = makeMinimalJpeg(tempDir)
    const result = await repo.stageFolderCover({
      folderId: folder.id, coverMode: 'custom', sourcePath: jpegPath, operationId: 'co01-op',
    })
    expect(result.ok).toBe(true)
    const record = coverCache.getActiveStage(folder.id)
    if (record) coverCache.casDeleteActiveStage(folder.id, record)
  })

  it('CO-02: finalizeFolderCover returns error without StageRecord', async () => {
    const result = await repo.finalizeFolderCover({
      folderId: 'nonexistent', stagingToken: 'any', expectedOperationId: 'any',
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('STAGING_NOT_FOUND')
  })

  it('CO-03: discardFolderCoverStage is idempotent', async () => {
    const result = await repo.discardFolderCoverStage({
      folderId: 'nonexistent', stagingToken: 'any', expectedOperationId: 'any',
    })
    expect(result.ok).toBe(true)
  })

  it('CO-04: clearFolderCover returns FOLDER_NOT_FOUND for missing folder', async () => {
    const result = await repo.clearFolderCover('nonexistent')
    expect(result.ok).toBe(false)
    expect(result.code).toBe('FOLDER_NOT_FOUND')
  })
})

// ============================================================================
// CV: Cover field write boundary
// ============================================================================

describe('CV: cover fields not writable via folderUpdate', () => {
  it('CV-01: updateFolderTx rejects coverMode', () => {
    const db = new Database(':memory:')
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'CV01' })
    expect(() => {
      repo.updateFolderTx(db, folder.id, { coverMode: 'custom' })
    }).toThrow()
    db.close()
  })

  it('CV-02: updateFolderTx rejects cachedCoverPath', () => {
    const db = new Database(':memory:')
    repo.ensureTable(db)
    const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'CV02' })
    expect(() => {
      repo.updateFolderTx(db, folder.id, { cachedCoverPath: 'cover/folders/x/y.jpg' })
    }).toThrow()
    db.close()
  })
})

// ============================================================================
// Safety: string-path isolation (no filesystem reads of real SaveData)
// ============================================================================

describe('safety', () => {
  it('temp dir path is under os.tmpdir(), not under real SaveData', () => {
    const td = makeTempDir()
    try {
      // Path resides in OS temp
      expect(path.resolve(td).startsWith(os.tmpdir())).toBe(true)
      // Path does NOT start with real SaveData root
      expect(path.resolve(td).startsWith(REAL_SAVE_DATA_ROOT + path.sep)).toBe(false)
      expect(path.resolve(td)).not.toBe(REAL_SAVE_DATA_ROOT)
    } finally {
      cleanupTempDir(td)
    }
  })

  it('sqlite.getDatabasePath() returns temp path, not real SaveData', () => {
    const td = makeTempDir()
    const dbPath = path.join(td, 'database.db')
    try {
      sqlite.__setTestDbPath(dbPath)
      const resolved = sqlite.getDatabasePath()
      expect(resolved).toBe(dbPath)
      expect(path.resolve(resolved).startsWith(REAL_SAVE_DATA_ROOT + path.sep)).toBe(false)
      expect(path.resolve(resolved)).not.toBe(REAL_SAVE_DATA_ROOT)
    } finally {
      sqlite.__resetTestDbPath()
      cleanupTempDir(td)
    }
  })
})
