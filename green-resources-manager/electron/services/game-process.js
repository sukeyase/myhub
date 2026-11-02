/**
 * @module GameProcess
 * @description 管理游戏进程的启动、终止、监控和窗口控制。
 *
 * 主要功能:
 * 1. 启动游戏进程并跟踪进程信息（PID、启动时间、可执行路径、游戏名称等）。
 * 2. 监听游戏进程的退出事件，计算游戏运行时长并通知渲染进程。
 * 3. 通过可执行文件路径强制终止游戏进程。
 * 4. 通过 PID 查找游戏进程信息（包括子进程，通过进程树遍历）。
 * 5. 最小化所有正在运行的游戏窗口。
 * 6. 获取游戏进程的所有窗口标题。
 * 7. 注册与游戏进程相关的 IPC 处理器。
 *
 * 导出的函数:
 * - `getGameProcessesCount()`: 获取当前运行的游戏进程数量。
 * - `minimizeAllGameWindows()`: 最小化所有正在运行的游戏窗口。
 * - `findGameInfoByPID(pid)`: 通过 PID 查找游戏信息（包括子进程）。
 * - `registerIpcHandlers(ipcMain, getMainWindow)`: 注册 IPC 处理器。
 *
 * 内部函数:
 * - `launchGame(executablePath, gameName)`: 启动游戏进程。
 * - `terminateGame(executablePath)`: 强制终止游戏进程。
 *
 * IPC 处理器:
 * - `launch-game`: 启动游戏进程。
 * - `terminate-game`: 强制终止游戏进程。
 * - `get-all-window-titles-by-pid`: 通过 PID 获取所有窗口标题。
 *
 * 游戏进程信息结构:
 * {
 *   process: ChildProcess,      // 子进程对象
 *   startTime: number,          // 启动时间戳（毫秒）
 *   executablePath: string,     // 可执行文件路径
 *   gameName: string | null,    // 游戏名称
 *   windowTitles?: string[]     // 窗口标题列表（可选）
 * }
 */

const { spawn: nativeSpawn, exec, execFile } = require('child_process')
const { secureHandle } = require('../utils/ipc-gate')
const fs = require('fs')
const path = require('path')
const { app } = require('electron')
const windowsUtils = require('../utils/windows-utils')
const fileUtils = require('../utils/file-utils')
const { createRound23SmokeExternalAdapter } = require('../utils/round23-smoke-external-adapter')

const GAME_LAUNCH_TOOL_ADAPTERS = Object.freeze({
  KRKRZ: 'krkrz-1.4.0r2',
  ONS_YURI: 'onsyuri-0.7.6',
})
const GAME_ENGINE_ENTRY_EXTENSIONS = new Set(['.tjs', '.xp3', '.txt', '.dat', '.___', '.nt2', '.nt3'])
const ONS_SCRIPT_FILES = Object.freeze([
  '0.txt',
  '00.txt',
  'nscr_sec.dat',
  'nscript.___',
  'nscript.dat',
  'onscript.nt2',
  'onscript.nt3',
])
const ONS_ZERO_VALUE_OPTIONS = new Set([
  '--debug:1', '--enc:sjis', '--enc:gbk', '--enc:utf8', '--window', '--fullscreen', '--fullscreen2',
  '--no-video', '--no-vsync', '--cdaudio', '--force-button-shortcut', '--enable-wheeldown-advance',
  '--disable-rescale', '--render-font-outline', '--edit', '--fontcache',
])
const ONS_ONE_VALUE_OPTIONS = new Set([
  '-f', '--font', '--save-dir', '--width', '--height', '--sharpness', '--cdnumber',
  '--registry', '--dll', '--key-exe',
])
const ONS_ROOT_OPTIONS = new Set(['-r', '--root'])
// The Windows v0.7.6 ScriptHandler buffer is 256 bytes: 242 root bytes + separator + 12-byte marker + NUL.
const ONS_ROOT_MAX_ASCII_BYTES = 242
const ONS_NON_START_OPTIONS = new Set(['-h', '--help', '-v', '--version'])
const ONS_ALL_RECOGNIZED_OPTIONS = new Set([
  ...ONS_ZERO_VALUE_OPTIONS,
  ...ONS_ONE_VALUE_OPTIONS,
  ...ONS_ROOT_OPTIONS,
  ...ONS_NON_START_OPTIONS,
])
const ONS_ARGS_MAX_BYTES = 64 * 1024
const ONS_ARGS_MAX_TOKENS = 16
const ONS_ARGS_TOKEN_BUFFER_BYTES = 64

const round23SmokeAdapter = createRound23SmokeExternalAdapter()

function spawnGameProcess(command, args, options) {
  if (round23SmokeAdapter.requested) {
    if (!round23SmokeAdapter.enabled) throw new Error(`Round23 smoke spawn adapter rejected: ${round23SmokeAdapter.reason}`)
    return round23SmokeAdapter.spawn(command, args, options)
  }
  return nativeSpawn(command, args, options)
}

function isOwnDataDescriptor(descriptor) {
  return Boolean(descriptor) && Object.prototype.hasOwnProperty.call(descriptor, 'value')
}

function readExactOwnDataFields(value, fieldNames) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const ownKeys = Reflect.ownKeys(value)
    if (ownKeys.length !== fieldNames.length ||
        ownKeys.some(key => typeof key !== 'string' || !fieldNames.includes(key))) {
      return null
    }

    const fields = Object.create(null)
    for (const fieldName of fieldNames) {
      const descriptor = Object.getOwnPropertyDescriptor(value, fieldName)
      if (!isOwnDataDescriptor(descriptor) || descriptor.enumerable !== true) return null
      fields[fieldName] = descriptor.value
    }
    return fields
  } catch {
    return null
  }
}

function copyDirectLaunchArguments(value) {
  try {
    if (!Array.isArray(value)) return null
    const ownKeys = Reflect.ownKeys(value)
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length')
    if (!isOwnDataDescriptor(lengthDescriptor) ||
        !Number.isSafeInteger(lengthDescriptor.value) ||
        lengthDescriptor.value < 0 ||
        ownKeys.length !== lengthDescriptor.value + 1) {
      return null
    }

    const copied = []
    for (let index = 0; index < lengthDescriptor.value; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (!isOwnDataDescriptor(descriptor) ||
          descriptor.enumerable !== true ||
          typeof descriptor.value !== 'string' ||
          descriptor.value.includes('\0')) {
        return null
      }
      copied.push(descriptor.value)
    }
    return copied
  } catch {
    return null
  }
}

function validateDirectLaunchWorkingDirectory(value) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' }
    }
    const modeDescriptor = Object.getOwnPropertyDescriptor(value, 'mode')
    if (!isOwnDataDescriptor(modeDescriptor) || modeDescriptor.enumerable !== true) {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' }
    }

    if (modeDescriptor.value === 'resource') {
      const fields = readExactOwnDataFields(value, ['mode'])
      return fields
        ? { ok: true, value: { mode: 'resource' } }
        : { ok: false, code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' }
    }

    if (modeDescriptor.value === 'custom') {
      const fields = readExactOwnDataFields(value, ['mode', 'path'])
      if (!fields ||
          typeof fields.path !== 'string' ||
          fields.path.includes('\0') ||
          !fields.path.trim() ||
          !path.isAbsolute(fields.path)) {
        return { ok: false, code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' }
      }
      return { ok: true, value: { mode: 'custom', path: fields.path } }
    }

    return { ok: false, code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' }
  } catch {
    return { ok: false, code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' }
  }
}

function validateDirectGameLaunchConfig(input) {
  if (input == null) return { ok: true, value: null }
  try {
    if (typeof input !== 'object' || Array.isArray(input)) {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
    }
    const modeDescriptor = Object.getOwnPropertyDescriptor(input, 'mode')
    if (!isOwnDataDescriptor(modeDescriptor) || modeDescriptor.enumerable !== true) {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
    }
    if (modeDescriptor.value === 'locale' || modeDescriptor.value === 'tool') {
      return { ok: false, code: 'GAME_LAUNCH_MODE_UNSUPPORTED' }
    }

    const fields = readExactOwnDataFields(input, ['version', 'mode', 'extraArgs', 'workingDirectory'])
    if (!fields || fields.version !== 1 || fields.mode !== 'direct') {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
    }

    const extraArgs = copyDirectLaunchArguments(fields.extraArgs)
    if (!extraArgs) return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }

    const workingDirectory = validateDirectLaunchWorkingDirectory(fields.workingDirectory)
    if (!workingDirectory.ok) return workingDirectory
    return {
      ok: true,
      value: { extraArgs, workingDirectory: workingDirectory.value },
    }
  } catch {
    return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
  }
}

function isNonBlankNulFreeString(value) {
  return typeof value === 'string' && value.trim().length > 0 && !value.includes('\0')
}

function isSafeRelativeEntryPath(value) {
  if (!isNonBlankNulFreeString(value)) return false
  return !path.isAbsolute(value) &&
    !path.win32.isAbsolute(value) &&
    !path.posix.isAbsolute(value) &&
    !/^[a-zA-Z]:/.test(value) &&
    !/^[\\/]{2}/.test(value)
}

function validateGameLaunchEntry(input) {
  try {
    const fields = readExactOwnDataFields(input, ['kind', 'relativePath'])
    if (!fields || (fields.kind !== 'directory' && fields.kind !== 'xp3')) return null
    if (!isSafeRelativeEntryPath(fields.relativePath)) return null
    return { kind: fields.kind, relativePath: fields.relativePath }
  } catch {
    return null
  }
}

function validateGameLaunchEntryV3(input) {
  if (input === null) return { ok: true, value: null }
  const entry = readExactOwnDataFields(input, ['kind', 'location'])
  if (!entry || (entry.kind !== 'file' && entry.kind !== 'directory')) return null
  if (!entry.location || typeof entry.location !== 'object' || Array.isArray(entry.location)) return null
  const baseDescriptor = Object.getOwnPropertyDescriptor(entry.location, 'base')
  if (!isOwnDataDescriptor(baseDescriptor) || baseDescriptor.enumerable !== true) return null

  if (baseDescriptor.value === 'resource-directory') {
    const location = readExactOwnDataFields(entry.location, ['base', 'relativePath'])
    if (!location || !isSafeRelativeEntryPath(location.relativePath)) return null
    return { ok: true, value: { kind: entry.kind, location: { base: 'resource-directory', relativePath: location.relativePath } } }
  }
  if (baseDescriptor.value === 'absolute') {
    const location = readExactOwnDataFields(entry.location, ['base', 'path'])
    if (!location || !isNonBlankNulFreeString(location.path) || !path.isAbsolute(location.path)) return null
    return { ok: true, value: { kind: entry.kind, location: { base: 'absolute', path: location.path } } }
  }
  return null
}

function validateGameLaunchConfigForExecution(input) {
  if (input === null || input === undefined) {
    return { ok: true, mode: 'none', value: null }
  }

  try {
    if (typeof input !== 'object' || Array.isArray(input)) {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
    }
    const modeDescriptor = Object.getOwnPropertyDescriptor(input, 'mode')
    if (!isOwnDataDescriptor(modeDescriptor) || modeDescriptor.enumerable !== true) {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
    }

    if (modeDescriptor.value === 'locale') {
      return { ok: false, code: 'GAME_LAUNCH_MODE_UNSUPPORTED' }
    }
    if (modeDescriptor.value === 'direct') {
      const direct = validateDirectGameLaunchConfig(input)
      return direct.ok ? { ok: true, mode: 'direct', value: direct.value } : direct
    }
    if (modeDescriptor.value !== 'tool') {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
    }

    const versionDescriptor = Object.getOwnPropertyDescriptor(input, 'version')
    if (!isOwnDataDescriptor(versionDescriptor) || versionDescriptor.enumerable !== true) {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
    }

    if (versionDescriptor.value === 1) {
      const fields = readExactOwnDataFields(input, ['version', 'mode', 'toolId', 'extraArgs', 'workingDirectory'])
      if (!fields || fields.mode !== 'tool' || !isNonBlankNulFreeString(fields.toolId)) {
        return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
      }
      const extraArgs = copyDirectLaunchArguments(fields.extraArgs)
      if (!extraArgs) return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
      const workingDirectory = validateDirectLaunchWorkingDirectory(fields.workingDirectory)
      if (!workingDirectory.ok) return workingDirectory
      return {
        ok: true,
        mode: 'tool-v1',
        value: { version: 1, mode: 'tool', toolId: fields.toolId, extraArgs, workingDirectory: workingDirectory.value },
      }
    }

    if (versionDescriptor.value === 2) {
      const fields = readExactOwnDataFields(input, [
        'version', 'mode', 'toolId', 'entry', 'extraArgs', 'workingDirectory',
      ])
      if (!fields || fields.mode !== 'tool' || !isNonBlankNulFreeString(fields.toolId)) {
        return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
      }
      const entry = validateGameLaunchEntry(fields.entry)
      if (!entry) return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
      const extraArgs = copyDirectLaunchArguments(fields.extraArgs)
      if (!extraArgs) return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
      const workingDirectory = validateDirectLaunchWorkingDirectory(fields.workingDirectory)
      if (!workingDirectory.ok) return workingDirectory
      return {
        ok: true,
        mode: 'tool-v2',
        value: {
          version: 2,
          mode: 'tool',
          toolId: fields.toolId,
          entry,
          extraArgs,
          workingDirectory: workingDirectory.value,
        },
      }
    }

    if (versionDescriptor.value === 3) {
      const fields = readExactOwnDataFields(input, [
        'version', 'mode', 'toolId', 'entry', 'extraArgs', 'workingDirectory',
      ])
      if (!fields || fields.mode !== 'tool' || !isNonBlankNulFreeString(fields.toolId)) {
        return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
      }
      const entryResult = validateGameLaunchEntryV3(fields.entry)
      if (!entryResult) return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
      const extraArgs = copyDirectLaunchArguments(fields.extraArgs)
      if (!extraArgs) return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
      const workingDirectory = validateDirectLaunchWorkingDirectory(fields.workingDirectory)
      if (!workingDirectory.ok) return workingDirectory
      return {
        ok: true,
        mode: 'tool-v3',
        value: {
          version: 3,
          mode: 'tool',
          toolId: fields.toolId,
          entry: entryResult.value,
          extraArgs,
          workingDirectory: workingDirectory.value,
        },
      }
    }

    return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
  } catch {
    return { ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' }
  }
}

function readOwnDataProperty(input, key) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false }
    const descriptor = Object.getOwnPropertyDescriptor(input, key)
    if (!descriptor) return { ok: true, found: false }
    if (!isOwnDataDescriptor(descriptor) || descriptor.enumerable !== true) return { ok: false }
    return { ok: true, found: true, value: descriptor.value }
  } catch {
    return { ok: false }
  }
}

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function copyDenseArray(value) {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length')
    if (!isOwnDataDescriptor(lengthDescriptor) || !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value < 0) {
      return null
    }
    const length = lengthDescriptor.value
    const keys = Reflect.ownKeys(value)
    if (keys.length !== length + 1) return null
    const copied = []
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (!isOwnDataDescriptor(descriptor) || descriptor.enumerable !== true) return null
      copied.push(descriptor.value)
    }
    return copied
  } catch {
    return null
  }
}

