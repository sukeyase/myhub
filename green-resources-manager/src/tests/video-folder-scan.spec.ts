import { VideoFolder as VideoFolderResource } from '../configs/resources/videoFolder'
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

  it('re-scans the folder while retaining stored artwork for the same Windows episode path', async () => {
    const listFiles = vi.fn().mockResolvedValueOnce({ success: true, files: ['第一集.mp4', '新一集.mp4'] })
      .mockResolvedValueOnce({ success: false })
    vi.stubGlobal('electronAPI', { listFiles })
    const data: VideoFolder = {
      ...folder('C:\\影视'),
      folderVideos: [{ name: '第一集', path: 'c:\\影视\\第一集.mp4', size: 3, thumbnail: 'preserved.jpg', isGeneratingThumbnail: true }],
    }

    const getVideos = useVideoFolder().getFolderVideos
    expect((await getVideos(data, true)).map(episode => episode.thumbnail)).toEqual(['preserved.jpg', null])
    expect((await getVideos(data, true)).map(episode => episode.thumbnail)).toEqual(['preserved.jpg'])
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

it('round-trips generated episode artwork through the saved resource without transient flags', () => {
  const episode = { name: '第 1 集', path: 'D:/合成/# %.mp4', thumbnail: 'D:/covers/generated-video/fixture.jpg', size: 100 }
  const series = VideoFolderResource.fromJSON({ id: 'qa-series', folderVideos: [{ ...episode, isGeneratingThumbnail: true }] })

  expect(series.folderVideos).toEqual([{ ...episode, isGeneratingThumbnail: false }])
  expect(series.getSaveData().folderVideos).toEqual([episode])
  expect(VideoFolderResource.fromJSON(series.getSaveData()).folderVideos).toEqual(series.folderVideos)
  expect(VideoFolderResource.fromJSON({ id: 'old-series' }).folderVideos).toBeUndefined()
})
