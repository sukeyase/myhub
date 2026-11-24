import { afterEach, describe, expect, it, vi } from 'vitest'
import saveManager from '../utils/SaveManager'

const {
  ACHIEVEMENT_IPC_ALLOWED_ROLES,
  createAchievementStateUpdater,
  registerAchievementStateIpcHandlers,
} = require('../../electron/ipc/achievement-state-handlers')

function document(unlockedAchievements: Record<string, boolean> = { prior: true }) {
  return {
    achievements: { unlockedAchievements, lastCheckTime: '2026-11-24T00:00:00.000Z' },
    timestamp: '2026-11-24T00:00:00.000Z',
    version: '0.1.0',
  }
}

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) }

describe('achievement state main-process updates', () => {
  it('registers fixed-path IPC methods for main and folder windows only', () => {
    const channels = new Map<string, Function>()
    registerAchievementStateIpcHandlers({ handle: (channel: string, handler: Function) => channels.set(channel, handler) }, {
      readJsonFile: vi.fn(),
      ensureDirectory: vi.fn(),
      writeJsonFile: vi.fn(),
    })

    expect([...channels.keys()]).toEqual(['achievement-update-states', 'achievement-ensure-initialized'])
    expect(ACHIEVEMENT_IPC_ALLOWED_ROLES).toEqual(['main', 'folder'])
  })

  it('does not write after a failed read and leaves existing state untouched', async () => {
    const original = document({ prior: true, protected: true })
    const write = vi.fn(async () => ({ success: true }))
    const updater = createAchievementStateUpdater({
      readJsonFile: vi.fn(async () => ({ success: false, error: 'Injected read failure' })),
      ensureDirectory: vi.fn(async () => ({ success: true })),
      writeJsonFile: write,
    }, () => 'synthetic/failed-read-achievements.json')

    expect(await updater({ next: true })).toEqual({ ok: false, code: 'ACHIEVEMENT_READ_FAILED' })
    expect(write).not.toHaveBeenCalled()
    expect(original.achievements.unlockedAchievements).toEqual({ prior: true, protected: true })
  })

  it('creates a new file only when the read confirms absence', async () => {
    let stored: ReturnType<typeof document> | null = null
    const write = vi.fn(async (_path: string, next: ReturnType<typeof document>) => {
      stored = clone(next)
      return { success: true }
    })
    const updater = createAchievementStateUpdater({
      readJsonFile: vi.fn(async () => ({ success: false, error: '文件不存在' })),
      ensureDirectory: vi.fn(async () => ({ success: true })),
      writeJsonFile: write,
    }, () => 'synthetic/missing-achievements.json')

    expect(await updater({ first: true })).toEqual({ ok: true, changed: true })
    expect(write).toHaveBeenCalledOnce()
    expect(stored?.achievements.unlockedAchievements).toEqual({ first: true })
  })

  it('serializes overlapping renderer updates against the latest file and never clears unlocks', async () => {
    let stored = document({ prior: true })
    let releaseFirstRead!: () => void
    const firstRead = new Promise<void>(resolve => { releaseFirstRead = resolve })
    let readCount = 0
    const read = vi.fn(async () => {
      readCount += 1
      if (readCount === 1) await firstRead
      return { success: true, data: clone(stored) }
    })
    const write = vi.fn(async (_path: string, next: ReturnType<typeof document>) => {
      stored = clone(next)
      return { success: true }
    })
    const updater = createAchievementStateUpdater({
      readJsonFile: read,
      ensureDirectory: vi.fn(async () => ({ success: true })),
      writeJsonFile: write,
    }, () => 'synthetic/concurrent-achievements.json')

    const first = updater({ first: true })
    const second = updater({ second: true, prior: false })
    await Promise.resolve()
    expect(read).toHaveBeenCalledOnce()
    releaseFirstRead()

    expect(await Promise.all([first, second])).toEqual([
      { ok: true, changed: true },
      { ok: true, changed: true },
    ])
    expect(read).toHaveBeenCalledTimes(2)
    expect(write).toHaveBeenCalledTimes(2)
    expect(stored.achievements.unlockedAchievements).toEqual({ prior: true, first: true, second: true })

    expect(await updater({ prior: false, first: false })).toEqual({ ok: true, changed: false })
    expect(write).toHaveBeenCalledTimes(2)
    expect(stored.achievements.unlockedAchievements.prior).toBe(true)
  })

  it('rejects malformed state instead of replacing it with a new document', async () => {
    const write = vi.fn(async () => ({ success: true }))
    const updater = createAchievementStateUpdater({
      readJsonFile: vi.fn(async () => ({ success: true, data: { achievements: { unlockedAchievements: [] } } })),
      ensureDirectory: vi.fn(async () => ({ success: true })),
      writeJsonFile: write,
    }, () => 'synthetic/malformed-achievements.json')

    expect(await updater({ next: true })).toEqual({ ok: false, code: 'ACHIEVEMENT_DATA_INVALID' })
    expect(write).not.toHaveBeenCalled()
  })
})

