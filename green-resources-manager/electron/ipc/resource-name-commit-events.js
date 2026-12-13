function publishResourceNameChanged(payload) {
  const { BrowserWindow } = require('electron')
  for (const window of BrowserWindow.getAllWindows()) {
    try {
      if (!window.isDestroyed()) window.webContents.send('resource-name-changed', payload)
    } catch (_) { /* Keep notifying other windows after a close race. */ }
  }
}

module.exports = { publishResourceNameChanged }
