/**
 * ============================================================================
 * 桌宠窗口管理模块 (Desktop Pet Window Manager)
 * ============================================================================
 * 
 * 功能说明：
 * 本模块负责管理桌宠窗口，包括窗口的创建、生命周期管理、窗口状态控制等。
 * 
 * 主要功能：
 * 1. 创建和管理桌宠窗口（单例模式）
 * 2. 无边框、透明背景、始终置顶
 * 3. 支持显示/隐藏桌宠
 * 4. 注册桌宠相关的 IPC 处理器
 * 
 * 导出的函数：
 * - createPetWindow()         创建桌宠窗口
 * - getPetWindow()            获取桌宠窗口实例
 * - showPetWindow()           显示桌宠窗口
 * - hidePetWindow()           隐藏桌宠窗口
 * - togglePetWindow()         切换桌宠显示/隐藏
 * - registerIpcHandlers()      注册桌宠相关的 IPC 处理器
 * 
 * IPC 处理器：
 * - show-pet-window            显示桌宠
 * - hide-pet-window            隐藏桌宠
 * - toggle-pet-window          切换桌宠显示/隐藏
 * - is-pet-window-visible      检查桌宠是否可见
 * 
 * ============================================================================
 */

const { BrowserWindow, app, screen } = require('electron')
const { secureHandle } = require('../utils/ipc-gate')
const { sameLocalPath } = require('../utils/validate-sender-frame')
const path = require('path')
const fs = require('fs')
const { getPetResourceCounts } = require('../database/pet-resource-counts')
// Round 5B-Fix 10 Lite：布局/活动配置唯一事实来源（主进程与渲染进程共享）
const petLayout = require('../../shared/pet-layout.json')

/** 拖动坐标安全范围（拒绝超大值，防止 setPosition 异常） */
const MAX_SAFE_POSITION = 10000000

/**
 * Round 5B-Fix 10 Lite：校验并规范化拖动坐标。
 * 必须为有限数字；拒绝 NaN / Infinity / 字符串 / 对象；转安全整数。
 * @param {unknown} x
 * @param {unknown} y
 * @returns {{ x: number, y: number } | null}
 */
function sanitizePetPosition(x, y) {
  if (typeof x !== 'number' || typeof y !== 'number') return null
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const ix = Math.round(x)
  const iy = Math.round(y)
  if (!Number.isSafeInteger(ix) || !Number.isSafeInteger(iy)) return null
  if (Math.abs(ix) > MAX_SAFE_POSITION || Math.abs(iy) > MAX_SAFE_POSITION) return null
  return { x: ix, y: iy }
}

/**
 * Round 5B-Fix 10 Lite：将桌宠窗口位置钳制到所在/最近显示器的工作区。
 * - 选择包含窗口中心点的显示器；否则选择与窗口矩形重叠面积最大的显示器；
 * - 工作区已排除 Windows 任务栏（screen.workArea）；
 * - 支持负坐标副显示器与多显示器（workArea.x/y 可为负值）；
 * - 窗口大于工作区时锚定在工作区左上角。
 * 纯函数，displays 可注入测试。
 * @param {number} x - 目标左上角 x（DIP）
 * @param {number} y - 目标左上角 y（DIP）
 * @param {number} winWidth
 * @param {number} winHeight
 * @param {Array<{ workArea: { x: number, y: number, width: number, height: number } }>} displays
 * @returns {{ x: number, y: number }}
 */
function clampPetWindowPosition(x, y, winWidth, winHeight, displays) {
  if (!Array.isArray(displays) || displays.length === 0) return { x, y }
  const cx = x + winWidth / 2
  const cy = y + winHeight / 2
  const rectRight = x + winWidth
  const rectBottom = y + winHeight

  // 选择目标显示器，优先级：包含窗口中心 > 与窗口重叠面积最大 > 工作区中心距离最近
  let best = displays[0]
  let bestScore = -Infinity
  for (const d of displays) {
    const wa = d.workArea
    const containsCenter = cx >= wa.x && cx < wa.x + wa.width && cy >= wa.y && cy < wa.y + wa.height
    const ox = Math.min(rectRight, wa.x + wa.width) - Math.max(x, wa.x)
    const oy = Math.min(rectBottom, wa.y + wa.height) - Math.max(y, wa.y)
    const overlap = ox > 0 && oy > 0 ? ox * oy : 0
    let score
    if (containsCenter) {
      score = Number.POSITIVE_INFINITY
    } else if (overlap > 0) {
      score = 1e12 + overlap
    } else {
      const dcx = wa.x + wa.width / 2
      const dcy = wa.y + wa.height / 2
      score = -Math.hypot(cx - dcx, cy - dcy)
    }
    if (score > bestScore) { bestScore = score; best = d }
  }

  const wa = best.workArea
  const maxX = Math.max(wa.x, wa.x + wa.width - winWidth)
  const maxY = Math.max(wa.y, wa.y + wa.height - winHeight)
  return {
    x: Math.min(Math.max(x, wa.x), maxX),
    y: Math.min(Math.max(y, wa.y), maxY),
  }
}

