/**
 * ============================================================================
 * 统一 IPC sender 授权入口（Round 5B-Fix 2 / Round 5B-Fix 3）
 * ============================================================================
 *
 * 目标：不允许继续依赖每个 handler 手写、容易遗漏的 sender 校验。
 * 本模块提供单一、可测试的注册包装器 `secureHandle`，对敏感 IPC 通道统一强制：
 *
 *   1. event.sender 必须是主进程在窗口创建时登记的真实 webContents 对象
 *      （trusted-webcontents.js 严格 === 身份，伪造 sender.id 无法通过）；
 *   2. senderFrame 必须是顶层帧（frame.parent === null）；
 *   3. senderFrame.url 必须是当前窗口允许的精确应用入口 / 应用自有辅助页面
 *      （validate-sender-frame.js：dev=localhost:5173，prod=应用 index.html
 *      或 dist 内 video-player/pet/blank-tab 等自有页面）；
 *   4. 窗口销毁 → unregister → 立即失去权限（closed 回调注销登记）。
 *
 * 未授权一律返回稳定公开错误码（默认 { ok:false, code:'UNAUTHORIZED',
 * message:'未授权的调用来源' }），不泄露绝对路径、堆栈或数据库内容；
 * 可通过 opts.deny 覆盖为通道原有返回信封（如 { success:false, error }），
 * 以保留既有渲染进程契约。
 *
 * Round 5B-Fix 3：handler 抛出的异常按“业务错误码保留、未知异常脱敏”处理——
 *   - 若异常带 code（handler 内部已脱敏），保留该 code；
 *   - 异常 message 通过 isSafePublicMessage 校验后才透传，否则用稳定文案，
 *     绝不泄露路径 / 数据库信息 / 堆栈。
 *
 * 纯 Node 模块（不 require electron），可注入测试。
 * ============================================================================
 */

const { isTrustedSenderObject, getTrustedRole } = require('./trusted-webcontents')
const { validateSenderFrame } = require('./validate-sender-frame')
const { createRound23IpcDenialObserver } = require('./round23-ipc-denial-observer')

const { ordinaryIpcPathCheck } = require('../private/ordinary-boundary')

const recursivePathChannels = new Set([
  'backup-save-data-directory', 'compress-file', 'extract-archive', 'delete-directory', 'rename-folder',
  'open-external', 'open-folder', 'open-file-folder', 'open-resource-with', 'open-folder-window',
  'get-folder-size', 'list-files', 'search-matching-files', 'list-image-files',
  'import-scan-folder-source', 'media-group-commit-smart-packages',
])
const firstPathChannels = [
  'backup-save-data-directory', 'delete-directory', 'open-external', 'open-folder', 'open-file-folder',
  'get-folder-size', 'list-files', 'search-matching-files', 'list-image-files',
  'write-json-file', 'read-json-file', 'delete-file', 'ensure-directory', 'write-file',
  'save-thumbnail', 'get-file-stats', 'read-text-file', 'check-file-exists', 'check-files-exist',
  'list-image-files-in-archive', 'get-file-url', 'read-file-as-data-url', 'read-pdf-file-bytes',
  'get-file-icon', 'take-screenshot', 'get-storage-info-for-path', 'create-storage-binding',
  'create-storage-bindings-batch', 'select-image-file', 'select-screenshot-image', 'test-archive-password',
  'scraper-db-read-external', 'import-register-native-drop', 'get-disk-type-by-path', 'terminate-game',
]
const pathArguments = new Map([
  ...firstPathChannels.map(channel => [channel, [0]]),
  ['compress-file', [0, 1]], ['extract-archive', [0, 1]], ['rename-folder', [0, 1]],
  ['save-cover-to-folder', [0, 1]], ['save-cover-from-dataurl', [1]], ['get-cover-full-path', [0, 1]],
  ['resolve-resource-path', [1]], ['select-file-with-extensions', [1]], ['rebind-storage', [1]],
  ['scraper-db-import', [1]], ['scraper-db-search', [2]], ['launch-game-with-locale', [0, 1]],
])

