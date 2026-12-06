/**
 * storage-ipc-binding.spec.ts
 *
 * 加载真实 electron/ipc/storage-binding-handlers.js，
 * 验证四个 IPC handler 的注册、参数校验、资源表白名单、
 * audioFolder → audio 映射、expectedOldBinding 冲突检测和错误脱敏。
 * 数据库使用 :memory:。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import path from 'path'

// Use require to avoid ESM/CJS Module._load type issues
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Module = require('module')
const origLoad: (request: string, parent: unknown, isMain: boolean) => unknown = Module._load

interface IpcResult {
  success?: boolean
  ok?: boolean
  error?: { code: string; message: string }
  status?: string
  data?: { binding?: Record<string, unknown>; results?: IpcResult[] }
  code?: string
  message?: string
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function createMemoryDb() {
  const db = new Database(':memory:')
  db.pragma('journal_mode = WAL')
  const tables = [
    'games', 'manga', 'audio', 'novel', 'video',
    'software', 'website', 'singleImage', 'other', 'videoFolder',
  ]
  for (const t of tables) {
    db.exec(`CREATE TABLE IF NOT EXISTS ${t} (
      id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version INTEGER DEFAULT 1
    )`)
  }
  return db
}

function insertResource(
  db: Database.Database, table: string, id: string, overrides: Record<string, unknown> = {}
) {
  const data = {
    id, resourceType: table === 'audio' ? 'audio' : table,
    name: `${table}-${id}`, resourcePath: `D:\\${table}\\${id}`, tags: [],
    ...overrides,
  }
  db.prepare(`INSERT OR REPLACE INTO "${table}" (id, jsonData, timestamp) VALUES (?, ?, ?)`)
    .run(id, JSON.stringify(data), new Date().toISOString())
}

type IpcHandler = (...args: unknown[]) => Promise<unknown>

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('storage-binding IPC handlers', () => {
  let db: Database.Database
  let invokeMap: Map<string, IpcHandler>
  // Round 5B-Fix 2：统一 IPC sender 门（trusted-webcontents + validate-sender-frame）
  let trustedWc: { id: number }

  beforeEach(() => {
    db = createMemoryDb()
    invokeMap = new Map()
    // 登记一个“真实主窗口 webContents”假对象，供授权校验通过（与 renderer 发送端严格 === 同一对象）
    const { clearTrustedWebContents, registerTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
    const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
    clearTrustedWebContents()
    trustedWc = { id: 9001 }
    registerTrustedWebContents(trustedWc as never, 'main')
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })

    // Pre-load real modules
    const realFs = origLoad('fs', Module, false)
    const realPath = origLoad('path', Module, false)

    // Override Module._load for dependency injection
    Module._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === 'electron') {
        return {
          contextBridge: { exposeInMainWorld: vi.fn() },
          ipcRenderer: { invoke: vi.fn(), on: vi.fn() },
        }
      }
      if (request === 'better-sqlite3') return Database
      if (request === 'path') return realPath
      if (request === 'fs' || request === 'node:fs') {
        const fsAny = realFs as any
        const origStatSync = fsAny.statSync
        return {
          ...fsAny,
          statSync: (...args: unknown[]) => {
            try { return origStatSync.apply(fsAny, args) } catch {
              return { isDirectory: () => false, isFile: () => true }
            }
          },
          existsSync: (p: string) => {
            return typeof p === 'string' && (p.startsWith('D:\\') || p.startsWith('D:'))
          },
        }
      }
      if (request === '../services/storage-resolver') {
        const mockVol = {
          driveLetter: 'D:', driveLetters: ['D:'],
          stableId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
          identitySource: 'volume-guid', identityReliable: true,
          isReady: true, volumeLabel: 'TestVol', fileSystem: 'NTFS',
          busType: 'USB', volumeId: null, volumeSerial: null,
          mediaType: null, friendlyName: null, capacity: 1000000, freeSpace: 500000,
        }
        return {
          listStorageVolumes: vi.fn().mockResolvedValue({ success: true, data: [mockVol] }),
          getStorageInfoForPath: vi.fn().mockResolvedValue({
            success: true, data: { matchedVolume: mockVol, matchedBy: 'driveLetter' },
          }),
          normalizeDriveLetter: (d: string) => (d && d.includes(':') ? d.toUpperCase().substring(0, 2) : d),
        }
      }
      if (request === '../database/sqlite') {
        return { getDatabasePath: () => ':memory:' }
      }
      // These requests are relative to electron/ipc/, so map them to electron/* from src/tests via ../../
      if (request.startsWith('../database/') || request.startsWith('../services/')) {
        // request = "../database/storage-binding-repository"
        // From src/tests/, the real path is ../../electron/database/storage-binding-repository
        const subPath = request.replace('../', 'electron/')
        const resolved = path.resolve(__dirname, '..', '..', subPath)
        return origLoad(resolved, parent, isMain)
      }
      return origLoad(request, parent, isMain)
    }

    // Create test repository
    const { createStorageBindingRepository } = require('../../electron/database/storage-binding-repository')
    const repo = createStorageBindingRepository({
      acquireDb: () => ({ db, release: () => {} }),
    })

    // Mock ipcMain
    const mockIpcMain = {
      handle: vi.fn((channel: string, handler: IpcHandler) => {
        invokeMap.set(channel, handler)
      }),
    }

    const handlerMod = require('../../electron/ipc/storage-binding-handlers')
    handlerMod.registerIpcHandlers(mockIpcMain, {
      isWin: () => true,
      repository: repo,
    })
  })

  afterEach(() => {
    try { db.close() } catch (_) { /* ignore */ }
    Module._load = origLoad
  })

  function call(channel: string, ...args: unknown[]): Promise<IpcResult> {
    const h = invokeMap.get(channel)!
    // Round 5B-Fix 2：携带受信 sender + 顶层帧 + dev 应用入口，通过统一授权门
    const event = {
      sender: trustedWc,
      senderFrame: { parent: null, url: 'http://localhost:5173/' },
    }
    return h(event, ...args) as Promise<IpcResult>
  }

  // -----------------------------------------------------------------------
  it('registers create-storage-binding handler', () => {
    expect(invokeMap.has('create-storage-binding')).toBe(true)
  })

  it('registers create-storage-bindings-batch handler', () => {
    expect(invokeMap.has('create-storage-bindings-batch')).toBe(true)
  })

  it('registers resolve-resource-path handler', () => {
    expect(invokeMap.has('resolve-resource-path')).toBe(true)
  })

  it('non-Windows resolution accepts local paths but does not create or bypass Windows bindings', async () => {
    const handlerMod = require('../../electron/ipc/storage-binding-handlers')
    handlerMod.registerIpcHandlers({ handle: (channel: string, handler: IpcHandler) => invokeMap.set(channel, handler) }, {
      isWin: () => false,
    })
    // This suite supplies a filesystem stat fixture for resource paths.
    expect(await call('resolve-resource-path', null, '/library/book.cbz', false)).toMatchObject({
      success: true, status: 'AVAILABLE', resolvedPath: '/library/book.cbz',
    })
    expect(await call('resolve-resource-path', { stableId: 'windows-volume' }, '/library/book.cbz', false)).toMatchObject({
      success: false, error: { code: 'UNSUPPORTED' },
    })
    expect(await call('create-storage-binding', '/library/book.cbz')).toMatchObject({ success: false, error: { code: 'UNSUPPORTED' } })
  })

  it('registers rebind-storage handler', () => {
    expect(invokeMap.has('rebind-storage')).toBe(true)
  })

  it('registers bind-storage-to-resource handler', () => {
    expect(invokeMap.has('bind-storage-to-resource')).toBe(true)
  })

  // -----------------------------------------------------------------------
  it('create-storage-binding rejects empty string', async () => {
    const r = await call('create-storage-binding', '')
    expect(r.success).toBe(false)
    expect(r.error!.code).toBe('INVALID_ARGUMENT')
  })

  it('create-storage-binding rejects non-string', async () => {
    const r = await call('create-storage-binding', 123)
    expect(r.success).toBe(false)
    expect(r.error!.code).toBe('INVALID_ARGUMENT')
  })

  // -----------------------------------------------------------------------
  it('bind-storage-to-resource rejects incomplete reference', async () => {
    const r = await call('bind-storage-to-resource', {}, { stableId: 'x' })
    expect(r.success).toBe(false)
    expect(r.error!.code).toBe('INVALID_ARGUMENT')
  })

  it('bind-storage-to-resource rejects incomplete binding', async () => {
    const r = await call('bind-storage-to-resource', { resourceId: 'r1', resourceType: 'game' }, {})
    expect(r.success).toBe(false)
    expect(r.error!.code).toBe('INVALID_ARGUMENT')
  })

  it('bind-storage-to-resource rejects invalid resource type', async () => {
    insertResource(db, 'games', 'g1')
    const r = await call('bind-storage-to-resource',
      { resourceId: 'g1', resourceType: 'invalid_type' },
      { stableId: 'a', version: 1, relativePath: '', entryKind: 'file' as const }
    )
    expect(r.success).toBe(false)
    expect(r.error!.code).toBe('INVALID_RESOURCE_TYPE')
  })

  it('bind-storage-to-resource resolves audioFolder to audio table', async () => {
    insertResource(db, 'audio', 'af1', { resourceType: 'audioFolder' })
    const r = await call('bind-storage-to-resource',
      { resourceId: 'af1', resourceType: 'audioFolder' },
      { stableId: 'x', version: 1, relativePath: '', entryKind: 'file' as const, identitySource: 'volume-guid' as const, identityReliable: true }
    )
    expect(r.success).toBe(true)
  })

  it('bind-storage-to-resource returns error for unknown id', async () => {
    const r = await call('bind-storage-to-resource',
      { resourceId: 'nonexistent', resourceType: 'game' },
      { stableId: 'x', version: 1, relativePath: '', entryKind: 'file' as const, identitySource: 'volume-guid' as const, identityReliable: true }
    )
    expect(r.success).toBe(false)
  })

  // -----------------------------------------------------------------------
  it('rebind-storage rejects non-object reference', async () => {
    const r = await call('rebind-storage', 'not-an-object', 'D:\\new.exe', null)
    expect(r.success).toBe(false)
    expect(r.error!.code).toBe('INVALID_ARGUMENT')
  })

  it('rebind-storage rejects empty newPath', async () => {
    const r = await call('rebind-storage', { resourceId: 'r1', resourceType: 'game' }, '', null)
    expect(r.success).toBe(false)
    expect(r.error!.code).toBe('INVALID_ARGUMENT')
  })

  it('rebind-storage detects expectedOldBinding conflict', async () => {
    insertResource(db, 'games', 'conflict-g')
    const bindingToSet = {
      stableId: 'original-stable', version: 1, relativePath: 'game.exe',
      entryKind: 'file' as const, identitySource: 'volume-guid' as const, identityReliable: true,
    }
    const bindResult = await call('bind-storage-to-resource',
      { resourceId: 'conflict-g', resourceType: 'game' }, bindingToSet
    )
    expect(bindResult.success).toBe(true)

    const wrongOld = {
      stableId: 'different-stable', version: 1, relativePath: 'other.exe',
      entryKind: 'file' as const, identitySource: 'volume-guid' as const, identityReliable: true,
    }
    const r = await call('rebind-storage',
      { resourceId: 'conflict-g', resourceType: 'game' }, 'D:\\newgame.exe', wrongOld
    )
    expect(r.success).toBe(false)
    expect(r.error!.code).toBe('STORAGE_BINDING_CONFLICT')
  })

  it('rebind-storage detects null expectedOldBinding conflict', async () => {
    insertResource(db, 'games', 'null-conflict-g')
    await call('bind-storage-to-resource',
      { resourceId: 'null-conflict-g', resourceType: 'game' },
      { stableId: 'exists', version: 1, relativePath: 'game.exe', entryKind: 'file' as const, identitySource: 'volume-guid' as const, identityReliable: true }
    )
    const r = await call('rebind-storage',
      { resourceId: 'null-conflict-g', resourceType: 'game' }, 'D:\\game.exe', null
    )
    expect(r.success).toBe(false)
    expect(r.error!.code).toBe('STORAGE_BINDING_CONFLICT')
  })

  // -----------------------------------------------------------------------
  it('error responses never contain stack traces', async () => {
    const r = await call('create-storage-binding', '')
    expect(r.success).toBe(false)
    expect(JSON.stringify(r)).not.toContain('stack')
  })

  it('error codes are from PUBLIC_ERROR_CODES set', async () => {
    const knownCodes = [
      'UNSUPPORTED', 'STORAGE_ENUMERATION_FAILED', 'INVALID_ARGUMENT',
      'INVALID_RESOURCE_TYPE', 'PATH_TRAVERSAL_REJECTED', 'PATH_NOT_FOUND',
      'STORAGE_BINDING_NOT_FOUND', 'STORAGE_BINDING_INVALID',
      'STORAGE_BINDING_CONFLICT', 'STORAGE_NOT_AVAILABLE',
      'STORAGE_DATABASE_FAILED', 'RESOURCE_NOT_FOUND',
      'UNC_NOT_SUPPORTED', 'NOT_ABSOLUTE_PATH', 'VOLUME_NOT_FOUND',
    ]
    const r = await call('create-storage-binding', '')
    expect(r.success).toBe(false)
    expect(knownCodes).toContain(r.error!.code)
  })

  // -----------------------------------------------------------------------
  it('create-storage-binding succeeds for valid path', async () => {
    const r = await call('create-storage-binding', 'D:\\test\\file.mp3')
    expect(r.success).toBe(true)
    expect(r.data!.binding).toBeDefined()
    expect(r.data!.binding.stableId).toBe('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')
  })

  it('create-storage-bindings-batch returns ordered per-path outcomes', async () => {
    const r = await call('create-storage-bindings-batch', [
      'D:\\test\\one.mp3',
      '',
      'D:\\test\\two.mp3',
    ])

    expect(r.success).toBe(true)
    expect(r.data!.results).toHaveLength(3)
    expect(r.data!.results![0]).toMatchObject({ success: true, data: { binding: { stableId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' } } })
    expect(r.data!.results![1]).toMatchObject({ success: false, error: { code: 'INVALID_ARGUMENT' } })
    expect(r.data!.results![2]).toMatchObject({ success: true, data: { binding: { stableId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' } } })
  })

  it('resolve-resource-path skips website', async () => {
    const r = await call('resolve-resource-path', null, null, true)
    expect(r.success).toBe(true)
    expect(r.status).toBe('WEBSITE_SKIP')
  })

  it('resolve-resource-path returns AVAILABLE for old resource', async () => {
    const r = await call('resolve-resource-path', null, 'D:\\test\\file.mp3', false)
    expect(r.success).toBe(true)
    expect(r.status).toBe('AVAILABLE')
  })

  it('resolve-resource-path returns DRIVE_NOT_CONNECTED when volume missing', async () => {
    const volOverride = vi.fn().mockResolvedValue({ success: true, data: [] })
    const pathOverride = vi.fn().mockResolvedValue({
      success: true,
      data: { matchedVolume: { stableId: null, identitySource: 'none' as const, identityReliable: false } },
    })

    const mockIpc2 = new Map<string, IpcHandler>()
    const mockMain2 = { handle: (ch: string, h: IpcHandler) => { mockIpc2.set(ch, h) } }
    const modPath = path.resolve(__dirname, '../../electron/ipc/storage-binding-handlers')
    delete require.cache[require.resolve(modPath)]
    const { createStorageBindingRepository: createRepo2 } = require('../../electron/database/storage-binding-repository')
    const repo2 = createRepo2({ acquireDb: () => ({ db, release: () => {} }) })
    const h2 = require(modPath)
    h2.registerIpcHandlers(mockMain2, {
      isWin: () => true, repository: repo2,
      listVolumes: volOverride, getPathInfo: pathOverride,
    })

    const handle = mockIpc2.get('resolve-resource-path')!
    const binding = {
      stableId: 'missing-vol', version: 1, relativePath: 'file.mp3',
      entryKind: 'file' as const, identitySource: 'volume-guid' as const, identityReliable: true,
    }
    // Round 5B-Fix 2：受信 sender 事件（顶层帧 + dev 应用入口）
    const event = { sender: trustedWc, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
    const r = await handle(event, binding, 'D:\\file.mp3', false) as IpcResult
    expect(r.success).toBe(true)
    expect(r.status).toBe('DRIVE_NOT_CONNECTED')
    delete require.cache[require.resolve(modPath)]
  })

  it('bind writes to audio table for audioFolder', async () => {
    insertResource(db, 'audio', 'audio-folder-1', { resourceType: 'audioFolder' })
    const r = await call('bind-storage-to-resource',
      { resourceId: 'audio-folder-1', resourceType: 'audioFolder' },
      { stableId: 'af-stable', version: 1, relativePath: 'album/', entryKind: 'directory' as const, identitySource: 'volume-guid' as const, identityReliable: true }
    )
    expect(r.success).toBe(true)
    const row = db.prepare('SELECT jsonData FROM audio WHERE id = ?').get('audio-folder-1') as { jsonData: string }
    const parsed = JSON.parse(row.jsonData)
    expect(parsed.storageBinding).toBeDefined()
    expect(parsed.storageBinding.stableId).toBe('af-stable')
  })

  it('rebind-storage succeeds when expectedOldBinding matches', async () => {
    insertResource(db, 'games', 'rebind-ok')
    const origBinding = {
      stableId: 'orig', version: 1, relativePath: 'game.exe',
      entryKind: 'file' as const, identitySource: 'volume-guid' as const, identityReliable: true,
    }
    const bindResult = await call('bind-storage-to-resource',
      { resourceId: 'rebind-ok', resourceType: 'game' }, origBinding
    )
    expect(bindResult.success).toBe(true)

    const r = await call('rebind-storage',
      { resourceId: 'rebind-ok', resourceType: 'game' }, 'D:\\new-path\\game.exe', origBinding
    )
    expect(r.success).toBe(true)
    expect(r.data!.binding.relativePath).toContain('new-path')
  })
})
