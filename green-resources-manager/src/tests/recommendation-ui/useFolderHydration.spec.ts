/**
 * useFolderHydration 测试（Phase 19 Round 2，测试矩阵 water + pageId）
 *
 * 覆盖：水合成功 / FOLDER_NOT_FOUND / IDENTITY_MISMATCH / pageId 不匹配。
 * 隔离：全部 mock IPC（window.electronAPI.folderGet），不访问真实数据库。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { hydrateFolder } from '../../composables/useFolderHydration'

let folderGetMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  folderGetMock = vi.fn()
  ;(window as any).electronAPI = { folderGet: folderGetMock }
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

describe('文件夹水合（设计报告 §8.1）', () => {
  it('水合成功：folderGet 返回 data 且 id/pageId 匹配', async () => {
    folderGetMock.mockResolvedValue({ ok: true, data: { id: 'f1', pageId: 'games', name: '测试' } })
    const r = await hydrateFolder({ folderId: 'f1', pageId: 'games' })
    expect(r.ok).toBe(true)
    expect(r.folder).toMatchObject({ id: 'f1', pageId: 'games' })
  })

  it('FOLDER_NOT_FOUND：folderGet 返回 ok:false', async () => {
    folderGetMock.mockResolvedValue({ ok: false, code: 'FOLDER_NOT_FOUND' })
    const r = await hydrateFolder({ folderId: 'f1', pageId: 'games' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('FOLDER_NOT_FOUND')
  })

  it('FOLDER_NOT_FOUND：folderGet 返回无 data', async () => {
    folderGetMock.mockResolvedValue({ ok: true, data: null })
    const r = await hydrateFolder({ folderId: 'f1', pageId: 'games' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('FOLDER_NOT_FOUND')
  })

  it('IDENTITY_MISMATCH：folderGet id 不匹配', async () => {
    folderGetMock.mockResolvedValue({ ok: true, data: { id: 'f2', pageId: 'games' } })
    const r = await hydrateFolder({ folderId: 'f1', pageId: 'games' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('IDENTITY_MISMATCH')
  })

  it('IDENTITY_MISMATCH：pageId 不匹配', async () => {
    folderGetMock.mockResolvedValue({ ok: true, data: { id: 'f1', pageId: 'videos' } })
    const r = await hydrateFolder({ folderId: 'f1', pageId: 'games' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('IDENTITY_MISMATCH')
  })
})