async function validateGameLaunchToolsForExecution(input) {
  try {
    if (input === null || input === undefined) return { ok: true, value: null }
    if (!isPlainRecord(input)) return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
    const root = readExactOwnDataFields(input, ['version', 'profiles'])
    if (!root || (root.version !== 1 && root.version !== 2 && root.version !== 3)) {
      return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
    }
    const rawProfiles = copyDenseArray(root.profiles)
    if (!rawProfiles) return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }

    const ids = new Set()
    const profiles = []
    let validateCustomLaunchTemplate = null
    for (const rawProfile of rawProfiles) {
      if (!isPlainRecord(rawProfile)) return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
      const profileV1 = root.version === 1 || root.version === 3
        ? readExactOwnDataFields(rawProfile, ['id', 'label', 'kind', 'executablePath'])
        : null
      const profileV2 = root.version === 2 || root.version === 3
        ? readExactOwnDataFields(rawProfile, ['id', 'label', 'kind', 'executablePath', 'adapterId'])
        : null
      const profileCustomV3 = root.version === 3
        ? readExactOwnDataFields(rawProfile, ['id', 'label', 'kind', 'executablePath', 'customLaunch'])
        : null
      const profile = profileV1 || profileV2 || profileCustomV3
      if (!profile || !isNonBlankNulFreeString(profile.id) || !isNonBlankNulFreeString(profile.label) ||
          !['krkr', 'ons', 'custom'].includes(profile.kind) || !isNonBlankNulFreeString(profile.executablePath) ||
          ids.has(profile.id)) {
        return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
      }
      const isV2Profile = Boolean(profileV2)
      const isNewCustomProfile = Boolean(profileCustomV3)
      if (isNewCustomProfile && profile.kind !== 'custom') {
        return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
      }
      if (isV2Profile && profile.adapterId !== null &&
          profile.adapterId !== GAME_LAUNCH_TOOL_ADAPTERS.KRKRZ &&
          profile.adapterId !== GAME_LAUNCH_TOOL_ADAPTERS.ONS_YURI) {
        return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
      }
      if (isV2Profile && profile.adapterId !== null) {
        const expectedAdapter = profile.kind === 'krkr'
          ? GAME_LAUNCH_TOOL_ADAPTERS.KRKRZ
          : profile.kind === 'ons'
            ? GAME_LAUNCH_TOOL_ADAPTERS.ONS_YURI
            : null
        if (!expectedAdapter || profile.adapterId !== expectedAdapter) {
          return { ok: false, code: 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH' }
        }
      }
      let customLaunch = null
      if (isNewCustomProfile) {
        if (!validateCustomLaunchTemplate) {
          let shared
          try {
            shared = await import('../../shared/custom-game-launch-plan.mjs')
          } catch {
            return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
          }
          validateCustomLaunchTemplate = shared.validateCustomLaunchTemplate
        }
        const validation = validateCustomLaunchTemplate(profile.customLaunch)
        if (!validation.ok) {
          return { ok: false, code: validation.code === 'CUSTOM_MODE_UNSUPPORTED'
            ? 'CUSTOM_MODE_UNSUPPORTED'
            : 'INVALID_GAME_LAUNCH_TOOLS' }
        }
        customLaunch = validation.value
      }
      ids.add(profile.id)
      if (isNewCustomProfile) {
        profiles.push({
          id: profile.id,
          label: profile.label,
          kind: 'custom',
          executablePath: profile.executablePath,
          customLaunch,
        })
      } else if (isV2Profile) {
        profiles.push({
          id: profile.id,
          label: profile.label,
          kind: profile.kind,
          executablePath: profile.executablePath,
          adapterId: profile.adapterId,
        })
      } else {
        profiles.push({ id: profile.id, label: profile.label, kind: profile.kind, executablePath: profile.executablePath })
      }
    }
    return { ok: true, value: { version: root.version, profiles } }
  } catch {
    return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
  }
}

async function readCurrentGameLaunchTools() {
  try {
    const sqlite = require('../database/sqlite')
    if (!sqlite || typeof sqlite.getSettingsFromSqlite !== 'function') {
      return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
    }
    const response = await sqlite.getSettingsFromSqlite()
    const responseOk = readOwnDataProperty(response, 'ok')
    const responseSettings = readOwnDataProperty(response, 'settings')
    if (!responseOk.ok || !responseSettings.ok || responseOk.value !== true || !responseSettings.found ||
        !isPlainRecord(responseSettings.value)) {
      return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
    }
    const game = readOwnDataProperty(responseSettings.value, 'game')
    if (!game.ok) return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
    if (!game.found) return { ok: true, value: null }
    if (!isPlainRecord(game.value)) return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
    const launchTools = readOwnDataProperty(game.value, 'launchTools')
    if (!launchTools.ok) return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
    if (!launchTools.found) return { ok: true, value: null }
    return await validateGameLaunchToolsForExecution(launchTools.value)
  } catch {
    return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
  }
}

function isFiniteNumericOptionValue(value) {
  if (typeof value !== 'string' || !/^[+-]?(?:(?:\d+\.?\d*)|(?:\.\d+))(?:[eE][+-]?\d+)?$/.test(value)) {
    return false
  }
  return Number.isFinite(Number(value))
}

function isPositiveIntegerOptionValue(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return false
  const numeric = Number(value)
  return Number.isSafeInteger(numeric) && numeric > 0
}

function validateONSOptionTokens(tokens, invalidCode, entryConflictCode) {
  for (let index = 0; index < tokens.length;) {
    const token = tokens[index]
    if (typeof token !== 'string' || !token || token.includes('\0')) {
      return { ok: false, code: invalidCode }
    }
    if (ONS_ROOT_OPTIONS.has(token)) return { ok: false, code: entryConflictCode }
    if (ONS_NON_START_OPTIONS.has(token)) return { ok: false, code: invalidCode }
    if (ONS_ZERO_VALUE_OPTIONS.has(token)) {
      index += 1
      continue
    }
    if (!ONS_ONE_VALUE_OPTIONS.has(token)) return { ok: false, code: invalidCode }

    const value = tokens[index + 1]
    if (typeof value !== 'string' || !value || value.includes('\0')) {
      return { ok: false, code: invalidCode }
    }
    if (ONS_ROOT_OPTIONS.has(value)) return { ok: false, code: entryConflictCode }
    if (ONS_ALL_RECOGNIZED_OPTIONS.has(value)) return { ok: false, code: invalidCode }
    if ((token === '--width' || token === '--height') && !isPositiveIntegerOptionValue(value)) {
      return { ok: false, code: invalidCode }
    }
    if (token === '--sharpness' && !isFiniteNumericOptionValue(value)) {
      return { ok: false, code: invalidCode }
    }
    if (token === '--cdnumber' && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) {
      return { ok: false, code: invalidCode }
    }
    index += 2
  }
  return { ok: true }
}

function isCWhitespaceByte(value) {
  return value === 0x20 || value === 0x09 || value === 0x0a || value === 0x0b || value === 0x0c || value === 0x0d
}

