import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import FunConfirmDialog from '../../fun-ui/feedback/ConfirmDialog/FunConfirmDialog.vue'

function createCallerCallback() {
  return vi.fn((_result: boolean): void => undefined)
}

type ConfirmDialogHost = VueWrapper<InstanceType<typeof FunConfirmDialog>>
type CallerCallback = ReturnType<typeof createCallerCallback>

async function withOwnedConfirmDialog(
  callerCallbacks: CallerCallback[],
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
            if (focusedBefore?.isConnected) focusedBefore.focus()
          } finally {
            for (const callerCallback of callerCallbacks) callerCallback.mockClear()
          }
        }
      }
    }
  }
}

function dispatchEscape(): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
}

describe('FunConfirmDialog public showConfirm overlap ownership', () => {
  it('settles a replaced request as false and keeps the latest request visible', async () => {
    const callerCallbacks: CallerCallback[] = []

    await withOwnedConfirmDialog(callerCallbacks, async (host, unmountOwnedHost) => {
      const callbackA = createCallerCallback()
      const callbackB = createCallerCallback()
      callerCallbacks.push(callbackA, callbackB)

      host.vm.showConfirm('Request A', 'Message A', callbackA)
      await flushPromises()

      host.vm.showConfirm('Request B', 'Message B', callbackB)
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackA).toHaveBeenCalledWith(false)
      expect(callbackB).not.toHaveBeenCalled()
      expect(host.find('.fun-confirm-overlay').exists()).toBe(true)
      expect(host.find('.fun-confirm__message').text()).toBe('Message B')

      await host.find('button.fun-confirm__button--confirm').trigger('click')
      await flushPromises()

      expect(callbackB).toHaveBeenCalledTimes(1)
      expect(callbackB).toHaveBeenCalledWith(true)

      dispatchEscape()
      unmountOwnedHost()
      dispatchEscape()
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackB).toHaveBeenCalledTimes(1)
    })
  })

  it('preserves a new request opened synchronously by the confirmed caller callback', async () => {
    const callerCallbacks: CallerCallback[] = []

    await withOwnedConfirmDialog(callerCallbacks, async (host, unmountOwnedHost) => {
      const callbackB = createCallerCallback()
      const callbackA = vi.fn((result: boolean): void => {
        if (result) host.vm.showConfirm('Request B', 'Message B', callbackB)
      })
      callerCallbacks.push(callbackA, callbackB)

      host.vm.showConfirm('Request A', 'Message A', callbackA)
      await flushPromises()

      await host.find('button.fun-confirm__button--confirm').trigger('click')
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackA).toHaveBeenCalledWith(true)
      expect(host.find('.fun-confirm-overlay').exists()).toBe(true)
      expect(host.find('.fun-confirm__message').text()).toBe('Message B')

      await host.find('button.fun-confirm__button--cancel').trigger('click')
      await flushPromises()

      expect(callbackB).toHaveBeenCalledTimes(1)
      expect(callbackB).toHaveBeenCalledWith(false)

      dispatchEscape()
      unmountOwnedHost()
      dispatchEscape()
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackA).toHaveBeenCalledWith(true)
      expect(callbackB).toHaveBeenCalledTimes(1)
      expect(callbackB).toHaveBeenCalledWith(false)
    })
  })

  it('preserves a new request opened synchronously by the cancelled caller callback', async () => {
    const callerCallbacks: CallerCallback[] = []

    await withOwnedConfirmDialog(callerCallbacks, async (host, unmountOwnedHost) => {
      const callbackB = createCallerCallback()
      const callbackA = vi.fn((result: boolean): void => {
        if (!result) host.vm.showConfirm('Request B', 'Message B', callbackB)
      })
      callerCallbacks.push(callbackA, callbackB)

      host.vm.showConfirm('Request A', 'Message A', callbackA)
      await flushPromises()

      await host.find('button.fun-confirm__button--cancel').trigger('click')
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackA).toHaveBeenCalledWith(false)
      expect(host.find('.fun-confirm-overlay').exists()).toBe(true)
      expect(host.find('.fun-confirm__message').text()).toBe('Message B')

      await host.find('button.fun-confirm__button--confirm').trigger('click')
      await flushPromises()

      expect(callbackB).toHaveBeenCalledTimes(1)
      expect(callbackB).toHaveBeenCalledWith(true)

      dispatchEscape()
      unmountOwnedHost()
      dispatchEscape()
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackA).toHaveBeenCalledWith(false)
      expect(callbackB).toHaveBeenCalledTimes(1)
      expect(callbackB).toHaveBeenCalledWith(true)
    })
  })

  it('settles an ordinary confirmation as true exactly once', async () => {
    const callerCallbacks: CallerCallback[] = []

    await withOwnedConfirmDialog(callerCallbacks, async (host, unmountOwnedHost) => {
      const callbackA = createCallerCallback()
      callerCallbacks.push(callbackA)

      host.vm.showConfirm('Request A', 'Message A', callbackA)
      await flushPromises()

      await host.find('button.fun-confirm__button--confirm').trigger('click')
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackA).toHaveBeenCalledWith(true)

      dispatchEscape()
      unmountOwnedHost()
      dispatchEscape()
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackA).toHaveBeenCalledWith(true)
    })
  })

  it('settles an ordinary cancellation as false exactly once', async () => {
    const callerCallbacks: CallerCallback[] = []

    await withOwnedConfirmDialog(callerCallbacks, async (host, unmountOwnedHost) => {
      const callbackA = createCallerCallback()
      callerCallbacks.push(callbackA)

      host.vm.showConfirm('Request A', 'Message A', callbackA)
      await flushPromises()

      await host.find('button.fun-confirm__button--cancel').trigger('click')
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackA).toHaveBeenCalledWith(false)

      dispatchEscape()
      unmountOwnedHost()
      dispatchEscape()
      await flushPromises()

      expect(callbackA).toHaveBeenCalledTimes(1)
      expect(callbackA).toHaveBeenCalledWith(false)
    })
  })
})
