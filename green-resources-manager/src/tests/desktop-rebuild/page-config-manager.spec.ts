import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PageConfigMeta } from '../../configs/pages/PageConfigLoader'
import { PageConfigManager } from '../../utils/PageConfigManager'

const loader = vi.hoisted(() => ({
  ready: vi.fn<() => Promise<void>>(),
  getAllPageConfigs: vi.fn<() => PageConfigMeta[]>(),
  savePageOrder: vi.fn<(ids: string[], hidden: string[]) => Promise<boolean>>(),
}))

vi.mock('../../configs/pages/PageConfigLoader', () => ({ pageConfigLoader: loader }))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

function page(id: string, order: number, flags: Pick<PageConfigMeta, 'isDefault' | 'isHidden'> = {}): PageConfigMeta {
  return {
    config: { id, name: id, icon: '', resourceTypes: id === 'games' ? ['Game'] : [] } as PageConfigMeta['config'],
    order,
    ...flags,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  loader.ready.mockResolvedValue(undefined)
  loader.getAllPageConfigs.mockReturnValue([page('custom', 2, { isDefault: false, isHidden: true }), page('games', 1)])
})

describe('page configuration projection and order writes', () => {
  it('shares startup reads and projects sorted pages, visibility and type fallbacks', async () => {
    const start = deferred<void>()
    loader.ready.mockReturnValueOnce(start.promise)
    const manager = new PageConfigManager()
    const pendingPages = manager.getPages()
    const pendingVisible = manager.getVisiblePages()

    expect(loader.ready).toHaveBeenCalledOnce()
    expect(loader.getAllPageConfigs).not.toHaveBeenCalled()
    start.resolve()
    expect((await pendingPages).map(({ id, type }) => [id, type])).toEqual([['games', 'Game'], ['custom', 'Other']])
    expect((await pendingVisible).map(row => row.id)).toEqual(['games'])
    expect(loader.getAllPageConfigs).toHaveBeenCalledOnce()
    expect(await manager.getStats()).toEqual({ total: 2, visible: 1, hidden: 1, default: 1, custom: 1 })
  })

  it('keeps the latest accepted intent when order saves overlap and the earlier write fails', async () => {
    const firstWrite = deferred<boolean>()
    const firstStarted = deferred<void>()
    loader.savePageOrder.mockImplementationOnce(() => {
      firstStarted.resolve()
      return firstWrite.promise
    })
    loader.savePageOrder.mockImplementationOnce(async () => {
      loader.getAllPageConfigs.mockReturnValue([page('custom', 1, { isDefault: false }), page('games', 2, { isHidden: true })])
      return true
    })
    const manager = new PageConfigManager()
    const [games, custom] = await manager.getPages()

    const first = manager.savePageOrder([games, custom])
    const second = manager.savePageOrder([{ ...custom, isHidden: false }, { ...games, isHidden: true }])
    await firstStarted.promise
    expect(loader.savePageOrder.mock.calls).toEqual([[['games', 'custom'], ['custom']]])

    firstWrite.resolve(false)
    expect(await Promise.all([first, second])).toEqual([false, true])
    expect(loader.savePageOrder.mock.calls).toEqual([
      [['games', 'custom'], ['custom']],
      [['custom', 'games'], ['games']],
    ])
    expect((await manager.getVisiblePages()).map(row => row.id)).toEqual(['custom'])
  })
})
