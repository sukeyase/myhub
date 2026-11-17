/** 轻量桌宠独立 preload，仅提供拖动和缩放所需的窗口操作。 */

const { contextBridge, ipcRenderer } = require('electron')

/** 钳制数值到 [min, max]；非法输入返回 fallback */
function clampNumber(value, min, max, fallback) {
  const n = typeof value === 'number' ? value : Number(value)
  if (typeof n !== 'number' || Number.isNaN(n) || !Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

const api = {
  getPetWindowPosition: () => ipcRenderer.invoke('get-pet-window-position'),
  movePetWindow: (x, y) => {
    const cx = typeof x === 'number' && Number.isFinite(x) ? Math.round(x) : Number.NaN
    const cy = typeof y === 'number' && Number.isFinite(y) ? Math.round(y) : Number.NaN
    if (Number.isNaN(cx) || Number.isNaN(cy)) {
      return Promise.resolve({ success: false, error: '坐标必须是数字' })
    }
    return ipcRenderer.invoke('move-pet-window', cx, cy)
  },
  getPetWindowZoom: () => ipcRenderer.invoke('get-pet-window-zoom'),
  setPetWindowZoom: (zoomLevel) => {
    const clamped = clampNumber(zoomLevel, -3, 3, 0)
    return ipcRenderer.invoke('set-pet-window-zoom', clamped)
  },
}

// 只暴露冻结的最小面；不允许渲染进程任意访问 ipcRenderer
contextBridge.exposeInMainWorld('electronAPI', Object.freeze(api))
