import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  appearanceManager: {
    getAppearance: vi.fn(() => ({ themeId: 'a' })),
  },
  themeRuntime: {
    resolveCover: vi.fn((_type: unknown, options?: { themeId?: unknown }) => 'cover-' + String(options?.themeId)),
    themePackForAppearance: vi.fn((themeId: unknown) => themeId),
  },
}))

vi.mock('../composables/useAppearance', () => ({
  default: mocks.appearanceManager,
}))

vi.mock('../utils/themeRuntime', () => mocks.themeRuntime)

type ReadBridge = () => Promise<unknown>

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((fulfill) => {
    resolve = fulfill
  })
  return { promise, resolve }
}

let manager: any
let originalWindowDescriptor: PropertyDescriptor | undefined
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let bridgeWindow: Record<string, unknown> | undefined

async function loadManager(readDisguiseImages: ReadBridge) {
  originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  bridgeWindow = typeof window === 'undefined' ? {} : window as unknown as Record<string, unknown>
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(bridgeWindow, 'electronAPI')
  Object.defineProperty(bridgeWindow, 'electronAPI', {
    configurable: true,
    writable: true,
    value: { readDisguiseImages },
  })
  if (typeof window === 'undefined') {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: bridgeWindow,
    })
  }

  mocks.appearanceManager.getAppearance.mockReset()
  mocks.appearanceManager.getAppearance.mockReturnValue({ themeId: 'a' })
  vi.resetModules()
  const imported = await import('../utils/DisguiseManager')
  manager = imported.default
  expect(readDisguiseImages).not.toHaveBeenCalled()
  expect(mocks.appearanceManager.getAppearance).not.toHaveBeenCalled()
  return manager
}

afterEach(() => {
  vi.restoreAllMocks()
  if (bridgeWindow) {
    if (originalElectronApiDescriptor) {
      Object.defineProperty(bridgeWindow, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(bridgeWindow, 'electronAPI')
    }
  }
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor)
  } else {
    Reflect.deleteProperty(globalThis, 'window')
  }
  bridgeWindow = undefined
})

describe('DisguiseManager runtime lifecycle', () => {
  it('deduplicates initialization and keeps a newer forced reload over an older read', async () => {
    const earlier = deferred<unknown>()
    const latest = deferred<unknown>()
    const read = vi.fn()
      .mockReturnValueOnce(earlier.promise)
      .mockReturnValueOnce(latest.promise)
    await loadManager(read)

    const first = manager.initialize()
    const duplicate = manager.initialize()
    expect(read).toHaveBeenCalledTimes(1)
    const forced = manager.initialize(true)
    expect(read).toHaveBeenCalledTimes(2)

    latest.resolve({ success: true, imageUrls: ['native://latest'], texts: ['latest text'] })
    await expect(forced).resolves.toBe(true)
    earlier.resolve({ success: true, imageUrls: ['native://older'], texts: ['older text'] })
    await expect(first).resolves.toBe(true)
    await expect(duplicate).resolves.toBe(true)

    expect(await manager.getDisguiseImageCount()).toBe(1)
    await expect(manager.getRandomDisguiseText()).resolves.toBe('latest text')

    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    await expect(manager.getRandomDisguiseImage('unused path')).resolves.toBe('native://latest')
    expect(random).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('shares one pending assignment per tag and does not cache a late result after clearCache', async () => {
    const response = deferred<unknown>()
    const read = vi.fn(() => response.promise)
    await loadManager(read)

    const stale = manager.getDisguiseTag('genre')
    const shared = manager.getDisguiseTag('genre')
    expect(read).toHaveBeenCalledTimes(1)

    manager.clearCache()
    const current = manager.getDisguiseTag('genre')
    const random = vi.spyOn(Math, 'random')
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0.99)
    response.resolve({ success: true, imageUrls: [], texts: ['first assignment', 'current assignment'] })

    await expect(stale).resolves.toBe('first assignment')
    await expect(current).resolves.toBe('current assignment')
    await expect(shared).resolves.toBe('first assignment')
    await expect(manager.getDisguiseTag('genre')).resolves.toBe('current assignment')
    expect(random).toHaveBeenCalledTimes(2)
  })
})
