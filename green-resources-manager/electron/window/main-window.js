/**
 * ============================================================================
 * 主窗口管理模块 (Main Window Manager)
 * ============================================================================
 * 
 * 功能说明：
 * 本模块负责管理应用的主窗口（应用主界面），包括窗口的创建、生命周期管理、
 * 窗口状态控制以及与系统托盘的集成。
 * 
 * 主要功能：
 * 1. 创建和管理应用主窗口（单例模式）
 * 2. 根据环境加载内容（开发环境加载 Vite 服务器，生产环境加载构建文件）
 * 3. 处理窗口事件（关闭、最小化、大小变化）
 * 4. 支持最小化到托盘功能
 * 5. 窗口状态控制（最小化、最大化、关闭）
 * 6. 注册窗口相关的 IPC 处理器
 * 
 * 导出的函数：
 * - createMainWindow()         创建主窗口
 * - getMainWindow()            获取主窗口实例
 * - showAndFocusMainWindow()   显示并聚焦主窗口（用于单实例处理）
 * - registerIpcHandlers()      注册窗口相关的 IPC 处理器
 * 
 * IPC 处理器：
 * - minimize-window             最小化窗口
 * - maximize-window             最大化/还原窗口
 * - close-window                关闭窗口
 * 
 * ============================================================================
 */

const { BrowserWindow, app } = require('electron')
const { secureHandle } = require('../utils/ipc-gate')
const path = require('path')
const { resolvePreloadPath } = require('../utils/resolve-preload-path')
const { isPageAllowedForRole } = require('../utils/validate-sender-frame')
const smokeHooks = require('../smoke/smoke-hooks')

// 主窗口实例
let mainWindow = null
let applicationExit = null

function setApplicationExitCoordinator(coordinator) {
  applicationExit = coordinator
}

/**
 * 创建主窗口
 * @param {boolean} isDev - 是否为开发环境
 * @param {Function} getMinimizeToTrayEnabled - 获取最小化到托盘功能状态
 * @param {Function} getSystemTray - 获取系统托盘实例的函数
 * @param {Function} displayBalloon - 显示托盘通知的函数
 * @returns {BrowserWindow} 主窗口实例
 */
