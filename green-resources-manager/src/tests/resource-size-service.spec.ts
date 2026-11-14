import { afterEach, describe, expect, it, vi } from 'vitest'
import { calculateAndUpdateResourceSize, calculateResourceSize } from '../utils/ResourceSizeService'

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
})
