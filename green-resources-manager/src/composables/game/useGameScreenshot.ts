import { playInterfaceCue } from '../../utils/interfaceCues'
import { getCurrentScope, onScopeDispose, ref, type Ref } from 'vue'
import saveManager from '../../utils/SaveManager.ts'
import notify from '../../utils/NotificationService.ts'

export function configuredScreenshotDirectory(settings: { screenshotLocation?: unknown; screenshotsPath?: unknown } | null | undefined) {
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
  getRunningGames: () => Map<string, any>,
  onScreenshotSuccess?: (result: { gameId?: string; filepath: string }) => void
) {
  const isScreenshotInProgress = ref(false)
  const lastScreenshotTime = ref(0)
  let ownerDisposed = false
  const notificationTimers = new Set<ReturnType<typeof setTimeout>>()

  function runBestEffort(action: () => unknown) {
    try {
      const result = action() as any
      if (result && typeof result.then === 'function') {
        void Promise.resolve(result).catch(() => undefined)
      }
    } catch {
      // Sound, callbacks, and notifications must not delay or fail capture.
    }
  }

  function scheduleNotification(callback: () => void) {
    if (ownerDisposed) return

    let timer: ReturnType<typeof setTimeout>
    timer = setTimeout(() => {
      notificationTimers.delete(timer)
      if (ownerDisposed) return
      runBestEffort(callback)
    }, 100)
    notificationTimers.add(timer)
  }

  function clearNotificationTimers() {
    for (const timer of notificationTimers) clearTimeout(timer)
    notificationTimers.clear()
  }

  function disposeScreenshotOwner() {
    if (ownerDisposed) return
    ownerDisposed = true
    clearNotificationTimers()
  }

  if (getCurrentScope()) onScopeDispose(disposeScreenshotOwner)

  function getNativeApi() {
    return typeof window === 'undefined' ? undefined : window.electronAPI
  }

  function showAlert(message: string) {
    runBestEffort(() => alert(message))
  }

  /**
   * 播放截图音效
   */
  function playScreenshotSound() {
    if (ownerDisposed) return
    runBestEffort(() => playInterfaceCue('screenshot'))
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
      const id = String(gameId)
      runningGamesInfo[id] = {
        id,
        pid: Number(runtimeGameData?.pid),
        windowTitles: Array.isArray(runtimeGameData?.windowTitles)
          ? runtimeGameData.windowTitles.map((title: unknown) => String(title)).filter((title: string) => title.length > 0)
          : [],
        gameName: runtimeGameData?.gameName ? String(runtimeGameData.gameName) : null,
        startTime: Number(runtimeGameData?.startTime),
      }
    }
    return JSON.parse(JSON.stringify(runningGamesInfo))
  }

  async function reportScreenshotFailure(error: unknown, knownSettings?: { showNotification: boolean }) {
    if (ownerDisposed) return
    let settings = knownSettings
    if (!settings) {
      try {
        settings = await getScreenshotSettings()
      } catch {
        if (ownerDisposed) return
      }
    }
    if (ownerDisposed || settings?.showNotification === false) return
    const message = error instanceof Error ? error.message : String(error ?? '截图失败')
    scheduleNotification(() => notify.toast('error', '截图失败', message))
  }

  /**
   * 截图功能
   */
  async function takeScreenshot() {
    if (ownerDisposed || isScreenshotInProgress.value) return
    const now = Date.now()
    if (now - lastScreenshotTime.value < 1000) return

    isScreenshotInProgress.value = true
    lastScreenshotTime.value = now

    let settings: Awaited<ReturnType<typeof getScreenshotSettings>> | undefined
    try {
      settings = await getScreenshotSettings()
      if (ownerDisposed) return

      const native = isElectronEnvironment.value ? getNativeApi() : undefined
      if (!native?.takeScreenshot) {
        if (settings.showNotification) {
          scheduleNotification(() => notify.toast('error', '截图失败', '当前环境不支持截图功能'))
        }
        return
      }

      if (native.ensureDirectory) {
        try {
          await native.ensureDirectory(settings.screenshotsPath)
        } catch {
          if (ownerDisposed) return
        }
        if (ownerDisposed) return
      }

      const runningGamesInfo = serializeRunningGames(getRunningGames())
      if (ownerDisposed) return
      const result = await native.takeScreenshot(
        settings.screenshotsPath,
        settings.format,
        settings.quality,
        runningGamesInfo
      )
      if (ownerDisposed) return

      if (result.success) {
        const filepath = result.filepath ?? ''
        playScreenshotSound()

        if (onScreenshotSuccess && result.gameId) {
          runBestEffort(() => onScreenshotSuccess({
            gameId: result.gameId ?? undefined,
            filepath,
          }))
        }
        if (ownerDisposed) return

        if (settings.showNotification) {
          const folderLabel = result.matchedGame ? '游戏文件夹: ' : '文件夹: '
          scheduleNotification(() => notify.toast(
            'success',
            '截图成功',
            '截图已保存为: ' + filepath
              + '\n' + folderLabel + (result.gameFolder ?? '')
              + '\n窗口: ' + (result.windowName ?? '')
          ))
        }

        if (settings.autoOpenFolder && !ownerDisposed && native.openFolder) {
          try {
            await native.openFolder(filepath)
            if (ownerDisposed) return
          } catch {
            if (ownerDisposed) return
          }
        }
      } else if (settings.showNotification) {
        const message = result.error ?? '截图失败'
        scheduleNotification(() => notify.toast('error', '截图失败', message))
      }
    } catch (error) {
      if (ownerDisposed) return
      try {
        await reportScreenshotFailure(error, settings)
      } catch {
        // A secondary settings or feedback failure must not escape this action.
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
    const primitive = typeof value === 'object' && 'value' in value ? value.value : value
    return primitive == null ? undefined : String(primitive)
  }

  /**
   * 打开游戏截图文件夹
   */
  async function openGameScreenshotFolder(game: any) {
    if (ownerDisposed) return
    const gameId = getPrimitive(game?.id)
    const gameName = getPrimitive(game?.name) ?? ''
    if (!gameId) {
      showAlert('游戏ID不存在，无法打开截图文件夹')
      return
    }

    try {
      const gameScreenshotPath = await getGameScreenshotFolderPath(
        gameId,
        gameName,
        isElectronEnvironment.value
      )
      if (ownerDisposed) return

      const native = isElectronEnvironment.value ? getNativeApi() : undefined
      if (!native?.openFolder) {
        if (ownerDisposed) return
        showAlert(
          gameName
            ? gameName + ' 的截图文件夹路径:\n' + gameScreenshotPath + '\n\n在浏览器环境中无法直接打开文件夹，请手动导航到该路径'
            : '截图文件夹路径:\n' + gameScreenshotPath + '\n\n在浏览器环境中无法直接打开文件夹，请手动导航到该路径'
        )
        return
      }

      if (native.ensureDirectory) {
        try {
          await native.ensureDirectory(gameScreenshotPath)
        } catch {
          if (ownerDisposed) return
        }
        if (ownerDisposed) return
      }

      const result = await native.openFolder(gameScreenshotPath)
      if (ownerDisposed) return
      if (result.success) {
        runBestEffort(() => notify.native('文件夹已打开', '已打开 ' + gameName + ' 的截图文件夹'))
      } else {
        showAlert('打开截图文件夹失败: ' + (result.error ?? '未知错误'))
      }
    } catch (error) {
      if (ownerDisposed) return
      showAlert('打开截图文件夹失败: ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  /**
   * 初始化全局快捷键
   */
  async function initializeGlobalShortcut() {
    if (ownerDisposed) return
    try {
      const settings = await getScreenshotSettings()
      if (ownerDisposed) return

      const native = isElectronEnvironment.value ? getNativeApi() : undefined
      if (native?.updateGlobalShortcut) {
        await native.updateGlobalShortcut(settings.screenshotKey)
        if (ownerDisposed) return
      }
    } catch {
      if (ownerDisposed) return
    }
  }

  /**
   * 清理全局截图事件监听器
   */
  function cleanupGlobalScreenshotListener() {
    clearNotificationTimers()
    if (ownerDisposed || !isElectronEnvironment.value) return
    const native = getNativeApi()
    if (native?.removeGlobalScreenshotListener) {
      runBestEffort(() => native.removeGlobalScreenshotListener())
    } else if (native?.removeAllListeners) {
      runBestEffort(() => native.removeAllListeners('global-screenshot-trigger'))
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
