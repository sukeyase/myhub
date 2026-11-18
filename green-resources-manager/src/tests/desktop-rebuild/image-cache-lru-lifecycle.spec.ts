import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, watch, type EffectScope } from 'vue'
import { useImageCache, type ImageCacheOptions } from '../../composables/image/useImageCache'
import { __resetThemeAssetsForTest } from '../../composables/themeAssets/useThemeAssets'

const scopes: EffectScope[] = []
const images: ControlledImage[] = []

class ControlledImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 800
  naturalHeight = 400
  width = 800
  height = 400
  crossOrigin = ''
  src = ''
  constructor() { images.push(this) }
}

function cache(options: ImageCacheOptions = {}) {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useImageCache(options))!
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  images.length = 0
  vi.stubGlobal('Image', ControlledImage)
})

afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  __resetThemeAssetsForTest()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('image cache storage and pending lifecycle', () => {
  it('evicts a true least-recent hit even when timestamps tie and accounts for replacement bytes', () => {
    vi.spyOn(Date, 'now').mockReturnValue(100)
    const subject = cache({ maxCacheSize: 10 })
    subject.addToCache('a', 'first', 4)
    subject.addToCache('b', 'second', 4)
    const sourceChanged = vi.fn()
    const stopWatching = watch(() => subject.imageCache.value.get('a')?.url, sourceChanged, { flush: 'sync' })
    expect(subject.resolveImage('a')).toBe('first')
    expect(sourceChanged).not.toHaveBeenCalled()
    stopWatching()
    subject.addToCache('c', 'third', 4)
    expect([...subject.imageCache.value.keys()]).toEqual(['a', 'c'])
    expect(subject.imageCacheSize.value).toBe(8)

    subject.addToCache('a', 'replacement', 2)
    expect(subject.imageCacheSize.value).toBe(6)
    subject.addToCache('oversized', 'large', 20)
    expect([...subject.imageCache.value.keys()]).toEqual(['oversized'])
    expect(subject.imageCacheSize.value).toBe(20)
    subject.clearCache()
    expect(subject.imageCacheSize.value).toBe(0)
  })

  it('deduplicates file reads and prevents an old cleared completion from replacing or deleting a new read', async () => {
    const old = deferred<string>()
    const fresh = deferred<string>()
    const readFileAsDataUrl = vi.fn().mockReturnValueOnce(old.promise).mockReturnValue(fresh.promise)
    vi.stubGlobal('electronAPI', { readFileAsDataUrl })
    const subject = cache()
    const first = subject.resolveImageAsync('C:/owned/read.png')
    const duplicate = subject.resolveImageAsync('C:/owned/read.png')
    expect(readFileAsDataUrl).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    expect(readFileAsDataUrl).toHaveBeenCalledTimes(1)

    subject.clearCache()
    const current = subject.resolveImageAsync('C:/owned/read.png')
    await Promise.resolve()
    expect(readFileAsDataUrl).toHaveBeenCalledTimes(2)
    old.resolve('old-data')
    await expect(first).resolves.toBe('old-data')
    await expect(duplicate).resolves.toBe('old-data')
    expect(subject.imageCache.value.size).toBe(0)

    const currentDuplicate = subject.resolveImageAsync('C:/owned/read.png')
    await Promise.resolve()
    expect(readFileAsDataUrl).toHaveBeenCalledTimes(2)
    fresh.resolve('new-data')
    await expect(current).resolves.toBe('new-data')
    await expect(currentDuplicate).resolves.toBe('new-data')
    expect(subject.imageCache.value.get('C:/owned/read.png')?.url).toBe('new-data')
    expect(subject.imageCacheSize.value).toBe('new-data'.length * 2)
  })

  it('deduplicates native thumbnail work while returning the encoded original immediately', async () => {
    const pending = deferred<{ success: boolean; dataUrl: string }>()
    const generateThumbnail = vi.fn(() => pending.promise)
    const readFileAsDataUrl = vi.fn()
    vi.stubGlobal('electronAPI', { generateThumbnail, readFileAsDataUrl })
    const subject = cache({ thumbnailSize: 120 })
    const path = 'C:\\owned\\1 #50%.png'
    const original = 'file:///C:/owned/1%20%2350%25.png'
    expect(subject.resolveThumbnailImage(path)).toBe(original)
    expect(subject.resolveThumbnailImage(path)).toBe(original)
    await Promise.resolve()
    expect(generateThumbnail).toHaveBeenCalledExactlyOnceWith('C:/owned/1 #50%.png', 120, 120)
    await expect(subject.resolveImageAsync(path)).resolves.toBe(original)
    expect(readFileAsDataUrl).not.toHaveBeenCalled()
    pending.resolve({ success: true, dataUrl: 'thumbnail-data' })
    await subject.generateThumbnail(path, 'C:/owned/1 #50%.png')
    expect(subject.resolveImage(path)).toBe('thumbnail-data')
    expect(subject.imageCacheSize.value).toBe('thumbnail-data'.length * 2)
  })

  it('keeps concurrent preloading guarded until every image settles, including a failure', async () => {
    const subject = cache({ pages: ref(['a', 'b', 'c', 'd', 'e']) })
    const first = subject.preloadImages(2, 2)
    expect(images.map(image => image.src)).toEqual(['file://b', 'file://d', 'file://e'])
    await subject.preloadImages(0, 4)
    expect(images).toHaveLength(3)
    images[0]!.onerror!()
    await Promise.resolve()
    expect(subject.isPreloading.value).toBe(true)
    images[1]!.onload!()
    images[2]!.onload!()
    await expect(first).resolves.toBeUndefined()
    expect(subject.isPreloading.value).toBe(false)
    expect([...subject.imageCache.value.keys()]).toEqual(['d', 'e'])
    expect(subject.imageCacheSize.value).toBe(0)
  })

  it('invalidates unfinished preloads on clear and resolves failed direct preloads to null', async () => {
    const subject = cache()
    const old = subject.preloadImage('C:/owned/one.png')
    const oldImage = images[0]!
    subject.clearCache()
    const fresh = subject.preloadImage('C:/owned/one.png')
    const freshImage = images[1]!
    expect(subject.preloadImage('C:/owned/one.png')).toBe(fresh)
    oldImage.onload!()
    await old
    expect(subject.imageCache.value.size).toBe(0)
    freshImage.onload!()
    await fresh
    expect(subject.imageCache.value.get('C:/owned/one.png')?.url).toBe('file:///C:/owned/one.png')

    const failure = subject.preloadImage('C:/owned/missing.png')
    images[2]!.onerror!()
    await expect(failure).resolves.toBeNull()
    expect(subject.imageCache.value.has('C:/owned/missing.png')).toBe(false)
  })

  it('preserves URL sources and archive filenames without using the thumbnail path', async () => {
    const subject = cache({ enableThumbnails: false })
    for (const source of ['https://example.invalid/a.png', 'data:image/png;base64,AA==', 'file:///one.png', 'archive://x#dir%2Fpage.png']) {
      expect(subject.resolveImage(source)).toBe(source)
      expect(subject.resolveCoverImage(source)).toBe(source)
      await expect(subject.resolveImageAsync(source)).resolves.toBe(source)
    }
    expect(subject.resolveImage('  ')).toBe(subject.resolveCoverImage(''))
    expect(subject.getImageFileName('archive://x#dir%2Fpage%20one.png')).toBe('page one.png')
    expect(subject.getImageFileName('archive://x#dir%ZZbad.png')).toBe('dir%ZZbad.png')
    expect(images).toHaveLength(0)
  })

  it('bounds canvas thumbnails to both dimensions without upscaling and retains JPEG quality', async () => {
    const drawImage = vi.fn()
    const toDataURL = vi.fn(() => 'jpeg-data')
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL }
    vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLCanvasElement)
    const subject = cache({ jpegQuality: 70 })
    const large = subject.createCanvasThumbnail('C:/owned/large.png', 120, 50)
    images[0]!.onload!()
    await expect(large).resolves.toBe('jpeg-data')
    expect([canvas.width, canvas.height]).toEqual([100, 50])
    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.7)

    const small = subject.createCanvasThumbnail('C:/owned/small.png', 200, 200)
    images[1]!.naturalWidth = 40
    images[1]!.naturalHeight = 20
    images[1]!.onload!()
    await small
    expect([canvas.width, canvas.height]).toEqual([40, 20])
  })

  it('uses native thumbnail generation for direct public calls with the requested dimensions', async () => {
    const generateThumbnail = vi.fn().mockResolvedValue({ success: true, dataUrl: 'direct-native-data' })
    vi.stubGlobal('electronAPI', { generateThumbnail })
    const subject = cache()
    await expect(subject.createCanvasThumbnail('C:/owned/direct.png', 120, 50)).resolves.toBe('direct-native-data')
    expect(generateThumbnail).toHaveBeenCalledExactlyOnceWith('C:/owned/direct.png', 120, 50)
    expect(images).toHaveLength(0)
  })

  it.each(['unsuccessful', 'rejected'] as const)('falls back to an anonymous canvas image after a %s direct native call', async failure => {
    const generateThumbnail = failure === 'rejected'
      ? vi.fn().mockRejectedValue(new Error('Native helper failed'))
      : vi.fn().mockResolvedValue({ success: false })
    vi.stubGlobal('electronAPI', { generateThumbnail })
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toDataURL: () => 'browser-data' }
    vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLCanvasElement)
    const subject = cache()
    const pending = subject.createCanvasThumbnail('C:/owned/direct.png', 120, 50)
    await Promise.resolve()
    expect(generateThumbnail).toHaveBeenCalledExactlyOnceWith('C:/owned/direct.png', 120, 50)
    expect(images[0]?.crossOrigin).toBe('anonymous')
    expect(images[0]?.src).toBe('file:///C:/owned/direct.png')
    images[0]!.onload!()
    await expect(pending).resolves.toBe('browser-data')
    expect([canvas.width, canvas.height]).toEqual([100, 50])
  })

  it('attempts native generation only once for deduplicated requests that use canvas fallback', async () => {
    const generateThumbnail = vi.fn().mockResolvedValue({ success: false })
    vi.stubGlobal('electronAPI', { generateThumbnail })
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toDataURL: () => 'browser-data' }
    vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLCanvasElement)
    const subject = cache()
    subject.resolveThumbnailImage('C:/owned/cached.png')
    subject.resolveThumbnailImage('C:/owned/cached.png')
    const pending = subject.generateThumbnail('C:/owned/cached.png')
    await Promise.resolve()
    expect(generateThumbnail).toHaveBeenCalledExactlyOnceWith('C:/owned/cached.png', 200, 200)
    expect(images).toHaveLength(1)
    images[0]!.onload!()
    await expect(pending).resolves.toBe('browser-data')
    expect(subject.imageCacheSize.value).toBe('browser-data'.length * 2)
  })
})
