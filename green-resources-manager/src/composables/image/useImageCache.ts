/**
 * 图片缓存管理 Composable
 * 处理图片解析、缩略图生成、缓存管理等
 *
 * Round 5A · B5：图片为空 / 加载失败的降级统一走主题封面解析与有限回退状态机：
 *   用户封面失败 → 当前 A/B/D 主题封面 → 中性占位图（./cover-placeholder.svg）→ 停止/隐藏。
 * 主题来源：composable 初始化时执行一次——有效 Vue scope 内 useThemePack()
 * （自动 lease/release）；scope 外只做一次性权威读取 themePackForAppearance(...)，
 * 不注册 listener、不 acquire、不持有永久主题租约。
 */
import { getCurrentScope, ref, type Ref } from 'vue'
import appearanceManager from '../useAppearance'
import { resolveCover, themePackForAppearance } from '../../utils/themeRuntime'
import { applyCoverFallback, COVER_FALLBACK_STEP_ATTR } from '../../utils/coverFallback'
import { useThemePack } from '../themeAssets/useThemeAssets'
import type { BuiltinThemePack } from '../../utils/themeAssetIndex'

export interface ImageCacheOptions {
  /**
   * 是否启用缩略图
   */
  enableThumbnails?: boolean
  
  /**
   * JPEG 压缩质量 (0-100)
   */
  jpegQuality?: number
  
  /**
   * 缩略图尺寸
   */
  thumbnailSize?: number
  
  /**
   * 最大缓存大小（字节）
   */
  maxCacheSize?: number
  
  /**
   * 预加载数量
   */
  preloadCount?: number
  
  /**
   * 是否在阅读器模式（强制使用原图）
   */
  isComicViewer?: Ref<boolean>
  
  /**
   * 是否在详情页模式
   */
  isDetailModal?: Ref<boolean>
  
  /**
   * 图片页面列表（用于预加载）
   */
  pages?: Ref<string[]>

  /**
   * 图片为空或加载失败时的封面回退键（缺省 manga）。
   * 经当前主题包 resolveCover 解析为受信主题封面路径。
   */
  fallbackCoverKey?: string
}

interface CacheEntry {
  url: string
  size: number
  lastAccessed: number
}

/**
 * 图片缓存管理 composable
 */