let round23DenialObserver = null
let libraryReviewLocked = null
let libraryReviewGeneration = 0
const reviewChannels = new Set([
  'library-review:status', 'library-review:action', 'library-review:list', 'library-review:confirm',
  'library-review:rules', 'library-review:choose-rule', 'library-review:remove-rule',
  'app-exit-ready', 'app-exit-response', 'app-exit-cancel', 'app-exit-retry',
  'minimize-window', 'maximize-window', 'close-window',
])

function setLibraryReviewGate(isLocked) {
  libraryReviewLocked = isLocked
  libraryReviewGeneration += 1
}

/** 稳定公开错误码 */
const UNAUTHORIZED_CODE = 'UNAUTHORIZED'
const OBSERVATION_CHECKS = Object.freeze(['senderObject', 'topLevelFrame', 'boundPage', 'channelRole'])
const ROUND23_SMOKE_TEST_ENV = 'GRM_SMOKE_TEST'
const ROUND23_DIAGNOSTIC_ENV = 'GRM_ROUND23_IPC_DENIAL_DIAGNOSTIC'
let round23RequestSequence = 0

function reportObservation(observer, check, value) {
  if (typeof observer !== 'function') return
  try { observer(check, value) } catch (_) {}
}

function createObservationRecorder() {
  const checks = Object.fromEntries(OBSERVATION_CHECKS.map(check => [check, 'not-evaluated']))
  return {
    checks,
    onCheck(check, value) {
      if (!OBSERVATION_CHECKS.includes(check)) return
      if (value !== 'pass' && value !== 'fail') return
      if (checks[check] === 'not-evaluated') checks[check] = value
    },
  }
}

function firstFailedCheck(checks) {
  if (checks.senderObject === 'fail') return 'sender-object'
  if (checks.topLevelFrame === 'fail') return 'top-level-frame'
  if (checks.boundPage === 'fail') return 'bound-page'
  if (checks.channelRole === 'fail') return 'channel-role'
  return 'not-observed'
}

function getRound23DenialObserver() {
  if (round23DenialObserver !== null) return round23DenialObserver
  if (process.env[ROUND23_SMOKE_TEST_ENV] !== '1' || process.env[ROUND23_DIAGNOSTIC_ENV] !== '1') return null
  try {
    const observer = createRound23IpcDenialObserver()
    if (observer?.enabled !== true) return null
    round23DenialObserver = observer
    return observer
  } catch (_) {
    return null
  }
}

/**
 * 是否通过全部 sender 校验。
 * @param {{ sender?: object, senderFrame?: { parent: any, url: string } }} event
 * @returns {boolean}
 */
function isAuthorizedSender(event, observation) {
  if (!event || !event.sender || !isTrustedSenderObject(event.sender)) {
    reportObservation(observation, 'senderObject', 'fail')
    return false
  }
  reportObservation(observation, 'senderObject', 'pass')
  // Round 5B-Fix 6：validateSenderFrame 现已同时校验顶层帧 + 角色 + 该角色精确页面
  return validateSenderFrame(event, observation)
}

/**
 * Round 5B-Fix 3/6：旧通道默认仅允许 main / folder（主资源管理与文件夹窗口兼容）。
 * Round 5B-Fix 6：未指定 allowedRoles 的通道对辅助窗口默认关闭——
 * video / pet 角色必须被通道显式列入 allowedRoles 才能调用。
 * @returns {string[]}
 */
function defaultAllowedRoles() {
  return ['main', 'folder']
}

/**
 * 通道级角色校验：sender 的登记角色必须命中 allowedRoles（至少一个）。
 * allowedRoles 未指定（undefined/null/空）→ 采用默认 main/folder；
 * video / pet 角色必须显式列入 allowedRoles。
 * 未登记 / 同 id 异对象 → getTrustedRole 返回 null → false。
 * @param {{ sender?: object }} event
 * @param {string[]} [allowedRoles]
 * @returns {boolean}
 */
