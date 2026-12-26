/**
 * Storage Binding IPC 处理器
 *
 * 注册 create-storage-binding / create-storage-bindings-batch /
 * resolve-resource-path / rebind-storage / bind-storage-to-resource IPC handler。
 *
 * 安全保证：
 * - 所有异常映射为公开错误码
 * - 不返回 e.message、stack、PowerShell 输出、完整路径
 */

const { createStorageBindingService } = require('../services/storage-binding-service')
const { resolveLocalResourcePath } = require('../services/local-resource-path')
const { secureHandle } = require('../utils/ipc-gate')
const {
  listStorageVolumes: defaultListVolumes,
  listStorageVolumesFresh: defaultListVolumesFresh,
  getStorageInfoForPath: defaultGetPathInfo,
  getStorageInfoForPathFresh: defaultGetPathInfoFresh,
  normalizeDriveLetter,
} = require('../services/storage-resolver')
const { createStorageBindingRepository, bindingFieldsEqual } = require('../database/storage-binding-repository')
const path = require('path')
const { getDatabasePath } = require('../database/sqlite')

/**
 * 公开错误码枚举 —— 所有 IPC 返回必须使用这些码
 */
const PUBLIC_ERROR_CODES = new Set([
  'UNSUPPORTED',
  'STORAGE_ENUMERATION_FAILED',
  'INVALID_ARGUMENT',
  'INVALID_RESOURCE_TYPE',
  'PATH_TRAVERSAL_REJECTED',
  'PATH_NOT_FOUND',
  'STORAGE_BINDING_NOT_FOUND',
  'STORAGE_BINDING_INVALID',
  'STORAGE_BINDING_CONFLICT',
  'STORAGE_NOT_AVAILABLE',
  'STORAGE_DATABASE_FAILED',
  'LIBRARY_POLICY_DENIED',
  'SOURCE_PROTECTED',
  'SOURCE_REVIEW_REQUIRED',
  'SOURCE_DIRECTORY_LIMIT',
  'FILE_CHANGED',
  'RESOURCE_NOT_FOUND',
  'UNC_NOT_SUPPORTED',
  'NOT_ABSOLUTE_PATH',
  'VOLUME_NOT_FOUND',
])

function safeError(code, fallbackMessage = '操作失败') {
  if (!PUBLIC_ERROR_CODES.has(code)) return { success: false, error: { code: 'STORAGE_DATABASE_FAILED', message: '数据库操作失败' } }
  return { success: false, error: { code, message: fallbackMessage } }
}

/**
 * @param {object} ipcMain
 * @param {object} [deps]
 */
