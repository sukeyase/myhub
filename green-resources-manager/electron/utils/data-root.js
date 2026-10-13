/**
 * Round 21A：临时数据根解析（开发启动与 Electron smoke test 数据隔离）。
 *
 * 唯一数据隔离开关（环境变量）：
 *   - GRM_TEMP_DATA_ROOT=<绝对目录>  → 所有 SaveData 派生路径被重定向到 <root>/SaveData。
 *   - GRM_SMOKE_TEST=1                → 冒烟测试模式；缺少 GRM_TEMP_DATA_ROOT 时 fail-closed，
 *                                      绝不回退到真实 SaveData。
 *
 * 打包 Linux 默认使用 userData/SaveData；Windows 和未打包环境保留 cwd/SaveData。
 */

const path = require('path')

// Set once by main before any persistence work; plain Node tests remain portable.
let runtime = null
function configureDataRoot(context) {
  runtime = context ? { ...context } : null
}
function isPackagedLinux() {
  return runtime?.platform === 'linux' && runtime?.isPackaged === true
}
function usesRedirectedStorage() {
  return isPackagedLinux() || Boolean(getTempDataRoot()) || isSmokeTest()
}

// Only app-owned relative SaveData paths are redirected. External paths retain
// their original meaning. Reject traversal instead of escaping the selected root.
function resolveAppDataPath(value) {
  if (!usesRedirectedStorage() || typeof value !== 'string') return value
  if (!/^SaveData(?:[\\/]|$)/.test(value)) return value
  const parts = value.replace(/\\/g, '/').split('/')
  if (parts.includes('..')) throw new Error('SaveData path traversal rejected')
  return path.join(getSelectedSaveDataDir(), ...parts.slice(1))
}

const TEMP_DATA_ROOT_ENV = 'GRM_TEMP_DATA_ROOT'
const SMOKE_TEST_ENV = 'GRM_SMOKE_TEST'

/** @returns {boolean} 是否处于 Electron 冒烟测试模式 */
function isSmokeTest() {
  return process.env[SMOKE_TEST_ENV] === '1'
}

/** @returns {string|null} 规范化后的临时数据根（未设置时返回 null） */
function getTempDataRoot() {
  const v = process.env[TEMP_DATA_ROOT_ENV]
  if (v == null) return null
  const s = String(v).trim()
  if (!s) return null
  return path.resolve(s)
}

/**
 * 解析当前数据根目录。
 * @returns {string} 临时数据根（覆盖时）或 process.cwd()
 * @throws {Error} 冒烟测试模式缺少临时数据根时抛错（fail-closed）
 */
function resolveDataRoot() {
  const override = getTempDataRoot()
  if (override) return override
  if (isSmokeTest()) {
    throw new Error(
      `[data-root] ${SMOKE_TEST_ENV}=1 但缺少 ${TEMP_DATA_ROOT_ENV}，拒绝访问真实 SaveData`
    )
  }
  if (isPackagedLinux()) {
    if (typeof runtime.userData !== 'string' || !path.isAbsolute(runtime.userData)) {
      throw new Error('Packaged Linux userData root is unavailable')
    }
    return runtime.userData
  }
  return process.cwd()
}

/**
 * 获取 SaveData 目录（默认 <cwd>/SaveData，覆盖时 <root>/SaveData）。
 * @returns {string}
 */
function getSaveDataDir() {
  return path.join(resolveDataRoot(), 'SaveData')
}

// Packaged Linux has one selected library. Invalid/unavailable custom storage
// must not silently create a second library in the default directory. The legacy
// Windows/unpackaged custom-selection behavior remains in its existing callers.
function getSelectedSaveDataDir() {
  const defaultDirectory = getSaveDataDir()
  if (getTempDataRoot() || !isPackagedLinux()) return defaultDirectory
  const fs = require('fs')
  let configuration
  try {
    configuration = JSON.parse(fs.readFileSync(path.join(defaultDirectory, 'Settings', 'settings.json'), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return defaultDirectory
    throw new Error('Packaged Linux storage settings are unavailable or invalid')
  }
  if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) {
    throw new Error('Packaged Linux storage settings are invalid')
  }
  if (configuration.settings === undefined) return defaultDirectory
  const settings = configuration.settings
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('Packaged Linux storage settings are invalid')
  }
  if (settings.saveDataLocation === undefined || settings.saveDataLocation === 'default') return defaultDirectory
  if (settings.saveDataLocation !== 'custom'
      || typeof settings.saveDataPath !== 'string'
      || !path.isAbsolute(settings.saveDataPath)) {
    throw new Error('Packaged Linux custom storage requires an absolute directory')
  }
  if (!fs.statSync(settings.saveDataPath).isDirectory()) {
    throw new Error('Packaged Linux custom storage is unavailable')
  }
  return path.join(settings.saveDataPath, 'SaveData')
}

/**
 * 覆盖模式下输出一条脱敏日志，标明正在使用临时数据根。
 * 只输出测试数据根本身，不输出其它无关路径。
 */
function logIfRedirected() {
  const override = getTempDataRoot()
  if (override) {
    console.log(`[data-root] 使用临时数据根: ${override}（真实 SaveData 不受影响）`)
  }
}

module.exports = {
  configureDataRoot,
  isPackagedLinux,
  usesRedirectedStorage,
  resolveAppDataPath,
  TEMP_DATA_ROOT_ENV,
  SMOKE_TEST_ENV,
  isSmokeTest,
  getTempDataRoot,
  resolveDataRoot,
  getSaveDataDir,
  getSelectedSaveDataDir,
  logIfRedirected,
}
