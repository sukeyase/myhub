/**
 * @module SystemHandlers
 * @description 管理应用程序的系统信息和外部操作相关的 IPC 处理器。
 *
 * 主要功能:
 * 1. 获取应用版本信息。
 * 2. 获取系统信息（平台、架构、版本等）。
 * 3. 获取磁盘信息（Windows 平台）。
 * 4. 显示系统通知。
 * 5. 打开外部链接或文件。
 * 6. 注册与系统信息相关的 IPC 处理器。
 *
 * 导出的函数:
 * - `registerIpcHandlers(ipcMain, app, windowsUtils, shell, getMainWindow)`: 注册 IPC 处理器。
 *
 * IPC 处理器:
 * - `get-app-version`: 获取应用版本。
 * - `get-system-info`: 获取系统信息。
 * - `get-disk-info`: 获取所有物理磁盘信息（Windows）。
 * - `get-disk-type-by-path`: 根据文件路径获取磁盘类型（Windows）。
 * - `show-notification`: 显示系统通知。
 * - `open-external`: 打开外部链接或文件。
 */

const { spawn } = require('child_process')
const { randomUUID } = require('crypto')
const { secureHandle } = require('../utils/ipc-gate')
const { createResourceOpenWithService } = require('../services/resource-open-with')
const { Notification } = require('electron')
const path = require('path')
const fs = require('fs')
const { isAllowedExternalHttpUrl } = require('../utils/external-url-policy')
const { createRound23SmokeExternalAdapter } = require('../utils/round23-smoke-external-adapter')

const round23SmokeAdapter = createRound23SmokeExternalAdapter()

const activeArchiveOperations = new Set()
let archiveOperationAdmissionStopped = false

function archiveFailure(code, error, fields = {}) {
  return { success: false, code, error, ...fields }
}

function trackArchiveOperation(operation) {
  if (archiveOperationAdmissionStopped) {
    return Promise.resolve(archiveFailure('STOPPING', '应用正在退出，暂不接受新的压缩操作'))
  }

  let trackedPromise
  trackedPromise = Promise.resolve()
    .then(operation)
    .catch(() => archiveFailure('ARCHIVE_FAILED', '压缩操作失败'))
    .finally(() => activeArchiveOperations.delete(trackedPromise))
  activeArchiveOperations.add(trackedPromise)
  return trackedPromise
}

async function stopArchiveOperationsAndWait() {
  archiveOperationAdmissionStopped = true
  await Promise.allSettled([...activeArchiveOperations])
  return { ok: true }
}

function archiveToolCandidates() {
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const locations = [
    { kind: 'sevenZip', names: ['C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe', path.join(programFiles, '7-Zip', '7z.exe'), path.join(programFilesX86, '7-Zip', '7z.exe')] },
    { kind: 'winrar', names: ['C:\\Program Files\\WinRAR\\WinRAR.exe', 'C:\\Program Files (x86)\\WinRAR\\WinRAR.exe', path.join(programFiles, 'WinRAR', 'WinRAR.exe'), path.join(programFilesX86, 'WinRAR', 'WinRAR.exe')] },
    { kind: 'unrar', names: ['C:\\Program Files\\WinRAR\\unrar.exe', 'C:\\Program Files (x86)\\WinRAR\\unrar.exe', path.join(programFiles, 'WinRAR', 'unrar.exe'), path.join(programFilesX86, 'WinRAR', 'unrar.exe')] },
  ]

  const found = { sevenZip: null, winrar: null, unrar: null }
  for (const location of locations) {
    for (const candidate of location.names) {
      try {
        if (fs.statSync(candidate).isFile()) {
          found[location.kind] = candidate
          break
        }
      } catch (_) {
        // Candidate detection is read-only; inaccessible paths are unavailable.
      }
    }
  }
  return found
}

