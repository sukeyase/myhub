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

function prepareWindowsPortableStartup(options = {}) {
  const context = resolveWindowsPortableContext(options)
  if (!context) return null
  if (typeof options.chdir !== 'function') throw new TypeError('WINDOWS_PORTABLE_CHDIR_UNAVAILABLE')
  options.chdir(context.directory)
  return context
}

module.exports = {
  resolveWindowsPortableContext,
  prepareWindowsPortableStartup,
}
