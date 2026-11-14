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
const { randomUUID } = require('crypto')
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

function sameJsonData(left, right) {
  try { return JSON.stringify(left) === JSON.stringify(right) } catch (_) { return false }
}

function createGameProcessTrackerError(code) {
  const { TrackerProtocolError } = require('./game-process-tracker')
  return new TrackerProtocolError(code)
}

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

  let expectedImage = null
  if (configResult.value.entry === null) {
    if (typeof plan.resourceFile === 'string' && path.extname(plan.resourceFile).toLowerCase() === '.exe') {
      expectedImage = plan.resourceFile
    }
  } else if (configResult.value.entry.kind === 'file' &&
      typeof plan.entryFile === 'string' && path.extname(plan.entryFile).toLowerCase() === '.exe') {
    expectedImage = plan.entryFile
  }
  if (expectedImage && normalizeWindowsPathForIdentity(expectedImage) ===
      normalizeWindowsPathForIdentity(plan.executablePath)) expectedImage = null

  return {
    ok: true,
    value: {
      command: plan.executablePath,
      args: plan.args,
      cwd: plan.cwd,
      actualExecutablePath: plan.executablePath,
      launchKind: 'custom',
      lifecycle: plan.lifecycle,
      expectedImage,
      resourceKind,
    },
  }
}

function readStoredResourceField(record, field) {
  const value = record?.[field]
  if (value && typeof value === 'object' && !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, 'value')) return value.value
  return value
}

function createGameStorageBindingService() {
  const resolver = require('../services/storage-resolver')
  const { createStorageBindingService } = require('./storage-binding-service')
  return createStorageBindingService({
    listVolumes: resolver.listStorageVolumes,
    getPathInfo: resolver.getStorageInfoForPath,
    normalizeDriveLetter: resolver.normalizeDriveLetter,
    pathApi: path.win32,
  })
}

async function resolveStoredGameResourcePath(record) {
  const resourcePath = readStoredResourceField(record, 'resourcePath') ||
    readStoredResourceField(record, 'executablePath')
  if (typeof resourcePath !== 'string' || !path.win32.isAbsolute(resourcePath)) {
    return { ok: false, code: 'GAME_SESSION_CHANGED' }
  }
  try {
    const storageBinding = readStoredResourceField(record, 'storageBinding') || null
    const result = await createGameStorageBindingService().resolveResourcePath(storageBinding, resourcePath)
    if (!result || result.success !== true || result.status !== 'AVAILABLE' ||
        typeof result.resolvedPath !== 'string' || !path.win32.isAbsolute(result.resolvedPath)) {
      return { ok: false, code: 'GAME_SESSION_CHANGED' }
    }
    return {
      ok: true,
      resourcePath,
      resolvedPath: path.win32.normalize(result.resolvedPath),
      storageBinding,
    }
  } catch (_) {
    return { ok: false, code: 'GAME_SESSION_CHANGED' }
  }
}

function configResultForRecord(record) {
  return validateGameLaunchConfigForExecution(readStoredResourceField(record, 'launchConfig'))
}

async function prepareCustomChildLaunch(normalized, preflightRecord) {
  if (normalized.launchRoute !== 'normal' || normalized.resourceRef.resourceType !== 'games' ||
      process.platform !== 'win32') return { handled: false }

  const requestedConfigResult = validateGameLaunchConfigForExecution(normalized.launchConfig)
  const storedConfigResult = configResultForRecord(preflightRecord)
  const storedConfig = storedConfigResult.ok ? storedConfigResult.value : null
  const requestedConfig = requestedConfigResult.ok ? requestedConfigResult.value : null
  const candidateConfig = storedConfig || requestedConfig
  if (!candidateConfig || candidateConfig.version !== 3 || candidateConfig.mode !== 'tool') {
    return { handled: false }
  }

  const registryResult = await readCurrentGameLaunchTools()
  if (!registryResult.ok) return { handled: false, error: registryResult.code }
  const profile = registryResult.value.profiles.find(candidate => candidate.id === candidateConfig.toolId)
  if (!profile || profile.kind !== 'custom' || profile.customLaunch?.lifecycle !== 'child') {
    if (requestedConfig && requestedConfig.version === 3 && requestedConfig.mode === 'tool') {
      const requestedProfile = registryResult.value.profiles.find(candidate => candidate.id === requestedConfig.toolId)
      if (requestedProfile?.kind === 'custom' && requestedProfile.customLaunch?.lifecycle === 'child') {
        return { handled: true, ok: false, code: 'GAME_SESSION_CHANGED' }
      }
    }
    return { handled: false }
  }

  if (!storedConfigResult.ok || !requestedConfigResult.ok || storedConfigResult.mode !== 'tool-v3' ||
      requestedConfigResult.mode !== 'tool-v3' || !storedConfig || !requestedConfig ||
      !sameJsonData(storedConfig, requestedConfig)) {
    return { handled: true, ok: false, code: 'GAME_SESSION_CHANGED' }
  }

  const currentRecord = await require('../database/sqlite').getResourceById(
    normalized.resourceRef.resourceType,
    normalized.resourceRef.resourceId,
  ).catch(() => null)
  if (!currentRecord || currentRecord.id !== normalized.resourceRef.resourceId ||
      !sameJsonData(readStoredResourceField(currentRecord, 'launchConfig'), readStoredResourceField(preflightRecord, 'launchConfig')) ||
      !sameJsonData(readStoredResourceField(currentRecord, 'storageBinding') || null,
        readStoredResourceField(preflightRecord, 'storageBinding') || null) ||
      readStoredResourceField(currentRecord, 'resourcePath') !== readStoredResourceField(preflightRecord, 'resourcePath')) {
    return { handled: true, ok: false, code: 'GAME_SESSION_CHANGED' }
  }

  const resolved = await resolveStoredGameResourcePath(currentRecord)
  if (!resolved.ok || normalizeWindowsPathForIdentity(resolved.resolvedPath) !==
      normalizeWindowsPathForIdentity(normalized.executablePath)) {
    return { handled: true, ok: false, code: 'GAME_SESSION_CHANGED' }
  }

  const plan = await buildCustomToolLaunchPlan(resolved.resolvedPath, storedConfigResult, registryResult.value)
  if (!plan.ok) return { handled: true, ok: false, code: plan.code }
  if (plan.value.lifecycle !== 'child' || path.win32.extname(plan.value.command).toLowerCase() !== '.exe') {
    return { handled: true, ok: false, code: 'CUSTOM_CHILD_EXECUTABLE_REQUIRED' }
  }

  return {
    handled: true,
    ok: true,
    plan: plan.value,
    launchConfig: storedConfig,
    resourceAnchor: {
      resourcePath: readStoredResourceField(currentRecord, 'resourcePath'),
      storageBinding: readStoredResourceField(currentRecord, 'storageBinding') || null,
      launchConfig: readStoredResourceField(currentRecord, 'launchConfig'),
      resolvedPath: resolved.resolvedPath,
    },
  }
}

async function verifyCurrentChildResource(session) {
  const anchor = session?.childResourceAnchor
  if (!anchor || !session.resourceRef || session.resourceRef.resourceType !== 'games') {
    return { ok: false, code: 'GAME_SESSION_CHANGED' }
  }
  let currentRecord
  try {
    currentRecord = await require('../database/sqlite').getResourceById(
      session.resourceRef.resourceType,
      session.resourceRef.resourceId,
    )
  } catch (_) {
    return { ok: false, code: 'GAME_SESSION_CHANGED' }
  }
  if (!currentRecord || currentRecord.id !== session.resourceRef.resourceId ||
      readStoredResourceField(currentRecord, 'resourcePath') !== anchor.resourcePath ||
      !sameJsonData(readStoredResourceField(currentRecord, 'storageBinding') || null, anchor.storageBinding) ||
      !sameJsonData(readStoredResourceField(currentRecord, 'launchConfig'), anchor.launchConfig)) {
    return { ok: false, code: 'GAME_SESSION_CHANGED' }
  }
  const resolved = await resolveStoredGameResourcePath(currentRecord)
  if (!resolved.ok || normalizeWindowsPathForIdentity(resolved.resolvedPath) !==
      normalizeWindowsPathForIdentity(anchor.resolvedPath)) return { ok: false, code: 'GAME_SESSION_CHANGED' }
  const configResult = configResultForRecord(currentRecord)
  if (!configResult.ok || configResult.mode !== 'tool-v3') return { ok: false, code: 'GAME_SESSION_CHANGED' }
  const registryResult = await readCurrentGameLaunchTools()
  if (!registryResult.ok) return { ok: false, code: 'GAME_SESSION_CHANGED' }
  const plan = await buildCustomToolLaunchPlan(resolved.resolvedPath, configResult, registryResult.value)
  if (!plan.ok || plan.value.lifecycle !== 'child' ||
      !sameJsonData({ command: plan.value.command, args: plan.value.args, cwd: plan.value.cwd, expectedImage: plan.value.expectedImage },
        session.childLaunchPlanIdentity)) {
    return { ok: false, code: 'GAME_SESSION_CHANGED' }
  }
  return { ok: true, record: currentRecord }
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
const gameCandidateSelections = new Map()
const boundChildProcessIdentities = new Map()
const pendingChildProcessIdentities = new Map()
const childResourcePathOwners = new Map()
const childProcessTrackers = new Set()
const rendererDocumentGenerations = new WeakMap()
const rendererDocumentTrackers = new WeakMap()
let applicationExitGate = null
let nextGameSessionRuntimeSequence = 0

const GAME_SESSION_BINDING_REASONS = new Set([
  'no-target', 'ambiguous', 'access-denied', 'job-unavailable', 'launch-unconfirmed',
  'cancelled', 'expired', 'resource-changed',
])

function advanceGameSessionRuntimeSequence(session) {
  nextGameSessionRuntimeSequence += 1
  session.runtimeSequence = nextGameSessionRuntimeSequence
  return session.runtimeSequence
}

function fileTimeToUnixMilliseconds(value) {
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) return null
  try {
    const fileTime = BigInt(value)
    const unixEpochFileTime = 116444736000000000n
    if (fileTime < unixEpochFileTime) return null
    const milliseconds = Number((fileTime - unixEpochFileTime) / 10000n)
    return Number.isSafeInteger(milliseconds) ? milliseconds : null
  } catch (_) {
    return null
  }
}

function normalizeWindowsPathForIdentity(value) {
  if (typeof value !== 'string' || !path.win32.isAbsolute(value)) return null
  return path.win32.normalize(value).replace(/[\\/]+$/, '').toLocaleLowerCase('en-US')
}