describe('SaveManager achievement read-modify-write boundary', () => {
  const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')

  afterEach(() => {
    saveManager.__resetSettingsSaveStateForTest()
    if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
    else Reflect.deleteProperty(window, 'electronAPI')
  })

  it('does not call the update IPC when the existing document cannot be read', async () => {
    const update = vi.fn(async () => ({ ok: true }))
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: {
      readJsonFile: vi.fn(async () => ({ success: false, error: 'permission denied' })),
      checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
      achievementUpdateStates: update,
    } })

    await expect(saveManager.loadAchievementStates()).rejects.toThrow('Achievement state read failed')
    expect(await saveManager.updateAchievementState('next', true)).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })

  it('sends only true state changes after a trusted read', async () => {
    const update = vi.fn(async () => ({ ok: true }))
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: {
      readJsonFile: vi.fn(async () => ({ success: true, data: document({ prior: true }) })),
      achievementUpdateStates: update,
    } })

    expect(await saveManager.updateAchievementStates(new Map([['prior', false], ['next', true]]))).toBe(true)
    expect(update).toHaveBeenCalledExactlyOnceWith({ next: true })
    expect(await saveManager.updateAchievementStates(new Map([['prior', false]]))).toBe(true)
    expect(update).toHaveBeenCalledOnce()
  })

  it('shares atomic create-or-skip between startup initialization and a concurrent unlock', async () => {
    const previousDirectory = saveManager.dataDirectory
    saveManager.setDataDirectory('synthetic/achievement-bootstrap')
    const filePath = saveManager.filePaths.achievements
    let stored: ReturnType<typeof document> | null = null
    let announceInitialization!: () => void
    const initializationStarted = new Promise<void>(resolve => { announceInitialization = resolve })
    let releaseInitialization!: () => void
    const delayedInitialization = new Promise<void>(resolve => { releaseInitialization = resolve })
    const fileUtils = {
      readJsonFile: vi.fn(async (requestedPath: string) => {
        if (requestedPath !== filePath) throw new Error('Unexpected synthetic achievement path')
        return stored
          ? { success: true, data: clone(stored) }
          : { success: false, error: '文件不存在' }
      }),
      ensureDirectory: vi.fn(async () => ({ success: true })),
      writeJsonFile: vi.fn(async (requestedPath: string, next: ReturnType<typeof document>) => {
        if (requestedPath !== filePath) throw new Error('Unexpected synthetic achievement write path')
        stored = clone(next)
        return { success: true }
      }),
    }
    const updater = createAchievementStateUpdater(fileUtils, () => filePath)
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: {
      checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
      achievementEnsureInitialized: async () => {
        announceInitialization()
        await delayedInitialization
        return updater.ensureInitialized()
      },
    } })

    try {
      const initialization = saveManager.initializeDataFiles()
      await initializationStarted
      expect(await updater({ concurrent: true })).toMatchObject({ ok: true, changed: true })
      expect(stored?.achievements.unlockedAchievements).toEqual({ concurrent: true })

      releaseInitialization()
      expect(await initialization).toBe(true)
      expect(stored?.achievements.unlockedAchievements).toEqual({ concurrent: true })
      expect(fileUtils.writeJsonFile).toHaveBeenCalledOnce()
    } finally {
      saveManager.setDataDirectory(previousDirectory)
    }
  })
})