/**
 * Round 5B-Fix 7：桌宠数据目录唯一事实来源 —— 全部 handler 复用同一路径解析函数。
 * 使用 sqlite.getSaveDataDirectory()（支持默认 SaveData / 自定义 SaveData /
 * GRM_TEMP_DATA_ROOT 临时数据根；冒烟测试缺少临时根时 fail-closed）。
 * 固定存放在当前数据根下的业务子目录：<SaveData>\Settings\pet-data.json。
 * @returns {string}
 */
function resolvePetDataFilePath() {
  const { getSaveDataDirectory } = require('../database/sqlite')
  const saveDataDir = getSaveDataDirectory()
  return path.join(saveDataDir, 'Settings', 'pet-data.json')
}

/** 桌宠 savePetData 允许持久化的字段白名单 */
const PET_SAVE_FIELDS = [
  'affection', 'appetite', 'sleepiness', 'libido',
  'coins', 'lastEarningsTime', 'affectionLevel', 'affectionExp',
]

/** coins 合理上限（1e9） */
const PET_MAX_COINS = 1e9

/**
 * Round 5B-Fix 7：严格校验并清洗 savePetData 输入（handler 端再次校验，不只信任 preload）。
 * - 只保留白名单字段，禁止通过 {...data} 保留任意未知键；
 * - 所有数值必须 Number.isFinite；
 * - affection/appetite/sleepiness/libido 钳制 0-100；
 * - coins 有限非负且设置上限；
 * - lastEarningsTime 只允许 null 或合法 ISO 时间。
 * @param {unknown} data
 * @returns {object|null} 清洗后的对象；非法输入返回 null
 */
function sanitizePetDataInput(data) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const out = {}

  for (const key of ['affection', 'appetite', 'sleepiness', 'libido']) {
    if (data[key] === undefined) continue
    const n = typeof data[key] === 'number' ? data[key] : Number(data[key])
    if (!Number.isFinite(n)) return null
    out[key] = Math.max(0, Math.min(100, Math.round(n)))
  }

  if (data.coins !== undefined) {
    const n = typeof data.coins === 'number' ? data.coins : Number(data.coins)
    if (!Number.isFinite(n) || n < 0) return null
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
    if (!Number.isFinite(n) || n < 0) return null
    out[key] = Math.max(0, n)
  }

  return out
}

/** 默认桌宠数据（文件缺失或字段缺失时的安全默认值） */
function defaultPetData() {
  return {
    affection: 0,
    affectionLevel: null,
    affectionExp: null,
    appetite: 0,
    sleepiness: 0,
    libido: 0,
    coins: 1000,
    lastEarningsTime: null,
  }
}

/** 桌宠数据错误码（Round 5B-Fix 8：区分损坏 / IO，禁止用默认值覆盖损坏文件） */
const PET_DATA_CORRUPT = 'PET_DATA_CORRUPT'
const PET_DATA_IO_ERROR = 'PET_DATA_IO_ERROR'

/** 文件系统适配器（默认 node fs；测试可注入模拟 IO 错误） */
let petFs = fs

/**
 * Round 5B-Fix 8：注入文件系统适配器（测试专用；生产禁止调用）。
 * @param {{ readFileSync: Function, writeFileSync: Function, existsSync: Function, mkdirSync: Function }} impl
 */
function __setPetFsAdapter(impl) {
  petFs = impl
}

/**
 * Round 5B-Fix 8：对已有持久化数据做白名单 + 数值校验 + 规范化。
 * 非法值替换为安全默认（不得传给 renderer）；lastEarningsTime 规范化为 ISO 或 null。
 * @param {object} raw
 * @returns {object}
 */
