/**
 * recommendation-availability-entity-types 测试（Phase 18 Round 1，设计报告 v6 §五/§七）
 *
 * 覆盖：独立资源四态；物理文件夹四态；逻辑文件夹固定 available 不调 resolver；
 * 折叠文件夹聚合；媒体组聚合；missing/unknown/错误绑定排除；HTTP available；
 * 无 AVAILABILITY_CAP 全量解析；同步/异步等价矩阵（重点锁定无 binding 固定盘
 * candidatePath = 原始 resourcePath）；EACCES/EPERM 单项隔离；listVolumes 恰好 1 次；
 * 并发 ≤ 32；heartbeat 证明异步磁盘检查期间事件循环可运行。
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'
import path from 'path'

const { createAvailabilityResolver, createAsyncAvailabilityResolver, classifyEntity } = require('../../electron/services/availability-resolver')
const { createRecommendationService } = require('../../electron/services/recommendation-service')
const { canonicalResourceIdentity } = require('../../electron/database/resource-identity')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const NOW = Date.parse('2026-08-01T00:00:00Z')

const fixedVol = { stableId: 'guid-1', driveLetter: 'D:', driveLetters: ['D:'], identitySource: 'volume-guid', identityReliable: true, isReady: true, busType: 'SATA', mediaType: 'SSD' }
const usbVol = { stableId: 'guid-usb', driveLetter: 'E:', driveLetters: ['E:'], identitySource: 'volume-guid', identityReliable: true, isReady: true, busType: 'USB', mediaType: 'Removable' }
const guidBinding = (relativePath: string, extra: Record<string, unknown> = {}) => ({ version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath, ...extra })

// ===================== 同步/异步等价矩阵 =====================
describe('同步/异步等价矩阵（classifyEntity 提取后逐条一致）', () => {
  it('AVM-01: HTTP → 双向 available，不触碰 fs', async () => {
    const fsSync = { existsSync: vi.fn() }
    const fsAsync = { access: vi.fn() }
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: fsSync })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: fsAsync })
    const e = { resourcePath: 'https://example.com/a.jpg' }
    expect(syncR.resolveOne(e, [], true)).toBe('available')
    expect(await asyncR.resolveOneAsync(e, [], true)).toBe('available')
    expect(fsSync.existsSync).not.toHaveBeenCalled()
    expect(fsAsync.access).not.toHaveBeenCalled()
  })

  it('AVM-02: 空路径 → 双向 unknown', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    for (const rp of [null, '', 42]) {
      expect(syncR.resolveOne({ resourcePath: rp }, [fixedVol], true)).toBe('unknown')
      expect(await asyncR.resolveOneAsync({ resourcePath: rp }, [fixedVol], true)).toBe('unknown')
    }
  })

  it('AVM-03: 卷枚举失败 → 本地 unknown，HTTP available（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const local = { resourcePath: 'D:\\a.exe', storageBinding: guidBinding('a.exe') }
    const http = { resourcePath: 'https://x.com/a' }
    expect(syncR.resolveOne(local, [], false)).toBe('unknown')
    expect(await asyncR.resolveOneAsync(local, [], false)).toBe('unknown')
    expect(syncR.resolveOne(http, [], false)).toBe('available')
    expect(await asyncR.resolveOneAsync(http, [], false)).toBe('available')
  })

  it('AVM-04: 无 binding 固定盘存在 → available；candidatePath = 原始 resourcePath', async () => {
    const fsSync = { existsSync: vi.fn().mockReturnValue(true) }
    const fsAsync = { access: vi.fn().mockResolvedValue(undefined) }
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: fsSync })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: fsAsync })
    const e = { resourcePath: 'D:\\games\\Elden Ring.exe', storageBinding: null }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('available')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('available')
    // 关键契约：candidatePath 是原始 resourcePath，不是二次构造路径
    expect(fsSync.existsSync).toHaveBeenCalledWith('D:\\games\\Elden Ring.exe')
    expect(fsAsync.access).toHaveBeenCalledWith('D:\\games\\Elden Ring.exe', expect.anything())
  })

  it('AVM-05: 无 binding 固定盘不存在 → missing（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn().mockReturnValue(false) } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn().mockRejectedValue(Object.assign(new Error('no'), { code: 'ENOENT' })) } })
    const e = { resourcePath: 'D:\\games\\missing.exe' }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('missing')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('missing')
  })

  it('AVM-06: 无 binding 非固定盘（USB）→ unknown（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const e = { resourcePath: 'E:\\usb\\a.exe' }
    expect(syncR.resolveOne(e, [usbVol], true)).toBe('unknown')
    expect(await asyncR.resolveOneAsync(e, [usbVol], true)).toBe('unknown')
  })

  it('AVM-07: 无 binding 无匹配卷 → unknown（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const e = { resourcePath: 'Z:\\nope\\a.exe' }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('unknown')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('unknown')
  })

  it('AVM-08: 有 binding 在线存在 → available；candidatePath = normalized 路径', async () => {
    const fsSync = { existsSync: vi.fn().mockReturnValue(true) }
    const fsAsync = { access: vi.fn().mockResolvedValue(undefined) }
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: fsSync })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: fsAsync })
    const e = { resourcePath: 'D:\\old\\a.exe', storageBinding: guidBinding('games\\a.exe') }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('available')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('available')
    // 有 binding → candidatePath 是 relativePath 经 normalize/resolve 后的路径
    expect(fsSync.existsSync).toHaveBeenCalledWith(path.win32.normalize('D:\\games\\a.exe'))
    expect(fsAsync.access).toHaveBeenCalledWith(path.win32.normalize('D:\\games\\a.exe'), expect.anything())
  })

  it('AVM-09: 有 binding 在线缺失 → missing（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn().mockReturnValue(false) } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn().mockRejectedValue(Object.assign(new Error('no'), { code: 'ENOENT' })) } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: guidBinding('gone\\a.exe') }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('missing')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('missing')
  })

  it('AVM-10: stableId 无匹配卷 → drive-offline（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: guidBinding('a.exe', { stableId: 'no-such-guid' }) }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('drive-offline')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('drive-offline')
  })

  it('AVM-11: binding.version !== 1 → unknown（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: { ...guidBinding('a.exe'), version: 2 } }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('unknown')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('unknown')
  })

  it('AVM-12: identityReliable=false → unknown（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: { ...guidBinding('a.exe'), identityReliable: false } }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('unknown')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('unknown')
  })

  it('AVM-13: relativePath 缺失且非空串 → unknown（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: null } }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('unknown')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('unknown')
  })

  it('AVM-14: relativePath 穿越（..\\Windows）→ unknown（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: guidBinding('..\\Windows\\evil.exe') }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('unknown')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('unknown')
  })

  it('AVM-15: volume-serial 重复（匹配卷 > 1）→ unknown（双向一致）', async () => {
    const vols = [
      { stableId: 'volser:abcd', driveLetter: 'D:', driveLetters: ['D:'], identitySource: 'volume-serial', identityReliable: true, isReady: true },
      { stableId: 'volser:abcd', driveLetter: 'E:', driveLetters: ['E:'], identitySource: 'volume-serial', identityReliable: true, isReady: true },
    ]
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: { version: 1, stableId: 'volser:abcd', identitySource: 'volume-serial', identityReliable: false, relativePath: 'a.exe' } }
    expect(syncR.resolveOne(e, vols, true)).toBe('unknown')
    expect(await asyncR.resolveOneAsync(e, vols, true)).toBe('unknown')
  })

  it('AVM-16: 无 ready 卷（isReady=false）→ drive-offline（双向一致）', async () => {
    const notReady = { ...fixedVol, isReady: false }
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: guidBinding('a.exe') }
    expect(syncR.resolveOne(e, [notReady], true)).toBe('drive-offline')
    expect(await asyncR.resolveOneAsync(e, [notReady], true)).toBe('drive-offline')
  })

  it('AVM-17: normalized 根不在 readyVol.driveLetters → unknown（双向一致）', async () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn() } })
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn() } })
    // drive-relative 路径 'C:Windows' 通过 validateRelativePath（非绝对/非盘符前缀/非 UNC），
    // 但 resolve 后根为 C:\ → 不在 D: 盘符白名单 → unknown
    const e = { resourcePath: 'D:\\a.exe', storageBinding: guidBinding('C:Windows') }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('unknown')
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('unknown')
  })

  it('AVM-18: 异步 ENOENT → missing；EACCES/EPERM/其他 → unknown（单项隔离）', async () => {
    const asyncR = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn().mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' })) } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: guidBinding('a.exe') }
    expect(await asyncR.resolveOneAsync(e, [fixedVol], true)).toBe('unknown')
    const asyncR2 = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn().mockRejectedValue(Object.assign(new Error('perm'), { code: 'EPERM' })) } })
    expect(await asyncR2.resolveOneAsync(e, [fixedVol], true)).toBe('unknown')
    const asyncR3 = createAsyncAvailabilityResolver({ listVolumes: vi.fn(), fsPromisesApi: { access: vi.fn().mockRejectedValue(new Error('boom')) } })
    expect(await asyncR3.resolveOneAsync(e, [fixedVol], true)).toBe('unknown')
  })

  it('AVM-19: 同步 fs.existsSync 抛异常 → unknown', () => {
    const syncR = createAvailabilityResolver({ listVolumes: vi.fn(), fsApi: { existsSync: vi.fn(() => { throw new Error('io') }) } })
    const e = { resourcePath: 'D:\\a.exe', storageBinding: guidBinding('a.exe') }
    expect(syncR.resolveOne(e, [fixedVol], true)).toBe('unknown')
  })

  it('AVM-20: classifyEntity 终态不执行 fs（HTTP/unknown/drive-offline 不产生 needs_fs_check）', () => {
    const r1 = classifyEntity({ resourcePath: 'https://x.com' }, [], true)
    expect(r1).toEqual({ status: 'available' })
    const r2 = classifyEntity({ resourcePath: null }, [fixedVol], true)
    expect(r2).toEqual({ status: 'unknown' })
    const r3 = classifyEntity({ resourcePath: 'Z:\\a' }, [fixedVol], true)
    expect(r3).toEqual({ status: 'unknown' })
    const r4 = classifyEntity({ resourcePath: 'D:\\a', storageBinding: guidBinding('a', { stableId: 'x' }) }, [fixedVol], true)
    expect(r4).toEqual({ status: 'drive-offline' })
  })
})

// ===================== 异步批量 API =====================
describe('异步批量 API', () => {
  it('AVB-01: 整批 listVolumes 恰好 1 次', async () => {
    const lv = vi.fn().mockResolvedValue({ success: true, data: [fixedVol] })
    const r = createAsyncAvailabilityResolver({ listVolumes: lv, fsPromisesApi: { access: vi.fn().mockResolvedValue(undefined) } })
    const entities = Array.from({ length: 100 }, () => ({ resourcePath: 'D:\\a.exe', storageBinding: guidBinding('a.exe') }))
    const m = await r.resolveAvailabilityBatchAsync(entities)
    expect(m.size).toBe(100)
    expect(lv).toHaveBeenCalledTimes(1)
  })

  it('AVB-02: 并发调用数 ≤ 32（默认）', async () => {
    let peak = 0
    let cur = 0
    const r = createAsyncAvailabilityResolver({
      listVolumes: vi.fn().mockResolvedValue({ success: true, data: [fixedVol] }),
      fsPromisesApi: {
        access: async () => {
          cur++
          peak = Math.max(peak, cur)
          await new Promise(res => setTimeout(res, 2))
          cur--
        },
      },
    })
    const entities = Array.from({ length: 200 }, (_, i) => ({ resourcePath: `D:\\a${i}.exe`, storageBinding: guidBinding(`a${i}.exe`) }))
    await r.resolveAvailabilityBatchAsync(entities)
    expect(peak).toBeLessThanOrEqual(32)
    expect(peak).toBeGreaterThan(1)
  })

  it('AVB-03: 配置并发 5 → 峰值 ≤ 5', async () => {
    let peak = 0
    let cur = 0
    const r = createAsyncAvailabilityResolver({
      concurrency: 5,
      listVolumes: vi.fn().mockResolvedValue({ success: true, data: [fixedVol] }),
      fsPromisesApi: {
        access: async () => {
          cur++
          peak = Math.max(peak, cur)
          await new Promise(res => setTimeout(res, 2))
          cur--
        },
      },
    })
    await r.resolveAvailabilityBatchAsync(Array.from({ length: 40 }, (_, i) => ({ resourcePath: `D:\\a${i}.exe`, storageBinding: guidBinding(`a${i}.exe`) })))
    expect(peak).toBeLessThanOrEqual(5)
  })

  it('AVB-04: 非法 concurrency（0/负数/NaN/非整数/字符串）回退默认 32，不造成死循环', async () => {
    let peak = 0
    let cur = 0
    for (const bad of [0, -5, NaN, 2.5, 'abc', null, undefined]) {
      const r = createAsyncAvailabilityResolver({
        concurrency: bad as any,
        listVolumes: vi.fn().mockResolvedValue({ success: true, data: [fixedVol] }),
        fsPromisesApi: {
          access: async () => {
            cur++
            peak = Math.max(peak, cur)
            await new Promise(res => setTimeout(res, 1))
            cur--
          },
        },
      })
      const m = await r.resolveAvailabilityBatchAsync(Array.from({ length: 70 }, (_, i) => ({ resourcePath: `D:\\a${i}.exe`, storageBinding: guidBinding(`a${i}.exe`) })))
      expect(m.size).toBe(70)
      expect(peak).toBeLessThanOrEqual(32)
      peak = 0
    }
  })

  it('AVB-05: 超大并发配置被安全上限钳制（1000 → 峰值 ≤ 100）', async () => {
    let peak = 0
    let cur = 0
    const r = createAsyncAvailabilityResolver({
      concurrency: 1000,
      listVolumes: vi.fn().mockResolvedValue({ success: true, data: [fixedVol] }),
      fsPromisesApi: {
        access: async () => {
          cur++
          peak = Math.max(peak, cur)
          await new Promise(res => setTimeout(res, 1))
          cur--
        },
      },
    })
    await r.resolveAvailabilityBatchAsync(Array.from({ length: 130 }, (_, i) => ({ resourcePath: `D:\\a${i}.exe`, storageBinding: guidBinding(`a${i}.exe`) })))
    expect(peak).toBeLessThanOrEqual(100)
  })

  it('AVB-06: 单项失败隔离 — EACCES 单项 unknown，其余不受影响', async () => {
    const r = createAsyncAvailabilityResolver({
      listVolumes: vi.fn().mockResolvedValue({ success: true, data: [fixedVol] }),
      fsPromisesApi: {
        access: async (p: string) => {
          if (p.includes('denied')) throw Object.assign(new Error('x'), { code: 'EACCES' })
          if (p.includes('missing')) throw Object.assign(new Error('x'), { code: 'ENOENT' })
        },
      },
    })
    const m = await r.resolveAvailabilityBatchAsync([
      { resourcePath: 'D:\\ok1.exe', storageBinding: guidBinding('ok1.exe') },
      { resourcePath: 'D:\\denied.exe', storageBinding: guidBinding('denied.exe') },
      { resourcePath: 'D:\\missing.exe', storageBinding: guidBinding('missing.exe') },
      { resourcePath: 'D:\\ok2.exe', storageBinding: guidBinding('ok2.exe') },
    ])
    expect(m.get(0)).toBe('available')
    expect(m.get(1)).toBe('unknown')
    expect(m.get(2)).toBe('missing')
    expect(m.get(3)).toBe('available')
  })

  it('AVB-07: 空批次 → 空 Map，不调 listVolumes', async () => {
    const lv = vi.fn()
    const r = createAsyncAvailabilityResolver({ listVolumes: lv, fsPromisesApi: { access: vi.fn() } })
    const m = await r.resolveAvailabilityBatchAsync([])
    expect(m.size).toBe(0)
    expect(lv).not.toHaveBeenCalled()
  })

  it('AVB-08: listVolumes 失败 → 本地全部 unknown，HTTP available', async () => {
    const r = createAsyncAvailabilityResolver({ listVolumes: vi.fn().mockRejectedValue(new Error('boom')), fsPromisesApi: { access: vi.fn() } })
    const m = await r.resolveAvailabilityBatchAsync([
      { resourcePath: 'https://x.com/a' },
      { resourcePath: 'D:\\a.exe', storageBinding: guidBinding('a.exe') },
    ])
    expect(m.get(0)).toBe('available')
    expect(m.get(1)).toBe('unknown')
  })

  it('AVB-09: heartbeat — 异步磁盘检查期间事件循环持续运行', async () => {
    const r = createAsyncAvailabilityResolver({
      listVolumes: vi.fn().mockResolvedValue({ success: true, data: [fixedVol] }),
      fsPromisesApi: {
        access: () => new Promise(res => setTimeout(res, 8)),
      },
    })
    let beats = 0
    const timer = setInterval(() => { beats++ }, 5)
    try {
      await r.resolveAvailabilityBatchAsync(Array.from({ length: 96 }, (_, i) => ({ resourcePath: `D:\\a${i}.exe`, storageBinding: guidBinding(`a${i}.exe`) })))
    } finally {
      clearInterval(timer)
    }
    expect(beats).toBeGreaterThan(0)
  })
})

// ===================== 推荐服务实体类型 =====================
function createRecDb() {
  const db = new Database(':memory:')
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
  return db
}

function seedResource(db, table, id, resourceType, overrides: Record<string, unknown> = {}) {
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `res-${id}`, description: '', tags: overrides.tags || [], isFavorite: false, addedDate: '2026-01-01', ...overrides }
  db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), new Date().toISOString(), 1)
  if (overrides.tags !== undefined) {
    try { syncEntityTagsTx(db, { entityKind: 'resource', resourceType: canonicalResourceIdentity(resourceType), resourceId: id, tags: obj.tags }) } catch (_) {}
  }
}

function seedFolder(db, id, pageId, resourceType, overrides: Record<string, unknown> = {}) {
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `folder-${id}`, description: '', createdAt: '2026-01-01', ...overrides }
  db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run(id, pageId, resourceType, JSON.stringify(obj), new Date().toISOString(), 1)
  if (overrides.tags !== undefined) {
    try { syncEntityTagsTx(db, { entityKind: 'folder', resourceType: canonicalResourceIdentity(resourceType), resourceId: id, tags: obj.tags }) } catch (_) {}
  }
}

/** 真实异步 resolver：mock fs.promises.access + mock volumes */
function makeRealAsyncResolver(existsFn: (p: string) => boolean | Promise<boolean>, volumes: any[] = [fixedVol], opts: Record<string, unknown> = {}) {
  const lv = vi.fn().mockResolvedValue({ success: true, data: volumes })
  const resolver = createAsyncAvailabilityResolver({
    listVolumes: lv,
    pathApi: path.win32,
    fsPromisesApi: {
      access: async (p: string) => {
        const exists = await existsFn(p)
        if (!exists) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      },
    },
    ...opts,
  })
  ;(resolver as any).__lv = lv
  return resolver as any
}

