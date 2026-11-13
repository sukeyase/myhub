import { afterEach, describe, expect, it, vi } from 'vitest'
import { useVideoFolder } from '../composables/video/useVideoFolder'
import type { VideoFolder } from '../types/video'

function folder(folderPath: string): VideoFolder {
  return { id: 'series', name: '示例番剧', folderPath }
}

afterEach(() => vi.unstubAllGlobals())

describe('video folder scan', () => {
  it('reads the chosen folder and preserves absolute paths and supported video extensions', async () => {
    const listFiles = vi.fn(async () => ({
      success: true,
      files: ['第一集.MP4', 'part\\02.mkv', { path: 'D:\\另一个目录\\third.webm' }, 'cover.png'],
    }))
    vi.stubGlobal('electronAPI', { listFiles })
    const getFolderVideos = useVideoFolder('anime-series').getFolderVideos

    expect(await getFolderVideos(folder('C:\\影视 #收藏\\'))).toEqual([
      { name: '第一集', path: 'C:/影视 #收藏/第一集.MP4', size: 0, thumbnail: null, isGeneratingThumbnail: false },
      { name: '02', path: 'C:/影视 #收藏/part/02.mkv', size: 0, thumbnail: null, isGeneratingThumbnail: false },
      { name: 'third', path: 'D:/另一个目录/third.webm', size: 0, thumbnail: null, isGeneratingThumbnail: false },
    ])
    expect(listFiles).toHaveBeenCalledExactlyOnceWith('C:\\影视 #收藏\\')
  })

  it('keeps POSIX filename characters and handles failed directory reads', async () => {
    const listFiles = vi.fn()
      .mockResolvedValueOnce({ success: true, files: ['part\\one.ogv', '/elsewhere/episode.avi'] })
      .mockRejectedValueOnce(new Error('directory unavailable'))
    vi.stubGlobal('electronAPI', { listFiles })
    const getFolderVideos = useVideoFolder().getFolderVideos

    const videos = await getFolderVideos(folder('/films'))
    expect(videos.map(video => [video.name, video.path])).toEqual([
      ['part\\one', '/films/part\\one.ogv'],
      ['episode', '/elsewhere/episode.avi'],
    ])
    await expect(getFolderVideos(folder('/films'))).resolves.toEqual([])
  })

  it('returns saved thumbnails and clears transient work on the returned list only', async () => {
    const listFiles = vi.fn()
    vi.stubGlobal('electronAPI', { listFiles })
    const data: VideoFolder = {
      ...folder('C:\\影视'),
      folderVideos: [
        { name: '第一集', path: 'C:/影视/第一集.mp4', size: 300, thumbnail: 'saved.jpg', isGeneratingThumbnail: true },
      ],
    }

    expect(await useVideoFolder().getFolderVideos(data)).toEqual([
      { name: '第一集', path: 'C:/影视/第一集.mp4', size: 300, thumbnail: 'saved.jpg', isGeneratingThumbnail: false },
    ])
    expect(data.folderVideos?.[0].isGeneratingThumbnail).toBe(true)
    expect(listFiles).not.toHaveBeenCalled()
  })
})
