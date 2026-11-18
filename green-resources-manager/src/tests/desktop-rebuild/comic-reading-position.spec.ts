/** Synthetic model and viewer-session coverage; directory/archive APIs are typed mocks. */
import { describe, expect, it, vi } from 'vitest'
import { Manga } from '../../configs/resources/manga'
import { useComicViewerSession } from '../../composables/useComicViewerSession'

function makeManga(currentPage: number, resourcePath = 'C:\\owned-fixtures\\comic'): Manga {
  return Manga.fromJSON({
    id: 'manga-position-1',
    resourceType: 'manga',
    name: 'Position fixture',
    resourcePath,
    currentPage,
  })
}

function makeSession(album: unknown, files: string[]) {
  const session = useComicViewerSession({
    electronApi: {
      listImageFiles: vi.fn(async () => ({ success: true, files })),
      listImageFilesInArchive: vi.fn(async () => ({ success: true, files })),
    },
    isElectronEnvironment: () => true,
    isDetailOpen: () => false,
  })
  session.setCurrentAlbum(album)
  return session
}

describe('comic reading position', () => {
  it('round-trips Manga.currentPage as a saved field with zero meaning unread', () => {
    const fresh = Manga.fromJSON({
      id: 'manga-position-1',
      resourceType: 'manga',
      resourcePath: 'C:\\owned-fixtures\\comic',
    })
    expect(fresh.currentPage.value).toBe(0)

    fresh.currentPage.value = 2
    const saved = fresh.getSaveData()
    expect(saved.currentPage).toBe(2)

    const reopened = Manga.fromJSON(saved)
    expect(reopened.currentPage.value).toBe(2)
    expect(reopened.getSaveData().currentPage).toBe(2)
  })

  it.each([
    { stored: 0, pages: ['001.jpg', '002.jpg'], expectedIndex: 0 },
    { stored: -4, pages: ['001.jpg', '002.jpg'], expectedIndex: 0 },
    { stored: 2, pages: ['001.jpg', '002.jpg'], expectedIndex: 1 },
    { stored: 99, pages: ['001.jpg', '002.jpg'], expectedIndex: 1 },
    { stored: 2, pages: ['001.jpg'], expectedIndex: 0 },
  ])('restores stored Manga page $stored with a legal clamp', async ({ stored, pages, expectedIndex }) => {
    const session = makeSession(makeManga(stored), pages)
    const result = await session.loadAlbumPages()

    expect(result.ok).toBe(true)
    expect(session.currentPageIndex.value).toBe(expectedIndex)
  })

  it('restores a saved CBZ page after the archive page list succeeds', async () => {
    const session = makeSession(makeManga(2, 'C:\\owned-fixtures\\comic.cbz'), ['001.png', '002.png', '003.png'])
    const result = await session.loadAlbumPages()

    expect(result.ok).toBe(true)
    expect(session.currentPageIndex.value).toBe(1)
    expect(session.pages.value).toHaveLength(3)
  })

  it('leaves single-image positioning at the first and only page', async () => {
    const album = {
      id: 'image-position-1',
      resourceType: 'image',
      resourcePath: 'C:\\owned-fixtures\\single.jpg',
      currentPage: 7,
    }
    const session = makeSession(album, [])
    const result = await session.loadAlbumPages()

    expect(result.ok).toBe(true)
    expect(session.pages.value).toHaveLength(1)
    expect(session.currentPageIndex.value).toBe(0)
  })

  it('keeps an explicit detail-preview page ahead of the stored bookmark', () => {
    const album = makeManga(1)
    const session = makeSession(album, [])

    session.openFromPreview({
      album,
      pages: ['001.jpg', '002.jpg', '003.jpg'],
      initialPageIndex: 2,
    })

    expect(session.isOpen.value).toBe(true)
    expect(session.currentPageIndex.value).toBe(2)
  })
})