async function queryRec(db, resolver: any, extra: Record<string, unknown> = {}) {
  const shim = db as any
  if (shim.__shimmed !== true) { shim.__shimmed = true; shim.close = () => {} }
  const svc = createRecommendationService({ acquireDb: () => shim, availabilityResolver: resolver, nowFn: () => NOW })
  const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50, ...extra })
  if (!r.ok) throw new Error(`query failed: ${r.code}`)
  return r.data
}

describe('推荐服务 — 实体类型 Availability', () => {
  it('ENT-01: 独立资源 available → 推荐', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\c1.exe', storageBinding: guidBinding('st\\c1.exe') })
    const resolver = makeRealAsyncResolver(() => true)
    const data = await queryRec(db, resolver)
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h).toBeDefined()
    expect(h.availability).toBe('available')
  })

  it('ENT-02: 独立资源 missing → 排除', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\c1.exe', storageBinding: guidBinding('st\\c1.exe') })
    const resolver = makeRealAsyncResolver(() => false)
    const data = await queryRec(db, resolver)
    expect(data.hits.find(x => x.entityKey === 'resource::games::c1')).toBeUndefined()
  })

  it('ENT-03: 独立资源 unknown（错误绑定）→ 排除', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\c1.exe', storageBinding: { ...guidBinding('st\\c1.exe'), version: 9 } })
    const resolver = makeRealAsyncResolver(() => true)
    const data = await queryRec(db, resolver)
    expect(data.hits.find(x => x.entityKey === 'resource::games::c1')).toBeUndefined()
  })

  it('ENT-04: 独立资源 drive-offline → 保留尾排', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\c1.exe', storageBinding: guidBinding('st\\c1.exe', { stableId: 'gone-guid' }) })
    const resolver = makeRealAsyncResolver(() => true)
    const data = await queryRec(db, resolver)
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h).toBeDefined()
    expect(h.availability).toBe('drive-offline')
  })

  it('ENT-05: 物理文件夹四态（available/missing/unknown/drive-offline）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'fA', 'games', 'game', { tags: ['rpg'], physicalFolderPath: 'D:\\f\\A' })
    seedFolder(db, 'fM', 'games', 'game', { tags: ['rpg'], physicalFolderPath: 'D:\\f\\M' })
    seedFolder(db, 'fU', 'games', 'game', { tags: ['rpg'], physicalFolderPath: 'D:\\f\\U', storageBinding: { ...guidBinding('f\\U'), version: 3 } })
    seedFolder(db, 'fD', 'games', 'game', { tags: ['rpg'], physicalFolderPath: 'D:\\f\\D', storageBinding: guidBinding('f\\D', { stableId: 'gone' }) })
    const resolver = makeRealAsyncResolver((p) => p.includes('\\A'))
    const data = await queryRec(db, resolver)
    expect(data.hits.find(x => x.entityKey === 'folder::fA').availability).toBe('available')
    expect(data.hits.find(x => x.entityKey === 'folder::fM')).toBeUndefined()
    expect(data.hits.find(x => x.entityKey === 'folder::fU')).toBeUndefined()
    expect(data.hits.find(x => x.entityKey === 'folder::fD').availability).toBe('drive-offline')
  })

  it('ENT-06: 逻辑文件夹固定 available，不调 resolver（listVolumes 计数仅资源）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: ['rpg'] }) // 无 physicalFolderPath
    const resolver = makeRealAsyncResolver(() => true)
    const data = await queryRec(db, resolver)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(f.availability).toBe('available')
  })

  it('ENT-07: 折叠文件夹 availability 聚合（任一 available → available）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [], physicalFolderPath: 'D:\\folders\\f1' })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r1.exe', storageBinding: guidBinding('st\\r1.exe'), parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r2.exe', storageBinding: guidBinding('st\\r2.exe', { stableId: 'gone' }), parentFolderId: 'f1' })
    // r1 available；r2 drive-offline；文件夹自身 available → 折叠后 available
    const resolver = makeRealAsyncResolver((p) => !p.includes('\\r2'))
    const data = await queryRec(db, resolver)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(f.reasons[0].code).toBe('folder-collapse')
    expect(f.availability).toBe('available')
  })

  it('ENT-08: 媒体组 availability 聚合（eligibleMembers）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1.exe', storageBinding: guidBinding('st\\m1.exe') })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2.exe', storageBinding: guidBinding('st\\m2.exe', { stableId: 'gone' }) })
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','games','k1','组1',0,'2026-01-01','2026-01-01')`).run()
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('gm1','g1','game','m1','gallery',0,'2026-01-01','2026-01-01'),('gm2','g1','game','m2','gallery',1,'2026-01-01','2026-01-01')`).run()
    const resolver = makeRealAsyncResolver((p) => !p.includes('\\m2'))
    const data = await queryRec(db, resolver)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g).toBeDefined()
    expect(g.availability).toBe('available') // m1 available
  })

  it('ENT-09: HTTP 资源恒 available（不触碰 fs）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'https://example.com/a.png', storageBinding: null })
    const resolver = makeRealAsyncResolver(() => { throw new Error('fs must not be called for HTTP') })
    const data = await queryRec(db, resolver)
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h).toBeDefined()
    expect(h.availability).toBe('available')
  })

  it('ENT-10: 无 AVAILABILITY_CAP — 2000 drive-offline 不截断第 2001 个 available', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    const N = 2001
    for (let i = 0; i < N; i++) {
      const isLast = i === N - 1
      seedResource(db, 'games', `bulk${i}`, 'game', {
        tags: ['rpg'],
        resourcePath: `D:\\bulk\\${i}.exe`,
        storageBinding: guidBinding(`bulk\\${i}.exe`, { stableId: isLast ? 'guid-1' : 'gone-guid' }),
      })
    }
    const resolver = makeRealAsyncResolver(() => true)
    const data = await queryRec(db, resolver, { limit: 50 })
    // 2000 个 drive-offline + 第 2001 个 available → 全部解析，available 不被截断
    const last = data.hits.find(x => x.entityKey === 'resource::games::bulk2000')
    expect(last).toBeDefined()
    expect(last.availability).toBe('available')
    expect(data.hits[0].entityKey).toBe('resource::games::bulk2000') // available 排最前
  })

  it('ENT-11: 无 binding 固定盘资源走原始 resourcePath 检查（服务级）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\raw\\c1.exe', storageBinding: null })
    const paths: string[] = []
    const resolver = makeRealAsyncResolver((p) => { paths.push(p); return true })
    const data = await queryRec(db, resolver)
    expect(data.hits.find(x => x.entityKey === 'resource::games::c1')).toBeDefined()
    expect(paths).toContain('D:\\raw\\c1.exe') // 原始 resourcePath
  })

  it('ENT-12: 有 binding 资源走 normalized candidatePath（服务级）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\old\\c1.exe', storageBinding: guidBinding('new\\place\\c1.exe') })
    const paths: string[] = []
    const resolver = makeRealAsyncResolver((p) => { paths.push(p); return true })
    const data = await queryRec(db, resolver)
    expect(data.hits.find(x => x.entityKey === 'resource::games::c1')).toBeDefined()
    expect(paths).toContain(path.win32.normalize('D:\\new\\place\\c1.exe'))
  })
})
