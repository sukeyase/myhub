import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import GlobalDialogHost from '../../components/app-shell/GlobalDialogHost.vue'
import FunConfirmDialog from '../../fun-ui/feedback/ConfirmDialog/FunConfirmDialog.vue'
import i18n from '../../locales'
import {
  getInsertDriveDialog,
  registerInsertDriveDialog,
  unregisterInsertDriveDialog,
} from '../../services/dialogRegistry'
import alertService from '../../utils/AlertService'
import confirmService from '../../utils/ConfirmService'
import notificationService from '../../utils/NotificationService'

type HostWrapper = VueWrapper

function createNativeConfirmMock() {
  return vi.fn((_message?: string): boolean => false)
}

type NativeConfirmMock = ReturnType<typeof createNativeConfirmMock>

interface OwnedHostHarness {
  mountHost: () => Promise<HostWrapper>
  unmountHost: (host: HostWrapper) => void
  trackRequest: (request: Promise<boolean>) => Promise<boolean>
  nativeConfirm: NativeConfirmMock
}

async function withOwnedGlobalDialogHosts(
  run: (harness: OwnedHostHarness) => Promise<void>,
): Promise<void> {
  const confirmBefore = {
    component: confirmService.confirmComponent,
    isInitialized: confirmService.isInitialized,
  }
  const alertBefore = {
    component: alertService.alertComponent,
    isInitialized: alertService.isInitialized,
  }
  const notificationBefore = {
    component: notificationService.toastComponent,
    isInitialized: notificationService.isInitialized,
  }
  const insertDriveDialogBefore = getInsertDriveDialog()
  const originalConfirmDescriptor = Object.getOwnPropertyDescriptor(window, 'confirm')
  const bodyChildrenBefore = [...document.body.childNodes]
  const activeElementBefore = document.activeElement as HTMLElement | null
  const nativeConfirm = createNativeConfirmMock()
  const ownedHosts: HostWrapper[] = []
  const ownedMountTargets: HTMLElement[] = []
  const ownedRequests: Promise<boolean>[] = []
  const unmountedHosts = new WeakSet<HostWrapper>()
  let nativeConfirmInstallAttempted = false

  const mountHost = async (): Promise<HostWrapper> => {
    const mountTarget = document.createElement('div')
    ownedMountTargets.push(mountTarget)
    document.body.appendChild(mountTarget)

    const host = mount(GlobalDialogHost, {
      props: {
        notificationTarget: null,
        showVersionModal: false,
        isFolderWindow: true,
      },
      global: {
        plugins: [i18n],
        components: {
          'fun-confirm-dialog': FunConfirmDialog,
        },
        stubs: {
          InsertDriveDialog: { template: '<div class="stub-insert-drive" />' },
          FunModal: { template: '<div class="stub-modal"><slot /><slot name="footer" /></div>' },
          ChangelogEntryCard: { template: '<div class="stub-changelog" />' },
          'fun-notification': { template: '<div class="stub-notification" />' },
          'fun-alert': { template: '<div class="stub-alert" />' },
        },
      },
      attachTo: mountTarget,
    })
    ownedHosts.push(host)
    await flushPromises()
    return host
  }

  const unmountHost = (host: HostWrapper): void => {
    if (unmountedHosts.has(host)) return
    unmountedHosts.add(host)
    host.unmount()
  }

  const trackRequest = (request: Promise<boolean>): Promise<boolean> => {
    ownedRequests.push(request)
    return request
  }

  try {
    nativeConfirmInstallAttempted = true
    Object.defineProperty(window, 'confirm', originalConfirmDescriptor
      ? {
          configurable: originalConfirmDescriptor.configurable,
          enumerable: originalConfirmDescriptor.enumerable,
          writable: Object.prototype.hasOwnProperty.call(originalConfirmDescriptor, 'writable')
            ? Boolean(originalConfirmDescriptor.writable)
            : true,
          value: nativeConfirm,
        }
      : { configurable: true, enumerable: true, writable: true, value: nativeConfirm })

    await run({ mountHost, unmountHost, trackRequest, nativeConfirm })
  } finally {
    try {
      if (ownedRequests.length > 0) {
        // Use the real dialog Escape path so even an assertion failure releases this case's request.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await flushPromises()
        await Promise.all(ownedRequests)
      }
    } finally {
      try {
        for (const host of [...ownedHosts].reverse()) unmountHost(host)
      } finally {
        try {
          await flushPromises()
        } finally {
          try {
            for (const mountTarget of ownedMountTargets) {
              if (mountTarget.parentNode === document.body) document.body.removeChild(mountTarget)
            }
          } finally {
            try {
              confirmService.confirmComponent = confirmBefore.component
              confirmService.isInitialized = confirmBefore.isInitialized
              alertService.alertComponent = alertBefore.component
              alertService.isInitialized = alertBefore.isInitialized
              notificationService.toastComponent = notificationBefore.component
              notificationService.isInitialized = notificationBefore.isInitialized

              if (insertDriveDialogBefore) registerInsertDriveDialog(insertDriveDialogBefore)
              else unregisterInsertDriveDialog()
            } finally {
              try {
                if (nativeConfirmInstallAttempted) {
                  if (originalConfirmDescriptor) {
                    Object.defineProperty(window, 'confirm', originalConfirmDescriptor)
                  } else if (!Reflect.deleteProperty(window, 'confirm')) {
                    throw new Error('本用例新增的 window.confirm own property 未能删除')
                  }
                }
              } finally {
                if (activeElementBefore?.isConnected) activeElementBefore.focus()
                const bodyChildrenAfter = [...document.body.childNodes]
                expect(bodyChildrenAfter).toHaveLength(bodyChildrenBefore.length)
                bodyChildrenBefore.forEach((node, index) => {
                  expect(bodyChildrenAfter[index]).toBe(node)
                })
              }
            }
          }
        }
      }
    }
  }
}