function createMainWindow(isDev, getMinimizeToTrayEnabled, getSystemTray, displayBalloon) {
  // 如果窗口已存在，直接返回
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow
  }

  // 获取应用路径（在打包后也能正确工作）
  const appPath = app.getAppPath()
  // Round 5B-Fix 3：真实 dist/index.html 的规范化绝对路径（生产导航唯一白名单）
  const indexPath = path.join(appPath, 'dist', 'index.html')

  // 使用共享 preload 路径解析器（第11阶段）
  const preloadPath = resolvePreloadPath(isDev)
  console.log('主窗口 preload 路径:', preloadPath)
  
  // 创建浏览器窗口
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      enableRemoteModule: false,
      // preload 路径：使用确定的路径
      preload: preloadPath,
      // Round 5B-Fix 3：恢复 webSecurity:true（应用为 file:// 或 dev origin 同源，无需关闭）
      webSecurity: true
    },
    // 图标路径：开发环境用相对路径，生产环境用 appPath
    icon: isDev
       ? path.join(__dirname, '../../public/app-icon.ico')
       : path.join(appPath, 'public', 'app-icon.ico'), // ✅ 使用 appPath 而不是 __dirname
    titleBarStyle: 'default',
    autoHideMenuBar: true, // 自动隐藏菜单栏（Windows/Linux 上可通过 Alt 键显示）
    show: false // 先不显示，等加载完成后再显示
  })

  // 第21阶段 Round 1 修复：登记主窗口 webContents 为可信 IPC sender
  // （themePackages:* 等严格 IPC 的身份校验；窗口关闭时注销）
  const { registerTrustedWebContents } = require('../utils/trusted-webcontents')
  // Round 21A：窗口销毁后 mainWindow.webContents 会抛 "Object has been destroyed"，
  // 因此在这里捕获 webContents 原始对象引用；关闭时按原始引用注销（Round 5B-Fix 5：
  // 禁止传 { id } 临时对象，必须与登记时同一对象身份），避免访问已销毁对象。
  // Round 5B-Fix 7：登记携带该窗口绑定的页面策略（main → 应用主入口）
  const mainWindowTrustedContents = mainWindow.webContents
  const mainWindowWebContentsId = mainWindowTrustedContents.id
  registerTrustedWebContents(mainWindowTrustedContents, 'main', { type: 'main' })

  // Round 21A：冒烟测试标记 —— 窗口已创建
  smokeHooks.emit('window-created', { id: mainWindowWebContentsId })

  // Round 21A：冒烟测试标记 —— 页面加载失败 / 渲染进程异常 / 渲染进程 console 错误
  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    smokeHooks.emit('page-load-failed', { errorCode, errorDescription, url: validatedURL })
  })
  mainWindow.webContents.on('render-process-gone', (event, details) => {
    smokeHooks.emit('renderer-gone', { reason: details && details.reason, exitCode: details && details.exitCode })
  })
  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    // Electron 各版本 level 可能是字符串 'error' 或数字 3，二者都视为错误
    if (level === 'error' || level === 3) {
      smokeHooks.emit('renderer-console-error', { message, line, sourceId })
    }
  })

  // ==========================================================================
  // Round 5B-Fix 2 / Fix 3 / Fix 7：主窗口导航边界 —— 复用统一页面授权规则
  // ==========================================================================
  // dev 只允许应用主入口 shell（/ 或 /index.html，拒绝 /pet.html、/@fs、/src、
  // /node_modules 等 Vite 内部路径）；prod 只允许真实 dist/index.html。
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isPageAllowedForRole(navigationUrl, 'main')) {
      console.warn('[main-window] 阻止导航到外部页面:', navigationUrl)
      event.preventDefault()
    }
  })
  // 默认拒绝新窗口（外部网站必须经主进程受控 shell.openExternal 打开）
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // 加载应用
  console.log('当前环境:', isDev ? '开发环境' : '生产环境')
  
  if (isDev) {
    // 开发环境：加载Vite开发服务器
    console.log('正在加载: http://localhost:5173')
    mainWindow.loadURL('http://localhost:5173').catch(err => {
      console.error('加载失败:', err)
      // 如果Vite服务器还没启动，等待一下再重试
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadURL('http://localhost:5173').catch(console.error)
        }
      }, 2000)
    })
  } else {
    // ============================================================================
    // 生产环境：加载构建后的文件
    // ============================================================================
    // 
    // 【修复后的正确代码】
    // ✅ 使用 appPath 构建路径，确保在打包后也能正确找到文件
    //（indexPath 已在 createMainWindow 顶部计算，供 will-navigate 精确白名单复用）
    console.log('应用路径:', appPath)
    console.log('正在加载文件:', indexPath)
    
    // 检查文件是否存在（用于调试和错误提示）
    const fs = require('fs')
    if (!fs.existsSync(indexPath)) {
      console.error('错误: 找不到 index.html 文件:', indexPath)
      // 尝试备用路径（相对于当前文件位置，仅作为最后的备用方案）
      // ⚠️ 注意：这个备用路径在打包后通常不会工作，但保留用于调试
      const altPath = path.join(__dirname, '../../dist/index.html')
      console.log('尝试备用路径:', altPath)
      if (fs.existsSync(altPath)) {
        mainWindow.loadFile(altPath)
      } else {
        console.error('错误: 备用路径也不存在')
        // 即使文件不存在也尝试加载，让 Electron 显示错误信息
        mainWindow.loadFile(indexPath).catch(err => {
          console.error('加载文件失败:', err)
        })
      }
    } else {
      // ✅ 文件存在，正常加载
      mainWindow.loadFile(indexPath)
    }
  }

  // 窗口准备好后显示
  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show()
      
      // 开发环境下自动打开开发者工具
      if (isDev) {
        mainWindow.webContents.openDevTools()
      }
    }
  })
  
  // 检查 electronAPI 是否已加载（用于调试 + Round 21A 冒烟标记）
  mainWindow.webContents.once('did-finish-load', () => {
    // 在页面加载完成后，检查 electronAPI 是否可用，并把结果返回给主进程
    mainWindow.webContents.executeJavaScript(`
      (() => {
        const hasElectronAPI = typeof window.electronAPI !== 'undefined'
        const keys = hasElectronAPI ? Object.keys(window.electronAPI) : []
        console.log('🔍 检查 electronAPI 是否可用:', {
          hasElectronAPI,
          electronAPIKeys: keys,
          hasSetSaveDataDirectory: hasElectronAPI && typeof window.electronAPI.setSaveDataDirectory !== 'undefined'
        })
        return { hasElectronAPI, keys }
      })()
    `).then((result) => {
      if (!result) return
      const preloadPresent = result.hasElectronAPI === true
      smokeHooks.emit('page-loaded', {
        url: mainWindow.webContents.getURL(),
        preloadPresent,
        apiKeys: result.keys,
      })
      // Round 21A：冒烟测试 —— 页面加载成功后延迟正常退出，验证完整退出链路。
      // 仅普通 GRM_SMOKE_TEST=1 生效；明确 owned 长验收模式由现有 root
      // ownership resolver 放行后保持打开，正常启动不受影响。
      if (smokeHooks.isSmokeTest() && !smokeHooks.shouldHoldOpenForAcceptance()) {
        setTimeout(() => {
          const { app: electronApp } = require('electron')
          if (electronApp) electronApp.quit()
        }, 800)
      }
    }).catch(err => {
      console.error('检查 electronAPI 失败:', err)
      smokeHooks.emit('page-loaded', { url: mainWindow.webContents.getURL(), preloadPresent: false, apiKeys: [], error: String(err && err.message || err) })
    })
  })

  // 仅将未取消的公开 app 退出事件视为 app.quit() 意图，区分普通窗口关闭。
  // 旧 smoke fixture 的 app 不提供 EventEmitter 接口，保持该边界兼容。
  let appQuitRequested = false
  const onBeforeQuit = (event) => {
    appQuitRequested = !event || !event.defaultPrevented
  }
  const supportsAppQuitLifecycle = typeof app.on === 'function' && typeof app.removeListener === 'function'
  if (supportsAppQuitLifecycle) {
    app.on('before-quit', onBeforeQuit)
  }

  // 当窗口被关闭时触发
  mainWindow.on('closed', () => {
    if (supportsAppQuitLifecycle) {
      app.removeListener('before-quit', onBeforeQuit)
    }
    appQuitRequested = false

    // 第21阶段 Round 1 修复：窗口销毁 → 注销可信身份（立即失去 IPC 权限）
    // Round 21A/5B-Fix 5：使用创建时捕获的原始 webContents 对象引用注销
    // （=== 身份匹配），避免访问已销毁对象、避免误删同 id 新窗口身份
    const { unregisterTrustedWebContents } = require('../utils/trusted-webcontents')
    unregisterTrustedWebContents(mainWindowTrustedContents)
    mainWindow = null
  })
  
  // 处理窗口关闭事件（支持最小化到托盘）
  mainWindow.on('close', (event) => {
    if (applicationExit?.isWindowClosePermitted(mainWindow)) return
    const minimizeToTrayEnabled = getMinimizeToTrayEnabled ? getMinimizeToTrayEnabled() : false
    const tray = getSystemTray ? getSystemTray() : null
    // Round 21A：冒烟测试模式不拦截窗口关闭，否则 app.quit() 被最小化到托盘逻辑中止，
    // 应用无法正常退出（smoke test 会超时）
    if (!appQuitRequested && minimizeToTrayEnabled && tray && !smokeHooks.isSmokeTest()) {
      // 阻止默认的关闭行为
      event.preventDefault()
      // 最小化到托盘
      mainWindow.hide()
      // 显示托盘通知
      if (displayBalloon) {
        displayBalloon({
          title: 'Green Resource Manager',
          content: '应用已最小化到系统托盘'
        })
      }
      return
    }
    // Preserve the scope of a main-window close; other windows remain independent.
    if (!appQuitRequested && applicationExit) applicationExit.beforeWindowClose(event)
  })
  
  // 处理窗口最小化事件 - 正常最小化到任务栏，不干预
  mainWindow.on('minimize', (event) => {
    // 允许正常的最小化行为，不干预
    // console.log('窗口已最小化到任务栏')
  })

  // 处理窗口大小变化
  mainWindow.on('resize', () => {
    // 可以在这里添加窗口大小变化的处理逻辑
  })

  return mainWindow
}