function captureRendererOwner(event) {
  const sender = event?.sender
  const frame = event?.senderFrame
  if (!sender || !frame || sender.isDestroyed?.() || !ensureRendererDocumentTracking(sender)) return null
  const processId = frame.processId
  const routingId = frame.routingId
  const mainFrame = sender.mainFrame
  if (!Number.isSafeInteger(processId) || processId < 0 || !Number.isSafeInteger(routingId) || routingId < 0) return null
  if (!mainFrame || mainFrame.processId !== processId || mainFrame.routingId !== routingId) return null
  return {
    sender,
    frame,
    processId,
    routingId,
    documentUrl: frame.url,
    documentGeneration: rendererDocumentGenerations.get(sender) || 0,
  }
}

function ensureRendererDocumentTracking(sender) {
  if (rendererDocumentTrackers.has(sender)) return true
  if (!sender || typeof sender.on !== 'function' || typeof sender.removeListener !== 'function') return false
  const invalidateSenderSelections = () => {
    for (const [selectionId, selection] of gameCandidateSelections) {
      if (selection.owner?.sender === sender) invalidateGameCandidateSelection(selectionId, selection)
    }
    for (const session of gameSessionsByResource.values()) {
      for (const [selectionId, response] of session.bindingResponses || []) {
        if (response.owner?.sender === sender) session.bindingResponses.delete(selectionId)
      }
    }
  }
  const onNavigation = (_event, _url, _isInPlace, isMainFrame) => {
    if (isMainFrame !== true) return
    rendererDocumentGenerations.set(sender, (rendererDocumentGenerations.get(sender) || 0) + 1)
    invalidateSenderSelections()
  }
  const onDestroyed = () => {
    rendererDocumentGenerations.set(sender, (rendererDocumentGenerations.get(sender) || 0) + 1)
    invalidateSenderSelections()
    sender.removeListener('did-start-navigation', onNavigation)
    sender.removeListener('destroyed', onDestroyed)
    rendererDocumentTrackers.delete(sender)
  }
  sender.on('did-start-navigation', onNavigation)
  sender.on('destroyed', onDestroyed)
  rendererDocumentTrackers.set(sender, { onNavigation, onDestroyed })
  return true
}

function sameRendererOwner(owner, event) {
  const current = captureRendererOwner(event)
  return Boolean(owner && current && owner.sender === current.sender &&
    owner.processId === current.processId && owner.routingId === current.routingId &&
    owner.documentUrl === current.documentUrl && owner.documentGeneration === current.documentGeneration)
}

function rendererOwnerIsAlive(owner) {
  const mainFrame = owner?.sender?.mainFrame
  return Boolean(owner && !owner.sender.isDestroyed?.() && mainFrame &&
    mainFrame.processId === owner.processId && mainFrame.routingId === owner.routingId &&
    mainFrame.url === owner.documentUrl &&
    (rendererDocumentGenerations.get(owner.sender) || 0) === owner.documentGeneration)
}

function removeAttemptNavigationWatcher(session) {
  if (typeof session?.attemptNavigationCleanup === 'function') {
    session.attemptNavigationCleanup()
    session.attemptNavigationCleanup = null
  }
}

function invalidateSelectionsForAttempt(session) {
  for (const [selectionId, selection] of gameCandidateSelections) {
    if (selection.resourceKey === gameSessionResourceKey(session.resourceRef) && selection.sessionId === session.sessionId) {
      invalidateGameCandidateSelection(selectionId, selection)
    }
  }
}

function attachAttemptNavigationWatcher(session) {
  removeAttemptNavigationWatcher(session)
  const owner = session?.attemptOwner
  const sender = owner?.sender
  if (!sender || typeof sender.on !== 'function' || typeof sender.removeListener !== 'function') return
  let active = true
  const advanceDocument = () => {
    invalidateSelectionsForAttempt(session)
  }
  const onNavigation = (_event, _url, _isInPlace, isMainFrame) => {
    if (isMainFrame === true) advanceDocument()
  }
  const onDestroyed = () => {
    advanceDocument()
    cleanup()
  }
  const cleanup = () => {
    if (!active) return
    active = false
    sender.removeListener('did-start-navigation', onNavigation)
    sender.removeListener('destroyed', onDestroyed)
  }
  sender.on('did-start-navigation', onNavigation)
  sender.on('destroyed', onDestroyed)
  session.attemptNavigationCleanup = cleanup
}

function authorizeChildAttemptOwner(session, event) {
  const current = captureRendererOwner(event)
  if (!current) return false
  if (!session.attemptOwner || sameRendererOwner(session.attemptOwner, event)) {
    session.attemptOwner = current
    if (!session.attemptNavigationCleanup) attachAttemptNavigationWatcher(session)
    return true
  }
  if (!rendererOwnerIsAlive(session.attemptOwner)) {
    invalidateSelectionsForAttempt(session)
    removeAttemptNavigationWatcher(session)
    session.attemptOwner = current
    attachAttemptNavigationWatcher(session)
    return true
  }
  return false
}

function getTrustedApplicationProcessIds(expectedRendererPid) {
  if (!Number.isSafeInteger(process.pid) || process.pid < 1 || typeof app.getAppMetrics !== 'function') return null
  let metrics
  try { metrics = app.getAppMetrics() } catch (_) { return null }
  if (!Array.isArray(metrics)) return null
  const processIds = new Set([process.pid])
  for (const metric of metrics) {
    if (!metric || !Number.isSafeInteger(metric.pid) || metric.pid < 1) return null
    processIds.add(metric.pid)
  }
  if (!Number.isSafeInteger(expectedRendererPid) || !processIds.has(expectedRendererPid)) return null
  for (const tracker of childProcessTrackers) {
    const helperPid = tracker?.child?.pid
    if (Number.isSafeInteger(helperPid) && helperPid > 0) processIds.add(helperPid)
  }
  return processIds
}

function invalidateGameCandidateSelection(selectionId, selection) {
  if (gameCandidateSelections.get(selectionId) !== selection) return false
  gameCandidateSelections.delete(selectionId)
  selection.invalidated = true
  if (selection.ownerListenerCleanup) {
    try { selection.ownerListenerCleanup() } catch (_) {}
    selection.ownerListenerCleanup = null
  }
  const session = gameSessionsByResource.get(selection.resourceKey)
  session?.bindingResponses?.delete(selectionId)
  return true
}

function pruneExpiredGameCandidateSelections(now = Date.now()) {
  for (const [selectionId, selection] of gameCandidateSelections) {
    if (!selection || selection.expiresAt <= now) invalidateGameCandidateSelection(selectionId, selection)
  }
}

function clearGameCandidateSelectionsForSession(session) {
  for (const [selectionId, selection] of gameCandidateSelections) {
    if (selection.resourceKey === gameSessionResourceKey(session.resourceRef) && selection.sessionId === session.sessionId) {
      invalidateGameCandidateSelection(selectionId, selection)
    }
  }
}

function refreshGameCandidateSelectionsForSession(session) {
  for (const [selectionId, selection] of gameCandidateSelections) {
    if (selection.resourceKey === gameSessionResourceKey(session.resourceRef) && selection.sessionId === session.sessionId) {
      invalidateGameCandidateSelection(selectionId, selection)
    }
  }
}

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
  if (session.childSession === true) return Number.isSafeInteger(session.helperElapsedSeconds) ? session.helperElapsedSeconds : 0
  if (!Number.isFinite(session.startedMonotonicMs)) return 0
  return Math.max(0, Math.floor((now - session.startedMonotonicMs) / 1000))
}

function gameSessionSnapshot(session) {
  if (session.phase === 'binding-required' || session.phase === 'binding-closed') {
    return {
      resourceRef: { ...session.resourceRef },
      sessionId: session.sessionId,
      pid: null,
      phase: session.phase,
      confirmedAt: null,
      elapsedSeconds: 0,
      accountedSeconds: 0,
      windowTitles: [],
      gameName: session.gameName || null,
      statsStatus: 'not-applicable',
      statsRevision: null,
      stats: null,
      ...(Number.isSafeInteger(session.runtimeSequence) ? { runtimeSequence: session.runtimeSequence } : {}),
      bindingReason: GAME_SESSION_BINDING_REASONS.has(session.bindingReason)
        ? session.bindingReason
        : 'launch-unconfirmed',
    }
  }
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
    ...(Number.isSafeInteger(session.runtimeSequence) ? { runtimeSequence: session.runtimeSequence } : {}),
  }
  if (session.childSession === true) {
    snapshot.binding = session.bindingKind
    snapshot.canTerminate = session.canTerminate === true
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
  const previousStatus = session.statsStatus
  const previousStats = copyExecutableSessionStats(session.stats)
  const previousMarker = session.marker
  const previousRevision = session.statsRevision
  const previousAccountedSeconds = session.accountedSeconds
  session.statsStatus = status
  if (status === 'saved' && rowResult) {
    session.stats = copyExecutableSessionStats(rowResult.stats)
    session.marker = copySessionMarker(rowResult.marker)
    session.statsRevision = Number.isSafeInteger(rowResult.marker?.revision) ? rowResult.marker.revision : null
    session.accountedSeconds = Number.isSafeInteger(rowResult.marker?.accountedSeconds) ? rowResult.marker.accountedSeconds : 0
    if (Number.isSafeInteger(session.pendingCheckpointSeconds) && session.accountedSeconds >= session.pendingCheckpointSeconds) {
      session.pendingCheckpointSeconds = null
    }
    if (previousStatus !== status || previousRevision !== session.statsRevision ||
        previousAccountedSeconds !== session.accountedSeconds || !sameJsonData(previousStats, session.stats) ||
        !sameJsonData(previousMarker, session.marker)) advanceGameSessionRuntimeSequence(session)
    return rowResult
  }
  if (previousStatus !== status) advanceGameSessionRuntimeSequence(session)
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
  advanceGameSessionRuntimeSequence(session)
  session.startPromise = persistSessionStart(session)
}

function markGameSessionEnded(session, code, signal, elapsedSeconds) {
  if (!session || (session.phase !== 'running' &&
      !(session.childSession === true && session.phase === 'untracked' && Number.isSafeInteger(elapsedSeconds)))) return false
  if (session.childSession === true && Number.isSafeInteger(elapsedSeconds)) {
    session.helperElapsedSeconds = Math.max(session.helperElapsedSeconds || 0, elapsedSeconds)
  }
  session.phase = 'ended'
  session.endedAt = Date.now()
  session.durationSeconds = sessionElapsedSeconds({ ...session, phase: 'running' })
  session.accountedSeconds = session.accountedSeconds || 0
  session.exitCode = code ?? null
  session.exitSignal = signal ?? null
  advanceGameSessionRuntimeSequence(session)
  return true
}

