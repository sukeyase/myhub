import { mediaFileUrl, probeMediaDuration } from '../../utils/probeMediaDuration'

export interface AudioDurationOptions {
  timeout?: number
}

export function useAudioDuration({ timeout = 10_000 }: AudioDurationOptions = {}) {
  return {
    getAudioDuration: (path: string) => probeMediaDuration(path, 'audio', timeout),
    buildFileUrl: mediaFileUrl,
  }
}
