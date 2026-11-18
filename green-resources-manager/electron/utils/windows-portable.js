'use strict'

const path = require('path')

function resolveWindowsPortableContext(options = {}) {
  if (options.platform !== 'win32' || options.isPackaged !== true) return null
  if (!options.env || typeof options.env !== 'object') return null

  const directoryValue = options.env.PORTABLE_EXECUTABLE_DIR
  const executableValue = options.env.PORTABLE_EXECUTABLE_FILE
  if (typeof directoryValue !== 'string' || !directoryValue ||
      typeof executableValue !== 'string' || !executableValue ||
      directoryValue.includes('\0') || executableValue.includes('\0')) return null

  const windowsPath = path.win32
  if (!windowsPath.isAbsolute(directoryValue) || !windowsPath.isAbsolute(executableValue)) return null

  const directory = windowsPath.resolve(directoryValue)
  const executablePath = windowsPath.resolve(executableValue)
  if (windowsPath.dirname(executablePath).toLowerCase() !== directory.toLowerCase()) return null

  return Object.freeze({ directory, executablePath })
}

function prepareWindowsStartupDirectory(options = {}) {
  if (options.platform !== 'win32' || options.isPackaged !== true) return null

  const portable = resolveWindowsPortableContext(options)
  let directory = portable?.directory
  if (!directory) {
    if (options.env?.PORTABLE_EXECUTABLE_DIR || options.env?.PORTABLE_EXECUTABLE_FILE ||
        options.env?.GRM_TEMP_DATA_ROOT || options.env?.GRM_SMOKE_TEST === '1') return null
    const executable = options.getExecutablePath()
    if (!path.win32.isAbsolute(executable)) throw new Error('WINDOWS_EXECUTABLE_PATH_UNAVAILABLE')
    directory = path.win32.dirname(executable)
  }
  options.chdir(directory)
  return directory
}

module.exports = {
  resolveWindowsPortableContext,
  prepareWindowsStartupDirectory,
}