function cleanupChildSessionObservation(session) {
  if (!session || session.childSession !== true || session.phase !== 'ended') return
  if (session.childIdentityKey && boundChildProcessIdentities.get(session.childIdentityKey) === session) {
    boundChildProcessIdentities.delete(session.childIdentityKey)
  }
  if (session.childIdentityKey && pendingChildProcessIdentities.get(session.childIdentityKey) === session) {
    pendingChildProcessIdentities.delete(session.childIdentityKey)
  }
  session.bindingUnconfirmedIdentity = false
  session.unknownBindNonce = null
  session.childIdentityKey = null
  session.childIdentity = null
  session.quitCheckpointAttemptId = null
  session.quitObservedEndedAttemptId = null
  session.quitObservedExitElapsed = null
  session.deferredChildExit = null
  releaseChildResourcePath(session)
  clearChildBindingExpiry(session)
  clearGameCandidateSelectionsForSession(session)
  removeAttemptNavigationWatcher(session)
  void releaseChildTracker(session)
}

function finishGameSession(session, code, signal, elapsedSeconds) {
  if (!markGameSessionEnded(session, code, signal, elapsedSeconds)) return session?.endPromise || Promise.resolve(null)
  session.endPromise = persistSessionEnd(session).then(() => {
    cleanupChildSessionObservation(session)
    return broadcastGameSession(session)
  })
  return session.endPromise
}

function hasUnsettledSessionStats(session) {
  if (!session || session.statsStatus === 'resource-missing') return false
  if (session.statsStatus === 'not-applicable') return false
  return Boolean(session.statsInFlight || session.statsStatus === 'pending' || session.statsStatus === 'conflict' ||
    (session.phase === 'ended' && !session.endSaved))
}

