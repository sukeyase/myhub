const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')

const RESOURCE_KINDS = new Set(['website', 'singleImage', 'manga', 'video'])
const PROGRAM_KINDS = new Set(['browser', 'image', 'video'])
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/
const RESOURCE_PROGRAM_KIND = Object.freeze({
  website: 'browser',
  singleImage: 'image',
  manga: 'image',
  video: 'video',
})
const DEFAULT_KEYS = Object.freeze(['website', 'singleImage', 'manga', 'video'])

function failure(code, error) {
  return { success: false, code, error }
}

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  try {
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  } catch (_) {
    return false
  }
}

function hasExactKeys(value, expectedKeys) {
  if (!isPlainRecord(value)) return false
  let keys
  try {
    keys = Reflect.ownKeys(value)
  } catch (_) {
    return false
  }
  if (keys.length !== expectedKeys.length) return false
  const expected = new Set(expectedKeys)
  return keys.every(key => typeof key === 'string' && expected.has(key))
}

function validString(value, maxLength) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength &&
    value.trim().length > 0 && !CONTROL_CHARACTERS.test(value)
}

function isValidExecutablePath(value) {
  if (!validString(value, 4096) || value.includes('"') || !/\.exe$/i.test(value)) return false
  const windowsPath = path.win32
  return windowsPath.isAbsolute(value) && /^[A-Za-z]:[\\/]/.test(value)
}

function validateChoice(value, kind) {
  if (!isPlainRecord(value)) return false
  if (value.mode === 'internal') {
    return kind !== 'website' && hasExactKeys(value, ['mode'])
  }
  if (value.mode === 'system') return hasExactKeys(value, ['mode'])
  return value.mode === 'program' && hasExactKeys(value, ['mode', 'programId']) &&
    validString(value.programId, 128)
}

function legacyNamespace(videoPlayMode) {
  return {
    version: 1,
    programs: [],
    defaults: {
      website: { mode: 'system' },
      singleImage: { mode: 'internal' },
      manga: { mode: 'internal' },
      video: videoPlayMode === 'external' ? { mode: 'system' } : { mode: 'internal' },
    },
  }
}

function validateNamespace(value) {
  if (!hasExactKeys(value, ['version', 'programs', 'defaults']) || value.version !== 1 ||
      !Array.isArray(value.programs) || value.programs.length > 32 ||
      !hasExactKeys(value.defaults, DEFAULT_KEYS)) return false

  const ids = new Set()
  for (const program of value.programs) {
    if (!hasExactKeys(program, ['id', 'label', 'kind', 'executablePath']) ||
        !validString(program.id, 128) || !validString(program.label, 80) ||
        !PROGRAM_KINDS.has(program.kind) || !isValidExecutablePath(program.executablePath) ||
        ids.has(program.id)) return false
    ids.add(program.id)
  }

  return DEFAULT_KEYS.every(kind => validateChoice(value.defaults[kind], kind))
}

function parseOptionalChoice(value, kind) {
  if (value === undefined || value === null) return { ok: true, choice: null }
  if (!validateChoice(value, kind)) {
    return { ok: false, result: failure('OPEN_WITH_INVALID_CHOICE', '打开方式选择无效') }
  }
  return { ok: true, choice: value }
}

function hasOnlyRequestKeys(value, allowedKeys) {
  if (!isPlainRecord(value)) return false
  let keys
  try {
    keys = Reflect.ownKeys(value)
  } catch (_) {
    return false
  }
  const allowed = new Set(allowedKeys)
  return keys.every(key => typeof key === 'string' && allowed.has(key))
}

function parseOptionsRequest(request) {
  if (!hasOnlyRequestKeys(request, ['kind', 'resourceChoice']) ||
      !Object.prototype.hasOwnProperty.call(request, 'kind') || !RESOURCE_KINDS.has(request.kind)) {
    return { ok: false, result: failure('OPEN_WITH_INVALID_REQUEST', '打开方式请求无效') }
  }
  const parsedChoice = parseOptionalChoice(request.resourceChoice, request.kind)
  if (!parsedChoice.ok) return parsedChoice
  return { ok: true, kind: request.kind, resourceChoice: parsedChoice.choice }
}

function parseOpenRequest(request) {
  if (!hasOnlyRequestKeys(request, ['kind', 'target', 'resourceChoice', 'temporaryChoice']) ||
      !Object.prototype.hasOwnProperty.call(request, 'kind') || !RESOURCE_KINDS.has(request.kind) ||
      !Object.prototype.hasOwnProperty.call(request, 'target') || typeof request.target !== 'string') {
    return { ok: false, result: failure('OPEN_WITH_INVALID_REQUEST', '打开方式请求无效') }
  }
  if (request.target.length === 0 || request.target.trim().length === 0 || CONTROL_CHARACTERS.test(request.target)) {
    return { ok: false, result: failure('OPEN_WITH_TARGET_INVALID', '打开目标无效') }
  }
  const resourceChoice = parseOptionalChoice(request.resourceChoice, request.kind)
  if (!resourceChoice.ok) return resourceChoice
  const temporaryChoice = parseOptionalChoice(request.temporaryChoice, request.kind)
  if (!temporaryChoice.ok) return temporaryChoice
  return {
    ok: true,
    kind: request.kind,
    target: request.target,
    resourceChoice: resourceChoice.choice,
    temporaryChoice: temporaryChoice.choice,
  }
}

