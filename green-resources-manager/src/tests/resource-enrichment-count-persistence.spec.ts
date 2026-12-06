import { describe, expect, it } from 'vitest'
import { Manga } from '../configs/resources/manga'
import { VideoFolder } from '../configs/resources/videoFolder'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'

describe('persisted enrichment counts', () => {
  it('saves and hydrates Manga pagesCount when it is the only updated field', () => {
    const manga = new Manga()
    manga.id.value = 'manga-count-only'
    manga.pagesCount.value = 23

    const saveData = manga.getSaveData()
    expect(saveData.pagesCount).toBe(23)
    expect(BaseResources.getSaveableData(manga).pagesCount).toBe(23)
    expect(Manga.fromJSON(saveData).pagesCount.value).toBe(23)
  })

  it('defaults missing or invalid Manga page counts to zero for legacy rows', () => {
    expect(Manga.fromJSON({ id: 'legacy-manga' }).pagesCount.value).toBe(0)
    expect(Manga.fromJSON({ id: 'invalid-manga', pagesCount: -2 }).pagesCount.value).toBe(0)
    expect(Manga.fromJSON({ id: 'fractional-manga', pagesCount: 2.5 }).pagesCount.value).toBe(0)
  })

  it('saves and hydrates VideoFolder videoCount without folderVideos', () => {
    const folder = new VideoFolder()
    folder.id.value = 'video-count-only'
    folder.videoCount = 19

    const saveData = folder.getSaveData()
    expect(saveData.videoCount).toBe(19)
    expect(saveData.folderVideos).toBeUndefined()
    expect(VideoFolder.fromJSON(saveData).videoCount).toBe(19)
  })

  it('uses an explicit VideoFolder count before folderVideos and retains the legacy fallback', () => {
    const folderVideos = [
      { name: 'episode-1', path: 'fixture://episode-1.mp4', size: 10, thumbnail: null },
      { name: 'episode-2', path: 'fixture://episode-2.mp4', size: 20, thumbnail: null },
    ]
    const explicit = VideoFolder.fromJSON({ id: 'explicit-count', videoCount: 7, folderVideos })
    expect(explicit.videoCount).toBe(7)
    expect(VideoFolder.fromJSON(explicit.getSaveData()).videoCount).toBe(7)

    const legacy = VideoFolder.fromJSON({ id: 'legacy-folder', folderVideos })
    expect(legacy.videoCount).toBe(2)
    expect(VideoFolder.fromJSON(legacy.getSaveData()).videoCount).toBe(2)
    const emptyLegacy = VideoFolder.fromJSON({ id: 'empty-legacy-folder' })
    expect(emptyLegacy.videoCount).toBeUndefined()
    expect(emptyLegacy.getSaveData()).not.toHaveProperty('videoCount')
    const explicitZero = VideoFolder.fromJSON({ id: 'explicit-zero', videoCount: 0 })
    expect(explicitZero.videoCount).toBe(0)
    expect(explicitZero.getSaveData().videoCount).toBe(0)
  })
})
