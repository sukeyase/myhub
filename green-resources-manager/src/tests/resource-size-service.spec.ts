import { afterEach, describe, expect, it, vi } from 'vitest'
import { calculateAndUpdateResourceSize, calculateResourceSize, calculateResourceSizesBatch } from '../utils/ResourceSizeService'

afterEach(() => vi.unstubAllGlobals())

describe('resource size probe', () => {
  it('records an empty archive by file size even when the parent size is requested', async () => {
    const getFileStats = vi.fn().mockResolvedValue({ success: true, size: 0 })
    const getFolderSize = vi.fn()
    vi.stubGlobal('electronAPI', { getFileStats, getFolderSize })
    const resource = { resourcePath: { value: 'C:\\media\\empty.ZIP' }, folderSize: { value: 12 } }

    expect(await calculateAndUpdateResourceSize(resource, true, true)).toBe(true)
    expect(resource.folderSize.value).toBe(0)
    expect(getFileStats).toHaveBeenCalledExactlyOnceWith('C:\\media\\empty.ZIP')
    expect(getFolderSize).not.toHaveBeenCalled()
  })

  it('probes the drive root from the executable path and falls back to file size', async () => {
    const getFileStats = vi.fn().mockResolvedValue({ success: true, size: 21 })
    const getFolderSize = vi.fn().mockResolvedValue({ success: false })
    vi.stubGlobal('electronAPI', { getFileStats, getFolderSize })
    const resource = { resourcePath: { value: '' }, executablePath: 'C:\\game.exe' }

    expect(await calculateResourceSize(resource, true, true)).toBe(21)
    expect(getFileStats).toHaveBeenCalledExactlyOnceWith('C:\\game.exe')
    expect(getFolderSize).toHaveBeenCalledExactlyOnceWith('C:\\')
  })

  it('uses the exact directory path for the folder size instead of its stat byte count', async () => {
    const getFileStats = vi.fn().mockResolvedValue({ success: true, isDirectory: true, size: 4096 })
    const getFolderSize = vi.fn().mockResolvedValue({ success: true, size: 0 })
    vi.stubGlobal('electronAPI', { getFileStats, getFolderSize })

    expect(await calculateResourceSize({ resourcePath: 'C:/media' }, true)).toBe(0)
    expect(getFolderSize).toHaveBeenCalledExactlyOnceWith('C:/media')
  })

  it('scans each executable and its containing folder only once per batch', async () => {
    const getFileStats = vi.fn(async () => ({ success: true, isFile: true, size: 2 }))
    const getFolderSize = vi.fn(async () => ({ success: true, size: 30 }))
    vi.stubGlobal('electronAPI', { getFileStats, getFolderSize })
    const resources = Array.from({ length: 30 }, (_, index) => ({
      resourcePath: 'C:\\Games\\shared\\game-' + index % 3 + '.exe',
    }))
    const onProgress = vi.fn()
    const commit = vi.fn(() => true)

    expect(await calculateResourceSizesBatch(resources, true, true, onProgress, { isAlive: () => true, commit })).toBe(30)
    expect(getFileStats).toHaveBeenCalledTimes(3)
    expect(getFolderSize).toHaveBeenCalledExactlyOnceWith('C:\\Games\\shared')
    expect(commit.mock.calls).toHaveLength(30)
    expect(onProgress).toHaveBeenLastCalledWith(30, 30)
  })
})
