/**
 * ============================================================================
 * 桌宠窗口最小 preload（Round 5B-Fix 6 / Fix 7）
 * ============================================================================
 *
 * 桌宠窗口禁止复用 electron/preload.js 或 public/preload.js 完整 preload
 * （那会把全部 ~130 个 IPC 通道暴露给桌宠页面）。
 *
 * 本 preload 只暴露桌宠页面实际源码调用链真正需要的最小能力：
 *   - getPetData / savePetData             （好感度、食欲、睡眠欲等数据）
 *   - getPetResourceCounts                 （收益页面真实 SQLite 资源聚合计数）
 *   - getPetWindowPosition / movePetWindow （窗口拖动）
 *   - getPetWindowZoom / setPetWindowZoom  （窗口缩放）
 *
 * Round 5B-Fix 7：
 *   - 移除 getPetGamesData（废弃 games.json，且无真实调用方）；
 *   - savePetData 只允许白名单字段（禁止 {...data} 保留任意未知键），
 *     数值 Number.isFinite + 钳制，非法输入拒绝且不触发 ipcRenderer.invoke；
 *   - lastEarningsTime 只允许 null 或合法 ISO 时间。
 *
 * 明确禁止暴露：
 *   - deleteFile / deleteDirectory 等删除类通道
 *   - 任意 SQLite / 资源 / 文件夹 / 分类 / 媒体组通道
 *   - shell / openExternal / openFolder 等外部程序通道
 *   - 任意通用 ipcRenderer.invoke/send/on 包装器
 *
 * API 对象整体 Object.freeze。
 * ============================================================================
 */

const { contextBridge, ipcRenderer } = require('electron')

/** savePetData 允许的字段白名单（与主进程 handler 一致） */
const PET_SAVE_FIELDS = [
  'affection', 'appetite', 'sleepiness', 'libido',
  'coins', 'lastEarningsTime', 'affectionLevel', 'affectionExp',
]
const PET_MAX_COINS = 1e9

/** 钳制数值到 [min, max]；非法输入返回 fallback */
function clampNumber(value, min, max, fallback) {
  const n = typeof value === 'number' ? value : Number(value)
  if (typeof n !== 'number' || Number.isNaN(n) || !Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

/**
 * 校验并清洗 savePetData 输入：只保留白名单字段，禁止任意未知键；
 * 数值必须 Number.isFinite 并钳制；lastEarningsTime 只允许 null 或合法 ISO。
 * 非法输入返回 null（调用方拒绝且不触发 invoke）。
 */
function sanitizePetData(data) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const out = {}

  for (const key of ['affection', 'appetite', 'sleepiness', 'libido']) {
    if (data[key] === undefined) continue
    const n = typeof data[key] === 'number' ? data[key] : Number(data[key])
    if (typeof n !== 'number' || !Number.isFinite(n)) return null
    out[key] = Math.max(0, Math.min(100, Math.round(n)))
  }

  if (data.coins !== undefined) {
    const n = typeof data.coins === 'number' ? data.coins : Number(data.coins)
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null
    out.coins = Math.max(0, Math.min(PET_MAX_COINS, Math.floor(n)))
  }

  if (data.lastEarningsTime !== undefined) {
    if (data.lastEarningsTime === null) {
      out.lastEarningsTime = null
    } else if (typeof data.lastEarningsTime === 'string' && data.lastEarningsTime.trim().length > 0 &&
      !Number.isNaN(new Date(data.lastEarningsTime).getTime())) {
      out.lastEarningsTime = data.lastEarningsTime
    } else {
      return null
    }
  }

  for (const key of ['affectionLevel', 'affectionExp']) {
    if (data[key] === undefined) continue
    if (data[key] === null) { out[key] = null; continue }
    const n = typeof data[key] === 'number' ? data[key] : Number(data[key])
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null
    out[key] = Math.max(0, n)
  }

  return out
}

const api = {
  getPetData: () => ipcRenderer.invoke('get-pet-data'),
  savePetData: (data) => {
    const cleaned = sanitizePetData(data)
    if (cleaned === null) {
      return Promise.resolve({ success: false, error: '无效的参数' })
    }
    return ipcRenderer.invoke('save-pet-data', cleaned)
  },
  getPetResourceCounts: () => ipcRenderer.invoke('get-pet-resource-counts'),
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
