/**
 * Folder Window Manager
 *
 * Manages independent BrowserWindows for browsing resource folders.
 * One window per folderId. Concurrent opens share the same Promise.
 */

const path = require('path')
const { resolvePreloadPath } = require('../utils/resolve-preload-path')
const { secureHandle } = require('../utils/ipc-gate')
const { isPageAllowedForRole, sameLocalPath } = require('../utils/validate-sender-frame')

// ---- config (injected via configure) ----
let config = null

/**
 * @param {{
 *   isDev: boolean,
 *   appPath: string,
 *   indexPath: string,
 *   BrowserWindow: typeof import('electron').BrowserWindow,
 *   repo: typeof import('../database/resource-folder-repository'),
 * }} cfg
 */
function configure(cfg) {
  config = Object.freeze({
    ...cfg,
    preloadPath: resolvePreloadPath(cfg.isDev),
  })
}

/** Test-only reset */
function __resetConfig() { config = null }

// ---- state ----
/**
 * @typedef {{
 *   folderId: string,
 *   win: import('electron').BrowserWindow | null,
 *   generation: number,
 *   closeRequested: boolean,
 *   closeRequestVersion: number,
 *   listeners: {
 *     closed: Function,
 *     unresponsive: Function,
 *     renderProcessGone: Function,
 *     readyToShow: Function,
 *     willNavigate: Function,
 *   } | null
 * }} FolderWindowEntry
 */

/** @type {Map<string, FolderWindowEntry>} */
const folderWindows = new Map()

/** @type {Map<string, { promise: Promise<{ ok: boolean, existed?: boolean, code?: string, message?: string }> }>} */
const pendingOpens = new Map()

let shuttingDown = false

// ---- helpers ----

// Round 5B-Fix 7：文件夹窗口导航复用统一页面授权规则（isPageAllowedForRole('folder')），
// 不再本地放宽 dev 端口校验；folder 只允许应用主入口 + 合法 #/folder/... 路由。
function isAllowedNavigation(url) {
  return isPageAllowedForRole(url, 'folder')
}

/**
 * Re-admit a still-live window after a close request only after confirming that
 * its folder still exists. If the captured window closed during the repository
 * read, use that validated result to create a replacement without querying twice.
 * @param {string} folderId
 * @param {FolderWindowEntry} capturedEntry
 * @param {number} capturedCloseRequestVersion
 * @returns {Promise<{ ok: boolean, existed?: boolean, code?: string, message?: string }>}
 */
