import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createContext, runInContext } from 'node:vm'

beforeEach(() => {
  const blobs = new Map<string, Blob>()
  const pluginExecutionRealm = createContext({ window })
  let sequence = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob) => {
    const url = `blob:owned-plugin-${++sequence}`
    blobs.set(url, blob)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(url => { blobs.delete(url) })

  const appendChild = document.head.appendChild.bind(document.head)
  vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
    if (!(node instanceof HTMLScriptElement) || !node.src.startsWith('blob:owned-plugin-')) {
      return appendChild(node)
    }

    void blobs.get(node.src)?.text().then((source) => {
      try {
        runInContext(source, pluginExecutionRealm)
        node.onload?.(new Event('load'))
      } catch {
        node.onerror?.(new Event('error'))
      }
    })
    return node
  })
})

afterEach(() => {
  localStorage.clear()
  delete (window as any).__pluginCalls
  vi.unstubAllGlobals()
  vi.resetModules()
  vi.clearAllMocks()
})

function bridge(
  code = 'module.exports = { onLoad() {}, onUnload() {} }',
  companionCode?: string,
) {
  const files = companionCode ? ['owned', 'unsafe', 'companion'] : ['owned', 'unsafe']
  const readTextFile = vi.fn(async (path: string) => ({
    success: true,
    content: path.includes('/companion/') ? companionCode : code,
  }))
  vi.stubGlobal('electronAPI', {
    getAppRootPath: vi.fn(async () => ({ success: true, path: 'C:/Owned' })),
    listFiles: vi.fn(async () => ({ success: true, files })),
    readJsonFile: vi.fn(async (path: string) => {
      if (path.includes('/unsafe/')) {
        return { success: true, data: { id: 'unsafe', name: 'Unsafe path', version: '1', entry: '../outside.js' } }
      }
      if (path.includes('/companion/')) {
        return { success: true, data: { id: 'companion', name: 'Companion plugin', version: '1' } }
      }
      return { success: true, data: { id: 'owned', name: 'Own plugin', version: '1', entry: 'main.js' } }
    }),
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

  it('keeps custom navigation IDs and existing settings scoped to the loaded plugin that owns them', async () => {
    bridge(`
      module.exports = {
        async onLoad(api) {
          const previous = await api.storage.get('preferences')
          await api.storage.set('preferences', { visits: previous.visits + 1 })
          api.navigation.register({ id: 'shared-tool', name: 'Original tool', icon: 'home' })
        },
        onUnload(api) {
          api.navigation.unregister('shared-tool')
        },
      }
    `, `
      module.exports = {
        onLoad(api) {
          api.navigation.unregister('shared-tool')
          api.navigation.register({ id: 'shared-tool', name: 'Replacement' })
          api.navigation.register({ name: 'Companion tool' })
        },
        onUnload(api) {
          api.navigation.unregister('shared-tool')
        },
      }
    `)
    localStorage.setItem('plugin-owned-preferences', '{"visits":4}')
    localStorage.setItem('plugin-companion-preferences', '{"visits":1}')
    const manager = (await import('../utils/PluginManager')).default
    const navigation = (await import('../utils/PluginNavigationManager')).default
    await manager.scanPlugins()
    expect(await manager.loadPlugin('owned')).toBe(true)
    expect(await manager.loadPlugin('companion')).toBe(true)

    expect(navigation.getNavigationItems()).toEqual([
      expect.objectContaining({ id: 'shared-tool', pluginId: 'owned', name: 'Original tool', icon: 'home' }),
      expect.objectContaining({ id: 'plugin-companion-nav', pluginId: 'companion', name: 'Companion tool', icon: 'other' }),
    ])
    expect(localStorage.getItem('plugin-owned-preferences')).toBe('{"visits":5}')
    expect(localStorage.getItem('plugin-companion-preferences')).toBe('{"visits":1}')
    expect(await manager.unloadPlugin('companion')).toBe(true)
    expect(navigation.getNavigationItems().map(item => item.id)).toEqual(['shared-tool'])
    expect(await manager.unloadPlugin('owned')).toBe(true)
    expect(navigation.getNavigationItems()).toEqual([])
    expect(await manager.loadPlugin('owned')).toBe(true)
    expect(localStorage.getItem('plugin-owned-preferences')).toBe('{"visits":6}')
    expect(navigation.getNavigationItems()).toEqual([
      expect.objectContaining({ id: 'shared-tool', pluginId: 'owned', name: 'Original tool', icon: 'home' }),
    ])
    expect(await manager.unloadPlugin('owned')).toBe(true)
    expect(navigation.getNavigationItems()).toEqual([])
  })

  it('loads distinct classic scripts concurrently in one shared global realm', async () => {
    const sourceFor = (id: string) => `
      const pluginName = ${JSON.stringify(id)}
      module.exports = {
        onLoad() { window.__pluginCalls.push(pluginName + ':load') },
        onUnload() { window.__pluginCalls.push(pluginName + ':unload') },
      }
    `
    bridge(sourceFor('owned'), sourceFor('companion'))
    ;(window as any).__pluginCalls = []
    const manager = (await import('../utils/PluginManager')).default
    await manager.scanPlugins()

    const loaded = await Promise.all([manager.loadPlugin('owned'), manager.loadPlugin('companion')])
    expect(loaded).toEqual([true, true])
    expect((window as any).__pluginCalls).toEqual(expect.arrayContaining(['owned:load', 'companion:load']))
    expect(manager.getLoadedPlugins().map(plugin => plugin.id).sort()).toEqual(['companion', 'owned'])

    const unloaded = await Promise.all([manager.unloadPlugin('owned'), manager.unloadPlugin('companion')])
    expect(unloaded).toEqual([true, true])
    expect((window as any).__pluginCalls).toEqual(expect.arrayContaining(['owned:unload', 'companion:unload']))
    expect(manager.getLoadedPlugins()).toEqual([])
  })
})