function sanitizeExistingPetData(raw) {
  const out = defaultPetData()
  for (const key of ['affection', 'appetite', 'sleepiness', 'libido']) {
    const v = raw[key]
    const n = typeof v === 'number' ? v : Number(v)
    if (typeof n === 'number' && Number.isFinite(n)) {
      out[key] = Math.max(0, Math.min(100, Math.round(n)))
    }
  }
  if (typeof raw.coins === 'number' && Number.isFinite(raw.coins) && raw.coins >= 0) {
    out.coins = Math.max(0, Math.min(PET_MAX_COINS, Math.floor(raw.coins)))
  }
  if (raw.lastEarningsTime === null || raw.lastEarningsTime === undefined) {
    out.lastEarningsTime = null
  } else if (typeof raw.lastEarningsTime === 'string' && raw.lastEarningsTime.trim().length > 0) {
    const t = new Date(raw.lastEarningsTime).getTime()
    if (!Number.isNaN(t)) out.lastEarningsTime = new Date(t).toISOString()
    // 非法 ISO → 保持默认 null
  }
  for (const key of ['affectionLevel', 'affectionExp']) {
    const v = raw[key]
    if (v === null || v === undefined) { out[key] = null; continue }
    const n = typeof v === 'number' ? v : Number(v)
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0) out[key] = n
  }
  return out
}

/**
 * Round 5B-Fix 8：读取桌宠数据，明确区分三种状态：
 *  - 文件不存在（ENOENT）→ { ok:true, data:defaultPetData(), missing:true }（允许首次创建）；
 *  - JSON 损坏 / 非对象 → { ok:false, code:PET_DATA_CORRUPT }（不得覆盖）；
 *  - 权限 / IO 错误 → { ok:false, code:PET_DATA_IO_ERROR }（不得覆盖）。
 * 读取成功后经白名单 + 数值校验，非法持久化字段不传给 renderer。
 * @returns {Promise<{ ok: boolean, data?: object, missing?: boolean, code?: string, message?: string }>}
 */
async function readPetDataSafe() {
  const petDataPath = resolvePetDataFilePath()
  let raw
  try {
    raw = petFs.readFileSync(petDataPath, 'utf8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, data: defaultPetData(), missing: true }
    return { ok: false, code: PET_DATA_IO_ERROR, message: '桌宠数据读取失败' }
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (_) {
    return { ok: false, code: PET_DATA_CORRUPT, message: '桌宠数据已损坏' }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, code: PET_DATA_CORRUPT, message: '桌宠数据已损坏' }
  }
  return { ok: true, data: sanitizeExistingPetData(parsed) }
}

/**
 * 写入桌宠数据（先规范化白名单字段；目录不存在时创建）。
 * @param {object} data
 * @returns {Promise<{ success: boolean, error?: string }>}
 */
async function writePetDataSafe(data) {
  const petDataPath = resolvePetDataFilePath()
  const settingsDir = path.dirname(petDataPath)
  if (!petFs.existsSync(settingsDir)) {
    try { petFs.mkdirSync(settingsDir, { recursive: true }) } catch (_) { /* 由 write 兜底 */ }
  }
  const saved = sanitizeExistingPetData(data)
  try {
    petFs.writeFileSync(petDataPath, JSON.stringify(saved, null, 2), 'utf8')
    return { success: true }
  } catch (_) {
    return { success: false, error: '保存失败' }
  }
}

/**
 * Round 5B-Fix 4：宠物窗口导航授权（精确页面路径）。
 * - dev：仅允许 http://localhost:5173/pet.html 或 http://127.0.0.1:5173/pet.html。
 * - prod：仅允许 file: URL 归一化后精确等于真实 pet.html 绝对路径。
 * 禁止 basename / endsWith / 目录级模糊判断。
 * @param {string} navigationUrl
 * @param {boolean} isDev
 * @param {string|null} petHtmlPath - 生产模式本次真实 pet.html 绝对路径
 * @returns {boolean}
 */
function isAllowedPetNavigation(navigationUrl, isDev, petHtmlPath) {
  if (typeof navigationUrl !== 'string' || !navigationUrl.trim()) return false
  let parsed
  try { parsed = new URL(navigationUrl) } catch { return false }
  if (isDev) {
    if (parsed.protocol !== 'http:') return false
    if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) return false
    if (parsed.port !== '5173') return false
    return parsed.pathname === '/pet.html'
  }
  if (parsed.protocol !== 'file:') return false
  if (typeof petHtmlPath !== 'string' || petHtmlPath.length === 0) return false
  return sameLocalPath(navigationUrl, petHtmlPath)
}