function readFirstONSOptionTokens(buffer) {
  const tokens = []
  let tokenStart = -1
  for (let index = 0; index <= buffer.length; index += 1) {
    const atEnd = index === buffer.length
    const isWhitespace = atEnd || isCWhitespaceByte(buffer[index])
    if (!isWhitespace) {
      if (tokenStart < 0) tokenStart = index
      if (tokens.length < ONS_ARGS_MAX_TOKENS && index - tokenStart + 1 >= ONS_ARGS_TOKEN_BUFFER_BYTES) {
        return { ok: false, code: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' }
      }
      if (tokens.length < ONS_ARGS_MAX_TOKENS && buffer[index] === 0) {
        return { ok: false, code: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' }
      }
      continue
    }

    if (tokenStart >= 0) {
      if (tokens.length < ONS_ARGS_MAX_TOKENS) {
        const tokenBytes = buffer.subarray(tokenStart, index)
        if (tokenBytes.length >= ONS_ARGS_TOKEN_BUFFER_BYTES || tokenBytes.includes(0)) {
          return { ok: false, code: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' }
        }
        tokens.push(tokenBytes.toString('latin1'))
      }
      tokenStart = -1
      if (tokens.length >= ONS_ARGS_MAX_TOKENS) break
    }
  }
  return { ok: true, tokens }
}

function statsMatch(left, right) {
  if (!left || !right || left.size !== right.size || left.mtimeMs !== right.mtimeMs) return false
  if (typeof left.dev === 'number' && typeof right.dev === 'number' && left.dev !== right.dev) return false
  if (typeof left.ino === 'number' && typeof right.ino === 'number' && left.ino !== right.ino) return false
  return true
}

function readBoundedONSArgsFile(filePath) {
  let descriptor = null
  try {
    let pathStat
    try {
      pathStat = fs.statSync(filePath)
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        return { ok: true, tokens: [], snapshot: { path: filePath, exists: false } }
      }
      return { ok: false, code: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' }
    }
    if (!pathStat.isFile() || pathStat.size > ONS_ARGS_MAX_BYTES) {
      return { ok: false, code: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' }
    }
    fs.accessSync(filePath, fs.constants.R_OK)
    descriptor = fs.openSync(filePath, 'r')
    const openedStat = fs.fstatSync(descriptor)
    if (!openedStat.isFile() || openedStat.size > ONS_ARGS_MAX_BYTES || !statsMatch(pathStat, openedStat)) {
      return { ok: false, code: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' }
    }

    const buffer = Buffer.alloc(ONS_ARGS_MAX_BYTES + 1)
    const bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, 0)
    const readStat = fs.fstatSync(descriptor)
    const currentPathStat = fs.statSync(filePath)
    if (bytesRead > ONS_ARGS_MAX_BYTES || bytesRead !== readStat.size ||
        readStat.size > ONS_ARGS_MAX_BYTES || !statsMatch(openedStat, readStat) ||
        !statsMatch(readStat, currentPathStat)) {
      return { ok: false, code: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' }
    }

    const parsed = readFirstONSOptionTokens(buffer.subarray(0, bytesRead))
    if (!parsed.ok) return parsed
    return {
      ok: true,
      tokens: parsed.tokens,
      snapshot: {
        path: filePath,
        exists: true,
        size: currentPathStat.size,
        mtimeMs: currentPathStat.mtimeMs,
        dev: currentPathStat.dev,
        ino: currentPathStat.ino,
      },
    }
  } catch {
    return { ok: false, code: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' }
  } finally {
    if (descriptor !== null) {
      try { fs.closeSync(descriptor) } catch {}
    }
  }
}

function isONSArgsSnapshotCurrent(snapshot) {
  try {
    const current = fs.statSync(snapshot.path)
    if (!snapshot.exists || !current.isFile() || current.size > ONS_ARGS_MAX_BYTES) return false
    return statsMatch(snapshot, current)
  } catch (error) {
    return !snapshot.exists && Boolean(error && error.code === 'ENOENT')
  }
}

function hasEngineEntryExtension(resourcePath) {
  return typeof resourcePath === 'string' && GAME_ENGINE_ENTRY_EXTENSIONS.has(path.extname(resourcePath).toLowerCase())
}

function inspectReadablePath(filePath) {
  try {
    const stats = fs.statSync(filePath)
    fs.accessSync(filePath, fs.constants.R_OK)
    return { ok: true, stats }
  } catch (error) {
    const missing = Boolean(error && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))
    return { ok: false, missing }
  }
}

function isOrdinaryWindowsDriveAbsolutePath(value) {
  if (typeof value !== 'string' || !path.win32.isAbsolute(value)) return false
  return /^[a-zA-Z]:[\\/]+$/.test(path.win32.parse(value).root)
}

function isPrintableAsciiONSRoot(value) {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= ONS_ROOT_MAX_ASCII_BYTES &&
    /^[\x20-\x7e]+$/.test(value)
}

function selectONSRootArgument(entryDirectory, workingDirectory) {
  if (!isOrdinaryWindowsDriveAbsolutePath(entryDirectory) ||
      !isOrdinaryWindowsDriveAbsolutePath(workingDirectory)) {
    return null
  }

  const entryDrive = path.win32.parse(entryDirectory).root.slice(0, 2).toLowerCase()
  const workingDrive = path.win32.parse(workingDirectory).root.slice(0, 2).toLowerCase()
  if (entryDrive === workingDrive) {
    const relativeRoot = path.win32.relative(workingDirectory, entryDirectory) || '.'
    const isRelativeRoot = !path.win32.isAbsolute(relativeRoot) &&
      !/^[a-zA-Z]:/.test(relativeRoot) &&
      !/^[\\/]{2}/.test(relativeRoot)
    if (isRelativeRoot && isPrintableAsciiONSRoot(relativeRoot)) return relativeRoot
  }

  return isPrintableAsciiONSRoot(entryDirectory) ? entryDirectory : null
}

function buildToolLaunchPlan(resourcePath, config, registry) {
  if (!config || config.mode !== 'tool-v2') {
    return { ok: false, code: 'GAME_LAUNCH_ENTRY_REQUIRED' }
  }
  if (!registry || !Array.isArray(registry.profiles)) {
    return { ok: false, code: 'GAME_LAUNCH_TOOL_NOT_FOUND' }
  }
  const profile = registry.profiles.find((candidate) => candidate.id === config.value.toolId)
  if (!profile) return { ok: false, code: 'GAME_LAUNCH_TOOL_NOT_FOUND' }

  if (profile.adapterId === null || profile.adapterId === undefined) {
    return { ok: false, code: 'GAME_LAUNCH_TOOL_ADAPTER_REQUIRED' }
  }
  const expectedAdapter = profile.kind === 'krkr'
    ? GAME_LAUNCH_TOOL_ADAPTERS.KRKRZ
    : profile.kind === 'ons'
      ? GAME_LAUNCH_TOOL_ADAPTERS.ONS_YURI
      : null
  if (!expectedAdapter || profile.adapterId !== expectedAdapter) {
    return { ok: false, code: 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH' }
  }

  if (!path.isAbsolute(profile.executablePath) || path.extname(profile.executablePath).toLowerCase() !== '.exe') {
    return { ok: false, code: 'GAME_LAUNCH_TOOL_NOT_FOUND' }
  }
  const toolPath = inspectReadablePath(profile.executablePath)
  if (!toolPath.ok || !toolPath.stats.isFile()) {
    return { ok: false, code: 'GAME_LAUNCH_TOOL_NOT_FOUND' }
  }

  if (typeof resourcePath !== 'string' || !path.isAbsolute(resourcePath)) {
    return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }
  }
  const resourceAnchor = inspectReadablePath(resourcePath)
  if (!resourceAnchor.ok) {
    return { ok: false, code: resourceAnchor.missing ? 'GAME_LAUNCH_ENTRY_NOT_FOUND' : 'GAME_LAUNCH_ENTRY_INVALID' }
  }
  if (!resourceAnchor.stats.isFile()) return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }

  const entry = config.value.entry
  if (entry.kind === 'xp3' && profile.adapterId !== GAME_LAUNCH_TOOL_ADAPTERS.KRKRZ) {
    return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }
  }
  const resourceDirectory = path.dirname(resourcePath)
  const entryPath = path.resolve(resourceDirectory, entry.relativePath)
  const resourceRoot = path.parse(resourceDirectory).root.toLowerCase()
  const entryRoot = path.parse(entryPath).root.toLowerCase()
  if (!resourceRoot || resourceRoot !== entryRoot) return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }

  const entryInspection = inspectReadablePath(entryPath)
  if (!entryInspection.ok) {
    return { ok: false, code: entryInspection.missing ? 'GAME_LAUNCH_ENTRY_NOT_FOUND' : 'GAME_LAUNCH_ENTRY_INVALID' }
  }

  let entryDirectory
  if (entry.kind === 'directory') {
    if (!entryInspection.stats.isDirectory()) return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }
    entryDirectory = entryPath
  } else {
    if (!entryInspection.stats.isFile() || path.extname(entryPath).toLowerCase() !== '.xp3') {
      return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }
    }
    entryDirectory = path.dirname(entryPath)
  }

  if (profile.adapterId === GAME_LAUNCH_TOOL_ADAPTERS.ONS_YURI) {
    if (entry.kind !== 'directory') return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }
    const scriptExists = ONS_SCRIPT_FILES.some((name) => {
      const script = inspectReadablePath(path.join(entryDirectory, name))
      return script.ok && script.stats.isFile()
    })
    if (!scriptExists) return { ok: false, code: 'GAME_LAUNCH_ENTRY_NOT_FOUND' }
  }

  const workingDirectory = config.value.workingDirectory.mode === 'custom'
    ? config.value.workingDirectory.path
    : entryDirectory
  const workingDirectoryInspection = inspectReadablePath(workingDirectory)
  if (!path.isAbsolute(workingDirectory) || !workingDirectoryInspection.ok ||
      !workingDirectoryInspection.stats.isDirectory()) {
    return { ok: false, code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' }
  }

  let args
  let localOptionsSnapshot = null
  if (profile.adapterId === GAME_LAUNCH_TOOL_ADAPTERS.KRKRZ) {
    args = [entryPath, '--', ...config.value.extraArgs]
  } else {
    const commandOptions = validateONSOptionTokens(
      config.value.extraArgs,
      'GAME_LAUNCH_ARGUMENTS_INVALID',
      'GAME_ENGINE_ENTRY_CONFLICT',
    )
    if (!commandOptions.ok) return commandOptions

    const localOptions = readBoundedONSArgsFile(path.join(entryDirectory, 'ons_args'))
    if (!localOptions.ok) return localOptions
    const localValidation = validateONSOptionTokens(
      localOptions.tokens,
      'GAME_ENGINE_LOCAL_OPTIONS_INVALID',
      'GAME_ENGINE_LOCAL_OPTIONS_INVALID',
    )
    if (!localValidation.ok) return localValidation
    localOptionsSnapshot = localOptions.snapshot
    const rootArg = selectONSRootArgument(entryDirectory, workingDirectory)
    if (rootArg === null) return { ok: false, code: 'GAME_ENGINE_ROOT_PATH_UNSUPPORTED' }
    args = ['--root', rootArg, ...config.value.extraArgs]
  }

  return {
    ok: true,
    value: {
      command: profile.executablePath,
      args,
      cwd: workingDirectory,
      actualExecutablePath: profile.executablePath,
      launchKind: 'engine',
      adapterId: profile.adapterId,
      localOptionsSnapshot,
    },
  }
}

async function buildCustomToolLaunchPlan(resourcePath, configResult, registry) {
  if (!configResult || configResult.mode !== 'tool-v3') {
    return { ok: false, code: 'CUSTOM_MODE_UNSUPPORTED' }
  }
  if (!registry || !Array.isArray(registry.profiles)) {
    return { ok: false, code: 'GAME_LAUNCH_TOOL_NOT_FOUND' }
  }
  const profile = registry.profiles.find((candidate) => candidate.id === configResult.value.toolId)
  if (!profile) return { ok: false, code: 'GAME_LAUNCH_TOOL_NOT_FOUND' }
  if (profile.kind !== 'custom') return { ok: false, code: 'TOOL_KIND_MISMATCH' }
  if (!profile.customLaunch) return { ok: false, code: 'CUSTOM_TEMPLATE_REQUIRED' }

  let buildCustomGameLaunchPlan
  try {
    ({ buildCustomGameLaunchPlan } = await import('../../shared/custom-game-launch-plan.mjs'))
  } catch {
    return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
  }
  if (typeof resourcePath !== 'string' || !path.isAbsolute(resourcePath)) {
    return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }
  }
  const resolvedResourcePath = path.resolve(resourcePath)
  const resourceInspection = inspectReadablePath(resolvedResourcePath)
  if (!resourceInspection.ok) {
    return { ok: false, code: resourceInspection.missing ? 'GAME_LAUNCH_ENTRY_NOT_FOUND' : 'GAME_LAUNCH_ENTRY_INVALID' }
  }
  const resourceKind = resourceInspection.stats.isDirectory()
    ? 'directory'
    : resourceInspection.stats.isFile()
      ? 'file'
      : null
  if (!resourceKind) return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }

  const plan = buildCustomGameLaunchPlan({
    profile,
    config: configResult.value,
    resolvedResourcePath,
    resourceKind,
  })
  if (!plan.ok) return plan

  const toolInspection = inspectReadablePath(plan.executablePath)
  if (!toolInspection.ok || !toolInspection.stats.isFile()) {
    return { ok: false, code: 'GAME_LAUNCH_TOOL_NOT_FOUND' }
  }

  if (plan.entryPath !== null) {
    const entryInspection = inspectReadablePath(plan.entryPath)
    if (!entryInspection.ok) {
      return { ok: false, code: entryInspection.missing ? 'GAME_LAUNCH_ENTRY_NOT_FOUND' : 'GAME_LAUNCH_ENTRY_INVALID' }
    }
    const entryMatches = configResult.value.entry.kind === 'file'
      ? entryInspection.stats.isFile()
      : entryInspection.stats.isDirectory()
    if (!entryMatches) return { ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' }
  }

  const workingDirectoryInspection = inspectReadablePath(plan.cwd)
  if (!path.isAbsolute(plan.cwd) || !workingDirectoryInspection.ok ||
      !workingDirectoryInspection.stats.isDirectory()) {
    return { ok: false, code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' }
  }

  return {
    ok: true,
    value: {
      command: plan.executablePath,
      args: plan.args,
      cwd: plan.cwd,
      actualExecutablePath: plan.executablePath,
      launchKind: 'custom',
      resourceKind,
    },
  }
}

/**
 * 解析 Windows .lnk 快捷方式，获取目标路径
 * @param {string} shortcutPath - 快捷方式路径
 * @returns {Promise<{targetPath?: string, workingDir?: string, arguments?: string}>} 解析结果
 */
async function resolveShortcut(shortcutPath) {
  return new Promise((resolve) => {
    const psScript = '$wshell = New-Object -ComObject WScript.Shell; ' +
      '$shortcut = $wshell.CreateShortcut($env:GRM_SHORTCUT_LITERAL_PATH); ' +
      '$result = @{ TargetPath = $shortcut.TargetPath; ' +
      'WorkingDirectory = $shortcut.WorkingDirectory; ' +
      'Arguments = $shortcut.Arguments }; ' +
      '$result | ConvertTo-Json'
    const env = {
      ...process.env,
      GRM_SHORTCUT_LITERAL_PATH: shortcutPath,
    }

    execFile('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      psScript,
    ], {
      shell: false,
      windowsHide: true,
      env,
    }, (error, stdout, stderr) => {
      if (error) {
        console.warn('解析快捷方式失败:', error)
        resolve({})
        return
      }
      
      try {
        const result = JSON.parse(stdout.trim())
        resolve({
          targetPath: result.TargetPath,
          workingDir: result.WorkingDirectory,
          arguments: result.Arguments
        })
      } catch (e) {
        console.warn('解析快捷方式结果失败:', e)
        resolve({})
      }
    })
  })
}

