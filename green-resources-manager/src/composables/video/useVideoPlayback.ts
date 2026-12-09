/**
 * 视频播放处理 Composable
 * 负责视频播放相关的逻辑
 */
import notify from '../../utils/NotificationService'
import { executeGuardedResourceAction } from '../../services/executeGuardedResourceAction'
import i18n from '../../locales'
import { isResourceOpenWithChoice, isResourceOpenWithTransportDenial, openResourceWith } from '../../utils/resourceOpenWith'
import type { Video, VideoPathRef, VideoPlaybackOpenOptions, VideoPlaybackResult } from '../../types/video'
import type { VideoDurationOptions } from './useVideoDuration'
import { useVideoDuration } from './useVideoDuration'

function episodeRelativePath(root: string, file: string): string[] | null {
  const windows = /^[a-z]:[\\/]/i.test(root)
  if (windows ? !/^[a-z]:[\\/]/i.test(file) : !root.startsWith('/') || !file.startsWith('/')) return null
  const split = (value: string) => (windows ? value.replace(/\\/g, '/') : value).split('/').filter(Boolean)
  const parent = split(root)
  const child = split(file)
  if (child.length <= parent.length) return null
  const key = (part: string) => windows ? part.toLowerCase() : part
  if (parent.some((part, index) => key(part) !== key(child[index]))) return null
  const relative = child.slice(parent.length)
  return [...parent, ...relative].some(part => part === '.' || part === '..') ||
    relative.some(part => /[:\u0000-\u001f]/.test(part)) ? null : relative
}

export interface VideoPlaybackOptions extends Partial<VideoDurationOptions> {
  /**
   * 播放后更新观看次数的回调函数
   */
  onIncrementWatchCount?: (videoId: string) => Promise<void>
  
  /**
   * 重新加载视频列表的回调函数
   */
  onReloadVideos?: () => Promise<void>
}

/**
 * 视频播放处理 composable
 */
