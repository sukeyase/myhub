/**
 * 视频播放处理 Composable
 * 负责视频播放相关的逻辑
 */
import notify from '../../utils/NotificationService'
import { executeGuardedResourceAction } from '../../services/executeGuardedResourceAction'
import saveManager from '../../utils/SaveManager'
import type { Video, VideoPathRef } from '../../types/video'
import type { VideoDurationOptions } from './useVideoDuration'
import { useVideoDuration } from './useVideoDuration'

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
          console.log('✅ 视频文件可访问:', result.url)
          return { accessible: true, url: result.url }
        } else {
          console.warn('⚠️ 视频文件不可访问:', result.error)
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
  const playVideoInternal = async (video: Video | VideoPathRef): Promise<void> => {
    try {
      console.log('=== 开始内部播放视频 ===')
      console.log('视频名称:', video.name)
      console.log('视频路径:', video.filePath)
      console.log('当前环境:', typeof window.electronAPI !== 'undefined' ? 'Electron' : '浏览器')
      
      if (!video.filePath) {
        notify.toast('error', '播放失败', '视频文件路径不存在')
        return
      }

      const adaptedResource = {
        resourcePath: { value: video.filePath },
        resourceType: { value: 'video' },
        storageBinding: { value: video.storageBinding || null },
        name: { value: video.name || '' },
        id: { value: video.id || '' },
      }
      await executeGuardedResourceAction(adaptedResource, 'video', async (resolvedPath) => {
        const accessCheck = await checkVideoFileAccess(resolvedPath)
        if (!accessCheck.accessible) {
          throw new Error(accessCheck.error || '视频文件不可访问')
        }
        if (window.electronAPI && window.electronAPI.openVideoWindow) {
          const result = await window.electronAPI.openVideoWindow(resolvedPath, {
            title: video.name, width: 1200, height: 800, resizable: true, minimizable: true, maximizable: true
          })
          if (!result.success) {
            throw new Error(result.error || 'SHELL_API_FAILED')
          }
        } else {
          throw new Error('内部播放器不可用')
        }
      })
    } catch (error: any) {
      console.error('❌ 内部播放视频失败:', error)
      
      // 检查是否是特定类型的错误
      let errorMessage = error.message
      if (error.message.includes('ERR_FILE_NOT_FOUND')) {
        errorMessage = '视频文件未找到，可能是路径包含特殊字符或文件不存在'
      } else if (error.message.includes('ERR_ACCESS_DENIED')) {
        errorMessage = '无法访问视频文件，请检查文件权限'
      }
      
      notify.toast('error', '播放失败', `内部播放视频失败: ${errorMessage}`)
    }
  }

  /**
   * 使用外部默认播放器播放视频
   */
  const playVideoExternal = async (video: Video | VideoPathRef): Promise<void> => {
    try {
      if (!video.filePath) {
        notify.toast('error', '播放失败', '视频文件路径不存在')
        return
      }

      const adaptedResource = {
        resourcePath: { value: video.filePath },
        resourceType: { value: 'video' },
        storageBinding: { value: video.storageBinding || null },
        name: { value: video.name || '' },
        id: { value: video.id || '' },
      }
      await executeGuardedResourceAction(adaptedResource, 'video', async (resolvedPath) => {
        if (window.electronAPI && window.electronAPI.openExternal) {
          const extResult = await window.electronAPI.openExternal(resolvedPath)
          if (!extResult.success) {
            throw new Error(extResult.error || 'SHELL_API_FAILED')
          }
        } else {
          throw new Error('在浏览器环境中无法直接打开视频文件')
        }
      })
    } catch (error: any) {
      console.error('外部播放视频失败:', error)
      notify.toast('error', '播放失败', `外部播放视频失败: ${error.message}`)
    }
  }

  /**
   * 播放视频（根据设置选择内部或外部播放器）
   */
  const playVideo = async (video: Video): Promise<void> => {
    if (!video.filePath) {
      notify.toast('error', '播放失败', '视频文件路径不存在')
      return
    }

    // 检查视频文件是否存在
    if (video.fileExists === false) {
      notify.toast('error', '播放失败', `视频文件不存在: ${video.name}`)
      return
    }

    try {
      // 获取当前设置
      const settings = await saveManager.loadSettings()
      console.log('当前视频播放设置:', settings)
      console.log('videoPlayMode:', settings.videoPlayMode)
      
      if (settings.videoPlayMode !== 'external') {
        console.log('使用内部播放器播放视频')
        // 在本应用新窗口中播放
        await playVideoInternal(video)
      } else {
        console.log('使用外部播放器播放视频')
        // 使用外部默认播放器
        await playVideoExternal(video)
      }
      
      // 更新观看次数
      if (onIncrementWatchCount) {
        await onIncrementWatchCount(video.id)
      }
      
      // 重新加载视频列表
      if (onReloadVideos) {
        await onReloadVideos()
      }
    } catch (error: any) {
      console.error('播放视频失败:', error)
      notify.toast('error', '播放失败', `播放视频失败: ${error.message}`)
    }
  }

  return {
    playVideo,
    playVideoInternal,
    playVideoExternal,
    checkVideoFileAccess,
    buildFileUrl
  }
}

