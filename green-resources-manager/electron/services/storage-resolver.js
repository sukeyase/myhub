/**
 * ============================================================================
 * 卷身份解析服务 (Storage Resolver)
 * ============================================================================
 *
 * 功能：在 Electron 主进程中枚举 Windows 逻辑卷及其稳定身份，
 *       并为渲染进程提供"路径→卷"匹配能力。
 *
 * 主要导出:
 * - listStorageVolumes()        枚举所有卷
 * - getStorageInfoForPath(path) 根据文件路径定位所属卷
 * - parsePowerShellVolumeOutput 解析 PowerShell 输出（纯函数）
 * - normalizeDriveLetter        规范化盘符（纯函数）
 * - sanitizeVolumeForLog        脱敏卷信息（纯函数）
 * - createStorageResolver       工厂函数（供测试注入）
 *
 * 安全保证:
 * - 用户路径永远不进入 PowerShell 命令字符串
 * - PowerShell 使用固定脚本模板，不拼接任何用户输入
 * - 不使用 shell: true
 * - 正式日志不输出卷序列号、Volume GUID 或完整私人路径
 * ============================================================================
 */

const { spawn } = require('child_process')
const path = require('path')

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** PowerShell 卷枚举固定脚本（永不拼接用户输入） */
const VOLUME_SCRIPT = `\
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'

$volumes = Get-CimInstance Win32_Volume -ErrorAction Stop

$results = @()

foreach ($volume in $volumes) {
    $driveLetter = $null
    if ($volume.DriveLetter) {
        $driveLetter = ($volume.DriveLetter.TrimEnd(':').TrimEnd('\\') + ':')
    }

    $deviceID = $volume.DeviceID
    $fileSystem = $volume.FileSystem
    $label = $volume.Label

    $capacity = $null
    if ($null -ne $volume.Capacity -and $volume.Capacity -ge 0) {
        $capacity = $volume.Capacity
    }
    $freeSpace = $null
    if ($null -ne $volume.FreeSpace -and $volume.FreeSpace -ge 0) {
        $freeSpace = $volume.FreeSpace
    }

    $serial = $null
    if ($null -ne $volume.SerialNumber -and $volume.SerialNumber -is [uint32] -and $volume.SerialNumber -ne 0) {
        $serial = '{0:X4}-{1:X4}' -f ($volume.SerialNumber -shr 16), ($volume.SerialNumber -band 0xFFFF)
    }

    $bus = $null; $media = $null; $friendly = $null; $diskNum = $null; $partNum = $null

    if ($driveLetter) {
        try {
            $part = Get-Partition -DriveLetter $driveLetter[0] -ErrorAction Stop
            if ($part) {
                $partNum = $part.PartitionNumber
                $d = Get-Disk -Number $part.DiskNumber -ErrorAction Stop
                if ($d) {
                    $diskNum = $d.Number
                    $pd = Get-PhysicalDisk -DeviceId $d.Number -ErrorAction Stop
                    if ($pd) {
                        $bus = $pd.BusType
                        $media = $pd.MediaType
                        $friendly = $pd.FriendlyName
                    }
                }
            }
        } catch {
            # 物理磁盘查询失败：只让可选字段为 null，核心字段不受影响
        }
    }

    $results += @{
        DriveLetter    = $driveLetter
        DeviceID       = $deviceID
        SerialNumber   = $serial
        FileSystem     = $fileSystem
        Label          = $label
        Capacity       = $capacity
        FreeSpace      = $freeSpace
        BusType        = $bus
        MediaType      = $media
        FriendlyName   = $friendly
        DiskNumber     = $diskNum
        PartitionNumber = $partNum
    }
}

$results | ConvertTo-Json -Depth 10 -Compress
`

/** Get-Volume 固定脚本 (Storage 模块后备) */
const GET_VOLUME_SCRIPT = `\
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'

try {
    $volumes = Get-Volume -ErrorAction Stop
    $results = @()
    foreach ($vol in $volumes) {
        $dl = $null
        if ($vol.DriveLetter) { $dl = ($vol.DriveLetter.ToString().TrimEnd(':').TrimEnd('\\') + ':') }
        $results += @{
            DriveLetter    = $dl
            DeviceID       = $vol.UniqueId
            SerialNumber   = $null
            FileSystem     = $vol.FileSystem
            Label          = $vol.FileSystemLabel
            Capacity       = if ($null -ne $vol.Size -and $vol.Size -ge 0) { $vol.Size } else { $null }
            FreeSpace      = if ($null -ne $vol.SizeRemaining -and $vol.SizeRemaining -ge 0) { $vol.SizeRemaining } else { $null }
            BusType        = $null
            MediaType      = $null
            FriendlyName   = $null
            DiskNumber     = $null
            PartitionNumber = $null
        }
    }
    $results | ConvertTo-Json -Depth 5 -Compress
} catch {
    exit 1
}
`

