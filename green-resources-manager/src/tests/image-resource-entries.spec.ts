import { describe, expect, it, vi } from 'vitest'
import { chooseImageResourceCover, readImageResourceEntries, resolveImageResourceEntry } from '../utils/imageResourceEntries'

describe('resource image listing', () => {
  it('routes CBZ through the archive bridge and encodes only the chosen entry URL', async () => {
    const path = 'D:\\漫画\\Vol #1%.CBZ'
    const listImageFiles = vi.fn()
    const listImageFilesInArchive = vi.fn().mockResolvedValue({
      success: true,
      files: ['cover-preview/001.png', 'chapter/Front #1%.jpg', 'chapter/003.png'],
    })
    const listing = await readImageResourceEntries({ listImageFiles, listImageFilesInArchive }, path)

    expect(listImageFilesInArchive).toHaveBeenCalledExactlyOnceWith(path)
    expect(listImageFiles).not.toHaveBeenCalled()
    expect(listing).toEqual({
      archive: true,
      entries: ['cover-preview/001.png', 'chapter/Front #1%.jpg', 'chapter/003.png'],
    })
    expect(chooseImageResourceCover(path, listing!))
      .toBe('archive:///D:/%E6%BC%AB%E7%94%BB/Vol%20%231%25.CBZ#chapter%2FFront%20%231%25.jpg')
  })

  it('keeps directory paths literal and preserves the first entry as the fallback cover', async () => {
    const path = '/owned/images'
    const entries = ['/owned/images/01 #.png', '/owned/images/02.png']
    const listImageFiles = vi.fn().mockResolvedValue({ success: true, files: entries })
    const listing = await readImageResourceEntries({ listImageFiles }, path)

    expect(listImageFiles).toHaveBeenCalledExactlyOnceWith(path)
    expect(chooseImageResourceCover(path, listing!)).toBe(entries[0])
    expect(resolveImageResourceEntry(path, entries[0], false)).toBe(entries[0])
  })

  it('distinguishes an unavailable bridge from an empty or failed listing', async () => {
    expect(await readImageResourceEntries({}, '/owned/images')).toBeNull()
    const listImageFiles = vi.fn().mockResolvedValue({ success: false, files: ['ignored.jpg'] })
    expect(await readImageResourceEntries({ listImageFiles }, '/owned/images'))
      .toEqual({ archive: false, entries: [] })
  })
})
