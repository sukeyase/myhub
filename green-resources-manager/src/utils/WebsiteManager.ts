type FaviconLoadOutcome =
  | { ok: true; url: string }
  | { ok: false; reason: 'invalid-url' | 'aborted' | 'timeout' | 'unavailable' }

type FaviconLoadOptions = {
  refreshGeneration?: string | number
  signal?: AbortSignal
}

const FAVICON_PATHS = [
  '/favicon.ico',
  '/favicon-32x32.png',
  '/favicon-16x16.png',
  '/apple-touch-icon.png',
] as const
const FAVICON_TOTAL_DEADLINE_MS = 8_000

function isHttpUrl(input: string): URL | null {
  try {
    const url = new URL(input)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

function loadImageAndDecode(url: string, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject('aborted')
      return
    }
    if (typeof Image === 'undefined') {
      reject('unavailable')
      return
    }

    const image = new Image()
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let onAbort = () => {}
    const cleanup = () => {
      if (timer !== null) clearTimeout(timer)
      image.onload = null
      image.onerror = null
      signal?.removeEventListener('abort', onAbort)
    }
    const finish = (reason?: string) => {
      if (settled) return
      settled = true
      cleanup()
      if (reason) reject(reason)
      else resolve()
    }
    onAbort = () => {
      image.src = ''
      finish('aborted')
    }
    timer = setTimeout(() => {
      image.src = ''
      finish('timeout')
    }, timeoutMs)

    image.referrerPolicy = 'no-referrer'
    image.onload = () => {
      void Promise.resolve().then(async () => {
        if (signal?.aborted) throw 'aborted'
        if (typeof image.decode !== 'function') throw 'unavailable'
        await image.decode()
        if (!(image.naturalWidth > 0 && image.naturalHeight > 0)) throw 'unavailable'
      }).then(() => finish(), error => finish(typeof error === 'string' ? error : 'unavailable'))
    }
    image.onerror = () => finish('unavailable')
    signal?.addEventListener('abort', onAbort, { once: true })
    image.src = url
  })
}

export class WebsiteManager {
  getFaviconUrl(url, refreshGeneration?: string | number) {
    try {
      const urlObj = isHttpUrl(url)
      if (!urlObj) return []
      const generation = refreshGeneration === undefined ? '' : String(refreshGeneration).slice(0, 24)
      return FAVICON_PATHS.map(path => {
        const candidate = new URL(path, urlObj.origin)
        if (generation) candidate.searchParams.set('__grm_favicon_refresh', generation)
        return candidate.toString()
      })
    } catch {
      return []
    }
  }

  async loadBestFaviconUrl(url: string, options: FaviconLoadOptions = {}): Promise<FaviconLoadOutcome> {
    if (!isHttpUrl(url)) return { ok: false, reason: 'invalid-url' }
    const faviconUrls = this.getFaviconUrl(url, options.refreshGeneration)
    if (faviconUrls.length === 0) return { ok: false, reason: 'invalid-url' }

    const deadline = Date.now() + FAVICON_TOTAL_DEADLINE_MS
    for (const candidate of faviconUrls) {
      if (options.signal?.aborted) return { ok: false, reason: 'aborted' }
      const remaining = deadline - Date.now()
      if (remaining <= 0) return { ok: false, reason: 'timeout' }
      try {
        await loadImageAndDecode(candidate, remaining, options.signal)
        if (options.signal?.aborted) return { ok: false, reason: 'aborted' }
        if (Date.now() >= deadline) return { ok: false, reason: 'timeout' }
        return { ok: true, url: candidate }
      } catch (error) {
        if (error === 'aborted' || options.signal?.aborted) return { ok: false, reason: 'aborted' }
        if (error === 'timeout' || Date.now() >= deadline) return { ok: false, reason: 'timeout' }
      }
    }
    return { ok: false, reason: Date.now() >= deadline ? 'timeout' : 'unavailable' }
  }
}

export default new WebsiteManager()