let petOwner = null
const PET_WINDOW_FAILURE = '操作失败，请稍后重试'

function currentPetOwner() {
  return petOwner && !petOwner.window.isDestroyed() ? petOwner : null
}

function requestPetPresentation(owner) {
  if (!owner.presentation) {
    let settle
    const result = new Promise(resolve => { settle = resolve })
    owner.presentation = { result, settle }
  }
  const { result } = owner.presentation
  presentPetWhenReady(owner)
  return result
}

function presentPetWhenReady(owner) {
  const { window: win, presentation } = owner
  if (currentPetOwner() !== owner || !owner.loaded || !owner.painted || !presentation) return

  try {
    if (!owner.positioned) {
      const { x, y, width, height } = screen.getPrimaryDisplay().workArea
      const [windowWidth, windowHeight] = win.getSize()
      const right = x + width - windowWidth - 16
      const bottom = y + height - windowHeight - 16
      const initial = clampPetWindowPosition(right, bottom, windowWidth, windowHeight, screen.getAllDisplays())
      win.setPosition(initial.x, initial.y)
      owner.positioned = true
    }
    if (!win.isVisible()) win.show()
    presentation.settle({ success: true, visible: win.isVisible() })
  } catch (error) {
    owner.release(error)
  }
}

function startPetWindow(isDev) {
  const current = currentPetOwner()
  if (current) return current

  const appPath = app.getAppPath()
  const petHtmlPath = isDev ? null : [
    path.join(appPath, 'dist', 'pet.html'),
    path.join(appPath, 'pet.html'),
    path.join(__dirname, '../../pet.html'),
  ].find(candidate => fs.existsSync(candidate))
  if (!isDev && !petHtmlPath) throw new Error('找不到 pet.html 文件')

  const preload = path.join(__dirname, '..', 'preload', 'pet-preload.js')
  if (!fs.existsSync(preload)) throw new Error('找不到 pet-preload.js 文件')

  const win = new BrowserWindow({
    width: petLayout.activityEnabled ? petLayout.activityWindowWidth : petLayout.liteWindowWidth,
    height: petLayout.activityEnabled ? petLayout.activityWindowHeight : petLayout.liteWindowHeight,
    frame: false,
    transparent: true,
    show: false,
    movable: true,
    resizable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      enableRemoteModule: false,
      webSecurity: true,
    },
  })

  const { registerTrustedWebContents, unregisterTrustedWebContents } = require('../utils/trusted-webcontents')
  const trustedContents = win.webContents
  let cancelLoad
  const cancelled = new Promise((_, reject) => { cancelLoad = reject })
  const owner = {
    window: win,
    loading: null,
    presentation: null,
    loaded: false,
    painted: false,
    positioned: false,
    closed: false,
    release(error) {
      if (owner.closed) return
      owner.closed = true
      if (petOwner === owner) petOwner = null
      unregisterTrustedWebContents(trustedContents)
      owner.presentation?.settle(error
        ? { success: false, visible: false, error: PET_WINDOW_FAILURE }
        : { success: true, visible: false })
      owner.presentation = null
      cancelLoad(error || new Error('桌宠窗口已关闭'))
      if (!win.isDestroyed()) {
        try { win.destroy() } catch (_) { /* The owner is already detached. */ }
      }
    },
  }
  petOwner = owner
  requestPetPresentation(owner)

  const loadPage = async () => {
    win.on('closed', () => owner.release())
    win.on('destroyed', () => owner.release())
    trustedContents.on('destroyed', () => owner.release())
    const registered = registerTrustedWebContents(trustedContents, 'pet', { type: 'pet', path: petHtmlPath })
    if (!registered) throw new Error('无法登记桌宠窗口')
    trustedContents.on('will-navigate', (event, url) => {
      if (!isAllowedPetNavigation(url, isDev, petHtmlPath)) event.preventDefault()
    })
    trustedContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.once('ready-to-show', () => {
      owner.painted = true
      presentPetWhenReady(owner)
    })
    win.on('resize', () => {
      if (currentPetOwner() !== owner) return
      const [width, height] = win.getSize()
      const [x, y] = win.getPosition()
      const position = clampPetWindowPosition(x, y, width, height, screen.getAllDisplays())
      if (position.x !== x || position.y !== y) win.setPosition(position.x, position.y)
    })
    if (isDev) await win.loadURL('http://localhost:5173/pet.html')
    else await win.loadFile(petHtmlPath)
  }
  owner.loading = Promise.race([loadPage(), cancelled]).then(() => {
    if (currentPetOwner() !== owner) throw new Error('桌宠窗口已关闭')
    owner.loaded = true
    presentPetWhenReady(owner)
    if (owner.closed) throw new Error('无法呈现桌宠窗口')
    return win
  }).catch(error => {
    owner.release(error)
    throw new Error(`无法加载桌宠页面: ${error?.message || '加载失败'}`)
  })
  // Opening from Settings awaits presentation, which also settles when load fails.
  void owner.loading.catch(() => {})
  return owner
}

