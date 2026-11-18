const { Tray, Menu, nativeImage, app } = require('electron')
const { secureHandle } = require('../utils/ipc-gate')
const path = require('node:path')

const productName = 'myhub（我的仓库）'
const iconPath = path.join(__dirname, '../../public/app-icon.png')
const trayLabels = {
  'zh-CN': ['显示主窗口', '最小化到托盘', '退出'],
  'zh-TW': ['顯示主視窗', '縮小至系統匣', '結束'],
  en: ['Show main window', 'Minimize to tray', 'Quit'],
  ja: ['メインウィンドウを表示', 'トレイに最小化', '終了'],
}

let tray = null

function getMenuLabels(locale) {
  const tags = (locale || '').toLowerCase().split('-')
  const language = tags[0]
  if (language === 'en' || language === 'ja') return trayLabels[language]
  if (language === 'zh' && tags.some(tag => ['hant', 'tw', 'hk', 'mo'].includes(tag))) {
    return trayLabels['zh-TW']
  }
  return trayLabels['zh-CN']
}

function getLiveWindow(getMainWindow) {
  const window = getMainWindow()
  return window && !window.isDestroyed() ? window : null
}

function showWindow(window) {
  if (!window) return false
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  return true
}

function hideWindow(window) {
  if (!window) return false
  window.hide()
  return true
}

function createTray(getMainWindow) {
  if (tray) return tray

  const image = nativeImage.createFromPath(iconPath)
  const icon = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image)
  try {
    const [show, hide, quit] = getMenuLabels(app.getLocale())
    icon.setToolTip(productName)
    icon.setContextMenu(Menu.buildFromTemplate([
      { id: 'show-main-window', label: show, click: () => showWindow(getLiveWindow(getMainWindow)) },
      { id: 'hide-main-window', label: hide, click: () => hideWindow(getLiveWindow(getMainWindow)) },
      { type: 'separator' },
      // Explicit quit still runs the application exit barrier.
      { id: 'quit-app', label: quit, click: () => app.quit() },
    ]))

    // Electron delivers the first click of a double-click as the same activation.
    icon.on('click', () => {
      const window = getLiveWindow(getMainWindow)
      if (!window) return
      if (window.isVisible() && !window.isMinimized()) hideWindow(window)
      else showWindow(window)
    })
  } catch (error) {
    icon.destroy()
    throw error
  }

  tray = icon
  return tray
}

function destroyTray() {
  if (!tray) return
  tray.destroy()
  tray = null
}

function getTray() {
  return tray
}

function displayBalloon({ title = productName, content = '' } = {}) {
  tray?.displayBalloon({ title: title || productName, content: content || '', icon: nativeImage.createFromPath(iconPath) })
}


function registerIpcHandlers(ipcMain, getMainWindow, getMinimizeToTrayEnabled, setMinimizeToTrayEnabled) {
  // 创建系统托盘
  secureHandle(ipcMain, 'create-tray', async () => {
    try {
      if (!tray) {
        createTray(getMainWindow)
        return { success: true, message: '系统托盘创建成功' }
      } else {
        return { success: true, message: '系统托盘已存在' }
      }
    } catch (error) {
      console.error('创建系统托盘失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 销毁系统托盘
  secureHandle(ipcMain, 'destroy-tray', async () => {
    try {
      if (tray) {
        destroyTray()
        return { success: true, message: '系统托盘已销毁' }
      } else {
        return { success: true, message: '系统托盘不存在' }
      }
    } catch (error) {
      console.error('销毁系统托盘失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 设置托盘提示文本
  secureHandle(ipcMain, 'set-tray-tooltip', async (event, tooltip) => {
    try {
      if (tray) {
        tray.setToolTip(tooltip)
        return { success: true, message: '托盘提示文本已更新' }
      } else {
        return { success: false, error: '系统托盘不存在' }
      }
    } catch (error) {
      console.error('设置托盘提示文本失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 设置托盘右键菜单
  secureHandle(ipcMain, 'set-tray-context-menu', async (event, menuTemplate) => {
    try {
      if (tray) {
        const contextMenu = Menu.buildFromTemplate(menuTemplate)
        tray.setContextMenu(contextMenu)
        return { success: true, message: '托盘右键菜单已更新' }
      } else {
        return { success: false, error: '系统托盘不存在' }
      }
    } catch (error) {
      console.error('设置托盘右键菜单失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 最小化到托盘
  secureHandle(ipcMain, 'minimize-to-tray', async () => {
    try {
      if (tray && hideWindow(getLiveWindow(getMainWindow))) {
        return { success: true, message: '已最小化到系统托盘' }
      } else {
        return { success: false, error: '主窗口或系统托盘不存在' }
      }
    } catch (error) {
      console.error('最小化到托盘失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 从托盘恢复
  secureHandle(ipcMain, 'restore-from-tray', async () => {
    try {
      if (showWindow(getLiveWindow(getMainWindow))) {
        return { success: true, message: '已从系统托盘恢复' }
      } else {
        return { success: false, error: '主窗口不存在' }
      }
    } catch (error) {
      console.error('从托盘恢复失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 设置最小化到托盘功能
  secureHandle(ipcMain, 'set-minimize-to-tray', async (event, enabled) => {
    try {
      if (setMinimizeToTrayEnabled) {
        setMinimizeToTrayEnabled(enabled)
      }
      console.log('最小化到托盘功能:', enabled ? '已启用' : '已禁用')
      return { success: true, enabled }
    } catch (error) {
      console.error('设置最小化到托盘功能失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 获取最小化到托盘功能状态
  secureHandle(ipcMain, 'get-minimize-to-tray', async () => {
    try {
      const enabled = getMinimizeToTrayEnabled ? getMinimizeToTrayEnabled() : false
      return { success: true, enabled }
    } catch (error) {
      console.error('获取最小化到托盘功能状态失败:', error)
      return { success: false, error: error.message }
    }
  })
}

module.exports = {
  createTray,
  destroyTray,
  getTray,
  displayBalloon,
  registerIpcHandlers
}
