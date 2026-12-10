'use strict'

let configured = false

// Chromium owns the ordinary GPU configuration. These switches are explicit
// compatibility requests only, so starting the app never probes the OS or GPU.
function configureEarlyStartup(app) {
  if (configured) return
  configured = true

  const env = process.env
  const isDev = env.GRM_FORCE_PRODUCTION === '1'
    ? false
    : (env.NODE_ENV === 'development' || !app.isPackaged)
  const { protocol } = require('electron')
  const schemes = [{
    scheme: 'custom-cover',
    privileges: { standard: true, secure: true, stream: true, corsEnabled: true, supportFetchAPI: true },
  }]
  if (isDev) schemes.push({
    scheme: 'myhub-preview',
    privileges: { standard: true, secure: true },
  })
  protocol.registerSchemesAsPrivileged(schemes)

  const softwareRequested = [env.ELECTRON_DISABLE_GPU, env.GRM_DISABLE_GPU].includes('1')
  const switches = []
  if (softwareRequested) {
    app.disableHardwareAcceleration()
    switches.push(['disable-gpu'], ['disable-gpu-compositing'])
  } else {
    const backend = (env.GRM_ANGLE || '').toLowerCase()
    if (backend) switches.push(['use-angle', backend])

    const compatibility = (env.GRM_GPU_PROFILE || '').toLowerCase()
    if (compatibility) {
      const windowsComposition = process.platform === 'win32' && compatibility !== 'amd'
      const excluded = ['CanvasOopRasterization']
      if (windowsComposition) excluded.push('Vulkan')
      switches.push(['disable-features', excluded.join(',')])
      if (windowsComposition) switches.push(['disable-direct-composition'])
    }
  }
  for (const [name, value] of switches) app.commandLine.appendSwitch(name, value)
}

module.exports = { configureEarlyStartup }
