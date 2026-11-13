import { localCoverUrl } from './localCoverUrl'

export function mediaFileUrl(path: string): string {
  return localCoverUrl(path)
}

async function mediaSource(path: string, kind: 'audio' | 'video'): Promise<string> {
  const fallback = mediaFileUrl(path)
  if (/^(?:https?:\/\/|data:|file:)/.test(path)) return fallback

  const api = window.electronAPI
  if (kind === 'audio' && window.location.protocol !== 'file:' && api?.readFileAsDataUrl) {
    try {
      const embedded = await api.readFileAsDataUrl(path)
      if (typeof embedded === 'string' && embedded.startsWith('data:')) return embedded
    } catch {
      // The same file can still be served by the normal path bridge.
    }
  }

  try {
    const result = await api?.getFileUrl?.(path)
    if (result?.success && result.url) return result.url
  } catch {
    // Desktop builds can read a correctly encoded local file URL directly.
  }

  return fallback
}

export function probeMediaDuration(path: string, kind: 'audio' | 'video', timeout: number): Promise<number> {
  if (!path) return Promise.resolve(0)

  return new Promise(resolve => {
    const media = document.createElement(kind)
    media.preload = 'metadata'
    media.muted = true
    media.hidden = true
    let finished = false

    function finish(value = 0) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      media.removeEventListener('loadedmetadata', onMetadata)
      media.removeEventListener('error', onError)
      media.removeAttribute('src')
      media.remove()
      media.load()
      resolve(value)
    }

    function onMetadata() {
      const duration = media.duration
      finish(Number.isFinite(duration) && duration > 0 ? duration : 0)
    }

    function onError() {
      finish()
    }

    const timer = window.setTimeout(finish, timeout)
    media.addEventListener('loadedmetadata', onMetadata)
    media.addEventListener('error', onError)

    void mediaSource(path, kind).then(url => {
      if (finished) return
      if (!url) {
        finish()
        return
      }
      document.body.appendChild(media)
      media.src = url
    }).catch(onError)
  })
}
