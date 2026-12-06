/**
 * 导入扫描器 IPC 处理器
 *
 * 注册 scan-import-candidates IPC handler。
 * 参数校验、错误脱敏在此层完成。
 */

const importScanner = require('../services/import-scanner')
const { secureHandle } = require('../utils/ipc-gate')

const fs = require('fs')
const path = require('path')
const sourceToken = require('../services/import-source-token')

/**
 * 注册 IPC 处理器。
 * @param {import('electron').IpcMain} ipcMain
 */
function registerIpcHandlers(ipcMain) {
  // =========================================================================
  // 新 API：scan-import-candidates
  // =========================================================================
  secureHandle(ipcMain, 'scan-import-candidates', async (_event, options) => {
    try {
      return await importScanner.scanImportCandidates(options)
    } catch (err) {
      // 意外错误脱敏处理
      return {
        success: false,
        code: 'IPC_ERROR',
        message: '扫描处理失败',
      }
    }
  })
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }
function sourceErr(code, message) { return { success: false, code, message: message || '来源授权失败' } }
function rejectExtraSourceFields(input, allowed) {
  if (!input || typeof input !== 'object') return null
  for (const k of Object.keys(input)) { if (!allowed.includes(k)) return k }
  return null
}

  // =========================================================================
  // 受信批量导入扫描（23B-02；只收 sourceToken，不回传路径）
  // =========================================================================
  secureHandle(ipcMain, 'import-scan-folder-source', async (event, input) => {
    if (!isPlainObject(input) || typeof input.sourceToken !== 'string' || !input.sourceToken) {
      return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
    }
    if (rejectExtraSourceFields(input, ['sourceToken'])) return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
    const alive = sourceToken.assertSourceAlive(input.sourceToken, event.sender.id)
    if (!alive.ok) return sourceErr(alive.code, alive.code === 'SOURCE_TOKEN_EXPIRED' ? '来源授权已过期，请重新选择' : (alive.code === 'SOURCE_TOKEN_REVOKED' ? '导入来源已取消' : '导入来源不存在'));
    const src = alive.source
    if (src.kind !== 'folder') return sourceErr('SOURCE_TOKEN_KIND_MISMATCH', '该来源不是文件夹')
    try {
      const result = await importScanner.scanImportCandidates({ rootDir: src.realPath, strategy: src.policySnapshot.strategy, extensions: src.policySnapshot.extensionsSnapshot, recursive: true }, src.canonicalPageResourceType)
      if (!result.success) return sourceErr(result.code, result.message)
      return result
    } catch (_) {
      return sourceErr('SCAN_ERROR', '扫描处理失败')
    }
  })

  // One-call native source selection and scan. File/folder paths come from the
  // OS chooser; drop paths are validated by the scanner before traversal.
  secureHandle(ipcMain, 'import-scan-selected-sources', async (event, input) => {
    if (!isPlainObject(input) || !['files', 'folder', 'drop'].includes(input.source) || !['page', 'auto'].includes(input.mode)) {
      return sourceErr('INVALID_INPUT', '参数不合法')
    }
    const allowed = ['source', 'mode', 'pageId', 'resourceType', 'paths']
    if (rejectExtraSourceFields(input, allowed)) return sourceErr('INVALID_INPUT', '参数不合法')
    let policy = null
    if (input.mode === 'page') {
      const resolved = require('../services/import-policy').resolvePageImportPolicy(input.pageId, input.resourceType)
      if (!resolved.ok) return sourceErr(resolved.code, resolved.message)
      policy = resolved.policy
    } else if (input.pageId !== undefined || input.resourceType !== undefined) {
      return sourceErr('INVALID_INPUT', '自动识别不接受页面类型')
    }

    let paths = input.paths
    if (input.source === 'drop') {
      if (!Array.isArray(paths) || paths.length === 0 || paths.length > 256 || paths.some(value => typeof value !== 'string')) {
        return sourceErr('INVALID_INPUT', '来源路径数量无效')
      }
    } else {
      if (input.paths !== undefined) return sourceErr('INVALID_INPUT', '参数不合法')
      try {
        const { BrowserWindow, dialog } = require('electron')
        const parent = BrowserWindow.fromWebContents(event.sender)
        if (!parent || parent.isDestroyed()) return sourceErr('SOURCE_SELECTION_FAILED', '主窗口不可用')
        const properties = input.source === 'files' ? ['openFile', 'multiSelections'] : ['openDirectory']
        const extensions = (policy?.extensions || []).filter(value => value !== '*' && value !== '<folder>').map(value => value.replace(/^\./, '').toLowerCase())
        const filters = input.source === 'files' && extensions.length
          ? [{ name: '支持的文件', extensions }, { name: '所有文件', extensions: ['*'] }]
          : undefined
        const result = await dialog.showOpenDialog(parent, {
          title: input.source === 'files' ? '选择导入文件' : '选择导入文件夹',
          properties,
          ...(filters ? { filters } : {}),
        })
        if (result.canceled || !result.filePaths?.length) return sourceErr('CANCELLED', '已取消选择')
        paths = result.filePaths
      } catch (_) {
        return sourceErr('SOURCE_SELECTION_FAILED', '文件选择器不可用')
      }
    }

    try {
      return await importScanner.scanSelectedSources({
        source: input.source,
        mode: input.mode,
        ...(input.mode === 'page' ? { pageId: input.pageId, resourceType: input.resourceType } : {}),
        paths,
      })
    } catch (_) {
      return sourceErr('SCAN_ERROR', '扫描处理失败')
    }
  })

  // 从单一文件 source token 构建候选（不回传路径；token 是唯一授权依据）
  secureHandle(ipcMain, 'import-build-file-candidate', async (event, input) => {
    if (!isPlainObject(input) || typeof input.sourceToken !== 'string' || !input.sourceToken) {
      return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
    }
    if (rejectExtraSourceFields(input, ['sourceToken'])) return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
    const alive = sourceToken.assertSourceAlive(input.sourceToken, event.sender.id)
    if (!alive.ok) return sourceErr(alive.code, alive.code === 'SOURCE_TOKEN_EXPIRED' ? '来源授权已过期，请重新选择' : (alive.code === 'SOURCE_TOKEN_REVOKED' ? '导入来源已取消' : '导入来源不存在'));
    const src = alive.source
    if (src.kind !== 'file') return sourceErr('SOURCE_TOKEN_KIND_MISMATCH', '该来源不是文件')
    let stat
    try { stat = fs.statSync(src.realPath) } catch (_) { return sourceErr('FILE_CHANGED', '文件已被移动或删除') }
    if (!stat.isFile()) return sourceErr('FILE_CHANGED', '文件已被移动或删除')
    const ext = path.extname(src.realPath).toLowerCase()
    const accepted = src.policySnapshot.extensionsSnapshot
    const isAccepted = accepted.includes('*') || accepted.some(e => e && e !== '<folder>' && e.toLowerCase() === ext.toLowerCase())
    if (!isAccepted) return sourceErr('EXTENSION_NOT_ACCEPTED', '文件类型不被接受')
    const candidate = importScanner._internal.markLauncherNoise({ absolutePath: src.realPath, relativePath: path.basename(src.realPath), kind: 'file', name: path.basename(src.realPath), extension: ext, suggestedResourceType: null, warning: null }, src.canonicalPageResourceType)
    return { success: true, candidate }
  })
}

module.exports = {
  registerIpcHandlers,
}
