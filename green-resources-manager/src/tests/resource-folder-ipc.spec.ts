/**
 * ResourceFolder IPC 输入验证与错误映射测试 (Phase 8)
 *
 * 测试文件夹 Repository 的输入校验层和 IPC 错误响应格式。
 * 所有测试使用临时文件数据库，禁止使用真实 SaveData。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import * as path from 'node:path'
import * as fs from 'node:fs'
import * as os from 'node:os'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const repo = require('../../electron/database/resource-folder-repository')

function makeTempDir(): string {
  const dir = path.join(os.tmpdir(), `gr-ipc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function cleanupTempDir(dir: string) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
}

describe('ResourceFolder IPC — 输入验证', () => {
  let tempDir: string
  let dbPath: string

  beforeEach(() => {
    tempDir = makeTempDir()
    dbPath = path.join(tempDir, 'test.db')
    repo.__setDbFactory(() => new Database(dbPath))
  })

  afterEach(() => {
    repo.__resetDbFactory()
    cleanupTempDir(tempDir)
  })

  // ============================================================
  // createFolder 输入验证
  // ============================================================
  describe('createFolder 输入验证', () => {
    it('拒绝无效 pageId', async () => {
      const r = await repo.createFolder({
        pageId: 'nonexistent-page', resourceType: 'game', name: 'Test',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_PAGE_ID')
    })

    it('拒绝空字符串 pageId', async () => {
      const r = await repo.createFolder({ pageId: '', resourceType: 'game', name: 'Test' })
      expect(r.ok).toBe(false)
    })

    it('拒绝 pageId + resourceType 不匹配 (games + manga)', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'manga', name: 'Bad',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('RESOURCE_TYPE_MISMATCH')
    })

    it('拒绝无效 resourceType', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'invalid_type_xyz', name: 'Test',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_RESOURCE_TYPE')
    })

    it('Phase 15: 创建子文件夹时父不存在返回 TARGET_NOT_FOUND', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Test',
        parentFolderId: 'parentdoesnotexist',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('TARGET_NOT_FOUND')
    })

    it('拒绝空文件夹名称', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: '',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('拒绝纯空格文件夹名称', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: '   ',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('接受合法输入创建文件夹', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Valid Folder',
      })
      expect(r.ok).toBe(true)
      expect(r.data.id).toBeTruthy()
      expect(r.data.name).toBe('Valid Folder')
    })
  })

  // ============================================================
  // updateFolder 输入验证
  // ============================================================
  describe('updateFolder 输入验证', () => {
    it('拒绝修改不可变字段: id', async () => {
      const created = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Original',
      })
      // updateFolder 直接拒绝 UPDATABLE_FIELDS 之外的 key
      const r = await repo.updateFolder(created.data.id, {
        id: 'forged-id',
      } as any)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('拒绝修改不可变字段: pageId', async () => {
      const created = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Original',
      })
      const r = await repo.updateFolder(created.data.id, {
        pageId: 'software',
      } as any)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('拒绝修改不可变字段: resourceType', async () => {
      const created = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Original',
      })
      const r = await repo.updateFolder(created.data.id, {
        resourceType: 'software',
      } as any)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('拒绝修改不可变字段: parentFolderId', async () => {
      const created = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Original',
      })
      const r = await repo.updateFolder(created.data.id, {
        parentFolderId: 'some-other',
      } as any)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('拒绝修改不可变字段: createdAt', async () => {
      const created = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Original',
      })
      const r = await repo.updateFolder(created.data.id, {
        createdAt: '2020-01-01T00:00:00.000Z',
      } as any)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('接受修改合法字段: name', async () => {
      const created = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Original',
      })
      const r = await repo.updateFolder(created.data.id, { name: 'Updated' })
      expect(r.ok).toBe(true)
      expect(r.data.name).toBe('Updated')
      // 不可变字段未改变
      expect(r.data.id).toBe(created.data.id)
      expect(r.data.pageId).toBe('games')
      expect(r.data.resourceType).toBe('game')
    })

    it('接受批量修改合法字段', async () => {
      const created = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Original',
      })
      const r = await repo.updateFolder(created.data.id, {
        name: 'New Name',
        description: 'New Desc',
        tags: ['action', 'rpg'],
        defaultOpenMode: 'window',
      })
      expect(r.ok).toBe(true)
      expect(r.data.name).toBe('New Name')
      expect(r.data.description).toBe('New Desc')
      expect(r.data.tags).toEqual(['action', 'rpg'])
      expect(r.data.defaultOpenMode).toBe('window')
    })

    it('拒绝不存在的文件夹 ID', async () => {
      const r = await repo.updateFolder('nonexistent-id', { name: 'X' })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('FOLDER_NOT_FOUND')
    })
  })

  // ============================================================
  // assignResource 输入验证
  // ============================================================
  describe('assignResourceToFolder 输入验证', () => {
    it('broadcasts the committed origin and destination without changing the IPC result', async () => {
      const source = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Source' })
      const destination = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Destination' })
      const db = new Database(dbPath)
      try {
        db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
        db.prepare('INSERT INTO games (id, jsonData) VALUES (?, ?)').run('resource', JSON.stringify({
          id: 'resource', resourceType: 'game', parentFolderId: source.data.id,
        }))
      } finally {
        db.close()
      }

      const { registerFolderIpcHandlers, setGetAllWindows } = require('../../electron/ipc/resource-folder-handlers')
      const { trustedEvent } = await import('./helpers/trusted-sender')
      const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
      const { unregisterTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
      const handlers = new Map()
      registerFolderIpcHandlers({ handle: (channel: string, handler: Function) => handlers.set(channel, handler) }, {})
      const events: Array<{ affectedFolderIds: string[] }> = []
      setGetAllWindows(() => [{
        isDestroyed: () => false,
        webContents: { send: (_channel: string, event: typeof events[number]) => events.push(event) },
      }])
      const sender = trustedEvent()
      configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
      const sourceOpId = '12345678-1234-4123-8123-123456789abc'
      try {
        const assign = handlers.get('folder-assign')
        const unassign = handlers.get('folder-unassign')
        expect(await assign(sender, { resourceId: 'resource', resourceType: 'game', folderId: destination.data.id, sourceOpId }))
          .toEqual({ ok: true })
        expect(await unassign(sender, { resourceId: 'resource', resourceType: 'game', sourceOpId }))
          .toEqual({ ok: true })
        expect(await unassign(sender, { resourceId: 'absent', resourceType: 'game', sourceOpId }))
          .toMatchObject({ ok: false, code: 'RESOURCE_NOT_FOUND' })
        expect(events.map(event => [...event.affectedFolderIds].sort())).toEqual([
          [source.data.id, destination.data.id].sort(), [destination.data.id],
        ])
      } finally {
        setGetAllWindows(null)
        unregisterTrustedWebContents(sender.sender)
        configureSenderValidation({
          isDev: process.env.NODE_ENV === 'development' || Boolean(process.env.VITE_DEV_SERVER_URL),
          indexPath: null,
          pagesRoot: null,
        })
      }
    })

    it('拒绝无效 resourceId', async () => {
      const r = await repo.assignResourceToFolder('', 'game', 'folder-1')
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('拒绝无效 folderId', async () => {
      const r = await repo.assignResourceToFolder('res-1', 'game', '')
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('拒绝无效 resourceType（不在白名单）', async () => {
      const folder = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      const r = await repo.assignResourceToFolder('res-1', 'nonexistent_type', folder.data.id)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_RESOURCE_TYPE')
    })

    it('拒绝 forged IPC resourceType（database row 的 resourceType 与声称不符）', async () => {
      // 创建 resource 在 games 表中但 resourceType = 'movie'
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('forged-res', JSON.stringify({
        id: 'forged-res', resourceType: 'movie', name: 'Forged',
      }))
      db.close()

      const folder = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      // 声称 resourceType='game' 但实际 jsonData.resourceType='movie'
      const r = await repo.assignResourceToFolder('forged-res', 'game', folder.data.id)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('RESOURCE_TYPE_MISMATCH')
    })
  })

  // ============================================================
  // 其他 API 输入验证
  // ============================================================
  describe('其他 API 输入验证', () => {
    it('getFolderById 拒绝空 folderId', async () => {
      const r = await repo.getFolderById('')
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('deleteFolder 拒绝空 folderId', async () => {
      const r = await repo.deleteFolder('')
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('getChildResources 拒绝空 folderId', async () => {
      const r = await repo.getChildResources('')
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('getFoldersByPage 拒绝无效 pageId', async () => {
      const r = await repo.getFoldersByPage('bad-page', ['game'])
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_PAGE_ID')
    })
  })
})

describe('ResourceFolder IPC — RepositoryError 码到 IPC 响应映射', () => {
  let tempDir: string
  let dbPath: string

  beforeEach(() => {
    tempDir = makeTempDir()
    dbPath = path.join(tempDir, 'test.db')
    repo.__setDbFactory(() => new Database(dbPath))
  })

  afterEach(() => {
    repo.__resetDbFactory()
    cleanupTempDir(tempDir)
  })

  it('FOLDER_NOT_FOUND 返回正确 code 和 message', async () => {
    const r = await repo.getFolderById('nonexistent')
    expect(r.ok).toBe(false)
    expect(r.code).toBe('FOLDER_NOT_FOUND')
    expect(r.message).toBe('文件夹不存在')
  })

  it('INVALID_PAGE_ID 返回正确 code 和 message', async () => {
    const r = await repo.createFolder({
      pageId: 'invalid_page', resourceType: 'game', name: 'Test',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_PAGE_ID')
    expect(typeof r.message).toBe('string')
  })

  it('INVALID_RESOURCE_TYPE 返回正确 code', async () => {
    const r = await repo.assignResourceToFolder('res-1', 'invalid', 'folder-1')
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_RESOURCE_TYPE')
  })

  it('成功响应包含 ok: true 和 data', async () => {
    const r = await repo.createFolder({
      pageId: 'games', resourceType: 'game', name: 'Success',
    })
    expect(r.ok).toBe(true)
    expect(r.data).toBeTruthy()
    expect(r.data.id).toBeTruthy()
  })

  it('成功 getFoldersByPage 返回 data 数组', async () => {
    await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F1' })
    const r = await repo.getFoldersByPage('games', ['game'])
    expect(r.ok).toBe(true)
    expect(Array.isArray(r.data)).toBe(true)
    expect(r.data.length).toBe(1)
  })
})

describe('ResourceFolder IPC — 未知异常返回 DATABASE_ERROR', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = makeTempDir()
  })

  afterEach(() => {
    repo.__resetDbFactory()
    cleanupTempDir(tempDir)
  })

  it('未知异常不泄漏 SQL 信息', async () => {
    // 注入 mock DB，ensureTable 时会抛出非 RepositoryError
    repo.__setDbFactory(() => ({
      exec: () => { throw new Error('Simulated C++ layer crash: disk I/O error at offset 0xDEAD') },
      prepare: () => { throw new Error('Simulated crash') },
      close: () => {},
    } as any))

    const r = await repo.createFolder({
      pageId: 'games', resourceType: 'game', name: 'Crash',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('DATABASE_ERROR')
    expect(r.message).toBe('创建文件夹失败，请稍后重试')
    expect(r.message).not.toMatch(/0xDEAD/)
    expect(r.message).not.toMatch(/C\+\+/)
    expect(r.message).not.toMatch(/Simulated/)
  })

  it('未知异常不泄漏文件系统路径', async () => {
    const maliciousPath = 'C:\\Users\\victim\\secret.db'
    repo.__setDbFactory(() => ({
      exec: () => { throw new Error(`ENOENT: no such file or directory, open '${maliciousPath}'`) },
      prepare: () => { throw new Error('crash') },
      close: () => {},
    } as any))

    const r = await repo.createFolder({
      pageId: 'games', resourceType: 'game', name: 'Test',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('DATABASE_ERROR')
    expect(r.message).not.toContain(maliciousPath)
    expect(r.message).not.toMatch(/ENOENT/)
  })

  it('未知异常不泄漏堆栈跟踪', async () => {
    const err = new Error('Boom')
    err.stack = 'Error: Boom\n    at Object.acquireDb (resource-folder-repository.js:117:12)\n    at createFolder (resource-folder-repository.js:491:17)'
    repo.__setDbFactory(() => ({
      exec: () => { throw err },
      prepare: () => { throw new Error('crash') },
      close: () => {},
    } as any))

    const r = await repo.createFolder({
      pageId: 'games', resourceType: 'game', name: 'Test',
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('DATABASE_ERROR')
    expect(r.message).not.toMatch(/resource-folder-repository/)
    expect(r.message).not.toMatch(/acquireDb/)
  })
})

describe('ResourceFolder IPC — 无访问真实 SaveData', () => {
  it('dbPath 在临时目录中', () => {
    const dir = makeTempDir()
    const p = path.join(dir, 'test.db')
    expect(p).toContain('gr-ipc-')
    expect(p).not.toMatch(/SaveData/i)
    cleanupTempDir(dir)
  })
})
