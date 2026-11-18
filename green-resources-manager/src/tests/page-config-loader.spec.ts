import { afterEach, describe, expect, it, vi } from 'vitest'

type ReadResult = { success: boolean; data?: unknown; error?: string }

function pageOrder(fileName: string, order: number, isDefault = true, isHidden = false) {
  return { fileName, order, isDefault, isHidden }
}

function deferredRead() {
  let resolve!: (result: ReadResult) => void
  const promise = new Promise<ReadResult>(complete => { resolve = complete })
  return { promise, resolve }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function load(
  readJsonFile: (path: string) => Promise<ReadResult>,
  writeJsonFile: (path: string, order: ReturnType<typeof pageOrder>[]) => Promise<{ success: boolean }> = async () => ({ success: true }),
) {
  vi.resetModules()
  vi.stubGlobal('electronAPI', { readJsonFile, writeJsonFile })
  return import('../configs/pages/PageConfigLoader')
}

describe('page configuration loading', () => {
  it('makes ready wait for an explicit reload already in flight', async () => {
    let revision = 0
    const heldPage = deferredRead()
    const { pageConfigLoader } = await load(async path => path.endsWith('pageOrder.json')
      ? { success: true, data: [pageOrder('entry.json', 1)] }
      : revision === 0 ? { success: true, data: { id: 'entry', name: 'before' } } : heldPage.promise)
    await pageConfigLoader.ready()
    revision = 1
    const reloading = (pageConfigLoader as unknown as { loadConfigs(): Promise<void> }).loadConfigs()
    let readyCompleted = false
    const ready = pageConfigLoader.ready().then(() => { readyCompleted = true })
    await Promise.resolve()
    await Promise.resolve()
    expect(readyCompleted).toBe(false)
    expect(pageConfigLoader.getPageConfig('entry')?.name).toBe('before')
    heldPage.resolve({ success: true, data: { id: 'entry', name: 'after' } })
    await Promise.all([ready, reloading])
    expect(pageConfigLoader.getPageConfig('entry')?.name).toBe('after')
  })

  it('keeps a completed snapshot available through host facade replacement and supports the existing no-argument reload', async () => {
    const { pageConfigLoader } = await load(async path => ({
      success: true,
      data: path.endsWith('pageOrder.json')
        ? [pageOrder('existing.json', 1)]
        : { id: 'existing', resourceTypes: ['Novel'] },
    }))
    await pageConfigLoader.ready()

    vi.stubGlobal('electronAPI', { sqliteGetPageData: vi.fn() })
    expect(pageConfigLoader.getPageConfig('existing')?.resourceTypes).toEqual(['Novel'])
    await pageConfigLoader.ready()
    expect(pageConfigLoader.getFileNameByPageId('existing')).toBe('existing.json')

    const readJsonFile = vi.fn(async (path: string) => ({
      success: true,
      data: path.endsWith('pageOrder.json')
        ? [pageOrder('refreshed.json', 1)]
        : { id: 'refreshed', resourceTypes: ['Game'] },
    }))
    vi.stubGlobal('electronAPI', { readJsonFile })
    await pageConfigLoader.ready()
    expect(readJsonFile).not.toHaveBeenCalled()
    expect(pageConfigLoader.hasPage('existing')).toBe(true)

    // PageConfigEditor and PageConfigManager use this compatibility entry.
    await (pageConfigLoader as unknown as { loadConfigs(): Promise<void> }).loadConfigs()
    expect(readJsonFile).toHaveBeenCalledTimes(2)
    expect(pageConfigLoader.hasPage('existing')).toBe(false)
    expect(pageConfigLoader.getPageConfig('refreshed')?.resourceTypes).toEqual(['Game'])
  })

  it('starts loading when the preload API appears after the module import', async () => {
    vi.resetModules()
    vi.stubGlobal('electronAPI', undefined)
    const { pageConfigLoader } = await import('../configs/pages/PageConfigLoader')

    await pageConfigLoader.ready()
    expect(pageConfigLoader.getAllPageConfigs()).toEqual([])

    const readJsonFile = vi.fn(async (path: string): Promise<ReadResult> => path.endsWith('pageOrder.json')
      ? { success: true, data: [pageOrder('late.json', 1)] }
      : { success: true, data: { id: 'late', resourceTypes: ['Novel'] } })
    vi.stubGlobal('electronAPI', { readJsonFile, writeJsonFile: vi.fn(async () => ({ success: true })) })

    await pageConfigLoader.ready()
    expect(pageConfigLoader.getPageConfig('late')?.resourceTypes).toEqual(['Novel'])
    expect(readJsonFile).toHaveBeenCalledTimes(2)

    await pageConfigLoader.ready()
    expect(readJsonFile).toHaveBeenCalledTimes(2)
  })

  it('reloads for a replacement API object and blocks late prior-source publication', async () => {
    vi.resetModules()
    const oldPage = deferredRead()
    const oldReadJsonFile = vi.fn((path: string): Promise<ReadResult> => path.endsWith('pageOrder.json')
      ? Promise.resolve({ success: true, data: [pageOrder('old.json', 1)] })
      : oldPage.promise)
    vi.stubGlobal('electronAPI', {
      readJsonFile: oldReadJsonFile,
      writeJsonFile: vi.fn(async () => ({ success: true })),
    })
    const { pageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    const oldReady = pageConfigLoader.ready()
    await vi.waitFor(() => expect(oldReadJsonFile).toHaveBeenCalledWith('configs/pages/old.json'))

    const newReadJsonFile = vi.fn(async (path: string): Promise<ReadResult> => path.endsWith('pageOrder.json')
      ? { success: true, data: [pageOrder('new.json', 1)] }
      : { success: true, data: { id: 'new', resourceTypes: ['Game'] } })
    vi.stubGlobal('electronAPI', {
      readJsonFile: newReadJsonFile,
      writeJsonFile: vi.fn(async () => ({ success: true })),
    })

    expect(pageConfigLoader.getAllPageConfigs()).toEqual([])
    await pageConfigLoader.ready()
    expect(pageConfigLoader.getAllPageConfigs().map(meta => meta.config.id)).toEqual(['new'])

    oldPage.resolve({ success: true, data: { id: 'old', resourceTypes: ['Novel'] } })
    await oldReady
    expect(pageConfigLoader.getAllPageConfigs().map(meta => meta.config.id)).toEqual(['new'])
    expect(newReadJsonFile).toHaveBeenCalledTimes(2)
  })

  it('loads up to eight approved page files concurrently and publishes sorted copies', async () => {
    const files = Array.from({ length: 10 }, (_, index) => pageOrder(`page-${index}.json`, 10 - index, index !== 0, index === 7))
    const pending = files.map(() => deferredRead())
    const readJsonFile = vi.fn((path: string) => {
      if (path.endsWith('/pageOrder.json')) return Promise.resolve({ success: true, data: files })
      const index = Number(path.match(/page-(\d+)\.json$/)?.[1])
      return pending[index].promise
    })
    const { pageConfigLoader, getPageConfigById } = await load(readJsonFile)
    const ready = pageConfigLoader.ready()

    try {
      await vi.waitFor(() => expect(readJsonFile).toHaveBeenCalledTimes(9))
      expect(pageConfigLoader.getAllPageConfigs()).toEqual([])
      for (const index of [7, 5, 4, 1, 2, 0, 3]) {
        pending[index].resolve({ success: true, data: { id: String(index) } })
      }
      await Promise.resolve()
      expect(readJsonFile).toHaveBeenCalledTimes(9)
      pending[6].resolve({ success: true, data: { id: '6' } })
      await vi.waitFor(() => expect(readJsonFile).toHaveBeenCalledTimes(11))
      pending[9].resolve({ success: true, data: { id: '9' } })
      pending[8].resolve({ success: true, data: { id: '8' } })
      await ready

      const all = pageConfigLoader.getAllPageConfigs()
      expect(all.map(meta => meta.config.id)).toEqual(['9', '8', '7', '6', '5', '4', '3', '2', '1', '0'])
      all.reverse()
      expect(pageConfigLoader.getAllPageConfigs()[0].config.id).toBe('9')
      expect(pageConfigLoader.getVisiblePageConfigs().map(meta => meta.config.id)).not.toContain('7')
      expect(pageConfigLoader.getDefaultPageConfigs().map(meta => meta.config.id)).not.toContain('0')
      expect(getPageConfigById('7')?.isHidden).toBe(true)
    } finally {
      for (const [index, response] of pending.entries()) response.resolve({ success: true, data: { id: String(index) } })
      await ready
    }
  })

  it('removes outdated configs and filename indexes when a new order is committed', async () => {
    let order = [pageOrder('old.json', 1), pageOrder('retained.json', 2)]
    const writeJsonFile = vi.fn(async (_path: string, data: typeof order) => {
      order = data
      return { success: true }
    })
    const { pageConfigLoader, getPageConfigById } = await load(async path => ({
      success: true,
      data: path.endsWith('/pageOrder.json')
        ? order
        : { id: path.replace(/^configs\/pages\//, '').replace(/\.json$/, '') },
    }), writeJsonFile)
    await pageConfigLoader.ready()
    expect(pageConfigLoader.getPageConfig('old')?.id).toBe('old')

    await expect(pageConfigLoader.savePageOrder(['retained'], ['retained'])).resolves.toBe(true)
    expect(pageConfigLoader.hasPage('old')).toBe(false)
    expect(pageConfigLoader.getPageConfig('old')).toBeUndefined()
    expect(getPageConfigById('old')).toBeUndefined()
    expect(pageConfigLoader.getFileNameByPageId('old')).toBeNull()
    expect(pageConfigLoader.getVisiblePageConfigs()).toEqual([])
    expect(pageConfigLoader.getFileNameByPageId('retained')).toBe('retained.json')
  })

  it('validates every filename before asking preload for any page files', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const readJsonFile = vi.fn(async () => ({
      success: true,
      data: [pageOrder('good.json', 1), pageOrder('../outside.json', 2)],
    }))
    const { pageConfigLoader } = await load(readJsonFile)
    await pageConfigLoader.ready()
    expect(readJsonFile.mock.calls).toEqual([['configs/pages/pageOrder.json']])
    expect(pageConfigLoader.getAllPageConfigs()).toEqual([])
  })
})
