/**
 * @module FileHandlers
 * @description 管理应用程序的文件操作相关的 IPC 处理器。
 *
 * 主要功能:
 * 1. 提供 JSON 文件的读写操作（通过 fileUtils）。
 * 2. 提供普通文件的读写、删除操作（通过 fileUtils）。
 * 3. 提供目录操作（创建、列表、统计等）。
 * 4. 提供文件统计信息获取。
 * 5. 提供文件夹大小计算。
 * 6. 提供图片文件列表功能。
 * 7. 提供备份存档目录功能。
 * 8. 注册与文件操作相关的 IPC 处理器。
 *
 * 导出的函数:
 * - `registerIpcHandlers(ipcMain, fileUtils, pathUtils)`: 注册 IPC 处理器。
 *
 * IPC 处理器:
 * - `write-json-file`: 写入 JSON 文件。
 * - `read-json-file`: 读取 JSON 文件。
 * - `delete-file`: 删除文件。
 * - `ensure-directory`: 确保目录存在。
 * - `write-file`: 写入普通文件。
 * - `save-thumbnail`: 保存缩略图。
 * - `list-files`: 列出目录文件。
 * - `get-file-stats`: 获取文件统计信息。
 * - `read-text-file`: 读取文本文件。
 * - `open-file-folder`: 打开文件所在文件夹。
 * - `check-file-exists`: 检查文件是否存在。
 * - `get-folder-size`: 获取文件夹大小。
 * - `list-image-files`: 列出图片文件。
 * - `backup-save-data-directory`: 备份存档目录。
 */

const fs = require('fs')
const { secureHandle } = require('../utils/ipc-gate')
const path = require('path')
const { shell } = require('electron')
const { MAX_BACKUP_FILES } = require('../utils/constants')
const { sortComicPageNames } = require('../utils/comic-page-list')
const { normalizePath } = require('../utils/path-utils')

/** CBZ/ZIP 漫画包扩展名 */
const CBZ_ARCHIVE_EXT = ['.cbz', '.zip']

function isCoverSegment(value) {
  return typeof value === 'string' && value.length > 0 && value !== '.' && value !== '..' &&
    !/[/\\:<>"|?*\u0000-\u001f]/.test(value) && !/[. ]$/.test(value)
}

function existingCoverDirectory(root, target) {
  let deepest = root
  for (const directory of [root, path.dirname(target), target]) {
    let stat
    try {
      stat = fs.lstatSync(directory)
    } catch (error) {
      if (directory === root || error.code !== 'ENOENT') throw error
      continue
    }
    if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(directory, fs.realpathSync(directory)) !== '') {
      throw new Error('COVER_DESTINATION_UNAVAILABLE')
    }
    deepest = directory
  }
  return deepest
}

function coverSourceIdentity(sourcePath) {
  if (!path.isAbsolute(sourcePath)) throw new Error('COVER_SOURCE_UNAVAILABLE')
  const stat = fs.lstatSync(sourcePath, { bigint: true })
  if (!stat.isFile() || stat.isSymbolicLink() || path.relative(sourcePath, fs.realpathSync(sourcePath)) !== '') {
    throw new Error('COVER_SOURCE_UNAVAILABLE')
  }
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
}

/**
 * 注册与文件操作相关的 IPC 处理器。
 * @param {Object} ipcMain - Electron 的 ipcMain 对象。
 * @param {Object} fileUtils - file-utils 模块。
 * @param {Object} pathUtils - path-utils 模块（可选，用于某些路径操作）。
 */
