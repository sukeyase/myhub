import { playInterfaceCue } from '../../utils/interfaceCues'
import { getCurrentScope, onScopeDispose, ref, type Ref } from 'vue'
import saveManager from '../../utils/SaveManager.ts'
import notify from '../../utils/NotificationService.ts'

function configuredScreenshotDirectory(settings: { screenshotLocation?: unknown; screenshotsPath?: unknown } | null | undefined) {
  const fallback = saveManager.dataDirectory + '/Game/Screenshots'
  if (settings?.screenshotLocation === 'default') return fallback
  return typeof settings?.screenshotsPath === 'string' && settings.screenshotsPath.trim()
    ? settings.screenshotsPath
    : fallback
}

function screenshotNamePart(value: string) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim()
}

export async function getGameScreenshotFolderPath(
  gameId: string,
  gameName: string,
  isElectronEnvironment = typeof window !== 'undefined' && !!window.electronAPI,
  options: { readOnly?: boolean } = {}
): Promise<string> {
  const base = configuredScreenshotDirectory(await saveManager.loadSettings())
  const prefix = screenshotNamePart(gameId) + '_'
  const name = prefix + screenshotNamePart(gameName)
  const expected = base + '/' + name
  const api = isElectronEnvironment ? window.electronAPI : undefined
  if (!api?.listFiles) return expected

  try {
    const listing = await api.listFiles(base)
    if (!listing.success || !Array.isArray(listing.files)) return expected
    if (listing.files.includes(name)) return expected
    const previous = listing.files.find(leaf => typeof leaf === 'string' && leaf.startsWith(prefix))
    if (!previous) return expected
    const existing = base + '/' + previous
    if (options.readOnly || !api.renameFolder) return existing
    try {
      return (await api.renameFolder(existing, expected)).success ? expected : existing
    } catch {
      return existing
    }
  } catch {
    return expected
  }
}

/**
 * 游戏截图功能的 composable
 */
