const { secureHandle } = require('../utils/ipc-gate')

const STATUS_CHANNEL = 'backgroundProvider:getStatus'

/**
 * Register the read-only placeholder for a future external background provider.
 * This endpoint reports reserved capability only; it never probes or starts an engine.
 * @param {{ handle: (channel: string, handler: (...args: any[]) => any) => void }} ipcMain
 */
function registerIpcHandlers(ipcMain) {
  secureHandle(ipcMain, STATUS_CHANNEL, () => ({
    ok: true,
    provider: 'wallpaper-engine',
    phase: 'reserved',
    enabled: false,
    fallback: 'static',
    capabilities: {
      launch: false,
      embed: false,
    },
  }), { allowedRoles: ['main'] })
}

module.exports = { registerIpcHandlers }
