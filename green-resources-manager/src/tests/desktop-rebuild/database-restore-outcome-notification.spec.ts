import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'
import GlobalDialogHost from '../../components/app-shell/GlobalDialogHost.vue'
import { subscribeDatabaseRestoreOutcome } from '../../composables/useDatabaseRestoreOutcome'
import FunNotification from '../../fun-ui/feedback/Notification/FunNotification.vue'
import notificationStore from '../../fun-ui/feedback/Notification/NotificationStore'
import notificationService from '../../utils/NotificationService'
import alertService from '../../utils/AlertService'
import confirmService from '../../utils/ConfirmService'
import { getInsertDriveDialog, registerInsertDriveDialog, unregisterInsertDriveDialog } from '../../services/dialogRegistry'
import i18n from '../../locales'
import enSettings from '../../locales/en/settings.json'
import zhCNSettings from '../../locales/zh-CN/settings.json'
import zhTWSettings from '../../locales/zh-TW/settings.json'
import jaSettings from '../../locales/ja/settings.json'
import type { DatabaseRestoreOutcome, DatabaseRestoreOutcomeCommands } from '../../types/databaseSnapshot'

const outcome: DatabaseRestoreOutcome = {
  initiatingRequestId: '00000000-0000-4000-8000-000000000001',
  requestId: '00000000-0000-4000-8000-000000000002',
  outcome: 'restored',
  scope: 'database-only',
}
const success = (result: DatabaseRestoreOutcome | null = outcome) => ({ ok: true as const, result })
const identity = { initiatingRequestId: outcome.initiatingRequestId, requestId: outcome.requestId }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const cleanups: Array<() => void> = []

function bridge() {
  let callback = () => {}
  const unsubscribe = vi.fn()
  const api = {
    databaseRestoreGetOutcome: vi.fn(async (): Promise<unknown> => success()),
    databaseRestoreAcknowledgeOutcome: vi.fn(async (): Promise<unknown> => ({ ok: true })),
    onDatabaseRestoreOutcomeReady: vi.fn((listener: () => void) => {
      callback = listener
      return unsubscribe
    }),
  }
  return { api, unsubscribe, ready: () => callback() }
}

function start(value: ReturnType<typeof bridge>, notify = vi.fn((): number | null | undefined => 1)) {
  const stop = subscribeDatabaseRestoreOutcome(value.api as DatabaseRestoreOutcomeCommands, notify)
  cleanups.push(stop)
  return { notify, stop }
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  vi.restoreAllMocks()
})