function parseWindowsArgumentFragment(argumentFragment) {
  if (typeof argumentFragment !== 'string') {
    throw new TypeError('Shortcut arguments must be a string')
  }

  const parsedArguments = []
  let currentArgument = ''
  let inQuotes = false
  let argumentStarted = false
  let index = 0

  while (index < argumentFragment.length) {
    const character = argumentFragment[index]

    if (character === ' ' || character === '\t') {
      if (inQuotes) {
        currentArgument += character
        argumentStarted = true
      } else if (argumentStarted) {
        parsedArguments.push(currentArgument)
        currentArgument = ''
        argumentStarted = false
      }
      index += 1
      continue
    }

    if (character === '\\') {
      let slashEnd = index
      while (argumentFragment[slashEnd] === '\\') {
        slashEnd += 1
      }

      const slashCount = slashEnd - index
      if (argumentFragment[slashEnd] === '"') {
        currentArgument += '\\'.repeat(Math.floor(slashCount / 2))
        argumentStarted = true

        if (slashCount % 2 === 1) {
          currentArgument += '"'
          index = slashEnd + 1
        } else if (inQuotes && argumentFragment[slashEnd + 1] === '"') {
          currentArgument += '"'
          index = slashEnd + 2
        } else {
          inQuotes = !inQuotes
          index = slashEnd + 1
        }
      } else {
        currentArgument += '\\'.repeat(slashCount)
        argumentStarted = true
        index = slashEnd
      }
      continue
    }

    if (character === '"') {
      if (inQuotes && argumentFragment[index + 1] === '"') {
        currentArgument += '"'
        argumentStarted = true
        index += 2
      } else {
        inQuotes = !inQuotes
        argumentStarted = true
        index += 1
      }
      continue
    }

    currentArgument += character
    argumentStarted = true
    index += 1
  }

  if (argumentStarted) {
    parsedArguments.push(currentArgument)
  }

  return parsedArguments
}

const gameProcesses = new Map()
const pendingGameLaunches = new Map()
const gameSessionsByResource = new Map()
const pendingSessionLaunches = new Map()
const acceptedGameLaunches = new Set()
let applicationExitGate = null

function acquireGameLaunchReservation(executablePath) {
  if (pendingGameLaunches.has(executablePath)) return null
  for (const gameInfo of gameProcesses.values()) {
    if (gameInfo && gameInfo.executablePath === executablePath) return null
  }

  const ownerToken = Symbol('game-launch-owner')
  pendingGameLaunches.set(executablePath, ownerToken)
  return ownerToken
}

function releaseGameLaunchReservation(executablePath, ownerToken) {
  if (ownerToken && pendingGameLaunches.get(executablePath) === ownerToken) {
    pendingGameLaunches.delete(executablePath)
  }
}

function beginGameLaunchTicket(privateTicket) {
  if (privateTicket) {
    return acceptedGameLaunches.has(privateTicket) && privateTicket.active
      ? { ok: true, ticket: privateTicket, owner: false }
      : { ok: false, code: 'EXIT_FINISHING' }
  }
  if (applicationExitGate) return { ok: false, code: applicationExitGate.recoveryBlocked ? 'EXIT_RESTORE_RECOVERY_REQUIRED' : 'EXIT_FINISHING' }
  let resolveSettled
  const ticket = {
    active: true,
    settled: new Promise(resolve => { resolveSettled = resolve }),
    resolveSettled: () => resolveSettled(),
  }
  acceptedGameLaunches.add(ticket)
  return { ok: true, ticket, owner: true }
}

function releaseGameLaunchTicket(ticket) {
  if (!ticket || !ticket.active || !acceptedGameLaunches.has(ticket)) return false
  ticket.active = false
  acceptedGameLaunches.delete(ticket)
  ticket.resolveSettled()
  return true
}

function normalizeGameSessionResourceRef(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const keys = Reflect.ownKeys(value)
  if (keys.length !== 2 || keys.some(key => !['resourceType', 'resourceId'].includes(key))) return null
  const identity = require('../database/resource-identity').canonicalResourceIdentity(value.resourceType)
  if (!['games', 'software'].includes(identity) || typeof value.resourceId !== 'string' || !value.resourceId.trim()) return null
  return { resourceType: identity, resourceId: value.resourceId }
}

function gameSessionResourceKey(resourceRef) {
  return `${resourceRef.resourceType}\u0000${resourceRef.resourceId}`
}

function monotonicMilliseconds() {
  return Number(process.hrtime.bigint()) / 1e6
}

function defaultExecutableSessionStats() {
  return { playTime: 0, playCount: 0, visitedSessions: [] }
}

function copyExecutableSessionStats(value) {
  if (!value || typeof value !== 'object') return defaultExecutableSessionStats()
  return {
    playTime: typeof value.playTime === 'number' && Number.isFinite(value.playTime) && value.playTime >= 0 ? value.playTime : 0,
    playCount: Number.isSafeInteger(value.playCount) && value.playCount >= 0 ? value.playCount : 0,
    visitedSessions: Array.isArray(value.visitedSessions) ? value.visitedSessions.filter(item => typeof item === 'string') : [],
  }
}

function hasValidExecutableSessionStats(value) {
  return Boolean(value && typeof value.playTime === 'number' && Number.isFinite(value.playTime) && value.playTime >= 0 &&
    Number.isSafeInteger(value.playCount) && value.playCount >= 0 &&
    Array.isArray(value.visitedSessions) && value.visitedSessions.every(item => typeof item === 'string'))
}

function hasValidExecutableSessionMarker(marker) {
  const fields = ['version', 'sessionId', 'revision', 'phase', 'confirmedAt', 'durationSeconds', 'accountedSeconds', 'lastCheckpointAt']
  const keys = marker && typeof marker === 'object' ? Reflect.ownKeys(marker) : []
  return Boolean(marker && typeof marker === 'object' && !Array.isArray(marker) &&
    keys.every(key => typeof key === 'string' && fields.includes(key)) && marker.version === 1 &&
    typeof marker.sessionId === 'string' && marker.sessionId.length > 0 &&
    Number.isSafeInteger(marker.revision) && marker.revision > 0 &&
    ['started', 'ended'].includes(marker.phase) &&
    Number.isSafeInteger(marker.confirmedAt) && marker.confirmedAt >= 0 &&
    Number.isSafeInteger(marker.durationSeconds) && marker.durationSeconds >= 0 &&
    Number.isSafeInteger(marker.accountedSeconds) && marker.accountedSeconds >= 0 &&
    marker.durationSeconds === marker.accountedSeconds &&
    (marker.lastCheckpointAt === undefined || (Number.isSafeInteger(marker.lastCheckpointAt) && marker.lastCheckpointAt >= 0)))
}

function copySessionMarker(marker) {
  if (!marker || typeof marker !== 'object') return null
  try { return JSON.parse(JSON.stringify(marker)) } catch (_) { return null }
}

function sessionElapsedSeconds(session, now = monotonicMilliseconds()) {
  if (session.phase === 'ended') return session.durationSeconds || 0
  if (!Number.isFinite(session.startedMonotonicMs)) return 0
  return Math.max(0, Math.floor((now - session.startedMonotonicMs) / 1000))
}

function gameSessionSnapshot(session) {
  const ended = session.phase === 'ended'
  const elapsedSeconds = session.phase === 'untracked'
    ? session.accountedSeconds || 0
    : sessionElapsedSeconds(session)
  const snapshot = {
    resourceRef: { ...session.resourceRef },
    sessionId: session.sessionId,
    pid: Number.isSafeInteger(session.pid) && session.pid > 0 ? session.pid : null,
    phase: session.phase,
    confirmedAt: session.confirmedAt,
    elapsedSeconds,
    accountedSeconds: session.accountedSeconds || 0,
    windowTitles: Array.isArray(session.windowTitles) ? [...session.windowTitles] : [],
    gameName: session.gameName || null,
    statsStatus: session.statsStatus,
    statsRevision: Number.isSafeInteger(session.statsRevision) ? session.statsRevision : null,
    stats: copyExecutableSessionStats(session.stats),
  }
  if (ended) {
    snapshot.endedAt = session.endedAt
    snapshot.durationSeconds = session.durationSeconds
    snapshot.exitCode = session.exitCode ?? null
    snapshot.exitSignal = session.exitSignal ?? null
  }
  return snapshot
}

function broadcastGameSession(session) {
  const snapshot = gameSessionSnapshot(session)
  try {
    const trustedWebContents = require('../utils/trusted-webcontents')
    for (const id of trustedWebContents.getTrustedWebContentsIds()) {
      const target = trustedWebContents.getTrustedWebContents(id)
      if (!target || !['main', 'folder'].includes(trustedWebContents.getTrustedRole(target))) continue
      if (typeof target.isDestroyed === 'function' && target.isDestroyed()) continue
      try { target.send('game-session-changed', snapshot) } catch (_) { /* a dead renderer cannot invalidate saved statistics */ }
    }
  } catch (_) { /* broadcast is best-effort; database commit remains authoritative */ }
  return snapshot
}

function mapSessionStatsStatus(result) {
  if (result && result.ok === true && result.status === 'resource-missing') return 'resource-missing'
  if (result && result.ok === false && result.code === 'EXECUTABLE_SESSION_CONFLICT') return 'conflict'
  if (result && result.ok === true && result.status === 'saved') return 'saved'
  return 'pending'
}

function applySessionStatsResult(session, result) {
  const rowResult = result && result.result ? result.result :
    result && Array.isArray(result.results) ? result.results[0] : null
  const status = mapSessionStatsStatus(rowResult || result)
  session.statsStatus = status
  if (status === 'saved' && rowResult) {
    session.stats = copyExecutableSessionStats(rowResult.stats)
    session.marker = copySessionMarker(rowResult.marker)
    session.statsRevision = Number.isSafeInteger(rowResult.marker?.revision) ? rowResult.marker.revision : null
    session.accountedSeconds = Number.isSafeInteger(rowResult.marker?.accountedSeconds) ? rowResult.marker.accountedSeconds : 0
    return rowResult
  }
  return rowResult
}

function runSessionStatsWrite(session, phase, elapsedSeconds) {
  if (session.statsInFlight) return session.statsInFlight
  let input
  if (phase === 'start') {
    input = {
      resourceRef: session.resourceRef,
      sessionId: session.sessionId,
      phase: 'start',
      confirmedAt: session.confirmedAt,
      expectedMarker: session.preflightMarker,
    }
  } else if (phase === 'end') {
    input = {
      resourceRef: session.resourceRef,
      sessionId: session.sessionId,
      phase: 'end',
      confirmedAt: session.confirmedAt,
      durationSeconds: session.durationSeconds,
      expectedMarker: session.startSaved ? session.marker : session.preflightMarker,
    }
  } else {
    input = {
      resourceRef: session.resourceRef,
      sessionId: session.sessionId,
      phase: 'checkpoint',
      confirmedAt: session.confirmedAt,
      elapsedSeconds,
      checkpointAt: Date.now(),
      expectedMarker: session.startSaved ? session.marker : session.preflightMarker,
    }
  }

  const promise = Promise.resolve().then(() => require('../database/sqlite').recordExecutableSessionStats(input))
    .catch(() => ({ ok: false, code: 'DATABASE_ERROR' }))
    .then(result => {
      const rowResult = applySessionStatsResult(session, result)
      if (session.statsStatus === 'saved') {
        if (phase === 'start') session.startSaved = true
        if (phase === 'end' || (rowResult?.marker?.phase === 'ended')) {
          session.startSaved = true
          session.endSaved = true
        }
        if (phase === 'checkpoint') session.startSaved = true
      }
      return gameSessionSnapshot(session)
    })
    .finally(() => {
      if (session.statsInFlight === promise) session.statsInFlight = null
    })
  session.statsInFlight = promise
  return promise
}

function persistSessionStart(session) {
  if (session.startSaved || session.statsStatus === 'resource-missing' || session.statsStatus === 'conflict') {
    return Promise.resolve(gameSessionSnapshot(session))
  }
  if (session.statsInFlight) return session.statsInFlight
  return runSessionStatsWrite(session, session.phase === 'ended' ? 'end' : 'start')
}

function persistSessionEnd(session) {
  const beforeEnd = session.statsInFlight || Promise.resolve()
  return beforeEnd.catch(() => undefined).then(() => {
    if (session.endSaved || session.statsStatus === 'resource-missing' || session.statsStatus === 'conflict') {
      return gameSessionSnapshot(session)
    }
    return runSessionStatsWrite(session, 'end')
  })
}

