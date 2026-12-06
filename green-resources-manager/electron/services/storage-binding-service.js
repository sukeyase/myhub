/**
 * Storage Binding Service
 *
 * createStorageBinding / resolveResourcePath / rebindStorage 核心逻辑
 */
const path = require('path')
const fs = require('fs')
const { validateRelativePath } = require('../utils/storage-path-validation')
const {
  normalizeDriveLetter: normalizeDriveLetterDefault,
  validateStoragePathInput,
  listStorageVolumes: defaultListStorageVolumes,
  listStorageVolumesFresh: defaultListStorageVolumesFresh,
  getStorageInfoForPath: defaultGetStorageInfoForPath,
  getStorageInfoForPathFresh: defaultGetStorageInfoForPathFresh,
} = require('./storage-resolver')

/**
 * @param {object} options
 * @param {Function} options.listVolumes - listStorageVolumes()
 * @param {Function} options.getPathInfo - getStorageInfoForPath()
 * @param {Function} [options.listVolumesFresh] - fresh volume enumeration for path resolution and batch writes
 * @param {Function} [options.getPathInfoFresh] - fresh path lookup for binding writes
 * @param {Function} options.normalizeDriveLetter - 盘符规范化
 * @param {Function} options.pathApi - path 模块（默认 path.win32）
 */
