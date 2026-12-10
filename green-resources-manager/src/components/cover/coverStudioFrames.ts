export const COVER_FRAME_PERCENTAGES = [8, 20, 35, 50, 65, 80, 92] as const

function waitForVideo(video: HTMLVideoElement, event: string, signal: AbortSignal, action: () => void) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = window.setTimeout(failed, 8000)
    function clean() {
      window.clearTimeout(timer)
      video.removeEventListener(event, ready)
      video.removeEventListener('error', failed)
      signal.removeEventListener('abort', aborted)
    }
    function ready() { clean(); resolve() }
    function failed() { clean(); reject(new Error('无法读取视频画面')) }
    function aborted() { clean(); reject(signal.reason) }
    video.addEventListener(event, ready)
    video.addEventListener('error', failed)
    signal.addEventListener('abort', aborted, { once: true })
    try { action() } catch { failed() }
  })
}

export async function loadCoverVideo(video: HTMLVideoElement, src: string, signal: AbortSignal) {
  await waitForVideo(video, 'loadeddata', signal, () => { video.src = src; video.load() })
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('无法读取视频时长')
}

export async function captureCoverFrame(video: HTMLVideoElement, seconds: number, signal: AbortSignal) {
  const time = Math.max(0, Math.min(video.duration - 0.001, seconds))
  if (video.currentTime !== time) {
    await waitForVideo(video, 'seeked', signal, () => { video.currentTime = time })
  }
  signal.throwIfAborted()
  const ratio = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(video.videoWidth * ratio))
  canvas.height = Math.max(1, Math.round(video.videoHeight * ratio))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法截取视频画面')
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(data => data ? resolve(data) : reject(new Error('无法导出视频画面')), 'image/jpeg', 0.9)
  })
  signal.throwIfAborted()
  return blob
}
