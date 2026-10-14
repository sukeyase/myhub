/**
 * Availability Resolver（Phase 17 Round 2 验收整改 v4 §6.2；Phase 18 Round 1 §七）
 *
 * 无副作用批量静默解析资源/文件夹可用性。逐条判定严格复用 storage-binding-service 语义。
 * 整个批次共享一次 listVolumes()。
 * 不弹 InsertDriveDialog、不重绑定、不执行动作、不写数据库。
 *
 * Phase 18 Round 1：
 *  - 提取共享纯判定函数 classifyEntity（不含文件系统检查）——同步/异步两条路径共用。
 *  - 保留同步 createAvailabilityResolver 既有 API 与行为不变（resolveOne 只把最后一步
 *    改为 classifyEntity 后对 candidatePath 执行 existsSync）。
 *  - 新增 createAsyncAvailabilityResolver：fs.promises.access 异步检查、有界并发 32、
 *    整批 listVolumes 恰好 1 次、单项失败隔离为 unknown。
 */

const path = require('path')
const fs = require('fs')
const { isUnboundPosixResourcePath } = require('./local-resource-path')
const { validateRelativePath } = require('../utils/storage-path-validation')

/** @param {string} s */
function isHttpUrl(s) { return typeof s === 'string' && /^https?:\/\//i.test(s) }

/** 固定磁盘：内接 SATA/NVMe/SCSI/RAID/SAS；USB/可移动为 false；未知保守 false */
function isFixedDrive(volInfo) {
  if (!volInfo) return false
  const bus = (volInfo.busType || '').toUpperCase()
  if (['SATA','NVME','SCSI','RAID','SAS'].includes(bus)) return true
  if (['USB','FIREWIRE'].includes(bus)) return false
  const media = (volInfo.mediaType || '').toUpperCase()
  if (['EXTERNAL','REMOVABLE','SD','MMC'].includes(media)) return false
  if (['FIXED','SSD','HDD'].includes(media)) return true
  return false
}

// Stable IDs belong to one enumeration snapshot, not mutable mid-batch state.
// Rebuilt for each batch; arrays retain duplicate IDs and enumeration order.
// Malformed enumeration entries keep the original per-entity fail-safe path.
function indexVolumesByStableId(volumes) {
  const index = new Map()
  try {
    for (const volume of volumes) {
      const stableId = volume.stableId
      const matches = index.get(stableId)
      if (matches) matches.push(volume)
      else index.set(stableId, [volume])
    }
    return index
  } catch (_) { return null }
}

/**
 * 共享纯判定链（不含任何文件系统检查）。同步 resolveOne 与异步 resolveOneAsync 共用，
 * candidatePath 在此一次性构造，异步分支绝不二次构造路径。
 *
 * @param {object} entity  { resourcePath?, _physicalFolderPath?, storageBinding?, _storageBinding? }
 * @param {object[]} volumes
 * @param {boolean} volumeEnumerationSucceeded
 * @param {object} [pathApi=path.win32]
 * @param {Map|null} [volumesByStableId]
 * @param {boolean} [localPathFallback=false] Internal batch capability: Linux + explicit UNSUPPORTED.
 * @returns {{ status: 'available'|'missing'|'drive-offline'|'unknown' }}
 *        | { status: 'needs_fs_check', candidatePath: string }
 *
 * 完整判定链（13 步语义）：
 *   1. HTTP/HTTPS → available（不执行 fs）
 *   2. 空/非字符串路径 → unknown
 *   2b. 卷枚举失败 → unknown；仅 Linux 明确 UNSUPPORTED 时检查无绑定 POSIX 路径
 *   3. 无 StorageBinding 或 stableId 为假：
 *      a. 从原始 resourcePath 解析盘符根
 *      b. 在本批卷中匹配该盘符根
 *      c. 匹配到且为固定盘 → needs_fs_check，candidatePath = 原始 resourcePath（关键契约）
 *      d. 否则 → unknown
 *   4-13. 有 StorageBinding：
 *      version!==1 → unknown；relativePath 缺失且非空串 → unknown；
 *      stableId 无匹配卷 → drive-offline；identityReliable===false → unknown；
 *      volume-serial 且匹配卷 >1 → unknown；无 ready 卷 → drive-offline；
 *      validateRelativePath 失败 → unknown；normalized 根不在 readyVol.driveLetters → unknown；
 *      全部通过 → needs_fs_check，candidatePath = normalized
 */
function classifyEntity(entity, volumes, volumeEnumerationSucceeded, pathApi = path.win32, volumesByStableId = null, localPathFallback = false) {
  try {
    const rp = entity.resourcePath || entity._physicalFolderPath || null
    const binding = entity.storageBinding || entity._storageBinding || null

    // 1. http/https URL → always available
    if (isHttpUrl(rp)) return { status: 'available' }

    // 2. 空/非字符串 → unknown
    if (!rp || typeof rp !== 'string') return { status: 'unknown' }

    // 2b. Enumeration failure stays unknown except explicit Linux unsupported fallback.
    if (!volumeEnumerationSucceeded) {
      // Only an explicit unsupported Linux enumeration permits legacy local paths.
      // Any present binding must retain its identity guard, even malformed/falsy ones.
      if (localPathFallback && entity.storageBinding == null && entity._storageBinding == null &&
          isUnboundPosixResourcePath(null, rp)) {
        return { status: 'needs_fs_check', candidatePath: rp, localPathCheck: true }
      }
      return { status: 'unknown' }
    }

    // 3. 无 binding → 尝试按盘符根匹配本批次枚举卷
    if (!binding || !binding.stableId) {
      const candidateRoot = pathApi.parse(rp).root.toUpperCase()
      const matched = volumes.filter(v => {
        const dls = v.driveLetters && v.driveLetters.length > 0 ? v.driveLetters : (v.driveLetter ? [v.driveLetter] : [])
        return dls.some(dl => (dl + '\\').toUpperCase() === candidateRoot)
      })
      const fixed = matched.some(v => isFixedDrive(v))
      if (fixed) {
        // 关键：candidatePath 是原始 resourcePath，不是二次构造的路径
        return { status: 'needs_fs_check', candidatePath: rp }
      }
      return { status: 'unknown' }
    }

    // 4-13: 有 binding 的判定链
    if (binding.version !== 1) return { status: 'unknown' }
    if (!binding.relativePath && binding.relativePath !== '') return { status: 'unknown' }

    const matchedVolumes = volumesByStableId
      ? (volumesByStableId.get(binding.stableId) || [])
      : volumes.filter(v => v.stableId === binding.stableId)
    if (matchedVolumes.length === 0) return { status: 'drive-offline' }
    if (binding.identityReliable === false) return { status: 'unknown' }
    if (binding.identitySource === 'volume-serial' && matchedVolumes.length > 1) return { status: 'unknown' }

    const readyVol = matchedVolumes.find(v => v.isReady && v.driveLetters && v.driveLetters.length > 0)
    if (!readyVol) return { status: 'drive-offline' }

    if (!validateRelativePath(binding.relativePath, pathApi)) return { status: 'unknown' }

    const currentDrive = readyVol.driveLetters[0]
    const rootWithSep = currentDrive.endsWith('\\') ? currentDrive : currentDrive + '\\'
    const normalized = pathApi.normalize(pathApi.resolve(rootWithSep, binding.relativePath))
    const candidateRoot = pathApi.parse(normalized).root.toUpperCase()
    const allowedRoots = readyVol.driveLetters.map(d => (d + '\\').toUpperCase())
    if (!allowedRoots.includes(candidateRoot)) return { status: 'unknown' }

    return { status: 'needs_fs_check', candidatePath: normalized }
  } catch (_) { return { status: 'unknown' } }
}

function permitsLinuxLocalPaths(platform, result) {
  return platform === 'linux' && result && result.success === false &&
    result.error && result.error.code === 'UNSUPPORTED'
}

function localPathErrorStatus(err) {
  return err && (err.code === 'ENOENT' || err.code === 'ENOTDIR') ? 'missing' : 'unknown'
}

function createAvailabilityResolver({ listVolumes, pathApi = path.win32, fsApi = fs, platform = process.platform }) {
  /**
   * @param {object} entity
   * @param {object[]} volumes
   * @param {boolean} volumeEnumerationSucceeded — did listVolumes succeed?
   * @returns {'available'|'missing'|'drive-offline'|'unknown'}
   */
  function resolveOne(entity, volumes, volumeEnumerationSucceeded, volumesByStableId = null, localPathFallback = false) {
    try {
      const result = classifyEntity(entity, volumes, volumeEnumerationSucceeded, pathApi, volumesByStableId, localPathFallback)
      if (result.status !== 'needs_fs_check') return result.status
      if (result.localPathCheck) {
        try {
          const stat = fsApi.statSync(result.candidatePath)
          if (!stat.isFile() && !stat.isDirectory()) return 'unknown'
          fsApi.accessSync(result.candidatePath, fs.constants.R_OK)
          return 'available'
        } catch (err) { return localPathErrorStatus(err) }
      }
      try { return fsApi.existsSync(result.candidatePath) ? 'available' : 'missing' }
      catch (_) { return 'unknown' }
    } catch (_) { return 'unknown' }
  }

  /** One enumeration per batch; only explicit Linux UNSUPPORTED enables local fallback. */
  async function resolveAvailabilityBatch(entities) {
    if (!Array.isArray(entities) || entities.length === 0) return new Map()

    let localPathFallback = false
    let volumes = []
    let volumeEnumerationSucceeded = true
    try {
      const result = await listVolumes()
      if (result && result.success && Array.isArray(result.data)) volumes = result.data
      else {
        volumeEnumerationSucceeded = false
        localPathFallback = permitsLinuxLocalPaths(platform, result)
      }
    } catch (_) { volumeEnumerationSucceeded = false }

    const volumesByStableId = indexVolumesByStableId(volumes)
    const map = new Map()
    for (let i = 0; i < entities.length; i++) {
      map.set(i, resolveOne(entities[i], volumes, volumeEnumerationSucceeded, volumesByStableId, localPathFallback))
    }
    return map
  }

  return { resolveAvailabilityBatch, resolveOne }
}

// ===== 异步 Availability Resolver（Phase 18 Round 1 §7.2-C）=====

const DEFAULT_ASYNC_CONCURRENCY = 32
const MAX_ASYNC_CONCURRENCY = 100

/**
 * 有界并发异步批量解析。
 *  - fs.promises.access 替代 existsSync（不阻塞事件循环）
 *  - 整批恰好 1 次 listVolumes()
 *  - 单项失败隔离：ENOENT → missing；EACCES/EPERM/其他 → unknown
 *  - candidatePath 由共享 classifyEntity 一次性构造，此处绝不二次构造
 *  - concurrency 必须为正整数并设安全上限（非法值回退默认 32，绝不造成死循环/死锁）
 */
function createAsyncAvailabilityResolver({
  listVolumes,
  pathApi = path.win32,
  fsPromisesApi = fs.promises,
  concurrency = DEFAULT_ASYNC_CONCURRENCY,
  platform = process.platform,
} = {}) {
  let batchSize = DEFAULT_ASYNC_CONCURRENCY
  if (typeof concurrency === 'number' && Number.isFinite(concurrency) && Number.isInteger(concurrency) && concurrency > 0) {
    batchSize = Math.min(concurrency, MAX_ASYNC_CONCURRENCY)
  }

  /**
   * @param {object} entity
   * @param {object[]} volumes
   * @param {boolean} volumeOk
   * @returns {Promise<'available'|'missing'|'drive-offline'|'unknown'>}
   */
  async function resolveOneAsync(entity, volumes, volumeOk, volumesByStableId = null, localPathFallback = false) {
    try {
      const result = classifyEntity(entity, volumes, volumeOk, pathApi, volumesByStableId, localPathFallback)
      if (result.status !== 'needs_fs_check') return result.status

      if (result.localPathCheck) {
        try {
          const stat = await fsPromisesApi.stat(result.candidatePath)
          if (!stat.isFile() && !stat.isDirectory()) return 'unknown'
          await fsPromisesApi.access(result.candidatePath, fs.constants.R_OK)
          return 'available'
        } catch (err) { return localPathErrorStatus(err) }
      }

      // candidatePath 已由 classifyEntity 一次性产生——不在此重新构造
      await fsPromisesApi.access(result.candidatePath, fs.constants ? fs.constants.F_OK : 0)
      return 'available'
    } catch (err) {
      if (err && err.code === 'ENOENT') return 'missing'
      return 'unknown' // EACCES/EPERM/其他 → 单项隔离
    }
  }

  /**
   * @param {Array<object>} entities
   * @returns {Promise<Map<number, 'available'|'missing'|'drive-offline'|'unknown'>>}
   */
  async function resolveAvailabilityBatchAsync(entities) {
    if (!Array.isArray(entities) || entities.length === 0) return new Map()

    let localPathFallback = false
    let volumes = []
    let volumeOk = true
    try {
      const result = await listVolumes()
      if (result && result.success && Array.isArray(result.data)) volumes = result.data
      else {
        volumeOk = false
        localPathFallback = permitsLinuxLocalPaths(platform, result)
      }
    } catch (_) { volumeOk = false }

    const volumesByStableId = indexVolumesByStableId(volumes)
    // Refill a completed slot immediately instead of waiting for the slowest
    // access in a fixed chunk. Each worker awaits its own access, so the same
    // concurrency limit applies even when accesses settle out of order.
    const statuses = new Array(entities.length)
    let nextIndex = 0
    async function worker() {
      while (nextIndex < entities.length) {
        const index = nextIndex++
        statuses[index] = await resolveOneAsync(entities[index], volumes, volumeOk, volumesByStableId, localPathFallback)
      }
    }
    await Promise.all(Array.from({ length: Math.min(batchSize, entities.length) }, () => worker()))

    // Preserve the public Map's input-order iteration, not completion order.
    const statusMap = new Map()
    for (let i = 0; i < statuses.length; i++) statusMap.set(i, statuses[i])
    return statusMap
  }

  return { resolveAvailabilityBatchAsync, resolveOneAsync }
}

module.exports = { createAvailabilityResolver, createAsyncAvailabilityResolver, classifyEntity }