describe('GlobalDialogHost ConfirmService ownership lifecycle', () => {
  it('disables the public confirm service after the only host unmounts', async () => {
    await withOwnedGlobalDialogHosts(async ({ mountHost, unmountHost, trackRequest, nativeConfirm }) => {
      const host = await mountHost()
      expect(confirmService.checkInitialized()).toBe(true)

      unmountHost(host)
      const initializedAfterUnmount = confirmService.checkInitialized()
      const message = '宿主卸载后应安全降级为原生取消'
      const request = trackRequest(confirmService.show(message))

      if (initializedAfterUnmount) {
        // The current stale-component path needs the real Escape handler to settle safely.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await flushPromises()
      }

      expect(await request).toBe(false)
      expect(initializedAfterUnmount).toBe(false)
      expect(nativeConfirm).toHaveBeenCalledTimes(1)
      expect(nativeConfirm).toHaveBeenCalledWith(message)
    })
  })

  it('keeps the newer host usable when an older host unmounts', async () => {
    await withOwnedGlobalDialogHosts(async ({ mountHost, unmountHost, trackRequest, nativeConfirm }) => {
      const hostA = await mountHost()
      const hostB = await mountHost()
      unmountHost(hostA)

      const message = '新宿主应继续拥有确认请求'
      const request = trackRequest(confirmService.confirm(message))
      await flushPromises()

      const dialogB = hostB.findComponent(FunConfirmDialog)
      expect(dialogB.exists()).toBe(true)
      expect(dialogB.find('.fun-confirm-overlay').exists()).toBe(true)
      await dialogB.find('button.fun-confirm__button--cancel').trigger('click')

      expect(await request).toBe(false)
      expect(dialogB.emitted('cancel')).toHaveLength(1)
      expect(nativeConfirm).not.toHaveBeenCalled()
    })
  })

  it('resolves a normal host request true once and releases service ownership on unmount', async () => {
    await withOwnedGlobalDialogHosts(async ({ mountHost, unmountHost, trackRequest, nativeConfirm }) => {
      const host = await mountHost()
      const message = '当前宿主确认应返回 true'
      const request = trackRequest(confirmService.confirm(message))
      const observedResults: boolean[] = []
      request.then((result) => observedResults.push(result))
      await flushPromises()

      const dialog = host.findComponent(FunConfirmDialog)
      expect(dialog.find('.fun-confirm-overlay').exists()).toBe(true)
      await dialog.find('button.fun-confirm__button--confirm').trigger('click')
      expect(await request).toBe(true)
      await flushPromises()
      expect(dialog.emitted('confirm')).toHaveLength(1)
      expect(observedResults).toEqual([true])

      unmountHost(host)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()

      expect(observedResults).toEqual([true])
      expect(confirmService.checkInitialized()).toBe(false)
      expect(nativeConfirm).not.toHaveBeenCalled()
    })
  })
})