function isRoleAllowed(event, allowedRoles, observation) {
  const roles = Array.isArray(allowedRoles) && allowedRoles.length > 0
    ? allowedRoles
    : defaultAllowedRoles()
  if (!event || !event.sender) {
    reportObservation(observation, 'channelRole', 'fail')
    return false
  }
  const role = getTrustedRole(event.sender)
  if (role === null) {
    reportObservation(observation, 'channelRole', 'fail')
    return false
  }
  const allowed = roles.includes(role)
  reportObservation(observation, 'channelRole', allowed ? 'pass' : 'fail')
  return allowed
}

/**
 * 生成稳定公开拒绝响应（不泄露调用方路径/堆栈/数据库内容）。
 * @param {string} [channel]
 * @param {string} [message]
 * @returns {{ ok: false, code: string, channel?: string, message?: string }}
 */
function denied(channel, message) {
  const body = { ok: false, code: UNAUTHORIZED_CODE }
  if (message !== undefined) body.message = message
  if (typeof channel === 'string' && channel.length > 0) body.channel = channel
  return body
}

/**
 * 异常消息是否可安全透传给渲染进程（不含路径 / 数据库信息 / 堆栈）。
 * @param {unknown} msg
 * @returns {boolean}
 */
function isSafePublicMessage(msg) {
  if (typeof msg !== 'string' || msg.length === 0) return false
  if (/[A-Za-z]:[\\/]/.test(msg)) return false // 盘符绝对路径
  if (/\\\\|\/\/\?\/|\\\?\\/.test(msg)) return false // UNC / 设备路径
  if (/\.(node|dll|exe|json|db|sqlite|js|ts|vue|py)\b/i.test(msg)) return false // 文件扩展名
  if (/\n\s+at\s+/.test(msg)) return false // 堆栈帧
  if (/\b(?:better-sqlite|sqlite3|process\.env|GRM_|SaveData\\|__dirname)\b/.test(msg)) return false
  return true
}

/**
 * 提取可安全返回的业务错误码（handler 内部已脱敏）。
 * @param {unknown} error
 * @returns {string}
 */
function sanitizeErrorCode(error) {
  if (error && typeof error === 'object' && typeof error.code === 'string' && error.code.length > 0) {
    return error.code
  }
  return 'IPC_ERROR'
}

/**
 * 是否保留 handler 的 Promise rejection（业务错误码按原契约抛出）。
 * 仅当错误是 handler 有意抛出的安全业务码时才保留；未知异常（含路径/堆栈）不保留。
 * @param {unknown} error
 * @returns {boolean}
 */
function shouldPreserveRejection(error) {
  if (!error || typeof error !== 'object') return false
  const msg = typeof error.message === 'string' ? error.message : ''
  if (!isSafePublicMessage(msg)) return false
  // 带 code 的结构化业务错误
  if (typeof error.code === 'string' && error.code.length > 0) return true
  // 全大写下划线码（如 TEST_DB_NOT_CONFIGURED）
  if (/^[A-Z][A-Z0-9_]{2,}$/.test(msg)) return true
  return false
}

/**
 * 归一化 handler 异常：保留业务码 rejection，未知异常转稳定公开错误对象。
 * @param {unknown} error
 * @returns {{ ok: false, code: string, message: string }}
 */
function handleError(error) {
  if (shouldPreserveRejection(error)) throw error
  const code = sanitizeErrorCode(error)
  const message = isSafePublicMessage(error && error.message) ? error.message : '操作失败，请稍后重试'
  return { ok: false, code, message }
}