async function reopenAfterCloseRequest(folderId, capturedEntry, capturedCloseRequestVersion) {
  const capturedWindow = capturedEntry.win
  if (!capturedWindow || capturedWindow.isDestroyed()) {
    return { ok: false, code: 'WINDOW_CREATE_FAILED', message: '无法创建文件夹窗口' }
  }

  let result
  try {
    result = await config.repo.getFolderById(folderId)
  } catch (err) {
    if (shuttingDown) {
      return { ok: false, code: 'MANAGER_CLOSED', message: '窗口管理器已关闭' }
    }
    console.error('[folder-window] close admission Repository error:', err)
    return { ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试' }
  }

  if (shuttingDown) {
    return { ok: false, code: 'MANAGER_CLOSED', message: '窗口管理器已关闭' }
  }
  if (!result?.ok) {
    return {
      ok: false,
      code: result?.code || 'FOLDER_NOT_FOUND',
      message: result?.message || '文件夹不存在',
    }
  }
  const folder = result.data
  if (!folder) {
    return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
  }

  const currentEntry = folderWindows.get(folderId)
  if (
    currentEntry === capturedEntry &&
    currentEntry.win === capturedWindow &&
    currentEntry.closeRequestVersion === capturedCloseRequestVersion &&
    !capturedWindow.isDestroyed()
  ) {
    currentEntry.closeRequested = false
    if (capturedWindow.isMinimized()) capturedWindow.restore()
    capturedWindow.show()
    capturedWindow.focus()
    return { ok: true, existed: true }
  }

  if (shuttingDown) {
    return { ok: false, code: 'MANAGER_CLOSED', message: '窗口管理器已关闭' }
  }
  if (currentEntry?.win && !currentEntry.win.isDestroyed()) {
    // Do not use a repository result obtained for a different live window entry.
    return { ok: false, code: 'WINDOW_CREATE_FAILED', message: '无法创建文件夹窗口' }
  }

  return doOpen(folderId, folder)
}

// ---- doOpen (single Repository query point unless close admission already resolved it) ----

/**
 * @param {string} folderId
 * @param {{ name: string, pageId: string }=} resolvedFolder
 * @returns {Promise<{ ok: boolean, existed?: boolean, code?: string, message?: string }>}
 */
async function doOpen(folderId, resolvedFolder) {
  if (shuttingDown) {
    return { ok: false, code: 'MANAGER_CLOSED', message: '窗口管理器已关闭' }
  }

  // 1. Repository query — normal opens query once; close admission may pass its validated result.
  let folder = resolvedFolder
  if (!folder) {
    try {
      const result = await config.repo.getFolderById(folderId)
      if (shuttingDown) {
        return { ok: false, code: 'MANAGER_CLOSED', message: '窗口管理器已关闭' }
      }
      if (!result.ok) {
        return { ok: false, code: result.code || 'FOLDER_NOT_FOUND', message: result.message || '文件夹不存在' }
      }
      folder = result.data
    } catch (err) {
      if (shuttingDown) {
        return { ok: false, code: 'MANAGER_CLOSED', message: '窗口管理器已关闭' }
      }
      console.error('[folder-window] doOpen Repository error:', err)
      return { ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试' }
    }
  }

  // 2. shuttingDown check
  if (shuttingDown) {
    return { ok: false, code: 'MANAGER_CLOSED', message: '窗口管理器已关闭' }
  }
  if (!folder) {
    return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
  }

  // 3. Build entry
  const generation = (folderWindows.get(folderId)?.generation ?? 0) + 1
  /** @type {FolderWindowEntry} */
  const entry = { folderId, win: null, generation, closeRequested: false, closeRequestVersion: 0, listeners: null }

  // 4. Create BrowserWindow
  let win
  try {
    win = new config.BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 800,
      minHeight: 600,
      title: folder.name,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        enableRemoteModule: false,
        preload: config.preloadPath,
        // Round 5B-Fix 3：恢复 webSecurity:true（文件夹窗口只加载应用 index.html 内部路由）
        webSecurity: true,
      },
      autoHideMenuBar: true,
      show: false,
    })
  } catch (err) {
    console.error('[folder-window] BrowserWindow creation failed:', err)
    return { ok: false, code: 'WINDOW_CREATE_FAILED', message: '无法创建文件夹窗口' }
  }

  // 5. shuttingDown re-check
  if (shuttingDown) {
    win.close()
    return { ok: false, code: 'MANAGER_CLOSED', message: '窗口管理器已关闭' }
  }

  entry.win = win
  const capturedEntry = entry

  // 第21阶段 Round 1 修复：登记文件夹窗口 webContents 为可信 IPC sender
  // （themePackages:* 等严格 IPC 身份校验；窗口关闭时注销）
  // Round 5B-Fix 5：登记携带明确角色 'folder'；捕获原始 webContents 对象引用，
  // 注销使用同一对象（=== 身份），不访问已销毁窗口、不误删同 id 新窗口身份。
  const { registerTrustedWebContents, unregisterTrustedWebContents } = require('../utils/trusted-webcontents')
  const folderTrustedContents = win.webContents
  // Round 5B-Fix 7：登记携带该窗口绑定的页面策略（folder → 应用主入口 + #/folder/ 路由）
  registerTrustedWebContents(folderTrustedContents, 'folder', { type: 'folder' })

  // 6. Register listeners
  const onClosed = () => {
    unregisterTrustedWebContents(folderTrustedContents)
    if (folderWindows.get(folderId) !== capturedEntry) return
    folderWindows.delete(folderId)
  }
  const onUnresponsive = () => {
    console.warn(`[folder-window] unresponsive: ${folderId}`)
  }
  const onRenderGone = (_event, _details) => {
    if (folderWindows.get(folderId) !== capturedEntry) return
    console.error(`[folder-window] render-process-gone: ${folderId}`)
    if (!capturedEntry.win.isDestroyed()) capturedEntry.win.close()
  }
  const onReadyToShow = () => {
    if (folderWindows.get(folderId) !== capturedEntry) return
    if (shuttingDown) return
    capturedEntry.win.show()
  }
  const onWillNavigate = (event, url) => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault()
    }
  }

  entry.listeners = {
    closed: onClosed,
    unresponsive: onUnresponsive,
    renderProcessGone: onRenderGone,
    readyToShow: onReadyToShow,
    willNavigate: onWillNavigate,
  }

  win.on('closed', onClosed)
  win.on('unresponsive', onUnresponsive)
  win.webContents.on('render-process-gone', onRenderGone)
  win.once('ready-to-show', onReadyToShow)
  win.webContents.on('will-navigate', onWillNavigate)

  // 7. setWindowOpenHandler
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // 8. Load URL
  const encodedId = encodeURIComponent(folderId)
  const encodedPageId = encodeURIComponent(folder.pageId)
  const hash = `/folder/${encodedId}?pageId=${encodedPageId}`

  try {
    if (config.isDev) {
      win.loadURL(`http://localhost:5173/#${hash}`).catch(err => {
        if (folderWindows.get(folderId) !== capturedEntry) return
        console.error('[folder-window] loadURL failed:', err.message)
        if (!capturedEntry.win.isDestroyed()) capturedEntry.win.close()
      })
    } else {
      win.loadFile(config.indexPath, { hash }).catch(err => {
        if (folderWindows.get(folderId) !== capturedEntry) return
        console.error('[folder-window] loadFile failed:', err.message)
        if (!capturedEntry.win.isDestroyed()) capturedEntry.win.close()
      })
    }
  } catch (err) {
    console.error('[folder-window] load call threw:', err)
    if (!capturedEntry.win.isDestroyed()) capturedEntry.win.close()
    return { ok: false, code: 'WINDOW_CREATE_FAILED', message: '无法创建文件夹窗口' }
  }

  // 9. Store entry
  folderWindows.set(folderId, entry)
  return { ok: true, existed: false }
}

