import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useArchive } from '../composables/useArchive'
import confirmService from '../utils/ConfirmService'
import notify from '../utils/NotificationService'

function installArchiveBridge() {
  const api = {
    checkFileExists: vi.fn(async (_path: string) => ({ success: true, exists: false })),
    selectFolder: vi.fn(async () => ({ success: true, path: 'D:\\target' })),
    getFileStats: vi.fn(async (_path: string) => ({ success: true, isFile: true, isDirectory: false })),
    compressFile: vi.fn(async (_source: string, _output: string) => ({ success: true })),
    extractArchive: vi.fn(async (_source: string, _output: string) => ({ success: true })),
  }
  vi.stubGlobal('electronAPI', api)
  const confirm = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
  vi.spyOn(notify, 'toast').mockReturnValue(null)
  return { api, confirm, actions: useArchive({ isElectronEnvironment: ref(true) }) }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('archive operation plans', () => {
  it.each([
    ['compressFile', 'compressFile', 'D:\\target\\book.cbz.zip', true],
    ['compressFileToCurrentDir', 'compressFile', 'C:\\source\\book.cbz.zip', false],
    ['extractArchive', 'extractArchive', 'D:\\target\\book', true],
    ['extractArchiveToCurrentDir', 'extractArchive', 'C:\\source\\book', false],
  ] as const)('plans %s from the resolved disk name', async (entry, operation, target, chooseFolder) => {
    const { api, confirm, actions } = installArchiveBridge()
    const path = 'C:\\source\\book.cbz'
    await actions[entry]({ name: 'Different display title', path })
    expect(api.selectFolder).toHaveBeenCalledTimes(chooseFolder ? 1 : 0)
    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(target), expect.any(String))
    expect(api[operation]).toHaveBeenCalledExactlyOnceWith(path, target)
    expect(api.getFileStats.mock.calls).toEqual([[path], [path]])
    expect(api.checkFileExists.mock.calls).toEqual([[target], [target]])
  })

  it('rechecks the target once confirmation returns and keeps a newly occupied path intact', async () => {
    const { api, confirm, actions } = installArchiveBridge()
    confirm.mockImplementation(async () => {
      api.checkFileExists.mockResolvedValue({ success: true, exists: true })
      return true
    })
    await actions.extractArchiveToCurrentDir({ name: 'Book', path: 'C:\\source\\book.cbz' })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(api.checkFileExists).toHaveBeenCalledTimes(2)
    expect(api.extractArchive).not.toHaveBeenCalled()
  })
})