export function useImageCache(options: ImageCacheOptions = {}) {
  const {
    enableThumbnails = true,
    jpegQuality = 80,
    thumbnailSize = 200,
    maxCacheSize = 50 * 1024 * 1024, // 50MB
    preloadCount = 3,
    isComicViewer = ref(false),
    pages = ref([]),
    fallbackCoverKey = 'manga'
  } = options

  // 缓存状态
  const imageCache = ref(new Map<string, CacheEntry>())
  const imageCacheSize = ref(0)
  const isPreloading = ref(false)
  const pendingImages = new Map<string, Promise<string>>()

  // ---------------------------------------------------------------------------
  // Round 5A · B5 — 主题来源与统一封面降级状态机（每 composable 实例独立）
  // ---------------------------------------------------------------------------

  // composable 初始化时执行一次：有效 Vue scope 内 useThemePack（自动 lease/release）；
  // scope 外（防御性）只做一次性权威读取 themePackForAppearance(...)，不注册、不 acquire、
  // 不持有永久主题租约。禁止在逐次 getter / 图片错误回调 / 循环中调用 useThemePack/acquire。
  const themePackRef = getCurrentScope() ? useThemePack() : null
  let staticThemeId: BuiltinThemePack | null = null
  if (!themePackRef) {
    staticThemeId = themePackForAppearance(appearanceManager.getAppearance()?.themeId)
  }

  function currentThemeId(): BuiltinThemePack {
    return themePackRef ? themePackRef.value : (staticThemeId ?? 'a')
  }

  /** 当前主题包封面（fallbackCoverKey）受信相对路径 */
  function currentThemeCover(): string {
    return resolveCover(fallbackCoverKey, { themeId: currentThemeId() })
  }

  // 每元素 FSM 记录：上次由 FSM 赋值的归一化 src + FSM 所属主题包 ID + 被 FSM 清空前捕获的
  // 既有 onerror（terminal 置空后用于恢复，不创建新的匿名监听器）。
  // 元素被 GC 时 WeakMap 条目自动释放，组件卸载 / scope 销毁后不残留元素状态，也不影响其他实例。
  interface ImageFsmRecord {
    lastAssignedSrc: string
    themeId: BuiltinThemePack
    originalOnerror?: ((ev: Event) => unknown) | null
  }
  const fsmRecords = new WeakMap<HTMLImageElement, ImageFsmRecord>()

  function normalizeSrcForFsm(value: string): string {
    if (!value) return ''
    try {
      return new URL(value, 'http://local.invalid/').pathname.replace(/^\/+/, '')
    } catch {
      return value.replace(/^\/+/, '')
    }
  }

  function currentImgSrc(img: HTMLImageElement): string {
    return img.currentSrc || img.getAttribute('src') || img.src || ''
  }

  /**
   * 重置元素的 FSM 状态（来源路径变化或主题变化时调用）：
   * 清掉 data-cover-fallback-step、恢复 display、恢复被 terminal 置空的既有 onerror，
   * 然后删除该元素旧 FSM 记录，使下次错误从 step 0 重新开始降级。
   */
  function resetElementFsm(target: HTMLImageElement, record: ImageFsmRecord | undefined): void {
    target.removeAttribute(COVER_FALLBACK_STEP_ATTR)
    target.style.display = ''
    if (record && record.originalOnerror !== undefined) {
      // 只恢复 FSM 清空前捕获的既有 handler，绝不创建新的匿名监听器
      target.onerror = record.originalOnerror
    }
    fsmRecords.delete(target)
  }

  const pendingPreloadImages = new Map<string, Promise<HTMLImageElement | null>>()
  let lastCacheAccess = 0

  function cacheAccessTime(): number {
    lastCacheAccess = Math.max(Date.now(), lastCacheAccess + 1)
    return lastCacheAccess
  }

  function normalizePath(path: string): string {
    return path.replace(/\\/g, '/')
  }

  function isDirectImageSource(path: string): boolean {
    return /^(?:https?:\/\/|data:|file:|archive:\/\/)/i.test(path)
  }

  function buildFileUrl(path: string): string {
    if (isDirectImageSource(path)) return path
    const normalized = normalizePath(path)
    const drive = /^[A-Za-z]:\//.test(normalized)
    const encoded = normalized.split('/').map((segment, index) =>
      drive && index === 0 ? segment : encodeURIComponent(segment),
    ).join('/')
    return `file://${drive ? '/' : ''}${encoded}`
  }

  function cachedImage(key: string): string | undefined {
    const entry = imageCache.value.get(key)
    if (!entry) return undefined
    // Order tied clock readings without changing reactive Map membership on a hit.
    entry.lastAccessed = cacheAccessTime()
    return entry.url
  }

  function evictOldestCache(): void {
    let oldestKey: string | undefined
    let oldestTime = Infinity
    for (const [key, entry] of imageCache.value) {
      if (oldestKey === undefined || entry.lastAccessed < oldestTime) {
        oldestKey = key
        oldestTime = entry.lastAccessed
      }
    }
    if (oldestKey === undefined) return
    const removed = imageCache.value.get(oldestKey)!
    imageCache.value.delete(oldestKey)
    imageCacheSize.value -= removed.size
  }

  function addToCache(key: string, url: string, size = 0): void {
    const previous = imageCache.value.get(key)
    if (previous) {
      imageCacheSize.value -= previous.size
      imageCache.value.delete(key)
    }
    while (imageCache.value.size > 0 && imageCacheSize.value + size > maxCacheSize) {
      evictOldestCache()
    }
    imageCache.value.set(key, { url, size, lastAccessed: cacheAccessTime() })
    imageCacheSize.value += size
  }

  function loadCachedImage(
    key: string,
    load: () => Promise<{ url: string; size: number }>,
  ): Promise<string> {
    const hit = cachedImage(key)
    if (hit !== undefined) return Promise.resolve(hit)
    const pending = pendingImages.get(key)
    if (pending) return pending
    const work = load().then(result => {
      if (pendingImages.get(key) === work) addToCache(key, result.url, result.size)
      return result.url
    }).finally(() => {
      // A cleared operation must not remove a newer operation with the same key.
      if (pendingImages.get(key) === work) pendingImages.delete(key)
    })
    pendingImages.set(key, work)
    return work
  }

  function clearCache(): void {
    pendingImages.clear()
    pendingPreloadImages.clear()
    imageCache.value.clear()
    imageCacheSize.value = 0
    lastCacheAccess = 0
  }

  function resolveFullImage(imagePath: string): string {
    if (!imagePath || !imagePath.trim()) return currentThemeCover()
    if (isDirectImageSource(imagePath)) return imagePath
    const url = buildFileUrl(imagePath)
    addToCache(imagePath, url, 0)
    return url
  }

  function resolveCoverImage(imagePath: string): string {
    if (!imagePath || !imagePath.trim()) return currentThemeCover()
    if (isDirectImageSource(imagePath)) return imagePath
    const key = `cover_${imagePath}`
    const hit = cachedImage(key)
    if (hit !== undefined) return hit
    const url = buildFileUrl(imagePath)
    addToCache(key, url, 0)
    return url
  }

  function resolveThumbnailImage(imagePath: string): string {
    if (!imagePath || !imagePath.trim()) return currentThemeCover()
    if (isDirectImageSource(imagePath)) return imagePath
    if (!enableThumbnails) return resolveFullImage(imagePath)
    const hit = cachedImage(`thumb_${imagePath}`)
    if (hit !== undefined) return hit
    void generateThumbnail(imagePath, normalizePath(imagePath))
    return buildFileUrl(imagePath)
  }

  function resolveImage(imagePath: string): string {
    if (!imagePath || !imagePath.trim()) return currentThemeCover()
    if (isDirectImageSource(imagePath)) return imagePath
    if (isComicViewer.value) return buildFileUrl(imagePath)
    const hit = cachedImage(imagePath)
    return hit === undefined ? resolveThumbnailImage(imagePath) : hit
  }

  function resolveImageAsync(imagePath: string): Promise<string> {
    if (!imagePath || !imagePath.trim()) return Promise.resolve(currentThemeCover())
    if (isDirectImageSource(imagePath)) return Promise.resolve(imagePath)
    if (isComicViewer.value) {
      const key = `full_${imagePath}`
      const hit = cachedImage(key)
      if (hit !== undefined) return Promise.resolve(hit)
      const url = buildFileUrl(imagePath)
      addToCache(key, url, 0)
      return Promise.resolve(url)
    }
    const original = cachedImage(imagePath)
    if (original !== undefined) return Promise.resolve(original)
    const thumbnail = cachedImage(`thumb_${imagePath}`)
    if (thumbnail !== undefined) return Promise.resolve(thumbnail)
    if (pendingImages.has(`thumb_${imagePath}`)) return Promise.resolve(buildFileUrl(imagePath))
    return loadCachedImage(imagePath, async () => {
      if (typeof window.electronAPI?.readFileAsDataUrl !== 'function') {
        return { url: buildFileUrl(imagePath), size: 0 }
      }
      try {
        const result = await window.electronAPI.readFileAsDataUrl(imagePath)
        return result
          ? { url: result, size: result.length * 2 }
          : { url: currentThemeCover(), size: 0 }
      } catch {
        return { url: currentThemeCover(), size: 0 }
      }
    })
  }

  async function createCanvasThumbnail(imagePath: string, maxWidth = thumbnailSize, maxHeight = thumbnailSize): Promise<string> {
    const electron = window.electronAPI as (typeof window.electronAPI & { generateThumbnail?: (path: string, width: number, height: number) => Promise<{ success: boolean; dataUrl?: string }> })
    if (typeof electron?.generateThumbnail === 'function') {
      try {
        const result = await electron.generateThumbnail(imagePath, maxWidth, maxHeight)
        if (result?.success && result.dataUrl) return result.dataUrl
      } catch {
        // Browser rendering remains available when the native helper fails.
      }
    }
    return new Promise((resolve, reject) => {
      const image = new Image()
      image.crossOrigin = 'anonymous'
      image.onload = () => {
        try {
          const width = image.naturalWidth || image.width
          const height = image.naturalHeight || image.height
          const scale = Math.min(1, maxWidth / width, maxHeight / height)
          const canvas = document.createElement('canvas')
          canvas.width = Math.max(1, Math.round(width * scale))
          canvas.height = Math.max(1, Math.round(height * scale))
          const context = canvas.getContext('2d')
          if (!context) throw new Error('Canvas context is unavailable')
          context.drawImage(image, 0, 0, canvas.width, canvas.height)
          resolve(canvas.toDataURL('image/jpeg', jpegQuality / 100))
        } catch (error) {
          reject(error)
        }
      }
      image.onerror = () => reject(new Error('Image could not be loaded'))
      image.src = buildFileUrl(imagePath)
    })
  }

  function generateThumbnail(originalPath: string, normalizedPath = normalizePath(originalPath)): Promise<string> {
    return loadCachedImage(`thumb_${originalPath}`, async () => {
      try {
        const url = await createCanvasThumbnail(normalizedPath, thumbnailSize, thumbnailSize)
        if (url) return { url, size: url.length * 2 }
      } catch {
        // A failed browser fallback keeps the original full-resolution URL.
      }
      return { url: buildFileUrl(normalizedPath), size: 0 }
    })
  }

  function preloadImage(imagePath: string): Promise<HTMLImageElement | null> {
    if (!imagePath || !imagePath.trim()) return Promise.resolve(null)
    const pending = pendingPreloadImages.get(imagePath)
    if (pending) return pending
    const url = buildFileUrl(imagePath)
    const work = new Promise<HTMLImageElement | null>(resolve => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => resolve(null)
      image.src = url
    }).catch(() => null).then(image => {
      if (image && !/^archive:\/\//i.test(imagePath) && pendingPreloadImages.get(imagePath) === work) addToCache(imagePath, url, 0)
      return image
    }).finally(() => {
      if (pendingPreloadImages.get(imagePath) === work) pendingPreloadImages.delete(imagePath)
    })
    pendingPreloadImages.set(imagePath, work)
    return work
  }

  async function preloadImages(startIndex: number, count?: number): Promise<void> {
    if (isPreloading.value || pages.value.length === 0) return
    isPreloading.value = true
    try {
      const first = Math.max(0, startIndex - 1)
      const last = Math.min(pages.value.length - 1, startIndex + (count || preloadCount))
      const jobs: Promise<HTMLImageElement | null>[] = []
      for (let index = first; index <= last; index += 1) {
        const path = pages.value[index]
        if (index === startIndex || imageCache.value.has(path) || imageCache.value.has(`thumb_${path}`)) continue
        jobs.push(preloadImage(path))
      }
      await Promise.all(jobs)
    } finally {
      isPreloading.value = false
    }
  }

  function getImageFileName(imagePath: string): string {
    if (!imagePath || !imagePath.trim()) return ''
    if (/^archive:\/\//i.test(imagePath)) {
      const hashIndex = imagePath.indexOf('#')
      if (hashIndex < 0) return normalizePath(imagePath).split('/').pop() || ''
      const fragment = imagePath.slice(hashIndex + 1)
      try {
        return normalizePath(decodeURIComponent(fragment)).split('/').pop() || ''
      } catch {
        return fragment
      }
    }
    return normalizePath(imagePath).split('/').pop() || ''
  }

  /**
   * 处理图片加载错误 — 统一封面降级状态机：
   *   用户封面失败 → 当前主题封面 → legacy 封面 → 停止/隐藏。
   * 资源、来源路径或主题变化后自动重置元素 FSM 状态（不继承旧 terminal 状态）；
   * 主题变化独立生效：只切换 A/B/D 主题、不改写 img.src，也会从新主题封面重新开始降级；
   * 每个 HTMLImageElement 状态相互独立；同一失败 URL 不会被重复赋值。
   * 只操作 img 元素（src / dataset / style），绝不写回模型 / 数据库 / SaveManager。
   */
  function handleImageError(event: Event) {
    const target = (event.currentTarget || event.target) as HTMLImageElement | null
    if (!target) return
    // 进入错误处理时读取当前主题 ID（纯读，不 acquire、不注册）
    const themeId = currentThemeId()
    const capturedOnerror = target.onerror
    const record = fsmRecords.get(target)
    // 1) 来源路径变化：当前 src 与 FSM 上次赋值不一致 → 该元素已换新资源/新路径，重置 FSM。
    const srcChanged = record !== undefined && normalizeSrcForFsm(currentImgSrc(target)) !== record.lastAssignedSrc
    // 2) 主题变化：FSM 所属主题与当前主题不同 → 从新主题封面重新开始降级
    //    （不依赖调用方改写 img.src、不依赖组件按 key 重建 img、不要求资源同时变化）。
    const themeChanged = record !== undefined && record.themeId !== themeId
    if (srcChanged || themeChanged) {
      resetElementFsm(target, record)
    }
    applyCoverFallback(target, { themeCoverPath: resolveCover(fallbackCoverKey, { themeId }) })
    const existing = fsmRecords.get(target)
    fsmRecords.set(target, {
      lastAssignedSrc: normalizeSrcForFsm(currentImgSrc(target)),
      themeId,
      originalOnerror: existing && existing.originalOnerror !== undefined ? existing.originalOnerror : capturedOnerror,
    })
  }

  return {
    // 状态
    imageCache,
    imageCacheSize,
    isPreloading,
    
    // 方法
    resolveImage,
    resolveThumbnailImage,
    resolveFullImage,
    resolveCoverImage,
    resolveImageAsync,
    generateThumbnail,
    createCanvasThumbnail,
    addToCache,
    evictOldestCache,
    preloadImages,
    preloadImage,
    getImageFileName,
    handleImageError,
    clearCache
  }
}

