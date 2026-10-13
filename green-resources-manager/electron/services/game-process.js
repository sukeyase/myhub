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

const { spawn: nativeSpawn } = require('child_process')
const { secureHandle } = require('../utils/ipc-gate')
const { exec } = require('child_process')
const fs = require('fs')
const path = require('path')
const { app } = require('electron')
const windowsUtils = require('../utils/windows-utils')
const fileUtils = require('../utils/file-utils')
const { createRound23SmokeExternalAdapter } = require('../utils/round23-smoke-external-adapter')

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

/**
 * 解析 Windows .lnk 快捷方式，获取目标路径
 * @param {string} shortcutPath - 快捷方式路径
 * @returns {Promise<{targetPath?: string, workingDir?: string, arguments?: string}>} 解析结果
 */
async function resolveShortcut(shortcutPath) {
  return new Promise((resolve) => {
    // 使用 PowerShell 解析快捷方式
    const psScript = `
      $wshell = New-Object -ComObject WScript.Shell
      $shortcut = $wshell.CreateShortcut("${shortcutPath.replace(/"/g, '\\"')}")
      $result = @{
        TargetPath = $shortcut.TargetPath
        WorkingDirectory = $shortcut.WorkingDirectory
        Arguments = $shortcut.Arguments
      }
      $result | ConvertTo-Json
    `
    
    exec(`powershell -NoProfile -ExecutionPolicy Bypass -Command "${psScript.replace(/"/g, '\\"')}"`, (error, stdout, stderr) => {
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
async function launchGame(executablePath, gameName, getMainWindow, launchConfig) {
  let reservationToken = null
  try {
    const launchConfigResult = validateDirectGameLaunchConfig(launchConfig)
    if (!launchConfigResult.ok) {
      return { success: false, error: launchConfigResult.code }
    }
    const directLaunchConfig = launchConfigResult.value
    if (directLaunchConfig && path.extname(executablePath).toLowerCase() !== '.exe') {
      return { success: false, error: 'GAME_LAUNCH_MODE_UNSUPPORTED' }
    }

    if (typeof executablePath === 'string') {
      reservationToken = acquireGameLaunchReservation(executablePath)
      if (!reservationToken) {
        return { success: false, error: 'GAME_ALREADY_RUNNING' }
      }
    }

    console.log('启动游戏:', executablePath, '游戏名称:', gameName)

    // 检查文件是否存在
    if (!fs.existsSync(executablePath)) {
      throw new Error('游戏文件不存在')
    }

    // 检查是否为Flash游戏（.swf文件）或快捷方式（.lnk）
    const fileExt = path.extname(executablePath).toLowerCase()
    const isFlashGame = fileExt === '.swf'
    const isShortcut = fileExt === '.lnk'

    let gameProcess
    let actualExecutablePath = executablePath

    if (isFlashGame) {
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
        console.warn('⚠️ 无法解析快捷方式或目标文件不存在，回退使用 start 命令')
        if (round23SmokeAdapter.requested) throw new Error('Round23 smoke spawn adapter rejects shortcut shell fallback')
        // 回退方案：使用 Windows 的 start 命令
        gameProcess = exec(`start "" "${executablePath}"`, {
          detached: true,
          stdio: 'ignore',
          cwd: workingDir,
          env: { ...process.env }
        })
        actualExecutablePath = executablePath
      } else {
        console.log('✅ 快捷方式解析成功，目标路径:', targetPath)
        // 直接启动真实的可执行文件
        actualExecutablePath = targetPath
        gameProcess = spawnGameProcess(targetPath, args, {
          detached: true,
          stdio: 'ignore',
          cwd: workingDir || path.dirname(targetPath),
          env: { ...process.env }
        })
      }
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
      isFlashGame: isFlashGame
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

      // 通知渲染进程更新游戏时长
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

    acknowledged = true
    confirmationClosed = true

    return {
      success: true,
      pid: pid,
      windowTitles: windowTitles.length > 0 ? windowTitles : undefined
    }
  } catch (error) {
    console.error('启动游戏失败:', error)
    return { success: false, error: error.message }
  } finally {
    releaseGameLaunchReservation(executablePath, reservationToken)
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
async function launchGameWithLocale(localeEmulatorPath, executablePath, gameName, getMainWindow) {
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
      isFlashGame: false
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
  registerIpcHandlers
}