async function cancelUnconfirmedChildDiscoveries() {
  const sessions = [...gameSessionsByResource.values()].filter(session =>
    session.childSession === true && session.phase === 'binding-required' && session.tracker && session.trackerAvailable,
  )
  await Promise.allSettled(sessions.map(session => session.tracker.cancelDiscovery()))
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
    await cancelUnconfirmedChildDiscoveries()
    return { ok: true }
  }

  const accepted = [...acceptedGameLaunches].map(ticket => ticket.settled)
  if (accepted.length > 0) await Promise.all(accepted)
  await cancelUnconfirmedChildDiscoveries()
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
  for (const session of gameSessionsByResource.values()) {
    if (session.quitCheckpointAttemptId !== attemptId) continue
    if (gameSessionsByResource.get(gameSessionResourceKey(session.resourceRef)) !== session) continue
    session.quitCheckpointAttemptId = null
    const deferredExit = session.deferredChildExit
    session.deferredChildExit = null
    const quitSampleEnded = session.quitObservedEndedAttemptId === attemptId
    session.quitObservedEndedAttemptId = null
    session.quitObservedExitElapsed = null
    if (deferredExit && deferredExit.bindNonce === session.bindNonce && Number.isSafeInteger(deferredExit.elapsedSeconds)) {
      session.helperElapsedSeconds = Math.max(session.helperElapsedSeconds || 0, deferredExit.elapsedSeconds)
      if (session.phase === 'ended') session.durationSeconds = Math.max(session.durationSeconds || 0, session.helperElapsedSeconds)
    }
    if (session.phase === 'ended' && quitSampleEnded) {
      if (session.endSaved || session.statsStatus === 'resource-missing' || session.statsStatus === 'conflict') {
        cleanupChildSessionObservation(session)
      } else {
        session.endPromise = persistSessionEnd(session).then(() => {
          cleanupChildSessionObservation(session)
          broadcastGameSession(session)
        })
      }
      continue
    }
    if ((session.phase === 'running' || session.phase === 'untracked') && deferredExit &&
        deferredExit.bindNonce === session.bindNonce && Number.isSafeInteger(deferredExit.elapsedSeconds)) {
      session.helperElapsedSeconds = Math.max(session.helperElapsedSeconds || 0, deferredExit.elapsedSeconds)
      void finishGameSession(session, deferredExit.exitCode, null, deferredExit.elapsedSeconds)
      continue
    }
    if (session.phase === 'untracked' && Number.isSafeInteger(session.pendingCheckpointSeconds) &&
        session.pendingCheckpointSeconds > (session.accountedSeconds || 0)) {
      void retrySessionStatistics(session).then(() => broadcastGameSession(session)).catch(() => undefined)
      continue
    }
  }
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

  const childSessions = [...gameSessionsByResource.values()].filter(session =>
    session.childSession === true && session.phase === 'running',
  )
  for (const session of childSessions) session.quitCheckpointAttemptId = attemptId
  const childSamples = await Promise.all(childSessions.map(async session => {
    const tracker = session.tracker
    const resourceKey = gameSessionResourceKey(session.resourceRef)
    const bindNonce = session.bindNonce
    const trackerGeneration = session.trackerGeneration
    if (!tracker || !session.trackerAvailable || typeof bindNonce !== 'string') {
      return { session, resourceKey, tracker, bindNonce, trackerGeneration, ok: false }
    }
    try {
      const sample = await tracker.sample(bindNonce)
      if (!sample || !Number.isSafeInteger(sample.elapsedSeconds)) {
        return { session, resourceKey, tracker, bindNonce, trackerGeneration, ok: false }
      }
      return { session, resourceKey, tracker, bindNonce, trackerGeneration, sample }
    } catch (_) {
      return { session, resourceKey, tracker, bindNonce, trackerGeneration, ok: false }
    }
  }))
  if (applicationExitGate !== gate) return { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }
  const isCurrentChildSampleOwner = entry =>
    gameSessionsByResource.get(entry.resourceKey) === entry.session &&
    entry.session.phase === 'running' && entry.session.tracker === entry.tracker &&
    entry.session.trackerAvailable && entry.session.trackerGeneration === entry.trackerGeneration &&
    entry.session.bindNonce === entry.bindNonce && entry.session.quitCheckpointAttemptId === attemptId
  const childSampleOwnershipValid = childSamples.every(isCurrentChildSampleOwner)
  if (!childSampleOwnershipValid) {
    // Preserve only terminal samples whose own session/tracker is still current for
    // this attempt. They are staged for abort recovery; no statistics are written.
    if (applicationExitGate === gate) {
      for (const entry of childSamples) {
        if (!isCurrentChildSampleOwner(entry) || entry.sample?.live !== false) continue
        const current = entry.session.deferredChildExit
        const elapsedSeconds = Math.max(entry.sample.elapsedSeconds,
          current?.bindNonce === entry.bindNonce && Number.isSafeInteger(current.elapsedSeconds) ? current.elapsedSeconds : 0)
        entry.session.deferredChildExit = {
          bindNonce: entry.bindNonce,
          elapsedSeconds,
          exitCode: current?.bindNonce === entry.bindNonce ? current.exitCode ?? null : null,
        }
      }
    }
    return { ok: false, code: 'EXIT_GAME_SESSION_SAMPLE_UNCONFIRMED' }
  }
  if (childSamples.some(entry => !entry.sample)) {
    // Stage only terminal facts so abort can save a real exit. No time or stats are
    // committed unless every helper sample for this attempt is trustworthy.
    for (const entry of childSamples) {
      if (entry.sample?.live === false) {
        const current = entry.session.deferredChildExit
        const sampleExit = {
          bindNonce: entry.bindNonce,
          elapsedSeconds: Math.max(entry.sample.elapsedSeconds,
            current?.bindNonce === entry.bindNonce && Number.isSafeInteger(current.elapsedSeconds) ? current.elapsedSeconds : 0),
          exitCode: current?.bindNonce === entry.bindNonce ? current.exitCode ?? null : null,
        }
        entry.session.deferredChildExit = sampleExit
      }
    }
    return { ok: false, code: 'EXIT_GAME_SESSION_SAMPLE_UNCONFIRMED' }
  }

  // Validate the attempt and every captured object again before mutating any
  // session. A late result from an aborted quit must never write on a newer one.
  if (applicationExitGate !== gate || childSamples.some(entry =>
    gameSessionsByResource.get(entry.resourceKey) !== entry.session || entry.session.tracker !== entry.tracker ||
    entry.session.trackerGeneration !== entry.trackerGeneration || entry.session.bindNonce !== entry.bindNonce ||
    entry.session.phase !== 'running')) {
    return { ok: false, code: 'EXIT_GAME_SESSION_SAMPLE_UNCONFIRMED' }
  }

  const checkpointAt = Date.now()
  const monotonicNow = monotonicMilliseconds()
  for (const entry of childSamples) {
    const session = entry.session
    const sample = entry.sample
    const deferredExit = session.deferredChildExit?.bindNonce === entry.bindNonce
      ? session.deferredChildExit
      : null
    const previousElapsed = session.helperElapsedSeconds || 0
    const elapsedSeconds = Math.max(session.helperElapsedSeconds || 0, sample.elapsedSeconds,
      Number.isSafeInteger(deferredExit?.elapsedSeconds) ? deferredExit.elapsedSeconds : 0)
    session.helperElapsedSeconds = elapsedSeconds
    if (sample.live === false || deferredExit) {
      markGameSessionEnded(session, deferredExit?.exitCode ?? null, null, elapsedSeconds)
      session.quitObservedEndedAttemptId = attemptId
      session.quitObservedExitElapsed = elapsedSeconds
    } else if (elapsedSeconds !== previousElapsed) {
      advanceGameSessionRuntimeSequence(session)
    }
  }
  const sessions = [...gameSessionsByResource.values()].filter(session =>
    session.phase === 'running' || (session.phase === 'ended' && !session.endSaved) ||
      (session.phase === 'untracked' && Number.isSafeInteger(session.pendingCheckpointSeconds) &&
        session.pendingCheckpointSeconds > (session.accountedSeconds || 0))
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
      elapsedSeconds: Math.max(session.accountedSeconds || 0, Number.isSafeInteger(session.pendingCheckpointSeconds)
        ? session.pendingCheckpointSeconds
        : sessionElapsedSeconds(session, monotonicNow)),
      checkpointAt,
      expectedMarker: session.startSaved ? session.marker : session.preflightMarker,
    })
  if (operations.length === 0) {
    for (const session of gameSessionsByResource.values()) {
      if (session.childSession === true && session.phase === 'ended') cleanupChildSessionObservation(session)
    }
    return { ok: true }
  }

  let result
  try { result = require('../database/sqlite').recordExecutableSessionStats({ operations }) } catch (_) {
    return { ok: false, code: 'EXIT_GAME_SESSION_STATS_UNSAVED' }
  }
  if (!result || result.ok !== true || !Array.isArray(result.results) || result.results.length !== sessions.length) {
    return { ok: false, code: 'EXIT_GAME_SESSION_STATS_UNSAVED' }
  }
  const validRows = result.results.every(rowResult => rowResult &&
    (rowResult.status === 'saved' || rowResult.status === 'resource-missing'))
  if (!validRows) return { ok: false, code: 'EXIT_GAME_SESSION_STATS_UNSAVED' }
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index]
    const rowResult = result.results[index]
    if (rowResult.status === 'resource-missing') {
      session.statsStatus = 'resource-missing'
      continue
    }
  }
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index]
    const rowResult = result.results[index]
    if (rowResult.status === 'resource-missing') {
      if (session.phase === 'ended' && session.childSession) cleanupChildSessionObservation(session)
      continue
    }
    session.stats = copyExecutableSessionStats(rowResult.stats)
    session.marker = copySessionMarker(rowResult.marker)
    session.statsRevision = rowResult.marker?.revision ?? null
    session.accountedSeconds = rowResult.marker?.accountedSeconds ?? 0
    session.statsStatus = 'saved'
    session.startSaved = true
    if (session.phase === 'ended') session.endSaved = true
    if (Number.isSafeInteger(session.pendingCheckpointSeconds) && session.accountedSeconds >= session.pendingCheckpointSeconds) {
      session.pendingCheckpointSeconds = null
    }
    advanceGameSessionRuntimeSequence(session)
    broadcastGameSession(session)
    if (session.phase === 'ended' && session.childSession) cleanupChildSessionObservation(session)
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
function getScreenshotGameOwner(resourceId, pid) {
  if (typeof resourceId !== 'string' || !resourceId.trim() || !Number.isSafeInteger(pid) || pid < 1) return null

  const direct = gameProcesses.get(pid)
  if (direct) {
    const session = direct.session
    // The older launch IPC has no resource ID. Its acknowledged child still owns this PID.
    if (!direct.captureConfirmed || (session && session.resourceRef.resourceId !== resourceId)) return null
    const isCurrent = () => gameProcesses.get(pid) === direct &&
      (!session || (session.phase === 'running' && session.pid === pid &&
        gameSessionsByResource.get(gameSessionResourceKey(session.resourceRef)) === session))
    return isCurrent() ? {
      isCurrent,
      gameName: direct.gameName,
      windowTitles: direct.windowTitles ?? [],
    } : null
  }

  for (const session of gameSessionsByResource.values()) {
    if (session.childSession !== true || session.phase !== 'running' ||
        session.pid !== pid || session.resourceRef.resourceId !== resourceId) continue
    const resourceKey = gameSessionResourceKey(session.resourceRef)
    const identityKey = session.childIdentityKey
    const isCurrent = () => gameSessionsByResource.get(resourceKey) === session &&
      session.phase === 'running' && session.pid === pid &&
      identityKey && boundChildProcessIdentities.get(identityKey) === session
    if (isCurrent()) return { isCurrent, gameName: session.gameName, windowTitles: session.windowTitles ?? [] }
  }
  return null
}
function getGameProcessesCount() {
  const confirmedChildren = [...gameSessionsByResource.values()].filter(session =>
    session.childSession === true && session.phase === 'running' && Number.isSafeInteger(session.pid) &&
    !gameProcesses.has(session.pid),
  )
  return gameProcesses.size + confirmedChildren.length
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
      if (plan.value.lifecycle === 'child') {
        return { success: false, error: 'GAME_SESSION_REQUIRED' }
      }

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
    gameInfo.captureConfirmed = true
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
    gameInfo.captureConfirmed = true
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

function setChildBindingReason(session, reason, shouldBroadcast = true) {
  if (!session || !['binding-required', 'binding-closed'].includes(session.phase) ||
      !GAME_SESSION_BINDING_REASONS.has(reason) || session.bindingReason === reason) return
  session.bindingReason = reason
  advanceGameSessionRuntimeSequence(session)
  if (shouldBroadcast) broadcastGameSession(session)
}

function childProcessIdentityKey(identity) {
  if (!identity || !Number.isSafeInteger(identity.pid) || typeof identity.creationTime !== 'string' ||
      typeof identity.imagePath !== 'string' || typeof identity.userSid !== 'string' ||
      !Number.isSafeInteger(identity.sessionId)) return null
  return [identity.pid, identity.creationTime, normalizeWindowsPathForIdentity(identity.imagePath),
    identity.userSid, identity.sessionId].join('\u0000')
}

function helperFailureBindingReason(error) {
  const code = typeof error?.code === 'string' ? error.code : ''
  if (code === 'JOB_UNAVAILABLE' || code === 'JOB_CREATE_FAILED' || code === 'JOB_ATTRIBUTES_UNAVAILABLE') return 'job-unavailable'
  if (code === 'CANDIDATE_STALE' || code === 'CANDIDATE_EXITED') return 'no-target'
  if (code === 'ACCESS_DENIED' || code === 'PROCESS_ACCESS_DENIED') return 'access-denied'
  if (code === 'HELPER_REQUEST_TIMEOUT' || code === 'HELPER_DISCONNECTED' || code.startsWith('PROTOCOL_')) return 'launch-unconfirmed'
  return 'ambiguous'
}

function attachChildTracker(session, tracker) {
  invalidateSelectionsForAttempt(session)
  session.tracker = tracker
  session.trackerAvailable = true
  session.releaseRequested = false
  session.helperInitConfirmed = false
  session.helperInitTracker = null
  session.observerInitConfirmed = false
  session.observerInitTracker = null
  session.observerInitPromise = null
  session.trackerGeneration = (session.trackerGeneration || 0) + 1
  childProcessTrackers.add(tracker)
  tracker.on('autoDiscoveryComplete', payload => {
    void handleChildAutoDiscoveryComplete(session, tracker, payload)
  })
  tracker.on('exited', payload => {
    void handleChildTrackerExit(session, tracker, payload)
  })
  tracker.on('protocolError', error => {
    void handleChildTrackerLoss(session, tracker, error)
  })
  tracker.on('close', event => {
    void handleChildTrackerLoss(session, tracker, event)
  })
}

function releaseChildTracker(session) {
  const tracker = session?.tracker
  if (!tracker) return Promise.resolve()
  invalidateSelectionsForAttempt(session)
  session.releaseRequested = true
  session.trackerAvailable = false
  session.tracker = null
  session.helperInitConfirmed = false
  session.helperInitTracker = null
  session.observerInitConfirmed = false
  session.observerInitTracker = null
  session.observerInitPromise = null
  session.trackerGeneration = (session.trackerGeneration || 0) + 1
  childProcessTrackers.delete(tracker)
  const promise = Promise.resolve().then(() => tracker.release()).catch(() => undefined)
  session.trackerReleasePromise = promise
  return promise
}

function releaseChildResourcePath(session) {
  const pathKey = session?.childResourcePathKey
  if (pathKey && childResourcePathOwners.get(pathKey) === session) childResourcePathOwners.delete(pathKey)
  if (session) session.childResourcePathKey = null
}

function clearChildBindingExpiry(session) {
  if (session?.bindingExpiryTimer) clearTimeout(session.bindingExpiryTimer)
  if (session) {
    session.bindingExpiryTimer = null
    session.bindingExpiryPaused = false
    session.bindingExpiryPending = false
  }
}

function armChildBindingExpiry(session) {
  clearChildBindingExpiry(session)
  if (!Number.isSafeInteger(session.bindingExpiresAt)) session.bindingExpiresAt = Date.now() + 10 * 60 * 1000
  const delay = Math.max(0, session.bindingExpiresAt - Date.now())
  session.bindingExpiryTimer = setTimeout(() => {
    session.bindingExpiryTimer = null
    if (session.phase !== 'binding-required') return
    if (session.bindPromise) {
      session.bindingExpiryPending = true
      return
    }
    void markChildAttemptClosed(session, 'expired')
  }, delay)
  session.bindingExpiryTimer.unref?.()
}

function pauseChildBindingExpiry(session) {
  if (!session || session.phase !== 'binding-required') return
  clearChildBindingExpiry(session)
  session.bindingExpiryPaused = true
}

function resumeChildBindingExpiry(session) {
  if (!session || session.phase !== 'binding-required') return
  session.bindingExpiryPaused = false
  armChildBindingExpiry(session)
}

async function releaseChildProcessTrackers() {
  const trackers = [...childProcessTrackers]
  childProcessTrackers.clear()
  for (const session of gameSessionsByResource.values()) {
    clearChildBindingExpiry(session)
    removeAttemptNavigationWatcher(session)
    session.quitCheckpointAttemptId = null
    session.quitObservedEndedAttemptId = null
    session.quitObservedExitElapsed = null
    session.deferredChildExit = null
    invalidateSelectionsForAttempt(session)
    if (!session.tracker || !trackers.includes(session.tracker)) continue
    session.releaseRequested = true
    session.trackerAvailable = false
    session.tracker = null
    session.helperInitConfirmed = false
    session.helperInitTracker = null
    session.observerInitConfirmed = false
    session.observerInitTracker = null
    session.observerInitPromise = null
    session.trackerGeneration = (session.trackerGeneration || 0) + 1
  }
  await Promise.allSettled(trackers.map(tracker => Promise.resolve().then(() => tracker.release())))
}

async function openChildTracker(session) {
  if (session.tracker && session.trackerAvailable) return session.tracker
  if (childProcessTrackers.size >= 8) throw createGameProcessTrackerError('BINDING_BUSY')
  const { openGameProcessTracker } = require('./game-process-tracker')
  const tracker = await openGameProcessTracker({
    platform: process.platform,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appRoot: app.getAppPath(),
  })
  attachChildTracker(session, tracker)
  return tracker
}

async function ensureChildObserver(session) {
  let tracker = await openChildTracker(session)
  if ((session.helperInitConfirmed && session.helperInitTracker === tracker) ||
      (session.observerInitConfirmed && session.observerInitTracker === tracker)) return tracker
  if (session.observerInitPromise && session.observerInitTracker === tracker) return session.observerInitPromise
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      session.observerInitTracker = tracker
      const initPromise = tracker.init({ mode: 'observe-only' }).then(initialized => {
        if (initialized?.mode !== 'observe-only') throw createGameProcessTrackerError('PROTOCOL_BAD_RESPONSE_VALUE')
        if (session.tracker === tracker) {
          session.observerInitConfirmed = true
          session.observerInitTracker = tracker
        }
        return tracker
      })
      session.observerInitPromise = initPromise
      await initPromise
      return tracker
    } catch (error) {
      if (session.observerInitTracker === tracker) {
        session.observerInitPromise = null
        session.observerInitConfirmed = false
        session.observerInitTracker = null
      }
      await releaseChildTracker(session)
      if (attempt > 0) throw error
      tracker = await openChildTracker(session)
    }
  }
  throw createGameProcessTrackerError('CUSTOM_CHILD_HELPER_UNAVAILABLE')
}

