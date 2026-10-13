/**
 * Round 21A：临时数据根解析（开发启动与 Electron smoke test 数据隔离）。
 *
 * 唯一数据隔离开关（环境变量）：
 *   - GRM_TEMP_DATA_ROOT=<绝对目录>  → 所有 SaveData 派生路径被重定向到 <root>/SaveData。
 *   - GRM_SMOKE_TEST=1                → 冒烟测试模式；缺少 GRM_TEMP_DATA_ROOT 时 fail-closed，
 *                                      绝不回退到真实 SaveData。
 *
 * 默认生产启动不设置任何变量，行为与之前完全一致（<cwd>/SaveData）。
 */

const path = require('path')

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
  return process.cwd()
}

/**
 * 获取 SaveData 目录（默认 <cwd>/SaveData，覆盖时 <root>/SaveData）。
 * @returns {string}
 */
function getSaveDataDir() {
  return path.join(resolveDataRoot(), 'SaveData')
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
  TEMP_DATA_ROOT_ENV,
  SMOKE_TEST_ENV,
  isSmokeTest,
  getTempDataRoot,
  resolveDataRoot,
  getSaveDataDir,
  logIfRedirected,
}
