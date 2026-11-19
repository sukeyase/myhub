const { secureHandle } = require('../utils/ipc-gate')

function registerLanMobileIpcHandlers(ipcMain, host, canStart) {
  const options = { allowedRoles: ['main'], deny: () => ({ ok: false, error: 'UNAUTHORIZED' }) }
  const handle = (channel, operation) => secureHandle(ipcMain, channel, async (_event, input) => {
    try {
      return await operation(input)
    } catch {
      return { ok: false, error: 'LAN_UNAVAILABLE' }
    }
  }, options)

  const whileAvailable = operation => input => canStart()
    ? operation(input)
    : { ok: false, error: 'LAN_BUSY' }

  handle('lan-mobile:status', host.status)
  handle('lan-mobile:start', whileAvailable(host.start))
  handle('lan-mobile:stop', host.stop)
  handle('lan-mobile:renew-code', whileAvailable(host.renewCode))
}

module.exports = { registerLanMobileIpcHandlers }
