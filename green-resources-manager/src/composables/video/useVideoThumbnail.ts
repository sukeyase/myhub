/**
 * 视频缩略图处理 Composable
 * 负责缩略图的生成、URL转换、缓存管理
 *
 * Round 5A · B5：缩略图为空 / 加载失败统一走主题封面解析与有限回退状态机
 * （固定使用 video 封面键）：
 *   用户缩略图失败 → 当前 A/B/D 主题 video 封面 → legacy 封面 → 停止/隐藏。
 * 主题来源：composable 初始化时执行一次——有效 Vue scope 内 useThemePack()
 * （自动 lease/release）；scope 外只做一次性权威读取 themePackForAppearance(...)，
 * 不注册 listener、不 acquire、不持有永久主题租约。
 */
import { getCurrentScope, ref, type Ref } from 'vue'
import saveManager from '../../utils/SaveManager'
import { mediaFileUrl } from '../../utils/probeMediaDuration'
import appearanceManager from '../useAppearance'
import { resolveCover, themePackForAppearance } from '../../utils/themeRuntime'
import { applyCoverFallback, COVER_FALLBACK_STEP_ATTR } from '../../utils/coverFallback'
import { useThemePack } from '../themeAssets/useThemeAssets'
import type { BuiltinThemePack } from '../../utils/themeAssetIndex'

export interface VideoThumbnailOptions {
  /**
   * 缩略图URL缓存（可选，如果不提供则创建新的）
   */
  thumbnailUrlCache?: Ref<Map<string, string>> | Map<string, string>
}

/**
 * 视频缩略图处理 composable
 */