function registerIpcHandlers(ipcMain, deps = {}) {
  const listVolumes = deps.listVolumes || defaultListVolumes
  const listVolumesFresh = deps.listVolumesFresh || (deps.listVolumes ? listVolumes : defaultListVolumesFresh)
  const getPathInfo = deps.getPathInfo || defaultGetPathInfo
  const getPathInfoFresh = deps.getPathInfoFresh || (deps.getPathInfo ? getPathInfo : defaultGetPathInfoFresh)
  const drvNormalize = deps.normalizeDriveLetter || normalizeDriveLetter
  const isWin = deps.isWin || (() => process.platform === 'win32')

  const bindingService = createStorageBindingService({
    listVolumes,
    listVolumesFresh,
    getPathInfo,
    getPathInfoFresh,
    normalizeDriveLetter: drvNormalize,
    pathApi: path.win32,
  })

  // Repository（生产连接）
  let repo = null
  function getRepo() {
    if (!repo) {
      repo = createStorageBindingRepository({
        acquireDb: () => {
          const Database = require('better-sqlite3')
          const db = new Database(getDatabasePath())
          return { db, release: () => { try { db.close() } catch (_) {} } }
        }
      })
    }
    return repo
  }
  // 允许测试注入
  if (deps.repository) {
    repo = deps.repository
  }

  // ---- create-storage-binding ----
  secureHandle(ipcMain, 'create-storage-binding', async (_event, filePath) => {
    try {
      if (!isWin()) return { success: false, error: { code: 'UNSUPPORTED', message: '仅支持 Windows' } }
      if (typeof filePath !== 'string' || filePath.trim() === '') {
        return { success: false, error: { code: 'INVALID_ARGUMENT', message: '路径必须是非空字符串' } }
      }
      return await bindingService.createStorageBinding(filePath)
    } catch {
      return safeError('STORAGE_ENUMERATION_FAILED')
    }
  })

  // ---- create-storage-bindings-batch ----
  secureHandle(ipcMain, 'create-storage-bindings-batch', async (_event, filePaths) => {
    try {
      if (!isWin()) return { success: false, error: { code: 'UNSUPPORTED', message: '仅支持 Windows' } }
      if (!Array.isArray(filePaths)) {
        return { success: false, error: { code: 'INVALID_ARGUMENT', message: 'filePaths 必须是数组' } }
      }
      return await bindingService.createStorageBindingsBatch(filePaths)
    } catch {
      return safeError('STORAGE_ENUMERATION_FAILED')
    }
  })

  // ---- resolve-resource-path ----
  secureHandle(ipcMain, 'resolve-resource-path', async (_event, storageBinding, originalPath, isWebsite, useFreshSnapshot) => {
    try {
      if (!isWin()) return resolveLocalResourcePath(storageBinding, originalPath)
      const options = useFreshSnapshot === true ? { useFreshSnapshot: true } : undefined
      return await bindingService.resolveResourcePath(storageBinding, originalPath, !!isWebsite, options)
    } catch {
      return safeError('STORAGE_ENUMERATION_FAILED')
    }
  })

  async function bindingMatchesMountedSource(binding, sourcePath) {
    const resolved = await bindingService.resolveResourcePath(binding, sourcePath, false, {
      useFreshSnapshot: true, recommendBinding: false,
    })
    return resolved.success && resolved.status === 'AVAILABLE' &&
      typeof resolved.resolvedPath === 'string' &&
      path.win32.resolve(resolved.resolvedPath).toLowerCase() === path.win32.resolve(sourcePath).toLowerCase()
  }

  function repositoryError(result) {
    if (result.code === 'INVALID_RESOURCE_TYPE') return safeError(result.code, '资源类型无效')
    if (result.code === 'RESOURCE_NOT_FOUND') return safeError(result.code, '资源不存在')
    return safeError(result.code, result.message || '数据库操作失败')
  }

  // ---- rebind-storage ----
  secureHandle(ipcMain, 'rebind-storage', async (_event, reference, newPath, expectedOldBinding) => {
    try {
      if (!isWin()) return { success: false, error: { code: 'UNSUPPORTED', message: '仅支持 Windows' } }
      if (!reference || typeof reference !== 'object') {
        return { success: false, error: { code: 'INVALID_ARGUMENT', message: 'reference 必须是对象' } }
      }
      if (typeof newPath !== 'string' || newPath.trim() === '') {
        return { success: false, error: { code: 'INVALID_ARGUMENT', message: 'newPath 必须是非空字符串' } }
      }

      const repository = getRepo()
      const preparation = await repository.prepareResourceStorageBinding(reference, newPath, expectedOldBinding)
      if (!preparation.ok) return repositoryError(preparation)

      // expectedOldBinding from dialog snapshot, used only for optimistic concurrency
      const result = await bindingService.createRebinding(reference, newPath)
      if (!result.success) return result

      if (preparation.authorization && !await bindingMatchesMountedSource(result.data.binding, preparation.targetPath)) {
        return safeError('STORAGE_NOT_AVAILABLE', '目标设备或位置已经变化')
      }
      const repoResult = repository.updateResourceStorageBinding(
        reference, expectedOldBinding ?? null, result.data.binding, preparation.authorization,
      )

      if (!repoResult.ok) {
        return repositoryError(repoResult)
      }
      return { success: true, data: { binding: repoResult.binding } }
    } catch {
      return safeError('STORAGE_DATABASE_FAILED')
    }
  })

  // ---- bind-storage-to-resource ----
  secureHandle(ipcMain, 'bind-storage-to-resource', async (_event, reference, binding) => {
    try {
      if (!isWin()) return { success: false, error: { code: 'UNSUPPORTED', message: '仅支持 Windows' } }
      if (!reference || typeof reference !== 'object' || !reference.resourceId || !reference.resourceType) {
        return { success: false, error: { code: 'INVALID_ARGUMENT', message: 'reference 不完整' } }
      }
      if (!binding || typeof binding !== 'object' || !binding.stableId) {
        return { success: false, error: { code: 'INVALID_ARGUMENT', message: 'binding 不完整' } }
      }
      const repository = getRepo()
      const preparation = await repository.prepareResourceStorageBinding(reference, undefined, binding)
      if (!preparation.ok) return repositoryError(preparation)
      let verifiedBinding = binding
      if (preparation.authorization) {
        const fresh = await bindingService.createRebinding(reference, preparation.targetPath)
        if (!fresh.success) return fresh
        verifiedBinding = fresh.data.binding
        if (!bindingFieldsEqual(binding, verifiedBinding) ||
            !await bindingMatchesMountedSource(verifiedBinding, preparation.targetPath)) {
          return safeError('STORAGE_NOT_AVAILABLE', '目标设备或位置已经变化')
        }
      }
      const result = repository.updateResourceStorageBinding(reference, null, verifiedBinding, preparation.authorization)
      if (!result.ok) {
        return repositoryError(result)
      }
      return { success: true, data: { binding: result.binding } }
    } catch {
      return safeError('STORAGE_DATABASE_FAILED')
    }
  })
}

module.exports = { registerIpcHandlers }
