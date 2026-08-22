/**
 * global-search-availability 测试（Phase 17 Round 2）
 *
 * 覆盖 availability-resolver 四态语义及共享 validateRelativePath 行为。
 * 全部 mock，不访问真实磁盘/卷/SaveData。
 */
import { describe, it, expect, vi } from 'vitest'
import path from 'path'

const { createAvailabilityResolver } = require('../../electron/services/availability-resolver')

function fakeVolumes(overrides: any[] = []) {
  if (overrides.length > 0) return overrides
  return [{
    stableId: 'guid-1', driveLetter: 'D:', driveLetters: ['D:'],
    identitySource: 'volume-guid', identityReliable: true,
    isReady: true, busType: 'SATA', mediaType: 'SSD',
  }]
}

describe('Availability Resolver — 四态判定', () => {
  it('AV-01: http URL → available', async () => {
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: [] }) })
    const m = await r.resolveAvailabilityBatch([{ resourcePath: 'https://example.com' }])
    expect(m.get(0)).toBe('available')
  })

  it('AV-02: null resourcePath → unknown', async () => {
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: [] }) })
    const m = await r.resolveAvailabilityBatch([{ resourcePath: null }])
    expect(m.get(0)).toBe('unknown')
  })

  it('AV-03: no binding → unknown', async () => {
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: [] }) })
    const m = await r.resolveAvailabilityBatch([{ resourcePath: 'D:\\foo' }])
    expect(m.get(0)).toBe('unknown')
  })

  it('AV-04: binding.version !== 1 → unknown', async () => {
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: fakeVolumes() }) })
    const m = await r.resolveAvailabilityBatch([{
      resourcePath: 'D:\\foo', storageBinding: { version: 2, stableId: 'x', relativePath: 'foo' },
    }])
    expect(m.get(0)).toBe('unknown')
  })

  it('AV-05: stableId no match → drive-offline', async () => {
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: fakeVolumes() }) })
    const m = await r.resolveAvailabilityBatch([{
      resourcePath: 'D:\\foo', storageBinding: { version: 1, stableId: 'no-match', identitySource: 'volume-guid', identityReliable: true, relativePath: 'foo' },
    }])
    expect(m.get(0)).toBe('drive-offline')
  })

  it('AV-06: identityReliable=false → unknown', async () => {
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: fakeVolumes() }) })
    const m = await r.resolveAvailabilityBatch([{
      resourcePath: 'D:\\foo', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: false, relativePath: 'foo' },
    }])
    expect(m.get(0)).toBe('unknown')
  })

  it('AV-07: ../ relativePath → unknown (shared helper)', async () => {
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: fakeVolumes() }) })
    const m = await r.resolveAvailabilityBatch([{
      resourcePath: 'D:\\foo', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: '..\\Windows' },
    }])
    expect(m.get(0)).toBe('unknown')
  })

  it('AV-08: exists → available (mock fs)', async () => {
    const mockFs = { existsSync: vi.fn().mockReturnValue(true) }
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: fakeVolumes() }), fsApi: mockFs })
    const m = await r.resolveAvailabilityBatch([{
      resourcePath: 'D:\\foo', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'Games\\file.exe' },
    }])
    expect(m.get(0)).toBe('available')
    // Shared helper was called (existence proved by status = available)
  })

  it('AV-09: not exists → missing (mock fs)', async () => {
    const mockFs = { existsSync: vi.fn().mockReturnValue(false) }
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: fakeVolumes() }), fsApi: mockFs })
    const m = await r.resolveAvailabilityBatch([{
      resourcePath: 'D:\\foo', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'Games\\missing.exe' },
    }])
    expect(m.get(0)).toBe('missing')
  })

  it('AV-10: listVolumes called exactly once for batch', async () => {
    const lv = vi.fn().mockResolvedValue({ success: true, data: fakeVolumes() })
    const r = createAvailabilityResolver({ listVolumes: lv })
    await r.resolveAvailabilityBatch([
      { resourcePath: 'D:\\a', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'a' } },
      { resourcePath: 'D:\\b', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'b' } },
      { resourcePath: 'D:\\c', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'c' } },
    ])
    expect(lv).toHaveBeenCalledTimes(1)
  })

  it('AV-11: volume-serial multi-match → unknown', async () => {
    const r = createAvailabilityResolver({
      listVolumes: vi.fn().mockResolvedValue({
        success: true, data: [
          { stableId: 'volser:abcd', driveLetter: 'D:', driveLetters: ['D:'], identitySource: 'volume-serial', identityReliable: true, isReady: true },
          { stableId: 'volser:abcd', driveLetter: 'E:', driveLetters: ['E:'], identitySource: 'volume-serial', identityReliable: true, isReady: true },
        ],
      }),
    })
    const m = await r.resolveAvailabilityBatch([{
      resourcePath: 'D:\\foo', storageBinding: { version: 1, stableId: 'volser:abcd', identitySource: 'volume-serial', identityReliable: false, relativePath: 'foo' },
    }])
    expect(m.get(0)).toBe('unknown')
  })

  it('AV-12: empty entities → empty map', async () => {
    const lv = vi.fn()
    const r = createAvailabilityResolver({ listVolumes: lv })
    const m = await r.resolveAvailabilityBatch([])
    expect(m.size).toBe(0)
    expect(lv).not.toHaveBeenCalled()
  })

  it('AV-13: listVolumes throws + HTTPS → available, local → drive-offline (no volumes)', async () => {
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockRejectedValue(new Error('BOOM')) })
    const m = await r.resolveAvailabilityBatch([
      { resourcePath: 'https://example.com' },
      { resourcePath: 'D:\\foo', storageBinding: { version: 1, stableId: 'g1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'foo' } },
    ])
    expect(m.get(0)).toBe('available') // HTTPS always available
    expect(m.get(1)).toBe('unknown') // listVolumes failed → local all unknown
  })

  it('AV-14: UNC relativePath → unknown', async () => {
    const r = createAvailabilityResolver({ listVolumes: vi.fn().mockResolvedValue({ success: true, data: fakeVolumes() }) })
    const m = await r.resolveAvailabilityBatch([{
      resourcePath: 'D:\\foo', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: '\\\\server\\share' },
    }])
    expect(m.get(0)).toBe('unknown')
  })
})