async function handleChildTrackerLoss(session, tracker, error) {
  if (!session || session.tracker !== tracker || session.releaseRequested) return
  invalidateSelectionsForAttempt(session)
  session.tracker = null
  session.trackerAvailable = false
  session.helperInitConfirmed = false
  session.helperInitTracker = null
  session.observerInitConfirmed = false
  session.observerInitTracker = null
  session.observerInitPromise = null
  session.trackerGeneration = (session.trackerGeneration || 0) + 1
  childProcessTrackers.delete(tracker)
  if (session.phase === 'binding-required') {
    setChildBindingReason(session, 'launch-unconfirmed')
    return
  }
  if (session.phase !== 'running') return
  session.phase = 'untracked'
  session.helperLost = true
  session.untrackedReason = 'helper-disconnected'
  session.pendingCheckpointSeconds = Math.max(session.accountedSeconds || 0,
    Number.isSafeInteger(session.helperElapsedSeconds) ? session.helperElapsedSeconds : 0)
  advanceGameSessionRuntimeSequence(session)
  broadcastGameSession(session)
  const quitAttemptOwnsSession = applicationExitGate?.kind === 'quit' &&
    session.quitCheckpointAttemptId === applicationExitGate.attemptId
  if (!quitAttemptOwnsSession) {
    void retrySessionStatistics(session).then(() => broadcastGameSession(session)).catch(() => undefined)
  }
}

async function handleChildTrackerExit(session, tracker, payload) {
  if (!session || session.tracker !== tracker || !payload || typeof payload.bindNonce !== 'string') return
  if (session.pendingBindNonce === payload.bindNonce && session.bindPromise) {
    await session.bindPromise.catch(() => undefined)
  }
  if (session.childSession === true && session.bindNonce === payload.bindNonce && session.phase === 'ended') {
    if (applicationExitGate?.kind === 'quit' &&
        session.quitCheckpointAttemptId === applicationExitGate.attemptId) {
      const previous = session.deferredChildExit
      if (!previous || previous.bindNonce !== payload.bindNonce ||
          (previous.elapsedSeconds || 0) < (payload.elapsedSeconds || 0)) session.deferredChildExit = { ...payload }
      return
    }
    if (session.endPromise) await session.endPromise.catch(() => undefined)
    else if (!session.endSaved && session.statsStatus !== 'resource-missing' && session.statsStatus !== 'conflict') {
      await persistSessionEnd(session).catch(() => undefined)
    }
    cleanupChildSessionObservation(session)
    return
  }
  if ((session.phase === 'running' || session.phase === 'untracked') && session.bindNonce === payload.bindNonce) {
    if (applicationExitGate?.kind === 'quit' &&
        session.quitCheckpointAttemptId === applicationExitGate.attemptId) {
      session.deferredChildExit = { ...payload }
      return
    }
    const elapsedSeconds = Number.isSafeInteger(payload.elapsedSeconds) ? payload.elapsedSeconds : session.helperElapsedSeconds || 0
    session.helperElapsedSeconds = Math.max(session.helperElapsedSeconds || 0, elapsedSeconds)
    if (session.phase === 'running' || session.phase === 'untracked') {
      session.durationSeconds = session.helperElapsedSeconds
      const endPromise = finishGameSession(session, payload.exitCode, null)
      await endPromise.catch(() => undefined)
      boundChildProcessIdentities.delete(session.childIdentityKey)
      releaseChildResourcePath(session)
      await releaseChildTracker(session)
    }
    return
  }
  if (session.phase === 'binding-required' && session.pendingBindNonce !== payload.bindNonce) {
    if (session.unknownBindNonce === payload.bindNonce && session.childIdentityKey) {
      if (pendingChildProcessIdentities.get(session.childIdentityKey) === session) {
        pendingChildProcessIdentities.delete(session.childIdentityKey)
      }
      session.bindingUnconfirmedIdentity = false
      session.unknownBindNonce = null
      session.childIdentityKey = null
      session.childIdentity = null
    }
    session.phase = 'binding-closed'
    session.bindingReason = 'no-target'
    clearChildBindingExpiry(session)
    removeAttemptNavigationWatcher(session)
    advanceGameSessionRuntimeSequence(session)
    clearGameCandidateSelectionsForSession(session)
    if (!session.bindingUnconfirmedIdentity) releaseChildResourcePath(session)
    broadcastGameSession(session)
    await releaseChildTracker(session)
  }
}

async function handleChildAutoDiscoveryComplete(session, tracker, payload) {
  if (!session || session.tracker !== tracker || session.phase !== 'binding-required' || session.autoDisabled) return
  if (!session.helperInitConfirmed || session.helperInitTracker !== tracker) {
    setChildBindingReason(session, 'launch-unconfirmed')
    session.autoDisabled = true
    return
  }
  const candidateKey = typeof payload?.autoCandidateKey === 'string' ? payload.autoCandidateKey : null
  if (!candidateKey) {
    const reason = helperFailureBindingReason({ code: payload?.reason })
    setChildBindingReason(session, reason)
    return
  }
  const ticketLease = beginGameLaunchTicket()
  if (!ticketLease.ok) {
    try { await tracker.cancelDiscovery() } catch (_) {}
    return
  }
  await bindChildCandidate(session, candidateKey, 'automatic', null, ticketLease)
}

async function markChildAttemptClosed(session, reason) {
  if (!session || session.phase !== 'binding-required') return false
  session.phase = 'binding-closed'
  session.bindingReason = GAME_SESSION_BINDING_REASONS.has(reason) ? reason : 'cancelled'
  session.autoDisabled = true
  if (session.childIdentityKey && pendingChildProcessIdentities.get(session.childIdentityKey) === session) {
    pendingChildProcessIdentities.delete(session.childIdentityKey)
  }
  session.bindingUnconfirmedIdentity = false
  session.unknownBindNonce = null
  session.childIdentityKey = null
  session.childIdentity = null
  clearChildBindingExpiry(session)
  removeAttemptNavigationWatcher(session)
  advanceGameSessionRuntimeSequence(session)
  clearGameCandidateSelectionsForSession(session)
  releaseChildResourcePath(session)
  broadcastGameSession(session)
  try { await session.tracker?.cancelDiscovery() } catch (_) {}
  void releaseChildTracker(session)
  return true
}