/**
 * 注册受保护的 IPC handler：仅当 sender 通过全部校验（身份 + 帧 + URL）且角色命中
 * allowedRoles（若指定）时才执行 handler。
 *
 * 包装器为同步保持：同步 handler 直接返回原对象（不包装成 Promise），
 * 异步 handler 返回 Promise；从而保留既有同步/异步返回与 rejection 契约。
 * 未授权（含角色不符）一律返回稳定公开错误对象，不泄露路径/堆栈/数据库信息。
 * @param {import('electron').IpcMain} ipcMain
 * @param {string} channel
 * @param {(event: import('electron').IpcMainInvokeEvent, ...args: any[]) => any} handler
 * @param {{ deny?: (channel: string, event: any) => any, allowedRoles?: string[] }} [opts]
 * @returns {void}
 */
function secureHandle(ipcMain, channel, handler, opts = {}) {
  ipcMain.handle(channel, function (event, ...args) {
    const denialObserver = getRound23DenialObserver()
    const observation = denialObserver?.enabled === true ? createObservationRecorder() : null
    const senderAuthorized = isAuthorizedSender(event, observation?.onCheck)
    const roleAllowed = senderAuthorized && isRoleAllowed(event, opts.allowedRoles, observation?.onCheck)
    if (!senderAuthorized || !roleAllowed) {
      if (denialObserver?.enabled === true && observation) {
        try {
          round23DenialObserver.observe(channel, event, opts.allowedRoles, {
            requestId: `round23-request-${++round23RequestSequence}`,
            checks: observation.checks,
            rejection: firstFailedCheck(observation.checks),
            handlerInvoked: false,
          })
        } catch (_) {}
      }
      if (typeof opts.deny === 'function') return opts.deny(channel, event)
      return denied(channel, '未授权的调用来源')
    }
    const reviewChannel = reviewChannels.has(channel)
    const admissionGeneration = libraryReviewGeneration
    const rejectReview = () => typeof opts.deny === 'function'
      ? opts.deny(channel, event)
      : denied(channel, '当前正在进行旧库预检')
    if (!reviewChannel && libraryReviewLocked?.()) return rejectReview()
    const rejectPrivate = () => typeof opts.deny === 'function'
      ? opts.deny(channel, event)
      : denied(channel, '该位置无法访问')
    const invoke = () => {
      let result
      try {
        result = handler(event, ...args)
      } catch (error) {
        return handleError(error)
      }
      if (result && typeof result.then === 'function') {
        return result.then(
          value => canDeliver() ? value : rejectReview(),
          error => canDeliver() ? handleError(error) : rejectReview(),
        )
      }
      return result
    }
    const canDeliver = () => reviewChannel || (
      libraryReviewGeneration === admissionGeneration && !libraryReviewLocked?.()
    )
    const check = ordinaryIpcPathCheck(args, {
      includeAncestors: recursivePathChannels.has(channel),
      revealParent: channel === 'open-file-folder',
      pathArguments: pathArguments.get(channel),
      archiveTree: channel === 'compress-file',
      firstBarePath: channel === 'open-video-window' || channel === 'launch-game',
    })
    if (check === null) return invoke()
    if (check === true) return rejectPrivate()
    return check.then(blocked => {
      if (blocked || !isAuthorizedSender(event) || !isRoleAllowed(event, opts.allowedRoles)) return rejectPrivate()
      return canDeliver() ? invoke() : rejectReview()
    }, rejectPrivate)
  })
}

/**
 * Test/isolated-run injection point for the opt-in denial observer.  It does
 * not participate in authorization and is intentionally absent from the
 * normal application setup.
 */
function setRound23IpcDenialObserver(observer) {
  round23DenialObserver = observer || null
}

module.exports = {
  UNAUTHORIZED_CODE,
  isAuthorizedSender,
  isRoleAllowed,
  defaultAllowedRoles,
  denied,
  isSafePublicMessage,
  sanitizeErrorCode,
  shouldPreserveRejection,
  handleError,
  secureHandle,
  setLibraryReviewGate,
  setRound23IpcDenialObserver,
}
