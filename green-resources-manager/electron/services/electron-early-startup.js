'use strict'
let configured = false
function configureEarlyStartup(app) {
  if (configured) return
  configured = true
  const disableGpu = process.env.ELECTRON_DISABLE_GPU === '1' || process.env.GRM_DISABLE_GPU === '1'
  if (disableGpu) {
    app.disableHardwareAcceleration()
    app.commandLine.appendSwitch('disable-gpu')
    app.commandLine.appendSwitch('disable-gpu-compositing')
    console.log('GPU acceleration disabled by environment flag')
  } else {
    const angle = (process.env.GRM_ANGLE || (process.platform === 'win32' ? 'd3d11' : '')).toLowerCase()
    // Let Chromium select a supported backend outside Windows. D3D11 is Windows-only.
    if (angle) app.commandLine.appendSwitch('use-angle', angle)
    let profile = (process.env.GRM_GPU_PROFILE || '').toLowerCase()
    if (!profile) {
      try {
        if (process.platform === 'win32') {
          const result = require('child_process').spawnSync('powershell', [
            '-Command',
            'Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name | ConvertTo-Json -Depth 5'
          ], { encoding: 'utf-8', timeout: 1500 })
          const names = JSON.parse(result.stdout || '[]')
          const nameStr = Array.isArray(names) ? names.join(' ').toLowerCase() : String(names || '').toLowerCase()
          if (nameStr.includes('amd') || nameStr.includes('radeon')) profile = 'amd'
          else if (nameStr.includes('nvidia') || nameStr.includes('geforce') || nameStr.includes('quadro')) profile = 'nvidia'
          else if (nameStr.includes('intel')) profile = 'intel'
        }
      } catch (e) {}
    }
    if (profile === 'amd' || process.platform !== 'win32') {
      app.commandLine.appendSwitch('disable-features', 'CanvasOopRasterization')
    } else {
      app.commandLine.appendSwitch('disable-features', 'CanvasOopRasterization,Vulkan')
      app.commandLine.appendSwitch('disable-direct-composition')
    }
    console.log('GPU acceleration profile applied:', { angle: angle || 'auto', profile: profile || 'auto' })
  }

}
module.exports = { configureEarlyStartup }