function acknowledgeGameSession(session, gameInfo, windowTitles) {
  if (!session || session.phase !== 'pending') return
  session.phase = 'running'
  session.pid = gameInfo.process?.pid ?? null
  session.process = gameInfo.process
  session.gameInfo = gameInfo
  session.confirmedAt = Date.now()
  session.startedMonotonicMs = monotonicMilliseconds()
  session.windowTitles = Array.isArray(windowTitles) ? [...windowTitles] : []
  gameSessionsByResource.set(gameSessionResourceKey(session.resourceRef), session)
  session.startPromise = persistSessionStart(session)
}

function finishGameSession(session, code, signal) {
  if (!session || session.phase !== 'running') return session?.endPromise || Promise.resolve(null)
  session.phase = 'ended'
  session.endedAt = Date.now()
  session.durationSeconds = sessionElapsedSeconds({ ...session, phase: 'running' })
  session.accountedSeconds = session.accountedSeconds || 0
  session.exitCode = code ?? null
  session.exitSignal = signal ?? null
  session.endPromise = persistSessionEnd(session).then(() => broadcastGameSession(session))
  return session.endPromise
}

function hasUnsettledSessionStats(session) {
  if (!session || session.statsStatus === 'resource-missing') return false
  return Boolean(session.statsInFlight || session.statsStatus === 'pending' || session.statsStatus === 'conflict' ||
    (session.phase === 'ended' && !session.endSaved))
}

async function beginApplicationExit(attemptId, kind) {
  if (typeof attemptId !== 'string' || !attemptId || !['quit', 'restore', 'window'].includes(kind)) {
    return { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }
  }
  if (kind === 'window') return { ok: true }
  if (applicationExitGate && applicationExitGate.attemptId !== attemptId) {
    return { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }
  }
  if (!applicationExitGate) {
    applicationExitGate = { attemptId, kind, recoveryBlocked: false }
  }
  const gate = applicationExitGate
  if (gate.kind !== kind) return { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }

  if (kind === 'restore') {
    const hasOwnedChild = gameProcesses.size > 0 || [...gameSessionsByResource.values()].some(session => session.phase === 'running')
    const hasPendingLaunch = acceptedGameLaunches.size > 0 || pendingSessionLaunches.size > 0
    const hasUnsettledStats = [...gameSessionsByResource.values()].some(hasUnsettledSessionStats)
    if (hasOwnedChild || hasPendingLaunch || hasUnsettledStats) return { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }
    return { ok: true }
  }

  const accepted = [...acceptedGameLaunches].map(ticket => ticket.settled)
  if (accepted.length > 0) await Promise.all(accepted)
  return applicationExitGate === gate
    ? { ok: true }
    : { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }
}

function isApplicationExitCurrent(attemptId, kind) {
  return Boolean(applicationExitGate && applicationExitGate.attemptId === attemptId &&
    applicationExitGate.kind === kind && !applicationExitGate.recoveryBlocked)
}

function abortApplicationExit(attemptId, code) {
  const gate = applicationExitGate
  if (!gate || gate.attemptId !== attemptId) return false
  if (code === 'EXIT_RESTORE_RECOVERY_REQUIRED') {
    gate.recoveryBlocked = true
    return false
  }
  applicationExitGate = null
  return true
}

async function checkpointApplicationQuit(attemptId) {
  const gate = applicationExitGate
  if (!gate || gate.attemptId !== attemptId || gate.kind !== 'quit' || gate.recoveryBlocked) {
    return { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }
  }
  const writes = [...gameSessionsByResource.values()]
    .filter(session => session.phase === 'running' || (session.phase === 'ended' && !session.endSaved))
    .map(session => session.statsInFlight).filter(Boolean)
  if (writes.length > 0) await Promise.all(writes.map(promise => promise.catch(() => undefined)))
  if (applicationExitGate !== gate) return { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }

  const checkpointAt = Date.now()
  const monotonicNow = monotonicMilliseconds()
  const sessions = [...gameSessionsByResource.values()].filter(session =>
    session.phase === 'running' || (session.phase === 'ended' && !session.endSaved)
  )
  const operations = sessions.map(session => session.phase === 'ended'
    ? {
      resourceRef: session.resourceRef,
      sessionId: session.sessionId,
      phase: 'end',
      confirmedAt: session.confirmedAt,
      durationSeconds: session.durationSeconds,
      expectedMarker: session.startSaved ? session.marker : session.preflightMarker,
    }
    : {
      resourceRef: session.resourceRef,
      sessionId: session.sessionId,
      phase: 'checkpoint',
      confirmedAt: session.confirmedAt,
      elapsedSeconds: Math.max(session.accountedSeconds || 0,
        Number.isFinite(session.startedMonotonicMs) ? Math.max(0, Math.floor((monotonicNow - session.startedMonotonicMs) / 1000)) : 0),
      checkpointAt,
      expectedMarker: session.startSaved ? session.marker : session.preflightMarker,
    })
  if (operations.length === 0) return { ok: true }

  let result
  try { result = require('../database/sqlite').recordExecutableSessionStats({ operations }) } catch (_) {
    return { ok: false, code: 'EXIT_GAME_SESSION_STATS_UNSAVED' }
  }
  if (!result || result.ok !== true || !Array.isArray(result.results) || result.results.length !== sessions.length) {
    return { ok: false, code: 'EXIT_GAME_SESSION_STATS_UNSAVED' }
  }
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index]
    const rowResult = result.results[index]
    if (rowResult.status === 'resource-missing') {
      session.statsStatus = 'resource-missing'
      continue
    }
    if (rowResult.status !== 'saved') return { ok: false, code: 'EXIT_GAME_SESSION_STATS_UNSAVED' }
  }
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index]
    const rowResult = result.results[index]
    if (rowResult.status === 'resource-missing') continue
    session.stats = copyExecutableSessionStats(rowResult.stats)
    session.marker = copySessionMarker(rowResult.marker)
    session.statsRevision = rowResult.marker?.revision ?? null
    session.accountedSeconds = rowResult.marker?.accountedSeconds ?? 0
    session.statsStatus = 'saved'
    session.startSaved = true
    if (session.phase === 'ended') session.endSaved = true
    broadcastGameSession(session)
  }
  return { ok: true }
}

/**
 * 加载设置文件
 * @returns {Promise<Object|null>} 设置对象，如果加载失败则返回null
 */
async function loadSettings() {
  try {
    // 获取当前文件所在目录（public/js/services/）
    const currentDir = __dirname
    // 获取应用根目录（public/）
    const publicDir = path.join(currentDir, '../..')
    // 获取项目根目录（green-resources-manager/）
    const projectRoot = path.join(publicDir, '..')
    
    // 可能的设置文件路径
    const possibleSettingsPaths = require('../utils/data-root').usesRedirectedStorage()
      ? [path.join(require('../database/sqlite').getSaveDataDirectory(), 'Settings', 'settings.json')]
      : [
      path.join(projectRoot, 'SaveData', 'Settings', 'settings.json'),
      path.join(publicDir, '..', 'SaveData', 'Settings', 'settings.json'),
      path.join(process.cwd(), 'SaveData', 'Settings', 'settings.json')
    ]
    
    for (const settingsPath of possibleSettingsPaths) {
      try {
        const normalizedPath = path.normalize(settingsPath)
        if (fs.existsSync(normalizedPath)) {
          const result = await fileUtils.readJsonFile(normalizedPath)
          if (result.success && result.data && result.data.settings) {
            console.log('✅ 成功加载设置文件:', normalizedPath)
            return result.data.settings
          }
        }
      } catch (error) {
        continue
      }
    }
    
    console.warn('⚠️ 未找到设置文件，使用默认设置')
    return null
  } catch (error) {
    console.error('加载设置文件失败:', error)
    return null
  }
}

/**
 * 查找 Ruffle 可执行文件路径
 * @returns {Promise<string|null>} Ruffle 路径，如果未找到则返回null
 */
async function findRufflePath() {
  try {
    // 获取当前文件所在目录（public/js/services/）
    const currentDir = __dirname
    // 获取项目根目录（开发环境）
    const projectRoot = path.join(currentDir, '../../..')
    
    // 判断是否为打包环境
    const isPackaged = app.isPackaged
    
    // 获取应用安装根目录
    let appRootPath
    if (isPackaged) {
      // 打包环境：extraFiles 会将文件放到应用安装根目录（可执行文件所在目录）
      // process.execPath 是可执行文件的路径，其目录就是应用安装根目录
      appRootPath = path.dirname(process.execPath)
      console.log('🔍 查找 Ruffle（打包环境）')
      console.log('  可执行文件路径:', process.execPath)
      console.log('  应用根目录:', appRootPath)
    } else {
      // 开发环境：使用项目根目录
      appRootPath = projectRoot
      console.log('🔍 查找 Ruffle（开发环境）')
      console.log('  项目根目录:', appRootPath)
    }
    
    // 可能的 Ruffle 路径（按优先级排序）
    // 注意：打包后，extraFiles 会将文件放到应用安装根目录下的 third-party/ 目录
    const possiblePaths = []
    
    if (isPackaged) {
      // 打包环境的路径
      possiblePaths.push(
        // 应用安装根目录/third-party/ruffle-nightly-2025_12_20-windows-x86_64/ruffle.exe
        path.join(appRootPath, 'third-party', 'ruffle-nightly-2025_12_20-windows-x86_64', 'ruffle.exe'),
        // 备用路径：尝试在 resources 同级目录查找（某些打包配置可能不同）
        path.join(path.dirname(app.getAppPath()), '..', 'third-party', 'ruffle-nightly-2025_12_20-windows-x86_64', 'ruffle.exe')
      )
    } else {
      // 开发环境的路径
      possiblePaths.push(
        // src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/ruffle.exe
        path.join(appRootPath, 'src', 'third-party', 'ruffle-nightly-2025_12_20-windows-x86_64', 'ruffle.exe')
      )
    }

    // 检查每个路径
    for (const rufflePath of possiblePaths) {
      try {
        const normalizedPath = path.normalize(rufflePath)
        console.log('  📂 检查路径:', normalizedPath)
        if (fs.existsSync(normalizedPath)) {
          console.log('✅ 找到 Ruffle:', normalizedPath)
          return normalizedPath
        }
      } catch (error) {
        // 忽略路径错误，继续查找下一个
        console.log('  ⚠️ 路径检查失败:', error.message)
        continue
      }
    }

    console.warn('⚠️ 未找到 Ruffle 可执行文件')
    console.warn('已检查的路径:', possiblePaths.map(p => path.normalize(p)))
    return null
  } catch (error) {
    console.error('❌ 查找 Ruffle 路径时出错:', error)
    return null
  }
}

/**
 * 获取当前运行的游戏进程数量。
 * @returns {number} 游戏进程数量。
 */
function getGameProcessesCount() {
  return gameProcesses.size
}

/**
 * 通过 PID 查找对应的游戏信息（包括子进程）。
 * 如果直接匹配失败，会通过向上遍历进程树来查找父进程。
 * @param {number} pid - 进程 ID。
 * @returns {Promise<Object|null>} 游戏信息对象或 null。
 */
async function findGameInfoByPID(pid) {
  // 首先检查直接匹配
  if (gameProcesses.has(pid)) {
    return gameProcesses.get(pid)
  }

  // 如果不是直接匹配，检查是否是某个游戏进程的子进程
  // 通过向上遍历进程树来查找
  let currentPid = pid
  const maxDepth = 10 // 防止无限循环
  let depth = 0

  try {
    while (depth < maxDepth) {
      // 获取当前进程的父进程 PID
      const parentPid = await windowsUtils.getParentProcessID(currentPid)

      // 检查父进程是否在我们的游戏进程列表中
      if (gameProcesses.has(parentPid)) {
        console.log(`✅ 通过进程树匹配到游戏: PID ${pid} 是游戏进程 ${parentPid} 的子进程`)
        return gameProcesses.get(parentPid)
      }

      // 如果父进程是系统进程（PID < 100），停止查找
      if (parentPid < 100) {
        break
      }

      currentPid = parentPid
      depth++
    }
  } catch (error) {
    // 如果获取父进程失败，返回 null
    console.warn('检查进程树时出错:', error.message)
    return null
  }

  return null
}

/**
 * 启动游戏进程。
 * @param {string} executablePath - 游戏可执行文件路径。
 * @param {string|null} gameName - 游戏名称。
 * @param {Function} getMainWindow - 获取主窗口的函数。
 * @returns {Promise<{success: boolean, pid?: number, windowTitles?: string[], error?: string}>} 启动结果。
 */