function createStorageBindingService({
  listVolumes,
  listVolumesFresh,
  getPathInfo,
  getPathInfoFresh,
  normalizeDriveLetter,
  pathApi = path.win32,
}) {
  const normalizeDrive = typeof normalizeDriveLetter === 'function'
    ? normalizeDriveLetter
    : normalizeDriveLetterDefault
  const getFreshPathInfo = typeof getPathInfoFresh === 'function'
    ? getPathInfoFresh
    : (getPathInfo === defaultGetStorageInfoForPath && listVolumes === defaultListStorageVolumes
      ? defaultGetStorageInfoForPathFresh
      : getPathInfo)
  const listFreshVolumes = typeof listVolumesFresh === 'function'
    ? listVolumesFresh
    : (listVolumes === defaultListStorageVolumes ? defaultListStorageVolumesFresh : listVolumes)

  function validateCreatePathInput(absolutePath) {
    if (typeof absolutePath !== 'string' || absolutePath.trim() === '') {
      return { success: false, error: { code: 'INVALID_ARGUMENT', message: '路径必须是非空字符串' } }
    }
    if (absolutePath.startsWith('\\\\') || absolutePath.startsWith('//')) {
      return { success: false, error: { code: 'UNC_NOT_SUPPORTED', message: '不支持 UNC 网络路径' } }
    }
    if (!pathApi.isAbsolute(absolutePath)) {
      return { success: false, error: { code: 'NOT_ABSOLUTE_PATH', message: '仅支持绝对路径' } }
    }
    return { success: true }
  }

  function getEntryKind(absolutePath, notFoundMessage = '路径不存在') {
    try {
      const stat = fs.statSync(absolutePath)
      return { success: true, entryKind: stat.isDirectory() ? 'directory' : 'file' }
    } catch {
      return { success: false, error: { code: 'PATH_NOT_FOUND', message: notFoundMessage } }
    }
  }

  function buildStorageBinding(absolutePath, entryKind, vol) {
    if (!vol.stableId) {
      return { success: false, error: { code: 'INVALID_ARGUMENT', message: '卷没有稳定标识' } }
    }

    const root = pathApi.parse(absolutePath).root
    const relativePath = pathApi.relative(root, absolutePath)
    if (!validateRelativePath(relativePath, pathApi)) {
      return { success: false, error: { code: 'PATH_TRAVERSAL_REJECTED', message: '路径包含非法穿越' } }
    }
    const rootWithSep = root.endsWith('\\') ? root : root + '\\'
    const resolved = pathApi.resolve(rootWithSep, relativePath)
    if (pathApi.normalize(resolved).toUpperCase() !== pathApi.normalize(absolutePath).toUpperCase()) {
      return { success: false, error: { code: 'PATH_TRAVERSAL_REJECTED', message: '路径验证失败' } }
    }

    const now = new Date().toISOString()
    const binding = {
      version: 1,
      stableId: vol.stableId,
      identitySource: vol.identitySource,
      identityReliable: vol.identityReliable,
      entryKind,
      relativePath,
      originalDriveLetter: vol.driveLetter,
      volumeLabelHint: vol.volumeLabel || null,
      createdAt: now,
      updatedAt: now,
    }
    return { success: true, data: { binding } }
  }

  // ------------------------------------------------------------------
  // create-storage-binding
  // ------------------------------------------------------------------
  async function createStorageBinding(absolutePath) {
    const inputResult = validateCreatePathInput(absolutePath)
    if (!inputResult.success) return inputResult

    const statResult = getEntryKind(absolutePath)
    if (!statResult.success) return statResult

    // 获取卷信息
    const volResult = await getFreshPathInfo(absolutePath)
    if (!volResult.success) {
      return volResult
    }
    return buildStorageBinding(absolutePath, statResult.entryKind, volResult.data.matchedVolume)
  }

  // ------------------------------------------------------------------
  // create-storage-bindings-batch
  // ------------------------------------------------------------------
  async function createStorageBindingsBatch(absolutePaths) {
    if (!Array.isArray(absolutePaths)) {
      return { success: false, error: { code: 'INVALID_ARGUMENT', message: 'filePaths 必须是数组' } }
    }

    const results = new Array(absolutePaths.length)
    const validPaths = []

    for (let index = 0; index < absolutePaths.length; index += 1) {
      const absolutePath = absolutePaths[index]
      const inputResult = validateCreatePathInput(absolutePath)
      if (!inputResult.success) {
        results[index] = inputResult
        continue
      }

      const statResult = getEntryKind(absolutePath)
      if (!statResult.success) {
        results[index] = statResult
        continue
      }

      const pathValidation = validateStoragePathInput(absolutePath, pathApi)
      if (!pathValidation.valid) {
        results[index] = { success: false, error: pathValidation.error }
        continue
      }

      validPaths.push({ index, absolutePath, entryKind: statResult.entryKind, targetDrive: pathValidation.targetDrive })
    }

    // Preserve input order and duplicates, but enumerate volumes only once for
    // all valid paths in this request.
    if (validPaths.length === 0) return { success: true, data: { results } }

    let volumesResult
    try {
      volumesResult = await listFreshVolumes()
    } catch {
      volumesResult = { success: false, error: { code: 'STORAGE_ENUMERATION_FAILED', message: '卷枚举失败' } }
    }
    if (!volumesResult?.success || !Array.isArray(volumesResult.data)) {
      const error = volumesResult?.success
        ? { code: 'STORAGE_ENUMERATION_FAILED', message: '卷枚举失败' }
        : (volumesResult?.error || { code: 'STORAGE_ENUMERATION_FAILED', message: '卷枚举失败' })
      for (const item of validPaths) results[item.index] = { success: false, error }
      return { success: true, data: { results } }
    }

    const volumesByDrive = new Map()
    for (const volume of volumesResult.data) {
      const driveLetters = Array.isArray(volume?.driveLetters)
        ? volume.driveLetters
        : (volume?.driveLetter ? [volume.driveLetter] : [])
      for (const drive of driveLetters) {
        const normalizedDrive = normalizeDrive(drive)
        if (normalizedDrive && !volumesByDrive.has(normalizedDrive)) {
          volumesByDrive.set(normalizedDrive, volume)
        }
      }
    }

    for (const item of validPaths) {
      const matchedVolume = volumesByDrive.get(item.targetDrive)

      if (!matchedVolume) {
        results[item.index] = {
          success: false,
          error: { code: 'VOLUME_NOT_FOUND', message: `未找到盘符 ${item.targetDrive} 对应的卷` },
        }
        continue
      }
      results[item.index] = buildStorageBinding(item.absolutePath, item.entryKind, matchedVolume)
    }

    return { success: true, data: { results } }
  }

  // ------------------------------------------------------------------
  // resolve-resource-path
  // ------------------------------------------------------------------
  async function resolveResourcePath(storageBinding, originalPath, isWebsite = false, {
    recommendBinding = true,
    useFreshSnapshot = false,
  } = {}) {
    // 网站跳过
    if (isWebsite) {
      return { success: true, status: 'WEBSITE_SKIP' }
    }

    // 无绑定：旧资源兼容
    if (!storageBinding || !storageBinding.stableId) {
      // 检查原始路径
      if (originalPath && typeof originalPath === 'string') {
        try {
          if (fs.existsSync(originalPath)) {
            if (!recommendBinding) return { success: true, status: 'AVAILABLE', resolvedPath: originalPath, bindingRecommended: false }

            // 路径存在，检查是否可建议绑定
            let bindingRecommended = false
            try {
              const infoResult = await getPathInfo(originalPath)
              if (infoResult.success) {
                const mv = infoResult.data.matchedVolume
                // 仅可靠 GUID + 明确固定磁盘才推荐自动绑定
                if (mv.identitySource === 'volume-guid' && mv.identityReliable) {
                  const busType = (mv.busType || '').toUpperCase()
                  if (busType === 'SATA' || busType === 'NVME' || busType === 'SCSI' || busType === 'RAID') {
                    bindingRecommended = true
                  }
                }
              }
            } catch (_) { /* 获取失败不影响打开 */ }
            return { success: true, status: 'AVAILABLE', resolvedPath: originalPath, bindingRecommended }
          }
          return { success: true, status: 'RESOURCE_NOT_FOUND' }
        } catch {
          return { success: true, status: 'RESOURCE_NOT_FOUND' }
        }
      }
      return { success: true, status: 'RESOURCE_NOT_FOUND' }
    }

    // 有绑定
    if (storageBinding.version !== 1) {
      return { success: false, error: { code: 'INVALID_BINDING', message: '不支持的 binding 版本' } }
    }

    if (!storageBinding.relativePath && storageBinding.relativePath !== '') {
      return { success: false, error: { code: 'INVALID_BINDING', message: 'binding 缺少 relativePath' } }
    }

    // 枚举卷
    const volumesResult = await (useFreshSnapshot ? listFreshVolumes() : listVolumes())
    if (!volumesResult.success) {
      return { success: false, error: { code: 'STORAGE_ENUMERATION_FAILED', message: '卷枚举失败' } }
    }

    const volumes = volumesResult.data

    // 按 stableId 匹配卷
    const matchedVolumes = volumes.filter(v => v.stableId === storageBinding.stableId)

    if (matchedVolumes.length === 0) {
      return { success: true, status: 'DRIVE_NOT_CONNECTED', binding: storageBinding }
    }

    // 不可靠身份：返回 BINDING_UNRELIABLE（不自动打开）
    if (storageBinding.identityReliable === false) {
      return { success: true, status: 'BINDING_UNRELIABLE', binding: storageBinding }
    }

    // 多个相同 serial 的卷：拒绝自动选择
    if (storageBinding.identitySource === 'volume-serial' && matchedVolumes.length > 1) {
      return { success: true, status: 'BINDING_UNRELIABLE', binding: storageBinding }
    }

    // 选择第一个已就绪的匹配卷
    const readyVol = matchedVolumes.find(v => v.isReady && v.driveLetters.length > 0)
    if (!readyVol) {
      return { success: true, status: 'DRIVE_NOT_CONNECTED', binding: storageBinding }
    }

    const currentDrive = readyVol.driveLetters[0]
    const rootWithSep = currentDrive.endsWith('\\') ? currentDrive : currentDrive + '\\'
    const candidatePath = pathApi.resolve(rootWithSep, storageBinding.relativePath)
    const normalized = pathApi.normalize(candidatePath)

    // 路径穿越检查
    if (!validateRelativePath(storageBinding.relativePath, pathApi)) {
      return { success: false, error: { code: 'PATH_TRAVERSAL_REJECTED', message: 'binding 包含非法 relativePath' } }
    }

    // 验证 candidatePath 根目录属于目标卷
    const candidateRoot = pathApi.parse(normalized).root.toUpperCase()
    const allowedRoots = readyVol.driveLetters.map(d => (d + '\\').toUpperCase())
    if (!allowedRoots.includes(candidateRoot)) {
      return { success: false, error: { code: 'PATH_TRAVERSAL_REJECTED', message: '解析路径根目录不匹配目标卷' } }
    }

    // 检查文件/目录存在
    try {
      if (!fs.existsSync(normalized)) {
        return { success: true, status: 'RESOURCE_NOT_FOUND', binding: storageBinding }
      }
    } catch {
      return { success: true, status: 'RESOURCE_NOT_FOUND', binding: storageBinding }
    }

    return { success: true, status: 'AVAILABLE', resolvedPath: normalized }
  }

  // ------------------------------------------------------------------
  // rebind-storage
  // ------------------------------------------------------------------
  async function createRebinding(reference, newPath) {
    if (!reference || !reference.resourceId || !reference.resourceType) {
      return { success: false, error: { code: 'INVALID_ARGUMENT', message: 'reference 不完整' } }
    }

    if (typeof newPath !== 'string' || newPath.trim() === '') {
      return { success: false, error: { code: 'INVALID_ARGUMENT', message: 'newPath 必须是非空字符串' } }
    }

    let entryKind
    try {
      const stat = fs.statSync(newPath)
      entryKind = stat.isDirectory() ? 'directory' : 'file'
    } catch {
      return { success: false, error: { code: 'PATH_NOT_FOUND', message: 'newPath 不存在' } }
    }

    const volResult = await getFreshPathInfo(newPath)
    if (!volResult.success) return volResult

    const vol = volResult.data.matchedVolume
    if (!vol.stableId) {
      return { success: false, error: { code: 'INVALID_ARGUMENT', message: '卷没有稳定标识' } }
    }

    // 计算 relativePath
    const root = pathApi.parse(newPath).root
    const relativePath = pathApi.relative(root, newPath)

    if (!validateRelativePath(relativePath, pathApi)) {
      return { success: false, error: { code: 'PATH_TRAVERSAL_REJECTED', message: '路径包含非法穿越' } }
    }

    const now = new Date().toISOString()
    const binding = {
      version: 1,
      stableId: vol.stableId,
      identitySource: vol.identitySource,
      identityReliable: vol.identityReliable,
      entryKind,
      relativePath,
      originalDriveLetter: vol.driveLetter,
      volumeLabelHint: vol.volumeLabel || null,
      createdAt: now,  // rebind 时 createdAt 设为 now（由 Repository 在首次创建时保留原值）
      updatedAt: now,
    }

    return { success: true, data: { binding } }
  }

  return { createStorageBinding, createStorageBindingsBatch, resolveResourcePath, createRebinding }
}

module.exports = { createStorageBindingService }