async function bindChildCandidate(session, candidateKey, bindingKind, selection, ticketLease, expectedCandidate = null) {
  if (!session || session.phase !== 'binding-required' || typeof candidateKey !== 'string') {
    if (ticketLease?.owner) releaseGameLaunchTicket(ticketLease.ticket)
    return { success: false, error: 'GAME_SESSION_CHANGED' }
  }
  const bindKey = `${bindingKind}:${selection?.selectionId || 'automatic'}:${candidateKey}`
  if (session.bindPromise) {
    if (session.bindKey === bindKey) {
      if (ticketLease?.owner) releaseGameLaunchTicket(ticketLease.ticket)
      return session.bindPromise
    }
    if (ticketLease?.owner) releaseGameLaunchTicket(ticketLease.ticket)
    return { success: false, error: 'BINDING_BUSY' }
  }

  if (Number.isSafeInteger(session.bindingExpiresAt) && session.bindingExpiresAt <= Date.now()) {
    if (ticketLease?.owner) releaseGameLaunchTicket(ticketLease.ticket)
    void markChildAttemptClosed(session, 'expired')
    return { success: false, error: 'CANDIDATE_EXPIRED' }
  }

  const lease = ticketLease || beginGameLaunchTicket()
  if (!lease.ok) return { success: false, error: lease.code }
  pauseChildBindingExpiry(session)
  let prepared = null
  let commitStarted = false
  const promise = (async () => {
    try {
      const resourceCheck = await verifyCurrentChildResource(session)
      if (!resourceCheck.ok || gameSessionsByResource.get(gameSessionResourceKey(session.resourceRef)) !== session ||
          session.phase !== 'binding-required') {
        await markChildAttemptClosed(session, 'resource-changed')
        return { success: false, error: 'GAME_SESSION_CHANGED' }
      }
      const tracker = bindingKind === 'manual'
        ? await ensureChildObserver(session)
        : await openChildTracker(session)
      const bindTrackerGeneration = session.trackerGeneration
      if (selection && (session.tracker !== tracker || session.trackerGeneration !== selection.trackerGeneration)) {
        return { success: false, error: 'CANDIDATE_STALE' }
      }
      if (bindingKind === 'automatic' &&
          (!session.helperInitConfirmed || session.helperInitTracker !== tracker)) {
        return { success: false, error: 'CANDIDATE_STALE' }
      }
      prepared = await tracker.prepareBind(candidateKey)
      const identity = prepared.identity
      const identityKey = childProcessIdentityKey(identity)
      if (expectedCandidate && (identity.pid !== expectedCandidate.pid ||
          identity.creationTime !== expectedCandidate.identityFileTime ||
          normalizeWindowsPathForIdentity(identity.imagePath) !== normalizeWindowsPathForIdentity(expectedCandidate.imagePath))) {
        try { await tracker.abortBind(prepared.bindNonce) } catch (_) {}
        return { success: false, error: 'CANDIDATE_STALE' }
      }
      if (!identityKey || gameProcesses.has(identity.pid)) {
        try { await tracker.abortBind(prepared.bindNonce) } catch (_) {}
        return { success: false, error: 'PROCESS_ALREADY_BOUND' }
      }
      const existingBoundSession = boundChildProcessIdentities.get(identityKey)
      const existingPendingSession = pendingChildProcessIdentities.get(identityKey)
      const existingPidSession = [...gameSessionsByResource.values()].find(candidate =>
        candidate !== session && candidate.phase === 'running' && candidate.pid === identity.pid)
      if ((existingBoundSession && existingBoundSession !== session) ||
          (existingPendingSession && existingPendingSession !== session) || existingPidSession) {
        try { await tracker.abortBind(prepared.bindNonce) } catch (_) {}
        return { success: false, error: 'PROCESS_ALREADY_BOUND' }
      }
      pendingChildProcessIdentities.set(identityKey, session)
      const verifiedAgain = await verifyCurrentChildResource(session)
      if (!verifiedAgain.ok || session.phase !== 'binding-required' ||
          gameSessionsByResource.get(gameSessionResourceKey(session.resourceRef)) !== session) {
        try { await tracker.abortBind(prepared.bindNonce) } catch (_) {}
        await markChildAttemptClosed(session, 'resource-changed')
        return { success: false, error: 'GAME_SESSION_CHANGED' }
      }
      session.pendingBindNonce = prepared.bindNonce
      session.pendingBindKind = bindingKind
      session.pendingBindIdentity = identity
      commitStarted = true
      let committed
      try {
        committed = await tracker.commitBind(prepared.bindNonce)
      } catch (error) {
        if (error?.code !== 'HELPER_REQUEST_TIMEOUT' || session.tracker !== tracker || !session.trackerAvailable) throw error
        // commitBind is idempotent for this nonce; reconcile the original fact once without
        // ever resending init/root creation.
        committed = await tracker.commitBind(prepared.bindNonce)
      }
      const confirmedAt = fileTimeToUnixMilliseconds(committed?.confirmedAt)
      if (!committed || committed.pid !== identity.pid || confirmedAt === null || committed.elapsedSeconds !== 0) {
        session.autoDisabled = true
        session.childIdentity = identity
        session.childIdentityKey = identityKey
        session.unknownBindNonce = prepared.bindNonce
        session.bindingUnconfirmedIdentity = true
        setChildBindingReason(session, 'launch-unconfirmed')
        void releaseChildTracker(session)
        return { success: false, error: 'GAME_SESSION_LAUNCH_FAILED' }
      }

      const trackerStillObserved = session.tracker === tracker && session.trackerAvailable &&
        session.trackerGeneration === bindTrackerGeneration
      const previousChildIdentityKey = session.childIdentityKey
      session.phase = trackerStillObserved ? 'running' : 'untracked'
      if (!trackerStillObserved) {
        session.helperLost = true
        session.untrackedReason = 'helper-disconnected-after-commit'
        session.pendingCheckpointSeconds = null
      }
      clearChildBindingExpiry(session)
      session.pid = committed.pid
      session.confirmedAt = confirmedAt
      session.helperElapsedSeconds = committed.elapsedSeconds
      session.bindingKind = bindingKind
      session.canTerminate = trackerStillObserved && committed.canTerminate === true
      session.canMinimize = trackerStillObserved && identity.inJob === true
      session.bindNonce = prepared.bindNonce
      session.unknownBindNonce = null
      session.bindingUnconfirmedIdentity = false
      session.childIdentity = identity
      session.childIdentityKey = identityKey
      session.pendingBindNonce = null
      session.pendingBindKind = null
      session.pendingBindIdentity = null
      if (previousChildIdentityKey && previousChildIdentityKey !== identityKey &&
          pendingChildProcessIdentities.get(previousChildIdentityKey) === session) {
        pendingChildProcessIdentities.delete(previousChildIdentityKey)
      }
      session.statsStatus = 'pending'
      session.stats = copyExecutableSessionStats(session.preflightRecord)
      session.statsRevision = Number.isSafeInteger(session.preflightMarker?.revision)
        ? session.preflightMarker.revision
        : null
      // A confirmed child binding starts a new accounting origin at zero; a prior
      // marker's watermark belongs to the previous session, even on the same resource.
      session.accountedSeconds = 0
      session.startedMonotonicMs = null
      boundChildProcessIdentities.set(identityKey, session)
      pendingChildProcessIdentities.delete(identityKey)
      advanceGameSessionRuntimeSequence(session)
      session.startPromise = persistSessionStart(session)
      const startSnapshot = await session.startPromise.catch(() => gameSessionSnapshot(session))
      const snapshot = broadcastGameSession(session)
      return { success: true, session: snapshot || startSnapshot }
    } catch (error) {
      const reason = helperFailureBindingReason(error)
      if (commitStarted) {
        session.autoDisabled = true
        if (prepared) {
          session.childIdentity = prepared.identity
          session.childIdentityKey = childProcessIdentityKey(prepared.identity)
          session.unknownBindNonce = prepared.bindNonce
          session.bindingUnconfirmedIdentity = true
        }
        setChildBindingReason(session, 'launch-unconfirmed')
        void releaseChildTracker(session)
        return { success: false, error: 'GAME_SESSION_LAUNCH_FAILED' }
      }
      if (prepared && session.tracker) {
        try { await session.tracker.abortBind(prepared.bindNonce) } catch (_) {}
      }
      if (reason === 'launch-unconfirmed') {
        session.autoDisabled = true
        setChildBindingReason(session, reason)
      } else if (bindingKind === 'automatic' && session.phase === 'binding-required') {
        setChildBindingReason(session, reason)
      }
      return { success: false, error: error?.code || 'GAME_SESSION_LAUNCH_FAILED' }
    } finally {
      session.pendingBindNonce = null
      session.pendingBindKind = null
      session.pendingBindIdentity = null
      session.bindPromise = null
      session.bindKey = null
      if (prepared) {
        const pendingIdentityKey = childProcessIdentityKey(prepared.identity)
        if (!session.bindingUnconfirmedIdentity && pendingIdentityKey &&
            pendingChildProcessIdentities.get(pendingIdentityKey) === session) {
          pendingChildProcessIdentities.delete(pendingIdentityKey)
        }
      }
      if (lease.owner) releaseGameLaunchTicket(lease.ticket)
      if (session.phase === 'binding-required') resumeChildBindingExpiry(session)
    }
  })()
  session.bindKey = bindKey
  const resultPromise = promise.then(result => {
    const sourceSelection = selection?.sourceSelection || selection
    if (selection && !sourceSelection.invalidated) {
      if (gameCandidateSelections.get(selection.selectionId) === sourceSelection) {
        gameCandidateSelections.delete(selection.selectionId)
      }
      if (!session.bindingResponses) session.bindingResponses = new Map()
      session.bindingResponses.set(selection.selectionId, {
        owner: selection.owner,
        candidateId: selection.requestedCandidateId,
        expiresAt: selection.expiresAt,
        result,
      })
      while (session.bindingResponses.size > 8) {
        session.bindingResponses.delete(session.bindingResponses.keys().next().value)
      }
    }
    return result
  })
  session.bindPromise = resultPromise
  return resultPromise
}

async function startCustomChildSession(session, plan, ticket) {
  if (process.platform !== 'win32') return { success: false, error: 'CUSTOM_CHILD_HELPER_UNAVAILABLE' }
  if (!session.launchOwner) return { success: false, error: 'INVALID_ARGUMENT' }
  if (childProcessTrackers.size >= 8) return { success: false, error: 'BINDING_BUSY' }
  session.childSession = true
  session.phase = 'binding-required'
  session.bindingReason = plan.expectedImage ? 'ambiguous' : 'no-target'
  session.statsStatus = 'not-applicable'
  session.stats = null
  session.childLaunchPlanIdentity = {
    command: plan.command,
    args: [...plan.args],
    cwd: plan.cwd,
    expectedImage: plan.expectedImage,
  }
  session.childResourceAnchor = session.preparedChildResourceAnchor
  session.childLaunchConfig = session.preparedChildLaunchConfig
  session.autoDisabled = false
  session.helperElapsedSeconds = 0
  session.helperInitStarted = false
  session.attemptOwner = session.launchOwner || null
  const pathKey = normalizeWindowsPathForIdentity(session.childResourceAnchor?.resolvedPath)
  if (!pathKey) return { success: false, error: 'GAME_SESSION_CHANGED' }
  const existingPathOwner = childResourcePathOwners.get(pathKey)
  if (existingPathOwner && existingPathOwner.phase !== 'ended' && existingPathOwner.phase !== 'binding-closed') {
    return { success: false, error: 'GAME_ALREADY_RUNNING' }
  }
  if (existingPathOwner) releaseChildResourcePath(existingPathOwner)
  session.childResourcePathKey = pathKey
  childResourcePathOwners.set(pathKey, session)
  const resourceKey = gameSessionResourceKey(session.resourceRef)
  gameSessionsByResource.set(resourceKey, session)
  advanceGameSessionRuntimeSequence(session)
  attachAttemptNavigationWatcher(session)
  armChildBindingExpiry(session)

  let tracker
  try {
    tracker = await openChildTracker(session)
    session.helperInitStarted = true
    const result = await tracker.init({
      mode: 'launch-child',
      command: plan.command,
      args: [...plan.args],
      cwd: plan.cwd,
      expectedImage: plan.expectedImage,
    })
    if (!result || !['job', 'manual'].includes(result.mode)) {
      throw createGameProcessTrackerError('PROTOCOL_BAD_RESPONSE_VALUE')
    }
    session.helperRootPid = result.rootPid
    session.helperRootCreationTime = result.rootCreationTime
    if (session.tracker !== tracker || !session.trackerAvailable) {
      session.autoDisabled = true
      setChildBindingReason(session, 'launch-unconfirmed')
      const snapshot = broadcastGameSession(session)
      return { success: true, session: snapshot, launchKind: 'custom' }
    }
    session.helperInitConfirmed = true
    session.helperInitTracker = tracker
    if (result.mode === 'manual') setChildBindingReason(session, 'job-unavailable', false)
    else if (!plan.expectedImage) setChildBindingReason(session, 'no-target', false)
    const snapshot = broadcastGameSession(session)
    return { success: true, session: snapshot, launchKind: 'custom' }
  } catch (error) {
    if (!session.helperInitStarted) {
      await markChildAttemptClosed(session, 'cancelled')
      if (gameSessionsByResource.get(resourceKey) === session) gameSessionsByResource.delete(resourceKey)
      session.attemptOwner = null
      session.launchOwner = null
      return { success: false, error: 'CUSTOM_CHILD_HELPER_UNAVAILABLE' }
    }
    if (error?.code === 'HELPER_REQUEST_TIMEOUT' || error?.code === 'HELPER_DISCONNECTED' ||
        String(error?.code || '').startsWith('PROTOCOL_')) {
      session.autoDisabled = true
      setChildBindingReason(session, 'launch-unconfirmed')
      broadcastGameSession(session)
      return { success: true, session: gameSessionSnapshot(session), launchKind: 'custom' }
    }
    if (gameSessionsByResource.get(resourceKey) === session) gameSessionsByResource.delete(resourceKey)
    session.phase = 'binding-closed'
    session.bindingReason = helperFailureBindingReason(error)
    clearChildBindingExpiry(session)
    releaseChildResourcePath(session)
    removeAttemptNavigationWatcher(session)
    void releaseChildTracker(session)
    return { success: false, error: error?.code || 'CUSTOM_CHILD_HELPER_UNAVAILABLE' }
  }
}