export function useVideoPlayback(options: VideoPlaybackOptions = {}) {
  const { onIncrementWatchCount, onReloadVideos } = options
  const { buildFileUrl } = useVideoDuration(options)

  /**
   * 检查视频文件是否可访问
   */
  const checkVideoFileAccess = async (filePath: string): Promise<{ accessible: boolean; url?: string; error?: string }> => {
    try {
      if (window.electronAPI && window.electronAPI.getFileUrl) {
        const result = await window.electronAPI.getFileUrl(filePath)
        if (result.success) {
          console.log('视频文件可访问:', result.url)
          return { accessible: true, url: result.url }
        } else {
          console.warn('视频文件不可访问:', result.error)
          return { accessible: false, error: result.error }
        }
      }
      return { accessible: true, url: buildFileUrl(filePath) }
    } catch (error: any) {
      console.error('检查视频文件访问失败:', error)
      return { accessible: false, error: error.message }
    }
  }

  /**
   * 在本应用新窗口中播放视频
   */
  const adaptedResource = (video: Video | VideoPathRef, episodeRoot?: string) => ({
    resourcePath: { value: episodeRoot ?? video.filePath },
    resourceType: { value: 'video' },
    storageBinding: { value: video.storageBinding || null },
    name: { value: video.name || '' },
    id: { value: video.id || '' },
  })

  const executeVideoAction = async (video: Video | VideoPathRef, action: (path: string) => Promise<void>) => {
    const episodeRoot = 'episodeRoot' in video ? video.episodeRoot : undefined
    await executeGuardedResourceAction(adaptedResource(video, episodeRoot), 'video', async (resolvedPath) => {
      if (!episodeRoot) return action(resolvedPath)
      const relative = episodeRelativePath(episodeRoot, video.filePath) ?? episodeRelativePath(resolvedPath, video.filePath)
      if (!relative) throw Object.assign(new Error('视频不在此番剧目录中'), { code: 'OPEN_WITH_TARGET_INVALID' })
      const separator = /^[a-z]:\\/i.test(resolvedPath) ? '\\' : '/'
      await action(resolvedPath.replace(/[\\/]+$/, '') + separator + relative.join(separator))
    })
  }

  const resultCode = (error: unknown): string =>
    error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : error instanceof Error && error.message ? error.message : 'PLAY_FAILED'

  const playInternalResolved = async (
    video: Video | VideoPathRef,
    resolvedPath: string,
    isCurrent: () => boolean = () => true,
  ): Promise<void> => {
    const accessCheck = await checkVideoFileAccess(resolvedPath)
    if (!isCurrent()) throw Object.assign(new Error('RESOURCE_SCOPE_CHANGED'), { code: 'RESOURCE_SCOPE_CHANGED' })
    if (!accessCheck.accessible) throw Object.assign(new Error(accessCheck.error || '视频文件不可访问'), { code: 'OPEN_WITH_TARGET_UNAVAILABLE' })
    if (!window.electronAPI?.openVideoWindow) throw Object.assign(new Error('内部播放器不可用'), { code: 'OPEN_WITH_API_UNAVAILABLE' })
    const { themePack, colorScheme } = document.documentElement.dataset
    const result = await window.electronAPI.openVideoWindow(resolvedPath, {
      title: video.name, width: 1200, height: 800, resizable: true, minimizable: true, maximizable: true,
      themePack, colorScheme,
      ...(video.id ? { resourceId: video.id } : {}),
      ...('episodeScope' in video && video.episodeScope ? { episodeScope: video.episodeScope } : {}),
    })
    if (!result?.success) throw Object.assign(new Error(result?.error || 'SHELL_API_FAILED'), { code: 'OPEN_WITH_DISPATCH_FAILED' })
  }

  const notifyLegacyPlaybackFailure = (label: string, error: unknown): void => {
    const message = error instanceof Error ? error.message : '未知错误'
    let detail = message
    if (message.includes('ERR_FILE_NOT_FOUND')) detail = '视频文件未找到，可能是路径包含特殊字符或文件不存在'
    else if (message.includes('ERR_ACCESS_DENIED')) detail = '无法访问视频文件，请检查文件权限'
    notify.toast('error', '播放失败', `${label}: ${detail}`)
  }

  /** Explicit internal mode retained for existing callers; one guard resolves the path. */
  const playVideoInternal = async (video: Video | VideoPathRef): Promise<VideoPlaybackResult> => {
    if (!video.filePath) {
      notify.toast('error', '播放失败', '视频文件路径不存在')
      return { ok: false, code: 'OPEN_WITH_TARGET_INVALID' }
    }
    let outcome: VideoPlaybackResult | null = null
    try {
      await executeVideoAction(video, async (resolvedPath) => {
        await playInternalResolved(video, resolvedPath)
        outcome = { ok: true, disposition: 'internal' }
      })
      return outcome ?? { ok: false, code: 'ACTION_NOT_EXECUTED' }
    } catch (error) {
      const code = resultCode(error)
      if (code !== 'CANCELLED' && code !== 'RESOURCE_SCOPE_CHANGED') notifyLegacyPlaybackFailure('内部播放视频失败', error)
      return { ok: false, code }
    }
  }

  /**
   * 使用外部默认播放器播放视频
   */
  /** Explicit legacy system-default action; the main resource action uses K's typed API. */
  const playVideoExternal = async (video: Video | VideoPathRef): Promise<VideoPlaybackResult> => {
    if (!video.filePath) {
      notify.toast('error', '播放失败', '视频文件路径不存在')
      return { ok: false, code: 'OPEN_WITH_TARGET_INVALID' }
    }
    let outcome: VideoPlaybackResult | null = null
    try {
      await executeVideoAction(video, async (resolvedPath) => {
        if (!window.electronAPI?.openExternal) throw new Error('在浏览器环境中无法直接打开视频文件')
        const extResult = await window.electronAPI.openExternal(resolvedPath)
        if (!extResult?.success) throw new Error(extResult?.error || 'SHELL_API_FAILED')
        outcome = { ok: true, disposition: 'external', mode: 'system' }
      })
      return outcome ?? { ok: false, code: 'ACTION_NOT_EXECUTED' }
    } catch (error) {
      const code = resultCode(error)
      if (code !== 'CANCELLED' && code !== 'RESOURCE_SCOPE_CHANGED') notifyLegacyPlaybackFailure('外部播放视频失败', error)
      return { ok: false, code }
    }
  }

  /**
   * 播放视频（根据设置选择内部或外部播放器）
   */
  const playVideo = async (
    video: Video | VideoPathRef,
    openOptions: VideoPlaybackOpenOptions = {},
  ): Promise<VideoPlaybackResult> => {
    if (!video.filePath) {
      notify.toast('error', '播放失败', '视频文件路径不存在')
      return { ok: false, code: 'OPEN_WITH_TARGET_INVALID' }
    }

    // 检查视频文件是否存在
    if ('fileExists' in video && video.fileExists === false) {
      if (!openOptions.silentErrors) notify.toast('error', '播放失败', `视频文件不存在: ${video.name}`)
      return { ok: false, code: 'OPEN_WITH_TARGET_UNAVAILABLE' }
    }

    const isCurrent = openOptions.isCurrent ?? (() => true)
    const resourceChoice = openOptions.resourceChoice !== undefined
      ? openOptions.resourceChoice
      : video.openWith ?? null
    const temporaryChoice = openOptions.temporaryChoice ?? null
    const invalidResourceChoice = resourceChoice != null && !isResourceOpenWithChoice(resourceChoice, 'video')
    if ((invalidResourceChoice && temporaryChoice === null) ||
        (temporaryChoice != null && !isResourceOpenWithChoice(temporaryChoice, 'video'))) {
      return { ok: false, code: 'OPEN_WITH_INVALID_CHOICE' }
    }
    // A valid one-time choice may override a malformed saved value for this
    // request only. Ordinary playback still fails closed and the value is never
    // written back to the video or its owning series.
    const effectiveResourceChoice = invalidResourceChoice ? null : resourceChoice

    let outcome: VideoPlaybackResult | null = null
    try {
      if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      await executeVideoAction(video, async (resolvedPath) => {
        if (!isCurrent()) throw Object.assign(new Error('RESOURCE_SCOPE_CHANGED'), { code: 'RESOURCE_SCOPE_CHANGED' })
        const result = await openResourceWith({
          kind: 'video',
          target: resolvedPath,
          resourceChoice: effectiveResourceChoice,
          ...(temporaryChoice ? { temporaryChoice } : {}),
        })
        if (isResourceOpenWithTransportDenial(result)) {
          throw Object.assign(new Error('UNAUTHORIZED'), { code: 'UNAUTHORIZED' })
        }
        if (result.success === false) throw Object.assign(new Error(result.error), { code: result.code })
        if (!isCurrent()) throw Object.assign(new Error('RESOURCE_SCOPE_CHANGED'), { code: 'RESOURCE_SCOPE_CHANGED' })
        if (result.disposition === 'internal') {
          await playInternalResolved(video, resolvedPath, isCurrent)
          if (!isCurrent()) throw Object.assign(new Error('RESOURCE_SCOPE_CHANGED'), { code: 'RESOURCE_SCOPE_CHANGED' })
          outcome = { ok: true, disposition: 'internal' }
        } else {
          outcome = { ok: true, disposition: 'external', mode: result.mode }
        }
      })
      // K may have acknowledged the open just before the page/episode owner was
      // replaced. Do this check after the guard has fully returned and before
      // either the watch-count writer or list reload can observe that stale action.
      if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      if (!outcome) return { ok: false, code: 'ACTION_NOT_EXECUTED' }
    } catch (error) {
      const code = resultCode(error)
      if (!openOptions.silentErrors && code !== 'CANCELLED' && code !== 'RESOURCE_SCOPE_CHANGED') {
        const errorKey: Record<string, string> = {
          OPEN_WITH_INVALID_REQUEST: 'invalidRequest',
          OPEN_WITH_INVALID_SETTINGS: 'invalidSettings',
          OPEN_WITH_INVALID_CHOICE: 'invalidChoice',
          OPEN_WITH_SETTINGS_READ_FAILED: 'settingsReadFailed',
          OPEN_WITH_PROGRAM_NOT_FOUND: 'programNotFound',
          OPEN_WITH_PROGRAM_KIND_MISMATCH: 'programKindMismatch',
          OPEN_WITH_PROGRAM_UNAVAILABLE: 'programUnavailable',
          OPEN_WITH_TARGET_INVALID: 'targetInvalid',
          OPEN_WITH_TARGET_UNAVAILABLE: 'targetUnavailable',
          OPEN_WITH_DISPATCH_FAILED: 'dispatchFailed',
          UNSUPPORTED_PLATFORM: 'unsupportedPlatform',
          OPEN_WITH_API_UNAVAILABLE: 'apiUnavailable',
          UNAUTHORIZED: 'unauthorized',
        }
        const key = errorKey[code]
        notify.toast(
          'error',
          String(i18n.global.t('settings.openWith.temporary.title')),
          key ? String(i18n.global.t(`settings.openWith.errors.${key}`)) : String(i18n.global.t('settings.openWith.temporary.openFailed')),
        )
      }
      return { ok: false, code }
    }

    if (!outcome) return { ok: false, code: 'ACTION_NOT_EXECUTED' }
    if (video.id && onIncrementWatchCount) {
      try { await onIncrementWatchCount(video.id) }
      catch (error) { console.warn('视频已打开，但观看次数未保存:', error) }
    }
    if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    if (onReloadVideos) {
      try { await onReloadVideos() }
      catch (error) { console.warn('视频已打开，但视频列表未刷新:', error) }
    }
    if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    return outcome
  }

  return {
    playVideo,
    playVideoInternal,
    playVideoExternal,
    checkVideoFileAccess,
    buildFileUrl
  }
}

