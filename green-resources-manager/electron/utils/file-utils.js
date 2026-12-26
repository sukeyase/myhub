/**
 * ============================================================================
 * 文件操作工具模块 (File Utilities)
 * ============================================================================
 * 
 * 功能说明：
 * 本模块提供了文件操作相关的工具函数，包括读写 JSON 文件、普通文件、
 * 目录操作等功能。所有文件操作都包含错误处理和验证。
 * 
 * 主要功能：
 * 1. JSON 文件读写（带原子性写入和备份机制）
 * 2. 普通文件读写
 * 3. 文件删除
 * 4. 目录创建和管理
 * 5. 文件统计信息获取
 * 6. 缩略图保存（base64 转图片）
 * 7. 文本文件读取
 * 
 * 导出的函数：
 * - writeJsonFile()       写入 JSON 文件（带原子性写入和备份）
 * - readJsonFile()        读取 JSON 文件
 * - writeFile()           写入普通文件（Buffer）
 * - saveThumbnail()       保存缩略图（base64 dataURL 转图片）
 * - deleteFile()          删除文件
 * - ensureDirectory()     确保目录存在（不存在则创建）
 * - listFiles()           列出目录中的文件
 * - getFileStats()        获取文件统计信息
 * - readTextFile()        读取文本文件内容
 * 
 * ============================================================================
 */

const fs = require('fs')
const path = require('path')
const { MAX_BACKUP_FILES } = require('./constants')
const { resolveJsonFilePath } = require('./path-resolution')
const { resolveAppDataPath } = require('./data-root')
const destructivePathGuard = require('./destructive-path-guard')

const pendingJsonWrites = new Map()
const jsonBackupSuffix = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-\d+)?$/

async function keepRecentJsonBackups(target) {
  const dir = path.dirname(target)
  const prefix = path.basename(target) + '.backup.'
  const entries = await fs.promises.readdir(dir, { withFileTypes: true })
  const backups = entries
    .filter(entry => entry.isFile() && entry.name.startsWith(prefix) && jsonBackupSuffix.test(entry.name.slice(prefix.length)))
    .sort((left, right) => {
      const leftStamp = left.name.slice(prefix.length)
      const rightStamp = right.name.slice(prefix.length)
      const timeOrder = rightStamp.slice(0, 24).localeCompare(leftStamp.slice(0, 24))
      if (timeOrder) return timeOrder
      return Number(rightStamp.slice(25)) - Number(leftStamp.slice(25))
    })

  for (const entry of backups.slice(MAX_BACKUP_FILES)) {
    await fs.promises.unlink(path.join(dir, entry.name))
  }
}

async function backUpJsonTarget(target) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  for (let suffix = 0; ; suffix++) {
    const backup = target + '.backup.' + stamp + (suffix ? '-' + suffix : '')
    try {
      await fs.promises.copyFile(target, backup, fs.constants.COPYFILE_EXCL)
      return true
    } catch (error) {
      if (error.code === 'ENOENT') return false
      if (error.code !== 'EEXIST') {
        console.warn('无法创建 JSON 备份:', error.message)
        return false
      }
    }
  }
}

async function commitJsonFile(target, content) {
  let staging
  try {
    const dir = path.dirname(target)
    await fs.promises.mkdir(dir, { recursive: true })
    const current = await fs.promises.lstat(target).catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (current && !current.isFile()) return { success: false, error: 'JSON 写入目标必须是普通文件' }

    const candidate = path.join(dir, '.json-write-' + require('node:crypto').randomUUID() + '.tmp')
    const file = await fs.promises.open(candidate, 'wx', current?.mode)
    staging = candidate
    try {
      await file.writeFile(content, 'utf8')
      await file.sync()
    } finally {
      await file.close()
    }

    const backedUp = current && await backUpJsonTarget(target)
    await fs.promises.rename(staging, target)
    staging = undefined
    if (backedUp) {
      try {
        await keepRecentJsonBackups(target)
      } catch (error) {
        console.warn('无法清理旧 JSON 备份:', error.message)
      }
    }
    return { success: true }
  } catch (error) {
    return { success: false, error: error.message }
  } finally {
    if (staging) {
      try {
        await fs.promises.unlink(staging)
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('无法清理 JSON 临时文件:', error.message)
      }
    }
  }
}