async function createPetWindow(isDev) {
  return startPetWindow(isDev).loading
}

function getPetWindow() {
  return currentPetOwner()?.window ?? null
}

async function showPetWindow(isDev) {
  try {
    const owner = startPetWindow(isDev)
    requestPetPresentation(owner)
    await owner.loading
    if (owner.closed) return { success: false, error: PET_WINDOW_FAILURE }
    return { success: true }
  } catch (_) {
    console.error('[pet-window] 显示桌宠失败')
    return { success: false, error: PET_WINDOW_FAILURE }
  }
}

function hidePetWindow() {
  const owner = currentPetOwner()
  if (!owner) return
  const { presentation, window: win } = owner
  owner.presentation = null
  if (win.isVisible()) win.hide()
  presentation?.settle({ success: true, visible: false })
}

async function togglePetWindow(isDev) {
  const owner = currentPetOwner()
  // Before the first presentation, toggling reverses the pending request.
  const opening = owner?.presentation && !(owner.loaded && owner.painted)
  if (opening || owner?.window.isVisible()) {
    hidePetWindow()
    return { success: true, visible: false }
  }
  try {
    return await requestPetPresentation(startPetWindow(isDev))
  } catch (_) {
    return { success: false, visible: false, error: PET_WINDOW_FAILURE }
  }
}

function isPetWindowVisible() {
  return getPetWindow()?.isVisible() ?? false
}

/**
 * 注册桌宠相关的 IPC 处理器
 * @param {IpcMain} ipcMain - Electron IPC Main 对象
 * @param {boolean} isDev - 是否为开发环境
 * @param {{ dbFactory?: () => import('better-sqlite3').Database }} [opts] - 资源计数数据库工厂（测试注入）
 */
