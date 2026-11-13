const { app, Menu } = require('electron')

function createMenu(getMainWindow) {
  function zoomCommand(label, accelerator, nextLevel) {
    return {
      label,
      accelerator,
      click() {
        const window = getMainWindow?.()
        if (!window || window.isDestroyed() || !window.webContents) return

        const contents = window.webContents
        const zoomLevel = nextLevel(contents)
        contents.setZoomLevel(zoomLevel)
        contents.send('app-zoom-changed', { zoomLevel })
      }
    }
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: '文件',
      submenu: [{
        label: '退出',
        accelerator: process.platform === 'darwin' ? 'Cmd+Q' : 'Ctrl+Q',
        click: () => app.quit()
      }]
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '重新加载', role: 'reload' },
        { label: '重新加载', role: 'reload', accelerator: 'F5', visible: false },
        { label: '强制重新加载', role: 'forceReload' },
        { label: '开发者工具', role: 'toggleDevTools' },
        { type: 'separator' },
        zoomCommand('实际大小', 'CmdOrCtrl+0', () => 0),
        zoomCommand('放大', 'CmdOrCtrl+=', contents => contents.getZoomLevel() + 0.1),
        zoomCommand('缩小', 'CmdOrCtrl+-', contents => contents.getZoomLevel() - 0.1),
        { type: 'separator' },
        { label: '全屏', role: 'togglefullscreen' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { label: '最小化', role: 'minimize' },
        { label: '关闭', role: 'close' }
      ]
    }
  ]))
}

module.exports = { createMenu }