describe('database restore outcome notification delivery', () => {
  it.each(['restored', 'rolled-back'] as const)('shows %s before acknowledging its exact identity', async (state) => {
    const value = bridge()
    const result = { ...outcome, outcome: state }
    value.api.databaseRestoreGetOutcome.mockResolvedValue(success(result))
    const notify = vi.fn(() => {
      expect(value.api.databaseRestoreAcknowledgeOutcome).not.toHaveBeenCalled()
      return 4
    })
    start(value, notify)
    await flushPromises()
    expect(notify).toHaveBeenCalledExactlyOnceWith(result)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledExactlyOnceWith(identity)
    expect(value.api.onDatabaseRestoreOutcomeReady.mock.invocationCallOrder[0])
      .toBeLessThan(value.api.databaseRestoreGetOutcome.mock.invocationCallOrder[0])
  })

  it.each([
    undefined, null, {}, { ok: false, code: 'NOT_READY' }, { ok: true, result: null },
    { ok: true }, { ok: 'true', result: outcome }, { ok: true, result: [] },
    { ok: true, result: { ...outcome, initiatingRequestId: '' } },
    { ok: true, result: { ...outcome, initiatingRequestId: 1 } },
    { ok: true, result: { ...outcome, requestId: '   ' } },
    { ok: true, result: { ...outcome, requestId: null } },
    { ok: true, result: { ...outcome, initiatingRequestId: 'fixture-only-not-a-uuid' } },
    { ok: true, result: { ...outcome, requestId: '00000000-0000-4000-8000-00000000000A' } },
    { ok: true, result: { ...outcome, scope: 'full-backup' } },
    { ok: true, result: { ...outcome, outcome: 'exit-pending' } },
    { ok: true, result: { ...outcome, outcome: 'failed' } },
    { ok: true, result: { ...outcome, extra: 'unexpected' } },
  ])('does not invent success or acknowledge an absent/invalid outcome: %j', async (response) => {
    const value = bridge()
    value.api.databaseRestoreGetOutcome.mockResolvedValue(response)
    const { notify } = start(value)
    await flushPromises()
    expect(notify).not.toHaveBeenCalled()
    expect(value.api.databaseRestoreAcknowledgeOutcome).not.toHaveBeenCalled()
  })

  it('coalesces ready events during a pending query and rereads without concurrent queries', async () => {
    const value = bridge()
    const gate = deferred<unknown>()
    value.api.databaseRestoreGetOutcome.mockImplementationOnce(() => gate.promise)
    const { notify } = start(value)
    value.ready()
    value.ready()
    expect(value.api.databaseRestoreGetOutcome).toHaveBeenCalledTimes(1)
    gate.resolve(success(null))
    await flushPromises()
    expect(value.api.databaseRestoreGetOutcome).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenCalledExactlyOnceWith(outcome)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledTimes(1)
  })

  it('does not query until subscription returns, including a synchronous ready callback', async () => {
    const value = bridge()
    value.api.onDatabaseRestoreOutcomeReady.mockImplementationOnce((callback) => {
      callback()
      expect(value.api.databaseRestoreGetOutcome).not.toHaveBeenCalled()
      return value.unsubscribe
    })
    start(value)
    await flushPromises()
    expect(value.api.databaseRestoreGetOutcome).toHaveBeenCalledTimes(1)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledTimes(1)
  })

  it('does not redisplay or reacknowledge a repeated ready event after successful delivery', async () => {
    const value = bridge()
    const { notify } = start(value)
    await flushPromises()
    value.ready()
    value.ready()
    await flushPromises()
    expect(notify).toHaveBeenCalledTimes(1)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledTimes(1)
  })

  it.each(['refused', 'rejected', 'malformed'] as const)('retries a %s acknowledgment on later ready without redisplay', async (failure) => {
    const value = bridge()
    if (failure === 'rejected') value.api.databaseRestoreAcknowledgeOutcome.mockRejectedValueOnce(new Error('fixture'))
    else value.api.databaseRestoreAcknowledgeOutcome.mockResolvedValueOnce(failure === 'refused' ? { ok: false, code: 'WRITE_FAILED' } : null)
    const { notify } = start(value)
    await flushPromises()
    expect(value.api.databaseRestoreGetOutcome).toHaveBeenCalledTimes(1)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledTimes(1)
    value.ready()
    await flushPromises()
    expect(notify).toHaveBeenCalledTimes(1)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledTimes(2)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenLastCalledWith(identity)
  })

  it('serializes events during acknowledgment and retries a failed ack after it settles', async () => {
    const value = bridge()
    const ack = deferred<unknown>()
    value.api.databaseRestoreAcknowledgeOutcome.mockImplementationOnce(() => ack.promise)
    const { notify } = start(value)
    await flushPromises()
    value.ready()
    expect(value.api.databaseRestoreGetOutcome).toHaveBeenCalledTimes(1)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledTimes(1)
    ack.resolve({ ok: false, code: 'WRITE_FAILED' })
    await flushPromises()
    expect(value.api.databaseRestoreGetOutcome).toHaveBeenCalledTimes(2)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it.each(['null', 'undefined', 'throws'] as const)('does not acknowledge or deduplicate a show that returns %s', async (failure) => {
    const value = bridge()
    const notify = vi.fn((): number | null | undefined => 1)
    if (failure === 'throws') notify.mockImplementationOnce(() => { throw new Error('fixture') })
    else notify.mockReturnValueOnce(failure === 'null' ? null : undefined)
    start(value, notify)
    await flushPromises()
    expect(value.api.databaseRestoreAcknowledgeOutcome).not.toHaveBeenCalled()
    value.ready()
    await flushPromises()
    expect(notify).toHaveBeenCalledTimes(2)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledExactlyOnceWith(identity)
  })

  it('keeps a rejected query quiet and can retry when ready is signaled later', async () => {
    const value = bridge()
    value.api.databaseRestoreGetOutcome.mockRejectedValueOnce(new Error('fixture'))
    const { notify } = start(value)
    await flushPromises()
    expect(notify).not.toHaveBeenCalled()
    expect(value.api.databaseRestoreAcknowledgeOutcome).not.toHaveBeenCalled()
    value.ready()
    await flushPromises()
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('uses both request IDs for mounted-host deduplication', async () => {
    const value = bridge()
    const { notify } = start(value)
    await flushPromises()
    value.api.databaseRestoreGetOutcome.mockResolvedValue(success({ ...outcome, initiatingRequestId: '00000000-0000-4000-8000-000000000003' }))
    value.ready()
    await flushPromises()
    value.api.databaseRestoreGetOutcome.mockResolvedValue(success({ ...outcome, requestId: '00000000-0000-4000-8000-000000000004' }))
    value.ready()
    await flushPromises()
    expect(notify).toHaveBeenCalledTimes(3)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledTimes(3)
  })

  it('detaches and ignores late query results and retained callbacks after unmount', async () => {
    const value = bridge()
    const gate = deferred<unknown>()
    value.api.databaseRestoreGetOutcome.mockImplementationOnce(() => gate.promise)
    const { notify, stop } = start(value)
    stop()
    gate.resolve(success())
    value.ready()
    await flushPromises()
    expect(value.unsubscribe).toHaveBeenCalledTimes(1)
    expect(value.api.databaseRestoreGetOutcome).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
    expect(value.api.databaseRestoreAcknowledgeOutcome).not.toHaveBeenCalled()
  })

  it('does not retry after unmount during acknowledgment', async () => {
    const value = bridge()
    const ack = deferred<unknown>()
    value.api.databaseRestoreAcknowledgeOutcome.mockImplementationOnce(() => ack.promise)
    const { notify, stop } = start(value)
    await flushPromises()
    value.ready()
    stop()
    ack.resolve({ ok: false, code: 'WRITE_FAILED' })
    value.ready()
    await flushPromises()
    expect(notify).toHaveBeenCalledTimes(1)
    expect(value.api.databaseRestoreGetOutcome).toHaveBeenCalledTimes(1)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledTimes(1)
  })

  it('tolerates missing/partial APIs and subscription failures without startup errors', async () => {
    const value = bridge()
    const notify = vi.fn(() => 1)
    const candidates = [undefined, {}, { databaseRestoreGetOutcome: value.api.databaseRestoreGetOutcome }]
    for (const api of candidates) {
      expect(() => subscribeDatabaseRestoreOutcome(api as DatabaseRestoreOutcomeCommands, notify)()).not.toThrow()
    }
    value.api.onDatabaseRestoreOutcomeReady.mockImplementationOnce(() => { throw new Error('fixture') })
    start(value, notify)
    value.api.onDatabaseRestoreOutcomeReady.mockReturnValueOnce(undefined)
    start(value, notify)
    await flushPromises()
    expect(value.api.databaseRestoreGetOutcome).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })
})

describe('main GlobalDialogHost restore outcome integration', () => {
  beforeEach(() => {
    const originalAPI = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    const originalLocale = i18n.global.locale.value
    const originalNotification = { component: notificationService.toastComponent, initialized: notificationService.isInitialized }
    const originalAlert = { component: alertService.alertComponent, initialized: alertService.isInitialized }
    const originalConfirm = { component: confirmService.confirmComponent, initialized: confirmService.isInitialized }
    const originalDialog = getInsertDriveDialog()
    const originalMessages = new Set(notificationStore.getMessages().map((message) => message.id))
    cleanups.push(() => {
      if (originalAPI) Object.defineProperty(window, 'electronAPI', originalAPI)
      else delete window.electronAPI
      i18n.global.locale.value = originalLocale
      notificationService.toastComponent = originalNotification.component
      notificationService.isInitialized = originalNotification.initialized
      alertService.alertComponent = originalAlert.component
      alertService.isInitialized = originalAlert.initialized
      confirmService.confirmComponent = originalConfirm.component
      confirmService.isInitialized = originalConfirm.initialized
      if (originalDialog) registerInsertDriveDialog(originalDialog)
      else unregisterInsertDriveDialog()
      for (const message of notificationStore.getMessages()) {
        if (!originalMessages.has(message.id)) notificationStore.removeMessage(message.id)
      }
    })
  })

  function mountHost(
    api: ReturnType<typeof bridge>['api'] | undefined,
    isFolderWindow = false,
    toastHost: Component = FunNotification,
  ) {
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
    const wrapper = mount(GlobalDialogHost, {
      props: { showVersionModal: false, isFolderWindow },
      global: {
        plugins: [i18n],
        components: { 'fun-notification': toastHost },
        stubs: {
          InsertDriveDialog: { template: '<div />' },
          FunModal: { template: '<div />' },
          ChangelogEntryCard: { template: '<div />' },
          'fun-alert': { template: '<div />' },
          'fun-confirm-dialog': { template: '<div />' },
        },
      },
    })
    cleanups.push(() => { if (wrapper.exists()) wrapper.unmount() })
    return wrapper
  }

  it.each(['restored', 'rolled-back'] as const)('delivers a persistent %s notification through the initialized service and message store', async (state) => {
    i18n.global.locale.value = 'en'
    const value = bridge()
    value.api.databaseRestoreGetOutcome.mockResolvedValue(success({ ...outcome, outcome: state }))
    const init = vi.spyOn(notificationService, 'init')
    const show = vi.spyOn(notificationService, 'show')
    const native = vi.spyOn(notificationService, 'native')
    const originalCount = notificationStore.getMessages().length
    value.api.databaseRestoreAcknowledgeOutcome.mockImplementationOnce(async () => {
      expect(notificationStore.getMessages()).toHaveLength(originalCount + 1)
      expect(show.mock.results[0].value).toEqual(expect.any(Number))
      return { ok: true }
    })
    const wrapper = mountHost(value.api)
    await flushPromises()
    const message = state === 'restored'
      ? 'Database restored. The app restarted successfully'
      : 'Restore could not finish. The previous database was recovered.'
    const type = state === 'restored' ? 'success' : 'warning'
    expect(show).toHaveBeenCalledExactlyOnceWith(type, 'Database restore', message, { persistent: true })
    expect(init.mock.invocationCallOrder[0]).toBeLessThan(show.mock.invocationCallOrder[0])
    expect(wrapper.get(`.fun-notification-toast--${type}`).text()).toContain(message)
    expect(notificationStore.getMessages()[0]).toMatchObject({ type, title: 'Database restore', content: message })
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledExactlyOnceWith(identity)
    expect(native).not.toHaveBeenCalled()
    value.ready()
    await flushPromises()
    expect(notificationStore.getMessages()).toHaveLength(originalCount + 1)
  })

  it('keeps a refused presenter delivery retryable and adds history only when accepted', async () => {
    const value = bridge()
    const showToast = vi.fn().mockReturnValueOnce(0).mockReturnValueOnce(9)
    const toastHost = defineComponent({
      setup(_, { expose }) {
        expose({ showToast })
        return () => h('div')
      },
    })
    const originalCount = notificationStore.getMessages().length
    mountHost(value.api, false, toastHost)

    await flushPromises()
    expect(showToast).toHaveBeenCalledTimes(1)
    expect(notificationStore.getMessages()).toHaveLength(originalCount)
    expect(value.api.databaseRestoreAcknowledgeOutcome).not.toHaveBeenCalled()

    value.ready()
    await flushPromises()
    expect(showToast).toHaveBeenCalledTimes(2)
    expect(notificationStore.getMessages()).toHaveLength(originalCount + 1)
    expect(value.api.databaseRestoreAcknowledgeOutcome).toHaveBeenCalledExactlyOnceWith(identity)
  })

  it('releases its own presenter without detaching a more recently mounted presenter', () => {
    const first = mountHost(undefined)
    const firstPresenter = notificationService.toastComponent
    const second = mountHost(undefined)
    const secondPresenter = notificationService.toastComponent

    expect(firstPresenter).toBeTruthy()
    expect(secondPresenter).toBeTruthy()
    expect(secondPresenter).not.toBe(firstPresenter)
    first.unmount()
    expect(notificationService.toastComponent).toBe(secondPresenter)
    expect(notificationService.isInitialized).toBe(true)
    second.unmount()
    expect(notificationService.toastComponent).toBeNull()
    expect(notificationService.isInitialized).toBe(false)
  })

  it('does not subscribe or query from a folder window', async () => {
    const value = bridge()
    const show = vi.spyOn(notificationService, 'show')
    mountHost(value.api, true)
    await flushPromises()
    expect(value.api.onDatabaseRestoreOutcomeReady).not.toHaveBeenCalled()
    expect(value.api.databaseRestoreGetOutcome).not.toHaveBeenCalled()
    expect(show).not.toHaveBeenCalled()
  })

  it('mounts without an Electron bridge and makes no false notification', async () => {
    const show = vi.spyOn(notificationService, 'show')
    mountHost(undefined)
    await flushPromises()
    expect(show).not.toHaveBeenCalled()
  })

  it('does not consume the outcome if its initialized host is no longer the service owner', async () => {
    const value = bridge()
    const gate = deferred<unknown>()
    value.api.databaseRestoreGetOutcome.mockImplementationOnce(() => gate.promise)
    const wrapper = mountHost(value.api)
    notificationService.init(null)
    gate.resolve(success())
    await flushPromises()
    expect(wrapper.find('.fun-notification-toast').exists()).toBe(false)
    expect(value.api.databaseRestoreAcknowledgeOutcome).not.toHaveBeenCalled()
  })

  it.each([
    ['en', enSettings], ['zh-CN', zhCNSettings], ['zh-TW', zhTWSettings], ['ja', jaSettings],
  ] as const)('has localized outcome copy in %s', (locale, settings) => {
    i18n.global.locale.value = locale
    for (const key of ['restoreOutcomeTitle', 'restoreOutcomeRestored', 'restoreOutcomeRolledBack'] as const) {
      expect(settings.databaseSnapshot[key].trim().length).toBeGreaterThan(0)
      expect(i18n.global.t(`settings.databaseSnapshot.${key}`)).toBe(settings.databaseSnapshot[key])
    }
  })
})