function runArchiveChild(tool, command, args, cwd, operation, maxOutputChars = 65536) {
  return new Promise((resolve) => {
    const startedAt = Date.now()
    let child
    try {
      child = spawn(command, args, {
        cwd,
        shell: false,
        windowsHide: true,
        windowsVerbatimArguments: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (_) {
      console.warn('[Archive] subprocess settled', { tool, operation, spawnFailed: true, elapsedMs: Date.now() - startedAt, stdoutBytes: 0, stderrBytes: 0 })
      resolve({ spawnFailed: true, code: null, signal: null, stdout: '', stderr: '', outputLimitExceeded: false })
      return
    }

    let stdout = ''
    let stderr = ''
    let stdoutBytes = 0
    let stderrBytes = 0
    let outputLimitExceeded = false
    let spawnFailed = false
    let settled = false
    const collect = (current, data, count) => {
      const text = data && typeof data.toString === 'function' ? data.toString('utf8') : String(data || '')
      const available = Math.max(0, maxOutputChars - current.length)
      return { text: current + text.slice(0, available), bytes: count + (data && typeof data.length === 'number' ? data.length : text.length), overflow: text.length > available }
    }

    if (child.stdout && typeof child.stdout.on === 'function') {
      child.stdout.on('data', (data) => {
        const result = collect(stdout, data, stdoutBytes)
        stdout = result.text
        stdoutBytes = result.bytes
        outputLimitExceeded = outputLimitExceeded || result.overflow
      })
    }
    if (child.stderr && typeof child.stderr.on === 'function') {
      child.stderr.on('data', (data) => {
        const result = collect(stderr, data, stderrBytes)
        stderr = result.text
        stderrBytes = result.bytes
        outputLimitExceeded = outputLimitExceeded || result.overflow
      })
    }
    child.on('error', () => {
      // Keep the operation active until close confirms that the process handle is settled.
      spawnFailed = true
    })
    child.on('close', (code, signal) => {
      if (settled) return
      settled = true
      console.info('[Archive] subprocess settled', {
        tool,
        operation,
        exitCode: code,
        signal: signal || null,
        spawnFailed,
        elapsedMs: Date.now() - startedAt,
        stdoutBytes,
        stderrBytes,
      })
      resolve({ spawnFailed, code, signal: signal || null, stdout, stderr, outputLimitExceeded })
    })
  })
}

function archivePathFailure(code, error) {
  return { ok: false, result: archiveFailure(code, error) }
}

function normalizeArchivePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) {
    return archivePathFailure('UNSUPPORTED_RESOURCE', '本地路径无效')
  }
  if (!path.isAbsolute(value) || /^\\\\[?.]\\/.test(value)) {
    return archivePathFailure('UNSUPPORTED_RESOURCE', '只支持规范的本地绝对路径')
  }
  const normalized = path.resolve(value)
  const root = path.parse(normalized).root
  if (!path.basename(normalized) || normalized.toLowerCase() === root.toLowerCase()) {
    return archivePathFailure('UNSUPPORTED_RESOURCE', '不支持压缩或解压磁盘根目录')
  }
  return { ok: true, path: normalized }
}

function statArchiveSource(value, mode) {
  const normalized = normalizeArchivePath(value)
  if (!normalized.ok) return normalized
  try {
    const linkStats = fs.lstatSync(normalized.path)
    if (linkStats.isSymbolicLink()) return archivePathFailure('UNSUPPORTED_RESOURCE', '不支持将符号链接作为压缩源')
    const stats = fs.statSync(normalized.path)
    const isFile = stats.isFile()
    const isDirectory = stats.isDirectory()
    if (mode === 'archive' && !isFile) return archivePathFailure('UNSUPPORTED_FORMAT', '只支持ZIP、7Z压缩包文件')
    if (mode === 'compress' && !isFile && !isDirectory) return archivePathFailure('UNSUPPORTED_RESOURCE', '压缩源必须是普通文件或目录')
    const realPath = path.resolve(fs.realpathSync(normalized.path))
    return {
      ok: true,
      path: normalized.path,
      realPath,
      stats,
      kind: isFile ? 'file' : 'directory',
      stamp: { size: stats.size, mtimeMs: stats.mtimeMs, ino: stats.ino },
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') return archivePathFailure('SOURCE_NOT_FOUND', mode === 'archive' ? '压缩包不存在' : '压缩源不存在')
    return archivePathFailure('SOURCE_NOT_FOUND', mode === 'archive' ? '无法读取压缩包' : '无法读取压缩源')
  }
}

function sameArchiveSourceSnapshot(original, current) {
  return current.ok && current.realPath.toLowerCase() === original.realPath.toLowerCase() &&
    current.stamp.size === original.stamp.size && current.stamp.mtimeMs === original.stamp.mtimeMs &&
    current.stamp.ino === original.stamp.ino
}

function resolveArchiveOutput(targetValue, expectedBaseName) {
  const normalized = normalizeArchivePath(targetValue)
  if (!normalized.ok) return normalized
  if (path.basename(normalized.path).toLowerCase() !== expectedBaseName.toLowerCase()) {
    return archivePathFailure('UNSUPPORTED_RESOURCE', '输出名称必须使用磁盘文件名')
  }
  const parentPath = path.dirname(normalized.path)
  try {
    const parentStats = fs.statSync(parentPath)
    if (!parentStats.isDirectory()) return archivePathFailure('WRITE_FAILED', '输出父目录无效')
    const realParent = path.resolve(fs.realpathSync(parentPath))
    fs.accessSync(realParent, fs.constants.W_OK)
    const finalPath = path.join(realParent, path.basename(normalized.path))
    try {
      fs.lstatSync(finalPath)
      return archivePathFailure('OUTPUT_EXISTS', '目标已存在，请选择其他位置')
    } catch (error) {
      if (!error || error.code !== 'ENOENT') return archivePathFailure('WRITE_FAILED', '无法检查输出位置')
    }
    return { ok: true, path: finalPath, parent: realParent }
  } catch (_) {
    return archivePathFailure('WRITE_FAILED', '输出父目录不存在或不可写')
  }
}

function pathIsWithin(parentPath, candidatePath) {
  const relative = path.relative(parentPath, candidatePath)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

function archiveFormatForPath(archivePath) {
  const extension = path.extname(archivePath).toLowerCase()
  if (extension === '.zip' || extension === '.cbz') return 'zip'
  if (extension === '.7z') return '7z'
  return null
}

function parseSevenZipVersion(output) {
  const match = String(output || '').match(/7-Zip(?:\s+\([^)]+\))?\s+(\d+)\.(\d+)(?:\.(\d+))?/i)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] || 0)] : null
}

function versionAtLeast(version, minimum) {
  if (!version) return false
  for (let index = 0; index < minimum.length; index += 1) {
    if (version[index] > minimum[index]) return true
    if (version[index] < minimum[index]) return false
  }
  return true
}

async function verifySevenZipCapability(toolPath, operation, expectedFormat) {
  // Version and format declaration are a minimum provider gate, not a runtime traversal acceptance claim.
  const result = await runArchiveChild('7zip', toolPath, ['i'], path.dirname(toolPath), `${operation}-capability`)
  if (result.spawnFailed || result.code !== 0 || result.signal || result.outputLimitExceeded) {
    return { ok: false, result: archiveFailure('UNSUPPORTED_ENVIRONMENT', '无法确认7-Zip的能力，请使用7-Zip 26.05或更高版本') }
  }
  const capabilityOutput = `${result.stdout}\n${result.stderr}`
  const version = parseSevenZipVersion(capabilityOutput)
  if (!versionAtLeast(version, [26, 5, 0])) {
    return { ok: false, result: archiveFailure('UNSUPPORTED_ENVIRONMENT', '解压需要可确认的7-Zip 26.05或更高版本') }
  }
  const formatsSection = capabilityOutput.split(/^Formats\s*:\s*$/im)[1]?.split(/^(?:Codecs|Hashers)\s*:\s*$/im)[0] || ''
  const formatPattern = expectedFormat === 'zip' ? /\bzip\b/i : /\b7z\b/i
  if (!formatPattern.test(formatsSection)) {
    return { ok: false, result: archiveFailure('TOOL_UNSUPPORTED', `已确认的7-Zip候选不声明${expectedFormat.toUpperCase()}格式能力`) }
  }
  return { ok: true, version }
}

function classifySevenZipPasswordFailure(result, passwordProvided) {
  const text = `${result.stdout}\n${result.stderr}`.toLowerCase()
  const incorrect = [
    'incorrect password', 'password is incorrect', 'wrong password for',
    'specified password is incorrect', '密码错误', '密码不正确', '指定的密码不正确',
  ].some(token => text.includes(token))
  const required = incorrect || [
    'enter password', 'password is required', 'password required', 'need password',
    '请输入密码', '需要密码', '需要输入密码',
  ].some(token => text.includes(token))
  if (!required) return null
  if (passwordProvided && incorrect) return 'PASSWORD_INCORRECT'
  if (!passwordProvided) return 'PASSWORD_REQUIRED'
  return null
}

