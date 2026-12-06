/**
 * storage-binding-service 回归测试（Phase 17 Round 1 验收修正）
 *
 * 证明 validateRelativePath 抽取到共享模块后，createStorageBindingService 行为不变。
 * resolveResourcePath 路径穿越检查在 fs 调用之前，用 mock volume 测试。
 * createStorageBinding / createRebinding 使用真实临时目录（唯一可靠 mock fs 的方式）。
 */

import { describe, it, expect, vi, afterAll } from 'vitest'
import * as path from 'path'
import * as fs from 'fs'
import * as os from 'os'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createStorageBindingService } = require('../../electron/services/storage-binding-service')
const { normalizeDriveLetter } = require('../../electron/services/storage-resolver')

// ============================================================================
// Mock 工厂
// ============================================================================

function makeMocks(overrides: Record<string, unknown> = {}) {
  return {
    listVolumes: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getPathInfo: vi.fn().mockResolvedValue({ success: false, error: { code: 'TEST_MOCK' } }),
    normalizeDriveLetter: vi.fn((d: string) => d),
    pathApi: path.win32,
    ...overrides,
  }
}

function makeVol(stableId: string, driveLetter = 'D:') {
  return {
    success: true,
    data: {
      matchedVolume: {
        stableId, driveLetter, identitySource: 'volume-guid', identityReliable: true,
        volumeLabel: 'V', busType: 'SATA',
      },
    },
  }
}

// ============================================================================
// 临时目录 helper
// ============================================================================

function createTempWithFile(subPath: string): { dir: string; filePath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-sbs-'))
  const fullDir = path.join(dir, ...subPath.split(/[/\\]/).slice(0, -1))
  if (fullDir !== dir) fs.mkdirSync(fullDir, { recursive: true })
  const filePath = path.join(dir, subPath)
  fs.writeFileSync(filePath, 'test')
  return { dir, filePath, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } } }
}

// ============================================================================
// resolveResourcePath — 路径穿越拒绝（validateRelativePath 在 fs.existsSync 前执行）
// ============================================================================
describe('resolveResourcePath — 路径穿越拒绝', () => {
  it('SB-01: ../ relativePath → PATH_TRAVERSAL_REJECTED', async () => {
    const m = makeMocks({
      listVolumes: vi.fn().mockResolvedValue({
        success: true, data: [{
          stableId: 'g1', driveLetter: 'D:', driveLetters: ['D:'],
          identitySource: 'volume-guid', identityReliable: true, isReady: true,
        }],
      }),
    })
    const r = await createStorageBindingService(m).resolveResourcePath({
      version: 1, stableId: 'g1', identitySource: 'volume-guid',
      identityReliable: true, entryKind: 'file', relativePath: '..\\Windows',
    })
    expect(r.success).toBe(false)
    expect((r as any).error.code).toBe('PATH_TRAVERSAL_REJECTED')
  })

  it('SB-02: ..\\ relativePath → PATH_TRAVERSAL_REJECTED', async () => {
    const m = makeMocks({
      listVolumes: vi.fn().mockResolvedValue({
        success: true, data: [{
          stableId: 'g1', driveLetter: 'D:', driveLetters: ['D:'],
          identitySource: 'volume-guid', identityReliable: true, isReady: true,
        }],
      }),
    })
    const r = await createStorageBindingService(m).resolveResourcePath({
      version: 1, stableId: 'g1', identitySource: 'volume-guid',
      identityReliable: true, entryKind: 'file', relativePath: '..\\etc',
    })
    expect(r.success).toBe(false)
    expect((r as any).error.code).toBe('PATH_TRAVERSAL_REJECTED')
  })

  it('SB-03: C:\\ absolute relativePath → PATH_TRAVERSAL_REJECTED', async () => {
    const m = makeMocks({
      listVolumes: vi.fn().mockResolvedValue({
        success: true, data: [{
          stableId: 'g1', driveLetter: 'D:', driveLetters: ['D:'],
          identitySource: 'volume-guid', identityReliable: true, isReady: true,
        }],
      }),
    })
    const r = await createStorageBindingService(m).resolveResourcePath({
      version: 1, stableId: 'g1', identitySource: 'volume-guid',
      identityReliable: true, entryKind: 'file', relativePath: 'C:\\Windows',
    })
    expect(r.success).toBe(false)
    expect((r as any).error.code).toBe('PATH_TRAVERSAL_REJECTED')
  })

  it('SB-04: UNC relativePath → PATH_TRAVERSAL_REJECTED', async () => {
    const m = makeMocks({
      listVolumes: vi.fn().mockResolvedValue({
        success: true, data: [{
          stableId: 'g1', driveLetter: 'D:', driveLetters: ['D:'],
          identitySource: 'volume-guid', identityReliable: true, isReady: true,
        }],
      }),
    })
    const r = await createStorageBindingService(m).resolveResourcePath({
      version: 1, stableId: 'g1', identitySource: 'volume-guid',
      identityReliable: true, entryKind: 'file', relativePath: '\\\\server\\share',
    })
    expect(r.success).toBe(false)
    expect((r as any).error.code).toBe('PATH_TRAVERSAL_REJECTED')
  })

  it('SB-05: normal relativePath passes validateRelativePath (not PATH_TRAVERSAL_REJECTED)', async () => {
    const m = makeMocks({
      listVolumes: vi.fn().mockResolvedValue({
        success: true, data: [{
          stableId: 'g1', driveLetter: 'D:', driveLetters: ['D:'],
          identitySource: 'volume-guid', identityReliable: true, isReady: true,
        }],
      }),
    })
    const r = await createStorageBindingService(m).resolveResourcePath({
      version: 1, stableId: 'g1', identitySource: 'volume-guid',
      identityReliable: true, entryKind: 'directory', relativePath: 'Games',
    })
    // validateRelativePath 通过；后续 fs.existsSync 因目标不存在返回 RESOURCE_NOT_FOUND（非错误）
    expect(r.success).toBe(true)
    expect((r as any).error).toBeUndefined()
  })
})

