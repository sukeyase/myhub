// Modified for myhub. Plugin navigation is scoped to the owning plugin.
import notificationService from './NotificationService'
import navigationManager from './PluginNavigationManager'

type NotificationOptions = NonNullable<Parameters<typeof notificationService.show>[3]>

interface CustomView {
  title: string
  content: string
  onMount?: (container: HTMLElement) => void
}

interface NavigationOptions {
  id?: string
  name?: string
  icon?: string
  onClick?: () => void
}

export function createPluginAPI(pluginId: string) {
  const storagePrefix = `plugin-${pluginId}-`
  const storageKey = (key: string) => storagePrefix + key
  const defaultNavigationId = storagePrefix + 'nav'

  function reportFailure(operation: string, error: unknown) {
    console.error(`[插件 ${pluginId}] ${operation}失败:`, error)
  }

  return {
    ui: {
      showNotification(title: string, type = 'info', options: NotificationOptions = {}) {
        try {
          notificationService.show(type, title, options.message || '', options)
        } catch (error) {
          reportFailure('显示通知', error)
        }
      },

      showCustomView(config: CustomView) {
        try {
          const { title, content, onMount } = config
          window.dispatchEvent(new CustomEvent('plugin-show-custom-view', {
            detail: { pluginId, title, content, onMount },
          }))
        } catch (error) {
          reportFailure('显示自定义视图', error)
        }
      },
    },

    storage: {
      async get(key: string) {
        try {
          const stored = localStorage.getItem(storageKey(key))
          return stored === null ? null : JSON.parse(stored)
        } catch (error) {
          reportFailure('读取存储', error)
          return null
        }
      },

      async set(key: string, value: unknown) {
        try {
          localStorage.setItem(storageKey(key), JSON.stringify(value))
        } catch (error) {
          reportFailure('写入存储', error)
          throw error
        }
      },

      async remove(key: string) {
        try {
          localStorage.removeItem(storageKey(key))
        } catch (error) {
          reportFailure('删除存储', error)
          throw error
        }
      },
    },

    navigation: {
      register(config: NavigationOptions) {
        try {
          const id = config.id || defaultNavigationId
          navigationManager.register({
            id,
            name: config.name || '未命名',
            icon: config.icon || 'other',
            onClick: config.onClick || (() => {}),
            pluginId,
          })
        } catch (error) {
          reportFailure('注册导航项', error)
        }
      },

      unregister(id: string) {
        try {
          navigationManager.unregister(id, pluginId)
        } catch (error) {
          reportFailure('取消注册导航项', error)
        }
      },
    },
  }
}
