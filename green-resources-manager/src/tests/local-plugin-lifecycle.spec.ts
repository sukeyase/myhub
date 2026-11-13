import { afterEach, describe, expect, it, vi } from 'vitest'

const pluginApi = vi.hoisted(() => ({ createPluginAPI: vi.fn(() => ({ fixture: true })) }))
vi.mock('../utils/PluginAPI', () => pluginApi)

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.resetModules()
  vi.clearAllMocks()
})

function bridge(code = 'module.exports = { onLoad() {}, onUnload() {} }') {
  const readTextFile = vi.fn(async () => ({ success: true, content: code }))
  vi.stubGlobal('electronAPI', {
    getAppRootPath: vi.fn(async () => ({ success: true, path: 'C:/Owned' })),
    listFiles: vi.fn(async () => ({ success: true, files: ['owned', 'unsafe'] })),
    readJsonFile: vi.fn(async (path: string) => ({
      success: true,
      data: path.includes('/unsafe/')
        ? { id: 'unsafe', name: 'Unsafe path', version: '1', entry: '../outside.js' }
        : { id: 'owned', name: 'Own plugin', version: '1', entry: 'main.js' },
    })),
    readTextFile,
  })
  return readTextFile
}

describe('local plugin lifecycle', () => {
  it('loads one valid persisted plugin once and ignores entries outside its directory', async () => {
    const readTextFile = bridge()
    localStorage.setItem('plugin-owned-enabled', 'true')
    const manager = (await import('../utils/PluginManager')).default

    expect((await manager.scanPlugins()).map(plugin => plugin.id)).toEqual(['owned'])
    await Promise.all([manager.loadEnabledPlugins(), manager.loadPlugin('owned')])
    expect(readTextFile).toHaveBeenCalledExactlyOnceWith('C:/Owned/mods/owned/main.js')
    expect(manager.getLoadedPlugins().map(plugin => plugin.id)).toEqual(['owned'])
    expect(await manager.setPluginEnabled('owned', false)).toBe(true)
    expect(manager.getLoadedPlugins()).toEqual([])
    expect(localStorage.getItem('plugin-owned-enabled')).toBe('false')
  })

  it('does not mark a failed local module as enabled', async () => {
    bridge('module.exports = { onLoad() { throw Error("synthetic"); } }')
    const manager = (await import('../utils/PluginManager')).default
    await manager.scanPlugins()
    expect(await manager.setPluginEnabled('owned', true)).toBe(false)
    expect(manager.getPlugin('owned')?.enabled).toBe(false)
    expect(localStorage.getItem('plugin-owned-enabled')).toBeNull()
  })
})
