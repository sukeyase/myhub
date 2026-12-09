/**
 * 导入扫描器 IPC 处理器
 *
 * 注册 scan-import-candidates IPC handler。
 * 参数校验、错误脱敏在此层完成。
 */

const importScanner = require('../services/import-scanner')
const mixedPackageScanner = require('../services/mixed-package-scanner')
const { CLASS_IMPORT_POLICY } = require('../services/import-policy')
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
    if (src.policySnapshot?.policyId === mixedPackageScanner.SMART_AUTO_POLICY_ID) {
      return sourceErr('SOURCE_TOKEN_KIND_MISMATCH', '该来源仅用于确认已扫描的混合包')
    }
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
    const allowed = ['source', 'mode', 'pageId', 'resourceType', 'paths', 'operationId']
    if (rejectExtraSourceFields(input, allowed)) return sourceErr('INVALID_INPUT', '参数不合法')
    if (input.operationId !== undefined && (!Number.isSafeInteger(input.operationId) || input.operationId <= 0)) {
      return sourceErr('INVALID_INPUT', '操作编号无效')
    }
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
      const result = await importScanner.scanSelectedSources({
        source: input.source,
        mode: input.mode,
        ...(input.mode === 'page' ? { pageId: input.pageId, resourceType: input.resourceType } : {}),
        paths,
      }, { includeMixedPackageScan: input.mode === 'auto' })
      if (!result.success) return result

      const packageScanInput = result.mixedPackageScanInput
      delete result.mixedPackageScanInput
      if (input.mode !== 'auto' || !packageScanInput) return result

      const packageDrafts = mixedPackageScanner.buildPackageDrafts({
        rootPath: result.rootPath,
        candidates: packageScanInput.candidates,
        completeDirectoryRoots: packageScanInput.completeDirectoryRoots,
      })
      if (packageDrafts.length === 0) return result
      if (!Number.isSafeInteger(input.operationId) || input.operationId <= 0) {
        return sourceErr('INVALID_INPUT', '缺少有效的导入操作编号')
      }

      // The selected-source scan already validated each path in main. This
      // opaque source token binds the resulting manifest to that exact sender;
      // commit IPC later accepts only manifest candidate/package IDs.
      let trustedRoot
      try {
        // Use one actual approved selection as the token anchor. A disjoint
        // multi-source drop may have no common directory; exact authorized
        // source roots are retained in the manifest instead.
        const anchor = paths[0]
        if (!anchor) throw new Error('NO_ANCHOR')
        const realAnchor = fs.realpathSync(anchor)
        const anchorStat = fs.statSync(realAnchor)
        trustedRoot = anchorStat.isDirectory() ? realAnchor : path.dirname(realAnchor)
        if (!fs.statSync(trustedRoot).isDirectory()) throw new Error('NOT_A_DIRECTORY')
      } catch (_) {
        return sourceErr('SOURCE_SELECTION_FAILED', '来源目录已不可用')
      }
      const autoSnapshot = {
        policyId: mixedPackageScanner.SMART_AUTO_POLICY_ID,
        policyVersion: 1,
        strategy: 'all-files',
        extensionsSnapshot: CLASS_IMPORT_POLICY.Other.extensions.slice(),
      }
      const authorizedSource = sourceToken.createSourceToken(
        { webContentsId: event.sender.id }, 'folder', 'other', 'Other', autoSnapshot,
        trustedRoot, path.basename(trustedRoot), '',
      )
      if (!authorizedSource.ok) {
        return sourceErr(authorizedSource.code, authorizedSource.code === 'SOURCE_TOKEN_CAPACITY_EXCEEDED'
          ? '当前打开的导入流程过多，请关闭其他导入流程后重试'
          : '来源授权失败')
      }

      const mixedPackageManifest = mixedPackageScanner.createMixedPackageManifest({
        ownerId: event.sender.id,
        sourceToken: authorizedSource.sourceToken,
        operationId: input.operationId,
        rootPath: trustedRoot,
        candidates: packageScanInput.candidates,
        completeDirectoryRoots: packageScanInput.completeDirectoryRoots,
        authorizedSources: packageScanInput.authorizedSources,
        drafts: packageDrafts,
      })
      if (!mixedPackageManifest) {
        sourceToken.revokeSource(authorizedSource.sourceToken, 'manifest-failed')
        return sourceErr('PACKAGE_SCAN_FAILED', '智能分组扫描失败，请重新选择来源')
      }

      const candidateIdByPath = new Map(mixedPackageManifest.candidates.map(entry => [
        mixedPackageScanner.normalizePathForComparison(entry.candidate.absolutePath),
        entry.candidateId,
      ]))
      result.candidates = result.candidates.map(candidate => {
        const candidateId = candidateIdByPath.get(mixedPackageScanner.normalizePathForComparison(candidate.absolutePath))
        return candidateId ? { ...candidate, candidateId } : candidate
      })
      result.sourceToken = authorizedSource.sourceToken
      result.mixedPackageManifest = mixedPackageManifest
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
    if (src.policySnapshot?.policyId === mixedPackageScanner.SMART_AUTO_POLICY_ID) {
      return sourceErr('SOURCE_TOKEN_KIND_MISMATCH', '该来源仅用于确认已扫描的混合包')
    }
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