async function launchGame(executablePath, gameName, getMainWindow, launchConfig, internalSessionContext) {
  const ticketLease = beginGameLaunchTicket(internalSessionContext?.ticket)
  if (!ticketLease.ok) return { success: false, error: ticketLease.code }
  let reservationToken = null
  try {
    const launchConfigResult = validateGameLaunchConfigForExecution(launchConfig)
    if (!launchConfigResult.ok) {
      return { success: false, error: launchConfigResult.code }
    }
    const launchMode = launchConfigResult.mode
    const directLaunchConfig = launchMode === 'direct' ? launchConfigResult.value : null
    const fileExt = typeof executablePath === 'string' ? path.extname(executablePath).toLowerCase() : ''
    if (launchMode === 'tool-v1') {
      return { success: false, error: 'GAME_LAUNCH_ENTRY_REQUIRED' }
    }
    if (hasEngineEntryExtension(executablePath) && launchMode !== 'tool-v2' && launchMode !== 'tool-v3') {
      return { success: false, error: 'GAME_LAUNCH_CONFIGURATION_REQUIRED' }
    }
    if (directLaunchConfig && fileExt !== '.exe') {
      return { success: false, error: 'GAME_LAUNCH_MODE_UNSUPPORTED' }
    }

    if (typeof executablePath === 'string') {
      reservationToken = acquireGameLaunchReservation(executablePath)
      if (!reservationToken) {
        return { success: false, error: 'GAME_ALREADY_RUNNING' }
      }
    }

    console.log('启动游戏:', executablePath, '游戏名称:', gameName)

    // 引擎分支先返回精确的 anchor/entry 错误；其余旧路径保留原检查。
    if (launchMode !== 'tool-v2' && launchMode !== 'tool-v3' && !fs.existsSync(executablePath)) {
      throw new Error('游戏文件不存在')
    }

    // 检查是否为Flash游戏（.swf文件）或快捷方式（.lnk）
    const isFlashGame = launchMode !== 'tool-v2' && launchMode !== 'tool-v3' && fileExt === '.swf'
    const isShortcut = launchMode !== 'tool-v2' && launchMode !== 'tool-v3' && fileExt === '.lnk'

    let gameProcess
    let actualExecutablePath = executablePath
    let launchKind
    let adapterId

    if (launchMode === 'tool-v2') {
      const registryResult = await readCurrentGameLaunchTools()
      if (!registryResult.ok) return { success: false, error: registryResult.code }
      const plan = buildToolLaunchPlan(executablePath, launchConfigResult, registryResult.value)
      if (!plan.ok) return { success: false, error: plan.code }
      if (plan.value.localOptionsSnapshot && !isONSArgsSnapshotCurrent(plan.value.localOptionsSnapshot)) {
        return { success: false, error: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' }
      }

      actualExecutablePath = plan.value.actualExecutablePath
      launchKind = plan.value.launchKind
      adapterId = plan.value.adapterId
      gameProcess = spawnGameProcess(plan.value.command, plan.value.args, {
        shell: false,
        detached: true,
        stdio: 'ignore',
        cwd: plan.value.cwd,
        env: { ...process.env },
      })
      console.log('✅ 游戏引擎已启动:', plan.value.command, '入口:', plan.value.args[0], '工作目录:', plan.value.cwd)
    } else if (launchMode === 'tool-v3') {
      const registryResult = await readCurrentGameLaunchTools()
      if (!registryResult.ok) return { success: false, error: registryResult.code }
      const plan = await buildCustomToolLaunchPlan(executablePath, launchConfigResult, registryResult.value)
      if (!plan.ok) return { success: false, error: plan.code }

      actualExecutablePath = plan.value.actualExecutablePath
      launchKind = plan.value.launchKind
      gameProcess = spawnGameProcess(plan.value.command, plan.value.args, {
        shell: false,
        detached: true,
        stdio: 'ignore',
        cwd: plan.value.cwd,
        env: { ...process.env },
      })
      console.log('✅ 自定义启动已启动:', plan.value.command, '工作目录:', plan.value.cwd)
    } else if (isFlashGame) {
      // Flash游戏：根据设置选择播放器
      console.log('🎮 检测到Flash游戏')
      
      // 加载设置
      const settings = await loadSettings()
      const useBuiltInFlashPlayer = settings?.useBuiltInFlashPlayer !== false // 默认为true
      const customFlashPlayerPath = settings?.customFlashPlayerPath || ''
      
      let flashPlayerPath = null
      
      if (useBuiltInFlashPlayer) {
        // 使用内置 Ruffle
        console.log('📦 使用内置 Flash 播放器 (Ruffle)')
        flashPlayerPath = await findRufflePath()
        if (!flashPlayerPath) {
          throw new Error('未找到内置 Ruffle。请确保 Ruffle 已正确安装到 third-party 目录。')
        }
      } else {
        // 使用自定义播放器
        console.log('🔧 使用自定义 Flash 播放器')
        if (!customFlashPlayerPath || customFlashPlayerPath.trim() === '') {
          // 通知主窗口显示错误（通过返回错误信息）
          const mainWindow = getMainWindow()
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('flash-player-error', {
              type: 'no-path',
              message: '已选择使用自定义 Flash 播放器，但未指定播放器路径。请在设置中配置自定义播放器路径。'
            })
          }
          throw new Error('未指定自定义 Flash 播放器路径。请在设置中配置。')
        }
        
        // 验证自定义播放器路径
        if (!fs.existsSync(customFlashPlayerPath)) {
          const mainWindow = getMainWindow()
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('flash-player-error', {
              type: 'path-not-found',
              message: `自定义 Flash 播放器路径不存在: ${customFlashPlayerPath}`
            })
          }
          throw new Error(`自定义 Flash 播放器路径不存在: ${customFlashPlayerPath}`)
        }
        
        flashPlayerPath = customFlashPlayerPath
      }

      // 使用选定的播放器运行.swf文件
      actualExecutablePath = flashPlayerPath
      // 获取 .swf 文件所在目录作为工作目录
      const swfDir = path.dirname(executablePath)
      gameProcess = spawnGameProcess(flashPlayerPath, [executablePath], {
        detached: true,
        stdio: 'ignore',
        cwd: swfDir,  // 设置工作目录为 .swf 文件所在目录
        env: { ...process.env }  // 继承当前环境变量（包含 locale 相关设置）
      })
      
      console.log(`✅ 使用 Flash 播放器运行: ${flashPlayerPath} "${executablePath}"`)
      console.log(`   工作目录: ${swfDir}`)
    } else if (isShortcut) {
      // 快捷方式：先解析获取真实路径，然后直接启动真实程序
      console.log('🔗 检测到快捷方式，正在解析...')
      const shortcutInfo = await resolveShortcut(executablePath)
      
      let targetPath = shortcutInfo.targetPath
      let workingDir = shortcutInfo.workingDir || path.dirname(executablePath)
      let args = shortcutInfo.arguments ? parseWindowsArgumentFragment(shortcutInfo.arguments) : []
      
      if (!targetPath || !fs.existsSync(targetPath)) {
        console.warn('⚠️ 无法解析快捷方式或目标文件不存在')
        throw new Error('SHORTCUT_RESOLUTION_FAILED')
      }

      console.log('✅ 快捷方式解析成功，目标路径:', targetPath)
      // 直接启动真实的可执行文件
      actualExecutablePath = targetPath
      gameProcess = spawnGameProcess(targetPath, args, {
        detached: true,
        stdio: 'ignore',
        cwd: workingDir || path.dirname(targetPath),
        env: { ...process.env }
      })
      console.log(`✅ 快捷方式启动，工作目录: ${workingDir}`)
    } else {
      // 普通游戏：直接运行可执行文件
      // 获取游戏可执行文件所在目录作为工作目录
      const gameDir = path.dirname(executablePath)
      const spawnArguments = directLaunchConfig ? directLaunchConfig.extraArgs : []
      const workingDirectory = directLaunchConfig?.workingDirectory.mode === 'custom'
        ? directLaunchConfig.workingDirectory.path
        : gameDir
      gameProcess = spawnGameProcess(executablePath, spawnArguments, {
        detached: true,
        stdio: 'ignore',
        cwd: workingDirectory,  // 设置工作目录为游戏所在目录或经验证的配置目录
        env: { ...process.env }  // 继承当前环境变量（包含 locale 相关设置）
      })
      console.log('✅ 游戏启动，工作目录:', workingDirectory)
    }

    // 记录游戏启动时间
    const startTime = Date.now()
    const gameInfo = {
      process: gameProcess,
      startTime: startTime,
      executablePath: executablePath, // 保存原始路径（.swf文件路径或普通游戏路径）
      actualExecutablePath: actualExecutablePath, // 保存实际运行的可执行文件路径（Ruffle路径或普通游戏路径）
      gameName: gameName || null,
      isFlashGame: isFlashGame,
      ...(internalSessionContext?.session ? { session: internalSessionContext.session } : {}),
      ...(launchKind === 'engine' ? { launchKind, adapterId } : launchKind === 'custom' ? { launchKind } : {}),
    }

    const pid = gameProcess && gameProcess.pid
    const hasValidPid = typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0
    let launchErrorMessage = null
    let processSpawned = false
    let processExited = false
    let acknowledged = false
    let confirmationClosed = false
    let endedEventSent = false
    const removeGameProcessRegistration = () => {
      if (hasValidPid && gameProcesses.get(pid) === gameInfo) {
        gameProcesses.delete(pid)
      }
    }
    const isLaunchReadyForAcknowledgement = () => (
      hasValidPid &&
      processSpawned &&
      !processExited &&
      launchErrorMessage === null &&
      gameProcesses.get(pid) === gameInfo
    )
    const failLaunchConfirmation = () => {
      confirmationClosed = true
      removeGameProcessRegistration()
      return { success: false, error: launchErrorMessage || '游戏进程启动未确认' }
    }

    gameProcess.once('spawn', () => {
      if (!hasValidPid || confirmationClosed || processExited || launchErrorMessage !== null) return
      processSpawned = true
      gameProcesses.set(pid, gameInfo)
    })

    // 监听进程退出事件
    gameProcess.on('exit', (code, signal) => {
      if (processExited) return
      processExited = true
      removeGameProcessRegistration()
      if (!acknowledged || endedEventSent) return
      endedEventSent = true
      console.log(`[DEBUG] 🔴 exit事件触发 - 游戏进程 ${gameProcess.pid} 已退出，退出码: ${code}, 信号: ${signal}, 游戏: ${gameName || executablePath}`)

      // 计算游戏运行时长
      const endTime = Date.now()
      const playTime = Math.floor((endTime - startTime) / 1000) // 转换为秒

      console.log(`[DEBUG] 📊 游戏运行时长: ${playTime} 秒`)

      if (gameInfo.session) {
        void finishGameSession(gameInfo.session, code, signal).catch(() => undefined)
      } else {
        // Legacy callers retain the original path-based completion event.
        const mainWindow = getMainWindow()
        if (mainWindow && !mainWindow.isDestroyed()) {
          console.log(`[DEBUG] 📤 发送 game-process-ended 事件，PID: ${gameProcess.pid}, executablePath: ${executablePath}`)
          mainWindow.webContents.send('game-process-ended', {
            pid: pid,
            playTime: playTime,
            executablePath: executablePath
          })
          console.log(`[DEBUG] ✅ game-process-ended 事件已发送`)
        } else {
          console.log(`[DEBUG] ⚠️ mainWindow 不可用，无法发送 game-process-ended 事件`)
        }
      }

      console.log(`[DEBUG] 🗑️ 已从 gameProcesses 中移除 PID: ${gameProcess.pid}`)
    })
    // 监听进程错误事件
    gameProcess.on('error', (error) => {
      launchErrorMessage = error && error.message ? String(error.message) : String(error || '游戏进程启动失败')
      console.error(`游戏进程 ${gameProcess.pid} 发生错误:`, error)
      if (isFlashGame) {
        // 通知主窗口显示错误提示
        const mainWindow = getMainWindow()
        if (mainWindow && !mainWindow.isDestroyed()) {
          const errorMessage = error.message || String(error)
          mainWindow.webContents.send('flash-player-error', {
            type: 'launch-failed',
            message: `Flash 游戏启动失败: ${errorMessage}\n\n可能的原因：\n1. Flash 播放器路径不正确\n2. .swf文件损坏或格式不正确\n3. Flash 播放器版本不兼容`
          })
        }
        console.error('Flash游戏启动失败，可能的原因：')
        console.error('1. Flash 播放器未正确安装或路径不正确')
        console.error('2. .swf文件损坏或格式不正确')
        console.error('3. Flash 播放器版本不兼容')
      }
      removeGameProcessRegistration()
    })

    // 分离进程，让游戏独立运行
    gameProcess.unref()

    console.log('游戏已启动，进程ID:', gameProcess.pid)

    // 等待一段时间让窗口创建，然后尝试获取所有窗口标题
    let windowTitles = []
    try {
      // 等待 1 秒让窗口有时间创建
      await new Promise(resolve => setTimeout(resolve, 1000))
      if (!isLaunchReadyForAcknowledgement()) {
        return failLaunchConfirmation()
      }

      // 尝试获取所有窗口标题（最多重试 3 次）
      for (let i = 0; i < 3; i++) {
        if (!isLaunchReadyForAcknowledgement()) break
        windowTitles = await windowsUtils.getAllWindowTitlesByPID(pid)
        if (!isLaunchReadyForAcknowledgement()) break
        if (windowTitles && windowTitles.length > 0) {
          console.log('✅ 获取到窗口标题列表:', windowTitles)
          break
        }
        // 如果还没获取到，再等待 2 秒后重试
        if (i < 2) {
          if (!isLaunchReadyForAcknowledgement()) break
          await new Promise(resolve => setTimeout(resolve, 2000))
          if (!isLaunchReadyForAcknowledgement()) break
        }
      }

      if (!windowTitles || windowTitles.length === 0) {
        console.log('⚠️ 未能获取到窗口标题（可能窗口还未创建或进程没有窗口）')
      }
    } catch (error) {
      console.warn('获取窗口标题时出错:', error.message)
      // 不影响启动流程，继续执行
    }

    if (!isLaunchReadyForAcknowledgement()) {
      return failLaunchConfirmation()
    }

    // 将窗口标题列表保存到 gameInfo 中
    if (windowTitles && windowTitles.length > 0) {
      gameInfo.windowTitles = windowTitles
    }

    if (gameInfo.session) acknowledgeGameSession(gameInfo.session, gameInfo, windowTitles)
    acknowledged = true
    confirmationClosed = true

    return {
      success: true,
      pid: pid,
      windowTitles: windowTitles.length > 0 ? windowTitles : undefined,
      ...(launchKind === 'engine' ? { launchKind, adapterId } : launchKind === 'custom' ? { launchKind } : {}),
    }
  } catch (error) {
    console.error('启动游戏失败:', error)
    return { success: false, error: error.message }
  } finally {
    releaseGameLaunchReservation(executablePath, reservationToken)
    if (ticketLease.owner) releaseGameLaunchTicket(ticketLease.ticket)
  }
}

