const fs = require('fs').promises
const path = require('path')

const { secureHandle } = require('../utils/ipc-gate')
const { resolveAppDataPath } = require('../utils/data-root')
const { readDisguiseFiles } = require('../utils/disguise-files')

function isPath(value) {
  return typeof value === 'string' && value.trim() !== '' && !value.includes('\0')
}

function errorMessage(error, fallback) {
  return typeof error?.message === 'string' && error.message ? error.message : fallback
}

async function readEntry(filePath, inspect = fs.stat) {
  try {
    return await inspect(filePath)
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function registerIpcHandlers(ipcMain, shell) {
  secureHandle(ipcMain, 'open-folder', async (_event, target) => {
    if (!isPath(target)) return { success: false, error: '请提供有效的文件夹路径' }

    const normalized = path.normalize(target)
    if (normalized === '.' || normalized === '.' + path.sep) {
      return { success: false, error: '请指定要打开的文件夹' }
    }

    try {
      const folderPath = path.resolve(resolveAppDataPath(target))
      const entry = await readEntry(folderPath)
      if (!entry) return { success: false, error: '指定的文件夹不存在' }
      if (!entry.isDirectory()) return { success: false, error: '指定路径不是文件夹' }

      const error = await shell.openPath(folderPath)
      if (error) return { success: false, error }
      return { success: true }
    } catch (error) {
      return { success: false, error: errorMessage(error, '无法打开文件夹') }
    }
  })

  async function renameFolder(source, destination) {
    if (!isPath(source) || !isPath(destination)) {
      return { success: false, error: '请提供有效的源路径和目标路径' }
    }

    try {
      const sourcePath = path.resolve(source)
      const destinationPath = path.resolve(destination)
      const entry = await readEntry(sourcePath)
      if (!entry) return { success: false, error: '源文件夹不存在' }
      if (!entry.isDirectory()) return { success: false, error: '源路径不是文件夹' }

      if (await readEntry(destinationPath, fs.lstat)) {
        return { success: false, error: '目标路径已存在' }
      }

      const relativeDestination = path.relative(sourcePath, destinationPath)
      if (relativeDestination && relativeDestination !== '..' &&
          !relativeDestination.startsWith('..' + path.sep) && !path.isAbsolute(relativeDestination)) {
        return { success: false, error: '不能将文件夹移动到自身的子目录' }
      }

      await fs.mkdir(path.dirname(destinationPath), { recursive: true })
      await fs.rename(sourcePath, destinationPath)
      return { success: true }
    } catch (error) {
      return { success: false, error: errorMessage(error, '无法重命名文件夹') }
    }
  }

  // Keep the occupancy check and rename ordered across concurrent IPC calls.
  let lastRename = Promise.resolve()
  secureHandle(ipcMain, 'rename-folder', (_event, source, destination) => {
    const nextRename = lastRename.then(() => renameFolder(source, destination))
    lastRename = nextRename.then(() => undefined, () => undefined)
    return nextRename
  })

  secureHandle(ipcMain, 'read-disguise-images', async () => {
    try {
      return await readDisguiseFiles()
    } catch (error) {
      return { success: false, error: errorMessage(error, '无法读取伪装界面文件'), images: [], texts: [] }
    }
  })
}

module.exports = { registerIpcHandlers }