/**
 * 获取主窗口实例
 * @returns {BrowserWindow|null} 主窗口实例
 */
function getMainWindow() {
  return mainWindow
}

/**
 * 显示并聚焦主窗口
 */
function showAndFocusMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    // 如果窗口被最小化，恢复窗口
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    
    // 显示并聚焦窗口
    mainWindow.show()
    mainWindow.focus()
    
    // 在 Windows 上，确保窗口在最前面
    if (process.platform === 'win32') {
      mainWindow.setAlwaysOnTop(true)
      // 短暂置顶后取消，确保窗口出现在最前面
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(false)
        }
      }, 100)
    }
  }
}

/**
 * 注册主窗口相关的 IPC 处理器
 * @param {IpcMain} ipcMain - Electron IPC Main 对象
 */
function registerIpcHandlers(ipcMain) {
  // 最小化窗口
  secureHandle(ipcMain, 'minimize-window', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.minimize()
    }
  })

  // 最大化/还原窗口
  secureHandle(ipcMain, 'maximize-window', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize()
      } else {
        mainWindow.maximize()
      }
    }
  })

  // 只关闭该 IPC sender 所属且仍存活的窗口。
  secureHandle(ipcMain, 'close-window', (event) => {
    if (!event || !event.sender) return
    const ownerWindow = BrowserWindow.fromWebContents(event.sender)
    if (
      ownerWindow &&
      !ownerWindow.isDestroyed() &&
      ownerWindow.webContents === event.sender
    ) {
      ownerWindow.close()
    }
  })

  // 重新加载窗口
  secureHandle(ipcMain, 'reload-window', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.reload()
    }
  })

  // 强制重新加载窗口（忽略缓存）
  secureHandle(ipcMain, 'force-reload-window', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.reloadIgnoringCache()
    }
  })

  // 切换开发者工具
  secureHandle(ipcMain, 'toggle-dev-tools', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.toggleDevTools()
    }
  })

  // 设置全屏
  secureHandle(ipcMain, 'set-fullscreen', (event, fullscreen) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setFullScreen(fullscreen)
    }
  })

  // 切换全屏
  secureHandle(ipcMain, 'toggle-fullscreen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setFullScreen(!mainWindow.isFullScreen())
    }
  })

  // 设置缩放级别
  secureHandle(ipcMain, 'set-zoom-level', (event, zoomLevel) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setZoomLevel(zoomLevel)
    }
  })

  // 获取当前缩放级别
  secureHandle(ipcMain, 'get-zoom-level', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      return mainWindow.webContents.getZoomLevel()
    }
    return 0
  })

  // 放大
  secureHandle(ipcMain, 'zoom-in', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const currentZoom = mainWindow.webContents.getZoomLevel()
      mainWindow.webContents.setZoomLevel(currentZoom + 0.5)
    }
  })

  // 缩小
  secureHandle(ipcMain, 'zoom-out', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const currentZoom = mainWindow.webContents.getZoomLevel()
      mainWindow.webContents.setZoomLevel(currentZoom - 0.5)
    }
  })

  // 重置缩放
  secureHandle(ipcMain, 'reset-zoom', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setZoomLevel(0)
    }
  })
}

module.exports = {
  setApplicationExitCoordinator,
  createMainWindow,
  getMainWindow,
  showAndFocusMainWindow,
  registerIpcHandlers
}