/**
 * 使用转区工具（如 Locale Emulator 的 LEProc.exe）启动游戏。
 * 调用方式：LEProc.exe "C:\Path\To\Your\Application.exe"（转区工具路径 + 游戏路径作为参数）。
 * @param {string} localeEmulatorPath - 转区工具可执行文件路径（如 LEProc.exe）
 * @param {string} executablePath - 游戏可执行文件路径
 * @param {string|null} gameName - 游戏名称
 * @param {Function} getMainWindow - 获取主窗口的函数
 * @returns {Promise<{success: boolean, pid?: number, windowTitles?: string[], error?: string}>}
 */
async function launchGameWithLocale(localeEmulatorPath, executablePath, gameName, getMainWindow, internalSessionContext) {
  const ticketLease = beginGameLaunchTicket(internalSessionContext?.ticket)
  if (!ticketLease.ok) return { success: false, error: ticketLease.code }
  let reservationToken = null
  try {
    if (!localeEmulatorPath || !localeEmulatorPath.trim()) {
      return { success: false, error: '未配置转区工具路径' }
    }
    if (typeof executablePath === 'string') {
      reservationToken = acquireGameLaunchReservation(executablePath)
      if (!reservationToken) {
        return { success: false, error: 'GAME_ALREADY_RUNNING' }
      }
    }
    if (!fs.existsSync(localeEmulatorPath)) {
      return { success: false, error: `转区工具不存在: ${localeEmulatorPath}` }
    }
    if (!fs.existsSync(executablePath)) {
      return { success: false, error: '游戏文件不存在' }
    }

    const fileExt = path.extname(executablePath).toLowerCase()
    if (fileExt === '.swf') {
      return { success: false, error: '转区启动不支持 Flash 游戏，请使用普通启动' }
    }

    const gameDir = path.dirname(executablePath)
    let gameProcess
    
    if (fileExt === '.lnk') {
      // 快捷方式：使用 Windows Shell 结合转区工具启动
      console.log('🔗 转区启动 - 检测到快捷方式')
      // 注意：这里可能需要先解析快捷方式获取真实路径，或者直接让转区工具处理
      // 为了简单，我们先尝试直接传递快捷方式给转区工具
      gameProcess = spawnGameProcess(localeEmulatorPath, [executablePath], {
        detached: true,
        stdio: 'ignore',
        cwd: gameDir,
        env: { ...process.env }
      })
    } else {
      // 普通可执行文件
      // 调用方式：LEProc.exe "C:\Path\To\Game.exe"
      gameProcess = spawnGameProcess(localeEmulatorPath, [executablePath], {
        detached: true,
        stdio: 'ignore',
        cwd: gameDir,
        env: { ...process.env }
      })
    }

    const startTime = Date.now()
    const gameInfo = {
      process: gameProcess,
      startTime: startTime,
      executablePath: executablePath,
      actualExecutablePath: localeEmulatorPath,
      gameName: gameName || null,
      isFlashGame: false,
      ...(internalSessionContext?.session ? { session: internalSessionContext.session } : {}),
    }
    const pid = gameProcess && gameProcess.pid
    const hasValidPid = typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0
    let launchErrorMessage = null
    let processSpawned = false
    let processExited = false
    let acknowledged = false
    let confirmationClosed = false
    let endedEventSent = false
    const removeGameProcessRegistration = () => {
      if (hasValidPid && gameProcesses.get(pid) === gameInfo) {
        gameProcesses.delete(pid)
      }
    }
    const isLaunchReadyForAcknowledgement = () => (
      hasValidPid &&
      processSpawned &&
      !processExited &&
      launchErrorMessage === null &&
      gameProcesses.get(pid) === gameInfo
    )
    const failLaunchConfirmation = () => {
      confirmationClosed = true
      removeGameProcessRegistration()
      return { success: false, error: launchErrorMessage || '转区启动进程未确认' }
    }

    gameProcess.once('spawn', () => {
      if (!hasValidPid || confirmationClosed || processExited || launchErrorMessage !== null) return
      processSpawned = true
      gameProcesses.set(pid, gameInfo)
    })

    gameProcess.on('exit', (code, signal) => {
      if (processExited) return
      processExited = true
      removeGameProcessRegistration()
      if (!acknowledged || endedEventSent) return
      endedEventSent = true

      if (gameInfo.session) {
        void finishGameSession(gameInfo.session, code, signal).catch(() => undefined)
      } else {
        const endTime = Date.now()
        const playTime = Math.floor((endTime - startTime) / 1000)
        const mainWindow = getMainWindow()
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('game-process-ended', {
            pid: pid,
            playTime: playTime,
            executablePath: executablePath
          })
        }
      }
    })

    gameProcess.on('error', (error) => {
      launchErrorMessage = error && error.message ? String(error.message) : String(error || '转区启动进程失败')
      console.error('转区启动进程错误:', error)
      removeGameProcessRegistration()
    })

    gameProcess.unref()

    let windowTitles = []
    try {
      await new Promise(resolve => setTimeout(resolve, 1000))
      if (!isLaunchReadyForAcknowledgement()) {
        return failLaunchConfirmation()
      }
      for (let i = 0; i < 3; i++) {
        if (!isLaunchReadyForAcknowledgement()) break
        windowTitles = await windowsUtils.getAllWindowTitlesByPID(pid)
        if (!isLaunchReadyForAcknowledgement()) break
        if (windowTitles && windowTitles.length > 0) break
        if (i < 2) {
          if (!isLaunchReadyForAcknowledgement()) break
          await new Promise(resolve => setTimeout(resolve, 2000))
          if (!isLaunchReadyForAcknowledgement()) break
        }
      }
    } catch (err) {
      console.warn('获取转区进程窗口标题时出错:', err.message)
    }

    if (!isLaunchReadyForAcknowledgement()) {
      return failLaunchConfirmation()
    }

    if (windowTitles && windowTitles.length > 0) {
      gameInfo.windowTitles = windowTitles
    }

    if (gameInfo.session) acknowledgeGameSession(gameInfo.session, gameInfo, windowTitles)
    acknowledged = true
    confirmationClosed = true

    return {
      success: true,
      pid: pid,
      windowTitles: windowTitles.length > 0 ? windowTitles : undefined
    }
  } catch (error) {
    console.error('转区启动失败:', error)
    return { success: false, error: error.message }
  } finally {
    releaseGameLaunchReservation(executablePath, reservationToken)
    if (ticketLease.owner) releaseGameLaunchTicket(ticketLease.ticket)
  }
}

/**
 * 强制终止游戏进程（增强版）。
 * @param {string} executablePath - 游戏可执行文件路径。
 * @param {Function} getMainWindow - 获取主窗口的函数。
 * @param {string} [gameName] - 游戏名称（可选）。
 * @returns {Promise<{success: boolean, pid?: number, playTime?: number, error?: string}>} 终止结果。
 */
async function terminateGame(executablePath, getMainWindow, gameName) {
  if (!executablePath) {
    return { success: false, error: '可执行文件路径不能为空' }
  }

  let targetPid = null
  let targetGameInfo = null

  for (const [pid, gameInfo] of gameProcesses.entries()) {
    if (gameInfo && gameInfo.executablePath === executablePath) {
      targetPid = pid
      targetGameInfo = gameInfo
      break
    }
  }

  if (!targetGameInfo || !targetGameInfo.process) {
    return { success: false, error: 'GAME_PROCESS_NOT_OWNED' }
  }

  const targetProcess = targetGameInfo.process
  let settleExitWait = null
  const exitWait = new Promise(resolve => {
    let settled = false
    let timeout = null
    const cleanup = () => {
      if (timeout !== null) clearTimeout(timeout)
      targetProcess.removeListener('exit', onExit)
    }
    const finish = result => {
      if (settled) return
      settled = true
      cleanup()
      resolve(result)
    }
    const onExit = () => finish({ exited: true, exitTime: Date.now() })

    settleExitWait = finish
    timeout = setTimeout(() => finish({ exited: false }), 2000)
    targetProcess.once('exit', onExit)
  })

  try {
    targetProcess.kill('SIGTERM')
  } catch (error) {
    settleExitWait({ exited: false, error })
  }

  const exitResult = await exitWait
  if (!exitResult.exited) {
    return {
      success: false,
      error: exitResult.error
        ? 'GAME_PROCESS_TERMINATION_FAILED'
        : 'GAME_PROCESS_TERMINATION_UNCONFIRMED'
    }
  }

  return {
    success: true,
    pid: targetPid,
    playTime: Math.floor((exitResult.exitTime - targetGameInfo.startTime) / 1000)
  }
}

function validateGameSessionLaunchInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const allowed = new Set(['resourceRef', 'executablePath', 'gameName', 'launchConfig', 'launchRoute', 'localeEmulatorPath'])
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string' || !allowed.has(key))) return null
  const resourceRef = normalizeGameSessionResourceRef(value.resourceRef)
  if (!resourceRef || typeof value.executablePath !== 'string' || !value.executablePath.trim() ||
      !['normal', 'legacy-locale'].includes(value.launchRoute)) return null
  if (value.gameName !== undefined && value.gameName !== null && typeof value.gameName !== 'string') return null
  if (value.launchRoute === 'legacy-locale' &&
      (typeof value.localeEmulatorPath !== 'string' || !value.localeEmulatorPath.trim())) return null
  return {
    resourceRef,
    executablePath: value.executablePath,
    gameName: value.gameName ?? null,
    launchConfig: value.launchConfig,
    launchRoute: value.launchRoute,
    localeEmulatorPath: value.localeEmulatorPath,
  }
}

function readGameSessionSyncTarget(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== 'string' || !['resourceRef', 'sessionId'].includes(key))) return null
  const resourceRef = normalizeGameSessionResourceRef(value.resourceRef)
  if (!resourceRef || (value.sessionId !== undefined &&
      (typeof value.sessionId !== 'string' || value.sessionId.length === 0))) return null
  return { resourceRef, ...(value.sessionId !== undefined ? { sessionId: value.sessionId } : {}) }
}

function createUntrackedSessionSnapshot(resourceRef, record) {
  const marker = record?.executableSessionV1
  if (!hasValidExecutableSessionStats(record) || !hasValidExecutableSessionMarker(marker)) return null
  const stats = {
    playTime: record.playTime,
    playCount: record.playCount,
    visitedSessions: [...record.visitedSessions],
  }
  const phase = marker.phase === 'started' ? 'untracked' : 'ended'
  const accountedSeconds = marker.accountedSeconds
  const snapshot = {
    resourceRef: { ...resourceRef },
    sessionId: marker.sessionId,
    pid: null,
    phase,
    confirmedAt: marker.confirmedAt,
    elapsedSeconds: accountedSeconds,
    accountedSeconds,
    windowTitles: [],
    gameName: typeof record?.name === 'string' ? record.name : null,
    statsStatus: 'saved',
    statsRevision: marker.revision,
    stats,
  }
  if (phase === 'ended') {
    snapshot.durationSeconds = marker.durationSeconds
    snapshot.exitCode = null
    snapshot.exitSignal = null
  }
  return snapshot
}

