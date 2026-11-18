type AlertType = 'info' | 'success' | 'warning' | 'error'
type AlertOptions = { message: string; title?: string; type?: AlertType }
type AlertHost = { showAlert?(title: string, message: string, type: AlertType, closed: () => void): void }

const alerts = {
  alertComponent: null as AlertHost | null,
  isInitialized: false,

  init(component: AlertHost | null) {
    alerts.alertComponent = component
    alerts.isInitialized = true
  },

  checkInitialized() {
    return alerts.isInitialized && typeof alerts.alertComponent?.showAlert === 'function'
  },

  async show(input: AlertOptions | string): Promise<void> {
    const options = typeof input === 'string' ? { message: input } : input
    const target = alerts.checkInitialized() ? alerts.alertComponent : null
    const presentAlert = target?.showAlert
    if (!presentAlert) {
      window.alert(options.message)
      return
    }

    await new Promise<void>(resolve => {
      presentAlert.call(target, options.title || '提示', options.message || '', options.type || 'info', resolve)
    })
  },

  info(message: string, title = '提示') {
    return alerts.show({ message, title, type: 'info' })
  },

  success(message: string, title = '成功') {
    return alerts.show({ message, title, type: 'success' })
  },

  warning(message: string, title = '警告') {
    return alerts.show({ message, title, type: 'warning' })
  },

  error(message: string, title = '错误') {
    return alerts.show({ message, title, type: 'error' })
  },

  alert(message: string) {
    return alerts.show(message)
  }
}

export default alerts