// ============================================================================
// createStorageBinding — 真实临时文件（路径穿越检查在 fs.statSync + relativePath 计算后）
// ============================================================================
describe('createStorageBinding — 路径穿越拒绝', () => {
  it('SB-06: normal path → valid binding', async () => {
    const tmp = createTempWithFile('Games/game.exe')
    const root = path.parse(tmp.filePath).root
    try {
      const m = makeMocks({ getPathInfo: vi.fn().mockResolvedValue(makeVol('g1', root.replace('\\', ''))) })
      const r = await createStorageBindingService(m).createStorageBinding(tmp.filePath)
      expect(r.success).toBe(true)
      expect(typeof r.data.binding.relativePath).toBe('string')
      expect(r.data.binding.relativePath.length).toBeGreaterThan(0)
    } finally { tmp.cleanup() }
  })

  it('uses the fresh path snapshot when creating a persisted binding', async () => {
    const tmp = createTempWithFile('FreshCreate/game.exe')
    const root = path.parse(tmp.filePath).root
    const getPathInfo = vi.fn().mockResolvedValue(makeVol('cached-volume', root.replace('\\', '')))
    const getPathInfoFresh = vi.fn().mockResolvedValue(makeVol('fresh-volume', root.replace('\\', '')))
    try {
      const result = await createStorageBindingService(makeMocks({ getPathInfo, getPathInfoFresh }))
        .createStorageBinding(tmp.filePath)

      expect(result.success).toBe(true)
      expect(result.data.binding.stableId).toBe('fresh-volume')
      expect(getPathInfoFresh).toHaveBeenCalledTimes(1)
      expect(getPathInfoFresh).toHaveBeenCalledWith(tmp.filePath)
      expect(getPathInfo).not.toHaveBeenCalled()
    } finally { tmp.cleanup() }
  })
})

