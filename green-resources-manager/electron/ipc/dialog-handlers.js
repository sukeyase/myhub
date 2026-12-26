/**
 * @module DialogHandlers
 * @description 管理应用程序的文件和文件夹选择对话框相关的 IPC 处理器。
 *
 * 主要功能:
 * 1. 提供各种文件类型的选择对话框（可执行文件、图片、视频、音频、小说等）。
 * 2. 提供文件夹选择对话框。
 * 3. 支持设置默认路径，方便用户快速定位到指定目录。
 * 4. 注册与对话框相关的 IPC 处理器。
 *
 * 导出的函数:
 * - `registerIpcHandlers(ipcMain, getMainWindow, dialog)`: 注册 IPC 处理器。
 *
 * IPC 处理器:
 * - `select-executable-file`: 选择可执行文件（exe、app、sh）。
 * - `select-image-file`: 选择图片文件（jpg、png、gif 等），支持设置默认路径。
 * - `select-screenshot-image`: 选择截图作为封面，支持设置截图目录为默认路径。
 * - `select-folder`: 选择文件夹。
 * - `select-video-file`: 选择视频文件（mp4、avi、mkv 等）。
 * - `select-audio-file`: 选择音频文件（mp3、wav、flac 等）。
 * - `select-novel-file`: 选择小说文件（txt、epub、mobi 等）。
 */

const fs = require('fs')
const { secureHandle } = require('../utils/ipc-gate')
const path = require('path')
const { resolvePageImportPolicy } = require('../services/import-policy')
const sourceToken = require('../services/import-source-token')
const draftSession = require('../services/import-draft-session')
const importScanner = require('../services/import-scanner')

// A native chooser needs a directory, even when its caller remembers a file.
// Only an absent screenshot destination may be created; other presets are read-only.
function resolveChooserDirectory(preset, createDestination = false) {
  if (typeof preset !== 'string' || preset.length === 0) return undefined

  function inspect(candidate) {
    try {
      return fs.statSync(candidate)
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
      throw error
    }
  }

  try {
    const requested = path.resolve(preset)
    const entry = inspect(requested)
    if (entry?.isDirectory()) return requested

    if (!entry && createDestination) {
      try {
        fs.mkdirSync(requested, { recursive: true })
        if (inspect(requested)?.isDirectory()) return requested
      } catch (_) {
        // A denied or raced creation may still leave the immediate parent usable.
      }
    }

    const parent = path.dirname(requested)
    return inspect(parent)?.isDirectory() ? parent : undefined
  } catch (error) {
    console.warn('[file-chooser] Unable to resolve directory preset:', error)
    return undefined
  }
}

/**
 * 注册与对话框相关的 IPC 处理器。
 * @param {Object} ipcMain - Electron 的 ipcMain 对象。
 * @param {Function} getMainWindow - 获取主窗口的函数。
 * @param {Object} dialog - Electron 的 dialog 对象。
 */
