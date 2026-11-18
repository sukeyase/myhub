import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAudioDuration } from '../composables/audio/useAudioDuration'
import { useVideoDuration } from '../composables/video/useVideoDuration'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function getProbe(kind: 'audio' | 'video') {
  for (let i = 0; i < 12; i += 1) {
    const probe = document.querySelector<HTMLMediaElement>(`${kind}[hidden]`)
    if (probe) return probe
    await Promise.resolve()
  }
  throw new Error('Media probe was not mounted')
}

describe('resource duration measurement', () => {
  it('uses the file bridge for video and converts seconds to fractional minutes', async () => {
    const getFileUrl = vi.fn().mockResolvedValue({ success: true, url: 'file:///C:/sample%20%23.mp4' })
    vi.stubGlobal('electronAPI', { getFileUrl })
    const result = useVideoDuration().getVideoDuration('C:\\sample #.mp4')
    const video = await getProbe('video')
    expect(getFileUrl).toHaveBeenCalledWith('C:\\sample #.mp4')
    expect(video.getAttribute('src')).toBe('file:///C:/sample%20%23.mp4')
    Object.defineProperty(video, 'duration', { value: 93.25 })
    video.dispatchEvent(new Event('loadedmetadata'))
    expect(await result).toBeCloseTo(93.25 / 60)
    expect(video.isConnected).toBe(false)
    expect(video.hasAttribute('src')).toBe(false)
  })

  it('keeps seconds for audio and settles loading errors', async () => {
    const result = useAudioDuration().getAudioDuration('data:audio/wav;base64,AAA=')
    const audio = await getProbe('audio')
    Object.defineProperty(audio, 'duration', { value: 12.5 })
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(await result).toBe(12.5)

    const broken = useAudioDuration().getAudioDuration('file:///C:/missing.wav')
    const next = await getProbe('audio')
    next.dispatchEvent(new Event('error'))
    expect(await broken).toBe(0)
    expect(next.isConnected).toBe(false)
  })

  it('times out a stalled path bridge without mounting a late element', async () => {
    vi.useFakeTimers()
    let respond!: (value: { success: boolean; url: string }) => void
    vi.stubGlobal('electronAPI', { getFileUrl: () => new Promise(resolve => { respond = resolve }) })
    const result = useVideoDuration({ timeout: 30 }).getVideoDuration('C:\\slow.mp4')
    await vi.advanceTimersByTimeAsync(30)
    expect(await result).toBe(0)
    respond({ success: true, url: 'file:///C:/slow.mp4' })
    await Promise.resolve()
    await Promise.resolve()
    expect(document.querySelector('video[hidden]')).toBeNull()
  })
})
