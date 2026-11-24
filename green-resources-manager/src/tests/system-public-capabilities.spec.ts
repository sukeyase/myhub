// @vitest-environment node
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const filename = path.join(process.cwd(), 'electron/ipc/system-handlers.js')
const source = fs.readFileSync(filename, 'utf8')
const realRequire = createRequire(import.meta.url)
const externalUrlPolicy = realRequire('../../electron/utils/external-url-policy.js')
let temp: TempDir
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
const normalize = (value: unknown) => path.win32.normalize(String(value)).toLowerCase()

beforeEach(() => { temp = createTempDir() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); temp.cleanup() })

function fixture(options: Record<string, any> = {}) {
  const handlers = new Map<string, (...args: any[]) => any>()
  const metadata = new Map<string, unknown>()
  const calls: Array<{ command: string; args: string[]; settings: any; child: any }> = []
  const notifications: any[] = []
  const installed = new Set((options.installed || []).map(normalize))
  const defaultDirectory = options.defaultDirectory || path.join(temp.path, 'SaveData')
  const selectedDirectory = options.selectedDirectory || defaultDirectory
  let currentWindow = options.window || null
  class Notification extends EventEmitter {
    static isSupported() { return options.notificationsSupported !== false }
    values: unknown
    shown = false
    constructor(values: unknown) {
      super()
      if (options.notificationThrows) throw new Error('notification fixture failed')
      this.values = values
      notifications.push(this)
    }
    show() { this.shown = true }
  }
  const roots = {
    usesRedirectedStorage: () => options.redirected !== false,
    getTempDataRoot: () => options.temporaryRoot || null,
    getSaveDataDir: () => defaultDirectory,
  }
  const fsBoundary = {
    ...fs,
    existsSync(value: fs.PathLike) {
      const relative = path.relative(temp.path, String(value))
      if (!relative.startsWith('..') && !path.isAbsolute(relative)) return fs.existsSync(value)
      return installed.has(normalize(value))
    },
  }
  const spawn = (command: string, args: string[], settings: unknown) => {
    if (options.spawnThrows) throw new Error('spawn fixture failed')
    const child: any = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.stdout.setEncoding = child.stderr.setEncoding = () => {}
    child.kill = vi.fn(() => child.emit('close', null, 'SIGTERM'))
    calls.push({ command, args, settings, child })
    return child
  }
  const app = {
    getVersion: () => '0.1.0-fixture',
    getFileIcon: options.getFileIcon || vi.fn(async () => ({ isEmpty: () => true })),
  }
  const loaded = { exports: {} as any }
  runInNewContext(source, {
    module: loaded, exports: loaded.exports, Buffer, console,
    __dirname: path.dirname(filename),
    process: {
      platform: options.platform || 'win32', arch: 'x64', version: 'v24.15.0',
      versions: { electron: '45.3.3-fixture' }, env: options.env || {},
    },
    setTimeout, clearTimeout,
    require(name: string) {
      if (name === 'fs') return fsBoundary
      if (name === 'path') return path
      if (name === 'crypto') return { randomUUID: () => 'owned-operation-fixture' }
      if (name === 'child_process') return { spawn }
      if (name === 'electron') return { Notification }
      if (name === '../utils/ipc-gate') return {
        secureHandle(_ipc: unknown, channel: string, callback: (...args: any[]) => any, policy: unknown) {
          expect(handlers.has(channel)).toBe(false)
          handlers.set(channel, callback)
          metadata.set(channel, policy)
        },
      }
      if (name === '../services/resource-open-with') return { createResourceOpenWithService: () => ({}) }
      if (name === '../utils/external-url-policy') return externalUrlPolicy
      if (name === '../utils/round23-smoke-external-adapter') return { createRound23SmokeExternalAdapter: () => ({}) }
      if (name === '../utils/data-root') return roots
      if (name === '../database/sqlite') return { getSaveDataDirectory: () => selectedDirectory }
      throw new Error('Unexpected fixture dependency: ' + name)
    },
  }, { filename })
  loaded.exports.registerIpcHandlers({}, app, {
    getDiskType: options.getDiskType || (async (filePath: string) => ({ success: true, filePath })),
  }, options.shell || {}, () => currentWindow)
  return {
    handlers, metadata, calls, notifications, app,
    invoke: (channel: string, ...args: any[]) => handlers.get(channel)!(null, ...args),
    setWindow(value: any) { currentWindow = value },
    reply(value: unknown, code = 0) {
      const child = calls[calls.length - 1]!.child
      child.stdout.emit('data', typeof value === 'string' ? value : JSON.stringify(value))
      child.emit('close', code)
      return child
    },
  }
}