export function useGameScreenshot(
  isElectronEnvironment: Ref<boolean>,
  getRunningGames: () => Map<string, any>, // 获取运行中游戏的函数
  onScreenshotSuccess?: (result: { gameId?: string; filepath: string }) => void // 截图成功后的回调
) {
  const isScreenshotInProgress = ref(false)
  const lastScreenshotTime = ref(0)
  let ownerDisposed = false
  const notificationTimers = new Set<ReturnType<typeof setTimeout>>()

  function scheduleNotification(callback: () => void) {
    if (ownerDisposed) return

    const timer = setTimeout(() => {
      notificationTimers.delete(timer)
      if (ownerDisposed) return
      callback()
    }, 100)
    notificationTimers.add(timer)
  }

  function disposeScreenshotOwner() {
    if (ownerDisposed) return
    ownerDisposed = true
    for (const timer of notificationTimers) {
      clearTimeout(timer)
    }
    notificationTimers.clear()
  }

  if (getCurrentScope()) onScopeDispose(disposeScreenshotOwner)

  /**
   * 播放截图音效
   */
  function playScreenshotSound() {
    playInterfaceCue('screenshot')
  }

  /**
   * 获取截图设置
   */
  async function getScreenshotSettings() {
    const settings = await saveManager.loadSettings()
    return {
      screenshotsPath: configuredScreenshotDirectory(settings),
      format: settings?.screenshotFormat || 'png',
      quality: settings?.screenshotQuality || 90,
      showNotification: settings?.screenshotNotification !== false,
      autoOpenFolder: settings?.autoOpenScreenshotFolder || false,
      screenshotKey: settings?.screenshotKey || 'Ctrl+F12',
    }
  }

  /**
   * 转换运行中游戏信息为可序列化格式
   */
  function serializeRunningGames(runningGamesMap: Map<string, any>) {
    const runningGamesInfo: Record<string, any> = {}
    for (const [gameId, runtimeGameData] of runningGamesMap) {
      const gameData = {
        id: String(runtimeGameData.id),
        pid: Number(runtimeGameData.pid),
        windowTitles: Array.isArray(runtimeGameData.windowTitles)
          ? runtimeGameData.windowTitles.map((title: string) => String(title)).filter((title: string) => title)
          : [],
        gameName: runtimeGameData.gameName ? String(runtimeGameData.gameName) : null,
        startTime: Number(runtimeGameData.startTime)
      }
      runningGamesInfo[String(gameId)] = JSON.parse(JSON.stringify(gameData))
    }
    return runningGamesInfo
  }

  /**
   * 截图功能
   */
  async function takeScreenshot() {
    if (ownerDisposed) return
    console.log('[useGameScreenshot] takeScreenshot 被调用')
    // 防止重复截图
    const now = Date.now()
    if (isScreenshotInProgress.value || (now - lastScreenshotTime.value < 1000)) {
      console.log('[useGameScreenshot] 截图请求被忽略：正在截图或距离上次截图时间太短')
      return
    }

    isScreenshotInProgress.value = true
    lastScreenshotTime.value = now

    console.log('开始截图，时间戳:', now)

    try {
      // 获取运行中的游戏信息
      const runningGamesMap = getRunningGames()
      const runningGamesInfo = serializeRunningGames(runningGamesMap)

      // 获取截图设置
      if (ownerDisposed) return
      const settings = await getScreenshotSettings()
      if (ownerDisposed) return

      console.log('截图设置:', {
        runningGames: runningGamesInfo,
        screenshotLocation: settings.screenshotsPath,
        format: settings.format,
        quality: settings.quality
      })

      if (isElectronEnvironment.value && window.electronAPI && window.electronAPI.takeScreenshot) {
        // 确保截图目录存在
        try {
          if (window.electronAPI.ensureDirectory) {
            const result = await window.electronAPI.ensureDirectory(settings.screenshotsPath)
            if (ownerDisposed) return
            if (result.success) {
              console.log('截图目录已确保存在:', settings.screenshotsPath)
            } else {
              console.warn('创建截图目录失败:', result.error)
            }
          }
        } catch (error) {
          if (!ownerDisposed) console.warn('创建截图目录失败:', error)
        }

        if (ownerDisposed) return
        const result = await window.electronAPI.takeScreenshot(
          settings.screenshotsPath,
          settings.format,
          settings.quality,
          runningGamesInfo
        )
        if (ownerDisposed) return

        if (result.success) {
          console.log('截图成功:', result.filepath, '窗口:', result.windowName)

          // 播放截图音效
          playScreenshotSound()

          // 调用截图成功回调（用于更新封面图等）
          if (onScreenshotSuccess && result.gameId) {
            try {
              onScreenshotSuccess({
                gameId: result.gameId,
                filepath: result.filepath
              })
            } catch (error) {
              if (!ownerDisposed) console.warn('执行截图成功回调失败:', error)
            }
          }
          if (ownerDisposed) return

          if (settings.showNotification) {
            scheduleNotification(() => {
              const folderInfo = result.matchedGame
                ? `游戏文件夹: ${result.gameFolder}`
                : `文件夹: ${result.gameFolder}`
              notify.toast(
                'success',
                '截图成功',
                `截图已保存为: ${result.filepath}\n${folderInfo}\n窗口: ${result.windowName}`
              )
            })
          }

          // 自动打开截图文件夹
          if (settings.autoOpenFolder && isElectronEnvironment.value && window.electronAPI && window.electronAPI.openFolder) {
            try {
              await window.electronAPI.openFolder(result.filepath)
            } catch (error) {
              if (!ownerDisposed) console.error('打开文件夹失败:', error)
            }
          }
        } else {
          console.error('截图失败:', result.error)
          if (settings.showNotification) {
            scheduleNotification(() => {
              notify.toast('error', '截图失败', result.error)
            })
          }
        }
      } else {
        console.log('Electron API不可用，无法截图')
        if (settings.showNotification) {
          scheduleNotification(() => {
            notify.toast('error', '截图失败', '当前环境不支持截图功能')
          })
        }
      }
    } catch (error: any) {
      if (ownerDisposed) return
      console.error('截图过程中发生错误:', error)
      const settings = await getScreenshotSettings()
      if (ownerDisposed) return
      if (settings.showNotification) {
        scheduleNotification(() => {
          notify.toast('error', '截图失败', error.message)
        })
      }
    } finally {
      isScreenshotInProgress.value = false
    }
  }

  /**
   * 从资源对象中取原始值（兼容 ResourceField 与普通值）
   */
  function getPrimitive(value: any): string | undefined {
    if (value == null) return undefined
    if (typeof value === 'object' && value !== null && 'value' in value) return value.value
    return String(value)
  }

  /**
   * 打开游戏截图文件夹
   */
  async function openGameScreenshotFolder(game: { id?: string | { value?: string }; name: string | { value?: string }; executablePath?: string }) {
    try {
      const gameId = getPrimitive(game.id)
      const gameName = getPrimitive(game.name) ?? (typeof game.name === 'string' ? game.name : '')
      if (!gameId) {
        throw new Error('游戏ID不存在，无法打开截图文件夹')
      }

      // 使用公共函数获取截图文件夹路径
      const gameScreenshotPath = await getGameScreenshotFolderPath(gameId, gameName, isElectronEnvironment.value)

      console.log('尝试打开游戏截图文件夹:', gameScreenshotPath)

      if (isElectronEnvironment.value && window.electronAPI && window.electronAPI.openFolder) {
        // 确保目录存在
        try {
          if (window.electronAPI.ensureDirectory) {
            const ensureResult = await window.electronAPI.ensureDirectory(gameScreenshotPath)
            if (ensureResult.success) {
              console.log('游戏截图目录已确保存在:', gameScreenshotPath)
            }
          }
        } catch (error) {
          console.warn('创建游戏截图目录失败:', error)
        }

        const result = await window.electronAPI.openFolder(gameScreenshotPath)
        if (result.success) {
          console.log('游戏截图文件夹已打开:', gameScreenshotPath)
          notify.native('文件夹已打开', `已打开 ${gameName} 的截图文件夹`)
        } else {
          console.error('打开游戏截图文件夹失败:', result.error)
          alert(`打开截图文件夹失败: ${result.error}`)
        }
      } else {
        alert(`${gameName} 的截图文件夹路径:\n${gameScreenshotPath}\n\n在浏览器环境中无法直接打开文件夹，请手动导航到该路径`)
      }
    } catch (error: any) {
      console.error('打开游戏截图文件夹失败:', error)
      alert(`打开截图文件夹失败: ${error.message}`)
    }
  }

  /**
   * 初始化全局快捷键
   */
  async function initializeGlobalShortcut() {
    try {
      const settings = await getScreenshotSettings()
      const screenshotKey = settings.screenshotKey

      console.log('[useGameScreenshot] 初始化全局快捷键, key:', screenshotKey, ', isElectron:', isElectronEnvironment.value, ', hasUpdateAPI:', !!(window.electronAPI && window.electronAPI.updateGlobalShortcut))

      if (isElectronEnvironment.value && window.electronAPI && window.electronAPI.updateGlobalShortcut) {
        const result = await window.electronAPI.updateGlobalShortcut(screenshotKey)
        console.log('[useGameScreenshot] updateGlobalShortcut 结果:', result)
        if (result.success) {
          console.log('[useGameScreenshot] 全局快捷键注册成功:', result.key)
        } else {
          console.error('[useGameScreenshot] 全局快捷键注册失败:', result.error)
        }
      } else {
        console.warn('[useGameScreenshot] 未调用 updateGlobalShortcut（非 Electron 或 API 不可用）')
      }
    } catch (error) {
      console.error('[useGameScreenshot] 初始化全局快捷键失败:', error)
    }
  }

  /**
   * 清理全局截图事件监听器
   */
  function cleanupGlobalScreenshotListener() {
    if (isElectronEnvironment.value && window.electronAPI) {
      if (window.electronAPI.removeGlobalScreenshotListener) {
        window.electronAPI.removeGlobalScreenshotListener()
        console.log('清理全局截图事件监听器')
      } else if (window.electronAPI.removeAllListeners) {
        window.electronAPI.removeAllListeners('global-screenshot-trigger')
        console.log('清理所有全局截图事件监听器')
      }
    }
  }

  return {
    isScreenshotInProgress,
    lastScreenshotTime,
    takeScreenshot,
    playScreenshotSound,
    openGameScreenshotFolder,
    initializeGlobalShortcut,
    cleanupGlobalScreenshotListener
  }
}

