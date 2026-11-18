import notificationStore, { type NotificationMessage } from '../fun-ui/feedback/Notification/NotificationStore'

type MessageType = NotificationMessage['type']
type PresenterReceipt = number | string | undefined | null
type ToastReceipt = PresenterReceipt | void

interface ToastOptions {
  silent?: boolean
  persistent?: boolean
  duration?: number
  position?: string
  animation?: string
  sound?: boolean
}

interface ToastRequest extends ToastOptions {
  type: string
  title: string
  message: string
}

type PresentMessage = (title: string, message: string, options: ToastOptions) => PresenterReceipt

interface ToastPresenter extends Partial<Record<MessageType, PresentMessage>> {
  showToast?(request: ToastRequest): PresenterReceipt
}

interface BatchItem {
  success: boolean
  folderName?: string
  fileName?: string
  name?: string
  pagesCount?: number
  error?: string
}

interface AchievementNotice {
  title: string
  description?: string
  icon?: string
}

const fileActions: Record<string, string> = {
  add: '添加',
  delete: '删除',
  move: '移动',
  copy: '复制',
  rename: '重命名',
  upload: '上传',
  download: '下载',
}

const dragActions: Record<string, string> = { add: '添加', import: '导入', upload: '上传' }

class NotificationService {
  toastComponent: unknown = null
  isInitialized = false

  init(presenter: unknown) {
    this.toastComponent = presenter
    this.isInitialized = Boolean(presenter)

    return () => {
      if (this.toastComponent !== presenter) return
      this.toastComponent = null
      this.isInitialized = false
    }
  }

  checkInitialized() {
    if (this.isInitialized && this.toastComponent) return true
    console.warn('通知服务未初始化，请确保通知宿主已挂载')
    return false
  }

  private publish(
    type: string,
    title: string,
    message: string,
    options: ToastOptions,
    method?: MessageType,
  ): PresenterReceipt {
    if (!this.checkInitialized()) return null
    const presenter = this.toastComponent as ToastPresenter
    const presentMessage = method ? presenter[method] : undefined

    let receipt: PresenterReceipt
    if (presentMessage) {
      receipt = presentMessage.call(presenter, title, message, options)
    } else if (presenter.showToast) {
      receipt = presenter.showToast({ type, title, message, ...options })
    } else {
      return null
    }

    // The mounted presenter assigns positive IDs and returns zero after disposal.
    if (receipt === 0 || receipt === null) return null
    if (!options.silent) {
      notificationStore.addMessage({ type: type as MessageType, title, content: message })
    }
    return receipt
  }

  success(title: string, message: string, options: ToastOptions = {}): ToastReceipt {
    return this.publish('success', title, message, options, 'success')
  }

  error(title: string, message: string, options: ToastOptions = {}): ToastReceipt {
    return this.publish('error', title, message, options, 'error')
  }

  warning(title: string, message: string, options: ToastOptions = {}): ToastReceipt {
    return this.publish('warning', title, message, options, 'warning')
  }

  info(title: string, message: string, options: ToastOptions = {}): ToastReceipt {
    return this.publish('info', title, message, options, 'info')
  }

  show(type: string, title: string, message: string, options: Partial<ToastRequest> = {}) {
    return this.publish(type, title, message, options)
  }

  batchResult(title: string, results: readonly BatchItem[], options: ToastOptions = {}) {
    const successes: string[] = []
    const failures: string[] = []
    for (const item of results) {
      const name = item.folderName || item.fileName || item.name || '未知项目'
      if (item.success) {
        const pages = item.pagesCount ? ` (${item.pagesCount}页)` : ''
        successes.push(`${successes.length + 1}. "${name}"${pages}`)
      } else {
        failures.push(`${failures.length + 1}. "${name}": ${item.error || '未知错误'}`)
      }
    }

    const successCount = successes.length
    const failCount = failures.length
    const ok = successes.join('\n')
    const failed = failures.join('\n')
    const delivery = { ...options, persistent: failCount > 0, duration: failCount > 0 ? 8000 : 3000 }

    if (!failCount) {
      return this.show('success', title, `成功处理 ${successCount} 个项目:\n${ok}`, delivery)
    }
    if (!successCount) {
      return this.show('error', title, `所有 ${failCount} 个项目处理失败:\n${failed}`, delivery)
    }

    return this.show(
      'warning',
      title,
      `成功 ${successCount} 个，失败 ${failCount} 个，共 ${results.length} 个项目\n成功项目:\n${ok}\n失败原因:\n${failed}`,
      delivery,
    )
  }

