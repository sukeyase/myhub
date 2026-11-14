'use strict'

const { execFile } = require('child_process')
const { win32: windowsPath } = require('path')

const WINDOWS_ONLY = '仅支持 Windows 平台'
const DISK_UNAVAILABLE = '无法获取磁盘类型，可能需要管理员权限或该盘符不存在'
const MAX_PROCESS_ID = 0x7fffffff

const WINDOW_API = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class MyHubWindowApi
{
    private const int Minimize = 6;

    private delegate bool WindowVisitor(IntPtr window, IntPtr parameter);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint owner);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(WindowVisitor visitor, IntPtr parameter);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr window, int command);

    public static uint ForegroundProcessId()
    {
        IntPtr foreground = GetForegroundWindow();
        if (foreground == IntPtr.Zero) return 0;

        uint owner;
        return GetWindowThreadProcessId(foreground, out owner) == 0 ? 0 : owner;
    }

    public static string[] VisibleWindowOwners()
    {
        var entries = new System.Collections.Generic.List<string>();
        entries.Add("foreground=" + GetForegroundWindow().ToInt64().ToString(
            System.Globalization.CultureInfo.InvariantCulture));
        EnumWindows(delegate(IntPtr window, IntPtr parameter) {
            uint owner;
            if (IsWindowVisible(window) && GetWindowThreadProcessId(window, out owner) != 0) {
                entries.Add(window.ToInt64().ToString(System.Globalization.CultureInfo.InvariantCulture)
                    + "=" + owner.ToString(System.Globalization.CultureInfo.InvariantCulture));
            }
            return true;
        }, IntPtr.Zero);
        return entries.ToArray();
    }

    public static int RequestMinimize(uint processId)
    {
        int requests = 0;
        EnumWindows(delegate(IntPtr window, IntPtr parameter) {
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            if (owner == processId && IsWindowVisible(window) && ShowWindowAsync(window, Minimize)) {
                requests++;
            }
            return true;
        }, IntPtr.Zero);
        return requests;
    }
}
'@
`

function encodeScript(body) {
  const header = '$ErrorActionPreference = "Stop"\n[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)'
  return Buffer.from(`${header}\n${body}`, 'utf16le').toString('base64')
}

const scripts = {
  foreground: encodeScript(`${WINDOW_API}\n[Console]::WriteLine([MyHubWindowApi]::ForegroundProcessId())`),
  windowOwners: encodeScript(`${WINDOW_API}\n[MyHubWindowApi]::VisibleWindowOwners()`),
  title: encodeScript(`
$target = Get-Process -Id ([int]$env:MYHUB_WINDOW_TARGET_PID) -ErrorAction SilentlyContinue
if ($target) { [Console]::WriteLine($target.MainWindowTitle) }
`),
  parent: encodeScript(`
$targetId = [int]$env:MYHUB_WINDOW_TARGET_PID
$target = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $targetId"
if ($target) { [Console]::WriteLine($target.ParentProcessId) }
`),
  minimize: encodeScript(`${WINDOW_API}\n[Console]::WriteLine([MyHubWindowApi]::RequestMinimize([uint32]$env:MYHUB_WINDOW_TARGET_PID))`),
  disk: encodeScript(`
$partition = Get-Partition -DriveLetter ([char]$env:MYHUB_WINDOW_DRIVE) -ErrorAction SilentlyContinue | Select-Object -First 1
if (!$partition) { return }

$physical = Get-PhysicalDisk -DeviceNumber ([string]$partition.DiskNumber) -ErrorAction SilentlyContinue | Select-Object -First 1
if (!$physical) { return }