async function retrySessionStatistics(session) {
  if (!session) return null
  if (session.statsInFlight) await session.statsInFlight.catch(() => undefined)
  if (session.phase === 'ended' && session.endPromise) await session.endPromise.catch(() => undefined)
  if (session.statsStatus !== 'pending') return gameSessionSnapshot(session)
  if (session.phase === 'ended') return persistSessionEnd(session)
  if (!session.startSaved) return persistSessionStart(session)
  return gameSessionSnapshot(session)
}

async function launchGameSession(input, getMainWindow) {
  const normalized = validateGameSessionLaunchInput(input)
  if (!normalized) return { success: false, error: 'INVALID_ARGUMENT' }

  // This synchronous ticket intentionally precedes the first database/preflight await.
  const ticketLease = beginGameLaunchTicket()
  if (!ticketLease.ok) return { success: false, error: ticketLease.code }
  const { ticket } = ticketLease
  const resourceKey = gameSessionResourceKey(normalized.resourceRef)
  try {
    if (pendingSessionLaunches.has(resourceKey)) return { success: false, error: 'GAME_ALREADY_RUNNING' }
    const previousSession = gameSessionsByResource.get(resourceKey)
    if (previousSession?.phase === 'running') return { success: false, error: 'GAME_ALREADY_RUNNING' }
    pendingSessionLaunches.set(resourceKey, ticket)

    if (previousSession && hasUnsettledSessionStats(previousSession)) {
      await retrySessionStatistics(previousSession)
      if (hasUnsettledSessionStats(previousSession)) {
        return { success: false, error: 'GAME_SESSION_STATS_NOT_SAVED' }
      }
    }

    let preflightRecord = null
    try {
      preflightRecord = await require('../database/sqlite').getResourceById(
        normalized.resourceRef.resourceType,
        normalized.resourceRef.resourceId,
      )
    } catch (_) {
      // A launch may still succeed; its database operation will report pending if storage is unavailable.
    }
    const preflightMarker = copySessionMarker(preflightRecord?.executableSessionV1)
    const resourceRef = normalized.resourceRef
    const session = {
      resourceRef,
      sessionId: require('crypto').randomUUID(),
      pid: null,
      phase: 'pending',
      confirmedAt: null,
      startedMonotonicMs: null,
      windowTitles: [],
      gameName: normalized.gameName,
      statsStatus: 'pending',
      statsRevision: hasValidExecutableSessionMarker(preflightMarker) && hasValidExecutableSessionStats(preflightRecord)
        ? preflightMarker.revision
        : null,
      stats: copyExecutableSessionStats(preflightRecord),
      marker: preflightMarker,
      preflightMarker,
      accountedSeconds: 0,
      startSaved: false,
      endSaved: false,
      statsInFlight: null,
      startPromise: null,
      endPromise: null,
      process: null,
    }

    const internalSessionContext = { ticket, session }
    const launchResult = normalized.launchRoute === 'legacy-locale'
      ? await launchGameWithLocale(
        normalized.localeEmulatorPath,
        normalized.executablePath,
        normalized.gameName,
        getMainWindow,
        internalSessionContext,
      )
      : await launchGame(
        normalized.executablePath,
        normalized.gameName,
        getMainWindow,
        normalized.launchConfig,
        internalSessionContext,
      )
    if (!launchResult || launchResult.success !== true) {
      return { success: false, error: launchResult?.error || 'LAUNCH_FAILED' }
    }
    if (!['running', 'ended'].includes(session.phase)) return { success: false, error: 'GAME_SESSION_NOT_CONFIRMED' }
    if (session.startPromise) await session.startPromise.catch(() => undefined)
    if (session.phase === 'ended' && session.endPromise) await session.endPromise.catch(() => undefined)
    const snapshot = broadcastGameSession(session)
    return {
      success: true,
      session: snapshot,
      ...(launchResult.launchKind === 'engine'
        ? { launchKind: launchResult.launchKind, adapterId: launchResult.adapterId }
        : launchResult.launchKind === 'custom'
          ? { launchKind: 'custom' }
          : {}),
    }
  } catch (_) {
    return { success: false, error: 'GAME_SESSION_LAUNCH_FAILED' }
  } finally {
    if (pendingSessionLaunches.get(resourceKey) === ticket) pendingSessionLaunches.delete(resourceKey)
    releaseGameLaunchTicket(ticket)
  }
}

async function terminateGameSession(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Reflect.ownKeys(input).some(key => typeof key !== 'string' || !['resourceRef', 'sessionId'].includes(key))) {
    return { success: false, error: 'INVALID_ARGUMENT' }
  }
  const resourceRef = normalizeGameSessionResourceRef(input.resourceRef)
  if (!resourceRef || typeof input.sessionId !== 'string' || !input.sessionId) {
    return { success: false, error: 'INVALID_ARGUMENT' }
  }
  const session = gameSessionsByResource.get(gameSessionResourceKey(resourceRef))
  if (!session || session.sessionId !== input.sessionId) return { success: false, error: 'GAME_SESSION_CHANGED' }
  if (session.phase === 'ended') {
    if (session.endPromise) await session.endPromise.catch(() => undefined)
    return { success: true, session: gameSessionSnapshot(session) }
  }
  const targetProcess = session.process
  if (!targetProcess || typeof targetProcess.kill !== 'function') {
    return { success: false, error: 'GAME_PROCESS_NOT_OWNED' }
  }

  let exitTimer = null
  let exitHandler = null
  let exited = false
  const exitWait = new Promise(resolve => {
    exitHandler = () => {
      exited = true
      if (exitTimer !== null) clearTimeout(exitTimer)
      resolve(true)
    }
    targetProcess.once('exit', exitHandler)
    exitTimer = setTimeout(() => resolve(false), 2000)
  })
  try {
    targetProcess.kill('SIGTERM')
  } catch (_) {
    if (exitTimer !== null) clearTimeout(exitTimer)
    targetProcess.removeListener('exit', exitHandler)
    return { success: false, error: 'GAME_PROCESS_TERMINATION_FAILED' }
  }
  const confirmedExit = await exitWait
  if (!confirmedExit || (!exited && session.phase !== 'ended')) {
    targetProcess.removeListener('exit', exitHandler)
    return { success: false, error: 'GAME_PROCESS_TERMINATION_UNCONFIRMED' }
  }
  targetProcess.removeListener('exit', exitHandler)
  if (session.endPromise) await session.endPromise.catch(() => undefined)
  if (session.phase !== 'ended') return { success: false, error: 'GAME_PROCESS_TERMINATION_UNCONFIRMED' }
  return { success: true, session: gameSessionSnapshot(session) }
}

async function syncGameSessions(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Reflect.ownKeys(input).some(key => typeof key !== 'string' || key !== 'targets') ||
      !Array.isArray(input.targets)) return { success: false, error: 'INVALID_ARGUMENT' }
  const explicitTargets = input.targets.length > 0
  const targets = explicitTargets ? input.targets.map(readGameSessionSyncTarget) : []
  if (explicitTargets && targets.some(target => !target)) return { success: false, error: 'INVALID_ARGUMENT' }
  const suppressRetries = Boolean(applicationExitGate && ['restore', 'quit'].includes(applicationExitGate.kind))
  const sessions = []

  if (!explicitTargets) {
    for (const session of gameSessionsByResource.values()) {
      if (session.phase !== 'running' && !(session.phase === 'ended' && !session.endSaved)) continue
      if (!suppressRetries) await retrySessionStatistics(session)
      sessions.push(gameSessionSnapshot(session))
    }
    return { success: true, sessions }
  }

  for (const target of targets) {
    const key = gameSessionResourceKey(target.resourceRef)
    const session = gameSessionsByResource.get(key)
    if (session && (!target.sessionId || target.sessionId === session.sessionId)) {
      if (!suppressRetries) await retrySessionStatistics(session)
      sessions.push(gameSessionSnapshot(session))
      continue
    }
    let record = null
    try { record = await require('../database/sqlite').getResourceById(target.resourceRef.resourceType, target.resourceRef.resourceId) } catch (_) {}
    const untracked = createUntrackedSessionSnapshot(target.resourceRef, record)
    if (untracked && (!target.sessionId || target.sessionId === untracked.sessionId)) sessions.push(untracked)
  }
  return { success: true, sessions }
}

/**
 * 最小化所有正在运行的游戏窗口。
 * @returns {Promise<{success: boolean, minimizedCount?: number, error?: string}>} 最小化结果。
 */
async function minimizeAllGameWindows() {
  try {
    console.log('开始最小化所有游戏窗口...')
    console.log(`当前 gameProcesses 中有 ${gameProcesses.size} 个游戏进程`)

    if (gameProcesses.size === 0) {
      console.log('⚠️ 没有正在运行的游戏进程')
      return { success: true, minimizedCount: 0 }
    }

    const minimizedPids = []
    const failedPids = []

    // 遍历所有游戏进程
    for (const [pid, gameInfo] of gameProcesses.entries()) {
      try {
        console.log(`尝试最小化游戏窗口 (PID: ${pid}, 游戏: ${gameInfo.gameName || '未知'})`)

        // 首先检查进程是否还存在
        const checkProcess = await new Promise((resolve) => {
          exec(`powershell -Command "Get-Process -Id ${pid} -ErrorAction SilentlyContinue"`, (error) => {
            resolve(!error)
          })
        })

        if (!checkProcess) {
          console.log(`⚠️ 进程 ${pid} 已不存在，从列表中移除`)
          gameProcesses.delete(pid)
          continue
        }

        const success = await windowsUtils.minimizeWindowByPID(pid)
        if (success) {
          minimizedPids.push(pid)
          console.log(`✅ 已最小化游戏窗口 (PID: ${pid}, 游戏: ${gameInfo.gameName || '未知'})`)
        } else {
          failedPids.push(pid)
          console.log(`⚠️ 无法最小化游戏窗口 (PID: ${pid})，可能没有可见窗口`)
        }
      } catch (error) {
        failedPids.push(pid)
        console.warn(`最小化游戏窗口失败 (PID: ${pid}):`, error.message)
      }
    }

    console.log(`最小化完成: 成功 ${minimizedPids.length} 个, 失败 ${failedPids.length} 个`)
    return { success: true, minimizedCount: minimizedPids.length }
  } catch (error) {
    console.error('最小化游戏窗口时出错:', error)
    return { success: false, error: error.message }
  }
}

/**
 * 注册与游戏进程相关的 IPC 处理器。
 * @param {Object} ipcMain - Electron 的 ipcMain 对象。
 * @param {Function} getMainWindow - 获取主窗口的函数。
 */
function registerIpcHandlers(ipcMain, getMainWindow) {
  // 启动游戏
  secureHandle(ipcMain, 'launch-game', async (event, executablePath, gameName, launchConfig) => {
    return await launchGame(executablePath, gameName, getMainWindow, launchConfig)
  })

  // 使用转区工具启动游戏（LEProc -run <path>）
  secureHandle(ipcMain, 'launch-game-with-locale', async (event, localeEmulatorPath, executablePath, gameName) => {
    return await launchGameWithLocale(localeEmulatorPath, executablePath, gameName, getMainWindow)
  })

  // 强制结束游戏
  secureHandle(ipcMain, 'terminate-game', async (event, executablePath, gameName) => {
    return await terminateGame(executablePath, getMainWindow, gameName)
  })

  secureHandle(ipcMain, 'launch-game-session', async (_event, input) => {
    return await launchGameSession(input, getMainWindow)
  }, { allowedRoles: ['main', 'folder'] })

  secureHandle(ipcMain, 'terminate-game-session', async (_event, input) => {
    return await terminateGameSession(input)
  }, { allowedRoles: ['main', 'folder'] })

  secureHandle(ipcMain, 'sync-game-sessions', async (_event, input) => {
    return await syncGameSessions(input)
  }, { allowedRoles: ['main', 'folder'] })

  // 通过 PID 获取进程的所有窗口标题
  secureHandle(ipcMain, 'get-all-window-titles-by-pid', async (event, pid) => {
    try {
      if (!pid) {
        return { success: false, error: 'PID 不能为空' }
      }

      const windowTitles = await windowsUtils.getAllWindowTitlesByPID(pid)
      return { success: true, windowTitles: windowTitles || [] }
    } catch (error) {
      console.error('获取窗口标题失败:', error)
      return { success: false, error: error.message, windowTitles: [] }
    }
  })
}

module.exports = {
  getGameProcessesCount,
  minimizeAllGameWindows,
  findGameInfoByPID,
  registerIpcHandlers,
  beginApplicationExit,
  isApplicationExitCurrent,
  abortApplicationExit,
  checkpointApplicationQuit,
}
