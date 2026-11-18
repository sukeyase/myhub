import { afterEach, describe, expect, it, vi } from 'vitest'
import coverManager from '../utils/CoverManager'
import { ResourceField } from '../configs/resources/base/ResourceField'

vi.mock('../utils/SaveManager.ts', () => ({
  default: { dataDirectory: 'D:\\Portable profile\\SaveData' },
}))

const profile = 'D:\\Portable profile\\SaveData'

function installBridge() {
  const api = {
    saveCoverToFolder: vi.fn(async () => ({ success: true, coverPath: 'games/covers/attached.png' })),
    saveCoverFromDataUrl: vi.fn(async () => ({ success: true, coverPath: 'games/covers/embedded.png' })),
    getCoverFullPath: vi.fn(async () => ({ success: true, fullPath: profile + '\\games\\covers\\封面 #10%.png' })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

afterEach(() => vi.unstubAllGlobals())

describe('resource cover processing', () => {
  it.each(['C:\\covers\\QA cover.png', '\\\\nas\\share\\cover.png', '/qa/cover.png'])(
    'copies the local file %s and returns only a detached field patch',
    async source => {
      const api = installBridge()
      const coverPath = new ResourceField({ saveable: true, defaultValue: './previous.png' })
      coverPath.value = source
      const resource = { coverPath, name: 'unchanged' }
      const patch = await coverManager.processCoverForResource(resource, 'Game', 'owned')

      expect(api.saveCoverToFolder).toHaveBeenCalledExactlyOnceWith(source, profile, 'games', 'owned')
      expect(api.saveCoverFromDataUrl).not.toHaveBeenCalled()
      expect(resource.coverPath.value).toBe(source)
      expect(Object.keys(patch ?? {})).toEqual(['coverPath'])
      expect(patch?.coverPath).toBeInstanceOf(ResourceField)
      expect(patch?.coverPath).not.toBe(coverPath)
      Object.assign(resource, patch)
      expect(resource.coverPath.value).toBe('games/covers/attached.png')
      expect(resource.coverPath.defaultValue).toBe('./previous.png')
      expect(resource.coverPath.saveable).toBe(true)
      expect(coverPath.value).toBe(source)
    },
  )

  it('writes embedded images through their native path and keeps plain cover fields plain', async () => {
    const api = installBridge()
    const thumbnail = 'data:image/png;base64,cWEtZml4dHVyZQ=='
    await expect(coverManager.processCoverForResource({ thumbnail }, 'Game', 'owned'))
      .resolves.toEqual({ thumbnail: 'games/covers/embedded.png' })
    expect(api.saveCoverFromDataUrl).toHaveBeenCalledExactlyOnceWith(thumbnail, profile, 'games', 'owned')
    expect(api.saveCoverToFolder).not.toHaveBeenCalled()
  })

  it.each([
    'games/covers/owned.png',
    'https://qa.invalid/folder/cover.png?keep=1#fragment',
    'archive:///C:/stuff.cbz#cover.png',
    'file:///C:/covers/QA%20cover.png',
  ])('keeps %s as its existing source without a native copy', async coverPath => {
    const api = installBridge()
    await expect(coverManager.processCoverForResource({ coverPath }, 'Game', 'owned')).resolves.toBeNull()
    expect(api.saveCoverToFolder).not.toHaveBeenCalled()
    expect(api.saveCoverFromDataUrl).not.toHaveBeenCalled()
  })

  it('resolves a portable cover within the selected profile and formats only the browser source', async () => {
    const api = installBridge()
    const relative = 'games/covers/封面 #10%.png'
    await expect(coverManager.resolveCoverPath(relative)).resolves.toBe(profile + '\\games\\covers\\封面 #10%.png')
    expect(api.getCoverFullPath).toHaveBeenCalledExactlyOnceWith(relative, profile)
    await expect(coverManager.getCoverUrl(relative)).resolves.toBe(
      'file:///D:/Portable%20profile/SaveData/games/covers/%E5%B0%81%E9%9D%A2%20%2310%25.png',
    )
    await expect(coverManager.getCoverUrl('https://qa.invalid/x?view=1#section'))
      .resolves.toBe('https://qa.invalid/x?view=1#section')
  })

  it('returns no patch on native copy failure and preserves display fallbacks', async () => {
    const api = installBridge()
    api.saveCoverToFolder.mockRejectedValueOnce(new Error('synthetic cover-copy failure'))
    api.getCoverFullPath.mockRejectedValueOnce(new Error('synthetic cover-path failure'))
    const source = { coverPath: '/qa/cover.png' }

    await expect(coverManager.processCoverForResource(source, 'Game', 'owned')).resolves.toBeNull()
    expect(source.coverPath).toBe('/qa/cover.png')
    await expect(coverManager.getCoverUrl('games/covers/moved.png')).resolves.toBe('games/covers/moved.png')
    await expect(coverManager.getCoverUrl('javascript:alert(1)')).resolves.toBe('')
    await expect(coverManager.getCoverUrl(' \t ')).resolves.toBe('')
  })
})