function parseSevenZipListing(output, expectedFormat) {
  const lines = String(output || '').split(/\r?\n/)
  const headerLines = []
  const blocks = []
  let current = []
  let insideEntries = false
  for (const line of lines) {
    if (/^\s*-{10,}\s*$/.test(line)) {
      if (!insideEntries) {
        insideEntries = true
        current = []
      } else if (current.some(value => value.trim())) {
        blocks.push(current)
        current = []
      }
      continue
    }
    if (insideEntries) current.push(line)
    else headerLines.push(line)
  }
  if (insideEntries && current.some(value => value.trim())) blocks.push(current)

  const headerText = headerLines.join('\n')
  const headerPath = headerText.match(/^Path\s*=\s*(.+)$/im)
  const headerFormat = headerText.match(/^Type\s*=\s*(.+)$/im)
  if (!headerPath || !headerFormat || headerFormat[1].trim().toLowerCase() !== expectedFormat) return { ok: false }
  const volumeMatch = headerText.match(/^Volumes\s*=\s*(\d+)\s*$/im)
  if (volumeMatch && Number(volumeMatch[1]) !== 1) return { ok: false }
  const entries = []
  const kinds = new Map()
  for (const block of blocks) {
    const fields = new Map()
    for (const line of block) {
      if (!line.trim()) continue
      const match = line.match(/^([^=]+?)\s*=\s*(.*)$/)
      if (!match) return { ok: false }
      fields.set(match[1].trim(), match[2])
    }
    const entryPath = fields.get('Path')
    const folder = fields.get('Folder')
    if (!entryPath || (folder !== '+' && folder !== '-')) return { ok: false }
    const linkMetadata = [...fields.entries()].some(([key, value]) => {
      if (/link|reparse/i.test(key)) return true
      return /^(?:attributes|mode|unix mode)$/i.test(key) && /lrwx|symlink|hard.?link|reparse.?point/i.test(String(value))
    })
    if (linkMetadata) {
      return { ok: false }
    }
    const member = entryPath.replace(/\//g, '\\').replace(/\\$/, '')
    if (!member || member.startsWith('\\') || /^[a-z]:/i.test(member) || member.includes(':') || member.includes('\0')) return { ok: false }
    const segments = member.split('\\')
    if (segments.some(segment => !segment || segment === '.' || segment === '..' || /[<>"|?*\x00-\x1f]/.test(segment) || /[. ]$/.test(segment) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(segment))) {
      return { ok: false }
    }
    const normalized = segments.join('\\').toLowerCase()
    if (kinds.has(normalized)) return { ok: false }
    for (let index = 1; index < segments.length; index += 1) {
      const parent = segments.slice(0, index).join('\\').toLowerCase()
      if (kinds.get(parent) === 'file') return { ok: false }
    }
    const kind = folder === '+' ? 'directory' : 'file'
    if (kind === 'file' && [...kinds.keys()].some(existing => existing.startsWith(`${normalized}\\`))) return { ok: false }
    kinds.set(normalized, kind)
    entries.push({ path: member, kind })
  }
  return { ok: true, entries }
}

function sourcePathStillCurrent(snapshot, mode) {
  const current = statArchiveSource(snapshot.path, mode)
  return sameArchiveSourceSnapshot(snapshot, current)
}

function tryRemoveEmptyDirectory(directoryPath) {
  try {
    if (fs.readdirSync(directoryPath).length === 0) {
      fs.rmdirSync(directoryPath)
      return { removed: true, partialOutput: false }
    }
    return { removed: false, partialOutput: true }
  } catch (_) {
    return { removed: false, partialOutput: true }
  }
}

function extractedEntriesArePresent(outputDirectory, entries) {
  for (const entry of entries) {
    const entryPath = path.join(outputDirectory, ...entry.path.split('\\'))
    try {
      const stats = fs.lstatSync(entryPath)
      if (stats.isSymbolicLink()) return false
      if (entry.kind === 'directory' && !stats.isDirectory()) return false
      if (entry.kind === 'file' && !stats.isFile()) return false
    } catch (_) {
      return false
    }
  }
  return true
}

function archiveProcessFailure(processResult, operation, passwordProvided = false) {
  if (processResult.spawnFailed) return archiveFailure('SPAWN_FAILED', `${operation}工具无法启动`, { exitCode: processResult.code, signal: processResult.signal })
  if (processResult.code === null || processResult.signal) return archiveFailure('PROCESS_TERMINATED', `${operation}进程未正常完成`, { exitCode: processResult.code, signal: processResult.signal })
  if (processResult.outputLimitExceeded) return archiveFailure('OUTPUT_INVALID', `${operation}输出超出安全读取上限`, { exitCode: processResult.code, signal: processResult.signal })
  if (processResult.code === 0) return null

  const passwordCode = classifySevenZipPasswordFailure(processResult, passwordProvided)
  if (passwordCode === 'PASSWORD_REQUIRED') {
    return archiveFailure(passwordCode, '压缩包需要密码', { exitCode: processResult.code, signal: processResult.signal, requiresPassword: true })
  }
  if (passwordCode === 'PASSWORD_INCORRECT') {
    return archiveFailure(passwordCode, '密码不正确', { exitCode: processResult.code, signal: processResult.signal, requiresPassword: true })
  }
  return archiveFailure('ARCHIVE_FAILED', `${operation}失败，请检查压缩包、工具和目标目录`, { exitCode: processResult.code, signal: processResult.signal })
}

function archiveOutputStillAvailable(output) {
  try {
    const parent = path.resolve(fs.realpathSync(path.dirname(output.path)))
    if (parent.toLowerCase() !== output.parent.toLowerCase()) {
      return archivePathFailure('WRITE_FAILED', '输出目录在操作期间发生变化')
    }
    const parentStats = fs.statSync(parent)
    if (!parentStats.isDirectory()) return archivePathFailure('WRITE_FAILED', '输出父目录无效')
    fs.accessSync(parent, fs.constants.W_OK)
    try {
      fs.lstatSync(output.path)
      return archivePathFailure('OUTPUT_EXISTS', '目标已存在，请选择其他位置')
    } catch (error) {
      if (!error || error.code !== 'ENOENT') return archivePathFailure('WRITE_FAILED', '无法检查输出位置')
    }
    return { ok: true }
  } catch (_) {
    return archivePathFailure('WRITE_FAILED', '输出父目录不存在或不可写')
  }
}

function archiveCleanupResult(tempArchivePath, tempDirectory) {
  const remaining = []
  for (const candidate of [tempArchivePath, tempDirectory]) {
    try {
      fs.lstatSync(candidate)
      if (candidate === tempDirectory) fs.rmdirSync(candidate)
      else fs.unlinkSync(candidate)
    } catch (error) {
      if (!error || error.code !== 'ENOENT') remaining.push(candidate)
    }
  }
  return remaining
}

async function performArchiveCompression(sourceValue, archiveValue) {
  if (process.platform !== 'win32') return archiveFailure('UNSUPPORTED_ENVIRONMENT', '压缩功能仅在Windows系统可用')
  const source = statArchiveSource(sourceValue, 'compress')
  if (!source.ok) return source.result

  const sourceName = path.basename(source.realPath)
  const expectedArchiveName = `${sourceName}.zip`
  const output = resolveArchiveOutput(archiveValue, expectedArchiveName)
  if (!output.ok) return output.result
  if (source.kind === 'directory' && pathIsWithin(source.realPath, output.path)) {
    return archiveFailure('OUTPUT_INSIDE_SOURCE', '压缩包不能创建在源文件夹内部')
  }
  if (source.kind === 'file' && source.realPath.toLowerCase() === output.path.toLowerCase()) {
    return archiveFailure('OUTPUT_INSIDE_SOURCE', '压缩包不能覆盖源文件')
  }

  const tools = archiveToolCandidates()
  const useWinRar = Boolean(tools.winrar && !(/^[-@]/.test(sourceName) && tools.sevenZip))
  const toolPath = useWinRar ? tools.winrar : tools.sevenZip
  const tool = useWinRar ? 'winrar' : '7zip'
  if (!toolPath) return archiveFailure('TOOL_NOT_FOUND', '未找到可创建ZIP压缩包的工具')
  if (useWinRar && (/^[-@]/.test(sourceName)) && !tools.sevenZip) {
    return archiveFailure('TOOL_UNSUPPORTED', '当前WinRAR候选无法安全处理以“-”或“@”开头的源名称')
  }

  const available = archiveOutputStillAvailable(output)
  if (!available.ok) return available.result
  if (!sourcePathStillCurrent(source, 'compress')) return archiveFailure('SOURCE_CHANGED', '压缩源在操作期间发生变化')

  const tempDirectory = path.join(output.parent, `.grm-archive-${randomUUID()}`)
  const tempArchivePath = path.join(tempDirectory, 'archive.zip')
  try {
    fs.mkdirSync(tempDirectory)
  } catch (error) {
    if (error && error.code === 'EEXIST') return archiveFailure('WRITE_FAILED', '无法预留唯一的临时压缩目录')
    return archiveFailure('WRITE_FAILED', '无法创建临时压缩目录')
  }

  let failure = null
  let published = false
  try {
    const stillAvailable = archiveOutputStillAvailable(output)
    if (!stillAvailable.ok) failure = stillAvailable.result
    else if (!sourcePathStillCurrent(source, 'compress')) failure = archiveFailure('SOURCE_CHANGED', '压缩源在操作期间发生变化')
    else {
      let args
      if (useWinRar) {
        args = ['a', '-ibck']
        if (source.kind === 'directory') args.push('-r')
        args.push(tempArchivePath, sourceName)
      } else {
        args = ['a', '-tzip', '--', tempArchivePath, sourceName]
      }
      const processResult = await runArchiveChild(tool, toolPath, args, path.dirname(source.realPath), 'compress')
      failure = archiveProcessFailure(processResult, '压缩', false)
      if (!failure) {
        let tempStats
        try {
          tempStats = fs.lstatSync(tempArchivePath)
        } catch (_) {
          tempStats = null
        }
        if (!tempStats || tempStats.isSymbolicLink() || !tempStats.isFile() || tempStats.size <= 0) {
          failure = archiveFailure('OUTPUT_INVALID', '压缩工具未生成有效的ZIP文件')
        } else if (!sourcePathStillCurrent(source, 'compress')) {
          failure = archiveFailure('SOURCE_CHANGED', '压缩源在操作期间发生变化')
        } else {
          const finalCheck = archiveOutputStillAvailable(output)
          if (!finalCheck.ok) {
            failure = finalCheck.result
          } else {
            try {
              fs.copyFileSync(tempArchivePath, output.path, fs.constants.COPYFILE_EXCL)
              published = true
              const finalStats = fs.lstatSync(output.path)
              if (finalStats.isSymbolicLink() || !finalStats.isFile() || finalStats.size <= 0) {
                failure = archiveFailure('OUTPUT_INVALID', '发布后的ZIP文件无效')
                failure.partialOutput = output.path
              } else {
                failure = null
              }
            } catch (error) {
              failure = error && error.code === 'EEXIST'
                ? archiveFailure('OUTPUT_EXISTS', '目标已存在，请选择其他位置')
                : archiveFailure('WRITE_FAILED', '无法排他发布ZIP文件')
            }
          }
        }
      }
    }
  } catch (_) {
    failure = archiveFailure('ARCHIVE_FAILED', '压缩操作失败')
  }

  const cleanupPaths = archiveCleanupResult(tempArchivePath, tempDirectory)
  if (failure) {
    if (published) failure.outputPath = output.path
    if (cleanupPaths.length > 0 && !failure.partialOutput) failure.partialOutput = cleanupPaths[0]
    return failure
  }
  if (!published) return archiveFailure('OUTPUT_INVALID', '压缩结果未发布')
  const result = { success: true, code: 'OK', archivePath: output.path, outputPath: output.path, message: '压缩成功' }
  if (cleanupPaths.length > 0) {
    result.warning = '压缩已完成，但临时文件清理失败'
    result.partialOutput = cleanupPaths[0]
  }
  return result
}

async function performArchivePasswordTest(archiveValue, passwordValue) {
  if (process.platform !== 'win32') return archiveFailure('UNSUPPORTED_ENVIRONMENT', '密码测试仅在Windows系统可用', { passwordCorrect: false })
  if (passwordValue != null && typeof passwordValue !== 'string') return archiveFailure('UNSUPPORTED_RESOURCE', '密码参数无效', { passwordCorrect: false })
  const source = statArchiveSource(archiveValue, 'archive')
  if (!source.ok) return { ...source.result, passwordCorrect: false }
  const format = archiveFormatForPath(source.path)
  if (!format) return archiveFailure('UNSUPPORTED_FORMAT', '本批仅启用ZIP、CBZ和7Z；RAR与CBR尚未开放', { passwordCorrect: false })

  const tools = archiveToolCandidates()
  if (!tools.sevenZip) {
    const existingCandidate = tools.winrar || tools.unrar
    return archiveFailure(
      existingCandidate ? 'TOOL_UNSUPPORTED' : 'TOOL_NOT_FOUND',
      existingCandidate
        ? '当前只检测到WinRAR或UnRAR；密码测试需要本批可确认版本的7-Zip。'
        : '未找到可测试ZIP或7Z压缩包的工具。',
      { passwordCorrect: false },
    )
  }
  const capability = await verifySevenZipCapability(tools.sevenZip, 'test', format)
  if (!capability.ok) return { ...capability.result, passwordCorrect: false }
  if (!sourcePathStillCurrent(source, 'archive')) return archiveFailure('SOURCE_CHANGED', '压缩包在操作期间发生变化', { passwordCorrect: false })

  const passwordProvided = typeof passwordValue === 'string' && passwordValue.length > 0
  const args = ['t', `-t${format}`]
  if (passwordProvided) args.push(`-p${passwordValue}`)
  args.push('--', source.path)
  const processResult = await runArchiveChild('7zip', tools.sevenZip, args, path.dirname(tools.sevenZip), 'test')
  const failure = archiveProcessFailure(processResult, '密码测试', passwordProvided)
  if (!failure) return { success: true, code: 'OK', passwordCorrect: true, requiresPassword: false, exitCode: 0, signal: null, message: '压缩包测试通过' }
  if (failure.code === 'PASSWORD_REQUIRED' || failure.code === 'PASSWORD_INCORRECT') {
    return { success: true, code: failure.code, passwordCorrect: false, requiresPassword: true, exitCode: failure.exitCode, signal: failure.signal, message: failure.error }
  }
  return { ...failure, passwordCorrect: false, requiresPassword: false }
}

async function performArchiveExtraction(archiveValue, outputValue, passwordValue) {
  if (process.platform !== 'win32') return archiveFailure('UNSUPPORTED_ENVIRONMENT', '解压功能仅在Windows系统可用')
  if (passwordValue != null && typeof passwordValue !== 'string') return archiveFailure('UNSUPPORTED_RESOURCE', '密码参数无效')
  const source = statArchiveSource(archiveValue, 'archive')
  if (!source.ok) return source.result
  const format = archiveFormatForPath(source.path)
  if (!format) return archiveFailure('UNSUPPORTED_FORMAT', '本批仅启用ZIP、CBZ和7Z；RAR与CBR尚未开放')
  const stem = path.basename(source.path, path.extname(source.path))
  const output = resolveArchiveOutput(outputValue, stem)
  if (!output.ok) return output.result

  const tools = archiveToolCandidates()
  if (!tools.sevenZip) {
    const existingCandidate = tools.winrar || tools.unrar
    return archiveFailure(
      existingCandidate ? 'TOOL_UNSUPPORTED' : 'TOOL_NOT_FOUND',
      existingCandidate
        ? '当前只检测到WinRAR或UnRAR；本批解压需要可确认版本的7-Zip 26.05或更高版本。'
        : '未找到可解压ZIP或7Z压缩包的工具。',
    )
  }
  const capability = await verifySevenZipCapability(tools.sevenZip, 'extract', format)
  if (!capability.ok) return capability.result

  if (!sourcePathStillCurrent(source, 'archive')) return archiveFailure('SOURCE_CHANGED', '压缩包在操作期间发生变化')
  const availableAfterProbe = archiveOutputStillAvailable(output)
  if (!availableAfterProbe.ok) return availableAfterProbe.result
  const passwordProvided = typeof passwordValue === 'string' && passwordValue.length > 0
  const passwordArgs = passwordProvided ? [`-p${passwordValue}`] : []
  const testResult = await runArchiveChild(
    '7zip', tools.sevenZip, ['t', `-t${format}`, ...passwordArgs, '--', source.path],
    path.dirname(tools.sevenZip), 'extract-test',
  )
  const testFailure = archiveProcessFailure(testResult, '压缩包测试', passwordProvided)
  if (testFailure) return testFailure
  if (!sourcePathStillCurrent(source, 'archive')) return archiveFailure('SOURCE_CHANGED', '压缩包在操作期间发生变化')
  const availableAfterTest = archiveOutputStillAvailable(output)
  if (!availableAfterTest.ok) return availableAfterTest.result

  const listingResult = await runArchiveChild(
    '7zip', tools.sevenZip, ['l', `-t${format}`, '-slt', ...passwordArgs, '--', source.path],
    path.dirname(tools.sevenZip), 'extract-list', 32 * 1024 * 1024,
  )
  const listingFailure = archiveProcessFailure(listingResult, '压缩包目录检查', false)
  if (listingFailure) return listingFailure
  const listing = parseSevenZipListing(listingResult.stdout, format)
  if (!listing.ok) return archiveFailure('UNSUPPORTED_FORMAT', '压缩包目录含不安全或无法核实的路径、链接、重复项或卷结构')

  if (!sourcePathStillCurrent(source, 'archive')) return archiveFailure('SOURCE_CHANGED', '压缩包在操作期间发生变化')
  const finalCheck = archiveOutputStillAvailable(output)
  if (!finalCheck.ok) return finalCheck.result

  try {
    fs.mkdirSync(output.path)
  } catch (error) {
    return error && error.code === 'EEXIST'
      ? archiveFailure('OUTPUT_EXISTS', '目标已存在，请选择其他位置')
      : archiveFailure('WRITE_FAILED', '无法创建新的解压目录')
  }

  let processResult
  try {
    if (!sourcePathStillCurrent(source, 'archive')) {
      const cleanup = tryRemoveEmptyDirectory(output.path)
      const failure = archiveFailure('SOURCE_CHANGED', '压缩包在写入前发生变化')
      if (!cleanup.removed) failure.partialOutput = output.path
      return failure
    }
    const outputStats = fs.lstatSync(output.path)
    const realOutputPath = path.resolve(fs.realpathSync(output.path))
    if (!outputStats.isDirectory() || outputStats.isSymbolicLink() || realOutputPath.toLowerCase() !== output.path.toLowerCase()) {
      return archiveFailure('OUTPUT_INVALID', '新建的解压目录发生变化', { partialOutput: output.path })
    }
    processResult = await runArchiveChild(
      '7zip', tools.sevenZip,
      ['x', `-t${format}`, '-aos', `-o${output.path}`, ...passwordArgs, '--', source.path],
      path.dirname(tools.sevenZip), 'extract',
    )
  } catch (_) {
    const cleanup = tryRemoveEmptyDirectory(output.path)
    const failure = archiveFailure('ARCHIVE_FAILED', '解压操作失败')
    if (!cleanup.removed) failure.partialOutput = output.path
    return failure
  }

  const extractionFailure = archiveProcessFailure(processResult, '解压', false)
  if (extractionFailure) {
    const cleanup = tryRemoveEmptyDirectory(output.path)
    if (cleanup.partialOutput) extractionFailure.partialOutput = output.path
    return extractionFailure
  }
  try {
    const finalStats = fs.lstatSync(output.path)
    if (!finalStats.isDirectory() || finalStats.isSymbolicLink()) {
      return archiveFailure('OUTPUT_INVALID', '解压工具未生成有效的新目录', { partialOutput: output.path })
    }
  } catch (_) {
    return archiveFailure('OUTPUT_INVALID', '解压结果目录不可用', { partialOutput: output.path })
  }
  if (!extractedEntriesArePresent(output.path, listing.entries)) {
    return archiveFailure('ARCHIVE_FAILED', '解压未完成，部分文件可能缺失', { partialOutput: output.path })
  }
  return { success: true, code: 'OK', outputDir: output.path, outputPath: output.path, message: '解压成功' }
}

function createSystemCapabilityHandlers({ fs, path, spawn, Notification, app, windowsUtils, getMainWindow, iconPath = path.join(__dirname, '../../public/app-icon.png') }) {
  const windowsMessage = '此功能仅在 Windows 系统上可用'
  const gibibyte = 1024 ** 3

  function failure(error) {
    return { success: false, error: typeof error?.message === 'string' ? error.message : String(error) }
  }

  function runWindowsCommand(command, args, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      let child
      let settled = false
      let output = ''
      let errors = ''
      const finish = (error, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) reject(error)
        else resolve(value)
      }
      const timer = setTimeout(() => {
        finish(new Error('系统命令执行超时'))
        try { child?.kill() } catch {}
      }, timeoutMs)

      try {
        child = spawn(command, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
        child.stdout?.setEncoding?.('utf8')
        child.stderr?.setEncoding?.('utf8')
        child.stdout?.on('data', chunk => { if (!settled) output += chunk })
        child.stderr?.on('data', chunk => { if (!settled) errors += chunk })
        child.on('error', error => finish(error))
        child.on('close', (code, signal) => {
          if (code === 0) finish(null, output.replace(/^\uFEFF/, '').trim())
          else finish(new Error(errors.trim() || `系统命令失败 (${signal || code})`))
        })
      } catch (error) {
        finish(error)
        try { child?.kill() } catch {}
      }
    })
  }

  function powershell(script) {
    const command = [
      "$ErrorActionPreference = 'Stop'",
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      script,
    ].join('\n')
    return runWindowsCommand('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], 5000)
  }

  function jsonRows(output) {
    if (!output) return []
    const decoded = JSON.parse(output)
    return decoded == null ? [] : Array.isArray(decoded) ? decoded : [decoded]
  }

  function value(row, ...keys) {
    for (const key of keys) if (row?.[key] != null) return row[key]
    return undefined
  }

  function finiteBytes(input) {
    const number = Number(input)
    return Number.isFinite(number) ? number : 0
  }

  function driveLetter(input) {
    const match = /^([a-z]):?(?:[\\/].*)?$/i.exec(String(input ?? ''))
    return match ? match[1].toUpperCase() + ':' : null
  }

  const logicalDriveScript = [
    '$physicalDisks = @()',
    '$partitions = @()',
    'try { $physicalDisks = @(Get-PhysicalDisk -ErrorAction Stop) } catch {}',
    'try { $partitions = @(Get-Partition -ErrorAction Stop) } catch {}',
    '$rows = @(Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Name -match "^[A-Za-z]$" } | ForEach-Object {',
    '  $drive = $_',
    '  $partition = $partitions | Where-Object { [string]$_.DriveLetter -eq $drive.Name } | Select-Object -First 1',
    '  $physical = $null',
    '  if ($null -ne $partition) { $physical = $physicalDisks | Where-Object { [string]$_.DeviceID -eq [string]$partition.DiskNumber } | Select-Object -First 1 }',
    '  [PSCustomObject]@{ DriveLetter = $drive.Name; Used = $drive.Used; Free = $drive.Free; DeviceID = $physical.DeviceID; FriendlyName = $physical.FriendlyName; MediaType = [string]$physical.MediaType; BusType = [string]$physical.BusType }',
    '})',
    'ConvertTo-Json -InputObject $rows -Compress -Depth 4',
  ].join('\n')

  async function listLogicalDrives() {
    if (process.platform !== 'win32') return { success: false, error: windowsMessage }
    try {
      const script = [
        '$names = @(Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Name -match "^[A-Za-z]$" } | Select-Object -ExpandProperty Name)',
        'ConvertTo-Json -InputObject $names -Compress',
      ].join('\n')
      const drives = jsonRows(await powershell(script)).map(row => driveLetter(
        typeof row === 'string' ? row : value(row, 'Name', 'Root', 'DriveLetter', 'driveLetter')
      )).filter(Boolean)
      return { success: true, drives: [...new Set(drives)] }
    } catch (error) {
      return failure(error)
    }
  }

  async function getDiskInfo() {
    if (process.platform !== 'win32') return { success: false, error: windowsMessage }
    try {
      const script = [
        '$rows = @(Get-PhysicalDisk -ErrorAction Stop | ForEach-Object {',
        '  [PSCustomObject]@{ DeviceID = $_.DeviceID; FriendlyName = $_.FriendlyName; MediaType = [string]$_.MediaType; Size = $_.Size; BusType = [string]$_.BusType }',
        '})',
        'ConvertTo-Json -InputObject $rows -Compress -Depth 4',
      ].join('\n')
      const disks = jsonRows(await powershell(script)).map(row => {
        const size = finiteBytes(value(row, 'Size', 'size'))
        return {
          deviceId: value(row, 'DeviceID', 'DeviceId', 'deviceId'),
          friendlyName: value(row, 'FriendlyName', 'friendlyName') || '未知磁盘',
          mediaType: value(row, 'MediaType', 'mediaType') || 'Unknown',
          size,
          busType: value(row, 'BusType', 'busType') || 'Unknown',
          sizeGB: Math.round(size / gibibyte),
        }
      })
      return { success: true, disks }
    } catch (error) {
      return failure(error)
    }
  }

  async function getLogicalDrivesInfo() {
    if (process.platform !== 'win32') return { success: false, error: windowsMessage }
    try {
      const drives = jsonRows(await powershell(logicalDriveScript)).map(row => {
        const freeBytes = finiteBytes(value(row, 'Free', 'freeBytes', 'FreeBytes', 'FreeSpace'))
        const usedBytes = finiteBytes(value(row, 'Used', 'usedBytes', 'UsedBytes'))
        const totalBytes = usedBytes + freeBytes
        return {
          driveLetter: driveLetter(value(row, 'DriveLetter', 'driveLetter', 'Name', 'Root')),
          usedBytes,
          freeBytes,
          totalBytes,
          usedGB: Math.round(usedBytes / gibibyte),
          freeGB: Math.round(freeBytes / gibibyte),
          totalGB: Math.round(totalBytes / gibibyte),
          usagePercent: totalBytes > 0 ? Math.round(usedBytes / totalBytes * 100) : 0,
          mediaType: value(row, 'MediaType', 'mediaType') || 'Unknown',
          friendlyName: value(row, 'FriendlyName', 'friendlyName') || '未知磁盘',
          busType: value(row, 'BusType', 'busType') || 'Unknown',
          deviceId: value(row, 'DeviceID', 'DeviceId', 'deviceId') ?? null,
        }
      }).filter(row => row.driveLetter)
      return { success: true, drives }
    } catch (error) {
      return failure(error)
    }
  }

  async function checkWinrarInstalled() {
    if (process.platform !== 'win32') return { success: false, installed: false, error: windowsMessage }
    const absent = { success: true, installed: false, path: null, executable: null }
    try {
      const roots = [...new Set([
        process.env.ProgramFiles,
        process.env['ProgramFiles(x86)'],
        process.env.ProgramW6432,
        'C:\\Program Files',
        'C:\\Program Files (x86)',
      ].filter(Boolean))]
      const candidates = roots.flatMap(root => ['WinRAR.exe', 'unrar.exe'].map(name => path.join(root, 'WinRAR', name)))
      for (const executable of candidates) {
        if (fs.existsSync(executable)) return { success: true, installed: true, path: executable, executable: path.basename(executable) }
      }

      const registryScript = [
        "$winrar = Get-Item -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\WinRAR' -ErrorAction SilentlyContinue",
        "$paths = @('exe64', 'exe32' | ForEach-Object { if ($null -ne $winrar) { $entry = $winrar.GetValue($_); if ($entry) { [string]$entry } } })",
        "$keys = @('Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\WinRAR.exe', 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\WinRAR.exe', 'Registry::HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\WinRAR.exe')",
        '$paths += @($keys | ForEach-Object { $key = Get-Item -LiteralPath $_ -ErrorAction SilentlyContinue; if ($null -ne $key) { $entry = $key.GetValue(\'\'); if ($entry) { [string]$entry } } })',
        'ConvertTo-Json -InputObject $paths -Compress',
      ].join('\n')
      for (const entry of jsonRows(await powershell(registryScript))) {
        if (typeof entry !== 'string') continue
        const executable = entry.trim().replace(/^"(.*)"$/, '$1').replace(/%([^%]+)%/g, (literal, key) => process.env[key] || literal)
        if (/\.exe$/i.test(executable) && fs.existsSync(executable)) {
          return { success: true, installed: true, path: executable, executable: path.basename(executable) }
        }
      }
      return absent
    } catch (error) {
      return { ...failure(error), installed: false }
    }
  }

  async function getFileIcon(_event, filePath, size) {
    if (process.platform !== 'win32') return { success: false, error: windowsMessage }
    try {
      if (typeof filePath !== 'string' || !filePath || !fs.existsSync(filePath)) return { success: false, error: '文件不存在' }
      if (!/\.(exe|lnk)$/i.test(filePath)) return { success: false, error: '仅支持 EXE 和 LNK 文件' }

      try {
        const image = await app.getFileIcon(filePath, { size: size === 16 ? 'small' : 'normal' })
        if (image && !image.isEmpty()) {
          const png = image.toPNG()
          if (png?.length) return { success: true, icon: 'data:image/png;base64,' + Buffer.from(png).toString('base64') }
        }
      } catch {}

      const literal = "'" + filePath.replace(/'/g, "''") + "'"
      const script = [
        'Add-Type -AssemblyName System.Drawing',
        `$icon = [System.Drawing.Icon]::ExtractAssociatedIcon(${literal})`,
        "if ($null -eq $icon) { throw '无法提取文件图标' }",
        '$bitmap = $null; $stream = $null',
        'try {',
        '  $bitmap = $icon.ToBitmap()',
        '  $stream = [System.IO.MemoryStream]::new()',
        '  $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)',
        '  [Convert]::ToBase64String($stream.ToArray())',
        '} finally {',
        '  if ($null -ne $stream) { $stream.Dispose() }',
        '  if ($null -ne $bitmap) { $bitmap.Dispose() }',
        '  $icon.Dispose()',
        '}',
      ].join('\n')
      const encoded = (await powershell(script)).replace(/\s+/g, '')
      if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || Buffer.from(encoded, 'base64').length === 0) {
        return { success: false, error: '无法获取文件图标' }
      }
      return { success: true, icon: 'data:image/png;base64,' + encoded }
    } catch (error) {
      return failure(error)
    }
  }

  async function showNotification(_event, title, body) {
    try {
      if (!Notification.isSupported()) return
      const target = getMainWindow()
      const notification = new Notification({
        title,
        body,
        icon: iconPath,
        silent: false,
      })
      notification.on('click', () => {
        try {
          if (!target || (typeof target.isDestroyed === 'function' && target.isDestroyed())) return
          target.show()
          target.focus()
        } catch {}
      })
      notification.show()
    } catch {}
  }

  return {
    'get-app-version': () => app.getVersion(),
    'get-system-info': () => ({ platform: process.platform, arch: process.arch, version: process.version, electronVersion: process.versions.electron }),
    'list-logical-drives': listLogicalDrives,
    'get-disk-info': getDiskInfo,
    'get-logical-drives-info': getLogicalDrivesInfo,
    'get-disk-type-by-path': async (_event, filePath) => {
      try { return await windowsUtils.getDiskType(filePath) } catch (error) { return failure(error) }
    },
    'show-notification': showNotification,
    'check-winrar-installed': checkWinrarInstalled,
    'get-file-icon': getFileIcon,
  }
}

function createArchivePasswordHandlers({ fs, path, dataRoot, sqlite }) {
  async function getSaveDataDirectory() {
    if (dataRoot.usesRedirectedStorage()) return sqlite.getSaveDataDirectory()
    const temporaryRoot = dataRoot.getTempDataRoot()
    if (temporaryRoot) return path.join(temporaryRoot, 'SaveData')
    const defaultDirectory = dataRoot.getSaveDataDir()
    try {
      const content = fs.readFileSync(path.join(defaultDirectory, 'Settings', 'settings.json'), 'utf8')
      const settings = JSON.parse(content)?.settings
      if (settings?.saveDataLocation === 'custom' && settings.saveDataPath) {
        return path.join(settings.saveDataPath, 'SaveData')
      }
    } catch {}
    return defaultDirectory
  }

  async function readArchivePasswords(_event, options) {
    try {
      const filePath = path.join(await getSaveDataDirectory(), 'passwords.txt')
      let fileCreated = false
      let content
      try {
        content = fs.readFileSync(filePath, 'utf8')
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        if (options?.createIfMissing === false) return { success: true, passwords: [], filePath, fileCreated }
        fs.mkdirSync(path.dirname(filePath), { recursive: true })
        const defaults = ['123456', 'password', '1234', '12345', '12345678', '123456789', '1234567890', '000000', '888888', '666666']
        try {
          fs.writeFileSync(filePath, defaults.join('\n') + '\n', { encoding: 'utf8', flag: 'wx' })
          fileCreated = true
        } catch (writeError) {
          if (writeError.code !== 'EEXIST') throw writeError
        }
        content = fs.readFileSync(filePath, 'utf8')
      }
      const passwords = content.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      return { success: true, passwords, filePath, fileCreated }
    } catch {
      return { success: false, passwords: [], error: '无法读取密码列表' }
    }
  }

  async function writeArchivePasswords(_event, passwords) {
    try {
      const filePath = path.join(await getSaveDataDirectory(), 'passwords.txt')
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      fs.writeFileSync(filePath, Array.isArray(passwords) ? passwords.join('\n') : passwords, 'utf8')
      return { success: true, filePath }
    } catch (error) {
      return { success: false, error: error.message }
    }
  }

  return {
    'read-archive-passwords': readArchivePasswords,
    'write-archive-passwords': writeArchivePasswords,
  }
}

/**
 * 注册与系统信息相关的 IPC 处理器。
 * @param {Object} ipcMain - Electron 的 ipcMain 对象。
 * @param {Object} app - Electron 的 app 对象。
 * @param {Object} windowsUtils - windows-utils 模块。
 * @param {Object} shell - Electron 的 shell 对象。
 * @param {Function} getMainWindow - 获取主窗口的函数。
 * @param {{ resourceOpenWithService?: { getResourceOpenWithOptions: Function, openResourceWith: Function } }} [options]
 */
function registerIpcHandlers(ipcMain, app, windowsUtils, shell, getMainWindow, options = {}) {
  const resourceOpenWithService = options.resourceOpenWithService || createResourceOpenWithService({ shell })
  const iconPath = path.join(__dirname, '../../public/app-icon.png')
  const systemCapabilityHandlers = createSystemCapabilityHandlers({ fs, path, spawn, Notification, app, windowsUtils, getMainWindow, iconPath })
  const archivePasswordHandlers = createArchivePasswordHandlers({
    fs, path,
    dataRoot: {
      usesRedirectedStorage: () => require('../utils/data-root').usesRedirectedStorage(),
      getTempDataRoot: () => require('../utils/data-root').getTempDataRoot(),
      getSaveDataDir: () => require('../utils/data-root').getSaveDataDir(),
    },
    sqlite: { getSaveDataDirectory: () => require('../database/sqlite').getSaveDataDirectory() },
  })

  // 获取应用版本
  secureHandle(ipcMain, 'get-app-version', systemCapabilityHandlers["get-app-version"])

  // 获取系统信息
  secureHandle(ipcMain, 'get-system-info', systemCapabilityHandlers["get-system-info"])

  // 列出逻辑磁盘（盘符）
  secureHandle(ipcMain, 'list-logical-drives', systemCapabilityHandlers["list-logical-drives"])

  // 获取所有物理磁盘信息（包括类型：SSD/HDD）
  secureHandle(ipcMain, 'get-disk-info', systemCapabilityHandlers["get-disk-info"])

  // 获取所有逻辑磁盘的完整信息（包括盘符、容量、使用情况、磁盘类型）
  secureHandle(ipcMain, 'get-logical-drives-info', systemCapabilityHandlers["get-logical-drives-info"])

  // 压缩文件或文件夹
  secureHandle(ipcMain, 'compress-file', (event, sourcePath, archivePath) => (
    trackArchiveOperation(() => performArchiveCompression(sourcePath, archivePath))
  ))
  // 根据文件路径获取所在磁盘的类型（SSD/HDD）
  secureHandle(ipcMain, 'get-disk-type-by-path', systemCapabilityHandlers["get-disk-type-by-path"])

  // 显示系统通知
  secureHandle(ipcMain, 'show-notification', systemCapabilityHandlers["show-notification"])

  // 打开外部链接或文件（使用系统默认程序）
  secureHandle(ipcMain, 'get-resource-open-with-options', (_event, request) => (
    resourceOpenWithService.getResourceOpenWithOptions(request)
  ), { allowedRoles: ['main', 'folder'] })
  secureHandle(ipcMain, 'open-resource-with', (_event, request) => (
    resourceOpenWithService.openResourceWith(request)
  ), { allowedRoles: ['main', 'folder'] })

  // Round 5B-Fix 2：外部链接只允许白名单协议 https:/http:，拒绝 file:/data:/javascript:/vbscript: 等。
  // Round 5B-Fix 5：open-external 是视频播放器最小 preload 唯一暴露的通道，
  // 视频窗口（role=video）必须能调用；主窗口/文件夹窗口同样合法使用。pet 角色拒绝。
  secureHandle(ipcMain, 'open-external', async (event, urlOrPath) => {
    try {
      if (round23SmokeAdapter.requested && !round23SmokeAdapter.enabled) {
        return { success: false, error: '外部动作测试适配器配置无效' }
      }
      const externalShell = round23SmokeAdapter.enabled ? round23SmokeAdapter : shell
      if (typeof urlOrPath !== 'string' || urlOrPath.trim() === '') {
        return { success: false, error: '无效的URL或路径' }
      }
      const input = urlOrPath.trim()

      // 外部 URL 使用与标签页一致的 HTTP(S) 策略；本地文件仍走下方独立路径。
      if (isAllowedExternalHttpUrl(input)) {
        await externalShell.openExternal(input)
        return { success: true }
      }

      // 其他带 scheme 的值一律拒绝（javascript: data: file: vbscript: 等）；
      // Windows 盘符路径（C:\…）除外，按本地文件处理
      const schemeMatch = input.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/)
      if (schemeMatch && !/^[a-zA-Z]:[\\/]/.test(input)) {
        return { success: false, error: '不支持的协议' }
      }

      // 本地文件路径：检查存在后用系统默认程序打开
      const fs = require('fs')
      if (!fs.existsSync(input)) {
        return { success: false, error: '文件不存在' }
      }
      const result = await externalShell.openPath(input)
      if (result) {
        // openPath 返回非空字符串表示错误信息（不泄露给渲染进程，避免暴露绝对路径）
        console.error('❌ 打开文件失败:', result)
        return { success: false, error: '打开文件失败' }
      }
      return { success: true }
    } catch (error) {
      console.error('❌ 打开外部文件失败:', error)
      return { success: false, error: '打开文件失败' }
    }
  }, { allowedRoles: ['main', 'folder', 'video'] })

  // 检测 WinRAR 是否已安装
  secureHandle(ipcMain, 'check-winrar-installed', systemCapabilityHandlers["check-winrar-installed"])

  // 解压压缩包文件
  secureHandle(ipcMain, 'extract-archive', (event, archivePath, outputDir, password) => (
    trackArchiveOperation(() => performArchiveExtraction(archivePath, outputDir, password))
  ))
  // 测试压缩包密码（不实际解压，只验证密码）
  secureHandle(ipcMain, 'test-archive-password', (event, archivePath, password) => (
    trackArchiveOperation(() => performArchivePasswordTest(archivePath, password))
  ))
  // 读取常用密码列表
  secureHandle(ipcMain, 'read-archive-passwords', archivePasswordHandlers["read-archive-passwords"])

  // 写入密码列表到文件
  secureHandle(ipcMain, 'write-archive-passwords', archivePasswordHandlers["write-archive-passwords"])

  // 获取文件图标（主要用于 exe 文件）
  secureHandle(ipcMain, 'get-file-icon', systemCapabilityHandlers["get-file-icon"])
}

module.exports = {
  registerIpcHandlers,
  stopArchiveOperationsAndWait,
}