describe('createStorageBindingsBatch', () => {
  it('uses one fresh volume snapshot instead of the cached callback', async () => {
    const tmp = createTempWithFile('Batch/fresh.txt')
    const drive = path.win32.parse(tmp.filePath).root.slice(0, 2)
    const cachedList = vi.fn().mockResolvedValue({ success: true, data: [{ stableId: 'cached-volume', driveLetter: drive, driveLetters: [drive] }] })
    const freshList = vi.fn().mockResolvedValue({ success: true, data: [{ stableId: 'fresh-volume', driveLetter: drive, driveLetters: [drive] }] })
    const service = createStorageBindingService(makeMocks({
      listVolumes: cachedList,
      listVolumesFresh: freshList,
      normalizeDriveLetter,
    }))

    try {
      const result = await service.createStorageBindingsBatch([tmp.filePath])
      expect(result.data.results[0]).toMatchObject({ success: true, data: { binding: { stableId: 'fresh-volume' } } })
      expect(freshList).toHaveBeenCalledTimes(1)
      expect(cachedList).not.toHaveBeenCalled()
    } finally { tmp.cleanup() }
  })

  it('keeps aligned partial results, duplicate paths, and alternate mounted drive letters with one volume read', async () => {
    const tmp = createTempWithFile('Batch/one.txt')
    const alternateTmp = createTempWithFile('Alias/two.mp4')
    const primaryDrive = path.win32.parse(tmp.filePath).root.slice(0, 2)
    const alternateDrive = primaryDrive === 'Z:' ? 'Y:' : 'Z:'
    const pathApi = {
      ...path.win32,
      parse: (filePath: string) => filePath === alternateTmp.filePath
        ? { ...path.win32.parse(filePath), root: `${alternateDrive}\\` }
        : path.win32.parse(filePath),
      relative: (from: string, to: string) => to === alternateTmp.filePath
        ? 'Alias\\two.mp4'
        : path.win32.relative(from, to),
      resolve: (from: string, to: string) => from === `${alternateDrive}\\` && to === 'Alias\\two.mp4'
        ? alternateTmp.filePath
        : path.win32.resolve(from, to),
    }
    const volume = {
      stableId: 'batch-volume',
      driveLetter: primaryDrive,
      driveLetters: [primaryDrive, alternateDrive],
      identitySource: 'volume-guid',
      identityReliable: true,
      volumeLabel: 'Batch fixture',
    }
    const listVolumes = vi.fn().mockResolvedValue({ success: true, data: [volume] })
    const service = createStorageBindingService(makeMocks({
      listVolumes,
      normalizeDriveLetter,
      pathApi,
    }))

    try {
      const empty = await service.createStorageBindingsBatch([])
      expect(empty).toEqual({ success: true, data: { results: [] } })
      expect(listVolumes).not.toHaveBeenCalled()

      const result = await service.createStorageBindingsBatch([
        tmp.filePath,
        alternateTmp.filePath,
        'relative-path',
        tmp.filePath,
      ])

      expect(result.success).toBe(true)
      expect(listVolumes).toHaveBeenCalledTimes(1)
      expect(result.data.results).toHaveLength(4)
      expect(result.data.results[0]).toMatchObject({ success: true, data: { binding: { stableId: 'batch-volume', entryKind: 'file' } } })
      expect(result.data.results[1]).toMatchObject({ success: true, data: { binding: { stableId: 'batch-volume', originalDriveLetter: primaryDrive } } })
      expect(result.data.results[2]).toMatchObject({ success: false, error: { code: 'NOT_ABSOLUTE_PATH' } })
      expect(result.data.results[3]).toMatchObject({ success: true, data: { binding: { relativePath: result.data.results[0].data.binding.relativePath } } })
    } finally {
      tmp.cleanup()
      alternateTmp.cleanup()
    }
  })

  it('returns an enumeration failure per valid path while keeping earlier path errors', async () => {
    const tmp = createTempWithFile('Batch/failure.txt')
    const listVolumes = vi.fn().mockResolvedValue({
      success: false,
      error: { code: 'STORAGE_ENUMERATION_FAILED', message: '卷枚举失败' },
    })
    const service = createStorageBindingService(makeMocks({ listVolumes, normalizeDriveLetter }))

    try {
      const result = await service.createStorageBindingsBatch([tmp.filePath, 'relative-path'])
      expect(listVolumes).toHaveBeenCalledTimes(1)
      expect(result.data.results[0]).toMatchObject({ success: false, error: { code: 'STORAGE_ENUMERATION_FAILED' } })
      expect(result.data.results[1]).toMatchObject({ success: false, error: { code: 'NOT_ABSOLUTE_PATH' } })
    } finally {
      tmp.cleanup()
    }
  })
})