function createResourceOpenWithService(dependencies = {}) {
  const fsApi = dependencies.fs || fs
  const pathApi = dependencies.path || path
  const spawnProcess = dependencies.spawn || spawn
  const shell = dependencies.shell || null
  const getPlatform = typeof dependencies.platform === 'function'
    ? dependencies.platform
    : () => dependencies.platform || process.platform
  const getSettingsFromSqlite = typeof dependencies.getSettingsFromSqlite === 'function'
    ? dependencies.getSettingsFromSqlite
    : async () => require('../database/sqlite').getSettingsFromSqlite()

  async function readConfiguration() {
    let readResult
    try {
      readResult = await getSettingsFromSqlite()
    } catch (_) {
      return { ok: false, result: failure('OPEN_WITH_SETTINGS_READ_FAILED', '读取打开方式设置失败') }
    }

    if (!isPlainRecord(readResult)) {
      return { ok: false, result: failure('OPEN_WITH_SETTINGS_READ_FAILED', '读取打开方式设置失败') }
    }
    if (readResult.ok === false && readResult.code === 'SETTINGS_NOT_FOUND') {
      return { ok: true, namespace: legacyNamespace(undefined), legacy: true }
    }
    if (readResult.ok !== true) {
      return { ok: false, result: failure('OPEN_WITH_SETTINGS_READ_FAILED', '读取打开方式设置失败') }
    }
    if (!isPlainRecord(readResult.settings)) {
      return { ok: false, result: failure('OPEN_WITH_INVALID_SETTINGS', '打开方式设置格式无效') }
    }

    const settings = readResult.settings
    if (!Object.prototype.hasOwnProperty.call(settings, 'resourceOpenWith')) {
      return {
        ok: true,
        namespace: legacyNamespace(settings.videoPlayMode),
        legacy: true,
      }
    }
    if (!validateNamespace(settings.resourceOpenWith)) {
      return { ok: false, result: failure('OPEN_WITH_INVALID_SETTINGS', '打开方式设置格式无效') }
    }

    return { ok: true, namespace: settings.resourceOpenWith, legacy: false }
  }

  function resolveFinalChoice(namespace, kind, resourceChoice, temporaryChoice = null) {
    const choice = temporaryChoice || resourceChoice || namespace.defaults[kind]
    if (choice.mode !== 'program') return { ok: true, choice, program: null }

    const program = namespace.programs.find(item => item.id === choice.programId)
    if (!program) {
      return { ok: false, result: failure('OPEN_WITH_PROGRAM_NOT_FOUND', '所选程序已移除，请重新选择') }
    }
    if (program.kind !== RESOURCE_PROGRAM_KIND[kind]) {
      return { ok: false, result: failure('OPEN_WITH_PROGRAM_KIND_MISMATCH', '所选程序不适用于此资源类型') }
    }
    return { ok: true, choice, program }
  }

  async function getResourceOpenWithOptions(request) {
    let parsed
    try {
      parsed = parseOptionsRequest(request)
    } catch (_) {
      return failure('OPEN_WITH_INVALID_REQUEST', '打开方式请求无效')
    }
    if (!parsed.ok) return parsed.result

    const loaded = await readConfiguration()
    if (!loaded.ok) return loaded.result

    const resolved = resolveFinalChoice(loaded.namespace, parsed.kind, parsed.resourceChoice)
    if (!resolved.ok) return resolved.result

    const programKind = RESOURCE_PROGRAM_KIND[parsed.kind]
    return {
      success: true,
      defaultChoice: loaded.namespace.defaults[parsed.kind],
      effectiveChoice: resolved.choice,
      programs: loaded.namespace.programs
        .filter(program => program.kind === programKind)
        .map(program => ({ id: program.id, label: program.label })),
      legacy: loaded.legacy,
    }
  }

  async function openResourceWith(request) {
    let parsed
    try {
      parsed = parseOpenRequest(request)
    } catch (_) {
      return failure('OPEN_WITH_INVALID_REQUEST', '打开方式请求无效')
    }
    if (!parsed.ok) return parsed.result

    const loaded = await readConfiguration()
    if (!loaded.ok) return loaded.result

    const resolved = resolveFinalChoice(
      loaded.namespace,
      parsed.kind,
      parsed.resourceChoice,
      parsed.temporaryChoice,
    )
    if (!resolved.ok) return resolved.result

    if (parsed.kind === 'website') {
      const url = parseHttpUrl(parsed.target)
      if (!url) return failure('OPEN_WITH_TARGET_INVALID', '网站地址无效')
      if (resolved.choice.mode === 'system') {
        return dispatchSystemUrl(parsed.target)
      }
      return dispatchProgram(resolved.program, parsed.target)
    }

    if (resolved.choice.mode === 'program' && getPlatform() !== 'win32') {
      return failure('UNSUPPORTED_PLATFORM', '指定程序打开仅支持 Windows')
    }

    const targetStats = statLocalTarget(parsed.kind, parsed.target)
    if (!targetStats.ok) return targetStats.result
    if (resolved.choice.mode === 'internal') return { success: true, disposition: 'internal' }

    if (resolved.choice.mode === 'system') return dispatchSystemPath(parsed.target)
    return dispatchProgram(resolved.program, parsed.target)
  }

  function parseHttpUrl(target) {
    if (CONTROL_CHARACTERS.test(target) || target !== target.trim() || !/^https?:\/\//i.test(target)) return null
    try {
      const url = new URL(target)
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? url : null
    } catch (_) {
      return null
    }
  }

  function statLocalTarget(kind, target) {
    if (CONTROL_CHARACTERS.test(target)) {
      return { ok: false, result: failure('OPEN_WITH_TARGET_INVALID', '资源路径无效') }
    }
    const platform = getPlatform()
    const isAbsolute = platform === 'win32'
      ? pathApi.win32.isAbsolute(target)
      : pathApi.isAbsolute(target)
    if (!isAbsolute) return { ok: false, result: failure('OPEN_WITH_TARGET_INVALID', '资源路径必须为绝对路径') }

    let stats
    try {
      stats = fsApi.statSync(target)
    } catch (_) {
      return { ok: false, result: failure('OPEN_WITH_TARGET_UNAVAILABLE', '资源文件当前不可用') }
    }

    const isFile = Boolean(stats && typeof stats.isFile === 'function' && stats.isFile())
    const isDirectory = Boolean(stats && typeof stats.isDirectory === 'function' && stats.isDirectory())
    const validKind = kind === 'manga' ? (isFile || isDirectory) : isFile
    if (!validKind) return { ok: false, result: failure('OPEN_WITH_TARGET_INVALID', '资源类型与打开目标不匹配') }
    return { ok: true, stats }
  }

  function programStats(program) {
    if (getPlatform() !== 'win32') {
      return { ok: false, result: failure('UNSUPPORTED_PLATFORM', '指定程序打开仅支持 Windows') }
    }
    try {
      const stats = fsApi.statSync(program.executablePath)
      if (!stats || typeof stats.isFile !== 'function' || !stats.isFile()) {
        return { ok: false, result: failure('OPEN_WITH_PROGRAM_UNAVAILABLE', '指定程序当前不可用') }
      }
      return { ok: true }
    } catch (_) {
      return { ok: false, result: failure('OPEN_WITH_PROGRAM_UNAVAILABLE', '指定程序当前不可用') }
    }
  }

  async function dispatchSystemUrl(originalTarget) {
    if (!shell || typeof shell.openExternal !== 'function') {
      return failure('OPEN_WITH_DISPATCH_FAILED', '无法交给系统浏览器打开')
    }
    try {
      await shell.openExternal(originalTarget)
      return { success: true, disposition: 'external', mode: 'system' }
    } catch (_) {
      return failure('OPEN_WITH_DISPATCH_FAILED', '无法交给系统浏览器打开')
    }
  }

  async function dispatchSystemPath(target) {
    if (!shell || typeof shell.openPath !== 'function') {
      return failure('OPEN_WITH_DISPATCH_FAILED', '无法交给系统默认程序打开')
    }
    try {
      const error = await shell.openPath(target)
      if (typeof error !== 'string' || error.length > 0) {
        return failure('OPEN_WITH_DISPATCH_FAILED', '无法交给系统默认程序打开')
      }
      return { success: true, disposition: 'external', mode: 'system' }
    } catch (_) {
      return failure('OPEN_WITH_DISPATCH_FAILED', '无法交给系统默认程序打开')
    }
  }

  function dispatchProgram(program, target) {
    const available = programStats(program)
    if (!available.ok) return Promise.resolve(available.result)

    return new Promise((resolve) => {
      let child
      try {
        child = spawnProcess(program.executablePath, [target], {
          cwd: pathApi.win32.dirname(program.executablePath),
          shell: false,
          stdio: 'ignore',
        })
      } catch (_) {
        resolve(failure('OPEN_WITH_DISPATCH_FAILED', '启动所选程序失败'))
        return
      }

      if (!child || typeof child.once !== 'function') {
        resolve(failure('OPEN_WITH_DISPATCH_FAILED', '启动所选程序失败'))
        return
      }

      let settled = false
      const cleanup = () => {
        child.removeListener?.('spawn', onSpawn)
        child.removeListener?.('error', onError)
      }
      const settle = (result) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(result)
      }
      const onSpawn = () => {
        try {
          child.unref?.()
        } catch (_) {}
        settle({ success: true, disposition: 'external', mode: 'program' })
      }
      const onError = () => settle(failure('OPEN_WITH_DISPATCH_FAILED', '启动所选程序失败'))

      try {
        child.once('spawn', onSpawn)
        child.once('error', onError)
      } catch (_) {
        settle(failure('OPEN_WITH_DISPATCH_FAILED', '启动所选程序失败'))
      }
    })
  }

  return { getResourceOpenWithOptions, openResourceWith }
}

module.exports = { createResourceOpenWithService }