describe('registered system capabilities', () => {
  it('registers all capabilities and passwords while retaining opening roles and exact metadata', async () => {
    const f = fixture()
    for (const channel of ['get-app-version', 'get-system-info', 'list-logical-drives', 'get-disk-info', 'get-logical-drives-info', 'get-disk-type-by-path', 'show-notification', 'check-winrar-installed', 'get-file-icon', 'read-archive-passwords', 'write-archive-passwords']) {
      expect(f.handlers.get(channel)).toBeTypeOf('function')
    }
    expect(f.invoke('get-app-version')).toBe('0.1.0-fixture')
    expect(plain(f.invoke('get-system-info'))).toEqual({ platform: 'win32', arch: 'x64', version: 'v24.15.0', electronVersion: '45.3.3-fixture' })
    expect(plain(f.metadata.get('open-resource-with'))).toEqual({ allowedRoles: ['main', 'folder'] })
    expect(plain(f.metadata.get('get-resource-open-with-options'))).toEqual({ allowedRoles: ['main', 'folder'] })
    expect(plain(f.metadata.get('open-external'))).toEqual({ allowedRoles: ['main', 'folder', 'video'] })
  })

  it('uses the shared parsed HTTP(S) policy and retains the separate owned local-file path', async () => {
    const openExternal = vi.fn(async () => undefined)
    const openPath = vi.fn(async () => '')
    const f = fixture({ shell: { openExternal, openPath } })

    for (const url of ['https://owned.example.test/cover', 'http://owned.example.test/bookmark']) {
      expect(plain(await f.invoke('open-external', url))).toEqual({ success: true })
    }
    expect(openExternal.mock.calls).toEqual([
      ['https://owned.example.test/cover'],
      ['http://owned.example.test/bookmark'],
    ])

    expect(plain(await f.invoke('open-external', 'https://'))).toEqual({ success: false, error: '不支持的协议' })
    expect(openExternal).toHaveBeenCalledTimes(2)

    const ownedPath = temp.writeFile('owned-external-open.fixture', 'owned fixture')
    expect(plain(await f.invoke('open-external', ownedPath))).toEqual({ success: true })
    expect(openPath).toHaveBeenCalledExactlyOnceWith(ownedPath)
  })

  it('accepts scalar and array drive output and retains physical defaults and DeviceID zero', async () => {
    const f = fixture()
    let response = f.invoke('list-logical-drives')
    f.reply('"c"')
    expect(plain(await response)).toEqual({ success: true, drives: ['C:'] })
    response = f.invoke('list-logical-drives')
    f.reply(['c', 'D', { Root: 'e:\\' }, 'network-share'])
    expect(plain(await response)).toEqual({ success: true, drives: ['C:', 'D:', 'E:'] })
    response = f.invoke('get-disk-info')
    f.reply({ DeviceID: 0, Size: 3.5 * 1024 ** 3 })
    expect(plain(await response)).toEqual({ success: true, disks: [{ deviceId: 0, friendlyName: '未知磁盘', mediaType: 'Unknown', size: 3.5 * 1024 ** 3, busType: 'Unknown', sizeGB: 4 }] })
    for (const call of f.calls) {
      expect(call.settings).toMatchObject({ windowsHide: true, shell: false })
      expect(call.command).toBe('powershell.exe')
    }
  })

  it('keeps zero-used and zero-free drive capacities and rounds percentages', async () => {
    const f = fixture()
    const response = f.invoke('get-logical-drives-info')
    f.reply([{ DriveLetter: 'c', Used: 0, Free: 8 * 1024 ** 3 }, { DriveLetter: 'D', Used: 1024 ** 3, Free: 0, DeviceID: 0 }])
    expect(plain(await response)).toEqual({ success: true, drives: [
      { driveLetter: 'C:', usedBytes: 0, freeBytes: 8 * 1024 ** 3, totalBytes: 8 * 1024 ** 3, usedGB: 0, freeGB: 8, totalGB: 8, usagePercent: 0, mediaType: 'Unknown', friendlyName: '未知磁盘', busType: 'Unknown', deviceId: null },
      { driveLetter: 'D:', usedBytes: 1024 ** 3, freeBytes: 0, totalBytes: 1024 ** 3, usedGB: 1, freeGB: 0, totalGB: 1, usagePercent: 100, mediaType: 'Unknown', friendlyName: '未知磁盘', busType: 'Unknown', deviceId: 0 },
    ] })
  })

  it('settles an error once despite a late close and rejects malformed output or synchronous spawn failure', async () => {
    const f = fixture()
    let response = f.invoke('get-disk-info')
    f.calls[0].child.emit('error', new Error('owned process failure'))
    f.reply([])
    expect(plain(await response)).toEqual({ success: false, error: 'owned process failure' })
    response = f.invoke('get-disk-info')
    f.reply('malformed JSON')
    expect((await response).success).toBe(false)
    expect(plain(await fixture({ spawnThrows: true }).invoke('get-disk-info'))).toEqual({ success: false, error: 'spawn fixture failed' })
  })

  it('bounds a hung subprocess and kills only its child', async () => {
    vi.useFakeTimers()
    const f = fixture()
    const response = f.invoke('get-logical-drives-info')
    await vi.advanceTimersByTimeAsync(5000)
    expect(plain(await response)).toEqual({ success: false, error: '系统命令执行超时' })
    expect(f.calls[0].child.kill).toHaveBeenCalledOnce()
  })

  it('enforces Windows admission and catches asynchronous disk-type rejection', async () => {
    const f = fixture({ platform: 'linux', getDiskType: async () => { throw new Error('disk fixture rejected') } })
    for (const channel of ['list-logical-drives', 'get-disk-info', 'get-logical-drives-info', 'get-file-icon']) {
      expect(plain(await f.invoke(channel, 'C:\\owned.exe'))).toEqual({ success: false, error: '此功能仅在 Windows 系统上可用' })
    }
    expect(plain(await f.invoke('check-winrar-installed'))).toEqual({ success: false, installed: false, error: '此功能仅在 Windows 系统上可用' })
    expect(plain(await f.invoke('get-disk-type-by-path', 'owned'))).toEqual({ success: false, error: 'disk fixture rejected' })
    expect(f.calls).toHaveLength(0)
  })

  it('preserves WinRAR full-path and executable-basename results with registry precedence and absence', async () => {
    const standard = fixture({ installed: ['C:\\Program Files\\WinRAR\\WinRAR.exe'] })
    expect(plain(await standard.invoke('check-winrar-installed'))).toEqual({ success: true, installed: true, path: 'C:\\Program Files\\WinRAR\\WinRAR.exe', executable: 'WinRAR.exe' })
    const configured = fixture({ env: { ProgramFiles: 'D:\\Programs' }, installed: ['D:\\Programs\\WinRAR\\unrar.exe'] })
    expect(plain(await configured.invoke('check-winrar-installed'))).toEqual({ success: true, installed: true, path: 'D:\\Programs\\WinRAR\\unrar.exe', executable: 'unrar.exe' })
    const registered = fixture({ installed: ['E:\\Odd\\WinRAR.exe', 'E:\\Alternate\\unrar.exe'] })
    const found = registered.invoke('check-winrar-installed')
    const script = registered.calls[0].args[registered.calls[0].args.length - 1]!
    expect(script).toContain('Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\WinRAR')
    expect(script).toContain("'exe64', 'exe32'")
    expect(script.indexOf("'exe64', 'exe32'")).toBeLessThan(script.indexOf('App Paths'))
    registered.reply(['E:\\Odd\\WinRAR.exe', 'E:\\Alternate\\unrar.exe'])
    expect(plain(await found)).toEqual({ success: true, installed: true, path: 'E:\\Odd\\WinRAR.exe', executable: 'WinRAR.exe' })
    const absent = fixture()
    const missing = absent.invoke('check-winrar-installed')
    absent.reply([])
    expect(plain(await missing)).toEqual({ success: true, installed: false, path: null, executable: null })
  })

  it('uses native icon size mapping and safely quotes the bounded PowerShell fallback', async () => {
    const imagePath = temp.writeFile("O'Brien $(noop);`marker.exe", 'synthetic executable')
    const getFileIcon = vi.fn(async () => ({ isEmpty: () => false, toPNG: () => Buffer.from([1, 2, 3]) }))
    const native = fixture({ getFileIcon })
    expect(plain(await native.invoke('get-file-icon', imagePath, 16))).toEqual({ success: true, icon: 'data:image/png;base64,AQID' })
    await native.invoke('get-file-icon', imagePath, 32)
    expect(getFileIcon.mock.calls.map((call: any[]) => call[1].size)).toEqual(['small', 'normal'])
    const fallback = fixture()
    const response = fallback.invoke('get-file-icon', imagePath, 16)
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(fallback.calls).toHaveLength(1)
    expect(fallback.calls[0].args[fallback.calls[0].args.length - 1]).toContain("ExtractAssociatedIcon('" + imagePath.replace(/'/g, "''") + "')")
    fallback.reply('AQID')
    expect(plain(await response)).toEqual({ success: true, icon: 'data:image/png;base64,AQID' })
    expect((await native.invoke('get-file-icon', temp.writeFile('notes.txt', 'text'), 16)).success).toBe(false)
  })

  it('uses the shared icon and the captured live window for notifications without surfacing failures', async () => {
    const target = { isDestroyed: vi.fn(() => false), show: vi.fn(), focus: vi.fn() }
    const f = fixture({ window: target })
    expect(await f.invoke('show-notification', 'Fixture title', 'Fixture body')).toBeUndefined()
    expect(plain(f.notifications[0].values)).toEqual({ title: 'Fixture title', body: 'Fixture body', icon: path.join(process.cwd(), 'public/app-icon.png'), silent: false })
    expect(f.notifications[0].shown).toBe(true)
    f.setWindow({ show: () => { throw new Error('wrong captured window') } })
    f.notifications[0].emit('click')
    expect(target.show).toHaveBeenCalledOnce()
    expect(target.focus).toHaveBeenCalledOnce()
    target.isDestroyed.mockReturnValue(true)
    f.notifications[0].emit('click')
    expect(target.show).toHaveBeenCalledOnce()
    expect(await fixture({ notificationsSupported: false }).invoke('show-notification', 'x', 'y')).toBeUndefined()
    expect(await fixture({ notificationThrows: true }).invoke('show-notification', 'x', 'y')).toBeUndefined()
  })
})

describe('registered archive password files in synthetic storage', () => {
  it('does not create a directory on a missing-file no-create read, then creates the exact defaults once', async () => {
    const f = fixture()
    const filePath = path.join(temp.path, 'SaveData/passwords.txt')
    expect(plain(await f.invoke('read-archive-passwords', { createIfMissing: false }))).toEqual({ success: true, passwords: [], filePath, fileCreated: false })
    expect(fs.existsSync(path.dirname(filePath))).toBe(false)
    const defaults = ['123456', 'password', '1234', '12345', '12345678', '123456789', '1234567890', '000000', '888888', '666666']
    expect(plain(await f.invoke('read-archive-passwords'))).toEqual({ success: true, passwords: defaults, filePath, fileCreated: true })
    expect(fs.readFileSync(filePath, 'utf8')).toBe(defaults.join('\n') + '\n')
    expect((await f.invoke('read-archive-passwords')).fileCreated).toBe(false)
  })

  it('writes arrays and native UTF-8 byte inputs, normalizes reads, and reports filesystem errors', async () => {
    const f = fixture()
    const filePath = path.join(temp.path, 'SaveData/passwords.txt')
    expect(plain(await f.invoke('write-archive-passwords', [' alpha ', '', 'beta\r\n']))).toEqual({ success: true, filePath })
    expect((await f.invoke('read-archive-passwords')).passwords).toEqual(['alpha', 'beta'])
    expect((await f.invoke('write-archive-passwords', new Uint8Array([65, 10, 66]))).success).toBe(true)
    expect(fs.readFileSync(filePath)).toEqual(Buffer.from([65, 10, 66]))
    expect((await f.invoke('write-archive-passwords', {})).success).toBe(false)
    const blocker = temp.writeFile('blocked', 'kept')
    const blocked = fixture({ selectedDirectory: blocker })
    expect(plain(await blocked.invoke('read-archive-passwords'))).toEqual({ success: false, passwords: [], error: '无法读取密码列表' })
    expect((await blocked.invoke('write-archive-passwords', ['x'])).success).toBe(false)
    expect(fs.readFileSync(blocker, 'utf8')).toBe('kept')
  })

  it('uses redirected, temporary, configured custom, and malformed-settings fallback roots', async () => {
    const redirected = path.join(temp.path, 'redirected/SaveData')
    const f = fixture({ selectedDirectory: redirected })
    expect((await f.invoke('write-archive-passwords', ['redirected'])).filePath).toBe(path.join(redirected, 'passwords.txt'))
    const temporaryRoot = temp.mkdir('temporary')
    const temporary = fixture({ redirected: false, temporaryRoot })
    expect((await temporary.invoke('write-archive-passwords', ['temporary'])).filePath).toBe(path.join(temporaryRoot, 'SaveData/passwords.txt'))
    const customParent = temp.mkdir('custom parent')
    const settingsPath = 'default/SaveData/Settings/settings.json'
    temp.writeFile(settingsPath, JSON.stringify({ settings: { saveDataLocation: 'custom', saveDataPath: customParent } }))
    const configured = fixture({ redirected: false, defaultDirectory: path.join(temp.path, 'default/SaveData') })
    expect((await configured.invoke('write-archive-passwords', ['custom'])).filePath).toBe(path.join(customParent, 'SaveData/passwords.txt'))
    temp.writeFile(settingsPath, '{malformed')
    expect((await configured.invoke('write-archive-passwords', ['fallback'])).filePath).toBe(path.join(temp.path, 'default/SaveData/passwords.txt'))
  })
})
