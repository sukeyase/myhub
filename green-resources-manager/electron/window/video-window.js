/**
 * ============================================================================
 * 视频播放窗口管理模块 (Video Window Manager)
 * ============================================================================
 *
 * 功能说明：
 * 本模块负责创建和管理独立的视频播放窗口，用于在应用中播放视频文件。
 * 支持多种视频格式，包含完整的视频播放器功能。
 *
 * Round 5B-Fix 4 修复：
 *  1. 导航授权：用统一的 file URL → Windows 绝对路径解析（去 query/hash 后
 *     fileURLToPath 归一化），比较规范化 Windows 绝对路径，而不是 URL 字符串
 *     （此前 `file:///C:/...` 与 `C:/...` 直接小写比较永远不相等，视频页无法加载）。
 *  2. 生命周期：创建后立即捕获 trustedContents 原始引用；closed/destroyed/
 *     loadURL 失败统一走幂等 cleanup；不再在窗口销毁后读取 webContents。
 *  3. 图标路径：开发/生产分别解析真实图标，文件不存在时安全降级（不传 icon）。
 * ============================================================================
 */

const { BrowserWindow, app } = require('electron')
const { secureHandle } = require('../utils/ipc-gate')
const { normalizeFileUrlToWindowsPath } = require('../utils/validate-sender-frame')
const { pathToFileURL } = require('url')
const path = require('path')
const fs = require('fs')

// 持有视频窗口的全局引用，防止被垃圾回收
const videoWindows = []

/**
 * Round 5B-Fix 5：对 renderer 返回的未知错误脱敏——绝不返回本地绝对路径 / 内部异常信息。
 * 已知受控错误（文案不含路径）原样返回，其余一律替换为稳定公开文案。
 * @param {unknown} msg
 * @returns {string}
 */
function sanitizeVideoError(msg) {
  if (typeof msg === 'string' && msg.length > 0) {
    // 只拦截真实泄露：盘符绝对路径 / UNC / 设备路径 / 堆栈帧 / URL scheme /
    // 分隔符路径（含扩展名的 / 或 \ 分隔路径段）。
    // 受控文案（如“找不到 video-player.html 文件”）不含以上特征，原样透传。
    if (
      !/[A-Za-z]:[\\/]/.test(msg) &&
      !/\\\\/.test(msg) &&
      !/\\\?\\/.test(msg) &&
      !/\n\s+at\s+/.test(msg) &&
      !/\b(?:file|data|javascript):/i.test(msg) &&
      !/[\\/][^\\/\s]*\.[A-Za-z0-9]{1,10}\b/.test(msg)
    ) {
      return msg
    }
  }
  return '视频播放器加载失败，请稍后重试'
}

/**
 * 判断导航目标是否等于精确的视频播放器页面绝对路径（Round 5B-Fix 4）。
 * 使用统一的 file URL → Windows 绝对路径归一化（去 query/hash、percent-decode、
 * path.normalize、Windows 大小写不敏感）。只允许规范化绝对路径完全相等；
 * 禁止 basename / endsWith / 目录级模糊判断。
 * @param {string} navigationUrl - will-navigate 的 navigationUrl
 * @param {string} videoPagePath - 本次真实 video-player.html 绝对路径
 * @returns {boolean}
 */
function isAllowedVideoNavigation(navigationUrl, videoPagePath) {
  if (typeof videoPagePath !== 'string' || videoPagePath.length === 0) return false
  const nav = normalizeFileUrlToWindowsPath(navigationUrl)
  if (nav === null) return false
  const target = path.normalize(videoPagePath).toLowerCase()
  return nav === target
}

/**
 * Round 5B-Fix 6：用 pathToFileURL 构造规范的 video-player.html file URL，
 * 再经 URL.searchParams 设置 path/title（禁止手工拼接 `file://${path}`）。
 * 返回规范 `file:///C:/...` 形式，能正确处理中文/空格/#/? 等字符。
 * @param {string} videoPlayerHtmlPath - 视频页面绝对路径
 * @param {string} filePath - 视频文件路径（进入 query 参数）
 * @param {string} [title]
 * @returns {string}
 */
function buildVideoPageUrl(videoPlayerHtmlPath, filePath, title) {
  const u = pathToFileURL(videoPlayerHtmlPath)
  u.searchParams.set('path', filePath)
  u.searchParams.set('title', title || '视频播放器')
  return u.toString()
}

/**
 * 解析视频窗口图标路径（开发/生产）。
 * - 开发：public/butter-icon.ico（真实存在）。
 * - 生产：优先 dist/发布目录内的图标；不存在时回退 public/butter-icon.ico。
 * - 文件不存在时返回空字符串（调用方不传 icon，安全降级）。
 * @param {boolean} isDev
 * @param {string} appPath
 * @returns {string}
 */
function resolveVideoIconPath(isDev, appPath) {
  const candidates = isDev
    ? [path.join(appPath, 'public', 'butter-icon.ico')]
    : [
        path.join(appPath, 'dist', 'public', 'butter-icon.ico'),
        path.join(appPath, 'public', 'butter-icon.ico'),
        path.join(appPath, 'butter-icon.ico'),
      ]
  return candidates.find(p => fs.existsSync(p)) || ''
}

/**
 * 打开视频播放窗口
 * @param {string} filePath - 视频文件路径
 * @param {Object} options - 窗口选项
 * @param {boolean} isDev - 是否为开发环境
 * @returns {Promise<Object>} 结果对象
 */