$details = @{
    MediaType = [string]$physical.MediaType
    FriendlyName = [string]$physical.FriendlyName
    DeviceID = [string]$physical.DeviceID
    Size = [uint64]$physical.Size
    BusType = [string]$physical.BusType
}
[Console]::WriteLine(($details | ConvertTo-Json -Compress))
`),
}

function isWindows() {
  return process.platform === 'win32'
}

function requireWindows() {
  if (!isWindows()) throw new Error(WINDOWS_ONLY)
}

function runPowerShell(script, env = {}) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', script], {
      shell: false,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 10000,
      env: { ...process.env, ...env },
    }, (error, stdout) => {
      const output = stdout.trim()
      if (error) {
        reject(Object.assign(error, { output }))
      } else {
        resolve(output)
      }
    })
  })
}

function processId(value) {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value)
  return Number.isInteger(value) && value > 0 && value <= MAX_PROCESS_ID ? value : null
}

function readCounter(output, message) {
  if (!/^\d+$/.test(output)) throw new Error(message)
  return Number(output)
}

async function getActiveWindowPID() {
  requireWindows()
  return readCounter(await runPowerShell(scripts.foreground), '无法解析 PID')
}

function captureSourceHandle(sourceId) {
  const match = /^window:(-?\d+):\d+$/.exec(sourceId)
  return match ? BigInt.asIntN(64, BigInt(match[1])).toString() : null
}

async function getWindowSourceOwners(sourceIds) {
  requireWindows()
  const output = await runPowerShell(scripts.windowOwners)
  const byHandle = new Map()
  let foregroundHandle = null
  for (const line of output.split(/\r?\n/)) {
    const parts = /^(foreground|-?\d+)=(-?\d+)$/.exec(line)
    if (!parts) continue
    const [, handle, value] = parts
    if (handle === 'foreground') foregroundHandle = value
    else {
      const pid = processId(value)
      if (pid !== null) byHandle.set(handle, pid)
    }
  }

  const owners = new Map()
  let foregroundSourceId = null
  for (const sourceId of sourceIds) {
    const handle = captureSourceHandle(sourceId)
    if (handle === null || !byHandle.has(handle)) continue
    owners.set(sourceId, byHandle.get(handle))
    if (handle === foregroundHandle) foregroundSourceId = sourceId
  }
  return { owners, foregroundSourceId }
}

async function getWindowTitleByPID(pid) {
  requireWindows()
  const target = processId(pid)
  if (target === null) return null

  try {
    return (await runPowerShell(scripts.title, { MYHUB_WINDOW_TARGET_PID: String(target) })) || null
  } catch (error) {
    if (error.code === 1 || error.output === '') return null
    throw error
  }
}

async function getAllWindowTitlesByPID(pid) {
  // The compatibility API exposes the main window title as a list.
  const title = await getWindowTitleByPID(pid)
  return title ? title.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : []
}

async function getParentProcessID(pid) {
  requireWindows()
  const target = processId(pid)
  const invalid = '无法解析父进程 PID'
  if (target === null) throw new Error(invalid)
  const output = await runPowerShell(scripts.parent, { MYHUB_WINDOW_TARGET_PID: String(target) })
  return readCounter(output, invalid)
}

async function minimizeWindowByPID(pid) {
  requireWindows()
  const target = processId(pid)
  if (target === null) return false

  try {
    const output = await runPowerShell(scripts.minimize, { MYHUB_WINDOW_TARGET_PID: String(target) })
    return /^\d+$/.test(output) && Number(output) > 0
  } catch (error) {
    if (error.code === 1) return false
    throw error
  }
}

async function getDiskType(filePath) {
  if (!isWindows()) return { success: false, error: WINDOWS_ONLY }
  const root = typeof filePath === 'string' ? windowsPath.parse(filePath).root : ''
  const drive = /^([a-z]):[\\/]?$/i.exec(root)
  if (!drive) return { success: false, error: '无法从路径提取盘符' }

  let output
  try {
    output = await runPowerShell(scripts.disk, { MYHUB_WINDOW_DRIVE: drive[1] })
  } catch {
    return { success: false, error: DISK_UNAVAILABLE }
  }
  if (!output) return { success: false, error: DISK_UNAVAILABLE }

  let disk
  try {
    disk = JSON.parse(output)
  } catch (error) {
    return { success: false, error: '解析磁盘类型失败: ' + error.message }
  }
  if (!disk?.MediaType && !disk?.DeviceID) {
    return { success: false, error: '无法获取磁盘类型信息' }
  }

  const size = disk.Size || 0
  return {
    success: true,
    driveLetter: drive[1] + ':',
    mediaType: disk.MediaType || 'Unknown',
    friendlyName: disk.FriendlyName || '未知磁盘',
    deviceId: disk.DeviceID,
    size,
    sizeGB: Math.round(size / (1024 ** 3)),
    busType: disk.BusType || 'Unknown',
  }
}

module.exports = {
  isWindows,
  getActiveWindowPID,
  getWindowSourceOwners,
  getWindowTitleByPID,
  getAllWindowTitlesByPID,
  getParentProcessID,
  minimizeWindowByPID,
  getDiskType,
}