function registerIpcHandlers(ipcMain, getMainWindow, dialog, { loadSourceRules } = {}) {
  const { createSourcePathEvaluator } = require('../services/library-source-policy')
  async function selectedImportPolicy(selectedPath, librarySession) {
    if (!loadSourceRules) return undefined
    try {
      const evaluateSource = createSourcePathEvaluator(await loadSourceRules())
      if (!sourceToken.isLibrarySessionCurrent(librarySession)) return { traversable: false }
      return await evaluateSource(selectedPath)
    } catch {
      return { traversable: false }
    }
  }
  const everything = { name: '所有文件', extensions: ['*'] }
  const images = { name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'] }

  async function choose(options) {
    const parent = getMainWindow()
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : result.filePaths[0] ?? null
  }

  function chooseFile(title, filters, defaultPath) {
    return choose({
      title,
      filters,
      properties: ['openFile'],
      ...(defaultPath ? { defaultPath } : {}),
    })
  }

  const mediaChoices = [
    ['select-executable-file', '选择游戏文件', [
      { name: '可执行文件', extensions: ['exe', 'app', 'sh'] },
      { name: 'Flash游戏', extensions: ['swf'] },
      { name: '压缩包', extensions: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'] },
    ]],
    ['select-video-file', '选择视频文件', [
      { name: '视频文件', extensions: ['mp4', 'avi', 'mkv', 'mov', 'wmv', 'flv', 'webm', 'm4v'] },
    ]],
    ['select-audio-file', '选择音频文件', [
      { name: '音频文件', extensions: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma', 'aiff'] },
    ]],
    ['select-novel-file', '选择小说文件', [
      { name: '文本文件', extensions: ['txt', 'md', 'rtf'] },
      { name: '电子书', extensions: ['epub', 'mobi', 'azw', 'azw3', 'pdf'] },
    ]],
  ]
  for (const [channel, title, filters] of mediaChoices) {
    secureHandle(ipcMain, channel, () => chooseFile(title, [...filters, everything]))
  }

  secureHandle(ipcMain, 'select-image-file', (_event, defaultPath) =>
    chooseFile('选择图片', [images, everything], resolveChooserDirectory(defaultPath)))
  secureHandle(ipcMain, 'select-screenshot-image', (_event, screenshotDir) =>
    chooseFile('选择截图作为封面', [images, everything], resolveChooserDirectory(screenshotDir, true)))

  secureHandle(ipcMain, 'select-folder', async () => {
    try {
      const selection = await choose({ title: '选择文件夹', properties: ['openDirectory'] })
      return selection
        ? { success: true, path: selection }
        : { success: false, error: '未选择文件夹' }
    } catch (error) {
      return { success: false, error: error.message }
    }
  })

  secureHandle(ipcMain, 'select-file-with-extensions', (_event, filters = [], defaultPath = null, title = '选择文件') => {
    const choices = []
    for (const filter of Array.isArray(filters) ? filters : []) {
      if (!filter?.name || !Array.isArray(filter.extensions)) continue
      const extensions = filter.extensions
        .filter(value => typeof value === 'string' && value && value !== '*' && value !== '其他')
        .map(value => value.replace(/^\./, '').toLowerCase())
        .filter(Boolean)
      if (extensions.length) choices.push({ name: filter.name, extensions })
      if (filter.extensions.some(value => value === '*' || value === '其他') && !choices.includes(everything)) {
        choices.push(everything)
      }
    }
    return chooseFile(title, choices.length ? choices : [everything], resolveChooserDirectory(defaultPath))
  })


  // 自动识别转区工具（如 Locale Emulator）路径
  secureHandle(ipcMain, 'detect-locale-emulator', async () => {
    const candidates = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Locale Emulator', 'LEProc.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Locale Emulator', 'LEProc.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Locale Emulator', 'LEInstaller.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Locale Emulator', 'LEInstaller.exe')
    ]
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        return p
      }
    }
    return null
  })
  // =========================================================================
  // 受信批量导入源选择（23B-02；唯一落点在此，不新增 import-source-handlers.js）
  // =========================================================================
  function isPlainObjectImport(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }
  function importSourceFail(code, message) { return { success: false, code, message } }

  // —— 选择文件夹：主进程对话 + 权威策略配对 + 铸造 folder source token ——
  secureHandle(ipcMain, 'import-select-folder-source', async (event, input) => {
    const librarySession = sourceToken.captureLibrarySession()
    if (!librarySession) return importSourceFail('SOURCE_TOKEN_REVOKED', '导入来源已失效')
    if (!isPlainObjectImport(input) || typeof input.pageId !== 'string' || !input.pageId || typeof input.pageResourceType !== 'string' || !input.pageResourceType) {
      return importSourceFail('INVALID_INPUT', '参数不合法')
    }
    const pol = resolvePageImportPolicy(input.pageId, input.pageResourceType)
    if (!pol.ok) return importSourceFail(pol.code, pol.message)
    let dialog; let mainWindow
    try { const e = require('electron'); dialog = e.dialog; mainWindow = getMainWindow ? getMainWindow() : e.BrowserWindow.getAllWindows().find(w => !w.isDestroyed()) } catch (_) { return importSourceFail('SOURCE_SELECTION_FAILED', '对话框不可用') }
    const result = await dialog.showOpenDialog(mainWindow, { title: '选择导入文件夹', properties: ['openDirectory'] })
    if (result.canceled || !result.filePaths.length) return importSourceFail('CANCELLED', '未选择文件夹')
    if (!sourceToken.isLibrarySessionCurrent(librarySession)) return importSourceFail('SOURCE_TOKEN_REVOKED', '导入来源已失效')
    const sourcePolicy = await selectedImportPolicy(result.filePaths[0], librarySession)
    if (!sourceToken.isLibrarySessionCurrent(librarySession)) return importSourceFail('SOURCE_TOKEN_REVOKED', '导入来源已失效')
    if (sourcePolicy?.traversable === false) return importSourceFail('SOURCE_REVIEW_REQUIRED', '所选来源需要审核')
    let realPath
    try { realPath = fs.realpathSync(result.filePaths[0]) } catch (_) { return importSourceFail('SOURCE_SELECTION_FAILED', '目录不存在') }
    const snap = { policyId: pol.policy.policyId, policyVersion: pol.policyVersion, strategy: pol.policy.strategy, extensionsSnapshot: pol.policy.extensions }
    const tok = sourceToken.createSourceToken({ webContentsId: event.sender.id }, 'folder', pol.canonicalPageId, pol.canonicalPageResourceType, snap, realPath, path.basename(realPath), '', librarySession)
    if (!tok.ok) return importSourceFail(tok.code, tok.code === 'SOURCE_TOKEN_CAPACITY_EXCEEDED' ? '当前打开的导入流程过多，请关闭其他导入流程后重试' : '来源铸造失败')
    return { success: true, sourceToken: tok.sourceToken, displayPath: realPath, kind: 'folder' }
  })

  // —— 选择文件：主进程对话 + 策略配对 + 扩展名校验 + 铸造 file source token ——
  secureHandle(ipcMain, 'import-select-file-source', async (event, input) => {
    const librarySession = sourceToken.captureLibrarySession()
    if (!librarySession) return importSourceFail('SOURCE_TOKEN_REVOKED', '导入来源已失效')
    if (!isPlainObjectImport(input) || typeof input.pageId !== 'string' || !input.pageId || typeof input.pageResourceType !== 'string' || !input.pageResourceType) {
      return importSourceFail('INVALID_INPUT', '参数不合法')
    }
    const pol = resolvePageImportPolicy(input.pageId, input.pageResourceType)
    if (!pol.ok) return importSourceFail(pol.code, pol.message)
    const accepted = pol.policy.extensions
    const filters = [{ name: '所有文件', extensions: ['*'] }]
    let dialog; let mainWindow
    try { const e = require('electron'); dialog = e.dialog; mainWindow = getMainWindow ? getMainWindow() : e.BrowserWindow.getAllWindows().find(w => !w.isDestroyed()) } catch (_) { return importSourceFail('SOURCE_SELECTION_FAILED', '对话框不可用') }
    const result = await dialog.showOpenDialog(mainWindow, { title: '选择导入文件', properties: ['openFile'], filters })
    if (result.canceled || !result.filePaths.length) return importSourceFail('CANCELLED', '未选择文件')
    const chosen = result.filePaths[0]
    if (!sourceToken.isLibrarySessionCurrent(librarySession)) return importSourceFail('SOURCE_TOKEN_REVOKED', '导入来源已失效')
    const sourcePolicy = await selectedImportPolicy(chosen, librarySession)
    if (!sourceToken.isLibrarySessionCurrent(librarySession)) return importSourceFail('SOURCE_TOKEN_REVOKED', '导入来源已失效')
    if (sourcePolicy?.traversable === false) return importSourceFail('SOURCE_REVIEW_REQUIRED', '所选来源需要审核')
    let realPath; let stat
    try { realPath = fs.realpathSync(chosen); stat = fs.statSync(realPath) } catch (_) { return importSourceFail('SOURCE_SELECTION_FAILED', '文件不存在') }
    if (!stat.isFile()) return importSourceFail('NOT_A_FILE', '所选路径不是文件')
    const ext = path.extname(realPath).toLowerCase()
    const isAccepted = accepted.includes('*') || accepted.some(e => e && e !== '<folder>' && e.toLowerCase() === ext.toLowerCase())
    if (!isAccepted) return importSourceFail('EXTENSION_NOT_ACCEPTED', '该文件类型不被当前页面接受')
    const candidate = importScanner._internal.markLauncherNoise({ absolutePath: realPath, relativePath: path.basename(realPath), kind: 'file', name: path.basename(realPath), extension: ext, suggestedResourceType: null, warning: null }, pol.canonicalPageResourceType)
    const snap = { policyId: pol.policy.policyId, policyVersion: pol.policyVersion, strategy: pol.policy.strategy, extensionsSnapshot: pol.policy.extensions }
    const tok = sourceToken.createSourceToken({ webContentsId: event.sender.id }, 'file', pol.canonicalPageId, pol.canonicalPageResourceType, snap, realPath, path.basename(realPath), ext, librarySession)
    if (!tok.ok) return importSourceFail(tok.code, tok.code === 'SOURCE_TOKEN_CAPACITY_EXCEEDED' ? '当前打开的导入流程过多，请关闭其他导入流程后重试' : '来源铸造失败')
    if (sourcePolicy) candidate.contentRating = sourcePolicy.contentRating
    return { success: true, sourceToken: tok.sourceToken, displayPath: realPath, name: path.basename(realPath, ext), extension: ext, candidate }
  })

  // —— 释放来源：撤销 source + 级联撤销该 source 的子 draft ——
  secureHandle(ipcMain, 'import-source-release', async (event, input) => {
    if (!isPlainObjectImport(input) || typeof input.sourceToken !== 'string' || !input.sourceToken) return { ok: false, code: 'INVALID_INPUT' }
    const senderId = event.sender.id
    const st = sourceToken.getSourceToken(input.sourceToken)
    if (!st.ok || st.source.webContentsId !== senderId) return { ok: false, code: 'SOURCE_TOKEN_NOT_FOUND' }
    sourceToken.revokeSource(input.sourceToken, 'released')
    require('../services/mixed-package-scanner').revokeBySource(input.sourceToken)
    draftSession.revokeBySource(input.sourceToken)
    return { ok: true }
  })
}

module.exports = {
  registerIpcHandlers
}

