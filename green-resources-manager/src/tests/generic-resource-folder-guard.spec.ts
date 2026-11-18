/**
 * GenericResourceView folder entry guard tests — 8 tests
 *
 * 测试真实生产模块 src/utils/genericResourceFolderAction.ts。
 * GenericResourceView.vue 的 case 'folder': 实际调用此函数。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockResolveResourceAvailability, mockCoordinatorRequestDialog } = vi.hoisted(() => ({
  mockResolveResourceAvailability: vi.fn(),
  mockCoordinatorRequestDialog: vi.fn(),
}))

vi.mock('../services/ResourceAvailabilityService', () => ({
  resolveResourceAvailability: mockResolveResourceAvailability,
}))
vi.mock('../services/InsertDriveDialogCoordinator', () => ({
  getInsertDriveDialogCoordinator: vi.fn(() => ({
    requestDialog: mockCoordinatorRequestDialog,
  })),
}))
vi.mock('../services/dialogRegistry', () => ({
  getInsertDriveDialog: vi.fn(() => null),
}))

import { executeResourceFolderAction } from '../utils/genericResourceFolderAction'

// ---------------------------------------------------------------------------
describe('genericResourceFolderAction (real production helper)', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockNotify: any
  let mockApi: Record<string, ReturnType<typeof vi.fn>>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let item: Record<string, any>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let getResourceFilePath: any

  beforeEach(() => {
    vi.clearAllMocks()
    mockResolveResourceAvailability.mockReset()
    mockCoordinatorRequestDialog.mockReset()
    mockCoordinatorRequestDialog.mockReturnValue({
      disposition: 'NEW',
      promise: Promise.resolve({ status: 'CANCELLED' as const }),
    })

    mockNotify = { toast: vi.fn() }
    mockApi = {
      openFileFolder: vi.fn().mockResolvedValue({ success: true }),
      openFolder: vi.fn().mockResolvedValue({ success: true }),
    }

    item = {
      resourcePath: { value: 'D:\\games\\game.exe' },
      resourceType: { value: 'game' },
      storageBinding: { value: null },
      name: { value: 'Test Game' },
      id: { value: 'g1' },
    }

    getResourceFilePath = vi.fn((itm: typeof item) => itm.resourcePath?.value || null)
  })

  // ---- Test 1: file available → openFileFolder called once ----
  it('1: file resource AVAILABLE → openFileFolder called once with resolvedPath', async () => {
    const resolved = 'X:\\resolved\\game.exe'
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: resolved })

    await executeResourceFolderAction(item, mockNotify, true, mockApi, getResourceFilePath)

    expect(mockApi.openFileFolder).toHaveBeenCalledTimes(1)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((mockApi.openFileFolder as any).mock.calls[0][0]).toBe(resolved)
  })

  // ---- Test 2: folder resource AVAILABLE → openFolder called once ----
  it('2: folder resource AVAILABLE → openFolder called once with resolvedPath', async () => {
    const resolved = 'X:\\anime\\series\\'
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: resolved })

    const folderItem = {
      ...item,
      folderPath: { value: 'D:\\anime\\series\\' },
      resourceType: { value: 'videoFolder' },
    }
    getResourceFilePath = vi.fn(() => null)

    await executeResourceFolderAction(folderItem, mockNotify, true, mockApi, getResourceFilePath)

    expect(mockApi.openFolder).toHaveBeenCalledTimes(1)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((mockApi.openFolder as any).mock.calls[0][0]).toBe(resolved)
  })

  // ---- Test 3: unavailable → both APIs 0 calls ----
  it('3: unavailable resource → both openFileFolder and openFolder 0 calls', async () => {
    mockResolveResourceAvailability.mockResolvedValue({
      success: false, error: { code: 'STORAGE_ENUMERATION_FAILED', message: 'fail' },
    })

    await executeResourceFolderAction(item, mockNotify, true, mockApi, getResourceFilePath)

    expect(mockApi.openFileFolder).not.toHaveBeenCalled()
    expect(mockApi.openFolder).not.toHaveBeenCalled()
  })

  // ---- Test 4: openFileFolder Promise rejection → error, no unhandled rejection ----
  it('4: openFileFolder rejects → error notification, no unhandled rejection', async () => {
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'D:\\ok.exe' })
    ;(mockApi.openFileFolder as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('EACCES'))

    await executeResourceFolderAction(item, mockNotify, true, mockApi, getResourceFilePath)

    expect(mockNotify.toast).toHaveBeenCalledWith('error', '打开失败', expect.any(String))
  })

  // ---- Test 5: openFolder Promise rejection → error ----
  it('5: openFolder rejects → error notification', async () => {
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'D:\\folder' })
    const folderItem = { ...item, folderPath: { value: 'D:\\folder' }, resourceType: { value: 'videoFolder' } }
    getResourceFilePath = vi.fn(() => null)
    ;(mockApi.openFolder as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('EPERM'))

    await executeResourceFolderAction(folderItem, mockNotify, true, mockApi, getResourceFilePath)

    expect(mockNotify.toast).toHaveBeenCalledWith('error', '打开失败', expect.any(String))
  })

  // ---- Test 6: openFileFolder {success:false} → error ----
  it('6: openFileFolder returns {success:false} → error notification', async () => {
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'D:\\ok.exe' })
    ;(mockApi.openFileFolder as ReturnType<typeof vi.fn>).mockResolvedValue({ success: false, error: 'NOT_FOUND' })

    await executeResourceFolderAction(item, mockNotify, true, mockApi, getResourceFilePath)

    expect(mockNotify.toast).toHaveBeenCalledWith('error', '打开失败', expect.any(String))
  })

  // ---- Test 7: openFolder {success:false} → error ----
  it('7: openFolder returns {success:false} → error notification', async () => {
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'D:\\folder' })
    const folderItem = { ...item, folderPath: { value: 'D:\\folder' }, resourceType: { value: 'videoFolder' } }
    getResourceFilePath = vi.fn(() => null)
    ;(mockApi.openFolder as ReturnType<typeof vi.fn>).mockResolvedValue({ success: false, error: 'ACCESS_DENIED' })

    await executeResourceFolderAction(folderItem, mockNotify, true, mockApi, getResourceFilePath)

    expect(mockNotify.toast).toHaveBeenCalledWith('error', '打开失败', expect.any(String))
  })

  // ---- Test 8: resolvedPath NOT written back, item unchanged ----
  it('8: resolvedPath not written back to item resourcePath', async () => {
    const originalPath = 'D:\\games\\game.exe'
    item.resourcePath.value = originalPath
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'AVAILABLE', resolvedPath: 'X:\\other\\game.exe',
    })

    await executeResourceFolderAction(item, mockNotify, true, mockApi, getResourceFilePath)

    expect(item.resourcePath.value).toBe(originalPath)
    expect(JSON.stringify(item)).not.toContain('X:\\\\other')
  })

  // ---- Test 9: missing path → error, no API ----
  it('9: missing path → error notification, no shell API call', async () => {
    getResourceFilePath = vi.fn(() => null)
    const noPathItem = { ...item, folderPath: { value: null } }

    await executeResourceFolderAction(noPathItem, mockNotify, true, mockApi, getResourceFilePath)

    expect(mockNotify.toast).toHaveBeenCalledWith('error', '打开失败', '未找到资源路径')
    expect(mockApi.openFileFolder).not.toHaveBeenCalled()
  })

  // ---- Test 10: not Electron → error ----
  it('10: not in Electron → error notification, no shell API call', async () => {
    await executeResourceFolderAction(item, mockNotify, false, null, getResourceFilePath)

    expect(mockNotify.toast).toHaveBeenCalledWith('error', '打开失败', '当前环境不支持')
    expect(mockApi.openFileFolder).not.toHaveBeenCalled()
  })
})
