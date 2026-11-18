/**
 * storage-handlers IPC 单元测试
 *
 * 使用 fake ipcMain + mock storageResolver 测试：
 * 1. channel 正确注册
 * 2. 参数校验在 handler 层执行（不调用 mock resolver）
 * 3. 服务异常转换为安全结构化错误（不暴露 stack/command/stderr/GUID）
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// -------------------------------------------------------------------------
// Fake ipcMain
// -------------------------------------------------------------------------
function createFakeIpcMain(): {
  ipcMain: { handle: ReturnType<typeof vi.fn> }
  handlers: Map<string, Function>
} {
  const handlers = new Map<string, Function>()
  const ipcMain = {
    handle: vi.fn((channel: string, handler: Function) => {
      handlers.set(channel, handler)
    }),
  }
  return { ipcMain, handlers }
}

// -------------------------------------------------------------------------
// Helper: 注入注册
// -------------------------------------------------------------------------
function registerWithMocks(mockResolver: {
  listStorageVolumes: ReturnType<typeof vi.fn>
  getStorageInfoForPath: ReturnType<typeof vi.fn>
}, opts: { isWin?: () => boolean } = {}) {
  const { ipcMain, handlers } = createFakeIpcMain()

  const { registerIpcHandlers } = require('../../electron/ipc/storage-handlers')
  registerIpcHandlers(ipcMain as any, {
    listVolumes: mockResolver.listStorageVolumes,
    getPathInfo: mockResolver.getStorageInfoForPath,
    // Resolver is mocked; exercise the Windows branch explicitly on any host.
    isWin: opts.isWin ?? (() => true),
  })

  return { ipcMain, handlers }
}

const GUID = '11111111-2222-3333-4444-555555555555'
const SUCCESS_VOLUMES = {
  success: true,
  data: [{
    driveLetter: 'C:',
    volumeId: `\\\\?\\Volume{${GUID}}\\`,
    volumeSerial: '1234-5678',
    volumeLabel: 'System',
    busType: 'NVMe',
    mediaType: 'SSD',
    friendlyName: 'Samsung SSD',
    fileSystem: 'NTFS',
    capacity: 500000000000,
    freeSpace: 200000000000,
    isReady: true,
    stableId: GUID,
    identitySource: 'volume-guid',
    identityReliable: true,
  }],
}

// =========================================================================
// Tests
// =========================================================================
describe('storage-handlers IPC', () => {
  let mockResolver: {
    listStorageVolumes: ReturnType<typeof vi.fn>
    getStorageInfoForPath: ReturnType<typeof vi.fn>
  }
  let handlers: Map<string, Function>
  let trustedWc: { id: number }
  const validEvent = () => ({ sender: trustedWc, senderFrame: { parent: null, url: 'http://localhost:5173/' } })

  beforeEach(() => {
    // Round 5B-Fix 2：登记受信 sender + dev 应用入口（统一 IPC 门要求）
    const { clearTrustedWebContents, registerTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
    const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
    clearTrustedWebContents()
    trustedWc = { id: 70002 }
    registerTrustedWebContents(trustedWc as never, 'main')
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })

    mockResolver = {
      listStorageVolumes: vi.fn().mockResolvedValue(SUCCESS_VOLUMES),
      getStorageInfoForPath: vi.fn().mockResolvedValue({
        success: true,
        data: { matchedVolume: SUCCESS_VOLUMES.data[0], matchedBy: 'driveLetter' },
      }),
    }
    const ctx = registerWithMocks(mockResolver)
    handlers = ctx.handlers
  })

  // -- channel 注册 --
  it('list-storage-volumes channel 已注册', () => {
    expect(handlers.has('list-storage-volumes')).toBe(true)
  })

  it('get-storage-info-for-path channel 已注册', () => {
    expect(handlers.has('get-storage-info-for-path')).toBe(true)
  })

  // -- list handler 调用服务 --
  it('list handler 调用 mockResolver.listStorageVolumes', async () => {
    const handler = handlers.get('list-storage-volumes')!
    await handler(validEvent())
    expect(mockResolver.listStorageVolumes).toHaveBeenCalledTimes(1)
  })

  it('list handler 透传返回值', async () => {
    const handler = handlers.get('list-storage-volumes')!
    const result = await handler(validEvent())
    expect(result).toEqual(SUCCESS_VOLUMES)
  })

  // -- path handler 参数传递 --
  it('path handler 传入 "E:\\test" → mock 收到 "E:\\test"', async () => {
    const handler = handlers.get('get-storage-info-for-path')!
    await handler(validEvent(), 'E:\\test')
    expect(mockResolver.getStorageInfoForPath).toHaveBeenCalledWith('E:\\test')
  })

  // -- 非法参数被 handler 拒绝（不调用 mock）--
  it('空字符串拒绝，mock 不被调用', async () => {
    const handler = handlers.get('get-storage-info-for-path')!
    const result = await handler(validEvent(), '')
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('INVALID_ARGUMENT')
    expect(mockResolver.getStorageInfoForPath).not.toHaveBeenCalled()
  })

  it('数字拒绝，mock 不被调用', async () => {
    const handler = handlers.get('get-storage-info-for-path')!
    const result = await handler(validEvent(), 123)
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('INVALID_ARGUMENT')
    expect(mockResolver.getStorageInfoForPath).not.toHaveBeenCalled()
  })

  it('数组拒绝', async () => {
    const handler = handlers.get('get-storage-info-for-path')!
    const result = await handler(validEvent(), [])
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('INVALID_ARGUMENT')
    expect(mockResolver.getStorageInfoForPath).not.toHaveBeenCalled()
  })

  it('对象拒绝', async () => {
    const handler = handlers.get('get-storage-info-for-path')!
    const result = await handler(validEvent(), { path: 'C:\\' })
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('INVALID_ARGUMENT')
    expect(mockResolver.getStorageInfoForPath).not.toHaveBeenCalled()
  })

  it('null 拒绝', async () => {
    const handler = handlers.get('get-storage-info-for-path')!
    const result = await handler(validEvent(), null)
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('INVALID_ARGUMENT')
    expect(mockResolver.getStorageInfoForPath).not.toHaveBeenCalled()
  })

  it('undefined 拒绝', async () => {
    const handler = handlers.get('get-storage-info-for-path')!
    const result = await handler(validEvent(), undefined)
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('INVALID_ARGUMENT')
    expect(mockResolver.getStorageInfoForPath).not.toHaveBeenCalled()
  })

  it('相对路径拒绝', async () => {
    const handler = handlers.get('get-storage-info-for-path')!
    const result = await handler(validEvent(), 'relative\\path')
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('NOT_ABSOLUTE_PATH')
    expect(mockResolver.getStorageInfoForPath).not.toHaveBeenCalled()
  })

  // -- 服务异常转换为安全错误 --
  it('resolver 抛出异常 → 结构化失败，不含 stack', async () => {
    mockResolver.listStorageVolumes.mockRejectedValue(new Error('BOOM'))

    const handler = handlers.get('list-storage-volumes')!
    const result = await handler(validEvent())

    expect(result.success).toBe(false)
    expect(result.error.code).toBe('STORAGE_ENUMERATION_FAILED')
    const json = JSON.stringify(result)
    expect(json).not.toContain('BOOM')
    expect(json).not.toContain('stack')
  })

  it('resolver 抛出异常 → 不含 stderr/GUID/命令', async () => {
    const err: any = new Error('fail')
    err.volumeId = `\\\\?\\Volume{${GUID}}\\`
    err.command = 'powershell -Command ...'
    err.stderr = 'Access Denied'
    mockResolver.getStorageInfoForPath.mockRejectedValue(err)

    const handler = handlers.get('get-storage-info-for-path')!
    const result = await handler(validEvent(), 'C:\\test')

    expect(result.success).toBe(false)
    const json = JSON.stringify(result)
    expect(json).not.toContain('volume')
    expect(json).not.toContain(GUID)
    expect(json).not.toContain('powershell')
    expect(json).not.toContain('Access Denied')
    expect(json).not.toContain('stderr')
  })

  // -- 非 Windows 优先返回 UNSUPPORTED --
  describe('非 Windows IPC', () => {
    it('I15: 非 Windows list handler → UNSUPPORTED, resolver 未调用', async () => {
      const mock = {
        listStorageVolumes: vi.fn(),
        getStorageInfoForPath: vi.fn(),
      }
      const { handlers } = registerWithMocks(mock, { isWin: () => false })

      const handler = handlers.get('list-storage-volumes')!
      const result = await handler(validEvent())
      expect(result.success).toBe(false)
      expect(result.error.code).toBe('UNSUPPORTED')
      expect(mock.listStorageVolumes).not.toHaveBeenCalled()
    })

    it('I16: 非 Windows path handler(合法路径) → UNSUPPORTED', async () => {
      const mock = { listStorageVolumes: vi.fn(), getStorageInfoForPath: vi.fn() }
      const { handlers } = registerWithMocks(mock, { isWin: () => false })

      const handler = handlers.get('get-storage-info-for-path')!
      const result = await handler(validEvent(), 'C:\\Windows')
      expect(result.error.code).toBe('UNSUPPORTED')
      expect(mock.getStorageInfoForPath).not.toHaveBeenCalled()
    })

    it('I17: 非 Windows path handler(空) → UNSUPPORTED', async () => {
      const mock = { listStorageVolumes: vi.fn(), getStorageInfoForPath: vi.fn() }
      const { handlers } = registerWithMocks(mock, { isWin: () => false })

      const handler = handlers.get('get-storage-info-for-path')!
      const result = await handler(validEvent(), '')
      expect(result.error.code).toBe('UNSUPPORTED')
      expect(mock.getStorageInfoForPath).not.toHaveBeenCalled()
    })

    it('I18: 非 Windows path handler(123) → UNSUPPORTED', async () => {
      const mock = { listStorageVolumes: vi.fn(), getStorageInfoForPath: vi.fn() }
      const { handlers } = registerWithMocks(mock, { isWin: () => false })

      const handler = handlers.get('get-storage-info-for-path')!
      const result = await handler(validEvent(), 123)
      expect(result.error.code).toBe('UNSUPPORTED')
      expect(mock.getStorageInfoForPath).not.toHaveBeenCalled()
    })

    it('I19: 非 Windows path handler(相对路径) → UNSUPPORTED', async () => {
      const mock = { listStorageVolumes: vi.fn(), getStorageInfoForPath: vi.fn() }
      const { handlers } = registerWithMocks(mock, { isWin: () => false })

      const handler = handlers.get('get-storage-info-for-path')!
      const result = await handler(validEvent(), 'relative\\path')
      expect(result.error.code).toBe('UNSUPPORTED')
      expect(mock.getStorageInfoForPath).not.toHaveBeenCalled()
    })

    it('I20: 非 Windows path handler(UNC) → UNSUPPORTED', async () => {
      const mock = { listStorageVolumes: vi.fn(), getStorageInfoForPath: vi.fn() }
      const { handlers } = registerWithMocks(mock, { isWin: () => false })

      const handler = handlers.get('get-storage-info-for-path')!
      const result = await handler(validEvent(), '\\\\server\\share')
      expect(result.error.code).toBe('UNSUPPORTED')
      expect(mock.getStorageInfoForPath).not.toHaveBeenCalled()
    })
  })
})