export function useVideoThumbnail(options: VideoThumbnailOptions = {}) {
  const thumbnailUrlCache = ref(options.thumbnailUrlCache || new Map<string, string>())

  // ---------------------------------------------------------------------------
  // Round 5A · B5 — 主题来源与统一缩略图降级状态机（每 composable 实例独立）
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

  /** 当前主题包 video 封面受信相对路径（固定 video 键） */
  function currentVideoCover(): string {
    return resolveCover('video', { themeId: currentThemeId() })
  }

  // 每元素 FSM 记录：上次由 FSM 赋值的归一化 src + FSM 所属主题包 ID + 被 FSM 清空前捕获的
  // 既有 onerror（terminal 置空后用于恢复，不创建新的匿名监听器）。
  // 元素被 GC 时 WeakMap 条目自动释放，组件卸载 / scope 销毁后不残留元素状态。
  interface ThumbnailFsmRecord {
    lastAssignedSrc: string
    themeId: BuiltinThemePack
    originalOnerror?: ((ev: Event) => unknown) | null
  }
  const fsmRecords = new WeakMap<HTMLImageElement, ThumbnailFsmRecord>()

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
   * 重置元素的 FSM 状态（视频来源变化或主题变化时调用）：
   * 清掉 data-cover-fallback-step、恢复 display、恢复被 terminal 置空的既有 onerror，
   * 然后删除该元素旧 FSM 记录，使下次错误从 step 0 重新开始降级。
   */
  function resetElementFsm(target: HTMLImageElement, record: ThumbnailFsmRecord | undefined): void {
    target.removeAttribute(COVER_FALLBACK_STEP_ATTR)
    target.style.display = ''
    if (record && record.originalOnerror !== undefined) {
      // 只恢复 FSM 清空前捕获的既有 handler，绝不创建新的匿名监听器
      target.onerror = record.originalOnerror
    }
    fsmRecords.delete(target)
  }

  /**
   * 统一缩略图错误状态机（thumbnail 与 preview 共用）：
   * 用户缩略图失败 → 当前主题 video 封面 → legacy 封面 → 停止/隐藏。
   * 视频来源变化后自动重置元素 FSM 状态（不继承旧 terminal 状态）；
   * 主题变化独立生效：只切换 A/B/D 主题、不改写 img.src，也会从新主题 video 封面重新开始降级。
   * 每个 HTMLImageElement 状态相互独立。只操作 img 元素，绝不写回模型/数据库。
   */
  function applyThumbnailError(target: HTMLImageElement | null | undefined): void {
    if (!target) return
    const themeId = currentThemeId()
    const capturedOnerror = target ? target.onerror : null
    const record = fsmRecords.get(target)
    // 1) 视频来源变化：当前 src 与 FSM 上次赋值不一致 → 该元素已换新缩略图/新路径，重置 FSM。
    const srcChanged = record !== undefined && normalizeSrcForFsm(currentImgSrc(target)) !== record.lastAssignedSrc
    // 2) 主题变化：FSM 所属主题与当前主题不同 → 从新主题封面重新开始降级
    //    （不依赖调用方改写 img.src、不依赖组件按 key 重建 img、不要求资源同时变化）。
    const themeChanged = record !== undefined && record.themeId !== themeId
    if (srcChanged || themeChanged) {
      resetElementFsm(target, record)
    }
    applyCoverFallback(target, { themeCoverPath: resolveCover('video', { themeId }) })
    const existing = fsmRecords.get(target)
    fsmRecords.set(target, {
      lastAssignedSrc: normalizeSrcForFsm(currentImgSrc(target)),
      themeId,
      originalOnerror: existing && existing.originalOnerror !== undefined ? existing.originalOnerror : capturedOnerror,
    })
  }

  const buildFileUrl = mediaFileUrl

  // Public-root paths and already built URLs can be passed directly to the browser.
  const needsLocalThumbnailUrl = (thumbnail: string): boolean =>
    !/^(?:\/|https?:\/\/|data:|file:)/.test(thumbnail)

  const getThumbnailUrl = (thumbnail: string): string => {
    if (!thumbnail) return currentVideoCover()

    const cache = thumbnailUrlCache.value
    const cached = cache.get(thumbnail)
    if (cached !== undefined) return cached
    if (!needsLocalThumbnailUrl(thumbnail)) return thumbnail

    const url = buildFileUrl(thumbnail)
    if (!url) return currentVideoCover()
    cache.set(thumbnail, url)
    return url
  }

  const getThumbnailUrlAsync = async (thumbnail: string): Promise<string> => {
    if (!thumbnail) return currentVideoCover()

    const cache = thumbnailUrlCache.value
    const cached = cache.get(thumbnail)
    if (cached !== undefined) return cached
    if (!needsLocalThumbnailUrl(thumbnail)) return thumbnail

    try {
      const api = window.electronAPI
      const embedded = await api?.readFileAsDataUrl?.(thumbnail)
      if (embedded) {
        cache.set(thumbnail, embedded)
        return embedded
      }

      const result = await api?.getFileUrl?.(thumbnail)
      if (result?.success && result.url) {
        cache.set(thumbnail, result.url)
        return result.url
      }
    } catch (error) {
      console.warn('[videoThumbnail] 无法读取缩略图地址', error)
      return currentVideoCover()
    }

    return getThumbnailUrl(thumbnail)
  }

  /**
   * 处理缩略图加载失败的情况 — 统一有限回退状态机（固定 video 封面）：
   * 用户缩略图失败 → 当前主题 video 封面 → legacy 封面 → 停止/隐藏。
   * 主题或视频来源变化后自动重置 FSM 状态；只操作 img 元素，不写回模型/数据库。
   */
  const handleThumbnailError = (event: Event): void => {
    const target = (event.currentTarget || event.target) as HTMLImageElement | null
    applyThumbnailError(target)
  }

  /**
   * 处理缩略图预览加载错误 — 与 handleThumbnailError 使用同一统一状态机。
   */
  const handleThumbnailPreviewError = (event: Event): void => {
    const target = (event.currentTarget || event.target) as HTMLImageElement | null
    applyThumbnailError(target)
  }

  /**
   * 从路径提取不带扩展名的文件名
   */
  const extractNameFromPath = (filePath: string): string => {
    if (!filePath) return ''
    const normalized = filePath.replace(/\\/g, '/')
    const filename = normalized.substring(normalized.lastIndexOf('/') + 1)
    const dotIndex = filename.lastIndexOf('.')
    return dotIndex > 0 ? filename.substring(0, dotIndex) : filename
  }

  /**
   * 生成缩略图文件名：视频名+cover+_序号
   */
  const generateThumbnailFilename = async (videoName: string | null, filePath: string): Promise<string> => {
    try {
      // 如果没有提供视频名，从文件路径提取
      let name = videoName
      if (!name || !name.trim()) {
        name = extractNameFromPath(filePath)
      }
      
      // 清理文件名，移除特殊字符，只保留字母、数字、中文、下划线和连字符
      const cleanName = name.replace(/[^\w\u4e00-\u9fa5\-_]/g, '_')
      
      // 获取当前最大的序号
      const maxNumber = await getMaxThumbnailNumber(cleanName)
      const nextNumber = maxNumber + 1
      
      const filename = `${cleanName}cover_${nextNumber}.jpg`
      console.log('📝 生成缩略图文件名:', filename)
      return filename
    } catch (error) {
      console.error('生成缩略图文件名失败:', error)
      // 降级方案：使用时间戳
      return `video_${Date.now()}.jpg`
    }
  }

  /**
   * 获取指定视频名的最大缩略图序号
   */
  const getMaxThumbnailNumber = async (videoName: string): Promise<number> => {
    try {
      if (!window.electronAPI || !window.electronAPI.listFiles) {
        console.warn('Electron API 不可用，使用默认序号')
        return 0
      }

      // 获取视频缩略图目录
      const thumbnailDir = saveManager.thumbnailDirectories?.videos || 'SaveData/Video/Covers'
      
      // 列出目录中的所有文件
      const result = await window.electronAPI.listFiles(thumbnailDir)
      if (!result.success) {
        console.warn('无法列出缩略图目录:', result.error)
        return 0
      }

      const files = result.files || []
      let maxNumber = 0
      
      // 查找匹配的文件名模式：视频名cover_数字.jpg
      const pattern = new RegExp(`^${videoName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}cover_(\\d+)\\.jpg$`)
      
      for (const file of files) {
        const match = file.match(pattern)
        if (match) {
          const number = parseInt(match[1], 10)
          if (number > maxNumber) {
            maxNumber = number
          }
        }
      }
      
      console.log(`📊 视频 "${videoName}" 的最大缩略图序号: ${maxNumber}`)
      return maxNumber
    } catch (error) {
      console.error('获取最大缩略图序号失败:', error)
      return 0
    }
  }

  /**
   * 获取文件夹视频的最大缩略图序号
   */
  const getMaxFolderVideoThumbnailNumber = async (folderName: string, videoName: string): Promise<number> => {
    try {
      if (!window.electronAPI || !window.electronAPI.listFiles) {
        console.warn('Electron API 不可用，使用默认序号')
        return 0
      }

      // 获取文件夹的缩略图目录
      const thumbnailDir = `${saveManager.thumbnailDirectories?.videos || 'SaveData/Video/Covers'}/${folderName}`
      
      // 列出目录中的所有文件
      const result = await window.electronAPI.listFiles(thumbnailDir)
      if (!result.success) {
        console.warn('无法列出文件夹缩略图目录:', result.error)
        return 0
      }

      const files = result.files || []
      let maxNumber = 0
      
      // 查找匹配的文件名模式：视频名_cover_数字.jpg
      const pattern = new RegExp(`^${videoName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_cover_(\\d+)\\.jpg$`)
      
      for (const file of files) {
        // 只匹配文件名，不包含路径
        const fileName = file.split(/[\\/]/).pop() || file
        const match = fileName.match(pattern)
        if (match) {
          const number = parseInt(match[1], 10)
          if (number > maxNumber) {
            maxNumber = number
          }
        }
      }
      
      console.log(`📊 文件夹 "${folderName}" 中视频 "${videoName}" 的最大缩略图序号: ${maxNumber}`)
      return maxNumber
    } catch (error) {
      console.error('获取文件夹视频缩略图最大序号失败:', error)
      return 0
    }
  }

  /**
   * 删除旧的缩略图文件
   */
  const deleteOldThumbnail = async (thumbnailPath: string): Promise<void> => {
    try {
      if (!thumbnailPath || !thumbnailPath.trim()) {
        return
      }

      // 如果是base64数据，不需要删除
      if (thumbnailPath.startsWith('data:')) {
        return
      }

      console.log('🗑️ 准备删除旧缩略图:', thumbnailPath)
      
      const success = await saveManager.deleteThumbnail(thumbnailPath)
      
      if (success) {
        console.log('✅ 旧缩略图删除成功:', thumbnailPath)
      } else {
        console.warn('⚠️ 旧缩略图删除失败:', thumbnailPath)
      }
    } catch (error) {
      console.error('删除旧缩略图失败:', error)
    }
  }

  const supportedVideoFormats = new Set(['mp4', 'webm', 'ogg', 'avi', 'mov', 'mkv', 'flv', 'wmv'])

  async function getFrameSource(filePath: string, buildUrl: (path: string) => string): Promise<string> {
    try {
      const result = await window.electronAPI?.getFileUrl?.(filePath)
      if (result?.success && result.url?.startsWith('file://')) return result.url
    } catch {
      // Direct file URLs also work in the desktop build.
    }
    return buildUrl(filePath)
  }

  async function captureThumbnailFrame(
    filePath: string,
    buildUrl: (path: string) => string = buildFileUrl,
  ): Promise<string | null> {
    const extension = filePath.toLowerCase().split('.').pop()
    if (!extension || !supportedVideoFormats.has(extension)) return null

    let src: string
    try {
      src = await getFrameSource(filePath, buildUrl)
    } catch (error) {
      console.warn('[videoThumbnail] 无法读取视频地址', error)
      return null
    }
    if (!src) return null

    return new Promise(resolve => {
      const video = document.createElement('video')
      video.style.position = 'fixed'
      video.style.left = '-9999px'
      video.style.top = '-9999px'
      video.muted = true
      video.preload = 'metadata'
      video.crossOrigin = 'anonymous'

      function finish(frame: string | null = null): void {
        clearTimeout(timeout)
        video.removeEventListener('error', onError)
        video.removeEventListener('loadedmetadata', onMetadata)
        video.removeEventListener('seeked', onSeeked)
        video.pause()
        video.removeAttribute('src')
        video.remove()
        resolve(frame)
      }

      function onError(): void {
        finish()
      }

      function onMetadata(): void {
        try {
          const duration = video.duration
          const start = duration * 0.05
          const end = duration * 0.8
          video.currentTime = Number.isFinite(duration) && duration > 0
            ? start + Math.random() * (end - start)
            : 1
        } catch {
          finish()
        }
      }

      function onSeeked(): void {
        let frame: string | null = null
        try {
          const canvas = document.createElement('canvas')
          canvas.width = Math.min(800, video.videoWidth || 800)
          const scale = canvas.width / (video.videoWidth || 800)
          canvas.height = Math.floor((video.videoHeight || 450) * scale)
          const context = canvas.getContext('2d')
          if (context) {
            context.drawImage(video, 0, 0, canvas.width, canvas.height)
            frame = canvas.toDataURL('image/jpeg', 0.8)
          }
        } catch (error) {
          console.warn('[videoThumbnail] 截取视频帧失败', error)
        }
        finish(frame)
      }

      const timeout = setTimeout(finish, 10000)
      video.addEventListener('error', onError)
      video.addEventListener('loadedmetadata', onMetadata, { once: true })
      video.addEventListener('seeked', onSeeked, { once: true })
      try {
        document.body.appendChild(video)
        video.src = src
      } catch {
        finish()
      }
    })
  }

  const generateThumbnail = async (
    filePath: string,
    videoName: string | null = null,
    existingThumbnail: string | null = null,
    buildFileUrlFn?: (path: string) => string,
  ): Promise<string | null> => {
    const frame = await captureThumbnailFrame(filePath, buildFileUrlFn)
    if (!frame) return null

    try {
      const filename = await generateThumbnailFilename(videoName, filePath)
      const savedPath = await saveManager.saveThumbnail('videos', filename, frame)
      if (savedPath && existingThumbnail && buildFileUrl(existingThumbnail) !== buildFileUrl(savedPath)) {
        await deleteOldThumbnail(existingThumbnail)
      }
      return savedPath || frame
    } catch (error) {
      console.warn('[videoThumbnail] 保存视频封面失败', error)
      return frame
    }
  }

  const generateThumbnailForFolderVideo = async (
    filePath: string,
    thumbnailFilename: string,
    buildFileUrlFn?: (path: string) => string,
  ): Promise<string | null> => {
    const frame = await captureThumbnailFrame(filePath, buildFileUrlFn)
    if (!frame) return null

    try {
      return await saveManager.saveThumbnail('videos', thumbnailFilename, frame)
    } catch (error) {
      console.warn('[videoThumbnail] 保存番剧封面失败', error)
      return null
    }
  }

  /**
   * 清除缓存
   */
  const clearCache = () => {
    const cache = 'value' in thumbnailUrlCache ? thumbnailUrlCache.value : thumbnailUrlCache
    cache.clear()
  }

  return {
    thumbnailUrlCache,
    buildFileUrl,
    getThumbnailUrl,
    getThumbnailUrlAsync,
    handleThumbnailError,
    handleThumbnailPreviewError,
    extractNameFromPath,
    generateThumbnailFilename,
    getMaxThumbnailNumber,
    getMaxFolderVideoThumbnailNumber,
    deleteOldThumbnail,
    generateThumbnail,
    generateThumbnailForFolderVideo,
    clearCache
  }
}