async function retrySessionStatistics(session) {
  if (!session) return null
  if (session.statsInFlight) await session.statsInFlight.catch(() => undefined)
  if (session.phase === 'ended' && session.endPromise) await session.endPromise.catch(() => undefined)
  if (session.phase === 'untracked' && Number.isSafeInteger(session.pendingCheckpointSeconds) &&
      session.pendingCheckpointSeconds > (session.accountedSeconds || 0)) {
    if (!session.startSaved) await persistSessionStart(session).catch(() => undefined)
    if (session.statsInFlight) await session.statsInFlight.catch(() => undefined)
    if (session.startSaved && Number.isSafeInteger(session.pendingCheckpointSeconds) &&
        session.pendingCheckpointSeconds > (session.accountedSeconds || 0)) {
      await runSessionStatsWrite(session, 'checkpoint', session.pendingCheckpointSeconds).catch(() => undefined)
    }
    return gameSessionSnapshot(session)
  }
  if (session.statsStatus !== 'pending') return gameSessionSnapshot(session)
  if (session.phase === 'ended') return persistSessionEnd(session)
  if (!session.startSaved) return persistSessionStart(session)
  return gameSessionSnapshot(session)
}

async function launchGameSession(input, getMainWindow, ownerEvent) {
  const normalized = validateGameSessionLaunchInput(input)
  if (!normalized) return { success: false, error: 'INVALID_ARGUMENT' }
  const launchOwner = captureRendererOwner(ownerEvent)

  // This synchronous ticket intentionally precedes the first database/preflight await.
  const ticketLease = beginGameLaunchTicket()
  if (!ticketLease.ok) return { success: false, error: ticketLease.code }
  const { ticket } = ticketLease
  const resourceKey = gameSessionResourceKey(normalized.resourceRef)
  try {
    if (pendingSessionLaunches.has(resourceKey)) return { success: false, error: 'GAME_ALREADY_RUNNING' }
    const previousSession = gameSessionsByResource.get(resourceKey)
    if (previousSession?.phase === 'running') return { success: false, error: 'GAME_ALREADY_RUNNING' }
    if (previousSession?.childSession === true && previousSession.phase === 'untracked') {
      return { success: false, error: 'GAME_SESSION_NOT_CONFIRMED' }
    }
    if (previousSession?.phase === 'binding-required') {
      return { success: true, session: gameSessionSnapshot(previousSession), launchKind: 'custom' }
    }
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

    const preparedChild = await prepareCustomChildLaunch(normalized, preflightRecord)
    if (preparedChild.handled && preparedChild.ok !== true) {
      return { success: false, error: preparedChild.code || 'GAME_SESSION_CHANGED' }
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
      preflightRecord,
      launchOwner,
    }

    if (preparedChild.handled) {
      session.preparedChildResourceAnchor = preparedChild.resourceAnchor
      session.preparedChildLaunchConfig = preparedChild.launchConfig
      const childResult = await startCustomChildSession(session, preparedChild.plan, ticket)
      if (!childResult.success) return { success: false, error: childResult.error || 'GAME_SESSION_LAUNCH_FAILED' }
      return { success: true, session: childResult.session, launchKind: 'custom' }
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
    else if (session.childSession === true && !session.endSaved &&
        session.statsStatus !== 'resource-missing' && session.statsStatus !== 'conflict') {
      session.endPromise = persistSessionEnd(session).then(() => {
        cleanupChildSessionObservation(session)
        return broadcastGameSession(session)
      })
      await session.endPromise.catch(() => undefined)
    } else if (session.childSession === true) {
      cleanupChildSessionObservation(session)
    }
    return { success: true, session: gameSessionSnapshot(session) }
  }
  if (session.childSession === true) {
    if (session.phase !== 'running' || session.canTerminate !== true || !session.tracker ||
        !session.trackerAvailable || typeof session.bindNonce !== 'string') {
      return { success: false, error: 'GAME_PROCESS_NOT_OWNED' }
    }
    const lease = beginGameLaunchTicket()
    if (!lease.ok) return { success: false, error: lease.code }
    const tracker = session.tracker
    try {
      const result = await tracker.terminate(session.bindNonce)
      const exited = result?.terminated === true || result?.alreadyExited === true
      if (!exited) return { success: false, error: 'GAME_PROCESS_TERMINATION_UNCONFIRMED' }
      if (Number.isSafeInteger(result.elapsedSeconds)) {
        session.helperElapsedSeconds = Math.max(session.helperElapsedSeconds || 0, result.elapsedSeconds)
      }
      if (session.phase === 'running') await finishGameSession(session, null, null, result.elapsedSeconds).catch(() => undefined)
      else if (session.phase === 'ended' && !session.endPromise && !session.endSaved) {
        session.endPromise = persistSessionEnd(session).then(() => {
          cleanupChildSessionObservation(session)
          return broadcastGameSession(session)
        })
      }
      if (session.endPromise) await session.endPromise.catch(() => undefined)
      cleanupChildSessionObservation(session)
      return session.phase === 'ended'
        ? { success: true, session: gameSessionSnapshot(session) }
        : { success: false, error: 'GAME_PROCESS_TERMINATION_UNCONFIRMED' }
    } catch (_) {
      return { success: false, error: 'GAME_PROCESS_TERMINATION_UNCONFIRMED' }
    } finally {
      if (lease.owner) releaseGameLaunchTicket(lease.ticket)
    }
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

async function sampleChildSession(session) {
  if (!session || session.childSession !== true || session.phase !== 'running' || !session.tracker ||
      !session.trackerAvailable || typeof session.bindNonce !== 'string') return true
  const lease = beginGameLaunchTicket()
  if (!lease.ok) return false
  const tracker = session.tracker
  try {
    const sampled = await tracker.sample(session.bindNonce)
    if (session.tracker !== tracker || session.phase !== 'running') return false
    if (!sampled || !Number.isSafeInteger(sampled.elapsedSeconds)) throw createGameProcessTrackerError('PROTOCOL_BAD_RESPONSE_VALUE')
    const elapsedSeconds = Math.max(session.helperElapsedSeconds || 0, sampled.elapsedSeconds)
    if (elapsedSeconds !== session.helperElapsedSeconds) {
      session.helperElapsedSeconds = elapsedSeconds
      advanceGameSessionRuntimeSequence(session)
    }
    if (sampled.live !== true) {
      const endPromise = finishGameSession(session, null, null)
      await endPromise.catch(() => undefined)
    }
    return true
  } catch (error) {
    await handleChildTrackerLoss(session, tracker, error)
    return false
  } finally {
    if (lease.owner) releaseGameLaunchTicket(lease.ticket)
  }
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
      if (session.phase === 'binding-required' || session.phase === 'binding-closed') {
        sessions.push(gameSessionSnapshot(session))
        continue
      }
      if (session.phase !== 'running' && session.phase !== 'untracked' && !(session.phase === 'ended' && !session.endSaved)) continue
      if (session.childSession === true && session.phase === 'running') await sampleChildSession(session)
      if (!suppressRetries) await retrySessionStatistics(session)
      sessions.push(gameSessionSnapshot(session))
    }
    return { success: true, sessions }
  }

  for (const target of targets) {
    const key = gameSessionResourceKey(target.resourceRef)
    const session = gameSessionsByResource.get(key)
    if (session) {
      if (target.sessionId && target.sessionId !== session.sessionId) {
        // A stale target must not be resurrected from an older persisted marker while a newer
        // in-memory session (including an unconfirmed child attempt) owns this resource.
        continue
      }
      if (session.childSession === true && session.phase === 'running') await sampleChildSession(session)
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

function readTrustedGameSessionResourceRef(value) {
  const fields = readExactOwnDataFields(value, ['resourceType', 'resourceId'])
  return fields ? normalizeGameSessionResourceRef(fields) : null
}

function readGameSessionCandidatesInput(value) {
  const fields = readExactOwnDataFields(value, ['resourceRef', 'sessionId'])
  const resourceRef = fields ? readTrustedGameSessionResourceRef(fields.resourceRef) : null
  if (!fields || !resourceRef || typeof fields.sessionId !== 'string' || !fields.sessionId || fields.sessionId.length > 128) return null
  return { resourceRef, sessionId: fields.sessionId }
}

function readGameSessionCandidateBindingInput(value) {
  const fields = readExactOwnDataFields(value, ['resourceRef', 'sessionId', 'selectionId', 'candidateId'])
  const resourceRef = fields ? readTrustedGameSessionResourceRef(fields.resourceRef) : null
  if (!fields || !resourceRef || typeof fields.sessionId !== 'string' || !fields.sessionId || fields.sessionId.length > 128 ||
      typeof fields.selectionId !== 'string' || !fields.selectionId || fields.selectionId.length > 128 ||
      typeof fields.candidateId !== 'string' || !fields.candidateId || fields.candidateId.length > 128) return null
  return { resourceRef, sessionId: fields.sessionId, selectionId: fields.selectionId, candidateId: fields.candidateId }
}

function readGameSessionBindingCancelInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  let fields = readExactOwnDataFields(value, ['resourceRef', 'sessionId', 'scope', 'selectionId'])
  if (!fields) fields = readExactOwnDataFields(value, ['resourceRef', 'sessionId', 'scope'])
  if (!fields) return null
  const resourceRef = readTrustedGameSessionResourceRef(fields.resourceRef)
  if (!resourceRef || typeof fields.sessionId !== 'string' || !fields.sessionId || fields.sessionId.length > 128) return null
  if (fields.scope === 'selection' && typeof fields.selectionId === 'string' && fields.selectionId) {
    return { resourceRef, sessionId: fields.sessionId, scope: 'selection', selectionId: fields.selectionId }
  }
  if (fields.scope === 'attempt' && !Object.prototype.hasOwnProperty.call(fields, 'selectionId')) {
    return { resourceRef, sessionId: fields.sessionId, scope: 'attempt' }
  }
  return null
}

function publicBindingErrorCode(error) {
  const code = typeof error === 'string' ? error : error?.code
  const allowed = new Set([
    'INVALID_ARGUMENT', 'CANDIDATE_STALE', 'CANDIDATE_EXPIRED', 'PROCESS_ALREADY_BOUND',
    'GAME_SESSION_CHANGED', 'BINDING_BUSY', 'EXIT_FINISHING', 'PROCESS_SCOPE_UNAVAILABLE',
    'CUSTOM_CHILD_HELPER_UNAVAILABLE',
    'GAME_SESSION_LAUNCH_FAILED',
  ])
  return allowed.has(code) ? code : 'CUSTOM_CHILD_HELPER_UNAVAILABLE'
}

async function listGameSessionCandidates(input, event) {
  const normalized = readGameSessionCandidatesInput(input)
  const owner = captureRendererOwner(event)
  if (!normalized || !owner) return { success: false, error: 'INVALID_ARGUMENT' }
  const ticketLease = beginGameLaunchTicket()
  if (!ticketLease.ok) return { success: false, error: ticketLease.code }
  const resourceKey = gameSessionResourceKey(normalized.resourceRef)
  const session = gameSessionsByResource.get(resourceKey)
  if (!session || session.sessionId !== normalized.sessionId || session.phase !== 'binding-required' ||
      session.childSession !== true || !authorizeChildAttemptOwner(session, event)) {
    releaseGameLaunchTicket(ticketLease.ticket)
    return { success: false, error: 'GAME_SESSION_CHANGED' }
  }
  if (session.bindPromise) {
    releaseGameLaunchTicket(ticketLease.ticket)
    return { success: false, error: 'BINDING_BUSY' }
  }

  const requestedAt = Date.now()
  const requestGeneration = (session.candidateListGeneration || 0) + 1
  session.candidateListGeneration = requestGeneration
  refreshGameCandidateSelectionsForSession(session)
  // app.getAppMetrics() reports OS PIDs; owner.processId remains the renderer identity.
  const appProcessIds = getTrustedApplicationProcessIds(owner.frame.osProcessId)
  if (!appProcessIds) {
    releaseGameLaunchTicket(ticketLease.ticket)
    return { success: false, error: 'PROCESS_SCOPE_UNAVAILABLE' }
  }
  try {
    const resourceCheck = await verifyCurrentChildResource(session)
    if (session.candidateListGeneration !== requestGeneration || !resourceCheck.ok ||
        gameSessionsByResource.get(resourceKey) !== session ||
        !sameRendererOwner(session.attemptOwner, event)) {
      if (!resourceCheck.ok) await markChildAttemptClosed(session, 'resource-changed')
      return { success: false, error: 'GAME_SESSION_CHANGED' }
    }
    const tracker = await ensureChildObserver(session)
    const trackerGeneration = session.trackerGeneration
    const listing = await tracker.listCandidates()
    if (session.candidateListGeneration !== requestGeneration || session.tracker !== tracker ||
        session.trackerGeneration !== trackerGeneration ||
        session.phase !== 'binding-required' || session.bindPromise ||
        !sameRendererOwner(session.attemptOwner, event)) return { success: false, error: 'CANDIDATE_STALE' }
    pruneExpiredGameCandidateSelections()

    const expiresAt = requestedAt + Math.min(30000, listing.expiresInMs)
    if (expiresAt <= Date.now()) return { success: false, error: 'CANDIDATE_EXPIRED' }
    const candidateRows = []
    const candidatesById = new Map()
    for (const candidate of listing.candidates) {
      if (appProcessIds.has(candidate.pid) || gameProcesses.has(candidate.pid) ||
          [...gameSessionsByResource.values()].some(other => other !== session &&
            (['running', 'untracked'].includes(other.phase) ||
              (other.phase === 'binding-required' && (other.bindingUnconfirmedIdentity || other.bindPromise))) &&
            (other.pid === candidate.pid || other.childIdentity?.pid === candidate.pid ||
              other.pendingBindIdentity?.pid === candidate.pid))) {
        continue
      }
      const candidateId = randomUUID()
      const candidateView = {
        candidateId,
        pid: candidate.pid,
        displayName: candidate.displayName,
        imagePath: candidate.imagePath,
        ...(typeof candidate.windowTitle === 'string' && candidate.windowTitle ? { windowTitle: candidate.windowTitle } : {}),
        ...(fileTimeToUnixMilliseconds(candidate.startedAt) !== null
          ? { startedAt: fileTimeToUnixMilliseconds(candidate.startedAt) }
          : {}),
      }
      candidateRows.push(candidateView)
      candidatesById.set(candidateId, {
        helperKey: candidate.candidateKey,
        identityFileTime: candidate.startedAt,
        pid: candidate.pid,
        imagePath: candidate.imagePath,
      })
    }
    const selectionId = randomUUID()
    gameCandidateSelections.set(selectionId, {
      selectionId,
      owner: session.attemptOwner,
      resourceKey,
      sessionId: session.sessionId,
      trackerGeneration,
      expiresAt,
      candidatesById,
    })
    return { success: true, selectionId, expiresAt, candidates: candidateRows, truncated: listing.truncated === true }
  } catch (error) {
    return { success: false, error: publicBindingErrorCode(error) }
  } finally {
    if (ticketLease.owner) releaseGameLaunchTicket(ticketLease.ticket)
  }
}

async function bindGameSessionCandidate(input, event) {
  const normalized = readGameSessionCandidateBindingInput(input)
  const owner = captureRendererOwner(event)
  if (!normalized || !owner) return { success: false, error: 'INVALID_ARGUMENT' }
  const resourceKey = gameSessionResourceKey(normalized.resourceRef)
  const session = gameSessionsByResource.get(resourceKey)
  const cached = session?.bindingResponses?.get(normalized.selectionId)
  if (cached && cached.expiresAt > Date.now() && cached.candidateId === normalized.candidateId &&
      sameRendererOwner(cached.owner, event)) return cached.result
  const selection = gameCandidateSelections.get(normalized.selectionId)
  if (!selection || !sameRendererOwner(selection.owner, event) || selection.resourceKey !== gameSessionResourceKey(normalized.resourceRef) ||
      selection.sessionId !== normalized.sessionId) {
    return { success: false, error: 'CANDIDATE_STALE' }
  }
  if (selection.expiresAt <= Date.now()) {
    gameCandidateSelections.delete(normalized.selectionId)
    return { success: false, error: 'CANDIDATE_EXPIRED' }
  }
  const candidate = selection.candidatesById.get(normalized.candidateId)
  if (!candidate) return { success: false, error: 'CANDIDATE_STALE' }
  if (!session || session.sessionId !== selection.sessionId || session.phase !== 'binding-required' ||
      session.trackerGeneration !== selection.trackerGeneration ||
      !authorizeChildAttemptOwner(session, event)) return { success: false, error: 'GAME_SESSION_CHANGED' }
  const ticketLease = beginGameLaunchTicket()
  if (!ticketLease.ok) return { success: false, error: ticketLease.code }
  const bindingSelection = { ...selection, sourceSelection: selection, requestedCandidateId: normalized.candidateId }
  const result = await bindChildCandidate(session, candidate.helperKey, 'manual', bindingSelection, ticketLease, candidate)
  if (result.success) return result
  return { success: false, error: publicBindingErrorCode(result.error) }
}

async function cancelGameSessionBinding(input, event) {
  const normalized = readGameSessionBindingCancelInput(input)
  const owner = captureRendererOwner(event)
  if (!normalized || !owner) return { success: false, error: 'INVALID_ARGUMENT' }
  if (normalized.scope === 'selection') {
    const selection = gameCandidateSelections.get(normalized.selectionId)
    if (!selection || !sameRendererOwner(selection.owner, event) ||
        selection.resourceKey !== gameSessionResourceKey(normalized.resourceRef) || selection.sessionId !== normalized.sessionId) {
      return { success: false, error: 'CANDIDATE_STALE' }
    }
    const session = gameSessionsByResource.get(selection.resourceKey)
    if (session?.sessionId === selection.sessionId && session.bindPromise) {
      return { success: false, error: 'BINDING_BUSY' }
    }
    invalidateGameCandidateSelection(normalized.selectionId, selection)
    return session && session.sessionId === selection.sessionId
      ? { success: true, session: gameSessionSnapshot(session) }
      : { success: false, error: 'GAME_SESSION_CHANGED' }
  }

  const resourceKey = gameSessionResourceKey(normalized.resourceRef)
  const session = gameSessionsByResource.get(resourceKey)
  if (!session || session.sessionId !== normalized.sessionId || session.phase !== 'binding-required' ||
      session.childSession !== true || !authorizeChildAttemptOwner(session, event)) {
    return { success: false, error: 'GAME_SESSION_CHANGED' }
  }
  if (session.bindPromise) return { success: false, error: 'BINDING_BUSY' }
  const ticketLease = beginGameLaunchTicket()
  if (!ticketLease.ok) return { success: false, error: ticketLease.code }
  try {
    if (!(await markChildAttemptClosed(session, 'cancelled'))) return { success: false, error: 'BINDING_BUSY' }
    return { success: true, session: gameSessionSnapshot(session) }
  } finally {
    if (ticketLease.owner) releaseGameLaunchTicket(ticketLease.ticket)
  }
}

/**
 * 最小化所有正在运行的游戏窗口。
 * @returns {Promise<{success: boolean, minimizedCount?: number, error?: string}>} 最小化结果。
 */
async function minimizeAllGameWindows() {
  try {
    const childSessions = [...gameSessionsByResource.values()].filter(session =>
      session.childSession === true && session.phase === 'running' && session.canMinimize === true &&
      session.tracker && session.trackerAvailable && typeof session.bindNonce === 'string',
    )
    console.log('开始最小化所有游戏窗口...')
    console.log(`当前有 ${getGameProcessesCount()} 个已确认游戏进程`)

    if (gameProcesses.size === 0 && childSessions.length === 0) {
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

    for (const session of childSessions) {
      const lease = beginGameLaunchTicket()
      if (!lease.ok) continue
      try {
        const result = await session.tracker.minimize(session.bindNonce)
        if (result && Number.isSafeInteger(result.minimizedCount) && result.minimizedCount > 0) {
          minimizedPids.push(session.pid)
        }
      } catch (_) {
        if (Number.isSafeInteger(session.pid)) failedPids.push(session.pid)
      } finally {
        if (lease.owner) releaseGameLaunchTicket(lease.ticket)
      }
    }

    if (gameProcesses.size === 0 && childSessions.length > 0 && minimizedPids.length === 0) {
      return { success: false, minimizedCount: 0, error: 'GAME_PROCESS_MINIMIZE_FAILED' }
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

  secureHandle(ipcMain, 'launch-game-session', async (event, input) => {
    return await launchGameSession(input, getMainWindow, event)
  }, { allowedRoles: ['main', 'folder'] })

  secureHandle(ipcMain, 'terminate-game-session', async (_event, input) => {
    return await terminateGameSession(input)
  }, { allowedRoles: ['main', 'folder'] })

  secureHandle(ipcMain, 'sync-game-sessions', async (_event, input) => {
    return await syncGameSessions(input)
  }, { allowedRoles: ['main', 'folder'] })

  secureHandle(ipcMain, 'list-game-session-candidates', async (event, input) => {
    return await listGameSessionCandidates(input, event)
  }, { allowedRoles: ['main', 'folder'] })

  secureHandle(ipcMain, 'bind-game-session-candidate', async (event, input) => {
    return await bindGameSessionCandidate(input, event)
  }, { allowedRoles: ['main', 'folder'] })

  secureHandle(ipcMain, 'cancel-game-session-binding', async (event, input) => {
    return await cancelGameSessionBinding(input, event)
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
  getScreenshotGameOwner,
  minimizeAllGameWindows,
  findGameInfoByPID,
  registerIpcHandlers,
  beginApplicationExit,
  isApplicationExitCurrent,
  abortApplicationExit,
  checkpointApplicationQuit,
  releaseChildProcessTrackers,
}
