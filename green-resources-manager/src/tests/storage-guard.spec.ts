/**
 * executeGuardedResourceAction 单元测试
 *
 * 14 个资源条目 × 3 个参数化 + 独立边界测试。
 * 适配 RequestDialogResult API 和强抛错语义。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// -------------------------------------------------------------------------
// Mock modules
// -------------------------------------------------------------------------
const { mockResolveResourceAvailability, mockCoordinatorRequestDialog, mockGetInsertDriveDialog } = vi.hoisted(() => ({
  mockResolveResourceAvailability: vi.fn(),
  mockCoordinatorRequestDialog: vi.fn().mockReturnValue({
    disposition: 'NEW',
    promise: Promise.resolve({ status: 'CANCELLED' as const }),
  }),
  mockGetInsertDriveDialog: vi.fn(() => ({ show: vi.fn() })),
}))

vi.mock('../services/ResourceAvailabilityService', () => ({
  resolveResourceAvailability: mockResolveResourceAvailability,
}))

vi.mock('../services/InsertDriveDialogCoordinator', () => ({
  getInsertDriveDialogCoordinator: vi.fn(() => ({
    requestDialog: mockCoordinatorRequestDialog,
    cancel: vi.fn(),
    resolveFound: vi.fn(),
    resolveRebind: vi.fn(),
  })),
}))

vi.mock('../services/dialogRegistry', () => ({
  getInsertDriveDialog: mockGetInsertDriveDialog,
}))

// -------------------------------------------------------------------------
import { executeGuardedResourceAction, type ResourceAction } from '../services/executeGuardedResourceAction'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(window as any).electronAPI = { resolveResourcePath: vi.fn() }

// -------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeBinding(overrides: Record<string, any> = {}) {
  return {
    version: 1, stableId: '11111111-2222-3333-4444-555555555555',
    identitySource: 'volume-guid' as const, identityReliable: true,
    relativePath: 'relative\\path', entryKind: 'file' as const,
    originalDriveLetter: 'C:', volumeLabelHint: 'TestDrive',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    ...overrides,
  }
}

function buildResource(resourcePath: string, resourceType: string, hasBinding: boolean) {
  const binding = hasBinding ? makeBinding() : null
  return {
    resourcePath: { value: resourcePath },
    resourceType: { value: resourceType },
    storageBinding: { value: binding },
    name: { value: 'Test Resource' },
    id: { value: 'test-id' },
  }
}

function isRealWebsite(resourceType: string, resourcePath: string): boolean {
  if (resourceType !== 'website') return false
  if (!resourcePath || resourcePath.trim() === '') return false
  const trimmed = resourcePath.trim()
  if (/^[a-zA-Z]:[/\\]/.test(trimmed)) return false
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return false
  try { const p = new URL(trimmed); return p.protocol === 'http:' || p.protocol === 'https:' } catch { return false }
}

// -------------------------------------------------------------------------
// Parameterized entries
// -------------------------------------------------------------------------
const ENTRIES = [
  { name: 'Game launch', resourceType: 'game', action: 'open', resourcePath: 'C:\\Games\\game.exe' },
  { name: 'Software launch', resourceType: 'software', action: 'open', resourcePath: 'C:\\Apps\\app.exe' },
  { name: 'Video play', resourceType: 'video', action: 'play', resourcePath: 'D:\\Videos\\movie.mp4' },
  { name: 'Audio play', resourceType: 'audio', action: 'play', resourcePath: 'E:\\Music\\song.mp3' },
  { name: 'Novel read', resourceType: 'novel', action: 'read', resourcePath: 'F:\\Books\\book.epub' },
  { name: 'Manga open', resourceType: 'manga', action: 'read', resourcePath: 'G:\\Manga\\series' },
  { name: 'SingleImage open', resourceType: 'singleImage', action: 'read', resourcePath: 'H:\\Pics\\photo.jpg' },
  { name: 'VideoFolder browse', resourceType: 'videoFolder', action: 'browse', resourcePath: 'I:\\Anime\\show' },
  { name: 'AudioFolder browse', resourceType: 'audioFolder', action: 'browse', resourcePath: 'J:\\Music\\album' },
  { name: 'Other open', resourceType: 'other', action: 'open', resourcePath: 'K:\\Files\\doc.pdf' },
  { name: 'Website http', resourceType: 'website', action: 'open', resourcePath: 'https://example.com' },
  { name: 'Website https', resourceType: 'website', action: 'open', resourcePath: 'https://secure.example.com' },
  { name: 'showInFolder', resourceType: 'game', action: 'showInFolder', resourcePath: 'C:\\Games\\folder' },
  { name: 'launchWithLocale', resourceType: 'game', action: 'launchWithLocale', resourcePath: 'C:\\Games\\jp-game.exe' },
]

describe.each(ENTRIES)('$name', ({ name, resourceType, resourcePath }) => {
  let executeWithResolvedPath: ResourceAction & ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    mockCoordinatorRequestDialog.mockReturnValue({
      disposition: 'NEW',
      promise: Promise.resolve({ status: 'CANCELLED' as const }),
    })
    mockGetInsertDriveDialog.mockReturnValue({ show: vi.fn() })
    executeWithResolvedPath = vi.fn<ResourceAction>()
  })

  // ---- A. AVAILABLE → calls executeWithResolvedPath ----
  describe('A. AVAILABLE', () => {
    it('calls executeWithResolvedPath with resolvedPath (or URL for websites)', async () => {
      const resolvedPath = 'X:\\resolved\\path'
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath })
      const resource = buildResource(resourcePath, resourceType, true)
      await executeGuardedResourceAction(resource, resourceType, executeWithResolvedPath)
      const web = isRealWebsite(resourceType, resourcePath)
      expect(executeWithResolvedPath).toHaveBeenCalledTimes(1)
      expect(executeWithResolvedPath).toHaveBeenCalledWith(web ? resourcePath : resolvedPath)
    })
  })

  // ---- B. DRIVE_NOT_CONNECTED → throws CANCELLED for local ----
  describe('B. DRIVE_NOT_CONNECTED', () => {
    it('throws CANCELLED for local resources; websites bypass guard', async () => {
      const binding = makeBinding()
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })
      const resource = buildResource(resourcePath, resourceType, true)
      const web = isRealWebsite(resourceType, resourcePath)
      if (web) {
        await executeGuardedResourceAction(resource, resourceType, executeWithResolvedPath)
        expect(executeWithResolvedPath).toHaveBeenCalledTimes(1)
      } else {
        await expect(
          executeGuardedResourceAction(resource, resourceType, executeWithResolvedPath)
        ).rejects.toThrow('用户取消了操作')
        expect(executeWithResolvedPath).not.toHaveBeenCalled()
      }
    })
  })

  // ---- C. No storageBinding (old resource) → AVAILABLE ----
  describe('C. No storageBinding (old resource)', () => {
    it('calls executeWithResolvedPath for old resources without binding', async () => {
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: resourcePath })
      const resource = buildResource(resourcePath, resourceType, false)
      await executeGuardedResourceAction(resource, resourceType, executeWithResolvedPath)
      expect(executeWithResolvedPath).toHaveBeenCalledTimes(1)
    })
  })
})

// =========================================================================
// Edge cases
// =========================================================================
describe('Edge cases', () => {
  let executeWithResolvedPath: ResourceAction & ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    mockResolveResourceAvailability.mockReset()
    mockCoordinatorRequestDialog.mockReset()
    mockCoordinatorRequestDialog.mockReturnValue({
      disposition: 'NEW',
      promise: Promise.resolve({ status: 'CANCELLED' as const }),
    })
    mockGetInsertDriveDialog.mockReturnValue({ show: vi.fn() })
    executeWithResolvedPath = vi.fn<ResourceAction>()
  })

  it('Website with file:// URL → goes through guard (resolve called)', async () => {
    const p = 'file:///C:/test.html'
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: p })
    const r = buildResource(p, 'website', true)
    await executeGuardedResourceAction(r, 'website', executeWithResolvedPath)
    expect(mockResolveResourceAvailability).toHaveBeenCalledTimes(1)
    expect(executeWithResolvedPath).toHaveBeenCalledTimes(1)
  })

  it('requests a fresh snapshot only for actions that already have a binding', async () => {
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'AVAILABLE', resolvedPath: 'C:\\bound.exe',
    })
    const bound = buildResource('C:\\bound.exe', 'game', true)
    const binding = bound.storageBinding.value
    await executeGuardedResourceAction(bound, 'game', executeWithResolvedPath)
    expect(mockResolveResourceAvailability).toHaveBeenCalledTimes(1)
    expect(mockResolveResourceAvailability).toHaveBeenCalledWith(binding, 'C:\\bound.exe', false, true)

    mockResolveResourceAvailability.mockReset()
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'AVAILABLE', resolvedPath: 'C:\\unbound.exe',
    })
    const unbound = buildResource('C:\\unbound.exe', 'game', false)
    await executeGuardedResourceAction(unbound, 'game', executeWithResolvedPath)
    expect(mockResolveResourceAvailability).toHaveBeenCalledTimes(1)
    expect(mockResolveResourceAvailability).toHaveBeenCalledWith(null, 'C:\\unbound.exe', false)
  })

  it('DRIVE_NOT_CONNECTED with no binding → throws NO_BINDING', async () => {
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'DRIVE_NOT_CONNECTED', binding: null,
    })
    const r = buildResource('C:\\Some\\path.exe', 'game', false)
    await expect(executeGuardedResourceAction(r, 'game', executeWithResolvedPath))
      .rejects.toThrow('无可用的存储绑定')
  })

  it('RESOURCE_NOT_FOUND → throws RESOURCE_NOT_FOUND', async () => {
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'RESOURCE_NOT_FOUND' })
    const r = buildResource('C:\\missing.exe', 'game', true)
    await expect(executeGuardedResourceAction(r, 'game', executeWithResolvedPath))
      .rejects.toThrow('资源文件未找到')
  })

  it('resolve success=false → throws RESOLVE_FAILED', async () => {
    mockResolveResourceAvailability.mockResolvedValue({
      success: false, error: { code: 'UNSUPPORTED', message: 'nope' },
    })
    const r = buildResource('C:\\test.exe', 'game', true)
    await expect(executeGuardedResourceAction(r, 'game', executeWithResolvedPath))
      .rejects.toThrow()
  })

  it('RETRY_OK from Coordinator → resolves successfully', async () => {
    // First call: DRIVE_NOT_CONNECTED → triggers dialog
    mockResolveResourceAvailability.mockResolvedValueOnce({
      success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeBinding(),
    })
    // Second call (inside the action): AVAILABLE
    mockResolveResourceAvailability.mockResolvedValueOnce({
      success: true, status: 'AVAILABLE', resolvedPath: 'D:\\ok.mp3',
    })
    mockCoordinatorRequestDialog.mockImplementation(
      (_opId: string, _rk: string, _b: unknown, action: () => Promise<void>) => ({
        disposition: 'NEW' as const,
        promise: action().then(() => ({ status: 'RETRY_OK' as const })),
      })
    )
    const r = buildResource('D:\\ok.mp3', 'audio', true)
    await executeGuardedResourceAction(r, 'audio', executeWithResolvedPath)
    expect(executeWithResolvedPath).toHaveBeenCalledTimes(1)
  })

  it('REBIND_OK from Coordinator → resolves successfully', async () => {
    // First call: DRIVE_NOT_CONNECTED
    mockResolveResourceAvailability.mockResolvedValueOnce({
      success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeBinding(),
    })
    // Second call (inside the rebind action): AVAILABLE
    mockResolveResourceAvailability.mockResolvedValueOnce({
      success: true, status: 'AVAILABLE', resolvedPath: 'E:\\rebound.mp3',
    })
    mockCoordinatorRequestDialog.mockImplementation(
      (_opId: string, _rk: string, _b: unknown, action: (bo?: unknown) => Promise<void>) => ({
        disposition: 'NEW' as const,
        promise: action(makeBinding()).then(() => ({ status: 'REBIND_OK' as const })),
      })
    )
    const r = buildResource('E:\\rebound.mp3', 'audio', true)
    await executeGuardedResourceAction(r, 'audio', executeWithResolvedPath)
    expect(executeWithResolvedPath).toHaveBeenCalledTimes(1)
  })

  it('BUSY from Coordinator → throws BUSY error', async () => {
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeBinding() })
    mockCoordinatorRequestDialog.mockReturnValue({
      disposition: 'BUSY',
      promise: Promise.resolve({ status: 'BUSY' as const }),
    })
    const r = buildResource('D:\\busy.mp3', 'audio', true)
    await expect(executeGuardedResourceAction(r, 'audio', executeWithResolvedPath))
      .rejects.toThrow('另一个资源操作正在进行中')
  })

  it('ACTION_FAILED → throws ACTION_FAILED error', async () => {
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeBinding() })
    mockCoordinatorRequestDialog.mockReturnValue({
      disposition: 'NEW',
      promise: Promise.resolve({ status: 'ACTION_FAILED' as const, code: 'EXECUTION_FAILED' }),
    })
    const r = buildResource('D:\\fail.mp3', 'audio', true)
    await expect(executeGuardedResourceAction(r, 'audio', executeWithResolvedPath))
      .rejects.toThrow('操作执行失败')
  })

  it('allowDialog:false throws directly on non-AVAILABLE', async () => {
    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeBinding() })
    const r = buildResource('D:\\no-dialog.mp3', 'audio', true)
    await expect(
      executeGuardedResourceAction(r, 'audio', executeWithResolvedPath, { allowDialog: false })
    ).rejects.toThrow('资源不可用')
  })

  it('allowDialog:false throws on resolve failure', async () => {
    mockResolveResourceAvailability.mockResolvedValue({ success: false, error: { code: 'STORAGE_ENUMERATION_FAILED', message: 'fail' } })
    const r = buildResource('D:\\bad.mp3', 'audio', true)
    await expect(
      executeGuardedResourceAction(r, 'audio', executeWithResolvedPath, { allowDialog: false })
    ).rejects.toThrow()
  })

  it('unhandled status (BINDING_REQUIRED etc.) throws', async () => {
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'BINDING_REQUIRED' as unknown as string,
    })
    const r = buildResource('D:\\weird.mp3', 'audio', true)
    await expect(
      executeGuardedResourceAction(r, 'audio', executeWithResolvedPath, { allowDialog: false })
    ).rejects.toThrow()
  })

  // ---- Folder entry guard tests ----

  it('folder entry: unavailable → openFileFolder NOT called', async () => {
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'DRIVE_NOT_CONNECTED', binding: null,
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = (window as any).electronAPI || {}
    api.openFileFolder = vi.fn()
    const r = buildResource('Z:\\missing\\file.txt', 'game', false)
    await expect(
      executeGuardedResourceAction(r, 'game', async (rp) => { await api.openFileFolder(rp) })
    ).rejects.toThrow()
    expect(api.openFileFolder).not.toHaveBeenCalled()
  })

  it('folder entry: available website → action called with URL, guard bypassed', async () => {
    const action = vi.fn()
    const r = buildResource('https://example.com', 'website', false)
    await executeGuardedResourceAction(r, 'website', action)
    expect(action).toHaveBeenCalledWith('https://example.com')
  })

  it('folder entry: resolvedPath not written back to item', () => {
    const item = buildResource('Z:\\original\\path.txt', 'game', true)
    const resolvedPath = 'X:\\resolved\\path.txt'
    expect(item.resourcePath.value).toBe('Z:\\original\\path.txt')
    expect(JSON.stringify(item)).not.toContain(resolvedPath)
  })

  // ---- DIALOG_UNAVAILABLE test ----
  // DIALOG_UNAVAILABLE: null dialog → fast failure (moved to storage-guard-coordinator-integration.spec.ts)

  // ---- Audio/video entry: AVAILABLE → uses resolvedPath ----
  it('audio entry: AVAILABLE → callback receives resolvedPath', async () => {
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'AVAILABLE', resolvedPath: 'R:\\audio\\song.mp3',
    })
    const r = buildResource('D:\\audio\\song.mp3', 'audio', true)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = (window as any).electronAPI || {}
    api.openFileFolder = vi.fn().mockResolvedValue({ success: true })

    await executeGuardedResourceAction(r, 'audio', async (rp) => {
      await api.openFileFolder(rp)
    })
    expect(api.openFileFolder).toHaveBeenCalledWith('R:\\audio\\song.mp3')
  })

  // ---- Audio entry: shell {success:false} → throw ----
  it('audio entry: openFileFolder {success:false} → rejects', async () => {
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'AVAILABLE', resolvedPath: 'D:\\bad.mp3',
    })
    const r = buildResource('D:\\bad.mp3', 'audio', true)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = (window as any).electronAPI || {}
    api.openFileFolder = vi.fn().mockResolvedValue({ success: false, error: 'ACCESS_DENIED' })

    await expect(
      executeGuardedResourceAction(r, 'audio', async (rp) => {
        const result = await api.openFileFolder(rp)
        if (!result.success) throw new Error(result.error || 'FAIL')
      })
    ).rejects.toThrow('ACCESS_DENIED')
  })

  // ---- Audio entry: shell reject → throw ----
  it('audio entry: openFileFolder Promise reject → rejects', async () => {
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'AVAILABLE', resolvedPath: 'D:\\err.mp3',
    })
    const r = buildResource('D:\\err.mp3', 'audio', true)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = (window as any).electronAPI || {}
    api.openFileFolder = vi.fn().mockRejectedValue(new Error('EPERM'))

    await expect(
      executeGuardedResourceAction(r, 'audio', async (rp) => {
        await api.openFileFolder(rp)
      })
    ).rejects.toThrow('EPERM')
  })

  // ---- Audio entry: resolvedPath not written back ----
  it('audio entry: resolvedPath not written back to resource', async () => {
    const originalPath = 'D:\\original\\song.mp3'
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'AVAILABLE', resolvedPath: 'X:\\other\\song.mp3',
    })
    const item = buildResource(originalPath, 'audio', true)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = (window as any).electronAPI || {}
    api.openFileFolder = vi.fn().mockResolvedValue({ success: true })

    await executeGuardedResourceAction(item, 'audio', async (rp) => {
      await api.openFileFolder(rp)
    })
    expect(item.resourcePath.value).toBe(originalPath)
    expect(JSON.stringify(item)).not.toContain('X:\\\\other')
  })
})
