/**
 * Round 21A：Electron smoke test 钩子。
 *
 * 仅当 GRM_SMOKE_TEST=1 时向 stdout 输出 `[GRM-SMOKE]<json>` 结构化标记，
 * 供 scripts/electron-smoke.cjs 解析验证。正常启动完全不产生任何副作用。
 *
 * 标记约定（name 字段）：
 *   - app-ready                 主进程 app.whenReady 完成
 *   - db-ready                 数据库初始化/迁移完成
 *   - window-created           主窗口已创建
 *   - page-loaded              主页面加载完成（含 preload API 检查结果）
 *   - page-load-failed         主页面加载失败（did-fail-load）
 *   - renderer-gone            渲染进程异常退出
 *   - renderer-console-error   渲染进程 console.error
 *   - main-error               主进程未捕获异常（捕获后立即退出，不静默吞掉）
 */

const SMOKE_ENV = 'GRM_SMOKE_TEST'
const ACCEPTANCE_HOLD_OPEN_ENV = 'GRM_ROUND23_ACCEPTANCE_HOLD_OPEN'
const MARKER = '[GRM-SMOKE]'

/** @returns {boolean} 是否处于 Electron 冒烟测试模式 */
function isSmokeTest() {
  return process.env[SMOKE_ENV] === '1'
}

/**
 * 长流程验收是否可以跳过 smoke 的短自动退出。
 *
 * 只有明确的长流程开关、smoke 模式和现有外部状态 resolver 的完整
 * owned-root/token/runId 校验同时通过时才返回 true。普通启动和普通
 * smoke 路径在开关关闭时不会读取额外 root 或日志。
 * @param {{ env?: NodeJS.ProcessEnv, fsApi?: object }} [options]
 * @returns {boolean}
 */
function shouldHoldOpenForAcceptance(options = {}) {
  const env = options.env || process.env
  if (env[SMOKE_ENV] !== '1' || env[ACCEPTANCE_HOLD_OPEN_ENV] !== '1') return false

  const { ADAPTER_ENV, resolveRound23SmokeExternalState } = require('../utils/round23-smoke-external-adapter')
  const resolverOptions = {
    env: { ...env, [ADAPTER_ENV]: 'record' },
  }
  if (options.fsApi) resolverOptions.fsApi = options.fsApi
  const state = resolveRound23SmokeExternalState(resolverOptions, { allowExistingLog: true })
  return state?.enabled === true
}

/**
 * 输出冒烟标记（仅冒烟测试模式）。
 * @param {string} name 标记名
 * @param {object} [payload] 附加数据
 */
function emit(name, payload) {
  if (!isSmokeTest()) return
  let line
  try {
    line = MARKER + JSON.stringify(Object.assign({ name }, payload || {}))
  } catch (_) {
    line = MARKER + JSON.stringify({ name, payload: 'unserializable' })
  }
  try {
    console.log(line)
  } catch (_) {
    // stdout 写入失败不影响正常功能
  }
}

/**
 * 安装主进程未捕获异常钩子（仅冒烟测试模式）。
 * 检测到异常时输出标记并立即退出（exit 1），不静默吞掉、也不挂死等待超时。
 * @returns {() => void} 卸载函数（正常模式下返回空操作）
 */
function installUncaughtHandler() {
  if (!isSmokeTest()) return () => {}
  const onUncaught = (err) => {
    emit('main-error', { message: String((err && err.message) || err), stack: String((err && err.stack) || '') })
    process.exit(1)
  }
  const onRejection = (reason) => {
    emit('main-error', { message: 'unhandledRejection: ' + String((reason && reason.message) || reason), stack: String((reason && reason.stack) || '') })
    process.exit(1)
  }
  process.on('uncaughtException', onUncaught)
  process.on('unhandledRejection', onRejection)
  return () => {
    process.removeListener('uncaughtException', onUncaught)
    process.removeListener('unhandledRejection', onRejection)
  }
}

module.exports = { isSmokeTest, shouldHoldOpenForAcceptance, emit, installUncaughtHandler, SMOKE_ENV, ACCEPTANCE_HOLD_OPEN_ENV, MARKER }