function registerIpcHandlers(ipcMain, isDev, opts = {}) {
  // Round 5B-Fix 5：宠物 IPC 逐通道角色白名单 —— 创建/显示/隐藏/可见入口明确允许
  // main（主窗口 UI / 托盘调用）；其余宠物私有通道只允许 pet 角色。
  // 普通主窗口 / 文件夹窗口 / 视频窗口不得调用仅属于 pet 的敏感通道。
  const PET_MAIN_ROLES = ['pet', 'main']
  const PET_ONLY_ROLES = ['pet']

  // 显示桌宠
  secureHandle(ipcMain, 'show-pet-window', async () => {
    return showPetWindow(isDev)
  }, { allowedRoles: PET_MAIN_ROLES })

  // 隐藏桌宠
  secureHandle(ipcMain, 'hide-pet-window', () => {
    hidePetWindow()
    return { success: true }
  }, { allowedRoles: PET_MAIN_ROLES })

  // 切换桌宠显示/隐藏
  secureHandle(ipcMain, 'toggle-pet-window', () => togglePetWindow(isDev), { allowedRoles: PET_MAIN_ROLES })

  // 检查桌宠是否可见
  secureHandle(ipcMain, 'is-pet-window-visible', () => {
    return { visible: isPetWindowVisible() }
  }, { allowedRoles: PET_MAIN_ROLES })

  // 获取桌宠窗口位置
  secureHandle(ipcMain, 'get-pet-window-position', () => {
    const petWindow = getPetWindow()
    if (petWindow) {
      const position = petWindow.getPosition()
      return { success: true, x: position[0], y: position[1] }
    }
    return { success: false, error: '窗口不存在' }
  }, { allowedRoles: PET_ONLY_ROLES })

  // 移动桌宠窗口（Round 5B-Fix 10 Lite：校验坐标 + 主进程按所在显示器工作区钳制，
  // 不信任 renderer 越界位置；返回钳制后的实际位置）
  secureHandle(ipcMain, 'move-pet-window', (event, x, y) => {
    const petWindow = getPetWindow()
    if (petWindow) {
      const pos = sanitizePetPosition(x, y)
      if (pos === null) return { success: false, error: '坐标必须是数字' }
      const size = petWindow.getSize()
      const clamped = clampPetWindowPosition(pos.x, pos.y, size[0], size[1], screen.getAllDisplays())
      petWindow.setPosition(clamped.x, clamped.y)
      return { success: true, x: clamped.x, y: clamped.y }
    }
    return { success: false, error: '窗口不存在' }
  }, { allowedRoles: PET_ONLY_ROLES })

  // 获取桌宠数据（好感度、食欲、睡眠欲、性欲、金币、上次收益时间）
  // Round 5B-Fix 7：数据目录唯一事实来源 resolvePetDataFilePath()；错误脱敏（不返回路径/堆栈）
  // Round 5B-Fix 8：损坏/IO 读取失败时透传脱敏错误（不伪装成默认数据）
  secureHandle(ipcMain, 'get-pet-data', async () => {
    try {
      const r = await readPetDataSafe()
      if (!r.ok) return { success: false, error: r.message || '读取桌宠数据失败', ...defaultPetData() }
      const d = r.data
      return {
        success: true,
        affection: d.affection ?? 0,
        affectionLevel: d.affectionLevel ?? null,
        affectionExp: d.affectionExp ?? null,
        appetite: d.appetite ?? 0,
        sleepiness: d.sleepiness ?? 0,
        libido: d.libido ?? 0,
        coins: d.coins ?? 1000,
        lastEarningsTime: d.lastEarningsTime ?? null
      }
    } catch (_) {
      console.error('获取桌宠数据失败')
      return { success: false, error: '读取桌宠数据失败', ...defaultPetData() }
    }
  }, { allowedRoles: PET_ONLY_ROLES })

  // 获取桌宠好感度（保持向后兼容）
  secureHandle(ipcMain, 'get-pet-affection', async () => {
    try {
      const r = await readPetDataSafe()
      if (!r.ok) return { success: false, error: r.message || '读取桌宠好感度失败', affection: 0 }
      return { success: true, affection: r.data.affection ?? 0 }
    } catch (_) {
      console.error('获取桌宠好感度失败')
      return { success: false, error: '读取桌宠好感度失败', affection: 0 }
    }
  }, { allowedRoles: PET_ONLY_ROLES })

  // 桌宠资源数量（收益页面真实数据来源：SQLite 资源表聚合计数）
  // Round 5B-Fix 7：替换废弃 games.json；只返回数字，不返回资源记录/路径/封面。
  secureHandle(ipcMain, 'get-pet-resource-counts', async () => {
    return getPetResourceCounts(opts.dbFactory)
  }, { allowedRoles: PET_ONLY_ROLES })

  // 调整桌宠窗口大小（Round 5B-Fix 10 Lite：校验尺寸 + 尺寸变化后回钳到可见区域）
  secureHandle(ipcMain, 'resize-pet-window', (event, width, height) => {
    const petWindow = getPetWindow()
    if (petWindow) {
      const pos = sanitizePetPosition(width, height)
      if (pos === null) return { success: false, error: '尺寸必须是数字' }
      const w = Math.max(50, pos.x)
      const h = Math.max(50, pos.y)
      petWindow.setSize(w, h)
      const size = petWindow.getSize()
      const p = petWindow.getPosition()
      const clamped = clampPetWindowPosition(p[0], p[1], size[0], size[1], screen.getAllDisplays())
      petWindow.setPosition(clamped.x, clamped.y)
      return { success: true }
    }
    return { success: false, error: '窗口不存在' }
  }, { allowedRoles: PET_ONLY_ROLES })

  // 保存桌宠数据（好感度、食欲、睡眠欲、性欲、金币、上次收益时间、等级/经验）
  // Round 5B-Fix 7：handler 端再次校验（不只信任 preload）；只写白名单字段；
  // 数据目录唯一事实来源；错误脱敏（不返回绝对路径/堆栈）。
  // Round 5B-Fix 8：已存在文件读取失败（损坏/IO）必须中止，不得用默认值覆盖。
  secureHandle(ipcMain, 'save-pet-data', async (event, data) => {
    try {
      const cleaned = sanitizePetDataInput(data)
      if (cleaned === null) return { success: false, error: '无效的参数' }
      const r = await readPetDataSafe()
      if (!r.ok) return { success: false, error: '桌宠数据保存失败' }
      const merged = { ...r.data }
      for (const key of Object.keys(cleaned)) {
        merged[key] = cleaned[key]
      }
      const result = await writePetDataSafe(merged)
      if (!result.success) return { success: false, error: '保存失败' }
      return {
        success: true,
        affection: merged.affection ?? 0,
        appetite: merged.appetite ?? 0,
        sleepiness: merged.sleepiness ?? 0,
        libido: merged.libido ?? 0,
        coins: merged.coins ?? 0,
        lastEarningsTime: merged.lastEarningsTime ?? null
      }
    } catch (_) {
      console.error('保存桌宠数据失败')
      return { success: false, error: '保存失败' }
    }
  }, { allowedRoles: PET_ONLY_ROLES })

  // 保存桌宠好感度（保持向后兼容）
  secureHandle(ipcMain, 'save-pet-affection', async (event, affection) => {
    try {
      const cleaned = sanitizePetDataInput({ affection })
      if (cleaned === null) return { success: false, error: '无效的参数' }
      const r = await readPetDataSafe()
      if (!r.ok) return { success: false, error: '桌宠数据保存失败' }
      const merged = { ...r.data, ...cleaned }
      const result = await writePetDataSafe(merged)
      if (!result.success) return { success: false, error: '保存失败' }
      return { success: true, affection: merged.affection ?? 0 }
    } catch (_) {
      console.error('保存桌宠好感度失败')
      return { success: false, error: '保存失败' }
    }
  }, { allowedRoles: PET_ONLY_ROLES })

  // 设置桌宠窗口缩放级别
  secureHandle(ipcMain, 'set-pet-window-zoom', (event, zoomLevel) => {
    const petWindow = getPetWindow()
    if (petWindow) {
      petWindow.webContents.setZoomLevel(zoomLevel)
      return { success: true, zoomLevel }
    }
    return { success: false, error: '窗口不存在' }
  }, { allowedRoles: PET_ONLY_ROLES })

  // 获取桌宠窗口缩放级别
  secureHandle(ipcMain, 'get-pet-window-zoom', () => {
    const petWindow = getPetWindow()
    if (petWindow) {
      return { success: true, zoomLevel: petWindow.webContents.getZoomLevel() }
    }
    return { success: false, error: '窗口不存在', zoomLevel: 0 }
  }, { allowedRoles: PET_ONLY_ROLES })

  // 调整桌宠窗口缩放（相对调整）
  secureHandle(ipcMain, 'adjust-pet-window-zoom', (event, delta) => {
    const petWindow = getPetWindow()
    if (petWindow) {
      const currentZoom = petWindow.webContents.getZoomLevel()
      const newZoom = Math.max(-3, Math.min(3, currentZoom + delta)) // 限制在 -3 到 3 之间
      petWindow.webContents.setZoomLevel(newZoom)
      return { success: true, zoomLevel: newZoom }
    }
    return { success: false, error: '窗口不存在' }
  }, { allowedRoles: PET_ONLY_ROLES })
}

module.exports = {
  createPetWindow,
  getPetWindow,
  showPetWindow,
  hidePetWindow,
  togglePetWindow,
  isPetWindowVisible,
  registerIpcHandlers,
  isAllowedPetNavigation,
  resolvePetDataFilePath,
  sanitizePetDataInput,
  sanitizeExistingPetData,
  defaultPetData,
  readPetDataSafe,
  writePetDataSafe,
  __setPetFsAdapter,
  sanitizePetPosition,
  clampPetWindowPosition,
  PET_SAVE_FIELDS,
  PET_MAX_COINS,
  PET_DATA_CORRUPT,
  PET_DATA_IO_ERROR,
}