/** DriveInfo 固定脚本 (逐个驱动器容错) */
const DRIVE_INFO_SCRIPT = `\
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'

$results = @()
$drives = [System.IO.DriveInfo]::GetDrives()
foreach ($drive in $drives) {
    $obj = @{
        DriveLetter = $null
        FileSystem  = $null
        Label       = $null
        Capacity    = $null
        FreeSpace   = $null
        IsReady     = $false
    }
    try {
        $dl = $null
        if ($drive.Name) { $dl = ($drive.Name.TrimEnd('\\').TrimEnd(':') + ':') }
        $obj.DriveLetter = $dl
        $obj.IsReady = $drive.IsReady
        if ($drive.IsReady) {
            try { $obj.FileSystem = $drive.DriveFormat } catch {}
            try { $obj.Capacity    = $drive.TotalSize } catch {}
            try { $obj.FreeSpace   = $drive.AvailableFreeSpace } catch {}
            try { $obj.Label       = $drive.VolumeLabel } catch {}
        }
    } catch {
        # 单个驱动器失败不导致全部失败
    }
    $results += $obj
}
$results | ConvertTo-Json -Depth 5 -Compress
`

/** 默认 stdout 最大字节数 */
const MAX_STDOUT_BYTES = 512 * 1024

/** 默认 stderr 最大字节数 */
const MAX_STDERR_BYTES = 64 * 1024

/** 默认执行超时毫秒 */
const TIMEOUT_MS = 15000

// ---------------------------------------------------------------------------
// 纯函数：盘符规范化
// ---------------------------------------------------------------------------

/**
 * 规范化盘符。
 * 输入可能来自 PowerShell (C:, C, C:\) 或 Node path.parse (E:\)。
 * 输出始终为 "X:" 格式（大写字母 + 冒号，无反斜杠）。
 * 不合法输入返回 null。
 *
 * @param {string|null|undefined} raw
 * @returns {string|null}
 */
function normalizeDriveLetter(raw) {
  if (typeof raw !== 'string') return null
  // 去除尾部反斜杠/斜杠，去除尾部多余的冒号，然后统一追加一个冒号
  const cleaned = raw.trim().replace(/[\\/]+$/, '').replace(/:+$/, '') + ':'
  if (!/^[A-Za-z]:$/.test(cleaned)) return null
  return cleaned.toUpperCase()
}

// ---------------------------------------------------------------------------
// 纯函数：数值字段校验
// ---------------------------------------------------------------------------

/**
 * 校验容量/空间类数值字段。
 * 0 是合法值；NaN/Infinity/null/undefined/负数/非数字 → null。
 *
 * @param {*} value
 * @returns {number|null}
 */
function sanitizeNumericField(value) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number') return null
  if (!Number.isFinite(value)) return null
  if (value < 0) return null
  return value
}

// ---------------------------------------------------------------------------
// 纯函数：GUID 提取
// ---------------------------------------------------------------------------

/**
 * 从 Win32_Volume DeviceID 中提取 36 位 GUID。
 * DeviceID 格式为 \\?\Volume{xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx}\
 *
 * @param {string|null} deviceId
 * @returns {string|null} 小写 GUID 字符串，不合法时返回 null
 */
