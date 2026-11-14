import { readFileSync } from 'node:fs'
import { win32 } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

type ChildResult = { output?: string; error?: Error & { code?: string | number } }
type ExecOptions = { shell: boolean; windowsHide: boolean; encoding: string; env: Record<string, string> }
type Facade = {
  getActiveWindowPID(): Promise<number>
  getWindowSourceOwners(ids: string[]): Promise<{ owners: Map<string, number>; foregroundSourceId: string | null }>
  getWindowTitleByPID(pid: string | number): Promise<string | null>
  getAllWindowTitlesByPID(pid: string | number): Promise<string[]>
  getParentProcessID(pid: string | number): Promise<number>
  minimizeWindowByPID(pid: string | number): Promise<boolean>
  getDiskType(filePath: string): Promise<unknown>
}

function loadFacade(results: ChildResult[], platform = 'win32') {
  const execFile = vi.fn((_file: string, _args: string[], _options: ExecOptions, done: (error: Error | null, output: string) => void) => {
    const result = results.shift()
    if (!result) throw new Error('Unexpected child process')
    done(result.error ?? null, result.output ?? '')
  })
  const module = { exports: {} }
  const source = readFileSync('electron/utils/windows-utils.js', 'utf8')
  runInNewContext(source, {
    Buffer,
    module,
    process: { platform, env: { SystemRoot: 'C:\\Windows' } },
    require(name: string) {
      if (name === 'child_process') return { execFile }
      if (name === 'path') return { win32 }
      throw new Error('Unexpected dependency: ' + name)
    },
  })
  return { facade: module.exports as Facade, execFile }
}

describe('Windows utility command transport', () => {
  it('uses fixed Unicode scripts and passes process IDs separately', async () => {
    const { facade, execFile } = loadFacade([
      { output: '0\r\n' },
      { output: '  藏宝箱 – ゲーム  \r\n' },
      { output: '  藏宝箱 – ゲーム  \r\n' },
      { output: '321\r\n' },
      { output: '2\r\n' },
    ])

    await expect(facade.getActiveWindowPID()).resolves.toBe(0)
    await expect(facade.getWindowTitleByPID('421')).resolves.toBe('藏宝箱 – ゲーム')
    await expect(facade.getAllWindowTitlesByPID(422)).resolves.toEqual(['藏宝箱 – ゲーム'])
    await expect(facade.getParentProcessID(423)).resolves.toBe(321)
    await expect(facade.minimizeWindowByPID(424)).resolves.toBe(true)

    const commands = execFile.mock.calls.map(([file, args, options], index) => {
      expect(file).toBe('powershell.exe')
      expect(args.slice(0, -1)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand'])
      expect(options).toMatchObject({ shell: false, windowsHide: true, encoding: 'utf8' })
      expect(options.env.MYHUB_WINDOW_TARGET_PID).toBe(index === 0 ? undefined : String(420 + index))
      const command = Buffer.from(args[args.length - 1], 'base64').toString('utf16le')
      expect(command).toContain('OutputEncoding')
      expect(command).not.toMatch(/\b42[1-4]\b/)
      return command
    })
    expect(commands[1]).toBe(commands[2])
    expect(commands[1]).toContain('MainWindowTitle')
    expect(commands[4]).toContain('ShowWindowAsync')
  })

  it('keeps missing process results and declines unexpected input before spawning', async () => {
    const { facade, execFile } = loadFacade([
      {},
      { output: ' \r\n' },
      {},
      { output: '0\r\n' },
      { error: Object.assign(new Error('native failure'), { code: 'ENOENT' }) },
    ])

    await expect(facade.getWindowTitleByPID(421)).resolves.toBeNull()
    await expect(facade.getAllWindowTitlesByPID(421)).resolves.toEqual([])
    await expect(facade.getParentProcessID(421)).rejects.toThrow('无法解析父进程 PID')
    await expect(facade.minimizeWindowByPID(421)).resolves.toBe(false)
    await expect(facade.minimizeWindowByPID(421)).rejects.toThrow('native failure')

    await expect(facade.getAllWindowTitlesByPID('421; Write-Output test')).resolves.toEqual([])
    await expect(facade.minimizeWindowByPID(-1)).resolves.toBe(false)
    await expect(facade.getParentProcessID(12.5)).rejects.toThrow('无法解析父进程 PID')
    await expect(facade.getDiskType('\\\\host\\share\\folder')).resolves.toEqual({
      success: false, error: '无法从路径提取盘符',
    })
    expect(execFile).toHaveBeenCalledTimes(5)
  })

  it('maps desktop source IDs to visible HWND owners in one native snapshot', async () => {
    const { facade, execFile } = loadFacade([
      { output: 'foreground=12\r\n12=421\r\n13=422\r\n-2=423\r\ninvalid\r\n14=0\r\n' },
    ])

    const capture = await facade.getWindowSourceOwners([
      'window:12:0', 'window:13:0', 'window:18446744073709551614:0', 'window:14:0', 'screen:12:0',
    ])
    expect(capture.foregroundSourceId).toBe('window:12:0')
    expect([...capture.owners.entries()]).toEqual([
      ['window:12:0', 421], ['window:13:0', 422], ['window:18446744073709551614:0', 423],
    ])

    expect(execFile).toHaveBeenCalledTimes(1)
    const [, args] = execFile.mock.calls[0]
    expect(Buffer.from(args[args.length - 1], 'base64').toString('utf16le')).toContain('VisibleWindowOwners()')
  })


  it('maps diagnostics using only the drive letter and keeps non-Windows results', async () => {
    const { facade, execFile } = loadFacade([
      { output: '{"DeviceID":"0","Size":536870912000,"FriendlyName":"测试磁盘","MediaType":"SSD","BusType":"NVMe"}' },
      {},
    ])

    await expect(facade.getDiskType("E:\\a'b&c")).resolves.toEqual({
      success: true, driveLetter: 'E:', friendlyName: '测试磁盘', mediaType: 'SSD',
      deviceId: '0', size: 536870912000, sizeGB: 500, busType: 'NVMe',
    })
    expect(execFile.mock.calls[0][2].env.MYHUB_WINDOW_DRIVE).toBe('E')
    await expect(facade.getDiskType('Z:\\')).resolves.toMatchObject({ success: false })

    const linux = loadFacade([], 'linux')
    await expect(linux.facade.getActiveWindowPID()).rejects.toThrow('仅支持 Windows 平台')
    await expect(linux.facade.getDiskType('E:\\')).resolves.toEqual({
      success: false, error: '仅支持 Windows 平台',
    })
    expect(linux.execFile).not.toHaveBeenCalled()
  })
})
