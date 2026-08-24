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
      const result = await importScanner.scanImportCandidates({ rootDir: src.realPath, strategy: src.policySnapshot.strategy, extensions: src.policySnapshot.extensionsSnapshot, recursive: true })
      if (!result.success) return sourceErr(result.code, result.message)
      return result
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
    const candidate = { absolutePath: src.realPath, relativePath: path.basename(src.realPath), kind: 'file', name: path.basename(src.realPath), extension: ext, suggestedResourceType: null, warning: null }
    return { success: true, candidate }
  })
}

module.exports = {
  registerIpcHandlers,
}
