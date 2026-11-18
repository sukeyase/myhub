import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import saveManager from '../utils/SaveManager'

let oldApi: typeof window.electronAPI
let previousDirectory: string
let bootstrapRead: ReturnType<typeof vi.spyOn>
let ensureMain: ReturnType<typeof vi.spyOn>
let ensureChild: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  oldApi = window.electronAPI
  previousDirectory = saveManager.dataDirectory
  saveManager.setDataDirectory('SaveData')
  vi.spyOn(saveManager, 'getAppVersion').mockResolvedValue('0.7.5')
  bootstrapRead = vi.spyOn(saveManager, 'readJsonFile').mockResolvedValue(null)
  ensureMain = vi.spyOn(saveManager, 'ensureDataDirectory').mockResolvedValue(true)
  ensureChild = vi.spyOn(saveManager, 'ensureDirectoryByPath').mockResolvedValue(true)
  vi.spyOn(saveManager, 'initializeDataFiles').mockResolvedValue(undefined)
})
afterEach(() => {
  vi.restoreAllMocks()
  saveManager.setDataDirectory(previousDirectory)
  window.electronAPI = oldApi
})

describe('SaveManager selected storage initialization', () => {
  it('uses main-selected absolute paths before every directory operation and does not reread custom overrides', async () => {
    const initializeRoot = vi.fn(async (mode: string) => {
      expect(mode).toBe('initialization')
      expect(ensureMain).not.toHaveBeenCalled()
      return '/synthetic/profile/SaveData'
    })
    window.electronAPI = { getSaveDataDirectory: initializeRoot } as any
    expect(await saveManager.initialize()).toBe(true)
    expect(bootstrapRead).not.toHaveBeenCalled()
    expect(saveManager.dataDirectory).toBe('/synthetic/profile/SaveData')
    expect(ensureChild.mock.calls.every(([directory]) => directory.startsWith('/synthetic/profile/SaveData/'))).toBe(true)
    ensureMain.mockClear()
    ensureChild.mockClear()
    expect(await saveManager.initialize()).toBe(true)
    expect(initializeRoot).toHaveBeenCalledTimes(2)
  })

  it('retains existing Windows/unpackaged bootstrap and custom-path selection when main returns null', async () => {
    window.electronAPI = { getSaveDataDirectory: vi.fn(async () => null) } as any
    bootstrapRead.mockResolvedValue({ settings: { saveDataLocation: 'custom', saveDataPath: 'D:/Library' } })
    expect(await saveManager.initialize()).toBe(true)
    expect(bootstrapRead).toHaveBeenCalledWith('SaveData/Settings/settings.json')
    expect(saveManager.dataDirectory).toBe('D:/Library/SaveData')
  })

  it.each([new Error('unavailable root'), { ok: false, code: 'INTERNAL_ERROR' }, 'relative-root', ''])('does not write after failed or invalid main root response %#', async response => {
    window.electronAPI = { getSaveDataDirectory: vi.fn(async () => {
      if (response instanceof Error) throw response
      return response
    }) } as any
    expect(await saveManager.initialize()).toBe(false)
    expect(bootstrapRead).not.toHaveBeenCalled()
    expect(ensureMain).not.toHaveBeenCalled()
    expect(ensureChild).not.toHaveBeenCalled()
  })
})
