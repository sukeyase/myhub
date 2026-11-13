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
    isDetailModal = ref(false),
    pages = ref([]),
    fallbackCoverKey = 'manga'
  } = options

  // 缓存状态
  const imageCache = ref(new Map<string, CacheEntry>())
  const imageCacheSize = ref(0)
  const isPreloading = ref(false)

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

  /**
   * 规范化图片路径
   */
  function normalizePath(imagePath: string): string {
    return String(imagePath).replace(/\\/g, '/')
  }

  /**
   * 构建文件 URL（正确处理 Windows 路径和中文）
   */
  function buildFileUrl(filePath: string): string {
    try {
      // 将反斜杠转换为正斜杠，并确保路径以 / 开头（Windows 盘符处理）
      const normalized = String(filePath).replace(/\\/g, '/').replace(/^([A-Za-z]:)/, '/$1')
      
      // 对路径进行编码，处理中文和特殊字符
      const encoded = normalized.split('/').map(seg => {
        if (seg.includes(':')) {
          // 处理 Windows 盘符（如 C:），保持原样
          return seg
        }
        return encodeURIComponent(seg)
      }).join('/')
      
      return `file://${encoded}`
    } catch (error) {
      console.error('构建文件URL失败:', error)
      // 降级处理：简单拼接
      const normalizedPath = String(filePath).replace(/\\/g, '/')
      return `file:///${normalizedPath}`
    }
  }

  /**
   * 检查是否为有效图片路径
   */
  function isValidImagePath(imagePath: string | null | undefined): boolean {
    if (!imagePath || (typeof imagePath === 'string' && imagePath.trim() === '')) {
      return false
    }
    return true
  }

  /**
   * 检查是否为外部 URL
   */
  function isExternalUrl(imagePath: string): boolean {
    return typeof imagePath === 'string' && 
           (imagePath.startsWith('http://') || imagePath.startsWith('https://'))
  }

  /**
   * 检查是否为 Data URL 或 File URL
   */
  function isDataOrFileUrl(imagePath: string): boolean {
    return typeof imagePath === 'string' && 
           (imagePath.startsWith('data:') || imagePath.startsWith('file:'))
  }

  /**
   * 检查是否为 CBZ/压缩包内图片的 archive 协议 URL
   */
  function isArchiveUrl(imagePath: string): boolean {
    return typeof imagePath === 'string' && imagePath.startsWith('archive://')
  }

  /**
   * 添加缓存条目
   */
  function addToCache(imagePath: string, url: string, size: number) {
    // 如果缓存已满，清理最旧的条目
    while (imageCacheSize.value + size > maxCacheSize && imageCache.value.size > 0) {
      evictOldestCache()
    }
    
    imageCache.value.set(imagePath, {
      url: url,
      size: size,
      lastAccessed: Date.now()
    })
    imageCacheSize.value += size
  }

  /**
   * 清理最旧的缓存条目（LRU）
   */
  function evictOldestCache() {
    let oldestKey: string | null = null
    let oldestTime = Date.now()
    
    for (const [key, value] of imageCache.value.entries()) {
      if (value.lastAccessed < oldestTime) {
        oldestTime = value.lastAccessed
        oldestKey = key
      }
    }
    
    if (oldestKey) {
      const removed = imageCache.value.get(oldestKey)!
      imageCacheSize.value -= removed.size
      imageCache.value.delete(oldestKey)
      console.log('缓存清理:', oldestKey, '释放内存:', removed.size, 'bytes')
    }
  }

  /**
   * 使用 Canvas 创建缩略图
   */
  async function createCanvasThumbnail(imagePath: string, maxWidth: number, maxHeight: number): Promise<string> {
    // 优先使用 Electron API 生成缩略图
    if (window.electronAPI && (window.electronAPI as any).generateThumbnail) {
      try {
        const result = await (window.electronAPI as any).generateThumbnail(imagePath, maxWidth, maxHeight)
        if (result && result.success && result.dataUrl) {
          return result.dataUrl
        }
      } catch (error) {
        console.warn('Electron 缩略图生成失败，使用 Canvas:', error)
      }
    }
    
    // 降级到 Canvas 方案
    return new Promise((resolve, reject) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      
      img.onload = () => {
        try {
          // 计算缩略图尺寸
          let { width, height } = img
          const aspectRatio = width / height
          
          if (width > height) {
            width = Math.min(maxWidth, width)
            height = width / aspectRatio
          } else {
            height = Math.min(maxHeight, height)
            width = height * aspectRatio
          }
          
          // 创建 Canvas
          const canvas = document.createElement('canvas')
          const ctx = canvas.getContext('2d')
          if (!ctx) {
            reject(new Error('无法获取 Canvas 上下文'))
            return
          }
          
          canvas.width = width
          canvas.height = height
          
          // 绘制缩略图
          ctx.drawImage(img, 0, 0, width, height)
          
          // 转换为 DataURL，使用设置中的 JPEG 质量
          const quality = jpegQuality / 100 // 转换为 0-1 范围
          const dataUrl = canvas.toDataURL('image/jpeg', quality)
          resolve(dataUrl)
        } catch (error) {
          reject(error)
        }
      }
      
      img.onerror = () => reject(new Error('图片加载失败'))
      img.src = imagePath
    })
  }

  /**
   * 生成缩略图
   */
  async function generateThumbnail(imagePath: string, normalizedPath: string): Promise<string> {
    // 检查是否已有缩略图缓存
    const thumbnailKey = `thumb_${imagePath}`
    if (imageCache.value.has(thumbnailKey)) {
      const cached = imageCache.value.get(thumbnailKey)!
      cached.lastAccessed = Date.now()
      return cached.url
    }
    
    // 尝试生成 Canvas 缩略图
    try {
      const thumbnailDataUrl = await createCanvasThumbnail(normalizedPath, thumbnailSize, thumbnailSize)
      if (thumbnailDataUrl) {
        // 缓存缩略图 DataURL
        addToCache(thumbnailKey, thumbnailDataUrl, thumbnailDataUrl.length * 2)
        return thumbnailDataUrl
      }
    } catch (error) {
      console.warn('生成缩略图失败，使用原图:', error)
    }
    
    // 降级：直接使用原图（使用 buildFileUrl 正确处理路径）
    const fileUrl = buildFileUrl(imagePath)
    addToCache(thumbnailKey, fileUrl, 0)
    return fileUrl
  }

  /**
   * 解析缩略图 - 用于预览和列表显示
   */
  function resolveThumbnailImage(imagePath: string): string {
    if (isArchiveUrl(imagePath)) return imagePath
    const fileUrl = buildFileUrl(imagePath)
    
    // 缓存文件 URL
    addToCache(imagePath, fileUrl, 0)
    
    // 如果启用了缩略图模式，异步生成真正的缩略图
    if (enableThumbnails) {
      const normalizedPath = normalizePath(imagePath)
      generateThumbnail(imagePath, normalizedPath).then(thumbnailUrl => {
        // 更新缓存为缩略图
        addToCache(imagePath, thumbnailUrl, thumbnailUrl.length * 2)
        // 注意：如果需要强制更新，可以在组件中手动调用 $forceUpdate
        // 由于 Vue 3 的响应式系统，缓存更新会自动触发重新渲染
      }).catch(error => {
        console.warn('缩略图生成失败，继续使用原图:', error)
      })
    }
    
    return fileUrl
  }

  /**
   * 解析原图 - 用于阅读器
   */
  function resolveFullImage(imagePath: string): string {
    // 使用 buildFileUrl 函数正确处理 Windows 路径和中文
    const fileUrl = buildFileUrl(imagePath)
    
    // 缓存文件 URL
    addToCache(imagePath, fileUrl, 0)
    
    return fileUrl
  }

  /**
   * 解析封面图
   */
  function resolveCoverImage(imagePath: string): string {
    if (!isValidImagePath(imagePath)) {
      return currentThemeCover()
    }
    
    if (isExternalUrl(imagePath)) {
      return imagePath
    }
    
    if (isDataOrFileUrl(imagePath)) {
      return imagePath
    }
    
    // 封面图始终使用原图，创建专用的封面缓存键
    const coverKey = `cover_${imagePath}`
    if (imageCache.value.has(coverKey)) {
      const cached = imageCache.value.get(coverKey)!
      cached.lastAccessed = Date.now()
      return cached.url
    }
    
    // 使用正确的路径编码构建 file URL（处理 Windows 路径和中文）
    const fileUrl = buildFileUrl(imagePath)
    
    // 缓存封面图 URL
    addToCache(coverKey, fileUrl, 0)
    
    console.log('封面图加载:', imagePath, 'URL:', fileUrl)
    return fileUrl
  }

  /**
   * 解析图片 - 根据使用场景选择不同的加载策略
   */
  function resolveImage(imagePath: string): string {
    if (!isValidImagePath(imagePath)) {
      return currentThemeCover()
    }
    
    if (isExternalUrl(imagePath)) {
      return imagePath
    }
    
    if (isDataOrFileUrl(imagePath)) {
      return imagePath
    }
    
    if (isArchiveUrl(imagePath)) {
      return imagePath
    }
    
    // 对于阅读器，强制使用原图，忽略所有缓存
    if (isComicViewer.value) {
      // 使用 buildFileUrl 函数正确处理 Windows 路径和中文
      const fileUrl = buildFileUrl(imagePath)
      console.log('阅读器加载原图:', imagePath)
      return fileUrl
    }
    
    // 检查缓存（非阅读器场景）
    if (imageCache.value.has(imagePath)) {
      const cached = imageCache.value.get(imagePath)!
      // 更新访问时间（LRU）
      cached.lastAccessed = Date.now()
      return cached.url
    }
    
    // 根据使用场景选择加载策略
    if (isDetailModal.value) {
      // 详情页预览图：使用缩略图或压缩版本
      return resolveThumbnailImage(imagePath)
    } else {
      // 其他场景：使用缩略图
      return resolveThumbnailImage(imagePath)
    }
  }

  /**
   * 异步图片解析 - 用于需要 DataURL 的场景（如封面预览）
   */
  async function resolveImageAsync(imagePath: string): Promise<string> {
    if (!isValidImagePath(imagePath)) {
      return currentThemeCover()
    }
    
    if (isExternalUrl(imagePath)) {
      return imagePath
    }
    
    if (isDataOrFileUrl(imagePath)) {
      return imagePath
    }
    
    if (isArchiveUrl(imagePath)) {
      return imagePath
    }
    
    // 对于阅读器，强制使用原图，忽略缩略图缓存
    if (isComicViewer.value) {
      // 使用 buildFileUrl 函数正确处理 Windows 路径和中文
      const fileUrl = buildFileUrl(imagePath)
      
      // 为阅读器创建专用的原图缓存键
      const fullImageKey = `full_${imagePath}`
      addToCache(fullImageKey, fileUrl, 0)
      
      console.log('阅读器加载原图:', imagePath)
      return fileUrl
    }
    
    // 检查普通缓存（非阅读器场景）
    if (imageCache.value.has(imagePath)) {
      const cached = imageCache.value.get(imagePath)!
      cached.lastAccessed = Date.now()
      return cached.url
    }
    
    // 对于小图（如封面），可以使用 DataURL
    if (window.electronAPI && (window.electronAPI as any).readFileAsDataUrl) {
      try {
        const dataUrl = await (window.electronAPI as any).readFileAsDataUrl(imagePath)
        if (dataUrl) {
          // 估算 DataURL 大小
          const estimatedSize = dataUrl.length * 2 // 粗略估算
          addToCache(imagePath, dataUrl, estimatedSize)
          return dataUrl
        } else {
          const cover = currentThemeCover()
          addToCache(imagePath, cover, 0)
          return cover
        }
      } catch (error) {
        console.error('读取图片文件失败:', error)
        const cover = currentThemeCover()
        addToCache(imagePath, cover, 0)
        return cover
      }
    } else {
      // 使用 buildFileUrl 函数正确处理 Windows 路径和中文
      const fileUrl = buildFileUrl(imagePath)
      addToCache(imagePath, fileUrl, 0)
      return fileUrl
    }
  }

  /**
   * 预加载单张图片
   */
  async function preloadImage(imagePath: string): Promise<HTMLImageElement | null> {
    try {
      const srcUrl = isArchiveUrl(imagePath) ? imagePath : buildFileUrl(imagePath)
      if (!isArchiveUrl(imagePath)) {
        addToCache(imagePath, srcUrl, 0)
      }
      
      return new Promise((resolve, reject) => {
        const img = new Image()
        img.onload = () => resolve(img)
        img.onerror = reject
        img.src = srcUrl
      })
    } catch (error) {
      console.error('预加载单张图片失败:', imagePath, error)
      return null
    }
  }

  /**
   * 预加载图片
   */
  async function preloadImages(startIndex: number, count?: number) {
    const actualPreloadCount = count || preloadCount
    if (isPreloading.value || !pages.value || pages.value.length === 0) return
    
    isPreloading.value = true
    const preloadPromises: Promise<HTMLImageElement | null>[] = []
    
    // 预加载当前页前后的图片
    for (let i = Math.max(0, startIndex - 1); i <= Math.min(pages.value.length - 1, startIndex + actualPreloadCount); i++) {
      if (i !== startIndex && !imageCache.value.has(pages.value[i])) {
        preloadPromises.push(preloadImage(pages.value[i]))
      }
    }
    
    try {
      await Promise.all(preloadPromises)
    } catch (error) {
      console.error('预加载图片失败:', error)
    } finally {
      isPreloading.value = false
    }
  }

  /**
   * 获取图片文件名
   */
  function getImageFileName(imagePath: string): string {
    if (!imagePath) return ''
    // archive:// 协议 URL：取 # 后的条目名
    if (isArchiveUrl(imagePath)) {
      const hashIndex = imagePath.indexOf('#')
      if (hashIndex >= 0) {
        try {
          return decodeURIComponent(imagePath.slice(hashIndex + 1)).split(/[/\\]/).pop() || imagePath
        } catch {
          return imagePath.slice(hashIndex + 1)
        }
      }
    }
    const fileName = imagePath.split(/[\\/]/).pop()
    return fileName || imagePath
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

  /**
   * 清除所有缓存
   */
  function clearCache() {
    imageCache.value.clear()
    imageCacheSize.value = 0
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

