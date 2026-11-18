import { afterEach, expect, it, vi } from 'vitest'
import VideoManager from '../utils/VideoManager'

afterEach(() => vi.unstubAllGlobals())

it('loads collection candidates from the current SQLite video library', async () => {
  const sqliteGetPageData = vi.fn().mockResolvedValue({
    ok: true,
    data: [
      { id: 'video-1', name: 'Fixture', resourcePath: 'C:\\Own\\movie.mp4', thumbnail: 'cover.png' },
      { id: '', resourcePath: 'C:\\Own\\invalid.mp4' },
    ],
  })
  vi.stubGlobal('electronAPI', { sqliteGetPageData })
  const videos = new VideoManager()

  await videos.loadVideos()

  expect(sqliteGetPageData).toHaveBeenCalledExactlyOnceWith('videos')
  expect(videos.getVideos()).toEqual([{
    id: 'video-1',
    name: 'Fixture',
    resourcePath: 'C:\\Own\\movie.mp4',
    filePath: 'C:\\Own\\movie.mp4',
    thumbnail: 'cover.png',
  }])
})
