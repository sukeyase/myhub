'use strict'

const { secureHandle } = require('../utils/ipc-gate')
const { unavailable } = require('../services/catalog-session')

function registerCatalogHandlers(ipcMain, { getMainWindow, catalog }) {
  secureHandle(ipcMain, 'catalog:tools', (event, input, ...extra) => {
    const window = getMainWindow()
    if (extra.length || !window || window.isDestroyed() || window.webContents !== event.sender ||
        !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return unavailable
    return catalog.request(event.senderFrame, input)
  }, { allowedRoles: ['main'], deny: () => unavailable })
}

module.exports = { registerCatalogHandlers }