function registerIpcHandlers(ipcMain, fileUtils, pathUtils, { loadSourceRules } = {}) {
  // JSON 文件操作
  secureHandle(ipcMain, 'write-json-file', async (event, filePath, data) => {
    return await fileUtils.writeJsonFile(filePath, data)
  })

  secureHandle(ipcMain, 'read-json-file', async (event, filePath) => {
    return await fileUtils.readJsonFile(filePath)
  })

  secureHandle(ipcMain, 'delete-file', async (event, filePath) => {
    return await fileUtils.deleteFile(filePath)
  })

  secureHandle(ipcMain, 'delete-directory', async (event, dirPath) => {
    return await fileUtils.deleteDirectory(dirPath)
  })

  secureHandle(ipcMain, 'ensure-directory', async (event, dirPath) => {
    return await fileUtils.ensureDirectory(dirPath)
  })

  // 普通文件操作
  secureHandle(ipcMain, 'write-file', async (event, filePath, buffer) => {
    return await fileUtils.writeFile(filePath, buffer)
  })

  secureHandle(ipcMain, 'save-thumbnail', async (event, filePath, dataUrl) => {
    return await fileUtils.saveThumbnail(filePath, dataUrl)
  })

  secureHandle(ipcMain, 'list-files', async (event, dirPath) => {
    return await fileUtils.listFiles(dirPath)
  })

  secureHandle(ipcMain, 'search-matching-files', async (event, rootDir, extensions) => {
    if (!loadSourceRules) return await fileUtils.searchMatchingFiles(rootDir, extensions)
    try {
      const { createSourcePathEvaluator } = require('../services/library-source-policy')
      const { searchMatchingFiles } = require('../services/import-scanner')
      const { resolveAppDataPath } = require('../utils/data-root')
      return await searchMatchingFiles(path.resolve(resolveAppDataPath(rootDir)), extensions, createSourcePathEvaluator(await loadSourceRules()))
    } catch {
      return { success: false, error: '扫描处理失败' }
    }
  })

  secureHandle(ipcMain, 'get-file-stats', async (event, filePath) => {
    return await fileUtils.getFileStats(filePath)
  })

  secureHandle(ipcMain, 'read-text-file', async (event, filePath) => {
    return await fileUtils.readTextFile(filePath)
  })

  // 打开文件所在文件夹
  secureHandle(ipcMain, 'open-file-folder', async (event, filePath) => {
    try {
      filePath = require('../utils/data-root').resolveAppDataPath(filePath)
      if (!filePath) {
        return { success: false, error: '文件路径不能为空' }
      }

      // 检查文件是否存在
      if (!fs.existsSync(filePath)) {
        return { success: false, error: '文件不存在' }
      }

      // 获取文件所在目录
      const dirPath = path.dirname(filePath)

      // 使用 shell 打开文件夹并选中文件
      await shell.showItemInFolder(filePath)

      console.log('已打开文件夹:', dirPath)
      return { success: true, folderPath: dirPath }
    } catch (error) {
      console.error('打开文件夹失败:', error)
      return { success: false, error: error.message }
    }
  })

  async function checkPath(filePath) {
    const selectedPath = require('../utils/data-root').resolveAppDataPath(filePath)
    if (typeof selectedPath !== 'string' || selectedPath.trim() === '') {
      return { success: false, error: '无效的文件路径' }
    }

    const normalizedPath = pathUtils ? pathUtils.normalizePath(selectedPath) : selectedPath
    const exists = await fs.promises.access(normalizedPath).then(() => true, () => false)
    return { success: true, exists }
  }

  secureHandle(ipcMain, 'check-file-exists', async (_event, filePath) => {
    try {
      return await checkPath(filePath)
    } catch (error) {
      return { success: false, error: error.message }
    }
  })

  secureHandle(ipcMain, 'check-files-exist', async (_event, filePaths) => {
    if (!Array.isArray(filePaths) || filePaths.length > 128) return { success: false }
    const results = await Promise.all(filePaths.map(async filePath => {
      try {
        const result = await checkPath(filePath)
        return result.success ? result.exists : null
      } catch {
        return null
      }
    }))
    return { success: true, results }
  })

  secureHandle(ipcMain, 'get-folder-size', async (_event, filePath) => {
    try {
      const resolved = require('../utils/data-root').resolveAppDataPath(filePath)
      if (typeof resolved !== 'string' || !resolved.trim()) {
        return { success: false, error: '无效的文件路径' }
      }
      const target = pathUtils ? pathUtils.normalizePath(resolved) : path.resolve(resolved)
      const size = await require('../utils/folder-size').getFolderSize(target)
      return { success: true, size }
    } catch (error) {
      return { success: false, error: error.code === 'ENOENT' ? '文件或文件夹不存在' : error.message }
    }
  })

  // 列出指定文件夹下的图片文件
  secureHandle(ipcMain, 'list-image-files', async (event, folderPath) => {
    try {
      folderPath = require('../utils/data-root').resolveAppDataPath(folderPath)
      if (!folderPath) {
        return { success: false, error: '未提供文件夹路径' }
      }

      const entries = await fs.promises.readdir(folderPath, { withFileTypes: true })
      const files = sortComicPageNames(entries.filter(entry => entry.isFile()).map(entry => entry.name))
        .map(name => path.join(folderPath, name))

      return { success: true, files }
    } catch (error) {
      console.error('列出图片文件失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 列出 CBZ/ZIP 漫画包内的图片条目（返回条目名称，用于 archive:// URL）
  secureHandle(ipcMain, 'list-image-files-in-archive', async (event, archivePath) => {
    try {
      archivePath = require('../utils/data-root').resolveAppDataPath(archivePath)
      if (!archivePath || typeof archivePath !== 'string') {
        return { success: false, error: '未提供压缩包路径' }
      }
      const ext = path.extname(archivePath).toLowerCase()
      if (!CBZ_ARCHIVE_EXT.includes(ext)) {
        return { success: false, error: '仅支持 .cbz 或 .zip 格式' }
      }
      const entryNames = await require('../utils/archive-protocol').listArchiveEntriesFast(archivePath)
      const files = sortComicPageNames(entryNames)
      return { success: true, files }
    } catch (error) {
      return { success: false, error: error.code === 'ENOENT' ? '压缩包不存在' : error.message }
    }
  })

  async function guardedCoverWrite(sourceImagePath, saveDataDir, resourceType, resourceId, writeCover) {
    const denied = { success: false, error: '封面来源或保存目录不可用' }
    try {
      const sourceTokens = require('../services/import-source-token')
      const { createSourcePathEvaluator, evaluateSourcePath } = require('../services/library-source-policy')
      const { resolveAppDataPath } = require('../utils/data-root')
      const librarySession = sourceTokens.captureLibrarySession()
      if (!librarySession || typeof saveDataDir !== 'string' || !saveDataDir.trim() ||
          !isCoverSegment(resourceType) || !isCoverSegment(resourceId)) return denied
      const root = path.resolve(resolveAppDataPath(saveDataDir))
      if (!sourceTokens.matchesLibraryDatabase(librarySession, path.join(root, 'database.db'))) return denied
      const destination = path.join(root, resourceType, 'covers')
      const rules = await loadSourceRules()
      if (!sourceTokens.isLibrarySessionCurrent(librarySession)) return denied
      const destinationPolicy = evaluateSourcePath(destination, rules)
      if (!destinationPolicy.traversable || !destinationPolicy.allowsAggregate) return denied
      const evaluate = createSourcePathEvaluator(rules)
      const directory = existingCoverDirectory(root, destination)
      if (!(await evaluate(directory)).traversable || !sourceTokens.isLibrarySessionCurrent(librarySession)) return denied
      let sourceIdentity
      if (sourceImagePath !== null) {
        if (!(await evaluate(sourceImagePath)).traversable || !sourceTokens.isLibrarySessionCurrent(librarySession)) return denied
        sourceIdentity = coverSourceIdentity(sourceImagePath)
      }
      const authorizeWrite = () => {
        if (!sourceTokens.isLibrarySessionCurrent(librarySession)) throw new Error('COVER_SESSION_EXPIRED')
        existingCoverDirectory(root, destination)
        if (sourceImagePath !== null && sourceIdentity !== coverSourceIdentity(sourceImagePath)) {
          throw new Error('COVER_SOURCE_CHANGED')
        }
      }
      const result = await writeCover(root, authorizeWrite)
      return result?.success && sourceTokens.isLibrarySessionCurrent(librarySession) ? result : denied
    } catch {
      return denied
    }
  }

  // 保存封面到文件夹
  secureHandle(ipcMain, 'save-cover-to-folder', async (event, sourceImagePath, saveDataDir, resourceType, resourceId) => {
    if (!loadSourceRules) return fileUtils.saveCoverToFolder(sourceImagePath, saveDataDir, resourceType, resourceId)
    if (typeof sourceImagePath !== 'string' || !path.isAbsolute(sourceImagePath)) return { success: false, error: '封面来源不可用' }
    return guardedCoverWrite(sourceImagePath, saveDataDir, resourceType, resourceId, (root, authorizeWrite) =>
      fileUtils.saveCoverToFolder(sourceImagePath, root, resourceType, resourceId, authorizeWrite))
  })

  // 从 DataURL 保存封面到文件夹
  secureHandle(ipcMain, 'save-cover-from-dataurl', async (event, dataUrl, saveDataDir, resourceType, resourceId) => {
    if (!loadSourceRules) return fileUtils.saveCoverFromDataUrl(dataUrl, saveDataDir, resourceType, resourceId)
    return guardedCoverWrite(null, saveDataDir, resourceType, resourceId, (root, authorizeWrite) =>
      fileUtils.saveCoverFromDataUrl(dataUrl, root, resourceType, resourceId, authorizeWrite))
  })

  // 获取封面的完整路径（用于显示）
  secureHandle(ipcMain, 'get-cover-full-path', async (event, coverPath, saveDataDir) => {
    try {
      if (!coverPath) {
        return { success: false, error: '封面路径为空' }
      }
      
      // Existing URLs and absolute resource paths keep their original semantics.
      const windowsAbsolute = /^[a-z]:[\\/]/i.test(coverPath) || /^\\\\[^\\]+\\[^\\]+/.test(coverPath)
      if (path.isAbsolute(coverPath) || windowsAbsolute || /^(?:data:|file:|archive:\/\/|https?:\/\/)/i.test(coverPath)) {
        return { success: true, fullPath: coverPath }
      }
      
      const dataRoot = require('../utils/data-root')
      const requestedRoot = typeof saveDataDir === 'string' && saveDataDir.trim()
        ? dataRoot.resolveAppDataPath(saveDataDir)
        : null
      // SaveManager supplies an absolute selected profile after initialization.
      // Before that, its legacy "SaveData" value is relative; SQLite owns the
      // authoritative default/custom profile path in that case.
      const root = path.resolve(path.isAbsolute(requestedRoot || '')
        ? requestedRoot
        : require('../database/sqlite').getSaveDataDirectory())
      let relativePath = coverPath.replace(/\\/g, '/')
      // Older generated thumbnails persist paths relative to the app root and
      // therefore include one leading SaveData segment. Cover-copy paths do not.
      relativePath = relativePath.replace(/^SaveData(?:\/|$)/i, '')
      const fullPath = path.resolve(root, relativePath)
      const fromRoot = path.relative(root, fullPath)
      if (fromRoot === '..' || fromRoot.startsWith('..' + path.sep) || path.isAbsolute(fromRoot)) {
        return { success: false, error: '封面路径无效' }
      }
      return { success: true, fullPath: fullPath }
    } catch (error) {
      console.error('获取封面完整路径失败:', error)
      return { success: false, error: error.message }
    }
  })

  // Whole-directory backup preserves assets and uses SQLite online snapshots for databases.
  secureHandle(ipcMain, 'backup-save-data-directory', async (event, saveDataDir, maxBackups = MAX_BACKUP_FILES) => {
    return await require('../services/save-data-backup').backupSaveDataDirectory(require('../utils/data-root').resolveAppDataPath(saveDataDir), maxBackups)
  })
}

module.exports = {
  registerIpcHandlers
}


