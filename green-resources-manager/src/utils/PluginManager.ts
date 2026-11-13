import navigation from './PluginNavigationManager'

type PluginInfo = {
  id: string
  name: string
  version: string
  description?: string
  author?: string
  entry: string
  tags?: string[]
  icon?: string
  path: string
  enabled: boolean
  manifestPath: string
}

type PluginHooks = {
  onLoad?: (api: PluginApi) => unknown
  onUnload?: (api: PluginApi) => unknown
}

type PluginApi = ReturnType<typeof import('./PluginAPI').createPluginAPI>
type LoadedPlugin = { id: string; info: PluginInfo; instance: PluginHooks; api: PluginApi; loaded: true }

const plugins = new Map<string, PluginInfo>()
const active = new Map<string, LoadedPlugin>()
const transitions = new Map<string, Promise<boolean>>()
const enabledKey = (id: string) => 'plugin-' + id + '-enabled'

function isEnabled(id: string) {
  try {
    return localStorage.getItem(enabledKey(id)) === 'true'
  } catch {
    return false
  }
}

function localEntry(value: unknown, fallback = '') {
  if (typeof value !== 'string' || !value || /^(?:[\\/]|[a-z]:)/i.test(value)) return fallback
  const segments = value.split(/[\\/]/)
  return segments.every(part => part && part !== '.' && part !== '..' && !part.includes(':'))
    ? segments.join('/')
    : fallback
}

async function scanPlugins(): Promise<PluginInfo[]> {
  const api = window.electronAPI
  if (!api?.listFiles || !api.readJsonFile) return []
  let root = ''
  try {
    const found = await api.getAppRootPath?.()
    if (typeof found === 'string') root = found
    else if (found?.success && found.path) root = found.path
  } catch {
    // The bridge can still resolve a relative mods directory.
  }

  const base = root ? root.replace(/[\\/]+$/, '') + '/mods' : 'mods'
  const found = new Map<string, PluginInfo>()
  try {
    const result = await api.listFiles(base)
    for (const entry of result?.success && Array.isArray(result.files) ? result.files : []) {
      const leaf = localEntry(entry)
      if (!leaf || leaf.includes('/') || leaf.includes('.')) continue
      const path = base + '/' + leaf
      const manifestPath = path + '/manifest.json'
      try {
        const read = await api.readJsonFile(manifestPath)
        const manifest = read?.success ? read.data : null
        if (!manifest || typeof manifest.id !== 'string' || !manifest.id
          || typeof manifest.name !== 'string' || !manifest.name
          || typeof manifest.version !== 'string' || !manifest.version || found.has(manifest.id)) continue
        const entryPath = manifest.entry == null ? 'index.js' : localEntry(manifest.entry)
        if (!entryPath) continue
        const info = { ...manifest, path, manifestPath, entry: entryPath, enabled: isEnabled(manifest.id) }
        found.set(info.id, info)
      } catch {
        // A malformed local manifest does not affect the other folders.
      }
    }
  } catch {
    return []
  }

  plugins.clear()
  for (const [id, plugin] of found) plugins.set(id, plugin)
  return [...plugins.values()]
}

function serialize(id: string, operation: () => Promise<boolean>) {
  const pending = (transitions.get(id) ?? Promise.resolve(true)).then(operation, operation)
  transitions.set(id, pending)
  void pending.finally(() => {
    if (transitions.get(id) === pending) transitions.delete(id)
  }).catch(() => undefined)
  return pending
}

async function start(id: string): Promise<boolean> {
  if (active.has(id)) return true
  const info = plugins.get(id)
  const bridge = window.electronAPI
  if (!info || !bridge?.readTextFile) return false

  try {
    const source = await bridge.readTextFile(info.path + '/' + info.entry)
    if (!source?.success || !source.content) return false
    const { createPluginAPI } = await import('./PluginAPI')
    const api = createPluginAPI(id)

    // Local mods are trusted executable code. Retain the existing module format.
    const module = { exports: {} }
    const body = source.content.replace(/export\s+default\s+/g, 'module.exports = ')
    new Function('module', 'exports', body)(module, module.exports)
    const instance = module.exports as PluginHooks
    if (!instance || typeof instance !== 'object' || Object.keys(instance).length === 0) return false
    await instance.onLoad?.(api)
    active.set(id, { id, info, instance, api, loaded: true })
    return true
  } catch {
    navigation.clearByPluginId(id)
    return false
  }
}

async function stop(id: string): Promise<boolean> {
  const plugin = active.get(id)
  if (!plugin) return true
  try {
    await plugin.instance.onUnload?.(plugin.api)
  } catch {
    // Navigation still needs to be cleared after a failed teardown.
  }
  active.delete(id)
  navigation.clearByPluginId(id)
  return true
}

function loadPlugin(id: string) {
  return serialize(id, () => start(id))
}

function unloadPlugin(id: string) {
  return serialize(id, () => stop(id))
}

export default {
  scanPlugins,
  loadPlugin,
  unloadPlugin,
  setPluginEnabled(id: string, enabled: boolean) {
    return serialize(id, async () => {
      const plugin = plugins.get(id)
      if (!plugin) return false
      if (plugin.enabled === enabled) return true
      const updated = enabled ? await start(id) : await stop(id)
      if (!updated) return false
      try {
        localStorage.setItem(enabledKey(id), String(enabled))
        plugin.enabled = enabled
        return true
      } catch {
        if (enabled) await stop(id)
        else await start(id)
        return false
      }
    })
  },
  async loadEnabledPlugins() {
    for (const plugin of plugins.values()) {
      if (plugin.enabled) await loadPlugin(plugin.id)
    }
  },
  getLoadedPlugin: (id: string) => active.get(id),
  getLoadedPlugins: () => [...active.values()],
  getPlugins: () => [...plugins.values()],
  getPlugin: (id: string) => plugins.get(id),
}