// ---- public API ----

/**
 * @param {string} folderId
 * @returns {Promise<{ ok: boolean, existed?: boolean, code?: string, message?: string }>}
 */
async function openOrFocusFolderWindow(folderId) {
  if (shuttingDown) {
    return { ok: false, code: 'MANAGER_CLOSED', message: '窗口管理器已关闭' }
  }

  if (!folderId || typeof folderId !== 'string' || !/^[a-z0-9]{1,128}$/.test(folderId)) {
    return { ok: false, code: 'INVALID_INPUT', message: '文件夹 ID 无效' }
  }

  const existing = folderWindows.get(folderId)
  if (existing?.win && !existing.win.isDestroyed() && !existing.closeRequested) {
    if (existing.win.isMinimized()) existing.win.restore()
    existing.win.show()
    existing.win.focus()
    return { ok: true, existed: true }
  }

  const pending = pendingOpens.get(folderId)
  if (pending) {
    try {
      return await pending.promise
    } catch {
      return { ok: false, code: 'WINDOW_CREATE_FAILED', message: '无法创建文件夹窗口' }
    }
  }

  const reopenExisting = existing?.win && !existing.win.isDestroyed() && existing.closeRequested
  const promise = (reopenExisting
    ? reopenAfterCloseRequest(folderId, existing, existing.closeRequestVersion)
    : doOpen(folderId)).catch(err => {
      console.error('[folder-window] doOpen unexpected reject:', err)
      return { ok: false, code: 'WINDOW_CREATE_FAILED', message: '无法创建文件夹窗口' }
    })

  const entry = { promise }
  pendingOpens.set(folderId, entry)

  try {
    return await promise
  } finally {
    if (pendingOpens.get(folderId) === entry) {
      pendingOpens.delete(folderId)
    }
  }
}