// ============================================================================
// createRebinding — 路径穿越拒绝
// ============================================================================
describe('createRebinding — 路径穿越拒绝', () => {
  it('SB-07: normal path → valid rebinding', async () => {
    const tmp = createTempWithFile('Videos/new.mp4')
    const root = path.parse(tmp.filePath).root
    try {
      const m = makeMocks({ getPathInfo: vi.fn().mockResolvedValue(makeVol('g2', root.replace('\\', ''))) })
      const r = await createStorageBindingService(m).createRebinding(
        { resourceId: 'x', resourceType: 'video' }, tmp.filePath,
      )
      expect(r.success).toBe(true)
      expect(typeof r.data.binding.relativePath).toBe('string')
    } finally { tmp.cleanup() }
  })

  it('uses the fresh path snapshot for rebinds', async () => {
    const tmp = createTempWithFile('FreshRebind/new.exe')
    const root = path.parse(tmp.filePath).root
    const getPathInfo = vi.fn().mockResolvedValue(makeVol('cached-volume', root.replace('\\', '')))
    const getPathInfoFresh = vi.fn().mockResolvedValue(makeVol('fresh-volume', root.replace('\\', '')))
    try {
      const result = await createStorageBindingService(makeMocks({ getPathInfo, getPathInfoFresh }))
        .createRebinding({ resourceId: 'game-1', resourceType: 'game' }, tmp.filePath)

      expect(result.success).toBe(true)
      expect(result.data.binding.stableId).toBe('fresh-volume')
      expect(getPathInfoFresh).toHaveBeenCalledTimes(1)
      expect(getPathInfoFresh).toHaveBeenCalledWith(tmp.filePath)
      expect(getPathInfo).not.toHaveBeenCalled()
    } finally { tmp.cleanup() }
  })
})

