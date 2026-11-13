import type { VideoThumbnailOptions } from './useVideoThumbnail'
import { mediaFileUrl, probeMediaDuration } from '../../utils/probeMediaDuration'

export interface VideoDurationOptions extends Partial<VideoThumbnailOptions> {
  timeout?: number
}

export function useVideoDuration({ timeout = 5_000 }: VideoDurationOptions = {}) {
  return {
    async getVideoDuration(path: string) {
      const seconds = await probeMediaDuration(path, 'video', timeout)
      return seconds / 60
    },
    buildFileUrl: mediaFileUrl,
  }
}