  fileOperation(operation: string, fileName: string, success: boolean, error: string | null = null) {
    const action = fileActions[operation] || operation
    return success
      ? this.show('success', `${action}成功`, `已成功${action} "${fileName}"`)
      : this.show('error', `${action}失败`, `无法${action} "${fileName}"${error ? ': ' + error : ''}`)
  }

  networkRequest(_url: string, success: boolean, error: string | null = null) {
    return success
      ? this.show('success', '请求成功', '已成功连接到服务器')
      : this.show('error', '请求失败', `无法连接到服务器${error ? ': ' + error : ''}`)
  }

  dragDrop(operation: string, count: number, success: boolean, error: string | null = null) {
    const action = dragActions[operation] || operation
    return success
      ? this.show('success', `${action}成功`, `已成功${action} ${count} 个项目`, { duration: 3000, persistent: false })
      : this.show('error', `${action}失败`, `无法${action}项目${error ? ': ' + error : ''}`, { duration: 5000, persistent: true })
  }

  settings(_operation: string, success: boolean, error: string | null = null) {
    return success
      ? this.show('success', '设置已保存', '配置已成功更新')
      : this.show('error', '设置保存失败', `无法保存设置${error ? ': ' + error : ''}`)
  }

  autoSaveSettings(success: boolean, error: string | null = null): ToastReceipt {
    return success
      ? this.show('success', '设置已自动保存', '配置已成功更新', { duration: 2000, silent: true })
      : this.show('error', '设置保存失败', `自动保存失败${error ? ': ' + error : ''}，请手动保存`, { duration: 4000 })
  }

  manualSaveSettings(success: boolean, error: string | null = null) {
    return success
      ? this.show('success', '设置保存成功', '所有设置已成功保存')
      : this.show('error', '设置保存失败', `设置保存失败${error ? ': ' + error : ''}，请重试`)
  }

  achievementUnlocked(achievement: AchievementNotice) {
    return this.show('success', '成就解锁！', `${achievement.title}\n${achievement.description}`, {
      duration: 5000,
      persistent: false,
      position: 'bottom-right',
      animation: 'slide-in-right',
      sound: true,
    })
  }

  achievement(achievement: AchievementNotice): ToastReceipt {
    return this.achievementUnlocked(achievement)
  }

  achievementsUnlocked(achievements: readonly AchievementNotice[]) {
    if (achievements.length === 1) return this.achievementUnlocked(achievements[0])
    const message = achievements.map((achievement, index) => `${index + 1}. ${achievement.title}`).join('\n')
    return this.show('success', `解锁了 ${achievements.length} 个成就！`, message, {
      duration: 6000,
      persistent: false,
      position: 'bottom-right',
      animation: 'slide-in-right',
    })
  }

  native(title: string, message: string, options: NotificationOptions = {}) {
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.showNotification) {
        window.electronAPI.showNotification(title, message)
        return true
      }
      if (typeof Notification === 'undefined' || Notification.permission === 'denied') return false

      if (Notification.permission === 'granted') {
        new Notification(title, { body: message, ...options })
      } else {
        Notification.requestPermission().then(permission => {
          if (permission === 'granted') new Notification(title, { body: message, ...options })
        })
      }
      return true
    } catch (error) {
      console.error('显示系统通知失败:', error)
      return false
    }
  }

  toast(type: string, title: string, message: string, results: readonly BatchItem[] | null = null, options: ToastOptions = {}): ToastReceipt {
    try {
      if (results?.length) return this.batchResult(title, results, options)

      const receipt = this.show(type, title, message, options)
      if (!receipt) this.native(title, message)
      return receipt
    } catch (error) {
      console.error('显示 Toast 通知失败:', error)
      this.native(title, message)
      return null
    }
  }

  testNotifications() {
    if (!this.checkInitialized()) return null
    this.success('测试成功', '这是一个测试成功消息')
    this.error('测试错误', '这是一个测试错误消息')
    this.warning('测试警告', '这是一个测试警告消息')
    this.info('测试信息', '这是一个测试信息消息')
    return true
  }

  getMessageCenter() {
    return this.checkInitialized() ? this.toastComponent : null
  }
}

export default new NotificationService()