async function openVideoWindow(filePath, options = {}, isDev = false) {
  let videoWindow = null
  let trustedContents = null
  let cleaned = false

  // Round 5B-Fix 5：幂等 cleanup —— 只执行一次；注销使用登记时的原始 webContents 对象引用
  // （绝不传 {id} 临时对象、绝不读取已销毁窗口）；loadURL 失败时销毁仍存活的失败窗口。
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    const idx = videoWindows.indexOf(videoWindow)
    if (idx > -1) videoWindows.splice(idx, 1)
    if (trustedContents) {
      const { unregisterTrustedWebContents } = require('../utils/trusted-webcontents')
      unregisterTrustedWebContents(trustedContents)
      trustedContents = null
    }
    // 失败路径：销毁仍存活的失败窗口（正常 closed/destroyed 时窗口已销毁，此分支不触发）
    if (videoWindow && !videoWindow.isDestroyed()) {
      try { videoWindow.destroy() } catch (_) { /* 忽略 */ }
    }
  }

  try {
    if (!filePath) {
      return { success: false, error: '无效的视频文件路径' }
    }
    if (!fs.existsSync(filePath)) {
      return { success: false, error: '视频文件不存在' }
    }

    const appPath = app.getAppPath()

    // 确定 video-player.html 路径
    let videoPlayerHtmlPath
    if (isDev) {
      const sourcePath = path.join(__dirname, '..', '..', 'public', 'html', 'video-player.html')
      videoPlayerHtmlPath = fs.existsSync(sourcePath) ? sourcePath : path.join(__dirname, '../../html/video-player.html')
    } else {
      const possiblePaths = [
        path.join(appPath, 'dist', 'html', 'video-player.html'),
        path.join(appPath, 'html', 'video-player.html'),
        path.join(__dirname, '../../html/video-player.html'),
      ]
      videoPlayerHtmlPath = possiblePaths.find(p => fs.existsSync(p))
      if (!videoPlayerHtmlPath) {
        return { success: false, error: '找不到 video-player.html 文件' }
      }
    }

    // 图标路径（文件不存在时为空 → 不传 icon，安全降级）
    const iconPath = resolveVideoIconPath(isDev, appPath)
    const winOptions = {
      width: options.width || 1200,
      height: options.height || 800,
      minWidth: 800,
      minHeight: 600,
      title: options.title || '视频播放器',
      resizable: options.resizable !== false,
      minimizable: options.minimizable !== false,
      maximizable: options.maximizable !== false,
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        enableRemoteModule: false,
        webSecurity: true,
        preload: path.join(__dirname, '..', 'preload', 'video-preload.js'),
      },
      show: true,
    }
    if (iconPath) winOptions.icon = iconPath
    videoWindow = new BrowserWindow(winOptions)

    // Round 5B-Fix 7：页面路径由主进程在窗口创建时确定，并**绑定到本窗口的登记条目**
    // （避免全局角色→路径被后创建窗口覆盖 / TOCTOU）
    trustedContents = videoWindow.webContents
    const { registerTrustedWebContents } = require('../utils/trusted-webcontents')
    registerTrustedWebContents(trustedContents, 'video', { type: 'video', path: videoPlayerHtmlPath })

    videoWindows.push(videoWindow)

    // 导航授权：仅允许精确等于本次真实 video-player.html 的规范化 Windows 绝对路径
    videoWindow.webContents.on('will-navigate', (event, navigationUrl) => {
      if (!isAllowedVideoNavigation(navigationUrl, videoPlayerHtmlPath)) {
        console.warn('[video-window] 阻止导航到非视频播放器页面:', navigationUrl)
        event.preventDefault()
      }
    })
    videoWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    // 生命周期：closed / destroyed / loadURL 失败都走幂等 cleanup
    videoWindow.on('closed', cleanup)
    videoWindow.on('destroyed', cleanup)

    // Round 5B-Fix 6：pathToFileURL + searchParams 构造规范 file:/// URL
    const url = buildVideoPageUrl(videoPlayerHtmlPath, filePath, options.title)

    try {
      await videoWindow.loadURL(url)
    } catch (err) {
      console.error('[video-window] loadURL 失败，清理窗口')
      cleanup()
      return { success: false, error: sanitizeVideoError(err && err.message) }
    }

    return { success: true }
  } catch (error) {
    cleanup()
    console.error('[video-window] 打开视频播放窗口失败')
    return { success: false, error: sanitizeVideoError(error && error.message) }
  }
}

/**
 * 获取所有视频窗口
 * @returns {BrowserWindow[]} 视频窗口数组
 */
function getAllVideoWindows() {
  return videoWindows.filter(w => w && !w.isDestroyed())
}

/**
 * 注册视频窗口相关的 IPC 处理器
 * @param {IpcMain} ipcMain - Electron IPC Main 对象
 * @param {boolean} isDev - 是否为开发环境
 */
function registerIpcHandlers(ipcMain, isDev = false) {
  // Round 5B-Fix 5：open-video-window 是“创建入口”，只允许 main / folder 角色调用
  // （普通主窗口或文件夹窗口打开视频播放器；video 窗口自身不需要再开新窗口，pet 角色拒绝）
  secureHandle(ipcMain, 'open-video-window', async (event, filePath, options = {}) => {
    return await openVideoWindow(filePath, options, isDev)
  }, { allowedRoles: ['main', 'folder'] })
}

module.exports = {
  openVideoWindow,
  getAllVideoWindows,
  registerIpcHandlers,
  isAllowedVideoNavigation,
  resolveVideoIconPath,
  sanitizeVideoError,
  buildVideoPageUrl,
}