/**
 * @param {string} folderId
 * @param {string} newName
 */
function updateFolderWindowTitle(folderId, newName) {
  const entry = folderWindows.get(folderId)
  if (entry?.win && !entry.win.isDestroyed() && typeof newName === 'string' && newName.trim()) {
    entry.win.setTitle(newName.trim())
  }
}

/**
 * @param {string} folderId
 */
function closeFolderWindow(folderId) {
  const entry = folderWindows.get(folderId)
  if (!entry || !entry.win || entry.win.isDestroyed()) return

  entry.closeRequested = true
  entry.closeRequestVersion += 1
  entry.win.close()
}

function cleanupAll() {
  shuttingDown = true
  const entries = Array.from(folderWindows.entries())
  for (const [, entry] of entries) {
    if (entry?.win && !entry.win.isDestroyed()) {
      entry.closeRequested = true
      entry.closeRequestVersion += 1
      entry.win.close()
    }
  }
  folderWindows.clear()
  pendingOpens.clear()
}

/**
 * @param {import('electron').IpcMain} ipcMain
 */
/**
 * Validate IPC sender belongs to our application.
 * Uses Electron 29 WebFrameMain.parent to detect top-level frame.
 * parent === null means the frame is the top-level frame of its window.
 */
function validateSender(event) {
  // Must be top-level frame: parent === null (Electron 29 WebFrameMain API)
  const frame = event?.senderFrame
  if (!frame || frame.parent !== null) return false

  const senderUrl = frame.url
  if (!senderUrl) return false

  let parsed
  try { parsed = new URL(senderUrl) } catch { return false }

  if (config.isDev) {
    // Dev: only allow localhost:5173 or 127.0.0.1:5173
    if (parsed.protocol !== 'http:') return false
    if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) return false
    if (parsed.port !== '5173') return false
    return true
  }

  // Production: only allow the app's own index.html
  if (parsed.protocol !== 'file:') return false
  return sameLocalPath(senderUrl, config.indexPath)
}

function registerIpcHandlers(ipcMain) {
  secureHandle(ipcMain, 'open-folder-window', async (event, input) => {
    try {
      // Validate sender first
      if (!validateSender(event)) {
        return { ok: false, code: 'UNAUTHORIZED', message: '未授权的请求来源' }
      }

      if (!input || !input.folderId || typeof input.folderId !== 'string') {
        return { ok: false, code: 'INVALID_INPUT', message: '文件夹 ID 无效' }
      }
      const fid = input.folderId.trim()
      if (!/^[a-z0-9]{1,128}$/.test(fid)) {
        return { ok: false, code: 'INVALID_INPUT', message: '文件夹 ID 无效' }
      }
      return await openOrFocusFolderWindow(fid)
    } catch (err) {
      console.error('[folder-window] open-folder-window unexpected error:', err)
      return { ok: false, code: 'IPC_ERROR', message: '操作失败，请稍后重试' }
    }
  })
}

/** Test-only: direct state injection bypassing electron module resolution */
function __testSetConfig(cfg) {
  config = Object.freeze({ ...cfg })
}

function getFolderScope(sender) {
  for (const [folderId, entry] of folderWindows) {
    if (entry.win && !entry.win.isDestroyed() && entry.win.webContents === sender && !entry.closeRequested) return folderId
  }
  return null
}

module.exports = {
  getFolderScope,
  configure,
  __resetConfig,
  __testSetConfig,
  openOrFocusFolderWindow,
  updateFolderWindowTitle,
  closeFolderWindow,
  cleanupAll,
  registerIpcHandlers,
}
