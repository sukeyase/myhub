// Modified for myhub. Navigation retains the plugin ID that owns each item.
interface PluginNavigationItem {
  id: string
  name: string
  icon: string
  onClick: () => void
  pluginId: string
}

const items = new Map<string, PluginNavigationItem>()

function publish() {
  window.dispatchEvent(new CustomEvent('plugin-navigation-updated'))
}

function getNavigationItemsByPluginId(pluginId: string) {
  return [...items.values()].filter(item => item.pluginId === pluginId)
}

export default {
  register(item: PluginNavigationItem) {
    const existing = items.get(item.id)
    if (existing && existing.pluginId !== item.pluginId) return
    items.set(item.id, item)
    publish()
  },
  unregister(id: string, pluginId: string) {
    if (items.get(id)?.pluginId === pluginId && items.delete(id)) publish()
  },
  getNavigationItems() {
    return [...items.values()]
  },
  getNavigationItemsByPluginId,
  clearByPluginId(pluginId: string) {
    const owned = getNavigationItemsByPluginId(pluginId)
    for (const item of owned) items.delete(item.id)
    if (owned.length) publish()
  },
}