async function writeJsonFile(filePath, data) {
  let resolved
  try {
    resolved = resolveJsonFilePath(filePath, { forWrite: true, forIO: true })
  } catch (error) {
    return { success: false, error: error.message }
  }
  if (!resolved.path) return { success: false, error: resolved.error || '无效的文件路径' }

  let content
  try {
    content = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
    JSON.parse(content)
  } catch (error) {
    return { success: false, error: '无效的 JSON 数据: ' + error.message }
  }

  const normalized = path.normalize(resolved.path)
  const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized
  const previous = pendingJsonWrites.get(key) || Promise.resolve()
  const operation = previous.then(() => commitJsonFile(resolved.path, content))
  pendingJsonWrites.set(key, operation)
  try {
    return await operation
  } finally {
    if (pendingJsonWrites.get(key) === operation) pendingJsonWrites.delete(key)
  }
}

async function readJsonFile(filePath) {
  try {
    const resolved = resolveJsonFilePath(filePath, { forIO: true })
    if (!resolved.path) return { success: false, error: resolved.error || '无效的文件路径' }
    const content = await fs.promises.readFile(resolved.path, 'utf8')
    return { success: true, data: JSON.parse(content) }
  } catch (error) {
    return { success: false, error: error.code === 'ENOENT' ? '文件不存在' : error.message }
  }
}

async function persistUniqueCover(coversDirectory, resourceId, extension, persist, assertWriteAuthorized) {
  assertWriteAuthorized?.()
  await fs.promises.mkdir(coversDirectory, { recursive: true })
  const timestamp = Date.now()

  for (let attempt = 0; ; attempt += 1) {
    const suffix = attempt === 0 ? '' : `_${attempt}`
    const filename = `cover_${resourceId}_${timestamp}${suffix}${extension}`
    const coverPath = path.join(coversDirectory, filename)

    try {
      assertWriteAuthorized?.()
      await persist(coverPath)
      return coverPath
    } catch (error) {
      if (!error || error.code !== 'EEXIST') throw error
    }
  }
}

/**
 * 写入普通文件（Buffer）
 * @param {string} filePath - 文件路径
 * @param {Buffer|ArrayBuffer|Uint8Array} buffer - 要写入的数据
 * @returns {Promise<Object>} { success: boolean, error?: string }
 */