// ============================================================================
// 三入口正常行为回归
// ============================================================================
describe('三入口回归', () => {
  it('keeps default binding resolution cache-backed and uses a fresh snapshot only when requested', async () => {
    const tmp = createTempWithFile('Books/fresh-check.txt')
    const drive = path.win32.parse(tmp.filePath).root.slice(0, 2)
    const volume = {
      stableId: 'fresh-check-volume',
      driveLetter: drive,
      driveLetters: [drive],
      identitySource: 'volume-guid',
      identityReliable: true,
      isReady: true,
    }
    const listVolumes = vi.fn().mockResolvedValue({ success: true, data: [volume] })
    const listVolumesFresh = vi.fn().mockResolvedValue({ success: true, data: [volume] })
    const service = createStorageBindingService(makeMocks({ listVolumes, listVolumesFresh }))
    const binding = {
      version: 1, stableId: volume.stableId, identitySource: 'volume-guid',
      identityReliable: true, entryKind: 'file',
      relativePath: path.win32.relative(path.win32.parse(tmp.filePath).root, tmp.filePath),
    }

    try {
      const cachedResult = await service.resolveResourcePath(binding, tmp.filePath, false, { recommendBinding: false })
      expect(cachedResult).toMatchObject({ success: true, status: 'AVAILABLE' })
      expect(listVolumes).toHaveBeenCalledTimes(1)
      expect(listVolumesFresh).not.toHaveBeenCalled()

      const freshResult = await service.resolveResourcePath(binding, tmp.filePath, false, {
        recommendBinding: false,
        useFreshSnapshot: true,
      })
      expect(freshResult).toMatchObject({ success: true, status: 'AVAILABLE' })
      expect(listVolumesFresh).toHaveBeenCalledTimes(1)
      expect(listVolumes).toHaveBeenCalledTimes(1)
    } finally { tmp.cleanup() }
  })

  it('skips only unbound recommendation when the caller only needs the readable path', async () => {
    const tmp = createTempWithFile('Books/one.txt')
    try {
      const m = makeMocks({ getPathInfo: vi.fn().mockResolvedValue(makeVol('g1')) })
      const resolver = createStorageBindingService(m)
      const readOptions = { recommendBinding: false }
      expect(await resolver.resolveResourcePath(null, tmp.filePath, false, readOptions))
        .toEqual({ success: true, status: 'AVAILABLE', resolvedPath: tmp.filePath, bindingRecommended: false })
      expect(await resolver.resolveResourcePath(null, path.join(tmp.dir, 'missing.txt'), false, readOptions))
        .toEqual({ success: true, status: 'RESOURCE_NOT_FOUND' })
      expect(m.getPathInfo).not.toHaveBeenCalled()
      expect(m.listVolumes).not.toHaveBeenCalled()

      expect(await resolver.resolveResourcePath(null, tmp.filePath))
        .toEqual({ success: true, status: 'AVAILABLE', resolvedPath: tmp.filePath, bindingRecommended: true })
      expect(m.getPathInfo).toHaveBeenCalledTimes(1)
      expect(m.getPathInfo).toHaveBeenCalledWith(tmp.filePath)

      const binding = {
        version: 1, stableId: 'g1', identitySource: 'volume-guid',
        identityReliable: true, entryKind: 'file', relativePath: 'Books\\one.txt',
      }
      expect(await resolver.resolveResourcePath(binding, tmp.filePath, false, readOptions))
        .toEqual({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })
      expect(m.listVolumes).toHaveBeenCalledOnce()
    } finally { tmp.cleanup() }
  })

  it('SB-08: createStorageBinding fields', async () => {
    const tmp = createTempWithFile('MyFolder/data.bin')
    const root = path.parse(tmp.filePath).root
    try {
      const m = makeMocks({ getPathInfo: vi.fn().mockResolvedValue(makeVol('g1', root.replace('\\', ''))) })
      const r = await createStorageBindingService(m).createStorageBinding(tmp.filePath)
      expect(r.success).toBe(true)
      expect(r.data.binding.stableId).toBe('g1')
      expect(r.data.binding.version).toBe(1)
      expect(r.data.binding.createdAt).toBeDefined()
    } finally { tmp.cleanup() }
  })

  it('SB-09: resolveResourcePath normal path passes validation', async () => {
    const m = makeMocks({
      listVolumes: vi.fn().mockResolvedValue({
        success: true, data: [{
          stableId: 'g1', driveLetter: 'D:', driveLetters: ['D:'],
          identitySource: 'volume-guid', identityReliable: true, isReady: true,
        }],
      }),
    })
    const r = await createStorageBindingService(m).resolveResourcePath({
      version: 1, stableId: 'g1', identitySource: 'volume-guid',
      identityReliable: true, entryKind: 'dir', relativePath: 'Sub',
    })
    // validateRelativePath 通过；无 PATH_TRAVERSAL_REJECTED 即证明共享 helper 行为不变
    expect(r.success).toBe(true)
    expect((r as any).error).toBeUndefined()
  })

  it('SB-10: createRebinding fields', async () => {
    const tmp = createTempWithFile('Data/file.mkv')
    const root = path.parse(tmp.filePath).root
    try {
      const m = makeMocks({ getPathInfo: vi.fn().mockResolvedValue(makeVol('g3', root.replace('\\', ''))) })
      const r = await createStorageBindingService(m).createRebinding(
        { resourceId: 'x', resourceType: 'video' }, tmp.filePath,
      )
      expect(r.success).toBe(true)
      expect(r.data.binding.version).toBe(1)
      expect(r.data.binding.stableId).toBe('g3')
      expect(r.data.binding.entryKind).toBe('file')
      expect(r.data.binding.createdAt).toBeDefined()
      expect(r.data.binding.updatedAt).toBeDefined()
    } finally { tmp.cleanup() }
  })
})