function extractVolumeGuid(deviceId) {
  if (typeof deviceId !== 'string') return null
  const match = deviceId.match(/\{([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\}/)
  if (!match) return null
  return match[1].toLowerCase()
}

// ---------------------------------------------------------------------------
// 纯函数：日志脱敏
// ---------------------------------------------------------------------------

/**
 * 返回不含敏感字段的卷信息摘要，仅供调试。
 * 不输出 volumeId、volumeSerial、volumeLabel。
 *
 * @param {object} vol
 * @returns {object}
 */
function sanitizeVolumeForLog(vol) {
  return {
    driveLetter: vol.driveLetter,
    identitySource: vol.identitySource,
    identityReliable: vol.identityReliable,
    busType: vol.busType,
    fileSystem: vol.fileSystem,
    isReady: vol.isReady,
  }
}

// ---------------------------------------------------------------------------
// 纯函数：单条原始记录 → VolumeInfo
// ---------------------------------------------------------------------------

/**
 * @param {object} raw
 * @returns {object} VolumeInfo
 */
function toVolumeInfo(raw) {
  const driveLetter = normalizeDriveLetter(raw.DriveLetter)
  const volumeId = (typeof raw.DeviceID === 'string' && raw.DeviceID.length > 0)
    ? raw.DeviceID : null
  const volumeSerial = (typeof raw.SerialNumber === 'string' && raw.SerialNumber.length > 0)
    ? raw.SerialNumber : null
  const volumeLabel = (typeof raw.Label === 'string' && raw.Label.length > 0)
    ? raw.Label : null
  const fileSystem = (typeof raw.FileSystem === 'string' && raw.FileSystem.length > 0)
    ? raw.FileSystem : null
  const capacity = sanitizeNumericField(raw.Capacity)
  const freeSpace = sanitizeNumericField(raw.FreeSpace)
  const busType = (typeof raw.BusType === 'string' && raw.BusType.length > 0)
    ? raw.BusType : null
  const mediaType = (typeof raw.MediaType === 'string' && raw.MediaType.length > 0)
    ? raw.MediaType : null
  const friendlyName = (typeof raw.FriendlyName === 'string' && raw.FriendlyName.length > 0)
    ? raw.FriendlyName : null

  // stableId 规则
  let stableId = null
  let identitySource = 'none'
  let identityReliable = false

  const guid = extractVolumeGuid(volumeId)
  if (guid) {
    stableId = guid
    identitySource = 'volume-guid'
    identityReliable = true
  } else if (volumeSerial) {
    stableId = `volser:${volumeSerial}`.toLowerCase()
    identitySource = 'volume-serial'
    identityReliable = false
  }
  // 否则 stableId = null, identitySource = 'none', identityReliable = false

  const isReady = !!(driveLetter && fileSystem)

  // driveLetters: 主盘符 + 后续合并时可能追加的别名
  const driveLetters = driveLetter ? [driveLetter] : []

  return {
    driveLetter,
    driveLetters,
    volumeId,
    volumeSerial,
    volumeLabel,
    busType,
    mediaType,
    friendlyName,
    fileSystem,
    capacity,
    freeSpace,
    isReady,
    stableId,
    identitySource,
    identityReliable,
  }
}

// ---------------------------------------------------------------------------
// 纯函数：去重 & 合并
// ---------------------------------------------------------------------------

/**
 * 仅对 identitySource === 'volume-guid' 的记录按 stableId 去重。
 * volume-serial 和 none 的记录全部保留，不参与去重。
 *
 * GUID 重复时保留字段更完整的记录。
 *
 * @param {object[]} volumes
 * @returns {object[]}
 */
function deduplicateVolumes(volumes) {
  const seenGuids = new Map() // stableId → volumes 数组下标
  const result = []

  for (const vol of volumes) {
    if (vol.identitySource === 'volume-guid' && vol.stableId) {
      if (seenGuids.has(vol.stableId)) {
        // 与已存在记录合并
        const existingIdx = seenGuids.get(vol.stableId)
        mergeIntoMoreComplete(result[existingIdx], vol)
        continue
      }
      seenGuids.set(vol.stableId, result.length)
    }
    // identitySource !== 'volume-guid' → 全部保留
    result.push(vol)
  }

  return result
}

/**
 * 将 source 中 target 为 null/缺失的字段补入 target。
 * 特别注意 driveLetter：target.driveLetter 为 null 且 source.driveLetter 非空时补入。
 * 合并后重新计算 isReady。
 *
 * @param {object} target 会被原地修改
 * @param {object} source
 */
function mergeIntoMoreComplete(target, source) {
  // 补入 driveLetter
  if (target.driveLetter == null && source.driveLetter != null) {
    target.driveLetter = source.driveLetter
  }

  // 合并 driveLetters 数组
  if (source.driveLetters && source.driveLetters.length > 0) {
    const set = new Set(target.driveLetters || [])
    for (const dl of source.driveLetters) {
      set.add(dl)
    }
    target.driveLetters = Array.from(set).sort()
    // 主 driveLetter 始终设为排序后第一个
    if (target.driveLetters.length > 0) {
      target.driveLetter = target.driveLetters[0]
    }
  }

  // 补入 volumeId
  if (target.volumeId == null && source.volumeId != null) {
    target.volumeId = source.volumeId
  }

  // 补入其他可选字段
  for (const key of ['volumeSerial', 'volumeLabel', 'busType', 'mediaType',
                       'friendlyName', 'fileSystem', 'capacity', 'freeSpace']) {
    if (target[key] == null && source[key] != null) {
      target[key] = source[key]
    }
  }

  // 重新计算 isReady
  target.isReady = !!(target.driveLetter && target.fileSystem)
}

// ---------------------------------------------------------------------------
// 纯函数：解析 PowerShell 输出
// ---------------------------------------------------------------------------

/**
 * 解析 PowerShell 的 JSON 输出，返回 VolumeInfo 数组。
 * 所有解析错误通过抛出对象报告（code: 'PARSE_FAILED'），不输出原始内容到日志。
 *
 * @param {string|Buffer|null|undefined} rawOutput
 * @returns {object[]}
 * @throws {object} { code: 'PARSE_FAILED', message: string }
 */
function parsePowerShellVolumeOutput(rawOutput) {
  // 类型校验
  if (rawOutput == null) return []
  if (rawOutput === '') return []

  let text
  if (Buffer.isBuffer(rawOutput)) {
    text = rawOutput.toString('utf-8')
  } else if (typeof rawOutput === 'string') {
    text = rawOutput
  } else {
    throw Object.assign(new Error('卷枚举输出类型非法'), { code: 'PARSE_FAILED' })
  }

  text = text.trim()
  if (text === '') return []

  // 处理 UTF-8 BOM
  if (text.charCodeAt(0) === 0xFEFF) {
    text = text.slice(1)
  }

  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw Object.assign(new Error('卷枚举输出解析失败'), { code: 'PARSE_FAILED' })
  }

  if (parsed === null || parsed === undefined) return []

  // 单对象 → 数组；非对象/非数组 → 失败
  let items
  if (Array.isArray(parsed)) {
    items = parsed
  } else if (typeof parsed === 'object') {
    items = [parsed]
  } else {
    throw Object.assign(new Error('卷枚举输出格式非法'), { code: 'PARSE_FAILED' })
  }

  // 过滤掉完全无法解析的记录（连 DeviceID 和 DriveLetter 都没有的无效对象）
  const volumes = items
    .filter(item => item && typeof item === 'object')
    .map(item => toVolumeInfo(item))

  return deduplicateVolumes(volumes)
}

// ---------------------------------------------------------------------------
// 纯函数：parseMountvolOutput
// ---------------------------------------------------------------------------

/**
 * 解析 mountvol.exe 文本输出，不使用 JSON 解析器。
 * 采用按块解析：遇到新 Volume 头时 flush 前一个块，文件末尾 flush 最后一个块。
 * 两阶段识别 Volume 头：先用宽松正则判断是否为 Volume 行，再严格校验 GUID。
 * 非法 GUID 的块 currentGuid=null，盘符产出时 DeviceID=null。
 *
 * @param {string|null|undefined} text
 * @returns {object[]} 原始记录数组 [{ DeviceID, DriveLetter }]
 */
function parseMountvolOutput(text) {
  if (text == null || text === '') return []

  // strip BOM
  let raw = text
  if (raw.codePointAt && raw.codePointAt(0) === 0xFEFF) {
    raw = raw.slice(1)
  }

  const lines = raw.split(/\r?\n/)
  let currentGuid = null
  let currentDriveLetters = []
  let blockStarted = false
  const records = []

  function flushBlock() {
    if (!blockStarted) return
    blockStarted = false

    if (currentGuid !== null) {
      // 有合法 GUID 的块
      for (const dl of currentDriveLetters) {
        records.push({ DeviceID: '\\\\?\\Volume{' + currentGuid + '}\\', DriveLetter: dl })
      }
      if (currentDriveLetters.length === 0) {
        // 未挂载卷：有 GUID 无盘符
        records.push({ DeviceID: '\\\\?\\Volume{' + currentGuid + '}\\', DriveLetter: null })
      }
    } else {
      // 无合法 GUID 的块（格式错误的 Volume 头或解析异常）
      for (const dl of currentDriveLetters) {
        records.push({ DeviceID: null, DriveLetter: dl })
      }
      // 无 GUID 且无盘符：不产出
    }
    currentGuid = null
    currentDriveLetters = []
  }

  for (const rawLine of lines) {
    const raw = rawLine.replace(/\r$/, '')
    const trimmed = raw.trim()
    if (trimmed === '') continue

    // 宽松判断：这一行是不是 Volume 头（\\\\?\\Volume{...}\）
    const volumeHeaderMatch = trimmed.match(/^\\\\\?\\Volume\{([^}]*)\}\\?\s*$/)
    if (volumeHeaderMatch) {
      flushBlock()
      blockStarted = true
      const guidCandidate = volumeHeaderMatch[1]
      // 严格 36 位 GUID 正则
      const strictGuidMatch = guidCandidate.match(
        /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
      )
      if (strictGuidMatch) {
        currentGuid = strictGuidMatch[0].toLowerCase()
      } else {
        currentGuid = null
      }
      continue
    }

    // 盘符行：空白开头 + X:\ （使用 raw 保留行首空白）
    const driveMatch = raw.match(/^\s+([A-Za-z]):\\?\s*$/)
    if (driveMatch) {
      if (!blockStarted) { blockStarted = true }
      const dl = driveMatch[1].toUpperCase() + ':'
      if (!currentDriveLetters.includes(dl)) {
        currentDriveLetters.push(dl)
      }
      continue
    }

    // 目录挂载点：空白开头 + X:\path（不匹配纯 X:\ ）
    const mountMatch = raw.match(/^\s+[A-Za-z]:[\\/][^\s]+/)
    if (mountMatch) {
      if (!blockStarted) { blockStarted = true }
      continue
    }
  }

  // 文件末尾 flush 最后一块
  flushBlock()

  // 去重：相同 (DeviceID, DriveLetter) 只保留一个
  const seen = new Set()
  return records.filter(r => {
    const key = (r.DeviceID || '__NULL__') + '|' + (r.DriveLetter || '__NULL__')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ---------------------------------------------------------------------------
// Process Runner 工厂
// ---------------------------------------------------------------------------

/**
 * 创建通用子进程 Runner。
 * 所有路径统一通过 settle() 完成 Promise，保证只完成一次。
 * 正常成功不调用 kill，只有超时/输出超限/error 事件才终止进程。
 *
 * @param {object} opts
 * @param {string} opts.program
 * @param {string[]} opts.fixedArgs
 * @param {Function} [opts.spawnImpl]
 * @param {number} [opts.timeoutMs]
 * @param {number} [opts.maxStdoutBytes]
 * @param {number} [opts.maxStderrBytes]
 * @returns {Function} runProcess(): Promise<{success, stdout?, error?}>
 */
function createProcessRunner({
  program,
  fixedArgs,
  spawnImpl = spawn,
  timeoutMs = TIMEOUT_MS,
  maxStdoutBytes = MAX_STDOUT_BYTES,
  maxStderrBytes = MAX_STDERR_BYTES,
} = {}) {
  return function runProcess() {
    return new Promise((resolve) => {
      let settled = false
      const stdoutChunks = []
      let stdoutByteCount = 0
      let stderrByteCount = 0

      function terminate() {
        if (ps && !ps.killed) {
          try { ps.kill() } catch (_) {}
        }
      }

      function cleanup() {
        clearTimeout(timer)
        if (ps.stdout) { ps.stdout.removeAllListeners('data') }
        if (ps.stderr) { ps.stderr.removeAllListeners('data') }
        ps.removeAllListeners('close')
        if (ps.listenerCount('error') > 0) {
          ps.removeAllListeners('error')
          ps.on('error', () => {})
        }
      }

      function settle(result) {
        if (settled) return
        settled = true
        cleanup()
        resolve(result)
      }

      let ps
      try {
        ps = spawnImpl(program, fixedArgs, { windowsHide: true })
      } catch (err) {
        const code = (err && err.code === 'ENOENT') ? 'PROCESS_NOT_FOUND' : 'PROCESS_FAILED'
        resolve({ success: false, error: { code, message: `${program} 执行失败` } })
        return
      }

      const timer = setTimeout(() => {
        terminate()
        settle({ success: false, error: { code: 'TIMEOUT', message: `${program} 超时` } })
      }, timeoutMs)

      ps.stdout.on('data', (data) => {
        if (settled) return
        stdoutChunks.push(data)
        stdoutByteCount += Buffer.isBuffer(data) ? data.length : Buffer.byteLength(String(data), 'utf-8')
        if (stdoutByteCount > maxStdoutBytes) {
          terminate()
          settle({ success: false, error: { code: 'OUTPUT_TOO_LARGE', message: `${program} 输出过大` } })
        }
      })

      ps.stderr.on('data', (data) => {
        if (settled) return
        stderrByteCount += Buffer.isBuffer(data) ? data.length : Buffer.byteLength(String(data), 'utf-8')
        if (stderrByteCount > maxStderrBytes) {
          terminate()
          settle({ success: false, error: { code: 'OUTPUT_TOO_LARGE', message: `${program} 输出过大` } })
        }
      })

      ps.on('close', (code) => {
        if (settled) return
        if (code !== 0) {
          settle({ success: false, error: { code: 'PROCESS_FAILED', message: `${program} 失败 (退出码: ${code})` } })
          return
        }
        const stdout = Buffer.concat(stdoutChunks).toString('utf-8')
        settle({ success: true, stdout })
      })

      ps.on('error', (err) => {
        if (settled) return
        terminate()
        const code = (err && err.code === 'ENOENT') ? 'PROCESS_NOT_FOUND' : 'PROCESS_FAILED'
        settle({ success: false, error: { code, message: `${program} 执行失败` } })
      })
    })
  }
}

// 四个固定 runner 实例
const win32VolumeRunner = createProcessRunner({
  program: 'powershell',
  fixedArgs: ['-NoProfile', '-NonInteractive', '-Command', VOLUME_SCRIPT],
})

const getVolumeRunner = createProcessRunner({
  program: 'powershell',
  fixedArgs: ['-NoProfile', '-NonInteractive', '-Command', GET_VOLUME_SCRIPT],
})

const mountvolRunner = createProcessRunner({
  program: 'mountvol.exe',
  fixedArgs: [],
  timeoutMs: 10000,
  maxStdoutBytes: 64 * 1024,
  maxStderrBytes: 16 * 1024,
})

const driveInfoRunner = createProcessRunner({
  program: 'powershell',
  fixedArgs: ['-NoProfile', '-NonInteractive', '-Command', DRIVE_INFO_SCRIPT],
})

// ---------------------------------------------------------------------------
// 路径校验函数（生产共用：storage-resolver 和 storage-handlers 共用）
// ---------------------------------------------------------------------------

/**
 * 校验并规范化路径输入。
 * 返回 { valid: true, targetDrive: string } 或 { valid: false, error: {...} }。
 *
 * @param {*} filePath 用户输入
 * @param {object} pathApi 路径模块（默认 path.win32）
 * @returns {{ valid: true, targetDrive: string } | { valid: false, error: {code: string, message: string} }}
 */
function validateStoragePathInput(filePath, pathApi = path.win32) {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    return {
      valid: false,
      error: { code: 'INVALID_ARGUMENT', message: '路径必须是非空字符串' }
    }
  }

  // UNC 检查
  if (filePath.startsWith('\\\\') || filePath.startsWith('//')) {
    return {
      valid: false,
      error: { code: 'UNC_NOT_SUPPORTED', message: '不支持 UNC 网络路径' }
    }
  }

  // 绝对路径检查
  if (!pathApi.isAbsolute(filePath)) {
    return {
      valid: false,
      error: { code: 'NOT_ABSOLUTE_PATH', message: '仅支持绝对路径' }
    }
  }

  const root = pathApi.parse(filePath).root
  const targetDrive = normalizeDriveLetter(root)
  if (!targetDrive) {
    return {
      valid: false,
      error: { code: 'INVALID_ARGUMENT', message: '无法从路径提取盘符' }
    }
  }

  return { valid: true, targetDrive }
}

// ---------------------------------------------------------------------------
// 工厂函数
// ---------------------------------------------------------------------------

/**
 * 创建 storage-resolver 实例。支持注入 platform / commandRunner / pathApi。
 *
 * @param {object} [options]
 * @param {string} [options.platform=process.platform]
 * @param {Function} [options.commandRunner=runPowerShell]
 * @param {object} [options.pathApi=path.win32]
 * @param {number} [options.cacheTtlMs=0] Successful volume snapshot cache TTL.
 * @returns {{ listStorageVolumes: Function, listStorageVolumesFresh: Function, getStorageInfoForPath: Function, getStorageInfoForPathFresh: Function, invalidateStorageVolumeCache: Function }}
 */
function createStorageResolver({
  platform = process.platform,
  win32VolumeRunner: wvr = win32VolumeRunner,
  getVolumeRunner: gvr = getVolumeRunner,
  mountvolRunner: mr = mountvolRunner,
  driveInfoRunner: dir = driveInfoRunner,
  pathApi = path.win32,
  cacheTtlMs = 0,
} = {}) {

  const effectiveCacheTtlMs = Number.isFinite(cacheTtlMs) && cacheTtlMs > 0 ? cacheTtlMs : 0
  let volumeCache = null
  let inFlightVolumes = null
  let cacheGeneration = 0

  /**
   * 尝试运行 runner 并解析卷输出。任何失败都返回 null（触发降级）。
   */
  async function tryRunAndParse(runner) {
    let result
    try {
      result = await runner()
    } catch {
      return null
    }
    if (!result.success) return null
    try {
      return parsePowerShellVolumeOutput(result.stdout)
    } catch {
      return null
    }
  }

  /**
   * 三层降级枚举所有存储卷。
   * Layer 1: Win32_Volume  → Layer 2: Get-Volume  → Layer 3: mountvol + driveInfo 并行
   */
  async function enumerateStorageVolumes() {
    if (platform !== 'win32') {
      return { success: false, error: { code: 'UNSUPPORTED', message: '卷枚举仅支持 Windows' } }
    }

    // Layer 1: Win32_Volume
    const l1 = await tryRunAndParse(wvr)
    if (l1 !== null && l1.length > 0) return { success: true, data: l1 }

    // Layer 2: Get-Volume
    const l2 = await tryRunAndParse(gvr)
    if (l2 !== null && l2.length > 0) return { success: true, data: l2 }

    // Layer 3: mountvol + driveInfo 并行
    const [mountvolSettled, driveInfoSettled] = await Promise.allSettled([
      mr(),
      dir(),
    ])

    const mountvolOk = mountvolSettled.status === 'fulfilled'
      && mountvolSettled.value
      && mountvolSettled.value.success

    const driveInfoOk = driveInfoSettled.status === 'fulfilled'
      && driveInfoSettled.value
      && driveInfoSettled.value.success

    let mountvolRecords = []
    if (mountvolOk) {
      try {
        mountvolRecords = parseMountvolOutput(mountvolSettled.value.stdout)
      } catch {
        mountvolRecords = []
      }
    }

    let driveInfoRecords = []
    if (driveInfoOk) {
      try {
        driveInfoRecords = parsePowerShellVolumeOutput(driveInfoSettled.value.stdout)
      } catch {
        driveInfoRecords = []
      }
    }

    // 合并：mountvol 的 GUID 映射 + driveInfo 的文件系统属性
    if (mountvolRecords.length > 0 || driveInfoRecords.length > 0) {
      let merged
      if (mountvolRecords.length > 0) {
        merged = mergeMountvolWithDriveInfo(mountvolRecords, driveInfoRecords)
      } else {
        // 只有 driveInfo 数据，没有 mountvol GUID
        merged = driveInfoRecords
      }
      const volumes = deduplicateVolumes(merged)
      return { success: true, data: volumes }
    }

    return {
      success: false,
      error: { code: 'STORAGE_ENUMERATION_FAILED', message: '卷枚举失败' }
    }
  }

  /**
   * Cache only successful enumerations. Generation and promise identity
   * checks keep an invalidated request from repopulating the cache or
   * clearing a newer in-flight request.
   */
  function cloneVolumeResult(result) {
    if (!result || typeof result !== 'object') return result
    if (!result.success || !Array.isArray(result.data)) return { ...result }
    return {
      ...result,
      data: result.data.map(volume => {
        if (!volume || typeof volume !== 'object') return volume
        return {
          ...volume,
          driveLetters: Array.isArray(volume.driveLetters) ? [...volume.driveLetters] : volume.driveLetters,
        }
      }),
    }
  }

  async function listStorageVolumes() {
    if (effectiveCacheTtlMs <= 0) return enumerateStorageVolumes()

    const now = Date.now()
    if (volumeCache && volumeCache.expiresAt > now) {
      return cloneVolumeResult(volumeCache.result)
    }
    if (inFlightVolumes) return cloneVolumeResult(await inFlightVolumes)

    const requestGeneration = ++cacheGeneration
    const request = enumerateStorageVolumes()
    inFlightVolumes = request
    try {
      const result = await request
      if (requestGeneration === cacheGeneration && inFlightVolumes === request && result?.success && Array.isArray(result.data)) {
        volumeCache = {
          result: cloneVolumeResult(result),
          expiresAt: Date.now() + effectiveCacheTtlMs,
        }
      }
      return cloneVolumeResult(result)
    } finally {
      if (inFlightVolumes === request) inFlightVolumes = null
    }
  }

  async function listStorageVolumesFresh() {
    // A fresh request invalidates both a cached snapshot and any older request.
    // It deliberately starts a new enumeration instead of joining the in-flight
    // promise. Ordinary callers can join this newer request; only the
    // latest-started snapshot may refresh the cache.
    const requestGeneration = ++cacheGeneration
    volumeCache = null
    const request = enumerateStorageVolumes()
    inFlightVolumes = request
    try {
      const result = await request
      if (requestGeneration === cacheGeneration && inFlightVolumes === request && result?.success && Array.isArray(result.data) && effectiveCacheTtlMs > 0) {
        volumeCache = {
          result: cloneVolumeResult(result),
          expiresAt: Date.now() + effectiveCacheTtlMs,
        }
      }
      return cloneVolumeResult(result)
    } finally {
      if (inFlightVolumes === request) inFlightVolumes = null
    }
  }

  function invalidateStorageVolumeCache() {
    cacheGeneration += 1
    volumeCache = null
    inFlightVolumes = null
  }

  /**
   * 根据文件路径获取所属卷信息。
   * platform 检查提到最顶部：非 Windows 优先返回 UNSUPPORTED。
   */
  async function resolveStorageInfoForPath(filePath, listVolumes) {
    // platform 检查在最顶部
    if (platform !== 'win32') {
      return { success: false, error: { code: 'UNSUPPORTED', message: '卷解析仅支持 Windows' } }
    }

    const validation = validateStoragePathInput(filePath, pathApi)
    if (!validation.valid) {
      return { success: false, error: validation.error }
    }

    const volumesResult = await listVolumes()
    if (!volumesResult.success) return volumesResult

    const targetDrive = validation.targetDrive
    const matched = volumesResult.data.find(v =>
      v.driveLetters && v.driveLetters.some(dl => dl.toUpperCase() === targetDrive)
    )

    if (!matched) {
      return {
        success: false,
        error: { code: 'VOLUME_NOT_FOUND', message: `未找到盘符 ${targetDrive} 对应的卷` }
      }
    }

    return { success: true, data: { matchedVolume: matched, matchedBy: 'driveLetter' } }
  }

  async function getStorageInfoForPath(filePath) {
    return resolveStorageInfoForPath(filePath, listStorageVolumes)
  }

  async function getStorageInfoForPathFresh(filePath) {
    return resolveStorageInfoForPath(filePath, listStorageVolumesFresh)
  }

  return {
    listStorageVolumes,
    listStorageVolumesFresh,
    getStorageInfoForPath,
    getStorageInfoForPathFresh,
    invalidateStorageVolumeCache,
  }
}

/**
 * 将 mountvol 原始记录与 driveInfo Volum eInfo 按盘符合并。
 * mountvol 提供 GUID，driveInfo 提供 FileSystem/Label/Capacity/FreeSpace。
 */
function mergeMountvolWithDriveInfo(mountvolRecords, driveInfoRecords) {
  // 先将 mountvol 记录转为 Volum eInfo
  const result = mountvolRecords.map(mr => {
    const vi = toVolumeInfo({ DeviceID: mr.DeviceID, DriveLetter: mr.DriveLetter, SerialNumber: null, FileSystem: null, Label: null, Capacity: null, FreeSpace: null, BusType: null, MediaType: null, FriendlyName: null, DiskNumber: null, PartitionNumber: null })
    return vi
  })

  // 用 driveInfo 按 individual driveLetter 补充属性
  for (const di of driveInfoRecords) {
    if (di.driveLetter) {
      // 查找已包含该盘符的记录
      const target = result.find(r =>
        r.driveLetters && r.driveLetters.some(dl => dl.toUpperCase() === di.driveLetter.toUpperCase())
      )
      if (target) {
        // 补充驱动信息
        if (target.fileSystem == null && di.fileSystem != null) target.fileSystem = di.fileSystem
        if (target.volumeLabel == null && di.volumeLabel != null) target.volumeLabel = di.volumeLabel
        if (target.capacity == null && di.capacity != null) target.capacity = di.capacity
        if (target.freeSpace == null && di.freeSpace != null) target.freeSpace = di.freeSpace
        // 重新计算 isReady
        target.isReady = !!(target.driveLetter && target.fileSystem)
      }
    }
  }

  return result
}

// 默认生产实例
const defaultInstance = createStorageResolver({ cacheTtlMs: 15000 })

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

module.exports = {
  // 生产实例方法
  listStorageVolumes: defaultInstance.listStorageVolumes,
  listStorageVolumesFresh: defaultInstance.listStorageVolumesFresh,
  getStorageInfoForPath: defaultInstance.getStorageInfoForPath,
  getStorageInfoForPathFresh: defaultInstance.getStorageInfoForPathFresh,
  invalidateStorageVolumeCache: defaultInstance.invalidateStorageVolumeCache,

  // 工厂函数（测试注入）
  createStorageResolver,
  createProcessRunner,

  // 纯函数（测试）
  parsePowerShellVolumeOutput,
  parseMountvolOutput,
  normalizeDriveLetter,
  sanitizeVolumeForLog,
  validateStoragePathInput,

  // Runner 实例（可注入替换）
  win32VolumeRunner,
  getVolumeRunner,
  mountvolRunner,
  driveInfoRunner,
}