async function writeFile(filePath, buffer) {
  try {
    const destination = resolveAppDataPath(filePath)
    await fs.promises.mkdir(path.dirname(destination), { recursive: true })
    await fs.promises.writeFile(destination, buffer)
    return { success: true }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

/**
 * 保存缩略图（base64 dataURL 转图片）
 * @param {string} filePath - 文件路径
 * @param {string} dataUrl - base64 dataURL
 * @returns {Promise<Object>} { success: boolean, error?: string }
 */
async function saveThumbnail(filePath, dataUrl) {
  try {
    if (typeof dataUrl !== 'string' || !/^data:image\//i.test(dataUrl)) {
      throw new Error('无效的 dataURL 格式')
    }

    const base64 = dataUrl.split(',')[1]
    if (!base64) throw new Error('无法从 dataURL 中提取 base64 数据')

    return await writeFile(filePath, Buffer.from(base64, 'base64'))
  } catch (error) {
    return { success: false, error: error.message }
  }
}

/** 破坏性路径守卫配置（main.js 可注入；默认基于 process.cwd() 构建） */
let deleteGuardConfig = null

/**
 * 注入破坏性路径守卫配置（生产在 main.js 启动时调用；测试亦可注入）。
 * @param {object} cfg - destructive-path-guard.buildGuardConfig() 的返回值
 */
function setDeleteGuardConfig(cfg) {
  deleteGuardConfig = cfg
}

function getDeleteGuardConfig() {
  if (!deleteGuardConfig) {
    const appRoot = process.cwd()
    // Round 5B-Fix 3：dataDirectory 取 sqlite 单一事实来源（默认 + 自定义存档 + 临时覆盖）；
    // 临时目录由 buildGuardConfig 自动收窄到 %TEMP%\GreenResourcesManager。
    let dataDirectory
    try {
      dataDirectory = require('../database/sqlite').getSaveDataDirectory()
    } catch (error) {
      if (require('./data-root').usesRedirectedStorage()) throw error
      dataDirectory = path.join(appRoot, 'SaveData')
    }
    deleteGuardConfig = destructivePathGuard.buildGuardConfig({
      dataDirectory,
      appRoot,
      tempDir: require('os').tmpdir(),
    })
  }
  // Linux admission must never reuse a cached real-data root after an isolated
  // run starts, or after selected storage becomes unavailable. Absolute renderer
  // paths do not pass through relative SaveData resolution, so check here too.
  if (process.platform === 'linux') {
    const roots = require('./data-root')
    if (roots.usesRedirectedStorage()
        && deleteGuardConfig.dataDirectory !== roots.getSelectedSaveDataDir()) {
      throw new Error('Delete storage root is unavailable or changed')
    }
    const isolatedRoot = roots.getTempDataRoot()
    if (isolatedRoot) {
      // An isolated run must not clean the shared production temp namespace.
      const withinIsolation = (root) => destructivePathGuard.isInside(root, isolatedRoot)
      return {
        ...deleteGuardConfig,
        trustedRoots: deleteGuardConfig.trustedRoots.filter(withinIsolation),
        linuxOwnedRoots: (deleteGuardConfig.linuxOwnedRoots || []).filter(withinIsolation),
        linuxOwnedFileRoots: (deleteGuardConfig.linuxOwnedFileRoots || []).filter(withinIsolation),
      }
    }
  }
  return deleteGuardConfig
}

/** 稳定公开拒绝文案（不泄露具体路径） */
const FORBIDDEN_DELETE_MESSAGE = '拒绝删除受保护路径'

/**
 * 删除文件（Round 5B-Fix 2：先经破坏性路径守卫校验，拒绝盘符根/UNC/系统目录/
 * SaveData 根/数据库/设置/符号链接越界等危险目标；合法缓存/缩略图/备份删除放行）。
 * @param {string} filePath - 文件路径
 * @returns {Promise<Object>} { success: boolean, code?: string, error?: string }
 */
async function deleteFile(filePath) {
  try {
    filePath = resolveAppDataPath(filePath)
    const guarded = destructivePathGuard.assertSafeDeletePath(filePath, getDeleteGuardConfig(), { kind: 'file' })
    if (!guarded.ok) {
      return { success: false, code: guarded.code, error: FORBIDDEN_DELETE_MESSAGE }
    }
    if (fs.existsSync(guarded.resolved)) {
      fs.unlinkSync(guarded.resolved)
    }
    return { success: true }
  } catch (error) {
    console.error('删除文件失败:', error)
    return { success: false, error: error.message }
  }
}

/**
 * 删除目录（Round 5B-Fix 2：先经破坏性路径守卫校验，拒绝盘符根/UNC/系统目录/
 * SaveData 根/应用根/符号链接越界等危险目标；合法 CustomPages 等应用内子目录删除放行）。
 * @param {string} dirPath - 目录路径
 * @returns {Promise<Object>} { success: boolean, code?: string, error?: string }
 */
async function deleteDirectory(dirPath) {
  try {
    dirPath = resolveAppDataPath(dirPath)
    // 验证输入
    if (!dirPath || typeof dirPath !== 'string') {
      return { success: false, error: '无效的目录路径' }
    }

    const guarded = destructivePathGuard.assertSafeDeletePath(dirPath, getDeleteGuardConfig(), { kind: 'directory' })
    if (!guarded.ok) {
      return { success: false, code: guarded.code, error: FORBIDDEN_DELETE_MESSAGE }
    }

    // 检查目录是否存在
    if (!fs.existsSync(guarded.resolved)) {
      return {
        success: false,
        error: '目录不存在'
      }
    }

    // 检查目录权限（可选）
    try {
      fs.accessSync(guarded.resolved, fs.constants.W_OK)
    } catch (accessError) {
      return {
        success: false,
        error: '无权限删除目录'
      }
    }

    // 执行删除操作
    fs.rmSync(guarded.resolved, { recursive: true, force: false })

    return { success: true }
  } catch (error) {
    console.error('删除目录失败:', error)
    return { success: false, error: error.message }
  }
}

async function ensureDirectory(dirPath) {
  try {
    const target = resolveAppDataPath(dirPath)
    await fs.promises.mkdir(target, { recursive: true })
    return { success: true }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

async function listFiles(dirPath) {
  try {
    const target = resolveAppDataPath(dirPath)
    return { success: true, files: await fs.promises.readdir(target) }
  } catch (error) {
    return { success: false, files: [], error: error.code === 'ENOENT' ? '目录不存在' : error.message }
  }
}

async function getFileStats(filePath) {
  try {
    const target = resolveAppDataPath(filePath)
    if (!target) return { success: false, error: '文件路径不能为空' }
    const stats = await fs.promises.stat(target)
    return {
      success: true,
      size: stats.size,
      sizeKB: Math.round(stats.size / 1024 * 100) / 100,
      sizeMB: Math.round(stats.size / (1024 * 1024) * 100) / 100,
      birthtime: stats.birthtime,
      mtime: stats.mtime,
      atime: stats.atime,
      isFile: stats.isFile(),
      isDirectory: stats.isDirectory(),
    }
  } catch (error) {
    return { success: false, error: error.code === 'ENOENT' ? '文件不存在' : error.message }
  }
}

async function readTextFile(filePath) {
  try {
    const target = resolveAppDataPath(filePath)
    if (!target) return { success: false, error: '文件路径不能为空' }
    const file = await fs.promises.open(target, 'r')
    try {
      const bytes = await file.readFile()
      const content = bytes.toString('utf8')
      return {
        success: true,
        content,
        fileSize: bytes.length,
        wordCount: content.replace(/\s+/g, '').length,
        encoding: 'utf-8',
      }
    } finally {
      await file.close()
    }
  } catch (error) {
    return { success: false, error: error.code === 'ENOENT' ? '文件不存在' : error.message }
  }
}

async function searchMatchingFiles(rootDir, extensions) {
  try {
    const root = resolveAppDataPath(rootDir)
    return await require('../services/import-scanner').searchMatchingFiles(root, extensions)
  } catch (error) {
    return { success: false, error: error.message }
  }
}

/**
 * 保存封面图片到指定的 cover 文件夹
 * @param {string} sourceImagePath - 源图片路径
 * @param {string} saveDataDir - SaveData 目录路径
 * @param {string} resourceType - 资源类型 (games, images, videos, novels, audio, software, website, other)
 * @param {string} resourceId - 资源 ID
 * @returns {Promise<Object>} { success: boolean, coverPath?: string, error?: string }
 */
async function saveCoverToFolder(sourceImagePath, saveDataDir, resourceType, resourceId, assertWriteAuthorized) {
  try {
    if (!sourceImagePath || !saveDataDir || !resourceType || !resourceId) {
      throw new Error('缺少必要参数')
    }

    try {
      await fs.promises.access(sourceImagePath)
    } catch {
      throw new Error('源图片文件不存在')
    }

    const root = resolveAppDataPath(saveDataDir)
    const coversDirectory = path.join(root, resourceType, 'covers')
    const extension = path.extname(sourceImagePath) || '.jpg'
    const destination = await persistUniqueCover(
      coversDirectory,
      resourceId,
      extension,
      (coverPath) => fs.promises.copyFile(sourceImagePath, coverPath, fs.constants.COPYFILE_EXCL),
      assertWriteAuthorized,
    )

    try {
      await fs.promises.access(destination)
    } catch {
      throw new Error('封面文件复制失败')
    }

    return { success: true, coverPath: path.relative(root, destination).split(path.sep).join('/') }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

/**
 * 从 DataURL 保存封面图片到指定的 cover 文件夹
 * @param {string} dataUrl - base64 dataURL
 * @param {string} saveDataDir - SaveData 目录路径
 * @param {string} resourceType - 资源类型
 * @param {string} resourceId - 资源 ID
 * @returns {Promise<Object>} { success: boolean, coverPath?: string, error?: string }
 */
async function saveCoverFromDataUrl(dataUrl, saveDataDir, resourceType, resourceId, assertWriteAuthorized) {
  try {
    if (!dataUrl || !saveDataDir || !resourceType || !resourceId) {
      throw new Error('缺少必要参数')
    }

    const base64 = typeof dataUrl === 'string' ? dataUrl.split(',')[1] : undefined
    if (!base64) throw new Error('无效的 dataURL 格式')

    const mime = /^data:image\/([a-z0-9!#$&^_.+-]+)[;,]/i.exec(dataUrl)
    const subtype = mime ? mime[1].toLowerCase() : 'jpg'
    const extension = `.${subtype === 'jpeg' ? 'jpg' : subtype}`
    const root = resolveAppDataPath(saveDataDir)
    const coversDirectory = path.join(root, resourceType, 'covers')
    const buffer = Buffer.from(base64, 'base64')
    const destination = await persistUniqueCover(
      coversDirectory,
      resourceId,
      extension,
      (coverPath) => fs.promises.writeFile(coverPath, buffer, { flag: 'wx' }),
      assertWriteAuthorized,
    )

    try {
      await fs.promises.access(destination)
    } catch {
      throw new Error('封面文件保存失败')
    }

    return { success: true, coverPath: path.relative(root, destination).split(path.sep).join('/') }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

module.exports = {
  writeJsonFile,
  readJsonFile,
  writeFile,
  saveThumbnail,
  deleteFile,
  deleteDirectory,
  setDeleteGuardConfig,
  ensureDirectory,
  listFiles,
  getFileStats,
  readTextFile,
  searchMatchingFiles,
  saveCoverToFolder,
  saveCoverFromDataUrl
}

