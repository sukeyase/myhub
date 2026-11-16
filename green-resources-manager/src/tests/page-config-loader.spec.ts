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
