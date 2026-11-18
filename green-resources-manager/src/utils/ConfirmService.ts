interface ConfirmOptions {
  title?: string
  message: string
  defaultCancel?: boolean
}

interface ConfirmHost {
  showConfirm(title: string, message: string, answer: (confirmed: boolean) => void, defaultCancel: boolean): void
}

const confirmService = {
  confirmComponent: null as unknown,
  isInitialized: false,

  init(target: unknown) {
    this.confirmComponent = target
    this.isInitialized = Boolean(target)
  },

  release(target: unknown) {
    if (this.confirmComponent !== target) return
    this.confirmComponent = null
    this.isInitialized = false
  },

  checkInitialized() {
    if (!this.isInitialized) return false
    const candidate = this.confirmComponent as Partial<ConfirmHost> | null
    return typeof candidate?.showConfirm === 'function'
  },

  show(options: ConfirmOptions | string): Promise<boolean> {
    const { title = '确认', message, defaultCancel = true } = typeof options === 'string'
      ? { message: options }
      : options
    const target = this.checkInitialized() ? this.confirmComponent as ConfirmHost : null
    return new Promise(resolve => {
      if (!target) {
        resolve(window.confirm(message || ''))
        return
      }
      target.showConfirm(title || '确认', message || '', resolve, defaultCancel)
    })
  },

  confirm(message: string, title = '确认', defaultCancel = true): Promise<boolean> {
    return confirmService.show({ title, message, defaultCancel })
  },
}

export default confirmService
