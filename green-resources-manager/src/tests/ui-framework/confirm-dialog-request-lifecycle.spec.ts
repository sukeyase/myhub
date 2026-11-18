import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import FunConfirmDialog from '../../fun-ui/feedback/ConfirmDialog/FunConfirmDialog.vue'

function createCallerCallback() {
  return vi.fn((_result: boolean): void => undefined)
}

type ConfirmDialogHost = VueWrapper<InstanceType<typeof FunConfirmDialog>>
type CallerCallback = ReturnType<typeof createCallerCallback>

async function withOwnedConfirmDialog(
  callerCallback: CallerCallback,
  run: (host: ConfirmDialogHost, unmountOwnedHost: () => void) => Promise<void>,
): Promise<void> {
  const mountTarget = document.createElement('div')
  const focusedBefore = document.activeElement as HTMLElement | null
  let host: ConfirmDialogHost | null = null
  let hostUnmounted = false
  const unmountOwnedHost = (): void => {
    if (hostUnmounted) return
    hostUnmounted = true
    host?.unmount()
  }

  try {
    document.body.appendChild(mountTarget)
    host = mount(FunConfirmDialog, { attachTo: mountTarget })
    await run(host, unmountOwnedHost)
  } finally {
    try {
      unmountOwnedHost()
    } finally {
      try {
        await flushPromises()
      } finally {
        try {
          if (mountTarget.parentNode === document.body) {
            document.body.removeChild(mountTarget)
          }
        } finally {
          try {
            if (focusedBefore && focusedBefore !== document.body && focusedBefore.isConnected) {
              focusedBefore.focus()
            }
          } finally {
            callerCallback.mockClear()
          }
        }
      }
    }
  }
}

describe('FunConfirmDialog public showConfirm request lifecycle', () => {
  it('settles an unhandled public request as false on unmount exactly once', async () => {
    const callerCallback = createCallerCallback()

    await withOwnedConfirmDialog(callerCallback, async (host, unmountOwnedHost) => {
      host.vm.showConfirm('确认', '卸载时尚未处理的请求', callerCallback)
      await flushPromises()

      expect(host.find('.fun-confirm-overlay').exists()).toBe(true)

      unmountOwnedHost()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()

      expect(callerCallback).toHaveBeenCalledTimes(1)
      expect(callerCallback).toHaveBeenCalledWith(false)
    })
  })

  it('keeps the confirmed result true and does not call back again after unmount or Escape', async () => {
    const callerCallback = createCallerCallback()

    await withOwnedConfirmDialog(callerCallback, async (host, unmountOwnedHost) => {
      host.vm.showConfirm('确认', '确定按钮应返回 true', callerCallback)
      await flushPromises()

      expect(host.find('.fun-confirm-overlay').exists()).toBe(true)
      await host.find('button.fun-confirm__button--confirm').trigger('click')
      await flushPromises()

      expect(callerCallback).toHaveBeenCalledTimes(1)
      expect(callerCallback).toHaveBeenCalledWith(true)

      unmountOwnedHost()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()

      expect(callerCallback).toHaveBeenCalledTimes(1)
      expect(callerCallback).toHaveBeenCalledWith(true)
    })
  })

  it('keeps the cancelled result false and does not call back again after unmount or Escape', async () => {
    const callerCallback = createCallerCallback()

    await withOwnedConfirmDialog(callerCallback, async (host, unmountOwnedHost) => {
      host.vm.showConfirm('确认', '取消按钮应返回 false', callerCallback)
      await flushPromises()

      expect(host.find('.fun-confirm-overlay').exists()).toBe(true)
      await host.find('button.fun-confirm__button--cancel').trigger('click')
      await flushPromises()

      expect(callerCallback).toHaveBeenCalledTimes(1)
      expect(callerCallback).toHaveBeenCalledWith(false)

      unmountOwnedHost()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()

      expect(callerCallback).toHaveBeenCalledTimes(1)
      expect(callerCallback).toHaveBeenCalledWith(false)
    })
  })
})
